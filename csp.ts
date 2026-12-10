/**
 * Content Security Policy of the app, in one place.
 *
 * - The web app gets it as a response header (public/_headers, which a test
 *   keeps equal to `contentSecurityPolicy('header')`).
 * - Every build also carries it as a <meta> tag (vite.config.ts), because the
 *   phone apps load dist/ from the device, where no response header exists.
 *   On the web both apply, and the stricter wins.
 *
 * Capacitor's bridge script on Android is inserted right after <head>, before
 * this <meta>, and native calls (evaluateJavascript, WKUserScript) are not
 * subject to the page's CSP: the phone apps need no 'unsafe-inline' for scripts.
 */

/** Where the phone apps reach the Worker API when no VITE_API_BASE_URL is set. */
export const DEFAULT_API_ORIGIN = 'https://app.veloberg.cc';

/** Supabase project host pinned in CSP so XSS cannot exfiltrate to arbitrary *.supabase.co projects. */
export const SUPABASE_HOST = 'jennvtqwsulskgjofsry.supabase.co';

/**
 * Supabase project of the pull request previews (test accounts only). The
 * static header is the same for every build, so it allows both projects.
 */
export const PREVIEW_SUPABASE_HOST = 'omouirshiymgsanwmcdt.supabase.co';

/**
 * Hosts images may come from. Anything else is refused, so injected markup
 * cannot load tracking pixels or leak data through image URLs.
 * - Map tiles: ActivityMap.tsx (Esri, OpenStreetMap).
 * - Profile pictures: Strava (CloudFront, Facebook-linked accounts), Google
 *   sign-in and Google storage, Intervals.icu.
 * - The demo athlete's picture.
 */
export const IMAGE_HOSTS = [
  'https://server.arcgisonline.com',
  'https://tile.openstreetmap.org',
  'https://dgalywyr863hv.cloudfront.net',
  'https://graph.facebook.com',
  'https://lh3.googleusercontent.com',
  'https://storage.googleapis.com',
  'https://intervals.icu',
  'https://images.unsplash.com',
];

export function contentSecurityPolicy(target: 'header' | 'meta', apiOrigin = DEFAULT_API_ORIGIN): string {
  const connect = ["'self'"];
  for (const host of [SUPABASE_HOST, PREVIEW_SUPABASE_HOST]) connect.push(`https://${host}`, `wss://${host}`);
  // The web app calls its own origin; the phone apps call the Worker by URL.
  if (target === 'meta') connect.push(apiOrigin);
  const directives = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${IMAGE_HOSTS.join(' ')}`,
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  // Ignored in a <meta> tag (browsers warn), so only sent as a header.
  if (target === 'header') directives.push("frame-ancestors 'none'");
  return directives.join('; ');
}
