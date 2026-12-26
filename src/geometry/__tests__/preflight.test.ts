import { describe, expect, it } from 'vitest';
import {
  applyClassicPresetToState,
  applySculpturalPresetToState,
  createDefaultCrossSection,
  createDefaultProjectState,
  createDefaultSurfaceModifiers,
  createDefaultWallPattern,
  deserializeProject,
  serializeProject,
} from '../../state/useProjectStore';
import { cloneSculpturalPreset, SCULPTURAL_PRESETS } from '../crossSections';
import { computeCavityDraftReport, describePullDirection } from '../draftMetrics';
import { buildStudioGeometry } from '../pipeline';
import { evaluateStudioPreflight } from '../preflight';
import { PROFILE_PRESETS } from '../spline';

describe('whole-app guardrails, cavity-only draft metrics & preflight engine', () => {
  it('defaults showDraftHeatmap to true for new projects and legacy saves, preserving explicit false', () => {
    const fresh = createDefaultProjectState();
    expect(fresh.viewport.showDraftHeatmap).toBe(true);

    // Legacy JSON missing showDraftHeatmap defaults to true
    const legacy = JSON.parse(serializeProject(fresh));
    delete legacy.viewport.showDraftHeatmap;
    expect(deserializeProject(JSON.stringify(legacy)).viewport.showDraftHeatmap).toBe(true);

    // Explicit false toggle is preserved
    fresh.viewport.showDraftHeatmap = false;
    expect(deserializeProject(serializeProject(fresh)).viewport.showDraftHeatmap).toBe(false);
  });

  it('evaluates ALL 8 built-in presets (4 classic + 4 sculptural) as All Clear out of the box', async () => {
    const base = createDefaultProjectState();
    const cases = [
      ...PROFILE_PRESETS.map((p) => ({
        name: `Classic: ${p.label}`,
        state: applyClassicPresetToState(base, p.id, p.label),
      })),
      ...SCULPTURAL_PRESETS.map((sp) => ({
        name: `Sculptural: ${sp.label}`,
        state: applySculpturalPresetToState(base, sp.id),
      })),
    ];

    expect(cases).toHaveLength(8);

    const diagnostics: string[] = [];
    for (const { name, state } of cases) {
      const res = await buildStudioGeometry(state);
      const draft = computeCavityDraftReport(res.mould, state.mould.tightDraftDeg);
      const preflight = evaluateStudioPreflight(state, res, draft, res.pourSheet);
      const maxPourKg = Math.max(0, ...res.pourSheet.rows.map((r) => r.totalSlurryGrams)) / 1000;

      diagnostics.push(
        `${name} | split=${state.mould.splitMode}/${state.mould.partCount} | clear=${draft.clearPct.toFixed(1)}% tight=${draft.tightPct.toFixed(1)}% lock=${draft.undercutAreaMm2.toFixed(1)}mm² | maxPour=${maxPourKg.toFixed(2)}kg | status=${preflight.status}`
      );

      expect(draft.totalCavityAreaMm2, name).toBeGreaterThan(1000);
      expect(draft.undercutAreaMm2, `${name} undercut mm²`).toBeLessThanOrEqual(0.5);
      expect(draft.tightPct, `${name} tight%`).toBeLessThan(20);
      expect(preflight.status, `${name}: ${JSON.stringify(preflight.checks)}`).toBe('ready');
      expect(preflight.blockerCount, name).toBe(0);
      expect(preflight.cautionCount, name).toBe(0);
    }

    // Plain-English pull helper sanity
    expect(describePullDirection('base', [0, 0, -1])).toBe('Pulls Straight Down');
    expect(describePullDirection('drop', [0, 0, 1])).toBe('Pulls Straight Up');
    expect(describePullDirection('wall', [1, 0, 0])).toBe('Pulls Outward (Right)');
    expect(describePullDirection('wall', [0, -1, 0])).toBe('Pulls Outward (Front)');
    expect(diagnostics).toHaveLength(8);
  });

  it('offers symmetry- and geometry-aware 1-click fixes without suggesting 3-Part or Planar 2-Part on squircles', async () => {
    // 1. 2-part squircle with forced undercut -> MUST offer Increase to 4-Part, NEVER 3-Part or Planar 2-Part
    const zr = cloneSculpturalPreset('zen_ripple');
    const sqState = createDefaultProjectState();
    sqState.profile.presetId = 'custom';
    sqState.profile.points = zr.points;
    sqState.mould = { ...sqState.mould, splitMode: 'radial', partCount: 2, includeBase: true };
    sqState.surfaceModifiers = {
      ...createDefaultSurfaceModifiers(),
      crossSection: { ...zr.crossSection },
      wallPattern: { ...createDefaultWallPattern(), ...zr.wallPattern, depthMm: 4.5 },
    };

    const sqRes = await buildStudioGeometry(sqState);
    const sqDraft = computeCavityDraftReport(sqRes.mould, sqState.mould.tightDraftDeg);
    const sqPreflight = evaluateStudioPreflight(sqState, sqRes, sqDraft, sqRes.pourSheet);
    const sqLock = sqPreflight.checks.find((c) => c.id === 'mould-undercut-lock');

    expect(sqLock).toBeDefined();
    const sqFixLabels = (sqLock?.fixes ?? []).map((f) => f.label);
    expect(sqFixLabels.some((l) => l.includes('4-Part'))).toBe(true);
    expect(sqFixLabels.some((l) => l.includes('3-Part'))).toBe(false);
    expect(sqFixLabels.some((l) => l.includes('Planar 2-Part'))).toBe(false);

    // 2. 4-part deeply twisted sawtooth blade -> still offers practical geometry-based 1-click fixes (never 0)
    const tb = cloneSculpturalPreset('twisted_blade');
    const tbState = createDefaultProjectState();
    tbState.profile.presetId = 'custom';
    tbState.profile.points = tb.points;
    tbState.mould = { ...tbState.mould, splitMode: 'radial', partCount: 4, includeBase: true };
    tbState.surfaceModifiers = {
      ...createDefaultSurfaceModifiers(),
      crossSection: { ...tb.crossSection, bodyTwistDeg: 180, lobeDepth: 0.16, bladeSkew: 0.65 },
      wallPattern: { ...createDefaultWallPattern(), ...tb.wallPattern, depthMm: 4.5 },
    };

    const tbRes = await buildStudioGeometry(tbState);
    const tbDraft = computeCavityDraftReport(tbRes.mould, tbState.mould.tightDraftDeg);
    const tbPreflight = evaluateStudioPreflight(tbState, tbRes, tbDraft, tbRes.pourSheet);
    const tbLock = tbPreflight.checks.find((c) => c.id === 'mould-undercut-lock');

    expect(tbDraft.undercutAreaMm2).toBeGreaterThan(25);
    expect(tbLock).toBeDefined();
    expect(tbLock?.severity).toBe('blocker');
    expect((tbLock?.fixes ?? []).length).toBeGreaterThan(0);
    expect(tbLock?.fixes?.some((f) => f.label.includes('Ease Twist'))).toBe(true);
    expect(tbLock?.fixes?.some((f) => f.label.includes('Reduce Pattern Depth'))).toBe(true);
    expect(tbLock?.fixes?.some((f) => f.label.includes('Seam Feather'))).toBe(true);
  });

  it('triggers appropriate checks and 1-click fixes across all 4 tabs', async () => {
    const state = createDefaultProjectState();
    state.profile.points = [
      { id: 'p0', r: 10, y: 0 },
      { id: 'p1', r: 46, y: 55 },
      { id: 'p2', r: 9, y: 120 },
    ];
    state.profile.shrinkageRate = 0.21;
    state.surfaceModifiers = {
      ...createDefaultSurfaceModifiers(),
      crossSection: { ...createDefaultCrossSection(), bodyTwistDeg: 95 },
      wallPattern: {
        ...createDefaultWallPattern(),
        type: 'flutes',
        depthMm: -4.2,
        alignToMouldParts: false,
        radialRepeats: 11,
      },
    };
    state.mould = {
      ...state.mould,
      wallThicknessMm: 16,
      baseThicknessMm: 15,
      spareHeightMm: 10,
      spareTaperDeg: 2,
      includeBase: false,
    };
    state.caseConfig = {
      ...state.caseConfig,
      caseWallMm: 1.6,
      clipClearanceMm: 0.4,
      railClearanceMm: 0.55,
      bedPresetMm: 180,
      bedDepthMm: 180,
      autoDovetailSplit: false,
    };
    state.pour = { ...state.pour, plasterParts: 100, waterParts: 52 };

    const res = await buildStudioGeometry(state);
    const draft = computeCavityDraftReport(res.mould, state.mould.tightDraftDeg);
    const heavyPourSheet = {
      ...res.pourSheet,
      rows: res.pourSheet.rows.map((r, i) => (i === 0 ? { ...r, totalSlurryGrams: 4650 } : r)),
    };

    const preflight = evaluateStudioPreflight(state, res, draft, heavyPourSheet);
    const ids = new Set(preflight.checks.map((c) => c.id));

    expect(preflight.status).toBe('blocker');
    expect(preflight.tabSeverity.shape).not.toBe('ok');
    expect(preflight.tabSeverity.mould).toBe('blocker');
    expect(preflight.tabSeverity.case).not.toBe('ok');
    expect(preflight.tabSeverity.export).not.toBe('ok');

    expect(ids.has('shape-narrow-foot')).toBe(true);
    expect(ids.has('shape-narrow-rim')).toBe(true);
    expect(ids.has('shape-extreme-shrinkage')).toBe(true);
    expect(ids.has('shape-high-twist')).toBe(true);
    expect(ids.has('shape-deep-carve')).toBe(true);
    expect(ids.has('mould-thin-wall')).toBe(true);
    expect(ids.has('mould-thin-base')).toBe(true);
    expect(ids.has('mould-weak-spare')).toBe(true);
    expect(ids.has('mould-symmetry-mismatch')).toBe(true);
    expect(ids.has('mould-missing-base')).toBe(true);
    expect(ids.has('case-thin-wall')).toBe(true);
    expect(ids.has('case-clip-clearance')).toBe(true);
    expect(ids.has('case-wide-rail-gap')).toBe(true);
    expect(ids.has('export-plaster-ratio')).toBe(true);
    expect(ids.has('export-exothermic-pour')).toBe(true);
  });
});
