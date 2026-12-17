/**
 * A drivable lane graph built from the real Fort Kochi road polylines in
 * `data/marine-drive-layout.json`.
 *
 * WHY A SEPARATE GRAPH
 * The layout file stores OSM ways: one polyline per way, with ways meeting at
 * shared vertices rather than at explicit junction nodes. Vehicles need the
 * opposite shape — short links between junctions, each carrying a lane
 * centreline they can actually follow. So this module
 *   1. keeps only the kinds a vehicle may legally use,
 *   2. drops anything inside a barricaded zone,
 *   3. finds junctions by coordinate identity (shared vertices are written with
 *      the same 0.1 m precision in the file, so an exact key match is reliable),
 *   4. splits every way at its junctions into links,
 *   5. gives each link two directed lanes, each offset to the LEFT of the
 *      centreline, because India drives on the left.
 *
 * LEFT-HAND LANES
 * With y up and travel direction d = (dx, dz) on the ground plane, the driver's
 * left-hand side is up x forward = (0,1,0) x (dx,0,dz) = (dz, 0, -dx). Sanity
 * check: heading north is d = (0,-1) in (x,z), which gives (-1, 0) — due west,
 * which is indeed on your left when you face north. Each directed lane is
 * therefore pushed along (dz, -dx) by `laneOffset * width`, which puts the two
 * directions of a two-way road on opposite sides of the centreline with each
 * one on the left of its own direction of travel.
 */

/** Road record as it appears in the master layout file. */
export type LayoutRoad = {
  osm?: number
  name?: string
  kind: string
  width: number
  surface?: string
  oneway?: boolean
  points: readonly (readonly number[])[]
}

/** Closed polygon, in world (x, z) metres. */
export type Polygon = readonly (readonly number[])[]

/** A zone the police have barricaded off; no vehicle may enter it. */
export type Zone = {
  key: string
  name: string
  /** Centre, used to measure how "close to the action" a road is. */
  x: number
  z: number
  outline: Polygon
  /**
   * How far outside the fence line the barricade furniture is set out. The
   * exclusion itself is the outline exactly: the perimeter roads run only
   * 3.8-8 m from these fences and must stay drivable, so padding the exclusion
   * outwards would wrongly delete Parade Road, Lily Street and Ridsdale Road.
   */
  pad: number
  /**
   * Police ban parking for this far around the zone on New Year's night, so no
   * parked vehicle may be generated inside this ring.
   */
  noParkingRadius: number
}

export type DrivableKind =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'unclassified'
  | 'residential'
  | 'living_street'
  | 'service'

/** Kinds a vehicle may drive on. */
export const DRIVABLE_KINDS: ReadonlySet<string> = new Set<DrivableKind>([
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'service',
])

/** Kinds that are for people on foot (or bikes) only — never driven on. */
export const PEDESTRIAN_KINDS: ReadonlySet<string> = new Set([
  'pedestrian',
  'footway',
  'path',
  'steps',
  'cycleway',
])

/**
 * Free-flow speed by road kind, m/s. These are already well below the legal
 * limits: on New Year's night the whole peninsula crawls.
 */
export const KIND_SPEED: Readonly<Record<DrivableKind, number>> = {
  primary: 11.0,
  secondary: 8.3,
  tertiary: 6.9,
  unclassified: 5.6,
  residential: 4.4,
  living_street: 3.3,
  service: 2.8,
}

/** Who goes first at a junction. Higher wins. */
export const KIND_RANK: Readonly<Record<DrivableKind, number>> = {
  primary: 6,
  secondary: 5,
  tertiary: 4,
  unclassified: 3,
  residential: 2,
  living_street: 1,
  service: 0,
}

/** How often traffic is generated on a kind, relative to the others. */
const KIND_SPAWN_WEIGHT: Readonly<Record<DrivableKind, number>> = {
  primary: 6,
  secondary: 5,
  tertiary: 3.5,
  unclassified: 2.5,
  residential: 1.2,
  living_street: 0.6,
  service: 0.35,
}

