import { describe, expect, it, vi } from 'vitest';

vi.mock('../../services/supabase/client', () => ({ supabase: null, isSupabaseConfigured: false }));

import { stravaStreamsFromBody } from '../../services/supabase/strava';
import { streamRefs } from '../../services/localWorkouts';
import { readActivitySeries } from '../activityAnalysis';
import type { Activity } from '../../types/intervals';

describe('stravaStreamsFromBody', () => {
  it('reads the object keyed by type that Strava sends', () => {
    const body = {
      latlng: { data: [[45.1, 7.6], [45.2, 7.7]], series_type: 'distance', original_size: 2, resolution: 'high' },
      time: { data: [0, 5], series_type: 'distance' },
      altitude: { data: [600, 601] },
    };
    const streams = stravaStreamsFromBody(body);
    expect(streams.map((s) => s.type).sort()).toEqual(['altitude', 'latlng', 'time']);
    const series = readActivitySeries(streams);
    expect(series?.latlng).toEqual([[45.1, 7.6], [45.2, 7.7]]);
    expect(series?.timeSecs).toEqual([0, 5]);
  });

  it('still reads a list of { type, data }', () => {
    expect(stravaStreamsFromBody([{ type: 'time', data: [0, 1] }, { nope: 1 }])).toEqual([{ type: 'time', data: [0, 1] }]);
  });

  it('gives nothing for an error answer', () => {
    expect(stravaStreamsFromBody({ message: 'Record Not Found', errors: [] })).toEqual([]);
    expect(stravaStreamsFromBody(null)).toEqual([]);
  });
});

describe('streamRefs', () => {
  const ride = (source: string, id: string) => ({ id, name: 'R', type: 'Ride', start_date_local: '2026-01-01T08:00:00', source }) as unknown as Activity;

  it('reads the source Intervals.icu gives its activities', () => {
    expect(streamRefs(ride('STRAVA', '11247789832'))).toEqual([{ provider: 'strava', id: '11247789832' }]);
    expect(streamRefs(ride('GARMIN_CONNECT', 'i47092978'))).toEqual([{ provider: 'intervals', id: 'i47092978' }]);
    expect(streamRefs(ride('strava', '1'))).toEqual([{ provider: 'strava', id: '1' }]);
    expect(streamRefs(ride('velopulse', 'local-1'))).toEqual([{ provider: 'manual', id: 'local-1' }]);
  });
});
