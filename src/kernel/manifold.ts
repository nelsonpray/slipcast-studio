import Module from 'manifold-3d';
import type { ManifoldToplevel } from 'manifold-3d';

let manifoldPromise: Promise<ManifoldToplevel> | null = null;
let cachedManifold: ManifoldToplevel | null = null;

/**
 * Returns the singleton initialized manifold-3d WASM module.
 * Works cleanly in both Vite browser builds (via ?url asset import)
 * and Node/Vitest (via native file resolution next to manifold.js).
 */
export function getManifold(): Promise<ManifoldToplevel> {
  if (cachedManifold) return Promise.resolve(cachedManifold);
  if (manifoldPromise) return manifoldPromise;

  manifoldPromise = (async () => {
    const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

    let wasm: ManifoldToplevel;
    if (isBrowser) {
      const wasmUrlMod = await import('manifold-3d/manifold.wasm?url');
      const wasmUrl = wasmUrlMod.default;
      wasm = await Module({
        locateFile: () => wasmUrl,
      });
    } else {
      // Node / Vitest environment: let Emscripten resolve manifold.wasm directly next to manifold.js
      wasm = await Module();
    }

    wasm.setup();
    cachedManifold = wasm;
    return wasm;
  })().catch((err) => {
    manifoldPromise = null;
    throw err;
  });

  return manifoldPromise;
}

export function isManifoldReady(): boolean {
  return cachedManifold !== null;
}

export interface DisposableWasm {
  delete(): void;
}

/**
 * Deterministic lifetime scope for Emscripten/manifold-3d heap objects.
 * Track all temporary CrossSection and Manifold instances and call dispose() in finally.
 */
export class ManifoldScope {
  private readonly items: DisposableWasm[] = [];
  private readonly kept = new Set<DisposableWasm>();

  public track<T extends DisposableWasm>(obj: T): T {
    this.items.push(obj);
    return obj;
  }

  public keep<T extends DisposableWasm>(obj: T): T {
    this.kept.add(obj);
    return obj;
  }

  public dispose(): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      if (!this.kept.has(item)) {
        try {
          item.delete();
        } catch {
          // Ignore double-delete on already freed WASM objects
        }
      }
    }
    this.items.length = 0;
  }
}

export type { ManifoldToplevel };