export type GraphNode = {
  x: number
  z: number
  /** Directed lane ids that leave this node. */
  out: number[]
  /** Directed lane ids that arrive at this node. */
  in: number[]
  /** True when more than two lanes leave — i.e. a real junction, not a kink. */
  junction: boolean
  /**
   * True when this node is only where a road left the simulated area, not a
   * real end of street. Vehicles are recycled here instead of making a U-turn
   * in the middle of a road that actually carries on.
   */
  gate: boolean
}

export type Lane = {
  id: number
  link: number
  kind: DrivableKind
  width: number
  name: string
  from: number
  to: number
  /** Lane centreline, flattened as x, z, x, z, ... */
  points: Float32Array
  /** Arc length at each point; `cum[last]` is the lane length. */
  cum: Float32Array
  length: number
  /** Free-flow speed for this lane, m/s. */
  speed: number
  rank: number
  /** The same link travelled the other way. */
  reverse: number
  /** Unit direction at s = 0. */
  startDirX: number
  startDirZ: number
  /** Unit direction at s = length. */
  endDirX: number
  endDirZ: number
}

/** The raw (un-offset) link, kept because parking is measured off the kerb. */
export type RoadLink = {
  id: number
  kind: DrivableKind
  width: number
  name: string
  points: Float32Array
  cum: Float32Array
  length: number
  /** Smallest distance from this link to any barricaded zone outline. */
  zoneDistance: number
}

export type RoadNetwork = {
  nodes: GraphNode[]
  lanes: Lane[]
  links: RoadLink[]
  /** Lane ids weighted for spawning, biggest roads most often. */
  spawnLanes: number[]
  zones: readonly Zone[]
  center: readonly [number, number]
  radius: number
}

export type BuildOptions = {
  zones: readonly Zone[]
  center: readonly [number, number]
  radius: number
  /**
   * Lane centre offset as a fraction of road width. A quarter of the width puts
   * the lane centre halfway between the centreline and the kerb, which is where
   * a real lane sits on a two-lane road.
   */
  laneOffset?: number
  /** Links shorter than this are merged away rather than becoming lanes. */
  minLinkLength?: number
}

/* ------------------------------------------------------------------ *
 * Geometry helpers
 * ------------------------------------------------------------------ */

/** Standard even-odd ray cast. */
export function pointInPolygon(x: number, z: number, polygon: Polygon): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0]
    const zi = polygon[i][1]
    const xj = polygon[j][0]
    const zj = polygon[j][1]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

function distanceToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax
  const dz = bz - az
  const lengthSquared = dx * dx + dz * dz
  let t = lengthSquared > 0 ? ((px - ax) * dx + (pz - az) * dz) / lengthSquared : 0
  t = t < 0 ? 0 : t > 1 ? 1 : t
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz))
}

/** Distance from a point to a polygon's boundary (always positive). */
export function distanceToPolygon(x: number, z: number, polygon: Polygon): number {
  let best = Infinity
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const d = distanceToSegment(x, z, polygon[i][0], polygon[i][1], polygon[j][0], polygon[j][1])
    if (d < best) best = d
  }
  return best
}

/** Negative inside a zone, positive outside, in metres from the fence line. */
export function signedZoneDistance(x: number, z: number, zones: readonly Zone[]): number {
  let best = Infinity
  for (const zone of zones) {
    const d = distanceToPolygon(x, z, zone.outline)
    const signed = pointInPolygon(x, z, zone.outline) ? -d : d
    if (signed < best) best = signed
  }
  return best
}

/**
 * A grid-bucketed "is this point inside one of these polygons" test. Fort
 * Kochi's buildings come right up to the road edge, so parked vehicles have to
 * be checked against 800-odd footprints; a plain loop would be 800 polygon
 * tests per candidate, and there are thousands of candidates.
 */
