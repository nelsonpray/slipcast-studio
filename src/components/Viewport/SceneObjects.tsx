import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { packItemsOntoPlates } from '../../geometry/bedPacking';
import { groundMeshZUp, rotateMeshZ90 } from '../../geometry/exporters';
import {
  rawMeshZUpToBufferGeometry,
  rawMeshZUpToBufferGeometryWithMask,
} from '../../kernel/coords';
import type { StudioTheme } from '../../state/useStudioTheme';
import type {
  GeneratedCasePiece,
  GeneratedMouldPiece,
  ProjectState,
  RawMeshZUp,
  StudioBuildResult,
} from '../../types/project';
import { createDraftAngleMaterial } from './DraftAngleMaterial';
import {
  createTriplanarStandardMaterial,
  ensureBoxProjectedUVs,
  getPlasterTextures,
  getStonewareTextures,
  getTerracottaTextures,
  type VesselFinish,
} from './studioTextures';

interface SceneObjectsProps {
  state: ProjectState;
  result: StudioBuildResult | null;
  theme: StudioTheme;
  vesselFinish: VesselFinish;
}

// Warm matte gypsum plaster tonal variations
const PLASTER_COLORS = ['#F6F2EA', '#EFEAE0', '#E9E3D8', '#F8F4ED', '#ECE6DB', '#F1ECE3'];

/**
 * Builds a non-indexed Y-up BufferGeometry with crease-angle vertex normals
 * (default 38°) using a flat CSR vertex-to-triangle adjacency table.
 * Applied strictly to the vessel preview mesh so curved/patterned walls shade
 * smoothly while sharp ~90° rims and foot rings stay crisp without dark bleed.
 */
