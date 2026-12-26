import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { extractRawMeshZUp } from '../kernel/coords';
import { ManifoldScope } from '../kernel/manifold';
import type { MeshValidationReport, RawMeshZUp, Vec2 } from '../types/project';
import { groundMeshZUp } from './exporters';
import { validateRawMesh } from './validator';

/** Universal single-flange thickness (2 mated flanges = 6.0 mm stack). */
export const SINGLE_FLANGE_THICK_MM = 3.0;
/** Universal stacked thickness of two mated clamping flanges (3.0 + 3.0 mm). */
export const UNIVERSAL_STACK_THICK_MM = 6.0;
/** Outward reach of universal clip flanges from wall/plate shoulder to back edge. */
export const FLANGE_REACH_MM = 14.0;
/** Raised outer retention bead height on each flange back face. */
export const RETENTION_BEAD_HEIGHT_MM = 0.8;
/** Depth of stepped lap-joint (rabbet) along vertical collar/cottle seams. */
export const STEPPED_RABBET_DEPTH_MM = 1.2;
/** Coaxial printed corner alignment pin radius (Ø4.0 mm base, tapers to 1.6 mm top). */
export const CORNER_PIN_BASE_RADIUS_MM = 2.0;
export const CORNER_PIN_TOP_RADIUS_MM = 1.6;
/** Matching clearance socket radius (Ø4.4 mm). */
export const CORNER_SOCKET_RADIUS_MM = 2.2;
/** Alignment pin height protruding above plate perimeter flange. */
export const CORNER_PIN_HEIGHT_MM = 3.0;
/** Extruded width of each universal C-clip (also print height on bed). */
export const CLIP_WIDTH_MM = 12.0;
/** Default C-clip internal clearance (mm, printer-validated Dot 1 fit). */
export const DEFAULT_CLIP_CLEARANCE_MM = 0.15;
/** Half-gap between mated vertical seam ears (0.10 mm total gap → 6.10 mm stack). */
export const VERTICAL_SEAM_HALF_GAP_MM = 0.05;

/**
 * Returns the closed CCW 2D profile of the universal hooked C-clip in XY.
 * - Flange root lies toward x = 0, flange outer edge toward x = 14.0 mm.
 * - Mated flange stack is centered symmetrically around y = 0.
 * - Removal/slide axis is +X.
 * - Extruded along Z by `CLIP_WIDTH_MM` so print orientation lays the C-profile flat at z = 0
 *   (continuous XY perimeters carry the flexing load with zero supports).
 */
export function buildCClipProfile2D(clipClearanceMm = DEFAULT_CLIP_CLEARANCE_MM): Vec2[] {
  const c = Math.max(0.10, Math.min(0.40, clipClearanceMm));
  const xBackInner = FLANGE_REACH_MM + c;
  const xBackOuter = xBackInner + 4.2;
  // Clears 3.05 mm ear + 0.80 mm bead = 3.85 mm with clearance >= 0.10 mm
  const yPocket = 3.90 + c;
  // Clears 3.05 mm ear stack cleanly while positively locking behind the 0.8 mm bead (crest at 3.85)
  const yHook = 3.12 + c;
  const yOuter = yPocket + 3.6;

  // Inner mouth (opening toward -X), traversed strictly CCW around solid C-body
  return [
    [5.4, -yOuter],
    [xBackOuter - 1.5, -yOuter],
    [xBackOuter, -yOuter + 1.5],
    [xBackOuter, yOuter - 1.5],
    [xBackOuter - 1.5, yOuter],
    [5.4, yOuter],
    [5.4, yPocket + 0.8],
    [7.2, yHook],
    [9.4, yHook],
    [9.8, yPocket],
    [xBackInner, yPocket],
    [xBackInner, -yPocket],
    [9.8, -yPocket],
    [9.4, -yHook],
    [7.2, -yHook],
    [5.4, -yPocket - 0.8],
  ];
}

/**
 * Builds the universal 3D-printed C-clip in both centered (assembly) and grounded (print) frames.
 */
