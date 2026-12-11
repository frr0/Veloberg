import { DataProvider } from './types';
import { requireSupabase } from './shared';
import { apiFetch } from '../workerApi';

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
  if (provider === 'intervals') {
    // Withdraws Veloberg's access on Intervals.icu (OAuth connections) while the
    // token is still stored, right before the connection goes. Best effort: the
    // data here is deleted either way.
    await apiFetch('intervals/revoke', 'POST').catch(() => undefined);
  }
  const { error } = await client
    .from('provider_connections')
    .delete()
    .eq('user_id', userId)
    .eq('provider', provider);
  if (error) throw new Error(error.message);
  return count ?? 0;
}
