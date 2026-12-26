import { describe, expect, it } from 'vitest';
import { extractRawMeshZUp } from '../../kernel/coords';
import { getManifold } from '../../kernel/manifold';
import {
  createDefaultProjectState,
  createDefaultSurfaceModifiers,
  createDefaultWallPattern,
  deserializeProject,
  serializeProject,
} from '../../state/useProjectStore';
import type { ProfileCurve, SurfaceModifiers, WallPatternConfig, WallPatternType } from '../../types/project';
import { buildStudioGeometry } from '../pipeline';
import { scaleProfileForShrinkage, shrinkageScaleFactor } from '../shrinkage';
import { clonePresetPoints, sampleProfileCurve } from '../spline';
import {
  buildModifiedLatheManifold,
  resampleProfileByArcLength,
  resolveEffectiveModifiers,
} from '../surfaceModifiers';
import { validateRawMesh } from '../validator';
import {
  computeAdaptiveWallSubdivisions,
  createSyntheticHeightmap,
  evaluateSeamFeatherMask,
  evaluateWallPatternDisplacementMm,
} from '../wallPatterns';

function makeSyntheticWaveHeightmap(width = 32, height = 32, tileU = 6, tileV = 4) {
  const lum = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = (x / width) * Math.PI * 2;
      const v = (y / height) * Math.PI * 2;
      const val = 0.5 + 0.35 * Math.sin(u * 2) * Math.cos(v * 2) + 0.15 * Math.cos(u + v);
      lum[y * width + x] = Math.max(0, Math.min(255, Math.round(val * 255)));
    }
  }
  return createSyntheticHeightmap(lum, width, height, {
    filename: 'synth_wave.png',
    tileU,
    tileV,
  });
}

function makeModifiersWithPattern(patch: Partial<WallPatternConfig>): SurfaceModifiers {
  return {
    ...createDefaultSurfaceModifiers(),
    enabled: false,
    wallPattern: {
      ...createDefaultWallPattern(),
      ...patch,
    },
  };
}

