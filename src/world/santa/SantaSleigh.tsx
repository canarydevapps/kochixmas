/**
 * The Santa sleigh display on Tree Side, turned to the opening view. STATIC:
 * nothing moves, nothing is computed per frame.
 *
 * Three meshes, three draw calls (plus the body's and the gilt's shadow pass):
 * the matt body, the gold (a little metalness, so the trim catches the sun),
 * and the unlit glow (fairy bulbs, Rudolph's nose). Night is colour only -- a
 * warm fill in each piece's own colour on the body, a soft gold emissive on
 * the trim, and the glow pushed past the night grade's bloom threshold -- so
 * no light is added and no program is recompiled when the evening comes. All
 * three materials are mounted with the world, so the warm-up
 * (`grade/shaderWarmup.ts`) compiles them in its first batch.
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
/** The gilt's own glow: a touch by day, soft at night (under the bloom's knee). */
const GOLD_GLOW = new Color('#ffb84a')
const GOLD_DAY = 0.04
const GOLD_NIGHT = 0.42
/** Glow colour multiplier by day, and the extra at full night (bloom). */
const GLOW_DAY = 0.9
const GLOW_NIGHT = 1.5

function SantaSleigh({ night }: { night: number }) {
  const geometry = useMemo(() => buildSantaDisplay(), [])

  const body = useMemo(() => {
    const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0 })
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
  const gold = useMemo(
    () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.45, emissive: GOLD_GLOW.clone() }),
    [],
  )
  const glow = useMemo(() => new MeshBasicMaterial({ vertexColors: true, toneMapped: false }), [])

  useEffect(() => {
    body.emissive.copy(NIGHT_FILL).multiplyScalar(night * NIGHT_FILL_LEVEL)
    gold.emissiveIntensity = GOLD_DAY + GOLD_NIGHT * night
    glow.color.setScalar(GLOW_DAY + GLOW_NIGHT * night)
  }, [night, body, gold, glow])

  useEffect(
    () => () => {
      geometry.body.dispose()
      geometry.gold.dispose()
      geometry.glow.dispose()
      body.dispose()
      gold.dispose()
      glow.dispose()
    },
    [geometry, body, gold, glow],
  )

  return (
    <group
      name="santa-sleigh"
      position={[SANTA_DISPLAY.x, 0, SANTA_DISPLAY.z]}
      rotation={[0, SANTA_DISPLAY.yaw, 0]}
    >
      <mesh geometry={geometry.body} material={body} castShadow receiveShadow />
      <mesh geometry={geometry.gold} material={gold} castShadow />
      <mesh geometry={geometry.glow} material={glow} />
    </group>
  )
}

export default memo(SantaSleigh)
