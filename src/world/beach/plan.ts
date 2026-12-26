/**
 * THE BEACH on Party Side (land 2): a sand beach on the east shore, just south
 * of the lighthouse plot, with a big roped-off swimming area.
 *
 * The owner, on the aerial map: "On land 2, here, make a beach where you can
 * swim in a small area only, not deep. Put beach balloons, balls, ducks on the
 * beach/water, and kites." And then (2026-12-25): "beach depth some more
 * increase, increase the width in this image full of like .. swimming tube
 * also put, by clicking get in and bed like sleep like do." So the beach was
 * WIDENED (more sand on the land, the swim zone pushed out to 38 m from the
 * bank on a curved rope), DEEPENED (a gentle shelf from ankle to swimming
 * depth, and the body swims where its feet would leave the floor) and given
 * swim rings to lie back in (`swim.ts`, `rings/`).
 *
 * Pure plan: where the sand is, how it slopes into the water, where the buoy
 * rope runs, what the player may stand on, what they bump into, and where
 * every prop stands. No React, no three.js objects, no clock -- the geometry
 * file builds meshes from these numbers and `tests/unit/beach.test.ts` checks
 * them in node.
 *
 * ---------------------------------------------------------------------------
 * THE SHAPE
 *
 * Land 2's east shore is the backwaters' west edge (`composition.OPEN_WATER`),
 * a straight north-south line at x = 54 all the way up this side. The land is
 * a flat plane at y = 0 cut off at that line, with the water 2.4 m below
 * (`SEA_WALL_DROP`). The terrain cannot be dug into, so the beach is built
 * OUTWARD from the line: a sand strip up to 7.6 m wide on the land (it stops
 * 2 m short of the DJ dance floor), then a slope from the land edge down
 * through the waterline (`WATERLINE_D` metres out) and on under the water.
 *
 * Seen from above the beach is a crescent: the slope is full width in the
 * middle and squeezed towards the land edge at both ends (`squeeze(z)`), so it
 * leaves the old straight bank smoothly instead of ending in a cliff, and the
 * buoy rope bows out to sea in a curve (`ropeD(z)`), 38 m out at its middle.
 *
 * THE WATER is a gentle shelf (`PROFILE`): ankle-deep 2 m past the waterline,
 * knee at 4.5 m, waist at 7.5 m, chest at 10.5 m, and from there on deeper
 * than a person stands (`FLOAT_DEPTH`), out to about 2.1 m at the rope. Where
 * it is that deep the body does not walk the floor: it floats, feet held
 * `FLOAT_DEPTH` under the surface, and swims (`beachBodyFloorAt`, `swim.ts`).
 * Nobody can drown: the rope bounds it and the float floor never sinks.
 *
 * THE SWIM ZONE is the full-width middle of the crescent, closed on the water
 * side by the floating rope. Outside it, and along the squeezed ends, the
 * player can walk the dry sand down to the water but cannot go in.
 *
 * HOW THE PLAYER WADES. `beachHeightAt` is asked by `playerNav.groundAt`
 * BEFORE the water test, exactly like the jetty and the Water Metro: inside
 * the beach it answers with the sand's own height. The rope and the dry edges
 * are ordinary `shore` solids (`beachSolids`), so the player slides along them
 * like along any other shore; and the land's own shore wall is opened along
 * the beach (`beachOpensShore`).
 *
 * FRAME: world metres, +x east, +z south (north is -z), y up, y = 0 the land.
 */

import { createRng } from '../layout'
import { LIGHTHOUSE_PLOT } from '../lighthouse/plot'
import { OPEN_WATER } from '../marine/composition'
import { SEA_WALL_DROP } from '../marine/walkway/paving'
import type { Solid } from '../navigation/festivalSolids'

export type Vec2 = readonly [number, number]

/* -------------------------------------------------------------- datum --- */

/** Still water, world y. Same derivation as every other marine module. */
export const BEACH_WATER_Y = -SEA_WALL_DROP

/** Height of the sand strip laid over the flat land, world y. */
export const SAND_LIFT = 0.02

/* ------------------------------------------------------------ the shore --- */

/** North end of the beach, world z: 4 m clear of the lighthouse plot's south edge. */
export const BEACH_Z0 = LIGHTHOUSE_PLOT.z + LIGHTHOUSE_PLOT.radius + 4
/**
 * South end of the beach, world z. The bridge's north landing and its
 * overlook (benches, lamps, railing) start at about z = -186; this keeps 6 m
 * of plain bank between them.
 */
export const BEACH_Z1 = -192

/**
 * The land edge the beach is built off: the x of `OPEN_WATER`'s straight west
 * edge over the beach's span. Read off the composition, not typed in, so the
 * beach follows the water if the shore is ever moved (and the test fails if
 * that edge stops being one straight north-south line here).
 */
export const SHORE_X: number = (() => {
  // The WEST-most straight edge spanning the beach: the water's far (east)
  // boundary is a vertical line too, and must not win.
  let best = Infinity
  for (let i = 0; i < OPEN_WATER.length; i += 1) {
    const a = OPEN_WATER[i]
    const b = OPEN_WATER[(i + 1) % OPEN_WATER.length]
    if (a[0] !== b[0]) continue
    const lo = Math.min(a[1], b[1])
    const hi = Math.max(a[1], b[1])
    if (lo <= BEACH_Z0 && hi >= BEACH_Z1) best = Math.min(best, a[0])
  }
  return Number.isFinite(best) ? best : 54
})()

