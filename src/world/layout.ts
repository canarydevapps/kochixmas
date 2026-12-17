/**
 * Shared geometry of the waterfront so the water, promenade, nets, palms and
 * boats all line up. The shore runs along the X axis; the backwater extends
 * into negative Z, the land into positive Z.
 */
export const SHORE_Z = 0
export const WATER_EXTENT = 700
export const PROMENADE_DEPTH = 11
export const PROMENADE_LENGTH = 220
export const PROMENADE_HEIGHT = 1.6
export const SKYLINE_Z = -185

/** Deterministic PRNG (mulberry32) so the scene is identical on every reload. */
export function createRng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Festive palette reused by fireworks, lanterns and signage. */
export const FESTIVE_COLORS = [
  '#ffd36b',
  '#ff7a59',
  '#ff4f8b',
  '#b06bff',
  '#58d3ff',
  '#7dffa8',
  '#fff3c4',
]
