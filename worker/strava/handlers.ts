/**
 * Strava endpoints.
 *
 *   POST /api/strava/authorize   start OAuth; returns { url } (session JWT in the Authorization header)
 *   GET  /api/strava/callback    OAuth redirect target registered on Strava
 *   POST /api/strava/exchange    phone app only: finish OAuth with the grant the callback handed back
 *   POST /api/strava/sync        import recent activities, drop the ones deleted on Strava,
 *                                and import a batch of older history
 *   GET  /api/strava/streams/{id} recorded streams of one of the user's own Strava activities
 *   POST /api/strava/disconnect  revoke access on Strava and delete every Strava-derived row
 *   GET  /api/strava/webhook     Strava subscription validation (hub.challenge)
 *   POST /api/strava/webhook     Strava push events (create / update / delete / deauthorize)
 *
 * Strava API Policy points covered here:
 *   2.5 / 7.4  deletion on revocation, with a confirmation returned to the user
 *   6.3        deletions on Strava reflected within 48h (webhook + sync reconciliation)
 *   5.16 / 8.1 tokens stay server-side, signed state, no token in URLs
 */
import { isConfigured, type ConfiguredEnv, type Env, type WorkerContext } from '../env';
import {
  bearerToken,
  json,
  readBodyWithLimit,
  readCookie,
  readJsonWithLimit,
  redirectToApp,
  redirectToNativeApp,
  timingSafeEqual,
  tooManyRequests,
  withinLimit,
} from '../http';
import { decryptToken, encryptToken, isEncrypted } from '../crypto';
import { deleteStravaStreams } from '../streams';
import { SupabaseAdmin, type StravaConnection } from '../supabase';
import {
  STRAVA_SCOPE,
  StravaAuthRevokedError,
  deauthorize,
  ensureAccessToken,
  exchangeCode,
  getActivity,
  getActivityStreamsResponse,
  getAthleteProfile,
  listActivities,
  mapActivityRow,
  uploadActivityFit,
} from './api';
import {
  STATE_COOKIE,
  STATE_TTL_SECONDS,
  clearStateCookie,
  randomNonce,
  readState,
  signState,
  stateCookie,
  verifyState,
} from './state';

const SYNC_WINDOW_DAYS = 60;
const SYNC_PAGE_SIZE = 100;
const SYNC_MAX_PAGES = 5;
/**
 * History older than the sync window is imported a batch at a time: each sync
 * reads at most this many pages, going back from the oldest stored activity.
 * 5 pages of 200 keep one sync within a handful of calls of Strava's shared
 * rate limit while importing up to 1000 activities.
 */
const HISTORY_PAGE_SIZE = 200;
const HISTORY_MAX_PAGES = 5;
/**
 * The profile (weight, FTP) changes rarely: a sync reads it again only when the
 * last read is older than this, saving one Strava call on most syncs.
 */
const PROFILE_REFRESH_MS = 24 * 3600 * 1000;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
/**
 * Fewest seconds between two syncs of one user. Strava's rate limit is shared
 * by every user of the app, so one account must not be able to use it up.
 */
export const SYNC_COOLDOWN_SECONDS = 60;

const notConfigured = () =>
  json({ error: 'Strava is not configured on this deployment.' }, 503);

async function requireUser(
  request: Request,
  db: SupabaseAdmin
): Promise<{ userId: string } | { response: Response }> {
  const jwt = bearerToken(request);
  if (!jwt) return { response: json({ error: 'Missing Authorization header.' }, 401) };
  const userId = await db.userIdFromJwt(jwt);
  if (!userId) return { response: json({ error: 'Invalid session.' }, 401) };
  return { userId };
}

/**
 * Deletes every Strava-derived row and stream of a user (Policy 7.4).
 * Streams go first: if R2 fails, the connection is still there to retry from.
 */
export async function purgeStravaData(env: Env, db: SupabaseAdmin, userId: string): Promise<number> {
  await deleteStravaStreams(env, userId);
  const deleted = await db.deleteStravaActivities(userId);
  await db.deleteStravaConnection(userId);
  return deleted;
}

/** Deletes some Strava activities together with their streams. Returns how many rows. */
async function removeStravaActivities(
  env: Env,
  db: SupabaseAdmin,
  userId: string,
  externalIds: string[]
): Promise<number> {
  await deleteStravaStreams(env, userId, externalIds);
  return db.deleteStravaActivities(userId, externalIds);
}

