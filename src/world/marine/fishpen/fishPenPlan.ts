/**
 * The fish pen in the Pappanji's bay: the bright fish live ONLY in the bay
 * water round his island (between the island shore and the bay's own walls),
 * and ONE straight fence line closes the bay's mouth to the canal, so the fish
 * stay in and the boats keep the canal. The island stands on that line, so the
 * fence is two runs: west bank to island, island to east bank.
 *
 * Pure data and maths. No three.js objects, no React, no clock: the component
 * builds the meshes once from these numbers and the fish move in the vertex
 * shader. The GLSL swim maths is a line-for-line copy of `fishPositionAt`
 * below, so the test can prove in plain Node that no fish leaves the bay.
 *
 * Everything is derived from `ISLAND_BAY` (with its rounded mouth corners)
 * and the island outline, so reshaping either moves the fence and the fish.
 *
 * MOVED IN (2026-12-25), from an in-game screenshot: "why the fence have some
 * gap from the land, touch the land and pappanji, move left in the image". It
 * used to stand 1.5 m OUT in the canal, south of the bank line, clear of the
 * island, ending in open water off the two mouth corners: its ends stopped
 * where the rounded corners leave the bank, 1.5 m short of the quay wall, and
 * a 2 m strip of water ran between it and the island. It now stands
 * `FENCE_IN` metres INSIDE the mouth, across the island's south shore: each
 * run is cut where the line meets the bay wall (on the rounded corner, which
 * it crosses at about 57 degrees) and the island's waterline, and tucked a
 * little into both (`LAND_TUCK`, `ISLAND_TUCK`) so no water shows at either
 * end.
 */

import { CHANNEL, CHANNEL_NORTH_BANK_Z, ISLAND_BAY, ISLAND_CENTRE } from '../composition'
import { ISLAND_OUTLINE, islandRadiusAt, SKIRT_RUN, WATER_Y } from '../island/islandSite'
import { createRng } from '../../layout'

export type Vec2 = readonly [number, number]

/* ------------------------------------------------------------ numbers --- */

export const FISH_PEN_SEED = 0xf15e
/** Still-water level, world y. The scene mounts the water at -2.4. */
export const PEN_WATER_Y = WATER_Y
/** The island centre. */
export const PEN_CENTRE: Vec2 = ISLAND_CENTRE
/** The canal's north bank, world z: the bay's mouth line. */
export const BANK_Z = CHANNEL_NORTH_BANK_Z
/** The fence stands this far IN from the bank line, into the bay, metres. */
export const FENCE_IN = 1.5
/** Each run's land end goes this far past the bay wall's face, metres (into the wall). */
export const LAND_TUCK = 0.15
/** Each run's island end goes this far past the island's waterline, metres, along the line: the line meets the shore at a shallow angle. */
export const ISLAND_TUCK = 0.5
/** Post spacing along the fence, metres (evened out along the line). */
export const POST_SPACING = 2.4
/** Post top above still water, metres. */
export const POST_ABOVE_WATER = 0.9
/** Post foot, world y (well under the surface). */
export const POST_FOOT_Y = PEN_WATER_Y - 1.9
/** Top rope above still water, metres. */
export const ROPE_ABOVE_WATER = 0.78
/** The net hangs this far below still water, metres. */
export const NET_DEPTH = 1.8
/** Floats along the waterline rope, roughly this far apart, metres. */
export const FLOAT_SPACING = 1.2
/** Fish keep this far off the bay walls, metres. */
export const BANK_KEEP = 1.0

/** No fish comes nearer the island's waterline than this, metres (its mud skirt, and some). */
export const ISLAND_KEEP = SKIRT_RUN + 0.4
/** No fish body comes nearer the mouth line or the net than this, metres. */
export const NET_KEEP = 0.3

export const SMALL_SCHOOLS = 20
export const SCHOOL_SIZE = 24
export const SMALL_FISH_COUNT = SMALL_SCHOOLS * SCHOOL_SIZE
export const BIG_FISH_COUNT = 6

/** Swim depth below still water, metres: shallow, so they read from above. */
export const MIN_DEPTH = 0.3
export const MAX_DEPTH = 1.5

/** Draw calls this module adds: fence (posts+ropes+floats), net, small fish, big fish. */
export const FISH_PEN_DRAW_CALLS = 4

/* ----------------------------------------------------------- geometry --- */

/** Even-odd test. Indexed, not destructured: destructuring was 15 µs a call. */
function inPolygon(x: number, z: number, poly: readonly Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i]
    const pj = poly[j]
    const xi = pi[0]
    const zi = pi[1]
    const xj = pj[0]
    const zj = pj[1]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

