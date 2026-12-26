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
 * THE PARK HAS SINCE COME BACK, into a CORNER of this ground, and that is the
 * change this file last carried. Not the rectangle it left: an L along the
 * canal bank and down the palm-walkway edge, drawn by `park/outline`, 1 722 m2
 * of the 4 820 this ground had. Everything above still stands for the 3 098 m2
 * that remain — the brief was for the ground the park freed, and most of it is
 * still freed — but three things had to move with the boundary, and they are
 * the reason to read this file rather than skim it:
 *
 *   the EXTENT      `isOnMaidan` is the rectangle LESS the park, so no reader
 *                   can mistake the park's lawn for open ground.
 *   the FRONTAGE    the food stalls stood on the walkway edge, which is now the
 *                   middle of the park's arm. They stand on the park's INNER
 *                   edge, counters still facing west into the open ground and
 *                   the tree.
 *   the LANES       all three aimed at promenade openings the park's arm now
 *                   stands in front of. They run down the open side of the
 *                   frontage and out through `FAR_LANE`, the clear lane across
 *                   the far end of the arm.
 *
 * So this module publishes almost nothing to BUILD and a great deal to LEAVE
 * ALONE. Concretely it owns five things:
 *
 *   MAIDAN             the extent of the freed ground, less the park.
 *   FAR_LANE           the clear lane between the walkway and the open ground
 *                      at the far end of the park's walkway arm.
 *   maidanLanes()      the trodden lanes from the tree out to the promenade.
 *   maidanStallRuns()  where the food frontage stands on the park's inner edge.
 *   maidanApron()      the polygon the ground shader wears down to bare earth.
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
 * park freed" and it is now wrong twice over: `PARK` is the park's own
 * BOUNDING BOX, and the park is an L, so most of that box is not park. The
 * EXTENT below is this ground's; the park is subtracted from it as a shape,
 * through `isInsideOutline`, never as a box. Neither is it copied out of the park's old values — this project has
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
  HEDGE,
  PARK_LENGTH,
  TREE,
  groundEastEdgeAt,
  worldToPark,
} from '../park/site'
/*
 * THE OUTLINE, IMPORTED FROM THE MODULE THAT OWNS IT.
 *
 * The park has come BACK onto this ground — not as the rectangle it left, but
 * as an L in the corner where the Pappanji canal meets the palm walkway. So
 * this module can no longer treat its rectangle as open ground: the L is a
 * HOLE in it, and every number about that hole is read from `park/outline`,
 * which is the one file allowed to say where the park's edge is.
 *
 * Imported from `../park/outline` and not from `../park/site`: `site.ts`
 * re-exports most of the outline but not `ARM_DEPTH`'s companions, and a second
 * copy of an arm bound here is precisely the hand-copied constant this project
 * has been bitten by three times. One import, from the source.
 */
import {
  ARM_DEPTH,
  ARM_LANE,
  CANAL_EDGE_Z,
  PARK_OUTLINE,
  WALKWAY_ARM_SOUTH,
  isInsideOutline,
} from '../park/outline'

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

/* ------------------------------------------------------------------ *
 * The park, which is a HOLE in this ground
 * ------------------------------------------------------------------ */

/**
 * How far off the park's hedge the open ground starts, metres.
 *
 * The hedge is planted ON the outline and `festivalSolids` grows it to
 * `HEDGE.thickness / 2` either side, so the first half-thickness of "outside
 * the park" is the hedge itself. 0.6 m on top of that is a body's shoulder: it
 * is the margin that makes "on the open ground" mean "standable", which is what
 * every caller actually asks.
 *
 * DERIVED FROM THE HEDGE, not typed: the day the boundary is replaced by a wall
 * of another thickness, this follows it.
 */
export const PARK_CLEARANCE = HEDGE.thickness / 2 + 0.6

/**
 * The park's WEST-most boundary at a survey z, or `null` where the park does
 * not reach that latitude at all: where the open ground ends and the park
 * begins.
 *
 * Read off `PARK_OUTLINE` by horizontal crossings rather than off the arm
 * bounds, because the drawn outline carries bends and a rounded inside corner
 * that the arm bounds do not — and it is the DRAWN edge the hedge is planted
 * on, so it is the drawn edge the open ground has to stop at.
 */
