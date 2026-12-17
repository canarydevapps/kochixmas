import { createOccluderIndex, smoothstep, type OccluderIndex, type Polyline } from './spatial'
import type { SourceId, Surface } from './sources'

/**
 * Where you are, by ear.
 *
 * The brief's test is that a player with their eyes closed should know where
 * they are standing. That needs two things this module provides: zone beds that
 * crossfade over 10–15 m of walking (not at a hard line, and not over 100 m of
 * mush), and emitters placed on the REAL geography — the shoreline here is read
 * from the survey data in `data/fort-kochi-layout.json`, never invented.
 *
 * All coordinates are the surveyed ones: origin is the Parade Ground centre,
 * x = east, z = south, 1 unit = 1 metre.
 */

export type ZoneId = 'veli_ground' | 'parade_ground' | 'beach' | 'streets'

interface ZoneSpot {
  readonly x: number
  readonly z: number
  /** Metres from the centre that still count as fully inside the zone. */
  readonly radius: number
}

export interface ZoneDef {
  readonly id: ZoneId
  readonly label: string
  readonly bed: SourceId
  /** Empty for `streets`, which is defined as "everywhere else". */
  readonly spots: readonly ZoneSpot[]
  /**
   * Width of the crossfade band straddling the zone edge, in metres. 13 m at a
   * walking pace of ~1.4 m/s is about nine seconds of transition: long enough
   * to feel like moving between places, short enough that you can tell you have
   * arrived. The spec asks for 10–15 m; this is the middle of it.
   */
  readonly feather: number
}

const FEATHER = 13

/**
 * Real positions from the survey. Radii are the acoustic extent of the place,
 * not its legal boundary — the Parade Ground "sounds like" the Parade Ground a
 * little way into the streets that feed it.
 */
export const ZONES: readonly ZoneDef[] = [
  {
    id: 'parade_ground',
    label: 'Parade Ground',
    bed: 'bed_parade',
    // The origin of the whole world, and the midnight focal point.
    spots: [{ x: 0, z: 0, radius: 115 }],
    feather: FEATHER,
  },
  {
    id: 'veli_ground',
    label: 'Veli Ground',
    bed: 'bed_veli',
    spots: [
      { x: 294.9, z: 1576.8, radius: 130 }, // veli_ground — the rain tree
      { x: 180.7, z: 1402.1, radius: 110 }, // veli_park, which it runs into
    ],
    feather: FEATHER,
  },
  {
    id: 'beach',
    label: 'Beach',
    bed: 'bed_beach',
    spots: [
      { x: -54.5, z: -244.2, radius: 120 }, // fort_kochi_beach
      { x: -276.9, z: 19.3, radius: 90 }, // beach_breakwater
    ],
    feather: FEATHER,
  },
  {
    id: 'streets',
    label: 'Streets',
    bed: 'bed_streets',
    spots: [], // the connective tissue: whatever is left over
    feather: FEATHER,
  },
]

export type ZoneWeights = Record<ZoneId, number>

/**
 * How much of each zone bed should be playing at (x, z). Always sums to 1, so
 * the overall ambience level never dips in a doorway or doubles on an overlap —
 * the classic crossfade bug where walking between two zones gets quiet.
 */
export function zoneWeights(x: number, z: number): ZoneWeights {
  const weights: ZoneWeights = { veli_ground: 0, parade_ground: 0, beach: 0, streets: 0 }
  let placed = 0
  for (const zone of ZONES) {
    if (zone.spots.length === 0) continue
    let best = 0
    for (const spot of zone.spots) {
      const d = Math.hypot(x - spot.x, z - spot.z)
      const half = zone.feather / 2
      // 1 inside (radius - half), 0 outside (radius + half), smooth across.
      best = Math.max(best, smoothstep(spot.radius + half, spot.radius - half, d))
    }
    weights[zone.id] = best
    placed += best
  }
  if (placed > 1) {
    // Overlapping grounds (Veli Ground into Veli Park): share, don't stack.
    for (const zone of ZONES) weights[zone.id] /= placed
    placed = 1
  }
  weights.streets = 1 - placed
  return weights
}

/** The zone whose bed is loudest here — for debug overlays and UI labels. */
export function dominantZone(x: number, z: number): ZoneId {
  const w = zoneWeights(x, z)
  let bestId: ZoneId = 'streets'
  let best = -1
  for (const zone of ZONES) {
    const v = w[zone.id]
    if (v > best) {
      best = v
      bestId = zone.id
    }
  }
  return bestId
}

