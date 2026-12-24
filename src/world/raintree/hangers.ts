/**
 * What hangs in the Veli rain tree, and what each thing hangs FROM.
 *
 * The stars used to be pinned at `canopyPoint(u, theta, 1.05)`: five percent
 * outside the crown's lit surface, out to 97% of its spread. The leaves are
 * placed by a different rule — no further out than 0.934 of that surface,
 * tapering to 0.857 at the rim so they give way to the hanging lights. Both
 * rules were right about what they were for, and nobody had ever subtracted
 * one from the other: at the rim a star stood six to nine metres outside the
 * nearest leaf and two metres above the highest one, held up by nothing. By
 * day, with the bulbs dark, that was a flock of grey shapes orbiting the tree.
 *
 * So nothing in here is placed by the crown's formula. Every ornament starts
 * from something that was BUILT — a leaf cluster the foliage emitted, a limb
 * of the shared skeleton — takes that as the point its string is tied to, and
 * hangs far enough below it to clear every leaf in the column it hangs in.
 * Three kinds of anchor:
 *
 *   rim    the outermost leaf cluster at a bearing. The star dangles just
 *          below the edge of the crown, among the hanging lights. These are
 *          the ones the opening view sees.
 *   leaf   a cluster in the floor of the crown. The ornament hangs under the
 *          ceiling of leaves, which is what a visitor walks beneath.
 *   limb   the underside of a limb, well out from the fork.
 *
 * It is a module of plain data so the thing that is drawn is the thing that
 * is tested: `tests/unit/raintree.test.ts` checks every anchor against the
 * foliage's own vertices and the limb skeleton.
 */

import { Vector3 } from 'three'
import { LIMBS, TREE_HEIGHT, TRUNK_HEIGHT, type Limb } from './crown'
import {
  GROUP_CEILING,
  GROUP_SKIN,
  GROUP_TWIG,
  GROUP_VALANCE,
  lowestLeafNear,
  type FoliageBuild,
} from './foliage'

export const STAR_COUNT = 170
export const BELL_COUNT = 150

/**
 * Tip radius of a star at scale 1, metres.
 *
 * Real ones on this tree run from a domestic 60 cm to showpieces well over a
 * metre and a half. The old stars were up to 3.6 m across — twice the height
 * of the people walking under them — which only worked while they were out in
 * the sky with nothing beside them for scale.
 */
export const STAR_RADIUS = 0.95
/**
 * The finial: the one star that is ON the tree rather than hanging in it.
 *
 * It used to float 1.8 m clear above the apex of the LIT surface, which is
 * itself over a metre above the highest leaf — so by day it hung in the sky
 * three metres over the crown. It now stands on a mast, its centre at the
 * apex of the lights and its two lower points down among the top leaves.
 */
export const FINIAL_RADIUS = 2.0
/** Height of the finial's centre. */
export const FINIAL_Y = TREE_HEIGHT
/** Metres of mast under the finial's centre, down into the leaves. */
export const FINIAL_MAST = 3.6

/** Height of a bell at scale 1, from `ornaments.BELL_PROFILE`. */
const BELL_HEIGHT = 0.325

/** How the stars are shared between the three kinds of anchor. */
const STAR_RIM = 70
const STAR_LEAF = 62
/** The rest hang from limbs. */

/** Bells hang under the crown and off the wood; none at the rim. */
const BELL_LEAF = 88

/** Nothing hangs lower than this: the stalls under the tree are 2.5 m. */
const STAR_FLOOR = 5
const BELL_FLOOR = 3.2
/** The shortest string anything hangs on. */
const MIN_STRING = 0.35
/** And the longest. Past this it reads as a thing on a rope, not a decoration. */
const MAX_STRING = 5.5
/** Clear air between the top of an ornament and the lowest leaf over it. */
const LEAF_CLEARANCE = 0.12

export type HangKind = 'rim' | 'leaf' | 'limb'

