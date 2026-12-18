/**
 * The Marine Drive promenade, as the crowd walks it.
 *
 * WHERE THE PAVING IS IS NOT THIS MODULE'S OPINION. The centreline, the clear
 * half width and the length all come from `walkwayCorridor` in
 * `../marine/walkway`, which is the walkway module's own published contract and
 * the only thing that knows where its lamps, palms, benches and railing stand.
 * Guessing a corridor here and discovering later that it runs through a line of
 * lamp posts is exactly the failure this seam exists to prevent.
 *
 * WHAT THIS FILE ADDS is the arc-length machinery the crowd needs and the
 * corridor does not provide: a cumulative-distance table, a sampler that
 * returns a point plus its tangent AND its normal, and the lateral band plan
 * that keeps two counter-flowing streams and a row of people at the railing
 * from standing in each other.
 *
 * COORDINATE FRAME. World metres, +x east, +z south, y = 0. The path runs from
 * the south end at [96, 430] (s = 0) north to the bridge at [46, -186]
 * (s = length). The walkway is built with `waterSide="right"`, and "right" is
 * right of travel along increasing s, so:
 *
 *     normal n = (tz, -tx)  points LANDWARD (west, away from the backwaters)
 *     -n                    points at the WATER
 *
 * which is verified against `buildRibbon`'s own left/right edges rather than
 * reasoned about -- a sign error here would put the whole promenade crowd in
 * the water, facing a car park.
 *
 * THIS PATH DOES NOT MOVE WITH `center`. The Veli cluster -- tree, DJ, park,
 * stalls -- is carried onto this site by one offset, and `center` is that
 * offset. The promenade is not part of that cluster: it is published in world
 * metres by `marine/composition` and it stays where the walkway renders it,
 * because the alternative is a crowd walking beside the pavement.
 */

import { getBuildings } from '../city'
import { CHANNEL, OPEN_WATER, WALKWAY } from '../marine/composition'
import { walkwayCorridor } from '../marine/walkway'

/** The walkway's surveyed width, the same figure `Walkway` is mounted with. */
export const WALKWAY_WIDTH = 12

/**
 * Shoulders are ~0.42 m across, so a person whose centre sits this far inside
 * the clear corridor still has their whole body on the paving.
 */
export const EDGE_MARGIN = 0.45

export type PromenadeSample = {
  x: number
  z: number
  /** Unit tangent, in the direction of increasing s. */
  tx: number
  tz: number
  /** Unit normal, pointing LANDWARD. */
  nx: number
  nz: number
}

export type PromenadePath = {
  xs: Float64Array
  zs: Float64Array
  /** Axis-aligned bounds of the centreline, for a cheap first rejection. */
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  /** Unit tangent of the segment that STARTS at station i. */
  stx: Float64Array
  stz: Float64Array
  /** Arc length at station i. */
  cum: Float64Array
  length: number
  clearHalfWidth: number
  /** Furthest a person's centre may sit from the centreline. */
  limit: number
}

/**
 * The stretch of the promenade a stream may use, and the length it wraps on.
 *
 * `span` is what the streams wrap round — NOT the path length. A group that
 * wrapped on the full length would walk the last 63 m, which is inside an
 * apartment block and then over the channel. Measured: five people in a wall
 * and two in the water, every time, until the wrap was moved onto the window.
 */
export type PromenadeWindow = { from: number; to: number; span: number }

let cached: PromenadePath | null = null
let cachedWindow: PromenadeWindow | null = null

/**
 * The promenade, built once on first use.
 *
 * Deliberately lazy, and memoised, because it is not cheap: `walkwayCorridor`
 * runs the WHOLE furniture builder — every lamp post, palm, bench, banner and
 * rail segment — to get at the corridor it publishes, and that measures 64-170 ms
 * depending on how warm the JIT is. `Walkway` itself has already paid exactly
 * that cost to render, so this is the second time the scene builds it.
 *
 * Reimplementing the corridor here to dodge that would be a worse trade: the
 * corridor's clear half width is derived from the furniture bands, and a second
 * copy of that arithmetic is how a crowd ends up walking through a line of lamp
 * posts one refactor later. The right fix is for `marine/walkway` to memoise
 * `walkwayCorridor`, which is one line in a module this one does not own.
 */
