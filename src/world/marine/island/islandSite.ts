/**
 * THE SOIL ISLAND IN THE CANAL, as a contract.
 *
 * A natural mud bank in the middle of the canal, with the big Pappanji
 * standing on it. This file is the published geometry: where the island is,
 * how high the ground is at any point on it, where the waterline runs, what
 * the boats have left to pass through, and what the effigy and the lighting
 * may stand on. Three other modules build against these numbers, so nothing
 * here is a literal that one of them should be retyping.
 *
 * Pure data and pure arithmetic -- no JSX, no React, no clock, and the only
 * three.js it reaches is a constant. So every claim below can be checked in
 * plain Node by `tests/unit/island.test.ts` instead of by looking at a
 * screenshot, which on this machine is the difference between a check and an
 * out-of-memory.
 *
 * ---------------------------------------------------------------------------
 * THE FRAME
 *
 * WORLD metres throughout: +x east, +z south, y = 0 at the promenade's walking
 * surface, still water `SEA_WALL_DROP` below that. NOT the Veli survey frame
 * the effigy is authored in -- `stage/site.ts` publishes `siteWorldPosition`
 * for the conversion, and getting that wrong is how the stage and the effigy
 * spent a development cycle rendering 1.67 km from the festival.
 *
 * ---------------------------------------------------------------------------
 * WHAT THE BRIEF ASKED FOR, AND WHAT IT COST
 *
 * "About half the canal width across, so open water is visible all round and a
 * boat lane stays clear on at least one side." The canal is 26.0 m wide, so
 * that is 13.0 m, and the island is exactly 13.0 m across it.
 *
 * The apparent conflict -- an 18 m boat corridor down a 26 m canal with a 13 m
 * island in it -- is not one, and the reason is worth reading before anybody
 * "fixes" the lane. Lane 0 is an OPEN lane, which `boats/sailing.ts` runs as a
 * RACETRACK: hulls travel at plus or minus the half-width and never on the
 * drawn line between them. The drawn centreline is a construction line. The
 * island goes in the middle of the racetrack, boats pass it on BOTH sides --
 * better than the "at least one side" asked for -- and the only change the lane
 * needed was 78 cm of extra half-width to put the two legs midway between the
 * island and the banks. See `CHANNEL_LANE_HALF_WIDTH` in `composition.ts`.
 *
 * Measured, with the island in place: 1.80 m of water between the waterline and
 * the nearest hull corner, and 1.80 m between a hull corner and the bank.
 *
 * ---------------------------------------------------------------------------
 * WHY THE ISLAND IS NOT CUT OUT OF `CHANNEL`
 *
 * The obvious move -- subtract the island from the water polygon -- is wrong
 * twice over, and both are load-bearing:
 *
 *   1. `playerNav.groundAt` sets `standable` to false over water, and
 *      `festivalSolids` walls the whole shoreline. Leaving the island INSIDE
 *      the water ring is therefore what makes it unwalkable, for free and by
 *      construction, with no collider to go stale. Cut it out and the island
 *      becomes standable ground in the middle of a canal nobody can swim.
 *   2. `tests/unit/composition.test.ts` requires every lane's centreline to be
 *      wet end to end, and lane 0's centreline runs straight through here.
 *
 * So the water polygon is untouched and the island is drawn ON it, its
 * submerged skirt hidden under the water surface. `onIsland` below is the
 * predicate for "soil, not water", and it is the one the island's own callers
 * use; `inWater` stays the answer for "may a person stand here".
 */

import { SEA_WALL_DROP } from '../walkway/paving'
import {
  BRIDGE,
  CHANNEL_LANE_CLEARANCE,
  CHANNEL_LANE_HALF_WIDTH,
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
  CHANNEL_WIDTH,
  ISLAND_ACROSS,
  ISLAND_BAY,
  ISLAND_CENTRE,
  ISLAND_REACH_ACROSS,
} from '../composition'
import {
  OUTLINE_BEARINGS,
  UNIT_EXTENT,
  UNIT_OUTLINE,
  UNIT_RADII,
} from './outline'

export type Vec2 = readonly [number, number]

/**
 * The canal and the island's seat, re-exported so this file is the ONE import
 * anything building on the bank needs.
 *
 * They are declared in `composition.ts` because that is where the layout lives
 * and because the boat lane is derived from the island's size there, which
 * would be a cycle the other way round. Re-exporting rather than restating them
 * means Agents 2, 3 and 4 have a single front door and no chance of half their
 * numbers coming from one file and half from another.
 */
