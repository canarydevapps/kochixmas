/**
 * THE PARK'S INTERIOR SKELETON, derived from the outline and nothing else.
 *
 * `outline.ts` says where the park's EDGE is. This module says where its
 * INSIDE is: the measured width of each arm at any point along it, a
 * parameterisation of the two strips, and the one routine every placed object
 * goes through before it is published.
 *
 * WHY A SEPARATE MODULE. Agent 1's outline is a published contract with dials
 * on it — `TREE_LIGHT_CLEARANCE` and `ARM_DEPTH` are both one constant away
 * from being re-struck, and the client has already been offered that trade. So
 * nothing in `site.ts` may carry a hand-fitted coordinate: every bench, lamp,
 * slide and path vertex there is a FUNCTION of the outline, and turning either
 * dial moves the park's contents WITH the shape instead of leaving a bench
 * standing in the canal. This file is where that function lives.
 *
 * THE TRAP THIS MODULE EXISTS TO AVOID. The L is CONCAVE: its centroid lies
 * outside it. `PARK_EDGE_INWARD` in `site.ts` was once derived by pointing
 * each edge normal at that centroid, and every arc segment would have been
 * planted on the wrong side of its own boundary. Nothing here ever reasons
 * about "inward" from a centre. `armSpanAt` MEASURES the strip by asking
 * `isInsideOutline` along a scan line, and `seatInside` searches outward from
 * a candidate and keeps the nearest point the same predicate calls deep
 * enough. Point-tested, not centroid-based, and correct for whatever shape the
 * dials produce.
 *
 * WHY MEASURED RATHER THAN COMPUTED FROM `parkEastEdgeAt`. That function is the
 * SURVEY boundary the outline is cut from; the drawn outline carries bends of
 * up to 2.2 m inside it, so a point placed at "the east edge" by arithmetic is
 * up to 2.2 m outside the park. Everything below measures the polygon.
 *
 * FRAME: the Veli survey frame, the one `outline.ts` and `site.ts` work in.
 * x east, z south, metres.
 */

import {
  ARM_DEPTH,
  CANAL_ARM_EAST,
  CANAL_ARM_WEST,
  CANAL_EDGE_Z,
  WALKWAY_ARM_SOUTH,
  distanceToOutline,
  isInsideOutline,
  parkEastEdgeAt,
} from './outline'

export type Vec2 = readonly [number, number]

/** Scan resolution for the span measurements, metres. */
const SCAN = 0.1

/* ------------------------------------------------------------------ *
 * Seating a point inside a concave shape
 * ------------------------------------------------------------------ */

/**
 * The nearest point to (x, z) that stands at least `clear` metres inside the
 * outline, or `null` if there is none within `reach`.
 *
 * A RING SEARCH, deliberately, rather than a step along an inward normal. The
 * L has a rounded inside corner and bends down both long edges, so "inward" is
 * only locally defined and a normal taken at the wrong vertex walks a bench
 * out of the park. Growing a ring and asking `isInsideOutline` — the same
 * predicate the tests, the crowd and the planting sampler ask — cannot
 * disagree with the shape, whatever the shape becomes.
 *
 * Deterministic: the angular sweep starts at the same bearing every time and
 * the first radius with a hit wins, so two builds place every object to the
 * bit. Called a few hundred times at module load and never per frame.
 */
export function seatInside(
  x: number,
  z: number,
  clear: number,
  reach = 16,
): Vec2 | null {
  if (isInsideOutline(x, z, clear)) return [x, z]
  const RAYS = 64
  for (let r = 0.25; r <= reach + 1e-9; r += 0.25) {
    let best: Vec2 | null = null
    let bestDepth = -Infinity
    for (let k = 0; k < RAYS; k += 1) {
      const a = (k / RAYS) * Math.PI * 2
      const px = x + Math.cos(a) * r
      const pz = z + Math.sin(a) * r
      if (!isInsideOutline(px, pz, clear)) continue
      // Several candidates can share a radius; take the deepest, so a piece
      // pushed off a bend lands towards the middle of the arm rather than on
      // the far edge of it.
      const depth = distanceToOutline(px, pz)
      if (depth > bestDepth) {
        bestDepth = depth
        best = [px, pz]
      }
    }
    if (best) return best
  }
  return null
}

/**
 * `seatInside`, but it must succeed. Used by every table in `site.ts`, where a
 * missing object would be a silent hole in the park — so a shape that cannot
 * hold its own contents fails loudly at import instead.
 */
export function seat(x: number, z: number, clear: number): Vec2 {
  const found = seatInside(x, z, clear)
  /* istanbul ignore next -- a guard, not a branch anyone should reach */
  if (!found) {
    throw new Error(
      `park/plan: nowhere within 16 m of (${x.toFixed(1)}, ${z.toFixed(1)}) ` +
        `stands ${clear} m inside the outline. Re-strike ARM_DEPTH or ` +
        `TREE_LIGHT_CLEARANCE in outline.ts, or ask for less clearance.`,
    )
  }
  return found
}

/* ------------------------------------------------------------------ *
 * The two arms, measured
 * ------------------------------------------------------------------ */

/**
 * The WALKWAY arm's drawn span at a survey z: `[west, east]`, or `null` where
 * the arm does not reach that latitude.
 *
 * Scanned westward from just outside the survey edge and stopped at the first
 * gap, which is the arm's inner edge — except at the corner latitudes, where
 * the canal arm joins and there is no gap at all. The scan is capped at
 * `ARM_DEPTH + 2` for exactly that case, which is the same cap Agent 1's
 * `walkwayArmDepthAt` uses, so the two agree on where the corner begins.
 */
