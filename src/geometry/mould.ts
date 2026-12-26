import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import {
  BASE_PULL_DIR_Y_UP,
  BASE_PULL_DIR_Z_UP,
  computeRadialPullDirZUp,
  DROP_PULL_DIR_Y_UP,
  DROP_PULL_DIR_Z_UP,
  extractRawMeshZUp,
  zUpToYUp,
} from '../kernel/coords';
import { ManifoldScope } from '../kernel/manifold';
import type {
  BaseKeyPlacement,
  GeneratedMouldPiece,
  MouldConfig,
  MouldSummary,
  ProfileBounds,
  ProfileCurve,
  RawMeshZUp,
  RegistrationKeyLayout,
  SurfaceModifiers,
  Vec2,
  VerticalKeyPlacement,
} from '../types/project';
import { measureProfileBounds, scaleProfileForShrinkage, shrinkageScaleFactor } from './shrinkage';
import {
  buildVesselCrossSectionPolygon,
  computeSpareTopRadius,
  interpolateRadiusAtHeight,
  sampleProfileCurve,
} from './spline';
import {
  buildModifiedLatheManifold,
  computeMaxModifiedRadii,
  hasActiveLatheModification,
} from './surfaceModifiers';
import { validateRawMesh } from './validator';

/**
 * Creates a closed CCW 2D pie sector polygon in XY centered at origin.
 */
export function buildWedgePolygon2D(
  radius: number,
  startAngleRad: number,
  endAngleRad: number,
  arcSegments = 24
): Vec2[] {
  const pts: Vec2[] = [[0, 0]];
  const steps = Math.max(6, arcSegments);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = startAngleRad + (endAngleRad - startAngleRad) * t;
    pts.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return pts;
}

/**
 * Classifies triangles of a mould piece as active cavity/parting surface (1.0)
 * vs non-contact outer plaster exterior (0.0) so the 3-band draft shader only colors
 * draft-critical surfaces and leaves outer cottle walls neutral plaster.
 */
function buildMouldSurfaceMask(
  raw: RawMeshZUp,
  outerRadiusMm: number,
  totalHeightMm: number,
  role: 'base' | 'wall' | 'drop'
): Float32Array {
  const triCount = Math.floor(raw.indices.length / 3);
  const mask = new Float32Array(triCount);
  const pos = raw.positions;
  const idx = raw.indices;

  for (let t = 0; t < triCount; t++) {
    const i0 = idx[t * 3] * 3;
    const i1 = idx[t * 3 + 1] * 3;
    const i2 = idx[t * 3 + 2] * 3;

    const cx = (pos[i0] + pos[i1] + pos[i2]) / 3;
    const cy = (pos[i0 + 1] + pos[i1 + 1] + pos[i2 + 1]) / 3;
    const cz = (pos[i0 + 2] + pos[i1 + 2] + pos[i2 + 2]) / 3;

    const ax = pos[i1] - pos[i0];
    const ay = pos[i1 + 1] - pos[i0 + 1];
    const az = pos[i1 + 2] - pos[i0 + 2];
    const bx = pos[i2] - pos[i0];
    const by = pos[i2 + 1] - pos[i0 + 1];
    const bz = pos[i2 + 2] - pos[i0 + 2];

    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      nx /= len;
      ny /= len;
      nz /= len;
    }

    const r = Math.hypot(cx, cy);
    const isOuterCyl = r >= outerRadiusMm - 1.1 && Math.abs(nz) < 0.5;
    const isBottomExt = cz <= 0.8 && nz < -0.7;
    const isTopExt = cz >= totalHeightMm - 0.8 && nz > 0.7;

    if (isOuterCyl || isBottomExt || (role !== 'base' && isTopExt)) {
      mask[t] = 0.0;
    } else {
      mask[t] = 1.0;
    }
  }

  return mask;
}

/**
 * Computes exact shared registration key/socket coordinates and radii used by BOTH
 * the plaster mould generator and the printable casing's inverse seam walls/floors.
 */
