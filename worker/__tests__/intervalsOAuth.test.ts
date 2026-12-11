import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../index';
import { fakeJwt } from './fakeJwt';
import type { ConfiguredEnv } from '../env';
import { decryptToken, encryptToken } from '../crypto';
import { signState } from '../strava/state';
import { resetIntervalsKeyCache } from '../intervals';

const TOKEN_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
// Built, not written out: a literal would look like a leaked secret to the secret scanner.
const TOKEN = ['test', 'only', 'oauth', 'token'].join('-');

const env: ConfiguredEnv & { INTERVALS_CLIENT_ID: string; INTERVALS_CLIENT_SECRET: string } = {
  ASSETS: { fetch: async () => new Response('asset') },
  STRAVA_CLIENT_ID: '1',
  STRAVA_CLIENT_SECRET: 'cs',
  STRAVA_STATE_SECRET: 'state',
  STRAVA_TOKEN_KEY: TOKEN_KEY,
  SUPABASE_URL: 'https://db.example',
  SUPABASE_SERVICE_ROLE_KEY: 'srk',
  INTERVALS_CLIENT_ID: '77',
  INTERVALS_CLIENT_SECRET: 'ics',
};

type Call = { method: string; url: string; auth: string | null; body?: string };

/** Supabase, the Intervals.icu token endpoint and API. `row` is the stored connection. */
function stub(opts: { row?: Record<string, unknown>; tokenOk?: boolean } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const auth = new Headers(init?.headers).get('Authorization');
    const body = typeof init?.body === 'string' ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : undefined;
    calls.push({ method, url, auth, body });
    if (url === 'https://db.example/auth/v1/user') {
      return auth === `Bearer ${fakeJwt('jwt-alice')}` ? Response.json({ id: 'alice' }) : new Response(null, { status: 401 });
    }
    if (url.startsWith('https://db.example/rest/v1/provider_connections') && method === 'GET') {
      // Only the Intervals.icu row exists; the Strava lookup of account deletion finds none.
      return Response.json(opts.row && url.includes('provider=eq.intervals') ? [opts.row] : []);
    }
    if (url === 'https://db.example/auth/v1/admin/users/alice' && method === 'DELETE') return new Response(null, { status: 200 });
    if (url.startsWith('https://db.example/rest/v1/')) return new Response(null, { status: 204 });
    if (url === 'https://intervals.icu/api/oauth/token') {
      if (opts.tokenOk === false) return new Response(null, { status: 400 });
      return Response.json({ token_type: 'Bearer', access_token: TOKEN, scope: 'ACTIVITY:WRITE', athlete: { id: 'i42', name: 'A' } });
    }
    if (url === 'https://intervals.icu/api/v1/disconnect-app') {
      return new Response(null, { status: auth === `Bearer ${TOKEN}` && method === 'DELETE' ? 200 : 401 });
    }
    if (url.startsWith('https://intervals.icu/api/v1/')) {
      return auth === `Bearer ${TOKEN}` ? Response.json({ ok: true }) : new Response(null, { status: 401 });
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  });
  return calls;
}

const call = (method: string, path: string, headers: Record<string, string> = {}, extraEnv: Partial<typeof env> = {}) =>
  worker.fetch(
    new Request(`https://app.example${path}`, { method, headers: { Authorization: `Bearer ${fakeJwt('jwt-alice')}`, ...headers } }),
    { ...env, ...extraEnv },
    { waitUntil: () => undefined }
  );

/** Starts the flow and returns the state and the nonce cookie. */
async function start() {
  const res = await call('POST', '/api/intervals/authorize');
  expect(res.status).toBe(200);
  const url = new URL(((await res.json()) as { url: string }).url);
  const cookie = res.headers.get('Set-Cookie')!;
  return { url, state: url.searchParams.get('state')!, nonce: /intervals_oauth_nonce=([^;]+)/.exec(cookie)![1], cookie };
}

afterEach(() => {
  resetIntervalsKeyCache();
  vi.unstubAllGlobals();
});

