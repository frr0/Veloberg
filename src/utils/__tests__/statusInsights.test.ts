import { beforeEach, describe, expect, it } from 'vitest';
import { setLang } from '../../i18n';
import type { Activity, PowerCurveSample, Wellness } from '../../types/intervals';
import {
  hrvStatus,
  levelName,
  levelScore,
  loadForRamp,
  loadState,
  powerGroups,
  powerLevels,
  thresholdLevel,
  recoveryHours,
  shiftDay,
  trainingStatus,
  weeklyLoads,
} from '../statusInsights';

beforeEach(() => setLang('en'));

const TODAY = new Date(2026, 11, 6); // Sunday 6 Dec 2026
const day = (n: number) => shiftDay('2026-12-06', n);

/** Wellness for the last `n` days, oldest first, with a CTL from `ctlAt(daysAgo)`. */
function wellnessDays(n: number, pick: (daysAgo: number) => Partial<Wellness>): Wellness[] {
  const out: Wellness[] = [];
  for (let k = n - 1; k >= 0; k--) out.push({ id: day(k), ...pick(k) });
  return out;
}

const ride = (daysAgo: number, load: number): Activity =>
  ({ id: `a${daysAgo}`, name: 'r', type: 'Ride', start_date_local: `${day(daysAgo)}T08:00:00`, icu_training_load: load }) as Activity;

describe('weekly load range', () => {
  it('holds fitness at 7 x CTL and costs about 45.6 load per CTL point a week', () => {
    expect(loadForRamp(50, 0)).toBe(350);
    expect(Math.round(loadForRamp(50, 5))).toBe(578);
  });
  it('classifies a week against the range', () => {
    expect(loadState(200, 50)).toBe('low');
    expect(loadState(450, 50)).toBe('optimal');
    expect(loadState(650, 50)).toBe('high');
    expect(loadState(800, 50)).toBe('very_high');
  });
  it('sums the load of each Monday week and marks the current one as partial', () => {
    const wellness = wellnessDays(40, () => ({ ctl: 50 }));
    const weeks = weeklyLoads([ride(0, 100), ride(6, 80), ride(7, 300), ride(8, 200)], wellness, 3, TODAY);
    expect(weeks.map((w) => w.week)).toEqual(['2026-11-16', '2026-11-23', '2026-11-30']);
    expect(weeks[2]).toMatchObject({ load: 180, partial: true, state: null });
    expect(weeks[1]).toMatchObject({ load: 500, partial: false, state: 'optimal', range: { low: 350, high: 578 } });
  });
});

describe('training status', () => {
  it('has no status without a recent CTL', () => {
    expect(trainingStatus([], [], TODAY).key).toBe('none');
    const old = wellnessDays(30, () => ({ ctl: 50 })).map((w) => ({ ...w, id: shiftDay(w.id, 20) }));
    expect(trainingStatus(old, [], TODAY).key).toBe('none');
  });
  it('is productive when CTL rises with form under control', () => {
    const w = wellnessDays(40, (k) => ({ ctl: 60 - k * 0.4, atl: 75, tsb: -15 }));
    const s = trainingStatus(w, [], TODAY);
    expect(s.key).toBe('productive');
    expect(s.ramp7).toBeCloseTo(2.8);
    expect(s.comment).toContain('+2.8');
  });
  it('is overreaching when form is deeply negative', () => {
    const w = wellnessDays(40, (k) => ({ ctl: 60 - k * 0.2, atl: 100, tsb: -40 }));
    expect(trainingStatus(w, [], TODAY).key).toBe('overreaching');
  });
  it('is detraining when CTL fell more than 15% in four weeks', () => {
    const w = wellnessDays(40, (k) => ({ ctl: 40 + k * 0.5, atl: 20, tsb: 5 }));
    expect(trainingStatus(w, [], TODAY).key).toBe('detraining');
  });
  it('is peaking when fresh with fitness still high', () => {
    const w = wellnessDays(40, (k) => ({ ctl: 60 + (k < 7 ? k * 0.3 : 2), atl: 45, tsb: 12 }));
    expect(trainingStatus(w, [], TODAY).key).toBe('peaking');
  });
  it('is maintaining when CTL is flat', () => {
    const w = wellnessDays(40, () => ({ ctl: 50, atl: 52, tsb: -2 }));
    const s = trainingStatus(w, [ride(1, 100), ride(3, 100)], TODAY);
    expect(s.key).toBe('maintaining');
    expect(s.load7).toBe(200);
    expect(s.load7State).toBe('low');
    expect(s.comment).toContain('below the optimal range');
  });
});

