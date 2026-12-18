/**
 * THE FESTIVAL GROUND — the open maidan east of the great rain tree.
 *
 * This is the ground the children's park used to stand on. The park has moved
 * across the canal to Land 2 (the client's change request: "move the whole park
 * as one unit"), and what was asked for in its place is NOT another built
 * thing:
 *
 *   "Where the park was, make open festival ground: flat grass or packed earth
 *    matching the ground around the tree. Use it as crowd space between the
 *    tree and the walkway, with food and ice-cream stalls along the edge and
 *    clear walking lanes to the walkway. Leave no leftover park pieces, paths
 *    or invisible walls."
 *
 * So this module publishes almost nothing to BUILD and a great deal to LEAVE
 * ALONE. Concretely it owns four things:
 *
 *   MAIDAN             the extent of the freed ground.
 *   MAIDAN_LANES       the trodden lanes from the tree out to the promenade.
 *   maidanStallRuns()  where the food frontage stands along the east edge.
 *   MAIDAN_APRON       the polygon the ground shader wears down to bare earth.
 *
 * There is no geometry here and there is no collider here. The surface is the
 * terrain's own `recreation_ground` fill (which renders as grass and is
 * modulated towards packed earth by `detail/groundField`), and the only solid
 * things on the whole 5 200 m² are the stalls, which the stall kit publishes
 * through `shops/stallLayout` exactly as it does for the bazaar ring. That is
 * deliberate: the one failure this change is most likely to produce is an
 * invisible wall where a park fence used to be, and the cheapest way not to
 * produce one is to own no barriers at all.
 *
 * FRAME: the surveyed Fort Kochi frame, world metres, origin Parade Ground
 * centre, +x east, +z south — the same frame `veli/park/site.ts` is in, and the
 * same frame `shops/stallLayout` puts the Veli bazaar in. `Scene.tsx` carries
 * the whole Veli cluster onto the composed marine site by one offset.
 *
 * WHERE THE EXTENT COMES FROM, which is the one thing here that could rot in
 * silence, and which has already had to be rewritten once.
 *
 * It is NOT `park/site.PARK`. That was the obvious reading of "the space the
 * park freed" and it is now wrong: `PARK` is the park's PLACED footprint and
 * the park is placed on Land 2, so a maidan that read it would have followed
 * the swings across the canal and laid 5 200 m2 of trodden earth on the far
 * bank. Neither is it copied out of the park's old values — this project has
 * been burned by hand-copied constants (a copied bridge deck height walked the
 * player 2.4 m above the handrails for a whole development cycle, and every
 * test passed because every test was derived from the same wrong number).
 *
 * Every bound is instead read from the module that owns the LAND 1 fact behind
 * it: the channel bank from the composition, the west line from the trunk, the
 * east line from the survey, the length from the park. See the block comment on
 * `MAIDAN` for which is which and why each one is still live.
 *
 * `maidanFollowsTheTree()` is the tripwire for the reverse mistake — somebody
 * re-pointing these bounds at a placed park footprint — and
 * `tests/unit/maidan.test.ts` asserts it.
 */

import { PARK_NORTH_LIMIT } from '../../marine/composition'
import {
  EDGE_INSET,
  PARK_LENGTH,
  TREE,
  groundEastEdgeAt,
  worldToPark,
} from '../park/site'

export type Vec2 = readonly [number, number]

/* ------------------------------------------------------------------ *
 * The ground
 * ------------------------------------------------------------------ */

/**
 * The freed ground, as an extent.
 *
 * EXTENT, NOT ENCLOSURE — and here that is not a nicety, it is the whole point
 * of the change. Nothing stands on this line. A person walks onto the festival
 * ground from the tree, from the bazaar, from the promenade or from the
 * bridgehead without meeting anything, which is what "open festival ground"
 * means and what `tests/unit/maidan.test.ts` sweeps the whole footprint to
 * prove.
 *
 * `eastAt` varies with z because Veli Ground's surveyed eastern boundary slides
 * ~15 m eastwards over the length of the ground: see `park/site.groundEastEdgeAt`.
 */
/*
 * FROZEN TO LAND 1, exactly as this file's header said to do if it ever came
 * to it. The park HAS now been rewritten to Land 2 coordinates, so `PARK` no
 * longer describes this ground and reading it would have carried the festival
 * maidan across the water with the swings. These four are the park's own last
 * Land 1 values, each still taken from the primary source the park took it
 * from rather than from the park's (now moved) published box:
 *
 *   west   TREE.x + 23.1 — the trunk, plus the offset the park was drawn at.
 *   north  composition.PARK_NORTH_LIMIT — the channel's south bank plus its
 *          5.2 m berm, converted into this frame. STILL the live number: this
 *          edge is the canal bank, and it must follow the bridge.
 *   south  north + PARK_LENGTH — the strip is as long as the park that left it.
 *   eastAt the surveyed ground boundary less its inset, which is what
 *          `parkEastEdgeAt` was and is a Land 1 datum that never moved.
 */
