import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, Color } from 'three'
import { createRng } from '../layout'
import {
  getBuildings,
  isConvexRing,
  ringCentroid,
  ringSignedArea,
  ringTouchesRadius,
  toCcwRing,
  triangulateRing,
} from './layoutData'
import type { Building, Center, Point } from './layoutData'

/**
 * Every surveyed footprint in range, extruded into lime-washed walls under
 * terracotta roofs.
 *
 * All 5000-odd buildings share two draw calls: one merged triangle soup for
 * walls and roofs (shaded by a vertex-colour attribute so each house can have
 * its own wash without its own material) and one for lit windows. Instancing
 * is the wrong tool here — no two footprints are the same shape — so this
 * merges into hand-built typed arrays instead.
 */

const METRES_PER_LEVEL = 3.2

/** Storey counts for the 4400 footprints OSM never tagged with a height. */
const ASSUMED_LEVELS: Record<string, number> = {
  shed: 1,
  roof: 1,
  toilets: 1,
  bicycle_parking: 1,
  shelter: 1,
  bunker: 1,
  washing_machine: 1,
  house: 2,
  detached: 2,
  residential: 2,
  hut: 1,
  retail: 2,
  commercial: 3,
  apartments: 3,
  hotel: 3,
  hospital: 3,
  school: 2,
  college: 3,
  dormitory: 3,
  office: 3,
  government: 3,
  townhall: 2,
  church: 3,
  chapel: 2,
  temple: 2,
  mosque: 2,
  place_of_worship: 2,
}

const DEFAULT_LEVELS = 2

/**
 * Lime wash, as Fort Kochi actually paints it: chalk white through to the
 * ochres and faded blues of the Dutch and Portuguese quarter.
 */
const WALL_COLORS = [
  '#f3efe3',
  '#efe7d4',
  '#e9e4d6',
  '#f6f1e0',
  '#e3dcc8',
  '#e9d9b4',
  '#dbe4e0',
  '#eadcc6',
  '#f0e2cd',
]

/** Mangalore pantile, ageing from fresh clay to weathered brown. */
const ROOF_COLORS = ['#a9553c', '#b6603f', '#95472f', '#c06d46', '#8d5138']

/** Footprints under this read as map noise once extruded. */
const MIN_FOOTPRINT_AREA = 6

/** Windows only exist close in — past this they are sub-pixel anyway. */
const WINDOW_RADIUS = 180
const WINDOW_BUDGET = 4000
const WINDOW_WIDTH = 0.9
const WINDOW_HEIGHT = 1.3
const WINDOW_SPACING = 3.4
/** Lifted off the wall so it never z-fights with the render it sits in. */
const WINDOW_OFFSET = 0.07

type BuildingsProps = {
  night: number
  radius: number
  center: Center
}

type SoupData = {
  positions: Float32Array
  normals: Float32Array
  colors: Float32Array
  indices: Uint32Array
}

type WindowData = {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
}

function levelsOf(building: Building): { levels: number; surveyed: boolean } {
  if (building.levels !== null) return { levels: building.levels, surveyed: true }
  return { levels: ASSUMED_LEVELS[building.kind] ?? DEFAULT_LEVELS, surveyed: false }
}

/**
 * Builds the merged walls/roofs soup and the window soup in one pass over the
 * footprints, because both need the same ring normalisation and edge normals.
 */
