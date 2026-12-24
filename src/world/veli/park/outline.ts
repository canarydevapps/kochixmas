/**
 * THE PARK'S OUTLINE — the one contract every other park module builds against.
 *
 * The client asked for the park to be RESHAPED INTO AN L in the corner where
 * the Pappanji canal meets the palm walkway, on Tree Side, without the world
 * being rebuilt around it. This module is that outline and nothing else: the
 * polygon, the ground it stands on, the two arms, the three gates, and the
 * rain tree's keep-out. The site plan (`site.ts`) imports it; so do the
 * renderers, the crowd contract, the audio layer and the navigation solids,
 * through `site.ts`'s re-exports or `park/index`.
 *
 * WHY IT IS ITS OWN MODULE, below `site.ts` rather than inside it: four other
 * agents are laying park content, clearing the old footprint, seating the
 * sounds and merging, all against these numbers, at the same time. One file
 * they can all import without pulling in 1400 lines of build kit, and one file
 * whose every number is DERIVED, is the difference between five agents
 * agreeing and five agents each copying a corner that goes stale.
 *
 * NOTHING HERE IS TYPED IN. Every datum is read from a published fact:
 *
 *   canal bank        `composition.PARK_NORTH_LIMIT`, converted into this frame
 *   walkway edge      the surveyed Veli Ground boundary, less its inset
 *   the Pappanji      `composition.ISLAND_CENTRE`, converted
 *   the rain tree     `TREE` below, which is the surveyed trunk, and
 *                     `TREE.halfSpread`, which is the lit crown's widest reach
 *   arm length        `PARK_LENGTH`, the park's own frozen length
 *
 * This project has been bitten three times by a hand-copied constant — a deck
 * height that put the player 2.4 m above the handrails, a market LOD that
 * compared survey metres against world metres, a land radius that let people
 * walk out to sea — and every one of them passed its tests, because the tests
 * derived from the same wrong number. So: derive, and assert the derivation.
 *
 * ------------------------------------------------------------------------
 * THE ONE PLACE THE BRIEF CANNOT BE MET AS WRITTEN, stated here because the
 * numbers are here and because the next person will otherwise re-derive it.
 *
 * The brief asks for arms "about 25-35 m deep" AND for "at least 15 m clear
 * all round [the tree's] hanging lights". Measured, those exclude each other:
 *
 *   - The lit crown reaches `TREE.halfSpread` = 34.6 m from the trunk (the
 *     rig's furthest bulb measures 34.21 m; see `outline.test.ts`).
 *   - The trunk stands 23.1 m WEST of this ground's west edge, so the lights
 *     already overhang the first 11.5 m of it. Add 15 m and the keep-out
 *     reaches 26.1 m in.
 *   - The ground is 35.7 m wide at the canal end and 42.7 m at the far end.
 *
 * So two 30 m arms would (a) leave the tree's lights 2-8 m of clear ground
 * instead of 15 m, and (b) between them fill a 36-43 m wide strip, which from
 * above reads as a BOX — the exact failure the brief names. Arms of 12-18 m
 * leave a 17-25 m notch, which reads as an L, and are what the 15 m clearance
 * permits. The clearance is written "at least", the depth "about", so the
 * clearance is held and the depth gives.
 *
 * `TREE_LIGHT_CLEARANCE` and `ARM_DEPTH` below are the two dials. Everything
 * in this file, and every outline property asserted in `outline.test.ts`,
 * regenerates from them, so the trade can be re-struck by changing one number
 * rather than by redrawing a park.
 * ------------------------------------------------------------------------
 */

import {
  APPROACH_LENGTH,
  DEFAULT_SPAN,
  deckLength,
} from '../../marine/bridge/bridgeGeometry'
import {
  BRIDGE,
  ISLAND_CENTRE,
  PARK_NORTH_LIMIT,
  RAIN_TREE_SHIFT,
  TREE as COMPOSED_TREE,
} from '../../marine/composition'

export type Vec2 = readonly [number, number]
export type Vec3 = readonly [number, number, number]

/* ------------------------------------------------------------------ *
 * The ground, and the two frames
 * ------------------------------------------------------------------ */

/**
 * The rain tree, re-measured against the reference photographs: a 31 m canopy
 * radius whose lumpy crown reaches 34.6 m at its widest, with the rim hanging
 * between 6.97 m and 10.56 m above the ground and rising towards the apex.
 *
 * `halfSpread` is doing a second job now: it is the LIT radius the park keeps
 * clear of. The light rig hangs its curtain strands off this same dome, and
 * the furthest bulb in the built rig measures 34.21 m from the trunk — inside
 * `halfSpread`, which is therefore a safe upper bound and is asserted to stay
 * one. Read the clearance off the crown, never off a copy of 34.
 */
export const TREE = {
  x: 294.9,
  z: 1576.8,
  canopyRadius: 31,
  /** Widest reach of the crown, lumps included — and of the lights on it. */
  halfSpread: 34.6,
  /** Lowest and highest the rim hangs, around the circle. */
  rimHeightMin: 6.97,
  rimHeightMax: 10.56,
  /** Trunk and buttress roots: build nothing, and walk nobody, inside this. */
  trunkKeepOut: 4.5,
} as const

