/**
 * The Marine Drive backwaters.
 *
 * One mesh, one shader, one draw call, no three.js lights. The water shape is
 * data: pass `shape` (the surveyed `BACKWATERS` polygon is the default) and
 * `reflectors` -- the shore lamps, bridge arch and boat lanterns whose
 * reflections are the thing that makes it read as water after dark.
 *
 * ```tsx
 * <Backwaters
 *   night={daylight.nightFactor}
 *   skyColor={`#${daylight.skyColor.getHexString()}`}
 *   reflectors={shoreLights}
 * />
 * ```
 *
 * The boats agent wants `waterHeightAt` and `waterSlopeAt`:
 *
 * ```ts
 * const amp = waterAmplitudeFor(night)
 * const y = waterHeightAt(x, z, elapsed, amp)
 * const [dx, dz] = waterSlopeAt(x, z, elapsed, amp)
 * // roll about z from dx, pitch about x from dz:
 * boat.rotation.z = -Math.atan(dx)
 * boat.rotation.x = Math.atan(dz)
 * ```
 *
 * Use the same `elapsed` the Scene gives everyone; add `waterTimeOffset(seed)`
 * only if the surface was given a non-zero `seed`.
 */

export { default as Backwaters, type BackwatersProps } from './Backwaters'

export {
  DEFAULT_TESSELLATION,
  MAX_WAVE_HEIGHT,
  MAX_WAVE_SLOPE,
  MAX_SEA_HEIGHT,
  SEA_SWELLS,
  seaExposure,
  seaHeightAt,
  seaSlopeAt,
  SHORE_DAMP_DISTANCE,
  SWELLS,
  WATER_COLORS,
  buildWaterGeometry,
  createWaterMaterial,
  distanceToSegment,
  distanceToShore,
  reflectorCapacityFor,
  shoreDamping,
  waterAmplitudeFor,
  waterGlsl,
  waterHeightAt,
  waterSlopeAt,
  waterTimeOffset,
  shoreSegments,
  type BankTest,
  type Swell,
  type Tessellation,
  type Vec2,
  type WaterGeometryOptions,
  type WaterGeometryResult,
  type WaterMaterialOptions,
} from './waterSurface'

export {
  MAX_REFLECTORS,
  packReflectors,
  pickReflectors,
  reflectionsGlsl,
  selectReflectors,
  type PackedReflectors,
  type Reflector,
} from './reflections'

export { waterDetailGlsl } from './waterSurface'

/**
 * The live water datum and the reflector pool -- how the marine modules, which
 * the scene mounts as flat siblings, agree on where the water surface is and
 * which lights it reflects. Read `datum.ts` before using any of it; a
 * module-level registry wants its reasons stated, and they are stated there.
 */
export {
  clearWaterDatum,
  distanceToBank,
  eachReflector,
  lowestObstruction,
  pointOnWater,
  publishObstruction,
  publishWaterDatum,
  reflectorCount,
  registerReflectors,
  releaseObstruction,
  releaseReflectors,
  surfaceHeightAt,
  seaSwellAt,
  surfaceSlopeAt,
  waterDatum,
  type Obstruction,
  type WaterDatum,
} from './datum'
