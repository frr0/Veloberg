import type { VirtualWorldId as RoadWorld } from '../services/fit/worldShapes';

export function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** How high the ground beside the road rises, 92 m out (valley sides). */
export const SLOPE_RISE: Record<RoadWorld, number> = { valley: 18, alps: 70, coast: 0, city: 0, paris: 0, cross: 10 };

/** Height of the ground beside the road, without the small bumps; for trees and houses. */
export const slopeLift = (world: RoadWorld, offset: number, roadHalfWidth: number) =>
  ((Math.max(0, Math.abs(offset) - roadHalfWidth) / 92) ** 2) * SLOPE_RISE[world];
