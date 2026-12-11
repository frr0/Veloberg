import { describe, expect, it } from 'vitest';
import type { ActivityStream } from '../../services/intervals/api';
import { activityFromArchiveStreams, archiveActivityType, elevationGain } from '../../services/stravaArchive/summary';
import { readArchiveFile, streamsFromPoints, type TrackPoint } from '../../services/stravaArchive/tracks';
import { strToU8 } from 'fflate';

const START = Date.UTC(2024, 3, 23, 10, 0, 0);

/** One sample a second, riding east at 10 m/s. */
function ride(secs: number, extra: (i: number) => Partial<TrackPoint> = () => ({})): TrackPoint[] {
  return Array.from({ length: secs + 1 }, (_, i) => ({
    t: START + i * 1000,
    lat: 45,
    lng: 7 + (i * 10) / 78710, // about 10 m a second at this latitude
    dist: i * 10,
    speed: 10,
    ...extra(i),
  }));
}

describe('activityFromArchiveStreams', () => {
  it('sums up a ride with power, heart rate and cadence', () => {
    const streams = streamsFromPoints(ride(600, (i) => ({ watts: 200, hr: 140 + (i % 2) * 10, cad: 90 })));
    const activity = activityFromArchiveStreams({
      id: '123',
      startMs: START,
      utcOffsetMinutes: 120,
      streams,
      name: ' Superga ',
      type: 'Ride',
    });

    expect(activity.id).toBe('123');
    expect(activity.name).toBe('Superga');
    expect(activity.type).toBe('Ride');
    expect(activity.start_date_local).toBe('2024-04-23T12:00:00');
    expect(activity.distance).toBe(6000);
    expect(activity.elapsed_time).toBe(600);
    expect(activity.moving_time).toBe(600);
    expect(activity.average_speed).toBe(10);
    expect(activity.max_speed).toBe(10);
    expect(activity.average_watts).toBe(200);
    expect(activity.weighted_average_watts).toBe(200);
    expect(activity.average_heartrate).toBe(145);
    expect(activity.max_heartrate).toBe(150);
    expect(activity.icu_average_cadence).toBe(90);
    expect(activity.indoor).toBe(false);
    expect(activity.start_latlng).toEqual([45, 7]);
  });

  it('leaves stops out of the moving time but not out of the elapsed time', () => {
    const points = [...ride(300), ...ride(300).map((p) => ({ ...p, t: p.t + 900_000, dist: (p.dist ?? 0) + 3000 }))];
    const activity = activityFromArchiveStreams({ id: '1', startMs: START, streams: streamsFromPoints(points) });

    expect(activity.elapsed_time).toBe(1200);
    expect(activity.moving_time).toBe(600);
    expect(activity.distance).toBe(6000);
  });

  it('does not count samples at a standstill as moving', () => {
    const activity = activityFromArchiveStreams({
      id: '1',
      startMs: START,
      streams: streamsFromPoints(ride(600, (i) => ({ speed: i <= 300 ? 0 : 10 }))),
    });
    expect(activity.moving_time).toBe(300);
  });

  it('reports no power or heart rate for a ride recorded without the sensors', () => {
    const activity = activityFromArchiveStreams({ id: '1', startMs: START, streams: streamsFromPoints(ride(600)) });
    expect(activity.average_watts).toBeUndefined();
    expect(activity.weighted_average_watts).toBeUndefined();
    expect(activity.average_heartrate).toBeUndefined();
    expect(activity.max_heartrate).toBeUndefined();
  });

  it('marks a recording without positions as indoor', () => {
    const streams: ActivityStream[] = [
      { type: 'time', data: Array.from({ length: 120 }, (_, i) => i) },
      { type: 'watts', data: Array.from({ length: 120 }, () => 150) },
    ];
    const activity = activityFromArchiveStreams({ id: '1', startMs: START, streams });
    expect(activity.indoor).toBe(true);
    expect(activity.trainer).toBe(true);
    expect(activity.start_latlng).toBeUndefined();
    expect(activity.average_watts).toBe(150);
    expect(activity.distance).toBeUndefined();
  });

  it('gives the same normalized power for samples sharing a rounded second', () => {
    // Variable power: 30 s blocks of 100 W and 300 W for 10 minutes.
    const power = (sec: number) => (Math.floor(sec / 30) % 2 === 0 ? 100 : 300);
    const once: ActivityStream[] = [
      { type: 'time', data: Array.from({ length: 600 }, (_, i) => i) },
      { type: 'watts', data: Array.from({ length: 600 }, (_, i) => power(i)) },
    ];
    // Two samples a second, as the archive time stream rounds them to whole seconds.
    const twice: ActivityStream[] = [
      { type: 'time', data: Array.from({ length: 1200 }, (_, i) => Math.floor(i / 2)) },
      { type: 'watts', data: Array.from({ length: 1200 }, (_, i) => power(Math.floor(i / 2))) },
    ];
    const a = activityFromArchiveStreams({ id: '1', startMs: START, streams: once });
    const b = activityFromArchiveStreams({ id: '1', startMs: START, streams: twice });

    expect(a.average_watts).toBe(200);
    expect(a.weighted_average_watts).toBeGreaterThan(200);
    expect(b.weighted_average_watts).toBe(a.weighted_average_watts);
  });

  it('counts a sample without speed as moving', () => {
    const activity = activityFromArchiveStreams({
      id: '1',
      startMs: START,
      streams: [
        { type: 'time', data: [0, 1, 2, 3, 4] },
        { type: 'velocity_smooth', data: [5, null, null, 5, 0] },
      ],
    });
    expect(activity.moving_time).toBe(3);
    expect(activity.elapsed_time).toBe(4);
  });

  it('returns an activity without figures for empty streams', () => {
    const activity = activityFromArchiveStreams({ id: '1', startMs: START, utcOffsetMinutes: 0, streams: [] });
    expect(activity.start_date_local).toBe('2024-04-23T10:00:00');
    expect(activity.distance).toBeUndefined();
    expect(activity.moving_time).toBeUndefined();
    expect(activity.elapsed_time).toBeUndefined();
    expect(activity.average_watts).toBeUndefined();
    expect(activity.total_elevation_gain).toBeUndefined();
  });

  it('names an activity without a name after its source', () => {
    const activity = activityFromArchiveStreams({ id: '1', startMs: START, streams: streamsFromPoints(ride(60)) });
    expect(activity.name).toBe('Strava');
    expect(activity.type).toBe('Ride');
  });
});

