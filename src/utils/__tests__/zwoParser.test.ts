// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  SAMPLE_WORKOUTS,
  parseZwoWorkout,
  recalculateWorkoutFtp,
} from '../../services/workout/zwoParser';

const zwo = (body: string, header = '') => `<?xml version="1.0" encoding="UTF-8"?>
<workout_file>
  ${header}
  <workout>
    ${body}
  </workout>
</workout_file>`;

const FULL = zwo(
  `<Warmup Duration="600" PowerLow="0.5" PowerHigh="0.75" Cadence="85"/>
    <SteadyState Duration="300" Power="0.9"/>
    <IntervalsT Repeat="2" OnDuration="60" OffDuration="30" OnPower="1.2" OffPower="0.5" Cadence="100"/>
    <Ramp Duration="120" PowerLow="0.6" PowerHigh="0.8"/>
    <FreeRide Duration="300"/>
    <MaxEffort Duration="20"/>
    <textevent timeoffset="10" message="ignored"/>
    <Cooldown Duration="300" PowerLow="0.7" PowerHigh="0.4"/>`,
  `<name>Full block test</name>
  <author>Coach</author>
  <description>Every block type</description>
  <sportType>bike</sportType>`
);

describe('parseZwoWorkout', () => {
  it('reads the header fields', () => {
    const w = parseZwoWorkout(FULL, 250);
    expect(w).toMatchObject({
      title: 'Full block test',
      author: 'Coach',
      description: 'Every block type',
      sportType: 'bike',
      rawXml: FULL,
    });
  });

  it('uses defaults when the header is missing', () => {
    const w = parseZwoWorkout(zwo('<SteadyState Duration="60" Power="0.5"/>'), 250);
    expect(w).toMatchObject({
      title: 'Custom Workout',
      author: 'Unknown Author',
      description: 'No description provided',
      sportType: 'bike',
    });
  });

  it('turns every block into intervals laid end to end', () => {
    const w = parseZwoWorkout(FULL, 250);
    const summary = w.intervals.map((i) => [
      i.type,
      i.startSecond,
      i.endSecond,
      i.targetWattsStart,
      i.targetWattsEnd,
      i.cadence,
    ]);
    expect(summary).toEqual([
      ['Warmup', 0, 600, 125, 188, 85],
      ['SteadyState', 600, 900, 225, 225, undefined],
      ['IntervalsT', 900, 960, 300, 300, 100],
      ['IntervalsT', 960, 990, 125, 125, undefined],
      ['IntervalsT', 990, 1050, 300, 300, 100],
      ['IntervalsT', 1050, 1080, 125, 125, undefined],
      ['Ramp', 1080, 1200, 150, 200, undefined],
      ['FreeRide', 1200, 1500, 163, 163, undefined],
      ['MaxEffort', 1500, 1520, 375, 375, undefined],
      ['Cooldown', 1520, 1820, 175, 100, undefined],
    ]);
    expect(w.totalDurationSeconds).toBe(1820);
  });

  it('reads the rest cadence of interval blocks from CadenceResting, as real files write it', () => {
    const w = parseZwoWorkout(
      zwo('<IntervalsT Repeat="2" OnDuration="60" OffDuration="30" OnPower="1.2" OffPower="0.5" Cadence="100" CadenceResting="85"/>'),
      200
    );
    expect(w.intervals.map((i) => i.cadence)).toEqual([100, 85, 100, 85]);
  });

  it('still reads CadenceRest, used by the built-in workouts', () => {
    const w = parseZwoWorkout(
      zwo('<IntervalsT Repeat="1" OnDuration="60" OffDuration="30" Cadence="100" CadenceRest="80"/>'),
      200
    );
    expect(w.intervals.map((i) => i.cadence)).toEqual([100, 80]);
  });

  it('numbers interval repeats and gives ids unique within the workout', () => {
    const w = parseZwoWorkout(FULL, 250);
    const reps = w.intervals.filter((i) => i.type === 'IntervalsT');
    expect(reps.map((i) => [i.repeatIndex, i.totalRepeats])).toEqual([
      [1, 2],
      [1, 2],
      [2, 2],
      [2, 2],
    ]);
    expect(new Set(w.intervals.map((i) => i.id)).size).toBe(w.intervals.length);
  });

  it('applies the default duration and power of each block', () => {
    const w = parseZwoWorkout(
      zwo('<Warmup/><SteadyState/><IntervalsT/><Ramp/><Cooldown/><FreeRide/><MaxEffort/>'),
      100
    );
    expect(w.intervals.map((i) => [i.type, i.durationSeconds, i.powerLow, i.powerHigh])).toEqual([
      ['Warmup', 600, 0.4, 0.75],
      ['SteadyState', 300, 0.85, 0.85],
      ['IntervalsT', 60, 1.0, 1.0],
      ['IntervalsT', 60, 0.5, 0.5],
      ['Ramp', 300, 0.7, 1.1],
      ['Cooldown', 300, 0.7, 0.4],
      ['FreeRide', 600, 0.65, 0.65],
      ['MaxEffort', 60, 1.5, 1.5],
    ]);
  });

  it('ignores unparsable numbers and a zero cadence', () => {
    const w = parseZwoWorkout(zwo('<SteadyState Duration="abc" Power="x" Cadence="0"/>'), 200);
    expect(w.intervals[0]).toMatchObject({ durationSeconds: 300, power: 0.85, cadence: undefined });
  });

  it('rounds fractional durations to whole seconds', () => {
    const w = parseZwoWorkout(zwo('<SteadyState Duration="90.6" Power="0.5"/>'), 200);
    expect(w.intervals[0].durationSeconds).toBe(91);
    expect(w.totalDurationSeconds).toBe(91);
  });

  it('caps repeats at 100 and accepts at least one', () => {
    const many = parseZwoWorkout(zwo('<IntervalsT Repeat="100000" OnDuration="1" OffDuration="1"/>'), 200);
    expect(many.intervals).toHaveLength(200);
    const none = parseZwoWorkout(zwo('<IntervalsT Repeat="0" OnDuration="1" OffDuration="1"/>'), 200);
    expect(none.intervals).toHaveLength(2);
  });

  it('computes average, normalized power, IF and TSS of one hour at FTP', () => {
    const w = parseZwoWorkout(zwo('<SteadyState Duration="3600" Power="1.0"/>'), 250);
    expect(w).toMatchObject({
      avgTargetWatts: 250,
      avgTargetPowerPercent: 1,
      normalizedTargetWatts: 250,
      intensityFactor: 1,
      estimatedTss: 100,
    });
  });

  it('weights normalized power above the average for uneven efforts', () => {
    const w = parseZwoWorkout(
      zwo('<SteadyState Duration="1800" Power="0.5"/><SteadyState Duration="1800" Power="1.0"/>'),
      200
    );
    // NP = ((100^4 + 200^4) / 2)^(1/4) = 170.7 W
    expect(w.avgTargetWatts).toBe(150);
    expect(w.avgTargetPowerPercent).toBe(0.75);
    expect(w.normalizedTargetWatts).toBe(171);
    // 171 / 200 = 0.855, stored as 0.85499... and rounded to 0.85.
    expect(w.intensityFactor).toBe(0.85);
    expect(w.estimatedTss).toBe(Math.round((3600 * 171 * w.intensityFactor) / (200 * 36)));
  });

  it('returns zero statistics for an empty workout or FTP 0', () => {
    const empty = parseZwoWorkout(zwo(''), 250);
    expect(empty).toMatchObject({ intervals: [], totalDurationSeconds: 0, avgTargetWatts: 0, estimatedTss: 0 });
    const noFtp = parseZwoWorkout(zwo('<SteadyState Duration="600" Power="1"/>'), 0);
    expect(noFtp).toMatchObject({ avgTargetPowerPercent: 0, intensityFactor: 0, estimatedTss: 0 });
  });

  it('rejects malformed XML', () => {
    expect(() => parseZwoWorkout('<workout_file><workout><SteadyState', 250)).toThrow('Invalid XML file');
  });

  it('rejects a file without a workout element', () => {
    expect(() => parseZwoWorkout('<workout_file><name>x</name></workout_file>', 250)).toThrow(
      'No <workout> element'
    );
  });

  it('rescales a parsed workout to a new FTP', () => {
    const w = parseZwoWorkout(zwo('<SteadyState Duration="600" Power="0.8"/>'), 200);
    const rescaled = recalculateWorkoutFtp(w, 300);
    expect(rescaled.intervals[0].targetWattsStart).toBe(240);
    expect(rescaled.avgTargetWatts).toBe(240);
    const { rawXml: _drop, ...withoutXml } = w;
    expect(recalculateWorkoutFtp(withoutXml, 300)).toBe(withoutXml);
  });

  it.each(SAMPLE_WORKOUTS.map((s) => [s.name, s] as const))('parses the built-in workout %s', (_name, sample) => {
    const w = parseZwoWorkout(sample.xml, 250);
    expect(w.intervals.length).toBeGreaterThan(0);
    expect(w.totalDurationSeconds).toBe(w.intervals.at(-1)!.endSecond);
    w.intervals.forEach((interval, i) => {
      expect(interval.durationSeconds).toBeGreaterThan(0);
      if (i > 0) expect(interval.startSecond).toBe(w.intervals[i - 1].endSecond);
    });
  });
});