export function createFootprintIndex(
  polygons: readonly Polygon[],
  cellSize = 25,
): (x: number, z: number) => boolean {
  const buckets = new Map<string, Polygon[]>()
  for (const polygon of polygons) {
    if (polygon.length < 3) continue
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (const point of polygon) {
      if (point[0] < minX) minX = point[0]
      if (point[0] > maxX) maxX = point[0]
      if (point[1] < minZ) minZ = point[1]
      if (point[1] > maxZ) maxZ = point[1]
    }
    for (let cx = Math.floor(minX / cellSize); cx <= Math.floor(maxX / cellSize); cx++) {
      for (let cz = Math.floor(minZ / cellSize); cz <= Math.floor(maxZ / cellSize); cz++) {
        const key = `${cx}|${cz}`
        let bucket = buckets.get(key)
        if (!bucket) {
          bucket = []
          buckets.set(key, bucket)
        }
        bucket.push(polygon)
      }
    }
  }
  return (x: number, z: number): boolean => {
    const bucket = buckets.get(`${Math.floor(x / cellSize)}|${Math.floor(z / cellSize)}`)
    if (!bucket) return false
    for (const polygon of bucket) if (pointInPolygon(x, z, polygon)) return true
    return false
  }
}

/** True when the point falls inside a barricaded zone. */
export function isBarricaded(x: number, z: number, zones: readonly Zone[]): boolean {
  for (const zone of zones) if (pointInPolygon(x, z, zone.outline)) return true
  return false
}

/* ------------------------------------------------------------------ *
 * Polyline utilities
 * ------------------------------------------------------------------ */

function cumulative(points: Float32Array): { cum: Float32Array; length: number } {
  const count = points.length / 2
  const cum = new Float32Array(count)
  let total = 0
  for (let i = 1; i < count; i++) {
    total += Math.hypot(points[i * 2] - points[(i - 1) * 2], points[i * 2 + 1] - points[(i - 1) * 2 + 1])
    cum[i] = total
  }
  return { cum, length: total }
}

/**
 * Offset a polyline to the LEFT of its direction of travel. At an interior
 * vertex the two segment normals are averaged and the step lengthened by
 * 1 / (m . n) so the offset line keeps a constant distance round the corner —
 * a plain averaged normal would pinch the lane in on every bend.
 */
function offsetLeft(points: Float32Array, distance: number): Float32Array {
  const count = points.length / 2
  const out = new Float32Array(points.length)
  // Per-segment left normals.
  const normals = new Float32Array((count - 1) * 2)
  for (let i = 0; i < count - 1; i++) {
    const dx = points[(i + 1) * 2] - points[i * 2]
    const dz = points[(i + 1) * 2 + 1] - points[i * 2 + 1]
    const len = Math.hypot(dx, dz) || 1
    // left = (dz, -dx), normalised.
    normals[i * 2] = dz / len
    normals[i * 2 + 1] = -dx / len
  }
  for (let i = 0; i < count; i++) {
    const aIndex = i === 0 ? 0 : i - 1
    const bIndex = i === count - 1 ? count - 2 : i
    const ax = normals[aIndex * 2]
    const az = normals[aIndex * 2 + 1]
    const bx = normals[bIndex * 2]
    const bz = normals[bIndex * 2 + 1]
    let mx = ax + bx
    let mz = az + bz
    const mLen = Math.hypot(mx, mz)
    if (mLen < 1e-5) {
      // A perfect hairpin: fall back to the incoming normal.
      mx = ax
      mz = az
    } else {
      mx /= mLen
      mz /= mLen
    }
    // Miter length, clamped so a near-hairpin cannot throw a spike across town.
    const dot = Math.max(0.42, mx * ax + mz * az)
    const step = Math.min(distance / dot, distance * 2.4)
    out[i * 2] = points[i * 2] + mx * step
    out[i * 2 + 1] = points[i * 2 + 1] + mz * step
  }
  return out
}

