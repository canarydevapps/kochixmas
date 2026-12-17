/**
 * The walkable graph of real Fort Kochi streets.
 *
 * Nodes are road polyline vertices (snapped onto a 1 m grid so that two OSM
 * ways sharing a corner become one junction); edges are the segments between
 * them. Long segments are subdivided so that `nearestNode` always has an anchor
 * within ~10 m — without that, someone standing halfway down Princess Street
 * would route to the far end of it before setting off.
 *
 * The survey is a vehicle-biased network: Parade Ground, Fort Kochi Beach and
 * Cabral Yard are open ground with no ways mapped across them, so the nearest
 * road node to the Parade Ground flagstaff is 55 m away. For every large
 * walkable area we therefore lay a 12 m lattice of synthetic nodes inside the
 * polygon and link them to each other and to the surrounding streets wherever
 * the raster says there is clear ground between them. That is what lets a crowd
 * actually converge ACROSS the Parade Ground instead of ringing it.
 *
 * Adjacency is stored CSR-style in typed arrays: A* then walks contiguous
 * memory, which matters on a phone far more than the asymptotics do.
 *
 * COST: built once, ~10-20 ms for ~1 400 nodes / ~3 200 directed edges. Zero
 * per-frame cost; `nearestNode` is a 25 m bucket lookup (a handful of distance
 * tests), called only when a person picks a new destination.
 */

import type { FortKochiLayout, RoadKind, Vec2 } from './layoutSource'
import { polygonArea, polygonBounds, pointInPolygon } from './walkable'
import type { WalkableField } from './walkable'

/**
 * Cost multipliers per way kind. Below 1 = people prefer it. People like
 * footpaths and the pedestrian stretch by the nets; they avoid the primary
 * road (buses) and the steps if a ramp exists.
 */
const KIND_COST: Record<RoadKind, number> = {
  pedestrian: 0.88,
  footway: 0.92,
  path: 1,
  cycleway: 1.02,
  living_street: 0.98,
  residential: 1,
  unclassified: 1,
  service: 1.06,
  tertiary: 1.05,
  secondary: 1.12,
  primary: 1.22,
  steps: 1.5,
}

/** Open ground a crowd crosses freely, where OSM maps no ways. */
const OPEN_AREA_KINDS = new Set(['recreation_ground', 'park', 'pitch', 'beach', 'grass', 'garden'])

export interface NavGraphOptions {
  /** Segments longer than this are split, in metres. */
  subdivide?: number
  /** Lattice spacing inside open areas, in metres. */
  latticeSpacing?: number
  /** Longest synthetic link from a lattice node to a street node, in metres. */
  latticeReach?: number
  /** Areas smaller than this (m²) are not worth a lattice. */
  minAreaForLattice?: number
  /**
   * Ways a hand-built site publishes that OSM never surveyed — the Veli park
   * spine, its entrance apron, the spurs into each court.
   *
   * These become real graph edges, not a lattice: a park's compound wall
   * blocks line of sight everywhere except at its gates, so a 12 m lattice
   * either side of the wall is only connected if two of its nodes happen to
   * line up with a 3.4 m gate. They rarely do, and the park interior then
   * becomes its own component and is pruned away. A published path THROUGH the
   * gate states the connection instead of hoping for it.
   */
  extraWays?: readonly { points: readonly Vec2[]; kind: RoadKind; width: number }[]
}

const GRAPH_DEFAULTS = {
  subdivide: 20,
  latticeSpacing: 12,
  latticeReach: 26,
  // Cochin United Club and the smaller pitches are ~1 000-2 000 m²; without a
  // lattice there is no node on them at all and routes to them start with a
  // leg across the fence.
  minAreaForLattice: 900,
} as const

export interface NavGraphStats {
  nodeCount: number
  edgeCount: number
  /** Nodes added inside open ground because no way was mapped across it. */
  latticeNodes: number
  /** Road vertices dropped because they fell inside a building or offshore. */
  droppedNodes: number
  /** Nodes in graph components too small to keep. */
  prunedNodes: number
  /** Surveyed segments rejected because the raster has no clear ground on them. */
  blockedEdges: number
  areasWithLattice: string[]
  buildMs: number
}

