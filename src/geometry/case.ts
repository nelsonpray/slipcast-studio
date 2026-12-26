import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { extractRawMeshZUp, zUpToYUp } from '../kernel/coords';
import { ManifoldScope } from '../kernel/manifold';
import type {
  CaseConfig,
  CaseSummary,
  GeneratedCasePiece,
  MouldConfig,
  MouldSummary,
  ProfileCurve,
  SurfaceModifiers,
  Vec2,
  Vec3,
} from '../types/project';
import { packItemsOntoPlates } from './bedPacking';
import {
  buildRetentionBeadPrism,
  buildUniversalCClip,
  computeSeamClipOffsets,
  DEFAULT_CLIP_CLEARANCE_MM,
  FLANGE_REACH_MM,
  SINGLE_FLANGE_THICK_MM,
  STEPPED_RABBET_DEPTH_MM,
} from './clips';
import { buildWedgePolygon2D } from './mould';
import { measureProfileBounds, scaleProfileForShrinkage, shrinkageScaleFactor } from './shrinkage';
import { buildVesselCrossSectionPolygon } from './spline';
import { buildModifiedLatheManifold, hasActiveLatheModification } from './surfaceModifiers';
import { validateRawMesh } from './validator';

interface SplitPart {
  assemblySolid: Manifold;
  printSolid: Manifold;
  splitIndex: number;
  splitTotal: number;
  wasDovetailSplit: boolean;
}

/**
 * Generates an annular arc 2D polygon centered at the origin spanning [startRad, endRad].
 */
function buildArcRingPolygon(
  innerR: number,
  outerR: number,
  startRad: number,
  endRad: number,
  segments = 28
): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = startRad + (endRad - startRad) * (i / segments);
    pts.push([Math.cos(a) * outerR, Math.sin(a) * outerR]);
  }
  for (let i = segments; i >= 0; i--) {
    const a = startRad + (endRad - startRad) * (i / segments);
    pts.push([Math.cos(a) * innerR, Math.sin(a) * innerR]);
  }
  return pts;
}

/**
 * Builds an interlocking trapezoidal dovetail cutter solid extruded vertically in Z.
 * Splits along a plane perpendicular to the chosen axis ('x' or 'y').
 */
function buildDovetailCutHalf(
  wasm: ManifoldToplevel,
  scope: ManifoldScope,
  axis: 'x' | 'y',
  splitPos: number,
  bounds: { min: Vec3; max: Vec3 },
  clearanceMm: number
): { maleAdder: Manifold; femaleSubtractor: Manifold; lowHalf: Manifold; highHalf: Manifold } {
  const pad = 20;
  const minX = bounds.min[0] - pad;
  const maxX = bounds.max[0] + pad;
  const minY = bounds.min[1] - pad;
  const maxY = bounds.max[1] + pad;
  const minZ = bounds.min[2] - pad;
  const heightZ = bounds.max[2] - bounds.min[2] + pad * 2;

  const lowBox =
    axis === 'x'
      ? scope.track(
          scope
            .track(wasm.Manifold.cube([splitPos - minX, maxY - minY, heightZ], false))
            .translate([minX, minY, minZ])
        )
      : scope.track(
          scope
            .track(wasm.Manifold.cube([maxX - minX, splitPos - minY, heightZ], false))
            .translate([minX, minY, minZ])
        );

  const highBox =
    axis === 'x'
      ? scope.track(
          scope
            .track(wasm.Manifold.cube([maxX - splitPos, maxY - minY, heightZ], false))
            .translate([splitPos, minY, minZ])
        )
      : scope.track(
          scope
            .track(wasm.Manifold.cube([maxX - minX, maxY - splitPos, heightZ], false))
            .translate([minX, splitPos, minZ])
        );

  const span = axis === 'x' ? bounds.max[1] - bounds.min[1] : bounds.max[0] - bounds.min[0];
  const centerCross =
    axis === 'x' ? 0.5 * (bounds.min[1] + bounds.max[1]) : 0.5 * (bounds.min[0] + bounds.max[0]);

  const depth = Math.min(8, Math.max(4, span * 0.14));
  const neckHalf = Math.min(5, Math.max(2.5, span * 0.08));
  const tailHalf = neckHalf * 1.45;
  const c = Math.max(0, clearanceMm);

  const makeTab = (extra: number): Manifold => {
    const rootU = -1.5;
    const tipU = depth + extra;
    const pts: Vec2[] =
      axis === 'x'
        ? [
            [splitPos + rootU, centerCross - (neckHalf + extra)],
            [splitPos + tipU, centerCross - (tailHalf + extra)],
            [splitPos + tipU, centerCross + (tailHalf + extra)],
            [splitPos + rootU, centerCross + (neckHalf + extra)],
          ]
        : [
            [centerCross - (neckHalf + extra), splitPos + rootU],
            [centerCross + (neckHalf + extra), splitPos + rootU],
            [centerCross + (tailHalf + extra), splitPos + tipU],
            [centerCross - (tailHalf + extra), splitPos + tipU],
          ];
    const cs = scope.track(new wasm.CrossSection([pts]));
    const ext = scope.track(cs.extrude(heightZ));
    return scope.track(ext.translate([0, 0, minZ]));
  };

  const zClip = scope.track(
    scope
      .track(wasm.Manifold.cube([maxX - minX, maxY - minY, bounds.max[2] - bounds.min[2]], false))
      .translate([minX, minY, bounds.min[2]])
  );

  const maleAdder = scope.track(makeTab(0).intersect(zClip));
  const femaleSubtractor = scope.track(makeTab(c).intersect(zClip));

  return { maleAdder, femaleSubtractor, lowHalf: lowBox, highHalf: highBox };
}

