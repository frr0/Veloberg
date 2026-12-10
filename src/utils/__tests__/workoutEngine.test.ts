import { describe, expect, it } from 'vitest';
import { WorkoutEngine, type WorkoutEngineState } from '../../services/workout/workoutEngine';
import type { ParsedWorkout, WorkoutInterval, WorkoutIntervalType } from '../../types';

// Intervals are built by hand (power as a fraction of FTP), so the engine is
// tested on its own and not through the .zwo parser.

function interval(
  type: WorkoutIntervalType,
  durationSeconds: number,
  powerLow: number,
  powerHigh = powerLow,
  extra: Partial<WorkoutInterval> = {}
): Omit<WorkoutInterval, 'startSecond' | 'endSecond' | 'id'> {
  return {
    type,
    durationSeconds,
    powerLow,
    powerHigh,
    power: (powerLow + powerHigh) / 2,
    targetWattsStart: 0,
    targetWattsEnd: 0,
    ...extra,
  };
}

function workout(...blocks: ReturnType<typeof interval>[]): ParsedWorkout {
  let t = 0;
  const intervals = blocks.map((b, i) => {
    const full = { ...b, id: `i${i}`, startSecond: t, endSecond: t + b.durationSeconds };
    t += b.durationSeconds;
    return full as WorkoutInterval;
  });
  return {
    title: 'Test',
    author: 'Test',
    description: '',
    sportType: 'bike',
    intervals,
    totalDurationSeconds: t,
    avgTargetPowerPercent: 0,
    avgTargetWatts: 0,
    normalizedTargetWatts: 0,
    estimatedTss: 0,
    intensityFactor: 0,
  };
}

function setup(w: ParsedWorkout | null, ftp = 200) {
  const engine = new WorkoutEngine(ftp, false);
  const states: WorkoutEngineState[] = [];
  const targets: number[] = [];
  let finished = 0;
  engine.setCallbacks(
    (s) => states.push(s),
    (watts) => targets.push(watts),
    () => finished++
  );
  if (w) engine.loadWorkout(w);
  targets.length = 0;
  const ticks = (n: number) => {
    for (let i = 0; i < n; i++) engine.tick();
  };
  return { engine, states, targets, ticks, finished: () => finished };
}

const RAMP_THEN_STEADY = workout(
  interval('Ramp', 10, 0.5, 1.0),
  interval('SteadyState', 5, 0.9, 0.9, { cadence: 95, text: 'Hold it' }),
  interval('Cooldown', 4, 0.6, 0.4)
);

