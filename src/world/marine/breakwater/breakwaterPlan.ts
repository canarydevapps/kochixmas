/**
 * The tetrapod breakwater: grey concrete four-legged blocks piled along EVERY
 * sea-facing edge of the land, the way the real Marine Drive sea edge looks.
 *
 * Pure placement + geometry. No clock, no per-frame work: the component builds
 * ONE InstancedMesh from `planTetrapods()` once.
 *
 * WHERE (2026-12-24, "put the stones everywhere"). Two kinds of edge:
 *
 *   - THE PROMENADE SEA WALL. A sloping band from the foot of the walkway's
 *     sea wall out into the water, the whole walkway: the south frontage from
 *     its west end, round the 20 m corner, and up the east side to the bridge.
 *     Four rows the whole way (the far west used to get two, which is the
 *     thin stretch the owner pointed at).
 *   - EVERY OTHER LAND EDGE THAT FACES THE SEA, found by walking the
 *     `OPEN_WATER` shoreline and keeping each stretch with land behind it that
 *     the walkway does not already front: the shore west of the walkway's end
 *     (out past the Tree Side fence to the land's west edge), the bridge
 *     apron's sea side, and the whole east shore of Party Side. Three rows,
 *     measured from the water's edge.
 *
 * WHERE NOT: the canal and the Pappanji bay (a calm canal with a quay wall,
 * and the fish pen is in the bay -- no stones there at all), the bridge, the
 * piers and their gates, the moored yacht and ferry, every boat lane's
 * corridor, the Party Side beach (`src/world/beach`, `BEACH_SHORE`) and the
 * Thoppumpady Bridge's landings (`src/world/bridges/thoppumpady`,
 * `THOPPUMPADY_LANDINGS`). Those last two are read at build time and fall back
 * to placeholder boxes while their modules do not exist yet.
 */

import { BufferGeometry, Float32BufferAttribute, Quaternion, Vector3 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { createRng } from '../../layout'
import { LAND_EDGE, onLand } from '../../city/extent'
import { LIGHTHOUSE_PLOT_BOUNDS } from '../../lighthouse/plot'
import {
  BOAT_LANES,
  BRIDGE,
  CHANNEL,
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
  JETTY,
  LANE_HALF_WIDTH,
  OPEN_WATER,
  WALKWAY,
} from '../composition'
import { APPROACH_LENGTH, DEFAULT_DECK_WIDTH, deckLength } from '../bridge/bridgeGeometry'
import { buildOffsetLine, buildRibbon, sampleOffsetLine, SEA_WALL_DROP, WALKWAY_WIDTH } from '../walkway/paving'
import { inJettyFootprint, JETTY_GATE } from '../jetty/jettySite'
import { inYachtFootprint } from '../yacht/yachtSite'
import {
  inWaterMetroFootprint,
  WATER_METRO_GATE,
  WATER_METRO_ROOT,
  WM_FERRY,
} from '../watermetro/waterMetroSite'

type P = readonly [number, number]

export const BREAKWATER_SEED = 0x7e7a
/** Hard cap on blocks: 1350 x 52 triangles = 70k, the budget. */
export const TETRAPOD_CAP = 1350
/** Band width out from the wall foot, metres. */
export const BAND_WIDTH = 5.5
/** Water level, world y. */
export const BREAKWATER_WATER_Y = -SEA_WALL_DROP
/** Clear water kept round piers, moored boats and lanes, metres. */
export const STRUCTURE_PAD = 4
export const LANE_MARGIN = 3
/** Clear water kept off the canal's mouth and banks, metres. */
export const CANAL_PAD = 2
/**
 * A shoreline point within this of the walkway's kerb, beside it rather than
 * past either end, is the promenade's own berm, which the promenade band
 * already covers. The berm is 2 m wide on the frontage and up to 2.95 m where
 * the straight water line cuts the promenade's bends.
 */
export const KERB_REACH = 3.2
/** Shoreline sampling step, metres. */
const SHORE_STEP = 0.5
/** A natural-shore stretch shorter than this is not worth a bank. */
const MIN_SHORE_RUN = 3

/** Leg length from the centre to the tip, metres, before per-block scale. */
const LEG = 0.95
const LEG_BASE_R = 0.42
const LEG_TIP_R = 0.24
/** Sides per leg. 5 sides + a 3-triangle tip cap, no buried base cap: 13 per leg. */
const RADIAL = 5

type Row = { d: number; layer: 0 | 1 }

/** The promenade bank: four rows, two layers, measured from the wall foot. */
const WALL_ROWS: readonly Row[] = [
  { d: 1.2, layer: 1 },
  { d: 2.5, layer: 1 },
  { d: 3.6, layer: 0 },
  { d: 4.6, layer: 0 },
]
/** The land's outer edge, past the fences, seen only from afar: one row. */
const OUTER_ROWS: readonly Row[] = [{ d: 1.0, layer: 1 }]
const OUTER_SPACING = 1.6
/** A natural shore: three rows from the water's edge. Cheaper, same look. */
const SHORE_ROWS: readonly Row[] = [
  { d: 0.9, layer: 1 },
  { d: 2.2, layer: 1 },
  { d: 3.5, layer: 0 },
]
const SPACING = 1.7

export type Tetrapod = {
  x: number
  y: number
  z: number
  /** Quaternion, xyzw. */
  q: readonly [number, number, number, number]
  scale: number
  /** Grey tone multiplier, ~0.8..1.1. */
  tone: number
}

/* ----------------------------------------------------------- geometry --- */

/** Surface of the pile at `d` metres out from the wall foot, world y. */
function slopeY(d: number): number {
  return -0.95 - (d / BAND_WIDTH) * 1.9
}

function distToPolyline(x: number, z: number, line: readonly P[]): number {
  let best = Infinity
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const dx = bx - ax
    const dz = bz - az
    const len2 = dx * dx + dz * dz || 1
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len2))
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)))
  }
  return best
}

