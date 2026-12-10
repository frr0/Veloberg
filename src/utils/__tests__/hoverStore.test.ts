import { describe, expect, it, vi } from 'vitest';
import { createHoverStore } from '../hoverStore';

describe('createHoverStore', () => {
  it('starts empty and notifies listeners on a new point', () => {
    const store = createHoverStore();
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.get()).toBeNull();
    const point: [number, number] = [45, 7];
    store.set(point);
    expect(store.get()).toBe(point);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the same point is set again, and stops after unsubscribe', () => {
    const store = createHoverStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const point: [number, number] = [45, 7];
    store.set(point);
    store.set(point);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.set(null);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get()).toBeNull();
  });
});
