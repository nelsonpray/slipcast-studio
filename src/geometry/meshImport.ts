import { strFromU8, unzipSync } from 'fflate';
import type {
  ImportedMeshAsset,
  ImportedMeshConfig,
  MeshImportDiagnostics,
  RawMeshZUp,
} from '../types/project';
import { shrinkageScaleFactor } from './shrinkage';
import { computeBoundsZUp } from './validator';

const UNIT_TO_MM: Record<string, number> = {
  millimeter: 1,
  millimeters: 1,
  mm: 1,
  centimeter: 10,
  centimeters: 10,
  cm: 10,
  meter: 1000,
  meters: 1000,
  m: 1000,
  inch: 25.4,
  inches: 25.4,
  in: 25.4,
  foot: 304.8,
  feet: 304.8,
  ft: 304.8,
  micron: 0.001,
  microns: 0.001,
};

export interface CleanupOptions {
  /** Euclidean spatial welding radius in mm (default 0.005 mm = 5 µm). */
  weldToleranceMm?: number;
  /** Strip disconnected stray dust shells, retaining only the largest connected component. */
  keepLargestComponent?: boolean;
}

function finalizeWeldedMesh(
  clusterPos: Float32Array,
  numClusters: number,
  remap: Uint32Array,
  srcIdx: Uint32Array,
  originalTriangles: number,
  weldedVertices: number,
  keepLargest: boolean
): { mesh: RawMeshZUp; diagnostics: MeshImportDiagnostics } {
  // 2. Strip degenerate/zero-area triangles & duplicate/opposing faces
  let removedDegenerateFaces = 0;
  let removedDuplicateFaces = 0;
  const seenFaces = new Set<string>();
  const cleanTris: number[] = [];

  for (let t = 0; t < originalTriangles; t++) {
    const a = remap[srcIdx[t * 3]];
    const b = remap[srcIdx[t * 3 + 1]];
    const c = remap[srcIdx[t * 3 + 2]];

    if (a === b || b === c || c === a) {
      removedDegenerateFaces++;
      continue;
    }

    const ax = clusterPos[b * 3] - clusterPos[a * 3];
    const ay = clusterPos[b * 3 + 1] - clusterPos[a * 3 + 1];
    const az = clusterPos[b * 3 + 2] - clusterPos[a * 3 + 2];
    const bx = clusterPos[c * 3] - clusterPos[a * 3];
    const by = clusterPos[c * 3 + 1] - clusterPos[a * 3 + 1];
    const bz = clusterPos[c * 3 + 2] - clusterPos[a * 3 + 2];
    const area2 = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
    if (area2 < 1e-9) {
      removedDegenerateFaces++;
      continue;
    }

    // Canonical sorted triple detects both identical & opposing duplicate faces
    let s0 = a;
    let s1 = b;
    let s2 = c;
    if (s0 > s1) { const tmp = s0; s0 = s1; s1 = tmp; }
    if (s1 > s2) { const tmp = s1; s1 = s2; s2 = tmp; }
    if (s0 > s1) { const tmp = s0; s0 = s1; s1 = tmp; }
    const fKey = `${s0}_${s1}_${s2}`;
    if (seenFaces.has(fKey)) {
      removedDuplicateFaces++;
      continue;
    }
    seenFaces.add(fKey);
    cleanTris.push(a, b, c);
  }

  // 3. Connected components via Union-Find across shared vertices
  const triCount = cleanTris.length / 3;
  const parent = new Int32Array(numClusters);
  for (let i = 0; i < numClusters; i++) parent[i] = i;

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (x: number, y: number) => {
    const rx = find(x);
    const ry = find(y);
    if (rx !== ry) parent[rx] = ry;
  };

  for (let t = 0; t < triCount; t++) {
    const a = cleanTris[t * 3];
    const b = cleanTris[t * 3 + 1];
    const c = cleanTris[t * 3 + 2];
    union(a, b);
    union(b, c);
  }

  const compTriCounts = new Map<number, number>();
  for (let t = 0; t < triCount; t++) {
    const root = find(cleanTris[t * 3]);
    compTriCounts.set(root, (compTriCounts.get(root) ?? 0) + 1);
  }

  let largestRoot = -1;
  let largestCount = -1;
  for (const [root, cnt] of compTriCounts.entries()) {
    if (cnt > largestCount) {
      largestCount = cnt;
      largestRoot = root;
    }
  }

  const componentCount = compTriCounts.size;
  let droppedComponents = 0;
  let droppedComponentTriangles = 0;

  let filteredTris: number[] = cleanTris;
  if (keepLargest && componentCount > 1) {
    droppedComponents = componentCount - 1;
    filteredTris = [];
    for (let t = 0; t < triCount; t++) {
      const a = cleanTris[t * 3];
      if (find(a) === largestRoot) {
        filteredTris.push(a, cleanTris[t * 3 + 1], cleanTris[t * 3 + 2]);
      } else {
        droppedComponentTriangles++;
      }
    }
  }

  // 4. Compact used vertices & count half-edge boundary / non-manifold edges
  const finalVertRemap = new Int32Array(numClusters).fill(-1);
  const outPosList: number[] = [];
  const outIdx = new Uint32Array(filteredTris.length);

  for (let i = 0; i < filteredTris.length; i++) {
    const oldV = filteredTris[i];
    let newV = finalVertRemap[oldV];
    if (newV === -1) {
      newV = outPosList.length / 3;
      finalVertRemap[oldV] = newV;
      outPosList.push(clusterPos[oldV * 3], clusterPos[oldV * 3 + 1], clusterPos[oldV * 3 + 2]);
    }
    outIdx[i] = newV;
  }

  const halfEdges = new Map<string, number>();
  const finalTriCount = outIdx.length / 3;
  for (let t = 0; t < finalTriCount; t++) {
    const i0 = outIdx[t * 3];
    const i1 = outIdx[t * 3 + 1];
    const i2 = outIdx[t * 3 + 2];
    const e0 = `${i0}_${i1}`;
    const e1 = `${i1}_${i2}`;
    const e2 = `${i2}_${i0}`;
    halfEdges.set(e0, (halfEdges.get(e0) ?? 0) + 1);
    halfEdges.set(e1, (halfEdges.get(e1) ?? 0) + 1);
    halfEdges.set(e2, (halfEdges.get(e2) ?? 0) + 1);
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const [key, count] of halfEdges.entries()) {
    if (count > 1) nonManifoldEdges += count - 1;
    const sep = key.indexOf('_');
    const u = key.slice(0, sep);
    const v = key.slice(sep + 1);
    if ((halfEdges.get(`${v}_${u}`) ?? 0) === 0) {
      boundaryEdges++;
    }
  }

  const manifoldAccepted = boundaryEdges === 0 && nonManifoldEdges === 0 && finalTriCount >= 4;

  return {
    mesh: {
      positions: new Float32Array(outPosList),
      indices: outIdx,
    },
    diagnostics: {
      originalTriangles,
      cleanedTriangles: finalTriCount,
      weldedVertices,
      removedDegenerateFaces,
      removedDuplicateFaces,
      componentCount,
      droppedComponents,
      droppedComponentTriangles,
      boundaryEdges,
      nonManifoldEdges,
      manifoldAccepted,
      manifoldStatus: manifoldAccepted ? 'NoError' : 'NotManifold',
    },
  };
}

