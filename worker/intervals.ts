/**
 * Intervals.icu through the Worker, so the athlete's API key never reaches the
 * browser or the phone after it is entered once.
 *
 *   POST /api/intervals/connect          { apiKey, athleteId }: verifies the key with
 *                                        Intervals.icu and stores it encrypted
 *   GET  /api/intervals/proxy/<path>     the Intervals.icu API call /api/v1/<path>
 *   POST /api/intervals/proxy/athlete/<id>/activities   .FIT upload (multipart)
 *
 * The key is stored AES-GCM encrypted (crypto.ts, Worker secret STRAVA_TOKEN_KEY)
 * with "intervals:<user id>" as additional data, so it opens only for its own
 * user and never as a Strava token. Keys saved in plain text by older app
 * versions are encrypted the first time they are used.
 *
 * A connection made with Intervals.icu OAuth (intervalsOAuth.ts) holds an access
 * token instead of the key, encrypted the same way under "intervals-oauth:<user id>",
 * and the proxy sends it as a Bearer token. The OAuth token wins when both exist.
 *
 * Only the read endpoints the app uses and the activity upload are forwarded;
 * the key could do more on Intervals.icu (edit or delete), but not through here.
 */
import { decryptToken, encryptToken, isEncrypted } from './crypto';
import type { ConfiguredEnv, Env } from './env';
import { API_SECURITY_HEADERS, bearerToken, json, readBodyWithLimit, readJsonWithLimit, tooManyRequests, withinLimit } from './http';
import { SupabaseAdmin } from './supabase';

const INTERVALS_API = 'https://intervals.icu/api/v1';
export const PROXY_PREFIX = '/api/intervals/proxy';

/** Largest .FIT upload forwarded. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const SEGMENT = '[A-Za-z0-9_.-]{1,64}';
/** Reads: /athlete/<id>[/...] and /activity/<id>[/...], at most three more segments. */
const READ_PATH = new RegExp(`^/(athlete|activity)/[A-Za-z0-9_-]{1,64}(/${SEGMENT}){0,3}$`);
const UPLOAD_PATH = /^\/athlete\/[A-Za-z0-9_-]{1,64}\/activities$/;
const API_KEY = /^[A-Za-z0-9_-]{8,256}$/;
const ATHLETE_ID = /^[A-Za-z0-9_-]{1,64}$/;

const keyContext = (userId: string) => `intervals:${userId}`;
export const oauthTokenContext = (userId: string) => `intervals-oauth:${userId}`;

const basicAuth = (apiKey: string) => `Basic ${btoa(`API_KEY:${apiKey}`)}`;

const KEY_CACHE_TTL_MS = 15 * 1000;
const KEY_CACHE_MAX_ENTRIES = 500;
/** The Authorization header for each user, key or OAuth token, for a few seconds. */
const keyCache = new Map<string, { authorization: string; expiresAt: number }>();

/** Clears the per-isolate Intervals.icu key cache (tests). */
export function resetIntervalsKeyCache(): void {
  keyCache.clear();
}

/** Evicts a single user's cached Intervals.icu key (disconnect / account deletion). */
export function evictIntervalsKey(userId: string): void {
  keyCache.delete(userId);
}

function getCachedKey(userId: string): string | null {
  const entry = keyCache.get(userId);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    keyCache.delete(userId);
    return null;
  }
  return entry.authorization;
}

function setCachedKey(userId: string, authorization: string): void {
  if (keyCache.size >= KEY_CACHE_MAX_ENTRIES) {
    const first = keyCache.keys().next().value;
    if (first !== undefined) keyCache.delete(first);
  }
  keyCache.set(userId, { authorization, expiresAt: Date.now() + KEY_CACHE_TTL_MS });
}

function configured(env: Env): env is ConfiguredEnv {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY && env.STRAVA_TOKEN_KEY);
}

const notConfigured = () => json({ error: 'Intervals.icu is not configured on this deployment.' }, 503);

/** The path to forward, or null when it is not one the app may call. */
export function proxiedPath(pathname: string, method: string): string | null {
  if (!pathname.startsWith(`${PROXY_PREFIX}/`)) return null;
  const path = pathname.slice(PROXY_PREFIX.length);
  // Dot segments are already resolved by the URL parser; refuse any left as a name.
  if (path.split('/').some((segment) => /^\.+$/.test(segment))) return null;
  if (method === 'GET') return READ_PATH.test(path) ? path : null;
  if (method === 'POST') return UPLOAD_PATH.test(path) ? path : null;
  return null;
}

/** The Authorization header for the user's stored credential, or null without one. */
async function storedAuthorization(
  env: ConfiguredEnv,
  db: SupabaseAdmin,
  userId: string,
  allowCache = true
): Promise<string | null> {
  if (allowCache) {
    const cached = getCachedKey(userId);
    if (cached) return cached;
  }

  const conn = await db.getIntervalsConnection(userId);
  if (!conn || conn.status !== 'connected') return null;
  if (conn.access_token) {
    try {
      const token = await decryptToken(conn.access_token, env.STRAVA_TOKEN_KEY, oauthTokenContext(userId));
      setCachedKey(userId, `Bearer ${token}`);
      return `Bearer ${token}`;
    } catch {
      return null;
    }
  }
  if (!conn.api_key) return null;
  if (isEncrypted(conn.api_key)) {
    try {
      const plain = await decryptToken(conn.api_key, env.STRAVA_TOKEN_KEY, keyContext(userId));
      setCachedKey(userId, basicAuth(plain));
      return basicAuth(plain);
    } catch {
      return null;
    }
  }
  // Plain text from an older version: encrypt it now.
  const plain = conn.api_key;
  await db.patchIntervalsConnection(userId, {
    api_key: await encryptToken(plain, env.STRAVA_TOKEN_KEY, keyContext(userId)),
  });
  setCachedKey(userId, basicAuth(plain));
  return basicAuth(plain);
}

