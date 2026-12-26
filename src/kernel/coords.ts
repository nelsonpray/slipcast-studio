import * as THREE from 'three';
import type { Manifold } from 'manifold-3d';
import type { RawMeshZUp, Vec3 } from '../types/project';

/** Strict unit contract: 1 scene/kernel unit = 1 millimeter. */
export const MM_PER_UNIT = 1;

/**
 * Right-handed rotation (-90° around +X, det = +1):
 * Converts kernel / export Z-up coordinates to Three.js Y-up viewport coordinates.
 * Preserves outward CCW triangle winding without flipping normals.
 */
export function zUpToYUp(v: Vec3): Vec3 {
  return [v[0], v[2], -v[1]];
}

/**
 * Inverse right-handed rotation (+90° around +X, det = +1):
 * Converts Three.js Y-up viewport coordinates back to kernel / export Z-up coordinates.
 */
export function yUpToZUp(v: Vec3): Vec3 {
  return [v[0], -v[2], v[1]];
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-12) return [0, 0, 1];
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * Computes the unit radial pull direction (in Z-up mm space) for a mould wall wedge
 * spanning [startAngleRad, endAngleRad] around the +Z axis.
 */
export function computeRadialPullDirZUp(startAngleRad: number, endAngleRad: number): Vec3 {
  const mid = 0.5 * (startAngleRad + endAngleRad);
  return normalizeVec3([Math.cos(mid), Math.sin(mid), 0]);
}

/** Downward pull vector for the removable mould base piece in Z-up space. */
export const BASE_PULL_DIR_Z_UP: Vec3 = [0, 0, -1];
/** Downward pull vector for the removable mould base piece in Y-up space. */
export const BASE_PULL_DIR_Y_UP: Vec3 = zUpToYUp(BASE_PULL_DIR_Z_UP);

/** Upward pull vector for a 1-part open drop mould in Z-up space. */
export const DROP_PULL_DIR_Z_UP: Vec3 = [0, 0, 1];
/** Upward pull vector for a 1-part open drop mould in Y-up space. */
export const DROP_PULL_DIR_Y_UP: Vec3 = zUpToYUp(DROP_PULL_DIR_Z_UP);

/**
 * Welds exact bit-identical float32 vertices (normalizing -0.0 to +0.0) and strips
 * strictly zero-area collapsed triangles (v0 === v1 || v1 === v2 || v2 === v0) that
 * exact CSG booleans can emit along coincident double-precision seams.
 */
export function cleanRawMeshZUp(raw: RawMeshZUp): RawMeshZUp {
  const srcPos = raw.positions;
  const srcIdx = raw.indices;
  const f32Buf = new ArrayBuffer(4);
  const f32View = new DataView(f32Buf);
  const f32Bits = (v: number): number => {
    f32View.setFloat32(0, v === 0 ? 0 : v, true);
    return f32View.getUint32(0, true);
  };

  const vertMap = new Map<string, number>();
  const outPos: number[] = [];
  const remap = new Uint32Array(Math.floor(srcPos.length / 3));

  for (let v = 0; v < remap.length; v++) {
    const x = srcPos[v * 3];
    const y = srcPos[v * 3 + 1];
    const z = srcPos[v * 3 + 2];
    const key = `${f32Bits(x)}_${f32Bits(y)}_${f32Bits(z)}`;
    let mapped = vertMap.get(key);
    if (mapped === undefined) {
      mapped = outPos.length / 3;
      outPos.push(x, y, z);
      vertMap.set(key, mapped);
    }
    remap[v] = mapped;
  }

  const outIdx: number[] = [];
  const triCount = Math.floor(srcIdx.length / 3);
  let droppedZeroArea = 0;
  for (let t = 0; t < triCount; t++) {
    const a = remap[srcIdx[t * 3]];
    const b = remap[srcIdx[t * 3 + 1]];
    const c = remap[srcIdx[t * 3 + 2]];
    if (a === b || b === c || c === a) {
      droppedZeroArea++;
      continue;
    }
    outIdx.push(a, b, c);
  }

  // If no zero-area collapsed triangles existed, keep the original topologically
  // exact manifold indexing (prevents false non-manifold pinches on levelSet meshes).
  if (droppedZeroArea === 0 && outPos.length === srcPos.length) {
    return raw;
  }

  // Guard: if welding distinct non-degenerate vertices would create a non-manifold edge,
  // keep the exact manifold-3d topology intact.
  if (droppedZeroArea === 0) {
    return raw;
  }

  // Guard: verify float32 bit-welding + sliver stripping did not introduce any
  // non-manifold or open boundary edges. If it did, preserve manifold-3d's exact topology.
  const halfEdges = new Map<string, number>();
  const outTriCount = Math.floor(outIdx.length / 3);
  for (let t = 0; t < outTriCount; t++) {
    const a = outIdx[t * 3];
    const b = outIdx[t * 3 + 1];
    const c = outIdx[t * 3 + 2];
    const e0 = `${a}_${b}`;
    const e1 = `${b}_${c}`;
    const e2 = `${c}_${a}`;
    const c0 = (halfEdges.get(e0) ?? 0) + 1;
    const c1 = (halfEdges.get(e1) ?? 0) + 1;
    const c2 = (halfEdges.get(e2) ?? 0) + 1;
    if (c0 > 1 || c1 > 1 || c2 > 1) return raw;
    halfEdges.set(e0, c0);
    halfEdges.set(e1, c1);
    halfEdges.set(e2, c2);
  }
  for (const key of halfEdges.keys()) {
    const sep = key.indexOf('_');
    const u = key.slice(0, sep);
    const v = key.slice(sep + 1);
    if (!halfEdges.has(`${v}_${u}`)) return raw;
  }

  return {
    positions: new Float32Array(outPos),
    indices: new Uint32Array(outIdx),
  };
}

