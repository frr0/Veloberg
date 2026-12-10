import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Activity } from '../../types/intervals';
import { parseFitFileToActivity } from '../../services/fit/fitParser';

/**
 * Real rides recorded by bike computers, anonymised before being committed:
 * the GPS track is moved by a fixed offset and cut in the first and last
 * kilometre, and the user profile, device info and serial numbers are removed.
 * Everything else (records, laps, sessions, events) is as the device wrote it.
 *
 * Expected values are the session fields of each file as decoded by the Garmin
 * FIT SDK (@garmin/fitsdk Decoder), checked against the original files before
 * anonymising; times are rounded to whole seconds as the parser does.
 *
 * - road-power-hr.fit: 5 h road ride, power and heart rate in the records, but a
 *   session with totals only (exported by a third-party tool).
 * - road-no-power.fit: 2 h 20 road ride from a computer with speed and cadence
 *   sensors, no power meter and no heart-rate strap.
 * - two-sessions.fit: the same computer wrote the session twice, a few seconds
 *   apart, after the ride was saved.
 */
async function parse(name: string): Promise<Activity> {
  const bytes = readFileSync(resolve(__dirname, 'fixtures/fit', name));
  return parseFitFileToActivity(new File([bytes], name));
}

function expectTrack(activity: Activity) {
  const track = activity.icu_latlng as [number, number][];
  expect(track.length).toBeGreaterThan(300);
  expect(track.length).toBeLessThanOrEqual(501);
  for (const [lat, lng] of track) {
    expect(Math.abs(lat)).toBeLessThanOrEqual(90);
    expect(Math.abs(lng)).toBeLessThanOrEqual(180);
  }
  expect(activity.start_latlng).toEqual(track[0]);
  expect(activity.end_latlng).toEqual(track[track.length - 1]);
}

describe('parseFitFileToActivity on real files', () => {
  it('reads a long outdoor ride whose session has only totals', async () => {
    const a = await parse('road-power-hr.fit');
    expect(a).toMatchObject({
      id: 'fit_road-power-hr_fit_1789657668000',
      type: 'Ride',
      distance: 90968.2,
      moving_time: 18983,
      elapsed_time: 40016,
      indoor: false,
      trainer: false,
    });
    // Not in the session: computed from the records. Average and max heart
    // rate and average power match a plain mean over the decoded records;
    // normalized power leaves out the pauses (about 6 h of the 11 h elapsed).
    expect(a.average_heartrate).toBe(133);
    expect(a.max_heartrate).toBe(190);
    expect(a.average_watts).toBe(92);
    expect(a.weighted_average_watts).toBe(132);
    expectTrack(a);
  });

  it('reads a ride without a power meter, at the wall-clock time of the device', async () => {
    const a = await parse('road-no-power.fit');
    expect(a).toMatchObject({
      type: 'Ride',
      start_date_local: '2026-09-21T08:57:34',
      distance: 38086.71,
      moving_time: 8428,
      elapsed_time: 22851,
      total_elevation_gain: 245,
      average_speed: 4.519,
      max_speed: 18.562,
      icu_average_cadence: 67,
      indoor: false,
    });
    expect(a.average_watts).toBeUndefined();
    expect(a.weighted_average_watts).toBeUndefined();
    // No heart-rate strap: the session says 0 bpm, which means no data.
    expect(a.average_heartrate).toBeUndefined();
    expect(a.max_heartrate).toBeUndefined();
    expectTrack(a);
  });

  it('uses the first session when the device wrote it twice', async () => {
    const a = await parse('two-sessions.fit');
    expect(a).toMatchObject({
      start_date_local: '2026-09-26T18:29:48',
      distance: 15002.05,
      moving_time: 2508,
      elapsed_time: 3033,
      total_elevation_gain: 43,
      icu_average_cadence: 77,
    });
    expectTrack(a);
  });
});
