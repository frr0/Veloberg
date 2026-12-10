import { Wellness } from '../../types/intervals';
import { asJson, compactRawData, requireSupabase } from './shared';
import type { Database } from '../../types/database';
import { loadUserBundle, UserDatabaseBundle } from './bundle';
import {
  applyAthleteWeightToPowerCurve,
  getActivities,
  getAthleteProfile,
  getCalendarEvents,
  getPowerCurves,
  getWellnessHistory,
  SERVER_HELD_KEY,
  setIntervalsProxy,
} from '../intervals/api';
import { API_BASE, callBackend } from '../workerApi';
import { getAccessToken } from '../auth';

type UpsertTable = 'activities' | 'wellness' | 'calendar_events';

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
      // The mappers build plain records; typing them per table (Insert) is a follow-up.
      const { error } = await client
        .from(table)
        .upsert(chunk as unknown as Database['public']['Tables'][UpsertTable]['Insert'][], { onConflict });
      if (error && !firstError) firstError = error.message;
    }
  };
  await Promise.all(Array.from({ length: Math.min(UPSERT_CONCURRENCY, chunks.length) }, () => worker()));
  return firstError;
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
