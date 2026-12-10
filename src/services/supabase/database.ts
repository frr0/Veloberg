import { Capacitor } from '@capacitor/core';
import {
  Activity,
  Athlete,
  CalendarEvent,
  EMPTY_POWER_CURVE,
  PowerCurveData,
  SportSettings,
  Wellness,
} from '../../types/intervals';
import {
  ActivityStream,
  applyAthleteWeightToPowerCurve,
  getActivities,
  getAthleteProfile,
  getCalendarEvents,
  getPowerCurves,
  getWellnessHistory,
  SERVER_HELD_KEY,
  setIntervalsProxy,
} from '../intervals/api';
import { encodePolyline } from '../../utils/polyline';
import type { StreamProvider } from '../../../worker/streamKeys';
import { isDuplicateActivity } from '../localWorkouts';
import { getAccessToken } from '../auth';
import { supabase } from './client';
import { DataProvider, DbProfile, ProviderConnection } from './types';
import type { Database, Json } from '../../types/database';

/** App objects stored in a jsonb column: plain JSON once serialised (null only where the column allows it). */
const asJson = (value: unknown): NonNullable<Json> => value as NonNullable<Json>;

type UpsertTable = 'activities' | 'wellness' | 'calendar_events';

export interface UserDatabaseBundle {
  profile: DbProfile | null;
  athlete: Athlete | null;
  connections: ProviderConnection[];
  activities: Activity[];
  /** Activity rows read (before merging duplicates); a full page means there may be more. */
  activityRows: number;
  wellness: Wellness[];
  events: CalendarEvent[];
  powerCurve: PowerCurveData;
}

function requireSupabase() {
  if (!supabase) {
    throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }
  return supabase;
}

/**
 * The athlete of the account: the profile row (filled from Intervals.icu),
 * then what Strava shares for the values Intervals.icu does not have.
 */
function mapProfileToAthlete(
  profile: DbProfile | null,
  fallbackEmail?: string | null,
  connections: ProviderConnection[] = []
): Athlete {
  const strava = connections.find((c) => c.provider === 'strava')?.athlete_profile ?? null;
  const n = (v: unknown) => (v != null && Number(v) > 0 ? Number(v) : undefined);
  return {
    id: profile?.id || '0',
    name: profile?.full_name || strava?.full_name || fallbackEmail?.split('@')[0] || 'Athlete',
    profile_medium: profile?.avatar_url || strava?.avatar_url || undefined,
    city: profile?.city || strava?.city || undefined,
    country: profile?.country || strava?.country || undefined,
    weight: n(profile?.weight_kg) ?? n(strava?.weight_kg),
    restingHR: n(profile?.resting_hr),
    maxHR: n(profile?.max_hr),
    ftp: n(profile?.ftp) ?? n(strava?.ftp),
    vo2max: profile?.vo2max ?? undefined,
    sportSettings: Array.isArray(profile?.sport_settings)
      ? (profile?.sport_settings as SportSettings[])
      : undefined,
  };
}

const PROFILE_COLUMNS =
  'id,email,full_name,avatar_url,city,country,use_imperial,ftp,weight_kg,max_hr,resting_hr,vo2max,sport_settings,rider_settings';

function isMissingSchemaObjectError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42703' || error.code === '42883' || error.code === 'PGRST204') return true;
  const msg = (error.message || '').toLowerCase();
  return msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('missing');
}

const PROVIDER_CONNECTION_COLUMNS =
  // Never `api_key`: the Intervals.icu key stays on the server (see worker/intervals.ts).
  'id,user_id,provider,status,external_athlete_id,scope,last_synced_at,last_error,updated_at';

/**
 * The connections of a user, with the profile Strava shares. Explicit columns:
 * OAuth tokens are not readable from the browser. Until the database has the
 * `athlete_profile` column (migration 0007), the connections come without it.
 */
async function queryConnections(userId: string) {
  const client = requireSupabase();
  const res = await client
    .from('provider_connections')
    .select(`${PROVIDER_CONNECTION_COLUMNS},athlete_profile`)
    .eq('user_id', userId);
  if (!res.error || !isMissingSchemaObjectError(res.error)) return res;
  return client.from('provider_connections').select(PROVIDER_CONNECTION_COLUMNS).eq('user_id', userId);
}

/**
 * Activity columns read by the app. `raw_data` is never read whole: only the few
 * keys the UI uses and that have no column of their own. In particular this never
 * downloads `velopulse_streams` from rows not yet moved to R2.
 */
const ACTIVITY_RAW_KEYS = [
  'icu_hr_zones',
  'icu_hr_zone_times',
  'icu_zone_times',
  'icu_latlng',
] as const;

const ACTIVITY_COLUMNS = [
  'id,external_id,provider,name,type,start_date_local,distance_m,moving_time_s,elapsed_time_s',
  'total_elevation_gain_m,average_speed,max_speed,average_heartrate,max_heartrate,average_watts',
  'weighted_average_watts,training_load,intensity,ftp,joules,average_cadence,feel,rpe,indoor,trainer',
  'description,summary_polyline,start_latlng,end_latlng',
  ...ACTIVITY_RAW_KEYS.map((key) => `${key}:raw_data->${key}`),
].join(',');

/** Activities loaded at startup, and per "load older" request. */
export const ACTIVITY_PAGE_SIZE = 300;

const WELLNESS_BASE_COLUMNS =
  'date,ctl,atl,tsb,ramp_rate,resting_hr,hrv,sleep_secs,sleep_score,sleep_quality,weight_kg,' +
  'readiness,vo2max,soreness,fatigue,stress,mood,comments';

/**
 * Days of wellness loaded at most: the whole history, so the charts can show
 * any year. Read in pages, since the database returns at most 1000 rows a call.
 */
const WELLNESS_MAX_DAYS = 6000;
const WELLNESS_PAGE = 1000;
/** Days of wellness asked to Intervals.icu on each sync, once the history is stored. */

