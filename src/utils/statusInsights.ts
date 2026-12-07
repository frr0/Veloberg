/**
 * The three status readings of the Today page: training status from fitness
 * and weekly load, HRV status against the athlete's own baseline, and power
 * levels per duration. Pure functions: no fetching, no React.
 *
 * None of this copies a watch maker's model: the training status comes from
 * the CTL/ATL (fitness/fatigue) numbers and the weekly load, the HRV status
 * from the 7-day average of rMSSD against the weeks before, the power levels
 * from Coggan's power profile table.
 */
import type { Activity, PowerCurveSample, Wellness } from '../types/intervals';
import { powerAtSecs } from '../services/intervals/api';
import { dayOf, weekStartOf } from './trainingStats';
import { t } from '../i18n';

const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The day `n` days before (or after, when negative) `day`, "YYYY-MM-DD". */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d - n));
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const stdDev = (values: number[]) => {
  const m = mean(values);
  return Math.sqrt(values.reduce((acc, v) => acc + (v - m) ** 2, 0) / values.length);
};

// ---------------------------------------------------------------------------
// Training status: CTL trend, form and weekly load
// ---------------------------------------------------------------------------

/**
 * CTL grows each day by (load - CTL) / 42 (exponentially). Over a week that is
 * (weekly load / 7 - CTL) * (1 - e^(-7/42)), so a week of `7 * CTL` holds the
 * fitness and every extra CTL point per week costs about 45.6 load points.
 */
const WEEK_GAIN = 1 - Math.exp(-7 / 42);
/** Weekly load that keeps CTL where it is. */
export const holdLoad = (ctl: number) => 7 * ctl;
/** Weekly load that moves CTL by `ramp` points in a week. */
export const loadForRamp = (ctl: number, ramp: number) => 7 * (ctl + ramp / WEEK_GAIN);

/** The weekly load range we call optimal: from holding fitness to building it by 5 CTL a week. */
export const OPTIMAL_RAMP = { low: 0, high: 5 } as const;
/** Above this many CTL points a week the load climbs faster than the body usually adapts. */
export const HIGH_RAMP = 8;

export type LoadState = 'low' | 'optimal' | 'high' | 'very_high';

export function loadState(load: number, ctl: number): LoadState {
  if (load < loadForRamp(ctl, OPTIMAL_RAMP.low) * 0.9) return 'low';
  if (load <= loadForRamp(ctl, OPTIMAL_RAMP.high)) return 'optimal';
  if (load <= loadForRamp(ctl, HIGH_RAMP)) return 'high';
  return 'very_high';
}

export interface WeekLoad {
  /** Monday of the week. */
  week: string;
  load: number;
  /** CTL at the start of the week, the base the optimal range is worked out from. */
  ctl: number | null;
  /** Optimal range for this week, null without a CTL. */
  range: { low: number; high: number } | null;
  state: LoadState | null;
  /** The current week, still in progress. */
  partial: boolean;
}

/** CTL of a day, or of the closest earlier day that has one (at most a week earlier). */
function ctlOn(byDay: Map<string, number>, day: string): number | null {
  for (let k = 0; k <= 7; k++) {
    const v = byDay.get(shiftDay(day, k));
    if (v !== undefined) return v;
  }
  return null;
}

function ctlByDay(wellness: Wellness[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const w of wellness) if (w.id && finite(w.ctl)) map.set(w.id.slice(0, 10), w.ctl);
  return map;
}

