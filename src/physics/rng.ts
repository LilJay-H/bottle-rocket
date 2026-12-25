/**
 * Pure deterministic PRNG (Mulberry32). Zero non-deterministic RNG usage.
 */
export interface SeededRng {
  next(): number; // [0, 1)
  range(min: number, max: number): number;
  readonly seed: number;
}

export function createRng(seed: number): SeededRng {
  let state = (seed >>> 0) || 0x9e3779b9;
  return {
    seed: state,
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    range(min: number, max: number): number {
      return min + (max - min) * this.next();
    },
  };
}
