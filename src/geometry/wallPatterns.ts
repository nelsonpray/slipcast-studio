import { deflateSync, inflateSync } from 'fflate';
import type {
  CrossSectionConfig,
  CrossSectionShape,
  SplitMode,
  SurfaceModifiers,
  WallPatternConfig,
  WallPatternHeightmap,
  WallPatternType,
} from '../types/project';

const TWO_PI = Math.PI * 2;
const SQRT3 = Math.sqrt(3);
const SQRT3_HALF = SQRT3 * 0.5;

export interface WallPatternPresetMeta {
  id: WallPatternType;
  label: string;
  shortLabel: string;
  description: string;
  undercutProne: boolean;
  usesRadialRepeats: boolean;
  usesVerticalRepeats: boolean;
  usesTwist: boolean;
  starterDefaults: Partial<WallPatternConfig>;
}

export const WALL_PATTERN_PRESETS: WallPatternPresetMeta[] = [
  {
    id: 'none',
    label: 'Smooth',
    shortLabel: 'Smooth',
    description: 'Unpatterned lathe wall (fastest default build)',
    undercutProne: false,
    usesRadialRepeats: false,
    usesVerticalRepeats: false,
    usesTwist: false,
    starterDefaults: { type: 'none' },
  },
  {
    id: 'flutes',
    label: 'Flutes',
    shortLabel: 'Flutes',
    description: 'Vertical architectural channels with clean draft',
    undercutProne: false,
    usesRadialRepeats: true,
    usesVerticalRepeats: false,
    usesTwist: true,
    starterDefaults: {
      type: 'flutes',
      depthMm: 1.5,
      radialRepeats: 18,
      verticalRepeats: 6,
      twistDeg: 0,
      sharpness: 1.0,
    },
  },
  {
    id: 'scallops',
    label: 'Scallops',
    shortLabel: 'Scallops',
    description: 'Staggered overlapping arch relief',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: true,
    usesTwist: true,
    starterDefaults: {
      type: 'scallops',
      depthMm: 1.4,
      radialRepeats: 12,
      verticalRepeats: 8,
      twistDeg: 0,
      sharpness: 1.1,
    },
  },
  {
    id: 'twist_ribs',
    label: 'Twist Ribs',
    shortLabel: 'Twist Ribs',
    description: 'Crisp helical stoneware ribs',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: false,
    usesTwist: true,
    starterDefaults: {
      type: 'twist_ribs',
      depthMm: 1.6,
      radialRepeats: 15,
      verticalRepeats: 6,
      twistDeg: 75,
      sharpness: 1.35,
    },
  },
  {
    id: 'throwing_rings',
    label: 'Throwing Rings',
    shortLabel: 'Wheel Rings',
    description: 'Subtle horizontal wheel-thrown finger lines',
    undercutProne: true,
    usesRadialRepeats: false,
    usesVerticalRepeats: true,
    usesTwist: false,
    starterDefaults: {
      type: 'throwing_rings',
      depthMm: 0.8,
      radialRepeats: 12,
      verticalRepeats: 16,
      twistDeg: 0,
      sharpness: 0.85,
    },
  },
  {
    id: 'diamond_quilt',
    label: 'Diamond Quilt',
    shortLabel: 'Diamond',
    description: 'Faceted ceramic lattice with crisp ridges',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: true,
    usesTwist: true,
    starterDefaults: {
      type: 'diamond_quilt',
      depthMm: 1.5,
      radialRepeats: 12,
      verticalRepeats: 8,
      twistDeg: 0,
      sharpness: 1.15,
    },
  },
  {
    id: 'chevron',
    label: 'Chevron',
    shortLabel: 'Chevron',
    description: 'Herringbone bands wrapping around the wall',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: true,
    usesTwist: true,
    starterDefaults: {
      type: 'chevron',
      depthMm: 1.3,
      radialRepeats: 12,
      verticalRepeats: 10,
      twistDeg: 0,
      sharpness: 1.2,
    },
  },
  {
    id: 'organic_wave',
    label: 'Organic Wave',
    shortLabel: 'Dune Wave',
    description: 'Soft undulating wind-rippled dune contours',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: true,
    usesTwist: true,
    starterDefaults: {
      type: 'organic_wave',
      depthMm: 1.4,
      radialRepeats: 9,
      verticalRepeats: 6,
      twistDeg: 0,
      sharpness: 0.9,
    },
  },
  {
    id: 'hammered',
    label: 'Hammered',
    shortLabel: 'Hammered',
    description: 'Periodic Voronoi dimples carved like hand-planishing',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: true,
    usesTwist: true,
    starterDefaults: {
      type: 'hammered',
      depthMm: -1.2,
      radialRepeats: 12,
      verticalRepeats: 8,
      twistDeg: 0,
      sharpness: 1.0,
    },
  },
  {
    id: 'honeycomb',
    label: 'Honeycomb',
    shortLabel: 'Honeycomb',
    description: 'Regular hexagonal cell network',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: true,
    usesTwist: true,
    starterDefaults: {
      type: 'honeycomb',
      depthMm: 1.3,
      radialRepeats: 12,
      verticalRepeats: 8,
      twistDeg: 0,
      sharpness: 1.3,
    },
  },
  {
    id: 'concentric_ripple',
    label: 'Zen Ripple',
    shortLabel: 'Zen Ripple',
    description: 'Physical 3D concentric circular ripples flowing across squircle faces',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: true,
    usesTwist: false,
    starterDefaults: {
      type: 'concentric_ripple',
      depthMm: 2.0,
      radialRepeats: 12,
      verticalRepeats: 10,
      twistDeg: 0,
      sharpness: 1.0,
      topFadeMm: 0,
      bottomFadeMm: 0,
    },
  },
  {
    id: 'sawtooth_blade',
    label: 'Sharp Blade',
    shortLabel: 'Sharp Blade',
    description: 'Asymmetric skewed architectural fins with crisp ridges',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: false,
    usesTwist: true,
    starterDefaults: {
      type: 'sawtooth_blade',
      depthMm: 2.6,
      radialRepeats: 12,
      verticalRepeats: 6,
      twistDeg: 0,
      sharpness: 1.35,
      bladeSkew: 0.65,
      topFadeMm: 0,
      bottomFadeMm: 0,
    },
  },
  {
    id: 'flowing_bark',
    label: 'Flowing Bark',
    shortLabel: 'Bark',
    description: 'Seamless domain-warped organic ridged bark texture',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: true,
    usesTwist: true,
    starterDefaults: {
      type: 'flowing_bark',
      depthMm: 2.4,
      radialRepeats: 10,
      verticalRepeats: 6,
      twistDeg: 0,
      sharpness: 1.25,
    },
  },
  {
    id: 'heightmap',
    label: 'Heightmap',
    shortLabel: 'Heightmap',
    description: 'Custom grayscale PNG/JPG/SVG relief tile',
    undercutProne: true,
    usesRadialRepeats: true,
    usesVerticalRepeats: true,
    usesTwist: true,
    starterDefaults: {
      type: 'heightmap',
      depthMm: 1.5,
      radialRepeats: 12,
      verticalRepeats: 6,
      twistDeg: 0,
      sharpness: 1.0,
    },
  },
];