/** Load of every activity (all sports) of each of the last `count` weeks, oldest first. */
export function weeklyLoads(
  activities: Activity[],
  wellness: Wellness[],
  count: number,
  today = new Date()
): WeekLoad[] {
  const currentWeek = weekStartOf(isoDay(today));
  const weeks: string[] = [];
  for (let k = count - 1; k >= 0; k--) weeks.push(shiftDay(currentWeek, 7 * k));
  const loads = new Map(weeks.map((w) => [w, 0]));
  for (const act of activities) {
    if (!act.start_date_local) continue;
    const week = weekStartOf(dayOf(act));
    if (loads.has(week)) loads.set(week, loads.get(week)! + (act.icu_training_load || 0));
  }
  const ctls = ctlByDay(wellness);
  return weeks.map((week) => {
    const load = Math.round(loads.get(week) ?? 0);
    // CTL at the end of the day before the week starts.
    const ctl = ctlOn(ctls, shiftDay(week, 1));
    const partial = week === currentWeek;
    return {
      week,
      load,
      ctl,
      range: ctl !== null
        ? {
            low: Math.round(loadForRamp(ctl, OPTIMAL_RAMP.low)),
            high: Math.round(loadForRamp(ctl, OPTIMAL_RAMP.high)),
          }
        : null,
      state: ctl !== null && !partial ? loadState(load, ctl) : null,
      partial,
    };
  });
}

export type TrainingStatusKey =
  | 'none'
  | 'overreaching'
  | 'detraining'
  | 'peaking'
  | 'productive'
  | 'recovery'
  | 'maintaining';

export interface TrainingStatus {
  key: TrainingStatusKey;
  label: string;
  color: string;
  /** A few plain sentences on what the numbers say. */
  comment: string;
  ctl: number | null;
  atl: number | null;
  tsb: number | null;
  /** CTL change over the last 7 days. */
  ramp7: number | null;
  /** CTL change over the last 28 days. */
  ramp28: number | null;
  /** Load of the last 7 days (today included). */
  load7: number;
  /** Optimal range for 7 days of load at the current CTL. */
  range7: { low: number; high: number } | null;
  load7State: LoadState | null;
}

export const STATUS_COLORS: Record<TrainingStatusKey, string> = {
  none: '#94A3B8',
  overreaching: '#EF4444',
  detraining: '#F59E0B',
  peaking: '#A855F7',
  productive: '#00E5A3',
  recovery: '#38BDF8',
  maintaining: '#FACC15',
};

