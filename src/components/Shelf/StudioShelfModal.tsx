import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  FolderOpen,
  Library,
  Loader2,
  RefreshCw,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import {
  deleteShelfProject,
  formatRelativeTime,
  listShelfProjects,
  loadShelfProject,
  saveShelfProject,
  type ShelfProjectRecord,
  type ShelfProjectSummary,
} from '../../services/shelfClient';
import type { ProjectState, SidecarStatus, StudioBuildResult } from '../../types/project';

interface StudioShelfModalProps {
  open: boolean;
  state: ProjectState;
  result: StudioBuildResult | null;
  sidecarStatus: SidecarStatus;
  onClose: () => void;
  onLoadRecord: (record: ShelfProjectRecord) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export function StudioShelfModal({
  open,
  state,
  result,
  sidecarStatus,
  onClose,
  onLoadRecord,
  onNotify,
}: StudioShelfModalProps) {
  const [projects, setProjects] = useState<ShelfProjectSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [offlineError, setOfflineError] = useState<string | null>(null);

  const fetchList = useCallback(async () => {
    setLoading(true);
    setOfflineError(null);
    try {
      const list = await listShelfProjects();
      setProjects(list);
    } catch {
      setOfflineError('Studio Shelf server is offline. Start it with npm run studio:lan.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void fetchList();
  }, [open, fetchList]);

  if (!open) return null;

  const isImported = state.source?.kind === 'imported_mesh';

  const handleSaveCurrent = async () => {
    setSaving(true);
    setOfflineError(null);
    try {
      const saved = await saveShelfProject(state, result);
      onNotify(
        'success',
        saved.needsSourceStl
          ? `Saved "${saved.name}" settings to Studio Shelf (STL omitted).`
          : `Saved "${saved.name}" to Studio Shelf.`
      );
      await fetchList();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setOfflineError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleLoad = async (id: string) => {
    setBusyId(id);
    try {
      const rec = await loadShelfProject(id);
      onLoadRecord(rec);
      onClose();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: ShelfProjectSummary) => {
    setBusyId(item.id);
    try {
      await deleteShelfProject(item.id);
      setProjects((prev) => prev.filter((p) => p.id !== item.id));
      onNotify('info', `Deleted "${item.name}" from Studio Shelf.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const showOffline = sidecarStatus === 'offline' && offlineError !== null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex justify-end bg-[var(--studio-backdrop-scrim)] backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-label="Studio Shelf"
        className="studio-grain-surface relative flex h-full w-full max-w-md flex-col border-l border-[var(--studio-border-strong)] bg-[var(--studio-inspector)] text-[var(--studio-text)]"
        style={{ boxShadow: 'var(--studio-shadow-float)' }}
      >
        {/* Header */}
        <div className="relative z-10 flex items-center justify-between border-b border-[var(--studio-border)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Library strokeWidth={1.5} className="h-5 w-5 text-[var(--studio-accent)]" />
            <div>
              <h2 className="font-serif-studio text-[19px] font-semibold leading-none text-[var(--studio-text)]">
                Studio Shelf
              </h2>
              <p className="mt-1 font-mono text-[10px] text-[var(--studio-muted)]">
                Shared across desktop &amp; phone · saved_projects/
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void fetchList()}
              title="Refresh shelf"
              className="rounded-lg p-1.5 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
            >
              <RefreshCw
                strokeWidth={1.5}
                className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Studio Shelf"
              className="rounded-lg p-1.5 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
            >
              <X strokeWidth={1.5} className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Save Current Action */}
        <div className="relative z-10 border-b border-[var(--studio-border)] bg-[var(--studio-surface)]/55 px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[10px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
                Active Vessel
              </div>
              <div className="font-serif-studio mt-0.5 truncate text-[16px] font-semibold text-[var(--studio-text)]">
                {state.name}
              </div>
              {isImported && (
                <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-[var(--studio-amber-text)]">
                  <AlertTriangle strokeWidth={1.5} className="h-3 w-3 shrink-0 text-[var(--studio-amber)]" />
                  <span>Saves settings only (STL binary omitted for fast sync)</span>
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={saving || showOffline}
              onClick={() => void handleSaveCurrent()}
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--studio-accent)] px-3 py-2 text-[11.5px] font-semibold text-[var(--studio-accent-contrast)] transition hover:bg-[var(--studio-accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {saving ? (
                <Loader2 strokeWidth={1.5} className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <BookmarkPlus strokeWidth={1.5} className="h-3.5 w-3.5" />
              )}
              Save to Shelf
            </button>
          </div>
        </div>

        {/* Project List */}
        <div className="relative z-10 min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {offlineError ? (
            <div className="rounded-xl border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] p-4 text-[12px] text-[var(--studio-muted)]">
              <div className="flex items-center gap-2 font-medium text-[var(--studio-text)]">
                <WifiOff strokeWidth={1.5} className="h-4 w-4 text-[var(--studio-amber)]" />
                Shelf Unavailable
              </div>
              <p className="mt-1.5 leading-relaxed">{offlineError}</p>
              <p className="mt-2 text-[11px] text-[var(--studio-dim)]">
                Local JSON Save &amp; Load in the top bar continue to work offline.
              </p>
            </div>
          ) : loading && projects.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-[var(--studio-muted)]">
              <Loader2 strokeWidth={1.5} className="h-4 w-4 animate-spin text-[var(--studio-accent)]" />
              Loading saved vessels…
            </div>
          ) : projects.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--studio-border-strong)] px-4 py-10 text-center">
              <Library strokeWidth={1.5} className="mx-auto mb-2 h-6 w-6 text-[var(--studio-dim)]" />
              <div className="text-[12.5px] font-medium text-[var(--studio-text)]">
                Your shelf is empty
              </div>
              <p className="mt-1 text-[11px] text-[var(--studio-muted)]">
                Tap <strong>Save to Shelf</strong> to share this vessel between your phone and desktop.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {projects.map((item) => {
                const isBusy = busyId === item.id;
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-3.5 transition hover:border-[var(--studio-border-strong)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-serif-studio truncate text-[15px] font-semibold text-[var(--studio-text)]">
                          {item.name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px] tabular-nums text-[var(--studio-muted)]">
                          <span>{formatRelativeTime(item.updatedAt)}</span>
                          {item.summary && (
                            <>
                              <span>·</span>
                              <span className="truncate">{item.summary}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-semibold uppercase ${
                          item.needsSourceStl
                            ? 'bg-[var(--studio-amber-soft)] text-[var(--studio-amber-text)]'
                            : 'bg-[var(--studio-sage-soft)] text-[var(--studio-sage-text)]'
                        }`}
                      >
                        {item.needsSourceStl ? 'STL' : 'Lathe'}
                      </span>
                    </div>

                    {item.needsSourceStl && (
                      <div className="mt-2 rounded-lg bg-[var(--studio-amber-soft)]/70 px-2.5 py-1.5 text-[10.5px] text-[var(--studio-amber-text)]">
                        Re-attach{' '}
                        <span className="font-mono font-medium">
                          {item.sourceFilename || 'source STL'}
                        </span>{' '}
                        on load
                      </div>
                    )}

                    <div className="mt-3 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(item)}
                        aria-label={`Delete ${item.name}`}
                        className="rounded-lg p-1.5 text-[var(--studio-muted)] transition hover:bg-[var(--studio-danger-soft)] hover:text-[var(--studio-danger)] disabled:opacity-40"
                      >
                        <Trash2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleLoad(item.id)}
                        className="flex items-center gap-1.5 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface-recessed)] px-3 py-1.5 text-[11px] font-semibold text-[var(--studio-text)] transition hover:bg-[var(--studio-accent)] hover:border-[var(--studio-accent)] hover:text-[var(--studio-accent-contrast)] disabled:opacity-45"
                      >
                        {isBusy ? (
                          <Loader2 strokeWidth={1.5} className="h-3 w-3 animate-spin" />
                        ) : (
                          <FolderOpen strokeWidth={1.5} className="h-3 w-3" />
                        )}
                        Load
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
