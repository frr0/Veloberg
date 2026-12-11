import { Capacitor } from '@capacitor/core';
import type { StreamProvider } from '../../worker/streamKeys';
import { getAccessToken } from './auth';

/**
 * Where the Worker API lives. The web app is served by the Worker itself, so it
 * uses relative URLs; the phone app runs from its own WebView origin and calls
 * the deployed Worker directly (override with VITE_API_BASE_URL).
 */
export const API_BASE = Capacitor.isNativePlatform()
  ? (import.meta.env.VITE_API_BASE_URL || 'https://app.veloberg.cc').replace(/\/+$/, '')
  : '';

export type ApiPath =
  | 'intervals/connect'
  | 'intervals/authorize'
  | 'intervals/revoke'
  | 'garmin/connect'
  | 'garmin/status'
  | 'garmin/key/delete'
  | `garmin/activities?${string}`
  | `garmin/activities/${string}/fit`
  | `garmin/wellness?${string}`
  | 'strava/authorize'
  | 'strava/exchange'
  | 'strava/sync'
  | 'strava/disconnect'
  | 'account/delete'
  | `streams/${StreamProvider}/${string}`
  | `streams?provider=${StreamProvider}`;

/** Authenticated call to the Worker. Throws on any non-2xx answer. */
export async function apiFetch(
  path: ApiPath,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  body?: unknown
): Promise<Response> {
  const token = await getAccessToken();
  if (!token) throw new Error('Session expired. Please sign in again.');

  const res = await fetch(`${API_BASE}/api/${path}`, {
    method,
    // The web flow needs the OAuth nonce cookie; the app never uses cookies.
    credentials: API_BASE ? 'omit' : 'same-origin',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      // A Blob is sent as it is, with its own type.
      ...(body ? { 'Content-Type': body instanceof Blob ? body.type : 'application/json' } : {}),
    },
    body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string; status?: string };
    const failure = new Error(payload.error || `Server error (HTTP ${res.status})`);
    throw Object.assign(failure, { status: payload.status, httpStatus: res.status });
  }
  return res;
}

export async function callBackend<T>(path: ApiPath, body?: Record<string, unknown>): Promise<T> {
  const res = await apiFetch(path, 'POST', body);
  return (await res.json().catch(() => ({}))) as T;
}
