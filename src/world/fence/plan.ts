/**
 * THE BOUNDARY FENCE, in plan: where every post stands, where the gates are,
 * and what is inside.
 *
 * The client asked for "wooden fencing round a large area that includes
 * everything -- a boundary fence round each of the two lands, separately", not
 * a neat rectangle but something that feels like a real fence somebody put up
 * by hand, and big for now so it can be pulled in later.
 *
 * THE TWO LANDS are the two banks of the canal, which cuts the ground right
 * across from the east to just past the fence's west run
 * (`composition.CHANNEL`, from `CANAL_WEST_END`):
 *
 *   treeSide   down-frame (south) of the canal: the rain tree, the stalls, the
 *              park and maidan, the palm promenade and the jetty. Spawn is
 *              here.
 *   partySide  up-frame (north) of the canal: the bridge's far landing, the
 *              DJ stage with its dance floor, and the main stage west of it.
 *
 * The Pappanji's soil island stands IN the canal and is neither; it is left out.
 *
 * WHAT THE FENCE RUNS ALONG. Each land is closed on two sides by water already
 * -- the canal, and the backwaters behind the promenade's sea wall (Tree Side)
 * or the open water east of the DJ (Party Side). Those edges have their own
 * railing and shore, and they are where people stand to watch the Pappanji and
 * the boats, so the fence does not double them. It runs round the two DRY sides
 * of each land, a few metres inside the land's guaranteed ground, and ends a
 * hand's width from the water at both ends; the water closes the loop. So the
 * bridge landings and the jetty sit inside their land with nothing to pass
 * through.
 *
 * TREE SIDE HAS ONE DRY SIDE NOW, not two (2026-12-24). Its empty south end
 * was cut away and the promenade turned the corner to run along the new south
 * shore, so its fence is the west run alone, canal to frontage water, and
 * there is no gate: the old one stood where the promenade ran out to the
 * south, and the promenade no longer runs out anywhere.
 *
 * SIZE IS ONE NUMBER PER SIDE: `FENCE_SIZE` below, metres in from the edge of
 * the guaranteed land (`city/extent.LAND_CORE`). Raise a number and that side
 * of the fence moves in; `navigation/festivalSolids.PLAY_BOUNDS` follows it out
 * but never in past where it was before the fence existed, and
 * `tests/unit/fence.test.ts` re-checks that nothing ends up on the wrong side.
 *
 * DETERMINISTIC. Every wobble comes from `createRng(FENCE_SEED)`, so the fence
 * is the same on every machine, in every test and for every player in a room.
 *
 * FRAME: world metres, +x east, +z south, y = 0 at ground. No React, no three.
 */

import { LAND_CORE } from '../city/extent'
import { createRng } from '../layout'
import {
  CHANNEL,
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
  OPEN_WATER,
  WALKWAY,
} from '../marine/composition'
import type { Solid } from '../navigation/festivalSolids'

export type Vec2 = readonly [number, number]

export type FenceLandId = 'treeSide' | 'partySide'

/* ---------------------------------------------------------------- size --- */

/**
 * HOW BIG THE FENCE IS. Metres in from the edge of the guaranteed land
 * (`LAND_CORE`, every festival footprint plus 16 m) on each fenced side.
 *
 * THIS IS THE KNOB. Bigger numbers pull that side in. At these values the fence
 * stands 10-16 m inside the shoreline -- "big, near the inside of each land's
 * edge", as asked -- and the wobble below can move any stretch up to
 * `WOBBLE_IN` further in or `WOBBLE_OUT` further out.
 *
 * Things the fence must stay outside of if these grow (`fence.test.ts` fails
 * if it does not): on Tree Side's west, the two club effigies at x = -100/-98
 * (an inset of about 20 starts to reach them); on Party Side's north, the
 * back of the DJ rig at z = -228 (about 10).
 */
export const FENCE_SIZE: Readonly<Record<FenceLandId, { readonly west: number; readonly end: number | null }>> = {
  /**
   * `end` is null: Tree Side has NO south run any more. The owner cut the empty
   * south end of the land and the promenade now turns the corner along the new
   * south shore (`composition.WALKWAY`'s south frontage), so that side is
   * water like the east. The west run comes straight down from the canal to
   * the frontage's water, 12.5 m west of the frontage's end, and the water
   * closes the loop on three sides. No gate: there is no longer a promenade
   * running out of the land to the south for one to line up with.
   */
  treeSide: { west: 3.5, end: null },
  /** `end` is the NORTH side here, behind the DJ stage. */
  partySide: { west: 3.5, end: 3.5 },
}

