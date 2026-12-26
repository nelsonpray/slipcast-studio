import type { ProfileBounds, ProfileCurve, ProfilePoint } from '../types/project';

export const MIN_SHRINKAGE_RATE = 0;
export const MAX_SHRINKAGE_RATE = 0.45;

/**
 * Returns wet-to-fired linear expansion factor: 1 / (1 - s).
 * Example: s = 0.12 (12% drying+firing shrinkage) => 1 / 0.88 = 1.1363636...
 */
export function shrinkageScaleFactor(shrinkageRate: number): number {
  if (!Number.isFinite(shrinkageRate)) {
    throw new Error(`Shrinkage rate must be finite, received ${shrinkageRate}`);
  }
  if (shrinkageRate < MIN_SHRINKAGE_RATE || shrinkageRate > MAX_SHRINKAGE_RATE) {
    throw new Error(
      `Shrinkage rate must be between ${MIN_SHRINKAGE_RATE} and ${MAX_SHRINKAGE_RATE}, received ${shrinkageRate}`
    );
  }
  return 1 / (1 - shrinkageRate);
}

/** Converts a desired fired dimension (mm) to required wet cast dimension (mm). */
export function firedToWet(firedMm: number, shrinkageRate: number): number {
  return firedMm * shrinkageScaleFactor(shrinkageRate);
}

/** Converts a wet cast dimension (mm) back to expected fired dimension (mm). */
export function wetToFired(wetMm: number, shrinkageRate: number): number {
  if (!Number.isFinite(shrinkageRate)) {
    throw new Error(`Shrinkage rate must be finite, received ${shrinkageRate}`);
  }
  if (shrinkageRate < MIN_SHRINKAGE_RATE || shrinkageRate > MAX_SHRINKAGE_RATE) {
    throw new Error(
      `Shrinkage rate must be between ${MIN_SHRINKAGE_RATE} and ${MAX_SHRINKAGE_RATE}, received ${shrinkageRate}`
    );
  }
  return wetMm * (1 - shrinkageRate);
}

/**
 * Returns a new ProfileCurve scaled for clay shrinkage compensation when enabled.
 * Keeps original fired profile untouched.
 */
export function scaleProfileForShrinkage(profile: ProfileCurve): ProfileCurve {
  const factor = profile.applyShrinkage ? shrinkageScaleFactor(profile.shrinkageRate) : 1;
  return {
    ...profile,
    points: profile.points.map((pt) => ({
      id: pt.id,
      r: pt.r * factor,
      y: pt.y * factor,
    })),
  };
}

export function measureProfileBounds(points: ProfilePoint[]): ProfileBounds {
  if (points.length === 0) {
    return {
      heightMm: 0,
      maxRadiusMm: 0,
      maxDiameterMm: 0,
      rimRadiusMm: 0,
      footRadiusMm: 0,
    };
  }
  const sorted = [...points].sort((a, b) => a.y - b.y);
  let maxR = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of sorted) {
    if (p.r > maxR) maxR = p.r;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const footRadiusMm = sorted[0].r;
  const rimRadiusMm = sorted[sorted.length - 1].r;
  return {
    heightMm: Math.max(0, maxY - minY),
    maxRadiusMm: maxR,
    maxDiameterMm: maxR * 2,
    rimRadiusMm,
    footRadiusMm,
  };
}
