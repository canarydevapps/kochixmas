/**
 * The Veli Ground crowd.
 *
 * The original implementation here was two instanced capsules with spheres on
 * top, which the client rightly said read as "cans": no shoulders, no limbs, no
 * gait. It has been replaced wholesale by `./crowd`, which builds proper human
 * proportions out of primitives and animates them through one InstancedMesh per
 * body part.
 *
 * This file stays as a thin re-export so `Scene.tsx` can render `<Crowd />`
 * with no props. Every prop is optional, but TWO are worth passing, because the
 * defaults are stills rather than a clock:
 *
 *   <Crowd night={daylight.nightFactor} phase={phase} density={1} />
 *
 * `phase` is the important one: it is what fills the dance floor in front of
 * the DJ (from the DJ module's own `suggestedCrowdCount`) and what empties the
 * children's park. `night` lets the phone screens and sparkler tips go dark by
 * day. Pass `beat` as well — the same BeatClock `VeliDj` was given — and the
 * floor bounces on exactly the kick the lights flash on.
 *
 * MOUNT WITH NO TRANSFORM. Agents are positioned in surveyed world metres so
 * their distance to the camera is meaningful; a positioned group would move the
 * bodies but not the LOD arithmetic, and the crowd would silently vanish. Move
 * the arrangement with `center` instead.
 */

// NOTE: the path must be './crowd/index', not './crowd'. This file is
// Crowd.tsx and the implementation lives in crowd/, so on a case-insensitive
// filesystem './crowd' resolves back to Crowd.tsx itself — a module that
// imports itself, which fails to compile rather than failing loudly at runtime.
export { Crowd, default } from './crowd/index'
export type { CrowdProps } from './crowd/index'
