import { Moon } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { StatStrip } from '../StatStrip';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { dayPresets, RangePicker } from './RangePicker';
import { inBounds, rangeBounds, yearsOf, type ChartRange } from '../../utils/chartRange';
import { Wellness } from '../../types/intervals';
import { formatDateShort } from '../../utils/formatters';
import { useIsMobile } from '../../hooks/useIsMobile';

import { t } from '../../i18n';
import { formatClockHours, sleepWindowHours, summarizeSleepSchedule } from '../../utils/sleepSchedule';
import { ChartReadout, NO_TOOLTIP, READOUT_CURSOR, useChartReadout } from './ChartReadout';
import { useChartZoom, ZoomFrame } from './ChartZoom';
interface SleepChartProps {
  data: Wellness[];
}

type SleepTab = 'duration' | 'score' | 'stages' | 'schedule';

interface SleepScheduleEntry {
  startLocal: string;
  endLocal: string;
  startHour: number;
  endHour: number;
  window: [number, number];
}

interface SleepStageEntry {
  secs: number;
  hours: number;
  formatted: string;
  percent: number;
}

interface SleepStages {
  deep: SleepStageEntry;
  rem: SleepStageEntry;
  light: SleepStageEntry;
  awake: SleepStageEntry;
  totalBedFormatted: string;
}

interface SleepRow {
  id: string;
  hours: number | null;
  hoursFormatted: string | null;
  hours7d: number | null;
  score: number | null;
  score7d: number | null;
  sleepQuality?: number;
  stages: SleepStages | null;
  sleepStartLocal?: string;
  sleepEndLocal?: string;
  awakeCount?: number;
  schedule: SleepScheduleEntry | null;
}

function isPositiveNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function formatSecs(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.round((secs % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export const SleepChart: React.FC<SleepChartProps> = ({ data }) => {
  const [activeTab, setActiveTab] = useState<SleepTab>('duration');
  const [range, setRange] = useState<ChartRange>({ kind: 'last', days: 90 });
  const years = useMemo(() => yearsOf((data ?? []).map((d) => d.id)), [data]);
  const [selectedNightIndex, setSelectedNightIndex] = useState<number | null>(null);
  const targetHours = 8.0;

  const chartData = useMemo<SleepRow[]>(() => {
    if (!data || data.length === 0) return [];

    const sorted = [...data]
      .filter(
        (d) =>
          isPositiveNumber(d.sleepSecs) ||
          isPositiveNumber(d.sleepScore) ||
          Boolean(d.sleepStartLocal && d.sleepEndLocal)
      )
      .sort((a, b) => new Date(a.id).getTime() - new Date(b.id).getTime());

    const bounds = rangeBounds(range);

    // 7-day averages of duration and score (the nights with a value in the last 7 days),
    // over the full history so the first days of the range are full weeks too.
    const avg7 = (idx: number, pick: (w: Wellness) => number | null | undefined) => {
      const end = new Date(sorted[idx].id).getTime();
      const values: number[] = [];
      for (let k = idx; k >= 0; k--) {
        if (end - new Date(sorted[k].id).getTime() >= 7 * 86400000) break;
        const v = pick(sorted[k]);
        if (isPositiveNumber(v)) values.push(v as number);
      }
      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    };

    return sorted.map((item, idx) => {
      const hours7dRaw = avg7(idx, (w) => (isPositiveNumber(w.sleepSecs) ? (w.sleepSecs as number) / 3600 : null));
      const score7dRaw = avg7(idx, (w) => w.sleepScore);
      const hasDuration = isPositiveNumber(item.sleepSecs);
      const rawHours = hasDuration ? (item.sleepSecs as number) / 3600 : null;
      const hours = rawHours !== null ? Math.round(rawHours * 10) / 10 : null;
      const hoursFormatted =
        rawHours !== null
          ? `${Math.floor(rawHours)}h ${Math.round((rawHours % 1) * 60)}m`
          : null;

      const score = isPositiveNumber(item.sleepScore) ? Math.round(item.sleepScore as number) : null;

      // Only build sleep stages if the provider actually supplied stage durations (never fabricated)
      const hasRealStages =
        isPositiveNumber(item.deepSleepSecs) ||
        isPositiveNumber(item.remSleepSecs) ||
        isPositiveNumber(item.lightSleepSecs) ||
        isPositiveNumber(item.awakeSleepSecs);

      let stages: SleepStages | null = null;
      if (hasRealStages) {
        const deepSecs = isPositiveNumber(item.deepSleepSecs) ? item.deepSleepSecs : 0;
        const remSecs = isPositiveNumber(item.remSleepSecs) ? item.remSleepSecs : 0;
        const lightSecs = isPositiveNumber(item.lightSleepSecs) ? item.lightSleepSecs : 0;
        const awakeSecs = isPositiveNumber(item.awakeSleepSecs) ? item.awakeSleepSecs : 0;
        const totalBedSecs = deepSecs + remSecs + lightSecs + awakeSecs;

        if (totalBedSecs > 0) {
          const mkStage = (secs: number): SleepStageEntry => ({
            secs,
            hours: Math.round((secs / 3600) * 10) / 10,
            formatted: formatSecs(secs),
            percent: Math.round((secs / totalBedSecs) * 100),
          });
          stages = {
            deep: mkStage(deepSecs),
            rem: mkStage(remSecs),
            light: mkStage(lightSecs),
            awake: mkStage(awakeSecs),
            totalBedFormatted: formatSecs(totalBedSecs),
          };
        }
      }

      const window = sleepWindowHours(item.sleepStartLocal, item.sleepEndLocal);
      const schedule: SleepScheduleEntry | null =
        window && item.sleepStartLocal && item.sleepEndLocal
          ? {
              startLocal: item.sleepStartLocal,
              endLocal: item.sleepEndLocal,
              startHour: window[0],
              endHour: window[1],
              window,
            }
          : null;

      return {
        id: item.id,
        hours,
        hoursFormatted,
        hours7d: hours7dRaw !== null ? Math.round(hours7dRaw * 10) / 10 : null,
        score,
        score7d: score7dRaw !== null ? Math.round(score7dRaw) : null,
        sleepQuality: item.sleepQuality,
        stages,
        sleepStartLocal: item.sleepStartLocal,
        sleepEndLocal: item.sleepEndLocal,
        awakeCount: item.awakeCount,
        schedule,
      };
    }).filter((row) => inBounds(row.id, bounds));
  }, [data, range]);

  const durationData = useMemo(
    () => chartData.filter((d): d is SleepRow & { hours: number; hoursFormatted: string } => d.hours !== null),
    [chartData]
  );

  const scoreData = useMemo(
    () => chartData.filter((d): d is SleepRow & { score: number } => d.score !== null),
    [chartData]
  );

  const stagesData = useMemo(
    () => chartData.filter((d): d is SleepRow & { stages: SleepStages } => d.stages !== null),
    [chartData]
  );

  const scheduleData = useMemo(
    () =>
      chartData
        .filter((d): d is SleepRow & { schedule: SleepScheduleEntry } => d.schedule !== null)
        .map((d) => ({ ...d, window: d.schedule.window })),
    [chartData]
  );

  const scheduleSummary = useMemo(
    () => summarizeSleepSchedule(scheduleData.slice(-7).map((d) => d.schedule)),
    [scheduleData]
  );

  const scheduleAxis = useMemo(() => {
    if (scheduleData.length === 0) {
      return { domain: [22, 34] as [number, number], ticks: [22, 24, 26, 28, 30, 32, 34] };
    }
    const minH = Math.floor(Math.min(...scheduleData.map((d) => d.schedule.startHour))) - 1;
    const maxH = Math.ceil(Math.max(...scheduleData.map((d) => d.schedule.endHour))) + 1;
    const start = Math.floor(minH / 2) * 2;
    const end = Math.ceil(maxH / 2) * 2;
    const ticks: number[] = [];
    for (let h = start; h <= end; h += 2) ticks.push(h);
    return { domain: [start, end] as [number, number], ticks };
  }, [scheduleData]);

  const stageRows = useMemo(
    () =>
      stagesData.map((d) => ({
        id: d.id,
        deep: d.stages.deep.hours,
        rem: d.stages.rem.hours,
        light: d.stages.light.hours,
        awake: d.stages.awake.hours,
      })),
    [stagesData]
  );
  const durationZoom = useChartZoom(durationData, { band: true });
  const scoreZoom = useChartZoom(scoreData, { band: true });
  const scheduleZoom = useChartZoom(scheduleData, { band: true });
  const durationReadout = useChartReadout<(typeof durationData)[number]>(durationZoom.rows, durationData[durationData.length - 1] ?? null, durationZoom.tapped);
  const scoreReadout = useChartReadout<(typeof scoreData)[number]>(scoreZoom.rows, scoreData[scoreData.length - 1] ?? null, scoreZoom.tapped);
  const scheduleReadout = useChartReadout<(typeof scheduleData)[number]>(scheduleZoom.rows, scheduleData[scheduleData.length - 1] ?? null, scheduleZoom.tapped);
  const stageReadout = useChartReadout<(typeof stageRows)[number]>(stageRows, stageRows[stageRows.length - 1] ?? null);

  const hasRealStagesData = stagesData.length > 0;
  const hasScheduleData = scheduleData.length > 0;
  const effectiveTab: SleepTab =
    activeTab === 'stages' && !hasRealStagesData
      ? 'duration'
      : activeTab === 'schedule' && !hasScheduleData
      ? 'duration'
      : activeTab;

  // Selected specific night for stages (defaults to most recent night with real stages)
  const currentNight = useMemo(() => {
    if (stagesData.length === 0) return null;
    if (selectedNightIndex !== null && stagesData[selectedNightIndex]) {
      return stagesData[selectedNightIndex];
    }
    return stagesData[stagesData.length - 1];
  }, [stagesData, selectedNightIndex]);

  // Calculations for 7-day stats & sleep debt strictly from real data
  const { avgHours, avgScore, sleepDebtMinutes, latestHours, latestScore } = useMemo(() => {
    const last7Duration = durationData.slice(-7);
    const last7Score = scoreData.slice(-7);

    let avgHoursStr: string | null = null;
    let debtMins: number | null = null;
    if (last7Duration.length > 0) {
      const totalHours7d = last7Duration.reduce((sum, item) => sum + item.hours, 0);
      const avgH = totalHours7d / last7Duration.length;
      avgHoursStr = `${Math.floor(avgH)}h ${Math.round((avgH % 1) * 60)}m`;
      const target7d = targetHours * last7Duration.length;
      debtMins = Math.round((totalHours7d - target7d) * 60);
    }

    const avgSc =
      last7Score.length > 0
        ? Math.round(last7Score.reduce((sum, item) => sum + item.score, 0) / last7Score.length)
        : null;

    const latestDur = durationData.length > 0 ? durationData[durationData.length - 1] : null;
    const latestSc = scoreData.length > 0 ? scoreData[scoreData.length - 1] : null;

    return {
      avgHours: avgHoursStr,
      avgScore: avgSc,
      sleepDebtMinutes: debtMins,
      latestHours: latestDur?.hoursFormatted ?? null,
      latestScore: latestSc?.score ?? null,
    };
  }, [durationData, scoreData, targetHours]);

  const getDurationColor = (hours: number) => {
    if (hours >= 7.5) return '#00E5A3';
    if (hours >= 7.0) return '#38BDF8';
    if (hours >= 6.0) return '#F59E0B';
    return '#EF4444';
  };

  const getScoreColor = (score: number) => {
    if (score >= 85) return '#00E5A3';
    if (score >= 70) return '#38BDF8';
    if (score >= 50) return '#F59E0B';
    return '#EF4444';
  };

  const isAndroidApp = useIsMobile();

  return (
    <div className={`${isAndroidApp ? 'py-4' : 'py-6'} border-y border-white/10`}>
      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-5 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold tracking-[0.14em] text-v-indigo uppercase">
              {t('Sleep & Recovery')}
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-v-indigo/15 text-v-indigo">
              {effectiveTab === 'duration'
                ? t('Duration & Sleep Debt')
                : effectiveTab === 'score'
                ? t('Sleep Quality Score')
                : effectiveTab === 'schedule'
                ? t('Sleep Schedule')
                : t('Sleep Stages')}
            </span>
          </div>
          <h3 className="text-base sm:text-lg font-black text-white mt-0.5 tracking-tight">
            {effectiveTab === 'duration'
              ? t('Nightly Sleep Duration vs 8-Hour Target')
              : effectiveTab === 'score'
              ? t('Restoration & Physiological Sleep Quality %')
              : effectiveTab === 'schedule'
              ? t('Bedtime, Wake Time & Consistency')
              : t('Recorded Sleep Stages Breakdown')}
          </h3>
        </div>

        {/* Tab & Range Controls (Desktop / Web only in header) */}
        {!isAndroidApp && (
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-1">
              <button
                onClick={() => setActiveTab('duration')}
                className={`px-3 py-1 text-xs font-bold rounded-full transition-all ${
                  effectiveTab === 'duration'
                    ? 'bg-v-indigo/20 text-v-indigo'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('Duration')}
              </button>
              <button
                onClick={() => setActiveTab('score')}
                className={`px-3 py-1 text-xs font-bold rounded-full transition-all ${
                  effectiveTab === 'score'
                    ? 'bg-v-indigo/20 text-v-indigo'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('Score %')}
              </button>
              {hasRealStagesData && (
                <button
                  onClick={() => setActiveTab('stages')}
                  className={`px-3 py-1 text-xs font-bold rounded-full transition-all ${
                    effectiveTab === 'stages'
                      ? 'bg-v-indigo/20 text-v-indigo'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('Stages')}
                </button>
              )}
              {hasScheduleData && (
                <button
                  onClick={() => setActiveTab('schedule')}
                  className={`px-3 py-1 text-xs font-bold rounded-full transition-all ${
                    effectiveTab === 'schedule'
                      ? 'bg-v-indigo/20 text-v-indigo'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('Sleep times')}
                </button>
              )}
            </div>

            <span className="h-4 w-[1px] bg-white/10" />

            <div className="flex items-center gap-1">
              <RangePicker presets={dayPresets([14, 30, 90, 180])} years={years} value={range} onChange={setRange} />
            </div>
          </div>
        )}
      </div>

      {/* Hero Stats (Desktop / Web only in header) */}
      <StatStrip
        className={isAndroidApp ? 'mb-4' : 'mb-6'}
        items={[
          {
            label: t('Latest Night'),
            value:
              effectiveTab === 'score' ? (latestScore !== null ? `${latestScore}%` : '--') : latestHours ?? '--',
            sub:
              effectiveTab === 'score'
                ? latestHours ?? t('No duration')
                : latestScore !== null
                ? `${latestScore}% Quality`
                : t('No score recorded'),
            subColor: '#818CF8',
            color: '#818CF8',
          },
          {
            label: t('7-Day Avg Duration'),
            value: avgHours ?? '--',
            sub: t('Optimal 7h–9h target'),
            valueColor: '#00E5A3',
            color: '#00E5A3',
          },
          {
            label: t('7-Day Avg Score'),
            value: avgScore !== null ? `${avgScore}%` : '--',
            sub: avgScore === null ? t('No score data') : avgScore >= 80 ? t('Optimal recovery') : t('Recorded average'),
            valueColor: '#38BDF8',
            color: '#38BDF8',
          },
          {
            label: t('7-Day Sleep Debt'),
            value:
              sleepDebtMinutes === null
                ? '--'
                : sleepDebtMinutes >= 0
                ? `+${sleepDebtMinutes}m`
                : `${sleepDebtMinutes}m`,
            sub:
              sleepDebtMinutes === null
                ? t('vs 8h target')
                : sleepDebtMinutes >= 0
                ? t('Surplus ahead of target')
                : t('Deficit vs 8h target'),
            valueColor: sleepDebtMinutes === null ? '#94A3B8' : sleepDebtMinutes >= 0 ? '#00E5A3' : '#F59E0B',
            color: '#94A3B8',
          },
        ]}
      />

      {/* Chart Canvas or Stages View */}
      {effectiveTab === 'stages' ? (
        stagesData.length > 0 && currentNight ? (
          <div className="space-y-3.5">
            {/* Night selector pills scroll */}
            <div>
              <div className="flex items-center justify-between mb-1.5 px-0.5">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  {t('Select night:')}
                </span>
                <span className="text-[10px] text-v-indigo font-semibold">
                  {currentNight.id}
                </span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                {stagesData.map((item, idx) => {
                  const isSelected =
                    selectedNightIndex === idx ||
                    (selectedNightIndex === null && idx === stagesData.length - 1);
                  return (
                    <button
                      key={item.id}
                      onClick={() => setSelectedNightIndex(idx)}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold shrink-0 transition-all border ${
                        isSelected
                          ? 'bg-v-indigo text-on-accent border-white/30 shadow'
                          : 'bg-v-raised text-slate-400 border-white/5 hover:text-white'
                      }`}
                    >
                      {formatDateShort(item.id)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Current Night Stages Breakdown Header & Stacked Progress Bar */}
            <div className="bg-v-raised p-3.5 rounded-2xl border border-white/5 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    {t('Night of')} {currentNight.id}
                  </span>
                  <div className="flex items-baseline gap-2 mt-0.5 flex-wrap">
                    <span className="text-xl font-black text-white">
                      {currentNight.hoursFormatted ?? '--'}
                    </span>
                    <span className="text-xs text-slate-400 font-medium">
                      {t('in bed:')} {currentNight.stages.totalBedFormatted}
                    </span>
                    {currentNight.sleepStartLocal && currentNight.sleepEndLocal && (
                      <span className="text-xs text-v-indigo font-semibold tabular-nums">
                        {currentNight.sleepStartLocal} → {currentNight.sleepEndLocal}
                      </span>
                    )}
                    {typeof currentNight.awakeCount === 'number' && (
                      <span className="text-xs text-v-amber font-medium">
                        {currentNight.awakeCount === 1
                          ? t('1 wakeup')
                          : t('{n} wakeups', { n: currentNight.awakeCount })}
                      </span>
                    )}
                  </div>
                </div>

                {currentNight.score !== null && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-400">{t('Score:')}</span>
                    <span
                      className="px-2.5 py-0.5 rounded-full text-xs font-black"
                      style={{
                        backgroundColor: `${getScoreColor(currentNight.score)}20`,
                        color: getScoreColor(currentNight.score),
                        border: `1px solid ${getScoreColor(currentNight.score)}40`,
                      }}
                    >
                      {currentNight.score}%
                    </span>
                  </div>
                )}
              </div>

              {/* Stacked Proportional Stages Bar */}
              <div>
                <div className="h-4 w-full rounded-xl overflow-hidden flex bg-black/40 border border-white/5 shadow-inner">
                  <div
                    style={{ width: `${currentNight.stages.deep.percent}%` }}
                    className="h-full bg-[#3B82F6] transition-all"
                    title={`Deep: ${currentNight.stages.deep.formatted} (${currentNight.stages.deep.percent}%)`}
                  />
                  <div
                    style={{ width: `${currentNight.stages.rem.percent}%` }}
                    className="h-full bg-v-purple transition-all"
                    title={`REM: ${currentNight.stages.rem.formatted} (${currentNight.stages.rem.percent}%)`}
                  />
                  <div
                    style={{ width: `${currentNight.stages.light.percent}%` }}
                    className="h-full bg-v-sky transition-all"
                    title={`Light: ${currentNight.stages.light.formatted} (${currentNight.stages.light.percent}%)`}
                  />
                  <div
                    style={{ width: `${currentNight.stages.awake.percent}%` }}
                    className="h-full bg-v-amber transition-all"
                    title={`Awake: ${currentNight.stages.awake.formatted} (${currentNight.stages.awake.percent}%)`}
                  />
                </div>

                <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1.5 px-0.5">
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-[#3B82F6]" /> {t('Deep')}
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-v-purple" /> {t('REM')}
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-v-sky" /> {t('Light')}
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-v-amber" /> {t('Awake')}
                  </span>
                </div>
              </div>

              {/* 4 Detail Stage Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                <div className="bg-v-card p-2.5 rounded-xl border border-v-purple/25">
                  <span className="text-[9px] font-extrabold text-v-purple uppercase tracking-wider block">
                    {t('REM Sleep')}
                  </span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="text-base font-black text-white">
                      {currentNight.stages.rem.formatted}
                    </span>
                    <span className="text-[10px] text-v-purple font-bold">
                      {currentNight.stages.rem.percent}%
                    </span>
                  </div>
                </div>

                <div className="bg-v-card p-2.5 rounded-xl border border-[#3B82F6]/25">
                  <span className="text-[9px] font-extrabold text-[#3B82F6] uppercase tracking-wider block">
                    {t('Deep Sleep')}
                  </span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="text-base font-black text-white">
                      {currentNight.stages.deep.formatted}
                    </span>
                    <span className="text-[10px] text-[#3B82F6] font-bold">
                      {currentNight.stages.deep.percent}%
                    </span>
                  </div>
                </div>

                <div className="bg-v-card p-2.5 rounded-xl border border-v-sky/25">
                  <span className="text-[9px] font-extrabold text-v-sky uppercase tracking-wider block">
                    {t('Light Sleep')}
                  </span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="text-base font-black text-white">
                      {currentNight.stages.light.formatted}
                    </span>
                    <span className="text-[10px] text-v-sky font-bold">
                      {currentNight.stages.light.percent}%
                    </span>
                  </div>
                </div>

                <div className="bg-v-card p-2.5 rounded-xl border border-v-amber/25">
                  <span className="text-[9px] font-extrabold text-v-amber uppercase tracking-wider block">
                    {t('Awake Time')}
                  </span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="text-base font-black text-white">
                      {currentNight.stages.awake.formatted}
                    </span>
                    <span className="text-[10px] text-v-amber font-bold">
                      {currentNight.stages.awake.percent}%
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {stageReadout.point && (
              <ChartReadout
                label={formatDateShort(stageReadout.point.id)}
                items={[
                  { label: t('Deep'), value: `${stageReadout.point.deep}h`, color: '#3B82F6' },
                  { label: t('REM'), value: `${stageReadout.point.rem}h`, color: '#A855F7' },
                  { label: t('Light'), value: `${stageReadout.point.light}h`, color: '#38BDF8' },
                  { label: t('Awake'), value: `${stageReadout.point.awake}h`, color: '#F59E0B' },
                ]}
              />
            )}
            {/* Comparative Stacked Bar Chart for real stages */}
            <div className="w-full h-[180px] bg-v-card p-2 rounded-xl border border-white/5">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={stageRows}
                  margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  {...stageReadout.chartProps}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-line))" vertical={false} />
                  <XAxis
                    dataKey="id"
                    tickFormatter={(v) => formatDateShort(v)}
                    stroke="#64748B"
                    fontSize={10}
                    tickLine={false}
                    axisLine={{ stroke: 'rgb(var(--c-line))' }}
                  />
                  <YAxis
                    stroke="#64748B"
                    tick={{ fill: '#94A3B8', fontSize: 10 }}
                    fontSize={10}
                    width={32}
                    tickLine={false}
                    axisLine={{ stroke: 'rgb(var(--c-line))' }}
                    unit="h"
                  />
                  <Tooltip content={NO_TOOLTIP} cursor={{ fill: 'rgba(255, 255, 255, 0.05)', stroke: 'none' }} isAnimationActive={false} />
                  <Bar dataKey="deep" stackId="stages" fill="#3B82F6" name="Deep" />
                  <Bar dataKey="rem" stackId="stages" fill="#A855F7" name="REM" />
                  <Bar dataKey="light" stackId="stages" fill="#38BDF8" name="Light" />
                  <Bar dataKey="awake" stackId="stages" fill="#F59E0B" name="Awake" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <div className={`w-full ${isAndroidApp ? 'h-[250px]' : 'h-[280px]'} flex flex-col items-center justify-center text-center gap-1.5 bg-v-raised rounded-xl border border-v-line px-6`}>
            <Moon className="w-5 h-5 text-slate-500" />
            <span className="text-sm font-bold text-white">{t('Sleep stages not available')}</span>
            <span className="text-xs text-slate-400 max-w-md">
              {t('Synced wellness data does not include recorded sleep stages (Deep, REM, Light, Awake).')}
            </span>
          </div>
        )
      ) : effectiveTab === 'schedule' ? (
        <div className="space-y-3.5">
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-v-raised p-2.5 rounded-xl border border-white/5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                {t('7-Day Avg Bedtime')}
              </span>
              <span className="text-base sm:text-lg font-black text-white tabular-nums">
                {scheduleSummary?.avgBedtime ?? '--'}
              </span>
            </div>
            <div className="bg-v-raised p-2.5 rounded-xl border border-white/5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                {t('7-Day Avg Wake Time')}
              </span>
              <span className="text-base sm:text-lg font-black text-white tabular-nums">
                {scheduleSummary?.avgWakeTime ?? '--'}
              </span>
            </div>
            <div className="bg-v-raised p-2.5 rounded-xl border border-white/5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                {t('Bedtime Consistency')}
              </span>
              <span className="text-base sm:text-lg font-black text-v-indigo tabular-nums">
                {scheduleSummary?.bedtimeSpreadMins != null
                  ? `±${scheduleSummary.bedtimeSpreadMins}m`
                  : '--'}
              </span>
            </div>
          </div>

          {scheduleReadout.point && (
            <ChartReadout
              label={formatDateShort(scheduleReadout.point.id)}
              items={[
                { label: t('Bedtime'), value: scheduleReadout.point.schedule.startLocal, color: '#818CF8' },
                { label: t('Wake'), value: scheduleReadout.point.schedule.endLocal, color: '#38BDF8' },
                {
                  label: t('In Bed'),
                  value: formatSecs(
                    Math.round((scheduleReadout.point.schedule.endHour - scheduleReadout.point.schedule.startHour) * 3600)
                  ),
                },
                ...(typeof scheduleReadout.point.awakeCount === 'number'
                  ? [{ label: t('Wakeups'), value: `${scheduleReadout.point.awakeCount}`, color: '#F59E0B' }]
                  : []),
              ]}
            />
          )}

          <div className={`w-full ${isAndroidApp ? 'h-[250px]' : 'h-[280px]'}`}>
            <ZoomFrame zoom={scheduleZoom} className="w-full h-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={scheduleZoom.rows}
                  margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  {...scheduleReadout.chartProps}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-line))" vertical={false} />
                  {scheduleSummary && (
                    <>
                      <ReferenceLine y={scheduleSummary.avgBedHour} stroke="#818CF8" strokeDasharray="4 4" />
                      <ReferenceLine y={scheduleSummary.avgWakeHour} stroke="#38BDF8" strokeDasharray="4 4" />
                    </>
                  )}
                  <XAxis
                    dataKey="id"
                    tickFormatter={(v) => formatDateShort(v)}
                    stroke="#64748B"
                    fontSize={10}
                    tickLine={false}
                    axisLine={{ stroke: 'rgb(var(--c-line))' }}
                  />
                  <YAxis
                    domain={scheduleAxis.domain}
                    ticks={scheduleAxis.ticks}
                    tickFormatter={formatClockHours}
                    stroke="#64748B"
                    tick={{ fill: '#94A3B8', fontSize: 10 }}
                    fontSize={10}
                    width={42}
                    tickLine={false}
                    axisLine={{ stroke: 'rgb(var(--c-line))' }}
                  />
                  <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} isAnimationActive={false} />
                  <Bar dataKey="window" fill="#818CF8" radius={[6, 6, 6, 6]} />
                </BarChart>
              </ResponsiveContainer>
            </ZoomFrame>
          </div>
        </div>
      ) : (
        <>
        {effectiveTab === 'duration' && durationReadout.point && (
          <ChartReadout
            className="mb-2"
            label={formatDateShort(durationReadout.point.id)}
            items={[
              { label: t('Duration'), value: durationReadout.point.hoursFormatted, color: '#818CF8' },
              ...(durationReadout.point.hours7d !== null
                ? [{ label: t('7-Day Avg'), value: `${Math.floor(durationReadout.point.hours7d)}h ${Math.round((durationReadout.point.hours7d % 1) * 60)}m`, color: '#94A3B8' }]
                : []),
              ...(durationReadout.point.score !== null
                ? [{ label: t('Score'), value: `${durationReadout.point.score}%`, color: '#00E5A3' }]
                : []),
              {
                label: t('vs 8h target'),
                value: (
                  <span style={{ color: durationReadout.point.hours >= 8 ? '#00E5A3' : '#F59E0B' }}>
                    {durationReadout.point.hours >= 8 ? '+' : '-'}
                    {Math.abs(Math.round((durationReadout.point.hours - 8) * 60))}m
                  </span>
                ),
              },
            ]}
          />
        )}
        {effectiveTab === 'score' && scoreReadout.point && (
          <ChartReadout
            className="mb-2"
            label={formatDateShort(scoreReadout.point.id)}
            items={[
              { label: t('Score'), value: `${scoreReadout.point.score}%`, color: '#00E5A3' },
              ...(scoreReadout.point.score7d !== null
                ? [{ label: t('7-Day Avg'), value: `${scoreReadout.point.score7d}%`, color: '#94A3B8' }]
                : []),
              ...(scoreReadout.point.hoursFormatted
                ? [{ label: t('Duration'), value: scoreReadout.point.hoursFormatted }]
                : []),
            ]}
          />
        )}
        <div className={`w-full ${isAndroidApp ? 'h-[250px]' : 'h-[280px]'}`}>
          {effectiveTab === 'duration' ? (
            durationData.length > 0 ? (
              <ZoomFrame zoom={durationZoom} className="w-full h-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={durationZoom.rows}
                  margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  {...durationReadout.chartProps}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-line))" vertical={false} />

                  <ReferenceArea
                    y1={7.0}
                    y2={9.0}
                    fill="rgba(129, 140, 248, 0.08)"
                    strokeOpacity={0}
                  />

                  <ReferenceLine
                    y={targetHours}
                    stroke="#818CF8"
                    strokeDasharray="4 4"
                    label={{
                      value: 'Target 8h',
                      fill: '#818CF8',
                      fontSize: 10,
                      position: 'right',
                    }}
                  />

                  <XAxis
                    dataKey="id"
                    tickFormatter={(v) => formatDateShort(v)}
                    stroke="#64748B"
                    fontSize={10}
                    tickLine={false}
                    axisLine={{ stroke: 'rgb(var(--c-line))' }}
                  />
                  <YAxis
                    domain={[0, 'auto']}
                    stroke="#64748B"
                    tick={{ fill: '#94A3B8', fontSize: 10 }}
                    fontSize={10}
                    width={32}
                    tickLine={false}
                    axisLine={{ stroke: 'rgb(var(--c-line))' }}
                    unit="h"
                  />

                  <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} isAnimationActive={false} />

                  <Bar dataKey="hours" radius={[4, 4, 0, 0]}>
                    {durationData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={getDurationColor(entry.hours)} />
                    ))}
                  </Bar>
                  <Line
                    type="monotone"
                    dataKey="hours7d"
                    stroke="rgb(var(--c-slate-200))"
                    strokeWidth={2}
                    strokeDasharray="5 3"
                    dot={false}
                    activeDot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
              </ZoomFrame>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center text-center gap-1.5 bg-v-raised rounded-xl border border-v-line px-6">
                <Moon className="w-5 h-5 text-slate-500" />
                <span className="text-sm font-bold text-white">{t('No sleep duration data')}</span>
                <span className="text-xs text-slate-400 max-w-md">
                  {t('No recorded sleep duration values were found in your synced wellness history.')}
                </span>
              </div>
            )
          ) : scoreData.length > 0 ? (
            <ZoomFrame zoom={scoreZoom} className="w-full h-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={scoreZoom.rows}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                {...scoreReadout.chartProps}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-line))" vertical={false} />

                <ReferenceArea
                  y1={85}
                  y2={100}
                  fill="rgba(0, 229, 163, 0.08)"
                  strokeOpacity={0}
                />

                <ReferenceLine
                  y={70}
                  stroke="#F59E0B"
                  strokeDasharray="3 3"
                  label={{
                    value: 'Min Good (70%)',
                    fill: '#F59E0B',
                    fontSize: 10,
                    position: 'right',
                  }}
                />

                <XAxis
                  dataKey="id"
                  tickFormatter={(v) => formatDateShort(v)}
                  stroke="#64748B"
                  fontSize={10}
                  tickLine={false}
                  axisLine={{ stroke: 'rgb(var(--c-line))' }}
                />
                <YAxis
                  domain={[0, 100]}
                  stroke="#64748B"
                  tick={{ fill: '#94A3B8', fontSize: 10 }}
                  fontSize={10}
                  width={34}
                  tickLine={false}
                  axisLine={{ stroke: 'rgb(var(--c-line))' }}
                  unit="%"
                />

                <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} isAnimationActive={false} />

                <Bar dataKey="score" radius={[4, 4, 0, 0]}>
                  {scoreData.map((entry, index) => (
                    <Cell key={`cell-score-${index}`} fill={getScoreColor(entry.score)} />
                  ))}
                </Bar>
                  <Line
                    type="monotone"
                    dataKey="score7d"
                    stroke="rgb(var(--c-slate-200))"
                    strokeWidth={2}
                    strokeDasharray="5 3"
                    dot={false}
                    activeDot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
              </ComposedChart>
            </ResponsiveContainer>
            </ZoomFrame>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center text-center gap-1.5 bg-v-raised rounded-xl border border-v-line px-6">
              <Moon className="w-5 h-5 text-slate-500" />
              <span className="text-sm font-bold text-white">{t('No sleep score data')}</span>
              <span className="text-xs text-slate-400 max-w-md">
                {t('No recorded sleep quality scores were found in your synced wellness history.')}
              </span>
            </div>
          )}
        </div>
        </>
      )}

      {/* Android Controls & Compact Stats Below Chart */}
      {isAndroidApp ? (
        <div className="mt-3 pt-3 border-t border-white/5 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center bg-v-raised-2 p-0.5 rounded-xl border border-v-line">
              <button
                onClick={() => setActiveTab('duration')}
                className={`px-2 py-1 text-[11px] font-bold rounded-lg transition-all ${
                  effectiveTab === 'duration'
                    ? 'bg-v-indigo text-on-accent shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('Duration')}
              </button>
              <button
                onClick={() => setActiveTab('score')}
                className={`px-2 py-1 text-[11px] font-bold rounded-lg transition-all ${
                  effectiveTab === 'score'
                    ? 'bg-v-indigo text-on-accent shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('Score')}
              </button>
              {hasRealStagesData && (
                <button
                  onClick={() => setActiveTab('stages')}
                  className={`px-2 py-1 text-[11px] font-bold rounded-lg transition-all ${
                    effectiveTab === 'stages'
                      ? 'bg-v-indigo text-on-accent shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('Stages')}
                </button>
              )}
              {hasScheduleData && (
                <button
                  onClick={() => setActiveTab('schedule')}
                  className={`px-2 py-1 text-[11px] font-bold rounded-lg transition-all ${
                    effectiveTab === 'schedule'
                      ? 'bg-v-indigo text-on-accent shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('Sleep times')}
                </button>
              )}
            </div>

            <div className="flex items-center bg-v-raised-2 p-0.5 rounded-xl border border-v-line">
              <RangePicker presets={dayPresets([14, 30, 90, 180])} years={years} value={range} onChange={setRange} />
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-3 pt-3 border-t border-white/5 flex items-center justify-between text-xs text-slate-400 flex-wrap gap-2">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-v-mint" />
              <span>{t('Optimal (85%+)')}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-v-sky" />
              <span>{t('Good (70–84%)')}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-v-amber" />
              <span>{t('Fair (<70%)')}</span>
            </div>
          </div>
          <div className="flex items-center gap-1 text-slate-500 text-[11px]">
            <Moon className="w-3.5 h-3.5 text-v-indigo" />
            <span>{t('Recorded sleep data from your wellness log')}</span>
          </div>
        </div>
      )}
    </div>
  );
};
