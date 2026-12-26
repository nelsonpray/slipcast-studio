import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  FileDown,
  FileUp,
  Layers,
  Library,
  Moon,
  MoreVertical,
  RefreshCw,
  RotateCcw,
  Shapes,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import { CaseControls } from './components/CaseTab/CaseControls';
import { ExportControls } from './components/ExportTab/ExportControls';
import { PourSheetView } from './components/ExportTab/PourSheetView';
import { PreflightPopover } from './components/Guardrails/PreflightPopover';
import { MouldControls } from './components/MouldTab/MouldControls';
import { StudioShelfModal } from './components/Shelf/StudioShelfModal';
import { ShapeControls } from './components/ShapeTab/ShapeControls';
import { SegmentedControl } from './components/ui/SegmentedControl';
import { ToastBanner, type ToastItem } from './components/ui/ToastBanner';
import type { VesselFinish } from './components/Viewport/studioTextures';
import { Viewport3D } from './components/Viewport/Viewport3D';
import { computeCavityDraftReport } from './geometry/draftMetrics';
import { evaluateStudioPreflight } from './geometry/preflight';
import type { ShelfProjectRecord } from './services/shelfClient';
import { useStudioTheme } from './state/useStudioTheme';
import { serializeProject, useProjectStore } from './state/useProjectStore';
import type { WorkflowTab } from './types/project';

type MobileSheetSnap = 'peek' | 'half' | 'full';

const TABS: { id: WorkflowTab; step: number; label: string; icon: typeof Shapes }[] = [
  { id: 'shape', step: 1, label: 'Shape', icon: Shapes },
  { id: 'mould', step: 2, label: 'Mould', icon: Layers },
  { id: 'case', step: 3, label: 'Case', icon: Box },
  { id: 'export', step: 4, label: 'Export', icon: FileDown },
];

const SHEET_HEIGHT_STYLE: Record<MobileSheetSnap, string> = {
  peek: '54px',
  half: '46dvh',
  full: 'calc(100dvh - 116px - env(safe-area-inset-bottom))',
};