/** Distance from a point to a polyline (closed: also the last-to-first edge). */
function distToLine(x: number, z: number, pts: readonly Vec2[], closed: boolean): number {
  let best = Infinity
  const n = closed ? pts.length : pts.length - 1
  for (let i = 0; i < n; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    const ax = a[0]
    const az = a[1]
    const dx = b[0] - ax
    const dz = b[1] - az
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t))
    if (d < best) best = d
  }
  return best
}

/** True over the canal or the Pappanji's bay. */
export function inChannel(x: number, z: number): boolean {
  return inPolygon(x, z, CHANNEL)
}

/** Distance to the nearest bank of the canal/bay, metres. */
export function distToBank(x: number, z: number): number {
  return distToLine(x, z, CHANNEL, true)
}

/** True inside the bay: the water cut north of the canal's bank line. */
export function inBay(x: number, z: number): boolean {
  return z < BANK_Z && inPolygon(x, z, ISLAND_BAY)
}

/** True behind the fence: in the bay and north of the fence line. */
export function behindFence(x: number, z: number): boolean {
  return z < FENCE_Z && inBay(x, z)
}

/** Distance to the bay's walls (not its open mouth), metres. */
export function distToBayWall(x: number, z: number): number {
  return distToLine(x, z, ISLAND_BAY, false)
}

/** Metres outside the island's waterline, along the bearing from its centre. Negative on the island. */
export function islandClearance(x: number, z: number): number {
  const dx = x - PEN_CENTRE[0]
  const dz = z - PEN_CENTRE[1]
  const d = Math.hypot(dx, dz)
  if (d < 1e-9) return -islandRadiusAt(0)
  return d - islandRadiusAt(Math.atan2(dz, dx))
}

/* -------------------------------------------------------------- fence --- */

/** The fence's line, world z: `FENCE_IN` into the bay from the bank line. */
export const FENCE_Z = BANK_Z - FENCE_IN

/** Every x where the line z = `zLine` crosses an edge of `pts`, ascending. */
function crossingsAtZ(pts: readonly Vec2[], closed: boolean, zLine: number): number[] {
  const xs: number[] = []
  const n = closed ? pts.length : pts.length - 1
  for (let i = 0; i < n; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    if (a[1] > zLine === b[1] > zLine) continue
    xs.push(a[0] + ((b[0] - a[0]) * (zLine - a[1])) / (b[1] - a[1]))
  }
  return xs.sort((p, q) => p - q)
}

/** Where the fence line meets the bay wall, west then east (on the rounded mouth corners). */
const WALL_X = (() => {
  const xs = crossingsAtZ(ISLAND_BAY, false, FENCE_Z)
  if (xs.length < 2) throw new Error('fish pen: the fence line misses the bay walls')
  return [xs[0], xs[xs.length - 1]] as const
})()

/** Where the fence line meets the island's waterline, west then east. */
const ISLAND_SHORE_X = (() => {
  const xs = crossingsAtZ(ISLAND_OUTLINE, true, FENCE_Z)
  if (xs.length < 2) throw new Error('fish pen: the fence line misses the island')
  return [xs[0], xs[xs.length - 1]] as const
})()

/**
 * The fence: two straight, open runs on one line across the bay mouth, west
 * bank to island and island to east bank, each tucked into the land it meets.
 */
export const FENCE_RUNS: readonly (readonly [Vec2, Vec2])[] = [
  [
    [WALL_X[0] - LAND_TUCK, FENCE_Z],
    [ISLAND_SHORE_X[0] + ISLAND_TUCK, FENCE_Z],
  ],
  [
    [ISLAND_SHORE_X[1] - ISLAND_TUCK, FENCE_Z],
    [WALL_X[1] + LAND_TUCK, FENCE_Z],
  ],
]

/** Length of one run, metres. */
export function runLength(run: readonly [Vec2, Vec2]): number {
  return Math.hypot(run[1][0] - run[0][0], run[1][1] - run[0][1])
}

/** Both runs together, metres. */
export const FENCE_LENGTH = FENCE_RUNS.reduce((sum, run) => sum + runLength(run), 0)

/** A point at arc length `s` (0..runLength, clamped) along one run. */
export function runPointAt(run: readonly [Vec2, Vec2], s: number): Vec2 {
  const len = runLength(run)
  const t = len > 0 ? Math.min(1, Math.max(0, s / len)) : 0
  return [run[0][0] + (run[1][0] - run[0][0]) * t, run[0][1] + (run[1][1] - run[0][1]) * t]
}