/**
 * The stretch of shoreline the beach occupies -- for the breakwater (it leaves
 * this gap free of tetrapods) and anyone else who lines things up on the bank.
 * A north-south line, x0 === x1.
 */
export const BEACH_SHORE = { x0: SHORE_X, z0: BEACH_Z0, x1: SHORE_X, z1: BEACH_Z1 } as const

/* ------------------------------------------------------------ the slope --- */

/**
 * Sand height against distance out from the land edge, at full width.
 * (d metres east of `SHORE_X`, world y.) A short berm, a gentle dry face to
 * the waterline at 10.5 m, then a long gentle shelf under the water: ankle,
 * knee, waist, chest, then swimming depth out to the rope at 38 m, then a
 * drop-off nobody can reach.
 */
const PROFILE: readonly Vec2[] = [
  [0, SAND_LIFT],
  [1, -0.35],
  [2.5, -0.85],
  [5, -1.45],
  [7.5, -1.92],
  [10.5, BEACH_WATER_Y],
  [12.5, BEACH_WATER_Y - 0.2],
  [15, BEACH_WATER_Y - 0.48],
  [18, BEACH_WATER_Y - 0.88],
  [21, BEACH_WATER_Y - 1.22],
  [25, BEACH_WATER_Y - 1.58],
  [30, BEACH_WATER_Y - 1.85],
  [38, BEACH_WATER_Y - 2.1],
  [46, BEACH_WATER_Y - 3.2],
]

/** Where the full-width slope meets still water, metres out from the land edge. */
export const WATERLINE_D = 10.5
/** Furthest the sand mesh reaches, metres out (all of it under water past ~12 m). */
export const SLOPE_END_D = PROFILE[PROFILE.length - 1][0]
/** The buoy rope's furthest point, at the middle of its bow, metres out from the land edge. */
export const ROPE_D = 38
/** The rope's two seaward corners, metres out: where the bow starts. */
export const ROPE_END_D = 24
/** How square the rope's bow is: 2 is an ellipse, higher fills the corners. */
const ROPE_BULGE = 2.6
/** Dry edge where the player may not wade: metres out, at full width. ~0.17 m above still water. */
export const DRY_LINE_D = 9.4
/** Width of the sand strip laid on the land behind the slope, metres, at full width. */
export const LAND_STRIP = 7

/** How far the beach slope is squeezed in at its ends (0..1 of full width). */
const SQUEEZE_MIN = 0.12
/** Length over which each end of the crescent opens to full width, metres. */
export const END_RAMP = 7

/** Swim zone along the shore: the full-width middle of the crescent. */
export const SWIM_Z0 = BEACH_Z0 + END_RAMP
export const SWIM_Z1 = BEACH_Z1 - END_RAMP

/** Slack between the walkable area and the rope/dry-edge solids, metres. */
const WALK_PAD = 0.6
/** Half thickness of the rope's collision and the dry edge's, metres. */
const EDGE_R = 0.12

const smooth01 = (t: number) => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

/** 1 over the middle of the beach, `SQUEEZE_MIN` at either end, 0 outside. */
export function squeeze(z: number): number {
  if (z < BEACH_Z0 || z > BEACH_Z1) return 0
  const open = Math.min(smooth01((z - BEACH_Z0) / END_RAMP), smooth01((BEACH_Z1 - z) / END_RAMP))
  return SQUEEZE_MIN + (1 - SQUEEZE_MIN) * open
}

/** Full-width profile height at `d` metres out. Piecewise linear. */
export function profileY(d: number): number {
  if (d <= PROFILE[0][0]) return PROFILE[0][1]
  for (let i = 1; i < PROFILE.length; i += 1) {
    const [d1, y1] = PROFILE[i]
    if (d <= d1) {
      const [d0, y0] = PROFILE[i - 1]
      return y0 + ((y1 - y0) * (d - d0)) / (d1 - d0)
    }
  }
  const [dl, yl] = PROFILE[PROFILE.length - 1]
  const [dp, yp] = PROFILE[PROFILE.length - 2]
  return yl + ((yl - yp) / (dl - dp)) * (d - dl)
}

/** Width of the sand strip on the land at `z`, metres (0 outside the beach). At most 7.6 m. */
export function landStripWidth(z: number): number {
  const s = squeeze(z)
  if (s <= 0) return 0
  // A little hand-raked wander so the grass line is not ruled.
  return LAND_STRIP * Math.sqrt(s) + 0.35 * Math.sin(z * 0.37) + 0.25 * Math.sin(z * 1.13 + 1.7)
}

/** The sand's surface height at a world point (any point; the slope is extrapolated). */
export function sandY(x: number, z: number): number {
  const d = x - SHORE_X
  if (d <= 0) return SAND_LIFT
  const s = Math.max(squeeze(z), SQUEEZE_MIN)
  return profileY(d / s)
}

/** Still-water depth over the sand at a point, metres (negative above water). */
export function waterDepthAt(x: number, z: number): number {
  return BEACH_WATER_Y - sandY(x, z)
}

/* ------------------------------------------------------------ the rope --- */

