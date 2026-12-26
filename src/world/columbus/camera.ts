/**
 * The Columbus ride in the WALKING camera's collision table (the ride view
 * has its own clamp, `nav.columbusLens`). Pure numbers, world metres.
 *
 *   - the swing: the whole volume the boat sweeps, an oriented prism from the
 *     ground to over the bow's highest reach. Nobody walks in it (it is
 *     behind the fence and the gate rail), so walling off its air costs
 *     nothing, and a lens backed toward the boat from the platform stops
 *     short of the hull instead of going into it;
 *   - each A-frame leg, as four short prisms up its slope;
 *   - the bearing housings and the axle;
 *   - the platform's deck (a lens never dips into it from the grass) and its
 *     railings, which stand on the deck, not the ground.
 *
 * The fence, the stair and ramp walls come in with the festival solids.
 */

import type { CameraPrism, ObstacleSet } from '../avatar/camera/obstacles'
import {
  AXLE_HALF,
  AXLE_R,
  AXLE_Y,
  DECK_Y,
  FOOTINGS,
  GATE_RAIL_V,
  LEG_W,
  PLATFORM,
  RAIL_H,
  SWING_BOX,
  TOWER_TOP_V,
  U_DIR,
  legAt,
  toWorld,
} from './site'

function prism(label: string, u0: number, u1: number, v0: number, v1: number, bottom: number, top: number, clearance: number): CameraPrism {
  const [x, z] = toWorld((u0 + u1) / 2, (v0 + v1) / 2)
  return {
    x,
    z,
    hu: (u1 - u0) / 2 + clearance,
    hv: (v1 - v0) / 2 + clearance,
    cu: U_DIR[0],
    su: U_DIR[1],
    bottom,
    top: top + clearance,
    label,
  }
}

export function columbusCameraObstacles(clearance = 0.2): ObstacleSet {
  const prisms: CameraPrism[] = []
  prisms.push(prism('columbus-swing', -SWING_BOX.hu, SWING_BOX.hu, -SWING_BOX.hv, SWING_BOX.hv, 0, SWING_BOX.top, clearance))
  for (let k = 0; k < FOOTINGS.length; k += 1) {
    const bands = 4
    for (let b = 0; b < bands; b += 1) {
      const y0 = (b * AXLE_Y) / bands
      const y1 = ((b + 1) * AXLE_Y) / bands
      const [ua, va] = legAt(k, y0)
      const [ub, vb] = legAt(k, y1)
      const r = LEG_W / 2 + 0.05
      prisms.push(prism(`columbus-leg-${k}-${b}`, Math.min(ua, ub) - r, Math.max(ua, ub) + r, Math.min(va, vb) - r, Math.max(va, vb) + r, y0, y1, clearance))
    }
  }
  for (const sv of [1, -1]) {
    prisms.push(prism(`columbus-bearing-${sv}`, -0.6, 0.6, sv * TOWER_TOP_V - 0.4, sv * TOWER_TOP_V + 0.4, AXLE_Y - 0.6, AXLE_Y + 0.7, clearance))
  }
  prisms.push(prism('columbus-axle', -AXLE_R, AXLE_R, -AXLE_HALF, AXLE_HALF, AXLE_Y - AXLE_R, AXLE_Y + AXLE_R, clearance))
  prisms.push(prism('columbus-deck', PLATFORM.u0, PLATFORM.u1, PLATFORM.v0, PLATFORM.v1, 0, DECK_Y, 0.05))
  prisms.push(prism('columbus-gate-rail', PLATFORM.u0, PLATFORM.u1, GATE_RAIL_V - 0.05, GATE_RAIL_V + 0.05, DECK_Y, DECK_Y + RAIL_H, 0.1))
  return { boxes: [], cylinders: [], prisms }
}
