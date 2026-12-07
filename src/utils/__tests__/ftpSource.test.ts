import { describe, expect, it } from 'vitest';
import { DEFAULT_FTP_PREFS, estimateFtp, ftpPrefsRecord, readFtpPrefs, resolveFtp } from '../ftpSource';
import type { PowerCurveData, PowerCurveSeries } from '../../types/intervals';

const series = (id: string, points: [number, number][]): PowerCurveSeries => ({
  id,
  label: id,
  samples: points.map(([secs, watts]) => ({ secs, watts, wkg: null })),
});

const curve = (recent: PowerCurveSeries | null, season: PowerCurveSeries | null, simulated = false): PowerCurveData => ({
  recent,
  season,
  weightKg: null,
  simulated,
  error: null,
});

describe('readFtpPrefs', () => {
  it('defaults to the imported FTP', () => {
    expect(readFtpPrefs(null)).toEqual(DEFAULT_FTP_PREFS);
    expect(readFtpPrefs({ ftp_source: 'nonsense', manual_ftp: 'x' })).toEqual(DEFAULT_FTP_PREFS);
  });

  it('reads a saved choice and drops a typed FTP out of range', () => {
    expect(readFtpPrefs({ ftp_source: 'manual', manual_ftp: 262.4 })).toEqual({ source: 'manual', manualFtp: 262 });
    expect(readFtpPrefs({ ftp_source: 'veloberg', manual_ftp: 5000 })).toEqual({ source: 'veloberg', manualFtp: null });
  });

  it('writes what it reads', () => {
    const prefs = { source: 'manual' as const, manualFtp: 240 };
    expect(readFtpPrefs(ftpPrefsRecord(prefs))).toEqual(prefs);
  });
});

describe('estimateFtp', () => {
  it('takes 95% of the best 20 minutes of the two curves', () => {
    const recent = series('42d', [[60, 400], [1200, 260], [3600, 220]]);
    const season = series('s0', [[60, 420], [1200, 280], [3600, 230]]);
    expect(estimateFtp(curve(recent, season))).toEqual({ watts: 266, twentyMinWatts: 280, curve: 'season' });
  });

  it('reads between two samples when 20 minutes is not one of them', () => {
    const recent = series('42d', [[600, 300], [2400, 240]]);
    const estimate = estimateFtp(curve(recent, null));
    expect(estimate?.curve).toBe('recent');
    expect(estimate?.twentyMinWatts).toBeGreaterThan(240);
    expect(estimate?.twentyMinWatts).toBeLessThan(300);
  });

  it('gives nothing without a 20-minute effort, or for the demo', () => {
    expect(estimateFtp(curve(series('42d', [[60, 400], [300, 320]]), null))).toBeNull();
    expect(estimateFtp(curve(null, null))).toBeNull();
    expect(estimateFtp(curve(series('42d', [[1200, 260]]), null, true))).toBeNull();
  });
});

describe('resolveFtp', () => {
  const withEffort = curve(series('42d', [[1200, 300], [1800, 280]]), null);

  it('uses the chosen source', () => {
    expect(resolveFtp({ source: 'imported', manualFtp: 200 }, 250, withEffort)).toMatchObject({ watts: 250, used: 'imported' });
    expect(resolveFtp({ source: 'manual', manualFtp: 200 }, 250, withEffort)).toMatchObject({ watts: 200, used: 'manual' });
    expect(resolveFtp({ source: 'veloberg', manualFtp: 200 }, 250, withEffort)).toMatchObject({ watts: 285, used: 'veloberg' });
  });

  it('keeps the imported FTP while the estimate is not above it', () => {
    expect(resolveFtp({ source: 'veloberg', manualFtp: null }, 290, withEffort)).toMatchObject({
      watts: 290,
      used: 'imported',
      estimateBelowImported: true,
      estimate: { watts: 285 },
    });
    expect(resolveFtp({ source: 'veloberg', manualFtp: null }, null, withEffort)).toMatchObject({
      watts: 285,
      used: 'veloberg',
      estimateBelowImported: false,
    });
  });

  it('falls back to the imported FTP when the chosen source has none', () => {
    expect(resolveFtp({ source: 'veloberg', manualFtp: null }, 250, curve(null, null))).toMatchObject({
      watts: 250,
      chosen: 'veloberg',
      used: 'imported',
    });
    expect(resolveFtp({ source: 'manual', manualFtp: null }, null, curve(null, null))).toMatchObject({ watts: null, used: null });
  });
});
