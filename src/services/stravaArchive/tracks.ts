/**
 * The recorded samples of an original activity file (.fit, .gpx, .tcx, also
 * gzipped) as the streams the app reads everywhere else: the same types and
 * shapes Strava sends (`latlng` as [lat, lng] pairs, `time` in seconds from
 * the start, `velocity_smooth` in m/s).
 */
import { gunzipSync, strFromU8 } from 'fflate';
import type { ActivityStream } from '../intervals/api';

export interface TrackPoint {
  /** Epoch milliseconds. */
  t: number;
  lat?: number;
  lng?: number;
  ele?: number;
  hr?: number;
  cad?: number;
  watts?: number;
  /** Metres from the start, when the file has it. */
  dist?: number;
  /** m/s, when the file has it. */
  speed?: number;
}

const num = (value: unknown): number | undefined => {
  const n = typeof value === 'string' ? Number(value.trim()) : typeof value === 'number' ? value : NaN;
  return Number.isFinite(n) ? n : undefined;
};

const R = 6371000;
const toRad = (deg: number) => (deg * Math.PI) / 180;
function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

const validPosition = (p: TrackPoint) =>
  p.lat !== undefined &&
  p.lng !== undefined &&
  Math.abs(p.lat) <= 90 &&
  Math.abs(p.lng) <= 180 &&
  !(p.lat === 0 && p.lng === 0);

