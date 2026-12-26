import { describe, expect, it } from 'vitest';
import { packItemsOntoPlates, type PackableItem } from '../bedPacking';

describe('2D MaxRects bed packing', () => {
  it('packs items cleanly with 8 mm spacing and centers within [0..bedX, 0..bedY]', () => {
    const items: PackableItem[] = [
      { id: 'a', name: 'A', widthMm: 90, depthMm: 90, heightMm: 20 },
      { id: 'b', name: 'B', widthMm: 100, depthMm: 60, heightMm: 10 },
      { id: 'c', name: 'C', widthMm: 100, depthMm: 60, heightMm: 10 },
      { id: 'd', name: 'D', widthMm: 80, depthMm: 80, heightMm: 30 },
    ];

    const plates = packItemsOntoPlates(items, {
      bedWidthMm: 256,
      marginMm: 6,
      gapMm: 8,
      allowRotate90: true,
    });

    expect(plates).toHaveLength(1);
    const p = plates[0];
    expect(p.placements).toHaveLength(4);

    // Every item strictly inside [0..256, 0..256] (and margin)
    for (const pl of p.placements) {
      expect(pl.minX).toBeGreaterThanOrEqual(6 - 1e-4);
      expect(pl.minY).toBeGreaterThanOrEqual(6 - 1e-4);
      expect(pl.maxX).toBeLessThanOrEqual(250 + 1e-4);
      expect(pl.maxY).toBeLessThanOrEqual(250 + 1e-4);
    }

    // Zero overlap and at least 8 mm spacing on X or Y between every pair
    for (let i = 0; i < p.placements.length; i++) {
      for (let j = i + 1; j < p.placements.length; j++) {
        const a = p.placements[i];
        const b = p.placements[j];
        const gapX = Math.max(a.minX - b.maxX, b.minX - a.maxX);
        const gapY = Math.max(a.minY - b.maxY, b.minY - a.maxY);
        expect(Math.max(gapX, gapY)).toBeGreaterThanOrEqual(8 - 1e-4);
      }
    }
  });

  it('automatically splits overflow into numbered plates when items exceed one bed', () => {
    const items: PackableItem[] = Array.from({ length: 6 }, (_, i) => ({
      id: `p${i}`,
      name: `Part ${i}`,
      widthMm: 100,
      depthMm: 100,
      heightMm: 15,
    }));

    const plates = packItemsOntoPlates(items, {
      bedWidthMm: 220,
      marginMm: 6,
      gapMm: 8,
    });

    expect(plates.length).toBeGreaterThanOrEqual(2);
    expect(plates.map((p) => p.plateNumber)).toEqual(
      plates.map((_, idx) => idx + 1)
    );
    const totalPlaced = plates.reduce((s, p) => s + p.placements.length, 0);
    expect(totalPlaced).toBe(6);

    for (const plate of plates) {
      for (const pl of plate.placements) {
        expect(pl.minX).toBeGreaterThanOrEqual(0);
        expect(pl.minY).toBeGreaterThanOrEqual(0);
        expect(pl.maxX).toBeLessThanOrEqual(220);
        expect(pl.maxY).toBeLessThanOrEqual(220);
      }
    }
  });
});
