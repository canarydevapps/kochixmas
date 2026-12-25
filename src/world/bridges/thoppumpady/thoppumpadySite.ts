/**
 * THOPPUMPADY BRIDGE — the plan. Where it stands, how high it is, what a body
 * can walk on and what it cannot walk through.
 *
 * The owner's words: "between these two pinned points, build a bridge. Its
 * name is Thoppumpady Bridge — I want it exactly like the Thoppumpady Old
 * Harbour Bridge in Kochi." The real one (Robert Bristow's Cochin Harbour /
 * Mattancherry bridge, 1938-40, heritage-listed, renovated by the Port in
 * 2015) is a VERTICAL-LIFT bridge: a long, low, flat girder deck on squat grey
 * concrete pier blocks, and in the middle two tall black steel LATTICE towers
 * joined at the top, between which the lifting span was hauled up by pulley
 * and iron rope so ships could pass — which is why Kochi calls it its "London
 * bridge". White-and-black concrete railing posts with black pipe rails line
 * both sides, tall grey street lamps one side, grey road. (From the owner's
 * five reference photos and Wikimedia Commons "Old Mattanchery Bridge.jpg".)
 * This is that bridge cut down to fit our 26 m canal, towers at its middle:
 *
 *   south foot ─ramp─ abutment ─ TOWER PIER ══ lift span ══ TOWER PIER ─ pier ─ abutment ─ramp─ north foot
 *
 * Pinned on the aerial map at B9 (x -126.3, z -137.5) on Tree Side (land 1)
 * and B7 (x -126.7, z -175.5) on Party Side (land 2). The axis is the pins'
 * mean x, due north: the pins are 0.4 m apart in x over 38 m, which is a
 * drafting wobble, not a skew anybody meant.
 *
 * FRAME: world metres, +x east, +z south, y = 0 at ground. Along the bridge,
 * `u` runs from the south foot (u = 0) to the north foot (u = LENGTH), and `v`
 * is across, + east. world x = AXIS_X + v, world z = SOUTH_FOOT_Z - u.
 *
 * Pure data and arithmetic: no three.js, no React. `thoppumpadyGeometry.ts`
 * draws it, `navigation/festivalSolids` walks on it, the breakwater reads
 * `THOPPUMPADY_LANDINGS` to leave the banks clear.
 */

import { CHANNEL_NORTH_BANK_Z, CHANNEL_SOUTH_BANK_Z } from '../../marine/composition'
import { SEA_WALL_DROP } from '../../marine/walkway/paving'
// Type only — erased at build, so no runtime import and no module cycle with
// `festivalSolids`, which imports THIS file.
import type { Solid } from '../../navigation/festivalSolids'

/* ---------------------------------------------------------------- name --- */

export const THOPPUMPADY_NAME = 'Thoppumpady Bridge'

/* -------------------------------------------------------------- the pins --- */

/** The two points the owner pinned on the aerial map, world metres. */
export const THOPPUMPADY_PINS = {
  /** B9, Tree Side (land 1). */
  south: [-126.3, -137.5],
  /** B7, Party Side (land 2). */
  north: [-126.7, -175.5],
} as const

/** The bridge's centreline, world x: the mean of the two pins. */
export const AXIS_X = (THOPPUMPADY_PINS.south[0] + THOPPUMPADY_PINS.north[0]) / 2

/** The two feet, world z. Each is exactly its pin's z. */
export const SOUTH_FOOT_Z = THOPPUMPADY_PINS.south[1]
export const NORTH_FOOT_Z = THOPPUMPADY_PINS.north[1]

/** Foot to foot, metres. 38. */
export const LENGTH = SOUTH_FOOT_Z - NORTH_FOOT_Z

/** Centre of the whole structure, world (x, z). */
export const THOPPUMPADY_CENTRE: readonly [number, number] = [AXIS_X, (SOUTH_FOOT_Z + NORTH_FOOT_Z) / 2]

/* ----------------------------------------------------------- the levels --- */