export function buildUniversalCClip(
  wasm: ManifoldToplevel,
  scope: ManifoldScope,
  clipClearanceMm = DEFAULT_CLIP_CLEARANCE_MM
): { centeredSolid: Manifold; printSolid: Manifold } {
  const profile = buildCClipProfile2D(clipClearanceMm);
  const cs = scope.track(new wasm.CrossSection([profile]));
  const printSolid = scope.track(cs.extrude(CLIP_WIDTH_MM));
  const centeredSolid = scope.track(printSolid.translate([0, 0, -CLIP_WIDTH_MM * 0.5]));
  return { centeredSolid, printSolid };
}

/**
 * Builds a trapezoidal retention bead prism (0.8 mm tall with steep inner hook lock
 * and 45° chamfered outer lead-in) extruded along +Z by `lengthZ`.
 * - In local XY: flange reach runs along +X from root (0) to outer edge (14.0 mm).
 * - Bead sits at x ∈ [10.0, 12.6], crest h = 0.8 mm at x ∈ [10.4, 11.8].
 * - `signY = +1` protrudes into +Y (embedded -0.2 mm into -Y);
 *   `signY = -1` protrudes into -Y (embedded +0.2 mm into +Y).
 */
export function buildRetentionBeadPrism(
  wasm: ManifoldToplevel,
  scope: ManifoldScope,
  lengthZ: number,
  signY: 1 | -1
): Manifold {
  const h = RETENTION_BEAD_HEIGHT_MM;
  const embed = -0.2 * signY;
  const pts: Vec2[] =
    signY === 1
      ? [
          [10.0, embed],
          [12.6, embed],
          [12.6, 0],
          [11.8, h],
          [10.4, h],
          [10.0, 0],
        ]
      : [
          [10.0, 0],
          [10.4, -h],
          [11.8, -h],
          [12.6, 0],
          [12.6, embed],
          [10.0, embed],
        ];
  const cs = scope.track(new wasm.CrossSection([pts]));
  return scope.track(cs.extrude(Math.max(1, lengthZ)));
}

/**
 * Computes evenly spaced clip center positions along a flange seam spanning [spanStart, spanEnd],
 * targeting ~35–40 mm center-to-center spacing (always at least 1 clip when span allows).
 */
export function computeSeamClipOffsets(
  spanStart: number,
  spanEnd: number,
  targetSpacingMm = 38
): number[] {
  const length = spanEnd - spanStart;
  if (length <= 0) return [];
  if (length <= CLIP_WIDTH_MM + 4) {
    return [0.5 * (spanStart + spanEnd)];
  }
  const margin = CLIP_WIDTH_MM * 0.5 + 4;
  const usable = length - margin * 2;
  if (usable <= 8) {
    return [0.5 * (spanStart + spanEnd)];
  }
  const count = Math.max(2, Math.round(usable / targetSpacingMm) + 1);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    out.push(spanStart + margin + (i / (count - 1)) * usable);
  }
  return out;
}

export interface ClipCalibrationPiece {
  id: string;
  name: string;
  filename: string;
  clearanceMm?: number;
  dotCount?: number;
  rawMeshZUp: RawMeshZUp;
  validation: MeshValidationReport;
}

export interface ClipFitCalibrationKit {
  pieces: ClipCalibrationPiece[];
  allValid: boolean;
}

function tactileDotYPositions(dotCount: number): number[] {
  if (dotCount <= 1) return [0];
  if (dotCount === 2) return [-2.2, 2.2];
  if (dotCount === 3) return [-3.8, 0, 3.8];
  const out: number[] = [];
  const half = 4.2;
  for (let i = 0; i < dotCount; i++) {
    out.push(-half + (i / (dotCount - 1)) * (half * 2));
  }
  return out;
}

/**
 * Generates a compact 10-minute C-clip fit calibration kit reusing the exact
 * universal flange geometry (6.0 mm stack, 14.0 mm reach, 0.8 mm retention bead)
 * and universal C-clip profile:
 * - 1 short 28 mm flat-printable test flange stub (14 mm grip + 14 mm mated flange w/ dual beads)
 * - 3 universal C-clips at [0.15, 0.20, 0.25] mm clearance with 1 / 2 / 3 debossed
 *   tactile dots (Ø1.6 mm, 0.6 mm deep) on the top flat C-face (+Z in print orientation).
 */
