/**
 * THE FORT KOCHI CARNIVAL PARADE: every number the parade runs on, in one place.
 *
 * The owner, 2026-12-25: "a Fort Kochi carnival parade: a parade on a loop
 * around the field at set times, with decorated floats, chenda melam
 * drummers, Kathakali and Theyyam figures and Pappanji masks, seen by
 * everyone at the same moment."
 *
 * EVERYONE SEES THE SAME PARADE because nothing here is random and nothing is
 * stored: where every drummer is, which float is passing and whether the
 * parade is on at all are pure functions of `serverNow()` (schedule.ts) and
 * the route (route.ts). No server change was needed and none is made.
 *
 * World metres, +x east, +z south. No three.js, no React.
 */

/** When parades start. All times are on the shared server clock. */
export const PARADE_SCHEDULE = {
  /**
   * A parade starts every this many minutes, on the clock: at :00, :10, :20
   * and so on, IST (IST is UTC+5:30, and 330 minutes is a whole number of
   * every period used here, so the UTC grid and the IST grid are the same).
   */
  periodMin: 10,
  /**
   * New Year's Eve, 22:00 to 00:30 IST: the parade comes round more often.
   * Starts on a 6-minute grid inside this window. Both edges are on the
   * ordinary 10-minute grid too, so the hand-over in and out of the window
   * never makes a short gap or two parades at once.
   */
  nye: {
    /** 22:00 IST on 31 Dec 2026 = 16:30 UTC. */
    fromMs: Date.UTC(2026, 11, 31, 16, 30),
    /** 00:30 IST on 1 Jan 2027 = 19:00 UTC on 31 Dec. */
    toMs: Date.UTC(2026, 11, 31, 19, 0),
    periodMin: 6,
  },
  /** Watchers start walking to the route edge this long before the start, seconds. */
  gatherS: 75,
  /** The HUD toast counts down from this many seconds before the start. */
  announceS: 120,
  /** Each announcement stays up this long, then fades, so it never sits over the view, seconds. */
  toastShowS: 6,
  /** ...to players within this many metres of the route. */
  toastRangeM: 70,
} as const

/**
 * Walking pace of the whole column, metres a second. Everybody walks at the
 * pace of the slowest float, which is what a real procession does.
 */
export const PARADE_SPEED = 1.2

/**
 * The column, front to back. `at` is how far behind the head of the column
 * the unit's centre is, metres along the route; `side` is its sideways offset
 * from the route's centreline (+ = the marchers' left); `length` is how much
 * of the route it covers, front to back (used by the spacing test).
 */
export type UnitKind =
  | 'banner'
  | 'bannerWalker'
  | 'drummer'
  | 'pappanjiFloat'
  | 'kathakali'
  | 'boatFloat'
  | 'theyyam'
  | 'elephantFloat'
  | 'maskWaver'
  | 'newYearFloat'

/** The four costumed figure types the stylised performers are built from, plus the walker. */
export const FIGURE_VARIANT = {
  walker: 0,
  drummer: 1,
  kathakali: 2,
  theyyam: 3,
  mask: 4,
} as const

/** The floats, the carried banner and the schedule sign: one mesh, one variant each. */
export const FLOAT_VARIANT = {
  pappanji: 0,
  boat: 1,
  elephant: 2,
  newYear: 3,
  banner: 4,
  sign: 5,
} as const

/** Animation styles the vertex shader knows (geometry.ts / material.ts). */
export const ANIM = {
  walk: 0,
  drum: 1,
  wave: 2,
  kathakali: 3,
  theyyam: 4,
  carry: 5,
  float: 7,
  still: 8,
} as const

export type ParadeUnit = {
  kind: UnitKind
  /** Metres behind the head of the column, to this unit's centre. */
  at: number
  /** Sideways offset, metres; + is the marchers' left. */
  side: number
  /** Front-to-back length, metres. */
  length: number
  /** Half its width, metres (for the clearance tests). */
  halfWidth: number
}

/** Banner poles stand this far either side of the centreline. */
export const BANNER_HALF_SPAN = 1.6

/** Rows of chenda drummers, and drummers per row. 5 x 2 = 10 drummers. */
const DRUM_ROWS = 5
const DRUM_ROW_PITCH = 1.7
const DRUM_HALF_GAP = 0.85