/**
 * Smarter client-side mesh cleanup for high-poly Meshmixer / sculpted STLs:
 * 1. Exact float32 bit-pattern pre-check: if the mesh is already closed & manifold
 *    (0 boundary, 0 non-manifold edges), skips proximity welding so valid sub-5 µm
 *    sculpt edges (e.g. sidecar-repaired meshes) are never pinched into non-manifold defects.
 * 2. Fallback 3×3×3 neighbor-checked Euclidean spatial-hash welding (<= weldToleranceMm)
 *    when exact welding leaves open micro-cracks or non-manifold edges.
 * 3. Strips degenerate/zero-area faces and duplicate/opposing faces.
 * 4. Optional union-find connected-component filtering retaining the largest shell.
 * 5. Computes exact half-edge diagnostics (open boundary edges & non-manifold edges).
 */
export function cleanupImportedMesh(
  raw: RawMeshZUp,
  options?: CleanupOptions
): { mesh: RawMeshZUp; diagnostics: MeshImportDiagnostics } {
  const weldTol = Math.max(1e-6, options?.weldToleranceMm ?? 0.005);
  const weldTolSq = weldTol * weldTol;
  const keepLargest = options?.keepLargestComponent ?? true;

  const srcPos = raw.positions;
  const srcIdx = raw.indices;
  const srcVertCount = Math.floor(srcPos.length / 3);
  const originalTriangles = Math.floor(srcIdx.length / 3);

  // Pass 1: Exact float32 bit-pattern vertex welding (normalizing -0 to 0)
  const exactMap = new Map<string, number>();
  const exactPosList: number[] = [];
  const exactRemap = new Uint32Array(srcVertCount);
  let exactWelded = 0;

  for (let v = 0; v < srcVertCount; v++) {
    const x = srcPos[v * 3];
    const y = srcPos[v * 3 + 1];
    const z = srcPos[v * 3 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      exactRemap[v] = 0;
      continue;
    }
    const fx = Math.fround(x) || 0;
    const fy = Math.fround(y) || 0;
    const fz = Math.fround(z) || 0;
    const key = `${fx}_${fy}_${fz}`;
    let cid = exactMap.get(key);
    if (cid === undefined) {
      cid = exactPosList.length / 3;
      exactMap.set(key, cid);
      exactPosList.push(fx, fy, fz);
    } else {
      exactWelded++;
    }
    exactRemap[v] = cid;
  }

  const exactResult = finalizeWeldedMesh(
    new Float32Array(exactPosList),
    exactPosList.length / 3,
    exactRemap,
    srcIdx,
    originalTriangles,
    exactWelded,
    keepLargest
  );

  // Skip proximity welding if already watertight & manifold (prevents pinching sub-5 µm edges)
  if (exactResult.diagnostics.manifoldAccepted) {
    return exactResult;
  }

  // Pass 2: 3×3×3 neighbor-checked Euclidean spatial welding for micro-cracks
  const invCell = 1 / weldTol;
  const cellMap = new Map<string, number[]>();
  const clusterSumX: number[] = [];
  const clusterSumY: number[] = [];
  const clusterSumZ: number[] = [];
  const clusterCount: number[] = [];
  const remap = new Uint32Array(srcVertCount);

  let weldedVertices = 0;

  for (let v = 0; v < srcVertCount; v++) {
    const x = srcPos[v * 3];
    const y = srcPos[v * 3 + 1];
    const z = srcPos[v * 3 + 2];

    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      remap[v] = 0;
      continue;
    }

    const cx = Math.floor(x * invCell);
    const cy = Math.floor(y * invCell);
    const cz = Math.floor(z * invCell);

    let bestCluster = -1;
    let bestDistSq = weldTolSq;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = cellMap.get(`${cx + dx}_${cy + dy}_${cz + dz}`);
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const cid = bucket[b];
            const invN = 1 / clusterCount[cid];
            const mx = clusterSumX[cid] * invN;
            const my = clusterSumY[cid] * invN;
            const mz = clusterSumZ[cid] * invN;
            const ddx = x - mx;
            const ddy = y - my;
            const ddz = z - mz;
            const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
            if (d2 <= bestDistSq) {
              bestDistSq = d2;
              bestCluster = cid;
            }
          }
        }
      }
    }

    if (bestCluster >= 0) {
      clusterSumX[bestCluster] += x;
      clusterSumY[bestCluster] += y;
      clusterSumZ[bestCluster] += z;
      clusterCount[bestCluster]++;
      remap[v] = bestCluster;
      weldedVertices++;
    } else {
      const cid = clusterCount.length;
      clusterSumX.push(x);
      clusterSumY.push(y);
      clusterSumZ.push(z);
      clusterCount.push(1);
      remap[v] = cid;

      const key = `${cx}_${cy}_${cz}`;
      let bucket = cellMap.get(key);
      if (!bucket) {
        bucket = [];
        cellMap.set(key, bucket);
      }
      bucket.push(cid);
    }
  }

  const numClusters = clusterCount.length;
  const clusterPos = new Float32Array(numClusters * 3);
  for (let i = 0; i < numClusters; i++) {
    const invN = 1 / clusterCount[i];
    clusterPos[i * 3] = clusterSumX[i] * invN;
    clusterPos[i * 3 + 1] = clusterSumY[i] * invN;
    clusterPos[i * 3 + 2] = clusterSumZ[i] * invN;
  }

  const proxResult = finalizeWeldedMesh(
    clusterPos,
    numClusters,
    remap,
    srcIdx,
    originalTriangles,
    weldedVertices,
    keepLargest
  );

  const exactDefects =
    exactResult.diagnostics.boundaryEdges + exactResult.diagnostics.nonManifoldEdges;
  const proxDefects =
    proxResult.diagnostics.boundaryEdges + proxResult.diagnostics.nonManifoldEdges;
  return proxDefects <= exactDefects ? proxResult : exactResult;
}

