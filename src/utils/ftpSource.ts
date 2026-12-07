/**
 * Where the FTP used by the app comes from, chosen by the athlete in the profile:
 *
 * - `imported`: the FTP of the connected service (Intervals.icu, or Strava);
 * - `manual`: a value the athlete types and that nothing overwrites;
 * - `veloberg`: estimated by Veloberg from the power curve of the rides, and
 *   updated on its own when a ride beats it. It never goes below the imported
 *   FTP: rides at an easy pace say nothing about the threshold. An FTP test
 *   done in the Ride Studio (20 minutes, or ramp) is the exception: its result
 *   becomes the FTP, lower too, and only a later ride that beats it raises it again.
 *
 * Pure functions: no React, no storage.
 */
import { powerAtSecs } from '../services/intervals/api';
import type { PowerCurveData, PowerCurveSeries } from '../types/intervals';

export type FtpSource = 'imported' | 'manual' | 'veloberg';

export type FtpTestKind = '20min' | 'ramp';

/** The last FTP test done in the Ride Studio. */
export interface FtpTest {
  kind: FtpTestKind;
  /** The FTP it gives: 95% of the best 20 minutes, or 75% of the best minute of a ramp. */
  watts: number;
  /** The effort it is read from: the best 20 minutes, or the best minute. */
  effortWatts: number;
  /** When it was done (ISO). */
  date: string;
}

/** Share of the best minute of a ramp test taken as FTP. */
export const RAMP_TEST_FACTOR = 0.75;
const RAMP_TEST_SECS = 60;

export interface FtpPrefs {
  source: FtpSource;
  /** The typed FTP, kept also while another source is in use. */
  manualFtp: number | null;
  /** Left out when saving a choice: the saved test stays as it is. */
  test?: FtpTest | null;
}

export const DEFAULT_FTP_PREFS: FtpPrefs = { source: 'imported', manualFtp: null, test: null };

/** Range accepted for a typed FTP, in watts (the settings field uses the same). */
export const FTP_LIMITS = { min: 50, max: 600 } as const;

const FTP_SOURCES: readonly FtpSource[] = ['imported', 'manual', 'veloberg'];

const validFtp = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= FTP_LIMITS.min && value <= FTP_LIMITS.max
    ? Math.round(value)
    : null;

/** The FTP choice saved in the account (`profiles.rider_settings`) or on the device. */
export function readFtpPrefs(stored: unknown): FtpPrefs {
  if (!stored || typeof stored !== 'object') return DEFAULT_FTP_PREFS;
  const raw = stored as Record<string, unknown>;
  const source = FTP_SOURCES.includes(raw.ftp_source as FtpSource) ? (raw.ftp_source as FtpSource) : 'imported';
  return { source, manualFtp: validFtp(raw.manual_ftp), test: readFtpTest(raw.ftp_test) };
}

function readFtpTest(stored: unknown): FtpTest | null {
  if (!stored || typeof stored !== 'object') return null;
  const raw = stored as Record<string, unknown>;
  const watts = validFtp(raw.watts);
  const date = typeof raw.date === 'string' && Number.isFinite(Date.parse(raw.date)) ? raw.date : null;
  if (watts === null || date === null) return null;
  const kind: FtpTestKind = raw.kind === 'ramp' ? 'ramp' : '20min';
  const effort = typeof raw.effortWatts === 'number' && raw.effortWatts > 0 ? Math.round(raw.effortWatts) : watts;
  return { kind, watts, effortWatts: effort, date };
}

/** The keys written to the account or the device for `prefs`. */
export function ftpPrefsRecord(prefs: FtpPrefs): { ftp_source: FtpSource; manual_ftp: number | null; ftp_test: FtpTest | null } {
  return { ftp_source: prefs.source, manual_ftp: validFtp(prefs.manualFtp), ftp_test: readFtpTest(prefs.test) };
}

/** Duration of the test effort the estimate reads, in seconds. */
export const FTP_TEST_SECS = 1200;
/** Share of the best 20-minute power taken as FTP (Allen & Coggan's 20-minute test). */
export const FTP_TEST_FACTOR = 0.95;

export interface FtpEstimate {
  watts: number;
  /** Best 20-minute power the estimate comes from. */
  twentyMinWatts: number;
  /** Which curve held that best: the last 42 days or the season. */
  curve: 'recent' | 'season';
  /** The activity that set that best, when the curve says it. */
  activityId?: string | null;
}

/**
 * Best average power over `windowSecs` of a session, in watts; null when the
 * session is shorter. Samples are about one a second; a gap of more than 3
 * seconds (a pause) counts as 0 W.
 */
function bestAverage(samples: { elapsedSeconds: number; power: number }[], windowSecs: number): number | null {
  if (samples.length === 0) return null;
  const perSecond: number[] = [];
  let lastSec = -1;
  let lastPower = 0;
  for (const s of samples) {
    const sec = Math.floor(s.elapsedSeconds);
    if (sec <= lastSec) {
      perSecond[sec] = Math.max(0, s.power || 0);
      continue;
    }
    for (let k = lastSec + 1; k < sec; k++) perSecond[k] = sec - lastSec <= 3 ? lastPower : 0;
    perSecond[sec] = Math.max(0, s.power || 0);
    lastSec = sec;
    lastPower = perSecond[sec];
  }
  if (perSecond.length < windowSecs) return null;
  let sum = 0;
  for (let k = 0; k < windowSecs; k++) sum += perSecond[k] || 0;
  let best = sum;
  for (let k = windowSecs; k < perSecond.length; k++) {
    sum += (perSecond[k] || 0) - (perSecond[k - windowSecs] || 0);
    if (sum > best) best = sum;
  }
  return best / windowSecs;
}

