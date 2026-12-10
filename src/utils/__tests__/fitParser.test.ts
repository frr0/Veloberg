import { describe, expect, it } from 'vitest';
import { Encoder, Profile } from '@garmin/fitsdk';
import { parseFitFileToActivity } from '../../services/fit/fitParser';

// Fixtures are encoded here with the FIT SDK, so they hold no personal data
// and the expected values are exactly the ones written into the file.

const FIT_EPOCH_S = 631065600;
const START = new Date('2026-06-14T07:30:00Z');
const END = new Date('2026-06-14T09:30:00Z');
const toSemicircles = (deg: number) => Math.round((deg * 2 ** 31) / 180);

interface FixtureOptions {
  power?: boolean;
  sport?: string;
  subSport?: string;
  gps?: boolean;
  records?: number;
  offsetMinutes?: number | null;
  session?: Record<string, unknown>;
}

function encodeActivity({
  power = true,
  sport = 'cycling',
  subSport = 'road',
  gps = true,
  records = 10,
  offsetMinutes = 120,
  session = {},
}: FixtureOptions = {}): Uint8Array {
  const encoder = new Encoder();
  encoder.onMesg(Profile.MesgNum.FILE_ID, {
    type: 'activity',
    manufacturer: 'development',
    product: 1,
    serialNumber: 1,
    timeCreated: START,
  } as any);

  for (let i = 0; i < records; i++) {
    encoder.onMesg(Profile.MesgNum.RECORD, {
      timestamp: new Date(START.getTime() + i * 1000),
      ...(power ? { power: 200 + i } : {}),
      heartRate: 140,
      cadence: 90,
      ...(gps
        ? {
            positionLat: toSemicircles(46.5 + i * 0.0001),
            positionLong: toSemicircles(11.35 + i * 0.0001),
          }
        : {}),
    } as any);
  }

  encoder.onMesg(Profile.MesgNum.SESSION, {
    timestamp: END,
    startTime: START,
    sport,
    subSport,
    totalElapsedTime: 7260.4,
    totalTimerTime: 7199.6,
    totalDistance: 61234.5,
    totalAscent: 1205,
    enhancedAvgSpeed: 8.505,
    enhancedMaxSpeed: 17.2,
    avgHeartRate: 141,
    maxHeartRate: 176,
    ...(power
      ? {
          avgPower: 212,
          normalizedPower: 238,
          trainingStressScore: 141.6,
          intensityFactor: 0.873,
          totalWork: 1526400,
        }
      : {}),
    avgCadence: 86,
    ...session,
  } as any);

  encoder.onMesg(Profile.MesgNum.ACTIVITY, {
    timestamp: END,
    totalTimerTime: 7199.6,
    numSessions: 1,
    type: 'manual',
    ...(offsetMinutes === null
      ? {}
      : { localTimestamp: END.getTime() / 1000 - FIT_EPOCH_S + offsetMinutes * 60 }),
  } as any);

  return encoder.close();
}

const fileOf = (bytes: Uint8Array, name = 'Morning_ride.fit') => new File([bytes], name);