/**
 * Checks whether a raw STL buffer is Binary STL (strict length match) vs ASCII STL.
 */
function isBinarySTL(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 84) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triCount = view.getUint32(80, true);
  if (84 + triCount * 50 === bytes.byteLength) {
    return true;
  }
  const head = strFromU8(bytes.subarray(0, Math.min(256, bytes.byteLength))).trimStart();
  return !(head.startsWith('solid') && head.includes('facet'));
}

/**
 * Parses a Binary or ASCII STL buffer into a raw triangle soup before cleanup.
 */
export function parseSTLRaw(bytes: Uint8Array): RawMeshZUp {
  if (isBinarySTL(bytes)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const triCount = view.getUint32(80, true);
    if (bytes.byteLength < 84 + triCount * 50) {
      throw new Error(
        `Truncated Binary STL: expected ${84 + triCount * 50} bytes, got ${bytes.byteLength}.`
      );
    }

    const positions = new Float32Array(triCount * 9);
    const indices = new Uint32Array(triCount * 3);
    let offset = 84;
    for (let t = 0; t < triCount; t++) {
      offset += 12;
      for (let v = 0; v < 3; v++) {
        const dst = (t * 3 + v) * 3;
        positions[dst] = view.getFloat32(offset, true);
        positions[dst + 1] = view.getFloat32(offset + 4, true);
        positions[dst + 2] = view.getFloat32(offset + 8, true);
        indices[t * 3 + v] = t * 3 + v;
        offset += 12;
      }
      offset += 2;
    }
    return { positions, indices };
  }

  const text = strFromU8(bytes);
  const vertexRegex =
    /vertex\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
  const posList: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = vertexRegex.exec(text)) !== null) {
    posList.push(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  const triCount = Math.floor(posList.length / 9);
  if (triCount === 0) {
    throw new Error('STL file contains no valid triangles.');
  }
  const positions = new Float32Array(triCount * 9);
  const indices = new Uint32Array(triCount * 3);
  for (let i = 0; i < triCount * 9; i++) positions[i] = posList[i];
  for (let i = 0; i < triCount * 3; i++) indices[i] = i;
  return { positions, indices };
}

/**
 * Parses a Binary or ASCII STL file buffer into a cleaned Z-up millimeter RawMeshZUp.
 */
export function parseSTLBuffer(bytes: Uint8Array, options?: CleanupOptions): RawMeshZUp {
  return cleanupImportedMesh(parseSTLRaw(bytes), options).mesh;
}

/**
 * Parses a 3MF OPC ZIP archive into a single merged, cleaned Z-up millimeter RawMeshZUp.
 * Respects the <model unit="..."> attribute and applies <build><item transform="..."> matrices.
 */
export function parse3MFBuffer(
  bytes: Uint8Array,
  options?: CleanupOptions
): { mesh: RawMeshZUp; unit: string; diagnostics: MeshImportDiagnostics } {
  const files = unzipSync(bytes);
  const modelKey =
    Object.keys(files).find((k) => k.toLowerCase() === '3d/3dmodel.model') ??
    Object.keys(files).find((k) => k.toLowerCase().endsWith('.model'));

  if (!modelKey) {
    throw new Error('Invalid 3MF file: no .model XML found inside archive.');
  }

  const xml = strFromU8(files[modelKey]);
  const unitMatch = xml.match(/\bunit="([^"]+)"/i);
  const unit = (unitMatch ? unitMatch[1] : 'millimeter').toLowerCase();
  const scaleToMm = UNIT_TO_MM[unit] ?? 1;

  const objects = new Map<number, { positions: number[]; indices: number[] }>();
  const objRegex = /<object\b[^>]*\bid="(\d+)"[^>]*>([\s\S]*?)<\/object>/g;
  let om: RegExpExecArray | null;
  while ((om = objRegex.exec(xml)) !== null) {
    const id = Number(om[1]);
    const body = om[2];

    const positions: number[] = [];
    const vRegex = /<vertex\b[^>]*\bx="([^"]+)"[^>]*\by="([^"]+)"[^>]*\bz="([^"]+)"[^>]*\/?>/g;
    let vm: RegExpExecArray | null;
    while ((vm = vRegex.exec(body)) !== null) {
      positions.push(Number(vm[1]), Number(vm[2]), Number(vm[3]));
    }

    const indices: number[] = [];
    const tRegex = /<triangle\b[^>]*\bv1="(\d+)"[^>]*\bv2="(\d+)"[^>]*\bv3="(\d+)"[^>]*\/?>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRegex.exec(body)) !== null) {
      indices.push(Number(tm[1]), Number(tm[2]), Number(tm[3]));
    }

    if (positions.length >= 9 && indices.length >= 3) {
      objects.set(id, { positions, indices });
    }
  }

  if (objects.size === 0) {
    throw new Error('3MF file contains no mesh objects.');
  }

  const mergedPos: number[] = [];
  const mergedIdx: number[] = [];

  const appendObject = (obj: { positions: number[]; indices: number[] }, mat?: number[]) => {
    const baseVert = mergedPos.length / 3;
    const [m00, m01, m02, m10, m11, m12, m20, m21, m22, tx, ty, tz] = mat ?? [
      1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0,
    ];
    for (let i = 0; i < obj.positions.length; i += 3) {
      const vx = obj.positions[i];
      const vy = obj.positions[i + 1];
      const vz = obj.positions[i + 2];
      mergedPos.push(
        (m00 * vx + m10 * vy + m20 * vz + tx) * scaleToMm,
        (m01 * vx + m11 * vy + m21 * vz + ty) * scaleToMm,
        (m02 * vx + m12 * vy + m22 * vz + tz) * scaleToMm
      );
    }
    for (let t = 0; t < obj.indices.length; t++) {
      mergedIdx.push(baseVert + obj.indices[t]);
    }
  };

  const itemRegex = /<item\b[^>]*\bobjectid="(\d+)"[^>]*?(?:\btransform="([^"]+)")?[^>]*\/?>/g;
  let itemCount = 0;
  let im: RegExpExecArray | null;
  while ((im = itemRegex.exec(xml)) !== null) {
    const obj = objects.get(Number(im[1]));
    if (!obj) continue;
    const mat = im[2] ? im[2].trim().split(/\s+/).map(Number) : undefined;
    appendObject(obj, mat && mat.length === 12 ? mat : undefined);
    itemCount++;
  }

  if (itemCount === 0) {
    for (const obj of objects.values()) {
      appendObject(obj);
    }
  }

  const cleaned = cleanupImportedMesh(
    {
      positions: new Float32Array(mergedPos),
      indices: new Uint32Array(mergedIdx),
    },
    options
  );

  return {
    unit,
    mesh: cleaned.mesh,
    diagnostics: cleaned.diagnostics,
  };
}

