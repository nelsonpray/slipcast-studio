import { useState } from 'react';
import { ImagePlus } from 'lucide-react';
import {
  createDefaultCrossSectionConfig,
  SCULPTURAL_PRESETS,
  type SculpturalPresetId,
} from '../../geometry/crossSections';
import { shrinkageScaleFactor } from '../../geometry/shrinkage';
import { PROFILE_PRESETS, sampleProfileCurve } from '../../geometry/spline';
import { getWallPatternPreset } from '../../geometry/wallPatterns';
import type {
  CaseConfig,
  CrossSectionConfig,
  GeometrySource,
  ImportedMeshAsset,
  ImportedMeshConfig,
  MouldConfig,
  ProfileCurve,
  ProfilePoint,
  ProfilePresetId,
  SidecarStatus,
  StudioBuildResult,
  SurfaceModifiers,
  ViewportConfig,
  WallPatternConfig,
} from '../../types/project';
import { AccordionSection } from '../ui/AccordionSection';
import { PrecisionSlider } from '../ui/PrecisionSlider';
import { SegmentedControl } from '../ui/SegmentedControl';
import { ToggleSwitch } from '../ui/ToggleSwitch';
import { ImportControls } from './ImportControls';
import { OutlineTraceModal } from './OutlineTraceModal';
import { ProfileEditor2D } from './ProfileEditor2D';
import { ShrinkageGaugeCard } from './ShrinkageGaugeCard';
import { CrossSectionControls, SurfaceModifierControls } from './SurfaceModifierControls';

interface ShapeControlsProps {
  source: GeometrySource;
  profile: ProfileCurve;
  surfaceModifiers: SurfaceModifiers;
  importedMesh: ImportedMeshConfig;
  importedAsset: ImportedMeshAsset | null;
  sidecarStatus: SidecarStatus;
  sidecarEngine: string | null;
  processingMessage: string | null;
  onRefreshSidecar: () => void;
  onRepairViaSidecar: () => void;
  mould: MouldConfig;
  caseConfig: CaseConfig;
  viewport: ViewportConfig;
  result: StudioBuildResult | null;
  onSetSource: (source: GeometrySource) => void;
  onSetImportedAsset: (asset: ImportedMeshAsset | null) => void;
  onUpdateImportedMesh: (patch: Partial<ImportedMeshConfig>) => void;
  onUpdateSurfaceModifiers: (patch: Partial<SurfaceModifiers>) => void;
  onUpdateWallPattern: (patch: Partial<WallPatternConfig>) => void;
  onUpdateCrossSection: (patch: Partial<CrossSectionConfig>) => void;
  onApplyTracedProfile: (points: ProfilePoint[], label?: string) => void;
  onApplyMeasuredShrinkage: (rate: number) => void;
  onUpdateProfile: (patch: Partial<ProfileCurve>) => void;
  onUpdateViewport: (patch: Partial<ViewportConfig>) => void;
  onSelectPreset: (presetId: Exclude<ProfilePresetId, 'custom'>, label: string) => void;
  onSelectSculpturalPreset: (presetId: SculpturalPresetId) => void;
}

