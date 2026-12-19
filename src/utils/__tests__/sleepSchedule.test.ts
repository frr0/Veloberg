import { describe, expect, it } from 'vitest';
import {
  formatClockHours,
  parseHHMM,
  sleepWindowHours,
  summarizeSleepSchedule,
} from '../sleepSchedule';

describe('parseHHMM', () => {
  it('parses valid HH:MM strings into minutes since midnight', () => {
    expect(parseHHMM('00:00')).toBe(0);
    expect(parseHHMM('07:15')).toBe(435);
    expect(parseHHMM('23:59')).toBe(1439);
  });

  it('rejects invalid inputs', () => {
    expect(parseHHMM(undefined)).toBeNull();
    expect(parseHHMM(null)).toBeNull();
    expect(parseHHMM('')).toBeNull();
    expect(parseHHMM('24:00')).toBeNull();
    expect(parseHHMM('12:60')).toBeNull();
    expect(parseHHMM('7:15')).toBeNull();
    expect(parseHHMM('ab:cd')).toBeNull();
    expect(parseHHMM('12:30:00')).toBeNull();
  });
});

describe('formatClockHours', () => {
  it('formats standard and wrapped continuous hours', () => {
    expect(formatClockHours(23)).toBe('23:00');
    expect(formatClockHours(24.5)).toBe('00:30');
    expect(formatClockHours(31.25)).toBe('07:15');
    expect(formatClockHours(-0.5)).toBe('23:30');
  });

  it('handles rounding past midnight', () => {
    expect(formatClockHours(23 + 59.9 / 60)).toBe('00:00');
    expect(formatClockHours(24 + 59.6 / 60)).toBe('01:00');
  });
});

describe('sleepWindowHours', () => {
  it('maps normal night across midnight', () => {
    expect(sleepWindowHours('23:15', '07:05')).toEqual([23.25, 31 + 5 / 60]);
  });

  it('maps after-midnight bedtime', () => {
    expect(sleepWindowHours('00:30', '08:00')).toEqual([24.5, 32]);
  });

  it('maps early bedtime', () => {
    expect(sleepWindowHours('21:30', '05:30')).toEqual([21.5, 29.5]);
  });

  it('maps daytime sleep without shifting bedtime', () => {
    expect(sleepWindowHours('14:00', '21:00')).toEqual([14, 21]);
  });

  it('rejects invalid or impossible windows', () => {
    expect(sleepWindowHours(undefined, '07:00')).toBeNull();
    expect(sleepWindowHours('23:00', undefined)).toBeNull();
    expect(sleepWindowHours('bad', '07:00')).toBeNull();
    expect(sleepWindowHours('23:00', '21:00')).toBeNull(); // 22h > 20h
    expect(sleepWindowHours('00:30', '00:00')).toBeNull(); // 23.5h > 20h
  });
});

describe('summarizeSleepSchedule', () => {
  it('returns null for empty input', () => {
    expect(summarizeSleepSchedule([])).toBeNull();
  });

  it('computes averages across midnight boundary with population SD', () => {
    const summary = summarizeSleepSchedule([
      { startHour: 23.5, endHour: 31 },
      { startHour: 24.5, endHour: 32 },
    ]);
    expect(summary).toEqual({
      avgBedtime: '00:00',
      avgWakeTime: '07:30',
      avgBedHour: 24,
      avgWakeHour: 31.5,
      bedtimeSpreadMins: 30,
    });
  });

  it('returns null bedtimeSpreadMins for a single night', () => {
    const summary = summarizeSleepSchedule([{ startHour: 23.25, endHour: 31.25 }]);
    expect(summary).toEqual({
      avgBedtime: '23:15',
      avgWakeTime: '07:15',
      avgBedHour: 23.25,
      avgWakeHour: 31.25,
      bedtimeSpreadMins: null,
    });
  });
});
