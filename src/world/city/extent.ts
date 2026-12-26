/**
 * HOW MUCH LAND THERE IS, and where it stops.
 *
 * The client asked for the empty ground to go: "Remove the large empty land
 * behind the tree on Tree Side, and the unused empty land on Party Side. Keep
 * only the used area ... plus about a 20-30 m margin of ground round them. End
 * the land with a natural edge ... No sharp square cut-off, no visible void."
 *
 * This module answers that in ONE place, and it answers it by DERIVATION. The
 * only honest way to bound "the used area" in a world that four other agents
 * are reshaping at the same time is to read the footprint each of them
 * publishes and take the union. Measuring the site today and writing the four
 * numbers down produces a boundary that is correct for an hour and then
 * silently cuts off whatever moved -- and it is the SILENT part that matters.
 * This tree has already paid for that mistake three times: a hand-copied bridge
 * deck height walked the player 2.4 m above the handrails for a whole
 * development cycle with every test green (every assertion derived from the
 * same wrong number); a market LOD compared Veli survey metres against world
 * metres and drew no vendors at all; and `navigation/festivalSolids.ts` carried
 * a hand-copied `LAND_RADIUS = 230` that went stale and let the player walk out
 * over open sea. `city/radius.ts` exists because of that last one. This file is
 * the same lesson applied one level up: not "the radius in one place" but "the
 * EXTENT derived from the things it has to contain".
 *
 * So: add a structure to the world, publish its footprint, and the land grows
 * to hold it. Move a structure and the land follows. Nothing here is measured
 * off a screenshot.
 *
 * ---------------------------------------------------------------------------
 * WHAT IS KEPT
 *
 * `KEPT_SITES` below is the list, one entry per thing the client named: tree,
 * park, stalls, walkway, bridge, Pappanji, DJ stage, jetty, and the open
 * festival maidan the park left behind. Each is a box in WORLD metres read from
 * the module that owns it.
 *
 * THE CANAL IS NOT IN THE LIST, and that is deliberate rather than an
 * oversight. `composition.CHANNEL` runs from `CANAL_WEST_END` to x = 210 and
 * `OPEN_WATER` out to x = 560: they are WATER, drawn as holes cut in the land
 * and clipped to whatever land exists, so a union that included them would
 * demand a kilometre of ground to hold a thing that is not ground. The canal
 * runs from the land's east edge to a walled basin just past the Thoppumpady
 * Bridge, and `tests/unit/landExtent.test.ts` asserts that it is water all
 * that way so a boat can pass under the Rainbow Bridge.
 *
 * THE PARADE GROUND IS NOT IN THE LIST EITHER. `stage/audienceZones.ts`
 * publishes `PARADE_GROUND_OUTLINE`, `STAGE_POSITION` and `PAPPANJI_POSITION`,
 * and they look exactly like the footprints this module wants. They are real
 * survey facts in the OLD Fort Kochi frame, 1.67 km from the composed site, and
 * `stage/site.ts` was written specifically to move the stage and the effigy off
 * them and onto the ground people stand on. Reading `audienceZones` here would
 * have put the edge of the world 1.7 km out and deleted the entire change.
 * `stage/site.ts` is the live publisher; `audienceZones` is the survey it came
 * from.
 *
 * ---------------------------------------------------------------------------
 * THE EDGE
 *
 * Three nested shapes, and the relationship between them is the whole contract:
 *
 *   KEPT_AREA   the union of the footprints. Not land on its own.
 *   LAND_CORE   KEPT_AREA grown by `LAND_MARGIN`. A rectangle, and GUARANTEED
 *               to be land -- `onLand` answers true for any point inside it
 *               without touching the polygon, which is what keeps the test
 *               cheap enough for 880 crowd agents a frame.
 *   LAND_EDGE   the shoreline itself: `LAND_CORE` grown by `SHORE_BAND`, its
 *               corners filleted and its straight runs wandering back in by up
 *               to `SHORE_WANDER`. Never crosses into `LAND_CORE`.
 *
 * so the ground past the last built thing is between `LAND_MARGIN +
 * SHORE_BAND - SHORE_WANDER` and `LAND_MARGIN + SHORE_BAND` metres wide --
 * 22 m to 34 m, which is the 20-30 m that was asked for, uneven, which is what
 * makes it read as a coast instead of a plot boundary.
 *
 * WHY THE CORNERS ARE FILLETED AND NOT CHAMFERED. A chamfer and the inward
 * wander compete for the same band, and the arithmetic that keeps the chamfer
 * outside `LAND_CORE` is tight enough to go wrong when somebody retunes one of
 * them. A fillet of radius r on the outer rectangle comes in by r(1 - 1/sqrt2)
 * = 0.293 r at its deepest, so at r = 40 the arc is 11.7 m inside the outer
 * corner against a band 18 m wide and there is no interaction to get wrong:
 * the wander tapers to zero across the arc and the invariant holds by
 * construction, not by inequality. The unit test still samples the whole
 * `LAND_CORE` perimeter against the polygon rather than trusting this
 * paragraph.
 *
 * WHY IT IS NOT A SQUARE ABOUT THE TREE ANY MORE, which is the one structural
 * change here. The terrain used to fill `composition.TREE +/- CITY_RADIUS`. The
 * tree is NOT in the middle of the festival -- it is 91 m up-frame of the
 * origin with the bridge 67 m further up and the promenade running 153 m down
 * -- so a square centred on it cannot be tightened: pulling the radius in to
 * trim the empty ground behind the tree cuts the south end of the walkway off
 * first. Measured on the site as it stands, the smallest tree-centred square
 * that still holds every kept site plus this margin has a radius of 194 m,
 * which is BIGGER than the 170 m it has today. The land has to have its own
 * centre, and this module is where it gets one.
 *
 * ---------------------------------------------------------------------------
 * FRAME: world metres, +x east, +z south, y = 0 at ground -- the frame
 * `Scene.tsx` renders in. Veli-frame footprints are carried over by
 * `veli/frame.ts`, which is the same two-fact offset the scene mounts them with.
 *
 * No React, no three.js, no clock: this file runs in bare Node and every claim
 * in this header is checked in `tests/unit/landExtent.test.ts`.
 */

