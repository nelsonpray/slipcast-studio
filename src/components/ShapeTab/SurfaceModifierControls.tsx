import { useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  ImagePlus,
  Info,
  Lock,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  createDefaultCrossSectionConfig,
  CROSS_SECTION_SHAPES,
} from '../../geometry/crossSections';
import {
  getWallPatternPreset,
  isPatternUndercutProne,
  processHeightmapFile,
  WALL_PATTERN_PRESETS,
} from '../../geometry/wallPatterns';
import type {
  CrossSectionConfig,
  CrossSectionShape,
  FluteStyle,
  LoftMode,
  SplitMode,
  SurfaceModifiers,
  TwistEasing,
  WallPatternConfig,
  WallPatternType,
} from '../../types/project';
import { PrecisionSlider } from '../ui/PrecisionSlider';
import { SegmentedControl } from '../ui/SegmentedControl';
import { ToggleSwitch } from '../ui/ToggleSwitch';

interface CrossSectionControlsProps {
  crossSection: CrossSectionConfig;
  partCount: number;
  splitMode: SplitMode;
  onUpdateCrossSection: (patch: Partial<CrossSectionConfig>) => void;
}

/** Crisp inline SVG mini icons for cross-section shapes. */
function CrossSectionIcon({ shape, active }: { shape: CrossSectionShape; active: boolean }) {
  const stroke = active ? 'var(--studio-accent)' : 'currentColor';
  const strokeOp = active ? 1 : 0.7;
  const fill = active ? 'var(--studio-accent-soft)' : 'currentColor';
  const fillOp = active ? 1 : 0.08;

  return (
    <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0" fill="none" aria-hidden="true">
      {shape === 'circle' && (
        <circle cx="16" cy="16" r="10" fill={fill} fillOpacity={fillOp} stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.5" />
      )}
      {shape === 'squircle' && (
        <rect x="6" y="6" width="20" height="20" rx="5.5" fill={fill} fillOpacity={fillOp} stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.5" />
      )}
      {shape === 'oval' && (
        <ellipse cx="16" cy="16" rx="11.5" ry="7.8" fill={fill} fillOpacity={fillOp} stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.5" />
      )}
      {shape === 'polygon' && (
        <polygon
          points="16,5 26,11 26,21 16,27 6,21 6,11"
          fill={fill}
          fillOpacity={fillOp}
          stroke={stroke}
          strokeOpacity={strokeOp}
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      )}
      {shape === 'cusped_lobes' && (
        <path
          d="M16 6c2 3.5 6.5 2.5 8.5 5s-0.5 6 2 8.5c-2.5 2.5-5.5 1.5-8 5-2.5-3.5-5.5-2.5-8-5 2.5-2.5 0-6 2-8.5 2-2.5 6.5-1.5 8.5-5z"
          fill={fill}
          fillOpacity={fillOp}
          stroke={stroke}
          strokeOpacity={strokeOp}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      )}
      {shape === 'sawtooth' && (
        <path
          d="M16 5l2.5 5.5 6.5-2-1 6 5.5 3.5-5 3.5 1 6-6.5-2L16 27l-2.5-5.5-6.5 2 1-6L2.5 14l5-3.5-1-6 6.5 2z"
          transform="translate(1.2 0) scale(0.92)"
          fill={fill}
          fillOpacity={fillOp}
          stroke={stroke}
          strokeOpacity={strokeOp}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

export function CrossSectionControls({
  crossSection,
  partCount,
  splitMode,
  onUpdateCrossSection,
}: CrossSectionControlsProps) {
  const cs = { ...createDefaultCrossSectionConfig(), ...crossSection };
  const isOrigami = cs.loftMode === 'origami';
  const showSides = isOrigami || cs.shape === 'polygon' || cs.shape === 'cusped_lobes' || cs.shape === 'sawtooth';
  const showLobeDepth = cs.shape === 'cusped_lobes' || cs.shape === 'sawtooth';
  const showBladeSkew = cs.shape === 'sawtooth';
  const halfStepDeg = Math.round((180 / Math.max(3, cs.sides)) * 10) / 10;
  const highTwistHint = Math.abs(cs.bodyTwistDeg) > 60;
  const squircleRadialHint =
    cs.shape === 'squircle' && splitMode === 'radial' && (partCount === 2 || partCount === 4);

  return (
    <div className="space-y-3">
      {/* 3x2 Cross-Section Shape Grid */}
      <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Cross-section shapes">
        {CROSS_SECTION_SHAPES.map((item) => {
          const active = cs.shape === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onUpdateCrossSection({ shape: item.id })}
              title={item.description}
              aria-pressed={active}
              className={`flex flex-col items-center gap-0.5 rounded-xl border px-1.5 py-2 text-center transition ${
                active
                  ? 'border-[var(--studio-accent-ring)] bg-[var(--studio-surface)] text-[var(--studio-text)] shadow-[var(--studio-shadow-soft)] ring-1 ring-[var(--studio-accent-ring)]'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface)]/60 text-[var(--studio-text-secondary)] hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-surface)] hover:text-[var(--studio-text)]'
              }`}
            >
              <CrossSectionIcon shape={item.id} active={active} />
              <span className="w-full truncate text-[10.5px] font-medium leading-tight">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Loft Mode Switch */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold tracking-[0.07em] text-[var(--studio-muted)] uppercase">
          Loft Mode
        </div>
        <SegmentedControl<LoftMode>
          size="sm"
          value={cs.loftMode}
          onChange={(loftMode) => {
            if (loftMode === 'origami' && cs.shape === 'circle') {
              onUpdateCrossSection({
                loftMode,
                shape: 'polygon',
                sides: Math.max(3, Math.min(12, cs.sides || 5)),
                ringStaggerDeg: cs.ringStaggerDeg || Math.round(180 / Math.max(3, cs.sides || 5)),
              });
            } else {
              onUpdateCrossSection({ loftMode });
            }
          }}
          options={[
            { value: 'smooth', label: 'Smooth Spline' },
            { value: 'origami', label: 'Origami Facets' },
          ]}
        />
      </div>

      {/* Shape-Specific Parameters */}
      <div className="space-y-2.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)]/70 p-3">
        {cs.shape === 'squircle' && (
          <PrecisionSlider
            compact
            label="Squareness"
            value={cs.squareness}
            min={2.0}
            max={10.0}
            step={0.5}
            precision={1}
            onChange={(squareness) => onUpdateCrossSection({ squareness })}
          />
        )}

        {cs.shape === 'oval' && (
          <PrecisionSlider
            compact
            label="Aspect Ratio (X/Y)"
            value={cs.aspectRatio}
            min={0.55}
            max={1.45}
            step={0.05}
            precision={2}
            onChange={(aspectRatio) => onUpdateCrossSection({ aspectRatio })}
          />
        )}

        {showSides && (
          <PrecisionSlider
            compact
            label="Sides"
            value={cs.sides}
            min={3}
            max={16}
            step={1}
            onChange={(sides) => onUpdateCrossSection({ sides })}
          />
        )}

        {showLobeDepth && (
          <PrecisionSlider
            compact
            label="Lobe / Blade Depth"
            value={Math.round(cs.lobeDepth * 100)}
            min={0}
            max={45}
            step={1}
            unit="%"
            onChange={(v) => onUpdateCrossSection({ lobeDepth: v / 100 })}
          />
        )}

        {showBladeSkew && (
          <PrecisionSlider
            compact
            label="Blade Skew"
            value={cs.bladeSkew}
            min={-0.85}
            max={0.85}
            step={0.05}
            precision={2}
            onChange={(bladeSkew) => onUpdateCrossSection({ bladeSkew })}
          />
        )}

        {/* Full-Body Twist */}
        <PrecisionSlider
          compact
          label="Body Twist"
          value={cs.bodyTwistDeg}
          min={-360}
          max={360}
          step={5}
          unit="°"
          safeRange={[-60, 60]}
          recommendedValue={0}
          helpText="Rotates the entire cross-section smoothly from foot to rim. Moderate twist releases cleanly; beyond ±60° always inspect the Draft Shader in Tab 2."
          outOfRangeHint={{
            low: 'Strong twist — check Draft Shader in Mould.',
            high: 'Strong twist — check Draft Shader in Mould.',
          }}
          onChange={(bodyTwistDeg) => onUpdateCrossSection({ bodyTwistDeg })}
        />

        {Math.abs(cs.bodyTwistDeg) > 0 && (
          <SegmentedControl<TwistEasing>
            size="sm"
            value={cs.twistEasing}
            onChange={(twistEasing) => onUpdateCrossSection({ twistEasing })}
            options={[
              { value: 'linear', label: 'Linear Twist' },
              { value: 's_curve', label: 'S-Curve Easing' },
            ]}
          />
        )}

        {/* Origami Stagger Controls */}
        {isOrigami && (
          <div className="space-y-2 border-t border-[var(--studio-border)] pt-2">
            <PrecisionSlider
              compact
              label="Ring Stagger"
              value={cs.ringStaggerDeg}
              min={-60}
              max={60}
              step={1}
              unit="°"
              onChange={(ringStaggerDeg) => onUpdateCrossSection({ ringStaggerDeg })}
            />
            <button
              type="button"
              onClick={() => onUpdateCrossSection({ ringStaggerDeg: Math.min(60, halfStepDeg) })}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--studio-text)] transition hover:border-[var(--studio-accent-ring)] hover:text-[var(--studio-accent)]"
            >
              <Sparkles strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-accent)]" />
              Half-Step Stagger ({Math.min(60, halfStepDeg)}°)
            </button>
          </div>
        )}
      </div>

      {squircleRadialHint && (
        <div className="flex items-start gap-2 rounded-lg border border-[var(--studio-sage)]/35 bg-[var(--studio-sage-soft)]/50 px-2.5 py-2 text-[11px] leading-snug text-[var(--studio-text-secondary)]">
          <Info strokeWidth={1.6} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-sage)]" />
          <span>
            {partCount}-part radial squircle is automatically rotated{' '}
            <strong>45° corner-to-corner</strong> so seams land on corners and faces pull cleanly outward.
          </span>
        </div>
      )}

      {highTwistHint && (
        <div className="flex items-start gap-2 rounded-lg border border-[var(--studio-amber)]/35 bg-[var(--studio-amber-soft)] px-2.5 py-2 text-[11px] leading-snug text-[var(--studio-amber-text)]">
          <Info strokeWidth={1.6} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-amber)]" />
          <span>
            <strong>Casting Hint:</strong> Strong body twist ({cs.bodyTwistDeg}°) can create release
            drag. Inspect the <strong>Draft Shader</strong> in Tab 2 (Mould) to verify demoulding clearance.
          </span>
        </div>
      )}
    </div>
  );
}