export const MAIDAN = {
  /** West edge: 23.1 m east of the trunk, under the rim of the crown. */
  west: TREE.x + 23.1,
  /** North edge: the channel bank, derived from `composition.PARK_NORTH_LIMIT`. */
  north: worldToPark(0, PARK_NORTH_LIMIT)[1],
  /** South edge, `PARK_LENGTH` down-frame of it. */
  south: worldToPark(0, PARK_NORTH_LIMIT)[1] + PARK_LENGTH,
  /** East edge at a given z — the surveyed boundary less its inset. */
  eastAt: (z: number) => groundEastEdgeAt(z) - EDGE_INSET,
} as const

/** Is this point on the open festival ground? */
export function isOnMaidan(x: number, z: number, margin = 0): boolean {
  if (z < MAIDAN.north + margin || z > MAIDAN.south - margin) return false
  return x >= MAIDAN.west + margin && x <= MAIDAN.eastAt(z) - margin
}

/**
 * Does the imported extent still describe the ground east of the rain tree?
 *
 * The tripwire described in the file header. The rain tree is the one fixed
 * point of Land 1 — the client listed it first under "do not touch" — so
 * "within 120 m of the trunk, and east of it" is a test the Land 1 strip passes
 * and a park rebuilt across the canal (≈ 60 m up-frame of the channel, which is
 * itself 30 m up-frame of this ground's north edge) cannot.
 */
export function maidanFollowsTheTree(): boolean {
  if (MAIDAN.west <= TREE.x) return false
  const corners: Vec2[] = [
    [MAIDAN.west, MAIDAN.north],
    [MAIDAN.eastAt(MAIDAN.north), MAIDAN.north],
    [MAIDAN.eastAt(MAIDAN.south), MAIDAN.south],
    [MAIDAN.west, MAIDAN.south],
  ]
  return corners.every((c) => Math.hypot(c[0] - TREE.x, c[1] - TREE.z) < 120)
}

/**
 * The footprint as a polygon, for anything that wants an area rather than a
 * pair of bounds — the ground bake, most of all.
 */
export function maidanApron(): Vec2[] {
  return [
    [MAIDAN.west, MAIDAN.north],
    [MAIDAN.eastAt(MAIDAN.north), MAIDAN.north],
    [MAIDAN.eastAt(MAIDAN.south), MAIDAN.south],
    [MAIDAN.west, MAIDAN.south],
  ]
}

/**
 * How bare a crowd standing on dry December grass wears it.
 *
 * Sits BELOW the dance floor (0.92) and the trunk's root plate (0.90) and above
 * the stall ring's queue band (0.72), which is the right order: people stand
 * here all evening but they do not stand here shoulder to shoulder. At this
 * value the ground bake's plantability curve leaves about a third of the grass
 * tufts standing, which is what "dry December grass over packed earth" looks
 * like and is the same recipe the audio layer names for the maidan around the
 * tree.
 */
export const MAIDAN_WEAR = 0.7

/** The apron's wear fades to the surrounding grass over this many metres. */
export const MAIDAN_WEAR_FEATHER = 3.5

/* ------------------------------------------------------------------ *
 * The lanes
 * ------------------------------------------------------------------ */

/**
 * Half the bare core of a walking lane. A 4 m bare strip: two people abreast
 * each way, which is what the crowd lanes at a Kochi ground actually carry.
 */
export const LANE_CORE_HALF = 2.0

/**
 * How far a lane runs PAST the maidan's east edge, to end on the promenade's
 * own paving rather than a stride short of it.
 *
 * 5.5 m clears the clipped hedge the promenade carries down its land side —
 * which is the thing that actually separates this ground from the walkway, and
 * which is 0.9 to 3.3 m outside the maidan's edge depending on z — and still
 * stops short of the walkway's centreline everywhere. Checked, not assumed:
 * `maidan.test.ts` walks every metre of every lane through `canStand` and puts
 * each east end on the drawn ribbon.
 */
export const LANE_OVERRUN = 5.5

/** Clear half width kept either side of a lane where it passes the frontage. */
export const LANE_CLEAR_HALF = 2.6

