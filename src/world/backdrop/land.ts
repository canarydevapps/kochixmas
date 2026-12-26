/**
 * THE FAR LAND: where the world stops being sea.
 *
 * WHY. The owner, on the night opening shot (2026-12-25): open dark sea ran
 * round the land behind the Pappanji and the DJ stage, so the festival read as
 * an island floating in the ocean. "Don't let it look like an island in the
 * sea. Add buildings, forest and city, so it feels like Ernakulam / Kochi ...
 * paddy fields and farmland ... low graphics, because there's no entry there."
 * Then, on which sides stay water: "only the jetty side, and the section
 * behind the Flash Tower".
 *
 * WHAT THIS FILE IS. The shared PLAN of that land, and nothing that draws:
 *   - `OPEN_WATER_WEDGES`  the bearings that stay open water to the horizon;
 *   - `BACKDROP_LAND`      polygons of the far land everywhere else;
 *   - `BACKDROP_CITY_ZONES` where city buildings go (the skyline module places
 *                          its towers in these; `geometry.ts` here only lays
 *                          the ground, trees and lights);
 *   - `backdropGroundY`    the land's height, so anything stood on it sits on it.
 * Pure TypeScript, no three, so a test or another module can import it freely.
 *
 * BEARINGS are compass degrees measured from `BACKDROP_CENTRE` (the festival
 * land's own centre, `city/extent.ts`): 0 = north (-z), 90 = east (+x),
 * 180 = south (+z), 270 = west (-x).
 *
 * THE SEA SIDES, found from the code:
 *   jetty        40..140   The luxury-yacht jetty (`composition.JETTY`, x 52..77.5
 *                          at z -114.45, head pointing due east), the Water Metro
 *                          terminal (root (53.6, -48), yaw +x) and the beach
 *                          (x 54..100, z -239..-192, facing east) all look east
 *                          over `OPEN_WATER`. Every boat lane (`BOAT_LANES`) lies
 *                          between bearings 47 and 136. From the jetty head the
 *                          open arc is roughly 31..150 degrees.
 *   flashTower  140..215   The water south of the Flash Tower (I14, (9, -27); its
 *                          riders face north, so its back is to the south): the
 *                          south frontage water, x -200..70, z 22..150, and the
 *                          open sea past it. From the tower the arc runs east
 *                          round to about 223 degrees.
 * Everything else -- north behind the Pappanji and the DJ stage, the whole west
 * and the north-east across the backwater bay -- is land.
 *
 * WHERE THE LAND IS. On every land bearing, from the festival's own edge
 * (`LAND_EDGE` + `FESTIVAL_GAP`, flush with its ground: the owner on 2026-12-26,
 * "show land also here, not river in between") out to `BACKDROP_OUTER_RADIUS`,
 * with HOLES for the water that is the festival's (the canal is not one: it ends
 * inside the festival's land, just past the Thoppumpady Bridge -- the owner,
 * 2026-12-26: "yes fill land" -- and its old run to x = -300 is fields, palms
 * and lanes, `COUNTRY_LANES`):
 *   - the open backwaters (`OPEN_WATER`) + `OPEN_WATER_CLEARANCE`;
 *   - every boat lane + `LANE_CLEARANCE`.
 * DERIVED, not measured: move the land, the canal or the water and the far
 * land follows (the same lesson `city/extent.ts` spells out).
 *
 * UNREACHABLE. Nothing in navigation reads this file: `PLAY_BOUNDS`, the
 * boundary fence and `onLand` stop every player at the festival's edge, and
 * `tests/unit/backdropLand.test.ts` checks the walkable field never reaches
 * the far land.
 */

import { LAND_CENTRE, LAND_EDGE } from '../city/extent'
import { BOAT_LANES, CANAL_FILL, CHANNEL, OPEN_WATER } from '../marine/composition'

export type Vec2 = readonly [number, number]

/** The point every bearing here is measured from: the festival land's centre. */
export const BACKDROP_CENTRE: Vec2 = [LAND_CENTRE[0], LAND_CENTRE[1]]

/**
 * Metres between the festival's shore (`LAND_EDGE`) and the far land on the
 * land sides. Was a 70 m backwater strip; the owner on the 2026-12-26 shot
 * from above the rain tree: "show land also here, not river in between". The
 * far land now runs straight on from the festival ground, flush with it.
 */
