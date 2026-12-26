import { useEffect, useMemo, useRef, useState } from 'react';
import { ContactShadows, Environment, Grid, Lightformer, OrbitControls } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { Layers, RotateCcw } from 'lucide-react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { StudioTheme } from '../../state/useStudioTheme';
import type { ProjectState, StudioBuildResult, ViewportConfig } from '../../types/project';
import { SceneObjects } from './SceneObjects';
import { VESSEL_FINISH_OPTIONS, type VesselFinish } from './studioTextures';

type CameraPreset = 'iso' | 'front' | 'top' | 'reset';

interface CameraGoal {
  preset: CameraPreset;
  seq: number;
}

// Gently angled 3/4 hero isometric direction (~28° elevation, ~40° azimuth)
const HERO_ELEV_RAD = (28 * Math.PI) / 180;
const HERO_AZIM_RAD = (40 * Math.PI) / 180;
const HERO_DIR = new THREE.Vector3(
  Math.cos(HERO_ELEV_RAD) * Math.sin(HERO_AZIM_RAD),
  Math.sin(HERO_ELEV_RAD),
  Math.cos(HERO_ELEV_RAD) * Math.cos(HERO_AZIM_RAD)
).normalize();

const FRONT_DIR = new THREE.Vector3(0, 0.14, 1).normalize();
const TOP_DIR = new THREE.Vector3(0, 0.996, 0.085).normalize();

/**
 * Artistic concentric potter's wheel / caliper stage floor for Shape & Mould views.
 */
function PottersWheelStage({ theme }: { theme: StudioTheme }) {
  const { rings, ticksGeo, crossGeo, innerDiscColor, ringColor, tickColor, majorRingColor } =
    useMemo(() => {
      const radii = [40, 80, 120, 160, 210, 260];
      const ringGeos = radii.map((r) => {
        const pts: THREE.Vector3[] = [];
        const segs = 96;
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          pts.push(new THREE.Vector3(Math.cos(a) * r, 0.05, Math.sin(a) * r));
        }
        return { r, geo: new THREE.BufferGeometry().setFromPoints(pts) };
      });

      // Radial caliper ticks every 15 degrees around the outer wheel bats
      const tickPts: number[] = [];
      for (let deg = 0; deg < 360; deg += 15) {
        const rad = (deg * Math.PI) / 180;
        const isCardinal = deg % 90 === 0;
        const isMajor = deg % 45 === 0;
        const rIn = isCardinal ? 148 : isMajor ? 153 : 156;
        const rOut = isCardinal ? 168 : isMajor ? 164 : 162;
        tickPts.push(
          Math.cos(rad) * rIn,
          0.08,
          Math.sin(rad) * rIn,
          Math.cos(rad) * rOut,
          0.08,
          Math.sin(rad) * rOut
        );
        // Subtle outer rim ticks
        const rIn2 = isCardinal ? 250 : isMajor ? 254 : 257;
        tickPts.push(
          Math.cos(rad) * rIn2,
          0.08,
          Math.sin(rad) * rIn2,
          Math.cos(rad) * 260,
          0.08,
          Math.sin(rad) * 260
        );
      }
      const tickBuffer = new THREE.BufferGeometry();
      tickBuffer.setAttribute('position', new THREE.Float32BufferAttribute(tickPts, 3));

      // Subtle center crosshairs
      const crossPts = new Float32Array([
        -270, 0.06, 0, 270, 0.06, 0,
        0, 0.06, -270, 0, 0.06, 270,
      ]);
      const crossBuffer = new THREE.BufferGeometry();
      crossBuffer.setAttribute('position', new THREE.BufferAttribute(crossPts, 3));

      return {
        rings: ringGeos,
        ticksGeo: tickBuffer,
        crossGeo: crossBuffer,
        innerDiscColor: theme === 'light' ? '#DBD0C0' : '#26221E',
        ringColor: theme === 'light' ? '#9C8F7F' : '#574F46',
        majorRingColor: theme === 'light' ? '#7E7264' : '#73685B',
        tickColor: theme === 'light' ? '#7D7164' : '#7B6F61',
      };
    }, [theme]);

  useEffect(() => {
    return () => {
      for (const r of rings) r.geo.dispose();
      ticksGeo.dispose();
      crossGeo.dispose();
    };
  }, [rings, ticksGeo, crossGeo]);

  return (
    <group>
      {/* Subtle wheel-head plaster bat disc */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.15, 0]} receiveShadow>
        <circleGeometry args={[162, 96]} />
        <meshStandardMaterial
          color={innerDiscColor}
          roughness={0.96}
          metalness={0.0}
          transparent
          opacity={theme === 'light' ? 0.34 : 0.42}
        />
      </mesh>

      {rings.map(({ r, geo }) => {
        const isMajor = r === 160 || r === 260;
        return (
          <lineLoop key={r} geometry={geo}>
            <lineBasicMaterial
              color={isMajor ? majorRingColor : ringColor}
              transparent
              opacity={isMajor ? (theme === 'light' ? 0.46 : 0.44) : theme === 'light' ? 0.28 : 0.24}
            />
          </lineLoop>
        );
      })}

      <lineSegments geometry={ticksGeo}>
        <lineBasicMaterial color={tickColor} transparent opacity={theme === 'light' ? 0.5 : 0.45} />
      </lineSegments>

      <lineSegments geometry={crossGeo}>
        <lineBasicMaterial
          color={ringColor}
          transparent
          opacity={theme === 'light' ? 0.24 : 0.2}
        />
      </lineSegments>
    </group>
  );
}

