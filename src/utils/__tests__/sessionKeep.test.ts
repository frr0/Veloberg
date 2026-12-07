import { describe, expect, it } from 'vitest';
import {
  applyLocalLoadToWellness,
  negligibleSessionReason,
  removeLocalLoadFromWellness,
} from '../../services/localWorkouts';
import type { SessionSummary } from '../../types';
import type { Wellness } from '../../types/intervals';

const summary = (secs: number, avgWatts: number): SessionSummary =>
  ({ totalTimerTimeSeconds: secs, avgPowerWatts: avgWatts } as SessionSummary);

describe('negligibleSessionReason', () => {
  it('flags a session shorter than a minute', () => {
    expect(negligibleSessionReason(summary(7, 113))).toBe('short');
  });

  it('flags a session with almost no power', () => {
    expect(negligibleSessionReason(summary(300, 4))).toBe('no-power');
  });

  it('keeps a real ride', () => {
    expect(negligibleSessionReason(summary(3600, 150))).toBeNull();
  });
});

describe('removeLocalLoadFromWellness', () => {
  const day = new Date(2026, 11, 7, 18, 0);

  it('undoes the load added to an existing day', () => {
    const before: Wellness[] = [{ id: '2026-12-06', ctl: 40, atl: 50 }, { id: '2026-12-07', ctl: 39.5, atl: 48 }];
    const added = applyLocalLoadToWellness(before, 84, day);
    const removed = removeLocalLoadFromWellness(added, 84, day);
    const today = removed.find((w) => w.id === '2026-12-07');
    expect(today?.ctl).toBeCloseTo(39.5, 1);
    expect(today?.atl).toBeCloseTo(48, 1);
  });

  it('leaves a day that was created by the ride at a rest-day value', () => {
    const before: Wellness[] = [{ id: '2026-12-06', ctl: 42, atl: 49 }];
    const added = applyLocalLoadToWellness(before, 84, day);
    const removed = removeLocalLoadFromWellness(added, 84, day);
    const today = removed.find((w) => w.id === '2026-12-07');
    expect(today?.ctl).toBeCloseTo(42 - 42 / 42, 1);
    expect(today?.atl).toBeCloseTo(49 - 49 / 7, 1);
  });

  it('changes nothing without load or without that day', () => {
    const series: Wellness[] = [{ id: '2026-12-06', ctl: 42, atl: 49 }];
    expect(removeLocalLoadFromWellness(series, 0, day)).toBe(series);
    expect(removeLocalLoadFromWellness(series, 50, day)).toBe(series);
  });
});
