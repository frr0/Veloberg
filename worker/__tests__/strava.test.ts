import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../index';
import { fakeJwt } from './fakeJwt';
import type { ConfiguredEnv } from '../env';
import { decryptToken, encryptToken } from '../crypto';
import { handleWebhookValidation, processWebhookEvent } from '../strava/handlers';
import { signState, verifyState } from '../strava/state';

const SECRET = 'test-secret-test-secret-test-secret';
const TOKEN_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const OTHER_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));

const env: ConfiguredEnv = {
  ASSETS: { fetch: async () => new Response('asset') },
  STRAVA_CLIENT_ID: '1',
  STRAVA_CLIENT_SECRET: 'cs',
  STRAVA_STATE_SECRET: SECRET,
  STRAVA_TOKEN_KEY: TOKEN_KEY,
  STRAVA_WEBHOOK_VERIFY_TOKEN: 'verify-me',
  STRAVA_WEBHOOK_SUBSCRIPTION_ID: '1',
  SUPABASE_URL: 'https://db.example',
  SUPABASE_SERVICE_ROLE_KEY: 'srk',
};

afterEach(() => vi.unstubAllGlobals());

describe('OAuth state', () => {
  const now = 1_000_000;
  const payload = { uid: 'user-1', nonce: 'n1', exp: now + 600 };

  it('accepts a valid state with the matching cookie nonce', async () => {
    const state = await signState(payload, SECRET);
    expect(await verifyState(state, 'n1', SECRET, now)).toEqual(payload);
  });

  it('rejects a state opened in another browser (no or different cookie)', async () => {
    const state = await signState(payload, SECRET);
    expect(await verifyState(state, null, SECRET, now)).toBeNull();
    expect(await verifyState(state, 'other', SECRET, now)).toBeNull();
  });

  it('rejects expired, tampered or unsigned states', async () => {
    const state = await signState(payload, SECRET);
    expect(await verifyState(state, 'n1', SECRET, now + 601)).toBeNull();
    expect(await verifyState(state, 'n1', 'wrong-secret', now)).toBeNull();

    const forgedBody = btoa(JSON.stringify({ ...payload, uid: 'victim' })).replace(/=+$/, '');
    expect(await verifyState(`${forgedBody}.${state.split('.')[1]}`, 'n1', SECRET, now)).toBeNull();
    expect(await verifyState(btoa(JSON.stringify(payload)), 'n1', SECRET, now)).toBeNull();
  });
});

describe('token encryption', () => {
  it('round-trips and never stores the plaintext', async () => {
    const stored = await encryptToken('secret-token', TOKEN_KEY, 'user-1');
    expect(stored.startsWith('v1:')).toBe(true);
    expect(stored).not.toContain('secret-token');
    expect(await decryptToken(stored, TOKEN_KEY, 'user-1')).toBe('secret-token');
  });

  it('uses a fresh IV for every encryption', async () => {
    const a = await encryptToken('same', TOKEN_KEY, 'user-1');
    const b = await encryptToken('same', TOKEN_KEY, 'user-1');
    expect(a).not.toBe(b);
  });

  it('fails with the wrong key or when copied to another user row', async () => {
    const stored = await encryptToken('secret-token', TOKEN_KEY, 'user-1');
    await expect(decryptToken(stored, OTHER_KEY, 'user-1')).rejects.toThrow();
    await expect(decryptToken(stored, TOKEN_KEY, 'user-2')).rejects.toThrow();
  });

  it('passes legacy plaintext through and re-encrypts it in the database', async () => {
    expect(await decryptToken('old-plain', TOKEN_KEY, 'user-1')).toBe('old-plain');

    const calls = stubBackend({ activityOnStrava: true });
    await processWebhookEvent(env, event({}));
    const patch = calls.bodies.find((b) => b.includes('refresh_token'));
    expect(patch).toBeDefined();
    const parsed = JSON.parse(patch!);
    expect(parsed.access_token.startsWith('v1:')).toBe(true);
    expect(parsed.refresh_token.startsWith('v1:')).toBe(true);
    expect(await decryptToken(parsed.refresh_token, TOKEN_KEY, 'user-1')).toBe('rt');
  });
});

