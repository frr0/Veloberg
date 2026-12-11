import { afterEach, describe, expect, it, vi } from 'vitest';

/** Fake query builder: records what was selected and written, answers with `rows`. */
const db = vi.hoisted(() => ({
  rows: {} as Record<string, any>,
  selects: [] as Array<[string, string]>,
  writes: [] as Array<[string, any]>,
  /** Deletes and their filters, with the Worker calls, in order. */
  log: [] as string[],
  /** A select containing one of these strings answers with an error (a missing column or function). */
  failingSelects: [] as string[],
}));

vi.mock('../../services/supabase/client', () => {
  const from = (table: string) => {
    let deleting = false;
    let selected = '';
    const builder: any = new Proxy(
      {},
      {
        get: (_target, name: string) => {
          if (name === 'then') {
            const failing = db.failingSelects.some((part) => selected.includes(part));
            return (resolve: (v: unknown) => void) =>
              resolve(
                failing
                  ? { data: null, error: { message: 'missing' }, count: null }
                  : { data: db.rows[table] ?? null, error: null, count: 2 }
              );
          }
          return (...args: any[]) => {
            if (name === 'select') {
              selected = String(args[0]);
              db.selects.push([table, args[0]]);
            }
            if (name === 'upsert') db.writes.push([table, args[0]]);
            if (name === 'update') {
              deleting = true;
              db.writes.push([table, args[0]]);
              db.log.push(`update ${table}`);
            }
            if (name === 'delete') {
              deleting = true;
              db.log.push(`delete ${table}`);
            }
            if (name === 'eq' && deleting) db.log.push(`${table}.${args[0]}=${args[1]}`);
            return builder;
          };
        },
      }
    );
    return builder;
  };
  return { supabase: { from }, isSupabaseConfigured: true };
});
vi.mock('../../services/auth', () => ({ getAccessToken: async () => 'jwt' }));

import { loadUserBundle } from '../../services/supabase/bundle';
import { disconnectProviderConnection } from '../../services/supabase/connections';
import { connectAndSyncIntervals } from '../../services/supabase/intervalsSync';
import { saveVelobergActivityToDatabase } from '../../services/supabase/velobergActivities';
import { connectGarmin, getGarminStatus, removeGarminKey } from '../../services/garmin';
import { saveActivityStreams } from '../../services/activityStreams';
import { dedupeActivities, streamRefs } from '../../services/localWorkouts';
import { decodePolyline, encodePolyline } from '../polyline';
import { estimateCriticalPower } from '../criticalPower';

afterEach(() => {
  db.rows = {};
  db.selects = [];
  db.writes = [];
  db.log = [];
  db.failingSelects = [];
  vi.unstubAllGlobals();
});

describe('loadUserBundle', () => {
  it('never selects every column or the whole activity raw_data', async () => {
    await loadUserBundle('u1');
    for (const [table, columns] of db.selects) {
      if (table !== 'profiles') expect(columns, table).not.toBe('*');
    }
    const activities = db.selects.find(([table]) => table === 'activities')![1].split(',');
    expect(activities).not.toContain('raw_data');
    expect(activities.join()).not.toContain('velopulse_streams');
    expect(activities).toContain('icu_zone_times:raw_data->icu_zone_times');
  });

  it('keeps zone times, CTL/ATL and the power curve', async () => {
    const samples = [
      { secs: 180, watts: 330, wkg: null },
      { secs: 600, watts: 285, wkg: null },
      { secs: 1200, watts: 270, wkg: null },
    ];
    db.rows = {
      activities: [
        {
          external_id: 'i1',
          provider: 'intervals',
          name: 'Ride',
          type: 'Ride',
          start_date_local: '2026-11-01T08:00:00',
          training_load: '80',
          icu_zone_times: [1, 2, 3],
          icu_latlng: null,
          velopulse_streams: [{ type: 'watts' }],
        },
      ],
      wellness: [{ date: '2026-11-01', ctl: '55.5', atl: '61', raw_data: { sportInfo: [{ type: 'Ride' }] } }],
      power_curves: { recent: { id: '42d', label: 'Recent 42D', samples }, season: null, weight_kg: '70' },
    };
    const bundle = await loadUserBundle('u1');
    expect(bundle.activityRows).toBe(1);
    expect(bundle.activities[0]).toMatchObject({ id: 'i1', icu_training_load: 80, icu_zone_times: [1, 2, 3] });
    expect(bundle.activities[0]).not.toHaveProperty('velopulse_streams');
    expect(bundle.activities[0]).not.toHaveProperty('icu_latlng');
    expect(bundle.wellness[0]).toMatchObject({ ctl: 55.5, atl: 61, sportInfo: [{ type: 'Ride' }] });
    expect(estimateCriticalPower(bundle.powerCurve.recent!.samples, 'x').status).toBe('ok');
    expect(bundle.powerCurve.weightKg).toBe(70);
  });
});

