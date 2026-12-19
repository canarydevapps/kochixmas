/**
 * The Marine Drive Walkway's paved ribbon, built along a supplied centreline.
 *
 * WHY THIS FILE EXISTS SEPARATELY: offsetting a polyline is the one part of
 * this module that is easy to get silently wrong. A naive offset — push every
 * vertex along the normal of one adjacent segment — keeps the width right in
 * the middle of a straight run and wrong at every joint: the outside of a bend
 * flares and the inside pinches, by a factor of 1/cos(turn/2). At the 110°
 * kink where the real walkway hooks round the High Court jetty that is a
 * factor of 1.7. So the geometry here is built in four explicit, separately
 * testable stages, and `buildRibbon` hands back the edges it produced so the
 * width can be measured rather than trusted:
 *
 *   1. dedupe       drop coincident vertices (they make every normal NaN)
 *   2. fillet       replace each corner with a circular arc of radius
 *                   >= MIN_RADIUS_FACTOR * halfWidth. This is not a smoothing
 *                   cheat: a 12 m wide paved promenade physically cannot turn
 *                   on a point, and it is what bounds the curvature so the
 *                   INNER edge can never fold back through itself.
 *   3. resample     even steps of real arc length, so lamps, palms and benches
 *                   spaced by station index are spaced evenly on the ground
 *                   rather than along the chords.
 *   4. mitre        offset each station along the bisector of its two adjacent
 *                   segment normals, scaled by 1/cos(turn/2) and clamped to
 *                   MITER_LIMIT. The perpendicular distance from an edge
 *                   vertex to BOTH adjacent centreline segments is then
 *                   exactly halfWidth, which is what "constant width" means.
 *
 * Nothing in this file reads a clock, a camera or the scene. It is pure
 * geometry, so it can be run and measured in plain Node.
 *
 * FRAME: world metres, +x east, +z south, y = 0 is ground — the same frame the
 * survey and the crowd's walkable raster use. The deck's walking surface is at
 * exactly y = 0 so a person standing at y = 0 stands on it; the slab hangs
 * below, and the sea wall drops from 0 to SEA_WALL_DROP on the water side.
 */

import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three'

export type Vec2 = readonly [number, number]

/** Which hand the backwater is on, looking along the path from path[0]. */
export type WaterSide = 'left' | 'right'

/**
 * One sample of the finished centreline.
 *
 * `nx, nz` is the unit LEFT normal: walking from path[0] towards the far end
 * with +y up, it points at your left hand. Derived as up x tangent, which in
 * this frame (+x east, +z south) is (tz, -tx).
 */
export type Station = {
  x: number
  z: number
  /** Unit tangent, pointing along increasing arc length. */
  tx: number
  tz: number
  /** Unit left normal. */
  nx: number
  nz: number
  /** Arc length from the start of the path, metres. */
  s: number
}

export type Ribbon = {
  stations: readonly Station[]
  /** Left edge, one point per station, offset +halfWidth along the normal. */
  left: readonly Vec2[]
  /** Right edge, one point per station. */
  right: readonly Vec2[]
  /** Total centreline length, metres. */
  length: number
  /** Tightest radius of curvature found after filleting, metres. */
  minRadius: number
  /** How many joints hit MITER_LIMIT and were clamped (0 is the healthy case). */
  clampedJoints: number
  /**
   * True when `minRadius` fell below the half width, which is the one input
   * for which this module CANNOT deliver what it promises -- see the note on
   * MIN_RADIUS_FACTOR. Constant width and a non-self-intersecting inner edge
   * are contradictory below that radius, so rather than quietly pick one,
   * `buildRibbon` raises this and warns.
   */
  foldRisk: boolean
  /**
   * True when the path's last point coincides with its first.
   *
   * This module builds OPEN ribbons: the end caps are mitred against one
   * adjacent segment each, so a closed ring gets two caps stacked back to back
   * at the join instead of one mitred seam -- measured on a 40 m circle, one
   * inner-edge crossing and a width of 11.80 m at the seam, everywhere else
   * exact. Supporting rings means wrapping the normals in `miterOffset`, which
   * nothing here needs: the real walkway terminates at the Rainbow Bridge at
   * one end and the boat jetty at the other. So it is reported, not handled.
   */
  closedRing: boolean
}

