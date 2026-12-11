/**
 * Garmin Connect through the Garmin Personal API, called by the Worker only.
 *
 *   POST /api/garmin/connect               { apiKey }: checks the key with Garmin
 *                                          and stores it encrypted
 *   GET  /api/garmin/activities            the athlete's activity list (JSON)
 *   GET  /api/garmin/activities/<id>/fit   the original .FIT file of one activity
 *   GET  /api/garmin/wellness?start=&end=  daily resting HR, HRV, sleep, weight, VO2max, steps
 *                                          (garminWellness.ts), at most 28 days per call
 *   GET  /api/garmin/status                whether this user may use Garmin Connect
 *                                          and has a key stored
 *   POST /api/garmin/key/delete            forgets the key, keeps the .FIT imports
 *
 * The rider creates a Personal API key on Garmin Connect and pastes it once.
 * Garmin does not accept the key on data calls: it is exchanged for a bearer
 * token (a JWT, valid 24 hours, no refresh token), which is cached per isolate.
 * Reference: https://github.com/garmin/connect-personal-api-python
 *
 * The key is stored AES-GCM encrypted (crypto.ts, Worker secret STRAVA_TOKEN_KEY)
 * with "garmin:<user id>" as additional data, so it opens only for its own user.
 * A key Garmin refuses (expired or deleted by the rider) marks the connection
 * as `error`, and the app asks for a new key.
 *
 * Garmin's terms for the Personal API: the key is for personal use only and may
 * not be shared with third parties. So only the users listed in the Worker
 * variable GARMIN_ALLOWED_USER_IDS (the people running this deployment) may use
 * these endpoints; everyone else gets 403.
 */
import { unzipSync } from 'fflate';
import { decryptToken, encryptToken } from './crypto';
import type { ConfiguredEnv, Env } from './env';
import { API_SECURITY_HEADERS, bearerToken, json, readJsonWithLimit, tooManyRequests, withinLimit } from './http';
import { mapGarminWellness, type GarminWellnessSources } from './garminWellness';
import { SupabaseAdmin } from './supabase';

export const GARMIN_API = 'https://personal.connectapi.garmin.com';
const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';
const ACTIVITIES_PATH = '/activitylist-service/activities/search/activities';
const DOWNLOAD_PATH = '/download-service/files/activity';

export const GARMIN_FIT_PATH = /^\/api\/garmin\/activities\/(\d{1,20})\/fit$/;

/** Printable ASCII without spaces: Garmin does not document the key format. */
const API_KEY = /^[\x21-\x7E]{8,1024}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ACTIVITY_TYPE = /^[a-z_]{1,40}$/;
const MAX_LIMIT = 100;
/** Largest activity ZIP read, and largest .FIT taken out of it. */
const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_FIT_BYTES = 50 * 1024 * 1024;

export const KEY_REFUSED_MESSAGE =
  'Garmin refused the Personal API key (expired or deleted). Create a new key on Garmin Connect and connect again.';

const keyContext = (userId: string) => `garmin:${userId}`;

// ---------------------------------------------------------------------------
// Bearer tokens
// ---------------------------------------------------------------------------

/** A token is renewed when it has less than this left. */
const TOKEN_MARGIN_MS = 5 * 60 * 1000;
/** Lifetime assumed when the token's `exp` cannot be read. */
const FALLBACK_TOKEN_TTL_MS = 60 * 60 * 1000;
const TOKEN_CACHE_MAX_ENTRIES = 500;
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

/** Clears the per-isolate bearer token cache (tests). */
export function resetGarminTokenCache(): void {
  tokenCache.clear();
}

/** Expiry of a JWT in ms since the epoch, or null when it cannot be read. */
export function jwtExpiry(token: string): number | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const padded = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    const exp = (JSON.parse(atob(padded)) as { exp?: unknown }).exp;
    return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

