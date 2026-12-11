export const API_SECURITY_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'none'",
};

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...API_SECURITY_HEADERS,
      ...headers,
    },
  });
}

/** Redirects back to the web app with a `?strava=<status>` flag the UI can read. */
export function redirectToApp(
  origin: string,
  status: string,
  headers: HeadersInit = {},
  provider: 'strava' | 'intervals' = 'strava'
): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${origin}/?${provider}=${encodeURIComponent(status)}`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      ...headers,
    },
  });
}

/** Custom URL scheme the phone app registers (see AndroidManifest.xml and Info.plist). */
export const APP_CALLBACK_URL = 'com.velopulse.app://strava';

/**
 * Sends the system browser back into the phone app after Strava consent.
 * `params` carries the Strava `code`, `state` and `scope` on success; the app
 * finishes the link through `/api/strava/exchange` with its own session.
 */
export function redirectToNativeApp(
  status: string,
  params: Record<string, string> = {},
  headers: HeadersInit = {}
): Response {
  const url = new URL(APP_CALLBACK_URL);
  url.searchParams.set('status', status);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return new Response(null, {
    status: 302,
    headers: {
      Location: url.toString(),
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      ...headers,
    },
  });
}

/**
 * Origins of the Capacitor WebView (Android serves the app from https://localhost,
 * iOS from capacitor://localhost). The web app is same-origin and needs no CORS.
 */
const NATIVE_APP_ORIGINS = new Set(['https://localhost', 'capacitor://localhost']);

/** CORS headers for a request coming from the phone app, or none. */
export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin');
  if (!origin || !NATIVE_APP_ORIGINS.has(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
    // The app waits as long as a 429 says (e.g. Strava's 15-minute window).
    'Access-Control-Expose-Headers': 'Retry-After',
    Vary: 'Origin',
  };
}

/**
 * True when `limiter` lets `key` through. Without the binding (tests, local
 * dev) nothing is limited. The limit is counted per Cloudflare location.
 */
export async function withinLimit(limiter: { limit(o: { key: string }): Promise<{ success: boolean }> } | undefined, key: string) {
  if (!limiter) return true;
  return (await limiter.limit({ key })).success;
}

export const tooManyRequests = () =>
  json({ error: 'Too many requests. Please wait a minute and try again.' }, 429, { 'Retry-After': '60' });

/** Compares two secrets in constant time (for values of equal length). */
export function timingSafeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

/**
 * Reads a request body up to `maxBytes` without buffering an unbounded chunked
 * upload into isolate memory. Returns null when the body exceeds `maxBytes`.
 */
export async function readBodyWithLimit(request: Request, maxBytes: number): Promise<ArrayBuffer | null> {
  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;

  if (!request.body) {
    const buf = await request.arrayBuffer();
    return buf.byteLength > maxBytes ? null : buf;
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (chunks.length === 1) {
    const [only] = chunks;
    return only.buffer.slice(only.byteOffset, only.byteOffset + only.byteLength) as ArrayBuffer;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

export const DEFAULT_JSON_MAX_BYTES = 16 * 1024;

/**
 * Reads and parses a JSON request body bounded by `maxBytes`.
 * Returns `too_large` when the payload exceeds `maxBytes`, or `invalid` on malformed JSON.
 */
export async function readJsonWithLimit(
  request: Request,
  maxBytes = DEFAULT_JSON_MAX_BYTES
): Promise<{ ok: true; value: unknown } | { ok: false; reason: 'too_large' | 'invalid' }> {
  const buf = await readBodyWithLimit(request, maxBytes);
  if (!buf) return { ok: false, reason: 'too_large' };
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(buf)) };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

export function readCookie(request: Request, name: string): string | null {
  const cookies = request.headers.get('Cookie') || '';
  for (const part of cookies.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=') || null;
  }
  return null;
}
