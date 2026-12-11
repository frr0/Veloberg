/**
 * Object keys of the activity streams in R2: `streams/{userId}/{provider}/{externalId}.json`.
 *
 * No imports: the migration script (scripts/migrate-streams-to-r2.ts) uses this
 * file too, so both always write the same keys.
 */
export const STREAM_PROVIDERS = ['intervals', 'strava', 'garmin', 'manual', 'strava_archive'] as const;
export type StreamProvider = (typeof STREAM_PROVIDERS)[number];

const EXTERNAL_ID = /^[A-Za-z0-9_.-]{1,128}$/;

export function isStreamProvider(value: unknown): value is StreamProvider {
  return (STREAM_PROVIDERS as readonly unknown[]).includes(value);
}

/** No slashes or escapes: an id cannot leave its user's prefix. */
export function isExternalId(value: unknown): value is string {
  return typeof value === 'string' && EXTERNAL_ID.test(value);
}

export const userPrefix = (userId: string) => `streams/${userId}/`;

export const providerPrefix = (userId: string, provider: StreamProvider) =>
  `${userPrefix(userId)}${provider}/`;

export const streamKey = (userId: string, provider: StreamProvider, externalId: string) =>
  `${providerPrefix(userId, provider)}${externalId}.json`;
