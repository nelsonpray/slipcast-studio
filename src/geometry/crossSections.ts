import type {
  CrossSectionConfig,
  CrossSectionShape,
  ProfilePoint,
  SplitMode,
  WallPatternConfig,
} from '../types/project';

const TWO_PI = Math.PI * 2;

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

function wrap01(x: number): number {
  const f = x - Math.floor(x);
  return f >= 1 ? 0 : f;
}

export function createDefaultCrossSectionConfig(): CrossSectionConfig {
  return {
    shape: 'circle',
    sides: 6,
    squareness: 5.0,
    aspectRatio: 1.25,
    lobeDepth: 0.16,
    bladeSkew: 0.55,
    bodyTwistDeg: 0,
    twistEasing: 'linear',
    loftMode: 'smooth',
    ringStaggerDeg: 0,
  };
}

export interface CrossSectionShapeMeta {
  id: CrossSectionShape;
  label: string;
  description: string;
}

export const CROSS_SECTION_SHAPES: CrossSectionShapeMeta[] = [
  { id: 'circle', label: 'Circle', description: 'Classic radial potter’s wheel cross-section' },
  { id: 'squircle', label: 'Squircle', description: 'Superellipse rounded square with crisp flat faces' },
  { id: 'oval', label: 'Oval', description: 'Architectural elliptical X/Y aspect ratio' },
  { id: 'polygon', label: 'Polygon', description: 'Flat-faceted N-sided geometric cross-section' },
  { id: 'cusped_lobes', label: 'Cusped', description: 'Scalloped floral lobes with crisp inward cusps' },
  { id: 'sawtooth', label: 'Blade', description: 'Skewed asymmetric architectural fin silhouette' },
];

export function isCrossSectionActive(cs?: CrossSectionConfig | null): boolean {
  if (!cs) return false;
  return (
    cs.shape !== 'circle' ||
    cs.loftMode === 'origami' ||
    Math.abs(cs.bodyTwistDeg) > 0.1
  );
}

/**
 * Computes global cross-section rotation around +Z (radians).
 * Guardrail: in 2-part or 4-part radial mode with `alignToMouldParts` active, rotate a
 * `squircle` by 45° so the parting seams run diagonally corner-to-corner, giving all 4
 * faces clean outward plaster release draft instead of 0° vertical side walls.
 */
export function computeCrossSectionRotationRad(
  cs: CrossSectionConfig | undefined | null,
  partCount: number,
  splitMode: SplitMode,
  alignToMouldParts: boolean
): number {
  if (
    cs?.shape === 'squircle' &&
    splitMode === 'radial' &&
    (partCount === 2 || partCount === 4) &&
    alignToMouldParts
  ) {
    return Math.PI / 4;
  }
  return 0;
}

/**
 * Evaluates polar radial scale multiplier `r(theta) / baseR` for the chosen cross-section shape.
 */
export function evaluateCrossSectionScale(
  thetaRad: number,
  cs?: CrossSectionConfig | null
): number {
  if (!cs || cs.shape === 'circle') return 1.0;

  switch (cs.shape) {
    case 'squircle': {
      const n = clamp(cs.squareness || 5.0, 2.0, 10.0);
      const ca = Math.pow(Math.abs(Math.cos(thetaRad)), n);
      const sa = Math.pow(Math.abs(Math.sin(thetaRad)), n);
      return Math.pow(Math.max(1e-9, ca + sa), -1 / n);
    }
    case 'oval': {
      const a = clamp(cs.aspectRatio || 1.25, 0.55, 1.45);
      const denom = Math.hypot(Math.cos(thetaRad), a * Math.sin(thetaRad));
      return denom > 1e-6 ? a / denom : 1.0;
    }
    case 'polygon': {
      const sides = Math.max(3, Math.min(16, Math.round(cs.sides || 6)));
      const sector = TWO_PI / sides;
      const local = (((thetaRad % sector) + sector) % sector) - sector * 0.5;
      return Math.cos(sector * 0.5) / Math.max(0.25, Math.cos(local));
    }
    case 'cusped_lobes': {
      const sides = Math.max(3, Math.min(16, Math.round(cs.sides || 6)));
      const depth = clamp(cs.lobeDepth ?? 0.16, 0, 0.45);
      const lobe = Math.pow(Math.abs(Math.sin(sides * thetaRad * 0.5)), 0.85);
      return 1.0 + depth * (lobe - 0.5);
    }
    case 'sawtooth': {
      const sides = Math.max(3, Math.min(16, Math.round(cs.sides || 12)));
      const depth = clamp(cs.lobeDepth ?? 0.16, 0, 0.45);
      const skew = clamp(cs.bladeSkew ?? 0.55, -0.85, 0.85);
      const f = wrap01((sides * thetaRad) / TWO_PI);
      const peak = clamp(0.5 + 0.45 * skew, 0.08, 0.92);
      const w = f < peak ? f / peak : (1.0 - f) / (1.0 - peak);
      return 1.0 + depth * (w - 0.5) * 1.6;
    }
    default:
      return 1.0;
  }
}

