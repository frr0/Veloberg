import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLang } from '../../i18n';
import { filterByRange, progressionLabel, rangeBounds, weeksOfRange, yearsOf } from '../chartRange';

const TODAY = '2026-12-04';

describe('rangeBounds', () => {
  it('counts the last days including today', () => {
    expect(rangeBounds({ kind: 'last', days: 7 }, TODAY)).toEqual({ from: '2026-11-28', to: TODAY });
  });

  it('covers a whole calendar year', () => {
    expect(rangeBounds({ kind: 'year', year: 2024 }, TODAY)).toEqual({ from: '2024-01-01', to: '2024-12-31' });
  });

  it('puts a custom range picked backwards the right way round', () => {
    expect(rangeBounds({ kind: 'custom', from: '2025-06-30', to: '2025-03-01' }, TODAY)).toEqual({
      from: '2025-03-01',
      to: '2025-06-30',
    });
  });

  it('has no bounds for everything', () => {
    expect(rangeBounds({ kind: 'all' }, TODAY)).toEqual({ from: null, to: null });
  });
});

describe('filterByRange', () => {
  const rows = ['2024-12-09T09:19:59', '2025-01-01', '2025-12-31', '2026-12-04'].map((d) => ({ d }));

  it('keeps the days of a year, date-times included', () => {
    expect(filterByRange(rows, (r) => r.d, { kind: 'year', year: 2025 }, TODAY).map((r) => r.d)).toEqual([
      '2025-01-01',
      '2025-12-31',
    ]);
    expect(filterByRange(rows, (r) => r.d, { kind: 'year', year: 2024 }, TODAY)).toHaveLength(1);
  });

  it('keeps both ends of a custom range', () => {
    const picked = filterByRange(rows, (r) => r.d, { kind: 'custom', from: '2024-12-09', to: '2025-01-01' }, TODAY);
    expect(picked).toHaveLength(2);
  });
});

describe('yearsOf', () => {
  it('lists the years with data, newest first', () => {
    expect(yearsOf(['2024-12-09', '2026-01-01', '2024-01-01', null, undefined])).toEqual([2026, 2024]);
  });
});

describe('weeksOfRange', () => {
  it('lists the Mondays of a year, up to today for the current one', () => {
    const weeks = weeksOfRange({ kind: 'year', year: 2026 }, { today: TODAY });
    expect(weeks[0]).toBe('2025-12-29');
    expect(weeks[weeks.length - 1]).toBe('2026-11-30');
  });

  it('starts everything at the first day with data', () => {
    const weeks = weeksOfRange({ kind: 'all' }, { today: TODAY, firstDay: '2026-11-18' });
    expect(weeks).toEqual(['2026-11-16', '2026-11-23', '2026-11-30']);
  });

  it('keeps only the newest weeks over the cap', () => {
    expect(weeksOfRange({ kind: 'all' }, { today: TODAY, firstDay: '2018-06-27', maxWeeks: 10 })).toHaveLength(10);
  });
});

describe('progressionLabel', () => {
  beforeEach(() => setLang('en'));
  afterEach(() => setLang('en'));

  it('names the last days of the range', () => {
    expect(progressionLabel({ kind: 'last', days: 90 })).toBe('90D Progression');
  });

  it('names the year of the range', () => {
    expect(progressionLabel({ kind: 'year', year: 2025 })).toBe('2025 Progression');
  });

  it('has no period for everything or a custom range', () => {
    expect(progressionLabel({ kind: 'all' })).toBe('Progression');
    expect(progressionLabel({ kind: 'custom', from: '2025-03-01', to: '2025-06-30' })).toBe('Progression');
  });

  it('is translated in Italian', () => {
    setLang('it');
    expect(progressionLabel({ kind: 'last', days: 90 })).toBe('Progressione 90 giorni');
    expect(progressionLabel({ kind: 'year', year: 2025 })).toBe('Progressione 2025');
  });

  it('never prints an object', () => {
    for (const range of [{ kind: 'last', days: 14 }, { kind: 'all' }] as const) {
      expect(progressionLabel(range)).not.toContain('[object');
    }
  });
});