export function parkWestEdgeAt(z: number): number | null {
  let west: number | null = null
  const n = PARK_OUTLINE.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = PARK_OUTLINE[j]
    const b = PARK_OUTLINE[i]
    if (a[1] > z === b[1] > z) continue
    const x = a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1])
    if (west === null || x < west) west = x
  }
  return west
}

/**
 * Is this point on the open festival ground?
 *
 * TWO TESTS NOW, and the second one is the whole of this cycle's change: the
 * rectangle, LESS the park. `isInsideOutline` with a negative margin answers
 * "inside the park, or within `PARK_CLEARANCE` of it", so the ground stops at
 * the outside face of the hedge rather than at the planting line.
 *
 * It is still an EXTENT test and still owns no barrier: the park's hedge is
 * solid because `park/site.hedgeRuns()` says so and `festivalSolids` reads it,
 * and nothing here adds a second one.
 */
export function isOnMaidan(x: number, z: number, margin = 0): boolean {
  if (z < MAIDAN.north + margin || z > MAIDAN.south - margin) return false
  if (x < MAIDAN.west + margin || x > MAIDAN.eastAt(z) - margin) return false
  return !isInsideOutline(x, z, -(PARK_CLEARANCE + margin))
}

/* ---- the clear lane across the far end of the walkway arm --------- */

/**
 * THE CLEAR WALKING LANE AT THE FAR END OF THE WALKWAY ARM — the user's own
 * requirement, and the only way between this ground and the palm walkway now
 * that the park's arm fills the whole east edge between the canal and here.
 *
 * It is the strip between the arm's south edge and this ground's own south
 * edge. Its width is `ARM_LANE`, which `park/outline` publishes and derives its
 * arm's far edge FROM — so the lane cannot be squeezed by the park without the
 * park's own outline changing, and the two can never disagree about how wide
 * it is.
 */
export const FAR_LANE = {
  /** Up-frame edge: the park's far hedge, plus its clearance. */
  north: WALKWAY_ARM_SOUTH + PARK_CLEARANCE,
  /** Down-frame edge: the festival ground's own south boundary. */
  south: MAIDAN.south,
  /**
   * The lane the outline RESERVES, before the hedge is planted in it. The clear
   * width below is this less `PARK_CLEARANCE`; publishing both is what makes it
   * impossible to quote the reserved figure as if a body could use all of it.
   */
  reserved: ARM_LANE,
  /** Clear width between them, metres. */
  get width() {
    return this.south - this.north
  },
} as const

/**
 * Where the lane meets the promenade, survey z.
 *
 * MEASURED, like `LANE_PROMENADE_Z` below and for the same reason: the walkway
 * carries a clipped hedge broken every 24 m and the openings are declared in
 * the walkway renderer, not here. Walking a 0.25 m lattice east through the
 * published solids, the openings north of the park's far corner come out at
 * 1612.1 and 1637.1 and the next one at 1661.1 — which is the one this lane
 * uses, 1.1 m past this ground's south edge and 13.2 m clear of the park's far
 * hedge. `maidan.test.ts` walks the lane through `canStand` and fails the day
 * the hedge moves.
 */
export const FAR_LANE_PROMENADE_Z = 1661.1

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
/** Sampling step down the park's inner edge, metres. See `maidanApron`. */
const APRON_STEP = 4

export function maidanApron(): Vec2[] {
  const pts: Vec2[] = [[MAIDAN.west, MAIDAN.north]]
  /*
   * Down the park's inner edge, which is this ground's new east boundary for
   * the whole length of the walkway arm. Sampled at `APRON_STEP` rather than
   * cornered, because the drawn outline bends: a four-corner apron here would
   * either bleed over the hedge or leave a wedge of park-side ground unworn,
   * and both read as a boundary that nothing stands on.
   *
   * The step is a cost decision and is stated as one. `detail/groundField`
   * tests this ring per texel with an AABB reject; at 4 m the arm contributes
   * 31 edges rather than the 480 a 0.25 m walk would, and the shape it misses
   * is under 0.1 m of bend between samples — a tenth of the 3.5 m feather.
   */
  for (let z = MAIDAN.north; z <= WALKWAY_ARM_SOUTH; z += APRON_STEP) {
    const west = parkWestEdgeAt(z)
    if (west !== null) pts.push([west - PARK_CLEARANCE, z])
  }
  // Round the arm's far end, through the clear lane, out to the east edge.
  pts.push([MAIDAN.eastAt(FAR_LANE.north), FAR_LANE.north])
  pts.push([MAIDAN.eastAt(MAIDAN.south), MAIDAN.south])
  pts.push([MAIDAN.west, MAIDAN.south])
  return pts
}


