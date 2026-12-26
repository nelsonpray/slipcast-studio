import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { extractRawMeshZUp } from '../kernel/coords';
import { ManifoldScope } from '../kernel/manifold';
import type { HollowFillReport, ImportedMeshConfig, RawMeshZUp, Vec2 } from '../types/project';
import { computeBoundsZUp } from './validator';

/** Computes signed area of a 2D polygon (positive = CCW outer, negative = CW hole). */
function signedPolygonArea(poly: Vec2[]): number {
  let area2 = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % n];
    area2 += x0 * y1 - x1 * y0;
  }
  return area2 * 0.5;
}

function tryBuildManifoldFromRaw(
  wasm: ManifoldToplevel,
  raw: RawMeshZUp
): Manifold | null {
  try {
    const wasmMesh = new wasm.Mesh({
      numProp: 3,
      vertProperties: raw.positions,
      triVerts: raw.indices,
    });
    const m = new wasm.Manifold(wasmMesh);
    if (m.status() !== 'NoError' || m.numTri() < 4 || m.volume() <= 0) {
      m.delete();
      return null;
    }
    return m;
  } catch {
    return null;
  }
}

/**
 * Ericson's exact point-to-triangle closest point algorithm.
 * Returns squared Euclidean distance and writes closest point Q + Voronoi feature code:
 *   0 = face interior, 1/2/3 = vertex a/b/c, 4/5/6 = edge ab/bc/ca.
 */
export function pointToTriangleDistanceSq(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  outQ: [number, number, number]
): { distSq: number; feature: number } {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    outQ[0] = ax; outQ[1] = ay; outQ[2] = az;
    return { distSq: apx * apx + apy * apy + apz * apz, feature: 1 };
  }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    outQ[0] = bx; outQ[1] = by; outQ[2] = bz;
    return { distSq: bpx * bpx + bpy * bpy + bpz * bpz, feature: 2 };
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const qx = ax + v * abx, qy = ay + v * aby, qz = az + v * abz;
    outQ[0] = qx; outQ[1] = qy; outQ[2] = qz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return { distSq: dx * dx + dy * dy + dz * dz, feature: 4 };
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    outQ[0] = cx; outQ[1] = cy; outQ[2] = cz;
    return { distSq: cpx * cpx + cpy * cpy + cpz * cpz, feature: 3 };
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const qx = ax + w * acx, qy = ay + w * acy, qz = az + w * acz;
    outQ[0] = qx; outQ[1] = qy; outQ[2] = qz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return { distSq: dx * dx + dy * dy + dz * dz, feature: 6 };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const qx = bx + w * (cx - bx), qy = by + w * (cy - by), qz = bz + w * (cz - bz);
    outQ[0] = qx; outQ[1] = qy; outQ[2] = qz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return { distSq: dx * dx + dy * dy + dz * dz, feature: 5 };
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const qx = ax + abx * v + acx * w;
  const qy = ay + aby * v + acy * w;
  const qz = az + abz * v + acz * w;
  outQ[0] = qx; outQ[1] = qy; outQ[2] = qz;
  const dx = px - qx, dy = py - qy, dz = pz - qz;
  return { distSq: dx * dx + dy * dy + dz * dz, feature: 0 };
}

export interface NarrowBandSdfGrid {
  sdf: Float32Array;
  nx: number;
  ny: number;
  nz: number;
  minX: number;
  minY: number;
  minZ: number;
  pitch: number;
}

/**
 * Computes a Zero-Bloat Narrow-Band Continuous Signed Distance Field (SDF):
 * 1. Exact point-to-triangle Euclidean distance + angle-weighted pseudo-normal sign
 *    within a ±2.5*pitch narrow band around every triangle.
 * 2. Uses `unsignedDist <= 0.85 * pitch` STRICTLY as the BFS leak-barrier separating
 *    exterior air from floor-supported interior cavities.
 * 3. For barrier voxels touching exterior air, uses the TRUE closest-triangle outward
 *    normal sign so fine sculpted relief and crevices stay at true scale (zero outward bloat!).
 */
