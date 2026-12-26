import type { Manifold } from 'manifold-3d';
import { describe, expect, it } from 'vitest';
import { extractRawMeshZUp } from '../../kernel/coords';
import { getManifold, ManifoldScope } from '../../kernel/manifold';
import type { ImportedMeshAsset, ProjectState, Vec2 } from '../../types/project';
import { export3MFPlates, parse3MFBuildItems } from '../exporters';
import { buildStudioGeometry } from '../pipeline';
import { clonePresetPoints } from '../spline';

function signedPolyArea(poly: Vec2[]): number {
  let a2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    a2 += x0 * y1 - x1 * y0;
  }
  return a2 * 0.5;
}

function extractCirclesFromSlice(
  scope: ManifoldScope,
  solid: Manifold,
  z: number,
  wantHoles: boolean
): Array<{ cx: number; cy: number; r: number }> {
  const cs = scope.track(solid.slice(z));
  const polys = cs.toPolygons();
  const out: Array<{ cx: number; cy: number; r: number }> = [];
  for (const poly of polys) {
    if (poly.length < 6) continue;
    const area = signedPolyArea(poly);
    if (wantHoles ? area >= -1 : area <= 1) continue;
    let area2 = 0;
    let cx6 = 0;
    let cy6 = 0;
    for (let i = 0; i < poly.length; i++) {
      const [x0, y0] = poly[i];
      const [x1, y1] = poly[(i + 1) % poly.length];
      const cross = x0 * y1 - x1 * y0;
      area2 += cross;
      cx6 += (x0 + x1) * cross;
      cy6 += (y0 + y1) * cross;
    }
    const cx = cx6 / (3 * area2);
    const cy = cy6 / (3 * area2);
    const r = Math.sqrt(Math.abs(area) / Math.PI);
    out.push({ cx, cy, r });
  }
  return out;
}

