import { useState } from 'react';
import { Check, Copy, FileCode2, FileJson, Printer } from 'lucide-react';
import {
  exportPourSheetHTML,
  formatPourSheetJson,
  formatPourSheetMarkdown,
} from '../../geometry/pourSheet';
import type { MouldConfig, PourSheet, ProfileCurve } from '../../types/project';

interface PourSheetViewProps {
  sheet: PourSheet;
  profile?: ProfileCurve;
  mould?: MouldConfig;
  isLathe?: boolean;
  compact?: boolean;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function PourSheetView({
  sheet,
  profile,
  mould,
  isLathe = false,
  compact = false,
}: PourSheetViewProps) {
  const [copied, setCopied] = useState(false);

  const md = formatPourSheetMarkdown(sheet);
  const json = formatPourSheetJson(sheet);
  const html = exportPourSheetHTML(sheet, {
    profilePoints: profile?.points,
    mould,
    isLathe,
  });
  const slug =
    sheet.projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'slipcast';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div
      className={`print-only-sheet studio-grain-surface flex h-full flex-col overflow-auto bg-[var(--studio-canvas)] ${
        compact ? 'p-0' : 'border-t border-[var(--studio-border)] p-5 lg:border-t-0 lg:border-l'
      }`}
    >
      <div
        className={`relative z-10 mx-auto w-full ${
          compact
            ? 'rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-4'
            : 'max-w-2xl rounded-2xl border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] p-6 shadow-[var(--studio-shadow-soft)]'
        }`}
      >
        {/* Editorial Studio Recipe Card Header */}
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-[var(--studio-border-strong)] pb-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold tracking-[0.14em] text-[var(--studio-accent)] uppercase">
                Studio Pour Recipe
              </span>
              <span className="rounded border border-[var(--studio-accent-ring)] px-1.5 py-0.5 font-mono text-[9px] font-semibold tracking-[0.08em] text-[var(--studio-accent)] uppercase ring-1 ring-[var(--studio-accent-soft)]">
                Batch · {sheet.ratioLabel}
              </span>
            </div>
            <h2
              className={`font-serif-studio mt-1.5 font-semibold leading-tight tracking-[-0.02em] text-[var(--studio-text)] ${
                compact ? 'text-[20px]' : 'text-[24px]'
              }`}
            >
              {sheet.projectName}
            </h2>
            <p className="mt-1.5 font-mono text-[11px] tabular-nums text-[var(--studio-muted)]">
              Ratio <span className="font-medium text-[var(--studio-text)]">{sheet.ratioLabel}</span>{' '}
              · Allowance{' '}
              <span className="font-medium text-[var(--studio-text)]">+{sheet.wastePercent}%</span> ·
              Density{' '}
              <span className="font-medium text-[var(--studio-text)]">
                {sheet.plasterDensityGPerCm3} g/cm³
              </span>
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 rounded-lg bg-[var(--studio-accent)] px-3 py-1.5 text-[11px] font-semibold text-[var(--studio-accent-contrast)] transition hover:bg-[var(--studio-accent-hover)]"
            >
              <Printer strokeWidth={1.5} className="h-3.5 w-3.5" /> Print
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface-recessed)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--studio-text-secondary)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
            >
              {copied ? (
                <Check strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-sage)]" />
              ) : (
                <Copy strokeWidth={1.5} className="h-3.5 w-3.5" />
              )}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTextFile(`${slug}_pour_recipe.html`, html, 'text/html;charset=utf-8')
              }
              className="flex items-center gap-1 rounded-lg border border-[var(--studio-accent-ring)] bg-[var(--studio-accent-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--studio-text)] transition hover:bg-[var(--studio-accent)] hover:text-[var(--studio-accent-contrast)]"
              title="Download standalone styled HTML Pour Recipe (works offline & mobile)"
            >
              <FileCode2 strokeWidth={1.5} className="h-3.5 w-3.5" /> .html
            </button>
            <button
              type="button"
              onClick={() => downloadTextFile(`${slug}_pour_sheet.json`, json, 'application/json')}
              className="flex items-center gap-1 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface-recessed)] px-2 py-1.5 text-[11px] font-medium text-[var(--studio-text-secondary)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
              title="Download JSON"
            >
              <FileJson strokeWidth={1.5} className="h-3.5 w-3.5" /> .json
            </button>
          </div>
        </div>

        {/* Ruled Tabular Ledger */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="border-y border-[var(--studio-border-strong)] text-[10px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
              <tr>
                <th className="py-2.5 pr-3">Mould Piece</th>
                <th className="px-2 py-2.5 text-right">Net cm³</th>
                <th className="px-2 py-2.5 text-right">+Waste</th>
                <th className="px-2 py-2.5 text-right">Plaster (g)</th>
                <th className="px-2 py-2.5 text-right">Water (mL)</th>
                <th className="py-2.5 pl-2 text-right">Slurry (g)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--studio-divider-subtle)]">
              {sheet.rows.map((row) => (
                <tr key={row.id} className="transition hover:bg-[var(--studio-surface-recessed)]/50">
                  <td className="py-2.5 pr-3 font-medium text-[var(--studio-text)]">{row.name}</td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--studio-muted)]">
                    {row.volumeCm3.toFixed(1)}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--studio-text-secondary)]">
                    {row.effectiveVolumeCm3.toFixed(1)}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono font-semibold tabular-nums text-[var(--studio-accent)]">
                    {Math.round(row.plasterGrams)}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono font-semibold tabular-nums text-[var(--studio-water)]">
                    {Math.round(row.waterMl)}
                  </td>
                  <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-[var(--studio-text)]">
                    {Math.round(row.totalSlurryGrams)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-y border-[var(--studio-border-strong)] bg-[var(--studio-surface-recessed)]/65 font-semibold">
              <tr>
                <td className="font-serif-studio py-2.5 pr-3 text-[13px] text-[var(--studio-text)]">
                  Total Batch
                </td>
                <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--studio-text-secondary)]">
                  {sheet.totals.volumeCm3.toFixed(1)}
                </td>
                <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--studio-text)]">
                  {sheet.totals.effectiveVolumeCm3.toFixed(1)}
                </td>
                <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--studio-accent)]">
                  {Math.round(sheet.totals.plasterGrams)} g
                </td>
                <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--studio-water)]">
                  {Math.round(sheet.totals.waterMl)} mL
                </td>
                <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-[var(--studio-text)]">
                  {Math.round(sheet.totals.totalSlurryGrams)} g
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Studio Mixing Notes */}
        <div className="mt-5 border-t border-[var(--studio-border)] pt-4 text-[11.5px] leading-relaxed text-[var(--studio-muted)]">
          <div className="mb-1.5 text-[10px] font-semibold tracking-[0.1em] text-[var(--studio-text)] uppercase">
            Studio Mixing Procedure
          </div>
          <ol className="list-decimal space-y-1 pl-4">
            <li>Weigh cool, clean water into a mixing bucket first.</li>
            <li>Sift dry pottery plaster evenly over the water surface over 1–2 min; slake 2–3 min.</li>
            <li>Mix slowly to minimize air bubbles, tap gently, and pour steadily into clamped casing.</li>
          </ol>
        </div>
      </div>
    </div>
  );
}
