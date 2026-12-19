/**
 * Typed access to the master survey in `data/marine-drive-layout.json`.
 *
 * The survey is the single source of truth for where Fort Kochi actually is:
 * nothing in here invents geometry, it only reshapes what A1 extracted from
 * OpenStreetMap. Coordinates are metres on a local tangent plane with the
 * Marine Drive Ground centre at the origin, x east and z south (north is -z), which
 * is exactly three.js' ground plane.
 *
 * Source data © OpenStreetMap contributors, ODbL.
 */
import { ShapeUtils, Vector2 } from 'three'
import rawLayout from '../../../data/marine-drive-layout.json'

export type Point = readonly [number, number]
export type Ring = readonly Point[]
/** A point on the ground plane, used for the render centre. */
export type Center = readonly [number, number]

export type RoadKind =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'unclassified'
  | 'residential'
  | 'living_street'
  | 'service'
  | 'pedestrian'
  | 'footway'
  | 'path'
  | 'cycleway'
  | 'steps'

/** How a road should look, which is a coarser question than how OSM tags it. */
export type RoadSurfaceClass = 'tar' | 'paving' | 'dirt'

export type Road = {
  readonly osm: number
  readonly name?: string
  readonly kind: RoadKind
  /** Carriageway width in metres, already resolved by the survey builder. */
  readonly width: number
  readonly surface: string | null
  readonly oneway: boolean
  readonly points: Ring
}

export type Building = {
  readonly osm: number
  readonly name?: string
  readonly kind: string
  /** Storeys, when OSM knows them. Null means "guess from the kind". */
  readonly levels: number | null
  /** Closed footprint ring: the last point repeats the first. */
  readonly points: Ring
}

export type Area = {
  readonly osm: number
  readonly name?: string
  readonly kind: string
  readonly points: Ring
}

export type Way = {
  readonly osm: number
  readonly name?: string
  readonly points: Ring
}

export type Landmark = {
  readonly key: string
  readonly name: string
  /** Landmarks carry a qualified OSM ref ("node/600348749"), not a bare id. */
  readonly osm: string
  readonly x: number
  readonly z: number
  readonly outline?: Ring
}

export type Poi = {
  readonly osm: number
  readonly name: string
  readonly kind: string
  readonly x: number
  readonly z: number
}

type RawLayout = {
  meta: {
    name: string
    generated: string
    scale: string
    axes: { x: string; y: string; z: string }
    origin: { lat: number; lon: number; of: string }
    source: string
    license: string
  }
  landmarks: Landmark[]
  roads: {
    osm: number
    name?: string
    kind: string
    width: number
    surface?: string | null
    oneway?: boolean
    points: Point[]
  }[]
  buildings: {
    osm: number
    name?: string
    kind: string
    levels?: number | null
    points: Point[]
  }[]
  areas: { osm: number; name?: string; kind: string; points: Point[] }[]
  coastline: { osm: number; points: Point[] }[]
  water: { osm: number; name?: string; points: Point[] }[]
  pois: Poi[]
}

/**
 * One cast, at the one place the raw file enters the program. It goes through
 * `unknown` because the survey's own shape is looser than what the renderer
 * needs — point pairs come back as plain `number[]`, for instance. Everything
 * downstream works against the declared types above.
 */
const survey = rawLayout as unknown as RawLayout

export const SURVEY_META = survey.meta
/** Must be shown somewhere in the UI — the survey is ODbL licensed. */
export const SURVEY_ATTRIBUTION = '© OpenStreetMap contributors'

const ROAD_KINDS = new Set<string>([
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'service',
  'pedestrian',
  'footway',
  'path',
  'cycleway',
  'steps',
])

/** Anything we cannot place is drawn as a lane — better a thin road than none. */
const FALLBACK_ROAD_KIND: RoadKind = 'service'

const WALKWAY_KINDS = new Set<string>([
  'pedestrian',
  'footway',
  'path',
  'cycleway',
  'steps',
])

const PAVED_SURFACES = new Set<string>(['paving_stones', 'sett', 'bricks', 'metal'])
const SOFT_SURFACES = new Set<string>([
  'unpaved',
  'mud',
  'dirt',
  'ground',
  'gravel',
  'sand',
  'earth',
])