import { createRng } from '../layout'
import {
  APPROACH_LENGTH,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SPAN,
  deckLength,
} from '../marine/bridge/bridgeGeometry'
import { BRIDGE, CANAL_FILL, CHANNEL, JETTY, OPEN_WATER, RAIN_TREE, TREE, WALKWAY } from '../marine/composition'
import { ISLAND_EXTENT } from '../marine/island/islandSite'
import { JETTY_ZONES, fromJettyFrame } from '../marine/jetty/jettySite'
import { LIGHTHOUSE_PLOT, LIGHTHOUSE_PLOT_BOUNDS } from '../lighthouse/plot'
import { GIANT_WHEEL_PLOT, GIANT_WHEEL_PLOT_BOUNDS } from '../giantwheel/plot'
import { COLUMBUS_PLOT, COLUMBUS_PLOT_BOUNDS } from '../columbus/plot'
import { WALKWAY_WIDTH } from '../marine/walkway/paving'
import { stallSites } from '../shops/stallLayout'
import { PAPPANJI_KEEP_OUT_RADIUS, STAGE_DEPTH, STAGE_WIDTH } from '../stage/audienceZones'
import { CLUB_SITES, PAPPANJI_SITE, STAGE_SITE } from '../stage/site'
import {
  BARRIER_LINE,
  DANCE_ZONE_POLYGON,
  RIG_FOOTPRINT,
  SPEAKER_STACKS,
} from '../veli/dj/danceZone'
import { veliToWorld } from '../veli/frame'
import { MAIDAN } from '../veli/maidan/site'
import { PARK_CORNERS, TREE as PARK_TREE } from '../veli/park/site'

export type Vec2 = readonly [number, number]

/** An axis-aligned box in world metres. */
export type Bounds = {
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
}

/** One thing the client asked to keep, and the ground it stands on. */
export type KeptSite = {
  /** The client's own word for it, so a failing assertion names the thing. */
  readonly id: string
  /** Its footprint in world metres. */
  readonly bounds: Bounds
}

/* ------------------------------------------------------------- helpers --- */

function boxOf(points: readonly Vec2[]): Bounds {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const [x, z] of points) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  return { minX, maxX, minZ, maxZ }
}

function grow(box: Bounds, by: number): Bounds {
  return {
    minX: box.minX - by,
    maxX: box.maxX + by,
    minZ: box.minZ - by,
    maxZ: box.maxZ + by,
  }
}

