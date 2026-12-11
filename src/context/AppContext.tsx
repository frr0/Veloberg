import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { clearPowerCurveCache } from '../hooks/usePowerCurveFor';
import { clearPersonalSettings, readAccountBikeWeight } from '../utils/userSettings';
import { DEFAULT_FTP_PREFS, ftpPrefsRecord, readFtpPrefs, resolveFtp, type FtpPrefs, type ResolvedFtp } from '../utils/ftpSource';
import { forgetAccountHistory } from '../services/records';
import { HIDDEN_ACTIVITIES_FIELD, readHiddenIds, withHidden, withoutHidden } from '../utils/hiddenActivities';
import { addPlanned, loadDevicePlanned, PlannedDraft, PlannedStore, removePlanned } from '../services/plannedWorkouts';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import {
  applyAthleteWeightToPowerCurve,
  getActivities,
  getAthleteProfile,
  getCalendarEvents,
  getPowerCurves,
  getWellnessHistory,
  IntervalsApiError,
  SERVER_HELD_KEY,
} from '../services/intervals/api';
import {
  MOCK_ACTIVITIES,
  MOCK_ATHLETE,
  MOCK_CALENDAR_EVENTS,
  MOCK_WELLNESS,
  SIMULATED_DEMO_POWER_CURVE,
} from '../services/intervals/mockData';
import {
  exchangeCodeForSession,
  getSessionUser,
  isAuthConfigured,
  onAuthStateChange,
  signInWithGoogle as authSignInWithGoogle,
  signInWithPassword,
  signOut,
  signUpWithPassword,
} from '../services/auth';
import { ACTIVITY_PAGE_SIZE, loadOlderActivities, loadUserBundle, UserDatabaseBundle } from '../services/supabase/bundle';
import { disconnectProviderConnection } from '../services/supabase/connections';
import { importFitFileToDatabase } from '../services/supabase/fitImport';
import { connectAndSyncIntervals } from '../services/supabase/intervalsSync';
import { saveRiderSettings, saveUserUnits } from '../services/supabase/profile';
import {
  disconnectStravaViaBackend,
  finishStravaAppAuthorization,
  getStravaAppAuthorization,
  getStravaAuthorizeUrl,
  syncStravaViaBackend,
} from '../services/supabase/strava';
import {
  deleteAccountViaBackend,
  deleteVelobergActivityFromDatabase,
  saveVelobergActivityToDatabase,
} from '../services/supabase/velobergActivities';
import { DataProvider, ProviderConnection } from '../services/supabase/types';
import {
  applyLocalLoadToWellness,
  canDeleteActivity,
  deleteLocalWorkoutSession,
  removeLocalLoadFromWellness,
  dedupeActivities,
  loadLocalActivityStreams,
  mergeWithLocalActivities,
  purgeLocalData,
  saveLocalWorkoutSession,
  setLocalDataOwner,
} from '../services/localWorkouts';
import { SessionSummary } from '../types';
import {
  Activity,
  Athlete,
  AuthCredentials,
  CalendarEvent,
  EMPTY_POWER_CURVE,
  PowerCurveData,
  PowerCurveSample,
  PowerCurveSeries,
  Wellness,
} from '../types/intervals';
import { computeRecoveryScore } from '../utils/formatters';
import { clearCachedBundles, readCachedBundle, writeCachedBundle } from '../services/bundleCache';
import { clearCachedStreams } from '../services/streamCache';

import { t } from '../i18n';
export interface AuthUserSummary {
  id: string;
  email?: string;
}

interface AppContextType {
  isSupabaseMode: boolean;
  authUser: AuthUserSummary | null;
  providerConnections: ProviderConnection[];
  credentials: AuthCredentials | null;
  athlete: Athlete | null;
  wellness: Wellness[];
  activities: Activity[];
  /** True when the account may hold activities older than the ones loaded. */
  hasOlderActivities: boolean;
  loadMoreActivities: () => Promise<void>;
  events: CalendarEvent[];
  /** Adds workouts from the Veloberg library to the calendar. */
  addPlannedWorkouts: (drafts: PlannedDraft[]) => Promise<void>;
  /** Removes workouts that were added from the library. */
  removePlannedWorkouts: (ids: string[]) => Promise<void>;
  powerCurve: PowerCurveData;
  isPowerCurveLoading: boolean;
  latestWellness: Wellness | null;
  recoveryScore: number | null;
  weeklyLoad: number;
  weeklyDurationSecs: number;
  weeklyDistanceMeters: number;
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
  useImperial: boolean;
  /**
   * Bike + gear weight saved in the account: undefined until the profile is
   * loaded (or without an account), null when the account has none yet.
   */
  accountBikeWeightKg: number | null | undefined;
  /** Saves the bike + gear weight in the account (signed-in users only). */
  saveBikeWeight: (kg: number) => void;
  /** Where the FTP comes from, as chosen in the profile. `athlete.ftp` is already the resolved value. */
  ftpPrefs: FtpPrefs;
  /** The FTP in use, the imported one and Veloberg's estimate. */
  ftpInfo: ResolvedFtp;
  /** Saves the FTP choice (in the account, or on this device without one). */
  saveFtpPrefs: (prefs: FtpPrefs) => void;
  /** Sex chosen in the profile (picks the power profile table); null to use the connected app's. */
  riderSex: RiderSex | null;
  saveRiderSex: (sex: RiderSex | null) => void;
  // Legacy / non-Supabase auth
  login: (apiKey: string, athleteId?: string) => Promise<void>;
  loginDemo: () => Promise<void>;
  // Supabase Auth
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (
    email: string,
    password: string,
    fullName?: string
  ) => Promise<{ needsEmailConfirmation: boolean }>;
  signInWithGoogle: () => Promise<void>;
  // Data Providers (Supabase DB)
  connectIntervals: (apiKey: string, athleteId?: string) => Promise<void>;
  /** Resolves with a confirmation message to show the user. */
  disconnectProvider: (provider: DataProvider) => Promise<string>;
  connectStrava: () => Promise<void>;
  syncStrava: () => Promise<number>;
  importGarminFit: (file: File) => Promise<Activity>;
  saveLocalSession: (summary: SessionSummary, workoutTitle?: string, ftp?: number) => Activity | null;
  /** Deletes a ride recorded in the Ride Studio (device, account, its day's load) or a .FIT import (account). */
  deleteLocalSession: (activity: Activity) => Promise<void>;
  /**
   * Removes any activity from Veloberg: rides it owns are deleted, rides of
   * Intervals.icu or Strava are hidden for good and stay in those services.
   */
  deleteActivity: (activity: Activity) => Promise<void>;
  /** Ids of the activities removed from Veloberg only. */
  hiddenActivityIds: ReadonlySet<string>;
  // Common actions
  logout: () => void;
  /** Permanently deletes the account and all its data, then signs out. */
  deleteAccount: () => Promise<void>;
  refreshData: () => Promise<void>;
  toggleUnits: () => void;
  clearError: () => void;
}