function buildCreaseAngleVesselGeometry(
  raw: RawMeshZUp,
  creaseAngleDeg = 38
): THREE.BufferGeometry {
  const pos = raw.positions;
  const idx = raw.indices;
  const vertCount = Math.floor(pos.length / 3);
  const triCount = Math.floor(idx.length / 3);

  const cosThreshold = Math.cos((creaseAngleDeg * Math.PI) / 180);

  // Per-triangle area-weighted and unit normals in Y-up: (x, y, z)_ZUp -> (x, z, -y)_YUp
  const faceWx = new Float32Array(triCount);
  const faceWy = new Float32Array(triCount);
  const faceWz = new Float32Array(triCount);
  const faceUx = new Float32Array(triCount);
  const faceUy = new Float32Array(triCount);
  const faceUz = new Float32Array(triCount);

  const counts = new Uint32Array(vertCount);

  for (let t = 0; t < triCount; t++) {
    const aIdx = idx[t * 3];
    const bIdx = idx[t * 3 + 1];
    const cIdx = idx[t * 3 + 2];
    counts[aIdx]++;
    counts[bIdx]++;
    counts[cIdx]++;

    const i0 = aIdx * 3;
    const i1 = bIdx * 3;
    const i2 = cIdx * 3;

    const ax = pos[i1] - pos[i0];
    const ay = pos[i1 + 1] - pos[i0 + 1];
    const az = pos[i1 + 2] - pos[i0 + 2];
    const bx = pos[i2] - pos[i0];
    const by = pos[i2 + 1] - pos[i0 + 1];
    const bz = pos[i2 + 2] - pos[i0 + 2];

    // Cross product in Z-up, then map (nx, ny, nz) -> (nx, nz, -ny)
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;

    const wx = nx;
    const wy = nz;
    const wz = -ny;

    faceWx[t] = wx;
    faceWy[t] = wy;
    faceWz[t] = wz;

    const len = Math.hypot(wx, wy, wz);
    if (len > 1e-12) {
      const inv = 1 / len;
      faceUx[t] = wx * inv;
      faceUy[t] = wy * inv;
      faceUz[t] = wz * inv;
    }
  }

  // Flat CSR vertex -> triangle adjacency table
  const offsets = new Uint32Array(vertCount + 1);
  for (let v = 0; v < vertCount; v++) {
    offsets[v + 1] = offsets[v] + counts[v];
  }
  const cursor = new Uint32Array(offsets.subarray(0, vertCount));
  const adjTris = new Uint32Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const tBase = t * 3;
    for (let c = 0; c < 3; c++) {
      const v = idx[tBase + c];
      adjTris[cursor[v]++] = t;
    }
  }

  const outPositions = new Float32Array(triCount * 9);
  const outNormals = new Float32Array(triCount * 9);

  for (let t = 0; t < triCount; t++) {
    const ux0 = faceUx[t];
    const uy0 = faceUy[t];
    const uz0 = faceUz[t];
    const tBase = t * 3;
    const vBase = t * 9;

    for (let c = 0; c < 3; c++) {
      const v = idx[tBase + c];
      const pPtr = v * 3;
      const dst = vBase + c * 3;

      outPositions[dst] = pos[pPtr];
      outPositions[dst + 1] = pos[pPtr + 2];
      outPositions[dst + 2] = -pos[pPtr + 1];

      let sx = 0;
      let sy = 0;
      let sz = 0;
      const start = offsets[v];
      const end = offsets[v + 1];
      for (let p = start; p < end; p++) {
        const t2 = adjTris[p];
        const dot = ux0 * faceUx[t2] + uy0 * faceUy[t2] + uz0 * faceUz[t2];
        if (dot >= cosThreshold) {
          sx += faceWx[t2];
          sy += faceWy[t2];
          sz += faceWz[t2];
        }
      }

      const slen = Math.hypot(sx, sy, sz);
      if (slen > 1e-12) {
        const inv = 1 / slen;
        outNormals[dst] = sx * inv;
        outNormals[dst + 1] = sy * inv;
        outNormals[dst + 2] = sz * inv;
      } else {
        outNormals[dst] = ux0;
        outNormals[dst + 1] = uy0;
        outNormals[dst + 2] = uz0;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(outPositions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

// Tasteful muted studio filament palette (reads crisply on both Daylight & Kiln Dusk)
function caseRoleMaterial(
  role: GeneratedCasePiece['role'],
  group: GeneratedCasePiece['group'],
  wasDovetailSplit: boolean
): { color: string; roughness: number; metalness: number } {
  if (wasDovetailSplit) return { color: '#C28236', roughness: 0.54, metalness: 0.05 };
  if (role === 'c-clip') return { color: '#2B2F37', roughness: 0.52, metalness: 0.08 };
  if (role === 'inner-master' || role === 'planar-plate') {
    return { color: '#BA6548', roughness: 0.58, metalness: 0.04 };
  }
  if (role === 'planar-cottle') {
    return group === 'planar-half-a'
      ? { color: '#4E728E', roughness: 0.52, metalness: 0.05 }
      : { color: '#64708C', roughness: 0.52, metalness: 0.05 };
  }
  if (role === 'parting-rail') return { color: '#4B7D8E', roughness: 0.5, metalness: 0.06 };
  if (role === 'floor' || role === 'base-floor') {
    return { color: '#494E57', roughness: 0.62, metalness: 0.04 };
  }
  if (group === 'base-case') return { color: '#64708C', roughness: 0.52, metalness: 0.05 };
  return { color: '#4E728E', roughness: 0.52, metalness: 0.05 };
}

function MouldPieceMesh({
  piece,
  showDraft,
  tightDraftDeg,
  wireframe,
  explodeMm,
  colorIndex,
  theme,
}: {
  piece: GeneratedMouldPiece;
  showDraft: boolean;
  tightDraftDeg: number;
  wireframe: boolean;
  explodeMm: number;
  colorIndex: number;
  theme: StudioTheme;
}) {
  const geometry = useMemo(() => {
    const geo = rawMeshZUpToBufferGeometryWithMask(piece.rawMeshZUp, piece.surfaceMask);
    // Generate box-projected UVs so procedural chalky plaster textures render on boolean meshes
    return ensureBoxProjectedUVs(geo, 80);
  }, [piece.rawMeshZUp, piece.surfaceMask]);

  const plasterTex = useMemo(() => getPlasterTextures(), []);
  const plasterColor = PLASTER_COLORS[colorIndex % PLASTER_COLORS.length];

  const plasterMaterial = useMemo(
    () =>
      createTriplanarStandardMaterial({
        color: plasterColor,
        map: plasterTex.map,
        roughnessMap: plasterTex.roughnessMap,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: theme === 'light' ? 0.34 : 0.42,
        tileSizeMm: 85,
        wireframe,
      }),
    [plasterColor, plasterTex, theme, wireframe]
  );

  const draftMaterial = useMemo(
    () =>
      createDraftAngleMaterial({
        pullDirectionYUp: piece.pullDirectionYUp,
        tightAngleDeg: tightDraftDeg,
        normalSign: -1,
        neutralColor: theme === 'light' ? '#F2EDE4' : '#E5E1D8',
      }),
    [piece.pullDirectionYUp, tightDraftDeg, theme]
  );

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  useEffect(() => {
    return () => {
      plasterMaterial.dispose();
    };
  }, [plasterMaterial]);

  useEffect(() => {
    return () => {
      draftMaterial.dispose();
    };
  }, [draftMaterial]);

  const offset: [number, number, number] = [
    piece.pullDirectionYUp[0] * explodeMm,
    piece.pullDirectionYUp[1] * explodeMm,
    piece.pullDirectionYUp[2] * explodeMm,
  ];

  const baseLift = piece.role === 'base' ? 0 : explodeMm * 0.2;

  return (
    <mesh
      geometry={geometry}
      position={[offset[0], offset[1] + baseLift, offset[2]]}
      castShadow
      receiveShadow
      material={showDraft && !wireframe ? draftMaterial : plasterMaterial}
    />
  );
}

function CasePieceMesh({
  mesh,
  position,
  mat,
  wireframe,
}: {
  mesh: RawMeshZUp;
  position: [number, number, number];
  mat: { color: string; roughness: number; metalness: number };
  wireframe: boolean;
}) {
  const geometry = useMemo(() => rawMeshZUpToBufferGeometry(mesh), [mesh]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <mesh geometry={geometry} position={position} castShadow receiveShadow>
      <meshStandardMaterial
        color={mat.color}
        roughness={mat.roughness}
        metalness={mat.metalness}
        envMapIntensity={0.72}
        wireframe={wireframe}
      />
    </mesh>
  );
}

function VesselFinishMaterial({
  finish,
  wireframe,
}: {
  finish: VesselFinish;
  wireframe: boolean;
}) {
  const terracotta = useMemo(() => getTerracottaTextures(), []);
  const stoneware = useMemo(() => getStonewareTextures(), []);

  const triMaterial = useMemo(() => {
    if (finish === 'stoneware') {
      return createTriplanarStandardMaterial({
        map: stoneware.map,
        roughnessMap: stoneware.roughnessMap,
        roughness: 0.78,
        metalness: 0.02,
        envMapIntensity: 0.58,
        tileSizeMm: 75,
        wireframe,
      });
    }
    if (finish === 'terracotta') {
      return createTriplanarStandardMaterial({
        map: terracotta.map,
        roughnessMap: terracotta.roughnessMap,
        roughness: 0.86,
        metalness: 0.01,
        envMapIntensity: 0.52,
        tileSizeMm: 75,
        wireframe,
      });
    }
    return null;
  }, [finish, stoneware, terracotta, wireframe]);

  useEffect(() => {
    return () => {
      triMaterial?.dispose();
    };
  }, [triMaterial]);

  if (finish === 'celadon') {
    return (
      <meshPhysicalMaterial
        color="#86A797"
        roughness={0.16}
        metalness={0.02}
        clearcoat={0.92}
        clearcoatRoughness={0.12}
        envMapIntensity={1.15}
        wireframe={wireframe}
      />
    );
  }

  if (finish === 'porcelain') {
    return (
      <meshPhysicalMaterial
        color="#F5F0E8"
        roughness={0.32}
        metalness={0.0}
        clearcoat={0.24}
        clearcoatRoughness={0.32}
        envMapIntensity={0.72}
        wireframe={wireframe}
      />
    );
  }

  return triMaterial ? <primitive object={triMaterial} attach="material" /> : null;
}

function PrinterBedOverlay({
  bedWidthMm,
  bedDepthMm,
  usableWidthMm,
  usableDepthMm,
  theme,
}: {
  bedWidthMm: number;
  bedDepthMm: number;
  usableWidthMm: number;
  usableDepthMm: number;
  theme: StudioTheme;
}) {
  const outerGeo = useMemo(() => {
    const hx = bedWidthMm / 2;
    const hy = bedDepthMm / 2;
    return new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-hx, 0.2, -hy),
      new THREE.Vector3(hx, 0.2, -hy),
      new THREE.Vector3(hx, 0.2, hy),
      new THREE.Vector3(-hx, 0.2, hy),
      new THREE.Vector3(-hx, 0.2, -hy),
    ]);
  }, [bedWidthMm, bedDepthMm]);

  const usableGeo = useMemo(() => {
    const hx = usableWidthMm / 2;
    const hy = usableDepthMm / 2;
    return new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-hx, 0.25, -hy),
      new THREE.Vector3(hx, 0.25, -hy),
      new THREE.Vector3(hx, 0.25, hy),
      new THREE.Vector3(-hx, 0.25, hy),
      new THREE.Vector3(-hx, 0.25, -hy),
    ]);
  }, [usableWidthMm, usableDepthMm]);

  useEffect(() => {
    return () => {
      outerGeo.dispose();
      usableGeo.dispose();
    };
  }, [outerGeo, usableGeo]);

  return (
    <group>
      <lineLoop geometry={outerGeo}>
        <lineBasicMaterial
          color={theme === 'light' ? '#6E655D' : '#8A8178'}
          transparent
          opacity={theme === 'light' ? 0.58 : 0.65}
        />
      </lineLoop>
      <lineLoop geometry={usableGeo}>
        <lineBasicMaterial
          color={theme === 'light' ? '#4F7366' : '#6E9C8B'}
          transparent
          opacity={0.72}
        />
      </lineLoop>
    </group>
  );
}

