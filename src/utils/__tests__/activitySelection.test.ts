import { describe, expect, it } from 'vitest';
import { intervalTimeRange, latlngPerSample, selectionStatsFor, zoomSliceFor } from '../activitySelection';

const times = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

describe('latlngPerSample', () => {
  it('uses the latlng stream when aligned with the samples', () => {
    const latlng: [number, number][] = times.map((t) => [45, 7 + t / 1000]);
    expect(latlngPerSample({ timeSecs: times, latlng }, [])).toBe(latlng);
  });

  it('spreads the route over the time when there is no aligned stream', () => {
    const route: [number, number][] = [
      [45, 7],
      [45.5, 7.5],
      [46, 8],
    ];
    const out = latlngPerSample({ timeSecs: [0, 5, 10], latlng: [[1, 1]] }, route);
    expect(out).toEqual(route);
  });

  it('is null without samples or route', () => {
    expect(latlngPerSample(null, [])).toBeNull();
    expect(latlngPerSample({ timeSecs: times }, [])).toBeNull();
  });
});

describe('intervalTimeRange', () => {
  it('maps sample indices to chart time, also after stops were cut', () => {
    expect(intervalTimeRange({ timeSecs: times }, 2, 5)).toEqual([2, 5]);
    // Samples 3 and 4 were a stop: the chart keeps 0,1,2,5,6 at times 0..4.
    const trimmed = { timeSecs: [0, 1, 2, 3, 4], sourceIndex: [0, 1, 2, 5, 6] };
    expect(intervalTimeRange(trimmed, 1, 5)).toEqual([1, 3]);
  });

  it('refuses an empty or reversed interval', () => {
    expect(intervalTimeRange({ timeSecs: times }, 5, 5)).toBeNull();
    expect(intervalTimeRange({ timeSecs: times }, 6, 2)).toBeNull();
    expect(intervalTimeRange({ timeSecs: times })).toBeNull();
  });
});

describe('zoomSliceFor', () => {
  it('selects the samples inside the range', () => {
    expect(zoomSliceFor(times, [2.5, 6])).toEqual({ startIdx: 3, endIdx: 6, isZoomed: true });
  });

  it('is the whole ride without a range or with a range of one sample', () => {
    expect(zoomSliceFor(times, null)).toEqual({ startIdx: 0, endIdx: 9, isZoomed: false });
    expect(zoomSliceFor(times, [4, 4])).toEqual({ startIdx: 0, endIdx: 9, isZoomed: false });
    expect(zoomSliceFor([], [1, 2])).toBeNull();
  });
});

describe('selectionStatsFor', () => {
  it('sums climbing above 2 m of noise, and averages power, heart rate and speed', () => {
    const altitude = [100, 101, 100.5, 103, 106, 105, 104.5, 110, 109, 108];
    const series = { altitude, heartrate: times.map(() => 150), speed: times.map(() => 36) };
    const slice = { startIdx: 0, endIdx: 9, isZoomed: true };
    const stats = selectionStatsFor(slice, series, times, times.map(() => 250), null)!;
    expect(stats).toMatchObject({ startSec: 0, endSec: 9, durationSecs: 9, avgWatts: 250, avgHr: 150, avgSpeed: 36 });
    // No GPS: distance from the average speed, 36 km/h for 9 s.
    expect(stats.distanceM).toBeCloseTo(90);
    // 100 -> 103 -> 106 -> 110 climbs 10 m; 110 -> 108 descends 2 m; 1 m wiggles are ignored.
    expect(stats.gainM).toBe(10);
    expect(stats.lossM).toBe(2);
    // Over 50 m: grade from the first and last altitude, (108 - 100) / 90 m.
    expect(stats.gradePct).toBeCloseTo((8 / 90) * 100);
  });

  it('measures the distance on the GPS track and gives a grade over 50 m', () => {
    // 0.001 degrees of latitude is about 111 m.
    const latlng: [number, number][] = [
      [45, 7],
      [45.001, 7],
      [45.002, 7],
    ];
    const series = { altitude: [100, 105, 111], heartrate: null, speed: null };
    const stats = selectionStatsFor({ startIdx: 0, endIdx: 2, isZoomed: true }, series, [0, 30, 60], null, latlng)!;
    expect(stats.distanceM).toBeGreaterThan(220);
    expect(stats.distanceM).toBeLessThan(225);
    expect(stats.gradePct).toBeCloseTo((11 / stats.distanceM!) * 100);
    expect(stats.avgWatts).toBeNull();
  });

  it('gives no grade under 50 m', () => {
    const series = { altitude: [100, 104], heartrate: null, speed: [36, 36] };
    const stats = selectionStatsFor({ startIdx: 0, endIdx: 1, isZoomed: true }, series, [0, 4], null, null)!;
    expect(stats.distanceM).toBeCloseTo(40);
    expect(stats.gradePct).toBeNull();
  });

  it('is null when nothing is selected', () => {
    expect(selectionStatsFor({ startIdx: 0, endIdx: 9, isZoomed: false }, null, times, null, null)).toBeNull();
  });
});
