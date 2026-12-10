// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SIM_WIND_COEFFICIENT, useFreeRide, type FreeRideTrainer } from '../../hooks/useFreeRide';
import { buildWorldTerrain } from '../../services/fit/virtualRoutes';
import type { CyclingPhysicsEngine } from '../../services/physics/speedCalculator';
import type { WorkoutEngine } from '../../services/workout/workoutEngine';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type FreeRide = ReturnType<typeof useFreeRide>;

let root: Root | null = null;
let host: HTMLElement | null = null;

function trainer(ok = true) {
  return {
    setTargetPower: vi.fn(async () => ok),
    setSimulationGrade: vi.fn(async () => ok),
  } satisfies FreeRideTrainer;
}

function mount(t: FreeRideTrainer, opts: { workout?: unknown; engineWatts?: number } = {}) {
  const current: { value: FreeRide | null } = { value: null };
  const currentWorkoutRef = { current: opts.workout ?? null };
  const workoutEngineRef = {
    current: { calculateInstantaneousTargetWatts: () => opts.engineWatts ?? 150 } as unknown as WorkoutEngine,
  };
  const Probe = () => {
    current.value = useFreeRide({
      currentWorkoutRef,
      workoutEngineRef,
      isFreeRide: !opts.workout,
      roadWorld: 'alps',
      trainer: t,
      trainerConnected: true,
    });
    return null;
  };
  host = document.createElement('div');
  root = createRoot(host);
  act(() => root!.render(<Probe />));
  return current;
}

function physics(distance: number) {
  return { getDistanceMeters: () => distance, setRoadGrade: vi.fn() } as unknown as CyclingPhysicsEngine & {
    setRoadGrade: ReturnType<typeof vi.fn>;
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host = null;
});

describe('useFreeRide', () => {
  const terrain = buildWorldTerrain('alps');
  // A distance where the grade differs from the start by at least 0.1 %.
  const far = Array.from({ length: 200 }, (_, i) => i * 50).find(
    (d) => Math.abs(terrain.gradeAt(d) - terrain.gradeAt(0)) >= 0.1
  )!;

  it('sends the road grade to the trainer, and again only when it changes by 0.1 % or more', async () => {
    const t = trainer();
    const ride = mount(t);
    expect(ride.value!.freeRideMode).toBe('sim');

    const engine = physics(0);
    await act(async () => ride.value!.tickRoadGrade(engine, 0.004));
    expect(engine.setRoadGrade).toHaveBeenCalledWith(terrain.gradeAt(0));
    expect(t.setSimulationGrade).toHaveBeenCalledWith(terrain.gradeAt(0), 0.004, SIM_WIND_COEFFICIENT);
    expect(ride.value!.roadGrade).toBe(terrain.gradeAt(0));

    await act(async () => ride.value!.tickRoadGrade(physics(0), 0.004));
    expect(t.setSimulationGrade).toHaveBeenCalledTimes(1);

    await act(async () => ride.value!.tickRoadGrade(physics(far), 0.004));
    expect(t.setSimulationGrade).toHaveBeenCalledTimes(2);
    expect(ride.value!.roadGrade).toBe(terrain.gradeAt(far));
  });

  it('sends the grade again on the next second when the trainer refused it', async () => {
    const t = trainer(false);
    const ride = mount(t);
    await act(async () => ride.value!.tickRoadGrade(physics(0), 0.004));
    await act(async () => ride.value!.tickRoadGrade(physics(0), 0.004));
    expect(t.setSimulationGrade).toHaveBeenCalledTimes(2);
  });

  it('in ERG holds the watts the rider sets, between 50 and 800, and leaves the road flat', async () => {
    const t = trainer();
    const ride = mount(t, { engineWatts: 150 });
    await act(async () => ride.value!.setFreeRideMode('erg'));
    expect(localStorage.getItem('velopulse_free_ride_mode')).toBe('erg');
    // Switching to ERG sends the target at once.
    expect(t.setTargetPower).toHaveBeenLastCalledWith(150);

    let target = 0;
    await act(async () => {
      target = ride.value!.adjustManualWatts(25);
    });
    expect(target).toBe(175);
    expect(ride.value!.freeRideTarget()).toBe(175);
    await act(async () => {
      target = ride.value!.adjustManualWatts(1000);
    });
    expect(target).toBe(800);
    await act(async () => {
      target = ride.value!.adjustManualWatts(-2000);
    });
    expect(target).toBe(50);

    const engine = physics(far);
    await act(async () => ride.value!.tickRoadGrade(engine, 0.004));
    expect(engine.setRoadGrade).toHaveBeenCalledWith(null);
    expect(t.setSimulationGrade).not.toHaveBeenCalled();
  });

  it('follows the workout target when a workout is loaded, even after a manual change', async () => {
    const ride = mount(trainer(), { workout: { name: 'w' }, engineWatts: 240 });
    expect(ride.value!.roadSimActive).toBe(false);
    await act(async () => {
      ride.value!.adjustManualWatts(10);
    });
    expect(ride.value!.freeRideTarget()).toBe(240);
  });
});
