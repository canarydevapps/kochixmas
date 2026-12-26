/**
 * The boat trips' one live instance: the ride-aware nav the scene hands the
 * controller, on the shared world clock, plus the few helpers the scene and
 * the prompt read. Everything here is a thin layer over the pure modules.
 */

import { tickTripClock, tripClock } from './frameClock'
import type { PlayerNav } from '../../navigation/playerNav'
import { landingHeightAt } from './landingSite'
import { createRideNav, type RideNav } from './ride'
import { areaAt, deckWorldY, toLocal, toWorld, TRIP_BOATS, type TripPose } from './tripBoats'

/**
 * The shared world clock, seconds, LATCHED once per frame (`./frameClock`):
 * every player reads the same boats off it, and everything in one frame (the
 * hull, the rider, the lens) reads the same boat pose.
 */
export { tickTripClock, tripClock }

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

/* ------------------------------------------- remote riders, smoothed --- */

/**
 * How far behind the shared clock another player is drawn, seconds: the
 * room's interpolation buffer (110-260 ms, `net/interpolation`) plus a
 * typical one-way trip. A guess, and only needs to be roughly right: see below.
 */
const REMOTE_LAG = 0.18
/** Per second: how quickly a remote rider's deck point follows their reports. */
const REMOTE_FOLLOW = 6

type RemoteRide = { boat: number; lx: number; lz: number; frame: number }
const remoteRides = new Map<string, RemoteRide>()
const nowPoses: TripPose[] = TRIP_BOATS.map(() => ({ x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }))
const pastPoses: TripPose[] = TRIP_BOATS.map(() => ({ x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }))
const lp = { x: 0, z: 0 }
const wp = { x: 0, z: 0 }
let remoteFrame = 0
let remoteAt = Number.NaN

/**
 * OTHER PLAYERS RIDING A BOAT, drawn ON her deck. A remote body is drawn a
 * fifth of a second in the past from 10 Hz reports, interpolated in WORLD
 * space -- on a deck doing 10 m/s that put them up to 2 m astern of where
 * they stood, and shuffling as each report landed. So a remote player found
 * on a deck (at the boat's pose `REMOTE_LAG` ago, when the report was true)
 * is held by their DECK point, eased so the reports' jitter does not show,
 * and drawn at that point on the boat as she is drawn NOW. Walking about the
 * deck still shows; the boat's own motion is exact. Rewrites `views` in place.
 */
export function settleRemoteRiders(views: readonly { id: string; x: number; z: number }[], count: number, dt: number): void {
  const now = tripClock()
  remoteFrame += 1
  if (now !== remoteAt) {
    for (let i = 0; i < TRIP_BOATS.length; i += 1) {
      TRIP_BOATS[i].poseAt(now, nowPoses[i])
      TRIP_BOATS[i].poseAt(now - REMOTE_LAG, pastPoses[i])
    }
    remoteAt = now
  }
  const follow = Math.min(1, Math.max(0, dt) * REMOTE_FOLLOW)
  for (let v = 0; v < count; v += 1) {
    const view = views[v] as { id: string; x: number; z: number }
    let found = -1
    for (let i = 0; i < TRIP_BOATS.length; i += 1) {
      const p = pastPoses[i]
      const dx = view.x - p.x
      const dz = view.z - p.z
      if (dx * dx + dz * dz > 150) continue
      toLocal(p, view.x, view.z, lp)
      if (areaAt(TRIP_BOATS[i].areas, lp.x, lp.z, 0.8)) {
        found = i
        break
      }
    }
    if (found < 0) {
      remoteRides.delete(view.id)
      continue
    }
    let ride = remoteRides.get(view.id)
    if (!ride || ride.boat !== found) {
      ride = { boat: found, lx: lp.x, lz: lp.z, frame: remoteFrame }
      remoteRides.set(view.id, ride)
    } else {
      ride.lx += (lp.x - ride.lx) * follow
      ride.lz += (lp.z - ride.lz) * follow
    }
    ride.frame = remoteFrame
    toWorld(nowPoses[found], ride.lx, ride.lz, wp)
    view.x = wp.x
    view.z = wp.z
  }
  // Forget riders no longer drawn.
  if (remoteFrame % 120 === 0) for (const [id, r] of remoteRides) if (remoteFrame - r.frame > 60) remoteRides.delete(id)
}