export function walkwaySpanAt(z: number): Vec2 | null {
  const start = parkEastEdgeAt(z) + 2
  const limit = start - (ARM_DEPTH + 4)
  let east = Number.NaN
  let west = Number.NaN
  for (let x = start; x >= limit; x -= SCAN) {
    if (isInsideOutline(x, z)) {
      if (Number.isNaN(east)) east = x
      west = x
    } else if (!Number.isNaN(east)) {
      break
    }
  }
  return Number.isNaN(east) ? null : [west, east]
}

/**
 * The CANAL arm's drawn span at a survey x: `[north, south]`, or `null` where
 * the arm does not reach that longitude. Scanned south from the bank, capped
 * the same way.
 */
export function canalSpanAt(x: number): Vec2 | null {
  const start = CANAL_EDGE_Z - 2
  const limit = start + (ARM_DEPTH + 6)
  let north = Number.NaN
  let south = Number.NaN
  for (let z = start; z <= limit; z += SCAN) {
    if (isInsideOutline(x, z)) {
      if (Number.isNaN(north)) north = z
      south = z
    } else if (!Number.isNaN(north)) {
      break
    }
  }
  return Number.isNaN(north) ? null : [north, south]
}

/**
 * How much of each arm's rounded end the layout leaves alone, metres. The last
 * few metres taper to nothing — that is the fillet, not the arm — so nothing
 * is seated there and `t = 0` is the first metre that is genuinely park.
 */
export const ARM_END_TRIM = 6

/** Where the canal arm's usable run begins and ends, survey x. */
export const CANAL_RUN: Vec2 = [CANAL_ARM_WEST + ARM_END_TRIM, CANAL_ARM_EAST - 2.2]

/** Where the walkway arm's usable run begins and ends, survey z. */
export const WALKWAY_RUN: Vec2 = [CANAL_EDGE_Z + 5, WALKWAY_ARM_SOUTH - ARM_END_TRIM]

/**
 * A point on the CANAL arm. `t` runs 0 (west end, nearest the Pappanji) to 1
 * (the bridge-foot corner); `across` runs -1 (the bank itself) through 0
 * (mid-depth) to +1 (the inner edge). Measured, so `across` keeps its meaning
 * as the strip narrows towards the west.
 */
export function onCanalArm(t: number, across = 0): Vec2 {
  const x = CANAL_RUN[0] + (CANAL_RUN[1] - CANAL_RUN[0]) * t
  const span = canalSpanAt(x)
  /* istanbul ignore next -- CANAL_RUN is inside the arm by construction */
  if (!span) return [x, CANAL_EDGE_Z]
  return [x, span[0] + ((span[1] - span[0]) / 2) * (1 + across)]
}

/**
 * A point on the WALKWAY arm. `t` runs 0 (the canal corner) to 1 (the far
 * end); `across` runs -1 (the walkway edge, facing the palms) through 0 to +1
 * (the inner edge, facing the tree's clearing).
 */
export function onWalkwayArm(t: number, across = 0): Vec2 {
  const z = WALKWAY_RUN[0] + (WALKWAY_RUN[1] - WALKWAY_RUN[0]) * t
  const span = walkwaySpanAt(z)
  /* istanbul ignore next -- WALKWAY_RUN is inside the arm by construction */
  if (!span) return [parkEastEdgeAt(z), z]
  return [span[1] - ((span[1] - span[0]) / 2) * (1 + across), z]
}

/** The canal arm's measured depth under a `t`, metres. */
export function canalWidthAtT(t: number): number {
  const span = canalSpanAt(onCanalArm(t)[0])
  return span ? span[1] - span[0] : 0
}

/** The walkway arm's measured width at a `t`, metres. */
export function walkwayWidthAtT(t: number): number {
  const span = walkwaySpanAt(onWalkwayArm(t)[1])
  return span ? span[1] - span[0] : 0
}

/* ------------------------------------------------------------------ *
 * The canal bank: railing, bench row, promenade
 * ------------------------------------------------------------------ */

/**
 * How far the canal walk sits back from the water's edge, metres, and the cap
 * on it. Between the walk and the edge go the railing and the row of benches
 * facing the Pappanji; south of it is lawn. Where the arm is shallower than
 * the sum of those, all three slide in proportion rather than being pushed out
 * of the park.
 */
export const CANAL_WALK_SETBACK = 4.4

/** The canal walk's distance from the bank at a given `t`. */
export function canalWalkSetback(t: number): number {
  return Math.min(CANAL_WALK_SETBACK, canalWidthAtT(t) * 0.5)
}

/** A point on the canal walk — the promenade along the water. */
export function onCanalWalk(t: number): Vec2 {
  const [x] = onCanalArm(t)
  const span = canalSpanAt(x)
  /* istanbul ignore next */
  if (!span) return [x, CANAL_EDGE_Z]
  return [x, span[0] + canalWalkSetback(t)]
}

/** The railing line: on the bank itself, between the walk and the water. */
export function onCanalRail(t: number): Vec2 {
  const [x] = onCanalArm(t)
  const span = canalSpanAt(x)
  /* istanbul ignore next */
  if (!span) return [x, CANAL_EDGE_Z]
  return [x, span[0] + Math.min(0.75, canalWalkSetback(t) * 0.22)]
}

/** A seat on the bank, between the railing and the walk, looking north. */
export function onCanalBenchRow(t: number): Vec2 {
  const [x] = onCanalArm(t)
  const span = canalSpanAt(x)
  /* istanbul ignore next */
  if (!span) return [x, CANAL_EDGE_Z]
  return [x, span[0] + canalWalkSetback(t) * 0.55]
}
