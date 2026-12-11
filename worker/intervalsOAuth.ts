/**
 * Connecting Intervals.icu with OAuth (Intervals.icu API terms, cl. 3.1: apps
 * for many users must use OAuth, not the athlete's API key).
 *
 *   POST /api/intervals/authorize   start OAuth; returns { url } (session JWT in the Authorization header)
 *   GET  /api/intervals/callback    redirect target registered on Intervals.icu
 *   POST /api/intervals/revoke      before a disconnect: withdraws Veloberg's access on Intervals.icu
 *
 * Web only for now; the phone apps keep the API key until they get the flow.
 * The state is signed and bound to an HttpOnly nonce cookie, like Strava's
 * (strava/state.ts), so a consent link started by someone else cannot attach
 * their Intervals.icu account to this profile. Intervals.icu issues an access
 * token without refresh token or documented expiry; it is stored encrypted and
 * the proxy (intervals.ts) sends it as a Bearer token.
 *
 * Off until the Worker has INTERVALS_CLIENT_ID and INTERVALS_CLIENT_SECRET.
 */
import { decryptToken, encryptToken } from './crypto';
import type { ConfiguredEnv, Env } from './env';
import { isConfigured } from './env';
import { bearerToken, json, readCookie, redirectToApp, tooManyRequests, withinLimit } from './http';
import { evictIntervalsKey, oauthTokenContext } from './intervals';
import { STATE_TTL_SECONDS, clearStateCookie, randomNonce, signState, stateCookie, verifyState } from './strava/state';
import { SupabaseAdmin } from './supabase';

const AUTHORIZE_URL = 'https://intervals.icu/oauth/authorize';
const REVOKE_URL = 'https://intervals.icu/api/v1/disconnect-app';
const TOKEN_URL = 'https://intervals.icu/api/oauth/token';
/** What the app reads (activities, wellness, calendar, sport settings) and the .FIT upload. */
export const INTERVALS_SCOPE = 'ACTIVITY:WRITE,WELLNESS:READ,CALENDAR:READ,SETTINGS:READ';
const NONCE_COOKIE = 'intervals_oauth_nonce';
const COOKIE_PATH = '/api/intervals';
const ATHLETE_ID = /^[A-Za-z0-9_-]{1,64}$/;

type OAuthEnv = ConfiguredEnv & { INTERVALS_CLIENT_ID: string; INTERVALS_CLIENT_SECRET: string };

export function intervalsOAuthConfigured(env: Env): env is OAuthEnv {
  return isConfigured(env) && Boolean(env.INTERVALS_CLIENT_ID && env.INTERVALS_CLIENT_SECRET);
}

export async function handleIntervalsAuthorize(request: Request, env: Env): Promise<Response> {
  if (!intervalsOAuthConfigured(env)) return json({ error: 'Intervals.icu OAuth is not configured.' }, 503);
  const db = new SupabaseAdmin(env);
  const jwt = bearerToken(request);
  if (!jwt) return json({ error: 'Missing Authorization header.' }, 401);
  const userId = await db.userIdFromJwt(jwt);
  if (!userId) return json({ error: 'Invalid session.' }, 401);
  if (!(await withinLimit(env.API_LIMITER, `intervals-auth:${userId}`))) return tooManyRequests();

  const nonce = randomNonce();
  const state = await signState(
    { uid: userId, nonce, exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS, p: 'intervals' },
    env.STRAVA_STATE_SECRET
  );
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_id', env.INTERVALS_CLIENT_ID);
  url.searchParams.set('redirect_uri', `${new URL(request.url).origin}/api/intervals/callback`);
  url.searchParams.set('scope', INTERVALS_SCOPE);
  url.searchParams.set('state', state);
  return json({ url: url.toString() }, 200, { 'Set-Cookie': stateCookie(nonce, NONCE_COOKIE, COOKIE_PATH) });
}

/** Exchanges the code (valid two minutes) for an access token and the athlete id. */
async function exchangeCode(env: OAuthEnv, code: string): Promise<{ token: string; athleteId: string; scope: string } | null> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: env.INTERVALS_CLIENT_ID, client_secret: env.INTERVALS_CLIENT_SECRET, code }),
  }).catch(() => null);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as {
    access_token?: unknown;
    scope?: unknown;
    athlete?: { id?: unknown };
  } | null;
  const token = typeof body?.access_token === 'string' ? body.access_token : '';
  const athleteId = body?.athlete?.id != null ? String(body.athlete.id) : '';
  if (!token || !ATHLETE_ID.test(athleteId)) return null;
  return { token, athleteId, scope: typeof body?.scope === 'string' ? body.scope : '' };
}

export async function handleIntervalsCallback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const origin = url.origin;
  const clear = { 'Set-Cookie': clearStateCookie(NONCE_COOKIE, COOKIE_PATH) };
  const back = (status: string) => redirectToApp(origin, status, clear, 'intervals');

  if (!intervalsOAuthConfigured(env)) return back('error');
  if (url.searchParams.get('error')) return back('cancelled');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) return back('error');

  const payload = await verifyState(state, readCookie(request, NONCE_COOKIE), env.STRAVA_STATE_SECRET);
  if (!payload || payload.app || payload.p !== 'intervals') return back('invalid_state');

  const grant = await exchangeCode(env, code);
  if (!grant) return back('token_error');

  try {
    await new SupabaseAdmin(env).upsertIntervalsConnection({
      user_id: payload.uid,
      status: 'connected',
      external_athlete_id: grant.athleteId,
      access_token: await encryptToken(grant.token, env.STRAVA_TOKEN_KEY, oauthTokenContext(payload.uid)),
      scope: grant.scope || null,
      // The OAuth token replaces the API key: the key is not kept.
      api_key: null,
      last_error: null,
    });
  } catch {
    return back('db_error');
  }
  evictIntervalsKey(payload.uid);
  return back('connected');
}

/**
 * Withdraws Veloberg's access on Intervals.icu for a connection made with OAuth
 * (also stops its webhooks there). Best effort: false when there is no OAuth
 * token or Intervals.icu does not confirm. A connection made with the API key
 * has nothing to withdraw here: the rider deletes the key on Intervals.icu.
 */
export async function revokeIntervalsAccess(env: ConfiguredEnv, db: SupabaseAdmin, userId: string): Promise<boolean> {
  evictIntervalsKey(userId);
  try {
    const conn = await db.getIntervalsConnection(userId);
    if (!conn?.access_token) return false;
    const token = await decryptToken(conn.access_token, env.STRAVA_TOKEN_KEY, oauthTokenContext(userId));
    // Bounded: a slow Intervals.icu must not hold up a disconnect or an account deletion.
    const res = await fetch(REVOKE_URL, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch (err) {
    console.warn('Intervals.icu revocation failed', err);
    return false;
  }
}

export async function handleIntervalsRevoke(request: Request, env: Env): Promise<Response> {
  if (!isConfigured(env)) return json({ error: 'Intervals.icu is not configured.' }, 503);
  const db = new SupabaseAdmin(env);
  const jwt = bearerToken(request);
  if (!jwt) return json({ error: 'Missing Authorization header.' }, 401);
  const userId = await db.userIdFromJwt(jwt);
  if (!userId) return json({ error: 'Invalid session.' }, 401);
  if (!(await withinLimit(env.API_LIMITER, `intervals-revoke:${userId}`))) return tooManyRequests();
  return json({ revoked: await revokeIntervalsAccess(env, db, userId) });
}
