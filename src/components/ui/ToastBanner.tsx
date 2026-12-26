import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  kind: 'error' | 'info' | 'success';
  title?: string;
  message: string;
  onDismiss: () => void;
}

interface ToastBannerProps {
  toasts: ToastItem[];
  processingMessage?: string | null;
  isBuilding?: boolean;
}

export function ToastBanner({ toasts, processingMessage, isBuilding }: ToastBannerProps) {
  const showProgress = Boolean(processingMessage || isBuilding);
  if (!showProgress && toasts.length === 0) return null;

  return (
    <div className="no-print pointer-events-none fixed right-4 bottom-[76px] z-40 flex max-w-sm flex-col items-end gap-2 md:bottom-4">
      {showProgress && (
        <div
          className="pointer-events-auto flex items-center gap-2 rounded-full border border-[var(--studio-border-strong)] bg-[var(--studio-dock-bg)] px-3.5 py-1.5 text-[11px] text-[var(--studio-text)] backdrop-blur-md"
          style={{ boxShadow: 'var(--studio-shadow-float)' }}
        >
          <Loader2 strokeWidth={1.5} className="h-3.5 w-3.5 animate-spin text-[var(--studio-accent)]" />
          <span className="max-w-[260px] truncate">
            {processingMessage ?? 'Updating geometry…'}
          </span>
        </div>
      )}

      {toasts.map((toast) => {
        const isErr = toast.kind === 'error';
        const isOk = toast.kind === 'success';
        return (
          <div
            key={toast.id}
            role={isErr ? 'alert' : 'status'}
            className={`pointer-events-auto flex w-full items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12px] backdrop-blur-md ${
              isErr
                ? 'border-[var(--studio-danger)]/35 bg-[var(--studio-elevated)] text-[var(--studio-danger-text)]'
                : isOk
                  ? 'border-[var(--studio-sage)]/35 bg-[var(--studio-elevated)] text-[var(--studio-sage-text)]'
                  : 'border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] text-[var(--studio-text)]'
            }`}
            style={{ boxShadow: 'var(--studio-shadow-float)' }}
          >
            {isErr ? (
              <AlertCircle
                strokeWidth={1.5}
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--studio-danger)]"
              />
            ) : (
              <CheckCircle2
                strokeWidth={1.5}
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--studio-sage)]"
              />
            )}
            <div className="min-w-0 flex-1">
              {toast.title && (
                <div className="font-medium text-[var(--studio-text)]">{toast.title}</div>
              )}
              <div className="leading-snug opacity-90">{toast.message}</div>
            </div>
            <button
              type="button"
              onClick={toast.onDismiss}
              aria-label="Dismiss notification"
              className="rounded p-0.5 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
            >
              <X strokeWidth={1.5} className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
