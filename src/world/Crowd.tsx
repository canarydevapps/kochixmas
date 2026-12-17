/**
 * The waterfront crowd.
 *
 * The old implementation here was two instanced capsules with spheres on top,
 * which the client rightly said read as "cans": no shoulders, no limbs, no
 * gait. It has been replaced wholesale by `./crowd`, which builds proper
 * human proportions out of primitives and animates them through one
 * InstancedMesh per body part.
 *
 * This file stays as a thin re-export so `Scene.tsx` can keep rendering
 * `<Crowd />` with no props. Every prop is optional; the defaults give a full
 * night-time crowd of 200 gathered round the rain tree. To make the crowd
 * thicken as midnight approaches, and to let the phone screens and sparklers
 * go dark by day, pass the scene's own values:
 *
 *   <Crowd night={daylight.nightFactor} density={intensity} />
 */

// NOTE: the path must be './crowd/index', not './crowd'. This file is
// Crowd.tsx and the implementation lives in crowd/, so on a case-insensitive
// filesystem './crowd' resolves back to Crowd.tsx itself — a module that
// imports itself, which fails to compile rather than failing loudly at runtime.
export { Crowd, default } from './crowd/index'
export type { CrowdProps } from './crowd/index'