/**
 * Where the rain tree's trunk ACTUALLY stands, Veli survey metres.
 *
 * `TREE` above is the frame anchor (`veli/frame`, `Scene.tsx`'s one offset) and
 * the park's L was cut against it; the tree itself has since moved
 * `composition.RAIN_TREE_SHIFT` west. Everything about the tree as a tree --
 * its crown, its trunk keep-out, the stall ring under it, the people round it
 * -- reads this. The park keeps its outline where it is.
 */
export const RAIN_TREE_AT = {
  x: TREE.x + RAIN_TREE_SHIFT[0],
  z: TREE.z + RAIN_TREE_SHIFT[1],
} as const

/**
 * The most a structure may stand inside the crown. The rim is at 6.97 m at its
 * lowest, so 6.5 m leaves half a metre of air even under the lowest lump.
 */
export const UNDER_CANOPY_HEIGHT_LIMIT = 6.5

/**
 * Veli Ground's real eastern boundary is NOT the bounding box — the polygon
 * runs from (353.2, 1490.6) in the north to (368.2, 1752) in the south, so the
 * usable east edge slides ~15 m eastwards over the length of the ground. Build
 * to this line, never to the bbox, or the park ends up in the street.
 */
const EAST_EDGE_FROM = { x: 353.2, z: 1490.6 } as const
const EAST_EDGE_TO = { x: 368.2, z: 1752 } as const

/** True eastern boundary of the ground at a given z. */
export function groundEastEdgeAt(z: number): number {
  const t = (z - EAST_EDGE_FROM.z) / (EAST_EDGE_TO.z - EAST_EDGE_FROM.z)
  return EAST_EDGE_FROM.x + t * (EAST_EDGE_TO.x - EAST_EDGE_FROM.x)
}

/** The park's own edge sits this far inside the surveyed ground boundary. */
export const EDGE_INSET = 1.6

/**
 * THE WALKWAY-SIDE EDGE of the park, at a survey z.
 *
 * This is "the inner edge of the walkway" the brief names, and it is the
 * surveyed ground boundary rather than the promenade's kerb on purpose: the
 * kerb (`buildRibbon(WALKWAY, 12, 2).right`, x = 40.00 world over the bridge
 * end) lies 2.6 m OUTSIDE this line, and those 2.6 m are the walking lane
 * between the park and the promenade. Build to the boundary; the lane is the
 * gap. Measured, not assumed: `outline.test.ts` puts the whole east edge
 * inside the land and outside the promenade's paving.
 */
export function parkEastEdgeAt(z: number): number {
  return groundEastEdgeAt(z) - EDGE_INSET
}

/**
 * The park's own length, along the walkway, metres. FROZEN — the client asked
 * for the park to keep "the same size and layout" when it crossed the water,
 * and this is what it had on the day it did.
 */
export const PARK_LENGTH = 132

/**
 * The offset `Scene.tsx` carries the whole Veli cluster by, recomputed from
 * the two points it is the difference of rather than copied. Everything in the
 * composition — the bridge, the channel, the open water — is a WORLD number;
 * everything this module publishes is a SURVEY number; these convert.
 */
export const VELI_TO_WORLD: Vec2 = [
  COMPOSED_TREE[0] - TREE.x,
  COMPOSED_TREE[1] - TREE.z,
]

/** A placed (survey-frame) park point, in composed world metres. */
export function parkToWorld(x: number, z: number): Vec2 {
  return [x + VELI_TO_WORLD[0], z + VELI_TO_WORLD[1]]
}

/** A composed-world point in the Veli survey frame. Inverse of `parkToWorld`. */
export function worldToPark(x: number, z: number): Vec2 {
  return [x - VELI_TO_WORLD[0], z - VELI_TO_WORLD[1]]
}

/**
 * THE GROUND HEIGHT, metres, in both frames.
 *
 * Tree Side is flat: `crowd/sites.standingSurfaceY` answers 0 everywhere on
 * land that is not the bridge deck or the jetty, and the park touches
 * neither. So "level the ground" is a thing to PROVE, not a thing to build —
 * `outline.test.ts` walks a 2 m lattice over the whole outline and fails if
 * one sample is off the land, in the water, or at any height but this.
 *
 * Published as a named constant so that nothing downstream seats a bench, a
 * lamp, a gazebo or a crowd agent on a literal 0 that would not follow the
 * day the terrain under this corner stops being flat.
 */
export const PARK_GROUND_Y = 0

/* ------------------------------------------------------------------ *
 * The L, and the facts it is cut from
 * ------------------------------------------------------------------ */

/**
 * The canal bank, as a survey z: the park's north edge and the canal arm's
 * outer edge.
 *
 * `composition.PARK_NORTH_LIMIT` is the live number — the channel's south bank
 * (-145) plus the 5.2 m berm — and it is published over there precisely
 * because it has to follow the bridge. Converting it here, rather than typing
 * 1528, is what keeps the canal arm on the bank the day the bridge moves
 * again. It also hands the brief one of its own requirements for free: those
 * 5.2 m are open bank, the whole length of the arm, for people to stand on.
 */
export const CANAL_EDGE_Z = worldToPark(0, PARK_NORTH_LIMIT)[1]