export {
  CHANNEL_CENTRE_Z,
  CHANNEL_HALF_WIDTH,
  CHANNEL_LANE_CLEARANCE,
  CHANNEL_LANE_HALF_WIDTH,
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
  CHANNEL_WIDTH,
  ISLAND_ACROSS,
  ISLAND_BAY,
  ISLAND_CENTRE,
  ISLAND_REACH_ACROSS,
  ISLAND_SETBACK,
  WIDEST_CHANNEL_BEAM,
} from '../composition'

/* ------------------------------------------------------------- datum --- */

/**
 * World y of still water.
 *
 * `-SEA_WALL_DROP`, the same derivation `jetty/jettySite.ts` and
 * `boatjetty/boatJettySite.ts` already use, and the same -2.4 the Scene mounts
 * `Backwaters` at. It is derived rather than copied from the Scene because the
 * promenade's sea wall is the thing that decides it: the walkway's walking
 * surface is y = 0 and the water is one sea wall below it.
 */
export const WATER_Y = -SEA_WALL_DROP

/**
 * How far the crown of the mound stands above still water, metres.
 *
 * The brief says "a low mound about 1-1.5 m above water at the centre"; 1.25 is
 * the middle of that band. It is small on purpose -- a mud bank is not a hill,
 * and every centimetre here is a centimetre the 49 m effigy standing on it does
 * NOT need.
 */
export const MOUND_RISE = 1.25

/**
 * World y of the mound's NOMINAL crown: still water plus `MOUND_RISE`, -1.15 m.
 *
 * The drawn surface at the centre is this plus up to `RELIEF_AMPLITUDE` of
 * hummock, so this is the figure to quote and NOT the figure to stand anything
 * on. Use `islandHeightAt` for that; `EFFIGY_GROUND_Y` below is what it answers
 * at the crown.
 */
export const ISLAND_CROWN_Y = WATER_Y + MOUND_RISE

/**
 * How far the submerged skirt runs out past the waterline, metres, and how far
 * it drops over that run.
 *
 * The bank has to go somewhere below the water or its shore ring is a cut edge
 * hanging in the surface. Both numbers are small, and the run is deliberately
 * well inside `CHANNEL_LANE_CLEARANCE` (1.80 m) so that even the toe of the
 * skirt is clear of the boat corridor: a launch drawing half a metre meets the
 * skirt only 0.6 m out from the waterline, which leaves 1.2 m.
 */
export const SKIRT_RUN = 1.1
export const SKIRT_DROP = 0.85

/* ------------------------------------------------------------- shape --- */

/**
 * The waterline, as a closed ring of world points, counter-clockwise in
 * (x, z) with +z south.
 *
 * `OUTLINE_BEARINGS` points, which is the polygon that is actually DRAWN --
 * `island/build.ts` tessellates between these same bearings. Everything in
 * this file that asks "where is the shore?" interpolates between these radii
 * rather than re-evaluating the continuous curve, so the height field, the
 * containment test and the mesh cannot disagree about where the water starts.
 */
export const ISLAND_OUTLINE: readonly Vec2[] = UNIT_OUTLINE.map(
  (p) => [ISLAND_CENTRE[0] + p[0] * ISLAND_ACROSS, ISLAND_CENTRE[1] + p[1] * ISLAND_ACROSS] as Vec2,
)

/** The waterline radius at each sampled bearing, metres. */
export const ISLAND_RADII: readonly number[] = UNIT_RADII.map((r) => r * ISLAND_ACROSS)

/**
 * Waterline radius at an arbitrary bearing, metres.
 *
 * LINEARLY INTERPOLATED between the sampled radii, which is exactly what the
 * drawn edge does between two outline vertices. Calling `unitRadiusAt` here
 * instead would be a smoother curve and a WRONGER one: it bulges up to a
 * centimetre outside the triangles, so a height field built on it would float
 * the shore ring and a containment test built on it would call a hand's
 * breadth of open water "island".
 */
export function islandRadiusAt(bearing: number): number {
  const turn = Math.PI * 2
  const t = (((bearing % turn) + turn) % turn) / turn * OUTLINE_BEARINGS
  const i = Math.floor(t)
  const f = t - i
  const a = ISLAND_RADII[i % OUTLINE_BEARINGS]
  const b = ISLAND_RADII[(i + 1) % OUTLINE_BEARINGS]
  return a + (b - a) * f
}