describe('elevationGain', () => {
  it('ignores jitter below the noise band', () => {
    expect(elevationGain([100, 101, 100, 101, 100, 101])).toBe(0);
  });

  it('does not count jitter on a climb twice', () => {
    expect(elevationGain([100, 103, 102, 105])).toBe(5);
  });

  it('counts a steady climb and skips the descents', () => {
    expect(elevationGain([100, 105, 110, 100, 95, 120, null, 125])).toBe(40);
  });
});

describe('archiveActivityType', () => {
  it('reads the sport the file names', () => {
    expect(archiveActivityType('cycling')).toBe('Ride');
    expect(archiveActivityType('cycling', 'indoor_cycling')).toBe('VirtualRide');
    expect(archiveActivityType('Biking')).toBe('Ride');
    expect(archiveActivityType('running')).toBe('Run');
  });

  it('falls back on the type in activities.csv, in the language of the account', () => {
    expect(archiveActivityType(undefined, undefined, 'Giro in bici')).toBe('Ride');
    expect(archiveActivityType(undefined, undefined, 'Virtual Ride')).toBe('VirtualRide');
    expect(archiveActivityType(undefined, undefined, 'E-Bike Ride')).toBe('Ride');
    expect(archiveActivityType(undefined, undefined, 'Corsa')).toBe('Run');
    expect(archiveActivityType(undefined, undefined, 'Escursione')).toBe('Walk');
  });

  it('does not take an unknown sport for a ride', () => {
    expect(archiveActivityType(undefined, undefined, 'Weight Training')).toBe('Workout');
    expect(archiveActivityType()).toBe('Workout');
  });
});

describe('readArchiveFile', () => {
  it('reads the sport of a GPX track and of a TCX activity', async () => {
    const gpx = '<gpx><trk><name>x</name><type>cycling</type><trkseg><trkpt lat="45" lon="7"><time>2024-04-23T10:00:00Z</time></trkpt></trkseg></trk></gpx>';
    const tcx = '<TrainingCenterDatabase><Activities><Activity Sport="Running"><Lap><Track><Trackpoint><Time>2024-04-23T10:00:00Z</Time></Trackpoint></Track></Lap></Activity></Activities></TrainingCenterDatabase>';
    expect((await readArchiveFile('activities/1.gpx', strToU8(gpx))).sport).toBe('cycling');
    expect((await readArchiveFile('activities/2.tcx', strToU8(tcx))).sport).toBe('Running');
    expect((await readArchiveFile('activities/3.txt', strToU8('x'))).points).toEqual([]);
  });
});

describe('route on the row', () => {
  it('keeps at most about 500 points of the route', () => {
    const activity = activityFromArchiveStreams({ id: '1', startMs: START, streams: streamsFromPoints(ride(3000)) });
    expect(activity.icu_latlng!.length).toBeLessThanOrEqual(501);
    expect(activity.icu_latlng!.length).toBeGreaterThan(400);
    expect(activity.icu_latlng![0]).toEqual([45, 7]);
  });
});