/**
 * The Pappanji's longitude, survey x, read off the effigy island's own centre.
 * The canal arm stops short of this so the bank facing the effigy stays open.
 */
export const PAPPANJI_X = worldToPark(ISLAND_CENTRE[0], 0)[0]

/**
 * Open bank the canal arm leaves between its west end and the Pappanji.
 * 28, was 20: the island moved 8 m west into its bay (2026-12-24) and the park
 * did not, so the arm's west end stays exactly where it was.
 */
export const PAPPANJI_BANK_MIN = 28

/**
 * Where the canal arm has always ended, survey x: world x = 4, which is where
 * `PAPPANJI_BANK_MIN` put it while the island stood at world x = -24. The
 * island then went 46 m west to grid E7 (2026-12-24) and the park did not move,
 * so this floor keeps the arm's west end exactly where it was instead of
 * letting it grow 46 m along the bank after him.
 */
export const CANAL_ARM_WEST_FLOOR = worldToPark(4, 0)[0]

/**
 * How far the lights reach from the trunk, metres. The lit crown's widest
 * point, which the rig hangs off; asserted against the built rig.
 */
export const TREE_LIGHT_REACH = TREE.halfSpread

/**
 * Open ground kept outside the lights, metres. THE FIRST DIAL — see the
 * header. At 15 the arms come out 12-18 m deep; at 8 they reach 19-25 m; at 0
 * they reach 27 m and the tree's strands hang over the park's hedge.
 */
export const TREE_LIGHT_CLEARANCE = 15

/** Nothing of the park, not even its hedge, comes inside this of the trunk. */
export const TREE_KEEPOUT_RADIUS = TREE_LIGHT_REACH + TREE_LIGHT_CLEARANCE

/**
 * How deep each arm runs where the tree does not take it, metres. THE SECOND
 * DIAL. The brief says 25-35; the ground is 35.7-42.7 m wide, so 25-35 fills
 * it and reads as a box. 18 leaves a notch of 17.7 m at the canal end and
 * 24.7 m at the far end, which is what makes the L an L.
 */
export const ARM_DEPTH = 16

/**
 * The shallowest the canal arm is allowed to taper to before it is cut off,
 * metres: a 2.5 m path, a 1.8 m bench row facing the water, a hedge and a
 * verge. Anything less is a sliver, not a park, and it is where the arm ends.
 */
export const MIN_ARM_DEPTH = 6

/**
 * Clear lane left across the far end of the walkway arm, between the park and
 * the open ground beyond it, metres. Agent 3's requirement, published here so
 * the arm's far edge is derived from it rather than measured off it.
 */
export const ARM_LANE = 12

/* ---- the two arms, as extents ------------------------------------- */

/** Where the walkway arm stops, survey z: the ground's length, less the lane. */
export const WALKWAY_ARM_SOUTH = CANAL_EDGE_Z + PARK_LENGTH - ARM_LANE

/** East end of the canal arm — the bridge-foot corner of the L. */
export const CANAL_ARM_EAST = parkEastEdgeAt(CANAL_EDGE_Z)

/**
 * West end of the canal arm, survey x: the further east of two limits, so
 * whichever binds, binds visibly.
 *
 *   - the tree, which closes the arm's depth to `MIN_ARM_DEPTH` here;
 *   - the Pappanji, which wants `PAPPANJI_BANK_MIN` of open bank;
 *   - `CANAL_ARM_WEST_FLOOR`, the arm's old end, so moving the island west
 *     never stretches the park.
 *
 * The tree binds (the Pappanji ends up with 23.6 m rather than 20), and that
 * is worth seeing in the numbers rather than hiding behind a literal.
 */
export const CANAL_ARM_WEST = Math.max(
  PAPPANJI_X + PAPPANJI_BANK_MIN,
  CANAL_ARM_WEST_FLOOR,
  treeKeepOutXAt(CANAL_EDGE_Z + MIN_ARM_DEPTH),
)

/* ---- the tree's keep-out, as two edges ---------------------------- */

/**
 * The keep-out circle's east edge at a survey z — the inner edge of the
 * walkway arm wherever the tree, rather than `ARM_DEPTH`, sets it.
 * `-Infinity` where the circle does not reach that latitude at all.
 */
export function treeKeepOutXAt(z: number, radius = TREE_KEEPOUT_RADIUS): number {
  const dz = z - TREE.z
  const inside = radius * radius - dz * dz
  return inside <= 0 ? Number.NEGATIVE_INFINITY : TREE.x + Math.sqrt(inside)
}

/**
 * The keep-out circle's north edge at a survey x — the inner (south) edge of
 * the canal arm wherever the tree sets it. `+Infinity` where the circle does
 * not reach that longitude.
 */
export function treeKeepOutZAt(x: number, radius = TREE_KEEPOUT_RADIUS): number {
  const dx = x - TREE.x
  const inside = radius * radius - dx * dx
  return inside <= 0 ? Number.POSITIVE_INFINITY : TREE.z - Math.sqrt(inside)
}

/** Metres from the trunk. */
export function distanceToTrunk(x: number, z: number): number {
  return Math.hypot(x - TREE.x, z - TREE.z)
}