const STATUS_LABELS: Record<TrainingStatusKey, string> = {
  none: 'No data',
  overreaching: 'Overreaching',
  detraining: 'Detraining',
  peaking: 'Peaking',
  productive: 'Productive',
  recovery: 'Recovery',
  maintaining: 'Maintaining',
};

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** Status from fitness (CTL), fatigue (ATL), form (TSB) and the load of the last 7 days. */
export function trainingStatus(
  wellness: Wellness[],
  activities: Activity[],
  today = new Date()
): TrainingStatus {
  const ctls = ctlByDay(wellness);
  const todayStr = isoDay(today);
  const latest = [...wellness]
    .filter((w) => w.id && w.id.slice(0, 10) <= todayStr && finite(w.ctl))
    .sort((a, b) => (a.id < b.id ? 1 : -1))[0];

  const cutoff = shiftDay(todayStr, 6);
  let load7 = 0;
  for (const act of activities) {
    const day = dayOf(act);
    if (day >= cutoff && day <= todayStr) load7 += act.icu_training_load || 0;
  }
  load7 = Math.round(load7);

  const empty: TrainingStatus = {
    key: 'none',
    label: t(STATUS_LABELS.none),
    color: STATUS_COLORS.none,
    comment: t('Fitness and fatigue appear after a few weeks of activities with a training load.'),
    ctl: null,
    atl: null,
    tsb: null,
    ramp7: null,
    ramp28: null,
    load7,
    range7: null,
    load7State: null,
  };
  // A CTL more than a week old says nothing about today.
  if (!latest || latest.id.slice(0, 10) < shiftDay(todayStr, 7)) return empty;

  const day = latest.id.slice(0, 10);
  const ctl = latest.ctl as number;
  const atl = finite(latest.atl) ? latest.atl : null;
  const tsb = finite(latest.tsb) ? latest.tsb : atl !== null ? ctl - atl : null;
  const ctl7 = ctlOn(ctls, shiftDay(day, 7));
  const ctl28 = ctlOn(ctls, shiftDay(day, 28));
  const ramp7 = ctl7 !== null ? Math.round((ctl - ctl7) * 10) / 10 : null;
  const ramp28 = ctl28 !== null ? Math.round((ctl - ctl28) * 10) / 10 : null;
  const base7 = ctl7 ?? ctl;
  const range7 = {
    low: Math.round(loadForRamp(base7, OPTIMAL_RAMP.low)),
    high: Math.round(loadForRamp(base7, OPTIMAL_RAMP.high)),
  };
  const load7State = loadState(load7, base7);

  let key: TrainingStatusKey;
  if ((tsb !== null && tsb < -30) || (ramp7 !== null && ramp7 > HIGH_RAMP)) key = 'overreaching';
  else if (ctl28 !== null && ctl28 > 0 && ctl < ctl28 * 0.85 && (ramp7 ?? 0) <= 0) key = 'detraining';
  else if (tsb !== null && tsb >= 5 && (ramp28 === null || ramp28 > -ctl * 0.15)) key = 'peaking';
  else if (ramp7 !== null && ramp7 >= 1) key = 'productive';
  else if (ramp7 !== null && ramp7 <= -1) key = 'recovery';
  else key = 'maintaining';

  const parts: string[] = [];
  const r7 = ramp7 !== null ? signed(Math.round(ramp7 * 10) / 10) : null;
  switch (key) {
    case 'overreaching':
      parts.push(
        tsb !== null && tsb < -30
          ? t('Fatigue is well above fitness (form {tsb}): the load is more than the body is absorbing.', { tsb: Math.round(tsb) })
          : t('Fitness rose {r} points in a week, faster than the body usually adapts.', { r: r7 ?? '' })
      );
      parts.push(t('Plan two or three easy days before the next hard session.'));
      break;
    case 'detraining':
      parts.push(
        t('Fitness dropped from {from} to {to} in four weeks.', {
          from: Math.round(ctl28 as number),
          to: Math.round(ctl),
        })
      );
      parts.push(t('After a break that is expected; to rebuild, add load gradually, a few CTL points a week.'));
      break;
    case 'peaking':
      parts.push(t('You are fresh (form {tsb}) and fitness is still high: a good moment for a race or a test.', { tsb: signed(Math.round(tsb as number)) }));
      parts.push(t('Freshness lasts about a week: after that, fitness starts to fade.'));
      break;
    case 'productive':
      parts.push(t('Fitness rose {r} points in the last 7 days and fatigue is under control.', { r: r7 ?? '' }));
      parts.push(t('The training is building fitness: keep the weekly load in the optimal range.'));
      break;
    case 'recovery':
      parts.push(t('Fitness eased {r} points in the last 7 days while fatigue clears.', { r: r7 ?? '' }));
      parts.push(t('A lighter week helps absorb the work done; go back to the optimal range when you feel fresh.'));
      break;
    case 'maintaining':
      parts.push(t('Fitness is steady ({r} in 7 days).', { r: r7 ?? '0' }));
      parts.push(t('The load holds your current level; to improve, add a little volume or one harder session a week.'));
      break;
  }
  if (load7State === 'low' && key !== 'recovery' && key !== 'detraining') {
    parts.push(t('The last 7 days ({load}) are below the optimal range of {low}-{high}.', { load: load7, ...range7 }));
  } else if ((load7State === 'high' || load7State === 'very_high') && key !== 'overreaching') {
    parts.push(t('The last 7 days ({load}) are above the optimal range of {low}-{high}.', { load: load7, ...range7 }));
  }

  return {
    key,
    label: t(STATUS_LABELS[key]),
    color: STATUS_COLORS[key],
    comment: parts.join(' '),
    ctl,
    atl,
    tsb,
    ramp7,
    ramp28,
    load7,
    range7,
    load7State,
  };
}