export function inPolygon(x: number, z: number, poly: readonly P[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]
    const [xj, zj] = poly[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

/* ----------------------------------------- other agents' gaps, read live --- */

/** An axis-aligned box in world metres. */
export type GapBox = { minX: number; maxX: number; minZ: number; maxZ: number }

function axisKey(key: string, axis: 'x' | 'z'): boolean {
  const up = axis.toUpperCase()
  return (
    key === axis ||
    key === up ||
    key === `c${axis}` ||
    new RegExp(`^${axis}[0-9A-Z_]`).test(key) ||
    new RegExp(`[a-z0-9_]${up}$`).test(key)
  )
}

/**
 * Every [x, z] the value carries, however it is shaped: `[x, z]` pairs,
 * `{ x, z }` objects, or loose numeric fields whose names say x or z
 * (`minZ`, `z0`, `zSouth`...). Depth-limited. The two modules this reads are
 * being written right now by other agents, so the reader assumes nothing.
 */
function harvest(value: unknown, xs: number[], zs: number[], depth = 0): void {
  if (depth > 5 || value === null || value === undefined) return
  if (Array.isArray(value)) {
    if (value.length === 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
      if (Number.isFinite(value[0]) && Number.isFinite(value[1])) {
        xs.push(value[0])
        zs.push(value[1])
      }
      return
    }
    for (const v of value) harvest(v, xs, zs, depth + 1)
    return
  }
  if (typeof value !== 'object') return
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) continue
      // Names like `x`, `cx`, `x0`, `minX`, `xSouth`; and the same for z.
      // Widths, radii and lengths are not positions and are skipped.
      if (axisKey(key, 'x')) xs.push(v)
      else if (axisKey(key, 'z')) zs.push(v)
    } else {
      harvest(v, xs, zs, depth + 1)
    }
  }
}

