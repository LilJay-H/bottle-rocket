/**
 * Pure deterministic PRNG (Mulberry32) & multi-stream seed derivation.
 * Zero non-deterministic RNG or browser API usage.
 */
export interface SeededRng {
  next(): number; // [0, 1)
  range(min: number, max: number): number;
  readonly seed: number;
}

export const RNG_DOMAIN_WEATHER = 0x57454154; // 'WEAT'
export const RNG_DOMAIN_FLIGHT = 0x464c4754; // 'FLGT'
export const RNG_DOMAIN_GENERAL = 0x47454e52; // 'GENR'

function hashDomainTag(domainTag: number | string): number {
  if (typeof domainTag === 'number') {
    return domainTag >>> 0;
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < domainTag.length; i++) {
    h ^= domainTag.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function mix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Derive an isolated, deterministic 32-bit stream seed from (masterSeed, domainTag, index).
 * Keeps weather RNG and flight RNG completely independent so neither perturbs the other.
 */
export function deriveStreamSeed(
  masterSeed: number,
  domainTag: number | string,
  index: number
): number {
  const s = (Math.floor(masterSeed) >>> 0) ^ 0x9e3779b9;
  const tag = hashDomainTag(domainTag);
  const idx = Math.floor(index) >>> 0;

  let h = mix32(s ^ Math.imul(tag, 0x9e3779b1));
  h = mix32(h ^ Math.imul((idx + 1) >>> 0, 0x85ebca77));
  return h === 0 ? 0x9e3779b9 : h;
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
