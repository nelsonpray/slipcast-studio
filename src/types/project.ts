export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

export type WorkflowTab = 'shape' | 'mould' | 'case' | 'export';

export type ProfilePresetId = 'tumbler' | 'mug' | 'vase' | 'bowl' | 'custom';

export type BedPresetMm = 180 | 220 | 256 | 320 | 340 | 350;

export interface BedPresetOption {
  id: string;
  label: string;
  widthMm: number;
  depthMm: number;
}

export const BED_PRESET_OPTIONS: BedPresetOption[] = [
  { id: '180', label: '180', widthMm: 180, depthMm: 180 },
  { id: '220', label: '220', widthMm: 220, depthMm: 220 },
  { id: '256', label: '256', widthMm: 256, depthMm: 256 },
  { id: '320', label: '320', widthMm: 320, depthMm: 320 },
  { id: 'h2s', label: 'H2S 340×320', widthMm: 340, depthMm: 320 },
  { id: '350', label: '350', widthMm: 350, depthMm: 350 },
];

export type GeometrySource =
  | { kind: 'lathe' }
  | { kind: 'imported_mesh'; filename: string; format: 'stl' | '3mf' };

export type FluteStyle = 'sine' | 'rib' | 'concave';

export type CrossSectionShape =
  | 'circle'
  | 'squircle'
  | 'oval'
  | 'polygon'
  | 'cusped_lobes'
  | 'sawtooth';

export type TwistEasing = 'linear' | 's_curve';

export type LoftMode = 'smooth' | 'origami';

export interface CrossSectionConfig {
  shape: CrossSectionShape;
  /** Number of sides/lobes/blades for polygon, cusped_lobes, sawtooth (3..16). */
  sides: number;
  /** Superellipse exponent for squircle (2.0 = circle .. 10.0 = crisp rounded square). */
  squareness: number;
  /** X/Y stretch factor for oval (0.55..1.45). */
  aspectRatio: number;
  /** Fractional radial modulation for cusped_lobes and sawtooth (0.0..0.45). */
  lobeDepth: number;
  /** Asymmetry for sharp swept sawtooth blades (-0.85..+0.85). */
  bladeSkew: number;
  /** Full-body rotation from vessel foot to rim in degrees (-360..+360). */
  bodyTwistDeg: number;
  /** Vertical twist progression curve. */
  twistEasing: TwistEasing;
  /** Smooth spline wall loft vs crisp low-poly origami triangulated crystal loft. */
  loftMode: LoftMode;
  /** Alternating ring azimuth stagger in origami mode (-60..+60 deg). */
  ringStaggerDeg: number;
}

export type WallPatternType =
  | 'none'
  | 'flutes'
  | 'scallops'
  | 'twist_ribs'
  | 'throwing_rings'
  | 'diamond_quilt'
  | 'chevron'
  | 'organic_wave'
  | 'hammered'
  | 'honeycomb'
  | 'concentric_ripple'
  | 'sawtooth_blade'
  | 'flowing_bark'
  | 'heightmap';

export interface WallPatternHeightmap {
  /** Compact grayscale PNG preview data URL (< 150 KB combined with gridBase64). */
  dataUrl: string;
  /** fflate-deflated base64-encoded Uint8Array luminance grid (width * height). */
  gridBase64: string;
  width: number;
  height: number;
  filename?: string;
  invert: boolean;
  tileU: number;
  tileV: number;
}

