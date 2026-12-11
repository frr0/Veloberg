import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../index';
import { fakeJwt, fakeJwtTag } from './fakeJwt';
import type { ConfiguredEnv, R2Bucket } from '../env';
import { processWebhookEvent } from '../strava/handlers';

/** In-memory R2. `pageSize` forces the cursor path of prefix deletions. */
function memoryBucket(pageSize = 1000) {
  const objects = new Map<string, { value: ArrayBuffer; metadata?: Record<string, string>; size?: number }>();
  const bucket: R2Bucket = {
    async put(key, value, options) {
      objects.set(key, { value, metadata: options?.httpMetadata });
    },
    async get(key) {
      const hit = objects.get(key);
      return hit ? { body: new Response(hit.value).body!, httpMetadata: hit.metadata } : null;
    },
    async delete(keys) {
      for (const key of [keys].flat()) objects.delete(key);
    },
    async list({ prefix, cursor }) {
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix) && k > (cursor ?? '')).sort();
      const page = keys.slice(0, pageSize);
      return {
        objects: page.map((key) => ({ key, size: objects.get(key)!.size ?? objects.get(key)!.value.byteLength })),
        truncated: keys.length > page.length,
        cursor: page[page.length - 1],
      };
    },
  };
  return { bucket, objects, keys: () => [...objects.keys()].sort() };
}

function makeEnv(bucket: R2Bucket): ConfiguredEnv {
  return {
    ASSETS: { fetch: async () => new Response('asset') },
    STREAMS: bucket,
    STRAVA_CLIENT_ID: '1',
    STRAVA_CLIENT_SECRET: 'cs',
    STRAVA_STATE_SECRET: 'state-secret',
    STRAVA_TOKEN_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
    SUPABASE_URL: 'https://db.example',
    SUPABASE_SERVICE_ROLE_KEY: 'srk',
  };
}

/** Each user owns the activity `i1` of their own name only: `ride-<user>`, plus a shared id `i1`. */
const OWNED: Record<string, string[]> = { alice: ['i1', 'ride-alice'], bob: ['i1', 'ride-bob'] };

