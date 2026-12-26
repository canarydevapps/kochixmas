/**
 * WHERE THE PARK'S PLANTING STANDS — one plan that the renderer draws and the
 * player's collision reads.
 *
 * WHY THIS FILE EXISTS. The shrubs, the ornamental trees and the palms used to
 * be scattered inside `ParkFurniture`'s `useMemo`, by rejection sampling off
 * the same rng the paving and the bins consumed. Nothing outside the renderer
 * could know where they ended up, so `navigation/festivalSolids` never made
 * them solid, and a visitor could walk straight into a 1.7 m flat-shaded shrub
 * and stand there with only their head showing above it. That was reported
 * from the park lawn by the walkway, at night, where the dark faceted shrubs
 * read as boulders.
 *
 * So the scatter is now a pure, memoised plan with its OWN seed. The renderer
 * draws exactly these placements and `festivalSolids` reads exactly these
 * placements, so a shrub that is drawn is a shrub that is solid, by
 * construction. The scatter rules (counts, sizes, clearances, the canopy
 * ceiling) are unchanged; only the random sequence is its own, so individual
 * shrubs sit in different spots than they did before the split.
 *
 * FRAME. Everything here is in the Veli survey frame, like the rest of
 * `park/site.ts`. `festivalSolids` moves it into the world.
 */

import { createRng } from '../../layout'
import { FESTOON_POSTS } from './Lighting'
import {
  APPROACH_HALF_WIDTH,
  LOW_FOLIAGE_CEILING,
  distanceToPlayApproach,
  keepsPlayClear,
} from './playClearance'
import {
  APPROACH_PATHS,
  BENCHES,
  EQUIPMENT,
  GATE,
  LAMPS,
  PALETTE,
  PARK_CORNERS,
  PARK_EDGE_INWARD,
  PARK_LAYOUT,
  PARK_LENGTH,
  PATHS,
  ENTRANCES,
  canopyClearanceAt,
  faceTowards,
  distanceToCanopy,
  distanceToFort,
  isInsidePark,
  isPromenadeEdge,
  placePoint,
  promenadeEdgePlanted,
} from './site'

type Vec2 = readonly [number, number]

/** The planting's own seed. Not the furniture's: see the header. */
const PLANTING_SEED = 0x5a1e_7a11

/** Metres of kerb, measured across the boundary line into the park. */
const EDGE_KERB_WIDTH = 0.6

/** One faceted shrub mass: an icosahedron of radius 1, scaled. */
export type ShrubPlan = {
  x: number
  z: number
  /** Centre height. */
  y: number
  sx: number
  sy: number
  sz: number
  color: string
  shade: number
}

/** An ornamental tree: a trunk and either an Ashoka cone or a round crown. */
export type TreePlan = {
  x: number
  z: number
  height: number
  column: boolean
  trunkSX: number
  trunkSZ: number
  crownColor: string
  /** Crown centre height and scale (cone of radius 1, height 1; or icosahedron of radius 1). */
  crownY: number
  crownSX: number
  crownSY: number
  crownSZ: number
}

/** A coconut palm, as `structures.buildPalm` takes it. */
export type PalmPlan = {
  x: number
  z: number
  height: number
  lean: number
  bearing: number
}

export type ParkPlanting = {
  /** The low shrub line just inside the kerb. */
  verge: readonly ShrubPlan[]
  /** Shrub masses scattered over the lawn. */
  lawn: readonly ShrubPlan[]
  trees: readonly TreePlan[]
  palms: readonly PalmPlan[]
}

/** Shortest distance from a point to a line segment, in plan. */
export function distanceToSegment(x: number, z: number, from: Vec2, to: Vec2): number {
  const dx = to[0] - from[0]
  const dz = to[1] - from[1]
  const lengthSquared = dx * dx + dz * dz
  if (lengthSquared === 0) return Math.hypot(x - from[0], z - from[1])
  let t = ((x - from[0]) * dx + (z - from[1]) * dz) / lengthSquared
  t = Math.min(1, Math.max(0, t))
  return Math.hypot(x - (from[0] + dx * t), z - (from[1] + dz * t))
}

