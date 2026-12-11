import React, { Suspense, lazy, startTransition, useState, useEffect, useRef } from 'react';
import { LoginView } from './components/LoginView';
import { NewPasswordView } from './components/NewPasswordView';
import { isAuthConfigured, onPasswordRecovery, passwordResetLinkUser } from './services/auth';
import { passwordResetScreen, type ResetLink } from './utils/passwordReset';
import { getInitialAuthMode } from './utils/authMode';
import { Navbar, NavTab } from './components/Navbar';
import type { AnalyticsTab } from './components/views/FitnessView';
import type { SectionFocus } from './components/SavedSections';
import { AppProvider, useAuth, useRiderSettings, useTrainingData } from './context/AppContext';
import { BluetoothManager } from './services/bluetooth/bluetoothManager';
import {
  Activity,
  BluetoothDevicesState,
  CalendarEvent,
  ParsedWorkout,
  UserSettings,
} from './types';
import { convertCalendarEventToWorkout } from './utils/workoutConverter';
import { findLibraryWorkout, workoutToZwo } from './services/workout/library';
import { getDefaultHrZones } from './utils/zones';
import { DEFAULT_SETTINGS, loadSettingsFor, readStoredSettings, saveSettings } from './utils/userSettings';
import { sportSettingsToHrZones } from './services/intervals/api';
import { useIsMobile } from './hooks/useIsMobile';

import { t, useLang } from './i18n';

