import { describe, expect, it } from 'vitest';
import type { CalendarEvent, ParsedWorkout } from '../../types';
import { convertCalendarEventToWorkout } from '../workoutConverter';

const FTP = 250;

const event = (fields: Partial<CalendarEvent>): CalendarEvent => ({
  id: 1,
  start_date_local: '2026-12-15T07:00:00',
  name: 'Workout',
  category: 'WORKOUT',
  ...fields,
});

/** Every step starts where the previous one ends, and the steps add up to the total. */
function expectContiguous(workout: ParsedWorkout) {
  let second = 0;
  for (const step of workout.intervals) {
    expect(step.startSecond).toBe(second);
    expect(step.endSecond).toBe(second + step.durationSeconds);
    second = step.endSecond;
  }
  expect(workout.totalDurationSeconds).toBe(second);
}

describe('convertCalendarEventToWorkout', () => {
  it('shapes a VO2 max event as warm-up, 6 repeats of 3 min on and off, a steady block and cool-down', () => {
    const workout = convertCalendarEventToWorkout(
      event({ name: 'VO2 Max 6x3', moving_time: 3600, load: 80, description: 'Hard repeats' }),
      FTP
    );

    expect(workout.intervals.map((s) => s.id)).toEqual([
      'warmup-1',
      ...[1, 2, 3, 4, 5, 6].flatMap((i) => [`work-${i}`, `rest-${i}`]),
      'steady-fill',
      'cooldown-end',
    ]);
    expectContiguous(workout);
    expect(workout.totalDurationSeconds).toBe(3600);

    const [warmup, work, rest] = workout.intervals;
    const fill = workout.intervals[workout.intervals.length - 2];
    const cooldown = workout.intervals[workout.intervals.length - 1];
    expect(warmup).toMatchObject({ type: 'Warmup', durationSeconds: 540, targetWattsStart: 125, targetWattsEnd: 188 });
    expect(work).toMatchObject({ durationSeconds: 180, power: 1.15, targetWattsStart: 288, repeatIndex: 1, totalRepeats: 6 });
    expect(rest).toMatchObject({ durationSeconds: 180, power: 0.55, targetWattsStart: 138 });
    expect(fill).toMatchObject({ type: 'SteadyState', durationSeconds: 360, power: 0.65, targetWattsStart: 163 });
    expect(cooldown).toMatchObject({ type: 'Cooldown', durationSeconds: 540, targetWattsStart: 175, targetWattsEnd: 113 });

    expect(workout).toMatchObject({
      title: 'VO2 Max 6x3',
      description: 'Hard repeats',
      author: 'Intervals.icu Calendar',
      sportType: 'Bike',
      estimatedTss: 80,
      avgTargetWatts: 188,
      avgTargetPowerPercent: 0.75,
      intensityFactor: 0.75,
      normalizedTargetWatts: 196,
    });
  });

  it('finds VO2 in the description too', () => {
    const workout = convertCalendarEventToWorkout(event({ name: 'Tuesday', description: '5x3 at vo2 power' }), FTP);
    expect(workout.intervals[1].id).toBe('work-1');
  });

  it('shapes a threshold event as 8-minute blocks at FTP with 4-minute rests between them', () => {
    const workout = convertCalendarEventToWorkout(event({ name: 'Threshold 3x8', moving_time: 3600 }), FTP);

    expect(workout.intervals.map((s) => s.id)).toEqual([
      'warmup-1',
      'thresh-1',
      't-rest-1',
      'thresh-2',
      't-rest-2',
      'thresh-3',
      'steady-fill',
      'cooldown-end',
    ]);
    expectContiguous(workout);
    expect(workout.totalDurationSeconds).toBe(3600);
    expect(workout.intervals[1]).toMatchObject({ durationSeconds: 480, targetWattsStart: 250, totalRepeats: 3 });
    expect(workout.intervals[2]).toMatchObject({ durationSeconds: 240, targetWattsStart: 138 });
  });

  it('treats over-unders as threshold', () => {
    const workout = convertCalendarEventToWorkout(event({ name: 'Sweet Spot Over-Unders' }), FTP);
    expect(workout.intervals[1].id).toBe('thresh-1');
  });

  it('shapes any other event as sweet spot blocks at 88%', () => {
    const workout = convertCalendarEventToWorkout(event({ name: 'Endurance', moving_time: 3600 }), FTP);

    expect(workout.intervals.map((s) => s.id)).toEqual([
      'warmup-1',
      'ss-1',
      'ss-rest-1',
      'ss-2',
      'ss-rest-2',
      'ss-3',
      'steady-fill',
      'cooldown-end',
    ]);
    expectContiguous(workout);
    expect(workout.intervals[1]).toMatchObject({ durationSeconds: 646, power: 0.88, targetWattsStart: 220 });
    expect(workout.intervals[2]).toMatchObject({ durationSeconds: 194 });
  });

  it('fills the missing optional fields: one hour, 55 TSS, a generic title and description', () => {
    const workout = convertCalendarEventToWorkout(event({ name: '' }), FTP);

    expect(workout.title).toBe('Scheduled Workout');
    expect(workout.description).toBe('Workout from Intervals.icu calendar (~55 TSS)');
    expect(workout.estimatedTss).toBe(55);
    expectContiguous(workout);
    expect(workout.totalDurationSeconds).toBe(3600);
  });

  it('reads a zero or negative moving time as one hour', () => {
    const zero = convertCalendarEventToWorkout(event({ moving_time: 0 }), FTP);
    const negative = convertCalendarEventToWorkout(event({ moving_time: -60 }), FTP);
    const missing = convertCalendarEventToWorkout(event({}), FTP);
    expect(zero.totalDurationSeconds).toBe(missing.totalDurationSeconds);
    expect(negative.totalDurationSeconds).toBe(missing.totalDurationSeconds);
  });

  it('lasts as long as the event, whatever its length and shape', () => {
    for (const name of ['VO2 Max', 'Threshold', 'Endurance']) {
      for (const minutes of [30, 45, 60, 75, 90, 120]) {
        const workout = convertCalendarEventToWorkout(event({ name, moving_time: minutes * 60 }), FTP);
        expectContiguous(workout);
        expect(workout.totalDurationSeconds).toBe(minutes * 60);
      }
    }
  });

  it('adds a gap under a minute to the cool-down instead of a tiny block', () => {
    // 10 minutes of sweet spot: the blocks leave 47 s.
    const workout = convertCalendarEventToWorkout(event({ name: 'Short', moving_time: 600 }), FTP);
    expect(workout.intervals.some((s) => s.id === 'steady-fill')).toBe(false);
    expect(workout.intervals[workout.intervals.length - 1].durationSeconds).toBe(90 + 47);
    expect(workout.totalDurationSeconds).toBe(600);
  });

  it('has averages of 0, never NaN, without an FTP', () => {
    const workout = convertCalendarEventToWorkout(event({ name: 'Threshold' }), 0);
    expect(workout.avgTargetWatts).toBe(0);
    expect(workout.avgTargetPowerPercent).toBe(0);
    expect(workout.intensityFactor).toBe(0);
    expect(workout.normalizedTargetWatts).toBe(0);
    expect(workout.intervals.every((s) => s.targetWattsStart === 0)).toBe(true);
  });

  it('keeps at least two blocks on a short event', () => {
    const workout = convertCalendarEventToWorkout(event({ name: 'Short', moving_time: 600 }), FTP);
    expect(workout.intervals.filter((s) => s.id.startsWith('ss-') && !s.id.includes('rest'))).toHaveLength(2);
    expect(workout.intervals[0].durationSeconds).toBe(90);
    expectContiguous(workout);
  });

  it('scales every target with the FTP', () => {
    const workout = convertCalendarEventToWorkout(event({ name: 'Threshold' }), 300);
    expect(workout.intervals[1].targetWattsStart).toBe(300);
    expect(workout.intervals[0]).toMatchObject({ targetWattsStart: 150, targetWattsEnd: 225 });
  });
});
