/**
 * THE FERRY IN THE WALKING CAMERA'S COLLISION TABLE.
 *
 * The ferry is drawn as an instanced mesh, which the controller's scene ray
 * skips, and she moves, so the fixed obstacle table cannot hold her. Stepping
 * off at the Pappanji landing turns the player to face up the pier, which put
 * the lens behind them: inside her cabin, looking out past a window post.
 *
 * Two upright blocks, the cabin and the wheelhouse ahead of it, follow her on
 * the shared clock. The low open decks are left out, so the lens still hangs
 * over the side deck. (Aboard, the view is a chase with no obstacles at all.)
 *
 * Pure numbers: no three.js, no React, nothing allocated per frame.
 */

import type { CameraPrism } from '../../avatar/camera/obstacles'
import { FERRY_BLOCKS } from './ferryModel'
import { ferryAt, FERRY_COUNT, makeFerryStates } from './ferryTimetable'
import { WM_WATER_Y } from './waterMetroSite'

type Movable = { -readonly [K in keyof CameraPrism]: CameraPrism[K] }

/** Kept clear of the walls by this much: the eaves, and her heave and roll. */
const CLEARANCE = 0.15

const states = makeFerryStates()
const prisms: Movable[][] = Array.from({ length: FERRY_COUNT }, (_, i) =>
  FERRY_BLOCKS.map((b, k) => ({
    x: 0,
    z: 0,
    hu: b.half + CLEARANCE,
    hv: (b.z1 - b.z0) / 2 + CLEARANCE,
    cu: 1,
    su: 0,
    bottom: WM_WATER_Y + b.bottom,
    top: WM_WATER_Y + b.top + CLEARANCE,
    label: `ferry-${i}-${k}`,
  })),
)

/** Append the blocks of every ferry within `radius` metres of (x, z) at `clock` seconds. */
export function pushFerryObstacles(clock: number, x: number, z: number, radius: number, out: CameraPrism[]): void {
  for (let i = 0; i < FERRY_COUNT; i += 1) {
    const s = ferryAt(i, clock, states[i])
    if (Math.hypot(s.x - x, s.z - z) > radius + 12) continue
    const c = Math.cos(s.yaw)
    const n = Math.sin(s.yaw)
    for (let k = 0; k < FERRY_BLOCKS.length; k += 1) {
      const b = FERRY_BLOCKS[k]
      const p = prisms[i][k]
      const mid = (b.z0 + b.z1) / 2
      // Boat-local +x is (cos, -sin) in the world, +z is (sin, cos).
      p.x = s.x + mid * n
      p.z = s.z + mid * c
      p.cu = c
      p.su = -n
      out.push(p)
    }
  }
}
