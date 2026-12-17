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
import {
  clearWaterDatum,
  eachReflector,
  publishWaterDatum,
  reflectorCount,
} from './datum'
import { MAX_REFLECTORS, selectReflectors, type Reflector } from './reflections'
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
  /**
   * Point lights to reflect, in WORLD metres including y. Safe to move or
   * replace per frame.
   *
   * OMITTED, the water reflects everything the other marine modules have
   * registered with `./datum` -- the walkway's globes, the bridge's arch, the
   * boats' lanterns. That is the normal case: those modules are mounted as flat
   * siblings of this one in the scene, so there is no prop path from them to
   * here, and with no reflectors at all the night water has nothing on it but
   * its own body colour. Passing this prop overrides the lot.
   */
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
      // Capped well below what `openness` alone would give on a 500 m basin.
      // The shader now spends this on a CREST plus a contact shadow rather than
      // on a gradient, and a 2.6 m crest reads as a painted stripe from the
      // bank -- the band a lagoon actually laps over is well under a metre.
      foam: foamWidth ?? clamp(open * 0.18, 0.3, 1.4),
      shallow: shallowDepth ?? clamp(open * 1.1, 2, 30),
      damp: clamp(open * 0.22, 0.4, 3),
      // Streaks have to die out before they would leave the water, so a column
      // terminates against the far bank instead of reading as infinite.
      streak: maxStreak ?? clamp(Math.sqrt(built.area) * 1.2, 30, 180),
    }
  }, [built.openness, built.area, foamWidth, shallowDepth, maxStreak])

  /**
   * Slots the material is compiled for.
   *
   * Pinned by the caller normally. Left to us it follows whatever is registered
   * -- and since that number changes as modules mount, it is rounded up to a
   * bucket of eight by `reflectorCapacityFor` so the shader is not recompiled
   * every time one more lamp appears.
   */
  const capacity =
    reflectorCapacity ?? reflectorCapacityFor((reflectors ?? []).length || reflectorCount())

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

  /**
   * The datum, as one object mutated in place every frame.
   *
   * Also published from an effect, because the boats check their air draft
   * against the bridge on MOUNT -- before the first frame callback has run --
   * and a check made against a level of zero when the water is at -2.4 is not a
   * check at all.
   */
  const datum = useMemo(
    () => ({
      level,
      amplitude: waterAmplitudeFor(clamp(night, 0, 1)) * amplitude,
      timeOffset: waterTimeOffset(seed),
      shoreDamp: scale.damp,
      shape,
    }),
    // Built once; every field is refreshed in useFrame below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  useEffect(() => {
    datum.level = level
    datum.shape = shape
    datum.shoreDamp = scale.damp
    datum.timeOffset = waterTimeOffset(seed)
    publishWaterDatum(datum)
    return () => clearWaterDatum()
  }, [datum, level, shape, scale.damp, seed])

  // Scratch, so the frame loop allocates nothing. `pool` and `picked` are
  // reused arrays: `pool` is refilled from the registry every frame and `picked`
  // holds the winners, so a 150-lamp promenade costs no garbage at all.
  const scratch = useMemo(() => {
    const pool: Reflector[] = []
    return {
      sky: new Color(NIGHT_SKY),
      day: new Color(DAY_SKY),
      night: new Color(NIGHT_SKY),
      tint: new Color(),
      pool,
      picked: Array.from({ length: MAX_REFLECTORS }, () => null as Reflector | null),
      collect: (reflector: Reflector) => {
        pool.push(reflector)
      },
    }
  }, [])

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
    const live = waterAmplitudeFor(n) * amplitude

    u.uTime.value = state.clock.elapsedTime + waterTimeOffset(seed)
    u.uNight.value = n
    u.uAmplitude.value = live
    u.uWaterLevel.value = level

    // Everything that floats, moors or passes under the bridge reads this.
    // One object, mutated: it is written every frame and allocating here would
    // hand the collector sixty objects a second for nothing.
    datum.level = level
    datum.amplitude = live
    datum.timeOffset = waterTimeOffset(seed)
    datum.shoreDamp = scale.damp
    datum.shape = shape
    publishWaterDatum(datum)

    if (skyColor) scratch.sky.set(skyColor)
    else scratch.sky.copy(scratch.day).lerp(scratch.night, n)
    ;(u.uSkyColor.value as Color).copy(scratch.sky)

    if (capacity > 0) {
      // Gather the candidates -- the prop if there is one, otherwise everything
      // the other marine modules have offered -- then keep the ones that matter
      // from where the camera is actually standing. Brightness alone is the
      // wrong rule on a promenade of identical lamps; see `selectReflectors`.
      scratch.pool.length = 0
      if (reflectors) for (const reflector of reflectors) scratch.pool.push(reflector)
      else eachReflector(scratch.collect)

      const chosen = selectReflectors(
        scratch.pool,
        state.camera.position.x,
        state.camera.position.z,
        capacity,
        scratch.picked,
      )

      const positions = u.uReflectorPos.value as Vector3[]
      const colors = u.uReflectorColor.value as Vector3[]
      for (let i = 0; i < capacity; i++) {
        const r = i < chosen ? scratch.picked[i] : null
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
