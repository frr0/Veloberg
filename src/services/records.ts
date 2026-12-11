/**
 * Personal records of the rides: best time over set distances (from the GPS
 * track of each ride), the longest ride, the most climbing and the kilometres
 * of every year.
 */
import type { Activity } from '../types/intervals';
import { readActivitySeries } from '../utils/activityAnalysis';
import { bestTimesOverDistances, DistanceBests, RECORD_DISTANCES_KM } from '../utils/rideRecords';
import { getActivities } from './intervals/api';
import { dedupeActivities, isDuplicateActivity, mergeInto, scopedStorageKey } from './localWorkouts';
import { loadAllActivities } from './supabase/bundle';
import { SearchContext, sportOf, streamReadOrder, streamsFor } from './savedSections';

// ---------------------------------------------------------------------------
// Cache: one entry per ride, kept even when empty so it is not read again
// ---------------------------------------------------------------------------

// v2: v1 cached `{}` even when stream loading failed (e.g. rate limit / network),
// permanently hiding distance records until storage was cleared.
// v3: Strava activities are read from Strava; v2 had them all as `{}`.
// v4: v3 read Strava's answer wrongly and still had them as `{}`.
const CACHE_VERSION = 4;
const cacheKey = () => scopedStorageKey(`velopulse_distance_bests_v${CACHE_VERSION}`);
const oldCacheKeys = () => [1, 2, 3].map((v) => scopedStorageKey(`velopulse_distance_bests_v${v}`));

