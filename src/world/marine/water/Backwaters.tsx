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
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  type DirectionalLight,
  type Object3D,
  type Scene,
  type Vector3,
} from 'three'
import { TERRAIN_OFFSETS } from '../../city/terrainOffsets'
import { strobesAllowed } from '../../flashSafety'
import { fixDisabled } from '../../perf/switches'
import { BACKWATERS } from '../survey'
import {
  clearWaterDatum,
  eachReflector,
  publishWaterDatum,
  reflectorCount,
} from './datum'
import { MAX_REFLECTORS, selectReflectors, type Reflector } from './reflections'
import { WATER_WINDOW, windowPatch, type WaterWindow } from './window'
import {
  buildWaterGeometry,
  distanceToShore,
  createWaterMaterial,
  reflectorCapacityFor,
  waterAmplitudeFor,
  waterTimeOffset,
  HORIZON_SHORE,
  type BankTest,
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
   * Is there dry land just outside the water here? An edge with no land behind
   * it gets no foam, no shallow tint and no swell damping -- the water simply
   * carries on. Omitted, every edge that is not a seam between two polygons is
   * a bank. Pass a STABLE function: a new one rebuilds the mesh.
   */
  bankAt?: BankTest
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
  /**
   * Open-water sea swell (SEA_SWELLS), 0..~1.5. 1 is the default: 0.3-0.4 m
   * crests on open water, nothing in the canal or along the sea wall.
   */
  sea?: number
  /**
   * Also draw the sea out to the horizon, beyond this mesh, with the SAME
   * shader -- so there is no seam where the water mesh ends. Replaces the
   * flat horizon plane city/Terrain used to draw. Default true.
   */
  horizon?: boolean
  /**
   * A see-through patch (x, z, radius), so the fish in the pen show: the
   * opaque water drops its pixels there and a small translucent patch with
   * the same uniforms is drawn instead. Default: the bay round the island.
   * null for none.
   */
  window?: WaterWindow | null
  reflectionStrength?: number
  streakLength?: number
  streakWidth?: number

  dayColor?: string
  nightColor?: string
  shallowColor?: string
  foamColor?: string
}

/** `?nofix=banks` puts back the hard-edged window and the whitecapped floor. */
const seamsFixed = !fixDisabled('banks')

const DAY_SKY = '#6aa9e4'
const NIGHT_SKY = '#0b1a35'

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/**
 * The scene's key light -- the one shadow-casting directional light, which is
 * the sun at sunset and the moon at night. Looked up rather than passed in
 * because the Scene owns it and mounts this module as a flat sibling.
 */
function findKeyLight(scene: Scene): DirectionalLight | null {
  let found: DirectionalLight | null = null
  let fallback: DirectionalLight | null = null
  scene.traverse((object: Object3D) => {
    const light = object as DirectionalLight
    if (!light.isDirectionalLight) return
    if (light.castShadow && found === null) found = light
    if (fallback === null) fallback = light
  })
  return found ?? fallback
}

/** How far the reflected sky is pulled towards its own grey, 0..1. */
const SKY_GREY = 0.45

/** In place, no allocation: lerp a colour towards its luminance. */
function greyTowards(c: Color, k: number): void {
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
  c.r += (l - c.r) * k
  c.g += (l - c.g) * k
  c.b += (l - c.b) * k
}

/** How bright the sun/moon glint is per unit of light intensity. */
const GLINT_DAY = 0.55
const GLINT_NIGHT = 0.22

