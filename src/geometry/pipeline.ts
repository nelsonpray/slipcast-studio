import type { Manifold } from 'manifold-3d';
import { extractRawMeshZUp } from '../kernel/coords';
import { getManifold, ManifoldScope } from '../kernel/manifold';
import type {
  HollowFillReport,
  ImportedMeshAsset,
  ProjectState,
  StudioBuildResult,
  VesselSummary,
} from '../types/project';
import { buildCaseSummary } from './case';
import { solidifyImportedMeshAsync } from './hollowFill';
import { buildVesselSummary } from './lathe';
import { cleanupImportedMesh, prepareImportedMesh } from './meshImport';
import { buildMouldSummary } from './mould';
import { buildPlanarCaseSummary } from './planarCase';
import { attachSlipWellCollar, buildPlanarMould } from './planarMould';
import { calculatePourSheet } from './pourSheet';
import { scaleProfileForShrinkage, shrinkageScaleFactor } from './shrinkage';
import {
  buildModifiedLatheManifold,
  hasActiveLatheModification,
  resolveEffectiveModifiers,
} from './surfaceModifiers';
import { buildVesselCrossSectionPolygon } from './spline';
import { validateRawMesh } from './validator';

/**
 * Full M2 synchronous-after-WASM geometry pipeline:
 * - Source: 'lathe' (with optional SurfaceModifiers + Symmetry Lock) OR 'imported_mesh'
 *   (STL/3MF + transforms + shrinkage + two-tier client-side hollow-fill).
 * - Split: 'radial' (M1 N-part radial + base with reusable side case) OR 'planar_2part'
 *   (interactive parting plane + fused Parting Plates A/B with half positives & M4 flanges).
 */