describe('webhook validation', () => {
  it('rejects a verify token that only shares a prefix', () => {
    const res = handleWebhookValidation(
      new Request('https://app.example/api/strava/webhook?hub.mode=subscribe&hub.verify_token=verify-me-too&hub.challenge=c'),
      env
    );
    expect(res.status).toBe(403);
  });

  const url = (token: string) =>
    `https://app.example/api/strava/webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=abc`;

  it('echoes the challenge only with the right verify token', async () => {
    const ok = handleWebhookValidation(new Request(url('verify-me')), env);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ 'hub.challenge': 'abc' });
    expect(handleWebhookValidation(new Request(url('nope')), env).status).toBe(403);
  });
});

/** Fake Supabase + Strava backed by in-memory state, recording every call. */
function stubBackend(opts: {
  activityOnStrava: boolean;
  tokenRevoked?: boolean;
  /** Strava athlete owning the activity Strava returns (the connected one by default). */
  activityOwner?: number;
  lastSyncedAt?: string | null;
}) {
  const calls: string[] = [];
  const bodies: string[] = [];
  const connection = {
    user_id: 'user-1',
    external_athlete_id: '42',
    access_token: 'at',
    refresh_token: 'rt',
    token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
    last_synced_at: opts.lastSyncedAt ?? null,
  };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    calls.push(`${method} ${url}`);
    if (typeof init?.body === 'string') bodies.push(init.body);
    if (url === 'https://db.example/auth/v1/user') return Response.json({ id: 'user-1' });
    if (url.startsWith('https://www.strava.com/api/v3/athlete/activities')) return Response.json([]);
    if (url.startsWith('https://db.example/rest/v1/provider_connections') && method === 'GET') {
      return Response.json([connection]);
    }
    if (url.startsWith('https://db.example/rest/v1/activities') && method === 'GET') return Response.json([]);
    if (url.startsWith('https://db.example/rest/v1/') && method === 'DELETE') {
      return Response.json([{ id: 'x' }]);
    }
    if (url.startsWith('https://db.example/rest/v1/')) return new Response(null, { status: 201 });
    if (url === 'https://www.strava.com/api/v3/athlete') {
      return new Response(null, { status: opts.tokenRevoked ? 401 : 200 });
    }
    if (url.startsWith('https://www.strava.com/api/v3/activities/')) {
      return opts.activityOnStrava
        ? Response.json({
            id: 7,
            athlete: { id: opts.activityOwner ?? 42 },
            name: 'Ride',
            start_date_local: '2026-11-20T08:00:00Z',
          })
        : new Response(null, { status: 404 });
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  });
  return Object.assign(calls, { bodies });
}

const event = (over: Partial<Parameters<typeof processWebhookEvent>[1]>) => ({
  object_type: 'activity' as const,
  object_id: 7,
  aspect_type: 'create' as const,
  owner_id: 42,
  subscription_id: 1,
  ...over,
});