/** Bounding box of the waterline, world metres. For the mini-map and for culling. */
export const ISLAND_EXTENT = {
  minX: ISLAND_CENTRE[0] + UNIT_EXTENT.minX * ISLAND_ACROSS,
  maxX: ISLAND_CENTRE[0] + UNIT_EXTENT.maxX * ISLAND_ACROSS,
  minZ: ISLAND_CENTRE[1] + UNIT_EXTENT.minZ * ISLAND_ACROSS,
  maxZ: ISLAND_CENTRE[1] + UNIT_EXTENT.maxZ * ISLAND_ACROSS,
  /** Across the canal, metres. 13.00 -- half the canal width, as asked. */
  across: UNIT_EXTENT.across * ISLAND_ACROSS,
  /** Along the canal, metres. 14.57 -- the bank is longer with the current. */
  along: UNIT_EXTENT.along * ISLAND_ACROSS,
} as const

/** Smallest and largest waterline radius, metres. 4.92 and 8.46. */
export const ISLAND_RADIUS_RANGE = {
  min: Math.min(...ISLAND_RADII),
  max: Math.max(...ISLAND_RADII),
} as const

/**
 * Plan area enclosed by the waterline, square metres, and the length of the
 * waterline itself. Reported rather than chosen; the test suite prints them.
 */
export const ISLAND_PLAN = (() => {
  let twiceArea = 0
  let perimeter = 0
  let cx = 0
  let cz = 0
  for (let i = 0; i < ISLAND_OUTLINE.length; i += 1) {
    const p = ISLAND_OUTLINE[i]
    const q = ISLAND_OUTLINE[(i + 1) % ISLAND_OUTLINE.length]
    const cross = (p[0] - ISLAND_CENTRE[0]) * (q[1] - ISLAND_CENTRE[1]) -
      (q[0] - ISLAND_CENTRE[0]) * (p[1] - ISLAND_CENTRE[1])
    twiceArea += cross
    cx += (p[0] - ISLAND_CENTRE[0] + q[0] - ISLAND_CENTRE[0]) * cross
    cz += (p[1] - ISLAND_CENTRE[1] + q[1] - ISLAND_CENTRE[1]) * cross
    perimeter += Math.hypot(q[0] - p[0], q[1] - p[1])
  }
  return {
    area: twiceArea / 2,
    perimeter,
    /**
     * The area centroid, world metres. It sits 1.38 m WEST of `ISLAND_CENTRE`,
     * which is the brief's "wider on one side" as a measurement: a symmetric
     * bank would put it on the centre to the last decimal.
     */
    centroid: [
      ISLAND_CENTRE[0] + cx / (3 * twiceArea),
      ISLAND_CENTRE[1] + cz / (3 * twiceArea),
    ] as Vec2,
  } as const
})()

/* ------------------------------------------------------------ ground --- */

/**
 * Smoothstep, for the mound profile. Zero slope at both ends.
 */
function smoothstep(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t
  return c * c * (3 - 2 * c)
}

/**
 * Height of the soil above still water at a point, given how far in from the
 * waterline it is as a fraction. `q = 0` is the waterline, `q = 1` the crown.
 *
 * `q * (2 - q)`, not `smoothstep(q)`, and the reason is a rendering one rather
 * than a geological one. Smoothstep has ZERO slope at both ends, so near the
 * shore the soil would lie within a centimetre of the water plane for the first
 * 30-50 cm of bank -- half a metre of coplanar, depth-fighting annulus all the
 * way round the island, flickering against an opaque water surface. This
 * profile leaves the shore at 2 * MOUND_RISE / radius (about 21 degrees on a
 * 6.5 m radius: a soft bank, nothing like a wall) and still arrives at the
 * crown flat, which is what "rising gently to a low mound" means.
 */
function moundProfile(q: number): number {
  const c = q < 0 ? 0 : q > 1 ? 1 : q
  return MOUND_RISE * c * (2 - c)
}

/**
 * Deterministic 2D value noise, -1..1, on a 1 m lattice. Same point, same
 * answer, on every reload and in every process -- there is no seed and no
 * `Math.random`, because the mesh and anything standing on the mesh have to
 * agree and they are built by different modules at different times.
 */