export const FESTIVAL_GAP = 1
/** Metres the far land keeps off the open backwaters. */
export const OPEN_WATER_CLEARANCE = 25
/** Metres the far land keeps off every boat lane's centreline. */
export const LANE_CLEARANCE = 50
/**
 * How far the land runs, metres from `BACKDROP_CENTRE`. The camera's far plane
 * is 700 m and the fog is total by 620-660 m, and no camera stands more than
 * about 200 m from the centre, so the land's outer edge is never seen.
 */
export const BACKDROP_OUTER_RADIUS = 900
/** Bearing resolution of the plan, degrees. */
export const BEARING_STEP = 2
/** Metres from a water keep-out's edge to dry land (the bank ramp). */
export const SHORE_RAMP = 10
/** Shore distance from which a point counts as dry land you could build on. */
export const DRY_FROM = 8
/** Metres over which the far land rises from the festival's level to its own. */
export const FESTIVAL_BLEND = 40
/** Height of the dry lowland, metres (the festival ground is 0). */
export const LOWLAND_Y = 0.5
/** How deep the far land's ground sinks under water keep-outs (below the -3.0 horizon sea). */
export const SUNK_Y = -8
/** Just under the festival ground where the two meet, so they never z-fight. */
export const SEAM_Y = -0.06
export type OpenWaterWedge = {
  readonly name: 'jetty' | 'flashTower'
  /** Compass degrees from `BACKDROP_CENTRE`, clockwise from `from` to `to`. */
  readonly from: number
  readonly to: number
  readonly why: string
}

/** The bearings that stay open water out to the horizon. Everything else is land. */
export const OPEN_WATER_WEDGES: readonly OpenWaterWedge[] = [
  {
    name: 'jetty',
    from: 40,
    to: 140,
    why: 'the yacht jetty, the Water Metro, the beach and every boat lane face east over OPEN_WATER',
  },
  {
    name: 'flashTower',
    from: 140,
    to: 215,
    why: 'the water behind the Flash Tower: the south frontage water and the open sea past it',
  },
]

/** Compass bearing, degrees 0..360, of a world point from `BACKDROP_CENTRE`. */
export function bearingOf(x: number, z: number): number {
  const b = (Math.atan2(x - BACKDROP_CENTRE[0], -(z - BACKDROP_CENTRE[1])) * 180) / Math.PI
  return b < 0 ? b + 360 : b
}

/** Unit direction (dx, dz) of a compass bearing in degrees. */
export function bearingDir(bearing: number): Vec2 {
  const a = (bearing * Math.PI) / 180
  return [Math.sin(a), -Math.cos(a)]
}

/** World point at a bearing and radius from `BACKDROP_CENTRE`. */
export function atBearing(bearing: number, r: number): Vec2 {
  const [dx, dz] = bearingDir(bearing)
  return [BACKDROP_CENTRE[0] + dx * r, BACKDROP_CENTRE[1] + dz * r]
}

/** `Math.hypot` for two numbers, several times faster: the build asks it per point. */
export function dist2d(dx: number, dz: number): number {
  return Math.sqrt(dx * dx + dz * dz)
}

function norm360(b: number): number {
  const m = b % 360
  return m < 0 ? m + 360 : m
}

/** Is this bearing inside an open-water wedge? */
export function inOpenWaterWedge(bearing: number): boolean {
  const b = norm360(bearing)
  for (const w of OPEN_WATER_WEDGES) if (b >= w.from && b <= w.to) return true
  return false
}

/** Degrees from a bearing to the nearest open-wedge edge (0 inside a wedge). */
export function degreesToOpenWater(bearing: number): number {
  const b = norm360(bearing)
  if (inOpenWaterWedge(b)) return 0
  let best = 360
  for (const w of OPEN_WATER_WEDGES) {
    for (const e of [w.from, w.to]) {
      const d = Math.abs(b - e)
      best = Math.min(best, d, 360 - d)
    }
  }
  return best
}

/* ------------------------------------------------------------ geometry --- */

export function pointInPolygon(points: readonly Vec2[], x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, zi] = points[i]
    const [xj, zj] = points[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

function segDist2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const ex = bx - ax
  const ez = bz - az
  const len2 = ex * ex + ez * ez
  let t = len2 > 0 ? ((px - ax) * ex + (pz - az) * ez) / len2 : 0
  t = t < 0 ? 0 : t > 1 ? 1 : t
  const dx = ax + ex * t - px
  const dz = az + ez * t - pz
  return dx * dx + dz * dz
}

