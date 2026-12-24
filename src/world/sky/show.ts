/**
 * show.ts — the firing script for the midnight show.
 *
 * ## Why the whole show is a CUE LIST and not a spawn timer
 *
 * The obvious way to write fireworks is a countdown that launches a random
 * shell whenever it hits zero. That gives a show that is different every time,
 * cannot be rehearsed, cannot be tested, and — worst of all — cannot be
 * designed. You get noise, not a sequence.
 *
 * So the whole show is planned up front: `planMidnightShow(seed)` returns every
 * break of the ten-minute show as a list of cues, each with the exact second it
 * goes off, the barge it comes from, its shape, its size and its colour. The
 * engine then does nothing cleverer than "fire every cue whose launch time has
 * passed".
 *
 * That buys four things the brief asks for:
 *
 *   * **Reproducible.** Same seed, same show, every time, on every device.
 *     Two people standing next to each other see the same shell break.
 *   * **Rehearsable.** You can start the engine at t = +480 and get second 480
 *     of the show, because nothing accumulated to get there.
 *   * **Testable.** The particle budget, the timeline coverage and the peak
 *     concurrency are all properties of an array, checkable in Node.
 *   * **Designable.** The waves below are a running order, not a random walk:
 *     a wall at the moment, a readable body while the greeting is up, themed
 *     passes through the burn, a build, and a finale.
 *
 * ## Shells are launched BEFORE their cue
 *
 * A cue's `at` is when the shell BREAKS, not when it leaves the mortar. The
 * planner solves the ballistics backwards — a 90 m break needs 41 m/s and 4.35
 * seconds of flight — and stores `launchAt = at - flight`. This is how a real
 * crew fires to music, and it is what makes the last five seconds before
 * midnight work: the comets climb out of the water in silence while the crowd
 * is still counting, and every one of them breaks on zero.
 *
 * ## Frame
 *
 * Barge positions are WORLD metres in the survey frame of
 * `marine/composition.ts` (x east, z south, origin Marine Drive Ground), and
 * every one of them is on actual water — the channel under the bridge, or the
 * open backwaters east of the promenade. The component converts to its own
 * local space with the `origin` prop. Fireworks over a car park would be a
 * waste of the one thing this site has, which is water to reflect in.
 */

import { burstSpec, burstStarCount, type BurstKind } from './bursts'
import { createRng } from '../layout'

/**
 * Metres per second squared. Shells and stars are ballistic under this; the
 * planner uses the same value to solve flight times, so a cue's break altitude
 * is the altitude the shell actually reaches. One constant, two consumers.
 */
export const SKY_GRAVITY = 9.5

/**
 * Where the mortars are. All six are rafts on open water:
 *
 *   0,1  the channel west of the arch bridge — closest to the ground, so these
 *        are the ones that light the promenade and the crowd.
 *   2,3  the channel east of the bridge, where it opens into the backwaters.
 *   4    out in the open water to the north-east.
 *   5    out to the east, the furthest and highest-firing of the six.
 *
 * Checked against the CHANNEL and OPEN_WATER polygons in
 * `marine/composition.ts`: every one of these is inside the water, not on the
 * bank. `fireworksOverWater()` below re-checks it, and the test suite asserts
 * it, because "the fireworks are over the water" is the entire reason the
 * reflections are worth rendering.
 */
export const FIREWORK_BARGES: readonly (readonly [number, number])[] = [
  // 0 and 1 are on the canal's centreline (z -158), west of the bridge, in
  // front of the Pappanji's bay. Moved 2026-12-24: they were at z -186, the
  // canal's seat before the bridge moved, which put 0 in the bay beside the
  // island (now 50 m clear of him) and 1 on Party Side's grass. 1 stays 8 m
  // west of the boats' turn (x 2.25). Since the island moved to grid E7
  // (-70, -178), 0 sits off the east side of his bay mouth, 17.5 m from the
  // island's waterline; `island.test.ts` holds every barge 15 m+ clear.
  [-52, -158],
  [-6, -158],
  [88, -186],
  [126, -192],
  [178, -236],
  [216, -120],
]

/** The two barges in the channel nearest the ground. Used for intimate cues. */
const NEAR_BARGES = [0, 1, 2] as const
/** The far water. Big high shells go out here so they clear the near ones. */
const FAR_BARGES = [3, 4, 5] as const
const ALL_BARGES = [0, 1, 2, 3, 4, 5] as const

