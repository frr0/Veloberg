import { ActivityStream } from '../intervals/api';
import { getAccessToken } from '../auth';
import { API_BASE, callBackend } from '../workerApi';

/** Outcome of reading an activity's streams from Strava through the Worker. */
export type StravaStreamsResult =
  | { status: 'ok'; streams: ActivityStream[] }
  /** Strava has no streams for it (manual activity) or no longer has it. */
  | { status: 'none' }
  /** Rate limit (Strava's or the Worker's): ask again after `seconds`. */
  | { status: 'wait'; seconds: number }
  | { status: 'failed' };

/**
 * Strava's streams answer as a list of streams: Strava sends an object keyed by
 * type (`{ latlng: { data: [...] }, time: {...} }`), whatever `key_by_type`
 * says; a list of `{ type, data }` is read too.
 */
export function stravaStreamsFromBody(body: unknown): ActivityStream[] {
  const items: unknown[] = Array.isArray(body)
    ? body
    : body && typeof body === 'object'
      ? Object.entries(body as Record<string, unknown>).map(([type, stream]) =>
          stream && typeof stream === 'object' ? { type, ...(stream as object) } : null
        )
      : [];
  return items
    .filter(
      (s): s is ActivityStream =>
        Boolean(s) && typeof (s as ActivityStream).type === 'string' && Array.isArray((s as ActivityStream).data)
    )
    .map((s) => ({ type: s.type, data: s.data }));
}

/** The recorded streams of one of the user's Strava activities (`/api/strava/streams/{id}`). */
export async function loadStravaStreams(externalId: string): Promise<StravaStreamsResult> {
  const token = await getAccessToken();
  if (!token) return { status: 'failed' };
  try {
    const res = await fetch(`${API_BASE}/api/strava/streams/${encodeURIComponent(externalId)}`, {
      credentials: API_BASE ? 'omit' : 'same-origin',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (res.status === 404) return { status: 'none' };
    if (res.status === 429) return { status: 'wait', seconds: Number(res.headers.get('Retry-After')) || 60 };
    if (!res.ok) return { status: 'failed' };
    const streams = stravaStreamsFromBody(await res.json());
    return streams.length > 0 ? { status: 'ok', streams } : { status: 'none' };
  } catch {
    return { status: 'failed' };
  }
}

/** Starts Strava OAuth: the backend returns the Strava consent URL (no token in URLs). */
export async function getStravaAuthorizeUrl(): Promise<string> {
  const { url } = await callBackend<{ url: string }>('strava/authorize');
  return url;
}

/**
 * Phone app: starts Strava OAuth. The app keeps the returned nonce and sends it
 * back with `finishStravaAppAuthorization` when Strava returns to the app.
 */
export async function getStravaAppAuthorization(): Promise<{ url: string; nonce: string }> {
  return callBackend<{ url: string; nonce: string }>('strava/authorize', { app: true });
}

/** Phone app: links Strava with the code Strava handed back through the Worker. */
export async function finishStravaAppAuthorization(params: {
  code: string;
  state: string;
  scope: string;
  nonce: string;
}): Promise<void> {
  await callBackend<{ status: string }>('strava/exchange', params);
}

/** Imports recent Strava activities through the Worker (`/api/strava/sync`). */
export async function syncStravaViaBackend(): Promise<{ synced: number; removed: number }> {
  const payload = await callBackend<{ synced?: number; removed?: number }>('strava/sync');
  return { synced: Number(payload.synced || 0), removed: Number(payload.removed || 0) };
}

/**
 * Revokes access on Strava and deletes every Strava-derived row.
 * Returns the deletion confirmation to show the user.
 */
export async function disconnectStravaViaBackend(): Promise<string> {
  const payload = await callBackend<{ message?: string }>('strava/disconnect');
  return payload.message || 'Strava disconnected and Strava data deleted.';
}