// ---------------------------------------------------------------------------
// HRV status: 7-day average against the athlete's baseline
// ---------------------------------------------------------------------------

/** Days before the last week the baseline is taken from. */
export const HRV_BASELINE_DAYS = 60;
const HRV_MIN_BASELINE = 14;
const HRV_MIN_WEEK = 3;

export type HrvStatusKey = 'none' | 'calibrating' | 'balanced' | 'unbalanced' | 'low';
export type HrvDayState = 'in' | 'below' | 'above' | 'low';

export interface HrvStatus {
  key: HrvStatusKey;
  label: string;
  color: string;
  comment: string;
  /** Average of the readings of the last 7 days. */
  avg7: number | null;
  /** Average of the 7 days before those. */
  prevAvg7: number | null;
  /** The most recent reading and its day. */
  last: { value: number; day: string } | null;
  /** Normal range of the athlete, from the weeks before the last one. */
  baseline: { low: number; high: number; mean: number; lowCut: number } | null;
  /** Direction of an unbalanced reading. */
  direction: 'below' | 'above' | null;
  /** The last 28 days, oldest first: each day's reading against the normal range. */
  days: { day: string; value: number | null; state: HrvDayState | null }[];
  /** Readings needed before a status: how many are there now. */
  readings: number;
}

export const HRV_COLORS: Record<HrvStatusKey | HrvDayState, string> = {
  none: '#94A3B8',
  calibrating: '#94A3B8',
  balanced: '#00E5A3',
  in: '#00E5A3',
  unbalanced: '#F59E0B',
  below: '#F59E0B',
  above: '#F59E0B',
  low: '#EF4444',
};

const HRV_LABELS: Record<HrvStatusKey, string> = {
  none: 'No data',
  calibrating: 'Building baseline',
  balanced: 'Balanced',
  unbalanced: 'Unbalanced',
  low: 'Very low',
};

/**
 * HRV status of `today`. The normal range is the mean of the readings of the
 * 60 days before the last week, plus and minus 0.75 standard deviations
 * (at least 3 ms); the last week stays out of it, so a run of bad nights does
 * not move the range it is judged against.
 */
