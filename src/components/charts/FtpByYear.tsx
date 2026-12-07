import { Zap } from 'lucide-react';
import React, { useMemo } from 'react';
import { useActivityHistory } from '../../hooks/useActivityHistory';
import { usePowerCurveFor } from '../../hooks/usePowerCurveFor';
import { t } from '../../i18n';
import { powerCurveIdFor } from '../../services/records';
import type { Activity } from '../../types/intervals';
import { bestTwentyMinutes, FTP_TEST_FACTOR } from '../../utils/ftpSource';
import { isRide } from '../../utils/rideRecords';

interface YearFtp {
  year: number;
  /** FTP set in the connected app on the last ride of the year that recorded one. */
  setFtp: number | null;
  /** Lowest and highest FTP set during the year. */
  low: number | null;
  high: number | null;
}

/** The FTP each ride was analysed with, grouped by year, newest year first. */
function ftpByYear(activities: Activity[]): YearFtp[] {
  const byYear = new Map<number, { day: string; ftp: number }[]>();
  for (const act of activities) {
    const year = Number(act.start_date_local?.slice(0, 4));
    if (!isRide(act.type) || !(year > 1990)) continue;
    const list = byYear.get(year) ?? [];
    const ftp = typeof act.icu_ftp === 'number' && act.icu_ftp > 0 ? Math.round(act.icu_ftp) : null;
    if (ftp !== null) list.push({ day: act.start_date_local, ftp });
    byYear.set(year, list);
  }
  return [...byYear.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, list]) => {
      if (list.length === 0) return { year, setFtp: null, low: null, high: null };
      const sorted = [...list].sort((a, b) => a.day.localeCompare(b.day));
      const values = sorted.map((r) => r.ftp);
      return { year, setFtp: sorted[sorted.length - 1].ftp, low: Math.min(...values), high: Math.max(...values) };
    });
}

const YearRow: React.FC<{ row: YearFtp }> = ({ row }) => {
  const curve = usePowerCurveFor(powerCurveIdFor(row.year));
  const twenty = bestTwentyMinutes(curve.series);
  const estimate = twenty !== null ? Math.round(twenty * FTP_TEST_FACTOR) : null;
  const pending = curve.loading ? '...' : '--';
  return (
    <tr className="border-b border-white/5 last:border-0">
      <td className="py-2.5 pr-4 font-bold text-white">{row.year}</td>
      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-white">
        {row.setFtp !== null ? `${row.setFtp} W` : '--'}
        {row.low !== null && row.high !== null && row.low !== row.high && (
          <span className="block text-[10px] text-v-muted">
            {row.low}-{row.high} W
          </span>
        )}
      </td>
      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-300">{twenty !== null ? `${Math.round(twenty)} W` : pending}</td>
      <td className="py-2.5 text-right font-mono tabular-nums font-bold text-[#FC5200]">{estimate !== null ? `${estimate} W` : pending}</td>
    </tr>
  );
};

/** Fitness: the FTP of each year, as set in the connected app and as estimated from that year's best 20 minutes. */
export const FtpByYear: React.FC = () => {
  const { activities, complete } = useActivityHistory();
  const rows = useMemo(() => ftpByYear(activities), [activities]);
  if (rows.length === 0) return null;
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <Zap className="w-4 h-4 text-[#FC5200]" />
        <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#FC5200]">{t('FTP by year')}</h4>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-white/10 text-[10px] uppercase tracking-[0.12em] text-v-muted">
              <th className="py-2 pr-4 text-left font-bold">{t('Year')}</th>
              <th className="py-2 pr-4 text-right font-bold">{t('FTP set')}</th>
              <th className="py-2 pr-4 text-right font-bold">{t('Best 20 min')}</th>
              <th className="py-2 text-right font-bold">{t('Veloberg estimate')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <YearRow key={row.year} row={row} />
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-v-muted leading-relaxed max-w-3xl">
        {t('FTP set: the FTP in your connected app on the last ride of the year (with its range when it changed). Veloberg estimate: {pct}% of the best 20 minutes of that year, which matches your threshold only if that effort was all-out.', {
          pct: Math.round(FTP_TEST_FACTOR * 100),
        })}
        {!complete && ` ${t('Loading the older years...')}`}
      </p>
    </section>
  );
};