/**
 * Fetches the weight and FTP Strava shares, when the athlete granted the
 * profile scope. Best effort: a failure here must not stop the sync, except
 * a revoked access, which the caller handles.
 */
async function fetchStravaProfile(token: string, scope: string | null | undefined) {
  if (!scope || !scope.split(',').includes('profile:read_all')) return null;
  try {
    return (await getAthleteProfile(token)) ?? null;
  } catch (err) {
    if (err instanceof StravaAuthRevokedError) throw err;
    console.warn('Strava profile not saved', err);
    return null;
  }
}

async function saveStravaProfile(db: SupabaseAdmin, userId: string, token: string, scope: string | null | undefined) {
  const profile = await fetchStravaProfile(token, scope);
  if (profile) {
    await db.patchStravaConnection(userId, {
      athlete_profile: profile,
      profile_synced_at: new Date().toISOString(),
    });
  }
}

/** The profile was read less than a day ago. */
function profileIsFresh(conn: StravaConnection, nowMs = Date.now()): boolean {
  const read = conn.profile_synced_at ? Date.parse(conn.profile_synced_at) : NaN;
  return Number.isFinite(read) && nowMs - read < PROFILE_REFRESH_MS;
}

// --- OAuth ---------------------------------------------------------------------

/** Body of `/api/strava/authorize` and `/api/strava/exchange` (bounded size). */
async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const parsed = await readJsonWithLimit(request);
  if (!parsed.ok) return {};
  return parsed.value && typeof parsed.value === 'object' ? (parsed.value as Record<string, unknown>) : {};
}