/**
 * The bins, beside every third bench. Published so the renderer and the
 * collision place them from one formula.
 */
export const PARK_BINS: readonly Vec2[] = BENCHES.filter((_, index) => index % 3 === 0).map(
  (bench) => [bench.x + 1.3, bench.z + 0.4] as Vec2,
)

/** Radius of a bin's lid, the widest part of it. */
export const BIN_RADIUS = 0.26

/**
 * The two short railing returns in front of the main gate's piers, as oriented
 * boxes: centre, the unit direction of the rail's THIN axis (along the
 * approach), and half extents. Exactly what `buildGate` draws.
 */
export function gateRailReturns(): {
  x: number
  z: number
  cos: number
  sin: number
  halfThin: number
  halfLong: number
}[] {
  const cos = Math.cos(GATE.into)
  const sin = Math.sin(GATE.into)
  const ax = -sin
  const az = cos
  const half = GATE.width / 2 + GATE.pier / 2
  const out = []
  for (const side of [-1, 1]) {
    const rootX = GATE.at[0] + ax * (half + GATE.pier / 2) * side
    const rootZ = GATE.at[1] + az * (half + GATE.pier / 2) * side
    out.push({
      x: rootX - cos * 1.1,
      z: rootZ - sin * 1.1,
      cos,
      sin,
      halfThin: 0.03,
      halfLong: 1.1,
    })
  }
  return out
}

let cached: ParkPlanting | null = null

