import { AlertTriangle, Zap } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { StatStrip } from '../StatStrip';
import { useTrainingData } from '../../context/AppContext';
import type { Activity } from '../../types/intervals';
import { activityToOpen } from '../../utils/activityLookup';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { powerAtSecs } from '../../services/intervals/api';
import { PowerCurveData, PowerCurveReading, PowerCurveSeries } from '../../types/intervals';
import {
  CriticalPowerResult,
  CriticalPowerUnavailableReason,
  estimateCriticalPower,
} from '../../utils/criticalPower';
import { useIsMobile } from '../../hooks/useIsMobile';
import { usePowerCurveFor } from '../../hooks/usePowerCurveFor';
import { powerCurveIdFor } from '../../services/records';
import { YearSelect } from '../StatusPanels';

import { t } from '../../i18n';
import { ChartReadout, NO_TOOLTIP, READOUT_CURSOR, useChartReadout } from './ChartReadout';
import { useChartZoom, ZoomFrame } from './ChartZoom';
interface PowerCurveChartProps {
  data: PowerCurveData;
  ftp: number | null;
  isLoading?: boolean;
  /** Opens the activity behind a best; without it the bests are plain numbers. */
  onSelectActivity?: (activity: Activity) => void;
}

/** Why the critical power model has no estimate, in the language of this view. */
const CP_UNAVAILABLE_TEXT: Record<CriticalPowerUnavailableReason, string> = {
  'no-curve': 'Intervals.icu returned no power curve, so CP and W′ cannot be estimated.',
  'durations-missing':
    'The critical power model needs at least two efforts between 2 and 20 minutes: your curve does not cover them.',
  'durations-too-close':
    'The durations of your curve are too close together to fit the critical power model.',
  'model-not-applicable':
    'Your curve between 2 and 20 minutes does not fit the critical power model, so no estimate is shown.',
};

type PowerMetric = 'watts' | 'wkg';
type ComparisonMode = 'recent' | 'season';
/** Curve shown by the power duration curve (42 days, season or a year), kept on the device. */
const CURVE_MODE_KEY = 'velopulse_power_curve_mode';

interface ChartRow {
  secs: number;
  recentVal: number | null;
  seasonVal: number | null;
}

const BENCHMARKS: { secs: number; title: string; color: string }[] = [
  { secs: 5, title: '5s Sprint', color: '#FC5200' },
  { secs: 60, title: '1m Anaerobic', color: '#FC5200' },
  { secs: 300, title: '5m VO2 Max', color: '#38BDF8' },
  { secs: 1200, title: '20m Threshold', color: '#00E5A3' },
  { secs: 3600, title: '60m Hour', color: '#A855F7' },
];

export const AXIS_TICKS = [1, 5, 15, 30, 60, 120, 300, 600, 1200, 3600, 7200, 14400];

export function formatDurationLabel(secs: number): string {
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) {
    const minutes = secs / 60;
    return Number.isInteger(minutes) ? `${minutes}m` : `${minutes.toFixed(1)}m`;
  }
  const hours = secs / 3600;
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

function durationBand(secs: number): string {
  if (secs <= 15) return t('Neuromuscular');
  if (secs <= 120) return t('Anaerobic');
  if (secs <= 600) return t('VO2 Max');
  if (secs <= 3600) return t('Threshold');
  return t('Endurance');
}

function hasWkgValues(series: PowerCurveSeries | null): boolean {
  return !!series && series.samples.some((sample) => sample.wkg !== null);
}

