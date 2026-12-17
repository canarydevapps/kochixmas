/**
 * Typed access to `data/fort-kochi-layout.json` — the real Fort Kochi street
 * network surveyed from OpenStreetMap (© OpenStreetMap contributors, ODbL).
 *
 * WHY a runtime fetch instead of `import layout from '...json'`:
 * `tsconfig.app.json` does not enable `resolveJsonModule`, and the file lives
 * outside `include: ["src"]`. Importing it with Vite's `?url` suffix is typed by
 * `vite/client` (`declare module '*?url'`), keeps the 1 MB of geometry out of
 * the JS bundle, and lets the browser cache it separately from the app code.
 *
 * Nothing here holds three.js state, so it can also be driven from a worker or
 * a test harness via `setLayout()`.
 */

import layoutUrl from '../../../data/marine-drive-layout.json?url'

/** `[x, z]` in metres. x = east, z = south (north is -z). Origin = Parade Ground centre. */
export type Vec2 = [number, number]

/** OSM highway classes present in the survey, ordered roughly by how busy they are. */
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

export interface LayoutRoad {
  osm: number
  name?: string
  kind: RoadKind
  /** Carriageway width in metres — already resolved per kind by the survey step. */
  width: number
  surface?: string
  points: Vec2[]
}

export interface LayoutBuilding {
  osm: number
  name?: string
  kind: string
  levels?: number
  points: Vec2[]
}

export interface LayoutArea {
  osm: number
  name?: string
  kind: string
  points: Vec2[]
}

export interface LayoutLandmark {
  key: string
  name: string
  osm?: string
  x: number
  z: number
  outline?: Vec2[]
}

export interface LayoutPoi {
  osm: number
  name: string
  /** `"amenity:restaurant"`, `"shop:clothes"`, `"tourism:hotel"`, … */
  kind: string
  x: number
  z: number
}

export interface LayoutRing {
  osm?: number
  name?: string
  points: Vec2[]
}

export interface FortKochiLayout {
  meta: {
    name?: string
    scale?: string
    axes?: { x: string; y: string; z: string }
    origin?: { lat: number; lon: number; of: string }
  }
  landmarks: LayoutLandmark[]
  roads: LayoutRoad[]
  buildings: LayoutBuilding[]
  areas: LayoutArea[]
  coastline: LayoutRing[]
  water: LayoutRing[]
  pois: LayoutPoi[]
}

let cached: FortKochiLayout | null = null
let pending: Promise<FortKochiLayout> | null = null

/** The layout once it has been fetched, else `null`. Synchronous callers use this. */
export function getLayout(): FortKochiLayout | null {
  return cached
}

/** Inject a layout (tests, a pre-parsed copy from a worker, or a trimmed fixture). */
export function setLayout(layout: FortKochiLayout): void {
  cached = layout
  pending = null
}

/**
 * Fetch and parse the survey once. Concurrent callers share one request, so the
 * crowd, the city mesh and the traffic layer can all await this independently.
 */
export function loadLayout(signal?: AbortSignal): Promise<FortKochiLayout> {
  if (cached) return Promise.resolve(cached)
  if (pending) return pending

  pending = fetch(layoutUrl, { signal })
    .then((response) => {
      if (!response.ok) throw new Error(`layout fetch failed: ${response.status}`)
      return response.json() as Promise<FortKochiLayout>
    })
    .then((layout) => {
      cached = layout
      return layout
    })
    .catch((error: unknown) => {
      pending = null
      throw error
    })

  return pending
}

/** Landmark lookup by `key` (`'parade_ground'`, `'fort_kochi_beach'`, …). */
export function landmark(layout: FortKochiLayout, key: string): LayoutLandmark | undefined {
  return layout.landmarks.find((entry) => entry.key === key)
}