let roadsCache: readonly Road[] | null = null
let buildingsCache: readonly Building[] | null = null
let areasCache: readonly Area[] | null = null
let coastlineCache: readonly Way[] | null = null
let waterCache: readonly Way[] | null = null
let landmarkIndex: ReadonlyMap<string, Landmark> | null = null
let landPolygonCache: readonly Point[] | null = null

export function getRoads(): readonly Road[] {
  if (!roadsCache) {
    roadsCache = survey.roads.map((r) => ({
      osm: r.osm,
      name: r.name,
      kind: (ROAD_KINDS.has(r.kind) ? r.kind : FALLBACK_ROAD_KIND) as RoadKind,
      width: r.width,
      surface: r.surface ?? null,
      oneway: r.oneway === true,
      points: r.points,
    }))
  }
  return roadsCache
}

export function getBuildings(): readonly Building[] {
  if (!buildingsCache) {
    buildingsCache = survey.buildings.map((b) => ({
      osm: b.osm,
      name: b.name,
      kind: b.kind,
      levels: typeof b.levels === 'number' && b.levels > 0 ? b.levels : null,
      points: b.points,
    }))
  }
  return buildingsCache
}

export function getAreas(): readonly Area[] {
  if (!areasCache) areasCache = survey.areas
  return areasCache
}

export function getCoastline(): readonly Way[] {
  if (!coastlineCache) coastlineCache = survey.coastline
  return coastlineCache
}

export function getWater(): readonly Way[] {
  if (!waterCache) waterCache = survey.water
  return waterCache
}

export function getPois(): readonly Poi[] {
  return survey.pois
}

export function getLandmarks(): readonly Landmark[] {
  return survey.landmarks
}

export function getLandmark(key: string): Landmark | undefined {
  if (!landmarkIndex) {
    landmarkIndex = new Map(survey.landmarks.map((l) => [l.key, l]))
  }
  return landmarkIndex.get(key)
}

/** How a road's ribbon should be shaded. */
export function roadSurfaceClass(road: Road): RoadSurfaceClass {
  if (road.surface && SOFT_SURFACES.has(road.surface)) return 'dirt'
  if (road.surface && PAVED_SURFACES.has(road.surface)) return 'paving'
  if (WALKWAY_KINDS.has(road.kind)) return 'paving'
  return 'tar'
}

/** Roads wide and important enough to earn a painted centre line. */
export function roadHasCentreLine(road: Road): boolean {
  return road.kind === 'primary' || road.kind === 'secondary' || road.kind === 'tertiary'
}

// ---------------------------------------------------------------------------
// Ring maths
// ---------------------------------------------------------------------------

/** Twice-signed area / 2, positive when the ring runs counter-clockwise in xz. */
export function ringSignedArea(points: Ring): number {
  let sum = 0
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    sum += (points[j][0] + points[i][0]) * (points[j][1] - points[i][1])
  }
  return sum / 2
}

/** Drops the repeated closing vertex OSM rings carry, and any duplicate pairs. */
export function openRing(points: Ring): Point[] {
  const out: Point[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (last && Math.abs(last[0] - p[0]) < 1e-6 && Math.abs(last[1] - p[1]) < 1e-6) continue
    out.push(p)
  }
  const first = out[0]
  const last = out[out.length - 1]
  if (
    out.length > 1 &&
    first &&
    last &&
    Math.abs(first[0] - last[0]) < 1e-6 &&
    Math.abs(first[1] - last[1]) < 1e-6
  ) {
    out.pop()
  }
  return out
}

/** Normalises a ring to counter-clockwise in xz so winding rules stay one rule. */
export function toCcwRing(points: Ring): Point[] {
  const open = openRing(points)
  return ringSignedArea(open) < 0 ? open.slice().reverse() : open
}

export function ringCentroid(points: Ring): Point {
  let x = 0
  let z = 0
  for (const p of points) {
    x += p[0]
    z += p[1]
  }
  return [x / points.length, z / points.length]
}

