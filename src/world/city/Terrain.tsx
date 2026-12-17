import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, Color, DoubleSide } from 'three'
import {
  clipPolygonToSquare,
  getAreas,
  getLandPolygon,
  getWater,
  openRing,
  ringSignedArea,
  triangulateRing,
} from './layoutData'
import type { Center, Ring } from './layoutData'

/**
 * The ground Fort Kochi sits on: dry land cut out of the sea along the
 * surveyed coastline, with the beach, the maidans and the backwaters laid over
 * it as filled polygons.
 *
 * Six draw calls for the whole surface — one per material — because every
 * polygon of a kind is baked into a single merged geometry.
 */

/**
 * Stacked heights. The gaps are small enough to be invisible and large enough
 * that a 24-bit depth buffer never has to choose.
 */
const SEA_Y = -0.35
const GROUND_Y = 0
const WATER_Y = 0.02
const AREA_Y = 0.04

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
    // The land polygon spans kilometres; clipping to the view square keeps the
    // ear-clipper working on tens of points instead of hundreds.
    const land = clipPolygonToSquare(getLandPolygon(), origin, radius)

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

    return {
      ground: toGeometry(buildFill(land.length >= 3 ? [land] : [], GROUND_Y)),
      sand: toGeometry(buildFill(sand, AREA_Y)),
      grass: toGeometry(buildFill(grass, AREA_Y)),
      pitch: toGeometry(buildFill(pitch, AREA_Y)),
      water: toGeometry(buildFill(water, WATER_Y)),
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
      ground: new Color('#9b8f78').lerp(new Color('#2e2b27'), night),
      sand: new Color('#dcc9a4').lerp(new Color('#4a443c'), night),
      grass: new Color('#5f7c48').lerp(new Color('#1f2c1c'), night),
      pitch: new Color('#71954f').lerp(new Color('#24341f'), night),
      water: new Color('#36718c').lerp(new Color('#132a3c'), night),
    }),
    [night],
  )

  return (
    <group>
      {/* Open water under everything — the land polygon is what carves it out. */}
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
    </group>
  )
}