interface SurfaceModifierControlsProps {
  modifiers: SurfaceModifiers;
  partCount: number;
  splitMode: SplitMode;
  warning?: string | null;
  onUpdate: (patch: Partial<SurfaceModifiers>) => void;
  onUpdateWallPattern: (patch: Partial<WallPatternConfig>) => void;
}

const DEFAULT_PATTERN: WallPatternConfig = {
  type: 'none',
  depthMm: 1.5,
  radialRepeats: 12,
  verticalRepeats: 8,
  twistDeg: 0,
  phaseDeg: 0,
  sharpness: 1.0,
  bladeSkew: 0.65,
  topFadeMm: 12,
  bottomFadeMm: 10,
  alignToMouldParts: true,
  seamFeatherDeg: 0,
  heightmap: null,
};

/** Crisp inline SVG mini-tile icons matching the Atelier illustrated preset style. */
function PatternTileIcon({ type, active }: { type: WallPatternType; active: boolean }) {
  const stroke = active ? 'var(--studio-accent)' : 'currentColor';
  const strokeOp = active ? 1 : 0.65;
  const fill = active ? 'var(--studio-accent-soft)' : 'currentColor';
  const fillOp = active ? 1 : 0.08;

  return (
    <svg viewBox="0 0 36 28" className="h-7 w-9 shrink-0" fill="none" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="32"
        height="24"
        rx="4"
        fill={fill}
        fillOpacity={fillOp}
        stroke={stroke}
        strokeOpacity={active ? 0.55 : 0.2}
        strokeWidth="1"
      />
      {type === 'none' && (
        <path d="M8 14h20" stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.4" strokeLinecap="round" strokeDasharray="2 2.5" />
      )}
      {type === 'flutes' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.35" strokeLinecap="round">
          <path d="M8 6v16M13 6v16M18 6v16M23 6v16M28 6v16" />
        </g>
      )}
      {type === 'scallops' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.25" strokeLinecap="round">
          <path d="M5 11a4 4 0 0 0 8 0 4 4 0 0 0 8 0 4 4 0 0 0 8 0" />
          <path d="M9 17a4 4 0 0 0 8 0 4 4 0 0 0 8 0 4 4 0 0 0 6 0" />
        </g>
      )}
      {type === 'twist_ribs' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.35" strokeLinecap="round">
          <path d="M6 22L14 6M12 22L20 6M18 22L26 6M24 22L31 8" />
        </g>
      )}
      {type === 'throwing_rings' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.2" strokeLinecap="round">
          <path d="M6 7.5c4 1 8-1 12 0s8 1 12 0" />
          <path d="M6 12c4-0.8 8 0.8 12 0s8-0.8 12 0" />
          <path d="M6 16.5c4 0.9 8-0.9 12 0s8 0.9 12 0" />
          <path d="M6 21c4-0.6 8 0.6 12 0s8-0.6 12 0" />
        </g>
      )}
      {type === 'diamond_quilt' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.15" strokeLinejoin="round">
          <path d="M18 5l7 9-7 9-7-9z" />
          <path d="M6 14l5.5-7M6 14l5.5 7M30 14l-5.5-7M30 14l-5.5 7" />
        </g>
      )}
      {type === 'chevron' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 10l6-4 6 4 6-4 6 4" />
          <path d="M6 16l6-4 6 4 6-4 6 4" />
          <path d="M6 22l6-4 6 4 6-4 6 4" />
        </g>
      )}
      {type === 'organic_wave' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.25" strokeLinecap="round">
          <path d="M5 9.5c3-3 6 3 9 0s6 3 9 0 6 3 8 0" />
          <path d="M5 14.5c3 2.6 6-2.6 9 0s6-2.6 9 0 6-2.6 8 0" />
          <path d="M5 19.5c3-2.5 6 2.5 9 0s6 2.5 9 0 6 2.5 8 0" />
        </g>
      )}
      {type === 'hammered' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.15">
          <circle cx="11" cy="10" r="3" />
          <circle cx="20" cy="9" r="3.4" />
          <circle cx="27.5" cy="11.5" r="2.6" />
          <circle cx="14.5" cy="17.5" r="3.3" />
          <circle cx="23.5" cy="18.5" r="2.9" />
          <circle cx="8" cy="18.5" r="2.3" />
        </g>
      )}
      {type === 'honeycomb' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.1" strokeLinejoin="round">
          <path d="M10 8l3-2 3 2v3.5l-3 2-3-2z" />
          <path d="M20 8l3-2 3 2v3.5l-3 2-3-2z" />
          <path d="M15 14.5l3-2 3 2V18l-3 2-3-2z" />
        </g>
      )}
      {type === 'concentric_ripple' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.1">
          <circle cx="18" cy="14" r="2.4" />
          <circle cx="18" cy="14" r="5.6" />
          <circle cx="18" cy="14" r="9" />
        </g>
      )}
      {type === 'sawtooth_blade' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 20L12 7v13l6-13v13l6-13v13l5-10" />
        </g>
      )}
      {type === 'flowing_bark' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.15" strokeLinecap="round">
          <path d="M9 5c-2 5 3 8 0 18" />
          <path d="M15 5c2 6-3 10 1 18" />
          <path d="M21 5c-1.5 6 2.5 9-1 18" />
          <path d="M27 5c1.5 5-2 10 0.5 18" />
        </g>
      )}
      {type === 'heightmap' && (
        <g stroke={stroke} strokeOpacity={strokeOp} strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 20l6-7 4 4.5 5-6.5 9 9" />
          <circle cx="11" cy="8.5" r="1.6" />
        </g>
      )}
    </svg>
  );
}

