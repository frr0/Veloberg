import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity } from '../../types/intervals';

const mockLoadCached = vi.fn();
const mockLoadStored = vi.fn();
const mockSaveStored = vi.fn();
const mockGetStreams = vi.fn();
const mockStrava = vi.fn();

vi.mock('../../services/streamCache', () => ({
  readCachedStream: (...args: unknown[]) => mockLoadCached(...args),
  writeCachedStream: vi.fn(),
  deleteCachedStream: vi.fn(),
}));

vi.mock('../../services/activityStreams', () => ({
  loadActivityStreams: (...args: unknown[]) => mockLoadStored(...args),
  saveActivityStreams: (...args: unknown[]) => mockSaveStored(...args),
}));
vi.mock('../../services/supabase/strava', () => ({
  loadStravaStreams: (...args: unknown[]) => mockStrava(...args),
}));
// Not called by these tests; mocked so the real data layer is not loaded.
vi.mock('../../services/supabase/bundle', () => ({ loadAllActivities: vi.fn() }));

vi.mock('../../services/intervals/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/intervals/api')>();
  return {
    ...actual,
    getActivityStreams: (...args: unknown[]) => mockGetStreams(...args),
  };
});

import {
  clearStreamsSessionCache,
  stravaStreamsResumeAt,
  streamReadOrder,
  streamsFor,
  type SearchContext,
} from '../../services/savedSections';

const activity = (id: string): Activity => ({
  id,
  name: 'Ride',
  start_date_local: '2026-04-01T08:00:00',
  type: 'Ride',
  moving_time: 3600,
  distance: 30000,
  source: 'intervals',
});

const ctx: SearchContext = {
  credentials: { apiKey: 'test-key', athleteId: '0' },
  withAccount: true,
};