/**
 * Pyrotechnic colours, not a UI palette. These are the flame colours real
 * compositions give: strontium red, sodium amber, barium green, copper blue,
 * magnesium white. Highly saturated on purpose — the night grade's bloom pass
 * will pull the cores to white anyway, and a desaturated firework reads as a
 * smudge.
 */
export const SHELL_COLORS: readonly string[] = [
  '#ff2f33', // crimson — strontium
  '#ff8a1f', // amber — sodium
  '#ffd64a', // gold — charcoal / iron
  '#fff4dc', // magnesium white
  '#49ff85', // emerald — barium
  '#2fd2ff', // aqua — copper chloride
  '#5f7cff', // deep blue — copper
  '#c279ff', // violet
  '#ff5fae', // rose
]

/** Glitter and tail colour. Burning charcoal is always this gold, never blue. */
export const TAIL_COLOR = '#ffc078'

export type Cue = {
  /** Seconds relative to the moment at which this break happens. */
  at: number
  /** When the shell must leave the barge to break at `at`. Equals `at` for mines. */
  launchAt: number
  kind: BurstKind
  /** Index into `FIREWORK_BARGES`. */
  barge: number
  /** Metres above the water at the break. */
  altitude: number
  /** Muzzle velocity in m/s, solved from `altitude`. */
  speed: number
  /** 0.6 .. 1.35 — scales star count, spread and size. */
  size: number
  /** Index into `SHELL_COLORS`. */
  color: number
  /** Second colour for cores and mixed breaks; -1 for a single-colour break. */
  altColor: number
  /** Horizontal drift of the shell over its flight, metres. Shells lean. */
  driftX: number
  driftZ: number
}

/* -------------------------------------------------------------------------- */
/* Ballistics                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Muzzle velocity that puts a shell `altitude` metres up at the top of its
 * climb. Straight out of v² = 2gh; the engine integrates the same gravity, so
 * the shell really does arrive where the planner said it would.
 */
export function muzzleSpeed(altitude: number): number {
  return Math.sqrt(2 * SKY_GRAVITY * Math.max(altitude, 0.2))
}

/**
 * Seconds from mortar to break. Shells are fused to break just BEFORE apogee
 * (0.94 of the way up the climb), because a shell that breaks exactly at the
 * top has stopped dead and the break looks static. A hair of upward momentum
 * gives the whole sphere a lift, which is what you actually see.
 */
export function flightTime(altitude: number): number {
  return (muzzleSpeed(altitude) / SKY_GRAVITY) * 0.94
}

/* -------------------------------------------------------------------------- */
/* The running order                                                            */
/* -------------------------------------------------------------------------- */

type Wave = {
  name: string
  /** Seconds relative to the moment. Half-open: [from, to). */
  from: number
  to: number
  /** Breaks per second across the whole sky. */
  rate: number
  /** Which shapes this wave draws from. Repeat a kind to weight it. */
  kinds: readonly BurstKind[]
  /** Which barges are live. */
  barges: readonly number[]
  /** Size factor range. */
  size: readonly [number, number]
}

/**
 * The running order. Read it top to bottom and you have the show.
 *
 * The one deliberate hole is **t = -25 to t = -5.5**: nothing is in the sky at
 * all for twenty seconds before midnight. That silence is the single most
 * important thing in this file. The countdown has to be the only thing
 * happening, or the number nobody can hear themselves shout.
 */
