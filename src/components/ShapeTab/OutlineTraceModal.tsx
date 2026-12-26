import { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { traceImageFile } from '../../geometry/outlineTrace';
import type { ProfilePoint } from '../../types/project';

interface OutlineTraceModalProps {
  onApply: (points: ProfilePoint[], label?: string) => void;
  onClose: () => void;
}

export function OutlineTraceModal({ onApply, onClose }: OutlineTraceModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [targetHeightMm, setTargetHeightMm] = useState(140);
  const [traced, setTraced] = useState<ProfilePoint[] | null>(null);
  const [filename, setFilename] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (file: File) => {
    try {
      setError(null);
      setFilename(file.name);
      const pts = await traceImageFile(file, targetHeightMm);
      setTraced(pts);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setTraced(null);
    }
  };

  const maxR = traced ? Math.max(...traced.map((p) => p.r), 40) : 50;
  const maxY = traced ? Math.max(...traced.map((p) => p.y), targetHeightMm) : targetHeightMm;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--studio-backdrop-scrim)] p-4 backdrop-blur-sm">
      <div
        className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-5"
        style={{ boxShadow: 'var(--studio-shadow-float)' }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ImagePlus strokeWidth={1.5} className="h-4 w-4 text-[var(--studio-accent)]" />
            <h3 className="font-serif-studio text-[17px] font-semibold text-[var(--studio-text)]">
              Trace SVG / PNG Silhouette
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
          >
            <X strokeWidth={1.5} className="h-4 w-4" />
          </button>
        </div>

        <label className="flex items-center justify-between text-[12px] text-[var(--studio-text-secondary)]">
          <span>Target Fired Height (mm)</span>
          <input
            type="number"
            min={30}
            max={210}
            value={targetHeightMm}
            onChange={(e) => setTargetHeightMm(Math.max(30, Number(e.target.value)))}
            className="studio-num w-20 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface-recessed)] px-2 py-1 text-right font-mono text-[var(--studio-text)] focus:border-[var(--studio-accent-ring)] focus:outline-none"
          />
        </label>

        <div className="rounded-xl border border-dashed border-[var(--studio-border-strong)] bg-[var(--studio-surface-recessed)]/75 p-5 text-center">
          <input
            ref={inputRef}
            type="file"
            accept=".svg,.png,.jpg,.jpeg,image/svg+xml,image/png,image/jpeg"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleFile(f);
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--studio-text)] transition hover:bg-[var(--studio-surface-hover)]"
          >
            Select SVG / PNG / JPG Silhouette
          </button>
          <div className="mt-1.5 text-[10px] text-[var(--studio-dim)]">
            Converts high-contrast outline into 6–10 editable spline nodes
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-soft)] px-3 py-2 text-[11px] text-[var(--studio-danger-text)]">
            {error}
          </div>
        )}

        {traced && (
          <div
            className="rounded-xl border border-[var(--studio-border)] p-3"
            style={{ backgroundColor: 'var(--blueprint-bg)' }}
          >
            <div className="mb-1 text-[10px] text-[var(--studio-muted)]">
              Preview · {traced.length} control points from {filename}
            </div>
            <svg viewBox="-10 -10 140 160" className="mx-auto h-36 w-full">
              <line
                x1={60}
                y1={140}
                x2={60}
                y2={0}
                stroke="var(--blueprint-axis)"
                strokeDasharray="3 2"
              />
              <polyline
                fill="var(--blueprint-ghost-fill)"
                stroke="var(--blueprint-ghost-stroke)"
                strokeWidth={1.3}
                points={[
                  `60,140`,
                  ...traced.map(
                    (p) =>
                      `${(60 - (p.r / maxR) * 48).toFixed(1)},${(140 - (p.y / maxY) * 130).toFixed(1)}`
                  ),
                  `60,${(140 - (traced[traced.length - 1].y / maxY) * 130).toFixed(1)}`,
                ].join(' ')}
              />
              <polyline
                fill="var(--studio-accent-soft)"
                stroke="var(--studio-accent)"
                strokeWidth={2}
                points={[
                  `60,140`,
                  ...traced.map(
                    (p) =>
                      `${(60 + (p.r / maxR) * 48).toFixed(1)},${(140 - (p.y / maxY) * 130).toFixed(1)}`
                  ),
                  `60,${(140 - (traced[traced.length - 1].y / maxY) * 130).toFixed(1)}`,
                ].join(' ')}
              />
            </svg>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--studio-border-strong)] px-3 py-1.5 text-[12px] text-[var(--studio-text-secondary)] transition hover:bg-[var(--studio-surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!traced}
            onClick={() => {
              if (!traced) return;
              onApply(traced, filename.replace(/\.(svg|png|jpe?g)$/i, '') || undefined);
              onClose();
            }}
            className="rounded-lg bg-[var(--studio-accent)] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--studio-accent-contrast)] transition hover:bg-[var(--studio-accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Apply to Blueprint
          </button>
        </div>
      </div>
    </div>
  );
}
