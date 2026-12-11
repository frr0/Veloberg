import type { Activity } from '../../types/intervals';
import { activityRow } from './fitImport';
import { requireSupabase } from './shared';

/**
 * Keeps an activity of the rider's Strava archive in the account, under its
 * Strava id: importing the archive again updates the same rows.
 */
export async function saveArchiveActivity(userId: string, activity: Activity): Promise<void> {
  const { error } = await requireSupabase()
    .from('activities')
    .upsert(activityRow(userId, 'strava_archive', activity), { onConflict: 'user_id,provider,external_id' });
  if (error) throw new Error(`Failed to save the archive activity: ${error.message}`);
}
