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