/**
 * Serializes any RawMeshZUp (including non-manifold imported meshes!) to raw Binary STL bytes
 * without running the export watertightness gate — used to send dirty sculpts to the repair sidecar.
 */
export function encodeRawMeshToSTLUnchecked(raw: RawMeshZUp, name = 'mesh'): Uint8Array {
  const { positions, indices } = raw;
  const triCount = Math.floor(indices.length / 3);
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const header = `SlipCast Raw STL - ${name}`.slice(0, 80);
  for (let i = 0; i < header.length; i++) bytes[i] = header.charCodeAt(i) & 0x7f;
  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3] * 3;
    const i1 = indices[t * 3 + 1] * 3;
    const i2 = indices[t * 3 + 2] * 3;
    view.setFloat32(offset, 0, true);
    view.setFloat32(offset + 4, 0, true);
    view.setFloat32(offset + 8, 0, true);
    view.setFloat32(offset + 12, positions[i0], true);
    view.setFloat32(offset + 16, positions[i0 + 1], true);
    view.setFloat32(offset + 20, positions[i0 + 2], true);
    view.setFloat32(offset + 24, positions[i1], true);
    view.setFloat32(offset + 28, positions[i1 + 1], true);
    view.setFloat32(offset + 32, positions[i1 + 2], true);
    view.setFloat32(offset + 36, positions[i2], true);
    view.setFloat32(offset + 40, positions[i2 + 1], true);
    view.setFloat32(offset + 44, positions[i2 + 2], true);
    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }
  return bytes;
}