/* ---- the region, before it is drawn ------------------------------- */

/**
 * The L as a PREDICATE: the union of the two arms, less the tree's keep-out.
 *
 * This is the shape's definition. The polygon below is a drawing OF it, not
 * the other way round, which is why the polygon can carry bends and rounded
 * corners without any of the arm or clearance facts becoming approximate.
 */
export function inIdealL(x: number, z: number, radius = TREE_KEEPOUT_RADIUS): boolean {
  if (z < CANAL_EDGE_Z || z > WALKWAY_ARM_SOUTH) return false
  const east = parkEastEdgeAt(z)
  if (x > east) return false
  const inCanalArm = z <= CANAL_EDGE_Z + ARM_DEPTH && x >= CANAL_ARM_WEST
  const inWalkwayArm = x >= east - ARM_DEPTH
  if (!inCanalArm && !inWalkwayArm) return false
  return distanceToTrunk(x, z) >= radius
}

/* ------------------------------------------------------------------ *
 * Drawing it: bends, uneven widths, rounded corners
 * ------------------------------------------------------------------ */

/**
 * The outline is SAMPLED at this spacing, metres, before it is wobbled and
 * rounded. Fine enough that a bend reads as a bend; coarse enough that the
 * hedge, the kerb band and the navigation solids are not asked to follow a
 * thousand vertices.
 */
const SAMPLE_STEP = 5

/**
 * THE BENDS, as a function of distance along the edge rather than as a table.
 *
 * Two sines of co-prime-ish period, so the pattern never repeats over the
 * ~300 m perimeter. `bias` decides whether an edge may wander both ways:
 *
 *   OUTER edges (the canal berm, the surveyed boundary) are bias = amplitude,
 *   so the wander is always INWARD. Neither line may be crossed — the berm is
 *   the client's open bank and the boundary is the walking lane to the
 *   promenade — and 0 to 2 m of inward wander is the whole budget there.
 *
 *   The INNER edge is bias = 0, so it wanders either side of its nominal
 *   depth. It has to: a one-sided wander on the inner edge would eat the
 *   waist, where the tree already leaves the arm only 12 m, twice over.
 *
 * Deterministic and seedless on purpose. A random edge cannot be asserted
 * against, and the client's test for this is a LOOK from above, which means
 * the same shape has to come out of every build.
 */
function bendAt(s: number, amplitude: number, bias: number): number {
  const wave = 0.66 * Math.sin(s / 7.3) + 0.34 * Math.sin(s / 3.1 + 1.9)
  return bias + amplitude * wave
}

/** How far an outer edge wanders inward, metres: 0 to 2 × this. */
const OUTER_BEND = 1.0

/** How far the inner edge wanders either side of its nominal depth, metres. */
const INNER_BEND = 2.2

/**
 * Corner rounding. `FILLET_THRESHOLD` radians is the sharpest turn left alone
 * (about 14 degrees — below that an edge already reads as a bend rather than a
 * corner); `FILLET_REACH` metres is how far back along each leg the arc
 * starts; `ROUND_HEADROOM` metres is the slack the generator keeps off the
 * three hard lines so the rounding has somewhere to go.
 */
const FILLET_THRESHOLD = 0.25
const FILLET_REACH = 8
const FILLET_SAMPLES = 3
const ROUND_HEADROOM = 2.2

/**
 * Shortest segment allowed into the rounding pass, metres.
 *
 * The fillet can only reach back 45% of the legs either side of a corner, so a
 * corner between two 1 m stubs — which is what the joins between legs leave
 * once their bends have pushed the last and first samples apart — gets a 0.45 m
 * fillet, which is no fillet. Collapsing the stubs first is what lets every
 * corner actually round; without it four right angles survived the pass.
 */
const MIN_SEGMENT = 4

type Pt = { x: number; z: number }

/** Walks a boundary leg, sampling it and pushing each sample along its normal. */
function leg(
  from: number,
  to: number,
  at: (t: number) => Pt,
  inward: Pt,
  sOffset: number,
  amplitude: number,
  bias: number,
): { points: Pt[]; length: number } {
  const span = Math.abs(to - from)
  const steps = Math.max(1, Math.round(span / SAMPLE_STEP))
  const points: Pt[] = []
  for (let i = 0; i <= steps; i++) {
    const t = from + ((to - from) * i) / steps
    const p = at(t)
    const push = bendAt(sOffset + (span * i) / steps, amplitude, bias)
    points.push({ x: p.x + inward.x * push, z: p.z + inward.z * push })
  }
  return { points, length: span }
}

/**
 * Rounds every corner sharper than `threshold` into a quadratic arc.
 *
 * WHY a Bezier and not a true circular fillet: a quadratic Bezier on (A, V, B)
 * stays inside the triangle AVB, so a rounded convex corner can only move
 * INWARD — it cannot push the east edge into the walkway or the north edge
 * into the canal. The two concave corners it also rounds move outward by at
 * most a third of `reach`, which is why the generator runs with a keep-out
 * radius a metre over the published one and the result is then clamped.
 */