/**
 * Wellness rows, newest first. `raw_data` comes through `wellness_raw_lite`
 * (migration 0009): only the keys the app reads, about a seventh of the size.
 * Before that migration is applied, the whole `raw_data` is read.
 */
async function queryWellness(userId: string): Promise<{ data: unknown[] | null; error: { message: string } | null }> {
  const client = requireSupabase();
  const page = (rawColumn: string, offset: number) =>
    client
      .from('wellness')
      .select(`${WELLNESS_BASE_COLUMNS},${rawColumn}`)
      .eq('user_id', userId)
      .order('date', { ascending: false })
      .range(offset, offset + WELLNESS_PAGE - 1);
  let rawColumn = 'raw_data:wellness_raw_lite';
  const rows: unknown[] = [];
  for (let offset = 0; offset < WELLNESS_MAX_DAYS; offset += WELLNESS_PAGE) {
    let res = await page(rawColumn, offset);
    if (res.error && offset === 0 && isMissingSchemaObjectError(res.error)) {
      rawColumn = 'raw_data';
      res = await page(rawColumn, offset);
    }
    if (res.error) return offset === 0 ? { data: null, error: res.error } : { data: rows, error: null };
    const data = (res.data as unknown[] | null) ?? [];
    rows.push(...data);
    if (data.length < WELLNESS_PAGE) break;
  }
  return { data: rows, error: null };
}

/**
 * First day of wellness to ask Intervals.icu for: the whole history once per
 * account (on this device), then only the last 400 days.
 */
const wellnessFullKey = (userId: string) => `velopulse_wellness_full_sync_v1_${userId}`;

function wellnessSyncStart(userId: string): string | undefined {
  try {
    if (localStorage.getItem(wellnessFullKey(userId))) return undefined;
  } catch {
    // no storage: the whole history every time, as before the window existed
  }
  return '2000-01-01';
}

function markWellnessFullSync(userId: string) {
  try {
    localStorage.setItem(wellnessFullKey(userId), new Date().toISOString());
  } catch {
    // asked again next time
  }
}

const CALENDAR_COLUMNS =
  'id,external_id,start_date_local,name,type,category,moving_time_s,load,description,completed,' +
  // Library workouts keep their workout and plan in raw_data; only those keys are read.
  'workout_id:raw_data->>workout_id,plan_id:raw_data->>plan_id,plan_name:raw_data->>plan_name';

const num = (value: unknown) => (value != null ? Number(value) : undefined);

function mapRowToActivity(row: Record<string, any>): Activity {
  const activity: Activity = {
    id: String(row.external_id || row.id),
    source: row.provider,
    name: row.name || 'Activity',
    type: row.type || 'Ride',
    start_date_local: row.start_date_local,
    distance: num(row.distance_m),
    moving_time: num(row.moving_time_s),
    elapsed_time: num(row.elapsed_time_s),
    total_elevation_gain: num(row.total_elevation_gain_m),
    average_speed: num(row.average_speed),
    max_speed: num(row.max_speed),
    average_heartrate: num(row.average_heartrate),
    max_heartrate: num(row.max_heartrate),
    average_watts: num(row.average_watts),
    weighted_average_watts: num(row.weighted_average_watts),
    icu_training_load: num(row.training_load),
    icu_intensity: num(row.intensity),
    icu_ftp: num(row.ftp),
    icu_joules: num(row.joules),
    icu_average_cadence: num(row.average_cadence),
    feel: num(row.feel),
    rpe: num(row.rpe),
    indoor: row.indoor ?? undefined,
    trainer: row.trainer ?? undefined,
    description: row.description ?? undefined,
    summary_polyline: row.summary_polyline ?? undefined,
    start_latlng: row.start_latlng ?? undefined,
    end_latlng: row.end_latlng ?? undefined,
  };
  const target = activity as unknown as Record<string, unknown>;
  for (const key of ACTIVITY_RAW_KEYS) {
    if (row[key] != null) target[key] = row[key];
  }
  return activity;
}

/** What goes into `raw_data`: the activity without its series, which live in R2. */
function compactRawData(activity: Activity): Activity {
  const { velopulse_streams: _streams, icu_latlng: _track, ...rest } = activity;
  return rest;
}

const WELLNESS_OMIT_KEYS = new Set([
  // Already stored in dedicated columns
  'ctl', 'atl', 'tsb', 'rampRate', 'restingHR', 'hrv', 'sleepSecs', 'sleepScore',
  'sleepQuality', 'weight', 'readiness', 'vo2max', 'soreness', 'fatigue', 'stress',
  'mood', 'comments',
  // Unused by the app
  'id', 'updated', 'locked', 'abdomen', 'baevskySI', 'bloodGlucose', 'carbohydrates',
  'fatTotal', 'hydration', 'hydrationVolume', 'injury', 'lactate', 'menstrualPhase',
  'menstrualPhasePredicted', 'protein', 'tempRestingHR', 'tempWeight',
]);

/** Strips keys already in columns or unused by the app before storing `wellness.raw_data`. */
function compactWellnessRawData(w: Wellness): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(w)) {
    if (v != null && !WELLNESS_OMIT_KEYS.has(k)) out[k] = v;
  }
  return out;
}

const UPSERT_CHUNK_SIZE = 250;
const UPSERT_CONCURRENCY = 2;