/**
 * Parses an uploaded .stl or .3mf file into a cleaned ImportedMeshAsset with exact diagnostics.
 */
export function parseUploadedMeshFile(
  bytes: Uint8Array,
  filename: string,
  options?: CleanupOptions
): ImportedMeshAsset {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.3mf')) {
    const { mesh, unit, diagnostics } = parse3MFBuffer(bytes, options);
    return {
      rawMeshZUp: mesh,
      filename,
      format: '3mf',
      sourceUnit: unit,
      diagnostics,
      originalStlBytes: encodeRawMeshToSTLUnchecked(mesh, filename),
    };
  }
  const raw = parseSTLRaw(bytes);
  const { mesh, diagnostics } = cleanupImportedMesh(raw, options);
  return {
    rawMeshZUp: mesh,
    filename,
    format: 'stl',
    sourceUnit: 'millimeter',
    diagnostics,
    originalStlBytes: bytes,
  };
}

/**
 * Applies XYZ Euler rotation (degrees), uniform scale, optional clay shrinkage scaling
 * 1/(1-s), auto-center XY + ground minZ = 0, and neighbor-checked cleanup.
 */
export function prepareImportedMesh(
  raw: RawMeshZUp,
  config: ImportedMeshConfig
): RawMeshZUp {
  const rx = (config.rotationDeg[0] * Math.PI) / 180;
  const ry = (config.rotationDeg[1] * Math.PI) / 180;
  const rz = (config.rotationDeg[2] * Math.PI) / 180;

  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);

  const shrinkScale = config.applyShrinkage ? shrinkageScaleFactor(config.shrinkageRate) : 1;
  const totalScale = Math.max(0.01, config.scalePercent / 100) * shrinkScale;

  const out = new Float32Array(raw.positions.length);
  for (let i = 0; i < raw.positions.length; i += 3) {
    let x = raw.positions[i] * totalScale;
    let y = raw.positions[i + 1] * totalScale;
    let z = raw.positions[i + 2] * totalScale;

    const y1 = y * cx - z * sx;
    const z1 = y * sx + z * cx;
    y = y1;
    z = z1;

    const x2 = x * cy + z * sy;
    const z2 = -x * sy + z * cy;
    x = x2;
    z = z2;

    const x3 = x * cz - y * sz;
    const y3 = x * sz + y * cz;
    x = x3;
    y = y3;

    out[i] = x;
    out[i + 1] = y;
    out[i + 2] = z;
  }

  if (config.autoCenterAndGround) {
    const b = computeBoundsZUp(out);
    const dx = -0.5 * (b.min[0] + b.max[0]);
    const dy = -0.5 * (b.min[1] + b.max[1]);
    const dz = -b.min[2];
    for (let i = 0; i < out.length; i += 3) {
      out[i] += dx;
      out[i + 1] += dy;
      out[i + 2] += dz;
    }
  }

  return cleanupImportedMesh(
    {
      positions: out,
      indices: new Uint32Array(raw.indices),
    },
    {
      weldToleranceMm: config.weldToleranceMm ?? 0.005,
      keepLargestComponent: config.keepLargestComponent ?? true,
    }
  ).mesh;
}
