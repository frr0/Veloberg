import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn();
let garminStatus = { allowed: true, keyStored: true };
vi.mock('../../services/workerApi', () => ({
  apiFetch: (...args: unknown[]) =>
    args[0] === 'garmin/status' ? Promise.resolve(Response.json(garminStatus)) : apiFetch(...args),
  callBackend: vi.fn(),
}));

/** A tiny stand-in for the Supabase query builder, recording every call. */
const calls: Array<{ op: string; args: unknown[] }> = [];
let storedRows: unknown[] = [];
let writeError: { message: string } | null = null;
function builder() {
  const b: Record<string, unknown> = {};
  for (const op of ['select', 'eq', 'gte', 'lte', 'upsert', 'update']) {
    b[op] = (...args: unknown[]) => {
      calls.push({ op, args });
      return b;
    };
  }
  b.then = (resolve: (v: unknown) => void) =>
    resolve({ data: storedRows, error: calls.some((c) => c.op === 'upsert' || c.op === 'update') ? writeError : null });
  return b;
}
vi.mock('../../services/supabase/shared', () => ({
  requireSupabase: () => ({ from: (table: string) => (calls.push({ op: 'from', args: [table] }), builder()) }),
}));

import {
  GARMIN_WELLNESS_DAYS,
  garminWellnessRange,
  planGarminWellness,
  syncGarminWellness,
} from '../../services/garminWellness';

describe('planGarminWellness', () => {
  it('adds a Garmin row for a day with none', () => {
    const plan = planGarminWellness([], [{ id: '2026-12-10', hrv: 58, restingHR: 46, deepSleepSecs: 5400 }]);
    expect(plan).toEqual({
      inserts: [{ date: '2026-12-10', provider: 'garmin', hrv: 58, resting_hr: 46, raw_data: { deepSleepSecs: 5400 } }],
      updates: [],
    });
  });

  it('never replaces a value Intervals.icu gave, in its column or in raw_data', () => {
    const stored = [
      { date: '2026-12-10', hrv: 61, resting_hr: null, sleep_secs: null, raw_data: { sleepSecs: 25000, steps: 9000 } },
    ];
    const plan = planGarminWellness(stored, [
      { id: '2026-12-10', hrv: 58, restingHR: 46, sleepSecs: 27000, steps: 8000, remSleepSecs: 6000 },
    ]);
    expect(plan.inserts).toEqual([]);
    expect(plan.updates).toEqual([
      {
        date: '2026-12-10',
        patch: { resting_hr: 46, raw_data: { sleepSecs: 25000, steps: 9000, remSleepSecs: 6000 } },
      },
    ]);
  });

  it('rounds the values of integer columns', () => {
    const plan = planGarminWellness([], [{ id: '2026-12-10', restingHR: 46.6, sleepSecs: 27000.4, sleepScore: 81.5, hrv: 58.5 }]);
    expect(plan.inserts[0]).toMatchObject({ resting_hr: 47, sleep_secs: 27000, sleep_score: 82, hrv: 58.5 });
  });

  it('writes nothing for a day already complete', () => {
    const stored = [{ date: '2026-12-10', hrv: 61, weight_kg: 71.2, raw_data: {} }];
    expect(planGarminWellness(stored, [{ id: '2026-12-10', hrv: 58, weight: 71.4 }])).toEqual({ inserts: [], updates: [] });
  });

  it('persists sleepStartLocal, sleepEndLocal and awakeCount in raw_data without overwriting existing values', () => {
    const inserted = planGarminWellness([], [
      { id: '2026-12-10', sleepStartLocal: '23:10', sleepEndLocal: '06:50', awakeCount: 0 },
    ]);
    expect(inserted).toEqual({
      inserts: [
        {
          date: '2026-12-10',
          provider: 'garmin',
          raw_data: { sleepStartLocal: '23:10', sleepEndLocal: '06:50', awakeCount: 0 },
        },
      ],
      updates: [],
    });

    const updated = planGarminWellness(
      [{ date: '2026-12-11', raw_data: { sleepStartLocal: '22:45', awakeCount: 0 } }],
      [{ id: '2026-12-11', sleepStartLocal: '23:30', sleepEndLocal: '07:05', awakeCount: 3 }]
    );
    expect(updated).toEqual({
      inserts: [],
      updates: [
        {
          date: '2026-12-11',
          patch: { raw_data: { sleepStartLocal: '22:45', awakeCount: 0, sleepEndLocal: '07:05' } },
        },
      ],
    });
  });
});

describe('garminWellnessRange', () => {
  it('covers the last 28 local days, today included', () => {
    expect(GARMIN_WELLNESS_DAYS).toBe(28);
    expect(garminWellnessRange(new Date(2026, 11, 10, 23, 30))).toEqual({ start: '2026-11-13', end: '2026-12-10' });
  });
});

describe('syncGarminWellness', () => {
  beforeEach(() => {
    calls.length = 0;
    storedRows = [];
    writeError = null;
    garminStatus = { allowed: true, keyStored: true };
    apiFetch.mockReset();
  });

  it('asks nothing of Garmin without a stored key (a .FIT import connection)', async () => {
    garminStatus = { allowed: true, keyStored: false };
    expect(await syncGarminWellness('user-1')).toBe(0);
    expect(apiFetch).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('reads Garmin through the Worker, then inserts new days and fills the others', async () => {
    storedRows = [{ date: '2026-12-09', hrv: 60, resting_hr: null, raw_data: {} }];
    apiFetch.mockResolvedValue(
      Response.json({
        days: [
          { id: '2026-12-09', hrv: 55, restingHR: 47 },
          { id: '2026-12-10', hrv: 58 },
        ],
        missing: [],
      })
    );
    const changed = await syncGarminWellness('user-1', new Date(2026, 11, 10, 9));
    expect(changed).toBe(2);
    expect(apiFetch).toHaveBeenCalledWith('garmin/wellness?start=2026-11-13&end=2026-12-10', 'GET');
    const upsert = calls.find((c) => c.op === 'upsert');
    expect(upsert?.args).toEqual([
      [{ date: '2026-12-10', provider: 'garmin', hrv: 58, raw_data: {}, user_id: 'user-1' }],
      { onConflict: 'user_id,date', ignoreDuplicates: true },
    ]);
    const update = calls.find((c) => c.op === 'update');
    expect(update?.args).toEqual([{ resting_hr: 47 }]);
    expect(calls.filter((c) => c.op === 'eq').map((c) => c.args)).toContainEqual(['date', '2026-12-09']);
  });

  it('writes nothing when Garmin has no days, and throws on an unexpected answer', async () => {
    apiFetch.mockResolvedValue(Response.json({ days: [], missing: [] }));
    expect(await syncGarminWellness('user-1')).toBe(0);
    expect(calls).toEqual([]);
    apiFetch.mockResolvedValue(Response.json([{ id: 'x' }]));
    await expect(syncGarminWellness('user-1')).rejects.toThrow('unexpected wellness data');
  });

  it('throws when a write fails', async () => {
    apiFetch.mockResolvedValue(Response.json({ days: [{ id: '2026-12-10', hrv: 58 }], missing: [] }));
    writeError = { message: 'new row violates row-level security policy' };
    await expect(syncGarminWellness('user-1', new Date(2026, 11, 10, 9))).rejects.toThrow('row-level security');
  });
});