/**
 * A keep-out: a closed polygon (inside counts) or an open polyline, with `pad`
 * metres of clearance round its outline. Indexed once (segments into a grid of
 * buckets for distance, edges into z-bands for inside tests), because the
 * build asks it tens of thousands of times and the shapes have hundreds of
 * points (the canal's bay and the festival shore are rounded).
 */
type KeepOut = {
  readonly points: readonly Vec2[]
  readonly closed: boolean
  readonly pad: number
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
  /** Segment buckets: CELL-metre grid over the unpadded box. */
  readonly buckets: readonly (readonly number[])[]
  readonly cols: number
  readonly rows: number
  /** Edges by z-band (BAND metres) for the crossing test. */
  readonly bands: readonly (readonly number[])[]
  readonly seg: Float64Array
  /** Per-segment query stamp, so a long edge filed in many buckets is measured once. */
  readonly stamp: Uint32Array
}

let queryStamp = 0

/**
 * Keep-out distance queries made so far (a deterministic measure of the
 * build's work, for the tests: wall time on a loaded machine is not one).
 */
export function landQueryCount(): number {
  return queryStamp
}

const CELL = 32
const BAND = 8

function keepOut(points: readonly Vec2[], closed: boolean, pad: number): KeepOut {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const [x, z] of points) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minZ = Math.min(minZ, z)
    maxZ = Math.max(maxZ, z)
  }
  const n = points.length
  const count = closed ? n : n - 1
  const seg = new Float64Array(count * 4)
  const cols = Math.max(1, Math.ceil((maxX - minX) / CELL) + 1)
  const rows = Math.max(1, Math.ceil((maxZ - minZ) / CELL) + 1)
  const buckets: number[][] = Array.from({ length: cols * rows }, () => [])
  const bandCount = Math.max(1, Math.ceil((maxZ - minZ) / BAND) + 1)
  const bands: number[][] = Array.from({ length: bandCount }, () => [])
  for (let i = 0; i < count; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    seg.set([a[0], a[1], b[0], b[1]], i * 4)
    const c0 = Math.floor((Math.min(a[0], b[0]) - minX) / CELL)
    const c1 = Math.floor((Math.max(a[0], b[0]) - minX) / CELL)
    const r0 = Math.floor((Math.min(a[1], b[1]) - minZ) / CELL)
    const r1 = Math.floor((Math.max(a[1], b[1]) - minZ) / CELL)
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) buckets[r * cols + c].push(i)
    const b0 = Math.floor((Math.min(a[1], b[1]) - minZ) / BAND)
    const b1 = Math.floor((Math.max(a[1], b[1]) - minZ) / BAND)
    for (let k = b0; k <= b1; k++) bands[k].push(i)
  }
  return {
    points, closed, pad,
    minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad,
    buckets, cols, rows, bands, seg, stamp: new Uint32Array(count),
  }
}

function insideIndexed(k: KeepOut, x: number, z: number): boolean {
  const z0 = k.minZ + k.pad
  const band = Math.floor((z - z0) / BAND)
  if (band < 0 || band >= k.bands.length) return false
  let inside = false
  const s = k.seg
  for (const i of k.bands[band]) {
    const ax = s[i * 4], az = s[i * 4 + 1], bx = s[i * 4 + 2], bz = s[i * 4 + 3]
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside
  }
  return inside
}

/**
 * Signed clearance from a keep-out, metres: negative inside it (polygon or
 * within `pad`), positive outside, and `cap` for anything at least `cap`
 * clear (the exact value is never needed out there).
 */
function clearance(k: KeepOut, x: number, z: number, cap: number): number {
  if (x < k.minX - cap || x > k.maxX + cap || z < k.minZ - cap || z > k.maxZ + cap) return cap
  const reach = cap + k.pad
  const ox = k.minX + k.pad
  const oz = k.minZ + k.pad
  const c0 = Math.max(0, Math.floor((x - reach - ox) / CELL))
  const c1 = Math.min(k.cols - 1, Math.floor((x + reach - ox) / CELL))
  const r0 = Math.max(0, Math.floor((z - reach - oz) / CELL))
  const r1 = Math.min(k.rows - 1, Math.floor((z + reach - oz) / CELL))
  let best = reach * reach
  const s = k.seg
  const stamp = ++queryStamp
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      for (const i of k.buckets[r * k.cols + c]) {
        if (k.stamp[i] === stamp) continue
        k.stamp[i] = stamp
        const d2 = segDist2(x, z, s[i * 4], s[i * 4 + 1], s[i * 4 + 2], s[i * 4 + 3])
        if (d2 < best) best = d2
      }
    }
  }
  const d = Math.sqrt(best)
  if (k.closed && insideIndexed(k, x, z)) return -d - k.pad
  return Math.min(d - k.pad, cap)
}

