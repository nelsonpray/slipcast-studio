import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cloneSculpturalPreset,
  createDefaultCrossSectionConfig,
  type SculpturalPresetId,
} from '../geometry/crossSections';
import { cleanupImportedMesh } from '../geometry/meshImport';
import { buildStudioGeometry } from '../geometry/pipeline';
import type { PreflightFixAction } from '../geometry/preflight';
import {
  checkSidecarHealth,
  isSupersededAbortError,
  repairMeshViaSidecar,
} from '../geometry/repairClient';
import { clonePresetPoints } from '../geometry/spline';
import { getManifold } from '../kernel/manifold';
import type {
  CaseConfig,
  CrossSectionConfig,
  GeometrySource,
  ImportedMeshAsset,
  ImportedMeshConfig,
  MouldConfig,
  PourConfig,
  ProfileCurve,
  ProfilePoint,
  ProfilePresetId,
  ProjectState,
  SidecarStatus,
  SplitMode,
  StudioBuildResult,
  SurfaceModifiers,
  ViewportConfig,
  WallPatternConfig,
  WorkflowTab,
} from '../types/project';

export type WasmStatus = 'loading' | 'ready' | 'error';

export interface PendingDestructiveChange {
  title: string;
  description: string;
  apply: (prev: ProjectState) => ProjectState;
}

export function createDefaultWallPattern(): WallPatternConfig {
  return {
    type: 'none',
    depthMm: 1.5,
    radialRepeats: 12,
    verticalRepeats: 8,
    twistDeg: 0,
    phaseDeg: 0,
    sharpness: 1.0,
    topFadeMm: 12,
    bottomFadeMm: 10,
    alignToMouldParts: true,
    seamFeatherDeg: 0,
    heightmap: null,
  };
}

export function createDefaultCrossSection(): CrossSectionConfig {
  return createDefaultCrossSectionConfig();
}

export function createDefaultSurfaceModifiers(): SurfaceModifiers {
  return {
    enabled: false,
    symmetryLock: true,
    facetCount: 0,
    fluteCount: 12,
    fluteDepthMm: 2.2,
    fluteStyle: 'sine',
    twistDeg: 0,
    bottomFadeRatio: 0.12,
    topFadeRatio: 0.12,
    wallPattern: createDefaultWallPattern(),
    crossSection: createDefaultCrossSection(),
  };
}

export function createDefaultImportedMeshConfig(): ImportedMeshConfig {
  return {
    filename: null,
    format: null,
    scalePercent: 100,
    rotationDeg: [0, 0, 0],
    autoCenterAndGround: true,
    applyShrinkage: true,
    shrinkageRate: 0.12,
    hollowFillMode: 'rim_cap',
    voxelResolutionMm: 1.2,
    weldToleranceMm: 0.005,
    keepLargestComponent: true,
    autoSidecarRepair: true,
    sidecarTargetFaces: 120000,
  };
}

export function createDefaultProjectState(): ProjectState {
  return {
    schemaVersion: 1,
    name: 'Bellied Vase',
    activeTab: 'shape',
    source: { kind: 'lathe' },
    profile: {
      presetId: 'vase',
      points: clonePresetPoints('vase'),
      radialSegments: 48,
      shrinkageRate: 0.12,
      applyShrinkage: true,
    },
    surfaceModifiers: createDefaultSurfaceModifiers(),
    importedMesh: createDefaultImportedMeshConfig(),
    mould: {
      splitMode: 'radial',
      partingPlaneAngleDeg: 0,
      partingPlaneOffsetMm: 0,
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
      caseWallMm: 2.4, // 6 × 0.4 mm nozzle
      nozzleMm: 0.4,
      outerDraftDeg: 2,
      ribCount: 4,
      railClearanceMm: 0.3,
      dovetailClearanceMm: 0.25,
      clipClearanceMm: 0.15,
      bedPresetMm: 256,
      bedDepthMm: 256,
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
      showDraftHeatmap: true,
      showWireframe: false,
      showFiredGhost: false,
      showSpareCollar: true,
      explodeMm: 18,
      caseExplodeMm: 0,
      exportPreviewGroup: 'case',
      caseViewMode: 'assembly',
    },
  };
}

