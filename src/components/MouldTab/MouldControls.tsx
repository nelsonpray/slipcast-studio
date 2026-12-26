import { useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Compass,
  RotateCcw,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import type { CavityDraftReport } from '../../geometry/draftMetrics';
import type { PreflightFixAction, StudioPreflightReport } from '../../geometry/preflight';
import type { MouldConfig, SplitMode, StudioBuildResult, ViewportConfig } from '../../types/project';
import { AccordionSection } from '../ui/AccordionSection';
import { PrecisionSlider } from '../ui/PrecisionSlider';
import { SegmentedControl } from '../ui/SegmentedControl';
import { ToggleSwitch } from '../ui/ToggleSwitch';

interface MouldControlsProps {
  mould: MouldConfig;
  viewport: ViewportConfig;
  result: StudioBuildResult | null;
  draftReport: CavityDraftReport | null;
  preflight: StudioPreflightReport;
  onUpdateMould: (patch: Partial<MouldConfig>) => void;
  onUpdateViewport: (patch: Partial<ViewportConfig>) => void;
  onApplyPreflightFix: (action: PreflightFixAction) => void;
  onResetMouldDefaults: () => void;
  onRequestPartCountChange: (count: number) => void;
  onRequestSplitModeChange: (mode: SplitMode) => void;
  onRequestToggleBase: (includeBase: boolean) => void;
}

const THRESHOLD_PRESETS: Array<{ deg: number; label: string }> = [
  { deg: 2, label: '2° Sanded' },
  { deg: 3, label: '3° Standard' },
  { deg: 5, label: '5° Raw 0.24mm' },
];

export function MouldControls({
  mould,
  viewport,
  result: _result,
  draftReport,
  preflight,
  onUpdateMould,
  onUpdateViewport,
  onApplyPreflightFix,
  onResetMouldDefaults,
  onRequestPartCountChange,
  onRequestSplitModeChange,
  onRequestToggleBase,
}: MouldControlsProps) {
  const [colorsOpen, setColorsOpen] = useState(false);
  const splitMode = mould.splitMode ?? 'radial';

  const topMouldCheck =
    preflight.checks.find((c) => c.tab === 'mould' && c.severity === 'blocker') ??
    preflight.checks.find((c) => c.tab === 'mould' && (c.id === 'mould-undercut-sliver' || c.id === 'mould-high-tight-draft'));

  return (
    <div className="space-y-0">
      {/* Split Mode & Topology */}
      <section className="space-y-3 pb-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
            Split Topology
          </span>
          <span className="flex items-center gap-1 text-[10px] font-medium text-[var(--studio-amber)]">
            <AlertTriangle strokeWidth={1.5} className="h-3 w-3" /> Re-split confirms
          </span>
        </div>

        <SegmentedControl<SplitMode>
          value={splitMode}
          onChange={onRequestSplitModeChange}
          options={[
            { value: 'radial', label: 'Radial N-Part' },
            { value: 'planar_2part', label: 'Planar 2-Part' },
          ]}
        />

        {splitMode === 'radial' ? (
          <div className="space-y-3 pt-1">
            <SegmentedControl<string>
              size="sm"
              value={String(mould.partCount)}
              onChange={(val) => onRequestPartCountChange(Number(val))}
              options={[
                { value: '1', label: '1-Part' },
                { value: '2', label: '2-Part' },
                { value: '3', label: '3-Part' },
                { value: '4', label: '4-Part' },
              ]}
            />
            {mould.partCount >= 2 && (
              <ToggleSwitch
                label="Separate bottom base piece"
                checked={mould.includeBase}
                onChange={onRequestToggleBase}
              />
            )}
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            <p className="text-[11px] text-[var(--studio-muted)]">
              Interactive parting plane for asymmetric, sculpted, or origami vessels.
            </p>
            <PrecisionSlider
              label="Parting Plane Angle"
              value={mould.partingPlaneAngleDeg ?? 0}
              min={-180}
              max={180}
              step={5}
              unit="°"
              helpText="Rotates the flat parting cut around the vessel axis so seams sit cleanly along corners or handle planes."
              onChange={(v) => onUpdateMould({ partingPlaneAngleDeg: v })}
            />
            <PrecisionSlider
              label="Parting Plane Offset"
              value={mould.partingPlaneOffsetMm ?? 0}
              min={-30}
              max={30}
              step={1}
              unit="mm"
              helpText="Shifts the flat parting cut off-center if your vessel protrudes further on one side."
              onChange={(v) => onUpdateMould({ partingPlaneOffsetMm: v })}
            />
          </div>
        )}
      </section>

      {/* Plaster Jacket & Tapered Slip Well */}
      <section className="space-y-3 border-t border-[var(--studio-border)] py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
            Plaster Jacket &amp; Slip Well
          </div>
          <button
            type="button"
            onClick={onResetMouldDefaults}
            title="Restore workshop-safe mould settings without changing vessel shape"
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-accent)]"
          >
            <RotateCcw strokeWidth={1.5} className="h-3 w-3" /> Safe Defaults
          </button>
        </div>

        <PrecisionSlider
          label="Wall Thickness"
          value={mould.wallThicknessMm}
          min={16}
          max={48}
          step={1}
          unit="mm"
          safeRange={[22, 40]}
          recommendedValue={28}
          helpText="Minimum thickness of solid plaster outside the widest point of your vessel. 22–40 mm absorbs slip evenly and resists cracking during strapping."
          outOfRangeHint={{
            low: 'Under 22 mm saturates quickly and can crack.',
            high: 'Over 40 mm gets heavy and dries slowly.',
          }}
          onChange={(v) => onUpdateMould({ wallThicknessMm: v })}
        />
        <PrecisionSlider
          label="Base Thickness"
          value={mould.baseThicknessMm}
          min={14}
          max={42}
          step={1}
          unit="mm"
          safeRange={[20, 36]}
          recommendedValue={24}
          helpText="Plaster slab thickness under the vessel foot. It carries the weight of wet slip and mould walls during pouring."
          outOfRangeHint={{
            low: 'Under 20 mm risks hairline base cracks.',
            high: 'Over 36 mm adds excess weight and cure time.',
          }}
          onChange={(v) => onUpdateMould({ baseThicknessMm: v })}
        />
        <div className="grid grid-cols-2 gap-3 pt-1">
          <PrecisionSlider
            compact
            label="Spare Height"
            value={mould.spareHeightMm}
            min={0}
            max={50}
            step={1}
            unit="mm"
            safeRange={[18, 35]}
            recommendedValue={25}
            helpText="Extra flared pouring collar above the drinking rim so wet slip shrinks down inside the spare instead of below your finished rim."
            outOfRangeHint={{
              low: 'Too shallow — slip may drop below rim.',
              high: 'Tall spares waste slip and plaster.',
            }}
            onChange={(v) => onUpdateMould({ spareHeightMm: v })}
          />
          <PrecisionSlider
            compact
            label="Spare Taper"
            value={mould.spareTaperDeg}
            min={0}
            max={25}
            step={1}
            unit="°"
            safeRange={[5, 12]}
            recommendedValue={8}
            helpText="Outward flare on the pouring collar so leather-hard clay trims and releases cleanly from the top of the mould."
            outOfRangeHint={{
              low: 'Nearly vertical — harder to trim & pull.',
              high: 'Wide flare enlarges outer mould diameter.',
            }}
            onChange={(v) => onUpdateMould({ spareTaperDeg: v })}
          />
        </div>
      </section>

      {/* Progressive Disclosure: Draft Analysis & Pull Vectors (ON by default) */}
      <AccordionSection
        title="Draft Analysis & Pull Vectors"
        defaultOpen={true}
        rightSlot={
          <ToggleSwitch
            checked={viewport.showDraftHeatmap}
            onChange={(checked) => onUpdateViewport({ showDraftHeatmap: checked })}
          />
        }
      >
        {/* Quantified Cavity-Only Release Bar */}
        {draftReport && (
          <div className="space-y-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)]/75 p-2.5">
            <div className="flex items-center justify-between gap-2 text-[10.5px]">
              <span className="font-semibold text-[var(--studio-text)]">Cavity Release</span>
              {draftReport.undercutAreaMm2 > 0.5 ? (
                <span className="rounded-full bg-[var(--studio-danger-soft)] px-2 py-0.5 font-mono text-[9.5px] font-medium tabular-nums text-[var(--studio-danger-text)]">
                  {draftReport.undercutAreaMm2.toFixed(0)} mm² lock
                </span>
              ) : (
                <span className="rounded-full bg-[var(--studio-sage-soft)] px-2 py-0.5 text-[9.5px] font-medium text-[var(--studio-sage-text)]">
                  Clean pull
                </span>
              )}
            </div>

            {/* 3-Segment Horizontal Bar */}
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--studio-track)]">
              {draftReport.clearPct > 0.1 && (
                <div
                  className="bg-emerald-500 transition-all duration-200"
                  style={{ width: `${draftReport.clearPct}%` }}
                  title={`Clear release: ${draftReport.clearPct.toFixed(1)}%`}
                />
              )}
              {draftReport.tightPct > 0.1 && (
                <div
                  className="bg-amber-500 transition-all duration-200"
                  style={{ width: `${draftReport.tightPct}%` }}
                  title={`Tight draft: ${draftReport.tightPct.toFixed(1)}%`}
                />
              )}
              {draftReport.undercutPct > 0.1 && (
                <div
                  className="bg-red-500 transition-all duration-200"
                  style={{ width: `${draftReport.undercutPct}%` }}
                  title={`Undercut lock: ${draftReport.undercutPct.toFixed(1)}%`}
                />
              )}
            </div>

            <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-[var(--studio-muted)]">
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {draftReport.clearPct.toFixed(0)}% Clear
              </span>
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                {draftReport.tightPct.toFixed(0)}% Tight
              </span>
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                {draftReport.undercutPct.toFixed(1)}% Lock
              </span>
            </div>

            {/* Expandable Plain-English Colour Guide */}
            <button
              type="button"
              onClick={() => setColorsOpen((v) => !v)}
              className="flex w-full items-center gap-1 pt-0.5 text-left text-[10px] font-medium text-[var(--studio-accent)] hover:underline"
            >
              <ChevronRight
                strokeWidth={1.6}
                className={`h-3 w-3 transition-transform ${colorsOpen ? 'rotate-90' : ''}`}
              />
              <span>What these colours mean</span>
            </button>

            {colorsOpen && (
              <div className="space-y-1.5 border-t border-[var(--studio-border)] pt-2 text-[10.5px] leading-snug text-[var(--studio-text-secondary)]">
                <div className="flex items-start gap-2">
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-sm bg-emerald-500" />
                  <span>
                    <strong>Clear Release (≥ {mould.tightDraftDeg}°):</strong> Plaster slopes smoothly away from the clay and releases cleanly.
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-sm bg-amber-500" />
                  <span>
                    <strong>Tight (0–{mould.tightDraftDeg}°):</strong> Near-vertical wall where FDM layer lines add friction — sand/prime printed positives or add extra mould soap.
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-sm bg-red-500" />
                  <span>
                    <strong>Undercut (&lt; 0°):</strong> Surface hooks behind solid plaster and mechanically locks the piece. Add mould parts, feather seams, or switch to Planar 2-Part.
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Top Actionable Inline Banner */}
        {topMouldCheck && (
          <div
            className={`space-y-1.5 rounded-lg border px-2.5 py-2 text-[11px] ${
              topMouldCheck.severity === 'blocker'
                ? 'border-[var(--studio-danger)]/35 bg-[var(--studio-danger-soft)]/80 text-[var(--studio-danger-text)]'
                : 'border-[var(--studio-amber)]/35 bg-[var(--studio-amber-soft)]/80 text-[var(--studio-amber-text)]'
            }`}
          >
            <div className="flex items-start gap-1.5">
              {topMouldCheck.severity === 'blocker' ? (
                <ShieldAlert strokeWidth={1.6} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-danger)]" />
              ) : (
                <AlertTriangle strokeWidth={1.6} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-amber)]" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-semibold leading-snug text-[var(--studio-text)]">
                  {topMouldCheck.title}
                </div>
                <p className="mt-0.5 text-[10.5px] leading-snug text-[var(--studio-text-secondary)]">
                  {topMouldCheck.explanation}
                </p>
              </div>
            </div>
            {topMouldCheck.fixes && topMouldCheck.fixes.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pl-5">
                {topMouldCheck.fixes.slice(0, 2).map((fix, idx) => (
                  <button
                    key={`${topMouldCheck.id}-mfix-${idx}`}
                    type="button"
                    onClick={() => onApplyPreflightFix(fix)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--studio-text)] transition hover:border-[var(--studio-accent-ring)] hover:text-[var(--studio-accent)]"
                  >
                    <Wrench strokeWidth={1.5} className="h-2.5 w-2.5 text-[var(--studio-accent)]" />
                    {fix.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Quick Draft Threshold Presets */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1">
            {THRESHOLD_PRESETS.map((tp) => {
              const active = Math.abs(mould.tightDraftDeg - tp.deg) < 0.05;
              return (
                <button
                  key={tp.deg}
                  type="button"
                  onClick={() => onUpdateMould({ tightDraftDeg: tp.deg })}
                  className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                    active
                      ? 'border-[var(--studio-accent-ring)] bg-[var(--studio-accent-soft)] text-[var(--studio-accent)]'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)] hover:border-[var(--studio-border-strong)] hover:text-[var(--studio-text)]'
                  }`}
                >
                  {tp.label}
                </button>
              );
            })}
          </div>

          <PrecisionSlider
            label="Tight Draft Threshold"
            value={mould.tightDraftDeg}
            min={1}
            max={10}
            step={0.5}
            unit="°"
            precision={1}
            safeRange={[2, 5]}
            recommendedValue={3}
            helpText="Angles below this value turn amber to warn of release friction. Use 2° for sanded/primed positives, 3° standard, or 5° for raw 0.24 mm FDM prints."
            outOfRangeHint={{
              low: 'Below 2° may hide FDM layer-line drag.',
              high: 'Over 5° flags even smooth gentle tapers amber.',
            }}
            onChange={(v) => onUpdateMould({ tightDraftDeg: v })}
          />
        </div>

        <PrecisionSlider
          label="Explode Distance"
          value={viewport.explodeMm}
          min={0}
          max={65}
          step={1}
          unit="mm"
          onChange={(v) => onUpdateViewport({ explodeMm: v })}
        />

        {draftReport && (
          <div className="space-y-1 pt-1">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.07em] text-[var(--studio-dim)] uppercase">
              <Compass strokeWidth={1.5} className="h-3 w-3" /> Pull Directions
            </div>
            <div className="divide-y divide-[var(--studio-divider-subtle)] rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] px-2.5">
              {draftReport.pieces.map((p) => (
                <div
                  key={p.pieceId}
                  className="flex items-center justify-between gap-2 py-1.5 text-[10.5px]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--studio-text-secondary)]">
                      {p.pieceName}
                    </div>
                    <div className="text-[9.5px] text-[var(--studio-muted)]">{p.pullLabel}</div>
                  </div>
                  <span
                    className="shrink-0 font-mono text-[9px] tabular-nums text-[var(--studio-dim)]"
                    title="Unit pull vector (Z-up)"
                  >
                    [{p.pullDirectionZUp.map((n) => n.toFixed(1)).join(', ')}]
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </AccordionSection>

      {/* Progressive Disclosure: Registration Keys & Tolerances */}
      {mould.partCount >= 2 && (
        <AccordionSection title="Registration Keys & Tolerances" defaultOpen={false}>
          <PrecisionSlider
            label="Keys per Seam"
            value={mould.keysPerSeam}
            min={0}
            max={4}
            step={1}
            helpText="Number of hemispherical natches aligning each vertical plaster seam so parts lock together with zero slip during rubber-banding."
            onChange={(v) => onUpdateMould({ keysPerSeam: v })}
          />
          <PrecisionSlider
            label="Key Radius"
            value={mould.keyRadiusMm}
            min={3}
            max={10}
            step={0.5}
            unit="mm"
            precision={1}
            safeRange={[4.5, 8.0]}
            recommendedValue={6.0}
            helpText="Size of the alignment bumps molded into plaster seams. Too small chips easily; too large weakens narrow seam lands."
            outOfRangeHint={{
              low: 'Tiny keys (< 4.5 mm) chip easily in damp plaster.',
              high: 'Large keys (> 8 mm) thin the surrounding seam land.',
            }}
            onChange={(v) => onUpdateMould({ keyRadiusMm: v })}
          />
          <PrecisionSlider
            label="Socket Clearance"
            value={mould.keyClearanceMm}
            min={0.1}
            max={1.0}
            step={0.05}
            unit="mm"
            precision={2}
            safeRange={[0.25, 0.6]}
            recommendedValue={0.4}
            helpText="Extra gap carved into female plaster sockets so adjacent mould halves seat tightly without binding."
            outOfRangeHint={{
              low: 'Under 0.25 mm can bind if plaster swells slightly.',
              high: 'Over 0.60 mm lets seam halves shift during strapping.',
            }}
            onChange={(v) => onUpdateMould({ keyClearanceMm: v })}
          />
        </AccordionSection>
      )}
    </div>
  );
}
