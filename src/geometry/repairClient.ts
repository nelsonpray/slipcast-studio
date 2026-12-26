import type { RawMeshZUp } from '../types/project';
import { encodeRawMeshToSTLUnchecked, parseSTLBuffer } from './meshImport';

export const DEFAULT_SIDECAR_URL =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIDECAR_URL ||
  '/api/sidecar';
export const HEALTH_TIMEOUT_MS = 1200;
export const REPAIR_TIMEOUT_MS = 120000;

export class SidecarTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SidecarTimeoutError';
  }
}

/**
 * Returns true ONLY for intentional caller-superseded cancellations (not real timeouts).
 */
export function isSupersededAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof SidecarTimeoutError) return false;
  const e = err as { name?: string; message?: string };
  if (e.name === 'SidecarTimeoutError') return false;
  if (e.name === 'AbortError') return true;
  return false;
}

export interface SidecarHealthResult {
  online: boolean;
  engine?: string;
  version?: string;
}

export interface SidecarRepairResult {
  rawMeshZUp: RawMeshZUp;
  repairedStlBytes: Uint8Array;
  originalFaces: number;
  repairedFaces: number;
  watertight: boolean;
  elapsedMs: number;
}

/**
 * Probes the optional local Python mesh-repair sidecar via GET /health (1.2 s timeout).
 * Fails silently with `{ online: false }` when offline so the browser app stays clean.
 */
export async function checkSidecarHealth(
  baseUrl = DEFAULT_SIDECAR_URL,
  timeoutMs = HEALTH_TIMEOUT_MS
): Promise<SidecarHealthResult> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(
    () => controller.abort(new Error('Sidecar health check timed out')),
    timeoutMs
  );
  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return { online: false };
    const data = (await res.json()) as { status?: string; engine?: string; version?: string };
    return {
      online: data.status === 'ok',
      engine: data.engine,
      version: data.version,
    };
  } catch {
    return { online: false };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * Sends a Binary STL buffer (or unchecked RawMeshZUp) to POST /repair (120 s timeout)
 * and parses the returned guaranteed-watertight Binary STL.
 */
export async function repairMeshViaSidecar(
  input: RawMeshZUp | Uint8Array,
  options?: {
    baseUrl?: string;
    targetFaces?: number;
    keepLargest?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }
): Promise<SidecarRepairResult> {
  const baseUrl = options?.baseUrl ?? DEFAULT_SIDECAR_URL;
  const targetFaces = options?.targetFaces ?? 120000;
  const keepLargest = options?.keepLargest ?? true;
  const timeoutMs = options?.timeoutMs ?? REPAIR_TIMEOUT_MS;
  const callerSignal = options?.signal;

  const stlBytes =
    input instanceof Uint8Array ? input : encodeRawMeshToSTLUnchecked(input, 'import');

  const controller = new AbortController();
  const onCallerAbort = () => {
    const err = new Error('Repair superseded');
    err.name = 'AbortError';
    controller.abort(err);
  };
  if (callerSignal) {
    if (callerSignal.aborted) {
      onCallerAbort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    controller.abort(
      new SidecarTimeoutError(
        `Sidecar repair timed out after ${Math.round(timeoutMs / 1000)}s`
      )
    );
  }, timeoutMs);

  try {
    const url = `${baseUrl}/repair?target_faces=${encodeURIComponent(String(targetFaces))}&keep_largest=${keepLargest ? 'true' : 'false'}`;
    const bodyCopy = new Uint8Array(stlBytes.byteLength);
    bodyCopy.set(stlBytes);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
      },
      body: bodyCopy,
      signal: controller.signal,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Sidecar repair failed (${res.status}): ${detail || res.statusText}`);
    }

    const outBuf = new Uint8Array(await res.arrayBuffer());
    const rawMeshZUp = parseSTLBuffer(outBuf, {
      weldToleranceMm: 0.005,
      keepLargestComponent: keepLargest,
    });

    return {
      rawMeshZUp,
      repairedStlBytes: outBuf,
      originalFaces: Number(res.headers.get('x-original-faces') ?? 0),
      repairedFaces: Number(res.headers.get('x-repaired-faces') ?? rawMeshZUp.indices.length / 3),
      watertight: (res.headers.get('x-watertight') ?? 'false').toLowerCase() === 'true',
      elapsedMs: Number(res.headers.get('x-elapsed-ms') ?? 0),
    };
  } catch (err) {
    if (controller.signal.aborted && controller.signal.reason instanceof SidecarTimeoutError) {
      throw controller.signal.reason;
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}
