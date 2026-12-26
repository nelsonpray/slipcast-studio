import type { ProjectState, StudioBuildResult } from '../types/project';

function resolveProjectsBaseUrl(): string {
  const envUrl = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIDECAR_URL;
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    try {
      return `${new URL(envUrl).origin}/api/projects`;
    } catch {
      // Fall through to same-origin relative path
    }
  }
  return '/api/projects';
}

export const SHELF_API_BASE = resolveProjectsBaseUrl();

export interface ShelfProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  sourceKind: 'lathe' | 'imported_mesh' | string;
  summary: string;
  needsSourceStl: boolean;
  sourceFilename?: string | null;
}

export interface ShelfProjectRecord extends ShelfProjectSummary {
  project: ProjectState;
}

function slugifyId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || `project-${Date.now().toString(36)}`;
}

/**
 * Produces a lightweight, binary-free JSON payload safe to upload from mobile browsers.
 * Lathe projects persist 100% intact; imported_mesh projects keep all mould/case/shrinkage
 * settings without any raw 15 MB STL buffer.
 */
export function buildCleanShelfPayload(
  state: ProjectState,
  result: StudioBuildResult | null,
  explicitId?: string
): {
  id: string;
  name: string;
  summary: string;
  project: ProjectState;
} {
  const isImported = state.source?.kind === 'imported_mesh';
  const cs = state.surfaceModifiers?.crossSection;
  const patternType = state.surfaceModifiers?.wallPattern?.type;
  const tags: string[] = [];
  if (!isImported && cs) {
    if (cs.loftMode === 'origami') tags.push(`origami ${cs.sides}`);
    else if (cs.shape !== 'circle') tags.push(cs.shape.replace(/_/g, ' '));
  }
  if (!isImported && patternType && patternType !== 'none' && cs?.loftMode !== 'origami') {
    tags.push(patternType.replace(/_/g, ' '));
  }
  const tagSuffix = tags.length > 0 ? ` · ${tags.join(' + ')}` : '';
  const summary = isImported
    ? `Imported STL · ${state.source?.kind === 'imported_mesh' ? state.source.filename || 're-attach' : ''}`
    : result?.vessel.firedBounds
      ? `Lathe · ${result.vessel.firedBounds.heightMm.toFixed(0)} × Ø${result.vessel.firedBounds.maxDiameterMm.toFixed(0)} mm${tagSuffix}`
      : `Lathe · ${state.profile.presetId}${tagSuffix}`;

  // Deep clone via JSON so zero typed arrays / binary references ever enter the payload
  const projectClone = JSON.parse(JSON.stringify(state)) as ProjectState;

  return {
    id: explicitId ?? slugifyId(state.name),
    name: state.name.trim() || 'Untitled Vessel',
    summary,
    project: projectClone,
  };
}

export async function listShelfProjects(timeoutMs = 3500): Promise<ShelfProjectSummary[]> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(new Error('Shelf request timed out')), timeoutMs);
  try {
    const res = await fetch(SHELF_API_BASE, { method: 'GET', signal: controller.signal });
    if (!res.ok) throw new Error(`Shelf list failed (${res.status})`);
    const data = (await res.json()) as { projects?: ShelfProjectSummary[] };
    return Array.isArray(data.projects) ? data.projects : [];
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function saveShelfProject(
  state: ProjectState,
  result: StudioBuildResult | null,
  explicitId?: string
): Promise<ShelfProjectSummary> {
  const payload = buildCleanShelfPayload(state, result, explicitId);
  const res = await fetch(SHELF_API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Save to shelf failed (${res.status}): ${detail || res.statusText}`);
  }
  return (await res.json()) as ShelfProjectSummary;
}

export async function loadShelfProject(id: string): Promise<ShelfProjectRecord> {
  const res = await fetch(`${SHELF_API_BASE}/${encodeURIComponent(id)}`, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Load failed (${res.status})`);
  }
  return (await res.json()) as ShelfProjectRecord;
}

export async function deleteShelfProject(id: string): Promise<void> {
  const res = await fetch(`${SHELF_API_BASE}/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) {
    throw new Error(`Delete failed (${res.status})`);
  }
}

export function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'saved';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}
