import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity as ActivityIcon,
  AlertTriangle,
  ArrowLeft,
  BatteryLow,
  Bike,
  Calendar,
  Clock,
  Download,
  ExternalLink,
  Footprints,
  Gauge,
  Heart,
  Home,
  Loader2,
  MapPin,
  MapPinOff,
  MessageSquare,
  Mountain,
  Repeat,
  RotateCw,
  Share2,
  TrendingDown,
  TrendingUp,
  Waves,
  Zap,
  ChevronDown,
} from 'lucide-react';
import { Activity } from '../../types/intervals';
import { HrZoneCustom, UserSettings } from '../../types';
import { useApp } from '../../context/AppContext';
import { ActivityMenu } from '../ActivityMenu';
import {
  getActivityDetails,
  getActivityStreams,
  latlngStreamToCoordinates,
  ActivityStream,
} from '../../services/intervals/api';
import { SaveSectionBar, SectionFocus } from '../SavedSections';
import { distanceMeters, findSectionEfforts } from '../../utils/sectionMatching';
import { powerZoneSecs } from '../../utils/trainingStats';
import { CadenceSection, ClimbsSection, PowerHrSection, RidePowerCurveSection, WeatherSection } from '../RideAnalysis';
import { getDemoActivityStreams } from '../../services/intervals/mockStreams';
import {
  cacheActivityStreamsLocally,
  isLocalVelobergActivity,
  loadCachedActivityStreams,
  streamRefs,
} from '../../services/localWorkouts';
import { loadActivityStreams, saveActivityStreams } from '../../services/activityStreams';
import { stravaActivityStreams } from '../../services/savedSections';
import { ActivityMap } from '../ActivityMap';
import { LazyMount } from '../LazyMount';
import { ActivityStreamChart, StreamChartRow } from '../charts/ActivityStreamChart';
import { ZoneHistogramChart } from '../charts/ZoneHistogramChart';
import { getActivityRoute } from '../../utils/polyline';
import {
  ACTIVITY_STREAM_TYPES,
  ActivitySeries,
  DECOUPLING_THRESHOLD_PERCENT,
  MAX_CHART_POINTS,
  computeAerobicDecoupling,
  computeHrZoneHistogram,
  computePowerZoneHistogram,
  readActivitySeries,
  smoothShortDropouts,
  thinSeriesForChart,
  trimStationaryPauses,
} from '../../utils/activityAnalysis';
import {
  CriticalPowerResult,
  CriticalPowerUnavailableReason,
  WBAL_LOW_FRACTION,
  computeWbalSeries,
  estimateCriticalPower,
} from '../../utils/criticalPower';
import { getDefaultHrZones } from '../../utils/zones';
import {
  formatDateRelative,
  formatDistance,
  formatDuration,
  formatElevation,
  formatHeartRate,
  formatPace,
  formatSpeed,
  formatWatts,
} from '../../utils/formatters';

import { t } from '../../i18n';
import { useIsMobile } from '../../hooks/useIsMobile';
/** Why the critical power model has no estimate, in the language of this page. */
const CP_UNAVAILABLE_TEXT: Record<CriticalPowerUnavailableReason, string> = {
  'no-curve': 'No power curve was returned for this athlete.',
  'durations-missing':
    'your power curve needs at least two efforts between 2 and 20 minutes.',
  'durations-too-close': 'the durations in your power curve are too close together.',
  'model-not-applicable':
    'your power curve between 2 and 20 minutes does not fit the critical power model.',
};

interface ActivityDetailViewProps {
  activity: Activity;
  onBack: () => void;
  returnTabName?: string;
  useImperial?: boolean;
  settings?: UserSettings;
  /** Opened from a saved stretch: that pass starts selected on the charts and the map. */
  focusSection?: SectionFocus | null;
}

type LatLngPoint = [number, number];