/**
 * How bare a crowd standing on dry December grass wears it.
 *
 * Lightly worn: dry grass with patches of earth showing through. It must stay
 * well below the walking lanes (`LANE_WEAR`). The ground shader boosts wear by
 * 1.15, adds noise and draws 0.74 up as fully bare, so at the old 0.7 the whole
 * field was bare earth and the lanes across it could not be seen; 0.5 still
 * came out about 70% bare.
 */
export const MAIDAN_WEAR = 0.35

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
 * The WEST end of each still sits in the bazaar ring's east aisle — the ring
 * deliberately leaves +-38 degrees about due east open — so a person under the
 * tree steps straight into a lane without threading the market. Those ends are
 * anchored on the TRUNK, which is the thing the crowd is walking away from and
 * the one point the client listed under "do not touch".
 *
 * THE EAST ENDS HAVE ALL MOVED TO ONE OPENING, and that is geometry rather than
 * a preference. The park's walkway arm now fills this ground's whole east edge
 * from the canal bank at z 1528 to its far corner at `WALKWAY_ARM_SOUTH`, and
 * the arm is hedged: `LANE_PROMENADE_Z`'s three openings at 1539.4, 1588.3 and
 * 1637.1 are all BEHIND it now. Three lanes that still aimed at them would end
 * against a hedge, which is the exact failure the block comment above records
 * from the last time this was laid out — so they are re-aimed at the one
 * opening the park does not stand in front of, through `FAR_LANE`.
 *
 * So each lane is now three legs: east across the open ground, south down the
 * open side of the food frontage, and out through the clear lane at the arm's
 * far end. They CONVERGE, which is what desire lines do at a gate, and the
 * ground bake takes the maximum wear rather than summing it, so the shared leg
 * is one worn track and not three.
 *
 * `lane[2]` is deliberately still the mid-point of the EAST-WEST leg. The
 * ground bake's own test reads it as "mid-lane, where nothing else reaches" and
 * samples 7 m down-frame of it expecting plain apron; put the turn west of that
 * point and the sample lands on the lane's own southbound leg instead.
 */
