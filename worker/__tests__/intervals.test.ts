import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../index';
import { fakeJwt } from './fakeJwt';
import type { ConfiguredEnv } from '../env';
import { decryptToken, encryptToken } from '../crypto';
import { proxiedPath, resetIntervalsKeyCache } from '../intervals';

const TOKEN_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
// Built, not written out: a literal would look like a leaked secret to the secret scanner.
const KEY = ['test', 'only', 'fake', 'intervals', 'key'].join('-');

const env: ConfiguredEnv = {
  ASSETS: { fetch: async () => new Response('asset') },
  STRAVA_CLIENT_ID: '1',
  STRAVA_CLIENT_SECRET: 'cs',
  STRAVA_STATE_SECRET: 'state',
  STRAVA_TOKEN_KEY: TOKEN_KEY,
  SUPABASE_URL: 'https://db.example',
  SUPABASE_SERVICE_ROLE_KEY: 'srk',
};

interface Stub {
  calls: Array<{ method: string; url: string; auth: string | null; body?: string }>;
}

/** Supabase and Intervals.icu. `stored` is the api_key column of the connection row. */
function stub(opts: { stored?: string | null; keyValid?: boolean } = {}): Stub {
  const calls: Stub['calls'] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const auth = new Headers(init?.headers).get('Authorization');
    calls.push({ method, url, auth, body: typeof init?.body === 'string' ? init.body : undefined });
    if (url === 'https://db.example/auth/v1/user') {
      return auth === `Bearer ${fakeJwt('jwt-alice')}` ? Response.json({ id: 'alice' }) : new Response(null, { status: 401 });
    }
    if (url.startsWith('https://db.example/rest/v1/provider_connections') && method === 'GET') {
      return Response.json(opts.stored === undefined ? [] : [{ api_key: opts.stored, status: 'connected' }]);
    }
    if (url.startsWith('https://db.example/rest/v1/')) return new Response(null, { status: 204 });
    if (url.startsWith('https://intervals.icu/api/v1/')) {
      if (auth !== `Basic ${btoa(`API_KEY:${KEY}`)}` || opts.keyValid === false) return new Response(null, { status: 401 });
      return Response.json({ id: 'i42', path: new URL(url).pathname + new URL(url).search });
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  });
  return { calls };
}

const call = (method: string, path: string, init: RequestInit = {}, extraEnv: Partial<ConfiguredEnv> = {}) =>
  worker.fetch(
    new Request(`https://app.example${path}`, {
      method,
      ...init,
      headers: { Authorization: `Bearer ${fakeJwt('jwt-alice')}`, ...(init.headers as Record<string, string>) },
    }),
    { ...env, ...extraEnv },
    { waitUntil: () => undefined }
  );

afterEach(() => {
  resetIntervalsKeyCache();
  vi.unstubAllGlobals();
});

describe('proxiedPath', () => {
  it('allows the read endpoints the app uses', () => {
    for (const path of [
      '/athlete/0',
      '/athlete/i42/wellness',
      '/athlete/i42/activities',
      '/athlete/i42/events',
      '/athlete/i42/power-curves',
      '/athlete/i42/sport-settings/Ride',
      '/activity/i123',
      '/activity/i123/streams',
    ]) {
      expect(proxiedPath(`/api/intervals/proxy${path}`, 'GET')).toBe(path);
    }
  });

  it('allows only the upload as a write, and nothing else', () => {
    expect(proxiedPath('/api/intervals/proxy/athlete/0/activities', 'POST')).toBe('/athlete/0/activities');
    expect(proxiedPath('/api/intervals/proxy/activity/i1', 'POST')).toBeNull();
    expect(proxiedPath('/api/intervals/proxy/activity/i1', 'DELETE')).toBeNull();
    expect(proxiedPath('/api/intervals/proxy/activity/i1', 'PUT')).toBeNull();
    for (const path of ['/settings', '/athlete', '/athlete/0/x/y/z/w', '/athlete/0/..', '/athlete/0/%2e%2e', '//evil.example/x']) {
      expect(proxiedPath(`/api/intervals/proxy${path}`, 'GET')).toBeNull();
    }
  });
});