/** The rope's distance out from the land edge at `z`, metres: a bow from `ROPE_END_D` to `ROPE_D`. */
export function ropeD(z: number): number {
  const half = (SWIM_Z1 - SWIM_Z0) / 2
  const u = Math.min(1, Math.abs(z - (SWIM_Z0 + SWIM_Z1) / 2) / half)
  return ROPE_END_D + (ROPE_D - ROPE_END_D) * Math.sqrt(Math.max(0, 1 - Math.pow(u, ROPE_BULGE)))
}

/** Points on the rope's bow. Denser towards the corners, where it turns. */
const ROPE_ARC_STEPS = 22

/**
 * The buoy rope, as a polyline: from a stake on the dry sand at the north end
 * of the swim zone, out, round the bow on the seaward side, and back in to a
 * stake at the south end. World metres.
 */
export const ROPE_LINE: readonly Vec2[] = (() => {
  const out: Vec2[] = [[SHORE_X + DRY_LINE_D, SWIM_Z0]]
  for (let i = 0; i <= ROPE_ARC_STEPS; i += 1) {
    // Cosine spacing: short runs at the corners, long ones across the middle.
    const t = (1 - Math.cos((Math.PI * i) / ROPE_ARC_STEPS)) / 2
    const z = SWIM_Z0 + (SWIM_Z1 - SWIM_Z0) * t
    out.push([SHORE_X + ropeD(z), z])
  }
  out.push([SHORE_X + DRY_LINE_D, SWIM_Z1])
  return out
})()

/** The beach's whole footprint (sand + slope + swim zone), world box. */
export const BEACH_BOUNDS = {
  minX: SHORE_X - LAND_STRIP - 1.2,
  maxX: SHORE_X + SLOPE_END_D,
  minZ: BEACH_Z0,
  maxZ: BEACH_Z1,
} as const

/** The swim zone, world box (the rope's bounding box). */
export const SWIM_ZONE = {
  minX: SHORE_X + DRY_LINE_D,
  maxX: SHORE_X + ROPE_D,
  minZ: SWIM_Z0,
  maxZ: SWIM_Z1,
} as const

/**
 * The beach's areas, for anything that spreads things over it (the toys in
 * `props/`, the river-bank fence, the swim rings). Boxes are world metres;
 * the functions are the exact shapes.
 *
 *   sand   the dry sand: the land strip and the slope down to `DRY_LINE_D`.
 *   swim   inside the rope (water and the wet sand it laps).
 */
export const BEACH_AREAS = {
  sand: {
    minX: SHORE_X - LAND_STRIP - 0.6,
    maxX: SHORE_X + DRY_LINE_D,
    minZ: BEACH_Z0,
    maxZ: BEACH_Z1,
  },
  swim: SWIM_ZONE,
} as const

/** Is this point inside the beach's footprint box (grown by `pad`)? */
export function inBeachFootprint(x: number, z: number, pad = 0): boolean {
  return (
    x >= BEACH_BOUNDS.minX - pad &&
    x <= BEACH_BOUNDS.maxX + pad &&
    z >= BEACH_BOUNDS.minZ - pad &&
    z <= BEACH_BOUNDS.maxZ + pad
  )
}

/** Inside the rope (the water the player may wade and swim in), grown by `pad`. */
export function inSwimZone(x: number, z: number, pad = 0): boolean {
  if (z < SWIM_Z0 - pad || z > SWIM_Z1 + pad) return false
  const d = x - SHORE_X
  if (d < -pad) return false
  return d <= ropeD(Math.min(SWIM_Z1, Math.max(SWIM_Z0, z))) + pad
}

/** On the dry sand (land strip or dry slope), at the exact shape. */
export function onBeachSand(x: number, z: number): boolean {
  const s = squeeze(z)
  if (s <= 0) return false
  const d = x - SHORE_X
  if (d <= 0) return d >= -landStripWidth(z)
  return d <= DRY_LINE_D * s
}

/* ---------------------------------------------------- depth & swimming --- */

/** Deepest still water anywhere the player can reach inside the rope, metres. ~2.2. */
export const MAX_SWIM_DEPTH = BEACH_WATER_Y - profileY(ROPE_D + WALK_PAD)

/**
 * Water at least this deep and the body floats: it stops walking the floor
 * and swims, its feet held this far under still water. A 1.7 m person's chest.
 */
export const FLOAT_DEPTH = 1.3
/** World y the floating body's feet are held at. */
export const BEACH_FLOAT_Y = BEACH_WATER_Y - FLOAT_DEPTH
/** Water at least this deep counts as "deep" (waist): swim rings float here, no emotes. */
export const RING_MIN_DEPTH = 0.9
/**
 * How far over still water the shallows sheet floats, metres (`geometry.ts`).
 * Inside the rope there is no other water drawn over the sand, so this flat
 * sheet IS the surface a swimmer is seen at: `swim.ts` holds heads over it.
 */
export const SHALLOWS_LIFT = 0.2

/* -------------------------------------------------------- the player --- */

/**
 * The walking surface on the beach, or null where the beach has no say.
 *
 * Asked by `playerNav.groundAt` before the water: inside the beach this is the
 * sand's height -- dry sand, the wet slope, or the sea floor inside the rope.
 * Null outside the beach and in the water past the dry edge or the rope, which
 * leaves the normal land/water answer (and the water says no).
 *
 * On the hot path: two compares reject everything away from the beach.
 */