/**
 * Extracts a pure indexed Z-up millimeter triangle mesh from a Manifold instance.
 * Runs a tiny-tolerance simplify pass (default 0.005 mm = 5 µm) plus float32 weld/strip
 * so exported STL/3MF meshes have zero duplicate-position vertices or collapsed triangles.
 * Copies typed arrays out of WASM memory so the Manifold can be safely deleted afterwards.
 */
export function extractRawMeshZUp(
  manifold: Manifold,
  simplifyToleranceMm = 0.005
): RawMeshZUp {
  const simplified = simplifyToleranceMm > 0 ? manifold.simplify(simplifyToleranceMm) : null;
  try {
    const target = simplified ?? manifold;
    const mesh = target.getMesh();
    const numProp = mesh.numProp;
    const numVert = Math.floor(mesh.vertProperties.length / numProp);
    const positions = new Float32Array(numVert * 3);

    for (let i = 0; i < numVert; i++) {
      positions[i * 3] = mesh.vertProperties[i * numProp];
      positions[i * 3 + 1] = mesh.vertProperties[i * numProp + 1];
      positions[i * 3 + 2] = mesh.vertProperties[i * numProp + 2];
    }

    return cleanRawMeshZUp({
      positions,
      indices: new Uint32Array(mesh.triVerts),
    });
  } finally {
    if (simplified) simplified.delete();
  }
}

/**
 * Surface classifier callback evaluated per triangle in Z-up coordinates.
 * Returns 1.0 for active cavity/parting surfaces (colored by draft shader),
 * or 0.0 for non-contact outer plaster exterior faces (rendered neutral plaster).
 */
export type SurfaceMaskClassifierZUp = (
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number
) => number;

/**
 * Converts a Z-up RawMeshZUp into a Three.js BufferGeometry in Y-up coordinates
 * with crisp per-face normals and an `aSurfaceMask` attribute for the 3-band draft shader.
 */
