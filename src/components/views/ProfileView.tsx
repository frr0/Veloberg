import {
  Heart,
  LogOut,
  RefreshCw,
  Scale,
  Zap,
  Bluetooth,
  Gauge,
  Sliders,
  Volume2,
} from 'lucide-react';
import { profileValues } from '../../utils/athleteProfile';
import React from 'react';
import { WhatsNewSection } from '../WhatsNewSection';
import { useAuth, useRiderSettings, useTrainingData } from '../../context/AppContext';
import { UserSettings } from '../../types';
import { DataSourcesCard } from '../DataSourcesCard';
import { DeleteAccountSection } from '../DeleteAccountSection';
import { FtpSourceCard } from '../FtpSourceCard';

import { getLang, t } from '../../i18n';
import { LanguageToggle } from '../LanguageToggle';
import { ThemeToggle } from '../ThemeToggle';
interface ProfileViewProps {
  settings?: UserSettings;
  onOpenSettings?: () => void;
  onOpenBluetooth?: () => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  settings,
  onOpenSettings,
  onOpenBluetooth,
}) => {
  const { isSupabaseMode, authUser, credentials, logout } = useAuth();
  const { useImperial, toggleUnits, ftpInfo, riderSex, saveRiderSex } = useRiderSettings();
  const { athlete, wellness, refreshData, isRefreshing } = useTrainingData();

  const isDemo = credentials?.isDemo;
  const displayName = athlete?.name || athlete?.firstname || t('Athlete');
  // Values of the connected service first (profile, then the latest daily data), the app settings last.
  const profile = profileValues(athlete, wellness);
  const effectiveFtp = profile.ftp || settings?.ftp || null;
  const effectiveMaxHr = profile.maxHR || settings?.maxHeartRate || null;
  const effectiveRestHr = profile.restingHR || settings?.restingHeartRate || null;
  const effectiveWeightKg = profile.weight || settings?.riderWeightKg || null;

  return (
    <div className="space-y-10 max-w-3xl mx-auto animate-fadeIn pb-10">
      {/* Athlete Hero Band */}
      <section className="pb-8 border-b border-white/10">
        <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint block mb-4">
          {t('Athlete Profile')}
        </span>
        <div className="flex items-center gap-5 mb-8">
          {athlete?.profile_medium ? (
            <img
              src={athlete.profile_medium}
              alt={displayName}
              referrerPolicy="no-referrer"
              decoding="async"
              className="w-16 h-16 rounded-full object-cover border-2 border-v-mint"
            />
          ) : (
            <div className="w-16 h-16 rounded-full bg-v-mint/10 border border-v-mint/30 flex items-center justify-center text-v-mint font-black text-2xl">
              {displayName.charAt(0).toUpperCase()}
            </div>
          )}

          <div>
            <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight">{displayName}</h2>
            {(athlete?.city || athlete?.country) && (
              <span className="text-xs text-slate-400 block mt-0.5">
                {[athlete.city, athlete.country].filter(Boolean).join(', ')}
              </span>
            )}
            <span className="inline-block mt-2 text-[10px] font-bold uppercase tracking-widest text-slate-500">
              {t('Athlete ID:')} {athlete?.id || credentials?.athleteId || '0'}
            </span>
          </div>
        </div>

        {/* Baselines Grid (Card-Free Left-Accent Columns) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-6">
          <div className="pl-3.5 border-l-2 border-[#FC5200]/70">
            <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">
              <Zap className="w-3 h-3 text-[#FC5200]" />
              {t('FTP')}
            </div>
            <span className="text-xl font-black text-white tabular-nums">
              {effectiveFtp !== null ? `${effectiveFtp} W` : '--'}
            </span>
            {ftpInfo.used && (
              <span className="block text-[10px] text-slate-500 mt-0.5">
                {ftpInfo.used === 'manual' ? t('Typed by you') : ftpInfo.used === 'veloberg' ? t('Estimated by Veloberg') : t('From your connected app')}
              </span>
            )}
          </div>

          <div className="pl-3.5 border-l-2 border-red-400/70">
            <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">
              <Heart className="w-3 h-3 text-red-400" />
              {t('Rest HR')}
            </div>
            <span className="text-xl font-black text-white tabular-nums">
              {effectiveRestHr !== null ? `${effectiveRestHr} bpm` : '--'}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-red-500/70">
            <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">
              <Heart className="w-3 h-3 text-red-500" />
              {t('Max HR')}
            </div>
            <span className="text-xl font-black text-white tabular-nums">
              {effectiveMaxHr !== null ? `${effectiveMaxHr} bpm` : '--'}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-cyan/70">
            <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">
              <Scale className="w-3 h-3 text-v-cyan" />
              {t('Weight')}
            </div>
            <span className="text-xl font-black text-white tabular-nums">
              {effectiveWeightKg === null
                ? '--'
                : useImperial
                ? `${(effectiveWeightKg * 2.20462).toFixed(1)} lbs`
                : `${effectiveWeightKg.toFixed(1)} kg`}
            </span>
          </div>
        </div>

        {/* Sex: picks Coggan's table for the power levels. */}
        {!isDemo && (
          <div className="mt-7 flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{t('Sex')}</span>
            <div className="flex rounded-full bg-white/5 p-0.5 text-[11px] font-bold">
              {([
                ['M', t('Male')],
                ['F', t('Female')],
                [null, t('Not set')],
              ] as const).map(([value, label]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => saveRiderSex(value)}
                  aria-pressed={riderSex === value}
                  className={`px-3 py-1 rounded-full transition-colors ${
                    riderSex === value ? 'bg-white/10 text-white' : 'text-v-muted hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-500 basis-full sm:basis-auto">
              {riderSex === null && (athlete?.sex === 'M' || athlete?.sex === 'F')
                ? t('From your connected app: {sex}.', { sex: athlete.sex === 'M' ? t('Male') : t('Female') })
                : riderSex === null
                ? t('Without it, the power levels use the average of the tables for men and women.')
                : t('Picks the table of the power levels.')}
            </span>
          </div>
        )}
      </section>

      <FtpSourceCard />

      {/* Smart Trainer & Physics Settings */}
      <section className="pb-8 border-b border-white/10 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint flex items-center gap-2">
            <Gauge className="w-4 h-4 text-v-mint" />
            <span>{t('Smart Trainer & Cycling Physics')}</span>
          </h3>
          {onOpenSettings && (
            <button
              onClick={onOpenSettings}
              className="px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-xs font-bold text-v-mint transition-colors"
            >
              {t('Configure Parameters')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 text-xs">
          <div className="pl-3.5 border-l-2 border-white/20">
            <span className="text-slate-400 text-[10px] uppercase tracking-widest font-bold block mb-1">{t('Bike Weight')}</span>
            <span className="font-black text-white text-base tabular-nums">{settings?.bikeWeightKg ?? 9} {t('kg')}</span>
          </div>
          <div className="pl-3.5 border-l-2 border-white/20">
            <span className="text-slate-400 text-[10px] uppercase tracking-widest font-bold block mb-1">{t('CdA (Aero Drag)')}</span>
            <span className="font-black text-white text-base tabular-nums">{settings?.cda ?? 0.32} m²</span>
          </div>
          <div className="pl-3.5 border-l-2 border-v-mint/70">
            <span className="text-slate-400 text-[10px] uppercase tracking-widest font-bold block mb-1">{t('Speed Source')}</span>
            <span className="font-black text-v-mint text-sm uppercase">
              {settings?.speedSource === 'physics' ? t('Virtual Physics') : t('Flywheel')}
            </span>
          </div>
          <div className="pl-3.5 border-l-2 border-white/20">
            <span className="text-slate-400 text-[10px] uppercase tracking-widest font-bold block mb-1">{t('Sound Audio Cues')}</span>
            <span className="font-black text-white text-base">
              {settings?.soundAlerts ? t('Enabled') : t('Muted')}
            </span>
          </div>
        </div>

        {onOpenBluetooth && (
          <div className="pt-4 border-t border-white/10 flex items-center justify-between gap-4">
            <div>
              <span className="text-sm font-bold text-white block">{t('Bluetooth Hardware Sensors')}</span>
              <span className="text-xs text-slate-400">
                {t('Connect Smart Trainer (FTMS), Crank Cadence, or Heart Rate strap')}
              </span>
            </div>
            <button
              onClick={onOpenBluetooth}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-v-mint/15 hover:bg-v-mint/25 text-xs font-bold text-v-mint transition-colors shrink-0"
            >
              <Bluetooth className="w-3.5 h-3.5" />
              <span>{t('Sensors')}</span>
            </button>
          </div>
        )}
      </section>

      {/* Data Sources (Intervals.icu, Strava, Garmin .FIT) in Supabase mode */}
      <DataSourcesCard />

      {/* Preferences & Units */}
      <section className="pb-8 border-b border-white/10 space-y-1">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint mb-4">
          {isSupabaseMode ? t('Preferences & Sync') : t('Preferences & Intervals.icu Sync')}
        </h3>

        <div className="flex items-center justify-between py-4 border-b border-white/10">
          <div>
            <span className="text-sm font-bold text-white block">{t('Language')}</span>
            <span className="text-xs text-slate-400">{getLang() === 'it' ? 'Italiano' : 'English'}</span>
          </div>
          <LanguageToggle />
        </div>

        <div className="flex items-center justify-between gap-3 py-4 border-b border-white/10">
          <div className="min-w-0">
            <span className="text-sm font-bold text-white block">{t('Theme')}</span>
            <span className="text-xs text-slate-400">{t('System follows the setting of this device')}</span>
          </div>
          <ThemeToggle className="shrink-0" />
        </div>

        <div className="flex items-center justify-between py-4 border-b border-white/10">
          <div>
            <span className="text-sm font-bold text-white block">{t('Units of Measurement')}</span>
            <span className="text-xs text-slate-400">
              {useImperial ? t('Imperial (Miles, Feet, Lbs)') : t('Metric (Kilometers, Meters, Kg)')}
            </span>
          </div>
          <button
            onClick={toggleUnits}
            className="px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-xs font-bold text-v-mint transition-colors"
          >
            {t('Switch to')} {useImperial ? t('Metric') : t('Imperial')}
          </button>
        </div>

        <div className="flex items-center justify-between py-4 border-b border-white/10">
          <div>
            <span className="text-sm font-bold text-white block">{t('Connection Type')}</span>
            <span className="text-xs text-slate-400">
              {isDemo
                ? t('Running in Simulated Demo Mode')
                : isSupabaseMode
                ? t('Supabase account ({email})', { email: authUser?.email || t('signed in') })
                : t('Connected directly to Intervals.icu API')}
            </span>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-xs font-extrabold uppercase ${
              isDemo ? 'bg-amber-500/15 text-amber-400' : 'bg-v-mint/15 text-v-mint'
            }`}
          >
            {isDemo ? t('Demo Mode') : isSupabaseMode ? t('Supabase DB') : t('Live Sync')}
          </span>
        </div>

        <div className="flex items-center justify-between py-4">
          <div>
            <span className="text-sm font-bold text-white block">{t('Force Re-sync')}</span>
            <span className="text-xs text-slate-400">{t('Pull freshest workouts, wellness, and events')}</span>
          </div>
          <button
            onClick={refreshData}
            disabled={isRefreshing}
            className="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-xs font-bold text-white transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-v-mint' : ''}`} />
            <span>{t('Sync Now')}</span>
          </button>
        </div>
      </section>

      <WhatsNewSection />

      {isSupabaseMode && !isDemo && <DeleteAccountSection />}

      {/* Sign out / disconnect */}
      <div className="text-center pt-2">
        <button
          onClick={logout}
          className="inline-flex items-center gap-2 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 font-bold text-xs uppercase tracking-wider py-2.5 px-6 rounded-full transition-all"
        >
          <LogOut className="w-4 h-4" />
          <span>{isSupabaseMode ? t('Sign Out') : t('Disconnect Intervals.icu Account')}</span>
        </button>
        <span className="text-[11px] text-slate-500 block mt-3">
          {t('Veloberg • Unified Smart Cycling & Intervals Platform')}
        </span>
        <span className="text-[11px] text-slate-500 block mt-1 font-mono">
          {t('Version')} {__APP_VERSION__}
        </span>
        <div className="flex items-center justify-center gap-4 mt-3 text-[11px] text-slate-500">
          <a
            href="/privacy.html"
            target="_blank"
            rel="noopener"
            className="hover:text-slate-300 underline underline-offset-2"
          >
            {t('Privacy Policy')}
          </a>
          <span className="text-slate-600">{t('·')}</span>
          <a
            href="/termini.html"
            target="_blank"
            rel="noopener"
            className="hover:text-slate-300 underline underline-offset-2"
          >
            {t('Terms of Service')}
          </a>
        </div>
      </div>
    </div>
  );
};
