import React, { useMemo, useState } from 'react';
import { Bar, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useRiderSettings } from '../../context/AppContext';
import { useActivityHistory } from '../../hooks/useActivityHistory';
import { getLocale, t } from '../../i18n';
import { formatDateShort } from '../../utils/formatters';
import { powerZoneSecs, rollingAverage, weeklyVolume, weeklyZones } from '../../utils/trainingStats';
import { RangePicker, weekPresets } from './RangePicker';
import { weeksOfRange, yearsOf, type ChartRange } from '../../utils/chartRange';
import { POWER_ZONES_CONFIG } from '../../utils/zones';
import { StatStrip } from '../StatStrip';
import { ChartReadout, NO_TOOLTIP, READOUT_CURSOR, useChartReadout } from './ChartReadout';
import { ChartEmpty, ChartSection, Segmented } from './ChartSection';
import { useChartZoom, ZoomFrame } from './ChartZoom';

const lastWeeksRange = (count: number): ChartRange => weekPresets([count])[0].range;
const weekRangePresets = () => [...weekPresets([12, 26, 52]), { range: { kind: 'all' } as ChartRange, label: t('ALL') }];

/** Years with rides, and the first ride day ("All" starts there). */
function useActivityYears(activities: { start_date_local?: string }[]) {
  return useMemo(() => {
    const days = activities.map((a) => a.start_date_local?.slice(0, 10)).filter((d): d is string => Boolean(d));
    return { years: yearsOf(days), firstDay: days.length ? days.reduce((a, b) => (a < b ? a : b)) : null };
  }, [activities]);
}

