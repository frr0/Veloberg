import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CyclingPhysicsEngine } from '../../services/physics/speedCalculator';
import type { UserSettings } from '../../types';
import { DEFAULT_SETTINGS } from '../userSettings';

function makeSettings(overrides: Partial<UserSettings> = {}): UserSettings {
  return {
    ...DEFAULT_SETTINGS,
    riderWeightKg: 75,
    bikeWeightKg: 9,
    cda: 0.32,
    crr: 0.004,
    gradientPercent: 0,
    ...overrides,
  };
}

describe('CyclingPhysicsEngine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays at rest when stepping with zero or negative power from rest', () => {
    const engine = new CyclingPhysicsEngine(makeSettings({ gradientPercent: 0 }));

    for (let i = 0; i < 20; i++) {
      const state = engine.step(0, 0, 0.5);
      expect(state).toEqual({
        currentVelocityMps: 0,
        currentVelocityKmh: 0,
        currentVelocityMph: 0,
        steadyStateKmh: 0,
        acceleration: 0,
        totalDistanceMeters: 0,
      });
    }
    expect(engine.getDistanceMeters()).toBe(0);

    const uphillEngine = new CyclingPhysicsEngine(makeSettings({ gradientPercent: 6 }));
    const negState = uphillEngine.step(-25, 80, 1.0);
    expect(negState.currentVelocityMps).toBe(0);
    expect(negState.totalDistanceMeters).toBe(0);
    expect(uphillEngine.calculateSteadyStateVelocity(0)).toBe(0);
    expect(uphillEngine.calculateSteadyStateVelocity(-50)).toBe(0);
  });

  it('converges to the reported steady-state speed under constant power', () => {
    const engine = new CyclingPhysicsEngine(makeSettings());
    const powerWatts = 220;
    const expectedMps = engine.calculateSteadyStateVelocity(powerWatts);
    expect(expectedMps).toBeGreaterThan(0);

    const first = engine.step(powerWatts, 90, 0.5);
    expect(first.acceleration).toBeGreaterThan(0);
    expect(first.currentVelocityMps).toBeGreaterThan(0);
    expect(first.currentVelocityKmh).toBeLessThan(first.steadyStateKmh);

    let last = first;
    for (let i = 0; i < 300; i++) {
      const next = engine.step(powerWatts, 90, 0.5);
      expect(next.currentVelocityMps).toBeGreaterThanOrEqual(last.currentVelocityMps);
      last = next;
    }

    expect(last.currentVelocityMps).toBeCloseTo(expectedMps, 2);
    expect(last.currentVelocityKmh).toBe(last.steadyStateKmh);
    expect(last.acceleration).toBeCloseTo(0, 2);
  });

  it('coasts back to a full stop on flat ground when power drops to zero', () => {
    const engine = new CyclingPhysicsEngine(makeSettings({ gradientPercent: 0 }));
    for (let i = 0; i < 120; i++) {
      engine.step(200, 85, 0.5);
    }
    expect(engine.step(200, 85, 0.5).currentVelocityMps).toBeGreaterThan(8);

    let state = engine.step(0, 0, 0.5);
    expect(state.acceleration).toBeLessThan(0);
    for (let i = 0; i < 400; i++) {
      state = engine.step(0, 0, 0.5);
    }
    expect(state.currentVelocityMps).toBe(0);
    expect(state.acceleration).toBe(0);
  });

  it('produces lower steady-state speeds on steeper grades', () => {
    const grades = [-3, 0, 3, 6, 10];
    const steadySpeedsMps = grades.map((gradientPercent) => {
      const engine = new CyclingPhysicsEngine(makeSettings({ gradientPercent }));
      return engine.calculateSteadyStateVelocity(250);
    });

    for (let i = 1; i < steadySpeedsMps.length; i++) {
      expect(steadySpeedsMps[i]).toBeLessThan(steadySpeedsMps[i - 1]);
    }

    // Dynamic simulation also converges to a lower speed on an uphill grade than on flat.
    const flat = new CyclingPhysicsEngine(makeSettings({ gradientPercent: 0 }));
    const climb = new CyclingPhysicsEngine(makeSettings({ gradientPercent: 7 }));
    let flatState = flat.step(250, 90, 0.5);
    let climbState = climb.step(250, 90, 0.5);
    for (let i = 0; i < 240; i++) {
      flatState = flat.step(250, 90, 0.5);
      climbState = climb.step(250, 90, 0.5);
    }
    expect(climbState.currentVelocityKmh).toBe(climbState.steadyStateKmh);
    expect(flatState.currentVelocityKmh).toBe(flatState.steadyStateKmh);
    expect(climbState.currentVelocityMps).toBeLessThan(flatState.currentVelocityMps);
  });

  it('overrides settings grade with setRoadGrade and reverts on setRoadGrade(null)', () => {
    const engine = new CyclingPhysicsEngine(makeSettings({ gradientPercent: 4 }));
    const settingsGradeMps = engine.calculateSteadyStateVelocity(240);

    engine.setRoadGrade(9);
    const steeperRoadMps = engine.calculateSteadyStateVelocity(240);
    expect(steeperRoadMps).toBeLessThan(settingsGradeMps);

    // 0% road grade must override a non-zero settings grade rather than falling back.
    engine.setRoadGrade(0);
    const flatRoadMps = engine.calculateSteadyStateVelocity(240);
    expect(flatRoadMps).toBeGreaterThan(settingsGradeMps);

    engine.setRoadGrade(null);
    expect(engine.calculateSteadyStateVelocity(240)).toBe(settingsGradeMps);
    const state = engine.step(240, 85, 0.5);
    expect(state.steadyStateKmh).toBe(Number((settingsGradeMps * 3.6).toFixed(1)));
  });

  it('applies updated rider and bike parameters via updateSettings', () => {
    const engine = new CyclingPhysicsEngine(makeSettings({ gradientPercent: 8, riderWeightKg: 65 }));
    const lighterClimbMps = engine.calculateSteadyStateVelocity(250);

    engine.updateSettings(makeSettings({ gradientPercent: 8, riderWeightKg: 90 }));
    const heavierClimbMps = engine.calculateSteadyStateVelocity(250);

    expect(heavierClimbMps).toBeLessThan(lighterClimbMps);
  });

  it('accumulates distance over updates and starts from d after reset(d)', () => {
    const engine = new CyclingPhysicsEngine(makeSettings());

    let prevDistance = 0;
    for (let i = 0; i < 20; i++) {
      const state = engine.step(200, 90, 0.5);
      expect(engine.getDistanceMeters()).toBeGreaterThan(prevDistance);
      expect(state.totalDistanceMeters).toBe(Number(engine.getDistanceMeters().toFixed(1)));
      prevDistance = engine.getDistanceMeters();
    }

    // Reset to an explicit starting offset: velocity drops to 0 and distance continues from d.
    engine.reset(1250.4);
    expect(engine.getDistanceMeters()).toBe(1250.4);
    const atRestAfterReset = engine.step(0, 0, 1.0);
    expect(atRestAfterReset.currentVelocityMps).toBe(0);
    expect(atRestAfterReset.totalDistanceMeters).toBe(1250.4);

    const movingAgain = engine.step(250, 90, 1.0);
    expect(engine.getDistanceMeters()).toBeCloseTo(1250.4 + movingAgain.currentVelocityMps * 1.0, 1);
    expect(movingAgain.totalDistanceMeters).toBeGreaterThan(1250.4);

    // Default reset() returns distance to 0.
    engine.reset();
    expect(engine.getDistanceMeters()).toBe(0);
  });

  it('reports consistent m/s, km/h, and mph conversions including at the 35 m/s velocity cap', () => {
    const engine = new CyclingPhysicsEngine(makeSettings());

    for (const watts of [100, 200, 350]) {
      let prevDistance = engine.getDistanceMeters();
      let state = engine.step(watts, 90, 1.0);
      for (let i = 0; i < 250; i++) {
        prevDistance = engine.getDistanceMeters();
        state = engine.step(watts, 90, 1.0);
        // With dt = 1.0 s, the distance increment equals the exact internal velocityMps.
        const internalMps = engine.getDistanceMeters() - prevDistance;
        expect(state.currentVelocityMps).toBe(Number(internalMps.toFixed(2)));
        expect(state.currentVelocityKmh).toBe(Number((internalMps * 3.6).toFixed(1)));
        expect(state.currentVelocityMph).toBe(Number((internalMps * 2.23694).toFixed(1)));
      }
      const steadyMps = engine.calculateSteadyStateVelocity(watts);
      expect(state.currentVelocityMps).toBeCloseTo(steadyMps, 2);
      expect(state.currentVelocityKmh).toBe(state.steadyStateKmh);
      expect(Math.abs(state.currentVelocityKmh - state.currentVelocityMps * 3.6)).toBeLessThanOrEqual(0.1);
      expect(Math.abs(state.currentVelocityMph - state.currentVelocityMps * 2.23694)).toBeLessThanOrEqual(0.1);
    }

    // Power above the ~8.4 kW aero drag at 35 m/s hits the 35 m/s velocity cap.
    engine.setRoadGrade(-20);
    let capped = engine.step(8000, 110, 0.5);
    for (let i = 0; i < 60; i++) {
      capped = engine.step(8000, 110, 0.5);
    }
    expect(capped.currentVelocityMps).toBe(35);
    expect(capped.currentVelocityKmh).toBe(126);
    expect(capped.currentVelocityMph).toBe(Number((35 * 2.23694).toFixed(1)));
  });

  it('derives dt from controlled fake timers and clamps implicit time deltas to [0.01, 1.0] s', () => {
    const engineFromTimer = new CyclingPhysicsEngine(makeSettings());
    const engineExplicit = new CyclingPhysicsEngine(makeSettings());

    // Advance wall-clock time by 250 ms -> implicit dt = 0.25 s.
    vi.advanceTimersByTime(250);
    const timerState1 = engineFromTimer.step(200, 90);
    const explicitState1 = engineExplicit.step(200, 90, 0.25);
    expect(timerState1).toEqual(explicitState1);
    expect(engineFromTimer.getDistanceMeters()).toBe(engineExplicit.getDistanceMeters());

    // Zero elapsed time clamps implicit dt up to 0.01 s.
    const timerStateMin = engineFromTimer.step(200, 90);
    const explicitStateMin = engineExplicit.step(200, 90, 0.01);
    expect(timerStateMin).toEqual(explicitStateMin);

    // Large pause (5 seconds) clamps implicit dt down to 1.0 s.
    vi.advanceTimersByTime(5000);
    const timerStateMax = engineFromTimer.step(200, 90);
    const explicitStateMax = engineExplicit.step(200, 90, 1.0);
    expect(timerStateMax).toEqual(explicitStateMax);

    // reset() refreshes lastUpdateTime so time elapsed before reset does not carry over.
    vi.advanceTimersByTime(5000);
    engineFromTimer.reset(100);
    engineExplicit.reset(100);
    vi.advanceTimersByTime(400);
    expect(engineFromTimer.step(200, 90)).toEqual(engineExplicit.step(200, 90, 0.4));
  });
});