export function serializeProject(state: ProjectState): string {
  return JSON.stringify(state, null, 2);
}

export function deserializeProject(jsonText: string): ProjectState {
  const parsed = JSON.parse(jsonText) as Partial<ProjectState>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Project file must be a JSON object.');
  }
  if (parsed.schemaVersion !== 1) {
    throw new Error(`Unsupported schemaVersion: ${String(parsed.schemaVersion)}. Expected 1.`);
  }
  const base = createDefaultProjectState();
  if (!parsed.profile || !Array.isArray(parsed.profile.points) || parsed.profile.points.length < 2) {
    throw new Error('Invalid project file: profile.points must have at least 2 points.');
  }

  return {
    schemaVersion: 1,
    name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : base.name,
    activeTab:
      parsed.activeTab === 'shape' ||
      parsed.activeTab === 'mould' ||
      parsed.activeTab === 'case' ||
      parsed.activeTab === 'export'
        ? parsed.activeTab
        : base.activeTab,
    source: parsed.source ?? base.source,
    profile: { ...base.profile, ...parsed.profile },
    surfaceModifiers: {
      ...base.surfaceModifiers!,
      ...(parsed.surfaceModifiers ?? {}),
      wallPattern: {
        ...createDefaultWallPattern(),
        ...(parsed.surfaceModifiers?.wallPattern ?? {}),
        heightmap: parsed.surfaceModifiers?.wallPattern?.heightmap ?? null,
      },
      crossSection: {
        ...createDefaultCrossSection(),
        ...(parsed.surfaceModifiers?.crossSection ?? {}),
      },
    },
    importedMesh: { ...base.importedMesh!, ...(parsed.importedMesh ?? {}) },
    mould: { ...base.mould, ...parsed.mould },
    caseConfig: { ...base.caseConfig, ...parsed.caseConfig },
    pour: { ...base.pour, ...parsed.pour },
    viewport: {
      ...base.viewport,
      ...parsed.viewport,
      showDraftHeatmap: parsed.viewport?.showDraftHeatmap ?? true,
      showFiredGhost:
        parsed.source?.kind === 'imported_mesh'
          ? false
          : (parsed.viewport?.showFiredGhost ?? false),
    },
  };
}

export function applyClassicPresetToState(
  prev: ProjectState,
  presetId: Exclude<ProfilePresetId, 'custom'>,
  label: string
): ProjectState {
  return {
    ...prev,
    name: label,
    source: { kind: 'lathe' },
    profile: {
      ...prev.profile,
      presetId,
      points: clonePresetPoints(presetId),
    },
    mould: {
      ...prev.mould,
      splitMode: 'radial',
      partCount: 3,
      includeBase: true,
    },
    surfaceModifiers: {
      ...(prev.surfaceModifiers ?? createDefaultSurfaceModifiers()),
      enabled: false,
      crossSection: createDefaultCrossSection(),
      wallPattern: {
        ...(prev.surfaceModifiers?.wallPattern ?? createDefaultWallPattern()),
        type: 'none',
      },
    },
  };
}

export function applySculpturalPresetToState(
  prev: ProjectState,
  presetId: SculpturalPresetId
): ProjectState {
  const preset = cloneSculpturalPreset(presetId);
  const pairedMould: Partial<MouldConfig> =
    presetId === 'kryos_crystal'
      ? { splitMode: 'planar_2part', partCount: 2, partingPlaneAngleDeg: 0 }
      : presetId === 'zen_ripple'
        ? { splitMode: 'radial', partCount: 4, includeBase: true }
        : presetId === 'twisted_blade'
          ? { splitMode: 'radial', partCount: 4, includeBase: true }
          : { splitMode: 'radial', partCount: 4, includeBase: true };

  const curMods = prev.surfaceModifiers ?? createDefaultSurfaceModifiers();
  const curPattern = curMods.wallPattern ?? createDefaultWallPattern();
  return {
    ...prev,
    name: preset.label,
    source: { kind: 'lathe' },
    profile: {
      ...prev.profile,
      presetId: 'custom',
      points: preset.points,
    },
    mould: {
      ...prev.mould,
      ...pairedMould,
    },
    surfaceModifiers: {
      ...curMods,
      enabled: false,
      crossSection: { ...preset.crossSection },
      wallPattern: {
        ...curPattern,
        ...preset.wallPattern,
      },
    },
  };
}