export type Hanger = {
  kind: HangKind
  /** Where the string is tied. A leaf cluster's centre, or a point on a limb. */
  anchor: Vector3
  /** Metres of string, from the anchor to the top of the ornament. */
  drop: number
  /** Size multiplier on the ornament's own geometry. */
  scale: number
  /** Which way it faces, radians about the vertical. */
  yaw: number
  /** Index into the caller's palette. Unused by the bells. */
  tint: number
  /** Swing, radians; and its rate and phase. */
  amplitude: number
  speed: number
  phase: number
}

export type HangerBuild = {
  stars: Hanger[]
  bells: Hanger[]
}

/** Vertical extent of a star below the point it hangs from, at a scale. */
export function starHeight(scale: number) {
  // Top tip to the two bottom tips: R * (1 + cos 36 degrees).
  return STAR_RADIUS * scale * (1 + Math.cos(Math.PI / 5))
}

/** Centre of a hanging ornament, at rest. */
export function restingCentre(hanger: Hanger, halfHeight: number, target = new Vector3()) {
  return target.set(hanger.anchor.x, hanger.anchor.y - hanger.drop - halfHeight, hanger.anchor.z)
}

const R2_A = 0.7548776662466927
const R2_B = 0.5698402909980532
const frac = (x: number) => x - Math.floor(x)

/**
 * Every limb segment as [ax, ay, az, bx, by, bz, ra, rb], flat, with the limb
 * it belongs to alongside. Built once: the clearance test below runs a few
 * thousand times while the ornaments are hung, at world load, and walking the
 * skeleton through Vector3 methods each time was most of a second.
 */
const SEGMENTS: { data: Float32Array; owner: Limb[] } = (() => {
  const data: number[] = []
  const owner: Limb[] = []
  for (const limb of LIMBS) {
    for (let i = 0; i + 1 < limb.points.length; i++) {
      const a = limb.points[i]
      const b = limb.points[i + 1]
      data.push(a.x, a.y, a.z, b.x, b.y, b.z, limb.radii[i], limb.radii[i + 1])
      owner.push(limb)
    }
  }
  return { data: Float32Array.from(data), owner }
})()

/**
 * Clearance from a point to the bark of the nearest limb, metres. Negative is
 * inside the wood. `skip` leaves one limb out — the one a thing hangs from.
 */
export function limbClearance(point: Vector3, skip: Limb | null = null) {
  const { data, owner } = SEGMENTS
  let best = Infinity
  for (let s = 0; s < owner.length; s++) {
    if (owner[s] === skip) continue
    const o = s * 8
    const sx = data[o + 3] - data[o]
    const sy = data[o + 4] - data[o + 1]
    const sz = data[o + 5] - data[o + 2]
    const px = point.x - data[o]
    const py = point.y - data[o + 1]
    const pz = point.z - data[o + 2]
    const t = Math.min(
      1,
      Math.max(0, (px * sx + py * sy + pz * sz) / Math.max(1e-9, sx * sx + sy * sy + sz * sz)),
    )
    const ox = px - sx * t
    const oy = py - sy * t
    const oz = pz - sz * t
    // Not Math.hypot: it is several times slower than the square root it
    // wraps, and this is the inner loop of the whole module.
    const distance = Math.sqrt(ox * ox + oy * oy + oz * oz)
    const clear = distance - (data[o + 6] + (data[o + 7] - data[o + 6]) * t)
    if (clear < best) best = clear
  }
  return best
}

/**
 * Hang the stars and the bells.
 *
 * Takes the finished foliage, not the crown: see the file header. Its own
 * random stream, so tuning the lights or the leaves cannot move an ornament
 * except by moving the leaf it is tied to.
 */