/** Still water, world y. Every marine module mounts the water here. */
export const WATER_Y = -SEA_WALL_DROP

/**
 * The walking surface over the water, world y: 1.2 m above the bank, 3.6 m
 * above the water. The real bridge is LOW — that is the whole reason it has a
 * lifting span — so this is kept low too: a gentle 1 : 6.7 ramp off each bank,
 * not a flight of steps like the Rainbow Bridge's.
 */
export const DECK_Y = 1.2

/** Each ramp's horizontal run, metres, measured from its foot. */
export const RAMP_RUN = 8

/** Depth of the deck girders under the walking surface, metres. */
export const SLAB_DEPTH = 0.6

/**
 * Depth of the lift span's steel floor (timber planking on cross girders on
 * two longitudinal girders) under the walking surface, metres. Its underside
 * is the lowest thing over the navigable water.
 */
export const LIFT_FLOOR_DEPTH = 0.55

/* ------------------------------------------------------------ the widths --- */

/** Half the clear width between the parapets, metres. A 5.2 m roadway. */
export const CLEAR_HALF_WIDTH = 2.6

/** Parapet / truss centreline, metres off the axis. */
export const RAIL_V = 2.75

/** Half the parapet's (and the truss chords') thickness, metres. */
export const RAIL_RADIUS = 0.15

/** Outside face of the parapets and the deck fascia, metres off the axis. */
export const OUTER_HALF_WIDTH = RAIL_V + RAIL_RADIUS

/** Parapet height above the walking surface, metres. */
export const PARAPET_HEIGHT = 1.05

/* ----------------------------------------------------------- the stations --- */

/** Metres along the bridge from the south foot to a world z. */
export function alongOf(z: number): number {
  return SOUTH_FOOT_Z - z
}

/** World z of a station `u` metres along the bridge. */
export function zOf(u: number): number {
  return SOUTH_FOOT_Z - u
}

/** Half a tower pier's thickness along the bridge, metres. */
export const PIER_HALF = 1.1

/**
 * Every station along the bridge, metres from the south foot. Derived from
 * the canal's own banks, so the bridge follows the water if it is re-cut.
 *
 *   0          south foot (pin B9)
 *   southBank  canal's south bank — the south abutment's water face
 *   pierSouth  centre of the south tower pier
 *   liftStart  south end of the lifting span
 *   liftEnd    north end of the lifting span
 *   pierNorth  centre of the north tower pier
 *   northBank  canal's north bank — the north abutment's water face
 *   LENGTH     north foot (pin B7)
 */
export const STATIONS = (() => {
  const southBank = alongOf(CHANNEL_SOUTH_BANK_Z)
  const northBank = alongOf(CHANNEL_NORTH_BANK_Z)
  // The towers stand at the bridge's MIDDLE ("towers in centre"), 16 m apart,
  // which puts the lifting span over the middle of the canal. The low deck
  // runs out to both landings on pier blocks spaced symmetrically about it.
  const middle = LENGTH / 2
  const pierSouth = middle - 8
  const pierNorth = middle + 8
  return {
    southFoot: 0,
    southBank,
    pierSouth,
    liftStart: pierSouth + PIER_HALF + 0.05,
    liftEnd: pierNorth - PIER_HALF - 0.05,
    pierNorth,
    northBank,
    northFoot: LENGTH,
    /** Plain deck piers standing in the water, besides the two tower piers. */
    piers: [middle + 11.5].filter((u) => u > southBank + 1 && u < northBank - 1),
  } as const
})()

/** The lifting span, as stations and as world z. */
export const LIFT_SPAN = {
  u0: STATIONS.liftStart,
  u1: STATIONS.liftEnd,
  length: STATIONS.liftEnd - STATIONS.liftStart,
  /** World y of the lowest steel under it. */
  soffitY: DECK_Y - LIFT_FLOOR_DEPTH,
} as const

/** Clear air over still water under the lifting span, metres. 3.05. */
export const NAV_HEADROOM = LIFT_SPAN.soffitY - WATER_Y

/* ------------------------------------------------------- walking surface --- */

