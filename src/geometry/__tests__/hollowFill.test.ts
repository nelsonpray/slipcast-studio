import { describe, expect, it } from 'vitest';
import { extractRawMeshZUp } from '../../kernel/coords';
import { getManifold, ManifoldScope } from '../../kernel/manifold';
import { solidifyImportedMesh } from '../hollowFill';
import { validateRawMesh } from '../validator';

describe('client-side two-tier hollow-fill pipeline', () => {
  it('fills a hollow flared cup solidly with Tier 1 rim_cap without stair-stepping outside exterior bounds', async () => {
    const wasm = await getManifold();
    const scope = new ManifoldScope();
    try {
      // Synthetic hollow tapered cup (outer R: 26->36 mm, wall 3.5 mm, height 60 mm, floor 4 mm)
      const outer = scope.track(wasm.Manifold.cylinder(60, 26, 36, 48, false));
      const inner = scope.track(
        scope.track(wasm.Manifold.cylinder(60, 22.5, 32.5, 48, false)).translate([0, 0, 4])
      );
      const cup = scope.track(outer.subtract(inner));
      const hollowVol = cup.volume();
      const cupRaw = extractRawMeshZUp(cup);
      const cupBounds = validateRawMesh(cupRaw).boundsZUp;

      const { manifold, report } = solidifyImportedMesh(wasm, cupRaw, {
        hollowFillMode: 'rim_cap',
        voxelResolutionMm: 2,
      });
      scope.track(manifold);

      expect(report.modeUsed).toBe('rim_cap');
      expect(report.fellBackToVoxel).toBe(false);
      // Hollow interior should add substantial solid volume (near outer cylinder volume)
      expect(report.volumeAfterMm3).toBeGreaterThan(hollowVol * 2.2);
      expect(report.filledInteriorMm3).toBeGreaterThan(50_000);

      const solidRaw = extractRawMeshZUp(manifold);
      const val = validateRawMesh(solidRaw, {
        status: manifold.status(),
        genus: manifold.genus(),
      });
      expect(val.isValid).toBe(true);
      expect(val.boundaryEdges).toBe(0);
      expect(val.nonManifoldEdges).toBe(0);

      // Exterior bounds must NOT grow outward (no +0.3 mm bleed through thin wall!)
      expect(val.boundsZUp.max[0]).toBeLessThanOrEqual(cupBounds.max[0] + 0.05);
      expect(val.boundsZUp.min[0]).toBeGreaterThanOrEqual(cupBounds.min[0] - 0.05);
      expect(val.boundsZUp.max[1]).toBeLessThanOrEqual(cupBounds.max[1] + 0.05);
      expect(val.boundsZUp.max[2]).toBeLessThanOrEqual(cupBounds.max[2] + 0.05);
    } finally {
      scope.dispose();
    }
  });

  it('fills a hollow cup via Tier 2 outer_shell_voxel fallback and outputs watertight Manifold', async () => {
    const wasm = await getManifold();
    const scope = new ManifoldScope();
    try {
      const outer = scope.track(wasm.Manifold.cylinder(48, 22, 26, 36, false));
      const inner = scope.track(
        scope.track(wasm.Manifold.cylinder(48, 18.5, 22.5, 36, false)).translate([0, 0, 4])
      );
      const cup = scope.track(outer.subtract(inner));
      const hollowVol = cup.volume();
      const cupRaw = extractRawMeshZUp(cup);

      const { manifold, report } = solidifyImportedMesh(wasm, cupRaw, {
        hollowFillMode: 'outer_shell_voxel',
        voxelResolutionMm: 2.5,
      });
      scope.track(manifold);

      expect(report.modeUsed).toBe('outer_shell_voxel');
      expect(report.volumeAfterMm3).toBeGreaterThan(hollowVol * 1.8);

      const solidRaw = extractRawMeshZUp(manifold);
      const val = validateRawMesh(solidRaw, {
        status: manifold.status(),
        genus: manifold.genus(),
      });
      expect(val.isValid).toBe(true);
      expect(val.boundaryEdges).toBe(0);
      expect(val.nonManifoldEdges).toBe(0);
    } finally {
      scope.dispose();
    }
  });
});
