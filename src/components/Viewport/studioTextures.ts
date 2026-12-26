import * as THREE from 'three';

export type VesselFinish = 'terracotta' | 'stoneware' | 'celadon' | 'porcelain';

export interface VesselFinishOption {
  id: VesselFinish;
  label: string;
  swatchStyle: string;
}

export const VESSEL_FINISH_OPTIONS: VesselFinishOption[] = [
  {
    id: 'terracotta',
    label: 'Raw Terracotta',
    swatchStyle: 'radial-gradient(circle at 35% 32%, #D97A5C, #B95436 72%, #8F3E26)',
  },
  {
    id: 'stoneware',
    label: 'Speckled Stoneware',
    swatchStyle:
      'radial-gradient(circle at 32% 30%, #EBE2D3, #D2C3AE 75%, #B8A68E), radial-gradient(circle at 60% 60%, #3E332B 1px, transparent 1.5px)',
  },
  {
    id: 'celadon',
    label: 'Celadon Glaze',
    swatchStyle: 'radial-gradient(circle at 30% 26%, #B4CDC0, #7EA191 65%, #58786A)',
  },
  {
    id: 'porcelain',
    label: 'Bone Porcelain',
    swatchStyle: 'radial-gradient(circle at 32% 28%, #FFFFFF, #F1EBE0 72%, #DDD3C3)',
  },
];

interface ProceduralTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

let terracottaCache: ProceduralTextureSet | null = null;
let stonewareCache: ProceduralTextureSet | null = null;
let plasterCache: ProceduralTextureSet | null = null;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeat = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates clean triplanar / box-projected UV coordinates for UV-free meshes
 * (imported STLs, manifold-3d booleans, and non-indexed lathe geometry) so
 * procedural canvas maps, bumpMaps, and roughnessMaps render crisply on every face.
 */
export function ensureBoxProjectedUVs(
  geometry: THREE.BufferGeometry,
  tileSizeMm = 75
): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  if (!posAttr || !normAttr) return geometry;

  const vertCount = posAttr.count;
  const uvs = new Float32Array(vertCount * 2);
  const invScale = 1 / Math.max(1e-3, tileSizeMm);

  for (let i = 0; i < vertCount; i += 3) {
    // Average face normal for crisp projection across each triangle
    const nx = Math.abs(
      (normAttr.getX(i) + normAttr.getX(i + 1) + normAttr.getX(i + 2)) / 3
    );
    const ny = Math.abs(
      (normAttr.getY(i) + normAttr.getY(i + 1) + normAttr.getY(i + 2)) / 3
    );
    const nz = Math.abs(
      (normAttr.getZ(i) + normAttr.getZ(i + 1) + normAttr.getZ(i + 2)) / 3
    );

    const end = Math.min(i + 3, vertCount);
    if (ny >= nx && ny >= nz) {
      // Top / bottom faces: project onto XZ
      for (let v = i; v < end; v++) {
        uvs[v * 2] = posAttr.getX(v) * invScale;
        uvs[v * 2 + 1] = posAttr.getZ(v) * invScale;
      }
    } else if (nx >= nz) {
      // Left / right faces: project onto ZY
      for (let v = i; v < end; v++) {
        uvs[v * 2] = posAttr.getZ(v) * invScale;
        uvs[v * 2 + 1] = posAttr.getY(v) * invScale;
      }
    } else {
      // Front / back faces: project onto XY
      for (let v = i; v < end; v++) {
        uvs[v * 2] = posAttr.getX(v) * invScale;
        uvs[v * 2 + 1] = posAttr.getY(v) * invScale;
      }
    }
  }

  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geometry;
}

/**
 * Rich matte bisque terracotta with fine mineral grog and gentle throwing bands.
 */