export function getWallPatternPreset(type: WallPatternType): WallPatternPresetMeta {
  return WALL_PATTERN_PRESETS.find((p) => p.id === type) ?? WALL_PATTERN_PRESETS[0];
}

export function isWallPatternActive(pattern?: WallPatternConfig | null): boolean {
  if (!pattern || pattern.type === 'none') return false;
  if (Math.abs(pattern.depthMm) <= 1e-4) return false;
  if (pattern.type === 'heightmap') {
    return Boolean(pattern.heightmap?.gridBase64 && pattern.heightmap.width > 0 && pattern.heightmap.height > 0);
  }
  return true;
}

export function isPatternUndercutProne(pattern?: WallPatternConfig | null): boolean {
  if (!pattern || pattern.type === 'none' || Math.abs(pattern.depthMm) <= 0.05) return false;
  const meta = getWallPatternPreset(pattern.type);
  if (meta.undercutProne) return true;
  if (pattern.type === 'flutes' && Math.abs(pattern.twistDeg) >= 10) return true;
  return false;
}

export interface WallPatternEvalContext {
  partCount: number;
  splitMode: SplitMode;
  partingPlaneAngleDeg: number;
  shrinkageScale: number;
  vesselHeightMm: number;
  /** Periodic cell count per radial wedge when alignToMouldParts is active (for Pour N× hammered Voronoi). */
  symmetryPeriodU?: number;
  /** Physical wet-scaled 3D surface coordinates (mm) for true circular concentric ripples across squircles. */
  surfaceXMm?: number;
  surfaceYMm?: number;
  /** Reference vessel mid-height wet radius (mm) for balanced ripple centers. */
  midRadiusMm?: number;
  /** Active global cross-section rotation around +Z (radians, e.g. 45° for 2-part radial squircle). */
  crossSectionRotationRad?: number;
  /** Active cross-section shape for face-centered ripple placement. */
  crossSectionShape?: CrossSectionShape;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function wrap01(x: number): number {
  const f = x - Math.floor(x);
  return f >= 1 ? 0 : f;
}

function modInt(a: number, m: number): number {
  const r = a % m;
  return r < 0 ? r + m : r;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function shapeUnit(val: number, sharpness: number): number {
  const s = Math.max(0.2, Math.min(2.5, sharpness));
  return Math.pow(clamp01(val), s);
}

function normalizeAngleRad(a: number): number {
  const r = a % TWO_PI;
  return r < 0 ? r + TWO_PI : r;
}

function angularDistanceRad(a: number, b: number): number {
  const diff = Math.abs(normalizeAngleRad(a) - normalizeAngleRad(b));
  return Math.min(diff, TWO_PI - diff);
}

/** Deterministic fast 2D integer hash returning [0, 1). */
function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

// ---------------------------------------------------------------------------
// Base64 & fflate Heightmap Codec (browser + Node/Vitest compatible)
// ---------------------------------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

const decodedHeightmapCache = new Map<string, Uint8Array>();
const MAX_CACHE_ENTRIES = 16;

export function encodeHeightmapGrid(luminance: Uint8Array): string {
  const compressed = deflateSync(luminance, { level: 6 });
  return bytesToBase64(compressed);
}

export function decodeHeightmapGrid(hm?: WallPatternHeightmap | null): Uint8Array | null {
  if (!hm || !hm.gridBase64 || hm.width <= 0 || hm.height <= 0) return null;
  const cacheKey = `${hm.width}x${hm.height}:${hm.gridBase64.length}:${hm.gridBase64.slice(0, 24)}:${hm.gridBase64.slice(-16)}`;
  const hit = decodedHeightmapCache.get(cacheKey);
  if (hit) return hit;

  try {
    const raw = inflateSync(base64ToBytes(hm.gridBase64));
    if (raw.length !== hm.width * hm.height) return null;
    if (decodedHeightmapCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = decodedHeightmapCache.keys().next().value;
      if (firstKey !== undefined) decodedHeightmapCache.delete(firstKey);
    }
    decodedHeightmapCache.set(cacheKey, raw);
    return raw;
  } catch {
    return null;
  }
}

export function createSyntheticHeightmap(
  luminance: Uint8Array,
  width: number,
  height: number,
  options?: { filename?: string; invert?: boolean; tileU?: number; tileV?: number; dataUrl?: string }
): WallPatternHeightmap {
  if (luminance.length !== width * height) {
    throw new Error(`Expected ${width * height} luminance samples, got ${luminance.length}.`);
  }
  return {
    dataUrl: options?.dataUrl ?? '',
    gridBase64: encodeHeightmapGrid(luminance),
    width,
    height,
    filename: options?.filename ?? 'synthetic.png',
    invert: options?.invert ?? false,
    tileU: Math.max(1, Math.round(options?.tileU ?? 6)),
    tileV: Math.max(1, Math.round(options?.tileV ?? 4)),
  };
}

function loadImageElementFromFile(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width || 256,
        height: img.naturalHeight || img.height || 256,
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image file. Use PNG, JPG, SVG, or WebP.'));
    };
    img.src = url;
  });
}