async function upsertInChunks(
  table: UpsertTable,
  rows: Record<string, unknown>[],
  onConflict: string
): Promise<string | null> {
  const client = requireSupabase();
  const chunks: Record<string, unknown>[][] = [];
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK_SIZE) {
    chunks.push(rows.slice(i, i + UPSERT_CHUNK_SIZE));
  }
  let nextIdx = 0;
  let firstError: string | null = null;
  const worker = async () => {
    while (nextIdx < chunks.length && !firstError) {
      const chunk = chunks[nextIdx++];
      // Rows are built by the mappers above; the generated Insert type is checked per table there.
      const { error } = await client
        .from(table)
        .upsert(chunk as unknown as Database['public']['Tables'][UpsertTable]['Insert'][], { onConflict });
      if (error && !firstError) firstError = error.message;
    }
  };
  await Promise.all(Array.from({ length: Math.min(UPSERT_CONCURRENCY, chunks.length) }, () => worker()));
  return firstError;
}

/** The track as an encoded polyline, so lists and maps still have the route. */
function summaryPolyline(activity: Activity): string | null {
  return activity.icu_latlng && activity.icu_latlng.length > 1 ? encodePolyline(activity.icu_latlng) : null;
}

function mapRowToWellness(row: Record<string, any>): Wellness {
  const raw = (row.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {}) as Partial<Wellness>;
  return {
    ...raw,
    id: String(row.date),
    ctl: row.ctl != null ? Number(row.ctl) : raw.ctl,
    atl: row.atl != null ? Number(row.atl) : raw.atl,
    tsb: row.tsb != null ? Number(row.tsb) : raw.tsb,
    rampRate: row.ramp_rate != null ? Number(row.ramp_rate) : raw.rampRate,
    restingHR: row.resting_hr != null ? Number(row.resting_hr) : raw.restingHR,
    hrv: row.hrv != null ? Number(row.hrv) : raw.hrv,
    sleepSecs: row.sleep_secs != null ? Number(row.sleep_secs) : raw.sleepSecs,
    sleepScore: row.sleep_score != null ? Number(row.sleep_score) : raw.sleepScore,
    sleepQuality: row.sleep_quality != null ? Number(row.sleep_quality) : raw.sleepQuality,
    weight: row.weight_kg != null ? Number(row.weight_kg) : raw.weight,
    readiness: row.readiness != null ? Number(row.readiness) : raw.readiness,
    vo2max: row.vo2max != null ? Number(row.vo2max) : raw.vo2max,
    soreness: row.soreness != null ? Number(row.soreness) : raw.soreness,
    fatigue: row.fatigue != null ? Number(row.fatigue) : raw.fatigue,
    stress: row.stress != null ? Number(row.stress) : raw.stress,
    mood: row.mood != null ? Number(row.mood) : raw.mood,
    comments: row.comments ?? raw.comments,
  };
}

function mapRowToCalendarEvent(row: Record<string, any>): CalendarEvent {
  return {
    id: row.external_id || row.id,
    start_date_local: row.start_date_local,
    name: row.name || 'Workout',
    type: row.type ?? undefined,
    category: (row.category ?? undefined) as CalendarEvent['category'],
    moving_time: num(row.moving_time_s),
    load: num(row.load),
    description: row.description ?? undefined,
    completed: row.completed ?? undefined,
    workout_id: row.workout_id ?? undefined,
    plan_id: row.plan_id ?? undefined,
    plan_name: row.plan_name ?? undefined,
  };
}

/** One page of the user's activities, newest first. */
function queryActivities(userId: string, offset: number) {
  return (
    requireSupabase()
      .from('activities')
      .select(ACTIVITY_COLUMNS)
      .eq('user_id', userId)
      .order('start_date_local', { ascending: false })
      // Tie-break, so that pages never overlap.
      .order('id', { ascending: false })
      .range(offset, offset + ACTIVITY_PAGE_SIZE - 1)
  );
}

/** Activities older than the `offset` newest rows already loaded. */
export async function loadOlderActivities(userId: string, offset: number): Promise<Activity[]> {
  const { data, error } = await queryActivities(userId, offset);
  if (error) throw new Error(error.message);
  return ((data as unknown as Record<string, any>[] | null) ?? []).map(mapRowToActivity);
}

/** Every activity of the user, page after page (the saved stretches search all of them). */
export async function loadAllActivities(userId: string): Promise<Activity[]> {
  const all: Activity[] = [];
  for (let offset = 0; ; offset += ACTIVITY_PAGE_SIZE) {
    const page = await loadOlderActivities(userId, offset);
    all.push(...page);
    if (page.length < ACTIVITY_PAGE_SIZE) return all;
  }
}

/**
 * Loads the authenticated user's complete training state directly from Supabase PostgreSQL.
 */
export async function loadUserBundle(
  userId: string,
  userEmail?: string | null
): Promise<UserDatabaseBundle> {
  const client = requireSupabase();

  const [profileRes, connectionsRes, activitiesRes, wellnessRes, eventsRes, powerCurveRes] =
    await Promise.all([
      client.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle(),
      queryConnections(userId),
      // The same ride can be stored once per source and is merged on display.
      // Fitness (CTL/ATL) and the power curve come from their own tables, so they
      // do not depend on how many activities are loaded.
      queryActivities(userId, 0),
      queryWellness(userId),
      client
        .from('calendar_events')
        .select(CALENDAR_COLUMNS)
        .eq('user_id', userId)
        .order('start_date_local', { ascending: false })
        .limit(120),
      client
        .from('power_curves')
        .select('recent,season,weight_kg')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  // An empty list would look like lost data: surface the error instead.
  if (activitiesRes.error) throw new Error(activitiesRes.error.message);

  const profile = (profileRes.data as DbProfile | null) ?? null;
  const connections = (connectionsRes.data as ProviderConnection[] | null) ?? [];
  const activityData = (activitiesRes.data as unknown as Record<string, any>[] | null) ?? [];
  const activities = activityData.map(mapRowToActivity);
  const wellness = ((wellnessRes.data as unknown as Record<string, any>[] | null) ?? []).map(mapRowToWellness);
  const events = ((eventsRes.data as unknown as Record<string, any>[] | null) ?? []).map(
    mapRowToCalendarEvent
  );

  let powerCurve: PowerCurveData = EMPTY_POWER_CURVE;
  if (powerCurveRes.data) {
    const row = powerCurveRes.data as Record<string, any>;
    powerCurve = {
      recent: row.recent ?? null,
      season: row.season ?? null,
      weightKg: row.weight_kg != null ? Number(row.weight_kg) : null,
      simulated: false,
      error: null,
    };
  }

  return {
    profile,
    athlete: mapProfileToAthlete(profile, userEmail, connections),
    connections,
    activities,
    activityRows: activityData.length,
    wellness,
    events,
    powerCurve,
  };
}

/**
 * Saves the rider settings kept in the account (`profiles.rider_settings`),
 * e.g. the bike weight. The whole object is written: pass the current one with
 * the change merged in.
 */
export async function saveRiderSettings(userId: string, riderSettings: Record<string, unknown>): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.from('profiles').upsert({ id: userId, rider_settings: asJson(riderSettings) });
  if (error) throw new Error(error.message);
}

export async function saveUserUnits(userId: string, useImperial: boolean): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.from('profiles').upsert({ id: userId, use_imperial: useImperial });
  if (error) console.warn('Failed saving unit preference:', error.message);
}