/** Streams from the samples, in time order; samples without a time are left out. */
export function streamsFromPoints(input: TrackPoint[]): ActivityStream[] {
  const points = input.filter((p) => Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
  if (points.length < 2) return [];
  const t0 = points[0].t;
  const time = points.map((p) => Math.round((p.t - t0) / 1000));

  // Distance: the file's own, or else along the positions.
  const hasDist = points.some((p) => p.dist !== undefined);
  const distance: number[] = [];
  let along = 0;
  let last: TrackPoint | null = null;
  for (const p of points) {
    if (hasDist) {
      along = p.dist !== undefined ? p.dist : along;
    } else if (validPosition(p)) {
      if (last) along += haversine(last.lat!, last.lng!, p.lat!, p.lng!);
      last = p;
    }
    distance.push(Math.round(along * 10) / 10);
  }

  // Speed: the file's own, or else from the distance over about 5 seconds.
  const hasSpeed = points.some((p) => p.speed !== undefined);
  const speed = points.map((p, i) => {
    if (hasSpeed) return p.speed ?? null;
    let a = i;
    let b = i;
    while (a > 0 && time[i] - time[a] < 2) a--;
    while (b < points.length - 1 && time[b] - time[i] < 2) b++;
    const dt = time[b] - time[a];
    return dt > 0 ? Math.round(((distance[b] - distance[a]) / dt) * 100) / 100 : 0;
  });

  const series = (pick: (p: TrackPoint) => number | undefined) => {
    const data = points.map((p) => pick(p) ?? null);
    return data.some((v) => v !== null) ? data : null;
  };
  const streams: ActivityStream[] = [{ type: 'time', data: time }];
  if (points.some(validPosition)) {
    streams.push({
      type: 'latlng',
      data: points.map((p) =>
        validPosition(p) ? [Math.round(p.lat! * 1e6) / 1e6, Math.round(p.lng! * 1e6) / 1e6] : null
      ),
    });
  }
  if (hasDist || points.some(validPosition)) streams.push({ type: 'distance', data: distance });
  if (hasSpeed || points.some(validPosition)) streams.push({ type: 'velocity_smooth', data: speed });
  const optional: Array<[string, (p: TrackPoint) => number | undefined]> = [
    ['altitude', (p) => p.ele],
    ['heartrate', (p) => p.hr],
    ['cadence', (p) => p.cad],
    ['watts', (p) => p.watts],
  ];
  for (const [type, pick] of optional) {
    const data = series(pick);
    if (data) streams.push({ type, data });
  }
  return streams;
}

// ---------------------------------------------------------------------------
// GPX and TCX: read with patterns, not a DOM, so they work off the main page too
// ---------------------------------------------------------------------------

/** Text of the first `<tag>` (any namespace prefix) inside `xml`. */
function tagText(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>([^<]*)<`, 'i').exec(xml);
  return match ? match[1] : undefined;
}

function attr(xml: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(xml);
  return match ? match[1] : undefined;
}

export function pointsFromGpx(xml: string): TrackPoint[] {
  const points: TrackPoint[] = [];
  const re = /<(?:[\w-]+:)?trkpt\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?trkpt>/gi;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const [, attrs, inner] = m;
    const t = Date.parse(tagText(inner, 'time') ?? '');
    if (!Number.isFinite(t)) continue;
    points.push({
      t,
      lat: num(attr(attrs, 'lat')),
      lng: num(attr(attrs, 'lon')),
      ele: num(tagText(inner, 'ele')),
      hr: num(tagText(inner, 'hr')),
      cad: num(tagText(inner, 'cad')),
      watts: num(tagText(inner, 'power')) ?? num(tagText(inner, 'PowerInWatts')),
    });
  }
  return points;
}

export function pointsFromTcx(xml: string): TrackPoint[] {
  const points: TrackPoint[] = [];
  const re = /<(?:[\w-]+:)?Trackpoint\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?Trackpoint>/gi;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const inner = m[1];
    const t = Date.parse(tagText(inner, 'Time') ?? '');
    if (!Number.isFinite(t)) continue;
    const hrBlock = /<(?:[\w-]+:)?HeartRateBpm\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?HeartRateBpm>/i.exec(inner);
    points.push({
      t,
      lat: num(tagText(inner, 'LatitudeDegrees')),
      lng: num(tagText(inner, 'LongitudeDegrees')),
      ele: num(tagText(inner, 'AltitudeMeters')),
      dist: num(tagText(inner, 'DistanceMeters')),
      hr: hrBlock ? num(tagText(hrBlock[1], 'Value')) : undefined,
      cad: num(tagText(inner, 'Cadence')) ?? num(tagText(inner, 'RunCadence')),
      speed: num(tagText(inner, 'Speed')),
      watts: num(tagText(inner, 'Watts')),
    });
  }
  return points;
}

// ---------------------------------------------------------------------------
// FIT
// ---------------------------------------------------------------------------

const SEMICIRCLES_TO_DEGREES = 180 / 2 ** 31;
const FIT_EPOCH_OFFSET_S = 631065600;

const degrees = (value: unknown): number | undefined => {
  const n = num(value);
  if (n === undefined) return undefined;
  return Math.abs(n) > 180 ? n * SEMICIRCLES_TO_DEGREES : n;
};

const fitTime = (value: unknown): number => {
  if (value instanceof Date) return value.getTime();
  const n = num(value);
  return n === undefined ? NaN : (n + FIT_EPOCH_OFFSET_S) * 1000;
};

export async function pointsFromFit(bytes: Uint8Array): Promise<TrackPoint[]> {
  return (await readFit(bytes)).points;
}

async function readFit(bytes: Uint8Array): Promise<ArchiveFile> {
  const { Decoder, Stream } = await import('@garmin/fitsdk');
  const stream = Stream.fromByteArray(bytes);
  if (!Decoder.isFIT(stream)) return { points: [] };
  const { messages } = new Decoder(stream).read({
    applyScaleAndOffset: true,
    expandSubFields: true,
    expandComponents: true,
    convertTypesToStrings: true,
    convertDateTimesToDates: true,
    mergeHeartRates: true,
  });
  const records = (messages?.recordMesgs ?? []) as Array<Record<string, unknown>>;
  const session = (messages?.sessionMesgs?.[0] ?? {}) as Record<string, unknown>;
  const points = records.map((r) => ({
    t: fitTime(r.timestamp),
    lat: degrees(r.positionLat),
    lng: degrees(r.positionLong),
    ele: num(r.enhancedAltitude) ?? num(r.altitude),
    hr: num(r.heartRate),
    cad: num(r.cadence),
    watts: num(r.power),
    dist: num(r.distance),
    speed: num(r.enhancedSpeed) ?? num(r.speed),
  }));
  return {
    points,
    sport: session.sport !== undefined ? String(session.sport) : undefined,
    subSport: session.subSport !== undefined ? String(session.subSport) : undefined,
  };
}

// ---------------------------------------------------------------------------

/** The samples of one archive file and the sport it names, when it names one. */
export interface ArchiveFile {
  points: TrackPoint[];
  sport?: string;
  subSport?: string;
}

/** Reads one archive file, by its name (`.fit`, `.gpx`, `.tcx`, each also `.gz`). */
export async function readArchiveFile(name: string, bytes: Uint8Array): Promise<ArchiveFile> {
  let lower = name.toLowerCase();
  let data = bytes;
  if (lower.endsWith('.gz')) {
    data = gunzipSync(bytes);
    lower = lower.slice(0, -3);
  }
  if (lower.endsWith('.fit')) return readFit(data);
  // Some exports put spaces or a byte order mark before the XML declaration.
  const text = strFromU8(data).replace(/^\uFEFF/, '');
  if (lower.endsWith('.gpx')) {
    const trk = /<(?:[\w-]+:)?trk\b[^>]*>([\s\S]*?)<(?:[\w-]+:)?trkseg\b/i.exec(text);
    return { points: pointsFromGpx(text), sport: trk ? tagText(trk[1], 'type')?.trim() : undefined };
  }
  if (lower.endsWith('.tcx')) {
    const activity = /<(?:[\w-]+:)?Activity\b([^>]*)>/i.exec(text);
    return { points: pointsFromTcx(text), sport: activity ? attr(activity[1], 'Sport') : undefined };
  }
  return { points: [] };
}

/** The streams of one archive file, by its name (`.fit`, `.gpx`, `.tcx`, each also `.gz`). */
export async function streamsFromArchiveFile(name: string, bytes: Uint8Array): Promise<ActivityStream[]> {
  return streamsFromPoints((await readArchiveFile(name, bytes)).points);
}