/** The box round whatever positions `value` carries, at least `minSpan` each way. */
function boxOf(value: unknown, minSpan: number): GapBox | null {
  const xs: number[] = []
  const zs: number[] = []
  harvest(value, xs, zs)
  if (xs.length === 0 || zs.length === 0) return null
  const grow = (lo: number, hi: number): [number, number] => {
    const mid = (lo + hi) / 2
    const half = Math.max((hi - lo) / 2, minSpan / 2)
    return [mid - half, mid + half]
  }
  const [minX, maxX] = grow(Math.min(...xs), Math.max(...xs))
  const [minZ, maxZ] = grow(Math.min(...zs), Math.max(...zs))
  return { minX, maxX, minZ, maxZ }
}

function firstExport(modules: Record<string, Record<string, unknown>>, name: string): unknown {
  for (const path of Object.keys(modules).sort()) {
    const mod = modules[path]
    if (mod && name in mod && mod[name] !== undefined) return mod[name]
  }
  return undefined
}

// Read at build time, not imported by name: neither module may exist yet, and
// a static import of a missing file breaks the build. A glob that matches
// nothing is just `{}`.
const BEACH_MODULES = import.meta.glob<Record<string, unknown>>(
  ['../../beach/*.ts', '!../../beach/*.test.ts', '!../../beach/index.ts'],
  { eager: true },
)
const THOPPUMPADY_MODULES = import.meta.glob<Record<string, unknown>>(
  ['../../bridges/thoppumpady/*.ts', '!../../bridges/thoppumpady/*.test.ts', '!../../bridges/thoppumpady/index.ts'],
  { eager: true },
)

/**
 * Placeholder for the Party Side beach until `BEACH_SHORE` is published: the
 * east shore from just south of the lighthouse plot, 35 m south, out 25 m.
 */
const BEACH_PLACEHOLDER: GapBox = {
  minX: LIGHTHOUSE_PLOT_BOUNDS.minX,
  maxX: LIGHTHOUSE_PLOT_BOUNDS.maxX + 25,
  minZ: LIGHTHOUSE_PLOT_BOUNDS.maxZ,
  maxZ: LIGHTHOUSE_PLOT_BOUNDS.maxZ + 35,
}

/** Placeholder for the Thoppumpady Bridge's two landings: 8 m wide on each bank. */
const THOPPUMPADY_X = -126.5
const THOPPUMPADY_PLACEHOLDER: readonly GapBox[] = [CHANNEL_SOUTH_BANK_Z, CHANNEL_NORTH_BANK_Z].map(
  (z) => ({ minX: THOPPUMPADY_X - 4, maxX: THOPPUMPADY_X + 4, minZ: z - 6, maxZ: z + 6 }),
)

/**
 * The Party Side beach's shore, as a gap: no stones, and (for whoever builds
 * one) no edge wall. `source` says whether it came from the beach module.
 */
export const BEACH_GAP: { box: GapBox; source: 'beach' | 'placeholder' } = (() => {
  const shore = firstExport(BEACH_MODULES, 'BEACH_SHORE')
  const box = shore === undefined ? null : boxOf(shore, 8)
  if (!box) return { box: BEACH_PLACEHOLDER, source: 'placeholder' }
  // The span is a line along the shore; the gap reaches out over the water too.
  // Sanity: a shore has land just west of it. If the published x is not on a
  // shore (it has been seen at the backwaters' far edge, x = 560), keep the
  // beach's z span and take x from the lighthouse's shore instead.
  const midZ = (box.minZ + box.maxZ) / 2
  const onShore = onLand(box.minX - 1.5, midZ) && !inPolygon(box.minX - 1.5, midZ, OPEN_WATER)
  const minX = onShore ? box.minX - 4 : BEACH_PLACEHOLDER.minX
  const maxX = onShore ? box.maxX + 20 : BEACH_PLACEHOLDER.maxX
  return { box: { minX, maxX, minZ: box.minZ - 2, maxZ: box.maxZ + 2 }, source: 'beach' }
})()

