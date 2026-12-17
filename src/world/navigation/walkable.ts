/**
 * Where a person may stand.
 *
 * The survey holds 842 road polylines, 89 areas and 6650 building footprints.
 * Asking "may I stand here?" by testing polygons would be thousands of
 * point-in-polygon tests per agent per frame, so instead the whole festival
 * region is rasterised ONCE into a byte per square metre:
 *
 *   bit 0        walkable (and reachable — see the island pass below)
 *   bits 2-3     surface code: 0 tar · 1 sand · 2 grass · 3 paving
 *   bit 4        hard obstacle (building footprint or open water)
 *
 * `isWalkable()` / `surfaceAt()` are then a bounds check and one array read.
 *
 * COST: building the field is a one-off ~80-150 ms (840 000 cells: paint roads,
 * paint areas, carve 2 853 buildings, flood-label, stitch, distance transform)
 * and ~1.7 MB of typed arrays. It is memoised per region, done while the world
 * is still loading, and never touched again — per-frame cost is zero.
 *
 * HARD GUARANTEES this buys us:
 *  - A person can never be inside a building: footprints are carved out and
 *    every integration step is rejected against the mask.
 *  - A person can never walk out to sea: the only walkable cells come from road
 *    corridors and from land areas (beach strips, parks, grounds), all of which
 *    stop at the shoreline, and open water is carved out on top.
 *  - A person can never be stranded: only the largest connected component
 *    survives, so every walkable cell can reach every other walkable cell.
 */

import type { FortKochiLayout, LayoutBuilding, Vec2 } from './layoutSource'

/** Footstep sound and walking-speed hint for other systems. */
export type Surface = 'tar' | 'sand' | 'grass' | 'paving'

const SURFACES: readonly Surface[] = ['tar', 'sand', 'grass', 'paving']
const SURF_TAR = 0
const SURF_SAND = 1
const SURF_GRASS = 2
const SURF_PAVING = 3

const BIT_WALK = 1
const BIT_BLOCKED = 16
const SURF_SHIFT = 2
const SURF_MASK = 0b1100

/** People slow on sand, barely on grass. Multiplies preferred speed. */
const SURFACE_SPEED: Record<Surface, number> = {
  tar: 1,
  paving: 1,
  grass: 0.95,
  sand: 0.82,
}

/** Areas a festival crowd spills onto. Everything else is scenery, not floor. */
const WALKABLE_AREA_KINDS = new Set([
  'beach',
  'park',
  'pitch',
  'recreation_ground',
  'grass',
  'garden',
])

const SAND_AREA_KINDS = new Set(['beach'])

/** Paved ways — the rest of the network is tar. */
const PAVED_ROAD_KINDS = new Set(['footway', 'pedestrian', 'path', 'steps', 'cycleway'])

export interface WalkableOptions {
  /** Region covered, in metres. Default spans the historic peninsula. */
  minX?: number
  maxX?: number
  minZ?: number
  maxZ?: number
  /** Cell size in metres. 1 m balances 2 m-wide footways against memory. */
  cell?: number
  /**
   * Walkable islands at least this many cells are stitched back to the main
   * component; smaller slivers are discarded. ~300 m² is "a real courtyard".
   */
  minIslandCells?: number
  /** Longest desire-line we are willing to invent, in metres. */
  maxStitchGap?: number
}

/**
 * Default region: Parade Ground, Fort Kochi Beach, the Chinese fishing nets,
 * Vasco da Gama Square, Santa Cruz Basilica, St Francis Church, Santa Cruz
 * Ground, the Dutch Cemetery, Nehru Children's Park and the breakwater — 880 ×
 * 690 m of the historic peninsula. Deliberately outside: Cabral Yard (650 m
 * east), Veli and Karippalam (1.4-1.5 km away, across the backwater). Nobody
 * walks there from the party, and each extra hectare costs raster time on a
 * phone. Widen it with `WalkableOptions` if another system needs more.
 */
const DEFAULTS = {
  minX: -400,
  maxX: 480,
  minZ: -450,
  maxZ: 240,
  cell: 1,
  minIslandCells: 300,
  maxStitchGap: 30,
} as const

/** A desire-line this module had to invent because OSM maps no way there. */
export interface StitchedLink {
  /** Where the island was entered. */
  x: number
  z: number
  /** Where it joins the main network. */
  toX: number
  toZ: number
  /** Length of the carved path, metres. */
  gap: number
}