/** The park's planting, built once. */
export function parkPlanting(): ParkPlanting {
  if (cached) return cached
  const rng = createRng(PLANTING_SEED)

  const isClear = (x: number, z: number, clearance: number): boolean => {
    if (!isInsidePark(x, z, 2.2)) return false
    for (const piece of EQUIPMENT) {
      // The fort is an 11 m L; it measures itself, below.
      if (piece.kind === 'structure') continue
      if (Math.hypot(x - piece.x, z - piece.z) < piece.size * 1.6 + clearance) return false
    }
    if (distanceToFort(x, z) < 1.6 + clearance) return false
    if (distanceToCanopy(x, z) < 0.9 + clearance) return false
    for (const run of PATHS) {
      if (distanceToSegment(x, z, run.from, run.to) < run.width / 2 + clearance) return false
    }
    for (const bench of BENCHES) {
      if (Math.hypot(x - bench.x, z - bench.z) < 1.6 + clearance) return false
    }
    for (const lamp of LAMPS) {
      if (Math.hypot(x - lamp.x, z - lamp.z) < 1.2 + clearance) return false
    }
    for (const post of FESTOON_POSTS) {
      if (Math.hypot(x - post.x, z - post.z) < 1.2 + clearance) return false
    }
    return true
  }

  /* --- the verge: low shrubs just inside the kerb, broken at every way in --- */
  const verge: ShrubPlan[] = []
  for (let edge = 0; edge < PARK_CORNERS.length; edge++) {
    const a = PARK_CORNERS[edge]
    const b = PARK_CORNERS[(edge + 1) % PARK_CORNERS.length]
    const inward = PARK_EDGE_INWARD[edge]
    const run = Math.hypot(b[0] - a[0], b[1] - a[1])
    const steps = Math.max(1, Math.round(run / 2.4))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const depth = EDGE_KERB_WIDTH + 0.45 + rng() * 0.6
      const x = a[0] + (b[0] - a[0]) * t + inward[0] * depth
      const z = a[1] + (b[1] - a[1]) * t + inward[1] * depth
      let blocked = false
      for (const entrance of ENTRANCES) {
        if (Math.hypot(x - entrance.x, z - entrance.z) < entrance.width / 2 + 1.6) {
          blocked = true
          break
        }
      }
      if (!blocked) {
        for (const path of PATHS) {
          if (distanceToSegment(x, z, path.from, path.to) < path.width / 2 + 0.7) {
            blocked = true
            break
          }
        }
      }
      if (blocked) continue
      const spread = 0.55 + rng() * 0.4
      const color = rng() > 0.5 ? PALETTE.shrubDark : PALETTE.shrubLight
      const sy = spread * (0.55 + rng() * 0.3)
      const shade = 0.82 + rng() * 0.3
      // The promenade side is a row of planters with wide openings: a shrub
      // only stands behind a planter, clear of its ends by its own spread, so
      // no opening has a bush in it. Tested AFTER the draws above so the rest
      // of the park's planting comes out of the generator exactly as before.
      if (isPromenadeEdge(x, z) && !promenadeEdgePlanted(z, spread * 1.15)) continue
      verge.push({
        x,
        z,
        y: spread * 0.42,
        sx: spread * 1.15,
        sy,
        sz: spread,
        color,
        shade,
      })
    }
  }

  /*
   * SAMPLED IN THE PARK'S LAYOUT FRAME and then placed: the samplers walk the
   * park's own long strip, not its placed bounding box, so the rejection rate
   * stays what it was tuned for.
   */
  const lawnLength = PARK_LENGTH - 4
  const lawn: ShrubPlan[] = []
  for (let attempt = 0; attempt < 900 && lawn.length < 64; attempt++) {
    const [x, z] = placePoint(PARK_LAYOUT.west + 1 + rng() * 36, PARK_LAYOUT.north + 2 + rng() * lawnLength)
    if (!isClear(x, z, 0.8)) continue
    const spread = 0.5 + rng() * 0.55
    const color = rng() > 0.45 ? PALETTE.shrubDark : PALETTE.shrubLight
    const sy = spread * (0.7 + rng() * 0.4)
    lawn.push({
      x,
      z,
      y: spread * 0.55,
      sx: spread,
      sy,
      sz: spread,
      color,
      shade: 0.85 + rng() * 0.3,
    })
  }

  // Ornamental trees: slim Ashoka columns and a few round-crowned ones.
  const trees: TreePlan[] = []
  for (let attempt = 0; attempt < 600 && trees.length < 18; attempt++) {
    const [x, z] = placePoint(PARK_LAYOUT.west + 2 + rng() * 34, PARK_LAYOUT.north + 4 + rng() * (lawnLength - 4))
    if (!isClear(x, z, 2.4)) continue
    const column = rng() > 0.42
    const height = column ? 5.2 + rng() * 2.2 : 3.6 + rng() * 1.6
    // Under the rain tree's crown the sky has a ceiling.
    if (height + 0.6 > canopyClearanceAt(x, z)) continue
    const trunkSX = 0.5 + rng() * 0.25
    const trunkSZ = 0.5 + rng() * 0.25
    if (column) {
      const crownColor = rng() > 0.5 ? '#2d5f38' : '#356b3d'
      const crownSX = 0.78 + rng() * 0.2
      const crownSZ = 0.78 + rng() * 0.2
      trees.push({
        x,
        z,
        height,
        column,
        trunkSX,
        trunkSZ,
        crownColor,
        crownY: height * 0.62,
        crownSX,
        crownSY: height * 0.72,
        crownSZ,
      })
    } else {
      const spread = 1.5 + rng() * 0.8
      const crownColor = rng() > 0.5 ? '#3c7340' : '#4a8248'
      trees.push({
        x,
        z,
        height,
        column,
        trunkSX,
        trunkSZ,
        crownColor,
        crownY: height * 0.72,
        crownSX: spread,
        crownSY: spread * 0.78,
        crownSZ: spread,
      })
    }
  }

  // Coconut palms, height-capped against the rain tree's crown.
  const palms: PalmPlan[] = []
  for (let attempt = 0; attempt < 700 && palms.length < 12; attempt++) {
    const [x, z] = placePoint(PARK_LAYOUT.west + 3 + rng() * 32, PARK_LAYOUT.north + 6 + rng() * (lawnLength - 8))
    if (!isClear(x, z, 3.2)) continue
    const wanted = 6.2 + rng() * 2.8
    const ceiling = canopyClearanceAt(x, z) - 1.4
    if (ceiling < 5) continue
    palms.push({
      x,
      z,
      height: Math.min(wanted, ceiling),
      lean: 0.5 + rng() * 0.7,
      bearing: rng() * Math.PI * 2,
    })
  }

  /*
   * OPEN GROUND, TESTED LAST. "UX is important. Remove these things; it's
   * difficult to go here and play" — the owner, at the tall slide, behind a
   * row of shrubs. Everything above still draws exactly as it did (so the
   * generator's sequence, and every shrub this keeps, is unchanged); this only
   * drops what stands where a visitor needs to walk or the lens needs to see.
   * See `isOpenGround`.
   */
  cached = {
    verge: verge.filter((shrub) => isOpenGround(shrub.x, shrub.z, shrubRadius(shrub))),
    lawn: lawn.filter((shrub) => isOpenGround(shrub.x, shrub.z, shrubRadius(shrub))),
    // A tree whose crown is all overhead is no trouble to a body or a lens: it
    // only has to keep its trunk off the walks in. A low crown is a shrub.
    trees: trees.filter((tree) =>
      treeCrownBottom(tree) >= LOW_FOLIAGE_CEILING
        ? isOpenGround(tree.x, tree.z, 0.16 * Math.max(tree.trunkSX, tree.trunkSZ), false)
        : isOpenGround(tree.x, tree.z, (tree.crownSX + tree.crownSZ) / 2),
    ),
    palms: palms.filter((palm) => isOpenGround(palm.x, palm.z, 0.25, false)),
  }
  return cached
}