export function promenadePath(): PromenadePath {
  if (cached) return cached

  const corridor = walkwayCorridor(WALKWAY, WALKWAY_WIDTH, 'right')
  const line = corridor.centreline
  const n = line.length

  const xs = new Float64Array(n)
  const zs = new Float64Array(n)
  const stx = new Float64Array(n)
  const stz = new Float64Array(n)
  const cum = new Float64Array(n)

  for (let i = 0; i < n; i++) {
    xs[i] = line[i][0]
    zs[i] = line[i][1]
  }
  for (let i = 0; i < n - 1; i++) {
    const dx = xs[i + 1] - xs[i]
    const dz = zs[i + 1] - zs[i]
    const d = Math.hypot(dx, dz)
    cum[i + 1] = cum[i] + d
    if (d > 1e-9) {
      stx[i] = dx / d
      stz[i] = dz / d
    } else {
      stx[i] = i > 0 ? stx[i - 1] : 0
      stz[i] = i > 0 ? stz[i - 1] : 1
    }
  }
  // The last station has no segment of its own; it inherits the one before it
  // so a sample exactly at s = length still has a defined heading.
  if (n >= 2) {
    stx[n - 1] = stx[n - 2]
    stz[n - 1] = stz[n - 2]
  }

  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < n; i++) {
    if (xs[i] < minX) minX = xs[i]
    if (xs[i] > maxX) maxX = xs[i]
    if (zs[i] < minZ) minZ = zs[i]
    if (zs[i] > maxZ) maxZ = zs[i]
  }

  cached = {
    xs,
    zs,
    minX,
    maxX,
    minZ,
    maxZ,
    stx,
    stz,
    cum,
    length: n >= 2 ? cum[n - 1] : 0,
    clearHalfWidth: corridor.clearHalfWidth,
    limit: Math.max(0.2, corridor.clearHalfWidth - EDGE_MARGIN),
  }
  return cached
}

/** Station index whose segment contains arc length `s`. */
function stationAt(path: PromenadePath, s: number): number {
  const cum = path.cum
  let lo = 0
  let hi = cum.length - 1
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1
    if (cum[mid] <= s) lo = mid
    else hi = mid
  }
  return lo
}

/**
 * Point, tangent and landward normal at arc length `s`, written into `out`.
 * Allocates nothing: this runs for every promenade group, every frame.
 */
export function samplePromenade(path: PromenadePath, s: number, out: PromenadeSample): void {
  const clamped = s < 0 ? 0 : s > path.length ? path.length : s
  const i = stationAt(path, clamped)
  const d = clamped - path.cum[i]
  const tx = path.stx[i]
  const tz = path.stz[i]
  out.x = path.xs[i] + tx * d
  out.z = path.zs[i] + tz * d
  out.tx = tx
  out.tz = tz
  // Landward normal. Verified against buildRibbon: for the mid station this is
  // (-0.995, 0.102), which is the WEST edge -- the backwaters are east.
  out.nx = tz
  out.nz = -tx
}

export function createPromenadeSample(): PromenadeSample {
  return { x: 0, z: 0, tx: 0, tz: 1, nx: 1, nz: 0 }
}

/** Where a world point sits relative to the promenade. */
export type PromenadeProjection = {
  /** Arc length of the nearest point on the centreline. */
  s: number
  /** Signed LANDWARD offset from the centreline. Negative is towards the water. */
  u: number
  /** |u| — how far off the centreline, regardless of side. */
  off: number
}

export function createPromenadeProjection(): PromenadeProjection {
  return { s: 0, u: 0, off: Number.POSITIVE_INFINITY }
}

/**
 * Projects a world point onto the promenade: arc length plus landward offset.
 *
 * This is the inverse of `samplePromenade`, and it is how the crowd finds out
 * where the PLAYER is in the one coordinate system the streams are expressed
 * in. A stream is a queue along s; "somebody is standing in my lane" is a
 * statement about s and u, and it cannot be answered in x and z without asking
 * every group its own opinion of where the kerb is.
 *
 * Linear scan over the 310 stations, once a frame, for one point — roughly
 * three microseconds. A binary search is not possible on a polyline that
 * doubles back, and a cached hint would be wrong exactly once, on the frame the
 * player is teleported, which is the frame it matters.
 *
 * Allocates nothing. `out.off` is Infinity only for a degenerate path.
 */
