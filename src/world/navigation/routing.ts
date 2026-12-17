/**
 * A* over the street graph, plus the smoothing that stops people walking
 * vertex-to-vertex like a tram.
 *
 * Three stages:
 *  1. A* on the CSR graph with a Euclidean heuristic, scaled by the cheapest
 *     kind factor (0.88) so it stays admissible even though footpaths cost less
 *     than their length.
 *  2. String-pulling against the walkable raster: walk forward from each kept
 *     point and keep the FARTHEST later point still in clear sight. This is
 *     what turns "follow Princess Street's 9 surveyed vertices" into "head for
 *     the corner".
 *  3. Corner rounding: each surviving corner becomes two points at 30%/70%
 *     along its legs, so the turn is a curve a walking person can take without
 *     stopping. Only applied where the shortcut is itself clear.
 *
 * COST: an A* over ~1 400 nodes costs well under 0.2 ms, and routes are cached,
 * but it is still the single most expensive thing a person does. The simulation
 * therefore budgets a maximum of 4 route requests per simulation step
 * (see useCrowdSimulation) — a crowd of 400 repaths in bursts of four, not all
 * at once, so no frame ever pays for more than ~0.8 ms of pathfinding.
 *
 * Scratch arrays are allocated once per graph and reused via a visit stamp, so
 * routing allocates nothing after warm-up.
 */

import type { NavGraph } from './navGraph'
import type { WalkableField } from './walkable'

/** Cheapest kind multiplier in navGraph.KIND_COST — keeps the heuristic admissible. */
const HEURISTIC_SCALE = 0.88

/** Hard cap on A* expansions. A route across the whole peninsula needs ~600. */
const MAX_EXPANSIONS = 4000

export interface RouteBuffer {
  /** Flat `[x0, z0, x1, z1, …]`. */
  points: Float32Array
  /** Number of waypoints held (not floats). */
  count: number
  /** Path length in metres. */
  distance: number
  /** True when the route had to be decimated to fit the buffer. */
  truncated: boolean
}

export function createRouteBuffer(capacity = 48): RouteBuffer {
  return { points: new Float32Array(capacity * 2), count: 0, distance: 0, truncated: false }
}

interface Scratch {
  gScore: Float32Array
  fScore: Float32Array
  cameFrom: Int32Array
  stamp: Int32Array
  closed: Uint8Array
  heap: Int32Array
  heapPos: Int32Array
  heapSize: number
  stampValue: number
  nodePath: Int32Array
  smoothX: Float64Array
  smoothZ: Float64Array
  pullX: Float64Array
  pullZ: Float64Array
  roundX: Float64Array
  roundZ: Float64Array
}

const scratchByGraph = new WeakMap<NavGraph, Scratch>()

/** Reused so route planning allocates nothing after warm-up. */
const via = { x: 0, z: 0 }

function scratchFor(graph: NavGraph): Scratch {
  const existing = scratchByGraph.get(graph)
  if (existing) return existing
  const n = graph.nodeCount
  const scratch: Scratch = {
    gScore: new Float32Array(n),
    fScore: new Float32Array(n),
    cameFrom: new Int32Array(n),
    stamp: new Int32Array(n),
    closed: new Uint8Array(n),
    heap: new Int32Array(n + 1),
    heapPos: new Int32Array(n),
    heapSize: 0,
    stampValue: 0,
    nodePath: new Int32Array(n),
    smoothX: new Float64Array(n + 2),
    smoothZ: new Float64Array(n + 2),
    pullX: new Float64Array(n + 2),
    pullZ: new Float64Array(n + 2),
    roundX: new Float64Array(2 * n + 6),
    roundZ: new Float64Array(2 * n + 6),
  }
  scratchByGraph.set(graph, scratch)
  return scratch
}

// --- binary heap over node ids, ordered by fScore ---------------------------

function heapPush(s: Scratch, node: number): void {
  let i = ++s.heapSize
  s.heap[i] = node
  s.heapPos[node] = i
  while (i > 1) {
    const parent = i >> 1
    if (s.fScore[s.heap[parent]] <= s.fScore[s.heap[i]]) break
    const tmp = s.heap[parent]
    s.heap[parent] = s.heap[i]
    s.heap[i] = tmp
    s.heapPos[s.heap[i]] = i
    s.heapPos[s.heap[parent]] = parent
    i = parent
  }
}

