import {
  Activity as PulseIcon,
  Calendar,
  ChevronRight,
  Clock,
  Droplet,
  Flame,
  Footprints,
  Gauge,
  Heart,
  HeartPulse,
  Mountain,
  Moon,
  Percent,
  Route,
  Scale,
  TrendingUp,
  Wind,
  Zap,
} from 'lucide-react';
import { profileValues } from '../../utils/athleteProfile';
import React, { useMemo, useState } from 'react';
import { resolveCalendarWorkout } from '../WorkoutDetailPanel';
import { MiniWorkoutSparkline } from '../WorkoutSparkline';
import { focusCalendarWorkout } from '../../utils/calendarFocus';
import { isoDay, isSession } from '../../utils/calendarMonth';
import { activityToOpen } from '../../utils/activityLookup';
import { useAuth, useRiderSettings, useConnections, useTrainingData } from '../../context/AppContext';
import { Activity, CalendarEvent, Wellness } from '../../types/intervals';
import {
  formatDistance,
  formatDuration,
  formatDateShort,
  formatElevation,
  getFormStatus,
} from '../../utils/formatters';
import { ActivityCard } from '../ActivityCard';
import { StatRow } from '../StatRow';
import { RecoveryRing } from '../RecoveryRing';
import { WeeklyLoadBar } from '../WeeklyLoadBar';
import { HrvStatusBlock, PowerLevelsRadar, RecoveryTime, TrainingStatusBlock } from '../StatusPanels';
import { AnalyticsTab } from './FitnessView';
import { useIsMobile } from '../../hooks/useIsMobile';
import { powerAtSecs } from '../../services/intervals/api';

import { LOAD_COLORS } from '../../utils/loadColors';
import { t, getLang } from '../../i18n';
interface DashboardViewProps {
  onSelectActivity?: (activity: Activity) => void;
  onNavigateTab: (tab: any) => void;
  onNavigateAnalytics?: (tab: AnalyticsTab) => void;
  onOpenBluetooth?: () => void;
  /** Loads a planned session into the Studio (same path as the Plan page). */
  onRideWorkout?: (event: CalendarEvent) => void;
}

/** The Fitness chart each extra biometric row opens. */
const BIOMETRIC_TAB: Record<string, AnalyticsTab> = {
  eftp: 'power',
  sleepingHr: 'sleep',
  weight: 'weight',
  bodyFat: 'weight',
  spO2: 'spo2',
  respiration: 'respiration',
  pressure: 'pressure',
  steps: 'steps',
};

/** Period of the Today volume block (30 or 7 days), kept on the device. */
const VOLUME_DAYS_KEY = 'velopulse_volume_days';

