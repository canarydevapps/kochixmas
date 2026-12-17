/**
 * bursts.ts — the catalogue of things a shell can do when it breaks.
 *
 * This is DATA, not behaviour: every entry is a plain description of how many
 * stars a break throws, how fast, how long they live and how they fall. The
 * engine reads it and does the physics. Keeping them apart is what makes the
 * whole show testable in Node — `planMidnightShow()` can be checked for shape
 * and particle budget without a GPU anywhere near it.
 *
 * The names are the real ones. A pyrotechnician would recognise every entry,
 * and the numbers are picked to match what each actually looks like rather
 * than to be convenient:
 *
 *   * peony          — the default. A sphere of coloured stars with no tail.
 *   * chrysanthemum  — a peony whose stars leave glittering tails.
 *   * willow         — few, heavy, long-burning stars that keep their speed and
 *                      fall in long curtains. The slowest, saddest, best one.
 *   * palm           — a handful of thick rising arms that arc over. Big and
 *                      sparse, fired low so it reads against the water.
 *   * ring           — a flat ring of stars, tilted to a random plane. Reads as
 *                      a ring only from some angles, which is true of the real
 *                      thing too.
 *   * crossette      — a few fat stars that each split into four at right
 *                      angles, drawing a grid across the sky.
 *   * strobe         — stars that flash rather than glow. No tails, long life.
 *   * crackle        — the loud one: a dense cloud of very short, very fast
 *                      white-gold sparks.
 *   * doubleBreak    — a hard core inside a soft shell: two concentric spheres
 *                      of different colour and speed.
 *   * saluteMine     — not a shell at all. A ground mine on the barge that
 *                      fires a fan of stars straight up out of the water. Used
 *                      on the beat because it is instant — no flight time.
 */

export type BurstKind =
  | 'peony'
  | 'chrysanthemum'
  | 'willow'
  | 'palm'
  | 'ring'
  | 'crossette'
  | 'strobe'
  | 'crackle'
  | 'doubleBreak'
  | 'saluteMine'

/** How the stars of a break behave once they are in the air. */
export type BurstSpec = {
  kind: BurstKind
  /** Stars thrown at size factor 1. The engine scales and clamps this. */
  stars: number
  /** Metres per second, before the per-star spread below. */
  speed: number
  /** Multiplies `speed` per star, as [min, max]. Wider = fluffier break. */
  speedSpread: readonly [number, number]
  /** Seconds a star burns, as [min, max]. */
  life: readonly [number, number]
  /** Per-second velocity retention. 1 = none, 0.95 = heavy air braking. */
  drag: number
  /** Multiplies gravity. Willow stars are heavy; strobe stars hang. */
  weight: number
  /** Point size in metres for the engine's size attenuation. */
  starSize: number
  /**
   * Glitter tails per star per second. 0 = a clean peony.
   *
   * Tuned against the POOL, not against taste. A chrysanthemum throws 132 stars
   * and each tail lives about half a second, so every point of `tailRate` here
   * costs roughly 66 live particles for as long as the break lasts — and
   * fourteen shells break together at T-0. Measured peak with these numbers is
   * in the report; leave headroom, because a pool that saturates during the
   * wall drops STARS, which is the one moment of the year that cannot be thin.
   */
  tailRate: number
  /** Stars flash on and off rather than fading smoothly. */
  flicker: boolean
  /**
   * Shape of the break.
   * `sphere` — even over the whole sphere (the usual).
   * `ring`   — a flat ring in a random plane.
   * `fan`    — a cone pointing up, for mines.
   * `arms`   — a sphere, but only a few directions, each one thick.
   */
  shape: 'sphere' | 'ring' | 'fan' | 'arms'
  /** Each star splits into this many at `splitAt` seconds. 0 = never. */
  split: number
  splitAt: number
  /** A second, inner break of this kind. The shell-within-a-shell. */
  core?: { stars: number; speed: number; life: readonly [number, number] }
  /**
   * Relative sky flash this break throws onto the crowd and the water.
   * A salute is almost all flash and very little picture; a willow is the
   * opposite. The engine turns this into the single point light's intensity.
   */
  flash: number
  /**
   * Metres the break should be above the water when it goes off, as
   * [min, max]. Mines are at water level by definition.
   */
  altitude: readonly [number, number]
}

