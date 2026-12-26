export interface PackableItem {
  id: string;
  name: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
}

export interface BedPackOptions {
  /** Printer build plate X size in mm (e.g. 256, 350). */
  bedWidthMm: number;
  /** Printer build plate Y size in mm (defaults to bedWidthMm). */
  bedDepthMm?: number;
  /** Edge keep-out margin around perimeter of plate in mm (default 6 mm). */
  marginMm?: number;
  /** Minimum clearance gap between neighboring parts in mm (default 8 mm). */
  gapMm?: number;
  /** Allow 90° Z-axis rotation during 2D bin packing (default true). */
  allowRotate90?: boolean;
}

export interface PlacedItem {
  id: string;
  name: string;
  rotated90: boolean;
  /** Placed bounding box width (X) in mm (after optional 90° rotation). */
  widthMm: number;
  /** Placed bounding box depth (Y) in mm (after optional 90° rotation). */
  depthMm: number;
  /** Item height (Z) in mm. */
  heightMm: number;
  /** World-space min/max corners in bed coordinates [0..bedWidthMm, 0..bedDepthMm]. */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Center position in bed coordinates [0..bedWidthMm, 0..bedDepthMm]. */
  centerX: number;
  centerY: number;
}

export interface PackedPlate {
  plateNumber: number;
  bedWidthMm: number;
  bedDepthMm: number;
  marginMm: number;
  gapMm: number;
  placements: PlacedItem[];
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface OpenPlate {
  freeRects: Rect[];
  placed: Array<{
    item: PackableItem;
    x: number;
    y: number;
    w: number;
    h: number;
    rotated90: boolean;
  }>;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function isContained(inner: Rect, outer: Rect): boolean {
  return (
    inner.x >= outer.x - 1e-6 &&
    inner.y >= outer.y - 1e-6 &&
    inner.x + inner.w <= outer.x + outer.w + 1e-6 &&
    inner.y + inner.h <= outer.y + outer.h + 1e-6
  );
}

/**
 * Splits intersecting free rectangles around a newly placed expanded rectangle
 * (standard MaxRects subdivision) and prunes dominated sub-rectangles.
 */
function splitFreeRects(freeRects: Rect[], used: Rect): Rect[] {
  const next: Rect[] = [];

  for (const r of freeRects) {
    if (!rectsOverlap(r, used)) {
      next.push(r);
      continue;
    }

    // Left sliver
    if (used.x > r.x) {
      next.push({ x: r.x, y: r.y, w: used.x - r.x, h: r.h });
    }
    // Right sliver
    if (used.x + used.w < r.x + r.w) {
      next.push({
        x: used.x + used.w,
        y: r.y,
        w: r.x + r.w - (used.x + used.w),
        h: r.h,
      });
    }
    // Bottom sliver
    if (used.y > r.y) {
      next.push({ x: r.x, y: r.y, w: r.w, h: used.y - r.y });
    }
    // Top sliver
    if (used.y + used.h < r.y + r.h) {
      next.push({
        x: r.x,
        y: used.y + used.h,
        w: r.w,
        h: r.y + r.h - (used.y + used.h),
      });
    }
  }

  // Filter out tiny slivers and rectangles completely contained inside another
  const valid = next.filter((r) => r.w > 1e-4 && r.h > 1e-4);
  const pruned: Rect[] = [];
  for (let i = 0; i < valid.length; i++) {
    let dominated = false;
    for (let j = 0; j < valid.length; j++) {
      if (i !== j && isContained(valid[i], valid[j])) {
        // Tie-break stably by index
        if (
          valid[i].w * valid[i].h < valid[j].w * valid[j].h - 1e-6 ||
          i > j
        ) {
          dominated = true;
          break;
        }
      }
    }
    if (!dominated) pruned.push(valid[i]);
  }
  return pruned;
}

interface FitCandidate {
  x: number;
  y: number;
  w: number;
  h: number;
  rotated90: boolean;
  shortSideFit: number;
  longSideFit: number;
}

function findBestPlacement(
  plate: OpenPlate,
  itemW: number,
  itemD: number,
  usableW: number,
  usableD: number,
  allowRotate90: boolean
): FitCandidate | null {
  let best: FitCandidate | null = null;

  const tryOrient = (w: number, h: number, rotated90: boolean) => {
    if (w > usableW + 1e-6 || h > usableD + 1e-6) return;
    for (const fr of plate.freeRects) {
      if (w <= fr.w + 1e-6 && h <= fr.h + 1e-6) {
        const leftOverX = fr.w - w;
        const leftOverY = fr.h - h;
        const shortSideFit = Math.min(leftOverX, leftOverY);
        const longSideFit = Math.max(leftOverX, leftOverY);

        if (
          !best ||
          shortSideFit < best.shortSideFit - 1e-6 ||
          (Math.abs(shortSideFit - best.shortSideFit) <= 1e-6 &&
            longSideFit < best.longSideFit - 1e-6)
        ) {
          best = { x: fr.x, y: fr.y, w, h, rotated90, shortSideFit, longSideFit };
        }
      }
    }
  };

  tryOrient(itemW, itemD, false);
  if (allowRotate90 && Math.abs(itemW - itemD) > 0.01) {
    tryOrient(itemD, itemW, true);
  }
  return best;
}

/**
 * Deterministic 2D MaxRects (Best Short Side Fit) bin packer for printer build plates.
 * - Uses usable region `[0..bedWidthMm - 2*marginMm, 0..bedDepthMm - 2*marginMm]`
 * - Enforces at least `gapMm` separation between neighboring items (not wasted on outer edge)
 * - Splits overflow automatically into numbered plates
 * - Centers each plate's packed cluster cleanly inside `[0..bedWidthMm, 0..bedDepthMm]`
 */
export function packItemsOntoPlates(
  items: PackableItem[],
  options: BedPackOptions
): PackedPlate[] {
  const bedWidthMm = options.bedWidthMm;
  const bedDepthMm = options.bedDepthMm ?? bedWidthMm;
  const marginMm = Math.max(0, options.marginMm ?? 6);
  const gapMm = Math.max(0, options.gapMm ?? 8);
  const allowRotate90 = options.allowRotate90 ?? true;

  // Give free space an extra `gapMm` pad on the +X/+Y edge so reserving `item + gap`
  // never artificially rejects a part that touches the far usable margin cleanly.
  const usableW = Math.max(10, bedWidthMm - marginMm * 2);
  const usableD = Math.max(10, bedDepthMm - marginMm * 2);
  const padW = usableW + gapMm;
  const padD = usableD + gapMm;

  const sorted = [...items].sort((a, b) => {
    const maxDiff = Math.max(b.widthMm, b.depthMm) - Math.max(a.widthMm, a.depthMm);
    if (Math.abs(maxDiff) > 0.01) return maxDiff;
    return b.widthMm * b.depthMm - a.widthMm * a.depthMm;
  });

  const plates: OpenPlate[] = [];

  for (const item of sorted) {
    let chosenPlate: OpenPlate | null = null;
    let chosenFit: FitCandidate | null = null;

    for (const plate of plates) {
      const fit = findBestPlacement(
        plate,
        item.widthMm + gapMm,
        item.depthMm + gapMm,
        padW,
        padD,
        allowRotate90
      );
      if (fit) {
        chosenPlate = plate;
        chosenFit = fit;
        break;
      }
    }

    if (!chosenPlate || !chosenFit) {
      const newPlate: OpenPlate = {
        freeRects: [{ x: 0, y: 0, w: padW, h: padD }],
        placed: [],
      };
      plates.push(newPlate);

      const fit = findBestPlacement(
        newPlate,
        item.widthMm + gapMm,
        item.depthMm + gapMm,
        padW,
        padD,
        allowRotate90
      );

      if (!fit) {
        // Oversized single item fallback: place at origin centered on its own plate
        const rot = allowRotate90 && item.depthMm > item.widthMm && bedWidthMm > bedDepthMm;
        const w = rot ? item.depthMm : item.widthMm;
        const d = rot ? item.widthMm : item.depthMm;
        newPlate.placed.push({ item, x: 0, y: 0, w, h: d, rotated90: rot });
        newPlate.freeRects = [];
        continue;
      }

      chosenPlate = newPlate;
      chosenFit = fit;
    }

    const actualW = chosenFit.rotated90 ? item.depthMm : item.widthMm;
    const actualH = chosenFit.rotated90 ? item.widthMm : item.depthMm;

    chosenPlate.placed.push({
      item,
      x: chosenFit.x,
      y: chosenFit.y,
      w: actualW,
      h: actualH,
      rotated90: chosenFit.rotated90,
    });

    chosenPlate.freeRects = splitFreeRects(chosenPlate.freeRects, {
      x: chosenFit.x,
      y: chosenFit.y,
      w: chosenFit.w,
      h: chosenFit.h,
    });
  }

  return plates.map((plate, pIdx) => {
    let clusterMinX = Infinity;
    let clusterMinY = Infinity;
    let clusterMaxX = -Infinity;
    let clusterMaxY = -Infinity;

    for (const p of plate.placed) {
      if (p.x < clusterMinX) clusterMinX = p.x;
      if (p.y < clusterMinY) clusterMinY = p.y;
      if (p.x + p.w > clusterMaxX) clusterMaxX = p.x + p.w;
      if (p.y + p.h > clusterMaxY) clusterMaxY = p.y + p.h;
    }

    const clusterW = Number.isFinite(clusterMinX) ? clusterMaxX - clusterMinX : 0;
    const clusterH = Number.isFinite(clusterMinY) ? clusterMaxY - clusterMinY : 0;

    // Center the packed cluster cleanly on the printer bed [0..bedWidthMm, 0..bedDepthMm]
    const shiftX = (bedWidthMm - clusterW) / 2 - (Number.isFinite(clusterMinX) ? clusterMinX : 0);
    const shiftY = (bedDepthMm - clusterH) / 2 - (Number.isFinite(clusterMinY) ? clusterMinY : 0);

    const placements: PlacedItem[] = plate.placed.map((p) => {
      const minX = p.x + shiftX;
      const maxX = minX + p.w;
      const minY = p.y + shiftY;
      const maxY = minY + p.h;
      return {
        id: p.item.id,
        name: p.item.name,
        rotated90: p.rotated90,
        widthMm: p.w,
        depthMm: p.h,
        heightMm: p.item.heightMm,
        minX,
        maxX,
        minY,
        maxY,
        centerX: 0.5 * (minX + maxX),
        centerY: 0.5 * (minY + maxY),
      };
    });

    return {
      plateNumber: pIdx + 1,
      bedWidthMm,
      bedDepthMm,
      marginMm,
      gapMm,
      placements,
    };
  });
}