/** A shrub's widest plan radius. */
function shrubRadius(shrub: ShrubPlan): number {
  return Math.max(shrub.sx, shrub.sz)
}

/** Height of the lowest leaf on a tree: a cone's base, or a round crown's underside. */
export function treeCrownBottom(tree: TreePlan): number {
  return tree.column ? tree.crownY - tree.crownSY / 2 : tree.crownY - tree.crownSY
}

/** Clear ground kept between a planted thing's edge and the edge of any paving. */
const PATH_MARGIN = 0.5
/**
 * Clear ground round a bench, in the bench's own frame: `side` metres beyond
 * each end of the seat, `front` metres out in front where you walk up and sit,
 * `back` behind the backrest. A shrub may stand behind a bench; never in front
 * of it or crowding its ends.
 */
const BENCH_CLEAR = { halfSeat: 0.86, side: 1.2, front: 2.6, back: 0.6 } as const
/** Clear ground beyond an entrance's half-width, to a planted thing's edge. */
const ENTRANCE_CLEAR = 3

/**
 * May something of plan radius `radius` be planted at (x, z) without being in
 * anyone's way? Veli frame.
 *
 *  - Not within `PLAY_CLEAR` (4 m) of any play area's matting, nor in the 4 m
 *    lane from the paving to any play slot's prompt or put-down point
 *    (`playClearance.ts`). Only the lanes apply when `aroundPlay` is false:
 *    a trunk with its crown overhead may stand beside a play area, never in
 *    the way in.
 *  - Its edge half a metre off every walk, the bridge approach included.
 *  - Clear of every bench, so a seat can be walked up to and sat on.
 *  - Clear of every way in, so every entrance is wide open.
 */
export function isOpenGround(x: number, z: number, radius: number, aroundPlay = true): boolean {
  if (aroundPlay) {
    if (!keepsPlayClear(x, z, radius)) return false
  } else if (distanceToPlayApproach(x, z) < APPROACH_HALF_WIDTH + radius) {
    return false
  }
  for (const run of [...PATHS, ...APPROACH_PATHS]) {
    if (distanceToSegment(x, z, run.from, run.to) < run.width / 2 + PATH_MARGIN + radius) return false
  }
  for (const bench of BENCHES) {
    // The sitter faces `lookAt`: v is forward, u along the seat.
    const heading = faceTowards(bench.x, bench.z, bench.lookAt)
    const fx = Math.cos(heading)
    const fz = Math.sin(heading)
    const v = (x - bench.x) * fx + (z - bench.z) * fz
    const u = -(x - bench.x) * fz + (z - bench.z) * fx
    const ou = Math.max(0, Math.abs(u) - (BENCH_CLEAR.halfSeat + BENCH_CLEAR.side))
    const ov = Math.max(0, -BENCH_CLEAR.back - v, v - BENCH_CLEAR.front)
    if (Math.hypot(ou, ov) < radius) return false
  }
  for (const entrance of ENTRANCES) {
    if (Math.hypot(x - entrance.x, z - entrance.z) < entrance.width / 2 + ENTRANCE_CLEAR + radius) {
      return false
    }
  }
  return true
}