export interface WalkableStats {
  width: number
  height: number
  cells: number
  walkableCells: number
  /** Islands reconnected by an invented desire-line, with the gap bridged. */
  stitched: StitchedLink[]
  /** Walkable cells thrown away as unreachable slivers. */
  discardedCells: number
  buildMs: number
}

export interface WalkableField {
  readonly minX: number
  readonly minZ: number
  readonly maxX: number
  readonly maxZ: number
  readonly cell: number
  readonly width: number
  readonly height: number
  readonly stats: WalkableStats

  /**
   * True when a person may have their feet here — one array read.
   *
   * Obstacles are grown by half a metre when the field is built, so this
   * already means "a body fits", not merely "the cell centre is clear". That
   * is why the integration loop needs nothing more expensive than this.
   */
  isWalkable(x: number, z: number): boolean
  /** True for building footprints and open water. */
  isBlocked(x: number, z: number): boolean
  /** Ground material, for footstep audio and walking speed. */
  surfaceAt(x: number, z: number): Surface
  /** Preferred-speed multiplier for the ground here. */
  speedScaleAt(x: number, z: number): number
  /** Metres to the nearest non-walkable cell, capped at 15 m. */
  clearanceAt(x: number, z: number): number
  /**
   * Unit vector pointing away from the nearest obstacle (toward open floor),
   * written into `out`. Returns the clearance at (x,z).
   */
  clearanceGradient(x: number, z: number, out: { x: number; z: number }): number
  /** Straight-line walkability between two points, sampled at half a cell. */
  lineOfSight(ax: number, az: number, bx: number, bz: number): boolean
  /**
   * Nearest walkable cell centre within `maxMetres`, written into `out`.
   * Used to snap landmark anchors (which sit inside churches) onto the street,
   * and as the last line of defence when integration pushes someone off-floor.
   */
  snap(x: number, z: number, out: { x: number; z: number }, maxMetres?: number): boolean
  /** A walkable point near (cx,cz), or false if the disc holds none. */
  randomPointNear(
    rng: () => number,
    cx: number,
    cz: number,
    radius: number,
    out: { x: number; z: number },
  ): boolean
  /** Which building footprint contains this point (exact polygon test). */
  buildingAt(x: number, z: number): LayoutBuilding | null
}

/** Even-odd point-in-polygon. Exported: crowdFlow scatters stalls inside areas. */
export function pointInPolygon(points: readonly Vec2[], x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j]
    const b = points[i]
    if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) {
      inside = !inside
    }
  }
  return inside
}

export function polygonBounds(points: readonly Vec2[]): {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
} {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of points) {
    if (p[0] < minX) minX = p[0]
    if (p[0] > maxX) maxX = p[0]
    if (p[1] < minZ) minZ = p[1]
    if (p[1] > maxZ) maxZ = p[1]
  }
  return { minX, maxX, minZ, maxZ }
}

/** Shoelace area, used to skip hairline areas that cannot hold a crowd. */
export function polygonArea(points: readonly Vec2[]): number {
  let sum = 0
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    sum += (points[j][0] - points[i][0]) * (points[j][1] + points[i][1])
  }
  return Math.abs(sum) * 0.5
}

/** Coarse bucket grid over building footprints, for the exact polygon test. */
const BUILDING_BUCKET = 24

class BuildingIndex {
  private readonly buckets = new Map<number, LayoutBuilding[]>()
  private readonly cols: number
  private readonly minX: number
  private readonly minZ: number

  constructor(
    minX: number,
    minZ: number,
    width: number,
    buildings: readonly LayoutBuilding[],
    maxX: number,
    maxZ: number,
  ) {
    this.minX = minX
    this.minZ = minZ
    this.cols = Math.ceil(width / BUILDING_BUCKET) + 1
    for (const building of buildings) {
      const b = polygonBounds(building.points)
      if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) continue
      const x0 = Math.max(0, Math.floor((b.minX - minX) / BUILDING_BUCKET))
      const x1 = Math.floor((b.maxX - minX) / BUILDING_BUCKET)
      const z0 = Math.max(0, Math.floor((b.minZ - minZ) / BUILDING_BUCKET))
      const z1 = Math.floor((b.maxZ - minZ) / BUILDING_BUCKET)
      for (let gz = z0; gz <= z1; gz++) {
        for (let gx = x0; gx <= x1; gx++) {
          const key = gz * this.cols + gx
          const list = this.buckets.get(key)
          if (list) list.push(building)
          else this.buckets.set(key, [building])
        }
      }
    }
  }

  at(x: number, z: number): LayoutBuilding | null {
    const key =
      Math.floor((z - this.minZ) / BUILDING_BUCKET) * this.cols +
      Math.floor((x - this.minX) / BUILDING_BUCKET)
    const list = this.buckets.get(key)
    if (!list) return null
    for (const building of list) {
      if (pointInPolygon(building.points, x, z)) return building
    }
    return null
  }
}

