/** The subset of the R2 bucket binding the code uses. */
export interface R2Bucket {
  put(
    key: string,
    value: ArrayBuffer,
    options?: { httpMetadata?: { contentType?: string; contentEncoding?: string } }
  ): Promise<unknown>;
  get(key: string): Promise<{
    body: ReadableStream;
    httpEtag?: string;
    httpMetadata?: { contentEncoding?: string };
  } | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options: {
    prefix: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ objects: Array<{ key: string; size?: number; uploaded?: Date }>; truncated: boolean; cursor?: string }>;
}

/**
 * Bindings and secrets available to the Worker.
 *
 * Secrets are set with `wrangler secret put <NAME>` and never reach the browser.
 */
export interface Env {
  /** Static assets binding declared in wrangler.toml (`[assets] binding = "ASSETS"`). */
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** R2 bucket with the activity streams (wrangler.toml `[[r2_buckets]]`). */
  STREAMS?: R2Bucket;

  STRAVA_CLIENT_ID?: string;
  STRAVA_CLIENT_SECRET?: string;
  /** Random secret (32+ bytes) used to sign the OAuth `state` parameter. */
  STRAVA_STATE_SECRET?: string;
  /** 32 random bytes, base64: AES-256-GCM key for OAuth tokens stored in Supabase. */
  STRAVA_TOKEN_KEY?: string;
  /** Token chosen by you when creating the Strava webhook subscription. */
  STRAVA_WEBHOOK_VERIFY_TOKEN?: string;
  /** Id returned by Strava when the subscription was created. Required: without it every event is ignored. */
  STRAVA_WEBHOOK_SUBSCRIPTION_ID?: string;
  /** Rate limiting binding for webhook events (wrangler.toml `[[ratelimits]]`). */
  WEBHOOK_LIMITER?: RateLimiter;
  /** Rate limiting binding for signed-in users' costly calls (wrangler.toml `[[ratelimits]]`). */
  API_LIMITER?: RateLimiter;
  /**
   * Rate limiting binding for stream uploads, per user (wrangler.toml `[[ratelimits]]`):
   * importing a Strava archive uploads hundreds of rides in a row.
   */
  STREAMS_LIMITER?: RateLimiter;
  /** Rate limiting binding for Intervals.icu calls through the Worker (wrangler.toml `[[ratelimits]]`). */
  INTERVALS_LIMITER?: RateLimiter;
  /** Pre-auth per-IP rate limiting binding for all /api/* routes (wrangler.toml `[[ratelimits]]`). */
  IP_LIMITER?: RateLimiter;

  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;

  /**
   * Comma-separated Supabase user ids allowed to connect Garmin Connect. The
   * Garmin Personal API key is for personal use only and may not be shared
   * with third parties, so only the people running this deployment may use it.
   * Unset: Garmin Connect is off for everyone.
   */
  GARMIN_ALLOWED_USER_IDS?: string;
  /** Intervals.icu OAuth application (https://intervals.icu/settings/apps). Without them, connecting uses the API key. */
  INTERVALS_CLIENT_ID?: string;
  INTERVALS_CLIENT_SECRET?: string;
}

export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** The subset of the Workers ExecutionContext the code uses. */
export interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
}

/** Env after the configuration check: every Strava/Supabase value is present. */
export type ConfiguredEnv = Env & {
  STRAVA_CLIENT_ID: string;
  STRAVA_CLIENT_SECRET: string;
  STRAVA_STATE_SECRET: string;
  STRAVA_TOKEN_KEY: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
};

export function isConfigured(env: Env): env is ConfiguredEnv {
  return Boolean(
    env.STRAVA_CLIENT_ID &&
      env.STRAVA_CLIENT_SECRET &&
      env.STRAVA_STATE_SECRET &&
      env.STRAVA_TOKEN_KEY &&
      env.SUPABASE_URL &&
      env.SUPABASE_SERVICE_ROLE_KEY
  );
}
