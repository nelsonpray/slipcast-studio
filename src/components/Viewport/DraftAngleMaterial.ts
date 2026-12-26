import * as THREE from 'three';

export interface DraftAngleMaterialOptions {
  /** Normalized pull direction in Y-up Three.js coordinates for THIS specific piece. */
  pullDirectionYUp: [number, number, number];
  /** Angle (degrees) separating Tight (amber) from Clear (emerald). Default 3°. */
  tightAngleDeg?: number;
  /**
   * +1.0 for positive vessel surfaces (draft measured from outward normal).
   * -1.0 for negative mould cavity surfaces (cavity normal opposes vessel normal).
   */
  normalSign?: 1 | -1;
  /** Optional plaster neutral color for outer non-contact faces (aSurfaceMask < 0.5). */
  neutralColor?: string;
}

const VERTEX_SHADER = /* glsl */ `
  attribute float aSurfaceMask;

  varying vec3 vObjNormal;
  varying vec3 vWorldNormal;
  varying float vSurfaceMask;

  void main() {
    vObjNormal = normalize(normal);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vSurfaceMask = aSurfaceMask;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uPullDir;
  uniform float uTightAngleRad;
  uniform float uNormalSign;
  uniform vec3 uNeutralColor;
  uniform vec3 uCatchColor;
  uniform vec3 uTightColor;
  uniform vec3 uClearColor;

  varying vec3 vObjNormal;
  varying vec3 vWorldNormal;
  varying float vSurfaceMask;

  void main() {
    vec3 nObj = normalize(vObjNormal);
    vec3 pull = normalize(uPullDir);

    // Subtle studio lighting so curvature, seams, and keys remain legible
    vec3 wn = normalize(vWorldNormal);
    vec3 keyDir = normalize(vec3(0.55, 0.85, 0.45));
    vec3 fillDir = normalize(vec3(-0.6, 0.35, -0.5));
    float keyLight = max(dot(wn, keyDir), 0.0);
    float fillLight = max(dot(wn, fillDir), 0.0);
    float shade = 0.48 + 0.40 * keyLight + 0.16 * fillLight;

    if (vSurfaceMask < 0.5) {
      gl_FragColor = vec4(uNeutralColor * shade, 1.0);
      return;
    }

    float sinAlpha = clamp(dot(nObj * uNormalSign, pull), -1.0, 1.0);
    float alpha = asin(sinAlpha);

    vec3 bandColor;
    if (alpha < -0.002) {
      // Catch / Undercut (Red)
      bandColor = uCatchColor;
    } else if (alpha < uTightAngleRad) {
      // Tight draft (Amber)
      bandColor = uTightColor;
    } else {
      // Clear release (Emerald)
      bandColor = uClearColor;
    }

    gl_FragColor = vec4(bandColor * shade, 1.0);
  }
`;

/**
 * Creates a 3-band draft-angle ShaderMaterial evaluated against a single piece's pull vector.
 * - Red: alpha < 0° (catch / undercut)
 * - Amber: 0° <= alpha < tightAngleDeg (tight)
 * - Emerald: alpha >= tightAngleDeg (clear)
 * - Neutral plaster: outer non-contact faces where aSurfaceMask < 0.5
 */
export function createDraftAngleMaterial(options: DraftAngleMaterialOptions): THREE.ShaderMaterial {
  const pull = new THREE.Vector3(...options.pullDirectionYUp).normalize();
  const tightRad = ((options.tightAngleDeg ?? 3) * Math.PI) / 180;

  return new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uPullDir: { value: pull },
      uTightAngleRad: { value: tightRad },
      uNormalSign: { value: options.normalSign ?? -1 },
      uNeutralColor: { value: new THREE.Color(options.neutralColor ?? '#d6d0c4') },
      uCatchColor: { value: new THREE.Color('#ef4444') },
      uTightColor: { value: new THREE.Color('#f59e0b') },
      uClearColor: { value: new THREE.Color('#10b981') },
    },
    side: THREE.FrontSide,
  });
}