export function projectOntoPromenade(
  path: PromenadePath,
  x: number,
  z: number,
  out: PromenadeProjection,
  /**
   * If given, and the point is further than this from the path's bounding box,
   * the scan is skipped and `out.off` is left at that lower bound. Callers that
   * only want to know "is this well clear of the walkway?" — the crowd's
   * build-time placement asks it tens of thousands of times — get an answer in
   * four compares instead of 310 segment projections.
   */
  onlyWithin = Number.POSITIVE_INFINITY,
): void {
  const n = path.xs.length
  out.s = 0
  out.u = 0
  out.off = Number.POSITIVE_INFINITY
  if (n < 2) return

  if (onlyWithin < Number.POSITIVE_INFINITY) {
    const ox = x < path.minX ? path.minX - x : x > path.maxX ? x - path.maxX : 0
    const oz = z < path.minZ ? path.minZ - z : z > path.maxZ ? z - path.maxZ : 0
    const box = Math.hypot(ox, oz)
    if (box > onlyWithin) {
      out.off = box
      return
    }
  }

  let bestD2 = Number.POSITIVE_INFINITY
  for (let i = 0; i < n - 1; i++) {
    const ax = path.xs[i]
    const az = path.zs[i]
    const seg = path.cum[i + 1] - path.cum[i]
    if (seg < 1e-9) continue
    const tx = path.stx[i]
    const tz = path.stz[i]
    let t = (x - ax) * tx + (z - az) * tz
    if (t < 0) t = 0
    else if (t > seg) t = seg
    const px = ax + tx * t
    const pz = az + tz * t
    const dx = x - px
    const dz = z - pz
    const d2 = dx * dx + dz * dz
    if (d2 >= bestD2) continue
    bestD2 = d2
    out.s = path.cum[i] + t
    // Landward normal is (tz, -tx); the dot product carries the sign.
    out.u = dx * tz + dz * -tx
  }
  out.off = Math.sqrt(bestD2)
}

/* -------------------------------------------------------------------------- */
/* The lateral band plan                                                       */
/* -------------------------------------------------------------------------- */

/**
 * How the 7 m clear corridor is divided across its width, as signed LANDWARD
 * offsets from the centreline (positive = away from the water).
 *
 * Three bands with real gaps between them, because the one thing a numeric
 * check will not forgive is two people standing in the same place. The gaps are
 * 0.70 m centre-to-centre at their narrowest, which leaves 0.28 m of air
 * between two 0.42 m pairs of shoulders.
 *
 * Keep-left is why the streams sit where they do. Walking north the water is on
 * your right, so keeping left puts you on the LAND side; walking south it is on
 * your left, so keeping left puts you by the RAILING. That is also the pleasant
 * way round -- the people strolling back towards town get the view.
 */
export type PromenadeBands = {
  /** People standing at the water's edge. Landward offsets, both negative. */
  railOuter: number
  railInner: number
  /** The south-bound stream, nearest the water after the railing. */
  southOuter: number
  southInner: number
  /** The north-bound stream, on the land side. */
  northInner: number
  northOuter: number
}

export function promenadeBands(path: PromenadePath): PromenadeBands {
  const limit = path.limit
  return {
    railOuter: -limit,
    railInner: -(limit - 0.5),
    southOuter: -(limit - 1.2),
    southInner: -(limit - 2.7),
    northInner: limit - 2.7,
    northOuter: limit,
  }
}

/* -------------------------------------------------------------------------- */
/* Keep-outs                                                                   */
/* -------------------------------------------------------------------------- */

type Footprint = {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  ring: readonly (readonly [number, number])[]
}

/**
 * The window of the survey this scene actually composes into. Fort Kochi has
 * 447 surveyed footprints spread over three kilometres; testing a crowd of a
 * thousand against all of them, repeatedly, is pointless when the composed
 * frame is 800 m across.
 */
const FRAME = { minX: -420, maxX: 420, minZ: -420, maxZ: 620 } as const

let footprints: Footprint[] | null = null

function buildFootprints(): Footprint[] {
  const out: Footprint[] = []
  for (const building of getBuildings()) {
    const ring = building.points
    if (ring.length < 3) continue
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (const [x, z] of ring) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
    if (maxX < FRAME.minX || minX > FRAME.maxX) continue
    if (maxZ < FRAME.minZ || minZ > FRAME.maxZ) continue
    out.push({ minX, maxX, minZ, maxZ, ring })
  }
  return out
}

