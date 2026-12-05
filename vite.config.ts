import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { DEFAULT_API_ORIGIN, contentSecurityPolicy } from './csp';

// App version shown in the app, read from package.json at build time.
const appVersion: string = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

/**
 * Adds the Content Security Policy as a <meta> tag to the built index.html (see
 * csp.ts). Build only: the dev server needs an inline script for hot reload.
 */
function cspMeta(apiBaseUrl: string | undefined, supabaseUrl: string | undefined): Plugin {
  const apiOrigin = apiBaseUrl ? new URL(apiBaseUrl).origin : DEFAULT_API_ORIGIN;
  let supabaseOrigin: string | null = null;
  if (supabaseUrl) {
    try {
      supabaseOrigin = new URL(supabaseUrl).origin;
    } catch {
      supabaseOrigin = null;
    }
  }
  return {
    name: 'veloberg-csp-meta',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy('meta', apiOrigin) },
        injectTo: 'head-prepend',
      },
      ...(supabaseOrigin
        ? [
            {
              tag: 'link',
              attrs: { rel: 'preconnect', href: supabaseOrigin, crossorigin: '' },
              injectTo: 'head' as const,
            },
          ]
        : []),
    ],
  };
}

/** Worker that answers /api/* on the dev server: the deployed one unless set. */
function devApiTarget(value: string | undefined): string {
  const target = (value || DEFAULT_API_ORIGIN).trim();
  return new URL(target).origin;
}

// https://vitejs.dev/config/
// Library groups kept in their own bundle file. Matched against the module id,
// so each entry is a directory name under node_modules.
const vendorGroups: Array<{ chunk: string; packages: RegExp }> = [
  // React runtime: changes rarely, so the browser can cache it across releases.
  { chunk: 'react', packages: /^(react|react-dom|scheduler)$/ },
  // Charts: recharts (and its own sub-packages such as recharts-scale) plus the
  // d3 modules and helpers it pulls in. They must stay in the same chunk,
  // otherwise Rollup reports a circular dependency between chunks.
  {
    chunk: 'charts',
    packages:
      /^(recharts(-[a-z]+)?|victory-vendor|d3-array|d3-color|d3-ease|d3-format|d3-interpolate|d3-path|d3-scale|d3-shape|d3-time|d3-time-format|d3-timer|internmap|decimal\.js-light|fast-equals|eventemitter3|react-smooth|react-transition-group|dom-helpers|tiny-invariant|lodash)$/,
  },
  // Map rendering.
  { chunk: 'map', packages: /^leaflet$/ },
  // FIT file writer for the workout export.
  { chunk: 'fitsdk', packages: /^@garmin$/ },
  // Icon set: large, and only the used icons survive tree shaking.
  { chunk: 'icons', packages: /^lucide-react$/ },
  // Supabase Auth & Postgres client.
  { chunk: 'supabase', packages: /^@supabase$/ },
  // 3D road scene of Ride Studio, loaded only when it is opened. Without its own
  // chunk it would end up in `vendor`, which every page loads at startup.
  { chunk: 'three', packages: /^three$/ },
];

// Returns the top-level package name of a module inside node_modules
// ("@scope" for scoped packages, which is enough to group them).
function packageOf(id: string): string | undefined {
  const parts = id.split('node_modules/');
  const last = parts[parts.length - 1];
  return last.split('/')[0];
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
  // Relative asset paths: required by the Capacitor (Android/iOS) build, which
  // bundles dist/ into the app, and safe for the web build.
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  plugins: [react(), cspMeta(env.VITE_API_BASE_URL || undefined, env.VITE_SUPABASE_URL || undefined)],
  build: {
    // three.js (about 550 kB) is one indivisible chunk, fetched only when the 3D
    // road scene opens; every chunk loaded at startup is far below this.
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        // One bundle per library group instead of a single large file, so the
        // browser loads and caches the page in pieces. A group used only by
        // views loaded on demand (see App.tsx) is not fetched at startup.
        codeSplitting: {
          // By default a group also takes every dependency of its modules: the
          // charts group would then hold React, and every page would load it.
          includeDependenciesRecursively: false,
          groups: [
            // Vite's helper for import(). The Capacitor plugins use it to load their
            // web code, so it must not sit in an app chunk that imports Capacitor:
            // that cycle runs the app before Capacitor is defined.
            { name: 'preload-helper', test: /vite\/preload-helper/, priority: 100 },
            ...vendorGroups.map(({ chunk, packages }, index) => ({
              name: chunk,
              test: (id: string) => id.includes('node_modules') && packages.test(packageOf(id) ?? ''),
              priority: vendorGroups.length - index + 1,
            })),
            { name: 'vendor', test: /node_modules/, priority: 1 },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      // Intervals.icu only: the Worker's /api/* routes (with the session token)
      // must never be forwarded to a third party.
      '/api/v1': {
        target: 'https://intervals.icu',
        changeOrigin: true,
        secure: true,
      },
      // Every other /api/* route goes to a Veloberg Worker, as in production
      // where the Worker serves the app: the deployed one by default, or the one
      // in VITE_DEV_API_TARGET (http://localhost:8787 for `wrangler dev`).
      // The session token travels in the Authorization header, so the deployed
      // Worker accepts these calls as if they came from app.veloberg.cc.
      '/api': {
        target: devApiTarget(env.VITE_DEV_API_TARGET),
        changeOrigin: true,
        secure: true,
      },
    },
  },
};
});