/** Seed for every irregularity in the fence. Change it for a different hand. */
export const FENCE_SEED = 0x0fe9ce

/** Furthest a stretch of fence wanders IN from its line, metres. */
const WOBBLE_IN = 4
/** Furthest a stretch wanders OUT, metres. Kept small so it stays on land. */
const WOBBLE_OUT = 1.5
/** Distance between the bends in a run, metres (min, max). */
const BEND_SPACING: Vec2 = [13, 24]
/** Post spacing, metres (target, jitter). */
const POST_SPACING = 2.6
const POST_JITTER = 0.18
/** How far the end post stands back from the water, metres. */
export const END_GAP = 0.35

/* ------------------------------------------------------------ the look --- */

/** Dimensions shared by the renderer and the collision. Metres. */
export const FENCE_DIMENSIONS = {
  /** Square section of an ordinary post. */
  postWidth: 0.11,
  /** Mean post height above the ground; each varies a little. */
  postHeight: 1.26,
  /** Gate posts: taller and heavier, so the opening reads from a distance. */
  gatePostWidth: 0.2,
  gatePostHeight: 2.15,
  /** Clear opening between the two gate posts. */
  gateWidth: 4.4,
  /** Horizontal boards per bay, at these heights (board centre). */
  boardHeights: [0.34, 0.7, 1.06] as readonly number[],
  boardDepth: 0.14,
  boardThickness: 0.032,
  /** Half thickness of the solid the player meets. Posts plus boards. */
  collisionRadius: 0.11,
} as const

/* ----------------------------------------------------------- the water --- */

/** Crossing test against a closed ring. */
function inRing(ring: readonly Vec2[], x: number, z: number): boolean {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

/**
 * Is the composed water here -- the backwaters or the canal?
 *
 * The same two rings `festivalSolids.WATER_RINGS` publishes, read straight from
 * the composition: this module is imported BY festivalSolids and cannot import
 * it back without a load-order cycle.
 */
export function overWater(x: number, z: number): boolean {
  return inRing(OPEN_WATER, x, z) || inRing(CHANNEL, x, z)
}

/** Walk from `p` along `d` until the water; returns the first wet point. */
function marchToWater(p: Vec2, d: Vec2, limit = 600): Vec2 {
  const step = 0.05
  for (let s = 0; s <= limit; s += step) {
    const x = p[0] + d[0] * s
    const z = p[1] + d[1] * s
    if (overWater(x, z)) return [x, z]
  }
  throw new Error(`fence/plan: no water within ${limit} m of (${p[0]}, ${p[1]}) -- a fence end has nothing to meet`)
}

/* ------------------------------------------------------------ the plan --- */

export type FencePost = {
  readonly x: number
  readonly z: number
  /** A gate post: taller and heavier, and the edge of an opening. */
  readonly gate: boolean
}

export type FenceGate = {
  /** What the opening is for. */
  readonly id: string
  /** The two gate posts, as indices into `posts`. The gap between is open. */
  readonly a: number
  readonly b: number
  readonly centre: Vec2
  /** The walkable thing the gate lines up with. */
  readonly connection: Vec2
}

export type FenceLand = {
  readonly id: FenceLandId
  /** Posts in order along the fence, from the canal end to the far water end. */
  readonly posts: readonly FencePost[]
  /** `open[i]` is true when the gap between post i and i+1 is a gateway. */
  readonly open: readonly boolean[]
  readonly gates: readonly FenceGate[]
  /**
   * Unit direction INTO the land at each post (averaged over its two bays).
   * The boards are nailed on this face, the side the crowd leans on.
   */
  readonly inward: readonly Vec2[]
  /**
   * Beyond each end post, the point the fence's collision reaches to: just past
   * the water's edge, so no body can squeeze round the end.
   */
  readonly endReach: readonly [Vec2, Vec2]
  /**
   * The area the fence encloses, as a closed ring: the fence itself, then out
   * across the water and back. The parts of it over water are not land; test
   * dry points against it, as `insideFence` does.
   */
  readonly enclosure: readonly Vec2[]
}

type Leg = {
  /** Where this run would meet the corner if there were no chamfer. */
  corner: Vec2
  /** Unit direction from the corner out along the run, towards the water. */
  out: Vec2
  /** Unit normal pointing into the land. */
  inward: Vec2
}

const add = (a: Vec2, b: Vec2, k = 1): Vec2 => [a[0] + b[0] * k, a[1] + b[1] * k]
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]]
const lenOf = (a: Vec2): number => Math.hypot(a[0], a[1])
const unit = (a: Vec2): Vec2 => {
  const l = lenOf(a) || 1
  return [a[0] / l, a[1] / l]
}

