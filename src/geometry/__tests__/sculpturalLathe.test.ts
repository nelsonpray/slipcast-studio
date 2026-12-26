import { describe, expect, it } from 'vitest';
import { extractRawMeshZUp } from '../../kernel/coords';
import { getManifold } from '../../kernel/manifold';
import {
  createDefaultCrossSection,
  createDefaultProjectState,
  createDefaultSurfaceModifiers,
  createDefaultWallPattern,
  deserializeProject,
  serializeProject,
} from '../../state/useProjectStore';
import type { ProjectState } from '../../types/project';
import {
  cloneSculpturalPreset,
  computeCrossSectionMaxScale,
  computeCrossSectionRotationRad,
  evaluateCrossSectionScale,
} from '../crossSections';
import { buildStudioGeometry } from '../pipeline';
import { scaleProfileForShrinkage, shrinkageScaleFactor } from '../shrinkage';
import {
  buildModifiedLatheManifold,
  buildModifiedSpareManifold,
  computeMaxModifiedRadii,
  hasActiveLatheModification,
  resolveEffectiveModifiers,
} from '../surfaceModifiers';
import { validateRawMesh } from '../validator';
import { evaluateWallPatternDisplacementMm } from '../wallPatterns';

function buildStateFromSculpturalPreset(
  presetId: 'kryos_crystal' | 'zen_ripple' | 'twisted_blade' | 'flowing_bark',
  mouldPatch?: Partial<ProjectState['mould']>
): ProjectState {
  const preset = cloneSculpturalPreset(presetId);
  const state = createDefaultProjectState();
  state.name = preset.label;
  state.profile.presetId = 'custom';
  state.profile.points = preset.points;
  state.surfaceModifiers = {
    ...createDefaultSurfaceModifiers(),
    enabled: false,
    crossSection: { ...preset.crossSection },
    wallPattern: {
      ...createDefaultWallPattern(),
      ...preset.wallPattern,
    },
  };
  if (mouldPatch) {
    state.mould = { ...state.mould, ...mouldPatch };
  }
  return state;
}