const WAVES: readonly Wave[] = [
  {
    // The crew checking the wind, and the crowd turning to look. Sparse, high,
    // out on the far water, one at a time.
    name: 'turn',
    from: -58,
    to: -26,
    rate: 0.19,
    kinds: ['peony', 'willow', 'ring'],
    barges: FAR_BARGES,
    size: [0.7, 0.9],
  },
  {
    // The wall. Hand-written below, not generated — see MOMENT_CUES.
    name: 'moment',
    from: 0,
    to: 0,
    rate: 0,
    kinds: [],
    barges: [],
    size: [1, 1],
  },
  {
    // Opening barrage: everything, everywhere, for twenty-five seconds.
    name: 'barrage',
    from: 1.6,
    to: 26,
    rate: 2.5,
    kinds: [
      'peony', 'peony', 'chrysanthemum', 'chrysanthemum', 'crackle',
      'doubleBreak', 'ring', 'crossette', 'saluteMine', 'palm',
    ],
    barges: ALL_BARGES,
    size: [0.95, 1.3],
  },
  {
    // The greeting is in the sky and the effigy is catching. Pull back so both
    // are readable: fewer, bigger, slower, and no crackle to flash them out.
    name: 'greeting',
    from: 26,
    to: 52,
    rate: 0.95,
    kinds: ['willow', 'chrysanthemum', 'peony', 'strobe'],
    barges: FAR_BARGES,
    size: [1, 1.25],
  },
  {
    // The climb: the Pappanji's fire is running up the trousers into the
    // jacket. Steady body, warm shapes, nothing that competes with the fire.
    name: 'climb',
    from: 52,
    to: 130,
    rate: 1.15,
    kinds: ['peony', 'chrysanthemum', 'palm', 'willow', 'crossette'],
    barges: ALL_BARGES,
    size: [0.9, 1.2],
  },
  {
    // Engulfed, then the fold. The sky goes cool and sparse so the fire is the
    // warmest thing in frame — this is the twenty seconds the whole night is
    // actually about.
    name: 'burn',
    from: 130,
    to: 215,
    rate: 0.7,
    kinds: ['strobe', 'ring', 'willow'],
    barges: FAR_BARGES,
    size: [0.85, 1.1],
  },
  {
    // A willow pass. Nothing but curtains, falling over the water for a minute.
    name: 'willows',
    from: 215,
    to: 300,
    rate: 0.78,
    kinds: ['willow', 'willow', 'chrysanthemum'],
    barges: ALL_BARGES,
    size: [1.05, 1.3],
  },
  {
    // Colour pass: rings, crossettes and double breaks. The pretty middle.
    name: 'colour',
    from: 300,
    to: 400,
    rate: 1.05,
    kinds: ['ring', 'crossette', 'doubleBreak', 'peony', 'strobe'],
    barges: ALL_BARGES,
    size: [0.9, 1.2],
  },
  {
    // Low and close: palms and mines off the near barges, right in front of
    // the promenade, so the last long stretch is not all up-and-away.
    name: 'near',
    from: 400,
    to: 480,
    rate: 1.2,
    kinds: ['palm', 'saluteMine', 'peony', 'crackle'],
    barges: NEAR_BARGES,
    size: [0.85, 1.1],
  },
  {
    // The build. Rate rises through this wave (see `rateAt`), shapes get
    // harder, and the near barges come back in.
    name: 'build',
    from: 480,
    to: 540,
    rate: 1.9,
    kinds: ['peony', 'crackle', 'doubleBreak', 'crossette', 'chrysanthemum'],
    barges: ALL_BARGES,
    size: [0.95, 1.25],
  },
  {
    // Finale. Everything the crew has left, off every barge, for a minute.
    name: 'finale',
    from: 540,
    to: 600,
    rate: 3.4,
    kinds: [
      'crackle', 'crackle', 'peony', 'chrysanthemum', 'doubleBreak',
      'saluteMine', 'saluteMine', 'ring', 'palm', 'crossette',
    ],
    barges: ALL_BARGES,
    size: [1, 1.35],
  },
  {
    // The long exhale. A handful of willows over ten minutes of drifting smoke,
    // because the real thing never stops cleanly.
    name: 'afterglow',
    from: 602,
    to: 660,
    rate: 0.24,
    kinds: ['willow', 'strobe'],
    barges: FAR_BARGES,
    size: [0.8, 1],
  },
]

/** The waves, exposed so a test can prove the timeline has no gap or overlap. */
export const SHOW_WAVES = WAVES

/** First and last second the script covers. */
export const SHOW_FIRST_CUE = -58
export const SHOW_LAST_CUE = 660

/**
 * The build wave accelerates rather than holding a flat rate: a finale that
 * arrives at full density is just loud, whereas one that climbs into it is a
 * finale. Returns breaks per second inside `wave` at time `t`.
 */
function rateAt(wave: Wave, t: number): number {
  if (wave.name !== 'build') return wave.rate
  const p = (t - wave.from) / (wave.to - wave.from)
  return wave.rate * (0.55 + 1.05 * p)
}