export const PowerCurveChart: React.FC<PowerCurveChartProps> = ({
  data,
  ftp,
  isLoading = false,
  onSelectActivity,
}) => {
  const { activities } = useTrainingData();
  const [metric, setMetric] = useState<PowerMetric>('watts');
  // 42 days, season or a year: the choice is kept on this device.
  const [mode, setModeState] = useState<ComparisonMode | number>(() => {
    try {
      const saved = localStorage.getItem(CURVE_MODE_KEY);
      if (saved === 'season') return 'season';
      const year = Number(saved);
      return Number.isInteger(year) && year > 1990 ? year : 'recent';
    } catch {
      return 'recent';
    }
  });
  const setMode = (next: ComparisonMode | number) => {
    setModeState(next);
    try {
      localStorage.setItem(CURVE_MODE_KEY, String(next));
    } catch {
      // storage unavailable: kept for this visit only
    }
  };
  const year = typeof mode === 'number' ? mode : null;
  const yearCurve = usePowerCurveFor(year !== null ? powerCurveIdFor(year) : null);
  const yearSeries: PowerCurveSeries | null = yearCurve.series
    ? { ...yearCurve.series, label: String(year) }
    : null;

  const hasRecent = data.recent !== null;
  const hasSeason = data.season !== null;
  const hasWkg = hasWkgValues(data.recent) || hasWkgValues(data.season) || hasWkgValues(yearSeries);

  // The toggles never claim data that is missing: without a season curve, or
  // without a weight, the app falls back to what Intervals.icu really gave.
  // A year counts as the compared curve: drawn where the season is, dashed in cyan.
  const activeMode: ComparisonMode | 'year' =
    year !== null ? 'year' : hasRecent ? (mode === 'season' && hasSeason ? 'season' : 'recent') : 'season';
  const activeMetric: PowerMetric = metric === 'wkg' && hasWkg ? 'wkg' : 'watts';
  const compareSeries: PowerCurveSeries | null = activeMode === 'year' ? yearSeries : data.season;
  const activeSeries: PowerCurveSeries | null = activeMode === 'recent' ? data.recent : compareSeries;

  const chartRows = useMemo<ChartRow[]>(() => {
    const rowsBySecs = new Map<number, ChartRow>();

    const addSeries = (series: PowerCurveSeries | null, key: 'recentVal' | 'seasonVal') => {
      if (!series) return;
      for (const sample of series.samples) {
        const value = activeMetric === 'watts' ? sample.watts : sample.wkg;
        if (value === null) continue;
        const row = rowsBySecs.get(sample.secs) ?? {
          secs: sample.secs,
          recentVal: null,
          seasonVal: null,
        };
        row[key] = value;
        rowsBySecs.set(sample.secs, row);
      }
    };

    addSeries(data.recent, 'recentVal');
    addSeries(compareSeries, 'seasonVal');

    return Array.from(rowsBySecs.values()).sort((a, b) => a.secs - b.secs);
  }, [data.recent, compareSeries, activeMetric]);

  const xDomain = useMemo<[number, number]>(() => {
    if (chartRows.length === 0) return [1, 3600];
    return [chartRows[0].secs, chartRows[chartRows.length - 1].secs];
  }, [chartRows]);

  const xTicks = useMemo(
    () => AXIS_TICKS.filter((tick) => tick >= xDomain[0] && tick <= xDomain[1]),
    [xDomain]
  );

  const readings = useMemo<(PowerCurveReading | null)[]>(
    () =>
      BENCHMARKS.map((benchmark) =>
        activeSeries ? powerAtSecs(activeSeries.samples, benchmark.secs) : null
      ),
    [activeSeries]
  );

  // CP and W' fitted on the curve the user is looking at: switching between the
  // recent and the season curve re-fits the model on that curve.
  const criticalPower = useMemo<CriticalPowerResult>(
    () => estimateCriticalPower(activeSeries?.samples ?? null, activeSeries?.label ?? ''),
    [activeSeries]
  );

  const ftpWkg = ftp !== null && data.weightKg !== null ? ftp / data.weightKg : null;
  const ftpReference = activeMetric === 'watts' ? ftp : ftpWkg;

  const recentLabel = t(data.recent?.label ?? 'Recent');
  const seasonLabel = t(data.season?.label ?? 'Season');
  const compareLabel = activeMode === 'year' ? String(year) : seasonLabel;
  const hasChartData = chartRows.length > 0;

  const emptyMessage = isLoading
    ? t('Loading the power curves from Intervals.icu...')
    : t(data.error ?? 'No power data available for this athlete.');

  // The note must match the real reason, so it never blames a missing weight
  // when the problem is that Intervals.icu returned no curve at all.
  let footerNote: string;
  if (!hasChartData) {
    footerNote = t('No value is shown: this chart only reports data from Intervals.icu.');
  } else if (hasWkg) {
    footerNote = t('Values from Intervals.icu. "~" marks a duration interpolated between two samples.');
  } else if (data.weightKg === null) {
    footerNote = t('Intervals.icu has no weight on your profile: W/kg are not available.');
  } else {
    footerNote = t('Intervals.icu returned no W/kg for these curves.');
  }

  const formatValue = (value: number): string =>
    activeMetric === 'watts' ? `${Math.round(value)}` : value.toFixed(1);

  const unitLabel = activeMetric === 'watts' ? 'W' : 'W/kg';
  const zoom = useChartZoom(chartRows, {
    numericX: { value: (row) => row.secs, domain: xDomain as [number, number], log: true },
  });
  const zoomTicks = useMemo(
    () => (zoom.xDomain ? AXIS_TICKS.filter((tick) => tick >= zoom.xDomain![0] && tick <= zoom.xDomain![1]) : xTicks),
    [zoom.xDomain, xTicks]
  );
  const readout = useChartReadout<ChartRow>(
    zoom.rows,
    chartRows.find((row) => row.secs === 1200) ?? chartRows[chartRows.length - 1] ?? null,
    zoom.tapped
  );
  const isAndroidApp = useIsMobile();

  return (
    <div className={`${isAndroidApp ? 'py-4' : 'py-6'} border-y border-white/10`}>
      {/* Header & Controls */}
      <div className="flex items-center justify-between gap-3 mb-5 flex-wrap">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold tracking-[0.14em] text-[#FC5200] uppercase">
              {t('Power Duration Curve')}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FC5200]/15 text-[#FC5200]">
              {t('MMP & Best Efforts')}
            </span>
            {data.simulated && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-v-amber/15 text-v-amber">
                {t('Simulated demo data')}
              </span>
            )}
          </div>
          <h3 className="text-base sm:text-lg font-black text-white mt-0.5 tracking-tight">
            {t('Mean Maximal Power across Critical Durations')}
          </h3>
        </div>

        {/* Toggle Switches (Desktop / Web only in header) */}
        {!isAndroidApp && (
          <div className="flex items-center gap-3 flex-wrap">
            {/* Watts vs W/kg */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => setMetric('watts')}
                className={`px-3 py-1 text-xs font-bold rounded-full transition-all ${
                  activeMetric === 'watts'
                    ? 'bg-[#FC5200]/20 text-[#FC5200]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('Watts (W)')}
              </button>
              <button
                onClick={() => setMetric('wkg')}
                disabled={!hasWkg}
                title={hasWkg ? undefined : t('Add your weight on Intervals.icu to see W/kg')}
                className={`px-3 py-1 text-xs font-bold rounded-full transition-all ${
                  activeMetric === 'wkg'
                    ? 'bg-[#FC5200]/20 text-[#FC5200]'
                    : 'text-slate-400 hover:text-white'
                } ${hasWkg ? '' : 'opacity-40 cursor-not-allowed hover:text-slate-400'}`}
              >
                {t('W/kg')}
              </button>
            </div>

            <span className="h-4 w-[1px] bg-white/10" />

            {/* Recent vs Season */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => setMode('recent')}
                disabled={!hasRecent}
                className={`px-3 py-1 text-xs font-bold rounded-full transition-all ${
                  activeMode === 'recent'
                    ? 'bg-white/10 text-white'
                    : 'text-slate-400 hover:text-white'
                } ${hasRecent ? '' : 'opacity-40 cursor-not-allowed hover:text-slate-400'}`}
              >
                {recentLabel}
              </button>
              <button
                onClick={() => setMode('season')}
                disabled={!hasSeason}
                title={hasSeason ? undefined : t('Intervals.icu returned no season curve')}
                className={`px-3 py-1 text-xs font-bold rounded-full transition-all ${
                  activeMode === 'season'
                    ? 'bg-white/10 text-white'
                    : 'text-slate-400 hover:text-white'
                } ${hasSeason ? '' : 'opacity-40 cursor-not-allowed hover:text-slate-400'}`}
              >
                {seasonLabel}
              </button>
              <YearSelect value={year} onChange={(y) => setMode(y ?? 'season')} />
            </div>
          </div>
        )}
      </div>

      {/* Best power at the key durations; each one links to the ride that set it. */}
      <StatStrip
        wide
        className={isAndroidApp ? 'mb-4' : 'mb-6'}
        items={BENCHMARKS.map((benchmark, index) => {
          const reading = readings[index];
          const wkgText =
            reading && reading.wkg !== null ? `${reading.interpolated ? '~' : ''}${reading.wkg.toFixed(1)} W/kg` : '--';
          return {
            key: `b${benchmark.secs}`,
            label: t(benchmark.title),
            value: reading ? `${reading.interpolated ? '~' : ''}${reading.watts}` : '--',
            unit: reading ? 'W' : undefined,
            sub: wkgText,
            subColor: benchmark.color,
            color: benchmark.color,
            onClick:
              reading?.activityId && onSelectActivity
                ? () => onSelectActivity(activityToOpen(activities, reading.activityId!))
                : undefined,
          };
        })}
      />

      {/* Critical power model */}
      <div className={`py-4 border-y border-white/10 ${isAndroidApp ? 'mb-4' : 'mb-6'}`}>
        <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
              {t('Critical Power Model')}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-v-purple/15 text-v-purple">
              {t('Estimates')}
            </span>
          </div>
          {criticalPower.status === 'ok' && !isAndroidApp && (
            <span className="text-[10px] text-slate-500">
              {t('Fitted on')} {criticalPower.estimate.durationsSecs.length} {t('durations between 2 and 20 min of the')} {criticalPower.estimate.sourceLabel} {t('curve')}
            </span>
          )}
        </div>

        {criticalPower.status === 'ok' ? (
          <StatStrip
            items={[
              {
                label: t('CP (estimated)'),
                value: criticalPower.estimate.cpWatts,
                unit: 'W',
                valueColor: '#00E5A3',
                color: '#00E5A3',
              },
              {
                label: t('W′ (estimated)'),
                value: (criticalPower.estimate.wPrimeJoules / 1000).toFixed(1),
                unit: t('kJ'),
                valueColor: '#A855F7',
                color: '#A855F7',
              },
              {
                label: t('FTP (profile)'),
                value: ftp ?? '--',
                unit: ftp !== null ? 'W' : undefined,
                color: '#94A3B8',
              },
            ]}
          />
        ) : (
          <p className="text-xs text-slate-400">{t(CP_UNAVAILABLE_TEXT[criticalPower.reason])}</p>
        )}

        <p className="mt-2.5 text-[11px] text-slate-500">
          {t('Two-parameter critical power model (P = CP + W′/t), fitted on your Intervals.icu curve. These are estimates: they do not replace the FTP on your profile.')}
        </p>
      </div>

      {hasChartData && readout.point && (
        <ChartReadout
          className="mb-2"
          label={`${formatDurationLabel(readout.point.secs)} · ${durationBand(readout.point.secs)}`}
          items={[
            ...(readout.point.recentVal !== null
              ? [{ label: recentLabel, value: `${formatValue(readout.point.recentVal)} ${unitLabel}`, color: '#FC5200' }]
              : []),
            ...(readout.point.seasonVal !== null
              ? [{ label: compareLabel, value: `${formatValue(readout.point.seasonVal)} ${unitLabel}`, color: '#38BDF8' }]
              : []),
          ]}
        />
      )}
      {/* Chart Canvas */}
      <div className={`w-full ${isAndroidApp ? 'h-[250px]' : 'h-[280px]'}`}>
        {hasChartData ? (
          <ZoomFrame zoom={zoom} className="w-full h-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={zoom.rows}
              margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              {...readout.chartProps}
            >
              <defs>
                <linearGradient id="powerOrange" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#FC5200" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#FC5200" stopOpacity={0.0} />
                </linearGradient>
                <linearGradient id="seasonCyan" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#38BDF8" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#38BDF8" stopOpacity={0.0} />
                </linearGradient>
              </defs>

              <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-line))" vertical={false} />

              <XAxis
                dataKey="secs"
                type="number"
                scale="log"
                domain={zoom.xDomain ?? xDomain}
                ticks={zoomTicks}
                tickFormatter={formatDurationLabel}
                allowDataOverflow
                stroke="#64748B"
                fontSize={10}
                tickLine={false}
                axisLine={{ stroke: 'rgb(var(--c-line))' }}
              />
              <YAxis
                stroke="#64748B"
                tick={{ fill: '#94A3B8', fontSize: 10 }}
                width={36}
                fontSize={10}
                tickLine={false}
                axisLine={{ stroke: 'rgb(var(--c-line))' }}
                unit={activeMetric === 'watts' ? 'W' : ''}
              />

              {/* Reference FTP line */}
              {ftpReference !== null && (
                <ReferenceLine
                  y={ftpReference}
                  stroke="#00E5A3"
                  strokeDasharray="4 4"
                  label={{
                    value: `FTP ${activeMetric === 'watts' ? `${ftp}W` : `${ftpReference.toFixed(1)} W/kg`}`,
                    fill: '#00E5A3',
                    fontSize: 10,
                    position: 'right',
                  }}
                />
              )}

              <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} isAnimationActive={false} />

              {activeMode !== 'recent' && (
                <Area
                  type="monotone"
                  dataKey="seasonVal"
                  stroke="#38BDF8"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  fill="url(#seasonCyan)"
                  name={compareLabel}
                  dot={false}
                  connectNulls
                />
              )}

              {hasRecent && (
                <Area
                  type="monotone"
                  dataKey="recentVal"
                  stroke="#FC5200"
                  strokeWidth={3}
                  fill="url(#powerOrange)"
                  name={recentLabel}
                  dot={false}
                  connectNulls
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
          </ZoomFrame>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-center gap-2 bg-v-raised rounded-xl border border-v-line px-6">
            <AlertTriangle className="w-5 h-5 text-v-amber" />
            <span className="text-sm font-bold text-white">{t('Power curve not available')}</span>
            <span className="text-xs text-slate-400 max-w-md">{emptyMessage}</span>
          </div>
        )}
      </div>

      {/* Android Controls & Compact Stats Below Chart */}
      {isAndroidApp ? (
        <div className="mt-3 pt-3 border-t border-white/5 space-y-2.5">
          {/* Controls: Metric Switcher & Mode Selector */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center bg-v-raised-2 p-0.5 rounded-xl border border-v-line">
              <button
                onClick={() => setMetric('watts')}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all ${
                  activeMetric === 'watts'
                    ? 'bg-[#FC5200] text-on-accent shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('Watts (W)')}
              </button>
              <button
                onClick={() => setMetric('wkg')}
                disabled={!hasWkg}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all ${
                  activeMetric === 'wkg'
                    ? 'bg-[#FC5200] text-on-accent shadow'
                    : 'text-slate-400 hover:text-white'
                } ${hasWkg ? '' : 'opacity-40 cursor-not-allowed'}`}
              >
                {t('W/kg')}
              </button>
            </div>

            <div className="flex items-center bg-v-raised-2 p-0.5 rounded-xl border border-v-line">
              <button
                onClick={() => setMode('recent')}
                disabled={!hasRecent}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all ${
                  activeMode === 'recent'
                    ? 'bg-v-raised-3 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                } ${hasRecent ? '' : 'opacity-40 cursor-not-allowed'}`}
              >
                {recentLabel}
              </button>
              <button
                onClick={() => setMode('season')}
                disabled={!hasSeason}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all ${
                  activeMode === 'season'
                    ? 'bg-v-raised-3 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                } ${hasSeason ? '' : 'opacity-40 cursor-not-allowed'}`}
              >
                {seasonLabel}
              </button>
              <YearSelect value={year} onChange={(y) => setMode(y ?? 'season')} />
            </div>
          </div>

        </div>
      ) : (
        <div className="mt-3 pt-3 border-t border-white/5 flex items-center justify-between text-xs text-slate-400 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Zap className="w-3.5 h-3.5 text-[#FC5200]" />
            <span>
              {t('Functional Threshold Power:')}{' '}
              <strong className="text-white">{ftp !== null ? `${ftp} W` : '--'}</strong>
              {ftpWkg !== null ? ` (${ftpWkg.toFixed(1)} W/kg)` : ''}
            </span>
          </div>
          <span className="text-slate-500 text-[11px]">{footerNote}</span>
        </div>
      )}
    </div>
  );
};