/**
 * The FTP of a test session: 95% of the best 20 minutes, or for a ramp test
 * 75% of the best minute (the last step held). null when the session is too
 * short for the test or the result is out of range.
 */
export function ftpFromTestSession(
  samples: { elapsedSeconds: number; power: number }[],
  kind: FtpTestKind = '20min'
): { kind: FtpTestKind; watts: number; effortWatts: number } | null {
  const effort = bestAverage(samples, kind === 'ramp' ? RAMP_TEST_SECS : FTP_TEST_SECS);
  if (effort === null) return null;
  const watts = Math.round(effort * (kind === 'ramp' ? RAMP_TEST_FACTOR : FTP_TEST_FACTOR));
  return watts >= FTP_LIMITS.min && watts <= FTP_LIMITS.max ? { kind, watts, effortWatts: Math.round(effort) } : null;
}

/** The activity that set the best 20 minutes of a curve, when it says it. */
const twentyMinuteActivity = (series: PowerCurveSeries | null): string | null =>
  series?.samples.find((s) => s.secs >= FTP_TEST_SECS)?.activityId ?? null;

/** Best 20-minute power of a curve, in watts; null when the curve stops before 20 minutes. */
export const bestTwentyMinutes = (series: PowerCurveSeries | null): number | null => {
  const samples = series?.samples;
  if (!samples || samples.length === 0) return null;
  // A curve that stops before 20 minutes says nothing about a 20-minute effort.
  if (samples[samples.length - 1].secs < FTP_TEST_SECS) return null;
  const reading = powerAtSecs(samples, FTP_TEST_SECS);
  return reading && reading.watts > 0 ? reading.watts : null;
};

/**
 * FTP estimated from the power curve: 95% of the best 20-minute power of the
 * last 42 days or of the season, whichever is higher, so an easy month does
 * not pull it down and the turn of the year does not reset it. null without a
 * 20-minute effort on either curve, or for simulated (demo) curves.
 */
export function estimateFtp(curve: PowerCurveData): FtpEstimate | null {
  if (curve.simulated) return null;
  const recent = bestTwentyMinutes(curve.recent);
  const season = bestTwentyMinutes(curve.season);
  if (recent === null && season === null) return null;
  const useRecent = recent !== null && (season === null || recent >= season);
  const twentyMinWatts = (useRecent ? recent : season) as number;
  return {
    watts: Math.round(twentyMinWatts * FTP_TEST_FACTOR),
    twentyMinWatts: Math.round(twentyMinWatts),
    curve: useRecent ? 'recent' : 'season',
    activityId: twentyMinuteActivity(useRecent ? curve.recent : curve.season),
  };
}

export interface ResolvedFtp {
  /** FTP the app uses; null when no source has one. */
  watts: number | null;
  /** The source chosen in the profile. */
  chosen: FtpSource;
  /** The source the value comes from: the chosen one, or `imported` when the chosen one has no value yet. */
  used: FtpSource | null;
  imported: number | null;
  estimate: FtpEstimate | null;
  /** Veloberg chosen, but its estimate is not above the imported FTP, which stays in use. */
  estimateBelowImported: boolean;
  /** The last 20-minute test, and whether the Veloberg FTP is its result. */
  test: FtpTest | null;
  fromTest: boolean;
}

/**
 * The FTP of the chosen source; when that source has no value, the imported one.
 * Veloberg's estimate replaces the imported FTP only when it is higher. After a
 * 20-minute test, Veloberg's FTP is the test result, lower too, until a ride
 * done after the test beats it. `activityDate` gives the day of an activity id.
 */
export function resolveFtp(
  prefs: FtpPrefs,
  importedFtp: number | null | undefined,
  curve: PowerCurveData,
  activityDate?: (id: string) => string | null | undefined
): ResolvedFtp {
  const imported = typeof importedFtp === 'number' && importedFtp > 0 ? Math.round(importedFtp) : null;
  const estimate = estimateFtp(curve);
  const test = readFtpTest(prefs.test);
  const testDay = test?.date.slice(0, 10) ?? null;
  const bestDay = estimate?.activityId ? activityDate?.(estimate.activityId)?.slice(0, 10) ?? null : null;
  // A ride after the test that beats it: the test day itself is the test.
  const beatsTest = test !== null && estimate !== null && estimate.watts > test.watts && bestDay !== null && testDay !== null && bestDay > testDay;
  const fromTest = prefs.source === 'veloberg' && test !== null && !beatsTest;
  const estimateBelowImported =
    prefs.source === 'veloberg' && test === null && estimate !== null && imported !== null && estimate.watts <= imported;
  const chosenValue =
    prefs.source === 'manual'
      ? validFtp(prefs.manualFtp)
      : prefs.source === 'veloberg'
      ? test !== null
        ? fromTest
          ? test.watts
          : estimate?.watts ?? test.watts
        : estimateBelowImported
        ? null
        : estimate?.watts ?? null
      : imported;
  const base = { chosen: prefs.source, imported, estimate, estimateBelowImported, test, fromTest };
  if (chosenValue !== null) return { ...base, watts: chosenValue, used: prefs.source };
  return { ...base, watts: imported, used: imported !== null ? 'imported' : null };
}
