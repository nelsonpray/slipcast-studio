import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import type {
  CrossSectionConfig,
  ProfileCurve,
  SplitMode,
  SurfaceModifiers,
  Vec2,
  WallPatternConfig,
} from '../types/project';
import {
  computeCrossSectionMaxScale,
  computeCrossSectionRotationRad,
  evaluateBodyTwistRad,
  evaluateCrossSectionScale,
  isCrossSectionActive,
} from './crossSections';
import { measureProfileBounds } from './shrinkage';
import { computeSpareTopRadius, normalizeProfilePoints, sampleProfileCurve } from './spline';
import {
  computeAdaptiveWallSubdivisions,
  evaluateWallPatternDisplacementMm,
  isWallPatternActive,
} from './wallPatterns';

export interface ResolvedModifiersResult {
  effective: SurfaceModifiers;
  isSymmetricForReusableCase: boolean;
  warning: string | null;
  symmetryPeriodU?: number;
}

export function hasActiveLatheModification(modifiers?: SurfaceModifiers | null): boolean {
  if (!modifiers) return false;
  return Boolean(
    modifiers.enabled ||
      isWallPatternActive(modifiers.wallPattern) ||
      isCrossSectionActive(modifiers.crossSection)
  );
}

function snapToMultiple(value: number, multiple: number, minMultiple = 1): number {
  if (value <= 0) return 0;
  const snapped = Math.round(value / multiple) * multiple;
  return Math.max(multiple * minMultiple, snapped);
}

/**
 * Applies the Reusable Case Symmetry Lock guardrail for legacy SurfaceModifiers,
 * Ceramic Wall Patterns, and Cross-Section / Origami Loft geometries.
 */