export function rawMeshZUpToBufferGeometry(
  raw: RawMeshZUp,
  classifier?: SurfaceMaskClassifierZUp
): THREE.BufferGeometry {
  const triCount = Math.floor(raw.indices.length / 3);
  const outPositions = new Float32Array(triCount * 9);
  const outNormals = new Float32Array(triCount * 9);
  const outMask = new Float32Array(triCount * 3);

  const pos = raw.positions;
  const idx = raw.indices;

  for (let t = 0; t < triCount; t++) {
    const i0 = idx[t * 3] * 3;
    const i1 = idx[t * 3 + 1] * 3;
    const i2 = idx[t * 3 + 2] * 3;

    // Z-up coordinates
    const x0 = pos[i0];
    const y0 = pos[i0 + 1];
    const z0 = pos[i0 + 2];
    const x1 = pos[i1];
    const y1 = pos[i1 + 1];
    const z1 = pos[i1 + 2];
    const x2 = pos[i2];
    const y2 = pos[i2 + 1];
    const z2 = pos[i2 + 2];

    // Face normal in Z-up
    const ax = x1 - x0;
    const ay = y1 - y0;
    const az = z1 - z0;
    const bx = x2 - x0;
    const by = y2 - y0;
    const bz = z2 - z0;
    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      nx /= len;
      ny /= len;
      nz /= len;
    }

    const maskVal = classifier
      ? classifier((x0 + x1 + x2) / 3, (y0 + y1 + y2) / 3, (z0 + z1 + z2) / 3, nx, ny, nz)
      : 1.0;

    // Convert vertices and normal to Y-up: (x, y, z) -> (x, z, -y)
    const vBase = t * 9;
    outPositions[vBase] = x0;
    outPositions[vBase + 1] = z0;
    outPositions[vBase + 2] = -y0;
    outPositions[vBase + 3] = x1;
    outPositions[vBase + 4] = z1;
    outPositions[vBase + 5] = -y1;
    outPositions[vBase + 6] = x2;
    outPositions[vBase + 7] = z2;
    outPositions[vBase + 8] = -y2;

    const nYUpX = nx;
    const nYUpY = nz;
    const nYUpZ = -ny;
    outNormals[vBase] = nYUpX;
    outNormals[vBase + 1] = nYUpY;
    outNormals[vBase + 2] = nYUpZ;
    outNormals[vBase + 3] = nYUpX;
    outNormals[vBase + 4] = nYUpY;
    outNormals[vBase + 5] = nYUpZ;
    outNormals[vBase + 6] = nYUpX;
    outNormals[vBase + 7] = nYUpY;
    outNormals[vBase + 8] = nYUpZ;

    const mBase = t * 3;
    outMask[mBase] = maskVal;
    outMask[mBase + 1] = maskVal;
    outMask[mBase + 2] = maskVal;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(outPositions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  geometry.setAttribute('aSurfaceMask', new THREE.BufferAttribute(outMask, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

/**
 * Helper to create a Three.js BufferGeometry directly using precomputed per-triangle mask array.
 */
export function rawMeshZUpToBufferGeometryWithMask(
  raw: RawMeshZUp,
  triMask?: Float32Array
): THREE.BufferGeometry {
  const triCount = Math.floor(raw.indices.length / 3);
  const outPositions = new Float32Array(triCount * 9);
  const outNormals = new Float32Array(triCount * 9);
  const outMask = new Float32Array(triCount * 3);

  const pos = raw.positions;
  const idx = raw.indices;

  for (let t = 0; t < triCount; t++) {
    const i0 = idx[t * 3] * 3;
    const i1 = idx[t * 3 + 1] * 3;
    const i2 = idx[t * 3 + 2] * 3;

    const x0 = pos[i0];
    const y0 = pos[i0 + 1];
    const z0 = pos[i0 + 2];
    const x1 = pos[i1];
    const y1 = pos[i1 + 1];
    const z1 = pos[i1 + 2];
    const x2 = pos[i2];
    const y2 = pos[i2 + 1];
    const z2 = pos[i2 + 2];

    const ax = x1 - x0;
    const ay = y1 - y0;
    const az = z1 - z0;
    const bx = x2 - x0;
    const by = y2 - y0;
    const bz = z2 - z0;
    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      nx /= len;
      ny /= len;
      nz /= len;
    }

    const maskVal = triMask && t < triMask.length ? triMask[t] : 1.0;

    const vBase = t * 9;
    outPositions[vBase] = x0;
    outPositions[vBase + 1] = z0;
    outPositions[vBase + 2] = -y0;
    outPositions[vBase + 3] = x1;
    outPositions[vBase + 4] = z1;
    outPositions[vBase + 5] = -y1;
    outPositions[vBase + 6] = x2;
    outPositions[vBase + 7] = z2;
    outPositions[vBase + 8] = -y2;

    outNormals[vBase] = nx;
    outNormals[vBase + 1] = nz;
    outNormals[vBase + 2] = -ny;
    outNormals[vBase + 3] = nx;
    outNormals[vBase + 4] = nz;
    outNormals[vBase + 5] = -ny;
    outNormals[vBase + 6] = nx;
    outNormals[vBase + 7] = nz;
    outNormals[vBase + 8] = -ny;

    const mBase = t * 3;
    outMask[mBase] = maskVal;
    outMask[mBase + 1] = maskVal;
    outMask[mBase + 2] = maskVal;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(outPositions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  geometry.setAttribute('aSurfaceMask', new THREE.BufferAttribute(outMask, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}