/**
 * Verifies Intervals.icu credentials, persists them in `provider_connections`,
 * fetches fresh data from Intervals.icu, and upserts everything into Supabase.
 */
export async function connectAndSyncIntervals(
  userId: string,
  apiKey: string,
  athleteId = '0',
  userEmail?: string | null
): Promise<UserDatabaseBundle> {
  const client = requireSupabase();
  let cleanId = athleteId.trim() || '0';

  // 0. A new key goes to the Worker, which checks it with Intervals.icu and
  //    stores it encrypted. From here on only the Worker holds it.
  if (apiKey !== SERVER_HELD_KEY) {
    const connected = await callBackend<{ athleteId?: string }>('intervals/connect', {
      apiKey: apiKey.trim(),
      athleteId: cleanId,
    });
    if (connected.athleteId) cleanId = connected.athleteId;
  }
  const cleanKey = SERVER_HELD_KEY;

  // 1. Fetch from Intervals.icu in parallel (apply athlete weight to power curve afterward)
  const wellnessOldest = wellnessSyncStart(userId);
  const [fetchedAthlete, fetchedWellness, fetchedActivities, fetchedEvents, rawPowerCurve] = await Promise.all([
    getAthleteProfile(cleanKey, cleanId),
    getWellnessHistory(cleanKey, cleanId, wellnessOldest),
    getActivities(cleanKey, cleanId),
    getCalendarEvents(cleanKey, cleanId),
    getPowerCurves(cleanKey, cleanId, null),
  ]);

  const fetchedPowerCurve = applyAthleteWeightToPowerCurve(rawPowerCurve, fetchedAthlete?.weight ?? null);

  // 2. Save provider connection
  const { error: connErr } = await client.from('provider_connections').upsert(
    {
      user_id: userId,
      provider: 'intervals',
      status: 'connected',
      external_athlete_id: fetchedAthlete?.id || cleanId,
      last_synced_at: new Date().toISOString(),
      last_error: null,
    },
    { onConflict: 'user_id,provider' }
  );
  if (connErr) throw new Error(`Failed to save connection: ${connErr.message}`);

  // 3–7. Upsert independent tables in parallel
  const upsertProfile = client.from('profiles').upsert({
    id: userId,
    email: userEmail ?? undefined,
    full_name: fetchedAthlete?.name || undefined,
    avatar_url: fetchedAthlete?.profile_medium || undefined,
    city: fetchedAthlete?.city || undefined,
    country: fetchedAthlete?.country || undefined,
    // null where Intervals.icu has no value: never an old value or a made-up one.
    ftp: fetchedAthlete?.ftp ? Math.round(fetchedAthlete.ftp) : null,
    weight_kg: fetchedAthlete?.weight ?? null,
    max_hr: fetchedAthlete?.maxHR ? Math.round(fetchedAthlete.maxHR) : null,
    resting_hr: fetchedAthlete?.restingHR ? Math.round(fetchedAthlete.restingHR) : null,
    vo2max: fetchedAthlete?.vo2max ?? null,
    sport_settings: asJson(fetchedAthlete?.sportSettings ?? []),
  });

  const upsertActivities =
    fetchedActivities.length > 0
      ? upsertInChunks(
          'activities',
          fetchedActivities.map((a) => ({
            user_id: userId,
            provider: 'intervals',
            external_id: String(a.id),
            name: a.name || 'Intervals Activity',
            type: a.type || 'Ride',
            start_date_local: a.start_date_local,
            distance_m: a.distance ?? null,
            moving_time_s: a.moving_time != null ? Math.round(a.moving_time) : null,
            elapsed_time_s: a.elapsed_time != null ? Math.round(a.elapsed_time) : null,
            total_elevation_gain_m: a.total_elevation_gain ?? null,
            average_speed: a.average_speed ?? null,
            max_speed: a.max_speed ?? null,
            average_heartrate: a.average_heartrate ?? null,
            max_heartrate: a.max_heartrate ?? null,
            average_watts: a.average_watts ?? null,
            weighted_average_watts: a.weighted_average_watts ?? null,
            training_load: a.icu_training_load ?? null,
            intensity: a.icu_intensity ?? null,
            ftp: a.icu_ftp != null ? Math.round(a.icu_ftp) : null,
            joules: a.icu_joules ?? null,
            average_cadence: a.icu_average_cadence ?? null,
            feel: a.feel != null ? Math.round(a.feel) : null,
            rpe: a.rpe != null ? Math.round(a.rpe) : null,
            indoor: a.indoor ?? null,
            trainer: a.trainer ?? null,
            description: a.description ?? null,
            summary_polyline: a.summary_polyline || a.map?.summary_polyline || a.polyline || null,
            start_latlng: a.start_latlng ?? null,
            end_latlng: a.end_latlng ?? null,
            raw_data: compactRawData(a),
          })),
          'user_id,provider,external_id'
        ).then((actErr) => {
          if (actErr) console.warn('Activities upsert warning:', actErr);
        })
      : Promise.resolve();

  const upsertWellness =
    fetchedWellness.length > 0
      ? upsertInChunks(
          'wellness',
          fetchedWellness.map((w) => ({
            user_id: userId,
            provider: 'intervals',
            date: w.id,
            ctl: w.ctl ?? null,
            atl: w.atl ?? null,
            tsb: w.tsb ?? null,
            ramp_rate: w.rampRate ?? null,
            resting_hr: w.restingHR != null ? Math.round(w.restingHR) : null,
            hrv: w.hrv ?? null,
            sleep_secs: w.sleepSecs != null ? Math.round(w.sleepSecs) : null,
            sleep_score: w.sleepScore != null ? Math.round(w.sleepScore) : null,
            sleep_quality: w.sleepQuality != null ? Math.round(w.sleepQuality) : null,
            weight_kg: w.weight ?? null,
            readiness: w.readiness != null ? Math.round(w.readiness) : null,
            vo2max: w.vo2max ?? null,
            soreness: w.soreness != null ? Math.round(w.soreness) : null,
            fatigue: w.fatigue != null ? Math.round(w.fatigue) : null,
            stress: w.stress != null ? Math.round(w.stress) : null,
            mood: w.mood != null ? Math.round(w.mood) : null,
            comments: w.comments ?? null,
            raw_data: compactWellnessRawData(w),
          })),
          'user_id,date'
        ).then((wellErr) => {
          if (wellErr) console.warn('Wellness upsert warning:', wellErr);
          else if (wellnessOldest) markWellnessFullSync(userId);
        })
      : Promise.resolve();

  const upsertEvents =
    fetchedEvents.length > 0
      ? upsertInChunks(
          'calendar_events',
          fetchedEvents.map((ev) => ({
            user_id: userId,
            provider: 'intervals',
            external_id: String(ev.id),
            start_date_local: ev.start_date_local,
            name: ev.name || 'Workout',
            type: ev.type ?? null,
            category: ev.category ?? null,
            moving_time_s: ev.moving_time != null ? Math.round(ev.moving_time) : null,
            load: ev.load ?? null,
            description: ev.description ?? null,
            completed: Boolean(ev.completed),
            raw_data: ev,
          })),
          'user_id,provider,external_id'
        ).then((evErr) => {
          if (evErr) console.warn('Events upsert warning:', evErr);
        })
      : Promise.resolve();

  const upsertPowerCurve =
    fetchedPowerCurve.recent || fetchedPowerCurve.season
      ? client.from('power_curves').upsert(
          {
            user_id: userId,
            provider: 'intervals',
            recent: asJson(fetchedPowerCurve.recent),
            season: asJson(fetchedPowerCurve.season),
            weight_kg: fetchedPowerCurve.weightKg,
          },
          { onConflict: 'user_id,provider' }
        )
      : Promise.resolve();

  await Promise.all([upsertProfile, upsertActivities, upsertWellness, upsertEvents, upsertPowerCurve]);

  return loadUserBundle(userId, userEmail);
}