export function computeRegistrationKeyLayout(params: {
  partCount: number;
  useBase: boolean;
  outerRadiusMm: number;
  baseHeightMm: number;
  totalHeightMm: number;
  wetBounds: ProfileBounds;
  wetSamples: Vec2[];
  spareTaperDeg: number;
  config: MouldConfig;
  csMaxScale?: number;
  modPadMm?: number;
}): RegistrationKeyLayout {
  const {
    partCount,
    useBase,
    outerRadiusMm,
    baseHeightMm,
    totalHeightMm,
    wetBounds,
    wetSamples,
    spareTaperDeg,
    config,
    csMaxScale = 1.0,
    modPadMm = 0,
  } = params;

  const empty: RegistrationKeyLayout = {
    verticalKeys: [],
    baseKeys: [],
    maxVerticalKeyRadiusMm: 0,
    maxBaseKeyRadiusMm: 0,
  };

  if (partCount < 2 || config.keyRadiusMm <= 1 || config.keysPerSeam <= 0) {
    return empty;
  }

  const keyClearance = Math.max(0.05, config.keyClearanceMm);
  const keysPerSeam = Math.max(0, Math.min(4, Math.round(config.keysPerSeam)));
  const upperStartZ = useBase ? baseHeightMm : 0;

  const cavityRadiusAtZ = (z: number): number => {
    const localZ = z - baseHeightMm;
    if (localZ <= 0) return wetBounds.footRadiusMm * csMaxScale + modPadMm;
    if (localZ <= wetBounds.heightMm) {
      return interpolateRadiusAtHeight(wetSamples, localZ) * csMaxScale + modPadMm;
    }
    const spareZ = localZ - wetBounds.heightMm;
    return computeSpareTopRadius(wetBounds.rimRadiusMm * csMaxScale + modPadMm, spareZ, spareTaperDeg);
  };

  const verticalKeys: VerticalKeyPlacement[] = [];
  const usableZMin = upperStartZ + 12;
  const usableZMax = totalHeightMm - 12;
  const zPositions: number[] = [];

  if (usableZMax > usableZMin) {
    if (keysPerSeam === 1) {
      zPositions.push(0.5 * (usableZMin + usableZMax));
    } else {
      for (let k = 0; k < keysPerSeam; k++) {
        zPositions.push(usableZMin + (k / (keysPerSeam - 1)) * (usableZMax - usableZMin));
      }
    }
  }

  for (const zPos of zPositions) {
    const rCav = cavityRadiusAtZ(zPos);
    const radialLand = outerRadiusMm - rCav;
    const maxSafeKeyR = (radialLand - 5.0) / 2 - keyClearance;
    const rKey = Math.min(config.keyRadiusMm, maxSafeKeyR);
    if (rKey < 2.2) continue;

    verticalKeys.push({
      rMid: rCav + 0.5 * radialLand,
      zLocalFromBase: zPos - upperStartZ,
      zGlobal: zPos,
      keyRadiusMm: rKey,
      socketRadiusMm: rKey + keyClearance,
    });
  }

  const baseKeys: BaseKeyPlacement[] = [];
  if (useBase) {
    const sectorAngle = (Math.PI * 2) / partCount;
    const maxFootR = wetBounds.footRadiusMm * csMaxScale + modPadMm;
    const baseLand = outerRadiusMm - maxFootR;
    const maxSafeBaseKeyR = (baseLand - 5.0) / 2 - keyClearance;
    const baseKeyR = Math.min(config.keyRadiusMm, maxSafeBaseKeyR);

    if (baseKeyR >= 2.2) {
      const rMid = maxFootR + 0.5 * baseLand;
      for (let i = 0; i < partCount; i++) {
        baseKeys.push({
          rMid,
          angleRad: (i + 0.5) * sectorAngle,
          keyRadiusMm: baseKeyR,
          socketRadiusMm: baseKeyR + keyClearance,
        });
      }
    }
  }

  return {
    verticalKeys,
    baseKeys,
    maxVerticalKeyRadiusMm: verticalKeys.reduce((m, k) => Math.max(m, k.keyRadiusMm), 0),
    maxBaseKeyRadiusMm: baseKeys.reduce((m, k) => Math.max(m, k.keyRadiusMm), 0),
  };
}

/**
 * Generates the plaster mould assembly (1-part drop or N-part radial split + optional base)
 * with tapered slip-well (spare) collar and hemispherical registration keys/clearance sockets.
 *
 * All geometry is computed in Z-up millimeter coordinates grounded at z = 0.
 */
