import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../index';
import { fakeJwt } from './fakeJwt';
import type { ConfiguredEnv } from '../env';
import { encryptToken } from '../crypto';
import { resetGarminTokenCache, wellnessRange } from '../garmin';
import { mapGarminWellness } from '../garminWellness';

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
  GARMIN_ALLOWED_USER_IDS: 'alice',
};

/** Shaped as in Garmin's OpenAPI reference. */
const SOURCES = {
  hrv: { hrvSummaries: [{ calendarDate: '2026-12-09', lastNightAvg: 58, weeklyAvg: 55 }, { calendarDate: '2026-12-10', lastNightAvg: 0 }] },
  sleep: [
    {
      calendarDate: '2026-12-10',
      sleepTimeSeconds: 27000,
      deepSleepSeconds: 5400,
      lightSleepSeconds: 14400,
      remSleepSeconds: 6000,
      awakeSleepSeconds: 1200,
      avgHeartRate: 49,
      sleepScores: { overall: { value: 82 } },
    },
    { calendarDate: '2026-12-09', sleepTimeSeconds: 0 },
  ],
  summaries: {
    data: [
      { calendarDate: '2026-12-09', heartRate: { restingValue: 46 }, movement: { steps: { value: 8123, goal: 7000 } } },
      { calendarDate: '2026-12-10', heartRate: { restingValue: 47 } },
    ],
  },
  weight: { dailyWeightSummaries: [{ summaryDate: '2026-12-10', latestWeight: { weight: 71.43, calendarDate: '2026-12-10' } }] },
  maxmet: [
    { generic: { calendarDate: '2026-12-09', vo2MaxPreciseValue: 51.6, vo2MaxValue: 52 }, cycling: { calendarDate: '2026-12-09', vo2MaxPreciseValue: 55.2 } },
    { generic: { calendarDate: '2026-12-10', vo2MaxValue: 52 }, cycling: { calendarDate: '2026-12-10' } },
  ],
};

describe('mapGarminWellness', () => {
  it('maps each endpoint to the app wellness days', () => {
    expect(mapGarminWellness(SOURCES)).toEqual([
      { id: '2026-12-09', hrv: 58, restingHR: 46, steps: 8123, vo2max: 55.2 },
      {
        id: '2026-12-10',
        sleepSecs: 27000,
        deepSleepSecs: 5400,
        lightSleepSecs: 14400,
        remSleepSecs: 6000,
        awakeSleepSecs: 1200,
        avgSleepingHR: 49,
        sleepScore: 82,
        restingHR: 47,
        weight: 71.43,
        vo2max: 52,
      },
    ]);
  });

  it('reads a weight in grams as grams, and ignores missing or malformed sources', () => {
    const days = mapGarminWellness({
      weight: { dailyWeightSummaries: [{ summaryDate: '2026-12-10', latestWeight: { weight: 71430 } }] },
      hrv: 'oops',
      sleep: { not: 'a list' },
      summaries: { data: [{ calendarDate: 'yesterday', heartRate: { restingValue: 40 } }] },
    });
    expect(days).toEqual([{ id: '2026-12-10', weight: 71.43 }]);
    expect(mapGarminWellness({})).toEqual([]);
  });

  it('extracts local bedtime, wake time and awakening count from sleep entries', () => {
    const days = mapGarminWellness({
      sleep: [
        {
          // Epoch ms (local wall-clock encoded as UTC): 2026-12-09T23:05:00Z -> 23:05, 2026-12-10T06:45:00Z -> 06:45
          calendarDate: '2026-12-10',
          sleepTimeSeconds: 27000,
          sleepStartTimestampLocal: Date.UTC(2026, 11, 9, 23, 5),
          sleepEndTimestampLocal: Date.UTC(2026, 11, 10, 6, 45),
          awakeCount: 2,
        },
        {
          // Epoch seconds + awakeCount: 0
          calendarDate: '2026-12-11',
          sleepTimeSeconds: 28000,
          sleepStartTimestampLocal: Math.floor(Date.UTC(2026, 11, 10, 22, 30) / 1000),
          sleepEndTimestampLocal: Math.floor(Date.UTC(2026, 11, 11, 6, 15) / 1000),
          awakeCount: 0,
        },
        {
          // ISO local datetime strings with space/T and seconds
          calendarDate: '2026-12-12',
          sleepTimeSeconds: 26000,
          sleepStartTimestampLocal: '2026-12-11T23:42:10.0',
          sleepEndTimestampLocal: '2026-12-12 07:08:00',
          awakeCount: 1.6,
        },
        {
          // Bare HH:MM fallback fields
          calendarDate: '2026-12-13',
          sleepTimeSeconds: 25000,
          sleepStartLocal: '22:15',
          sleepEndLocal: '05:55:30',
        },
        {
          // Invalid values are ignored
          calendarDate: '2026-12-14',
          sleepTimeSeconds: 25000,
          sleepStartTimestampLocal: 12345,
          sleepEndTimestampLocal: '2026-12-14T25:99:00',
          awakeCount: -1,
        },
      ],
    });
    expect(days).toEqual([
      { id: '2026-12-10', sleepSecs: 27000, sleepStartLocal: '23:05', sleepEndLocal: '06:45', awakeCount: 2 },
      { id: '2026-12-11', sleepSecs: 28000, sleepStartLocal: '22:30', sleepEndLocal: '06:15', awakeCount: 0 },
      { id: '2026-12-12', sleepSecs: 26000, sleepStartLocal: '23:42', sleepEndLocal: '07:08', awakeCount: 2 },
      { id: '2026-12-13', sleepSecs: 25000, sleepStartLocal: '22:15', sleepEndLocal: '05:55' },
      { id: '2026-12-14', sleepSecs: 25000 },
    ]);
  });
});