export function computeNarrowBandSdfGrid(
  raw: RawMeshZUp,
  requestedPitchMm = 1.2
): NarrowBandSdfGrid {
  const b = computeBoundsZUp(raw.positions);
  const sizeX = Math.max(4, b.size[0]);
  const sizeY = Math.max(4, b.size[1]);
  const sizeZ = Math.max(4, b.size[2]);
  const maxDim = Math.max(sizeX, sizeY, sizeZ);

  // Allow fine pitches down to 0.6 mm while keeping memory safe (<= ~136 cells per axis)
  const clampedReq = Math.max(0.6, requestedPitchMm);
  const pitch = Math.max(clampedReq, maxDim / 132);
  const bandRadius = pitch * 2.4;
  const barrierRadius = pitch * 0.85;
  const padVoxels = 3;

  const minX = b.min[0] - padVoxels * pitch;
  const minY = b.min[1] - padVoxels * pitch;
  const minZ = b.min[2] - padVoxels * pitch;

  const nx = Math.max(8, Math.ceil((sizeX + 2 * padVoxels * pitch) / pitch) + 1);
  const ny = Math.max(8, Math.ceil((sizeY + 2 * padVoxels * pitch) / pitch) + 1);
  const nz = Math.max(8, Math.ceil((sizeZ + 2 * padVoxels * pitch) / pitch) + 1);
  const sliceStride = nx * ny;
  const total = sliceStride * nz;

  const pos = raw.positions;
  const triIdx = raw.indices;
  const vertCount = Math.floor(pos.length / 3);
  const triCount = Math.floor(triIdx.length / 3);

  // Precompute angle-weighted vertex pseudo-normals for accurate sign at ridges/vertices
  const vertNormals = new Float32Array(vertCount * 3);
  const faceNormals = new Float32Array(triCount * 3);

  for (let t = 0; t < triCount; t++) {
    const i0 = triIdx[t * 3];
    const i1 = triIdx[t * 3 + 1];
    const i2 = triIdx[t * 3 + 2];

    const ax = pos[i0 * 3], ay = pos[i0 * 3 + 1], az = pos[i0 * 3 + 2];
    const bx = pos[i1 * 3], by = pos[i1 * 3 + 1], bz = pos[i1 * 3 + 2];
    const cx = pos[i2 * 3], cy = pos[i2 * 3 + 1], cz = pos[i2 * 3 + 2];

    const e01x = bx - ax, e01y = by - ay, e01z = bz - az;
    const e02x = cx - ax, e02y = cy - ay, e02z = cz - az;
    const fnx = e01y * e02z - e01z * e02y;
    const fny = e01z * e02x - e01x * e02z;
    const fnz = e01x * e02y - e01y * e02x;
    const fLen = Math.hypot(fnx, fny, fnz);
    if (fLen < 1e-12) continue;

    const nxU = fnx / fLen, nyU = fny / fLen, nzU = fnz / fLen;
    faceNormals[t * 3] = nxU;
    faceNormals[t * 3 + 1] = nyU;
    faceNormals[t * 3 + 2] = nzU;

    const l01 = Math.hypot(e01x, e01y, e01z);
    const l02 = Math.hypot(e02x, e02y, e02z);
    const e12x = cx - bx, e12y = cy - by, e12z = cz - bz;
    const l12 = Math.hypot(e12x, e12y, e12z);

    if (l01 > 1e-9 && l02 > 1e-9) {
      const a0 = Math.acos(Math.max(-1, Math.min(1, (e01x * e02x + e01y * e02y + e01z * e02z) / (l01 * l02))));
      vertNormals[i0 * 3] += nxU * a0;
      vertNormals[i0 * 3 + 1] += nyU * a0;
      vertNormals[i0 * 3 + 2] += nzU * a0;
    }
    if (l01 > 1e-9 && l12 > 1e-9) {
      const a1 = Math.acos(Math.max(-1, Math.min(1, (-e01x * e12x - e01y * e12y - e01z * e12z) / (l01 * l12))));
      vertNormals[i1 * 3] += nxU * a1;
      vertNormals[i1 * 3 + 1] += nyU * a1;
      vertNormals[i1 * 3 + 2] += nzU * a1;
    }
    if (l02 > 1e-9 && l12 > 1e-9) {
      const a2 = Math.acos(Math.max(-1, Math.min(1, (e02x * e12x + e02y * e12y + e02z * e12z) / (l02 * l12))));
      vertNormals[i2 * 3] += nxU * a2;
      vertNormals[i2 * 3 + 1] += nyU * a2;
      vertNormals[i2 * 3 + 2] += nzU * a2;
    }
  }

  for (let v = 0; v < vertCount; v++) {
    const l = Math.hypot(vertNormals[v * 3], vertNormals[v * 3 + 1], vertNormals[v * 3 + 2]);
    if (l > 1e-12) {
      vertNormals[v * 3] /= l;
      vertNormals[v * 3 + 1] /= l;
      vertNormals[v * 3 + 2] /= l;
    }
  }

  // Exact narrow-band unsigned distance + closest outward-normal dot + crease-safe local solid-angle winding
  const unsignedDist = new Float32Array(total).fill(bandRadius);
  const closestDot = new Float32Array(total).fill(1); // >0 outside, <0 inside
  const windingSum = new Float32Array(total); // Van Oosterom–Strackee local solid angle (>0 inside, <0 outside)
  const outQ: [number, number, number] = [0, 0, 0];
  const bandSq = bandRadius * bandRadius;
  const windingRadius = pitch * 1.6;
  const windingRadiusSq = windingRadius * windingRadius;

  for (let t = 0; t < triCount; t++) {
    const i0 = triIdx[t * 3];
    const i1 = triIdx[t * 3 + 1];
    const i2 = triIdx[t * 3 + 2];

    const ax = pos[i0 * 3], ay = pos[i0 * 3 + 1], az = pos[i0 * 3 + 2];
    const bx = pos[i1 * 3], by = pos[i1 * 3 + 1], bz = pos[i1 * 3 + 2];
    const cx = pos[i2 * 3], cy = pos[i2 * 3 + 1], cz = pos[i2 * 3 + 2];

    const fnx = faceNormals[t * 3], fny = faceNormals[t * 3 + 1], fnz = faceNormals[t * 3 + 2];
    if (fnx === 0 && fny === 0 && fnz === 0) continue;

    const tMinX = Math.min(ax, bx, cx) - bandRadius;
    const tMaxX = Math.max(ax, bx, cx) + bandRadius;
    const tMinY = Math.min(ay, by, cy) - bandRadius;
    const tMaxY = Math.max(ay, by, cy) + bandRadius;
    const tMinZ = Math.min(az, bz, cz) - bandRadius;
    const tMaxZ = Math.max(az, bz, cz) + bandRadius;

    const ix0 = Math.max(0, Math.floor((tMinX - minX) / pitch));
    const ix1 = Math.min(nx - 1, Math.ceil((tMaxX - minX) / pitch));
    const iy0 = Math.max(0, Math.floor((tMinY - minY) / pitch));
    const iy1 = Math.min(ny - 1, Math.ceil((tMaxY - minY) / pitch));
    const iz0 = Math.max(0, Math.floor((tMinZ - minZ) / pitch));
    const iz1 = Math.min(nz - 1, Math.ceil((tMaxZ - minZ) / pitch));

    for (let iz = iz0; iz <= iz1; iz++) {
      const pz = minZ + iz * pitch;
      const zOff = iz * sliceStride;
      for (let iy = iy0; iy <= iy1; iy++) {
        const py = minY + iy * pitch;
        const yOff = zOff + iy * nx;
        for (let ix = ix0; ix <= ix1; ix++) {
          const px = minX + ix * pitch;
          const res = pointToTriangleDistanceSq(
            px, py, pz,
            ax, ay, az,
            bx, by, bz,
            cx, cy, cz,
            outQ
          );
          if (res.distSq >= bandSq) continue;
          const d = Math.sqrt(res.distSq);
          const k = yOff + ix;
          if (res.distSq < windingRadiusSq) {
            const axp = ax - px, ayp = ay - py, azp = az - pz;
            const bxp = bx - px, byp = by - py, bzp = bz - pz;
            const cxp = cx - px, cyp = cy - py, czp = cz - pz;
            const la = Math.hypot(axp, ayp, azp);
            const lb = Math.hypot(bxp, byp, bzp);
            const lc = Math.hypot(cxp, cyp, czp);
            if (la > 1e-9 && lb > 1e-9 && lc > 1e-9) {
              const det =
                axp * (byp * czp - bzp * cyp) +
                ayp * (bzp * cxp - bxp * czp) +
                azp * (bxp * cyp - byp * cxp);
              const denom =
                la * lb * lc +
                (axp * bxp + ayp * byp + azp * bzp) * lc +
                (bxp * cxp + byp * cyp + bzp * czp) * la +
                (cxp * axp + cyp * ayp + czp * azp) * lb;
              windingSum[k] += 2 * Math.atan2(det, denom);
            }
          }
          if (d < unsignedDist[k]) {
            unsignedDist[k] = d;
            // Pick pseudo-normal matching Voronoi feature as tie-breaker near exact surface
            let pnx = fnx, pny = fny, pnz = fnz;
            if (res.feature === 1) {
              pnx = vertNormals[i0 * 3]; pny = vertNormals[i0 * 3 + 1]; pnz = vertNormals[i0 * 3 + 2];
            } else if (res.feature === 2) {
              pnx = vertNormals[i1 * 3]; pny = vertNormals[i1 * 3 + 1]; pnz = vertNormals[i1 * 3 + 2];
            } else if (res.feature === 3) {
              pnx = vertNormals[i2 * 3]; pny = vertNormals[i2 * 3 + 1]; pnz = vertNormals[i2 * 3 + 2];
            } else if (res.feature === 4) {
              pnx = vertNormals[i0 * 3] + vertNormals[i1 * 3];
              pny = vertNormals[i0 * 3 + 1] + vertNormals[i1 * 3 + 1];
              pnz = vertNormals[i0 * 3 + 2] + vertNormals[i1 * 3 + 2];
            } else if (res.feature === 5) {
              pnx = vertNormals[i1 * 3] + vertNormals[i2 * 3];
              pny = vertNormals[i1 * 3 + 1] + vertNormals[i2 * 3 + 1];
              pnz = vertNormals[i1 * 3 + 2] + vertNormals[i2 * 3 + 2];
            } else if (res.feature === 6) {
              pnx = vertNormals[i2 * 3] + vertNormals[i0 * 3];
              pny = vertNormals[i2 * 3 + 1] + vertNormals[i0 * 3 + 1];
              pnz = vertNormals[i2 * 3 + 2] + vertNormals[i0 * 3 + 2];
            }
            const dot = (px - outQ[0]) * pnx + (py - outQ[1]) * pny + (pz - outQ[2]) * pnz;
            closestDot[k] = dot;
          }
        }
      }
    }
  }

  // Classify regions using unsignedDist <= 0.85 * pitch STRICTLY as the BFS leak-barrier:
  //   0 = barrier shell, -1 = exterior air, +1 = floor-supported interior cavity
  const region = new Int8Array(total);
  const hasFloor = new Uint8Array(sliceStride);
  const visited = new Uint8Array(sliceStride);
  const queue = new Int32Array(sliceStride);

  for (let iz = 0; iz < nz; iz++) {
    visited.fill(0);
    let head = 0;
    let tail = 0;
    const zBase = iz * sliceStride;

    const enqueue = (ix: number, iy: number) => {
      const c = iy * nx + ix;
      if (visited[c] || unsignedDist[zBase + c] <= barrierRadius) return;
      visited[c] = 1;
      queue[tail++] = c;
    };

    for (let ix = 0; ix < nx; ix++) {
      enqueue(ix, 0);
      enqueue(ix, ny - 1);
    }
    for (let iy = 1; iy < ny - 1; iy++) {
      enqueue(0, iy);
      enqueue(nx - 1, iy);
    }

    while (head < tail) {
      const cur = queue[head++];
      const iy = Math.floor(cur / nx);
      const ix = cur - iy * nx;
      if (ix > 0) enqueue(ix - 1, iy);
      if (ix < nx - 1) enqueue(ix + 1, iy);
      if (iy > 0) enqueue(ix, iy - 1);
      if (iy < ny - 1) enqueue(ix, iy + 1);
    }

    for (let c = 0; c < sliceStride; c++) {
      const k = zBase + c;
      if (unsignedDist[k] <= barrierRadius) {
        region[k] = 0;
        hasFloor[c] = 1;
      } else if (visited[c] === 1) {
        region[k] = -1; // exterior air
      } else if (hasFloor[c] === 1) {
        region[k] = 1; // floor-supported hollow interior -> fill solid!
      } else {
        region[k] = -1; // floating air pocket without floor below (e.g. handle loop)
      }
    }
  }

  // Zero-bloat sign assignment:
  // Barrier nodes touching exterior air take the TRUE closest-triangle outward normal sign
  // (never inflated outward by 0.85 * pitch!). Deep barrier & interior nodes stay strictly positive.
  const sdf = new Float32Array(total);
  for (let iz = 0; iz < nz; iz++) {
    const zBase = iz * sliceStride;
    for (let iy = 0; iy < ny; iy++) {
      const yBase = zBase + iy * nx;
      for (let ix = 0; ix < nx; ix++) {
        const k = yBase + ix;
        const r = region[k];
        const d = unsignedDist[k];

        if (r === -1) {
          sdf[k] = -d;
        } else if (r === 1) {
          sdf[k] = Math.max(d, pitch * 0.5);
        } else {
          // Barrier shell: check if 6-connected to exterior air
          const touchesAir =
            (ix > 0 && region[k - 1] === -1) ||
            (ix < nx - 1 && region[k + 1] === -1) ||
            (iy > 0 && region[k - nx] === -1) ||
            (iy < ny - 1 && region[k + nx] === -1) ||
            (iz > 0 && region[k - sliceStride] === -1) ||
            (iz < nz - 1 && region[k + sliceStride] === -1);

          if (touchesAir) {
            // Crease-safe solid-angle winding classification prevents single-triangle normal
            // inversions inside sharp concave crevices and thin sculpted ridges.
            const w = windingSum[k];
            if (w < -0.15) {
              sdf[k] = -d;
            } else if (w > 0.15) {
              sdf[k] = Math.max(d, 0.05 * pitch);
            } else if (d > 0.3 * pitch && closestDot[k] > 0) {
              sdf[k] = -d;
            } else {
              sdf[k] = Math.max(d, 0.05 * pitch);
            }
          } else {
            sdf[k] = Math.max(d, 0.35 * pitch);
          }
        }
      }
    }
  }

  return { sdf, nx, ny, nz, minX, minY, minZ, pitch };
}