export interface WallPatternConfig {
  type: WallPatternType;
  /** Signed displacement depth in mm (-6.0..+8.0). Negative carves inward, positive embosses outward. */
  depthMm: number;
  /** Number of pattern repeats around circumference (4..48). */
  radialRepeats: number;
  /** Number of pattern repeats along vessel arc length (1..24). */
  verticalRepeats: number;
  /** Helical twist angle from foot to rim in degrees (-180..180). */
  twistDeg: number;
  /** Circumferential phase offset in degrees (0..360). */
  phaseDeg: number;
  /** Curve shaping exponent (0.2..2.5) from soft sine to crisp ridges/plateaus. */
  sharpness: number;
  /** Optional asymmetry skew for sawtooth_blade fins (-0.85..+0.85). */
  bladeSkew?: number;
  /** Smooth cubic attenuation margin below drinking rim in mm (0..40, fired scale, default 12). */
  topFadeMm: number;
  /** Smooth cubic attenuation margin above foot ring in mm (0..40, fired scale, default 10). */
  bottomFadeMm: number;
  /** Snap radialRepeats (or tileU) to a multiple of mould partCount and place seams in valleys. */
  alignToMouldParts: boolean;
  /** Smooth attenuation to 0 mm across parting-plane angles (0..18 deg, default 0). */
  seamFeatherDeg: number;
  /** Optional custom grayscale heightmap tile payload for type === 'heightmap'. */
  heightmap?: WallPatternHeightmap | null;
}

export interface SurfaceModifiers {
  enabled: boolean;
  /** Snap facetCount and fluteCount to multiples of partCount for reusable radial cases. */
  symmetryLock: boolean;
  /** 0 = smooth circular wall, or 6..24 radial flat facets. */
  facetCount: number;
  /** 0 = none, or 4..36 longitudinal flutes. */
  fluteCount: number;
  /** Peak-to-trough radial modulation depth in mm (0..8). */
  fluteDepthMm: number;
  fluteStyle: FluteStyle;
  /** Helical twist angle from vessel foot to rim in degrees (-180..180). */
  twistDeg: number;
  /** Fraction of vessel height fading modifiers smoothly from foot (0..0.45). */
  bottomFadeRatio: number;
  /** Fraction of vessel height fading modifiers smoothly into rim/spare (0..0.45). */
  topFadeRatio: number;
  /** Optional ceramic wall pattern & heightmap generator config (defaults to type: 'none'). */
  wallPattern?: WallPatternConfig;
  /** Optional cross-section shape, full-body twist, and origami loft config. */
  crossSection?: CrossSectionConfig;
}

export type SplitMode = 'radial' | 'planar_2part';

export type HollowFillMode = 'none' | 'rim_cap' | 'outer_shell_voxel';

export type SidecarStatus = 'checking' | 'online' | 'offline';

export interface MeshImportDiagnostics {
  originalTriangles: number;
  cleanedTriangles: number;
  weldedVertices: number;
  removedDegenerateFaces: number;
  removedDuplicateFaces: number;
  componentCount: number;
  droppedComponents: number;
  droppedComponentTriangles: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  manifoldAccepted: boolean;
  manifoldStatus: string;
  repairedBySidecar?: boolean;
}

export interface ImportedMeshConfig {
  filename: string | null;
  format: 'stl' | '3mf' | null;
  scalePercent: number;
  rotationDeg: Vec3;
  autoCenterAndGround: boolean;
  applyShrinkage: boolean;
  shrinkageRate: number;
  hollowFillMode: HollowFillMode;
  voxelResolutionMm: number;
  weldToleranceMm?: number;
  keepLargestComponent?: boolean;
  autoSidecarRepair?: boolean;
  sidecarTargetFaces?: number;
}

export interface ImportedMeshAsset {
  rawMeshZUp: RawMeshZUp;
  filename: string;
  format: 'stl' | '3mf';
  sourceUnit: string;
  detectedHollow?: boolean;
  diagnostics?: MeshImportDiagnostics;
  originalStlBytes?: Uint8Array;
}

export interface HollowFillReport {
  modeRequested: HollowFillMode;
  modeUsed: HollowFillMode;
  fellBackToVoxel: boolean;
  volumeBeforeMm3: number;
  volumeAfterMm3: number;
  filledInteriorMm3: number;
  notes?: string;
}

export interface PlanarKeyPlacement {
  x: number;
  z: number;
  keyRadiusMm: number;
  socketRadiusMm: number;
}

export interface ProfilePoint {
  id: string;
  /** Radius from revolution axis in mm (r >= 0). */
  r: number;
  /** Vertical height from vessel foot in mm (y >= 0). */
  y: number;
}