function stubBackend() {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method || 'GET';
    calls.push(`${method} ${url}`);
    if (url.pathname === '/auth/v1/user') {
      const user = fakeJwtTag(new Headers(init?.headers).get('Authorization')).replace('jwt-', '');
      return OWNED[user] ? Response.json({ id: user }) : new Response(null, { status: 401 });
    }
    if (url.pathname.startsWith('/auth/v1/admin/users/')) return new Response('{}');
    if (url.pathname === '/rest/v1/activities' && method === 'GET') {
      const user = url.searchParams.get('user_id')!.slice(3);
      const id = url.searchParams.get('external_id')!.slice(3);
      return Response.json(OWNED[user]?.includes(id) ? [{ id: 'row' }] : []);
    }
    if (url.pathname === '/rest/v1/activities') return Response.json([{ id: 'row' }]);
    if (url.pathname === '/rest/v1/provider_connections' && method === 'GET') {
      return Response.json([
        {
          user_id: 'alice',
          external_athlete_id: '42',
          access_token: 'at',
          refresh_token: 'rt',
          token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
        },
      ]);
    }
    if (url.pathname.startsWith('/rest/v1/')) return new Response(null, { status: 204 });
    if (url.hostname === 'www.strava.com') {
      return url.pathname.startsWith('/api/v3/activities/') ? new Response(null, { status: 404 }) : new Response('{}');
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const STREAMS = [{ type: 'watts', data: [100, 200, 300] }];

function setup(pageSize?: number) {
  const r2 = memoryBucket(pageSize);
  const env = makeEnv(r2.bucket);
  const calls = stubBackend();
  const call = (method: string, path: string, user: string | null, body?: BodyInit, headers: Record<string, string> = {}) =>
    worker.fetch(
      new Request(`https://app.example${path}`, {
        method,
        headers: { ...(user ? { Authorization: `Bearer ${fakeJwt(`jwt-${user}`)}` } : {}), ...headers },
        body,
      }),
      env,
      { waitUntil: () => undefined }
    );
  /** Uploads like the app does: already gzipped. */
  const put = (path: string, user: string, streams: unknown = STREAMS) =>
    call('PUT', `/api/streams/${path}`, user, new Uint8Array(gzipSync(JSON.stringify(streams))));
  return { r2, env, calls, call, put };
}

describe('stream storage quota', () => {
  it("refuses an upload that would pass the account's quota, counting only that account", async () => {
    const { put, r2 } = setup();
    // Two gigabytes already stored by alice (sizes faked), one byte less than the quota.
    r2.objects.set('streams/alice/intervals/old.json', { value: new ArrayBuffer(1), size: 2 * 1024 ** 3 - 1 });
    r2.objects.set('streams/bob/intervals/big.json', { value: new ArrayBuffer(1), size: 2 * 1024 ** 3 });
    expect((await put('intervals/i1', 'alice')).status).toBe(413);
    expect(r2.objects.has('streams/alice/intervals/i1.json')).toBe(false);
    // Bob's usage does not count against Alice, and replacing an object does not count it twice.
    r2.objects.delete('streams/alice/intervals/old.json');
    expect((await put('intervals/i1', 'alice')).status).toBe(200);
    expect((await put('intervals/i1', 'alice')).status).toBe(200);
  });
});

describe('streams endpoints', () => {
  it('needs a valid session on every route', async () => {
    const { call, r2 } = setup();
    for (const user of [null, 'mallory']) {
      expect((await call('GET', '/api/streams/intervals/i1', user)).status).toBe(401);
      expect((await call('PUT', '/api/streams/intervals/i1', user, '[]')).status).toBe(401);
      expect((await call('DELETE', '/api/streams?provider=intervals', user)).status).toBe(401);
    }
    expect(r2.keys()).toEqual([]);
  });

  it('stores the gzipped body as sent under the signed-in user and returns it', async () => {
    const { call, r2 } = setup();
    const sent = new Uint8Array(gzipSync(JSON.stringify(STREAMS)));
    expect((await call('PUT', '/api/streams/intervals/i1', 'alice', sent)).status).toBe(200);
    expect(r2.keys()).toEqual(['streams/alice/intervals/i1.json']);
    const stored = r2.objects.get('streams/alice/intervals/i1.json')!;
    expect(stored.metadata).toEqual({ contentType: 'application/json', contentEncoding: 'gzip' });
    expect(new Uint8Array(stored.value)).toEqual(sent);

    const res = await call('GET', '/api/streams/intervals/i1', 'alice');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=3600');
    expect(res.headers.get('Content-Encoding')).toBe('gzip');
    const body = gunzipSync(new Uint8Array(await res.arrayBuffer())).toString();
    expect(JSON.parse(body)).toEqual(STREAMS);
  });

  it('stores the streams of a Strava archive activity under their own provider', async () => {
    const { call, r2 } = setup();
    const sent = new Uint8Array(gzipSync(JSON.stringify(STREAMS)));
    expect((await call('PUT', '/api/streams/strava_archive/ride-alice', 'alice', sent)).status).toBe(200);
    expect(r2.keys()).toEqual(['streams/alice/strava_archive/ride-alice.json']);
  });

  it('accepts plain JSON from apps that cannot compress', async () => {
    const { call, r2 } = setup();
    expect((await call('PUT', '/api/streams/intervals/i1', 'alice', JSON.stringify(STREAMS))).status).toBe(200);
    expect(r2.objects.get('streams/alice/intervals/i1.json')!.metadata).toEqual({ contentType: 'application/json' });
    const res = await call('GET', '/api/streams/intervals/i1', 'alice');
    expect(res.headers.get('Content-Encoding')).toBeNull();
    expect(await res.json()).toEqual(STREAMS);
  });

  it('never lets a user read, overwrite or delete the streams of another', async () => {
    const { call, put, r2 } = setup();
    await put('intervals/i1', 'alice');
    await put('manual/ride-alice', 'alice');

    // Same activity id, different session: a different object.
    expect((await call('GET', '/api/streams/intervals/i1', 'bob')).status).toBe(404);
    expect((await call('GET', '/api/streams/intervals/i1?userId=alice', 'bob')).status).toBe(404);
    // Bob has no activity with Alice's id, so he cannot even write under it.
    expect((await put('manual/ride-alice', 'bob')).status).toBe(404);
    await put('intervals/i1', 'bob', [{ type: 'watts', data: [1] }]);
    await call('DELETE', '/api/streams?provider=manual&userId=alice', 'bob');

    expect(r2.keys()).toEqual([
      'streams/alice/intervals/i1.json',
      'streams/alice/manual/ride-alice.json',
      'streams/bob/intervals/i1.json',
    ]);
    const res = await call('GET', '/api/streams/intervals/i1', 'alice');
    expect(JSON.parse(gunzipSync(new Uint8Array(await res.arrayBuffer())).toString())).toEqual(STREAMS);
  });

  it('validates provider, activity id and body', async () => {
    const { call, put, r2 } = setup();
    for (const path of ['wahoo/i1', 'intervals/a%2Fb', 'intervals/..%2F..%2Fbob', `intervals/${'a'.repeat(129)}`, 'intervals/a%20b']) {
      expect((await put(path, 'alice')).status, path).toBe(400);
      expect((await call('GET', `/api/streams/${path}`, 'alice')).status, path).toBe(400);
    }
    for (const path of ['/api/streams', '/api/streams?provider=wahoo', '/api/streams?provider=../bob']) {
      expect((await call('DELETE', path, 'alice')).status, path).toBe(400);
    }
    expect((await call('PUT', '/api/streams/intervals/i1', 'alice', '{nope')).status).toBe(400);
    expect((await call('PUT', '/api/streams/intervals/i1', 'alice', '')).status).toBe(400);
    expect((await call('PUT', '/api/streams/intervals/i1', 'alice', '[' + ' '.repeat(5 * 1024 * 1024))).status).toBe(413);
    expect((await put('intervals/unknown', 'alice')).status).toBe(404);
    expect(r2.keys()).toEqual([]);
  });

  it('deletes one provider across several list pages', async () => {
    const { call, r2 } = setup(2);
    for (let i = 0; i < 5; i++) await r2.bucket.put(`streams/alice/intervals/${i}.json`, new ArrayBuffer(1));
    await r2.bucket.put('streams/alice/manual/m.json', new ArrayBuffer(1));
    const res = await call('DELETE', '/api/streams?provider=intervals', 'alice');
    expect(await res.json()).toEqual({ deleted: 5 });
    expect(r2.keys()).toEqual(['streams/alice/manual/m.json']);
  });

  it('allows the phone app to call it across origins', async () => {
    const { call, put } = setup();
    const origin = { Origin: 'capacitor://localhost' };
    const preflight = await call('OPTIONS', '/api/streams/intervals/i1', null, undefined, origin);
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toContain('PUT');
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toContain('DELETE');
    await put('intervals/i1', 'alice');
    const res = await call('GET', '/api/streams/intervals/i1', 'alice', undefined, origin);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('capacitor://localhost');
    expect(res.headers.get('Vary')).toBe('Authorization, Origin');
  });
});

describe('stream clean-up', () => {
  async function seed(bucket: R2Bucket) {
    for (const key of [
      'streams/alice/intervals/i1.json',
      'streams/alice/manual/m.json',
      'streams/alice/strava/7.json',
      'streams/alice/strava/8.json',
      'streams/bob/strava/7.json',
    ]) {
      await bucket.put(key, new ArrayBuffer(1));
    }
  }

  it('account deletion removes every stream of that user before the user', async () => {
    const { call, r2, calls } = setup(2);
    await seed(r2.bucket);
    const remove = vi.spyOn(r2.bucket, 'delete');
    let deletedBeforeUser = false;
    remove.mockImplementation(async (keys) => {
      deletedBeforeUser ||= !calls.some((c) => c.includes('/auth/v1/admin/users/'));
      for (const key of [keys].flat()) r2.objects.delete(key);
    });
    const res = await call('POST', '/api/account/delete', 'alice', JSON.stringify({ confirm: true }));
    expect(res.status).toBe(200);
    expect(deletedBeforeUser).toBe(true);
    expect(r2.keys()).toEqual(['streams/bob/strava/7.json']);
  });

  it('keeps the account when the streams cannot be deleted', async () => {
    const { call, r2, calls } = setup();
    await seed(r2.bucket);
    vi.spyOn(r2.bucket, 'delete').mockRejectedValue(new Error('R2 down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await call('POST', '/api/account/delete', 'alice', JSON.stringify({ confirm: true }));
    expect(res.status).toBe(500);
    expect(calls.some((c) => c.startsWith('DELETE https://db.example/auth'))).toBe(false);
  });

  it('Strava disconnect removes only that user’s Strava streams', async () => {
    const { call, r2 } = setup();
    await seed(r2.bucket);
    expect((await call('POST', '/api/strava/disconnect', 'alice')).status).toBe(200);
    expect(r2.keys()).toEqual([
      'streams/alice/intervals/i1.json',
      'streams/alice/manual/m.json',
      'streams/bob/strava/7.json',
    ]);
  });

  it('Strava disconnect keeps the streams of the Strava archive, which are the rider’s own', async () => {
    const { call, r2 } = setup();
    await seed(r2.bucket);
    await r2.bucket.put('streams/alice/strava_archive/7.json', new ArrayBuffer(1));
    expect((await call('POST', '/api/strava/disconnect', 'alice')).status).toBe(200);
    expect(r2.keys()).toContain('streams/alice/strava_archive/7.json');
    expect(r2.keys()).not.toContain('streams/alice/strava/7.json');
  });

  it('a Strava delete event removes the stream of that activity', async () => {
    const { env, r2 } = setup();
    await seed(r2.bucket);
    await processWebhookEvent(env, {
      object_type: 'activity',
      object_id: 7,
      aspect_type: 'delete',
      owner_id: 42,
      subscription_id: 1,
    });
    expect(r2.keys()).not.toContain('streams/alice/strava/7.json');
    expect(r2.keys()).toContain('streams/alice/strava/8.json');
    expect(r2.keys()).toContain('streams/bob/strava/7.json');
  });
});
