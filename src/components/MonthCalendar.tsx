import { Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, X } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useTrainingData } from '../context/AppContext';
import { useActivityHistory } from '../hooks/useActivityHistory';
import { getLocale, t } from '../i18n';
import type { Activity, CalendarEvent } from '../types/intervals';
import {
  activityLoad,
  calendarEntries,
  DayEntry,
  entryLoad,
  isoDay,
  LoadThresholds,
  LOAD_BANDS,
  loadColor,
  monthWeeks,
  PLANNED_COLOR,
} from '../utils/calendarMonth';
import { calendarState } from '../utils/calendarFocus';
import { MonthPicker } from './MonthPicker';
import { formatDuration } from '../utils/formatters';

interface MonthCalendarProps {
  onSelectActivity?: (activity: Activity) => void;
  /** A planned session of the selected day, drawn as in the list (tap to open its steps). */
  renderPlanned: (event: CalendarEvent) => React.ReactNode;
  /** The planned workout open in the day list, and how to open or close one. */
  openEventId: string | null;
  onToggleEvent: (id: string) => void;
}

/**
 * The shape tells the state, the colour the load:
 * filled = done, filled with a tick = done as planned,
 * neutral ring = planned, neutral cross = planned but not done.
 */
const Dot: React.FC<{ entry: DayEntry; th: LoadThresholds; size?: string }> = ({ entry, th, size = 'w-3 h-3' }) => {
  if (entry.kind === 'activity') {
    const color = loadColor(entryLoad(entry, th));
    return (
      <span
        className={`${size} rounded-full shrink-0 flex items-center justify-center`}
        style={{ backgroundColor: color }}
      >
        {entry.planned && <Check className="w-[75%] h-[75%] text-ink" strokeWidth={4} />}
      </span>
    );
  }
  if (entry.missed) {
    return <X className={`${size} shrink-0`} style={{ color: PLANNED_COLOR }} strokeWidth={4} />;
  }
  return <span className={`${size} rounded-full shrink-0 border-2`} style={{ borderColor: PLANNED_COLOR }} />;
};

const SAMPLE_RIDE = { id: 'sample', name: '', type: 'Ride', start_date_local: '', icu_training_load: 70 };
const SAMPLE_PLAN: CalendarEvent = { id: 'sample', name: '', start_date_local: '' };
const STATE_LEGEND: Array<{ entry: DayEntry; label: string }> = [
  { entry: { kind: 'activity', activity: SAMPLE_RIDE }, label: 'Done, not planned' },
  { entry: { kind: 'activity', activity: SAMPLE_RIDE, planned: SAMPLE_PLAN }, label: 'Done as planned' },
  { entry: { kind: 'planned', event: SAMPLE_PLAN, missed: false }, label: 'Planned, to do' },
  { entry: { kind: 'planned', event: SAMPLE_PLAN, missed: true }, label: 'Planned, not done' },
];

const entryName = (entry: DayEntry) =>
  entry.kind === 'activity' ? entry.activity.name || entry.activity.type : entry.event.name;