/** The festival's own land: the far land starts `FESTIVAL_GAP` past it. */
export const FESTIVAL_KEEP_OUT: KeepOut = keepOut(LAND_EDGE, true, FESTIVAL_GAP)

/**
 * The water the far land keeps clear of: the open backwaters and the boat
 * lanes. Not the canal: it lies inside the festival's own land from its west
 * basin to the backwaters, so the two never meet.
 */
export const WATER_KEEP_OUTS: readonly KeepOut[] = [
  keepOut(OPEN_WATER, true, OPEN_WATER_CLEARANCE),
  ...BOAT_LANES.map((lane) => keepOut(lane, false, LANE_CLEARANCE)),
]

/** Everything the far land must stay clear of. Exported for the tests. */
export const BACKDROP_KEEP_OUTS: readonly KeepOut[] = [FESTIVAL_KEEP_OUT, ...WATER_KEEP_OUTS]

/** Signed metres from the nearest water keep-out (negative in it), capped at `cap`. */
export function waterClearance(x: number, z: number, cap = 40): number {
  let best = cap
  for (const k of WATER_KEEP_OUTS) {
    const c = clearance(k, x, z, best)
    if (c < best) best = c
  }
  return best
}

/** Signed metres from the festival land + gap (negative on it), capped at `cap`. */
export function festivalClearance(x: number, z: number, cap = 40): number {
  return clearance(FESTIVAL_KEEP_OUT, x, z, cap)
}

/** Is this point inside any keep-out (festival land, canal, open water, lanes)? */
export function inBackdropKeepOut(x: number, z: number): boolean {
  return festivalClearance(x, z, 1) < 0 || waterClearance(x, z, 1) < 0
}

/* ---------------------------------------------------------- noise/hash --- */

/** Deterministic hash of an integer pair to 0..1. */
export function hash2(i: number, j: number): number {
  let h = (Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** Smooth value noise, 0..1, period-free. */
export function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x)
  const iz = Math.floor(z)
  const fx = x - ix
  const fz = z - iz
  const ux = fx * fx * (3 - 2 * fx)
  const uz = fz * fz * (3 - 2 * fz)
  const a = hash2(ix, iz)
  const b = hash2(ix + 1, iz)
  const c = hash2(ix, iz + 1)
  const d = hash2(ix + 1, iz + 1)
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz
}

/* ------------------------------------------------------- inner radius --- */

const SAMPLES = Math.round(360 / BEARING_STEP)

/** Wedge-free bearings, clockwise: the gaps between the open-water wedges. */
export type LandRun = { readonly from: number; readonly to: number }

export const BACKDROP_RUNS: readonly LandRun[] = (() => {
  const ws = [...OPEN_WATER_WEDGES].sort((p, q) => p.from - q.from)
  const runs: LandRun[] = []
  for (let i = 0; i < ws.length; i++) {
    const end = ws[i].to
    const next = i + 1 < ws.length ? ws[i + 1].from : ws[0].from + 360
    if (next > end) runs.push({ from: end, to: next })
  }
  return runs
})()

/** Is this bearing inside a land run (from..to clockwise, wrapping past 360)? */
function runOf(bearing: number): LandRun | null {
  const b = norm360(bearing)
  for (const run of BACKDROP_RUNS) {
    const d = norm360(b - run.from)
    if (d <= run.to - run.from) return run
  }
  return null
}

/** Degrees inside a run from its nearer end (0 outside any run). */
export function degreesIntoRun(bearing: number): number {
  const run = runOf(bearing)
  if (!run) return 0
  const d = norm360(norm360(bearing) - run.from)
  return Math.min(d, run.to - run.from - d)
}

