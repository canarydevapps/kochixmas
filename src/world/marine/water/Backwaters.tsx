/**
 * The Vembanad backwaters at Marine Drive, Ernakulam.
 *
 * One mesh, one shader, one draw call. The shape arrives as data -- by default
 * the surveyed polygon from `../survey`, but anything the integrator passes --
 * and every scale-dependent number (foam width, shallows, mesh density, how far
 * a reflection streak may run) is derived from the shape that was actually
 * given, so the same component reads correctly for the 11 m surveyed waterway
 * and for a 300 m open basin.
 *
 * Wiring, from the Scene that owns the clock:
 *
 * ```tsx
 * <Backwaters
 *   night={daylight.nightFactor}
 *   skyColor={`#${daylight.skyColor.getHexString()}`}
 *   reflectors={shoreLights}
 * />
 * ```
 *
 * Nothing in here reads a clock, and it adds no three.js lights -- the shore
 * lights are reflected as shader work from the `reflectors` list, not lit.
 */

import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { Color, type Vector3 } from 'three'
import { BACKWATERS } from '../survey'
import { pickReflectors, type Reflector } from './reflections'
import {
  buildWaterGeometry,
  createWaterMaterial,
  reflectorCapacityFor,
  waterAmplitudeFor,
  waterTimeOffset,
  type Tessellation,
  type Vec2,
} from './waterSurface'

export type BackwatersProps = {
  /** 0 day, 1 night. Required; this module never reads a clock. */
  night: number
  /**
   * Water polygons in world metres, [x, z] pairs, y is always 0. Concave is
   * fine; holes are not -- pass disjoint polygons instead. Defaults to the
   * surveyed waterway, `BACKWATERS`.
   */
  shape?: readonly (readonly Vec2[])[]
  /** Point lights on the shore to reflect. Safe to move or replace per frame. */
  reflectors?: readonly Reflector[]
  /** Only shifts the wave clock, so two water bodies do not pulse in sync. */
  seed?: number

  /** Still-water level. Defaults to 0. */
  level?: number
  /** Sky colour the surface picks up at grazing angles. */
  skyColor?: string
  /**
   * Where mesh detail concentrates. Omitted, the nearest point of the water to
   * `anchor` is used.
   */
  focus?: Vec2
  /** Camera anchor, used to choose `focus`. Defaults to the world origin. */
  anchor?: Vec2
  tessellation?: Partial<Tessellation>
  /**
   * Reflector slots to compile for. Pin it above the most reflectors you will
   * ever pass and adding one costs no shader recompile.
   */
  reflectorCapacity?: number

  /** Overrides for the shape-derived dressing, all in metres. */
  foamWidth?: number
  shallowDepth?: number
  /** Ceiling on how far one reflection streak runs. */
  maxStreak?: number

  /** Multiplies the whole swell. 1 is the surveyed-calm default. */
  amplitude?: number
  reflectionStrength?: number
  streakLength?: number
  streakWidth?: number

  dayColor?: string
  nightColor?: string
  shallowColor?: string
  foamColor?: string
}

const DAY_SKY = '#6aa9e4'
const NIGHT_SKY = '#0b1a35'

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