function union(boxes: readonly Bounds[]): Bounds {
  return {
    minX: Math.min(...boxes.map((b) => b.minX)),
    maxX: Math.max(...boxes.map((b) => b.maxX)),
    minZ: Math.min(...boxes.map((b) => b.minZ)),
    maxZ: Math.max(...boxes.map((b) => b.maxZ)),
  }
}

function inside(box: Bounds, x: number, z: number): boolean {
  return x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ
}

/** Corners of every rectangle in a local frame, mapped out to world metres. */
function zoneCorners(
  zones: readonly { readonly [k: string]: unknown }[],
  keys: readonly [string, string, string, string],
  toWorld: (a: number, b: number) => Vec2,
): Vec2[] {
  const out: Vec2[] = []
  for (const zone of zones) {
    const a0 = zone[keys[0]] as number
    const a1 = zone[keys[1]] as number
    const b0 = zone[keys[2]] as number
    const b1 = zone[keys[3]] as number
    out.push(toWorld(a0, b0), toWorld(a1, b0), toWorld(a0, b1), toWorld(a1, b1))
  }
  return out
}

/* ------------------------------------------------------- the kept sites --- */

/**
 * The rain tree, as the ground under its crown.
 *
 * `halfSpread` rather than `canopyRadius`: the crown is 69 m across and the
 * stall ring, the lamps and the shade people stand in all live under its rim.
 */
const TREE_SITE: Bounds = {
  minX: RAIN_TREE[0] - PARK_TREE.halfSpread,
  maxX: RAIN_TREE[0] + PARK_TREE.halfSpread,
  minZ: RAIN_TREE[1] - PARK_TREE.halfSpread,
  maxZ: RAIN_TREE[1] + PARK_TREE.halfSpread,
}

/**
 * The promenade, as its paved corridor rather than its centreline.
 *
 * `WALKWAY` is the ribbon's spine; the paving reaches a half-width either side
 * of it, and on the water side that half-width ends in a 2.4 m sea wall whose
 * foot is already over the backwaters. Taking the spine alone would put the
 * boundary through the middle of the promenade at its southern tip.
 */
const WALKWAY_SITE: Bounds = grow(boxOf(WALKWAY), WALKWAY_WIDTH / 2)

/**
 * The arch bridge: deck plus both approaches, the full walking corridor.
 *
 * Every term is read from the bridge module. The viewing bays that
 * `marine/overlook` corbels off the abutments hang outboard of this box by
 * about 12 m, which `LAND_MARGIN` covers twice over -- and the test asserts the
 * overlook's own published solids are inside the land rather than trusting
 * that.
 */
const BRIDGE_SITE: Bounds = (() => {
  const reach = deckLength(DEFAULT_SPAN) / 2 + APPROACH_LENGTH
  const wide = DEFAULT_DECK_WIDTH / 2
  return {
    minX: BRIDGE[0] - wide,
    maxX: BRIDGE[0] + wide,
    minZ: BRIDGE[1] - reach,
    maxZ: BRIDGE[1] + reach,
  }
})()

/**
 * The boat pier, from its own zone table rather than from `composition.JETTY`.
 *
 * The composition publishes the deck CENTRELINE; the forecourt, the head and
 * the pontoon reach 14 m off it, and the pontoon is the thing a passenger
 * actually steps down onto. `JETTY_ZONES` is the walking surface, so this box
 * follows a re-seat or a widening without being touched.
 */
const PIER_SITE: Bounds = union([
  boxOf(JETTY),
  boxOf(zoneCorners(JETTY_ZONES as never, ['s0', 's1', 't0', 't1'], fromJettyFrame)),
])

/*
 * THE SECOND LANDING IS GONE, and this is the note it left for whoever merged
 * the two piers: "if `marine/boatjetty` goes away, this import breaks the
 * build, and that is the intended failure. Delete this entry with the module
 * and the land follows the surviving pier on its own." That is what happened --
 * the two were merged into the one pier, which moved to the bridge foot, and
 * `PIER_SITE` above now covers the ground the landing stood on because it reads
 * `JETTY_ZONES` rather than a coordinate.
 */

/**
 * The soil island in the canal, and with it the effigy that now stands on it.
 *
 * It is LAND -- built ground in the middle of the water -- so unlike the canal
 * it belongs in this union. `ISLAND_EXTENT` is the module's own published plan
 * box, so re-shaping the island moves the boundary with it.
 */