export function hrvStatus(
  wellness: Wellness[],
  opts: { today?: Date; tsb?: number | null } = {}
): HrvStatus {
  const todayStr = isoDay(opts.today ?? new Date());
  const readings = new Map<string, number>();
  for (const w of wellness) {
    if (w.id && finite(w.hrv) && w.hrv > 0) readings.set(w.id.slice(0, 10), w.hrv);
  }
  const weekStart = shiftDay(todayStr, 6);
  const prevStart = shiftDay(todayStr, 13);
  const baseStart = shiftDay(todayStr, 6 + HRV_BASELINE_DAYS);
  const week: number[] = [];
  const prev: number[] = [];
  const base: number[] = [];
  let last: { value: number; day: string } | null = null;
  for (const [day, value] of readings) {
    if (day > todayStr) continue;
    if (day >= weekStart) week.push(value);
    else {
      if (day >= prevStart) prev.push(value);
      if (day >= baseStart) base.push(value);
    }
    if (day >= shiftDay(todayStr, 2) && (!last || day > last.day)) last = { value, day };
  }

  let baseline: HrvStatus['baseline'] = null;
  if (base.length >= HRV_MIN_BASELINE) {
    const m = mean(base);
    const half = Math.max(3, stdDev(base) * 0.75);
    baseline = {
      mean: Math.round(m),
      low: Math.round(m - half),
      high: Math.round(m + half),
      lowCut: Math.round(m - 2 * half),
    };
  }

  const classify = (v: number): HrvDayState | null =>
    !baseline ? null : v < baseline.lowCut ? 'low' : v < baseline.low ? 'below' : v > baseline.high ? 'above' : 'in';

  const days: HrvStatus['days'] = [];
  for (let k = 27; k >= 0; k--) {
    const day = shiftDay(todayStr, k);
    const value = readings.get(day) ?? null;
    days.push({ day, value, state: value !== null ? classify(value) : null });
  }

  const avg7 = week.length >= HRV_MIN_WEEK ? Math.round(mean(week)) : null;
  const prevAvg7 = prev.length >= HRV_MIN_WEEK ? Math.round(mean(prev)) : null;
  const status = (key: HrvStatusKey, comment: string, direction: HrvStatus['direction'] = null): HrvStatus => ({
    key,
    label: t(HRV_LABELS[key]),
    color: HRV_COLORS[key],
    comment,
    avg7,
    prevAvg7,
    last,
    baseline,
    direction,
    days,
    readings: base.length,
  });

  if (readings.size === 0) {
    return status('none', t('No HRV readings yet. A watch or a chest strap that measures HRV overnight or in the morning sends them every day.'));
  }
  if (!baseline || avg7 === null) {
    return status(
      'calibrating',
      avg7 === null
        ? t('Too few readings in the last 7 days: wear the device overnight to get a status.')
        : t('Building your baseline: {n} of {min} readings. The status appears after about three weeks of readings.', {
            n: base.length,
            min: HRV_MIN_BASELINE,
          })
    );
  }

  const parts: string[] = [];
  const range = { low: baseline.low, high: baseline.high };
  let key: HrvStatusKey;
  let direction: HrvStatus['direction'] = null;
  if (avg7 < baseline.lowCut) {
    key = 'low';
    direction = 'below';
    parts.push(t('Your 7-day average of {avg} ms is well below your normal range of {low}-{high} ms.', { avg: avg7, ...range }));
    parts.push(t('The body is under strong stress: hard training, illness, little sleep or life stress. Rest or ride very easy until it comes back up.'));
  } else if (avg7 < baseline.low) {
    key = 'unbalanced';
    direction = 'below';
    parts.push(t('Your 7-day average of {avg} ms is below your normal range of {low}-{high} ms.', { avg: avg7, ...range }));
    if (opts.tsb !== null && opts.tsb !== undefined && opts.tsb < -15) {
      parts.push(t('With form at {tsb}, the training load is the likely cause: an easy day or two should bring it back.', { tsb: Math.round(opts.tsb) }));
    } else {
      parts.push(t('Training load does not look high, so check sleep, stress, alcohol or the start of an illness.'));
    }
  } else if (avg7 > baseline.high) {
    key = 'unbalanced';
    direction = 'above';
    parts.push(t('Your 7-day average of {avg} ms is above your normal range of {low}-{high} ms.', { avg: avg7, ...range }));
    if (opts.tsb !== null && opts.tsb !== undefined && opts.tsb < -20) {
      parts.push(t('After hard weeks a high HRV can also mean deep fatigue: if your legs feel heavy, take it easy.'));
    } else {
      parts.push(t('Often a sign of good recovery, for example after an easy week.'));
    }
  } else {
    key = 'balanced';
    parts.push(t('Your 7-day average of {avg} ms is inside your normal range of {low}-{high} ms: the body is coping well with training.', { avg: avg7, ...range }));
  }

  if (prevAvg7 !== null) {
    const diff = avg7 - prevAvg7;
    const step = (baseline.high - baseline.low) / 4;
    if (diff >= step) parts.push(t('It is rising compared to the week before ({prev} ms).', { prev: prevAvg7 }));
    else if (diff <= -step) parts.push(t('It is falling compared to the week before ({prev} ms).', { prev: prevAvg7 }));
  }
  if (last && key === 'balanced') {
    if (last.value < baseline.low) {
      parts.push(t('The last reading ({v} ms) was low: one low night is normal, watch the next ones.', { v: last.value }));
    }
  }
  return { ...status(key, parts.join(' '), direction), direction };
}

// ---------------------------------------------------------------------------
// Power levels: the power curve against Coggan's power profile
// ---------------------------------------------------------------------------