/**
 * Analytical upper bound on `evaluateCrossSectionScale(theta, cs)` across all angles
 * so plaster jacket thickness and registration keys always clear corners, major axes, and blade crests.
 */
export function computeCrossSectionMaxScale(cs?: CrossSectionConfig | null): number {
  if (!cs || cs.shape === 'circle') return 1.0;

  switch (cs.shape) {
    case 'squircle': {
      const n = clamp(cs.squareness || 5.0, 2.0, 10.0);
      return Math.pow(2.0, 0.5 - 1.0 / n);
    }
    case 'oval': {
      const a = clamp(cs.aspectRatio || 1.25, 0.55, 1.45);
      return Math.max(1.0, a);
    }
    case 'polygon':
      return 1.0;
    case 'cusped_lobes': {
      const depth = clamp(cs.lobeDepth ?? 0.16, 0, 0.45);
      return 1.0 + 0.5 * depth;
    }
    case 'sawtooth': {
      const depth = clamp(cs.lobeDepth ?? 0.16, 0, 0.45);
      return 1.0 + 0.8 * depth;
    }
    default:
      return 1.0;
  }
}

/**
 * Evaluates full-body cross-section twist angle in radians at normalized height/arc `tNorm ∈ [0, 1]`.
 */
export function evaluateBodyTwistRad(
  tNorm: number,
  cs?: CrossSectionConfig | null
): number {
  if (!cs || Math.abs(cs.bodyTwistDeg) <= 1e-4) return 0;
  const t = clamp(tNorm, 0, 1);
  const eased = cs.twistEasing === 's_curve' ? t * t * (3 - 2 * t) : t;
  return ((clamp(cs.bodyTwistDeg, -360, 360) * Math.PI) / 180) * eased;
}

// ---------------------------------------------------------------------------
// Curated Sculptural Presets (one-tap studio inspirations)
// ---------------------------------------------------------------------------

export type SculpturalPresetId =
  | 'kryos_crystal'
  | 'zen_ripple'
  | 'twisted_blade'
  | 'flowing_bark';

export interface SculpturalPreset {
  id: SculpturalPresetId;
  label: string;
  subtitle: string;
  points: ProfilePoint[];
  crossSection: CrossSectionConfig;
  wallPattern: Partial<WallPatternConfig>;
  recommendedNote: string;
}