/** Bespoke potter's stamp / kiln seal icon — amphora silhouette inside a crisp seal border. */
function KilnSealIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="1.5"
        y="1.5"
        width="25"
        height="25"
        rx="6"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <rect
        x="4"
        y="4"
        width="20"
        height="20"
        rx="3.5"
        stroke="currentColor"
        strokeWidth="0.7"
        strokeOpacity="0.45"
      />
      <path
        d="M11 7.2h6M12 7.2l-.2 2.4C9.5 11 8.5 13.4 9 16c.4 2.1 1.7 3.7 2.8 4.4v1.1h4.4v-1.1c1.1-.7 2.4-2.3 2.8-4.4.5-2.6-.5-5-2.8-6.4L16 7.2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10.4 10.6c-1.7.2-2.2 1.7-1.4 3.2M17.6 10.6c1.7.2 2.2 1.7 1.4 3.2"
        stroke="currentColor"
        strokeWidth="1.15"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function App() {
  const store = useProjectStore();
  const { theme, toggleTheme } = useStudioTheme();
  const {
    state,
    wasmStatus,
    wasmError,
    sidecarStatus,
    sidecarEngine,
    isBuilding,
    buildError,
    processingMessage,
    result,
    pendingDestructive,
  } = store;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const statusPopoverRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const dragMovedRef = useRef(false);

  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [statusOpen, setStatusOpen] = useState(false);
  const [preflightOpen, setPreflightOpen] = useState(false);
  const [shelfOpen, setShelfOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSheetSnap, setMobileSheetSnap] = useState<MobileSheetSnap>('peek');
  const [mobileExportPane, setMobileExportPane] = useState<'controls' | 'recipe'>('controls');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [vesselFinish, setVesselFinish] = useState<VesselFinish>('terracotta');
  const [ioNotice, setIoNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [dismissedBuildError, setDismissedBuildError] = useState<string | null>(null);

  // Reset dismissal when a new build error arrives
  useEffect(() => {
    if (!buildError) setDismissedBuildError(null);
  }, [buildError]);

  // Close status popover / mobile menu on outside click
  useEffect(() => {
    if (!statusOpen && !mobileMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (statusOpen && statusPopoverRef.current && !statusPopoverRef.current.contains(e.target as Node)) {
        setStatusOpen(false);
      }
      if (mobileMenuOpen && mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [statusOpen, mobileMenuOpen]);

  const handleSaveJson = () => {
    const slug =
      state.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || 'slipcast';
    const blob = new Blob([serializeProject(state)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.project.json`;
    a.click();
    URL.revokeObjectURL(url);
    setIoNotice({ kind: 'success', text: `Saved ${slug}.project.json` });
    window.setTimeout(() => setIoNotice(null), 2600);
    setMobileMenuOpen(false);
  };

  const handleLoadJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const info = store.loadProjectJson(text);
      if (info.needsSourceStl) {
        setIoNotice({
          kind: 'info',
          text: `Restored "${info.name}" settings — re-attach ${info.sourceFilename || 'source STL'} in Shape → Import to rebuild.`,
        });
      } else {
        setIoNotice({ kind: 'success', text: `Loaded ${file.name}` });
        window.setTimeout(() => setIoNotice(null), 2600);
      }
    } catch (err) {
      setIoNotice({
        kind: 'error',
        text: `Load failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    setMobileMenuOpen(false);
  };

  const handleLoadShelfRecord = (rec: ShelfProjectRecord) => {
    try {
      const info = store.loadProjectJson(JSON.stringify(rec.project));
      if (info.needsSourceStl) {
        setIoNotice({
          kind: 'info',
          text: `Restored "${rec.name}" settings — re-attach ${info.sourceFilename || 'source STL'} in Shape → Import.`,
        });
      } else {
        setIoNotice({ kind: 'success', text: `Loaded "${rec.name}" from Studio Shelf` });
        window.setTimeout(() => setIoNotice(null), 2600);
      }
    } catch (err) {
      setIoNotice({
        kind: 'error',
        text: `Shelf load failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const handleShelfNotify = (kind: 'success' | 'error' | 'info', text: string) => {
    setIoNotice({ kind, text });
    if (kind !== 'error') {
      window.setTimeout(() => setIoNotice(null), 3200);
    }
  };

  const handleCopySidecarCmd = async () => {
    try {
      await navigator.clipboard.writeText('npm run studio:lan');
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const cycleMobileSheet = () => {
    setMobileSheetSnap((prev) => (prev === 'peek' ? 'half' : prev === 'half' ? 'full' : 'peek'));
  };

  const handleSheetHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.clientY;
    dragMovedRef.current = false;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic capture failures
    }
  };

  const handleSheetHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    if (Math.abs(e.clientY - dragStartYRef.current) > 8) {
      dragMovedRef.current = true;
    }
  };

  const handleSheetHandlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const deltaY = e.clientY - dragStartYRef.current;
    dragStartYRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic capture failures
    }

    if (!dragMovedRef.current) {
      cycleMobileSheet();
      return;
    }

    if (deltaY < -42) {
      setMobileSheetSnap((prev) => (prev === 'peek' ? 'half' : 'full'));
    } else if (deltaY > 42) {
      setMobileSheetSnap((prev) => (prev === 'full' ? 'half' : 'peek'));
    }
  };

  const toasts: ToastItem[] = [];
  if (buildError && dismissedBuildError !== buildError) {
    toasts.push({
      id: 'build-error',
      kind: 'error',
      title: 'Geometry rebuild error',
      message: buildError,
      onDismiss: () => setDismissedBuildError(buildError),
    });
  }
  if (ioNotice) {
    toasts.push({
      id: 'io-notice',
      kind: ioNotice.kind,
      message: ioNotice.text,
      onDismiss: () => setIoNotice(null),
    });
  }

  const statusTone =
    wasmStatus === 'error'
      ? 'bg-[var(--studio-danger)]'
      : wasmStatus === 'loading'
        ? 'bg-[var(--studio-amber)] animate-pulse'
        : sidecarStatus === 'online'
          ? 'bg-[var(--studio-sage)]'
          : 'bg-[var(--studio-amber)]';

  const statusLabel =
    wasmStatus === 'error'
      ? 'Kernel Error'
      : wasmStatus === 'loading'
        ? 'Initializing'
        : sidecarStatus === 'online'
          ? 'Studio Ready'
          : 'WASM Ready';

  const draftReport = useMemo(
    () => (result ? computeCavityDraftReport(result.mould, state.mould.tightDraftDeg) : null),
    [result, state.mould.tightDraftDeg]
  );

  const preflight = useMemo(
    () => evaluateStudioPreflight(state, result, draftReport, result?.pourSheet ?? null),
    [state, result, draftReport]
  );

  const isLathe = (state.source?.kind ?? 'lathe') === 'lathe';

  const renderInspectorContent = () => (
    <>
      {state.activeTab === 'shape' && (
        <ShapeControls
          source={state.source ?? { kind: 'lathe' }}
          profile={state.profile}
          surfaceModifiers={state.surfaceModifiers!}
          importedMesh={state.importedMesh!}
          importedAsset={store.importedAsset}
          sidecarStatus={store.sidecarStatus}
          sidecarEngine={store.sidecarEngine}
          processingMessage={store.processingMessage}
          onRefreshSidecar={() => void store.refreshSidecarHealth()}
          onRepairViaSidecar={() => void store.repairCurrentAssetViaSidecar()}
          mould={state.mould}
          caseConfig={state.caseConfig}
          viewport={state.viewport}
          result={result}
          onSetSource={store.setGeometrySource}
          onSetImportedAsset={store.setImportedAsset}
          onUpdateImportedMesh={store.updateImportedMesh}
          onUpdateSurfaceModifiers={store.updateSurfaceModifiers}
          onUpdateWallPattern={store.updateWallPattern}
          onUpdateCrossSection={store.updateCrossSection}
          onApplyTracedProfile={store.applyTracedProfile}
          onApplyMeasuredShrinkage={store.applyMeasuredShrinkage}
          onUpdateProfile={store.updateProfile}
          onUpdateViewport={store.updateViewport}
          onSelectPreset={store.selectPreset}
          onSelectSculpturalPreset={store.selectSculpturalPreset}
        />
      )}

      {state.activeTab === 'mould' && (
        <MouldControls
          mould={state.mould}
          viewport={state.viewport}
          result={result}
          draftReport={draftReport}
          preflight={preflight}
          onUpdateMould={store.updateMould}
          onUpdateViewport={store.updateViewport}
          onApplyPreflightFix={store.applyPreflightFix}
          onResetMouldDefaults={store.resetMouldToSafeDefaults}
          onRequestPartCountChange={store.requestPartCountChange}
          onRequestSplitModeChange={store.requestSplitModeChange}
          onRequestToggleBase={store.requestToggleBase}
        />
      )}

      {state.activeTab === 'case' && (
        <CaseControls
          caseConfig={state.caseConfig}
          partCount={state.mould.partCount}
          result={result}
          onUpdateCase={store.updateCase}
          onResetCaseDefaults={store.resetCaseToSafeDefaults}
        />
      )}

      {state.activeTab === 'export' && (
        <ExportControls
          state={state}
          result={result}
          preflight={preflight}
          onApplyPreflightFix={store.applyPreflightFix}
          onUpdatePour={store.updatePour}
          onUpdateViewport={store.updateViewport}
        />
      )}
    </>
  );

  const activeTabMeta = TABS.find((t) => t.id === state.activeTab) ?? TABS[0];

  // Lift mobile viewport dock cleanly above the peek or half drawer (<main> already reserves tab-bar height)
  const mobileDockBottomClass =
    mobileSheetSnap === 'peek'
      ? 'bottom-[calc(120px+env(safe-area-inset-bottom))] md:bottom-4'
      : 'bottom-[calc(46dvh+10px)] md:bottom-4';

  return (
    <div className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-[var(--studio-canvas)] text-[var(--studio-text)] transition-colors duration-200">
      {/* Hidden JSON project loader shared across desktop & mobile menu */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleLoadJsonFile}
        className="hidden"
      />

      {/* Editorial Atelier Top Bar (48px mobile / 52px desktop) */}
      <header className="no-print studio-grain-surface relative z-30 flex h-[48px] shrink-0 items-center justify-between gap-2 border-b border-[var(--studio-border)] bg-[var(--studio-inspector)] px-3 transition-colors duration-200 md:h-[52px] md:gap-3 md:px-3.5">
        {/* Left: Potter's kiln seal + Fraunces serif wordmark + desktop inline project title */}
        <div className="relative z-10 flex min-w-0 items-center gap-2 md:gap-2.5">
          <div className="flex shrink-0 items-center gap-2">
            <KilnSealIcon className="h-[24px] w-[24px] text-[var(--studio-accent)] md:h-[26px] md:w-[26px]" />
            <span className="font-serif-studio text-[16px] font-semibold tracking-[-0.02em] text-[var(--studio-text)] md:text-[17px]">
              SlipCast
            </span>
          </div>

          <span className="hidden h-3.5 w-px shrink-0 bg-[var(--studio-border-strong)] md:inline" />

          <input
            type="text"
            value={state.name}
            onChange={(e) => store.setProjectName(e.target.value)}
            aria-label="Project name"
            className="font-serif-studio hidden w-36 truncate rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-[14px] font-medium text-[var(--studio-text-secondary)] transition hover:border-[var(--studio-border)] hover:text-[var(--studio-text)] focus:border-[var(--studio-accent-ring)] focus:bg-[var(--studio-surface)] focus:text-[var(--studio-text)] focus:outline-none md:block lg:w-44"
          />
        </div>

        {/* Center: Desktop Numbered Segmented Workflow Stepper */}
        <nav
          aria-label="Workflow steps"
          className="relative z-10 hidden shrink-0 items-center gap-0.5 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] p-0.5 md:flex"
        >
          {TABS.map((tab, idx) => {
            const Icon = tab.icon;
            const active = state.activeTab === tab.id;
            const tabSev = preflight.tabSeverity[tab.id];
            return (
              <div key={tab.id} className="flex items-center">
                <button
                  type="button"
                  onClick={() => store.setActiveTab(tab.id)}
                  className={`relative flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium transition-all md:px-3 ${
                    active
                      ? 'bg-[var(--studio-surface)] text-[var(--studio-text)] shadow-[var(--studio-shadow-soft)] ring-1 ring-[var(--studio-accent-ring)]'
                      : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
                  }`}
                >
                  <span
                    className={`flex h-4 w-4 items-center justify-center rounded-full font-mono text-[9px] tabular-nums transition-colors ${
                      active
                        ? 'bg-[var(--studio-accent)] font-semibold text-[var(--studio-accent-contrast)]'
                        : 'bg-[var(--studio-border)] text-[var(--studio-muted)]'
                    }`}
                  >
                    {tab.step}
                  </span>
                  <Icon strokeWidth={1.5} className="hidden h-3.5 w-3.5 lg:inline" />
                  <span>{tab.label}</span>
                  {tabSev !== 'ok' && (
                    <span
                      title={tabSev === 'blocker' ? 'Has blocker' : 'Has caution'}
                      className={`h-1.5 w-1.5 rounded-full ${
                        tabSev === 'blocker' ? 'bg-[var(--studio-danger)]' : 'bg-[var(--studio-amber)]'
                      }`}
                    />
                  )}
                </button>
                {idx < TABS.length - 1 && (
                  <ChevronRight
                    strokeWidth={1.5}
                    className="mx-0.5 hidden h-3 w-3 text-[var(--studio-dim)] opacity-60 xl:inline"
                  />
                )}
              </div>
            );
          })}
        </nav>

        {/* Right: Preflight Pill + Status Pill Popover + Theme Switcher + Utility Actions */}
        <div className="relative z-10 flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-preflight-trigger="true"
            onClick={() => {
              setStatusOpen(false);
              setPreflightOpen((v) => !v);
            }}
            aria-expanded={preflightOpen}
            aria-label={
              preflight.status === 'ready'
                ? 'Studio Preflight: All Clear'
                : `Studio Preflight: ${preflight.blockerCount} blockers, ${preflight.cautionCount} cautions`
            }
            className={`mr-0.5 flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium whitespace-nowrap transition md:gap-1.5 md:px-2.5 ${
              preflight.status === 'ready'
                ? 'border-[var(--studio-sage)]/35 bg-[var(--studio-sage-soft)] text-[var(--studio-sage-text)] hover:border-[var(--studio-sage)]/60'
                : preflight.status === 'blocker'
                  ? 'border-[var(--studio-danger)]/40 bg-[var(--studio-danger-soft)] text-[var(--studio-danger-text)] hover:border-[var(--studio-danger)]/70'
                  : 'border-[var(--studio-amber)]/40 bg-[var(--studio-amber-soft)] text-[var(--studio-amber-text)] hover:border-[var(--studio-amber)]/70'
            }`}
          >
            {preflight.status === 'ready' ? (
              <>
                <CheckCircle2 strokeWidth={1.7} className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden md:inline">All Clear</span>
              </>
            ) : preflight.status === 'blocker' ? (
              <>
                <ShieldAlert strokeWidth={1.7} className="h-3.5 w-3.5 shrink-0" />
                <span className="font-mono text-[10.5px] tabular-nums md:hidden">
                  {preflight.blockerCount + preflight.cautionCount}
                </span>
                <span className="hidden md:inline">
                  {preflight.blockerCount} Blocker{preflight.blockerCount === 1 ? '' : 's'}
                </span>
              </>
            ) : (
              <>
                <AlertTriangle strokeWidth={1.7} className="h-3.5 w-3.5 shrink-0" />
                <span className="font-mono text-[10.5px] tabular-nums md:hidden">
                  {preflight.cautionCount}
                </span>
                <span className="hidden md:inline">
                  {preflight.cautionCount} Caution{preflight.cautionCount === 1 ? '' : 's'}
                </span>
              </>
            )}
          </button>

          <div ref={statusPopoverRef} className="relative mr-0.5">
            <button
              type="button"
              onClick={() => setStatusOpen((v) => !v)}
              aria-expanded={statusOpen}
              className="flex items-center gap-1.5 rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2 py-1 text-[11px] font-medium text-[var(--studio-text-secondary)] transition hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-surface-hover)] md:gap-2 md:px-2.5"
              title="Inspect geometry kernel and sidecar status"
              aria-label={`Studio status: ${statusLabel}`}
            >
              <span className={`h-2 w-2 rounded-full ${statusTone}`} />
              <span className="hidden md:inline">{statusLabel}</span>
            </button>

            {statusOpen && (
              <div
                className="absolute right-0 mt-2 w-72 rounded-xl border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-3.5 text-[12px] backdrop-blur-md"
                style={{ boxShadow: 'var(--studio-shadow-float)' }}
              >
                <div className="mb-2.5 text-[10px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
                  Studio Engine Status
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-medium text-[var(--studio-text)]">manifold-3d WASM</div>
                      <div className="text-[11px] text-[var(--studio-muted)]">
                        {wasmStatus === 'ready'
                          ? 'In-browser CSG kernel active'
                          : wasmStatus === 'error'
                            ? wasmError ?? 'Initialization failed'
                            : 'Loading module…'}
                      </div>
                    </div>
                    <span
                      className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                        wasmStatus === 'ready'
                          ? 'bg-[var(--studio-sage)]'
                          : wasmStatus === 'error'
                            ? 'bg-[var(--studio-danger)]'
                            : 'bg-[var(--studio-amber)]'
                      }`}
                    />
                  </div>

                  <div className="border-t border-[var(--studio-border)] pt-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium text-[var(--studio-text)]">
                          Python Repair Sidecar
                        </div>
                        <div className="text-[11px] text-[var(--studio-muted)]">
                          {sidecarStatus === 'online'
                            ? `Online · ${sidecarEngine ?? 'trimesh+pymeshfix'}`
                            : sidecarStatus === 'checking'
                              ? 'Probing local service…'
                              : 'Offline (optional for >300k STLs)'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            sidecarStatus === 'online'
                              ? 'bg-[var(--studio-sage)]'
                              : sidecarStatus === 'checking'
                                ? 'bg-[var(--studio-amber)] animate-pulse'
                                : 'bg-[var(--studio-dim)]'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => void store.refreshSidecarHealth()}
                          title="Refresh sidecar health"
                          className="rounded-md p-1 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
                        >
                          <RefreshCw strokeWidth={1.5} className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {sidecarStatus !== 'online' && (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] px-2.5 py-1.5">
                        <code className="font-mono text-[11px] text-[var(--studio-text)]">
                          npm run studio:lan
                        </code>
                        <button
                          type="button"
                          onClick={handleCopySidecarCmd}
                          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
                        >
                          {copiedCmd ? (
                            <>
                              <Check strokeWidth={1.5} className="h-3 w-3 text-[var(--studio-sage)]" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy strokeWidth={1.5} className="h-3 w-3" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              theme === 'light'
                ? 'Switch to Kiln Dusk dark theme'
                : 'Switch to Atelier Daylight light theme'
            }
            title={
              theme === 'light'
                ? 'Atelier Daylight · switch to Kiln Dusk'
                : 'Kiln Dusk · switch to Atelier Daylight'
            }
            className="rounded-lg p-1.5 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-accent)]"
          >
            {theme === 'light' ? (
              <Moon strokeWidth={1.5} className="h-4 w-4" />
            ) : (
              <Sun strokeWidth={1.5} className="h-4 w-4" />
            )}
          </button>

          {/* Desktop utility icon buttons */}
          <div className="hidden items-center gap-1 md:flex">
            <span className="mx-0.5 h-3.5 w-px bg-[var(--studio-border-strong)]" />
            <button
              type="button"
              onClick={() => setShelfOpen(true)}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--studio-text-secondary)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-accent)]"
              title="Open shared Studio Shelf"
              aria-label="Open Studio Shelf"
            >
              <Library strokeWidth={1.5} className="h-4 w-4" />
              <span className="hidden lg:inline">Shelf</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-lg p-1.5 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
              title="Load project JSON"
              aria-label="Load project JSON"
            >
              <FileUp strokeWidth={1.5} className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleSaveJson}
              className="rounded-lg p-1.5 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
              title="Save project JSON"
              aria-label="Save project JSON"
            >
              <Download strokeWidth={1.5} className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={store.resetProject}
              className="rounded-lg p-1.5 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-accent)]"
              title="Reset project to defaults"
              aria-label="Reset project to defaults"
            >
              <RotateCcw strokeWidth={1.5} className="h-4 w-4" />
            </button>
          </div>

          {/* Mobile quick menu popover */}
          <div ref={mobileMenuRef} className="relative md:hidden">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Project menu"
              aria-expanded={mobileMenuOpen}
              className="rounded-lg p-1.5 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
            >
              <MoreVertical strokeWidth={1.5} className="h-4 w-4" />
            </button>

            {mobileMenuOpen && (
              <div
                className="absolute right-0 mt-2 w-60 rounded-xl border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-2.5 text-[12px] backdrop-blur-md"
                style={{ boxShadow: 'var(--studio-shadow-float)' }}
              >
                <label className="block px-1.5 pb-2">
                  <span className="text-[10px] font-semibold tracking-[0.08em] text-[var(--studio-muted)] uppercase">
                    Project Name
                  </span>
                  <input
                    type="text"
                    value={state.name}
                    onChange={(e) => store.setProjectName(e.target.value)}
                    className="font-serif-studio mt-1 w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] px-2 py-1 text-[13px] text-[var(--studio-text)] focus:border-[var(--studio-accent-ring)] focus:outline-none"
                  />
                </label>
                <div className="border-t border-[var(--studio-border)] pt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setShelfOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left font-medium text-[var(--studio-accent)] transition hover:bg-[var(--studio-accent-soft)]"
                  >
                    <Library strokeWidth={1.5} className="h-4 w-4" />
                    Studio Shelf (Shared)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[var(--studio-text)] transition hover:bg-[var(--studio-surface-hover)]"
                  >
                    <FileUp strokeWidth={1.5} className="h-4 w-4 text-[var(--studio-muted)]" />
                    Load Project JSON
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveJson}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[var(--studio-text)] transition hover:bg-[var(--studio-surface-hover)]"
                  >
                    <Download strokeWidth={1.5} className="h-4 w-4 text-[var(--studio-muted)]" />
                    Save Project JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      store.resetProject();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[var(--studio-accent)] transition hover:bg-[var(--studio-accent-soft)]"
                  >
                    <RotateCcw strokeWidth={1.5} className="h-4 w-4" />
                    Reset to Defaults
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Split Workspace (Desktop Sidebar + Full-Bleed Viewport / Mobile Full-Bleed + Bottom Sheet) */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Desktop Collapsible Left Inspector (>= 768px) */}
        {inspectorOpen && (
          <aside className="no-print studio-grain-surface relative hidden w-[340px] shrink-0 overflow-y-auto border-r border-[var(--studio-border)] bg-[var(--studio-inspector)] px-4 py-4 transition-colors duration-200 md:block">
            <div className="relative z-10">{renderInspectorContent()}</div>
          </aside>
        )}

        {/* Desktop Seam Collapse / Expand Inspector Button */}
        <button
          type="button"
          onClick={() => setInspectorOpen((v) => !v)}
          aria-label={inspectorOpen ? 'Collapse inspector panel' : 'Expand inspector panel'}
          title={inspectorOpen ? 'Collapse inspector' : 'Expand inspector'}
          style={{ left: inspectorOpen ? '340px' : '0px' }}
          className="no-print absolute top-1/2 z-20 hidden h-12 w-4 -translate-y-1/2 items-center justify-center rounded-r-md border border-l-0 border-[var(--studio-border-strong)] bg-[var(--studio-hud-bg)] text-[var(--studio-muted)] backdrop-blur transition-all hover:w-5 hover:bg-[var(--studio-surface)] hover:text-[var(--studio-text)] md:flex"
        >
          {inspectorOpen ? (
            <ChevronLeft strokeWidth={1.5} className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight strokeWidth={1.5} className="h-3.5 w-3.5" />
          )}
        </button>

        {/* Full-Bleed Main Viewport / Desktop Split Pour Sheet */}
        <main className="flex min-w-0 flex-1 flex-col pb-[calc(56px+env(safe-area-inset-bottom))] md:pb-0 lg:flex-row">
          <div
            className={`min-h-0 flex-1 ${
              state.activeTab === 'export'
                ? 'no-print h-full md:h-1/2 lg:h-full lg:w-1/2'
                : 'h-full w-full'
            }`}
          >
            <Viewport3D
              state={state}
              result={result}
              isBuilding={isBuilding}
              processingMessage={processingMessage}
              theme={theme}
              vesselFinish={vesselFinish}
              mobileDockBottomClass={mobileDockBottomClass}
              mobileSheetSnap={mobileSheetSnap}
              onSelectVesselFinish={setVesselFinish}
              onUpdateViewport={store.updateViewport}
            />
          </div>

          {state.activeTab === 'export' && result && (
            <div className="hidden h-1/2 min-h-0 md:block lg:h-full lg:w-1/2">
              <PourSheetView
                sheet={result.pourSheet}
                profile={state.profile}
                mould={state.mould}
                isLathe={isLathe}
              />
            </div>
          )}
        </main>

        {/* Mobile Collapsible Bottom Sheet Drawer (< 768px) */}
        <section
          aria-label={`${activeTabMeta.label} controls drawer`}
          style={{ height: SHEET_HEIGHT_STYLE[mobileSheetSnap] }}
          className="no-print studio-grain-surface fixed right-0 bottom-[calc(56px+env(safe-area-inset-bottom))] left-0 z-20 flex flex-col overflow-hidden rounded-t-2xl border-t border-[var(--studio-border-strong)] bg-[var(--studio-inspector)]/97 backdrop-blur-md transition-[height] duration-200 ease-out md:hidden"
        >
          {/* Swipe / Tap Grab Handle */}
          <div
            role="button"
            tabIndex={0}
            aria-label={`Toggle controls sheet (${mobileSheetSnap})`}
            onPointerDown={handleSheetHandlePointerDown}
            onPointerMove={handleSheetHandlePointerMove}
            onPointerUp={handleSheetHandlePointerUp}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                cycleMobileSheet();
              }
            }}
            style={{ touchAction: 'none' }}
            className="relative z-10 flex h-[54px] shrink-0 cursor-pointer select-none flex-col items-center justify-center border-b border-[var(--studio-border)] px-4"
          >
            <span className="mb-1.5 h-1 w-9 rounded-full bg-[var(--studio-border-strong)]" />
            <div className="flex w-full items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-serif-studio text-[14px] font-semibold text-[var(--studio-text)]">
                  {activeTabMeta.label} Controls
                </span>
                <span className="rounded-full bg-[var(--studio-surface-recessed)] px-2 py-0.5 font-mono text-[9.5px] uppercase text-[var(--studio-muted)]">
                  {mobileSheetSnap}
                </span>
              </div>
              <span className="flex items-center gap-1 text-[11px] text-[var(--studio-muted)]">
                {mobileSheetSnap === 'full' ? (
                  <ChevronDown strokeWidth={1.5} className="h-4 w-4" />
                ) : (
                  <ChevronUp strokeWidth={1.5} className="h-4 w-4" />
                )}
              </span>
            </div>
          </div>

          {/* Scrollable Sheet Body */}
          <div className="relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3.5">
            {state.activeTab === 'export' && result ? (
              <div className="space-y-4">
                <SegmentedControl<'controls' | 'recipe'>
                  size="sm"
                  value={mobileExportPane}
                  onChange={setMobileExportPane}
                  options={[
                    { value: 'controls', label: 'Export Files' },
                    { value: 'recipe', label: 'Pour Recipe' },
                  ]}
                />
                {mobileExportPane === 'controls' ? (
                  <ExportControls
                    state={state}
                    result={result}
                    preflight={preflight}
                    onApplyPreflightFix={store.applyPreflightFix}
                    onUpdatePour={store.updatePour}
                    onUpdateViewport={store.updateViewport}
                  />
                ) : (
                  <PourSheetView
                    sheet={result.pourSheet}
                    profile={state.profile}
                    mould={state.mould}
                    isLathe={isLathe}
                    compact
                  />
                )}
              </div>
            ) : (
              renderInspectorContent()
            )}
          </div>
        </section>

        {/* Mobile Fixed Thumb-Friendly Bottom Tab Bar (< 768px) */}
        <nav
          aria-label="Mobile workflow tabs"
          className="no-print fixed right-0 bottom-0 left-0 z-30 grid grid-cols-4 border-t border-[var(--studio-border-strong)] bg-[var(--studio-inspector)]/98 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = state.activeTab === tab.id;
            const tabSev = preflight.tabSeverity[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  store.setActiveTab(tab.id);
                  if (tab.id === 'export' && mobileSheetSnap === 'peek') {
                    setMobileSheetSnap('half');
                  }
                }}
                className={`relative flex h-[56px] flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition ${
                  active ? 'text-[var(--studio-accent)]' : 'text-[var(--studio-muted)]'
                }`}
              >
                {active && (
                  <span className="absolute top-0 h-[2px] w-10 rounded-full bg-[var(--studio-accent)]" />
                )}
                <span className="relative">
                  <Icon strokeWidth={active ? 1.9 : 1.5} className="h-[18px] w-[18px]" />
                  {tabSev !== 'ok' && (
                    <span
                      className={`absolute -top-0.5 -right-1 h-2 w-2 rounded-full ring-2 ring-[var(--studio-inspector)] ${
                        tabSev === 'blocker' ? 'bg-[var(--studio-danger)]' : 'bg-[var(--studio-amber)]'
                      }`}
                    />
                  )}
                </span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Floating Bottom-Right Progress & Dismissible Toasts */}
      <ToastBanner
        toasts={toasts}
        processingMessage={processingMessage}
        isBuilding={isBuilding}
      />

      {/* Studio Preflight Popover */}
      <PreflightPopover
        open={preflightOpen}
        report={preflight}
        onClose={() => setPreflightOpen(false)}
        onApplyFix={store.applyPreflightFix}
        onJumpToTab={store.setActiveTab}
      />

      {/* Shared Studio Shelf Drawer */}
      <StudioShelfModal
        open={shelfOpen}
        state={state}
        result={result}
        sidecarStatus={sidecarStatus}
        onClose={() => setShelfOpen(false)}
        onLoadRecord={handleLoadShelfRecord}
        onNotify={handleShelfNotify}
      />

      {/* Destructive Re-Split Confirmation Modal */}
      {pendingDestructive && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[var(--studio-backdrop-scrim)] p-4 backdrop-blur-sm">
          <div
            className="w-full max-w-md rounded-2xl border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-5"
            style={{ boxShadow: 'var(--studio-shadow-float)' }}
          >
            <div className="mb-2 flex items-center gap-2.5">
              <AlertTriangle strokeWidth={1.5} className="h-5 w-5 shrink-0 text-[var(--studio-accent)]" />
              <h3 className="font-serif-studio text-[17px] font-semibold text-[var(--studio-text)]">
                {pendingDestructive.title}
              </h3>
            </div>
            <p className="text-[12px] leading-relaxed text-[var(--studio-muted)]">
              {pendingDestructive.description}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={store.cancelDestructiveChange}
                className="rounded-lg border border-[var(--studio-border-strong)] px-3 py-1.5 text-[12px] font-medium text-[var(--studio-text-secondary)] transition hover:bg-[var(--studio-surface-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={store.confirmDestructiveChange}
                className="rounded-lg bg-[var(--studio-accent)] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--studio-accent-contrast)] transition hover:bg-[var(--studio-accent-hover)]"
              >
                Confirm Re-Split
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