describe('webhook events', () => {
  it('imports a created activity after fetching it from Strava', async () => {
    const calls = stubBackend({ activityOnStrava: true });
    await processWebhookEvent(env, event({}));
    expect(calls.some((c) => c.startsWith('POST https://db.example/rest/v1/activities'))).toBe(true);
  });

  it('deletes an activity only when Strava confirms it is gone', async () => {
    const goneCalls = stubBackend({ activityOnStrava: false });
    await processWebhookEvent(env, event({ aspect_type: 'delete' }));
    expect(goneCalls.some((c) => c.startsWith('DELETE https://db.example/rest/v1/activities'))).toBe(true);

    const forgedCalls = stubBackend({ activityOnStrava: true });
    await processWebhookEvent(env, event({ aspect_type: 'delete' }));
    expect(forgedCalls.some((c) => c.startsWith('DELETE'))).toBe(false);
  });

  it('purges all Strava data on a confirmed deauthorization', async () => {
    const calls = stubBackend({ activityOnStrava: true, tokenRevoked: true });
    await processWebhookEvent(
      env,
      event({ object_type: 'athlete', aspect_type: 'update', updates: { authorized: 'false' } })
    );
    expect(calls.some((c) => c.startsWith('DELETE https://db.example/rest/v1/activities'))).toBe(true);
    expect(calls.some((c) => c.startsWith('DELETE https://db.example/rest/v1/provider_connections'))).toBe(true);
  });

  it('ignores a forged deauthorization while the token still works', async () => {
    const calls = stubBackend({ activityOnStrava: true, tokenRevoked: false });
    await processWebhookEvent(
      env,
      event({ object_type: 'athlete', aspect_type: 'update', updates: { authorized: 'false' } })
    );
    expect(calls.some((c) => c.startsWith('DELETE'))).toBe(false);
  });
});

describe('forged webhook events', () => {
  it("does not copy another athlete's public activity into the account", async () => {
    const calls = stubBackend({ activityOnStrava: true, activityOwner: 99 });
    await processWebhookEvent(env, event({}));
    expect(calls.some((c) => c.startsWith('POST https://db.example/rest/v1/activities'))).toBe(false);
  });

  it('rejects ids that are not Strava ids, before any call', async () => {
    const calls = stubBackend({ activityOnStrava: false });
    for (const object_id of ['12a3', '../athlete', -1, 1.5, 'x'] as unknown[]) {
      const res = await worker.fetch(
        new Request('https://app.example/api/strava/webhook', {
          method: 'POST',
          body: JSON.stringify({ ...event({}), object_id, aspect_type: 'delete' }),
        }),
        env,
        { waitUntil: () => undefined }
      );
      expect(res.status).toBe(400);
    }
    await processWebhookEvent(env, { ...event({ aspect_type: 'delete' }), object_id: '12a3' as unknown as number });
    expect(calls).toHaveLength(0);
  });
});

describe('sync limits', () => {
  const ctx = { waitUntil: () => undefined };
  const sync = (extra: Partial<ConfiguredEnv> = {}) =>
    worker.fetch(
      new Request('https://app.example/api/strava/sync', { method: 'POST', headers: { Authorization: `Bearer ${fakeJwt('jwt')}` } }),
      { ...env, ...extra },
      ctx
    );

  it('refuses a second sync within a minute', async () => {
    const calls = stubBackend({ activityOnStrava: true, lastSyncedAt: new Date(Date.now() - 10_000).toISOString() });
    const res = await sync();
    expect(res.status).toBe(429);
    expect(calls.some((c) => c.includes('www.strava.com'))).toBe(false);
  });

  it('syncs again once the minute has passed', async () => {
    stubBackend({ activityOnStrava: true, lastSyncedAt: new Date(Date.now() - 61_000).toISOString() });
    expect((await sync()).status).toBe(200);
  });

  it('stops a user over the per-minute limit', async () => {
    const calls = stubBackend({ activityOnStrava: true });
    const res = await sync({ API_LIMITER: { limit: async () => ({ success: false }) } });
    expect(res.status).toBe(429);
    expect(calls.some((c) => c.includes('www.strava.com'))).toBe(false);
  });
});

