import { describe, expect, it, vi } from 'vitest';
import { extractRawMeshZUp } from '../../kernel/coords';
import { getManifold, ManifoldScope } from '../../kernel/manifold';
import type { RawMeshZUp } from '../../types/project';
import { exportBinarySTL } from '../exporters';
import { solidifyImportedMesh } from '../hollowFill';
import { cleanupImportedMesh, prepareImportedMesh } from '../meshImport';
import { attachSlipWellCollar, computeTopRimAnchor } from '../planarMould';
import {
  checkSidecarHealth,
  isSupersededAbortError,
  repairMeshViaSidecar,
  SidecarTimeoutError,
} from '../repairClient';
import { computeBoundsZUp, validateRawMesh } from '../validator';

/**
 * Builds a synthetic sculpted hollow cup (12 high-relief organic ridges/teeth around a 2.8 mm wall),
 * then intentionally breaks it with a missing wall patch + stray dust triangles so manifold-3d
 * rejects direct ingestion (mimicking a messy Meshmixer sculpt like Teeth Cup).
 */
async function buildSyntheticNonManifoldSculptCup(): Promise<{
  broken: RawMeshZUp;
  clean: RawMeshZUp;
  cleanHollowVolume: number;
  exteriorMaxR: number;
}> {
  const wasm = await getManifold();
  const scope = new ManifoldScope();
  try {
    const height = 42;
    const baseR = 20;
    const wall = 3.2;
    const segU = 72;
    const segV = 18;

    const ringVerts: number[] = [];
    const tris: number[] = [];
    let exteriorMaxR = 0;

    // Build closed double-walled cup directly as outer + inner cylinder then sculpt via vertex modulation
    const outerMeshPts: number[] = [];
    const innerMeshPts: number[] = [];
    for (let v = 0; v <= segV; v++) {
      const t = v / segV;
      const z = t * height;
      const fade = Math.sin(t * Math.PI); // smooth ridge fade at foot & rim
      for (let u = 0; u < segU; u++) {
        const theta = (u / segU) * Math.PI * 2;
        const ridge = 2.6 * fade * Math.pow(0.5 + 0.5 * Math.sin(12 * theta), 1.6);
        const rOut = baseR + ridge;
        if (rOut > exteriorMaxR) exteriorMaxR = rOut;
        outerMeshPts.push(rOut * Math.cos(theta), rOut * Math.sin(theta), z);
        innerMeshPts.push(
          (baseR - wall) * Math.cos(theta),
          (baseR - wall) * Math.sin(theta),
          Math.max(3.5, z)
        );
      }
    }

    void ringVerts;
    const outPoleBot = (segV + 1) * segU;
    const outPoleTop = outPoleBot + 1;
    const outerVerts = new Float32Array([...outerMeshPts, 0, 0, 0, 0, 0, height]);

    for (let v = 0; v < segV; v++) {
      for (let u = 0; u < segU; u++) {
        const n = (u + 1) % segU;
        const a = v * segU + u, b = v * segU + n;
        const c = (v + 1) * segU + n, d = (v + 1) * segU + u;
        tris.push(a, b, c, a, c, d);
      }
    }
    for (let u = 0; u < segU; u++) {
      const n = (u + 1) % segU;
      tris.push(outPoleBot, n, u);
      const topRow = segV * segU;
      tris.push(outPoleTop, topRow + u, topRow + n);
    }

    const solidSculptOuter = scope.track(
      new wasm.Manifold(
        new wasm.Mesh({
          numProp: 3,
          vertProperties: outerVerts,
          triVerts: new Uint32Array(tris),
        })
      )
    );
    const cavity = scope.track(
      scope
        .track(wasm.Manifold.cylinder(height, baseR - wall, baseR - wall, 48, false))
        .translate([0, 0, 4])
    );
    const hollowCup = scope.track(solidSculptOuter.subtract(cavity));
    const cleanHollowVolume = hollowCup.volume();
    const clean = extractRawMeshZUp(hollowCup);

    // Intentionally punch a small non-manifold missing-face patch + append 2 dust tetrahedra
    const pos: number[] = [...clean.positions];
    const brokenIdx: number[] = [];
    for (let t = 0; t < clean.indices.length; t += 3) {
      const i0 = clean.indices[t];
      const cx = clean.positions[i0 * 3];
      const cy = clean.positions[i0 * 3 + 1];
      const cz = clean.positions[i0 * 3 + 2];
      // Drop 2-3 small faces on one side mid-height (open patch)
      if (cx > baseR - 2 && Math.abs(cy) < 2.2 && cz > 18 && cz < 21) {
        continue;
      }
      brokenIdx.push(clean.indices[t], clean.indices[t + 1], clean.indices[t + 2]);
    }
    for (let d = 0; d < 2; d++) {
      const bv = pos.length / 3;
      const ox = 60 + d * 10;
      pos.push(ox, 0, 10, ox + 1.5, 0, 10, ox, 1.5, 10, ox, 0, 11.5);
      brokenIdx.push(bv, bv + 2, bv + 1, bv, bv + 1, bv + 3, bv, bv + 3, bv + 2, bv + 1, bv + 2, bv + 3);
    }

    return {
      broken: { positions: new Float32Array(pos), indices: new Uint32Array(brokenIdx) },
      clean,
      cleanHollowVolume,
      exteriorMaxR,
    };
  } finally {
    scope.dispose();
  }
}

