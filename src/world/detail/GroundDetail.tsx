import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { Color, DoubleSide } from 'three'
import { WALKWAY } from '../marine/composition'
import { type Vec2 } from './groundField'
import {
  TUFT_FADE,
  TUFT_SPAN,
  buildLitterGeometry,
  buildLitterInstances,
  buildTuftGeometry,
  buildTuftInstances,
  createScatterMaterial,
  toInstanced,
} from './scatter'
import { buildVerge, mergeBands } from './transitions'

/**
 * Everything on the ground that only matters when you are standing on it.
 *
 * Mounted by city/Terrain rather than by the scene, deliberately: it is an
 * extension of the terrain's surface and has no meaning without it, and
 * hanging it off the terrain means there is exactly one place that decides
 * whether the ground is drawn.
 *
 * THREE DRAW CALLS, total:
 *   1  transition bands -- both promenade verges, merged into one buffer
 *                          (the wet-shore band is gone: see below)
 *   2  grass tufts      -- 3,136 instances, camera-wrapped in the vertex
 *                          shader: 37,632 triangles, ~25,200 of them alive
 *   3  litter           -- 240 instances: 480 triangles
 *
 * Per frame this component writes four floats (two camera uniforms) and does
 * nothing else. There is no per-frame placement, no buffer upload and no
 * visibility bookkeeping: the distance fades are in the vertex shader.
 */

export type GroundDetailProps = {
  /** 0 = full daylight, 1 = full night. From the scene's daylight model. */
  night: number
  /** The lawn's colour at this hour, so tufts match the ground they grow in. */
  grassColor: Color
}

/*
 * NO WET-SHORE BAND ANY MORE (2026-12-24). `buildShoreBand` laid a dark wet-sand
 * strip at ground level (y = 0.03) along every waterline. The water has sat
 * 2.4 m down at the foot of the sea wall since the canal rebuild, so the strip
 * no longer met any water: it hung in mid-air over the canal, on the WATER side
 * of the bank (the ring winding check put it there), and ran on with the
 * canal's two bank lines straight out over the open water east and west of the
 * land -- the dark lines across the water on the aerial map. The water shader's
 * own contact shadow darkens the real banks, at the waterline, and stops where
 * the land stops (`marine/water` `shoreSegments`).
 */

export default function GroundDetail({ night, grassColor }: GroundDetailProps) {
  const build = useMemo(() => {
    const path = WALKWAY.map((p) => [p[0], p[1]] as Vec2)
    // BOTH edges of the promenade get a verge. The walkway module builds a
    // 2.4 m sea wall on its water side, but on this composed site the open
    // water is 70 m further east than the promenade, so that wall is buried
    // its whole length and the east edge is a lawn-to-paving seam exactly
    // like the west one. `waterSide` names the side the verge is NOT built
    // on, so these two calls are a mirror pair.
    const westVerge = buildVerge(path, 12, 'right')
    const eastVerge = buildVerge(path, 12, 'left')
    const bands = mergeBands([westVerge, eastVerge])

    const tufts = toInstanced(buildTuftGeometry(), buildTuftInstances())
    const litter = toInstanced(buildLitterGeometry(), buildLitterInstances())

    return { bands, tufts, litter }
  }, [])

  // The lawn's colour moves with the hour, and the blades have to move with
  // it. A material rebuild on every colour change would recompile the program,
  // so the material is built once and only its `color` is written.
  const grass = useMemo(
    () =>
      createScatterMaterial({
        color: new Color(grassColor),
        wrap: TUFT_SPAN,
        range: TUFT_FADE,
        // Blades need real soft ground: half-plantable is a path edge.
        plant: [0.3, 0.75],
        tintMode: 0,
        wash: 0.012,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const trash = useMemo(
    () =>
      createScatterMaterial({
        color: new Color('#cfc8b8'),
        // Litter stays where it was dropped: a wrap cell this wide never
        // wraps anything inside the world.
        wrap: 1e6,
        range: [46, 64],
        // Anywhere the sampler put it, including the paving.
        plant: [-1, -0.5],
        tintMode: 1,
        wash: 0.02,
      }),
    [],
  )

  useEffect(() => {
    grass.material.color.copy(grassColor)
  }, [grass, grassColor])

  useEffect(() => {
    grass.setNight(night)
    trash.setNight(night)
  }, [grass, trash, night])

  useFrame((state) => {
    const { x, z } = state.camera.position
    grass.setCamera(x, z)
    trash.setCamera(x, z)
  })

  useEffect(
    () => () => {
      build.bands.geometry.dispose()
      build.tufts.dispose()
      build.litter.dispose()
      grass.material.dispose()
      trash.material.dispose()
    },
    [build, grass, trash],
  )

  // Wet ground and swept grit are LAYERS over the terrain, so the bands blend
  // rather than replace: two hard edges instead of one would be no better.
  // depthWrite is off because a band lies 3 cm above a surface it must not
  // occlude, and depthTest stays on so the water still hides the half metre
  // of band that runs under it.
  const bandEmissive = useMemo(() => new Color('#ffb070'), [])

  return (
    <group>
      <mesh geometry={build.bands.geometry} receiveShadow renderOrder={1}>
        <meshStandardMaterial
          vertexColors
          transparent
          depthWrite={false}
          roughness={0.9}
          metalness={0}
          side={DoubleSide}
          emissive={bandEmissive}
          emissiveIntensity={0.016 * night}
        />
      </mesh>
      <mesh
        geometry={build.tufts}
        material={grass.material}
        frustumCulled={false}
        receiveShadow
      />
      <mesh
        geometry={build.litter}
        material={trash.material}
        frustumCulled={false}
        receiveShadow
      />
    </group>
  )
}
