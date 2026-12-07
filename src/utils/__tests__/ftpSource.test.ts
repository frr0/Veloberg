import { describe, expect, it } from 'vitest';
import { DEFAULT_FTP_PREFS, estimateFtp, ftpFromTestSession, ftpPrefsRecord, readFtpPrefs, resolveFtp } from '../ftpSource';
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
    expect(readFtpPrefs({ ftp_source: 'manual', manual_ftp: 262.4 })).toEqual({ source: 'manual', manualFtp: 262, test: null });
    expect(readFtpPrefs({ ftp_source: 'veloberg', manual_ftp: 5000 })).toEqual({ source: 'veloberg', manualFtp: null, test: null });
  });

  it('writes what it reads', () => {
    const prefs = { source: 'manual' as const, manualFtp: 240, test: { kind: '20min' as const, watts: 170, effortWatts: 179, date: '2026-12-10T18:00:00.000Z' } };
    expect(readFtpPrefs(ftpPrefsRecord(prefs))).toEqual(prefs);
  });
});

describe('estimateFtp', () => {
  it('takes 95% of the best 20 minutes of the two curves', () => {
    const recent = series('42d', [[60, 400], [1200, 260], [3600, 220]]);
    const season = series('s0', [[60, 420], [1200, 280], [3600, 230]]);
    expect(estimateFtp(curve(recent, season))).toEqual({ watts: 266, twentyMinWatts: 280, curve: 'season', activityId: null });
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

describe('20-minute FTP test', () => {
  const session = (secs: number, watts: (k: number) => number) =>
    Array.from({ length: secs }, (_, k) => ({ elapsedSeconds: k, power: watts(k) }));

  it('takes 95% of the best 20 minutes of the session', () => {
    // 10 minutes easy, 20 minutes at 180 W, 10 minutes easy.
    const result = ftpFromTestSession(session(2400, (k) => (k >= 600 && k < 1800 ? 180 : 100)));
    expect(result).toEqual({ kind: '20min', watts: 171, effortWatts: 180 });
  });

  it('gives nothing for a session shorter than 20 minutes', () => {
    expect(ftpFromTestSession(session(1100, () => 250))).toBeNull();
  });

  it('takes 75% of the best minute of a ramp test', () => {
    // 1-minute steps of +12 W from 100 W; the last one held is 256 W, with a final push to 260 W.
    const result = ftpFromTestSession(session(14 * 60, (k) => 100 + Math.floor(k / 60) * 12 + (k >= 13 * 60 ? 4 : 0)), 'ramp');
    expect(result).toEqual({ kind: 'ramp', watts: 195, effortWatts: 260 });
  });

  const withTest = (date: string) => ({ source: 'veloberg' as const, manualFtp: null, test: { kind: '20min' as const, watts: 150, effortWatts: 158, date } });
  const effortOn = (activityId: string) =>
    curve(null, { id: 's0', label: 's0', samples: [{ secs: 1200, watts: 168, wkg: null, activityId }, { secs: 1800, watts: 160, wkg: null, activityId }] });
  const days: Record<string, string> = { old: '2026-11-02T10:00:00', later: '2026-12-20T10:00:00' };

  it('lowers the Veloberg FTP below the imported one', () => {
    const resolved = resolveFtp(withTest('2026-12-10T18:00:00Z'), 186, effortOn('old'), (id) => days[id]);
    expect(resolved).toMatchObject({ watts: 150, used: 'veloberg', fromTest: true, estimateBelowImported: false });
  });

  it('is raised only by a ride after the test that beats it', () => {
    const resolved = resolveFtp(withTest('2026-12-10T18:00:00Z'), 186, effortOn('later'), (id) => days[id]);
    expect(resolved).toMatchObject({ watts: 160, used: 'veloberg', fromTest: false });
  });

  it('does not change the other sources', () => {
    const prefs = { ...withTest('2026-12-10T18:00:00Z'), source: 'imported' as const };
    expect(resolveFtp(prefs, 186, effortOn('old'))).toMatchObject({ watts: 186, used: 'imported', fromTest: false });
  });
});
