import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAuth, useTrainingData } from '../context/AppContext';
import { getPowerCurveFor } from '../services/intervals/api';
import { SIMULATED_DEMO_POWER_CURVE } from '../services/intervals/mockData';
import type { PowerCurveSeries } from '../types/intervals';

export interface PowerCurveState {
  series: PowerCurveSeries | null;
  loading: boolean;
  failed: boolean;
}

/** The demo has two simulated curves: recent periods and this year get the recent one, the rest the season one. */
function demoCurve(curveId: string): PowerCurveSeries | null {
  const demo = SIMULATED_DEMO_POWER_CURVE;
  if (curveId === 'all') return demo.season;
  const year = new Date().getFullYear();
  if (/^\d+d$/.test(curveId) || curveId.startsWith(`r.${year}-`)) return demo.recent;
  return demo.season;
}

const powerCurveCache = new Map<string, Promise<PowerCurveSeries | null>>();

// Bumped on every clear, so curves already on screen load again after a sync.
let cacheVersion = 0;
const cacheListeners = new Set<() => void>();
const subscribeToCache = (listener: () => void) => {
  cacheListeners.add(listener);
  return () => {
    cacheListeners.delete(listener);
  };
};
const getCacheVersion = () => cacheVersion;

/** Clears the session power-curve cache (sign-out, sync, import) and reloads the curves on screen. */
export function clearPowerCurveCache(): void {
  powerCurveCache.clear();
  cacheVersion += 1;
  cacheListeners.forEach((listener) => listener());
}

/**
 * One Intervals.icu power curve for a period (`all`, `42d`, `r.2025-01-01.2025-12-31`),
 * with the ride behind every point. null curveId: nothing is loaded.
 */
export function usePowerCurveFor(curveId: string | null): PowerCurveState {
  const { credentials } = useAuth();
  const { athlete } = useTrainingData();
  const apiKey = credentials?.apiKey ?? '';
  const athleteId = credentials?.athleteId ?? '';
  const isDemo = Boolean(credentials?.isDemo);
  const weightKg = athlete?.weight ?? null;

  const version = useSyncExternalStore(subscribeToCache, getCacheVersion, getCacheVersion);
  // The curve on screen, so a reload after a sync keeps it visible until the new one arrives.
  const shownKeyRef = useRef<string | null>(null);

  const [state, setState] = useState<PowerCurveState>({ series: null, loading: curveId !== null, failed: false });

  useEffect(() => {
    let cancelled = false;
    const cacheKey = curveId === null ? null : `${athleteId}:${curveId}:${weightKg ?? ''}`;
    const shownKey = cacheKey === null ? null : `${cacheKey}:${isDemo}:${apiKey}`;
    const isReload = shownKey !== null && shownKey === shownKeyRef.current;
    shownKeyRef.current = shownKey;
    if (curveId === null) {
      setState({ series: null, loading: false, failed: false });
      return;
    }
    if (!isReload) setState({ series: null, loading: true, failed: false });
    if (isDemo) {
      setState({ series: demoCurve(curveId), loading: false, failed: false });
      return;
    }
    if (!apiKey) {
      setState({ series: null, loading: false, failed: false });
      return;
    }
    let pending = powerCurveCache.get(cacheKey!);
    if (!pending) {
      pending = getPowerCurveFor(apiKey, athleteId, curveId, weightKg).catch((err) => {
        powerCurveCache.delete(cacheKey!);
        throw err;
      });
      powerCurveCache.set(cacheKey!, pending);
    }
    pending
      .then((series) => !cancelled && setState({ series, loading: false, failed: false }))
      .catch((err) => {
        console.warn('Could not load the power curve', curveId, err);
        // A failed reload keeps the curve already shown.
        if (!cancelled && !isReload) setState({ series: null, loading: false, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [apiKey, athleteId, isDemo, weightKg, curveId, version]);

  return state;
}