function PartingPlaneGizmo({
  angleDeg,
  offsetMm,
  heightMm,
  spanMm,
  theme,
}: {
  angleDeg: number;
  offsetMm: number;
  heightMm: number;
  spanMm: number;
  theme: StudioTheme;
}) {
  const rotY = (angleDeg * Math.PI) / 180;
  return (
    <group rotation={[0, rotY, 0]}>
      <mesh position={[0, heightMm * 0.5, -offsetMm]}>
        <planeGeometry args={[spanMm, heightMm + 16]} />
        <meshBasicMaterial
          color={theme === 'light' ? '#3B6B8A' : '#93B7D4'}
          transparent
          opacity={theme === 'light' ? 0.14 : 0.12}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

export function SceneObjects({ state, result, theme, vesselFinish }: SceneObjectsProps) {
  const vesselGeo = useMemo(() => {
    if (!result) return null;
    const geo = buildCreaseAngleVesselGeometry(result.vessel.rawMeshZUp, 38);
    // Box-project UVs so procedural clay textures work identically on lathe AND imported STLs
    return ensureBoxProjectedUVs(geo, 75);
  }, [result]);

  const spareGeo = useMemo(() => {
    if (!result?.vessel.spareMeshZUp) return null;
    return rawMeshZUpToBufferGeometry(result.vessel.spareMeshZUp);
  }, [result]);

  useEffect(() => {
    return () => {
      vesselGeo?.dispose();
    };
  }, [vesselGeo]);

  useEffect(() => {
    return () => {
      spareGeo?.dispose();
    };
  }, [spareGeo]);

  // Compute Plate 1 2D packing preview for Case Print Bed mode
  const plate1Preview = useMemo(() => {
    if (!result) return [];
    const bedW = result.casing.bedPresetMm;
    const bedD = result.casing.bedDepthMm ?? bedW;
    const plates = packItemsOntoPlates(
      result.casing.pieces.map((p) => ({
        id: p.id,
        name: p.name,
        widthMm: p.printFootprintMm[0],
        depthMm: p.printFootprintMm[1],
        heightMm: p.printFootprintMm[2],
      })),
      { bedWidthMm: bedW, bedDepthMm: bedD, marginMm: 6, gapMm: 8, allowRotate90: true }
    );
    const p1 = plates[0];
    if (!p1) return [];
    const byId = new Map(result.casing.pieces.map((p) => [p.id, p]));
    return p1.placements.map((pl) => {
      const piece = byId.get(pl.id)!;
      const oriented = pl.rotated90
        ? groundMeshZUp(rotateMeshZ90(piece.printMeshZUp), true)
        : groundMeshZUp(piece.printMeshZUp, true);
      const cx = pl.centerX - bedW / 2;
      const cy = pl.centerY - bedD / 2;
      return {
        piece,
        mesh: oriented,
        position: [cx, 0, -cy] as [number, number, number],
      };
    });
  }, [result]);

  const showTab =
    state.activeTab === 'export'
      ? state.viewport.exportPreviewGroup
      : state.activeTab;

  if (!result) return null;

  if (showTab === 'shape') {
    const invScale = result.vessel.shrinkageScale > 0 ? 1 / result.vessel.shrinkageScale : 1;
    const shrinkageEnabled =
      state.source?.kind === 'imported_mesh'
        ? Boolean(state.importedMesh?.applyShrinkage)
        : state.profile.applyShrinkage;
    return (
      <group>
        {vesselGeo && (
          <mesh geometry={vesselGeo} castShadow receiveShadow>
            <VesselFinishMaterial
              finish={vesselFinish}
              wireframe={state.viewport.showWireframe}
            />
          </mesh>
        )}

        {vesselGeo && state.viewport.showFiredGhost && shrinkageEnabled && (
          <mesh geometry={vesselGeo} scale={[invScale, invScale, invScale]}>
            <meshBasicMaterial
              color={theme === 'light' ? '#3B352F' : '#EFECE6'}
              wireframe
              transparent
              opacity={theme === 'light' ? 0.24 : 0.22}
            />
          </mesh>
        )}

        {spareGeo && state.viewport.showSpareCollar && state.mould.spareHeightMm > 0.5 && (
          <mesh geometry={spareGeo}>
            <meshStandardMaterial
              color={theme === 'light' ? '#B97A34' : '#D49A5A'}
              roughness={0.48}
              metalness={0.02}
              transparent
              opacity={theme === 'light' ? 0.24 : 0.28}
              depthWrite={false}
            />
          </mesh>
        )}
      </group>
    );
  }

  if (showTab === 'mould') {
    const pp = result.mould.partingPlane;
    return (
      <group position={[0, state.viewport.explodeMm * 0.4, 0]}>
        {result.mould.pieces.map((piece, idx) => (
          <MouldPieceMesh
            key={piece.id}
            piece={piece}
            showDraft={state.viewport.showDraftHeatmap}
            tightDraftDeg={state.mould.tightDraftDeg}
            wireframe={state.viewport.showWireframe}
            explodeMm={state.viewport.explodeMm}
            colorIndex={idx}
            theme={theme}
          />
        ))}
        {pp && (
          <PartingPlaneGizmo
            angleDeg={pp.angleDeg}
            offsetMm={pp.offsetMm}
            heightMm={result.mould.totalHeightMm}
            spanMm={Math.max(180, result.mould.outerRadiusMm * 2.2)}
            theme={theme}
          />
        )}
      </group>
    );
  }

  const bedW = result.casing.bedPresetMm;
  const bedD = result.casing.bedDepthMm ?? bedW;
  const usableW = result.casing.usableBedMm;
  const usableD = result.casing.usableBedDepthMm ?? usableW;

  if (state.viewport.caseViewMode === 'print-bed') {
    return (
      <group>
        <PrinterBedOverlay
          bedWidthMm={bedW}
          bedDepthMm={bedD}
          usableWidthMm={usableW}
          usableDepthMm={usableD}
          theme={theme}
        />
        {plate1Preview.map(({ piece, mesh, position }) => (
          <CasePieceMesh
            key={`bed-${piece.id}`}
            mesh={mesh}
            position={position}
            mat={caseRoleMaterial(piece.role, piece.group, piece.wasDovetailSplit)}
            wireframe={state.viewport.showWireframe}
          />
        ))}
      </group>
    );
  }

  const isPlanarCase = Boolean(result.casing.planarMetadata);
  const caseExplode = state.viewport.caseExplodeMm ?? 0;

  return (
    <group>
      <PrinterBedOverlay
        bedWidthMm={bedW}
        bedDepthMm={bedD}
        usableWidthMm={usableW}
        usableDepthMm={usableD}
        theme={theme}
      />
      <group position={[0, isPlanarCase ? 4.5 : 10, 0]}>
        {result.casing.pieces.map((piece) => {
          const ex = piece.explodeDirYUp ?? [0, 0, 0];
          const pos: [number, number, number] = [
            piece.displayOffsetYUp[0] + ex[0] * caseExplode,
            piece.displayOffsetYUp[1] + ex[1] * caseExplode,
            piece.displayOffsetYUp[2] + ex[2] * caseExplode,
          ];
          return (
            <CasePieceMesh
              key={piece.id}
              mesh={piece.rawMeshZUp}
              position={pos}
              mat={caseRoleMaterial(piece.role, piece.group, piece.wasDovetailSplit)}
              wireframe={state.viewport.showWireframe}
            />
          );
        })}
      </group>
    </group>
  );
}
