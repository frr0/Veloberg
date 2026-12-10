/**
 * Import of the archive Strava sends on request (strava.com: Settings, My
 * Account, Download or Delete Your Account): a .zip with `activities.csv` and
 * the original file of every activity. Their recorded streams are kept in the
 * account, so records, sections and activity charts never have to ask Strava,
 * which sends only about 100 activities every 15 minutes.
 */
import { Unzip, UnzipInflate, strFromU8 } from 'fflate';
import type { Activity } from '../../types/intervals';
import { loadAllActivities } from '../supabase/database';
import { saveActivityStreams } from '../activityStreams';
import { scopedStorageKey } from '../localWorkouts';
import { archiveActivities } from './csv';
import { streamsFromArchiveFile } from './tracks';

export interface ArchiveProgress {
  phase: 'reading' | 'saving';
  /** Bytes of the .zip read so far (reading), activities done (saving). */
  done: number;
  total: number;
}

export interface ArchiveResult {
  /** Activities whose streams are now in the account. */
  saved: number;
  /** Activities of the archive that are not in the account (not synced from Strava). */
  notInAccount: number;
  /** Activities without a usable recording (manual entries, files without samples). */
  withoutTrack: number;
  /** Activities that could not be read or saved. */
  failed: number;
}

/** Thrown when the file is not a Strava archive. */
export class NotStravaArchiveError extends Error {}

const isCsv = (name: string) => /(^|\/)activities\.csv$/i.test(name);
const isActivityFile = (name: string) => /(^|\/)activities\/[^/]+$/i.test(name);
/** The path as `activities.csv` names it, whatever folder the archive was put in. */
const archivePath = (name: string) => name.replace(/^.*?(activities(\.csv|\/[^/]+))$/i, '$1');

/**
 * Reads `activities.csv` and the activity files out of the .zip, a piece at a
 * time: the archive can be several GB (photos), and only the activities are kept.
 */
async function readArchive(
  file: Blob,
  onProgress: (read: number) => void,
  signal?: AbortSignal
): Promise<{ csv: string | null; files: Map<string, Uint8Array> }> {
  const files = new Map<string, Uint8Array>();
  let csv: string | null = null;
  let failure: unknown = null;

  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.onfile = (entry) => {
    const name = entry.name;
    const wanted = isCsv(name) || isActivityFile(name);
    if (!wanted) return;
    const chunks: Uint8Array[] = [];
    entry.ondata = (err, chunk, final) => {
      if (err) {
        failure = err;
        return;
      }
      chunks.push(chunk);
      if (!final) return;
      const size = chunks.reduce((n, c) => n + c.length, 0);
      const whole = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) {
        whole.set(c, at);
        at += c.length;
      }
      if (isCsv(name)) csv = strFromU8(whole);
      else files.set(archivePath(name), whole);
    };
    entry.start();
  };

  const reader = file.stream().getReader();
  let read = 0;
  for (;;) {
    if (signal?.aborted) {
      await reader.cancel();
      throw new DOMException('Aborted', 'AbortError');
    }
    const { done, value } = await reader.read();
    if (done) {
      unzip.push(new Uint8Array(0), true);
      break;
    }
    unzip.push(value, false);
    read += value.length;
    onProgress(read);
    if (failure) throw failure;
  }
  if (failure) throw failure;
  return { csv, files };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Saves with a pause when the Worker says to wait; other errors are given up after three tries. */
async function saveWithRetry(id: string, streams: Parameters<typeof saveActivityStreams>[2]): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await saveActivityStreams('strava', id, streams);
      return;
    } catch (err) {
      const status = (err as { httpStatus?: number }).httpStatus;
      if (status === 429 && attempt < 30) {
        await sleep(20_000);
      } else if (status !== 404 && status !== 413 && attempt < 2) {
        await sleep(2_000);
      } else {
        throw err;
      }
    }
  }
}

const doneKey = (userId: string) => scopedStorageKey(`velopulse_strava_archive_${userId}`);

/** When this account's archive was last imported here (epoch ms) and how many activities, or null. */
export function stravaArchiveImported(userId: string): { at: number; saved: number } | null {
  try {
    const raw = localStorage.getItem(doneKey(userId));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed.at === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Keeps in the account the streams of every activity of the archive that is
 * stored there (synced from Strava). Activities not synced yet are counted, not
 * created: syncing Strava first, then importing, covers them.
 */
export async function importStravaArchive(
  file: Blob,
  userId: string,
  onProgress: (progress: ArchiveProgress) => void,
  signal?: AbortSignal
): Promise<ArchiveResult> {
  const [archive, stored] = await Promise.all([
    readArchive(file, (read) => onProgress({ phase: 'reading', done: read, total: file.size }), signal),
    loadAllActivities(userId),
  ]);
  if (!archive.csv) throw new NotStravaArchiveError('activities.csv not found');

  const inAccount = new Set(
    stored.filter((act: Activity) => String(act.source).toLowerCase() === 'strava').map((act) => String(act.id))
  );
  const rows = archiveActivities(archive.csv);
  const todo = rows.filter((row) => inAccount.has(row.id));
  const result: ArchiveResult = {
    saved: 0,
    notInAccount: rows.length - todo.length,
    withoutTrack: 0,
    failed: 0,
  };

  let next = 0;
  let done = 0;
  onProgress({ phase: 'saving', done, total: todo.length });
  const worker = async () => {
    while (next < todo.length && !signal?.aborted) {
      const row = todo[next++];
      const bytes = archive.files.get(row.file);
      try {
        const streams = bytes ? await streamsFromArchiveFile(row.file, bytes) : [];
        if (streams.length === 0) {
          result.withoutTrack++;
        } else {
          await saveWithRetry(row.id, streams);
          result.saved++;
        }
      } catch (err) {
        console.warn(`Strava archive: activity ${row.id} not imported:`, err);
        result.failed++;
      }
      // Read once: frees the memory of the file.
      archive.files.delete(row.file);
      onProgress({ phase: 'saving', done: ++done, total: todo.length });
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  try {
    localStorage.setItem(doneKey(userId), JSON.stringify({ at: Date.now(), saved: result.saved }));
  } catch {
    // storage unavailable: the invitation to import shows again
  }
  return result;
}
