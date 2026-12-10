import type { ActivityStream } from './intervals/api';
import type { StreamProvider } from '../../worker/streamKeys';
import { apiFetch } from './workerApi';

/**
 * The upload body, gzipped here so that the Worker only has to hand it to R2.
 * Plain JSON where CompressionStream is missing (iOS older than 16.4).
 */
async function encodeStreams(streams: ActivityStream[]): Promise<Blob> {
  const text = JSON.stringify(streams);
  if (typeof CompressionStream === 'undefined') return new Blob([text], { type: 'application/json' });
  const gzipped = new Response(text).body!.pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(gzipped).arrayBuffer()], { type: 'application/gzip' });
}

/** Stores an activity's streams in R2. The activity row must already exist. */
export async function saveActivityStreams(
  provider: StreamProvider,
  externalId: string,
  streams: ActivityStream[]
): Promise<void> {
  if (!streams || streams.length === 0) return;
  await apiFetch(`streams/${provider}/${encodeURIComponent(externalId)}`, 'PUT', await encodeStreams(streams));
}

/** The stored streams of an activity, or null when there are none. */
export async function loadActivityStreams(
  provider: StreamProvider,
  externalId: string
): Promise<ActivityStream[] | null> {
  try {
    const res = await apiFetch(`streams/${provider}/${encodeURIComponent(externalId)}`, 'GET');
    const streams: unknown = await res.json();
    return Array.isArray(streams) && streams.length > 0 ? (streams as ActivityStream[]) : null;
  } catch (err) {
    if ((err as { httpStatus?: number }).httpStatus !== 404) console.warn('Could not load stored streams:', err);
    return null;
  }
}
