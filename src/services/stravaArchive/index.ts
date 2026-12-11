/**
 * Import of the archive Strava sends on request (strava.com: Settings, My
 * Account, Download or Delete Your Account): a .zip with `activities.csv` and
 * the original file of every activity. It is the rider's own data, so every
 * activity with a recording is kept in the account as a row of its own
 * (provider `strava_archive`) with its streams: the history stays when Strava
 * API data is removed (at most 7 days, Strava API Policy) and records,
 * sections and charts never have to ask Strava.
 */
import { Unzip, UnzipInflate, strFromU8 } from 'fflate';
import { saveArchiveActivity } from '../supabase/archiveActivities';
import { saveActivityStreams } from '../activityStreams';
import { scopedStorageKey } from '../localWorkouts';
import { archiveActivities } from './csv';
import { archiveActivityType, activityFromArchiveStreams } from './summary';
import { readArchiveFile, streamsFromPoints } from './tracks';

export interface ArchiveProgress {
  phase: 'reading' | 'saving';
  /** Bytes of the .zip read so far (reading), activities done (saving). */
  done: number;
  total: number;
}

export interface ArchiveResult {
  /** Activities now kept in the account, with their streams. */
  saved: number;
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
      await saveActivityStreams('strava_archive', id, streams);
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
 * Keeps in the account every activity of the archive that has a recording:
 * its row first (the Worker stores streams only for an existing row), then
 * its streams. Importing again updates the same rows.
 */
export async function importStravaArchive(
  file: Blob,
  userId: string,
  onProgress: (progress: ArchiveProgress) => void,
  signal?: AbortSignal
): Promise<ArchiveResult> {
  const archive = await readArchive(file, (read) => onProgress({ phase: 'reading', done: read, total: file.size }), signal);
  if (!archive.csv) throw new NotStravaArchiveError('activities.csv not found');

  const todo = archiveActivities(archive.csv);
  const result: ArchiveResult = { saved: 0, withoutTrack: 0, failed: 0 };

  let next = 0;
  let done = 0;
  onProgress({ phase: 'saving', done, total: todo.length });
  const worker = async () => {
    while (next < todo.length && !signal?.aborted) {
      const row = todo[next++];
      const bytes = archive.files.get(row.file);
      try {
        const read = bytes ? await readArchiveFile(row.file, bytes) : { points: [] };
        const streams = streamsFromPoints(read.points);
        if (streams.length === 0) {
          result.withoutTrack++;
        } else {
          const startMs = read.points.reduce((min, p) => (Number.isFinite(p.t) && p.t < min ? p.t : min), Infinity);
          const activity = activityFromArchiveStreams({
            id: row.id,
            startMs,
            streams,
            name: row.name,
            type: archiveActivityType(read.sport, read.subSport, row.type),
          });
          await saveArchiveActivity(userId, activity);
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