/** The Thoppumpady Bridge's landings, as gaps. */
export const THOPPUMPADY_GAPS: { boxes: readonly GapBox[]; source: 'bridge' | 'placeholder' } = (() => {
  const landings = firstExport(THOPPUMPADY_MODULES, 'THOPPUMPADY_LANDINGS')
  if (landings !== undefined) {
    const items = Array.isArray(landings) && !(landings.length === 2 && typeof landings[0] === 'number')
      ? landings
      : typeof landings === 'object' && landings !== null && !Array.isArray(landings)
        ? Object.values(landings as Record<string, unknown>)
        : [landings]
    const boxes = items.map((item) => boxOf(item, 8)).filter((b): b is GapBox => b !== null)
    if (boxes.length > 0) {
      return { boxes: boxes.map((b) => ({ ...b, minZ: b.minZ - 3, maxZ: b.maxZ + 3 })), source: 'bridge' }
    }
  }
  return { boxes: THOPPUMPADY_PLACEHOLDER, source: 'placeholder' }
})()

function inBox(b: GapBox, x: number, z: number, pad = 0): boolean {
  return x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad
}

/** True inside a gap another module owns: the beach or a Thoppumpady landing. */
export function inSharedGap(x: number, z: number, pad = 0): boolean {
  if (inBox(BEACH_GAP.box, x, z, pad)) return true
  for (const b of THOPPUMPADY_GAPS.boxes) if (inBox(b, x, z, pad)) return true
  return false
}

/* -------------------------------------------------------------- gaps --- */

const CANAL_MIN_X = Math.min(...CHANNEL.map((p) => p[0]))
const CANAL_MAX_X = Math.max(...CHANNEL.map((p) => p[0]))
/** The Rainbow Bridge's footprint, apron foot to apron foot, plus a margin. */
const BRIDGE_REACH_Z = deckLength() / 2 + APPROACH_LENGTH + 1
const BRIDGE_HALF_X = DEFAULT_DECK_WIDTH / 2 + 1.5

/** True where a tetrapod may NOT go: piers, gates, moored boats, lanes, canal, bridge, shared gaps. */
export function breakwaterBlocked(x: number, z: number): boolean {
  // The canal, its mouth and the Pappanji bay: calm water with a quay wall,
  // and the fish pen. No stones in it or within CANAL_PAD of it.
  if (
    x >= CANAL_MIN_X - CANAL_PAD &&
    x <= CANAL_MAX_X + CANAL_PAD &&
    z >= CHANNEL_NORTH_BANK_Z - CANAL_PAD &&
    z <= CHANNEL_SOUTH_BANK_Z + CANAL_PAD
  ) {
    return true
  }
  if (inPolygon(x, z, CHANNEL)) return true
  if (Math.abs(x - BRIDGE[0]) < BRIDGE_HALF_X && Math.abs(z - BRIDGE[1]) < BRIDGE_REACH_Z) return true
  if (inJettyFootprint(x, z, STRUCTURE_PAD)) return true
  if (inYachtFootprint(x, z, STRUCTURE_PAD)) return true
  if (inWaterMetroFootprint(x, z, STRUCTURE_PAD)) return true
  // The two gates in the sea wall, plus a margin either side.
  const jr = JETTY[0]
  if (Math.abs(z - jr[1]) < JETTY_GATE.halfWidth + STRUCTURE_PAD && Math.abs(x - jr[0]) < 15) return true
  if (
    Math.abs(z - WATER_METRO_ROOT[1]) < WATER_METRO_GATE.halfWidth + STRUCTURE_PAD &&
    Math.abs(x - WATER_METRO_ROOT[0]) < 15
  ) {
    return true
  }
  // The moored ferry: 24 m along z, 7 m beam along x.
  if (
    Math.abs(x - WM_FERRY.x) < WM_FERRY.beam / 2 + STRUCTURE_PAD &&
    Math.abs(z - WM_FERRY.z) < WM_FERRY.length / 2 + STRUCTURE_PAD
  ) {
    return true
  }
  for (let i = 0; i < BOAT_LANES.length; i++) {
    if (distToPolyline(x, z, BOAT_LANES[i]) < (LANE_HALF_WIDTH[i] ?? 13) + LANE_MARGIN) return true
  }
  if (inSharedGap(x, z, 1)) return true
  return false
}

