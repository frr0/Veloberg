import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfiguredEnv, R2Bucket } from '../env';
import { expireStravaData, retentionCutoff } from '../strava/expiry';
import worker from '../index';

const NOW = Date.parse('2026-12-20T03:00:00Z');
const DAY = 86_400_000;

/** R2 with an upload time per object. */
function fakeR2(objects: Record<string, number>) {
  const store = new Map(Object.entries(objects).map(([key, at]) => [key, new Date(at)]));
  const bucket: R2Bucket = {
    async put() {
      return undefined;
    },
    async get() {
      return null;
    },
    async delete(keys) {
      for (const key of [keys].flat()) store.delete(key);
    },
    async list({ prefix }) {
      const found = [...store.entries()].filter(([key]) => key.startsWith(prefix));
      return { objects: found.map(([key, uploaded]) => ({ key, uploaded })), truncated: false };
    },
  };
  return { bucket, keys: () => [...store.keys()].sort() };
}

type Row = { id?: string; user_id: string; external_id: string; provider: string; updated_at: number };

/** Supabase REST with activity rows (`updated_at`) and Strava connections; GET honours `limit`. */
function stubDb(input: Row[], connected: string[], opts: { failGet?: boolean } = {}) {
  let table = input.map((r, i) => ({ ...r, id: r.id ?? `00000000-0000-0000-0000-${String(i).padStart(12, '0')}` }));
  vi.stubGlobal('fetch', async (req: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(req));
    const method = init?.method || 'GET';
    if (url.pathname === '/rest/v1/provider_connections' && method === 'GET') {
      return Response.json(connected.map((user_id) => ({ user_id })));
    }
    if (url.pathname === '/rest/v1/activities') {
      expect(url.searchParams.get('provider')).toBe('eq.strava');
      if (method === 'GET') {
        if (opts.failGet) return new Response('down', { status: 503 });
        const before = Date.parse(url.searchParams.get('updated_at')!.replace(/^lt\./, ''));
        const limit = Number(url.searchParams.get('limit'));
        const hit = table.filter((r) => r.provider === 'strava' && r.updated_at < before).slice(0, limit);
        return Response.json(hit.map(({ id, user_id, external_id }) => ({ id, user_id, external_id })));
      }
      if (method === 'DELETE') {
        const ids = url.searchParams.get('id')!.replace(/^in\.\((.*)\)$/, '$1').split(',');
        const hit = table.filter((r) => r.provider === 'strava' && ids.includes(r.id));
        table = table.filter((r) => !hit.includes(r));
        return Response.json(hit.map(() => ({ id: 'x' })));
      }
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  });
  return { remaining: () => table.map((r) => `${r.provider}/${r.external_id}`).sort(), count: () => table.length };
}

const baseEnv = {
  ASSETS: { fetch: async () => new Response('asset') },
  STRAVA_CLIENT_ID: '1',
  STRAVA_CLIENT_SECRET: 'cs',
  STRAVA_STATE_SECRET: 's',
  STRAVA_TOKEN_KEY: 'k',
  SUPABASE_URL: 'https://db.example',
  SUPABASE_SERVICE_ROLE_KEY: 'srk',
};

afterEach(() => vi.unstubAllGlobals());

