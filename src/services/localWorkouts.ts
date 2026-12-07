import { SessionSummary } from '../types';
import { Activity, Wellness } from '../types/intervals';
import { ActivityStream } from './intervals/api';
import { isStreamProvider, type StreamProvider } from '../../worker/streamKeys';
import { buildRouteSampler, VirtualWorldId } from './fit/virtualRoutes';
import { toWallClockString, wallClockMs } from '../utils/activityTime';
import { readCachedStream, writeCachedStream } from './streamCache';

const LOCAL_ACTIVITIES_KEY = 'velopulse_local_activities_v1';
const LOCAL_STREAMS_PREFIX = 'velopulse_local_streams_v1_';
export const LEGACY_CACHED_STREAMS_PREFIX = 'velopulse_cached_streams_v1_';
const MAX_LOCAL_ACTIVITIES = 60;
const DUPLICATE_TIME_WINDOW_MS = 5 * 60 * 1000; // ±5 minutes

let localDataOwner: string | null = null;

/**
 * Sets the signed-in account that owns what this browser stores, so that one
 * account never reads another's rides. `null` is the mode without accounts.
 */
export function setLocalDataOwner(userId: string | null): void {
  localDataOwner = userId;
}

/** `key` for the current owner. Every key holding personal ride data goes through here. */
export function scopedStorageKey(key: string): string {
  return localDataOwner ? `${key}:${localDataOwner}` : key;
}

/** Removes everything this browser stores under one account. */
export function purgeLocalData(userId: string): void {
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
  for (const key of keys) {
    if (key?.endsWith(`:${userId}`)) localStorage.removeItem(key);
  }
}

/**
 * Checks whether two activities represent the same ride (e.g. recorded in Veloberg
 * and later synced from Intervals.icu, Strava, or imported via Garmin .FIT).
 */
export function isDuplicateActivity(
  a: { id?: string; start_date_local?: string; moving_time?: number; elapsed_time?: number },
  b: { id?: string; start_date_local?: string; moving_time?: number; elapsed_time?: number }
): boolean {
  if (a.id && b.id && a.id === b.id) return true;
  if (!a.start_date_local || !b.start_date_local) return false;

  // Wall-clock comparison: sources use different zone suffixes for the same local time.
  const tA = wallClockMs(a.start_date_local);
  const tB = wallClockMs(b.start_date_local);
  if (!Number.isFinite(tA) || !Number.isFinite(tB)) return false;

  const startDiffMs = Math.abs(tA - tB);
  if (startDiffMs > DUPLICATE_TIME_WINDOW_MS) return false;

  const dA = a.moving_time ?? 0;
  const dB = b.moving_time ?? 0;
  const eA = a.elapsed_time ?? dA;
  const eB = b.elapsed_time ?? dB;

  // When one side has no duration (e.g. Intervals.icu stub for a Strava ride),
  // require the start timestamps to match closely (±30s) so nearby rides never collapse.
  if (dA <= 0 || dB <= 0) return startDiffMs <= 30_000;

  // Two copies of a short ride cannot start minutes apart: cap the start window
  // proportionally to the ride length (min 30s, max 5 min).
  const maxDur = Math.max(dA, dB, eA, eB);
  const maxStartWindowMs = Math.min(DUPLICATE_TIME_WINDOW_MS, Math.max(30_000, maxDur * 500));
  if (startDiffMs > maxStartWindowMs) return false;

  // If elapsed times are close, accept even when moving_time differs between providers
  // (e.g. Intervals.icu pauses moving_time differently from Strava).
  if (eA > 0 && eB > 0) {
    const maxElapsed = Math.max(eA, eB);
    const elapsedTol = maxElapsed < 120 ? Math.max(10, maxElapsed * 0.35) : Math.max(60, maxElapsed * 0.25);
    if (Math.abs(eA - eB) <= elapsedTol) return true;
  }

  const maxMoving = Math.max(dA, dB);
  const tolerance = maxMoving < 120 ? Math.max(10, maxMoving * 0.35) : Math.max(60, maxMoving * 0.25);
  return Math.abs(dA - dB) <= tolerance;
}