/**
 * Per bearing sample, the radius where the festival's land ends going
 * outward (plus `FESTIVAL_GAP`): where the far land STARTS on that bearing,
 * flush against the festival ground (every bearing; `backdropInnerRadius`
 * answers `Infinity` for the open-water wedges). (Water keep-outs further out are holes in the land, not its start:
 * `inBackdropLand` is the test for a point.)
 */
export const BACKDROP_INNER_RADIUS: Float32Array = (() => {
  const out = new Float32Array(SAMPLES).fill(Infinity)
  for (let i = 0; i < SAMPLES; i++) {
    const bearing = i * BEARING_STEP
    const [dx, dz] = bearingDir(bearing)
    const inside = (r: number) => insideIndexed(FESTIVAL_KEEP_OUT, BACKDROP_CENTRE[0] + dx * r, BACKDROP_CENTRE[1] + dz * r)
    // Coarse march in from well outside to the first point on the festival
    // land, then halve the step down to a quarter metre.
    let r = 600
    while (r > 0 && !inside(r)) r -= 8
    let step = 8
    while (step > 0.25) {
      step /= 2
      if (!inside(r + step)) continue
      r += step
    }
    out[i] = r + step + FESTIVAL_GAP
  }
  return out
})()

/**
 * Where the far land starts on a bearing, metres from the centre: the
 * festival's edge. `Infinity` in an open-water wedge.
 */
export function backdropInnerRadius(bearing: number): number {
  if (inOpenWaterWedge(bearing)) return Infinity
  return festivalEdgeRadius(bearing)
}

/** The festival's edge (+ gap) on any bearing, wedges included. */
function festivalEdgeRadius(bearing: number): number {
  const f = norm360(bearing) / BEARING_STEP
  const i0 = Math.floor(f) % SAMPLES
  const i1 = (i0 + 1) % SAMPLES
  const t = f - Math.floor(f)
  return BACKDROP_INNER_RADIUS[i0] + (BACKDROP_INNER_RADIUS[i1] - BACKDROP_INNER_RADIUS[i0]) * t
}

/**
 * The far land's extent, one polygon per run: the festival's edge out, the
 * outer arc back. The canal, the open backwaters and the boat lanes inside it
 * are HOLES: test points with `inBackdropLand`, not with these outlines.
 */
export const BACKDROP_LAND: readonly (readonly Vec2[])[] = BACKDROP_RUNS.map((run) => {
  const poly: Vec2[] = []
  for (let b = run.from; b <= run.to + 1e-6; b += BEARING_STEP) poly.push(atBearing(b, festivalEdgeRadius(b)))
  for (let b = run.to; b >= run.from - 1e-6; b -= BEARING_STEP) poly.push(atBearing(b, BACKDROP_OUTER_RADIUS))
  return poly
})

/* ---------------------------------------------------------- the ground --- */

/** Metres from the open-water wedge's edge (0 inside a wedge). */
function sideDistance(x: number, z: number): number {
  const r = dist2d(x - BACKDROP_CENTRE[0], z - BACKDROP_CENTRE[1])
  const deg = Math.min(degreesIntoRun(bearingOf(x, z)), 90)
  return r * Math.sin((deg * Math.PI) / 180)
}

/**
 * Distance from the far land's water edge, metres: the nearest water
 * keep-out (canal, open backwaters, boat lanes) or an open wedge's side.
 * Negative in the water. The festival's edge is NOT a shore: the land runs
 * on from it.
 */
export function shoreDistance(x: number, z: number): number {
  return Math.min(waterClearance(x, z), sideDistance(x, z))
}

/** Is this world point DRY far land: outside the festival, off the water, in a land bearing? */
export function inBackdropLand(x: number, z: number): boolean {
  const r = dist2d(x - BACKDROP_CENTRE[0], z - BACKDROP_CENTRE[1])
  if (r > BACKDROP_OUTER_RADIUS) return false
  if (!runOf(bearingOf(x, z))) return false
  if (festivalClearance(x, z, 1) < 0) return false
  return shoreDistance(x, z) >= DRY_FROM
}

/** Radius from the centre where the low hills start rising. */
export const HILLS_FROM = 470

/** 0..1, how much of a hill there is under this point (0 = lowland). */
export function hillAmount(x: number, z: number): number {
  const r = dist2d(x - BACKDROP_CENTRE[0], z - BACKDROP_CENTRE[1])
  const t = Math.min(Math.max((r - HILLS_FROM) / 300, 0), 1)
  return t * t * (3 - 2 * t)
}