export async function handleAuthorize(request: Request, env: Env): Promise<Response> {
  if (!isConfigured(env)) return notConfigured();
  const db = new SupabaseAdmin(env);
  const auth = await requireUser(request, db);
  if ('response' in auth) return auth.response;
  if (!(await withinLimit(env.API_LIMITER, `strava-auth:${auth.userId}`))) return tooManyRequests();

  const fromApp = (await readJsonBody(request)).app === true;
  const origin = new URL(request.url).origin;
  const nonce = randomNonce();
  const state = await signState(
    {
      uid: auth.userId,
      nonce,
      exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
      ...(fromApp ? { app: true } : {}),
    },
    env.STRAVA_STATE_SECRET
  );

  const url = new URL('https://www.strava.com/oauth/authorize');
  url.searchParams.set('client_id', env.STRAVA_CLIENT_ID);
  url.searchParams.set('redirect_uri', `${origin}/api/strava/callback`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('approval_prompt', 'auto');
  url.searchParams.set('scope', STRAVA_SCOPE);
  url.searchParams.set('state', state);

  // The app keeps the nonce itself (the system browser that opens Strava does
  // not share cookies with the app); the web keeps it in an HttpOnly cookie.
  if (fromApp) return json({ url: url.toString(), nonce });
  return json({ url: url.toString() }, 200, { 'Set-Cookie': stateCookie(nonce) });
}

function hasActivityScope(scope: string): string[] | null {
  // Strava lets the user untick scopes on the consent page.
  const granted = scope.split(',');
  return granted.includes('activity:read_all') || granted.includes('activity:read') ? granted : null;
}

/** Exchanges the code and stores the connection. Returns the status for the UI. */
async function linkStrava(
  env: ConfiguredEnv,
  userId: string,
  code: string,
  granted: string[]
): Promise<'connected' | 'token_error' | 'db_error' | 'already_linked'> {
  const tokens = await exchangeCode(env, code);
  if (!tokens) return 'token_error';

  const db = new SupabaseAdmin(env);
  const athleteId = tokens.athlete?.id != null ? String(tokens.athlete.id) : null;
  try {
    // One Strava athlete, one account: webhooks identify the user by athlete id.
    if (athleteId) {
      const owner = await db.stravaAthleteOwner(athleteId);
      if (owner && owner !== userId) return 'already_linked';
    }
    await db.upsertStravaConnection({
      user_id: userId,
      status: 'connected',
      external_athlete_id: athleteId,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      token_expires_at: new Date(tokens.expires_at * 1000).toISOString(),
      scope: granted.join(','),
      last_error: null,
      // A new link may be a different Strava athlete: import its history from the start.
      history_complete: false,
    });
  } catch {
    return 'db_error';
  }
  await saveStravaProfile(db, userId, tokens.access_token, granted.join(',')).catch(() => undefined);
  return 'connected';
}

const appGrantContext = (state: string) => `strava-app-grant:${state}`;

/** The Strava code and granted scope inside a grant sealed for `state`, or null. */
async function openAppGrant(
  env: ConfiguredEnv,
  grant: string,
  state: string
): Promise<{ code: string; scope: string } | null> {
  if (!isEncrypted(grant)) return null;
  try {
    const plain = await decryptToken(grant, env.STRAVA_TOKEN_KEY, appGrantContext(state));
    const parsed = JSON.parse(plain) as { code?: unknown; scope?: unknown };
    if (typeof parsed?.code !== 'string' || !parsed.code || typeof parsed?.scope !== 'string') return null;
    return { code: parsed.code, scope: parsed.scope };
  } catch {
    return null;
  }
}

export async function handleCallback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const origin = url.origin;
  const clear = { 'Set-Cookie': clearStateCookie() };

  if (!isConfigured(env)) return redirectToApp(origin, 'error', clear);

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');

  // A flow started by the phone app goes back to the app, which finishes it
  // through /api/strava/exchange with its session and its nonce. Nothing is
  // linked here: the state is only read to choose where to send the browser.
  const appState = state ? await readState(state, env.STRAVA_STATE_SECRET) : null;
  if (appState?.app) {
    if (url.searchParams.get('error')) return redirectToNativeApp('cancelled');
    if (!code || !state) return redirectToNativeApp('error');
    const scopeParam = url.searchParams.get('scope') || '';
    if (!hasActivityScope(scopeParam)) return redirectToNativeApp('missing_scope');
    // The app's custom URL scheme can be claimed by other apps, so the Strava
    // code and granted scope never travel unauthenticated on it: both are sealed
    // to this state, and only /api/strava/exchange with the same state can open them.
    return redirectToNativeApp('authorized', {
      code: await encryptToken(JSON.stringify({ code, scope: scopeParam }), env.STRAVA_TOKEN_KEY, appGrantContext(state)),
      state,
      scope: scopeParam,
    });
  }

  if (url.searchParams.get('error')) return redirectToApp(origin, 'cancelled', clear);
  if (!code || !state) return redirectToApp(origin, 'error', clear);

  const payload = await verifyState(state, readCookie(request, STATE_COOKIE), env.STRAVA_STATE_SECRET);
  if (!payload || payload.app || payload.p) return redirectToApp(origin, 'invalid_state', clear);

  const granted = hasActivityScope(url.searchParams.get('scope') || '');
  if (!granted) return redirectToApp(origin, 'missing_scope', clear);

  return redirectToApp(origin, await linkStrava(env, payload.uid, code, granted), clear);
}

/**
 * Phone app only. Finishes the OAuth flow the callback handed back to the app.
 * The state must be signed, unexpired, issued for the app, carry the nonce the
 * app kept, and belong to the signed-in user: a consent link started by someone
 * else cannot attach their Strava account to this profile, nor this one to theirs.
 */
export async function handleExchange(request: Request, env: Env): Promise<Response> {
  if (!isConfigured(env)) return notConfigured();
  const db = new SupabaseAdmin(env);
  const auth = await requireUser(request, db);
  if ('response' in auth) return auth.response;
  if (!(await withinLimit(env.API_LIMITER, `strava-exchange:${auth.userId}`))) return tooManyRequests();

  const body = await readJsonBody(request);
  const str = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : '');
  const code = str('code');
  const state = str('state');
  if (!code || !state) return json({ error: 'Missing code or state.' }, 400);

  const payload = await verifyState(state, str('nonce') || null, env.STRAVA_STATE_SECRET);
  if (!payload || !payload.app || payload.p || payload.uid !== auth.userId) {
    return json({ status: 'invalid_state', error: 'The Strava authorization expired or was started elsewhere.' }, 400);
  }

  const grant = await openAppGrant(env, code, state);
  if (!grant) {
    return json({ status: 'invalid_state', error: 'The Strava authorization expired or was started elsewhere.' }, 400);
  }

  // Trust only the scope sealed by /api/strava/callback, never the client-supplied body.
  const granted = hasActivityScope(grant.scope);
  if (!granted) return json({ status: 'missing_scope', error: 'Strava activity permission was not granted.' }, 400);

  const status = await linkStrava(env, auth.userId, grant.code, granted);
  if (status === 'already_linked') {
    return json({ status, error: 'This Strava account is already connected to another account.' }, 409);
  }
  if (status !== 'connected') return json({ status, error: 'Could not finish connecting Strava.' }, 502);
  return json({ status });
}