function relief(x: number, z: number): number {
  const hash = (i: number, j: number): number => {
    const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453123
    return v - Math.floor(v)
  }
  const xi = Math.floor(x)
  const zi = Math.floor(z)
  const xf = x - xi
  const zf = z - zi
  const u = xf * xf * (3 - 2 * xf)
  const v = zf * zf * (3 - 2 * zf)
  const a = hash(xi, zi)
  const b = hash(xi + 1, zi)
  const c = hash(xi, zi + 1)
  const d = hash(xi + 1, zi + 1)
  return ((a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v) * 2 - 1
}

/**
 * Metres of hummock and hollow laid over the smooth mound.
 *
 * Small -- a bank, not a rockery -- and it lives HERE rather than in the mesh
 * builder on purpose. `island/build.ts` does not compute heights at all: every
 * vertex of the soil comes back from `islandHeightAt`, so the surface somebody
 * stands on and the surface the renderer draws are the same function evaluated
 * twice. A displacement applied in the builder alone would float or sink
 * everything placed by this file by up to its own amplitude, silently, which is
 * the floating-landmark bug in miniature.
 */
export const RELIEF_AMPLITUDE = 0.09

/**
 * WORLD y of the island's surface under a point, or `null` in open water past
 * the toe of the skirt.
 *
 * This is THE function for anything that has to sit on the island -- the
 * effigy's feet, the floodlight bases, the rope stakes, a stone. Nothing
 * should be computing a height from `ISLAND_CROWN_Y` and a guess, which is how
 * a landmark ends up hovering: at the waterline this returns exactly `WATER_Y`
 * and at the centre exactly `ISLAND_CROWN_Y`, both by construction.
 *
 * Returning `null` rather than `WATER_Y` off the island is deliberate. A
 * caller that silently gets the water level back cannot tell "on the shore"
 * from "in the canal", and placing something at the water level because you
 * missed the island is the sinking half of the same bug as the floating half.
 */
export function islandHeightAt(x: number, z: number): number | null {
  const dx = x - ISLAND_CENTRE[0]
  const dz = z - ISLAND_CENTRE[1]
  const d = Math.hypot(dx, dz)
  // Bearing is undefined exactly on the centre; any bearing gives q = 1 there,
  // so pick one rather than short-circuiting to `ISLAND_CROWN_Y`. Returning the
  // nominal crown here instead would leave the surface 9 cm of relief away from
  // what this function answers one millimetre to the side -- a seam at the one
  // point the effigy is most likely to stand on.
  const r = islandRadiusAt(d < 1e-9 ? 0 : Math.atan2(dz, dx))
  if (d <= r) {
    const q = 1 - d / r
    // The relief is faded out at the shore by the same `q`, so the waterline
    // ring returns exactly `WATER_Y` however lumpy the middle of the bank is.
    // Without that fade the shore would wander 9 cm either side of the water
    // surface and the foam line would be above it in places and under it in
    // others.
    return WATER_Y + moundProfile(q) + relief(x * 0.55, z * 0.55) * RELIEF_AMPLITUDE * q
  }
  if (d <= r + SKIRT_RUN) return WATER_Y - SKIRT_DROP * smoothstep((d - r) / SKIRT_RUN)
  return null
}

/**
 * True when the point is on SOIL -- inside the waterline. The submerged skirt
 * is not soil anybody stands on, so it is outside this.
 */
export function onIsland(x: number, z: number): boolean {
  const dx = x - ISLAND_CENTRE[0]
  const dz = z - ISLAND_CENTRE[1]
  const d = Math.hypot(dx, dz)
  if (d < 1e-9) return true
  return d <= islandRadiusAt(Math.atan2(dz, dx))
}

/**
 * Metres from a point to the waterline: NEGATIVE inside the island, positive
 * out on the water.
 *
 * Measured radially, which is exact for a star-shaped outline near the shore
 * and slightly generous deep inside it. Near the shore is the only place it is
 * asked, which is the foam band, the wet-mud band and the clearance checks.
 */
export function distanceToIslandShore(x: number, z: number): number {
  const dx = x - ISLAND_CENTRE[0]
  const dz = z - ISLAND_CENTRE[1]
  const d = Math.hypot(dx, dz)
  if (d < 1e-9) return -islandRadiusAt(0)
  return d - islandRadiusAt(Math.atan2(dz, dx))
}

/* ------------------------------------------------- what may stand here --- */

/**
 * Soil left bare round the edge of the bank, metres.
 *
 * Nothing structural may stand in it. It is where the shore is too soft and too
 * close to the water to carry a load, and it is also where the brief's rope
 * stakes, firewood and straw bundles go -- so it is not empty, it just has
 * nothing load-bearing on it.
 */
export const SHORE_MARGIN = 1.5

/**
 * The disc at the crown that a structure may be BUILT on, metres.
 *
 * Measured from the narrowest bearing, not the average: a base sized on the
 * mean radius overhangs the bays. 3.42 m, so 6.84 m across.
 *
 * ## This is smaller than a 3x effigy's old base, and that is the point
 *
 * The brief asks for the Pappanji at about three times its height. Scale the
 * figure's OLD footing by three and the timber platform alone becomes 22.8 m
 * across, which is wider than the whole island. It does not have to: the brief
 * also says the base is now "visible bamboo or wooden frame at the feet and
 * behind the legs, ropes staked into the island soil". The island IS the
 * footing. The timber platform (`frame.add(new CylinderGeometry(3.4, 3.8, 0.8,
 * 12))` in `pappanji/Pappanji.tsx`, and `BODY.platformTop` in
 * `pappanji/burn.ts`) is what the brief asks to be removed, and removing it is
 * what makes a 49 m figure fit on a 13 m bank.
 *
 * It has no collider to remove with it: the effigy is not in
 * `navigation/festivalSolids`, and the "14 m barricade" that `stage/site.ts`
 * mentions is a placement rule for the club effigies, not a solid. Checked.
 */
export const ISLAND_BUILD_RADIUS = ISLAND_RADIUS_RANGE.min - SHORE_MARGIN

/**
 * Where the big Pappanji should stand: the crown.
 *
 * The effigy's own `PAPPANJI_SITE` puts it at world (-16, -156), 2 m down-frame
 * of here, and that still lands on firm soil -- `islandHeightAt(-16, -156)`
 * answers, and answers 15 cm below the crown. Either works. The crown is the
 * recommendation because the support is now ropes staked into the bank: staking
 * off-centre gives the up-frame ropes 2 m less purchase than the down-frame
 * ones, on a bank only 6.5 m in radius.
 *
 * WHICHEVER IS CHOSEN, the feet go at `islandHeightAt` of that point. Do not
 * use `ISLAND_CROWN_Y` for a figure that is not at the crown -- that is the
 * floating-landmark bug with a different number in it.
 */
export const EFFIGY_STANCE: Vec2 = ISLAND_CENTRE

/**
 * World y the effigy's feet sit at, if it stands at `EFFIGY_STANCE`.
 *
 * Read out of the height field rather than set to `ISLAND_CROWN_Y`, which is
 * the nominal mound height and is up to 9 cm off the drawn soil. The `?? 0` can
 * never fire -- `EFFIGY_STANCE` is the island's centre -- and is there because
 * the signature is honest about points that are not on the island at all.
 */
export const EFFIGY_GROUND_Y = islandHeightAt(EFFIGY_STANCE[0], EFFIGY_STANCE[1]) ?? 0

/**
 * The bearing from the island to the middle of the bridge deck, radians,
 * measured as `atan2(dx, dz)` -- the convention `stage/site.ts` uses for a
 * model built facing +z at yaw 0.
 *
 * The brief wants the figure "facing the bridge and walkway", and both are
 * east of here: the bridge crosses at x = 46 and the promenade runs up to it
 * at x = 46 too, so one bearing serves for both. Published as a bearing and
 * not as a yaw because the effigy is modelled facing -z (see `PAPPANJI_FACING`)
 * and the two conventions are deliberately kept apart -- silently flipping one
 * to match the other is how a 49 m figure ends up with its back to everybody.
 */
export const BRIDGE_BEARING_FROM_ISLAND = Math.atan2(
  BRIDGE[0] - ISLAND_CENTRE[0],
  BRIDGE[1] - ISLAND_CENTRE[1],
)

/** Metres from the island's waterline to the nearest point of the bridge deck. */
export const CLEAR_OF_BRIDGE = BRIDGE[0] - ISLAND_EXTENT.maxX

/* --------------------------------------------------------- the lights --- */

/**
 * The four warm floodlights the brief asks for, uplighting the figure.
 *
 * Placed on the soil, on the bare shore margin, at the four quarters of the
 * island so the figure is lit from every side the water is seen from -- the
 * bridge to the east, Tree Side to the south, Party Side to the north, and the
 * open canal to the west. Their `y` is the SOIL under them, from
 * `islandHeightAt`, not the crown and not the water.
 *
 * The lighting module (`Agent 3`) owns their colour, their cone and their
 * intensity. What this file owns is that they stand on the island and not in
 * the canal, which `tests/unit/island.test.ts` checks for each of the four.
 */
export const FLOODLIGHT_SITES: readonly { x: number; y: number; z: number }[] = (() => {
  const out: { x: number; y: number; z: number }[] = []
  for (let q = 0; q < 4; q += 1) {
    // Offset by an eighth of a turn so none of them lands on a bearing the
    // outline is sampled at, which would put a light exactly on a vertex.
    const bearing = (q / 4) * Math.PI * 2 + Math.PI / 8
    // As far out as firm soil goes: the inner edge of the bare shore margin.
    // Further out is wetter and lower; further in and the light is under the
    // figure instead of under-lighting it.
    const radius = islandRadiusAt(bearing) - SHORE_MARGIN
    const x = ISLAND_CENTRE[0] + Math.cos(bearing) * radius
    const z = ISLAND_CENTRE[1] + Math.sin(bearing) * radius
    out.push({ x, y: islandHeightAt(x, z) ?? WATER_Y, z })
  }
  return out
})()

/**
 * Radius of the ring of small lamps round the base of the figure, metres, and
 * how many of them. Inside `ISLAND_BUILD_RADIUS`, so they stand on soil that
 * carries them and clear of the shore the fire is lit from.
 */
export const LAMP_RING = {
  /**
   * 3.60 m: just inside the buildable rim, so the lamps ring whatever footing
   * the figure ends up with and still stand strictly inside every floodlight.
   */
  radius: ISLAND_BUILD_RADIUS - 0.4,
  count: 14,
} as const

/* ---------------------------------------------------------- the boats --- */

/**
 * The canal and the island, as the report the brief asked for: "measure the
 * canal first and report the final size".
 *
 * Every field is derived. Nothing here is a number anybody typed, which is why
 * it can be printed as the answer rather than checked against one.
 */
/**
 * Least water between the island's waterline and any shore -- the bay's bank
 * all the way round, or the Tree Side canal wall -- metres. Measured from every
 * drawn waterline vertex to every shore segment, so it is the real gap and not
 * a bounding-box guess.
 */
export const ISLAND_SHORE_CLEARANCE: number = (() => {
  const shore: (readonly [number, number])[][] = []
  for (let i = 0; i + 1 < ISLAND_BAY.length; i += 1) shore.push([ISLAND_BAY[i], ISLAND_BAY[i + 1]])
  // The two stretches of canal north bank either side of the bay's mouth, and
  // the Tree Side wall opposite.
  const mouthW = ISLAND_BAY[0]
  const mouthE = ISLAND_BAY[ISLAND_BAY.length - 1]
  shore.push([[mouthW[0] - 200, CHANNEL_NORTH_BANK_Z], mouthW])
  shore.push([mouthE, [mouthE[0] + 200, CHANNEL_NORTH_BANK_Z]])
  shore.push([[ISLAND_CENTRE[0] - 200, CHANNEL_SOUTH_BANK_Z], [ISLAND_CENTRE[0] + 200, CHANNEL_SOUTH_BANK_Z]])
  let best = Infinity
  for (const p of ISLAND_OUTLINE) {
    for (const [a, b] of shore) {
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz)))
      best = Math.min(best, Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz)))
    }
  }
  return best
})()

