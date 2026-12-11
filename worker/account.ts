/**
 * Account deletion (GDPR art. 17).
 *
 *   POST /api/account/delete   { confirm: true }, session JWT in the Authorization header
 *
 * Revokes the app on Strava and Intervals.icu (OAuth connections), deletes the activity streams in R2, then deletes the
 * Supabase Auth user. Every table references auth.users with `on delete cascade`,
 * so all rows go with it.
 */
import { isConfigured, type ConfiguredEnv, type Env } from './env';
import { bearerToken, json, readJsonWithLimit, tooManyRequests, withinLimit } from './http';
import { evictIntervalsKey } from './intervals';
import { revokeIntervalsAccess } from './intervalsOAuth';
import { deauthorize, ensureAccessToken } from './strava/api';
import { deleteUserStreams } from './streams';
import { SupabaseAdmin } from './supabase';

export async function handleDeleteAccount(request: Request, env: Env): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: 'Account deletion is not configured on this deployment.' }, 503);
  }
  // Only the Supabase values are needed here; Strava ones are checked before use.
  const db = new SupabaseAdmin(env as ConfiguredEnv);

  const jwt = bearerToken(request);
  if (!jwt) return json({ error: 'Missing Authorization header.' }, 401);
  const userId = await db.userIdFromJwt(jwt);
  if (!userId) return json({ error: 'Invalid session.' }, 401);
  if (!(await withinLimit(env.API_LIMITER, `account-delete:${userId}`))) return tooManyRequests();

  const parsed = await readJsonWithLimit(request);
  if (!parsed.ok) {
    return json({ error: parsed.reason === 'too_large' ? 'Payload too large.' : 'Invalid JSON.' }, parsed.reason === 'too_large' ? 413 : 400);
  }
  const body = parsed.value as { confirm?: unknown } | null;
  if (body?.confirm !== true) return json({ error: 'Missing confirmation.' }, 400);

  if (isConfigured(env)) {
    try {
      const conn = await db.getStravaConnection(userId);
      if (conn) await deauthorize(await ensureAccessToken(env, db, conn));
    } catch (err) {
      // Already revoked or Strava unreachable: the deletion must not depend on it.
      console.warn('Strava deauthorization during account deletion failed', err);
    }
    // Never throws: an unreachable Intervals.icu must not block the deletion.
    await revokeIntervalsAccess(env, db, userId);
  }

  // Streams first: if R2 fails the account stays and the user can try again.
  evictIntervalsKey(userId);
  await deleteUserStreams(env, userId);
  await db.deleteUser(userId);
  // Catches an upload that arrived while the account was being deleted.
  await deleteUserStreams(env, userId).catch((err) => console.error('Stream sweep failed', userId, err));
  return json({ deleted: true });
}