export default function Backwaters({
  night,
  shape = BACKWATERS,
  bankAt,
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
  sea = 1,
  horizon = true,
  window: seeWindow = WATER_WINDOW,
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
        bankAt,
      }),
    [shape, focusX, focusZ, anchorX, anchorZ, tessellation, bankAt],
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
        chop: !fixDisabled('waterchop'),
      }),
    [capacity, dayColor, nightColor, shallowColor, foamColor],
  )

  useEffect(() => {
    // Sparkle is a fast, small, bright flicker; keep it gentle for anyone who
    // has asked for reduced motion. Read once, like the other flicker sites.
    material.uniforms.uSparkle.value = strobesAllowed() ? 1 : 0.3
  }, [material])

  useEffect(() => () => material.dispose(), [material])

  /**
   * The horizon sea: one big quad under the water mesh, shaded by a
   * reflector-free copy of this shader whose uniforms ARE this material's
   * (shared objects, so nothing is copied per frame). Its corners carry an
   * aShore of HORIZON_SHORE, which the vertex shader reads as "no swell
   * here"; the sea bands, whitecaps, colour and sky are all per pixel, so it
   * reads exactly like the open water it meets. Replaces Terrain's plain
   * plane, so the draw count is unchanged.
   */
  const horizonSea = useMemo(() => {
    if (!horizon) return null
    const box = built.geometry.boundingBox
    if (!box) return null
    const cx = (box.min.x + box.max.x) / 2
    const cz = (box.min.z + box.max.z) / 2
    const half = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 4
    const geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new BufferAttribute(
        new Float32Array([
          cx - half, 0, cz - half,
          cx + half, 0, cz - half,
          cx + half, 0, cz + half,
          cx - half, 0, cz + half,
        ]),
        3,
      ),
    )
    geometry.setAttribute('aShore', new BufferAttribute(new Float32Array(4).fill(HORIZON_SHORE), 1))
    geometry.setIndex([0, 2, 1, 0, 3, 2])
    geometry.computeBoundingSphere()
    const mat = createWaterMaterial({
      reflectorCapacity: 0,
      dayColor,
      nightColor,
      shallowColor,
      foamColor,
      chop: false,
      // Under the see-through window it shades as a silt bed, not open sea
      // with whitecaps (which read as a bright white patch through it).
      floor: seamsFixed,
    })
    // Everything but the window: the horizon is the murky floor seen
    // through the see-through patch, so it must not open a hole there too.
    for (const key of Object.keys(mat.uniforms)) {
      if (key !== 'uWindow' && key !== 'uSeeWindow' && material.uniforms[key]) mat.uniforms[key] = material.uniforms[key]
    }
    if (seamsFixed) mat.uniforms.uSeeWindow = material.uniforms.uWindow
    // Loses to the land fill wherever they overlap at grazing angles, exactly
    // as Terrain's plane did (the largest push in `city/terrainOffsets`).
    mat.polygonOffset = true
    mat.polygonOffsetFactor = TERRAIN_OFFSETS.horizon[0]
    mat.polygonOffsetUnits = TERRAIN_OFFSETS.horizon[1]
    mat.name = 'canary-horizon-sea'
    return { geometry, material: mat }
  }, [horizon, built, material, dayColor, nightColor, shallowColor, foamColor])

  /**
   * The see-through patch: a ringed disc over the window, so it carries the
   * same swell as the water round it (aShore measured to the same banks),
   * shaded by the see-through variant of this shader with this material's
   * uniforms. One extra draw call, transparent, after the fish.
   */
  const windowX = seeWindow?.x
  const windowZ = seeWindow?.z
  const windowR = seeWindow?.r ?? 0
  const windowMaxZ = seeWindow?.maxZ ?? 1e9
  const patch = useMemo(() => {
    if (windowX === undefined || windowZ === undefined || !(windowR > 0)) return null
    const built2 = windowPatch(
      { x: windowX, z: windowZ, r: windowR, maxZ: windowMaxZ },
      (x, z) => distanceToShore(built.banks, x, z),
    )
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(built2.positions, 3))
    geometry.setAttribute('aShore', new BufferAttribute(built2.shore, 1))
    geometry.setIndex(built2.index)
    geometry.computeBoundingSphere()
    if (geometry.boundingSphere) geometry.boundingSphere.radius += 1
    const mat = createWaterMaterial({
      reflectorCapacity: capacity,
      dayColor,
      nightColor,
      shallowColor,
      foamColor,
      chop: !fixDisabled('waterchop'),
      seeThrough: 0.42,
    })
    for (const key of Object.keys(mat.uniforms)) {
      if (key !== 'uWindow' && key !== 'uSeeWindow' && material.uniforms[key]) mat.uniforms[key] = material.uniforms[key]
    }
    // Feathered to opaque at its edge, where it meets the opaque water.
    if (seamsFixed) mat.uniforms.uSeeWindow = material.uniforms.uWindow
    mat.name = 'canary-water-window'
    return { geometry, material: mat }
  }, [windowX, windowZ, windowR, windowMaxZ, built, material, capacity, dayColor, nightColor, shallowColor, foamColor])

  useEffect(() => {
    const w = material.uniforms.uWindow.value as Vector3
    if (patch && windowX !== undefined && windowZ !== undefined) w.set(windowX, windowZ, windowR)
    else w.set(0, 0, 0)
    material.uniforms.uWindowMaxZ.value = windowMaxZ
  }, [material, patch, windowX, windowZ, windowR, windowMaxZ])

  useEffect(
    () => () => {
      patch?.geometry.dispose()
      patch?.material.dispose()
    },
    [patch],
  )

  useEffect(
    () => () => {
      horizonSea?.geometry.dispose()
      horizonSea?.material.dispose()
    },
    [horizonSea],
  )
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
      banks: built.banks,
      sea,
    }),
    // Built once; every field is refreshed in useFrame below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  useEffect(() => {
    datum.level = level
    datum.shape = shape
    datum.banks = built.banks
    datum.shoreDamp = scale.damp
    datum.timeOffset = waterTimeOffset(seed)
    publishWaterDatum(datum)
    return () => clearWaterDatum()
  }, [datum, level, shape, built.banks, scale.damp, seed])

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
      keyLight: null as DirectionalLight | null,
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
    u.uSea.value = sea
    datum.sea = sea

    // Everything that floats, moors or passes under the bridge reads this.
    // One object, mutated: it is written every frame and allocating here would
    // hand the collector sixty objects a second for nothing.
    datum.level = level
    datum.amplitude = live
    datum.timeOffset = waterTimeOffset(seed)
    datum.shoreDamp = scale.damp
    datum.shape = shape
    datum.banks = built.banks
    publishWaterDatum(datum)

    // The sky the water mirrors. A `skyColor` prop wins; otherwise the scene's
    // own background and fog, so the sunset look's orange sky lands on the
    // waves instead of a stock blue -- and the old day/night blend only when
    // the scene has neither.
    const horizon = u.uHorizonColor.value as Color
    const background = state.scene.background as Color | null
    const fog = state.scene.fog
    if (skyColor) scratch.sky.set(skyColor)
    else if (background && (background as Color).isColor) scratch.sky.copy(background)
    else scratch.sky.copy(scratch.day).lerp(scratch.night, n)
    ;(u.uSkyColor.value as Color).copy(scratch.sky)
    if (!skyColor && fog) horizon.copy(fog.color)
    else horizon.copy(scratch.sky)
    // Sea under haze, not a pool: the water mirrors a GREYED sky. A clear
    // blue sky reflected at full saturation is exactly the swimming-pool look.
    greyTowards(u.uSkyColor.value as Color, SKY_GREY)
    greyTowards(horizon, SKY_GREY)

    // The key light, for the glint. Found once; looked for again only if it
    // has left the scene.
    let key = scratch.keyLight
    if (key === null || key.parent === null) {
      key = findKeyLight(state.scene)
      scratch.keyLight = key
    }
    const sunDir = u.uSunDir.value as Vector3
    const sunColor = u.uSunColor.value as Color
    if (key) {
      sunDir.copy(key.position).sub(key.target.position)
      const len = sunDir.length()
      if (len > 1e-6) sunDir.multiplyScalar(1 / len)
      // Fade out as it sets, so a sun under the horizon leaves no glint.
      const up = clamp((sunDir.y + 0.02) / 0.08, 0, 1)
      sunColor
        .copy(key.color)
        .multiplyScalar(key.intensity * up * (GLINT_DAY + (GLINT_NIGHT - GLINT_DAY) * n))
      if (sunDir.y < 0.02) {
        sunDir.y = 0.02
        sunDir.normalize()
      }
    } else {
      sunColor.setRGB(0, 0, 0)
    }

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
    <>
      <mesh
        name="backwaters"
        position-y={level}
        geometry={built.geometry}
        material={material}
        frustumCulled
        receiveShadow={false}
        castShadow={false}
      />
      {patch && (
        <mesh
          name="water-window"
          position-y={level}
          geometry={patch.geometry}
          material={patch.material}
          renderOrder={2}
          receiveShadow={false}
          castShadow={false}
        />
      )}
      {horizonSea && (
        <mesh
          name="horizon-sea"
          // Under the water mesh's deepest trough, so the real water always
          // wins where both exist: troughs reach about -0.4 m.
          position-y={level - 0.6}
          geometry={horizonSea.geometry}
          material={horizonSea.material}
          renderOrder={3}
          receiveShadow={false}
          castShadow={false}
        />
      )}
    </>
  )
}