/** Chamfer 3-4 distance transform, quantised to 0.25 m and capped at 15 m. */
const CLEARANCE_CAP = 15
const CLEARANCE_QUANT = 4 // steps per metre

function buildClearance(grid: Uint8Array, width: number, height: number, cell: number): Uint8Array {
  // Scratch in thirds-of-a-cell so the 3-4 chamfer stays integral.
  const far = 0x7fff
  const dist = new Uint16Array(width * height)
  for (let i = 0; i < grid.length; i++) dist[i] = grid[i] & BIT_WALK ? far : 0

  for (let z = 0; z < height; z++) {
    const row = z * width
    for (let x = 0; x < width; x++) {
      const i = row + x
      if (dist[i] === 0) continue
      let best = dist[i]
      if (z > 0) {
        if (dist[i - width] + 3 < best) best = dist[i - width] + 3
        if (x > 0 && dist[i - width - 1] + 4 < best) best = dist[i - width - 1] + 4
        if (x < width - 1 && dist[i - width + 1] + 4 < best) best = dist[i - width + 1] + 4
      }
      if (x > 0 && dist[i - 1] + 3 < best) best = dist[i - 1] + 3
      dist[i] = best
    }
  }
  for (let z = height - 1; z >= 0; z--) {
    const row = z * width
    for (let x = width - 1; x >= 0; x--) {
      const i = row + x
      if (dist[i] === 0) continue
      let best = dist[i]
      if (z < height - 1) {
        if (dist[i + width] + 3 < best) best = dist[i + width] + 3
        if (x > 0 && dist[i + width - 1] + 4 < best) best = dist[i + width - 1] + 4
        if (x < width - 1 && dist[i + width + 1] + 4 < best) best = dist[i + width + 1] + 4
      }
      if (x < width - 1 && dist[i + 1] + 3 < best) best = dist[i + 1] + 3
      dist[i] = best
    }
  }

  const out = new Uint8Array(width * height)
  const scale = (cell / 3) * CLEARANCE_QUANT
  const cap = CLEARANCE_CAP * CLEARANCE_QUANT
  for (let i = 0; i < out.length; i++) {
    const v = Math.round(dist[i] * scale)
    out[i] = v > cap ? cap : v
  }
  return out
}

class RasterField implements WalkableField {
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
  readonly cell: number
  readonly width: number
  readonly height: number
  readonly stats: WalkableStats

  private readonly grid: Uint8Array
  private readonly clearance: Uint8Array
  private readonly buildings: BuildingIndex
  private readonly invCell: number

  constructor(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    cell: number,
    width: number,
    height: number,
    grid: Uint8Array,
    clearance: Uint8Array,
    buildings: BuildingIndex,
    stats: WalkableStats,
  ) {
    this.minX = minX
    this.maxX = maxX
    this.minZ = minZ
    this.maxZ = maxZ
    this.cell = cell
    this.width = width
    this.height = height
    this.grid = grid
    this.clearance = clearance
    this.buildings = buildings
    this.stats = stats
    this.invCell = 1 / cell
  }

  /** -1 when outside the region. */
  private index(x: number, z: number): number {
    const gx = Math.floor((x - this.minX) * this.invCell)
    if (gx < 0 || gx >= this.width) return -1
    const gz = Math.floor((z - this.minZ) * this.invCell)
    if (gz < 0 || gz >= this.height) return -1
    return gz * this.width + gx
  }

  isWalkable(x: number, z: number): boolean {
    const i = this.index(x, z)
    return i >= 0 && (this.grid[i] & BIT_WALK) !== 0
  }

  isBlocked(x: number, z: number): boolean {
    const i = this.index(x, z)
    return i < 0 || (this.grid[i] & BIT_BLOCKED) !== 0
  }

  surfaceAt(x: number, z: number): Surface {
    const i = this.index(x, z)
    if (i < 0) return 'tar'
    return SURFACES[(this.grid[i] & SURF_MASK) >> SURF_SHIFT]
  }

  speedScaleAt(x: number, z: number): number {
    return SURFACE_SPEED[this.surfaceAt(x, z)]
  }