/**
 * The walking surface at a station, world y. A straight ramp up from each
 * foot, level between. No steps anywhere: the steepest part is 0.15 m per
 * metre, under the jetty gangway's 0.19.
 */
export function deckSurfaceAt(u: number): number {
  if (u <= 0 || u >= LENGTH) return 0
  const up = Math.min(1, u / RAMP_RUN)
  const down = Math.min(1, (LENGTH - u) / RAMP_RUN)
  return DECK_Y * Math.min(up, down)
}

/**
 * True inside the bridge's plan footprint — parapet face to parapet face,
 * foot to foot — grown by `pad` metres.
 */
export function inThoppumpadyFootprint(x: number, z: number, pad = 0): boolean {
  if (Math.abs(x - AXIS_X) > OUTER_HALF_WIDTH + pad) return false
  const u = SOUTH_FOOT_Z - z
  return u >= -pad && u <= LENGTH + pad
}

/**
 * Walking height on the bridge, WORLD y, or `null` where it is not underfoot.
 *
 * Answers out to the parapets' outer face, so a parapet stands on the surface
 * it guards and the camera's table plants it at the right height. Past the
 * feet it is null and the ground answers: the ramp meets it at y = 0.
 */
export function thoppumpadyHeightAt(x: number, z: number): number | null {
  if (Math.abs(x - AXIS_X) > OUTER_HALF_WIDTH) return null
  const u = SOUTH_FOOT_Z - z
  if (u < 0 || u > LENGTH) return null
  return deckSurfaceAt(u)
}

/* ------------------------------------------------------------ the solids --- */

/**
 * How far the shore line is opened round the bridge, metres past its
 * footprint. `festivalSolids` lays the shore in 6 m pieces and drops a whole
 * piece when its MIDPOINT is in the footprint, so the footprint is grown by
 * just over half a piece: every piece that touches the deck is dropped.
 */
export const THOPPUMPADY_SHORE_SKIP_PAD = 3.2

/**
 * The shore returns: how far each bank's own wall is re-laid out from the
 * parapet, metres. Longer than the opening above (pad + half a 6 m piece), so
 * the bank is closed again before the ordinary shore line resumes.
 */
const SHORE_RETURN = THOPPUMPADY_SHORE_SKIP_PAD + 3.6

/** Longest capsule laid here, metres. Same cap `festivalSolids` uses. */
const MAX_RUN = 6

/**
 * Everything the bridge puts in a body's way, world frame:
 *
 *   - both parapets (the lift span's truss girders on the same line), foot to
 *     foot, so the deck can only be left by its ends;
 *   - the bank's water's edge either side of the bridge, re-laid from the
 *     parapet outward, because the shore line is opened round the bridge for
 *     the deck to pass over it.
 */
export function thoppumpadySolids(): Solid[] {
  const out: Solid[] = []
  const run = (tag: 'railing' | 'shore', ax: number, az: number, bx: number, bz: number, r: number) => {
    const length = Math.hypot(bx - ax, bz - az)
    const parts = Math.max(1, Math.ceil(length / MAX_RUN))
    for (let i = 0; i < parts; i += 1) {
      const t0 = i / parts
      const t1 = (i + 1) / parts
      out.push({
        kind: 'capsule',
        tag,
        ax: ax + (bx - ax) * t0,
        az: az + (bz - az) * t0,
        bx: ax + (bx - ax) * t1,
        bz: az + (bz - az) * t1,
        r,
      })
    }
  }
  for (const side of [-1, 1] as const) {
    const x = AXIS_X + side * RAIL_V
    run('railing', x, SOUTH_FOOT_Z, x, NORTH_FOOT_Z, RAIL_RADIUS)
  }
  for (const bankZ of [CHANNEL_SOUTH_BANK_Z, CHANNEL_NORTH_BANK_Z]) {
    for (const side of [-1, 1] as const) {
      const from = AXIS_X + side * RAIL_V
      const to = AXIS_X + side * (OUTER_HALF_WIDTH + SHORE_RETURN)
      run('shore', from, bankZ, to, bankZ, 0.05)
    }
  }
  return out
}