describe('ceramic wall pattern & texture generator', () => {
  it('builds strictly watertight manifolds for positive & negative depths across pattern types', async () => {
    const wasm = await getManifold();
    const profile: ProfileCurve = {
      presetId: 'vase',
      points: clonePresetPoints('vase'),
      radialSegments: 48,
      shrinkageRate: 0.12,
      applyShrinkage: true,
    };
    const wetProfile = scaleProfileForShrinkage(profile);
    const wetScale = shrinkageScaleFactor(profile.shrinkageRate);
    const hm = makeSyntheticWaveHeightmap(32, 32, 6, 4);

    const patterns: WallPatternType[] = [
      'flutes',
      'diamond_quilt',
      'hammered',
      'honeycomb',
      'heightmap',
    ];

    for (const type of patterns) {
      for (const depthMm of [2.0, -2.0]) {
        const mods = makeModifiersWithPattern({
          type,
          depthMm,
          radialRepeats: 12,
          verticalRepeats: 8,
          topFadeMm: 12,
          bottomFadeMm: 10,
          alignToMouldParts: true,
          seamFeatherDeg: 4,
          heightmap: type === 'heightmap' ? hm : null,
        });

        const m = buildModifiedLatheManifold(wasm, wetProfile, mods, {
          spareHeightMm: 20,
          spareTaperDeg: 8,
          partCount: 3,
          splitMode: 'radial',
          shrinkageScale: wetScale,
        });
        const raw = extractRawMeshZUp(m);
        const report = validateRawMesh(raw, { status: m.status(), genus: m.genus() });
        m.delete();

        expect(report.isValid, `${type} depth=${depthMm} should be valid`).toBe(true);
        expect(report.boundaryEdges, `${type} depth=${depthMm} bnd`).toBe(0);
        expect(report.nonManifoldEdges, `${type} depth=${depthMm} nm`).toBe(0);
        expect(report.signedVolumeMm3).toBeGreaterThan(200_000);
      }
    }
  });

  it('guarantees exact smooth rim & foot margins when topFadeMm and bottomFadeMm are > 0', async () => {
    const wasm = await getManifold();
    const profile: ProfileCurve = {
      presetId: 'vase',
      points: clonePresetPoints('vase'),
      radialSegments: 48,
      shrinkageRate: 0.12,
      applyShrinkage: true,
    };
    const wetProfile = scaleProfileForShrinkage(profile);
    const wetSamples = sampleProfileCurve(wetProfile.points, 20);
    const expectedFootR = wetSamples[0][0];
    const expectedRimR = wetSamples[wetSamples.length - 1][0];
    const expectedRimZ = wetSamples[wetSamples.length - 1][1];
    const wetScale = shrinkageScaleFactor(profile.shrinkageRate);

    const mods = makeModifiersWithPattern({
      type: 'diamond_quilt',
      depthMm: 2.5,
      radialRepeats: 12,
      verticalRepeats: 8,
      topFadeMm: 12,
      bottomFadeMm: 10,
    });

    const m = buildModifiedLatheManifold(wasm, wetProfile, mods, {
      spareHeightMm: 0,
      partCount: 3,
      splitMode: 'radial',
      shrinkageScale: wetScale,
    });
    const raw = extractRawMeshZUp(m);
    m.delete();

    const pos = raw.positions;
    let checkedFoot = 0;
    let checkedRim = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const r = Math.hypot(pos[i], pos[i + 1]);
      const z = pos[i + 2];
      if (r < 0.1) continue; // skip center poles
      if (Math.abs(z) < 1e-3) {
        expect(Math.abs(r - expectedFootR)).toBeLessThan(1e-3);
        checkedFoot++;
      }
      if (Math.abs(z - expectedRimZ) < 1e-3) {
        expect(Math.abs(r - expectedRimR)).toBeLessThan(1e-3);
        checkedRim++;
      }
    }
    expect(checkedFoot).toBeGreaterThanOrEqual(64);
    expect(checkedRim).toBeGreaterThanOrEqual(64);
  });

  it('feathers displacement to exact 0 mm at parting angles for both radial and planar_2part modes', () => {
    const radialPattern: WallPatternConfig = {
      ...createDefaultWallPattern(),
      type: 'diamond_quilt',
      depthMm: 2.0,
      seamFeatherDeg: 8,
    };

    // 3-part radial seams: 0°, 120°, 240°
    for (const deg of [0, 120, 240]) {
      const rad = (deg * Math.PI) / 180;
      expect(evaluateSeamFeatherMask(rad, 8, 3, 'radial', 0)).toBeCloseTo(0, 9);
      const disp = evaluateWallPatternDisplacementMm(rad, 60, 0.5, radialPattern, {
        partCount: 3,
        splitMode: 'radial',
        partingPlaneAngleDeg: 0,
        shrinkageScale: 1.136,
        vesselHeightMm: 140,
      });
      expect(disp).toBeCloseTo(0, 9);
    }
    // Mid-wedge is unattenuated (1.0)
    expect(evaluateSeamFeatherMask(Math.PI / 3, 8, 3, 'radial', 0)).toBeCloseTo(1, 9);

    // Planar 2-part seams at partingPlaneAngleDeg = 35° and 215°
    for (const deg of [35, 215]) {
      const rad = (deg * Math.PI) / 180;
      expect(evaluateSeamFeatherMask(rad, 10, 2, 'planar_2part', 35)).toBeCloseTo(0, 9);
      const disp = evaluateWallPatternDisplacementMm(rad, 60, 0.5, radialPattern, {
        partCount: 2,
        splitMode: 'planar_2part',
        partingPlaneAngleDeg: 35,
        shrinkageScale: 1.136,
        vesselHeightMm: 140,
      });
      expect(disp).toBeCloseTo(0, 9);
    }
    // Perpendicular to planar parting plane (125°) is unattenuated
    expect(evaluateSeamFeatherMask((125 * Math.PI) / 180, 10, 2, 'planar_2part', 35)).toBeCloseTo(1, 9);
  });

  it('enforces Pour N× radial symmetry for hammered & honeycomb and warns when unaligned', () => {
    for (const type of ['hammered', 'honeycomb'] as const) {
      const mods = makeModifiersWithPattern({
        type,
        depthMm: type === 'hammered' ? -1.2 : 1.3,
        radialRepeats: 10, // not divisible by 3 -> should snap to 9
        verticalRepeats: 8,
        alignToMouldParts: true,
      });
      const resolved = resolveEffectiveModifiers(mods, 3, 'radial');
      expect(resolved.isSymmetricForReusableCase).toBe(true);
      expect(resolved.warning).toBeNull();
      expect(resolved.effective.wallPattern!.radialRepeats % 3).toBe(0);

      const p = resolved.effective.wallPattern!;
      const ctx = {
        partCount: 3,
        splitMode: 'radial' as const,
        partingPlaneAngleDeg: 0,
        shrinkageScale: 1.136,
        vesselHeightMm: 140,
        symmetryPeriodU: resolved.symmetryPeriodU,
      };
      // Every radial wedge must evaluate to bit-identical relief
      const baseTheta = 0.27;
      const d0 = evaluateWallPatternDisplacementMm(baseTheta, 70, 0.5, p, ctx);
      const d1 = evaluateWallPatternDisplacementMm(baseTheta + (Math.PI * 2) / 3, 70, 0.5, p, ctx);
      const d2 = evaluateWallPatternDisplacementMm(baseTheta + (Math.PI * 4) / 3, 70, 0.5, p, ctx);
      expect(d1).toBeCloseTo(d0, 9);
      expect(d2).toBeCloseTo(d0, 9);
    }

    // Disabling alignToMouldParts warns clearly
    const unaligned = makeModifiersWithPattern({
      type: 'diamond_quilt',
      radialRepeats: 10,
      alignToMouldParts: false,
    });
    const unalignedRes = resolveEffectiveModifiers(unaligned, 3, 'radial');
    expect(unalignedRes.isSymmetricForReusableCase).toBe(false);
    expect(unalignedRes.warning).toContain('Align to Mould Parts');

    // Non-divisible heightmap tileU warns clearly
    const hmBad = makeSyntheticWaveHeightmap(16, 16, 2, 2); // tileU=2 not divisible by 3
    const hmMods = makeModifiersWithPattern({
      type: 'heightmap',
      heightmap: hmBad,
      alignToMouldParts: true,
    });
    const hmRes = resolveEffectiveModifiers(hmMods, 3, 'radial');
    expect(hmRes.isSymmetricForReusableCase).toBe(false);
    expect(hmRes.warning).toContain('Tile U');
  });

  it('uses arc-length vertical parameterization evenly across Footed Bowl shoulders', () => {
    const bowl = sampleProfileCurve(clonePresetPoints('bowl'), 24);
    const rings = resampleProfileByArcLength(bowl, 40);
    const segLengths: number[] = [];
    for (let i = 1; i < rings.length; i++) {
      segLengths.push(Math.hypot(rings[i][0] - rings[i - 1][0], rings[i][1] - rings[i - 1][1]));
    }
    const minSeg = Math.min(...segLengths);
    const maxSeg = Math.max(...segLengths);
    // Uniform arc-length segments should match within tight tolerance
    expect(maxSeg - minSeg).toBeLessThan(0.15);

    const subs = computeAdaptiveWallSubdivisions(
      { ...createDefaultWallPattern(), type: 'diamond_quilt', radialRepeats: 24, verticalRepeats: 16 },
      createDefaultSurfaceModifiers(),
      48,
      3,
      'radial'
    );
    expect(subs.segU).toBeLessThanOrEqual(168);
    expect(subs.segU % 3).toBe(0);
    expect(subs.segV).toBeLessThanOrEqual(104);
  });

  it('builds a full end-to-end watertight 3-part radial mould + case for patterned vessels', async () => {
    for (const type of ['flutes', 'diamond_quilt'] as const) {
      const state = createDefaultProjectState();
      state.surfaceModifiers = makeModifiersWithPattern({
        type,
        depthMm: 1.5,
        radialRepeats: 12,
        verticalRepeats: 6,
        topFadeMm: 12,
        bottomFadeMm: 10,
        alignToMouldParts: true,
        seamFeatherDeg: 4,
      });

      const res = await buildStudioGeometry(state);
      expect(res.vessel.validation.isValid, `${type} vessel valid`).toBe(true);
      expect(res.vessel.validation.boundaryEdges).toBe(0);
      expect(res.vessel.validation.nonManifoldEdges).toBe(0);
      expect(res.mould.allValid, `${type} mould valid`).toBe(true);
      for (const piece of res.mould.pieces) {
        expect(piece.validation.boundaryEdges).toBe(0);
        expect(piece.validation.nonManifoldEdges).toBe(0);
      }
      expect(res.allExportsValid, `${type} allExportsValid`).toBe(true);
    }
  });

  it('round-trips wallPattern & heightmap in JSON and stays backwards compatible with legacy saves', () => {
    const hm = makeSyntheticWaveHeightmap(16, 16, 6, 4);
    const state = createDefaultProjectState();
    state.surfaceModifiers = makeModifiersWithPattern({
      type: 'heightmap',
      depthMm: -1.4,
      heightmap: hm,
      seamFeatherDeg: 6,
    });

    const loaded = deserializeProject(serializeProject(state));
    expect(loaded.surfaceModifiers?.wallPattern?.type).toBe('heightmap');
    expect(loaded.surfaceModifiers?.wallPattern?.depthMm).toBeCloseTo(-1.4, 5);
    expect(loaded.surfaceModifiers?.wallPattern?.seamFeatherDeg).toBe(6);
    expect(loaded.surfaceModifiers?.wallPattern?.heightmap?.gridBase64).toBe(hm.gridBase64);

    // Legacy JSON without wallPattern deserializes cleanly to 'none'
    const legacy = JSON.parse(serializeProject(createDefaultProjectState()));
    delete legacy.surfaceModifiers.wallPattern;
    const loadedLegacy = deserializeProject(JSON.stringify(legacy));
    expect(loadedLegacy.surfaceModifiers?.wallPattern?.type).toBe('none');
  });
});
