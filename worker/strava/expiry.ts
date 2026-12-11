/**
 * Strava API Policy 6.2: Strava data may not be kept for longer than 7 days.
 * Once a day (cron trigger) the Worker deletes, for every user, the Strava API
 * activities last fetched before the cutoff with their streams, and the
 * Strava streams stored before the cutoff. The cutoff is one run interval
 * earlier than 7 days, so nothing outlives 7 days between two runs. Activities
 * of the rider's own Strava archive (provider `strava_archive`) are not Strava
 * API data and are left alone.
 */
import type { ConfiguredEnv, R2Bucket } from '../env';
import { isExternalId, providerPrefix, streamKey } from '../streamKeys';
import { SupabaseAdmin } from '../supabase';

export const STRAVA_RETENTION_DAYS = 7;
/** How often the cron trigger runs the job (wrangler.toml: once a day). */
const RUN_INTERVAL_DAYS = 1;
const DAY_MS = 86_400_000;
const R2_BATCH = 1000;
/** Rows per round: their ids fit in one request URL. */
const ROW_BATCH = 200;
/** Rounds per run, to stay within a scheduled event's limits; the next run carries on. */
const MAX_ROUNDS = 50;

/** Data fetched from Strava before this instant has to go. */
export function retentionCutoff(nowMs: number): Date {
  return new Date(nowMs - (STRAVA_RETENTION_DAYS - RUN_INTERVAL_DAYS) * DAY_MS);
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

async function deleteKeys(bucket: R2Bucket, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += R2_BATCH) await bucket.delete(keys.slice(i, i + R2_BATCH));
}

/**
 * Deletes the Strava API data older than the cutoff.
 * Rows go a batch at a time, each batch's streams first: if R2 fails, those
 * rows stay and the next run retries them. Then the old streams of every
 * Strava user, one user at a time: a failure for one user is logged and the
 * others go on.
 */
export async function expireStravaData(
  env: ConfiguredEnv,
  nowMs = Date.now()
): Promise<{ activities: number; streams: number; failedUsers: number }> {
  const cutoff = retentionCutoff(nowMs).toISOString();
  const db = new SupabaseAdmin(env);
  const users = new Set<string>();
  let activities = 0;
  let streams = 0;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const rows = await db.listStravaActivitiesWrittenBefore(cutoff, ROW_BATCH);
    if (rows.length === 0) break;
    rows.forEach((row) => users.add(row.user_id));
    if (env.STREAMS) {
      const keys = rows
        .filter((row) => isExternalId(row.external_id))
        .map((row) => streamKey(row.user_id, 'strava', row.external_id));
      await deleteKeys(env.STREAMS, keys);
      streams += keys.length;
    }
    activities += await db.deleteStravaActivityRows(rows.map((row) => row.id));
    if (rows.length < ROW_BATCH) break;
  }

  let failedUsers = 0;
  if (env.STREAMS) {
    for (const userId of await db.listStravaUserIds()) users.add(userId);
    for (const userId of users) {
      try {
        const old = await keysStoredBefore(env.STREAMS, providerPrefix(userId, 'strava'), new Date(cutoff));
        await deleteKeys(env.STREAMS, old);
        streams += old.length;
      } catch (err) {
        failedUsers++;
        console.error('Strava expiry: streams of one user not cleaned', err);
      }
    }
  }
  return { activities, streams, failedUsers };
}
