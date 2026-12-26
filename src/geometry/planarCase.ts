import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { extractRawMeshZUp, zUpToYUp } from '../kernel/coords';
import { ManifoldScope } from '../kernel/manifold';
import type {
  CaseConfig,
  CaseSummary,
  GeneratedCasePiece,
  MouldSummary,
  Vec2,
  Vec3,
} from '../types/project';
import { packItemsOntoPlates } from './bedPacking';
import {
  buildRetentionBeadPrism,
  buildUniversalCClip,
  computeSeamClipOffsets,
  CORNER_PIN_BASE_RADIUS_MM,
  CORNER_PIN_HEIGHT_MM,
  CORNER_PIN_TOP_RADIUS_MM,
  CORNER_SOCKET_RADIUS_MM,
  DEFAULT_CLIP_CLEARANCE_MM,
  FLANGE_REACH_MM,
  SINGLE_FLANGE_THICK_MM,
  STEPPED_RABBET_DEPTH_MM,
  VERTICAL_SEAM_HALF_GAP_MM,
} from './clips';
import { validateRawMesh } from './validator';

/**
 * Generates collision-free Horizontal-Pour Casting Boxes for a 2-part planar split mould
 * using 100% hardware-free 3D-printed C-clips, retention beads, stepped seam rabbets,
 * and coaxial printed corner alignment pins/sockets.
 *
 * Coordinate contract (flat Z-up box frame per half, centered on cavity XY):
 * - z = 0: flat bottom back of Fused Parting Plate (prints support-free on bed).
 * - Outer perimeter flange of Plate A & B: exact 3.0 mm thick (`z ∈ [0, 3.0]`) with 4 tapered
 *   Ø4.0 mm corner alignment pins rising to `z = 6.0`.
 * - Plate A central cavity pedestal (`cavW × cavL`): thick enough for recessed female sockets.
 * - Plate B: uniform 3.0 mm flat slab with raised male registration bumps facing +Z.
 * - Split 4-sided Perimeter Collars (Left + Right U-halves): seated at `z = 3.0`, bottom foot
 *   flange exact 3.0 mm thick (`z ∈ [3.0, 6.0]` => universal 6.0 mm C-clip stack!) with coaxial
 *   Ø4.4 mm corner alignment sockets and 0.8 mm outer retention beads.
 * - Vertical seam ears: mated 3.0 + 3.0 mm ears (0.10 mm gap) with 0.8 mm retention beads and
 *   1.2 mm stepped lap-joint (rabbet) along the collar wall seam to prevent plaster weeping.
 */