export interface NavGraph {
  readonly nodeCount: number
  readonly nodeX: Float32Array
  readonly nodeZ: Float32Array
  /** CSR row offsets, length nodeCount + 1. */
  readonly edgeStart: Uint32Array
  readonly edgeTo: Uint32Array
  /** Travel cost of the edge (length × kind preference). */
  readonly edgeCost: Float32Array
  /** True metric length, for arrival estimates and speed. */
  readonly edgeLength: Float32Array
  /** Corridor width at this edge, metres — steering uses it for lane offsets. */
  readonly edgeWidth: Float32Array
  readonly stats: NavGraphStats

  /** Nearest node to a point, or -1 if nothing is within `maxMetres`. */
  nearestNode(x: number, z: number, maxMetres?: number): number
  /**
   * Nearest node that also has clear ground between it and the point, so the
   * first step of a route never cuts through a wall. Falls back to the plain
   * nearest node.
   */
  nearestVisibleNode(field: WalkableField, x: number, z: number, maxMetres?: number): number
}

const BUCKET = 25

class CsrNavGraph implements NavGraph {
  readonly nodeCount: number
  readonly nodeX: Float32Array
  readonly nodeZ: Float32Array
  readonly edgeStart: Uint32Array
  readonly edgeTo: Uint32Array
  readonly edgeCost: Float32Array
  readonly edgeLength: Float32Array
  readonly edgeWidth: Float32Array
  readonly stats: NavGraphStats

  private readonly buckets = new Map<number, number[]>()
  private readonly cols: number
  private readonly originX: number
  private readonly originZ: number

  constructor(
    nodeCount: number,
    nodeX: Float32Array,
    nodeZ: Float32Array,
    edgeStart: Uint32Array,
    edgeTo: Uint32Array,
    edgeCost: Float32Array,
    edgeLength: Float32Array,
    edgeWidth: Float32Array,
    stats: NavGraphStats,
    bounds: { minX: number; minZ: number; maxX: number },
  ) {
    this.nodeCount = nodeCount
    this.nodeX = nodeX
    this.nodeZ = nodeZ
    this.edgeStart = edgeStart
    this.edgeTo = edgeTo
    this.edgeCost = edgeCost
    this.edgeLength = edgeLength
    this.edgeWidth = edgeWidth
    this.stats = stats
    this.originX = bounds.minX
    this.originZ = bounds.minZ
    this.cols = Math.ceil((bounds.maxX - bounds.minX) / BUCKET) + 2
    for (let i = 0; i < nodeCount; i++) {
      const key = this.bucketKey(nodeX[i], nodeZ[i])
      const list = this.buckets.get(key)
      if (list) list.push(i)
      else this.buckets.set(key, [i])
    }
  }

  private bucketKey(x: number, z: number): number {
    return (
      Math.floor((z - this.originZ) / BUCKET) * this.cols + Math.floor((x - this.originX) / BUCKET)
    )
  }

  nearestNode(x: number, z: number, maxMetres = 120): number {
    const bx = Math.floor((x - this.originX) / BUCKET)
    const bz = Math.floor((z - this.originZ) / BUCKET)
    const maxRings = Math.ceil(maxMetres / BUCKET)
    let best = -1
    let bestD = maxMetres * maxMetres
    for (let ring = 0; ring <= maxRings; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        const edge = Math.abs(dz) === ring
        const step = edge ? 1 : 2 * ring
        for (let dx = -ring; dx <= ring; dx += step === 0 ? 1 : step) {
          const list = this.buckets.get((bz + dz) * this.cols + (bx + dx))
          if (!list) continue
          for (const i of list) {
            const ddx = this.nodeX[i] - x
            const ddz = this.nodeZ[i] - z
            const d = ddx * ddx + ddz * ddz
            if (d < bestD) {
              bestD = d
              best = i
            }
          }
        }
      }
      // One extra ring past the first hit: a closer node can hide diagonally.
      if (best >= 0 && ring > 0) break
    }
    return best
  }

  nearestVisibleNode(field: WalkableField, x: number, z: number, maxMetres = 120): number {
    const bx = Math.floor((x - this.originX) / BUCKET)
    const bz = Math.floor((z - this.originZ) / BUCKET)
    const maxRings = Math.ceil(maxMetres / BUCKET)
    const found: { index: number; d: number }[] = []
    for (let ring = 0; ring <= maxRings && found.length < 24; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        const edge = Math.abs(dz) === ring
        const step = edge ? 1 : 2 * ring
        for (let dx = -ring; dx <= ring; dx += step === 0 ? 1 : step) {
          const list = this.buckets.get((bz + dz) * this.cols + (bx + dx))
          if (!list) continue
          for (const i of list) {
            const ddx = this.nodeX[i] - x
            const ddz = this.nodeZ[i] - z
            found.push({ index: i, d: ddx * ddx + ddz * ddz })
          }
        }
      }
    }
    found.sort((a, b) => a.d - b.d)
    for (let k = 0; k < Math.min(found.length, 16); k++) {
      const i = found[k].index
      if (field.lineOfSight(x, z, this.nodeX[i], this.nodeZ[i])) return i
    }
    return found.length > 0 ? found[0].index : -1
  }
}