/* ---------------------------------------------------- the sea's edges --- */

/**
 * Is (x, z) on the promenade's berm: within `KERB_REACH` of the kerb, and
 * BESIDE it -- its nearest kerb point is not one of the kerb's two ends? Past
 * the ends is shore the promenade does not front, so the natural-shore bank
 * picks up exactly where the promenade's stops.
 */
function onPromenadeBerm(x: number, z: number, kerb: readonly P[]): boolean {
  let best = Infinity
  let atEnd = false
  const last = kerb.length - 2
  for (let i = 0; i <= last; i++) {
    const [ax, az] = kerb[i]
    const [bx, bz] = kerb[i + 1]
    const dx = bx - ax
    const dz = bz - az
    const len2 = dx * dx + dz * dz || 1
    const raw = ((x - ax) * dx + (z - az) * dz) / len2
    const t = Math.min(1, Math.max(0, raw))
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t))
    if (d < best) {
      best = d
      atEnd = (i === 0 && raw <= 0) || (i === last && raw >= 1)
    }
  }
  return best < KERB_REACH && !atEnd
}

/** One sample of a natural shore: a point on the waterline and the unit normal out to sea. */
export type ShorePoint = { x: number; z: number; wx: number; wz: number; s: number }

/**
 * A stretch of natural shore: land behind, sea in front, no promenade.
 * `shore` faces the backwaters (`OPEN_WATER`); `outer` is the land's own outer
 * edge (`LAND_EDGE`), facing the horizon sea, out past the fences.
 */
export type ShoreRun = { points: readonly ShorePoint[]; length: number; kind: 'shore' | 'outer' }

/** The walkway's sea-side kerb, the promenade band's wall foot. */
export function walkwayKerb(): readonly P[] {
  return buildRibbon(WALKWAY, WALKWAY_WIDTH, 1.1).right
}

/**
 * Walk a closed ring at `SHORE_STEP`, keep the samples `accept` likes, and
 * return the unbroken stretches of them. `seaInside` says whether the sea is
 * inside the ring (the water) or outside it (the land's edge).
 */
function walkRing(
  ring: readonly P[],
  seaInside: boolean,
  kind: ShoreRun['kind'],
  accept: (x: number, z: number, wx: number, wz: number) => boolean,
): ShoreRun[] {
  const runs: ShoreRun[] = []
  let current: ShorePoint[] = []
  const flush = () => {
    if (current.length > 1) {
      const length = current[current.length - 1].s - current[0].s
      if (length >= MIN_SHORE_RUN) runs.push({ points: current, length, kind })
    }
    current = []
  }
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) continue
    const tx = dx / len
    const tz = dz / len
    // Which normal points out to sea: test once, at the middle.
    let wx = tz
    let wz = -tx
    const mx = a[0] + dx / 2
    const mz = a[1] + dz / 2
    if (inPolygon(mx + wx * 0.3, mz + wz * 0.3, ring) !== seaInside) {
      wx = -wx
      wz = -wz
    }
    const steps = Math.max(1, Math.round(len / SHORE_STEP))
    for (let k = 0; k < steps; k++) {
      const t = (k / steps) * len
      const x = a[0] + tx * t
      const z = a[1] + tz * t
      if (accept(x, z, wx, wz)) current.push({ x, z, wx, wz, s: s + t })
      else flush()
    }
    s += len
  }
  flush()
  return runs
}

const inAnyWater = (x: number, z: number) => inPolygon(x, z, OPEN_WATER) || inPolygon(x, z, CHANNEL)