describe('streamsFor', () => {
  beforeEach(() => {
    clearStreamsSessionCache();
    mockLoadCached.mockReset().mockResolvedValue(null);
    mockLoadStored.mockReset().mockResolvedValue(null);
    mockSaveStored.mockReset().mockResolvedValue(undefined);
    mockGetStreams.mockReset();
    mockStrava.mockReset();
  });

  afterEach(() => {
    clearStreamsSessionCache();
  });

  it('treats HTTP 422 from Intervals.icu as permanently empty and skips R2 + Intervals on subsequent calls', async () => {
    mockGetStreams.mockResolvedValue({
      status: 'failed',
      statusCode: 422,
      reason: 'Unprocessable Content',
    });

    const act = activity('20650342735');
    expect(await streamsFor(act, ctx)).toEqual([]);
    expect(mockLoadStored).toHaveBeenCalledTimes(1);
    expect(mockGetStreams).toHaveBeenCalledTimes(1);

    // Second call in the same session should short-circuit before hitting R2 or Intervals.icu.
    expect(await streamsFor(act, ctx)).toEqual([]);
    expect(mockLoadStored).toHaveBeenCalledTimes(1);
    expect(mockGetStreams).toHaveBeenCalledTimes(1);
  });

  it('treats HTTP 404 from Intervals.icu as permanently empty', async () => {
    mockGetStreams.mockResolvedValue({
      status: 'failed',
      statusCode: 404,
      reason: 'Not found',
    });

    const act = activity('20740649764');
    expect(await streamsFor(act, ctx)).toEqual([]);
    expect(await streamsFor(act, ctx)).toEqual([]);
    expect(mockLoadStored).toHaveBeenCalledTimes(1);
    expect(mockGetStreams).toHaveBeenCalledTimes(1);
  });

  it('returns null on transient errors (e.g. 500 or 429) so callers can retry later', async () => {
    mockGetStreams.mockResolvedValue({
      status: 'failed',
      statusCode: 500,
      reason: 'Server error',
    });

    const act = activity('i999999');
    expect(await streamsFor(act, ctx)).toBeNull();
    expect(await streamsFor(act, ctx)).toBeNull();
    expect(mockGetStreams).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent in-flight requests for the same activity', async () => {
    let resolveStreams!: (v: unknown) => void;
    const called = new Promise<void>((resolve) => {
      mockGetStreams.mockImplementation(
        () =>
          new Promise((res) => {
            resolveStreams = res;
            resolve();
          })
      );
    });

    const act = activity('21055355292');
    const p1 = streamsFor(act, ctx);
    const p2 = streamsFor(act, ctx);
    await called;
    resolveStreams({ status: 'failed', statusCode: 422, reason: 'Unprocessable' });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual([]);
    expect(r2).toEqual([]);
    expect(mockLoadStored).toHaveBeenCalledTimes(1);
    expect(mockGetStreams).toHaveBeenCalledTimes(1);
  });

  describe('Strava activities', () => {
    const stravaRide = (id: string): Activity => ({ ...activity(id), source: 'strava' });
    const STREAMS = [
      { type: 'latlng', data: [[45.1, 7.6]] },
      { type: 'time', data: [0] },
    ];

    it('reads them from Strava, keeps them in the account and never asks Intervals.icu', async () => {
      mockStrava.mockResolvedValue({ status: 'ok', streams: STREAMS });
      expect(await streamsFor(stravaRide('1234'), ctx)).toEqual(STREAMS);
      expect(mockGetStreams).not.toHaveBeenCalled();
      expect(mockSaveStored).toHaveBeenCalledWith('strava', '1234', STREAMS);
    });

    it('keeps a stream the Worker could not save yet, retries the upload and never asks Strava twice', async () => {
      vi.useFakeTimers();
      try {
        mockStrava.mockResolvedValue({ status: 'ok', streams: STREAMS });
        mockSaveStored
          .mockRejectedValueOnce(Object.assign(new Error('Too many requests'), { httpStatus: 429 }))
          .mockResolvedValue(undefined);
        expect(await streamsFor(stravaRide('2000'), ctx)).toEqual(STREAMS);
        // Another search (another section) for the same ride: served from memory.
        expect(await streamsFor(stravaRide('2000'), ctx)).toEqual(STREAMS);
        expect(mockStrava).toHaveBeenCalledTimes(1);
        expect(mockSaveStored).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(mockSaveStored).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not keep streams read from Intervals.icu', async () => {
      mockGetStreams.mockResolvedValue({ status: 'ok', streams: STREAMS });
      expect(await streamsFor(activity('i2001'), ctx)).toEqual(STREAMS);
      expect(mockSaveStored).not.toHaveBeenCalled();
    });

    it('asks Strava only once for an activity without streams', async () => {
      mockStrava.mockResolvedValue({ status: 'none' });
      expect(await streamsFor(stravaRide('1235'), ctx)).toEqual([]);
      expect(await streamsFor(stravaRide('1235'), ctx)).toEqual([]);
      expect(mockStrava).toHaveBeenCalledTimes(1);
    });

    it('without an account, does not ask Strava', async () => {
      mockGetStreams.mockResolvedValue({ status: 'failed', statusCode: 404, reason: 'Not found' });
      expect(await streamsFor(stravaRide('1236'), { ...ctx, withAccount: false })).toEqual([]);
      expect(mockStrava).not.toHaveBeenCalled();
    });

    it('over the rate limit, a search waits for the window and then reads', async () => {
      vi.useFakeTimers();
      try {
        mockStrava
          .mockResolvedValueOnce({ status: 'wait', seconds: 30 })
          .mockResolvedValueOnce({ status: 'ok', streams: STREAMS });
        const pending = streamsFor(stravaRide('1237'), ctx, new AbortController().signal);
        await vi.advanceTimersByTimeAsync(0);
        expect(stravaStreamsResumeAt()).not.toBeNull();
        await vi.advanceTimersByTimeAsync(30_000);
        expect(await pending).toEqual(STREAMS);
        expect(mockStrava).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('in a search, an Intervals.icu 429 waits and asks again, never spending Strava on it', async () => {
      vi.useFakeTimers();
      try {
        mockGetStreams
          .mockResolvedValueOnce({ status: 'failed', statusCode: 429, reason: 'Too many requests' })
          .mockResolvedValueOnce({ status: 'ok', streams: STREAMS });
        const merged = {
          ...stravaRide('3000'),
          records: [{ source: 'strava', id: '3000' }, { source: 'intervals', id: 'i3000' }],
        } as Activity;
        const pending = streamsFor(merged, ctx, new AbortController().signal);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(await pending).toEqual(STREAMS);
        expect(mockGetStreams).toHaveBeenCalledTimes(2);
        expect(mockGetStreams.mock.calls[0][1]).toBe('i3000');
        expect(mockStrava).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('the searches together ask Intervals.icu for at most three rides at a time', async () => {
      let open = 0;
      let most = 0;
      mockGetStreams.mockImplementation(async () => {
        open++;
        most = Math.max(most, open);
        await new Promise((r) => setTimeout(r, 5));
        open--;
        return { status: 'ok', streams: STREAMS };
      });
      const signal = new AbortController().signal;
      await Promise.all(Array.from({ length: 12 }, (_, i) => streamsFor(activity(`i40${i}`), ctx, signal)));
      expect(mockGetStreams).toHaveBeenCalledTimes(12);
      expect(most).toBe(3);
    });

    it('a ride just read is served to the next search without asking again', async () => {
      mockGetStreams.mockResolvedValue({ status: 'ok', streams: STREAMS });
      const signal = new AbortController().signal;
      await streamsFor(activity('i5000'), ctx, signal);
      expect(await streamsFor(activity('i5000'), ctx, signal)).toEqual(STREAMS);
      expect(mockGetStreams).toHaveBeenCalledTimes(1);
      expect(mockLoadStored).toHaveBeenCalledTimes(1);
    });

    it('stops waiting when the search is left', async () => {
      mockStrava.mockResolvedValue({ status: 'wait', seconds: 900 });
      const controller = new AbortController();
      const pending = streamsFor(stravaRide('1238'), ctx, controller.signal);
      await new Promise((r) => setTimeout(r, 0));
      controller.abort();
      expect(await pending).toBeNull();
      expect(mockStrava).toHaveBeenCalledTimes(1);
    });
  });
});

describe('streamReadOrder', () => {
  const act = (id: string, source: Activity['source'], speed = 0): Activity => ({
    id,
    name: id,
    type: 'Ride',
    start_date_local: '2026-01-01T08:00:00',
    source,
    distance: speed * 3600,
    moving_time: 3600,
  });

  it('reads the rides that do not need Strava first, keeping their order', () => {
    const list = [act('s1', 'strava'), act('i1', 'intervals'), act('s2', 'strava'), act('i2', 'intervals')];
    expect(streamReadOrder(list, ctx).map((a) => a.id)).toEqual(['i1', 'i2', 's1', 's2']);
  });

  it('a Strava ride merged with its Intervals.icu copy does not wait for Strava', () => {
    const merged = { ...act('s1', 'strava'), records: [{ source: 'strava', id: 's1' }, { source: 'intervals', id: 'i9' }] };
    expect(streamReadOrder([act('s2', 'strava'), merged], ctx).map((a) => a.id)).toEqual(['s1', 's2']);
  });

  it('ranks inside each group, higher first', () => {
    const list = [act('i1', 'intervals', 20), act('s1', 'strava', 40), act('i2', 'intervals', 30)];
    expect(streamReadOrder(list, ctx, (a) => (a.distance ?? 0) / (a.moving_time ?? 1)).map((a) => a.id)).toEqual([
      'i2',
      'i1',
      's1',
    ]);
  });
});