describe('wellnessRange', () => {
  it('takes two dates in order, at most 28 days', () => {
    expect(wellnessRange(new URLSearchParams('start=2026-12-01&end=2026-12-28'))).toEqual({ start: '2026-12-01', end: '2026-12-28' });
    for (const q of ['start=2026-12-01&end=2026-12-29', 'start=2026-12-10&end=2026-12-09', 'start=2026-12-01', 'start=1-1-1&end=2026-12-01']) {
      expect(wellnessRange(new URLSearchParams(q))).toBeNull();
    }
  });
});

type Call = { method: string; url: string; auth: string | null };

function stub(opts: { stored?: boolean; failing?: string[]; empty?: boolean; refusedAfter?: number } = {}): Call[] {
  let dataCalls = 0;
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const auth = new Headers(init?.headers).get('Authorization');
    calls.push({ method, url, auth });
    if (url === 'https://db.example/auth/v1/user') {
      return auth === `Bearer ${fakeJwt('jwt-alice')}` ? Response.json({ id: 'alice' }) : new Response(null, { status: 401 });
    }
    if (url.startsWith('https://db.example/rest/v1/provider_connections')) {
      return Response.json(opts.stored === false ? [] : [{ api_key: await encryptToken(KEY, TOKEN_KEY, 'garmin:alice'), status: 'connected' }]);
    }
    if (url.endsWith('/personal-api-key/token')) {
      // With refusedAfter, Garmin refuses the key from the second exchange on.
      if (opts.refusedAfter !== undefined && calls.filter((c) => c.url.endsWith('/token')).length > 1) return new Response(null, { status: 401 });
      return new Response('a.eyJleHAiOjk5OTk5OTk5OTl9.b');
    }
    const path = new URL(url).pathname;
    dataCalls++;
    if (opts.refusedAfter !== undefined && dataCalls > opts.refusedAfter) return new Response(null, { status: 401 });
    if (opts.empty) return new Response(null, { status: 204 });
    if (opts.failing?.some((f) => path.includes(f))) return new Response(null, { status: 500 });
    if (path.startsWith('/hrv-service/')) return Response.json(SOURCES.hrv);
    if (path.startsWith('/sleep-service/')) return Response.json(SOURCES.sleep);
    if (path.startsWith('/usersummary-service/')) return Response.json(SOURCES.summaries);
    if (path.startsWith('/weight-service/')) return Response.json(SOURCES.weight);
    if (path.startsWith('/metrics-service/')) return Response.json(SOURCES.maxmet);
    throw new Error(`unexpected fetch ${method} ${url}`);
  });
  return calls;
}

