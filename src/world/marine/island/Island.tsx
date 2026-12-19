import { useEffect, useMemo } from 'react'
import { Color, DoubleSide, FrontSide } from 'three'

import { buildIslandScatter, buildIslandShoreline, buildIslandSoil } from './build'

/**
 * The soil island in the canal.
 *
 * Three meshes, no lights of its own, no frame callback and no state. The
 * floodlights, the base lamps, the red glow on the water and the midnight fire
 * all belong to the lighting module and mount beside this, reading
 * `islandSite.FLOODLIGHT_SITES` and `LAMP_RING` for where they stand.
 *
 * Mounted in WORLD coordinates with NO transform: `build.ts` places every
 * vertex at its world position from `islandSite`, exactly as the walkway, the
 * bridge and the pier do. Wrapping this in a positioned group would move the
 * drawn bank away from the contract everything else is standing on, which is
 * the whole class of bug this island was careful not to repeat.
 */
export type IslandProps = {
  /** 0 by day, 1 at full night. Darkens the soil as the sun goes. */
  night?: number
}

export default function Island({ night = 0 }: IslandProps) {
  const soil = useMemo(() => buildIslandSoil(), [])
  const scatter = useMemo(() => buildIslandScatter(), [])
  const shoreline = useMemo(() => buildIslandShoreline(), [])

  useEffect(
    () => () => {
      soil.dispose()
      scatter.dispose()
      shoreline.dispose()
    },
    [soil, scatter, shoreline],
  )

  /*
   * Night does not recolour the vertices -- they carry the mud's own colour and
   * rebuilding 1,800 triangles once a minute to tint them would be absurd. It
   * scales the material instead, which is one uniform.
   */
  const shade = 1 - night * 0.42
  /*
   * A grey, as a hex string. R3F applies an array prop by spreading it into
   * `.set()`, and `Color.set` does not take three numbers -- it takes one
   * value -- so an array here is a silently black island.
   */
  const tint = useMemo(() => `#${new Color(shade, shade, shade).getHexString()}`, [shade])

  return (
    <group name="canal-island">
      {/*
        FLAT SHADED, and that is the look: a mud bank is faceted, and smooth
        normals over a 60 cm grid would read as moulded plastic. `side` is the
        front only -- the mound is closed against the water and nobody sees its
        underside, and a DoubleSide mound doubles the fragment cost of the
        largest thing in the frame for nothing.
      */}
      <mesh geometry={soil} receiveShadow>
        <meshStandardMaterial
          vertexColors
          flatShading
          roughness={0.97}
          metalness={0}
          side={FrontSide}
          color={tint}
        />
      </mesh>

      {/*
        Stones, tufts, shrubs and driftwood. `DoubleSide` here and not on the
        soil: a grass blade is a three-sided tapered cylinder with no cap, so
        half of every tuft is a back face.
      */}
      <mesh geometry={scatter} castShadow receiveShadow>
        <meshStandardMaterial
          vertexColors
          flatShading
          roughness={0.88}
          metalness={0}
          side={DoubleSide}
          color={tint}
        />
      </mesh>

      {/*
        The foam line and the ripples. Unlit on purpose -- foam at night is lit
        by whatever is pointed at the island, and running it through the
        standard material made it black under a sky light and white under the
        floods. `depthWrite` off so the water reads through it; `transparent`
        with a four-component vertex colour so the bands fade independently.
        `DoubleSide` because it is a flat ring seen only from above: picking a
        side means betting on the winding, and betting wrong is an invisible
        foam line that nobody notices until the screenshot.
      */}
      <mesh geometry={shoreline} renderOrder={2}>
        <meshBasicMaterial
          vertexColors
          transparent
          depthWrite={false}
          side={DoubleSide}
          opacity={0.85 - night * 0.25}
        />
      </mesh>
    </group>
  )
}