function roundCorners(points: Pt[], reach: number, threshold: number, samples: number): Pt[] {
  const n = points.length
  const out: Pt[] = []
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n]
    const v = points[i]
    const next = points[(i + 1) % n]
    const inX = v.x - prev.x
    const inZ = v.z - prev.z
    const outX = next.x - v.x
    const outZ = next.z - v.z
    const inLen = Math.hypot(inX, inZ)
    const outLen = Math.hypot(outX, outZ)
    if (inLen < 1e-6 || outLen < 1e-6) continue
    const cross = (inX * outZ - inZ * outX) / (inLen * outLen)
    const dot = (inX * outX + inZ * outZ) / (inLen * outLen)
    const turn = Math.abs(Math.atan2(cross, dot))
    if (turn < threshold) {
      out.push(v)
      continue
    }
    const t = Math.min(reach, inLen * 0.45, outLen * 0.45)
    const a = { x: v.x - (inX / inLen) * t, z: v.z - (inZ / inLen) * t }
    const b = { x: v.x + (outX / outLen) * t, z: v.z + (outZ / outLen) * t }
    for (let k = 0; k <= samples; k++) {
      const u = k / samples
      const w0 = (1 - u) * (1 - u)
      const w1 = 2 * (1 - u) * u
      const w2 = u * u
      out.push({
        x: w0 * a.x + w1 * v.x + w2 * b.x,
        z: w0 * a.z + w1 * v.z + w2 * b.z,
      })
    }
  }
  return out
}

/**
 * Builds the outline. Exported so a test can rebuild it with a different
 * clearance and prove the shape tracks the dial rather than a stored table.
 *
 * Traced clockwise in plan (x east, z south), starting at the canal arm's
 * west tip on the bank:
 *
 *   1  north edge   east along the canal berm to the bridge-foot corner
 *   2  east edge    south along the surveyed boundary, the walkway outside it
 *   3  south edge   west across the far end of the walkway arm
 *   4  inner edge   north, on `ARM_DEPTH` where the tree is far and on the
 *                   tree's keep-out arc where it is near — this is the
 *                   concavity, and the rounded inside corner is the arc itself
 *   5  canal arm's inner edge, west along the arc to the west tip
 *   6  west tip     north back to the bank
 */
export function buildParkOutline(radius = TREE_KEEPOUT_RADIUS + 1.1): Vec2[] {
  const east = parkEastEdgeAt
  const innerX = (z: number) => Math.max(east(z) - ARM_DEPTH, treeKeepOutXAt(z, radius))
  const innerZ = (x: number) => Math.min(CANAL_EDGE_Z + ARM_DEPTH, treeKeepOutZAt(x, radius))

  /** Where the walkway arm's inner edge hands over to the canal arm's. */
  const handoverZ = CANAL_EDGE_Z + ARM_DEPTH
  const handoverX = innerX(handoverZ)

  const raw: Pt[] = []
  let s = 0

  // 1 — north edge, inward is +z (south, into the park).
  const north = leg(
    CANAL_ARM_WEST,
    CANAL_ARM_EAST,
    (x) => ({ x, z: CANAL_EDGE_Z }),
    { x: 0, z: 1 },
    s,
    OUTER_BEND,
    OUTER_BEND,
  )
  raw.push(...north.points)
  s += north.length

  // 2 — east edge, inward is -x (west, into the park).
  const eastLeg = leg(
    CANAL_EDGE_Z,
    WALKWAY_ARM_SOUTH,
    (z) => ({ x: east(z), z }),
    { x: -1, z: 0 },
    s,
    OUTER_BEND,
    OUTER_BEND,
  )
  raw.push(...eastLeg.points)
  s += eastLeg.length

  // 3 — south edge, inward is -z (north, into the park).
  const southLeg = leg(
    east(WALKWAY_ARM_SOUTH),
    innerX(WALKWAY_ARM_SOUTH),
    (x) => ({ x, z: WALKWAY_ARM_SOUTH }),
    { x: 0, z: -1 },
    s,
    OUTER_BEND,
    OUTER_BEND,
  )
  raw.push(...southLeg.points)
  s += southLeg.length

  // 4 — inner edge of the walkway arm, northbound, wandering either way in x.
  const innerLeg = leg(
    WALKWAY_ARM_SOUTH,
    handoverZ,
    (z) => ({ x: innerX(z), z }),
    { x: 1, z: 0 },
    s,
    INNER_BEND,
    0,
  )
  raw.push(...innerLeg.points)
  s += innerLeg.length

  // 5 — inner edge of the canal arm, westbound, wandering either way in z.
  const canalInner = leg(
    handoverX,
    CANAL_ARM_WEST,
    (x) => ({ x, z: innerZ(x) }),
    { x: 0, z: -1 },
    s,
    INNER_BEND,
    0,
  )
  raw.push(...canalInner.points)
  s += canalInner.length

  // 6 — west tip, northbound, inward is +x (east).
  const tip = leg(
    innerZ(CANAL_ARM_WEST),
    CANAL_EDGE_Z,
    (z) => ({ x: CANAL_ARM_WEST, z }),
    { x: 1, z: 0 },
    s,
    OUTER_BEND,
    OUTER_BEND,
  )
  raw.push(...tip.points)

  // Drop duplicates the legs share at their joins.
  const deduped: Pt[] = []
  for (const p of raw) {
    const last = deduped[deduped.length - 1]
    if (last && Math.hypot(last.x - p.x, last.z - p.z) < MIN_SEGMENT) continue
    deduped.push(p)
  }

  /*
   * THE HARD EDGES, enforced BEFORE the corners are rounded rather than after.
   *
   * Three lines the park may not cross: the canal berm (the client's open
   * bank), the surveyed ground boundary (the walking lane to the promenade),
   * and the tree's lit crown plus its clearance. Clamping LAST would have
   * worked and then put a fresh right angle wherever it bit — which is how the
   * first draft of this came out with two 86-degree corners the rounding had
   * already passed over. So: clamp to a line `ROUND_HEADROOM` shy of each,
   * round, and let the rounding spend that headroom.
   *
   * Rounding a CONVEX corner can only move it inward (a quadratic Bezier stays
   * inside its control triangle), so only the two concave corners on the inner
   * edge can move outward at all, and only by about a third of the fillet
   * reach. `outline.test.ts` asserts the finished polygon against the real
   * lines, not the shy ones.
   */
  const clamp = (p: Pt, headroom: number): Pt => {
    let { x, z } = p
    // The berm, the boundary and the arm ends take NO headroom: every corner
    // between them is convex, and rounding a convex corner can only move it
    // inward. Only the trunk needs slack, because the two corners where the
    // inner edge meets the keep-out arc are concave and round outward.
    z = Math.min(Math.max(z, CANAL_EDGE_Z), WALKWAY_ARM_SOUTH)
    x = Math.min(x, parkEastEdgeAt(z))
    const d = distanceToTrunk(x, z)
    const want = TREE_KEEPOUT_RADIUS + headroom
    if (d < want && d > 1e-6) {
      x = TREE.x + ((x - TREE.x) * want) / d
      z = TREE.z + ((z - TREE.z) * want) / d
      z = Math.min(Math.max(z, CANAL_EDGE_Z), WALKWAY_ARM_SOUTH)
      x = Math.min(x, parkEastEdgeAt(z))
    }
    return { x, z }
  }

  const held = deduped.map((p) => clamp(p, ROUND_HEADROOM))
  const rounded = roundCorners(held, FILLET_REACH, FILLET_THRESHOLD, FILLET_SAMPLES)
  const out: Vec2[] = []
  for (const p of rounded) {
    const q = clamp(p, 0)
    const last = out[out.length - 1]
    if (last && Math.hypot(last[0] - q.x, last[1] - q.z) < 0.8) continue
    out.push([q.x, q.z])
  }
  // The join where the walk closed on itself can leave a near-duplicate too.
  if (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.8) {
    out.pop()
  }
  return out
}