describe('Intervals.icu key', () => {
  // Built, not written out: a literal would look like a leaked secret to the secret scanner.
  const KEY = ['test', 'only', 'fake', 'intervals', 'key'].join('-');

  it('goes to the Worker once and is never written or read by the browser', async () => {
    const requests: Array<{ url: string; body?: string; auth: string | null }> = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, body: typeof init?.body === 'string' ? init.body : undefined, auth: new Headers(init?.headers).get('Authorization') });
      if (url.endsWith('/api/intervals/connect')) return Response.json({ athleteId: 'i42' });
      if (/\/(wellness|activities|events)\b/.test(url)) return Response.json([]);
      return Response.json({ id: 'i42' });
    });
    try {
      await connectAndSyncIntervals('u1', KEY, '0');
    } finally {
      vi.unstubAllGlobals();
    }

    const connect = requests.filter((r) => r.url.endsWith('/api/intervals/connect'));
    expect(connect).toHaveLength(1);
    expect(JSON.parse(connect[0].body!)).toEqual({ apiKey: KEY, athleteId: '0' });
    // Every other call goes through the Worker proxy, with the session, never with the key.
    const others = requests.filter((r) => !r.url.endsWith('/api/intervals/connect'));
    expect(others.length).toBeGreaterThan(0);
    for (const r of others) {
      expect(r.url).toContain('/api/intervals/proxy/');
      expect(r.auth).toBe('Bearer jwt');
      expect(JSON.stringify(r)).not.toContain(KEY);
    }
    // Nothing written to the database carries the key, and it is never selected.
    expect(JSON.stringify(db.writes)).not.toContain(KEY);
    for (const [table, cols] of db.selects) if (table === 'provider_connections') expect(cols).not.toContain('api_key');
  });
});

describe('Garmin Personal API key', () => {
  // Built, not written out: a literal would look like a leaked secret to the secret scanner.
  const KEY = ['test', 'only', 'fake', 'garmin', 'key'].join('-');

  const capture = (answer: (url: string) => Response) => {
    const requests: Array<{ url: string; method: string; body?: string; auth: string | null }> = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({
        url,
        method: init?.method || 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
        auth: new Headers(init?.headers).get('Authorization'),
      });
      return answer(url);
    });
    return requests;
  };

  afterEach(() => vi.unstubAllGlobals());

  it('goes to the Worker once, trimmed, with the session, and is never written to the database', async () => {
    const requests = capture(() => Response.json({ connected: true }));
    await connectGarmin(`  ${KEY}\n`);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'POST', auth: 'Bearer jwt' });
    expect(requests[0].url.endsWith('/api/garmin/connect')).toBe(true);
    expect(JSON.parse(requests[0].body!)).toEqual({ apiKey: KEY });
    expect(JSON.stringify(db.writes)).not.toContain(KEY);
  });

  it('throws the Worker message when Garmin refuses the key', async () => {
    capture(() => Response.json({ error: 'Garmin refused this Personal API key.' }, { status: 400 }));
    await expect(connectGarmin(KEY)).rejects.toThrow('Garmin refused this Personal API key.');
  });

  it('asks the Worker to forget the key, and deletes nothing itself', async () => {
    const requests = capture(() => Response.json({ keyStored: false }));
    const deletesBefore = db.log.length;
    await removeGarminKey();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'POST', auth: 'Bearer jwt' });
    expect(requests[0].url.endsWith('/api/garmin/key/delete')).toBe(true);
    expect(db.log.length).toBe(deletesBefore);
  });

  it('reads the status, and treats any failure as not allowed', async () => {
    const requests = capture(() => Response.json({ allowed: true, keyStored: true }));
    expect(await getGarminStatus()).toEqual({ allowed: true, keyStored: true });
    expect(requests[0]).toMatchObject({ method: 'GET', auth: 'Bearer jwt' });
    expect(requests[0].url.endsWith('/api/garmin/status')).toBe(true);

    capture(() => Response.json({ allowed: 'yes' }));
    expect(await getGarminStatus()).toEqual({ allowed: false, keyStored: false });
    capture(() => new Response('oops', { status: 500 }));
    expect(await getGarminStatus()).toEqual({ allowed: false, keyStored: false });
  });
});

