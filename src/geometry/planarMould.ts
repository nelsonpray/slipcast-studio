import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { extractRawMeshZUp, normalizeVec3, zUpToYUp } from '../kernel/coords';
import { ManifoldScope } from '../kernel/manifold';
import type {
  GeneratedMouldPiece,
  MouldConfig,
  MouldSummary,
  PlanarKeyPlacement,
  RawMeshZUp,
  Vec3,
} from '../types/project';
import { validateRawMesh } from './validator';

export interface PlanarMouldBuildOutput {
  summary: MouldSummary;
  /** Vessel + tapered slip-well collar oriented in the canonical parting frame (parting plane at y = offset). */
  vesselAndSpareCanonical: Manifold;
}

/**
 * Classifies triangles of a rectangular planar mould half: 0.0 on outer rectangular plaster faces,
 * 1.0 on vessel cavity, spare collar, and parting/seam faces for the 3-band draft shader.
 */
function buildPlanarSurfaceMask(
  rawCanonical: RawMeshZUp,
  blockMin: Vec3,
  blockMax: Vec3
): Float32Array {
  const triCount = Math.floor(rawCanonical.indices.length / 3);
  const mask = new Float32Array(triCount);
  const pos = rawCanonical.positions;
  const idx = rawCanonical.indices;
  const eps = 1.0;

  for (let t = 0; t < triCount; t++) {
    const i0 = idx[t * 3] * 3;
    const i1 = idx[t * 3 + 1] * 3;
    const i2 = idx[t * 3 + 2] * 3;
    const cx = (pos[i0] + pos[i1] + pos[i2]) / 3;
    const cy = (pos[i0 + 1] + pos[i1 + 1] + pos[i2 + 1]) / 3;
    const cz = (pos[i0 + 2] + pos[i1 + 2] + pos[i2 + 2]) / 3;

    const isOuterWall =
      cx <= blockMin[0] + eps ||
      cx >= blockMax[0] - eps ||
      cy <= blockMin[1] + eps ||
      cy >= blockMax[1] - eps ||
      cz <= blockMin[2] + eps ||
      cz >= blockMax[2] - eps;

    mask[t] = isOuterWall ? 0.0 : 1.0;
  }
  return mask;
}

export interface TopRimAnchor {
  cx: number;
  cy: number;
  rimRadiusMm: number;
  fullRimZ: number;
  maxZ: number;
}

/**
 * Computes the area-weighted centroid and effective radius of the full upper vessel rim
 * by scanning multiple slices across the top band and selecting the highest slice that
 * captures the full rim contour (>= 75% of max upper-band outer area).
 * Avoids horizontal drift on uneven sculpted rims (e.g. teeth, waves, spouts).
 */
