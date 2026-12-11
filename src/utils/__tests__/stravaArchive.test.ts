import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gzipSync, strToU8, zipSync } from 'fflate';
import type { Activity } from '../../types/intervals';

const mockSaveRow = vi.fn();
const mockSave = vi.fn();

vi.mock('../../services/activityStreams', () => ({
  saveActivityStreams: (...args: unknown[]) => mockSave(...args),
}));
vi.mock('../../services/supabase/archiveActivities', () => ({
  saveArchiveActivity: (...args: unknown[]) => mockSaveRow(...args),
}));

import { archiveActivities, parseCsv } from '../../services/stravaArchive/csv';
import {
  pointsFromGpx,
  pointsFromTcx,
  streamsFromArchiveFile,
  streamsFromPoints,
} from '../../services/stravaArchive/tracks';
import { importStravaArchive, NotStravaArchiveError } from '../../services/stravaArchive';
import { readActivitySeries } from '../activityAnalysis';
import { findSectionEfforts } from '../sectionMatching';

const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="StravaGPX" version="1.1" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
 <trk><name>Superga</name><type>cycling</type><trkseg>
  <trkpt lat="45.0780870" lon="7.7708880"><ele>600.2</ele><time>2024-04-23T10:00:00Z</time>
   <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>140</gpxtpx:hr><gpxtpx:cad>80</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>
  <trkpt lat="45.0779880" lon="7.7698750"><ele>603.0</ele><time>2024-04-23T10:00:20Z</time></trkpt>
  <trkpt lat="45.0779400" lon="7.7685100"><ele>606.4</ele><time>2024-04-23T10:00:40Z</time></trkpt>
  <trkpt lat="45.0781600" lon="7.7678960"><ele>609.1</ele><time>2024-04-23T10:01:00Z</time></trkpt>
  <trkpt lat="45.0787300" lon="7.7672250"><ele>612.0</ele><time>2024-04-23T10:01:20Z</time></trkpt>
  <trkpt lat="45.0791170" lon="7.7668040"><ele>615.5</ele><time>2024-04-23T10:01:40Z</time></trkpt>
  <trkpt lat="45.0795560" lon="7.7665440"><ele>618.0</ele><time>2024-04-23T10:02:00Z</time></trkpt>
  <trkpt lat="45.0800250" lon="7.7666870"><ele>620.2</ele><time>2024-04-23T10:02:20Z</time></trkpt>
  <trkpt lat="45.0801850" lon="7.7668960"><ele>621.0</ele><time>2024-04-23T10:02:40Z</time></trkpt>
 </trkseg></trk>
</gpx>`;

const TCX = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
 <Activities><Activity Sport="Biking"><Lap><Track>
  <Trackpoint><Time>2024-04-23T10:00:00.000Z</Time><Position><LatitudeDegrees>45.07</LatitudeDegrees><LongitudeDegrees>7.77</LongitudeDegrees></Position>
   <AltitudeMeters>600</AltitudeMeters><DistanceMeters>0</DistanceMeters><HeartRateBpm><Value>130</Value></HeartRateBpm><Cadence>85</Cadence>
   <Extensions><ns3:TPX><ns3:Speed>8.5</ns3:Speed><ns3:Watts>210</ns3:Watts></ns3:TPX></Extensions></Trackpoint>
  <Trackpoint><Time>2024-04-23T10:00:01.000Z</Time><Position><LatitudeDegrees>45.0701</LatitudeDegrees><LongitudeDegrees>7.7701</LongitudeDegrees></Position>
   <AltitudeMeters>600.5</AltitudeMeters><DistanceMeters>8.5</DistanceMeters><HeartRateBpm><Value>131</Value></HeartRateBpm><Cadence>86</Cadence>
   <Extensions><ns3:TPX><ns3:Speed>8.6</ns3:Speed><ns3:Watts>215</ns3:Watts></ns3:TPX></Extensions></Trackpoint>
 </Track></Lap></Activity></Activities>
</TrainingCenterDatabase>`;