describe('POST /api/intervals/connect', () => {
  it('stores the key encrypted for this user only and never returns it', async () => {
    const s = stub();
    const res = await call('POST', '/api/intervals/connect', { body: JSON.stringify({ apiKey: KEY, athleteId: '0' }) });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text)).toEqual({ athleteId: 'i42' });

    const write = s.calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/provider_connections'))!;
    const row = JSON.parse(write.body!);
    expect(row.api_key.startsWith('v1:')).toBe(true);
    expect(write.body).not.toContain(KEY);
    expect(await decryptToken(row.api_key, TOKEN_KEY, 'intervals:alice')).toBe(KEY);
    await expect(decryptToken(row.api_key, TOKEN_KEY, 'alice')).rejects.toThrow();
    expect(row).toMatchObject({ user_id: 'alice', provider: 'intervals', status: 'connected', external_athlete_id: 'i42' });
    // A key replaces an OAuth connection: its token and scope are cleared.
    expect(row).toMatchObject({ access_token: null, scope: null });
  });

  it('refuses a key Intervals.icu rejects, and stores nothing', async () => {
    const s = stub({ keyValid: false });
    const res = await call('POST', '/api/intervals/connect', { body: JSON.stringify({ apiKey: KEY }) });
    expect(res.status).toBe(400);
    expect(s.calls.some((c) => c.method === 'POST' && c.url.includes('/rest/v1/'))).toBe(false);
  });

  it('refuses malformed input before calling anyone', async () => {
    const s = stub();
    for (const body of [{ apiKey: 'short' }, { apiKey: `${KEY}/../x` }, { apiKey: KEY, athleteId: '../0' }, {}]) {
      expect((await call('POST', '/api/intervals/connect', { body: JSON.stringify(body) })).status).toBe(400);
    }
    expect(s.calls.some((c) => c.url.startsWith('https://intervals.icu'))).toBe(false);
  });

  it('needs a session', async () => {
    stub();
    const res = await call('POST', '/api/intervals/connect', {
      body: JSON.stringify({ apiKey: KEY }),
      headers: { Authorization: `Bearer ${fakeJwt('jwt-mallory')}` },
    });
    expect(res.status).toBe(401);
  });
});

describe('/api/intervals/proxy', () => {
  it('forwards a read with the stored key and the query string', async () => {
    const s = stub({ stored: await encryptToken(KEY, TOKEN_KEY, 'intervals:alice') });
    const res = await call('GET', '/api/intervals/proxy/athlete/i42/wellness?oldest=2026-01-01');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ path: '/api/v1/athlete/i42/wellness?oldest=2026-01-01', id: 'i42' });
    const upstream = s.calls.find((c) => c.url.startsWith('https://intervals.icu'))!;
    expect(upstream.url).toBe('https://intervals.icu/api/v1/athlete/i42/wellness?oldest=2026-01-01');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it("does not open another user's key", async () => {
    const s = stub({ stored: await encryptToken(KEY, TOKEN_KEY, 'intervals:bob') });
    const res = await call('GET', '/api/intervals/proxy/athlete/0');
    expect(res.status).toBe(409);
    expect(s.calls.some((c) => c.url.startsWith('https://intervals.icu'))).toBe(false);
  });

  it('encrypts a key stored in plain text by an older version', async () => {
    const s = stub({ stored: KEY });
    expect((await call('GET', '/api/intervals/proxy/athlete/0')).status).toBe(200);
    const patch = s.calls.find((c) => c.method === 'PATCH' && c.url.includes('provider=eq.intervals'))!;
    const stored = JSON.parse(patch.body!).api_key;
    expect(await decryptToken(stored, TOKEN_KEY, 'intervals:alice')).toBe(KEY);
  });

  it('answers 409 without a connection and 404 for paths outside the list', async () => {
    stub();
    expect((await call('GET', '/api/intervals/proxy/athlete/0')).status).toBe(409);
    stub({ stored: await encryptToken(KEY, TOKEN_KEY, 'intervals:alice') });
    expect((await call('GET', '/api/intervals/proxy/settings')).status).toBe(404);
    expect((await call('DELETE', '/api/intervals/proxy/activity/i1')).status).toBe(404);
    expect((await call('POST', '/api/intervals/proxy/activity/i1', { body: 'x' })).status).toBe(404);
  });

  it('forwards a .FIT upload only as multipart', async () => {
    const s = stub({ stored: await encryptToken(KEY, TOKEN_KEY, 'intervals:alice') });
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array([1, 2, 3])]), 'ride.fit');
    expect((await call('POST', '/api/intervals/proxy/athlete/0/activities', { body: form })).status).toBe(200);
    expect(s.calls.some((c) => c.method === 'POST' && c.url === 'https://intervals.icu/api/v1/athlete/0/activities')).toBe(true);
    expect(
      (await call('POST', '/api/intervals/proxy/athlete/0/activities', { body: '{}', headers: { 'Content-Type': 'application/json' } })).status
    ).toBe(400);
  });

  it('stops a user over the rate limit', async () => {
    const s = stub({ stored: await encryptToken(KEY, TOKEN_KEY, 'intervals:alice') });
    const res = await call('GET', '/api/intervals/proxy/athlete/0', {}, { INTERVALS_LIMITER: { limit: async () => ({ success: false }) } });
    expect(res.status).toBe(429);
    expect(s.calls.some((c) => c.url.startsWith('https://intervals.icu'))).toBe(false);
  });

  it('uses redirect: manual (Cloudflare Workers compatible) and blocks 3xx redirects', async () => {
    const stored = await encryptToken(KEY, TOKEN_KEY, 'intervals:alice');
    let seenRedirect: RequestRedirect | undefined;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://db.example/auth/v1/user') return Response.json({ id: 'alice' });
      if (url.startsWith('https://db.example/rest/v1/provider_connections')) {
        return Response.json([{ api_key: stored, status: 'connected' }]);
      }
      seenRedirect = init?.redirect;
      return new Response(null, { status: 302, headers: { Location: 'https://intervals.icu/other' } });
    });
    const res = await call('GET', '/api/intervals/proxy/athlete/0');
    expect(seenRedirect).toBe('manual');
    expect(res.status).toBe(502);
  });
});
