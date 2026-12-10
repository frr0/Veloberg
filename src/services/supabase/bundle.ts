import { DbProfile, ProviderConnection } from './types';
import {
  Activity,
  Athlete,
  CalendarEvent,
  EMPTY_POWER_CURVE,
  PowerCurveData,
  SportSettings,
  Wellness,
} from '../../types/intervals';
import { isMissingSchemaObjectError, num, requireSupabase } from './shared';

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

const CALENDAR_COLUMNS =
  'id,external_id,start_date_local,name,type,category,moving_time_s,load,description,completed,' +
  // Library workouts keep their workout and plan in raw_data; only those keys are read.
  'workout_id:raw_data->>workout_id,plan_id:raw_data->>plan_id,plan_name:raw_data->>plan_name';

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
