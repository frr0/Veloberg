import { Award, Flame, Info, TrendingUp } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { StatStrip } from '../StatStrip';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { dayPresets, RangePicker } from './RangePicker';
import { inBounds, progressionLabel, rangeBounds, yearsOf, type ChartRange } from '../../utils/chartRange';
import { Wellness } from '../../types/intervals';
import { formatDateShort } from '../../utils/formatters';
import { useIsMobile } from '../../hooks/useIsMobile';

import { t } from '../../i18n';
import { ChartReadout, NO_TOOLTIP, READOUT_CURSOR, useChartReadout } from './ChartReadout';
import { useChartZoom, ZoomFrame } from './ChartZoom';
interface Vo2MaxChartProps {
  data: Wellness[];
  currentVo2Max?: number | null;
}


export const Vo2MaxChart: React.FC<Vo2MaxChartProps> = ({
  data,
  currentVo2Max = null,
}) => {
  const [range, setRange] = useState<ChartRange>({ kind: 'last', days: 90 });
  const years = useMemo(() => yearsOf((data ?? []).map((d) => d.id)), [data]);

  const chartData = useMemo(() => {
    if (!data || data.length === 0) return [];

    const sorted = [...data]
      .filter((d) => typeof d.vo2max === 'number' && Number.isFinite(d.vo2max) && d.vo2max > 0)
      .sort((a, b) => new Date(a.id).getTime() - new Date(b.id).getTime());

    const bounds = rangeBounds(range);
    const sliced = sorted.filter((d) => inBounds(d.id, bounds));

    return sliced.map((d) => ({
      id: d.id,
      vo2max: d.vo2max as number,
    }));
  }, [data, range]);
  const zoom = useChartZoom(chartData);
  const readout = useChartReadout<{ id: string; vo2max: number }>(zoom.rows, chartData[chartData.length - 1] ?? null, zoom.tapped);


  const latest =
    chartData.length > 0
      ? chartData[chartData.length - 1].vo2max
      : typeof currentVo2Max === 'number' && Number.isFinite(currentVo2Max) && currentVo2Max > 0
      ? currentVo2Max
      : null;
  const earliest = chartData.length > 0 ? chartData[0].vo2max : null;
  const change =
    chartData.length >= 2 && latest !== null && earliest !== null
      ? Math.round((latest - earliest) * 10) / 10
      : null;

  const getClassification = (score: number) => {
    if (score >= 56) return { tier: t('Superior'), color: '#A855F7', desc: t('Top 5% of athletes') };
    if (score >= 50) return { tier: t('Excellent'), color: '#00E5A3', desc: t('Top 15% aerobic capacity') };
    if (score >= 44) return { tier: t('Good'), color: '#38BDF8', desc: t('Above average fitness') };
    return { tier: t('Fair'), color: '#F59E0B', desc: t('Average aerobic baseline') };
  };

  const classification = latest !== null ? getClassification(latest) : null;
  const isAndroidApp = useIsMobile();

  return (
    <div className={`${isAndroidApp ? 'py-4' : 'py-6'} border-y border-white/10`}>
      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-5 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold tracking-[0.14em] text-v-purple uppercase">
              {t('Aerobic Capacity')}
            </span>
            {classification ? (
              <span
                className="px-2.5 py-0.5 rounded-full text-[10px] font-bold"
                style={{
                  backgroundColor: `${classification.color}18`,
                  color: classification.color,
                }}
              >
                {classification.tier} ({classification.desc})
              </span>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-white/5 text-slate-400">
                {t('No data')}
              </span>
            )}
          </div>
          <h3 className="text-base sm:text-lg font-black text-white mt-0.5 tracking-tight">
            {t('VO2 Max Progression & Aerobic Fitness Trend')}
          </h3>
        </div>

        {/* Range Selector (Desktop / Web only in header) */}
        {!isAndroidApp && (
          <div className="flex items-center gap-1.5">
            <RangePicker presets={dayPresets([14, 30, 90, 180])} years={years} value={range} onChange={setRange} />
          </div>
        )}
      </div>

      {/* Hero Stats Triplet (Desktop / Web only in header) */}
      <StatStrip
        className={isAndroidApp ? 'mb-4' : 'mb-6'}
        items={[
          {
            label: t('Current VO2 Max'),
            value: latest !== null ? latest.toFixed(1) : '--',
            unit: latest !== null ? t('ml/kg/min') : undefined,
            color: '#A855F7',
          },
          {
            label: progressionLabel(range),
            value: change === null ? '--' : change >= 0 ? `+${change.toFixed(1)}` : change.toFixed(1),
            unit: change !== null ? t('ml/kg/min') : undefined,
            valueColor: change === null ? '#94A3B8' : change >= 0 ? '#00E5A3' : '#EF4444',
            color: '#00E5A3',
          },
          {
            label: t('Aerobic Tier'),
            value: classification ? classification.tier : '--',
            sub: classification ? classification.desc : t('No VO2 Max recorded'),
            valueColor: classification?.color ?? '#94A3B8',
            color: '#94A3B8',
          },
        ]}
      />

      {chartData.length > 0 && readout.point && (
        <ChartReadout
          className="mb-2"
          label={formatDateShort(readout.point.id)}
          items={[
            { label: t('VO2 Max'), value: `${readout.point.vo2max} ${t('ml/kg/min')}`, color: '#A855F7' },
            { label: '', value: <span style={{ color: getClassification(readout.point.vo2max).color }}>{getClassification(readout.point.vo2max).tier}</span> },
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
                <linearGradient id="vo2Purple" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#A855F7" stopOpacity={0.4} />
                  <stop offset="95%" stopColor="#A855F7" stopOpacity={0.0} />
                </linearGradient>
              </defs>

              <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-line))" vertical={false} />

              {/* Superior Tier Reference Area (56+) */}
              <ReferenceArea
                y1={56}
                y2={65}
                fill="rgba(168, 85, 247, 0.06)"
                strokeOpacity={0}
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
                domain={['dataMin - 2', 'dataMax + 2']}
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
                dataKey="vo2max"
                stroke="#A855F7"
                strokeWidth={3}
                fill="url(#vo2Purple)"
                name="VO2 Max"
              />
            </AreaChart>
          </ResponsiveContainer>
          </ZoomFrame>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-center gap-1.5 bg-v-raised rounded-xl border border-v-line px-6">
            <Award className="w-5 h-5 text-slate-500" />
            <span className="text-sm font-bold text-white">{t('No VO2 Max data available')}</span>
            <span className="text-xs text-slate-400 max-w-md">
              {t('No recorded VO2 Max values were found in your synced wellness history.')}
            </span>
          </div>
        )}
      </div>

      {/* Android Controls & Compact Stats Below Chart */}
      {isAndroidApp ? (
        <div className="mt-3 pt-3 border-t border-white/5 space-y-2.5">
          {/* Controls: Range Selector */}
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
            <Info className="w-3.5 h-3.5 text-v-purple" />
            <span>
              {t('Superior zone (>56):')} <strong className="text-white">{t('Elite aerobic capacity')}</strong>
            </span>
          </div>
          <span className="text-slate-500 text-[11px]">
            {t('Recorded VO2 Max values from your wellness log')}
          </span>
        </div>
      )}
    </div>
  );
};