/** Post positions per run, evenly along it, both ends included. */
export function planFencePosts(): Vec2[][] {
  return FENCE_RUNS.map((run) => {
    const len = runLength(run)
    const gaps = Math.max(1, Math.round(len / POST_SPACING))
    const out: Vec2[] = []
    for (let i = 0; i <= gaps; i++) out.push(runPointAt(run, (i / gaps) * len))
    return out
  })
}

/* --------------------------------------------------------------- bay --- */

/**
 * The penned water, a closed polygon in world metres: the bay wall, cut off
 * and closed by the fence line (`FENCE_Z`) across the mouth. The fish swim in
 * it, island excepted. (The sliver between the fence and the bank line is
 * canal side: no fish, not see-through.)
 */
export const BAY_POLYGON: readonly Vec2[] = (() => {
  // Sutherland-Hodgman against the half-plane z <= FENCE_Z.
  const out: Vec2[] = []
  for (let i = 0; i < ISLAND_BAY.length; i++) {
    const a = ISLAND_BAY[i]
    const b = ISLAND_BAY[(i + 1) % ISLAND_BAY.length]
    const aIn = a[1] <= FENCE_Z
    const bIn = b[1] <= FENCE_Z
    if (aIn) out.push([a[0], a[1]])
    if (aIn !== bIn) out.push([a[0] + ((b[0] - a[0]) * (FENCE_Z - a[1])) / (b[1] - a[1]), FENCE_Z])
  }
  return out
})()

/** The water the fish swim in, for the water module's see-through window. */
export const FISH_PEN_WINDOW: { readonly kind: 'polygon'; readonly points: readonly Vec2[] } = {
  kind: 'polygon',
  points: BAY_POLYGON,
}

/** Bounding box of the bay. */
const BAY_BOX = (() => {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of BAY_POLYGON) {
    minX = Math.min(minX, p[0])
    maxX = Math.max(maxX, p[0])
    minZ = Math.min(minZ, p[1])
    maxZ = Math.max(maxZ, p[1])
  }
  return { minX, maxX, minZ, maxZ }
})()

/** Bounding circle of the bay and fence, for culling. */
export const PEN_BOUNDS = (() => {
  const x = (BAY_BOX.minX + BAY_BOX.maxX) / 2
  const z = (BAY_BOX.minZ + FENCE_Z) / 2
  return { x, z, radius: Math.hypot(BAY_BOX.maxX - x, FENCE_Z - z) }
})()

/**
 * True if a point is in the bay's water with `margin` metres to spare: inside
 * the bay and `margin` back from the fence line, `BANK_KEEP + margin` off the
 * walls and `ISLAND_KEEP + margin` off the island.
 */
export function inPen(x: number, z: number, margin = 0): boolean {
  if (z > FENCE_Z - margin) return false
  if (islandClearance(x, z) < ISLAND_KEEP + margin) return false
  if (!inPolygon(x, z, BAY_POLYGON)) return false
  return distToBayWall(x, z) >= BANK_KEEP + margin
}

/* --------------------------------------------------------------- fish --- */

/**
 * One fish. It swims an ellipse (centre, semi-axes, rotation) at angular
 * speed `omega` (sign = direction), `lateral` metres to the left of the loop
 * with a small `wobble`, `depth` metres down with a gentle `bob`.
 */
export type Fish = {
  cx: number
  cz: number
  a: number
  b: number
  rot: number
  omega: number
  phase: number
  depth: number
  lateral: number
  wobble: number
  bob: number
  /** Body length, metres. */
  length: number
  /** Body colour and second (pattern) colour, sRGB hex. */
  color: string
  color2: string
  /** 0 plain, 1 cross bands, 2 lengthwise stripe, 3 two-tone tail, 4 blotches. */
  pattern: number
  /** Tail beat, rad/s. */
  beat: number
}

export type FishPos = { x: number; y: number; z: number; heading: number }

/**
 * Where a fish is at time `t`, seconds. THE SAME MATHS AS THE VERTEX SHADER
 * in `fishGeometry.ts` (`FISH_SWIM_GLSL`): change one, change both.
 */