export function buildClipFitCalibrationKit(
  wasm: ManifoldToplevel,
  baseClearances: number[] = [0.15, 0.20, 0.25]
): ClipFitCalibrationKit {
  const scope = new ManifoldScope();
  try {
    const pieces: ClipCalibrationPiece[] = [];

    // 1. Short 28 mm test flange stub (grip x ∈ [-14, 0.5] + flange x ∈ [0, 14], extruded 16 mm on Z)
    const stubHeightMm = 16.0;
    const halfStack = UNIVERSAL_STACK_THICK_MM * 0.5;
    const stubProfile: Vec2[] = [
      [-12.5, -4.5],
      [0.0, -4.5],
      [0.0, -halfStack],
      [FLANGE_REACH_MM, -halfStack],
      [FLANGE_REACH_MM, halfStack],
      [0.0, halfStack],
      [0.0, 4.5],
      [-12.5, 4.5],
      [-14.0, 3.0],
      [-14.0, -3.0],
    ];
    const stubCs = scope.track(new wasm.CrossSection([stubProfile]));
    let stubSolid = scope.track(stubCs.extrude(stubHeightMm));

    const beadPos = scope.track(
      buildRetentionBeadPrism(wasm, scope, stubHeightMm, 1).translate([0, halfStack, 0])
    );
    const beadNeg = scope.track(
      buildRetentionBeadPrism(wasm, scope, stubHeightMm, -1).translate([0, -halfStack, 0])
    );
    stubSolid = scope.track(wasm.Manifold.union([stubSolid, beadPos, beadNeg]));

    const stubRaw = groundMeshZUp(extractRawMeshZUp(stubSolid), true);
    const stubValidation = validateRawMesh(stubRaw, {
      status: stubSolid.status(),
      genus: stubSolid.genus(),
    });
    pieces.push({
      id: 'clip-fit-flange-stub',
      name: 'Test Flange Stub (6.0mm + 0.8mm beads)',
      filename: 'clip_fit_flange_stub.stl',
      rawMeshZUp: stubRaw,
      validation: stubValidation,
    });

    // 2. Calibration C-clips with 1 / 2 / 3 top-face debossed tactile dots
    const dotRadius = 0.8; // Ø1.6 mm
    const dotDepth = 0.6;
    const cutHeight = dotDepth + 1.0; // extend cleanly past top face (z = CLIP_WIDTH_MM)

    for (let idx = 0; idx < baseClearances.length; idx++) {
      const clearance = Math.max(0.10, Math.min(0.40, baseClearances[idx]));
      const dotCount = idx + 1;
      let clipSolid = buildUniversalCClip(wasm, scope, clearance).printSolid;

      const xDot = FLANGE_REACH_MM + clearance + 2.1;
      const yDots = tactileDotYPositions(dotCount);
      for (const yDot of yDots) {
        const cutter = scope.track(
          scope
            .track(wasm.Manifold.cylinder(cutHeight, dotRadius, dotRadius, 24, false))
            .translate([xDot, yDot, CLIP_WIDTH_MM - dotDepth])
        );
        clipSolid = scope.track(clipSolid.subtract(cutter));
      }

      const raw = groundMeshZUp(extractRawMeshZUp(clipSolid), true);
      const validation = validateRawMesh(raw, {
        status: clipSolid.status(),
        genus: clipSolid.genus(),
      });
      const labelC = clearance.toFixed(2);
      pieces.push({
        id: `clip-fit-${labelC.replace('.', '_')}-${dotCount}dot`,
        name: `C-Clip ${labelC}mm (${dotCount} dot${dotCount === 1 ? '' : 's'})`,
        filename: `clip_fit_${labelC}mm_${dotCount}dot.stl`,
        clearanceMm: clearance,
        dotCount,
        rawMeshZUp: raw,
        validation,
      });
    }

    return {
      pieces,
      allValid: pieces.every((p) => p.validation.isValid),
    };
  } finally {
    scope.dispose();
  }
}
