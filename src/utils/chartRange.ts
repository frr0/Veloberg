import { t } from '../i18n';

/**
 * Time range of a chart: the last days or weeks, everything, a calendar year,
 * or two days the user picks. Days are local ISO days (YYYY-MM-DD).
 */
export type ChartRange =
  | { kind: 'last'; days: number }
  | { kind: 'all' }
  | { kind: 'year'; year: number }
  | { kind: 'custom'; from: string; to: string };

/** First and last day of a range, both included; null means no bound. */
export interface RangeBounds {
  from: string | null;
  to: string | null;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const shiftDays = (day: string, delta: number): string => {
  const [y, m, d] = day.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d + delta));
};

export function rangeBounds(range: ChartRange, today: string = isoDay(new Date())): RangeBounds {
  switch (range.kind) {
    case 'last':
      return { from: shiftDays(today, -(range.days - 1)), to: today };
    case 'all':
      return { from: null, to: null };
    case 'year':
      return { from: `${range.year}-01-01`, to: `${range.year}-12-31` };
    case 'custom': {
      // Picked the wrong way round: the earlier day is the start.
      const [from, to] = range.from <= range.to ? [range.from, range.to] : [range.to, range.from];
      return { from, to };
    }
  }
}

/** Label of the change over a range: "90D Progression", "2025 Progression", or "Progression" without a fixed period. */
export function progressionLabel(range: ChartRange): string {
  switch (range.kind) {
    case 'last':
      return t('{days}D Progression', { days: range.days });
    case 'year':
      return t('{year} Progression', { year: range.year });
    default:
      return t('Progression');
  }
}

/** Whether `day` (or the day part of a date-time) falls in the bounds. */
export function inBounds(day: string | undefined | null, bounds: RangeBounds): boolean {
  if (!day) return false;
  const d = day.slice(0, 10);
  if (bounds.from && d < bounds.from) return false;
  if (bounds.to && d > bounds.to) return false;
  return true;
}

/** The items whose day falls in the range. */
export function filterByRange<T>(
  items: readonly T[],
  dayOf: (item: T) => string | undefined | null,
  range: ChartRange,
  today?: string
): T[] {
  const bounds = rangeBounds(range, today);
  if (!bounds.from && !bounds.to) return [...items];
  return items.filter((item) => inBounds(dayOf(item), bounds));
}

/** The calendar years with data, newest first. */
export function yearsOf(days: Iterable<string | undefined | null>): number[] {
  const years = new Set<number>();
  for (const day of days) {
    const y = Number(day?.slice(0, 4));
    if (Number.isInteger(y) && y > 1990) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}

/** Monday of the week of `day`. */
function mondayOf(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const offset = (date.getDay() + 6) % 7;
  return isoDay(new Date(y, m - 1, d - offset));
}

/**
 * Mondays of the weeks a range covers, oldest first. `all` needs the first day
 * with data (`firstDay`); without it, the last 52 weeks. At most `maxWeeks`
 * (the newest ones), so a range of many years stays readable.
 */
export function weeksOfRange(
  range: ChartRange,
  options: { today?: string; firstDay?: string | null; maxWeeks?: number } = {}
): string[] {
  const today = options.today ?? isoDay(new Date());
  const bounds = rangeBounds(range, today);
  const to = bounds.to && bounds.to < today ? bounds.to : today;
  const from = bounds.from ?? options.firstDay ?? shiftDays(today, -7 * 51);
  if (from > to) return [];
  const weeks: string[] = [];
  for (let monday = mondayOf(from); monday <= to; monday = shiftDays(monday, 7)) weeks.push(monday);
  const max = options.maxWeeks ?? 520;
  return weeks.length > max ? weeks.slice(-max) : weeks;
}

/** Same range? (to keep a picked range when the options are rebuilt) */
export function sameRange(a: ChartRange, b: ChartRange): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