export function beachHeightAt(x: number, z: number): number | null {
  if (z < BEACH_Z0 || z > BEACH_Z1) return null
  if (x < SHORE_X - LAND_STRIP - 1.2 || x > SHORE_X + ROPE_D + WALK_PAD) return null
  const d = x - SHORE_X
  if (d <= 0) {
    // The sand strip on the land: only where the sand is actually laid. The
    // walking height stays the land's own 0 (the 2 cm lift is paint), so
    // everything else standing on this ground still reads level.
    return d >= -landStripWidth(z) ? 0 : null
  }
  const s = squeeze(z)
  if (inSwimZone(x, z, WALK_PAD)) return profileY(d / Math.max(s, SQUEEZE_MIN))
  if (d <= (DRY_LINE_D + WALK_PAD) * s) return profileY(d / s)
  return null
}

/**
 * What the BODY stands on at the beach: the sand, except where the water is
 * deeper than `FLOAT_DEPTH`, where it floats at `BEACH_FLOAT_Y` instead. This
 * is the height `playerNav` reports, so the body, the camera and other
 * players' figures of this player all ride the water instead of the floor.
 */
export function beachBodyFloorAt(x: number, z: number): number | null {
  const y = beachHeightAt(x, z)
  return y === null ? null : Math.max(y, BEACH_FLOAT_Y)
}

/** True while the sand at this point is under still water (wading). */
export function beachIsWet(x: number, z: number): boolean {
  return sandY(x, z) < BEACH_WATER_Y
}

/**
 * Should the land's shore wall be left open here? True on the land edge along
 * the beach, where the player walks off the land onto the slope.
 * (`mx`, `mz` is the midpoint of one shore run.)
 */
export function beachOpensShore(mx: number, mz: number): boolean {
  return Math.abs(mx - SHORE_X) < 0.5 && mz > BEACH_Z0 && mz < BEACH_Z1
}

/* ------------------------------------------------------------- props --- */

export type Umbrella = { x: number; z: number; y: number; tilt: number; yaw: number; colours: readonly [string, string] }
export type Towel = { x: number; z: number; yaw: number; colour: string; stripe: string }
/** A sun lounger. Its length runs along `yaw` (u = (cos yaw, sin yaw)): head end at -u, feet at +u, the sea. */
export type Lounger = { x: number; z: number; yaw: number; colour: string }
export type Ball = { x: number; z: number; r: number; spin: number; floating: boolean }
export type BalloonPost = { x: number; z: number; height: number; balloons: { dx: number; dy: number; dz: number; r: number; colour: string }[] }
export type Duck = { x: number; z: number; yaw: number; scale: number }
export type Buoy = { x: number; z: number; colour: string }
export type Kite = {
  /** Stake in the sand the string is tied to. */
  ax: number
  az: number
  /** Kite centre. */
  kx: number
  ky: number
  kz: number
  size: number
  colours: readonly [string, string]
  phase: number
}
export type Flag = { x: number; z: number }
/** An inflatable swim ring: afloat in the swim zone, or one of the pile on the sand. */
export type SwimRing = { x: number; z: number; yaw: number; colour: string; stripe: string }
/** The pile of spare rings on the sand: a centre and the rings in it, bottom first. */
export type RingStack = { x: number; z: number; rings: (SwimRing & { y: number; tilt: number })[] }

export type BeachPlan = {
  umbrellas: Umbrella[]
  towels: Towel[]
  loungers: Lounger[]
  balls: Ball[]
  balloonPosts: BalloonPost[]
  ducks: Duck[]
  buoys: Buoy[]
  kites: Kite[]
  flags: Flag[]
  /** Swim rings afloat, free for anyone to get in. */
  rings: SwimRing[]
  ringStack: RingStack
}

export const BEACH_SEED = 0xbeac4

/** How many of each. The test checks the plan delivers exactly these. */
export const BEACH_COUNTS = {
  umbrellas: 8,
  towels: 10,
  loungers: 6,
  balls: 12,
  floatingBalls: 4,
  balloonPosts: 6,
  balloonsPerPost: 5,
  ducks: 12,
  kites: 6,
  flags: 2,
  rings: 6,
  stackedRings: 5,
} as const

/** Buoy spacing along the rope, metres. */
export const BUOY_SPACING = 1.6

/**
 * A swim ring, metres: a torus of `radius` (centre of the tube) and `tube`
 * (tube radius). Outer edge 0.55 m from the centre, the hole 0.29 m.
 */
export const RING = { radius: 0.42, tube: 0.13 } as const

const UMBRELLA_COLOURS: readonly (readonly [string, string])[] = [
  ['#e8473b', '#fff6e6'],
  ['#2f86d6', '#fff6e6'],
  ['#f4b51c', '#e8473b'],
  ['#1fae8a', '#fff6e6'],
  ['#ec6aa8', '#fff6e6'],
  ['#7a4fd1', '#f4b51c'],
]
const TOWEL_COLOURS = ['#ff6f61', '#3aa0e8', '#ffd23f', '#5ccf7a', '#f08ac0', '#ffffff', '#ff9f1c', '#7c6cf2']
const BALLOON_COLOURS = ['#ff3b3b', '#ffd400', '#2f8bff', '#2ecc71', '#ff7ad9', '#ff8c1a', '#a55bff', '#ffffff']
const KITE_COLOURS: readonly (readonly [string, string])[] = [
  ['#ff3b3b', '#ffd400'],
  ['#2f8bff', '#ffffff'],
  ['#2ecc71', '#ff7ad9'],
  ['#ff8c1a', '#2f8bff'],
  ['#a55bff', '#ffd400'],
]
/** Ring colour and its stripe: the bright inflatable kind. */
const RING_COLOURS: readonly (readonly [string, string])[] = [
  ['#ff4f6d', '#ffffff'],
  ['#ffcf1f', '#ff6a00'],
  ['#2fb8ff', '#ffffff'],
  ['#4fe07a', '#ffffff'],
  ['#ff7ad9', '#ffe14d'],
  ['#ff8c1a', '#ffffff'],
  ['#a55bff', '#ffffff'],
]