/** Convex rings can take a cheap centroid-fan roof; concave ones cannot. */
export function isConvexRing(points: Ring): boolean {
  const n = points.length
  if (n < 4) return true
  let sign = 0
  for (let i = 0; i < n; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    const c = points[(i + 2) % n]
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
    if (Math.abs(cross) < 1e-9) continue
    const s = cross > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return true
}

/**
 * Ear-clips a ring into triangle index triples.
 *
 * three's `ShapeUtils.triangulateShape` is the same code `ShapeGeometry` runs,
 * but it calls `.equals()` on its input, so it needs real `Vector2` instances
 * rather than the `Vector2Like` its type claims. Going through it directly
 * avoids allocating a `Shape` + `ShapeGeometry` per footprint, which matters
 * when there are thousands of them.
 */
export function triangulateRing(points: Ring): number[][] {
  if (points.length < 3) return []
  const verts = points.map(([x, z]) => new Vector2(x, z))
  try {
    return ShapeUtils.triangulateShape(verts, [])
  } catch {
    // A self-intersecting footprint is a survey quirk, not a reason to crash.
    return []
  }
}

// ---------------------------------------------------------------------------
// Clipping — the city is 4 km across but only a few hundred metres are ever
// in view, and fog hides the rest. Everything rendered is cut to a radius.
// ---------------------------------------------------------------------------

/** True when any vertex of the ring lies within `radius` (+ slack) of `center`. */
export function ringTouchesRadius(
  points: Ring,
  center: Center,
  radius: number,
  slack = 0,
): boolean {
  const limit = (radius + slack) * (radius + slack)
  for (const p of points) {
    const dx = p[0] - center[0]
    const dz = p[1] - center[1]
    if (dx * dx + dz * dz <= limit) return true
  }
  return false
}

/**
 * Splits a polyline into the runs that stay inside `radius`, keeping one
 * vertex past each end so the road visibly leaves the view rather than
 * stopping short of it.
 */
export function clipPolylineToRadius(
  points: Ring,
  center: Center,
  radius: number,
): Point[][] {
  const limit = radius * radius
  const near = points.map((p) => {
    const dx = p[0] - center[0]
    const dz = p[1] - center[1]
    return dx * dx + dz * dz <= limit
  })

  const runs: Point[][] = []
  let run: Point[] | null = null
  for (let i = 0; i < points.length; i++) {
    if (near[i]) {
      if (!run) {
        run = []
        if (i > 0) run.push(points[i - 1])
      }
      run.push(points[i])
    } else if (run) {
      run.push(points[i])
      if (run.length > 1) runs.push(run)
      run = null
    }
  }
  if (run && run.length > 1) runs.push(run)
  return runs
}

/** Sutherland-Hodgman against an axis-aligned square centred on `center`. */
export function clipPolygonToSquare(points: Ring, center: Center, half: number): Point[] {
  return clipPolygonToBounds(points, {
    minX: center[0] - half,
    maxX: center[0] + half,
    minZ: center[1] - half,
    maxZ: center[1] + half,
  })
}

/**
 * Sutherland-Hodgman against an axis-aligned RECTANGLE.
 *
 * The square version above is this with four numbers derived from a centre and
 * a radius, and was the only version for as long as the world was a square
 * about the rain tree. It is not any more -- see `city/extent.ts` -- and the
 * terrain now has to clip the survey to a rectangle that is not centred on
 * anything in particular, so the general case is the implementation and the
 * square is the caller that still wants a centre and a radius.
 */
export function clipPolygonToBounds(
  points: Ring,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
): Point[] {
  const { minX, maxX, minZ, maxZ } = bounds

  const insideTests: ((p: Point) => boolean)[] = [
    (p) => p[0] >= minX,
    (p) => p[0] <= maxX,
    (p) => p[1] >= minZ,
    (p) => p[1] <= maxZ,
  ]
  const intersections: ((a: Point, b: Point) => Point)[] = [
    (a, b) => [minX, a[1] + ((minX - a[0]) / (b[0] - a[0])) * (b[1] - a[1])],
    (a, b) => [maxX, a[1] + ((maxX - a[0]) / (b[0] - a[0])) * (b[1] - a[1])],
    (a, b) => [a[0] + ((minZ - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), minZ],
    (a, b) => [a[0] + ((maxZ - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), maxZ],
  ]

  let out: Point[] = points.slice()
  for (let edge = 0; edge < 4; edge++) {
    const input = out
    out = []
    for (let i = 0; i < input.length; i++) {
      const current = input[i]
      const previous = input[(i + input.length - 1) % input.length]
      const currentIn = insideTests[edge](current)
      const previousIn = insideTests[edge](previous)
      if (currentIn) {
        if (!previousIn) out.push(intersections[edge](previous, current))
        out.push(current)
      } else if (previousIn) {
        out.push(intersections[edge](previous, current))
      }
    }
    if (out.length === 0) return []
  }
  return out
}

// ---------------------------------------------------------------------------
// Land / sea
// ---------------------------------------------------------------------------

const COAST_TIP_REACH = 4000

/**
 * The dry-land polygon, built by chaining the survey's coastline ways end to
 * end, running both loose tips far out past anything we draw, and closing the
 * ring around the inland side.
 *
 * NOT how the ground is drawn — see `getSeaPolygons`, which subtracts sea from
 * land instead of deriving land from a closed ring. This is kept because a
 * single closed land ring is still the right answer for "is this point ashore"
 * questions near the Parade Ground, but it has a known flaw: the Overpass
 * extract keeps only the coastline nodes inside its bounding box, so one way
 * across the harbour mouth survives as a 400 m straight shortcut, stitching
 * Vypin's shore to Fort Kochi's. Inside/outside is exact to ~600 m from the
 * Parade Ground and should not be trusted past ~800 m.
 */
export function getLandPolygon(): readonly Point[] {
  if (landPolygonCache) return landPolygonCache

  const chain = chainLongestCoastline()
  if (chain.length < 2) {
    landPolygonCache = []
    return landPolygonCache
  }

  const startTip = extendBeyond(chain[0], chain[1], COAST_TIP_REACH)
  const endTip = extendBeyond(
    chain[chain.length - 1],
    chain[chain.length - 2],
    COAST_TIP_REACH,
  )

  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of [...chain, startTip, endTip]) {
    if (p[0] > maxX) maxX = p[0]
    if (p[1] < minZ) minZ = p[1]
    if (p[1] > maxZ) maxZ = p[1]
  }

  const far = COAST_TIP_REACH
  landPolygonCache = [
    startTip,
    ...chain,
    endTip,
    [maxX + far, maxZ + far],
    [maxX + far, minZ - far],
  ]
  return landPolygonCache
}

function extendBeyond(from: Point, towards: Point, distance: number): Point {
  const dx = from[0] - towards[0]
  const dz = from[1] - towards[1]
  const length = Math.hypot(dx, dz) || 1
  return [from[0] + (dx / length) * distance, from[1] + (dz / length) * distance]
}

/** Joins coastline ways on shared endpoints and returns the longest result. */
function chainLongestCoastline(): Point[] {
  const key = (p: Point) => `${p[0]},${p[1]}`
  const open = getCoastline().map((w) => w.points.slice())
  const chains: Point[][] = []

  for (;;) {
    let chain = open.shift()
    if (!chain) break
    let merged = true
    while (merged) {
      merged = false
      for (let i = 0; i < open.length; i++) {
        const way = open[i]
        const head = chain[0]
        const tail = chain[chain.length - 1]
        if (key(way[0]) === key(tail)) chain = chain.concat(way.slice(1))
        else if (key(way[way.length - 1]) === key(head)) chain = way.slice(0, -1).concat(chain)
        else if (key(way[way.length - 1]) === key(tail))
          chain = chain.concat(way.slice(0, -1).reverse())
        else if (key(way[0]) === key(head)) chain = way.slice(1).reverse().concat(chain)
        else continue
        open.splice(i, 1)
        merged = true
        break
      }
    }
    chains.push(chain)
  }

  return chains.reduce<Point[]>((best, c) => (c.length > best.length ? c : best), [])
}

// ---------------------------------------------------------------------------
// Sea, subtracted from land
// ---------------------------------------------------------------------------

/**
 * A coastline way the extract truncated to a near-straight shortcut. Genuine
 * shore is surveyed at a 8-80 m node spacing; way 613000915 survives as three
 * nodes spanning 408 m because the rest of its nodes fell outside the Overpass
 * bounding box, and drawing sea along it would flood a real landmass.
 */
const TRUNCATED_WAY_MEDIAN_SEGMENT = 150

/** Boundary tests in metres — the survey rounds coordinates to 0.1 m. */
const EDGE_EPSILON = 0.05

let waterSideCache: number | null = null

/**
 * Which side of a coastline way the water lies on, +1 for the right of its
 * travel direction and -1 for the left.
 *
 * OSM draws coastline with the land on the left, but this projection negates
 * latitude into z, which flips handedness, so the rule inverts. Rather than
 * reason it out and hope, this counts surveyed buildings on each side of every
 * coastline segment and believes whichever side the houses are on. On this
 * extract the vote is 162 to 3.
 */
export function getWaterSideSign(): number {
  if (waterSideCache !== null) return waterSideCache

  const probe = 35
  // Subsampled 3x on both axes: the vote comes out around 160 to 3, so a
  // ninth of the work is still decisive, and this runs on first paint.
  const stride = 3
  const footprints: Point[] = []
  const all = getBuildings()
  for (let i = 0; i < all.length; i += stride) footprints.push(all[i].points[0])
  let right = 0
  let left = 0

  for (const way of getCoastline()) {
    const pts = way.points
    for (let i = 0; i < pts.length - 1; i += stride) {
      const dx = pts[i + 1][0] - pts[i][0]
      const dz = pts[i + 1][1] - pts[i][1]
      const length = Math.hypot(dx, dz)
      if (length < 1) continue
      const mx = (pts[i][0] + pts[i + 1][0]) / 2
      const mz = (pts[i][1] + pts[i + 1][1]) / 2
      const rx = mx + (dz / length) * probe
      const rz = mz - (dx / length) * probe
      const lx = mx - (dz / length) * probe
      const lz = mz + (dx / length) * probe
      for (const p of footprints) {
        if (Math.hypot(p[0] - rx, p[1] - rz) < probe) right++
        if (Math.hypot(p[0] - lx, p[1] - lz) < probe) left++
      }
    }
  }

  // Land on the right means water on the left, hence the inversion.
  waterSideCache = right >= left ? -1 : 1
  return waterSideCache
}

function medianSegmentLength(points: Ring): number {
  const lengths: number[] = []
  for (let i = 0; i < points.length - 1; i++) {
    lengths.push(Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]))
  }
  if (lengths.length === 0) return Infinity
  lengths.sort((a, b) => a - b)
  return lengths[Math.floor(lengths.length / 2)]
}