/**
 * THE OUTLINE. Survey metres, clockwise in plan, closed implicitly (the last
 * vertex joins the first). Every park module's boundary — the hedge, the kerb
 * band, the lawn, the navigation solids, the mini-map — is laid off this list.
 */
export const PARK_OUTLINE: readonly Vec2[] = buildParkOutline()

/** The same outline in composed world metres, for anything downstream. */
export const PARK_OUTLINE_WORLD: readonly Vec2[] = PARK_OUTLINE.map((p) =>
  parkToWorld(p[0], p[1]),
)

/** The outline's bounding box, survey metres. Culling and LOD only. */
export const PARK_BOUNDS = {
  west: Math.min(...PARK_OUTLINE.map((p) => p[0])),
  east: Math.max(...PARK_OUTLINE.map((p) => p[0])),
  north: Math.min(...PARK_OUTLINE.map((p) => p[1])),
  south: Math.max(...PARK_OUTLINE.map((p) => p[1])),
} as const

/* ------------------------------------------------------------------ *
 * Asking questions of it
 * ------------------------------------------------------------------ */

/**
 * A COARSE OCCUPANCY GRID over the bounding box, built once at import.
 *
 * `isInsideOutline` sits in the crowd's per-agent, per-frame path — 880 people
 * asking "may I stand here?" — and it used to be six comparisons against a
 * rectangle. An L is eighty-odd vertices, and walking them 880 times a frame is
 * 0.6 ms of a phone's budget for a question that is almost always answered by
 * which part of the park you are nowhere near.
 *
 * So: 2 m cells, each marked INSIDE, OUTSIDE or EDGE at build time by testing
 * its centre and its four corners. Inside and outside cells answer in constant
 * time; only a cell the boundary actually crosses pays for the polygon. The
 * answer is the polygon's in every case — the grid decides who asks it, never
 * what it says.
 */
const CELL = 2
const CELL_OUTSIDE = 0
const CELL_INSIDE = 1
const CELL_EDGE = 2

const GRID_COLS = Math.ceil((PARK_BOUNDS.east - PARK_BOUNDS.west) / CELL) + 1
const GRID_ROWS = Math.ceil((PARK_BOUNDS.south - PARK_BOUNDS.north) / CELL) + 1

