import { describe, expect, it } from 'vitest';
import { extractRawMeshZUp } from '../../kernel/coords';
import { getManifold } from '../../kernel/manifold';
import type { ProfileCurve, SurfaceModifiers } from '../../types/project';
import { clonePresetPoints } from '../spline';
import {
  buildModifiedLatheManifold,
  evaluateModifiedRadius,
  resolveEffectiveModifiers,
} from '../surfaceModifiers';
import { validateRawMesh } from '../validator';

describe('parametric surface modifiers and symmetry lock', () => {
  it('snaps facets and flutes to multiples of partCount when Symmetry Lock is enabled, and warns when unlocked', () => {
    const unlocked: SurfaceModifiers = {
      enabled: true,
      symmetryLock: false,
      facetCount: 10,
      fluteCount: 11,
      fluteDepthMm: 2.5,
      fluteStyle: 'sine',
      twistDeg: 30,
      bottomFadeRatio: 0.12,
      topFadeRatio: 0.12,
    };

    const warnRes = resolveEffectiveModifiers(unlocked, 3, 'radial');
    expect(warnRes.isSymmetricForReusableCase).toBe(false);
    expect(warnRes.warning).toContain('not divisible by 3');

    const lockedRes = resolveEffectiveModifiers({ ...unlocked, symmetryLock: true }, 3, 'radial');
    expect(lockedRes.isSymmetricForReusableCase).toBe(true);
    expect(lockedRes.warning).toBeNull();
    expect(lockedRes.effective.facetCount % 3).toBe(0);
    expect(lockedRes.effective.fluteCount % 3).toBe(0);
  });

  it('fades modifiers smoothly to exact base radius at foot (t=0) and rim (t=1)', () => {
    const mod: SurfaceModifiers = {
      enabled: true,
      symmetryLock: true,
      facetCount: 12,
      fluteCount: 12,
      fluteDepthMm: 4,
      fluteStyle: 'rib',
      twistDeg: 45,
      bottomFadeRatio: 0.15,
      topFadeRatio: 0.15,
    };

    expect(evaluateModifiedRadius(40, 0, 0.3, mod)).toBeCloseTo(40, 9);
    expect(evaluateModifiedRadius(40, 1, 0.7, mod)).toBeCloseTo(40, 9);
    // Mid-height actually modulates radius
    const midA = evaluateModifiedRadius(40, 0.5, 0, mod);
    const midB = evaluateModifiedRadius(40, 0.5, Math.PI / 12, mod);
    expect(Math.abs(midA - midB)).toBeGreaterThan(0.5);
  });

  it('generates watertight manifolds for sine, rib, concave flutes and helical twist', async () => {
    const wasm = await getManifold();
    const profile: ProfileCurve = {
      presetId: 'vase',
      points: clonePresetPoints('vase'),
      radialSegments: 48,
      shrinkageRate: 0.12,
      applyShrinkage: true,
    };

    for (const style of ['sine', 'rib', 'concave'] as const) {
      const m = buildModifiedLatheManifold(
        wasm,
        profile,
        {
          enabled: true,
          symmetryLock: true,
          facetCount: 12,
          fluteCount: 15,
          fluteDepthMm: 2.8,
          fluteStyle: style,
          twistDeg: 60,
          bottomFadeRatio: 0.12,
          topFadeRatio: 0.12,
        },
        { spareHeightMm: 20, spareTaperDeg: 8 }
      );
      const raw = extractRawMeshZUp(m);
      const report = validateRawMesh(raw, { status: m.status(), genus: m.genus() });
      m.delete();

      expect(report.isValid).toBe(true);
      expect(report.boundaryEdges).toBe(0);
      expect(report.nonManifoldEdges).toBe(0);
      expect(report.signedVolumeMm3).toBeGreaterThan(100_000);
    }
  });
});