const ISLAND_SITE: Bounds = {
  minX: ISLAND_EXTENT.minX,
  maxX: ISLAND_EXTENT.maxX,
  minZ: ISLAND_EXTENT.minZ,
  maxZ: ISLAND_EXTENT.maxZ,
}

/** The children's park, wherever it currently stands. Its placed outline. */
const PARK_SITE: Bounds = boxOf(PARK_CORNERS.map((c) => veliToWorld(c[0], c[1])))

/** The open festival ground the park left behind, east of the tree. */
const MAIDAN_SITE: Bounds = boxOf([
  veliToWorld(MAIDAN.west, MAIDAN.north),
  veliToWorld(MAIDAN.eastAt(MAIDAN.north), MAIDAN.north),
  veliToWorld(MAIDAN.west, MAIDAN.south),
  veliToWorld(MAIDAN.eastAt(MAIDAN.south), MAIDAN.south),
])

/**
 * The DJ stage: rig, speaker stacks, crowd barrier and the dance floor.
 *
 * All four, not just the floor. The rig's towers stand behind the deck and the
 * barrier in front of it, and the crowd agent furthest from the decks is the
 * one who would end up outside a boundary drawn round the floor alone.
 */
const DJ_SITE: Bounds = union([
  boxOf([
    veliToWorld(RIG_FOOTPRINT.minX, RIG_FOOTPRINT.minZ),
    veliToWorld(RIG_FOOTPRINT.maxX, RIG_FOOTPRINT.maxZ),
  ]),
  boxOf(DANCE_ZONE_POLYGON.map((p) => veliToWorld(p[0], p[1]))),
  boxOf(SPEAKER_STACKS.map((p) => veliToWorld(p[0], p[1]))),
  boxOf(BARRIER_LINE.map((p) => veliToWorld(p[0], p[1]))),
])

/**
 * The Pappanji, and the main stage that faces him.
 *
 * `PAPPANJI_KEEP_OUT_RADIUS` is the right size even though the effigy is being
 * tripled in height by another agent: it is the ground nobody may stand on
 * around him, so it grows with him or it is already wrong for its own purpose.
 * The stage is its published deck size about its published site.
 */
const PAPPANJI_SITE_BOX: Bounds = (() => {
  const at = veliToWorld(PAPPANJI_SITE[0], PAPPANJI_SITE[1])
  return grow({ minX: at[0], maxX: at[0], minZ: at[1], maxZ: at[1] }, PAPPANJI_KEEP_OUT_RADIUS)
})()

const MAIN_STAGE_SITE: Bounds = (() => {
  const at = veliToWorld(STAGE_SITE[0], STAGE_SITE[1])
  // Yaw-free: the half-diagonal covers the deck at any heading, and the deck is
  // 12 x 6 m against a 16 m margin, so a tighter box would buy nothing.
  const half = Math.hypot(STAGE_WIDTH, STAGE_DEPTH) / 2
  return grow({ minX: at[0], maxX: at[0], minZ: at[1], maxZ: at[1] }, half)
})()

/** The club effigies, which stand out along the bank away from the main one. */
const CLUB_SITE: Bounds = boxOf(CLUB_SITES.map((p) => veliToWorld(p[0], p[1])))

/**
 * Every stall, both rings.
 *
 * Positions only. A stall is 3 m across and an ice cream van 4.6 m long, both
 * of which `LAND_MARGIN` swallows three times over, and `stallLayout` does not
 * publish a footprint to read. The test re-checks the placed stalls against the
 * finished polygon rather than against this box.
 */
const STALL_SITE: Bounds = boxOf(stallSites().map((s) => veliToWorld(s.position.x, s.position.z)))

/**
 * The list, in the client's own order, so an assertion failure says which of
 * the things they named has fallen outside the world.
 */
