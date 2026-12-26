import type { ProfilePoint, Vec2 } from '../types/project';

function perpDistance(pt: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return Math.hypot(pt[0] - a[0], pt[1] - a[1]);
  return Math.abs(dy * pt[0] - dx * pt[1] + b[0] * a[1] - b[1] * a[0]) / len;
}

function rdpRecursive(pts: Vec2[], epsilon: number): Vec2[] {
  if (pts.length <= 2) return pts;
  let maxDist = 0;
  let index = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDistance(pts[i], pts[0], pts[pts.length - 1]);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpRecursive(pts.slice(0, index + 1), epsilon);
    const right = rdpRecursive(pts.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [pts[0], pts[pts.length - 1]];
}

/**
 * Simplifies dense 2D profile samples [r, y] into 5..maxPoints clean, monotonic
 * editable control points grounded at y = 0.
 */
export function simplifyProfilePointsRDP(
  points: Vec2[],
  epsilonMm = 1.6,
  maxPoints = 10
): ProfilePoint[] {
  if (points.length < 2) {
    return [
      { id: 't0', r: 28, y: 0 },
      { id: 't1', r: 36, y: 100 },
    ];
  }

  let eps = Math.max(0.2, epsilonMm);
  let simplified = rdpRecursive(points, eps);
  while (simplified.length > maxPoints && eps < 25) {
    eps *= 1.35;
    simplified = rdpRecursive(points, eps);
  }

  const out: ProfilePoint[] = [];
  for (let i = 0; i < simplified.length; i++) {
    const r = Math.max(4, Math.min(105, Math.round(simplified[i][0] * 2) / 2));
    let y = Math.max(0, Math.round(simplified[i][1] * 2) / 2);
    if (i === 0) y = 0;
    else if (y <= out[out.length - 1].y + 1) y = out[out.length - 1].y + 1;
    out.push({ id: `t${i}`, r, y });
  }
  return out;
}

/**
 * Converts raw polygon points (any coordinate system / Y-down SVG) into a right-half
 * radial profile scaled to `targetHeightMm`.
 */
function rawOutlinePointsToProfile(rawPts: Vec2[], targetHeightMm: number): ProfilePoint[] {
  if (rawPts.length < 3) {
    throw new Error('Outline contains too few points to trace a profile.');
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of rawPts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const rawH = Math.max(1e-4, maxY - minY);
  const centerX = 0.5 * (minX + maxX);
  const scale = Math.max(20, targetHeightMm) / rawH;

  // Bucket points into vertical slices from bottom (y=0) to top (y=targetHeightMm)
  // SVG/Image Y goes downward, so bottom is maxY -> y=0
  const bins = 40;
  const maxRadiusByBin = new Float32Array(bins + 1);
  const hasSample = new Uint8Array(bins + 1);

  for (const [x, y] of rawPts) {
    const normY = (maxY - y) / rawH; // 0 = bottom, 1 = top
    const b = Math.max(0, Math.min(bins, Math.round(normY * bins)));
    const r = Math.abs(x - centerX) * scale;
    if (!hasSample[b] || r > maxRadiusByBin[b]) {
      maxRadiusByBin[b] = r;
      hasSample[b] = 1;
    }
  }

  // Linearly interpolate any empty vertical bins
  const sampled: Vec2[] = [];
  let lastValidR = 30;
  for (let b = 0; b <= bins; b++) {
    if (hasSample[b]) {
      lastValidR = maxRadiusByBin[b];
      sampled.push([lastValidR, (b / bins) * targetHeightMm]);
    } else if (b === 0 || b === bins) {
      sampled.push([lastValidR, (b / bins) * targetHeightMm]);
    }
  }

  return simplifyProfilePointsRDP(sampled, Math.max(1.2, targetHeightMm * 0.015), 10);
}

/**
 * Pure Node/Browser SVG path `d` sampler (supports M, L, H, V, Q, C, Z).
 */
export function traceSvgPathString(d: string, targetHeightMm = 120): ProfilePoint[] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const pts: Vec2[] = [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;

  const num = () => Number(tokens[i++]);
  const isNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
    }
    if (cmd === 'M' || cmd === 'm') {
      const rel = cmd === 'm';
      let first = true;
      while (isNum()) {
        const x = (rel ? cx : 0) + num();
        const y = (rel ? cy : 0) + num();
        cx = x;
        cy = y;
        if (first) {
          startX = x;
          startY = y;
          first = false;
        }
        pts.push([x, y]);
      }
      cmd = rel ? 'l' : 'L';
    } else if (cmd === 'L' || cmd === 'l') {
      const rel = cmd === 'l';
      while (isNum()) {
        cx = (rel ? cx : 0) + num();
        cy = (rel ? cy : 0) + num();
        pts.push([cx, cy]);
      }
    } else if (cmd === 'H' || cmd === 'h') {
      const rel = cmd === 'h';
      while (isNum()) {
        cx = (rel ? cx : 0) + num();
        pts.push([cx, cy]);
      }
    } else if (cmd === 'V' || cmd === 'v') {
      const rel = cmd === 'v';
      while (isNum()) {
        cy = (rel ? cy : 0) + num();
        pts.push([cx, cy]);
      }
    } else if (cmd === 'Q' || cmd === 'q') {
      const rel = cmd === 'q';
      while (isNum()) {
        const x1 = (rel ? cx : 0) + num();
        const y1 = (rel ? cy : 0) + num();
        const x2 = (rel ? cx : 0) + num();
        const y2 = (rel ? cy : 0) + num();
        for (let s = 1; s <= 6; s++) {
          const t = s / 6;
          const u = 1 - t;
          pts.push([
            u * u * cx + 2 * u * t * x1 + t * t * x2,
            u * u * cy + 2 * u * t * y1 + t * t * y2,
          ]);
        }
        cx = x2;
        cy = y2;
      }
    } else if (cmd === 'C' || cmd === 'c') {
      const rel = cmd === 'c';
      while (isNum()) {
        const x1 = (rel ? cx : 0) + num();
        const y1 = (rel ? cy : 0) + num();
        const x2 = (rel ? cx : 0) + num();
        const y2 = (rel ? cy : 0) + num();
        const x3 = (rel ? cx : 0) + num();
        const y3 = (rel ? cy : 0) + num();
        for (let s = 1; s <= 8; s++) {
          const t = s / 8;
          const u = 1 - t;
          pts.push([
            u * u * u * cx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
            u * u * u * cy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
          ]);
        }
        cx = x3;
        cy = y3;
      }
    } else if (cmd === 'Z' || cmd === 'z') {
      cx = startX;
      cy = startY;
    } else {
      // Skip unsupported token safely
      if (isNum()) i++;
    }
  }

  return rawOutlinePointsToProfile(pts, targetHeightMm);
}