describe('WorkoutEngine', () => {
  it('holds 65 % of FTP, with the ERG bias, when no workout is loaded', () => {
    const { engine } = setup(null, 300);
    expect(engine.calculateInstantaneousTargetWatts()).toBe(195);
    engine.setErgBias(110);
    expect(engine.calculateInstantaneousTargetWatts()).toBe(215);
  });

  it('does nothing on tick until started', () => {
    const { engine, ticks, states } = setup(RAMP_THEN_STEADY);
    ticks(3);
    expect(states).toEqual([]);
    expect(engine.getState()).toMatchObject({ status: 'idle', workoutElapsedSeconds: 0 });
  });

  it('starts at the first interval and sends its target', () => {
    const { engine, states, targets } = setup(RAMP_THEN_STEADY);
    engine.start();
    expect(targets).toEqual([100]);
    expect(states.at(-1)).toMatchObject({
      status: 'running',
      currentIntervalIndex: 0,
      instantaneousTargetPower: 100,
      workoutRemainingSeconds: 19,
    });
  });

  it('ramps the target second by second, then holds the steady step', () => {
    const { engine, targets, ticks } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(15);
    expect(targets).toEqual([
      100, // start: 50 % of 200 W
      110, 120, 130, 140, 150, 160, 170, 180, 190, // ramp, 10 W per second
      180, 180, 180, 180, 180, // second 10: steady 90 %, until second 14
      120, // second 15: cooldown starts at 60 %
    ]);
  });

  it('ramps down during a cooldown', () => {
    const { engine, targets, ticks } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(18);
    expect(targets.slice(-4)).toEqual([120, 110, 100, 90]);
  });

  it('reports cadence, text, next interval and progress', () => {
    const { engine, ticks } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(12);
    expect(engine.getState()).toMatchObject({
      currentIntervalIndex: 1,
      intervalElapsedSeconds: 2,
      intervalRemainingSeconds: 3,
      workoutElapsedSeconds: 12,
      workoutRemainingSeconds: 7,
      instantaneousTargetCadence: 95,
      intervalTextPrompt: 'Hold it',
      intervalProgressPercent: 40,
    });
    expect(engine.getState().nextInterval?.type).toBe('Cooldown');
    expect(engine.getState().workoutProgressPercent).toBeCloseTo((12 / 19) * 100, 6);
  });

  it('finishes once at the end of the last interval', () => {
    const { engine, ticks, finished, states } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(18);
    expect(finished()).toBe(0);
    ticks(1);
    expect(finished()).toBe(1);
    expect(states.at(-1)?.status).toBe('finished');
    ticks(5);
    engine.finish();
    expect(finished()).toBe(1);
  });

  it('starts again from the first second after finishing, and finishes once per run', () => {
    const { engine, ticks, finished } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(19);
    expect(finished()).toBe(1);
    engine.start();
    expect(engine.getState()).toMatchObject({
      status: 'running',
      currentIntervalIndex: 0,
      workoutElapsedSeconds: 0,
      instantaneousTargetPower: 100,
    });
    ticks(1);
    expect(finished()).toBe(1);
    ticks(18);
    expect(finished()).toBe(2);
  });

  it('stops counting while paused and continues on resume', () => {
    const { engine, ticks } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(3);
    engine.pause();
    ticks(10);
    expect(engine.getState()).toMatchObject({ status: 'paused', workoutElapsedSeconds: 3 });
    engine.resume();
    ticks(1);
    expect(engine.getState()).toMatchObject({ status: 'running', workoutElapsedSeconds: 4 });
  });

  it('keeps the position when start is called again after a pause', () => {
    const { engine, ticks } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(4);
    engine.pause();
    engine.start();
    expect(engine.getState()).toMatchObject({ status: 'running', workoutElapsedSeconds: 4 });
  });

  it('goes back to the beginning on stop', () => {
    const { engine, ticks } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(12);
    engine.stop();
    expect(engine.getState()).toMatchObject({
      status: 'idle',
      currentIntervalIndex: 0,
      intervalElapsedSeconds: 0,
      workoutElapsedSeconds: 0,
    });
  });

  it('skips forward to the start of the next interval, and finishes from the last one', () => {
    const { engine, ticks, finished } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(3);
    engine.skipInterval();
    expect(engine.getState()).toMatchObject({
      currentIntervalIndex: 1,
      intervalElapsedSeconds: 0,
      workoutElapsedSeconds: 10,
      instantaneousTargetPower: 180,
    });
    engine.skipInterval();
    engine.skipInterval();
    expect(finished()).toBe(1);
  });

  it('skips back to the previous interval within 5 s, otherwise restarts the current one', () => {
    const { engine, ticks } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(12); // 2 s into the steady step
    engine.skipInterval(false);
    expect(engine.getState()).toMatchObject({ currentIntervalIndex: 0, workoutElapsedSeconds: 0 });

    ticks(7); // 7 s into the ramp
    engine.skipInterval(false);
    expect(engine.getState()).toMatchObject({
      currentIntervalIndex: 0,
      intervalElapsedSeconds: 0,
      workoutElapsedSeconds: 0,
    });

    engine.skipInterval(false); // already at the first interval
    expect(engine.getState().currentIntervalIndex).toBe(0);
  });

  it('treats exactly 5 s into an interval as still near its start', () => {
    const { engine, ticks } = setup(
      workout(interval('SteadyState', 10, 0.5), interval('SteadyState', 10, 0.8))
    );
    engine.start();
    ticks(15); // 5 s into the second step
    engine.skipInterval(false);
    expect(engine.getState()).toMatchObject({ currentIntervalIndex: 0, workoutElapsedSeconds: 0 });
    ticks(16); // 6 s into the second step
    engine.skipInterval(false);
    expect(engine.getState()).toMatchObject({ currentIntervalIndex: 1, workoutElapsedSeconds: 10 });
  });

  it('reset goes back to the first second without changing the status', () => {
    const { engine, ticks } = setup(RAMP_THEN_STEADY);
    engine.start();
    ticks(12);
    engine.reset();
    expect(engine.getState()).toMatchObject({
      status: 'running',
      currentIntervalIndex: 0,
      workoutElapsedSeconds: 0,
      instantaneousTargetPower: 100,
    });
  });

  it('plays no sound and still works when sound is toggled without audio', () => {
    const { engine, ticks, targets } = setup(RAMP_THEN_STEADY);
    engine.setSoundEnabled(true);
    engine.start();
    ticks(3);
    engine.setSoundEnabled(false);
    ticks(1);
    expect(targets).toEqual([100, 110, 120, 130, 140]);
  });

  it('scales the target with the ERG bias, clamped to 50-150 %', () => {
    const { engine, targets } = setup(workout(interval('SteadyState', 60, 1.0)));
    engine.start();
    engine.adjustErgBias(5);
    engine.adjustErgBias(100);
    engine.setErgBias(10);
    expect(targets).toEqual([200, 210, 300, 100]);
    expect(engine.getState().ergBiasPercent).toBe(50);
  });

  it('recalculates the target when the FTP changes', () => {
    const { engine, targets } = setup(workout(interval('SteadyState', 60, 0.75)));
    engine.start();
    engine.setFtp(280);
    expect(targets).toEqual([150, 210]);
  });

  it('never asks for negative power', () => {
    const { engine } = setup(workout(interval('SteadyState', 60, -0.2)));
    engine.start();
    expect(engine.calculateInstantaneousTargetWatts()).toBe(0);
  });

  it('keeps a zero-length ramp at its starting power', () => {
    const { engine } = setup(workout(interval('Ramp', 0, 0.6, 1.2), interval('SteadyState', 10, 0.5)));
    engine.start();
    expect(engine.calculateInstantaneousTargetWatts()).toBe(120);
  });

  it('clears the workout and returns to the free-ride target', () => {
    const { engine } = setup(RAMP_THEN_STEADY);
    engine.start();
    engine.clearWorkout();
    expect(engine.calculateInstantaneousTargetWatts()).toBe(130);
    expect(engine.getState()).toMatchObject({ currentInterval: null, nextInterval: null });
  });
});