describe('HRV status', () => {
  const steady = (k: number) => 50 + ((k * 7) % 5) - 2; // 48..52

  it('has no status without readings', () => {
    expect(hrvStatus([], { today: TODAY }).key).toBe('none');
  });
  it('builds a baseline first', () => {
    const w = wellnessDays(10, (k) => ({ hrv: steady(k) }));
    const s = hrvStatus(w, { today: TODAY });
    expect(s.key).toBe('calibrating');
    expect(s.readings).toBe(3);
  });
  it('is balanced inside the normal range', () => {
    const w = wellnessDays(60, (k) => ({ hrv: steady(k) }));
    const s = hrvStatus(w, { today: TODAY });
    expect(s.key).toBe('balanced');
    expect(s.baseline).toMatchObject({ mean: 50, low: 47, high: 53 });
    expect(s.days).toHaveLength(28);
    expect(s.days[27]).toMatchObject({ day: '2026-12-06', state: 'in' });
  });
  it('is unbalanced below the range and names the load when form is low', () => {
    const w = wellnessDays(60, (k) => ({ hrv: k < 7 ? 45 : steady(k) }));
    const s = hrvStatus(w, { today: TODAY, tsb: -25 });
    expect(s.key).toBe('unbalanced');
    expect(s.direction).toBe('below');
    expect(s.comment).toContain('-25');
    expect(s.comment).toContain('falling');
  });
  it('is unbalanced above the range', () => {
    const w = wellnessDays(60, (k) => ({ hrv: k < 7 ? 58 : steady(k) }));
    expect(hrvStatus(w, { today: TODAY }).direction).toBe('above');
  });
  it('is low well below the range', () => {
    const w = wellnessDays(60, (k) => ({ hrv: k < 7 ? 35 : steady(k) }));
    expect(hrvStatus(w, { today: TODAY }).key).toBe('low');
  });
});

describe('power levels', () => {
  it('scores W/kg between untrained (0) and world class (100)', () => {
    expect(levelScore(1.86, 3600, 'M')).toBe(0);
    expect(levelScore(6.4, 3600, 'M')).toBe(100);
    expect(Math.round(levelScore(4.13, 3600, 'M'))).toBe(50);
    expect(levelName(0)).toBe('Untrained');
    expect(levelName(55)).toBe('Very good');
    expect(levelName(65)).toBe('Excellent');
    expect(levelName(100)).toBe('World class');
  });
  it('reads every duration the curve reaches and groups them', () => {
    const samples: PowerCurveSample[] = [
      { secs: 10, watts: 900, wkg: 12 },
      { secs: 60, watts: 600, wkg: 8 },
      { secs: 300, watts: 375, wkg: 5 },
      { secs: 1200, watts: 300, wkg: 4 },
    ];
    const points = powerLevels(samples, 'M');
    expect(points).toHaveLength(12);
    expect(points.find((p) => p.secs === 60)).toMatchObject({ watts: 600, wkg: 8 });
    expect(points.find((p) => p.secs === 3600)?.watts).toBeNull();
    const groups = powerGroups(points);
    expect(groups.map((g) => g.key)).toEqual(['sprint', 'vo2', 'threshold']);
    expect(groups.every((g) => g.score !== null)).toBe(true);
  });
  it('reads the threshold from 95% of the best 20 minutes', () => {
    const samples: PowerCurveSample[] = [
      { secs: 300, watts: 217, wkg: 3.19 },
      { secs: 1200, watts: 168, wkg: 2.47 },
      { secs: 3600, watts: 126, wkg: 1.85 },
    ];
    const threshold = thresholdLevel(samples, 'M');
    expect(threshold?.watts).toBe(160);
    expect(threshold?.wkg).toBeCloseTo(2.35, 2);
    const points = powerLevels(samples, 'M');
    // The radar keeps the real 1-hour best.
    expect(points.find((p) => p.secs === 3600)?.watts).toBe(126);
    expect(powerGroups(points, threshold)[2].score).toBe(threshold?.score);
    expect(powerGroups(points, threshold)[2].score as number).toBeGreaterThan(powerGroups(points)[2].score as number);
  });
  it('has no threshold reading before 20 minutes', () => {
    expect(thresholdLevel([{ secs: 600, watts: 250, wkg: 3.5 }], 'M')).toBeNull();
  });
  it('has no score without the weight', () => {
    const points = powerLevels([{ secs: 60, watts: 600, wkg: null }], null);
    expect(points[2]).toMatchObject({ watts: 600, score: null });
  });
});

describe('recovery time', () => {
  it('is zero when form is already neutral or better', () => {
    expect(recoveryHours(60, 65)).toBe(0);
    expect(recoveryHours(60, 50)).toBe(0);
  });
  it('counts the hours until form is back to -10', () => {
    const h = recoveryHours(88, 105) as number;
    expect(h).toBeGreaterThan(12);
    expect(h).toBeLessThan(48);
    // More fatigue, longer recovery.
    expect(recoveryHours(88, 130) as number).toBeGreaterThan(h);
  });
  it('stretches with a low recovery score and shortens with a high one', () => {
    const base = recoveryHours(88, 105) as number;
    expect(recoveryHours(88, 105, 20)).toBe(Math.round(base * 1.25));
    expect(recoveryHours(88, 105, 80)).toBe(Math.round(base * 0.9));
  });
  it('stops at 96 hours and needs both numbers', () => {
    expect(recoveryHours(20, 200)).toBe(96);
    expect(recoveryHours(null, 50)).toBeNull();
  });
});
