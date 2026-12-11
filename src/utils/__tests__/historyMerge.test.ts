import { describe, expect, it, vi } from 'vitest';
import type { Activity } from '../../types/intervals';

const intervalsList: Activity[] = [];
vi.mock('../../services/intervals/api', async (orig) => ({
  ...(await orig<object>()),
  getActivities: async () => intervalsList,
}));

import { loadActivityHistory } from '../../services/records';
import { streamRefs } from '../../services/localWorkouts';

const ride = (over: Partial<Activity>): Activity => ({
  id: 'x',
  name: 'Ride',
  type: 'Ride',
  start_date_local: '2025-06-01T08:00:00',
  moving_time: 7200,
  distance: 60000,
  ...over,
});

describe('whole history', () => {
  it('keeps the Strava ride and takes the GPS record of its Intervals.icu copy', async () => {
    intervalsList.splice(0, intervalsList.length,
      ride({ id: 'i1', name: 'Torino Ciclismo su strada', source: 'GARMIN_CONNECT' as Activity['source'], icu_training_load: 120 }),
      ride({ id: 'i2', name: 'Allenamento', type: 'Workout', start_date_local: '2025-06-02T08:00:00', source: 'ZEPP' as Activity['source'] })
    );
    const strava = ride({ id: '555', name: 'Col del Lys', source: 'strava' });
    const list = await loadActivityHistory([strava], {
      credentials: { apiKey: 'merge-test-key', athleteId: '0' },
      withAccount: false,
    });
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe('555');
    expect(list[0].name).toBe('Col del Lys');
    expect(list[0].icu_training_load).toBe(120);
    expect(streamRefs(list[0])).toContainEqual({ provider: 'intervals', id: 'i1' });
  });

  it('treats the Strava archive like Strava: what watches sent Intervals.icu alone is left out', async () => {
    intervalsList.splice(0, intervalsList.length,
      ride({ id: 'i3', name: 'Allenamento', type: 'Workout', start_date_local: '2025-06-02T08:00:00', source: 'ZEPP' as Activity['source'] })
    );
    const archived = ride({ id: '556', name: 'Superga', source: 'strava_archive' });
    const list = await loadActivityHistory([archived], {
      credentials: { apiKey: 'merge-test-key-archive', athleteId: '0' },
      withAccount: false,
    });
    expect(list.map((act) => act.id)).toEqual(['556']);
  });
});