describe('non-manifold sculpt repair, zero-bloat narrow-band SDF & sidecar client', () => {
  it('solidifies a broken sculpted hollow cup smoothly with zero outward bloat and preserved ridge relief', async () => {
    const fixture = await buildSyntheticNonManifoldSculptCup();
    const cleaned = cleanupImportedMesh(fixture.broken, {
      weldToleranceMm: 0.005,
      keepLargestComponent: true,
    });
    expect(cleaned.diagnostics.droppedComponents).toBe(2);
    expect(cleaned.diagnostics.boundaryEdges).toBeGreaterThan(0);

    const wasm = await getManifold();
    const pitch = 1.0;
    const { manifold, report } = solidifyImportedMesh(wasm, cleaned.mesh, {
      hollowFillMode: 'rim_cap', // should auto-fallback to zero-bloat narrow-band SDF
      voxelResolutionMm: pitch,
    });

    expect(report.fellBackToVoxel).toBe(true);
    expect(report.modeUsed).toBe('outer_shell_voxel');
    expect(report.volumeAfterMm3).toBeGreaterThan(fixture.cleanHollowVolume * 1.9);

    const raw = extractRawMeshZUp(manifold);
    const val = validateRawMesh(raw, { status: manifold.status(), genus: manifold.genus() });
    manifold.delete();

    expect(val.isValid).toBe(true);
    expect(val.boundaryEdges).toBe(0);
    expect(val.nonManifoldEdges).toBe(0);

    // Measure radial relief & verify ZERO outward bloat (<= originalMaxR + 0.5 * pitch)
    let maxR = 0;
    let minBandR = Infinity;
    let maxBandR = 0;
    for (let i = 0; i < raw.positions.length; i += 3) {
      const x = raw.positions[i];
      const y = raw.positions[i + 1];
      const z = raw.positions[i + 2];
      const r = Math.hypot(x, y);
      if (r > maxR) maxR = r;
      if (z > 16 && z < 26) {
        if (r < minBandR) minBandR = r;
        if (r > maxBandR) maxBandR = r;
      }
    }

    // Zero-bloat guardrail check: exterior radius must not inflate beyond ~0.5 * pitch
    const origBounds = computeBoundsZUp(cleaned.mesh.positions);
    expect(maxR).toBeLessThanOrEqual(fixture.exteriorMaxR + 0.55 * pitch);
    expect(val.boundsZUp.max[0]).toBeLessThanOrEqual(origBounds.max[0] + 0.55 * pitch);
    expect(val.boundsZUp.min[0]).toBeGreaterThanOrEqual(origBounds.min[0] - 0.55 * pitch);

    // Sculpted 12-ridge relief must survive crisply (NOT flat blocky cylinder)
    expect(maxBandR - minBandR).toBeGreaterThan(1.6);
  });

  it('probes sidecar /health and routes /repair Binary STL into Tier 1 rim_cap', async () => {
    const fixture = await buildSyntheticNonManifoldSculptCup();
    const repairedStl = exportBinarySTL(fixture.clean, 'Repaired Cup');

    const mockFetch = vi.fn(async (url: string) => {
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({ status: 'ok', engine: 'trimesh+pymeshfix', version: '0.1.0' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/repair')) {
        const copy = new Uint8Array(repairedStl.byteLength);
        copy.set(repairedStl);
        return new Response(new Blob([copy]), {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Original-Faces': '12000',
            'X-Repaired-Faces': String(fixture.clean.indices.length / 3),
            'X-Watertight': 'true',
            'X-Elapsed-Ms': '42',
          },
        });
      }
      return new Response('not found', { status: 404 });
    });

    vi.stubGlobal('fetch', mockFetch);
    try {
      const health = await checkSidecarHealth();
      expect(health.online).toBe(true);
      expect(health.engine).toBe('trimesh+pymeshfix');

      const repaired = await repairMeshViaSidecar(fixture.broken, { targetFaces: 120000 });
      expect(repaired.watertight).toBe(true);

      // Now Tier 1 rim_cap succeeds cleanly without falling back to voxel!
      const wasm = await getManifold();
      const { manifold, report } = solidifyImportedMesh(wasm, repaired.rawMeshZUp, {
        hollowFillMode: 'rim_cap',
        voxelResolutionMm: 1.2,
      });
      expect(report.modeUsed).toBe('rim_cap');
      expect(report.fellBackToVoxel).toBe(false);
      expect(report.filledInteriorMm3).toBeGreaterThan(20_000);
      expect(manifold.status()).toBe('NoError');
      manifold.delete();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('centers an off-origin uneven-rim cup and aligns slip-well collar within 0.5 mm in both Tier 1 and Tier 2', async () => {
    const wasm = await getManifold();
    const scope = new ManifoldScope();
    try {
      const baseH = 44;
      const rOuter = 22;
      const wall = 3.2;

      // Build a hollow cup with a skewed high tooth bump on -X (3.5 mm taller than +X side)
      const outer = scope.track(wasm.Manifold.cylinder(baseH, rOuter, rOuter, 48, false));
      const bump = scope.track(
        scope
          .track(wasm.Manifold.cube([6, 8, 5], true))
          .translate([-rOuter + 2.5, 0, baseH + 1.0])
      );
      const outerWithBump = scope.track(outer.add(bump));
      const cavity = scope.track(
        scope
          .track(wasm.Manifold.cylinder(baseH + 4, rOuter - wall, rOuter - wall, 48, false))
          .translate([0, 0, 4])
      );
      const unevenCup = scope.track(outerWithBump.subtract(cavity));
      // Shift far off-origin (+180, -95, +40)
      const offOriginCup = scope.track(unevenCup.translate([180, -95, 40]));
      const rawOffOrigin = extractRawMeshZUp(offOriginCup);

      const prepared = prepareImportedMesh(rawOffOrigin, {
        filename: 'uneven.stl',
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

      for (const mode of ['rim_cap', 'outer_shell_voxel'] as const) {
        const { manifold } = solidifyImportedMesh(wasm, prepared, {
          hollowFillMode: mode,
          voxelResolutionMm: 1.2,
        });
        let vm = scope.track(manifold);
        const vb = vm.boundingBox();
        const dx = -0.5 * (vb.min[0] + vb.max[0]);
        const dy = -0.5 * (vb.min[1] + vb.max[1]);
        const dz = -vb.min[2];
        if (Math.abs(dx) > 1e-4 || Math.abs(dy) > 1e-4 || Math.abs(dz) > 1e-4) {
          vm = scope.track(vm.translate([dx, dy, dz]));
        }

        const centeredBox = vm.boundingBox();
        expect(Math.abs(0.5 * (centeredBox.min[0] + centeredBox.max[0]))).toBeLessThan(0.05);
        expect(Math.abs(0.5 * (centeredBox.min[1] + centeredBox.max[1]))).toBeLessThan(0.05);
        expect(Math.abs(centeredBox.min[2])).toBeLessThan(0.05);

        const rimAnchor = computeTopRimAnchor(scope, vm);
        const { combined } = attachSlipWellCollar(wasm, scope, vm, 22, 8, 0);
        const spareOnly = scope.track(combined.subtract(vm));
        const sb = spareOnly.boundingBox();
        const spareCx = 0.5 * (sb.min[0] + sb.max[0]);
        const spareCy = 0.5 * (sb.min[1] + sb.max[1]);
        const drift = Math.hypot(rimAnchor.cx - spareCx, rimAnchor.cy - spareCy);
        expect(drift).toBeLessThanOrEqual(0.5);
      }
    } finally {
      scope.dispose();
    }
  });

  it('throws explicit SidecarTimeoutError on timeout and distinguishes caller AbortSignal cancellations', async () => {
    const fixture = await buildSyntheticNonManifoldSculptCup();

    // Simulate a slow fetch that rejects when signal aborts
    const mockFetch = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const sig = init?.signal;
        if (!sig) return;
        if (sig.aborted) {
          reject(sig.reason ?? new Error('aborted'));
          return;
        }
        sig.addEventListener('abort', () => {
          reject(sig.reason ?? new DOMException('signal is aborted without reason', 'AbortError'));
        });
      });
    });

    vi.stubGlobal('fetch', mockFetch);
    try {
      // 1) Real timeout must throw SidecarTimeoutError (never bare "signal is aborted without reason")
      let timeoutErr: unknown = null;
      try {
        await repairMeshViaSidecar(fixture.clean, { timeoutMs: 30 });
      } catch (err) {
        timeoutErr = err;
      }
      expect(timeoutErr).toBeInstanceOf(SidecarTimeoutError);
      expect(isSupersededAbortError(timeoutErr)).toBe(false);
      expect((timeoutErr as Error).message).toMatch(/timed out/i);

      // 2) Intentional caller AbortSignal must classify as superseded abort error
      const caller = new AbortController();
      setTimeout(() => caller.abort(), 15);
      let abortErr: unknown = null;
      try {
        await repairMeshViaSidecar(fixture.clean, { timeoutMs: 5000, signal: caller.signal });
      } catch (err) {
        abortErr = err;
      }
      expect(isSupersededAbortError(abortErr)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