describe('history import', () => {
  const ctx = { waitUntil: () => undefined };
  const sync = () =>
    worker.fetch(
      new Request('https://app.example/api/strava/sync', { method: 'POST', headers: { Authorization: `Bearer ${fakeJwt('jwt')}` } }),
      env,
      ctx
    );

  /** Strava with `history` activities older than the sync window; `oldest` is the oldest stored start. */
  function stubHistory(opts: {
    oldest: string | null;
    history: number;
    historyComplete?: boolean;
    profileSyncedAt?: string | null;
  }) {
    const listed: URL[] = [];
    const patches: Record<string, unknown>[] = [];
    let profileReads = 0;
    let upserted = 0;
    const connection = {
      user_id: 'user-1',
      external_athlete_id: '42',
      access_token: 'at',
      refresh_token: 'rt',
      token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      scope: 'read,activity:read_all,profile:read_all',
      last_synced_at: null,
      history_complete: opts.historyComplete ?? false,
      profile_synced_at: opts.profileSyncedAt ?? null,
    };
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      if (url === 'https://db.example/auth/v1/user') return Response.json({ id: 'user-1' });
      if (url === 'https://www.strava.com/api/v3/athlete') {
        profileReads++;
        return Response.json({ weight: 70, ftp: 250 });
      }
      if (url.startsWith('https://www.strava.com/api/v3/athlete/activities')) {
        const u = new URL(url);
        listed.push(u);
        if (u.searchParams.has('after')) return Response.json([]);
        const perPage = Number(u.searchParams.get('per_page'));
        const from = (Number(u.searchParams.get('page')) - 1) * perPage;
        const count = Math.max(0, Math.min(perPage, opts.history - from));
        return Response.json(
          Array.from({ length: count }, (_, i) => ({
            id: 1000 + from + i,
            name: 'Old ride',
            sport_type: 'Ride',
            start_date_local: '2019-07-08T08:10:59Z',
          }))
        );
      }
      if (url.startsWith('https://db.example/rest/v1/provider_connections') && method === 'GET') {
        return Response.json([connection]);
      }
      if (url.startsWith('https://db.example/rest/v1/activities') && method === 'GET') {
        if (url.includes('order=start_date_local.asc')) {
          return Response.json(opts.oldest ? [{ start_date_local: opts.oldest }] : []);
        }
        return Response.json([]);
      }
      if (url.startsWith('https://db.example/rest/v1/activities') && method === 'POST') {
        upserted += (JSON.parse(String(init?.body)) as unknown[]).length;
        return new Response(null, { status: 201 });
      }
      if (url.startsWith('https://db.example/rest/v1/provider_connections') && method === 'PATCH') {
        patches.push(JSON.parse(String(init?.body)));
        return new Response(null, { status: 204 });
      }
      if (url.startsWith('https://db.example/rest/v1/')) return new Response(null, { status: 201 });
      throw new Error(`unexpected fetch ${method} ${url}`);
    });
    return {
      listed,
      patches,
      profileReads: () => profileReads,
      upserted: () => upserted,
      saved: () => Object.assign({}, ...patches) as Record<string, unknown>,
    };
  }

  const historyCalls = (listed: URL[]) => listed.filter((u) => u.searchParams.has('before'));

  it('reads only the last 7 days and never asks Strava for older history (Policy 6.2)', async () => {
    const stub = stubHistory({ oldest: '2026-12-03T18:51:59+00:00', history: 5000 });
    const start = Date.now();
    const res = await sync();
    expect(res.status).toBe(200);
    expect(historyCalls(stub.listed)).toHaveLength(0);
    expect(stub.listed).toHaveLength(1);
    const after = Number(stub.listed[0].searchParams.get('after')) * 1000;
    expect(start - after).toBeGreaterThanOrEqual(7 * 86400_000 - 1000);
    expect(start - after).toBeLessThan(7 * 86400_000 + 60_000);
    expect(stub.upserted()).toBe(0);
    expect(await res.json()).toEqual({ synced: 0, removed: 0 });
  });

  it('still removes, within the 7-day window, activities deleted on Strava', async () => {
    const deleted: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      if (url === 'https://db.example/auth/v1/user') return Response.json({ id: 'user-1' });
      if (url.startsWith('https://www.strava.com/api/v3/athlete/activities')) {
        return Response.json([{ id: 11, name: 'Kept', sport_type: 'Ride', start_date_local: new Date().toISOString() }]);
      }
      if (url.startsWith('https://db.example/rest/v1/provider_connections') && method === 'GET') {
        return Response.json([
          {
            user_id: 'user-1',
            external_athlete_id: '42',
            access_token: 'at',
            refresh_token: 'rt',
            token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
            scope: 'read,activity:read_all',
            last_synced_at: null,
            history_complete: false,
            profile_synced_at: null,
          },
        ]);
      }
      if (url.startsWith('https://db.example/rest/v1/activities') && method === 'GET') {
        return Response.json([{ external_id: '11' }, { external_id: '12' }]);
      }
      if (url.startsWith('https://db.example/rest/v1/activities') && method === 'DELETE') {
        deleted.push(decodeURIComponent(new URL(url).searchParams.get('external_id') ?? ''));
        return Response.json([{ id: 'row' }]);
      }
      if (url.startsWith('https://db.example/rest/v1/')) return new Response(null, { status: 201 });
      throw new Error(`unexpected fetch ${method} ${url}`);
    });
    const res = await sync();
    expect(res.status).toBe(200);
    expect(deleted).toEqual(['in.(12)']);
    expect(await res.json()).toEqual({ synced: 1, removed: 1 });
  });

  it('asks Strava for no history once it is complete: one call for the recent window', async () => {
    const stub = stubHistory({
      oldest: '2018-06-27T09:58:34+00:00',
      history: 0,
      historyComplete: true,
      profileSyncedAt: new Date(Date.now() - 3600_000).toISOString(),
    });
    expect((await sync()).status).toBe(200);
    expect(historyCalls(stub.listed)).toHaveLength(0);
    expect(stub.listed).toHaveLength(1);
    expect(stub.profileReads()).toBe(0);
  });

  it('reads the profile again once a day has passed, and records when', async () => {
    const stub = stubHistory({
      oldest: null,
      history: 0,
      historyComplete: true,
      profileSyncedAt: new Date(Date.now() - 25 * 3600_000).toISOString(),
    });
    const before = Date.now();
    expect((await sync()).status).toBe(200);
    expect(stub.profileReads()).toBe(1);
    expect(stub.saved().athlete_profile).toEqual({ weight_kg: 70, ftp: 250 });
    expect(Date.parse(String(stub.saved().profile_synced_at))).toBeGreaterThanOrEqual(before);
  });

  it('reads the profile when it was never read', async () => {
    const stub = stubHistory({ oldest: null, history: 0, historyComplete: true });
    expect((await sync()).status).toBe(200);
    expect(stub.profileReads()).toBe(1);
  });
});