export function maidanLanes(): Vec2[][] {
  const starts = [TREE.z - 28, TREE.z, TREE.z + 31]
  /*
   * Where the southbound leg runs: on the OPEN side of the food frontage, far
   * enough west that a queue standing at a counter is not standing in the lane.
   *
   * CLAMPED TO THE FRONTAGE BAND. `frontageLineAt` falls back to the maidan's
   * own east edge where the park does not reach — which is exactly the far
   * lane — so an unclamped walk would swing 17 m east as it crossed
   * `WALKWAY_ARM_SOUTH` and cut the corner of the park's far hedge. It did, and
   * the sweep caught it two points from the end of the lane.
   */
  const walkX = (z: number) =>
    frontageLineAt(Math.min(Math.max(z, FRONTAGE_FROM), FRONTAGE_TO)) -
    LANE_CORE_HALF -
    LANE_CLEAR_HALF
  /*
   * THE FRONTAGE BENDS and a straight leg between two points on the walk does
   * not, so the northern lane's chord cut in to 1.54 m from a stall's keep-out,
   * inside the lane's own 2 m of bare earth. One bend per leg, where the chord
   * strays furthest, puts it back on the walk. The stalls do not move.
   */
  const bend = (a: Vec2, b: Vec2): Vec2[] => {
    let worst = 0.5
    let point: Vec2[] = []
    for (let i = 1; i < 40; i += 1) {
      const z = a[1] + ((b[1] - a[1]) * i) / 40
      const over = a[0] + ((b[0] - a[0]) * i) / 40 - walkX(z)
      if (over > worst) {
        worst = over
        point = [[walkX(z), z]]
      }
    }
    return point
  }
  return starts.map((startZ) => {
    const at = (t: number) => startZ + (FAR_LANE.north - startZ) * t * t * (3 - 2 * t)
    const midZ = at(0.4)
    const turnZ = at(0.7)
    // Mid-lane, out on the open ground, still running east.
    const mid: Vec2 = [(MAIDAN.west + 8 + walkX(midZ) * 2) / 3, midZ]
    // Onto the walk down the open side of the frontage...
    const turn: Vec2 = [walkX(turnZ), turnZ]
    // ...and down it, into the clear lane across the arm's far end.
    const foot: Vec2 = [walkX(FRONTAGE_TO), FAR_LANE.north + 1.5]
    return [
      // In the bazaar's east aisle, 6 m short of the maidan's west edge.
      [MAIDAN.west - 6, startZ],
      [MAIDAN.west + 8, at(0.12)],
      mid,
      ...bend(mid, turn),
      turn,
      ...bend(turn, foot),
      foot,
      // East along the lane, past the park's far hedge corner.
      [MAIDAN.eastAt(MAIDAN.south) - 4, MAIDAN.south - 1],
      // Through the opening in the promenade's hedge, onto its paving.
      [
        MAIDAN.eastAt(FAR_LANE_PROMENADE_Z) + LANE_OVERRUN,
        FAR_LANE_PROMENADE_Z,
      ],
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
export type MaidanTrade = 'tea' | 'snacks' | 'corn' | 'icecream' | 'cottoncandy' | 'kulfi'

/** Cycled, never sampled: a random pick clumps two chaya stalls side by side. */
const FRONTAGE_TRADES: readonly MaidanTrade[] = [
  'snacks',
  'icecream',
  'corn',
  // Was chai; kulfi and falooda now (the owner wants mostly ice cream). Chai
  // is still poured under the tree and in the lane.
  'kulfi',
  'cottoncandy',
]

/**
 * How far WEST OF THE PARK'S INNER EDGE a pitch stands, to its centre.
 *
 * THE FRONTAGE HAS MOVED OFF THE WALKWAY EDGE, which is this cycle's change and
 * the user's own words for it: "move the stalls that now stand along the
 * walkway edge to the inner edge of the park, facing the tree and the open
 * ground". They had to move — the park's walkway arm now stands exactly where
 * they stood, and eleven of the thirteen pitches were inside its hedge.
 *
 * 3.4 m, and every centimetre of it is paying for something measured. A stall
 * frame is 1.8 m deep, so its back face stands 2.5 m clear of the drawn
 * boundary and 2.1 m clear of the planted hedge's outer face; its keep-out
 * circle, which is what the crowd raster and the collider both use, has a
 * radius of 1.58 m and so clears the hedge's own capsule by 1.4 m. At the old
 * 2.6 m that clearance came out at 0.6 m and the pitches brushed the planting.
 * `maidan.test.ts` measures the nearest hedge, palm and railing to any pitch
 * through the published solids and asserts all three.
 */
export const FRONTAGE_SETBACK = 3.4

/**
 * The frontage line at a survey z: where a counter stands.
 *
 * Derived from the park's drawn inner edge, so the row follows the arm's bends
 * instead of cutting across them — which is the difference between a frontage
 * that faces the open ground and one that pinches shut against the hedge
 * halfway along.
 */
export function frontageLineAt(z: number): number {
  const west = parkWestEdgeAt(z)
  if (west === null) return MAIDAN.eastAt(z) - FRONTAGE_SETBACK
  return west - FRONTAGE_SETBACK
}

/** Centre-to-centre along a run. Must match the stall kit's `RUN_PITCH`. */
const FRONTAGE_PITCH = 3.2

/** Pitches in one run. Short runs on purpose — see `maidanStallRuns`. */
const FRONTAGE_RUN_LENGTH = 4

/** Runs along the band, spread evenly down it. */
const FRONTAGE_RUNS = 3

/** Margin kept off the maidan's own north and south edges. */
const FRONTAGE_END_MARGIN = 3.5

export type MaidanStallRun = {
  /** Pitch centres, Veli frame, north to south. */
  pitches: readonly { x: number; z: number; kind: MaidanTrade }[]
  /** An ice-cream van parked broadside at the end of this run. */
  van: { x: number; z: number } | null
}

/**
 * Where the frontage band begins and ends, survey z.
 *
 * NORTH: south of the canal arm. The park's two arms overlap in the corner, and
 * north of `CANAL_EDGE_Z + ARM_DEPTH` the park's west-most edge is the canal
 * arm's, 25 m further west — a pitch set back from THAT would stand in the
 * middle of the open ground facing nothing. South of it the walkway arm's inner
 * edge is the only edge, which is the edge the frontage belongs on.
 *
 * SOUTH: short of the arm's far corner, so the clear lane across `FAR_LANE`
 * stays clear. This is the user's "keep a clear walking lane between the
 * walkway and the open ground at the far end of the walkway arm" as it bears on
 * the stalls: not one pitch stands in it.
 */
const FRONTAGE_FROM = CANAL_EDGE_Z + ARM_DEPTH + FRONTAGE_END_MARGIN
const FRONTAGE_TO = WALKWAY_ARM_SOUTH - FRONTAGE_END_MARGIN

/**
 * The food frontage along the park's inner edge, in runs with open ground
 * between them.
 *
 * WHY RUNS AND NOT A CONTINUOUS ROW — unchanged, and the reason has got
 * stronger. A 97 m unbroken row of stalls between the festival ground and the
 * park is a wall with stalls painted on it: it would turn the park's whole
 * inner boundary into three doorways and nobody on the open ground could reach
 * the hedge, never mind a gap in it. Three runs of four leave 22.7 m of open
 * ground between them, so the inner edge is approachable along two thirds of
 * its length.
 *
 * WHY FOUR PITCHES A RUN, AND ONE VAN. Twelve stalls and a van is half the
 * bazaar's twenty-six and reads as a food frontage. Filling the band would have
 * fitted thirty, doubled the market's triangles (measured: 635 triangles a
 * pitch) and walled off the open ground this change exists to keep.
 *
 * WHERE THE LANES ARE NOW. They no longer pass THROUGH this row — the park
 * stands behind it, so there is nothing on its far side to walk to, and the
 * three lanes run down the open side of it instead and out through `FAR_LANE`.
 * `maidanLanes` keeps `LANE_CORE_HALF + LANE_CLEAR_HALF` between its southbound
 * leg and this line, so a queue at a counter is not standing in a lane.
 *
 * Derived from `MAIDAN`, `FAR_LANE` and the park's drawn inner edge, so the
 * frontage follows the ground and the park rather than drifting off either.
 */
export function maidanStallRuns(): MaidanStallRun[] {
  const needed = (FRONTAGE_RUN_LENGTH - 1) * FRONTAGE_PITCH
  const span = (FRONTAGE_TO - FRONTAGE_FROM) / FRONTAGE_RUNS

  const runs: MaidanStallRun[] = []
  let trade = 0
  for (let r = 0; r < FRONTAGE_RUNS; r += 1) {
    const from = FRONTAGE_FROM + r * span
    const start = from + (span - needed) / 2
    const pitches: { x: number; z: number; kind: MaidanTrade }[] = []
    for (let i = 0; i < FRONTAGE_RUN_LENGTH; i += 1) {
      const z = start + i * FRONTAGE_PITCH
      pitches.push({
        x: frontageLineAt(z),
        z,
        // Stride 2 against 5 trades: coprime, so the cycle visits every trade
        // and no two neighbours share one.
        kind: FRONTAGE_TRADES[trade % FRONTAGE_TRADES.length],
      })
      trade += 2
    }
    // One van, at the end of the first run with 4.6 m of vehicle still clear of
    // the next run. A van a run is three vans on 97 m of frontage, which is a
    // depot. Parked 0.6 m further out, because it is 2.2 m deep and not 1.8.
    const vanZ = start + needed + 7.4
    const van =
      runs.every((run) => run.van === null) && vanZ + 2.4 < from + span
        ? { x: frontageLineAt(vanZ) - 0.6, z: vanZ }
        : null
    runs.push({ pitches, van })
  }
  return runs
}

/**
 * Which way a frontage counter faces: WEST, into the festival ground — which
 * is also, now the row stands on the park's inner edge, straight at the rain
 * tree. The user asked for both in one phrase ("facing the tree and the open
 * ground") and on this line they are the same direction: the trunk is 50 m due
 * west of the middle of the frontage, with nothing but open ground between.
 *
 * UNCHANGED BY THE MOVE, and that is worth saying: the row turned through no
 * angle at all. On the old walkway-edge line the counters faced west with their
 * backs to the promenade; on the inner edge they face west with their backs to
 * the park. The stalls swapped which side their backs are to, and the crowd
 * they serve is standing in the same place it was.
 *
 * The stall kit's yaw convention is `forward = (sin yaw, cos yaw)`, so due west
 * is `atan2(-1, 0)`. Written as the atan2 rather than as `-Math.PI / 2` so it
 * is obvious which convention it belongs to.
 */
export const FRONTAGE_YAW = Math.atan2(-1, 0)
