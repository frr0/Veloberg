import { afterEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import worker from '../index';
import { fakeJwt } from './fakeJwt';
import type { ConfiguredEnv } from '../env';
import { decryptToken, encryptToken } from '../crypto';
import { activityListQuery, fitFromZip, garminAllowed, jwtExpiry, KEY_REFUSED_MESSAGE, resetGarminTokenCache } from '../garmin';

const TOKEN_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
// Built, not written out: a literal would look like a leaked secret to the secret scanner.
const KEY = ['test', 'only', 'fake', 'garmin', 'key'].join('-');

const env: ConfiguredEnv = {
  ASSETS: { fetch: async () => new Response('asset') },
  STRAVA_CLIENT_ID: '1',
  STRAVA_CLIENT_SECRET: 'cs',
  STRAVA_STATE_SECRET: 'state',
  STRAVA_TOKEN_KEY: TOKEN_KEY,
  SUPABASE_URL: 'https://db.example',
  SUPABASE_SERVICE_ROLE_KEY: 'srk',
  GARMIN_ALLOWED_USER_IDS: 'carol, alice',
};

const b64url = (value: string) => btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** A bearer token shaped like Garmin's: a JWT whose `exp` is `expSeconds`. */
const garminJwt = (tag: string, expSeconds = Math.floor(Date.now() / 1000) + 24 * 3600) =>
  `${b64url('{"alg":"RS256"}')}.${b64url(JSON.stringify({ exp: expSeconds }))}.${tag}`;

interface Call {
  method: string;
  url: string;
  auth: string | null;
  body?: string;
}

interface StubOptions {
  /** The api_key column of the connection row; undefined means no row. */
  stored?: string | null;
  status?: string;
  /** Token endpoint answer: a token tag, or an HTTP status. */
  tokens?: Array<string | number>;
  /** Data endpoint answers, in order (default: 200). */
  data?: Array<number>;
  zip?: Uint8Array;
}

/** Supabase and Garmin. */
function stub(opts: StubOptions = {}): Call[] {
  const calls: Call[] = [];
  const tokens = [...(opts.tokens ?? ['t1', 't2', 't3'])];
  const data = [...(opts.data ?? [])];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const auth = new Headers(init?.headers).get('Authorization');
    calls.push({ method, url, auth, body: typeof init?.body === 'string' ? init.body : undefined });
    if (url === 'https://db.example/auth/v1/user') {
      return auth === `Bearer ${fakeJwt('jwt-alice')}` ? Response.json({ id: 'alice' }) : new Response(null, { status: 401 });
    }
    if (url.startsWith('https://db.example/rest/v1/provider_connections') && method === 'GET') {
      return Response.json(opts.stored === undefined ? [] : [{ api_key: opts.stored, status: opts.status ?? 'connected' }]);
    }
    if (url.startsWith('https://db.example/rest/v1/')) return new Response(null, { status: 204 });
    if (url === 'https://personal.connectapi.garmin.com/personalapitoken-service/personal-api/personal-api-key/token') {
      if (auth !== `ApiKey ${KEY}`) return new Response(null, { status: 401 });
      const next = tokens.shift() ?? 'tx';
      return typeof next === 'number' ? new Response(null, { status: next }) : new Response(`${garminJwt(next)}\n`);
    }
    if (url.startsWith('https://personal.connectapi.garmin.com/')) {
      const status = data.shift() ?? 200;
      if (status !== 200) return new Response(null, { status });
      if (url.includes('/download-service/')) return new Response(opts.zip ?? new Uint8Array());
      return Response.json([{ activityId: 1, path: new URL(url).pathname + new URL(url).search }]);
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  });
  return calls;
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

const connect = (apiKey: unknown) =>
  call('POST', '/api/garmin/connect', { body: JSON.stringify({ apiKey }), headers: { 'Content-Type': 'application/json' } });

const storedFor = (userId: string) => encryptToken(KEY, TOKEN_KEY, `garmin:${userId}`);
const garminCalls = (calls: Call[]) => calls.filter((c) => c.url.startsWith('https://personal.connectapi.garmin.com/'));
const patches = (calls: Call[]) => calls.filter((c) => c.method === 'PATCH').map((c) => JSON.parse(c.body ?? '{}'));

afterEach(() => {
  resetGarminTokenCache();
  vi.unstubAllGlobals();
});

describe('activityListQuery', () => {
  it('keeps only the parameters the app uses, with defaults', () => {
    const q = activityListQuery(new URLSearchParams('start=20&limit=50&startDate=2026-11-01&endDate=2026-12-01&activityType=cycling&x=1'));
    expect(q?.toString()).toBe('start=20&limit=50&startDate=2026-11-01&endDate=2026-12-01&activityType=cycling');
    expect(activityListQuery(new URLSearchParams(''))?.toString()).toBe('start=0&limit=20');
  });

  it('refuses invalid values', () => {
    for (const search of ['limit=0', 'limit=101', 'start=-1', 'start=a', 'startDate=2026-1-1', 'endDate=today', 'activityType=Cycling', 'activityType=a%26b']) {
      expect(activityListQuery(new URLSearchParams(search))).toBeNull();
    }
  });
});

describe('fitFromZip', () => {
  it('returns the .FIT file in the ZIP', () => {
    const fit = new Uint8Array([14, 16, 1, 2]);
    const zip = zipSync({ 'readme.txt': strToU8('x'), '123_ACTIVITY.fit': fit });
    expect(fitFromZip(zip)).toEqual(fit);
  });

  it('returns null without a .FIT file or for bytes that are not a ZIP', () => {
    expect(fitFromZip(zipSync({ 'a.gpx': strToU8('<gpx/>') }))).toBeNull();
    expect(fitFromZip(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe('jwtExpiry', () => {
  it('reads exp in milliseconds, or null', () => {
    expect(jwtExpiry(garminJwt('x', 1_800_000_000))).toBe(1_800_000_000_000);
    expect(jwtExpiry('not-a-jwt')).toBeNull();
    expect(jwtExpiry(`a.${b64url('{"exp":"soon"}')}.c`)).toBeNull();
  });
});

describe('garminAllowed', () => {
  it('allows only the listed user ids', () => {
    expect(garminAllowed(env, 'alice')).toBe(true);
    expect(garminAllowed(env, 'carol')).toBe(true);
    expect(garminAllowed(env, 'bob')).toBe(false);
    expect(garminAllowed(env, 'ali')).toBe(false);
    expect(garminAllowed({ ...env, GARMIN_ALLOWED_USER_IDS: undefined }, 'alice')).toBe(false);
    expect(garminAllowed({ ...env, GARMIN_ALLOWED_USER_IDS: '' }, '')).toBe(false);
  });
});

describe('Garmin Connect for users not allowed', () => {
  it('answers 403 on every endpoint, without reading or storing a key or calling Garmin', async () => {
    for (const allowed of [undefined, 'bob']) {
      const calls = stub({ stored: await storedFor('alice') });
      const extra = { GARMIN_ALLOWED_USER_IDS: allowed };
      const body = JSON.stringify({ apiKey: KEY });
      expect((await call('POST', '/api/garmin/connect', { body }, extra)).status).toBe(403);
      expect((await call('GET', '/api/garmin/activities', {}, extra)).status).toBe(403);
      expect((await call('GET', '/api/garmin/activities/1/fit', {}, extra)).status).toBe(403);
      expect(calls.filter((c) => c.url.includes('/rest/v1/'))).toHaveLength(0);
      expect(garminCalls(calls)).toHaveLength(0);
    }
  });
});

describe('POST /api/garmin/connect', () => {
  it('checks the key with Garmin and stores it encrypted for its own user', async () => {
    const calls = stub();
    const res = await connect(KEY);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ connected: true });

    const upsert = calls.find((c) => c.method === 'POST' && c.url.includes('provider_connections'));
    const row = JSON.parse(upsert?.body ?? '{}');
    expect(row).toMatchObject({ user_id: 'alice', provider: 'garmin', status: 'connected', last_error: null });
    expect(row.api_key).not.toContain(KEY);
    expect(await decryptToken(row.api_key, TOKEN_KEY, 'garmin:alice')).toBe(KEY);
    await expect(decryptToken(row.api_key, TOKEN_KEY, 'intervals:alice')).rejects.toThrow();
  });

  it('refuses a key Garmin does not accept, and stores nothing', async () => {
    const calls = stub({ tokens: [401] });
    const res = await connect(KEY);
    expect(res.status).toBe(400);
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('provider_connections'))).toBe(false);
  });

  it('refuses a malformed key without calling Garmin', async () => {
    const calls = stub();
    for (const bad of ['', 'short', 'has space in it', 42, null]) {
      expect((await connect(bad)).status).toBe(400);
    }
    expect(garminCalls(calls)).toHaveLength(0);
  });

  it('requires a session', async () => {
    stub();
    const res = await worker.fetch(
      new Request('https://app.example/api/garmin/connect', { method: 'POST', body: JSON.stringify({ apiKey: KEY }) }),
      env,
      { waitUntil: () => undefined }
    );
    expect(res.status).toBe(401);
  });
});

describe('GET /api/garmin/activities', () => {
  it('forwards the allowed query with a bearer token, and reuses the token', async () => {
    const calls = stub({ stored: await storedFor('alice') });
    const res = await call('GET', '/api/garmin/activities?start=0&limit=10&startDate=2026-12-01&evil=1');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      { activityId: 1, path: '/activitylist-service/activities/search/activities?start=0&limit=10&startDate=2026-12-01' },
    ]);
    await call('GET', '/api/garmin/activities');

    const garmin = garminCalls(calls);
    expect(garmin.filter((c) => c.url.endsWith('/token'))).toHaveLength(1);
    const data = garmin.filter((c) => !c.url.endsWith('/token'));
    expect(data).toHaveLength(2);
    for (const c of data) expect(c.auth).toMatch(/^Bearer .+\.t1$/);
  });

  it('answers 409 when Garmin is not connected', async () => {
    stub();
    expect((await call('GET', '/api/garmin/activities')).status).toBe(409);
    stub({ stored: await storedFor('alice'), status: 'error' });
    expect((await call('GET', '/api/garmin/activities')).status).toBe(409);
  });

  it('does not open a key stored for another user', async () => {
    const calls = stub({ stored: await storedFor('bob') });
    expect((await call('GET', '/api/garmin/activities')).status).toBe(409);
    expect(garminCalls(calls)).toHaveLength(0);
  });

  it('marks the connection as error when Garmin refuses the stored key', async () => {
    const calls = stub({ stored: await storedFor('alice'), tokens: [401] });
    const res = await call('GET', '/api/garmin/activities');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'garmin_key_refused' });
    expect(patches(calls)).toEqual([{ status: 'error', last_error: KEY_REFUSED_MESSAGE }]);
  });

  it('retries once with a new token after a 401, then gives up', async () => {
    let calls = stub({ stored: await storedFor('alice'), data: [401, 200] });
    expect((await call('GET', '/api/garmin/activities')).status).toBe(200);
    expect(garminCalls(calls).filter((c) => c.url.endsWith('/token'))).toHaveLength(2);
    expect(patches(calls)).toEqual([]);

    // Garmin issued a new token, so the key is valid: a Garmin error, the connection stays (#213).
    resetGarminTokenCache();
    calls = stub({ stored: await storedFor('alice'), data: [401, 401] });
    expect((await call('GET', '/api/garmin/activities')).status).toBe(502);
    expect(patches(calls)).toEqual([]);
  });

  it('refuses an invalid query before reading the key', async () => {
    const calls = stub({ stored: await storedFor('alice') });
    expect((await call('GET', '/api/garmin/activities?limit=1000')).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('maps Garmin errors without passing their body through', async () => {
    stub({ stored: await storedFor('alice'), data: [500] });
    expect((await call('GET', '/api/garmin/activities')).status).toBe(502);
    stub({ stored: await storedFor('alice'), data: [429] });
    expect((await call('GET', '/api/garmin/activities')).status).toBe(429);
  });
});

describe('GET /api/garmin/activities/<id>/fit', () => {
  it('returns the .FIT file taken out of the Garmin ZIP', async () => {
    const fit = new Uint8Array([14, 16, 9, 9, 9]);
    const calls = stub({ stored: await storedFor('alice'), zip: zipSync({ '987_ACTIVITY.fit': fit }) });
    const res = await call('GET', '/api/garmin/activities/987/fit');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(fit);
    expect(garminCalls(calls).some((c) => c.url === 'https://personal.connectapi.garmin.com/download-service/files/activity/987')).toBe(true);
  });

  it('answers 502 when the ZIP holds no .FIT file, 404 when Garmin has no such activity', async () => {
    stub({ stored: await storedFor('alice'), zip: zipSync({ 'a.gpx': strToU8('<gpx/>') }) });
    expect((await call('GET', '/api/garmin/activities/987/fit')).status).toBe(502);
    stub({ stored: await storedFor('alice'), data: [404] });
    expect((await call('GET', '/api/garmin/activities/987/fit')).status).toBe(404);
  });

  it('matches numeric ids only', async () => {
    stub({ stored: await storedFor('alice') });
    for (const id of ['abc', '1.2', '..', '1%2F2']) {
      expect((await call('GET', `/api/garmin/activities/${id}/fit`)).status).toBe(404);
    }
  });
});

describe('GET /api/garmin/status', () => {
  it('tells an allowed user whether a key is stored, without returning it', async () => {
    stub({ stored: await storedFor('alice') });
    let res = await call('GET', '/api/garmin/status');
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ allowed: true, keyStored: true });

    stub({ stored: await storedFor('alice'), status: 'error' });
    expect(await (await call('GET', '/api/garmin/status')).json()).toEqual({ allowed: true, keyStored: false });
    stub({ stored: null });
    expect(await (await call('GET', '/api/garmin/status')).json()).toEqual({ allowed: true, keyStored: false });
    stub();
    res = await call('GET', '/api/garmin/status');
    expect(await res.json()).toEqual({ allowed: true, keyStored: false });
  });

  it('answers allowed: false to other users without reading their connection', async () => {
    const calls = stub({ stored: await storedFor('alice') });
    const res = await call('GET', '/api/garmin/status', {}, { GARMIN_ALLOWED_USER_IDS: 'bob' });
    expect(await res.json()).toEqual({ allowed: false, keyStored: false });
    expect(calls.filter((c) => c.url.includes('/rest/v1/'))).toHaveLength(0);
  });

  it('requires a session', async () => {
    stub();
    const res = await worker.fetch(new Request('https://app.example/api/garmin/status'), env, { waitUntil: () => undefined });
    expect(res.status).toBe(401);
  });
  it('answers allowed: false when the deployment is not configured', async () => {
    const calls = stub({ stored: await storedFor('alice') });
    const res = await call('GET', '/api/garmin/status', {}, { STRAVA_TOKEN_KEY: undefined });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ allowed: false, keyStored: false });
    expect(calls).toHaveLength(0);
  });

  it('is rate limited per user', async () => {
    stub({ stored: await storedFor('alice') });
    const keys: string[] = [];
    const API_LIMITER = { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) };
    const res = await call('GET', '/api/garmin/status', {}, { API_LIMITER });
    expect(res.status).toBe(429);
    expect(keys).toEqual(['garmin:alice']);
  });
});