describe('webhook rate limit', () => {
  it('does no work for an athlete over the limit', async () => {
    const calls = stubBackend({ activityOnStrava: true });
    const res = await worker.fetch(
      new Request('https://app.example/api/strava/webhook', { method: 'POST', body: JSON.stringify(event({})) }),
      { ...env, WEBHOOK_LIMITER: { limit: async () => ({ success: false }) } },
      { waitUntil: () => undefined }
    );
    expect(await res.json()).toEqual({ received: true });
    expect(calls).toHaveLength(0);
  });

  it('ignores every event when no subscription id is configured without leaking an oracle', async () => {
    const calls = stubBackend({ activityOnStrava: true });
    const res = await worker.fetch(
      new Request('https://app.example/api/strava/webhook', { method: 'POST', body: JSON.stringify(event({})) }),
      { ...env, STRAVA_WEBHOOK_SUBSCRIPTION_ID: undefined },
      { waitUntil: () => undefined }
    );
    expect(await res.json()).toEqual({ received: true });
    expect(calls).toHaveLength(0);
  });

  it('rejects oversized webhook payloads with 413', async () => {
    const calls = stubBackend({ activityOnStrava: true });
    const res = await worker.fetch(
      new Request('https://app.example/api/strava/webhook', {
        method: 'POST',
        body: JSON.stringify({ ...event({}), updates: { title: 'x'.repeat(20_000) } }),
      }),
      env,
      { waitUntil: () => undefined }
    );
    expect(res.status).toBe(413);
    expect(calls).toHaveLength(0);
  });

  it('is not held by the per-IP limit, since all events come from Strava', async () => {
    stubBackend({ activityOnStrava: true });
    const ipLimited = { ...env, IP_LIMITER: { limit: async () => ({ success: false }) } };
    const webhook = await worker.fetch(
      new Request('https://app.example/api/strava/webhook', { method: 'POST', body: JSON.stringify(event({})) }),
      ipLimited,
      { waitUntil: () => undefined }
    );
    expect(webhook.status).toBe(200);
    const sync = await worker.fetch(
      new Request('https://app.example/api/strava/sync', { method: 'POST' }),
      ipLimited,
      { waitUntil: () => undefined }
    );
    expect(sync.status).toBe(429);
  });
});