// --- Sync ----------------------------------------------------------------------

export async function handleSync(request: Request, env: Env): Promise<Response> {
  if (!isConfigured(env)) return notConfigured();
  const db = new SupabaseAdmin(env);
  const auth = await requireUser(request, db);
  if ('response' in auth) return auth.response;

  if (!(await withinLimit(env.API_LIMITER, `sync:${auth.userId}`))) return tooManyRequests();
  const conn = await db.getStravaConnection(auth.userId);
  if (!conn) return json({ error: 'Strava account is not connected.' }, 404);

  const lastSync = conn.last_synced_at ? Date.parse(conn.last_synced_at) : NaN;
  if (Number.isFinite(lastSync) && Date.now() - lastSync < SYNC_COOLDOWN_SECONDS * 1000) {
    return json(
      { error: 'Strava was synced less than a minute ago. Please wait a moment and try again.' },
      429,
      { 'Retry-After': String(SYNC_COOLDOWN_SECONDS) }
    );
  }

  try {
    const result = await syncUser(env, db, conn);
    return json(result);
  } catch (err) {
    if (err instanceof StravaAuthRevokedError) {
      const deleted = await purgeStravaData(env, db, auth.userId);
      return json(
        {
          error:
            'Strava access was revoked from Strava. Your Strava data has been deleted from this app.',
          deleted_activities: deleted,
        },
        410
      );
    }
    // The detail can quote database internals: it goes to the logs only.
    console.error('Strava sync failed', err);
    const message = 'Strava sync failed. Please try again later.';
    await db.patchStravaConnection(auth.userId, { last_error: message }).catch(() => undefined);
    return json({ error: message }, 502);
  }
}

async function syncUser(
  env: ConfiguredEnv,
  db: SupabaseAdmin,
  conn: StravaConnection
): Promise<{ synced: number; removed: number }> {
  const token = await ensureAccessToken(env, db, conn);
  const afterEpoch = Math.floor((Date.now() - SYNC_WINDOW_DAYS * 86400 * 1000) / 1000);

  const fetched: Array<Record<string, any>> = [];
  let complete = false;
  for (let page = 1; page <= SYNC_MAX_PAGES; page++) {
    const batch = await listActivities(token, { after: afterEpoch }, page, SYNC_PAGE_SIZE);
    fetched.push(...batch);
    if (batch.length < SYNC_PAGE_SIZE) {
      complete = true;
      break;
    }
  }

  const since = complete ? new Date((afterEpoch + 86400) * 1000).toISOString() : null;
  const [, profile, stored] = await Promise.all([
    db.upsertActivities(fetched.map((a) => mapActivityRow(conn.user_id, a))),
    profileIsFresh(conn) ? Promise.resolve(null) : fetchStravaProfile(token, conn.scope),
    since ? db.listStravaActivityIdsSince(conn.user_id, since) : Promise.resolve<string[] | null>(null),
  ]);

  // Reconciliation (Policy 6.3): rows in the window that Strava no longer
  // returns were deleted (or made invisible) on Strava. Only safe when the
  // whole window was read. One day of margin avoids time zone edge cases.
  let removed = 0;
  if (stored) {
    const live = new Set(fetched.map((a) => String(a.id)));
    removed = await removeStravaActivities(
      env,
      db,
      conn.user_id,
      stored.filter((id) => !live.has(id))
    );
  }

  // Older activities uploaded later reach the account through the webhook, so
  // once the history is complete a sync no longer asks Strava for it.
  const history = conn.history_complete
    ? { imported: 0, complete: true }
    : await importHistory(db, token, conn.user_id);

  const now = new Date().toISOString();
  await db.patchStravaConnection(conn.user_id, {
    status: 'connected',
    last_synced_at: now,
    last_error: null,
    ...(profile ? { athlete_profile: profile, profile_synced_at: now } : {}),
    ...(history.complete && !conn.history_complete ? { history_complete: true } : {}),
  });
  return { synced: fetched.length + history.imported, removed };
}

