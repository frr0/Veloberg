import type { ActivitySeries } from './activityAnalysis';
import { distanceMeters } from './sectionMatching';

/**
 * GPS position of every sample: the `latlng` stream when it is aligned 1:1,
 * otherwise the route spread evenly over the time (summary polyline only).
 */
export function latlngPerSample(
  displaySeries: Pick<ActivitySeries, 'timeSecs' | 'latlng'> | null,
  route: [number, number][]
): ([number, number] | null)[] | null {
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
}

/**
 * An Intervals.icu interval (sample indices of the original streams) as a time
 * range of the charts, whose time axis skips the stops.
 */
export function intervalTimeRange(
  displaySeries: Pick<ActivitySeries, 'timeSecs' | 'sourceIndex'> | null,
  startIndex?: number,
  endIndex?: number
): [number, number] | null {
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
}

/** The samples inside a selected time range; the whole ride when nothing (or almost nothing) is selected. */
export interface ZoomSlice {
  startIdx: number;
  endIdx: number;
  isZoomed: boolean;
}

export function zoomSliceFor(times: number[] | undefined, range: [number, number] | null): ZoomSlice | null {
  if (!times || times.length === 0) return null;
  if (!range) {
    return { startIdx: 0, endIdx: times.length - 1, isZoomed: false };
  }
  const [startT, endT] = range;
  let startIdx = 0;
  while (startIdx < times.length - 1 && times[startIdx] < startT) startIdx++;
  let endIdx = times.length - 1;
  while (endIdx > startIdx && times[endIdx] > endT) endIdx--;
  if (endIdx - startIdx < 1) {
    return { startIdx: 0, endIdx: times.length - 1, isZoomed: false };
  }
  return { startIdx, endIdx, isZoomed: true };
}

/**
 * Summary of the selected stretch: duration, distance (GPS, else average
 * speed), climbing and descent ignoring altimeter noise under 2 m, average
 * grade, power, heart rate and speed.
 */
export function selectionStatsFor(
  zoomSlice: ZoomSlice | null,
  displaySeries: Pick<ActivitySeries, 'altitude' | 'heartrate' | 'speed'> | null,
  activeTimeSecs: number[],
  smoothedWatts: (number | null)[] | null,
  latlng: ([number, number] | null)[] | null
) {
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
  if (latlng) {
    let sum = 0;
    let prev: [number, number] | null = null;
    for (let i = startIdx; i <= endIdx; i++) {
      const p = latlng[i];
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
}