function buildCity(center: Center, radius: number) {
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  const indices: number[] = []

  const windowPositions: number[] = []
  const windowNormals: number[] = []
  const windowIndices: number[] = []
  let windowCount = 0

  const wall = new Color()
  const roof = new Color()

  for (const building of getBuildings()) {
    // A footprint is at most ~60 m across, so a vertex test is a fine cull.
    if (!ringTouchesRadius(building.points, center, radius, 40)) continue

    // Seeded from the OSM id, so a house keeps its wash and its roof no matter
    // what radius the scene asks for.
    const rng = createRng(building.osm >>> 0)

    const ring = toCcwRing(building.points)
    if (ring.length < 3) continue
    const area = ringSignedArea(ring)
    if (area < MIN_FOOTPRINT_AREA) continue

    const { levels, surveyed } = levelsOf(building)
    // Guessed heights get a nudge so a terrace of houses is not one flat slab.
    const height = surveyed
      ? levels * METRES_PER_LEVEL
      : levels * METRES_PER_LEVEL + (rng() - 0.5) * 1.1

    wall.set(WALL_COLORS[Math.floor(rng() * WALL_COLORS.length)])
    roof.set(ROOF_COLORS[Math.floor(rng() * ROOF_COLORS.length)])

    const lightsUp =
      height >= 5 && ringTouchesRadius(building.points, center, WINDOW_RADIUS)

    // --- walls -------------------------------------------------------------
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const length = Math.hypot(dx, dz)
      if (length < 0.05) continue

      // The ring runs counter-clockwise in xz, which puts the interior to the
      // left of every edge, so (dz, -dx) points out of the building.
      const nx = dz / length
      const nz = -dx / length

      const base = positions.length / 3
      positions.push(a[0], 0, a[1], b[0], 0, b[1], b[0], height, b[1], a[0], height, a[1])
      for (let v = 0; v < 4; v++) {
        normals.push(nx, 0, nz)
        colors.push(wall.r, wall.g, wall.b)
      }
      // Wound so the outward normal is also the front face.
      indices.push(base, base + 2, base + 1, base, base + 3, base + 2)

      if (lightsUp && windowCount < WINDOW_BUDGET) {
        windowCount += addWindows(
          windowPositions,
          windowNormals,
          windowIndices,
          a,
          b,
          length,
          nx,
          nz,
          levels,
          rng,
        )
      }
    }

    // --- roof --------------------------------------------------------------
    if (isConvexRing(ring)) {
      // A centroid fan gives a hipped roof for the price of a flat cap, but it
      // only stays inside the footprint while the footprint is convex.
      const [cx, cz] = ringCentroid(ring)
      const pitch = Math.min(2.6, Math.sqrt(area) / 5)
      // Each slope is its own three vertices: a shared rim would average the
      // normals and the roof would read as a dome instead of a hip.
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]
        const b = ring[(i + 1) % ring.length]
        const base = positions.length / 3
        positions.push(a[0], height, a[1], cx, height + pitch, cz, b[0], height, b[1])
        const ax = cx - a[0]
        const ay = pitch
        const az = cz - a[1]
        const bx = b[0] - a[0]
        const bz = b[1] - a[1]
        // (apex - a) x (b - a), with the zero y of the second edge folded out.
        let nx = ay * bz
        let ny = az * bx - ax * bz
        let nz = -ay * bx
        const length = Math.hypot(nx, ny, nz) || 1
        nx /= length
        ny /= length
        nz /= length
        for (let v = 0; v < 3; v++) {
          normals.push(nx, ny, nz)
          colors.push(roof.r, roof.g, roof.b)
        }
        indices.push(base, base + 1, base + 2)
      }
    } else {
      const faces = triangulateRing(ring)
      if (faces.length > 0) {
        const base = positions.length / 3
        for (const p of ring) {
          positions.push(p[0], height, p[1])
          normals.push(0, 1, 0)
          colors.push(roof.r, roof.g, roof.b)
        }
        // Counter-clockwise in xz faces down once mapped to the xz plane, so
        // the triples are reversed to point the cap at the sky.
        for (const f of faces) indices.push(base + f[0], base + f[2], base + f[1])
      }
    }
  }

  const soup: SoupData | null =
    indices.length > 0
      ? {
          positions: new Float32Array(positions),
          normals: new Float32Array(normals),
          colors: new Float32Array(colors),
          indices: new Uint32Array(indices),
        }
      : null

  const windows: WindowData | null =
    windowIndices.length > 0
      ? {
          positions: new Float32Array(windowPositions),
          normals: new Float32Array(windowNormals),
          indices: new Uint32Array(windowIndices),
        }
      : null

  return { soup, windows }
}