describe('Intervals.icu OAuth', () => {
  it('is off without the client id and secret', async () => {
    stub();
    const res = await call('POST', '/api/intervals/authorize', {}, { INTERVALS_CLIENT_ID: undefined, INTERVALS_CLIENT_SECRET: undefined });
    expect(res.status).toBe(503);
  });

  it('sends the rider to Intervals.icu with the scopes, the callback and a state bound to a cookie', async () => {
    stub();
    const { url, cookie } = await start();
    expect(url.origin + url.pathname).toBe('https://intervals.icu/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('77');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example/api/intervals/callback');
    expect(url.searchParams.get('scope')).toBe('ACTIVITY:WRITE,WELLNESS:READ,CALENDAR:READ,SETTINGS:READ');
    expect(cookie).toContain('Path=/api/intervals');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
  });

  it('stores the token encrypted, drops the API key and returns to the app', async () => {
    const calls = stub();
    const { state, nonce } = await start();
    const res = await call('GET', `/api/intervals/callback?code=c1&state=${encodeURIComponent(state)}`, {
      Cookie: `intervals_oauth_nonce=${nonce}`,
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('https://app.example/?intervals=connected');

    const exchange = calls.find((c) => c.url === 'https://intervals.icu/api/oauth/token')!;
    expect(new URLSearchParams(exchange.body)).toEqual(new URLSearchParams({ client_id: '77', client_secret: 'ics', code: 'c1' }));
    const write = calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/provider_connections'))!;
    const row = JSON.parse(write.body!) as Record<string, unknown>;
    expect(row).toMatchObject({ user_id: 'alice', provider: 'intervals', external_athlete_id: 'i42', api_key: null, status: 'connected' });
    expect(row.access_token).not.toContain(TOKEN);
    expect(await decryptToken(row.access_token as string, TOKEN_KEY, 'intervals-oauth:alice')).toBe(TOKEN);
  });

  it('refuses a callback without the nonce cookie of the browser that started it', async () => {
    const calls = stub();
    const { state } = await start();
    const res = await call('GET', `/api/intervals/callback?code=c1&state=${encodeURIComponent(state)}`);
    expect(res.headers.get('Location')).toBe('https://app.example/?intervals=invalid_state');
    expect(calls.some((c) => c.url === 'https://intervals.icu/api/oauth/token')).toBe(false);
  });

  it('refuses a state of the Strava flow, even with a matching cookie', async () => {
    const calls = stub();
    const exp = Math.floor(Date.now() / 1000) + 600;
    for (const payload of [{ uid: 'alice', nonce: 'n1', exp }, { uid: 'alice', nonce: 'n1', exp, app: true }]) {
      const state = await signState(payload, 'state');
      const res = await call('GET', `/api/intervals/callback?code=c1&state=${encodeURIComponent(state)}`, {
        Cookie: 'intervals_oauth_nonce=n1',
      });
      expect(res.headers.get('Location')).toBe('https://app.example/?intervals=invalid_state');
    }
    expect(calls.some((c) => c.url === 'https://intervals.icu/api/oauth/token')).toBe(false);
  });

  it('the Strava callback refuses a state of the Intervals.icu flow', async () => {
    stub();
    const { state, nonce } = await start();
    const res = await call('GET', `/api/strava/callback?code=c1&scope=activity:read_all&state=${encodeURIComponent(state)}`, {
      Cookie: `strava_oauth_nonce=${nonce}`,
    });
    expect(res.headers.get('Location')).toBe('https://app.example/?strava=invalid_state');
  });

  it('reports a declined consent and a failed exchange', async () => {
    stub({ tokenOk: false });
    const declined = await call('GET', '/api/intervals/callback?error=access_denied');
    expect(declined.headers.get('Location')).toBe('https://app.example/?intervals=cancelled');
    const { state, nonce } = await start();
    const failed = await call('GET', `/api/intervals/callback?code=c1&state=${encodeURIComponent(state)}`, {
      Cookie: `intervals_oauth_nonce=${nonce}`,
    });
    expect(failed.headers.get('Location')).toBe('https://app.example/?intervals=token_error');
  });

  it('the proxy sends the stored OAuth token as a Bearer token', async () => {
    const stored = await encryptToken(TOKEN, TOKEN_KEY, 'intervals-oauth:alice');
    const calls = stub({ row: { api_key: null, access_token: stored, status: 'connected' } });
    const res = await call('GET', '/api/intervals/proxy/athlete/i42/wellness');
    expect(res.status).toBe(200);
    expect(calls.find((c) => c.url.startsWith('https://intervals.icu/api/v1/'))!.auth).toBe(`Bearer ${TOKEN}`);
  });

  it('revokes the OAuth access on Intervals.icu before a disconnect', async () => {
    const stored = await encryptToken(TOKEN, TOKEN_KEY, 'intervals-oauth:alice');
    const calls = stub({ row: { api_key: null, access_token: stored, status: 'connected' } });
    const res = await call('POST', '/api/intervals/revoke');
    expect(await res.json()).toEqual({ revoked: true });
    const revoke = calls.find((c) => c.url === 'https://intervals.icu/api/v1/disconnect-app')!;
    expect(revoke).toMatchObject({ method: 'DELETE', auth: `Bearer ${TOKEN}` });
  });

  it('has nothing to revoke for a connection made with the API key', async () => {
    const calls = stub({ row: { api_key: 'v1:whatever', access_token: null, status: 'connected' } });
    const res = await call('POST', '/api/intervals/revoke');
    expect(await res.json()).toEqual({ revoked: false });
    expect(calls.some((c) => c.url.startsWith('https://intervals.icu/'))).toBe(false);
  });

  it('revokes the OAuth access when the account is deleted', async () => {
    const stored = await encryptToken(TOKEN, TOKEN_KEY, 'intervals-oauth:alice');
    const calls = stub({ row: { api_key: null, access_token: stored, status: 'connected' } });
    const res = await worker.fetch(
      new Request('https://app.example/api/account/delete', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fakeJwt('jwt-alice')}` },
        body: JSON.stringify({ confirm: true }),
      }),
      env,
      { waitUntil: () => undefined }
    );
    expect(res.status).toBe(200);
    expect(calls.some((c) => c.url === 'https://intervals.icu/api/v1/disconnect-app' && c.method === 'DELETE')).toBe(true);
  });
});