export function buildHangers(rng: () => number, foliage: FoliageBuild): HangerBuild {
  const { cards, floor } = foliage
  const cardCount = cards.length / 5

  /** Everything hung so far, as [x, y, z, radius], so nothing overlaps. */
  const taken: number[] = []
  const usedCards = new Set<number>()
  const probe = new Vector3()

  const collides = (x: number, y: number, z: number, radius: number) => {
    for (let i = 0; i < taken.length; i += 4) {
      const gap = radius + taken[i + 3]
      const dx = taken[i] - x
      const dy = taken[i + 1] - y
      const dz = taken[i + 2] - z
      if (dx * dx + dy * dy + dz * dz < gap * gap) return true
    }
    return false
  }

  /**
   * Try to hang one ornament from `anchor`.
   *
   * `height` is the ornament's own vertical extent and `reach` its half-width.
   * It is lowered until its top clears every leaf within its own width of the
   * string, then by `slack` more; and refused if that takes it too near the
   * ground, into a limb, or into something already hanging.
   */
  const hang = (
    kind: HangKind,
    anchor: Vector3,
    height: number,
    reach: number,
    slack: number,
    lowest: number,
    scale: number,
    yaw: number,
    from: Limb | null,
    into: Hanger[],
  ) => {
    const leaves = lowestLeafNear(floor, anchor.x, anchor.z, reach)
    const top = Math.min(anchor.y - MIN_STRING, leaves - LEAF_CLEARANCE) - slack
    const drop = anchor.y - top
    if (drop > MAX_STRING) return false
    if (top - height < lowest) return false

    const cy = top - height * 0.5
    const bound = Math.max(reach, height * 0.5)
    if (collides(anchor.x, cy, anchor.z, bound + 0.2)) return false
    probe.set(anchor.x, cy, anchor.z)
    if (limbClearance(probe, from) < reach + 0.25) return false
    // The string must not pass through another limb on its way down either.
    for (let k = 1; k <= 3; k++) {
      probe.set(anchor.x, anchor.y - (drop * k) / 4, anchor.z)
      if (limbClearance(probe, from) < 0.12) return false
    }

    taken.push(anchor.x, cy, anchor.z, bound)
    into.push({
      kind,
      anchor: anchor.clone(),
      drop,
      scale,
      yaw,
      tint: Math.floor(rng() * 1024),
      // Paper stars and clay bells under a tree are barely stirred; this is a
      // slow, small conical swing, not a pendulum.
      amplitude: 0.035 + rng() * 0.06,
      speed: 0.45 + rng() * 0.45,
      phase: rng() * Math.PI * 2,
    })
    return true
  }

  const anchor = new Vector3()
  const cardAnchor = (index: number) =>
    anchor.set(cards[index * 5], cards[index * 5 + 1], cards[index * 5 + 2])

  /* --- From the rim -------------------------------------------------------- */

  /**
   * The leaf cluster to tie a rim star to at a bearing: the LOWEST unused one
   * within two metres of the crown's edge there.
   *
   * Not simply the outermost. The rim droops, so the outermost cluster usually
   * has others hanging below it, and a star tied to it would need four metres
   * of string to get clear of them. The lowest cluster at the edge is the lip
   * of the crown itself, and a star on a short string under it is exactly
   * "hanging from the edge of the tree".
   */
  const RIM_BINS = 180
  const rimBins: number[][] = Array.from({ length: RIM_BINS }, () => [])
  const bearing = new Float32Array(cardCount)
  const spread = new Float32Array(cardCount)
  for (let i = 0; i < cardCount; i++) {
    bearing[i] = Math.atan2(cards[i * 5 + 2], cards[i * 5])
    spread[i] = Math.hypot(cards[i * 5], cards[i * 5 + 2])
    const group = cards[i * 5 + 4]
    if (group !== GROUP_SKIN && group !== GROUP_VALANCE) continue
    // Only the outer part of the crown can be its edge.
    if (spread[i] < 18) continue
    const bin = Math.floor(((bearing[i] + Math.PI) / (Math.PI * 2)) * RIM_BINS) % RIM_BINS
    rimBins[bin].push(i)
  }
  const rimCard = (theta: number, width: number) => {
    const wrapped = Math.atan2(Math.sin(theta), Math.cos(theta))
    const centre = Math.floor(((wrapped + Math.PI) / (Math.PI * 2)) * RIM_BINS)
    const span = Math.ceil((width / (Math.PI * 2)) * RIM_BINS) + 1
    let edge = 0
    for (let pass = 0; pass < 2; pass++) {
      let best = -1
      let bestY = Infinity
      for (let offset = -span; offset <= span; offset++) {
        const bin = rimBins[(centre + offset + RIM_BINS * 2) % RIM_BINS]
        for (let n = 0; n < bin.length; n++) {
          const i = bin[n]
          let d = Math.abs(bearing[i] - wrapped)
          if (d > Math.PI) d = Math.PI * 2 - d
          if (d > width) continue
          const reach = spread[i]
          if (pass === 0) {
            // First pass: where the edge of the leaves is at this bearing.
            if (reach > edge) edge = reach
          } else if (!usedCards.has(i) && reach > edge - 2 && cards[i * 5 + 1] < bestY) {
            bestY = cards[i * 5 + 1]
            best = i
          }
        }
      }
      if (pass === 1) return best
    }
    return -1
  }

  const starScale = () => 0.7 + rng() * 0.55

  const stars: Hanger[] = []
  for (let k = 0, placed = 0; placed < STAR_RIM && k < STAR_RIM * 3; k++) {
    const theta = ((k + rng()) / STAR_RIM) * Math.PI * 2
    const card = rimCard(theta, 0.07)
    if (card < 0) continue
    usedCards.add(card)
    cardAnchor(card)
    const scale = starScale()
    // Facing out of the tree, give or take, so the rim reads as a ring of
    // stars from outside and not a ring of edges.
    const yaw = Math.atan2(anchor.x, anchor.z) + (rng() - 0.5) * 0.9
    const slack = Math.pow(rng(), 1.5) * 1.3
    if (
      hang('rim', anchor, starHeight(scale), STAR_RADIUS * scale, slack, STAR_FLOOR, scale, yaw, null, stars)
    ) {
      placed++
    }
  }

  /* --- From the floor of the crown ---------------------------------------- */

  /** The floor's clusters, bucketed in plan so the search below is local. */
  const PLAN_CELL = 3.2
  const PLAN_HALF = 12
  const planCells: number[][] = Array.from({ length: PLAN_HALF * 2 * PLAN_HALF * 2 }, () => [])
  const planCell = (x: number, z: number) => {
    const ix = Math.floor(x / PLAN_CELL) + PLAN_HALF
    const iz = Math.floor(z / PLAN_CELL) + PLAN_HALF
    if (ix < 0 || iz < 0 || ix >= PLAN_HALF * 2 || iz >= PLAN_HALF * 2) return -1
    return iz * PLAN_HALF * 2 + ix
  }
  for (let i = 0; i < cardCount; i++) {
    const group = cards[i * 5 + 4]
    if (group !== GROUP_CEILING && group !== GROUP_VALANCE && group !== GROUP_TWIG) continue
    const cell = planCell(cards[i * 5], cards[i * 5 + 2])
    if (cell >= 0) planCells[cell].push(i)
  }

  /** The unused floor cluster nearest a plan position, or -1 if none is near. */
  const floorCard = (x: number, z: number) => {
    let best = -1
    let bestD = PLAN_CELL * PLAN_CELL
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cell = planCell(x + ox * PLAN_CELL, z + oz * PLAN_CELL)
        if (cell < 0) continue
        const bucket = planCells[cell]
        for (let n = 0; n < bucket.length; n++) {
          const i = bucket[n]
          if (usedCards.has(i)) continue
          const dx = cards[i * 5] - x
          const dz = cards[i * 5 + 2] - z
          const d = dx * dx + dz * dz
          if (d < bestD) {
            bestD = d
            best = i
          }
        }
      }
    }
    return best
  }

  /** Hang `count` ornaments under the leaves, spread evenly over the floor. */
  const underLeaves = (
    count: number,
    offset: number,
    into: Hanger[],
    size: () => { height: number; reach: number; scale: number },
    maxSlack: number,
    lowest: number,
  ) => {
    for (let k = 0, placed = 0; placed < count && k < count * 6 + 240; k++) {
      // Even per unit of floor, from five metres out to short of the rim.
      const rho = Math.sqrt(25 + frac(offset + R2_A * k) * (24 * 24 - 25))
      const theta = frac(offset * 1.7 + R2_B * k) * Math.PI * 2
      const card = floorCard(rho * Math.cos(theta), rho * Math.sin(theta))
      if (card < 0) continue
      usedCards.add(card)
      cardAnchor(card)
      const { height, reach, scale } = size()
      if (
        hang('leaf', anchor, height, reach, rng() * maxSlack, lowest, scale, rng() * Math.PI * 2, null, into)
      ) {
        placed++
      }
    }
  }

  const starSize = () => {
    const scale = starScale()
    return { height: starHeight(scale), reach: STAR_RADIUS * scale, scale }
  }
  const bellSize = () => {
    const scale = 0.9 + rng() * 0.6
    return { height: BELL_HEIGHT * scale, reach: 0.22 * scale, scale }
  }

  underLeaves(STAR_LEAF, 0.13, stars, starSize, 1.3, STAR_FLOOR)

  /* --- From the limbs ------------------------------------------------------ */

  /**
   * Every place on the wood a string could be tied: the underside of each limb
   * at about a metre and a half intervals, out from the fork. Collected once
   * and shuffled, so the stars and the bells draw from one list and the number
   * of tries is bounded by its length rather than by luck.
   */
  const down = new Vector3()
  const spots: { point: Vector3; limb: Limb; used: boolean }[] = []
  for (const limb of LIMBS) {
    const samples = limb.points.length - 1
    if (samples < 3) continue
    const count = Math.max(1, Math.round((limb.length * 0.6) / 1.5))
    for (let k = 0; k < count; k++) {
      // The first third of a limb is inside the knot of lights and the green
      // frame, and a star in there is lost.
      const at = (0.34 + (0.6 * (k + rng())) / count) * samples
      const i0 = Math.min(samples - 1, Math.floor(at))
      const f = at - i0
      const point = new Vector3().lerpVectors(limb.points[i0], limb.points[i0 + 1], f)
      if (point.y < TRUNK_HEIGHT + 2.4) continue
      // Tied round the limb, so the string leaves from its underside: straight
      // down, less whatever part of "down" runs along the limb.
      const tangent = limb.tangents[i0]
      down.set(0, -1, 0).addScaledVector(tangent, tangent.y)
      if (down.lengthSq() < 1e-4) continue
      down.normalize()
      const radius = limb.radii[i0] + (limb.radii[i0 + 1] - limb.radii[i0]) * f
      spots.push({ point: point.addScaledVector(down, radius), limb, used: false })
    }
  }
  for (let i = spots.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const swap = spots[i]
    spots[i] = spots[j]
    spots[j] = swap
  }

  /** Hang ornaments off the undersides of the limbs until `into` holds `total`. */
  const underLimbs = (
    total: number,
    into: Hanger[],
    size: () => { height: number; reach: number; scale: number },
    maxSlack: number,
    lowest: number,
  ) => {
    for (let k = 0; into.length < total && k < spots.length; k++) {
      const spot = spots[k]
      if (spot.used) continue
      const { height, reach, scale } = size()
      spot.used = hang(
        'limb',
        spot.point,
        height,
        reach,
        0.5 + rng() * maxSlack,
        lowest,
        scale,
        rng() * Math.PI * 2,
        spot.limb,
        into,
      )
    }
  }

  // The limbs take what the rim and the floor left; and if the wood runs out
  // of room first, the floor takes the remainder, so the count is the count.
  underLimbs(STAR_COUNT, stars, starSize, 1.6, STAR_FLOOR)
  underLeaves(STAR_COUNT - stars.length, 0.71, stars, starSize, 1.6, STAR_FLOOR)

  /* --- The bells ----------------------------------------------------------- */

  const bells: Hanger[] = []
  underLeaves(BELL_LEAF, 0.57, bells, bellSize, 2.6, BELL_FLOOR)
  underLimbs(BELL_COUNT, bells, bellSize, 2.6, BELL_FLOOR)
  underLeaves(BELL_COUNT - bells.length, 0.29, bells, bellSize, 2.6, BELL_FLOOR)

  return { stars, bells }
}