export function findDuplicateActivity(
  activities: Activity[],
  candidate: { id?: string; start_date_local: string; moving_time?: number },
  options?: { ignoreLocalVeloberg?: boolean }
): Activity | null {
  for (const act of activities) {
    if (options?.ignoreLocalVeloberg && isLocalVelobergActivity(act.id)) {
      continue;
    }
    if (isDuplicateActivity(act, candidate)) {
      return act;
    }
  }
  return null;
}

/**
 * Removes legacy cached activity streams from localStorage.
 *
 * Older builds wrote 1 Hz streams directly into localStorage, which could
 * fill the browser's 5-10 MB quota and break Supabase Auth (sessions and
 * Google OAuth PKCE verifiers). Run before Supabase initializes so affected
 * browsers recover automatically.
 */
export function purgeLegacyStreamCache(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) {
      if (key?.startsWith(LEGACY_CACHED_STREAMS_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable (private mode, restricted WebView).
  }
}

export function cacheActivityStreamsLocally(activityId: string, streams: ActivityStream[]): Promise<void> {
  if (!activityId || !streams || streams.length === 0) return Promise.resolve();
  return writeCachedStream(scopedStorageKey(activityId), streams);
}

export async function loadCachedActivityStreams(activityId: string): Promise<ActivityStream[] | null> {
  try {
    const raw = localStorage.getItem(scopedStorageKey(`${LOCAL_STREAMS_PREFIX}${activityId}`));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as ActivityStream[];
    }
  } catch {
    // ignore storage errors
  }
  return readCachedStream(scopedStorageKey(activityId));
}

const WORLD_LABELS: Record<VirtualWorldId, string> = {
  valley: 'Valley',
  alps: 'Alpine Pass',
  coast: 'Coast',
  city: 'New York',
  paris: 'Paris',
  cross: 'Cyclocross',
};

export function isLocalVelobergActivity(activityId: string | undefined): boolean {
  return typeof activityId === 'string' && activityId.startsWith('vp-local-');
}

export function loadLocalActivities(): Activity[] {
  try {
    const raw = localStorage.getItem(scopedStorageKey(LOCAL_ACTIVITIES_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Activity[]) : [];
  } catch {
    return [];
  }
}

export function loadLocalActivityStreams(activityId: string): ActivityStream[] | null {
  try {
    const raw = localStorage.getItem(scopedStorageKey(`${LOCAL_STREAMS_PREFIX}${activityId}`));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ActivityStream[]) : null;
  } catch {
    return null;
  }
}

/**
 * Which copy of a duplicated ride leads. Intervals.icu first: its id is the one
 * the detail view uses to load full streams, and it carries training load.
 * Then the original device file, then Strava, then sessions recorded here.
 */
const SOURCE_PRIORITY: Record<string, number> = {
  intervals: 0,
  garmin: 1,
  strava: 2,
  manual: 3,
  velopulse: 4,
};

function sourceOf(act: Activity): string {
  if (act.source) return act.source;
  return isLocalVelobergActivity(act.id) ? 'velopulse' : 'intervals';
}

function recordsOf(act: Activity): Array<{ source: string; id: string }> {
  return act.records ?? [{ source: sourceOf(act), id: act.id }];
}

/**
 * The provider a record's streams are stored under. Activities read straight
 * from Intervals.icu carry Intervals.icu's own `source` ("STRAVA",
 * "GARMIN_CONNECT", "OAUTH_CLIENT"...): one imported from Strava has the Strava
 * id, the others are Intervals.icu records.
 */
function streamProviderOf(source: string): StreamProvider {
  if (source === 'velopulse') return 'manual';
  if (isStreamProvider(source)) return source;
  return source.toUpperCase() === 'STRAVA' ? 'strava' : 'intervals';
}

/**
 * Where the stored streams of an activity may be, the leading record first.
 * Sessions recorded on this device are saved in the account as `manual`.
 */