/** Walk a polyline at a fixed spacing; returns points (not including the ends' duplicates). */
function alongLine(line: readonly Vec2[], spacing: number, keep: (x: number, z: number) => boolean): Vec2[] {
  const out: Vec2[] = []
  let carry = 0
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const len = Math.hypot(bx - ax, bz - az)
    let s = carry
    while (s <= len + 1e-9) {
      const x = ax + ((bx - ax) * s) / len
      const z = az + ((bz - az) * s) / len
      if (keep(x, z)) out.push([x, z])
      s += spacing
    }
    carry = s - len
  }
  return out
}

/** Distance out from the land edge where the full-width shelf reaches `depth`, metres. */
export function dForDepth(depth: number): number {
  let d = WATERLINE_D
  while (d < SLOPE_END_D && BEACH_WATER_Y - profileY(d) < depth) d += 0.05
  return d
}

/** Deterministic: same seed, same beach, on every machine and in every test. */
export function planBeach(seed = BEACH_SEED): BeachPlan {
  const rng = createRng(seed)
  const jitter = (a: number) => (rng() - 0.5) * 2 * a
  // Where things stand along the shore: the swim zone's span, a little in.
  const za = SWIM_Z0 + 1.5
  const span = SWIM_Z1 - SWIM_Z0 - 3
  const along = (i: number, n: number, offset = 0.5) => za + (span * (i + offset)) / n

  // Loungers: a row on the land strip's sand, facing the sea (+x), heads to the land.
  const loungers: Lounger[] = []
  for (let i = 0; i < BEACH_COUNTS.loungers; i += 1) {
    loungers.push({
      x: SHORE_X - 4,
      z: along(i, BEACH_COUNTS.loungers),
      yaw: jitter(0.1),
      colour: ['#f5f1e6', '#3aa0e8', '#ff6f61'][i % 3],
    })
  }

  // Umbrellas: two staggered rows, one on the land beside the loungers' feet
  // and one on the dry upper slope.
  const umbrellas: Umbrella[] = []
  const half = BEACH_COUNTS.umbrellas / 2
  for (let i = 0; i < BEACH_COUNTS.umbrellas; i += 1) {
    const row = i < half ? 0 : 1
    const k = row === 0 ? i : i - half
    const z = along(k, half, row === 0 ? 0.25 : 0.75) + jitter(0.6)
    const d = row === 0 ? -1.4 + jitter(0.3) : 3 + jitter(0.4)
    const x = SHORE_X + (d > 0 ? d * squeeze(z) : d)
    umbrellas.push({
      x,
      z,
      y: sandY(x, z),
      tilt: 0.08 + rng() * 0.1,
      yaw: rng() * Math.PI * 2,
      colours: UMBRELLA_COLOURS[i % UMBRELLA_COLOURS.length],
    })
  }

  // Towels: in the shade, beside an umbrella each, plus two in the sun.
  const towels: Towel[] = []
  for (let i = 0; i < BEACH_COUNTS.towels; i += 1) {
    const u = umbrellas[i % umbrellas.length]
    const extra = i >= umbrellas.length
    const side = extra ? -1 : 1
    towels.push({
      x: u.x + (extra ? 1.6 : 0.6) + jitter(0.2),
      z: u.z + side * (1.3 + rng() * 0.3),
      yaw: jitter(0.25),
      colour: TOWEL_COLOURS[i % TOWEL_COLOURS.length],
      stripe: TOWEL_COLOURS[(i + 3) % TOWEL_COLOURS.length],
    })
  }

  // Beach balls: some on the sand, some bobbing in the swim zone.
  const balls: Ball[] = []
  const dryBalls = BEACH_COUNTS.balls - BEACH_COUNTS.floatingBalls
  for (let i = 0; i < dryBalls; i += 1) {
    const z = BEACH_Z0 + END_RAMP * 0.7 + ((BEACH_Z1 - BEACH_Z0 - END_RAMP * 1.4) * (i + 0.5)) / dryBalls + jitter(1)
    const d = 0.8 + rng() * 6.5
    const r = 0.22 + rng() * 0.1
    balls.push({ x: SHORE_X + d * squeeze(z), z, r, spin: rng() * Math.PI * 2, floating: false })
  }
  for (let i = 0; i < BEACH_COUNTS.floatingBalls; i += 1) {
    const z = along(i, BEACH_COUNTS.floatingBalls) + jitter(1.5)
    balls.push({ x: SHORE_X + 13 + rng() * (ropeD(z) - 17), z, r: 0.3, spin: rng() * Math.PI * 2, floating: true })
  }

  // Balloon bunches tied to posts along the back of the beach. The south end
  // stops 9 m short of the beach's end, not 5: the Party Side bridge foot's
  // walking lane to the DJ crowd (x 42..50, z -185.6..-199.6) runs over the
  // back of the sand there, and a post at z -197 stood in it.
  const POST_END_NORTH = 5
  const POST_END_SOUTH = 9
  const balloonPosts: BalloonPost[] = []
  for (let i = 0; i < BEACH_COUNTS.balloonPosts; i += 1) {
    const z =
      BEACH_Z0 + POST_END_NORTH + ((BEACH_Z1 - BEACH_Z0 - POST_END_NORTH - POST_END_SOUTH) * i) / (BEACH_COUNTS.balloonPosts - 1)
    const balloons: BalloonPost['balloons'] = []
    for (let k = 0; k < BEACH_COUNTS.balloonsPerPost; k += 1) {
      const a = (k / BEACH_COUNTS.balloonsPerPost) * Math.PI * 2 + rng() * 0.6
      const spread = 0.28 + rng() * 0.12
      balloons.push({
        dx: Math.cos(a) * spread,
        dy: 1.0 + rng() * 0.55,
        dz: Math.sin(a) * spread,
        r: 0.26 + rng() * 0.05,
        colour: BALLOON_COLOURS[(i * 3 + k) % BALLOON_COLOURS.length],
      })
    }
    balloonPosts.push({ x: SHORE_X - Math.max(0.5, landStripWidth(z) - 0.5), z, height: 2.2, balloons })
  }

  // Rubber ducks afloat inside the rope, clear of it and of the waterline.
  const ducks: Duck[] = []
  for (let i = 0; i < BEACH_COUNTS.ducks; i += 1) {
    const z = SWIM_Z0 + 2.5 + ((SWIM_Z1 - SWIM_Z0 - 5) * (i + 0.5)) / BEACH_COUNTS.ducks + jitter(1)
    const x = SHORE_X + 12.5 + rng() * (ropeD(z) - 15)
    ducks.push({ x, z, yaw: rng() * Math.PI * 2, scale: 0.85 + rng() * 0.35 })
  }

  // Buoys on the rope: only the stretch that is afloat.
  const buoys: Buoy[] = alongLine(ROPE_LINE, BUOY_SPACING, (x, z) => waterDepthAt(x, z) > 0.15).map((p, i) => ({
    x: p[0],
    z: p[1],
    colour: i % 2 === 0 ? '#ff5a1f' : '#ffffff',
  }))

  // Kites: strings staked near the waterline. The sea breeze blows onshore
  // (east to west), so each kite flies down-wind of its stake, over the beach.
  const kites: Kite[] = []
  for (let i = 0; i < BEACH_COUNTS.kites; i += 1) {
    const az = BEACH_Z0 + 6 + ((BEACH_Z1 - BEACH_Z0 - 12) * (i + 0.5)) / BEACH_COUNTS.kites
    const ax = SHORE_X + (6.5 + rng() * 1.5) * squeeze(az)
    kites.push({
      ax,
      az,
      kx: ax - 8 - rng() * 6,
      ky: 24 + rng() * 14,
      kz: az + jitter(5),
      size: 1.6 + rng() * 0.6,
      colours: KITE_COLOURS[i % KITE_COLOURS.length],
      phase: rng() * Math.PI * 2,
    })
  }

  // Red-over-yellow lifeguard flags at the two rope stakes: "swim between the flags".
  const flags: Flag[] = [
    { x: ROPE_LINE[0][0] - 0.6, z: ROPE_LINE[0][1] },
    { x: ROPE_LINE[ROPE_LINE.length - 1][0] - 0.6, z: ROPE_LINE[ROPE_LINE.length - 1][1] },
  ]

  // Swim rings afloat where the water is waist-deep or more, so they can be
  // waded out to, and clear of the rope.
  const rings: SwimRing[] = []
  const ringD0 = dForDepth(RING_MIN_DEPTH + 0.15)
  for (let i = 0; i < BEACH_COUNTS.rings; i += 1) {
    const z = along(i, BEACH_COUNTS.rings) + jitter(1.2)
    // Alternate near (just past waist-deep) and far (swimming depth).
    const reach = ropeD(z) - 3 - ringD0
    const d = ringD0 + (i % 2 === 0 ? 0.6 + rng() * 2 : reach * (0.45 + rng() * 0.5))
    const [colour, stripe] = RING_COLOURS[i % RING_COLOURS.length]
    rings.push({ x: SHORE_X + d, z, yaw: rng() * Math.PI * 2, colour, stripe })
  }

  // The pile of spare rings on the land strip by the north flag.
  const stackX = SHORE_X - 1.6
  const stackZ = SWIM_Z0 - 1.2
  const stacked: RingStack['rings'] = []
  for (let i = 0; i < BEACH_COUNTS.stackedRings; i += 1) {
    const [colour, stripe] = RING_COLOURS[(i + 2) % RING_COLOURS.length]
    stacked.push({
      x: stackX + jitter(0.07),
      z: stackZ + jitter(0.07),
      y: SAND_LIFT + RING.tube + i * RING.tube * 1.85,
      tilt: jitter(0.06),
      yaw: rng() * Math.PI * 2,
      colour,
      stripe,
    })
  }

  return {
    umbrellas,
    towels,
    loungers,
    balls,
    balloonPosts,
    ducks,
    buoys,
    kites,
    flags,
    rings,
    ringStack: { x: stackX, z: stackZ, rings: stacked },
  }
}