/** The durations of the power levels chart, in seconds. */
export const LEVEL_SECS = [15, 30, 60, 120, 180, 300, 600, 900, 1200, 1800, 2700, 3600];

/**
 * Coggan's power profile in W/kg, at 5 s, 1 min, 5 min and threshold (taken
 * as the 60-minute power): the bottom of the "untrained" row and the top of
 * the "world class" row. Durations in between are interpolated on a log scale.
 */
const PROFILE_SECS = [5, 60, 300, 3600];
const PROFILE: Record<'M' | 'F', { low: number[]; high: number[] }> = {
  M: { low: [10.17, 5.64, 2.33, 1.86], high: [24.04, 11.5, 7.6, 6.4] },
  F: { low: [8.87, 4.71, 1.99, 1.5], high: [19.42, 9.29, 6.61, 5.69] },
};

function profileAt(row: number[], secs: number): number {
  const x = Math.log(secs);
  if (secs <= PROFILE_SECS[0]) return row[0];
  for (let i = 1; i < PROFILE_SECS.length; i++) {
    if (secs <= PROFILE_SECS[i]) {
      const x0 = Math.log(PROFILE_SECS[i - 1]);
      const x1 = Math.log(PROFILE_SECS[i]);
      return row[i - 1] + ((row[i] - row[i - 1]) * (x - x0)) / (x1 - x0);
    }
  }
  return row[row.length - 1];
}

/** The profile range at a duration; with no sex known, the average of the two tables. */
export function profileRange(secs: number, sex: 'M' | 'F' | null): { low: number; high: number } {
  const rows = sex ? [PROFILE[sex]] : [PROFILE.M, PROFILE.F];
  const low = mean(rows.map((r) => profileAt(r.low, secs)));
  const high = mean(rows.map((r) => profileAt(r.high, secs)));
  return { low, high };
}

/** Level names, from the lowest eighth of the range to the top one. */
export const LEVEL_NAMES = [
  'Untrained',
  'Fair',
  'Moderate',
  'Good',
  'Very good',
  'Excellent',
  'Exceptional',
  'World class',
];

export const levelName = (score: number) =>
  LEVEL_NAMES[Math.min(LEVEL_NAMES.length - 1, Math.max(0, Math.floor(score / (100 / LEVEL_NAMES.length))))];

/** 0 at the bottom of the untrained row, 100 at the top of the world class row. */
export function levelScore(wkg: number, secs: number, sex: 'M' | 'F' | null): number {
  const { low, high } = profileRange(secs, sex);
  return Math.max(0, Math.min(100, ((wkg - low) / (high - low)) * 100));
}

export interface PowerLevelPoint {
  secs: number;
  watts: number | null;
  wkg: number | null;
  score: number | null;
}

/** One reading per duration of LEVEL_SECS; score is null without the weight. */
export function powerLevels(samples: PowerCurveSample[] | undefined, sex: 'M' | 'F' | null): PowerLevelPoint[] {
  return LEVEL_SECS.map((secs) => {
    const reading = samples && samples.length ? powerAtSecs(samples, secs) : null;
    // A curve that stops before this duration is not stretched past its end.
    const reaches = !!samples && samples.length > 0 && samples[samples.length - 1].secs >= secs;
    if (!reading || !reaches) return { secs, watts: null, wkg: null, score: null };
    return {
      secs,
      watts: Math.round(reading.watts),
      wkg: reading.wkg,
      score: reading.wkg !== null ? Math.round(levelScore(reading.wkg, secs, sex)) : null,
    };
  });
}

/** Duration of the effort the threshold is read from, and the share of it taken as FTP. */
const THRESHOLD_TEST_SECS = 1200;
const THRESHOLD_TEST_FACTOR = 0.95;

export interface ThresholdReading {
  /** 95% of the best 20 minutes of the curve, in watts. */
  watts: number;
  wkg: number | null;
  score: number | null;
}

