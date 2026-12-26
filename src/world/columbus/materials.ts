/**
 * The Columbus ride's two materials, and how they change with the evening and
 * the swing. Both are built once, at mount, so the shader warm-up
 * (`grade/shaderWarmup.ts`) compiles their programs with the rest of the world
 * before the first frame; after that only UNIFORMS and the colour change
 * (never a define, never `needsUpdate`), so no program is ever recompiled while
 * the boat swings or the night comes on. `tests/unit/columbusRide.test.ts`
 * runs a minute of frames over them and checks just that.
 *
 *   body    vertex-coloured standard material: the A-frames, the platform,
 *           the fence, the boat, the lap bars and the gates (the last two
 *           instanced: three's instancing program, compiled at mount too)
 *   bulbs   unlit, vertex-coloured festoon bulbs, past the bloom threshold
 *           at night; a light runs along each string (`aChase`), faster the
 *           faster the boat swings
 *
 * No lights are added: night is colour only.
 */

import { MeshBasicMaterial, MeshStandardMaterial, type IUniform } from 'three'

import { MAX_SWING } from './site'
import { OMEGA } from './motion'

/** Bulb brightness by day, and at full night (bloom). */
export const BULBS_DAY = 0.95
export const BULBS_NIGHT = 2.3
/** The chase's pace at rest, and its extra at the swing's fastest, strings a second. */
export const CHASE_REST = 0.18
export const CHASE_SWING = 1.1
/** The fastest the boat turns, rad/s (its peak angular speed). */
export const OMEGA_MAX = MAX_SWING * OMEGA

export type ColumbusMaterials = {
  body: MeshStandardMaterial
  bulbs: MeshBasicMaterial
  uniforms: { uPhase: IUniform<number>; uNight: IUniform<number> }
}

export const BULB_PROGRAM_KEY = 'columbus-bulbs'

export function createColumbusMaterials(): ColumbusMaterials {
  const uniforms = { uPhase: { value: 0 } as IUniform<number>, uNight: { value: 0 } as IUniform<number> }
  const body = new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.12 })
  body.name = 'columbus-body'
  const bulbs = new MeshBasicMaterial({ vertexColors: true, toneMapped: false })
  bulbs.name = 'columbus-bulbs'
  bulbs.onBeforeCompile = (shader) => {
    shader.uniforms.uPhase = uniforms.uPhase
    shader.uniforms.uNight = uniforms.uNight
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aChase;\nvarying float vChase;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvChase = aChase;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uPhase;\nuniform float uNight;\nvarying float vChase;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n  float run = 0.5 + 0.5 * sin((vChase * 5.0 - uPhase) * 6.2831853);\n  diffuseColor.rgb *= (0.78 + 0.22 * run) * (1.0 + uNight * (run * run * 0.8 - 0.15));',
      )
  }
  bulbs.customProgramCacheKey = () => BULB_PROGRAM_KEY
  applyColumbusNight({ body, bulbs, uniforms }, 0)
  return { body, bulbs, uniforms }
}

/** The evening: `night` 0 day .. 1 full night. Colour and a uniform only. */
export function applyColumbusNight(m: ColumbusMaterials, night: number): void {
  const n = Math.min(1, Math.max(0, night))
  m.uniforms.uNight.value = n
  m.bulbs.color.setScalar(BULBS_DAY + (BULBS_NIGHT - BULBS_DAY) * n)
}

/** One frame: the chase runs on, faster with the boat's speed (`omega`, rad/s). A uniform only. */
export function stepColumbusChase(m: ColumbusMaterials, dt: number, omega: number): void {
  const k = Math.min(1, Math.abs(omega) / OMEGA_MAX)
  m.uniforms.uPhase.value = (m.uniforms.uPhase.value + dt * (CHASE_REST + CHASE_SWING * k)) % 1000
}

export function disposeColumbusMaterials(m: ColumbusMaterials): void {
  m.body.dispose()
  m.bulbs.dispose()
}