/* ----------------------------------------------------------- loungers --- */

/**
 * The sun lounger, metres, in its own frame: u along its length (+u the foot
 * end, towards the sea), v across, y up from the sand. ONE set of numbers for
 * the mesh (`geometry.ts` builds every piece between the points
 * `loungerParts` returns), the collision box and the lie-down pose, so the
 * three cannot drift apart -- which is what happened when the backrest was a
 * separately-placed slab: it floated 16 cm over the seat's head end with a
 * leg standing alone under it.
 */
export const LOUNGER = {
  width: 0.65,
  /** Top of the seat cushion. */
  seatTop: 0.38,
  seatThick: 0.07,
  /** The seat runs from the hinge (head end) to the foot end. */
  seatU0: -0.3,
  seatU1: 0.95,
  /** Backrest: hinged at the seat's head end, raised `backAngle` from flat. */
  backLen: 0.8,
  backAngle: 0.72,
  backThick: 0.06,
  /** Legs and rails. */
  legSize: 0.045,
  railH: 0.05,
} as const

/** The lounger's footprint, along u: from the backrest's top to the seat's foot. */
export const LOUNGER_U_MIN = LOUNGER.seatU0 - LOUNGER.backLen * Math.cos(LOUNGER.backAngle) - LOUNGER.backThick / 2
export const LOUNGER_U_MAX = LOUNGER.seatU1
/** Overall length, metres. */
export const LOUNGER_LENGTH = LOUNGER_U_MAX - LOUNGER_U_MIN

