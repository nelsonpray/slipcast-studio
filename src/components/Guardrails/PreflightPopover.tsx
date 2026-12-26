import { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import type {
  PreflightCheck,
  PreflightFixAction,
  StudioPreflightReport,
} from '../../geometry/preflight';
import type { WorkflowTab } from '../../types/project';

const TAB_LABELS: Record<WorkflowTab, string> = {
  shape: '1 · Shape',
  mould: '2 · Mould',
  case: '3 · Case',
  export: '4 · Export',
};

const TAB_ORDER: WorkflowTab[] = ['shape', 'mould', 'case', 'export'];

interface PreflightPopoverProps {
  open: boolean;
  report: StudioPreflightReport;
  onClose: () => void;
  onApplyFix: (action: PreflightFixAction) => void;
  onJumpToTab: (tab: WorkflowTab) => void;
}

export function PreflightPopover({
  open,
  report,
  onClose,
  onApplyFix,
  onJumpToTab,
}: PreflightPopoverProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        // Ignore clicks on the pill button itself (toggled by parent)
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-preflight-trigger="true"]')) return;
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const grouped = TAB_ORDER.map((tab) => ({
    tab,
    items: report.checks.filter((c) => c.tab === tab),
  })).filter((g) => g.items.length > 0);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Studio Preflight Checks"
      className="fixed top-[54px] right-3 z-50 flex max-h-[70dvh] w-[368px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] backdrop-blur-md md:top-[58px] md:right-4"
      style={{ boxShadow: 'var(--studio-shadow-float)' }}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--studio-border)] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {report.status === 'ready' ? (
            <CheckCircle2 strokeWidth={1.6} className="h-4 w-4 shrink-0 text-[var(--studio-sage)]" />
          ) : report.status === 'blocker' ? (
            <ShieldAlert strokeWidth={1.6} className="h-4 w-4 shrink-0 text-[var(--studio-danger)]" />
          ) : (
            <AlertTriangle strokeWidth={1.6} className="h-4 w-4 shrink-0 text-[var(--studio-amber)]" />
          )}
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-[var(--studio-text)]">
              Studio Preflight
            </div>
            <div className="text-[10.5px] text-[var(--studio-muted)]">
              {report.status === 'ready'
                ? 'All casting & print guardrails clear'
                : `${report.blockerCount} blocker${report.blockerCount === 1 ? '' : 's'} · ${report.cautionCount} caution${report.cautionCount === 1 ? '' : 's'}`}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close preflight popover"
          className="rounded-md p-1 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
        >
          <X strokeWidth={1.6} className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3.5">
        {report.status === 'ready' ? (
          <div className="rounded-lg border border-[var(--studio-sage)]/30 bg-[var(--studio-sage-soft)] px-3 py-3 text-[11.5px] leading-relaxed text-[var(--studio-sage-text)]">
            Your vessel proportions, plaster cavity draft, casing tolerances, and mixing ratio all
            sit cleanly inside workshop-safe ranges. Ready to print and pour!
          </div>
        ) : (
          grouped.map(({ tab, items }) => (
            <div key={tab} className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
                  {TAB_LABELS[tab]}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onJumpToTab(tab);
                    onClose();
                  }}
                  className="flex items-center gap-0.5 text-[10.5px] font-medium text-[var(--studio-accent)] hover:underline"
                >
                  Open <ArrowRight strokeWidth={1.6} className="h-3 w-3" />
                </button>
              </div>
              <div className="space-y-2">
                {items.map((check) => (
                  <CheckCard
                    key={check.id}
                    check={check}
                    onApplyFix={(action) => {
                      onApplyFix(action);
                      if (action.kind === 'navigate_tab') onClose();
                    }}
                  />
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="shrink-0 border-t border-[var(--studio-border)] bg-[var(--studio-surface-recessed)]/70 px-3.5 py-2 text-[10px] text-[var(--studio-dim)]">
        Guardrails advise clearly without blocking export. Experienced makers may override any tip.
      </div>
    </div>
  );
}

function CheckCard({
  check,
  onApplyFix,
}: {
  check: PreflightCheck;
  onApplyFix: (action: PreflightFixAction) => void;
}) {
  const isBlocker = check.severity === 'blocker';
  return (
    <div
      className={`rounded-lg border px-2.5 py-2 text-[11px] ${
        isBlocker
          ? 'border-[var(--studio-danger)]/35 bg-[var(--studio-danger-soft)]/70'
          : 'border-[var(--studio-amber)]/35 bg-[var(--studio-amber-soft)]/70'
      }`}
    >
      <div className="flex items-start gap-1.5">
        {isBlocker ? (
          <ShieldAlert strokeWidth={1.6} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-danger)]" />
        ) : (
          <AlertTriangle strokeWidth={1.6} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-amber)]" />
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="font-semibold leading-snug text-[var(--studio-text)]">
            {check.title}
          </div>
          <p className="leading-snug text-[var(--studio-text-secondary)]">
            {check.explanation}
          </p>
          <p className="text-[10.5px] leading-snug text-[var(--studio-muted)]">
            <strong className="font-medium">Why it matters:</strong> {check.whyItMatters}
          </p>
          {check.fixes && check.fixes.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {check.fixes.map((fix, idx) => (
                <button
                  key={`${check.id}-fix-${idx}`}
                  type="button"
                  onClick={() => onApplyFix(fix)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--studio-text)] shadow-[var(--studio-shadow-soft)] transition hover:border-[var(--studio-accent-ring)] hover:text-[var(--studio-accent)]"
                >
                  {fix.kind === 'navigate_tab' ? (
                    <ArrowRight strokeWidth={1.5} className="h-3 w-3 text-[var(--studio-muted)]" />
                  ) : (
                    <Wrench strokeWidth={1.5} className="h-3 w-3 text-[var(--studio-accent)]" />
                  )}
                  {fix.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