const SPEC: Record<BurstKind, BurstSpec> = {
  peony: {
    kind: 'peony',
    stars: 118,
    speed: 17,
    speedSpread: [0.86, 1.08],
    life: [1.7, 2.6],
    drag: 0.975,
    weight: 1,
    starSize: 1.75,
    tailRate: 0,
    flicker: false,
    shape: 'sphere',
    split: 0,
    splitAt: 0,
    flash: 1,
    altitude: [62, 104],
  },
  chrysanthemum: {
    kind: 'chrysanthemum',
    stars: 132,
    speed: 15.5,
    speedSpread: [0.8, 1.1],
    life: [2.1, 3.2],
    drag: 0.968,
    weight: 1.05,
    starSize: 1.85,
    tailRate: 9.5,
    flicker: false,
    shape: 'sphere',
    split: 0,
    splitAt: 0,
    flash: 1.05,
    altitude: [66, 108],
  },
  willow: {
    kind: 'willow',
    // Few stars, but each one is on screen for four seconds and trails the
    // whole time, so this is the most expensive entry in the catalogue.
    stars: 74,
    speed: 13,
    speedSpread: [0.9, 1.04],
    life: [3.6, 4.8],
    // Barely any drag: a willow star keeps going until gravity turns it over,
    // which is exactly what draws the long curtain.
    drag: 0.996,
    weight: 1.22,
    starSize: 2.1,
    tailRate: 5.5,
    flicker: false,
    shape: 'sphere',
    split: 0,
    splitAt: 0,
    flash: 0.8,
    altitude: [86, 118],
  },
  palm: {
    kind: 'palm',
    stars: 40,
    speed: 19,
    speedSpread: [0.95, 1.02],
    life: [2.6, 3.4],
    drag: 0.985,
    weight: 1.1,
    starSize: 3,
    tailRate: 16,
    flicker: false,
    shape: 'arms',
    split: 0,
    splitAt: 0,
    flash: 0.9,
    // Fired low on purpose: a palm is meant to sit just above the skyline.
    altitude: [44, 64],
  },
  ring: {
    kind: 'ring',
    stars: 76,
    speed: 16,
    speedSpread: [0.98, 1.02],
    life: [2, 2.7],
    drag: 0.978,
    weight: 1,
    starSize: 1.8,
    tailRate: 0,
    flicker: false,
    shape: 'ring',
    split: 0,
    splitAt: 0,
    flash: 0.85,
    altitude: [70, 100],
  },
  crossette: {
    kind: 'crossette',
    stars: 30,
    speed: 14,
    speedSpread: [0.95, 1.05],
    life: [1.5, 1.9],
    drag: 0.98,
    weight: 1,
    starSize: 2.6,
    tailRate: 7,
    flicker: false,
    shape: 'sphere',
    split: 4,
    splitAt: 0.78,
    flash: 1,
    altitude: [68, 96],
  },
  strobe: {
    kind: 'strobe',
    stars: 92,
    speed: 11.5,
    speedSpread: [0.7, 1.1],
    life: [3, 4.2],
    drag: 0.962,
    weight: 0.78,
    starSize: 1.6,
    tailRate: 0,
    flicker: true,
    shape: 'sphere',
    split: 0,
    splitAt: 0,
    flash: 0.7,
    altitude: [72, 104],
  },
  crackle: {
    kind: 'crackle',
    stars: 150,
    speed: 23,
    speedSpread: [0.5, 1.2],
    life: [0.6, 1.1],
    drag: 0.93,
    weight: 1,
    starSize: 1.35,
    tailRate: 0,
    flicker: true,
    shape: 'sphere',
    split: 0,
    splitAt: 0,
    // The one that makes people flinch. Almost all of it is the flash.
    flash: 2.1,
    altitude: [58, 92],
  },
  doubleBreak: {
    kind: 'doubleBreak',
    stars: 96,
    speed: 19,
    speedSpread: [0.9, 1.05],
    life: [2, 2.9],
    drag: 0.974,
    weight: 1,
    starSize: 1.8,
    tailRate: 0,
    flicker: false,
    shape: 'sphere',
    split: 0,
    splitAt: 0,
    core: { stars: 62, speed: 8.5, life: [2.4, 3.3] },
    flash: 1.3,
    altitude: [74, 110],
  },
  saluteMine: {
    kind: 'saluteMine',
    stars: 84,
    speed: 27,
    speedSpread: [0.6, 1.15],
    life: [1.5, 2.3],
    drag: 0.972,
    weight: 1,
    starSize: 2,
    tailRate: 10,
    flicker: false,
    shape: 'fan',
    split: 0,
    splitAt: 0,
    flash: 1.4,
    // Off the deck of the barge, so the water takes the whole flash.
    altitude: [0.8, 1.6],
  },
}

export function burstSpec(kind: BurstKind): BurstSpec {
  return SPEC[kind]
}

export const BURST_KINDS: readonly BurstKind[] = Object.keys(SPEC) as BurstKind[]

/**
 * Worst-case particles ONE cue of this kind can claim, at the given size
 * factor, counting the split and the core but not the tails (tails are capped
 * separately by the engine, because they are emitted over time rather than all
 * at once).
 *
 * Used by the budget check in the tests and by the engine's own admission
 * control: a cue that cannot fit is dropped whole rather than half-drawn.
 */
export function burstStarCount(kind: BurstKind, size = 1): number {
  const spec = SPEC[kind]
  const base = Math.max(1, Math.round(spec.stars * size))
  const split = spec.split > 0 ? base * spec.split : 0
  const core = spec.core ? Math.max(1, Math.round(spec.core.stars * size)) : 0
  return base + split + core
}

/** The largest a single break can ever get. Used to size the pool sanely. */
export const MAX_BURST_STARS: number = BURST_KINDS.reduce(
  (worst, kind) => Math.max(worst, burstStarCount(kind, 1.35)),
  0,
)