/**
 * Every sea-facing land edge the promenade does not front. Derived, not typed:
 *
 *   - `OPEN_WATER`'s edge wherever there is dry land behind it and it is not
 *     the walkway's berm: west of the frontage, the bridge apron, Party Side's
 *     east shore.
 *   - `LAND_EDGE`, the land's outer shoreline, wherever the sea in front of it
 *     is the horizon sea and not the backwaters or the canal (those are the
 *     first case, or the canal, which gets none): the land's west and north
 *     edges, out past the fences.
 *
 * Moves when the land, the water or the walkway does.
 */
export function naturalShoreRuns(): ShoreRun[] {
  const kerb = walkwayKerb()
  const shore = walkRing(OPEN_WATER, true, 'shore', (x, z, wx, wz) => {
    const lx = x - wx * 0.75
    const lz = z - wz * 0.75
    return onLand(lx, lz) && !inAnyWater(lx, lz) && !onPromenadeBerm(x, z, kerb)
  })
  const outer = walkRing(LAND_EDGE, false, 'outer', (x, z, wx, wz) => {
    const lx = x - wx * 0.75
    const lz = z - wz * 0.75
    const sx = x + wx * 1.5
    const sz = z + wz * 1.5
    return onLand(lx, lz) && !inAnyWater(lx, lz) && !onLand(sx, sz) && !inAnyWater(sx, sz)
  })
  return [...shore, ...outer]
}

function shoreAt(run: ShoreRun, s: number): ShorePoint {
  const pts = run.points
  const target = pts[0].s + Math.min(Math.max(s, 0), run.length)
  let lo = 0
  let hi = pts.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (pts[mid].s <= target) lo = mid
    else hi = mid
  }
  const a = pts[lo]
  const b = pts[hi]
  const span = b.s - a.s
  const t = span > 1e-9 ? Math.min(1, Math.max(0, (target - a.s) / span)) : 0
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, wx: a.wx, wz: a.wz, s: target }
}

/* ---------------------------------------------------------- placement --- */

type Rng = () => number

function makeBlock(rng: Rng, x: number, z: number, across: number, layer: 0 | 1, q: Quaternion, axis: Vector3): Tetrapod {
  axis.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1)
  if (axis.lengthSq() < 1e-6) axis.set(0, 1, 0)
  axis.normalize()
  q.setFromAxisAngle(axis, rng() * Math.PI * 2)
  const scale = 0.85 + rng() * 0.35
  const pile = slopeY(across) - (layer === 0 ? 0.55 : 0) + (rng() - 0.5) * 0.2
  // Never a leg tip above the wall top / bank: no new walkable surface.
  const y = Math.min(pile, -0.05 - scale)
  return { x, y, z, q: [q.x, q.y, q.z, q.w], scale, tone: 0.82 + rng() * 0.26 }
}

/** Deterministic placement. Same seed, same blocks, every load. */
export function planTetrapods(seed = BREAKWATER_SEED): Tetrapod[] {
  const rng = createRng(seed)
  const half = WALKWAY_WIDTH / 2
  const ribbon = buildRibbon(WALKWAY, WALKWAY_WIDTH, 1.1)
  const out: Tetrapod[] = []
  const q = new Quaternion()
  const axis = new Vector3()

  // 1. The promenade's sea wall, the whole walkway.
  for (const row of WALL_ROWS) {
    // Water is on the RIGHT of travel: negative offsets along the left normal.
    const line = buildOffsetLine(ribbon, -(half + row.d), half)
    const phase = rng() * SPACING
    for (let s = phase; s < line.length; s += SPACING) {
      if (out.length >= TETRAPOD_CAP) return out
      const p = sampleOffsetLine(line, s + (rng() - 0.5) * 0.5)
      // Jitter across the band too, staying inside it.
      const across = Math.min(BAND_WIDTH, Math.max(0.6, row.d + (rng() - 0.5) * 0.5))
      const dd = across - row.d
      const x = p.x - p.nx * dd
      const z = p.z - p.nz * dd
      if (breakwaterBlocked(x, z)) {
        rng(); rng(); rng(); rng(); rng()
        continue
      }
      out.push(makeBlock(rng, x, z, across, row.layer, q, axis))
    }
  }

  // 2. Every other sea-facing shore.
  for (const run of naturalShoreRuns()) {
    const outer = run.kind === 'outer'
    const spacing = outer ? OUTER_SPACING : SPACING
    for (const row of outer ? OUTER_ROWS : SHORE_ROWS) {
      const phase = rng() * spacing
      for (let s = phase; s < run.length; s += spacing) {
        if (out.length >= TETRAPOD_CAP) return out
        const p = shoreAt(run, s + (rng() - 0.5) * 0.5)
        const across = Math.min(BAND_WIDTH, Math.max(0.6, row.d + (rng() - 0.5) * 0.5))
        const x = p.x + p.wx * across
        const z = p.z + p.wz * across
        const wet = outer ? !onLand(x, z) && !inAnyWater(x, z) : inPolygon(x, z, OPEN_WATER)
        if (!wet || breakwaterBlocked(x, z)) {
          rng(); rng(); rng(); rng(); rng()
          continue
        }
        out.push(makeBlock(rng, x, z, across, row.layer, q, axis))
      }
    }
  }
  return out
}