export function getTerracottaTextures(): ProceduralTextureSet {
  if (terracottaCache) return terracottaCache;

  const size = 512;
  const colorCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  colorCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const rand = mulberry32(4109);

  // Base terracotta fill
  cCtx.fillStyle = '#C46143';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#D9D9D9';
  rCtx.fillRect(0, 0, size, size);

  // Gentle horizontal wheel-thrown striations
  for (let y = 0; y < size; y += 2) {
    const wave = Math.sin(y * 0.14) * 5 + Math.sin(y * 0.43) * 2.5 + (rand() - 0.5) * 4;
    const tone = Math.round(wave);
    cCtx.fillStyle =
      tone >= 0 ? `rgba(232, 148, 114, ${(tone / 95).toFixed(3)})` : `rgba(110, 42, 26, ${(-tone / 95).toFixed(3)})`;
    cCtx.fillRect(0, y, size, 2);

    const bVal = Math.max(0, Math.min(255, Math.round(128 + wave * 3.2)));
    bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
    bCtx.fillRect(0, y, size, 2);
  }

  // Fine mineral clay grog & subtle iron specks
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.5 + rand() * 1.4;
    const roll = rand();
    if (roll > 0.86) {
      cCtx.fillStyle = `rgba(92, 36, 24, ${(0.22 + rand() * 0.3).toFixed(2)})`;
      bCtx.fillStyle = 'rgba(72, 72, 72, 0.55)';
      rCtx.fillStyle = 'rgba(240, 240, 240, 0.45)';
    } else if (roll < 0.25) {
      cCtx.fillStyle = `rgba(235, 174, 142, ${(0.16 + rand() * 0.22).toFixed(2)})`;
      bCtx.fillStyle = 'rgba(175, 175, 175, 0.45)';
      rCtx.fillStyle = 'rgba(195, 195, 195, 0.35)';
    } else {
      cCtx.fillStyle = `rgba(155, 68, 44, ${(0.10 + rand() * 0.14).toFixed(2)})`;
      bCtx.fillStyle = 'rgba(110, 110, 110, 0.3)';
      rCtx.fillStyle = 'rgba(215, 215, 215, 0.25)';
    }
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();

    bCtx.beginPath();
    bCtx.arc(x, y, r, 0, Math.PI * 2);
    bCtx.fill();

    rCtx.beginPath();
    rCtx.arc(x, y, r, 0, Math.PI * 2);
    rCtx.fill();
  }

  terracottaCache = {
    map: finalizeTexture(colorCanvas, true),
    bumpMap: finalizeTexture(bumpCanvas, false),
    roughnessMap: finalizeTexture(roughCanvas, false),
  };
  return terracottaCache;
}

/**
 * Warm buff stoneware with organic banding and dense iron-manganese mineral speckles.
 */
export function getStonewareTextures(): ProceduralTextureSet {
  if (stonewareCache) return stonewareCache;

  const size = 512;
  const colorCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  colorCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const rand = mulberry32(8831);

  cCtx.fillStyle = '#D9CCBA';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#C9C9C9';
  rCtx.fillRect(0, 0, size, size);

  // Warm wheel-thrown banding
  for (let y = 0; y < size; y += 2) {
    const wave = Math.sin(y * 0.09) * 4 + Math.sin(y * 0.31) * 2.2 + (rand() - 0.5) * 3.5;
    cCtx.fillStyle =
      wave >= 0
        ? `rgba(246, 239, 227, ${(wave / 70).toFixed(3)})`
        : `rgba(148, 128, 105, ${(-wave / 75).toFixed(3)})`;
    cCtx.fillRect(0, y, size, 2);

    const bVal = Math.max(0, Math.min(255, Math.round(128 + wave * 2.8)));
    bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
    bCtx.fillRect(0, y, size, 2);
  }

  // Fine mineral grain wash
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.4 + rand() * 1.1;
    cCtx.fillStyle =
      rand() > 0.5 ? 'rgba(130, 114, 96, 0.14)' : 'rgba(245, 238, 228, 0.18)';
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();
  }

  // Iconic iron-manganese dark speckles with subtle warm bleed halos
  for (let i = 0; i < 950; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.7 + Math.pow(rand(), 2.2) * 2.6;

    // Warm bleed halo
    const halo = cCtx.createRadialGradient(x, y, r * 0.3, x, y, r * 2.4);
    halo.addColorStop(0, 'rgba(98, 72, 50, 0.32)');
    halo.addColorStop(1, 'rgba(98, 72, 50, 0)');
    cCtx.fillStyle = halo;
    cCtx.beginPath();
    cCtx.arc(x, y, r * 2.4, 0, Math.PI * 2);
    cCtx.fill();

    // Crisp mineral fleck
    cCtx.fillStyle = rand() > 0.3 ? '#3A3028' : '#655142';
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();

    // Tiny recessed speck in bump / slightly glossier iron pin
    bCtx.fillStyle = 'rgba(70, 70, 70, 0.65)';
    bCtx.beginPath();
    bCtx.arc(x, y, r * 0.9, 0, Math.PI * 2);
    bCtx.fill();

    rCtx.fillStyle = 'rgba(115, 115, 115, 0.6)';
    rCtx.beginPath();
    rCtx.arc(x, y, r, 0, Math.PI * 2);
    rCtx.fill();
  }

  stonewareCache = {
    map: finalizeTexture(colorCanvas, true),
    bumpMap: finalizeTexture(bumpCanvas, false),
    roughnessMap: finalizeTexture(roughCanvas, false),
  };
  return stonewareCache;
}