export const KEPT_SITES: readonly KeptSite[] = [
  { id: 'tree', bounds: TREE_SITE },
  { id: 'park', bounds: PARK_SITE },
  { id: 'maidan', bounds: MAIDAN_SITE },
  { id: 'stalls', bounds: STALL_SITE },
  { id: 'walkway', bounds: WALKWAY_SITE },
  { id: 'bridge', bounds: BRIDGE_SITE },
  { id: 'pappanjiIsland', bounds: ISLAND_SITE },
  { id: 'pappanji', bounds: PAPPANJI_SITE_BOX },
  { id: 'clubEffigies', bounds: CLUB_SITE },
  { id: 'mainStage', bounds: MAIN_STAGE_SITE },
  { id: 'djStage', bounds: DJ_SITE },
  { id: 'pier', bounds: PIER_SITE },
]

/**
 * The union of everything above. The ground that is actually USED.
 *
 * GUARDED, because the first draft of this file read `StallSite.position` as a
 * tuple when it is `{ x, z }`, and the whole stall band quietly became
 * `[NaN, NaN]`. `Math.min(Infinity, NaN)` is NaN but `Math.min(...[])` is
 * Infinity, so the empty box folded into the union without changing it and the
 * bazaar simply stopped being a reason for land to exist. Nothing failed. That
 * is precisely the failure mode this module was written against, so a footprint
 * that does not resolve to four finite numbers stops the world instead of
 * shrinking it: the message names the entry, and the entry names its module.
 */
export const KEPT_AREA: Bounds = (() => {
  for (const site of KEPT_SITES) {
    const { minX, maxX, minZ, maxZ } = site.bounds
    if (![minX, maxX, minZ, maxZ].every(Number.isFinite) || minX > maxX || minZ > maxZ) {
      throw new Error(
        `city/extent: kept site "${site.id}" published no usable footprint ` +
          `(${minX}..${maxX}, ${minZ}..${maxZ}). The land cannot be derived ` +
          `without it -- fix the publisher rather than dropping the entry.`,
      )
    }
  }
  return union(KEPT_SITES.map((s) => s.bounds))
})()

/* ------------------------------------------------------------ the land --- */

/**
 * Guaranteed ground past the last built thing, metres.
 *
 * The client asked for "about a 20-30 m margin". This is the part of it that is
 * a promise: flat, walkable, rectangular, and the fast path in `onLand`. The
 * shore band below adds 6-18 m more on top, so the margin a visitor actually
 * sees is 22-34 m and never the same twice along an edge.
 */
export const LAND_MARGIN = 16

/** Width of the uneven shore outside `LAND_CORE`, metres. */
export const SHORE_BAND = 18

/** How far back into that band the shoreline wanders. Must not exceed it. */
export const SHORE_WANDER = 12

/**
 * Fillet radius at each corner of the outer rectangle, metres.
 *
 * Comes in by r(1 - 1/sqrt2) = 11.7 m at its deepest, against an 18 m band, so
 * the arc cannot reach `LAND_CORE`. See the header.
 */
export const CORNER_RADIUS = 40

/** Spacing of the shoreline's vertices, metres. */
const EDGE_STEP = 11

/** The rectangle that is certainly land: every kept site plus the margin. */
export const LAND_CORE: Bounds = grow(KEPT_AREA, LAND_MARGIN)

/**
 * RESERVED GROUND: plots kept for things that are not built yet.
 *
 * Not in `KEPT_SITES`, on purpose. A kept site grows `LAND_CORE`, and the
 * fence is laid a few metres inside `LAND_CORE` -- so reserving the lighthouse
 * tip that way would have pushed the whole Party Side fence and north shore
 * ~28 m out today, to hold a tower that does not exist. Instead a reserved
 * site is promised two things and changes nothing else:
 *   - `LAND_OUTER` always reaches `RESERVED_SHORE_CLEARANCE` past it, so the
 *     land cannot shrink away from it when the festival moves;
 *   - `LAND_EDGE`'s inward wander stops short of that clearance, so the shore
 *     can never bite into it (see `reservedDepth`).
 * `tests/unit/lighthousePlot.test.ts` checks both, and that nothing else is
 * placed on the plot.
 */
export const RESERVED_SITES: readonly KeptSite[] = [
  { id: LIGHTHOUSE_PLOT.id, bounds: LIGHTHOUSE_PLOT_BOUNDS },
  { id: GIANT_WHEEL_PLOT.id, bounds: GIANT_WHEEL_PLOT_BOUNDS },
  { id: COLUMBUS_PLOT.id, bounds: COLUMBUS_PLOT_BOUNDS },
]

/** Dry ground kept between a reserved plot and the shoreline, metres. */
export const RESERVED_SHORE_CLEARANCE = 3

