import { beforeEach, describe, expect, it } from 'vitest';
import { calendarState, focusCalendarWorkout } from '../calendarFocus';

const INITIAL = { cursor: null, selected: null, mode: 'month', expandedId: null, scrollToId: null } as const;

describe('focusCalendarWorkout', () => {
  beforeEach(() => {
    Object.assign(calendarState, INITIAL);
  });

  it('starts on no month, no day, the month view and nothing open', () => {
    expect(calendarState).toEqual(INITIAL);
  });

  it('opens the month view on that day with that workout open and scrolled to', () => {
    focusCalendarWorkout('2026-12-15', 'evt-42');
    expect(calendarState).toEqual({
      cursor: { year: 2026, month: 11 },
      selected: '2026-12-15',
      mode: 'month',
      expandedId: 'evt-42',
      scrollToId: 'evt-42',
    });
  });

  it('counts months from zero, January included', () => {
    focusCalendarWorkout('2027-01-04', 'evt-1');
    expect(calendarState.cursor).toEqual({ year: 2027, month: 0 });
  });

  it('switches back from the list view', () => {
    calendarState.mode = 'list';
    focusCalendarWorkout('2026-12-15', 'evt-42');
    expect(calendarState.mode).toBe('month');
  });
});