function reversePolyline(points: Float32Array): Float32Array {
  const count = points.length / 2
  const out = new Float32Array(points.length)
  for (let i = 0; i < count; i++) {
    out[i * 2] = points[(count - 1 - i) * 2]
    out[i * 2 + 1] = points[(count - 1 - i) * 2 + 1]
  }
  return out
}

/* ------------------------------------------------------------------ *
 * Sampling
 * ------------------------------------------------------------------ */

export type LaneSample = { x: number; z: number; dirX: number; dirZ: number }

/** Point and unit direction `s` metres along a lane. Clamped at both ends. */
export function sampleLane(lane: Lane, s: number, out: LaneSample): LaneSample {
  const cum = lane.cum
  const count = cum.length
  if (count < 2) {
    out.x = lane.points[0]
    out.z = lane.points[1]
    out.dirX = lane.startDirX
    out.dirZ = lane.startDirZ
    return out
  }
  const clamped = s <= 0 ? 0 : s >= lane.length ? lane.length : s
  // Binary search for the segment containing `clamped`.
  let lo = 0
  let hi = count - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (cum[mid] <= clamped) lo = mid
    else hi = mid
  }
  const segmentLength = cum[hi] - cum[lo]
  const t = segmentLength > 1e-6 ? (clamped - cum[lo]) / segmentLength : 0
  const ax = lane.points[lo * 2]
  const az = lane.points[lo * 2 + 1]
  const bx = lane.points[hi * 2]
  const bz = lane.points[hi * 2 + 1]
  out.x = ax + (bx - ax) * t
  out.z = az + (bz - az) * t
  const len = Math.hypot(bx - ax, bz - az) || 1
  out.dirX = (bx - ax) / len
  out.dirZ = (bz - az) / len
  return out
}

/**
 * Closest point on a lane to (x, z), searched only within `window` metres of
 * `near`. Local search keeps this O(few segments) per vehicle per frame, which
 * is what makes re-syncing an integrated pose back onto its path affordable.
 */
export function projectOntoLane(
  lane: Lane,
  x: number,
  z: number,
  near: number,
  window: number,
): { s: number; distance: number } {
  const count = lane.cum.length
  let bestS = near
  let bestDistance = Infinity
  const low = near - window
  const high = near + window
  // Binary-search the first segment in range; a long lane can hold dozens of
  // vertices and this runs for every vehicle on every frame.
  let first = 0
  let last = count - 1
  while (last - first > 1) {
    const mid = (first + last) >> 1
    if (lane.cum[mid] < low) first = mid
    else last = mid
  }
  for (let i = first; i < count - 1; i++) {
    if (lane.cum[i] > high) break
    const ax = lane.points[i * 2]
    const az = lane.points[i * 2 + 1]
    const bx = lane.points[(i + 1) * 2]
    const bz = lane.points[(i + 1) * 2 + 1]
    const dx = bx - ax
    const dz = bz - az
    const lengthSquared = dx * dx + dz * dz
    let t = lengthSquared > 0 ? ((x - ax) * dx + (z - az) * dz) / lengthSquared : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const px = ax + t * dx
    const pz = az + t * dz
    const d = Math.hypot(x - px, z - pz)
    if (d < bestDistance) {
      bestDistance = d
      bestS = lane.cum[i] + t * Math.sqrt(lengthSquared)
    }
  }
  return { s: bestS, distance: bestDistance }
}

/* ------------------------------------------------------------------ *
 * Build
 * ------------------------------------------------------------------ */

/** 0.1 m keys: the layout file writes shared vertices at exactly this precision. */
function nodeKey(x: number, z: number): string {
  return `${Math.round(x * 10)}|${Math.round(z * 10)}`
}