/** One tetrapod: four tapered legs at tetrahedral angles, merged. */
export function buildTetrapodGeometry(): BufferGeometry {
  const dirs = [
    new Vector3(1, 1, 1),
    new Vector3(1, -1, -1),
    new Vector3(-1, 1, -1),
    new Vector3(-1, -1, 1),
  ].map((v) => v.normalize())
  const up = new Vector3(0, 1, 0)
  const legs: BufferGeometry[] = []
  const back = 0.18
  const length = LEG + back
  const slope = (LEG_BASE_R - LEG_TIP_R) / length
  for (const dir of dirs) {
    // Open at the base (it is buried in the hub), a flat fan cap at the tip.
    const pos: number[] = []
    const nrm: number[] = []
    const idx: number[] = []
    for (let k = 0; k < RADIAL; k++) {
      const a = (k / RADIAL) * Math.PI * 2
      const c = Math.cos(a)
      const s = Math.sin(a)
      const nl = Math.hypot(1, slope)
      pos.push(c * LEG_BASE_R, -back, s * LEG_BASE_R, c * LEG_TIP_R, LEG, s * LEG_TIP_R)
      nrm.push(c / nl, slope / nl, s / nl, c / nl, slope / nl, s / nl)
    }
    for (let k = 0; k < RADIAL; k++) {
      const b0 = 2 * k
      const t0 = b0 + 1
      const b1 = (2 * ((k + 1) % RADIAL))
      const t1 = b1 + 1
      idx.push(b0, t0, b1, b1, t0, t1)
    }
    const cap = pos.length / 3
    for (let k = 0; k < RADIAL; k++) {
      const a = (k / RADIAL) * Math.PI * 2
      pos.push(Math.cos(a) * LEG_TIP_R, LEG, Math.sin(a) * LEG_TIP_R)
      nrm.push(0, 1, 0)
    }
    for (let k = 1; k < RADIAL - 1; k++) idx.push(cap, cap + k + 1, cap + k)
    const leg = new BufferGeometry()
    leg.setAttribute('position', new Float32BufferAttribute(pos, 3))
    leg.setAttribute('normal', new Float32BufferAttribute(nrm, 3))
    leg.setIndex(idx)
    leg.applyQuaternion(new Quaternion().setFromUnitVectors(up, dir))
    legs.push(leg)
  }
  const merged = mergeGeometries(legs, false)
  for (const g of legs) g.dispose()
  if (!merged) throw new Error('tetrapod: merge failed')
  merged.computeBoundingSphere()
  return merged
}

export function tetrapodTriangles(geometry: BufferGeometry): number {
  const position = geometry.getAttribute('position')
  return geometry.index ? geometry.index.count / 3 : position.count / 3
}

/** Draw calls this module adds. */
export const BREAKWATER_DRAW_CALLS = 1