export default function Backwaters({
  night,
  shape = BACKWATERS,
  reflectors,
  seed = 0,
  level = 0,
  skyColor,
  focus,
  anchor,
  tessellation,
  reflectorCapacity,
  foamWidth,
  shallowDepth,
  maxStreak,
  amplitude = 1,
  reflectionStrength = 0.3,
  streakLength = 1,
  streakWidth = 1,
  dayColor,
  nightColor,
  shallowColor,
  foamColor,
}: BackwatersProps) {
  const anchorX = anchor?.[0] ?? 0
  const anchorZ = anchor?.[1] ?? 0
  const focusX = focus?.[0]
  const focusZ = focus?.[1]

  const built = useMemo(
    () =>
      buildWaterGeometry(shape, {
        focus: focusX === undefined || focusZ === undefined ? undefined : [focusX, focusZ],
        anchor: [anchorX, anchorZ],
        tessellation,
      }),
    [shape, focusX, focusZ, anchorX, anchorZ, tessellation],
  )

  /**
   * Everything that depends on how big this water actually is. `openness` is
   * the 90th percentile of distance-to-bank: about 5 m in a narrow waterway,
   * tens of metres in an open basin. Deriving from it rather than hardcoding is
   * what lets one set of defaults suit both.
   */
  const scale = useMemo(() => {
    const open = built.openness
    return {
      foam: foamWidth ?? clamp(open * 0.18, 0.3, 2.6),
      shallow: shallowDepth ?? clamp(open * 1.1, 2, 30),
      damp: clamp(open * 0.22, 0.4, 3),
      // Streaks have to die out before they would leave the water, so a column
      // terminates against the far bank instead of reading as infinite.
      streak: maxStreak ?? clamp(Math.sqrt(built.area) * 1.2, 30, 180),
    }
  }, [built.openness, built.area, foamWidth, shallowDepth, maxStreak])

  const live = useMemo(
    () => pickReflectors(reflectors ?? [], reflectorCapacity),
    [reflectors, reflectorCapacity],
  )
  const capacity = reflectorCapacity ?? reflectorCapacityFor(live.length)

  const material = useMemo(
    () =>
      createWaterMaterial({
        reflectorCapacity: capacity,
        dayColor,
        nightColor,
        shallowColor,
        foamColor,
      }),
    [capacity, dayColor, nightColor, shallowColor, foamColor],
  )

  useEffect(() => () => material.dispose(), [material])
  useEffect(() => () => built.geometry.dispose(), [built])

  // Scratch colours, so the frame loop allocates nothing.
  const scratch = useMemo(
    () => ({ sky: new Color(NIGHT_SKY), day: new Color(DAY_SKY), night: new Color(NIGHT_SKY), tint: new Color() }),
    [],
  )

  useEffect(() => {
    const u = material.uniforms
    u.uFoamWidth.value = scale.foam
    u.uShallowDepth.value = scale.shallow
    u.uShoreDamp.value = scale.damp
    u.uStreakMax.value = scale.streak
    u.uReflectionStrength.value = reflectionStrength
    u.uStreakLength.value = streakLength
    u.uStreakWidth.value = streakWidth
  }, [material, scale, reflectionStrength, streakLength, streakWidth])

  // r3f refreshes the useFrame callback every render, so reading props here
  // sees the current ones -- moving a boat lantern costs an array write.
  useFrame((state) => {
    const u = material.uniforms
    const n = clamp(night, 0, 1)

    u.uTime.value = state.clock.elapsedTime + waterTimeOffset(seed)
    u.uNight.value = n
    u.uAmplitude.value = waterAmplitudeFor(n) * amplitude

    if (skyColor) scratch.sky.set(skyColor)
    else scratch.sky.copy(scratch.day).lerp(scratch.night, n)
    ;(u.uSkyColor.value as Color).copy(scratch.sky)

    if (capacity > 0) {
      const positions = u.uReflectorPos.value as Vector3[]
      const colors = u.uReflectorColor.value as Vector3[]
      for (let i = 0; i < capacity; i++) {
        const r = live[i]
        if (r) {
          positions[i].set(r.x, r.y, r.z)
          scratch.tint.set(r.color)
          const k = Math.max(r.intensity, 0)
          colors[i].set(scratch.tint.r * k, scratch.tint.g * k, scratch.tint.b * k)
        } else {
          // Unused slot: black contributes exactly nothing, which is how
          // adding a reflector avoids a shader recompile.
          colors[i].set(0, 0, 0)
        }
      }
    }
  })

  return (
    <mesh
      name="backwaters"
      position-y={level}
      geometry={built.geometry}
      material={material}
      frustumCulled
      receiveShadow={false}
      castShadow={false}
    />
  )
}
