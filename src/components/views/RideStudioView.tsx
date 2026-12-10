import React, { useState, useEffect, useRef, useMemo, Suspense, lazy } from 'react';
import { MetricCard } from '../MetricCard';
import { WorkoutProfileChart } from '../WorkoutProfileChart';
import { WorkoutControls } from '../WorkoutControls';
import { SessionSummaryModal } from '../SessionSummaryModal';
import { WorkoutModal } from '../WorkoutModal';
import type { RoadTheme, RoadQuality, RoadWorld } from '../RoadScene3D';
import { useIsMobile } from '../../hooks/useIsMobile';
import { Capacitor } from '@capacitor/core';

// Loaded on demand: the phone app has no 3D road, so it never loads three.js.
// The modals stay static: they can open mid-ride, and a chunk missing after a deploy
// would trigger the preload-error reload and lose the ride in progress.
const RoadScene3D = lazy(() => import('../RoadScene3D').then((m) => ({ default: m.RoadScene3D })));

const NOOP_SELECT_INTERVAL = (_idx: number) => {};

// Wind resistance coefficient sent to the trainer in simulation mode (kg/m), the
// usual value of a rider on the hoods.
const SIM_WIND_COEFFICIENT = 0.51;

import {
  Activity as CyclingActivity,
  BluetoothDevicesState,
  ParsedWorkout,
  SessionStatus,
  SessionSummary,
  SessionWbal,
  TelemetryData,
  TelemetrySample,
  UserSettings,
} from '../../types';

import { BluetoothManager, TelemetryEvent } from '../../services/bluetooth/bluetoothManager';
import { CyclingPhysicsEngine } from '../../services/physics/speedCalculator';
import { buildWorldTerrain } from '../../services/fit/virtualRoutes';
import { VIRTUAL_WORLDS } from '../../services/fit/worldShapes';
import { FreeRideControl, FreeRideMode, formatGrade, gradeColor } from '../FreeRideControl';
import { WorkoutEngine, WorkoutEngineState } from '../../services/workout/workoutEngine';
import { getPowerZoneInfo, getPowerZoneNumber, getHeartRateZoneInfo } from '../../utils/zones';
import { SAMPLE_WORKOUTS, parseZwoWorkout } from '../../services/workout/zwoParser';
import { useApp } from '../../context/AppContext';

import {
  CriticalPowerResult,
  CriticalPowerUnavailableReason,
  WBAL_LOW_FRACTION,
  advanceWbal,
  estimateCriticalPower,
} from '../../utils/criticalPower';
import {
  Zap,
  Activity,
  Heart,
  Gauge,
  Flame,
  Clock,
  Compass,
  Bluetooth,
  Dumbbell,
  BatteryMedium,
  Eye,
  EyeOff,
  LayoutGrid,
  Mountain,
  Sun,
  Sunset,
  CloudFog,
  Moon,
  Leaf,
  Maximize2,
  Minimize2,
  Play,
  Pause,
  Square,
  SkipBack,
  SkipForward,
  Sparkles,
} from 'lucide-react';

import { t } from '../../i18n';
import { negligibleSessionReason, scopedStorageKey } from '../../services/localWorkouts';
import { ftpFromTestSession, type FtpTestKind } from '../../utils/ftpSource';

/** Titles of the library tests whose result sets the FTP (see LIBRARY_WORKOUTS, ids test-20 and test-ramp). */
const FTP_TEST_WORKOUTS: Record<string, FtpTestKind> = { '20-Minute FTP Test': '20min', 'Ramp Test': 'ramp' };

/** Supabase user id of the admin account (the one named ADMIN). */
const ADMIN_USER_ID = '6ed182b7-fcb4-4dd5-9a9b-87c3405fba52';

/**
 * Why there is no CP estimate, in one short line for the cockpit. The studio
 * writes in English, like the rest of this screen.
 */
const CP_UNAVAILABLE_TEXT: Record<CriticalPowerUnavailableReason, string> = {
  'no-curve': 'Intervals.icu returned no power curve for this athlete.',
  'durations-missing': 'your power curve needs two efforts between 2 and 20 minutes.',
  'durations-too-close': 'the durations of your power curve are too close together.',
  'model-not-applicable':
    'your power curve between 2 and 20 minutes does not fit the critical power model.',
};

/** Live W'bal of the session: the reserve now, and the lowest reached so far. */
interface LiveWbal {
  /** Reserve left, in joules. Negative when the athlete went past W'. */
  joules: number;
  /** Lowest reserve of the session, in joules. */
  lowestJoules: number;
}

interface RideStudioViewProps {
  settings: UserSettings;
  onUpdateSettings: (settings: UserSettings) => void;
  bluetoothManager: BluetoothManager;
  devicesState: BluetoothDevicesState;
  isBluetoothModalOpen: boolean;
  setIsBluetoothModalOpen: (open: boolean) => void;
  isSettingsModalOpen: boolean;
  setIsSettingsModalOpen: (open: boolean) => void;
  activeWorkoutFromCalendar?: ParsedWorkout | null;
  onClearCalendarWorkout?: () => void;
  useImperial?: boolean;
  onRoadModeChange?: (isRoad: boolean) => void;
  onSelectActivity?: (activity: CyclingActivity) => void;
}