const RESERVED_GUARDS: readonly Bounds[] = RESERVED_SITES.map((s) => grow(s.bounds, RESERVED_SHORE_CLEARANCE))

/** The bounding box of the land including its shore. Nothing is land outside. */
export const LAND_OUTER: Bounds = union([grow(LAND_CORE, SHORE_BAND), ...RESERVED_GUARDS])

/**
 * How far a straight-run vertex may wander in (along inward normal `n`, from
 * rectangle point `p`) without the shore cutting a reserved plot's clearance.
 *
 * Any vertex within one vertex `spacing` (along the run) of a guard stops at
 * the guard's near face. The spacing and not zero, so the SEGMENT from the
 * last free vertex to the first clamped one cannot clip the guard's corner
 * either: the free vertex is more than one spacing short of the guard, so the
 * whole segment ends before the guard begins.
 */
function reservedDepth(p: Vec2, n: Vec2, d: number, spacing: number): number {
  let out = d
  for (const g of RESERVED_GUARDS) {
    const reach = spacing + 1e-6
    const alongX = n[0] === 0
    const along = alongX ? p[0] : p[1]
    const lo = (alongX ? g.minX : g.minZ) - reach
    const hi = (alongX ? g.maxX : g.maxZ) + reach
    if (along < lo || along > hi) continue
    const face =
      n[1] > 0 ? g.minZ - p[1] : n[1] < 0 ? p[1] - g.maxZ : n[0] > 0 ? g.minX - p[0] : p[0] - g.maxX
    out = Math.min(out, Math.max(0, face))
  }
  return out
}

/** The middle of the land -- which is NOT the rain tree. See the header. */
export const LAND_CENTRE: Vec2 = [
  (LAND_OUTER.minX + LAND_OUTER.maxX) / 2,
  (LAND_OUTER.minZ + LAND_OUTER.maxZ) / 2,
]

/**
 * A smooth, deterministic 0..1 wander along the shore.
 *
 * Three harmonics with seeded phases rather than per-vertex noise: a shoreline
 * has to be SMOOTH at 11 m spacing or it reads as a saw blade, and summing
 * sines is smooth by construction and needs no filtering pass. Seeded from a
 * constant so the coast is the same on every machine and in every test run.
 */
const shoreWave = (() => {
  const rng = createRng(0x1a4d)
  const phases = [rng(), rng(), rng()].map((p) => p * Math.PI * 2)
  return (t: number) => {
    const a = Math.sin(t * Math.PI * 2 * 3 + phases[0])
    const b = Math.sin(t * Math.PI * 2 * 7 + phases[1])
    const c = Math.sin(t * Math.PI * 2 * 13 + phases[2])
    // Weighted so the long swell dominates and the short detail only ruffles it.
    return (0.6 * a + 0.28 * b + 0.12 * c + 1) / 2
  }
})()

