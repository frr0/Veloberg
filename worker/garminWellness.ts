/**
 * Daily wellness from the Garmin Personal API, mapped to the app's wellness
 * days. Field names follow Garmin's published OpenAPI reference
 * (developer.garmin.com/gc-developer-program/personal/swagger-docs):
 *
 *   /hrv-service/hrv/daily/{from}/{to}                     hrvSummaries[].calendarDate, lastNightAvg (ms)
 *   /sleep-service/sleep/dailySleepSummariesByDate         [].calendarDate, sleepTimeSeconds, deep/light/rem/awakeSleepSeconds,
 *                                                          avgHeartRate; read if present (not described there):
 *                                                          sleepScores.overall.value, sleepStartTimestampLocal,
 *                                                          sleepEndTimestampLocal, awakeCount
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
  sleepStartLocal?: string;
  sleepEndLocal?: string;
  awakeCount?: number;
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
const LOCAL_TIME_IN_DATETIME = /(?:T| )(\d{2}):(\d{2})/;
const LOCAL_TIME_BARE = /^(\d{2}):(\d{2})(?::\d{2})?$/;
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
const date = (v: unknown): string | null => (typeof v === 'string' && DATE.test(v.slice(0, 10)) ? v.slice(0, 10) : null);

/**
 * Extracts a local wall-clock time as "HH:MM" from Garmin's *TimestampLocal
 * (epoch ms or seconds encoded in UTC) or from an ISO/bare time string.
 */
const localTimeHHMM = (v: unknown): string | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) {
    const ms = v > 1e11 ? v : v > 1e9 ? v * 1000 : undefined;
    if (ms === undefined) return undefined;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return undefined;
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  }
  if (typeof v === 'string') {
    const m = v.match(LOCAL_TIME_IN_DATETIME) ?? v.match(LOCAL_TIME_BARE);
    if (!m) return undefined;
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return undefined;
    return `${m[1]}:${m[2]}`;
  }
  return undefined;
};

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
    set(id, 'sleepStartLocal', localTimeHHMM(o?.sleepStartTimestampLocal) ?? localTimeHHMM(o?.sleepStartLocal));
    set(id, 'sleepEndLocal', localTimeHHMM(o?.sleepEndTimestampLocal) ?? localTimeHHMM(o?.sleepEndLocal));
    const awakeCount = num(o?.awakeCount);
    set(id, 'awakeCount', awakeCount !== undefined ? Math.round(awakeCount) : undefined);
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
