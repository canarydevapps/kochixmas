import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, Color, DoubleSide } from 'three'
import {
  clipPolylineToRadius,
  getRoads,
  roadHasCentreLine,
  roadSurfaceClass,
} from './layoutData'
import type { Center, Point, RoadSurfaceClass } from './layoutData'

/**
 * Fort Kochi's street grid, drawn as flat ribbons along the surveyed
 * centrelines.
 *
 * Every road of a given surface lands in one BufferGeometry, so the whole
 * street network costs four draw calls instead of 842. Nothing here is a
 * separate mesh, a separate material, or a child of a <group> per road.
 */

/** Ribbon heights, stacked so nothing z-fights with the terrain beneath. */
const TAR_Y = 0.08
const PAVING_Y = 0.1
const DIRT_Y = 0.09
const MARKING_Y = 0.13

const CENTRE_LINE_WIDTH = 0.18

/** Beyond this a miter spike would shoot off into the next street. */
const MAX_MITER = 2.5

type RoadsProps = {
  night: number
  radius: number
  center: Center
}

type Ribbon = {
  points: Point[]
  width: number
}

type MeshData = {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
}

/**
 * Turns polylines into one triangle soup.
 *
 * Each vertex gets a mitered offset from the average of its two adjacent
 * segment directions, which keeps corners closed without the per-joint fan a
 * proper round cap would need.
 */
function buildRibbons(ribbons: Ribbon[], y: number): MeshData | null {
  const positions: number[] = []
  const indices: number[] = []

  for (const ribbon of ribbons) {
    const pts = dedupe(ribbon.points)
    if (pts.length < 2) continue
    const half = ribbon.width / 2

    const dirs: Point[] = []
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0]
      const dz = pts[i + 1][1] - pts[i][1]
      const length = Math.hypot(dx, dz) || 1
      dirs.push([dx / length, dz / length])
    }

    const base = positions.length / 3
    for (let i = 0; i < pts.length; i++) {
      const before = dirs[i - 1]
      const after = dirs[i]
      const segment = after ?? before
      let nx = segment[1]
      let nz = -segment[0]
      let scale = 1

      if (before && after) {
        const tx = before[0] + after[0]
        const tz = before[1] + after[1]
        const length = Math.hypot(tx, tz)
        // A near-180-degree hairpin cancels out; fall back to the plain normal.
        if (length > 1e-4) {
          const mx = tz / length
          const mz = -tx / length
          const cos = mx * before[1] + mz * -before[0]
          if (Math.abs(cos) > 1e-3) {
            nx = mx
            nz = mz
            scale = Math.min(1 / Math.abs(cos), MAX_MITER)
          }
        }
      }

      const ox = nx * half * scale
      const oz = nz * half * scale
      positions.push(pts[i][0] - ox, y, pts[i][1] - oz)
      positions.push(pts[i][0] + ox, y, pts[i][1] + oz)
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const l0 = base + i * 2
      const r0 = l0 + 1
      const l1 = l0 + 2
      const r1 = l0 + 3
      indices.push(l0, r1, r0, l0, l1, r1)
    }
  }

  if (indices.length === 0) return null

  const normals = new Float32Array(positions.length)
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1

  return {
    positions: new Float32Array(positions),
    normals,
    indices: new Uint32Array(indices),
  }
}

/** Repeated nodes give a zero-length segment and therefore a NaN normal. */
function dedupe(points: Point[]): Point[] {
  const out: Point[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (last && Math.abs(last[0] - p[0]) < 1e-4 && Math.abs(last[1] - p[1]) < 1e-4) continue
    out.push(p)
  }
  return out
}

function toGeometry(data: MeshData | null): BufferGeometry | null {
  if (!data) return null
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(data.positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(data.normals, 3))
  geometry.setIndex(new BufferAttribute(data.indices, 1))
  geometry.computeBoundingSphere()
  return geometry
}

const SURFACE_Y: Record<RoadSurfaceClass, number> = {
  tar: TAR_Y,
  paving: PAVING_Y,
  dirt: DIRT_Y,
}

export default function Roads({ night, radius, center }: RoadsProps) {
  // Depend on the coordinates, not the array: a caller writing center={[0, 0]}
  // inline would otherwise rebuild the whole street network every render.
  const [centerX, centerZ] = center

  const geometries = useMemo(() => {
    const origin: Center = [centerX, centerZ]
    const buckets: Record<RoadSurfaceClass, Ribbon[]> = { tar: [], paving: [], dirt: [] }
    const centreLines: Ribbon[] = []

    for (const road of getRoads()) {
      const runs = clipPolylineToRadius(road.points, origin, radius)
      if (runs.length === 0) continue
      const surface = roadSurfaceClass(road)
      for (const run of runs) {
        buckets[surface].push({ points: run, width: road.width })
        if (roadHasCentreLine(road)) {
          centreLines.push({ points: run, width: CENTRE_LINE_WIDTH })
        }
      }
    }

    return {
      tar: toGeometry(buildRibbons(buckets.tar, SURFACE_Y.tar)),
      paving: toGeometry(buildRibbons(buckets.paving, SURFACE_Y.paving)),
      dirt: toGeometry(buildRibbons(buckets.dirt, SURFACE_Y.dirt)),
      markings: toGeometry(buildRibbons(centreLines, MARKING_Y)),
    }
  }, [radius, centerX, centerZ])

  // Changing the radius throws the old buffers away; three will not free the
  // GPU side of them on its own.
  useEffect(
    () => () => {
      for (const geometry of Object.values(geometries)) geometry?.dispose()
    },
    [geometries],
  )

  // Night does not rebuild geometry — it only re-tints the four materials.
  const colors = useMemo(
    () => ({
      // Lamp-lit, not moonlit — see the note on Terrain's palette for how
      // these were measured. Tar is allowed to stay the darkest surface in the
      // frame (18% after lighting) because the markings at 68% and the lamps
      // are what give a road its shape; the footways read at 40%.
      tar: new Color('#44464b').lerp(new Color('#4e5058'), night),
      paving: new Color('#9b9282').lerp(new Color('#8b8373'), night),
      dirt: new Color('#8e7f63').lerp(new Color('#7f7259'), night),
      marking: new Color('#e9e3d0').lerp(new Color('#d6d0bd'), night),
    }),
    [night],
  )

  return (
    <group>
      {geometries.tar && (
        <mesh geometry={geometries.tar} receiveShadow>
          <meshStandardMaterial color={colors.tar} roughness={0.95} side={DoubleSide} />
        </mesh>
      )}
      {geometries.dirt && (
        <mesh geometry={geometries.dirt} receiveShadow>
          <meshStandardMaterial color={colors.dirt} roughness={1} side={DoubleSide} />
        </mesh>
      )}
      {geometries.paving && (
        <mesh geometry={geometries.paving} receiveShadow>
          <meshStandardMaterial color={colors.paving} roughness={0.9} side={DoubleSide} />
        </mesh>
      )}
      {geometries.markings && (
        <mesh geometry={geometries.markings}>
          <meshStandardMaterial color={colors.marking} roughness={0.8} side={DoubleSide} />
        </mesh>
      )}
    </group>
  )
}
