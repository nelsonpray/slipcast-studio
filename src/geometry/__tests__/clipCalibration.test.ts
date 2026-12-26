import { describe, expect, it } from 'vitest';
import { getManifold } from '../../kernel/manifold';
import { buildClipFitCalibrationKit } from '../clips';
import { export3MFPlates, parse3MFBuildItems } from '../exporters';

describe('10-minute C-clip fit calibration kit', () => {
  it('produces 4 watertight, grounded, non-overlapping pieces that pack onto one compact 3MF plate', async () => {
    const wasm = await getManifold();
    const kit = buildClipFitCalibrationKit(wasm);

    expect(kit.pieces).toHaveLength(4);
    expect(kit.allValid).toBe(true);

    for (const piece of kit.pieces) {
      expect(piece.validation.isValid).toBe(true);
      expect(piece.validation.boundaryEdges).toBe(0);
      expect(piece.validation.nonManifoldEdges).toBe(0);
      expect(piece.validation.boundsZUp.min[2]).toBeCloseTo(0, 4);
    }

    // Verify 1 / 2 / 3 tactile dots assigned to 0.15 / 0.20 / 0.25 mm clips
    const clips = kit.pieces.filter((p) => p.dotCount !== undefined);
    expect(clips.map((c) => [c.clearanceMm, c.dotCount])).toEqual([
      [0.15, 1],
      [0.2, 2],
      [0.25, 3],
    ]);

    const plates = export3MFPlates(
      kit.pieces.map((p) => ({ id: p.id, name: p.name, mesh: p.rawMeshZUp })),
      {
        title: 'SlipCast C-Clip Fit Calibration Kit',
        bedWidthMm: 256,
        bedDepthMm: 256,
        gapMm: 8,
        marginMm: 6,
        filenamePrefix: 'c_clip_fit_test',
      }
    );

    expect(plates).toHaveLength(1);
    const parsed = parse3MFBuildItems(plates[0].bytes);
    expect(parsed.unit).toBe('millimeter');
    expect(parsed.items).toHaveLength(4);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const item of parsed.items) {
      expect(item.worldMin[2]).toBeCloseTo(0, 4);
      minX = Math.min(minX, item.worldMin[0]);
      minY = Math.min(minY, item.worldMin[1]);
      maxX = Math.max(maxX, item.worldMax[0]);
      maxY = Math.max(maxY, item.worldMax[1]);
    }

    // Pairwise zero XY overlap check
    for (let i = 0; i < parsed.items.length; i++) {
      for (let j = i + 1; j < parsed.items.length; j++) {
        const a = parsed.items[i];
        const b = parsed.items[j];
        const overlapX = Math.min(a.worldMax[0], b.worldMax[0]) - Math.max(a.worldMin[0], b.worldMin[0]);
        const overlapY = Math.min(a.worldMax[1], b.worldMax[1]) - Math.max(a.worldMin[1], b.worldMin[1]);
        expect(overlapX > 0 && overlapY > 0).toBe(false);
      }
    }

    // Compact footprint (~75×55 mm range) suitable for a ~10-minute calibration print
    expect(maxX - minX).toBeLessThanOrEqual(95);
    expect(maxY - minY).toBeLessThanOrEqual(75);
  });
});