function readCache(): Record<string, DistanceBests> {
  try {
    for (const key of oldCacheKeys()) localStorage.removeItem(key);
    const raw = localStorage.getItem(cacheKey());
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCache(cache: Record<string, DistanceBests>): void {
  try {
    localStorage.setItem(cacheKey(), JSON.stringify(cache));
  } catch {
    // storage full or unavailable: computed again next time
  }
}

export interface DistanceRecord {
  km: number;
  secs: number;
  activity: Activity;
}

/** Outdoor rides long enough for the shortest record distance. */
export function speedCandidates(activities: Activity[]): Activity[] {
  const minM = RECORD_DISTANCES_KM[0] * 1000;
  return activities.filter((act) => {
    if (!act.id || act.trainer) return false;
    if ((act.type || '').toLowerCase().includes('virtual')) return false;
    if (sportOf(act.type) !== 'ride') return false;
    return !act.distance || act.distance >= minM * 0.98;
  });
}

/** The best times of one ride. */
export interface RideBests {
  bests: DistanceBests;
  activity: Activity;
}

/** The record of every distance among these rides (e.g. only the rides of one year). */
export function bestByDistance(found: Iterable<RideBests>): DistanceRecord[] {
  const records = new Map<number, DistanceRecord>();
  for (const { bests, activity } of found) {
    for (const [kmText, secs] of Object.entries(bests)) {
      const km = Number(kmText);
      const current = records.get(km);
      if (!current || secs < current.secs) records.set(km, { km, secs, activity });
    }
  }
  return RECORD_DISTANCES_KM.map((km) => records.get(km)).filter((r): r is DistanceRecord => Boolean(r));
}

/**
 * Best time over every record distance, across the given rides. Reads the track
 * of each ride once (then remembers the result); reports progress as it goes.
 */
export async function searchDistanceRecords(
  activities: Activity[],
  ctx: SearchContext,
  onProgress: (rides: RideBests[], checked: number, total: number) => void,
  signal: AbortSignal
): Promise<RideBests[]> {
  const candidates = speedCandidates(activities);
  const cache = readCache();
  const found = new Map<string, RideBests>();
  const pending: Activity[] = [];
  for (const act of candidates) {
    const known = cache[act.id];
    if (known) found.set(act.id, { bests: known, activity: act });
    else pending.push(act);
  }
  let checked = candidates.length - pending.length;
  onProgress([...found.values()], checked, candidates.length);
  // The fastest rides first: they hold the records, which then show early.
  const queue = streamReadOrder(pending, ctx, (act) =>
    act.distance && act.moving_time ? act.distance / act.moving_time : 0
  );

  let next = 0;
  let dirty = false;
  let sinceSave = 0;
  const worker = async () => {
    while (next < queue.length && !signal.aborted) {
      const act = queue[next++];
      try {
        const streams = await streamsFor(act, ctx, signal);
        // Streams that could not be read (rate limit, network) return null and
        // are not remembered; confirmed-empty streams return [] and are cached.
        if (streams !== null) {
          const series = streams.length > 0 ? readActivitySeries(streams) : null;
          const bests =
            series?.latlng && series.latlng.length === series.timeSecs.length
              ? bestTimesOverDistances(series.latlng, series.timeSecs)
              : {};
          cache[act.id] = bests;
          dirty = true;
          found.set(act.id, { bests, activity: act });
          if (++sinceSave >= 5) {
            sinceSave = 0;
            writeCache(cache);
          }
        }
      } catch {
        // network trouble: not remembered, tried again next time
      }
      if (signal.aborted) return;
      checked++;
      onProgress([...found.values()], checked, candidates.length);
    }
  };
  try {
    await Promise.all([worker(), worker(), worker()]);
  } finally {
    if (dirty) writeCache(cache);
  }
  return [...found.values()];
}

// ---------------------------------------------------------------------------
// Whole history: the app loads only the last six months of activities
// ---------------------------------------------------------------------------

const HISTORY_KEY = () => scopedStorageKey('velopulse_activity_history_v4');
/** The history saved before it kept the FTP of each ride: dropped, so it does not fill the storage. */
const OLD_HISTORY_KEY = () => scopedStorageKey('velopulse_activity_history_v3');
const HISTORY_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** What the history keeps of every activity: enough for records, volume, zones and efficiency. */
const HISTORY_FIELDS = [
  'id',
  'name',
  'type',
  'start_date_local',
  'distance',
  'total_elevation_gain',
  'moving_time',
  'trainer',
  'icu_training_load',
  'icu_ftp',
  'average_watts',
  'weighted_average_watts',
  'average_heartrate',
  'icu_zone_times',
  'icu_hr_zone_times',
  'decoupling',
  'icu_efficiency_factor',
  'source',
] as const satisfies readonly (keyof Activity)[];

const slim = (act: Activity): Partial<Activity> => {
  const out: Partial<Activity> = {};
  for (const key of HISTORY_FIELDS) {
    if (act[key] !== undefined && act[key] !== null) (out as Record<string, unknown>)[key] = act[key];
  }
  return out;
};

// Read once per session and account: several panels ask for it.
// Keyed by account and key: with the key held on the server every account has the same placeholder.
let memo: { owner: string; savedAt: number; list: Activity[] } | null = null;
const inFlightHistory = new Map<string, Promise<Activity[]>>();

/**
 * Every activity stored in the account. The app loads only the newest 300 rows
 * at first, while the account can hold years of Strava history. Read once per
 * account, kept for 10 minutes; `forgetAccountHistory` drops it after a sync.
 */
const ACCOUNT_HISTORY_MAX_AGE_MS = 10 * 60 * 1000;
let accountMemo: { userId: string; savedAt: number; list: Promise<Activity[]> } | null = null;

function accountHistory(userId: string): Promise<Activity[]> {
  if (!accountMemo || accountMemo.userId !== userId || Date.now() - accountMemo.savedAt > ACCOUNT_HISTORY_MAX_AGE_MS) {
    const list = loadAllActivities(userId);
    accountMemo = { userId, savedAt: Date.now(), list };
    list.catch(() => {
      if (accountMemo?.list === list) accountMemo = null;
    });
  }
  return accountMemo.list;
}

/** Drops the stored activities read from the account (after a sync brought new ones). */
export function forgetAccountHistory(): void {
  accountMemo = null;
}

/**
 * Every activity the athlete has, as light summaries: all the ones stored in
 * the account (Strava, Intervals.icu, recorded here), the ones already loaded,
 * and Intervals.icu from 2000 on. The Intervals.icu part is kept for 12 hours.
 */
/** An Intervals.icu activity imported from Strava (no source known: kept). */
export const isFromStrava = (act: Activity) => !act.source || String(act.source).toUpperCase() === 'STRAVA';

export async function loadActivityHistory(loadedNow: Activity[], ctx: SearchContext): Promise<Activity[]> {
  let loaded = loadedNow;
  if (ctx.withAccount && ctx.userId) {
    try {
      const stored = await accountHistory(ctx.userId);
      const ids = new Set(loadedNow.map((act) => act.id));
      const older = stored.filter((act) => !ids.has(act.id));
      // The same ride from several sources becomes one, as in the app's own list.
      if (older.length > 0) loaded = dedupeActivities([...loadedNow, ...older]);
    } catch (err) {
      console.warn('Could not load the stored activities:', err);
    }
  }
  let history: Activity[] = [];
  try {
    localStorage.removeItem(OLD_HISTORY_KEY());
  } catch {
    // storage unavailable
  }
  const apiKey = ctx.credentials?.apiKey;
  if (apiKey && !ctx.credentials?.isDemo) {
    const owner = `${HISTORY_KEY()}|${apiKey}|${ctx.credentials?.athleteId ?? ''}`;
    if (memo && memo.owner === owner && Date.now() - memo.savedAt < HISTORY_MAX_AGE_MS) history = memo.list;
    if (history.length === 0) try {
      const raw = localStorage.getItem(HISTORY_KEY());
      const cached = raw ? JSON.parse(raw) : null;
      if (cached && Date.now() - cached.savedAt < HISTORY_MAX_AGE_MS && Array.isArray(cached.list)) {
        history = cached.list;
        memo = { owner, savedAt: cached.savedAt, list: history };
      }
    } catch {
      // unreadable cache: downloaded again
    }
    if (history.length === 0) {
      let pending = inFlightHistory.get(owner);
      if (!pending) {
        pending = getActivities(apiKey, ctx.credentials?.athleteId, '2000-01-01')
          .then((list) => {
            const slimmed = list.map(slim) as Activity[];
            memo = { owner, savedAt: Date.now(), list: slimmed };
            try {
              localStorage.setItem(HISTORY_KEY(), JSON.stringify({ savedAt: Date.now(), list: slimmed }));
            } catch {
              // too big for storage: kept for this visit only
            }
            return slimmed;
          })
          .finally(() => {
            inFlightHistory.delete(owner);
          });
        inFlightHistory.set(owner, pending);
      }
      try {
        history = await pending;
      } catch (err) {
        console.warn('Could not load the activity history:', err);
      }
    }
  }
  // The loaded activities are richer (merged records, routes): they win, also
  // over the same ride stored under the id of another source (Strava, .FIT).
  // A ride already loaded keeps its id, name and values, and takes the
  // Intervals.icu record of the same ride: its streams (Garmin GPS tracks, which
  // the records and sections read), load and zone times.
  const result = [...loaded];
  const loadedIds = new Set(loaded.map((act) => act.id));
  const byDay = new Map<string, number[]>();
  result.forEach((act, i) => {
    const day = (act.start_date_local || '').slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), i]);
  });
  // With Strava in the account (synced, or its archive imported), Strava is the
  // list of activities. Intervals.icu also keeps what watches send it directly
  // (Zepp auto-detected workouts, Garmin pieces of rides already on Strava):
  // those are left out.
  const hasStrava = loaded.some((act) => {
    const source = String(act.source ?? '').toLowerCase();
    return source === 'strava' || source === 'strava_archive';
  });
  for (const raw of history) {
    if (loadedIds.has(raw.id)) continue;
    // The Intervals.icu record; where Intervals.icu got it from decides only what is left out.
    const act: Activity = { ...raw, source: 'intervals' };
    const match = (byDay.get((act.start_date_local || '').slice(0, 10)) ?? []).find((i) =>
      isDuplicateActivity(result[i], act)
    );
    if (match !== undefined) result[match] = mergeInto(result[match], act);
    else if (!(hasStrava && !isFromStrava(raw))) result.push(act);
  }
  return result.sort((a, b) => (b.start_date_local || '').localeCompare(a.start_date_local || ''));
}

// ---------------------------------------------------------------------------
// Power records of a period
// ---------------------------------------------------------------------------

/** Durations of the power records, in seconds. */
export const POWER_RECORD_SECS = [5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600];

/** Intervals.icu curve id: every ride ever, or one calendar year. */
export const powerCurveIdFor = (year: number | null) => (year === null ? 'all' : `r.${year}-01-01.${year}-12-31`);