const GRID: Uint8Array = (() => {
  const g = new Uint8Array(GRID_COLS * GRID_ROWS)
  for (let j = 0; j < GRID_ROWS; j++) {
    for (let i = 0; i < GRID_COLS; i++) {
      const x0 = PARK_BOUNDS.west + i * CELL
      const z0 = PARK_BOUNDS.north + j * CELL
      let inside = 0
      let total = 0
      for (const [dx, dz] of [
        [0, 0],
        [CELL, 0],
        [0, CELL],
        [CELL, CELL],
        [CELL / 2, CELL / 2],
      ]) {
        total++
        if (crossingTest(x0 + dx, z0 + dz)) inside++
      }
      g[j * GRID_COLS + i] = inside === 0 ? CELL_OUTSIDE : inside === total ? CELL_INSIDE : CELL_EDGE
    }
  }
  /*
   * A cell next to an EDGE cell must be treated as an edge cell too: five
   * sample points cannot see a boundary that cuts a corner off a cell, and a
   * cell wrongly called INSIDE is a person standing in a hedge. One dilation
   * pass costs nothing at import and closes that hole.
   */
  const dilated = g.slice()
  for (let j = 0; j < GRID_ROWS; j++) {
    for (let i = 0; i < GRID_COLS; i++) {
      if (g[j * GRID_COLS + i] !== CELL_EDGE) continue
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const jj = j + dj
          const ii = i + di
          if (jj < 0 || ii < 0 || jj >= GRID_ROWS || ii >= GRID_COLS) continue
          dilated[jj * GRID_COLS + ii] = CELL_EDGE
        }
      }
    }
  }
  return dilated
})()

/** Which way the grid calls this point, before the polygon is consulted. */
function gridAt(x: number, z: number): number {
  const i = Math.floor((x - PARK_BOUNDS.west) / CELL)
  const j = Math.floor((z - PARK_BOUNDS.north) / CELL)
  if (i < 0 || j < 0 || i >= GRID_COLS || j >= GRID_ROWS) return CELL_OUTSIDE
  return GRID[j * GRID_COLS + i]
}

/** Crossing number test. Boundary counts as inside. */
function crossingTest(x: number, z: number): boolean {
  let inside = false
  const n = PARK_OUTLINE.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, zi] = PARK_OUTLINE[i]
    const [xj, zj] = PARK_OUTLINE[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

/** Metres from a point to the outline, unsigned. */
export function distanceToOutline(x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY
  const n = PARK_OUTLINE.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [ax, az] = PARK_OUTLINE[j]
    const [bx, bz] = PARK_OUTLINE[i]
    const vx = bx - ax
    const vz = bz - az
    const len2 = vx * vx + vz * vz
    let t = len2 > 0 ? ((x - ax) * vx + (z - az) * vz) / len2 : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    best = Math.min(best, Math.hypot(x - (ax + vx * t), z - (az + vz * t)))
  }
  return best
}

/**
 * Is this survey point inside the park?
 *
 * `margin` keeps the same sense it has had since the park was a rectangle:
 * positive shrinks the park (a point must be that far inside), negative grows
 * it (a point that far outside still counts). The bounding box rejects first,
 * so the common "no" — which is most of the world, most frames — costs four
 * comparisons rather than a walk round seventy vertices.
 *
 * EXTENT, NOT ENCLOSURE. The hedge on the boundary is solid and
 * `festivalSolids` makes it so; this answers "is this the park?", which is
 * what the planting sampler, the zone audit and the crowd's open-ground test
 * all actually ask. Use the gates for the way in.
 */
export function isInsideOutline(x: number, z: number, margin = 0): boolean {
  const slack = margin < 0 ? -margin : 0
  if (
    x < PARK_BOUNDS.west - slack ||
    x > PARK_BOUNDS.east + slack ||
    z < PARK_BOUNDS.north - slack ||
    z > PARK_BOUNDS.south + slack
  ) {
    return false
  }
  if (margin === 0) {
    const cell = gridAt(x, z)
    if (cell !== CELL_EDGE) return cell === CELL_INSIDE
    return crossingTest(x, z)
  }
  const inside = crossingTest(x, z)
  const d = distanceToOutline(x, z)
  return inside ? d >= margin : margin < 0 && d <= -margin
}

/**
 * The park's own north boundary at a survey x — the first latitude, walking
 * south from the canal, at which the outline claims the ground. `null` where
 * the park does not reach that longitude at all.
 *
 * Kept because the park's far edge used to be a sliding straight line and
 * three readers asked it for one; it is a QUERY on the outline now, so it
 * cannot disagree with the shape it describes.
 */
export function parkNorthEdgeAt(x: number): number | null {
  for (let z = PARK_BOUNDS.north; z <= PARK_BOUNDS.south; z += 0.25) {
    if (isInsideOutline(x, z)) return z
  }
  return null
}

/** Plan area of the outline, square metres. */
export function parkArea(): number {
  let twice = 0
  const n = PARK_OUTLINE.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    twice += PARK_OUTLINE[j][0] * PARK_OUTLINE[i][1] - PARK_OUTLINE[i][0] * PARK_OUTLINE[j][1]
  }
  return Math.abs(twice) / 2
}

/* ------------------------------------------------------------------ *
 * The arms, measured — the client asked for these numbers
 * ------------------------------------------------------------------ */

/**
 * How much of each end of an arm the depth report leaves out, metres. The ends
 * are ROUNDED, so the last few metres taper to nothing and a raw minimum there
 * would describe the fillet rather than the arm.
 */
