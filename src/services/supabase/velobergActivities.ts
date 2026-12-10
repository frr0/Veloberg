import { Activity, Wellness } from '../../types/intervals';
import { ActivityStream } from '../intervals/api';
import { asJson, compactRawData, requireSupabase, summaryPolyline } from './shared';
import { saveActivityStreams } from '../activityStreams';
import { callBackend } from '../workerApi';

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