/**
 * Downsamples a user-uploaded PNG/JPG/SVG/WebP tile client-side onto an offscreen canvas,
 * converts it to a grayscale luminance grid (fflate-compressed base64) + compact preview dataUrl,
 * and steps resolution down if needed so the combined JSON payload stays comfortably under 150 KB.
 */
export async function processHeightmapFile(
  file: File,
  maxDim = 256,
  maxBytes = 150 * 1024
): Promise<WallPatternHeightmap> {
  const { source, width: srcW, height: srcH, cleanup } = await loadImageElementFromFile(file);
  try {
    const aspect = srcW > 0 && srcH > 0 ? srcW / srcH : 1;
    const dimSteps = [maxDim, 192, 128, 96].filter((d, idx, arr) => d <= maxDim && arr.indexOf(d) === idx);
    if (dimSteps.length === 0) dimSteps.push(128);

    let best: WallPatternHeightmap | null = null;
    for (const cap of dimSteps) {
      const w = aspect >= 1 ? Math.max(8, Math.round(cap)) : Math.max(8, Math.round(cap * aspect));
      const h = aspect >= 1 ? Math.max(8, Math.round(cap / aspect)) : Math.max(8, Math.round(cap));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('2D Canvas context unavailable for heightmap decoding.');

      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(source, 0, 0, w, h);

      const imgData = ctx.getImageData(0, 0, w, h);
      const rgba = imgData.data;
      const lum = new Uint8Array(w * h);

      for (let i = 0; i < lum.length; i++) {
        const p = i * 4;
        const alpha = rgba[p + 3] / 255;
        const gray = Math.round((0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) * alpha);
        lum[i] = gray;
        rgba[p] = gray;
        rgba[p + 1] = gray;
        rgba[p + 2] = gray;
        rgba[p + 3] = 255;
      }

      ctx.putImageData(imgData, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      const gridBase64 = encodeHeightmapGrid(lum);

      best = {
        dataUrl,
        gridBase64,
        width: w,
        height: h,
        filename: file.name,
        invert: false,
        tileU: 6,
        tileV: 4,
      };

      if (dataUrl.length + gridBase64.length <= maxBytes) {
        return best;
      }
    }

    if (!best) throw new Error('Failed to generate heightmap.');
    // If preview PNG is still slightly large, keep compact compressed grid and drop oversized preview URL
    if (best.dataUrl.length + best.gridBase64.length > maxBytes) {
      const thumbCap = 96;
      const tw = aspect >= 1 ? thumbCap : Math.max(16, Math.round(thumbCap * aspect));
      const th = aspect >= 1 ? Math.max(16, Math.round(thumbCap / aspect)) : thumbCap;
      const tCanvas = document.createElement('canvas');
      tCanvas.width = tw;
      tCanvas.height = th;
      const tCtx = tCanvas.getContext('2d');
      if (tCtx) {
        tCtx.drawImage(source, 0, 0, tw, th);
        best.dataUrl = tCanvas.toDataURL('image/jpeg', 0.72);
      }
    }
    return best;
  } finally {
    cleanup();
  }
}

// ---------------------------------------------------------------------------
// Seam Feathering & Pattern Evaluators
// ---------------------------------------------------------------------------

/**
 * Smooth cubic attenuation to 0 mm around mould parting planes:
 * - In `radial` multi-part mode: k * 2π / partCount
 * - In `planar_2part` mode: partingPlaneAngleDeg and partingPlaneAngleDeg + 180°
 */
export function evaluateSeamFeatherMask(
  thetaRad: number,
  seamFeatherDeg: number,
  partCount: number,
  splitMode: SplitMode,
  partingPlaneAngleDeg: number
): number {
  if (seamFeatherDeg <= 0.05) return 1.0;
  const featherRad = (Math.min(18, seamFeatherDeg) * Math.PI) / 180;

  let minDist = Math.PI;
  if (splitMode === 'planar_2part') {
    const a0 = (partingPlaneAngleDeg * Math.PI) / 180;
    const a1 = a0 + Math.PI;
    minDist = Math.min(angularDistanceRad(thetaRad, a0), angularDistanceRad(thetaRad, a1));
  } else if (partCount >= 2) {
    const sector = TWO_PI / partCount;
    const aNorm = normalizeAngleRad(thetaRad);
    const local = aNorm % sector;
    minDist = Math.min(local, sector - local);
  } else {
    return 1.0;
  }

  return smoothstep(0, featherRad, minDist);
}

function evalScallops(ux: number, vy: number): number {
  // Staggered overlapping arched lobes continuous across U and V
  const baseRow = Math.floor(vy);
  let best = 0;
  for (let dj = -1; dj <= 1; dj++) {
    const row = baseRow + dj;
    const shift = (modInt(row, 2) === 1 ? 0.5 : 0.0);
    const col = Math.floor(ux + shift);
    const fx = ux + shift - (col + 0.5); // [-0.5, 0.5]
    const fy = vy - row; // relative height above row baseline
    // Arched dome extending downward from lip arc
    if (fy >= -0.05 && fy <= 1.25) {
      const dx = fx / 0.52;
      const dy = (fy - 0.12) / 0.96;
      const r2 = dx * dx + dy * dy;
      if (r2 < 1.0) {
        // Raised rounded lip fading smoothly toward the overlapping scale beneath
        const lobe = Math.sqrt(Math.max(0, 1.0 - r2));
        const weighted = lobe * (0.65 + 0.35 * clamp01(1.0 - fy * 0.65));
        if (weighted > best) best = weighted;
      }
    }
  }
  return clamp01(best);
}

function evalHammeredPeriodic(
  ux: number,
  vy: number,
  periodU: number,
  periodV: number
): number {
  const ix = Math.floor(ux);
  const iy = Math.floor(vy);
  let minD2 = 10.0;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      // Wrap cell coordinate modulo periodU so radial wedges share bit-identical dimples
      const wcx = modInt(cx, periodU);
      const wcy = modInt(cy, periodV);
      const px = cx + 0.18 + 0.64 * hash2(wcx, wcy, 17);
      const py = cy + 0.18 + 0.64 * hash2(wcx, wcy, 53);
      const dx = ux - px;
      const dy = vy - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < minD2) minD2 = d2;
    }
  }

  const d1 = Math.sqrt(minD2);
  // Smooth concave bowl profile peaking at dimple center (1.0), flat ridge at 0.0
  const norm = clamp01(1.0 - (d1 / 0.72) * (d1 / 0.72));
  return norm * norm * (3 - 2 * norm);
}