export function streamRefs(act: Activity): Array<{ provider: StreamProvider; id: string }> {
  const refs = new Map<string, { provider: StreamProvider; id: string }>();
  for (const { source, id } of recordsOf(act)) {
    const provider = streamProviderOf(source);
    refs.set(`${provider}/${id}`, { provider, id });
  }
  return [...refs.values()];
}

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * Merges two records of the same ride: the higher-priority one keeps its values,
 * the other only fills fields it is missing (e.g. a Strava GPS route on an
 * Intervals.icu indoor record, or local streams on a synced ride).
 */
const GENERIC_NAMES = new Set([
  '',
  'activity',
  'intervals activity',
  'strava activity',
  'veloberg ride',
]);

const isGenericName = (name: string | undefined | null) =>
  GENERIC_NAMES.has((name || '').trim().toLowerCase());

function mergeDuplicate(a: Activity, b: Activity): Activity {
  const [primary, secondary] =
    (SOURCE_PRIORITY[sourceOf(a)] ?? 9) <= (SOURCE_PRIORITY[sourceOf(b)] ?? 9) ? [a, b] : [b, a];
  return mergeInto(primary, secondary);
}

/**
 * Two records of the same ride as one, `primary` leading: it keeps its id and
 * values, `secondary` fills what is missing and adds its own record, so its
 * streams can still be found (`streamRefs`).
 */
export function mergeInto(primary: Activity, secondary: Activity): Activity {
  const merged: Activity = { ...primary };
  const target = merged as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(secondary)) {
    if (['id', 'source', 'sources', 'records', 'name'].includes(key)) continue;
    if (isEmpty(target[key]) && !isEmpty(value)) target[key] = value;
  }
  // Intervals.icu strips names of Strava-synced rides ("Intervals Activity"):
  // keep the real title from Strava/Garmin/Veloberg whenever primary has a placeholder.
  if (isGenericName(merged.name) && !isGenericName(secondary.name)) {
    merged.name = secondary.name;
  }
  merged.source = sourceOf(primary) as Activity['source'];
  merged.sources = Array.from(
    new Set([...(primary.sources ?? [sourceOf(primary)]), ...(secondary.sources ?? [sourceOf(secondary)])])
  );
  merged.records = [...recordsOf(primary), ...recordsOf(secondary)];
  return merged;
}

/**
 * Collapses the same ride reported by several sources (Intervals.icu, Strava,
 * Garmin .FIT, sessions recorded in the app) into a single activity, so each
 * ride appears once everywhere (lists, calendar, weekly load, fitness charts).
 */
export function dedupeActivities(activities: Activity[]): Activity[] {
  const deduped: Activity[] = [];
  // Where to look for a duplicate: the same id, or a start in the same or a nearby
  // time slot. Without them every activity was compared with every other one,
  // which took seconds on a phone for a few thousand rides. A merge adds the
  // merged ride's id and slot; old entries only bring candidates that
  // isDuplicateActivity then rejects, so the result is the same as before.
  const byId = new Map<string, number[]>();
  const bySlot = new Map<number, number[]>();
  const slotOf = (act: Activity) => {
    const ms = act.start_date_local ? wallClockMs(act.start_date_local) : NaN;
    return Number.isFinite(ms) ? Math.floor(ms / DUPLICATE_TIME_WINDOW_MS) : null;
  };
  const add = (map: Map<string | number, number[]>, key: string | number, idx: number) => {
    const list = map.get(key);
    if (!list) map.set(key, [idx]);
    else if (!list.includes(idx)) list.push(idx);
  };
  const index = (idx: number) => {
    const act = deduped[idx];
    if (act.id) add(byId as Map<string | number, number[]>, act.id, idx);
    const slot = slotOf(act);
    if (slot !== null) add(bySlot as Map<string | number, number[]>, slot, idx);
  };

  for (const act of activities) {
    const candidates = new Set<number>(act.id ? byId.get(act.id) ?? [] : []);
    const slot = slotOf(act);
    if (slot !== null) {
      for (const near of [slot - 1, slot, slot + 1]) bySlot.get(near)?.forEach((i) => candidates.add(i));
    }
    // The first match in list order, as a scan from the top would find.
    let idx = -1;
    for (const i of [...candidates].sort((x, y) => x - y)) {
      if (isDuplicateActivity(deduped[i], act)) {
        idx = i;
        break;
      }
    }
    if (idx === -1) {
      deduped.push(act);
      index(deduped.length - 1);
    } else {
      deduped[idx] = mergeDuplicate(deduped[idx], act);
      index(idx);
    }
  }
  return deduped.sort(
    (a, b) => wallClockMs(b.start_date_local) - wallClockMs(a.start_date_local)
  );
}

