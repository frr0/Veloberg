import { Zap } from 'lucide-react';
import React from 'react';
import { useAuth, useRiderSettings } from '../context/AppContext';
import { t } from '../i18n';
import { FTP_LIMITS, FTP_TEST_FACTOR, RAMP_TEST_FACTOR, type FtpSource } from '../utils/ftpSource';
import { NumberInput } from './NumberInput';

/**
 * Profile: where the FTP comes from. The imported FTP of the connected app, a
 * value typed by the athlete, or Veloberg's estimate from the power curve.
 */
export const FtpSourceCard: React.FC = () => {
  const { credentials } = useAuth();
  const { ftpPrefs, ftpInfo, saveFtpPrefs } = useRiderSettings();
  const isDemo = Boolean(credentials?.isDemo);
  const manualValue = ftpPrefs.manualFtp ?? ftpInfo.watts ?? 250;

  const choose = (source: FtpSource) => {
    if (source === ftpPrefs.source) return;
    saveFtpPrefs({ source, manualFtp: source === 'manual' ? manualValue : ftpPrefs.manualFtp });
  };

  const estimate = ftpInfo.estimate;
  // An estimate well below the imported FTP: the best 20 minutes was most likely not all-out.
  const estimateLooksLow = estimate !== null && ftpInfo.imported !== null && estimate.watts < ftpInfo.imported * 0.95;
  const options: { source: FtpSource; title: string; value: string; note: string; warning?: string }[] = [
    {
      source: 'imported',
      title: t('From your connected app'),
      value: ftpInfo.imported !== null ? `${ftpInfo.imported} W` : '--',
      note:
        ftpInfo.imported !== null
          ? t('The FTP of your Intervals.icu or Strava profile, updated at every sync.')
          : t('Your connected app has no FTP yet.'),
    },
    {
      source: 'manual',
      title: t('Typed by you'),
      value: `${manualValue} W`,
      note: t('Kept as you type it: syncs and new rides never change it.'),
    },
    {
      source: 'veloberg',
      title: t('Estimated by Veloberg'),
      value: ftpInfo.fromTest && ftpInfo.test ? `${ftpInfo.test.watts} W` : estimate ? `${estimate.watts} W` : '--',
      note: ftpInfo.fromTest && ftpInfo.test
        ? ftpInfo.test.kind === 'ramp'
          ? t('Your ramp test of {date}: {pct}% of your best minute ({watts} W). A later ride that beats it raises it.', {
              date: new Date(ftpInfo.test.date).toLocaleDateString(),
              pct: Math.round(RAMP_TEST_FACTOR * 100),
              watts: ftpInfo.test.effortWatts,
            })
          : t('Your 20-minute FTP test of {date}: {pct}% of {watts} W. A later ride that beats it raises it.', {
              date: new Date(ftpInfo.test.date).toLocaleDateString(),
              pct: Math.round(FTP_TEST_FACTOR * 100),
              watts: ftpInfo.test.effortWatts,
            })
        : estimate
        ? t('{pct}% of your best 20 minutes ({watts} W, {period}). It replaces your FTP only when a ride beats it: easy rides never lower it. An FTP test in the Ride Studio (20 minutes or ramp) sets it, lower too.', {
            pct: Math.round(FTP_TEST_FACTOR * 100),
            watts: estimate.twentyMinWatts,
            period: estimate.curve === 'recent' ? t('last 42 days') : t('this season'),
          })
        : t('Needs a ride with at least 20 minutes of power data.'),
      warning: estimateLooksLow && !ftpInfo.test
        ? t('Well below the FTP of your connected app ({ftp} W): your best 20 minutes was probably not an all-out effort. A 20-minute test or a hard climb gives a real estimate.', {
            ftp: ftpInfo.imported ?? '',
          })
        : undefined,
    },
  ];

  return (
    <section className="pb-8 border-b border-white/10">
      <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint flex items-center gap-2 mb-2">
        <Zap className="w-4 h-4 text-[#FC5200]" />
        <span>{t('FTP source')}</span>
      </h3>
      <p className="text-xs text-slate-400 mb-4">
        {t('The FTP sets your power zones, workout targets, TSS and W/kg across the app.')}
      </p>

      <div role="radiogroup" aria-label={t('FTP source')} className="space-y-2">
        {options.map((o) => {
          const selected = ftpPrefs.source === o.source;
          return (
            <div
              key={o.source}
              role="radio"
              aria-checked={selected}
              tabIndex={0}
              onClick={() => !isDemo && choose(o.source)}
              onKeyDown={(e) => {
                if (isDemo || (e.key !== 'Enter' && e.key !== ' ')) return;
                e.preventDefault();
                choose(o.source);
              }}
              className={`flex items-start gap-3 rounded-xl border px-4 py-3 transition-colors ${
                isDemo ? 'cursor-default opacity-70' : 'cursor-pointer'
              } ${selected ? 'border-[#FC5200]/60 bg-[#FC5200]/[0.06]' : 'border-white/10 hover:border-white/25'}`}
            >
              <span
                className={`mt-0.5 w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${
                  selected ? 'border-[#FC5200]' : 'border-white/30'
                }`}
              >
                {selected && <span className="w-2 h-2 rounded-full bg-[#FC5200]" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-bold text-white">{o.title}</span>
                  {!(selected && o.source === 'manual') && (
                    <span className="text-sm font-black font-mono text-white tabular-nums shrink-0">{o.value}</span>
                  )}
                </div>
                <span className="block text-xs text-slate-400 mt-0.5">{o.note}</span>
                {o.warning && <span className="block text-xs text-amber-400 mt-1.5">{o.warning}</span>}
                {selected && o.source === 'manual' && (
                  <div className="flex items-center gap-2 mt-2.5" onClick={(e) => e.stopPropagation()}>
                    <NumberInput
                      integer
                      min={FTP_LIMITS.min}
                      max={FTP_LIMITS.max}
                      value={manualValue}
                      onChange={(watts) => saveFtpPrefs({ source: 'manual', manualFtp: watts })}
                      aria-label={t('Functional Threshold Power (FTP)')}
                      className="w-28 bg-v-panel-3 border border-v-line rounded-xl px-3 py-1.5 text-white font-mono text-base font-bold focus:outline-none focus:border-v-primary"
                    />
                    <span className="text-xs font-bold text-v-muted">{t('Watts')}</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {ftpInfo.used !== ftpInfo.chosen && (
        <p className="text-xs text-amber-400 mt-3">
          {ftpInfo.estimateBelowImported && estimate
            ? t('Your estimate ({estimate} W) is not above the FTP of your connected app: the app keeps {ftp} W until a ride beats it.', {
                estimate: estimate.watts,
                ftp: ftpInfo.imported ?? '',
              })
            : ftpInfo.used === 'imported'
            ? t('No value from this source yet: the app uses the FTP of your connected app for now.')
            : t('No value from this source yet.')}
        </p>
      )}
      {isDemo && <p className="text-xs text-v-muted mt-3">{t('The demo keeps its simulated FTP.')}</p>}
    </section>
  );
};
