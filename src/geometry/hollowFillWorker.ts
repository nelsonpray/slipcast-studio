import Module from 'manifold-3d';
import manifoldWasmUrl from 'manifold-3d/manifold.wasm?url';
import { extractRawMeshZUp } from '../kernel/coords';
import type { HollowFillMode } from '../types/project';
import { solidifyImportedMesh } from './hollowFill';

interface WorkerInput {
  positions: Float32Array;
  indices: Uint32Array;
  hollowFillMode: HollowFillMode;
  voxelResolutionMm: number;
}

self.onmessage = async (event: MessageEvent<WorkerInput>) => {
  try {
    const { positions, indices, hollowFillMode, voxelResolutionMm } = event.data;
    const wasm = await Module({
      locateFile: () => manifoldWasmUrl,
    });
    wasm.setup();

    const { manifold, report } = solidifyImportedMesh(
      wasm,
      { positions, indices },
      { hollowFillMode, voxelResolutionMm }
    );
    const out = extractRawMeshZUp(manifold, 0);
    manifold.delete();

    (self as unknown as Worker).postMessage(
      {
        ok: true,
        positions: out.positions,
        indices: out.indices,
        report,
      },
      [out.positions.buffer, out.indices.buffer]
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
