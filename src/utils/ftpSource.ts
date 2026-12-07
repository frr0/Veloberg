/**
 * Where the FTP used by the app comes from, chosen by the athlete in the profile:
 *
 * - `imported`: the FTP of the connected service (Intervals.icu, or Strava);
 * - `manual`: a value the athlete types and that nothing overwrites;
 * - `veloberg`: estimated by Veloberg from the power curve of the rides, and
 *   updated on its own when a ride beats it. It never goes below the imported
 *   FTP: rides at an easy pace say nothing about the threshold.
 *
 * Pure functions: no React, no storage.
 */
import { powerAtSecs } from '../services/intervals/api';
import type { PowerCurveData, PowerCurveSeries } from '../types/intervals';

export type FtpSource = 'imported' | 'manual' | 'veloberg';

export interface FtpPrefs {
  source: FtpSource;
  /** The typed FTP, kept also while another source is in use. */
  manualFtp: number | null;
}

export const DEFAULT_FTP_PREFS: FtpPrefs = { source: 'imported', manualFtp: null };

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
  return { source, manualFtp: validFtp(raw.manual_ftp) };
}

/** The keys written to the account or the device for `prefs`. */
export function ftpPrefsRecord(prefs: FtpPrefs): { ftp_source: FtpSource; manual_ftp: number | null } {
  return { ftp_source: prefs.source, manual_ftp: validFtp(prefs.manualFtp) };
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
}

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
  return { watts: Math.round(twentyMinWatts * FTP_TEST_FACTOR), twentyMinWatts: Math.round(twentyMinWatts), curve: useRecent ? 'recent' : 'season' };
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
}

/**
 * The FTP of the chosen source; when that source has no value, the imported one.
 * Veloberg's estimate replaces the imported FTP only when it is higher.
 */
export function resolveFtp(prefs: FtpPrefs, importedFtp: number | null | undefined, curve: PowerCurveData): ResolvedFtp {
  const imported = typeof importedFtp === 'number' && importedFtp > 0 ? Math.round(importedFtp) : null;
  const estimate = estimateFtp(curve);
  const estimateBelowImported =
    prefs.source === 'veloberg' && estimate !== null && imported !== null && estimate.watts <= imported;
  const chosenValue =
    prefs.source === 'manual'
      ? validFtp(prefs.manualFtp)
      : prefs.source === 'veloberg'
      ? estimateBelowImported
        ? null
        : estimate?.watts ?? null
      : imported;
  const base = { chosen: prefs.source, imported, estimate, estimateBelowImported };
  if (chosenValue !== null) return { ...base, watts: chosenValue, used: prefs.source };
  return { ...base, watts: imported, used: imported !== null ? 'imported' : null };
}