/** Wellness columns that only a connected source fills; CTL/ATL/TSB are not among them. */
const NO_HEALTH_DATA = {
  ramp_rate: null,
  resting_hr: null,
  hrv: null,
  sleep_secs: null,
  sleep_score: null,
  sleep_quality: null,
  weight_kg: null,
  readiness: null,
  vo2max: null,
  soreness: null,
  fatigue: null,
  stress: null,
  mood: null,
  comments: null,
  raw_data: {},
};

/**
 * Removes a source and what was imported from it. Returns how many activities
 * were deleted. Strava goes through `disconnectStravaViaBackend` instead.
 */
export async function disconnectProviderConnection(
  userId: string,
  provider: DataProvider
): Promise<number> {
  const client = requireSupabase();
  // Streams, then rows, connection last: whatever fails, the source stays
  // connected and the disconnection can be repeated.
  await apiFetch(`streams?provider=${provider}`, 'DELETE');
  const { error: actErr, count } = await client
    .from('activities')
    .delete({ count: 'exact' })
    .eq('user_id', userId)
    .eq('provider', provider);
  if (actErr) throw new Error(actErr.message);
  for (const table of ['wellness', 'calendar_events', 'power_curves'] as const) {
    const { error: tableErr } = await client.from(table).delete().eq('user_id', userId).eq('provider', provider);
    if (tableErr) throw new Error(tableErr.message);
  }
  if (provider === 'intervals') {
    // A day with a session recorded here is marked `manual` but still holds the
    // health data downloaded from Intervals.icu.
    const { error: wellErr } = await client
      .from('wellness')
      .update(NO_HEALTH_DATA)
      .eq('user_id', userId)
      .eq('provider', 'manual');
    if (wellErr) throw new Error(wellErr.message);
  }
  const { error } = await client
    .from('provider_connections')
    .delete()
    .eq('user_id', userId)
    .eq('provider', provider);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/**
 * Parses a Garmin `.FIT` file and persists it in Supabase `activities`.
 * Rejects duplicates if an activity with the same start time (±5 min) and duration already exists.
 */
export async function importFitFileToDatabase(userId: string, file: File): Promise<Activity> {
  const client = requireSupabase();
  const { parseFitFileToActivity } = await import('../fit/fitParser');
  const parsed = await parseFitFileToActivity(file);

  // Check for existing duplicate activity within ±10 minutes of parsed start time
  const parsedTime = Date.parse(parsed.start_date_local);
  let dupQuery = client
    .from('activities')
    .select('external_id, start_date_local, moving_time_s, name')
    .eq('user_id', userId);
  if (Number.isFinite(parsedTime)) {
    const windowMs = 10 * 60 * 1000;
    dupQuery = dupQuery
      .gte('start_date_local', new Date(parsedTime - windowMs).toISOString().slice(0, 19))
      .lte('start_date_local', new Date(parsedTime + windowMs).toISOString().slice(0, 19));
  } else {
    dupQuery = dupQuery.order('start_date_local', { ascending: false }).limit(200);
  }
  const { data: existingRows } = await dupQuery;

  if (existingRows) {
    const dup = existingRows.find((r: Record<string, any>) =>
      isDuplicateActivity(
        {
          id: String(r.external_id),
          start_date_local: r.start_date_local,
          moving_time: r.moving_time_s ?? undefined,
        },
        parsed
      )
    );
    if (dup) {
      throw new Error(
        `Questa attività è già presente in Veloberg ("${dup.name || 'Attività esistente'}") — nessun duplicato importato.`
      );
    }
  }

  const { error } = await client.from('activities').upsert(
    {
      user_id: userId,
      provider: 'garmin',
      external_id: parsed.id,
      name: parsed.name,
      type: parsed.type,
      start_date_local: parsed.start_date_local,
      distance_m: parsed.distance ?? null,
      moving_time_s: parsed.moving_time ?? null,
      elapsed_time_s: parsed.elapsed_time ?? null,
      total_elevation_gain_m: parsed.total_elevation_gain ?? null,
      average_speed: parsed.average_speed ?? null,
      max_speed: parsed.max_speed ?? null,
      average_heartrate: parsed.average_heartrate ?? null,
      max_heartrate: parsed.max_heartrate ?? null,
      average_watts: parsed.average_watts ?? null,
      weighted_average_watts: parsed.weighted_average_watts ?? null,
      training_load: parsed.icu_training_load ?? null,
      intensity: parsed.icu_intensity ?? null,
      joules: parsed.icu_joules ?? null,
      average_cadence: parsed.icu_average_cadence ?? null,
      indoor: parsed.indoor ?? null,
      trainer: parsed.trainer ?? null,
      description: parsed.description ?? null,
      summary_polyline: summaryPolyline(parsed),
      start_latlng: parsed.start_latlng ?? null,
      end_latlng: parsed.end_latlng ?? null,
      raw_data: asJson(compactRawData(parsed)),
    },
    { onConflict: 'user_id,provider,external_id' }
  );

  if (error) throw new Error(`Failed to save .FIT activity: ${error.message}`);

  // The parser's only series is the GPS track.
  if (parsed.icu_latlng && parsed.icu_latlng.length > 0) {
    await saveActivityStreams('garmin', parsed.id, [
      {
        type: 'latlng',
        data: parsed.icu_latlng.map(([lat]) => lat),
        data2: parsed.icu_latlng.map(([, lng]) => lng),
      },
    ]).catch((err) => console.warn('Could not upload the GPS track:', err));
  }

  await client.from('provider_connections').upsert(
    {
      user_id: userId,
      provider: 'garmin',
      status: 'connected',
      last_synced_at: new Date().toISOString(),
      last_error: null,
    },
    { onConflict: 'user_id,provider' }
  );

  return parsed;
}

/**
 * Where the Worker API lives. The web app is served by the Worker itself, so it
 * uses relative URLs; the phone app runs from its own WebView origin and calls
 * the deployed Worker directly (override with VITE_API_BASE_URL).
 */
const API_BASE = Capacitor.isNativePlatform()
  ? (import.meta.env.VITE_API_BASE_URL || 'https://app.veloberg.cc').replace(/\/+$/, '')
  : '';

/** Intervals.icu API calls for signed-in accounts go through the Worker, which holds the key. */
setIntervalsProxy(async (endpoint, init) => {
  const token = await getAccessToken();
  if (!token) throw new Error('Session expired. Please sign in again.');
  return fetch(`${API_BASE}/api/intervals/proxy${endpoint}`, {
    ...init,
    credentials: API_BASE ? 'omit' : 'same-origin',
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` },
  });
});

type ApiPath =
  | 'intervals/connect'
  | 'garmin/connect'
  | 'garmin/status'
  | 'garmin/key/delete'
  | 'strava/authorize'
  | 'strava/exchange'
  | 'strava/sync'
  | 'strava/disconnect'
  | 'account/delete'
  | `streams/${StreamProvider}/${string}`
  | `streams?provider=${StreamProvider}`;

/** Authenticated call to the Worker. Throws on any non-2xx answer. */
async function apiFetch(
  path: ApiPath,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  body?: unknown
): Promise<Response> {
  const token = await getAccessToken();
  if (!token) throw new Error('Session expired. Please sign in again.');

  const res = await fetch(`${API_BASE}/api/${path}`, {
    method,
    // The web flow needs the OAuth nonce cookie; the app never uses cookies.
    credentials: API_BASE ? 'omit' : 'same-origin',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      // A Blob is sent as it is, with its own type.
      ...(body ? { 'Content-Type': body instanceof Blob ? body.type : 'application/json' } : {}),
    },
    body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string; status?: string };
    const failure = new Error(payload.error || `Server error (HTTP ${res.status})`);
    throw Object.assign(failure, { status: payload.status, httpStatus: res.status });
  }
  return res;
}

async function callBackend<T>(path: ApiPath, body?: Record<string, unknown>): Promise<T> {
  const res = await apiFetch(path, 'POST', body);
  return (await res.json().catch(() => ({}))) as T;
}

export interface GarminStatus {
  /** Whether this account may use the Garmin Personal API (GARMIN_ALLOWED_USER_IDS on the Worker). */
  allowed: boolean;
  /** Whether a key is stored and Garmin has not refused it. */
  keyStored: boolean;
}

/** Garmin Personal API availability for the signed-in user; `allowed: false` when the Worker cannot tell. */
export async function getGarminStatus(): Promise<GarminStatus> {
  try {
    const res = await apiFetch('garmin/status', 'GET');
    const body = (await res.json()) as Partial<GarminStatus>;
    return { allowed: body.allowed === true, keyStored: body.keyStored === true };
  } catch {
    return { allowed: false, keyStored: false };
  }
}

/**
 * Sends a Garmin Personal API key to the Worker, which checks it with Garmin
 * and stores it encrypted. The browser never sees it again.
 */
export async function connectGarmin(apiKey: string): Promise<void> {
  await callBackend('garmin/connect', { apiKey: apiKey.trim() });
}

/** Has the Worker forget the Garmin key. Activities imported from .FIT files stay. */
export async function removeGarminKey(): Promise<void> {
  await callBackend('garmin/key/delete');
}

/**
 * The upload body, gzipped here so that the Worker only has to hand it to R2.
 * Plain JSON where CompressionStream is missing (iOS older than 16.4).
 */
async function encodeStreams(streams: ActivityStream[]): Promise<Blob> {
  const text = JSON.stringify(streams);
  if (typeof CompressionStream === 'undefined') return new Blob([text], { type: 'application/json' });
  const gzipped = new Response(text).body!.pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(gzipped).arrayBuffer()], { type: 'application/gzip' });
}

/** Stores an activity's streams in R2. The activity row must already exist. */
export async function saveActivityStreams(
  provider: StreamProvider,
  externalId: string,
  streams: ActivityStream[]
): Promise<void> {
  if (!streams || streams.length === 0) return;
  await apiFetch(`streams/${provider}/${encodeURIComponent(externalId)}`, 'PUT', await encodeStreams(streams));
}

/** The stored streams of an activity, or null when there are none. */
export async function loadActivityStreams(
  provider: StreamProvider,
  externalId: string
): Promise<ActivityStream[] | null> {
  try {
    const res = await apiFetch(`streams/${provider}/${encodeURIComponent(externalId)}`, 'GET');
    const streams: unknown = await res.json();
    return Array.isArray(streams) && streams.length > 0 ? (streams as ActivityStream[]) : null;
  } catch (err) {
    if ((err as { httpStatus?: number }).httpStatus !== 404) console.warn('Could not load stored streams:', err);
    return null;
  }
}

/** Outcome of reading an activity's streams from Strava through the Worker. */
export type StravaStreamsResult =
  | { status: 'ok'; streams: ActivityStream[] }
  /** Strava has no streams for it (manual activity) or no longer has it. */
  | { status: 'none' }
  /** Rate limit (Strava's or the Worker's): ask again after `seconds`. */
  | { status: 'wait'; seconds: number }
  | { status: 'failed' };

/**
 * Strava's streams answer as a list of streams: Strava sends an object keyed by
 * type (`{ latlng: { data: [...] }, time: {...} }`), whatever `key_by_type`
 * says; a list of `{ type, data }` is read too.
 */
export function stravaStreamsFromBody(body: unknown): ActivityStream[] {
  const items: unknown[] = Array.isArray(body)
    ? body
    : body && typeof body === 'object'
      ? Object.entries(body as Record<string, unknown>).map(([type, stream]) =>
          stream && typeof stream === 'object' ? { type, ...(stream as object) } : null
        )
      : [];
  return items
    .filter(
      (s): s is ActivityStream =>
        Boolean(s) && typeof (s as ActivityStream).type === 'string' && Array.isArray((s as ActivityStream).data)
    )
    .map((s) => ({ type: s.type, data: s.data }));
}

/** The recorded streams of one of the user's Strava activities (`/api/strava/streams/{id}`). */
export async function loadStravaStreams(externalId: string): Promise<StravaStreamsResult> {
  const token = await getAccessToken();
  if (!token) return { status: 'failed' };
  try {
    const res = await fetch(`${API_BASE}/api/strava/streams/${encodeURIComponent(externalId)}`, {
      credentials: API_BASE ? 'omit' : 'same-origin',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (res.status === 404) return { status: 'none' };
    if (res.status === 429) return { status: 'wait', seconds: Number(res.headers.get('Retry-After')) || 60 };
    if (!res.ok) return { status: 'failed' };
    const streams = stravaStreamsFromBody(await res.json());
    return streams.length > 0 ? { status: 'ok', streams } : { status: 'none' };
  } catch {
    return { status: 'failed' };
  }
}

/** Starts Strava OAuth: the backend returns the Strava consent URL (no token in URLs). */
export async function getStravaAuthorizeUrl(): Promise<string> {
  const { url } = await callBackend<{ url: string }>('strava/authorize');
  return url;
}

/**
 * Phone app: starts Strava OAuth. The app keeps the returned nonce and sends it
 * back with `finishStravaAppAuthorization` when Strava returns to the app.
 */
export async function getStravaAppAuthorization(): Promise<{ url: string; nonce: string }> {
  return callBackend<{ url: string; nonce: string }>('strava/authorize', { app: true });
}

/** Phone app: links Strava with the code Strava handed back through the Worker. */
export async function finishStravaAppAuthorization(params: {
  code: string;
  state: string;
  scope: string;
  nonce: string;
}): Promise<void> {
  await callBackend<{ status: string }>('strava/exchange', params);
}

/** Imports recent Strava activities through the Worker (`/api/strava/sync`). */
export async function syncStravaViaBackend(): Promise<{ synced: number; removed: number }> {
  const payload = await callBackend<{ synced?: number; removed?: number }>('strava/sync');
  return { synced: Number(payload.synced || 0), removed: Number(payload.removed || 0) };
}

/** Uploads a recorded .FIT activity file to Strava through the Worker (`/api/strava/upload`). */
export async function uploadActivityFitToStrava(params: {
  fitBytes: Uint8Array;
  filename: string;
  name?: string;
  description?: string;
}): Promise<{ id: number | null; status: string; activity_id: number | null }> {
  const token = await getAccessToken();
  if (!token) throw new Error('Session expired. Please sign in again.');

  const formData = new FormData();
  formData.append('data_type', 'fit');
  formData.append('trainer', '1');
  if (params.name) formData.append('name', params.name);
  if (params.description) formData.append('description', params.description);
  formData.append('file', new Blob([params.fitBytes], { type: 'application/octet-stream' }), params.filename);

  const res = await fetch(`${API_BASE}/api/strava/upload`, {
    method: 'POST',
    credentials: API_BASE ? 'omit' : 'same-origin',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    body: formData,
  });
  const payload = (await res.json().catch(() => ({}))) as {
    id?: number | null;
    status?: string;
    activity_id?: number | null;
    error?: string;
  };
  if (!res.ok) {
    const failure = new Error(payload.error || `Strava upload failed (HTTP ${res.status})`);
    throw Object.assign(failure, { status: payload.status, httpStatus: res.status });
  }
  return {
    id: payload.id ?? null,
    status: payload.status || 'Uploaded',
    activity_id: payload.activity_id ?? null,
  };
}

/**
 * Revokes access on Strava and deletes every Strava-derived row.
 * Returns the deletion confirmation to show the user.
 */
export async function disconnectStravaViaBackend(): Promise<string> {
  const payload = await callBackend<{ message?: string }>('strava/disconnect');
  return payload.message || 'Strava disconnected and Strava data deleted.';
}

/**
 * Permanently saves a Veloberg-recorded activity and updated daily wellness
 * (CTL/ATL/TSB) into Supabase, and its full telemetry/GPS streams into R2.
 */
export async function saveVelobergActivityToDatabase(
  userId: string,
  activity: Activity,
  streams: ActivityStream[] | null,
  updatedWellnessDay?: Wellness | null
): Promise<void> {
  const client = requireSupabase();

  const { error: actErr } = await client.from('activities').upsert(
    {
      user_id: userId,
      provider: 'manual',
      external_id: String(activity.id),
      name: activity.name || 'Veloberg Ride',
      type: activity.type || 'VirtualRide',
      start_date_local: activity.start_date_local,
      distance_m: activity.distance ?? null,
      moving_time_s: activity.moving_time != null ? Math.round(activity.moving_time) : null,
      elapsed_time_s: activity.elapsed_time != null ? Math.round(activity.elapsed_time) : null,
      total_elevation_gain_m: activity.total_elevation_gain ?? null,
      average_speed: activity.average_speed ?? null,
      max_speed: activity.max_speed ?? null,
      average_heartrate: activity.average_heartrate ?? null,
      max_heartrate: activity.max_heartrate ?? null,
      average_watts: activity.average_watts ?? null,
      weighted_average_watts: activity.weighted_average_watts ?? null,
      training_load: activity.icu_training_load ?? null,
      intensity: activity.icu_intensity ?? null,
      ftp: activity.icu_ftp != null ? Math.round(activity.icu_ftp) : null,
      joules: activity.icu_joules ?? null,
      average_cadence: activity.icu_average_cadence ?? null,
      indoor: true,
      trainer: true,
      description: activity.description ?? null,
      summary_polyline: activity.summary_polyline || summaryPolyline(activity),
      start_latlng: activity.start_latlng ?? null,
      end_latlng: activity.end_latlng ?? null,
      raw_data: asJson(compactRawData(activity)),
    },
    { onConflict: 'user_id,provider,external_id' }
  );
  if (actErr) {
    console.warn('Failed saving Veloberg activity to Supabase:', actErr.message);
  } else {
    const series = streams && streams.length > 0 ? streams : activity.velopulse_streams;
    // A failed upload must not stop the wellness update below.
    await saveActivityStreams('manual', String(activity.id), series ?? []).catch((err) =>
      console.warn('Failed uploading the activity streams:', err)
    );
  }

  if (updatedWellnessDay) {
    const { error: wellErr } = await client.from('wellness').upsert(
      {
        user_id: userId,
        provider: 'manual',
        date: updatedWellnessDay.id,
        ctl: updatedWellnessDay.ctl ?? null,
        atl: updatedWellnessDay.atl ?? null,
        tsb: updatedWellnessDay.tsb ?? null,
        raw_data: asJson(updatedWellnessDay),
      },
      { onConflict: 'user_id,date' }
    );
    if (wellErr) console.warn('Failed updating wellness in Supabase:', wellErr.message);
  }
}

/**
 * Deletes a Veloberg-recorded activity from the account, and writes back its
 * day of wellness without that ride's load. The telemetry kept in R2 is not
 * reachable without the activity row.
 */
export async function deleteVelobergActivityFromDatabase(
  userId: string,
  activityId: string,
  updatedWellnessDay?: Wellness | null,
  provider: 'manual' | 'garmin' = 'manual'
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('activities')
    .delete()
    .eq('user_id', userId)
    .eq('provider', provider)
    .eq('external_id', String(activityId));
  if (error) throw new Error(error.message);
  if (updatedWellnessDay) {
    const { error: wellErr } = await client.from('wellness').upsert(
      {
        user_id: userId,
        provider: 'manual',
        date: updatedWellnessDay.id,
        ctl: updatedWellnessDay.ctl ?? null,
        atl: updatedWellnessDay.atl ?? null,
        tsb: updatedWellnessDay.tsb ?? null,
        raw_data: asJson(updatedWellnessDay),
      },
      { onConflict: 'user_id,date' }
    );
    if (wellErr) console.warn('Failed updating wellness in Supabase:', wellErr.message);
  }
}

/** Permanently deletes the signed-in account and all its data, through the Worker. */
export async function deleteAccountViaBackend(): Promise<void> {
  await callBackend<{ deleted: boolean }>('account/delete', { confirm: true });
}
