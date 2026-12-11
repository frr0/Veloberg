import { CalendarDays, ChevronDown, Loader2, Mountain, Route, Trophy } from 'lucide-react';
import { StravaWaitNote } from './StravaWaitNote';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRiderSettings, useTrainingData } from '../context/AppContext';
import { t } from '../i18n';
import { usePowerCurveFor } from '../hooks/usePowerCurveFor';
import { powerAtSecs } from '../services/intervals/api';
import {
  bestByDistance,
  loadActivityHistory,
  POWER_RECORD_SECS,
  powerCurveIdFor,
  RideBests,
  searchDistanceRecords,
} from '../services/records';
import type { Activity } from '../types/intervals';
import { activityToOpen, findActivity } from '../utils/activityLookup';
import { formatDateShort, formatDistance, formatElevation } from '../utils/formatters';
import { RECORD_DISTANCES_KM, rideTotals } from '../utils/rideRecords';
import { formatLap, useSectionStore } from './SavedSections';
import { StatStrip } from './StatStrip';

const ACCENT = '#F59E0B';
const POWER = '#FC5200';

const speedText = (metres: number, secs: number, useImperial: boolean) => {
  const kmh = (metres / secs) * 3.6;
  return useImperial ? `${(kmh * 0.621371).toFixed(1)} mph` : `${kmh.toFixed(1)} km/h`;
};

/** "Morning ride · 12 Mar 2025": what a record row says about its activity. */
const whereFrom = (activity: Activity) => {
  const date = activity.start_date_local ? formatDateShort(activity.start_date_local) : '';
  const year = activity.start_date_local ? new Date(activity.start_date_local).getFullYear() : null;
  const thisYear = new Date().getFullYear();
  return [activity.name, year && year !== thisYear ? `${date} ${year}` : date].filter(Boolean).join(' · ');
};

const durationLabel = (secs: number) =>
  secs < 60 ? `${secs}s` : secs < 3600 ? `${secs / 60} min` : `${secs / 3600} h`;

const yearOf = (act: Activity) => new Date(act.start_date_local).getFullYear();

const Heading: React.FC<{ children: React.ReactNode; note?: React.ReactNode }> = ({ children, note }) => (
  <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
    <h5 className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{children}</h5>
    {note}
  </div>
);

/**
 * Fitness, Records: power and speed records, longest ride, most climbing and
 * distance, for all time or for one year. Every record opens its activity.
 */