// ---------------------------------------------------------------------------
// Real geography, loaded from the survey data
// ---------------------------------------------------------------------------

interface RawPoly {
  readonly points: readonly (readonly [number, number])[]
  readonly kind?: string
  readonly name?: string
  readonly width?: number
  readonly surface?: string
}

export interface WorldGeometry {
  /** Wave emitter positions, every ~20 m along the real shore. */
  readonly shoreline: readonly { x: number; z: number }[]
  /** Building footprints, indexed for line-of-sight queries. */
  readonly occluders: OccluderIndex
  /** Ground cover lookup for footsteps. */
  readonly surfaceAt: (x: number, z: number) => Surface
}

/**
 * Vite rewrites this call at build time; the big survey JSON becomes its own
 * lazily fetched chunk, shared with whoever else imports it. An empty record
 * (the file is gone) is a normal outcome: the audio engine then runs with no
 * waves and no occlusion rather than failing.
 *
 * Wrapped and called lazily rather than evaluated at module scope so that this
 * module also loads in a plain Node/test context, where `import.meta.glob` does
 * not exist and would otherwise throw before anything could catch it.
 */
function layoutModules(): Record<string, () => Promise<unknown>> {
  try {
    return import.meta.glob('/data/marine-drive-layout.json')
  } catch {
    return {}
  }
}

function isPointPair(v: unknown): v is readonly [number, number] {
  return Array.isArray(v) && v.length >= 2 && typeof v[0] === 'number' && typeof v[1] === 'number'
}

function toPolys(v: unknown): RawPoly[] {
  if (!Array.isArray(v)) return []
  const out: RawPoly[] = []
  for (const entry of v) {
    if (typeof entry !== 'object' || entry === null) continue
    const rec = entry as Record<string, unknown>
    const pts = rec['points']
    if (!Array.isArray(pts)) continue
    const points: (readonly [number, number])[] = []
    for (const p of pts) if (isPointPair(p)) points.push([p[0], p[1]])
    if (points.length < 2) continue
    out.push({
      points,
      kind: typeof rec['kind'] === 'string' ? rec['kind'] : undefined,
      name: typeof rec['name'] === 'string' ? rec['name'] : undefined,
      width: typeof rec['width'] === 'number' ? rec['width'] : undefined,
      surface: typeof rec['surface'] === 'string' ? rec['surface'] : undefined,
    })
  }
  return out
}

/** Walk a polyline dropping an emitter every `spacing` metres. */
function samplePolyline(points: readonly (readonly [number, number])[], spacing: number, into: { x: number; z: number }[]): void {
  let carry = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (!a || !b) continue
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) continue
    let t = carry
    while (t < len) {
      into.push({ x: a[0] + (dx * t) / len, z: a[1] + (dz * t) / len })
      t += spacing
    }
    carry = t - len
  }
}

/** Spacing of the surf emitters along the shore, in metres (spec: every 20 m). */
export const SHORELINE_SPACING = 20

/**
 * Sea emitters from the real coastline.
 *
 * The surf is a line, not a point: one emitter at "the beach" would pan wrongly
 * the moment you walked along the shore, and would get quieter as you walked
 * parallel to the water, which is exactly wrong. So we sample the surveyed
 * coastline ways every 20 m and let the engine's nearest-and-loudest culling
 * pick the handful either side of the avatar.
 *
 * Beach polygons are sampled too, because the OSM coastline way stops short of
 * some of Fort Kochi's sand. Their landward edges get sampled as well, which we
 * accept: these beaches are under 40 m deep, so a redundant emitter is at worst
 * a few metres from a legitimate one — and samples that land on top of a
 * coastline sample are dropped by the grid below.
 */
function buildShoreline(coastline: readonly RawPoly[], beaches: readonly RawPoly[]): { x: number; z: number }[] {
  const shore: { x: number; z: number }[] = []
  for (const way of coastline) samplePolyline(way.points, SHORELINE_SPACING, shore)

  // Occupancy grid at the sample spacing: anything the coastline already covers
  // does not need a second emitter from the beach polygons.
  const taken = new Set<number>()
  const cellKey = (p: { x: number; z: number }) =>
    Math.floor(p.x / SHORELINE_SPACING) * 100003 + Math.floor(p.z / SHORELINE_SPACING)
  for (const p of shore) taken.add(cellKey(p))

  const beachPoints: { x: number; z: number }[] = []
  for (const area of beaches) samplePolyline(area.points, SHORELINE_SPACING, beachPoints)
  for (const p of beachPoints) {
    const k = cellKey(p)
    if (taken.has(k)) continue
    taken.add(k)
    shore.push(p)
  }
  return shore
}