export function buildNavGraph(
  layout: FortKochiLayout,
  field: WalkableField,
  options: NavGraphOptions = {},
): NavGraph {
  const started = typeof performance !== 'undefined' ? performance.now() : 0
  const subdivide = options.subdivide ?? GRAPH_DEFAULTS.subdivide
  const latticeSpacing = options.latticeSpacing ?? GRAPH_DEFAULTS.latticeSpacing
  const latticeReach = options.latticeReach ?? GRAPH_DEFAULTS.latticeReach
  const minAreaForLattice = options.minAreaForLattice ?? GRAPH_DEFAULTS.minAreaForLattice

  const xs: number[] = []
  const zs: number[] = []
  const isLattice: boolean[] = []
  /** 1 m lookup grid -> node ids, so "same position" ways become one junction. */
  const cellToNodes = new Map<number, number[]>()
  const cols = Math.ceil(field.maxX - field.minX) + 2

  const cellKey = (x: number, z: number) =>
    Math.round(z - field.minZ) * cols + Math.round(x - field.minX)

  /** Reuse a node within 1 m, else make one. */
  const nodeAt = (x: number, z: number, lattice: boolean): number => {
    const gx = Math.round(x - field.minX)
    const gz = Math.round(z - field.minZ)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const list = cellToNodes.get((gz + dz) * cols + (gx + dx))
        if (!list) continue
        for (const i of list) {
          const ddx = xs[i] - x
          const ddz = zs[i] - z
          if (ddx * ddx + ddz * ddz <= 1) return i
        }
      }
    }
    const index = xs.length
    xs.push(x)
    zs.push(z)
    isLattice.push(lattice)
    const key = cellKey(x, z)
    const list = cellToNodes.get(key)
    if (list) list.push(index)
    else cellToNodes.set(key, [index])
    return index
  }

  const edgeA: number[] = []
  const edgeB: number[] = []
  const edgeCostList: number[] = []
  const edgeLenList: number[] = []
  const edgeWidthList: number[] = []
  const seenEdges = new Set<number>()

  const addEdge = (a: number, b: number, kindFactor: number, width: number) => {
    if (a === b) return
    const key = a < b ? a * 1e6 + b : b * 1e6 + a
    if (seenEdges.has(key)) return
    seenEdges.add(key)
    const length = Math.hypot(xs[a] - xs[b], zs[a] - zs[b])
    edgeA.push(a)
    edgeB.push(b)
    edgeLenList.push(length)
    edgeCostList.push(length * kindFactor)
    edgeWidthList.push(width)
  }

  // Tested against the field's REGIONS, not its bounding box: a composite
  // field covering Fort Kochi and Veli has a bbox that also spans 1.3 km of
  // unrastered backwater, and a node there would be a node nobody can stand on.
  const regions = field.regions
  const regionOf = (x: number, z: number): number => {
    for (let r = 0; r < regions.length; r++) {
      const region = regions[r]
      if (x >= region.minX && x <= region.maxX && z >= region.minZ && z <= region.maxZ) return r
    }
    return -1
  }
  const inRegion = (x: number, z: number) => regionOf(x, z) >= 0

  // --- road network, plus any ways a site publishes -----------------------
  const ways: { points: readonly Vec2[]; kind: RoadKind; width: number }[] = []
  for (const road of layout.roads) ways.push(road)
  for (const way of options.extraWays ?? []) ways.push(way)
  for (const road of ways) {
    const kindFactor = KIND_COST[road.kind] ?? 1
    const width = Math.max(2.2, road.width)
    let previous = -1
    let previousInside = false
    for (let i = 0; i < road.points.length; i++) {
      const point = road.points[i]
      const inside = inRegion(point[0], point[1])
      if (!inside) {
        previous = -1
        previousInside = false
        continue
      }
      const current = nodeAt(point[0], point[1], false)
      if (previous >= 0 && previousInside) {
        const length = Math.hypot(xs[current] - xs[previous], zs[current] - zs[previous])
        const splits = length > subdivide ? Math.ceil(length / subdivide) : 1
        let from = previous
        for (let s = 1; s < splits; s++) {
          const t = s / splits
          const mid = nodeAt(
            xs[previous] + (xs[current] - xs[previous]) * t,
            zs[previous] + (zs[current] - zs[previous]) * t,
            false,
          )
          addEdge(from, mid, kindFactor, width)
          from = mid
        }
        addEdge(from, current, kindFactor, width)
      }
      previous = current
      previousInside = inside
    }
  }

  const roadNodeCount = xs.length

  // --- lattices across open ground ----------------------------------------
  const areasWithLattice: string[] = []
  let latticeNodes = 0
  const latticeByArea: number[][] = []

  // Nodes along the desire-lines the walkable field had to invent (the path
  // off the road onto the sand, and so on). Without these the graph has no way
  // to express "cut across here", and routes to the beach end up with a first
  // leg that clips the wall the carve went round.
  for (const link of field.stats.stitched) {
    const length = Math.hypot(link.toX - link.x, link.toZ - link.z)
    const splits = Math.max(1, Math.round(length / 6))
    const chain: number[] = []
    let previous = -1
    for (let s = 0; s <= splits; s++) {
      const t = s / splits
      const x = link.x + (link.toX - link.x) * t
      const z = link.z + (link.toZ - link.z) * t
      if (!field.isWalkable(x, z)) continue
      const node = nodeAt(x, z, true)
      if (previous >= 0 && previous !== node && field.lineOfSight(xs[previous], zs[previous], x, z)) {
        addEdge(previous, node, 1.1, 3)
      }
      previous = node
      chain.push(node)
      latticeNodes++
    }
    if (chain.length > 0) latticeByArea.push(chain)
  }

  for (const area of layout.areas) {
    if (!OPEN_AREA_KINDS.has(area.kind)) continue
    if (area.points.length < 4) continue
    const bounds = polygonBounds(area.points)
    if (
      bounds.maxX < field.minX ||
      bounds.minX > field.maxX ||
      bounds.maxZ < field.minZ ||
      bounds.minZ > field.maxZ
    ) {
      continue
    }
    if (polygonArea(area.points) < minAreaForLattice) continue

    const members: number[] = []
    const x0 = Math.ceil((Math.max(bounds.minX, field.minX) + 1) / latticeSpacing) * latticeSpacing
    const z0 = Math.ceil((Math.max(bounds.minZ, field.minZ) + 1) / latticeSpacing) * latticeSpacing
    for (let z = z0; z <= Math.min(bounds.maxZ, field.maxZ); z += latticeSpacing) {
      for (let x = x0; x <= Math.min(bounds.maxX, field.maxX); x += latticeSpacing) {
        if (!pointInPolygon(area.points, x, z)) continue
        if (!field.isWalkable(x, z)) continue
        // Stay a stride clear of the fence line so nobody walks the railing.
        if (field.clearanceAt(x, z) < 1.2) continue
        members.push(nodeAt(x, z, true))
      }
    }
    if (members.length === 0) continue
    latticeNodes += members.length
    areasWithLattice.push(area.name ?? `${area.kind} @${Math.round(bounds.minX)}`)
    latticeByArea.push(members)
  }

  // Link lattice nodes to their neighbours and to the streets around them.
  const latticeLinkRange = latticeSpacing * 1.5
  for (const members of latticeByArea) {
    for (let a = 0; a < members.length; a++) {
      const ia = members[a]
      for (let b = a + 1; b < members.length; b++) {
        const ib = members[b]
        const d = Math.hypot(xs[ia] - xs[ib], zs[ia] - zs[ib])
        if (d > latticeLinkRange) continue
        if (!field.lineOfSight(xs[ia], zs[ia], xs[ib], zs[ib])) continue
        addEdge(ia, ib, 1, 20)
      }
      // Hook into the street network: the gate, the kerb, the beach entrance.
      let linked = 0
      for (let r = 0; r < roadNodeCount && linked < 3; r++) {
        const d = Math.hypot(xs[ia] - xs[r], zs[ia] - zs[r])
        if (d > latticeReach) continue
        if (!field.lineOfSight(xs[ia], zs[ia], xs[r], zs[r])) continue
        addEdge(ia, r, 1, 8)
        linked++
      }
    }
  }

  // --- drop nodes that are not on walkable ground -------------------------
  const nodeCountRaw = xs.length
  const keep = new Uint8Array(nodeCountRaw)
  let dropped = 0
  const probe = { x: 0, z: 0 }
  for (let i = 0; i < nodeCountRaw; i++) {
    if (field.isWalkable(xs[i], zs[i])) {
      keep[i] = 1
      continue
    }
    // A centreline vertex can land inside a footprint where OSM disagrees with
    // itself; nudge it onto the nearest floor rather than losing the junction.
    if (!isLattice[i] && field.snap(xs[i], zs[i], probe, 4)) {
      xs[i] = probe.x
      zs[i] = probe.z
      keep[i] = 1
    } else {
      dropped++
    }
  }

  // --- drop edges that do not survive the raster --------------------------
  // A surveyed centreline occasionally runs straight through a footprint (a
  // gatehouse, a courtyard mapped as a building, plain OSM disagreement). If
  // the raster says there is no clear ground along the segment, the segment is
  // not walkable, and routing must not offer it — otherwise somebody is sent
  // into a wall and stands there pushing.
  const edgeLive = new Uint8Array(edgeA.length).fill(1)
  let blockedEdges = 0
  for (let e = 0; e < edgeA.length; e++) {
    const a = edgeA[e]
    const b = edgeB[e]
    if (!keep[a] || !keep[b]) {
      edgeLive[e] = 0
      continue
    }
    if (!field.lineOfSight(xs[a], zs[a], xs[b], zs[b])) {
      edgeLive[e] = 0
      blockedEdges++
    }
  }

  // --- largest graph component only ---------------------------------------
  const adjacency: number[][] = Array.from({ length: nodeCountRaw }, () => [])
  for (let e = 0; e < edgeA.length; e++) {
    if (edgeLive[e] === 0) continue
    adjacency[edgeA[e]].push(e)
    adjacency[edgeB[e]].push(e)
  }
  const component = new Int32Array(nodeCountRaw).fill(-1)
  const componentSizes: number[] = []
  const stack: number[] = []
  for (let i = 0; i < nodeCountRaw; i++) {
    if (!keep[i] || component[i] >= 0) continue
    const id = componentSizes.length
    component[i] = id
    stack.length = 0
    stack.push(i)
    let size = 0
    while (stack.length > 0) {
      const v = stack.pop() as number
      size++
      for (const e of adjacency[v]) {
        const w = edgeA[e] === v ? edgeB[e] : edgeA[e]
        if (component[w] < 0) {
          component[w] = id
          stack.push(w)
        }
      }
    }
    componentSizes.push(size)
  }
  // The largest component IN EACH REGION, not the largest overall.
  //
  // WHY: with two festival cores 1.8 km apart there are two genuine components
  // and no walkable ground between them. Keeping only the bigger one deletes
  // Veli Ground wholesale — 400-odd nodes, the dance floor and the play park —
  // and every agent there is left with no graph to route on. Per region, the
  // guarantee this rule exists for still holds: inside a core, every node can
  // reach every other, so nobody is ever stranded or routed into a gap.
  const perRegion: Map<number, number>[] = regions.map(() => new Map<number, number>())
  for (let i = 0; i < nodeCountRaw; i++) {
    if (!keep[i] || component[i] < 0) continue
    const r = regionOf(xs[i], zs[i])
    if (r < 0) continue
    const counts = perRegion[r]
    counts.set(component[i], (counts.get(component[i]) ?? 0) + 1)
  }
  const kept = new Set<number>()
  for (const counts of perRegion) {
    let best = -1
    let bestSize = 0
    for (const [id, size] of counts) {
      if (size > bestSize) {
        bestSize = size
        best = id
      }
    }
    if (best >= 0) kept.add(best)
  }
  let pruned = 0
  for (let i = 0; i < nodeCountRaw; i++) {
    if (keep[i] && !kept.has(component[i])) {
      keep[i] = 0
      pruned++
    }
  }

  // --- compact into CSR ----------------------------------------------------
  const remap = new Int32Array(nodeCountRaw).fill(-1)
  let count = 0
  for (let i = 0; i < nodeCountRaw; i++) if (keep[i]) remap[i] = count++

  const nodeX = new Float32Array(count)
  const nodeZ = new Float32Array(count)
  for (let i = 0; i < nodeCountRaw; i++) {
    const j = remap[i]
    if (j < 0) continue
    nodeX[j] = xs[i]
    nodeZ[j] = zs[i]
  }

  const degree = new Uint32Array(count + 1)
  const liveEdges: number[] = []
  for (let e = 0; e < edgeA.length; e++) {
    if (edgeLive[e] === 0) continue
    const a = remap[edgeA[e]]
    const b = remap[edgeB[e]]
    if (a < 0 || b < 0) continue
    liveEdges.push(e)
    degree[a]++
    degree[b]++
  }
  const edgeStart = new Uint32Array(count + 1)
  let running = 0
  for (let i = 0; i < count; i++) {
    edgeStart[i] = running
    running += degree[i]
  }
  edgeStart[count] = running
  const edgeTo = new Uint32Array(running)
  const edgeCost = new Float32Array(running)
  const edgeLength = new Float32Array(running)
  const edgeWidth = new Float32Array(running)
  const cursor = Uint32Array.from(edgeStart.subarray(0, count))
  for (const e of liveEdges) {
    const a = remap[edgeA[e]]
    const b = remap[edgeB[e]]
    let slot = cursor[a]++
    edgeTo[slot] = b
    edgeCost[slot] = edgeCostList[e]
    edgeLength[slot] = edgeLenList[e]
    edgeWidth[slot] = edgeWidthList[e]
    slot = cursor[b]++
    edgeTo[slot] = a
    edgeCost[slot] = edgeCostList[e]
    edgeLength[slot] = edgeLenList[e]
    edgeWidth[slot] = edgeWidthList[e]
  }

  const stats: NavGraphStats = {
    nodeCount: count,
    edgeCount: running,
    latticeNodes,
    droppedNodes: dropped,
    prunedNodes: pruned,
    blockedEdges,
    areasWithLattice,
    buildMs: (typeof performance !== 'undefined' ? performance.now() : 0) - started,
  }

  return new CsrNavGraph(
    count,
    nodeX,
    nodeZ,
    edgeStart,
    edgeTo,
    edgeCost,
    edgeLength,
    edgeWidth,
    stats,
    { minX: field.minX, minZ: field.minZ, maxX: field.maxX },
  )
}

/**
 * Keyed by field so two fields (one per core, or a composite and a part) do
 * not evict each other — a single slot would rebuild the graph on every
 * alternating call, which is 40 ms a time.
 */
const memoised = new WeakMap<WalkableField, NavGraph>()

/** Memoised graph for a given field — every system shares one copy. */
export function getNavGraph(
  layout: FortKochiLayout,
  field: WalkableField,
  options?: NavGraphOptions,
): NavGraph {
  const hit = memoised.get(field)
  if (hit) return hit
  const graph = buildNavGraph(layout, field, options)
  memoised.set(field, graph)
  return graph
}