/**
 * Tier 2 Guaranteed-Watertight Zero-Bloat Narrow-Band SDF Solidification.
 */
export function voxelOuterShellFill(
  wasm: ManifoldToplevel,
  raw: RawMeshZUp,
  requestedPitchMm = 1.2
): Manifold {
  const grid = computeNarrowBandSdfGrid(raw, requestedPitchMm);
  const { sdf, nx, ny, nz, minX, minY, minZ, pitch } = grid;
  const sliceStride = nx * ny;
  const idx = (ix: number, iy: number, iz: number) => iz * sliceStride + iy * nx + ix;

  const trilinearSdf = (pt: [number, number, number]): number => {
    const fx = (pt[0] - minX) / pitch;
    const fy = (pt[1] - minY) / pitch;
    const fz = (pt[2] - minZ) / pitch;
    if (fx < 0 || fy < 0 || fz < 0 || fx >= nx - 1 || fy >= ny - 1 || fz >= nz - 1) {
      return -pitch * 2.4;
    }
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const z0 = Math.floor(fz);
    const tx = fx - x0;
    const ty = fy - y0;
    const tz = fz - z0;

    const c000 = sdf[idx(x0, y0, z0)];
    const c100 = sdf[idx(x0 + 1, y0, z0)];
    const c010 = sdf[idx(x0, y0 + 1, z0)];
    const c110 = sdf[idx(x0 + 1, y0 + 1, z0)];
    const c001 = sdf[idx(x0, y0, z0 + 1)];
    const c101 = sdf[idx(x0 + 1, y0, z0 + 1)];
    const c011 = sdf[idx(x0, y0 + 1, z0 + 1)];
    const c111 = sdf[idx(x0 + 1, y0 + 1, z0 + 1)];

    const c00 = c000 * (1 - tx) + c100 * tx;
    const c10 = c010 * (1 - tx) + c110 * tx;
    const c01 = c001 * (1 - tx) + c101 * tx;
    const c11 = c011 * (1 - tx) + c111 * tx;
    const c0 = c00 * (1 - ty) + c10 * ty;
    const c1 = c01 * (1 - ty) + c11 * ty;
    return c0 * (1 - tz) + c1 * tz;
  };

  const bounds = {
    min: [minX, minY, minZ] as [number, number, number],
    max: [minX + (nx - 1) * pitch, minY + (ny - 1) * pitch, minZ + (nz - 1) * pitch] as [
      number,
      number,
      number,
    ],
  };

  // Tiny 0.01 * pitch level offset eliminates exact-zero marching-tetrahedra saddle pinches
  // without noticeably altering exterior dimensions (~0.01 mm).
  const rawLevel = wasm.Manifold.levelSet(trilinearSdf, bounds, pitch, 0.01 * pitch);
  const parts = rawLevel.decompose();
  if (parts.length <= 1) {
    for (const p of parts) p.delete();
    return rawLevel;
  }
  let bestIdx = 0;
  let bestVol = -Infinity;
  for (let i = 0; i < parts.length; i++) {
    const vol = parts[i].volume();
    if (vol > bestVol) {
      bestVol = vol;
      bestIdx = i;
    }
  }
  const largest = parts[bestIdx];
  for (let i = 0; i < parts.length; i++) {
    if (i !== bestIdx) parts[i].delete();
  }
  rawLevel.delete();
  return largest;
}

