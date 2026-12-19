import { getGarminStatus } from './garmin';
import { apiFetch } from './workerApi';

/**
 * Daily wellness from Garmin Connect (Personal API, allowed accounts only),
 * read through the Worker (`GET /api/garmin/wellness`). Intervals.icu stays the
 * main source: Garmin only fills the days, and the values of a day, that are
 * still empty. Nothing Intervals.icu wrote is ever replaced.
 */

/**
 * Days read on each refresh: the Worker's maximum. Not only the days since the
 * last read: each Intervals.icu sync rewrites its recent rows whole, dropping
 * the values Garmin added, so they are filled again here.
 */
export const GARMIN_WELLNESS_DAYS = 28;

/** One day as the Worker sends it (worker/garminWellness.ts). */
export interface GarminWellnessDay {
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

/** The stored wellness row of a day, the fields this module reads. */
export interface StoredWellnessDay {
  date: string;
  resting_hr?: number | null;
  hrv?: number | null;
  sleep_secs?: number | null;
  sleep_score?: number | null;
  weight_kg?: number | null;
  vo2max?: number | null;
  raw_data?: Record<string, unknown> | null;
}

/** Garmin field -> wellness column. */
const COLUMNS = {
  restingHR: 'resting_hr',
  hrv: 'hrv',
  sleepSecs: 'sleep_secs',
  sleepScore: 'sleep_score',
  weight: 'weight_kg',
  vo2max: 'vo2max',
} as const;

/** Columns that are integers in Postgres: a fractional value would fail the write. */
const INTEGER_COLUMNS = new Set<string>(['resting_hr', 'sleep_secs', 'sleep_score']);

/** Garmin fields without a column, kept in `raw_data` under the same name. */
const RAW_KEYS = [
  'deepSleepSecs',
  'lightSleepSecs',
  'remSleepSecs',
  'awakeSleepSecs',
  'sleepStartLocal',
  'sleepEndLocal',
  'awakeCount',
  'avgSleepingHR',
  'steps',
] as const;

type ColumnName = (typeof COLUMNS)[keyof typeof COLUMNS];
export type WellnessPatch = Partial<Record<ColumnName, number>> & { raw_data?: Record<string, unknown> };

export interface GarminWellnessPlan {
  /** Days with no row yet: new rows from Garmin. */
  inserts: Array<WellnessPatch & { date: string; provider: 'garmin' }>;
  /** Days with a row: only the values still missing. */
  updates: Array<{ date: string; patch: WellnessPatch }>;
}

const isValue = (v: unknown) => v !== null && v !== undefined;

/** What to write so that every Garmin value lands where the day has none. */
export function planGarminWellness(stored: StoredWellnessDay[], days: GarminWellnessDay[]): GarminWellnessPlan {
  const byDate = new Map(stored.map((row) => [row.date, row]));
  const plan: GarminWellnessPlan = { inserts: [], updates: [] };
  for (const day of days) {
    const row = byDate.get(day.id);
    const raw = (row?.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {}) as Record<string, unknown>;
    const patch: WellnessPatch = {};
    for (const [field, column] of Object.entries(COLUMNS) as Array<[keyof typeof COLUMNS, ColumnName]>) {
      const value = day[field];
      // A value Intervals.icu (or a manual entry) gave, in its column or in raw_data, wins.
      if (value !== undefined && !isValue(row?.[column]) && !isValue(raw[field])) {
        patch[column] = INTEGER_COLUMNS.has(column) ? Math.round(value) : value;
      }
    }
    const rawAdded: Record<string, unknown> = {};
    for (const key of RAW_KEYS) {
      if (day[key] !== undefined && !isValue(raw[key])) rawAdded[key] = day[key];
    }
    if (Object.keys(rawAdded).length > 0) patch.raw_data = { ...raw, ...rawAdded };
    if (Object.keys(patch).length === 0) continue;
    if (row) plan.updates.push({ date: day.id, patch });
    else plan.inserts.push({ date: day.id, provider: 'garmin', ...patch, raw_data: patch.raw_data ?? {} });
  }
  return plan;
}

const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The last GARMIN_WELLNESS_DAYS calendar days, today included, in the rider's time zone. */
export function garminWellnessRange(now: Date): { start: string; end: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (GARMIN_WELLNESS_DAYS - 1));
  return { start: localDate(start), end: localDate(now) };
}

/**
 * Reads the last days from Garmin and fills the gaps in the stored wellness.
 * Returns how many days changed; 0 without a stored key. Throws when Garmin cannot be read or a write fails.
 */
export async function syncGarminWellness(userId: string, now = new Date()): Promise<number> {
  // A .FIT import marks Garmin as connected without any key: nothing to read then.
  const status = await getGarminStatus();
  if (!status.allowed || !status.keyStored) return 0;
  const { start, end } = garminWellnessRange(now);
  const res = await apiFetch(`garmin/wellness?start=${start}&end=${end}`, 'GET');
  const body = (await res.json().catch(() => null)) as { days?: unknown } | null;
  if (!body || !Array.isArray(body.days)) throw new Error('Garmin Connect sent unexpected wellness data.');
  const days = body.days as GarminWellnessDay[];
  if (days.length === 0) return 0;

  const { requireSupabase } = await import('./supabase/shared');
  const client = requireSupabase();
  const { data, error } = await client
    .from('wellness')
    .select('date, resting_hr, hrv, sleep_secs, sleep_score, weight_kg, vo2max, raw_data')
    .eq('user_id', userId)
    .gte('date', start)
    .lte('date', end);
  if (error) throw new Error(error.message);

  const plan = planGarminWellness((data ?? []) as unknown as StoredWellnessDay[], days);
  if (plan.inserts.length > 0) {
    // A row written meanwhile (an Intervals.icu sync) is left alone.
    const { error: insertError } = await client
      .from('wellness')
      .upsert(plan.inserts.map((row) => ({ ...row, user_id: userId })) as never, {
        onConflict: 'user_id,date',
        ignoreDuplicates: true,
      });
    if (insertError) throw new Error(insertError.message);
  }
  for (const { date, patch } of plan.updates) {
    const { error: updateError } = await client
      .from('wellness')
      .update(patch as never)
      .eq('user_id', userId)
      .eq('date', date);
    if (updateError) throw new Error(updateError.message);
  }
  return plan.inserts.length + plan.updates.length;
}