/** Crossing test against any closed ring. */
function inPolygon(ring: readonly Vec2[], x: number, z: number): boolean {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

/**
 * Is the COMPOSED water over this point? The backwaters or the canal.
 *
 * Used for one thing only: deciding which parts of the boundary are worth
 * shaping. See `LAND_EDGE`. It is not navigation's `inWater`, which answers the
 * same question for the player and has its own reasons.
 *
 * The filled west end of the canal (`CANAL_FILL`) still counts: it is ground
 * now, but the far land runs straight on from the shoreline there, so there is
 * no coast to shape, and holding the edge where it was keeps the fence and the
 * town along it exactly where they stood.
 */
function underComposedWater(x: number, z: number): boolean {
  if (x >= CANAL_FILL.minX && x <= CANAL_FILL.maxX && z >= CANAL_FILL.minZ && z <= CANAL_FILL.maxZ) return true
  return inPolygon(OPEN_WATER, x, z) || inPolygon(CHANNEL, x, z)
}

/**
 * How many samples of dry boundary must sit between the water and the first
 * metre of wander. See `LAND_EDGE`; 1 is enough and 1 is what the proof needs.
 */
const DRY_BUFFER = 1

/** Samples over which the wander comes up to full once clear of the water. */
const WANDER_RAMP = 2

/**
 * The shoreline, as a closed ring wound clockwise in xz.
 *
 * Built by walking the four straight runs of `LAND_OUTER` and filleting the
 * corners. Straight-run vertices are pulled back in along the edge normal by
 * `SHORE_WANDER * shoreWave`; corner arcs are left on the fillet, with the
 * wander tapered to zero at the tangent points so the two meet smoothly and the
 * invariant in the header holds without any arithmetic about chamfers.
 *
 * ---------------------------------------------------------------------------
 * WHY THE WATER GETS A SAY IN THE SHAPE, which is the subtle part of this file.
 *
 * `city/Terrain.tsx` lays the ground on THIS ring and cuts the composed water
 * out of it as holes. `ShapeUtils.triangulateShape` requires every hole to lie
 * inside its contour, and `OPEN_WATER` runs east to x = 560 and `CHANNEL` from
 * `CANAL_WEST_END` to 210, so both are clipped to `LAND_OUTER` on the way in -- which
 * leaves their clipped boundary running along `LAND_OUTER`'s own edges. Wander
 * the ring inward anywhere those runs touch it and the hole is outside the
 * contour: the triangulator hands back a knot or nothing, under the one mesh in
 * this scene that is documented as the thing that cannot fail.
 *
 * Clipping the holes to a rectangle strictly inside the ring instead does not
 * work either, and it is worth writing down why so nobody tries it twice. The
 * hole then stops short of the shore by the width of the wander, and what is
 * left between them is LAND -- a 6-18 m ribbon of dry ground sitting out in the
 * middle of the backwaters, 2.4 m above them, the length of the whole east
 * side. A sea wall where open water should be.
 *
 * So the ring is shaped only where the land is actually EXPOSED. Each boundary
 * sample is tested against the composed water at its position on the rectangle;
 * a wet sample stays exactly on the rectangle, and the wander ramps up over
 * `WANDER_RAMP` samples once it is `DRY_BUFFER` samples clear. One sample of
 * buffer is sufficient and not arbitrary: the true edge of the water's coverage
 * can be at most one `EDGE_STEP` past the last wet SAMPLE, and the first
 * displaced vertex is two steps past it, so the hole's run along the rectangle
 * has always ended before the contour leaves it. A corner whose rectangle point
 * is wet keeps its square corner for the same reason.
 *
 * It is also the right aesthetic call, which is luck rather than design: the
 * edges that get shaped are the three dry ones the client named -- behind the
 * tree, Party Side, and past the south end of the promenade -- and the one that
 * stays a straight line is the east, which is 50 m out under the backwaters and
 * has never been visible from any camera in this scene.
 */
export const LAND_EDGE: readonly Vec2[] = (() => {
  const { minX, maxX, minZ, maxZ } = LAND_OUTER
  const r = Math.min(CORNER_RADIUS, (maxX - minX) / 2, (maxZ - minZ) / 2)
  const points: Vec2[] = []

  // Perimeter parameter, used only to keep the wander continuous all the way
  // round: every vertex gets its `t` from how far along the whole ring it is.
  const runLengthX = maxX - minX - 2 * r
  const runLengthZ = maxZ - minZ - 2 * r
  const arc = (Math.PI / 2) * r
  const perimeter = 2 * (runLengthX + runLengthZ) + 4 * arc
  let travelled = 0

  /** Straight run: from `a` to `b`, inward normal `n`. */
  const run = (a: Vec2, b: Vec2, n: Vec2) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    const steps = Math.max(1, Math.round(length / EDGE_STEP))
    const at = (i: number): Vec2 => {
      const u = i / steps
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]
    }
    const wet: boolean[] = []
    for (let i = 0; i <= steps; i += 1) {
      const p = at(i)
      wet.push(underComposedWater(p[0], p[1]))
    }
    for (let i = 0; i < steps; i += 1) {
      const u = i / steps
      const t = (travelled + u * length) / perimeter
      // Taper to zero at both ends of the run so the fillets are untouched.
      const taper = Math.sin(Math.PI * Math.min(1, Math.max(0, u)))
      // Samples to the nearest wet one, capped: see the header.
      let toWet = WANDER_RAMP + DRY_BUFFER + 1
      for (let k = 0; k <= toWet && k < wet.length; k += 1) {
        if ((i - k >= 0 && wet[i - k]) || (i + k < wet.length && wet[i + k])) {
          toWet = k
          break
        }
      }
      const dry = Math.min(1, Math.max(0, (toWet - DRY_BUFFER) / WANDER_RAMP))
      const p = at(i)
      const d = reservedDepth(p, n, SHORE_WANDER * shoreWave(t) * taper * dry, length / steps)
      points.push([p[0] + n[0] * d, p[1] + n[1] * d])
    }
    travelled += length
  }

  /**
   * Corner: a fillet of radius `r` where the land is dry, the rectangle's own
   * square corner where the water reaches it. Both advance `travelled` by the
   * arc so the wander stays continuous either way.
   */
  const corner = (centre: Vec2, from: number, to: number, sharp: Vec2) => {
    if (underComposedWater(sharp[0], sharp[1])) {
      points.push(sharp)
      travelled += arc
      return
    }
    const steps = Math.max(2, Math.round(arc / EDGE_STEP))
    for (let i = 0; i < steps; i += 1) {
      const angle = from + (to - from) * (i / steps)
      points.push([centre[0] + Math.cos(angle) * r, centre[1] + Math.sin(angle) * r])
    }
    travelled += arc
  }

  // Clockwise in xz as seen from above with +x east and +z south: north edge
  // west-to-east, east edge north-to-south, and so on.
  run([minX + r, minZ], [maxX - r, minZ], [0, 1])
  corner([maxX - r, minZ + r], -Math.PI / 2, 0, [maxX, minZ])
  run([maxX, minZ + r], [maxX, maxZ - r], [-1, 0])
  corner([maxX - r, maxZ - r], 0, Math.PI / 2, [maxX, maxZ])
  run([maxX - r, maxZ], [minX + r, maxZ], [0, -1])
  corner([minX + r, maxZ - r], Math.PI / 2, Math.PI, [minX, maxZ])
  run([minX, maxZ - r], [minX, minZ + r], [1, 0])
  corner([minX + r, minZ + r], Math.PI, Math.PI * 1.5, [minX, minZ])

  return points
})()

