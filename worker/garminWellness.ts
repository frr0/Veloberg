/**
 * Daily wellness from the Garmin Personal API, mapped to the app's wellness
 * days. Field names follow Garmin's published OpenAPI reference
 * (developer.garmin.com/gc-developer-program/personal/swagger-docs):
 *
 *   /hrv-service/hrv/daily/{from}/{to}                     hrvSummaries[].calendarDate, lastNightAvg (ms)
 *   /sleep-service/sleep/dailySleepSummariesByDate         [].calendarDate, sleepTimeSeconds, deep/light/rem/awakeSleepSeconds,
 *                                                          avgHeartRate, sleepScores.overall.value (not described there: read if present)
 *   /usersummary-service/v2/dailysummaries                 data[].calendarDate, heartRate.restingValue, movement.steps.value
 *   /weight-service/weight/range/{from}/{to}               dailyWeightSummaries[].summaryDate, latestWeight.weight (kg)
 *   /metrics-service/metrics/maxmet/daily/{from}/{to}      [].cycling|generic.calendarDate, vo2MaxPreciseValue, vo2MaxValue
 *
 * Every field is optional: a day only carries what Garmin has for it.
 */

export interface GarminWellnessDay {
  /** YYYY-MM-DD, the rider's calendar day. */
  id: string;
  restingHR?: number;
  hrv?: number;
  sleepSecs?: number;
  sleepScore?: number;
  deepSleepSecs?: number;
  lightSleepSecs?: number;
  remSleepSecs?: number;
  awakeSleepSecs?: number;
  avgSleepingHR?: number;
  weight?: number;
  vo2max?: number;
  steps?: number;
}

export interface GarminWellnessSources {
  hrv?: unknown;
  sleep?: unknown;
  summaries?: unknown;
  weight?: unknown;
  maxmet?: unknown;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
const date = (v: unknown): string | null => (typeof v === 'string' && DATE.test(v.slice(0, 10)) ? v.slice(0, 10) : null);

/** Garmin documents kilograms; a value only grams could be is read as grams. */
const kilograms = (v: unknown): number | undefined => {
  const value = num(v);
  if (value === undefined || value === 0) return undefined;
  return Math.round((value > 500 ? value / 1000 : value) * 100) / 100;
};

export function mapGarminWellness(src: GarminWellnessSources): GarminWellnessDay[] {
  const days = new Map<string, GarminWellnessDay>();
  const day = (id: string) => {
    let d = days.get(id);
    if (!d) days.set(id, (d = { id }));
    return d;
  };
  const set = <K extends keyof GarminWellnessDay>(id: string | null, key: K, value: GarminWellnessDay[K] | undefined) => {
    if (id && value !== undefined) day(id)[key] = value;
  };

  for (const h of list(obj(src.hrv)?.hrvSummaries)) {
    const o = obj(h);
    set(date(o?.calendarDate), 'hrv', num(o?.lastNightAvg) || undefined);
  }

  for (const s of list(src.sleep)) {
    const o = obj(s);
    const id = date(o?.calendarDate);
    const total = num(o?.sleepTimeSeconds);
    if (!id || !total) continue;
    set(id, 'sleepSecs', total);
    set(id, 'deepSleepSecs', num(o?.deepSleepSeconds));
    set(id, 'lightSleepSecs', num(o?.lightSleepSeconds));
    set(id, 'remSleepSecs', num(o?.remSleepSeconds));
    set(id, 'awakeSleepSecs', num(o?.awakeSleepSeconds));
    set(id, 'avgSleepingHR', num(o?.avgHeartRate) || undefined);
    set(id, 'sleepScore', num(obj(obj(o?.sleepScores)?.overall)?.value));
  }

  for (const s of list(obj(src.summaries)?.data)) {
    const o = obj(s);
    const id = date(o?.calendarDate);
    set(id, 'restingHR', num(obj(o?.heartRate)?.restingValue) || undefined);
    set(id, 'steps', num(obj(obj(o?.movement)?.steps)?.value));
  }

  for (const w of list(obj(src.weight)?.dailyWeightSummaries)) {
    const o = obj(w);
    set(date(o?.summaryDate), 'weight', kilograms(obj(o?.latestWeight)?.weight));
  }

  for (const m of list(src.maxmet)) {
    const o = obj(m);
    // The cycling value when the device computes one, otherwise the generic one.
    for (const v of [obj(o?.cycling), obj(o?.generic)]) {
      const value = num(v?.vo2MaxPreciseValue) || num(v?.vo2MaxValue);
      const id = date(v?.calendarDate);
      if (id && value) {
        set(id, 'vo2max', value);
        break;
      }
    }
  }

  return [...days.values()].filter((d) => Object.keys(d).length > 1).sort((a, b) => a.id.localeCompare(b.id));
}