export function fishPositionAt(f: Fish, t: number): FishPos {
  const phi = f.phase + f.omega * t
  const cr = Math.cos(f.rot)
  const sr = Math.sin(f.rot)
  const lx = f.a * Math.cos(phi)
  const lz = f.b * Math.sin(phi)
  const dir = Math.sign(f.omega) || 1
  const tx = -f.a * Math.sin(phi) * dir
  const tz = f.b * Math.cos(phi) * dir
  let fx = cr * tx - sr * tz
  let fz = sr * tx + cr * tz
  const fl = Math.hypot(fx, fz) || 1
  fx /= fl
  fz /= fl
  // Left of travel, matching the shader's side vector (-fz, fx).
  const lat = f.lateral + f.wobble * Math.sin(t * 1.3 + f.phase * 3.0)
  const x = f.cx + cr * lx - sr * lz - fz * lat
  const z = f.cz + sr * lx + cr * lz + fx * lat
  const y = PEN_WATER_Y - f.depth + f.bob * Math.sin(t * 0.9 + f.phase * 2.0)
  return { x, y, z, heading: Math.atan2(fz, fx) }
}

/**
 * True if the whole loop, both offset edges of it, stays in the pen with half
 * the body length plus `NET_KEEP` to spare (mouth line, walls, island). Sampled every ~0.3 m.
 */
export function loopInsidePen(f: Fish): boolean {
  const perimeter = Math.PI * (f.a + f.b)
  // A coarse pass first: most rejected candidates fail it, cheaply.
  return loopSamplesInside(f, 24) && loopSamplesInside(f, Math.max(48, Math.ceil(perimeter / 0.3)))
}

function loopSamplesInside(f: Fish, n: number): boolean {
  const reach = Math.abs(f.lateral) + f.wobble
  const margin = f.length / 2 + NET_KEEP
  const cr = Math.cos(f.rot)
  const sr = Math.sin(f.rot)
  for (let k = 0; k < n; k++) {
    const phi = (k / n) * Math.PI * 2
    const lx = f.a * Math.cos(phi)
    const lz = f.b * Math.sin(phi)
    const tx = -f.a * Math.sin(phi)
    const tz = f.b * Math.cos(phi)
    let fx = cr * tx - sr * tz
    let fz = sr * tx + cr * tz
    const fl = Math.hypot(fx, fz) || 1
    fx /= fl
    fz /= fl
    const px = f.cx + cr * lx - sr * lz
    const pz = f.cz + sr * lx + cr * lz
    if (!inPen(px - fz * reach, pz + fx * reach, margin)) return false
    if (!inPen(px + fz * reach, pz - fx * reach, margin)) return false
    if (!inPen(px, pz, margin)) return false
  }
  return true
}

type Species = { color: string; color2: string; pattern: number }

/** Reef-bright small fish. */
export const SMALL_SPECIES: readonly Species[] = [
  { color: '#ff7a12', color2: '#ffffff', pattern: 1 }, // clownfish
  { color: '#ffd60a', color2: '#fff3a0', pattern: 0 }, // yellow tang
  { color: '#1f5bff', color2: '#ffd60a', pattern: 3 }, // blue tang
  { color: '#ff2340', color2: '#ffb3c0', pattern: 2 }, // red, pink stripe
  { color: '#00d8ff', color2: '#ff2a3a', pattern: 2 }, // neon
  { color: '#a040ff', color2: '#ffd000', pattern: 3 }, // royal gramma
  { color: '#62ff2e', color2: '#1f4dff', pattern: 1 }, // lime, blue bands
  { color: '#ff4fb0', color2: '#ffffff', pattern: 0 }, // pink
  { color: '#ffffff', color2: '#ff6a00', pattern: 4 }, // white-orange
  { color: '#ff9a00', color2: '#1a1a1a', pattern: 1 }, // orange, black bands
]

/** Big, slow, koi- and grouper-like. */
export const BIG_SPECIES: readonly Species[] = [
  { color: '#ffb000', color2: '#ffffff', pattern: 4 }, // gold koi
  { color: '#ffffff', color2: '#e8241c', pattern: 4 }, // kohaku
  { color: '#2b4fb0', color2: '#9fd4ff', pattern: 4 }, // spotted blue grouper
  { color: '#c9d6de', color2: '#5d7380', pattern: 2 }, // silver
  { color: '#ff6a10', color2: '#151515', pattern: 4 }, // black-orange koi
  { color: '#7fbf2a', color2: '#ffd84a', pattern: 3 }, // green-gold
]

type Loop = Pick<Fish, 'cx' | 'cz' | 'a' | 'b' | 'rot'>

/**
 * A candidate loop centred somewhere in the bay's water. `long` loops are
 * stretched along the ring round the island; the rest are round-ish.
 */
