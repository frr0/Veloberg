import { Heart } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { StatStrip } from '../StatStrip';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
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
import { hrvStatus as weekHrvStatus } from '../../utils/statusInsights';
interface HrvChartProps {
  data: Wellness[];
}


export const HrvChart: React.FC<HrvChartProps> = ({ data }) => {
  const [range, setRange] = useState<ChartRange>({ kind: 'last', days: 90 });
  const years = useMemo(() => yearsOf((data ?? []).map((d) => d.id)), [data]);

  // Process only real recorded HRV values with 7-day rolling average
  const chartData = useMemo(() => {
    if (!data || data.length === 0) return [];

    const sorted = [...data]
      .filter((d) => typeof d.hrv === 'number' && Number.isFinite(d.hrv) && d.hrv > 0)
      .sort((a, b) => new Date(a.id).getTime() - new Date(b.id).getTime());

    const bounds = rangeBounds(range);
    // The 7-day average looks back past the start of the range, so its first days are full weeks too.
    return sorted.map((item, idx) => {
      const windowStart = Math.max(0, idx - 6);
      const windowItems = sorted.slice(windowStart, idx + 1);
      const avg7d =
        windowItems.reduce((acc, curr) => acc + (curr.hrv as number), 0) / windowItems.length;

      return {
        id: item.id,
        hrv: item.hrv as number,
        hrv7d: Math.round(avg7d * 10) / 10,
      };
    }).filter((row) => inBounds(row.id, bounds));
  }, [data, range]);

  // Baseline computation: mean +/- 0.5 std dev on real recorded values
  const { baselineLow, baselineHigh, todayHrv, avg7d, hrvStatus } = useMemo(() => {
    if (chartData.length === 0) {
      return {
        baselineLow: null as number | null,
        baselineHigh: null as number | null,
        todayHrv: null as number | null,
        avg7d: null as number | null,
        hrvStatus: null as { label: string; color: string; desc: string } | null,
      };
    }

    const allHrv = chartData.map((d) => d.hrv);
    const mean = allHrv.reduce((a, b) => a + b, 0) / allHrv.length;
    const variance =
      allHrv.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / allHrv.length;
    const stdDev = Math.sqrt(variance);
    const halfBand = Math.max(3, Math.round(stdDev * 0.75));
    const low = Math.max(1, Math.round(mean - halfBand));
    const high = Math.round(mean + halfBand);

    const latest = chartData[chartData.length - 1];
    const latestVal = latest.hrv;
    const latest7d = latest.hrv7d;

    let status = {
      label: t('Balanced'),
      color: '#00E5A3',
      desc: t('Autonomic nervous system is recovered and responsive'),
    };

    if (latestVal < low) {
      status = {
        label: t('Suppressed'),
        color: '#F59E0B',
        desc: t('Elevated sympathetic stress or training fatigue detected'),
      };
    } else if (latestVal > high) {
      status = {
        label: t('Elevated'),
        color: '#38BDF8',
        desc: t('High parasympathetic activity above personal baseline'),
      };
    }

    return {
      baselineLow: chartData.length >= 3 ? low : null,
      baselineHigh: chartData.length >= 3 ? high : null,
      todayHrv: latestVal,
      avg7d: latest7d,
      hrvStatus: status,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- getLang(): recomputed when the language changes
  }, [chartData, getLang()]);
  // The 7-day status of the HRV status block, so the badge here says the same thing.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- getLang(): recomputed when the language changes
  const weekStatus = useMemo(() => weekHrvStatus(data ?? []), [data, getLang()]);
  const zoom = useChartZoom(chartData);
  const readout = useChartReadout<{ id: string; hrv: number; hrv7d: number }>(zoom.rows, chartData[chartData.length - 1] ?? null, zoom.tapped);


  const isAndroidApp = useIsMobile();

  return (
    <div className={`${isAndroidApp ? 'py-4' : 'py-6'} border-y border-white/10`}>
      {/* Top Header */}
      <div className="flex items-center justify-between gap-3 mb-5 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold tracking-[0.14em] text-v-mint uppercase">
              {t('Heart Rate Variability (rMSSD)')}
            </span>
            <span
              className="px-2.5 py-0.5 rounded-full text-[10px] font-bold"
              style={{ backgroundColor: `${weekStatus.color}18`, color: weekStatus.color }}
            >
              {weekStatus.label}
            </span>
          </div>
          <h3 className="text-base sm:text-lg font-black text-white mt-0.5 tracking-tight">
            {t('Autonomic Recovery & Parasympathetic Tone')}
          </h3>
        </div>

        {/* Range Selector (Desktop / Web only in header) */}
        {!isAndroidApp && (
          <div className="flex items-center gap-1.5">
            <RangePicker presets={dayPresets([14, 30, 90, 180])} years={years} value={range} onChange={setRange} />
          </div>
        )}
      </div>

      {/* Hero Stats (Desktop / Web only in header) */}
      <StatStrip
        className={isAndroidApp ? 'mb-4' : 'mb-6'}
        items={[
          {
            label: t('Latest HRV'),
            value: todayHrv ?? '--',
            unit: todayHrv !== null ? t('ms') : undefined,
            sub: hrvStatus ? hrvStatus.label : t('No data'),
            subColor: hrvStatus?.color,
            color: '#00E5A3',
          },
          {
            label: t('7-Day Rolling Avg'),
            value: avg7d ?? '--',
            unit: avg7d !== null ? t('ms') : undefined,
            sub: t('Smoothed trend'),
            valueColor: '#00E5A3',
            color: '#38BDF8',
          },
          {
            label: t('Normal Baseline'),
            value: baselineLow !== null && baselineHigh !== null ? `${baselineLow}–${baselineHigh}` : '--',
            unit: baselineLow !== null ? t('ms') : undefined,
            sub: t('Personal range'),
            color: '#94A3B8',
          },
          {
            label: t('Readiness State'),
            value: weekStatus.label,
            valueColor: weekStatus.color,
            sub:
              weekStatus.avg7 !== null && weekStatus.baseline
                ? t('7-day avg {avg} ms, normal {low}-{high}', {
                    avg: weekStatus.avg7,
                    low: weekStatus.baseline.low,
                    high: weekStatus.baseline.high,
                  })
                : t('Insufficient HRV data'),
            color: '#64748B',
          },
        ]}
      />

      {/* Legend (Desktop / Web only in header) */}
      {!isAndroidApp && chartData.length > 0 && (
        <div className="flex items-center gap-5 text-xs mb-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm bg-v-mint/40 border border-v-mint" />
            <span className="text-slate-300">{t('Daily rMSSD (ms)')}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-1 rounded-full bg-v-mint" />
            <span className="text-slate-300">{t('7-Day Rolling Avg')}</span>
          </div>
          {baselineLow !== null && baselineHigh !== null && (
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded bg-v-mint/10 border border-v-mint/30" />
              <span className="text-slate-300">{t('Baseline (')}{baselineLow}–{baselineHigh} {t('ms)')}</span>
            </div>
          )}
        </div>
      )}

      {chartData.length > 0 && readout.point && (
        <ChartReadout
          className="mb-2"
          label={formatDateShort(readout.point.id)}
          items={[
            { label: t('HRV'), value: `${readout.point.hrv} ${t('ms')}`, color: '#00E5A3' },
            { label: t('7-Day Avg'), value: `${readout.point.hrv7d} ${t('ms')}`, color: '#94A3B8' },
          ]}
        />
      )}
      {/* Chart Canvas */}
      <div className={`w-full ${isAndroidApp ? 'h-[250px]' : 'h-[280px]'}`}>
        {chartData.length > 0 ? (
          <ZoomFrame zoom={zoom} className="w-full h-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={zoom.rows}
              margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
             {...readout.chartProps}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-line))" vertical={false} />

              {/* Target Baseline Reference Area */}
              {baselineLow !== null && baselineHigh !== null && (
                <ReferenceArea
                  y1={baselineLow}
                  y2={baselineHigh}
                  fill="rgba(0, 229, 163, 0.08)"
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
                domain={['dataMin - 10', 'dataMax + 10']}
                stroke="#64748B"
                tick={{ fill: '#94A3B8', fontSize: 10 }}
                fontSize={10}
                width={32}
                tickLine={false}
                axisLine={{ stroke: 'rgb(var(--c-line))' }}
              />

              <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} isAnimationActive={false} />

              <Bar
                dataKey="hrv"
                fill="#00E5A3"
                opacity={0.35}
                radius={[4, 4, 0, 0]}
                name="Daily HRV"
              />

              <Line
                type="monotone"
                dataKey="hrv7d"
                stroke="#00E5A3"
                strokeWidth={3}
                dot={false}
                name="7-Day Avg"
              />
            </ComposedChart>
          </ResponsiveContainer>
          </ZoomFrame>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-center gap-1.5 bg-v-raised rounded-xl border border-v-line px-6">
            <Heart className="w-5 h-5 text-slate-500" />
            <span className="text-sm font-bold text-white">{t('No HRV data available')}</span>
            <span className="text-xs text-slate-400 max-w-md">
              {t('No recorded HRV (rMSSD) values were found in your synced wellness history.')}
            </span>
          </div>
        )}
      </div>

      {/* Android Controls & Compact Stats Below Chart */}
      {isAndroidApp ? (
        <div className="mt-3 pt-3 border-t border-white/5 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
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
            <Heart className="w-3.5 h-3.5 text-v-mint" />
            <span>
              {hrvStatus ? (
                <>
                  {t('Current Status:')} <strong className="text-white">{hrvStatus.desc}</strong>
                </>
              ) : (
                t('No HRV data recorded')
              )}
            </span>
          </div>
          <span className="text-slate-500 text-[11px]">
            {t('Recorded rMSSD values from your wellness log')}
          </span>
        </div>
      )}
    </div>
  );
};
