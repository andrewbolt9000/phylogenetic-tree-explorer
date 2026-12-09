const MULTIPLIER = 1664525;
const INCREMENT = 1013904223;
const MODULUS = 4294967296;

/**
 * Deterministic linear congruential generator returning values in [0, 1).
 *
 * The recurrence and constants match the default random source inside the
 * installed d3-force 3.0.1, so seed 1 reproduces D3's default sequence.
 */
export function createSeededRandom(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed >= MODULUS) {
    throw new RangeError(`Random seed must be an integer in [0, ${MODULUS}); received ${String(seed)}.`);
  }
  let state = seed;
  return () => {
    state = (MULTIPLIER * state + INCREMENT) % MODULUS;
    return state / MODULUS;
  };
}
