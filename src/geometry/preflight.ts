import type {
  CaseConfig,
  CrossSectionConfig,
  ImportedMeshConfig,
  MouldConfig,
  PourConfig,
  PourSheet,
  ProfileCurve,
  ProjectState,
  StudioBuildResult,
  SurfaceModifiers,
  WallPatternConfig,
  WorkflowTab,
} from '../types/project';
import type { CavityDraftReport } from './draftMetrics';
import { normalizeProfilePoints, sampleProfileCurve } from './spline';
import { isWallPatternActive } from './wallPatterns';

export type PreflightSeverity = 'ok' | 'caution' | 'blocker';
export type PreflightStatus = 'ready' | 'caution' | 'blocker';

export type PreflightFixAction =
  | { kind: 'update_mould'; label: string; patch: Partial<MouldConfig> }
  | { kind: 'update_case'; label: string; patch: Partial<CaseConfig> }
  | { kind: 'update_pour'; label: string; patch: Partial<PourConfig> }
  | { kind: 'update_profile'; label: string; patch: Partial<ProfileCurve> }
  | { kind: 'update_wall_pattern'; label: string; patch: Partial<WallPatternConfig> }
  | { kind: 'update_cross_section'; label: string; patch: Partial<CrossSectionConfig> }
  | { kind: 'update_imported_mesh'; label: string; patch: Partial<ImportedMeshConfig> }
  | { kind: 'update_surface_modifiers'; label: string; patch: Partial<SurfaceModifiers> }
  | { kind: 'navigate_tab'; label: string; tab: WorkflowTab };

export interface PreflightCheck {
  id: string;
  tab: WorkflowTab;
  severity: 'caution' | 'blocker';
  title: string;
  explanation: string;
  whyItMatters: string;
  fixes?: PreflightFixAction[];
}

export interface StudioPreflightReport {
  status: PreflightStatus;
  tabSeverity: Record<WorkflowTab, PreflightSeverity>;
  blockerCount: number;
  cautionCount: number;
  checks: PreflightCheck[];
}

function hasInwardLowerFootTaper(points: ProfileCurve['points']): boolean {
  const pts = normalizeProfilePoints(points);
  if (pts.length < 2) return false;
  const sampled = sampleProfileCurve(pts, 8);
  const maxY = sampled[sampled.length - 1][1];
  const footR = sampled[0][0];
  // Detect a footed base or steep lower flare where radius expands >= 4 mm in the bottom 25%
  for (let i = 1; i < sampled.length; i++) {
    if (sampled[i][1] <= maxY * 0.28 && sampled[i][0] - footR >= 4.0) {
      return true;
    }
  }
  return false;
}

/**
 * Pure, deterministic whole-app physical preflight evaluator across Shape · Mould · Case · Export.
 * Advises clearly in plain English with one-click fixes; never hard-blocks export.
 */