const CSV = [
  'ID attività,Data attività,Nome attività,Tipo attività,Descrizione attività,Tempo trascorso,Distanza,Nome file',
  '11247789832,"23 apr 2024, 10:00:00",Maddalena e Superga,Giro in bici,"Bella, con la pioggia',
  'e il vento",3600,30.5,activities/12000000001.gpx',
  '9010632816,"4 mag 2023, 17:00:00",Superga 04/05,Giro in bici,,3600,20,activities/9600000002.tcx.gz',
  '555,"1 gen 2020, 10:00:00",Manual,Corsa,,1800,5,',
  '777,"2 gen 2020, 10:00:00",Not synced,Giro in bici,,1800,5,activities/777.gpx',
].join('\n');

describe('activities.csv', () => {
  it('reads quoted fields with commas and line breaks', () => {
    const rows = parseCsv('a,b\n"x, y","multi\nline"\n');
    expect(rows).toEqual([['a', 'b'], ['x, y', 'multi\nline']]);
  });

  it('finds the id and the file whatever the language of the columns', () => {
    expect(archiveActivities(CSV)).toEqual([
      { id: '11247789832', file: 'activities/12000000001.gpx', name: 'Maddalena e Superga', type: 'Giro in bici' },
      { id: '9010632816', file: 'activities/9600000002.tcx.gz', name: 'Superga 04/05', type: 'Giro in bici' },
      { id: '777', file: 'activities/777.gpx', name: 'Not synced', type: 'Giro in bici' },
    ]);
  });
});

describe('recordings', () => {
  it('a GPX becomes the streams the sections and records read', () => {
    const streams = streamsFromPoints(pointsFromGpx(GPX));
    const types = streams.map((s) => s.type);
    expect(types).toEqual(expect.arrayContaining(['time', 'latlng', 'distance', 'velocity_smooth', 'altitude', 'heartrate', 'cadence']));
    const series = readActivitySeries(streams)!;
    expect(series.timeSecs).toEqual([0, 20, 40, 60, 80, 100, 120, 140, 160]);
    // The real section "superga finale 2" is found in it.
    const section = {
      points: [[45.078087, 7.770888], [45.07794, 7.76851], [45.07873, 7.767225], [45.079556, 7.766544], [45.080185, 7.766896]] as [number, number][],
      distanceM: 516.1,
    };
    expect(findSectionEfforts(section, series.latlng!, series.timeSecs)).toHaveLength(1);
  });

  it('a TCX keeps its distance, speed, power and heart rate', () => {
    const streams = streamsFromPoints(pointsFromTcx(TCX));
    const get = (type: string) => streams.find((s) => s.type === type)?.data;
    expect(get('distance')).toEqual([0, 8.5]);
    expect(get('velocity_smooth')).toEqual([8.5, 8.6]);
    expect(get('watts')).toEqual([210, 215]);
    expect(get('heartrate')).toEqual([130, 131]);
    expect(get('latlng')).toEqual([[45.07, 7.77], [45.0701, 7.7701]]);
  });

  it('reads gzipped files', async () => {
    const streams = await streamsFromArchiveFile('activities/1.tcx.gz', gzipSync(strToU8(TCX)));
    expect(streams.find((s) => s.type === 'time')?.data).toEqual([0, 1]);
  });

  it('a FIT file', async () => {
    const { Encoder, Profile } = await import('@garmin/fitsdk');
    const encoder = new Encoder();
    const start = new Date('2024-04-23T10:00:00Z');
    encoder.onMesg(Profile.MesgNum.FILE_ID, { type: 'activity', manufacturer: 'garmin', product: 1, timeCreated: start, serialNumber: 1 });
    for (let i = 0; i < 3; i++) {
      encoder.onMesg(Profile.MesgNum.RECORD, {
        timestamp: new Date(start.getTime() + i * 1000),
        positionLat: Math.round((45.07 + i * 0.0001) / (180 / 2 ** 31)),
        positionLong: Math.round(7.77 / (180 / 2 ** 31)),
        altitude: 600 + i,
        heartRate: 120 + i,
        power: 200,
        distance: i * 8,
        speed: 8,
      });
    }
    const streams = await streamsFromArchiveFile('activities/2.fit', encoder.close());
    const get = (type: string) => streams.find((s) => s.type === type)?.data as unknown[];
    expect(get('time')).toEqual([0, 1, 2]);
    expect(get('heartrate')).toEqual([120, 121, 122]);
    expect((get('latlng')[2] as number[])[0]).toBeCloseTo(45.0702, 5);
    expect(get('watts')).toEqual([200, 200, 200]);
  });
});

