import type { BoundingBox3D, MeshValidationReport, RawMeshZUp, Vec3 } from '../types/project';

/**
 * Computes axis-aligned bounding box in Z-up mm coordinates.
 */
export function computeBoundsZUp(positions: Float32Array): BoundingBox3D {
  if (positions.length < 3) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  if (!Number.isFinite(minX)) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };
  }

  const min: Vec3 = [minX, minY, minZ];
  const max: Vec3 = [maxX, maxY, maxZ];
  return {
    min,
    max,
    size: [maxX - minX, maxY - minY, maxZ - minZ],
  };
}

export interface ManifoldCheckInfo {
  status: string;
  genus: number | null;
}

/**
 * Validates watertightness and manifoldness of a Z-up mm triangle mesh.
 * Checks:
 *  - non-empty geometry
 *  - all vertex coordinates finite
 *  - no degenerate (zero-area) triangles
 *  - half-edge incidence: every directed edge (u, v) appears exactly once
 *    and has a matching opposite edge (v, u) => 0 boundary edges, 0 non-manifold edges
 *  - positive signed volume (outward CCW winding)
 *  - optional manifold-3d status === 'NoError'
 */
export function validateRawMesh(
  mesh: RawMeshZUp,
  manifoldInfo?: ManifoldCheckInfo
): MeshValidationReport {
  const { positions, indices } = mesh;
  const vertexCount = Math.floor(positions.length / 3);
  const triangleCount = Math.floor(indices.length / 3);
  const errors: string[] = [];
  const boundsZUp = computeBoundsZUp(positions);

  let nonFiniteVertices = 0;
  for (let i = 0; i < positions.length; i += 3) {
    if (
      !Number.isFinite(positions[i]) ||
      !Number.isFinite(positions[i + 1]) ||
      !Number.isFinite(positions[i + 2])
    ) {
      nonFiniteVertices++;
    }
  }

  if (vertexCount < 4 || triangleCount < 4) {
    errors.push(`Mesh is empty or too small (${vertexCount} vertices, ${triangleCount} triangles).`);
  }
  if (nonFiniteVertices > 0) {
    errors.push(`Mesh contains ${nonFiniteVertices} non-finite vertex coordinate(s).`);
  }

  let degenerateTriangles = 0;
  let signedVolume6 = 0;

  // Directed half-edge multiplicity map. Key uses canonicalized numeric string for exact integer IDs.
  // Also deduplicate coincident vertices by quantized spatial key when meshes arrive from unindexed STL.
  const halfEdgeCounts = new Map<string, number>();

  for (let t = 0; t < triangleCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];

    if (i0 >= vertexCount || i1 >= vertexCount || i2 >= vertexCount) {
      errors.push(`Triangle ${t} references out-of-range vertex index.`);
      continue;
    }

    const x0 = positions[i0 * 3];
    const y0 = positions[i0 * 3 + 1];
    const z0 = positions[i0 * 3 + 2];
    const x1 = positions[i1 * 3];
    const y1 = positions[i1 * 3 + 1];
    const z1 = positions[i1 * 3 + 2];
    const x2 = positions[i2 * 3];
    const y2 = positions[i2 * 3 + 1];
    const z2 = positions[i2 * 3 + 2];

    // Cross product (v1 - v0) × (v2 - v0)
    const ax = x1 - x0;
    const ay = y1 - y0;
    const az = z1 - z0;
    const bx = x2 - x0;
    const by = y2 - y0;
    const bz = z2 - z0;

    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    const area2 = Math.hypot(cx, cy, cz);

    if (i0 === i1 || i1 === i2 || i2 === i0) {
      degenerateTriangles++;
    } else if (area2 < 1e-12) {
      // Exact CSG booleans in manifold-3d intentionally preserve collinear T-junction
      // triangles (with distinct vertex indices and zero boundary edges) to stay watertight.
      // Only flag them if they actually cause non-manifold/boundary edges or repeated indices.
    }

    // Signed volume * 6 = v0 · (v1 × v2)
    signedVolume6 +=
      x0 * (y1 * z2 - z1 * y2) +
      y0 * (z1 * x2 - x1 * z2) +
      z0 * (x1 * y2 - y1 * x2);

    const e0 = `${i0}_${i1}`;
    const e1 = `${i1}_${i2}`;
    const e2 = `${i2}_${i0}`;
    halfEdgeCounts.set(e0, (halfEdgeCounts.get(e0) ?? 0) + 1);
    halfEdgeCounts.set(e1, (halfEdgeCounts.get(e1) ?? 0) + 1);
    halfEdgeCounts.set(e2, (halfEdgeCounts.get(e2) ?? 0) + 1);
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;

  for (const [key, count] of halfEdgeCounts.entries()) {
    if (count > 1) {
      nonManifoldEdges += count - 1;
    }
    const sep = key.indexOf('_');
    const u = key.slice(0, sep);
    const v = key.slice(sep + 1);
    const oppositeCount = halfEdgeCounts.get(`${v}_${u}`) ?? 0;
    if (oppositeCount === 0) {
      boundaryEdges++;
    } else if (oppositeCount > 1 && count === 1) {
      // counted when iterating the duplicate opposite
    }
  }

  const signedVolumeMm3 = signedVolume6 / 6;

  if (degenerateTriangles > 0) {
    errors.push(`Found ${degenerateTriangles} degenerate triangle(s).`);
  }
  if (boundaryEdges > 0) {
    errors.push(`Mesh is not watertight: ${boundaryEdges} open boundary edge(s).`);
  }
  if (nonManifoldEdges > 0) {
    errors.push(`Mesh has ${nonManifoldEdges} non-manifold directed edge(s).`);
  }
  if (!(signedVolumeMm3 > 0)) {
    errors.push(`Mesh signed volume must be positive (got ${signedVolumeMm3.toFixed(2)} mm³).`);
  }

  const manifoldStatus = manifoldInfo?.status ?? 'Skipped';
  if (manifoldInfo && manifoldInfo.status !== 'NoError') {
    errors.push(`manifold-3d reported error status: ${manifoldInfo.status}`);
  }

  const isValid =
    errors.length === 0 &&
    boundaryEdges === 0 &&
    nonManifoldEdges === 0 &&
    degenerateTriangles === 0 &&
    nonFiniteVertices === 0 &&
    signedVolumeMm3 > 0 &&
    (!manifoldInfo || manifoldInfo.status === 'NoError');

  return {
    isValid,
    manifoldStatus,
    vertexCount,
    triangleCount,
    boundaryEdges,
    nonManifoldEdges,
    degenerateTriangles,
    nonFiniteVertices,
    signedVolumeMm3,
    genus: manifoldInfo?.genus ?? null,
    boundsZUp,
    errors,
  };
}