/** Mini symmetrical SVG silhouette preview derived directly from a preset's spline curve. */
function PresetSilhouette({ points, active }: { points: ProfilePoint[]; active: boolean }) {
  const samples = sampleProfileCurve(points, 6);
  const maxR = Math.max(24, ...samples.map(([r]) => r));
  const maxY = Math.max(50, ...samples.map(([, y]) => y));
  const w = 52;
  const h = 44;
  const padX = 7;
  const padY = 4;
  const cx = w / 2;
  const halfSpan = (w - padX * 2) / 2;
  const scale = Math.min(halfSpan / maxR, (h - padY * 2) / maxY);

  const right = samples.map(([r, y]) => [cx + r * scale, h - padY - y * scale] as const);
  const left = [...samples]
    .reverse()
    .map(([r, y]) => [cx - r * scale, h - padY - y * scale] as const);
  const d =
    [...right, ...left]
      .map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`)
      .join(' ') + ' Z';

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-11 w-13 shrink-0" aria-hidden="true">
      <line
        x1={padX}
        y1={h - padY}
        x2={w - padX}
        y2={h - padY}
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="0.9"
      />
      <path
        d={d}
        fill={active ? 'var(--studio-accent-soft)' : 'currentColor'}
        fillOpacity={active ? 1 : 0.1}
        stroke={active ? 'var(--studio-accent)' : 'currentColor'}
        strokeOpacity={active ? 1 : 0.55}
        strokeWidth={active ? 1.5 : 1.2}
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ShapeControls({
  source,
  profile,
  surfaceModifiers,
  importedMesh,
  importedAsset,
  sidecarStatus,
  sidecarEngine,
  processingMessage,
  onRefreshSidecar,
  onRepairViaSidecar,
  mould,
  caseConfig,
  viewport,
  result,
  onSetSource,
  onSetImportedAsset,
  onUpdateImportedMesh,
  onUpdateSurfaceModifiers,
  onUpdateWallPattern,
  onUpdateCrossSection,
  onApplyTracedProfile,
  onApplyMeasuredShrinkage,
  onUpdateProfile,
  onUpdateViewport,
  onSelectPreset,
  onSelectSculpturalPreset,
}: ShapeControlsProps) {
  const [traceOpen, setTraceOpen] = useState(false);

  const scaleFactor = profile.applyShrinkage ? shrinkageScaleFactor(profile.shrinkageRate) : 1;
  const fired = result?.vessel.firedBounds;
  const wet = result?.vessel.wetBounds;
  const isImported = source.kind === 'imported_mesh';

  return (
    <div className="space-y-0">
      {/* Source Mode Switcher */}
      <div className="pb-4">
        <SegmentedControl<'lathe' | 'imported_mesh'>
          value={isImported ? 'imported_mesh' : 'lathe'}
          onChange={(val) =>
            onSetSource(
              val === 'lathe'
                ? { kind: 'lathe' }
                : importedAsset
                  ? {
                      kind: 'imported_mesh',
                      filename: importedAsset.filename,
                      format: importedAsset.format,
                    }
                  : { kind: 'imported_mesh', filename: '', format: 'stl' }
            )
          }
          options={[
            { value: 'lathe', label: 'Lathe Editor' },
            { value: 'imported_mesh', label: 'Import STL / 3MF' },
          ]}
        />
      </div>

      {isImported ? (
        <>
          <ImportControls
            config={importedMesh}
            asset={importedAsset}
            result={result}
            sidecarStatus={sidecarStatus}
            sidecarEngine={sidecarEngine}
            processingMessage={processingMessage}
            onRefreshSidecar={onRefreshSidecar}
            onRepairViaSidecar={onRepairViaSidecar}
            onSetAsset={onSetImportedAsset}
            onUpdateConfig={onUpdateImportedMesh}
          />
          <div className="border-t border-[var(--studio-border)] py-3">
            <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] px-3 py-2 text-[11px] leading-relaxed text-[var(--studio-muted)]">
              <strong className="text-[var(--studio-text-secondary)]">Wall Pattern &amp; Texture</strong>{' '}
              applies to parametric Lathe vessels. Imported STL/3MF meshes preserve their sculpted surface detail.
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Illustrated Vessel Preset Cards & Silhouette Trace */}
          <section className="border-t border-[var(--studio-border)] py-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
                Vessel Presets
              </span>
              <button
                type="button"
                onClick={() => setTraceOpen(true)}
                className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[var(--studio-accent)] transition hover:bg-[var(--studio-accent-soft)]"
              >
                <ImagePlus strokeWidth={1.5} className="h-3.5 w-3.5" /> Trace SVG/PNG
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {PROFILE_PRESETS.map((preset) => {
                const active = profile.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onSelectPreset(preset.id, preset.label)}
                    className={`flex flex-col items-center gap-1 rounded-xl border px-2.5 py-2.5 text-center transition ${
                      active
                        ? 'border-[var(--studio-accent-ring)] bg-[var(--studio-surface)] text-[var(--studio-text)] shadow-[var(--studio-shadow-soft)] ring-1 ring-[var(--studio-accent-ring)]'
                        : 'border-[var(--studio-border)] bg-[var(--studio-surface)]/65 text-[var(--studio-text-secondary)] hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-surface)] hover:text-[var(--studio-text)]'
                    }`}
                  >
                    <PresetSilhouette points={preset.points} active={active} />
                    <span className="text-[11.5px] font-medium leading-tight">{preset.label}</span>
                  </button>
                );
              })}
            </div>

            {/* One-Tap Sculptural Inspirations */}
            <div className="mt-3">
              <div className="mb-1.5 text-[9.5px] font-semibold tracking-[0.09em] text-[var(--studio-dim)] uppercase">
                Sculptural Presets
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {SCULPTURAL_PRESETS.map((sp) => (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => onSelectSculpturalPreset(sp.id)}
                    title={sp.recommendedNote}
                    className="flex flex-col items-start rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)]/75 px-2.5 py-1.5 text-left transition hover:border-[var(--studio-accent-ring)] hover:bg-[var(--studio-surface)]"
                  >
                    <span className="text-[11px] font-medium leading-tight text-[var(--studio-text)]">
                      {sp.label}
                    </span>
                    <span className="text-[9.5px] leading-tight text-[var(--studio-muted)]">
                      {sp.subtitle}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 2D Mirrored Ceramic Blueprint Canvas */}
          <section className="border-t border-[var(--studio-border)] py-3.5">
            <ProfileEditor2D
              profile={profile}
              mould={mould}
              showSpareCollar={viewport.showSpareCollar}
              onChangePoints={(points) => onUpdateProfile({ points, presetId: 'custom' })}
            />
          </section>

          {/* Clay Shrinkage Compensation */}
          <section className="space-y-3 border-t border-[var(--studio-border)] py-3.5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
                  Clay Shrinkage
                </div>
                <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[var(--studio-dim)]">
                  Wet = Fired × {scaleFactor.toFixed(4)}
                </div>
              </div>
              <ToggleSwitch
                checked={profile.applyShrinkage}
                onChange={(checked) => onUpdateProfile({ applyShrinkage: checked })}
              />
            </div>

            <PrecisionSlider
              label="Shrinkage Rate"
              value={Math.round(profile.shrinkageRate * 1000) / 10}
              min={0}
              max={22}
              step={0.5}
              unit="%"
              precision={1}
              disabled={!profile.applyShrinkage}
              safeRange={[10, 14]}
              recommendedValue={12}
              helpText="Scales the plaster cavity up by 1 / (1 − s) so the fired piece finishes at your exact target size. Most stoneware & porcelain slip bodies shrink 10–14%."
              outOfRangeHint={{
                low: 'Below 10% — verify with the 50 mm Shrinkage Gauge.',
                high: 'Above 14% — unusually high clay shrinkage.',
              }}
              onChange={(v) => onUpdateProfile({ shrinkageRate: v / 100 })}
            />

            {fired && wet && (
              <div className="grid grid-cols-3 divide-x divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] py-2 text-center">
                <div className="px-1.5">
                  <div className="text-[9.5px] font-medium tracking-wide text-[var(--studio-dim)] uppercase">
                    Height
                  </div>
                  <div className="font-mono text-[12px] font-medium tabular-nums text-[var(--studio-text)]">
                    {fired.heightMm.toFixed(1)}
                  </div>
                  <div className="font-mono text-[10px] tabular-nums text-[var(--studio-accent)]">
                    {wet.heightMm.toFixed(1)} wet
                  </div>
                </div>
                <div className="px-1.5">
                  <div className="text-[9.5px] font-medium tracking-wide text-[var(--studio-dim)] uppercase">
                    Max Ø
                  </div>
                  <div className="font-mono text-[12px] font-medium tabular-nums text-[var(--studio-text)]">
                    {fired.maxDiameterMm.toFixed(1)}
                  </div>
                  <div className="font-mono text-[10px] tabular-nums text-[var(--studio-accent)]">
                    {wet.maxDiameterMm.toFixed(1)} wet
                  </div>
                </div>
                <div className="px-1.5">
                  <div className="text-[9.5px] font-medium tracking-wide text-[var(--studio-dim)] uppercase">
                    Rim Ø
                  </div>
                  <div className="font-mono text-[12px] font-medium tabular-nums text-[var(--studio-text)]">
                    {(fired.rimRadiusMm * 2).toFixed(1)}
                  </div>
                  <div className="font-mono text-[10px] tabular-nums text-[var(--studio-accent)]">
                    {(wet.rimRadiusMm * 2).toFixed(1)} wet
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Cross-Section Shape, Full-Body Twist & Origami Crystal Loft */}
          <AccordionSection
            title="Cross-Section & Loft"
            defaultOpen={true}
            badge={
              (() => {
                const cs = surfaceModifiers.crossSection ?? createDefaultCrossSectionConfig();
                if (cs.loftMode === 'origami') {
                  return (
                    <span className="rounded-full bg-[var(--studio-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--studio-accent)]">
                      Origami · {cs.sides}
                    </span>
                  );
                }
                if (cs.shape !== 'circle' || Math.abs(cs.bodyTwistDeg) > 0) {
                  return (
                    <span className="rounded-full bg-[var(--studio-accent-soft)] px-2 py-0.5 text-[10px] font-medium capitalize text-[var(--studio-accent)]">
                      {cs.shape === 'cusped_lobes' ? 'Cusped' : cs.shape}
                    </span>
                  );
                }
                return undefined;
              })()
            }
          >
            <CrossSectionControls
              crossSection={surfaceModifiers.crossSection ?? createDefaultCrossSectionConfig()}
              partCount={mould.partCount}
              splitMode={mould.splitMode ?? 'radial'}
              onUpdateCrossSection={onUpdateCrossSection}
            />
          </AccordionSection>

          {/* Tactile Ceramic Wall Pattern & Texture Studio */}
          <AccordionSection
            title="Wall Pattern & Texture"
            defaultOpen={true}
            badge={
              surfaceModifiers.wallPattern && surfaceModifiers.wallPattern.type !== 'none' ? (
                <span className="rounded-full bg-[var(--studio-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--studio-accent)]">
                  {getWallPatternPreset(surfaceModifiers.wallPattern.type).shortLabel}
                </span>
              ) : surfaceModifiers.enabled ? (
                <span className="rounded-full bg-[var(--studio-surface-recessed)] px-2 py-0.5 text-[10px] font-medium text-[var(--studio-text-secondary)]">
                  Legacy
                </span>
              ) : undefined
            }
          >
            <SurfaceModifierControls
              modifiers={surfaceModifiers}
              partCount={mould.partCount}
              splitMode={mould.splitMode ?? 'radial'}
              warning={result?.vessel.modifierWarning}
              onUpdate={onUpdateSurfaceModifiers}
              onUpdateWallPattern={onUpdateWallPattern}
            />
          </AccordionSection>

          {/* Progressive Disclosure: Lathe Resolution & Preview */}
          <AccordionSection title="Resolution & Overlays" defaultOpen={false}>
            <PrecisionSlider
              label="Radial Segments"
              value={profile.radialSegments}
              min={24}
              max={96}
              step={6}
              onChange={(v) => onUpdateProfile({ radialSegments: v })}
            />
            <ToggleSwitch
              label="Slip-Well Collar Preview"
              checked={viewport.showSpareCollar}
              onChange={(checked) => onUpdateViewport({ showSpareCollar: checked })}
            />
            <ToggleSwitch
              label="Fired Ghost Wireframe"
              checked={viewport.showFiredGhost}
              onChange={(checked) => onUpdateViewport({ showFiredGhost: checked })}
            />
          </AccordionSection>
        </>
      )}

      {/* Shrinkage-Test Gauge (collapsible across both Shape modes) */}
      <AccordionSection title="50 mm Shrinkage Gauge" defaultOpen={false}>
        <ShrinkageGaugeCard
          caseWallMm={caseConfig.caseWallMm}
          bedWidthMm={caseConfig.bedPresetMm}
          onApplyShrinkage={onApplyMeasuredShrinkage}
        />
      </AccordionSection>

      {traceOpen && (
        <OutlineTraceModal
          onApply={onApplyTracedProfile}
          onClose={() => setTraceOpen(false)}
        />
      )}
    </div>
  );
}