export type P3 = readonly [number, number, number]
/** A straight piece of the lounger: a box from `a` to `b` (centreline), `w` across v, `t` thick. */
export type LoungerBeam = { a: P3; b: P3; w: number; t: number; part: 'seat' | 'back' | 'leg' | 'rail' | 'strut' }

/** A point of the lounger's own frame (u, y, v) in world metres. */
export function loungerToWorld(l: Lounger, u: number, y: number, v: number): P3 {
  const c = Math.cos(l.yaw)
  const s = Math.sin(l.yaw)
  return [l.x + u * c - v * s, sandY(l.x, l.z) + y, l.z + u * s + v * c]
}

/**
 * Every piece of one lounger, in its OWN frame (u, y, v): the seat, the
 * backrest hinged at the seat's head end, two side rails, four legs and two
 * struts propping the backrest. Every leg's top meets the rail under the seat
 * and every strut's top meets the backrest's underside; the test checks it.
 */
export function loungerBeams(): LoungerBeam[] {
  const L = LOUNGER
  const seatY = L.seatTop - L.seatThick / 2
  const railY = L.seatTop - L.seatThick - L.railH / 2
  const legTop = railY + L.railH / 2
  const side = L.width / 2 - L.legSize
  const hinge: P3 = [L.seatU0, seatY, 0]
  const top: P3 = [L.seatU0 - L.backLen * Math.cos(L.backAngle), seatY + L.backLen * Math.sin(L.backAngle), 0]
  // The struts meet the backrest's underside 55% of the way up it.
  const k = 0.55
  const under = L.backThick / 2
  const sx = hinge[0] + (top[0] - hinge[0]) * k - Math.sin(L.backAngle) * under
  const sy = hinge[1] + (top[1] - hinge[1]) * k - Math.cos(L.backAngle) * under
  const beams: LoungerBeam[] = [
    { part: 'seat', a: hinge, b: [L.seatU1, seatY, 0], w: L.width, t: L.seatThick },
    { part: 'back', a: hinge, b: top, w: L.width, t: L.backThick },
  ]
  for (const v of [-side, side]) {
    beams.push({ part: 'rail', a: [L.seatU0, railY, v], b: [L.seatU1, railY, v], w: L.legSize, t: L.railH })
    for (const u of [L.seatU0 + 0.06, L.seatU1 - 0.06]) {
      beams.push({ part: 'leg', a: [u, 0, v], b: [u, legTop, v], w: L.legSize, t: L.legSize })
    }
    beams.push({ part: 'strut', a: [sx + 0.12, 0, v], b: [sx, sy, v], w: L.legSize, t: L.legSize })
  }
  return beams
}

/**
 * Where a body lies on a lounger: the seat's middle, facing its foot end
 * (the sea), and the heading the controller uses for that (0 looks -z).
 */
export function loungerLie(l: Lounger): { x: number; z: number; heading: number; seatY: number } {
  const p = loungerToWorld(l, (LOUNGER.seatU0 + LOUNGER.seatU1) / 2 - 0.1, 0, 0)
  // Forward (-sin h, -cos h) = (cos yaw, sin yaw).
  return { x: p[0], z: p[2], heading: Math.atan2(-Math.cos(l.yaw), -Math.sin(l.yaw)), seatY: sandY(l.x, l.z) + LOUNGER.seatTop }
}

/** Where a body stands after getting up: beside the lounger, on the sea side of its middle. */
export function loungerStandUp(l: Lounger): { x: number; z: number } {
  const p = loungerToWorld(l, 0.35, 0, LOUNGER.width / 2 + 0.55)
  return { x: p[0], z: p[2] }
}