/**
 * One run of fence from the corner out to the water, as bend points.
 *
 * Starts at the chamfer's end (`start` metres from the ideal corner) on the
 * line itself, then steps out in irregular strides, each bend wandering in or
 * out of the line by a random walk -- a hand-laid fence drifts, it does not
 * zig-zag. Once or twice a run it JOGS: a short step sideways, the kind of
 * kink a fence gets where two crews met. It stops one stride short of the
 * water and the last point is found by walking on to the water's edge.
 */
function runToWater(leg: Leg, start: number, rng: () => number): Vec2[] {
  const origin = add(leg.corner, leg.out, start)
  const pts: Vec2[] = [origin]
  // The run's whole length, so it can BOW: one long, shallow belly over the
  // full run (in or out, chosen per run) under the bend-to-bend drift. Long
  // fences sag off their line like this; a straight one looks surveyed.
  const span = lenOf(sub(marchToWater(origin, leg.out), origin))
  const belly = -WOBBLE_OUT * 0.6 + rng() * (WOBBLE_IN * 0.75 + WOBBLE_OUT * 0.6)
  const clamp = (o: number) => Math.max(-WOBBLE_OUT, Math.min(WOBBLE_IN, o))
  const bow = (s: number) => belly * Math.sin(Math.PI * Math.min(1, (s - start) / span))
  let s = start
  let drift = 0
  let jogs = 0
  for (;;) {
    const stride = BEND_SPACING[0] + rng() * (BEND_SPACING[1] - BEND_SPACING[0])
    const nextS = s + stride
    const nextDrift = Math.max(-2, Math.min(2, drift + (rng() * 2 - 1) * 1.6))
    const p = add(add(leg.corner, leg.out, nextS), leg.inward, clamp(nextDrift + bow(nextS)))
    // Stop the bends a full stride short of the water: the last stretch is
    // walked out straight so the end meets the shore head on.
    const ahead = add(p, leg.out, BEND_SPACING[1])
    if (overWater(p[0], p[1]) || overWater(ahead[0], ahead[1])) break
    if (jogs < 2 && rng() < 0.3) {
      // The jog: 2-3 m along, 1.2-2 m across.
      const across = (rng() < 0.5 ? -1 : 1) * (1.2 + rng() * 0.8)
      const jogS = nextS + 2 + rng()
      const jogged = Math.max(-2.5, Math.min(2.5, nextDrift + across))
      pts.push(p)
      pts.push(add(add(leg.corner, leg.out, jogS), leg.inward, clamp(jogged + bow(jogS))))
      s = jogS
      drift = jogged
      jogs += 1
      continue
    }
    pts.push(p)
    s = nextS
    drift = nextDrift
  }
  const last = pts[pts.length - 1]
  const wet = marchToWater(last, leg.out)
  pts.push(add(wet, leg.out, -END_GAP))
  return pts
}

/**
 * The rounded, lopsided corner between two runs: a quadratic curve from the end
 * of one chamfer to the other with the ideal corner as its control point, so it
 * is a bend and not a mitre. The two chamfers are drawn independently, which is
 * what keeps it from looking set out with a compass.
 */
function corner(a: Leg, b: Leg, ca: number, cb: number, rng: () => number): Vec2[] {
  const p0 = add(a.corner, a.out, ca)
  const p2 = add(b.corner, b.out, cb)
  const c = a.corner
  const pts: Vec2[] = []
  for (const t0 of [0.3, 0.55, 0.78]) {
    const t = t0 + (rng() - 0.5) * 0.08
    const u = 1 - t
    pts.push([
      u * u * p0[0] + 2 * u * t * c[0] + t * t * p2[0],
      u * u * p0[1] + 2 * u * t * c[1] + t * t * p2[1],
    ])
  }
  return pts
}