export function computeTopRimAnchor(
  scope: ManifoldScope,
  vessel: Manifold
): TopRimAnchor {
  const bbox = vessel.boundingBox();
  const height = Math.max(1, bbox.max[2] - bbox.min[2]);
  const zTop = Math.max(bbox.min[2] + 0.5, bbox.max[2] - Math.min(0.8, height * 0.02));
  const zLow = Math.max(bbox.min[2] + 0.5, bbox.max[2] - Math.min(14, height * 0.22));
  const sampleCount = 12;

  interface SliceInfo {
    z: number;
    totalArea: number;
    cx: number;
    cy: number;
    effR: number;
  }

  const slices: SliceInfo[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const t = i / (sampleCount - 1);
    const z = zTop + (zLow - zTop) * t;
    const cs = scope.track(vessel.slice(z));
    if (cs.isEmpty()) continue;

    const polys = cs.toPolygons();
    let totalArea = 0;
    let sumCxArea = 0;
    let sumCyArea = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const poly of polys) {
      if (poly.length < 3) continue;
      let area2 = 0;
      let cx6 = 0;
      let cy6 = 0;
      for (let k = 0; k < poly.length; k++) {
        const [x0, y0] = poly[k];
        const [x1, y1] = poly[(k + 1) % poly.length];
        const cross = x0 * y1 - x1 * y0;
        area2 += cross;
        cx6 += (x0 + x1) * cross;
        cy6 += (y0 + y1) * cross;
      }
      const area = area2 * 0.5;
      if (area <= 0.5) continue; // ignore inner holes

      const pCx = cx6 / (3 * area2);
      const pCy = cy6 / (3 * area2);
      totalArea += area;
      sumCxArea += pCx * area;
      sumCyArea += pCy * area;

      for (const [x, y] of poly) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }

    if (totalArea <= 1) continue;
    const cx = sumCxArea / totalArea;
    const cy = sumCyArea / totalArea;
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const effR = Math.min(
      0.5 * Math.max(spanX, spanY),
      Math.sqrt(totalArea / Math.PI) * 1.04
    );
    slices.push({ z, totalArea, cx, cy, effR });
  }

  if (slices.length === 0) {
    return {
      cx: 0.5 * (bbox.min[0] + bbox.max[0]),
      cy: 0.5 * (bbox.min[1] + bbox.max[1]),
      rimRadiusMm: Math.max(6, 0.5 * Math.max(bbox.max[0] - bbox.min[0], bbox.max[1] - bbox.min[1]) * 0.9),
      fullRimZ: bbox.max[2],
      maxZ: bbox.max[2],
    };
  }

  let maxArea = 0;
  let largestSlice = slices[0];
  for (const s of slices) {
    if (s.totalArea > maxArea) {
      maxArea = s.totalArea;
      largestSlice = s;
    }
  }

  // Slices are ordered high-to-low Z; pick the highest slice capturing the full rim.
  const threshold = 0.75 * maxArea;
  const chosen = slices.find((s) => s.totalArea >= threshold) ?? largestSlice;

  return {
    cx: chosen.cx,
    cy: chosen.cy,
    rimRadiusMm: Math.max(6, chosen.effR),
    fullRimZ: chosen.z,
    maxZ: bbox.max[2],
  };
}

/**
 * Builds an optional tapered slip-well (spare) collar atop a vessel manifold in canonical frame.
 * Adapts to any vessel shape by anchoring to the full upper-rim area-weighted centroid.
 */
export function attachSlipWellCollar(
  wasm: ManifoldToplevel,
  scope: ManifoldScope,
  vessel: Manifold,
  spareHeightMm: number,
  spareTaperDeg: number,
  extensionTopMm = 2.0
): { combined: Manifold; spareTopR: number } {
  const bbox = vessel.boundingBox();
  if (spareHeightMm <= 0.5) {
    return { combined: vessel, spareTopR: 0 };
  }

  const anchor = computeTopRimAnchor(scope, vessel);
  const baseR = Math.max(6, anchor.rimRadiusMm * 0.92);
  const seatZ = Math.max(bbox.min[2] + 0.5, Math.min(bbox.max[2] - 2.0, anchor.fullRimZ - 1.5));
  const collarHeight = bbox.max[2] + spareHeightMm + extensionTopMm - seatZ;
  const taperRad = (Math.max(0, Math.min(35, spareTaperDeg)) * Math.PI) / 180;
  const topR = baseR + (spareHeightMm + extensionTopMm) * Math.tan(taperRad);

  const collar = scope.track(
    wasm.Manifold.cylinder(collarHeight, baseR, topR, 48, false)
  );
  const placed = scope.track(collar.translate([anchor.cx, anchor.cy, seatZ]));
  return {
    combined: scope.track(vessel.add(placed)),
    spareTopR: topR,
  };
}

/**
 * Generates a 2-part planar split mould around any vessel Manifold (lathe, fluted, or imported STL/3MF)
 * with interactive parting-plane angle & offset, tapered slip-well collar, and 4 border registration keys.
 *
 * Returns `vesselAndSpareCanonical` kept alive inside caller's `ManifoldScope` so `planarCase.ts`
 * can fuse Positive Half A and Half B directly onto their flat parting plates.
 */