function build(): ParadeUnit[] {
  const units: ParadeUnit[] = []
  const fig = (kind: UnitKind, at: number, side: number, halfWidth = 0.45) =>
    units.push({ kind, at, side, length: 0.9, halfWidth })

  // 1. The lead banner, "FORT KOCHI CARNIVAL 2027", on two poles carried by two walkers.
  units.push({ kind: 'banner', at: 0, side: 0, length: 0.5, halfWidth: BANNER_HALF_SPAN + 0.1 })
  fig('bannerWalker', 0, BANNER_HALF_SPAN)
  fig('bannerWalker', 0, -BANNER_HALF_SPAN)
  // 2. The chenda melam: ten drummers in pairs.
  for (let r = 0; r < DRUM_ROWS; r++) {
    const at = 4.2 + r * DRUM_ROW_PITCH
    fig('drummer', at, DRUM_HALF_GAP)
    fig('drummer', at, -DRUM_HALF_GAP)
  }
  // 3. The giant Pappanji mask float.
  units.push({ kind: 'pappanjiFloat', at: 19.5, side: 0, length: 6.6, halfWidth: 1.6 })
  // 4. Kathakali: four dancers, two by two (their skirts are wide).
  for (const at of [26.5, 29]) {
    fig('kathakali', at, 1.05, 0.7)
    fig('kathakali', at, -1.05, 0.7)
  }
  // 5. The snake-boat float.
  units.push({ kind: 'boatFloat', at: 37.5, side: 0, length: 9.2, halfWidth: 1.6 })
  // 6. Theyyam: three figures in single file, each under a 2 m headdress.
  for (const at of [45.5, 48.3, 51.1]) fig('theyyam', at, 0, 1.05)
  // 7. The elephant float with its nettipattam.
  units.push({ kind: 'elephantFloat', at: 58.5, side: 0, length: 6.6, halfWidth: 1.6 })
  // 8. Pappanji masks, waving: six, two by two.
  for (const at of [65, 66.8, 68.6]) {
    fig('maskWaver', at, 0.9)
    fig('maskWaver', at, -0.9)
  }
  // 9. The closing float: HAPPY NEW YEAR.
  units.push({ kind: 'newYearFloat', at: 76, side: 0, length: 7, halfWidth: 1.6 })
  return units
}

export const PARADE_UNITS: readonly ParadeUnit[] = build()

/** Head of the column to the back of the last unit, metres. */
export const COLUMN_LENGTH: number = Math.max(...PARADE_UNITS.map((u) => u.at + u.length / 2))

/** The marchers (everything but floats and the banner), in column order: one figure instance each. */
export const FIGURE_UNITS: readonly ParadeUnit[] = PARADE_UNITS.filter(
  (u) => u.kind === 'bannerWalker' || u.kind === 'drummer' || u.kind === 'kathakali' || u.kind === 'theyyam' || u.kind === 'maskWaver',
)

/** The rolling (or carried) objects, in column order: one float instance each. The sign is added after these. */
export const FLOAT_UNITS: readonly ParadeUnit[] = PARADE_UNITS.filter(
  (u) => u.kind === 'banner' || u.kind.endsWith('Float'),
)

/** Which figure variant and animation a marcher wears. */
export function figureLook(kind: UnitKind): { variant: number; anim: number } {
  switch (kind) {
    case 'bannerWalker':
      return { variant: FIGURE_VARIANT.walker, anim: ANIM.carry }
    case 'drummer':
      return { variant: FIGURE_VARIANT.drummer, anim: ANIM.drum }
    case 'kathakali':
      return { variant: FIGURE_VARIANT.kathakali, anim: ANIM.kathakali }
    case 'theyyam':
      return { variant: FIGURE_VARIANT.theyyam, anim: ANIM.theyyam }
    default:
      return { variant: FIGURE_VARIANT.mask, anim: ANIM.wave }
  }
}

/** Which float variant a float unit is. */
export function floatVariant(kind: UnitKind): number {
  switch (kind) {
    case 'banner':
      return FLOAT_VARIANT.banner
    case 'pappanjiFloat':
      return FLOAT_VARIANT.pappanji
    case 'boatFloat':
      return FLOAT_VARIANT.boat
    case 'elephantFloat':
      return FLOAT_VARIANT.elephant
    default:
      return FLOAT_VARIANT.newYear
  }
}

/**
 * THE SOUND: the chenda melam rides with the drummers. Full inside `near`,
 * the engine's -6 dB per doubling past it, silent at `far` (the owner's
 * "inaudible by about 70 m").
 */
export const MELAM_SOUND = {
  near: 10,
  far: 70,
  gain: 0.95,
  /** Beyond this only the drums' low end carries. */
  bassOnlyBeyond: 40,
  bassHz: 300,
  /** Tempo of the melam's basic cycle, beats a minute. */
  bpm: 132,
} as const

/** Metres behind the head of the column where the melam's sound comes from (the middle of the drummers). */
export const MELAM_AT: number = (() => {
  const d = PARADE_UNITS.filter((u) => u.kind === 'drummer')
  return d.reduce((sum, u) => sum + u.at, 0) / d.length
})()

/** How many watchers gather along the route. Real people; see watchers.ts. */
export const WATCHER_COUNT = 20
/** Watchers further than this from the camera are not drawn, metres. */
export const WATCHER_DRAW_RADIUS = 48

/** The parade is drawn only within this distance of the camera, metres. */
export const PARADE_DRAW_RADIUS = 420
