import { useMemo, useState } from 'react';
import {
  Archive,
  AlertTriangle,
  Box,
  CheckCircle2,
  Download,
  Info,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { packItemsOntoPlates } from '../../geometry/bedPacking';
import { buildClipFitCalibrationKit } from '../../geometry/clips';
import { export3MFPlates, exportBinarySTL, exportProjectZip } from '../../geometry/exporters';
import type { PreflightFixAction, StudioPreflightReport } from '../../geometry/preflight';
import { getManifold } from '../../kernel/manifold';
import {
  exportPourSheetHTML,
  formatPourSheetJson,
  formatPourSheetMarkdown,
} from '../../geometry/pourSheet';
import { serializeProject } from '../../state/useProjectStore';
import type {
  PourConfig,
  ProjectState,
  RawMeshZUp,
  StudioBuildResult,
  ViewportConfig,
} from '../../types/project';
import { AccordionSection } from '../ui/AccordionSection';
import { PrecisionSlider } from '../ui/PrecisionSlider';
import { SegmentedControl } from '../ui/SegmentedControl';

interface ExportControlsProps {
  state: ProjectState;
  result: StudioBuildResult | null;
  preflight: StudioPreflightReport;
  onApplyPreflightFix: (action: PreflightFixAction) => void;
  onUpdatePour: (patch: Partial<PourConfig>) => void;
  onUpdateViewport: (patch: Partial<ViewportConfig>) => void;
}

function downloadBytes(filename: string, bytes: Uint8Array, mime: string) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ExportControls({
  state,
  result,
  preflight,
  onApplyPreflightFix,
  onUpdatePour,
  onUpdateViewport,
}: ExportControlsProps) {
  const [exportError, setExportError] = useState<string | null>(null);

  const slug =
    state.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'slipcast';

  const canExport = Boolean(result && result.allExportsValid);
  const bedMm = state.caseConfig.bedPresetMm;
  const bedDepthMm = state.caseConfig.bedDepthMm ?? bedMm;

  const casePlatesPreview = useMemo(() => {
    if (!result) return [];
    return packItemsOntoPlates(
      result.casing.pieces.map((p) => ({
        id: p.id,
        name: p.name,
        widthMm: p.printFootprintMm[0],
        depthMm: p.printFootprintMm[1],
        heightMm: p.printFootprintMm[2],
      })),
      { bedWidthMm: bedMm, bedDepthMm, marginMm: 6, gapMm: 8, allowRotate90: true }
    );
  }, [result, bedMm, bedDepthMm]);

  const handleDownloadSTL = (mesh: RawMeshZUp, name: string, filename: string) => {
    try {
      setExportError(null);
      const bytes = exportBinarySTL(mesh, name);
      downloadBytes(filename, bytes, 'application/octet-stream');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownloadCasePlate3MF = (plateNumber?: number) => {
    if (!result) return;
    try {
      setExportError(null);
      const plates = export3MFPlates(
        result.casing.pieces.map((p) => ({ id: p.id, name: p.name, mesh: p.printMeshZUp })),
        {
          title: `${state.name} Case (Print These)`,
          bedWidthMm: bedMm,
          bedDepthMm,
          filenamePrefix: `${slug}_case`,
        }
      );
      if (plateNumber !== undefined) {
        const target = plates.find((p) => p.plateNumber === plateNumber);
        if (target) downloadBytes(target.filename, target.bytes, 'model/3mf');
      } else {
        for (const p of plates) {
          downloadBytes(p.filename, p.bytes, 'model/3mf');
        }
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownloadMouldReference3MF = () => {
    if (!result) return;
    try {
      setExportError(null);
      const plates = export3MFPlates(
        result.mould.pieces.map((p) => ({ id: p.id, name: p.name, mesh: p.rawMeshZUp })),
        {
          title: `${state.name} Plaster Mould (Reference Only)`,
          bedWidthMm: bedMm,
          bedDepthMm,
          filenamePrefix: `${slug}_mould_reference`,
        }
      );
      for (const p of plates) {
        downloadBytes(p.filename, p.bytes, 'model/3mf');
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownloadZip = () => {
    if (!result) return;
    try {
      setExportError(null);
      const bytes = exportProjectZip({
        mouldPieces: result.mould.pieces.map((p) => ({
          filename: p.filename,
          name: p.name,
          mesh: p.rawMeshZUp,
        })),
        casePieces: result.casing.pieces.map((p) => ({
          id: p.id,
          filename: p.filename,
          name: p.name,
          mesh: p.printMeshZUp,
        })),
        pourSheetMarkdown: formatPourSheetMarkdown(result.pourSheet),
        pourSheetHtml: exportPourSheetHTML(result.pourSheet, {
          profilePoints: state.profile.points,
          mould: state.mould,
          isLathe: (state.source?.kind ?? 'lathe') === 'lathe',
        }),
        pourSheetJson: formatPourSheetJson(result.pourSheet),
        projectJson: serializeProject(state),
        projectName: state.name,
        bedSizeMm: bedMm,
        bedDepthMm,
        include3mf: true,
      });
      downloadBytes(`${slug}_bundle.zip`, bytes, 'application/zip');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownloadClipFitTest = async () => {
    try {
      setExportError(null);
      const wasm = await getManifold();
      const kit = buildClipFitCalibrationKit(wasm);
      if (!kit.allValid) {
        setExportError('Clip fit calibration kit failed watertight validation.');
        return;
      }
      const plates = export3MFPlates(
        kit.pieces.map((p) => ({ id: p.id, name: p.name, mesh: p.rawMeshZUp })),
        {
          title: 'SlipCast C-Clip Fit Calibration Kit (0.15 / 0.20 / 0.25 mm)',
          bedWidthMm: bedMm,
          bedDepthMm,
          gapMm: 8,
          marginMm: 6,
          filenamePrefix: 'c_clip_fit_test',
        }
      );
      downloadBytes('c_clip_fit_test_plate_1.3mf', plates[0].bytes, 'model/3mf');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-0">
      {/* Preview group switcher */}
      <div className="pb-4">
        <SegmentedControl<'case' | 'mould'>
          value={state.viewport.exportPreviewGroup}
          onChange={(exportPreviewGroup) => onUpdateViewport({ exportPreviewGroup })}
          options={[
            { value: 'case', label: 'Case (Print)' },
            { value: 'mould', label: 'Mould (Ref)' },
          ]}
        />
      </div>

      {/* Print & Pour Preflight Summary Card (advises clearly, never hard-blocks valid meshes) */}
      <section className="space-y-2 border-t border-[var(--studio-border)] py-3">
        <div
          className={`rounded-lg border px-2.5 py-2 text-[11px] ${
            preflight.status === 'ready'
              ? 'border-[var(--studio-sage)]/30 bg-[var(--studio-sage-soft)]/70'
              : preflight.status === 'blocker'
                ? 'border-[var(--studio-danger)]/35 bg-[var(--studio-danger-soft)]/70'
                : 'border-[var(--studio-amber)]/35 bg-[var(--studio-amber-soft)]/70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--studio-text)]">
              {preflight.status === 'ready' ? (
                <CheckCircle2 strokeWidth={1.6} className="h-3.5 w-3.5 text-[var(--studio-sage)]" />
              ) : preflight.status === 'blocker' ? (
                <ShieldAlert strokeWidth={1.6} className="h-3.5 w-3.5 text-[var(--studio-danger)]" />
              ) : (
                <AlertTriangle strokeWidth={1.6} className="h-3.5 w-3.5 text-[var(--studio-amber)]" />
              )}
              <span>Print &amp; Pour Preflight</span>
            </div>
            <span className="font-mono text-[10px] tabular-nums text-[var(--studio-muted)]">
              {preflight.status === 'ready'
                ? 'All Clear'
                : `${preflight.blockerCount}B · ${preflight.cautionCount}C`}
            </span>
          </div>
          {preflight.checks.length > 0 && (
            <div className="mt-2 space-y-1.5">
              {preflight.checks.slice(0, 3).map((chk) => (
                <div key={chk.id} className="flex items-start justify-between gap-2 text-[10.5px]">
                  <span className="min-w-0 flex-1 text-[var(--studio-text-secondary)]">
                    {chk.title}
                  </span>
                  {chk.fixes?.[0] && (
                    <button
                      type="button"
                      onClick={() => onApplyPreflightFix(chk.fixes![0])}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--studio-text)] hover:border-[var(--studio-accent-ring)] hover:text-[var(--studio-accent)]"
                    >
                      <Wrench strokeWidth={1.5} className="h-2.5 w-2.5 text-[var(--studio-accent)]" />
                      Fix
                    </button>
                  )}
                </div>
              ))}
              {preflight.checks.length > 3 && (
                <div className="text-[10px] text-[var(--studio-muted)]">
                  +{preflight.checks.length - 3} more — open the top-bar Preflight pill for details.
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* PRINT THESE — Case Parts */}
      <section className="space-y-3 border-t border-[var(--studio-border)] py-3.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-text)] uppercase">
              Print These · Case Parts
            </div>
            <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[var(--studio-muted)]">
              {bedMm}×{bedDepthMm}mm · {casePlatesPreview.length} plate
              {casePlatesPreview.length === 1 ? '' : 's'}
              {(result?.casing.clipCount ?? 0) > 0
                ? ` · ${result!.casing.clipCount} clips`
                : ''}
            </div>
          </div>
          {canExport ? (
            <span className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--studio-sage-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--studio-sage-text)] ring-1 ring-[var(--studio-sage)]/30">
              <CheckCircle2 strokeWidth={1.5} className="h-3 w-3" /> Valid
            </span>
          ) : (
            <span className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--studio-danger-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--studio-danger-text)] ring-1 ring-[var(--studio-danger)]/30">
              <ShieldAlert strokeWidth={1.5} className="h-3 w-3" /> Blocked
            </span>
          )}
        </div>

        {casePlatesPreview.length <= 1 ? (
          <button
            type="button"
            disabled={!canExport}
            onClick={() => handleDownloadCasePlate3MF(1)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--studio-accent)] px-3 py-2 text-[12px] font-semibold text-[var(--studio-accent-contrast)] transition hover:bg-[var(--studio-accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Box strokeWidth={1.5} className="h-3.5 w-3.5" /> Download Case 3MF (Plate 1)
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {casePlatesPreview.map((pl) => (
              <button
                key={pl.plateNumber}
                type="button"
                disabled={!canExport}
                onClick={() => handleDownloadCasePlate3MF(pl.plateNumber)}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-[var(--studio-accent)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--studio-accent-contrast)] transition hover:bg-[var(--studio-accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Box strokeWidth={1.5} className="h-3.5 w-3.5" /> Plate {pl.plateNumber} (
                {pl.placements.length})
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          disabled={!canExport}
          onClick={handleDownloadZip}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--studio-text)] transition hover:bg-[var(--studio-surface-hover)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Archive strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-sage)]" /> Download
          Full ZIP Bundle
        </button>

        {result && (
          <div className="divide-y divide-[var(--studio-divider-subtle)] border-y border-[var(--studio-border)]">
            {result.casing.pieces
              .filter((p) => p.role !== 'c-clip')
              .map((p) => (
                <ExportRow
                  key={p.id}
                  name={p.name}
                  meta={`${p.printOrientation === 'flat' ? 'Flat' : 'Upright'} · ${p.printFootprintMm[0].toFixed(0)}×${p.printFootprintMm[1].toFixed(0)}×${p.printFootprintMm[2].toFixed(0)}mm · bnd:${p.printValidation.boundaryEdges} nm:${p.printValidation.nonManifoldEdges}`}
                  valid={p.printValidation.isValid}
                  onDownload={() => handleDownloadSTL(p.printMeshZUp, p.name, p.filename)}
                />
              ))}
            {(() => {
              const clips = result.casing.pieces.filter((p) => p.role === 'c-clip');
              if (clips.length === 0) return null;
              const sample = clips[0];
              return (
                <ExportRow
                  key="universal-c-clips"
                  name={`Universal C-Clip (×${clips.length} in 3MF)`}
                  meta={`Flat · ${sample.printFootprintMm[0].toFixed(1)}×${sample.printFootprintMm[1].toFixed(1)}×${sample.printFootprintMm[2].toFixed(1)}mm · bnd:${sample.printValidation.boundaryEdges} nm:${sample.printValidation.nonManifoldEdges}`}
                  valid={clips.every((c) => c.printValidation.isValid)}
                  onDownload={() =>
                    handleDownloadSTL(sample.printMeshZUp, 'Universal C-Clip', sample.filename)
                  }
                />
              );
            })()}
          </div>
        )}
      </section>

      {/* Plaster Mixing Formula */}
      <section className="space-y-3 border-t border-[var(--studio-border)] py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
            Plaster Mixing Formula
          </div>
          <span className="font-mono text-[10px] tabular-nums text-[var(--studio-muted)]">
            {state.pour.plasterParts}:{state.pour.waterParts}
          </span>
        </div>

        <PrecisionSlider
          compact
          label="Water per 100 Plaster"
          value={
            state.pour.plasterParts > 0
              ? Math.round((state.pour.waterParts / state.pour.plasterParts) * 100)
              : 70
          }
          min={45}
          max={100}
          step={1}
          unit=" pts"
          safeRange={[62, 80]}
          recommendedValue={70}
          helpText="Standard Pottery Plaster #1 ratio is 100 parts dry plaster to 70 parts cool water by weight. Lower water sets harder/denser and absorbs slower; higher water dries weak and chalky."
          outOfRangeHint={{
            low: 'Under 62 pts sets very fast and dense.',
            high: 'Over 80 pts casts soft, chalky plaster.',
          }}
          onChange={(waterPer100) =>
            onUpdatePour({
              plasterParts: 100,
              waterParts: waterPer100,
            })
          }
        />

        <PrecisionSlider
          compact
          label="Pour Waste Margin"
          value={state.pour.wastePercent}
          min={0}
          max={35}
          step={1}
          unit="%"
          safeRange={[10, 20]}
          recommendedValue={10}
          helpText="Extra slurry added to cover mixing bucket coating, stirring cup residue, and topping off seams so you never run short mid-pour."
          outOfRangeHint={{
            low: 'Under 10% risks running short mid-pour.',
            high: 'Over 20% creates unnecessary leftover plaster.',
          }}
          onChange={(wastePercent) => onUpdatePour({ wastePercent })}
        />

        <div className="grid grid-cols-2 gap-2 pt-0.5">
          <label className="space-y-1">
            <span className="text-[9.5px] text-[var(--studio-dim)] uppercase">Plaster Parts</span>
            <input
              type="number"
              min={50}
              max={200}
              value={state.pour.plasterParts}
              onChange={(e) =>
                onUpdatePour({ plasterParts: Math.max(1, Number(e.target.value)) })
              }
              className="studio-num w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] px-2 py-1 font-mono text-[11px] text-[var(--studio-text)] focus:border-[var(--studio-accent-ring)] focus:outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[9.5px] text-[var(--studio-dim)] uppercase">Water Parts</span>
            <input
              type="number"
              min={30}
              max={150}
              value={state.pour.waterParts}
              onChange={(e) =>
                onUpdatePour({ waterParts: Math.max(1, Number(e.target.value)) })
              }
              className="studio-num w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] px-2 py-1 font-mono text-[11px] text-[var(--studio-text)] focus:border-[var(--studio-accent-ring)] focus:outline-none"
            />
          </label>
        </div>
      </section>

      {/* Calibration & Test Prints */}
      <AccordionSection title="Calibration & Test Prints" defaultOpen={false}>
        <p className="text-[11px] leading-relaxed text-[var(--studio-muted)]">
          Short 28 mm flange stub + three C-clips (0.15 / 0.20 / 0.25 mm) with 1, 2, or 3 top-face dots.
        </p>
        <button
          type="button"
          onClick={() => void handleDownloadClipFitTest()}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--studio-text)] transition hover:border-[var(--studio-accent-ring)] hover:bg-[var(--studio-surface-hover)]"
        >
          <Box strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-accent)]" /> Clip Fit Test (.3MF)
        </button>
      </AccordionSection>

      {/* REFERENCE ONLY — Plaster Mould Preview (collapsible) */}
      <AccordionSection title="Reference Only · Plaster Mould" defaultOpen={false}>
        <div className="flex items-start gap-1.5 text-[11px] text-[var(--studio-muted)]">
          <Info strokeWidth={1.5} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-dim)]" />
          <span>Cured plaster geometry cast inside the case above — do not 3D print directly.</span>
        </div>

        <button
          type="button"
          disabled={!canExport}
          onClick={handleDownloadMouldReference3MF}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--studio-text-secondary)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Box strokeWidth={1.5} className="h-3.5 w-3.5" /> Download Mould Reference 3MF
        </button>

        {result && (
          <div className="divide-y divide-[var(--studio-divider-subtle)] border-y border-[var(--studio-border)]">
            {result.mould.pieces.map((p) => (
              <ExportRow
                key={p.id}
                name={p.name}
                meta={`${p.validation.triangleCount.toLocaleString()} tris · bnd:${p.validation.boundaryEdges} nm:${p.validation.nonManifoldEdges}`}
                valid={p.validation.isValid}
                onDownload={() => handleDownloadSTL(p.rawMeshZUp, p.name, p.filename)}
              />
            ))}
          </div>
        )}
      </AccordionSection>

      {exportError && (
        <div className="mt-2 rounded-lg border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-soft)] px-3 py-2 text-[11px] text-[var(--studio-danger-text)]">
          {exportError}
        </div>
      )}
    </div>
  );
}

function ExportRow({
  name,
  meta,
  valid,
  onDownload,
}: {
  name: string;
  meta: string;
  valid: boolean;
  onDownload: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-2 text-[11px]">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          {valid ? (
            <CheckCircle2 strokeWidth={1.5} className="h-3 w-3 shrink-0 text-[var(--studio-sage)]" />
          ) : (
            <ShieldAlert strokeWidth={1.5} className="h-3 w-3 shrink-0 text-[var(--studio-danger)]" />
          )}
          <span className="truncate font-medium text-[var(--studio-text)]">{name}</span>
        </div>
        <div className="pl-[18px] font-mono text-[9px] tabular-nums text-[var(--studio-dim)]">
          {meta}
        </div>
      </div>
      <button
        type="button"
        disabled={!valid}
        onClick={onDownload}
        className="flex shrink-0 items-center gap-1 rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2 py-1 text-[10px] font-medium text-[var(--studio-text-secondary)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Download strokeWidth={1.5} className="h-2.5 w-2.5" /> STL
      </button>
    </div>
  );
}