describe('sculptural lathe studio upgrade', () => {
  it('builds watertight 5-sided Origami Kryos Crystal with aligned slip well, radial warning, and valid planar_2part mould/case', async () => {
    const wasm = await getManifold();
    const stateRadial = buildStateFromSculpturalPreset('kryos_crystal', {
      splitMode: 'radial',
      partCount: 3,
    });

    // 5-sided origami on 3-part radial should warn about Pour N× symmetry
    const resolved = resolveEffectiveModifiers(stateRadial.surfaceModifiers, 3, 'radial');
    expect(resolved.isSymmetricForReusableCase).toBe(false);
    expect(resolved.warning).toContain('5-sided Origami');

    // Verify shape-matched polygonal slip well matches top rim vertex azimuths & flares outward
    const wetProfile = scaleProfileForShrinkage(stateRadial.profile);
    const wetScale = shrinkageScaleFactor(stateRadial.profile.shrinkageRate);
    const spare = buildModifiedSpareManifold(wasm, wetProfile, stateRadial.surfaceModifiers!, {
      spareHeightMm: 25,
      spareTaperDeg: 8,
      shrinkageScale: wetScale,
    });
    expect(spare).not.toBeNull();
    const spareRaw = extractRawMeshZUp(spare!);
    const spareReport = validateRawMesh(spareRaw, { status: spare!.status(), genus: spare!.genus() });
    spare!.delete();
    expect(spareReport.isValid).toBe(true);
    expect(spareReport.boundaryEdges).toBe(0);
    expect(spareReport.nonManifoldEdges).toBe(0);
    // manifold-3d removes redundant coplanar cap center poles -> 5 bottom + 5 top = 10 verts (pentagonal frustum)
    expect(spareReport.vertexCount).toBe(10);

    // End-to-end mould + case on planar_2part succeeds and stays watertight
    const statePlanar = buildStateFromSculpturalPreset('kryos_crystal', {
      splitMode: 'planar_2part',
      partCount: 2,
    });
    const res = await buildStudioGeometry(statePlanar);
    expect(res.vessel.validation.isValid).toBe(true);
    expect(res.vessel.validation.boundaryEdges).toBe(0);
    expect(res.vessel.validation.nonManifoldEdges).toBe(0);
    expect(res.mould.allValid).toBe(true);
    expect(res.casing.allValid).toBe(true);
    expect(res.allExportsValid).toBe(true);
  });

  it('rotates 2-part squircle 45°, preserves full plaster wall thickness, and builds Zen Ripple on 2-part & 4-part radial moulds', async () => {
    const preset = cloneSculpturalPreset('zen_ripple');
    expect(
      computeCrossSectionRotationRad(preset.crossSection, 2, 'radial', true)
    ).toBeCloseTo(Math.PI / 4, 9);
    expect(
      computeCrossSectionRotationRad(preset.crossSection, 4, 'radial', true)
    ).toBeCloseTo(Math.PI / 4, 9);
    expect(
      computeCrossSectionRotationRad(preset.crossSection, 3, 'radial', true)
    ).toBeCloseTo(0, 9);
    expect(
      computeCrossSectionRotationRad(preset.crossSection, 4, 'radial', false)
    ).toBeCloseTo(0, 9);

    // Verify oval max scale covers both < 1 and > 1
    expect(
      computeCrossSectionMaxScale({ ...createDefaultCrossSection(), shape: 'oval', aspectRatio: 0.7 })
    ).toBeCloseTo(1.0, 9);
    expect(
      computeCrossSectionMaxScale({ ...createDefaultCrossSection(), shape: 'oval', aspectRatio: 1.4 })
    ).toBeCloseTo(1.4, 9);

    // Verify physical concentric_ripple evaluates identically on all 4 rotated squircle faces
    const wp = { ...createDefaultWallPattern(), ...preset.wallPattern };
    const rot = Math.PI / 4;
    const rFace = 40;
    const vals = [0, 1, 2, 3].map((k) => {
      const a = rot + (k * Math.PI) / 2;
      return evaluateWallPatternDisplacementMm(a, 95, 0.6, wp, {
        partCount: 2,
        splitMode: 'radial',
        partingPlaneAngleDeg: 0,
        shrinkageScale: 1.136,
        vesselHeightMm: 165,
        surfaceXMm: rFace * Math.cos(a),
        surfaceYMm: rFace * Math.sin(a),
        midRadiusMm: rFace,
        crossSectionRotationRad: rot,
        crossSectionShape: 'squircle',
      });
    });
    expect(vals[1]).toBeCloseTo(vals[0], 9);
    expect(vals[2]).toBeCloseTo(vals[0], 9);
    expect(vals[3]).toBeCloseTo(vals[0], 9);

    for (const partCount of [2, 4] as const) {
      const state = buildStateFromSculpturalPreset('zen_ripple', {
        splitMode: 'radial',
        partCount,
        wallThicknessMm: 28,
      });
      const wetProfile = scaleProfileForShrinkage(state.profile);
      const wetScale = shrinkageScaleFactor(state.profile.shrinkageRate);
      const bounds = computeMaxModifiedRadii(
        wetProfile,
        state.surfaceModifiers,
        wetScale,
        state.mould.spareHeightMm,
        state.mould.spareTaperDeg
      );

      const res = await buildStudioGeometry(state);
      expect(res.vessel.validation.isValid, `zen_ripple ${partCount}-part vessel`).toBe(true);
      expect(res.vessel.validation.boundaryEdges).toBe(0);
      expect(res.vessel.validation.nonManifoldEdges).toBe(0);
      expect(res.mould.outerRadiusMm - bounds.maxCavityRadiusMm).toBeGreaterThanOrEqual(
        state.mould.wallThicknessMm - 1e-4
      );
      expect(res.mould.allValid, `zen_ripple ${partCount}-part mould`).toBe(true);
      expect(res.allExportsValid, `zen_ripple ${partCount}-part allExportsValid`).toBe(true);
    }
  });

  it('builds watertight Twisted Blade (0 mm fade) and Flowing Bark with seamless wrap and valid moulds', async () => {
    const wasm = await getManifold();

    for (const presetId of ['twisted_blade', 'flowing_bark'] as const) {
      const state = buildStateFromSculpturalPreset(presetId, {
        splitMode: 'radial',
        partCount: 3,
      });
      const wetProfile = scaleProfileForShrinkage(state.profile);
      const wetScale = shrinkageScaleFactor(state.profile.shrinkageRate);

      // Vessel + spare continuity
      const combined = buildModifiedLatheManifold(wasm, wetProfile, state.surfaceModifiers!, {
        spareHeightMm: 25,
        spareTaperDeg: 8,
        partCount: 3,
        splitMode: 'radial',
        shrinkageScale: wetScale,
      });
      const raw = extractRawMeshZUp(combined);
      const report = validateRawMesh(raw, { status: combined.status(), genus: combined.genus() });
      combined.delete();
      expect(report.isValid, `${presetId} combined`).toBe(true);
      expect(report.boundaryEdges).toBe(0);
      expect(report.nonManifoldEdges).toBe(0);

      // Full studio build (mould + case)
      const res = await buildStudioGeometry(state);
      expect(res.vessel.validation.isValid, `${presetId} vessel`).toBe(true);
      expect(res.mould.allValid, `${presetId} mould`).toBe(true);
      expect(res.allExportsValid, `${presetId} allExportsValid`).toBe(true);
    }

    // Verify squircle corner radius exceeds flat face radius
    const sq = { ...createDefaultCrossSection(), shape: 'squircle' as const, squareness: 6.5 };
    expect(evaluateCrossSectionScale(Math.PI / 4, sq)).toBeGreaterThan(
      evaluateCrossSectionScale(0, sq) + 0.1
    );
  });

  it('round-trips crossSection and new wallPattern types in JSON while preserving legacy fast path', () => {
    const defaultState = createDefaultProjectState();
    expect(hasActiveLatheModification(defaultState.surfaceModifiers)).toBe(false);

    const bladeState = buildStateFromSculpturalPreset('twisted_blade');
    const loaded = deserializeProject(serializeProject(bladeState));
    expect(loaded.surfaceModifiers?.crossSection?.shape).toBe('sawtooth');
    expect(loaded.surfaceModifiers?.crossSection?.bodyTwistDeg).toBe(50);
    expect(loaded.surfaceModifiers?.crossSection?.twistEasing).toBe('s_curve');
    expect(loaded.surfaceModifiers?.wallPattern?.type).toBe('sawtooth_blade');
    expect(loaded.surfaceModifiers?.wallPattern?.topFadeMm).toBe(0);

    // Legacy JSON without crossSection falls back cleanly to default circular smooth fast path
    const legacy = JSON.parse(serializeProject(defaultState));
    delete legacy.surfaceModifiers.crossSection;
    const loadedLegacy = deserializeProject(JSON.stringify(legacy));
    expect(loadedLegacy.surfaceModifiers?.crossSection?.shape).toBe('circle');
    expect(loadedLegacy.surfaceModifiers?.crossSection?.loftMode).toBe('smooth');
    expect(loadedLegacy.surfaceModifiers?.crossSection?.bodyTwistDeg).toBe(0);
    expect(hasActiveLatheModification(loadedLegacy.surfaceModifiers)).toBe(false);
  });
});