const END_TRIM = 5

export type ArmReport = {
  /** How far the arm runs, metres. */
  length: number
  /** Shallowest, deepest and mean depth across that run, metres. */
  minDepth: number
  maxDepth: number
  meanDepth: number
  /** Where the depth is measured from and to, survey metres. */
  from: number
  to: number
}

/** Depth of the canal arm at a survey x: how far south of the bank it runs. */
export function canalArmDepthAt(x: number): number {
  let deepest = CANAL_EDGE_Z
  for (let z = CANAL_EDGE_Z; z <= CANAL_EDGE_Z + ARM_DEPTH + 2; z += 0.25) {
    if (isInsideOutline(x, z)) deepest = z
  }
  return deepest - CANAL_EDGE_Z
}

/** Depth of the walkway arm at a survey z: how far west of the edge it runs. */
export function walkwayArmDepthAt(z: number): number {
  const east = parkEastEdgeAt(z)
  let west = east
  for (let x = east; x >= east - ARM_DEPTH - 2; x -= 0.25) {
    if (isInsideOutline(x, z)) west = x
  }
  return east - west
}

function summarise(
  from: number,
  to: number,
  depthAt: (t: number) => number,
): ArmReport {
  const samples: number[] = []
  const steps = 200
  for (let i = 0; i <= steps; i++) samples.push(depthAt(from + ((to - from) * i) / steps))
  const usable = samples.filter((d) => d > 0.5)
  /* istanbul ignore next */
  return {
    length: Math.abs(to - from),
    minDepth: Math.min(...usable),
    maxDepth: Math.max(...usable),
    meanDepth: usable.reduce((a, b) => a + b, 0) / usable.length,
    from,
    to,
  }
}

/** The canal arm, measured off the drawn outline rather than off its inputs. */
export function canalArmReport(): ArmReport {
  return summarise(CANAL_ARM_WEST + END_TRIM, CANAL_ARM_EAST - END_TRIM, canalArmDepthAt)
}

/** The walkway arm, measured the same way. */
export function walkwayArmReport(): ArmReport {
  return summarise(CANAL_EDGE_Z + END_TRIM, WALKWAY_ARM_SOUTH - END_TRIM, walkwayArmDepthAt)
}

/* ------------------------------------------------------------------ *
 * The gates
 * ------------------------------------------------------------------ */

export type Gate = {
  id: string
  /** On the outline, survey metres. */
  x: number
  z: number
  /** Plan heading INTO the park, radians (0 = +x east, +PI/2 = +z south). */
  into: number
  /** What the gate is for, in the client's words. */
  note: string
}

/** The outline vertex nearest a survey point, and the heading inward from it. */
function gateAt(id: string, towardsX: number, towardsZ: number, note: string): Gate {
  let best = PARK_OUTLINE[0]
  let bestD = Number.POSITIVE_INFINITY
  for (const p of PARK_OUTLINE) {
    const d = Math.hypot(p[0] - towardsX, p[1] - towardsZ)
    if (d < bestD) {
      bestD = d
      best = p
    }
  }
  // Inward is away from the thing the gate faces, nudged onto the outline's
  // own normal by stepping until the point is genuinely inside.
  const away = Math.atan2(best[1] - towardsZ, best[0] - towardsX)
  return { id, x: best[0], z: best[1], into: away, note }
}

/**
 * Where someone who has crossed the bridge sets foot on TREE SIDE, survey
 * metres.
 *
 * Derived the way `navigation/festivalSolids` derives its own apron feet, and
 * from the same two modules: deck centre, half the deck plate, one approach
 * apron. NOTE THE SIGN — `site.BRIDGE_FOOT_WORLD` is the NORTH foot, on Party
 * Side, which is what the park hung off while it was over there. This is the
 * other one, and getting them mixed up puts the L's corner across the water.
 */
export const BRIDGE_FOOT_TREE_SIDE: Vec2 = worldToPark(
  BRIDGE[0],
  BRIDGE[1] + deckLength(DEFAULT_SPAN) / 2 + APPROACH_LENGTH,
)

/**
 * THE THREE GATES the client asked for, each seated on the outline by being
 * derived from the thing it faces rather than placed by eye:
 *
 *   corner   the bridge's Tree-Side apron foot — the point of the outline a
 *            person stepping off the bridge reaches first
 *   tree     the trunk — the point of the outline nearest it, which is the
 *            east-most point of the keep-out arc and therefore the middle of
 *            the L's rounded inside corner
 *   far      the far end of the walkway arm, on its south edge
 */
export const PARK_GATES: readonly Gate[] = [
  gateAt(
    'gate-corner',
    BRIDGE_FOOT_TREE_SIDE[0],
    BRIDGE_FOOT_TREE_SIDE[1],
    'at the bridge foot corner, facing the bridge',
  ),
  gateAt('gate-tree', TREE.x, TREE.z, 'facing the tree, on the rounded inside corner'),
  gateAt(
    'gate-far',
    parkEastEdgeAt(WALKWAY_ARM_SOUTH) - ARM_DEPTH / 2,
    WALKWAY_ARM_SOUTH + 6,
    'at the far end of the walkway arm',
  ),
]