/** Remote activities (all sources) plus sessions recorded on this device, de-duplicated. */
export function mergeWithLocalActivities(remoteActivities: Activity[]): Activity[] {
  const local = loadLocalActivities().map((act) => ({
    ...act,
    source: 'velopulse' as const,
    velopulse_streams: act.velopulse_streams || loadLocalActivityStreams(act.id) || undefined,
  }));
  return dedupeActivities([...remoteActivities, ...local]);
}

/** Sessions shorter than this, in seconds, are not saved on their own. */
export const MIN_SAVED_SESSION_SECONDS = 60;
/** Sessions with a lower average power, in watts, are not saved on their own. */
export const MIN_SAVED_SESSION_WATTS = 20;

/**
 * Why a Ride Studio session is not worth keeping without asking: too short, or
 * almost no power (a pedal turned by hand, a trainer test). null for a real ride.
 */
export function negligibleSessionReason(summary: SessionSummary): 'short' | 'no-power' | null {
  if (summary.totalTimerTimeSeconds < MIN_SAVED_SESSION_SECONDS) return 'short';
  if ((summary.avgPowerWatts || 0) < MIN_SAVED_SESSION_WATTS) return 'no-power';
  return null;
}

/**
 * Whether Veloberg can delete this activity for good: rides recorded in the
 * Ride Studio and .FIT files imported here. Activities of Intervals.icu or
 * Strava would come back at the next sync, so they are deleted there.
 */
export function canDeleteActivity(activity: Activity): boolean {
  return activity.source === 'velopulse' || activity.source === 'manual' || activity.source === 'garmin';
}

/** Removes a Ride Studio activity, and its streams, from this device. */
export function deleteLocalWorkoutSession(activityId: string): void {
  try {
    const next = loadLocalActivities().filter((a) => String(a.id) !== String(activityId));
    localStorage.setItem(scopedStorageKey(LOCAL_ACTIVITIES_KEY), JSON.stringify(next));
    localStorage.removeItem(scopedStorageKey(`${LOCAL_STREAMS_PREFIX}${activityId}`));
  } catch (err) {
    console.warn('Could not delete the local workout:', err);
  }
}

/**
 * Takes a deleted ride's TSS back out of its day: the exact inverse of
 * `applyLocalLoadToWellness` (both add TSS/42 to CTL and TSS/7 to ATL).
 */
export function removeLocalLoadFromWellness(wellness: Wellness[], removedTss: number, startTime: Date): Wellness[] {
  if (!removedTss || removedTss <= 0) return wellness;
  const pad = (n: number) => String(n).padStart(2, '0');
  const dayId = `${startTime.getFullYear()}-${pad(startTime.getMonth() + 1)}-${pad(startTime.getDate())}`;
  const idx = wellness.findIndex((w) => w.id === dayId);
  if (idx < 0) return wellness;
  const cur = wellness[idx];
  const nextCtl = Number(((cur.ctl ?? 0) - removedTss / 42).toFixed(1));
  const nextAtl = Number(((cur.atl ?? 0) - removedTss / 7).toFixed(1));
  const next = [...wellness];
  next[idx] = {
    ...cur,
    ctl: nextCtl,
    atl: nextAtl,
    tsb: Number((nextCtl - nextAtl).toFixed(1)),
    ctlLoad: Math.max(0, Math.round((cur.ctlLoad || 0) - removedTss)),
    atlLoad: Math.max(0, Math.round((cur.atlLoad || 0) - removedTss)),
  };
  return next;
}

