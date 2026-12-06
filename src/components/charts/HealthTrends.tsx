import React from 'react';
import { getLocale, t } from '../../i18n';
import { Wellness, WellnessSportInfo } from '../../types/intervals';
import { TrendChart, TrendRow } from './TrendChart';

/**
 * Daily series from the Intervals.icu wellness records that the other charts do not cover.
 * A chart appears only when the athlete has enough recorded days: no empty charts.
 */

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function countValues(rows: TrendRow[]): number {
  return rows.filter((r) => r.value !== null).length;
}

function rideInfo(w: Wellness): WellnessSportInfo | null {
  const list = Array.isArray(w.sportInfo) ? w.sportInfo : [];
  return list.find((s) => s.type === 'Ride' && num(s.eftp) !== null) ?? list.find((s) => num(s.eftp) !== null) ?? null;
}

function series(wellness: Wellness[], pick: (w: Wellness) => Partial<TrendRow> & { value: number | null }): TrendRow[] {
  return wellness.map((w) => ({ id: w.id, ...pick(w) }));
}

// --- eFTP ---------------------------------------------------------------------

function eftpRows(wellness: Wellness[]): TrendRow[] {
  return series(wellness, (w) => {
    const info = rideInfo(w);
    return { value: num(info?.eftp), wPrime: num(info?.wPrime), pMax: num(info?.pMax) };
  });
}

export function hasEftpTrend(wellness: Wellness[]): boolean {
  return countValues(eftpRows(wellness)) >= 3;
}

/** Day-by-day eFTP estimated by Intervals.icu, with W' and Pmax in the readout. */
export const EftpTrendChart: React.FC<{ wellness: Wellness[] }> = ({ wellness }) => {
  const rows = eftpRows(wellness);
  if (countValues(rows) < 3) return null;
  return (
    <TrendChart
      kicker={t('Power')}
      title={t('Estimated FTP (eFTP)')}
      description={t('The FTP Intervals.icu estimates every day from your rides, with W′ and peak power.')}
      color="#FC5200"
      unit="W"
      kind="line"
      rows={rows}
      defaultRange="180"
      extraItems={(row) => [
        ...(num(row.wPrime) !== null
          ? [{ label: 'W′', value: `${((row.wPrime as number) / 1000).toLocaleString(getLocale(), { maximumFractionDigits: 1 })} kJ` }]
          : []),
        ...(num(row.pMax) !== null ? [{ label: t('Pmax'), value: `${Math.round(row.pMax as number)} W` }] : []),
      ]}
    />
  );
};

// --- Activity & body ----------------------------------------------------------

/** The daily series that each get their own entry in the Fitness chart menu. */
export type BodyTrendKey = 'ramp' | 'steps' | 'weight' | 'spo2' | 'respiration' | 'pressure';

interface BodyTrend {
  key: BodyTrendKey;
  rows: TrendRow[];
  minDays: number;
  render: (rows: TrendRow[]) => React.ReactElement;
}

function bodyTrends(wellness: Wellness[]): BodyTrend[] {
  const all: BodyTrend[] = [
    {
      key: 'ramp',
      minDays: 7,
      rows: series(wellness, (w) => ({ value: num(w.rampRate) })),
      render: (rows) => (
        <TrendChart
          kicker={t('Training load')}
          title={t('Ramp rate')}
          description={t('How fast fitness (CTL) is changing, in points per week. Above about 8 the load is rising quickly.')}
          color="#5B8CFF"
          unit={t('CTL/wk')}
          kind="bar"
          decimals={1}
          rows={rows}
          signColors={{ positive: '#5B8CFF', negative: '#F472B6' }}
        />
      ),
    },
    {
      key: 'steps',
      minDays: 7,
      rows: series(wellness, (w) => ({ value: num(w.steps), floors: num(w.floorsClimbed) })),
      render: (rows) => (
        <TrendChart
          kicker={t('Daily activity')}
          title={t('Steps')}
          color="#00E5A3"
          unit=""
          kind="bar"
          rows={rows}
          showAverage
          extraItems={(row) =>
            num(row.floors) !== null ? [{ label: t('Floors'), value: `${row.floors}` }] : []
          }
        />
      ),
    },
    {
      key: 'weight',
      minDays: 2,
      rows: series(wellness, (w) => ({ value: num(w.weight), bodyFat: num(w.bodyFat) })),
      render: (rows) => (
        <TrendChart
          kicker={t('Body')}
          title={t('Weight')}
          color="#FBBF24"
          unit="kg"
          kind="line"
          decimals={1}
          rows={rows}
          defaultRange="ALL"
          extraItems={(row) =>
            num(row.bodyFat) !== null ? [{ label: t('Body fat'), value: `${(row.bodyFat as number).toFixed(1)}%` }] : []
          }
        />
      ),
    },
    {
      key: 'spo2',
      minDays: 3,
      rows: series(wellness, (w) => ({ value: num(w.spO2) })),
      render: (rows) => (
        <TrendChart kicker={t('Body')} title={t('Blood oxygen (SpO2)')} color="#38BDF8" unit="%" kind="line" rows={rows} />
      ),
    },
    {
      key: 'respiration',
      minDays: 3,
      rows: series(wellness, (w) => ({ value: num(w.respiration) })),
      render: (rows) => (
        <TrendChart
          kicker={t('Body')}
          title={t('Respiration rate')}
          color="#A855F7"
          unit={t('br/min')}
          kind="line"
          decimals={1}
          rows={rows}
        />
      ),
    },
    {
      key: 'pressure',
      minDays: 3,
      rows: series(wellness, (w) => ({ value: num(w.systolic), diastolic: num(w.diastolic) })),
      render: (rows) => (
        <TrendChart
          kicker={t('Body')}
          title={t('Blood pressure')}
          color="#EF4444"
          unit="mmHg"
          kind="line"
          rows={rows}
          defaultRange="ALL"
          extraItems={(row) =>
            num(row.diastolic) !== null ? [{ label: t('Diastolic'), value: `${row.diastolic} mmHg` }] : []
          }
        />
      ),
    },
  ];
  return all.filter((trend) => countValues(trend.rows) >= trend.minDays);
}

/** The body series the athlete records on enough days to draw a chart, in menu order. */
export function availableBodyTrends(wellness: Wellness[]): BodyTrendKey[] {
  return bodyTrends(wellness).map((trend) => trend.key);
}

/** One body series (ramp rate, steps, weight...), or nothing when there is too little data. */
export const BodyTrendChart: React.FC<{ wellness: Wellness[]; trend: BodyTrendKey }> = ({ wellness, trend }) => {
  const found = bodyTrends(wellness).find((item) => item.key === trend);
  return found ? found.render(found.rows) : null;
};
