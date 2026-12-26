import type { ManifoldToplevel, Manifold } from 'manifold-3d';
import { extractRawMeshZUp } from '../kernel/coords';
import { ManifoldScope } from '../kernel/manifold';
import type { ProfileCurve, RawMeshZUp, SplitMode, SurfaceModifiers, VesselSummary } from '../types/project';
import { measureProfileBounds, scaleProfileForShrinkage, shrinkageScaleFactor } from './shrinkage';
import { buildSpareCollarPolygon, buildVesselCrossSectionPolygon } from './spline';
import {
  buildModifiedLatheManifold,
  buildModifiedSpareManifold,
  hasActiveLatheModification,
} from './surfaceModifiers';
import { validateRawMesh } from './validator';

export interface VesselBuildOptions {
  /** Include the tapered slip-well (spare) collar in the preview spare mesh. */
  spareHeightMm?: number;
  spareTaperDeg?: number;
  samplesPerSegment?: number;
  surfaceModifiers?: SurfaceModifiers;
  modifierWarning?: string | null;
  isSymmetricForReusableCase?: boolean;
  partCount?: number;
  splitMode?: SplitMode;
  partingPlaneAngleDeg?: number;
}

/**
 * Builds the revolved watertight wet-scaled vessel Manifold (Z-up, grounded at z = 0)
 * and extracts its raw mesh, validation report, and optional translucent spare collar mesh.
 */
export function buildVesselSummary(
  wasm: ManifoldToplevel,
  profile: ProfileCurve,
  options?: VesselBuildOptions
): VesselSummary {
  const scope = new ManifoldScope();
  try {
    const firedBounds = measureProfileBounds(profile.points);
    const wetProfile = scaleProfileForShrinkage(profile);
    const wetBounds = measureProfileBounds(wetProfile.points);
    const shrinkageScale = profile.applyShrinkage
      ? shrinkageScaleFactor(profile.shrinkageRate)
      : 1;

    let vessel: Manifold;
    if (options?.surfaceModifiers && hasActiveLatheModification(options.surfaceModifiers)) {
      vessel = scope.track(
        buildModifiedLatheManifold(wasm, wetProfile, options.surfaceModifiers, {
          spareHeightMm: 0,
          samplesPerSegment: options?.samplesPerSegment ?? 12,
          partCount: options.partCount,
          splitMode: options.splitMode,
          partingPlaneAngleDeg: options.partingPlaneAngleDeg,
          shrinkageScale,
        })
      );
    } else {
      const poly = buildVesselCrossSectionPolygon(wetProfile.points, {
        spareHeightMm: 0,
        samplesPerSegment: options?.samplesPerSegment ?? 10,
      });
      const cs = scope.track(new wasm.CrossSection([poly]));
      vessel = scope.track(cs.revolve(Math.max(24, profile.radialSegments)));
    }

    const rawMeshZUp = extractRawMeshZUp(vessel);
    const validation = validateRawMesh(rawMeshZUp, {
      status: vessel.status(),
      genus: vessel.genus(),
    });

    let spareMeshZUp: RawMeshZUp | null = null;
    const spareH = options?.spareHeightMm ?? 0;
    if (spareH > 0.5) {
      if (options?.surfaceModifiers && hasActiveLatheModification(options.surfaceModifiers)) {
        const modSpare = buildModifiedSpareManifold(wasm, wetProfile, options.surfaceModifiers, {
          spareHeightMm: spareH,
          spareTaperDeg: options?.spareTaperDeg ?? 8,
          samplesPerSegment: options?.samplesPerSegment ?? 12,
          partCount: options.partCount,
          splitMode: options.splitMode,
          partingPlaneAngleDeg: options.partingPlaneAngleDeg,
          shrinkageScale,
        });
        if (modSpare) {
          scope.track(modSpare);
          spareMeshZUp = extractRawMeshZUp(modSpare);
        }
      } else {
        const sparePoly = buildSpareCollarPolygon(
          wetProfile.points,
          spareH,
          options?.spareTaperDeg ?? 8
        );
        const spareCs = scope.track(new wasm.CrossSection([sparePoly]));
        const spareSolid = scope.track(spareCs.revolve(Math.max(24, profile.radialSegments)));
        spareMeshZUp = extractRawMeshZUp(spareSolid);
      }
    }

    return {
      firedBounds,
      wetBounds,
      shrinkageScale,
      volumeMm3: Math.max(0, vessel.volume()),
      boundsZUp: validation.boundsZUp,
      rawMeshZUp,
      spareMeshZUp,
      validation,
      modifierWarning: options?.modifierWarning ?? null,
      isSymmetricForReusableCase: options?.isSymmetricForReusableCase ?? true,
    };
  } finally {
    scope.dispose();
  }
}
