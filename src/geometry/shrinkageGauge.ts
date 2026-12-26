import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { extractRawMeshZUp } from '../kernel/coords';
import { ManifoldScope } from '../kernel/manifold';
import type { MeshValidationReport, RawMeshZUp } from '../types/project';
import { validateRawMesh } from './validator';

export type ShrinkageGaugeMode = 'bar_only' | 'slip_cast_tile';

export const CALIBRATION_SPAN_MM = 50;

export interface ShrinkageGaugePiece {
  id: string;
  name: string;
  filename: string;
  rawMeshZUp: RawMeshZUp;
  validation: MeshValidationReport;
}

export interface ShrinkageGaugeBuild {
  mode: ShrinkageGaugeMode;
  calibrationSpanMm: number;
  pieces: ShrinkageGaugePiece[];
  allValid: boolean;
}

/**
 * Calculates linear clay shrinkage fraction s = (wetSpan - firedSpan) / wetSpan.
 * Example: 50 mm wet mark shrinks to 44 mm fired => s = 0.12 (12.0%).
 */
export function computeShrinkageFromFiredSpan(
  firedSpanMm: number,
  wetSpanMm = CALIBRATION_SPAN_MM
): number {
  if (!Number.isFinite(firedSpanMm) || firedSpanMm <= 0) {
    throw new Error('Measured fired span must be a positive number.');
  }
  if (firedSpanMm >= wetSpanMm) {
    return 0;
  }
  return Math.min(0.45, Math.max(0, (wetSpanMm - firedSpanMm) / wetSpanMm));
}

function buildTaperedGaugeBar(wasm: ManifoldToplevel, scope: ManifoldScope): Manifold {
  const len = 74;
  const width = 24;
  const height = 8;
  const draftInset = 0.7; // ~5° outward release draft

  // Tapered prism using hull of bottom (larger) and top (smaller) rectangles for clean release
  const bottom = scope.track(wasm.Manifold.cube([len, width, 0.4], true));
  const bottomPlaced = scope.track(bottom.translate([0, 0, 0.2]));
  const top = scope.track(
    wasm.Manifold.cube([len - draftInset * 2, width - draftInset * 2, 0.4], true)
  );
  const topPlaced = scope.track(top.translate([0, 0, height - 0.2]));
  let bar = scope.track(wasm.Manifold.hull([bottomPlaced, topPlaced]));

  // Exact 50.00 mm recessed primary calibration marks at x = -25.0 mm and x = +25.0 mm
  const markDepth = 1.6;
  const primaryWidth = 1.2;
  for (const mx of [-25, 25]) {
    const slot = scope.track(
      scope
        .track(wasm.Manifold.cube([primaryWidth, width - 5, markDepth + 1], true))
        .translate([mx, 0, height - markDepth * 0.5 + 0.5])
    );
    bar = scope.track(bar.subtract(slot));
  }

  // 10 mm intermediate calibration ticks at x = -15, -5, +5, +15
  for (const tx of [-15, -5, 5, 15]) {
    const tick = scope.track(
      scope
        .track(wasm.Manifold.cube([0.8, 9, 1.1], true))
        .translate([tx, -3.5, height - 0.45])
    );
    bar = scope.track(bar.subtract(tick));
  }

  // Hanging hole Ø5 mm at left end (x = -31 mm)
  const hole = scope.track(
    scope.track(wasm.Manifold.cylinder(height + 6, 2.5, 2.5, 20, true)).translate([-31, 0, height / 2])
  );
  bar = scope.track(bar.subtract(hole));

  return bar;
}

/**
 * Generates the printable 50.00 mm Shrinkage-Test Gauge.
 * - 'bar_only': standalone tapered gauge bar for clay pressing / slab testing.
 * - 'slip_cast_tile': gauge bar fused to a pouring base plate + detachable open-top mini
 *   cottle wall so you can pour a small plaster test tile for true liquid slip shrinkage testing.
 */
export function buildShrinkageGauge(
  wasm: ManifoldToplevel,
  mode: ShrinkageGaugeMode = 'bar_only',
  caseWallMm = 2.4
): ShrinkageGaugeBuild {
  const scope = new ManifoldScope();
  try {
    const bar = buildTaperedGaugeBar(wasm, scope);
    const pieces: ShrinkageGaugePiece[] = [];

    const addPiece = (solid: Manifold, id: string, name: string, filename: string) => {
      const bbox = solid.boundingBox();
      const grounded = scope.track(solid.translate([0, 0, -bbox.min[2]]));
      const rawMeshZUp = extractRawMeshZUp(grounded);
      const validation = validateRawMesh(rawMeshZUp, {
        status: grounded.status(),
        genus: grounded.genus(),
      });
      pieces.push({ id, name, filename, rawMeshZUp, validation });
    };

    if (mode === 'bar_only') {
      addPiece(
        bar,
        'shrinkage-gauge-bar',
        'Shrinkage-Test Gauge Bar (50 mm)',
        'shrinkage_gauge_50mm_bar.stl'
      );
    } else {
      const wall = Math.max(1.6, caseWallMm);
      const clearance = 0.3;
      const tileW = 86;
      const tileD = 38;
      const plateThick = 4.0;
      const cottleH = 20;

      // Master base plate + fused 50.00 mm gauge bar
      const plate = scope.track(
        scope
          .track(wasm.Manifold.cube([tileW + wall * 2 + 2, tileD + wall * 2 + 2, plateThick], true))
          .translate([0, 0, plateThick * 0.5])
      );
      const barOnPlate = scope.track(bar.translate([0, 0, plateThick - 0.3]));
      const master = scope.track(plate.add(barOnPlate));

      addPiece(
        master,
        'shrinkage-gauge-tile-master',
        'Slip-Cast Tile Master (50 mm)',
        'shrinkage_gauge_tile_master.stl'
      );

      // Detachable open-top mini cottle wall wrapping master plate
      const outer = scope.track(
        scope
          .track(
            wasm.Manifold.cube(
              [tileW + clearance * 2 + wall * 2, tileD + clearance * 2 + wall * 2, cottleH],
              true
            )
          )
          .translate([0, 0, cottleH * 0.5])
      );
      const inner = scope.track(
        scope
          .track(wasm.Manifold.cube([tileW + clearance * 2, tileD + clearance * 2, cottleH + 6], true))
          .translate([0, 0, cottleH * 0.5])
      );
      let cottle = scope.track(outer.subtract(inner));

      // Two side binder-clip clamping ears for secure pour seal
      for (const sx of [-1, 1]) {
        const ear = scope.track(
          scope
            .track(wasm.Manifold.cube([10, 6, cottleH], true))
            .translate([sx * (tileW / 2 + clearance + wall + 4), 0, cottleH * 0.5])
        );
        cottle = scope.track(cottle.add(ear));
      }

      addPiece(
        cottle,
        'shrinkage-gauge-mini-cottle',
        'Gauge Mini Cottle Wall',
        'shrinkage_gauge_mini_cottle.stl'
      );
    }

    return {
      mode,
      calibrationSpanMm: CALIBRATION_SPAN_MM,
      pieces,
      allValid: pieces.every((p) => p.validation.isValid),
    };
  } finally {
    scope.dispose();
  }
}