export const ISLAND_REPORT = {
  canalWidth: CHANNEL_WIDTH,
  canalNorthBankZ: CHANNEL_NORTH_BANK_Z,
  canalSouthBankZ: CHANNEL_SOUTH_BANK_Z,
  islandAcross: ISLAND_EXTENT.across,
  islandAlong: ISLAND_EXTENT.along,
  fractionOfCanalWidth: ISLAND_EXTENT.across / CHANNEL_WIDTH,
  /**
   * Water from the waterline to the shore: north to the back of the bay, south
   * across the bay mouth and the canal to the Tree Side wall, and the least
   * gap anywhere round.
   */
  openWaterNorth: ISLAND_EXTENT.minZ - Math.min(...ISLAND_BAY.map((p) => p[1])),
  openWaterSouth: CHANNEL_SOUTH_BANK_Z - ISLAND_EXTENT.maxZ,
  shoreClearance: ISLAND_SHORE_CLEARANCE,
  laneHalfWidth: CHANNEL_LANE_HALF_WIDTH,
  laneClearance: CHANNEL_LANE_CLEARANCE,
  reachAcross: ISLAND_REACH_ACROSS,
  crownY: ISLAND_CROWN_Y,
  waterY: WATER_Y,
  moundRise: MOUND_RISE,
  area: ISLAND_PLAN.area,
  perimeter: ISLAND_PLAN.perimeter,
  buildRadius: ISLAND_BUILD_RADIUS,
} as const
