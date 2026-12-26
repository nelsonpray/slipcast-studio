import { useState } from 'react';
import { Box, Download } from 'lucide-react';
import { export3MF, exportBinarySTL } from '../../geometry/exporters';
import {
  buildShrinkageGauge,
  CALIBRATION_SPAN_MM,
  computeShrinkageFromFiredSpan,
  type ShrinkageGaugeMode,
} from '../../geometry/shrinkageGauge';
import { getManifold } from '../../kernel/manifold';
import { SegmentedControl } from '../ui/SegmentedControl';

interface ShrinkageGaugeCardProps {
  caseWallMm: number;
  bedWidthMm: number;
  onApplyShrinkage: (rate: number) => void;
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

export function ShrinkageGaugeCard({
  caseWallMm,
  bedWidthMm,
  onApplyShrinkage,
}: ShrinkageGaugeCardProps) {
  const [mode, setMode] = useState<ShrinkageGaugeMode>('slip_cast_tile');
  const [measuredMm, setMeasuredMm] = useState('44.0');
  const [status, setStatus] = useState<string | null>(null);

  const parsedMeasured = Number(measuredMm);
  const computedRate =
    Number.isFinite(parsedMeasured) && parsedMeasured > 0 && parsedMeasured <= 60
      ? computeShrinkageFromFiredSpan(parsedMeasured, CALIBRATION_SPAN_MM)
      : null;

  const handleExport = async (format: 'stl' | '3mf') => {
    try {
      setStatus(null);
      const wasm = await getManifold();
      const build = buildShrinkageGauge(wasm, mode, caseWallMm);
      if (!build.allValid) {
        setStatus('Gauge validation failed');
        return;
      }
      if (format === '3mf') {
        const bytes = export3MF(
          build.pieces.map((p) => ({ id: p.id, name: p.name, mesh: p.rawMeshZUp })),
          `Shrinkage Gauge 50mm (${mode})`,
          bedWidthMm
        );
        downloadBytes(`shrinkage_gauge_50mm_${mode}.3mf`, bytes, 'model/3mf');
      } else {
        for (const p of build.pieces) {
          const bytes = exportBinarySTL(p.rawMeshZUp, p.name);
          downloadBytes(p.filename, bytes, 'application/octet-stream');
        }
      }
      setStatus(`Exported ${build.pieces.length} watertight part(s)`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-[11px] text-[var(--studio-muted)]">
        <span>Recessed calibration marks</span>
        <span className="font-mono font-medium tabular-nums text-[var(--studio-text)]">
          50.00 mm
        </span>
      </div>

      <SegmentedControl<ShrinkageGaugeMode>
        size="sm"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'bar_only', label: 'Gauge Bar' },
          { value: 'slip_cast_tile', label: 'Slip-Cast Tile' },
        ]}
      />

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => void handleExport('3mf')}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] py-1.5 text-[11px] font-medium text-[var(--studio-text)] transition hover:bg-[var(--studio-surface-hover)]"
        >
          <Box strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-accent)]" /> Gauge 3MF
        </button>
        <button
          type="button"
          onClick={() => void handleExport('stl')}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] py-1.5 text-[11px] font-medium text-[var(--studio-text)] transition hover:bg-[var(--studio-surface-hover)]"
        >
          <Download strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-muted)]" /> Gauge STL
        </button>
      </div>

      <div className="flex items-center gap-2 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] px-2.5 py-2 text-[11px]">
        <span className="text-[var(--studio-muted)]">Fired</span>
        <input
          type="number"
          step={0.1}
          min={25}
          max={52}
          value={measuredMm}
          onChange={(e) => setMeasuredMm(e.target.value)}
          className="studio-num w-14 rounded border border-[var(--studio-border)] bg-[var(--studio-surface)] px-1.5 py-0.5 text-center font-mono text-[var(--studio-text)] focus:outline-none focus:ring-1 focus:ring-[var(--studio-accent-ring)]"
        />
        <span className="text-[var(--studio-dim)]">mm →</span>
        <span className="font-mono font-semibold tabular-nums text-[var(--studio-accent)]">
          {computedRate !== null ? `${(computedRate * 100).toFixed(1)}%` : '—'}
        </span>
        <button
          type="button"
          disabled={computedRate === null}
          onClick={() => computedRate !== null && onApplyShrinkage(computedRate)}
          className="ml-auto rounded-md bg-[var(--studio-accent)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--studio-accent-contrast)] transition hover:bg-[var(--studio-accent-hover)] disabled:opacity-40"
        >
          Apply
        </button>
      </div>

      {status && <div className="text-[10px] text-[var(--studio-sage-text)]">{status}</div>}
    </div>
  );
}