describe('router', () => {
  const ctx = { waitUntil: () => undefined };

  it('serves the app for non-API paths and 404s unknown API routes', async () => {
    const page = await worker.fetch(new Request('https://app.example/activities'), env, ctx);
    expect(await page.text()).toBe('asset');
    const missing = await worker.fetch(new Request('https://app.example/api/nope'), env, ctx);
    expect(missing.status).toBe(404);
  });

  it('requires a session for authorize, sync and disconnect', async () => {
    for (const path of ['authorize', 'sync', 'disconnect']) {
      const res = await worker.fetch(
        new Request(`https://app.example/api/strava/${path}`, { method: 'POST' }),
        env,
        ctx
      );
      expect(res.status).toBe(401);
    }
  });
});

describe('phone app OAuth', () => {
  const ctx = { waitUntil: () => undefined };
  const exp = () => Math.floor(Date.now() / 1000) + 600;

  /** Signed-in user `user-1`, a working Strava token endpoint, and a writable database. */
  function stubAppBackend(athleteOwners: Array<{ user_id: string }> = []) {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      calls.push(`${method} ${url}`);
      if (url === 'https://db.example/auth/v1/user') return Response.json({ id: 'user-1' });
      if (url === 'https://www.strava.com/oauth/token') {
        return Response.json({ access_token: 'at', refresh_token: 'rt', expires_at: 2_000_000_000, athlete: { id: 42 } });
      }
      if (url.startsWith('https://db.example/rest/v1/') && method === 'GET') return Response.json(athleteOwners);
      if (url.startsWith('https://db.example/rest/v1/')) return new Response(null, { status: 201 });
      throw new Error(`unexpected fetch ${method} ${url}`);
    });
    return calls;
  }

  const exchange = (body: Record<string, string>) =>
    worker.fetch(
      new Request('https://app.example/api/strava/exchange', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fakeJwt('jwt')}`, 'Content-Type': 'application/json', Origin: 'https://localhost' },
        body: JSON.stringify(body),
      }),
      env,
      ctx
    );

  it('returns the nonce to the app instead of setting a cookie', async () => {
    stubAppBackend();
    const res = await worker.fetch(
      new Request('https://app.example/api/strava/authorize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fakeJwt('jwt')}`, 'Content-Type': 'application/json', Origin: 'https://localhost' },
        body: JSON.stringify({ app: true }),
      }),
      env,
      ctx
    );
    const body = (await res.json()) as { url: string; nonce: string };
    expect(res.headers.get('Set-Cookie')).toBeNull();
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://localhost');
    expect(body.nonce).toBeTruthy();
    const state = new URL(body.url).searchParams.get('state')!;
    expect((await verifyState(state, body.nonce, SECRET))?.app).toBe(true);
  });

  it('sends an app flow back to the app without linking anything', async () => {
    const calls = stubAppBackend();
    const state = await signState({ uid: 'user-1', nonce: 'n1', exp: exp(), app: true }, SECRET);
    const res = await worker.fetch(
      new Request(
        `https://app.example/api/strava/callback?code=c1&scope=read,activity:read_all&state=${encodeURIComponent(state)}`
      ),
      env,
      ctx
    );
    const location = new URL(res.headers.get('Location')!);
    expect(res.status).toBe(302);
    expect(location.protocol).toBe('com.velopulse.app:');
    expect(location.searchParams.get('status')).toBe('authorized');
    // The raw Strava code never travels on the custom scheme.
    expect(location.searchParams.get('code')).not.toBe('c1');
    expect(location.searchParams.get('code')!.startsWith('v1:')).toBe(true);
    expect(calls).toHaveLength(0);
  });

  /** What the callback hands the app for `state`. */
  async function grantFor(state: string): Promise<string> {
    const res = await worker.fetch(
      new Request(
        `https://app.example/api/strava/callback?code=c1&scope=read,activity:read_all&state=${encodeURIComponent(state)}`
      ),
      env,
      ctx
    );
    return new URL(res.headers.get('Location')!).searchParams.get('code')!;
  }

  it('refuses a raw code, or a grant issued for another state', async () => {
    const calls = stubAppBackend();
    const mine = await signState({ uid: 'user-1', nonce: 'n1', exp: exp(), app: true }, SECRET);
    const theirs = await signState({ uid: 'victim', nonce: 'n2', exp: exp(), app: true }, SECRET);
    const scope = 'read,activity:read_all';
    for (const code of ['c1', await grantFor(theirs)]) {
      expect((await exchange({ code, state: mine, nonce: 'n1', scope })).status).toBe(400);
    }
    expect(calls.some((c) => c.includes('strava.com') || c.includes('/rest/v1/'))).toBe(false);
  });

  it('refuses a Strava athlete already linked to another account', async () => {
    const calls = stubAppBackend([{ user_id: 'someone-else' }]);
    const state = await signState({ uid: 'user-1', nonce: 'n1', exp: exp(), app: true }, SECRET);
    const res = await exchange({ code: await grantFor(state), state, nonce: 'n1', scope: 'read,activity:read_all' });
    expect(res.status).toBe(409);
    expect(calls.some((c) => c.startsWith('POST https://db.example/rest/v1/'))).toBe(false);
  });

  it('links Strava when the app returns its nonce with its own session and ignores tampered scope', async () => {
    let savedBody: string | undefined;
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      calls.push(`${method} ${url}`);
      if (url === 'https://db.example/auth/v1/user') return Response.json({ id: 'user-1' });
      if (url === 'https://www.strava.com/oauth/token') {
        return Response.json({ access_token: 'at', refresh_token: 'rt', expires_at: 2_000_000_000, athlete: { id: 42 } });
      }
      if (url.startsWith('https://db.example/rest/v1/') && method === 'GET') return Response.json([]);
      if (url.startsWith('https://db.example/rest/v1/provider_connections')) {
        savedBody = typeof init?.body === 'string' ? init.body : undefined;
        return new Response(null, { status: 201 });
      }
      if (url.startsWith('https://db.example/rest/v1/')) return new Response(null, { status: 201 });
      throw new Error(`unexpected fetch ${method} ${url}`);
    });
    const state = await signState({ uid: 'user-1', nonce: 'n1', exp: exp(), app: true }, SECRET);
    const res = await exchange({
      code: await grantFor(state),
      state,
      nonce: 'n1',
      scope: 'read,activity:read_all,activity:write,profile:read_all',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'connected' });
    expect(calls.some((c) => c.startsWith('POST https://db.example/rest/v1/provider_connections'))).toBe(true);
    expect(JSON.parse(savedBody!).scope).toBe('read,activity:read_all');
  });

  it('refuses a wrong nonce, another user, or a web state', async () => {
    const calls = stubAppBackend();
    const appState = await signState({ uid: 'user-1', nonce: 'n1', exp: exp(), app: true }, SECRET);
    const otherUser = await signState({ uid: 'attacker', nonce: 'n1', exp: exp(), app: true }, SECRET);
    const webState = await signState({ uid: 'user-1', nonce: 'n1', exp: exp() }, SECRET);
    const scope = 'read,activity:read_all';
    expect((await exchange({ code: 'c', state: appState, nonce: 'other', scope })).status).toBe(400);
    expect((await exchange({ code: 'c', state: otherUser, nonce: 'n1', scope })).status).toBe(400);
    expect((await exchange({ code: 'c', state: webState, nonce: 'n1', scope })).status).toBe(400);
    expect(calls.some((c) => c.includes('strava.com') || c.includes('/rest/v1/'))).toBe(false);
  });

  it('answers CORS preflight only for the app origins', async () => {
    const preflight = (origin: string) =>
      worker.fetch(
        new Request('https://app.example/api/strava/sync', { method: 'OPTIONS', headers: { Origin: origin } }),
        env,
        ctx
      );
    expect((await preflight('capacitor://localhost')).status).toBe(204);
    expect((await preflight('https://evil.example')).status).toBe(403);
  });
});

