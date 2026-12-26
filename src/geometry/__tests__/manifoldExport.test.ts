import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { BedPresetMm, ProjectState, RawMeshZUp } from '../../types/project';
import {
  export3MF,
  export3MFPlates,
  exportBinarySTL,
  exportProjectZip,
  parse3MFBuildItems,
  parseBinarySTL,
} from '../exporters';
import { buildStudioGeometry } from '../pipeline';
import { formatPourSheetJson, formatPourSheetMarkdown } from '../pourSheet';
import { clonePresetPoints } from '../spline';
import { validateRawMesh } from '../validator';

function makeDefaultProject(overrides?: Partial<ProjectState>): ProjectState {
  return {
    schemaVersion: 1,
    name: 'Test Bellied Vase',
    activeTab: 'mould',
    profile: {
      presetId: 'vase',
      points: clonePresetPoints('vase'),
      radialSegments: 48,
      shrinkageRate: 0.12,
      applyShrinkage: true,
    },
    mould: {
      partCount: 3,
      includeBase: true,
      wallThicknessMm: 28,
      baseThicknessMm: 24,
      spareHeightMm: 25,
      spareTaperDeg: 8,
      keyRadiusMm: 6,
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
      bedPresetMm: 256,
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
      showFiredGhost: true,
      showSpareCollar: true,
      explodeMm: 18,
      exportPreviewGroup: 'case',
      caseViewMode: 'assembly',
    },
    ...overrides,
  };
}

function countVerticesInRegion(
  mesh: RawMeshZUp,
  predicate: (x: number, y: number, z: number) => boolean
): number {
  let count = 0;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    if (predicate(mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2])) {
      count++;
    }
  }
  return count;
}

