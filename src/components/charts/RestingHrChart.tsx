import { Activity } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { StatStrip } from '../StatStrip';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  ReferenceArea,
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

import { t, getLang } from '../../i18n';
import { ChartReadout, NO_TOOLTIP, READOUT_CURSOR, useChartReadout } from './ChartReadout';
import { useChartZoom, ZoomFrame } from './ChartZoom';
interface RestingHrChartProps {
  data: Wellness[];
  defaultRHR?: number | null;
}


export const RestingHrChart: React.FC<RestingHrChartProps> = ({
  data,
  defaultRHR = null,
}) => {
  const [range, setRange] = useState<ChartRange>({ kind: 'last', days: 90 });
  const years = useMemo(() => yearsOf((data ?? []).map((d) => d.id)), [data]);

  const chartData = useMemo(() => {
    if (!data || data.length === 0) return [];

    const sorted = [...data]
      .filter((d) => typeof d.restingHR === 'number' && Number.isFinite(d.restingHR) && d.restingHR > 0)
      .sort((a, b) => new Date(a.id).getTime() - new Date(b.id).getTime());

    const bounds = rangeBounds(range);
    // The 7-day average looks back past the start of the range, so its first days are full weeks too.
    return sorted.map((item, idx) => {
      const windowStart = Math.max(0, idx - 6);
      const windowItems = sorted.slice(windowStart, idx + 1);
      const avg7d =
        windowItems.reduce((acc, curr) => acc + (curr.restingHR as number), 0) /
        windowItems.length;

      return {
        id: item.id,
        restingHR: item.restingHR as number,
        rhr7d: Math.round(avg7d * 10) / 10,
      };
    }).filter((row) => inBounds(row.id, bounds));
  }, [data, range]);

  const { latestRhr, lowestRhr, avg7d, overallAvg, rhrAlert } = useMemo(() => {
    const profileFallback =
      typeof defaultRHR === 'number' && Number.isFinite(defaultRHR) && defaultRHR > 0
        ? defaultRHR
        : null;

    if (chartData.length === 0) {
      return {
        latestRhr: profileFallback,
        lowestRhr: null as number | null,
        avg7d: null as number | null,
        overallAvg: null as number | null,
        rhrAlert: null as { title: string; message: string; color: string } | null,
      };
    }

    const rhrValues = chartData.map((d) => d.restingHR);
    const min = Math.min(...rhrValues);
    const sum = rhrValues.reduce((a, b) => a + b, 0);
    const mean = Math.round((sum / rhrValues.length) * 10) / 10;

    const latest = chartData[chartData.length - 1];
    const latestVal = latest.restingHR;
    const latest7d = latest.rhr7d;

    let alert = null;
    if (latestVal > latest7d + 3) {
      alert = {
        title: t('Elevated Resting HR'),
        message: t('Elevated by +3 bpm or more above 7-day average.'),
        color: '#F59E0B',
      };
    } else if (latestVal <= min + 1) {
      alert = {
        title: t('Deep Recovery'),
        message: t('Near period low. Cardiovascular efficiency is primed.'),
        color: '#00E5A3',
      };
    }

    return {
      latestRhr: latestVal,
      lowestRhr: min,
      avg7d: latest7d,
      overallAvg: mean,
      rhrAlert: alert,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- getLang(): recomputed when the language changes
  }, [chartData, defaultRHR, getLang()]);
  const zoom = useChartZoom(chartData);
  const readout = useChartReadout<{ id: string; restingHR: number; rhr7d: number }>(zoom.rows, chartData[chartData.length - 1] ?? null, zoom.tapped);


  const isAndroidApp = useIsMobile();

  return (
    <div className={`${isAndroidApp ? 'py-4' : 'py-6'} border-y border-white/10`}>
      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-5 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold tracking-[0.14em] text-v-cyan uppercase">
              {t('Cardiovascular Efficiency')}
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-v-cyan/15 text-v-cyan">
              {t('Resting Heart Rate')}
            </span>
          </div>
          <h3 className="text-base sm:text-lg font-black text-white mt-0.5 tracking-tight">
            {t('Daily Resting HR & 7-Day Baseline Trend')}
          </h3>
        </div>

        {/* Range Selector (hidden on Android header, placed below) */}
        {!isAndroidApp && (
          <div className="flex items-center gap-1.5">
            <RangePicker presets={dayPresets([14, 30, 90, 180])} years={years} value={range} onChange={setRange} />
          </div>
        )}
      </div>

      {/* Hero Stats (hidden on Android header, placed below) */}
      <StatStrip
        className={isAndroidApp ? 'mb-4' : 'mb-6'}
        items={[
          {
            label: t('Latest Pulse'),
            value: latestRhr ?? '--',
            unit: latestRhr !== null ? t('bpm') : undefined,
            sub: chartData.length > 0 ? t('Morning waking pulse') : latestRhr !== null ? t('Profile value') : t('No data'),
            subColor: '#00B4D8',
            color: '#00B4D8',
          },
          {
            label: t('7-Day Rolling Avg'),
            value: avg7d ?? '--',
            unit: avg7d !== null ? t('bpm') : undefined,
            sub: t('Smoothed baseline'),
            valueColor: '#00B4D8',
            color: '#38BDF8',
          },
          {
            label: t('Lowest Recorded'),
            value: lowestRhr ?? '--',
            unit: lowestRhr !== null ? t('bpm') : undefined,
            sub: t('Period minimum'),
            valueColor: '#00E5A3',
            color: '#00E5A3',
          },
          {
            label: t('Period Average'),
            value: overallAvg ?? '--',
            unit: overallAvg !== null ? t('bpm') : undefined,
            sub: `${range}${t('-day mean')}`,
            color: '#94A3B8',
          },
        ]}
      />

      {chartData.length > 0 && readout.point && (
        <ChartReadout
          className="mb-2"
          label={formatDateShort(readout.point.id)}
          items={[
            { label: t('Resting HR'), value: `${readout.point.restingHR} ${t('bpm')}`, color: '#00B4D8' },
            { label: t('7-Day Avg'), value: `${readout.point.rhr7d} ${t('bpm')}`, color: '#94A3B8' },
          ]}
        />
      )}
      {/* Chart Canvas */}
      <div className={`w-full ${isAndroidApp ? 'h-[250px]' : 'h-[280px]'}`}>
        {chartData.length > 0 ? (
          <ZoomFrame zoom={zoom} className="w-full h-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={zoom.rows}
              margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
             {...readout.chartProps}>
              <defs>
                <linearGradient id="rhrCyan" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#00B4D8" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#00B4D8" stopOpacity={0.0} />
                </linearGradient>
              </defs>

              <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-line))" vertical={false} />

              {/* Optimal Range Reference Band (lowest to lowest+6) */}
              {lowestRhr !== null && (
                <ReferenceArea
                  y1={lowestRhr}
                  y2={lowestRhr + 6}
                  fill="rgba(0, 180, 216, 0.08)"
                  strokeOpacity={0}
                />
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
                domain={['dataMin - 5', 'dataMax + 5']}
                stroke="#64748B"
                tick={{ fill: '#94A3B8', fontSize: 10 }}
                fontSize={10}
                width={32}
                tickLine={false}
                axisLine={{ stroke: 'rgb(var(--c-line))' }}
              />

              <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} isAnimationActive={false} />

              <Area
                type="monotone"
                dataKey="restingHR"
                stroke="#00B4D8"
                strokeWidth={2.5}
                fill="url(#rhrCyan)"
                name="Resting HR"
              />

              <Line
                type="monotone"
                dataKey="rhr7d"
                stroke="#38BDF8"
                strokeWidth={2}
                strokeDasharray="4 4"
                dot={false}
                name="7-Day Avg"
              />
            </AreaChart>
          </ResponsiveContainer>
          </ZoomFrame>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-center gap-1.5 bg-v-raised rounded-xl border border-v-line px-6">
            <Activity className="w-5 h-5 text-slate-500" />
            <span className="text-sm font-bold text-white">{t('No Resting HR data available')}</span>
            <span className="text-xs text-slate-400 max-w-md">
              {t('No daily Resting HR values were found in your synced wellness history.')}
            </span>
          </div>
        )}
      </div>

      {/* Android Controls & Compact Stats Below Chart */}
      {isAndroidApp ? (
        <div className="mt-3 pt-3 border-t border-white/5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {t('Range:')}
            </span>
            <div className="flex items-center bg-v-raised-2 p-0.5 rounded-xl border border-v-line">
              <RangePicker presets={dayPresets([14, 30, 90, 180])} years={years} value={range} onChange={setRange} />
            </div>
          </div>

        </div>
      ) : (
        <div className="mt-3 pt-3 border-t border-white/5 flex items-center justify-between text-xs text-slate-400 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-3.5 h-3.5 text-v-cyan" />
            <span>
              {rhrAlert ? (
                <strong style={{ color: rhrAlert.color }}>
                  {rhrAlert.title}: {rhrAlert.message}
                </strong>
              ) : lowestRhr !== null ? (
                <span>
                  {t('Resting HR is steady within range (')}{lowestRhr}–{lowestRhr + 6} {t('bpm)')}
                </span>
              ) : (
                <span>{t('No daily Resting HR data recorded')}</span>
              )}
            </span>
          </div>
          <span className="text-slate-500 text-[11px]">
            {t('Recorded Resting HR values from your wellness log')}
          </span>
        </div>
      )}
    </div>
  );
};
