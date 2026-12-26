import type { ProfilePoint, ProfilePresetId, Vec2 } from '../types/project';

export interface ProfilePreset {
  id: Exclude<ProfilePresetId, 'custom'>;
  label: string;
  description: string;
  points: ProfilePoint[];
}

/**
 * Default fired-dimension ceramic vessel presets (1 unit = 1 mm).
 * All curves have gentle positive draft suitable for 3-piece + base radial moulds.
 */
export const PROFILE_PRESETS: ProfilePreset[] = [
  {
    id: 'vase',
    label: 'Bellied Vase',
    description: 'Classic slipcast vase with gentle foot flare and narrowed neck',
    points: [
      { id: 'p0', r: 30, y: 0 },
      { id: 'p1', r: 42, y: 26 },
      { id: 'p2', r: 48, y: 60 },
      { id: 'p3', r: 38, y: 98 },
      { id: 'p4', r: 30, y: 122 },
      { id: 'p5', r: 33, y: 138 },
    ],
  },
  {
    id: 'tumbler',
    label: 'Tumbler',
    description: 'Tapered drinking cup with clean vertical release draft',
    points: [
      { id: 'p0', r: 28, y: 0 },
      { id: 'p1', r: 31, y: 28 },
      { id: 'p2', r: 35, y: 64 },
      { id: 'p3', r: 38, y: 96 },
    ],
  },
  {
    id: 'mug',
    label: 'Tapered Mug',
    description: 'Rounded belly mug body ready for handle attachment',
    points: [
      { id: 'p0', r: 34, y: 0 },
      { id: 'p1', r: 40, y: 24 },
      { id: 'p2', r: 42, y: 54 },
      { id: 'p3', r: 39, y: 86 },
      { id: 'p4', r: 38, y: 96 },
    ],
  },
  {
    id: 'bowl',
    label: 'Footed Bowl',
    description: 'Wide serving bowl with raised foot ring transition',
    points: [
      { id: 'p0', r: 36, y: 0 },
      { id: 'p1', r: 42, y: 12 },
      { id: 'p2', r: 58, y: 34 },
      { id: 'p3', r: 68, y: 56 },
      { id: 'p4', r: 72, y: 74 },
    ],
  },
];

export function clonePresetPoints(id: Exclude<ProfilePresetId, 'custom'>): ProfilePoint[] {
  const preset = PROFILE_PRESETS.find((p) => p.id === id) ?? PROFILE_PRESETS[0];
  return preset.points.map((pt, i) => ({ ...pt, id: `p${i}` }));
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Ensures control points are sorted from bottom to top, non-negative radius,
 * and normalized so y[0] === 0.
 */
export function normalizeProfilePoints(points: ProfilePoint[]): ProfilePoint[] {
  if (points.length < 2) {
    return [
      { id: 'p0', r: 28, y: 0 },
      { id: 'p1', r: 36, y: 90 },
    ];
  }
  const sorted = [...points].sort((a, b) => a.y - b.y);
  const y0 = sorted[0].y;
  const result: ProfilePoint[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const r = Math.max(2, sorted[i].r);
    let y = Math.max(0, sorted[i].y - y0);
    if (i > 0 && y <= result[i - 1].y + 0.5) {
      y = result[i - 1].y + 0.5;
    }
    result.push({ id: sorted[i].id, r, y });
  }
  return result;
}

/**
 * Samples the 2D outer vessel wall curve [r, y] using clamped Catmull-Rom splines.
 */
export function sampleProfileCurve(points: ProfilePoint[], samplesPerSegment = 10): Vec2[] {
  const pts = normalizeProfilePoints(points);
  const sampled: Vec2[] = [];
  const n = pts.length;

  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(n - 1, i + 2)];

    const steps = Math.max(2, samplesPerSegment);
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const r = Math.max(1.5, catmullRom(p0.r, p1.r, p2.r, p3.r, t));
      const y = Math.max(0, catmullRom(p0.y, p1.y, p2.y, p3.y, t));
      const clampedY =
        sampled.length > 0 ? Math.max(sampled[sampled.length - 1][1] + 0.05, y) : y;
      sampled.push([r, clampedY]);
    }
  }

  const last = pts[n - 1];
  const finalY =
    sampled.length > 0 ? Math.max(sampled[sampled.length - 1][1] + 0.05, last.y) : last.y;
  sampled.push([Math.max(1.5, last.r), finalY]);
  // Guarantee exact foot height at 0
  sampled[0][1] = 0;
  return sampled;
}

