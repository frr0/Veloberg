import { describe, expect, it } from 'vitest';
import { readHiddenIds, withHidden, withoutHidden } from '../hiddenActivities';
import type { Activity } from '../../types/intervals';

const act = (id: string, records?: Array<{ source: string; id: string }>) =>
  ({ id, name: id, type: 'Ride', start_date_local: '2026-12-01T10:00:00', records } as Activity);

describe('hidden activities', () => {
  it('reads only string ids', () => {
    expect(readHiddenIds(null)).toEqual([]);
    expect(readHiddenIds({ hidden_activities: ['i1', 3, '', 's2'] })).toEqual(['i1', 's2']);
  });

  it('hides a ride by any of its merged ids', () => {
    const merged = act('i1', [{ source: 'intervals', id: 'i1' }, { source: 'strava', id: 's9' }]);
    const ids = withHidden([], merged);
    expect(ids).toEqual(['i1', 's9']);
    // The Strava copy alone, e.g. after Intervals.icu is disconnected, stays hidden too.
    expect(withoutHidden([act('s9'), act('x')], new Set(ids)).map((a) => a.id)).toEqual(['x']);
  });

  it('returns the same list when nothing is hidden', () => {
    const list = [act('a')];
    expect(withoutHidden(list, new Set())).toBe(list);
    expect(withoutHidden(list, new Set(['b']))).toBe(list);
  });
});
