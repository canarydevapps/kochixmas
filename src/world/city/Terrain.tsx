import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, Color, DoubleSide } from 'three'
import {
  clipPolygonToSquare,
  getAreas,
  getLandPatches,
  getSeaPolygons,
  getWater,
  openRing,
  ringSignedArea,
  triangulateRing,
} from './layoutData'
import type { Center, Ring } from './layoutData'

/**
 * The ground Fort Kochi sits on.
 *
 * Land is the default: the whole view square is filled, and the sea is painted
 * over it from the surveyed coastline. That direction matters. Deriving land
 * from a closed coastline ring meant that wherever the Overpass extract had
 * stitched the shore wrongly the ground could vanish entirely and the world
 * would render as open water; subtracting sea from land means the worst a bad
 * coastline can cost is a patch of missing sea. It also removes every
 * assumption about where the view centre is — the Parade Ground and Veli
 * Ground, 1.6 km apart, now behave the same way.
 *
 * Six draw calls for the whole surface — one per material — because every
 * polygon of a kind is baked into a single merged geometry.
 */

/**
 * Stacked heights. The gaps are small enough to be invisible and large enough
 * that a 24-bit depth buffer never has to choose.
 */
const SEA_Y = -0.3
const GROUND_Y = 0
const AREA_Y = 0.02
/** Above the land uses: where a beach and the sea overlap, the sea wins. */
const WATER_Y = 0.045
/** Above the water: a shore across the channel is land, whatever the sea says. */
const RECLAIMED_Y = 0.055

/** Sea reaches well past the fog so there is always a horizon. */
const SEA_SPAN = 8

type Surface = 'sand' | 'grass' | 'pitch' | 'water' | 'skip'

/**
 * Which surveyed land uses are worth painting. The built-up kinds are left
 * alone: roads and buildings already cover them, and a flat colour under a
 * dense street grid only ever shows through as a mistake.
 */
const AREA_SURFACE: Record<string, Surface> = {
  beach: 'sand',
  park: 'grass',
  grass: 'grass',
  garden: 'grass',
  cemetery: 'grass',
  recreation_ground: 'grass',
  pitch: 'pitch',
  swimming_pool: 'water',
  industrial: 'skip',
  commercial: 'skip',
  residential: 'skip',
  military: 'skip',
  education: 'skip',
  religious: 'skip',
}

type TerrainProps = {
  night: number
  radius: number
  center: Center
}

type Fill = {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
}

