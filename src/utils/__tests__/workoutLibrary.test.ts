import { describe, expect, it } from 'vitest';
import { LIBRARY_PLANS, LIBRARY_WORKOUTS, workoutDuration, workoutToZwo } from '../../services/workout/library';

describe('workout library', () => {
  it('has unique ids', () => {
    const ids = LIBRARY_WORKOUTS.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every workout a sensible length and a .zwo with one element per step', () => {
    for (const workout of LIBRARY_WORKOUTS) {
      const secs = workoutDuration(workout);
      expect(secs, workout.id).toBeGreaterThanOrEqual(25 * 60);
      expect(secs, workout.id).toBeLessThanOrEqual(2.5 * 3600);
      const zwo = workoutToZwo(workout);
      const elements = zwo.match(/<(Warmup|SteadyState|IntervalsT|Cooldown|MaxEffort|FreeRide) /g) ?? [];
      expect(elements.length, workout.id).toBe(workout.steps.length);
      expect(zwo, workout.id).not.toMatch(/undefined|NaN/);
    }
  });

  it('plans only use workouts of the library, on valid days', () => {
    const ids = new Set(LIBRARY_WORKOUTS.map((w) => w.id));
    for (const plan of LIBRARY_PLANS) {
      for (const week of plan.weeks) {
        const days = week.days.map(([day]) => day);
        expect(new Set(days).size, plan.id).toBe(days.length);
        for (const [day, id] of week.days) {
          expect(day >= 0 && day <= 6, plan.id).toBe(true);
          expect(ids.has(id), `${plan.id} ${id}`).toBe(true);
        }
      }
    }
  });
});
