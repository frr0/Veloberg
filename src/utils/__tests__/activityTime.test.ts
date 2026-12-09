import { describe, expect, it } from 'vitest';
import { toWallClockString, wallClockDate, wallClockMs } from '../activityTime';

// The same ride as Intervals.icu (no zone), Strava (fake Z) and Supabase (+00:00) send it.
const SUFFIXES = ['2026-11-20T08:00:00', '2026-11-20T08:00:00Z', '2026-11-20T08:00:00+00:00'];

describe('wallClockMs', () => {
  it('ignores the suffix', () => {
    const expected = Date.UTC(2026, 10, 20, 8, 0, 0);
    for (const value of SUFFIXES) expect(wallClockMs(value)).toBe(expected);
  });

  it.skip('ignores a real offset too: only the digits count', () => {
    expect(wallClockMs('2026-11-20T08:00:00+05:00')).toBe(Date.UTC(2026, 10, 20, 8, 0, 0));
  });

  it('reads a date alone as midnight, a space separator and missing seconds', () => {
    expect(wallClockMs('2026-11-20')).toBe(Date.UTC(2026, 10, 20));
    expect(wallClockMs('2026-11-20 08:30')).toBe(Date.UTC(2026, 10, 20, 8, 30));
  });

  it('is NaN for unparsable, empty, null and undefined', () => {
    expect(wallClockMs('yesterday')).toBeNaN();
    expect(wallClockMs('')).toBeNaN();
    expect(wallClockMs(null)).toBeNaN();
    expect(wallClockMs(undefined)).toBeNaN();
  });
});

describe('wallClockDate', () => {
  it('has local getters that match the literal digits for every suffix', () => {
    for (const value of SUFFIXES) {
      const date = wallClockDate(value);
      expect(date.getFullYear()).toBe(2026);
      expect(date.getMonth()).toBe(10);
      expect(date.getDate()).toBe(20);
      expect(date.getHours()).toBe(8);
      expect(date.getMinutes()).toBe(0);
    }
  });

  it('keeps the day for a ride just before midnight with a Z suffix', () => {
    const date = wallClockDate('2026-11-20T23:30:00Z');
    expect(date.getDate()).toBe(20);
    expect(date.getHours()).toBe(23);
  });

  it('is an invalid date for unparsable input', () => {
    expect(wallClockDate('not a date').getTime()).toBeNaN();
    expect(wallClockDate(null).getTime()).toBeNaN();
  });
});

describe('toWallClockString', () => {
  const instant = new Date(Date.UTC(2026, 10, 20, 12, 15, 30));

  it('writes the instant in the given local offset', () => {
    expect(toWallClockString(instant, 0)).toBe('2026-11-20T12:15:30');
    expect(toWallClockString(instant, 60)).toBe('2026-11-20T13:15:30');
    expect(toWallClockString(instant, -300)).toBe('2026-11-20T07:15:30');
  });

  it('crosses the day when the offset does', () => {
    const late = new Date(Date.UTC(2026, 10, 20, 23, 30));
    expect(toWallClockString(late, 60)).toBe('2026-11-21T00:30:00');
  });

  it('round-trips with wallClockMs for offsets 0, +60 and -300 minutes', () => {
    for (const offset of [0, 60, -300]) {
      expect(wallClockMs(toWallClockString(instant, offset))).toBe(instant.getTime() + offset * 60_000);
    }
  });

  it("uses this device's offset by default, whatever the time zone", () => {
    const value = '2026-11-20T12:15:30';
    expect(toWallClockString(wallClockDate(value))).toBe(value);
  });
});
