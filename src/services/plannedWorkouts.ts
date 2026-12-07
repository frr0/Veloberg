/**
 * Workouts added to the calendar from the Veloberg library. With an account they
 * are calendar_events rows of provider 'manual' (so they follow the user to every
 * device); otherwise they live on this device.
 */
import type { CalendarEvent } from '../types/intervals';
import { LibraryWorkout, textOf, workoutDuration } from './workout/library';
import { scopedStorageKey } from './localWorkouts';
import { supabase } from './supabase/client';

export type PlannedStore = { kind: 'account'; userId: string } | { kind: 'device' };

export interface PlannedDraft {
  /** YYYY-MM-DD */
  date: string;
  workout: LibraryWorkout;
  planId?: string;
  planName?: string;
  week?: number;
}

const DEVICE_KEY = 'velopulse_planned_workouts';

/** Training load estimated from the steps (normalised power, no device needed). */
export function estimateLoad(workout: LibraryWorkout): number {
  let secs = 0;
  let sum4 = 0;
  const add = (duration: number, power: number) => {
    secs += duration;
    sum4 += duration * power ** 4;
  };
  for (const step of workout.steps) {
    if (step[0] === 's') add(step[1], step[2]);
    else if (step[0] === 'w' || step[0] === 'c') add(step[1], (step[2] + step[3]) / 2);
    else if (step[0] === 'i') {
      add(step[1] * step[2], step[3]);
      add(step[1] * step[4], step[5]);
    } else if (step[0] === 'm') add(step[1], 1.5);
    else if (step[0] === 'f') add(step[1], step[2]);
  }
  if (secs === 0) return 0;
  const intensity = (sum4 / secs) ** 0.25;
  return Math.round((secs / 3600) * intensity * intensity * 100);
}

function toEvent(draft: PlannedDraft): CalendarEvent {
  const { workout } = draft;
  const planLine = draft.planName
    ? `${draft.planName}${draft.week ? ` · W${draft.week}` : ''}\n`
    : '';
  return {
    id: `lib-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
    start_date_local: `${draft.date}T00:00:00`,
    name: workout.name,
    type: 'Ride',
    category: 'WORKOUT',
    moving_time: workoutDuration(workout),
    load: estimateLoad(workout),
    description: planLine + textOf(workout.description),
    workout_id: workout.id,
    plan_id: draft.planId,
    plan_name: draft.planName,
  };
}

export function loadDevicePlanned(): CalendarEvent[] {
  try {
    const raw = localStorage.getItem(scopedStorageKey(DEVICE_KEY));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveDevicePlanned(events: CalendarEvent[]): void {
  try {
    localStorage.setItem(scopedStorageKey(DEVICE_KEY), JSON.stringify(events));
  } catch {
    // storage full or blocked: kept until the page is closed
  }
}

export async function addPlanned(store: PlannedStore, drafts: PlannedDraft[]): Promise<CalendarEvent[]> {
  const events = drafts.map(toEvent);
  if (store.kind === 'device' || !supabase) {
    saveDevicePlanned([...loadDevicePlanned(), ...events]);
    return events;
  }
  const { error } = await supabase.from('calendar_events').insert(
    events.map((ev) => ({
      user_id: store.userId,
      provider: 'manual',
      external_id: String(ev.id),
      start_date_local: ev.start_date_local,
      name: ev.name,
      type: ev.type,
      category: ev.category,
      moving_time_s: ev.moving_time,
      load: ev.load,
      description: ev.description,
      raw_data: { workout_id: ev.workout_id, plan_id: ev.plan_id ?? null, plan_name: ev.plan_name ?? null },
    }))
  );
  if (error) throw error;
  return events;
}

export async function removePlanned(store: PlannedStore, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  if (store.kind === 'device' || !supabase) {
    const gone = new Set(ids);
    saveDevicePlanned(loadDevicePlanned().filter((ev) => !gone.has(String(ev.id))));
    return;
  }
  const { error } = await supabase
    .from('calendar_events')
    .delete()
    .eq('user_id', store.userId)
    .eq('provider', 'manual')
    .in('external_id', ids);
  if (error) throw error;
}
