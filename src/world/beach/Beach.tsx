/**
 * The beach on Party Side's east shore: sand, shallows and every prop, in
 * three draw calls. See `./plan.ts` for where and why, `./geometry.ts` for the
 * meshes.
 *
 * Mount with no transform: everything is built in world metres. No lights, no
 * shadows cast. Per frame: two time uniforms and one small float array of sea
 * heights (one `surfaceHeightAt` per floater), nothing re-uploaded.
 */

import { useFrame } from '@react-three/fiber'
import { memo, useEffect, useMemo } from 'react'

import { surfaceHeightAt, waterDatum } from '../marine/water'
import {
  buildPropsGeometry,
  buildSandGeometry,
  buildShallowsGeometry,
  createPropUniforms,
  createPropsMaterial,
  createSandMaterial,
  createShallowsMaterial,
  disposeAll,
} from './geometry'
import { planBeach } from './plan'
import BeachToys from './props/BeachToys'
import { clickLounger } from './rings/click'
import SwimRings from './rings/SwimRings'
import { withoutToys } from './props/catalog'

/** Largest swell a floater follows, metres either way. */
const MAX_HEAVE = 0.35

export type BeachProps = {
  /** 0 by day, 1 at full night. */
  night?: number
  /** Animate (floaters, kites, balloons, shallows). Off for a still map. */
  animate?: boolean
}

function Beach({ night = 0, animate = true }: BeachProps) {
  const built = useMemo(() => {
    const plan = planBeach()
    // Balls, ducks, balloons and kites are live toys (./props), not merged here.
    const props = buildPropsGeometry(withoutToys(plan))
    const uniforms = createPropUniforms()
    return {
      sand: { geometry: buildSandGeometry(), material: createSandMaterial() },
      shallows: { geometry: buildShallowsGeometry(), material: createShallowsMaterial() },
      props: { geometry: props.geometry, material: createPropsMaterial(uniforms) },
      floaters: props.floaters,
      uniforms,
    }
  }, [])

  useEffect(
    () => () =>
      disposeAll([
        built.sand.geometry,
        built.sand.material,
        built.shallows.geometry,
        built.shallows.material,
        built.props.geometry,
        built.props.material,
      ]),
    [built],
  )

  useEffect(() => {
    const n = Math.min(1, Math.max(0, night))
    // Same direction as the terrain's sand: duller and darker after dark.
    built.sand.material.color.setRGB(1 - 0.5 * n, 1 - 0.52 * n, 1 - 0.5 * n)
    built.shallows.material.uniforms.uNight.value = n
    built.uniforms.uGlow.value = 0.22 * n
  }, [built, night])

  useFrame(({ clock }) => {
    if (!animate) return
    const t = clock.elapsedTime
    built.uniforms.uTime.value = t
    built.shallows.material.uniforms.uTime.value = t
    const level = waterDatum().level
    const heights = built.uniforms.uFloat.value
    const floaters = built.floaters
    for (let i = 0; i < floaters.length; i += 1) {
      // Relative to still water, so an unpublished datum cannot lift them 2.4 m.
      const swell = surfaceHeightAt(floaters[i][0], floaters[i][1], t) - level
      heights[i] = Number.isFinite(swell) ? Math.min(MAX_HEAVE, Math.max(-MAX_HEAVE, swell)) : 0
    }
  })

  return (
    <group name="beach">
      <mesh geometry={built.sand.geometry} material={built.sand.material} receiveShadow name="beach-sand" />
      <mesh
        geometry={built.shallows.geometry}
        material={built.shallows.material}
        renderOrder={2}
        name="beach-shallows"
      />
      <mesh
        geometry={built.props.geometry}
        material={built.props.material}
        name="beach-props"
        // Click a sun lounger to lie on it (or get up): rings/click.ts.
        onClick={animate ? (e) => {
          if (e.delta <= 6 && clickLounger(e.point)) e.stopPropagation()
        } : undefined}
      />
      {/* Swim rings, afloat and piled on the sand: one instanced draw call. rings/. */}
      <SwimRings interactive={animate} />
      <BeachToys night={night} />
    </group>
  )
}

export default memo(Beach)