const fmt = (v: number, decimals = 0) =>
  v.toLocaleString(getLocale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

const hoursText = (h: number) => {
  const total = Math.round(h * 60);
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`;
};

type VolumeMetric = 'hours' | 'km' | 'climbM' | 'load';

interface VolumeRow {
  week: string;
  value: number;
  avg4: number;
  hours: number;
  km: number;
  climbM: number;
  load: number;
  rides: number;
}

/** Fitness: hours, distance, climbing or load of every week, with the 4-week average. */
export const WeeklyVolumeChart: React.FC = () => {
  const { useImperial } = useRiderSettings();
  const { activities } = useActivityHistory();
  const [range, setRange] = useState<ChartRange>(() => lastWeeksRange(26));
  const { years, firstDay } = useActivityYears(activities);
  const [metric, setMetric] = useState<VolumeMetric>('hours');

  const metrics: { id: VolumeMetric; label: string; color: string; unit: string; decimals: number }[] = [
    { id: 'hours', label: t('Hours'), color: '#38BDF8', unit: 'h', decimals: 1 },
    { id: 'km', label: useImperial ? 'mi' : 'km', color: '#00E5A3', unit: useImperial ? 'mi' : 'km', decimals: 0 },
    { id: 'climbM', label: t('Climbing'), color: '#6DD58C', unit: useImperial ? 'ft' : 'm', decimals: 0 },
    { id: 'load', label: t('Load'), color: '#FC5200', unit: '', decimals: 0 },
  ];
  const active = metrics.find((m) => m.id === metric)!;
  const convert = (row: { hours: number; km: number; climbM: number; load: number }, m: VolumeMetric) =>
    m === 'km' ? (useImperial ? row.km * 0.621371 : row.km) : m === 'climbM' ? (useImperial ? row.climbM * 3.28084 : row.climbM) : row[m];

  const rows = useMemo<VolumeRow[]>(() => {
    const volume = weeklyVolume(activities, weeksOfRange(range, { firstDay }));
    const values = volume.map((w) => convert(w, metric));
    const avg = rollingAverage(values, 4);
    return volume.map((w, i) => ({ ...w, value: values[i], avg4: avg[i] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activities, range, firstDay, metric, useImperial]);

  const zoom = useChartZoom(rows, { band: true });
  const latest = rows[rows.length - 1] ?? null;
  const { point, chartProps } = useChartReadout<VolumeRow>(zoom.rows, latest, zoom.tapped);
  const total = rows.reduce((a, r) => a + r.value, 0);
  const avgWeek = rows.length ? total / rows.length : 0;
  const best = rows.reduce<VolumeRow | null>((b, r) => (!b || r.value > b.value ? r : b), null);
  const show = (v: number) => (metric === 'hours' ? hoursText(v) : `${fmt(v, 0)}${active.unit ? ` ${active.unit}` : ''}`);
  const empty = rows.every((r) => r.rides === 0);

  return (
    <ChartSection
      kicker={t('Training volume')}
      title={t('Weekly volume')}
      description={t('Rides of every week (indoor included), with the average of the last 4 weeks as a line.')}
      color={active.color}
      controls={
        <>
          <Segmented options={metrics.map((m) => ({ id: m.id, label: m.label }))} value={metric} onChange={setMetric} />
          <RangePicker presets={weekRangePresets()} years={years} value={range} onChange={setRange} />
        </>
      }
    >
      {empty ? (
        <ChartEmpty>{t('No rides in this period.')}</ChartEmpty>
      ) : (
        <>
          <StatStrip
            wide
            className="mb-3"
            items={[
              { key: 'this', label: range.kind === 'last' ? t('This week') : t('Last week of the period'), value: show(latest?.value ?? 0), color: active.color, valueColor: active.color },
              { key: 'avg', label: t('Weekly average'), value: show(avgWeek), color: '#94A3B8' },
              {
                key: 'best',
                label: t('Biggest week'),
                value: best ? show(best.value) : '--',
                sub: best ? t('Week of {date}', { date: formatDateShort(best.week) }) : undefined,
                color: '#94A3B8',
              },
            ]}
          />
          <ChartReadout
            className="mb-2"
            label={point ? t('Week of {date}', { date: formatDateShort(point.week) }) : undefined}
            items={
              point
                ? [
                    { label: active.label, value: show(point.value), color: active.color },
                    { label: t('4-week avg'), value: show(point.avg4), color: '#94A3B8' },
                    { label: t('Rides'), value: point.rides },
                    ...(metric !== 'hours' ? [{ label: t('Hours'), value: hoursText(point.hours) }] : []),
                  ]
                : []
            }
          />
          <div className="w-full h-[200px] sm:h-[230px]">
            <ZoomFrame zoom={zoom} className="w-full h-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={zoom.rows} margin={{ top: 6, right: 6, left: 0, bottom: 0 }} {...chartProps}>
                  <XAxis
                    dataKey="week"
                    tickFormatter={(v) => formatDateShort(v)}
                    stroke="#64748B"
                    fontSize={10}
                    tickLine={false}
                    axisLine={{ stroke: 'rgb(var(--c-grid))' }}
                    minTickGap={24}
                  />
                  <YAxis
                    stroke="#64748B"
                    tick={{ fill: 'rgb(var(--c-muted-2))', fontSize: 10 }}
                    width={40}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v: number) => (v >= 1000 ? `${fmt(v / 1000, 1)}k` : fmt(v, 0))}
                  />
                  <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} isAnimationActive={false} />
                  <Bar dataKey="value" fill={active.color} fillOpacity={0.8} radius={[3, 3, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                  <Line
                    type="monotone"
                    dataKey="avg4"
                    stroke="rgb(var(--c-slate-200))"
                    strokeWidth={1.5}
                    strokeDasharray="5 3"
                    dot={false}
                    activeDot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </ZoomFrame>
          </div>
        </>
      )}
    </ChartSection>
  );
};

const HR_ZONE_COLORS = ['#94A3B8', '#38BDF8', '#10B981', '#F59E0B', '#EF4444', '#FB923C', '#C084FC'];

interface ZoneRow {
  week: string;
  total: number;
  [zone: `z${number}`]: number;
}

/** Fitness: hours in each power or heart rate zone, week by week. */
export const WeeklyZonesChart: React.FC = () => {
  const { activities } = useActivityHistory();
  const [range, setRange] = useState<ChartRange>(() => lastWeeksRange(12));
  const { years, firstDay } = useActivityYears(activities);
  const [chosen, setKind] = useState<'power' | 'hr' | null>(null);
  // Power when the rides carry power zone times, heart rate otherwise.
  const hasPower = useMemo(() => activities.some((act) => powerZoneSecs(act).some((v) => v > 0)), [activities]);
  const kind = chosen ?? (hasPower ? 'power' : 'hr');

  const { rows, zoneCount } = useMemo(() => {
    const data = weeklyZones(activities, weeksOfRange(range, { firstDay }), kind);
    const count = Math.min(7, Math.max(0, ...data.map((d) => d.zones.length)));
    return {
      zoneCount: count,
      rows: data.map((d) => {
        const row: ZoneRow = { week: d.week, total: d.total };
        for (let z = 0; z < count; z++) row[`z${z + 1}`] = d.zones[z] ?? 0;
        return row;
      }),
    };
  }, [activities, range, firstDay, kind]);

  const colors = kind === 'power' ? POWER_ZONES_CONFIG.map((z) => z.color) : HR_ZONE_COLORS;
  const zoom = useChartZoom(rows, { band: true });
  const { point, chartProps } = useChartReadout<ZoneRow>(zoom.rows, rows[rows.length - 1] ?? null, zoom.tapped);

  // Share of the period in the low zones (Z1-Z2) and the high ones (Z5 and up).
  const sums = Array.from({ length: zoneCount }, (_, z) => rows.reduce((a, r) => a + (r[`z${z + 1}`] ?? 0), 0));
  const all = sums.reduce((a, b) => a + b, 0);
  const share = (from: number, to: number) => (all > 0 ? (sums.slice(from, to).reduce((a, b) => a + b, 0) / all) * 100 : 0);

  return (
    <ChartSection
      kicker={t('Intensity distribution')}
      title={t('Time in zones by week')}
      description={t('How the hours of each week split across the zones: mostly low with a little high is the polarized pattern.')}
      color="#FACC15"
      controls={
        <>
          <Segmented
            options={[
              { id: 'power', label: t('Power') },
              { id: 'hr', label: t('Heart Rate') },
            ]}
            value={kind}
            onChange={setKind}
          />
          <RangePicker presets={weekRangePresets()} years={years} value={range} onChange={setRange} />
        </>
      }
    >
      {all === 0 ? (
        <ChartEmpty>
          {kind === 'power'
            ? t('No power zone times in this period. Intervals.icu computes them for rides with power.')
            : t('No heart rate zone times in this period.')}
        </ChartEmpty>
      ) : (
        <>
          <StatStrip
            wide
            className="mb-3"
            items={[
              { key: 'low', label: t('Z1-Z2 (easy)'), value: `${fmt(share(0, 2))}%`, color: colors[1] },
              { key: 'mid', label: t('Z3-Z4 (tempo, threshold)'), value: `${fmt(share(2, 4))}%`, color: colors[3] },
              { key: 'high', label: t('Z5 and up (hard)'), value: `${fmt(share(4, zoneCount))}%`, color: colors[4] },
            ]}
          />
          <ChartReadout
            className="mb-2"
            label={point ? t('Week of {date}', { date: formatDateShort(point.week) }) : undefined}
            items={
              point
                ? [
                    { label: t('Total'), value: hoursText(point.total) },
                    ...Array.from({ length: zoneCount }, (_, z) => ({
                      label: `Z${z + 1}`,
                      value: hoursText(point[`z${z + 1}`] ?? 0),
                      color: colors[z],
                    })).filter((item, z) => (point[`z${z + 1}`] ?? 0) > 0),
                  ]
                : []
            }
          />
          <div className="w-full h-[200px] sm:h-[230px]">
            <ZoomFrame zoom={zoom} className="w-full h-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={zoom.rows} margin={{ top: 6, right: 6, left: 0, bottom: 0 }} {...chartProps}>
                  <XAxis
                    dataKey="week"
                    tickFormatter={(v) => formatDateShort(v)}
                    stroke="#64748B"
                    fontSize={10}
                    tickLine={false}
                    axisLine={{ stroke: 'rgb(var(--c-grid))' }}
                    minTickGap={24}
                  />
                  <YAxis
                    stroke="#64748B"
                    tick={{ fill: 'rgb(var(--c-muted-2))', fontSize: 10 }}
                    width={32}
                    tickLine={false}
                    axisLine={false}
                    unit="h"
                    tickFormatter={(v: number) => fmt(v, 0)}
                  />
                  <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} isAnimationActive={false} />
                  {Array.from({ length: zoneCount }, (_, z) => (
                    <Bar
                      key={z}
                      dataKey={`z${z + 1}`}
                      stackId="zones"
                      fill={colors[z]}
                      maxBarSize={22}
                      isAnimationActive={false}
                      radius={z === zoneCount - 1 ? [3, 3, 0, 0] : undefined}
                    />
                  ))}
                </ComposedChart>
              </ResponsiveContainer>
            </ZoomFrame>
          </div>
          <div className="mt-2 flex items-center gap-3 flex-wrap text-[10px] text-slate-400">
            {Array.from({ length: zoneCount }, (_, z) => (
              <span key={z} className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: colors[z] }} />Z{z + 1}
              </span>
            ))}
          </div>
        </>
      )}
    </ChartSection>
  );
};