export async function handleIntervalsConnect(request: Request, env: Env): Promise<Response> {
  if (!configured(env)) return notConfigured();
  const db = new SupabaseAdmin(env);
  const jwt = bearerToken(request);
  if (!jwt) return json({ error: 'Missing Authorization header.' }, 401);
  const userId = await db.userIdFromJwt(jwt);
  if (!userId) return json({ error: 'Invalid session.' }, 401);
  if (!(await withinLimit(env.API_LIMITER, `intervals-connect:${userId}`))) return tooManyRequests();

  const parsed = await readJsonWithLimit(request);
  if (!parsed.ok && parsed.reason === 'too_large') return json({ error: 'Payload too large.' }, 413);
  const body = (parsed.ok ? parsed.value : null) as { apiKey?: unknown; athleteId?: unknown } | null;
  const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
  const athleteId = typeof body?.athleteId === 'string' && body.athleteId.trim() ? body.athleteId.trim() : '0';
  if (!API_KEY.test(apiKey) || !ATHLETE_ID.test(athleteId)) {
    return json({ error: 'Invalid API Key or athlete id.' }, 400);
  }

  const res = await fetch(`${INTERVALS_API}/athlete/${athleteId}`, {
    headers: { Authorization: basicAuth(apiKey), Accept: 'application/json' },
  });
  if (res.status === 401 || res.status === 403) {
    return json(
      { error: 'Invalid API Key or unauthorized access. Please verify your Intervals.icu API Key.' },
      400
    );
  }
  if (res.status === 404) return json({ error: 'Athlete or resource not found on Intervals.icu.' }, 400);
  if (!res.ok) return json({ error: `Intervals.icu API error (HTTP ${res.status})` }, 502);
  const athlete = (await res.json().catch(() => null)) as { id?: unknown } | null;
  const verifiedId = typeof athlete?.id === 'string' && ATHLETE_ID.test(athlete.id) ? athlete.id : athleteId;

  await db.upsertIntervalsConnection({
    user_id: userId,
    status: 'connected',
    external_athlete_id: verifiedId,
    api_key: await encryptToken(apiKey, env.STRAVA_TOKEN_KEY, keyContext(userId)),
    // A key replaces an OAuth token: one credential per connection.
    access_token: null,
    scope: null,
    last_error: null,
  });
  setCachedKey(userId, basicAuth(apiKey));
  return json({ athleteId: verifiedId });
}

export async function handleIntervalsProxy(request: Request, env: Env): Promise<Response> {
  if (!configured(env)) return notConfigured();
  const url = new URL(request.url);
  const path = proxiedPath(url.pathname, request.method);
  if (!path) return json({ error: 'Not found' }, 404);

  const db = new SupabaseAdmin(env);
  const jwt = bearerToken(request);
  if (!jwt) return json({ error: 'Missing Authorization header.' }, 401);
  const isRead = request.method === 'GET';
  const userId = isRead ? await db.userIdFromJwtForRead(jwt) : await db.userIdFromJwt(jwt);
  if (!userId) return json({ error: 'Invalid session.' }, 401);
  if (!(await withinLimit(env.INTERVALS_LIMITER, `intervals:${userId}`))) return tooManyRequests();

  const authorization = await storedAuthorization(env, db, userId, isRead);
  if (!authorization) return json({ error: 'Intervals.icu is not connected.' }, 409);

  const target = new URL(`${INTERVALS_API}${path}`);
  target.search = url.search;
  // Paranoia: whatever the path, the call goes to the Intervals.icu API only.
  if (target.origin !== 'https://intervals.icu' || !target.pathname.startsWith('/api/v1/')) {
    return json({ error: 'Not found' }, 404);
  }

  const headers: Record<string, string> = { Authorization: authorization, Accept: 'application/json' };
  let body: ArrayBuffer | undefined;
  if (!isRead) {
    const type = request.headers.get('Content-Type');
    if (!type?.startsWith('multipart/form-data')) return json({ error: 'Expected a file upload.' }, 400);
    const bounded = await readBodyWithLimit(request, MAX_UPLOAD_BYTES);
    if (!bounded) return json({ error: 'File too large.' }, 413);
    body = bounded;
    headers['Content-Type'] = type;
  }

  // Cloudflare Workers only supports 'follow' and 'manual' (not 'error').
  const upstream = await fetch(target.toString(), { method: request.method, headers, body, redirect: 'manual' });
  if (upstream.status >= 300 && upstream.status < 400) {
    return json({ error: 'Unexpected upstream redirect.' }, 502);
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') || 'application/json',
      'Cache-Control': 'no-store',
      ...API_SECURITY_HEADERS,
    },
  });
}