function pointInRing(ring: readonly (readonly [number, number])[], x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

function distanceToRing(
  ring: readonly (readonly [number, number])[],
  x: number,
  z: number,
): number {
  let best = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j][0]
    const az = ring[j][1]
    const bx = ring[i][0]
    const bz = ring[i][1]
    const ex = bx - ax
    const ez = bz - az
    const len2 = ex * ex + ez * ez
    let t = len2 > 1e-12 ? ((x - ax) * ex + (z - az) * ez) / len2 : 0
    if (t < 0) t = 0
    else if (t > 1) t = 1
    const d = Math.hypot(x - (ax + ex * t), z - (az + ez * t))
    if (d < best) best = d
  }
  return best
}

/**
 * Is this point inside a surveyed building, or within `margin` of its wall?
 *
 * Build-time only -- it walks every footprint in the frame and is far too slow
 * for a frame loop. Nobody is ever steered into a building at runtime because
 * nobody is ever placed near one.
 */
export function insideBuilding(x: number, z: number, margin = 0.6): boolean {
  if (!footprints) footprints = buildFootprints()
  for (const f of footprints) {
    if (x < f.minX - margin || x > f.maxX + margin) continue
    if (z < f.minZ - margin || z > f.maxZ + margin) continue
    if (pointInRing(f.ring, x, z)) return true
    if (distanceToRing(f.ring, x, z) <= margin) return true
  }
  return false
}

/** The composed water: the channel under the bridge and the open backwaters. */
const WATER_RINGS: readonly (readonly (readonly [number, number])[])[] = [CHANNEL, OPEN_WATER]

/** Is this point in the backwaters, or within `margin` of the edge of them? */
export function insideWater(x: number, z: number, margin = 0.6): boolean {
  for (const ring of WATER_RINGS) {
    if (pointInRing(ring, x, z)) return true
    if (margin > 0 && distanceToRing(ring, x, z) <= margin) return true
  }
  return false
}

/**
 * Somewhere a promenade person may actually stand: on the paving, out of the
 * water, and not inside one of the surveyed footprints the composed walkway
 * happens to cross.
 *
 * It DOES cross one. `composition.ts` is explicit that the walkway's position
 * is composed to the client's reference rather than surveyed, and the price of
 * that is a 33 m apartment block standing across the corridor's north end at
 * x 10..54, z -165..-116. This function is what keeps the crowd out of it; the
 * gap that leaves in the stream is reported rather than papered over.
 */
export function promenadeSpotIsClear(x: number, z: number): boolean {
  return !insideBuilding(x, z, 0.6) && !insideWater(x, z, 0.4)
}

/**
 * The longest stretch of the promenade a stream can actually use, as arc
 * lengths [from, to].
 *
 * Found by probing rather than written down, so that moving the walkway or a
 * footprint moves this with it instead of silently stranding a hundred people
 * inside a wall. Each metre is tested across the full width of the corridor;
 * one blocked probe blocks the metre, because a stream is as wide as its band
 * plan and a partial blockage would push people out of their lane.
 *
 * On the composition as it stands this returns [0, ~556] of 619: the last
 * 63 m are lost, 36 m of it to a surveyed apartment block the composed walkway
 * runs through and 13 m of it to the channel the bridge crosses, with the
 * margins in between. That is a composition conflict, not a crowd bug.
 */
export function promenadeFlowWindow(path: PromenadePath): PromenadeWindow {
  if (cachedWindow) return cachedWindow
  const out = createPromenadeSample()
  const probes = [-path.limit, -path.limit * 0.5, 0, path.limit * 0.5, path.limit]
  let best = { from: 0, to: 0 }
  let runStart = -1
  const step = 1
  for (let s = 0; s <= path.length + 1e-9; s += step) {
    samplePromenade(path, Math.min(s, path.length), out)
    let clear = true
    for (const u of probes) {
      if (!promenadeSpotIsClear(out.x + out.nx * u, out.z + out.nz * u)) {
        clear = false
        break
      }
    }
    if (clear) {
      if (runStart < 0) runStart = s
      if (s - runStart > best.to - best.from) best = { from: runStart, to: s }
    } else {
      runStart = -1
    }
  }
  // Keep the stream a body's width clear of whatever ended the run.
  const inset = 0.8
  const from = Math.min(best.from + inset, path.length)
  const to = Math.max(best.to - inset, from)
  cachedWindow = { from, to, span: to - from }
  return cachedWindow
}

/** Clears the memoised tables. Tests only. */
export function resetPromenadeCache(): void {
  cached = null
  cachedWindow = null
  footprints = null
}