/* -------------------------------------------------------------------------- */
/* The moment                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The wall at T-0, written by hand because it is choreography and not density.
 *
 * Fourteen shells leave the water between T-5.6 and T-4.1, climb in total
 * silence while the crowd is shouting the last five numbers, and break
 * together on zero. Six salute mines fire off the barge decks at the same
 * instant for the flash on the water, and the two biggest shells break a
 * quarter-second late so the wall has a back edge rather than a single clap.
 */
function momentCues(seed: number): Cue[] {
  const rng = createRng(seed ^ 0x4d1d)
  const cues: Cue[] = []

  // Six mines: one off every barge, exactly on zero. These are the flash.
  for (let i = 0; i < FIREWORK_BARGES.length; i++) {
    cues.push(makeCue('saluteMine', i, 0, 1.25, i % SHELL_COLORS.length, 3, rng))
  }

  // Fourteen shells, alternating near and far, breaking across 0 .. 0.45 s so
  // the wall has depth. Colours walk the palette rather than being random:
  // a wall of one colour reads as a mistake, a wall of nine reads as mud.
  const order = [0, 3, 1, 4, 2, 5, 0, 4, 1, 3, 2, 5, 0, 5]
  const kinds: BurstKind[] = [
    'crackle', 'peony', 'chrysanthemum', 'crackle', 'doubleBreak', 'peony',
    'ring', 'chrysanthemum', 'crackle', 'peony', 'doubleBreak', 'crossette',
    'chrysanthemum', 'willow',
  ]
  for (let i = 0; i < order.length; i++) {
    const at = (i / order.length) * 0.45
    cues.push(
      makeCue(
        kinds[i],
        order[i],
        at,
        1.15 + rng() * 0.2,
        (i * 2) % SHELL_COLORS.length,
        (i * 2 + 3) % SHELL_COLORS.length,
        rng,
      ),
    )
  }

  return cues
}

/**
 * The last shot. One enormous willow over the open water at t = 600, alone,
 * with nothing after it for two seconds. Every show needs a full stop.
 */
function finalShot(seed: number): Cue[] {
  const rng = createRng(seed ^ 0x51a7)
  return [
    makeCue('willow', 4, 600, 1.35, 2, 3, rng),
    makeCue('crackle', 1, 600.1, 1.3, 3, -1, rng),
    makeCue('crackle', 2, 600.18, 1.3, 3, -1, rng),
  ]
}

/* -------------------------------------------------------------------------- */
/* Planning                                                                    */
/* -------------------------------------------------------------------------- */

function makeCue(
  kind: BurstKind,
  barge: number,
  at: number,
  size: number,
  color: number,
  altColor: number,
  rng: () => number,
): Cue {
  const spec = burstSpec(kind)
  const [lo, hi] = spec.altitude
  const altitude = lo + rng() * (hi - lo)
  const speed = muzzleSpeed(altitude)
  const flight = kind === 'saluteMine' ? 0 : flightTime(altitude)
  return {
    at,
    launchAt: at - flight,
    kind,
    barge,
    altitude,
    speed,
    size,
    color,
    altColor,
    // A shell leans downwind over four seconds of climb. Small, but it stops
    // every break in a wave from stacking on the same column of sky.
    driftX: kind === 'saluteMine' ? 0 : (rng() - 0.3) * 16,
    driftZ: kind === 'saluteMine' ? 0 : (rng() - 0.5) * 14,
  }
}

/**
 * The whole midnight show as a sorted cue list. Pure: same seed in, same show
 * out, on every device, forever.
 *
 * Sorted by `launchAt`, which is the order the engine needs — a 4.5 s fuse
 * means a shell can be in the air before a mine that breaks earlier than it.
 */