export interface ProfileCurve {
  presetId: ProfilePresetId;
  /** Control points ordered from foot (y = 0) up to rim. */
  points: ProfilePoint[];
  /** Number of circumferential lathe segments. */
  radialSegments: number;
  /** Linear clay shrinkage rate s in [0, 0.45). Scaled by 1 / (1 - s). */
  shrinkageRate: number;
  /** Toggle to apply wet-to-fired compensation scaling. */
  applyShrinkage: boolean;
}

export interface MouldConfig {
  /** Mould split strategy: radial N-part (default) or planar 2-part (ideal for asymmetric STLs). */
  splitMode?: SplitMode;
  /** Parting plane rotation angle around +Z axis for planar_2part mode (degrees). */
  partingPlaneAngleDeg?: number;
  /** Parting plane offset along plane normal from vessel XY center (mm). */
  partingPlaneOffsetMm?: number;
  /** Number of radial wall sections (1 = open drop mould, 2..6 = multi-part). */
  partCount: number;
  /** Include separate bottom base piece pulling downward (-Z / -Y). */
  includeBase: boolean;
  /** Minimum plaster wall thickness outside widest wet radius (mm). */
  wallThicknessMm: number;
  /** Plaster base thickness below vessel foot (mm). */
  baseThicknessMm: number;
  /** Height of tapered slip-well (spare) collar above vessel rim (mm). */
  spareHeightMm: number;
  /** Outward flare angle of slip-well collar walls (degrees). */
  spareTaperDeg: number;
  /** Radius of hemispherical registration keys / natches (mm). */
  keyRadiusMm: number;
  /** Protrusion depth factor of keys relative to radius (0.3–1.0 * keyRadiusMm). */
  keyDepthMm: number;
  /** Radial clearance added to mating registration sockets for FDM fit (mm). */
  keyClearanceMm: number;
  /** Number of registration keys along each vertical radial seam. */
  keysPerSeam: number;
  /** Draft-angle threshold between Tight (amber) and Clear (emerald) bands (degrees). */
  tightDraftDeg: number;
}

export interface CaseConfig {
  /** Printed cottle wall thickness in mm (default 2.4 mm = 6 × 0.4 mm nozzle). */
  caseWallMm: number;
  /** Reference FDM nozzle diameter in mm for wall-count readout. */
  nozzleMm: number;
  /** Subtle outward draft angle on exterior casing walls (degrees). */
  outerDraftDeg: number;
  /** Number of vertical stiffening ribs on outer cottle shell. */
  ribCount: number;
  /** Clearance offset on parting/slide-rail channels for clean plaster release (mm). */
  railClearanceMm: number;
  /** Clearance offset on interlocking dovetail splits for FDM assembly (mm). */
  dovetailClearanceMm: number;
  /** Internal clearance on universal hardware-free 3D-printed C-clips (mm, default 0.15). */
  clipClearanceMm?: number;
  /** Selected printer bed X width in mm. */
  bedPresetMm: BedPresetMm;
  /** Optional printer bed Y depth in mm (defaults to bedPresetMm when omitted; H2S = 320). */
  bedDepthMm?: number;
  /** Automatically split oversized case pieces with interlocking dovetails. */
  autoDovetailSplit: boolean;
  /** Generate 1 reusable side-piece case (poured N×) + 1 base case for symmetrical vessels. */
  reusableSideCase: boolean;
}

export interface PourConfig {
  /** Plaster weight parts (default 100). */
  plasterParts: number;
  /** Water weight/volume parts (default 70 -> 100:70 ratio). */
  waterParts: number;
  /** Extra waste margin percentage (default 10%). */
  wastePercent: number;
  /** Specific gravity / particle density of dry pottery plaster (g/cm³). */
  plasterDensityGPerCm3: number;
}

export interface ViewportConfig {
  showDraftHeatmap: boolean;
  showWireframe: boolean;
  showFiredGhost: boolean;
  showSpareCollar: boolean;
  explodeMm: number;
  caseExplodeMm?: number;
  exportPreviewGroup: 'mould' | 'case';
  caseViewMode: 'assembly' | 'print-bed';
}