async function cacheKey(userId: string, apiKey: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${userId}\0${apiKey}`));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

type TokenResult = { ok: true; token: string } | { ok: false; refused: boolean; status: number };

/** Exchanges the Personal API key for a bearer token. */
async function exchangeKey(apiKey: string): Promise<TokenResult> {
  const res = await fetch(`${GARMIN_API}${TOKEN_PATH}`, {
    method: 'POST',
    headers: { Accept: '*/*', Authorization: `ApiKey ${apiKey}` },
    redirect: 'manual',
  });
  // Only a 401 says the key itself is refused. A 403 can come from Garmin's
  // edge (bot protection on datacenter IPs), a 429 from rate limiting.
  if (!res.ok) return { ok: false, refused: res.status === 401, status: res.status };
  const token = (await res.text()).trim();
  if (!token) return { ok: false, refused: false, status: 502 };
  return { ok: true, token };
}

async function bearerFor(userId: string, apiKey: string, forceNew = false): Promise<TokenResult> {
  const key = await cacheKey(userId, apiKey);
  const cached = tokenCache.get(key);
  if (!forceNew && cached && cached.expiresAt - Date.now() > TOKEN_MARGIN_MS) return { ok: true, token: cached.token };

  const result = await exchangeKey(apiKey);
  if (!result.ok) {
    tokenCache.delete(key);
    return result;
  }
  if (tokenCache.size >= TOKEN_CACHE_MAX_ENTRIES) {
    const first = tokenCache.keys().next().value;
    if (first !== undefined) tokenCache.delete(first);
  }
  tokenCache.set(key, { token: result.token, expiresAt: jwtExpiry(result.token) ?? Date.now() + FALLBACK_TOKEN_TTL_MS });
  return result;
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

function configured(env: Env): env is ConfiguredEnv {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY && env.STRAVA_TOKEN_KEY);
}

const notConfigured = () => json({ error: 'Garmin Connect is not configured on this deployment.' }, 503);
const notConnected = () => json({ error: 'Garmin Connect is not connected.' }, 409);
const keyRefused = () => json({ error: KEY_REFUSED_MESSAGE, code: 'garmin_key_refused' }, 409);

/**
 * The query string forwarded to the activity list, built only from the
 * parameters the app uses; null when one of them is not valid.
 */
export function activityListQuery(search: URLSearchParams): URLSearchParams | null {
  const out = new URLSearchParams();
  const start = search.get('start') ?? '0';
  const limit = search.get('limit') ?? '20';
  if (!/^\d{1,6}$/.test(start) || !/^\d{1,3}$/.test(limit)) return null;
  const limitNumber = Number(limit);
  if (limitNumber < 1 || limitNumber > MAX_LIMIT) return null;
  out.set('start', String(Number(start)));
  out.set('limit', String(limitNumber));
  for (const name of ['startDate', 'endDate'] as const) {
    const value = search.get(name);
    if (value === null) continue;
    if (!DATE.test(value)) return null;
    out.set(name, value);
  }
  const type = search.get('activityType');
  if (type !== null) {
    if (!ACTIVITY_TYPE.test(type)) return null;
    out.set('activityType', type);
  }
  return out;
}

/** The .FIT file inside the ZIP Garmin returns, or null when there is none. */
export function fitFromZip(zip: Uint8Array): Uint8Array | null {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip, {
      filter: (file) => /\.fit$/i.test(file.name) && file.originalSize <= MAX_FIT_BYTES,
    });
  } catch {
    return null;
  }
  const name = Object.keys(files).sort()[0];
  return name ? files[name] : null;
}

/** Whether the user may use Garmin Connect on this deployment (GARMIN_ALLOWED_USER_IDS). */
export function garminAllowed(env: Env, userId: string): boolean {
  const allowed = (env.GARMIN_ALLOWED_USER_IDS ?? '').split(',').map((id) => id.trim());
  return allowed.includes(userId) && userId !== '';
}

interface Authed {
  db: SupabaseAdmin;
  userId: string;
}

async function authenticate(request: Request, env: ConfiguredEnv, forRead: boolean): Promise<Authed | Response> {
  const db = new SupabaseAdmin(env);
  const jwt = bearerToken(request);
  if (!jwt) return json({ error: 'Missing Authorization header.' }, 401);
  const userId = forRead ? await db.userIdFromJwtForRead(jwt) : await db.userIdFromJwt(jwt);
  if (!userId) return json({ error: 'Invalid session.' }, 401);
  if (!garminAllowed(env, userId)) return json({ error: 'Garmin Connect is not available for this account.' }, 403);
  if (!(await withinLimit(env.API_LIMITER, `garmin:${userId}`))) return tooManyRequests();
  return { db, userId };
}

/** The stored key, in clear and as stored (to mark that very key as refused). */
async function storedKey(
  env: ConfiguredEnv,
  db: SupabaseAdmin,
  userId: string
): Promise<{ apiKey: string; stored: string } | null> {
  const conn = await db.getGarminConnection(userId);
  if (!conn?.api_key || conn.status !== 'connected') return null;
  try {
    return { apiKey: await decryptToken(conn.api_key, env.STRAVA_TOKEN_KEY, keyContext(userId)), stored: conn.api_key };
  } catch {
    return null;
  }
}

/**
 * Marks the connection as refused, only if it still holds the key that was
 * refused: a key connected meanwhile stays as it is.
 */
async function markRefused(db: SupabaseAdmin, userId: string, stored: string): Promise<Response> {
  await db.patchGarminConnection(userId, { status: 'error', last_error: KEY_REFUSED_MESSAGE }, stored);
  return keyRefused();
}

/** The error returned to the app when the token exchange fails for another reason than a refused key. */
const tokenError = (status: number) =>
  json({ error: `Garmin token error (HTTP ${status})` }, status === 429 ? 429 : 502);

/** A response made here (not connected, key refused...), returned to the app as is. */
type Local = { local: Response };

/**
 * A GET to the Garmin API with the user's stored key. A 401 on the data call
 * gets one retry with a new token (it may have been revoked early). The key is
 * marked as refused only when the token endpoint refuses it.
 */
async function garminGet(env: ConfiguredEnv, auth: Authed, pathAndQuery: string): Promise<Response | Local> {
  const key = await storedKey(env, auth.db, auth.userId);
  if (!key) return { local: notConnected() };

  for (let attempt = 0; attempt < 2; attempt++) {
    const bearer = await bearerFor(auth.userId, key.apiKey, attempt > 0);
    if (!bearer.ok) {
      if (bearer.refused) return { local: await markRefused(auth.db, auth.userId, key.stored) };
      return { local: tokenError(bearer.status) };
    }
    const res = await fetch(`${GARMIN_API}${pathAndQuery}`, {
      headers: { Authorization: `Bearer ${bearer.token}`, Accept: '*/*' },
      redirect: 'manual',
    });
    if (res.status === 401) {
      await res.body?.cancel();
      continue;
    }
    if (res.status >= 300 && res.status < 400) return { local: json({ error: 'Unexpected upstream redirect.' }, 502) };
    return res;
  }
  // Garmin has just issued a token for this key, so the key is valid: the
  // 401 is about this endpoint, not the key.
  return { local: json({ error: 'Garmin refused the request (HTTP 401).' }, 502) };
}

/** The error returned to the app for an unsuccessful Garmin data response. */
const upstreamError = (what: string, status: number) =>
  json({ error: `Garmin ${what} error (HTTP ${status})` }, status === 404 ? 404 : status === 429 ? 429 : 502);

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export async function handleGarminConnect(request: Request, env: Env): Promise<Response> {
  if (!configured(env)) return notConfigured();
  const auth = await authenticate(request, env, false);
  if (auth instanceof Response) return auth;

  const parsed = await readJsonWithLimit(request);
  if (!parsed.ok && parsed.reason === 'too_large') return json({ error: 'Payload too large.' }, 413);
  const body = (parsed.ok ? parsed.value : null) as { apiKey?: unknown } | null;
  const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
  if (!API_KEY.test(apiKey)) return json({ error: 'Invalid Garmin Personal API key.' }, 400);

  const bearer = await bearerFor(auth.userId, apiKey, true);
  if (!bearer.ok) {
    if (bearer.refused) return json({ error: 'Garmin refused this Personal API key. Check that you copied it whole.' }, 400);
    return tokenError(bearer.status);
  }

  await auth.db.upsertGarminConnection({
    user_id: auth.userId,
    status: 'connected',
    api_key: await encryptToken(apiKey, env.STRAVA_TOKEN_KEY, keyContext(auth.userId)),
    last_error: null,
  });
  return json({ connected: true });
}

/**
 * Forgets the stored key. The `garmin` connection row also stands for the
 * manual .FIT imports, so it stays, usable for them, and no activity is touched.
 */
export async function handleGarminKeyDelete(request: Request, env: Env): Promise<Response> {
  if (!configured(env)) return notConfigured();
  const auth = await authenticate(request, env, false);
  if (auth instanceof Response) return auth;
  await auth.db.patchGarminConnection(auth.userId, { api_key: null, status: 'connected', last_error: null });
  return json({ keyStored: false });
}

/**
 * `{ allowed, keyStored }`, for the app to show the Garmin key form only to
 * allowed users. Answers 200 to everyone signed in; never returns the key.
 */
export async function handleGarminStatus(request: Request, env: Env): Promise<Response> {
  if (!configured(env)) return json({ allowed: false, keyStored: false });
  const db = new SupabaseAdmin(env);
  const jwt = bearerToken(request);
  if (!jwt) return json({ error: 'Missing Authorization header.' }, 401);
  const userId = await db.userIdFromJwtForRead(jwt);
  if (!userId) return json({ error: 'Invalid session.' }, 401);
  if (!garminAllowed(env, userId)) return json({ allowed: false, keyStored: false });
  if (!(await withinLimit(env.API_LIMITER, `garmin:${userId}`))) return tooManyRequests();
  const conn = await db.getGarminConnection(userId);
  return json({ allowed: true, keyStored: Boolean(conn?.api_key) && conn?.status === 'connected' });
}

export async function handleGarminActivities(request: Request, env: Env): Promise<Response> {
  if (!configured(env)) return notConfigured();
  const query = activityListQuery(new URL(request.url).searchParams);
  if (!query) return json({ error: 'Invalid query.' }, 400);
  const auth = await authenticate(request, env, true);
  if (auth instanceof Response) return auth;

  const upstream = await garminGet(env, auth, `${ACTIVITIES_PATH}?${query}`);
  if ('local' in upstream) return upstream.local;
  if (!upstream.ok) return upstreamError('activity list', upstream.status);
  return new Response(upstream.body, {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...API_SECURITY_HEADERS },
  });
}

export async function handleGarminFit(request: Request, env: Env, activityId: string): Promise<Response> {
  if (!configured(env)) return notConfigured();
  const auth = await authenticate(request, env, true);
  if (auth instanceof Response) return auth;

  const upstream = await garminGet(env, auth, `${DOWNLOAD_PATH}/${activityId}`);
  if ('local' in upstream) return upstream.local;
  if (!upstream.ok) return upstreamError('download', upstream.status);
  const length = Number(upstream.headers.get('Content-Length') || 0);
  if (length > MAX_ZIP_BYTES) return json({ error: 'Activity file too large.' }, 413);
  const zip = new Uint8Array(await upstream.arrayBuffer());
  if (zip.byteLength > MAX_ZIP_BYTES) return json({ error: 'Activity file too large.' }, 413);

  const fit = fitFromZip(zip);
  if (!fit) return json({ error: 'No .FIT file in the Garmin download.' }, 502);
  return new Response(fit, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="garmin-${activityId}.fit"`,
      'Cache-Control': 'no-store',
      ...API_SECURITY_HEADERS,
    },
  });
}