/** Arc length along a polyline to each vertex. */
function arcLengths(pts: readonly Vec2[]): number[] {
  const s = [0]
  for (let i = 1; i < pts.length; i += 1) s.push(s[i - 1] + lenOf(sub(pts[i], pts[i - 1])))
  return s
}

function pointAt(pts: readonly Vec2[], s: readonly number[], at: number): Vec2 {
  for (let i = 1; i < pts.length; i += 1) {
    if (at <= s[i] || i === pts.length - 1) {
      const t = (at - s[i - 1]) / (s[i] - s[i - 1] || 1)
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]
    }
  }
  return pts[pts.length - 1]
}

/** Arc length of the point on the polyline nearest `p`. */
function project(pts: readonly Vec2[], s: readonly number[], p: Vec2): number {
  let best = Infinity
  let bestS = 0
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1]
    const e = sub(pts[i], a)
    const l2 = e[0] * e[0] + e[1] * e[1]
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1]) / (l2 || 1)))
    const d = Math.hypot(a[0] + e[0] * t - p[0], a[1] + e[1] * t - p[1])
    if (d < best) {
      best = d
      bestS = s[i - 1] + t * Math.sqrt(l2)
    }
  }
  return bestS
}

type GateSpec = { id: string; connection: Vec2 }

/**
 * Bend points -> posts. Every bend gets a post (that is what keeps the jogs and
 * the corner from being smoothed away); the straight between two bends is
 * divided evenly at about `POST_SPACING` with a little jitter, as a crew pacing
 * it out would. Gates are cut in afterwards: the opening is cleared of posts
 * and a gate post stands at each side of it.
 */
function plant(bends: readonly Vec2[], gates: readonly GateSpec[], rng: () => number) {
  const s = arcLengths(bends)
  const total = s[s.length - 1]

  type Station = { at: number; gate: boolean }
  let stations: Station[] = []
  for (let i = 0; i < bends.length; i += 1) {
    stations.push({ at: s[i], gate: false })
    if (i === bends.length - 1) break
    const span = s[i + 1] - s[i]
    const n = Math.max(1, Math.round(span / POST_SPACING))
    for (let k = 1; k < n; k += 1) {
      const jitter = (rng() * 2 - 1) * POST_JITTER * (span / n / POST_SPACING)
      stations.push({ at: s[i] + (span * k) / n + jitter, gate: false })
    }
  }

  const cuts: { id: string; from: number; to: number; connection: Vec2 }[] = []
  for (const gate of gates) {
    const centre = project(bends, s, gate.connection)
    const half = FENCE_DIMENSIONS.gateWidth / 2 + FENCE_DIMENSIONS.gatePostWidth / 2
    const from = Math.max(1, centre - half)
    const to = Math.min(total - 1, centre + half)
    stations = stations.filter((st) => st.at < from - 1.2 || st.at > to + 1.2)
    stations.push({ at: from, gate: true }, { at: to, gate: true })
    cuts.push({ id: gate.id, from, to, connection: gate.connection })
  }
  stations.sort((a, b) => a.at - b.at)
  // Cutting the gate in can leave a long bay beside it; split any bay over
  // 3 m back down to post spacing.
  for (let i = 0; i + 1 < stations.length; i += 1) {
    const a = stations[i]
    const b = stations[i + 1]
    if (cuts.some((c) => a.at === c.from && b.at === c.to)) continue
    const span = b.at - a.at
    if (span <= 3) continue
    const parts = Math.ceil(span / POST_SPACING)
    const extra: Station[] = []
    for (let k = 1; k < parts; k += 1) extra.push({ at: a.at + (span * k) / parts, gate: false })
    stations.splice(i + 1, 0, ...extra)
    i += extra.length
  }

  const posts: FencePost[] = stations.map((st) => {
    const p = pointAt(bends, s, st.at)
    return { x: p[0], z: p[1], gate: st.gate }
  })
  const open: boolean[] = []
  for (let i = 0; i + 1 < stations.length; i += 1) {
    open.push(cuts.some((c) => stations[i].at === c.from && stations[i + 1].at === c.to))
  }
  const fenceGates: FenceGate[] = cuts.map((c) => {
    const a = stations.findIndex((st) => st.at === c.from)
    const b = stations.findIndex((st) => st.at === c.to)
    const centre = pointAt(bends, s, (c.from + c.to) / 2)
    return { id: c.id, a, b, centre, connection: c.connection }
  })
  return { posts, open, gates: fenceGates }
}

