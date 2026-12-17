/**
 * Typed access to the master survey in `data/fort-kochi-layout.json`.
 *
 * The survey is the single source of truth for where Fort Kochi actually is:
 * nothing in here invents geometry, it only reshapes what A1 extracted from
 * OpenStreetMap. Coordinates are metres on a local tangent plane with the
 * Parade Ground centre at the origin, x east and z south (north is -z), which
 * is exactly three.js' ground plane.
 *
 * Source data © OpenStreetMap contributors, ODbL.
 */
import { ShapeUtils, Vector2 } from 'three'
import rawLayout from '../../../data/fort-kochi-layout.json'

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
  const minX = center[0] - half
  const maxX = center[0] + half
  const minZ = center[1] - half
  const maxZ = center[1] + half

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
 * Caveat worth knowing before raising the render radius: the Overpass extract
 * keeps only the coastline nodes inside its bounding box, so one way across the
 * harbour mouth survives as a 400 m straight shortcut. That stitches Vypin's
 * shore to Fort Kochi's and makes the shipping channel read as land. Measured
 * against a 10 m grid, the boundary is exact out to ~600 m from the Parade
 * Ground, leaks a 120 m wedge at 700 m, and should not be trusted past ~800 m.
 * The scene's fog closes at 520 m, which is why that is the default radius.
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
