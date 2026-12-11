import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn();
vi.mock('../../services/workerApi', () => ({
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  callBackend: vi.fn(),
}));

class DuplicateActivityError extends Error {}
const importFitFileToDatabase = vi.fn();
const garminImportedExternalIds = vi.fn();
const markGarminSynced = vi.fn();
vi.mock('../../services/supabase/fitImport', () => ({
  DuplicateActivityError,
  importFitFileToDatabase: (...args: unknown[]) => importFitFileToDatabase(...args),
  garminImportedExternalIds: (...args: unknown[]) => garminImportedExternalIds(...args),
  markGarminSynced: (...args: unknown[]) => markGarminSynced(...args),
}));

import {
  GARMIN_FIRST_SYNC_DAYS,
  garminConnectReady,
  garminActivitiesToImport,
  garminFitName,
  garminSyncStartDate,
  syncGarminActivities,
} from '../../services/garmin';

const NOW = new Date('2026-12-10T12:00:00Z');

describe('garminSyncStartDate', () => {
  it('reads the last 30 days on the first sync', () => {
    expect(GARMIN_FIRST_SYNC_DAYS).toBe(30);
    expect(garminSyncStartDate(null, NOW)).toBe('2026-11-10');
    expect(garminSyncStartDate(undefined, NOW)).toBe('2026-11-10');
    expect(garminSyncStartDate('not a date', NOW)).toBe('2026-11-10');
  });

  it('starts the day before the last sync, to catch rides saved late', () => {
    expect(garminSyncStartDate('2026-12-08T06:30:00Z', NOW)).toBe('2026-12-07');
  });

  it('ignores a last sync in the future', () => {
    expect(garminSyncStartDate('2027-01-01T00:00:00Z', NOW)).toBe('2026-11-10');
  });
});

describe('garminActivitiesToImport', () => {
  it('skips rides already imported from Garmin, invalid ids and repeats; oldest first', () => {
    const imported = [`fit_garmin-200_fit_${Date.parse('2026-12-01')}`, 'fit_my-ride_fit_123', 'strava_300'];
    const list = [
      { activityId: 400, activityName: 'Evening ride' },
      { activityId: 300, activityName: 'Gravel' },
      { activityId: 200, activityName: 'Already here' },
      { activityId: '../etc', activityName: 'Bad id' },
      { activityName: 'No id' },
      { activityId: 300, activityName: 'Gravel again' },
    ];
    expect(garminActivitiesToImport(list, imported)).toEqual([
      { id: '300', name: 'Gravel' },
      { id: '400', name: 'Evening ride' },
    ]);
  });

  it('matches the external id a Garmin .FIT import gets', () => {
    // fitParser: `fit_${file name with [^a-zA-Z0-9_-] replaced by _}_${start ms}`
    const externalId = `fit_${garminFitName('123').replace(/[^a-zA-Z0-9_-]/g, '_')}_1789657668000`;
    expect(garminActivitiesToImport([{ activityId: 123 }], [externalId])).toEqual([]);
  });
});

describe('syncGarminActivities', () => {
  beforeEach(() => {
    apiFetch.mockReset();
    importFitFileToDatabase.mockReset();
    garminImportedExternalIds.mockReset().mockResolvedValue([]);
    markGarminSynced.mockReset().mockResolvedValue(undefined);
  });

  function answer(body: unknown) {
    return { json: async () => body, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
  }

  it('imports new rides, counts duplicates from other sources, and records the sync', async () => {
    apiFetch.mockImplementation(async (path: string) =>
      path.startsWith('garmin/activities?') ? answer([{ activityId: 2, activityName: 'B' }, { activityId: 1 }]) : answer(null)
    );
    importFitFileToDatabase
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new DuplicateActivityError('already there'));

    const result = await syncGarminActivities('user-1', '2026-12-08T06:30:00Z', NOW);

    expect(result).toEqual({ imported: 1, duplicates: 1 });
    expect(apiFetch).toHaveBeenNthCalledWith(
      1,
      'garmin/activities?start=0&limit=100&activityType=cycling&startDate=2026-12-07',
      'GET'
    );
    expect(garminImportedExternalIds).toHaveBeenCalledWith('user-1', '2026-12-07');
    expect(apiFetch).toHaveBeenCalledWith('garmin/activities/1/fit', 'GET');
    expect(apiFetch).toHaveBeenCalledWith('garmin/activities/2/fit', 'GET');
    const [, firstFile, firstName] = importFitFileToDatabase.mock.calls[0];
    expect((firstFile as File).name).toBe('garmin-1.fit');
    expect(firstName).toBeUndefined();
    expect(importFitFileToDatabase.mock.calls[1][2]).toBe('B');
    expect(markGarminSynced).toHaveBeenCalledWith('user-1', NOW);
  });

  it('reads further pages while they are full, up to five', async () => {
    const page = (start: number) =>
      Array.from({ length: 100 }, (_, i) => ({ activityId: 100000 + start + i }));
    apiFetch.mockImplementation(async (path: string) => {
      const start = /start=(\d+)/.exec(path);
      if (path.startsWith('garmin/activities?') && start) return answer(page(Number(start[1])));
      return answer(null);
    });
    importFitFileToDatabase.mockResolvedValue({});

    const result = await syncGarminActivities('user-1', null, NOW);

    expect(apiFetch.mock.calls.filter(([p]) => String(p).startsWith('garmin/activities?')).map(([p]) => p)).toEqual(
      [0, 100, 200, 300, 400].map(
        (s) => `garmin/activities?start=${s}&limit=100&activityType=cycling&startDate=2026-11-10`
      )
    );
    expect(result.imported).toBe(500);
    // More rides may be waiting: the next sync starts from the same day.
    expect(markGarminSynced).not.toHaveBeenCalled();
  });

  it('fails on an answer that is not a list, without moving the sync date', async () => {
    apiFetch.mockResolvedValue(answer({ error: 'odd' }));
    await expect(syncGarminActivities('user-1', null, NOW)).rejects.toThrow('unexpected activity list');
    expect(markGarminSynced).not.toHaveBeenCalled();
  });

  it('stops on any other failure without moving the sync date', async () => {
    apiFetch.mockImplementation(async (path: string) =>
      path.startsWith('garmin/activities?') ? answer([{ activityId: 1 }]) : answer(null)
    );
    importFitFileToDatabase.mockRejectedValueOnce(new Error('database down'));

    await expect(syncGarminActivities('user-1', null, NOW)).rejects.toThrow('database down');
    expect(markGarminSynced).not.toHaveBeenCalled();
  });
});

describe('garminConnectReady', () => {
  beforeEach(() => apiFetch.mockReset());
  const status = (body: unknown) => apiFetch.mockResolvedValue({ json: async () => body });

  it('is false for a connection made by a .FIT import, with no key on the Worker', async () => {
    status({ allowed: false, keyStored: false });
    expect(await garminConnectReady([{ provider: 'garmin', status: 'connected' }])).toBe(false);
    status({ allowed: true, keyStored: false });
    expect(await garminConnectReady([{ provider: 'garmin', status: 'connected' }])).toBe(false);
  });

  it('is true only with a stored key', async () => {
    status({ allowed: true, keyStored: true });
    expect(await garminConnectReady([{ provider: 'garmin', status: 'connected' }])).toBe(true);
    expect(apiFetch).toHaveBeenCalledWith('garmin/status', 'GET');
  });

  it('does not ask the Worker without a connected garmin row', async () => {
    expect(await garminConnectReady([{ provider: 'garmin', status: 'error' }, { provider: 'strava', status: 'connected' }])).toBe(false);
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
