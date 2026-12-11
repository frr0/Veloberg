import { asJson, compactRawData, requireSupabase, summaryPolyline } from './shared';
import { Activity } from '../../types/intervals';
import { isDuplicateActivity } from '../localWorkouts';
import { saveActivityStreams } from '../activityStreams';

/** The ride is already in the account, from this or another source. */
export class DuplicateActivityError extends Error {}

/**
 * External ids of the rides imported from Garmin Connect that start on or after
 * `sinceDate` (YYYY-MM-DD). Their .FIT files are named `garmin-<id>.fit`, so the
 * id is `fit_garmin-<id>_fit_<start>`.
 */
export async function garminImportedExternalIds(userId: string, sinceDate: string): Promise<string[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('activities')
    .select('external_id')
    .eq('user_id', userId)
    .eq('provider', 'garmin')
    .like('external_id', 'fit_garmin-%')
    // A day earlier: start times are local, sinceDate is a UTC day.
    .gte('start_date_local', `${shiftDay(sinceDate, -1)}T00:00:00`);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => String(row.external_id));
}

function shiftDay(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Records when Garmin Connect was last read, so the next sync starts there. */
export async function markGarminSynced(userId: string, at: Date): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('provider_connections')
    .update({ last_synced_at: at.toISOString() })
    .eq('user_id', userId)
    .eq('provider', 'garmin');
  if (error) throw new Error(error.message);
}

/** The `activities` row of an activity Veloberg keeps (a .FIT file, a Strava archive file). */
export function activityRow(userId: string, provider: 'garmin' | 'strava_archive', parsed: Activity) {
  return {
    user_id: userId,
    provider,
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
  };
}

/**
 * Parses a Garmin `.FIT` file and persists it in Supabase `activities`.
 * Rejects duplicates if an activity with the same start time (±5 min) and duration already exists.
 */
export async function importFitFileToDatabase(userId: string, file: File, name?: string): Promise<Activity> {
  const client = requireSupabase();
  const { parseFitFileToActivity } = await import('../fit/fitParser');
  const parsed = await parseFitFileToActivity(file);
  // The title the ride has on its source, when it has one (Garmin Connect).
  if (name?.trim()) parsed.name = name.trim().slice(0, 200);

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
      throw new DuplicateActivityError(
        `Questa attività è già presente in Veloberg ("${dup.name || 'Attività esistente'}") — nessun duplicato importato.`
      );
    }
  }

  const { error } = await client.from('activities').upsert(
    activityRow(userId, 'garmin', parsed),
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
