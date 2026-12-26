import { useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileBox,
  RefreshCw,
  RotateCw,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import { parseUploadedMeshFile } from '../../geometry/meshImport';
import type {
  HollowFillMode,
  ImportedMeshAsset,
  ImportedMeshConfig,
  SidecarStatus,
  StudioBuildResult,
} from '../../types/project';
import { AccordionSection } from '../ui/AccordionSection';
import { PrecisionSlider } from '../ui/PrecisionSlider';
import { ToggleSwitch } from '../ui/ToggleSwitch';

interface ImportControlsProps {
  config: ImportedMeshConfig;
  asset: ImportedMeshAsset | null;
  result: StudioBuildResult | null;
  sidecarStatus: SidecarStatus;
  sidecarEngine: string | null;
  processingMessage: string | null;
  onRefreshSidecar: () => void;
  onRepairViaSidecar: () => void;
  onSetAsset: (asset: ImportedMeshAsset | null) => void;
  onUpdateConfig: (patch: Partial<ImportedMeshConfig>) => void;
}

const FILL_MODES: { id: HollowFillMode; label: string; hint: string }[] = [
  { id: 'rim_cap', label: 'Rim Cap', hint: 'Detail-safe exact slice cap' },
  {
    id: 'outer_shell_voxel',
    label: 'Narrow-Band SDF',
    hint: 'Smooth fallback for non-manifold meshes',
  },
  { id: 'none', label: 'None (Solid Input)', hint: 'Use mesh directly as-is' },
];

const WELD_OPTIONS = [0.001, 0.005, 0.01, 0.02];
const TARGET_FACES_OPTIONS = [
  { label: '80k', value: 80000 },
  { label: '120k', value: 120000 },
  { label: '200k', value: 200000 },
  { label: 'Orig', value: 0 },
];

export function ImportControls({
  config,
  asset,
  result,
  sidecarStatus,
  sidecarEngine,
  processingMessage,
  onRefreshSidecar,
  onRepairViaSidecar,
  onSetAsset,
  onUpdateConfig,
}: ImportControlsProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (file: File) => {
    try {
      setError(null);
      const buf = new Uint8Array(await file.arrayBuffer());
      const parsed = parseUploadedMeshFile(buf, file.name, {
        weldToleranceMm: config.weldToleranceMm ?? 0.005,
        keepLargestComponent: config.keepLargestComponent ?? true,
      });
      onSetAsset(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const fillReport = result?.vessel.hollowFillReport;
  const diag = result?.vessel.importDiagnostics ?? asset?.diagnostics;

  return (
    <div className="space-y-0">
      {/* Drag & Drop STL / 3MF Zone */}
      <section className="border-t border-[var(--studio-border)] py-3.5">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`rounded-xl border border-dashed px-4 py-5 text-center transition ${
            dragging
              ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)]'
              : 'border-[var(--studio-border-strong)] bg-[var(--studio-surface-recessed)]/65 hover:border-[var(--studio-accent-ring)]'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".stl,.3mf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleFile(f);
            }}
          />
          <Upload strokeWidth={1.5} className="mx-auto mb-2 h-5 w-5 text-[var(--studio-accent)]" />
          <div className="text-[12px] font-medium text-[var(--studio-text)]">
            Drop <span className="font-mono">.stl</span> or <span className="font-mono">.3mf</span>
          </div>
          <div className="mt-0.5 text-[10px] text-[var(--studio-muted)]">
            Binary or ASCII · auto-normalized to Z-up mm
          </div>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="mt-3 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--studio-text)] transition hover:bg-[var(--studio-surface-hover)]"
          >
            Choose File
          </button>
          {error && (
            <div className="mt-2 flex items-center justify-center gap-1 text-[11px] text-[var(--studio-danger)]">
              <AlertCircle strokeWidth={1.5} className="h-3.5 w-3.5" /> {error}
            </div>
          )}
        </div>

        {/* Compact 1-line Sidecar Status & Quick Refresh */}
        <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--studio-muted)]">
          <div className="flex items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                sidecarStatus === 'online'
                  ? 'bg-[var(--studio-sage)]'
                  : sidecarStatus === 'checking'
                    ? 'bg-[var(--studio-amber)] animate-pulse'
                    : 'bg-[var(--studio-dim)]'
              }`}
            />
            <span>
              {sidecarStatus === 'online'
                ? `Sidecar online (${sidecarEngine ?? 'pymeshfix'})`
                : sidecarStatus === 'checking'
                  ? 'Checking sidecar…'
                  : 'Sidecar offline'}
            </span>
          </div>
          <button
            type="button"
            onClick={onRefreshSidecar}
            title="Refresh sidecar status"
            className="rounded p-1 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
          >
            <RefreshCw strokeWidth={1.5} className="h-3 w-3" />
          </button>
        </div>
      </section>

      {/* Loaded Asset Diagnostics & Repair */}
      {asset && (
        <section className="space-y-2.5 border-t border-[var(--studio-border)] py-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--studio-text)]">
                <FileBox strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]" />
                <span className="truncate">{asset.filename}</span>
              </div>
              <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[var(--studio-muted)]">
                {asset.format.toUpperCase()} · {asset.sourceUnit} ·{' '}
                {(asset.rawMeshZUp.indices.length / 3).toLocaleString()} tris
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSetAsset(null)}
              title="Remove imported mesh"
              className="rounded-md p-1 text-[var(--studio-muted)] transition hover:bg-[var(--studio-danger-soft)] hover:text-[var(--studio-danger)]"
            >
              <Trash2 strokeWidth={1.5} className="h-3.5 w-3.5" />
            </button>
          </div>

          {diag && (
            <div
              className={`space-y-0.5 rounded-lg border px-2.5 py-2 text-[10px] ${
                diag.manifoldAccepted
                  ? 'border-[var(--studio-sage)]/30 bg-[var(--studio-sage-soft)] text-[var(--studio-sage-text)]'
                  : 'border-[var(--studio-amber)]/30 bg-[var(--studio-amber-soft)] text-[var(--studio-amber-text)]'
              }`}
            >
              <div className="flex items-center gap-1.5 font-medium">
                {diag.manifoldAccepted ? (
                  <CheckCircle2 strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-sage)]" />
                ) : (
                  <AlertTriangle strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-amber)]" />
                )}
                <span>
                  {diag.manifoldAccepted ? 'Manifold Ready' : `Rejected: ${diag.manifoldStatus}`}
                  {diag.repairedBySidecar ? ' · Sidecar Repaired' : ''}
                </span>
              </div>
              <div className="font-mono tabular-nums opacity-90">
                open: {diag.boundaryEdges} · non-manifold: {diag.nonManifoldEdges} · dup/degen:{' '}
                {diag.removedDuplicateFaces}/{diag.removedDegenerateFaces}
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={sidecarStatus !== 'online' || Boolean(processingMessage)}
            onClick={onRepairViaSidecar}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] py-1.5 text-[11px] font-medium text-[var(--studio-text)] transition hover:bg-[var(--studio-surface-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Wrench strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-sage)]" />
            Repair / Decimate via Sidecar
          </button>
        </section>
      )}

      {/* Fill Hollow Interior */}
      <section className="space-y-2.5 border-t border-[var(--studio-border)] py-3.5">
        <div className="text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
          Fill Hollow Interior
        </div>
        <div className="space-y-1">
          {FILL_MODES.map((m) => {
            const active = config.hollowFillMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onUpdateConfig({ hollowFillMode: m.id })}
                className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left transition ${
                  active
                    ? 'border-[var(--studio-accent-ring)] bg-[var(--studio-accent-soft)] text-[var(--studio-text)]'
                    : 'border-[var(--studio-border)] bg-[var(--studio-surface)]/70 text-[var(--studio-text-secondary)] hover:bg-[var(--studio-surface)]'
                }`}
              >
                <div>
                  <div className="text-[12px] font-medium">{m.label}</div>
                  <div className="text-[10px] text-[var(--studio-muted)]">{m.hint}</div>
                </div>
                <span
                  className={`h-2 w-2 rounded-full ${
                    active ? 'bg-[var(--studio-accent)]' : 'bg-[var(--studio-border-strong)]'
                  }`}
                />
              </button>
            );
          })}
        </div>

        {fillReport && (
          <div className="space-y-0.5 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] px-2.5 py-2 text-[10px]">
            <div className="flex items-center gap-1.5 text-[var(--studio-sage-text)]">
              <CheckCircle2 strokeWidth={1.5} className="h-3 w-3 text-[var(--studio-sage)]" />
              <span>
                Used <span className="font-mono">{fillReport.modeUsed}</span>
              </span>
              {fillReport.fellBackToVoxel && (
                <span className="rounded bg-[var(--studio-amber-soft)] px-1 text-[var(--studio-amber-text)]">
                  fallback
                </span>
              )}
            </div>
            <div className="font-mono tabular-nums text-[var(--studio-muted)]">
              +{(fillReport.filledInteriorMm3 / 1000).toFixed(1)} cm³ interior filled
            </div>
            {fillReport.notes && (
              <div className="text-[var(--studio-amber-text)]">{fillReport.notes}</div>
            )}
          </div>
        )}
      </section>

      {/* Transform & Prep */}
      <AccordionSection title="Transform & Prep" defaultOpen={Boolean(asset)}>
        <PrecisionSlider
          label="Scale"
          value={config.scalePercent}
          min={20}
          max={250}
          step={5}
          unit="%"
          onChange={(v) => onUpdateConfig({ scalePercent: v })}
        />

        <div className="flex items-center justify-between">
          <span className="text-[11px] text-[var(--studio-muted)]">Rotation (deg)</span>
          <button
            type="button"
            onClick={() =>
              onUpdateConfig({
                rotationDeg: [
                  (config.rotationDeg[0] + 90) % 360,
                  config.rotationDeg[1],
                  config.rotationDeg[2],
                ],
              })
            }
            className="flex items-center gap-1 rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--studio-text-secondary)] transition hover:bg-[var(--studio-surface-hover)]"
          >
            <RotateCw strokeWidth={1.5} className="h-2.5 w-2.5" /> +90° X
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
            <label key={axis} className="space-y-1">
              <span className="text-[10px] text-[var(--studio-dim)] uppercase">{axis}</span>
              <input
                type="number"
                step={15}
                value={config.rotationDeg[idx]}
                onChange={(e) => {
                  const next: [number, number, number] = [...config.rotationDeg];
                  next[idx] = Number(e.target.value);
                  onUpdateConfig({ rotationDeg: next });
                }}
                className="studio-num w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] px-2 py-1 font-mono text-[11px] text-[var(--studio-text)] focus:border-[var(--studio-accent-ring)] focus:outline-none"
              />
            </label>
          ))}
        </div>

        <ToggleSwitch
          label="Center & Ground (minZ = 0)"
          checked={config.autoCenterAndGround}
          onChange={(checked) => onUpdateConfig({ autoCenterAndGround: checked })}
        />
        <ToggleSwitch
          label={`Apply Clay Shrinkage (${(config.shrinkageRate * 100).toFixed(1)}%)`}
          checked={config.applyShrinkage}
          onChange={(checked) => onUpdateConfig({ applyShrinkage: checked })}
        />
      </AccordionSection>

      {/* Print Tolerances & Advanced */}
      <AccordionSection title="Tolerances & Advanced" defaultOpen={false}>
        <div className="space-y-1.5">
          <div className="text-[11px] text-[var(--studio-muted)]">Sidecar Target Faces</div>
          <div className="grid grid-cols-4 gap-1">
            {TARGET_FACES_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => onUpdateConfig({ sidecarTargetFaces: opt.value })}
                className={`rounded-md border py-1 font-mono text-[10px] transition ${
                  (config.sidecarTargetFaces ?? 120000) === opt.value
                    ? 'border-[var(--studio-accent-ring)] bg-[var(--studio-accent-soft)] font-medium text-[var(--studio-text)]'
                    : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] text-[var(--studio-muted)]">Weld Tolerance</div>
          <div className="grid grid-cols-4 gap-1">
            {WELD_OPTIONS.map((tol) => (
              <button
                key={tol}
                type="button"
                onClick={() => onUpdateConfig({ weldToleranceMm: tol })}
                className={`rounded-md border py-1 font-mono text-[10px] transition ${
                  (config.weldToleranceMm ?? 0.005) === tol
                    ? 'border-[var(--studio-accent-ring)] bg-[var(--studio-accent-soft)] font-medium text-[var(--studio-text)]'
                    : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
                }`}
              >
                {tol}
              </button>
            ))}
          </div>
        </div>

        <PrecisionSlider
          label="SDF Fallback Resolution"
          value={Math.max(0.6, Math.min(2.5, config.voxelResolutionMm))}
          min={0.6}
          max={2.5}
          step={0.1}
          unit="mm"
          precision={1}
          onChange={(v) => onUpdateConfig({ voxelResolutionMm: v })}
        />

        <ToggleSwitch
          label="Strip stray dust shells"
          checked={config.keepLargestComponent ?? true}
          onChange={(checked) => onUpdateConfig({ keepLargestComponent: checked })}
        />
        <ToggleSwitch
          label="Auto-route non-manifold to sidecar"
          checked={config.autoSidecarRepair ?? true}
          onChange={(checked) => onUpdateConfig({ autoSidecarRepair: checked })}
        />
      </AccordionSection>
    </div>
  );
}
