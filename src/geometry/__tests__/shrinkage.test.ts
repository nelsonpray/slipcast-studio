import { describe, expect, it } from 'vitest';
import type { ProfileCurve } from '../../types/project';
import {
  firedToWet,
  measureProfileBounds,
  scaleProfileForShrinkage,
  shrinkageScaleFactor,
  wetToFired,
} from '../shrinkage';

describe('clay shrinkage compensation 1 / (1 - s)', () => {
  it('computes exact 1 / (1 - s) scaling factor', () => {
    expect(shrinkageScaleFactor(0)).toBe(1);
    expect(shrinkageScaleFactor(0.1)).toBeCloseTo(1 / 0.9, 10);
    expect(shrinkageScaleFactor(0.12)).toBeCloseTo(1 / 0.88, 10);
    expect(shrinkageScaleFactor(0.15)).toBeCloseTo(1 / 0.85, 10);
  });

  it('round-trips fired -> wet -> fired dimensions accurately', () => {
    for (const s of [0, 0.06, 0.12, 0.18, 0.25]) {
      const firedMm = 120;
      const wetMm = firedToWet(firedMm, s);
      expect(wetMm).toBeGreaterThanOrEqual(firedMm);
      expect(wetToFired(wetMm, s)).toBeCloseTo(firedMm, 9);
    }
  });

  it('scales profile radii and heights when applyShrinkage is true and preserves when false', () => {
    const profile: ProfileCurve = {
      presetId: 'custom',
      radialSegments: 48,
      shrinkageRate: 0.12,
      applyShrinkage: true,
      points: [
        { id: 'p0', r: 30, y: 0 },
        { id: 'p1', r: 44, y: 88 },
      ],
    };

    const scaled = scaleProfileForShrinkage(profile);
    const bounds = measureProfileBounds(scaled.points);
    expect(bounds.heightMm).toBeCloseTo(100, 6); // 88 / 0.88 === 100
    expect(bounds.maxRadiusMm).toBeCloseTo(50, 6); // 44 / 0.88 === 50

    const unscaled = scaleProfileForShrinkage({ ...profile, applyShrinkage: false });
    const rawBounds = measureProfileBounds(unscaled.points);
    expect(rawBounds.heightMm).toBeCloseTo(88, 6);
    expect(rawBounds.maxRadiusMm).toBeCloseTo(44, 6);
  });

  it('rejects out-of-range or non-finite shrinkage rates', () => {
    expect(() => shrinkageScaleFactor(-0.01)).toThrow();
    expect(() => shrinkageScaleFactor(0.5)).toThrow();
    expect(() => shrinkageScaleFactor(1)).toThrow();
    expect(() => shrinkageScaleFactor(Number.NaN)).toThrow();
  });
});
