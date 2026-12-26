import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { extractRawMeshZUp } from '../../kernel/coords';
import { getManifold } from '../../kernel/manifold';
import { exportBinarySTL } from '../exporters';
import {
  cleanupImportedMesh,
  parse3MFBuffer,
  parseSTLBuffer,
  prepareImportedMesh,
} from '../meshImport';
import { computeBoundsZUp, validateRawMesh } from '../validator';

describe('STL and 3MF browser importer', () => {
  it('round-trips Binary STL cleanly and preserves watertight manifoldness', async () => {
    const wasm = await getManifold();
    const box = wasm.Manifold.cube([30, 40, 50], true);
    const raw = extractRawMeshZUp(box);
    box.delete();

    const stlBytes = exportBinarySTL(raw, 'Import Test Box');
    const parsed = parseSTLBuffer(stlBytes);
    const report = validateRawMesh(parsed);

    expect(report.isValid).toBe(true);
    expect(report.boundsZUp.size[0]).toBeCloseTo(30, 3);
    expect(report.boundsZUp.size[1]).toBeCloseTo(40, 3);
    expect(report.boundsZUp.size[2]).toBeCloseTo(50, 3);
  });

  it('parses ASCII STL files accurately', () => {
    const ascii = `solid tetra
facet normal 0 0 -1
  outer loop
    vertex 0 0 0
    vertex 10 0 0
    vertex 0 10 0
  endloop
endfacet
facet normal 0 -1 0
  outer loop
    vertex 0 0 0
    vertex 0 0 10
    vertex 10 0 0
  endloop
endfacet
facet normal -1 0 0
  outer loop
    vertex 0 0 0
    vertex 0 10 0
    vertex 0 0 10
  endloop
endfacet
facet normal 0.577 0.577 0.577
  outer loop
    vertex 10 0 0
    vertex 0 0 10
    vertex 0 10 0
  endloop
endfacet
endsolid tetra`;

    const parsed = parseSTLBuffer(strToU8(ascii));
    expect(parsed.indices.length / 3).toBe(4);
    const bounds = computeBoundsZUp(parsed.positions);
    expect(bounds.size).toEqual([10, 10, 10]);
  });

  it('normalizes 3MF unit="centimeter" to millimeters and applies transforms + shrinkage', () => {
    const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="centimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>
    <object id="1" type="model">
      <mesh>
        <vertices>
          <vertex x="0" y="0" z="0" />
          <vertex x="2" y="0" z="0" />
          <vertex x="0" y="3" z="0" />
          <vertex x="0" y="0" z="4" />
        </vertices>
        <triangles>
          <triangle v1="0" v2="2" v3="1" />
          <triangle v1="0" v2="1" v3="3" />
          <triangle v1="0" v2="3" v3="2" />
          <triangle v1="1" v2="2" v3="3" />
        </triangles>
      </mesh>
    </object>
  </resources>
  <build>
    <item objectid="1" transform="1 0 0 0 1 0 0 0 1 5 0 0" />
  </build>
</model>`;

    const zip = zipSync({ '3D/3dmodel.model': strToU8(modelXml) });
    const parsed = parse3MFBuffer(zip);
    expect(parsed.unit).toBe('centimeter');

    const b = computeBoundsZUp(parsed.mesh.positions);
    expect(b.size[0]).toBeCloseTo(20, 4);
    expect(b.size[1]).toBeCloseTo(30, 4);
    expect(b.size[2]).toBeCloseTo(40, 4);

    // Apply 12% shrinkage + auto-center & ground
    const prepped = prepareImportedMesh(parsed.mesh, {
      filename: 'test.3mf',
      format: '3mf',
      scalePercent: 100,
      rotationDeg: [0, 0, 0],
      autoCenterAndGround: true,
      applyShrinkage: true,
      shrinkageRate: 0.12,
      hollowFillMode: 'none',
      voxelResolutionMm: 2,
    });
    const pb = computeBoundsZUp(prepped.positions);
    expect(pb.min[2]).toBeCloseTo(0, 4);
    expect(pb.max[2]).toBeCloseTo(40 / 0.88, 3);
    expect(pb.min[0] + pb.max[0]).toBeCloseTo(0, 3);
    expect(pb.min[1] + pb.max[1]).toBeCloseTo(0, 3);
  });

  it('welds micro-cracks straddling spatial-hash grid boundaries via 3x3x3 neighbor distance check', async () => {
    const wasm = await getManifold();
    const box = wasm.Manifold.cube([20, 20, 20], false);
    const raw = extractRawMeshZUp(box);
    box.delete();

    // Unindex and jitter shared vertices right across the 0.005 mm bucket boundary (e.g. 0.0049 vs 0.0051)
    const unPos = new Float32Array(raw.indices.length * 3);
    const unIdx = new Uint32Array(raw.indices.length);
    for (let i = 0; i < raw.indices.length; i++) {
      const vi = raw.indices[i];
      const jitter = i % 2 === 0 ? -0.0012 : 0.0012; // max 0.0024 mm apart across grid line
      unPos[i * 3] = raw.positions[vi * 3] + jitter;
      unPos[i * 3 + 1] = raw.positions[vi * 3 + 1];
      unPos[i * 3 + 2] = raw.positions[vi * 3 + 2];
      unIdx[i] = i;
    }

    const { mesh, diagnostics } = cleanupImportedMesh(
      { positions: unPos, indices: unIdx },
      { weldToleranceMm: 0.005, keepLargestComponent: true }
    );
    expect(diagnostics.weldedVertices).toBeGreaterThan(0);
    expect(diagnostics.boundaryEdges).toBe(0);
    expect(diagnostics.nonManifoldEdges).toBe(0);
    expect(diagnostics.manifoldAccepted).toBe(true);
    expect(validateRawMesh(mesh).isValid).toBe(true);
  });

  it('drops stray disconnected dust shells and duplicate faces, and reports open boundary edges', async () => {
    const wasm = await getManifold();
    const main = wasm.Manifold.cylinder(40, 20, 20, 24, false);
    const mainRaw = extractRawMeshZUp(main);
    main.delete();

    // Append 3 stray dust tetrahedra + 1 duplicate face from main
    const dustPos: number[] = [...mainRaw.positions];
    const dustIdx: number[] = [...mainRaw.indices];
    // Duplicate face
    dustIdx.push(mainRaw.indices[0], mainRaw.indices[1], mainRaw.indices[2]);

    for (let d = 0; d < 3; d++) {
      const baseV = dustPos.length / 3;
      const ox = 80 + d * 20;
      dustPos.push(ox, 0, 0, ox + 1, 0, 0, ox, 1, 0, ox, 0, 1);
      dustIdx.push(baseV, baseV + 2, baseV + 1, baseV, baseV + 1, baseV + 3, baseV, baseV + 3, baseV + 2, baseV + 1, baseV + 2, baseV + 3);
    }

    const { diagnostics } = cleanupImportedMesh(
      { positions: new Float32Array(dustPos), indices: new Uint32Array(dustIdx) },
      { weldToleranceMm: 0.005, keepLargestComponent: true }
    );
    expect(diagnostics.removedDuplicateFaces).toBe(1);
    expect(diagnostics.droppedComponents).toBe(3);
    expect(diagnostics.manifoldAccepted).toBe(true);

    // Now drop 2 faces to create a real open hole and verify diagnostics report it clearly
    const holedIdx = mainRaw.indices.slice(0, mainRaw.indices.length - 6);
    const holedRes = cleanupImportedMesh(
      { positions: mainRaw.positions, indices: holedIdx },
      { weldToleranceMm: 0.005, keepLargestComponent: true }
    );
    expect(holedRes.diagnostics.boundaryEdges).toBeGreaterThan(0);
    expect(holedRes.diagnostics.manifoldAccepted).toBe(false);
    expect(holedRes.diagnostics.manifoldStatus).toBe('NotManifold');
  });
});