describe('importStravaArchive', () => {
  const order: string[] = [];

  beforeEach(() => {
    order.length = 0;
    mockSaveRow.mockReset().mockImplementation(async (_user: string, act: Activity) => void order.push(`row ${act.id}`));
    mockSave.mockReset().mockImplementation(async (_provider: string, id: string) => void order.push(`streams ${id}`));
    globalThis.localStorage?.clear?.();
  });

  const archive = (extra: Record<string, Uint8Array> = {}) =>
    new Blob([
      zipSync({
        'export_123/activities.csv': strToU8(CSV),
        'export_123/activities/12000000001.gpx': strToU8(GPX),
        'export_123/activities/9600000002.tcx.gz': gzipSync(strToU8(TCX)),
        'export_123/activities/777.gpx': strToU8(GPX),
        'export_123/media/photo.jpg': new Uint8Array(1000),
        ...extra,
      }),
    ]);

  it('keeps every activity with a recording as a row of its own, with its streams', async () => {
    const progress = vi.fn();
    const result = await importStravaArchive(archive(), 'user-1', progress);
    expect(result).toEqual({ saved: 3, withoutTrack: 0, failed: 0 });
    expect(mockSave.mock.calls.map((c) => [c[0], c[1]]).sort()).toEqual([
      ['strava_archive', '11247789832'],
      ['strava_archive', '777'],
      ['strava_archive', '9010632816'],
    ]);
    const rows = new Map(mockSaveRow.mock.calls.map((c) => [(c[1] as Activity).id, c[1] as Activity]));
    expect(mockSaveRow.mock.calls.every((c) => c[0] === 'user-1')).toBe(true);
    const superga = rows.get('11247789832')!;
    expect(superga.name).toBe('Maddalena e Superga');
    expect(superga.type).toBe('Ride');
    expect(superga.distance).toBeGreaterThan(0);
    expect(superga.moving_time).toBeGreaterThan(0);
    expect(rows.get('9010632816')!.type).toBe('Ride');
    // The Worker keeps streams only for an existing row.
    for (const id of rows.keys()) expect(order.indexOf(`row ${id}`)).toBeLessThan(order.indexOf(`streams ${id}`));
    expect(progress).toHaveBeenLastCalledWith({ phase: 'saving', done: 3, total: 3 });
  });

  it('waits and retries when the Worker says to', async () => {
    vi.useFakeTimers();
    try {
      mockSave.mockRejectedValueOnce(Object.assign(new Error('Too many'), { httpStatus: 429 }));
      let settled = false;
      const pending = importStravaArchive(archive(), 'user-1', () => undefined).finally(() => {
        settled = true;
      });
      // Reading the .zip is real work: the clock moves until the import is done.
      for (let i = 0; i < 50 && !settled; i++) await vi.advanceTimersByTimeAsync(5_000);
      const result = await pending;
      expect(result.saved).toBe(3);
      expect(mockSave).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a .zip that is not a Strava archive', async () => {
    const other = new Blob([zipSync({ 'notes.txt': strToU8('hello') })]);
    await expect(importStravaArchive(other, 'user-1', () => undefined)).rejects.toBeInstanceOf(NotStravaArchiveError);
  });
});