export function evaluateStudioPreflight(
  project: ProjectState,
  result: StudioBuildResult | null,
  draftReport: CavityDraftReport | null,
  pourSheet: PourSheet | null
): StudioPreflightReport {
  const checks: PreflightCheck[] = [];
  const isImported = project.source?.kind === 'imported_mesh';
  const splitMode = project.mould.splitMode ?? 'radial';
  const partCount = Math.max(1, Math.round(project.mould.partCount));
  const cs = project.surfaceModifiers?.crossSection;
  const wp = project.surfaceModifiers?.wallPattern;
  const wpActive = isWallPatternActive(wp) && cs?.loftMode !== 'origami';

  // =========================================================================
  // 1. SHAPE CHECKS
  // =========================================================================
  if (isImported && result) {
    const size = result.vessel.boundsZUp.size;
    const maxDim = Math.max(size[0], size[1], size[2]);
    if (maxDim > 0 && maxDim < 25) {
      checks.push({
        id: 'shape-imported-tiny',
        tab: 'shape',
        severity: 'caution',
        title: `Imported model looks tiny (${maxDim.toFixed(1)} mm)`,
        explanation: 'This file may have been exported in centimetres or inches instead of millimetres.',
        whyItMatters: 'Plaster keys and cottle walls cannot scale properly around a miniature shell.',
        fixes: [
          {
            kind: 'update_imported_mesh',
            label: 'Scale ×10 (cm → mm)',
            patch: { scalePercent: Math.round((project.importedMesh?.scalePercent ?? 100) * 10) },
          },
        ],
      });
    } else if (maxDim > 300) {
      checks.push({
        id: 'shape-imported-large',
        tab: 'shape',
        severity: 'caution',
        title: `Imported model is very large (${maxDim.toFixed(0)} mm)`,
        explanation: 'Tall or wide vessels require oversized plaster jackets and multi-plate printed cases.',
        whyItMatters: 'A single plaster pour can become heavy (> 5 kg) and hot while curing.',
        fixes: [{ kind: 'navigate_tab', label: 'Review Shape Scale', tab: 'shape' }],
      });
    }

    const diag = result.vessel.importDiagnostics;
    if (!result.vessel.validation.isValid) {
      checks.push({
        id: 'shape-imported-nonmanifold',
        tab: 'shape',
        severity: 'blocker',
        title: 'Imported mesh is not watertight',
        explanation: 'Open holes or self-intersecting edges prevent clean plaster mould booleans.',
        whyItMatters: 'Non-manifold meshes cannot be sliced reliably into closed STL/3MF casting boxes.',
        fixes: [
          {
            kind: 'update_imported_mesh',
            label: 'Try Narrow-Band SDF Fill',
            patch: { hollowFillMode: 'outer_shell_voxel' },
          },
        ],
      });
    } else if (
      diag &&
      (diag.boundaryEdges > 0 || diag.nonManifoldEdges > 0) &&
      project.importedMesh?.hollowFillMode === 'none'
    ) {
      checks.push({
        id: 'shape-imported-open-hollow',
        tab: 'shape',
        severity: 'caution',
        title: 'Open hollow mesh with Hollow Fill disabled',
        explanation: 'This STL has open edges and may trap plaster inside the interior wall.',
        whyItMatters: 'Slipcasting moulds need a solid positive volume representing the outer clay surface.',
        fixes: [
          {
            kind: 'update_imported_mesh',
            label: 'Enable Rim Cap Fill',
            patch: { hollowFillMode: 'rim_cap' },
          },
        ],
      });
    }
  } else if (!isImported && result) {
    const fired = result.vessel.firedBounds;
    const footDia = fired.footRadiusMm * 2;
    const rimDia = fired.rimRadiusMm * 2;
    const maxDia = Math.max(1, fired.maxDiameterMm);

    if (footDia < 30 || footDia / maxDia < 0.38) {
      checks.push({
        id: 'shape-narrow-foot',
        tab: 'shape',
        severity: 'caution',
        title: `Narrow foot ring (Ø${footDia.toFixed(0)} mm)`,
        explanation: `Foot diameter is ${(footDia / maxDia * 100).toFixed(0)}% of max belly width.`,
        whyItMatters: 'Tall vessels with narrow bases are tip-prone when drying leather-hard or unloading from the kiln.',
        fixes: [{ kind: 'navigate_tab', label: 'Adjust Foot in Shape', tab: 'shape' }],
      });
    }

    if (rimDia < 24 || rimDia / maxDia < 0.30) {
      checks.push({
        id: 'shape-narrow-rim',
        tab: 'shape',
        severity: 'caution',
        title: `Narrow pouring opening (Ø${rimDia.toFixed(0)} mm)`,
        explanation: `Rim opening is ${(rimDia / maxDia * 100).toFixed(0)}% of max belly width.`,
        whyItMatters: 'Tight necks trap air pockets during pouring and slow down slip drainage, causing uneven walls.',
        fixes: [{ kind: 'navigate_tab', label: 'Widen Rim in Shape', tab: 'shape' }],
      });
    }
  }

  // Clay shrinkage sanity
  const shrinkEnabled = isImported
    ? Boolean(project.importedMesh?.applyShrinkage)
    : project.profile.applyShrinkage;
  const shrinkRate = isImported
    ? (project.importedMesh?.shrinkageRate ?? 0.12)
    : project.profile.shrinkageRate;
  if (shrinkEnabled && (shrinkRate < 0.04 || shrinkRate > 0.18)) {
    const pct = (shrinkRate * 100).toFixed(1);
    checks.push({
      id: 'shape-extreme-shrinkage',
      tab: 'shape',
      severity: 'caution',
      title: `Unusual clay shrinkage (${pct}%)`,
      explanation:
        shrinkRate < 0.04
          ? 'Most slipcasting bodies shrink 10–14% from wet mould to glaze firing.'
          : 'Shrinkage above 18% significantly enlarges the wet plaster cavity.',
      whyItMatters: 'Incorrect compensation causes finished fired pieces to miss target height and rim diameter.',
      fixes: [
        isImported
          ? { kind: 'update_imported_mesh', label: 'Reset to 12%', patch: { shrinkageRate: 0.12 } }
          : { kind: 'update_profile', label: 'Reset to 12%', patch: { shrinkageRate: 0.12 } },
      ],
    });
  }

  // High body twist / very deep negative carve
  if (!isImported && cs && Math.abs(cs.bodyTwistDeg) > 60) {
    checks.push({
      id: 'shape-high-twist',
      tab: 'shape',
      severity: 'caution',
      title: `Strong body twist (${cs.bodyTwistDeg}°)`,
      explanation: 'Twisting the whole vessel beyond ±60° can create helical release drag against radial mould walls.',
      whyItMatters: 'Check the Draft Shader on Tab 2 (Mould) to confirm plaster pulls away cleanly without tearing clay.',
      fixes: [
        {
          kind: 'update_cross_section',
          label: 'Ease Twist to 45°',
          patch: { bodyTwistDeg: cs.bodyTwistDeg > 0 ? 45 : -45 },
        },
        { kind: 'navigate_tab', label: 'Inspect Draft Shader', tab: 'mould' },
      ],
    });
  }

  if (!isImported && wpActive && wp && wp.depthMm < -3.5) {
    checks.push({
      id: 'shape-deep-carve',
      tab: 'shape',
      severity: 'caution',
      title: `Deep inward carve (${wp.depthMm.toFixed(1)} mm)`,
      explanation: 'Deep negative carvings create prominent plaster ridges that protrude into the slipcast cavity.',
      whyItMatters: 'Thin ridges in damp plaster chip easily during demoulding and can crack delicate greenware.',
      fixes: [
        { kind: 'update_wall_pattern', label: 'Soften to -2.5 mm', patch: { depthMm: -2.5 } },
      ],
    });
  }

  // =========================================================================
  // 2. MOULD CHECKS
  // =========================================================================
  if (draftReport) {
    if (draftReport.undercutAreaMm2 >= 25 || draftReport.undercutPct >= 1.0) {
      const fixes: PreflightFixAction[] = [];
      const isSquircle = cs?.shape === 'squircle';
      const isOval = cs?.shape === 'oval';

      // Symmetry-aware topology fixes
      if (splitMode === 'radial') {
        if (isSquircle) {
          if (partCount < 4) {
            fixes.push({
              kind: 'update_mould',
              label: 'Increase to 4-Part',
              patch: { partCount: 4 },
            });
          }
        } else if (!isOval && partCount < 4) {
          fixes.push({
            kind: 'update_mould',
            label: `Increase to ${partCount + 1}-Part`,
            patch: { partCount: partCount + 1 },
          });
        }
      }

      // Practical geometry-based fixes (ensures 4-Part and Planar 2-Part never lack actions)
      if (!isImported && cs && Math.abs(cs.bodyTwistDeg) > 45) {
        fixes.push({
          kind: 'update_cross_section',
          label: 'Ease Twist to 45°',
          patch: { bodyTwistDeg: cs.bodyTwistDeg > 0 ? 45 : -45 },
        });
      }
      if (!isImported && wpActive && wp && wp.seamFeatherDeg < 10) {
        fixes.push({
          kind: 'update_wall_pattern',
          label: 'Add 10° Seam Feather',
          patch: { seamFeatherDeg: 10 },
        });
      }
      if (!isImported && wpActive && wp && Math.abs(wp.depthMm) > 1.2) {
        const reducedDepth = Math.round(wp.depthMm * 6) / 10;
        fixes.push({
          kind: 'update_wall_pattern',
          label: `Reduce Pattern Depth (${reducedDepth.toFixed(1)} mm)`,
          patch: { depthMm: reducedDepth },
        });
      }
      if (
        !isImported &&
        cs &&
        (cs.shape === 'sawtooth' || cs.shape === 'cusped_lobes') &&
        cs.lobeDepth > 0.1
      ) {
        fixes.push({
          kind: 'update_cross_section',
          label: 'Soften Blade / Lobe Depth',
          patch: {
            lobeDepth: 0.08,
            bladeSkew: Math.max(-0.3, Math.min(0.3, cs.bladeSkew)),
          },
        });
      }
      if (!isImported && cs && cs.loftMode === 'origami' && Math.abs(cs.ringStaggerDeg) > 0) {
        fixes.push({
          kind: 'update_cross_section',
          label: 'Reduce Ring Stagger',
          patch: { ringStaggerDeg: Math.round(cs.ringStaggerDeg * 0.5) },
        });
      }

      // Never suggest Planar 2-Part on a squircle (creates vertical walls & worsens draft)
      if (splitMode === 'radial' && !isSquircle) {
        fixes.push({
          kind: 'update_mould',
          label: 'Switch to Planar 2-Part',
          patch: { splitMode: 'planar_2part', partCount: 2 },
        });
      }

      // Fallback for Planar 2-Part (e.g. imported STL) when no lathe geometry fix applied
      if (splitMode === 'planar_2part' && fixes.length === 0) {
        const nextAngle = (((project.mould.partingPlaneAngleDeg ?? 0) + 45 + 180) % 360) - 180;
        fixes.push({
          kind: 'update_mould',
          label: 'Rotate Parting Plane +45°',
          patch: { partingPlaneAngleDeg: nextAngle },
        });
      }

      checks.push({
        id: 'mould-undercut-lock',
        tab: 'mould',
        severity: 'blocker',
        title: `Cavity undercut lock (${draftReport.undercutAreaMm2.toFixed(0)} mm² · ${draftReport.undercutPct.toFixed(1)}%)`,
        explanation: `Worst angle reaches ${draftReport.worstUndercutDeg.toFixed(1)}° past perpendicular to the mould pull direction.`,
        whyItMatters: 'Red surfaces hook behind solid plaster and mechanically lock the cast clay or snap edges on demould.',
        fixes,
      });
    } else if (draftReport.undercutAreaMm2 > 0.5) {
      checks.push({
        id: 'mould-undercut-sliver',
        tab: 'mould',
        severity: 'caution',
        title: `Minor undercut sliver (${draftReport.undercutAreaMm2.toFixed(1)} mm²)`,
        explanation: 'A tiny red patch exists near a curved transition or seam edge.',
        whyItMatters: 'Tiny slivers can usually be softened with wet clay/plasticine or light sanding on the positive before pouring.',
        fixes: [{ kind: 'navigate_tab', label: 'Inspect on Mould', tab: 'mould' }],
      });
    }

    if (draftReport.tightPct >= 20) {
      checks.push({
        id: 'mould-high-tight-draft',
        tab: 'mould',
        severity: 'caution',
        title: `High tight-draft area (${draftReport.tightPct.toFixed(0)}%)`,
        explanation: `Nearly vertical cavity walls fall between 0° and ${draftReport.tightDraftDeg.toFixed(1)}°.`,
        whyItMatters: 'Raw FDM layer lines create friction along tight walls — sand/prime printed positives or brush extra mould soap.',
        fixes: [{ kind: 'navigate_tab', label: 'Review Draft Threshold', tab: 'mould' }],
      });
    }
  }

  // Radial Pour N× symmetry mismatch
  if (
    result &&
    !isImported &&
    splitMode === 'radial' &&
    partCount >= 2 &&
    !result.vessel.isSymmetricForReusableCase
  ) {
    const fixes: PreflightFixAction[] = [];
    const isSquircle = cs?.shape === 'squircle';
    if (isSquircle) {
      fixes.push({
        kind: 'update_mould',
        label: 'Switch to 4-Part Radial',
        patch: { splitMode: 'radial', partCount: 4 },
      });
      if (partCount !== 2) {
        fixes.push({
          kind: 'update_mould',
          label: 'Switch to 2-Part Radial',
          patch: { splitMode: 'radial', partCount: 2 },
        });
      }
    }
    if (wpActive && wp && !wp.alignToMouldParts) {
      fixes.push({
        kind: 'update_wall_pattern',
        label: 'Align to Mould Parts',
        patch: { alignToMouldParts: true },
      });
    }
    if (project.surfaceModifiers?.enabled && !project.surfaceModifiers.symmetryLock) {
      fixes.push({
        kind: 'update_surface_modifiers',
        label: 'Enable Symmetry Lock',
        patch: { symmetryLock: true },
      });
    }
    if (!isSquircle) {
      fixes.push({
        kind: 'update_mould',
        label: 'Switch to Planar 2-Part',
        patch: { splitMode: 'planar_2part', partCount: 2 },
      });
    }

    checks.push({
      id: 'mould-symmetry-mismatch',
      tab: 'mould',
      severity: 'blocker',
      title: 'Radial Pour N× symmetry mismatch',
      explanation:
        result.vessel.modifierWarning ??
        'The current cross-section or wall pattern does not divide evenly across radial mould parts.',
      whyItMatters: 'One reusable side-piece case (Pour N×) can only cast matching seams when every wedge is mathematically identical.',
      fixes,
    });
  }

  // Plaster jacket wall & base thicknesses
  if (project.mould.wallThicknessMm < 20) {
    checks.push({
      id: 'mould-thin-wall',
      tab: 'mould',
      severity: 'caution',
      title: `Thin plaster wall (${project.mould.wallThicknessMm} mm)`,
      explanation: 'Plaster jackets thinner than 20 mm saturate quickly with water and lose mechanical strength.',
      whyItMatters: 'Weak plaster walls can crack during strapping, drying, or repeated slipcasting pours.',
      fixes: [{ kind: 'update_mould', label: 'Set Wall to 28 mm', patch: { wallThicknessMm: 28 } }],
    });
  } else if (project.mould.wallThicknessMm > 45) {
    checks.push({
      id: 'mould-thick-wall',
      tab: 'mould',
      severity: 'caution',
      title: `Very thick plaster wall (${project.mould.wallThicknessMm} mm)`,
      explanation: 'Jackets thicker than 45 mm add substantial weight and dry much more slowly.',
      whyItMatters: 'Excess curing heat and heavy plaster pieces make everyday handling difficult.',
      fixes: [{ kind: 'update_mould', label: 'Set Wall to 28 mm', patch: { wallThicknessMm: 28 } }],
    });
  }

  if (project.mould.baseThicknessMm < 18) {
    checks.push({
      id: 'mould-thin-base',
      tab: 'mould',
      severity: 'caution',
      title: `Thin plaster base (${project.mould.baseThicknessMm} mm)`,
      explanation: 'A base thinner than 18 mm absorbs slip unevenly and risks hairline cracks.',
      whyItMatters: 'The base bears the full weight of wet slip and mould walls during pouring.',
      fixes: [{ kind: 'update_mould', label: 'Set Base to 24 mm', patch: { baseThicknessMm: 24 } }],
    });
  }

  // Footed base taper without separate base
  if (
    !isImported &&
    splitMode === 'radial' &&
    partCount >= 2 &&
    !project.mould.includeBase &&
    hasInwardLowerFootTaper(project.profile.points)
  ) {
    checks.push({
      id: 'mould-missing-base',
      tab: 'mould',
      severity: 'caution',
      title: 'Lower foot flare without separate base piece',
      explanation: 'The vessel widens noticeably near the bottom ring, where a 2-piece floor joint can bind.',
      whyItMatters: 'A separate bottom base pulls straight down cleanly and avoids tearing the foot ring seam.',
      fixes: [{ kind: 'update_mould', label: 'Enable Separate Base', patch: { includeBase: true } }],
    });
  }

  // Spare height & taper
  if (project.mould.spareHeightMm < 15 || project.mould.spareTaperDeg < 4) {
    checks.push({
      id: 'mould-weak-spare',
      tab: 'mould',
      severity: 'caution',
      title: `Undersized slip well (${project.mould.spareHeightMm} mm / ${project.mould.spareTaperDeg}°)`,
      explanation: 'Recommended slip-well collar is at least 18 mm tall with a 5–12° outward taper.',
      whyItMatters: 'Shallow or vertical spares shrink below the rim as plaster absorbs water, ruining the lip.',
      fixes: [
        {
          kind: 'update_mould',
          label: 'Set Safe Spare (25 mm / 8°)',
          patch: { spareHeightMm: 25, spareTaperDeg: 8 },
        },
      ],
    });
  }

  // =========================================================================
  // 3. CASE CHECKS
  // =========================================================================
  if (result && !result.casing.allFitBed) {
    checks.push({
      id: 'case-bed-overflow',
      tab: 'case',
      severity: 'blocker',
      title: 'Case piece exceeds printer bed',
      explanation: `One or more casting box parts exceed the usable ${project.caseConfig.bedPresetMm}×${project.caseConfig.bedDepthMm ?? project.caseConfig.bedPresetMm} mm plate.`,
      whyItMatters: 'Oversized parts cannot slice or print cleanly on your selected FDM bed.',
      fixes: project.caseConfig.autoDovetailSplit
        ? [{ kind: 'navigate_tab', label: 'Review Bed Size', tab: 'case' }]
        : [
            {
              kind: 'update_case',
              label: 'Enable Auto Dovetail Split',
              patch: { autoDovetailSplit: true },
            },
          ],
    });
  }

  if (project.caseConfig.caseWallMm < 1.8) {
    checks.push({
      id: 'case-thin-wall',
      tab: 'case',
      severity: 'caution',
      title: `Thin cottle wall (${project.caseConfig.caseWallMm.toFixed(1)} mm)`,
      explanation: 'FDM casting walls thinner than 1.8 mm can flex under wet plaster hydrostatic pressure.',
      whyItMatters: 'Bowed cottle shells cause uneven plaster seams that leak slurry onto your workbench.',
      fixes: [{ kind: 'update_case', label: 'Set Wall to 2.4 mm', patch: { caseWallMm: 2.4 } }],
    });
  }

  const clipClear = project.caseConfig.clipClearanceMm ?? 0.15;
  if (clipClear < 0.10 || clipClear > 0.35) {
    checks.push({
      id: 'case-clip-clearance',
      tab: 'case',
      severity: 'caution',
      title:
        clipClear < 0.10
          ? `Very tight C-clip clearance (${clipClear.toFixed(2)} mm)`
          : `Loose C-clip clearance (${clipClear.toFixed(2)} mm)`,
      explanation:
        clipClear < 0.10
          ? 'Clearance below 0.10 mm can crack printed clips or bind on the retention bead.'
          : 'Clearance above 0.35 mm reduces clamping force across cottle flange seams.',
      whyItMatters:
        clipClear < 0.10
          ? 'Snapped clips fail mid-pour and let wet plaster escape.'
          : 'Loose clips let wet plaster seep out along vertical box joints.',
      fixes: [
        {
          kind: 'update_case',
          label: 'Reset to 0.15 mm (Dot 1)',
          patch: { clipClearanceMm: 0.15 },
        },
      ],
    });
  }

  if (project.caseConfig.railClearanceMm > 0.45) {
    checks.push({
      id: 'case-wide-rail-gap',
      tab: 'case',
      severity: 'caution',
      title: `Wide slide-rail gap (${project.caseConfig.railClearanceMm.toFixed(2)} mm)`,
      explanation: 'Slide-rail gaps wider than 0.45 mm leave open seams against thin liquid plaster.',
      whyItMatters: 'Plaster leaks create fragile flashing ridges that must be fettled or re-sealed with clay.',
      fixes: [
        {
          kind: 'update_case',
          label: 'Set Rail Gap to 0.30 mm',
          patch: { railClearanceMm: 0.30 },
        },
      ],
    });
  }

  // =========================================================================
  // 4. EXPORT & POUR CHECKS
  // =========================================================================
  const waterPer100 =
    project.pour.plasterParts > 0
      ? (project.pour.waterParts / project.pour.plasterParts) * 100
      : 70;
  if (waterPer100 < 60 || waterPer100 > 82) {
    checks.push({
      id: 'export-plaster-ratio',
      tab: 'export',
      severity: 'caution',
      title:
        waterPer100 < 60
          ? `Dense plaster mix (100:${waterPer100.toFixed(0)})`
          : `Watery plaster mix (100:${waterPer100.toFixed(0)})`,
      explanation:
        waterPer100 < 60
          ? 'Less than 60 parts water per 100 plaster sets too fast and creates dense, slow-absorbing moulds.'
          : 'More than 82 parts water produces soft, chalky plaster that erodes quickly.',
      whyItMatters: 'Pottery Plaster #1 performs best near 100:70 for balanced absorption and strength.',
      fixes: [
        {
          kind: 'update_pour',
          label: 'Reset to 100:70 Ratio',
          patch: { plasterParts: 100, waterParts: 70 },
        },
      ],
    });
  }

  // Reusable side-piece and base cases are poured one piece at a time, so check the heaviest single pour
  const heaviestSinglePourG = pourSheet
    ? Math.max(0, ...pourSheet.rows.map((r) => r.totalSlurryGrams))
    : 0;
  if (heaviestSinglePourG > 4000) {
    checks.push({
      id: 'export-exothermic-pour',
      tab: 'export',
      severity: 'caution',
      title: `Heavy exothermic pour (${(heaviestSinglePourG / 1000).toFixed(1)} kg single piece)`,
      explanation: 'Single plaster pours above 4.0 kg generate noticeable curing heat as gypsum sets.',
      whyItMatters: 'Peak exotherm can soften PLA+ cottle walls — use cool mixing water (~18–20°C) or pour in stages.',
      fixes: [{ kind: 'navigate_tab', label: 'Review Pour Sheet', tab: 'export' }],
    });
  }

  // Aggregate severities
  const tabSeverity: Record<WorkflowTab, PreflightSeverity> = {
    shape: 'ok',
    mould: 'ok',
    case: 'ok',
    export: 'ok',
  };
  let blockerCount = 0;
  let cautionCount = 0;

  for (const c of checks) {
    if (c.severity === 'blocker') {
      blockerCount++;
      tabSeverity[c.tab] = 'blocker';
    } else {
      cautionCount++;
      if (tabSeverity[c.tab] === 'ok') {
        tabSeverity[c.tab] = 'caution';
      }
    }
  }

  const status: PreflightStatus =
    blockerCount > 0 ? 'blocker' : cautionCount > 0 ? 'caution' : 'ready';

  return {
    status,
    tabSeverity,
    blockerCount,
    cautionCount,
    checks,
  };
}