/** Crossing test against `LAND_EDGE`. Only reached near the shore. */
function inRing(x: number, z: number): boolean {
  return inPolygon(LAND_EDGE, x, z)
}

/**
 * Is there ground here at all?
 *
 * THE question the player's `standable` and the crowd's `standingSurfaceY` ask,
 * so it is on the hot path for 880 agents a frame and is written for that: an
 * outer box rejects everything past the shore, an inner box accepts everything
 * inside the guaranteed land, and only the 34 m strip between them pays for the
 * polygon. Both boxes are exact, not conservative, so the answer is the
 * polygon's answer everywhere.
 *
 * It says nothing about WATER. The backwaters and the canal are holes in this
 * land and are tested separately by `inWater`; a point can be on the land and
 * in the channel at once, which is what a canal is.
 */
export function onLand(x: number, z: number): boolean {
  if (!inside(LAND_OUTER, x, z)) return false
  if (inside(LAND_CORE, x, z)) return true
  return inRing(x, z)
}

/* ------------------------------------------------------------ measures --- */

/** Ground area inside `LAND_EDGE`, m². Water holes not subtracted. */
export const LAND_AREA = (() => {
  let twice = 0
  for (let i = 0, j = LAND_EDGE.length - 1; i < LAND_EDGE.length; j = i, i += 1) {
    twice += (LAND_EDGE[j][0] + LAND_EDGE[i][0]) * (LAND_EDGE[j][1] - LAND_EDGE[i][1])
  }
  return Math.abs(twice) / 2
})()

/**
 * How far the land reaches from the rain tree, metres.
 *
 * `city/radius.ts` publishes this as `CITY_RADIUS` and `Scene.tsx` hands it to
 * the terrain, which uses it for ONE job: how much of the OpenStreetMap
 * extract -- surveyed land uses, water bodies, coastline -- to clip in. It is
 * no longer what decides where the ground stops; `LAND_EDGE` is. It is computed
 * as the furthest corner of `LAND_OUTER` from the tree so the survey clip can
 * never cut inside the land it is painted on.
 */
export const LAND_REACH_FROM_TREE = Math.max(
  Math.abs(LAND_OUTER.minX - TREE[0]),
  Math.abs(LAND_OUTER.maxX - TREE[0]),
  Math.abs(LAND_OUTER.minZ - TREE[1]),
  Math.abs(LAND_OUTER.maxZ - TREE[1]),
)