export function useProjectStore() {
  const [state, setState] = useState<ProjectState>(() => createDefaultProjectState());
  const [importedAsset, setImportedAssetState] = useState<ImportedMeshAsset | null>(null);
  const [importedAssetVersion, setImportedAssetVersion] = useState(0);
  const [wasmStatus, setWasmStatus] = useState<WasmStatus>('loading');
  const [wasmError, setWasmError] = useState<string | null>(null);
  const [sidecarStatus, setSidecarStatus] = useState<SidecarStatus>('checking');
  const [sidecarEngine, setSidecarEngine] = useState<string | null>(null);
  const [isRepairingSidecar, setIsRepairingSidecar] = useState(false);
  const [processingMessage, setProcessingMessage] = useState<string | null>(null);
  const [isBuilding, setIsBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [result, setResult] = useState<StudioBuildResult | null>(null);
  const [mouldCustomized, setMouldCustomized] = useState(false);
  const [pendingDestructive, setPendingDestructive] = useState<PendingDestructiveChange | null>(
    null
  );

  const buildSeqRef = useRef(0);
  const repairSeqRef = useRef(0);
  const repairAbortRef = useRef<AbortController | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Eagerly initialize manifold-3d WASM on mount
  useEffect(() => {
    let active = true;
    getManifold()
      .then(() => {
        if (!active) return;
        setWasmStatus('ready');
      })
      .catch((err) => {
        if (!active) return;
        setWasmStatus('error');
        setWasmError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshSidecarHealth = useCallback(async (): Promise<boolean> => {
    setSidecarStatus('checking');
    const res = await checkSidecarHealth();
    setSidecarStatus(res.online ? 'online' : 'offline');
    setSidecarEngine(res.engine ?? null);
    return res.online;
  }, []);

  // Probe optional local Python repair sidecar on mount (1.2 s timeout, silent when offline)
  useEffect(() => {
    void refreshSidecarHealth();
  }, [refreshSidecarHealth]);

  // Debounced geometry rebuild whenever parametric state changes (ignoring activeTab/viewport toggles)
  const geoKey = JSON.stringify({
    name: state.name,
    source: state.source,
    profile: state.profile,
    surfaceModifiers: state.surfaceModifiers,
    importedMesh: state.importedMesh,
    importedAssetVersion,
    mould: state.mould,
    caseConfig: state.caseConfig,
    pour: state.pour,
  });

  useEffect(() => {
    if (wasmStatus !== 'ready' || isRepairingSidecar) return;
    // Safely skip geometry rebuild when restoring a stripped-STL imported project from Shelf
    if (state.source?.kind === 'imported_mesh' && !importedAsset) {
      setIsBuilding(false);
      setBuildError(null);
      return;
    }
    const seq = ++buildSeqRef.current;
    const timer = window.setTimeout(() => {
      setIsBuilding(true);
      setBuildError(null);
      buildStudioGeometry(state, importedAsset ?? undefined, (msg) => {
        if (buildSeqRef.current === seq) {
          setProcessingMessage(msg);
        }
      })
        .then((nextResult) => {
          if (buildSeqRef.current !== seq) return;
          setResult(nextResult);
        })
        .catch((err) => {
          if (buildSeqRef.current !== seq || isSupersededAbortError(err)) return;
          setBuildError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (buildSeqRef.current === seq) {
            setIsBuilding(false);
          }
        });
    }, 140);

    return () => {
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geoKey, wasmStatus, isRepairingSidecar]);

  const setActiveTab = useCallback((activeTab: WorkflowTab) => {
    setState((prev) => ({ ...prev, activeTab }));
  }, []);

  const setProjectName = useCallback((name: string) => {
    setState((prev) => ({ ...prev, name }));
  }, []);

  const updateProfile = useCallback((patch: Partial<ProfileCurve>) => {
    setState((prev) => ({
      ...prev,
      profile: { ...prev.profile, ...patch },
    }));
  }, []);

  const updateViewport = useCallback((patch: Partial<ViewportConfig>) => {
    setState((prev) => ({
      ...prev,
      viewport: { ...prev.viewport, ...patch },
    }));
  }, []);

  const updateMould = useCallback((patch: Partial<MouldConfig>) => {
    setMouldCustomized(true);
    setState((prev) => ({
      ...prev,
      mould: { ...prev.mould, ...patch },
    }));
  }, []);

  const updateCase = useCallback((patch: Partial<CaseConfig>) => {
    setState((prev) => ({
      ...prev,
      caseConfig: { ...prev.caseConfig, ...patch },
    }));
  }, []);

  const updatePour = useCallback((patch: Partial<PourConfig>) => {
    setState((prev) => ({
      ...prev,
      pour: { ...prev.pour, ...patch },
    }));
  }, []);

  const requestDestructiveChange = useCallback((change: PendingDestructiveChange) => {
    setPendingDestructive(change);
  }, []);

  const confirmDestructiveChange = useCallback(() => {
    setPendingDestructive((pending) => {
      if (pending) {
        setState((prev) => pending.apply(prev));
      }
      return null;
    });
  }, []);

  const cancelDestructiveChange = useCallback(() => {
    setPendingDestructive(null);
  }, []);

  const selectPreset = useCallback(
    (presetId: Exclude<ProfilePresetId, 'custom'>, label: string) => {
      const applyFn = (prev: ProjectState): ProjectState =>
        applyClassicPresetToState(prev, presetId, label);
      if (mouldCustomized) {
        requestDestructiveChange({
          title: `Replace Vessel Profile with "${label}"?`,
          description:
            'Switching vessel presets will regenerate the mould split, registration key positions, and casting casing. Your current mould tolerances and project settings will be preserved.',
          apply: applyFn,
        });
      } else {
        setState(applyFn);
      }
    },
    [mouldCustomized, requestDestructiveChange]
  );

  const selectSculpturalPreset = useCallback(
    (presetId: SculpturalPresetId) => {
      const preset = cloneSculpturalPreset(presetId);
      const applyFn = (prev: ProjectState): ProjectState =>
        applySculpturalPresetToState(prev, presetId);
      if (mouldCustomized) {
        requestDestructiveChange({
          title: `Load Sculptural Preset "${preset.label}"?`,
          description:
            'Switching to a sculptural preset updates the lathe profile, cross-section, wall pattern, and recommended mould split while keeping your mould tolerances intact.',
          apply: applyFn,
        });
      } else {
        setState(applyFn);
      }
    },
    [mouldCustomized, requestDestructiveChange]
  );

  const resetMouldToSafeDefaults = useCallback(() => {
    setState((prev) => ({
      ...prev,
      mould: {
        ...prev.mould,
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
    }));
  }, []);

  const resetCaseToSafeDefaults = useCallback(() => {
    setState((prev) => ({
      ...prev,
      caseConfig: {
        ...prev.caseConfig,
        caseWallMm: 2.4,
        ribCount: 4,
        clipClearanceMm: 0.15,
        railClearanceMm: 0.3,
        dovetailClearanceMm: 0.25,
        autoDovetailSplit: true,
      },
    }));
  }, []);

  const applyPreflightFix = useCallback((action: PreflightFixAction) => {
    if (action.kind === 'navigate_tab') {
      setState((prev) => ({ ...prev, activeTab: action.tab }));
      return;
    }
    setState((prev) => {
      switch (action.kind) {
        case 'update_mould':
          return { ...prev, mould: { ...prev.mould, ...action.patch } };
        case 'update_case':
          return { ...prev, caseConfig: { ...prev.caseConfig, ...action.patch } };
        case 'update_pour':
          return { ...prev, pour: { ...prev.pour, ...action.patch } };
        case 'update_profile':
          return { ...prev, profile: { ...prev.profile, ...action.patch } };
        case 'update_imported_mesh':
          return {
            ...prev,
            importedMesh: {
              ...(prev.importedMesh ?? createDefaultImportedMeshConfig()),
              ...action.patch,
            },
          };
        case 'update_surface_modifiers':
          return {
            ...prev,
            surfaceModifiers: {
              ...(prev.surfaceModifiers ?? createDefaultSurfaceModifiers()),
              ...action.patch,
            },
          };
        case 'update_wall_pattern': {
          const curMods = prev.surfaceModifiers ?? createDefaultSurfaceModifiers();
          const curPattern = curMods.wallPattern ?? createDefaultWallPattern();
          return {
            ...prev,
            surfaceModifiers: {
              ...curMods,
              wallPattern: { ...curPattern, ...action.patch },
            },
          };
        }
        case 'update_cross_section': {
          const curMods = prev.surfaceModifiers ?? createDefaultSurfaceModifiers();
          const curCs = curMods.crossSection ?? createDefaultCrossSection();
          return {
            ...prev,
            surfaceModifiers: {
              ...curMods,
              crossSection: { ...curCs, ...action.patch },
            },
          };
        }
        default:
          return prev;
      }
    });
  }, []);

  const requestPartCountChange = useCallback(
    (nextCount: number) => {
      setState((prev) => {
        if (prev.mould.partCount === nextCount) return prev;
        setPendingDestructive({
          title: `Re-split Mould to ${nextCount === 1 ? '1-Part Drop Mould' : `${nextCount}-Part Radial Split`}?`,
          description: `Changing the mould topology from ${prev.mould.partCount} part(s) to ${nextCount} part(s) will discard the current seam layout and regenerate all radial wall pieces, registration keys/sockets, and the reusable casting casing.`,
          apply: (cur) => ({
            ...cur,
            mould: {
              ...cur.mould,
              partCount: nextCount,
            },
          }),
        });
        return prev;
      });
    },
    []
  );

  const requestToggleBase = useCallback((nextIncludeBase: boolean) => {
    setState((prev) => {
      if (prev.mould.includeBase === nextIncludeBase) return prev;
      setPendingDestructive({
        title: nextIncludeBase ? 'Add Separate Mould Base Piece?' : 'Remove Separate Mould Base Piece?',
        description:
          'Changing base piece splitting alters horizontal seam registration keys and regenerates both the mould assembly and the base casting casing.',
        apply: (cur) => ({
          ...cur,
          mould: {
            ...cur.mould,
            includeBase: nextIncludeBase,
          },
        }),
      });
      return prev;
    });
  }, []);

  const loadProjectJson = useCallback(
    (
      jsonText: string
    ): { needsSourceStl: boolean; sourceFilename?: string; name: string } => {
      const loaded = deserializeProject(jsonText);
      const isImported = loaded.source?.kind === 'imported_mesh';
      const targetFilename =
        loaded.source?.kind === 'imported_mesh' ? loaded.source.filename : undefined;
      const missingAsset = Boolean(
        isImported && (!importedAsset || importedAsset.filename !== targetFilename)
      );

      if (missingAsset) {
        setImportedAssetState(null);
        setImportedAssetVersion((v) => v + 1);
        setBuildError(null);
        setState({ ...loaded, activeTab: 'shape' });
      } else {
        setState(loaded);
      }
      setMouldCustomized(false);
      return {
        needsSourceStl: missingAsset,
        sourceFilename: targetFilename,
        name: loaded.name,
      };
    },
    [importedAsset]
  );

  const setGeometrySource = useCallback((source: GeometrySource) => {
    setState((prev) => ({
      ...prev,
      source,
      viewport:
        source.kind === 'imported_mesh'
          ? { ...prev.viewport, showFiredGhost: false }
          : prev.viewport,
    }));
  }, []);

  const repairAssetInternal = useCallback(
    async (asset: ImportedMeshAsset, targetFaces: number, keepLargest: boolean) => {
      const seq = ++repairSeqRef.current;
      repairAbortRef.current?.abort();
      const abortCtrl = new AbortController();
      repairAbortRef.current = abortCtrl;

      setIsRepairingSidecar(true);
      setProcessingMessage('Repairing high-poly mesh via local Python sidecar...');
      setBuildError(null);
      try {
        const rep = await repairMeshViaSidecar(asset.originalStlBytes ?? asset.rawMeshZUp, {
          targetFaces,
          keepLargest,
          signal: abortCtrl.signal,
        });
        if (repairSeqRef.current !== seq) return;
        const cleaned = cleanupImportedMesh(rep.rawMeshZUp, {
          weldToleranceMm: 0.005,
          keepLargestComponent: keepLargest,
        });
        const nextAsset: ImportedMeshAsset = {
          ...asset,
          rawMeshZUp: cleaned.mesh,
          originalStlBytes: rep.repairedStlBytes,
          diagnostics: {
            ...cleaned.diagnostics,
            originalTriangles: rep.originalFaces || cleaned.diagnostics.originalTriangles,
            repairedBySidecar: true,
          },
        };
        setImportedAssetState(nextAsset);
        setImportedAssetVersion((v) => v + 1);
      } catch (err) {
        if (repairSeqRef.current !== seq || isSupersededAbortError(err)) return;
        setBuildError(err instanceof Error ? err.message : String(err));
      } finally {
        if (repairSeqRef.current === seq) {
          repairAbortRef.current = null;
          setProcessingMessage(null);
          setIsRepairingSidecar(false);
        }
      }
    },
    []
  );

  const repairCurrentAssetViaSidecar = useCallback(async () => {
    if (!importedAsset) return;
    const cfg = stateRef.current.importedMesh ?? createDefaultImportedMeshConfig();
    await repairAssetInternal(
      importedAsset,
      cfg.sidecarTargetFaces ?? 120000,
      cfg.keepLargestComponent ?? true
    );
  }, [importedAsset, repairAssetInternal]);

  const setImportedAsset = useCallback(
    (asset: ImportedMeshAsset | null) => {
      // Cancel any superseded repair from a previous upload
      repairSeqRef.current++;
      repairAbortRef.current?.abort();
      repairAbortRef.current = null;

      const cfg = stateRef.current.importedMesh ?? createDefaultImportedMeshConfig();
      const needsRepair = Boolean(
        asset?.diagnostics &&
          (!asset.diagnostics.manifoldAccepted ||
            asset.diagnostics.boundaryEdges > 0 ||
            asset.diagnostics.nonManifoldEdges > 0)
      );
      const shouldAutoRepair = Boolean(asset && needsRepair && cfg.autoSidecarRepair !== false);

      // Gate geometry rebuild synchronously before updating importedAsset so Tier 2 SDF
      // never races against an automatic sidecar repair.
      if (shouldAutoRepair) {
        setIsRepairingSidecar(true);
        setProcessingMessage('Checking local Python repair sidecar...');
        setBuildError(null);
      } else {
        setIsRepairingSidecar(false);
      }

      setImportedAssetState(asset);
      setImportedAssetVersion((v) => v + 1);

      if (asset) {
        setState((prev) => ({
          ...prev,
          name: asset.filename.replace(/\.(stl|3mf)$/i, '') || prev.name,
          source: {
            kind: 'imported_mesh',
            filename: asset.filename,
            format: asset.format,
          },
          importedMesh: {
            ...(prev.importedMesh ?? createDefaultImportedMeshConfig()),
            filename: asset.filename,
            format: asset.format,
          },
          mould: {
            ...prev.mould,
            splitMode: 'planar_2part',
          },
          viewport: {
            ...prev.viewport,
            showFiredGhost: false,
          },
        }));

        if (shouldAutoRepair) {
          const uploadSeq = repairSeqRef.current;
          void (async () => {
            let isOnline = sidecarStatus === 'online';
            if (!isOnline) {
              const health = await checkSidecarHealth();
              if (repairSeqRef.current !== uploadSeq) return;
              isOnline = health.online;
              setSidecarStatus(health.online ? 'online' : 'offline');
              setSidecarEngine(health.engine ?? null);
            }
            if (repairSeqRef.current !== uploadSeq) return;
            if (isOnline) {
              await repairAssetInternal(
                asset,
                cfg.sidecarTargetFaces ?? 120000,
                cfg.keepLargestComponent ?? true
              );
            } else {
              setProcessingMessage(null);
              setIsRepairingSidecar(false);
            }
          })();
        }
      } else {
        setProcessingMessage(null);
        setState((prev) => ({
          ...prev,
          source: { kind: 'lathe' },
          importedMesh: {
            ...(prev.importedMesh ?? createDefaultImportedMeshConfig()),
            filename: null,
            format: null,
          },
        }));
      }
    },
    [repairAssetInternal, sidecarStatus]
  );

  const updateImportedMesh = useCallback((patch: Partial<ImportedMeshConfig>) => {
    setState((prev) => ({
      ...prev,
      importedMesh: {
        ...(prev.importedMesh ?? createDefaultImportedMeshConfig()),
        ...patch,
      },
    }));
  }, []);

  const updateSurfaceModifiers = useCallback((patch: Partial<SurfaceModifiers>) => {
    setState((prev) => ({
      ...prev,
      surfaceModifiers: {
        ...(prev.surfaceModifiers ?? createDefaultSurfaceModifiers()),
        ...patch,
      },
    }));
  }, []);

  const updateWallPattern = useCallback((patch: Partial<WallPatternConfig>) => {
    setState((prev) => {
      const curMods = prev.surfaceModifiers ?? createDefaultSurfaceModifiers();
      const curPattern = curMods.wallPattern ?? createDefaultWallPattern();
      return {
        ...prev,
        surfaceModifiers: {
          ...curMods,
          wallPattern: {
            ...curPattern,
            ...patch,
          },
        },
      };
    });
  }, []);

  const updateCrossSection = useCallback((patch: Partial<CrossSectionConfig>) => {
    setState((prev) => {
      const curMods = prev.surfaceModifiers ?? createDefaultSurfaceModifiers();
      const curCs = curMods.crossSection ?? createDefaultCrossSection();
      return {
        ...prev,
        surfaceModifiers: {
          ...curMods,
          crossSection: {
            ...curCs,
            ...patch,
          },
        },
      };
    });
  }, []);

  const applyTracedProfile = useCallback((points: ProfilePoint[], label?: string) => {
    setState((prev) => ({
      ...prev,
      name: label ? label : prev.name,
      source: { kind: 'lathe' },
      profile: {
        ...prev.profile,
        presetId: 'custom',
        points,
      },
    }));
  }, []);

  const applyMeasuredShrinkage = useCallback((rate: number) => {
    const safe = Math.max(0, Math.min(0.45, rate));
    setState((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        shrinkageRate: safe,
        applyShrinkage: true,
      },
      importedMesh: {
        ...(prev.importedMesh ?? createDefaultImportedMeshConfig()),
        shrinkageRate: safe,
        applyShrinkage: true,
      },
    }));
  }, []);

  const requestSplitModeChange = useCallback((nextMode: SplitMode) => {
    setState((prev) => {
      const current = prev.mould.splitMode ?? 'radial';
      if (current === nextMode) return prev;
      setPendingDestructive({
        title: `Switch Mould Split to ${nextMode === 'planar_2part' ? 'Planar 2-Part Split' : 'Radial N-Part Split'}?`,
        description:
          'Switching split modes regenerates the entire plaster mould parting layout, registration keys/sockets, and casting casing.',
        apply: (cur) => ({
          ...cur,
          mould: {
            ...cur.mould,
            splitMode: nextMode,
          },
        }),
      });
      return prev;
    });
  }, []);

  const resetProject = useCallback(() => {
    requestDestructiveChange({
      title: 'Reset Project to Defaults?',
      description:
        'This restores the Bellied Vase preset, 3-piece + base mould, 12% clay shrinkage, and default casing tolerances. Export project.json first if you want to keep your changes.',
      apply: () => {
        setMouldCustomized(false);
        setImportedAssetState(null);
        setImportedAssetVersion((v) => v + 1);
        return createDefaultProjectState();
      },
    });
  }, [requestDestructiveChange]);

  return {
    state,
    importedAsset,
    sidecarStatus,
    sidecarEngine,
    processingMessage,
    wasmStatus,
    wasmError,
    isBuilding,
    buildError,
    result,
    pendingDestructive,
    refreshSidecarHealth,
    repairCurrentAssetViaSidecar,
    setActiveTab,
    setProjectName,
    setGeometrySource,
    setImportedAsset,
    updateImportedMesh,
    updateSurfaceModifiers,
    updateWallPattern,
    updateCrossSection,
    applyTracedProfile,
    applyMeasuredShrinkage,
    requestSplitModeChange,
    updateProfile,
    updateViewport,
    updateMould,
    updateCase,
    updatePour,
    selectPreset,
    selectSculpturalPreset,
    requestPartCountChange,
    requestToggleBase,
    confirmDestructiveChange,
    cancelDestructiveChange,
    loadProjectJson,
    resetProject,
    resetMouldToSafeDefaults,
    resetCaseToSafeDefaults,
    applyPreflightFix,
  };
}
