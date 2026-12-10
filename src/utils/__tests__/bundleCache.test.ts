import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUNDLE_CACHE_VERSION,
  BundleStore,
  clearCachedBundles,
  readCachedBundle,
  setBundleStore,
  writeCachedBundle,
} from '../../services/bundleCache';
import type { UserDatabaseBundle } from '../../services/supabase/bundle';
import { EMPTY_POWER_CURVE } from '../../types/intervals';

function memoryStore(): BundleStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (key) => data.get(key),
    set: async (key, value) => {
      data.set(key, value);
    },
    clear: async () => data.clear(),
  };
}

const bundle = (name: string): UserDatabaseBundle => ({
  profile: null,
  athlete: null,
  connections: [],
  activities: [{ id: 'a1', name } as UserDatabaseBundle['activities'][number]],
  activityRows: 1,
  wellness: [],
  events: [],
  powerCurve: EMPTY_POWER_CURVE,
});

describe('bundleCache', () => {
  let store: ReturnType<typeof memoryStore>;

  beforeEach(() => {
    store = memoryStore();
    setBundleStore(store);
  });

  it('returns the bundle saved for the same user', async () => {
    await writeCachedBundle('u1', bundle('Morning ride'));
    expect((await readCachedBundle('u1'))?.activities[0].name).toBe('Morning ride');
  });

  it("never returns another user's bundle", async () => {
    await writeCachedBundle('u1', bundle('Morning ride'));
    expect(await readCachedBundle('u2')).toBeNull();
  });

  it('ignores an entry stored under the wrong user id', async () => {
    store.data.set('bundle:u2', { version: BUNDLE_CACHE_VERSION, userId: 'u1', savedAt: 0, bundle: bundle('x') });
    expect(await readCachedBundle('u2')).toBeNull();
  });

  it('ignores entries written by an older version', async () => {
    store.data.set('bundle:u1', { version: BUNDLE_CACHE_VERSION - 1, userId: 'u1', savedAt: 0, bundle: bundle('x') });
    expect(await readCachedBundle('u1')).toBeNull();
  });

  it('forgets everything on clear', async () => {
    await writeCachedBundle('u1', bundle('Morning ride'));
    await clearCachedBundles();
    expect(await readCachedBundle('u1')).toBeNull();
  });

  it('treats storage failures as an empty cache', async () => {
    setBundleStore({
      get: () => Promise.reject(new Error('blocked')),
      set: () => Promise.reject(new Error('quota')),
      clear: () => Promise.reject(new Error('blocked')),
    });
    await expect(writeCachedBundle('u1', bundle('x'))).resolves.toBeUndefined();
    await expect(readCachedBundle('u1')).resolves.toBeNull();
    await expect(clearCachedBundles()).resolves.toBeUndefined();
  });
});
