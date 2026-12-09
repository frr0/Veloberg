import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addPlanned,
  estimateLoad,
  loadDevicePlanned,
  PlannedDraft,
  removePlanned,
} from '../../services/plannedWorkouts';
import type { LibraryWorkout } from '../../services/workout/library';
import { setLocalDataOwner } from '../../services/localWorkouts';

const DEVICE_KEY = 'velopulse_planned_workouts';

function workout(steps: LibraryWorkout['steps'], id = 'test-workout'): LibraryWorkout {
  return {
    id,
    name: `Workout ${id}`,
    category: 'Endurance',
    description: { en: 'Test workout', it: 'Allenamento di test' },
    steps,
  };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  });
  return store;
}

beforeEach(() => {
  setLocalDataOwner(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('estimateLoad', () => {
  it('gives 100 for one hour steady at 1.0 FTP', () => {
    expect(estimateLoad(workout([['s', 3600, 1]]))).toBe(100);
  });

  it('gives 0 for an empty workout', () => {
    expect(estimateLoad(workout([]))).toBe(0);
  });

  it('gives 0 when every step has zero duration', () => {
    expect(estimateLoad(workout([['s', 0, 1]]))).toBe(0);
  });

  it('scales the steady state with the square of the intensity factor', () => {
    expect(estimateLoad(workout([['s', 3600, 0.8]]))).toBe(64);
  });

  it('uses the average of the endpoints for a warm-up ramp', () => {
    // avg (0.5 + 0.7) / 2 = 0.6, same as steady at 0.6 for 10 minutes: 6
    expect(estimateLoad(workout([['w', 600, 0.5, 0.7]]))).toBe(6);
    expect(estimateLoad(workout([['w', 600, 0.5, 0.7]]))).toBe(estimateLoad(workout([['s', 600, 0.6]])));
  });

  it('uses the average of the endpoints for a cool-down ramp', () => {
    expect(estimateLoad(workout([['c', 600, 0.7, 0.5]]))).toBe(6);
  });

  it('averages a ramp together with a steady block', () => {
    // 10 min ramp 0.5 -> 0.7 (avg 0.6) + 50 min at 0.6 = one hour at 0.6: 36
    expect(estimateLoad(workout([['w', 600, 0.5, 0.7], ['s', 3000, 0.6]]))).toBe(36);
  });

  it('counts both the on and the off part of intervals', () => {
    // 4 x (60 s at 1.0 + 60 s at 0.5): 480 s, avg power^4 = 255 / 480
    // load = (480 / 3600) * sqrt(255 / 480) * 100 = 9.7, rounded to 10
    expect(estimateLoad(workout([['i', 4, 60, 1.0, 60, 0.5]]))).toBe(10);
  });

  it('gives 225 for one hour of max effort (1.5 FTP)', () => {
    expect(estimateLoad(workout([['m', 3600]]))).toBe(225);
  });

  it('gives 36 for one hour of free ride at 0.6 FTP', () => {
    expect(estimateLoad(workout([['f', 3600, 0.6]]))).toBe(36);
  });

  it('gives 36 for one hour of cool-down averaging 0.6 FTP', () => {
    expect(estimateLoad(workout([['c', 3600, 0.8, 0.4]]))).toBe(36);
  });

  it('gives 36 for one hour of warm-up averaging 0.6 FTP', () => {
    expect(estimateLoad(workout([['w', 3600, 0.5, 0.7]]))).toBe(36);
  });
});

describe('loadDevicePlanned', () => {
  it('returns [] when nothing is stored', () => {
    memoryStorage();
    expect(loadDevicePlanned()).toEqual([]);
  });

  it('returns [] for invalid JSON', () => {
    memoryStorage({ [DEVICE_KEY]: '[{"id":' });
    expect(loadDevicePlanned()).toEqual([]);
  });

  it.each([['{"id":"x"}'], ['"text"'], ['42'], ['null']])('returns [] when storage holds a non-array: %s', (raw) => {
    memoryStorage({ [DEVICE_KEY]: raw });
    expect(loadDevicePlanned()).toEqual([]);
  });

  it('returns the stored array', () => {
    const stored = [{ id: 'lib-a', name: 'A' }];
    memoryStorage({ [DEVICE_KEY]: JSON.stringify(stored) });
    expect(loadDevicePlanned()).toEqual(stored);
  });
});

describe('device store', () => {
  const drafts: PlannedDraft[] = [
    {
      date: '2026-03-02',
      workout: workout([['w', 600, 0.5, 0.7], ['s', 3000, 0.6]], 'endure'),
      planId: 'plan-1',
      planName: 'Base',
      week: 2,
    },
    { date: '2026-03-04', workout: workout([['s', 3600, 1]], 'ftp') },
  ];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-15T08:00:00Z'));
    let n = 0;
    vi.spyOn(Math, 'random').mockImplementation(() => (++n) / 100);
    memoryStorage();
  });

  it('addPlanned then loadDevicePlanned returns the events with name, date, load and duration', async () => {
    const added = await addPlanned({ kind: 'device' }, drafts);
    const loaded = loadDevicePlanned();

    expect(loaded).toEqual(added);
    expect(loaded).toHaveLength(2);
    expect(loaded[0]).toMatchObject({
      name: 'Workout endure',
      start_date_local: '2026-03-02T00:00:00',
      load: 36,
      moving_time: 3600,
      workout_id: 'endure',
      plan_id: 'plan-1',
      plan_name: 'Base',
    });
    expect(loaded[0].description.startsWith('Base · W2\n')).toBe(true);
    expect(loaded[1]).toMatchObject({
      name: 'Workout ftp',
      start_date_local: '2026-03-04T00:00:00',
      load: 100,
      moving_time: 3600,
    });
  });

  it('gives each added event a distinct id', async () => {
    const added = await addPlanned({ kind: 'device' }, drafts);
    expect(new Set(added.map((ev) => ev.id)).size).toBe(2);
  });

  it('appends to events already stored on the device', async () => {
    await addPlanned({ kind: 'device' }, drafts.slice(0, 1));
    await addPlanned({ kind: 'device' }, drafts.slice(1));
    expect(loadDevicePlanned().map((ev) => ev.workout_id)).toEqual(['endure', 'ftp']);
  });

  it('removePlanned removes the events by id and keeps the others', async () => {
    const [first, second] = await addPlanned({ kind: 'device' }, drafts);
    await removePlanned({ kind: 'device' }, [first.id as string]);
    expect(loadDevicePlanned()).toEqual([second]);
  });

  it('removePlanned removes several ids at once', async () => {
    const added = await addPlanned({ kind: 'device' }, drafts);
    await removePlanned({ kind: 'device' }, added.map((ev) => String(ev.id)));
    expect(loadDevicePlanned()).toEqual([]);
  });

  it('removePlanned ignores unknown ids and empty lists', async () => {
    const added = await addPlanned({ kind: 'device' }, drafts);
    await removePlanned({ kind: 'device' }, ['does-not-exist']);
    await removePlanned({ kind: 'device' }, []);
    expect(loadDevicePlanned()).toEqual(added);
  });
});