export function resolveEffectiveModifiers(
  modifiers: SurfaceModifiers | undefined,
  partCount: number,
  splitMode: SplitMode
): ResolvedModifiersResult {
  if (!modifiers || !hasActiveLatheModification(modifiers)) {
    return {
      effective: {
        enabled: false,
        symmetryLock: true,
        facetCount: 0,
        fluteCount: 0,
        fluteDepthMm: 0,
        fluteStyle: 'sine',
        twistDeg: 0,
        bottomFadeRatio: 0.12,
        topFadeRatio: 0.12,
        wallPattern: modifiers?.wallPattern,
        crossSection: modifiers?.crossSection,
      },
      isSymmetricForReusableCase: true,
      warning: null,
    };
  }

  const radialMulti = splitMode === 'radial' && partCount >= 2;
  const cs = modifiers.crossSection;
  const isOrigami = cs?.loftMode === 'origami';

  let facetCount =
    modifiers.enabled && !isOrigami && modifiers.facetCount > 0
      ? Math.max(6, Math.round(modifiers.facetCount))
      : 0;
  let fluteCount =
    modifiers.enabled && !isOrigami && modifiers.fluteCount > 0 && modifiers.fluteDepthMm > 0.05
      ? Math.max(3, Math.round(modifiers.fluteCount))
      : 0;

  if (modifiers.enabled && !isOrigami && radialMulti && modifiers.symmetryLock) {
    if (facetCount > 0) facetCount = snapToMultiple(facetCount, partCount, 2);
    if (fluteCount > 0) fluteCount = snapToMultiple(fluteCount, partCount, 1);
  }

  const facetOk = !modifiers.enabled || isOrigami || !radialMulti || facetCount === 0 || facetCount % partCount === 0;
  const fluteOk = !modifiers.enabled || isOrigami || !radialMulti || fluteCount === 0 || fluteCount % partCount === 0;

  let csOk = true;
  let patternOk = true;
  let symmetryPeriodU: number | undefined;
  const warningParts: string[] = [];

  if (!facetOk || !fluteOk) {
    warningParts.push(
      `Asymmetric modifier (${facetCount > 0 ? `${facetCount} facets` : ''}${
        facetCount > 0 && fluteCount > 0 ? ', ' : ''
      }${fluteCount > 0 ? `${fluteCount} flutes` : ''}) is not divisible by ${partCount} radial parts. Enable Symmetry Lock for a reusable side case, or switch to Planar 2-Part split.`
    );
  }

  // Cross-section & Origami radial Pour N× symmetry check
  if (radialMulti && cs && isCrossSectionActive(cs)) {
    const sides = Math.max(3, Math.min(16, Math.round(cs.sides || 6)));
    if (cs.shape === 'squircle' && partCount !== 2 && partCount !== 4) {
      csOk = false;
      warningParts.push(
        `Squircle cross-section is not symmetric across ${partCount} radial parts. Switch Mould to 2-Part (45° corner draft), 4-Part radial, or Planar 2-Part for a reusable side case.`
      );
    } else if (cs.shape === 'oval' && partCount !== 2) {
      csOk = false;
      warningParts.push(
        `Oval cross-section is not symmetric across ${partCount} radial parts. Switch Mould to 2-Part radial or Planar 2-Part for a reusable side case.`
      );
    } else if (
      (cs.shape === 'polygon' || cs.shape === 'cusped_lobes' || cs.shape === 'sawtooth' || cs.loftMode === 'origami') &&
      sides % partCount !== 0
    ) {
      csOk = false;
      warningParts.push(
        `${cs.loftMode === 'origami' ? `${sides}-sided Origami` : `${sides}-sided ${cs.shape.replace(/_/g, ' ')}`} is not divisible by ${partCount} radial parts. Match Mould part count to a divisor of ${sides}, or switch to Planar 2-Part split.`
      );
    }
  }

  let effectivePattern: WallPatternConfig | undefined = modifiers.wallPattern;

  // Bypass fine wall pattern processing/warnings in Origami low-poly loft mode
  if (!isOrigami && effectivePattern && isWallPatternActive(effectivePattern)) {
    const p: WallPatternConfig = {
      ...effectivePattern,
      heightmap: effectivePattern.heightmap ? { ...effectivePattern.heightmap } : effectivePattern.heightmap,
    };

    const isAxisymmetric = p.type === 'throwing_rings';
    if (radialMulti && !isAxisymmetric) {
      if (p.type === 'heightmap' && p.heightmap) {
        if (p.alignToMouldParts && p.heightmap.tileU >= partCount) {
          p.heightmap.tileU = snapToMultiple(p.heightmap.tileU, partCount, 1);
        }
        if (p.heightmap.tileU % partCount !== 0) {
          patternOk = false;
          warningParts.push(
            `Heightmap Tile U (${p.heightmap.tileU}) is not divisible by ${partCount} radial parts. Set Tile U to a multiple of ${partCount} or switch to Planar 2-Part so the reusable side case stays faithful to the vessel.`
          );
        }
      } else if (p.type === 'concentric_ripple') {
        if (!p.alignToMouldParts && cs?.shape !== 'squircle') {
          patternOk = false;
          warningParts.push(
            `Align to Mould Parts is off for concentric ripple on a ${partCount}-part radial mould. Enable Align to Mould Parts or switch to Planar 2-Part so the reusable Pour ${partCount}× side case matches every wedge.`
          );
        }
      } else {
        if (p.alignToMouldParts) {
          p.radialRepeats = snapToMultiple(Math.max(4, Math.round(p.radialRepeats)), partCount, 1);
          if (p.type === 'hammered') {
            symmetryPeriodU = Math.max(1, Math.round(p.radialRepeats / partCount));
          }
        } else if (p.radialRepeats % partCount !== 0 || p.type === 'hammered' || p.type === 'flowing_bark') {
          patternOk = false;
          warningParts.push(
            `Align to Mould Parts is off for ${p.type.replace(/_/g, ' ')} on a ${partCount}-part radial mould. Enable Align to Mould Parts or switch to Planar 2-Part so the reusable Pour ${partCount}× side case matches every wedge.`
          );
        }
      }
    }
    effectivePattern = p;
  }

  return {
    effective: {
      ...modifiers,
      facetCount,
      fluteCount,
      wallPattern: effectivePattern,
      crossSection: cs ? { ...cs } : undefined,
    },
    isSymmetricForReusableCase: facetOk && fluteOk && csOk && patternOk,
    warning: warningParts.length > 0 ? warningParts.join(' ') : null,
    symmetryPeriodU,
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes modulated radius r(z, theta) applying legacy smoothstep top/bottom fade masks,
 * polygonal radial faceting, and sinusoidal / convex-rib / concave flutes with helical twist.
 */
export function evaluateModifiedRadius(
  baseR: number,
  tHeight: number,
  thetaRad: number,
  mod: SurfaceModifiers
): number {
  if (!mod.enabled) return baseR;

  const bottomFade = mod.bottomFadeRatio > 0.005 ? smoothstep(0, mod.bottomFadeRatio, tHeight) : 1;
  const topFade = mod.topFadeRatio > 0.005 ? smoothstep(0, mod.topFadeRatio, 1 - tHeight) : 1;
  const mask = bottomFade * topFade;
  if (mask <= 1e-6) return baseR;

  const twistRad = ((mod.twistDeg * Math.PI) / 180) * tHeight;
  const phaseAngle = thetaRad + twistRad;

  let rMod = baseR;

  if (mod.facetCount >= 3) {
    const sector = (Math.PI * 2) / mod.facetCount;
    const localA = (((phaseAngle % sector) + sector) % sector) - sector * 0.5;
    const facetScale = Math.cos(sector * 0.5) / Math.max(0.25, Math.cos(localA));
    const facetR = baseR * facetScale;
    rMod = baseR + (facetR - baseR) * mask;
  }

  if (mod.fluteCount >= 3 && mod.fluteDepthMm > 0.01) {
    const s = Math.sin(mod.fluteCount * phaseAngle);
    let wave = 0;
    if (mod.fluteStyle === 'sine') {
      wave = s * 0.5;
    } else if (mod.fluteStyle === 'rib') {
      wave = Math.pow(Math.max(0, 0.5 + 0.5 * s), 1.7) * 0.9 - 0.3;
    } else {
      wave = -Math.pow(Math.max(0, 0.5 + 0.5 * s), 1.4) * 0.85;
    }
    rMod += wave * mod.fluteDepthMm * mask;
  }

  return Math.max(2.0, rMod);
}

/**
 * Resamples a 2D vessel wall polyline uniformly by cumulative arc length so 2D ceramic
 * wall patterns stay evenly proportioned across wide shoulders and bowls.
 */
export function resampleProfileByArcLength(
  wallSamples: Vec2[],
  ringSegments: number
): Array<[number, number, number]> {
  const n = wallSamples.length;
  if (n < 2) {
    return [
      [wallSamples[0]?.[0] ?? 20, 0, 0],
      [wallSamples[0]?.[0] ?? 20, 1, 1],
    ];
  }
  const cumLen = new Float64Array(n);
  cumLen[0] = 0;
  for (let i = 1; i < n; i++) {
    const dr = wallSamples[i][0] - wallSamples[i - 1][0];
    const dz = wallSamples[i][1] - wallSamples[i - 1][1];
    cumLen[i] = cumLen[i - 1] + Math.hypot(dr, dz);
  }
  const totalLen = Math.max(1e-6, cumLen[n - 1]);
  const count = Math.max(8, ringSegments);
  const out: Array<[number, number, number]> = [];
  let segIdx = 0;

  for (let k = 0; k <= count; k++) {
    const vNorm = k / count;
    const targetS = vNorm * totalLen;
    while (segIdx < n - 2 && cumLen[segIdx + 1] < targetS) {
      segIdx++;
    }
    const s0 = cumLen[segIdx];
    const s1 = cumLen[segIdx + 1];
    const span = s1 - s0;
    const t = span > 1e-9 ? Math.max(0, Math.min(1, (targetS - s0) / span)) : 0;
    const r = wallSamples[segIdx][0] + (wallSamples[segIdx + 1][0] - wallSamples[segIdx][0]) * t;
    const z = wallSamples[segIdx][1] + (wallSamples[segIdx + 1][1] - wallSamples[segIdx][1]) * t;
    out.push([r, z, vNorm]);
  }
  out[0][1] = 0;
  out[0][2] = 0;
  out[out.length - 1][1] = wallSamples[n - 1][1];
  out[out.length - 1][2] = 1;
  return out;
}

/**
 * Computes exact upper bounds on wet cavity radius (including squircle corners, oval major axis,
 * lobe/blade peaks, positive pattern depth up to +8 mm, and flared shape-matched slip-well rim)
 * so plaster jacket thickness and registration keys always clear every peak.
 */
export function computeMaxModifiedRadii(
  wetProfile: ProfileCurve,
  modifiers: SurfaceModifiers | undefined,
  wetScale: number,
  spareHeightMm: number,
  spareTaperDeg: number
): {
  maxBodyRadiusMm: number;
  maxRimRadiusMm: number;
  maxSpareTopRadiusMm: number;
  maxCavityRadiusMm: number;
  csMaxScale: number;
  modPadMm: number;
} {
  const wetBounds = measureProfileBounds(wetProfile.points);
  const cs = modifiers?.crossSection;
  const isOrigami = cs?.loftMode === 'origami';
  const csMaxScale = isOrigami
    ? cs?.shape === 'polygon' || cs?.shape === 'circle'
      ? 1.0
      : computeCrossSectionMaxScale(cs)
    : computeCrossSectionMaxScale(cs);

  const legacyModPad =
    modifiers?.enabled && !isOrigami && modifiers.fluteCount > 0
      ? Math.max(0, modifiers.fluteDepthMm * 0.6)
      : 0;
  const patternModPad =
    !isOrigami && modifiers?.wallPattern && isWallPatternActive(modifiers.wallPattern)
      ? Math.max(0, modifiers.wallPattern.depthMm * wetScale)
      : 0;
  const modPadMm = legacyModPad + patternModPad;

  const rimPatternPad =
    !isOrigami &&
    modifiers?.wallPattern &&
    isWallPatternActive(modifiers.wallPattern) &&
    modifiers.wallPattern.topFadeMm <= 0.05
      ? patternModPad
      : 0;

  const spareRad = (Math.max(0, Math.min(45, spareTaperDeg)) * Math.PI) / 180;
  const spareFlare = Math.max(0, spareHeightMm) * Math.tan(spareRad);

  const maxBodyRadiusMm = wetBounds.maxRadiusMm * csMaxScale + modPadMm;
  const maxRimRadiusMm = wetBounds.rimRadiusMm * csMaxScale + rimPatternPad;
  const maxSpareTopRadiusMm = maxRimRadiusMm + spareFlare;
  const maxCavityRadiusMm = Math.max(maxBodyRadiusMm, maxSpareTopRadiusMm);

  return {
    maxBodyRadiusMm,
    maxRimRadiusMm,
    maxSpareTopRadiusMm,
    maxCavityRadiusMm,
    csMaxScale,
    modPadMm,
  };
}

export interface ModifiedLatheOptions {
  spareHeightMm?: number;
  spareTaperDeg?: number;
  spareTopExtensionMm?: number;
  samplesPerSegment?: number;
  partCount?: number;
  splitMode?: SplitMode;
  partingPlaneAngleDeg?: number;
  shrinkageScale?: number;
}

interface BuiltRingGrid {
  segU: number;
  vesselRingCount: number;
  /** Flattened [x, y, z] per vertex row (vessel rings + optional spare ring). */
  ringsXYZ: Float32Array[];
  /** True when origami antiprism diagonal selection should be used for vessel bands. */
  useOrigamiDiagonals: boolean;
  /** Top rim Z height (mm). */
  rimZ: number;
  /** Top Z height including spare collar (mm). */
  topZ: number;
}

function buildModifiedRingGrid(
  wetProfile: ProfileCurve,
  modifiers: SurfaceModifiers,
  options?: ModifiedLatheOptions
): BuiltRingGrid {
  const cs: CrossSectionConfig | undefined = modifiers.crossSection;
  const csActive = isCrossSectionActive(cs);
  const isOrigami = cs?.loftMode === 'origami';
  const pattern = modifiers.wallPattern;
  const patternActive = !isOrigami && isWallPatternActive(pattern);

  const partCount = Math.max(1, Math.round(options?.partCount ?? 3));
  const splitMode: SplitMode = options?.splitMode ?? 'radial';
  const partingPlaneAngleDeg = options?.partingPlaneAngleDeg ?? 0;
  const shrinkageScale =
    options?.shrinkageScale ??
    (wetProfile.applyShrinkage ? 1 / (1 - Math.min(0.44, Math.max(0, wetProfile.shrinkageRate))) : 1);
  const alignToMouldParts = pattern?.alignToMouldParts ?? true;
  const csRotRad = computeCrossSectionRotationRad(cs, partCount, splitMode, alignToMouldParts);

  const spareH = Math.max(0, options?.spareHeightMm ?? 0);
  const spareExt = Math.max(0, options?.spareTopExtensionMm ?? 0);
  const totalSpare = spareH + spareExt;
  const spareTaperDeg = Math.max(0, Math.min(45, options?.spareTaperDeg ?? 8));
  const spareTaperRad = (spareTaperDeg * Math.PI) / 180;
  const spareFlare = totalSpare * Math.tan(spareTaperRad);

  // ---------------------------------------------------------------------------
  // ORIGAMI LOW-POLY CRYSTAL LOFT (explicit control-point rings, staggered facets)
  // ---------------------------------------------------------------------------
  if (isOrigami && cs) {
    const ctrlPts = normalizeProfilePoints(wetProfile.points);
    const rimZ = ctrlPts[ctrlPts.length - 1].y;
    const vesselHeight = Math.max(1, rimZ);
    const segU = Math.max(3, Math.min(16, Math.round(cs.sides || 5)));
    const staggerRad = ((Math.max(-60, Math.min(60, cs.ringStaggerDeg || 0))) * Math.PI) / 180;
    const ringsXYZ: Float32Array[] = [];

    let lastThetas = new Float64Array(segU);
    let lastRadii = new Float64Array(segU);

    for (let v = 0; v < ctrlPts.length; v++) {
      const baseR = Math.max(2.0, ctrlPts[v].r);
      const z = v === 0 ? 0 : ctrlPts[v].y;
      const tH = Math.max(0, Math.min(1, z / vesselHeight));
      const rowTwist = evaluateBodyTwistRad(tH, cs) + csRotRad;
      const ringStagger = v % 2 === 1 ? staggerRad : 0;

      const row = new Float32Array(segU * 3);
      const thetas = new Float64Array(segU);
      const radii = new Float64Array(segU);

      for (let u = 0; u < segU; u++) {
        const baseA = (u / segU) * Math.PI * 2;
        const theta = baseA + ringStagger + rowTwist;
        const scale =
          cs.shape === 'polygon' || cs.shape === 'circle'
            ? 1.0
            : evaluateCrossSectionScale(baseA, cs);
        const r = Math.max(2.0, baseR * scale);
        thetas[u] = theta;
        radii[u] = r;
        row[u * 3] = r * Math.cos(theta);
        row[u * 3 + 1] = r * Math.sin(theta);
        row[u * 3 + 2] = z;
      }

      ringsXYZ.push(row);
      lastThetas = thetas;
      lastRadii = radii;
    }

    const vesselRingCount = ringsXYZ.length;
    let topZ = rimZ;

    // Shape-matched polygonal Origami slip-well collar straight up from exact top rim azimuths (zero extra twist/stagger)
    if (totalSpare > 0.05) {
      topZ = rimZ + totalSpare;
      const spareRow = new Float32Array(segU * 3);
      for (let u = 0; u < segU; u++) {
        const theta = lastThetas[u];
        const r = Math.max(2.0, lastRadii[u] + spareFlare);
        spareRow[u * 3] = r * Math.cos(theta);
        spareRow[u * 3 + 1] = r * Math.sin(theta);
        spareRow[u * 3 + 2] = topZ;
      }
      ringsXYZ.push(spareRow);
    }

    return {
      segU,
      vesselRingCount,
      ringsXYZ,
      useOrigamiDiagonals: true,
      rimZ,
      topZ,
    };
  }

  // ---------------------------------------------------------------------------
  // SMOOTH LOFT (cross-sections, body twist, legacy modifiers, wall patterns)
  // ---------------------------------------------------------------------------
  const adaptive = computeAdaptiveWallSubdivisions(
    pattern,
    modifiers,
    wetProfile.radialSegments,
    partCount,
    splitMode,
    cs
  );

  const denseSamplesPerSeg =
    patternActive || csActive ? Math.max(20, options?.samplesPerSegment ?? 12) : (options?.samplesPerSegment ?? 12);
  const wallSamples: Vec2[] = sampleProfileCurve(wetProfile.points, denseSamplesPerSeg);
  const rim = wallSamples[wallSamples.length - 1];
  const vesselHeight = Math.max(1, rim[1]);

  let rings: Array<[number, number, number]>;
  if (patternActive || csActive) {
    rings = resampleProfileByArcLength(wallSamples, adaptive.segV);
  } else {
    const baseRings: Vec2[] = [...wallSamples];
    const twistRings = adaptive.segV;
    if (twistRings > 0 && baseRings.length < twistRings) {
      const resampled: Vec2[] = [];
      for (let i = 0; i <= twistRings; i++) {
        const z = (i / twistRings) * vesselHeight;
        let r = wallSamples[0][0];
        for (let j = 0; j < wallSamples.length - 1; j++) {
          if (z >= wallSamples[j][1] && z <= wallSamples[j + 1][1]) {
            const span = wallSamples[j + 1][1] - wallSamples[j][1];
            const t = span > 1e-6 ? (z - wallSamples[j][1]) / span : 0;
            r = wallSamples[j][0] + (wallSamples[j + 1][0] - wallSamples[j][0]) * t;
            break;
          }
        }
        resampled.push([r, z]);
      }
      baseRings.length = 0;
      baseRings.push(...resampled);
    }
    baseRings[0][1] = 0;
    rings = baseRings.map(([r, z]) => [r, z, Math.max(0, Math.min(1, z / vesselHeight))]);
  }

  const segU = patternActive || csActive
    ? adaptive.segU
    : Math.max(
        48,
        Math.min(
          180,
          Math.max(
            modifiers.fluteCount * 8,
            modifiers.facetCount * 6,
            wetProfile.radialSegments
          )
        )
      );

  const radialMulti = splitMode === 'radial' && partCount >= 2;
  const symmetryPeriodU =
    patternActive &&
    pattern &&
    radialMulti &&
    pattern.alignToMouldParts &&
    pattern.type === 'hammered'
      ? Math.max(1, Math.round(Math.max(4, Math.round(pattern.radialRepeats)) / partCount))
      : undefined;

  const midSampleIdx = Math.floor(rings.length * 0.5);
  const midRadiusMm = Math.max(12, rings[midSampleIdx][0]);

  const ringsXYZ: Float32Array[] = [];
  const rimRadii = new Float64Array(segU);

  for (let v = 0; v < rings.length; v++) {
    const [baseR, z, vArcNorm] = rings[v];
    const tH = Math.max(0, Math.min(1, z / vesselHeight));
    const twistRad = evaluateBodyTwistRad(vArcNorm, cs);
    const row = new Float32Array(segU * 3);

    for (let u = 0; u < segU; u++) {
      const theta = (u / segU) * Math.PI * 2;
      const thetaLocal = theta - twistRad - csRotRad;

      let r = baseR;
      if (modifiers.enabled) {
        r = evaluateModifiedRadius(baseR, tH, theta, modifiers);
      }
      if (cs && cs.shape !== 'circle') {
        r *= evaluateCrossSectionScale(thetaLocal, cs);
      }

      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      if (patternActive && pattern) {
        // Guardrail: pass physical wet-scaled surface coordinates (mm) for true circular concentric ripples
        r += evaluateWallPatternDisplacementMm(theta, z, vArcNorm, pattern, {
          partCount,
          splitMode,
          partingPlaneAngleDeg,
          shrinkageScale,
          vesselHeightMm: vesselHeight,
          symmetryPeriodU,
          surfaceXMm: r * cosT,
          surfaceYMm: r * sinT,
          midRadiusMm,
          crossSectionRotationRad: csRotRad,
          crossSectionShape: cs?.shape,
        });
      }

      r = Math.max(2.0, r);
      row[u * 3] = r * cosT;
      row[u * 3 + 1] = r * sinT;
      row[u * 3 + 2] = z;

      if (v === rings.length - 1) {
        rimRadii[u] = r;
      }
    }
    ringsXYZ.push(row);
  }

  const vesselRingCount = ringsXYZ.length;
  let topZ = rim[1];

  // Shape-matched slip-well (spare) collar lofting continuously from exact rim contour
  if (totalSpare > 0.05) {
    topZ = rim[1] + totalSpare;
    const matchRimContour = csActive || Boolean(patternActive && pattern && pattern.topFadeMm <= 0.05);
    const circularTopR = computeSpareTopRadius(rim[0], totalSpare, spareTaperDeg);
    const spareRow = new Float32Array(segU * 3);
    for (let u = 0; u < segU; u++) {
      const theta = (u / segU) * Math.PI * 2;
      const r = matchRimContour ? Math.max(2.0, rimRadii[u] + spareFlare) : circularTopR;
      spareRow[u * 3] = r * Math.cos(theta);
      spareRow[u * 3 + 1] = r * Math.sin(theta);
      spareRow[u * 3 + 2] = topZ;
    }
    ringsXYZ.push(spareRow);
  }

  return {
    segU,
    vesselRingCount,
    ringsXYZ,
    useOrigamiDiagonals: false,
    rimZ: rim[1],
    topZ,
  };
}

function buildClosedManifoldFromRings(
  wasm: ManifoldToplevel,
  segU: number,
  ringsXYZ: Float32Array[],
  bottomZ: number,
  topZ: number,
  useOrigamiDiagonals: boolean,
  vesselBandLimit: number
): Manifold {
  const segV = ringsXYZ.length;
  const vertCount = segU * segV + 2;
  const bottomPole = segU * segV;
  const topPole = bottomPole + 1;
  const vertProperties = new Float32Array(vertCount * 3);

  for (let v = 0; v < segV; v++) {
    vertProperties.set(ringsXYZ[v], v * segU * 3);
  }

  vertProperties[bottomPole * 3] = 0;
  vertProperties[bottomPole * 3 + 1] = 0;
  vertProperties[bottomPole * 3 + 2] = bottomZ;

  vertProperties[topPole * 3] = 0;
  vertProperties[topPole * 3 + 1] = 0;
  vertProperties[topPole * 3 + 2] = topZ;

  const triCount = segU * 2 + 2 * segU * (segV - 1);
  const triVerts = new Uint32Array(triCount * 3);
  let tPtr = 0;

  // Bottom cap fan (outward normal -Z)
  for (let u = 0; u < segU; u++) {
    const next = (u + 1) % segU;
    triVerts[tPtr++] = bottomPole;
    triVerts[tPtr++] = next;
    triVerts[tPtr++] = u;
  }

  // Side quads (outward CCW normal)
  for (let v = 0; v < segV - 1; v++) {
    const row0 = v * segU;
    const row1 = (v + 1) * segU;
    const chooseShortDiag = useOrigamiDiagonals && v < vesselBandLimit;

    for (let u = 0; u < segU; u++) {
      const next = (u + 1) % segU;
      const a = row0 + u;
      const b = row0 + next;
      const c = row1 + next;
      const d = row1 + u;

      if (chooseShortDiag) {
        const a3 = a * 3;
        const b3 = b * 3;
        const c3 = c * 3;
        const d3 = d * 3;
        const dAC2 =
          (vertProperties[a3] - vertProperties[c3]) ** 2 +
          (vertProperties[a3 + 1] - vertProperties[c3 + 1]) ** 2 +
          (vertProperties[a3 + 2] - vertProperties[c3 + 2]) ** 2;
        const dBD2 =
          (vertProperties[b3] - vertProperties[d3]) ** 2 +
          (vertProperties[b3 + 1] - vertProperties[d3 + 1]) ** 2 +
          (vertProperties[b3 + 2] - vertProperties[d3 + 2]) ** 2;

        if (dAC2 <= dBD2) {
          triVerts[tPtr++] = a;
          triVerts[tPtr++] = b;
          triVerts[tPtr++] = c;
          triVerts[tPtr++] = a;
          triVerts[tPtr++] = c;
          triVerts[tPtr++] = d;
        } else {
          triVerts[tPtr++] = a;
          triVerts[tPtr++] = b;
          triVerts[tPtr++] = d;
          triVerts[tPtr++] = b;
          triVerts[tPtr++] = c;
          triVerts[tPtr++] = d;
        }
      } else {
        triVerts[tPtr++] = a;
        triVerts[tPtr++] = b;
        triVerts[tPtr++] = c;
        triVerts[tPtr++] = a;
        triVerts[tPtr++] = c;
        triVerts[tPtr++] = d;
      }
    }
  }

  // Top cap fan (outward normal +Z)
  const topRow = (segV - 1) * segU;
  for (let u = 0; u < segU; u++) {
    const next = (u + 1) % segU;
    triVerts[tPtr++] = topPole;
    triVerts[tPtr++] = topRow + u;
    triVerts[tPtr++] = topRow + next;
  }

  const mesh = new wasm.Mesh({ numProp: 3, vertProperties, triVerts });
  return new wasm.Manifold(mesh);
}

/**
 * Builds a guaranteed-watertight closed Z-up Manifold for a revolved profile with
 * cross-section shapes, full-body twist, origami crystal loft, wall patterns / heightmaps,
 * fade masks, seam feathering, and shape-matched tapered slip-well collar.
 */
export function buildModifiedLatheManifold(
  wasm: ManifoldToplevel,
  wetProfile: ProfileCurve,
  modifiers: SurfaceModifiers,
  options?: ModifiedLatheOptions
): Manifold {
  const grid = buildModifiedRingGrid(wetProfile, modifiers, options);
  return buildClosedManifoldFromRings(
    wasm,
    grid.segU,
    grid.ringsXYZ,
    0,
    grid.topZ,
    grid.useOrigamiDiagonals,
    grid.vesselRingCount - 1
  );
}

/**
 * Builds the standalone translucent slip-well (spare) collar Manifold matching the
 * exact rim contour of a modified lathe vessel (squircle, oval, origami polygon, or full-bleed pattern).
 */
export function buildModifiedSpareManifold(
  wasm: ManifoldToplevel,
  wetProfile: ProfileCurve,
  modifiers: SurfaceModifiers,
  options?: ModifiedLatheOptions
): Manifold | null {
  const spareH = Math.max(0, options?.spareHeightMm ?? 0);
  if (spareH <= 0.5) return null;
  const grid = buildModifiedRingGrid(wetProfile, modifiers, options);
  if (grid.ringsXYZ.length <= grid.vesselRingCount) return null;
  const rimRow = grid.ringsXYZ[grid.vesselRingCount - 1];
  const topRow = grid.ringsXYZ[grid.ringsXYZ.length - 1];
  return buildClosedManifoldFromRings(
    wasm,
    grid.segU,
    [rimRow, topRow],
    grid.rimZ,
    grid.topZ,
    false,
    0
  );
}
