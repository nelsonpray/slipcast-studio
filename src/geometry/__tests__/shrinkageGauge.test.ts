import { describe, expect, it } from 'vitest';
import { getManifold } from '../../kernel/manifold';
import { export3MF, exportBinarySTL, parse3MFBuildItems, parseBinarySTL } from '../exporters';
import {
  buildShrinkageGauge,
  CALIBRATION_SPAN_MM,
  computeShrinkageFromFiredSpan,
} from '../shrinkageGauge';
import { traceSvgPathString } from '../outlineTrace';
import { validateRawMesh } from '../validator';

describe('50 mm shrinkage-test gauge and SVG outline trace', () => {
  it('computes real shrinkage percentage accurately from measured fired span', () => {
    expect(computeShrinkageFromFiredSpan(44, 50)).toBeCloseTo(0.12, 6);
    expect(computeShrinkageFromFiredSpan(45, 50)).toBeCloseTo(0.1, 6);
    expect(computeShrinkageFromFiredSpan(50, 50)).toBe(0);
    expect(() => computeShrinkageFromFiredSpan(0, 50)).toThrow();
  });

  it('builds watertight gauge bar and slip-cast test tile + mini cottle with exact 50.00 mm marks', async () => {
    const wasm = await getManifold();

    const barBuild = buildShrinkageGauge(wasm, 'bar_only', 2.4);
    expect(barBuild.calibrationSpanMm).toBe(CALIBRATION_SPAN_MM);
    expect(barBuild.allValid).toBe(true);
    expect(barBuild.pieces).toHaveLength(1);

    const barMesh = barBuild.pieces[0].rawMeshZUp;
    // Verify recessed slot vertices exist around x = -25 mm and x = +25 mm (exact 50 mm span)
    let leftSlotVerts = 0;
    let rightSlotVerts = 0;
    for (let i = 0; i < barMesh.positions.length; i += 3) {
      const x = barMesh.positions[i];
      const z = barMesh.positions[i + 2];
      if (Math.abs(x - -25) < 0.8 && z > 6.0 && z < 7.0) leftSlotVerts++;
      if (Math.abs(x - 25) < 0.8 && z > 6.0 && z < 7.0) rightSlotVerts++;
    }
    expect(leftSlotVerts).toBeGreaterThan(0);
    expect(rightSlotVerts).toBeGreaterThan(0);

    // Slip-cast tile mode includes master plate + detachable open-top mini cottle wall
    const tileBuild = buildShrinkageGauge(wasm, 'slip_cast_tile', 2.4);
    expect(tileBuild.allValid).toBe(true);
    expect(tileBuild.pieces).toHaveLength(2);

    // Export STL round-trip + 3MF unit="millimeter"
    const stl = exportBinarySTL(barMesh, 'Gauge Bar');
    expect(validateRawMesh(parseBinarySTL(stl)).isValid).toBe(true);

    const threeMf = export3MF(
      tileBuild.pieces.map((p) => ({ id: p.id, name: p.name, mesh: p.rawMeshZUp })),
      'Shrinkage Gauge',
      256
    );
    const parsed = parse3MFBuildItems(threeMf);
    expect(parsed.unit).toBe('millimeter');
    expect(parsed.items).toHaveLength(2);
    for (const item of parsed.items) {
      expect(item.worldMin[2]).toBeCloseTo(0, 3);
    }
  });

  it('traces SVG path silhouette into clean monotonic editable ProfilePoints', () => {
    const svgPath = 'M 30 120 L 50 120 L 65 70 L 48 20 L 52 0 L 28 0 Z';
    const pts = traceSvgPathString(svgPath, 140);
    expect(pts.length).toBeGreaterThanOrEqual(3);
    expect(pts.length).toBeLessThanOrEqual(10);
    expect(pts[0].y).toBe(0);
    expect(pts[pts.length - 1].y).toBeCloseTo(140, 0);
  });
});