/**
 * Applies today's local Veloberg TSS into the wellness series (Banister CTL/ATL/TSB)
 * so Fitness & Form charts immediately reflect local rides even without uploading externally.
 */
export function applyLocalLoadToWellness(wellness: Wellness[], addedTss: number, startTime: Date): Wellness[] {
  if (!addedTss || addedTss <= 0) return wellness;

  const pad = (n: number) => String(n).padStart(2, '0');
  const dayId = `${startTime.getFullYear()}-${pad(startTime.getMonth() + 1)}-${pad(startTime.getDate())}`;

  const sorted = [...wellness].sort((a, b) => a.id.localeCompare(b.id));
  const idx = sorted.findIndex((w) => w.id === dayId);

  if (idx >= 0) {
    const cur = sorted[idx];
    const prevCtl = cur.ctl ?? 0;
    const prevAtl = cur.atl ?? 0;
    const nextCtl = Number((prevCtl + addedTss / 42).toFixed(1));
    const nextAtl = Number((prevAtl + addedTss / 7).toFixed(1));
    sorted[idx] = {
      ...cur,
      ctl: nextCtl,
      atl: nextAtl,
      tsb: Number((nextCtl - nextAtl).toFixed(1)),
      ctlLoad: Math.round((cur.ctlLoad || 0) + addedTss),
      atlLoad: Math.round((cur.atlLoad || 0) + addedTss),
    };
    return sorted;
  }

  const prev = sorted.length > 0 ? sorted[sorted.length - 1] : null;
  const prevCtl = prev?.ctl ?? 0;
  const prevAtl = prev?.atl ?? 0;
  const nextCtl = Number((prevCtl + (addedTss - prevCtl) / 42).toFixed(1));
  const nextAtl = Number((prevAtl + (addedTss - prevAtl) / 7).toFixed(1));

  sorted.push({
    id: dayId,
    ctl: nextCtl,
    atl: nextAtl,
    tsb: Number((nextCtl - nextAtl).toFixed(1)),
    ctlLoad: Math.round(addedTss),
    atlLoad: Math.round(addedTss),
  });
  return sorted;
}

/**
 * Converts a completed real Ride Studio session into a full Veloberg Activity + Streams
 * and persists both in localStorage so it immediately shows up in Activities, Dashboard,
 * Fitness charts, and ActivityDetailView (with GPS map and full telemetry charts).
 */