/** Inward unit normal at each post, from the bays either side. */
function inwardNormals(posts: readonly FencePost[], side: 1 | -1): Vec2[] {
  const out: Vec2[] = []
  for (let i = 0; i < posts.length; i += 1) {
    const a = posts[Math.max(0, i - 1)]
    const b = posts[Math.min(posts.length - 1, i + 1)]
    const d = unit([b.x - a.x, b.z - a.z])
    out.push([d[1] * side, -d[0] * side])
  }
  return out
}

/**
 * The fence round one land, from its canal end round the corner to the far
 * water. `west` and `end` are the two lines it is laid along before the wobble.
 */
function buildLand(
  id: FenceLandId,
  westX: number,
  /**
   * The far side's line, or null for a land whose far side is water: then the
   * fence is the west run alone, from the canal straight on to that water.
   */
  endZ: number | null,
  /** +1 if the far side runs down-frame of the canal (Tree Side), -1 if up. */
  away: 1 | -1,
  gates: readonly GateSpec[],
  rng: () => number,
): FenceLand {
  let bends: Vec2[]
  if (endZ === null) {
    // One run, water to water. It is laid out from the middle of the dry
    // stretch both ways, so each half meets its water head on exactly as a
    // cornered run does.
    const bankZ = away === 1 ? CHANNEL_SOUTH_BANK_Z : CHANNEL_NORTH_BANK_Z
    const dry: Vec2 = [westX, bankZ + away]
    const far = marchToWater(dry, [0, away])
    const mid: Vec2 = [westX, (bankZ + far[1]) / 2]
    const toCanal = runToWater({ corner: mid, out: [0, -away], inward: [1, 0] }, 0, rng).reverse()
    const toFar = runToWater({ corner: mid, out: [0, away], inward: [1, 0] }, 0, rng)
    bends = [...toCanal, ...toFar.slice(1)]
  } else {
    const c: Vec2 = [westX, endZ]
    // The west run goes from the corner back towards the canal; the end run
    // from the corner east to the open water.
    const west: Leg = { corner: c, out: [0, -away], inward: [1, 0] }
    const end: Leg = { corner: c, out: [1, 0], inward: [0, -away] }

    const chamferWest = 9 + rng() * 9
    const chamferEnd = 9 + rng() * 9
    const westRun = runToWater(west, chamferWest, rng).reverse()
    const bend = corner(west, end, chamferWest, chamferEnd, rng)
    const endRun = runToWater(end, chamferEnd, rng)
    bends = [...westRun, ...bend, ...endRun]
  }

  const { posts, open, gates: fenceGates } = plant(bends, gates, rng)

  // Which side is in: Tree Side walks north-to-south then west-to-east, so the
  // land is on its LEFT in a +z-south frame; Party Side walks the other way.
  const side: 1 | -1 = away === 1 ? 1 : -1
  const inward = inwardNormals(posts, side)

  const first = posts[0]
  const last = posts[posts.length - 1]
  const firstOut = unit([first.x - posts[1].x, first.z - posts[1].z])
  const lastOut = unit([last.x - posts[posts.length - 2].x, last.z - posts[posts.length - 2].z])
  const reach = END_GAP + 0.3
  const endReach: [Vec2, Vec2] = [
    [first.x + firstOut[0] * reach, first.z + firstOut[1] * reach],
    [last.x + lastOut[0] * reach, last.z + lastOut[1] * reach],
  ]

  // Close the ring out over the water: east from the far end, back along the
  // canal's centre to the start. The canal's centre rather than its bank, so
  // the closing edge never runs along anything a body can stand on.
  const bank = (CHANNEL_NORTH_BANK_Z + CHANNEL_SOUTH_BANK_Z) / 2
  const farX = last.x + 400
  const enclosure: Vec2[] = [
    ...posts.map((p) => [p.x, p.z] as Vec2),
    [farX, last.z],
    [farX, bank],
    [first.x, bank],
  ]

  return { id, posts, open, gates: fenceGates, inward, endReach, enclosure }
}