export function buildMouldSummary(
  wasm: ManifoldToplevel,
  profile: ProfileCurve,
  config: MouldConfig,
  effectiveModifiers?: SurfaceModifiers
): MouldSummary {
  const scope = new ManifoldScope();
  try {
    const wetProfile = scaleProfileForShrinkage(profile);
    const wetBounds = measureProfileBounds(wetProfile.points);
    const wetSamples = sampleProfileCurve(wetProfile.points, 10);

    const spareH = Math.max(0, config.spareHeightMm);
    const spareTaperDeg = Math.max(0, Math.min(45, config.spareTaperDeg));
    const wetScale = profile.applyShrinkage ? shrinkageScaleFactor(profile.shrinkageRate) : 1;
    const radiiBounds = computeMaxModifiedRadii(
      wetProfile,
      effectiveModifiers,
      wetScale,
      spareH,
      spareTaperDeg
    );
    const maxCavityR = radiiBounds.maxCavityRadiusMm;

    const wallThick = Math.max(12, config.wallThicknessMm);
    const outerRadiusMm = maxCavityR + wallThick;
    const partCount = Math.max(1, Math.min(6, Math.round(config.partCount)));
    const useBase = config.includeBase && partCount >= 2;
    const baseHeightMm = useBase ? Math.max(12, config.baseThicknessMm) : Math.max(14, config.baseThicknessMm);
    const totalHeightMm = baseHeightMm + wetBounds.heightMm + spareH;
    const segments = Math.max(36, Math.min(128, profile.radialSegments));

    // Outer solid plaster cylinder: z in [0, totalHeightMm]
    const outerBlock = scope.track(
      wasm.Manifold.cylinder(totalHeightMm, outerRadiusMm, outerRadiusMm, segments, false)
    );

    // Cavity plug = wet vessel (with optional flutes/facets/wall pattern) + tapered slip-well collar extending +2 mm past top face
    let rawCavity: Manifold;
    if (effectiveModifiers && hasActiveLatheModification(effectiveModifiers)) {
      rawCavity = scope.track(
        buildModifiedLatheManifold(wasm, wetProfile, effectiveModifiers, {
          spareHeightMm: spareH,
          spareTaperDeg,
          spareTopExtensionMm: 2.0,
          samplesPerSegment: 10,
          partCount,
          splitMode: config.splitMode ?? 'radial',
          partingPlaneAngleDeg: config.partingPlaneAngleDeg ?? 0,
          shrinkageScale: wetScale,
        })
      );
    } else {
      const cavityPoly = buildVesselCrossSectionPolygon(wetProfile.points, {
        spareHeightMm: spareH,
        spareTaperDeg,
        spareTopExtensionMm: 2.0,
        samplesPerSegment: 10,
      });
      const cavityCs = scope.track(new wasm.CrossSection([cavityPoly]));
      rawCavity = scope.track(cavityCs.revolve(segments));
    }
    const cavityPlug = scope.track(rawCavity.translate([0, 0, baseHeightMm]));

    // Hollowed plaster master block
    const hollowBlock = scope.track(outerBlock.subtract(cavityPlug));

    const pieces: GeneratedMouldPiece[] = [];

    if (partCount === 1) {
      const rawMeshZUp = extractRawMeshZUp(hollowBlock);
      const validation = validateRawMesh(rawMeshZUp, {
        status: hollowBlock.status(),
        genus: hollowBlock.genus(),
      });
      pieces.push({
        id: 'mould-drop-1',
        name: '1-Part Drop Mould',
        filename: 'mould_drop_1part.stl',
        role: 'drop',
        index: 0,
        pullDirectionZUp: DROP_PULL_DIR_Z_UP,
        pullDirectionYUp: DROP_PULL_DIR_Y_UP,
        volumeMm3: Math.max(0, hollowBlock.volume()),
        boundsZUp: validation.boundsZUp,
        rawMeshZUp,
        surfaceMask: buildMouldSurfaceMask(rawMeshZUp, outerRadiusMm, totalHeightMm, 'drop'),
        validation,
      });
      return {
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
        allValid: validation.isValid,
      };
    }

    // Multi-part radial split (+ optional base)
    const sectorAngle = (Math.PI * 2) / partCount;
    const upperStartZ = useBase ? baseHeightMm : 0;
    const upperHeightZ = totalHeightMm - upperStartZ + 2;

    const keyLayout = computeRegistrationKeyLayout({
      partCount,
      useBase,
      outerRadiusMm,
      baseHeightMm,
      totalHeightMm,
      wetBounds,
      wetSamples,
      spareTaperDeg,
      config,
      csMaxScale: radiiBounds.csMaxScale,
      modPadMm: radiiBounds.modPadMm,
    });

    // Build initial wall wedges
    const wallSolids: Manifold[] = [];
    for (let i = 0; i < partCount; i++) {
      const startA = i * sectorAngle;
      const endA = (i + 1) * sectorAngle;
      const wedgePoly = buildWedgePolygon2D(
        outerRadiusMm + 8,
        startA,
        endA,
        Math.max(12, Math.round(segments / partCount))
      );
      const wedgeCs = scope.track(new wasm.CrossSection([wedgePoly]));
      const wedgeExt = scope.track(wedgeCs.extrude(upperHeightZ + 2));
      const wedgeBox = scope.track(wedgeExt.translate([0, 0, upperStartZ - (useBase ? 0 : 1)]));
      const part = scope.track(hollowBlock.intersect(wedgeBox));
      wallSolids.push(part);
    }

    // Apply vertical radial seam registration keys (piece i gets male key on +θ face,
    // piece (i+1)%N gets clearance socket on -θ face)
    if (keyLayout.verticalKeys.length > 0) {
      for (let i = 0; i < partCount; i++) {
        const nextIdx = (i + 1) % partCount;
        const seamAngle = (i + 1) * sectorAngle;
        const cosA = Math.cos(seamAngle);
        const sinA = Math.sin(seamAngle);

        for (const key of keyLayout.verticalKeys) {
          const kx = key.rMid * cosA;
          const ky = key.rMid * sinA;

          const keySphere = scope.track(
            scope.track(wasm.Manifold.sphere(key.keyRadiusMm, 18)).translate([kx, ky, key.zGlobal])
          );
          const socketSphere = scope.track(
            scope
              .track(wasm.Manifold.sphere(key.socketRadiusMm, 18))
              .translate([kx, ky, key.zGlobal])
          );

          wallSolids[i] = scope.track(wallSolids[i].add(keySphere));
          wallSolids[nextIdx] = scope.track(wallSolids[nextIdx].subtract(socketSphere));
        }
      }
    }

    // Build optional base piece with upward registration keys mating into each wall bottom
    let baseSolid: Manifold | null = null;
    if (useBase) {
      const baseSlab = scope.track(
        wasm.Manifold.cylinder(baseHeightMm + 1, outerRadiusMm + 4, outerRadiusMm + 4, segments, false)
      );
      const baseRawSlab = scope.track(baseSlab.translate([0, 0, -1]));
      baseSolid = scope.track(hollowBlock.intersect(baseRawSlab));

      for (let i = 0; i < keyLayout.baseKeys.length; i++) {
        const bk = keyLayout.baseKeys[i];
        const kx = bk.rMid * Math.cos(bk.angleRad);
        const ky = bk.rMid * Math.sin(bk.angleRad);

        const keySphere = scope.track(
          scope.track(wasm.Manifold.sphere(bk.keyRadiusMm, 18)).translate([kx, ky, baseHeightMm])
        );
        const socketSphere = scope.track(
          scope.track(wasm.Manifold.sphere(bk.socketRadiusMm, 18)).translate([
            kx,
            ky,
            baseHeightMm,
          ])
        );

        baseSolid = scope.track(baseSolid.add(keySphere));
        wallSolids[i] = scope.track(wallSolids[i].subtract(socketSphere));
      }

      const rawBase = extractRawMeshZUp(baseSolid);
      const baseValidation = validateRawMesh(rawBase, {
        status: baseSolid.status(),
        genus: baseSolid.genus(),
      });
      pieces.push({
        id: 'mould-base',
        name: 'Mould Base',
        filename: 'mould_base.stl',
        role: 'base',
        index: 0,
        pullDirectionZUp: BASE_PULL_DIR_Z_UP,
        pullDirectionYUp: BASE_PULL_DIR_Y_UP,
        volumeMm3: Math.max(0, baseSolid.volume()),
        boundsZUp: baseValidation.boundsZUp,
        rawMeshZUp: rawBase,
        surfaceMask: buildMouldSurfaceMask(rawBase, outerRadiusMm, totalHeightMm, 'base'),
        validation: baseValidation,
      });
    }

    // Finalize radial wall pieces with their individual bisecting outward pull vectors
    for (let i = 0; i < partCount; i++) {
      const startA = i * sectorAngle;
      const endA = (i + 1) * sectorAngle;
      const pullZ = computeRadialPullDirZUp(startA, endA);
      const pullY = zUpToYUp(pullZ);

      const solid = wallSolids[i];
      const rawWall = extractRawMeshZUp(solid);
      const wallValidation = validateRawMesh(rawWall, {
        status: solid.status(),
        genus: solid.genus(),
      });

      pieces.push({
        id: `mould-wall-${i + 1}`,
        name: `Wall Piece ${i + 1}`,
        filename: `mould_wall_${i + 1}_of_${partCount}.stl`,
        role: 'wall',
        index: i + 1,
        pullDirectionZUp: pullZ,
        pullDirectionYUp: pullY,
        volumeMm3: Math.max(0, solid.volume()),
        boundsZUp: wallValidation.boundsZUp,
        rawMeshZUp: rawWall,
        surfaceMask: buildMouldSurfaceMask(rawWall, outerRadiusMm, totalHeightMm, 'wall'),
        validation: wallValidation,
      });
    }

    return {
      pieces,
      outerRadiusMm,
      baseHeightMm,
      totalHeightMm,
      keyLayout,
      allValid: pieces.every((p) => p.validation.isValid),
    };
  } finally {
    scope.dispose();
  }
}