export async function buildStudioGeometry(
  state: ProjectState,
  importedAsset?: ImportedMeshAsset,
  onProgress?: (msg: string | null) => void
): Promise<StudioBuildResult> {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const wasm = await getManifold();
  const scope = new ManifoldScope();

  try {
    const splitMode = state.mould.splitMode ?? 'radial';
    const isImported = state.source?.kind === 'imported_mesh' && Boolean(importedAsset);

    // Resolve surface modifier & wall pattern symmetry lock against radial part count
    const modResolved = resolveEffectiveModifiers(
      state.surfaceModifiers,
      state.mould.partCount,
      splitMode
    );
    const effectiveModifiers = hasActiveLatheModification(modResolved.effective)
      ? modResolved.effective
      : undefined;

    let vessel: VesselSummary;
    let vesselManifoldForPlanar: Manifold | null = null;
    let hollowFillReport: HollowFillReport | undefined;

    if (isImported && importedAsset && state.importedMesh) {
      const prepared = prepareImportedMesh(importedAsset.rawMeshZUp, state.importedMesh);
      const { diagnostics: preDiag } = cleanupImportedMesh(prepared, {
        weldToleranceMm: state.importedMesh.weldToleranceMm ?? 0.005,
        keepLargestComponent: state.importedMesh.keepLargestComponent ?? true,
      });
      const solidified = await solidifyImportedMeshAsync(
        wasm,
        prepared,
        state.importedMesh,
        onProgress
      );
      let vm = scope.track(solidified.manifold);
      if (state.importedMesh.autoCenterAndGround) {
        const b = vm.boundingBox();
        const dx = -0.5 * (b.min[0] + b.max[0]);
        const dy = -0.5 * (b.min[1] + b.max[1]);
        const dz = -b.min[2];
        if (Math.abs(dx) > 1e-4 || Math.abs(dy) > 1e-4 || Math.abs(dz) > 1e-4) {
          vm = scope.track(vm.translate([dx, dy, dz]));
        }
      }
      hollowFillReport = solidified.report;
      vesselManifoldForPlanar = vm;

      const importDiagnostics = {
        ...(importedAsset.diagnostics ?? preDiag),
        boundaryEdges: preDiag.boundaryEdges,
        nonManifoldEdges: preDiag.nonManifoldEdges,
        manifoldAccepted: !solidified.report.fellBackToVoxel && preDiag.manifoldAccepted,
        manifoldStatus: preDiag.manifoldStatus,
        repairedBySidecar: importedAsset.diagnostics?.repairedBySidecar,
      };

      const rawMeshZUp = extractRawMeshZUp(vm);
      const validation = validateRawMesh(rawMeshZUp, {
        status: vm.status(),
        genus: vm.genus(),
      });
      const shrinkScale = state.importedMesh.applyShrinkage
        ? shrinkageScaleFactor(state.importedMesh.shrinkageRate)
        : 1;
      const wetBounds = {
        heightMm: validation.boundsZUp.size[2],
        maxRadiusMm: 0.5 * Math.max(validation.boundsZUp.size[0], validation.boundsZUp.size[1]),
        maxDiameterMm: Math.max(validation.boundsZUp.size[0], validation.boundsZUp.size[1]),
        rimRadiusMm: 0.5 * Math.max(validation.boundsZUp.size[0], validation.boundsZUp.size[1]),
        footRadiusMm: 0.5 * Math.max(validation.boundsZUp.size[0], validation.boundsZUp.size[1]),
      };
      const firedBounds = {
        heightMm: wetBounds.heightMm / shrinkScale,
        maxRadiusMm: wetBounds.maxRadiusMm / shrinkScale,
        maxDiameterMm: wetBounds.maxDiameterMm / shrinkScale,
        rimRadiusMm: wetBounds.rimRadiusMm / shrinkScale,
        footRadiusMm: wetBounds.footRadiusMm / shrinkScale,
      };

      // Optional translucent spare collar preview
      let spareMeshZUp = null;
      if (state.mould.spareHeightMm > 0.5) {
        const spareScope = new ManifoldScope();
        try {
          const { combined } = attachSlipWellCollar(
            wasm,
            spareScope,
            vm,
            state.mould.spareHeightMm,
            state.mould.spareTaperDeg,
            0
          );
          const spareOnly = spareScope.track(combined.subtract(vm));
          if (spareOnly.volume() > 1) {
            spareMeshZUp = extractRawMeshZUp(spareOnly);
          }
        } finally {
          spareScope.dispose();
        }
      }

      vessel = {
        firedBounds,
        wetBounds,
        shrinkageScale: shrinkScale,
        volumeMm3: Math.max(0, vm.volume()),
        boundsZUp: validation.boundsZUp,
        rawMeshZUp,
        spareMeshZUp,
        validation,
        hollowFillReport,
        importDiagnostics,
        modifierWarning: null,
        isSymmetricForReusableCase: false,
      };
    } else {
      vessel = buildVesselSummary(wasm, state.profile, {
        spareHeightMm: state.mould.spareHeightMm,
        spareTaperDeg: state.mould.spareTaperDeg,
        surfaceModifiers: effectiveModifiers,
        modifierWarning: modResolved.warning,
        isSymmetricForReusableCase: modResolved.isSymmetricForReusableCase,
        partCount: state.mould.partCount,
        splitMode,
        partingPlaneAngleDeg: state.mould.partingPlaneAngleDeg ?? 0,
      });

      if (splitMode === 'planar_2part') {
        const wetProfile = scaleProfileForShrinkage(state.profile);
        const wetScale = state.profile.applyShrinkage
          ? shrinkageScaleFactor(state.profile.shrinkageRate)
          : 1;
        if (effectiveModifiers) {
          vesselManifoldForPlanar = scope.track(
            buildModifiedLatheManifold(wasm, wetProfile, effectiveModifiers, {
              spareHeightMm: 0,
              samplesPerSegment: 10,
              partCount: state.mould.partCount,
              splitMode,
              partingPlaneAngleDeg: state.mould.partingPlaneAngleDeg ?? 0,
              shrinkageScale: wetScale,
            })
          );
        } else {
          const poly = buildVesselCrossSectionPolygon(wetProfile.points, {
            spareHeightMm: 0,
            samplesPerSegment: 10,
          });
          const cs = scope.track(new wasm.CrossSection([poly]));
          vesselManifoldForPlanar = scope.track(
            cs.revolve(Math.max(36, state.profile.radialSegments))
          );
        }
      }
    }

    // Build Mould & Case for chosen SplitMode
    let mould;
    let casing;

    if (splitMode === 'planar_2part' || isImported) {
      if (!vesselManifoldForPlanar) {
        throw new Error('Planar 2-part split requires a vessel Manifold.');
      }
      const planar = buildPlanarMould(wasm, scope, vesselManifoldForPlanar, state.mould);
      mould = planar.summary;
      casing = buildPlanarCaseSummary(
        wasm,
        planar.vesselAndSpareCanonical,
        state.caseConfig,
        mould
      );
    } else {
      mould = buildMouldSummary(wasm, state.profile, state.mould, effectiveModifiers);
      casing = buildCaseSummary(
        wasm,
        state.profile,
        state.mould,
        state.caseConfig,
        mould,
        effectiveModifiers
      );
    }

    const pourSheet = calculatePourSheet(
      mould.pieces.map((p) => ({
        id: p.id,
        name: p.name,
        role: p.role,
        volumeMm3: p.volumeMm3,
      })),
      state.pour,
      state.name
    );

    const end = typeof performance !== 'undefined' ? performance.now() : Date.now();

    return {
      vessel,
      mould,
      casing,
      pourSheet,
      buildMs: end - start,
      allExportsValid: mould.allValid && casing.allValid && vessel.validation.isValid,
    };
  } finally {
    scope.dispose();
  }
}