/**
 * Imports activities older than the oldest stored Strava activity, at most
 * HISTORY_MAX_PAGES pages per call. Each page is saved as it arrives, so the
 * next sync carries on from where this one stopped. `complete` says Strava
 * returned a short page: nothing older is left, and later syncs skip this.
 *
 * `start_date_local` is local wall-clock time, while `before` is UTC: one day
 * of margin keeps time zones from skipping an activity. The overlap is
 * harmless, since rows are upserted on their Strava id.
 */
async function importHistory(
  db: SupabaseAdmin,
  token: string,
  userId: string
): Promise<{ imported: number; complete: boolean }> {
  const oldest = await db.oldestStravaActivityStart(userId);
  const oldestMs = oldest ? Date.parse(oldest) : NaN;
  const beforeEpoch = Number.isFinite(oldestMs)
    ? Math.floor(oldestMs / 1000) + 86400
    : Math.floor(Date.now() / 1000);

  let imported = 0;
  for (let page = 1; page <= HISTORY_MAX_PAGES; page++) {
    const batch = await listActivities(token, { before: beforeEpoch }, page, HISTORY_PAGE_SIZE);
    await db.upsertActivities(batch.map((a) => mapActivityRow(userId, a)));
    imported += batch.length;
    if (batch.length < HISTORY_PAGE_SIZE) return { imported, complete: true };
  }
  return { imported, complete: false };
}

// --- Upload --------------------------------------------------------------------

export async function handleUpload(request: Request, env: Env): Promise<Response> {
  if (!isConfigured(env)) return notConfigured();
  const db = new SupabaseAdmin(env);
  const auth = await requireUser(request, db);
  if ('response' in auth) return auth.response;
  if (!(await withinLimit(env.API_LIMITER, `strava-upload:${auth.userId}`))) return tooManyRequests();

  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.startsWith('multipart/form-data')) {
    return json({ error: 'Expected a multipart/form-data .FIT file upload.' }, 400);
  }

  const conn = await db.getStravaConnection(auth.userId);
  if (!conn) return json({ error: 'Strava account is not connected.' }, 404);

  const scopes = (conn.scope || '').split(',').map((s) => s.trim());
  if (!scopes.includes('activity:write')) {
    return json(
      {
        error: 'Strava write permission was not granted. Please reconnect Strava to enable uploads.',
        status: 'missing_write_scope',
      },
      403
    );
  }

  const body = await readBodyWithLimit(request, MAX_UPLOAD_BYTES);
  if (!body || body.byteLength === 0) return json({ error: 'File too large or empty.' }, 413);

  try {
    const token = await ensureAccessToken(env, db, conn);
    const { status, payload } = await uploadActivityFit(token, body, contentType);
    if (status >= 200 && status < 300) {
      return json({
        id: payload.id ?? null,
        status: payload.status ?? 'Your activity is still being processed.',
        activity_id: payload.activity_id ?? null,
      });
    }
    const errText = payload.error || payload.status || `Strava upload failed (HTTP ${status})`;
    if (/duplicate/i.test(errText)) {
      return json({ error: errText, status: 'duplicate' }, 409);
    }
    return json({ error: errText }, status === 403 ? 403 : 502);
  } catch (err) {
    if (err instanceof StravaAuthRevokedError) {
      const deleted = await purgeStravaData(env, db, auth.userId);
      return json(
        {
          error: 'Strava access was revoked from Strava. Your Strava data has been deleted from this app.',
          deleted_activities: deleted,
        },
        410
      );
    }
    console.error('Strava upload failed', err);
    return json({ error: 'Strava upload failed. Please try again later.' }, 502);
  }
}

// --- Disconnect ----------------------------------------------------------------

export async function handleDisconnect(request: Request, env: Env): Promise<Response> {
  if (!isConfigured(env)) return notConfigured();
  const db = new SupabaseAdmin(env);
  const auth = await requireUser(request, db);
  if ('response' in auth) return auth.response;
  if (!(await withinLimit(env.API_LIMITER, `strava-disconnect:${auth.userId}`))) return tooManyRequests();

  const conn = await db.getStravaConnection(auth.userId);
  if (conn) {
    try {
      await deauthorize(await ensureAccessToken(env, db, conn));
    } catch {
      // Already revoked or Strava unreachable: the local deletion below still runs.
    }
  }

  const deleted = await purgeStravaData(env, db, auth.userId);
  const deletedAt = new Date().toISOString();
  return json({
    disconnected: true,
    deleted_activities: deleted,
    deleted_at: deletedAt,
    message: `Strava disconnected. ${deleted} Strava activities and your Strava tokens were permanently deleted on ${deletedAt}.`,
  });
}