describe('parseFitFileToActivity', () => {
  it('maps the session totals of an outdoor ride', async () => {
    const activity = await parseFitFileToActivity(fileOf(encodeActivity()));
    expect(activity).toMatchObject({
      name: 'Morning ride',
      type: 'Ride',
      distance: 61234.5,
      moving_time: 7200,
      elapsed_time: 7260,
      total_elevation_gain: 1205,
      average_heartrate: 141,
      max_heartrate: 176,
      average_watts: 212,
      weighted_average_watts: 238,
      icu_training_load: 142,
      icu_intensity: 87,
      icu_joules: 1526400,
      icu_average_cadence: 86,
      indoor: false,
      trainer: false,
    });
    expect(activity.average_speed).toBeCloseTo(8.505, 3);
    expect(activity.max_speed).toBeCloseTo(17.2, 3);
  });

  it('stores the start as the wall-clock time of the device', async () => {
    const plusTwo = await parseFitFileToActivity(fileOf(encodeActivity({ offsetMinutes: 120 })));
    expect(plusTwo.start_date_local).toBe('2026-06-14T09:30:00');
    const minusFive = await parseFitFileToActivity(fileOf(encodeActivity({ offsetMinutes: -300 })));
    expect(minusFive.start_date_local).toBe('2026-06-14T02:30:00');
  });

  it('builds a stable id from the file name and the UTC start', async () => {
    const activity = await parseFitFileToActivity(fileOf(encodeActivity(), 'Giro del lago (1).fit'));
    expect(activity.id).toBe(`fit_Giro_del_lago__1__fit_${START.getTime()}`);
    expect(activity.name).toBe('Giro del lago (1)');
  });

  it('converts the GPS track from semicircles to degrees', async () => {
    const activity = await parseFitFileToActivity(fileOf(encodeActivity({ records: 3 })));
    expect(activity.icu_latlng).toHaveLength(3);
    expect(activity.start_latlng?.[0]).toBeCloseTo(46.5, 5);
    expect(activity.start_latlng?.[1]).toBeCloseTo(11.35, 5);
    expect(activity.end_latlng?.[0]).toBeCloseTo(46.5002, 5);
    expect(activity.end_latlng?.[1]).toBeCloseTo(11.3502, 5);
  });

  it('keeps at most about 500 track points', async () => {
    const activity = await parseFitFileToActivity(fileOf(encodeActivity({ records: 1600 })));
    // step = floor(1600 / 500) = 3, so every third record is kept.
    expect(activity.icu_latlng).toHaveLength(534);
  });

  it('marks an indoor ride without GPS as indoor on a trainer', async () => {
    const activity = await parseFitFileToActivity(
      fileOf(encodeActivity({ subSport: 'indoorCycling', gps: false }))
    );
    expect(activity).toMatchObject({ type: 'VirtualRide', indoor: true, trainer: true });
    expect(activity.icu_latlng).toBeUndefined();
    expect(activity.start_latlng).toBeUndefined();
  });

  it('treats a ride without GPS as indoor even when the sub sport says road', async () => {
    const activity = await parseFitFileToActivity(fileOf(encodeActivity({ gps: false })));
    expect(activity).toMatchObject({ type: 'Ride', indoor: true });
  });

  it.each([
    ['running', 'generic', 'Run'],
    ['swimming', 'lapSwimming', 'Swim'],
    ['walking', 'generic', 'Walk'],
    ['cycling', 'virtualActivity', 'VirtualRide'],
    ['training', 'generic', 'Ride'],
  ])('maps sport %s / %s to %s', async (sport, subSport, type) => {
    const activity = await parseFitFileToActivity(fileOf(encodeActivity({ sport, subSport })));
    expect(activity.type).toBe(type);
  });

  it('falls back to elapsed time when the timer time is missing', async () => {
    const activity = await parseFitFileToActivity(
      fileOf(encodeActivity({ session: { totalTimerTime: undefined } }))
    );
    expect(activity.moving_time).toBe(7260);
  });

  it('leaves power fields empty for a device without a power meter', async () => {
    const activity = await parseFitFileToActivity(fileOf(encodeActivity({ power: false })));
    expect(activity).toMatchObject({ distance: 61234.5, average_heartrate: 141 });
    expect(activity.average_watts).toBeUndefined();
    expect(activity.weighted_average_watts).toBeUndefined();
    expect(activity.icu_training_load).toBeUndefined();
    expect(activity.icu_intensity).toBeUndefined();
    expect(activity.icu_joules).toBeUndefined();
  });

  it('rejects a file that is not .FIT', async () => {
    const bytes = new TextEncoder().encode('<?xml version="1.0"?><gpx></gpx>');
    await expect(parseFitFileToActivity(fileOf(bytes, 'track.gpx'))).rejects.toThrow(
      'non è un file .FIT valido'
    );
  });

  it('rejects a truncated .FIT file that has no session', async () => {
    const bytes = encodeActivity().slice(0, 60);
    await expect(parseFitFileToActivity(fileOf(bytes))).rejects.toThrow('Impossibile decodificare il file .FIT');
  });
});