// One context per part of the app state, so a component re-renders only when
// the part it reads changes.
export type AuthState = Pick<AppContextType, 'isSupabaseMode' | 'authUser' | 'credentials' | 'login' | 'loginDemo' | 'signInWithEmail' | 'signUpWithEmail' | 'signInWithGoogle' | 'logout' | 'deleteAccount'>;
export type RiderSettingsState = Pick<AppContextType, 'useImperial' | 'accountBikeWeightKg' | 'ftpPrefs' | 'ftpInfo' | 'riderSex' | 'toggleUnits' | 'saveBikeWeight' | 'saveFtpPrefs' | 'saveRiderSex'>;
export type ConnectionsState = Pick<AppContextType, 'providerConnections' | 'connectIntervals' | 'disconnectProvider' | 'connectStrava' | 'syncStrava' | 'importGarminFit'>;
export type TrainingDataState = Pick<AppContextType, 'athlete' | 'wellness' | 'activities' | 'hiddenActivityIds' | 'hasOlderActivities' | 'events' | 'powerCurve' | 'isPowerCurveLoading' | 'latestWellness' | 'recoveryScore' | 'weeklyLoad' | 'weeklyDurationSecs' | 'weeklyDistanceMeters' | 'isLoading' | 'isRefreshing' | 'error' | 'loadMoreActivities' | 'addPlannedWorkouts' | 'removePlannedWorkouts' | 'saveLocalSession' | 'deleteLocalSession' | 'deleteActivity' | 'refreshData' | 'clearError'>;

const AuthContext = createContext<AuthState | undefined>(undefined);
const RiderSettingsContext = createContext<RiderSettingsState | undefined>(undefined);
const ConnectionsContext = createContext<ConnectionsState | undefined>(undefined);
const TrainingDataContext = createContext<TrainingDataState | undefined>(undefined);

/** Link the Worker opens to return to the phone app after Strava consent. */
const STRAVA_APP_LINK = 'com.velopulse.app://strava';
/** Link Supabase Auth returns to after Google sign-in in the phone app (allow it in Supabase). */
const AUTH_APP_LINK = 'com.velopulse.app://auth-callback';
const STRAVA_APP_NONCE_KEY = 'velopulse_strava_oauth_nonce';
/** Window event carrying a Strava OAuth result (the same values as the web `?strava=` flag). */
export const STRAVA_STATUS_EVENT = 'velopulse:strava-status';

/** FTP choice of the athlete signed in without an account (`{ owner, ftp_source, manual_ftp }`). */
const FTP_PREFS_KEY = 'velopulse_ftp_prefs';
/** Activities removed from Veloberg only, for an athlete signed in without an account. */
const HIDDEN_ACTIVITIES_KEY = 'velopulse_hidden_activities';
/** Sex chosen in the profile, for an athlete signed in without an account. */
const RIDER_SEX_KEY = 'velopulse_rider_sex';
export type RiderSex = 'M' | 'F';
const readRiderSex = (stored: unknown): RiderSex | null => {
  const value = stored && typeof stored === 'object' ? (stored as Record<string, unknown>).sex : null;
  return value === 'M' || value === 'F' ? value : null;
};

const STORAGE_KEYS = {
  AUTH: 'intervals_pulse_auth',
  SETTINGS: 'intervals_pulse_settings',
  ATHLETE: 'intervals_pulse_athlete',
  WELLNESS: 'intervals_pulse_wellness',
  ACTIVITIES: 'intervals_pulse_activities',
  EVENTS: 'intervals_pulse_events',
  POWER_CURVE: 'intervals_pulse_power_curve',
};

function parseCachedSeries(value: unknown): PowerCurveSeries | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Partial<PowerCurveSeries>;
  if (typeof candidate.id !== 'string' || typeof candidate.label !== 'string') return null;
  if (!Array.isArray(candidate.samples)) return null;

  const samples: PowerCurveSample[] = [];
  for (const item of candidate.samples) {
    if (!item || typeof item !== 'object') continue;
    const sample = item as Partial<PowerCurveSample>;
    if (typeof sample.secs !== 'number' || typeof sample.watts !== 'number') continue;
    samples.push({
      secs: sample.secs,
      watts: sample.watts,
      wkg: typeof sample.wkg === 'number' ? sample.wkg : null,
      activityId: typeof sample.activityId === 'string' ? sample.activityId : null,
    });
  }

  if (samples.length === 0) return null;
  return { id: candidate.id, label: candidate.label, samples };
}

function createDemoCredentials(): AuthCredentials {
  return {
    apiKey: 'DEMO_KEY',
    athleteId: 'demo',
    isDemo: true,
  };
}