export function buildPlanarCaseSummary(
  wasm: ManifoldToplevel,
  vesselAndSpareCanonical: Manifold,
  caseConfig: CaseConfig,
  mouldSummary: MouldSummary
): CaseSummary {
  const scope = new ManifoldScope();
  try {
    const plane = mouldSummary.partingPlane;
    if (!plane) {
      throw new Error('Planar case requires mouldSummary.partingPlane.');
    }

    const { offsetMm: d, blockMin, blockMax } = plane;
    const keys = mouldSummary.planarKeyLayout ?? [];
    const maxKeyR = keys.reduce((m, k) => Math.max(m, k.keyRadiusMm), 0);

    const wall = Math.max(1.6, caseConfig.caseWallMm);
    const railClearance = Math.max(0.05, caseConfig.railClearanceMm);
    const clipClearance = caseConfig.clipClearanceMm ?? DEFAULT_CLIP_CLEARANCE_MM;
    const flangeWidth = FLANGE_REACH_MM;
    const plateFlangeThick = SINGLE_FLANGE_THICK_MM;
    const collarFootThick = SINGLE_FLANGE_THICK_MM;
    const earThick = SINGLE_FLANGE_THICK_MM;

    const bedWidthMm = caseConfig.bedPresetMm;
    const bedDepthMm = caseConfig.bedDepthMm ?? caseConfig.bedPresetMm;
    const bedMarginMm = 6;
    const usableBedMm = Math.max(80, bedWidthMm - bedMarginMm * 2);
    const usableBedDepthMm = Math.max(80, bedDepthMm - bedMarginMm * 2);

    const cavW = blockMax[0] - blockMin[0];
    const cavL = blockMax[2] - blockMin[2];
    const midX = 0.5 * (blockMin[0] + blockMax[0]);
    const midZ = 0.5 * (blockMin[2] + blockMax[2]);

    // Exact horizontal-pour mould depths (half positive max Z + plaster wall thickness)
    const halfMouldDepthA = Math.max(18, blockMax[1] - d);
    const halfMouldDepthB = Math.max(18, d - blockMin[1]);

    const innerHalfX = cavW * 0.5 + railClearance;
    const innerHalfY = cavL * 0.5 + railClearance;
    const wallOuterHalfX = innerHalfX + wall;
    const wallOuterHalfY = innerHalfY + wall;

    const plateHalfX = wallOuterHalfX + flangeWidth;
    const plateHalfY = wallOuterHalfY + flangeWidth;
    const plateW = plateHalfX * 2;
    const plateL = plateHalfY * 2;

    const plateThickA = Math.ceil(Math.max(wall, 4.5, maxKeyR + 2.5) * 10) / 10;
    const plateThickB = plateFlangeThick; // uniform 3.0 mm slab (male bumps protrude +Z)

    // 4 coaxial printed corner alignment pins centered in the 14 mm corner flange land
    const cornerPinX = wallOuterHalfX + flangeWidth * 0.5;
    const cornerPinY = wallOuterHalfY + flangeWidth * 0.5;
    const cornerPinCentersXY: Vec2[] = [
      [-cornerPinX, -cornerPinY],
      [-cornerPinX, cornerPinY],
      [cornerPinX, -cornerPinY],
      [cornerPinX, cornerPinY],
    ];

    const boxGapMm = 48; // extra clear room so stationary inner base clips never collide on explode
    const boxACenterX = -(plateW * 0.5 + boxGapMm * 0.5);
    const boxBCenterX = plateW * 0.5 + boxGapMm * 0.5;

    const pieces: GeneratedCasePiece[] = [];

    const pushPiece = (
      solidZUp: Manifold,
      meta: {
        id: string;
        name: string;
        filename: string;
        group: 'planar-half-a' | 'planar-half-b';
        role: 'planar-plate' | 'planar-cottle';
        printOrientation: 'flat' | 'upright';
        hasInverseKeys?: boolean;
        assemblyOffsetZUp: Vec3;
        explodeDirZUp: Vec3;
      }
    ) => {
      const bbox = solidZUp.boundingBox();
      const grounded = scope.track(solidZUp.translate([0, 0, -bbox.min[2]]));
      const rawMeshZUp = extractRawMeshZUp(grounded);
      const validation = validateRawMesh(rawMeshZUp, {
        status: grounded.status(),
        genus: grounded.genus(),
      });
      const fp = validation.boundsZUp.size;
      const fitsBed =
        (fp[0] <= usableBedMm && fp[1] <= usableBedDepthMm) ||
        (fp[1] <= usableBedMm && fp[0] <= usableBedDepthMm);

      pieces.push({
        id: meta.id,
        name: meta.name,
        filename: meta.filename,
        group: meta.group,
        role: meta.role,
        pourRepeats: 1,
        assemblyOffsetZUp: meta.assemblyOffsetZUp,
        displayOffsetYUp: zUpToYUp(meta.assemblyOffsetZUp),
        explodeDirZUp: meta.explodeDirZUp,
        explodeDirYUp: zUpToYUp(meta.explodeDirZUp),
        footprintMm: fp,
        printFootprintMm: fp,
        printOrientation: meta.printOrientation,
        hasInverseKeys: meta.hasInverseKeys,
        fitsBed,
        wasDovetailSplit: false,
        splitIndex: 0,
        splitTotal: 1,
        volumeMm3: Math.max(0, grounded.volume()),
        boundsZUp: validation.boundsZUp,
        rawMeshZUp,
        printMeshZUp: rawMeshZUp,
        printBoundsZUp: validation.boundsZUp,
        validation,
        printValidation: validation,
      });
    };

    // Build ONE canonical universal C-clip solid reused across all clip instances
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
    const pushClip = (
      id: string,
      name: string,
      group: 'planar-half-a' | 'planar-half-b',
      rotateDeg: Vec3,
      centerOffsetZUp: Vec3,
      explodeDirZUp: Vec3
    ) => {
      const rotated = scope.track(clipCanonical.centeredSolid.rotate(rotateDeg));
      const rawMeshZUp = extractRawMeshZUp(rotated);
      const validation = validateRawMesh(rawMeshZUp, {
        status: rotated.status(),
        genus: rotated.genus(),
      });
      pieces.push({
        id,
        name,
        filename: 'case_universal_c_clip.stl',
        group,
        role: 'c-clip',
        pourRepeats: 1,
        assemblyOffsetZUp: centerOffsetZUp,
        displayOffsetYUp: zUpToYUp(centerOffsetZUp),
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

    // Helper: add 4 printed tapered corner alignment pins rising from z = 3.0 to z = 6.0
    const addCornerAlignmentPins = (target: Manifold): Manifold => {
      let cur = target;
      for (const [px, py] of cornerPinCentersXY) {
        const pin = scope.track(
          scope
            .track(
              wasm.Manifold.cylinder(
                CORNER_PIN_HEIGHT_MM + 0.3,
                CORNER_PIN_BASE_RADIUS_MM,
                CORNER_PIN_TOP_RADIUS_MM,
                20,
                false
              )
            )
            .translate([px, py, plateFlangeThick - 0.3])
        );
        cur = scope.track(cur.add(pin));
      }
      return cur;
    };

    // Helper: clip positive half cleanly to [blockMin[2], blockMax[2]]
    const zClipSpan = Math.max(10, blockMax[2] - blockMin[2]);

    // ---------------------------------------------------------
    // 1. FUSED PARTING PLATE A + POSITIVE HALF A (flat on z = 0)
    //    Outer perimeter flange = 3.0 mm; central cavity pedestal = plateThickA
    // ---------------------------------------------------------
    const halfAClip = scope.track(
      scope
        .track(
          wasm.Manifold.cube([cavW + 40, Math.max(20, blockMax[1] - d + 20), zClipSpan], false)
        )
        .translate([blockMin[0] - 20, d - 0.25, blockMin[2]])
    );
    const posHalfACan = scope.track(vesselAndSpareCanonical.intersect(halfAClip));
    const posHalfAPlaced = scope.track(
      scope
        .track(
          scope.track(posHalfACan.translate([-midX, -d, -midZ])).rotate([90, 0, 0])
        )
        .translate([0, 0, plateThickA])
    );
    const posHalfATrim = scope.track(
      posHalfAPlaced.intersect(
        scope
          .track(
            wasm.Manifold.cube([plateW + 20, plateL + 20, halfMouldDepthA + 40], false)
          )
          .translate([-plateHalfX - 10, -plateHalfY - 10, 0.5])
      )
    );

    const plateAFlange = scope.track(
      scope
        .track(wasm.Manifold.cube([plateW, plateL, plateFlangeThick], false))
        .translate([-plateHalfX, -plateHalfY, 0])
    );
    const plateAPedestal = scope.track(
      scope
        .track(wasm.Manifold.cube([cavW, cavL, plateThickA], false))
        .translate([-cavW * 0.5, -cavL * 0.5, 0])
    );
    let plateA = scope.track(plateAFlange.add(plateAPedestal));

    // Recessed female sockets matching plaster Half A male keys
    for (const key of keys) {
      const socket = scope.track(
        scope
          .track(wasm.Manifold.sphere(key.keyRadiusMm, 20))
          .translate([key.x - midX, -(key.z - midZ), plateThickA])
      );
      plateA = scope.track(plateA.subtract(socket));
    }

    plateA = scope.track(plateA.add(posHalfATrim));
    plateA = addCornerAlignmentPins(plateA);

    pushPiece(plateA, {
      id: 'planar-case-plate-a',
      name: 'Fused Parting Plate A + Positive',
      filename: 'case_planar_plate_a_fused.stl',
      group: 'planar-half-a',
      role: 'planar-plate',
      printOrientation: 'flat',
      hasInverseKeys: keys.length > 0,
      assemblyOffsetZUp: [boxACenterX, 0, 0],
      explodeDirZUp: [-2.0, 0, 0],
    });

    // ---------------------------------------------------------
    // 2. FUSED PARTING PLATE B + POSITIVE HALF B (flat on z = 0)
    //    Uniform 3.0 mm slab (male bumps protrude +Z, zero recess risk)
    // ---------------------------------------------------------
    const halfBClip = scope.track(
      scope
        .track(
          wasm.Manifold.cube([cavW + 40, Math.max(20, d - blockMin[1] + 20), zClipSpan], false)
        )
        .translate([blockMin[0] - 20, blockMin[1] - 20, blockMin[2]])
    );
    const posHalfBCan = scope.track(vesselAndSpareCanonical.intersect(halfBClip));
    const posHalfBPlaced = scope.track(
      scope
        .track(
          scope.track(posHalfBCan.translate([-midX, -d, -midZ])).rotate([-90, 0, 0])
        )
        .translate([0, 0, plateThickB])
    );
    const posHalfBTrim = scope.track(
      posHalfBPlaced.intersect(
        scope
          .track(
            wasm.Manifold.cube([plateW + 20, plateL + 20, halfMouldDepthB + 40], false)
          )
          .translate([-plateHalfX - 10, -plateHalfY - 10, 0.5])
      )
    );

    let plateB = scope.track(
      scope
        .track(wasm.Manifold.cube([plateW, plateL, plateThickB], false))
        .translate([-plateHalfX, -plateHalfY, 0])
    );

    // Raised male bumps matching plaster Half B female clearance sockets (+Z upper hemispheres)
    for (const key of keys) {
      const kx = key.x - midX;
      const ky = key.z - midZ;
      const bump = scope.track(
        scope
          .track(wasm.Manifold.sphere(key.socketRadiusMm, 20))
          .translate([kx, ky, plateThickB])
      );
      const zClip = scope.track(
        scope
          .track(
            wasm.Manifold.cube(
              [key.socketRadiusMm * 2 + 4, key.socketRadiusMm * 2 + 4, key.socketRadiusMm + 2],
              false
            )
          )
          .translate([
            kx - key.socketRadiusMm - 2,
            ky - key.socketRadiusMm - 2,
            plateThickB - 0.5,
          ])
      );
      plateB = scope.track(plateB.add(scope.track(bump.intersect(zClip))));
    }

    plateB = scope.track(plateB.add(posHalfBTrim));
    plateB = addCornerAlignmentPins(plateB);

    pushPiece(plateB, {
      id: 'planar-case-plate-b',
      name: 'Fused Parting Plate B + Positive',
      filename: 'case_planar_plate_b_fused.stl',
      group: 'planar-half-b',
      role: 'planar-plate',
      printOrientation: 'flat',
      hasInverseKeys: keys.length > 0,
      assemblyOffsetZUp: [boxBCenterX, 0, 0],
      explodeDirZUp: [2.0, 0, 0],
    });

    // ---------------------------------------------------------
    // 3. HORIZONTAL-POUR 4-SIDED PERIMETER COLLARS (Left + Right U-halves)
    //    Seated at z = 3.0 on the plate outer flange, 3.0 mm foot (6.0 mm stack),
    //    coaxial Ø4.4 mm alignment sockets, 1.2 mm stepped seam rabbets, 0.8 mm retention beads,
    //    and auto-generated universal C-clips.
    // ---------------------------------------------------------
    const buildSplitHorizontalCollar = (
      pourDepth: number,
      plateThick: number,
      boxCenterX: number,
      plateExplodeX: number,
      group: 'planar-half-a' | 'planar-half-b',
      labelPrefix: string,
      filePrefix: string
    ) => {
      // Total collar height measured above plate perimeter flange (z = 3.0)
      const collarH = (plateThick - plateFlangeThick) + pourDepth;
      const seamHalfGap = VERTICAL_SEAM_HALF_GAP_MM;
      const rabbetGap = Math.min(0.18, railClearance);
      const rabbetX = STEPPED_RABBET_DEPTH_MM;
      const wallMidY = innerHalfY + wall * 0.5;

      const buildHalf = (side: 'left' | 'right') => {
        const isLeft = side === 'left';

        const innerVoidWall = scope.track(
          scope
            .track(wasm.Manifold.cube([innerHalfX * 2, innerHalfY * 2, collarH + 8], false))
            .translate([-innerHalfX, -innerHalfY, -4])
        );
        const wallRing = scope.track(
          scope
            .track(wasm.Manifold.cube([wallOuterHalfX * 2, wallOuterHalfY * 2, collarH], false))
            .translate([-wallOuterHalfX, -wallOuterHalfY, 0])
            .subtract(innerVoidWall)
        );
        const innerVoidFoot = scope.track(
          scope
            .track(wasm.Manifold.cube([innerHalfX * 2, innerHalfY * 2, collarFootThick + 8], false))
            .translate([-innerHalfX, -innerHalfY, -4])
        );
        const footRing = scope.track(
          scope
            .track(wasm.Manifold.cube([plateW, plateL, collarFootThick], false))
            .translate([-plateHalfX, -plateHalfY, 0])
            .subtract(innerVoidFoot)
        );

        let fullHalfBase = scope.track(wallRing.add(footRing));

        // Cut coaxial Ø4.4 mm alignment sockets matching plate corner pins
        for (const [sx, sy] of cornerPinCentersXY) {
          const sock = scope.track(
            scope
              .track(
                wasm.Manifold.cylinder(
                  collarFootThick + 1.0,
                  CORNER_SOCKET_RADIUS_MM,
                  CORNER_SOCKET_RADIUS_MM,
                  20,
                  false
                )
              )
              .translate([sx, sy, -0.4])
          );
          fullHalfBase = scope.track(fullHalfBase.subtract(sock));
        }

        // Clip cleanly to Left / Right half with seamHalfGap release clearance
        const clipWidth = plateHalfX + 12;
        const clipX = isLeft ? -plateHalfX - 12 - seamHalfGap : seamHalfGap;
        const clipBox = scope.track(
          scope
            .track(wasm.Manifold.cube([clipWidth, plateL + 24, collarH + 16], false))
            .translate([clipX, -plateHalfY - 12, -8])
        );
        let half = scope.track(fullHalfBase.intersect(clipBox));

        // Stepped 1.2 mm lap-joint (rabbet) along front & back vertical walls to stop plaster weeping
        if (isLeft) {
          // Left half carries inner-wall rabbet tongue extending past seam to x = rabbetX - seamHalfGap
          const tongueLen = rabbetX;
          for (const end of ['front', 'back'] as const) {
            const ty = end === 'front' ? -wallMidY : innerHalfY;
            const tongue = scope.track(
              scope
                .track(wasm.Manifold.cube([tongueLen + 0.3, wall * 0.5, collarH], false))
                .translate([-seamHalfGap - 0.3, ty, 0])
            );
            half = scope.track(half.add(tongue));
          }
        } else {
          // Right half cuts matching inverse pocket in its inner wall half
          const pocketLen = rabbetX + rabbetGap;
          for (const end of ['front', 'back'] as const) {
            const py = end === 'front' ? -wallMidY : innerHalfY;
            const pocket = scope.track(
              scope
                .track(wasm.Manifold.cube([pocketLen + 0.4, wall * 0.5 + 0.05, collarH + 4], false))
                .translate([-0.2, py - (end === 'front' ? 0 : 0.05), -2])
            );
            half = scope.track(half.subtract(pocket));
          }
        }

        // Raised 0.8 mm outer retention bead along Left/Right collar bottom foot flange (clear of corner sockets)
        // buildRetentionBeadPrism has reach=+X, height=+Y, length=+Z.
        // rotate([90, 0, 0]): (x, y, z) -> (x, -z, +y) => reach=+X, height=+Z (upward!), length=-Y.
        const beadLenY = innerHalfY * 2 - 20;
        const footBeadPlaced = isLeft
          ? scope.track(
              scope
                .track(
                  scope
                    .track(buildRetentionBeadPrism(wasm, scope, beadLenY, 1))
                    .rotate([90, 0, 180])
                )
                .translate([-wallOuterHalfX, -beadLenY * 0.5, collarFootThick])
            )
          : scope.track(
              scope
                .track(
                  scope
                    .track(buildRetentionBeadPrism(wasm, scope, beadLenY, 1))
                    .rotate([90, 0, 0])
                )
                .translate([wallOuterHalfX, beadLenY * 0.5, collarFootThick])
            );
        half = scope.track(half.add(footBeadPlaced));

        // Vertical 3.0 mm seam-clamping ears front & back with 0.8 mm outer retention beads
        const earDepth = flangeWidth + 0.5;
        const earX = isLeft ? -seamHalfGap - earThick : seamHalfGap;
        for (const end of ['front', 'back'] as const) {
          const isFront = end === 'front';
          const earY = isFront ? -plateHalfY : wallOuterHalfY - 0.5;
          let ear = scope.track(
            scope
              .track(wasm.Manifold.cube([earThick, earDepth, collarH], false))
              .translate([earX, earY, 0])
          );
          const outSignX: 1 | -1 = isLeft ? -1 : 1;
          const cleanPts: Vec2[] = isFront
            ? outSignX === 1
              ? [
                  [-0.2, -10.0],
                  [-0.2, -12.6],
                  [0.0, -12.6],
                  [0.8, -11.8],
                  [0.8, -10.4],
                  [0.0, -10.0],
                ]
              : [
                  [0.2, -12.6],
                  [0.2, -10.0],
                  [0.0, -10.0],
                  [-0.8, -10.4],
                  [-0.8, -11.8],
                  [0.0, -12.6],
                ]
            : outSignX === 1
              ? [
                  [-0.2, 12.6],
                  [-0.2, 10.0],
                  [0.0, 10.0],
                  [0.8, 10.4],
                  [0.8, 11.8],
                  [0.0, 12.6],
                ]
              : [
                  [0.2, 10.0],
                  [0.2, 12.6],
                  [0.0, 12.6],
                  [-0.8, 11.8],
                  [-0.8, 10.4],
                  [0.0, 10.0],
                ];
          const beadCs = scope.track(new wasm.CrossSection([cleanPts]));
          const beadExt = scope.track(beadCs.extrude(collarH));
          const earFaceX = isLeft ? -seamHalfGap - earThick : seamHalfGap + earThick;
          const earBaseY = isFront ? -wallOuterHalfY : wallOuterHalfY;
          ear = scope.track(ear.add(scope.track(beadExt.translate([earFaceX, earBaseY, 0]))));
          half = scope.track(half.add(ear));
        }

        // Pull outward horizontally away from seam AND slightly upward (+Z) off parting plate
        const explodeDirZUp: Vec3 = [plateExplodeX + (isLeft ? -1.0 : 1.0), 0, 0.45];

        pushPiece(half, {
          id: `${filePrefix}-${side}`.replace(/_/g, '-'),
          name: `${labelPrefix} ${isLeft ? 'Left' : 'Right'} Half`,
          filename: `${filePrefix}_${side}.stl`,
          group,
          role: 'planar-cottle',
          printOrientation: 'flat',
          assemblyOffsetZUp: [boxCenterX, 0, plateFlangeThick],
          explodeDirZUp,
        });
      };

      buildHalf('left');
      buildHalf('right');

      // Auto-generate seated Universal C-Clips for this box:
      // 1) Front & Back vertical seam clips (spaced every ~38 mm)
      const seamZs = computeSeamClipOffsets(6, collarH - 2, 38);
      for (let i = 0; i < seamZs.length; i++) {
        const zWorld = plateFlangeThick + seamZs[i];
        // Front (-Y): clip reaches from -wallOuterHalfY outward along -Y => rotate Z -90°
        pushClip(
          `${filePrefix}-clip-front-${i + 1}`.replace(/_/g, '-'),
          `${labelPrefix} Seam Clip F${i + 1}`,
          group,
          [0, 0, -90],
          [boxCenterX, -wallOuterHalfY, zWorld],
          [plateExplodeX, -1.6, 0.45]
        );
        // Back (+Y): clip reaches from +wallOuterHalfY outward along +Y => rotate Z +90°
        pushClip(
          `${filePrefix}-clip-back-${i + 1}`.replace(/_/g, '-'),
          `${labelPrefix} Seam Clip B${i + 1}`,
          group,
          [0, 0, 90],
          [boxCenterX, wallOuterHalfY, zWorld],
          [plateExplodeX, 1.6, 0.45]
        );
      }

      // 2) Left & Right base perimeter clips (spaced every ~38 mm, clear of corner pins)
      const baseYs = computeSeamClipOffsets(-innerHalfY + 14, innerHalfY - 14, 38);
      for (let i = 0; i < baseYs.length; i++) {
        const yWorld = baseYs[i];
        // Left (-X): reach along -X, clamp Z stack [0..6] centered at Z = 3.0 => rotate X 90°, Z 180°
        pushClip(
          `${filePrefix}-clip-base-l-${i + 1}`.replace(/_/g, '-'),
          `${labelPrefix} Base Clip L${i + 1}`,
          group,
          [90, 0, 180],
          [boxCenterX - wallOuterHalfX, yWorld, plateFlangeThick],
          [plateExplodeX - 2.2, 0, 0.2]
        );
        // Right (+X): reach along +X, clamp Z stack [0..6] centered at Z = 3.0 => rotate X 90°
        pushClip(
          `${filePrefix}-clip-base-r-${i + 1}`.replace(/_/g, '-'),
          `${labelPrefix} Base Clip R${i + 1}`,
          group,
          [90, 0, 0],
          [boxCenterX + wallOuterHalfX, yWorld, plateFlangeThick],
          [plateExplodeX + 2.2, 0, 0.2]
        );
      }
    };

    buildSplitHorizontalCollar(
      halfMouldDepthA,
      plateThickA,
      boxACenterX,
      -2.0,
      'planar-half-a',
      'Collar A',
      'planar_case_collar_a'
    );
    buildSplitHorizontalCollar(
      halfMouldDepthB,
      plateThickB,
      boxBCenterX,
      2.0,
      'planar-half-b',
      'Collar B',
      'planar_case_collar_b'
    );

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
      dovetailSplitCount: 0,
      planarMetadata: {
        halfMouldDepthA,
        halfMouldDepthB,
        plateThickA,
        plateThickB,
        plateFlangeThick,
        collarFootThick,
        cornerPinCentersXY,
        cornerPinBaseRadiusMm: CORNER_PIN_BASE_RADIUS_MM,
        cornerSocketRadiusMm: CORNER_SOCKET_RADIUS_MM,
        cornerPinHeightMm: CORNER_PIN_HEIGHT_MM,
        clipCount,
        boxGapMm,
      },
    };
  } finally {
    scope.dispose();
  }
}
