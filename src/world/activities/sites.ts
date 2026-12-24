/**
 * Where the two activities are, in world metres (the frame `localPose` and the
 * player solver use). Plain data with no three.js, so the navigation module
 * can read the wish box's footprint without pulling in a renderer.
 *
 * THE WISH BOX IS ON THE SOUTH BANK, NOT THE ISLAND. The Pappanji stands on the
 * soil island in the canal at about (-16, -162.5), and the island is left inside
 * the water ring on purpose (see Scene.tsx): nobody walks onto it. The nearest
 * ground a player can stand on is the south bank, z ~ -142.5, which faces the
 * figure straight across about 20 m of water and is where the crowd watches the
 * burn from. Measured with `canStand` on 2026-12-24: the strip from x = -60 to
 * x = 37 is open there. The box sits on it, a little west of the figure's axis
 * so it does not stand in the middle of the view, its slot facing the fire.
 */

import { ISLAND_CENTRE, RAIN_TREE as TREE } from '../marine/composition'

/** The rain tree's trunk; the prompt shows anywhere under most of the crown. */
export const TREE_SPOT = { x: TREE[0], z: TREE[1], radius: 26 } as const

/** The wish box. `yaw` turns its front (local +z) towards the effigy. */
export const WISH_BOX = {
  x: -21,
  z: -141.6,
  /** Front faces north-ish, across the water to the figure on his island. */
  yaw: Math.atan2(ISLAND_CENTRE[0] - -21, ISLAND_CENTRE[1] - -141.6),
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