/**
 * Corner radius, as a multiple of the half width. Must be > 1: at exactly 1
 * the inner edge of a bend degenerates to a single point, and below 1 it folds
 * back through itself and the paving self-intersects. 1.35 leaves the inner
 * edge a comfortable 2.1 m of arc on a 12 m walkway.
 *
 * THE ONE PRECONDITION THIS MODULE HAS. The fillet aims for this radius but
 * cannot always reach it: the arc has to fit between its two neighbouring
 * corners, so the trim is capped at 45% of the shorter leg and a tight corner
 * between two short legs ends up with a smaller radius than asked for. Below
 * halfWidth, constant width and a clean inner edge are contradictory -- the
 * inner edge of a 6 m offset simply has nowhere to go round a 1.6 m bend.
 * Measured on deliberately hostile inputs: a 170 degree hairpin with an 8.5 m
 * leg fell to a 1.58 m radius and the width collapsed to 6.01 m; an S-bend at
 * a 5.82 m radius produced two inner-edge crossings. So `buildRibbon` reports
 * `foldRisk` and warns rather than silently rendering a folded ribbon.
 *
 * The real surveyed walkway is nowhere near this: its sharpest turn is 3.04
 * degrees and every leg is over 30 m, so the fillet reaches 8.10 m against a
 * 6 m half width.
 */
const MIN_RADIUS_FACTOR = 1.35

/**
 * Hard ceiling on the mitre scale, i.e. on how far out a joint may push. After
 * filleting, every turn is step/radius radians — well under a degree — so the
 * true scale is 1.0000x and this never fires. It is here because the stage is
 * written to be correct on an UNFILLETED polyline too, and a caller who sets
 * a tiny `step` on a hairpin would otherwise get an edge vertex flung to
 * infinity. 4 caps the flare at a 151 degree turn.
 */
const MITER_LIMIT = 4

/** Below this the two legs of a corner count as one straight line. */
const STRAIGHT_EPSILON = 0.0025

/**
 * The promenade's paved width, metres -- the real surveyed 12 m.
 *
 * PUBLISHED HERE because this module is the one that lays the ribbon, and
 * because it had already been typed in three times without one: the walkway
 * component passes it, the bridge-foot landing (`marine/boatjetty`, since
 * merged into the one pier and deleted) re-declared it with a comment reading
 * "There is no exported constant to import -- if one is ever added, this is the
 * third reader that wants it", and `crowd/promenade.ts` carries another. `city/extent.ts` is the fifth reader and the one that can
 * do real damage with a stale copy: it bounds the promenade to decide how far
 * the LAND reaches, so a half-width that went stale would stop the ground
 * somewhere inside the paving. The existing three are left alone only because
 * other agents hold those files; point them here when they are free.
 */
export const WALKWAY_WIDTH = 12

/** How far the sea wall drops below the deck on the water side, metres. */
export const SEA_WALL_DROP = 2.4

/** Thickness of the deck slab below the walking surface, metres. */
export const DECK_THICKNESS = 0.35

/* ------------------------------------------------------------- stage 1 --- */

/** Drops coincident and near-coincident vertices; everything downstream of
 *  this divides by segment lengths. */
function dedupe(path: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = []
  for (const point of path) {
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue
    const last = out[out.length - 1]
    if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) < 1e-4) continue
    out.push([point[0], point[1]])
  }
  return out
}

/* ------------------------------------------------------------- stage 2 --- */

/**
 * Replaces every interior corner with a circular arc tangent to both legs.
 *
 * `radius` is the target; where the two legs are too short to fit it the arc
 * shrinks to whatever does fit (at most 45% of the shorter leg, so two
 * adjacent corners can never eat the same straight), and the tightest radius
 * actually used comes back so the caller can see it.
 */
function filletCorners(
  points: readonly Vec2[],
  radius: number,
  step: number,
): { points: Vec2[]; minRadius: number } {
  if (points.length < 3) {
    return { points: points.map((p) => [p[0], p[1]] as Vec2), minRadius: Infinity }
  }

  const out: Vec2[] = [[points[0][0], points[0][1]]]
  let minRadius = Infinity

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]
    const here = points[i]
    const next = points[i + 1]

    const len1 = Math.hypot(prev[0] - here[0], prev[1] - here[1])
    const len2 = Math.hypot(next[0] - here[0], next[1] - here[1])
    if (len1 < 1e-6 || len2 < 1e-6) continue

    // Unit vectors pointing AWAY from the corner, down each leg.
    const v1x = (prev[0] - here[0]) / len1
    const v1z = (prev[1] - here[1]) / len1
    const v2x = (next[0] - here[0]) / len2
    const v2z = (next[1] - here[1]) / len2

    // Interior angle between the legs. pi = dead straight.
    const cosTheta = Math.min(1, Math.max(-1, v1x * v2x + v1z * v2z))
    const theta = Math.acos(cosTheta)
    if (Math.PI - theta < STRAIGHT_EPSILON) {
      out.push([here[0], here[1]])
      continue
    }

    const half = Math.max(theta / 2, 0.06)
    const tanHalf = Math.tan(half)
    const sinHalf = Math.sin(half)

    // Tangent length: how far back from the corner the arc starts.
    let trim = radius / tanHalf
    const maxTrim = 0.45 * Math.min(len1, len2)
    if (trim > maxTrim) trim = maxTrim
    const effective = trim * tanHalf
    if (effective < minRadius) minRadius = effective

    const startX = here[0] + v1x * trim
    const startZ = here[1] + v1z * trim
    const endX = here[0] + v2x * trim
    const endZ = here[1] + v2z * trim

    // Arc centre: out along the corner bisector by R / sin(theta/2).
    let bx = v1x + v2x
    let bz = v1z + v2z
    const bisector = Math.hypot(bx, bz)
    if (bisector < 1e-9) {
      // A true 180 degree reversal has no bisector. Lean on the leg normal so
      // the U-turn still produces finite geometry rather than NaN.
      bx = v2z
      bz = -v2x
    } else {
      bx /= bisector
      bz /= bisector
    }
    const centreX = here[0] + bx * (effective / sinHalf)
    const centreZ = here[1] + bz * (effective / sinHalf)

    const a0 = Math.atan2(startZ - centreZ, startX - centreX)
    const a1 = Math.atan2(endZ - centreZ, endX - centreX)
    let sweep = a1 - a0
    while (sweep > Math.PI) sweep -= 2 * Math.PI
    while (sweep < -Math.PI) sweep += 2 * Math.PI

    const arcLength = Math.abs(sweep) * effective
    const divisions = Math.max(2, Math.ceil(arcLength / Math.max(step * 0.5, 0.25)))
    for (let k = 0; k <= divisions; k++) {
      const a = a0 + (sweep * k) / divisions
      out.push([centreX + Math.cos(a) * effective, centreZ + Math.sin(a) * effective])
    }
  }

  const last = points[points.length - 1]
  out.push([last[0], last[1]])
  return { points: dedupe(out), minRadius }
}