/**
 * Traces the largest `<path>`, `<polygon>`, or `<polyline>` in an SVG text document.
 */
export function traceSvgDocument(svgText: string, targetHeightMm = 120): ProfilePoint[] {
  const pathMatch = svgText.match(/<path[^>]*\bd="([^"]+)"/i);
  if (pathMatch) {
    return traceSvgPathString(pathMatch[1], targetHeightMm);
  }
  const polyMatch = svgText.match(/<(?:polygon|polyline)[^>]*\bpoints="([^"]+)"/i);
  if (polyMatch) {
    const nums = polyMatch[1].match(/[-+]?(?:\d+\.?\d*|\.\d+)/g)?.map(Number) ?? [];
    const pts: Vec2[] = [];
    for (let i = 0; i + 1 < nums.length; i += 2) {
      pts.push([nums[i], nums[i + 1]]);
    }
    return rawOutlinePointsToProfile(pts, targetHeightMm);
  }
  throw new Error('SVG contains no <path>, <polygon>, or <polyline> silhouette.');
}

/**
 * Traces a binary foreground mask (1 = vessel silhouette, 0 = background) into editable ProfilePoints.
 */
export function traceBinaryMaskToProfile(
  mask: Uint8Array,
  width: number,
  height: number,
  targetHeightMm = 120
): ProfilePoint[] {
  let minY = height;
  let maxY = -1;
  const rowLeft = new Int32Array(height).fill(-1);
  const rowRight = new Int32Array(height).fill(-1);

  for (let y = 0; y < height; y++) {
    let left = -1;
    let right = -1;
    const base = y * width;
    for (let x = 0; x < width; x++) {
      if (mask[base + x]) {
        if (left === -1) left = x;
        right = x;
      }
    }
    if (left !== -1) {
      rowLeft[y] = left;
      rowRight[y] = right;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxY <= minY + 2) {
    throw new Error('No silhouette detected in image. Use a high-contrast outline on a solid background.');
  }

  const rawH = maxY - minY;
  const scale = Math.max(20, targetHeightMm) / rawH;
  const rawProfile: Vec2[] = [];
  for (let y = maxY; y >= minY; y--) {
    if (rowLeft[y] === -1) continue;
    const halfW = 0.5 * (rowRight[y] - rowLeft[y] + 1);
    rawProfile.push([halfW * scale, (maxY - y) * scale]);
  }

  // Smooth 3-point moving average to remove single-pixel stair steps
  const smoothed: Vec2[] = rawProfile.map(([r, y], i) => {
    const rPrev = rawProfile[Math.max(0, i - 1)][0];
    const rNext = rawProfile[Math.min(rawProfile.length - 1, i + 1)][0];
    return [(rPrev + r * 2 + rNext) / 4, y];
  });

  return simplifyProfilePointsRDP(smoothed, Math.max(1.2, targetHeightMm * 0.015), 10);
}

/**
 * Browser canvas helper that loads a PNG/JPG silhouette and traces editable ProfilePoints.
 */
export async function traceImageFile(file: File, targetHeightMm = 120): Promise<ProfilePoint[]> {
  if (file.name.toLowerCase().endsWith('.svg') || file.type === 'image/svg+xml') {
    const text = await file.text();
    return traceSvgDocument(text, targetHeightMm);
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load image file.'));
      el.src = url;
    });

    const maxSide = 220;
    const ratio = Math.min(1, maxSide / Math.max(img.width, img.height));
    const w = Math.max(8, Math.round(img.width * ratio));
    const h = Math.max(8, Math.round(img.height * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(img, 0, 0, w, h);

    const data = ctx.getImageData(0, 0, w, h).data;
    // Estimate background luminance from 4 corner pixels
    const sampleLum = (px: number, py: number) => {
      const idx = (py * w + px) * 4;
      return 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    };
    const bgLum =
      (sampleLum(0, 0) + sampleLum(w - 1, 0) + sampleLum(0, h - 1) + sampleLum(w - 1, h - 1)) / 4;
    const bgAlpha = data[3];

    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const a = data[i * 4 + 3];
      if (bgAlpha < 30) {
        mask[i] = a > 120 ? 1 : 0;
      } else {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        mask[i] = Math.abs(lum - bgLum) > 40 ? 1 : 0;
      }
    }

    return traceBinaryMaskToProfile(mask, w, h, targetHeightMm);
  } finally {
    URL.revokeObjectURL(url);
  }
}