/**
 * Fine-pore chalky gypsum plaster texture so mould pieces read as matte studio plaster.
 */
export function getPlasterTextures(): ProceduralTextureSet {
  if (plasterCache) return plasterCache;

  const size = 512;
  const colorCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  colorCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const rand = mulberry32(2047);

  cCtx.fillStyle = '#F4F0E8';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#848484';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#EBEBEB';
  rCtx.fillRect(0, 0, size, size);

  // Soft cloudy chalk variation
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 10 + rand() * 34;
    const light = rand() > 0.5;
    cCtx.fillStyle = light
      ? `rgba(255, 253, 249, ${(0.05 + rand() * 0.08).toFixed(3)})`
      : `rgba(204, 195, 180, ${(0.04 + rand() * 0.07).toFixed(3)})`;
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();
  }

  // Tiny gypsum micro-pores
  for (let i = 0; i < 5200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.4 + Math.pow(rand(), 2.8) * 1.6;
    const dark = rand() > 0.35;
    if (dark) {
      cCtx.fillStyle = `rgba(176, 166, 152, ${(0.12 + rand() * 0.2).toFixed(2)})`;
      bCtx.fillStyle = 'rgba(72, 72, 72, 0.55)';
      rCtx.fillStyle = 'rgba(250, 250, 250, 0.5)';
    } else {
      cCtx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      bCtx.fillStyle = 'rgba(165, 165, 165, 0.35)';
      rCtx.fillStyle = 'rgba(225, 225, 225, 0.4)';
    }
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();

    bCtx.beginPath();
    bCtx.arc(x, y, r, 0, Math.PI * 2);
    bCtx.fill();

    rCtx.beginPath();
    rCtx.arc(x, y, r, 0, Math.PI * 2);
    rCtx.fill();
  }

  plasterCache = {
    map: finalizeTexture(colorCanvas, true),
    bumpMap: finalizeTexture(bumpCanvas, false),
    roughnessMap: finalizeTexture(roughCanvas, false),
  };
  return plasterCache;
}

/**
 * Creates a MeshStandardMaterial that blends `map` and `roughnessMap` across
 * seamless **object-space** triplanar planes (`transformed` and `normalize(objectNormal)`).
 * Speckles and plaster grain remain locked to each mesh surface during both camera orbit
 * and Explode animations, with zero 45° diagonal box-projection seams.
 */
export function createTriplanarStandardMaterial(options: {
  color?: string;
  map: THREE.Texture;
  roughnessMap: THREE.Texture;
  roughness: number;
  metalness: number;
  envMapIntensity: number;
  tileSizeMm: number;
  wireframe?: boolean;
}): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: options.color ?? '#FFFFFF',
    map: options.wireframe ? undefined : options.map,
    roughnessMap: options.wireframe ? undefined : options.roughnessMap,
    roughness: options.roughness,
    metalness: options.metalness,
    envMapIntensity: options.envMapIntensity,
    wireframe: Boolean(options.wireframe),
  });

  if (options.wireframe) {
    return mat;
  }

  const tileScale = Math.max(1, options.tileSizeMm);
  mat.customProgramCacheKey = () => `slipcast-triplanar-obj-v1`;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTriScale = { value: tileScale };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTriPos;
varying vec3 vTriNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vTriPos = transformed;
vTriNormal = normalize(objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTriScale;
varying vec3 vTriPos;
varying vec3 vTriNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec3 _triW = pow(abs(normalize(vTriNormal)), vec3(4.0));
  _triW /= max(_triW.x + _triW.y + _triW.z, 1e-4);
  vec4 _triCx = texture2D(map, vTriPos.zy / uTriScale);
  vec4 _triCy = texture2D(map, vTriPos.xz / uTriScale);
  vec4 _triCz = texture2D(map, vTriPos.xy / uTriScale);
  vec4 sampledDiffuseColor = _triCx * _triW.x + _triCy * _triW.y + _triCz * _triW.z;
  diffuseColor *= sampledDiffuseColor;
#endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec3 _triRW = pow(abs(normalize(vTriNormal)), vec3(4.0));
  _triRW /= max(_triRW.x + _triRW.y + _triRW.z, 1e-4);
  vec4 _triRx = texture2D(roughnessMap, vTriPos.zy / uTriScale);
  vec4 _triRy = texture2D(roughnessMap, vTriPos.xz / uTriScale);
  vec4 _triRz = texture2D(roughnessMap, vTriPos.xy / uTriScale);
  vec4 texelRoughness = _triRx * _triRW.x + _triRy * _triRW.y + _triRz * _triRW.z;
  roughnessFactor *= texelRoughness.g;
#endif`
      );
  };

  mat.needsUpdate = true;
  return mat;
}