describe('Strava profile', () => {
  it('keeps weight, FTP, name, place and picture', async () => {
    const { toStravaProfile } = await import('../strava/api');
    expect(
      toStravaProfile({ firstname: 'Ada', lastname: 'L', weight: 70.5, ftp: 0, city: 'Verona', country: '', profile_medium: 'https://x/p.jpg' })
    ).toEqual({ weight_kg: 70.5, full_name: 'Ada L', city: 'Verona', avatar_url: 'https://x/p.jpg' });
  });
});

describe('POST /api/strava/upload', () => {
  const ctx = { waitUntil: () => undefined };

  async function stubUploadBackend(scope: string, stravaStatus = 201, stravaBody: unknown = { id: 99, status: 'Processing' }) {
    const calls: string[] = [];
    const accessToken = await encryptToken('strava-tok', TOKEN_KEY, 'user-1');
    const refreshToken = await encryptToken('strava-ref', TOKEN_KEY, 'user-1');
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method || 'GET'} ${url}`);
      if (url === 'https://db.example/auth/v1/user') return Response.json({ id: 'user-1' });
      if (url.startsWith('https://db.example/rest/v1/provider_connections')) {
        return Response.json([
          {
            user_id: 'user-1',
            external_athlete_id: '42',
            access_token: accessToken,
            refresh_token: refreshToken,
            token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
            scope,
          },
        ]);
      }
      if (url === 'https://www.strava.com/api/v3/uploads') {
        return Response.json(stravaBody, { status: stravaStatus });
      }
      throw new Error(`unexpected fetch ${init?.method || 'GET'} ${url}`);
    });
    return calls;
  }

  it('uploads a multipart .FIT file when activity:write scope is granted', async () => {
    const calls = await stubUploadBackend('read,activity:read_all,activity:write,profile:read_all');
    const form = new FormData();
    form.append('data_type', 'fit');
    form.append('file', new Blob([new Uint8Array([1, 2, 3])]), 'ride.fit');
    const res = await worker.fetch(
      new Request('https://app.example/api/strava/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fakeJwt('jwt')}` },
        body: form,
      }),
      env,
      ctx
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: 99, status: 'Processing' });
    expect(calls).toContain('POST https://www.strava.com/api/v3/uploads');
  });

  it('returns 403 missing_write_scope when Strava was linked without activity:write', async () => {
    const calls = await stubUploadBackend('read,activity:read_all,profile:read_all');
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array([1, 2, 3])]), 'ride.fit');
    const res = await worker.fetch(
      new Request('https://app.example/api/strava/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fakeJwt('jwt')}` },
        body: form,
      }),
      env,
      ctx
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ status: 'missing_write_scope' });
    expect(calls.some((c) => c.includes('strava.com/api/v3/uploads'))).toBe(false);
  });

  it('rejects non-multipart payloads with 400', async () => {
    await stubUploadBackend('read,activity:read_all,activity:write');
    const res = await worker.fetch(
      new Request('https://app.example/api/strava/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fakeJwt('jwt')}`, 'Content-Type': 'application/json' },
        body: '{}',
      }),
      env,
      ctx
    );
    expect(res.status).toBe(400);
  });
});
