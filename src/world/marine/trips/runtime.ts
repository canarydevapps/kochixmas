/**
 * The boat trips' one live instance: the ride-aware nav the scene hands the
 * controller, on the shared world clock, plus the few helpers the scene and
 * the prompt read. Everything here is a thin layer over the pure modules.
 */

import { serverNow } from '../../../net/serverClock'
import type { PlayerNav } from '../../navigation/playerNav'
import { landingHeightAt } from './landingSite'
import { createRideNav, type RideNav } from './ride'
import { areaAt, deckWorldY, toLocal, TRIP_BOATS, type TripPose } from './tripBoats'

/** The shared world clock, seconds. Every player reads the same boats off it. */
export function tripClock(): number {
  return serverNow() / 1000
}

let instance: RideNav | null = null
let instanceBase: PlayerNav | null = null

/**
 * Wrap the player's nav so the player can ride the trip boats. Idempotent for
 * one base nav, so a remount keeps the ride (and the player on the boat).
 */
export function withBoatRides(base: PlayerNav): RideNav {
  if (!instance || instanceBase !== base) {
    instance = createRideNav(base, tripClock)
    instanceBase = base
  }
  return instance
}

/** The live ride nav, or null before the scene made one. */
export function activeRideNav(): RideNav | null {
  return instance
}

/* -------------------------------------------------- remote players --- */

const poses: TripPose[] = TRIP_BOATS.map(() => ({ x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }))
let posesAt = -1
const local = { x: 0, z: 0 }

/**
 * Height to stand ANOTHER player at: on a trip boat's deck if they are on one
 * (the wire carries only x/z, so the deck height is found here, from the same
 * clock the boats run on), on the landing, else the promenade's 0.
 *
 * The deck test is padded 1 m because a remote body is drawn a tenth of a
 * second or two behind its sender (interpolation), which on a moving boat
 * puts it up to a metre astern of where it stands.
 */
export function remoteGroundHeight(x: number, z: number): number {
  const now = tripClock()
  if (Math.abs(now - posesAt) > 0.004) {
    for (let i = 0; i < TRIP_BOATS.length; i += 1) TRIP_BOATS[i].poseAt(now, poses[i])
    posesAt = now
  }
  for (let i = 0; i < TRIP_BOATS.length; i += 1) {
    const p = poses[i]
    const dx = x - p.x
    const dz = z - p.z
    if (dx * dx + dz * dz > 120) continue
    toLocal(p, x, z, local)
    const boat = TRIP_BOATS[i]
    const area = areaAt(boat.areas, local.x, local.z, 1)
    // On the deck as it is drawn: heaving and rolling with the swell.
    if (area) return deckWorldY(area) + (boat.deckLift ? boat.deckLift(local.x, local.z) : 0)
  }
  return landingHeightAt(x, z) ?? 0
}
