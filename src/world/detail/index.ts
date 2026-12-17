/**
 * Ground-level detail: what the world needs in order to hold up when it is
 * seen from 1.7 m instead of from the air.
 *
 * Three pieces, in increasing cost:
 *   groundShader   per-pixel surface variation on the terrain's own fills.
 *                  Zero triangles, zero draw calls.
 *   transitions    the seams -- lawn to paving, ground to water. One draw call.
 *   scatter        grass tufts and litter. Two draw calls, no per-frame CPU.
 * All three read one baked field, `groundField`, so they always agree with
 * each other about where the dirt, the water and the footpaths are.
 */

export { default as GroundDetail } from './GroundDetail'
export type { GroundDetailProps } from './GroundDetail'
export {
  FIELD_CENTRE,
  FIELD_HALF,
  FIELD_SIZE,
  VELI_TO_WORLD,
  bakeGroundField,
  groundField,
  sampleField,
} from './groundField'
export type { GroundFieldData, Vec2 } from './groundField'
export { createGroundMaterial } from './groundShader'
export type { GroundKind, GroundMaterial } from './groundShader'
export { buildShoreBand, buildVerge, linearRgb, mergeBands } from './transitions'
export type { Band } from './transitions'
export {
  TUFT_FADE,
  TUFT_GRID,
  TUFT_SPAN,
  buildLitterGeometry,
  buildLitterInstances,
  buildTuftGeometry,
  buildTuftInstances,
  createScatterMaterial,
  toInstanced,
} from './scatter'
export type { ScatterMaterial, ScatterOptions } from './scatter'