/* ------------------------------------------------------------ the landings --- */

/** One landing: where the bridge comes ashore, in plan. */
export type ThoppumpadyLanding = {
  readonly id: 'south' | 'north'
  readonly bank: 'south' | 'north'
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
}

/**
 * The two landings, foot to a metre and a half out past the bank, a metre
 * clear of the parapets each side. Published for the breakwater (and anything
 * else lining the banks) to leave clear.
 */
export const THOPPUMPADY_LANDINGS: readonly ThoppumpadyLanding[] = [
  {
    id: 'south',
    bank: 'south',
    minX: AXIS_X - OUTER_HALF_WIDTH - 1,
    maxX: AXIS_X + OUTER_HALF_WIDTH + 1,
    minZ: CHANNEL_SOUTH_BANK_Z - 1.5,
    maxZ: SOUTH_FOOT_Z,
  },
  {
    id: 'north',
    bank: 'north',
    minX: AXIS_X - OUTER_HALF_WIDTH - 1,
    maxX: AXIS_X + OUTER_HALF_WIDTH + 1,
    minZ: NORTH_FOOT_Z,
    maxZ: CHANNEL_NORTH_BANK_Z + 1.5,
  },
]

/* ---------------------------------------------------------------- lamps --- */

/** A lamp, in bridge stations: `u` along, `v` across, `y` the globe's world y. */
export type ThoppumpadyLamp = {
  readonly u: number
  readonly v: number
  readonly y: number
  readonly kind: 'street' | 'beacon' | 'signal'
}

/** Height of a street lamp's head above the walking surface, metres. */
export const LAMP_GLOBE_HEIGHT = 6.6

/** How far a street lamp's arm reaches in over the road, metres. */
export const LAMP_ARM = 1.2

/** The side the street lamps stand on: east (+v), one side only, as on the real bridge. */
export const LAMP_SIDE = 1

/**
 * The two lattice lift towers, one on each tower pier. Each is a four-legged
 * box frame straddling the road: legs just outside the railings, X-braced on
 * its two side faces, braced across the road only above the traffic, and the
 * pair tied together at the top by a lattice girder on each side.
 */
export const TOWER = {
  /** Leg line, metres off the axis. */
  v: OUTER_HALF_WIDTH + 0.35,
  /** Legs stand this far either side of the pier's centre, along the bridge. */
  alongHalf: 0.75,
  /** Leg section, metres. */
  leg: 0.3,
  /** Top of the towers, world y: 10 m over the deck, 13.6 m over the water. */
  topY: DECK_Y + 10,
  /** Underside of the across-road bracing, world y. */
  portalY: DECK_Y + 6.4,
  /** Depth of the lattice girder tying the two towers together at the top. */
  girderDepth: 1.3,
} as const

/**
 * Every lamp on the bridge: tall grey street lamps along the east side, a red
 * aviation light on each tower top, and the red navigation signal hung on each
 * side of the lifting span.
 */
export const THOPPUMPADY_LAMPS: readonly ThoppumpadyLamp[] = (() => {
  const out: ThoppumpadyLamp[] = []
  for (const u of [2.5, 9, 29, 35.5]) {
    out.push({ u, v: LAMP_SIDE * (RAIL_V - LAMP_ARM), y: deckSurfaceAt(u) + LAMP_GLOBE_HEIGHT, kind: 'street' })
  }
  for (const u of [STATIONS.pierSouth, STATIONS.pierNorth]) {
    for (const side of [-1, 1] as const) {
      out.push({ u, v: side * TOWER.v, y: TOWER.topY + 0.25, kind: 'beacon' })
    }
  }
  const mid = (LIFT_SPAN.u0 + LIFT_SPAN.u1) / 2
  for (const side of [-1, 1] as const) {
    out.push({ u: mid, v: side * (OUTER_HALF_WIDTH + 0.12), y: DECK_Y - 0.2, kind: 'signal' })
  }
  return out
})()