function heapSiftDown(s: Scratch, start: number): void {
  let i = start
  for (;;) {
    const left = i << 1
    if (left > s.heapSize) break
    const right = left + 1
    let child = left
    if (right <= s.heapSize && s.fScore[s.heap[right]] < s.fScore[s.heap[left]]) child = right
    if (s.fScore[s.heap[i]] <= s.fScore[s.heap[child]]) break
    const tmp = s.heap[child]
    s.heap[child] = s.heap[i]
    s.heap[i] = tmp
    s.heapPos[s.heap[i]] = i
    s.heapPos[s.heap[child]] = child
    i = child
  }
}

function heapPop(s: Scratch): number {
  const top = s.heap[1]
  s.heap[1] = s.heap[s.heapSize--]
  if (s.heapSize > 0) {
    s.heapPos[s.heap[1]] = 1
    heapSiftDown(s, 1)
  }
  return top
}

function heapDecrease(s: Scratch, node: number): void {
  let i = s.heapPos[node]
  while (i > 1) {
    const parent = i >> 1
    if (s.fScore[s.heap[parent]] <= s.fScore[s.heap[i]]) break
    const tmp = s.heap[parent]
    s.heap[parent] = s.heap[i]
    s.heap[i] = tmp
    s.heapPos[s.heap[i]] = i
    s.heapPos[s.heap[parent]] = parent
    i = parent
  }
}

// --- route cache ------------------------------------------------------------

/**
 * Node-id paths keyed by `start>goal`. Everybody heading from the fishing nets
 * to the Parade Ground at 23:30 shares one A*; only the smoothing is per person
 * (their start and target points differ by a few metres).
 */
const CACHE_LIMIT = 256
const pathCache = new Map<number, Int32Array>()

export interface RoutingStats {
  searches: number
  cacheHits: number
  failures: number
  expansions: number
}

const stats: RoutingStats = { searches: 0, cacheHits: 0, failures: 0, expansions: 0 }

export function routingStats(): Readonly<RoutingStats> {
  return stats
}

export function clearRouteCache(): void {
  pathCache.clear()
}

function cacheKey(start: number, goal: number): number {
  return start * 0x10000 + goal
}

/** A* between two graph nodes. Returns node ids start→goal, or null. */
function searchNodes(graph: NavGraph, start: number, goal: number): Int32Array | null {
  const key = cacheKey(start, goal)
  const cached = pathCache.get(key)
  if (cached) {
    stats.cacheHits++
    // Refresh insertion order so hot routes survive eviction.
    pathCache.delete(key)
    pathCache.set(key, cached)
    return cached
  }

  stats.searches++
  const s = scratchFor(graph)
  const stamp = ++s.stampValue
  s.heapSize = 0

  const goalX = graph.nodeX[goal]
  const goalZ = graph.nodeZ[goal]

  s.stamp[start] = stamp
  s.closed[start] = 0
  s.gScore[start] = 0
  s.cameFrom[start] = -1
  s.fScore[start] = Math.hypot(graph.nodeX[start] - goalX, graph.nodeZ[start] - goalZ)
  heapPush(s, start)

  let expansions = 0
  let found = false
  while (s.heapSize > 0) {
    const current = heapPop(s)
    if (current === goal) {
      found = true
      break
    }
    if (s.closed[current] === 1 && s.stamp[current] === stamp) continue
    s.closed[current] = 1
    if (++expansions > MAX_EXPANSIONS) break

    const end = graph.edgeStart[current + 1]
    const g = s.gScore[current]
    for (let e = graph.edgeStart[current]; e < end; e++) {
      const next = graph.edgeTo[e]
      const tentative = g + graph.edgeCost[e]
      if (s.stamp[next] !== stamp) {
        s.stamp[next] = stamp
        s.closed[next] = 0
        s.gScore[next] = tentative
        s.cameFrom[next] = current
        s.fScore[next] =
          tentative +
          Math.hypot(graph.nodeX[next] - goalX, graph.nodeZ[next] - goalZ) * HEURISTIC_SCALE
        heapPush(s, next)
      } else if (tentative < s.gScore[next]) {
        s.gScore[next] = tentative
        s.cameFrom[next] = current
        s.fScore[next] =
          tentative +
          Math.hypot(graph.nodeX[next] - goalX, graph.nodeZ[next] - goalZ) * HEURISTIC_SCALE
        if (s.closed[next] === 1) {
          s.closed[next] = 0
          heapPush(s, next)
        } else {
          heapDecrease(s, next)
        }
      }
    }
  }

  stats.expansions += expansions
  if (!found) {
    stats.failures++
    return null
  }

  let length = 0
  for (let node = goal; node >= 0; node = s.cameFrom[node]) {
    s.nodePath[length++] = node
  }
  const path = new Int32Array(length)
  for (let i = 0; i < length; i++) path[i] = s.nodePath[length - 1 - i]

  if (pathCache.size >= CACHE_LIMIT) {
    const oldest = pathCache.keys().next()
    if (!oldest.done) pathCache.delete(oldest.value)
  }
  pathCache.set(key, path)
  return path
}

