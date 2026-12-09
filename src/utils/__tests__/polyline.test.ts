import { describe, expect, it } from 'vitest';
import type { Activity } from '../../types/intervals';
import { decodePolyline, encodePolyline, getActivityRoute } from '../polyline';

// Google's documented example: https://developers.google.com/maps/documentation/utilities/polylinealgorithm
const GOOGLE_EXAMPLE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
const GOOGLE_POINTS: [number, number][] = [
  [38.5, -120.2],
  [40.7, -120.95],
  [43.252, -126.453],
];

const activity = (fields: Record<string, unknown>): Activity => ({ id: 'a1', ...fields }) as unknown as Activity;

describe('decodePolyline', () => {
  it("decodes Google's documented example", () => {
    expect(decodePolyline(GOOGLE_EXAMPLE)).toHaveLength(GOOGLE_POINTS.length);
  });

  it('honours precision 6', () => {
    const encoded = encodePolyline(GOOGLE_POINTS, 6);
    expect(decodePolyline(encoded, 6)).toEqual(GOOGLE_POINTS);
    // Read at the default precision the same string is ten times larger.
    expect(decodePolyline(encoded)[0][0]).toBeCloseTo(385, 6);
  });

  it('returns no points for an empty or non-string input', () => {
    expect(decodePolyline('')).toEqual([]);
    expect(decodePolyline(undefined as unknown as string)).toEqual([]);
    expect(decodePolyline(42 as unknown as string)).toEqual([]);
  });
});

describe('encodePolyline', () => {
  it("encodes Google's documented example", () => {
    expect(encodePolyline(GOOGLE_POINTS)).toBe(GOOGLE_EXAMPLE);
  });

  it('round-trips with decodePolyline', () => {
    expect(encodePolyline(decodePolyline(GOOGLE_EXAMPLE))).toBe(GOOGLE_EXAMPLE);
  });

  it('encodes no points as an empty string', () => {
    expect(encodePolyline([])).toBe('');
  });
});

describe('getActivityRoute', () => {
  const stream: [number, number][] = [
    [45.1, 7.1],
    [45.2, 7.2],
    [45.3, 7.3],
  ];

  it('returns nothing without an activity', () => {
    expect(getActivityRoute(null)).toEqual([]);
    expect(getActivityRoute(undefined)).toEqual([]);
  });

  it('prefers the latlng stream to the polyline', () => {
    const route = getActivityRoute(activity({ icu_latlng: stream, map: { summary_polyline: GOOGLE_EXAMPLE } }));
    expect(route).toEqual(stream);
  });

  it('drops null, NaN and out-of-range points from the stream and keeps the valid ones', () => {
    const dirty = [
      [45.1, 7.1],
      null,
      [Number.NaN, 7.15],
      [45.15, Number.POSITIVE_INFINITY],
      [91, 7.2],
      [45.2, -181],
      ['45.2', 7.2],
      [45.3],
      [45.3, 7.3],
    ];
    expect(getActivityRoute(activity({ icu_latlng: dirty }))).toEqual([
      [45.1, 7.1],
      [45.3, 7.3],
    ]);
  });

  it('falls back to the polyline when the stream has fewer than two valid points', () => {
    const route = getActivityRoute(activity({ icu_latlng: [[45.1, 7.1], null], map: { summary_polyline: GOOGLE_EXAMPLE } }));
    expect(route).toEqual(GOOGLE_POINTS);
  });

  it('reads the polyline from map.summary_polyline, map.polyline, summary_polyline or polyline', () => {
    expect(getActivityRoute(activity({ map: { summary_polyline: GOOGLE_EXAMPLE } }))).toEqual(GOOGLE_POINTS);
    expect(getActivityRoute(activity({ map: { polyline: GOOGLE_EXAMPLE } }))).toEqual(GOOGLE_POINTS);
    expect(getActivityRoute(activity({ summary_polyline: GOOGLE_EXAMPLE }))).toEqual(GOOGLE_POINTS);
    expect(getActivityRoute(activity({ polyline: GOOGLE_EXAMPLE }))).toEqual(GOOGLE_POINTS);
  });

  it('returns nothing when the activity has no track', () => {
    expect(getActivityRoute(activity({}))).toEqual([]);
  });

  it('does not treat start_latlng alone as a track', () => {
    expect(getActivityRoute(activity({ start_latlng: [45.1, 7.1] }))).toEqual([]);
  });

  it('returns nothing for a single point', () => {
    expect(getActivityRoute(activity({ icu_latlng: [[45.1, 7.1]] }))).toEqual([]);
    expect(getActivityRoute(activity({ polyline: encodePolyline([[45.1, 7.1]]) }))).toEqual([]);
  });
});