describe('manifold-3d end-to-end geometry & watertight export validation', () => {
  it('generates watertight 3-piece + base mould with per-piece pull vectors and print-ready casing', async () => {
    const project = makeDefaultProject();
    const result = await buildStudioGeometry(project);

    expect(result.vessel.validation.isValid).toBe(true);
    expect(result.mould.pieces).toHaveLength(4);
    expect(result.mould.allValid).toBe(true);
    expect(result.mould.keyLayout.verticalKeys.length).toBeGreaterThanOrEqual(1);
    expect(result.mould.keyLayout.baseKeys).toHaveLength(3);

    const base = result.mould.pieces.find((p) => p.role === 'base');
    const walls = result.mould.pieces.filter((p) => p.role === 'wall');
    expect(base!.pullDirectionZUp).toEqual([0, 0, -1]);
    expect(walls).toHaveLength(3);

    const dot01 =
      walls[0].pullDirectionZUp[0] * walls[1].pullDirectionZUp[0] +
      walls[0].pullDirectionZUp[1] * walls[1].pullDirectionZUp[1];
    expect(dot01).toBeCloseTo(-0.5, 5);

    expect(result.casing.allValid).toBe(true);
    expect(result.casing.clipCount ?? 0).toBeGreaterThan(0);
    const clips = result.casing.pieces.filter((p) => p.role === 'c-clip');
    expect(clips.length).toBe(result.casing.clipCount);
    for (const c of clips) {
      expect(c.printOrientation).toBe('flat');
      expect(c.printValidation.boundaryEdges).toBe(0);
      expect(c.printValidation.nonManifoldEdges).toBe(0);
    }
    for (const cp of result.casing.pieces) {
      expect(cp.validation.isValid).toBe(true);
      expect(cp.printValidation.isValid).toBe(true);
      expect(cp.printValidation.boundaryEdges).toBe(0);
      expect(cp.printValidation.nonManifoldEdges).toBe(0);
      expect(cp.printBoundsZUp.min[2]).toBeCloseTo(0, 4);
    }

    // Pour sheet covers all 4 mould pieces
    expect(result.pourSheet.rows).toHaveLength(4);
    expect(result.pourSheet.totals.plasterGrams).toBeGreaterThan(0);
  });

  it('orients flat case parts flat on z=0 and upright shells upright on z=0', async () => {
    const result = await buildStudioGeometry(makeDefaultProject());

    const leftRail = result.casing.pieces.find((p) => p.id === 'side-case-rail-left')!;
    const rightRail = result.casing.pieces.find((p) => p.id === 'side-case-rail-right')!;
    const sideFloor = result.casing.pieces.find((p) => p.id === 'side-case-floor')!;
    const baseFloor = result.casing.pieces.find((p) => p.id === 'base-case-floor')!;
    const outerCottle = result.casing.pieces.find((p) => p.id === 'side-case-outer-cottle')!;
    const masterCore = result.casing.pieces.find((p) => p.id === 'side-case-master')!;

    // Flat parts have small Z height and large XY footprint
    expect(leftRail.printOrientation).toBe('flat');
    expect(leftRail.printFootprintMm[2]).toBeLessThan(15);
    expect(Math.max(leftRail.printFootprintMm[0], leftRail.printFootprintMm[1])).toBeGreaterThan(100);

    expect(rightRail.printOrientation).toBe('flat');
    expect(rightRail.printFootprintMm[2]).toBeLessThan(18);
    expect(Math.max(rightRail.printFootprintMm[0], rightRail.printFootprintMm[1])).toBeGreaterThan(100);

    expect(sideFloor.printOrientation).toBe('flat');
    expect(sideFloor.printFootprintMm[2]).toBeLessThan(18);

    expect(baseFloor.printOrientation).toBe('flat');
    expect(baseFloor.printFootprintMm[2]).toBeLessThan(18);

    // Curved shell and vessel core stand upright with tall Z height grounded at minZ === 0
    expect(outerCottle.printOrientation).toBe('upright');
    expect(outerCottle.printFootprintMm[2]).toBeGreaterThan(100);
    expect(outerCottle.printBoundsZUp.min[2]).toBeCloseTo(0, 4);

    expect(masterCore.printOrientation).toBe('upright');
    expect(masterCore.printFootprintMm[2]).toBeGreaterThan(100);
    expect(masterCore.printBoundsZUp.min[2]).toBeCloseTo(0, 4);
  });

  it('carries exact inverse registration keys/sockets on parting walls and floor plates', async () => {
    const result = await buildStudioGeometry(makeDefaultProject());
    const { verticalKeys, baseKeys } = result.mould.keyLayout;

    expect(verticalKeys.length).toBeGreaterThanOrEqual(1);
    expect(baseKeys).toHaveLength(3);

    const leftRail = result.casing.pieces.find((p) => p.id === 'side-case-rail-left')!;
    const rightRail = result.casing.pieces.find((p) => p.id === 'side-case-rail-right')!;
    const sideFloor = result.casing.pieces.find((p) => p.id === 'side-case-floor')!;
    const baseFloor = result.casing.pieces.find((p) => p.id === 'base-case-floor')!;

    expect(leftRail.hasInverseKeys).toBe(true);
    expect(rightRail.hasInverseKeys).toBe(true);
    expect(sideFloor.hasInverseKeys).toBe(true);
    expect(baseFloor.hasInverseKeys).toBe(true);

    // Left rail molds plaster male key => has RECESSED FEMALE socket vertices strictly below top seam face
    const leftTopZ = leftRail.printBoundsZUp.max[2];
    const leftRecessedVerts = countVerticesInRegion(
      leftRail.printMeshZUp,
      (_x, _y, z) => z > 1.5 && z < leftTopZ - 1.5
    );
    expect(leftRecessedVerts).toBeGreaterThan(20);

    // Right rail molds plaster female socket => has RAISED MALE bump vertices protruding above main plate surface
    const rightMainThick = 4.0;
    const rightBumpVerts = countVerticesInRegion(
      rightRail.printMeshZUp,
      (_x, _y, z) => z > rightMainThick + 1.5
    );
    expect(rightBumpVerts).toBeGreaterThan(20);
    expect(rightRail.printBoundsZUp.max[2]).toBeGreaterThan(
      rightMainThick + verticalKeys[0].socketRadiusMm * 0.75
    );

    // Side pie-slice floor molds plaster wall bottom socket => raised male dome near bk.rMid
    const bk = baseKeys[0];
    const sideFloorDomeVerts = countVerticesInRegion(
      sideFloor.printMeshZUp,
      (x, y, z) => Math.hypot(x - bk.rMid, y) < bk.socketRadiusMm + 1.5 && z > 8.6
    );
    expect(sideFloorDomeVerts).toBeGreaterThan(10);

    // Base pouring plate molds 3 plaster base male keys => 3 recessed female socket clusters with solid bottom
    const baseTopLipZ = baseFloor.printBoundsZUp.max[2];
    const basePlateThick = Math.max(4.0, result.mould.keyLayout.maxBaseKeyRadiusMm + 2.4);
    for (const key of baseKeys) {
      const kx = key.rMid * Math.cos(key.angleRad);
      const ky = key.rMid * Math.sin(key.angleRad);
      const socketVerts = countVerticesInRegion(
        baseFloor.printMeshZUp,
        (x, y, z) =>
          Math.hypot(x - kx, y - ky) <= key.keyRadiusMm + 0.5 &&
          z > 1.5 &&
          z < basePlateThick - 1.0 &&
          z < baseTopLipZ
      );
      expect(socketVerts).toBeGreaterThan(10);
    }
  });

  it('packs Case 3MF plates cleanly inside 256mm, 350mm (H2S), and 180mm beds with minZ=0 and zero overlap', async () => {
    const beds: BedPresetMm[] = [350, 256, 180];

    for (const bedMm of beds) {
      const project = makeDefaultProject({
        caseConfig: {
          caseWallMm: 2.4,
          nozzleMm: 0.4,
          outerDraftDeg: 2,
          ribCount: 4,
          railClearanceMm: 0.3,
          dovetailClearanceMm: 0.25,
          bedPresetMm: bedMm,
          autoDovetailSplit: true,
          reusableSideCase: true,
        },
      });

      const result = await buildStudioGeometry(project);
      expect(result.casing.allValid).toBe(true);

      const plates = export3MFPlates(
        result.casing.pieces.map((p) => ({ id: p.id, name: p.name, mesh: p.printMeshZUp })),
        {
          title: `Case ${bedMm}mm`,
          bedWidthMm: bedMm,
          marginMm: 6,
          gapMm: 8,
          filenamePrefix: 'case',
        }
      );

      expect(plates.length).toBeGreaterThanOrEqual(1);
      if (bedMm === 180) {
        expect(plates.length).toBeGreaterThanOrEqual(2);
      }

      for (const plate of plates) {
        const parsed = parse3MFBuildItems(plate.bytes);
        expect(parsed.unit).toBe('millimeter');
        expect(parsed.items.length).toBe(plate.placements.length);

        for (const item of parsed.items) {
          // Grounded on Z = 0
          expect(item.worldMin[2]).toBeCloseTo(0, 3);
          // Strictly inside [0..bedMm, 0..bedMm]
          expect(item.worldMin[0]).toBeGreaterThanOrEqual(-1e-3);
          expect(item.worldMin[1]).toBeGreaterThanOrEqual(-1e-3);
          expect(item.worldMax[0]).toBeLessThanOrEqual(bedMm + 1e-3);
          expect(item.worldMax[1]).toBeLessThanOrEqual(bedMm + 1e-3);
        }

        // Zero pairwise XY overlap between items on same plate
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
    }
  });

  it('auto-splits oversized base casing with interlocking dovetails for a 180 mm printer bed', async () => {
    const wideProject = makeDefaultProject({
      profile: {
        presetId: 'bowl',
        points: clonePresetPoints('bowl'),
        radialSegments: 42,
        shrinkageRate: 0.12,
        applyShrinkage: true,
      },
      caseConfig: {
        caseWallMm: 2.4,
        nozzleMm: 0.4,
        outerDraftDeg: 2,
        ribCount: 4,
        railClearanceMm: 0.3,
        dovetailClearanceMm: 0.25,
        bedPresetMm: 180,
        autoDovetailSplit: true,
        reusableSideCase: true,
      },
    });

    const result = await buildStudioGeometry(wideProject);
    expect(result.casing.dovetailSplitCount).toBeGreaterThan(0);
    expect(result.casing.allValid).toBe(true);
    expect(result.casing.clipCount ?? 0).toBeGreaterThan(0);
    const clips = result.casing.pieces.filter((p) => p.role === 'c-clip');
    expect(clips.length).toBe(result.casing.clipCount);
    for (const c of clips) {
      expect(c.printOrientation).toBe('flat');
      expect(c.printValidation.boundaryEdges).toBe(0);
      expect(c.printValidation.nonManifoldEdges).toBe(0);
    }
    for (const cp of result.casing.pieces) {
      expect(cp.printValidation.isValid).toBe(true);
      expect(cp.printValidation.boundaryEdges).toBe(0);
      expect(cp.printValidation.nonManifoldEdges).toBe(0);
    }
  });

  it('round-trips Binary STL export cleanly and separates Print These vs Reference Only in ZIP', async () => {
    const project = makeDefaultProject();
    const result = await buildStudioGeometry(project);

    for (const piece of result.casing.pieces) {
      const stlBytes = exportBinarySTL(piece.printMeshZUp, piece.name);
      const parsed = parseBinarySTL(stlBytes);
      const report = validateRawMesh(parsed);

      expect(report.isValid, `${piece.id}: ${report.errors.join('; ')}`).toBe(true);
      expect(report.boundaryEdges).toBe(0);
      expect(report.nonManifoldEdges).toBe(0);
      expect(report.degenerateTriangles).toBe(0);
      expect(report.boundsZUp.min[2]).toBeCloseTo(0, 4);
    }

    const threeMfBytes = export3MF(
      result.mould.pieces.map((p) => ({ name: p.name, mesh: p.rawMeshZUp })),
      project.name,
      350
    );
    const files = unzipSync(threeMfBytes);
    expect(strFromU8(files['3D/3dmodel.model'])).toContain('unit="millimeter"');

    const zipBytes = exportProjectZip({
      mouldPieces: result.mould.pieces.map((p) => ({
        filename: p.filename,
        name: p.name,
        mesh: p.rawMeshZUp,
      })),
      casePieces: result.casing.pieces.map((p) => ({
        id: p.id,
        filename: p.filename,
        name: p.name,
        mesh: p.printMeshZUp,
      })),
      pourSheetMarkdown: formatPourSheetMarkdown(result.pourSheet),
      pourSheetJson: formatPourSheetJson(result.pourSheet),
      projectJson: JSON.stringify(project, null, 2),
      projectName: project.name,
      bedSizeMm: 350,
    });
    const zipContents = unzipSync(zipBytes);
    expect(zipContents['case_3mf_print_these/case_plate_1.3mf']).toBeDefined();
    expect(zipContents['mould_3mf_reference_only/mould_reference_plate_1.3mf']).toBeDefined();
    expect(zipContents['pour-sheet.md']).toBeDefined();
    expect(zipContents['project.json']).toBeDefined();
  });
});
