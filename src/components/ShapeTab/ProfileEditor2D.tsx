import { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { scaleProfileForShrinkage } from '../../geometry/shrinkage';
import { computeSpareTopRadius, sampleProfileCurve } from '../../geometry/spline';
import type { MouldConfig, ProfileCurve, ProfilePoint } from '../../types/project';

interface ProfileEditor2DProps {
  profile: ProfileCurve;
  mould: MouldConfig;
  showSpareCollar: boolean;
  onChangePoints: (points: ProfilePoint[]) => void;
}

const SVG_W = 320;
const SVG_H = 264;
const PAD_LEFT = 34;
const PAD_RIGHT = 14;
const PAD_TOP = 18;
const PAD_BOTTOM = 28;
const MAX_R_MM = 110;
const MAX_Y_MM = 220;

export function ProfileEditor2D({
  profile,
  mould,
  showSpareCollar,
  onChangePoints,
}: ProfileEditor2DProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const plotW = SVG_W - PAD_LEFT - PAD_RIGHT;
  const plotH = SVG_H - PAD_TOP - PAD_BOTTOM;
  const centerX = PAD_LEFT + plotW / 2;
  const halfPlotW = plotW / 2;

  // Positive r plots on the right half; mirrored silhouette plots on the left half (-r)
  const toXRight = (r: number) => centerX + (r / MAX_R_MM) * halfPlotW;
  const toXLeft = (r: number) => centerX - (r / MAX_R_MM) * halfPlotW;
  const toY = (y: number) => PAD_TOP + plotH - (y / MAX_Y_MM) * plotH;

  const fromClient = (clientX: number, clientY: number): { r: number; y: number } => {
    const rect = svgRef.current!.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * SVG_W;
    const sy = ((clientY - rect.top) / rect.height) * SVG_H;
    const r = Math.max(4, Math.min(MAX_R_MM - 2, ((sx - centerX) / halfPlotW) * MAX_R_MM));
    const y = Math.max(0, Math.min(MAX_Y_MM - 2, ((PAD_TOP + plotH - sy) / plotH) * MAX_Y_MM));
    return { r: Math.round(r * 2) / 2, y: Math.round(y * 2) / 2 };
  };

  const firedSamples = sampleProfileCurve(profile.points, 8);
  const wetProfile = scaleProfileForShrinkage(profile);
  const wetSamples = sampleProfileCurve(wetProfile.points, 8);

  const buildPathSide = (pts: [number, number][], side: 'right' | 'left') => {
    if (pts.length === 0) return '';
    const mapX = side === 'right' ? toXRight : toXLeft;
    return pts
      .map(([r, y], i) => `${i === 0 ? 'M' : 'L'} ${mapX(r).toFixed(1)} ${toY(y).toFixed(1)}`)
      .join(' ');
  };

  const buildFilledHalf = (pts: [number, number][], side: 'right' | 'left') => {
    if (pts.length === 0) return '';
    const last = pts[pts.length - 1];
    return `${buildPathSide([[0, 0], ...pts, [0, last[1]]], side)} Z`;
  };

  const firedRim = firedSamples[firedSamples.length - 1] ?? [30, 100];
  const wetRim = wetSamples[wetSamples.length - 1] ?? [30, 100];
  const spareTopR = computeSpareTopRadius(wetRim[0], mould.spareHeightMm, mould.spareTaperDeg);
  const spareTopY = wetRim[1] + mould.spareHeightMm;

  const activeNodeId = hoveredId ?? draggingId ?? selectedId;
  const activeNode = activeNodeId ? profile.points.find((p) => p.id === activeNodeId) : null;

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingId || !svgRef.current) return;
    const { r, y } = fromClient(e.clientX, e.clientY);
    const next = profile.points.map((pt, idx) => {
      if (pt.id !== draggingId) return pt;
      return { ...pt, r, y: idx === 0 ? 0 : y };
    });
    next.sort((a, b) => a.y - b.y);
    onChangePoints(next);
  };

  const endDrag = (e?: React.PointerEvent<Element>) => {
    if (e && draggingId) {
      try {
        (e.target as Element).releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture already released
      }
    }
    setDraggingId(null);
  };

  const handleDoubleClickPlot = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const { r, y } = fromClient(e.clientX, e.clientY);
    const newId = `p_${Date.now().toString(36)}`;
    const next = [...profile.points, { id: newId, r, y: Math.max(2, y) }].sort(
      (a, b) => a.y - b.y
    );
    setSelectedId(newId);
    onChangePoints(next);
  };

  const handleAddMidpointNode = () => {
    const pts = profile.points;
    if (pts.length < 2) return;
    const selIdx = selectedId ? pts.findIndex((p) => p.id === selectedId) : -1;
    const idx = selIdx >= 0 && selIdx < pts.length - 1 ? selIdx : Math.floor(pts.length / 2) - 1;
    const a = pts[Math.max(0, idx)];
    const b = pts[Math.min(pts.length - 1, idx + 1)];
    const newId = `p_${Date.now().toString(36)}`;
    const newPt: ProfilePoint = {
      id: newId,
      r: Math.round(((a.r + b.r) / 2) * 2) / 2,
      y: Math.round(((a.y + b.y) / 2) * 2) / 2,
    };
    const next = [...pts, newPt].sort((p1, p2) => p1.y - p2.y);
    setSelectedId(newId);
    onChangePoints(next);
  };

  const handleDeleteSelected = () => {
    if (!selectedId || profile.points.length <= 2) return;
    const idx = profile.points.findIndex((p) => p.id === selectedId);
    if (idx <= 0) return;
    const next = profile.points.filter((p) => p.id !== selectedId);
    setSelectedId(null);
    onChangePoints(next);
  };

  const canDelete =
    selectedId !== null &&
    profile.points.length > 2 &&
    profile.points.findIndex((p) => p.id === selectedId) > 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[10.5px] font-semibold tracking-[0.09em] text-[var(--studio-muted)] uppercase">
            Profile Blueprint
          </div>
          <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[var(--studio-dim)]">
            {activeNode
              ? `r ${activeNode.r.toFixed(1)} · y ${activeNode.y.toFixed(1)} mm`
              : 'Drag nodes · Double-tap or + to add'}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleAddMidpointNode}
            className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"
            title="Add midpoint node"
          >
            <Plus strokeWidth={1.5} className="h-3 w-3" />
            Node
          </button>
          <button
            type="button"
            disabled={!canDelete}
            onClick={handleDeleteSelected}
            className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium text-[var(--studio-muted)] transition hover:bg-[var(--studio-danger-soft)] hover:text-[var(--studio-danger)] disabled:cursor-not-allowed disabled:opacity-30"
            title="Delete selected node"
          >
            <Trash2 strokeWidth={1.5} className="h-3 w-3" />
            Del
          </button>
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        className="w-full touch-none select-none rounded-xl border border-[var(--studio-border-strong)]"
        style={{ backgroundColor: 'var(--blueprint-bg)', touchAction: 'none' }}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={() => {
          setDraggingId(null);
          setHoveredId(null);
        }}
        onDoubleClick={handleDoubleClickPlot}
      >
        {/* Subtle vertical drafting grid (mirrored left + right) */}
        {[20, 40, 60, 80, 100].map((r) => (
          <g key={`rv-${r}`}>
            <line
              x1={toXRight(r)}
              y1={PAD_TOP}
              x2={toXRight(r)}
              y2={PAD_TOP + plotH}
              stroke={r % 40 === 0 ? 'var(--blueprint-grid-major)' : 'var(--blueprint-grid-minor)'}
              strokeWidth={1}
            />
            <line
              x1={toXLeft(r)}
              y1={PAD_TOP}
              x2={toXLeft(r)}
              y2={PAD_TOP + plotH}
              stroke={r % 40 === 0 ? 'var(--blueprint-grid-major)' : 'var(--blueprint-grid-minor)'}
              strokeWidth={1}
            />
          </g>
        ))}

        {/* Horizontal height grid lines + caliper tick labels */}
        {[0, 40, 80, 120, 160, 200].map((y) => (
          <g key={`y-${y}`}>
            <line
              x1={PAD_LEFT}
              y1={toY(y)}
              x2={SVG_W - PAD_RIGHT}
              y2={toY(y)}
              stroke={y === 0 ? 'var(--blueprint-axis)' : 'var(--blueprint-grid-major)'}
              strokeWidth={y === 0 ? 1.1 : 1}
            />
            <line
              x1={PAD_LEFT - 4}
              y1={toY(y)}
              x2={PAD_LEFT}
              y2={toY(y)}
              stroke="var(--blueprint-axis)"
              strokeWidth={1}
            />
            <text
              x={PAD_LEFT - 7}
              y={toY(y) + 3}
              textAnchor="end"
              fill="var(--blueprint-tick)"
              fontSize={8.5}
              fontFamily="IBM Plex Mono, ui-monospace, monospace"
            >
              {y}
            </text>
          </g>
        ))}

        {/* Bottom caliper ticks showing full diameter span */}
        {[40, 80].map((r) => (
          <g key={`rt-${r}`}>
            <line
              x1={toXRight(r)}
              y1={PAD_TOP + plotH}
              x2={toXRight(r)}
              y2={PAD_TOP + plotH + 4}
              stroke="var(--blueprint-axis)"
              strokeWidth={1}
            />
            <line
              x1={toXLeft(r)}
              y1={PAD_TOP + plotH}
              x2={toXLeft(r)}
              y2={PAD_TOP + plotH + 4}
              stroke="var(--blueprint-axis)"
              strokeWidth={1}
            />
            <text
              x={toXRight(r)}
              y={SVG_H - 12}
              textAnchor="middle"
              fill="var(--blueprint-tick)"
              fontSize={8}
              fontFamily="IBM Plex Mono, ui-monospace, monospace"
            >
              {r}
            </text>
            <text
              x={toXLeft(r)}
              y={SVG_H - 12}
              textAnchor="middle"
              fill="var(--blueprint-tick)"
              fontSize={8}
              fontFamily="IBM Plex Mono, ui-monospace, monospace"
            >
              {r}
            </text>
          </g>
        ))}

        {/* Tapered slip-well collar fill & dashed outline (symmetrical) */}
        {showSpareCollar && mould.spareHeightMm > 0.5 && (
          <polygon
            points={`${toXLeft(wetRim[0])},${toY(wetRim[1])} ${toXRight(wetRim[0])},${toY(
              wetRim[1]
            )} ${toXRight(spareTopR)},${toY(spareTopY)} ${toXLeft(spareTopR)},${toY(spareTopY)}`}
            fill="var(--blueprint-spare-fill)"
            stroke="var(--blueprint-spare-stroke)"
            strokeWidth={1.1}
            strokeDasharray="3 2"
          />
        )}

        {/* Mirrored LEFT half silhouette ghost (live symmetry preview) */}
        <path
          d={buildFilledHalf(firedSamples, 'left')}
          fill="var(--blueprint-ghost-fill)"
          stroke="none"
        />
        <path
          d={buildPathSide(firedSamples, 'left')}
          fill="none"
          stroke="var(--blueprint-ghost-stroke)"
          strokeWidth={1.35}
          strokeLinecap="round"
        />
        {profile.applyShrinkage && (
          <path
            d={buildPathSide(wetSamples, 'left')}
            fill="none"
            stroke="var(--blueprint-wet-stroke)"
            strokeOpacity={0.32}
            strokeWidth={1}
            strokeDasharray="3 3"
          />
        )}

        {/* Right half wet-scaled overlay curve */}
        {profile.applyShrinkage && (
          <>
            <path
              d={buildFilledHalf(wetSamples, 'right')}
              fill="var(--blueprint-wet-fill)"
              stroke="none"
            />
            <path
              d={buildPathSide(wetSamples, 'right')}
              fill="none"
              stroke="var(--blueprint-wet-stroke)"
              strokeWidth={1.3}
              strokeDasharray="4 3"
            />
          </>
        )}

        {/* Right half fired profile translucent fill + terracotta stroke */}
        <path
          d={buildFilledHalf(firedSamples, 'right')}
          fill="var(--studio-accent-soft)"
          stroke="none"
        />
        <path
          d={buildPathSide(firedSamples, 'right')}
          fill="none"
          stroke="var(--studio-accent)"
          strokeWidth={2}
          strokeLinecap="round"
        />

        {/* Center axis of revolution (r = 0) */}
        <line
          x1={centerX}
          y1={PAD_TOP - 5}
          x2={centerX}
          y2={PAD_TOP + plotH + 4}
          stroke="var(--blueprint-axis)"
          strokeWidth={1.15}
          strokeDasharray="4 3"
        />
        <text
          x={centerX}
          y={PAD_TOP - 7}
          textAnchor="middle"
          fill="var(--blueprint-tick)"
          fontSize={7.5}
          fontFamily="IBM Plex Mono, ui-monospace, monospace"
        >
          Ø AXIS
        </text>

        {/* Subtle fired height dimension callout */}
        <text
          x={Math.min(SVG_W - PAD_RIGHT - 28, toXRight(firedRim[0]) + 5)}
          y={toY(firedRim[1]) - 4}
          fill="var(--blueprint-tick)"
          fontSize={8}
          fontFamily="IBM Plex Mono, ui-monospace, monospace"
        >
          H {firedRim[1].toFixed(0)}
        </text>

        {/* Interactive control handles with generous invisible 22px touch hit targets */}
        {profile.points.map((pt, idx) => {
          const isSelected = pt.id === selectedId;
          const isHovered = pt.id === hoveredId || pt.id === draggingId;
          const cx = toXRight(pt.r);
          const cy = toY(pt.y);
          return (
            <g key={pt.id}>
              {(isSelected || isHovered) && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={8.5}
                  fill="var(--studio-accent-soft)"
                  stroke="var(--studio-accent-ring)"
                  strokeWidth={1}
                  pointerEvents="none"
                />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={isSelected || isHovered ? 5 : 4}
                fill={isSelected ? 'var(--studio-accent)' : 'var(--blueprint-node-fill)'}
                stroke={idx === 0 ? 'var(--studio-accent)' : 'var(--blueprint-node-stroke)'}
                strokeWidth={1.6}
                pointerEvents="none"
              />
              {/* Invisible 22px-radius touch-friendly hit target */}
              <circle
                cx={cx}
                cy={cy}
                r={22}
                fill="transparent"
                data-node-hit={pt.id}
                className="cursor-grab active:cursor-grabbing"
                onPointerEnter={() => setHoveredId(pt.id)}
                onPointerLeave={() => setHoveredId((cur) => (cur === pt.id ? null : cur))}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  try {
                    (e.target as Element).setPointerCapture(e.pointerId);
                  } catch {
                    // Ignore capture error on synthetic events
                  }
                  setSelectedId(pt.id);
                  setDraggingId(pt.id);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  endDrag(e);
                }}
                onPointerCancel={(e) => {
                  e.stopPropagation();
                  endDrag(e);
                }}
              />
            </g>
          );
        })}

        {/* Axis title */}
        <text
          x={centerX}
          y={SVG_H - 2}
          textAnchor="middle"
          fill="var(--blueprint-tick)"
          fontSize={8}
          fontFamily="IBM Plex Mono, ui-monospace, monospace"
        >
          symmetrical diameter profile (mm)
        </text>
      </svg>

      {/* Clean horizontal legend */}
      <div className="flex flex-wrap items-center gap-3 text-[10px] text-[var(--studio-muted)]">
        <span className="flex items-center gap-1.5">
          <span className="h-[2px] w-3 rounded-full bg-[var(--studio-accent)]" /> Fired
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0 w-3 border-t border-dashed border-[var(--blueprint-wet-stroke)]" />{' '}
          Wet cast
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0 w-3 border-t border-dashed border-[var(--blueprint-spare-stroke)]" />{' '}
          Slip well
        </span>
      </div>
    </div>
  );
}