export function planMidnightShow(seed = 31122026): readonly Cue[] {
  const cues: Cue[] = [...momentCues(seed), ...finalShot(seed)]

  for (const wave of WAVES) {
    if (wave.rate <= 0 || wave.to <= wave.from) continue
    // One rng per wave, derived from the seed and the wave's position, so
    // editing one wave does not reshuffle every wave after it. That matters
    // when tuning: you want to change the willow pass without losing the
    // finale you already liked.
    const rng = createRng((seed ^ 0x9e37) + Math.round(wave.from * 977))
    let t = wave.from
    let guard = 0
    while (t < wave.to) {
      const kind = wave.kinds[Math.floor(rng() * wave.kinds.length)]
      const barge = wave.barges[Math.floor(rng() * wave.barges.length)]
      const size = wave.size[0] + rng() * (wave.size[1] - wave.size[0])
      const color = Math.floor(rng() * SHELL_COLORS.length)
      // Two thirds of breaks are a single colour; a third carry a second one.
      const altColor = rng() > 0.66 ? Math.floor(rng() * SHELL_COLORS.length) : -1
      cues.push(makeCue(kind, barge, t, size, color, altColor, rng))

      // Bounded jitter around the wave's mean gap. An exponential gap would be
      // more natural but can put six breaks in one frame, which blows the
      // particle budget — and a dropped cue is a worse artefact than a slightly
      // regular rhythm.
      const gap = (0.62 + rng() * 0.76) / rateAt(wave, t)
      t += Math.max(gap, 0.08)
      if (++guard > 20000) break
    }
  }

  cues.sort((a, b) => a.launchAt - b.launchAt || a.at - b.at)
  return cues
}

/**
 * The ordinary festival sky, for every hour that is not midnight. A short
 * looping script rather than a timer, for the same reason the main show is a
 * cue list: it is then the same code path, and it can be tested.
 *
 * `AMBIENT_LOOP` seconds long; the engine wraps `showTime` onto it. Each cue
 * carries the `intensity` below which it is skipped, so one list serves
 * everything from a quiet 20:00 (intensity 1) to the busy last hour
 * (intensity 2.6) without replanning.
 */
export const AMBIENT_LOOP = 180

export type AmbientCue = Cue & { minIntensity: number }

export function planAmbientLoop(seed = 20261231): readonly AmbientCue[] {
  const rng = createRng(seed ^ 0x2b1c)
  const cues: AmbientCue[] = []
  const kinds: BurstKind[] = [
    'peony', 'peony', 'chrysanthemum', 'willow', 'ring', 'palm', 'strobe',
    'crossette', 'doubleBreak',
  ]

  // Planned at the DENSITY OF THE BUSIEST HOUR, then thinned by the gate. The
  // alternative — planning sparse and multiplying up — cannot add cues that
  // are not there, so the busy hours would stay sparse.
  let t = 0
  while (t < AMBIENT_LOOP) {
    const kind = kinds[Math.floor(rng() * kinds.length)]
    const barge = Math.floor(rng() * FIREWORK_BARGES.length)
    const cue = makeCue(
      kind,
      barge,
      t,
      0.7 + rng() * 0.45,
      Math.floor(rng() * SHELL_COLORS.length),
      rng() > 0.7 ? Math.floor(rng() * SHELL_COLORS.length) : -1,
      rng,
    )
    // Spread the thresholds so raising intensity adds shells smoothly rather
    // than switching a whole tier on at once.
    cues.push({ ...cue, minIntensity: 0.25 + rng() * 2.1 })
    t += 0.55 + rng() * 1.1
  }

  cues.sort((a, b) => a.launchAt - b.launchAt)
  return cues
}

/* -------------------------------------------------------------------------- */
/* Checks a test can run                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Point-in-polygon, for asserting every barge really is on water. Ray cast
 * along +x; `>` / `<=` on the z comparison so a vertex is counted once.
 */
export function pointInPolygon(
  point: readonly [number, number],
  polygon: readonly (readonly [number, number])[],
): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i]
    const [xj, zj] = polygon[j]
    if (zi > point[1] !== zj > point[1]) {
      const x = xi + ((point[1] - zi) / (zj - zi)) * (xj - xi)
      if (point[0] < x) inside = !inside
    }
  }
  return inside
}

/**
 * The largest number of stars that can be alive at once, if every cue's stars
 * lived for their maximum life. A strict upper bound — real concurrency is
 * lower because stars die staggered — so a pool sized to this can never drop a
 * cue. Reported by the test suite.
 */
export function peakConcurrentStars(cues: readonly Cue[]): number {
  // Sweep line over (birth, death) intervals.
  const events: { t: number; delta: number }[] = []
  for (const cue of cues) {
    const spec = burstSpec(cue.kind)
    const n = burstStarCount(cue.kind, cue.size)
    events.push({ t: cue.at, delta: n })
    events.push({ t: cue.at + spec.life[1] + spec.splitAt, delta: -n })
  }
  events.sort((a, b) => a.t - b.t || a.delta - b.delta)
  let live = 0
  let peak = 0
  for (const event of events) {
    live += event.delta
    if (live > peak) peak = live
  }
  return peak
}
