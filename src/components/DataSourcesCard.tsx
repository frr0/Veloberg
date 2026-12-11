import {
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  Link2,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { STRAVA_STATUS_EVENT, useAuth, useConnections, useTrainingData } from '../context/AppContext';
import { connectGarmin, getGarminStatus, removeGarminKey, type GarminStatus } from '../services/garmin';
import { getIntervalsAuthorizeUrl, openIntervalsConsent } from '../services/intervals/oauth';
import { Capacitor } from '@capacitor/core';
import { fileAccept, supportsServerIntegrations } from '../utils/platform';
import { StravaArchiveImport } from './StravaArchiveImport';

import { t } from '../i18n';
export const DataSourcesCard: React.FC = () => {
  const { isSupabaseMode, authUser } = useAuth();
  const { providerConnections, connectIntervals, disconnectProvider, connectStrava, syncStrava, importGarminFit } = useConnections();
  const { isRefreshing } = useTrainingData();

  const [apiKey, setApiKey] = useState('');
  const [athleteId, setAthleteId] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [showIntervalsForm, setShowIntervalsForm] = useState(false);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; isError?: boolean } | null>(null);
  const fitInputRef = useRef<HTMLInputElement | null>(null);
  const [garminStatus, setGarminStatus] = useState<GarminStatus>({ allowed: false, keyStored: false });
  const [garminKey, setGarminKey] = useState('');
  const [showGarminForm, setShowGarminForm] = useState(false);
  const [showGarminKey, setShowGarminKey] = useState(false);
  // Set when the key is removed here: the row's old error is then cleared too.
  const [garminErrorCleared, setGarminErrorCleared] = useState(false);

  // The Garmin Personal API key is for personal use only (Garmin's terms), so
  // the Worker enables it just for the accounts running this deployment.
  const userId = authUser?.id;
  useEffect(() => {
    if (!isSupabaseMode || !userId || !supportsServerIntegrations()) return;
    let cancelled = false;
    // getGarminStatus never rejects: a failure reads as "not allowed".
    void getGarminStatus().then((status) => {
      if (!cancelled) setGarminStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, [isSupabaseMode, userId]);

  const intervalsConn = providerConnections.find((c) => c.provider === 'intervals');
  const stravaConn = providerConnections.find((c) => c.provider === 'strava');
  const garminConn = providerConnections.find((c) => c.provider === 'garmin');

  const handleSaveIntervals = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) {
      setFeedback({ text: t('Please enter your Intervals.icu API Key.'), isError: true });
      return;
    }
    setBusyProvider('intervals');
    setFeedback(null);
    try {
      await connectIntervals(apiKey.trim(), athleteId.trim() || '0');
      setApiKey('');
      setAthleteId('');
      setShowIntervalsForm(false);
      setFeedback({ text: t('Intervals.icu connected and synced to your Supabase database!') });
    } catch (err: any) {
      setFeedback({ text: err?.message || t('Intervals.icu connection error.'), isError: true });
    } finally {
      setBusyProvider(null);
    }
  };

  // Web: Intervals.icu OAuth when this deployment has it (Intervals.icu API terms
  // ask apps for many riders to use OAuth); otherwise, and in the phone app for
  // now, the API key form as before.
  const handleIntervalsConnect = async () => {
    if (showIntervalsForm || Capacitor.isNativePlatform()) {
      setShowIntervalsForm(!showIntervalsForm);
      return;
    }
    setBusyProvider('intervals');
    setFeedback(null);
    try {
      const url = await getIntervalsAuthorizeUrl();
      if (url) {
        openIntervalsConsent(url);
        return;
      }
      setShowIntervalsForm(true);
    } catch (err: any) {
      setFeedback({ text: err?.message ? t(err.message) : t('Intervals.icu connection error.'), isError: true });
    }
    setBusyProvider(null);
  };

  // Result of the Intervals.icu OAuth flow, shown once: `/?intervals=<status>`.
  useEffect(() => {
    if (!isSupabaseMode) return;
    const messages: Record<string, string> = {
      connected: 'Intervals.icu connected.',
      cancelled: 'Intervals.icu authorization was cancelled.',
      invalid_state: 'The Intervals.icu authorization link expired or was opened in another browser. Please try again.',
    };
    const params = new URLSearchParams(window.location.search);
    const status = params.get('intervals');
    if (!status) return;
    setFeedback({
      text: t(messages[status] || 'Intervals.icu connection failed. Please try again.'),
      isError: status !== 'connected',
    });
    params.delete('intervals');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  }, [isSupabaseMode]);

  // Result of the Strava OAuth flow, shown once: `/?strava=<status>` on the web,
  // a window event in the phone app (see STRAVA_STATUS_EVENT in AppContext).
  useEffect(() => {
    // Nothing is shown outside account mode: leave the URL and the event alone.
    if (!isSupabaseMode) return;
    const messages: Record<string, string> = {
      connected: 'Strava connected. Press "Sync Strava" to import your activities, then import your Strava archive below to have every recording at once.',
      cancelled: 'Strava authorization was cancelled.',
      missing_scope: 'Strava was not connected: the box "View data about your private activities" was unticked. Strava asks for that box to read any activity, public ones included. Connect again and leave it ticked; the box for your complete profile is optional. If Strava was already connected, it stays connected as before.',
      invalid_state: 'The Strava authorization link expired or was opened in another browser. Please try again.',
      already_linked: 'This Strava account is already connected to another account.',
    };
    const show = (status: string) =>
      setFeedback({
        text: t(messages[status] || 'Strava connection failed. Please try again.'),
        isError: status !== 'connected',
      });

    const params = new URLSearchParams(window.location.search);
    const status = params.get('strava');
    if (status) {
      show(status);
      params.delete('strava');
      const query = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
    }

    const onAppStatus = (event: Event) => show(String((event as CustomEvent).detail));
    window.addEventListener(STRAVA_STATUS_EVENT, onAppStatus);
    return () => window.removeEventListener(STRAVA_STATUS_EVENT, onAppStatus);
  }, [isSupabaseMode]);

  // After every hook: the number of hooks must not depend on the account mode.
  if (!isSupabaseMode) return null;

  // The connection row in providerConnections is only reloaded with the user's
  // data: once a new key is saved, an error stored for the old one is stale.
  const garminKeyError =
    !garminStatus.keyStored && !garminErrorCleared && garminConn?.status === 'error' ? garminConn.last_error : null;

  const closeGarminForm = () => {
    setGarminKey('');
    setShowGarminKey(false);
    setShowGarminForm(false);
  };

  const handleSaveGarmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!garminKey.trim()) {
      setFeedback({ text: t('Please enter your Garmin Personal API key.'), isError: true });
      return;
    }
    setBusyProvider('garmin');
    setFeedback(null);
    try {
      await connectGarmin(garminKey);
      closeGarminForm();
      setGarminErrorCleared(false);
      setGarminStatus({ allowed: true, keyStored: true });
      setFeedback({ text: t('Garmin Personal API key saved.') });
    } catch (err: any) {
      setFeedback({ text: err?.message || t('Garmin connection error.'), isError: true });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleRemoveGarminKey = async () => {
    if (!window.confirm(t('Remove the Garmin Personal API key? Activities already imported stay in this app. To stop it working on Garmin too, delete it on Garmin Connect.'))) return;
    setBusyProvider('garmin');
    setFeedback(null);
    try {
      await removeGarminKey();
      closeGarminForm();
      setGarminStatus((status) => ({ ...status, keyStored: false }));
      setGarminErrorCleared(true);
      setFeedback({ text: t('Garmin Personal API key removed.') });
    } catch (err: any) {
      setFeedback({ text: err?.message || t('Garmin connection error.'), isError: true });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleDisconnect = async (provider: 'intervals' | 'strava' | 'garmin') => {
    const warnings = {
      strava: 'Disconnect Strava? Access will be revoked and all activities imported from Strava will be permanently deleted from this app.',
      intervals: 'Disconnect Intervals.icu? The activities, recordings, wellness, calendar and power curve imported from Intervals.icu will be permanently deleted from this app. Nothing is deleted on Intervals.icu.',
      garmin: 'Disconnect Garmin? All activities imported from .FIT files and their recordings will be permanently deleted from this app.',
    };
    if (!window.confirm(t(warnings[provider]))) return;
    setBusyProvider(provider);
    setFeedback(null);
    try {
      const message = await disconnectProvider(provider);
      // The key lives in the Garmin connection row, deleted with it.
      if (provider === 'garmin') setGarminStatus((status) => ({ ...status, keyStored: false }));
      setFeedback({ text: message || `Disconnected ${provider}.` });
    } catch (err: any) {
      setFeedback({ text: err?.message || t('Failed to disconnect provider.'), isError: true });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleStravaConnect = async () => {
    setBusyProvider('strava');
    setFeedback(null);
    try {
      await connectStrava();
    } catch (err: any) {
      setFeedback({ text: err?.message || t('Failed to start Strava OAuth.'), isError: true });
      setBusyProvider(null);
    }
  };

  const handleStravaSync = async () => {
    setBusyProvider('strava');
    setFeedback(null);
    try {
      const count = await syncStrava();
      setFeedback({ text: t('Synced {n} activities from Strava to your database.', { n: count }) });
    } catch (err: any) {
      setFeedback({ text: err?.message || t('Strava sync failed.'), isError: true });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleFitUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusyProvider('garmin');
    setFeedback(null);
    try {
      const act = await importGarminFit(file);
      setFeedback({ text: t('Activity "{name}" imported from .FIT and saved to Supabase!', { name: act.name }) });
    } catch (err: any) {
      setFeedback({ text: err?.message || t('Failed to import .FIT file.'), isError: true });
    } finally {
      setBusyProvider(null);
      if (fitInputRef.current) fitInputRef.current.value = '';
    }
  };

  return (
    <section className="pb-8 border-b border-white/10 space-y-5">
      <div>
        <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint flex items-center gap-2">
          <Database className="w-4 h-4 text-v-mint" />
          <span>{t('Data Sources (Supabase DB)')}</span>
        </h3>
        <p className="text-xs text-slate-400 mt-1">
          {t('Choose where to import activities, power curves, and wellness data into your personal database.')}
        </p>
      </div>

      {feedback && (
        <div
          className={`pl-3.5 border-l-2 py-1 text-xs font-semibold flex items-center gap-2 ${
            feedback.isError
              ? 'border-red-500 text-red-400'
              : 'border-v-mint text-v-mint'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="divide-y divide-white/10">
        {/* 1. Intervals.icu */}
        <div className="py-4 pl-3.5 border-l-2 border-v-mint/60 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-white">{t('Intervals.icu')}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                    intervalsConn
                      ? 'bg-v-mint/15 text-v-mint'
                      : 'bg-white/5 text-slate-400'
                  }`}
                >
                  {intervalsConn ? t('Connected') : t('Not connected')}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {t('Activities, power curves, calendar, HRV, sleep, and CTL/ATL/TSB.')}
              </p>
            </div>

            <div className="flex items-center gap-2">
              {intervalsConn ? (
                <>
                  <button
                    type="button"
                    disabled={busyProvider === 'intervals'}
                    onClick={handleIntervalsConnect}
                    className="px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-xs font-bold text-slate-200 transition-colors"
                  >
                    {t('Reconnect')}
                  </button>
                  <button
                    type="button"
                    disabled={busyProvider === 'intervals'}
                    onClick={() => handleDisconnect('intervals')}
                    className="p-1.5 rounded-full bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20"
                    title={t('Disconnect Intervals.icu')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busyProvider === 'intervals'}
                  onClick={handleIntervalsConnect}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-v-mint text-v-on-mint font-extrabold text-xs hover:bg-v-mint-hi"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{t('Connect')}</span>
                </button>
              )}
            </div>
          </div>

          {showIntervalsForm && (
            <form onSubmit={handleSaveIntervals} className="pt-3 border-t border-white/10 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 relative flex items-center">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={t('Intervals.icu API Key (Settings -> Developer)')}
                    className="w-full bg-transparent border-b border-white/20 focus:border-v-mint focus:outline-none px-1 py-2 text-xs text-white pr-8"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(!showKey)}
                    className="absolute right-1 text-slate-400 hover:text-white"
                  >
                    {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <input
                  type="text"
                  value={athleteId}
                  onChange={(e) => setAthleteId(e.target.value)}
                  placeholder={t('Athlete ID (optional, default 0)')}
                  className="bg-transparent border-b border-white/20 focus:border-v-mint focus:outline-none px-1 py-2 text-xs text-white"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowIntervalsForm(false)}
                  className="px-3 py-1.5 rounded-full text-xs font-bold text-slate-400 hover:text-white"
                >
                  {t('Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busyProvider === 'intervals' || isRefreshing}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-v-mint text-v-on-mint font-extrabold text-xs disabled:opacity-50"
                >
                  {busyProvider === 'intervals' ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : null}
                  <span>{t('Save & Sync')}</span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* 2. Strava */}
        <div className="py-4 pl-3.5 border-l-2 border-[#FC5200]/60">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-white">{t('Strava')}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                    stravaConn
                      ? 'bg-[#FC5200]/15 text-[#FC5200]'
                      : 'bg-white/5 text-slate-400'
                  }`}
                >
                  {stravaConn ? t('Connected') : t('Not connected')}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {t('Imports your activity summaries and routes, and weight and FTP from your profile. Disconnecting revokes access and deletes the data synced from Strava; activities imported from your Strava archive stay.')}
              </p>
              {stravaConn && stravaConn.scope && !stravaConn.scope.split(',').includes('profile:read_all') && (
                <p className="text-xs text-[#FC5200] mt-1">
                  {t('To import weight and FTP too, disconnect and connect Strava again, and allow access to your profile.')}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2">
              {!supportsServerIntegrations() ? (
                <span className="text-xs text-slate-400">{t('Available in the web app')}</span>
              ) : stravaConn ? (
                <>
                  <button
                    type="button"
                    disabled={busyProvider === 'strava'}
                    onClick={handleStravaSync}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FC5200]/15 text-[#FC5200] font-bold text-xs hover:bg-[#FC5200]/25 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${busyProvider === 'strava' ? 'animate-spin' : ''}`}
                    />
                    <span>{t('Sync Strava')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyProvider === 'strava'}
                    onClick={() => handleDisconnect('strava')}
                    className="p-1.5 rounded-full bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20"
                    title={t('Disconnect Strava')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busyProvider === 'strava'}
                  onClick={handleStravaConnect}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#FC5200] text-on-accent font-extrabold text-xs hover:bg-[#e54b00] disabled:opacity-50"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{t('Connect Strava')}</span>
                </button>
              )}
            </div>
          </div>
          {/* The archive is the rider's own data: it can be imported with or without Strava connected. */}
          {supportsServerIntegrations() && authUser && <StravaArchiveImport userId={authUser.id} />}
        </div>

        {/* 3. Garmin Connect (.FIT import) */}
        <div className="py-4 pl-3.5 border-l-2 border-v-cyan/60">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-white">{t('Garmin Connect (.FIT)')}</span>
                {(garminConn || garminStatus.keyStored) && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-v-cyan/15 text-v-cyan">
                    {t('Active')}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {t('Upload')} <code className="text-slate-200">{t('.fit')}</code> {t('files exported from Garmin Connect or your bike computer. For automatic Garmin + HRV/Sleep sync, connect Intervals.icu.')}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={fitInputRef}
                type="file"
                accept={fileAccept('.fit,.FIT')}
                onChange={handleFitUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={busyProvider === 'garmin'}
                onClick={() => fitInputRef.current?.click()}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-v-cyan/15 text-v-cyan font-bold text-xs hover:bg-v-cyan/25 disabled:opacity-50"
              >
                {busyProvider === 'garmin' ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>{t('Import .FIT')}</span>
              </button>
              {garminStatus.allowed && (
                <button
                  type="button"
                  onClick={() => (showGarminForm ? closeGarminForm() : setShowGarminForm(true))}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-xs font-bold text-slate-200 transition-colors"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{garminStatus.keyStored ? t('Update Key') : t('Connect API key')}</span>
                </button>
              )}
              {garminStatus.allowed && garminStatus.keyStored && (
                <button
                  type="button"
                  disabled={busyProvider === 'garmin'}
                  onClick={handleRemoveGarminKey}
                  className="px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-xs font-bold text-slate-200 transition-colors disabled:opacity-50"
                >
                  {t('Remove key')}
                </button>
              )}
              {(garminConn || garminStatus.keyStored) && (
                <button
                  type="button"
                  disabled={busyProvider === 'garmin'}
                  onClick={() => handleDisconnect('garmin')}
                  className="p-1.5 rounded-full bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20"
                  title={t('Disconnect Garmin')}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {garminStatus.allowed && (
            <p className={`text-xs mt-2 ${garminKeyError ? 'text-red-400' : 'text-slate-400'}`}>
              {garminKeyError
                ? garminKeyError
                : garminStatus.keyStored
                  ? t('Garmin Personal API key saved: activities can be read from Garmin Connect.')
                  : t('Personal API key not connected.')}
            </p>
          )}

          {garminStatus.allowed && showGarminForm && (
            <form onSubmit={handleSaveGarmin} className="mt-3 pt-3 border-t border-white/10 space-y-3">
              <p className="text-xs text-slate-400">
                {t('Create a key on Garmin Connect, in Settings, Personal API Tokens:')}{' '}
                <a
                  href="https://connect.garmin.com/app/settings/personalApiToken"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-v-cyan underline"
                >
                  connect.garmin.com
                </a>
                . {t('Garmin allows it for personal use only: do not share it.')}
              </p>
              <div className="relative flex items-center">
                <input
                  type={showGarminKey ? 'text' : 'password'}
                  value={garminKey}
                  onChange={(e) => setGarminKey(e.target.value)}
                  placeholder={t('Garmin Personal API key')}
                  autoComplete="off"
                  className="w-full bg-transparent border-b border-white/20 focus:border-v-cyan focus:outline-none px-1 py-2 text-xs text-white pr-8"
                />
                <button
                  type="button"
                  onClick={() => setShowGarminKey(!showGarminKey)}
                  className="absolute right-1 text-slate-400 hover:text-white"
                >
                  {showGarminKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeGarminForm}
                  className="px-3 py-1.5 rounded-full text-xs font-bold text-slate-400 hover:text-white"
                >
                  {t('Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busyProvider === 'garmin'}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-v-cyan/15 text-v-cyan font-extrabold text-xs hover:bg-v-cyan/25 disabled:opacity-50"
                >
                  {busyProvider === 'garmin' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
                  <span>{t('Save key')}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
};