/**
 * Splits a polyline into the runs inside an axis-aligned square, cutting
 * exactly on the boundary so each run starts and ends on an edge.
 */
export function clipPolylineToSquare(
  points: Ring,
  center: Center,
  half: number,
): Point[][] {
  const minX = center[0] - half
  const maxX = center[0] + half
  const minZ = center[1] - half
  const maxZ = center[1] + half
  const within = (p: Point) =>
    p[0] >= minX && p[0] <= maxX && p[1] >= minZ && p[1] <= maxZ

  // Liang-Barsky, per segment, so a segment that merely crosses a corner of
  // the square still contributes the piece that is inside it.
  const clipSegment = (a: Point, b: Point): [Point, Point] | null => {
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    let t0 = 0
    let t1 = 1
    const limits: [number, number][] = [
      [-dx, a[0] - minX],
      [dx, maxX - a[0]],
      [-dz, a[1] - minZ],
      [dz, maxZ - a[1]],
    ]
    for (const [p, q] of limits) {
      if (p === 0) {
        if (q < 0) return null
        continue
      }
      const r = q / p
      if (p < 0) {
        if (r > t1) return null
        if (r > t0) t0 = r
      } else {
        if (r < t0) return null
        if (r < t1) t1 = r
      }
    }
    return [
      [a[0] + t0 * dx, a[1] + t0 * dz],
      [a[0] + t1 * dx, a[1] + t1 * dz],
    ]
  }

  const runs: Point[][] = []
  let run: Point[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const piece = clipSegment(points[i], points[i + 1])
    if (!piece) {
      if (run.length > 1) runs.push(run)
      run = []
      continue
    }
    const [from, to] = piece
    if (run.length === 0) run.push(from)
    run.push(to)
    // Leaving the square ends the run on its boundary.
    if (!within(points[i + 1])) {
      if (run.length > 1) runs.push(run)
      run = []
    }
  }
  if (run.length > 1) runs.push(run)
  return runs
}