/**
 * Checks a piece's print-oriented XY footprint against the usable bed square.
 * If oversized and `autoSplit` is enabled, splits along the longest XY axis in print space
 * with interlocking trapezoidal dovetails (recursing if still oversized on small beds).
 */
function splitPrintSolidToFitBed(
  wasm: ManifoldToplevel,
  scope: ManifoldScope,
  printSolid: Manifold,
  usableBedMm: number,
  autoSplit: boolean,
  dovetailClearanceMm: number,
  depth = 0
): Array<{ solid: Manifold; wasDovetailSplit: boolean }> {
  const bbox = printSolid.boundingBox();
  const sizeX = bbox.max[0] - bbox.min[0];
  const sizeY = bbox.max[1] - bbox.min[1];
  const maxDim = Math.max(sizeX, sizeY);

  if (!autoSplit || maxDim <= usableBedMm || depth >= 2) {
    return [{ solid: printSolid, wasDovetailSplit: depth > 0 }];
  }

  const axis: 'x' | 'y' = sizeX >= sizeY ? 'x' : 'y';
  const splitPos =
    axis === 'x' ? 0.5 * (bbox.min[0] + bbox.max[0]) : 0.5 * (bbox.min[1] + bbox.max[1]);

  const { maleAdder, femaleSubtractor, lowHalf, highHalf } = buildDovetailCutHalf(
    wasm,
    scope,
    axis,
    splitPos,
    bbox,
    dovetailClearanceMm
  );

  const seamBand = scope.track(printSolid.intersect(highHalf));
  const tongue = scope.track(maleAdder.intersect(seamBand));

  const partLow = scope.track(scope.track(printSolid.intersect(lowHalf)).add(tongue));
  const partHigh = scope.track(scope.track(printSolid.intersect(highHalf)).subtract(femaleSubtractor));

  if (partLow.volume() < 10 || partHigh.volume() < 10) {
    return [{ solid: printSolid, wasDovetailSplit: depth > 0 }];
  }

  return [
    ...splitPrintSolidToFitBed(wasm, scope, partLow, usableBedMm, autoSplit, dovetailClearanceMm, depth + 1),
    ...splitPrintSolidToFitBed(wasm, scope, partHigh, usableBedMm, autoSplit, dovetailClearanceMm, depth + 1),
  ];
}

/**
 * Generates the FDM-printable casting casing (cottle walls, slide rails, pouring floors,
 * positive vessel core, and universal hardware-free 3D-printed C-clips).
 *
 * Key guarantees:
 * 1. Dedicated assembly vs print orientations (`rawMeshZUp` vs `printMeshZUp` grounded at z = 0).
 * 2. Exact inverse registration keys/sockets on parting walls and floor plates from `mouldSummary.keyLayout`.
 * 3. Universal 3.0 + 3.0 = 6.0 mm clip flanges with 0.8 mm outer retention beads,
 *    1.2 mm stepped lap-joint (rabbet) seams, and auto-generated flat-printed C-clips.
 */
