import { describe, expect, it } from 'vitest';
import { SLOPE_RISE, seededRandom, slopeLift } from '../../components/roadScene/math';
import { createLoopCurve } from '../../components/roadScene/terrain';
import { worldShape } from '../../services/fit/worldShapes';

describe('seededRandom', () => {
  it('repeats the same sequence for the same seed, in [0, 1)', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const values = Array.from({ length: 1000 }, () => a());
    expect(Array.from({ length: 1000 }, () => b())).toEqual(values);
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(new Set(values).size).toBeGreaterThan(990);
  });

  it('accepts 0 and negative seeds and gives different sequences for different seeds', () => {
    expect(seededRandom(0)()).toBeGreaterThanOrEqual(0);
    expect(seededRandom(-5)()).toBeGreaterThanOrEqual(0);
    expect(seededRandom(1)()).not.toBe(seededRandom(2)());
  });
});

describe('slopeLift', () => {
  it('is flat on the road and rises with the square of the distance from its edge', () => {
    expect(slopeLift('valley', 3, 4)).toBe(0);
    expect(slopeLift('valley', -4, 4)).toBe(0);
    expect(slopeLift('valley', 96, 4)).toBeCloseTo(SLOPE_RISE.valley);
    expect(slopeLift('valley', -50, 4)).toBeCloseTo(((46 / 92) ** 2) * SLOPE_RISE.valley);
  });

  it('stays flat in the flat worlds', () => {
    expect(slopeLift('coast', 96, 4)).toBe(0);
    expect(slopeLift('alps', 96, 4)).toBeCloseTo(70);
  });
});

describe('createLoopCurve', () => {
  it('is a closed curve through every sixth point of the world shape', () => {
    const curve = createLoopCurve('valley');
    const { points } = worldShape('valley');
    expect(curve.closed).toBe(true);
    expect(curve.points.length).toBe(Math.ceil(points.length / 6));
    expect(curve.points[1].x).toBe(points[6].x);
    expect(curve.getPointAt(0).distanceTo(curve.getPointAt(1))).toBeLessThan(1e-6);
  });
});
