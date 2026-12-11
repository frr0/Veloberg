import { callBackend } from '../workerApi';

/**
 * Starts connecting Intervals.icu with OAuth (web). Returns the consent URL, or
 * null when this deployment has no Intervals.icu OAuth app yet: the rider then
 * connects with the API key as before.
 */
export async function getIntervalsAuthorizeUrl(): Promise<string | null> {
  try {
    const { url } = await callBackend<{ url: string }>('intervals/authorize');
    const parsed = new URL(url);
    if (parsed.origin !== 'https://intervals.icu') throw new Error('Unexpected Intervals.icu authorization URL.');
    return parsed.toString();
  } catch (err) {
    if ((err as { httpStatus?: number }).httpStatus === 503) return null;
    throw err;
  }
}

/** Sends the browser to the Intervals.icu consent page. */
export function openIntervalsConsent(url: string): void {
  window.location.href = url;
}