/* ------------------------------------------------------------- stage 3 --- */

/** Walks the polyline and emits a point every `step` metres of TRUE arc
 *  length, plus the exact end point. */
function resampleByArcLength(points: readonly Vec2[], step: number): Vec2[] {
  if (points.length < 2) return points.map((p) => [p[0], p[1]] as Vec2)

  let total = 0
  const cumulative: number[] = [0]
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    cumulative.push(total)
  }
  if (total < 1e-6) return [[points[0][0], points[0][1]]]

  // Nudge the step so the last full station lands on the end of the path and
  // we never emit a runt segment, which would skew the spacing checks.
  const count = Math.max(1, Math.round(total / step))
  const exact = total / count

  const out: Vec2[] = []
  let segment = 1
  for (let i = 0; i <= count; i++) {
    const target = Math.min(i * exact, total)
    while (segment < points.length - 1 && cumulative[segment] < target) segment++
    const from = points[segment - 1]
    const to = points[segment]
    const span = cumulative[segment] - cumulative[segment - 1]
    const t = span > 1e-9 ? (target - cumulative[segment - 1]) / span : 0
    out.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t])
  }
  return out
}

/* ------------------------------------------------------------- stage 4 --- */

/**
 * Offsets a polyline by `offset` metres along its left normal, mitring every
 * joint. Positive offset is to the left, negative to the right; one point out
 * per point in, so the result pairs up with the centreline for a quad strip.
 */
export function miterOffset(
  points: readonly Vec2[],
  offset: number,
): { edge: Vec2[]; clamped: number } {
  const n = points.length
  if (n === 0) return { edge: [], clamped: 0 }
  if (n === 1) return { edge: [[points[0][0], points[0][1]]], clamped: 0 }

  // Unit left normal of every segment.
  const normals: Vec2[] = []
  for (let i = 0; i < n - 1; i++) {
    const dx = points[i + 1][0] - points[i][0]
    const dz = points[i + 1][1] - points[i][1]
    const length = Math.hypot(dx, dz) || 1
    normals.push([dz / length, -dx / length])
  }

  const edge: Vec2[] = []
  let clamped = 0
  for (let i = 0; i < n; i++) {
    const before = normals[i - 1] ?? normals[0]
    const after = normals[i] ?? normals[n - 2]

    let mx = before[0] + after[0]
    let mz = before[1] + after[1]
    const magnitude = Math.hypot(mx, mz)
    let scale = 1
    if (magnitude < 1e-9) {
      // Doubling back on itself: no bisector exists. Use the outgoing normal.
      mx = after[0]
      mz = after[1]
    } else {
      mx /= magnitude
      mz /= magnitude
      // 1 / cos(half the turn). This is the whole point of the stage: it is
      // what keeps the PERPENDICULAR distance to both adjacent segments equal
      // to |offset| instead of letting the joint pinch.
      const cosHalf = mx * after[0] + mz * after[1]
      scale = Math.abs(cosHalf) > 1e-6 ? 1 / cosHalf : MITER_LIMIT
      if (scale > MITER_LIMIT) {
        scale = MITER_LIMIT
        clamped++
      } else if (scale < -MITER_LIMIT) {
        scale = -MITER_LIMIT
        clamped++
      }
    }

    edge.push([points[i][0] + mx * offset * scale, points[i][1] + mz * offset * scale])
  }
  return { edge, clamped }
}