/** Position around the square's perimeter, 0 at its min corner, 4 back again. */
function perimeterParam(p: Point, center: Center, half: number): number | null {
  const minX = center[0] - half
  const maxX = center[0] + half
  const minZ = center[1] - half
  const maxZ = center[1] + half
  const span = half * 2
  if (Math.abs(p[1] - minZ) < EDGE_EPSILON) return (p[0] - minX) / span
  if (Math.abs(p[0] - maxX) < EDGE_EPSILON) return 1 + (p[1] - minZ) / span
  if (Math.abs(p[1] - maxZ) < EDGE_EPSILON) return 2 + (maxX - p[0]) / span
  if (Math.abs(p[0] - minX) < EDGE_EPSILON) return 3 + (maxZ - p[1]) / span
  return null
}

function perimeterPoint(t: number, center: Center, half: number): Point {
  const minX = center[0] - half
  const maxX = center[0] + half
  const minZ = center[1] - half
  const maxZ = center[1] + half
  const span = half * 2
  const u = ((t % 4) + 4) % 4
  if (u < 1) return [minX + u * span, minZ]
  if (u < 2) return [maxX, minZ + (u - 1) * span]
  if (u < 3) return [maxX - (u - 2) * span, maxZ]
  return [minX, maxZ - (u - 3) * span]
}

