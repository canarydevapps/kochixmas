/**
 * The "I ❤ KOCHI" sign on the Rainbow Bridge's Tree Side plaza. STATIC:
 * nothing moves, nothing is computed per frame.
 *
 * Draw calls: two, the letters (plus their shadow pass) and the pink pool of
 * light on the paving, which is invisible (opacity 0) by day. Night is colour only: the
 * letters' emissive rises in each letter's own red, pinked a little, past the
 * night grade's bloom threshold, and the glow disc's opacity follows. No light
 * is added and no program is recompiled when the evening comes; the pattern
 * is the Santa display's.
 *
 * World frame: mount at the scene root. See `./site.ts` for where and why.
 */

import { memo, useEffect, useMemo } from 'react'
import { AdditiveBlending, Color, MeshBasicMaterial, MeshStandardMaterial } from 'three'

import { buildKochiGlow, buildKochiLetters } from './geometry'
import { KOCHI_SIGN } from './site'

/** The tint the letters glow with after dark: their own red, pushed pink. */
const NIGHT_GLOW = new Color('#ff5a8c')
/** Emissive level at full night. High enough to clear the 0.75 bloom threshold. */
const NIGHT_GLOW_LEVEL = 1.55
/** A touch of self-light by day, so the shaded side never reads brown. */
const DAY_GLOW_LEVEL = 0.06
/** Ground glow opacity at full night. */
const POOL_LEVEL = 0.55

function KochiSign({ night }: { night: number }) {
  const geometry = useMemo(() => ({ letters: buildKochiLetters(), glow: buildKochiGlow() }), [])

  const letters = useMemo(() => {
    const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.05 })
    // Glow in each letter's own colour, lifted toward pink, not one flat tint.
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n#if defined( USE_COLOR )\n  totalEmissiveRadiance *= vColor.rgb * 0.75 + vec3( 0.25 );\n#endif',
      )
    }
    m.customProgramCacheKey = () => 'kochi-sign-letters'
    return m
  }, [])
  const pool = useMemo(
    () =>
      new MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0,
        blending: AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    [],
  )

  useEffect(() => {
    letters.emissive.copy(NIGHT_GLOW).multiplyScalar(DAY_GLOW_LEVEL + (NIGHT_GLOW_LEVEL - DAY_GLOW_LEVEL) * night)
    pool.opacity = POOL_LEVEL * night
  }, [night, letters, pool])

  useEffect(
    () => () => {
      geometry.letters.dispose()
      geometry.glow.dispose()
      letters.dispose()
      pool.dispose()
    },
    [geometry, letters, pool],
  )

  return (
    <group name="i-love-kochi" position={[KOCHI_SIGN.x, 0, KOCHI_SIGN.z]} rotation={[0, KOCHI_SIGN.yaw, 0]}>
      <mesh geometry={geometry.letters} material={letters} castShadow receiveShadow />
      {/* Always mounted, at opacity 0 by day: so its program compiles with the
          world at load, not in the frame the evening arrives. Additive, so a
          zero opacity adds nothing. */}
      <mesh geometry={geometry.glow} material={pool} renderOrder={1} />
    </group>
  )
}

export default memo(KochiSign)