describe('Strava API data expiry (Policy 6.2)', () => {
  it('cuts at 6 days, so with a daily run nothing outlives 7 days', () => {
    expect(retentionCutoff(NOW).toISOString()).toBe('2026-12-14T03:00:00.000Z');
  });

  it('deletes rows fetched more than 7 days ago with their streams, and old streams; keeps the rest', async () => {
    const db = stubDb(
      [
        { user_id: 'alice', external_id: '1', provider: 'strava', updated_at: NOW - 8 * DAY },
        { user_id: 'alice', external_id: '2', provider: 'strava', updated_at: NOW - 2 * DAY },
        { user_id: 'bob', external_id: '3', provider: 'strava', updated_at: NOW - 30 * DAY },
        { user_id: 'alice', external_id: '9', provider: 'strava_archive', updated_at: NOW - 400 * DAY },
      ],
      ['alice']
    );
    const r2 = fakeR2({
      // Stream of an expired row, stored recently: goes with its row.
      'streams/alice/strava/1.json': NOW - DAY,
      // Stream of a fresh row, stored more than 7 days ago: goes.
      'streams/alice/strava/2.json': NOW - 9 * DAY,
      // Stream of a fresh row, stored recently: stays.
      'streams/alice/strava/4.json': NOW - DAY,
      // Bob is no longer connected but had an expired row: his old streams go too.
      'streams/bob/strava/3.json': NOW - 30 * DAY,
      'streams/bob/strava/5.json': NOW - 20 * DAY,
      // The rider's own data: never touched.
      'streams/alice/strava_archive/9.json': NOW - 400 * DAY,
      'streams/alice/manual/m.json': NOW - 400 * DAY,
      'streams/alice/intervals/i.json': NOW - 400 * DAY,
    });
    const env = { ...baseEnv, STREAMS: r2.bucket } as ConfiguredEnv;

    const done = await expireStravaData(env, NOW);

    expect(done).toEqual({ activities: 2, streams: 4, failedUsers: 0 });
    expect(db.remaining()).toEqual(['strava/2', 'strava_archive/9']);
    expect(r2.keys()).toEqual([
      'streams/alice/intervals/i.json',
      'streams/alice/manual/m.json',
      'streams/alice/strava/4.json',
      'streams/alice/strava_archive/9.json',
    ]);
  });

  it('deletes every expired row, more than one batch', async () => {
    const rows = Array.from({ length: 450 }, (_, i) => ({
      user_id: 'alice',
      external_id: String(1000 + i),
      provider: 'strava',
      updated_at: NOW - 10 * DAY,
    }));
    const db = stubDb([...rows, { user_id: 'alice', external_id: '1', provider: 'strava', updated_at: NOW }], []);
    const keys = Object.fromEntries(rows.map((r) => [`streams/alice/strava/${r.external_id}.json`, NOW - DAY]));
    const r2 = fakeR2(keys);
    const env = { ...baseEnv, STREAMS: r2.bucket } as ConfiguredEnv;

    const done = await expireStravaData(env, NOW);

    expect(done.activities).toBe(450);
    expect(db.remaining()).toEqual(['strava/1']);
    expect(r2.keys()).toEqual([]);
  });

  it('cleans the other users when the streams of one cannot be listed', async () => {
    const db = stubDb([{ user_id: 'alice', external_id: '1', provider: 'strava', updated_at: NOW - 8 * DAY }], ['alice', 'bob']);
    const r2 = fakeR2({ 'streams/bob/strava/7.json': NOW - 9 * DAY, 'streams/alice/strava/8.json': NOW - 9 * DAY });
    const list = r2.bucket.list.bind(r2.bucket);
    r2.bucket.list = async (options) => {
      if (options.prefix.startsWith('streams/alice/')) throw new Error('R2 list failed');
      return list(options);
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const env = { ...baseEnv, STREAMS: r2.bucket } as ConfiguredEnv;

    const done = await expireStravaData(env, NOW);

    expect(done.failedUsers).toBe(1);
    expect(db.remaining()).toEqual([]);
    expect(r2.keys()).toEqual(['streams/alice/strava/8.json']);
  });

  it('deletes nothing when the rows cannot be read', async () => {
    const db = stubDb([{ user_id: 'alice', external_id: '1', provider: 'strava', updated_at: NOW - 8 * DAY }], ['alice'], {
      failGet: true,
    });
    const r2 = fakeR2({ 'streams/alice/strava/1.json': NOW - DAY });
    const env = { ...baseEnv, STREAMS: r2.bucket } as ConfiguredEnv;

    await expect(expireStravaData(env, NOW)).rejects.toThrow();
    expect(db.count()).toBe(1);
    expect(r2.keys()).toEqual(['streams/alice/strava/1.json']);
  });

  it('keeps the rows when R2 fails, so the next run retries', async () => {
    const db = stubDb([{ user_id: 'alice', external_id: '1', provider: 'strava', updated_at: NOW - 8 * DAY }], ['alice']);
    const r2 = fakeR2({ 'streams/alice/strava/1.json': NOW - DAY });
    r2.bucket.delete = async () => {
      throw new Error('R2 down');
    };
    const env = { ...baseEnv, STREAMS: r2.bucket } as ConfiguredEnv;

    await expect(expireStravaData(env, NOW)).rejects.toThrow('R2 down');
    expect(db.remaining()).toEqual(['strava/1']);
  });

  it('runs from the cron trigger, and not at all without configuration', async () => {
    const db = stubDb([{ user_id: 'alice', external_id: '1', provider: 'strava', updated_at: Date.now() - 8 * DAY }], []);
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await worker.scheduled({}, { ASSETS: baseEnv.ASSETS } as ConfiguredEnv, ctx);
    expect(pending).toHaveLength(0);

    await worker.scheduled({}, { ...baseEnv } as ConfiguredEnv, ctx);
    await Promise.all(pending);
    expect(db.remaining()).toEqual([]);
  });
});
