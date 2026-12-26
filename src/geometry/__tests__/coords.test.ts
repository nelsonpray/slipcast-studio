import { describe, expect, it } from 'vitest';
import {
  BASE_PULL_DIR_Y_UP,
  BASE_PULL_DIR_Z_UP,
  computeRadialPullDirZUp,
  yUpToZUp,
  zUpToYUp,
} from '../../kernel/coords';
import type { Vec3 } from '../../types/project';

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

describe('coordinate contract (1 unit = 1 mm, Y-up viewport <-> Z-up export)', () => {
  it('round-trips arbitrary points between Z-up and Y-up', () => {
    const samples: Vec3[] = [
      [0, 0, 0],
      [12.5, -34.2, 88.9],
      [-50, 22, 0.25],
      [0, 0, 140],
    ];
    for (const p of samples) {
      const roundTrip = yUpToZUp(zUpToYUp(p));
      expect(roundTrip[0]).toBeCloseTo(p[0], 9);
      expect(roundTrip[1]).toBeCloseTo(p[1], 9);
      expect(roundTrip[2]).toBeCloseTo(p[2], 9);
    }
  });

  it('maps +Z up (export) to +Y up (Three.js viewport)', () => {
    const up = zUpToYUp([0, 0, 1]);
    expect(up[0]).toBeCloseTo(0);
    expect(up[1]).toBeCloseTo(1);
    expect(up[2]).toBeCloseTo(0);
  });

  it('preserves right-handedness and signed tetrahedron volume (det = +1)', () => {
    const a: Vec3 = [10, 5, 2];
    const b: Vec3 = [30, 12, 8];
    const c: Vec3 = [8, 44, 15];

    const volZUp = dot(a, cross(b, c)) / 6;
    const volYUp = dot(zUpToYUp(a), cross(zUpToYUp(b), zUpToYUp(c))) / 6;

    expect(volYUp).toBeCloseTo(volZUp, 9);
  });

  it('computes unit per-piece pull vectors spaced 120° apart for a 3-piece + base mould', () => {
    const d0 = computeRadialPullDirZUp(0, (2 * Math.PI) / 3);
    const d1 = computeRadialPullDirZUp((2 * Math.PI) / 3, (4 * Math.PI) / 3);
    const d2 = computeRadialPullDirZUp((4 * Math.PI) / 3, 2 * Math.PI);

    for (const d of [d0, d1, d2]) {
      expect(Math.hypot(d[0], d[1], d[2])).toBeCloseTo(1, 9);
      expect(d[2]).toBeCloseTo(0, 9);
    }

    // Dot product between adjacent 120° pull vectors = cos(120°) = -0.5
    expect(dot(d0, d1)).toBeCloseTo(-0.5, 9);
    expect(dot(d1, d2)).toBeCloseTo(-0.5, 9);
    expect(dot(d2, d0)).toBeCloseTo(-0.5, 9);

    // Base pulls strictly downward
    expect(BASE_PULL_DIR_Z_UP).toEqual([0, 0, -1]);
    expect(BASE_PULL_DIR_Y_UP[0]).toBeCloseTo(0);
    expect(BASE_PULL_DIR_Y_UP[1]).toBeCloseTo(-1);
    expect(BASE_PULL_DIR_Y_UP[2]).toBeCloseTo(0);
  });
});