const BluetoothModal = lazy(() =>
  import('./components/BluetoothModal').then((m) => ({ default: m.BluetoothModal }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);

// Each view is loaded the first time it is shown, so that the sign-in screen
// and the dashboard do not download the charts, the map, the FIT SDK and three.js.
const loadActivityDetailView = () => import('./components/views/ActivityDetailView');
const loadActivitiesView = () => import('./components/views/ActivitiesView');
const loadCalendarView = () => import('./components/views/CalendarView');
const loadFitnessView = () => import('./components/views/FitnessView');
const loadProfileView = () => import('./components/views/ProfileView');

const ActivityDetailView = lazy(() =>
  loadActivityDetailView().then((m) => ({ default: m.ActivityDetailView }))
);
const ActivitiesView = lazy(() =>
  loadActivitiesView().then((m) => ({ default: m.ActivitiesView }))
);
const CalendarView = lazy(() => loadCalendarView().then((m) => ({ default: m.CalendarView })));
// The first view after sign-in. Its code (and the charts library) is fetched as
// soon as a session is known, while the account data is still loading, instead
// of after it.
const loadDashboardView = () => import('./components/views/DashboardView');
const DashboardView = lazy(() => loadDashboardView().then((m) => ({ default: m.DashboardView })));
const FitnessView = lazy(() => loadFitnessView().then((m) => ({ default: m.FitnessView })));
const ProfileView = lazy(() => loadProfileView().then((m) => ({ default: m.ProfileView })));
const RideStudioView = lazy(() =>
  import('./components/views/RideStudioView').then((m) => ({ default: m.RideStudioView }))
);

const ViewLoading = () => (
  <div className="flex-1 flex items-center justify-center py-16">
    <div className="w-7 h-7 border-3 border-v-mint border-t-transparent rounded-full animate-spin" />
  </div>
);

function MainApp() {
  // Re-render the whole tree when the language changes.
  useLang();
  const phoneLayout = useIsMobile();
  const { authUser, credentials } = useAuth();
  const { useImperial, accountBikeWeightKg, saveBikeWeight, saveFtpPrefs } = useRiderSettings();
  const { athlete, isLoading } = useTrainingData();
  const hasSession = Boolean(authUser || credentials);

  // Password reset link: the link signs its account in, which then chooses a
  // new password. Another account already signed in here is never offered one.
  const [resetLink, setResetLink] = useState<ResetLink>(() =>
    getInitialAuthMode() === 'reset' ? { state: 'pending' } : { state: 'none' }
  );
  useEffect(() => {
    if (!isAuthConfigured) return;
    if (getInitialAuthMode() === 'reset') {
      passwordResetLinkUser()
        .then((userId) => setResetLink(userId ? { state: 'ok', userId } : { state: 'failed' }))
        .catch(() => setResetLink({ state: 'failed' }));
    }
    return onPasswordRecovery((userId) => setResetLink({ state: 'ok', userId }));
  }, []);
  const resetScreen = passwordResetScreen(resetLink, authUser?.id ?? null);
  const endPasswordReset = () => setResetLink({ state: 'none' });

  useEffect(() => {
    if (!hasSession) return;
    void loadDashboardView();
    // Respect Data Saver / slow connections; only warm lightweight navigation views on idle.
    // Heavy chunks (charts, map, three.js, fitsdk) stay strictly on-demand.
    const conn = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return;
    const warm = () => {
      void loadActivitiesView();
      void loadCalendarView();
      void loadProfileView();
    };
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    if (ric && cic) {
      const id = ric(warm, { timeout: 2500 });
      return () => cic(id);
    }
    const timer = window.setTimeout(warm, 1200);
    return () => window.clearTimeout(timer);
  }, [hasSession]);
  const [currentTab, setCurrentTab] = useState<NavTab>('dashboard');
  const [returnTab, setReturnTab] = useState<NavTab>('activities');
  // The block of Fitness to show when coming from a number on the dashboard; null keeps the user's filter.
  const [fitnessFocus, setFitnessFocus] = useState<{ tab: AnalyticsTab; seq: number } | null>(null);
  const [selectedActivity, setSelectedActivity] = useState<Activity | null>(null);
  const [activityFocus, setActivityFocus] = useState<SectionFocus | null>(null);

  const handleSelectActivity = (activity: Activity, focus?: SectionFocus) => {
    startTransition(() => {
      setReturnTab(currentTab);
      // Back on Fitness the remembered filter applies, not the block the dashboard pointed at.
      setFitnessFocus(null);
      setSelectedActivity(activity);
      setActivityFocus(focus ?? null);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackFromActivity = () => {
    startTransition(() => {
      setSelectedActivity(null);
      setActivityFocus(null);
      setCurrentTab(returnTab);
    });
  };

  const handleSelectTab = (tab: NavTab) => {
    startTransition(() => {
      setSelectedActivity(null);
      setActivityFocus(null);
      if (tab === 'fitness') setFitnessFocus(null);
      setCurrentTab(tab);
    });
  };

  // User Settings state
  // FTP, weights and heart rates belong to one account: when another account
  // (or nobody) is signed in on this device, they go back to the defaults.
  const settingsOwner = authUser?.id ?? (credentials?.isDemo ? 'demo' : credentials?.athleteId) ?? null;
  // Until the session is known the owner is not either: nothing is reset yet.
  const [settings, setSettings] = useState<UserSettings>(() =>
    isLoading ? readStoredSettings() : loadSettingsFor(settingsOwner)
  );
  const [loadedOwner, setLoadedOwner] = useState<string | null | undefined>(() =>
    isLoading ? undefined : settingsOwner
  );
  useEffect(() => {
    if (isLoading || loadedOwner === settingsOwner) return;
    setSettings(loadSettingsFor(settingsOwner));
    setLoadedOwner(settingsOwner);
  }, [settingsOwner, isLoading, loadedOwner]);

  // Keep settings FTP/weight synced if athlete profile updates from Intervals.icu
  useEffect(() => {
    if (athlete) {
      setSettings((prev) => {
        let changed = false;
        const updated = { ...prev };
        if (athlete.ftp && athlete.ftp !== prev.ftp) {
          updated.ftp = athlete.ftp;
          changed = true;
        }
        if (athlete.weight && Math.abs(athlete.weight - prev.riderWeightKg) > 0.5) {
          updated.riderWeightKg = athlete.weight;
          changed = true;
        }
        if (athlete.maxHR && athlete.maxHR !== prev.maxHeartRate) {
          updated.maxHeartRate = athlete.maxHR;
          changed = true;
        }
        if (athlete.restingHR && athlete.restingHR !== prev.restingHeartRate) {
          updated.restingHeartRate = athlete.restingHR;
          changed = true;
        }
        if (!prev.hrZones || prev.hrZones.length === 0 || athlete.sportSettings) {
          const matchSport = athlete.sportSettings?.find((s) => s.types?.includes('Ride') || s.id === 'Ride') || athlete.sportSettings?.[0];
          if (matchSport?.hr_zones && matchSport.hr_zones.length > 0) {
            const zones = sportSettingsToHrZones(matchSport, updated.maxHeartRate, updated.restingHeartRate);
            // Same zones again: keep the settings object, so nothing re-renders or resets.
            if (JSON.stringify(zones) !== JSON.stringify(prev.hrZones)) {
              updated.hrZones = zones;
              changed = true;
            }
          } else if (!prev.hrZones || prev.hrZones.length === 0) {
            updated.hrZones = getDefaultHrZones(updated.maxHeartRate, updated.restingHeartRate);
            changed = true;
          }
        }
        if (changed) {
          saveSettings(updated);
          return updated;
        }
        return prev;
      });
    }
    // Runs again once the settings of the signed-in account are loaded.
  }, [athlete, loadedOwner]);

  // The bike weight lives in the account, so it is the same on every device
  // and survives signing out. Once the settings of the signed-in account are
  // loaded: the account value wins; an account without one takes the value
  // set on this device, when it is not the default.
  const accountSettingsReady = Boolean(authUser) && !isLoading && loadedOwner === settingsOwner;
  useEffect(() => {
    if (!accountSettingsReady || accountBikeWeightKg === undefined) return;
    if (accountBikeWeightKg === null) {
      if (settings.bikeWeightKg !== DEFAULT_SETTINGS.bikeWeightKg) saveBikeWeight(settings.bikeWeightKg);
      return;
    }
    if (accountBikeWeightKg === settings.bikeWeightKg) return;
    setSettings((prev) => {
      const updated = { ...prev, bikeWeightKg: accountBikeWeightKg };
      saveSettings(updated);
      return updated;
    });
    // Only when the account value or the loaded account changes, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountSettingsReady, accountBikeWeightKg]);

  // Persist settings changes
  const handleUpdateSettings = (newSettings: UserSettings) => {
    if (authUser && newSettings.bikeWeightKg !== settings.bikeWeightKg) saveBikeWeight(newSettings.bikeWeightKg);
    // A typed FTP is the athlete's choice: it stays, instead of being replaced by the imported one.
    if (newSettings.ftp !== settings.ftp) saveFtpPrefs({ source: 'manual', manualFtp: newSettings.ftp });
    setSettings(newSettings);
    saveSettings(newSettings);
  };

  // Bluetooth Manager shared across app (lazily instantiated once, not on every render)
  const bluetoothManagerRef = useRef<BluetoothManager | null>(null);
  if (!bluetoothManagerRef.current) {
    bluetoothManagerRef.current = new BluetoothManager();
  }
  const bluetoothManager = bluetoothManagerRef.current;
  const [devicesState, setDevicesState] = useState<BluetoothDevicesState>(() => bluetoothManager.getState());

  useEffect(() => {
    bluetoothManager.setOnStateChange((state) => {
      setDevicesState(state);
    });
  }, [bluetoothManager]);

  // Modals state
  const [isBluetoothModalOpen, setIsBluetoothModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);

  // Active workout loaded from Calendar
  const [activeWorkoutFromCalendar, setActiveWorkoutFromCalendar] = useState<ParsedWorkout | null>(null);
  const [isRoadViewActive, setIsRoadViewActive] = useState(false);

  const handleNavigateToFitness = (subTab?: AnalyticsTab) => {
    startTransition(() => {
      setFitnessFocus(subTab ? { tab: subTab, seq: Date.now() } : null);
      setCurrentTab('fitness');
    });
  };

  const handleRideCalendarWorkout = async (event: CalendarEvent) => {
    // A library workout rides its real structure; anything else is shaped from its name and length.
    const fromLibrary = findLibraryWorkout(event.workout_id);
    if (fromLibrary) {
      const { parseZwoWorkout } = await import('./services/workout/zwoParser');
      setActiveWorkoutFromCalendar(parseZwoWorkout(workoutToZwo(fromLibrary), settings.ftp));
      setCurrentTab('ride');
      return;
    }
    setActiveWorkoutFromCalendar(convertCalendarEventToWorkout(event, settings.ftp));
    setCurrentTab('ride');
  };

  if (resetScreen === 'form' && authUser) {
    return <NewPasswordView email={authUser.email} onDone={endPasswordReset} />;
  }
  if (resetScreen === 'failed-signed-in') {
    return <NewPasswordView linkFailed onDone={endPasswordReset} />;
  }

  if (isLoading || resetScreen === 'loading') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-v-page gap-3">
        <div className="w-9 h-9 border-3 border-v-mint border-t-transparent rounded-full animate-spin" />
        <span className="text-xs font-bold text-slate-400">{t('Loading Veloberg...')}</span>
      </div>
    );
  }

  if (!credentials) {
    return <LoginView resetLinkFailed={resetScreen === 'failed-signed-out'} />;
  }

  return (
    <div className="min-h-screen bg-v-page text-v-fg flex flex-col font-sans selection:bg-v-mint/20 selection:text-v-mint">
      <Navbar
        currentTab={selectedActivity ? returnTab : currentTab}
        onSelectTab={handleSelectTab}
        devicesState={devicesState}
        onOpenBluetooth={() => setIsBluetoothModalOpen(true)}
      />

      <main
        className={`flex-1 w-full mx-auto flex flex-col ${
          currentTab === 'ride' && !selectedActivity && isRoadViewActive && !phoneLayout
            ? 'min-h-[calc(100dvh-var(--header-h))] lg:h-[calc(100dvh-var(--header-h))] lg:max-h-[calc(100dvh-var(--header-h))] lg:overflow-hidden p-0'
            : currentTab === 'ride' && !selectedActivity
            ? phoneLayout
              ? 'max-w-7xl px-page pt-4 pb-[max(6rem,calc(env(safe-area-inset-bottom)+5rem))] sm:py-8'
              : 'max-w-7xl px-page min-h-[calc(100dvh-var(--header-h))] lg:h-[calc(100dvh-var(--header-h))] lg:max-h-[calc(100dvh-var(--header-h))] py-4 sm:py-6 lg:overflow-hidden justify-between'
            : phoneLayout
            ? 'max-w-7xl px-page pt-4 pb-[max(6rem,calc(env(safe-area-inset-bottom)+5rem))] sm:py-8'
            : 'max-w-7xl px-page py-6 sm:py-8'
        }`}
      >
        <Suspense fallback={<ViewLoading />}>
        {selectedActivity ? (
          <ActivityDetailView
            activity={selectedActivity}
            onBack={handleBackFromActivity}
            returnTabName={
              returnTab === 'dashboard'
                ? t('Dashboard')
                : returnTab === 'fitness'
                  ? t('Fitness')
                  : returnTab === 'plan'
                    ? t('Training Plan')
                    : t('Activities')
            }
            useImperial={useImperial}
            settings={settings}
            focusSection={activityFocus}
          />
        ) : (
          <>
            {currentTab === 'dashboard' && (
              <DashboardView
                onSelectActivity={handleSelectActivity}
                onNavigateTab={handleSelectTab}
                onNavigateAnalytics={handleNavigateToFitness}
                onOpenBluetooth={() => setIsBluetoothModalOpen(true)}
                onRideWorkout={handleRideCalendarWorkout}
              />
            )}

            {currentTab === 'ride' && (
              <RideStudioView
                settings={settings}
                onUpdateSettings={handleUpdateSettings}
                bluetoothManager={bluetoothManager}
                devicesState={devicesState}
                isBluetoothModalOpen={isBluetoothModalOpen}
                setIsBluetoothModalOpen={setIsBluetoothModalOpen}
                isSettingsModalOpen={isSettingsModalOpen}
                setIsSettingsModalOpen={setIsSettingsModalOpen}
                activeWorkoutFromCalendar={activeWorkoutFromCalendar}
                onClearCalendarWorkout={() => setActiveWorkoutFromCalendar(null)}
                useImperial={useImperial}
                onRoadModeChange={setIsRoadViewActive}
                onSelectActivity={handleSelectActivity}
              />
            )}

            {currentTab === 'fitness' && (
              <FitnessView
                key={fitnessFocus?.seq ?? 'fitness'}
                focus={fitnessFocus?.tab ?? null}
                onSelectActivity={handleSelectActivity}
              />
            )}

            {currentTab === 'activities' && (
              <ActivitiesView onSelectActivity={handleSelectActivity} />
            )}

            {currentTab === 'plan' && (
              <CalendarView onRideWorkout={handleRideCalendarWorkout} onSelectActivity={handleSelectActivity} />
            )}

            {currentTab === 'profile' && !credentials?.isDemo && (
              <ProfileView
                settings={settings}
                onOpenSettings={() => setIsSettingsModalOpen(true)}
                onOpenBluetooth={() => setIsBluetoothModalOpen(true)}
              />
            )}
          </>
        )}
        </Suspense>
      </main>

      {/* Global Bluetooth Sensors Modal */}
      {isBluetoothModalOpen && (
        <Suspense fallback={null}>
          <BluetoothModal
            isOpen={isBluetoothModalOpen}
            onClose={() => setIsBluetoothModalOpen(false)}
            devicesState={devicesState}
            onConnectTrainer={() => bluetoothManager.connectTrainer()}
            onDisconnectTrainer={() => bluetoothManager.disconnectTrainer()}
            onConnectCadence={() => bluetoothManager.connectCadence()}
            onDisconnectCadence={() => bluetoothManager.disconnectCadence()}
            onConnectHeartRate={() => bluetoothManager.connectHeartRate()}
            onDisconnectHeartRate={() => bluetoothManager.disconnectHeartRate()}
            onToggleSimulation={() => bluetoothManager.toggleSimulation()}
          />
        </Suspense>
      )}

      {/* Global Settings Modal */}
      {isSettingsModalOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={isSettingsModalOpen}
            onClose={() => setIsSettingsModalOpen(false)}
            settings={settings}
            onSaveSettings={handleUpdateSettings}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <MainApp />
    </AppProvider>
  );
}