/** One month: past activities as dots coloured by load, planned workouts in a neutral colour. */
export const MonthCalendar: React.FC<MonthCalendarProps> = ({ onSelectActivity, renderPlanned, openEventId, onToggleEvent }) => {
  const { events, athlete } = useTrainingData();
  const th = useMemo<LoadThresholds>(() => {
    const ride = athlete?.sportSettings?.find((ss) => ss.types?.some((ty) => /ride/i.test(ty)));
    return {
      ftp: athlete?.ftp,
      lthr: ride?.lthr,
      maxHR: athlete?.maxHR ?? ride?.max_hr,
    };
  }, [athlete]);
  const { activities } = useActivityHistory();
  const now = new Date();
  const today = isoDay(now);
  // Kept while an activity opened from here is shown, so Back returns to the same day.
  const [cursor, setCursorState] = useState(() => calendarState.cursor ?? { year: now.getFullYear(), month: now.getMonth() });
  const [selected, setSelectedState] = useState<string | null>(() =>
    calendarState.cursor ? calendarState.selected : today
  );
  const setCursor: typeof setCursorState = (next) =>
    setCursorState((prev) => {
      const value = typeof next === 'function' ? next(prev) : next;
      calendarState.cursor = value;
      return value;
    });
  const setSelected: typeof setSelectedState = (next) =>
    setSelectedState((prev) => {
      const value = typeof next === 'function' ? next(prev) : next;
      calendarState.selected = value;
      return value;
    });
  // Plans are loaded from this day on: before it, a ride without one may still have had one.
  const plansFrom = useMemo(
    () => events.reduce<string | null>((min, ev) => {
      const d = (ev.start_date_local || '').split('T')[0];
      return d && (min === null || d < min) ? d : min;
    }, null),
    [events]
  );

  // Months with activities (a dot in the month picker) and the first year to go back to.
  const { activeMonths, firstYear } = useMemo(() => {
    const months = new Set<string>();
    let first = now.getFullYear();
    for (const act of activities) {
      const d = act.start_date_local || '';
      if (d.length < 7) continue;
      months.add(d.slice(0, 7));
      first = Math.min(first, Number(d.slice(0, 4)));
    }
    return { activeMonths: months, firstYear: first };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activities]);

  const weeks = useMemo(() => monthWeeks(cursor.year, cursor.month), [cursor]);
  const byDay = useMemo(
    () => calendarEntries(activities, events, weeks.flat(), today),
    [activities, events, weeks, today]
  );
  const monthPrefix = `${cursor.year}-${String(cursor.month + 1).padStart(2, '0')}`;

  const shift = (delta: number) => {
    setCursor(({ year, month }) => {
      const d = new Date(year, month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
    setSelected(null);
  };
  const goToday = () => {
    setCursor({ year: now.getFullYear(), month: now.getMonth() });
    setSelected(today);
  };

  const monthDays = weeks.flat().filter((d) => d.startsWith(monthPrefix));
  const done = monthDays.flatMap((d) => byDay.get(d) ?? []).filter((e) => e.kind === 'activity');
  const monthLoad = done.reduce((a, e) => a + entryLoad(e, th), 0);
  const plannedAhead = monthDays
    .filter((d) => d >= today)
    .flatMap((d) => byDay.get(d) ?? [])
    .filter((e) => e.kind === 'planned').length;

  const picked = selected ? byDay.get(selected) ?? [] : [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => shift(-1)}
            aria-label={t('Previous month')}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <h4>
            <MonthPicker
              value={cursor}
              onChange={(next) => {
                setCursor(next);
                setSelected(null);
              }}
              minYear={firstYear}
              maxYear={now.getFullYear() + 1}
              activeMonths={activeMonths}
            />
          </h4>
          <button
            type="button"
            onClick={() => shift(1)}
            aria-label={t('Next month')}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="ml-1 px-3 py-1 rounded-full border border-white/15 text-xs font-bold text-slate-300 hover:text-white"
          >
            {t('Today')}
          </button>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-400">
          <span>
            {t('Activities')} <span className="font-mono font-bold text-white">{done.length}</span>
          </span>
          <span>
            {t('Load')} <span className="font-mono font-bold text-[#FC5200]">{monthLoad}</span>
          </span>
          {plannedAhead > 0 && (
            <span>
              {t('Planned')} <span className="font-mono font-bold text-white">{plannedAhead}</span>
            </span>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-white/10 overflow-hidden">
        <div className="grid grid-cols-7 sm:grid-cols-[repeat(7,minmax(0,1fr))_4rem] bg-white/[0.03] text-[10px] font-bold uppercase tracking-wider text-slate-500">
          {weeks[0].map((d) => (
            <div key={d} className="px-2 py-1.5 text-center sm:text-left">
              {new Date(`${d}T00:00:00`).toLocaleDateString(getLocale(), { weekday: 'short' })}
            </div>
          ))}
          <div className="hidden sm:block px-2 py-1.5 text-right">{t('Load')}</div>
        </div>
        {weeks.map((week) => {
          const weekLoad = week
            .flatMap((d) => byDay.get(d) ?? [])
            .filter((e) => e.kind === 'activity')
            .reduce((a, e) => a + entryLoad(e, th), 0);
          return (
            <div
              key={week[0]}
              className="grid grid-cols-7 sm:grid-cols-[repeat(7,minmax(0,1fr))_4rem] border-t border-white/10"
            >
              {week.map((day) => {
                const entries = byDay.get(day) ?? [];
                const inMonth = day.startsWith(monthPrefix);
                const isToday = day === today;
                const isSelected = day === selected;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => setSelected((s) => (s === day ? null : day))}
                    className={`relative min-h-[3.75rem] sm:min-h-[6rem] p-1.5 sm:p-2 text-left border-l border-white/5 first:border-l-0 transition-colors flex flex-col gap-1 ${
                      isSelected ? 'bg-v-mint/10' : 'hover:bg-white/[0.04]'
                    } ${inMonth ? '' : 'opacity-35'}`}
                  >
                    <span
                      className={`text-[11px] font-bold leading-none w-5 h-5 flex items-center justify-center rounded-full ${
                        isToday ? 'bg-v-mint text-v-on-mint' : 'text-slate-300'
                      }`}
                    >
                      {Number(day.slice(8))}
                    </span>
                    {/* Phone: dots only. Wider screens: one line per session. */}
                    <span className="flex flex-wrap gap-1 sm:hidden">
                      {entries.map((e, i) => (
                        <Dot key={i} entry={e} th={th} size="w-2.5 h-2.5" />
                      ))}
                    </span>
                    <span className="hidden sm:flex flex-col gap-0.5 min-w-0 w-full">
                      {entries.slice(0, 3).map((e, i) => (
                        <span key={i} className="flex items-center gap-1.5 min-w-0 text-[11px]">
                          <Dot entry={e} th={th} />
                          <span
                            className={`truncate ${
                              e.kind === 'activity' ? 'text-slate-200' : 'text-slate-400'
                            } ${e.kind === 'planned' && e.missed ? 'line-through' : ''}`}
                          >
                            {entryName(e)}
                          </span>
                        </span>
                      ))}
                      {entries.length > 3 && (
                        <span className="text-[10px] text-slate-500">+{entries.length - 3}</span>
                      )}
                    </span>
                  </button>
                );
              })}
              <div className="hidden sm:flex items-start justify-end p-2 border-l border-white/10 text-[11px] font-mono font-bold text-slate-400">
                {weekLoad > 0 ? weekLoad : ''}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap text-[10px] text-slate-400">
        <span className="font-bold uppercase tracking-wider">{t('Load (TSS)')}</span>
        {LOAD_BANDS.map((band, i) => {
          const from = i === 0 ? 0 : LOAD_BANDS[i - 1].max;
          return (
            <span key={band.color} className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: band.color }} />
              {band.max === Infinity ? `${from}+` : `${from}–${band.max}`}
            </span>
          );
        })}
      </div>
      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap text-[10px] text-slate-400">
        <span className="font-bold uppercase tracking-wider">{t('State')}</span>
        {STATE_LEGEND.map(({ entry, label }) => (
          <span key={label} className="inline-flex items-center gap-1">
            <Dot entry={entry} th={{}} size="w-2.5 h-2.5" />
            {t(label)}
          </span>
        ))}
      </div>

      {selected && (
        <div className="pl-3 border-l-2 border-v-mint space-y-2 animate-fadeIn">
          <div className="text-sm font-bold text-white capitalize">
            {new Date(`${selected}T00:00:00`).toLocaleDateString(getLocale(), {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            })}
          </div>
          {picked.length === 0 ? (
            selected < today && <p className="text-xs text-slate-500">{t('Rest day')}</p>
          ) : (
            picked.map((e, i) => {
              const load = entryLoad(e, th);
              if (e.kind === 'activity') {
                const a = e.activity;
                const planned = e.planned;
                const plannedOpen = planned !== undefined && openEventId === String(planned.id);
                return (
                  <div key={i}>
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <button
                        type="button"
                        disabled={!onSelectActivity}
                        onClick={() => onSelectActivity?.(a)}
                        className="flex items-center gap-2 min-w-0 text-left group disabled:cursor-default"
                      >
                        <Dot entry={e} th={th} />
                        <span className="min-w-0">
                          <span className="block font-bold text-v-sky group-hover:underline group-disabled:no-underline group-disabled:text-slate-200 truncate">
                            {a.name || a.type}
                          </span>
                          {e.planned ? null : plansFrom !== null && selected >= plansFrom ? (
                            <span className="text-slate-500">{t('Done, not planned')}</span>
                          ) : null}
                        </span>
                      </button>
                      <span className="flex items-center gap-3 shrink-0 font-mono text-slate-400">
                        {a.moving_time ? (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {formatDuration(a.moving_time)}
                          </span>
                        ) : null}
                        {load > 0 && (
                          <span
                            className="font-bold"
                            style={{ color: loadColor(load) }}
                            title={activityLoad(a, th).source === 'hr' ? t('Estimated from heart rate') : undefined}
                          >
                            {activityLoad(a, th).source === 'given' ? '' : '~'}
                            {load} {activityLoad(a, th).source === 'hr' ? 'hrTSS' : 'TSS'}
                          </span>
                        )}
                      </span>
                    </div>
                    {planned && (
                      <button
                        type="button"
                        onClick={() => onToggleEvent(String(planned.id))}
                        aria-expanded={plannedOpen}
                        className="ml-5 mt-0.5 flex items-center gap-1 text-xs text-v-mint hover:underline text-left"
                      >
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        {t('Done as planned: {name}', { name: planned.name })}
                        {plannedOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    )}
                    {plannedOpen && planned && <div className="ml-5">{renderPlanned(planned)}</div>}
                  </div>
                );
              }
              return <React.Fragment key={i}>{renderPlanned(e.event)}</React.Fragment>;
            })
          )}
        </div>
      )}
    </div>
  );
};
