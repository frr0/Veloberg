/**
 * The summary of an activity of a Strava archive, computed from its recorded
 * streams: the archive is the rider's own data, so its activities are kept in
 * Veloberg as rows of their own, not only as streams of Strava API rows.
 */
import type { Activity } from '../../types/intervals';
import type { ActivityStream } from '../intervals/api';
import { toWallClockString } from '../../utils/activityTime';
import { normalizedPower } from '../../utils/trainingStats';

/** Samples further apart than this are a pause: they count neither as moving time nor as power. */
const PAUSE_SECS = 10;
/** Below this speed (m/s) a sample with speed counts as stopped. */
const STOPPED_SPEED = 0.5;
/** Altitude changes smaller than this are noise, not climbing. */
const ELEVATION_NOISE_M = 2;

const numbers = (stream: ActivityStream | undefined): (number | null)[] =>
  stream?.data ? stream.data.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)) : [];

const round = (value: number, digits = 0) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

function positives(values: (number | null)[]): number[] {
  return values.filter((v): v is number => v !== null && v > 0);
}

const largest = (values: number[]) => values.reduce((a, b) => (b > a ? b : a), 0);

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined);

/**
 * Climbing with a dead band both ways, so GPS and barometer jitter does not
 * add up: the reference moves up after a rise, and down only after a drop, of
 * at least ELEVATION_NOISE_M.
 */
export function elevationGain(altitude: (number | null)[]): number {
  let gain = 0;
  let base: number | null = null;
  for (const alt of altitude) {
    if (alt === null) continue;
    if (base === null || base - alt >= ELEVATION_NOISE_M) {
      base = alt;
    } else if (alt - base >= ELEVATION_NOISE_M) {
      gain += alt - base;
      base = alt;
    }
  }
  return gain;
}

/**
 * The activity type, from the sport the file names (FIT `cycling`, GPX
 * `cycling`, TCX `Biking`...) or else the type in `activities.csv`, which
 * follows the language of the Strava account. Unknown sports are not taken
 * for rides, so they stay out of the cycling figures.
 */
export function archiveActivityType(sport?: string, subSport?: string, csvType?: string): string {
  const s = `${sport ?? ''} ${csvType ?? ''}`.toLowerCase();
  const sub = (subSport ?? '').toLowerCase();
  if (/cycl|bik|ride|bici|vélo|velo|rad/.test(s)) {
    return /virtual|indoor|trainer/.test(`${sub} ${s}`) ? 'VirtualRide' : 'Ride';
  }
  if (/run|corsa|lauf|course/.test(s)) return 'Run';
  if (/swim|nuoto|schwimm|natation/.test(s)) return 'Swim';
  if (/walk|hik|cammin|escurs|wander|marche|randonn/.test(s)) return 'Walk';
  return 'Workout';
}

/** At most this many points of the route are kept on the row, for lists and maps. */
const ROUTE_POINTS = 500;

export interface ArchiveSummaryInput {
  /** External id the row gets: the Strava activity id. */
  id: string;
  /** Start of the recording, epoch ms (UTC). */
  startMs: number;
  /**
   * Offset from UTC (minutes) where the ride happened. The archive files mostly
   * hold UTC only, so it defaults to the offset of the device importing them:
   * a ride recorded in another time zone shows that device's wall-clock time.
   */
  utcOffsetMinutes?: number;
  streams: ActivityStream[];
  name?: string;
  type?: string;
}

/**
 * The activity as Veloberg stores it, from the streams of its recording. Load
 * and intensity are left out: they depend on the FTP, and the app computes
 * them from the power like for any other ride without them.
 */
export function activityFromArchiveStreams({ id, startMs, utcOffsetMinutes, streams, name, type }: ArchiveSummaryInput): Activity {
  const byType = new Map(streams.map((s) => [s.type, s]));
  const time = numbers(byType.get('time')).map((t) => t ?? 0);
  const distance = numbers(byType.get('distance'));
  const speed = numbers(byType.get('velocity_smooth'));
  const watts = numbers(byType.get('watts'));
  const heartrate = positives(numbers(byType.get('heartrate')));
  const cadence = positives(numbers(byType.get('cadence')));
  const latlng = (byType.get('latlng')?.data ?? []).filter(
    (p): p is [number, number] => Array.isArray(p) && p.length === 2
  );

  const elapsed = time.length > 0 ? time[time.length - 1] - time[0] : 0;

  // Moving time: gaps up to PAUSE_SECS ending on a sample that is not stopped
  // (a sample without speed counts as moving).
  // Power time: the same gaps, a pause counts as one second, so stops do not
  // enter normalized power as long stretches of 0 W.
  let moving = 0;
  const powerTimes: number[] = [];
  const powerValues: (number | null)[] = [];
  let powerClock = 0;
  for (let i = 0; i < time.length; i++) {
    const gap = i > 0 ? time[i] - time[i - 1] : 0;
    const v = speed[i];
    const stopped = v !== null && v !== undefined && v < STOPPED_SPEED;
    if (gap > 0 && gap <= PAUSE_SECS && !stopped) moving += gap;
    if (watts[i] !== null && watts[i] !== undefined) {
      if (powerTimes.length > 0) powerClock += gap > PAUSE_SECS ? 1 : Math.max(0, gap);
      powerTimes.push(powerClock);
      powerValues.push(watts[i]);
    }
  }

  const totalDistance = distance.reduce<number>((max, d) => (d !== null && d > max ? d : max), 0);
  const recordedPower = powerValues.filter((w): w is number => w !== null);
  const anyPower = recordedPower.some((w) => w > 0);
  const averageWatts = anyPower ? mean(recordedPower) : undefined;
  const np = anyPower ? normalizedPower(powerTimes, powerValues) : null;
  const maxSpeed = largest(positives(speed));
  const averageHr = mean(heartrate);
  const averageCadence = mean(cadence);
  const indoor = latlng.length === 0;

  return {
    id,
    name: name?.trim().slice(0, 200) || 'Strava',
    type: type || 'Ride',
    start_date_local: toWallClockString(new Date(startMs), utcOffsetMinutes),
    distance: totalDistance > 0 ? round(totalDistance, 1) : undefined,
    moving_time: moving > 0 ? Math.round(moving) : elapsed > 0 ? Math.round(elapsed) : undefined,
    elapsed_time: elapsed > 0 ? Math.round(elapsed) : undefined,
    total_elevation_gain: byType.has('altitude') ? Math.round(elevationGain(numbers(byType.get('altitude')))) : undefined,
    average_speed: totalDistance > 0 && moving > 0 ? round(totalDistance / moving, 2) : undefined,
    max_speed: maxSpeed > 0 ? round(maxSpeed, 2) : undefined,
    average_heartrate: averageHr !== undefined ? Math.round(averageHr) : undefined,
    max_heartrate: heartrate.length ? Math.round(largest(heartrate)) : undefined,
    average_watts: averageWatts !== undefined && averageWatts > 0 ? Math.round(averageWatts) : undefined,
    weighted_average_watts: np !== null && np > 0 ? Math.round(np) : undefined,
    icu_average_cadence: averageCadence !== undefined ? Math.round(averageCadence) : undefined,
    icu_latlng: latlng.length > 1 ? latlng.filter((_, i) => i % Math.ceil(latlng.length / ROUTE_POINTS) === 0) : undefined,
    start_latlng: latlng[0],
    end_latlng: latlng[latlng.length - 1],
    indoor,
    trainer: indoor,
  };
}