/** The corners met walking the perimeter from `from` to `to`, in that order. */
function perimeterCorners(from: number, to: number, forward: boolean): number[] {
  const epsilon = 1e-9
  // Arc length of the walk, in corner units, which is also how far to look.
  const distance = forward
    ? (((to - from) % 4) + 4) % 4
    : (((from - to) % 4) + 4) % 4

  const corners: number[] = []
  if (forward) {
    for (let t = Math.ceil(from + epsilon); t - from < distance - epsilon; t++) {
      corners.push(((t % 4) + 4) % 4)
    }
  } else {
    for (let t = Math.floor(from - epsilon); from - t < distance - epsilon; t--) {
      corners.push(((t % 4) + 4) % 4)
    }
  }
  return corners
}

function pointInPolygon(poly: Ring, x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0]
    const zi = poly[i][1]
    const xj = poly[j][0]
    const zj = poly[j][1]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

let coastChainsCache: readonly Point[][] | null = null

/**
 * The surveyed shore as directed chains, ready to have sea hung off one side.
 *
 * Ways are joined end-to-start only, never reversed: an OSM coastline way's
 * direction is what says which side the water is on, so flipping one to make
 * it fit would invert the sea along it. On this extract every way already
 * chains head-to-tail, so nothing has to be flipped.
 *
 * Both loose tips are then run 4 km out along their own heading. The extract
 * cuts ways at its bounding box, which leaves shore ending in mid-view; a
 * straight continuation is the only one the data supports, and without it the
 * run cannot be closed against the edge of the view and the sea along it would
 * be dropped altogether.
 */
export function getCoastlineChains(): readonly Point[][] {
  if (coastChainsCache) return coastChainsCache

  const usable = getCoastline().filter(
    (w) =>
      w.points.length >= 3 &&
      medianSegmentLength(w.points) <= TRUNCATED_WAY_MEDIAN_SEGMENT,
  )

  const key = (p: Point) => `${p[0]},${p[1]}`
  const remaining = usable.map((w) => w.points.slice())
  const chains: Point[][] = []

  for (;;) {
    let chain = remaining.shift()
    if (!chain) break
    let merged = true
    while (merged) {
      merged = false
      for (let i = 0; i < remaining.length; i++) {
        const way = remaining[i]
        if (key(way[0]) === key(chain[chain.length - 1])) chain = chain.concat(way.slice(1))
        else if (key(way[way.length - 1]) === key(chain[0]))
          chain = way.slice(0, -1).concat(chain)
        else continue
        remaining.splice(i, 1)
        merged = true
        break
      }
    }
    chains.push([
      extendBeyond(chain[0], chain[1], COAST_TIP_REACH),
      ...chain,
      extendBeyond(chain[chain.length - 1], chain[chain.length - 2], COAST_TIP_REACH),
    ])
  }

  coastChainsCache = chains
  return coastChainsCache
}

/** Squared distance from a point to a segment, for nearest-shore picking. */
function distanceToSegment(px: number, pz: number, a: Point, b: Point): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const lengthSq = dx * dx + dz * dz
  const t =
    lengthSq > 0
      ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / lengthSq))
      : 0
  return Math.hypot(px - (a[0] + t * dx), pz - (a[1] + t * dz))
}