/** Lays a row of windows per storey along one wall. Returns how many it made. */
function addWindows(
  positions: number[],
  normals: number[],
  indices: number[],
  a: Point,
  b: Point,
  length: number,
  nx: number,
  nz: number,
  levels: number,
  rng: () => number,
): number {
  const perRow = Math.floor((length - 1) / WINDOW_SPACING)
  if (perRow < 1) return 0

  const ux = (b[0] - a[0]) / length
  const uz = (b[1] - a[1]) / length
  const margin = (length - (perRow - 1) * WINDOW_SPACING) / 2
  let made = 0

  for (let level = 1; level <= levels; level++) {
    const centreY = (level - 1) * METRES_PER_LEVEL + METRES_PER_LEVEL * 0.55
    for (let i = 0; i < perRow; i++) {
      // Not every room is awake at midnight.
      if (rng() > 0.62) continue
      const along = margin + i * WINDOW_SPACING
      const px = a[0] + ux * along + nx * WINDOW_OFFSET
      const pz = a[1] + uz * along + nz * WINDOW_OFFSET
      const hx = (ux * WINDOW_WIDTH) / 2
      const hz = (uz * WINDOW_WIDTH) / 2
      const top = centreY + WINDOW_HEIGHT / 2
      const bottom = centreY - WINDOW_HEIGHT / 2

      const base = positions.length / 3
      positions.push(
        px - hx, bottom, pz - hz,
        px + hx, bottom, pz + hz,
        px + hx, top, pz + hz,
        px - hx, top, pz - hz,
      )
      for (let v = 0; v < 4; v++) normals.push(nx, 0, nz)
      indices.push(base, base + 2, base + 1, base, base + 3, base + 2)
      made++
    }
  }
  return made
}

export default function Buildings({ night, radius, center }: BuildingsProps) {
  const [centerX, centerZ] = center

  const geometries = useMemo(() => {
    const { soup, windows } = buildCity([centerX, centerZ], radius)

    let shell: BufferGeometry | null = null
    if (soup) {
      shell = new BufferGeometry()
      shell.setAttribute('position', new BufferAttribute(soup.positions, 3))
      shell.setAttribute('normal', new BufferAttribute(soup.normals, 3))
      shell.setAttribute('color', new BufferAttribute(soup.colors, 3))
      shell.setIndex(new BufferAttribute(soup.indices, 1))
      shell.computeBoundingSphere()
    }

    let glass: BufferGeometry | null = null
    if (windows) {
      glass = new BufferGeometry()
      glass.setAttribute('position', new BufferAttribute(windows.positions, 3))
      glass.setAttribute('normal', new BufferAttribute(windows.normals, 3))
      glass.setIndex(new BufferAttribute(windows.indices, 1))
      glass.computeBoundingSphere()
    }

    return { shell, glass }
  }, [radius, centerX, centerZ])

  // Changing the radius throws the old buffers away; three will not free the
  // GPU side of them on its own.
  useEffect(
    () => () => {
      for (const geometry of Object.values(geometries)) geometry?.dispose()
    },
    [geometries],
  )

  // Dark glass by day, warm rooms by night — the same trick the promenade
  // lamps use, so the whole world comes on together.
  const windowColor = useMemo(
    () => new Color('#2c2e34').lerp(new Color('#ffcf8a'), night),
    [night],
  )

  return (
    <group>
      {geometries.shell && (
        <mesh geometry={geometries.shell} castShadow receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.82} metalness={0} />
        </mesh>
      )}
      {geometries.glass && (
        <mesh geometry={geometries.glass}>
          <meshBasicMaterial color={windowColor} toneMapped={false} />
        </mesh>
      )}
    </group>
  )
}