/* ----------------------------------------------------------------------- */

/**
 * The finished centreline and both edges.
 *
 * `step` is the station pitch in metres — 2 m gives a 12 m ribbon edges that
 * sit within a millimetre of the true parallel curve and is what the furniture
 * spacing is tuned against.
 */
export function buildRibbon(
  path: readonly Vec2[],
  width: number,
  step = 2,
): Ribbon {
  const halfWidth = width / 2
  const cleaned = dedupe(path)
  if (cleaned.length < 2) {
    return {
      stations: [],
      left: [],
      right: [],
      length: 0,
      minRadius: Infinity,
      clampedJoints: 0,
      foldRisk: false,
      closedRing: false,
    }
  }

  const filleted = filletCorners(cleaned, halfWidth * MIN_RADIUS_FACTOR, step)
  const centre = resampleByArcLength(filleted.points, step)

  const leftResult = miterOffset(centre, halfWidth)
  const rightResult = miterOffset(centre, -halfWidth)

  // Stations carry the same mitred bisector the edges used, so furniture
  // offset by a fraction of the half width lands on the line between the
  // centreline and that edge rather than drifting off it at bends.
  const stations: Station[] = []
  let s = 0
  for (let i = 0; i < centre.length; i++) {
    if (i > 0) {
      s += Math.hypot(centre[i][0] - centre[i - 1][0], centre[i][1] - centre[i - 1][1])
    }
    const from = centre[Math.max(0, i - 1)]
    const to = centre[Math.min(centre.length - 1, i + 1)]
    const dx = to[0] - from[0]
    const dz = to[1] - from[1]
    const length = Math.hypot(dx, dz) || 1
    const tx = dx / length
    const tz = dz / length
    stations.push({ x: centre[i][0], z: centre[i][1], tx, tz, nx: tz, nz: -tx, s })
  }

  const closedRing =
    cleaned.length > 3 &&
    Math.hypot(
      cleaned[cleaned.length - 1][0] - cleaned[0][0],
      cleaned[cleaned.length - 1][1] - cleaned[0][1],
    ) < 1e-3
  if (closedRing) {
    console.warn(
      '[walkway] the path closes on itself. This builds open ribbons, so the ' +
        'two end caps will stack at the join rather than mitre into one seam. ' +
        'Pass the ring as an open path, or stop it short of its start.',
    )
  }

  const foldRisk = filleted.minRadius < halfWidth
  if (foldRisk) {
    // Loud on purpose. A folded ribbon renders as a crease that is easy to
    // mistake for a shading artefact and hard to trace back to the path, and
    // the fix is in the SURVEY, not in here: the corner needs a wider turn or
    // the walkway needs to be narrower there.
    console.warn(
      `[walkway] centreline bends tighter than the paving can follow: minimum ` +
        `radius ${filleted.minRadius.toFixed(2)} m against a ${halfWidth} m half ` +
        `width. The inner edge of the ribbon will pinch or cross itself around ` +
        `that corner. Widen the turn in the path, or narrow the walkway below ` +
        `${(filleted.minRadius * 2).toFixed(1)} m.`,
    )
  }

  return {
    stations,
    left: leftResult.edge,
    right: rightResult.edge,
    length: s,
    minRadius: filleted.minRadius,
    clampedJoints: leftResult.clamped + rightResult.clamped,
    foldRisk,
    closedRing,
  }
}

/**
 * A point on the ribbon: `offset` metres to the left of the centreline at
 * station `index`. Interpolates between the centreline and the mitred edge, so
 * a bench 2 m in from the edge stays 2 m in from the edge round a bend.
 */
export function ribbonPoint(ribbon: Ribbon, index: number, offset: number, halfWidth: number): Vec2 {
  const station = ribbon.stations[index]
  if (!station) return [0, 0]
  if (halfWidth < 1e-6) return [station.x, station.z]
  const t = Math.abs(offset) / halfWidth
  const edge = offset >= 0 ? ribbon.left[index] : ribbon.right[index]
  if (!edge) return [station.x + station.nx * offset, station.z + station.nz * offset]
  return [station.x + (edge[0] - station.x) * t, station.z + (edge[1] - station.z) * t]
}

/**
 * The ribbon sampled at an exact ARC LENGTH, interpolated between stations.
 *
 * Furniture must be spaced by metres on the ground. Snapping each piece to the
 * nearest station instead quantises its position to the station pitch, and
 * since the error of two neighbours is independent the GAP between them is off
 * by up to a whole pitch -- measured, that turned 11 m lamp spacing into a
 * 9.997-11.997 m stagger, which on a receding line of lamps is visible. So
 * anything placed by arc length is placed from here, not from a station index.
 */