describe('a valid key is not marked as refused (#213)', () => {
  it('treats a 403, 429 or 5xx from the token endpoint as a Garmin error, not a refused key', async () => {
    for (const [status, expected] of [[403, 502], [429, 429], [503, 502]] as const) {
      resetGarminTokenCache();
      const calls = stub({ stored: await storedFor('alice'), tokens: [status] });
      expect((await call('GET', '/api/garmin/activities')).status).toBe(expected);
      expect(patches(calls)).toEqual([]);

      resetGarminTokenCache();
      stub({ tokens: [status] });
      const res = await connect(KEY);
      expect(res.status).toBe(expected);
    }
  });

  it('treats a 401 on a data call after a fresh token as a Garmin error', async () => {
    const calls = stub({ stored: await storedFor('alice'), data: [401, 401] });
    expect((await call('GET', '/api/garmin/activities')).status).toBe(502);
    expect(patches(calls)).toEqual([]);
  });

  it('marks as refused only the row that still holds the refused key', async () => {
    const stored = await storedFor('alice');
    const calls = stub({ stored, tokens: [401] });
    expect((await call('GET', '/api/garmin/activities')).status).toBe(409);
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(new URL(patch!.url).searchParams.get('api_key')).toBe(`eq.${stored}`);
  });
});