export function saveLocalWorkoutSession(
  summary: SessionSummary,
  workoutTitle?: string,
  ftp?: number
): Activity {
  const startDate =
    summary.startTime instanceof Date ? summary.startTime : new Date(summary.startTime || Date.now());
  const id = `vp-local-${startDate.getTime()}`;
  const world: VirtualWorldId = summary.virtualWorld || 'valley';
  const sampler = buildRouteSampler(world);

  const timeData: number[] = [];
  const wattsData: number[] = [];
  const hrData: number[] = [];
  const cadenceData: number[] = [];
  const speedData: number[] = [];
  const altData: number[] = [];
  const latData: number[] = [];
  const lonData: number[] = [];
  const trackCoords: [number, number][] = [];

  let elevationGain = 0;
  let lastAlt: number | null = null;

  const samples = summary.samples || [];
  // Thin stored GPS polyline slightly if very long to keep localStorage lightweight
  const trackStep = Math.max(1, Math.floor(samples.length / 400));

  samples.forEach((s, i) => {
    const gps = sampler(s.distanceMeters || 0);
    timeData.push(s.elapsedSeconds);
    wattsData.push(Math.round(s.power || 0));
    hrData.push(Math.round(s.heartRate || 0));
    cadenceData.push(Math.round(s.cadence || 0));
    speedData.push(Number((s.speedMps || 0).toFixed(2)));
    altData.push(gps.altitude);
    latData.push(Number(gps.lat.toFixed(6)));
    lonData.push(Number(gps.lon.toFixed(6)));

    if (i % trackStep === 0 || i === samples.length - 1) {
      trackCoords.push([Number(gps.lat.toFixed(6)), Number(gps.lon.toFixed(6))]);
    }

    if (lastAlt !== null && gps.altitude > lastAlt) {
      elevationGain += gps.altitude - lastAlt;
    }
    lastAlt = gps.altitude;
  });

  const worldLabel = WORLD_LABELS[world];
  const activityName = workoutTitle
    ? `${workoutTitle} • ${worldLabel}`
    : `Veloberg Ride • ${worldLabel}`;

  const activity: Activity = {
    id,
    start_date_local: toWallClockString(startDate),
    name: activityName,
    type: 'VirtualRide',
    description: `Recorded locally in Veloberg 3D Studio (${worldLabel}).`,
    moving_time: Math.max(1, Math.round(summary.totalTimerTimeSeconds)),
    elapsed_time: Math.max(1, Math.round(summary.totalElapsedTimeSeconds)),
    distance: Math.round(summary.totalDistanceMeters || 0),
    total_elevation_gain: Math.round(elevationGain),
    average_speed: Number(((summary.avgSpeedKmh || 0) / 3.6).toFixed(2)),
    max_speed: Number(((summary.maxSpeedKmh || 0) / 3.6).toFixed(2)),
    average_watts: Math.round(summary.avgPowerWatts || 0),
    weighted_average_watts: Math.round(summary.normalizedPowerWatts || summary.avgPowerWatts || 0),
    average_heartrate: summary.avgHeartRateBpm > 0 ? Math.round(summary.avgHeartRateBpm) : undefined,
    max_heartrate: summary.maxHeartRateBpm > 0 ? Math.round(summary.maxHeartRateBpm) : undefined,
    icu_average_cadence: summary.avgCadenceRpm > 0 ? Math.round(summary.avgCadenceRpm) : undefined,
    // No FTP, no load: left empty rather than 0, so it does not read as a measured easy ride.
    icu_training_load: summary.trainingStressScore > 0 ? Math.round(summary.trainingStressScore) : undefined,
    icu_intensity: summary.intensityFactor > 0 ? Math.round(summary.intensityFactor * 100) : undefined,
    icu_ftp: ftp || undefined,
    icu_joules: Math.round((summary.totalWorkKj || 0) * 1000),
    icu_latlng: trackCoords.length > 1 ? trackCoords : undefined,
    start_latlng: trackCoords.length > 0 ? trackCoords[0] : undefined,
    end_latlng: trackCoords.length > 0 ? trackCoords[trackCoords.length - 1] : undefined,
    indoor: true,
    trainer: true,
  };

  const streams: ActivityStream[] = [
    { type: 'time', data: timeData },
    { type: 'watts', data: wattsData },
    { type: 'velocity_smooth', data: speedData },
    { type: 'altitude', data: altData },
    { type: 'latlng', data: latData, data2: lonData },
  ];
  if (hrData.some((v) => v > 0)) {
    streams.push({ type: 'heartrate', data: hrData });
  }
  if (cadenceData.some((v) => v > 0)) {
    streams.push({ type: 'cadence', data: cadenceData });
  }

  // Persist activity list (keep latest MAX_LOCAL_ACTIVITIES)
  const existing = loadLocalActivities();
  const nextList = [activity, ...existing.filter((a) => a.id !== id)].slice(0, MAX_LOCAL_ACTIVITIES);

  try {
    localStorage.setItem(scopedStorageKey(LOCAL_ACTIVITIES_KEY), JSON.stringify(nextList));
    localStorage.setItem(scopedStorageKey(`${LOCAL_STREAMS_PREFIX}${id}`), JSON.stringify(streams));
  } catch (err) {
    console.warn('Could not save local workout streams to localStorage:', err);
  }

  return activity;
}