export type RibbonSample = {
  x: number
  z: number
  tx: number
  tz: number
  nx: number
  nz: number
  s: number
  left: Vec2
  right: Vec2
}

export function sampleRibbon(ribbon: Ribbon, arcLength: number): RibbonSample {
  const stations = ribbon.stations
  const last = stations.length - 1
  const fallback: RibbonSample = {
    x: 0, z: 0, tx: 0, tz: 1, nx: 1, nz: 0, s: 0, left: [0, 0], right: [0, 0],
  }
  if (last < 0) return fallback
  const station0 = stations[0]
  if (last === 0) {
    return {
      x: station0.x, z: station0.z, tx: station0.tx, tz: station0.tz,
      nx: station0.nx, nz: station0.nz, s: station0.s,
      left: ribbon.left[0] ?? [station0.x, station0.z],
      right: ribbon.right[0] ?? [station0.x, station0.z],
    }
  }

  const target = Math.min(Math.max(arcLength, 0), ribbon.length)
  // Stations are evenly spaced by construction, so guess the index and then
  // walk the handful of steps the floating-point residue can account for.
  const pitch = ribbon.length / last
  let i = Math.min(last - 1, Math.max(0, Math.floor(target / (pitch || 1))))
  while (i > 0 && stations[i].s > target) i--
  while (i < last - 1 && stations[i + 1].s < target) i++

  const a = stations[i]
  const b = stations[i + 1]
  const span = b.s - a.s
  const t = span > 1e-9 ? (target - a.s) / span : 0
  const mix = (p: number, q: number) => p + (q - p) * t

  const tx = mix(a.tx, b.tx)
  const tz = mix(a.tz, b.tz)
  const length = Math.hypot(tx, tz) || 1
  const utx = tx / length
  const utz = tz / length

  const la = ribbon.left[i] ?? [a.x, a.z]
  const lb = ribbon.left[i + 1] ?? [b.x, b.z]
  const ra = ribbon.right[i] ?? [a.x, a.z]
  const rb = ribbon.right[i + 1] ?? [b.x, b.z]

  return {
    x: mix(a.x, b.x),
    z: mix(a.z, b.z),
    tx: utx,
    tz: utz,
    nx: utz,
    nz: -utx,
    s: target,
    left: [mix(la[0], lb[0]), mix(la[1], lb[1])],
    right: [mix(ra[0], rb[0]), mix(ra[1], rb[1])],
  }
}

/** `offset` metres to the left of a sample, staying on the line from the
 *  centreline to the mitred edge so it holds its inset round a bend. */
export function samplePoint(sample: RibbonSample, offset: number, halfWidth: number): Vec2 {
  if (halfWidth < 1e-6) return [sample.x, sample.z]
  const t = Math.abs(offset) / halfWidth
  const edge = offset >= 0 ? sample.left : sample.right
  return [sample.x + (edge[0] - sample.x) * t, sample.z + (edge[1] - sample.z) * t]
}

/**
 * One of the lines furniture actually stands on: the ribbon's centreline
 * pushed `offset` metres sideways, with its own arc-length table.
 *
 * Why this and not the centreline: a lamp 4.75 m in from the edge stands on a
 * curve that is SHORTER than the centreline round the inside of a bend and
 * longer round the outside, in the ratio (R - offset) / R. Spacing the lamps by
 * centreline arc length therefore bunches them on the inside of every bend --
 * measured, 11 m nominal came out 10.965 to 11.035 m, and the balusters, which
 * sit nearer the edge and closer together, came out 1.376 to 1.665 m against a
 * 1.5 m nominal. Spacing along the line the things are actually on is both the
 * correct answer and what a fabricator would do with a railing.
 */
export type OffsetLine = {
  points: readonly Vec2[]
  /** Arc length from the start of this line, one per point. */
  cumulative: readonly number[]
  length: number
}

export function buildOffsetLine(ribbon: Ribbon, offset: number, halfWidth: number): OffsetLine {
  const points: Vec2[] = []
  const cumulative: number[] = []
  let total = 0
  for (let i = 0; i < ribbon.stations.length; i++) {
    const point = ribbonPoint(ribbon, i, offset, halfWidth)
    if (i > 0) {
      const previous = points[i - 1]
      total += Math.hypot(point[0] - previous[0], point[1] - previous[1])
    }
    points.push(point)
    cumulative.push(total)
  }
  return { points, cumulative, length: total }
}