/**
 * The threshold of a curve as Coggan's profile reads it: its column is the
 * FTP, and the FTP of a curve is 95% of its best 20 minutes. The 30-minute to
 * 1-hour bests are rarely all-out, so they would set it too low. null when the
 * curve stops before 20 minutes.
 */
export function thresholdLevel(samples: PowerCurveSample[] | undefined, sex: 'M' | 'F' | null): ThresholdReading | null {
  if (!samples || samples.length === 0 || samples[samples.length - 1].secs < THRESHOLD_TEST_SECS) return null;
  const reading = powerAtSecs(samples, THRESHOLD_TEST_SECS);
  if (!reading || reading.watts <= 0) return null;
  const wkg = reading.wkg !== null ? reading.wkg * THRESHOLD_TEST_FACTOR : null;
  return {
    watts: Math.round(reading.watts * THRESHOLD_TEST_FACTOR),
    wkg,
    score: wkg !== null ? Math.round(levelScore(wkg, 3600, sex)) : null,
  };
}

export const POWER_GROUPS = [
  { key: 'sprint', label: 'Sprint', secs: [15, 30, 60], color: '#38BDF8' },
  { key: 'vo2', label: 'VO2 max', secs: [120, 180, 300, 600], color: '#00E5A3' },
  { key: 'threshold', label: 'Threshold', secs: [900, 1200, 1800, 2700, 3600], color: '#FC5200' },
] as const;

/**
 * Average score of each group of durations, with its level name. With a
 * threshold reading, the threshold group is that reading (see thresholdLevel).
 */
export function powerGroups(points: PowerLevelPoint[], threshold?: ThresholdReading | null) {
  return POWER_GROUPS.map((group) => {
    const scores = points
      .filter((p) => (group.secs as readonly number[]).includes(p.secs) && p.score !== null)
      .map((p) => p.score as number);
    const score =
      group.key === 'threshold' && threshold && threshold.score !== null
        ? threshold.score
        : scores.length
        ? Math.round(mean(scores))
        : null;
    return { ...group, score, level: score !== null ? levelName(score) : null };
  });
}

/** "15s", "2m", "1h". */
export function shortDuration(secs: number): string {
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.round(secs / 60)}m`;
  return `${Math.round(secs / 3600)}h`;
}

// ---------------------------------------------------------------------------
// Recovery time: hours until form is back to neutral
// ---------------------------------------------------------------------------

/** Form (TSB) from which the athlete counts as recovered: the top of the "optimal training" band. */
export const RECOVERED_TSB = -10;
/** Longest recovery time shown, in hours. */
export const MAX_RECOVERY_HOURS = 96;

/**
 * Hours of rest (no training) until form climbs back to RECOVERED_TSB.
 * With no load, fitness fades with a 42-day time constant and fatigue with a
 * 7-day one, so form rises; the first hour where CTL - ATL >= -10 is the answer.
 * The recovery score (HRV, sleep, resting HR) stretches it by 25% when low and
 * shortens it by 10% when high. null without fitness and fatigue.
 */
export function recoveryHours(
  ctl: number | null | undefined,
  atl: number | null | undefined,
  recoveryScore: number | null = null
): number | null {
  if (!finite(ctl) || !finite(atl)) return null;
  const tsbAt = (h: number) => ctl * Math.exp(-h / (42 * 24)) - atl * Math.exp(-h / (7 * 24));
  if (tsbAt(0) >= RECOVERED_TSB) return 0;
  let hours = MAX_RECOVERY_HOURS;
  for (let h = 1; h <= MAX_RECOVERY_HOURS * 2; h++) {
    if (tsbAt(h) >= RECOVERED_TSB) {
      hours = h;
      break;
    }
    // Fitness so far below fatigue that form never gets there in time: stays at the cap.
  }
  const factor = recoveryScore === null ? 1 : recoveryScore < 34 ? 1.25 : recoveryScore >= 67 ? 0.9 : 1;
  return Math.min(MAX_RECOVERY_HOURS, Math.max(1, Math.round(hours * factor)));
}