export const RecordsPanel: React.FC<{ onSelectActivity?: (activity: Activity) => void }> = ({ onSelectActivity }) => {
  const { useImperial } = useRiderSettings();
  const { activities } = useTrainingData();
  const { search } = useSectionStore();
  const [history, setHistory] = useState<Activity[] | null>(null);
  const [rides, setRides] = useState<RideBests[]>([]);
  const [progress, setProgress] = useState<{ checked: number; total: number } | null>(null);
  const [done, setDone] = useState(false);
  // null: all time.
  const [year, setYear] = useState<number | null>(null);
  const power = usePowerCurveFor(powerCurveIdFor(year));

  useEffect(() => {
    let cancelled = false;
    setHistory(null);
    // loadActivityHistory never rejects: storage and network failures are caught inside.
    void loadActivityHistory(activities, search).then((list) => !cancelled && setHistory(list));
    return () => {
      cancelled = true;
    };
  }, [activities, search]);

  useEffect(() => {
    if (!history) return;
    const controller = new AbortController();
    setDone(false);
    searchDistanceRecords(
      history,
      search,
      (found, checked, total) => {
        setRides(found);
        setProgress({ checked, total });
      },
      controller.signal
    )
      .catch((err) => console.warn('Could not compute the speed records:', err))
      .finally(() => {
        if (!controller.signal.aborted) setDone(true);
      });
    return () => controller.abort();
  }, [history, search]);

  const all = history ?? activities;
  const allTotals = useMemo(() => rideTotals(all), [all]);
  const years = allTotals.years.map((y) => y.year);
  const inYear = useCallback((act: Activity) => year === null || yearOf(act) === year, [year]);
  const totals = useMemo(() => (year === null ? allTotals : rideTotals(all.filter(inYear))), [all, allTotals, year, inYear]);
  const records = useMemo(() => bestByDistance(rides.filter((r) => inYear(r.activity))), [rides, inYear]);
  const byKm = new Map(records.map((r) => [r.km, r]));

  const open = (activity: Activity) => (onSelectActivity ? () => onSelectActivity(activity) : undefined);
  const kmText = (km: number) =>
    useImperial ? `${Math.round(km * 0.621371).toLocaleString()}` : `${Math.round(km).toLocaleString()}`;
  const kmUnit = useImperial ? 'mi' : 'km';
  const periodKm = totals.years.reduce((sum, y) => sum + y.km, 0);
  const periodRides = totals.years.reduce((sum, y) => sum + y.rides, 0);

  const powerRows = power.series
    ? POWER_RECORD_SECS.map((secs) => ({ secs, reading: powerAtSecs(power.series!.samples, secs) })).filter(
        (r) => r.reading !== null
      )
    : [];

  return (
    <div className="py-2 space-y-7">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] mb-1" style={{ color: ACCENT }}>
            {t('Records')}
          </h4>
          <p className="text-xs text-v-muted">{t('Your best rides. Click a record to open its activity.')}</p>
        </div>
        <label className="relative flex items-center">
          <CalendarDays className="absolute left-3 w-3.5 h-3.5 pointer-events-none" style={{ color: ACCENT }} />
          <select
            value={year ?? 'all'}
            onChange={(e) => setYear(e.target.value === 'all' ? null : Number(e.target.value))}
            aria-label={t('Period')}
            className="appearance-none pl-8 pr-8 py-1.5 rounded-full border border-white/10 bg-v-panel hover:border-white/25 text-xs font-bold text-white outline-none focus:border-v-amber/60 cursor-pointer"
          >
            <option value="all">{t('All time')}</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <ChevronDown className="absolute right-2.5 w-4 h-4 text-slate-400 pointer-events-none" />
        </label>
      </div>

      <StatStrip
        wide
        items={[
          {
            key: 'longest',
            label: t('Longest ride'),
            value: totals.longest ? formatDistance(totals.longest.distance, useImperial) : '--',
            sub: totals.longest ? whereFrom(totals.longest) : t('No data'),
            icon: <Route className="w-4 h-4" />,
            color: '#38BDF8',
            onClick: totals.longest ? open(totals.longest) : undefined,
          },
          {
            key: 'climb',
            label: t('Most climbing'),
            value: totals.mostClimbing ? formatElevation(totals.mostClimbing.total_elevation_gain, useImperial) : '--',
            valueColor: '#6DD58C',
            sub: totals.mostClimbing ? whereFrom(totals.mostClimbing) : t('No data'),
            icon: <Mountain className="w-4 h-4" />,
            color: '#6DD58C',
            onClick: totals.mostClimbing ? open(totals.mostClimbing) : undefined,
          },
          {
            key: 'distance',
            label: year === null ? t('Total distance') : t('Distance in {year}', { year }),
            value: kmText(periodKm),
            unit: kmUnit,
            sub: t('{n} rides', { n: periodRides }),
            icon: <Trophy className="w-4 h-4" />,
            color: ACCENT,
          },
        ]}
      />

      <div>
        <Heading
          note={
            power.loading ? (
              <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {t('Loading...')}
              </span>
            ) : undefined
          }
        >
          {t('Power records')}
        </Heading>
        {!power.loading && powerRows.length === 0 ? (
          <p className="text-xs text-slate-500">
            {power.failed
              ? t('Intervals.icu did not send the power records. Try again later.')
              : t('No power data in this period.')}
          </p>
        ) : (
          <StatStrip
            wide
            items={powerRows.map(({ secs, reading }) => {
              const source = reading!.activityId ? findActivity(all, reading!.activityId) : null;
              const wkg = reading!.wkg !== null ? `${reading!.interpolated ? '~' : ''}${reading!.wkg.toFixed(1)} W/kg` : '';
              return {
                key: `p${secs}`,
                label: durationLabel(secs),
                value: `${reading!.interpolated ? '~' : ''}${reading!.watts}`,
                unit: 'W',
                sub: [wkg, source ? whereFrom(source) : null].filter(Boolean).join(' · ') || undefined,
                color: POWER,
                onClick:
                  reading!.activityId && onSelectActivity
                    ? () => onSelectActivity(activityToOpen(all, reading!.activityId!))
                    : undefined,
              };
            })}
          />
        )}
      </div>

      <div>
        <Heading
          note={
            !done && progress && progress.total > 0 ? (
              <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {t('Reading your rides')} {progress.checked}/{progress.total}
              </span>
            ) : undefined
          }
        >
          {t('Best times by distance')}
        </Heading>
        {!done && <StravaWaitNote className="-mt-2 mb-3" />}
        {done && records.length === 0 ? (
          <p className="text-xs text-slate-500">
            {t('No records yet. Only outdoor rides with a recorded GPS track count.')}
          </p>
        ) : (
          <StatStrip
            wide
            items={RECORD_DISTANCES_KM.filter((km) => byKm.has(km) || !done).map((km) => {
              const record = byKm.get(km);
              return {
                key: `d${km}`,
                label: useImperial ? `${(km * 0.621371).toFixed(1)} mi` : `${km} km`,
                value: record ? formatLap(record.secs) : '--',
                sub: record
                  ? `${speedText(km * 1000, record.secs, useImperial)} · ${whereFrom(record.activity)}`
                  : t('Searching...'),
                color: ACCENT,
                onClick: record ? open(record.activity) : undefined,
              };
            })}
          />
        )}
      </div>

      {year === null && allTotals.years.length > 0 && (
        <div>
          <Heading>{t('Distance per year')}</Heading>
          <StatStrip
            items={allTotals.years.map((y) => ({
              key: `y${y.year}`,
              label: String(y.year),
              value: kmText(y.km),
              unit: kmUnit,
              sub: t('{n} rides', { n: y.rides }),
              color: y.year === new Date().getFullYear() ? ACCENT : '#64748B',
              onClick: () => setYear(y.year),
            }))}
          />
        </div>
      )}
    </div>
  );
};