/**
 * Where the lanes MEET THE PROMENADE, as z in the survey frame.
 *
 * THE WALKWAY IS NOT OPEN ALONG ITS WHOLE LAND SIDE and this cost a rewrite to
 * find out. `marine/walkway/furniture` plants a 1.1 m clipped hedge 4.65 m in
 * from the centreline and breaks it every 24 m, and `festivalSolids` makes
 * those runs solid — so the promenade is reached from this ground through
 * OPENINGS, not across a kerb. Lanes laid on the tree's own latitudes ran two
 * of three straight into the planting, and the sweep caught it.
 *
 * These are three of those openings, MEASURED through the published solids
 * rather than recomputed from the hedge's spacing: walking a 0.25 m lattice
 * east from the maidan's edge at every z and recording where nothing blocks,
 * the gaps between z 1528 and 1660 come out at 1539.4, 1564.3, 1588.3, 1612.1
 * and 1637.1, the first and last of those being the widest at 5.75 m of clear
 * ground against 4.0 m for the others. The three taken here are the widest pair
 * plus the middle one, which spreads them 49 m apart over the 132 m frontage.
 *
 * THEY ARE NOT DERIVED, and that is a deliberate trade rather than an
 * oversight: the hedge's 24 m spacing and its 17.5 m run length are declared in
 * the walkway renderer and copied once already into the solids, and a third
 * copy here would be worse than a measured number with an assertion under it.
 * `maidan.test.ts` fails the moment a lane stops landing in an opening, which
 * is exactly the day somebody changes the hedge.
 */
export const LANE_PROMENADE_Z: readonly number[] = [1539.4, 1588.3, 1637.1]

/**
 * The three lanes from the bazaar out to the promenade.
 *
 * The WEST end of each sits in the bazaar ring's east aisle — the ring
 * deliberately leaves ±38° about due east open — so a person under the tree
 * steps straight into a lane without threading the market. Those ends are
 * anchored on the TRUNK, which is the thing the crowd is walking away from and
 * the one point the client listed under "do not touch". The EAST end is the
 * promenade opening it is aimed at.
 *
 * The lanes therefore run slightly askew, which is right: they are desire lines
 * between two fixed things, not an avenue. The intermediate points carry the
 * bow smoothly so the wear does not kink.
 */
export function maidanLanes(): Vec2[][] {
  const starts = [TREE.z - 28, TREE.z, TREE.z + 31]
  return starts.map((startZ, i) => {
    const endZ = LANE_PROMENADE_Z[i]
    const at = (t: number) => startZ + (endZ - startZ) * t * t * (3 - 2 * t)
    return [
      // In the bazaar's east aisle, 6 m short of the maidan's west edge.
      [MAIDAN.west - 6, startZ],
      [MAIDAN.west + 8, at(0.2)],
      [(MAIDAN.west + MAIDAN.eastAt(at(0.55))) / 2, at(0.55)],
      [MAIDAN.eastAt(endZ) - 4, endZ],
      // Through the opening in the promenade's hedge, onto its paving.
      [MAIDAN.eastAt(endZ) + LANE_OVERRUN, endZ],
    ]
  })
}

/** Lanes are bare earth, not grass: a lane you cannot see is not a lane. */
export const LANE_WEAR = 0.93

/* ------------------------------------------------------------------ *
 * The food frontage
 * ------------------------------------------------------------------ */

/**
 * A trade the festival ground's frontage sells.
 *
 * FOOD AND ICE CREAM ONLY, which is what was asked for. Balloons, light toys
 * and Santa caps stay in the bazaar ring under the tree where they already are
 * — a frontage that sold everything would simply be a second bazaar, and the
 * ground between the tree and the walkway is meant to stay open.
 *
 * Declared as a literal union rather than imported from `shops/stallLayout` so
 * that nothing in the stall kit's module graph has to come back through here.
 * It is a subset of `StallKind`, which the stall kit checks structurally.
 */
export type MaidanTrade = 'tea' | 'snacks' | 'corn' | 'icecream' | 'cottoncandy'

/** Cycled, never sampled: a random pick clumps two chaya stalls side by side. */
const FRONTAGE_TRADES: readonly MaidanTrade[] = [
  'snacks',
  'icecream',
  'corn',
  'tea',
  'cottoncandy',
]

/**
 * How far inside the east edge a pitch stands, to its centre.
 *
 * A stall frame is 1.8 m deep, so at 2.6 m its back face is 1.7 m inside the
 * maidan's edge and its counter 3.5 m inside — the whole pitch, and the queue
 * in front of it, stands on the festival ground rather than on the promenade.
 * Measured against what is already there, which matters because the client
 * asked for the palm walkway not to be touched: the nearest walkway palm or
 * railing to any pitch on this line is 8.1 m away, and the promenade's own
 * clipped hedge — the closest thing of all, 0.9 m outside the maidan's edge at
 * the south end — is still 2.3 m clear of the nearest stall's back face.
 * `maidan.test.ts` asserts all three.
 */
