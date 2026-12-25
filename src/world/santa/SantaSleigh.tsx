/**
 * The Santa sleigh display on Tree Side, turned to the opening view. STATIC:
 * nothing moves, nothing is computed per frame.
 *
 * Two meshes, two draw calls (plus the body's one shadow pass): the lit body
 * and the unlit glow (gold trim, fairy bulbs). Night is colour only -- a warm
 * fill in each piece's own colour on the body, and the glow pushed past the
 * night grade's bloom threshold -- so no light is added and no program is
 * recompiled when the evening comes. The pattern is `stallgames`'.
 *
 * World frame: mount at the scene root. See `./site.ts` for where and why.
 */

import { memo, useEffect, useMemo } from 'react'
import { Color, MeshBasicMaterial, MeshStandardMaterial } from 'three'

import { buildSantaDisplay } from './geometry'
import { SANTA_DISPLAY } from './site'

/** The warm fill a floodlit display reads with after dark, as a fraction. */
const NIGHT_FILL = new Color('#ffd2a0')
const NIGHT_FILL_LEVEL = 0.16
/** Glow colour multiplier by day, and the extra at full night (bloom). */
const GLOW_DAY = 0.9
const GLOW_NIGHT = 1.5

function SantaSleigh({ night }: { night: number }) {
  const geometry = useMemo(() => buildSantaDisplay(), [])

  const body = useMemo(() => {
    const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, flatShading: true })
    // The night fill glows in each piece's own colour, not one flat tint.
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n#if defined( USE_COLOR )\n  totalEmissiveRadiance *= vColor.rgb;\n#endif',
      )
    }
    m.customProgramCacheKey = () => 'santa-sleigh-body'
    return m
  }, [])
  const glow = useMemo(() => new MeshBasicMaterial({ vertexColors: true, toneMapped: false }), [])

  useEffect(() => {
    body.emissive.copy(NIGHT_FILL).multiplyScalar(night * NIGHT_FILL_LEVEL)
    glow.color.setScalar(GLOW_DAY + GLOW_NIGHT * night)
  }, [night, body, glow])

  useEffect(
    () => () => {
      geometry.body.dispose()
      geometry.glow.dispose()
      body.dispose()
      glow.dispose()
    },
    [geometry, body, glow],
  )

  return (
    <group
      name="santa-sleigh"
      position={[SANTA_DISPLAY.x, 0, SANTA_DISPLAY.z]}
      rotation={[0, SANTA_DISPLAY.yaw, 0]}
    >
      <mesh geometry={geometry.body} material={body} castShadow receiveShadow />
      <mesh geometry={geometry.glow} material={glow} />
    </group>
  )
}

export default memo(SantaSleigh)
