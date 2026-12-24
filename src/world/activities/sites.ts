/**
 * Where the two activities are, in world metres (the frame `localPose` and the
 * player solver use). Plain data with no three.js, so the navigation module
 * can read the wish box's footprint without pulling in a renderer.
 *
 * THE WISH BOX IS ON THE SOUTH BANK, NOT THE ISLAND. The Pappanji stands on the
 * soil island in his bay at `ISLAND_CENTRE` (world (-70, -178), grid E7), and
 * the island is left inside the water ring on purpose (see Scene.tsx): nobody
 * walks onto it. The box stands on the Tree Side bank, z ~ -141.6, facing the
 * figure across the canal, 3 m east of his axis so it does not stand in the
 * middle of the view, its slot facing the fire. Its x is read off the island,
 * so it follows him: it was at x = -21 while he stood at x = -24, and moved
 * with him to E7 on 2026-12-24. The Pappanji photo spot keeps 12 m east of it.
 */

import { ISLAND_CENTRE, RAIN_TREE as TREE } from '../marine/composition'

/** The rain tree's trunk; the prompt shows anywhere under most of the crown. */
export const TREE_SPOT = { x: TREE[0], z: TREE[1], radius: 26 } as const

/** The wish box. `yaw` turns its front (local +z) towards the effigy. */
const WISH_BOX_X = ISLAND_CENTRE[0] + 3
const WISH_BOX_Z = -141.6

export const WISH_BOX = {
  x: WISH_BOX_X,
  z: WISH_BOX_Z,
  /** Front faces north-ish, across the water to the figure on his island. */
  yaw: Math.atan2(ISLAND_CENTRE[0] - WISH_BOX_X, ISLAND_CENTRE[1] - WISH_BOX_Z),
  /** Footprint half-sizes, metres: width along local x, depth along local z. */
  halfWidth: 0.48,
  halfDepth: 0.36,
  /** Where the prompt shows. */
  radius: 3.4,
} as const

/** Where the burning slips fly to: into the fire at the figure's knees. */
export const EFFIGY_TARGET = { x: ISLAND_CENTRE[0], z: ISLAND_CENTRE[1] } as const

export type ActivitySolid = {
  kind: 'box'
  tag: 'stall'
  x: number
  z: number
  hu: number
  hv: number
  cu: number
  su: number
}

/**
 * The wish box as a solid, in `festivalSolids`' box convention: local +u is
 * world (cos yaw, -sin yaw) for a model built facing +z, which is how the box
 * is built. Tagged 'stall' — wood with a person's things in it.
 */
export function activitySolids(): ActivitySolid[] {
  return [
    {
      kind: 'box',
      tag: 'stall',
      x: WISH_BOX.x,
      z: WISH_BOX.z,
      hu: WISH_BOX.halfWidth + 0.05,
      hv: WISH_BOX.halfDepth + 0.05,
      cu: Math.cos(WISH_BOX.yaw),
      su: -Math.sin(WISH_BOX.yaw),
    },
  ]
}