export const FRONTAGE_SETBACK = 2.6

/** Centre-to-centre along a run. Must match the stall kit's `RUN_PITCH`. */
const FRONTAGE_PITCH = 3.2

/** Pitches in one run. Short runs on purpose — see `maidanStallRuns`. */
const FRONTAGE_RUN_LENGTH = 4

/** Margin kept off the maidan's own north and south edges. */
const FRONTAGE_END_MARGIN = 3.5

export type MaidanStallRun = {
  /** Pitch centres, Veli frame, north to south. */
  pitches: readonly { x: number; z: number; kind: MaidanTrade }[]
  /** An ice-cream van parked broadside at the end of this run. */
  van: { x: number; z: number } | null
}

/**
 * The food frontage along the maidan's east edge, in runs with the lanes
 * between them.
 *
 * WHY RUNS AND NOT A CONTINUOUS ROW. A 132 m unbroken row of stalls between the
 * festival ground and the promenade is a wall with stalls painted on it: it
 * would turn "clear walking lanes to the walkway" into three doorways. Instead
 * the lanes come first and the frontage fills what is left between them, so the
 * gaps in the row ARE the lanes and are 5.2 m of clear ground wide at the
 * frontage line.
 *
 * WHY ONLY FOUR PITCHES A RUN, AND ONE VAN. Twelve stalls and a van is half the
 * bazaar's twenty-six and reads as a food frontage. Filling the spans would
 * have fitted thirty-odd, doubled the market's triangles (measured: 635
 * triangles a pitch) and walled off the open ground this change exists to
 * create. The spans between the lanes are 43 m, 43 m and 17 m, so three runs
 * fit and the frontage is spread over the whole 132 m with long open stretches
 * between — which is what a ground looks like the night before it fills.
 *
 * Derived from `MAIDAN` and `maidanLanes()`, so the frontage follows the ground
 * and the lanes rather than drifting off them. The gaps are the lanes.
 */
export function maidanStallRuns(): MaidanStallRun[] {
  const lanes = maidanLanes()
  // Where each lane crosses the frontage line, which is what the gaps are for.
  const laneZ = lanes
    .map((lane) => lane[lane.length - 1][1])
    .sort((a, b) => a - b)

  // The frontage line split into the spans between the lanes.
  const edges = [MAIDAN.north + FRONTAGE_END_MARGIN]
  for (const z of laneZ) {
    edges.push(z - LANE_CLEAR_HALF)
    edges.push(z + LANE_CLEAR_HALF)
  }
  edges.push(MAIDAN.south - FRONTAGE_END_MARGIN)

  const runs: MaidanStallRun[] = []
  let trade = 0
  for (let s = 0; s + 1 < edges.length; s += 2) {
    const from = edges[s]
    const to = edges[s + 1]
    const span = to - from
    const needed = (FRONTAGE_RUN_LENGTH - 1) * FRONTAGE_PITCH
    if (span < needed) continue
    const start = from + (span - needed) / 2
    const pitches: { x: number; z: number; kind: MaidanTrade }[] = []
    for (let i = 0; i < FRONTAGE_RUN_LENGTH; i += 1) {
      const z = start + i * FRONTAGE_PITCH
      pitches.push({
        x: MAIDAN.eastAt(z) - FRONTAGE_SETBACK,
        z,
        // Stride 2 against 5 trades: coprime, so the cycle visits every trade
        // and no two neighbours share one.
        kind: FRONTAGE_TRADES[trade % FRONTAGE_TRADES.length],
      })
      trade += 2
    }
    // One van, in the first span with room for 4.6 m of vehicle clear of a lane.
    // A van a run is three vans on 132 m of frontage, which is a depot.
    const vanZ = start + needed + 7.4
    const van =
      runs.every((r) => r.van === null) && vanZ + 2.4 < to
        ? { x: MAIDAN.eastAt(vanZ) - FRONTAGE_SETBACK - 0.6, z: vanZ }
        : null
    runs.push({ pitches, van })
  }
  return runs
}

/**
 * Which way a frontage counter faces: WEST, into the festival ground.
 *
 * The stall kit's yaw convention is `forward = (sin yaw, cos yaw)`, so due west
 * is `atan2(-1, 0)`. Written as the atan2 rather than as `-Math.PI / 2` so it
 * is obvious which convention it belongs to.
 */
export const FRONTAGE_YAW = Math.atan2(-1, 0)