const get = (query: string, jwt = 'jwt-alice', extraEnv: Partial<ConfiguredEnv> = {}) =>
  worker.fetch(
    new Request(`https://app.example/api/garmin/wellness?${query}`, { headers: { Authorization: `Bearer ${fakeJwt(jwt)}` } }),
    { ...env, ...extraEnv },
    { waitUntil: () => undefined }
  );

afterEach(() => {
  resetGarminTokenCache();
  vi.unstubAllGlobals();
});

describe('GET /api/garmin/wellness', () => {
  it('reads the five endpoints for the range and returns the days', async () => {
    const calls = stub();
    const res = await get('start=2026-12-09&end=2026-12-10');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { days: Array<{ id: string }>; missing: string[] };
    expect(body.days.map((d) => d.id)).toEqual(['2026-12-09', '2026-12-10']);
    expect(body.missing).toEqual([]);
    const garmin = calls.filter((c) => c.url.startsWith('https://personal.connectapi.garmin.com/') && !c.url.endsWith('/token'));
    expect(garmin.map((c) => new URL(c.url).pathname + new URL(c.url).search)).toEqual([
      '/hrv-service/hrv/daily/2026-12-09/2026-12-10',
      '/sleep-service/sleep/dailySleepSummariesByDate?startDate=2026-12-09&endDate=2026-12-10',
      '/usersummary-service/v2/dailysummaries?startDate=2026-12-09&endDate=2026-12-10',
      '/weight-service/weight/range/2026-12-09/2026-12-10?includeAll=false',
      '/metrics-service/metrics/maxmet/daily/2026-12-09/2026-12-10',
    ]);
    expect(garmin.every((c) => c.method === 'GET' && c.auth?.startsWith('Bearer '))).toBe(true);
  });

  it('returns what it could read when one endpoint fails', async () => {
    stub({ failing: ['/sleep-service/'] });
    const body = (await (await get('start=2026-12-09&end=2026-12-10')).json()) as { days: Array<Record<string, unknown>>; missing: string[] };
    expect(body.missing).toEqual(['sleep']);
    expect(body.days.find((d) => d.id === '2026-12-10')).not.toHaveProperty('sleepSecs');
    expect(body.days.find((d) => d.id === '2026-12-10')).toHaveProperty('restingHR', 47);
  });

  it('refuses a bad range, a user not allowed and a missing key', async () => {
    stub();
    expect((await get('start=2026-11-01&end=2026-12-10')).status).toBe(400);
    expect((await get('start=2026-12-09&end=2026-12-10', 'jwt-alice', { GARMIN_ALLOWED_USER_IDS: 'carol' })).status).toBe(403);
    stub({ stored: false });
    expect((await get('start=2026-12-09&end=2026-12-10')).status).toBe(409);
  });

  it('treats 204 as no data, and 502 only when every endpoint fails', async () => {
    stub({ empty: true });
    const empty = await get('start=2026-12-09&end=2026-12-10');
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ days: [], missing: [] });
    stub({ failing: ['/hrv-service/', '/sleep-service/', '/usersummary-service/', '/weight-service/', '/metrics-service/'] });
    expect((await get('start=2026-12-09&end=2026-12-10')).status).toBe(502);
  });

  it('stops with the key error when Garmin refuses the key mid-way', async () => {
    stub({ refusedAfter: 2 });
    const res = await get('start=2026-12-09&end=2026-12-10');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'garmin_key_refused' });
  });
});