export const RideStudioView: React.FC<RideStudioViewProps> = ({
  settings,
  onUpdateSettings,
  bluetoothManager,
  devicesState,
  isBluetoothModalOpen,
  setIsBluetoothModalOpen,
  isSettingsModalOpen,
  setIsSettingsModalOpen,
  activeWorkoutFromCalendar,
  onClearCalendarWorkout,
  useImperial = false,
  onRoadModeChange,
  onSelectActivity,
}) => {
  const isNative = Capacitor.isNativePlatform();
  // Phone layout (app, or phone held upright in the browser): compact cockpit.
  const phoneLayout = useIsMobile();
  // The phone keeps only the data cockpit for a quick ride on the trainer.
  const roadAvailable = !phoneLayout;
  const { powerCurve, credentials, saveLocalSession, deleteLocalSession, authUser, ftpInfo, ftpPrefs, saveFtpPrefs } = useApp();
  // The athlete's real FTP (imported, typed or estimated). null when there is none yet: the
  // trainer targets still use the settings value, but a ride is never saved with that default.
  const knownFtp = ftpInfo.watts;
  // The Simulate button is only for the admin account, to try worlds without a trainer.
  const canSimulate = authUser?.id === ADMIN_USER_ID;

  // CP and W' estimated on the power curve the app already downloaded. Without
  // the estimate the studio shows no reserve: it never derives CP from the FTP.
  const criticalPower = useMemo<CriticalPowerResult>(() => {
    const curve = powerCurve.recent ?? powerCurve.season;
    return estimateCriticalPower(curve?.samples ?? null, curve?.label ?? '');
  }, [powerCurve]);

  // Services instances (lazy-initialized refs so they are created once, never per 1s render)
  const physicsEngineRef = useRef<CyclingPhysicsEngine>(null!);
  if (!physicsEngineRef.current) {
    physicsEngineRef.current = new CyclingPhysicsEngine(settings);
  }
  const workoutEngineRef = useRef<WorkoutEngine>(null!);
  if (!workoutEngineRef.current) {
    workoutEngineRef.current = new WorkoutEngine(settings.ftp, settings.soundAlerts);
  }

  // Modals state
  const [isWorkoutModalOpen, setIsWorkoutModalOpen] = useState(false);
  const [isSummaryModalOpen, setIsSummaryModalOpen] = useState(false);
  const isSummaryModalOpenRef = useRef(false);

  useEffect(() => {
    isSummaryModalOpenRef.current = isSummaryModalOpen;
  }, [isSummaryModalOpen]);

  // 3D Road View preferences (persisted locally; defaults to lightweight Eco 3D Road)
  const [storedViewMode, setViewMode] = useState<'road' | 'classic'>(() => {
    const saved = localStorage.getItem('velopulse_ride_view_mode');
    return saved === 'classic' ? 'classic' : 'road';
  });
  const viewMode: 'road' | 'classic' = roadAvailable ? storedViewMode : 'classic';
  const [roadTheme, setRoadTheme] = useState<RoadTheme>(() => {
    const saved = localStorage.getItem('velopulse_road_theme');
    if (saved === 'day' || saved === 'golden' || saved === 'mist' || saved === 'night') {
      return saved;
    }
    return 'day';
  });
  const [roadQuality, setRoadQuality] = useState<RoadQuality>(() => {
    const saved = localStorage.getItem('velopulse_road_quality');
    return saved === 'normal' ? 'normal' : 'eco';
  });
  const [roadWorld, setRoadWorld] = useState<RoadWorld>(() => {
    const saved = localStorage.getItem('velopulse_road_world');
    if (VIRTUAL_WORLDS.includes(saved as RoadWorld)) {
      return saved as RoadWorld;
    }
    return 'valley';
  });
  const [hudHidden, setHudHidden] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const roadContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    onRoadModeChange?.(viewMode === 'road');
    return () => {
      onRoadModeChange?.(false);
    };
  }, [viewMode, onRoadModeChange]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleToggleFullscreen = () => {
    const el = roadContainerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem('velopulse_ride_view_mode', storedViewMode);
      localStorage.setItem('velopulse_road_theme', roadTheme);
      localStorage.setItem('velopulse_road_quality', roadQuality);
      localStorage.setItem('velopulse_road_world', roadWorld);
    } catch {
      // ignore storage errors
    }
  }, [storedViewMode, roadTheme, roadQuality, roadWorld]);

  // Keyboard shortcut 'H' to toggle clean HUD in Road View
  useEffect(() => {
    if (viewMode !== 'road') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H') {
        setHudHidden((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode]);

  // Workout & Engine state
  const [currentWorkout, setCurrentWorkout] = useState<ParsedWorkout | null>(null);
  const currentWorkoutRef = useRef<ParsedWorkout | null>(null);
  currentWorkoutRef.current = currentWorkout;

  // Free ride: the trainer follows the grade of the world's road ('sim'), or
  // holds the watts the rider sets ('erg').
  const [freeRideMode, setFreeRideMode] = useState<FreeRideMode>(() =>
    localStorage.getItem('velopulse_free_ride_mode') === 'erg' ? 'erg' : 'sim'
  );
  const isFreeRide = !currentWorkout;
  const roadSimActive = isFreeRide && freeRideMode === 'sim';
  const roadSimActiveRef = useRef(roadSimActive);
  roadSimActiveRef.current = roadSimActive;
  const terrain = useMemo(() => buildWorldTerrain(roadWorld), [roadWorld]);
  const terrainRef = useRef(terrain);
  terrainRef.current = terrain;
  const [roadGrade, setRoadGrade] = useState(() => terrain.gradeAt(0));
  // Grade the trainer last accepted; null sends it again on the next second.
  const lastSentGradeRef = useRef<number | null>(null);
  // Watts the rider set in free ride ERG; null until the first change.
  const manualTargetRef = useRef<number | null>(null);

  // Target of the second: the workout's, or in free ride the rider's watts.
  function freeRideTarget(): number {
    if (!currentWorkoutRef.current && manualTargetRef.current !== null) return manualTargetRef.current;
    return workoutEngineRef.current.calculateInstantaneousTargetWatts();
  }

  useEffect(() => {
    try {
      localStorage.setItem('velopulse_free_ride_mode', freeRideMode);
    } catch {
      // ignore storage errors
    }
  }, [freeRideMode]);
  const [engineState, setEngineState] = useState<WorkoutEngineState>(
    workoutEngineRef.current.getState()
  );

  // Raw telemetry live cache
  const rawPowerRef = useRef(0);
  const rawCadenceRef = useRef(0);
  const rawHeartRateRef = useRef(0);
  const trainerSpeedRef = useRef<number | undefined>(undefined);
  const powerHistoryRef = useRef<number[]>([]); // for 3s rolling average
  const power30sHistoryRef = useRef<number[]>([]); // for Normalized Power

  // Live telemetry for display
  const [telemetry, setTelemetry] = useState<TelemetryData>({
    power: 0,
    power3s: 0,
    targetPower: Math.round(settings.ftp * 0.65),
    cadence: 0,
    heartRate: 0,
    speedKmh: 0,
    speedMps: 0,
    speedMph: 0,
    distanceMeters: 0,
    elapsedSeconds: 0,
    powerZone: 1,
    hrZone: 1,
    calories: 0,
    workKj: 0,
  });

  // Live W'bal: the reserve moves only in the 1-second loop, so the ref carries
  // it between ticks and the state only feeds the card.
  const [liveWbal, setLiveWbal] = useState<LiveWbal | null>(null);
  const liveWbalRef = useRef<LiveWbal | null>(null);
  const criticalPowerRef = useRef<CriticalPowerResult>(criticalPower);

  // Session recording state
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('idle');
  const sessionStatusRef = useRef<SessionStatus>('idle');
  const sessionStartTimeRef = useRef<Date | null>(null);
  const sessionSecondsRef = useRef<number>(0);
  const samplesRef = useRef<TelemetrySample[]>([]);
  const [sessionSummary, setSessionSummary] = useState<SessionSummary | null>(null);
  const [savedActivity, setSavedActivity] = useState<CyclingActivity | null>(null);
  // Why the last session was not saved on its own (too short, almost no power); null when it was.
  const [skippedReason, setSkippedReason] = useState<'short' | 'no-power' | null>(null);
  const [deletedSaved, setDeletedSaved] = useState(false);
  // The session-end handler of the latest render, for callbacks set once at mount.
  const finishSessionRef = useRef<() => void>(() => {});
  // The free-effort interval the trainer was last released for, and the rolling
  // resistance to simulate then (read from callbacks set once at mount).
  const freeEffortRef = useRef<string | null>(null);
  const crrRef = useRef(settings.crr);
  crrRef.current = settings.crr;
  // The FTP the sample workout loaded at mount is scaled to.
  const initialFtpRef = useRef(settings.ftp);
  // The result of a 20-minute FTP test just finished; null for any other session.
  const [testResult, setTestResult] = useState<{ kind: FtpTestKind; watts: number; effortWatts: number } | null>(null);

  // Setup services callbacks on mount
  useEffect(() => {
    const bm = bluetoothManager;
    const we = workoutEngineRef.current;

    bm.setOnTelemetry((event: TelemetryEvent) => {
      if (event.power !== undefined) rawPowerRef.current = event.power;
      if (event.cadence !== undefined) rawCadenceRef.current = event.cadence;
      if (event.heartRate !== undefined) rawHeartRateRef.current = event.heartRate;
      if (event.trainerSpeedKmh !== undefined) trainerSpeedRef.current = event.trainerSpeedKmh;
    });

    we.setCallbacks(
      (newEngineState) => {
        setEngineState(newEngineState);
      },
      (targetWatts) => {
        // In free ride the rider, not the engine, chooses what the trainer does.
        if (!currentWorkoutRef.current) return;
        // A free effort (an FTP test, a sprint): no power held, a flat road the
        // rider pushes with the gears. Sent once per interval.
        const interval = we.getState().currentInterval;
        if (interval && (interval.type === 'FreeRide' || interval.type === 'MaxEffort')) {
          if (freeEffortRef.current !== interval.id) {
            freeEffortRef.current = interval.id;
            void bm.setSimulationGrade(0, crrRef.current, SIM_WIND_COEFFICIENT);
          }
          return;
        }
        freeEffortRef.current = null;
        // Trainer writes never reject: a failed write returns false and is logged.
        void bm.setTargetPower(targetWatts);
      },
      () => {
        // The latest render's handler: this callback is set once, at mount.
        finishSessionRef.current();
      }
    );

    // Load initial sample workout if none is present
    try {
      const defaultSample = parseZwoWorkout(SAMPLE_WORKOUTS[0].xml, initialFtpRef.current);
      setCurrentWorkout(defaultSample);
      we.loadWorkout(defaultSample);
    } catch (e) {
      console.warn('Initial workout load:', e);
    }
    // bluetoothManager is created once by App, so this runs once, at mount.
  }, [bluetoothManager]);

  // Watch for active workout passed in from Calendar or external trigger
  useEffect(() => {
    if (activeWorkoutFromCalendar) {
      setCurrentWorkout(activeWorkoutFromCalendar);
      workoutEngineRef.current.loadWorkout(activeWorkoutFromCalendar);
    }
  }, [activeWorkoutFromCalendar]);

  // The 1-second loop and the session handlers read the status from the ref, so
  // a new estimate does not restart the loop.
  useEffect(() => {
    sessionStatusRef.current = sessionStatus;
  }, [sessionStatus]);

  // A new estimate of CP and W' arrives when the power curve is downloaded again.
  useEffect(() => {
    criticalPowerRef.current = criticalPower;

    if (criticalPower.status !== 'ok') {
      liveWbalRef.current = null;
      setLiveWbal(null);
      return;
    }

    const fullJoules = criticalPower.estimate.wPrimeJoules;
    const current = liveWbalRef.current;
    const next: LiveWbal =
      current === null || sessionStatusRef.current === 'idle'
        ? { joules: fullJoules, lowestJoules: fullJoules }
        : // During a session the reserve keeps its value, but never stays above
          // a full reserve that just got smaller.
          {
            joules: Math.min(current.joules, fullJoules),
            lowestJoules: Math.min(current.lowestJoules, fullJoules),
          };

    liveWbalRef.current = next;
    setLiveWbal(next);
  }, [criticalPower]);

  // Update physics engine and workout engine when settings change
  useEffect(() => {
    physicsEngineRef.current.updateSettings(settings);
    workoutEngineRef.current.setFtp(settings.ftp);
    workoutEngineRef.current.setSoundEnabled(settings.soundAlerts);
  }, [settings]);

  // Main 1-second simulation & telemetry loop
  const targetCadenceRef = useRef<number | undefined>(undefined);
  targetCadenceRef.current = engineState.instantaneousTargetCadence;

  useEffect(() => {
    const timer = setInterval(() => {
      // Grade of the road under the wheel: in free ride it sets the trainer's
      // resistance and the virtual speed.
      const physicsEngine = physicsEngineRef.current;
      if (roadSimActiveRef.current) {
        const grade = terrainRef.current.gradeAt(physicsEngine.getDistanceMeters());
        physicsEngine.setRoadGrade(grade);
        setRoadGrade(grade);
        const lastSent = lastSentGradeRef.current;
        if (lastSent === null || Math.abs(grade - lastSent) >= 0.1) {
          lastSentGradeRef.current = grade;
          void bluetoothManager
            .setSimulationGrade(grade, settings.crr, SIM_WIND_COEFFICIENT)
            .then((ok) => {
              if (!ok && lastSentGradeRef.current === grade) lastSentGradeRef.current = null;
            });
        }
      } else {
        physicsEngine.setRoadGrade(null);
      }

      const power = rawPowerRef.current;
      const cadence = rawCadenceRef.current;
      const heartRate = rawHeartRateRef.current;

      powerHistoryRef.current.push(power);
      if (powerHistoryRef.current.length > 3) {
        powerHistoryRef.current.shift();
      }
      const power3s = Math.round(
        powerHistoryRef.current.reduce((a, b) => a + b, 0) / powerHistoryRef.current.length
      );

      if (sessionStatus === 'running') {
        workoutEngineRef.current.tick();
        power30sHistoryRef.current.push(power);

        const physics = physicsEngineRef.current.step(power, cadence, 1.0);

        const currentSpeedKmh =
          settings.speedSource === 'trainer' && trainerSpeedRef.current !== undefined
            ? trainerSpeedRef.current
            : physics.currentVelocityKmh;
        const currentSpeedMps = currentSpeedKmh / 3.6;
        const currentSpeedMph = currentSpeedKmh * 0.621371;

        const dt = 1;
        const joules = power * dt;

        // W'bal of this second. The reserve moves only while the session runs:
        // on pause this branch does not run and the reserve stands still.
        const cp = criticalPowerRef.current;
        const prevWbal = liveWbalRef.current;
        if (cp.status === 'ok' && prevWbal !== null) {
          const wbalJoules = advanceWbal(
            prevWbal.joules,
            power,
            dt,
            cp.estimate.cpWatts,
            cp.estimate.wPrimeJoules
          );
          const nextWbal: LiveWbal = {
            joules: wbalJoules,
            lowestJoules: Math.min(prevWbal.lowestJoules, wbalJoules),
          };
          liveWbalRef.current = nextWbal;
          setLiveWbal(nextWbal);
        }

        sessionSecondsRef.current += 1;
        const currentElapsedSeconds = sessionSecondsRef.current;

        const curTarget = freeRideTarget();
        const pZone = getPowerZoneNumber(power, settings.ftp);
        const hrZone = getHeartRateZoneInfo(heartRate, settings.maxHeartRate, settings.hrZones).zone;

        setTelemetry((prev) => {
          const workKj = (prev.workKj || 0) + joules / 1000;
          const calories = (prev.calories || 0) + (power > 0 ? joules / (4184 * 0.24) : 0);

          return {
            power,
            power3s,
            targetPower: curTarget,
            cadence,
            targetCadence: targetCadenceRef.current,
            heartRate,
            speedKmh: Number(currentSpeedKmh.toFixed(1)),
            speedMps: Number(currentSpeedMps.toFixed(2)),
            speedMph: Number(currentSpeedMph.toFixed(1)),
            trainerReportedSpeed: trainerSpeedRef.current,
            distanceMeters: physics.totalDistanceMeters,
            elapsedSeconds: currentElapsedSeconds,
            powerZone: pZone,
            hrZone,
            calories: Math.round(calories),
            workKj: Number(workKj.toFixed(1)),
          };
        });

        samplesRef.current.push({
          timestamp: new Date(),
          elapsedSeconds: currentElapsedSeconds,
          power,
          cadence,
          heartRate,
          speedMps: currentSpeedMps,
          distanceMeters: physics.totalDistanceMeters,
          targetPower: curTarget,
        });
      } else {
        // Auto-start directly from trainer pedaling when idle (never auto-resumes from paused,
        // never auto-stops when pedaling stops, and blocked while viewing session summary).
        const trainerSpd = trainerSpeedRef.current ?? 0;
        const hasPedalingMotion = power >= 20 || trainerSpd >= 3 || cadence >= 15;
        if (sessionStatus === 'idle' && !isSummaryModalOpenRef.current && hasPedalingMotion) {
          handleStartSession();
          return;
        }

        const curTarget = freeRideTarget();
        const pZone = getPowerZoneNumber(power, settings.ftp);
        const hrZone = getHeartRateZoneInfo(heartRate, settings.maxHeartRate, settings.hrZones).zone;

        setTelemetry((prev) => ({
          ...prev,
          power,
          power3s,
          targetPower: curTarget,
          cadence,
          heartRate,
          powerZone: pZone,
          hrZone,
        }));
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [sessionStatus, settings, bluetoothManager]);

  // When the free ride mode, the world or the trainer changes, the trainer gets
  // its instruction again: the grade on the next second, or the ERG watts now.
  useEffect(() => {
    lastSentGradeRef.current = null;
    if (isFreeRide && freeRideMode === 'erg') {
      void bluetoothManager.setTargetPower(freeRideTarget());
    }
  }, [isFreeRide, freeRideMode, roadWorld, devicesState.trainer.connected, bluetoothManager]);

  // --- WORKOUT CONTROLS ---
  const handleStartSession = () => {
    sessionStartTimeRef.current = new Date();
    sessionSecondsRef.current = 0;
    samplesRef.current = [];
    power30sHistoryRef.current = [];
    physicsEngineRef.current.reset(0);
    setSavedActivity(null);

    // A new session starts with a full reserve, or with no reserve at all when
    // there is no estimate of CP and W'.
    const cp = criticalPowerRef.current;
    const freshWbal: LiveWbal | null =
      cp.status === 'ok'
        ? { joules: cp.estimate.wPrimeJoules, lowestJoules: cp.estimate.wPrimeJoules }
        : null;
    liveWbalRef.current = freshWbal;
    setLiveWbal(freshWbal);

    setTelemetry((prev) => ({
      ...prev,
      distanceMeters: 0,
      elapsedSeconds: 0,
      calories: 0,
      workKj: 0,
    }));

    setSessionStatus('running');
    workoutEngineRef.current.start();
  };

  const handlePauseSession = () => {
    setSessionStatus('paused');
    workoutEngineRef.current.pause();
  };

  const handleResumeSession = () => {
    setSessionStatus('running');
    workoutEngineRef.current.resume();
  };

  const createCurrentSessionSummary = (samples: TelemetrySample[], startTime: Date, endTime: Date): SessionSummary => {
    const totalTimerTime = Math.max(sessionSecondsRef.current, samples.length);
    const totalElapsedTime = Math.max(
      totalTimerTime,
      Math.round((endTime.getTime() - startTime.getTime()) / 1000)
    );

    let sumPower = 0;
    let maxPower = 0;
    let sumCadence = 0;
    let maxCadence = 0;
    let cadenceCount = 0;
    let sumHr = 0;
    let maxHr = 0;
    let hrCount = 0;
    let maxSpeedKmh = 0;

    samples.forEach((s) => {
      sumPower += s.power;
      if (s.power > maxPower) maxPower = s.power;

      if (s.cadence > 0) {
        sumCadence += s.cadence;
        cadenceCount++;
        if (s.cadence > maxCadence) maxCadence = s.cadence;
      }

      if (s.heartRate > 0) {
        sumHr += s.heartRate;
        hrCount++;
        if (s.heartRate > maxHr) maxHr = s.heartRate;
      }

      const spdKmh = s.speedMps * 3.6;
      if (spdKmh > maxSpeedKmh) maxSpeedKmh = spdKmh;
    });

    const avgPower = samples.length > 0 ? Math.round(sumPower / samples.length) : Math.round(telemetry.power);
    const avgCadence = cadenceCount > 0 ? Math.round(sumCadence / cadenceCount) : Math.round(telemetry.cadence);
    const avgHeartRate = hrCount > 0 ? Math.round(sumHr / hrCount) : Math.round(telemetry.heartRate);
    const avgSpeedKmh =
      totalTimerTime > 0 ? Number(((telemetry.distanceMeters / totalTimerTime) * 3.6).toFixed(1)) : telemetry.speedKmh;

    let normalizedPower = avgPower;
    const history = power30sHistoryRef.current;
    if (history.length >= 30) {
      let windowSum = 0;
      let sumP4 = 0;
      let count = 0;
      for (let i = 0; i < history.length; i++) {
        windowSum += history[i];
        if (i >= 30) windowSum -= history[i - 30];
        if (i >= 29) {
          const avg = windowSum / 30;
          sumP4 += avg * avg * avg * avg;
          count++;
        }
      }
      if (count > 0) {
        normalizedPower = Math.round(Math.pow(sumP4 / count, 0.25));
      }
    }

    // The lowest reserve of the session, read from the refs so the value is the
    // live one even when the workout engine closes the session by itself.
    const cp = criticalPowerRef.current;
    const wbal = liveWbalRef.current;
    const sessionWbal: SessionWbal | null =
      cp.status === 'ok' && wbal !== null
        ? {
            cpWatts: cp.estimate.cpWatts,
            wPrimeJoules: cp.estimate.wPrimeJoules,
            lowestJoules: Math.round(wbal.lowestJoules),
          }
        : null;

    // Without a real FTP there is no intensity or TSS: the default 250 W would invent them.
    const intensityFactor =
      knownFtp !== null && knownFtp > 0 ? Number((normalizedPower / knownFtp).toFixed(2)) : 0;
    const trainingStressScore =
      knownFtp !== null && knownFtp > 0 && totalTimerTime > 0
        ? Math.round((totalTimerTime * normalizedPower * intensityFactor) / (knownFtp * 36))
        : 0;

    return {
      startTime,
      endTime,
      totalElapsedTimeSeconds: Math.max(1, totalElapsedTime),
      totalTimerTimeSeconds: Math.max(1, totalTimerTime),
      totalDistanceMeters: telemetry.distanceMeters,
      avgPowerWatts: avgPower,
      maxPowerWatts: Math.max(maxPower, telemetry.power),
      normalizedPowerWatts: normalizedPower,
      avgCadenceRpm: avgCadence,
      maxCadenceRpm: Math.max(maxCadence, telemetry.cadence),
      avgHeartRateBpm: avgHeartRate,
      maxHeartRateBpm: Math.max(maxHr, telemetry.heartRate),
      avgSpeedKmh,
      maxSpeedKmh: Number(Math.max(maxSpeedKmh, telemetry.speedKmh).toFixed(1)),
      totalWorkKj: telemetry.workKj,
      totalCaloriesKcal: telemetry.calories,
      trainingStressScore,
      intensityFactor,
      wbal: sessionWbal,
      virtualWorld: roadWorld,
      samples,
    };
  };

  const handleFinishSession = () => {
    setSessionStatus('idle');
    workoutEngineRef.current.stop();

    const samples = [...samplesRef.current];
    const startTime = sessionStartTimeRef.current || (samples.length > 0 ? new Date(samples[0].timestamp) : new Date());
    const endTime = new Date();

    const summary = createCurrentSessionSummary(samples, startTime, endTime);

    setSessionSummary(summary);
    try {
      localStorage.setItem(scopedStorageKey('velopulse_last_summary'), JSON.stringify(summary));
    } catch {
      // ignore
    }

    // Automatically save real trainer sessions inside Veloberg (Activities, Dashboard, Fitness & Detail charts).
    // Demo mode and Virtual Simulator rides are intentionally excluded.
    // A session too short or with almost no power (a pedal turned by hand) is not
    // saved on its own: the summary offers to save it anyway.
    let saved: CyclingActivity | null = null;
    let skipped: 'short' | 'no-power' | null = null;
    if (!credentials?.isDemo && !devicesState.isSimulated && summary.totalTimerTimeSeconds >= 5) {
      skipped = negligibleSessionReason(summary);
      if (!skipped) saved = saveLocalSession(summary, currentWorkout?.title, knownFtp ?? undefined);
    } else if (!credentials?.isDemo && !devicesState.isSimulated) {
      skipped = 'short';
    }
    setSavedActivity(saved);
    setSkippedReason(skipped);
    setDeletedSaved(false);

    // An FTP test on a real trainer: its result is kept in the profile.
    // With the Veloberg FTP chosen it becomes the FTP, lower too.
    let test: { kind: FtpTestKind; watts: number; effortWatts: number } | null = null;
    const testKind = currentWorkout ? FTP_TEST_WORKOUTS[currentWorkout.title] : undefined;
    if (testKind && !credentials?.isDemo && !devicesState.isSimulated) {
      test = ftpFromTestSession(samples, testKind);
      if (test) saveFtpPrefs({ ...ftpPrefs, test: { ...test, date: startTime.toISOString() } });
    }
    setTestResult(test);
    isSummaryModalOpenRef.current = true;
    setIsSummaryModalOpen(true);
  };
  finishSessionRef.current = handleFinishSession;

  const handleSelectWorkout = (workout: ParsedWorkout | null) => {
    setCurrentWorkout(workout);
    if (workout) {
      workoutEngineRef.current.loadWorkout(workout);
    } else {
      workoutEngineRef.current.clearWorkout();
    }
    if (onClearCalendarWorkout) {
      onClearCalendarWorkout();
    }
  };

  const handleAdjustManualWatts = (delta: number) => {
    const newTarget = Math.max(50, Math.min(800, freeRideTarget() + delta));
    manualTargetRef.current = newTarget;
    void bluetoothManager.setTargetPower(newTarget);
    setTelemetry((prev) => ({ ...prev, targetPower: newTarget }));
  };

  const handleAdjustErgBias = (deltaPercent: number) => {
    workoutEngineRef.current.adjustErgBias(deltaPercent);
  };

  const handleSkipInterval = (forward: boolean) => {
    workoutEngineRef.current.skipInterval(forward);
  };

  const currentPowerZone = useMemo(() => {
    return getPowerZoneInfo(telemetry.power, settings.ftp);
  }, [telemetry.power, settings.ftp]);

  // Everything the W'bal card shows. Null means there is nothing to show: with
  // no estimate the card gives way to a single line that says why.
  const wbalDisplay = useMemo(() => {
    if (criticalPower.status !== 'ok' || liveWbal === null) return null;
    const fullJoules = criticalPower.estimate.wPrimeJoules;
    return {
      kilojoules: liveWbal.joules / 1000,
      percent: (liveWbal.joules / fullJoules) * 100,
      fullKilojoules: fullJoules / 1000,
      lowestKilojoules: liveWbal.lowestJoules / 1000,
      lowestPercent: (liveWbal.lowestJoules / fullJoules) * 100,
      isLow: liveWbal.joules < fullJoules * WBAL_LOW_FRACTION,
      cpWatts: criticalPower.estimate.cpWatts,
    };
  }, [criticalPower, liveWbal]);

  const powerGaugePercent = useMemo(() => {
    const target = telemetry.targetPower || settings.ftp;
    return target > 0 ? Math.min(150, Math.max(0, (telemetry.power / target) * 100)) : 0;
  }, [telemetry.power, telemetry.targetPower, settings.ftp]);

  const formatTime = (totalSeconds: number) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    if (hrs > 0) {
      return `${hrs}:${pad(mins)}:${pad(secs)}`;
    }
    return `${pad(mins)}:${pad(secs)}`;
  };

  const displaySpeed = useImperial ? telemetry.speedMph : telemetry.speedKmh;
  const speedUnit = useImperial ? 'MPH' : 'KM/H';
  const displayDist = useImperial
    ? (telemetry.distanceMeters * 0.000621371).toFixed(2)
    : (telemetry.distanceMeters / 1000).toFixed(2);
  const distUnit = useImperial ? 'mi' : 'km';

  const ROAD_THEMES: { id: RoadTheme; label: string; icon: React.ReactNode }[] = [
    { id: 'day', label: t('Day'), icon: <Sun className="w-3.5 h-3.5" /> },
    { id: 'golden', label: t('Golden'), icon: <Sunset className="w-3.5 h-3.5" /> },
    { id: 'mist', label: t('Mist'), icon: <CloudFog className="w-3.5 h-3.5" /> },
    { id: 'night', label: t('Night'), icon: <Moon className="w-3.5 h-3.5" /> },
  ];

  const ROAD_WORLDS: { id: RoadWorld; label: string }[] = [
    { id: 'valley', label: t('Valley') },
    { id: 'alps', label: t('Alpine Pass') },
    { id: 'coast', label: t('Coast') },
    { id: 'city', label: t('New York') },
    { id: 'paris', label: t('Paris') },
    { id: 'cross', label: t('Cyclocross') },
  ];

  // Crisp high-contrast shadow so floating HUD numbers stay razor-sharp on any sky/road
  const hudTextShadow: React.CSSProperties = {
    textShadow: '0 2px 10px rgba(0, 0, 0, 0.95), 0 0 4px rgba(0, 0, 0, 0.95)',
  };

  return (
    <div
      className={`flex-1 min-h-0 w-full flex flex-col justify-start animate-fadeIn select-none lg:overflow-hidden h-full ${
        viewMode === 'road' && !isNative ? 'gap-0' : 'gap-2.5 sm:gap-3'
      }`}
    >
      {/* Simulation banner if active (in Classic view; in Road view it floats inside the canvas) */}
      {devicesState.isSimulated && viewMode === 'classic' && (
        <div className="py-1.5 px-3 rounded-xl bg-purple-950/70 border border-purple-800/80 text-purple-200 text-xs flex items-center justify-between shadow-sm shrink-0">
          <div className="flex items-center gap-2 truncate">
            <span className="w-2.5 h-2.5 rounded-full bg-purple-400 animate-ping shrink-0" />
            <span className="font-bold shrink-0">{t('Virtual Simulator:')}</span>
            <span className="text-purple-300/80 truncate">{t('Generating realistic trainer power, cadence, and HR')}</span>
          </div>
          <button
            onClick={() => bluetoothManager.stopSimulation()}
            className="px-2.5 py-0.5 rounded-lg bg-purple-800 text-white font-bold text-xs shrink-0"
          >
            {t('Exit')}
          </button>
        </div>
      )}

      {viewMode === 'road' ? (
        /* ==================== 3D ROAD VIEW (FULL SCREEN + HIGH-CONTRAST FRAMELESS HUD) ==================== */
        <div
          ref={roadContainerRef}
          className={`theme-dark relative flex-1 min-h-[520px] w-full overflow-hidden bg-v-panel ${
            isNative ? 'rounded-2xl border border-v-line' : ''
          }`}
        >
          {/* 3D Procedural Low-Poly Road Canvas */}
          <div className="absolute inset-0">
            <Suspense fallback={null}>
              <RoadScene3D
                speedKmh={sessionStatus === 'running' ? telemetry.speedKmh : 0}
                theme={roadTheme}
                quality={roadQuality}
                world={roadWorld}
                routeProgress={(telemetry.distanceMeters % terrain.loopMeters) / terrain.loopMeters}
              />
            </Suspense>
          </div>

          {/* Soft edge scrims (NOT colored boxes/tiles) so floating white numbers pop cleanly */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/55 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t from-black/70 via-black/30 to-transparent" />
          {!hudHidden && (
            <>
              <div className="pointer-events-none absolute inset-y-0 left-0 w-44 sm:w-56 bg-gradient-to-r from-black/60 via-black/25 to-transparent" />
              <div className="pointer-events-none absolute inset-y-0 right-0 w-44 sm:w-56 bg-gradient-to-l from-black/60 via-black/25 to-transparent" />
            </>
          )}

          {/* TOP OVERLAY BAR: Interval Status (left) + World/Theme/Fullscreen/Classic Controls (right) */}
          <div className="absolute top-3 inset-x-3 z-10 flex flex-wrap items-start justify-between gap-2 pointer-events-none">
            {/* Left: Current Interval or Free Ride + Simulator pill */}
            <div className="pointer-events-auto flex items-center gap-2 min-w-0 max-w-[55%]">
              {!hudHidden && currentWorkout && engineState.currentInterval ? (
                <div className="flex items-center gap-3 pl-2.5 border-l-4 min-w-0" style={{ borderColor: currentPowerZone.color }}>
                  <div className="min-w-0" style={hudTextShadow}>
                    <div className="text-xs sm:text-sm font-black text-white truncate leading-tight">
                      {t(engineState.currentInterval.type)}{' '}
                      <span className="text-slate-200/80 font-semibold">
                        ({engineState.currentIntervalIndex + 1}/{currentWorkout.intervals.length})
                      </span>
                    </div>
                    <div className="text-xs sm:text-sm text-slate-100 font-mono leading-tight mt-0.5">
                      {t('Target')} <strong className="text-amber-300 text-base sm:text-lg font-black">{engineState.instantaneousTargetPower}W</strong>
                      {engineState.instantaneousTargetCadence && (
                        <span className="text-slate-200"> • {engineState.instantaneousTargetCadence}{t('rpm')}</span>
                      )}
                    </div>
                  </div>
                  <div
                    className="pl-3 border-l border-white/25 text-2xl sm:text-3xl font-black font-mono text-v-mint leading-none shrink-0"
                    style={hudTextShadow}
                  >
                    {formatTime(engineState.intervalRemainingSeconds)}
                  </div>
                </div>
              ) : !hudHidden ? (
                <div className="flex items-center gap-2 text-sm font-black text-white" style={hudTextShadow}>
                  <Mountain className="w-4 h-4 text-v-mint" />
                  <span>{t('Free Ride')}</span>
                  {roadSimActive && (
                    <span
                      className="pl-2 border-l border-white/25 text-2xl sm:text-3xl font-black font-mono leading-none"
                      style={{ color: gradeColor(roadGrade) }}
                      title={t('Grade of the road')}
                    >
                      {formatGrade(roadGrade)}
                    </span>
                  )}
                </div>
              ) : null}

              {!hudHidden && devicesState.isSimulated && (
                <button
                  onClick={() => bluetoothManager.stopSimulation()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-600/85 hover:bg-purple-500 text-on-accent text-[11px] font-bold shadow-md transition-all"
                  title={t('Stop the virtual simulator')}
                >
                  <span className="w-2 h-2 rounded-full bg-purple-200 animate-ping" />
                  <span>{t('Sim ON • Exit')}</span>
                </button>
              )}

              {canSimulate && !hudHidden && !devicesState.trainer.connected && !devicesState.isSimulated && sessionStatus === 'idle' && (
                <button
                  onClick={() => bluetoothManager.startSimulation()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-600/90 hover:bg-purple-500 text-on-accent text-[11px] font-bold shadow-md transition-all"
                  title={t('Start the virtual simulator to try it without a trainer')}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{t('Simulate')}</span>
                </button>
              )}
            </div>

            {/* Right: World selector, Theme, Eco/60fps, Fullscreen, Hide HUD, Classic */}
            <div className="pointer-events-auto flex items-center gap-1 rounded-xl bg-black/55 backdrop-blur-md border border-white/15 p-1 shadow-lg">
              {!hudHidden && (
                <>
                  {/* World selector: a compact menu */}
                  <div className="flex items-center pr-1 border-r border-white/15">
                    <select
                      value={roadWorld}
                      onChange={(e) => setRoadWorld(e.target.value as RoadWorld)}
                      aria-label={t('World')}
                      className="px-2 py-1 rounded-lg text-[11px] font-bold bg-v-mint text-v-on-mint cursor-pointer focus:outline-none"
                    >
                      {ROAD_WORLDS.map((w) => (
                        <option key={w.id} value={w.id} className="bg-slate-900 text-white">
                          {w.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Theme selector */}
                  <div className="hidden md:flex items-center gap-0.5 pr-1 border-r border-white/15">
                    {ROAD_THEMES.map((t) => (
                      <button
                        key={t.id}
                        onClick={() => setRoadTheme(t.id)}
                        title={`${t.label} theme`}
                        className={`p-1.5 rounded-lg transition-all ${
                          roadTheme === t.id
                            ? 'bg-white/20 text-v-mint'
                            : 'text-slate-300 hover:text-white hover:bg-white/10'
                        }`}
                      >
                        {t.icon}
                      </button>
                    ))}
                  </div>

                  {/* Quality toggle */}
                  <button
                    onClick={() => setRoadQuality((q) => (q === 'eco' ? 'normal' : 'eco'))}
                    title={
                      roadQuality === 'eco'
                        ? t('Eco mode on (light, ~30fps, DPR 1x). Click for 60fps')
                        : t('Normal mode (60fps). Click for light Eco mode')
                    }
                    className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold transition-all ${
                      roadQuality === 'eco'
                        ? 'bg-emerald-500/25 text-emerald-300'
                        : 'bg-sky-500/25 text-sky-300'
                    }`}
                  >
                    <Leaf className="w-3 h-3" />
                    <span className="hidden sm:inline">{roadQuality === 'eco' ? t('Eco') : '60fps'}</span>
                  </button>

                  {/* Native Browser Fullscreen */}
                  {!isNative && (
                    <button
                      onClick={handleToggleFullscreen}
                      title={isFullscreen ? t('Exit full screen') : t('Full screen')}
                      className="p-1.5 rounded-lg text-slate-200 hover:text-white hover:bg-white/10 transition-all"
                    >
                      {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                    </button>
                  )}
                </>
              )}

              {/* Hide/Show HUD */}
              <button
                onClick={() => setHudHidden((h) => !h)}
                title={hudHidden ? t('Show HUD (H key)') : t('Hide HUD (H key)')}
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-slate-200 hover:text-white hover:bg-white/10 transition-all"
              >
                {hudHidden ? <Eye className="w-3.5 h-3.5 text-v-mint" /> : <EyeOff className="w-3.5 h-3.5" />}
                {hudHidden && <span className="text-v-mint">{t('HUD')}</span>}
              </button>

              {/* Back to Classic View */}
              {!hudHidden && (
                <button
                  onClick={() => setViewMode('classic')}
                  title={t('Back to the Classic view (no 3D)')}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-slate-200 hover:text-white hover:bg-white/10 border-l border-white/15 pl-2 transition-all"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t('Classic')}</span>
                </button>
              )}
            </div>
          </div>

          {/* LEFT SIDE FRAMELESS HIGH-CONTRAST HUD: Power, Cadence, Heart Rate */}
          {!hudHidden && (
            <div className="absolute left-4 top-20 z-10 flex flex-col gap-4 w-36 sm:w-44 pointer-events-none" style={hudTextShadow}>
              {/* POWER */}
              <div className="pl-3 border-l-[3px]" style={{ borderColor: currentPowerZone.color }}>
                <div className="flex items-center justify-between gap-2 text-[11px] font-extrabold uppercase tracking-wider text-white/85">
                  <span className="flex items-center gap-1 shrink-0">
                    <Zap className="w-3.5 h-3.5" style={{ color: currentPowerZone.color }} />
                    {t('Power')}
                  </span>
                  <span className="font-mono truncate text-[10px]" style={{ color: currentPowerZone.color }}>
                    {t(currentPowerZone.name)}
                  </span>
                </div>
                <div className="flex items-baseline gap-1 mt-0.5">
                  <span className="text-4xl sm:text-5xl font-black font-mono text-white leading-none tracking-tight">
                    {telemetry.power}
                  </span>
                  <span className="text-xs font-extrabold text-white/80">W</span>
                </div>
                <div className="mt-1.5 h-1.5 w-full rounded-full bg-black/50 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(100, powerGaugePercent)}%`,
                      backgroundColor: currentPowerZone.color,
                    }}
                  />
                </div>
                {/* Prominent Target Watts readout */}
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">
                    {t('Target')}
                  </span>
                  <span className="text-2xl sm:text-3xl font-black font-mono text-amber-300 leading-none">
                    {telemetry.targetPower}
                    <span className="text-xs font-extrabold ml-0.5">W</span>
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] font-mono font-bold text-white/85">
                  <span>3s {telemetry.power3s}W</span>
                  <span>{Math.round((telemetry.targetPower / settings.ftp) * 100)}{t('% FTP')}</span>
                </div>
              </div>

              {/* CADENCE */}
              <div className="pl-3 border-l-[3px] border-v-mint">
                <div className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-white/85">
                  <span className="flex items-center gap-1">
                    <Activity className="w-3.5 h-3.5 text-v-mint" />
                    {t('Cadence')}
                  </span>
                  {telemetry.targetCadence && (
                    <span className="font-mono text-v-mint">{telemetry.targetCadence}</span>
                  )}
                </div>
                <div className="flex items-baseline gap-1 mt-0.5">
                  <span className="text-3xl sm:text-4xl font-black font-mono text-white leading-none tracking-tight">
                    {telemetry.cadence}
                  </span>
                  <span className="text-xs font-extrabold text-white/80">{t('RPM')}</span>
                </div>
              </div>

              {/* HEART RATE */}
              <div className="pl-3 border-l-[3px] border-rose-500">
                <div className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-white/85">
                  <span className="flex items-center gap-1">
                    <Heart className="w-3.5 h-3.5 text-rose-400" />
                    {t('HR')}
                  </span>
                  <span className="font-mono text-rose-300">
                    {telemetry.heartRate > 0 ? `Z${telemetry.hrZone}` : '--'}
                  </span>
                </div>
                <div className="flex items-baseline gap-1 mt-0.5">
                  <span className="text-3xl sm:text-4xl font-black font-mono text-white leading-none tracking-tight">
                    {telemetry.heartRate || '--'}
                  </span>
                  <span className="text-xs font-extrabold text-white/80">{t('BPM')}</span>
                </div>
              </div>
            </div>
          )}

          {/* RIGHT SIDE FRAMELESS HIGH-CONTRAST HUD: Speed, Time, Distance, Work/W'bal */}
          {!hudHidden && (
            <div className="absolute right-4 top-20 z-10 flex flex-col gap-4 w-36 sm:w-44 text-right pointer-events-none" style={hudTextShadow}>
              {/* SPEED */}
              <div className="pr-3 border-r-[3px] border-emerald-400">
                <div className="flex items-center justify-end gap-1 text-[11px] font-extrabold uppercase tracking-wider text-white/85">
                  <span>{t('Speed')}</span>
                  <Gauge className="w-3.5 h-3.5 text-emerald-400" />
                </div>
                <div className="flex items-baseline justify-end gap-1 mt-0.5">
                  <span className="text-4xl sm:text-5xl font-black font-mono text-white leading-none tracking-tight">
                    {displaySpeed.toFixed(1)}
                  </span>
                  <span className="text-xs font-extrabold text-emerald-300">{speedUnit}</span>
                </div>
                <div className="mt-1 text-xs font-mono font-bold text-white/90">
                  {displayDist} {distUnit}
                </div>
              </div>

              {/* TIME */}
              <div className="pr-3 border-r-[3px] border-cyan-400">
                <div className="flex items-center justify-end gap-1 text-[11px] font-extrabold uppercase tracking-wider text-white/85">
                  <span>{t('Time')}</span>
                  <Clock className="w-3.5 h-3.5 text-cyan-300" />
                </div>
                <div className="text-3xl sm:text-4xl font-black font-mono text-white leading-none tracking-tight mt-0.5">
                  {formatTime(telemetry.elapsedSeconds)}
                </div>
                {currentWorkout && (
                  <div className="mt-1 text-xs font-mono font-bold text-white/85">
                    {t('Rem')} {formatTime(engineState.workoutRemainingSeconds)}
                  </div>
                )}
              </div>

              {/* WORK / CALORIES / W'BAL */}
              <div className="pr-3 border-r-[3px] border-amber-400 space-y-1">
                <div className="text-xs font-mono font-extrabold text-white">
                  {Math.round(telemetry.workKj)} <span className="text-amber-300">{t('kJ')}</span> • {telemetry.calories}{' '}
                  <span className="text-orange-300">{t('kcal')}</span>
                </div>
                {wbalDisplay && (
                  <div className="text-xs font-mono font-extrabold text-white">
                    {t('W′bal')}{' '}
                    <span className={wbalDisplay.isLow ? 'text-amber-300' : 'text-sky-300'}>
                      {Math.round(wbalDisplay.percent)}%
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* MINIMAL CORNER READOUT WHEN HUD IS HIDDEN */}
          {hudHidden && (
            <div
              className="absolute bottom-4 left-4 z-10 flex items-center gap-4 text-base font-black font-mono text-white pointer-events-none"
              style={hudTextShadow}
            >
              <span style={{ color: currentPowerZone.color }}>{telemetry.power}W</span>
              <span>{telemetry.cadence} {t('rpm')}</span>
              <span className="text-emerald-300">
                {displaySpeed.toFixed(1)} {speedUnit}
              </span>
              <span className="text-white/85">{formatTime(telemetry.elapsedSeconds)}</span>
            </div>
          )}

          {/* BOTTOM OVERLAY: Frameless Workout Chart (bottom-left) + Frameless Controls Dock (bottom-right) */}
          {!hudHidden && (
            <div className="absolute bottom-3 inset-x-4 z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-3 pointer-events-none">
              {/* Bottom-Left: Frameless High-Visibility Workout Profile HUD */}
              <div className="w-full sm:w-[380px] md:w-[440px] max-w-full pointer-events-auto">
                <WorkoutProfileChart
                  workout={currentWorkout}
                  currentSecond={engineState.workoutElapsedSeconds}
                  currentIntervalIndex={engineState.currentIntervalIndex}
                  ftp={settings.ftp}
                  onSelectInterval={NOOP_SELECT_INTERVAL}
                  onOpenWorkoutModal={() => setIsWorkoutModalOpen(true)}
                  variant="hud"
                  heightClassName="h-28 sm:h-32"
                />
              </div>

              {/* Bottom-Right: Frameless Minimal Controls Dock matching Side HUD */}
              <div
                className="flex flex-col items-end gap-2.5 pr-3.5 border-r-[3px] border-v-mint pointer-events-auto shrink-0"
                style={hudTextShadow}
              >
                {/* Row 1: Primary Session Controls + Interval Skip / ERG Bias */}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {sessionStatus === 'idle' && (
                    <button
                      onClick={handleStartSession}
                      className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-v-mint hover:bg-v-mint-hi text-v-on-mint font-black text-sm shadow-lg active:scale-95 transition-all"
                      style={{ textShadow: 'none' }}
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>{t('START')}</span>
                    </button>
                  )}

                  {sessionStatus === 'running' && (
                    <>
                      <button
                        onClick={handlePauseSession}
                        className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-ink font-black text-sm shadow-lg active:scale-95 transition-all"
                        style={{ textShadow: 'none' }}
                      >
                        <Pause className="w-4 h-4 fill-current" />
                        <span>{t('PAUSE')}</span>
                      </button>
                      <button
                        onClick={handleFinishSession}
                        className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-black/60 hover:bg-rose-600/90 border border-rose-400/50 text-rose-200 hover:text-white font-bold text-sm backdrop-blur-sm active:scale-95 transition-all"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>{t('STOP')}</span>
                      </button>
                    </>
                  )}

                  {sessionStatus === 'paused' && (
                    <>
                      <button
                        onClick={handleResumeSession}
                        className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-v-mint hover:bg-v-mint-hi text-v-on-mint font-black text-sm shadow-lg active:scale-95 transition-all"
                        style={{ textShadow: 'none' }}
                      >
                        <Play className="w-4 h-4 fill-current" />
                        <span>{t('RESUME')}</span>
                      </button>
                      <button
                        onClick={handleFinishSession}
                        className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-black/60 hover:bg-rose-600/90 border border-rose-400/50 text-rose-200 hover:text-white font-bold text-sm backdrop-blur-sm active:scale-95 transition-all"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>{t('FINISH')}</span>
                      </button>
                    </>
                  )}

                  {currentWorkout ? (
                    <>
                      {/* Skip Interval */}
                      <div className="flex items-center gap-1 rounded-xl bg-black/55 backdrop-blur-sm border border-white/15 px-2 py-1.5">
                        <button
                          onClick={() => handleSkipInterval(false)}
                          title={t('Previous interval')}
                          className="p-1.5 text-white/90 hover:text-v-mint transition-colors"
                        >
                          <SkipBack className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleSkipInterval(true)}
                          title={t('Next interval')}
                          className="p-1.5 text-white/90 hover:text-v-mint transition-colors"
                        >
                          <SkipForward className="w-4 h-4" />
                        </button>
                      </div>

                      {/* ERG Bias */}
                      <div className="flex items-center gap-2 rounded-xl bg-black/55 backdrop-blur-sm border border-white/15 px-3 py-2 font-mono text-sm">
                        <button
                          onClick={() => handleAdjustErgBias(-5)}
                          className="px-1.5 font-extrabold text-white/85 hover:text-v-mint"
                        >
                          -5%
                        </button>
                        <span className="font-black text-v-mint">{engineState.ergBiasPercent}%</span>
                        <button
                          onClick={() => handleAdjustErgBias(5)}
                          className="px-1.5 font-extrabold text-white/85 hover:text-v-mint"
                        >
                          +5%
                        </button>
                      </div>
                    </>
                  ) : (
                    /* Free Ride: road grade or manual watts */
                    <FreeRideControl
                      variant="hud"
                      mode={freeRideMode}
                      gradePercent={roadGrade}
                      targetPower={telemetry.targetPower}
                      onModeChange={setFreeRideMode}
                      onAdjustWatts={handleAdjustManualWatts}
                    />
                  )}
                </div>

                {/* Row 2: Quick Tools (Workout, Sensors) */}
                <div className="flex items-center gap-2.5 text-sm font-extrabold text-white/95">
                  <button
                    onClick={() => setIsWorkoutModalOpen(true)}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-black/55 hover:bg-black/75 border border-white/15 backdrop-blur-sm hover:text-v-mint transition-colors"
                    title={t('Select workout (.zwo)')}
                  >
                    <Dumbbell className="w-4 h-4 text-v-mint" />
                    <span>{t('Workout')}</span>
                  </button>
                  <button
                    onClick={() => setIsBluetoothModalOpen(true)}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-black/55 hover:bg-black/75 border border-white/15 backdrop-blur-sm hover:text-v-mint transition-colors"
                    title={t('Bluetooth sensors')}
                  >
                    <Bluetooth className="w-4 h-4 text-v-mint" />
                    <span>{t('Sensors')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* ==================== CLASSIC COCKPIT VIEW ==================== */
        <>
          {/* Current Interval Strip + Switch to 3D Road button */}
          {(roadAvailable || (currentWorkout && engineState.currentInterval)) && (
          <div className="flex items-center justify-between gap-2 shrink-0">
            {currentWorkout && engineState.currentInterval ? (
              <div className="flex-1 rounded-xl sm:rounded-2xl bg-v-card/95 border border-v-line px-3.5 py-2 flex items-center justify-between gap-3 text-xs sm:text-sm min-w-0">
                <div className="flex items-center gap-2.5 truncate">
                  <div
                    className="w-3 h-7 rounded-full shrink-0"
                    style={{ backgroundColor: currentPowerZone.color }}
                  />
                  <div className="truncate">
                    <span className="font-black text-slate-100">
                      {t(engineState.currentInterval.type)} ({engineState.currentIntervalIndex + 1}/{currentWorkout.intervals.length})
                    </span>
                    <span className="text-slate-400 ml-2 text-xs">
                      {t('Target:')} <strong className="text-white font-mono text-sm sm:text-base">{engineState.instantaneousTargetPower}W</strong>
                      {engineState.instantaneousTargetCadence && (
                        <span className="text-slate-400 font-mono text-xs sm:text-sm"> • {engineState.instantaneousTargetCadence}{t('rpm')}</span>
                      )}
                    </span>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span className="text-xs text-slate-400 font-bold uppercase mr-1.5 hidden sm:inline">{t('Interval:')}</span>
                  <span className="text-xl sm:text-3xl font-black font-mono text-v-mint leading-none">
                    {formatTime(engineState.intervalRemainingSeconds)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex-1" />
            )}

            {roadAvailable && (
            <button
              onClick={() => setViewMode('road')}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-v-card hover:bg-v-raised-2 border border-v-mint/40 text-v-mint text-xs font-bold shrink-0 transition-all"
              title={t('Switch to the light 3D road view')}
            >
              <Mountain className="w-4 h-4" />
              <span>{t('3D Road')}</span>
            </button>
            )}
          </div>
          )}

      {/* 
        2. PRIMARY METRICS: POWER, CADENCE, HEART RATE, SPEED
        Landscape rectangular cards where base > height, retaining strict aspect ratio
      */}
      <div className={`grid gap-2 sm:gap-2.5 w-full shrink-0 ${
        phoneLayout ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4'
      }`}>
        {/* Card 1: POWER */}
        <MetricCard
          variant="hud"
          isSmall={phoneLayout}
          label={t('Power')}
          value={telemetry.power}
          unit="W"
          icon={<Zap className="w-4 h-4" />}
          accentColor={currentPowerZone.color}
          subValue={
            <span className="font-mono text-xs sm:text-sm text-slate-400">
              3s: <strong className="text-white">{telemetry.power3s}W</strong> • <strong style={{ color: currentPowerZone.color }}>{currentPowerZone.name}</strong>
            </span>
          }
          gaugePercent={powerGaugePercent}
          gaugeColor={currentPowerZone.color}
          footer={
            <div className="flex items-center justify-between text-xs sm:text-sm">
              <span className="text-slate-400">{t('Target')}</span>
              <span className="font-mono font-bold text-white">
                {telemetry.targetPower} W{' '}
                <span className="text-slate-500 font-normal">
                  ({Math.round((telemetry.targetPower / settings.ftp) * 100)}%)
                </span>
              </span>
            </div>
          }
          highlight={sessionStatus === 'running'}
        />

        {/* Card 2: CADENCE */}
        <MetricCard
          variant="hud"
          isSmall={phoneLayout}
          label={t('Cadence')}
          value={telemetry.cadence}
          unit="RPM"
          icon={<Activity className="w-4 h-4" />}
          accentColor="#00E5A3"
          subValue={
            telemetry.targetCadence ? (
              <span className="text-xs sm:text-sm text-slate-400 font-mono">
                {t('Target:')} <strong className="text-v-mint">{telemetry.targetCadence}</strong>
              </span>
            ) : (
              <span className="text-xs sm:text-sm text-slate-400">
                {telemetry.cadence >= 90 ? t('High') : telemetry.cadence >= 80 ? t('Optimal') : telemetry.cadence > 0 ? t('Low') : t('Coasting')}
              </span>
            )
          }
          gaugePercent={Math.min(100, (telemetry.cadence / 120) * 100)}
          gaugeColor="#00E5A3"
          footer={
            <div className="flex items-center justify-between text-xs sm:text-sm">
              <span className="text-slate-400">{t('Status')}</span>
              <span className="font-mono font-bold text-slate-300">
                {telemetry.cadence > 0 ? `${telemetry.cadence} rpm` : t('Coasting')}
              </span>
            </div>
          }
        />

        {/* Card 3: HEART RATE */}
        <MetricCard
          variant="hud"
          isSmall={phoneLayout}
          label={t('Heart Rate')}
          value={telemetry.heartRate || '--'}
          unit="BPM"
          icon={<Heart className="w-4 h-4 text-rose-500 animate-pulse" />}
          accentColor="#f87171"
          subValue={
            telemetry.heartRate > 0 ? (
              <span className="text-xs sm:text-sm text-slate-400">
                Z<strong className="text-rose-400">{telemetry.hrZone}</strong> ({Math.round((telemetry.heartRate / settings.maxHeartRate) * 100)}%)
              </span>
            ) : (
              <span className="text-xs sm:text-sm text-slate-500">{t('No sensor')}</span>
            )
          }
          gaugePercent={
            telemetry.heartRate > 0
              ? Math.min(100, Math.max(0, (telemetry.heartRate / settings.maxHeartRate) * 100))
              : 0
          }
          gaugeColor="#f87171"
          footer={
            <div className="flex items-center justify-between text-xs sm:text-sm">
              <span className="text-slate-400">{t('Zone')}</span>
              <span className="font-mono font-bold text-slate-300 truncate">
                {telemetry.heartRate > 0
                  ? getHeartRateZoneInfo(telemetry.heartRate, settings.maxHeartRate, settings.hrZones).name
                  : t('Awaiting HR')}
              </span>
            </div>
          }
        />

        {/* Card 4: SPEED / VELOCITY */}
        <MetricCard
          variant="hud"
          isSmall={phoneLayout}
          label={t('Speed')}
          value={displaySpeed.toFixed(1)}
          unit={speedUnit}
          icon={<Gauge className="w-4 h-4" />}
          accentColor="#4ade80"
          subValue={
            <span className="font-mono text-xs sm:text-sm text-slate-400 truncate">
              {telemetry.speedMps.toFixed(1)} m/s • {roadSimActive ? formatGrade(roadGrade) : `${settings.gradientPercent}%`}
            </span>
          }
          gaugePercent={Math.min(100, (telemetry.speedKmh / 60) * 100)}
          gaugeColor="#4ade80"
          footer={
            <div className="flex items-center justify-between text-xs sm:text-sm">
              <span className="text-slate-400">{t('Distance')}</span>
              <span className="font-mono font-bold text-emerald-400">
                {displayDist} {distUnit}
              </span>
            </div>
          }
        />
      </div>


      {/*
        3. SECONDARY STATS ROW (6 columns across the screen)
        Elapsed, Distance, Work (kJ), Calories, Remaining, W'bal
      */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 sm:gap-2 w-full shrink-0">
        <div className="p-1.5 sm:p-2 rounded-xl bg-v-card border border-v-line text-center">
          <div className="text-[10px] sm:text-xs font-bold uppercase text-slate-400 flex items-center justify-center gap-1">
            <Clock className="w-3 h-3 text-v-mint hidden sm:inline" /> {t('Elapsed')}
          </div>
          <div className="text-sm sm:text-base lg:text-lg font-black font-mono text-white mt-0.5">
            {formatTime(telemetry.elapsedSeconds)}
          </div>
        </div>

        <div className="p-1.5 sm:p-2 rounded-xl bg-v-card border border-v-line text-center">
          <div className="text-[10px] sm:text-xs font-bold uppercase text-slate-400 flex items-center justify-center gap-1">
            <Compass className="w-3 h-3 text-cyan-400 hidden sm:inline" /> {t('Distance')}
          </div>
          <div className="text-sm sm:text-base lg:text-lg font-black font-mono text-cyan-400 mt-0.5 truncate">
            {displayDist} <span className="text-[10px] sm:text-xs font-normal">{distUnit}</span>
          </div>
        </div>

        <div className="p-1.5 sm:p-2 rounded-xl bg-v-card border border-v-line text-center">
          <div className="text-[10px] sm:text-xs font-bold uppercase text-slate-400 flex items-center justify-center gap-1">
            <Zap className="w-3 h-3 text-amber-400 hidden sm:inline" /> {t('Work')}
          </div>
          <div className="text-sm sm:text-base lg:text-lg font-black font-mono text-amber-400 mt-0.5 truncate">
            {Math.round(telemetry.workKj)} <span className="text-[10px] sm:text-xs font-normal">{t('kJ')}</span>
          </div>
        </div>

        <div className="p-1.5 sm:p-2 rounded-xl bg-v-card border border-v-line text-center">
          <div className="text-[10px] sm:text-xs font-bold uppercase text-slate-400 flex items-center justify-center gap-1">
            <Flame className="w-3 h-3 text-orange-400 hidden sm:inline" /> {t('Calories')}
          </div>
          <div className="text-sm sm:text-base lg:text-lg font-black font-mono text-orange-400 mt-0.5 truncate">
            {telemetry.calories} <span className="text-[10px] sm:text-xs font-normal">{t('kcal')}</span>
          </div>
        </div>

        <div className="p-1.5 sm:p-2 rounded-xl bg-v-card border border-v-line text-center">
          <div className="text-[10px] sm:text-xs font-bold uppercase text-slate-400">
            {t('Rem.')}
          </div>
          <div className="text-sm sm:text-base lg:text-lg font-black font-mono text-slate-300 mt-0.5">
            {currentWorkout ? formatTime(engineState.workoutRemainingSeconds) : '--:--'}
          </div>
        </div>

        {/* W'bal reserve replacing FTP card */}
        <div className="p-1.5 sm:p-2 rounded-xl bg-v-card border border-v-line text-center">
          <div className="text-[10px] sm:text-xs font-bold uppercase text-slate-400 flex items-center justify-center gap-1">
            <BatteryMedium className={`w-3 h-3 ${wbalDisplay?.isLow ? 'text-amber-400' : 'text-sky-400'} hidden sm:inline`} /> {t('W′bal')}
          </div>
          <div className={`text-sm sm:text-base lg:text-lg font-black font-mono mt-0.5 truncate ${wbalDisplay?.isLow ? 'text-amber-400' : 'text-sky-400'}`}>
            {wbalDisplay ? `${wbalDisplay.kilojoules.toFixed(1)} kJ` : '--'}
            {wbalDisplay && (
              <span className="text-[10px] sm:text-xs font-normal text-slate-400 ml-1">
                ({Math.round(wbalDisplay.percent)}%)
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 
        4. TRAINING GRAPH (WORKOUT PROFILE CHART)
      */}
      <div className="w-full shrink-0 flex flex-col justify-center">
        <WorkoutProfileChart
          workout={currentWorkout}
          currentSecond={engineState.workoutElapsedSeconds}
          currentIntervalIndex={engineState.currentIntervalIndex}
          ftp={settings.ftp}
          onSelectInterval={NOOP_SELECT_INTERVAL}
          onOpenWorkoutModal={() => setIsWorkoutModalOpen(true)}
          isCompact={phoneLayout}
        />
      </div>

      {/* 
        5. WORKOUT TACTILE CONTROLS
      */}
      <WorkoutControls
        status={sessionStatus}
        ergBiasPercent={engineState.ergBiasPercent}
        hasWorkout={!!currentWorkout}
        targetPower={telemetry.targetPower}
        onStart={handleStartSession}
        onPause={handlePauseSession}
        onResume={handleResumeSession}
        onStop={handleFinishSession}
        onSkipInterval={handleSkipInterval}
        onAdjustErgBias={handleAdjustErgBias}
        onAdjustManualWatts={handleAdjustManualWatts}
        freeRideMode={freeRideMode}
        roadGrade={roadGrade}
        onFreeRideModeChange={setFreeRideMode}
        workoutTitle={currentWorkout?.title}
        onOpenWorkout={() => setIsWorkoutModalOpen(true)}
        onOpenBluetooth={() => setIsBluetoothModalOpen(true)}
        isCompact={phoneLayout}
      />
        </>
      )}

      {/* WORKOUT SELECTION MODAL */}
      <WorkoutModal
        isOpen={isWorkoutModalOpen}
        onClose={() => setIsWorkoutModalOpen(false)}
        currentWorkout={currentWorkout}
        ftp={settings.ftp}
        onSelectWorkout={handleSelectWorkout}
      />

      {/* SESSION SUMMARY MODAL */}
      <SessionSummaryModal
        isOpen={isSummaryModalOpen}
        onClose={() => setIsSummaryModalOpen(false)}
        summary={sessionSummary}
        workoutTitle={currentWorkout?.title}
        saveState={savedActivity ? 'saved' : deletedSaved ? 'deleted' : skippedReason ? 'skipped' : 'none'}
        skippedReason={skippedReason}
        ftpTest={
          testResult
            ? {
                ...testResult,
                applied: ftpPrefs.source === 'veloberg',
                onUseIt: () => saveFtpPrefs({ ...ftpPrefs, source: 'veloberg' }),
              }
            : null
        }
        onSaveAnyway={() => {
          if (!sessionSummary) return;
          const saved = saveLocalSession(sessionSummary, currentWorkout?.title, knownFtp ?? undefined);
          setSavedActivity(saved);
          setSkippedReason(null);
          setDeletedSaved(false);
        }}
        onDeleteSaved={async () => {
          if (!savedActivity) return;
          await deleteLocalSession(savedActivity);
          setSavedActivity(null);
          setDeletedSaved(true);
        }}
        onViewActivity={
          savedActivity && onSelectActivity
            ? () => {
                setIsSummaryModalOpen(false);
                onSelectActivity(savedActivity);
              }
            : undefined
        }
      />
    </div>
  );
};