export interface ProjectState {
  schemaVersion: 1;
  name: string;
  activeTab: WorkflowTab;
  source?: GeometrySource;
  profile: ProfileCurve;
  surfaceModifiers?: SurfaceModifiers;
  importedMesh?: ImportedMeshConfig;
  mould: MouldConfig;
  caseConfig: CaseConfig;
  pour: PourConfig;
  viewport: ViewportConfig;
}

export interface BoundingBox3D {
  min: Vec3;
  max: Vec3;
  size: Vec3;
}

/**
 * Pure Z-up millimeter triangle mesh (kernel & STL/3MF export contract).
 * Positions are flat [x0, y0, z0, x1, y1, z1, ...].
 * Indices are flat triangle indices [a0, b0, c0, ...].
 */
export interface RawMeshZUp {
  positions: Float32Array;
  indices: Uint32Array;
}

export interface MeshValidationReport {
  isValid: boolean;
  manifoldStatus: string;
  vertexCount: number;
  triangleCount: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  degenerateTriangles: number;
  nonFiniteVertices: number;
  signedVolumeMm3: number;
  genus: number | null;
  boundsZUp: BoundingBox3D;
  errors: string[];
}

export interface PourPieceRow {
  id: string;
  name: string;
  role: 'base' | 'wall' | 'drop' | 'planar-a' | 'planar-b';
  volumeMm3: number;
  volumeCm3: number;
  effectiveVolumeCm3: number;
  plasterGrams: number;
  waterMl: number;
  totalSlurryGrams: number;
}

export interface PourSheet {
  projectName: string;
  generatedAtIso: string;
  plasterParts: number;
  waterParts: number;
  ratioLabel: string;
  wastePercent: number;
  plasterDensityGPerCm3: number;
  rows: PourPieceRow[];
  totals: {
    volumeMm3: number;
    volumeCm3: number;
    effectiveVolumeCm3: number;
    plasterGrams: number;
    waterMl: number;
    totalSlurryGrams: number;
  };
}

export interface ProfileBounds {
  heightMm: number;
  maxRadiusMm: number;
  maxDiameterMm: number;
  rimRadiusMm: number;
  footRadiusMm: number;
}

export interface GeneratedMouldPiece {
  id: string;
  name: string;
  filename: string;
  role: 'base' | 'wall' | 'drop' | 'planar-a' | 'planar-b';
  index: number;
  /** Outward release pull vector in Z-up kernel coordinates (unit length). */
  pullDirectionZUp: Vec3;
  /** Outward release pull vector in Y-up Three.js viewport coordinates (unit length). */
  pullDirectionYUp: Vec3;
  volumeMm3: number;
  boundsZUp: BoundingBox3D;
  rawMeshZUp: RawMeshZUp;
  /** Optional per-vertex surface mask for draft shader (1 = cavity/seam, 0 = outer plaster). */
  surfaceMask?: Float32Array;
  validation: MeshValidationReport;
}

export interface VerticalKeyPlacement {
  /** Radial midpoint distance from vessel axis in mm. */
  rMid: number;
  /** Height measured upward from base seam (z = baseHeightMm) in mm. */
  zLocalFromBase: number;
  /** Global Z height in assembled mould coordinates (mm). */
  zGlobal: number;
  /** Plaster male key radius (mm). */
  keyRadiusMm: number;
  /** Plaster female clearance socket radius (keyRadiusMm + keyClearanceMm). */
  socketRadiusMm: number;
}

export interface BaseKeyPlacement {
  /** Radial midpoint distance from vessel axis in mm. */
  rMid: number;
  /** Azimuthal angle around +Z axis (radians). */
  angleRad: number;
  /** Plaster base male key radius (mm). */
  keyRadiusMm: number;
  /** Plaster wall bottom female clearance socket radius (mm). */
  socketRadiusMm: number;
}

export interface RegistrationKeyLayout {
  verticalKeys: VerticalKeyPlacement[];
  baseKeys: BaseKeyPlacement[];
  maxVerticalKeyRadiusMm: number;
  maxBaseKeyRadiusMm: number;
}