function smooth01(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t
  return c * c * (3 - 2 * c)
}

/**
 * The far land's height at a world point, metres. Flush with the festival
 * ground where they meet; a bank sloping under the water at every water edge
 * (so the seam with the canal and the sea is wet, never a cliff); flat
 * lowland and paddy; low rolling hills far out. Sunk under the festival and
 * the water elsewhere. Defined everywhere.
 */
export function backdropGroundY(x: number, z: number): number {
  return groundYWith(x, z, shoreDistance(x, z), festivalClearance(x, z, FESTIVAL_BLEND))
}

/**
 * `backdropGroundY` given the point's `shoreDistance` and its
 * `festivalClearance(x, z, FESTIVAL_BLEND)`, for callers that already have them.
 */
export function groundYWith(x: number, z: number, shore: number, fest: number): number {
  if (shore <= -6) return SUNK_Y
  if (fest < 0 && shore > 0) {
    // Just under the festival's own ground; sunk where that ground is cut for the canal.
    return pointInPolygon(CHANNEL, x, z) ? SUNK_Y : -0.3
  }
  const r = dist2d(x - BACKDROP_CENTRE[0], z - BACKDROP_CENTRE[1])
  const b = bearingOf(x, z)
  // Paddy country is dead flat (the fields lie on it); elsewhere it rolls a little.
  const roll = 0.8 * valueNoise(x / 55, z / 55) * (1 - paddyWeight(b))
  const side = r * Math.sin((Math.min(degreesIntoRun(b), 90) * Math.PI) / 180)
  // Hills fade out toward a run's open-water ends, so no hill drops into the sea.
  const hill = hillAmount(x, z) * Math.min(Math.max((side - 40) / 220, 0), 1)
  const crest = 16 + 30 * valueNoise(x / 170 + 11, z / 170 - 4) + 8 * valueNoise(x / 60, z / 60)
  let dry = LOWLAND_Y + roll + hill * crest
  // From the festival's level up to the far land's own over FESTIVAL_BLEND m.
  dry = SEAM_Y + (dry - SEAM_Y) * smooth01(Math.max(fest, 0) / FESTIVAL_BLEND)
  // The bank: from SUNK_Y six metres out in the water up to dry at SHORE_RAMP.
  const bank = smooth01((shore + 6) / (SHORE_RAMP + 6))
  return SUNK_Y + (dry - SUNK_Y) * bank
}

/* --------------------------------------------------------- city zones --- */

export type CityZone = {
  readonly name: string
  /** True for the main Ernakulam city: the tallest, densest skyline goes here. */
  readonly primary: boolean
  /** Clockwise bearing span from `BACKDROP_CENTRE`, compass degrees. */
  readonly from: number
  readonly to: number
  /** Metres OUTWARD from the festival's edge that the zone covers, near and far. */
  readonly depth: readonly [number, number]
  /** 0..1, relative building density the zone asks for. */
  readonly density: number
  /** The zone's outline in world metres (shore-following sector). */
  readonly polygon: readonly Vec2[]
  readonly note: string
}

function zone(
  name: string,
  primary: boolean,
  from: number,
  to: number,
  depth: readonly [number, number],
  density: number,
  note: string,
): CityZone {
  const polygon: Vec2[] = []
  const span = norm360(to - from)
  const steps = Math.max(2, Math.round(span / BEARING_STEP))
  const edge = (k: number) => from + (span * k) / steps
  for (let k = 0; k <= steps; k++) {
    const b = edge(k)
    polygon.push(atBearing(b, Math.min(backdropInnerRadius(b) + depth[0], BACKDROP_OUTER_RADIUS)))
  }
  for (let k = steps; k >= 0; k--) {
    const b = edge(k)
    polygon.push(atBearing(b, Math.min(backdropInnerRadius(b) + depth[1], BACKDROP_OUTER_RADIUS)))
  }
  return { name, primary, from, to, depth, density, polygon, note }
}

/**
 * Where city buildings go. The skyline module puts its towers inside these
 * polygons (on `backdropGroundY`); this module keeps them free of its own
 * houses and only lays the urban ground, a few street trees and the night
 * lights under them.
 *
 * The main one is NORTH, on the land behind the Pappanji and
 * the DJ stage -- the direction the opening camera looks -- and on round the
 * north shore of the open-water bay, Marine Drive style. The polygons are drawn
 * from the festival's edge outward and include water holes (the bay): place
 * only where `inBackdropLand` is true as well. A smaller town sits
 * west-north-west (Mattancherry / Thoppumpady side).
 */