/**
 * The one shore the view is actually on.
 *
 * Only one chain is ever used, and this is why. Each chain yields the water on
 * its own side, so two chains facing each other across a channel each claim the
 * other's land as sea: unioning them floods everything between. Intersecting
 * land half-planes instead would be the general answer, but a view never spans
 * more than one shoreline in practice — Vypin's coast is 400 m of water away
 * from Fort Kochi's and well past the fog — so the nearest chain is both the
 * cheap answer and the right one. The cost is bounded and one-directional: a
 * further shore contributes no sea, so water can go missing, but land never
 * does.
 */
function nearestCoastlineChain(center: Center): readonly Point[] | null {
  let best: readonly Point[] | null = null
  let bestDistance = Infinity
  for (const chain of getCoastlineChains()) {
    for (let i = 0; i < chain.length - 1; i++) {
      const d = distanceToSegment(center[0], center[1], chain[i], chain[i + 1])
      if (d < bestDistance) {
        bestDistance = d
        best = chain
      }
    }
  }
  return best
}

/**
 * The sea, as polygons inside the view square.
 *
 * This is the inverse of `getLandPolygon` and the reason the ground can no
 * longer vanish: the renderer fills the whole square with land and paints
 * these on top, so a coastline the extract got wrong can only ever cost a
 * patch of sea, never the entire world. Each shore run is closed along the
 * square's own boundary, walking whichever way around puts the water side of
 * the shore inside the result, so no guess about ring winding is involved and
 * nothing depends on where the view centre happens to be.
 *
 * A run that still begins or ends inside the square cannot be closed this way
 * and is dropped, which leaves dry land — the safe failure.
 */
function closeRunsAgainstSquare(
  chain: Ring,
  center: Center,
  half: number,
  side: number,
): Point[][] {
  const polygons: Point[][] = []

  for (const run of clipPolylineToSquare(chain, center, half)) {
    const entry = perimeterParam(run[0], center, half)
    const exit = perimeterParam(run[run.length - 1], center, half)
    if (entry === null || exit === null) continue

    // Probes a metre to one side of the shore, sampled from several segments
    // spread along the run. One probe is not enough: a run starts and ends on
    // the square's boundary, so a probe taken near either end can land just
    // outside the square and then sits in neither candidate closure.
    const probes: Point[] = []
    const samples = Math.min(5, run.length - 1)
    for (let k = 0; k < samples; k++) {
      const i = Math.floor(((k + 0.5) / samples) * (run.length - 1))
      const dx = run[i + 1][0] - run[i][0]
      const dz = run[i + 1][1] - run[i][1]
      const length = Math.hypot(dx, dz)
      if (length < 1e-6) continue
      probes.push([
        (run[i][0] + run[i + 1][0]) / 2 + side * (dz / length),
        (run[i][1] + run[i + 1][1]) / 2 - side * (dx / length),
      ])
    }
    if (probes.length === 0) continue

    let best: Point[] | null = null
    let bestVotes = 0
    for (const forward of [true, false]) {
      const candidate = run.concat(
        perimeterCorners(exit, entry, forward).map((t) => perimeterPoint(t, center, half)),
      )
      if (candidate.length < 3) continue
      const votes = probes.filter((p) => pointInPolygon(candidate, p[0], p[1])).length
      if (votes > bestVotes) {
        bestVotes = votes
        best = candidate
      }
    }
    if (best) polygons.push(best)
  }

  return polygons
}

export function getSeaPolygons(center: Center, half: number): Point[][] {
  const chain = nearestCoastlineChain(center)
  if (!chain) return []
  return closeRunsAgainstSquare(chain, center, half, getWaterSideSign())
}

/**
 * Land belonging to the shores the sea was NOT taken from.
 *
 * `getSeaPolygons` hangs water off the one nearest shore, which floods anything
 * across a channel from it — at a 900 m radius from the Parade Ground that put
 * 63 of Vypin's surveyed buildings underwater. Painting these patches back over
 * the sea restores them: each is the land side of another chain, closed against
 * the same square. Drawn after the water, this takes the count to zero and is
 * what lets the render radius grow past the width of the harbour.
 */
export function getLandPatches(center: Center, half: number): Point[][] {
  const nearest = nearestCoastlineChain(center)
  const landSide = -getWaterSideSign()
  const patches: Point[][] = []
  for (const chain of getCoastlineChains()) {
    if (chain === nearest) continue
    patches.push(...closeRunsAgainstSquare(chain, center, half, landSide))
  }
  return patches
}