describe('POST /api/garmin/key/delete', () => {
  it('clears the key and its error on the Garmin row only, without deleting anything', async () => {
    const calls = stub({ stored: await storedFor('alice') });
    const res = await call('POST', '/api/garmin/key/delete');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ keyStored: false });

    const writes = calls.filter((c) => c.url.includes('/rest/v1/') && c.method !== 'GET');
    expect(writes).toHaveLength(1);
    expect(writes[0].method).toBe('PATCH');
    expect(writes[0].url).toContain('provider_connections?user_id=eq.alice&provider=eq.garmin');
    expect(JSON.parse(writes[0].body ?? '{}')).toEqual({ api_key: null, status: 'connected', last_error: null });
    expect(garminCalls(calls)).toHaveLength(0);
  });

  it('answers 403 to users not allowed and 401 without a session, writing nothing', async () => {
    let calls = stub({ stored: await storedFor('alice') });
    expect((await call('POST', '/api/garmin/key/delete', {}, { GARMIN_ALLOWED_USER_IDS: 'bob' })).status).toBe(403);
    expect(calls.filter((c) => c.url.includes('/rest/v1/'))).toHaveLength(0);

    calls = stub();
    const res = await worker.fetch(new Request('https://app.example/api/garmin/key/delete', { method: 'POST' }), env, {
      waitUntil: () => undefined,
    });
    expect(res.status).toBe(401);
    expect(calls.filter((c) => c.url.includes('/rest/v1/'))).toHaveLength(0);
  });

  it('is rate limited per user, writing nothing', async () => {
    const calls = stub({ stored: await storedFor('alice') });
    const API_LIMITER = { limit: async () => ({ success: false }) };
    expect((await call('POST', '/api/garmin/key/delete', {}, { API_LIMITER })).status).toBe(429);
    expect(calls.filter((c) => c.url.includes('/rest/v1/'))).toHaveLength(0);
  });

  it('answers 404 to other methods', async () => {
    stub();
    expect((await call('GET', '/api/garmin/key/delete')).status).toBe(404);
  });
});
