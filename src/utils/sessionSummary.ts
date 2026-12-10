import type { SessionSummary, SessionWbal, TelemetryData, TelemetrySample } from '../types';

/** What the Ride Studio knows when a session ends. */
export interface SessionSummaryInput {
  samples: TelemetrySample[];
  startTime: Date;
  endTime: Date;
  /** Seconds the session timer ran (pauses excluded). */
  sessionSeconds: number;
  /** The last live values: fallbacks for the averages, and the totals. */
  telemetry: Pick<
    TelemetryData,
    'power' | 'cadence' | 'heartRate' | 'distanceMeters' | 'speedKmh' | 'workKj' | 'calories'
  >;
  /** Power once per second, for normalized power. */
  power30sHistory: number[];
  /** The rider's FTP; null when unknown (no intensity or TSS then). */
  knownFtp: number | null;
  wbal: SessionWbal | null;
  virtualWorld: SessionSummary['virtualWorld'];
}

/** The summary of a Ride Studio session, as shown at the end and saved. */
export function buildSessionSummary({
  samples,
  startTime,
  endTime,
  sessionSeconds,
  telemetry,
  power30sHistory,
  knownFtp,
  wbal,
  virtualWorld,
}: SessionSummaryInput): SessionSummary {
  const totalTimerTime = Math.max(sessionSeconds, samples.length);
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
  const history = power30sHistory;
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
    wbal,
    virtualWorld,
    samples,
  };
}
