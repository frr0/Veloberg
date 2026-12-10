type LatLngPoint = [number, number];

/** The chart point under the cursor, readable and observable without React state. */
export function createHoverStore() {
  let value: LatLngPoint | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: LatLngPoint | null) => {
      if (next === value) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type HoverStore = ReturnType<typeof createHoverStore>;