/** Merges a list of rings into one upward-facing triangle soup at height `y`. */
function buildFill(rings: Ring[], y: number): Fill | null {
  const positions: number[] = []
  const indices: number[] = []

  for (const raw of rings) {
    const ring = openRing(raw)
    if (ring.length < 3) continue
    // One winding for every ring, so one reversal rule covers them all.
    const ccw = ringSignedArea(ring) < 0 ? ring.slice().reverse() : ring
    const faces = triangulateRing(ccw)
    if (faces.length === 0) continue

    const base = positions.length / 3
    for (const p of ccw) positions.push(p[0], y, p[1])
    // Counter-clockwise in xz points down once it becomes the xz plane.
    for (const f of faces) indices.push(base + f[0], base + f[2], base + f[1])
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

function toGeometry(fill: Fill | null): BufferGeometry | null {
  if (!fill) return null
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(fill.positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(fill.normals, 3))
  geometry.setIndex(new BufferAttribute(fill.indices, 1))
  geometry.computeBoundingSphere()
  return geometry
}

export default function Terrain({ night, radius, center }: TerrainProps) {
  const [centerX, centerZ] = center

  const geometries = useMemo(() => {
    const origin: Center = [centerX, centerZ]
    // Dry land everywhere, unconditionally. Four points, two triangles, and
    // the one thing in the scene that cannot fail.
    const land: Ring = [
      [centerX - radius, centerZ - radius],
      [centerX + radius, centerZ - radius],
      [centerX + radius, centerZ + radius],
      [centerX - radius, centerZ + radius],
    ]

    const sand: Ring[] = []
    const grass: Ring[] = []
    const pitch: Ring[] = []
    const water: Ring[] = []

    for (const area of getAreas()) {
      const surface = AREA_SURFACE[area.kind] ?? 'skip'
      if (surface === 'skip') continue
      const clipped = clipPolygonToSquare(area.points, origin, radius)
      if (clipped.length < 3) continue
      if (surface === 'sand') sand.push(clipped)
      else if (surface === 'grass') grass.push(clipped)
      else if (surface === 'pitch') pitch.push(clipped)
      else water.push(clipped)
    }

    for (const body of getWater()) {
      const clipped = clipPolygonToSquare(body.points, origin, radius)
      if (clipped.length >= 3) water.push(clipped)
    }

    // The sea itself, each shore run closed along the edge of the view square.
    for (const sea of getSeaPolygons(origin, radius)) water.push(sea)

    // ...and the far bank put back on top of it. Without this a 900 m radius
    // from the Parade Ground drowns 63 of Vypin's surveyed buildings.
    const reclaimed = getLandPatches(origin, radius)

    return {
      ground: toGeometry(buildFill([land], GROUND_Y)),
      sand: toGeometry(buildFill(sand, AREA_Y)),
      grass: toGeometry(buildFill(grass, AREA_Y)),
      pitch: toGeometry(buildFill(pitch, AREA_Y)),
      water: toGeometry(buildFill(water, WATER_Y)),
      reclaimed: toGeometry(buildFill(reclaimed, RECLAIMED_Y)),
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

  const colors = useMemo(
    () => ({
      // The night end is lamp-washed, not moonlit: barely darker than day and
      // a little less saturated, which is what a surface under sodium lamps,
      // shopfronts and strings of bulbs actually looks like. Tuned by
      // simulating three's own pipeline (ambient 2.4 + hemi 2.1 + key 1.7 at
      // the night keyframe, ACES filmic, sRGB out) and reading the luminance
      // of the resulting pixel: ground 43%, grass 39%, pitch 42%, paving 40%.
      // The earlier physically-plausible values landed at 4-9% and read black.
      // If daylight.ts' night intensities drop, these need re-tuning.
      // Marine Drive's land is vegetated, not sand: the previous pale tan read as
      // a grey wash across the whole frame once the fog range opened up.
      ground: new Color('#6e7a56').lerp(new Color('#5c6747'), night),
      sand: new Color('#dcc9a4').lerp(new Color('#b5a68a'), night),
      grass: new Color('#5f7c48').lerp(new Color('#718c57'), night),
      pitch: new Color('#71954f').lerp(new Color('#739357'), night),
      // Water alone does not shift with the hour: it sits at 27% luminance,
      // below every land surface, and that contrast is the only thing that
      // makes a shoreline legible. Darkening it at night erased the coast.
      water: new Color('#36718c'),
    }),
    [night],
  )

  return (
    <group>
      {/*
        The horizon. Sits a little below the land square and far wider than it,
        so there is still sea out past the edge of what we build. Everything
        inside the square is covered by the ground fill above.
      */}
      <mesh position={[centerX, SEA_Y, centerZ]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[radius * SEA_SPAN, radius * SEA_SPAN]} />
        <meshStandardMaterial color={colors.water} roughness={0.35} metalness={0.15} />
      </mesh>

      {/*
        Every ground fill is double-sided. They are flat, so the extra
        rasterising is free, and it means a winding slip can never punch a hole
        straight through the world.
      */}
      {geometries.ground && (
        <mesh geometry={geometries.ground} receiveShadow>
          <meshStandardMaterial color={colors.ground} roughness={1} side={DoubleSide} />
        </mesh>
      )}
      {geometries.sand && (
        <mesh geometry={geometries.sand} receiveShadow>
          <meshStandardMaterial color={colors.sand} roughness={1} side={DoubleSide} />
        </mesh>
      )}
      {geometries.grass && (
        <mesh geometry={geometries.grass} receiveShadow>
          <meshStandardMaterial color={colors.grass} roughness={1} side={DoubleSide} />
        </mesh>
      )}
      {geometries.pitch && (
        <mesh geometry={geometries.pitch} receiveShadow>
          <meshStandardMaterial color={colors.pitch} roughness={1} side={DoubleSide} />
        </mesh>
      )}
      {geometries.water && (
        <mesh geometry={geometries.water}>
          <meshStandardMaterial
            color={colors.water}
            roughness={0.4}
            metalness={0.12}
            side={DoubleSide}
          />
        </mesh>
      )}
      {geometries.reclaimed && (
        <mesh geometry={geometries.reclaimed} receiveShadow>
          <meshStandardMaterial color={colors.ground} roughness={1} side={DoubleSide} />
        </mesh>
      )}
    </group>
  )
}