/** Is (x, z) on a lounger's seat (inside its footprint, shrunk by `shrink`)? Returns its index or -1. */
export function loungerAt(plan: BeachPlan, x: number, z: number, shrink = 0): number {
  for (let i = 0; i < plan.loungers.length; i += 1) {
    const l = plan.loungers[i]
    const c = Math.cos(l.yaw)
    const s = Math.sin(l.yaw)
    const dx = x - l.x
    const dz = z - l.z
    const u = dx * c + dz * s
    const v = -dx * s + dz * c
    if (u >= LOUNGER_U_MIN + shrink && u <= LOUNGER_U_MAX - shrink && Math.abs(v) <= LOUNGER.width / 2 - shrink) return i
  }
  return -1
}

/* ----------------------------------------------------------- floaters --- */

/** Size of the shader's float-height array. Must hold every floater. */
export const FLOAT_SLOTS = 96

/* ------------------------------------------------------------- solids --- */

/** Chop a polyline into capsules no longer than 6 m (the solver's broadphase run). */
function pushLine(out: Solid[], line: readonly Vec2[], r: number): void {
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const len = Math.hypot(bx - ax, bz - az)
    if (len < 1e-6) continue
    const parts = Math.max(1, Math.ceil(len / 6))
    for (let k = 0; k < parts; k += 1) {
      const t0 = k / parts
      const t1 = (k + 1) / parts
      out.push({
        kind: 'capsule',
        tag: 'shore',
        ax: ax + (bx - ax) * t0,
        az: az + (bz - az) * t0,
        bx: ax + (bx - ax) * t1,
        bz: az + (bz - az) * t1,
        r,
      })
    }
  }
}

/** The dry edge of one squeezed end: from the land edge out to the rope stake. */
function dryEdge(fromZ: number, toZ: number): Vec2[] {
  const out: Vec2[] = []
  const dir = Math.sign(fromZ - toZ)
  // Overlap the land's own shore wall by a run's length, so no gap is left
  // where a shore run straddling the beach's end was opened.
  out.push([SHORE_X, fromZ + dir * 6])
  out.push([SHORE_X, fromZ])
  const steps = 8
  for (let i = 0; i <= steps; i += 1) {
    const z = fromZ + ((toZ - fromZ) * i) / steps
    out.push([SHORE_X + DRY_LINE_D * squeeze(z), z])
  }
  return out
}

/** Height a pole is hit at by a walking body, metres: the solid sits where the pole is at this height. */
const POLE_HIT_Y = 1

/**
 * What the player bumps into on the beach: the buoy rope, the dry edges of
 * the two squeezed ends, and the props that stand up. Each prop gets ONE
 * solid matching what is drawn (the test checks every solid against a prop):
 *
 *   umbrella      the thin pole only, where it is at body height (it leans)
 *   balloon post  its pole
 *   flag          its pole
 *   kite stake    the stake
 *   lounger       one oriented box over its whole drawn footprint, backrest
 *                 included, so there is no gap to snag in or pop up through
 *   ring stack    the pile of spare rings
 *
 * Towels, balls, ducks and floating rings are not solid. Tagged `shore` for
 * the edges so walking into the rope slides like walking into any bank.
 */
export function beachSolids(plan: BeachPlan = planBeach()): Solid[] {
  const out: Solid[] = []
  pushLine(out, dryEdge(BEACH_Z0, SWIM_Z0), EDGE_R)
  pushLine(out, ROPE_LINE, EDGE_R)
  pushLine(out, dryEdge(BEACH_Z1, SWIM_Z1), EDGE_R)
  for (const u of plan.umbrellas) {
    const lean = Math.tan(u.tilt) * POLE_HIT_Y
    out.push({ kind: 'circle', tag: 'canopy-post', x: u.x + Math.sin(u.yaw) * lean, z: u.z + Math.cos(u.yaw) * lean, r: 0.08 })
  }
  for (const p of plan.balloonPosts) out.push({ kind: 'circle', tag: 'lamp', x: p.x, z: p.z, r: 0.1 })
  for (const f of plan.flags) out.push({ kind: 'circle', tag: 'lamp', x: f.x, z: f.z, r: 0.06 })
  for (const k of plan.kites) out.push({ kind: 'circle', tag: 'equipment', x: k.ax, z: k.az, r: 0.06 })
  for (const l of plan.loungers) {
    const mid = (LOUNGER_U_MIN + LOUNGER_U_MAX) / 2
    out.push({
      kind: 'box',
      tag: 'bench',
      x: l.x + Math.cos(l.yaw) * mid,
      z: l.z + Math.sin(l.yaw) * mid,
      hu: LOUNGER_LENGTH / 2,
      hv: LOUNGER.width / 2,
      cu: Math.cos(l.yaw),
      su: Math.sin(l.yaw),
    })
  }
  out.push({ kind: 'circle', tag: 'equipment', x: plan.ringStack.x, z: plan.ringStack.z, r: RING.radius + RING.tube })
  return out
}

/* ------------------------------------------------------------- budget --- */

/** The whole beach is drawn in this many calls: sand, shallows, props, rings. */
export const BEACH_DRAW_CALLS = 4
/** Ceiling on the beach's triangles, all meshes together. */
export const BEACH_TRIANGLE_BUDGET = 18000