function evalHoneycomb(ux: number, vy: number): number {
  // Two staggered regular hex sub-lattices with exact horizontal period = 1.0
  const hy = vy * SQRT3;

  // Sub-lattice A centered at (round(ux), round(hy / SQRT3) * SQRT3)
  const ax = Math.round(ux);
  const ay = Math.round(hy / SQRT3) * SQRT3;
  const dax = Math.abs(ux - ax);
  const day = Math.abs(hy - ay);
  const distA = Math.max(dax, dax * 0.5 + day * SQRT3_HALF);

  // Sub-lattice B centered at (round(ux - 0.5) + 0.5, (round(hy / SQRT3 - 0.5) + 0.5) * SQRT3)
  const bx = Math.round(ux - 0.5) + 0.5;
  const by = (Math.round(hy / SQRT3 - 0.5) + 0.5) * SQRT3;
  const dbx = Math.abs(ux - bx);
  const dby = Math.abs(hy - by);
  const distB = Math.max(dbx, dbx * 0.5 + dby * SQRT3_HALF);

  const hexDist = Math.min(distA, distB); // 0 at cell center, 0.5 at cell boundary
  return clamp01(1.0 - hexDist / 0.5);
}

function sampleHeightmapBilinear(
  uNorm: number,
  vNorm: number,
  hm: WallPatternHeightmap
): number {
  const grid = decodeHeightmapGrid(hm);
  if (!grid) return 0;

  const w = hm.width;
  const h = hm.height;
  const tu = Math.max(1, hm.tileU);
  const tv = Math.max(1, hm.tileV);

  const uTile = wrap01(uNorm * tu);
  const vTile = wrap01(vNorm * tv);

  // Wrap seamlessly in U; upright V orientation (bottom of image at foot, top at rim)
  const gx = uTile * w;
  const gy = (1 - vTile) * (h - 1);

  const x0 = modInt(Math.floor(gx), w);
  const x1 = modInt(x0 + 1, w);
  const tx = gx - Math.floor(gx);

  const y0 = Math.max(0, Math.min(h - 1, Math.floor(gy)));
  const y1 = Math.max(0, Math.min(h - 1, y0 + 1));
  const ty = Math.max(0, Math.min(1, gy - y0));

  const v00 = grid[y0 * w + x0];
  const v10 = grid[y0 * w + x1];
  const v01 = grid[y1 * w + x0];
  const v11 = grid[y1 * w + x1];

  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  const raw = (top + (bot - top) * ty) / 255;
  return hm.invert ? 1 - raw : raw;
}

