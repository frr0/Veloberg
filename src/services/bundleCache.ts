/**
 * The last account data read from the database, kept on this device so the app
 * opens on it at once and refreshes in the background.
 *
 * Stored in IndexedDB (not localStorage): the bundle can reach a few megabytes,
 * and IndexedDB reads it without blocking the page and keeps Date objects.
 * Every entry belongs to one user id and is dropped on sign-out.
 */
import type { UserDatabaseBundle } from './supabase/bundle';

/** Raise when the shape of UserDatabaseBundle changes: older entries are then ignored. */
export const BUNDLE_CACHE_VERSION = 2;

interface CachedEntry {
  version: number;
  userId: string;
  savedAt: number;
  bundle: UserDatabaseBundle;
}

/** The storage under the cache; IndexedDB in the app, a Map in the tests. */
export interface BundleStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = 'veloberg-cache';
const STORE_NAME = 'bundles';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbRequest<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const request = run(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => {
          db.close();
          resolve(request.result as T);
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          reject(tx.error ?? request.error);
        };
      })
  );
}

const indexedDbStore: BundleStore = {
  get: (key) => idbRequest('readonly', (store) => store.get(key)),
  set: (key, value) => idbRequest('readwrite', (store) => store.put(value, key)),
  clear: () => idbRequest('readwrite', (store) => store.clear()),
};

/** No IndexedDB (private window, old WebView): the cache is simply off. */
const noStore: BundleStore = {
  get: async () => undefined,
  set: async () => undefined,
  clear: async () => undefined,
};

let store: BundleStore = typeof indexedDB !== 'undefined' ? indexedDbStore : noStore;

/** Replaces the storage (tests). */
export function setBundleStore(next: BundleStore): void {
  store = next;
}

const keyFor = (userId: string) => `bundle:${userId}`;

/** The cached bundle of `userId`, or null when there is none or it cannot be read. */
export async function readCachedBundle(userId: string): Promise<UserDatabaseBundle | null> {
  try {
    const entry = (await store.get(keyFor(userId))) as CachedEntry | undefined;
    if (!entry || entry.version !== BUNDLE_CACHE_VERSION || entry.userId !== userId) return null;
    return entry.bundle;
  } catch {
    return null;
  }
}

/** Saves the bundle of `userId`. Failures (quota, private mode) only cost the cache. */
export async function writeCachedBundle(userId: string, bundle: UserDatabaseBundle): Promise<void> {
  const entry: CachedEntry = { version: BUNDLE_CACHE_VERSION, userId, savedAt: Date.now(), bundle };
  try {
    await store.set(keyFor(userId), entry);
  } catch {
    // The cache is an optimisation: the app works without it.
  }
}

/** Removes every cached bundle (sign-out, account deletion). */
export async function clearCachedBundles(): Promise<void> {
  try {
    await store.clear();
  } catch {
    // Nothing more to do: a later sign-in of another user never reads this entry.
  }
}