export interface GeneratedCasePiece {
  id: string;
  name: string;
  filename: string;
  group: 'side-case' | 'base-case' | 'planar-half-a' | 'planar-half-b';
  role:
    | 'outer-cottle'
    | 'parting-rail'
    | 'floor'
    | 'inner-master'
    | 'base-cottle'
    | 'base-floor'
    | 'planar-plate'
    | 'planar-cottle'
    | 'c-clip';
  /** How many plaster mould pieces this printed casing pours (e.g. 3 for reusable side case). */
  pourRepeats: number;
  /** Display position offset in Y-up viewport for readable assembly layout (mm). */
  displayOffsetYUp: Vec3;
  /** Assembly position offset in Z-up kernel coordinates (mm). */
  assemblyOffsetZUp?: Vec3;
  /** Optional explode translation vector per mm of slider in Z-up space. */
  explodeDirZUp?: Vec3;
  /** Optional explode translation vector per mm of slider in Y-up space. */
  explodeDirYUp?: Vec3;
  /** Assembly-oriented bounding box size (mm). */
  footprintMm: Vec3;
  /** Print-oriented bounding box size [W, D, H] (mm, grounded at z = 0). */
  printFootprintMm: Vec3;
  /** Print orientation strategy for STL/3MF export. */
  printOrientation: 'flat' | 'upright';
  /** True when this piece carries inverse registration keys/sockets matching plaster seams. */
  hasInverseKeys?: boolean;
  fitsBed: boolean;
  wasDovetailSplit: boolean;
  splitIndex: number;
  splitTotal: number;
  volumeMm3: number;
  boundsZUp: BoundingBox3D;
  /** Assembly-oriented mesh (Z-up mm) for viewport display. */
  rawMeshZUp: RawMeshZUp;
  /** Dedicated print-oriented mesh (Z-up mm, minZ === 0) for STL/3MF export & bed packing. */
  printMeshZUp: RawMeshZUp;
  printBoundsZUp: BoundingBox3D;
  validation: MeshValidationReport;
  printValidation: MeshValidationReport;
}

export interface VesselSummary {
  firedBounds: ProfileBounds;
  wetBounds: ProfileBounds;
  shrinkageScale: number;
  volumeMm3: number;
  boundsZUp: BoundingBox3D;
  rawMeshZUp: RawMeshZUp;
  /** Optional spare-only mesh for translucent 3D preview. */
  spareMeshZUp: RawMeshZUp | null;
  validation: MeshValidationReport;
  hollowFillReport?: HollowFillReport;
  importDiagnostics?: MeshImportDiagnostics;
  modifierWarning?: string | null;
  isSymmetricForReusableCase?: boolean;
}

export interface MouldSummary {
  pieces: GeneratedMouldPiece[];
  outerRadiusMm: number;
  baseHeightMm: number;
  totalHeightMm: number;
  keyLayout: RegistrationKeyLayout;
  planarKeyLayout?: PlanarKeyPlacement[];
  partingPlane?: {
    angleDeg: number;
    offsetMm: number;
    normalZUp: Vec3;
    blockMin: Vec3;
    blockMax: Vec3;
  };
  allValid: boolean;
}

export interface CaseSummary {
  pieces: GeneratedCasePiece[];
  bedPresetMm: BedPresetMm;
  bedDepthMm?: number;
  usableBedMm: number;
  usableBedDepthMm?: number;
  bedPackingPlatesCount: number;
  clipCount?: number;
  allValid: boolean;
  allFitBed: boolean;
  dovetailSplitCount: number;
  planarMetadata?: {
    halfMouldDepthA: number;
    halfMouldDepthB: number;
    plateThickA: number;
    plateThickB: number;
    plateFlangeThick: number;
    collarFootThick: number;
    cornerPinCentersXY: Vec2[];
    cornerPinBaseRadiusMm: number;
    cornerSocketRadiusMm: number;
    cornerPinHeightMm: number;
    clipCount: number;
    boxGapMm: number;
  };
}

export interface StudioBuildResult {
  vessel: VesselSummary;
  mould: MouldSummary;
  casing: CaseSummary;
  pourSheet: PourSheet;
  buildMs: number;
  allExportsValid: boolean;
}