// --- Webhook -------------------------------------------------------------------

export function handleWebhookValidation(request: Request, env: Env): Response {
  const params = new URL(request.url).searchParams;
  const token = env.STRAVA_WEBHOOK_VERIFY_TOKEN;
  if (
    !token ||
    params.get('hub.mode') !== 'subscribe' ||
    !timingSafeEqual(params.get('hub.verify_token') ?? '', token) ||
    !params.get('hub.challenge')
  ) {
    return json({ error: 'Forbidden' }, 403);
  }
  return json({ 'hub.challenge': params.get('hub.challenge') });
}

export interface StravaWebhookEvent {
  object_type: 'activity' | 'athlete';
  object_id: number;
  aspect_type: 'create' | 'update' | 'delete';
  owner_id: number;
  subscription_id: number;
  updates?: Record<string, string>;
}

const stravaId = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** The event has the shape Strava sends: numeric ids, known types. */
export function isWebhookEvent(value: unknown): value is StravaWebhookEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  return (
    stravaId(event.object_id) &&
    stravaId(event.owner_id) &&
    (event.object_type === 'activity' || event.object_type === 'athlete') &&
    (event.aspect_type === 'create' || event.aspect_type === 'update' || event.aspect_type === 'delete') &&
    (event.updates === undefined || (typeof event.updates === 'object' && event.updates !== null))
  );
}

export async function handleWebhookEvent(
  request: Request,
  env: Env,
  ctx: WorkerContext
): Promise<Response> {
  if (!isConfigured(env)) return notConfigured();

  const parsed = await readJsonWithLimit(request);
  if (!parsed.ok) {
    return json(
      { error: parsed.reason === 'too_large' ? 'Payload too large' : 'Invalid JSON' },
      parsed.reason === 'too_large' ? 413 : 400
    );
  }

  const event = parsed.value as StravaWebhookEvent;
  if (!isWebhookEvent(event)) return json({ error: 'Invalid event' }, 400);

  // Without the subscription id configured, no event can be told apart from a forged one.
  // Always return the same 200 `{ received: true }` response on mismatch or rate-limit so
  // callers cannot use the response body as an oracle to brute-force subscription_id.
  if (
    !env.STRAVA_WEBHOOK_SUBSCRIPTION_ID ||
    !timingSafeEqual(String(event.subscription_id), env.STRAVA_WEBHOOK_SUBSCRIPTION_ID)
  ) {
    return json({ received: true });
  }

  // Events are unsigned, so cap how many Strava calls one athlete can cause.
  // A dropped event is recovered by the next sync.
  if (env.WEBHOOK_LIMITER) {
    const { success } = await env.WEBHOOK_LIMITER.limit({ key: String(event.owner_id) });
    if (!success) return json({ received: true });
  }

  // Strava wants a 200 within 2 seconds; the work continues in the background.
  ctx.waitUntil(
    processWebhookEvent(env, event).catch((err) => console.error('Strava webhook processing failed', err))
  );
  return json({ received: true });
}

/**
 * Webhook events are not signed by Strava, so the event is never trusted on
 * its own: every action is confirmed against the Strava API first. A forged
 * "delete" or "deauthorize" therefore cannot remove data that still exists.
 */
