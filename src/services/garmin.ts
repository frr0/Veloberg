import { apiFetch, callBackend } from './workerApi';

export interface GarminStatus {
  /** Whether this account may use the Garmin Personal API (GARMIN_ALLOWED_USER_IDS on the Worker). */
  allowed: boolean;
  /** Whether a key is stored and Garmin has not refused it. */
  keyStored: boolean;
}

/** Garmin Personal API availability for the signed-in user; `allowed: false` when the Worker cannot tell. */
export async function getGarminStatus(): Promise<GarminStatus> {
  try {
    const res = await apiFetch('garmin/status', 'GET');
    const body = (await res.json()) as Partial<GarminStatus>;
    return { allowed: body.allowed === true, keyStored: body.keyStored === true };
  } catch {
    return { allowed: false, keyStored: false };
  }
}

/**
 * Whether a refresh should read Garmin Connect: a connected `garmin` row is
 * not enough, since importing a .FIT file creates one without any key. Only a
 * key the Worker holds (and an account it allows) counts.
 */
export async function garminConnectReady(connections: Array<{ provider: string; status: string }>): Promise<boolean> {
  if (!connections.some((c) => c.provider === 'garmin' && c.status === 'connected')) return false;
  return (await getGarminStatus()).keyStored;
}

/**
 * Sends a Garmin Personal API key to the Worker, which checks it with Garmin
 * and stores it encrypted. The browser never sees it again.
 */
export async function connectGarmin(apiKey: string): Promise<void> {
  await callBackend('garmin/connect', { apiKey: apiKey.trim() });
}

/** Has the Worker forget the Garmin key. Activities imported from .FIT files stay. */
export async function removeGarminKey(): Promise<void> {
  await callBackend('garmin/key/delete');
}

/** How far back the first sync reads, when Garmin Connect was never read before. */
export const GARMIN_FIRST_SYNC_DAYS = 30;
/** One page of the Garmin list (the Worker's maximum). */
export const GARMIN_SYNC_PAGE = 100;
/** Pages read per sync at most; the rest waits for the next sync. */
export const GARMIN_SYNC_MAX_PAGES = 5;

/** One entry of the Garmin activity list, only the fields the sync reads. */
export interface GarminListedActivity {
  activityId?: number | string;
  activityName?: string;
}

/**
 * First day (YYYY-MM-DD, UTC) of the list to read: the day before the last
 * sync, so a ride saved on Garmin late is not missed, or GARMIN_FIRST_SYNC_DAYS
 * ago on the first sync.
 */
export function garminSyncStartDate(lastSyncedAt: string | null | undefined, now: Date): string {
  const last = lastSyncedAt ? Date.parse(lastSyncedAt) : NaN;
  const dayMs = 24 * 60 * 60 * 1000;
  const from = Number.isFinite(last) && last <= now.getTime() ? last - dayMs : now.getTime() - GARMIN_FIRST_SYNC_DAYS * dayMs;
  return new Date(from).toISOString().slice(0, 10);
}

/** The .FIT file name a Garmin activity is imported under; its id becomes part of the external id. */
export function garminFitName(activityId: string): string {
  return `garmin-${activityId}.fit`;
}

/** Activities in the Garmin list that are not imported yet, oldest first, each once. */
export function garminActivitiesToImport(
  list: GarminListedActivity[],
  importedExternalIds: string[]
): { id: string; name?: string }[] {
  const imported = new Set<string>();
  for (const externalId of importedExternalIds) {
    const match = /^fit_garmin-(\d+)_fit_/.exec(externalId);
    if (match) imported.add(match[1]);
  }
  const out: { id: string; name?: string }[] = [];
  for (const item of list) {
    const id = item.activityId === undefined ? '' : String(item.activityId);
    if (!/^\d{1,20}$/.test(id) || imported.has(id) || out.some((a) => a.id === id)) continue;
    out.push({ id, name: typeof item.activityName === 'string' ? item.activityName : undefined });
  }
  // Garmin lists the newest first.
  return out.reverse();
}

export interface GarminSyncResult {
  imported: number;
  /** Already in the account from another source (Strava, Intervals.icu, a .FIT upload). */
  duplicates: number;
}

/**
 * Imports the cycling activities recorded on Garmin Connect since the last
 * sync: each original .FIT file goes through the same parser and duplicate
 * check as a manual upload. Throws on a list or download failure; rides
 * imported before the failure stay.
 */
export async function syncGarminActivities(
  userId: string,
  lastSyncedAt: string | null | undefined,
  now = new Date()
): Promise<GarminSyncResult> {
  const { DuplicateActivityError, garminImportedExternalIds, importFitFileToDatabase, markGarminSynced } =
    await import('./supabase/fitImport');
  const startDate = garminSyncStartDate(lastSyncedAt, now);
  const list: GarminListedActivity[] = [];
  let complete = false;
  for (let page = 0; page < GARMIN_SYNC_MAX_PAGES && !complete; page++) {
    const res = await apiFetch(
      `garmin/activities?start=${page * GARMIN_SYNC_PAGE}&limit=${GARMIN_SYNC_PAGE}&activityType=cycling&startDate=${startDate}`,
      'GET'
    );
    const body = (await res.json().catch(() => null)) as unknown;
    // Never move the sync date on an answer that is not a list.
    if (!Array.isArray(body)) throw new Error('Garmin Connect sent an unexpected activity list.');
    list.push(...(body as GarminListedActivity[]));
    complete = body.length < GARMIN_SYNC_PAGE;
  }
  const toImport = garminActivitiesToImport(list, await garminImportedExternalIds(userId, startDate));

  const result: GarminSyncResult = { imported: 0, duplicates: 0 };
  for (const { id, name } of toImport) {
    const fit = await apiFetch(`garmin/activities/${id}/fit`, 'GET');
    const file = new File([await fit.arrayBuffer()], garminFitName(id));
    try {
      await importFitFileToDatabase(userId, file, name);
      result.imported++;
    } catch (err) {
      if (!(err instanceof DuplicateActivityError)) throw err;
      result.duplicates++;
    }
  }
  // With more rides than the pages read, the next sync starts from the same day.
  if (complete) await markGarminSynced(userId, now);
  return result;
}