function sampleLoop(rng: () => number, long: boolean, big: boolean): Loop {
  const cx = BAY_BOX.minX + rng() * (BAY_BOX.maxX - BAY_BOX.minX)
  const cz = BAY_BOX.minZ + rng() * (FENCE_Z - BAY_BOX.minZ)
  if (long) {
    // Stretched round the island, along the ring of water.
    const rot = Math.atan2(cz - PEN_CENTRE[1], cx - PEN_CENTRE[0]) + Math.PI / 2 + (rng() - 0.5) * 0.3
    return { cx, cz, a: (big ? 3 : 2.5) + rng() * 3, b: (big ? 1.1 : 0.9) + rng() * 0.8, rot }
  }
  const lo = big ? 1.6 : 1.2
  const hi = big ? 2.4 : 2.4
  return { cx, cz, a: lo + rng() * (hi - lo), b: lo + rng() * (hi - lo), rot: rng() * Math.PI }
}

export type FishPlan = { small: Fish[]; big: Fish[]; longSchools: number }

/** Deterministic: same seed, same fish, every load. */
export function planFish(seed = FISH_PEN_SEED): FishPlan {
  const rng = createRng(seed)
  const small: Fish[] = []
  let longSchools = 0
  for (let sc = 0; sc < SMALL_SCHOOLS; sc++) {
    const species = SMALL_SPECIES[sc % SMALL_SPECIES.length]
    const wantLong = sc % 5 < 2
    const length = 0.34 + rng() * 0.18
    const lateralSpread = wantLong ? 0.4 : 0.3
    const wobble = 0.1
    const schoolDepth = MIN_DEPTH + 0.15 + rng() * 0.6
    const speed = (wantLong ? 0.7 : 0.55) + rng() * 0.35
    const dir = rng() < 0.5 ? -1 : 1
    let loop: Loop | null = null
    let long = false
    for (let tries = 0; tries < 6000 && !loop; tries++) {
      // A long school that will not fit becomes a small loop.
      long = wantLong && tries < 3000
      const candidate = sampleLoop(rng, long, false)
      const probe: Fish = {
        ...candidate, omega: 1, phase: 0, depth: 1, lateral: lateralSpread, wobble, bob: 0,
        length: length * 1.15, color: '', color2: '', pattern: 0, beat: 0,
      }
      if (loopInsidePen(probe)) loop = candidate
    }
    if (!loop) throw new Error(`fish pen: no room for school ${sc}`)
    if (long) longSchools++
    const mean = (loop.a + loop.b) / 2
    const omega = (dir * speed) / mean
    const start = rng() * Math.PI * 2
    // Spread the school along ~3 m of its loop.
    const spreadRad = Math.min(1.2, 3 / mean)
    for (let m = 0; m < SCHOOL_SIZE; m++) {
      small.push({
        ...loop,
        omega,
        phase: start - dir * rng() * spreadRad,
        depth: Math.min(MAX_DEPTH, Math.max(MIN_DEPTH, schoolDepth + (rng() - 0.5) * 0.5)),
        lateral: (rng() * 2 - 1) * lateralSpread,
        wobble,
        bob: 0.04 + rng() * 0.05,
        length: length * (0.85 + rng() * 0.3),
        color: species.color,
        color2: species.color2,
        pattern: species.pattern,
        beat: 7 + rng() * 4,
      })
    }
  }

  const big: Fish[] = []
  for (let i = 0; i < BIG_FISH_COUNT; i++) {
    const species = BIG_SPECIES[i % BIG_SPECIES.length]
    const length = 1.2 + rng() * 0.8
    const speed = 0.35 + rng() * 0.25
    const dir = rng() < 0.5 ? -1 : 1
    let fish: Fish | null = null
    for (let tries = 0; tries < 8000 && !fish; tries++) {
      const loop = sampleLoop(rng, tries < 4000, true)
      const candidate: Fish = {
        ...loop,
        omega: (dir * speed) / ((loop.a + loop.b) / 2),
        phase: rng() * Math.PI * 2,
        depth: 0.9 + rng() * 0.45,
        lateral: 0,
        wobble: 0.15,
        bob: 0.06,
        length,
        color: species.color,
        color2: species.color2,
        pattern: species.pattern,
        beat: 2.6 + rng() * 1.2,
      }
      if (loopInsidePen(candidate)) fish = candidate
    }
    if (!fish) throw new Error(`fish pen: no room for big fish ${i}`)
    big.push(fish)
  }
  return { small, big, longSchools }
}