export function buildPlanarMould(
  wasm: ManifoldToplevel,
  outerScope: ManifoldScope,
  vesselWorld: Manifold,
  config: MouldConfig
): PlanarMouldBuildOutput {
  const scope = new ManifoldScope();
  try {
    const angleDeg = config.partingPlaneAngleDeg ?? 0;
    const offsetMm = config.partingPlaneOffsetMm ?? 0;
    const wallThick = Math.max(14, config.wallThicknessMm);
    const baseHeightMm = Math.max(14, config.baseThicknessMm);
    const spareH = Math.max(0, config.spareHeightMm);
    const spareTaperDeg = Math.max(0, Math.min(35, config.spareTaperDeg));
    const keyClearance = Math.max(0.05, config.keyClearanceMm);

    // Rotate vessel into canonical parting frame where parting plane is y = offsetMm
    // Half A is y >= offsetMm (pull +Y), Half B is y <= offsetMm (pull -Y)
    const vesselCan = scope.track(vesselWorld.rotate([0, 0, -angleDeg]));
    const vBox = vesselCan.boundingBox();
    // Lift vessel onto plaster base z = baseHeightMm
    const vesselLifted = scope.track(
      vesselCan.translate([0, 0, baseHeightMm - vBox.min[2]])
    );

    const { combined: vesselAndSpare } = attachSlipWellCollar(
      wasm,
      scope,
      vesselLifted,
      spareH,
      spareTaperDeg,
      2.0
    );
    // Track in outerScope so planarCase can fuse halves directly
    const vesselAndSpareKeep = outerScope.track(vesselAndSpare.translate([0, 0, 0]));

    const cBox = vesselAndSpare.boundingBox();
    const totalHeightMm = cBox.max[2] - 2.0; // trim +2mm spare subtraction overshoot

    // Clamp offset inside vessel Y extent so neither half is empty
    const clampedOffset = Math.max(
      vBox.min[1] + 6,
      Math.min(vBox.max[1] - 6, offsetMm)
    );

    const blockMin: Vec3 = [
      cBox.min[0] - wallThick,
      Math.min(cBox.min[1], clampedOffset) - wallThick,
      0,
    ];
    const blockMax: Vec3 = [
      cBox.max[0] + wallThick,
      Math.max(cBox.max[1], clampedOffset) + wallThick,
      totalHeightMm,
    ];
    const blockSize: Vec3 = [
      blockMax[0] - blockMin[0],
      blockMax[1] - blockMin[1],
      blockMax[2] - blockMin[2],
    ];

    const outerBlock = scope.track(
      scope
        .track(wasm.Manifold.cube(blockSize, false))
        .translate([blockMin[0], blockMin[1], blockMin[2]])
    );

    const hollowBlock = scope.track(outerBlock.subtract(vesselAndSpare));

    // Split along y = clampedOffset into Half A (y >= d) and Half B (y <= d)
    const pad = 10;
    const halfABox = scope.track(
      scope
        .track(
          wasm.Manifold.cube(
            [
              blockSize[0] + pad * 2,
              blockMax[1] - clampedOffset + pad,
              blockSize[2] + pad * 2,
            ],
            false
          )
        )
        .translate([blockMin[0] - pad, clampedOffset, -pad])
    );
    const halfBBox = scope.track(
      scope
        .track(
          wasm.Manifold.cube(
            [
              blockSize[0] + pad * 2,
              clampedOffset - blockMin[1] + pad,
              blockSize[2] + pad * 2,
            ],
            false
          )
        )
        .translate([blockMin[0] - pad, blockMin[1] - pad, -pad])
    );

    let halfACan = scope.track(hollowBlock.intersect(halfABox));
    let halfBCan = scope.track(hollowBlock.intersect(halfBBox));

    // Compute 4 planar registration keys in the solid left/right border lands
    const leftLand = cBox.min[0] - blockMin[0];
    const rightLand = blockMax[0] - cBox.max[0];
    const minLand = Math.min(leftLand, rightLand);
    const maxSafeKeyR = (minLand - 5.0) / 2 - keyClearance;
    const keyR = Math.min(config.keyRadiusMm, Math.max(0, maxSafeKeyR));

    const planarKeyLayout: PlanarKeyPlacement[] = [];
    if (config.keysPerSeam > 0 && keyR >= 2.2) {
      const xLeft = blockMin[0] + leftLand * 0.5;
      const xRight = cBox.max[0] + rightLand * 0.5;
      const zMin = Math.max(baseHeightMm * 0.5, keyR + 8);
      const zMax = totalHeightMm - keyR - 8;
      const zList = zMax > zMin + 12 ? [zMin, zMax] : [0.5 * (zMin + zMax)];

      for (const x of [xLeft, xRight]) {
        for (const z of zList) {
          planarKeyLayout.push({
            x,
            z,
            keyRadiusMm: keyR,
            socketRadiusMm: keyR + keyClearance,
          });
        }
      }

      // Half A gets male keys protruding -Y; Half B gets female clearance sockets recessed -Y
      for (const key of planarKeyLayout) {
        const keySphere = scope.track(
          scope
            .track(wasm.Manifold.sphere(key.keyRadiusMm, 18))
            .translate([key.x, clampedOffset, key.z])
        );
        const socketSphere = scope.track(
          scope
            .track(wasm.Manifold.sphere(key.socketRadiusMm, 18))
            .translate([key.x, clampedOffset, key.z])
        );
        halfACan = scope.track(halfACan.add(keySphere));
        halfBCan = scope.track(halfBCan.subtract(socketSphere));
      }
    }

    // Rotate pull vectors back to world Z-up frame
    const rad = (angleDeg * Math.PI) / 180;
    const pullAZ = normalizeVec3([-Math.sin(rad), Math.cos(rad), 0]);
    const pullBZ = normalizeVec3([Math.sin(rad), -Math.cos(rad), 0]);

    const rawACan = extractRawMeshZUp(halfACan);
    const rawBCan = extractRawMeshZUp(halfBCan);
    const maskA = buildPlanarSurfaceMask(rawACan, blockMin, blockMax);
    const maskB = buildPlanarSurfaceMask(rawBCan, blockMin, blockMax);

    const halfAWorld = scope.track(halfACan.rotate([0, 0, angleDeg]));
    const halfBWorld = scope.track(halfBCan.rotate([0, 0, angleDeg]));

    const rawAWorld = extractRawMeshZUp(halfAWorld);
    const rawBWorld = extractRawMeshZUp(halfBWorld);

    const valA = validateRawMesh(rawAWorld, {
      status: halfAWorld.status(),
      genus: halfAWorld.genus(),
    });
    const valB = validateRawMesh(rawBWorld, {
      status: halfBWorld.status(),
      genus: halfBWorld.genus(),
    });

    const pieces: GeneratedMouldPiece[] = [
      {
        id: 'mould-planar-a',
        name: 'Planar Half A',
        filename: 'mould_planar_half_a.stl',
        role: 'planar-a',
        index: 1,
        pullDirectionZUp: pullAZ,
        pullDirectionYUp: zUpToYUp(pullAZ),
        volumeMm3: Math.max(0, halfAWorld.volume()),
        boundsZUp: valA.boundsZUp,
        rawMeshZUp: rawAWorld,
        surfaceMask: maskA.length === valA.triangleCount ? maskA : undefined,
        validation: valA,
      },
      {
        id: 'mould-planar-b',
        name: 'Planar Half B',
        filename: 'mould_planar_half_b.stl',
        role: 'planar-b',
        index: 2,
        pullDirectionZUp: pullBZ,
        pullDirectionYUp: zUpToYUp(pullBZ),
        volumeMm3: Math.max(0, halfBWorld.volume()),
        boundsZUp: valB.boundsZUp,
        rawMeshZUp: rawBWorld,
        surfaceMask: maskB.length === valB.triangleCount ? maskB : undefined,
        validation: valB,
      },
    ];

    const outerRadiusMm = 0.5 * Math.hypot(blockSize[0], blockSize[1]);
    return {
      vesselAndSpareCanonical: vesselAndSpareKeep,
      summary: {
        pieces,
        outerRadiusMm,
        baseHeightMm,
        totalHeightMm,
        keyLayout: {
          verticalKeys: [],
          baseKeys: [],
          maxVerticalKeyRadiusMm: 0,
          maxBaseKeyRadiusMm: 0,
        },
        planarKeyLayout,
        partingPlane: {
          angleDeg,
          offsetMm: clampedOffset,
          normalZUp: pullAZ,
          blockMin,
          blockMax,
        },
        allValid: pieces.every((p) => p.validation.isValid),
      },
    };
  } finally {
    scope.dispose();
  }
}
