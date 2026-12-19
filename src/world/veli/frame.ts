/**
 * The Veli cluster's offset onto the composed site, in ONE place.
 *
 * The park, the DJ rig, the maidan, the stalls, the main stage and the
 * Pappanji are all authored in the old Fort Kochi survey frame (origin Parade
 * Ground, +x east, +z south), and `Scene.tsx` carries the whole cluster onto
 * the Marine Drive site with a single group offset. Anything that needs to
 * reason about those modules in WORLD metres has to apply the same offset.
 *
 * It is the difference between two published facts and nothing else:
 *
 *   `marine/composition.TREE`  the rain tree's world position
 *   `veli/park/site.TREE`      the same tree, surveyed, in the Veli frame
 *
 * so it cannot drift from the scene's own mount as long as both read these two.
 *
 * WHY THIS FILE EXISTS. That expression was written out FIVE times — in
 * `Scene.tsx` (`VELI_TO_MARINE`), `navigation/festivalSolids.ts`, `audio/site.ts`,
 * `detail/groundField.ts` and `veli/dj/danceZone.ts` — each with a comment
 * explaining that it was recomputed rather than copied. Recomputing from the
 * same sources is genuinely safe, which is why none of them was a bug; but a
 * sixth reader (`city/extent.ts`, which decides how much land exists) is a
 * sixth place to get the sign wrong, and a wrong sign there moves the EDGE OF
 * THE WORLD rather than one prop. `festivalSolids` now reads this module;
 * the rest are left alone only because four other agents hold them.
 *
 * FRAME: both numbers are metres; add to go Veli -> world, subtract to come back.
 */

import { TREE as TREE_WORLD } from '../marine/composition'
import { TREE as TREE_VELI } from './park/site'

export type Vec2 = readonly [number, number]

/** Veli survey metres -> world metres, as an offset to add. */
export const VELI_TO_WORLD: Vec2 = [TREE_WORLD[0] - TREE_VELI.x, TREE_WORLD[1] - TREE_VELI.z]

/** A point in the Veli survey frame, in world metres. */
export function veliToWorld(x: number, z: number): Vec2 {
  return [x + VELI_TO_WORLD[0], z + VELI_TO_WORLD[1]]
}

/** A point in world metres, in the Veli survey frame. The exact inverse. */
export function worldToVeli(x: number, z: number): Vec2 {
  return [x - VELI_TO_WORLD[0], z - VELI_TO_WORLD[1]]
}