  clearanceAt(x: number, z: number): number {
    const i = this.index(x, z)
    return i < 0 ? 0 : this.clearance[i] / CLEARANCE_QUANT
  }

  clearanceGradient(x: number, z: number, out: { x: number; z: number }): number {
    const i = this.index(x, z)
    if (i < 0) {
      out.x = 0
      out.z = 0
      return 0
    }
    const gx = i % this.width
    const gz = (i - gx) / this.width
    const left = gx > 0 ? this.clearance[i - 1] : 0
    const right = gx < this.width - 1 ? this.clearance[i + 1] : 0
    const up = gz > 0 ? this.clearance[i - this.width] : 0
    const down = gz < this.height - 1 ? this.clearance[i + this.width] : 0
    let dx = right - left
    let dz = down - up
    const len = Math.hypot(dx, dz)
    if (len > 1e-6) {
      dx /= len
      dz /= len
    } else {
      dx = 0
      dz = 0
    }
    out.x = dx
    out.z = dz
    return this.clearance[i] / CLEARANCE_QUANT
  }

  /**
   * Exact grid traversal (Amanatides & Woo): every cell the segment touches is
   * tested, not every half metre of it. Sampling at a fixed step can stride
   * over a one-cell sliver of wall on a diagonal, which made long string-pulled
   * shortcuts look clear when they were not — people then walked at a corner
   * and stopped dead against it.
   */
  lineOfSight(ax: number, az: number, bx: number, bz: number): boolean {
    let gx = Math.floor((ax - this.minX) * this.invCell)
    let gz = Math.floor((az - this.minZ) * this.invCell)
    const endX = Math.floor((bx - this.minX) * this.invCell)
    const endZ = Math.floor((bz - this.minZ) * this.invCell)
    if (gx < 0 || gz < 0 || gx >= this.width || gz >= this.height) return false
    if (endX < 0 || endZ < 0 || endX >= this.width || endZ >= this.height) return false
    if ((this.grid[gz * this.width + gx] & BIT_WALK) === 0) return false

    const dx = bx - ax
    const dz = bz - az
    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0
    const tDeltaX = stepX === 0 ? Infinity : Math.abs(this.cell / dx)
    const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(this.cell / dz)
    let tMaxX =
      stepX === 0
        ? Infinity
        : (this.minX + (gx + (stepX > 0 ? 1 : 0)) * this.cell - ax) / dx
    let tMaxZ =
      stepZ === 0
        ? Infinity
        : (this.minZ + (gz + (stepZ > 0 ? 1 : 0)) * this.cell - az) / dz

    // Manhattan distance bounds the number of cells the line can enter.
    const guard = Math.abs(endX - gx) + Math.abs(endZ - gz) + 2
    for (let i = 0; i < guard; i++) {
      if (gx === endX && gz === endZ) return true
      if (tMaxX < tMaxZ) {
        gx += stepX
        tMaxX += tDeltaX
      } else {
        gz += stepZ
        tMaxZ += tDeltaZ
      }
      if (gx < 0 || gz < 0 || gx >= this.width || gz >= this.height) return false
      if ((this.grid[gz * this.width + gx] & BIT_WALK) === 0) return false
    }
    return true
  }

  snap(x: number, z: number, out: { x: number; z: number }, maxMetres = 30): boolean {
    if (this.isWalkable(x, z)) {
      out.x = x
      out.z = z
      return true
    }
    // Expanding square rings, nearest-first enough for a 1 m grid.
    const maxR = Math.ceil(maxMetres * this.invCell)
    const cx = Math.floor((x - this.minX) * this.invCell)
    const cz = Math.floor((z - this.minZ) * this.invCell)
    for (let r = 1; r <= maxR; r++) {
      let bestI = -1
      let bestD = Infinity
      for (let dz = -r; dz <= r; dz++) {
        const az = cz + dz
        if (az < 0 || az >= this.height) continue
        const edge = Math.abs(dz) === r
        const stepX = edge ? 1 : 2 * r
        for (let dx = -r; dx <= r; dx += stepX) {
          const axi = cx + dx
          if (axi < 0 || axi >= this.width) continue
          const i = az * this.width + axi
          if ((this.grid[i] & BIT_WALK) === 0) continue
          const d = dx * dx + dz * dz
          if (d < bestD) {
            bestD = d
            bestI = i
          }
        }
      }
      if (bestI >= 0) {
        const gx = bestI % this.width
        const gz = (bestI - gx) / this.width
        out.x = this.minX + (gx + 0.5) * this.cell
        out.z = this.minZ + (gz + 0.5) * this.cell
        return true
      }
    }
    return false
  }

