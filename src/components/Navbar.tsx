import {
  Activity,
  Calendar,
  Compass,
  Download,
  RefreshCw,
  TrendingUp,
  Zap,
} from 'lucide-react';
import React from 'react';
import { useAuth, useTrainingData } from '../context/AppContext';
import { BluetoothDevicesState } from '../types';
import { useIsMobile } from '../hooks/useIsMobile';
import { useCanInstallApp } from '../hooks/useInstallPrompt';
import { installApp } from '../utils/installPrompt';

import { t } from '../i18n';
import { LanguageToggle } from './LanguageToggle';
export type NavTab = 'dashboard' | 'ride' | 'fitness' | 'activities' | 'plan' | 'profile';

interface NavbarProps {
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  devicesState?: BluetoothDevicesState;
  onOpenBluetooth?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  onSelectTab,
}) => {
  const { credentials } = useAuth();
  const { athlete, isRefreshing, refreshData } = useTrainingData();

  const isDemo = credentials?.isDemo;
  const displayName = athlete?.firstname || athlete?.name || t('Athlete');
  const isAndroidApp = useIsMobile();
  const canInstall = useCanInstallApp();

  return (
    <>
      <header className="sticky top-0 z-30 pt-safe bg-v-page/85 backdrop-blur-md border-b border-white/10">
      <div className="w-full px-page">
        <div className="flex items-center justify-between h-16 gap-3">
          {/* Brand Logo & Name (matches landing page lockup) */}
          <div
            onClick={() => onSelectTab('dashboard')}
            className="flex items-center gap-2.5 shrink-0 cursor-pointer group"
          >
            <img
              src="/logo-mark.png"
              alt=""
              className="h-6 w-auto shrink-0 transition-transform group-hover:scale-105"
              aria-hidden="true"
            />
            <span className="text-base font-extrabold tracking-tight text-white leading-none">
              {t('Veloberg')}
            </span>
          </div>

          {/* Desktop Navigation Links */}
          <nav className="hidden lg:flex items-center gap-1 bg-v-panel/90 p-1.5 rounded-full border border-white/10">
            <button
              onClick={() => onSelectTab('dashboard')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold transition-all ${
                currentTab === 'dashboard'
                  ? 'bg-v-mint/15 text-v-mint'
                  : 'text-v-muted hover:text-white hover:bg-white/5'
              }`}
            >
              <Compass className="w-4 h-4" />
              <span>{t('Today')}</span>
            </button>

            <button
              onClick={() => onSelectTab('ride')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold transition-all ${
                currentTab === 'ride'
                  ? 'bg-v-mint/15 text-v-mint'
                  : 'text-v-muted hover:text-white hover:bg-white/5'
              }`}
            >
              <Zap className={`w-4 h-4 ${currentTab === 'ride' ? 'fill-current' : ''}`} />
              <span>{t('Ride')}</span>
            </button>

            <button
              onClick={() => onSelectTab('fitness')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold transition-all ${
                currentTab === 'fitness'
                  ? 'bg-v-mint/15 text-v-mint'
                  : 'text-v-muted hover:text-white hover:bg-white/5'
              }`}
            >
              <TrendingUp className="w-4 h-4" />
              <span>{t('Fitness & Form')}</span>
            </button>

            <button
              onClick={() => onSelectTab('activities')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold transition-all ${
                currentTab === 'activities'
                  ? 'bg-v-mint/15 text-v-mint'
                  : 'text-v-muted hover:text-white hover:bg-white/5'
              }`}
            >
              <Activity className="w-4 h-4" />
              <span>{t('Activities')}</span>
            </button>

            <button
              onClick={() => onSelectTab('plan')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold transition-all ${
                currentTab === 'plan'
                  ? 'bg-v-mint/15 text-v-mint'
                  : 'text-v-muted hover:text-white hover:bg-white/5'
              }`}
            >
              <Calendar className="w-4 h-4" />
              <span>{t('Plan')}</span>
            </button>
          </nav>

          {/* Right Action Icons & Hardware Indicators */}
          <div className="flex items-center gap-2">
            {/* The language lives in the Profile; the demo has no Profile, so it stays here. */}
            {isDemo && <LanguageToggle />}

            {/* Status Pill */}
            <span
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                isDemo
                  ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                  : 'bg-v-mint/10 text-v-mint border border-v-mint/20'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${isDemo ? 'bg-amber-400' : 'bg-v-mint animate-pulse'}`}
              />
              {isDemo ? t('Demo Mode') : t('Live API')}
            </span>

            {/* Install as an app (Chrome on Android and desktop, only while installable) */}
            {canInstall && (
              <button
                type="button"
                onClick={() => void installApp()}
                title={t('Install app')}
                className="h-9 px-2.5 rounded-xl bg-v-mint/10 hover:bg-v-mint/20 border border-v-mint/25 flex items-center gap-1.5 text-v-mint text-xs font-bold transition-colors"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">{t('Install app')}</span>
              </button>
            )}

            {/* Sync Button */}
            <button
              onClick={refreshData}
              disabled={isRefreshing}
              title={t('Sync data from Strava and Intervals.icu')}
              className="w-9 h-9 rounded-xl bg-v-panel hover:bg-v-raised border border-white/10 flex items-center justify-center text-slate-400 hover:text-white transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-v-mint' : ''}`} />
            </button>

            {/* Athlete Avatar (clickable for Profile; hidden in Demo mode) */}
            {!isDemo && (
              <div className="flex items-center gap-2 pl-2 border-l border-white/10">
                <button
                  type="button"
                  onClick={() => onSelectTab('profile')}
                  title={t('Athlete Profile')}
                  className={`rounded-full transition-all cursor-pointer ${
                    currentTab === 'profile'
                      ? 'ring-2 ring-v-mint ring-offset-2 ring-offset-v-page'
                      : 'hover:opacity-85'
                  }`}
                >
                  {athlete?.profile_medium ? (
                    <img
                      src={athlete.profile_medium}
                      alt={displayName}
                      referrerPolicy="no-referrer"
                      decoding="async"
                      className="w-8 h-8 rounded-full border border-v-mint object-cover"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-v-raised-2 border border-v-line flex items-center justify-center text-v-mint font-bold text-xs">
                      {displayName.charAt(0).toUpperCase()}
                    </div>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Mobile / Tablet Sub-Navigation Bar (Desktop/Web & iOS) */}
        {!isAndroidApp && (
          <div className="flex lg:hidden items-center justify-around py-2 border-t border-white/10 text-xs overflow-x-auto gap-1">
            <button
              onClick={() => onSelectTab('dashboard')}
              className={`px-3 py-1.5 font-bold rounded-full shrink-0 transition-all ${
                currentTab === 'dashboard' ? 'text-v-mint bg-v-mint/15' : 'text-v-muted'
              }`}
            >
              {t('Today')}
            </button>
            <button
              onClick={() => onSelectTab('ride')}
              className={`px-3 py-1.5 font-bold rounded-full shrink-0 flex items-center gap-1 transition-all ${
                currentTab === 'ride' ? 'text-v-mint bg-v-mint/15' : 'text-v-muted'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{t('Ride')}</span>
            </button>
            <button
              onClick={() => onSelectTab('fitness')}
              className={`px-3 py-1.5 font-bold rounded-full shrink-0 transition-all ${
                currentTab === 'fitness' ? 'text-v-mint bg-v-mint/15' : 'text-v-muted'
              }`}
            >
              {t('Fitness')}
            </button>
            <button
              onClick={() => onSelectTab('activities')}
              className={`px-3 py-1.5 font-bold rounded-full shrink-0 transition-all ${
                currentTab === 'activities' ? 'text-v-mint bg-v-mint/15' : 'text-v-muted'
              }`}
            >
              {t('Activities')}
            </button>
            <button
              onClick={() => onSelectTab('plan')}
              className={`px-3 py-1.5 font-bold rounded-full shrink-0 transition-all ${
                currentTab === 'plan' ? 'text-v-mint bg-v-mint/15' : 'text-v-muted'
              }`}
            >
              {t('Plan')}
            </button>
          </div>
        )}
      </div>
    </header>

    {/* Mobile Bottom Navigation Bar (Android & iOS) */}
    {isAndroidApp && (
      <nav className="fixed bottom-0 left-0 right-0 z-40 bg-v-page/95 backdrop-blur-lg border-t border-white/10 pl-[max(0.5rem,var(--safe-left))] pr-[max(0.5rem,var(--safe-right))] py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] shadow-2xl">
        <div className="grid grid-cols-5 w-full gap-1">
          <button
            onClick={() => onSelectTab('dashboard')}
            className={`flex flex-col items-center justify-center py-1 rounded-xl transition-all ${
              currentTab === 'dashboard'
                ? 'text-v-mint bg-v-mint/15'
                : 'text-v-muted hover:text-white'
            }`}
          >
            <Compass className="w-4 h-4 mb-0.5" />
            <span className="text-[10px] font-bold">{t('Today')}</span>
          </button>
          <button
            onClick={() => onSelectTab('ride')}
            className={`flex flex-col items-center justify-center py-1 rounded-xl transition-all ${
              currentTab === 'ride'
                ? 'text-v-mint bg-v-mint/15'
                : 'text-v-muted hover:text-white'
            }`}
          >
            <Zap className="w-4 h-4 mb-0.5" />
            <span className="text-[10px] font-bold">{t('Ride')}</span>
          </button>
          <button
            onClick={() => onSelectTab('fitness')}
            className={`flex flex-col items-center justify-center py-1 rounded-xl transition-all ${
              currentTab === 'fitness'
                ? 'text-v-mint bg-v-mint/15'
                : 'text-v-muted hover:text-white'
            }`}
          >
            <TrendingUp className="w-4 h-4 mb-0.5" />
            <span className="text-[10px] font-bold">{t('Fitness')}</span>
          </button>
          <button
            onClick={() => onSelectTab('activities')}
            className={`flex flex-col items-center justify-center py-1 rounded-xl transition-all ${
              currentTab === 'activities'
                ? 'text-v-mint bg-v-mint/15'
                : 'text-v-muted hover:text-white'
            }`}
          >
            <Activity className="w-4 h-4 mb-0.5" />
            <span className="text-[10px] font-bold">{t('Activities')}</span>
          </button>
          <button
            onClick={() => onSelectTab('plan')}
            className={`flex flex-col items-center justify-center py-1 rounded-xl transition-all ${
              currentTab === 'plan'
                ? 'text-v-mint bg-v-mint/15'
                : 'text-v-muted hover:text-white'
            }`}
          >
            <Calendar className="w-4 h-4 mb-0.5" />
            <span className="text-[10px] font-bold">{t('Plan')}</span>
          </button>
        </div>
      </nav>
    )}
  </>
  );
};
