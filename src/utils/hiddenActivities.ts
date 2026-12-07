/**
 * Activities removed from Veloberg only. Rides of Intervals.icu or Strava stay
 * in those services and would come back at the next sync: their ids are kept
 * in a list and left out wherever activities are shown.
 *
 * Pure functions: no React, no storage.
 */
import type { Activity } from '../types/intervals';

/** Key of the list in `profiles.rider_settings`, or in the record kept on the device. */
export const HIDDEN_ACTIVITIES_FIELD = 'hidden_activities';

/** The ids saved in `stored` (the account's rider settings, or the device record). */
export function readHiddenIds(stored: unknown): string[] {
  if (!stored || typeof stored !== 'object') return [];
  const list = (stored as Record<string, unknown>)[HIDDEN_ACTIVITIES_FIELD];
  return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
}

/** Every id a ride is known by: its own and those of the copies merged into it. */
export function idsOfActivity(activity: Activity): string[] {
  const ids = [String(activity.id), ...(activity.records ?? []).map((r) => String(r.id))];
  return [...new Set(ids)];
}

/** The list with `activity` added. */
export function withHidden(ids: readonly string[], activity: Activity): string[] {
  return [...new Set([...ids, ...idsOfActivity(activity)])];
}

export function isHiddenActivity(activity: Activity, hidden: ReadonlySet<string>): boolean {
  if (hidden.size === 0) return false;
  return idsOfActivity(activity).some((id) => hidden.has(id));
}

/** `activities` without the hidden ones; the same array when nothing is hidden. */
export function withoutHidden<T extends Activity>(activities: T[], hidden: ReadonlySet<string>): T[] {
  if (hidden.size === 0) return activities;
  const kept = activities.filter((act) => !isHiddenActivity(act, hidden));
  return kept.length === activities.length ? activities : kept;
}