/**
 * The west end of the promenade's south frontage (`composition.WALKWAY[0]`):
 * the walkway now starts here and runs east along the new south shore. The
 * Tree Side fence comes down to the water west of it.
 */
export const PROMENADE_WEST_END: Vec2 = [WALKWAY[0][0], WALKWAY[0][1]]

function buildFence(): Record<FenceLandId, FenceLand> {
  // One stream per land, so re-laying one fence never re-shuffles the other's
  // wobble.
  const treeEnd = FENCE_SIZE.treeSide.end
  const partyEnd = FENCE_SIZE.partySide.end
  // Tree Side: south of the canal. Its far side is water now (see FENCE_SIZE).
  const tree = buildLand(
    'treeSide',
    LAND_CORE.minX + FENCE_SIZE.treeSide.west,
    treeEnd === null ? null : LAND_CORE.maxZ - treeEnd,
    1,
    [],
    createRng(FENCE_SEED),
  )
  const party = buildLand(
    'partySide',
    LAND_CORE.minX + FENCE_SIZE.partySide.west,
    partyEnd === null ? null : LAND_CORE.minZ + partyEnd,
    -1,
    [],
    createRng(FENCE_SEED + 3),
  )
  return { treeSide: tree, partySide: party }
}

/** Both fences. Built once at module load; a few hundred points. */
export const FENCE: Readonly<Record<FenceLandId, FenceLand>> = buildFence()

export const FENCE_LANDS: readonly FenceLand[] = [FENCE.treeSide, FENCE.partySide]

/** Is this DRY point inside the fence round `land`? Water is not checked. */
export function insideFence(land: FenceLandId, x: number, z: number): boolean {
  return inRing(FENCE[land].enclosure, x, z)
}

/** Which land's fence encloses this point, if any. */
export function fencedLandAt(x: number, z: number): FenceLandId | null {
  for (const land of FENCE_LANDS) if (inRing(land.enclosure, x, z)) return land.id
  return null
}

/**
 * The box the fence (and the reach of its ends) occupies, world metres.
 * `PLAY_BOUNDS` grows to hold it so the player meets the fence, not an
 * invisible wall in front of it.
 */
export const FENCE_REACH = (() => {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const land of FENCE_LANDS) {
    for (const p of [...land.posts.map((q) => [q.x, q.z] as Vec2), ...land.endReach]) {
      minX = Math.min(minX, p[0])
      maxX = Math.max(maxX, p[0])
      minZ = Math.min(minZ, p[1])
      maxZ = Math.max(maxZ, p[1])
    }
  }
  return { minX, maxX, minZ, maxZ } as const
})()

/**
 * The fence as solids, for `festivalSolids`: one capsule per bay (the gates
 * left open), a disc at each gate post, and a capsule from each end post out
 * past the water's edge so the end cannot be walked round.
 */
export function fenceSolids(): Solid[] {
  const out: Solid[] = []
  const r = FENCE_DIMENSIONS.collisionRadius
  for (const land of FENCE_LANDS) {
    const { posts, open, endReach } = land
    for (let i = 0; i + 1 < posts.length; i += 1) {
      if (open[i]) continue
      const a = posts[i]
      const b = posts[i + 1]
      out.push({ kind: 'capsule', tag: 'fence', ax: a.x, az: a.z, bx: b.x, bz: b.z, r })
    }
    for (const p of posts) {
      if (!p.gate) continue
      out.push({ kind: 'circle', tag: 'fence', x: p.x, z: p.z, r: FENCE_DIMENSIONS.gatePostWidth * 0.72 })
    }
    const first = posts[0]
    const last = posts[posts.length - 1]
    out.push({ kind: 'capsule', tag: 'fence', ax: first.x, az: first.z, bx: endReach[0][0], bz: endReach[0][1], r })
    out.push({ kind: 'capsule', tag: 'fence', ax: last.x, az: last.z, bx: endReach[1][0], bz: endReach[1][1], r })
  }
  return out
}