/**
 * Bounding-sphere auto-fit camera controller.
 * Fits the active scene comfortably (~1.35× padding) on initial mount,
 * on tab/mode switch, and when clicking Iso / Front / Top / Reset.
 */
function CameraRig({
  sceneGroupRef,
  goal,
  autoFitKey,
  hasResult,
  mobileSheetSnap,
}: {
  sceneGroupRef: React.RefObject<THREE.Group | null>;
  goal: CameraGoal | null;
  autoFitKey: string;
  hasResult: boolean;
  mobileSheetSnap: 'peek' | 'half' | 'full';
}) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera, size } = useThree();
  const initialFramedRef = useRef(false);
  const lastAutoFitKeyRef = useRef<string | null>(null);
  const lastGoalSeqRef = useRef<number>(0);

  const applyMobileViewOffset = () => {
    const persp = camera as THREE.PerspectiveCamera;
    const isMobileHalf =
      typeof window !== 'undefined' &&
      window.innerWidth < 768 &&
      mobileSheetSnap === 'half';
    if (isMobileHalf && size.width > 0 && size.height > 0) {
      // Shift viewport center upward into the visible top window above the 46dvh half drawer
      const offsetY = Math.round(size.height * 0.23);
      persp.setViewOffset(size.width, size.height, 0, offsetY, size.width, size.height);
    } else {
      persp.clearViewOffset();
    }
    persp.updateProjectionMatrix();
  };

  const fitCameraToScene = (preset: CameraPreset) => {
    const group = sceneGroupRef.current;
    const controls = controlsRef.current;
    if (!group || !controls) return;

    group.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) return;

    const center = new THREE.Vector3();
    box.getCenter(center);
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);

    const persp = camera as THREE.PerspectiveCamera;
    const vFov = THREE.MathUtils.degToRad(persp.fov || 36);
    const aspect = Math.max(0.5, size.width / Math.max(1, size.height));
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const minHalfFov = Math.min(vFov, hFov) / 2;

    const isMobileHalf =
      typeof window !== 'undefined' &&
      window.innerWidth < 768 &&
      mobileSheetSnap === 'half';
    const radius = Math.max(24, sphere.radius);
    const padFactor = isMobileHalf ? 1.55 : 1.35;
    const dist = Math.max(90, (radius * padFactor) / Math.sin(minHalfFov));

    const dir =
      preset === 'front' ? FRONT_DIR : preset === 'top' ? TOP_DIR : HERO_DIR;

    const targetPos = center.clone().addScaledVector(dir, dist);
    persp.near = Math.max(0.5, dist * 0.01);
    persp.far = Math.max(5000, dist * 8);

    camera.position.copy(targetPos);
    controls.target.copy(center);
    controls.update();
    applyMobileViewOffset();
  };

  // Keep mobile half-sheet vertical view offset resilient across resize & sheet snaps
  useEffect(() => {
    applyMobileViewOffset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, size.width, size.height, mobileSheetSnap]);

  // Auto-frame on initial mount (once first result renders) and on tab/mode switch
  useEffect(() => {
    if (!hasResult) return;
    if (initialFramedRef.current && lastAutoFitKeyRef.current === autoFitKey) return;

    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        fitCameraToScene('iso');
        initialFramedRef.current = true;
        lastAutoFitKeyRef.current = autoFitKey;
      });
    });

    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasResult, autoFitKey]);

  // Manual preset / Reset button trigger
  useEffect(() => {
    if (!goal || goal.seq === lastGoalSeqRef.current) return;
    lastGoalSeqRef.current = goal.seq;
    fitCameraToScene(goal.preset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      target={[0, 62, 0]}
      enableDamping
      dampingFactor={0.08}
      minDistance={30}
      maxDistance={2400}
    />
  );
}

interface Viewport3DProps {
  state: ProjectState;
  result: StudioBuildResult | null;
  isBuilding: boolean;
  processingMessage?: string | null;
  theme: StudioTheme;
  vesselFinish: VesselFinish;
  mobileDockBottomClass?: string;
  mobileSheetSnap?: 'peek' | 'half' | 'full';
  onSelectVesselFinish: (finish: VesselFinish) => void;
  onUpdateViewport: (patch: Partial<ViewportConfig>) => void;
}

export function Viewport3D({
  state,
  result,
  theme,
  vesselFinish,
  mobileDockBottomClass = 'bottom-[68px] md:bottom-4',
  mobileSheetSnap = 'peek',
  onSelectVesselFinish,
  onUpdateViewport,
}: Viewport3DProps) {
  const sceneGroupRef = useRef<THREE.Group | null>(null);
  const [camGoal, setCamGoal] = useState<CameraGoal | null>(null);
  const [legendExpanded, setLegendExpanded] = useState(true);

  const isShapeView = state.activeTab === 'shape';
  const isMouldView =
    state.activeTab === 'mould' ||
    (state.activeTab === 'export' && state.viewport.exportPreviewGroup === 'mould');
  const isCaseView =
    state.activeTab === 'case' ||
    (state.activeTab === 'export' && state.viewport.exportPreviewGroup === 'case');
  const showDraftLegend = isMouldView && state.viewport.showDraftHeatmap;
  const isCaseAssemblyWithExplode =
    isCaseView &&
    state.viewport.caseViewMode === 'assembly' &&
    Boolean(result?.casing.pieces.some((p) => p.explodeDirYUp));

  const triggerPreset = (preset: CameraPreset) => {
    setCamGoal((prev) => ({
      preset,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  // Trigger bounding-sphere auto-fit only when changing tab/mode/source (not during slider drags)
  const autoFitKey = [
    state.activeTab,
    state.viewport.caseViewMode,
    state.viewport.exportPreviewGroup,
    state.source?.kind ?? 'lathe',
    state.source?.kind === 'imported_mesh' ? state.source.filename : state.profile.presetId,
  ].join('|');

  // Re-bake contact shadows smoothly whenever major scene geometry/mode/theme changes
  const shadowKey = [
    theme,
    state.activeTab,
    state.viewport.caseViewMode,
    state.viewport.exportPreviewGroup,
    state.viewport.explodeMm,
    state.viewport.caseExplodeMm ?? 0,
    result?.buildMs ?? 0,
  ].join('|');

  const isLight = theme === 'light';

  return (
    <div className="studio-viewport-bg relative h-full w-full overflow-hidden">
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: [240, 195, 285], fov: 36, near: 1, far: 5000 }}
        gl={{
          antialias: true,
          alpha: true,
          toneMappingExposure: isLight ? 0.98 : 1.04,
        }}
      >
        {/* Offline Procedural Studio Environment (zero remote HDRI fetches) */}
        <Environment key={`env-${theme}`} resolution={256} frames={1}>
          <Lightformer
            form="rect"
            intensity={isLight ? 1.35 : 1.75}
            color={isLight ? '#FFF9F0' : '#FFFBF5'}
            position={[0, 12, 5]}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[14, 14, 1]}
          />
          <Lightformer
            form="rect"
            intensity={isLight ? 1.15 : 1.35}
            color={isLight ? '#FFE2C2' : '#FFE0C6'}
            position={[11, 5, -8]}
            rotation={[0, -Math.PI / 1.4, 0]}
            scale={[9, 6, 1]}
          />
          <Lightformer
            form="rect"
            intensity={isLight ? 0.65 : 0.95}
            color={isLight ? '#D4E0EC' : '#CFE0F5'}
            position={[-10, 4, 6]}
            rotation={[0, Math.PI / 2.2, 0]}
            scale={[10, 6, 1]}
          />
          <Lightformer
            form="ring"
            intensity={isLight ? 0.25 : 0.35}
            color={isLight ? '#B8AB98' : '#2C2824'}
            position={[0, -6, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            scale={[20, 20, 1]}
          />
        </Environment>

        {/* Grounded Key + Rim + Ambient Studio Lighting */}
        <ambientLight
          intensity={isLight ? 0.34 : 0.26}
          color={isLight ? '#F8F2E8' : '#F2ECE3'}
        />
        <directionalLight
          position={[220, 310, 195]}
          intensity={isLight ? 1.35 : 1.12}
          color={isLight ? '#FFF6E8' : '#FFF8F0'}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
          shadow-bias={-0.0004}
        />
        <directionalLight
          position={[-190, 120, -175]}
          intensity={isLight ? 0.42 : 0.38}
          color={isLight ? '#B8CBD9' : '#A6C2E0'}
        />

        {/* Potter's Wheel / Caliper Stage Floor on Shape & Mould, Rectangular Grid on Case */}
        {isCaseView ? (
          <Grid
            position={[0, 0, 0]}
            args={[640, 640]}
            cellSize={10}
            cellThickness={0.45}
            cellColor={isLight ? '#C9BCA9' : '#2A2622'}
            sectionSize={50}
            sectionThickness={0.9}
            sectionColor={isLight ? '#AE9F8A' : '#3E3832'}
            fadeDistance={620}
            fadeStrength={1.5}
            infiniteGrid
          />
        ) : (
          <PottersWheelStage theme={theme} />
        )}

        <ContactShadows
          key={shadowKey}
          position={[0, 0.04, 0]}
          opacity={isLight ? 0.48 : 0.48}
          scale={520}
          blur={isLight ? 2.1 : 2.4}
          far={220}
          resolution={256}
          frames={2}
          color={isLight ? '#3D3228' : '#080706'}
        />

        <group ref={sceneGroupRef}>
          <SceneObjects
            state={state}
            result={result}
            theme={theme}
            vesselFinish={vesselFinish}
          />
        </group>

        <CameraRig
          sceneGroupRef={sceneGroupRef}
          goal={camGoal}
          autoFitKey={autoFitKey}
          hasResult={Boolean(result)}
          mobileSheetSnap={mobileSheetSnap}
        />
      </Canvas>

      {/* Unobtrusive Top-Left Scale & Build Readout */}
      <div className="no-print pointer-events-none absolute top-3 left-3 flex items-center gap-2 rounded-full border border-[var(--studio-border)] bg-[var(--studio-hud-bg)] px-3 py-1 font-mono text-[10px] tabular-nums text-[var(--studio-muted)] backdrop-blur-md">
        <span>1 unit = 1 mm</span>
        {result && (
          <>
            <span className="h-2.5 w-px bg-[var(--studio-border-strong)]" />
            <span className="text-[var(--studio-text-secondary)]">
              {result.buildMs.toFixed(0)} ms
            </span>
          </>
        )}
      </div>

      {/* Compact Top-Right Color Legend (Draft Shader or Case Bed) */}
      {showDraftLegend && (
        <div className="no-print absolute top-3 right-3 hidden rounded-xl border border-[var(--studio-border-strong)] bg-[var(--studio-hud-bg)] px-3 py-2.5 text-[11px] backdrop-blur-md sm:block">
          <button
            type="button"
            onClick={() => setLegendExpanded((v) => !v)}
            className="flex w-full items-center justify-between gap-3 text-[10px] font-semibold tracking-[0.08em] text-[var(--studio-muted)] uppercase"
          >
            <span>Draft Shader</span>
            <span className="text-[var(--studio-dim)]">{legendExpanded ? 'Hide' : 'Show'}</span>
          </button>
          {legendExpanded && (
            <div className="mt-2 space-y-1.5 text-[11px] text-[var(--studio-text-secondary)]">
              <div className="flex items-start gap-2" title="Surface slopes cleanly away from the pull direction">
                <span className="mt-1 h-2 w-2 shrink-0 rounded-sm bg-emerald-500" />
                <div>
                  <div className="leading-tight">Clear (≥ {state.mould.tightDraftDeg}°)</div>
                  <div className="text-[9.5px] leading-tight text-[var(--studio-dim)]">Smooth release</div>
                </div>
              </div>
              <div className="flex items-start gap-2" title="Low angle where FDM layer lines add friction — sand, prime, or add extra mould soap">
                <span className="mt-1 h-2 w-2 shrink-0 rounded-sm bg-amber-500" />
                <div>
                  <div className="leading-tight">Tight (0–{state.mould.tightDraftDeg}°)</div>
                  <div className="text-[9.5px] leading-tight text-[var(--studio-dim)]">Sand / extra soap</div>
                </div>
              </div>
              <div className="flex items-start gap-2" title="Faces hook behind solid plaster and lock clay during demoulding">
                <span className="mt-1 h-2 w-2 shrink-0 rounded-sm bg-red-500" />
                <div>
                  <div className="leading-tight">Undercut (&lt; 0°)</div>
                  <div className="text-[9.5px] leading-tight text-[var(--studio-dim)]">Plaster lock risk</div>
                </div>
              </div>
              <div className="flex items-start gap-2" title="Non-contact exterior plaster cylinder faces">
                <span className="mt-1 h-2 w-2 shrink-0 rounded-sm bg-[#F2EDE4] ring-1 ring-[var(--studio-border-strong)]" />
                <div>
                  <div className="leading-tight">Outer plaster</div>
                  <div className="text-[9.5px] leading-tight text-[var(--studio-dim)]">Non-contact face</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {isCaseView && result && (
        <div className="no-print absolute top-3 right-3 hidden max-w-[260px] rounded-xl border border-[var(--studio-border-strong)] bg-[var(--studio-hud-bg)] px-3 py-2 text-[11px] backdrop-blur-md sm:block">
          <button
            type="button"
            onClick={() => setLegendExpanded((v) => !v)}
            className="flex w-full items-center justify-between gap-3 text-[10px] font-semibold tracking-[0.06em] text-[var(--studio-text-secondary)] uppercase"
          >
            <span className="font-mono tabular-nums">
              {result.casing.bedPresetMm}×{result.casing.bedDepthMm ?? result.casing.bedPresetMm}mm
              {' · '}
              {result.casing.bedPackingPlatesCount}P
            </span>
            <span className="text-[var(--studio-dim)]">{legendExpanded ? 'Hide' : 'Show'}</span>
          </button>
          {legendExpanded && (
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-[var(--studio-muted)]">
              {result.casing.planarMetadata ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm bg-[#BA6548]" /> Plates
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm bg-[#4E728E]" /> Collar A
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm bg-[#64708C]" /> Collar B
                  </span>
                </>
              ) : (
                <>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm bg-[#4E728E]" /> Side case
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm bg-[#64708C]" /> Base case
                  </span>
                </>
              )}
              {(result.casing.clipCount ?? 0) > 0 && (
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-[#2B2F37] ring-1 ring-[var(--studio-border-strong)]" />{' '}
                  C-Clips ×{result.casing.clipCount}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Centered Frosted-Glass Floating Bottom Viewport Dock */}
      <div
        className={`no-print absolute left-1/2 z-20 flex max-w-[calc(100%-16px)] -translate-x-1/2 flex-nowrap items-center gap-0.5 rounded-full border border-[var(--studio-border-strong)] bg-[var(--studio-dock-bg)] px-1.5 py-1 backdrop-blur-md sm:max-w-[calc(100%-24px)] sm:px-2 ${
          mobileSheetSnap === 'half' ? 'bottom-[calc(46dvh+10px)] md:bottom-4' : mobileDockBottomClass
        }`}
        style={{ boxShadow: 'var(--studio-shadow-float)' }}
      >
        {/* Clay & Glaze Swatch Picker on Shape View */}
        {isShapeView && (
          <>
            <div
              role="radiogroup"
              aria-label="Vessel clay and glaze finish"
              className="flex shrink-0 items-center gap-1 px-0.5 sm:px-1"
            >
              {VESSEL_FINISH_OPTIONS.map((opt) => {
                const active = vesselFinish === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={opt.label}
                    title={opt.label}
                    onClick={() => onSelectVesselFinish(opt.id)}
                    style={{ background: opt.swatchStyle }}
                    className={`h-[16px] w-[16px] shrink-0 rounded-full transition-transform hover:scale-110 sm:h-[18px] sm:w-[18px] ${
                      active
                        ? 'scale-105 ring-2 ring-[var(--studio-accent)] ring-offset-1 ring-offset-[var(--studio-surface)] sm:ring-offset-2'
                        : 'ring-1 ring-[var(--studio-border-strong)]'
                    }`}
                  />
                );
              })}
            </div>
            <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--studio-border-strong)] sm:mx-1" />
            <DockToggle
              active={state.viewport.showFiredGhost}
              onClick={() =>
                onUpdateViewport({ showFiredGhost: !state.viewport.showFiredGhost })
              }
            >
              Ghost
            </DockToggle>
          </>
        )}

        {isMouldView && (
          <>
            <DockToggle
              active={state.viewport.showDraftHeatmap}
              onClick={() =>
                onUpdateViewport({ showDraftHeatmap: !state.viewport.showDraftHeatmap })
              }
            >
              Draft
            </DockToggle>
            <DockExplodeSlider
              ariaLabel="Mould explode distance"
              value={state.viewport.explodeMm}
              max={65}
              onChange={(v) => onUpdateViewport({ explodeMm: v })}
            />
          </>
        )}

        {isCaseView && (
          <>
            <button
              type="button"
              onClick={() => onUpdateViewport({ caseViewMode: 'assembly' })}
              className={`shrink-0 rounded-full px-2 py-1 text-[10.5px] font-medium transition sm:px-2.5 sm:text-[11px] ${
                state.viewport.caseViewMode === 'assembly'
                  ? 'bg-[var(--studio-surface)] text-[var(--studio-text)] ring-1 ring-[var(--studio-accent-ring)]'
                  : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
              }`}
            >
              Assembly
            </button>
            <button
              type="button"
              onClick={() => onUpdateViewport({ caseViewMode: 'print-bed' })}
              className={`shrink-0 rounded-full px-2 py-1 text-[10.5px] font-medium transition sm:px-2.5 sm:text-[11px] ${
                state.viewport.caseViewMode === 'print-bed'
                  ? 'bg-[var(--studio-surface)] text-[var(--studio-text)] ring-1 ring-[var(--studio-sage)]'
                  : 'text-[var(--studio-muted)] hover:text-[var(--studio-text)]'
              }`}
            >
              Bed
            </button>
            {isCaseAssemblyWithExplode && (
              <DockExplodeSlider
                ariaLabel="Case explode distance"
                value={state.viewport.caseExplodeMm ?? 0}
                max={55}
                onChange={(v) => onUpdateViewport({ caseExplodeMm: v })}
              />
            )}
          </>
        )}

        <DockToggle
          active={state.viewport.showWireframe}
          onClick={() =>
            onUpdateViewport({ showWireframe: !state.viewport.showWireframe })
          }
        >
          Wire
        </DockToggle>

        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--studio-border-strong)] sm:mx-1" />

        <div className="flex shrink-0 items-center gap-0.5">
          {(['iso', 'front', 'top'] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => triggerPreset(preset)}
              className={`${
                preset === 'iso' ? 'inline-flex' : 'hidden sm:inline-flex'
              } rounded-full px-1.5 py-1 text-[10px] font-medium tracking-wide text-[var(--studio-muted)] uppercase transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]`}
            >
              {preset}
            </button>
          ))}
          <button
            type="button"
            onClick={() => triggerPreset('reset')}
            title="Reset camera view"
            aria-label="Reset camera view"
            className="rounded-full p-1 text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
          >
            <RotateCcw strokeWidth={1.5} className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

function DockExplodeSlider({
  ariaLabel,
  value,
  max,
  onChange,
}: {
  ariaLabel: string;
  value: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="mx-1 flex shrink-0 items-center gap-1.5 text-[10px] text-[var(--studio-muted)]">
      <Layers strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0 text-[var(--studio-muted)]" />
      <div className="relative flex h-4 w-14 items-center">
        <div className="pointer-events-none absolute right-0 left-0 h-[2px] rounded-full bg-[var(--studio-track)]" />
        <div
          className="pointer-events-none absolute left-0 h-[2px] rounded-full bg-[var(--studio-accent)]"
          style={{ width: `${pct}%` }}
        />
        <input
          type="range"
          min={0}
          max={max}
          step={1}
          aria-label={ariaLabel}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="studio-range relative z-10 w-full"
        />
      </div>
      <span className="w-6 text-right font-mono tabular-nums text-[var(--studio-text)]">
        {value}
      </span>
    </div>
  );
}

function DockToggle({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-medium transition ${
        active
          ? 'bg-[var(--studio-accent-soft)] text-[var(--studio-text)] ring-1 ring-[var(--studio-accent-ring)]'
          : 'text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]'
      }`}
    >
      {children}
    </button>
  );
}