export function SurfaceModifierControls({
  modifiers,
  partCount,
  splitMode,
  warning,
  onUpdate,
  onUpdateWallPattern,
}: SurfaceModifierControlsProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hmError, setHmError] = useState<string | null>(null);
  const [hmLoading, setHmLoading] = useState(false);
  const [marginsOpen, setMarginsOpen] = useState(false);
  const [legacyOpen, setLegacyOpen] = useState(modifiers.enabled);

  const pattern: WallPatternConfig = {
    ...DEFAULT_PATTERN,
    ...(modifiers.wallPattern ?? {}),
  };
  const preset = getWallPatternPreset(pattern.type);
  const isPatternChosen = pattern.type !== 'none';
  const isOrigami = modifiers.crossSection?.loftMode === 'origami';
  const radialMulti = splitMode === 'radial' && partCount >= 2;
  const showSeamFeather = radialMulti || splitMode === 'planar_2part';
  const showUndercutHint =
    !isOrigami && splitMode === 'radial' && partCount === 1 && isPatternUndercutProne(pattern);
  const showDeepBladeHint =
    !isOrigami && pattern.type === 'sawtooth_blade' && Math.abs(pattern.depthMm) >= 2.5;

  const handleSelectPattern = (nextType: WallPatternType) => {
    setHmError(null);
    if (nextType === 'none') {
      onUpdateWallPattern({ type: 'none' });
      return;
    }
    const nextMeta = getWallPatternPreset(nextType);
    onUpdateWallPattern({
      ...nextMeta.starterDefaults,
      type: nextType,
    });
  };

  const handleHeightmapFile = async (file: File) => {
    setHmError(null);
    setHmLoading(true);
    try {
      const hm = await processHeightmapFile(file, 256, 150 * 1024);
      const defaultTileU =
        radialMulti && pattern.alignToMouldParts
          ? Math.max(partCount, Math.round(6 / partCount) * partCount)
          : hm.tileU;
      onUpdateWallPattern({
        type: 'heightmap',
        heightmap: {
          ...hm,
          tileU: defaultTileU,
        },
      });
    } catch (err) {
      setHmError(err instanceof Error ? err.message : String(err));
    } finally {
      setHmLoading(false);
    }
  };

  const onDropHeightmap = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleHeightmapFile(file);
  };

  const hm = pattern.heightmap;
  const hmApproxKb = hm
    ? Math.max(1, Math.round(((hm.dataUrl?.length ?? 0) + (hm.gridBase64?.length ?? 0)) / 1024))
    : 0;

  return (
    <div className="space-y-3">
      {isOrigami && (
        <div className="flex items-start gap-2 rounded-lg border border-[var(--studio-border-strong)] bg-[var(--studio-surface-recessed)] px-2.5 py-2 text-[11px] leading-snug text-[var(--studio-muted)]">
          <Info strokeWidth={1.6} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]" />
          <span>
            Fine wall patterns are bypassed in <strong>Origami Facets</strong> loft mode to keep
            crystal triangles razor-crisp. Switch to <strong>Smooth Spline</strong> to apply surface patterns.
          </span>
        </div>
      )}

      {/* 3-Column Tactile Pattern Preset Grid */}
      <div
        className={`grid grid-cols-3 gap-1.5 ${isOrigami ? 'opacity-50' : ''}`}
        role="group"
        aria-label="Wall pattern presets"
      >
        {WALL_PATTERN_PRESETS.map((item) => {
          const active = pattern.type === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectPattern(item.id)}
              title={item.description}
              aria-pressed={active}
              className={`flex flex-col items-center gap-1 rounded-xl border px-1.5 py-2 text-center transition ${
                active
                  ? 'border-[var(--studio-accent-ring)] bg-[var(--studio-surface)] text-[var(--studio-text)] shadow-[var(--studio-shadow-soft)] ring-1 ring-[var(--studio-accent-ring)]'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface)]/60 text-[var(--studio-text-secondary)] hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-surface)] hover:text-[var(--studio-text)]'
              }`}
            >
              <PatternTileIcon type={item.id} active={active} />
              <span className="w-full truncate text-[10.5px] font-medium leading-tight">
                {item.shortLabel}
              </span>
            </button>
          );
        })}
      </div>

      {/* Inline Casting Hint for Undercut-Prone Patterns on 1-Part Moulds */}
      {showUndercutHint && (
        <div className="flex items-start gap-2 rounded-lg border border-[var(--studio-amber)]/35 bg-[var(--studio-amber-soft)] px-2.5 py-2 text-[11px] leading-snug text-[var(--studio-amber-text)]">
          <Info strokeWidth={1.6} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-amber)]" />
          <span>
            <strong>Casting Hint:</strong> {preset.label} creates horizontal relief or undercuts on a
            1-Part drop mould. Switch to <strong>2-Part+</strong> in Mould and check the{' '}
            <strong>Draft Shader</strong>.
          </span>
        </div>
      )}

      {showDeepBladeHint && (
        <div className="flex items-start gap-2 rounded-lg border border-[var(--studio-amber)]/35 bg-[var(--studio-amber-soft)] px-2.5 py-2 text-[11px] leading-snug text-[var(--studio-amber-text)]">
          <Info strokeWidth={1.6} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-amber)]" />
          <span>
            <strong>Casting Hint:</strong> Deep Sharp Blade fins ({pattern.depthMm.toFixed(1)} mm)
            may lock against steep plaster walls. Inspect the <strong>Draft Shader</strong> in Tab 2 (Mould).
          </span>
        </div>
      )}

      {/* Radial Pour N× Symmetry Notice / Legacy Modifier Warning */}
      {warning && (
        <div className="flex items-start gap-2 rounded-lg border border-[var(--studio-amber)]/35 bg-[var(--studio-amber-soft)] px-2.5 py-2 text-[11px] leading-snug text-[var(--studio-amber-text)]">
          <AlertTriangle strokeWidth={1.6} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--studio-amber)]" />
          <span>{warning}</span>
        </div>
      )}

      {/* Active Pattern Sliders */}
      {isPatternChosen && !isOrigami && (
        <div className="space-y-2.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)]/70 p-3">
          {pattern.type === 'heightmap' && (
            <div className="space-y-2 pb-1">
              <input
                ref={fileInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.svg,.webp,image/png,image/jpeg,image/svg+xml,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleHeightmapFile(file);
                }}
              />

              {hm ? (
                <div className="flex items-center gap-2.5 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] p-2">
                  {hm.dataUrl ? (
                    <img
                      src={hm.dataUrl}
                      alt="Heightmap preview"
                      className={`h-12 w-12 shrink-0 rounded-md border border-[var(--studio-border)] object-cover ${
                        hm.invert ? 'invert' : ''
                      }`}
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] text-[var(--studio-dim)]">
                      <ImagePlus strokeWidth={1.5} className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11px] font-medium text-[var(--studio-text)]">
                      {hm.filename || 'Custom heightmap'}
                    </div>
                    <div className="font-mono text-[10px] tabular-nums text-[var(--studio-muted)]">
                      {hm.width}×{hm.height}px · {hmApproxKb} KB
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="text-[10.5px] font-medium text-[var(--studio-accent)] hover:underline"
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateWallPattern({ heightmap: null })}
                        className="flex items-center gap-0.5 text-[10.5px] text-[var(--studio-muted)] hover:text-[var(--studio-danger)]"
                      >
                        <Trash2 strokeWidth={1.5} className="h-3 w-3" /> Clear
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDropHeightmap}
                  className={`flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-3 py-3 text-center transition ${
                    dragging
                      ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)]'
                      : 'border-[var(--studio-border-strong)] bg-[var(--studio-surface)]/70 hover:border-[var(--studio-accent-ring)] hover:bg-[var(--studio-surface)]'
                  }`}
                >
                  <Upload strokeWidth={1.5} className="h-4 w-4 text-[var(--studio-accent)]" />
                  <span className="text-[11px] font-medium text-[var(--studio-text)]">
                    {hmLoading ? 'Encoding grayscale tile…' : 'Drop PNG / JPG / SVG tile'}
                  </span>
                  <span className="text-[10px] text-[var(--studio-muted)]">
                    Offline · auto-scaled ≤ 256px (&lt; 150 KB)
                  </span>
                </button>
              )}

              {hmError && (
                <div className="rounded-md bg-[var(--studio-danger-soft)] px-2 py-1 text-[10.5px] text-[var(--studio-danger)]">
                  {hmError}
                </div>
              )}

              {hm && (
                <div className="space-y-2 pt-0.5">
                  <ToggleSwitch
                    label="Invert Relief (Light = Carve)"
                    checked={hm.invert}
                    onChange={(invert) =>
                      onUpdateWallPattern({ heightmap: { ...hm, invert } })
                    }
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <PrecisionSlider
                      compact
                      label="Tile U"
                      value={hm.tileU}
                      min={1}
                      max={12}
                      step={1}
                      onChange={(tileU) =>
                        onUpdateWallPattern({ heightmap: { ...hm, tileU } })
                      }
                    />
                    <PrecisionSlider
                      compact
                      label="Tile V"
                      value={hm.tileV}
                      min={1}
                      max={12}
                      step={1}
                      onChange={(tileV) =>
                        onUpdateWallPattern({ heightmap: { ...hm, tileV } })
                      }
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Signed Depth (Carve ↔ Emboss, expanded -6 to +8 mm for structural blades & ripples) */}
          <PrecisionSlider
            label="Depth"
            value={pattern.depthMm}
            min={-6.0}
            max={8.0}
            step={0.1}
            unit="mm"
            precision={1}
            safeRange={[-3.0, 3.5]}
            recommendedValue={1.5}
            helpText="Negative values carve inward into the clay (creating protruding plaster ridges that can chip); positive values emboss outward for strong release-friendly relief."
            outOfRangeHint={{
              low: 'Deep carve creates fragile plaster ridges.',
              high: 'Deep emboss — check Draft Shader for drag.',
            }}
            displaySuffix={
              pattern.depthMm < -0.05
                ? 'mm carve'
                : pattern.depthMm > 0.05
                  ? 'mm emboss'
                  : 'mm'
            }
            onChange={(depthMm) => onUpdateWallPattern({ depthMm })}
          />

          {pattern.type !== 'heightmap' && (preset.usesRadialRepeats || preset.usesVerticalRepeats) && (
            <div
              className={`grid gap-3 ${
                preset.usesRadialRepeats && preset.usesVerticalRepeats
                  ? 'grid-cols-2'
                  : 'grid-cols-1'
              }`}
            >
              {preset.usesRadialRepeats && (
                <PrecisionSlider
                  compact
                  label="Around Repeats"
                  value={pattern.radialRepeats}
                  min={4}
                  max={48}
                  step={1}
                  onChange={(radialRepeats) => onUpdateWallPattern({ radialRepeats })}
                />
              )}
              {preset.usesVerticalRepeats && (
                <PrecisionSlider
                  compact
                  label="Vertical Repeats"
                  value={pattern.verticalRepeats}
                  min={1}
                  max={24}
                  step={1}
                  onChange={(verticalRepeats) => onUpdateWallPattern({ verticalRepeats })}
                />
              )}
            </div>
          )}

          <div className={`grid gap-3 ${preset.usesTwist ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {preset.usesTwist && (
              <PrecisionSlider
                compact
                label="Helical Twist"
                value={pattern.twistDeg}
                min={-180}
                max={180}
                step={5}
                unit="°"
                onChange={(twistDeg) => onUpdateWallPattern({ twistDeg })}
              />
            )}
            <PrecisionSlider
              compact
              label="Sharpness"
              value={pattern.sharpness}
              min={0.2}
              max={2.5}
              step={0.05}
              precision={2}
              onChange={(sharpness) => onUpdateWallPattern({ sharpness })}
            />
          </div>

          {pattern.type === 'sawtooth_blade' && (
            <PrecisionSlider
              compact
              label="Blade Skew"
              value={pattern.bladeSkew ?? 0.65}
              min={-0.85}
              max={0.85}
              step={0.05}
              precision={2}
              onChange={(bladeSkew) => onUpdateWallPattern({ bladeSkew })}
            />
          )}

          {/* Collapsible Ceramic Margins & Seam Feathering Drawer */}
          <div className="border-t border-[var(--studio-border)] pt-2">
            <button
              type="button"
              onClick={() => setMarginsOpen((v) => !v)}
              className="flex w-full items-center gap-1 py-0.5 text-left text-[10.5px] font-semibold tracking-[0.06em] text-[var(--studio-muted)] uppercase transition hover:text-[var(--studio-text)]"
            >
              <ChevronRight
                strokeWidth={1.6}
                className={`h-3.5 w-3.5 transition-transform ${marginsOpen ? 'rotate-90' : ''}`}
              />
              <span>Ceramic Margins &amp; Seam Feathering</span>
            </button>

            {marginsOpen && (
              <div className="mt-2.5 space-y-2.5">
                <div className="grid grid-cols-2 gap-3">
                  <PrecisionSlider
                    compact
                    label="Rim Margin"
                    value={pattern.topFadeMm}
                    min={0}
                    max={40}
                    step={1}
                    unit="mm"
                    safeRange={[8, 40]}
                    recommendedValue={12}
                    helpText="Smoothly fades wall relief to zero before the drinking rim so the lip stays comfortable and seals cleanly against the slip well. Set 0 mm for full-bleed sculptural patterns."
                    outOfRangeHint={{
                      low: 'Full-bleed rim — spare matches pattern.',
                    }}
                    onChange={(topFadeMm) => onUpdateWallPattern({ topFadeMm })}
                  />
                  <PrecisionSlider
                    compact
                    label="Foot Margin"
                    value={pattern.bottomFadeMm}
                    min={0}
                    max={40}
                    step={1}
                    unit="mm"
                    safeRange={[8, 40]}
                    recommendedValue={10}
                    helpText="Keeps the bottom foot ring smooth so finished vessels sit level on tables and kiln shelves without sharp edges chipping."
                    outOfRangeHint={{
                      low: 'Full-bleed foot — check bottom edge sharpness.',
                    }}
                    onChange={(bottomFadeMm) => onUpdateWallPattern({ bottomFadeMm })}
                  />
                </div>

                <PrecisionSlider
                  compact
                  label="Phase Offset"
                  value={pattern.phaseDeg}
                  min={0}
                  max={360}
                  step={5}
                  unit="°"
                  onChange={(phaseDeg) => onUpdateWallPattern({ phaseDeg })}
                />

                {radialMulti && pattern.type !== 'throwing_rings' && (
                  <div className="flex items-center justify-between rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--studio-text-secondary)]">
                      <Lock strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-sage)]" />
                      <span>Align to Mould Parts (×{partCount})</span>
                    </div>
                    <ToggleSwitch
                      checked={pattern.alignToMouldParts}
                      onChange={(alignToMouldParts) =>
                        onUpdateWallPattern({ alignToMouldParts })
                      }
                    />
                  </div>
                )}

                {showSeamFeather && (
                  <PrecisionSlider
                    compact
                    label={
                      splitMode === 'planar_2part'
                        ? 'Seam Feather (Planar 2-Part)'
                        : `Seam Feather (${partCount}-Part Radial)`
                    }
                    value={pattern.seamFeatherDeg}
                    min={0}
                    max={18}
                    step={1}
                    unit="°"
                    onChange={(seamFeatherDeg) => onUpdateWallPattern({ seamFeatherDeg })}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Backwards-Compatible Legacy Polygonal Facets & Classic Flutes */}
      <div className="border-t border-[var(--studio-border)] pt-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setLegacyOpen((v) => !v)}
            className="flex min-w-0 flex-1 items-center gap-1 py-0.5 text-left text-[10.5px] font-semibold tracking-[0.06em] text-[var(--studio-muted)] uppercase transition hover:text-[var(--studio-text)]"
          >
            <ChevronRight
              strokeWidth={1.6}
              className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                legacyOpen ? 'rotate-90' : ''
              }`}
            />
            <span className="truncate">Polygonal Facets &amp; Classic Flutes</span>
          </button>
          <ToggleSwitch
            checked={modifiers.enabled}
            onChange={(enabled) => {
              onUpdate({ enabled });
              if (enabled) setLegacyOpen(true);
            }}
          />
        </div>

        {legacyOpen && (
          <div className="mt-2.5 space-y-3">
            {!modifiers.enabled ? (
              <p className="text-[11px] leading-relaxed text-[var(--studio-dim)]">
                Optional legacy radial facets and sine/rib/concave flutes. Can be combined directly
                with any smooth wall pattern above.
              </p>
            ) : (
              <>
                {radialMulti && (
                  <div className="flex items-center justify-between rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-recessed)] px-2.5 py-2">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--studio-text-secondary)]">
                      <Lock strokeWidth={1.5} className="h-3.5 w-3.5 text-[var(--studio-sage)]" />
                      <span>Symmetry Lock (×{partCount})</span>
                    </div>
                    <ToggleSwitch
                      checked={modifiers.symmetryLock}
                      onChange={(checked) => onUpdate({ symmetryLock: checked })}
                    />
                  </div>
                )}

                <SegmentedControl<FluteStyle>
                  size="sm"
                  value={modifiers.fluteStyle}
                  onChange={(fluteStyle) => onUpdate({ fluteStyle })}
                  options={[
                    { value: 'sine', label: 'Sine' },
                    { value: 'rib', label: 'Rib' },
                    { value: 'concave', label: 'Concave' },
                  ]}
                />

                <PrecisionSlider
                  label="Radial Facets"
                  value={modifiers.facetCount}
                  min={0}
                  max={24}
                  step={1}
                  displaySuffix={modifiers.facetCount === 0 ? ' (off)' : ''}
                  onChange={(v) => onUpdate({ facetCount: v })}
                />
                <PrecisionSlider
                  label="Flute Count"
                  value={modifiers.fluteCount}
                  min={0}
                  max={36}
                  step={1}
                  displaySuffix={modifiers.fluteCount === 0 ? ' (off)' : ''}
                  onChange={(v) => onUpdate({ fluteCount: v })}
                />
                <PrecisionSlider
                  label="Flute Depth"
                  value={modifiers.fluteDepthMm}
                  min={0}
                  max={6}
                  step={0.2}
                  unit="mm"
                  precision={1}
                  onChange={(v) => onUpdate({ fluteDepthMm: v })}
                />
                <PrecisionSlider
                  label="Helical Twist"
                  value={modifiers.twistDeg}
                  min={-120}
                  max={120}
                  step={5}
                  unit="°"
                  onChange={(v) => onUpdate({ twistDeg: v })}
                />
                <div className="grid grid-cols-2 gap-3">
                  <PrecisionSlider
                    compact
                    label="Bottom Fade"
                    value={Math.round(modifiers.bottomFadeRatio * 100)}
                    min={0}
                    max={40}
                    step={2}
                    unit="%"
                    onChange={(v) => onUpdate({ bottomFadeRatio: v / 100 })}
                  />
                  <PrecisionSlider
                    compact
                    label="Top Fade"
                    value={Math.round(modifiers.topFadeRatio * 100)}
                    min={0}
                    max={40}
                    step={2}
                    unit="%"
                    onChange={(v) => onUpdate({ topFadeRatio: v / 100 })}
                  />
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
