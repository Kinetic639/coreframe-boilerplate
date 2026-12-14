/**
 * Deterministic randomness for games: the seat order at the start and bot moves
 * come from a seed stored with the game, so a game can be replayed exactly.
 * Engines themselves never use randomness.
 */

/** A source of numbers in [0, 1) */
export type Rng = () => number;

/** 32-bit hash of a string (FNV-1a), to turn a stored seed into a number */
export function hashSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32: small, fast and good enough for games (not for security) */
export function createRng(seed: number | string): Rng {
  let state = typeof seed === "string" ? hashSeed(seed) : seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Whole number in [0, max) */
export function randomInt(rng: Rng, max: number): number {
  return Math.floor(rng() * max);
}

/** One item of a non-empty list */
export function pick<T>(rng: Rng, items: readonly T[]): T {
  if (items.length === 0) throw new Error("pick: empty list");
  return items[randomInt(rng, items.length)] as T;
}

/** A shuffled copy (Fisher–Yates) */
export function shuffle<T>(rng: Rng, items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(rng, i + 1);
    const swap = result[i] as T;
    result[i] = result[j] as T;
    result[j] = swap;
  }
  return result;
}