/* ------------------------------------------------------------ collision --- */

/**
 * The band of height a standing person occupies, metres. Anything that has
 * mass inside this band is in the way of a body; anything wholly above it
 * (a crown you walk under) or wholly below it is not.
 */
export const BODY_BAND = { low: 0.15, high: 1.75 } as const

/**
 * How much of a foliage mass's drawn radius is solid. Leaves give a little:
 * a shoulder may brush into the outer 10 % of a shrub, which is what pushing
 * past a real one looks like, and it keeps the gaps the sampler left between
 * shrubs walkable. The trunk and stems inside are never inside this.
 */
const FOLIAGE_GIVE = 0.9

/** Widest horizontal radius of an ellipsoid of semi-axes (r, ry) centred at cy, inside the body band. */
function ellipsoidRadiusInBand(cy: number, ry: number, r: number): number {
  const nearest = cy < BODY_BAND.low ? BODY_BAND.low : cy > BODY_BAND.high ? BODY_BAND.high : cy
  const q = (nearest - cy) / ry
  if (q * q >= 1) return 0
  return r * Math.sqrt(1 - q * q)
}

/** Widest horizontal radius of an upright cone (base radius r, height h, centred at cy) inside the body band. */
function coneRadiusInBand(cy: number, h: number, r: number): number {
  const base = cy - h / 2
  const top = cy + h / 2
  if (base > BODY_BAND.high || top < BODY_BAND.low) return 0
  const y = Math.max(base, BODY_BAND.low)
  return (r * (top - y)) / h
}

/** One round footprint, Veli frame. */
export type PlantingFootprint = { x: number; z: number; r: number; kind: 'shrub' | 'tree' | 'palm' }

/**
 * Every planted thing as a circle in plan, sized to what it actually puts in
 * the way of a standing body. Veli frame; `festivalSolids` carries it over.
 */
export function plantingFootprints(): PlantingFootprint[] {
  const plan = parkPlanting()
  const out: PlantingFootprint[] = []
  for (const shrub of [...plan.verge, ...plan.lawn]) {
    // Not quite round in plan (the verge shrubs are 15 % longer in x): the
    // mean of the two plan axes is within a few centimetres either way.
    const r = ellipsoidRadiusInBand(shrub.y, shrub.sy, (shrub.sx + shrub.sz) / 2) * FOLIAGE_GIVE
    if (r > 0.05) out.push({ x: shrub.x, z: shrub.z, r, kind: 'shrub' })
  }
  for (const tree of plan.trees) {
    // The trunk is a 0.16 m-radius cylinder scaled by `trunkSX/SZ`.
    const trunk = 0.16 * Math.max(tree.trunkSX, tree.trunkSZ)
    const crownR = (tree.crownSX + tree.crownSZ) / 2
    const crown = tree.column
      ? coneRadiusInBand(tree.crownY, tree.crownSY, crownR)
      : ellipsoidRadiusInBand(tree.crownY, tree.crownSY, crownR)
    out.push({ x: tree.x, z: tree.z, r: Math.max(trunk + 0.04, crown * FOLIAGE_GIVE), kind: 'tree' })
  }
  for (const palm of plan.palms) {
    // `buildPalm`'s base segment is 0.19 m at the foot, and the lean grows as
    // the square of the height fraction, so by the top of the body band the
    // trunk has drifted `lean * t^2` along its bearing. One circle centred
    // halfway along that drift, wide enough for both ends, covers it.
    const t = BODY_BAND.high / palm.height
    const drift = palm.lean * t * t
    out.push({
      x: palm.x + Math.cos(palm.bearing) * drift * 0.5,
      z: palm.z + Math.sin(palm.bearing) * drift * 0.5,
      r: 0.2 + drift * 0.5 + 0.03,
      kind: 'palm',
    })
  }
  return out
}
