import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractRawMeshZUp } from '../../kernel/coords';
import { getManifold, ManifoldScope } from '../../kernel/manifold';
import { solidifyImportedMesh } from '../hollowFill';
import { parseUploadedMeshFile, prepareImportedMesh } from '../meshImport';
import { attachSlipWellCollar, computeTopRimAnchor } from '../planarMould';
import { validateRawMesh } from '../validator';

const TEETH_CUP_PATH = resolve(process.cwd(), 'test_models', 'Teeth Cup (no handle).stl');
const hasTeethCup = existsSync(TEETH_CUP_PATH);

describe.skipIf(!hasTeethCup)('real-model integration: Teeth Cup (no handle).stl', () => {
  it('Tier 1 (rim_cap on sidecar-repaired mesh): watertight, hollow filled, slip-well centered within 0.5 mm', async () => {
    // Run the sidecar repair pipeline directly via uv/python writing STL to a temp file
    const tmpDir = mkdtempSync(join(tmpdir(), 'slipcast-real-'));
    const outPath = join(tmpDir, 'teeth_cup_repaired.stl');
    let repairedBytes: Buffer;
    try {
      execFileSync(
        'uv',
        [
          '--directory',
          'sidecar',
          'run',
          'python',
          '-c',
          [
            'import sys',
            'from pathlib import Path',
            'from app import _repair_mesh_pipeline',
            'data = Path(sys.argv[1]).read_bytes()',
            'out, orig, rep, wt = _repair_mesh_pipeline(data, target_faces=120000, keep_largest=True)',
            'assert wt, f"Sidecar returned non-watertight mesh ({orig}->{rep})"',
            'Path(sys.argv[2]).write_bytes(out)',
          ].join('; '),
          TEETH_CUP_PATH,
          outPath,
        ],
        { stdio: 'pipe' }
      );
      repairedBytes = readFileSync(outPath);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    const parsed = parseUploadedMeshFile(new Uint8Array(repairedBytes), 'teeth_cup_repaired.stl', {
      weldToleranceMm: 0.005,
      keepLargestComponent: true,
    });
    const prepared = prepareImportedMesh(parsed.rawMeshZUp, {
      filename: 'teeth_cup_repaired.stl',
      format: 'stl',
      scalePercent: 100,
      rotationDeg: [0, 0, 0],
      autoCenterAndGround: true,
      applyShrinkage: false,
      shrinkageRate: 0.12,
      hollowFillMode: 'rim_cap',
      voxelResolutionMm: 1.2,
      weldToleranceMm: 0.005,
      keepLargestComponent: true,
    });

    const wasm = await getManifold();
    const scope = new ManifoldScope();
    try {
      const { manifold, report } = solidifyImportedMesh(wasm, prepared, {
        hollowFillMode: 'rim_cap',
        voxelResolutionMm: 1.2,
      });
      let vm = scope.track(manifold);
      const vb = vm.boundingBox();
      vm = scope.track(
        vm.translate([-0.5 * (vb.min[0] + vb.max[0]), -0.5 * (vb.min[1] + vb.max[1]), -vb.min[2]])
      );

      expect(report.modeUsed).toBe('rim_cap');
      expect(report.fellBackToVoxel).toBe(false);
      expect(report.filledInteriorMm3).toBeGreaterThan(10_000);

      const raw = extractRawMeshZUp(vm);
      const val = validateRawMesh(raw, { status: vm.status(), genus: vm.genus() });
      expect(val.errors).toEqual([]);
      expect(val.isValid).toBe(true);
      expect(val.boundaryEdges).toBe(0);
      expect(val.nonManifoldEdges).toBe(0);

      const rimAnchor = computeTopRimAnchor(scope, vm);
      const { combined } = attachSlipWellCollar(wasm, scope, vm, 25, 8, 0);
      const spareOnly = scope.track(combined.subtract(vm));
      const sb = spareOnly.boundingBox();
      const spareCx = 0.5 * (sb.min[0] + sb.max[0]);
      const spareCy = 0.5 * (sb.min[1] + sb.max[1]);
      const drift = Math.hypot(rimAnchor.cx - spareCx, rimAnchor.cy - spareCy);
      expect(drift).toBeLessThanOrEqual(0.5);
    } finally {
      scope.dispose();
    }
  });

  it('Tier 2 (outer_shell_voxel on raw unrepaired STL): watertight single component, slip-well centered within 0.5 mm', async () => {
    const rawBytes = new Uint8Array(readFileSync(TEETH_CUP_PATH));
    const parsed = parseUploadedMeshFile(rawBytes, 'Teeth Cup (no handle).stl', {
      weldToleranceMm: 0.005,
      keepLargestComponent: true,
    });
    const prepared = prepareImportedMesh(parsed.rawMeshZUp, {
      filename: 'Teeth Cup (no handle).stl',
      format: 'stl',
      scalePercent: 100,
      rotationDeg: [0, 0, 0],
      autoCenterAndGround: true,
      applyShrinkage: false,
      shrinkageRate: 0.12,
      hollowFillMode: 'outer_shell_voxel',
      voxelResolutionMm: 1.2,
      weldToleranceMm: 0.005,
      keepLargestComponent: true,
    });

    const wasm = await getManifold();
    const scope = new ManifoldScope();
    try {
      const { manifold, report } = solidifyImportedMesh(wasm, prepared, {
        hollowFillMode: 'outer_shell_voxel',
        voxelResolutionMm: 1.2,
      });
      let vm = scope.track(manifold);
      const vb = vm.boundingBox();
      vm = scope.track(
        vm.translate([-0.5 * (vb.min[0] + vb.max[0]), -0.5 * (vb.min[1] + vb.max[1]), -vb.min[2]])
      );

      expect(report.modeUsed).toBe('outer_shell_voxel');
      const parts = vm.decompose();
      try {
        expect(parts.length).toBe(1);
      } finally {
        for (const p of parts) p.delete();
      }

      const raw = extractRawMeshZUp(vm);
      const val = validateRawMesh(raw, { status: vm.status(), genus: vm.genus() });
      expect(val.errors).toEqual([]);
      expect(val.isValid).toBe(true);
      expect(val.boundaryEdges).toBe(0);
      expect(val.nonManifoldEdges).toBe(0);
      expect(vm.volume()).toBeGreaterThan(120_000);

      const rimAnchor = computeTopRimAnchor(scope, vm);
      const { combined } = attachSlipWellCollar(wasm, scope, vm, 25, 8, 0);
      const spareOnly = scope.track(combined.subtract(vm));
      const sb = spareOnly.boundingBox();
      const spareCx = 0.5 * (sb.min[0] + sb.max[0]);
      const spareCy = 0.5 * (sb.min[1] + sb.max[1]);
      const drift = Math.hypot(rimAnchor.cx - spareCx, rimAnchor.cy - spareCy);
      expect(drift).toBeLessThanOrEqual(0.5);
    } finally {
      scope.dispose();
    }
  });
});