describe('wellness at startup', () => {
  it('reads the compact raw_data, not the whole column', async () => {
    await loadUserBundle('u1');
    const wellness = db.selects.filter(([table]) => table === 'wellness').map(([, cols]) => cols);
    expect(wellness).toHaveLength(1);
    expect(wellness[0]).toContain('raw_data:wellness_raw_lite');
  });

  it('falls back to the whole raw_data before migration 0009 is applied', async () => {
    db.failingSelects = ['wellness_raw_lite'];
    db.rows.wellness = [{ date: '2026-11-29', ctl: 50, raw_data: { steps: 9000 } }];
    const bundle = await loadUserBundle('u1');
    const selects = db.selects.filter(([table]) => table === 'wellness').map(([, cols]) => cols);
    expect(selects[1].split(',')).toContain('raw_data');
    expect(bundle.wellness[0]).toMatchObject({ id: '2026-11-29', ctl: 50, steps: 9000 });
  });

  it('keeps the keys without a column of their own', async () => {
    db.rows.wellness = [
      { date: '2026-11-29', ctl: 50, hrv: null, raw_data: { sportInfo: [{ type: 'Ride', eftp: 260 }], steps: 9000 } },
    ];
    const [day] = (await loadUserBundle('u1')).wellness;
    expect(day.sportInfo?.[0].eftp).toBe(260);
    expect(day.steps).toBe(9000);
    expect(day.hrv).toBeUndefined();
  });
});

describe('athlete of the account', () => {
  it('uses Strava values only where the profile has none', async () => {
    db.rows = {
      profiles: { id: 'u1', full_name: 'Rider', ftp: 280, weight_kg: null, max_hr: 186, resting_hr: null },
      provider_connections: [
        { provider: 'strava', athlete_profile: { ftp: 300, weight_kg: 71.2, city: 'Verona' } },
      ],
    };
    const bundle = await loadUserBundle('u1');
    expect(bundle.athlete).toMatchObject({ name: 'Rider', ftp: 280, weight: 71.2, maxHR: 186, city: 'Verona' });
    expect(bundle.athlete?.restingHR).toBeUndefined();
  });
});

describe('saving a recorded session', () => {
  it('writes the row without series and uploads them to the Worker', async () => {
    const requests: Array<[string, string]> = [];
    const bodies: Blob[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push([init.method!, String(url)]);
      bodies.push(init.body as Blob);
      return Response.json({ saved: true });
    });
    const streams = [{ type: 'watts', data: [1, 2] }];
    await saveVelobergActivityToDatabase(
      'u1',
      {
        id: 'vp-local-1',
        name: 'Ride',
        type: 'VirtualRide',
        start_date_local: '2026-11-01T08:00:00',
        icu_latlng: [
          [46.1, 11.1],
          [46.2, 11.2],
        ],
        velopulse_streams: streams,
      },
      streams
    );
    const row = db.writes.find(([table]) => table === 'activities')![1];
    expect(row.raw_data).not.toHaveProperty('velopulse_streams');
    expect(row.raw_data).not.toHaveProperty('icu_latlng');
    expect(decodePolyline(row.summary_polyline)).toEqual([
      [46.1, 11.1],
      [46.2, 11.2],
    ]);
    expect(requests).toEqual([['PUT', '/api/streams/manual/vp-local-1']]);
    const unzipped = bodies[0].stream().pipeThrough(new DecompressionStream('gzip'));
    expect(await new Response(unzipped).json()).toEqual(streams);
  });
});

