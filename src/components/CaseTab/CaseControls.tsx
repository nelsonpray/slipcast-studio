import { useState } from 'react';
import { AlertCircle, AlertTriangle, Box, CheckCircle2, RotateCcw, Scissors } from 'lucide-react';
import { buildClipFitCalibrationKit, DEFAULT_CLIP_CLEARANCE_MM } from '../../geometry/clips';
import { export3MFPlates } from '../../geometry/exporters';
import { getManifold } from '../../kernel/manifold';
import { BED_PRESET_OPTIONS, type CaseConfig, type StudioBuildResult } from '../../types/project';
import { AccordionSection } from '../ui/AccordionSection';
import { PrecisionSlider } from '../ui/PrecisionSlider';
import { ToggleSwitch } from '../ui/ToggleSwitch';

interface CaseControlsProps {
  caseConfig: CaseConfig;
  partCount: number;
  result: StudioBuildResult | null;
  onUpdateCase: (patch: Partial<CaseConfig>) => void;
  onResetCaseDefaults: () => void;
}

export function CaseControls({
  caseConfig,
  partCount,
  result,
  onUpdateCase,
  onResetCaseDefaults,
}: CaseControlsProps) {
  const [fitTestMsg, setFitTestMsg] = useState<string | null>(null);
  const nozzleWalls = Math.round(caseConfig.caseWallMm / caseConfig.nozzleMm);
  const bedW = caseConfig.bedPresetMm;
  const bedD = caseConfig.bedDepthMm ?? caseConfig.bedPresetMm;

  const handleDownloadClipFitTest = async () => {
    try {
      setFitTestMsg(null);
      const wasm = await getManifold();
      const kit = buildClipFitCalibrationKit(wasm);
      if (!kit.allValid) {
        setFitTestMsg('Calibration kit validation failed.');
        return;
      }
      const plates = export3MFPlates(
        kit.pieces.map((p) => ({ id: p.id, name: p.name, mesh: p.rawMeshZUp })),
        {
          title: 'SlipCast C-Clip Fit Calibration Kit (0.15 / 0.20 / 0.25 mm)',
          bedWidthMm: bedW,
          bedDepthMm: bedD,
          gapMm: 8,
          marginMm: 6,
          filenamePrefix: 'c_clip_fit_test',
        }
      );
      const bytes = plates[0].bytes;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: 'model/3mf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'c_clip_fit_test_plate_1.3mf';
      a.click();
      URL.revokeObjectURL(url);
      setFitTestMsg('Downloaded 4-part kit (1/2/3 top dots)');
    } catch (err) {
      setFitTestMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const sidePieces =
    result?.casing.pieces.filter((p) => p.group === 'side-case' && p.role !== 'c-clip') ?? [];
  const basePieces =
    result?.casing.pieces.filter((p) => p.group === 'base-case' && p.role !== 'c-clip') ?? [];
  const planarAPieces =
    result?.casing.pieces.filter((p) => p.group === 'planar-half-a' && p.role !== 'c-clip') ?? [];
  const planarBPieces =
    result?.casing.pieces.filter((p) => p.group === 'planar-half-b' && p.role !== 'c-clip') ?? [];
  const clipPieces = result?.casing.pieces.filter((p) => p.role === 'c-clip') ?? [];
  const totalClips = result?.casing.clipCount ?? clipPieces.length;

  return (
    <div className="space-y-0">
      {/* Printer Bed Preset */}
      <section className="space-y-2.5 pb-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
            Printer Bed
          </span>
          <span className="font-mono text-[10px] font-medium tabular-nums text-[var(--studio-sage-text)]">
            Usable {bedW - 12}×{bedD - 12} mm
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {BED_PRESET_OPTIONS.map((opt) => {
            const active = bedW === opt.widthMm && bedD === opt.depthMm;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  onUpdateCase({
                    bedPresetMm: opt.widthMm as CaseConfig['bedPresetMm'],
                    bedDepthMm: opt.depthMm,
                  })
                }
                className={`rounded-lg border py-1.5 font-mono text-[10px] tabular-nums transition ${
                  active
                    ? 'border-[var(--studio-accent-ring)] bg-[var(--studio-accent-soft)] font-semibold text-[var(--studio-text)] ring-1 ring-[var(--studio-accent-ring)]'
                    : 'border-[var(--studio-border)] bg-[var(--studio-surface)]/70 text-[var(--studio-muted)] hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-surface)] hover:text-[var(--studio-text)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Print-Ready Case Pieces Inventory */}
      <section className="space-y-3 border-t border-[var(--studio-border)] py-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
            Case Pieces
          </span>
          <div className="flex items-center gap-1.5">
            {result && (
              <span className="rounded-full border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2 py-0.5 font-mono text-[10px] tabular-nums text-[var(--studio-text-secondary)]">
                {result.casing.bedPackingPlatesCount} plate
                {result.casing.bedPackingPlatesCount === 1 ? '' : 's'}
              </span>
            )}
            {totalClips > 0 && (
              <span className="rounded-full border border-[var(--studio-border)] bg-[#2B2F37] px-2 py-0.5 font-mono text-[10px] tabular-nums text-[#F2ECE3]">
                {totalClips} clips
              </span>
            )}
            {result && result.casing.dovetailSplitCount > 0 && (
              <span className="flex items-center gap-1 rounded-full bg-[var(--studio-amber-soft)] px-2 py-0.5 text-[10px] text-[var(--studio-amber-text)]">
                <Scissors strokeWidth={1.5} className="h-2.5 w-2.5" />
                {result.casing.dovetailSplitCount}
              </span>
            )}
          </div>
        </div>

        {result?.vessel.modifierWarning && (
          <div className="flex items-start gap-2 rounded-lg border border-[var(--studio-amber)]/30 bg-[var(--studio-amber-soft)] px-2.5 py-2 text-[11px] text-[var(--studio-amber-text)]">
            <AlertTriangle strokeWidth={1.5} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-amber)]" />
            <span>{result.vessel.modifierWarning}</span>
          </div>
        )}

        {sidePieces.length > 0 && (
          <PieceGroup
            label={`Reusable Side Case · Pour ${partCount}×`}
            dotColor="bg-[#4E728E]"
            pieces={sidePieces}
          />
        )}

        {basePieces.length > 0 && (
          <PieceGroup
            label="Base Case · Pour 1×"
            dotColor="bg-[#64708C]"
            pieces={basePieces}
          />
        )}

        {planarAPieces.length > 0 && (
          <PieceGroup
            label="Planar Box A · Fused Plate"
            dotColor="bg-[#4E728E]"
            pieces={planarAPieces}
          />
        )}

        {planarBPieces.length > 0 && (
          <PieceGroup
            label="Planar Box B · Fused Plate"
            dotColor="bg-[#64708C]"
            pieces={planarBPieces}
          />
        )}

        {clipPieces.length > 0 && (
          <div className="space-y-1 pt-1">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.07em] text-[var(--studio-dim)] uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-[#2B2F37] ring-1 ring-[var(--studio-border-strong)]" />
              Hardware-Free Fasteners
            </div>
            <div className="divide-y divide-[var(--studio-divider-subtle)] border-y border-[var(--studio-border)]">
              <PieceRow
                piece={{
                  ...clipPieces[0],
                  name: `Universal C-Clips (×${totalClips})`,
                }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Progressive Disclosure: Print Tolerances & Advanced */}
      <AccordionSection
        title="Print Tolerances & Advanced"
        defaultOpen={false}
        rightSlot={
          <button
            type="button"
            onClick={onResetCaseDefaults}
            title="Restore workshop-safe case tolerances without changing vessel or bed size"
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-accent)]"
          >
            <RotateCcw strokeWidth={1.5} className="h-3 w-3" /> Safe Defaults
          </button>
        }
      >
        <PrecisionSlider
          label="Case Wall Thickness"
          value={caseConfig.caseWallMm}
          min={1.6}
          max={4.8}
          step={0.4}
          precision={1}
          displaySuffix={`mm (${nozzleWalls}×${caseConfig.nozzleMm})`}
          safeRange={[2.0, 4.0]}
          recommendedValue={2.4}
          helpText="Thickness of the printed outer cottle shell holding liquid plaster. 2.4 mm (6 perimeters at 0.4 mm) stays rigid against hydrostatic load."
          outOfRangeHint={{
            low: 'Under 2.0 mm may flex and leak wet plaster.',
            high: 'Over 4.0 mm adds print time and filament.',
          }}
          onChange={(v) => onUpdateCase({ caseWallMm: v })}
        />
        <PrecisionSlider
          label="Stiffening Ribs"
          value={caseConfig.ribCount}
          min={0}
          max={8}
          step={1}
          helpText="Vertical exterior fins that prevent tall cottle walls from bowing outward while plaster is still liquid."
          onChange={(v) => onUpdateCase({ ribCount: v })}
        />
        <PrecisionSlider
          label="Clip Clearance"
          value={caseConfig.clipClearanceMm ?? DEFAULT_CLIP_CLEARANCE_MM}
          min={0.1}
          max={0.4}
          step={0.05}
          unit="mm"
          precision={2}
          safeRange={[0.12, 0.28]}
          recommendedValue={0.15}
          helpText="Internal fit gap on universal hardware-free C-clips. 0.15 mm is the printer-validated Dot 1 fit; run the ~10 min Clip Fit Test if changing filament."
          outOfRangeHint={{
            low: 'Very tight — clips may crack on assembly.',
            high: 'Loose fit — seams may weep wet plaster.',
          }}
          onChange={(v) => onUpdateCase({ clipClearanceMm: v })}
        />
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => void handleDownloadClipFitTest()}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--studio-text)] transition hover:border-[var(--studio-accent-ring)] hover:bg-[var(--studio-surface-hover)]"
          >
            <Box strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-accent)]" />
            Clip Fit Test (.3MF) · ~10 min
          </button>
          {fitTestMsg && (
            <div className="text-[10px] text-[var(--studio-sage-text)]">{fitTestMsg}</div>
          )}
        </div>
        <PrecisionSlider
          label="Slide-Rail Clearance"
          value={caseConfig.railClearanceMm}
          min={0.1}
          max={0.8}
          step={0.05}
          unit="mm"
          precision={2}
          safeRange={[0.15, 0.45]}
          recommendedValue={0.3}
          helpText="Gap between the outer cottle wall and sliding parting rails so rails release cleanly without leaving gaps for liquid plaster to leak."
          outOfRangeHint={{
            low: 'Under 0.15 mm can bind during demoulding.',
            high: 'Over 0.45 mm risks wet plaster seam leaks.',
          }}
          onChange={(v) => onUpdateCase({ railClearanceMm: v })}
        />
        <PrecisionSlider
          label="Dovetail Clearance"
          value={caseConfig.dovetailClearanceMm}
          min={0.1}
          max={0.6}
          step={0.05}
          unit="mm"
          precision={2}
          safeRange={[0.15, 0.35]}
          recommendedValue={0.25}
          helpText="Clearance on interlocking dovetail joints when oversized casing walls are split across multiple printer bed plates."
          outOfRangeHint={{
            low: 'Under 0.15 mm may require filing to slide together.',
            high: 'Over 0.35 mm leaves loose play at the split joint.',
          }}
          onChange={(v) => onUpdateCase({ dovetailClearanceMm: v })}
        />
        <ToggleSwitch
          label="Auto dovetail-split oversized parts"
          checked={caseConfig.autoDovetailSplit}
          onChange={(checked) => onUpdateCase({ autoDovetailSplit: checked })}
        />
      </AccordionSection>
    </div>
  );
}

function PieceGroup({
  label,
  dotColor,
  pieces,
}: {
  label: string;
  dotColor: string;
  pieces: {
    id: string;
    name: string;
    printFootprintMm: [number, number, number];
    printOrientation: 'flat' | 'upright';
    hasInverseKeys?: boolean;
    fitsBed: boolean;
    wasDovetailSplit: boolean;
  }[];
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.07em] text-[var(--studio-muted)] uppercase">
        <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
        {label}
      </div>
      <div className="divide-y divide-[var(--studio-divider-subtle)] border-y border-[var(--studio-border)]">
        {pieces.map((p) => (
          <PieceRow key={p.id} piece={p} />
        ))}
      </div>
    </div>
  );
}

function PieceRow({
  piece,
}: {
  piece: {
    name: string;
    printFootprintMm: [number, number, number];
    printOrientation: 'flat' | 'upright';
    hasInverseKeys?: boolean;
    fitsBed: boolean;
    wasDovetailSplit: boolean;
  };
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-2 text-[11px]">
      <div className="min-w-0">
        <div className="truncate font-medium text-[var(--studio-text)]">{piece.name}</div>
        <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[var(--studio-dim)]">
          {piece.printFootprintMm[0].toFixed(0)}×{piece.printFootprintMm[1].toFixed(0)}×
          {piece.printFootprintMm[2].toFixed(0)} mm ·{' '}
          <span className="text-[var(--studio-muted)]">
            {piece.printOrientation === 'flat' ? 'Flat' : 'Upright'}
          </span>
          {piece.hasInverseKeys ? (
            <span className="text-[var(--studio-accent)]"> · Inverse keys</span>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {piece.wasDovetailSplit && (
          <span className="rounded bg-[var(--studio-amber-soft)] px-1.5 py-0.5 text-[9px] font-medium text-[var(--studio-amber-text)]">
            Dovetail
          </span>
        )}
        {piece.fitsBed ? (
          <CheckCircle2 strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-sage)]" />
        ) : (
          <AlertCircle strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-danger)]" />
        )}
      </div>
    </div>
  );
}