describe('planar 2-part split mould and hardware-free C-clip horizontal-pour casting boxes', () => {
  it('builds collision-free C-clipped boxes with corner alignment pins and packs inside 256×256 & H2S 340×320mm beds', async () => {
    const wasm = await getManifold();
    const scope = new ManifoldScope();
    let asset: ImportedMeshAsset;

    try {
      const bodyOuter = scope.track(wasm.Manifold.cylinder(85, 24, 30, 36, false));
      const bodyInner = scope.track(
        scope.track(wasm.Manifold.cylinder(85, 20.5, 26.5, 36, false)).translate([0, 0, 5])
      );
      const hollowBody = scope.track(bodyOuter.subtract(bodyInner));
      const lug = scope.track(
        scope.track(wasm.Manifold.sphere(10, 18)).translate([29, 0, 44])
      );
      const asymVessel = scope.track(hollowBody.add(lug));
      asset = {
        rawMeshZUp: extractRawMeshZUp(asymVessel),
        filename: 'asym_mug.stl',
        format: 'stl',
        sourceUnit: 'millimeter',
      };
    } finally {
      scope.dispose();
    }

    const state: ProjectState = {
      schemaVersion: 1,
      name: 'Asymmetric Mug',
      activeTab: 'mould',
      source: { kind: 'imported_mesh', filename: 'asym_mug.stl', format: 'stl' },
      profile: {
        presetId: 'vase',
        points: clonePresetPoints('vase'),
        radialSegments: 48,
        shrinkageRate: 0.12,
        applyShrinkage: true,
      },
      importedMesh: {
        filename: 'asym_mug.stl',
        format: 'stl',
        scalePercent: 100,
        rotationDeg: [0, 0, 0],
        autoCenterAndGround: true,
        applyShrinkage: true,
        shrinkageRate: 0.12,
        hollowFillMode: 'rim_cap',
        voxelResolutionMm: 2.0,
      },
      mould: {
        splitMode: 'planar_2part',
        partingPlaneAngleDeg: 30,
        partingPlaneOffsetMm: 4,
        partCount: 2,
        includeBase: false,
        wallThicknessMm: 22,
        baseThicknessMm: 20,
        spareHeightMm: 18,
        spareTaperDeg: 6,
        keyRadiusMm: 5.5,
        keyDepthMm: 5,
        keyClearanceMm: 0.4,
        keysPerSeam: 2,
        tightDraftDeg: 3,
      },
      caseConfig: {
        caseWallMm: 2.4,
        nozzleMm: 0.4,
        outerDraftDeg: 2,
        ribCount: 4,
        railClearanceMm: 0.3,
        dovetailClearanceMm: 0.25,
        clipClearanceMm: 0.2,
        bedPresetMm: 340,
        bedDepthMm: 320,
        autoDovetailSplit: true,
        reusableSideCase: true,
      },
      pour: {
        plasterParts: 100,
        waterParts: 70,
        wastePercent: 10,
        plasterDensityGPerCm3: 2.65,
      },
      viewport: {
        showDraftHeatmap: false,
        showWireframe: false,
        showFiredGhost: false,
        showSpareCollar: true,
        explodeMm: 18,
        caseExplodeMm: 0,
        exportPreviewGroup: 'case',
        caseViewMode: 'assembly',
      },
    };

    const result = await buildStudioGeometry(state, asset);

    expect(result.vessel.hollowFillReport?.filledInteriorMm3).toBeGreaterThan(50_000);
    expect(result.vessel.validation.isValid).toBe(true);

    expect(result.mould.pieces).toHaveLength(2);
    expect(result.mould.allValid).toBe(true);
    const [halfA, halfB] = result.mould.pieces;
    expect(halfA.pullDirectionZUp[0]).toBeCloseTo(-halfB.pullDirectionZUp[0], 5);
    expect(halfA.pullDirectionZUp[1]).toBeCloseTo(-halfB.pullDirectionZUp[1], 5);
    expect(result.mould.planarKeyLayout!.length).toBeGreaterThanOrEqual(2);

    // 2 fused plates + 4 split collar U-halves + auto-generated universal C-clips
    const clipPieces = result.casing.pieces.filter((p) => p.role === 'c-clip');
    expect(clipPieces.length).toBeGreaterThanOrEqual(12);
    expect(result.casing.clipCount).toBe(clipPieces.length);
    expect(result.casing.allValid).toBe(true);

    for (const p of result.casing.pieces) {
      expect(p.printOrientation).toBe('flat');
      expect(p.printBoundsZUp.min[2]).toBeCloseTo(0, 3);
      expect(p.validation.isValid).toBe(true);
      expect(p.printValidation.isValid).toBe(true);
      expect(p.printValidation.boundaryEdges).toBe(0);
      expect(p.printValidation.nonManifoldEdges).toBe(0);
      expect(p.assemblyOffsetZUp).toBeDefined();
      expect(p.explodeDirZUp).toBeDefined();
    }

    const byId = new Map(result.casing.pieces.map((p) => [p.id, p]));
    const plateA = byId.get('planar-case-plate-a')!;
    const plateB = byId.get('planar-case-plate-b')!;
    const collarALeft = byId.get('planar-case-collar-a-left')!;
    const collarARight = byId.get('planar-case-collar-a-right')!;
    const collarBLeft = byId.get('planar-case-collar-b-left')!;
    const collarBRight = byId.get('planar-case-collar-b-right')!;
    expect(plateA.hasInverseKeys).toBe(true);
    expect(plateB.hasInverseKeys).toBe(true);
    expect(plateA.printFootprintMm[2]).toBeGreaterThan(25);
    expect(plateB.printFootprintMm[2]).toBeGreaterThan(25);

    // Collar open top sits at exact horizontal-pour depth above each plate's seam face
    const meta = result.casing.planarMetadata!;
    expect(meta.plateFlangeThick).toBe(3.0);
    expect(meta.collarFootThick).toBe(3.0);
    expect(
      meta.plateFlangeThick + collarALeft.printFootprintMm[2] - meta.plateThickA
    ).toBeCloseTo(meta.halfMouldDepthA, 1);
    expect(
      meta.plateFlangeThick + collarARight.printFootprintMm[2] - meta.plateThickA
    ).toBeCloseTo(meta.halfMouldDepthA, 1);
    expect(
      meta.plateFlangeThick + collarBLeft.printFootprintMm[2] - meta.plateThickB
    ).toBeCloseTo(meta.halfMouldDepthB, 1);
    expect(
      meta.plateFlangeThick + collarBRight.printFootprintMm[2] - meta.plateThickB
    ).toBeCloseTo(meta.halfMouldDepthB, 1);
    expect(meta.halfMouldDepthA).toBeLessThan(result.mould.totalHeightMm);
    expect(meta.halfMouldDepthB).toBeLessThan(result.mould.totalHeightMm);

    // Zero 3D intersection volume across ALL assembled pairs INCLUDING EVERY SEATED C-CLIP
    // at explode = 0 AND explode = 30 mm, plus coaxial corner pin/socket alignment!
    const checkScope = new ManifoldScope();
    try {
      const baseManifolds = result.casing.pieces.map((p) =>
        checkScope.track(
          new wasm.Manifold(
            new wasm.Mesh({
              numProp: 3,
              vertProperties: p.rawMeshZUp.positions,
              triVerts: p.rawMeshZUp.indices,
            })
          )
        )
      );

      for (const explodeMm of [0, 30]) {
        const placed = baseManifolds.map((m, i) => {
          const p = result.casing.pieces[i];
          const off = p.assemblyOffsetZUp!;
          const ex = p.explodeDirZUp!;
          return checkScope.track(
            m.translate([
              off[0] + ex[0] * explodeMm,
              off[1] + ex[1] * explodeMm,
              off[2] + ex[2] * explodeMm,
            ])
          );
        });

        for (let i = 0; i < placed.length; i++) {
          for (let j = i + 1; j < placed.length; j++) {
            const inter = checkScope.track(wasm.Manifold.intersection(placed[i], placed[j]));
            const vol = inter.volume();
            expect(
              vol,
              `Unexpected overlap (${vol.toFixed(4)} mm³) at explode=${explodeMm} between ${result.casing.pieces[i].id} and ${result.casing.pieces[j].id}`
            ).toBeLessThan(1e-6);
          }
        }
      }

      // Coaxial corner alignment pin (plate z = 4.5 mm) vs socket (collar foot z = 1.5 mm)
      const verifyCoaxialPins = (
        plateId: string,
        leftId: string,
        rightId: string
      ) => {
        const plateIdx = result.casing.pieces.findIndex((p) => p.id === plateId);
        const leftIdx = result.casing.pieces.findIndex((p) => p.id === leftId);
        const rightIdx = result.casing.pieces.findIndex((p) => p.id === rightId);

        const pinIslands = extractCirclesFromSlice(
          checkScope,
          baseManifolds[plateIdx],
          meta.plateFlangeThick + meta.cornerPinHeightMm * 0.5,
          false
        );
        const leftSockets = extractCirclesFromSlice(
          checkScope,
          baseManifolds[leftIdx],
          meta.collarFootThick * 0.5,
          true
        );
        const rightSockets = extractCirclesFromSlice(
          checkScope,
          baseManifolds[rightIdx],
          meta.collarFootThick * 0.5,
          true
        );
        const allSockets = [...leftSockets, ...rightSockets];

        for (const [cx, cy] of meta.cornerPinCentersXY) {
          const pin = pinIslands.find((h) => Math.hypot(h.cx - cx, h.cy - cy) <= 0.15);
          const sock = allSockets.find((h) => Math.hypot(h.cx - cx, h.cy - cy) <= 0.15);
          expect(pin, `Missing corner alignment pin at (${cx}, ${cy})`).toBeDefined();
          expect(sock, `Missing corner alignment socket at (${cx}, ${cy})`).toBeDefined();
          expect(pin!.r).toBeLessThan(sock!.r); // tapered pin clears Ø4.4 mm socket
          expect(Math.abs(sock!.r - meta.cornerSocketRadiusMm)).toBeLessThanOrEqual(0.15);
        }
      };

      verifyCoaxialPins(
        'planar-case-plate-a',
        'planar-case-collar-a-left',
        'planar-case-collar-a-right'
      );
      verifyCoaxialPins(
        'planar-case-plate-b',
        'planar-case-collar-b-left',
        'planar-case-collar-b-right'
      );
    } finally {
      checkScope.dispose();
    }

    // Pack cleanly onto BOTH 256×256 and Bambu Lab H2S 340×320 mm beds including ALL C-clips
    for (const [bedW, bedD] of [
      [256, 256],
      [340, 320],
    ] as const) {
      const plates = export3MFPlates(
        result.casing.pieces.map((p) => ({ id: p.id, name: p.name, mesh: p.printMeshZUp })),
        {
          title: `Planar Box ${bedW}x${bedD}`,
          bedWidthMm: bedW,
          bedDepthMm: bedD,
          marginMm: 6,
          gapMm: 8,
        }
      );

      let totalPacked = 0;
      for (const plate of plates) {
        const parsed = parse3MFBuildItems(plate.bytes);
        expect(parsed.unit).toBe('millimeter');
        totalPacked += parsed.items.length;
        for (const item of parsed.items) {
          expect(item.worldMin[2]).toBeCloseTo(0, 3);
          expect(item.worldMin[0]).toBeGreaterThanOrEqual(-1e-3);
          expect(item.worldMin[1]).toBeGreaterThanOrEqual(-1e-3);
          expect(item.worldMax[0]).toBeLessThanOrEqual(bedW + 1e-3);
          expect(item.worldMax[1]).toBeLessThanOrEqual(bedD + 1e-3);
        }
        for (let i = 0; i < parsed.items.length; i++) {
          for (let j = i + 1; j < parsed.items.length; j++) {
            const a = parsed.items[i];
            const b = parsed.items[j];
            const sepX = Math.max(a.worldMin[0] - b.worldMax[0], b.worldMin[0] - a.worldMax[0]);
            const sepY = Math.max(a.worldMin[1] - b.worldMax[1], b.worldMin[1] - a.worldMax[1]);
            expect(Math.max(sepX, sepY)).toBeGreaterThanOrEqual(7.5);
          }
        }
      }
      expect(totalPacked).toBe(result.casing.pieces.length);
    }
  });
});
