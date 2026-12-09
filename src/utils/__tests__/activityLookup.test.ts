import { describe, expect, it } from 'vitest';
import type { Activity } from '../../types/intervals';
import { activityToOpen, findActivity } from '../activityLookup';

const ride = (fields: Partial<Activity> & { id: string }): Activity =>
  ({ name: 'Ride', type: 'Ride', start_date_local: '2026-11-20T08:00:00', ...fields }) as Activity;

// A Strava ride that Intervals.icu also has: the merged activity keeps both records.
const merged = ride({
  id: 'strava-123',
  name: 'Morning loop',
  records: [
    { source: 'strava', id: 'strava-123' },
    { source: 'intervals', id: 'i456' },
  ],
} as Partial<Activity> & { id: string });
const plain = ride({ id: 'i789', name: 'Evening spin' });
const ACTIVITIES = [merged, plain];

describe('findActivity', () => {
  it('finds an activity by its own id', () => {
    expect(findActivity(ACTIVITIES, 'i789')).toBe(plain);
    expect(findActivity(ACTIVITIES, 'strava-123')).toBe(merged);
  });

  it("finds an activity by a merged record's id", () => {
    expect(findActivity(ACTIVITIES, 'i456')).toBe(merged);
  });

  it('returns null for an unknown, null or undefined id', () => {
    expect(findActivity(ACTIVITIES, 'nope')).toBeNull();
    expect(findActivity(ACTIVITIES, null)).toBeNull();
    expect(findActivity(ACTIVITIES, undefined)).toBeNull();
    expect(findActivity(ACTIVITIES, '')).toBeNull();
  });

  it('returns null in an empty list', () => {
    expect(findActivity([], 'i789')).toBeNull();
  });
});

describe('activityToOpen', () => {
  it('returns the loaded activity when there is one', () => {
    expect(activityToOpen(ACTIVITIES, 'i456')).toBe(merged);
  });

  it('otherwise returns a bare record with that id', () => {
    expect(activityToOpen(ACTIVITIES, 'i999')).toEqual({ id: 'i999', name: '', type: 'Ride', start_date_local: '' });
  });
});
