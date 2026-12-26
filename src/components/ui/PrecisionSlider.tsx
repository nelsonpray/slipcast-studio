import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';

interface PrecisionSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  precision?: number;
  displaySuffix?: string;
  onChange: (value: number) => void;
  compact?: boolean;
  disabled?: boolean;
  /** Optional workshop-safe band rendered subtly along the track. */
  safeRange?: [number, number];
  /** Optional recommended value shown as a small tick on the track + inline Reset button when out of safeRange. */
  recommendedValue?: number;
  /** Optional plain-English Studio Note toggled by a quiet `?` button beside the label. */
  helpText?: string;
  /** Optional concise 1-line warning shown when value leaves safeRange. */
  outOfRangeHint?: { low?: string; high?: string };
}

export function PrecisionSlider({
  label,
  value,
  min,
  max,
  step,
  unit = '',
  precision = 0,
  displaySuffix,
  onChange,
  compact = false,
  disabled = false,
  safeRange,
  recommendedValue,
  helpText,
  outOfRangeHint,
}: PrecisionSliderProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [showHelp, setShowHelp] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const clamped = Math.max(min, Math.min(max, value));
  const span = Math.max(1e-9, max - min);
  const pct = max > min ? ((clamped - min) / span) * 100 : 0;
  const formatNum = (n: number) =>
    precision > 0 ? n.toFixed(precision) : String(Math.round(n * 100) / 100);
  const formatted = formatNum(clamped);

  const safeStartPct = safeRange
    ? Math.max(0, Math.min(100, ((safeRange[0] - min) / span) * 100))
    : null;
  const safeEndPct = safeRange
    ? Math.max(0, Math.min(100, ((safeRange[1] - min) / span) * 100))
    : null;
  const recPct =
    recommendedValue !== undefined
      ? Math.max(0, Math.min(100, ((recommendedValue - min) / span) * 100))
      : null;

  const isBelowSafe = Boolean(safeRange && clamped < safeRange[0] - 1e-6);
  const isAboveSafe = Boolean(safeRange && clamped > safeRange[1] + 1e-6);
  const isOutOfSafe = !disabled && (isBelowSafe || isAboveSafe);
  const activeHint = isBelowSafe
    ? outOfRangeHint?.low
    : isAboveSafe
      ? outOfRangeHint?.high
      : undefined;
  const showResetBtn =
    isOutOfSafe &&
    recommendedValue !== undefined &&
    Math.abs(clamped - recommendedValue) > 1e-4;

  useEffect(() => {
    if (editing) {
      inputRef.current?.select();
    }
  }, [editing]);

  const startEdit = () => {
    if (disabled) return;
    setDraft(formatted);
    setEditing(true);
  };

  const commit = () => {
    setEditing(false);
    const parsed = Number(draft);
    if (!Number.isFinite(parsed)) return;
    const next = Math.max(min, Math.min(max, parsed));
    onChange(next);
  };

  return (
    <div className={`${compact ? 'space-y-1' : 'space-y-1.5'} ${disabled ? 'opacity-45' : ''}`}>
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <div className="flex min-w-0 items-center gap-1">
          <span className="truncate text-[var(--studio-text-secondary)]">{label}</span>
          {helpText && (
            <button
              type="button"
              onClick={() => setShowHelp((v) => !v)}
              aria-expanded={showHelp}
              aria-label={`Toggle studio note for ${label}`}
              title="Studio note"
              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border text-[9px] font-semibold leading-none transition ${
                showHelp
                  ? 'border-[var(--studio-accent-ring)] bg-[var(--studio-accent-soft)] text-[var(--studio-accent)]'
                  : 'border-[var(--studio-border-strong)] text-[var(--studio-dim)] hover:border-[var(--studio-accent-ring)] hover:text-[var(--studio-accent)]'
              }`}
            >
              ?
            </button>
          )}
        </div>
        {editing ? (
          <input
            ref={inputRef}
            type="number"
            value={draft}
            step={step}
            min={min}
            max={max}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setEditing(false);
            }}
            className="studio-num w-16 rounded bg-[var(--studio-surface-recessed)] px-1.5 py-0.5 text-right font-mono text-[11px] text-[var(--studio-text)] ring-1 ring-[var(--studio-accent-ring)] focus:outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={startEdit}
            title="Click to edit exact value"
            className={`rounded px-1 py-0.5 font-mono text-[11px] tabular-nums transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-accent)] ${
              isOutOfSafe ? 'text-[var(--studio-amber-text)]' : 'text-[var(--studio-text)]'
            }`}
          >
            {displaySuffix ? (
              <span>
                {formatted}
                <span className="ml-0.5 text-[var(--studio-muted)]">{displaySuffix}</span>
              </span>
            ) : (
              <span>
                {formatted}
                {unit && <span className="ml-0.5 text-[var(--studio-muted)]">{unit}</span>}
              </span>
            )}
          </button>
        )}
      </div>

      <div className="relative flex h-4 items-center">
        <div className="pointer-events-none absolute right-0 left-0 h-[2px] rounded-full bg-[var(--studio-track)]" />
        {safeStartPct !== null && safeEndPct !== null && safeEndPct > safeStartPct && (
          <div
            className="pointer-events-none absolute h-[5px] rounded-full bg-[var(--studio-sage)]/25 ring-1 ring-[var(--studio-sage)]/30"
            style={{
              left: `${safeStartPct}%`,
              width: `${safeEndPct - safeStartPct}%`,
            }}
            aria-hidden="true"
          />
        )}
        <div
          className={`pointer-events-none absolute left-0 h-[2px] rounded-full ${
            isOutOfSafe ? 'bg-[var(--studio-amber)]' : 'bg-[var(--studio-accent)]'
          }`}
          style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
        />
        {recPct !== null && (
          <div
            className="pointer-events-none absolute h-2.5 w-[1.5px] -translate-x-1/2 rounded-full bg-[var(--studio-sage)]/80"
            style={{ left: `${recPct}%` }}
            aria-hidden="true"
          />
        )}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={clamped}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          className="studio-range relative z-10 w-full"
        />
      </div>

      {(activeHint || showResetBtn) && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] leading-snug text-[var(--studio-amber-text)]">
          {activeHint ? <span className="min-w-0 flex-1">{activeHint}</span> : <span />}
          {showResetBtn && recommendedValue !== undefined && (
            <button
              type="button"
              onClick={() => onChange(recommendedValue)}
              className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 font-medium text-[var(--studio-accent)] transition hover:bg-[var(--studio-accent-soft)]"
            >
              <RotateCcw strokeWidth={1.6} className="h-2.5 w-2.5" />
              Reset to {formatNum(recommendedValue)}
              {unit}
            </button>
          )}
        </div>
      )}

      {showHelp && helpText && (
        <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-2 text-[10.5px] leading-relaxed text-[var(--studio-text-secondary)] shadow-[var(--studio-shadow-soft)]">
          {helpText}
        </div>
      )}
    </div>
  );
}
