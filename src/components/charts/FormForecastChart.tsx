import React, { useMemo, useState } from 'react';
import { ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useTrainingData } from '../../context/AppContext';
import { t } from '../../i18n';
import { formatDateShort, getFormStatus } from '../../utils/formatters';
import { forecastForm } from '../../utils/trainingStats';
import { StatStrip } from '../StatStrip';
import { ChartReadout, NO_TOOLTIP, READOUT_CURSOR, useChartReadout } from './ChartReadout';
import { ChartEmpty, ChartSection, Segmented } from './ChartSection';
import { useChartZoom, ZoomFrame } from './ChartZoom';

type Ahead = '14' | '28' | '42';

interface Row {
  day: string;
  future: boolean;
  ctl: number | null;
  atl: number | null;
  tsb: number | null;
  fctl: number | null;
  fatl: number | null;
  ftsb: number | null;
  planned: number;
}

const CTL = '#5B8CFF';
const ATL = '#F472B6';
const TSB = '#FACC15';

const isoToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Fitness: where fitness, fatigue and form are heading. The last four weeks as
 * measured, then a projection from today's values and the load of the planned
 * workouts (days without a plan count as rest).
 */
export const FormForecastChart: React.FC = () => {
  const { wellness, events } = useTrainingData();
  const [ahead, setAhead] = useState<Ahead>('28');
  const today = isoToday();

  const { rows, plannedCount } = useMemo(() => {
    const measured = [...wellness]
      .filter((w) => typeof w.ctl === 'number' && typeof w.atl === 'number' && w.id <= today)
      .sort((a, b) => a.id.localeCompare(b.id));
    const last = measured[measured.length - 1];
    if (!last) return { rows: [] as Row[], plannedCount: 0 };

    const planned = new Map<string, number>();
    let count = 0;
    for (const ev of events) {
      const day = (ev.start_date_local || '').slice(0, 10);
      if (!day || day <= last.id || ev.completed) continue;
      if (ev.category && ev.category !== 'WORKOUT' && ev.category !== 'RACE') continue;
      const load = typeof ev.load === 'number' && ev.load > 0 ? ev.load : 0;
      if (load <= 0) continue;
      planned.set(day, (planned.get(day) ?? 0) + load);
      count++;
    }

    const past: Row[] = measured.slice(-28).map((w) => {
      const tsb = typeof w.tsb === 'number' ? w.tsb : (w.ctl as number) - (w.atl as number);
      return { day: w.id, future: false, ctl: w.ctl!, atl: w.atl!, tsb, fctl: null, fatl: null, ftsb: null, planned: 0 };
    });
    // The projection starts on the last measured day so the dashed lines join the solid ones.
    const lastRow = past[past.length - 1];
    lastRow.fctl = lastRow.ctl;
    lastRow.fatl = lastRow.atl;
    lastRow.ftsb = lastRow.tsb;
    const future: Row[] = forecastForm({ day: last.id, ctl: last.ctl!, atl: last.atl! }, planned, Number(ahead)).map(
      (f) => ({
        day: f.day,
        future: true,
        ctl: null,
        atl: null,
        tsb: null,
        fctl: f.ctl,
        fatl: f.atl,
        ftsb: f.tsb,
        planned: f.load,
      })
    );
    return { rows: [...past, ...future], plannedCount: count };
  }, [wellness, events, ahead, today]);

  const zoom = useChartZoom(rows);
  const end = rows[rows.length - 1] ?? null;
  const { point, chartProps } = useChartReadout<Row>(zoom.rows, end, zoom.tapped);
  const future = rows.filter((r) => r.future);
  const peak = future.reduce<Row | null>((b, r) => (r.ftsb !== null && (!b || r.ftsb > (b.ftsb ?? -Infinity)) ? r : b), null);
  const plannedLoad = future.reduce((a, r) => a + r.planned, 0);
  const v = (r: Row | null, a: 'ctl' | 'atl' | 'tsb') => (r ? (r.future ? r[`f${a}`] : r[a]) : null);
  const n = (x: number | null) => (x === null ? '--' : Math.round(x));

  return (
    <ChartSection
      kicker={t('Form forecast')}
      title={t('Fitness and form ahead')}
      description={
        plannedCount > 0
          ? t('The last 4 weeks as measured, then the projection with the {n} planned workouts (dashed). Days without a plan count as rest.', { n: plannedCount })
          : t('No planned workouts with a load: the dashed lines show what rest alone would do. Plan workouts to see their effect.')
      }
      color={TSB}
      controls={
        <Segmented
          options={[
            { id: '14', label: t('2 weeks') },
            { id: '28', label: t('4 weeks') },
            { id: '42', label: t('6 weeks') },
          ]}
          value={ahead}
          onChange={setAhead}
        />
      }
    >
      {rows.length === 0 ? (
        <ChartEmpty>{t('No fitness data from Intervals.icu yet.')}</ChartEmpty>
      ) : (
        <>
          <StatStrip
            wide
            className="mb-3"
            items={[
              {
                key: 'end',
                label: t('Form on {date}', { date: end ? formatDateShort(end.day) : '' }),
                value: n(v(end, 'tsb')),
                sub: v(end, 'tsb') !== null ? getFormStatus(v(end, 'tsb')!).label : undefined,
                color: TSB,
                valueColor: TSB,
              },
              {
                key: 'peak',
                label: t('Freshest day'),
                value: peak ? n(peak.ftsb) : '--',
                sub: peak ? formatDateShort(peak.day) : undefined,
                color: '#00E5A3',
              },
              {
                key: 'fit',
                label: t('Fitness on {date}', { date: end ? formatDateShort(end.day) : '' }),
                value: n(v(end, 'ctl')),
                sub: t('Planned load {n}', { n: Math.round(plannedLoad) }),
                color: CTL,
                valueColor: CTL,
              },
            ]}
          />
          <ChartReadout
            className="mb-2"
            label={point ? `${formatDateShort(point.day)}${point.future ? ` · ${t('forecast')}` : ''}` : undefined}
            items={
              point
                ? [
                    { label: t('Fitness (CTL)'), value: n(v(point, 'ctl')), color: CTL },
                    { label: t('Fatigue (ATL)'), value: n(v(point, 'atl')), color: ATL },
                    { label: t('Form (TSB)'), value: n(v(point, 'tsb')), color: TSB },
                    // Always in the line (hidden on past days) so it wraps the same way for every day.
                    {
                      label: t('Planned load'),
                      value: Math.round(point.planned) || 0,
                      hidden: !(point.future && point.planned > 0),
                    },
                  ]
                : []
            }
          />
          <div className="w-full h-[220px] sm:h-[250px]">
            <ZoomFrame zoom={zoom} className="w-full h-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={zoom.rows} margin={{ top: 6, right: 6, left: 0, bottom: 0 }} {...chartProps}>
                  <XAxis
                    dataKey="day"
                    tickFormatter={(d) => formatDateShort(d)}
                    stroke="#64748B"
                    fontSize={10}
                    tickLine={false}
                    axisLine={{ stroke: 'rgb(var(--c-grid))' }}
                    minTickGap={24}
                  />
                  <YAxis stroke="#64748B" tick={{ fill: 'rgb(var(--c-muted-2))', fontSize: 10 }} width={32} tickLine={false} axisLine={false} />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" strokeDasharray="3 3" />
                  <ReferenceLine x={rows.find((r) => !r.future && r.fctl !== null)?.day} stroke="rgba(255,255,255,0.35)" label={{ value: t('Today'), fill: '#94A3B8', fontSize: 10, position: 'insideTopLeft' }} />
                  <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} isAnimationActive={false} />
                  {(
                    [
                      ['ctl', CTL],
                      ['atl', ATL],
                      ['tsb', TSB],
                    ] as const
                  ).map(([key, color]) => (
                    <React.Fragment key={key}>
                      <Line type="monotone" dataKey={key} stroke={color} strokeWidth={2} dot={false} activeDot={false} isAnimationActive={false} />
                      <Line
                        type="monotone"
                        dataKey={`f${key}`}
                        stroke={color}
                        strokeWidth={2}
                        strokeDasharray="5 4"
                        dot={false}
                        activeDot={false}
                        isAnimationActive={false}
                      />
                    </React.Fragment>
                  ))}
                </ComposedChart>
              </ResponsiveContainer>
            </ZoomFrame>
          </div>
        </>
      )}
    </ChartSection>
  );
};