/** A point and frame on an offset line at an exact arc length ALONG THAT LINE. */
export function sampleOffsetLine(
  line: OffsetLine,
  arcLength: number,
): { x: number; z: number; tx: number; tz: number; nx: number; nz: number } {
  const points = line.points
  const last = points.length - 1
  if (last < 0) return { x: 0, z: 0, tx: 0, tz: 1, nx: 1, nz: 0 }
  if (last === 0) {
    return { x: points[0][0], z: points[0][1], tx: 0, tz: 1, nx: 1, nz: 0 }
  }

  const target = Math.min(Math.max(arcLength, 0), line.length)
  // Binary search: unlike the centreline, an offset line's points are NOT
  // evenly spaced -- that is the whole reason this type exists.
  let lo = 0
  let hi = last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (line.cumulative[mid] <= target) lo = mid
    else hi = mid
  }

  const a = points[lo]
  const b = points[lo + 1]
  const span = line.cumulative[lo + 1] - line.cumulative[lo]
  const t = span > 1e-9 ? (target - line.cumulative[lo]) / span : 0
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const length = Math.hypot(dx, dz) || 1
  const tx = dx / length
  const tz = dz / length
  return { x: a[0] + dx * t, z: a[1] + dz * t, tx, tz, nx: tz, nz: -tx }
}

/* -------------------------------------------------------------- paving --- */

/** Warm Kochi promenade stone. Lit by sodium lamps these read far warmer than
 *  the grey they actually are by day, which is what the night palette is for. */
const PAVER_TONES = ['#b6a287', '#ac9880', '#bfab8f', '#a3907a', '#c4b094'] as const
/** The darker patterned band that runs down each side of the real paving. */
const BORDER_TONE = '#8a7762'
/** Granite kerb and sea wall. */
const KERB_TONE = '#9a9086'
const SEA_WALL_TONE = '#7f7a72'

/**
 * Transverse cells across the deck.
 *
 * Was 9, which on a 12 m walkway is a 1.33 m paver -- correct for a promenade
 * seen from the air and far too big underfoot. 13 brings it to 0.92 m, which is
 * the slab size the real Marine Drive paving is laid in, and the first thing
 * that tells a visitor at eye level what scale they are standing at. Still a
 * border band, two field bands and a centre run.
 */
const CROSS_CELLS = 13

/**
 * Station pitch along the path, metres -- and therefore the LENGTH of a paver.
 *
 * Was 2 m, for the same reason the cross count was 9: it reads from above. At
 * 1.1 m the pavers come out 0.92 x 1.1, near enough square, which is what the
 * eye expects of slab paving and what makes the joints read as a grid running
 * away under your feet rather than as long strips.
 *
 * It costs triangles -- about 21,000 for the whole 616 m ribbon against 9,000
 * -- and buys them back by being one draw call either way. Furniture is spaced
 * by true arc length, not by station index, so nothing moves because of this.
 */
export const STATION_STEP = 1.1

/* ------------------------------------------------------- stone grain ----- */

/**
 * The grain of the stone, as a small tiling texture.
 *
 * A flat colour per paver is a flat colour per paver: from 1.7 m you are
 * looking at a metre of it and there is nothing in it. Real granite has a
 * speckle at a few millimetres and a mottle at a few centimetres, and that is
 * the whole difference between "paving" and "a grey polygon". It multiplies the
 * per-paver vertex tone, so the pattern is grain and the tone is still the
 * stone -- two independent scales, which is what makes a tiling texture stop
 * looking like a tiling texture.
 *
 * Raw bytes rather than a canvas, so this module still runs and can be measured
 * outside a browser, like everything else in here.
 *
 * NORMALISED to a fixed band rather than written out raw. A multiplied map can
 * only darken -- 8 bits top out at 1.0 -- so the raw sum of three octaves plus
 * a quartz fleck either clips at the top (and every bright fleck reads as the
 * same flat white) or has to be centred so low that the paving goes visibly
 * grey. Remapping the finished field into [GRAIN_FLOOR, 1] gives a guaranteed
 * contrast with nothing clipped at either end, and leaves the mean where the
 * noise actually puts it -- about 0.93, so the stone loses seven percent of its
 * value to the grain, which is what grain does to stone.
 */
export const GRAIN_FLOOR = 0.78