export const DashboardView: React.FC<DashboardViewProps> = ({
  onSelectActivity,
  onNavigateTab,
  onNavigateAnalytics,
  onRideWorkout,
}) => {
  const { isSupabaseMode, credentials } = useAuth();
  const { useImperial } = useRiderSettings();
  const { providerConnections } = useConnections();
  const { athlete, latestWellness, activities, wellness, events, recoveryScore, powerCurve } = useTrainingData();

  const ctl = typeof latestWellness?.ctl === 'number' ? latestWellness.ctl : null;
  const atl = typeof latestWellness?.atl === 'number' ? latestWellness.atl : null;
  const tsb =
    typeof latestWellness?.tsb === 'number'
      ? latestWellness.tsb
      : ctl !== null && atl !== null
      ? ctl - atl
      : null;
  const formStatus = tsb !== null ? getFormStatus(tsb) : null;

  const profile = useMemo(() => profileValues(athlete, wellness), [athlete, wellness]);
  const rhrValue = latestWellness?.restingHR ?? profile.restingHR;
  // The last VO2 max measured, until a new one arrives.
  const vo2Value = profile.vo2max?.value ?? null;

  const todayStr = isoDay(new Date());
  const todayEvent = events.find(
    (e) => isSession(e) && e.start_date_local && e.start_date_local.startsWith(todayStr)
  );
  const ftp = athlete?.ftp && athlete.ftp > 0 ? Math.round(athlete.ftp) : 250;
  // A tiny profile of today's workout; the whole workout is in the calendar.
  const todayWorkout = useMemo(
    () => (todayEvent ? resolveCalendarWorkout(todayEvent, ftp) : null),
    [todayEvent, ftp]
  );
  const openTodayInCalendar = () => {
    if (!todayEvent) return;
    focusCalendarWorkout(todayStr, String(todayEvent.id));
    onNavigateTab('plan');
  };
  // The volume block shows the last 30 or the last 7 days; the choice is kept on this device.
  const [volumeDays, setVolumeDaysState] = useState<30 | 7>(() => {
    try {
      return localStorage.getItem(VOLUME_DAYS_KEY) === '7' ? 7 : 30;
    } catch {
      return 30;
    }
  });
  const setVolumeDays = (days: 30 | 7) => {
    setVolumeDaysState(days);
    try {
      localStorage.setItem(VOLUME_DAYS_KEY, String(days));
    } catch {
      // storage unavailable: kept for this visit only
    }
  };
  // Volume & training summary of the last 30 days, and of the last 7 days within them
  const summary30d = useMemo(() => {
    const now = Date.now();
    const cutoff = now - 30 * 24 * 60 * 60 * 1000;
    const weekCutoff = now - 7 * 24 * 60 * 60 * 1000;
    const month = { count: 0, distance: 0, duration: 0, elevation: 0, load: 0 };
    const week = { count: 0, distance: 0, duration: 0, elevation: 0, load: 0 };

    for (const act of activities) {
      const ts = new Date(act.start_date_local).getTime();
      if (!Number.isFinite(ts) || ts < cutoff) continue;
      const totals = ts >= weekCutoff ? [month, week] : [month];
      for (const sum of totals) {
        sum.count++;
        sum.distance += act.distance || 0;
        sum.duration += act.moving_time || act.elapsed_time || 0;
        sum.elevation += act.total_elevation_gain || 0;
        sum.load += act.icu_training_load || 0;
      }
    }

    return {
      ...month,
      load: Math.round(month.load),
      week: { ...week, load: Math.round(week.load) },
    };
  }, [activities]);

  // Power bests strip (5s, 1m, 5m, 20m, 60m) from Intervals.icu power curve
  const powerBests = useMemo(() => {
    const series = powerCurve.recent ?? powerCurve.season;
    if (!series || series.samples.length === 0) return null;
    const benchmarks = [
      { label: t('5s Sprint'), secs: 5, color: '#FC5200' },
      { label: t('1m Anaerobic'), secs: 60, color: '#F59E0B' },
      { label: t('5m VO2 Max'), secs: 300, color: '#A855F7' },
      { label: t('20m Threshold'), secs: 1200, color: '#00E5A3' },
      { label: t('60m Endurance'), secs: 3600, color: '#38BDF8' },
    ];
    const items = benchmarks.map((b) => ({
      ...b,
      reading: powerAtSecs(series.samples, b.secs),
    }));
    return items.some((i) => i.reading !== null) ? { label: series.label, items } : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- getLang(): recomputed when the language changes
  }, [powerCurve, getLang()]);

  // Further daily biometrics: each one is the latest value recorded in the last
  // two weeks, since devices sync them on different days. Missing ones are left out.
  const extraBiometrics = useMemo(() => {
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const days = [...wellness]
      .filter((w) => {
        const ts = new Date(w.id).getTime();
        return Number.isFinite(ts) && ts >= cutoff;
      })
      .sort((a, b) => (a.id < b.id ? 1 : -1));
    const latest = <T,>(pick: (w: Wellness) => T | null | undefined) => {
      for (const day of days) {
        const value = pick(day);
        if (value !== null && value !== undefined && (typeof value !== 'number' || value > 0)) {
          return { value, day: day.id };
        }
      }
      return null;
    };
    const when = (day: string) => (day === todayStr ? t('Today') : formatDateShort(day));

    const items: {
      key: string;
      label: string;
      value: string;
      unit?: string;
      sub: string;
      icon: React.ReactNode;
      color: string;
    }[] = [];

    const weight = latest((w) => w.weight);
    if (weight) {
      items.push({ key: 'weight', label: t('Weight'), value: weight.value.toFixed(1), unit: 'kg', sub: when(weight.day), icon: <Scale className="w-4 h-4" />, color: '#F59E0B' });
    }
    const bodyFat = latest((w) => w.bodyFat);
    if (bodyFat) {
      items.push({ key: 'bodyFat', label: t('Body fat'), value: bodyFat.value.toFixed(1), unit: '%', sub: when(bodyFat.day), icon: <Percent className="w-4 h-4" />, color: '#FB923C' });
    }
    const spO2 = latest((w) => w.spO2);
    if (spO2) {
      items.push({ key: 'spO2', label: t('SpO2'), value: `${Math.round(spO2.value)}`, unit: '%', sub: when(spO2.day), icon: <Droplet className="w-4 h-4" />, color: '#F43F5E' });
    }
    const respiration = latest((w) => w.respiration);
    if (respiration) {
      items.push({ key: 'respiration', label: t('Respiration'), value: respiration.value.toFixed(1), unit: t('br/min'), sub: when(respiration.day), icon: <Wind className="w-4 h-4" />, color: '#2DD4BF' });
    }
    const pressure = latest((w) => (w.systolic && w.diastolic ? `${w.systolic}/${w.diastolic}` : null));
    if (pressure) {
      items.push({ key: 'pressure', label: t('Blood pressure'), value: pressure.value, unit: 'mmHg', sub: when(pressure.day), icon: <Gauge className="w-4 h-4" />, color: '#E879F9' });
    }
    const sleepingHr = latest((w) => w.avgSleepingHR);
    if (sleepingHr) {
      items.push({ key: 'sleepingHr', label: t('Sleeping HR'), value: `${Math.round(sleepingHr.value)}`, unit: 'bpm', sub: when(sleepingHr.day), icon: <HeartPulse className="w-4 h-4" />, color: '#60A5FA' });
    }
    const steps = latest((w) => w.steps);
    if (steps) {
      items.push({ key: 'steps', label: t('Steps'), value: Math.round(steps.value).toLocaleString(getLang() === 'it' ? 'it-IT' : 'en-US'), sub: when(steps.day), icon: <Footprints className="w-4 h-4" />, color: '#00E5A3' });
    }
    const eftp = latest((w) => w.sportInfo?.find((info) => info.type === 'Ride')?.eftp);
    if (eftp) {
      items.push({ key: 'eftp', label: t('eFTP'), value: `${Math.round(eftp.value)}`, unit: 'W', sub: when(eftp.day), icon: <Zap className="w-4 h-4" />, color: '#FC5200' });
    }
    return items;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- getLang(): recomputed when the language changes
  }, [wellness, todayStr, getLang()]);

  const isAndroidApp = useIsMobile();

  // Fitness, fatigue and form for the phone column.
  const fitnessTriplet = [
    {
      key: 'ctl',
      label: t('Fitness'),
      value: ctl !== null ? `${Math.round(ctl)}` : '--',
      color: LOAD_COLORS.ctl,
      border: `${LOAD_COLORS.ctl}99`,
    },
    {
      key: 'atl',
      label: t('Fatigue'),
      value: atl !== null ? `${Math.round(atl)}` : '--',
      color: LOAD_COLORS.atl,
      border: `${LOAD_COLORS.atl}99`,
    },
    {
      key: 'tsb',
      label: t('Form'),
      value: tsb === null ? '--' : tsb > 0 ? `+${Math.round(tsb)}` : `${Math.round(tsb)}`,
      color: formStatus?.color ?? '#94A3B8',
      border: `${formStatus?.color ?? '#64748B'}85`,
    },
  ];
  // The phone app shows a shorter Today page: volume and power bests live in Fitness.
  const recentActivities = useMemo(
    () => activities.slice(0, isAndroidApp ? 3 : 5),
    [activities, isAndroidApp]
  );
  const ftpWkg =
    athlete?.ftp && athlete?.weight && athlete.weight > 0
      ? (athlete.ftp / athlete.weight).toFixed(2)
      : null;


  // All daily biometrics, one thin row each.
  const goAnalytics = (tab: AnalyticsTab) =>
    onNavigateAnalytics ? onNavigateAnalytics(tab) : onNavigateTab('fitness');
  const wellnessRows = [
    {
      key: 'sleep',
      label: t('Sleep'),
      value: latestWellness?.sleepSecs ? formatDuration(latestWellness.sleepSecs) : '--',
      sub: latestWellness?.sleepScore
        ? t('{n}% Sleep Score', { n: latestWellness.sleepScore })
        : latestWellness?.sleepSecs
        ? t('Recorded')
        : t('No data'),
      icon: <Moon className="w-4 h-4" />,
      color: '#818CF8',
      tab: 'sleep' as AnalyticsTab,
    },
    {
      key: 'hrv',
      label: t('HRV (rMSSD)'),
      value: latestWellness?.hrv ? `${latestWellness.hrv}` : '--',
      unit: latestWellness?.hrv ? 'ms' : undefined,
      sub: latestWellness?.hrv ? t('Recorded rMSSD') : t('No data'),
      icon: <Heart className="w-4 h-4" />,
      color: '#00E5A3',
      tab: 'hrv' as AnalyticsTab,
    },
    {
      key: 'rhr',
      label: t('Resting HR'),
      value: rhrValue !== null ? `${rhrValue}` : '--',
      unit: rhrValue !== null ? 'bpm' : undefined,
      sub: rhrValue !== null ? t('Resting HR') : t('No data'),
      icon: <PulseIcon className="w-4 h-4" />,
      color: '#00B4D8',
      tab: 'resting_hr' as AnalyticsTab,
    },
    {
      key: 'vo2',
      label: t('VO2 Max'),
      value: vo2Value !== null ? `${vo2Value}` : '--',
      unit: vo2Value !== null ? 'ml/kg' : undefined,
      sub: vo2Value !== null ? t('Recorded VO2 Max') : t('No data'),
      icon: <TrendingUp className="w-4 h-4" />,
      color: '#A855F7',
      tab: 'vo2max' as AnalyticsTab,
    },
    ...extraBiometrics.map((item) => ({
      ...item,
      tab: BIOMETRIC_TAB[item.key] ?? 'all',
    })),
  ];

  const wellnessSection = (
    <div>
      <div className={`flex items-center justify-between gap-x-4 gap-y-1 flex-wrap ${isAndroidApp ? 'mb-6' : 'mb-5'}`}>
        <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint">
          {t('Daily Wellness & Biometrics')}
        </h4>
        <button
          onClick={() => goAnalytics('all')}
          className="text-xs font-semibold text-v-muted hover:text-v-mint transition-colors flex items-center gap-1"
        >
          <span>{t('All Biometrics & Graphs')}</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex flex-col gap-3">
        {wellnessRows.map((row) => (
          <StatRow
            key={row.key}
            label={row.label}
            value={row.value}
            unit={row.unit}
            sub={row.sub}
            icon={row.icon}
            color={row.color}
            layout={isAndroidApp ? 'stacked' : 'row'}
            onClick={() => goAnalytics(row.tab)}
          />
        ))}
      </div>
    </div>
  );

  // Training status, HRV status and power levels: each opens its Fitness chart.
  // Compact when two share a phone row.
  const statusBlocks = (
    <>
      <TrainingStatusBlock compact={isAndroidApp} onOpen={() => goAnalytics('load')} />
      <HrvStatusBlock compact={isAndroidApp} onOpen={() => goAnalytics('hrv')} />
      <PowerLevelsRadar compact={isAndroidApp} onOpen={() => goAnalytics('power')} />
    </>
  );

  const volume = volumeDays === 30 ? summary30d : summary30d.week;
  const volumeSection = (
    <div>
      <div className="flex items-center justify-between gap-x-4 gap-y-1 mb-5 flex-wrap">
        <div className="flex items-center flex-wrap gap-x-3 gap-y-1.5">
          <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint">
            {volumeDays === 30 ? t('Last 30 Days Volume') : t('Last 7 Days Volume')}
          </h4>
          {athlete?.ftp && (
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#FC5200]/15 text-[#FC5200] font-mono whitespace-nowrap">
              {t('FTP')} {athlete.ftp} W{ftpWkg ? ` · ${ftpWkg} W/kg` : ''}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-v-muted font-mono">
            {volume.count} {volume.count === 1 ? t('session') : t('sessions')}
          </span>
          <div role="group" aria-label={t('Period')} className="flex rounded-full bg-white/5 p-0.5 text-[10px] font-bold">
            {([30, 7] as const).map((days) => (
              <button
                key={days}
                type="button"
                aria-pressed={volumeDays === days}
                onClick={() => setVolumeDays(days)}
                className={`px-2.5 py-1 rounded-full transition-colors ${
                  volumeDays === days ? 'bg-white/10 text-white' : 'text-v-muted hover:text-white'
                }`}
              >
                {days === 30 ? t('30d') : t('7d')}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <StatRow
          layout={isAndroidApp ? 'stacked' : 'row'}
          label={t('Distance')}
          value={formatDistance(volume.distance, useImperial)}
          sub={volumeDays === 30 ? t('30-day total') : t('7-day total')}
          icon={<Route className="w-4 h-4" />}
          color="#00E5A3"
        />
        <StatRow
          layout={isAndroidApp ? 'stacked' : 'row'}
          label={t('Moving Time')}
          value={formatDuration(volume.duration)}
          sub={
            volumeDays === 30
              ? `~${formatDuration(Math.round(volume.duration / (30 / 7)))} ${t('/ week')}`
              : `~${formatDuration(Math.round(volume.duration / 7))} ${t('/ day')}`
          }
          icon={<Clock className="w-4 h-4" />}
          color="#38BDF8"
        />
        <StatRow
          layout={isAndroidApp ? 'stacked' : 'row'}
          label={t('Elevation Gain')}
          value={formatElevation(volume.elevation, useImperial)}
          valueColor="#6DD58C"
          sub={volumeDays === 30 ? t('Climbed in 30d') : t('Climbed in 7d')}
          icon={<Mountain className="w-4 h-4" />}
          color="#6DD58C"
        />
        <StatRow
          layout={isAndroidApp ? 'stacked' : 'row'}
          label={t('Training Load')}
          value={volume.load}
          valueColor="#FC5200"
          sub={t('Total TSS')}
          icon={<Flame className="w-4 h-4" />}
          color="#FC5200"
        />
      </div>
    </div>
  );

  const powerBestsSection = powerBests && (
      <div>
        <div className="flex items-center justify-between gap-x-4 gap-y-1 mb-5 flex-wrap">
          <div className="flex items-center gap-2.5">
            <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#FC5200]">
              {t('Power Bests')}
            </h4>
            <span className="text-[11px] text-v-muted">{t(powerBests.label)}</span>
          </div>
          <button
            onClick={() => goAnalytics('power')}
            className="text-xs font-semibold text-v-muted hover:text-[#FC5200] transition-colors flex items-center gap-1"
          >
            <span>{t('Power Curve')}</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-3">
          {powerBests.items.map((item) => (
            <StatRow
              layout={isAndroidApp ? 'stacked' : 'row'}
              key={item.secs}
              label={item.label}
              value={item.reading ? `${item.reading.interpolated ? '~' : ''}${item.reading.watts}` : '--'}
              unit={item.reading ? 'W' : undefined}
              sub={
                item.reading && item.reading.wkg !== null
                  ? `${item.reading.interpolated ? '~' : ''}${item.reading.wkg.toFixed(1)} W/kg`
                  : '--'
              }
              subColor={item.color}
              color={item.color}
              onClick={() => {
                // The ride that set the best, when the curve says which one.
                const id = item.reading?.activityId;
                if (id && onSelectActivity) onSelectActivity(activityToOpen(activities, id));
                else goAnalytics('power');
              }}
            />
          ))}
        </div>
      </div>
  );

  // Today's planned workout strip (editorial hairline style): tap to see it in the calendar.
  const todayStrip = (stripPlacement = '') =>
    todayEvent && (
    <div
      role="button"
      tabIndex={0}
      onClick={openTodayInCalendar}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openTodayInCalendar();
        }
      }}
      className={`group cursor-pointer pl-4 border-l-2 border-v-mint py-2 pb-6 border-b border-white/10 flex flex-col md:flex-row md:items-end justify-between gap-4 md:gap-10 ${stripPlacement}`}
    >
      <div className="min-w-0 md:max-w-xl">
        <div className="flex items-center gap-2 mb-1.5">
          <Calendar className="w-3.5 h-3.5 text-v-mint" />
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint">
            {t('Today\'s Planned Workout')}
          </span>
          {todayEvent.load && (
            <span className="text-xs font-mono font-bold text-[#FC5200] ml-2">
              ~{todayEvent.load} {t('TSS')}
            </span>
          )}
        </div>
        <h3 className="text-lg font-extrabold text-white flex items-center gap-1.5 group-hover:text-v-mint transition-colors">
          {todayEvent.name}
          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
        </h3>
        {todayEvent.description && (
          <p className="text-xs text-v-muted mt-1 leading-relaxed max-w-xl">
            {todayEvent.description}
          </p>
        )}
        {todayEvent.moving_time && (
          <span className="text-xs text-v-muted font-mono block mt-1.5">
            {t('Target duration:')} {formatDuration(todayEvent.moving_time)}
          </span>
        )}
      </div>

      {/* Phone: the workout profile and the button side by side. Wider screens:
          the profile fills the rest of the row, with the button under it. */}
      <div className="w-full md:w-auto md:flex-1 md:min-w-72 flex items-center gap-3 md:flex-col md:items-stretch md:gap-4">
        {todayWorkout && todayWorkout.intervals.length > 0 && (
          <div className="flex-1 min-w-0 opacity-90">
            <MiniWorkoutSparkline workout={todayWorkout} className="w-full h-9 md:h-12" />
          </div>
        )}
        <button
          onClick={(e) => {
            e.stopPropagation();
            if (onRideWorkout) onRideWorkout(todayEvent);
            else onNavigateTab('ride');
          }}
          className="flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-v-mint/10 hover:bg-v-mint/20 text-xs font-bold text-v-mint shrink-0 md:self-end transition-all"
        >
          <Zap className="w-3.5 h-3.5 fill-current" />
          <span>{t('Ride in 3D Studio')}</span>
        </button>
      </div>
    </div>
    );

  return (
    <div className={`${isAndroidApp ? 'space-y-8' : 'space-y-10'} animate-fadeIn`}>
      {/* The demo has its own data and no Profile to connect sources from. */}
      {isSupabaseMode && !credentials?.isDemo && providerConnections.length === 0 && (
        <div className="pl-4 border-l-2 border-v-mint py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-6">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint block mb-1">
              {t('Welcome to Veloberg')}
            </span>
            <p className="text-base font-bold text-white">
              {t('Connect a data source to start syncing your activities')}
            </p>
            <p className="text-xs text-v-muted mt-0.5">
              {t('Choose Intervals.icu, Strava, or import Garmin .FIT files directly into your database.')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('profile')}
            className="shrink-0 text-xs font-bold text-v-mint hover:underline flex items-center gap-1"
          >
            <span>{t('Connect Data Sources')}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Editorial Band: Recovery Ring + Fitness Triplet & 7-Day Load */}
      {isAndroidApp ? (
        <div className="pb-8 border-b border-white/10 space-y-6">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint">
              {t('Daily Recovery & Readiness')}
            </span>
            <button
              onClick={() => onNavigateTab('fitness')}
              className="text-xs font-semibold text-v-muted hover:text-v-mint transition-colors flex items-center gap-1"
            >
              <span>{t('Trends')}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Phone: the three load numbers on the right, the ring centred in the space left of them. */}
          <div className="flex items-center gap-4">
            <div className="flex-1 min-w-0 flex justify-center">
              <RecoveryRing score={recoveryScore} size={156} strokeWidth={11} />
            </div>
            {/* Fixed width: the ring and the labels keep their place whatever the numbers. */}
            <button
              type="button"
              onClick={() => goAnalytics('fitness')}
              className="shrink-0 w-[156px] flex flex-col gap-3.5 text-left"
            >
              {fitnessTriplet.map((item) => (
                <div
                  key={item.key}
                  className="pl-3 border-l-2 flex items-center gap-3"
                  style={{ borderLeftColor: item.border }}
                >
                  <span className="w-[3.75rem] text-[10px] font-bold text-v-muted uppercase tracking-[0.12em]">
                    {item.label}
                  </span>
                  <span
                    className="relative top-[3px] text-3xl font-black font-mono tracking-tight leading-none tabular-nums"
                    style={{ color: item.color }}
                  >
                    {/* A hidden sign keeps every number on the same vertical as a signed form value. */}
                    {!/^[+-]/.test(item.value) && <span className="invisible">+</span>}
                    {item.value}
                  </span>
                </div>
              ))}
            </button>
          </div>

          <RecoveryTime className="!justify-start" />

          <p className="text-xs text-v-muted leading-relaxed">
            {recoveryScore === null
              ? t('No biometric recovery data (HRV, sleep, resting HR, or readiness) available yet.')
              : recoveryScore >= 67
              ? t('Your central nervous system is primed for high-strain training and intensity.')
              : recoveryScore >= 34
              ? t('Moderate readiness. Stick to aerobic baseline workouts or sweetspot.')
              : t('Elevated physiological fatigue. Prioritize sleep, nutrition, and active recovery.')}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center pb-10 border-b border-white/10">
          {/* Recovery Hero (5 cols on lg, frameless) */}
          <div className="lg:col-span-5 flex flex-col items-center justify-between lg:pr-8 lg:border-r lg:border-white/10">
            <div className="w-full flex items-center justify-between mb-5">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint">
                {t('Daily Recovery & Readiness')}
              </span>
              <button
                onClick={() => onNavigateTab('fitness')}
                className="text-xs font-semibold text-v-muted hover:text-v-mint transition-colors flex items-center gap-1"
              >
                <span>{t('Trends')}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <RecoveryRing
              score={recoveryScore}
              size={210}
              strokeWidth={15}
              restingHR={latestWellness?.restingHR}
              hrv={latestWellness?.hrv}
            />

            <RecoveryTime className="mt-5" />

            <p className="text-xs text-v-muted text-center mt-5 max-w-xs leading-relaxed">
              {recoveryScore === null
                ? t('No biometric recovery data (HRV, sleep, resting HR, or readiness) available yet.')
                : recoveryScore >= 67
                ? t('Your central nervous system is primed for high-strain training and intensity.')
                : recoveryScore >= 34
                ? t('Moderate readiness. Stick to aerobic baseline workouts or sweetspot.')
                : t('Elevated physiological fatigue. Prioritize sleep, nutrition, and active recovery.')}
            </p>
          </div>

          {/* Fitness Triplet & Training Load (7 cols on lg, card-free editorial) */}
          <div className="lg:col-span-7 flex flex-col justify-between gap-7">
            {/* Triplet Editorial Columns with thin left accent bars */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => goAnalytics('fitness')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  goAnalytics('fitness');
                }
              }}
              className="grid grid-cols-3 gap-6 sm:gap-8 cursor-pointer rounded-lg hover:bg-white/[0.02] transition-colors"
            >
              <div className="pl-4 border-l-2" style={{ borderLeftColor: `${LOAD_COLORS.ctl}99` }}>
                <span className="text-[11px] font-bold text-v-muted uppercase tracking-[0.12em] block mb-1">
                  {t('Fitness')}
                </span>
                <span className="text-4xl sm:text-5xl font-black font-mono block tracking-tight leading-none" style={{ color: LOAD_COLORS.ctl }}>
                  {ctl !== null ? Math.round(ctl) : '--'}
                </span>
                <span className="text-xs font-mono text-v-muted mt-1.5 block">{t('CTL (42d)')}</span>
              </div>

              <div className="pl-4 border-l-2" style={{ borderLeftColor: `${LOAD_COLORS.atl}99` }}>
                <span className="text-[11px] font-bold text-v-muted uppercase tracking-[0.12em] block mb-1">
                  {t('Fatigue')}
                </span>
                <span className="text-4xl sm:text-5xl font-black font-mono block tracking-tight leading-none" style={{ color: LOAD_COLORS.atl }}>
                  {atl !== null ? Math.round(atl) : '--'}
                </span>
                <span className="text-xs font-mono text-v-muted mt-1.5 block">{t('ATL (7d)')}</span>
              </div>

              <div
                className="pl-4 border-l-2"
                style={{ borderLeftColor: `${formStatus?.color ?? '#64748B'}85` }}
              >
                <span className="text-[11px] font-bold text-v-muted uppercase tracking-[0.12em] block mb-1">
                  {t('Form')}
                </span>
                <span
                  className="text-4xl sm:text-5xl font-black font-mono block tracking-tight leading-none"
                  style={{ color: formStatus?.color ?? '#94A3B8' }}
                >
                  {tsb === null ? '--' : tsb > 0 ? `+${Math.round(tsb)}` : Math.round(tsb)}
                </span>
                <span
                  className="text-xs font-semibold mt-1.5 block capitalize"
                  style={{ color: formStatus?.color ?? '#94A3B8' }}
                >
                  {formStatus?.label ?? t('No data')}
                </span>
              </div>
            </div>

            {/* Weekly Training Load */}
            <WeeklyLoadBar activities={activities} />
          </div>
        </div>
      )}

      {/* The six blocks: training status, HRV, power levels, biometrics, 30-day volume
          and power bests. Phones and screens below xl: one grid, three rows of two.
          xl: two rows of three, with today's workout between them. */}
      {isAndroidApp ? (
        <>
          {/* No bottom line: the weekly load below draws its own. */}
          <section className="grid grid-cols-2 gap-x-4 gap-y-8 items-start [&>*]:min-w-0">
            {statusBlocks}
            {wellnessSection}
            {volumeSection}
            {powerBestsSection}
          </section>
          <WeeklyLoadBar activities={activities} />
          {todayStrip()}
        </>
      ) : (
        <div className="grid grid-cols-2 gap-x-8 gap-y-10 items-start [&>section>*]:min-w-0 xl:flex xl:flex-col xl:gap-10">
          <section className="contents xl:grid xl:grid-cols-3 xl:gap-x-12 xl:gap-y-10 xl:items-start xl:pb-10 xl:border-b xl:border-white/10">
            {statusBlocks}
          </section>
          {/* Full width: the column aligns its blocks to the start, which would shrink it. */}
          {todayStrip('col-span-2 order-first xl:order-none self-stretch')}
          <section className="contents xl:grid xl:grid-cols-3 xl:gap-x-12 xl:gap-y-10 xl:items-start">
            {wellnessSection}
            {volumeSection}
            {powerBestsSection}
          </section>
        </div>
      )}

      {/* Recent Activities (Latest 5 Hairline Rows) */}
      {recentActivities.length > 0 && (
        <section className="pt-8 border-t border-white/10">
          <div className="flex items-center justify-between mb-4">
            <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint">
              {t('Recent Activities')}
            </h4>
            <button
              onClick={() => onNavigateTab('activities')}
              className="text-xs font-semibold text-v-muted hover:text-v-mint transition-colors flex items-center gap-1"
            >
              <span>{t('All Activities (')}{activities.length})</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="border-t border-white/10">
            {recentActivities.map((act) => (
              <ActivityCard
                key={act.id}
                activity={act}
                useImperial={useImperial}
                onSelect={(selected) => {
                  if (onSelectActivity) {
                    onSelectActivity(selected);
                  } else {
                    onNavigateTab('activities');
                  }
                }}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