/**
 * One-bounce visibility repair.
 *
 * A person standing in a pocket — the middle of a club ground, a courtyard, a
 * stretch of sand — sometimes has no graph node in straight sight: the way out
 * is round a corner. Rather than hand back a first leg that walks into a wall,
 * look for a single intermediate point with clear ground to both ends. Twelve
 * directions at four distances is 48 cheap grid walks, and it only runs for the
 * few endpoints that need it.
 */
function repairVisibility(
  field: WalkableField,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  out: { x: number; z: number },
): boolean {
  const baseAngle = Math.atan2(toZ - fromZ, toX - fromX)
  for (const distance of [6, 12, 20, 30]) {
    for (let k = 0; k < 12; k++) {
      // Sweep outward from the direction we want to go, alternating sides.
      const offset = (Math.ceil(k / 2) * (k % 2 === 0 ? 1 : -1) * Math.PI) / 6
      const angle = baseAngle + offset
      const x = fromX + Math.cos(angle) * distance
      const z = fromZ + Math.sin(angle) * distance
      if (!field.isWalkable(x, z)) continue
      if (!field.lineOfSight(fromX, fromZ, x, z)) continue
      if (!field.lineOfSight(x, z, toX, toZ)) continue
      out.x = x
      out.z = z
      return true
    }
  }
  return false
}

export interface RouteOptions {
  /** Skip smoothing — used for frozen far-away agents that only need a line. */
  smooth?: boolean
  /** Lane bias in metres: positive pushes the whole route to the walker's left. */
  keepLeft?: number
}

/**
 * Plan a walk from (sx,sz) to (tx,tz), writing waypoints into `out`.
 * Returns false when either end is off the walkable network.
 */