export async function processWebhookEvent(
  env: ConfiguredEnv,
  event: StravaWebhookEvent
): Promise<void> {
  // Also checked on arrival; repeated here because this runs on its own in tests and retries.
  if (!isWebhookEvent(event)) return;
  const db = new SupabaseAdmin(env);
  const conn = await db.getStravaConnectionByAthlete(String(event.owner_id));
  if (!conn) return;

  let token: string;
  try {
    token = await ensureAccessToken(env, db, conn);
  } catch (err) {
    if (err instanceof StravaAuthRevokedError) await purgeStravaData(env, db, conn.user_id);
    return;
  }

  try {
    if (event.object_type === 'athlete') {
      if (event.updates?.authorized === 'false') {
        // Confirm: with access revoked, Strava rejects the token.
        const res = await fetch('https://www.strava.com/api/v3/athlete', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) await purgeStravaData(env, db, conn.user_id);
      }
      return;
    }

    if (event.object_type === 'activity') {
      const id = String(event.object_id);
      const activity = await getActivity(token, id);
      // The athlete's token can also read other athletes' public activities: a
      // forged event must not copy one of those into this account.
      if (activity && String(activity.athlete?.id) !== String(event.owner_id)) return;
      if (activity) {
        if (event.aspect_type !== 'delete') {
          await db.upsertActivities([mapActivityRow(conn.user_id, activity)]);
        }
      } else {
        await removeStravaActivities(env, db, conn.user_id, [id]);
      }
    }
  } catch (err) {
    if (err instanceof StravaAuthRevokedError) await purgeStravaData(env, db, conn.user_id);
    else throw err;
  }
}

/** Seconds until Strava's 15-minute rate window starts again (at :00, :15, :30, :45). */
export const secondsToNextStravaWindow = (nowMs = Date.now()) => 900 - (Math.floor(nowMs / 1000) % 900);

/**
 * How long to wait after Strava's 429. Strava counts per 15 minutes and per
 * day (reset at midnight UTC) and says both in its headers ("15-min,daily"),
 * the read limits apart: past the daily one, waiting for the next window only
 * leads to another refusal, so the wait runs to midnight UTC.
 */
export function stravaRetryAfterSeconds(headers: Headers, nowMs = Date.now()): number {
  const pair = (name: string) => (headers.get(name) ?? '').split(',').map((v) => Number(v.trim()));
  for (const prefix of ['X-ReadRateLimit', 'X-RateLimit']) {
    const [, dailyLimit] = pair(`${prefix}-Limit`);
    const [, dailyUsage] = pair(`${prefix}-Usage`);
    if (dailyLimit > 0 && dailyUsage >= dailyLimit) return 86400 - (Math.floor(nowMs / 1000) % 86400);
  }
  return secondsToNextStravaWindow(nowMs);
}

/**
 * The recorded streams of one of the user's Strava activities. Only activities
 * stored in the user's account are asked for, so the token is never used to
 * read anyone else's. The body is Strava's JSON array, passed on unread; the
 * app keeps it in its stream storage, so each activity is asked for once.
 */
export async function handleStravaStreams(request: Request, env: Env, externalId: string): Promise<Response> {
  if (!isConfigured(env)) return notConfigured();
  if (!/^\d{1,20}$/.test(externalId)) return json({ error: 'Invalid activity id.' }, 400);
  const db = new SupabaseAdmin(env);
  const auth = await requireUser(request, db);
  if ('response' in auth) return auth.response;
  if (!(await withinLimit(env.API_LIMITER, `strava-streams:${auth.userId}`))) return tooManyRequests();

  const conn = await db.getStravaConnection(auth.userId);
  if (!conn) return json({ error: 'Strava account is not connected.' }, 404);
  if (!(await db.activityExists(auth.userId, 'strava', externalId))) return json({ error: 'Not found' }, 404);

  try {
    const token = await ensureAccessToken(env, db, conn);
    const res = await getActivityStreamsResponse(token, externalId);
    if (res.status === 429) {
      console.warn('Strava rate limit', {
        limit: res.headers.get('X-RateLimit-Limit'),
        usage: res.headers.get('X-RateLimit-Usage'),
        readLimit: res.headers.get('X-ReadRateLimit-Limit'),
        readUsage: res.headers.get('X-ReadRateLimit-Usage'),
      });
      return json({ error: 'Strava rate limit reached. Try again later.' }, 429, {
        'Retry-After': String(stravaRetryAfterSeconds(res.headers)),
      });
    }
    // No streams (manual activity) or no longer on Strava.
    if (res.status === 404 || res.status === 403) return json({ error: 'Not found' }, 404);
    if (!res.ok) return json({ error: 'Strava did not send the streams. Please try again later.' }, 502);
    return new Response(res.body, {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
    });
  } catch (err) {
    if (err instanceof StravaAuthRevokedError) {
      return json({ error: 'Strava access was revoked. Connect Strava again.' }, 410);
    }
    console.error('Strava streams failed', err);
    return json({ error: 'Strava did not send the streams. Please try again later.' }, 502);
  }
}