/** Ray-casting point-in-polygon. */
function pointInPolygon(x: number, z: number, points: readonly (readonly [number, number])[]): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]
    const b = points[j]
    if (!a || !b) continue
    const intersects = a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1] || 1e-9) + a[0]
    if (intersects) inside = !inside
  }
  return inside
}

const GRASSY = new Set(['park', 'pitch', 'grass', 'recreation_ground', 'garden', 'cemetery'])

/**
 * What the ground is made of, so footsteps match it.
 *
 * Roads are indexed as points every 8 m rather than as segments: a footstep
 * fires a couple of times a second at most, and "within half a carriageway of a
 * road centreline sample" is accurate to within a stride. Stone paving is the
 * fallback because that is what Fort Kochi's lanes, squares and the promenade
 * mostly are.
 */
function buildSurfaceLookup(areas: readonly RawPoly[], roads: readonly RawPoly[]): (x: number, z: number) => Surface {
  const sandy = areas.filter((a) => a.kind === 'beach')
  const grassy = areas.filter((a) => a.kind !== undefined && GRASSY.has(a.kind))

  const ROAD_CELL = 30
  const roadCells = new Map<number, { x: number; z: number; r: number; tar: boolean }[]>()
  for (const road of roads) {
    const samples: { x: number; z: number }[] = []
    samplePolyline(road.points, 8, samples)
    const r = (road.width ?? 6) / 2 + 1.5
    // Unpaved lanes exist in the survey data; those walk like grass, not tar.
    const tar = road.surface === undefined || road.surface === 'asphalt' || road.surface === 'paved' || road.surface === 'concrete'
    for (const s of samples) {
      const k = Math.floor(s.x / ROAD_CELL) * 100003 + Math.floor(s.z / ROAD_CELL)
      const list = roadCells.get(k)
      const item = { x: s.x, z: s.z, r, tar }
      if (list) list.push(item)
      else roadCells.set(k, [item])
    }
  }

  return (x: number, z: number): Surface => {
    for (const a of sandy) if (pointInPolygon(x, z, a.points)) return 'sand'
    const cx = Math.floor(x / ROAD_CELL)
    const cz = Math.floor(z / ROAD_CELL)
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const list = roadCells.get((cx + i) * 100003 + (cz + j))
        if (!list) continue
        for (const s of list) {
          if (Math.hypot(x - s.x, z - s.z) <= s.r) return s.tar ? 'tar' : 'grass'
        }
      }
    }
    for (const a of grassy) if (pointInPolygon(x, z, a.points)) return 'grass'
    return 'stone'
  }
}

let geometryPromise: Promise<WorldGeometry | null> | null = null

/**
 * Load the survey data and derive everything the audio needs from it. Resolves
 * to `null` — never rejects — if the file is missing or malformed, because a
 * missing data file must leave the world quiet, not broken.
 */
export function loadWorldGeometry(): Promise<WorldGeometry | null> {
  if (geometryPromise) return geometryPromise
  geometryPromise = (async () => {
    try {
      const loader = Object.values(layoutModules())[0]
      if (!loader) return null
      const mod = await loader()
      const raw = (mod as { default?: unknown }).default ?? mod
      if (typeof raw !== 'object' || raw === null) return null
      const rec = raw as Record<string, unknown>

      const coastline = toPolys(rec['coastline'])
      const areas = toPolys(rec['areas'])
      const buildings = toPolys(rec['buildings'])
      const roads = toPolys(rec['roads'])
      const beaches = areas.filter((a) => a.kind === 'beach')

      const shoreline = buildShoreline(coastline, beaches)
      const footprints: Polyline[] = buildings.map((b) => b.points)
      return {
        shoreline,
        occluders: createOccluderIndex(footprints),
        surfaceAt: buildSurfaceLookup(areas, roads),
      }
    } catch {
      // Deliberately swallowed: audio is a garnish, never a reason to fail.
      return null
    }
  })()
  return geometryPromise
}