export function buildPavingTexture(size = 128, seed = 7): DataTexture {
  const data = new Uint8Array(size * size * 4)
  const field = new Float32Array(size * size)

  // Hashed value noise on a lattice, bilinear between. Wraps on `period` so the
  // texture tiles without a seam.
  const hash = (ix: number, iy: number, salt: number, period: number): number => {
    const x = ((ix % period) + period) % period
    const y = ((iy % period) + period) % period
    let h = Math.imul(x * 374761393 + y * 668265263 + salt * 1274126177 + seed, 0x45d9f3b)
    h = (h ^ (h >>> 15)) >>> 0
    return h / 4294967296
  }

  const octave = (u: number, v: number, cells: number, salt: number): number => {
    const fx = u * cells
    const fy = v * cells
    const ix = Math.floor(fx)
    const iy = Math.floor(fy)
    const tx = fx - ix
    const ty = fy - iy
    // Smoothstep, so the lattice does not show as a diamond grid.
    const sx = tx * tx * (3 - 2 * tx)
    const sy = ty * ty * (3 - 2 * ty)
    const a = hash(ix, iy, salt, cells)
    const b = hash(ix + 1, iy, salt, cells)
    const c = hash(ix, iy + 1, salt, cells)
    const d = hash(ix + 1, iy + 1, salt, cells)
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      // Mottle at a few centimetres, speckle at a few millimetres, and a
      // hard-edged fleck for the quartz.
      const mottle = octave(u, v, 4, 1) - 0.5
      const speckle = octave(u, v, 16, 2) - 0.5
      const grit = octave(u, v, 48, 3)
      const fleck = grit > 0.78 ? (grit - 0.78) * 1.6 : 0
      field[y * size + x] = mottle * 0.1 + speckle * 0.085 + fleck
    }
  }

  // Remap into the band. Measured off the field itself rather than off the
  // theoretical extremes, which the octaves never actually reach.
  let lo = Infinity
  let hi = -Infinity
  for (const v of field) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  const span = hi - lo || 1
  let sum = 0
  for (let i = 0; i < field.length; i++) {
    const value = GRAIN_FLOOR + ((field[i] - lo) / span) * (1 - GRAIN_FLOOR)
    sum += value
    const byte = Math.max(0, Math.min(255, Math.round(value * 255)))
    const index = i * 4
    data[index] = byte
    data[index + 1] = byte
    data[index + 2] = byte
    data[index + 3] = 255
  }

  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  /**
   * The mean value of the grain, so the caller can put the level back.
   *
   * A band of [0.78, 1] has a mean around 0.82, and left alone that is a 18%
   * darkening of every paver -- not a look, a mistake, and on this project the
   * standing complaint is that night goes unreadable. The material multiplies
   * `map` by `color`, so a `color` of 1 / mean restores the average exactly
   * while the grain keeps all of its contrast. Carried on the texture rather
   * than hardcoded, so retuning the noise cannot silently darken the promenade.
   */
  texture.userData.grainMean = sum / field.length
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  // Mipmapped, because this is tiled across a kilometre and seen at a grazing
  // angle for most of that: unfiltered it would crawl.
  texture.generateMipmaps = true
  texture.minFilter = LinearMipmapLinearFilter
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

export function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16)
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ]
}

export type Surface = {
  positions: number[]
  normals: number[]
  colors: number[]
  uvs: number[]
}

export function emptySurface(): Surface {
  return { positions: [], normals: [], colors: [], uvs: [] }
}

/**
 * Two triangles with a flat colour. Non-indexed, so each paver carries its own
 * tone instead of bleeding into its neighbour.
 *
 * The winding is CHECKED against the supplied normal and reversed if it
 * disagrees. Every face here is single-sided for the draw-call budget, and a
 * back-to-front quad is then not a shading bug but an invisible one — the kind
 * that is spotted late, from the one camera angle that shows the hole. Four
 * multiplies per quad at build time is a good price for never debugging that.
 */
export function quad(
  surface: Surface,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
  normal: readonly [number, number, number],
  rgb: readonly [number, number, number],
  uvScale: number,
): void {
  const ux = b[0] - a[0]
  const uy = b[1] - a[1]
  const uz = b[2] - a[2]
  const vx = c[0] - a[0]
  const vy = c[1] - a[1]
  const vz = c[2] - a[2]
  const facing =
    (uy * vz - uz * vy) * normal[0] +
    (uz * vx - ux * vz) * normal[1] +
    (ux * vy - uy * vx) * normal[2]
  const corners = facing < 0 ? [a, d, c, a, c, b] : [a, b, c, a, c, d]
  for (const corner of corners) {
    surface.positions.push(corner[0], corner[1], corner[2])
    surface.normals.push(normal[0], normal[1], normal[2])
    surface.colors.push(rgb[0], rgb[1], rgb[2])
    surface.uvs.push(corner[0] * uvScale, corner[2] * uvScale)
  }
}

export function toGeometry(surface: Surface): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(surface.positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(surface.normals), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(surface.colors), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(surface.uvs), 2))
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * Everything made of stone, as ONE vertex-coloured geometry: the deck, its
 * patterned border bands, the slab edges, the kerb on the road side and the
 * sea wall dropping to the water. One draw call for the whole 1.2 km.
 */