/** Longest range of one wellness call: Garmin's sleep endpoint takes at most 31 days. */
export const WELLNESS_MAX_DAYS = 28;

/** `{ start, end }` when both are dates, in order and at most WELLNESS_MAX_DAYS days apart. */
export function wellnessRange(search: URLSearchParams): { start: string; end: string } | null {
  const start = search.get('start') ?? '';
  const end = search.get('end') ?? '';
  if (!DATE.test(start) || !DATE.test(end)) return null;
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000;
  if (!Number.isFinite(days) || days < 0 || days >= WELLNESS_MAX_DAYS) return null;
  return { start, end };
}

export async function handleGarminWellness(request: Request, env: Env): Promise<Response> {
  if (!configured(env)) return notConfigured();
  const range = wellnessRange(new URL(request.url).searchParams);
  if (!range) return json({ error: `Invalid range: start and end dates, at most ${WELLNESS_MAX_DAYS} days.` }, 400);
  const auth = await authenticate(request, env, true);
  if (auth instanceof Response) return auth;

  const { start, end } = range;
  const calls: Array<[keyof GarminWellnessSources, string]> = [
    ['hrv', `/hrv-service/hrv/daily/${start}/${end}`],
    ['sleep', `/sleep-service/sleep/dailySleepSummariesByDate?startDate=${start}&endDate=${end}`],
    ['summaries', `/usersummary-service/v2/dailysummaries?startDate=${start}&endDate=${end}`],
    ['weight', `/weight-service/weight/range/${start}/${end}?includeAll=false`],
    ['maxmet', `/metrics-service/metrics/maxmet/daily/${start}/${end}`],
  ];
  // One after the other: the first call renews the token, the others reuse it.
  const sources: GarminWellnessSources = {};
  const missing: string[] = [];
  for (const [name, path] of calls) {
    const upstream = await garminGet(env, auth, path);
    // Not connected or key refused: the same for every call.
    if ('local' in upstream) return upstream.local;
    if (!upstream.ok) {
      await upstream.body?.cancel();
      missing.push(name);
      continue;
    }
    // 204 or an empty body: Garmin has nothing for the range, which is not a failure.
    const text = upstream.status === 204 ? '' : await upstream.text();
    if (!text.trim()) continue;
    try {
      sources[name] = JSON.parse(text);
    } catch {
      missing.push(name);
    }
  }
  if (missing.length === calls.length) return json({ error: 'Garmin wellness data could not be read.' }, 502);
  return json({ days: mapGarminWellness(sources), missing });
}