function sminPoly(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0.0) / Math.max(1e-6, k);
  return Math.min(a, b) - h * h * k * 0.25;
}

function hash3(ix: number, iy: number, iz: number): number {
  let h =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(iz, 2147483647) +
    Math.imul(ix ^ iz, 1274126177);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  const x00 = n000 + (n100 - n000) * ux;
  const x10 = n010 + (n110 - n010) * ux;
  const x01 = n001 + (n101 - n001) * ux;
  const x11 = n011 + (n111 - n011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function evalConcentricRipple(
  thetaRad: number,
  zMm: number,
  hWet: number,
  pattern: WallPatternConfig,
  ctx: WallPatternEvalContext
): number {
  const rMid = Math.max(12, ctx.midRadiusMm ?? 42);
  const px = ctx.surfaceXMm ?? rMid * Math.cos(thetaRad);
  const py = ctx.surfaceYMm ?? rMid * Math.sin(thetaRad);
  const pz = zMm;
  const cz = 0.5 * hWet;
  const rot = ctx.crossSectionRotationRad ?? 0;

  let centerCount = 4;
  let angleOffset = rot;
  if (ctx.crossSectionShape === 'squircle') {
    centerCount = 4;
    angleOffset = rot; // dead-center on all 4 squircle flat faces
  } else if (ctx.splitMode === 'radial' && ctx.partCount >= 2 && pattern.alignToMouldParts) {
    centerCount = ctx.partCount;
    angleOffset = Math.PI / centerCount; // dead-center on each radial wedge
  } else {
    centerCount = pattern.radialRepeats <= 10 ? 2 : 4;
    angleOffset = rot;
  }

  let dSmooth = Infinity;
  for (let k = 0; k < centerCount; k++) {
    const a = (k / centerCount) * TWO_PI + angleOffset;
    const cx = rMid * Math.cos(a);
    const cy = rMid * Math.sin(a);
    const d = Math.hypot(px - cx, py - cy, pz - cz);
    dSmooth = k === 0 ? d : sminPoly(dSmooth, d, 4.5);
  }

  const V = Math.max(1, Math.round(pattern.verticalRepeats));
  const wavelengthMm = Math.max(4.5, hWet / V);
  const phaseRad = ((pattern.phaseDeg || 0) * Math.PI) / 180;
  return 0.5 - 0.5 * Math.cos((TWO_PI * dSmooth) / wavelengthMm + phaseRad);
}

function evalFlowingBark(
  uNorm: number,
  v: number,
  U: number,
  V: number,
  pattern: WallPatternConfig,
  ctx: WallPatternEvalContext
): number {
  const radialMulti = ctx.splitMode === 'radial' && ctx.partCount >= 2;
  // When aligned in radial multi-part mode, fold angular coordinate per wedge for exact Pour N× symmetry
  const angle =
    radialMulti && pattern.alignToMouldParts
      ? uNorm * TWO_PI * ctx.partCount
      : uNorm * TWO_PI;

  const radScale = Math.max(1.2, U * 0.28);
  const zScale = Math.max(1.0, V * 0.48);

  const cx = Math.cos(angle) * radScale;
  const cy = Math.sin(angle) * radScale;
  const cz = v * zScale;

  // Domain-warped 2-octave ridged noise in continuous 3D cylinder coordinates (zero seam, castable ridges)
  const warpX = (noise3(cx * 0.9 + 3.1, cy * 0.9 - 1.7, cz * 0.7 + 5.2) - 0.5) * 1.6;
  const warpY = (noise3(cx * 0.9 - 4.3, cy * 0.9 + 2.9, cz * 0.7 - 2.1) - 0.5) * 1.6;
  const warpZ = (noise3(cx * 0.7 + 1.4, cy * 0.7 + 6.3, cz * 0.8 + 0.9) - 0.5) * 0.75;

  const n1 = noise3((cx + warpX) * 1.65, (cy + warpY) * 1.65, (cz + warpZ) * 0.95);
  const r1 = 1.0 - Math.abs(2.0 * n1 - 1.0);

  const n2 = noise3((cx + warpX * 0.6) * 3.1 + 7.4, (cy + warpY * 0.6) * 3.1 - 3.8, (cz + warpZ * 0.5) * 1.75 + 2.2);
  const r2 = 1.0 - Math.abs(2.0 * n2 - 1.0);

  return clamp01(r1 * 0.72 + r2 * 0.28);
}

/**
 * Evaluates signed radial wall displacement in mm at `(thetaRad, zMm, vArcNorm)`.
 * - Vertical pattern frequency uses arc-length normalized coordinate `vArcNorm ∈ [0, 1]`
 *   so patterns stay evenly proportioned across flared shoulders and bowls.
 * - Rim & foot margins use physical wet-scaled heights (`bottomFadeMm * shrinkageScale`,
 *   `topFadeMm * shrinkageScale`) so drinking rim and foot stay strictly smooth.
 * - Seam feathering attenuates smoothly to 0 mm at parting planes in BOTH radial and planar_2part modes.
 */
export function evaluateWallPatternDisplacementMm(
  thetaRad: number,
  zMm: number,
  vArcNorm: number,
  pattern: WallPatternConfig,
  ctx: WallPatternEvalContext
): number {
  if (!isWallPatternActive(pattern)) return 0;

  const hWet = Math.max(1, ctx.vesselHeightMm);
  const scale = Math.max(0.5, ctx.shrinkageScale || 1);
  const bottomFadeWet = Math.max(0, pattern.bottomFadeMm) * scale;
  const topFadeWet = Math.max(0, pattern.topFadeMm) * scale;

  const bottomMask = bottomFadeWet > 0.01 ? smoothstep(0, bottomFadeWet, zMm) : 1;
  const topMask = topFadeWet > 0.01 ? smoothstep(0, topFadeWet, hWet - zMm) : 1;
  const marginMask = bottomMask * topMask;
  if (marginMask <= 1e-6) return 0;

  const seamMask = evaluateSeamFeatherMask(
    thetaRad,
    pattern.seamFeatherDeg,
    ctx.partCount,
    ctx.splitMode,
    ctx.partingPlaneAngleDeg
  );
  if (seamMask <= 1e-6) return 0;

  const v = clamp01(vArcNorm);
  const U = Math.max(1, Math.round(pattern.radialRepeats));
  const V = Math.max(1, Math.round(pattern.verticalRepeats));
  const phaseTurns = (pattern.phaseDeg || 0) / 360;
  const twistTurns = pattern.type === 'throwing_rings' ? 0 : ((pattern.twistDeg || 0) / 360) * v;
  const uNorm = wrap01(thetaRad / TWO_PI + phaseTurns + twistTurns);
  const ux = uNorm * U;
  const vy = v * V;
  const sh = Math.max(0.2, Math.min(2.5, pattern.sharpness || 1.0));

  let norm = 0;

  switch (pattern.type) {
    case 'flutes':
    case 'twist_ribs': {
      // Exact valley (0) at uNorm = k / U so aligned radial seams sit cleanly in troughs
      norm = shapeUnit(0.5 - 0.5 * Math.cos(TWO_PI * ux), sh);
      break;
    }
    case 'scallops': {
      norm = shapeUnit(evalScallops(ux, vy), sh);
      break;
    }
    case 'throwing_rings': {
      const pRad = phaseTurns * TWO_PI;
      const base =
        0.5 -
        0.42 * Math.cos(TWO_PI * vy + pRad) -
        0.08 * Math.cos(4 * Math.PI * vy + 2 * pRad + 0.6);
      norm = shapeUnit(base, sh);
      break;
    }
    case 'diamond_quilt': {
      const a = Math.abs(2 * wrap01(ux + vy) - 1);
      const b = Math.abs(2 * wrap01(ux - vy) - 1);
      norm = shapeUnit(1.0 - Math.max(a, b), sh);
      break;
    }
    case 'chevron': {
      const zig = Math.abs(2 * wrap01(ux) - 1);
      norm = shapeUnit(0.5 - 0.5 * Math.cos(TWO_PI * (vy + 0.65 * zig)), sh);
      break;
    }
    case 'organic_wave': {
      const w1 = Math.sin(TWO_PI * (ux + 0.35 * Math.sin(TWO_PI * vy)));
      const w2 = Math.cos(TWO_PI * (vy - 0.25 * Math.cos(TWO_PI * ux)));
      norm = shapeUnit(0.5 + 0.32 * w1 + 0.18 * w2, sh);
      break;
    }
    case 'hammered': {
      const periodU =
        ctx.symmetryPeriodU && ctx.symmetryPeriodU >= 1
          ? Math.round(ctx.symmetryPeriodU)
          : U;
      norm = shapeUnit(evalHammeredPeriodic(ux, vy, Math.max(1, periodU), V), sh);
      break;
    }
    case 'honeycomb': {
      norm = shapeUnit(evalHoneycomb(ux, vy), sh);
      break;
    }
    case 'concentric_ripple': {
      norm = shapeUnit(evalConcentricRipple(thetaRad, zMm, hWet, pattern, ctx), sh);
      break;
    }
    case 'sawtooth_blade': {
      const skew = Math.max(-0.85, Math.min(0.85, pattern.bladeSkew ?? 0.65));
      const f = wrap01(ux);
      const peak = Math.max(0.08, Math.min(0.92, 0.5 + 0.45 * skew));
      const w = f < peak ? f / peak : (1.0 - f) / (1.0 - peak);
      norm = shapeUnit(w, sh);
      break;
    }
    case 'flowing_bark': {
      norm = shapeUnit(evalFlowingBark(uNorm, v, U, V, pattern, ctx), sh);
      break;
    }
    case 'heightmap': {
      if (pattern.heightmap) {
        norm = shapeUnit(sampleHeightmapBilinear(uNorm, v, pattern.heightmap), sh);
      }
      break;
    }
    default:
      return 0;
  }

  return norm * pattern.depthMm * scale * marginMask * seamMask;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return Math.max(1, x);
}

/**
 * Computes mobile-friendly adaptive lathe subdivisions for active wall patterns & cross-sections:
 * - `segU` capped at 168 (snapped to clean multiples of `sides` and/or `partCount` so sharp corners and seams land on vertices)
 * - `segV` capped at 104 (scaled to vertical pattern frequency & body twist)
 */
export function computeAdaptiveWallSubdivisions(
  pattern: WallPatternConfig | undefined,
  modifiers: SurfaceModifiers,
  baseRadialSegments: number,
  partCount: number,
  splitMode: SplitMode,
  crossSection?: CrossSectionConfig | null
): { segU: number; segV: number } {
  const active = isWallPatternActive(pattern);
  const cs = crossSection ?? modifiers.crossSection;
  const csActive = Boolean(cs && (cs.shape !== 'circle' || cs.loftMode === 'origami' || Math.abs(cs.bodyTwistDeg) > 0.1));
  const legacyAngular = Math.max(
    modifiers.enabled ? modifiers.fluteCount * 8 : 0,
    modifiers.enabled ? modifiers.facetCount * 6 : 0,
    baseRadialSegments
  );

  if (!active && !csActive) {
    return {
      segU: Math.max(48, Math.min(168, legacyAngular)),
      segV: modifiers.enabled && Math.abs(modifiers.twistDeg) > 5 ? 36 : 0,
    };
  }

  const radialMulti = splitMode === 'radial' && partCount >= 2;
  const maxU = 168;
  const maxV = 104;

  let desiredU = Math.max(96, legacyAngular);
  let desiredV = 56;

  if (active && pattern) {
    switch (pattern.type) {
      case 'throwing_rings':
        desiredU = Math.max(64, baseRadialSegments);
        desiredV = Math.max(64, Math.min(maxV, Math.round(pattern.verticalRepeats * 6)));
        break;
      case 'flutes':
      case 'twist_ribs':
      case 'sawtooth_blade':
        desiredU = Math.max(120, Math.round(pattern.radialRepeats * 10));
        desiredV = Math.abs(pattern.twistDeg) > 5 ? 72 : 48;
        break;
      case 'concentric_ripple':
        desiredU = 144;
        desiredV = Math.max(76, Math.min(maxV, Math.round(pattern.verticalRepeats * 9)));
        break;
      case 'flowing_bark':
        desiredU = 132;
        desiredV = 84;
        break;
      case 'heightmap': {
        const tu = pattern.heightmap?.tileU ?? 6;
        const tv = pattern.heightmap?.tileV ?? 4;
        desiredU = Math.max(128, Math.round(tu * 24));
        desiredV = Math.max(64, Math.round(tv * 22));
        break;
      }
      default:
        desiredU = Math.max(120, Math.round(pattern.radialRepeats * 11));
        desiredV = Math.max(64, Math.round(pattern.verticalRepeats * 10));
        break;
    }
  } else if (csActive && cs) {
    if (cs.shape === 'squircle' || cs.shape === 'oval') {
      desiredU = 128;
    } else if (cs.shape === 'polygon' || cs.shape === 'cusped_lobes' || cs.shape === 'sawtooth') {
      desiredU = Math.max(96, Math.round(cs.sides * 10));
    }
    desiredV = Math.abs(cs.bodyTwistDeg) > 5 ? 72 : 48;
  }

  // Ensure smooth full-body twist up to ±360° has ample vertical rings
  if (cs && Math.abs(cs.bodyTwistDeg) > 5) {
    const twistV = Math.min(maxV, Math.max(48, Math.ceil(Math.abs(cs.bodyTwistDeg) / 4) + 24));
    desiredV = Math.max(desiredV, twistV);
  }

  let segU = Math.max(64, Math.min(maxU, desiredU));

  // Snap segU cleanly to sharp-corner multiples (`sides`) and radial `partCount` seams
  const needsSidesSnap = Boolean(
    cs &&
      cs.loftMode === 'smooth' &&
      (cs.shape === 'polygon' || cs.shape === 'cusped_lobes' || cs.shape === 'sawtooth')
  );

  let snapUnit = 1;
  if (needsSidesSnap && cs) {
    const sides = Math.max(3, Math.min(16, Math.round(cs.sides || 6)));
    snapUnit = sides;
    // Prefer 2 * sides when it keeps reasonable resolution inside the mobile cap so both crests & midpoints hit vertices
    if (radialMulti && sides % partCount === 0) {
      snapUnit = sides;
    } else if (radialMulti) {
      const lcm = (sides * partCount) / gcdInt(sides, partCount);
      if (lcm <= 56) snapUnit = lcm;
    }
    if (snapUnit * 2 <= 56 && maxU / (snapUnit * 2) >= 3) {
      snapUnit *= 2;
    }
  } else if (radialMulti) {
    snapUnit = partCount;
  }

  if (snapUnit > 1) {
    segU = Math.floor(segU / snapUnit) * snapUnit;
    if (segU < Math.min(maxU, snapUnit * 2)) {
      segU = Math.floor(maxU / snapUnit) * snapUnit;
    }
    segU = Math.max(snapUnit, Math.min(maxU, segU));
  }

  const segV = Math.max(40, Math.min(maxV, desiredV));
  return { segU, segV };
}