/**
 * Cut a polyline into the runs that lie inside the simulated circle, inserting
 * the exact boundary crossings. Crossing points are recorded in `gateKeys` so
 * the resulting dead ends can be told apart from real ones.
 */
function clipToCircle(
  points: readonly (readonly number[])[],
  cx: number,
  cz: number,
  radius: number,
  radiusSquared: number,
  gateKeys: Set<string>,
): number[][] {
  const inside = (x: number, z: number): boolean => {
    const dx = x - cx
    const dz = z - cz
    return dx * dx + dz * dz <= radiusSquared
  }
  /** Parameter along A->B where the segment crosses the circle, or null. */
  const crossing = (ax: number, az: number, bx: number, bz: number, wantEntry: boolean) => {
    const dx = bx - ax
    const dz = bz - az
    const fx = ax - cx
    const fz = az - cz
    const a = dx * dx + dz * dz
    if (a < 1e-9) return null
    const b = 2 * (fx * dx + fz * dz)
    const c = fx * fx + fz * fz - radius * radius
    const disc = b * b - 4 * a * c
    if (disc < 0) return null
    const root = Math.sqrt(disc)
    const t1 = (-b - root) / (2 * a)
    const t2 = (-b + root) / (2 * a)
    // Entering uses the first root in range, leaving the second.
    const candidates = wantEntry ? [t1, t2] : [t2, t1]
    for (const t of candidates) if (t >= 0 && t <= 1) return t
    return null
  }

  const runs: number[][] = []
  let current: number[] = []
  for (let i = 0; i < points.length; i++) {
    const x = points[i][0]
    const z = points[i][1]
    const here = inside(x, z)
    if (i > 0) {
      const px = points[i - 1][0]
      const pz = points[i - 1][1]
      const there = inside(px, pz)
      if (there && !here) {
        // Leaving: end the run on the boundary.
        const t = crossing(px, pz, x, z, false)
        if (t !== null) {
          const bx = px + (x - px) * t
          const bz = pz + (z - pz) * t
          current.push(bx, bz)
          gateKeys.add(nodeKey(bx, bz))
        }
        if (current.length >= 4) runs.push(current)
        current = []
        continue
      }
      if (!there && here) {
        // Entering: start a fresh run on the boundary.
        const t = crossing(px, pz, x, z, true)
        if (t !== null) {
          const bx = px + (x - px) * t
          const bz = pz + (z - pz) * t
          current = [bx, bz]
          gateKeys.add(nodeKey(bx, bz))
        }
      }
    }
    if (here) current.push(x, z)
  }
  if (current.length >= 4) runs.push(current)
  return runs
}

