import type { Json } from '../../types/database';
import { supabase } from './client';
import { Activity } from '../../types/intervals';
import { encodePolyline } from '../../utils/polyline';

/** App objects stored in a jsonb column: plain JSON once serialised (null only where the column allows it). */
export const asJson = (value: unknown): NonNullable<Json> => value as NonNullable<Json>;

export function requireSupabase() {
  if (!supabase) {
    throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }
  return supabase;
}

export function isMissingSchemaObjectError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42703' || error.code === '42883' || error.code === 'PGRST204') return true;
  const msg = (error.message || '').toLowerCase();
  return msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('missing');
}

export const num = (value: unknown) => (value != null ? Number(value) : undefined);

/** What goes into `raw_data`: the activity without its series, which live in R2. */
export function compactRawData(activity: Activity): Activity {
  const { velopulse_streams: _streams, icu_latlng: _track, ...rest } = activity;
  return rest;
}

/** The track as an encoded polyline, so lists and maps still have the route. */
export function summaryPolyline(activity: Activity): string | null {
  return activity.icu_latlng && activity.icu_latlng.length > 1 ? encodePolyline(activity.icu_latlng) : null;
}