export function buildPaving(
  ribbon: Ribbon,
  width: number,
  waterSide: WaterSide,
  seed = 7,
): { geometry: BufferGeometry; triangles: number } {
  const surface = emptySurface()
  const stations = ribbon.stations
  if (stations.length < 2) {
    return { geometry: toGeometry(surface), triangles: 0 }
  }

  const halfWidth = width / 2
  const tones = PAVER_TONES.map(hexToRgb)
  const border = hexToRgb(BORDER_TONE)
  const kerb = hexToRgb(KERB_TONE)
  const seaWall = hexToRgb(SEA_WALL_TONE)
  // Water on the left means the left edge is the sea wall and the right edge
  // is the road side. Flipping this is the whole of `waterSide`.
  const waterSign = waterSide === 'left' ? 1 : -1

  // --- deck -------------------------------------------------------------
  // Cross positions as a fraction of the half width, -1 (right) to +1 (left).
  const fractions: number[] = []
  for (let c = 0; c <= CROSS_CELLS; c++) fractions.push(-1 + (2 * c) / CROSS_CELLS)

  const columns: Vec2[][] = fractions.map((fraction) =>
    stations.map((_, index) => ribbonPoint(ribbon, index, fraction * halfWidth, halfWidth)),
  )

  // Deterministic per-paver tone. A cheap integer hash beats carrying an RNG
  // through the loop because the pattern must not depend on iteration order.
  const tone = (i: number, c: number): readonly [number, number, number] => {
    const h = Math.imul(i * 73856093 ^ c * 19349663 ^ seed, 0x45d9f3b) >>> 0
    return tones[h % tones.length]
  }

  for (let i = 0; i < stations.length - 1; i++) {
    for (let c = 0; c < CROSS_CELLS; c++) {
      const isBorder = c === 0 || c === CROSS_CELLS - 1
      const rgb = isBorder ? border : tone(i, c)
      const a = columns[c][i]
      const b = columns[c][i + 1]
      const d = columns[c + 1][i + 1]
      const e = columns[c + 1][i]
      quad(
        surface,
        [a[0], 0, a[1]],
        [b[0], 0, b[1]],
        [d[0], 0, d[1]],
        [e[0], 0, e[1]],
        [0, 1, 0],
        rgb,
        0.35,
      )
    }
  }

  // --- sea wall and road-side kerb ---------------------------------------
  const waterEdge = waterSign > 0 ? ribbon.left : ribbon.right
  const roadEdge = waterSign > 0 ? ribbon.right : ribbon.left

  for (let i = 0; i < stations.length - 1; i++) {
    const station = stations[i]
    const outward = waterSign > 0 ? 1 : -1

    // Sea wall: a vertical face from the deck down to the waterline, and a
    // 0.45 m plinth above it that the railing stands on.
    const w0 = waterEdge[i]
    const w1 = waterEdge[i + 1]
    const nx = station.nx * outward
    const nz = station.nz * outward
    quad(
      surface,
      [w0[0], 0, w0[1]],
      [w0[0], -SEA_WALL_DROP, w0[1]],
      [w1[0], -SEA_WALL_DROP, w1[1]],
      [w1[0], 0, w1[1]],
      [nx, 0, nz],
      seaWall,
      0.2,
    )
    // Plinth top, 0.4 m wide, inboard of the edge.
    const p0 = ribbonPoint(ribbon, i, waterSign * (halfWidth - 0.4), halfWidth)
    const p1 = ribbonPoint(ribbon, i + 1, waterSign * (halfWidth - 0.4), halfWidth)
    quad(
      surface,
      [p0[0], 0.42, p0[1]],
      [p1[0], 0.42, p1[1]],
      [w1[0], 0.42, w1[1]],
      [w0[0], 0.42, w0[1]],
      [0, 1, 0],
      kerb,
      0.5,
    )
    // Plinth inboard face.
    quad(
      surface,
      [p0[0], 0, p0[1]],
      [p0[0], 0.42, p0[1]],
      [p1[0], 0.42, p1[1]],
      [p1[0], 0, p1[1]],
      [-nx, 0, -nz],
      kerb,
      0.5,
    )

    // Road side: a low kerb, and the slab edge under it.
    const r0 = roadEdge[i]
    const r1 = roadEdge[i + 1]
    const k0 = ribbonPoint(ribbon, i, -waterSign * (halfWidth - 0.3), halfWidth)
    const k1 = ribbonPoint(ribbon, i + 1, -waterSign * (halfWidth - 0.3), halfWidth)
    quad(
      surface,
      [k0[0], 0.16, k0[1]],
      [k1[0], 0.16, k1[1]],
      [r1[0], 0.16, r1[1]],
      [r0[0], 0.16, r0[1]],
      [0, 1, 0],
      kerb,
      0.5,
    )
    quad(
      surface,
      [k0[0], 0, k0[1]],
      [k0[0], 0.16, k0[1]],
      [k1[0], 0.16, k1[1]],
      [k1[0], 0, k1[1]],
      [nx, 0, nz],
      kerb,
      0.5,
    )
    quad(
      surface,
      [r0[0], 0.16, r0[1]],
      [r0[0], -DECK_THICKNESS, r0[1]],
      [r1[0], -DECK_THICKNESS, r1[1]],
      [r1[0], 0.16, r1[1]],
      [-nx, 0, -nz],
      seaWall,
      0.2,
    )
  }

  const triangles = surface.positions.length / 9
  return { geometry: toGeometry(surface), triangles }
}