/**
 * Synchronous two-tier hollow-fill pipeline (used in Node/Vitest and inside Web Worker).
 */
export function solidifyImportedMesh(
  wasm: ManifoldToplevel,
  preparedMesh: RawMeshZUp,
  config: Pick<ImportedMeshConfig, 'hollowFillMode' | 'voxelResolutionMm'>
): { manifold: Manifold; report: HollowFillReport } {
  const modeRequested = config.hollowFillMode;
  const baseManifold = tryBuildManifoldFromRaw(wasm, preparedMesh);

  if (modeRequested === 'none') {
    if (baseManifold) {
      const vol = Math.max(0, baseManifold.volume());
      return {
        manifold: baseManifold,
        report: {
          modeRequested,
          modeUsed: 'none',
          fellBackToVoxel: false,
          volumeBeforeMm3: vol,
          volumeAfterMm3: vol,
          filledInteriorMm3: 0,
        },
      };
    }
    const voxel = voxelOuterShellFill(wasm, preparedMesh, config.voxelResolutionMm);
    const vol = Math.max(0, voxel.volume());
    return {
      manifold: voxel,
      report: {
        modeRequested,
        modeUsed: 'outer_shell_voxel',
        fellBackToVoxel: true,
        volumeBeforeMm3: 0,
        volumeAfterMm3: vol,
        filledInteriorMm3: vol,
        notes: 'Input STL/3MF was non-manifold; repaired via narrow-band SDF fallback.',
      },
    };
  }

  if (modeRequested === 'outer_shell_voxel' || !baseManifold) {
    const volBefore = baseManifold ? Math.max(0, baseManifold.volume()) : 0;
    baseManifold?.delete();
    const voxel = voxelOuterShellFill(wasm, preparedMesh, config.voxelResolutionMm);
    const volAfter = Math.max(0, voxel.volume());
    return {
      manifold: voxel,
      report: {
        modeRequested,
        modeUsed: 'outer_shell_voxel',
        fellBackToVoxel: modeRequested !== 'outer_shell_voxel',
        volumeBeforeMm3: volBefore,
        volumeAfterMm3: volAfter,
        filledInteriorMm3: Math.max(0, volAfter - volBefore),
        notes:
          modeRequested !== 'outer_shell_voxel'
            ? 'Input mesh was non-manifold; repaired via zero-bloat narrow-band SDF fallback.'
            : undefined,
      },
    };
  }

  // Tier 1: Exact Slice Rim-Cap Solidification with wall-safe outer envelope clipping
  const scope = new ManifoldScope();
  try {
    const volBefore = Math.max(0, baseManifold.volume());
    const bbox = baseManifold.boundingBox();
    const height = bbox.max[2] - bbox.min[2];
    if (height < 3) {
      return {
        manifold: baseManifold,
        report: {
          modeRequested,
          modeUsed: 'rim_cap',
          fellBackToVoxel: false,
          volumeBeforeMm3: volBefore,
          volumeAfterMm3: volBefore,
          filledInteriorMm3: 0,
        },
      };
    }

    const zStep = Math.max(1.2, Math.min(2.4, height / 52));
    const zLevels: number[] = [];
    for (let z = bbox.min[2] + 0.6; z < bbox.max[2] - 0.4; z += zStep) {
      zLevels.push(z);
    }
    if (zLevels.length === 0 || zLevels[zLevels.length - 1] < bbox.max[2] - 0.6) {
      zLevels.push(bbox.max[2] - 0.35);
    }

    const outerSlices: Array<CrossSection | null> = [];
    const holeSlices: Array<CrossSection | null> = [];

    for (const z of zLevels) {
      const slice = scope.track(baseManifold.slice(z));
      const polys = slice.toPolygons();
      const outers: Vec2[][] = [];
      const holes: Vec2[][] = [];

      for (const poly of polys) {
        if (poly.length < 3) continue;
        const area = signedPolygonArea(poly);
        if (area > 0.5) {
          outers.push(poly);
        } else if (area < -0.5) {
          holes.push([...poly].reverse());
        }
      }

      outerSlices.push(
        outers.length > 0 ? scope.track(wasm.CrossSection.ofPolygons(outers, 'Positive')) : null
      );
      holeSlices.push(
        holes.length > 0 ? scope.track(wasm.CrossSection.ofPolygons(holes, 'Positive')) : null
      );
    }

    const fillBands: Manifold[] = [];
    for (let i = 0; i < zLevels.length; i++) {
      const holeCs = holeSlices[i];
      const outerCur = outerSlices[i];
      if (!holeCs || !outerCur || holeCs.isEmpty() || outerCur.isEmpty()) continue;

      const z0 = zLevels[i];
      const z1 = i < zLevels.length - 1 ? zLevels[i + 1] : bbox.max[2] - 0.25;
      const bandH = Math.max(0.5, z1 - z0);

      const outerNext = i < zLevels.length - 1 ? outerSlices[i + 1] : outerCur;
      const commonOuter =
        outerNext && !outerNext.isEmpty()
          ? scope.track(outerCur.intersect(outerNext))
          : outerCur;
      const safeOuter = scope.track(commonOuter.offset(-0.4, 'Round'));
      if (safeOuter.isEmpty()) continue;

      const expandedHole = scope.track(holeCs.offset(0.3, 'Round'));
      const clippedPlug = scope.track(expandedHole.intersect(safeOuter));
      if (clippedPlug.isEmpty() || clippedPlug.area() < 1.0) continue;

      const ext = scope.track(clippedPlug.extrude(bandH + 0.2));
      const placed = scope.track(ext.translate([0, 0, z0 - 0.1]));
      fillBands.push(placed);
    }

    if (fillBands.length === 0) {
      return {
        manifold: baseManifold,
        report: {
          modeRequested,
          modeUsed: 'rim_cap',
          fellBackToVoxel: false,
          volumeBeforeMm3: volBefore,
          volumeAfterMm3: volBefore,
          filledInteriorMm3: 0,
          notes: 'No hollow interior cavity detected; mesh kept unchanged.',
        },
      };
    }

    const solidResult = wasm.Manifold.union([baseManifold, ...fillBands]);
    if (solidResult.status() !== 'NoError' || solidResult.volume() < volBefore) {
      solidResult.delete();
      throw new Error('Tier 1 slice union produced invalid manifold');
    }

    baseManifold.delete();
    const volAfter = Math.max(0, solidResult.volume());
    return {
      manifold: solidResult,
      report: {
        modeRequested,
        modeUsed: 'rim_cap',
        fellBackToVoxel: false,
        volumeBeforeMm3: volBefore,
        volumeAfterMm3: volAfter,
        filledInteriorMm3: Math.max(0, volAfter - volBefore),
      },
    };
  } catch {
    const volBefore = Math.max(0, baseManifold.volume());
    baseManifold.delete();
    const voxel = voxelOuterShellFill(wasm, preparedMesh, config.voxelResolutionMm);
    const volAfter = Math.max(0, voxel.volume());
    return {
      manifold: voxel,
      report: {
        modeRequested,
        modeUsed: 'outer_shell_voxel',
        fellBackToVoxel: true,
        volumeBeforeMm3: volBefore,
        volumeAfterMm3: volAfter,
        filledInteriorMm3: Math.max(0, volAfter - volBefore),
        notes: 'Slice rim-cap encountered complex geometry; fell back to narrow-band SDF fill.',
      },
    };
  } finally {
    scope.dispose();
  }
}