/**
 * Computes the flared outer radius at the top of the tapered slip-well (spare) collar.
 */
export function computeSpareTopRadius(
  rimRadiusMm: number,
  spareHeightMm: number,
  spareTaperDeg: number
): number {
  if (spareHeightMm <= 0) return rimRadiusMm;
  const rad = (Math.max(0, Math.min(45, spareTaperDeg)) * Math.PI) / 180;
  return rimRadiusMm + spareHeightMm * Math.tan(rad);
}

/**
 * Interpolates the vessel wall radius at a given height z (in mm from foot).
 */
export function interpolateRadiusAtHeight(wallSamples: Vec2[], zMm: number): number {
  if (wallSamples.length === 0) return 0;
  if (zMm <= wallSamples[0][1]) return wallSamples[0][0];
  const last = wallSamples[wallSamples.length - 1];
  if (zMm >= last[1]) return last[0];

  for (let i = 0; i < wallSamples.length - 1; i++) {
    const [r0, z0] = wallSamples[i];
    const [r1, z1] = wallSamples[i + 1];
    if (zMm >= z0 && zMm <= z1) {
      const span = z1 - z0;
      const t = span > 1e-6 ? (zMm - z0) / span : 0;
      return r0 + (r1 - r0) * t;
    }
  }
  return last[0];
}

/**
 * Builds a closed CCW 2D cross-section polygon [r, z] suitable for Manifold.revolve.
 * Axis of revolution is r = 0.
 * Optionally appends a tapered slip-well (spare) collar above the rim.
 */
export function buildVesselCrossSectionPolygon(
  points: ProfilePoint[],
  options?: {
    spareHeightMm?: number;
    spareTaperDeg?: number;
    spareTopExtensionMm?: number;
    samplesPerSegment?: number;
  }
): Vec2[] {
  const wall = sampleProfileCurve(points, options?.samplesPerSegment ?? 10);
  const rim = wall[wall.length - 1];
  const spareHeight = Math.max(0, options?.spareHeightMm ?? 0);
  const spareTaperDeg = options?.spareTaperDeg ?? 8;
  const extraTop = Math.max(0, options?.spareTopExtensionMm ?? 0);

  const polygon: Vec2[] = [[0, 0]];
  for (const [r, z] of wall) {
    polygon.push([r, z]);
  }

  let topZ = rim[1];
  if (spareHeight > 0.01) {
    const totalSpare = spareHeight + extraTop;
    const topR = computeSpareTopRadius(rim[0], totalSpare, spareTaperDeg);
    topZ = rim[1] + totalSpare;
    polygon.push([topR, topZ]);
  } else if (extraTop > 0.01) {
    topZ = rim[1] + extraTop;
    polygon.push([rim[0], topZ]);
  }

  polygon.push([0, topZ]);
  return polygon;
}

/**
 * Builds a standalone closed CCW 2D polygon for the slip-well (spare) collar preview.
 */
export function buildSpareCollarPolygon(
  points: ProfilePoint[],
  spareHeightMm: number,
  spareTaperDeg: number
): Vec2[] {
  const wall = sampleProfileCurve(points, 4);
  const rim = wall[wall.length - 1];
  const topR = computeSpareTopRadius(rim[0], spareHeightMm, spareTaperDeg);
  return [
    [0, rim[1]],
    [rim[0], rim[1]],
    [topR, rim[1] + spareHeightMm],
    [0, rim[1] + spareHeightMm],
  ];
}