export const BACKDROP_CITY_ZONES: readonly CityZone[] = [
  zone('ernakulam', true, 336, 38, [30, 260], 1, 'Main city: Marine Drive skyline on the land north of the festival and round the bay.'),
  zone('mattancherry', false, 286, 316, [20, 160], 0.55, 'Older low town on the west shore; mid-rise, warmer colours.'),
]

/**
 * How far the filled canal's country strip reaches past the old banks, metres:
 * the clearance and bank the water used to need, so the town that lined the
 * canal keeps its line along the lane that replaced it.
 */
export const FILL_MARGIN = 4 + DRY_FROM

/** On the canal's filled west run (`composition.CANAL_FILL`), old banks included? */
export function onCanalFill(x: number, z: number, margin = FILL_MARGIN): boolean {
  const dx = Math.max(CANAL_FILL.minX - x, x - CANAL_FILL.maxX, 0)
  const dz = Math.max(CANAL_FILL.minZ - z, z - CANAL_FILL.maxZ, 0)
  return dx * dx + dz * dz < margin * margin
}

/** Width of a country lane, metres. */
export const LANE_WIDTH = 4.2

/**
 * The lanes laid over the filled canal, centrelines in world metres: one along
 * its old course from the festival's edge, one off to the south between the
 * fields, one north to the town.
 */
export const COUNTRY_LANES: readonly (readonly Vec2[])[] = [
  [[-160, -157], [-190, -159], [-216, -156], [-244, -158], [-272, -161], [-300, -158], [-326, -153]],
  [[-216, -156], [-221, -138], [-219, -118], [-226, -96]],
  [[-244, -158], [-240, -172], [-233, -184]],
]

const LANE_BOX = { minX: -336, maxX: -156, minZ: -194, maxZ: -86 }

/** Metres from the nearest country lane's centreline (Infinity well away from all of them). */
export function laneDistance(x: number, z: number): number {
  if (x < LANE_BOX.minX || x > LANE_BOX.maxX || z < LANE_BOX.minZ || z > LANE_BOX.maxZ) return Infinity
  let best = Infinity
  for (const lane of COUNTRY_LANES) {
    for (let i = 0; i + 1 < lane.length; i++) {
      best = Math.min(best, segDist2(x, z, lane[i][0], lane[i][1], lane[i + 1][0], lane[i + 1][1]))
    }
  }
  return Math.sqrt(best)
}

/** Is this world point inside a city zone? The filled canal is country, never city. */
export function inCityZone(x: number, z: number): CityZone | null {
  if (onCanalFill(x, z)) return null
  let bearing = -1
  for (let i = 0; i < BACKDROP_CITY_ZONES.length; i++) {
    const [minX, maxX, minZ, maxZ] = ZONE_BOXES[i]
    if (x < minX || x > maxX || z < minZ || z > maxZ) continue
    const c = BACKDROP_CITY_ZONES[i]
    if (bearing < 0) bearing = bearingOf(x, z)
    if (norm360(bearing - c.from) > norm360(c.to - c.from)) continue
    if (pointInPolygon(c.polygon, x, z)) return c
  }
  return null
}

const ZONE_BOXES = BACKDROP_CITY_ZONES.map((c) => {
  const xs = c.polygon.map((p) => p[0])
  const zs = c.polygon.map((p) => p[1])
  return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] as const
})

/**
 * Paddy country: bearings where the lowland is laid out as fields. West and
 * south-west (the Kumbalangi / Chellanam side) and a stretch north-west.
 */
export const PADDY_BEARINGS: readonly (readonly [number, number])[] = [
  [216, 282],
  [318, 334],
]

export function inPaddyBearing(bearing: number): boolean {
  const b = norm360(bearing)
  for (let i = 0; i < PADDY_BEARINGS.length; i++) if (b >= PADDY_BEARINGS[i][0] && b <= PADDY_BEARINGS[i][1]) return true
  return false
}

/** Paddy weight 0..1 for a bearing, with soft 6-degree edges. */
export function paddyWeight(bearing: number): number {
  let w = 0
  for (let d = -6; d <= 6; d += 3) if (inPaddyBearing(bearing + d)) w += 0.2
  return Math.min(w, 1)
}