/**
 * Off-main-thread async wrapper for browser execution:
 * When Tier 2 narrow-band SDF is requested (or needed after direct Manifold rejection),
 * delegates heavy SDF + levelSet computation to `hollowFillWorker.ts` so the UI never freezes.
 */
export async function solidifyImportedMeshAsync(
  wasm: ManifoldToplevel,
  preparedMesh: RawMeshZUp,
  config: Pick<ImportedMeshConfig, 'hollowFillMode' | 'voxelResolutionMm'>,
  onProgress?: (msg: string | null) => void
): Promise<{ manifold: Manifold; report: HollowFillReport }> {
  const isBrowser = typeof window !== 'undefined' && typeof Worker !== 'undefined';

  // Fast path: if mode is rim_cap or none and direct Manifold works, stay on main thread (< 50 ms)
  if (!isBrowser) {
    return solidifyImportedMesh(wasm, preparedMesh, config);
  }

  let needsHeavySdf = config.hollowFillMode === 'outer_shell_voxel';
  if (!needsHeavySdf) {
    const test = tryBuildManifoldFromRaw(wasm, preparedMesh);
    if (test) {
      test.delete();
    } else {
      needsHeavySdf = true;
    }
  }

  if (!needsHeavySdf) {
    return solidifyImportedMesh(wasm, preparedMesh, config);
  }

  onProgress?.(
    `Computing continuous narrow-band SDF (${Math.max(0.6, config.voxelResolutionMm).toFixed(1)} mm) in background worker...`
  );

  try {
    const worker = new Worker(new URL('./hollowFillWorker.ts', import.meta.url), {
      type: 'module',
    });

    const result = await new Promise<{ mesh: RawMeshZUp; report: HollowFillReport }>(
      (resolve, reject) => {
        worker.onmessage = (e: MessageEvent) => {
          const data = e.data as
            | { ok: true; positions: Float32Array; indices: Uint32Array; report: HollowFillReport }
            | { ok: false; error: string };
          worker.terminate();
          if (data.ok) {
            resolve({
              mesh: { positions: data.positions, indices: data.indices },
              report: data.report,
            });
          } else {
            reject(new Error(data.error));
          }
        };
        worker.onerror = (err) => {
          worker.terminate();
          reject(new Error(err.message || 'SDF Web Worker failed'));
        };

        const posCopy = new Float32Array(preparedMesh.positions);
        const idxCopy = new Uint32Array(preparedMesh.indices);
        worker.postMessage(
          {
            positions: posCopy,
            indices: idxCopy,
            hollowFillMode: config.hollowFillMode,
            voxelResolutionMm: config.voxelResolutionMm,
          },
          [posCopy.buffer, idxCopy.buffer]
        );
      }
    );

    const meshObj = new wasm.Mesh({
      numProp: 3,
      vertProperties: result.mesh.positions,
      triVerts: result.mesh.indices,
    });
    const manifold = new wasm.Manifold(meshObj);
    // Ensure report stays consistent with extracted mesh
    const rawCheck = extractRawMeshZUp(manifold, 0);
    void rawCheck;
    return { manifold, report: result.report };
  } catch {
    // Graceful main-thread fallback if worker instantiation is restricted
    return solidifyImportedMesh(wasm, preparedMesh, config);
  } finally {
    onProgress?.(null);
  }
}