export function buildCaseSummary(
  wasm: ManifoldToplevel,
  profile: ProfileCurve,
  mouldConfig: MouldConfig,
  caseConfig: CaseConfig,
  mouldSummary: MouldSummary,
  effectiveModifiers?: SurfaceModifiers
): CaseSummary {
  const scope = new ManifoldScope();
  try {
    const wetProfile = scaleProfileForShrinkage(profile);
    const wetBounds = measureProfileBounds(wetProfile.points);

    const wall = Math.max(1.6, caseConfig.caseWallMm);
    const floorThick = Math.max(wall, 4.0);
    const clipFlangeThick = SINGLE_FLANGE_THICK_MM; // 3.0 + 3.0 = 6.0 mm universal stack
    const clipClearance = caseConfig.clipClearanceMm ?? DEFAULT_CLIP_CLEARANCE_MM;
    const railClearance = Math.max(0.05, caseConfig.railClearanceMm);
    const dovetailClearance = Math.max(0.05, caseConfig.dovetailClearanceMm);
    const bedWidthMm = caseConfig.bedPresetMm;
    const bedDepthMm = caseConfig.bedDepthMm ?? caseConfig.bedPresetMm;
    const bedMarginMm = 6;
    const usableBedMm = Math.max(80, bedWidthMm - bedMarginMm * 2);
    const usableBedDepthMm = Math.max(80, bedDepthMm - bedMarginMm * 2);

    const partCount = Math.max(1, Math.min(6, Math.round(mouldConfig.partCount)));
    const useBase = mouldConfig.includeBase && partCount >= 2;
    const outerR = mouldSummary.outerRadiusMm;
    const baseH = mouldSummary.baseHeightMm;
    const totalH = mouldSummary.totalHeightMm;
    const sideHeight = totalH - (useBase ? baseH : 0) + 4;
    const segments = Math.max(36, Math.min(108, profile.radialSegments));
    const keyLayout = mouldSummary.keyLayout;

    // Shared universal C-clip flange reach measured outward from outerCottleR
    const clampFlangeStartR = outerR + railClearance + wall;
    const clampFlangeEndR = clampFlangeStartR + FLANGE_REACH_MM;

    const pieces: GeneratedCasePiece[] = [];

    const pushPiece = (
      assemblySolid: Manifold,
      printSolidInput: Manifold,
      meta: {
        id: string;
        name: string;
        filenameBase: string;
        group: 'side-case' | 'base-case';
        role: GeneratedCasePiece['role'];
        pourRepeats: number;
        displayOffsetYUp: Vec3;
        printOrientation: 'flat' | 'upright';
        hasInverseKeys?: boolean;
      }
    ) => {
      const splitResults = splitPrintSolidToFitBed(
        wasm,
        scope,
        printSolidInput,
        usableBedMm,
        caseConfig.autoDovetailSplit,
        dovetailClearance
      );

      // If no split occurred, preserve distinct assembly vs print solids;
      // if split occurred, display split print solids neatly in assembly as well.
      const parts: SplitPart[] =
        splitResults.length === 1 && !splitResults[0].wasDovetailSplit
          ? [
              {
                assemblySolid,
                printSolid: splitResults[0].solid,
                splitIndex: 0,
                splitTotal: 1,
                wasDovetailSplit: false,
              },
            ]
          : splitResults.map((sr, idx) => ({
              assemblySolid: sr.solid,
              printSolid: sr.solid,
              splitIndex: idx,
              splitTotal: splitResults.length,
              wasDovetailSplit: sr.wasDovetailSplit,
            }));

      parts.forEach((sp, idx) => {
        const asmBbox = sp.assemblySolid.boundingBox();
        const asmGrounded = scope.track(sp.assemblySolid.translate([0, 0, -asmBbox.min[2]]));
        const rawMeshZUp = extractRawMeshZUp(asmGrounded);
        const validation = validateRawMesh(rawMeshZUp, {
          status: asmGrounded.status(),
          genus: asmGrounded.genus(),
        });

        const prtBbox = sp.printSolid.boundingBox();
        const prtGrounded = scope.track(sp.printSolid.translate([0, 0, -prtBbox.min[2]]));
        const printMeshZUp = extractRawMeshZUp(prtGrounded);
        const printValidation = validateRawMesh(printMeshZUp, {
          status: prtGrounded.status(),
          genus: prtGrounded.genus(),
        });

        const footprintMm: Vec3 = validation.boundsZUp.size;
        const printFootprintMm: Vec3 = printValidation.boundsZUp.size;
        const fitsBed =
          (printFootprintMm[0] <= usableBedMm && printFootprintMm[1] <= usableBedDepthMm) ||
          (printFootprintMm[1] <= usableBedMm && printFootprintMm[0] <= usableBedDepthMm);
        const suffix = sp.splitTotal > 1 ? ` (Part ${idx + 1}/${sp.splitTotal})` : '';
        const fileSuffix = sp.splitTotal > 1 ? `_part${idx + 1}` : '';
        const splitShiftX = sp.splitTotal > 1 ? (idx - (sp.splitTotal - 1) / 2) * 26 : 0;

        pieces.push({
          id: `${meta.id}${fileSuffix}`,
          name: `${meta.name}${suffix}`,
          filename: `${meta.filenameBase}${fileSuffix}.stl`,
          group: meta.group,
          role: meta.role,
          pourRepeats: meta.pourRepeats,
          displayOffsetYUp: [
            meta.displayOffsetYUp[0] + splitShiftX,
            meta.displayOffsetYUp[1],
            meta.displayOffsetYUp[2],
          ],
          footprintMm,
          printFootprintMm,
          printOrientation: meta.printOrientation,
          hasInverseKeys: meta.hasInverseKeys,
          fitsBed,
          wasDovetailSplit: sp.wasDovetailSplit,
          splitIndex: sp.splitIndex,
          splitTotal: sp.splitTotal,
          volumeMm3: Math.max(0, prtGrounded.volume()),
          boundsZUp: validation.boundsZUp,
          rawMeshZUp,
          printMeshZUp,
          printBoundsZUp: printValidation.boundsZUp,
          validation,
          printValidation,
        });
      });
    };

    // ---------------------------------------------------------
    // 1. REUSABLE SIDE-PIECE CASE (poured N× for N-part radial mould)
    //    Centered symmetrically along +X spanning [-halfAngle, +halfAngle]
    // ---------------------------------------------------------
    const halfAngle = partCount === 1 ? Math.PI : Math.PI / partCount;
    const outerArcSegs = Math.max(18, Math.round(segments / Math.max(1, partCount)));
    const innerCottleR = outerR + railClearance;
    const outerCottleR = innerCottleR + wall;

    // 1a. Outer curved cottle wall — stands UPRIGHT with bottom rim foot & beefy bolted clamping flanges
    const outerWallPoly = buildArcRingPolygon(
      innerCottleR,
      outerCottleR,
      -halfAngle,
      halfAngle,
      outerArcSegs
    );
    const outerWallCs = scope.track(new wasm.CrossSection([outerWallPoly]));
    let sideCottle = scope.track(outerWallCs.extrude(sideHeight));

    // Sturdy 3.0 mm bottom rim foot flange (universal clip stack with floor perimeter)
    const rimFootPoly = buildArcRingPolygon(
      innerCottleR,
      outerCottleR + FLANGE_REACH_MM,
      -halfAngle,
      halfAngle,
      outerArcSegs
    );
    const rimFootCs = scope.track(new wasm.CrossSection([rimFootPoly]));
    const rimFoot = scope.track(rimFootCs.extrude(clipFlangeThick));
    sideCottle = scope.track(sideCottle.add(rimFoot));

    // Vertical stiffening ribs along exterior arc
    const ribCount = Math.max(0, Math.min(8, Math.round(caseConfig.ribCount)));
    const ribDepth = Math.max(4, wall * 1.6);
    const ribWidth = Math.max(3.6, wall * 1.4);
    for (let r = 0; r < ribCount; r++) {
      const t = ribCount === 1 ? 0.5 : (r + 0.5) / ribCount;
      const a = -halfAngle + 2 * halfAngle * t;
      const ribBox = scope.track(
        wasm.Manifold.cube([ribDepth + 1.5, ribWidth, sideHeight], true)
      );
      const ribPlaced = scope.track(
        scope
          .track(ribBox.translate([outerCottleR + ribDepth * 0.5 - 1, 0, sideHeight * 0.5]))
          .rotate([0, 0, (a * 180) / Math.PI])
      );
      sideCottle = scope.track(sideCottle.add(ribPlaced));
    }

    // Universal 3.0 mm clip flanges with 0.8 mm outer retention beads & 1.2 mm stepped rabbet lip
    if (partCount >= 2) {
      const flangeLen = clampFlangeEndR - (innerCottleR - 0.8);
      for (const sign of [-1, 1] as const) {
        const edgeDeg = (sign * halfAngle * 180) / Math.PI;
        let flange = scope.track(
          wasm.Manifold.cube([flangeLen, clipFlangeThick, sideHeight], false)
        );
        // Position flush on the outer side of the parting rail slot
        const fy = sign > 0 ? railClearance : -clipFlangeThick - railClearance;
        flange = scope.track(flange.translate([innerCottleR - 0.8, fy, 0]));

        // 0.8 mm raised retention bead on outer back face of flange
        const beadY = sign > 0 ? fy + clipFlangeThick : fy;
        const bead = scope.track(
          scope
            .track(buildRetentionBeadPrism(wasm, scope, sideHeight, sign))
            .translate([clampFlangeStartR, beadY, 0])
        );
        flange = scope.track(flange.add(bead));

        // 1.2 mm stepped lap-joint rabbet lip sealing vertical rail-to-cottle seam (solidly embedded into wall)
        const rabbetY = sign > 0 ? 0.0 : -STEPPED_RABBET_DEPTH_MM;
        const rabbet = scope.track(
          scope
            .track(
              wasm.Manifold.cube([wall + 0.6, STEPPED_RABBET_DEPTH_MM, sideHeight], false)
            )
            .translate([innerCottleR - 0.3, rabbetY, 0])
        );
        flange = scope.track(flange.add(rabbet));

        const fRotated = scope.track(flange.rotate([0, 0, edgeDeg]));
        sideCottle = scope.track(sideCottle.add(fRotated));
      }
    }

    pushPiece(sideCottle, sideCottle, {
      id: 'side-case-outer-cottle',
      name: partCount === 1 ? 'Outer Cottle Wall' : `Reusable Side Cottle (Pour ${partCount}×)`,
      filenameBase: partCount === 1 ? 'case_outer_cottle' : 'case_side_outer_cottle',
      group: 'side-case',
      role: 'outer-cottle',
      pourRepeats: partCount,
      displayOffsetYUp: [-60, 0, 0],
      printOrientation: 'upright',
    });

    // 1b. Two flat parting / slide-rail walls with EXACT INVERSE REGISTRATION KEYS & M4 clamping flanges
    //     Print orientation: laid FLAT on their outer back face at z = 0 (keys/sockets face straight +Z!)
    if (partCount >= 2) {
      const innerStartR = Math.max(4, Math.min(wetBounds.footRadiusMm, wetBounds.rimRadiusMm) * 0.45);
      const railLength = clampFlangeEndR - innerStartR;

      // Left rail (+halfAngle): molds plaster Wall +θ face (which has MALE keys) => needs RECESSED FEMALE sockets!
      const leftRailThick = Math.max(wall, 4.0, keyLayout.maxVerticalKeyRadiusMm + 2.2);
      // Right rail (-halfAngle): molds plaster Wall -θ face (which has FEMALE sockets) => needs RAISED MALE bumps!
      const rightRailThick = Math.max(wall, 4.0);

      for (const side of ['left', 'right'] as const) {
        const isLeft = side === 'left';
        const sign = isLeft ? 1 : -1;
        const railThick = isLeft ? leftRailThick : rightRailThick;
        const edgeAngleDeg = (sign * halfAngle * 180) / Math.PI;

        // Build rail in local seam frame where y = 0 is the plaster-contact face
        const railBase = scope.track(
          wasm.Manifold.cube([railLength, railThick, sideHeight], false)
        );
        let railLocal = scope.track(
          railBase.translate([innerStartR, isLeft ? 0 : -railThick, 0])
        );

        // Add universal 3.0 mm clip shoulder at outer end of rail with 0.8 mm retention bead
        const clampShoulder = scope.track(
          wasm.Manifold.cube([FLANGE_REACH_MM, clipFlangeThick, sideHeight], false)
        );
        const shoulderY = isLeft ? 0 : -clipFlangeThick;
        const shoulderPlaced = scope.track(
          clampShoulder.translate([clampFlangeStartR, shoulderY, 0])
        );
        railLocal = scope.track(railLocal.add(shoulderPlaced));

        const beadSign: 1 | -1 = isLeft ? -1 : 1;
        const beadY = isLeft ? 0 : 0;
        const railBead = scope.track(
          scope
            .track(buildRetentionBeadPrism(wasm, scope, sideHeight, beadSign))
            .translate([clampFlangeStartR, beadY, 0])
        );
        railLocal = scope.track(railLocal.add(railBead));

        // Apply exact inverse registration keys from mouldSummary.keyLayout
        let hasInverseKeys = false;
        for (const key of keyLayout.verticalKeys) {
          if (isLeft) {
            // Plaster +θ has MALE key (keyRadiusMm) => rail gets RECESSED FEMALE socket!
            const socketSphere = scope.track(
              scope
                .track(wasm.Manifold.sphere(key.keyRadiusMm, 20))
                .translate([key.rMid, 0, key.zLocalFromBase])
            );
            railLocal = scope.track(railLocal.subtract(socketSphere));
          } else {
            // Plaster -θ has FEMALE socket (socketRadiusMm) => rail gets RAISED MALE bump!
            const bumpSphere = scope.track(
              scope
                .track(wasm.Manifold.sphere(key.socketRadiusMm, 20))
                .translate([key.rMid, 0, key.zLocalFromBase])
            );
            // Clip to y >= -railThick so bump protrudes only into the plaster cavity (+Y), back stays flat
            const clipBox = scope.track(
              scope
                .track(
                  wasm.Manifold.cube(
                    [railLength + 20, railThick + key.socketRadiusMm + 10, sideHeight + 20],
                    false
                  )
                )
                .translate([innerStartR - 10, -railThick, -10])
            );
            const clippedBump = scope.track(bumpSphere.intersect(clipBox));
            railLocal = scope.track(railLocal.add(clippedBump));
          }
          hasInverseKeys = true;
        }

        // Assembly solid: rotated to radial seam ±halfAngle and nudged outward by railClearance
        const railAsm = scope.track(
          scope
            .track(railLocal.translate([0, sign * railClearance, 0]))
            .rotate([0, 0, edgeAngleDeg])
        );

        // Print solid: laid FLAT on outer back face so inverse keys/sockets face straight UP (+Z)!
        // Left rail back face is at y = +railThick -> rotate(-90, 0, 0) puts back face at minZ
        // Right rail back face is at y = -railThick -> rotate(+90, 0, 0) puts back face at minZ
        const railPrint = scope.track(railLocal.rotate([isLeft ? -90 : 90, 0, 0]));

        pushPiece(railAsm, railPrint, {
          id: `side-case-rail-${side}`,
          name: `Parting Slide Rail (${isLeft ? 'L' : 'R'}, Pour ${partCount}×)`,
          filenameBase: `case_side_rail_${side}`,
          group: 'side-case',
          role: 'parting-rail',
          pourRepeats: partCount,
          displayOffsetYUp: [-60, 0, isLeft ? -18 : 18],
          printOrientation: 'flat',
          hasInverseKeys,
        });
      }
    }

    // 1c. Reusable side-case pie-slice floor plate with outer locating lip
    //     + INVERSE MALE DOME for plaster Wall bottom socket!
    const floorWedgeOuter = outerCottleR + wall + 4;
    const floorPoly =
      partCount === 1
        ? buildArcRingPolygon(0.1, floorWedgeOuter, 0, Math.PI * 2, segments)
        : buildWedgePolygon2D(floorWedgeOuter, -halfAngle, halfAngle, outerArcSegs);
    const floorCs = scope.track(new wasm.CrossSection([floorPoly]));
    let sideFloor = scope.track(floorCs.extrude(floorThick));

    // Raised locating rim outside outerCottleR + railClearance
    const lipPoly = buildArcRingPolygon(
      outerCottleR + railClearance,
      outerCottleR + railClearance + wall,
      -halfAngle,
      halfAngle,
      outerArcSegs
    );
    const lipCs = scope.track(new wasm.CrossSection([lipPoly]));
    const lipSolid = scope.track(scope.track(lipCs.extrude(4.5)).translate([0, 0, floorThick - 0.5]));
    sideFloor = scope.track(sideFloor.add(lipSolid));

    // Inverse base registration key: plaster Wall bottom has FEMALE clearance socket (socketRadiusMm),
    // so side-case pie-slice floor plate carries a RAISED MALE dome centered at (baseKey.rMid, 0, floorThick)!
    let sideFloorHasKeys = false;
    if (keyLayout.baseKeys.length > 0) {
      const bk = keyLayout.baseKeys[0];
      const dome = scope.track(
        scope.track(wasm.Manifold.sphere(bk.socketRadiusMm, 20)).translate([bk.rMid, 0, floorThick])
      );
      const zClip = scope.track(
        scope
          .track(
            wasm.Manifold.cube(
              [floorWedgeOuter * 2 + 20, floorWedgeOuter * 2 + 20, bk.socketRadiusMm + floorThick + 10],
              false
            )
          )
          .translate([-floorWedgeOuter - 10, -floorWedgeOuter - 10, 0])
      );
      sideFloor = scope.track(sideFloor.add(scope.track(dome.intersect(zClip))));
      sideFloorHasKeys = true;
    }

    pushPiece(sideFloor, sideFloor, {
      id: 'side-case-floor',
      name: partCount === 1 ? 'Cottle Base Plate' : `Reusable Side Floor (Pour ${partCount}×)`,
      filenameBase: partCount === 1 ? 'case_base_plate' : 'case_side_floor',
      group: 'side-case',
      role: 'floor',
      pourRepeats: partCount,
      displayOffsetYUp: [-60, -10, 0],
      printOrientation: 'flat',
      hasInverseKeys: sideFloorHasKeys,
    });

    // 1d. Positive vessel cavity master sector with RIGID FLAT CARRIER / FOOT FLANGE
    let cavRevolved: Manifold;
    if (effectiveModifiers && hasActiveLatheModification(effectiveModifiers)) {
      const wetScale = profile.applyShrinkage ? shrinkageScaleFactor(profile.shrinkageRate) : 1;
      cavRevolved = scope.track(
        buildModifiedLatheManifold(wasm, wetProfile, effectiveModifiers, {
          spareHeightMm: Math.max(0, mouldConfig.spareHeightMm),
          spareTaperDeg: mouldConfig.spareTaperDeg,
          spareTopExtensionMm: 2,
          samplesPerSegment: 8,
          partCount,
          splitMode: mouldConfig.splitMode ?? 'radial',
          partingPlaneAngleDeg: mouldConfig.partingPlaneAngleDeg ?? 0,
          shrinkageScale: wetScale,
        })
      );
    } else {
      const cavityPoly = buildVesselCrossSectionPolygon(wetProfile.points, {
        spareHeightMm: Math.max(0, mouldConfig.spareHeightMm),
        spareTaperDeg: mouldConfig.spareTaperDeg,
        spareTopExtensionMm: 2,
        samplesPerSegment: 8,
      });
      const cavCs = scope.track(new wasm.CrossSection([cavityPoly]));
      cavRevolved = scope.track(cavCs.revolve(segments));
    }
    const cavSectorPoly =
      partCount === 1
        ? buildArcRingPolygon(0.1, outerR + 4, 0, Math.PI * 2, segments)
        : buildWedgePolygon2D(outerR + 4, -halfAngle, halfAngle, outerArcSegs);
    const cavSectorCs = scope.track(new wasm.CrossSection([cavSectorPoly]));
    const cavSectorExt = scope.track(cavSectorCs.extrude(sideHeight + 6));
    let masterSector = scope.track(cavRevolved.intersect(cavSectorExt));

    // Rigid 5 mm thick flat carrier foot flange extending behind r = 0 apex (hardware-free)
    const footMaxX = Math.max(12, wetBounds.footRadiusMm * 0.5);
    const carrierFoot = scope.track(
      scope
        .track(wasm.Manifold.cube([footMaxX + 24, 36, 5.0], false))
        .translate([-24, -18, 0])
    );
    masterSector = scope.track(masterSector.add(carrierFoot));

    pushPiece(masterSector, masterSector, {
      id: 'side-case-master',
      name: partCount === 1 ? 'Vessel Master Plug' : `Positive Cavity Core (Pour ${partCount}×)`,
      filenameBase: partCount === 1 ? 'case_master_plug' : 'case_side_master_core',
      group: 'side-case',
      role: 'inner-master',
      pourRepeats: partCount,
      displayOffsetYUp: [-60, floorThick + 2, 0],
      printOrientation: 'upright',
    });

    // ---------------------------------------------------------
    // 2. BASE CASE (poured 1×) — two unclippable cottle halves + floor plate
    // ---------------------------------------------------------
    if (useBase) {
      const baseCaseHeight = baseH + 4;
      const baseGroupOffset: Vec3 = [outerR + 55, 0, 0];

      // 2a & 2b. Two semicircular cottle halves with bottom rim foot & beefy M4 bolted seam ears
      for (const half of ['a', 'b'] as const) {
        const startA = half === 'a' ? 0 : Math.PI;
        const endA = half === 'a' ? Math.PI : Math.PI * 2;
        const halfPoly = buildArcRingPolygon(
          innerCottleR,
          outerCottleR,
          startA,
          endA,
          Math.max(20, Math.round(segments / 2))
        );
        const halfCs = scope.track(new wasm.CrossSection([halfPoly]));
        let halfWall = scope.track(halfCs.extrude(baseCaseHeight));

        // Universal 3.0 mm bottom rim foot for 6.0 mm clip stack & flat print stability
        const baseRimPoly = buildArcRingPolygon(
          innerCottleR,
          outerCottleR + FLANGE_REACH_MM,
          startA,
          endA,
          Math.max(20, Math.round(segments / 2))
        );
        const baseRimCs = scope.track(new wasm.CrossSection([baseRimPoly]));
        halfWall = scope.track(halfWall.add(scope.track(baseRimCs.extrude(clipFlangeThick))));

        // Universal 3.0 mm seam clip ears with 0.8 mm retention beads & 1.2 mm stepped rabbet at y = 0
        const earOffsetSign: 1 | -1 = half === 'a' ? 1 : -1;
        for (const sideX of [-1, 1] as const) {
          const earX = sideX > 0 ? clampFlangeStartR : -clampFlangeEndR;
          const earY = earOffsetSign > 0 ? railClearance : -clipFlangeThick - railClearance;
          const ear = scope.track(
            scope
              .track(wasm.Manifold.cube([FLANGE_REACH_MM + wall, clipFlangeThick, baseCaseHeight], false))
              .translate([sideX > 0 ? outerCottleR - 0.5 : -clampFlangeEndR, earY, 0])
          );
          halfWall = scope.track(halfWall.add(ear));

          // 0.8 mm retention bead on outer ear face
          const beadPts: Vec2[] =
            sideX > 0
              ? [
                  [10.0, -0.2 * earOffsetSign],
                  [12.6, -0.2 * earOffsetSign],
                  [12.6, 0],
                  [11.8, 0.8 * earOffsetSign],
                  [10.4, 0.8 * earOffsetSign],
                  [10.0, 0],
                ]
              : [
                  [-10.0, 0],
                  [-10.4, 0.8 * earOffsetSign],
                  [-11.8, 0.8 * earOffsetSign],
                  [-12.6, 0],
                  [-12.6, -0.2 * earOffsetSign],
                  [-10.0, -0.2 * earOffsetSign],
                ];
          // Ensure CCW winding
          let area2 = 0;
          for (let k = 0; k < beadPts.length; k++) {
            const [x0, y0] = beadPts[k];
            const [x1, y1] = beadPts[(k + 1) % beadPts.length];
            area2 += x0 * y1 - x1 * y0;
          }
          const ccwPts = area2 >= 0 ? beadPts : [...beadPts].reverse();
          const bCs = scope.track(new wasm.CrossSection([ccwPts]));
          const bExt = scope.track(bCs.extrude(baseCaseHeight));
          const bY = earOffsetSign > 0 ? earY + clipFlangeThick : earY;
          const bX = sideX > 0 ? clampFlangeStartR : -clampFlangeStartR;
          halfWall = scope.track(halfWall.add(scope.track(bExt.translate([bX, bY, 0]))));
          void earX;

          // 1.2 mm stepped lap-joint rabbet along y = 0 seam wall (embedded solidly into wall)
          if (half === 'a') {
            const tongue = scope.track(
              scope
                .track(
                  wasm.Manifold.cube([wall * 0.5 + 0.4, STEPPED_RABBET_DEPTH_MM, baseCaseHeight], false)
                )
                .translate([
                  sideX > 0 ? innerCottleR - 0.2 : -innerCottleR - wall * 0.5 - 0.2,
                  -STEPPED_RABBET_DEPTH_MM + 0.3,
                  0,
                ])
            );
            halfWall = scope.track(halfWall.add(tongue));
          } else {
            const pocket = scope.track(
              scope
                .track(
                  wasm.Manifold.cube(
                    [wall * 0.5 + 0.4, STEPPED_RABBET_DEPTH_MM + 0.35, baseCaseHeight + 4],
                    false
                  )
                )
                .translate([
                  sideX > 0 ? innerCottleR - 0.2 : -innerCottleR - wall * 0.5 - 0.2,
                  -STEPPED_RABBET_DEPTH_MM - 0.1,
                  -2,
                ])
            );
            halfWall = scope.track(halfWall.subtract(pocket));
          }
        }

        pushPiece(halfWall, halfWall, {
          id: `base-case-cottle-${half}`,
          name: `Base Cottle Half ${half.toUpperCase()} (Pour 1×)`,
          filenameBase: `case_base_cottle_${half}`,
          group: 'base-case',
          role: 'base-cottle',
          pourRepeats: 1,
          displayOffsetYUp: [
            baseGroupOffset[0],
            baseGroupOffset[1],
            baseGroupOffset[2] + (half === 'a' ? -10 : 10),
          ],
          printOrientation: 'upright',
        });
      }

      // 2c. Circular base pouring plate with outer locating rim
      //     + EXACT INVERSE RECESSED FEMALE SOCKETS for plaster Base's male keys!
      const baseFloorThick = Math.max(floorThick, keyLayout.maxBaseKeyRadiusMm + 2.4);
      const plateOuterR = outerCottleR + railClearance + wall;
      let basePlate = scope.track(
        wasm.Manifold.cylinder(baseFloorThick, plateOuterR, plateOuterR, segments, false)
      );
      const lipOuter = scope.track(
        scope
          .track(wasm.Manifold.cylinder(4.5, plateOuterR, plateOuterR, segments, false))
          .translate([0, 0, baseFloorThick - 0.5])
      );
      const lipInner = scope.track(
        scope
          .track(
            wasm.Manifold.cylinder(
              6,
              outerCottleR + railClearance,
              outerCottleR + railClearance,
              segments,
              false
            )
          )
          .translate([0, 0, baseFloorThick - 1.0])
      );
      const baseLip = scope.track(lipOuter.subtract(lipInner));
      basePlate = scope.track(basePlate.add(baseLip));

      // Subtract recessed female pockets for each plaster base male key
      let baseFloorHasKeys = false;
      for (const bk of keyLayout.baseKeys) {
        const kx = bk.rMid * Math.cos(bk.angleRad);
        const ky = bk.rMid * Math.sin(bk.angleRad);
        const socketSphere = scope.track(
          scope
            .track(wasm.Manifold.sphere(bk.keyRadiusMm, 20))
            .translate([kx, ky, baseFloorThick])
        );
        basePlate = scope.track(basePlate.subtract(socketSphere));
        baseFloorHasKeys = true;
      }

      pushPiece(basePlate, basePlate, {
        id: 'base-case-floor',
        name: 'Base Pouring Plate (Pour 1×)',
        filenameBase: 'case_base_floor',
        group: 'base-case',
        role: 'base-floor',
        pourRepeats: 1,
        displayOffsetYUp: [baseGroupOffset[0], -10, baseGroupOffset[2]],
        printOrientation: 'flat',
        hasInverseKeys: baseFloorHasKeys,
      });
    }

    // ---------------------------------------------------------
    // 3. AUTO-GENERATED UNIVERSAL 3D-PRINTED C-CLIPS (flat on bed)
    // ---------------------------------------------------------
    const clipCanonical = buildUniversalCClip(wasm, scope, clipClearance);
    const clipPrintMesh = extractRawMeshZUp(clipCanonical.printSolid);
    const clipPrintValidation = validateRawMesh(clipPrintMesh, {
      status: clipCanonical.printSolid.status(),
      genus: clipCanonical.printSolid.genus(),
    });
    const clipPrintVol = Math.max(0, clipCanonical.printSolid.volume());
    const clipPrintFp = clipPrintValidation.boundsZUp.size;
    const clipFitsBed =
      (clipPrintFp[0] <= usableBedMm && clipPrintFp[1] <= usableBedDepthMm) ||
      (clipPrintFp[1] <= usableBedMm && clipPrintFp[0] <= usableBedDepthMm);

    let clipCount = 0;
    const pushRadialClip = (
      id: string,
      name: string,
      group: 'side-case' | 'base-case',
      rotateDeg: Vec3,
      displayOffsetZUp: Vec3,
      explodeDirZUp: Vec3
    ) => {
      const rot = scope.track(clipCanonical.centeredSolid.rotate(rotateDeg));
      const rawMeshZUp = extractRawMeshZUp(rot);
      const validation = validateRawMesh(rawMeshZUp, {
        status: rot.status(),
        genus: rot.genus(),
      });
      pieces.push({
        id,
        name,
        filename: 'case_universal_c_clip.stl',
        group,
        role: 'c-clip',
        pourRepeats: 1,
        assemblyOffsetZUp: displayOffsetZUp,
        displayOffsetYUp: zUpToYUp(displayOffsetZUp),
        explodeDirZUp,
        explodeDirYUp: zUpToYUp(explodeDirZUp),
        footprintMm: validation.boundsZUp.size,
        printFootprintMm: clipPrintFp,
        printOrientation: 'flat',
        fitsBed: clipFitsBed,
        wasDovetailSplit: false,
        splitIndex: 0,
        splitTotal: 1,
        volumeMm3: clipPrintVol,
        boundsZUp: validation.boundsZUp,
        rawMeshZUp,
        printMeshZUp: clipPrintMesh,
        printBoundsZUp: clipPrintValidation.boundsZUp,
        validation,
        printValidation: clipPrintValidation,
      });
      clipCount++;
    };

    if (partCount >= 2) {
      const seamZs = computeSeamClipOffsets(8, sideHeight - 4, 38);
      for (const side of ['l', 'r'] as const) {
        const sign = side === 'l' ? 1 : -1;
        const edgeDeg = (sign * halfAngle * 180) / Math.PI;
        const edgeRad = sign * halfAngle;
        const rx = Math.cos(edgeRad) * clampFlangeStartR;
        const ry = Math.sin(edgeRad) * clampFlangeStartR;
        for (let i = 0; i < seamZs.length; i++) {
          pushRadialClip(
            `side-case-clip-${side}-${i + 1}`,
            `Side Seam Clip ${side.toUpperCase()}${i + 1}`,
            'side-case',
            [0, 0, edgeDeg],
            [-60 + rx, ry, seamZs[i]],
            [Math.cos(edgeRad) * 1.4, Math.sin(edgeRad) * 1.4, 0]
          );
        }
      }
    }

    if (useBase) {
      const baseGroupX = outerR + 55;
      const baseClipZ = Math.max(10, (baseH + 4) * 0.5);
      for (const sideX of [-1, 1] as const) {
        pushRadialClip(
          `base-case-clip-${sideX > 0 ? 'r' : 'l'}`,
          `Base Seam Clip ${sideX > 0 ? 'R' : 'L'}`,
          'base-case',
          [0, 0, sideX > 0 ? 0 : 180],
          [baseGroupX + sideX * clampFlangeStartR, 0, baseClipZ],
          [sideX * 1.4, 0, 0]
        );
      }
    }

    const dovetailSplitCount = pieces.filter((p) => p.wasDovetailSplit).length;
    const packedPlates = packItemsOntoPlates(
      pieces.map((p) => ({
        id: p.id,
        name: p.name,
        widthMm: p.printFootprintMm[0],
        depthMm: p.printFootprintMm[1],
        heightMm: p.printFootprintMm[2],
      })),
      {
        bedWidthMm,
        bedDepthMm,
        marginMm: bedMarginMm,
        gapMm: 8,
        allowRotate90: true,
      }
    );

    return {
      pieces,
      bedPresetMm: caseConfig.bedPresetMm,
      bedDepthMm,
      usableBedMm,
      usableBedDepthMm,
      bedPackingPlatesCount: packedPlates.length,
      clipCount,
      allValid: pieces.every((p) => p.validation.isValid && p.printValidation.isValid),
      allFitBed: pieces.every((p) => p.fitsBed),
      dovetailSplitCount,
    };
  } finally {
    scope.dispose();
  }
}