export const SCULPTURAL_PRESETS: SculpturalPreset[] = [
  {
    id: 'kryos_crystal',
    label: 'Kryos Crystal',
    subtitle: '5-Side Origami',
    recommendedNote: 'Best with Planar 2-Part split',
    points: [
      { id: 'p0', r: 22, y: 0 },
      { id: 'p1', r: 44, y: 24 },
      { id: 'p2', r: 48, y: 54 },
      { id: 'p3', r: 30, y: 84 },
      { id: 'p4', r: 44, y: 108 },
      { id: 'p5', r: 28, y: 132 },
    ],
    crossSection: {
      shape: 'polygon',
      sides: 5,
      squareness: 5.0,
      aspectRatio: 1.0,
      lobeDepth: 0.16,
      bladeSkew: 0.55,
      bodyTwistDeg: 0,
      twistEasing: 'linear',
      loftMode: 'origami',
      ringStaggerDeg: 36,
    },
    wallPattern: {
      type: 'none',
    },
  },
  {
    id: 'zen_ripple',
    label: 'Zen Ripple',
    subtitle: 'Squircle · Ripple',
    recommendedNote: '45° draft on 2-Part or 4-Part radial',
    points: [
      { id: 'p0', r: 34, y: 0 },
      { id: 'p1', r: 36, y: 46 },
      { id: 'p2', r: 37, y: 96 },
      { id: 'p3', r: 36, y: 145 },
    ],
    crossSection: {
      shape: 'squircle',
      sides: 4,
      squareness: 6.5,
      aspectRatio: 1.0,
      lobeDepth: 0.16,
      bladeSkew: 0.55,
      bodyTwistDeg: 0,
      twistEasing: 'linear',
      loftMode: 'smooth',
      ringStaggerDeg: 0,
    },
    wallPattern: {
      type: 'concentric_ripple',
      depthMm: 2.2,
      radialRepeats: 12,
      verticalRepeats: 10,
      twistDeg: 0,
      sharpness: 1.0,
      topFadeMm: 0,
      bottomFadeMm: 0,
      alignToMouldParts: true,
    },
  },
  {
    id: 'twisted_blade',
    label: 'Twisted Blade',
    subtitle: '50° Sawtooth',
    recommendedNote: 'Castable 4-Part radial swept fins',
    points: [
      { id: 'p0', r: 28, y: 0 },
      { id: 'p1', r: 42, y: 32 },
      { id: 'p2', r: 46, y: 72 },
      { id: 'p3', r: 32, y: 112 },
      { id: 'p4', r: 34, y: 144 },
    ],
    crossSection: {
      shape: 'sawtooth',
      sides: 8,
      squareness: 5.0,
      aspectRatio: 1.0,
      lobeDepth: 0.12,
      bladeSkew: 0.35,
      bodyTwistDeg: 50,
      twistEasing: 's_curve',
      loftMode: 'smooth',
      ringStaggerDeg: 0,
    },
    wallPattern: {
      type: 'sawtooth_blade',
      depthMm: 2.0,
      radialRepeats: 8,
      verticalRepeats: 6,
      twistDeg: 0,
      sharpness: 1.25,
      bladeSkew: 0.35,
      topFadeMm: 0,
      bottomFadeMm: 0,
      alignToMouldParts: true,
    },
  },
  {
    id: 'flowing_bark',
    label: 'Flowing Bark',
    subtitle: 'Organic Ridges',
    recommendedNote: 'Seamless ridged texture, zero cavities',
    points: [
      { id: 'p0', r: 30, y: 0 },
      { id: 'p1', r: 40, y: 28 },
      { id: 'p2', r: 46, y: 68 },
      { id: 'p3', r: 39, y: 108 },
      { id: 'p4', r: 36, y: 142 },
    ],
    crossSection: {
      shape: 'circle',
      sides: 6,
      squareness: 5.0,
      aspectRatio: 1.0,
      lobeDepth: 0.16,
      bladeSkew: 0.55,
      bodyTwistDeg: 0,
      twistEasing: 'linear',
      loftMode: 'smooth',
      ringStaggerDeg: 0,
    },
    wallPattern: {
      type: 'flowing_bark',
      depthMm: 1.6,
      radialRepeats: 8,
      verticalRepeats: 5,
      twistDeg: 0,
      sharpness: 0.9,
      topFadeMm: 12,
      bottomFadeMm: 10,
      alignToMouldParts: true,
      seamFeatherDeg: 6,
    },
  },
];

export function cloneSculpturalPreset(id: SculpturalPresetId): SculpturalPreset {
  const found = SCULPTURAL_PRESETS.find((p) => p.id === id) ?? SCULPTURAL_PRESETS[0];
  return {
    ...found,
    points: found.points.map((pt, i) => ({ ...pt, id: `p${i}` })),
    crossSection: { ...found.crossSection },
    wallPattern: { ...found.wallPattern },
  };
}
