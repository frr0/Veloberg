/**
 * Worker entry point.
 *
 * `/api/*` is handled here (wrangler.toml sets `run_worker_first = ["/api/*"]`).
 * Existing static files are served without the Worker; a request that matches
 * none reaches `serveStatic` in static.ts (app page or 404).
 */
import { handleDeleteAccount } from './account';
import { GARMIN_FIT_PATH, handleGarminActivities, handleGarminConnect, handleGarminFit, handleGarminKeyDelete, handleGarminStatus, handleGarminWellness } from './garmin';
import { PROXY_PREFIX, handleIntervalsConnect, handleIntervalsProxy } from './intervals';
import { handleIntervalsAuthorize, handleIntervalsCallback, handleIntervalsRevoke } from './intervalsOAuth';
import { isConfigured, type Env, type WorkerContext } from './env';
import { expireStravaData } from './strava/expiry';
import { corsHeaders, json, tooManyRequests, withinLimit } from './http';
import { serveStatic } from './static';
import { handleDeleteStreams, handleGetStream, handlePutStream } from './streams';
import {
  handleAuthorize,
  handleCallback,
  handleDisconnect,
  handleExchange,
  handleSync,
  handleStravaStreams,
  handleUpload,
  handleWebhookEvent,
  handleWebhookValidation,
} from './strava/handlers';

type Handler = (request: Request, env: Env, ctx: WorkerContext) => Response | Promise<Response>;

const WEBHOOK_PATH = '/api/strava/webhook';

const routes: Record<string, Handler> = {
  'POST /api/account/delete': handleDeleteAccount,
  'POST /api/garmin/connect': handleGarminConnect,
  'GET /api/garmin/activities': handleGarminActivities,
  'GET /api/garmin/status': handleGarminStatus,
  'GET /api/garmin/wellness': handleGarminWellness,
  'POST /api/garmin/key/delete': handleGarminKeyDelete,
  'POST /api/intervals/connect': handleIntervalsConnect,
  'POST /api/intervals/authorize': handleIntervalsAuthorize,
  'GET /api/intervals/callback': handleIntervalsCallback,
  'POST /api/intervals/revoke': handleIntervalsRevoke,
  'DELETE /api/streams': handleDeleteStreams,
  'POST /api/strava/authorize': handleAuthorize,
  'GET /api/strava/callback': handleCallback,
  'POST /api/strava/exchange': handleExchange,
  'POST /api/strava/sync': handleSync,
  'POST /api/strava/upload': handleUpload,
  'POST /api/strava/disconnect': handleDisconnect,
  [`GET ${WEBHOOK_PATH}`]: handleWebhookValidation,
  [`POST ${WEBHOOK_PATH}`]: handleWebhookEvent,
};

const STREAM_PATH = /^\/api\/streams\/([^/]+)\/([^/]+)$/;
const STRAVA_STREAMS_PATH = /^\/api\/strava\/streams\/([^/]+)$/;
const streamHandlers = { GET: handleGetStream, PUT: handlePutStream };

function route(method: string, pathname: string): Handler | undefined {
  const exact = routes[`${method} ${pathname}`];
  if (exact) return exact;
  if (pathname.startsWith(`${PROXY_PREFIX}/`) && (method === 'GET' || method === 'POST')) return handleIntervalsProxy;
  const garminFit = GARMIN_FIT_PATH.exec(pathname);
  if (garminFit && method === 'GET') return (request, env) => handleGarminFit(request, env, garminFit[1]);
  const stravaStreams = STRAVA_STREAMS_PATH.exec(pathname);
  if (stravaStreams && method === 'GET') return (request, env) => handleStravaStreams(request, env, stravaStreams[1]);
  const stream = STREAM_PATH.exec(pathname);
  if (!stream || (method !== 'GET' && method !== 'PUT')) return undefined;
  return (request, env) => streamHandlers[method](request, env, stream[1], stream[2]);
}

/**
 * Adds the CORS headers in place: rebuilding the Response would lose the
 * `encodeBody: 'manual'` of the already compressed stream responses.
 */
function withHeaders(response: Response, headers: Record<string, string>): Response {
  if (response.status === 302) return response;
  for (const [key, value] of Object.entries(headers)) {
    if (key === 'Vary') response.headers.append(key, value);
    else response.headers.set(key, value);
  }
  return response;
}

export default {
  /** Cron trigger (wrangler.toml): removes Strava API data older than 7 days. */
  async scheduled(_controller: unknown, env: Env, ctx: WorkerContext): Promise<void> {
    if (!isConfigured(env)) return;
    ctx.waitUntil(
      expireStravaData(env)
        .then((done) => console.log('Strava expiry', done))
        .catch((err) => console.error('Strava expiry failed', err))
    );
  },

  async fetch(request: Request, env: Env, ctx: WorkerContext): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (!pathname.startsWith('/api/')) return serveStatic(request, env, pathname);

    // The phone app calls the API from its own WebView origin (see corsHeaders).
    const cors = corsHeaders(request);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: Object.keys(cors).length ? 204 : 403, headers: cors });
    }

    const handler = route(request.method, pathname.replace(/\/+$/, ''));
    if (!handler) return withHeaders(json({ error: 'Not found' }, 404), cors);

    // Pre-auth per-IP cap prevents unauthenticated floods from hitting Supabase Auth or R2.
    // Not on the Strava webhook: every event of every athlete comes from Strava's
    // few addresses, and the webhook has its own limit per athlete.
    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    const isWebhook = pathname.replace(/\/+$/, '') === WEBHOOK_PATH;
    if (!isWebhook && !(await withinLimit(env.IP_LIMITER, `ip:${clientIp}`))) {
      return withHeaders(tooManyRequests(), cors);
    }

    try {
      return withHeaders(await handler(request, env, ctx), cors);
    } catch (err) {
      console.error(pathname, err);
      return withHeaders(json({ error: 'Internal error' }, 500), cors);
    }
  },
};