/** The chart point under the cursor, readable and observable without React state. */
function createHoverStore() {
  let value: LatLngPoint | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: LatLngPoint | null) => {
      if (next === value) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The map, the only part of the page that follows the cursor on the charts. */
const HoverAwareMap: React.FC<
  Omit<React.ComponentProps<typeof ActivityMap>, 'hoveredCoordinate'> & {
    hoverStore: ReturnType<typeof createHoverStore>;
  }
> = ({ hoverStore, ...props }) => {
  const hoveredCoordinate = useSyncExternalStore(hoverStore.subscribe, hoverStore.get);
  return <ActivityMap {...props} hoveredCoordinate={hoveredCoordinate} />;
};

export const ActivityDetailView: React.FC<ActivityDetailViewProps> = ({
  activity,
  onBack,
  returnTabName = 'Activities',
  useImperial = false,
  settings,
  focusSection = null,
}) => {
  const { credentials, powerCurve, isSupabaseMode, authUser, deleteActivity } = useApp();
  const phoneLayout = useIsMobile();
  const [detailedActivity, setDetailedActivity] = useState<Activity>(activity);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  // Why the recorded data is missing, when Intervals.icu could not be read.
  // null when the call worked: in that case the activity simply has no series.
  const [streamsError, setStreamsError] = useState<string | null>(null);
  // The recorded series of the activity. null while loading, or when the
  // activity carries none of them.
  const [series, setSeries] = useState<ActivitySeries | null>(null);
  // Coordinate hovered on one of the telemetry charts
  // The point under the cursor on the charts. Kept outside React state: only the
  // map needs it, and as page state every cursor move re-rendered the whole page
  // (zone bars, curves and every chart).
  const hoverStore = useMemo(createHoverStore, []);
  // Synchronized drag-to-zoom time window [startSec, endSec] across all telemetry charts & map
  const [selectedTimeRange, setSelectedTimeRange] = useState<[number, number] | null>(null);
  const applyTimeRange = useCallback((range: [number, number] | null) => {
    startTransition(() => setSelectedTimeRange(range));
  }, []);
  const resetTimeRange = useCallback(() => {
    startTransition(() => setSelectedTimeRange(null));
  }, []);
  const handleSelectClimbRange = useCallback((range: [number, number]) => {
    startTransition(() => setSelectedTimeRange(range));
    telemetryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);
  // Fixed/sticky map mode while scrolling graphs; can be dismissed with 'X'
  const [isMapPinned, setIsMapPinned] = useState(true);
  const [isMapClosed, setIsMapClosed] = useState(false);

  // Keyboard shortcut: Escape to go back (only when no enlarged chart modal is open)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[data-chart-modal="true"]')) {
        onBack();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onBack]);

  const credApiKey = credentials?.apiKey ?? '';
  const credAthleteId = credentials?.athleteId ?? '';
  const credIsDemo = Boolean(credentials?.isDemo);
  const hasCredentials = Boolean(credentials);
  const authUserId = authUser?.id ?? null;

  // Recorded series, in this order: this device, the account (R2), Intervals.icu.
  useEffect(() => {
    setDetailedActivity(activity);
    setStreamsError(null);
    setSeries(null);
    setSelectedTimeRange(null);
    setIsLoadingDetails(false);
    if (!activity) return;
    let cancelled = false;
    const cleanup = () => {
      cancelled = true;
    };

    const showStreams = (streams: ActivityStream[]) => {
      setSeries(readActivitySeries(streams));
      const track = latlngStreamToCoordinates(streams.find((stream) => stream.type === 'latlng'));
      if (track.length > 1) {
        setDetailedActivity((prev) => ({ ...prev, icu_latlng: track }));
      }
    };

    if (!credentials?.isDemo && activity.id) {
      const refs = streamRefs(activity);
      const inline =
        activity.velopulse_streams && activity.velopulse_streams.length > 0
          ? activity.velopulse_streams
          : null;
      if (inline) showStreams(inline);

      const load = async () => {
        let stored: ActivityStream[] | null = inline;

        // Local streams (IndexedDB / local ride, fast and works offline).
        if (!stored) {
          for (const ref of refs) {
            stored = await loadCachedActivityStreams(ref.id);
            if (stored || cancelled) break;
          }
          if (cancelled) return;
          if (stored) showStreams(stored);
        }

        if (!stored && isSupabaseMode && authUser) {
          setIsLoadingDetails(true);
          for (const ref of refs) {
            stored = await loadActivityStreams(ref.provider, ref.id);
            if (stored || cancelled) break;
          }
          if (cancelled) return;
          if (stored) {
            void cacheActivityStreamsLocally(activity.id, stored);
            showStreams(stored);
            setIsLoadingDetails(false);
          }
        }

        if (isLocalVelobergActivity(activity.id)) return;
        // The Intervals.icu record of the ride, which may be merged under the id
        // of its Strava copy. A Strava id alone is not asked to Intervals.icu:
        // it does not export what it imported from Strava (422).
        const stravaRef = refs.find((ref) => ref.provider === 'strava');
        const intervalsId =
          refs.find((ref) => ref.provider === 'intervals')?.id ?? (stravaRef ? null : activity.id);
        if (!credentials && !(stravaRef && authUser)) return;
        if (!stored) setIsLoadingDetails(true);
        const [full, intervalsStreams] = await Promise.all([
          credentials && intervalsId ? getActivityDetails(credentials.apiKey, intervalsId).catch(() => null) : null,
          // One single call for every series the page needs: the track for the map
          // and the four grandeurs of the charts over time.
          // getActivityStreams never rejects: a failure arrives as status 'failed'.
          stored || !credentials || !intervalsId
            ? null
            : getActivityStreams(credentials.apiKey, intervalsId, [...ACTIVITY_STREAM_TYPES]),
        ]);
        if (cancelled) return;
        let streams = intervalsStreams;
        let fromStrava = false;
        // Not on Intervals.icu: Strava itself, through the Worker (with an account).
        if (!stored && stravaRef && isSupabaseMode && authUser && !(streams?.status === 'ok' && streams.streams.length > 0)) {
          const strava = await stravaActivityStreams(stravaRef.id);
          if (cancelled) return;
          if (strava && strava.length > 0) {
            streams = { status: 'ok', streams: strava };
            fromStrava = true;
          } else if (strava === null && !streams) {
            streams = { status: 'failed', reason: t('Strava cannot send the data of this activity right now. Try again in a few minutes.') };
          }
        }
        if (full) {
          // The stored track is more detailed than what the summary carries.
          setDetailedActivity((prev) => ({ ...prev, ...full, icu_latlng: prev.icu_latlng ?? full.icu_latlng }));
        }
        if (streams?.status === 'ok' && streams.streams.length > 0) {
          showStreams(streams.streams);
          // Keep them: in the local cache and, with an account, in R2. The
          // local cache catches its own storage errors.
          void cacheActivityStreamsLocally(activity.id, streams.streams);
          // Strava's are already being kept in the account by stravaActivityStreams.
          if (isSupabaseMode && authUser && !fromStrava) {
            saveActivityStreams(refs[0].provider, refs[0].id, streams.streams).catch((err) =>
              console.warn('Could not store the streams:', err)
            );
          }
        } else if (streams) {
          setStreamsError(streams.status === 'failed' ? streams.reason : null);
        }
      };

      load()
        .catch((err) => console.warn('Could not load the activity data:', err))
        .finally(() => {
          if (!cancelled) setIsLoadingDetails(false);
        });
      return cleanup;
    }

    // Demo login: the app never calls Intervals.icu, but the one demo ride
    // that carries streams (RF-014) runs through the very same
    // readActivitySeries and latlngStreamToCoordinates as a real key, so its
    // charts, histograms, W'bal and decoupling are never a special case.
    // Every other demo activity has no streams, and streamsUnavailableReason
    // below keeps explaining why.
    if (credentials && credentials.isDemo && activity.id) {
      const demoStreams = getDemoActivityStreams(activity.id);
      if (demoStreams) {
        setSeries(readActivitySeries(demoStreams));
        setDetailedActivity((prev) => {
          const track = latlngStreamToCoordinates(
            demoStreams.find((stream) => stream.type === 'latlng')
          );
          return track.length > 1 ? { ...prev, icu_latlng: track } : prev;
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on credential primitives so background refreshes with identical credentials never reset streams/zoom
  }, [activity, credApiKey, credAthleteId, credIsDemo, hasCredentials, isSupabaseMode, authUserId]);

  const currentAct = detailedActivity || activity;

  // Real GPS track only: the app never draws an invented route.
  const routeSignature = [
    currentAct.id,
    Array.isArray(currentAct.icu_latlng) ? currentAct.icu_latlng.length : 0,
    currentAct.map?.summary_polyline || currentAct.map?.polyline || '',
    currentAct.summary_polyline || currentAct.polyline || '',
  ].join('|');

  // eslint-disable-next-line react-hooks/exhaustive-deps -- routeSignature covers every field read by getActivityRoute
  const route = useMemo(() => getActivityRoute(currentAct), [routeSignature]);
  const hasRoute = route.length > 1;

  // Clean series for charts & map sync: cuts prolonged zero-speed pauses (>= 15s)
  // and compresses elapsed-time gaps into continuous moving time
  const displaySeries = useMemo(
    () => (series ? trimStationaryPauses(series) : null),
    [series]
  );

  // Use exact 1:1 sample-aligned GPS coordinates from the `latlng` stream when present;
  // fall back to route interpolation only when only a summary polyline is available.
  const fullLatlngSeries = useMemo<([number, number] | null)[] | null>(() => {
    if (!displaySeries?.timeSecs || displaySeries.timeSecs.length === 0) return null;
    if (displaySeries.latlng && displaySeries.latlng.length === displaySeries.timeSecs.length) {
      return displaySeries.latlng;
    }
    if (route.length === 0) return null;
    const timeSecs = displaySeries.timeSecs;
    const totalTime = Math.max(1, timeSecs[timeSecs.length - 1] - timeSecs[0]);
    const routeLen = route.length;

    return timeSecs.map((t) => {
      const progress = Math.min(1, Math.max(0, (t - timeSecs[0]) / totalTime));
      const idx = Math.min(routeLen - 1, Math.max(0, Math.round(progress * (routeLen - 1))));
      return route[idx] || null;
    });
  }, [displaySeries, route]);

  // Power & cadence series filtered for micro-dropouts / momentary stops (<= 10 seconds)
  const smoothedWatts = useMemo(
    () => (displaySeries?.watts ? smoothShortDropouts(displaySeries.timeSecs, displaySeries.watts) : null),
    [displaySeries]
  );
  const smoothedCadence = useMemo(
    () => (displaySeries?.cadence ? smoothShortDropouts(displaySeries.timeSecs, displaySeries.cadence) : null),
    [displaySeries]
  );

  // Opened from a saved stretch: select that pass once the series is in.
  // Matched on the series shown here, whose time skips the stops.
  const [focusRange, setFocusRange] = useState<[number, number] | null>(null);
  const telemetryRef = useRef<HTMLElement>(null);
  // The intervals table starts folded: it can be long.
  const [intervalsOpen, setIntervalsOpen] = useState(false);

  // An Intervals.icu interval (sample indices of the original streams) as a time range of the charts,
  // whose time axis skips the stops.
  const intervalRange = (startIndex?: number, endIndex?: number): [number, number] | null => {
    if (!displaySeries || typeof startIndex !== 'number' || typeof endIndex !== 'number' || endIndex <= startIndex) return null;
    const src = displaySeries.sourceIndex;
    if (!src) {
      const a = displaySeries.timeSecs[startIndex];
      const b = displaySeries.timeSecs[Math.min(endIndex, displaySeries.timeSecs.length - 1)];
      return a !== undefined && b !== undefined && b > a ? [a, b] : null;
    }
    let first = -1;
    let last = -1;
    for (let k = 0; k < src.length; k++) {
      if (src[k] >= startIndex && first < 0) first = k;
      if (src[k] <= endIndex) last = k;
      else if (first >= 0) break;
    }
    if (first < 0 || last <= first) return null;
    return [displaySeries.timeSecs[first], displaySeries.timeSecs[last]];
  };
  useEffect(() => {
    setFocusRange(null);
    if (!focusSection || !displaySeries?.latlng || displaySeries.latlng.length !== displaySeries.timeSecs.length) return;
    const passes = findSectionEfforts(focusSection, displaySeries.latlng, displaySeries.timeSecs);
    const pass = passes[focusSection.passIndex] ?? passes[0];
    if (!pass) return;
    const range: [number, number] = [pass.startSec, pass.startSec + pass.durationSecs];
    setFocusRange(range);
    setSelectedTimeRange(range);
  }, [focusSection, displaySeries]);

  // Active index slice when user drags a [startSec, endSec] selection on any chart
  const zoomSlice = useMemo(() => {
    if (!displaySeries?.timeSecs || displaySeries.timeSecs.length === 0) return null;
    if (!selectedTimeRange) {
      return { startIdx: 0, endIdx: displaySeries.timeSecs.length - 1, isZoomed: false };
    }
    const [startT, endT] = selectedTimeRange;
    const times = displaySeries.timeSecs;
    let startIdx = 0;
    while (startIdx < times.length - 1 && times[startIdx] < startT) startIdx++;
    let endIdx = times.length - 1;
    while (endIdx > startIdx && times[endIdx] > endT) endIdx--;
    if (endIdx - startIdx < 1) {
      return { startIdx: 0, endIdx: times.length - 1, isZoomed: false };
    }
    return { startIdx, endIdx, isZoomed: true };
  }, [displaySeries?.timeSecs, selectedTimeRange]);

  const activeTimeSecs = useMemo(
    () =>
      !displaySeries?.timeSecs || !zoomSlice
        ? []
        : zoomSlice.isZoomed
          ? displaySeries.timeSecs.slice(zoomSlice.startIdx, zoomSlice.endIdx + 1)
          : displaySeries.timeSecs,
    [displaySeries?.timeSecs, zoomSlice]
  );
  const activeAltitude = useMemo(
    () =>
      !displaySeries?.altitude || !zoomSlice
        ? null
        : zoomSlice.isZoomed
          ? displaySeries.altitude.slice(zoomSlice.startIdx, zoomSlice.endIdx + 1)
          : displaySeries.altitude,
    [displaySeries?.altitude, zoomSlice]
  );
  const activeLatlng = useMemo(
    () =>
      !fullLatlngSeries || !zoomSlice
        ? null
        : zoomSlice.isZoomed
          ? fullLatlngSeries.slice(zoomSlice.startIdx, zoomSlice.endIdx + 1)
          : fullLatlngSeries,
    [fullLatlngSeries, zoomSlice]
  );

  // Highlighted GPS segment for the map between the 2 selected points
  const highlightedSegment = useMemo<[number, number][] | null>(() => {
    if (!zoomSlice?.isZoomed || !activeLatlng) return null;
    const pts = activeLatlng.filter((p): p is [number, number] => p !== null && isFinite(p[0]) && isFinite(p[1]));
    return pts.length >= 2 ? pts : null;
  }, [zoomSlice?.isZoomed, activeLatlng]);

  // Quick summary averages for the selected segment
  const selectionStats = useMemo(() => {
    if (!zoomSlice?.isZoomed || !displaySeries || activeTimeSecs.length < 2) return null;
    const { startIdx, endIdx } = zoomSlice;
    const avgOf = (arr: (number | null)[] | null | undefined) => {
      if (!arr) return null;
      let sum = 0;
      let count = 0;
      for (let i = startIdx; i <= endIdx; i++) {
        const v = arr[i];
        if (v !== null && v !== undefined && Number.isFinite(v)) {
          sum += v;
          count++;
        }
      }
      return count > 0 ? sum / count : null;
    };
    const startSec = activeTimeSecs[0];
    const endSec = activeTimeSecs[activeTimeSecs.length - 1];
    const durationSecs = Math.max(0, endSec - startSec);
    const avgSpeed = avgOf(displaySeries.speed);

    // Distance along the GPS track; without one, from the average speed.
    let distanceM: number | null = null;
    if (fullLatlngSeries) {
      let sum = 0;
      let prev: [number, number] | null = null;
      for (let i = startIdx; i <= endIdx; i++) {
        const p = fullLatlngSeries[i];
        if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
        if (prev) sum += distanceMeters(prev, p);
        prev = p;
      }
      if (sum > 0) distanceM = sum;
    }
    if (distanceM === null && avgSpeed !== null && durationSecs > 0) distanceM = (avgSpeed / 3.6) * durationSecs;

    // Climbing and descent, ignoring altimeter noise under 2 m.
    let gainM: number | null = null;
    let lossM: number | null = null;
    const alt = displaySeries.altitude;
    if (alt) {
      let ref: number | null = null;
      let gain = 0;
      let loss = 0;
      for (let i = startIdx; i <= endIdx; i++) {
        const v = alt[i];
        if (v === null || v === undefined || !Number.isFinite(v)) continue;
        if (ref === null) ref = v;
        else if (v - ref >= 2) {
          gain += v - ref;
          ref = v;
        } else if (ref - v >= 2) {
          loss += ref - v;
          ref = v;
        }
      }
      if (ref !== null) {
        gainM = gain;
        lossM = loss;
      }
    }
    let firstAlt: number | null = null;
    let lastAlt: number | null = null;
    if (alt) {
      for (let i = startIdx; i <= endIdx; i++) {
        const v = alt[i];
        if (v !== null && v !== undefined && Number.isFinite(v)) {
          firstAlt = v;
          break;
        }
      }
      for (let i = endIdx; i >= startIdx; i--) {
        const v = alt[i];
        if (v !== null && v !== undefined && Number.isFinite(v)) {
          lastAlt = v;
          break;
        }
      }
    }
    const gradePct =
      distanceM && distanceM > 50 && firstAlt !== null && lastAlt !== null
        ? ((lastAlt - firstAlt) / distanceM) * 100
        : null;

    return {
      startSec,
      endSec,
      durationSecs,
      distanceM,
      gainM,
      lossM,
      gradePct,
      avgWatts: avgOf(smoothedWatts),
      avgHr: avgOf(displaySeries.heartrate),
      avgSpeed,
    };
  }, [zoomSlice, displaySeries, activeTimeSecs, smoothedWatts, fullLatlngSeries]);

  // Charts over time: sliced to zoom window BEFORE thinning so zooming reveals full resolution!
  const altitudeRows = useMemo<StreamChartRow[]>(
    () =>
      activeAltitude && activeTimeSecs.length > 0
        ? thinSeriesForChart(activeTimeSecs, activeAltitude, MAX_CHART_POINTS, null, activeLatlng)
        : [],
    [activeTimeSecs, activeAltitude, activeLatlng]
  );
  const heartrateRows = useMemo<StreamChartRow[]>(
    () =>
      displaySeries?.heartrate && zoomSlice && activeTimeSecs.length > 0
        ? thinSeriesForChart(
            activeTimeSecs,
            zoomSlice.isZoomed
              ? displaySeries.heartrate.slice(zoomSlice.startIdx, zoomSlice.endIdx + 1)
              : displaySeries.heartrate,
            MAX_CHART_POINTS,
            activeAltitude,
            activeLatlng
          )
        : [],
    [displaySeries?.heartrate, zoomSlice, activeTimeSecs, activeAltitude, activeLatlng]
  );
  const wattsRows = useMemo<StreamChartRow[]>(
    () =>
      smoothedWatts && zoomSlice && activeTimeSecs.length > 0
        ? thinSeriesForChart(
            activeTimeSecs,
            zoomSlice.isZoomed ? smoothedWatts.slice(zoomSlice.startIdx, zoomSlice.endIdx + 1) : smoothedWatts,
            MAX_CHART_POINTS,
            activeAltitude,
            activeLatlng
          )
        : [],
    [smoothedWatts, zoomSlice, activeTimeSecs, activeAltitude, activeLatlng]
  );
  const cadenceRows = useMemo<StreamChartRow[]>(
    () =>
      smoothedCadence && zoomSlice && activeTimeSecs.length > 0
        ? thinSeriesForChart(
            activeTimeSecs,
            zoomSlice.isZoomed ? smoothedCadence.slice(zoomSlice.startIdx, zoomSlice.endIdx + 1) : smoothedCadence,
            MAX_CHART_POINTS,
            activeAltitude,
            activeLatlng
          )
        : [],
    [smoothedCadence, zoomSlice, activeTimeSecs, activeAltitude, activeLatlng]
  );
  const speedRows = useMemo<StreamChartRow[]>(() => {
    if (!displaySeries?.speed || !zoomSlice || activeTimeSecs.length === 0) return [];
    const sliced = zoomSlice.isZoomed
      ? displaySeries.speed.slice(zoomSlice.startIdx, zoomSlice.endIdx + 1)
      : displaySeries.speed;
    const values = useImperial
      ? sliced.map((v) => (v !== null ? v * 0.621371 : null))
      : sliced;
    return thinSeriesForChart(activeTimeSecs, values, MAX_CHART_POINTS, activeAltitude, activeLatlng);
  }, [displaySeries?.speed, zoomSlice, activeTimeSecs, useImperial, activeAltitude, activeLatlng]);

  const hasStreamCharts =
    altitudeRows.length > 0 ||
    heartrateRows.length > 0 ||
    wattsRows.length > 0 ||
    cadenceRows.length > 0 ||
    speedRows.length > 0;

  // Why there is no recorded data. null when there is series data to show:
  // either a real answer from Intervals.icu, or the one demo ride that
  // carries streams (RF-014). An activity without an Intervals.icu id and a
  // call that really failed are told apart from the demo login.
  const streamsUnavailableReason =
    series !== null
      ? null
      : streamsError ??
        (credentials && credentials.isDemo
          ? t('Demo mode is not connected to a live account: this activity has no recorded telemetry streams.')
          : !credentials
          ? t('Not connected to a live account, so recorded telemetry streams cannot be loaded.')
          : !currentAct.id
          ? t('This activity has no remote ID, so recorded streams cannot be fetched.')
          : t('No recorded telemetry streams are available for this activity.'));

  // CP and W' estimated on the power curve the app already downloaded.
  const criticalPower = useMemo<CriticalPowerResult>(() => {
    const curve = powerCurve.recent ?? powerCurve.season;
    return estimateCriticalPower(curve?.samples ?? null, curve?.label ?? '');
  }, [powerCurve]);

  // W'bal: computed once on the full power series, then sliced & thinned on zoom.
  const wbalPoints = useMemo(() => {
    if (!displaySeries?.watts || criticalPower.status !== 'ok') return [];
    const { cpWatts, wPrimeJoules } = criticalPower.estimate;
    return computeWbalSeries(
      displaySeries.timeSecs,
      displaySeries.watts,
      cpWatts,
      wPrimeJoules,
      displaySeries.intervalSecs
    );
  }, [displaySeries, criticalPower]);

  // `low` repeats the value only under a quarter of the full reserve, so that stretch stands out.
  const wbalRows = useMemo<StreamChartRow[]>(() => {
    if (wbalPoints.length === 0 || !displaySeries || criticalPower.status !== 'ok') return [];
    const { wPrimeJoules } = criticalPower.estimate;

    const startIdx = zoomSlice?.isZoomed ? zoomSlice.startIdx : 0;
    const endIdx = zoomSlice?.isZoomed ? Math.min(wbalPoints.length - 1, zoomSlice.endIdx) : wbalPoints.length - 1;
    const sliceLen = Math.max(1, endIdx - startIdx + 1);
    const lowJoules = wPrimeJoules * WBAL_LOW_FRACTION;
    const step = Math.max(1, Math.ceil(sliceLen / MAX_CHART_POINTS));
    const rows: StreamChartRow[] = [];
    const add = (index: number) => {
      const point = wbalPoints[index];
      const kilojoules = point.joules === null ? null : point.joules / 1000;
      rows.push({
        t: point.t,
        v: kilojoules,
        low: point.joules !== null && point.joules < lowJoules ? kilojoules : null,
        alt: displaySeries.altitude && displaySeries.altitude[index] !== undefined ? displaySeries.altitude[index] : null,
        latlng: fullLatlngSeries && fullLatlngSeries[index] ? fullLatlngSeries[index] : null,
      });
    };
    for (let i = startIdx; i <= endIdx; i += step) add(i);
    if (rows.length > 0 && rows[rows.length - 1].t !== wbalPoints[endIdx].t) add(endIdx);
    return rows;
  }, [wbalPoints, displaySeries, criticalPower, fullLatlngSeries, zoomSlice]);

  const wbalMissingReason = !series?.watts
    ? t('Power stream missing: no power data was recorded for this activity.')
    : criticalPower.status !== 'ok'
    ? t('CP estimate unavailable: {reason}', { reason: t(CP_UNAVAILABLE_TEXT[criticalPower.reason]) })
    : null;

  // Zones of the user: the custom ones from the settings, otherwise the ones
  // the app derives from the maximum and the resting heart rate of the settings.
  const resolvedHrZones = useMemo<HrZoneCustom[] | null>(() => {
    if (!settings) return null;
    if (settings.hrZones && settings.hrZones.length > 0) return settings.hrZones;
    return getDefaultHrZones(settings.maxHeartRate, settings.restingHeartRate);
  }, [settings]);

  // Histograms computed by the app on the recorded series: an indoor session of
  // the Veloberg studio, which Intervals.icu did not split, still gets them.
  const powerHistogram = useMemo(
    () => computePowerZoneHistogram(series, settings?.ftp ?? null),
    [series, settings?.ftp]
  );
  const hrHistogram = useMemo(
    () => computeHrZoneHistogram(series, resolvedHrZones, settings?.maxHeartRate ?? null),
    [series, resolvedHrZones, settings?.maxHeartRate]
  );

  const powerHistogramMissingNote = powerHistogram
    ? null
    : !series?.watts
    ? t('Computed histogram unavailable: no power stream was recorded for this activity.')
    : t('Computed histogram unavailable: set your FTP in settings to compute power zones.');
  const hrHistogramMissingNote = hrHistogram
    ? null
    : !series?.heartrate
    ? t('Computed histogram unavailable: no heart rate stream was recorded for this activity.')
    : t('Computed histogram unavailable: configure your heart rate zones in settings.');

  const decoupling = useMemo(() => computeAerobicDecoupling(series), [series]);

  // HR Zones
  const isBpmBounds = (arr: number[]) => {
    if (!arr || arr.length < 2) return false;
    const allInHrRange = arr.every((v) => v >= 70 && v <= 235);
    const isAscending = arr.every((v, i) => i === 0 || v > arr[i - 1]);
    return allInHrRange && isAscending;
  };

  let hrZoneTimes: number[] = [];
  if (Array.isArray(currentAct.icu_hr_zone_times) && currentAct.icu_hr_zone_times.length > 0) {
    hrZoneTimes = currentAct.icu_hr_zone_times;
  } else if (Array.isArray(currentAct.icu_hr_zones) && !isBpmBounds(currentAct.icu_hr_zones)) {
    hrZoneTimes = currentAct.icu_hr_zones;
  }

  const totalHrSecs = hrZoneTimes.reduce((a, b) => a + b, 0);

  const defaultZoneColors = ['#94A3B8', '#38BDF8', '#10B981', '#F59E0B', '#EF4444', '#FB923C', '#C084FC'];
  const defaultZoneLabels = [
    'Z1 Active Recovery',
    'Z2 Endurance / Aerobic',
    'Z3 Tempo',
    'Z4 Lactate Threshold',
    'Z5 VO2 Max',
    'Z6 Anaerobic Capacity',
    'Z7 Neuromuscular',
  ];

  const userHrZones = settings?.hrZones || [];

  // Power Zones
  const powerZoneTimes = powerZoneSecs(currentAct);
  const totalPowerSecs = powerZoneTimes.reduce((a, b) => a + b, 0);

  const typeLower = (currentAct.type || '').toLowerCase();
  const isRun = typeLower.includes('run');
  const isRide = typeLower.includes('ride') || typeLower.includes('cycl');

  const hasHeroMetrics = Boolean(
    currentAct.distance ||
    currentAct.moving_time ||
    currentAct.elapsed_time ||
    currentAct.total_elevation_gain ||
    (currentAct.icu_training_load !== undefined && currentAct.icu_training_load !== null)
  );

  // Efficiency factor: normalized power over average heart rate (Intervals.icu's value when it has one).
  const efficiencyFactor = (() => {
    if (typeof currentAct.icu_efficiency_factor === 'number' && currentAct.icu_efficiency_factor > 0) {
      return currentAct.icu_efficiency_factor;
    }
    const np = currentAct.weighted_average_watts;
    const hr = currentAct.average_heartrate;
    return np && hr && hr > 60 ? np / hr : null;
  })();

  const hasPerformanceMetrics = Boolean(
    currentAct.average_watts ||
    currentAct.average_speed ||
    currentAct.average_heartrate ||
    currentAct.icu_average_cadence ||
    currentAct.icu_intensity ||
    currentAct.icu_joules
  );

  const hasHrZones = Boolean(hrHistogram || totalHrSecs > 0 || currentAct.average_heartrate);
  const hasPowerZones = Boolean(powerHistogram || totalPowerSecs > 0);

  return (
    <div className="space-y-8 animate-fadeIn pb-12">
      {/* Top Header / Breadcrumb Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-white/10">
        <div className="flex items-center gap-4">
          <button
            onClick={onBack}
            className="group flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-slate-300 hover:text-white transition-all text-xs font-bold"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-v-mint group-hover:-translate-x-0.5 transition-transform" />
            <span>{returnTabName}</span>
          </button>

          <div className="h-6 w-[1px] bg-white/10 hidden sm:block" />

          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-full bg-v-mint/10 flex items-center justify-center text-v-mint">
              {isRide ? <Bike className="w-5 h-5" /> : isRun ? <Footprints className="w-5 h-5" /> : <Waves className="w-5 h-5" />}
            </span>
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-400">
                <span className="uppercase tracking-[0.12em] text-v-mint font-bold text-[11px]">
                  {currentAct.type || t('Workout')}
                </span>
                <span>•</span>
                <span className="flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" />
                  {formatDateRelative(currentAct.start_date_local)}
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">{currentAct.name}</h1>
            </div>
          </div>
        </div>

        {!credentials?.isDemo && (
          <ActivityMenu activity={activity} onDelete={deleteActivity} onDeleted={onBack} className="self-end sm:self-auto" />
        )}
      </div>

      {/* Main 2-Column Layout: Left = Map + Compact Metrics + HR/Power Zones, Right = Telemetry Charts */}
      {(hasRoute || hasHeroMetrics || hasPerformanceMetrics || hasHrZones || hasPowerZones || hasStreamCharts || (series && decoupling.status === 'ok')) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* LEFT COLUMN: Map + Compact Key Metrics + HR & Power Zones underneath */}
          {(hasRoute || hasHeroMetrics || hasPerformanceMetrics || hasHrZones || hasPowerZones) && (
            <div className="lg:col-span-5 space-y-6">
              {/* Interactive GPS Map */}
              {hasRoute && (
                <section>
                  <HoverAwareMap
                    hoverStore={hoverStore}
                    activity={currentAct}
                    coordinates={route}
                    useImperial={useImperial}
                    cartoApiKey={settings?.cartoApiKey}
                    highlightedSegment={highlightedSegment}
                  />
                </section>
              )}

              {/* Card-Free Key Metrics Grid */}
              {(hasHeroMetrics || hasPerformanceMetrics) && (
                <section className="py-2">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-5">
                    {currentAct.distance ? (
                      <div className="pl-3 border-l-2 border-v-mint/70">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block">
                          {t('Distance')}
                        </span>
                        <span className="text-base font-black text-white font-mono tabular-nums">
                          {formatDistance(currentAct.distance, useImperial)}
                        </span>
                      </div>
                    ) : null}

                    {(currentAct.moving_time || currentAct.elapsed_time) ? (
                      <div className="pl-3 border-l-2 border-white/25">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block">
                          {t('Duration')}
                        </span>
                        <span className="text-base font-black text-white font-mono tabular-nums">
                          {formatDuration(currentAct.moving_time || currentAct.elapsed_time)}
                        </span>
                      </div>
                    ) : null}

                    {currentAct.total_elevation_gain ? (
                      <div className="pl-3 border-l-2 border-v-green/70">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block">
                          {t('Elevation')}
                        </span>
                        <span className="text-base font-black text-v-green font-mono tabular-nums">
                          {formatElevation(currentAct.total_elevation_gain, useImperial)}
                        </span>
                      </div>
                    ) : null}

                    {currentAct.icu_training_load !== undefined && currentAct.icu_training_load !== null ? (
                      <div className="pl-3 border-l-2 border-[#FC5200]/70">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block">
                          {t('Load (TSS)')}
                        </span>
                        <span className="text-base font-black text-[#FC5200] font-mono tabular-nums">
                          {Math.round(currentAct.icu_training_load)}
                        </span>
                      </div>
                    ) : null}

                    {currentAct.average_watts ? (
                      <div className="pl-3 border-l-2 border-[#FC5200]/50">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block truncate">
                          {t('Avg Power')}
                        </span>
                        <span className="text-base font-black text-white font-mono tabular-nums">
                          {formatWatts(currentAct.average_watts)}
                        </span>
                        {currentAct.weighted_average_watts ? (
                          <span className="text-[10px] text-[#FC5200] font-semibold ml-1.5">
                            {t('NP')} {Math.round(currentAct.weighted_average_watts)}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {isRun && currentAct.average_speed ? (
                      <div className="pl-3 border-l-2 border-v-sky/70">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block truncate">
                          {t('Avg Pace')}
                        </span>
                        <span className="text-base font-black text-white font-mono tabular-nums">
                          {formatPace(currentAct.average_speed, useImperial)}
                        </span>
                      </div>
                    ) : currentAct.average_speed ? (
                      <div className="pl-3 border-l-2 border-v-sky/70">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block truncate">
                          {t('Avg Speed')}
                        </span>
                        <span className="text-base font-black text-white font-mono tabular-nums">
                          {formatSpeed(currentAct.average_speed, useImperial)}
                        </span>
                      </div>
                    ) : null}

                    {currentAct.average_heartrate ? (
                      <div className="pl-3 border-l-2 border-red-400/70">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block truncate">
                          {t('Avg HR')}
                        </span>
                        <span className="text-base font-black text-white font-mono tabular-nums">
                          {formatHeartRate(currentAct.average_heartrate)}
                        </span>
                        {currentAct.max_heartrate ? (
                          <span className="text-[10px] text-red-400 font-semibold ml-1.5">
                            {t('Max')} {Math.round(currentAct.max_heartrate)}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {currentAct.icu_average_cadence ? (
                      <div className="pl-3 border-l-2 border-v-primary/60">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block truncate">
                          {t('Cadence')}
                        </span>
                        <span className="text-base font-black text-white font-mono tabular-nums">
                          {Math.round(currentAct.icu_average_cadence)} <span className="text-[10px] font-normal text-slate-400">{t('rpm')}</span>
                        </span>
                      </div>
                    ) : null}

                    {currentAct.icu_intensity ? (
                      <div className="pl-3 border-l-2 border-v-yellow/70">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block truncate">
                          {t('IF')}
                        </span>
                        <span className="text-base font-black text-v-yellow font-mono tabular-nums">
                          {(currentAct.icu_intensity > 2 ? currentAct.icu_intensity / 100 : currentAct.icu_intensity).toFixed(2)}
                        </span>
                      </div>
                    ) : null}

                    {efficiencyFactor !== null ? (
                      <div className="pl-3 border-l-2 border-v-mint/70" title={t('Efficiency factor: normalized power / average heart rate')}>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block truncate">
                          {t('EF')}
                        </span>
                        <span className="text-base font-black text-v-mint font-mono tabular-nums">
                          {efficiencyFactor.toFixed(2)}
                        </span>
                      </div>
                    ) : null}

                    {currentAct.icu_joules ? (
                      <div className="pl-3 border-l-2 border-white/20">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block truncate">
                          {t('Work')}
                        </span>
                        <span className="text-base font-black text-white font-mono tabular-nums">
                          {Math.round(currentAct.icu_joules / 1000)} <span className="text-[10px] font-normal text-slate-400">{t('kJ')}</span>
                        </span>
                      </div>
                    ) : null}
                  </div>
                </section>
              )}

              {/* Heart Rate Zones (below map) */}
              {hasHrZones && (
                hrHistogram ? (
                  <ZoneHistogramChart
                    title={t('Heart Rate Zones')}
                    histogram={hrHistogram}
                    icon={<Heart className="w-4 h-4 text-red-500" />}
                    footnote={t('Computed from the recorded heart rate stream using your configured zones.')}
                  />
                ) : totalHrSecs > 0 ? (
                  <div className="py-5 border-t border-white/10 space-y-4">
                    <div className="flex items-center gap-2">
                      <Heart className="w-4 h-4 text-red-500" />
                      <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-200">
                        {t('Heart Rate Zones')}
                      </h3>
                    </div>

                    <div className="flex h-3 rounded-full overflow-hidden bg-white/5">
                      {hrZoneTimes.map((secs, idx) => {
                        const pct = (secs / totalHrSecs) * 100;
                        if (pct <= 0) return null;
                        const color = userHrZones[idx]?.color || defaultZoneColors[idx % defaultZoneColors.length];
                        return (
                          <div
                            key={idx}
                            style={{ width: `${pct}%`, backgroundColor: color }}
                            className="h-full transition-all"
                            title={`${formatDuration(secs)} (${Math.round(pct)}%)`}
                          />
                        );
                      })}
                    </div>

                    <div className="space-y-2 text-xs">
                      {hrZoneTimes.map((secs, idx) => {
                        const pct = (secs / totalHrSecs) * 100;
                        const userZ = userHrZones[idx];
                        const label = userZ?.name ? t(userZ.name) : defaultZoneLabels[idx] ? t(defaultZoneLabels[idx]) : t('Zone {n}', { n: idx + 1 });
                        const color = userZ?.color || defaultZoneColors[idx % defaultZoneColors.length];
                        const bpmRange = userZ
                          ? `${userZ.minBpm}-${userZ.maxBpm} bpm`
                          : currentAct.icu_hr_zones && currentAct.icu_hr_zones[idx]
                          ? `< ${currentAct.icu_hr_zones[idx]} bpm`
                          : '';

                        return (
                          <div
                            key={idx}
                            className="flex items-center justify-between py-1.5 border-b border-white/[0.04] last:border-0"
                          >
                            <div className="flex items-center gap-2.5">
                              <span className="w-3 h-3 rounded-full shrink-0 shadow-sm" style={{ backgroundColor: color }} />
                              <span className="text-slate-200 font-semibold">{label}</span>
                              {bpmRange && <span className="text-[10px] text-slate-400 font-mono">({bpmRange})</span>}
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="text-slate-400 font-mono">{formatDuration(secs)}</span>
                              <span className="font-bold text-white w-9 text-right font-mono">{Math.round(pct)}%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : currentAct.average_heartrate ? (
                  <div className="py-5 border-t border-white/10 space-y-3">
                    <div className="flex items-center gap-2">
                      <Heart className="w-4 h-4 text-red-500" />
                      <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-200">
                        {t('Heart Rate')}
                      </h3>
                    </div>
                    <div className="pl-3.5 border-l-2 border-red-400/60 py-1 text-xs text-slate-400 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Heart className="w-4 h-4 text-red-500" />
                        <span>{t('Recorded Avg:')} <strong className="text-white">{currentAct.average_heartrate} {t('bpm')}</strong></span>
                      </div>
                      <span className="text-[11px] text-slate-500">{t('Zone distribution unavailable')}</span>
                    </div>
                  </div>
                ) : null
              )}

              {/* Power Zones (below HR zones) */}
              {hasPowerZones && (
                powerHistogram ? (
                  <ZoneHistogramChart
                    title={t('Power Zones')}
                    histogram={powerHistogram}
                    icon={<Zap className="w-4 h-4 text-[#FC5200]" />}
                    footnote={t('Computed from the recorded power stream using your {ftp} W FTP.', { ftp: settings?.ftp ?? '--' })}
                  />
                ) : totalPowerSecs > 0 ? (
                  <div className="py-5 border-t border-white/10 space-y-4">
                    <div className="flex items-center gap-2">
                      <Zap className="w-4 h-4 text-[#FC5200]" />
                      <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-200">
                        {t('Power Zones')}
                      </h3>
                    </div>

                    <div className="flex h-3 rounded-full overflow-hidden bg-white/5">
                      {powerZoneTimes.map((secs, idx) => {
                        const pct = (secs / totalPowerSecs) * 100;
                        if (pct <= 0) return null;
                        const colors = ['#94A3B8', '#38BDF8', '#4ADE80', '#FACC15', '#FB923C', '#F87171', '#C084FC'];
                        return (
                          <div
                            key={idx}
                            style={{ width: `${pct}%`, backgroundColor: colors[idx % colors.length] }}
                            className="h-full transition-all"
                            title={`${formatDuration(secs)} (${Math.round(pct)}%)`}
                          />
                        );
                      })}
                    </div>

                    <div className="space-y-1.5 text-xs">
                      {powerZoneTimes.map((secs, idx) => {
                        const pct = (secs / totalPowerSecs) * 100;
                        const powerNames = [
                          'Z1 Active Recovery',
                          'Z2 Endurance',
                          'Z3 Tempo',
                          'Z4 Threshold',
                          'Z5 VO2 Max',
                          'Z6 Anaerobic Capacity',
                          'Z7 Neuromuscular',
                        ];
                        const colors = ['#94A3B8', '#38BDF8', '#4ADE80', '#FACC15', '#FB923C', '#F87171', '#C084FC'];
                        return (
                          <div
                            key={idx}
                            className="flex items-center justify-between py-1.5 border-b border-white/[0.04] last:border-0"
                          >
                            <div className="flex items-center gap-2.5">
                              <span className="w-3 h-3 rounded-full shrink-0 shadow-sm" style={{ backgroundColor: colors[idx % colors.length] }} />
                              <span className="text-slate-200 font-semibold">{powerNames[idx] ? t(powerNames[idx]) : t('Zone {n}', { n: idx + 1 })}</span>
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="text-slate-400 font-mono">{formatDuration(secs)}</span>
                              <span className="font-bold text-white w-9 text-right font-mono">{Math.round(pct)}%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null
              )}
            </div>
          )}

          {/* RIGHT COLUMN: Telemetry Charts Over Time + Aerobic Decoupling */}
          <div className={`${hasRoute || hasHeroMetrics || hasPerformanceMetrics || hasHrZones || hasPowerZones ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-6`}>
            {hasStreamCharts && (
              <section ref={telemetryRef} className="space-y-2 scroll-mt-20">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10 flex-wrap">
                  <div className="flex items-center gap-2">
                    <ActivityIcon className="w-4 h-4 text-v-mint" />
                    <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint">
                      {t('Telemetry Over Time')}
                    </h3>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {phoneLayout
                      ? selectionStats
                        ? t('Double-tap any chart to reset zoom')
                        : t('Double-tap and drag on any chart to zoom a stretch')
                      : selectionStats
                      ? t('Double-click any chart to reset zoom')
                      : t('Click & drag on any chart to zoom a stretch')}
                  </span>
                </div>

                {selectionStats && (
                  <div className="py-3 pl-3.5 border-l-2 border-[#FC5200] flex items-center justify-between gap-4 flex-wrap text-xs">
                    <div className="flex items-center gap-4 flex-wrap">
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-[#FC5200] block">
                          {t('Selected stretch (A → B)')}
                        </span>
                        <span className="font-mono font-bold text-white">
                          {formatDuration(Math.round(selectionStats.startSec))} – {formatDuration(Math.round(selectionStats.endSec))}{' '}
                          <span className="text-slate-400">({formatDuration(Math.round(selectionStats.durationSecs))})</span>
                        </span>
                      </div>
                      {selectionStats.distanceM !== null && (
                        <span className="font-mono font-bold text-white">
                          {formatDistance(selectionStats.distanceM, useImperial)}
                        </span>
                      )}
                      {selectionStats.gainM !== null && (
                        <span className="font-mono font-bold text-v-green">
                          +{formatElevation(selectionStats.gainM, useImperial)}
                          {selectionStats.lossM !== null && selectionStats.lossM >= 1 && (
                            <span className="text-slate-400"> / -{formatElevation(selectionStats.lossM, useImperial)}</span>
                          )}
                        </span>
                      )}
                      {selectionStats.gradePct !== null && (
                        <span className="font-mono font-bold text-v-green">
                          {selectionStats.gradePct >= 0 ? '' : '-'}
                          {Math.abs(selectionStats.gradePct).toFixed(1)}%
                        </span>
                      )}
                      {selectionStats.avgWatts !== null && (
                        <span className="font-mono font-bold text-[#FC5200]">
                          {Math.round(selectionStats.avgWatts)} W
                        </span>
                      )}
                      {selectionStats.avgHr !== null && (
                        <span className="font-mono font-bold text-v-coral">
                          {Math.round(selectionStats.avgHr)} {t('bpm')}
                        </span>
                      )}
                      {selectionStats.avgSpeed !== null && (
                        <span className="font-mono font-bold text-v-sky">
                          {(useImperial ? selectionStats.avgSpeed * 0.621371 : selectionStats.avgSpeed).toFixed(1)}{' '}
                          {useImperial ? 'mph' : 'km/h'}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={resetTimeRange}
                      className="px-3 py-1 rounded-full bg-[#FC5200]/15 hover:bg-[#FC5200]/25 text-[#FC5200] font-bold text-[11px] transition-colors cursor-pointer"
                    >
                      {t('Reset Zoom')}
                    </button>
                  </div>
                )}

                {/* Only a selection with a real GPS track can be saved and looked up elsewhere. */}
                {selectionStats && highlightedSegment && displaySeries?.latlng && selectedTimeRange !== focusRange && (
                  <SaveSectionBar activity={currentAct} points={highlightedSegment} useImperial={useImperial} />
                )}

                <div className="grid grid-cols-1">
                  {altitudeRows.length > 0 && (
                    <ActivityStreamChart
                      title={t('Altitude')}
                      unit="m"
                      color="#6DD58C"
                      gradientId="streamAltitude"
                      rows={altitudeRows}
                      icon={<Mountain className="w-4 h-4 text-v-green" />}
                      onHoverPoint={hoverStore.set}
                      onSelectRange={applyTimeRange}
                      onResetRange={resetTimeRange}
                    />
                  )}
                  {heartrateRows.length > 0 && (
                    <ActivityStreamChart
                      title={t('Heart Rate')}
                      unit="bpm"
                      color="#F28B82"
                      gradientId="streamHeartrate"
                      rows={heartrateRows}
                      icon={<Heart className="w-4 h-4 text-v-coral" />}
                      onHoverPoint={hoverStore.set}
                      onSelectRange={applyTimeRange}
                      onResetRange={resetTimeRange}
                    />
                  )}
                  {wattsRows.length > 0 && (
                    <ActivityStreamChart
                      title={t('Power')}
                      unit="W"
                      color="#FC5200"
                      gradientId="streamWatts"
                      rows={wattsRows}
                      icon={<Zap className="w-4 h-4 text-[#FC5200]" />}
                      footnote={t('Short dropout filter (≤ 10s): brief drops smoothed, extended stops remain at 0')}
                      onHoverPoint={hoverStore.set}
                      onSelectRange={applyTimeRange}
                      onResetRange={resetTimeRange}
                    />
                  )}
                  {cadenceRows.length > 0 && (
                    <ActivityStreamChart
                      title={t('Cadence')}
                      unit="rpm"
                      color="#A8C7FA"
                      gradientId="streamCadence"
                      rows={cadenceRows}
                      icon={<RotateCw className="w-4 h-4 text-v-primary" />}
                      footnote={t('Short dropout filter (≤ 10s): brief drops smoothed, extended stops remain at 0')}
                      onHoverPoint={hoverStore.set}
                      onSelectRange={applyTimeRange}
                      onResetRange={resetTimeRange}
                    />
                  )}
                  {speedRows.length > 0 && (
                    <ActivityStreamChart
                      title={t('Speed')}
                      unit={useImperial ? 'mph' : 'km/h'}
                      color="#38BDF8"
                      gradientId="streamSpeed"
                      rows={speedRows}
                      decimals={1}
                      icon={<Gauge className="w-4 h-4 text-v-sky" />}
                      onHoverPoint={hoverStore.set}
                      onSelectRange={applyTimeRange}
                      onResetRange={resetTimeRange}
                    />
                  )}
                  {wbalRows.length > 0 && criticalPower.status === 'ok' && (
                    <ActivityStreamChart
                      title={t('W′bal Reserve')}
                      unit="kJ"
                      color="#A855F7"
                      gradientId="streamWbal"
                      rows={wbalRows}
                      decimals={1}
                      icon={<BatteryLow className="w-4 h-4 text-v-purple" />}
                      highlight={{ color: '#FC5200', label: t('Below 25% reserve') }}
                      reference={{
                        y: (criticalPower.estimate.wPrimeJoules * WBAL_LOW_FRACTION) / 1000,
                        label: '25%',
                        color: '#FC5200',
                      }}
                      footnote={`Computed with CP ${criticalPower.estimate.cpWatts} W and W′ ${(
                        criticalPower.estimate.wPrimeJoules / 1000
                      ).toFixed(1)} kJ estimated from your Intervals.icu power curve.`}
                      onHoverPoint={hoverStore.set}
                      onSelectRange={applyTimeRange}
                      onResetRange={resetTimeRange}
                    />
                  )}
                </div>
              </section>
            )}

            {/* Aerobic decoupling: only rendered if available and valid */}
            {series && decoupling.status === 'ok' && (
              <section className="pt-6 border-t border-white/10 space-y-4">
                <div className="flex items-center gap-2">
                  <TrendingDown className="w-4 h-4 text-v-yellow" />
                  <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-yellow">
                    {t('Aerobic Decoupling')}
                  </h3>
                </div>

                <div className="flex items-end gap-3 flex-wrap">
                  <span
                    className="text-3xl sm:text-4xl font-black tabular-nums"
                    style={{
                      color:
                        decoupling.percent > DECOUPLING_THRESHOLD_PERCENT ? '#FC5200' : '#00E5A3',
                    }}
                  >
                    {decoupling.percent.toFixed(1)}%
                  </span>
                  <span className="text-[11px] text-slate-400 pb-1.5">
                    {t('over')} {formatDuration(Math.round(decoupling.durationSecs))} {t('with power & heart rate')}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  {[
                    { label: t('First half'), half: decoupling.first },
                    { label: t('Second half'), half: decoupling.second },
                  ].map((entry) => (
                    <div
                      key={t(entry.label)}
                      className="pl-4 border-l-2 border-white/15"
                    >
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">
                        {t(entry.label)}
                      </span>
                      <div className="flex items-center gap-4 text-xs">
                        <span className="text-white font-black text-base tabular-nums">
                          {Math.round(entry.half.watts)}{' '}
                          <span className="text-[11px] font-semibold text-slate-400">W</span>
                        </span>
                        <span className="text-v-coral font-black text-base tabular-nums">
                          {Math.round(entry.half.bpm)}{' '}
                          <span className="text-[11px] font-semibold text-slate-400">{t('bpm')}</span>
                        </span>
                        <span className="text-v-yellow font-bold font-mono">
                          {entry.half.ratio.toFixed(2)} {t('W/bpm')}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {decoupling.percent > DECOUPLING_THRESHOLD_PERCENT && (
                  <p className="text-xs text-[#FC5200] font-semibold pl-4 border-l-2 border-[#FC5200] py-1">
                    {t('Above 5%: heart rate drifted upward relative to power in the second half.')}
                  </p>
                )}

                <p className="text-[11px] text-slate-500">
                  {t('Power-to-heart-rate ratio comparison between the first and second half of the ride. Target: under 5%.')}
                </p>
              </section>
            )}

            {displaySeries && displaySeries.altitude && (
              <LazyMount minHeight={240}>
                <ClimbsSection
                  series={displaySeries}
                  latlng={fullLatlngSeries}
                  useImperial={useImperial}
                  onSelectRange={handleSelectClimbRange}
                />
              </LazyMount>
            )}
            {series?.watts && (
              <LazyMount minHeight={240}>
                <RidePowerCurveSection timeSecs={series.timeSecs} watts={series.watts} />
              </LazyMount>
            )}
            {displaySeries && smoothedWatts && displaySeries.heartrate && (
              <LazyMount minHeight={260}>
                <PowerHrSection timeSecs={displaySeries.timeSecs} watts={smoothedWatts} heartrate={displaySeries.heartrate} />
              </LazyMount>
            )}
            {displaySeries?.cadence && (
              <LazyMount minHeight={200}>
                <CadenceSection timeSecs={displaySeries.timeSecs} cadence={displaySeries.cadence} />
              </LazyMount>
            )}
            <WeatherSection activity={currentAct} useImperial={useImperial} />
          </div>
        </div>
      )}

      {/* Interval Repeats Table */}
      {currentAct.intervals && currentAct.intervals.length > 0 && (
        <section className="pt-6 border-t border-white/10 space-y-4">
          <button
            type="button"
            onClick={() => setIntervalsOpen((o) => !o)}
            aria-expanded={intervalsOpen}
            className="w-full flex items-center justify-between gap-2 text-left group"
          >
            <span className="flex items-center gap-2">
              <Repeat className="w-4 h-4 text-v-mint" />
              <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint">
                {t('Structured Intervals (')}{currentAct.intervals.length})
              </h3>
            </span>
            <span className="flex items-center gap-1.5 text-xs font-bold text-slate-400 group-hover:text-white transition-colors">
              <span className="hidden sm:inline">{intervalsOpen ? t('Collapse') : t('Expand')}</span>
              <ChevronDown className={`w-4 h-4 transition-transform ${intervalsOpen ? 'rotate-180 text-v-mint' : ''}`} />
            </span>
          </button>

          {intervalsOpen && (
          <div className="divide-y divide-white/10 text-xs overflow-x-auto animate-fadeIn">
            {currentAct.intervals.map((int, idx) => {
              const range = intervalRange(int.start_index, int.end_index);
              return (
              <button
                type="button"
                key={int.id || idx}
                disabled={!range}
                onClick={() => {
                  if (!range) return;
                  setSelectedTimeRange(range);
                  telemetryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                title={range ? t('Zoom the charts on this interval') : undefined}
                className="w-full py-3 flex items-center justify-between min-w-[360px] text-left enabled:hover:bg-white/[0.03] transition-colors"
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-black tracking-wide ${
                      int.type === 'RECOVERY'
                        ? 'bg-white/5 text-slate-400'
                        : 'bg-v-mint/15 text-v-mint'
                    }`}
                  >
                    {int.label || int.type || `Interval ${idx + 1}`}
                  </span>
                  <span className="text-white font-bold text-sm tabular-nums">
                    {formatDuration(int.moving_time || int.elapsed_time || 0)}
                  </span>
                </div>

                <div className="flex items-center gap-5 text-right">
                  {int.average_watts && (
                    <div>
                      <span className="font-black text-white text-sm tabular-nums">{Math.round(int.average_watts)}W</span>
                      <span className="text-[10px] text-slate-400 block">{t('Avg Power')}</span>
                    </div>
                  )}
                  {int.average_heartrate && (
                    <div>
                      <span className="font-black text-red-400 text-sm tabular-nums">{Math.round(int.average_heartrate)} {t('bpm')}</span>
                      <span className="text-[10px] text-slate-400 block">{t('Avg HR')}</span>
                    </div>
                  )}
                </div>
              </button>
              );
            })}
          </div>
          )}
        </section>
      )}

      {/* Athlete Notes & Feelings */}
      {(currentAct.description || currentAct.rpe || currentAct.feel) && (
        <section className="pt-6 border-t border-white/10 space-y-4">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-slate-400" />
            <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">
              {t('Athlete Notes & Perceived Exertion')}
            </h3>
          </div>

          {currentAct.description && (
            <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap pl-4 border-l-2 border-white/15 py-1 max-w-3xl">
              {currentAct.description}
            </p>
          )}

          <div className="flex items-center gap-8 pt-1 text-xs">
            {currentAct.rpe && (
              <div className="pl-3.5 border-l-2 border-white/20">
                <span className="text-slate-400 uppercase font-bold text-[10px] tracking-widest block mb-0.5">{t('Perceived Exertion (RPE)')}</span>
                <span className="text-white font-black text-base">{currentAct.rpe} / 10</span>
              </div>
            )}
            {currentAct.feel && (
              <div className="pl-3.5 border-l-2 border-v-mint/70">
                <span className="text-slate-400 uppercase font-bold text-[10px] tracking-widest block mb-0.5">{t('Feel')}</span>
                <span className="text-v-mint font-bold text-base">
                  {currentAct.feel === 5 ? t('Great') : currentAct.feel === 4 ? t('Good') : t('Normal')}
                </span>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
