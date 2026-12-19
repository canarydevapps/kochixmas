import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { Color, DoubleSide } from 'three'
import { CHANNEL, OPEN_WATER, WALKWAY } from '../marine/composition'
import { LAND_OUTER } from '../city/extent'
import { FIELD_CENTRE, type Vec2 } from './groundField'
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
import { buildShoreBand, buildVerge, mergeBands } from './transitions'

/**
 * Everything on the ground that only matters when you are standing on it.
 *
 * Mounted by city/Terrain rather than by the scene, deliberately: it is an
 * extension of the terrain's surface and has no meaning without it, and
 * hanging it off the terrain means there is exactly one place that decides
 * whether the ground is drawn.
 *
 * THREE DRAW CALLS, total:
 *   1  transition bands -- both promenade verges and every waterline, merged
 *                          into one buffer: 6,192 triangles, measured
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

/**
 * Only build shoreline within this far of the festival. See buildShoreBand.
 *
 * DERIVED from the land rather than the flat 300 it was. The backwaters run out
 * to x = 560 and z = 470, so most of their outline is shore nobody can reach
 * and most of this radius was spent deciding not to draw it. The land's own
 * bounding radius about `FIELD_CENTRE` is the exact answer: every metre of bank
 * that touches ground we build is inside it, and nothing beyond it is.
 *
 * NOT the land's shoreline itself, which is a different thing and deliberately
 * absent: a wet band along the new coast would be the right finishing touch,
 * but `buildShoreBand` decides which side of a ring the water is on from the
 * ring's WINDING, and every ring it has ever been given encloses its water
 * while `LAND_EDGE` excludes it. Handing it one of each without checking puts
 * the wet sand out on the water. Left for whoever confirms the winding.
 */
const SHORE_RADIUS = Math.hypot(
  Math.max(LAND_OUTER.maxX - FIELD_CENTRE[0], FIELD_CENTRE[0] - LAND_OUTER.minX),
  Math.max(LAND_OUTER.maxZ - FIELD_CENTRE[1], FIELD_CENTRE[1] - LAND_OUTER.minZ),
)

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
    const shore = buildShoreBand(
      [
        CHANNEL.map((p) => [p[0], p[1]] as Vec2),
        OPEN_WATER.map((p) => [p[0], p[1]] as Vec2),
      ],
      { focus: FIELD_CENTRE, radius: SHORE_RADIUS },
    )
    const bands = mergeBands([westVerge, eastVerge, shore])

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