export function findRoute(
  graph: NavGraph,
  field: WalkableField,
  sx: number,
  sz: number,
  tx: number,
  tz: number,
  out: RouteBuffer,
  options: RouteOptions = {},
): boolean {
  out.count = 0
  out.distance = 0
  out.truncated = false

  const capacity = out.points.length >> 1
  if (capacity < 2) return false

  // Short hop with clear ground: no graph needed, just walk there.
  const direct = Math.hypot(tx - sx, tz - sz)
  if (direct < 90 && field.lineOfSight(sx, sz, tx, tz)) {
    out.points[0] = sx
    out.points[1] = sz
    out.points[2] = tx
    out.points[3] = tz
    out.count = 2
    out.distance = direct
    return true
  }

  const startNode = graph.nearestVisibleNode(field, sx, sz)
  const goalNode = graph.nearestVisibleNode(field, tx, tz)
  if (startNode < 0 || goalNode < 0) return false

  let nodes: Int32Array | null
  if (startNode === goalNode) {
    nodes = Int32Array.of(startNode)
  } else {
    nodes = searchNodes(graph, startNode, goalNode)
    if (!nodes) return false
  }

  const s = scratchFor(graph)
  // Raw polyline: where we stand, the street, where we are going. Graph edges
  // are checked against the raster when the graph is built, so only the two
  // legs that join the walker and their destination to the network can be bad.
  let raw = 0
  s.smoothX[raw] = sx
  s.smoothZ[raw] = sz
  raw++
  const firstX = graph.nodeX[nodes[0]]
  const firstZ = graph.nodeZ[nodes[0]]
  if (
    !field.lineOfSight(sx, sz, firstX, firstZ) &&
    repairVisibility(field, sx, sz, firstX, firstZ, via)
  ) {
    s.smoothX[raw] = via.x
    s.smoothZ[raw] = via.z
    raw++
  }
  for (let i = 0; i < nodes.length; i++) {
    const x = graph.nodeX[nodes[i]]
    const z = graph.nodeZ[nodes[i]]
    if (Math.abs(x - s.smoothX[raw - 1]) + Math.abs(z - s.smoothZ[raw - 1]) < 0.3) continue
    s.smoothX[raw] = x
    s.smoothZ[raw] = z
    raw++
  }
  if (Math.abs(tx - s.smoothX[raw - 1]) + Math.abs(tz - s.smoothZ[raw - 1]) > 0.3) {
    const lastX = s.smoothX[raw - 1]
    const lastZ = s.smoothZ[raw - 1]
    if (!field.lineOfSight(lastX, lastZ, tx, tz) && repairVisibility(field, tx, tz, lastX, lastZ, via)) {
      s.smoothX[raw] = via.x
      s.smoothZ[raw] = via.z
      raw++
    }
    s.smoothX[raw] = tx
    s.smoothZ[raw] = tz
    raw++
  }

  if (options.smooth === false) {
    return writeRoute(out, s.smoothX, s.smoothZ, raw, capacity)
  }

  // Stage 2 — string pull.
  let pulled = 0
  s.pullX[pulled] = s.smoothX[0]
  s.pullZ[pulled] = s.smoothZ[0]
  pulled++
  let anchor = 0
  while (anchor < raw - 1) {
    let best = anchor + 1
    for (let probe = raw - 1; probe > anchor + 1; probe--) {
      if (
        field.lineOfSight(s.smoothX[anchor], s.smoothZ[anchor], s.smoothX[probe], s.smoothZ[probe])
      ) {
        best = probe
        break
      }
    }
    s.pullX[pulled] = s.smoothX[best]
    s.pullZ[pulled] = s.smoothZ[best]
    pulled++
    anchor = best
  }

  // Stage 3 — round the corners so the turn is walkable at speed.
  let rounded = 0
  s.roundX[rounded] = s.pullX[0]
  s.roundZ[rounded] = s.pullZ[0]
  rounded++
  for (let i = 1; i < pulled - 1; i++) {
    const px = s.pullX[i - 1]
    const pz = s.pullZ[i - 1]
    const cx = s.pullX[i]
    const cz = s.pullZ[i]
    const nx = s.pullX[i + 1]
    const nz = s.pullZ[i + 1]
    const inX = cx + (px - cx) * 0.3
    const inZ = cz + (pz - cz) * 0.3
    const outX = cx + (nx - cx) * 0.3
    const outZ = cz + (nz - cz) * 0.3
    if (field.lineOfSight(inX, inZ, outX, outZ)) {
      s.roundX[rounded] = inX
      s.roundZ[rounded] = inZ
      rounded++
      s.roundX[rounded] = outX
      s.roundZ[rounded] = outZ
      rounded++
    } else {
      s.roundX[rounded] = cx
      s.roundZ[rounded] = cz
      rounded++
    }
  }
  s.roundX[rounded] = s.pullX[pulled - 1]
  s.roundZ[rounded] = s.pullZ[pulled - 1]
  rounded++

  // Optional lane bias: shift interior waypoints to the walker's left, which in
  // India is the side you keep to. Only as far as the corridor allows.
  const bias = options.keepLeft ?? 0
  if (bias !== 0) {
    for (let i = 1; i < rounded - 1; i++) {
      const dx = s.roundX[i + 1] - s.roundX[i - 1]
      const dz = s.roundZ[i + 1] - s.roundZ[i - 1]
      const len = Math.hypot(dx, dz)
      if (len < 1e-3) continue
      // Left of travel direction (x east, z south) is (dz, -dx)/len.
      const lx = s.roundX[i] + (dz / len) * bias
      const lz = s.roundZ[i] + (-dx / len) * bias
      if (field.isWalkable(lx, lz) && field.clearanceAt(lx, lz) > 0.6) {
        s.roundX[i] = lx
        s.roundZ[i] = lz
      }
    }
  }

  return writeRoute(out, s.roundX, s.roundZ, rounded, capacity)
}

function writeRoute(
  out: RouteBuffer,
  xs: Float64Array,
  zs: Float64Array,
  count: number,
  capacity: number,
): boolean {
  if (count < 2) return false
  // Decimate uniformly if the walk has more corners than the buffer holds;
  // the ends are always kept so the person still arrives where they meant to.
  const keepEvery = count > capacity ? Math.ceil((count - 2) / (capacity - 2)) : 1
  let written = 0
  let distance = 0
  let lastX = xs[0]
  let lastZ = zs[0]
  out.points[0] = lastX
  out.points[1] = lastZ
  written = 1
  for (let i = 1; i < count - 1; i++) {
    if (i % keepEvery !== 0) continue
    if (written >= capacity - 1) break
    out.points[written * 2] = xs[i]
    out.points[written * 2 + 1] = zs[i]
    distance += Math.hypot(xs[i] - lastX, zs[i] - lastZ)
    lastX = xs[i]
    lastZ = zs[i]
    written++
  }
  out.points[written * 2] = xs[count - 1]
  out.points[written * 2 + 1] = zs[count - 1]
  distance += Math.hypot(xs[count - 1] - lastX, zs[count - 1] - lastZ)
  written++
  out.count = written
  out.distance = distance
  out.truncated = keepEvery > 1
  return true
}