export function buildRoadNetwork(
  roads: readonly LayoutRoad[],
  options: BuildOptions,
): RoadNetwork {
  const laneOffset = options.laneOffset ?? 0.25
  const minLinkLength = options.minLinkLength ?? 1.2
  const { zones, center, radius } = options
  const [cx, cz] = center
  const radiusSquared = radius * radius

  // --- 1. Drivable kinds only, clipped to the simulated area. ---
  // Clipping matters for performance as much as for sense: without it a single
  // OSM way can run a kilometre out of town and carry vehicles with it, which
  // burns simulation budget on traffic nobody can see.
  const gateKeys = new Set<string>()
  const usable: { road: LayoutRoad; points: number[] }[] = []
  for (const road of roads) {
    if (!DRIVABLE_KINDS.has(road.kind)) continue
    for (const run of clipToCircle(road.points, cx, cz, radius, radiusSquared, gateKeys)) {
      if (run.length >= 4) usable.push({ road, points: run })
    }
  }

  // --- 2. Junction detection by coordinate identity. ---
  const vertexWays = new Map<string, Set<number>>()
  const vertexHits = new Map<string, number>()
  usable.forEach((entry, index) => {
    for (let i = 0; i < entry.points.length; i += 2) {
      const key = nodeKey(entry.points[i], entry.points[i + 1])
      let set = vertexWays.get(key)
      if (!set) {
        set = new Set()
        vertexWays.set(key, set)
      }
      set.add(index)
      vertexHits.set(key, (vertexHits.get(key) ?? 0) + 1)
    }
  })

  const isJunctionKey = (key: string): boolean => {
    const ways = vertexWays.get(key)
    if (!ways) return false
    // Two different ways meeting, or one way touching itself (a loop).
    return ways.size > 1 || (vertexHits.get(key) ?? 0) > 1
  }

  // --- 3. Split ways into links at junctions, skipping barricaded ground. ---
  const nodes: GraphNode[] = []
  const nodeIds = new Map<string, number>()
  const nodeIdFor = (x: number, z: number): number => {
    const key = nodeKey(x, z)
    const existing = nodeIds.get(key)
    if (existing !== undefined) return existing
    const id = nodes.length
    nodes.push({ x, z, out: [], in: [], junction: false, gate: gateKeys.has(key) })
    nodeIds.set(key, id)
    return id
  }

  const links: RoadLink[] = []
  const lanes: Lane[] = []

  const insideZone = (x: number, z: number): boolean => {
    for (const zone of zones) if (pointInPolygon(x, z, zone.outline)) return true
    return false
  }

  const addLink = (road: LayoutRoad, slice: number[]): void => {
    if (slice.length < 4) return
    const raw = new Float32Array(slice)
    const { cum, length } = cumulative(raw)
    if (length < minLinkLength) return

    // Reject anything that crosses a barricaded ground. Sampling the vertices
    // plus the midpoints catches a long segment that cuts a corner of the field.
    const count = raw.length / 2
    for (let i = 0; i < count; i++) {
      if (insideZone(raw[i * 2], raw[i * 2 + 1])) return
      if (i < count - 1) {
        const mx = (raw[i * 2] + raw[(i + 1) * 2]) / 2
        const mz = (raw[i * 2 + 1] + raw[(i + 1) * 2 + 1]) / 2
        if (insideZone(mx, mz)) return
      }
    }

    const kind = road.kind as DrivableKind
    const name = road.name ?? ''
    const linkId = links.length

    let zoneDistance = Infinity
    for (const zone of zones) {
      const d = distanceToPolygon(raw[0], raw[1], zone.outline)
      const mid = Math.floor(count / 2)
      const dMid = distanceToPolygon(raw[mid * 2], raw[mid * 2 + 1], zone.outline)
      const dEnd = distanceToPolygon(raw[(count - 1) * 2], raw[(count - 1) * 2 + 1], zone.outline)
      zoneDistance = Math.min(zoneDistance, d, dMid, dEnd)
    }

    links.push({ id: linkId, kind, width: road.width, name, points: raw, cum, length, zoneDistance })

    const startNode = nodeIdFor(raw[0], raw[1])
    const endNode = nodeIdFor(raw[(count - 1) * 2], raw[(count - 1) * 2 + 1])
    // A link whose two ends snap to the same node is a stub; a vehicle entering
    // it can only come straight back out, which looks like a glitch.
    if (startNode === endNode) {
      links.pop()
      return
    }

    const offset = laneOffset * road.width
    const speed = KIND_SPEED[kind]
    const rank = KIND_RANK[kind]

    const forwardPoints = offsetLeft(raw, offset)
    const backwardPoints = offsetLeft(reversePolyline(raw), offset)
    const forwardMetrics = cumulative(forwardPoints)
    const backwardMetrics = cumulative(backwardPoints)

    const forwardId = lanes.length
    const backwardId = forwardId + 1

    const direction = (points: Float32Array, from: number, to: number): [number, number] => {
      const dx = points[to * 2] - points[from * 2]
      const dz = points[to * 2 + 1] - points[from * 2 + 1]
      const len = Math.hypot(dx, dz) || 1
      return [dx / len, dz / len]
    }

    const forwardCount = forwardPoints.length / 2
    const [fsx, fsz] = direction(forwardPoints, 0, 1)
    const [fex, fez] = direction(forwardPoints, forwardCount - 2, forwardCount - 1)
    const backwardCount = backwardPoints.length / 2
    const [bsx, bsz] = direction(backwardPoints, 0, 1)
    const [bex, bez] = direction(backwardPoints, backwardCount - 2, backwardCount - 1)

    lanes.push({
      id: forwardId,
      link: linkId,
      kind,
      width: road.width,
      name,
      from: startNode,
      to: endNode,
      points: forwardPoints,
      cum: forwardMetrics.cum,
      length: forwardMetrics.length,
      speed,
      rank,
      reverse: backwardId,
      startDirX: fsx,
      startDirZ: fsz,
      endDirX: fex,
      endDirZ: fez,
    })
    lanes.push({
      id: backwardId,
      link: linkId,
      kind,
      width: road.width,
      name,
      from: endNode,
      to: startNode,
      points: backwardPoints,
      cum: backwardMetrics.cum,
      length: backwardMetrics.length,
      speed,
      rank,
      reverse: forwardId,
      startDirX: bsx,
      startDirZ: bsz,
      endDirX: bex,
      endDirZ: bez,
    })

    nodes[startNode].out.push(forwardId)
    nodes[startNode].in.push(backwardId)
    nodes[endNode].out.push(backwardId)
    nodes[endNode].in.push(forwardId)
  }

  for (const entry of usable) {
    const count = entry.points.length / 2
    let slice: number[] = []
    for (let i = 0; i < count; i++) {
      const x = entry.points[i * 2]
      const z = entry.points[i * 2 + 1]
      // Skip duplicated consecutive vertices; they break the normal maths.
      if (
        slice.length >= 2 &&
        Math.abs(slice[slice.length - 2] - x) < 1e-4 &&
        Math.abs(slice[slice.length - 1] - z) < 1e-4
      ) {
        continue
      }
      slice.push(x, z)
      const isEnd = i === count - 1
      if (!isEnd && i > 0 && isJunctionKey(nodeKey(x, z))) {
        addLink(entry.road, slice)
        slice = [x, z]
      } else if (isEnd) {
        addLink(entry.road, slice)
      }
    }
  }

  // --- 4. Mark real junctions, so give-way logic can ignore mere kinks. ---
  for (const node of nodes) node.junction = node.out.length > 2

  // --- 5. Spawn weighting: most traffic belongs on the bigger roads. ---
  const spawnLanes: number[] = []
  for (const lane of lanes) {
    if (lane.length < 6) continue
    const weight = KIND_SPAWN_WEIGHT[lane.kind]
    // Weight by length too, or a road chopped into many short links would get
    // far more traffic than a long unbroken one of the same class.
    const slots = Math.max(1, Math.round((weight * lane.length) / 40))
    for (let i = 0; i < slots; i++) spawnLanes.push(lane.id)
  }

  return { nodes, lanes, links, spawnLanes, zones, center, radius }
}

/**
 * The grounds the police fence off and barricade on New Year's night. Outlines
 * come straight from the master layout's landmark polygons.
 */
export function createBarricadedZones(
  landmarks: readonly { key: string; name: string; x: number; z: number; outline?: Polygon }[],
): Zone[] {
  const wanted: Record<string, { pad: number; noParking: number }> = {
    parade_ground: { pad: 2.5, noParking: 70 },
    veli_ground: { pad: 2.5, noParking: 80 },
  }
  const zones: Zone[] = []
  for (const landmark of landmarks) {
    const config = wanted[landmark.key]
    if (!config || !landmark.outline) continue
    zones.push({
      key: landmark.key,
      name: landmark.name,
      x: landmark.x,
      z: landmark.z,
      outline: landmark.outline,
      pad: config.pad,
      noParkingRadius: config.noParking,
    })
  }
  return zones
}