function parseCachedPowerCurve(raw: string | null): PowerCurveData | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const value = parsed as Partial<PowerCurveData>;
    const recent = parseCachedSeries(value.recent);
    const season = parseCachedSeries(value.season);
    if (!recent && !season) return null;
    return {
      recent,
      season,
      weightKg: typeof value.weightKg === 'number' ? value.weightKg : null,
      simulated: value.simulated === true,
      error: null,
    };
  } catch {
    return null;
  }
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isSupabaseMode = isAuthConfigured;

  const [authUser, setAuthUser] = useState<AuthUserSummary | null>(null);
  const [providerConnections, setProviderConnections] = useState<ProviderConnection[]>([]);

  const [credentials, setCredentials] = useState<AuthCredentials | null>(null);
  const [athlete, setAthlete] = useState<Athlete | null>(null);
  const [wellness, setWellness] = useState<Wellness[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  // Library workouts kept on this device (demo, or no account).
  const [devicePlanned, setDevicePlanned] = useState<CalendarEvent[]>([]);
  const [hasOlderActivities, setHasOlderActivities] = useState(false);
  // Database rows loaded so far: the offset of the next page.
  const activityRowsRef = useRef(0);
  const [powerCurve, setPowerCurve] = useState<PowerCurveData>(EMPTY_POWER_CURVE);
  const [isPowerCurveLoading, setIsPowerCurveLoading] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [useImperial, setUseImperial] = useState<boolean>(false);
  const [accountBikeWeightKg, setAccountBikeWeightKg] = useState<number | null | undefined>(undefined);
  const [ftpPrefs, setFtpPrefs] = useState<FtpPrefs>(DEFAULT_FTP_PREFS);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [riderSex, setRiderSex] = useState<RiderSex | null>(null);
  /** The account's rider settings as last loaded or saved: a save merges into it. */
  const riderSettingsRef = useRef<Record<string, unknown>>({});
  // The user whose data is loaded (or loading). Supabase reports the same session
  // several times (initial session, token refresh every hour, app back in front):
  // only a different user needs the data read again.
  const hydratedUserRef = useRef<string | null>(null);

  /** Shows `bundle`; a bundle fresh from the database is also kept on this device. */
  const applySupabaseBundle = (bundle: UserDatabaseBundle, userId: string, fromCache = false) => {
    if (!fromCache) void writeCachedBundle(userId, bundle);
    setProviderConnections(bundle.connections);
    setAthlete(bundle.athlete);
    setWellness(bundle.wellness);
    setActivities(mergeWithLocalActivities(bundle.activities));
    activityRowsRef.current = bundle.activityRows;
    setHasOlderActivities(bundle.activityRows === ACTIVITY_PAGE_SIZE);
    setEvents(bundle.events);
    setPowerCurve(bundle.powerCurve);
    if (bundle.profile && typeof bundle.profile.use_imperial === 'boolean') {
      setUseImperial(bundle.profile.use_imperial);
    }
    if (bundle.profile) {
      const riderSettings = bundle.profile.rider_settings;
      riderSettingsRef.current =
        riderSettings && typeof riderSettings === 'object' && !Array.isArray(riderSettings) ? { ...riderSettings } : {};
      setAccountBikeWeightKg(readAccountBikeWeight(riderSettingsRef.current));
      setFtpPrefs(readFtpPrefs(riderSettingsRef.current));
      setHiddenIds(readHiddenIds(riderSettingsRef.current));
      setRiderSex(readRiderSex(riderSettingsRef.current));
    }

    const intervalsConn = bundle.connections.find((c) => c.provider === 'intervals' && c.status === 'connected');
    const nextCreds: AuthCredentials = {
      // The key itself stays on the server; calls go through the Worker.
      apiKey: intervalsConn ? SERVER_HELD_KEY : '',
      athleteId: intervalsConn?.external_athlete_id || userId,
      isDemo: false,
    };
    setCredentials((prev) =>
      prev &&
      prev.apiKey === nextCreds.apiKey &&
      prev.athleteId === nextCreds.athleteId &&
      prev.isDemo === nextCreds.isDemo
        ? prev
        : nextCreds
    );
  };

  // The latest fetchFullData, for the start-up effect below, which must run once
  // per mode and not again each time the function is recreated.
  const fetchFullDataRef = useRef(fetchFullData);
  fetchFullDataRef.current = fetchFullData;

  // Startup & session restoration
  useEffect(() => {
    // --- SUPABASE MODE ---
    if (isSupabaseMode) {
      let active = true;

      const isCurrent = (userId: string) => active && hydratedUserRef.current === userId;

      const hydrateSession = async (userId: string, email?: string) => {
        if (hydratedUserRef.current === userId) return;
        hydratedUserRef.current = userId;

        // Start the network bundle fetch in parallel with reading the local IndexedDB cache
        // so the cache lookup never delays the database request.
        const bundlePromise = loadUserBundle(userId, email);
        const cached = await readCachedBundle(userId);
        if (!isCurrent(userId)) return;
        if (cached) {
          applySupabaseBundle(cached, userId, true);
          setIsLoading(false);
          setIsRefreshing(true);
        }

        try {
          const bundle = await bundlePromise;
          if (!isCurrent(userId)) return;
          applySupabaseBundle(bundle, userId);
        } catch (err: any) {
          if (!isCurrent(userId)) return;
          console.error('Failed to load Supabase bundle:', err);
          setError(err?.message || t('Unable to load data from the database.'));
          // Still grant access to the app shell so user can manage connections
          if (!cached) setCredentials({ apiKey: '', athleteId: userId, isDemo: false });
        } finally {
          if (isCurrent(userId)) {
            setIsLoading(false);
            setIsRefreshing(false);
          }
        }
      };

      // Keeps the same object for the same user, so a token refresh re-renders nothing.
      const setSameOrNewUser = (user: AuthUserSummary) =>
        setAuthUser((prev) => (prev && prev.id === user.id && prev.email === user.email ? prev : user));

      const wantsDemo =
        typeof window !== 'undefined' &&
        (window.location.pathname.replace(/\/+$/, '') === '/demo' ||
          new URLSearchParams(window.location.search).get('demo') === '1');

      if (wantsDemo) {
        setLocalDataOwner(null);
        setAuthUser(null);
        setCredentials(createDemoCredentials());
        setAthlete(MOCK_ATHLETE);
        setWellness(MOCK_WELLNESS);
        setActivities(MOCK_ACTIVITIES);
        setEvents(MOCK_CALENDAR_EVENTS);
        setPowerCurve(SIMULATED_DEMO_POWER_CURVE);
        setIsLoading(false);
        return;
      }

      getSessionUser()
        .then((user) => {
          if (!active) return;
          if (user) {
            setLocalDataOwner(user.id);
            setSameOrNewUser(user);
            // hydrateSession catches its own load errors.
            void hydrateSession(user.id, user.email);
          } else {
            setLocalDataOwner(null);
            setAuthUser(null);
            setCredentials(null);
            setIsLoading(false);
          }
        })
        .catch((err) => {
          // Without this the app would stay on the loading screen.
          console.warn('Could not read the session:', err);
          if (active) setIsLoading(false);
        });

      const unsubscribe = onAuthStateChange((user) => {
        if (!active) return;
        if (user) {
          setLocalDataOwner(user.id);
          setSameOrNewUser(user);
          void hydrateSession(user.id, user.email);
        } else {
          // Signed out (here, on another tab, or the session expired): no data of
          // that account stays on the device.
          hydratedUserRef.current = null;
          void clearCachedBundles();
          void clearCachedStreams();
          clearPersonalSettings();
          riderSettingsRef.current = {};
          setAccountBikeWeightKg(undefined);
          setFtpPrefs(DEFAULT_FTP_PREFS);
          setLocalDataOwner(null);
          setAuthUser(null);
          setProviderConnections([]);
          setCredentials(null);
          setAthlete(null);
          setWellness([]);
          setActivities([]);
          setEvents([]);
          setPowerCurve(EMPTY_POWER_CURVE);
          setIsLoading(false);
        }
      });

      return () => {
        active = false;
        unsubscribe();
      };
    }

    // --- LEGACY LOCAL MODE (no Supabase env configured) ---
    try {
      const savedAuth = localStorage.getItem(STORAGE_KEYS.AUTH);
      const savedSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      const cachedAthlete = localStorage.getItem(STORAGE_KEYS.ATHLETE);
      const cachedWellness = localStorage.getItem(STORAGE_KEYS.WELLNESS);
      const cachedActivities = localStorage.getItem(STORAGE_KEYS.ACTIVITIES);
      const cachedEvents = localStorage.getItem(STORAGE_KEYS.EVENTS);
      const cachedPowerCurve = localStorage.getItem(STORAGE_KEYS.POWER_CURVE);

      if (savedSettings) {
        setUseImperial(JSON.parse(savedSettings).useImperial);
      }

      const restoredPowerCurve = parseCachedPowerCurve(cachedPowerCurve);
      if (restoredPowerCurve) {
        setPowerCurve(restoredPowerCurve);
      } else if (cachedPowerCurve) {
        localStorage.removeItem(STORAGE_KEYS.POWER_CURVE);
      }

      if (savedAuth) {
        const parsedAuth: AuthCredentials = JSON.parse(savedAuth);
        setCredentials(parsedAuth);

        if (cachedAthlete) setAthlete(JSON.parse(cachedAthlete));
        if (cachedWellness) setWellness(JSON.parse(cachedWellness));
        if (cachedActivities) {
          const restored = JSON.parse(cachedActivities) as Activity[];
          setActivities(parsedAuth.isDemo ? restored : mergeWithLocalActivities(restored));
        }
        if (cachedEvents) setEvents(JSON.parse(cachedEvents));

        // fetchFullData shows its own errors.
        void fetchFullDataRef.current(parsedAuth, false);
      }
    } catch (e) {
      console.warn('Could not restore session:', e);
    } finally {
      setIsLoading(false);
    }
  }, [isSupabaseMode]);

  async function fetchFullData(auth: AuthCredentials, showSpinner = false) {
    if (showSpinner) setIsLoading(true);
    else setIsRefreshing(true);
    setError(null);

    try {
      if (auth.isDemo) {
        setAthlete(MOCK_ATHLETE);
        setWellness(MOCK_WELLNESS);
        setActivities(MOCK_ACTIVITIES);
        setEvents(MOCK_CALENDAR_EVENTS);
        setPowerCurve(SIMULATED_DEMO_POWER_CURVE);
        return;
      }

      setIsPowerCurveLoading(true);

      const [fetchedAthlete, fetchedWellness, fetchedActivities, fetchedEvents, rawPowerCurve] =
        await Promise.all([
          getAthleteProfile(auth.apiKey, auth.athleteId),
          getWellnessHistory(auth.apiKey, auth.athleteId),
          getActivities(auth.apiKey, auth.athleteId),
          getCalendarEvents(auth.apiKey, auth.athleteId),
          getPowerCurves(auth.apiKey, auth.athleteId, athlete?.weight ?? null),
        ]);

      const profileWeight = fetchedAthlete?.weight ?? athlete?.weight ?? null;
      const fetchedPowerCurve = applyAthleteWeightToPowerCurve(rawPowerCurve, profileWeight);

      const mergedActivities = mergeWithLocalActivities(fetchedActivities);
      setAthlete(fetchedAthlete);
      setWellness(fetchedWellness);
      setActivities(mergedActivities);
      setEvents(fetchedEvents);

      localStorage.setItem(STORAGE_KEYS.ATHLETE, JSON.stringify(fetchedAthlete));
      localStorage.setItem(STORAGE_KEYS.WELLNESS, JSON.stringify(fetchedWellness));
      localStorage.setItem(STORAGE_KEYS.ACTIVITIES, JSON.stringify(mergedActivities));
      localStorage.setItem(STORAGE_KEYS.EVENTS, JSON.stringify(fetchedEvents));

      setPowerCurve(fetchedPowerCurve);
      if (fetchedPowerCurve.recent || fetchedPowerCurve.season) {
        localStorage.setItem(STORAGE_KEYS.POWER_CURVE, JSON.stringify(fetchedPowerCurve));
      }
    } catch (err: any) {
      console.error('Fetch error:', err);
      if (err instanceof IntervalsApiError) {
        setError(t(err.message));
      } else {
        setError(err.message || t('Unable to sync with Intervals.icu'));
      }
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
      setIsPowerCurveLoading(false);
    }
  }

  // --- Account sign-in methods ---
  const reportAuthError = (err: unknown): never => {
    setError((err as Error).message);
    throw err;
  };

  const signInWithEmail = async (email: string, password: string) => {
    setError(null);
    await signInWithPassword(email, password).catch(reportAuthError);
  };

  const signUpWithEmail = async (email: string, password: string, fullName?: string) => {
    setError(null);
    return signUpWithPassword(email, password, fullName, window.location.origin).catch(reportAuthError);
  };

  const signInWithGoogle = async () => {
    setError(null);
    if (Capacitor.isNativePlatform()) {
      // Google refuses sign-in inside an app WebView: open the system browser and
      // come back through com.velopulse.app://auth-callback (handled below).
      const url = await authSignInWithGoogle({
        redirectTo: AUTH_APP_LINK,
        skipBrowserRedirect: true,
      }).catch(reportAuthError);
      if (!url) reportAuthError(new Error(t('Google sign-in could not start.')));
      else await Browser.open({ url });
      return;
    }
    await authSignInWithGoogle({ redirectTo: window.location.origin }).catch(reportAuthError);
  };

  // Phone app: finish Google sign-in when the system browser returns to the app.
  const handleAuthAppReturn = async (link: string) => {
    Browser.close().catch(() => undefined);
    if (!isAuthConfigured) return;
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      return;
    }
    const code = url.searchParams.get('code');
    const failure = url.searchParams.get('error_description') || url.searchParams.get('error');
    if (!code) {
      setError(failure || t('Google sign-in was cancelled.'));
      return;
    }
    // onAuthStateChange picks up the new session and loads the user's data.
    await exchangeCodeForSession(code).catch((err: Error) => setError(err.message));
  };

  // --- Data provider methods (Supabase DB) ---
  const connectIntervals = async (apiKey: string, athleteId = '0') => {
    if (!authUser) throw new Error(t('Please sign in before connecting Intervals.icu.'));
    setIsRefreshing(true);
    setIsPowerCurveLoading(true);
    setError(null);
    try {
      const bundle = await connectAndSyncIntervals(
        authUser.id,
        apiKey,
        athleteId,
        authUser.email
      );
      clearPowerCurveCache();
      applySupabaseBundle(bundle, authUser.id);
    } catch (err: any) {
      const msg = err?.message || t('Failed to connect to Intervals.icu.');
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsRefreshing(false);
      setIsPowerCurveLoading(false);
    }
  };

  const disconnectProvider = async (provider: DataProvider): Promise<string> => {
    if (!authUser) return '';
    setError(null);
    let message = `Disconnected ${provider}.`;
    if (provider === 'strava') {
      // Server-side: revokes access on Strava and deletes all Strava data.
      message = await disconnectStravaViaBackend();
    } else {
      const deleted = await disconnectProviderConnection(authUser.id, provider);
      const name = provider === 'intervals' ? 'Intervals.icu' : 'Garmin';
      message = t('{name} disconnected. Activities deleted: {n}.', { name, n: deleted });
    }
    clearPowerCurveCache();
    const bundle = await loadUserBundle(authUser.id, authUser.email);
    applySupabaseBundle(bundle, authUser.id);
    return message;
  };

  const connectStrava = async () => {
    if (!isAuthConfigured) throw new Error(t('Supabase is not configured.'));
    if (Capacitor.isNativePlatform()) {
      // Strava consent opens in the system browser; the Worker sends it back to
      // the app through the com.velopulse.app://strava link handled below.
      const { url, nonce } = await getStravaAppAuthorization();
      localStorage.setItem(STRAVA_APP_NONCE_KEY, nonce);
      await Browser.open({ url });
      return;
    }
    const authorizeUrl = await getStravaAuthorizeUrl();
    const parsed = new URL(authorizeUrl);
    if (parsed.origin !== 'https://www.strava.com') {
      throw new Error('Unexpected Strava authorization URL.');
    }
    window.location.href = parsed.toString();
  };

  // Phone app: finish Strava OAuth when the system browser returns to the app.
  const handleStravaAppReturn = async (link: string) => {
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      return;
    }
    let status = url.searchParams.get('status') || 'error';
    Browser.close().catch(() => undefined);

    if (status === 'authorized') {
      const nonce = localStorage.getItem(STRAVA_APP_NONCE_KEY) || '';
      try {
        await finishStravaAppAuthorization({
          code: url.searchParams.get('code') || '',
          state: url.searchParams.get('state') || '',
          scope: url.searchParams.get('scope') || '',
          nonce,
        });
        status = 'connected';
        if (authUser) applySupabaseBundle(await loadUserBundle(authUser.id, authUser.email), authUser.id);
      } catch (err) {
        status = (err as { status?: string }).status || 'error';
      }
    }
    localStorage.removeItem(STRAVA_APP_NONCE_KEY);
    window.dispatchEvent(new CustomEvent(STRAVA_STATUS_EVENT, { detail: status }));
  };
  const stravaReturnRef = useRef(handleStravaAppReturn);
  stravaReturnRef.current = handleStravaAppReturn;
  const authReturnRef = useRef(handleAuthAppReturn);
  authReturnRef.current = handleAuthAppReturn;

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const route = (url: string) => {
      // A return link carries one-time codes: never handle the same one twice
      // (getLaunchUrl keeps returning it if the WebView reloads).
      try {
        if (sessionStorage.getItem('velopulse_last_app_link') === url) return;
        sessionStorage.setItem('velopulse_last_app_link', url);
      } catch {
        // storage unavailable: handle the link anyway
      }
      const matchesLink = (candidate: string, prefix: string) =>
        candidate === prefix || candidate.startsWith(`${prefix}?`) || candidate.startsWith(`${prefix}/`);
      if (matchesLink(url, STRAVA_APP_LINK)) void stravaReturnRef.current(url);
      else if (matchesLink(url, AUTH_APP_LINK)) void authReturnRef.current(url);
    };
    const listener = CapacitorApp.addListener('appUrlOpen', ({ url }) => route(url));
    // Android may have closed the app while the browser was open: the return
    // link then starts the app instead of arriving as an appUrlOpen event.
    CapacitorApp.getLaunchUrl()
      .then((launch) => launch?.url && route(launch.url))
      .catch(() => undefined);
    return () => {
      void listener.then((l) => l.remove());
    };
  }, []);

  const syncStrava = async () => {
    if (!authUser) throw new Error(t('Please sign in before syncing Strava.'));
    setIsRefreshing(true);
    setError(null);
    try {
      const result = await syncStravaViaBackend();
      forgetAccountHistory();
      clearPowerCurveCache();
      const bundle = await loadUserBundle(authUser.id, authUser.email);
      applySupabaseBundle(bundle, authUser.id);
      return result.synced;
    } catch (err: any) {
      const msg = err?.message || t('Strava sync failed.');
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsRefreshing(false);
    }
  };

  const importGarminFit = async (file: File) => {
    if (!authUser) throw new Error(t('Please sign in before importing a .FIT file.'));
    setIsRefreshing(true);
    setError(null);
    try {
      const activity = await importFitFileToDatabase(authUser.id, file);
      clearPowerCurveCache();
      const bundle = await loadUserBundle(authUser.id, authUser.email);
      applySupabaseBundle(bundle, authUser.id);
      return activity;
    } catch (err: any) {
      const msg = err?.message || 'Failed to import .FIT file.';
      setError(msg);
      throw new Error(msg);
    } finally {
      setIsRefreshing(false);
    }
  };

  const loadMoreActivities = async () => {
    if (!authUser) return;
    try {
      const older = await loadOlderActivities(authUser.id, activityRowsRef.current);
      activityRowsRef.current += older.length;
      setActivities((prev) => dedupeActivities([...prev, ...older]));
      setHasOlderActivities(older.length === ACTIVITY_PAGE_SIZE);
    } catch (err: any) {
      setError(err?.message || t('Unable to load data from the database.'));
    }
  };

  // --- Legacy login methods ---
  const login = async (apiKey: string, athleteId = '0') => {
    setIsLoading(true);
    setError(null);
    try {
      const cleanKey = apiKey.trim();
      const cleanId = athleteId.trim() || '0';

      const verifiedAthlete = await getAthleteProfile(cleanKey, cleanId);

      const auth: AuthCredentials = {
        apiKey: cleanKey,
        athleteId: cleanId,
        isDemo: false,
      };

      localStorage.setItem(STORAGE_KEYS.AUTH, JSON.stringify(auth));
      setCredentials(auth);
      setAthlete(verifiedAthlete);

      await fetchFullData(auth, false);
    } catch (err: any) {
      setIsLoading(false);
      if (err instanceof IntervalsApiError) {
        setError(t(err.message));
        throw err;
      }
      const generic = t('Connection failed. Please verify your Intervals.icu API key.');
      setError(generic);
      throw new Error(generic);
    }
  };

  const loginDemo = async () => {
    setIsLoading(true);
    setError(null);
    const auth = createDemoCredentials();
    localStorage.setItem(STORAGE_KEYS.AUTH, JSON.stringify(auth));
    setCredentials(auth);
    setAthlete(MOCK_ATHLETE);
    setWellness(MOCK_WELLNESS);
    setActivities(MOCK_ACTIVITIES);
    setEvents(MOCK_CALENDAR_EVENTS);
    setPowerCurve(SIMULATED_DEMO_POWER_CURVE);
    setIsLoading(false);
  };

  const logout = () => {
    if (isSupabaseMode) {
      signOut().catch((e) => console.warn('Sign out error:', e));
    }

    localStorage.removeItem(STORAGE_KEYS.AUTH);
    localStorage.removeItem(STORAGE_KEYS.ATHLETE);
    localStorage.removeItem(STORAGE_KEYS.WELLNESS);
    localStorage.removeItem(STORAGE_KEYS.ACTIVITIES);
    localStorage.removeItem(STORAGE_KEYS.EVENTS);
    localStorage.removeItem(STORAGE_KEYS.POWER_CURVE);
    hydratedUserRef.current = null;
    void clearCachedBundles();
    void clearCachedStreams();
    clearPowerCurveCache();
    // FTP, weight and heart rate of this athlete do not stay on the device.
    clearPersonalSettings();
    riderSettingsRef.current = {};
    setAccountBikeWeightKg(undefined);
    setFtpPrefs(DEFAULT_FTP_PREFS);
    localStorage.removeItem(FTP_PREFS_KEY);
    localStorage.removeItem(HIDDEN_ACTIVITIES_KEY);
    setHiddenIds([]);
    localStorage.removeItem(RIDER_SEX_KEY);
    setRiderSex(null);
    setLocalDataOwner(null);
    setAuthUser(null);
    setProviderConnections([]);
    setCredentials(null);
    setAthlete(null);
    setWellness([]);
    setActivities([]);
    setHasOlderActivities(false);
    setEvents([]);
    setPowerCurve(EMPTY_POWER_CURVE);
    setIsPowerCurveLoading(false);
    setError(null);
  };

  const deleteAccount = async () => {
    if (!isAuthConfigured || !authUser) return;
    await deleteAccountViaBackend();
    // The user no longer exists: drop the session here, without asking the server.
    await signOut('local').catch(() => undefined);
    purgeLocalData(authUser.id);
    // Settings hold this athlete's FTP, weight and heart rate.
    localStorage.removeItem('velopulse_settings');
    localStorage.removeItem('velotrain_settings');
    localStorage.removeItem(STORAGE_KEYS.SETTINGS);
    logout();
    // Reload so nothing of the deleted account stays in memory.
    window.location.reload();
  };

  const refreshData = async () => {
    clearPowerCurveCache();
    if (isSupabaseMode && authUser) {
      setIsRefreshing(true);
      setError(null);
      try {
        // Strava first, when connected: new and older activities land in the
        // account before it is read again. A sync less than a minute ago (429)
        // is not an error here; any other failure is shown, the refresh goes on.
        let syncError: string | null = null;
        if (providerConnections.some((c) => c.provider === 'strava' && c.status === 'connected')) {
          try {
            await syncStravaViaBackend();
          } catch (err: any) {
            if (err?.httpStatus !== 429) syncError = err?.message || t('Strava sync failed.');
          }
          forgetAccountHistory();
        }
        // Garmin Connect (Personal API, allowed accounts only): new rides through
        // the .FIT path. A failure is shown; the refresh goes on.
        const garminConn = providerConnections.find((c) => c.provider === 'garmin' && c.status === 'connected');
        if (garminConn) {
          try {
            const { syncGarminActivities } = await import('../services/garmin');
            const garmin = await syncGarminActivities(authUser.id, garminConn.last_synced_at);
            if (garmin.imported > 0) forgetAccountHistory();
          } catch (err: any) {
            syncError ??= err?.message || t('Garmin Connect sync failed.');
          }
        }
        if (syncError) setError(syncError);
        const intervalsConn = providerConnections.find(
          (c) => c.provider === 'intervals' && c.status === 'connected'
        );
        if (intervalsConn) {
          const bundle = await connectAndSyncIntervals(
            authUser.id,
            SERVER_HELD_KEY,
            intervalsConn.external_athlete_id || '0',
            authUser.email
          );
          applySupabaseBundle(bundle, authUser.id);
        } else {
          const bundle = await loadUserBundle(authUser.id, authUser.email);
          applySupabaseBundle(bundle, authUser.id);
        }
        // Garmin daily wellness after Intervals.icu, which stays the main source:
        // Garmin only fills the days and values still empty. A failure is shown.
        if (garminConn) {
          try {
            const { syncGarminWellness } = await import('../services/garminWellness');
            if ((await syncGarminWellness(authUser.id)) > 0) {
              applySupabaseBundle(await loadUserBundle(authUser.id, authUser.email), authUser.id);
            }
          } catch (err: any) {
            setError(syncError ?? (err?.message || t('Garmin Connect wellness sync failed.')));
          }
        }
      } catch (err: any) {
        setError(err?.message || t('Sync failed.'));
      } finally {
        setIsRefreshing(false);
      }
      return;
    }

    if (!credentials) return;
    await fetchFullData(credentials, false);
  };

  const toggleUnits = () => {
    const updated = !useImperial;
    setUseImperial(updated);
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify({ useImperial: updated }));
    if (isSupabaseMode && authUser) {
      saveUserUnits(authUser.id, updated).catch(() => {});
    }
  };

  const saveBikeWeight = (kg: number) => {
    if (!isSupabaseMode || !authUser) return;
    const next = { ...riderSettingsRef.current, bike_weight_kg: kg };
    riderSettingsRef.current = next;
    setAccountBikeWeightKg(kg);
    saveRiderSettings(authUser.id, next).catch((err) => console.warn('Failed saving the bike weight:', err?.message));
  };

  const saveFtpPrefs = (choice: FtpPrefs) => {
    // A choice without a test keeps the saved one.
    const prefs: FtpPrefs = { ...choice, test: choice.test === undefined ? ftpPrefs.test ?? null : choice.test };
    setFtpPrefs(prefs);
    if (isSupabaseMode && authUser) {
      const next = { ...riderSettingsRef.current, ...ftpPrefsRecord(prefs) };
      riderSettingsRef.current = next;
      saveRiderSettings(authUser.id, next).catch((err) => console.warn('Failed saving the FTP choice:', err?.message));
      return;
    }
    if (credentials && !credentials.isDemo) {
      localStorage.setItem(FTP_PREFS_KEY, JSON.stringify({ owner: credentials.athleteId, ...ftpPrefsRecord(prefs) }));
    }
  };

  const saveRiderSex = (sex: RiderSex | null) => {
    setRiderSex(sex);
    if (isSupabaseMode && authUser) {
      const next: Record<string, unknown> = { ...riderSettingsRef.current };
      if (sex) next.sex = sex;
      else delete next.sex;
      riderSettingsRef.current = next;
      saveRiderSettings(authUser.id, next).catch((err) => console.warn('Failed saving the sex:', err?.message));
      return;
    }
    if (credentials && !credentials.isDemo) {
      localStorage.setItem(RIDER_SEX_KEY, JSON.stringify({ owner: credentials.athleteId, sex }));
    }
  };

  const clearError = () => setError(null);

  /**
   * Saves a completed real Ride Studio session directly inside Veloberg (localStorage + live state)
   * so it immediately appears in Activities, Dashboard, Fitness charts, and ActivityDetailView
   * even without uploading to Intervals.icu. Never saves in Demo mode.
   */
  const saveLocalSession = (
    summary: SessionSummary,
    workoutTitle?: string,
    ftp?: number
  ): Activity | null => {
    if (credentials?.isDemo) {
      return null;
    }

    const saved = saveLocalWorkoutSession(summary, workoutTitle, ftp);
    setActivities((prev) => {
      const next = [saved, ...prev.filter((a) => a.id !== saved.id)].sort(
        (a, b) => new Date(b.start_date_local).getTime() - new Date(a.start_date_local).getTime()
      );
      if (!isSupabaseMode) {
        try {
          localStorage.setItem(STORAGE_KEYS.ACTIVITIES, JSON.stringify(next));
        } catch {
          // ignore quota errors
        }
      }
      return next;
    });

    let updatedTodayWellness: Wellness | null = null;
    if (summary.trainingStressScore > 0) {
      const startTime =
        summary.startTime instanceof Date ? summary.startTime : new Date(summary.startTime || Date.now());
      setWellness((prev) => {
        const next = applyLocalLoadToWellness(prev, summary.trainingStressScore, startTime);
        updatedTodayWellness = next[next.length - 1] ?? null;
        if (!isSupabaseMode) {
          try {
            localStorage.setItem(STORAGE_KEYS.WELLNESS, JSON.stringify(next));
          } catch {
            // ignore
          }
        }
        return next;
      });
    }

    // Persist permanently to Supabase DB when logged in with Supabase
    if (isSupabaseMode && authUser) {
      const streams = loadLocalActivityStreams(saved.id);
      saveVelobergActivityToDatabase(authUser.id, saved, streams, updatedTodayWellness).catch(
        (err) => console.warn('Background Supabase save warning:', err)
      );
    }

    return saved;
  };

  const deleteLocalSession = async (activity: Activity): Promise<void> => {
    const id = String(activity.id);
    const isFitImport = activity.source === 'garmin';

    // Its load leaves the day it was added to. A .FIT import never added its load
    // to the wellness series: nothing to take back.
    const tss = isFitImport ? 0 : activity.icu_training_load ?? 0;
    const startTime = new Date(activity.start_date_local);
    let nextWellness: Wellness[] | null = null;
    let updatedDay: Wellness | null = null;
    if (tss > 0 && Number.isFinite(startTime.getTime())) {
      // From the current series (actionsRef keeps this closure fresh), so the day to save is known here.
      nextWellness = removeLocalLoadFromWellness(wellness, tss, startTime);
      const pad = (n: number) => String(n).padStart(2, '0');
      const dayId = `${startTime.getFullYear()}-${pad(startTime.getMonth() + 1)}-${pad(startTime.getDate())}`;
      updatedDay = nextWellness.find((w) => w.id === dayId) ?? null;
    }

    // The account first: a failure leaves everything as it was, and the stored
    // history is read again only once the row is gone.
    if (isSupabaseMode && authUser) {
      await deleteVelobergActivityFromDatabase(authUser.id, id, updatedDay, isFitImport ? 'garmin' : 'manual');
      forgetAccountHistory();
    }

    if (!isFitImport) deleteLocalWorkoutSession(id);
    setActivities((prev) => {
      const next = prev.filter((a) => String(a.id) !== id);
      if (!isSupabaseMode) {
        try {
          localStorage.setItem(STORAGE_KEYS.ACTIVITIES, JSON.stringify(next));
        } catch {
          // ignore quota errors
        }
      }
      return next;
    });
    if (nextWellness) {
      setWellness(nextWellness);
      if (!isSupabaseMode) {
        try {
          localStorage.setItem(STORAGE_KEYS.WELLNESS, JSON.stringify(nextWellness));
        } catch {
          // ignore
        }
      }
    }
  };

  const deleteActivity = async (activity: Activity): Promise<void> => {
    if (canDeleteActivity(activity)) {
      await deleteLocalSession(activity);
      return;
    }
    const next = withHidden(hiddenIds, activity);
    if (isSupabaseMode && authUser) {
      // Saved before it disappears: a failure leaves the ride in the list.
      const settings = { ...riderSettingsRef.current, [HIDDEN_ACTIVITIES_FIELD]: next };
      await saveRiderSettings(authUser.id, settings);
      riderSettingsRef.current = settings;
    } else if (credentials && !credentials.isDemo) {
      localStorage.setItem(HIDDEN_ACTIVITIES_KEY, JSON.stringify({ owner: credentials.athleteId, [HIDDEN_ACTIVITIES_FIELD]: next }));
    }
    setHiddenIds(next);
  };

  const hiddenActivityIds = useMemo(() => new Set(hiddenIds), [hiddenIds]);
  const visibleActivities = useMemo(() => withoutHidden(activities, hiddenActivityIds), [activities, hiddenActivityIds]);

  const latestWellness = useMemo(() => {
    if (!wellness || wellness.length === 0) return null;
    const sorted = [...wellness].sort(
      (a, b) => new Date(b.id).getTime() - new Date(a.id).getTime()
    );
    return sorted[0];
  }, [wellness]);

  const recoveryScore = useMemo(() => {
    return computeRecoveryScore(latestWellness || undefined);
  }, [latestWellness]);

  const { weeklyLoad, weeklyDurationSecs, weeklyDistanceMeters } = useMemo(() => {
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 3600 * 1000;

    let load = 0;
    let duration = 0;
    let dist = 0;

    visibleActivities.forEach((act) => {
      const actTime = new Date(act.start_date_local).getTime();
      if (actTime >= sevenDaysAgo) {
        load += act.icu_training_load || 0;
        duration += act.moving_time || 0;
        dist += act.distance || 0;
      }
    });

    return {
      weeklyLoad: Math.round(load),
      weeklyDurationSecs: duration,
      weeklyDistanceMeters: dist,
    };
  }, [visibleActivities]);

  // Library workouts: in the account's calendar table, or on this device.
  const withAccount = Boolean(isSupabaseMode && authUser && !credentials?.isDemo);
  const plannedStore: PlannedStore = withAccount && authUser ? { kind: 'account', userId: authUser.id } : { kind: 'device' };
  useEffect(() => {
    setDevicePlanned(withAccount || !credentials ? [] : loadDevicePlanned());
  }, [withAccount, credentials, authUser]);

  const allEvents = useMemo(
    () => (devicePlanned.length > 0 ? [...events, ...devicePlanned] : events),
    [events, devicePlanned]
  );

  const addPlannedWorkouts = async (drafts: PlannedDraft[]) => {
    const added = await addPlanned(plannedStore, drafts);
    if (plannedStore.kind === 'account') setEvents((prev) => [...prev, ...added]);
    else setDevicePlanned(loadDevicePlanned());
  };

  const removePlannedWorkouts = async (ids: string[]) => {
    await removePlanned(plannedStore, ids);
    const gone = new Set(ids);
    if (plannedStore.kind === 'account') setEvents((prev) => prev.filter((ev) => !gone.has(String(ev.id))));
    else setDevicePlanned(loadDevicePlanned());
  };

  // Keep action identities stable across renders while always delegating to the latest closures.
  const actionsRef = useRef({
    loadMoreActivities,
    addPlannedWorkouts,
    removePlannedWorkouts,
    login,
    loginDemo,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    connectIntervals,
    disconnectProvider,
    connectStrava,
    syncStrava,
    importGarminFit,
    saveLocalSession,
    deleteLocalSession,
    deleteActivity,
    logout,
    deleteAccount,
    refreshData,
    toggleUnits,
    saveBikeWeight,
    saveFtpPrefs,
    saveRiderSex,
    clearError,
  });
  actionsRef.current = {
    loadMoreActivities,
    addPlannedWorkouts,
    removePlannedWorkouts,
    login,
    loginDemo,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    connectIntervals,
    disconnectProvider,
    connectStrava,
    syncStrava,
    importGarminFit,
    saveLocalSession,
    deleteLocalSession,
    deleteActivity,
    logout,
    deleteAccount,
    refreshData,
    toggleUnits,
    saveBikeWeight,
    saveFtpPrefs,
    saveRiderSex,
    clearError,
  };

  const stableActions = useMemo(
    () => ({
      loadMoreActivities: () => actionsRef.current.loadMoreActivities(),
      addPlannedWorkouts: (drafts: PlannedDraft[]) => actionsRef.current.addPlannedWorkouts(drafts),
      removePlannedWorkouts: (ids: string[]) => actionsRef.current.removePlannedWorkouts(ids),
      login: (apiKey: string, athleteId?: string) => actionsRef.current.login(apiKey, athleteId),
      loginDemo: () => actionsRef.current.loginDemo(),
      signInWithEmail: (email: string, password: string) => actionsRef.current.signInWithEmail(email, password),
      signUpWithEmail: (email: string, password: string, fullName?: string) =>
        actionsRef.current.signUpWithEmail(email, password, fullName),
      signInWithGoogle: () => actionsRef.current.signInWithGoogle(),
      connectIntervals: (apiKey: string, athleteId?: string) =>
        actionsRef.current.connectIntervals(apiKey, athleteId),
      disconnectProvider: (provider: DataProvider) => actionsRef.current.disconnectProvider(provider),
      connectStrava: () => actionsRef.current.connectStrava(),
      syncStrava: () => actionsRef.current.syncStrava(),
      importGarminFit: (file: File) => actionsRef.current.importGarminFit(file),
      saveLocalSession: (summary: SessionSummary, workoutTitle?: string, ftp?: number) =>
        actionsRef.current.saveLocalSession(summary, workoutTitle, ftp),
      deleteLocalSession: (activity: Activity) => actionsRef.current.deleteLocalSession(activity),
      deleteActivity: (activity: Activity) => actionsRef.current.deleteActivity(activity),
      logout: () => actionsRef.current.logout(),
      deleteAccount: () => actionsRef.current.deleteAccount(),
      refreshData: () => actionsRef.current.refreshData(),
      toggleUnits: () => actionsRef.current.toggleUnits(),
      saveBikeWeight: (kg: number) => actionsRef.current.saveBikeWeight(kg),
      saveFtpPrefs: (prefs: FtpPrefs) => actionsRef.current.saveFtpPrefs(prefs),
      saveRiderSex: (sex: RiderSex | null) => actionsRef.current.saveRiderSex(sex),
      clearError: () => actionsRef.current.clearError(),
    }),
    []
  );

  // Signed in without an account: the FTP choice kept on this device for this athlete.
  const deviceFtpOwner = !isSupabaseMode && credentials && !credentials.isDemo ? credentials.athleteId : null;
  useEffect(() => {
    if (isSupabaseMode) return;
    if (!deviceFtpOwner) {
      setFtpPrefs(DEFAULT_FTP_PREFS);
      return;
    }
    let stored: unknown = null;
    try {
      stored = JSON.parse(localStorage.getItem(FTP_PREFS_KEY) ?? 'null');
    } catch {
      stored = null;
    }
    const owner = stored && typeof stored === 'object' ? (stored as Record<string, unknown>).owner : null;
    setFtpPrefs(owner === deviceFtpOwner ? readFtpPrefs(stored) : DEFAULT_FTP_PREFS);
  }, [isSupabaseMode, deviceFtpOwner]);

  // Signed in without an account: the activities removed from Veloberg on this device.
  useEffect(() => {
    if (isSupabaseMode) return;
    let stored: unknown = null;
    try {
      stored = JSON.parse(localStorage.getItem(HIDDEN_ACTIVITIES_KEY) ?? 'null');
    } catch {
      stored = null;
    }
    const owner = stored && typeof stored === 'object' ? (stored as Record<string, unknown>).owner : null;
    setHiddenIds(deviceFtpOwner && owner === deviceFtpOwner ? readHiddenIds(stored) : []);
    let storedSex: unknown = null;
    try {
      storedSex = JSON.parse(localStorage.getItem(RIDER_SEX_KEY) ?? 'null');
    } catch {
      storedSex = null;
    }
    const sexOwner = storedSex && typeof storedSex === 'object' ? (storedSex as Record<string, unknown>).owner : null;
    setRiderSex(deviceFtpOwner && sexOwner === deviceFtpOwner ? readRiderSex(storedSex) : null);
  }, [isSupabaseMode, deviceFtpOwner]);

  // The FTP of the chosen source replaces the imported one everywhere `athlete.ftp` is read.
  // The day of an activity, to tell whether the best 20 minutes came after the last FTP test.
  const activityDate = useMemo(() => {
    const days = new Map<string, string>();
    for (const act of activities) {
      days.set(String(act.id), act.start_date_local);
      for (const r of act.records ?? []) days.set(String(r.id), act.start_date_local);
    }
    return (id: string) => days.get(String(id)) ?? null;
  }, [activities]);
  const ftpInfo = useMemo(
    () => resolveFtp(ftpPrefs, athlete?.ftp, powerCurve, activityDate),
    [ftpPrefs, athlete?.ftp, powerCurve, activityDate]
  );
  // The same for the sex chosen in the profile.
  const athleteWithFtp = useMemo(() => {
    if (!athlete) return athlete;
    const ftp = ftpInfo.watts !== null ? ftpInfo.watts : athlete.ftp;
    const sex = riderSex ?? athlete.sex;
    return ftp !== athlete.ftp || sex !== athlete.sex ? { ...athlete, ftp, sex } : athlete;
  }, [athlete, ftpInfo.watts, riderSex]);

  const hasOlder = Boolean(authUser) && hasOlderActivities;
  const authValue = useMemo<AuthState>(
    () => ({
      isSupabaseMode,
      authUser,
      credentials,
      login: stableActions.login,
      loginDemo: stableActions.loginDemo,
      signInWithEmail: stableActions.signInWithEmail,
      signUpWithEmail: stableActions.signUpWithEmail,
      signInWithGoogle: stableActions.signInWithGoogle,
      logout: stableActions.logout,
      deleteAccount: stableActions.deleteAccount,
    }),
    [isSupabaseMode, authUser, credentials, stableActions]
  );
  const riderSettingsValue = useMemo<RiderSettingsState>(
    () => ({
      useImperial,
      accountBikeWeightKg,
      ftpPrefs,
      ftpInfo,
      riderSex,
      toggleUnits: stableActions.toggleUnits,
      saveBikeWeight: stableActions.saveBikeWeight,
      saveFtpPrefs: stableActions.saveFtpPrefs,
      saveRiderSex: stableActions.saveRiderSex,
    }),
    [useImperial, accountBikeWeightKg, ftpPrefs, ftpInfo, riderSex, stableActions]
  );
  const connectionsValue = useMemo<ConnectionsState>(
    () => ({
      providerConnections,
      connectIntervals: stableActions.connectIntervals,
      disconnectProvider: stableActions.disconnectProvider,
      connectStrava: stableActions.connectStrava,
      syncStrava: stableActions.syncStrava,
      importGarminFit: stableActions.importGarminFit,
    }),
    [providerConnections, stableActions]
  );
  const trainingDataValue = useMemo<TrainingDataState>(
    () => ({
      athlete: athleteWithFtp,
      wellness,
      activities: visibleActivities,
      hiddenActivityIds,
      hasOlderActivities: hasOlder,
      events: allEvents,
      powerCurve,
      isPowerCurveLoading,
      latestWellness,
      recoveryScore,
      weeklyLoad,
      weeklyDurationSecs,
      weeklyDistanceMeters,
      isLoading,
      isRefreshing,
      error,
      loadMoreActivities: stableActions.loadMoreActivities,
      addPlannedWorkouts: stableActions.addPlannedWorkouts,
      removePlannedWorkouts: stableActions.removePlannedWorkouts,
      saveLocalSession: stableActions.saveLocalSession,
      deleteLocalSession: stableActions.deleteLocalSession,
      deleteActivity: stableActions.deleteActivity,
      refreshData: stableActions.refreshData,
      clearError: stableActions.clearError,
    }),
    [athleteWithFtp, wellness, visibleActivities, hiddenActivityIds, hasOlder, allEvents, powerCurve, isPowerCurveLoading, latestWellness, recoveryScore, weeklyLoad, weeklyDurationSecs, weeklyDistanceMeters, isLoading, isRefreshing, error, stableActions]
  );

  return (
    <AuthContext.Provider value={authValue}>
      <RiderSettingsContext.Provider value={riderSettingsValue}>
        <ConnectionsContext.Provider value={connectionsValue}>
          <TrainingDataContext.Provider value={trainingDataValue}>{children}</TrainingDataContext.Provider>
        </ConnectionsContext.Provider>
      </RiderSettingsContext.Provider>
    </AuthContext.Provider>
  );
};

/** The auth part of the app state. */
export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AppProvider');
  return context;
}

/** The rider settings part of the app state. */
export function useRiderSettings(): RiderSettingsState {
  const context = useContext(RiderSettingsContext);
  if (!context) throw new Error('useRiderSettings must be used within an AppProvider');
  return context;
}

/** The connections part of the app state. */
export function useConnections(): ConnectionsState {
  const context = useContext(ConnectionsContext);
  if (!context) throw new Error('useConnections must be used within an AppProvider');
  return context;
}

/** The training data part of the app state. */
export function useTrainingData(): TrainingDataState {
  const context = useContext(TrainingDataContext);
  if (!context) throw new Error('useTrainingData must be used within an AppProvider');
  return context;
}
