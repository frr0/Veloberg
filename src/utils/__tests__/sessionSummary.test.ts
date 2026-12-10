import { describe, expect, it } from 'vitest';
import type { TelemetrySample } from '../../types';
import { buildSessionSummary, type SessionSummaryInput } from '../sessionSummary';

const START = new Date('2026-12-11T10:00:00Z');

function sample(i: number, power: number, cadence = 90, heartRate = 140, speedMps = 10): TelemetrySample {
  return {
    timestamp: new Date(START.getTime() + i * 1000),
    elapsedSeconds: i,
    power,
    cadence,
    heartRate,
    speedMps,
    distanceMeters: i * speedMps,
    targetPower: 200,
  };
}

function input(over: Partial<SessionSummaryInput> = {}): SessionSummaryInput {
  const samples = Array.from({ length: 600 }, (_, i) => sample(i, 200));
  return {
    samples,
    startTime: START,
    endTime: new Date(START.getTime() + 660 * 1000),
    sessionSeconds: 600,
    telemetry: { power: 0, cadence: 0, heartRate: 0, distanceMeters: 6000, speedKmh: 0, workKj: 120, calories: 130 },
    power30sHistory: samples.map((s) => s.power),
    knownFtp: 250,
    wbal: null,
    virtualWorld: 'valley',
    ...over,
  };
}

describe('buildSessionSummary', () => {
  it('summarises a steady 10-minute ride', () => {
    const s = buildSessionSummary(input());
    expect(s).toMatchObject({
      totalTimerTimeSeconds: 600,
      totalElapsedTimeSeconds: 660,
      totalDistanceMeters: 6000,
      avgPowerWatts: 200,
      maxPowerWatts: 200,
      normalizedPowerWatts: 200,
      avgCadenceRpm: 90,
      avgHeartRateBpm: 140,
      avgSpeedKmh: 36,
      maxSpeedKmh: 36,
      totalWorkKj: 120,
      totalCaloriesKcal: 130,
      intensityFactor: 0.8,
      // 600 s * 200 W * 0.8 / (250 W * 36) = 10.67
      trainingStressScore: 11,
      virtualWorld: 'valley',
      wbal: null,
    });
  });

  it('weights hard efforts in normalized power above the average', () => {
    const watts = Array.from({ length: 600 }, (_, i) => (Math.floor(i / 60) % 2 === 0 ? 350 : 50));
    const samples = watts.map((w, i) => sample(i, w));
    const s = buildSessionSummary(input({ samples, power30sHistory: watts }));
    expect(s.avgPowerWatts).toBe(200);
    expect(s.normalizedPowerWatts).toBeGreaterThan(250);
    expect(s.maxPowerWatts).toBe(350);
  });

  it('leaves intensity and TSS at 0 without a known FTP', () => {
    const s = buildSessionSummary(input({ knownFtp: null }));
    expect(s.intensityFactor).toBe(0);
    expect(s.trainingStressScore).toBe(0);
  });

  it('ignores cadence and heart rate of 0 and falls back to the live values without samples', () => {
    const samples = [sample(0, 100, 0, 0), sample(1, 300, 80, 150)];
    const withZeros = buildSessionSummary(input({ samples, power30sHistory: [100, 300], sessionSeconds: 2 }));
    expect(withZeros).toMatchObject({ avgCadenceRpm: 80, avgHeartRateBpm: 150, avgPowerWatts: 200, normalizedPowerWatts: 200 });

    const empty = buildSessionSummary(
      input({
        samples: [],
        power30sHistory: [],
        sessionSeconds: 0,
        telemetry: { power: 180, cadence: 85, heartRate: 130, distanceMeters: 0, speedKmh: 30, workKj: 0, calories: 0 },
      })
    );
    expect(empty).toMatchObject({ avgPowerWatts: 180, avgCadenceRpm: 85, avgHeartRateBpm: 130, avgSpeedKmh: 30, totalTimerTimeSeconds: 1 });
  });

  it('gives the same normalized power as the former Studio calculation, for rides of a minute or more', () => {
    // The rolling 30 s average the Studio used before #230, kept here as the reference.
    const former = (history: number[]): number => {
      let windowSum = 0;
      let sumP4 = 0;
      let count = 0;
      for (let i = 0; i < history.length; i++) {
        windowSum += history[i];
        if (i >= 30) windowSum -= history[i - 30];
        if (i >= 29) {
          sumP4 += (windowSum / 30) ** 4;
          count++;
        }
      }
      return Math.round((sumP4 / count) ** 0.25);
    };
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const length of [60, 61, 300, 1800, 3600]) {
      const watts = Array.from({ length }, () => Math.round(random() * 500));
      const samples = watts.map((w, i) => sample(i, w));
      const s = buildSessionSummary(input({ samples, power30sHistory: watts, sessionSeconds: length }));
      expect(s.normalizedPowerWatts).toBe(former(watts));
    }
  });
});