describe('streams of merged rides', () => {
  it('remembers every record, so streams stored under the other id are found', () => {
    const at = '2026-11-01T08:00:00';
    const [merged] = dedupeActivities([
      { id: 'vp-local-1', source: 'manual', name: 'A', type: 'Ride', start_date_local: at },
      { id: '777', source: 'strava', name: 'B', type: 'Ride', start_date_local: at },
    ]);
    expect(streamRefs(merged)).toEqual([
      { provider: 'strava', id: '777' },
      { provider: 'manual', id: 'vp-local-1' },
    ]);
  });
});

describe('encodePolyline', () => {
  it('matches the reference encoding', () => {
    const points: [number, number][] = [
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ];
    expect(encodePolyline(points)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decodePolyline(encodePolyline(points))).toEqual(points);
  });
});

describe('stream upload and disconnection', () => {
  const streams = [{ type: 'watts', data: [100, 200, 300] }];

  it('sends the streams already gzipped', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    await saveActivityStreams('manual', 'vp-local-1', streams);
    const init = fetchMock.mock.calls[0][1];
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/gzip');
    const unzipped = (init.body as Blob).stream().pipeThrough(new DecompressionStream('gzip'));
    expect(await new Response(unzipped).json()).toEqual(streams);
  });

  it('sends plain JSON where CompressionStream is missing', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('CompressionStream', undefined);
    await saveActivityStreams('manual', 'vp-local-1', streams);
    expect(JSON.parse(await (fetchMock.mock.calls[0][1].body as Blob).text())).toEqual(streams);
  });

  it('deletes what was imported from that source only, connection last', async () => {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      db.log.push(`${init.method} ${url}`);
      return new Response('{}');
    });
    expect(await disconnectProviderConnection('u1', 'intervals')).toBe(2);
    expect(db.log).toEqual([
      'DELETE /api/streams?provider=intervals',
      'delete activities',
      'activities.user_id=u1',
      'activities.provider=intervals',
      'delete wellness',
      'wellness.user_id=u1',
      'wellness.provider=intervals',
      'delete calendar_events',
      'calendar_events.user_id=u1',
      'calendar_events.provider=intervals',
      'delete power_curves',
      'power_curves.user_id=u1',
      'power_curves.provider=intervals',
      'update wellness',
      'wellness.user_id=u1',
      'wellness.provider=manual',
      // New with Intervals.icu OAuth (#325): access withdrawn on Intervals.icu before the connection goes.
      'POST /api/intervals/revoke',
      'delete provider_connections',
      'provider_connections.user_id=u1',
      'provider_connections.provider=intervals',
    ]);
    // Health data goes, the fitness values computed for the app's rides stay.
    const scrubbed = db.writes.find(([table]) => table === 'wellness')![1];
    expect(scrubbed).toMatchObject({ hrv: null, resting_hr: null, weight_kg: null, raw_data: {} });
    expect(Object.keys(scrubbed)).not.toEqual(expect.arrayContaining(['ctl']));
  });

  it('still disconnects when Intervals.icu cannot be reached for the revocation', async () => {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      db.log.push(`${init.method} ${url}`);
      return url.includes('intervals/revoke') ? new Response('{}', { status: 502 }) : new Response('{}');
    });
    expect(await disconnectProviderConnection('u1', 'intervals')).toBe(2);
    expect(db.log.at(-3)).toBe('delete provider_connections');
  });

  it('deletes no rows when the streams cannot be deleted', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
    await expect(disconnectProviderConnection('u1', 'intervals')).rejects.toThrow();
    expect(db.log).toEqual([]);
  });
});
