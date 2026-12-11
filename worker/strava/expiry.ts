/**
 * Strava API Policy 6.2: Strava data may not be kept for longer than 7 days.
 * Once a day (cron trigger) the Worker deletes, for every user, the Strava API
 * activities last fetched more than 7 days ago and the Strava streams stored
 * more than 7 days ago, or belonging to a deleted activity. Activities of the
 * rider's own Strava archive (provider `strava_archive`) are not Strava API
 * data and are left alone.
 */
import type { ConfiguredEnv, R2Bucket } from '../env';
import { isExternalId, providerPrefix, streamKey } from '../streamKeys';
import { SupabaseAdmin } from '../supabase';

export const STRAVA_RETENTION_DAYS = 7;
const DAY_MS = 86_400_000;
const R2_BATCH = 1000;

/** Data fetched from Strava before this instant has to go. */
export function retentionCutoff(nowMs: number): Date {
  return new Date(nowMs - STRAVA_RETENTION_DAYS * DAY_MS);
}

/** Keys under `prefix` stored before `cutoff`. */
async function keysStoredBefore(bucket: R2Bucket, prefix: string, cutoff: Date): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor, limit: R2_BATCH });
    for (const object of page.objects) {
      if (object.uploaded && object.uploaded.getTime() < cutoff.getTime()) keys.push(object.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

/**
 * Deletes the Strava API data older than the retention window. Streams go
 * first: if R2 fails, the rows are still there and the next run retries.
 */
export async function expireStravaData(
  env: ConfiguredEnv,
  nowMs = Date.now()
): Promise<{ activities: number; streams: number }> {
  const cutoff = retentionCutoff(nowMs);
  const db = new SupabaseAdmin(env);
  const expired = await db.listStravaActivitiesWrittenBefore(cutoff.toISOString());

  let streams = 0;
  if (env.STREAMS) {
    const keys = new Set(
      expired.filter((row) => isExternalId(row.external_id)).map((row) => streamKey(row.user_id, 'strava', row.external_id))
    );
    const users = new Set([...(await db.listStravaUserIds()), ...expired.map((row) => row.user_id)]);
    for (const userId of users) {
      for (const key of await keysStoredBefore(env.STREAMS, providerPrefix(userId, 'strava'), cutoff)) keys.add(key);
    }
    const all = [...keys];
    for (let i = 0; i < all.length; i += R2_BATCH) await env.STREAMS.delete(all.slice(i, i + R2_BATCH));
    streams = all.length;
  }

  const activities = expired.length > 0 ? await db.deleteStravaActivitiesWrittenBefore(cutoff.toISOString()) : 0;
  return { activities, streams };
}