  randomPointNear(
    rng: () => number,
    cx: number,
    cz: number,
    radius: number,
    out: { x: number; z: number },
  ): boolean {
    for (let attempt = 0; attempt < 12; attempt++) {
      const angle = rng() * Math.PI * 2
      // sqrt keeps the sample uniform over the disc rather than clumped inside.
      const r = Math.sqrt(rng()) * radius
      const x = cx + Math.cos(angle) * r
      const z = cz + Math.sin(angle) * r
      if (this.isWalkable(x, z)) {
        out.x = x
        out.z = z
        return true
      }
    }
    // Bounded on purpose: this is a fallback, not a search. A wide spiral here
    // is the one thing in the per-frame path that can cost a millisecond.
    return this.snap(cx, cz, out, Math.min(radius, 8))
  }

  buildingAt(x: number, z: number): LayoutBuilding | null {
    return this.buildings.at(x, z)
  }
}

export function buildWalkableField(
  layout: FortKochiLayout,
  options: WalkableOptions = {},
): WalkableField {
  const started = typeof performance !== 'undefined' ? performance.now() : 0
  const minX = options.minX ?? DEFAULTS.minX
  const maxX = options.maxX ?? DEFAULTS.maxX
  const minZ = options.minZ ?? DEFAULTS.minZ
  const maxZ = options.maxZ ?? DEFAULTS.maxZ
  const cell = options.cell ?? DEFAULTS.cell
  const minIslandCells = options.minIslandCells ?? DEFAULTS.minIslandCells
  const maxStitchGap = options.maxStitchGap ?? DEFAULTS.maxStitchGap

  const width = Math.ceil((maxX - minX) / cell)
  const height = Math.ceil((maxZ - minZ) / cell)
  const grid = new Uint8Array(width * height)

  const toGx = (x: number) => Math.floor((x - minX) / cell)
  const toGz = (z: number) => Math.floor((z - minZ) / cell)
  const cxOf = (gx: number) => minX + (gx + 0.5) * cell
  const czOf = (gz: number) => minZ + (gz + 0.5) * cell

  /** Scanline-fill a polygon, writing `value` under `mask`. */
  const fillPolygon = (points: readonly Vec2[], mask: number, value: number) => {
    const b = polygonBounds(points)
    if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) return
    const z0 = Math.max(0, toGz(b.minZ))
    const z1 = Math.min(height - 1, toGz(b.maxZ) + 1)
    const crossings: number[] = []
    for (let gz = z0; gz <= z1; gz++) {
      const zc = czOf(gz)
      crossings.length = 0
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[j]
        const c = points[i]
        if (a[1] > zc !== c[1] > zc) {
          crossings.push(a[0] + ((zc - a[1]) / (c[1] - a[1])) * (c[0] - a[0]))
        }
      }
      if (crossings.length < 2) continue
      crossings.sort((p, q) => p - q)
      const row = gz * width
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const gx0 = Math.max(0, Math.ceil((crossings[k] - minX) / cell - 0.5))
        const gx1 = Math.min(width - 1, Math.floor((crossings[k + 1] - minX) / cell - 0.5))
        for (let gx = gx0; gx <= gx1; gx++) {
          const i = row + gx
          grid[i] = (grid[i] & ~mask) | value
        }
      }
    }
  }

  /** Capsule-fill one road segment widened to its carriageway width. */
  const fillSegment = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    halfWidth: number,
    surface: number,
  ) => {
    if (
      Math.max(ax, bx) + halfWidth < minX ||
      Math.min(ax, bx) - halfWidth > maxX ||
      Math.max(az, bz) + halfWidth < minZ ||
      Math.min(az, bz) - halfWidth > maxZ
    ) {
      return
    }
    const gx0 = Math.max(0, toGx(Math.min(ax, bx) - halfWidth))
    const gx1 = Math.min(width - 1, toGx(Math.max(ax, bx) + halfWidth) + 1)
    const gz0 = Math.max(0, toGz(Math.min(az, bz) - halfWidth))
    const gz1 = Math.min(height - 1, toGz(Math.max(az, bz) + halfWidth) + 1)
    const dx = bx - ax
    const dz = bz - az
    const len2 = dx * dx + dz * dz
    const r2 = halfWidth * halfWidth
    const value = BIT_WALK | (surface << SURF_SHIFT)
    for (let gz = gz0; gz <= gz1; gz++) {
      const zc = czOf(gz)
      const row = gz * width
      for (let gx = gx0; gx <= gx1; gx++) {
        const xc = cxOf(gx)
        let t = len2 > 0 ? ((xc - ax) * dx + (zc - az) * dz) / len2 : 0
        t = t < 0 ? 0 : t > 1 ? 1 : t
        const px = ax + t * dx - xc
        const pz = az + t * dz - zc
        if (px * px + pz * pz <= r2) {
          const i = row + gx
          grid[i] = (grid[i] & ~(BIT_WALK | SURF_MASK)) | value
        }
      }
    }
  }

  // 1. Open ground first, so a road crossing a park reads as tar, not grass.
  for (const area of layout.areas) {
    if (!WALKABLE_AREA_KINDS.has(area.kind)) continue
    if (area.points.length < 4) continue
    const surface = SAND_AREA_KINDS.has(area.kind) ? SURF_SAND : SURF_GRASS
    fillPolygon(area.points, BIT_WALK | SURF_MASK, BIT_WALK | (surface << SURF_SHIFT))
  }

  // 2. Road corridors. Even a 1.8 m path gets 2.2 m so it survives rasterising.
  for (const road of layout.roads) {
    const halfWidth = Math.max(2.2, road.width) * 0.5
    const surface = PAVED_ROAD_KINDS.has(road.kind) ? SURF_PAVING : SURF_TAR
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i]
      const b = road.points[i + 1]
      // A long diagonal segment has a bounding box many times the area of the
      // capsule inside it, and every cell in that box gets a distance test.
      // Splitting into ~12 m pieces keeps the box tight; it halves the raster
      // cost for no change in the result.
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      const pieces = length > 12 ? Math.ceil(length / 12) : 1
      for (let k = 0; k < pieces; k++) {
        const t0 = k / pieces
        const t1 = (k + 1) / pieces
        fillSegment(
          a[0] + (b[0] - a[0]) * t0,
          a[1] + (b[1] - a[1]) * t0,
          a[0] + (b[0] - a[0]) * t1,
          a[1] + (b[1] - a[1]) * t1,
          halfWidth,
          surface,
        )
      }
    }
  }

  /**
   * Stroke a ring's outline with a capsule, so every cell whose centre is
   * within `halfWidth` of a wall is blocked too.
   *
   * WHY: the raster decides a cell by its centre, so a cell can be "walkable"
   * while half of it is inside a building. A person standing 0.4 m off the
   * centre then has a shoulder in the masonry. Growing obstacles by half a
   * metre makes `isWalkable` mean "a body fits here", which lets the whole
   * simulation use one cheap array read and never need an exact polygon test
   * in the integration loop.
   */
  const strokeRing = (points: readonly Vec2[], halfWidth: number, respectRoads: boolean) => {
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[j]
      const b = points[i]
      const gx0 = Math.max(0, toGx(Math.min(a[0], b[0]) - halfWidth))
      const gx1 = Math.min(width - 1, toGx(Math.max(a[0], b[0]) + halfWidth) + 1)
      const gz0 = Math.max(0, toGz(Math.min(a[1], b[1]) - halfWidth))
      const gz1 = Math.min(height - 1, toGz(Math.max(a[1], b[1]) + halfWidth) + 1)
      if (gx1 < gx0 || gz1 < gz0) continue
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const len2 = dx * dx + dz * dz
      const r2 = halfWidth * halfWidth
      for (let gz = gz0; gz <= gz1; gz++) {
        const zc = czOf(gz)
        const row = gz * width
        for (let gx = gx0; gx <= gx1; gx++) {
          const xc = cxOf(gx)
          let t = len2 > 0 ? ((xc - a[0]) * dx + (zc - a[1]) * dz) / len2 : 0
          t = t < 0 ? 0 : t > 1 ? 1 : t
          const qx = a[0] + t * dx - xc
          const qz = a[1] + t * dz - zc
          if (qx * qx + qz * qz > r2) continue
          const index = row + gx
          if (respectRoads && (grid[index] & BIT_WALK) !== 0) continue
          grid[index] = (grid[index] & ~BIT_WALK) | BIT_BLOCKED
        }
      }
    }
  }

  // 3. Buildings always win — an accurate footprint beats a fattened
  //    centreline — and they are grown by half a metre so a body fits.
  const bodyMargin = Math.max(0.5, cell * 0.55)
  for (const building of layout.buildings) {
    if (building.points.length < 4) continue
    fillPolygon(building.points, BIT_WALK | BIT_BLOCKED, BIT_BLOCKED)
    strokeRing(building.points, bodyMargin, false)
  }

  // 4. Open water, but only where no road crosses it: those are bridges.
  const fillWater = (points: readonly Vec2[]) => {
    const b = polygonBounds(points)
    if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) return
    const z0 = Math.max(0, toGz(b.minZ))
    const z1 = Math.min(height - 1, toGz(b.maxZ) + 1)
    const crossings: number[] = []
    for (let gz = z0; gz <= z1; gz++) {
      const zc = czOf(gz)
      crossings.length = 0
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[j]
        const c = points[i]
        if (a[1] > zc !== c[1] > zc) {
          crossings.push(a[0] + ((zc - a[1]) / (c[1] - a[1])) * (c[0] - a[0]))
        }
      }
      if (crossings.length < 2) continue
      crossings.sort((p, q) => p - q)
      const row = gz * width
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const gx0 = Math.max(0, Math.ceil((crossings[k] - minX) / cell - 0.5))
        const gx1 = Math.min(width - 1, Math.floor((crossings[k + 1] - minX) / cell - 0.5))
        for (let gx = gx0; gx <= gx1; gx++) {
          const i = row + gx
          // A road corridor over water is a bridge or a jetty — keep it.
          if ((grid[i] & BIT_WALK) !== 0) continue
          grid[i] = (grid[i] & ~BIT_WALK) | BIT_BLOCKED
        }
      }
    }
  }

  for (const ring of layout.water) {
    if (ring.points.length < 4) continue
    fillWater(ring.points)
    // Keep half a metre back from the water's edge as well — except on a road,
    // which is a bridge or a jetty.
    strokeRing(ring.points, bodyMargin, true)
  }

  // 5. Connectivity. OSM rarely maps the scuffed path from the road onto the
  //    sand, so the beach strip, Cabral Yard and a few courtyards come out as
  //    islands. Label everything, keep the biggest, and invent a short
  //    desire-line for each island that a real person would obviously walk.
  const labels = new Int32Array(width * height).fill(-1)
  const queue = new Int32Array(width * height)
  const sizes: number[] = []

  const labelAll = () => {
    labels.fill(-1)
    sizes.length = 0
    for (let i = 0; i < grid.length; i++) {
      if ((grid[i] & BIT_WALK) === 0 || labels[i] >= 0) continue
      const id = sizes.length
      let head = 0
      let tail = 0
      queue[tail++] = i
      labels[i] = id
      let count = 0
      while (head < tail) {
        const v = queue[head++]
        count++
        const gx = v % width
        const gz = (v - gx) / width
        if (gx > 0 && (grid[v - 1] & BIT_WALK) !== 0 && labels[v - 1] < 0) {
          labels[v - 1] = id
          queue[tail++] = v - 1
        }
        if (gx < width - 1 && (grid[v + 1] & BIT_WALK) !== 0 && labels[v + 1] < 0) {
          labels[v + 1] = id
          queue[tail++] = v + 1
        }
        if (gz > 0 && (grid[v - width] & BIT_WALK) !== 0 && labels[v - width] < 0) {
          labels[v - width] = id
          queue[tail++] = v - width
        }
        if (gz < height - 1 && (grid[v + width] & BIT_WALK) !== 0 && labels[v + width] < 0) {
          labels[v + width] = id
          queue[tail++] = v + width
        }
      }
      sizes.push(count)
    }
  }

  const stitched: StitchedLink[] = []

  labelAll()
  {
    let main = 0
    for (let id = 1; id < sizes.length; id++) if (sizes[id] > sizes[main]) main = id

    // Find the shortest obstacle-free gap from each island to the main
    // component: a breadth-first flood OUT OF THE ISLAND, through cells that
    // are merely unpaved (never through a building or a canal), stopping at
    // `maxStitchGap`. Flooding from the islands rather than from the main
    // component keeps the search to the few thousand cells around them instead
    // of most of the map — the difference is 20 ms against 270 ms.
    // The BFS parent chain IS a walkable route, so carving along it can never
    // cut through anything.
    const maxSteps = Math.max(1, Math.round(maxStitchGap / cell))
    const reach = new Uint16Array(width * height)
    const parent = new Int32Array(width * height)
    let stamp = 0

    const islandIds: number[] = []
    for (let id = 0; id < sizes.length; id++) {
      if (id !== main && sizes[id] >= minIslandCells) islandIds.push(id)
    }

    const entries: number[] = []
    for (const id of islandIds) {
      stamp += 1
      let head = 0
      let tail = 0
      for (let i = 0; i < grid.length; i++) {
        if (labels[i] !== id) continue
        reach[i] = stamp
        parent[i] = -1
        queue[tail++] = i
      }
      let depth = 0
      let levelEnd = tail
      let found = -1
      while (head < tail && depth <= maxSteps && found < 0) {
        const v = queue[head++]
        const gx = v % width
        const gz = (v - gx) / width
        for (let dir = 0; dir < 4 && found < 0; dir++) {
          let w = -1
          if (dir === 0) w = gx > 0 ? v - 1 : -1
          else if (dir === 1) w = gx < width - 1 ? v + 1 : -1
          else if (dir === 2) w = gz > 0 ? v - width : -1
          else w = gz < height - 1 ? v + width : -1
          if (w < 0 || reach[w] === stamp) continue
          if ((grid[w] & BIT_BLOCKED) !== 0) continue
          reach[w] = stamp
          parent[w] = v
          queue[tail++] = w
          if (labels[w] === main) found = w
        }
        if (head >= levelEnd) {
          levelEnd = tail
          depth += 1
        }
      }
      if (found >= 0) entries.push(found)
    }

    // 3 m of trodden ground — the width of a path people actually wear in.
    const half = Math.max(1, Math.round(1.5 / cell))
    for (const entry of entries) {
      let fromX = 0
      let fromZ = 0
      let toX = 0
      let toZ = 0
      let walked = 0
      for (let v = entry; v >= 0; v = parent[v]) {
        const gx = v % width
        const gz = (v - gx) / width
        if (walked === 0) {
          fromX = cxOf(gx)
          fromZ = czOf(gz)
        }
        toX = cxOf(gx)
        toZ = czOf(gz)
        walked++
        for (let oz = -half; oz <= half; oz++) {
          const az = gz + oz
          if (az < 0 || az >= height) continue
          for (let ox = -half; ox <= half; ox++) {
            const axi = gx + ox
            if (axi < 0 || axi >= width) continue
            const i = az * width + axi
            if ((grid[i] & BIT_BLOCKED) !== 0) continue
            if ((grid[i] & BIT_WALK) === 0) grid[i] = BIT_WALK | (SURF_SAND << SURF_SHIFT)
          }
        }
        if (parent[v] < 0) break
      }
      stitched.push({
        x: fromX,
        z: fromZ,
        toX,
        toZ,
        gap: (walked - 1) * cell,
      })
    }

    if (stitched.length > 0) labelAll()
  }


  // 6. Keep only the main component — nobody can then be spawned somewhere
  //    they cannot walk out of, and routing never fails for want of a bridge.
  let main = 0
  for (let id = 1; id < sizes.length; id++) if (sizes[id] > sizes[main]) main = id
  let discarded = 0
  let walkableCells = 0
  for (let i = 0; i < grid.length; i++) {
    if ((grid[i] & BIT_WALK) === 0) continue
    if (labels[i] !== main) {
      grid[i] &= ~BIT_WALK
      discarded++
    } else {
      walkableCells++
    }
  }

  const clearance = buildClearance(grid, width, height, cell)
  const buildings = new BuildingIndex(minX, minZ, maxX - minX, layout.buildings, maxX, maxZ)

  const stats: WalkableStats = {
    width,
    height,
    cells: width * height,
    walkableCells,
    stitched,
    discardedCells: discarded,
    buildMs: (typeof performance !== 'undefined' ? performance.now() : 0) - started,
  }

  return new RasterField(
    minX,
    maxX,
    minZ,
    maxZ,
    cell,
    width,
    height,
    grid,
    clearance,
    buildings,
    stats,
  )
}

let memoised: { field: WalkableField; signature: string } | null = null

/** Memoised field for the default region — every system shares one copy. */
export function getWalkableField(
  layout: FortKochiLayout,
  options: WalkableOptions = {},
): WalkableField {
  const signature = JSON.stringify([
    options.minX ?? DEFAULTS.minX,
    options.maxX ?? DEFAULTS.maxX,
    options.minZ ?? DEFAULTS.minZ,
    options.maxZ ?? DEFAULTS.maxZ,
    options.cell ?? DEFAULTS.cell,
  ])
  if (memoised && memoised.signature === signature) return memoised.field
  const field = buildWalkableField(layout, options)
  memoised = { field, signature }
  return field
}
