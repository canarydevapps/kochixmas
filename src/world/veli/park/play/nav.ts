/**
 * PLAYING IN THE PARK: the body on its slot, the lens on the ride, and how
 * everyone else's riders are drawn.
 *
 * `withParkPlay(base)` wraps the player's nav the way `flashtower/nav.ts`
 * does:
 *
 *   carry()     playing, holds the body on its slot's anchor (inside the
 *               piece's collider, so nobody else stands there) and steps the
 *               30 s timer; consumes the store's board / leave hand-offs (onto
 *               the anchor / down at the slot's walkable exit beside the piece).
 *   groundAt()  playing, the anchor's ground, standable.
 *   move()      playing, nowhere: the ride moves the figure, not the feet.
 *   rideView()  playing, a chase view orbiting the piece from a few metres
 *               back, pitched down so the lens clears the frames and bars.
 *
 * The figure itself is drawn by `parkBodyPose` (yours) and `parkRemotePose`
 * (others, recognised by standing on an anchor of a slot the room says they
 * hold), both from `rideMotion.ridePose` on the shared clock.
 */

import type { PoseOverride } from '../../../people/realPlayer'
import { createGroundSample, type GroundSample, type PlayerNav } from '../../../navigation/playerNav'
import { serverNow } from '../../../../net/serverClock'
import { createRidePose, ridePose } from './rideMotion'
import { PLAY_SLOTS, headingToward, slotAtPoint } from './slots'
import { SELF, parkSlots, ride, rideLost, slotHeld, stepParkPlay } from './store'

/** If the body is found this far from its anchor, something else moved it: the go ends. */
const LOST_RIDE = 3
/** Body radius the exit is checked for. */
const BODY_RADIUS = 0.35

type NavState = { slot: number; event: 'boarded' | 'left' | null; leftHeading: number }
const state: NavState = { slot: -1, event: null, leftHeading: Number.NaN }

/** True while the local body is on a park slot. Read by the controller. */
export function parkBodySeated(): boolean {
  return state.slot >= 0
}

/** The slot the body is on, or -1. */
export function parkBodySlot(): number {
  return state.slot
}

const bodyPose = createRidePose()

/** The local body's ride pose this frame (a figure `heightM` tall), or null when not playing. */
export function parkBodyPose(heightM: number): PoseOverride | null {
  if (state.slot < 0) return null
  return ridePose(PLAY_SLOTS[state.slot], serverNow(), ride.startMs, heightM, bodyPose)
}

/**
 * Another player at (x, z): on a slot the room says they hold, their ride
 * pose. Writes `out` and returns true; false for anyone just standing about.
 */
export function parkRemotePose(x: number, z: number, heightM: number, out: PoseOverride): boolean {
  const i = slotAtPoint(x, z)
  if (i < 0) return false
  const now = serverNow()
  const s = parkSlots()[i]
  if (s.holder === null || s.holder === SELF || !slotHeld(i, now)) return false
  ridePose(PLAY_SLOTS[i], now, s.n, heightM, out)
  return true
}

/** For tests: forget the body's slot. */
export function resetParkNav(): void {
  state.slot = -1
  state.event = null
}

export function withParkPlay(base: PlayerNav): PlayerNav {
  state.slot = -1
  state.event = null

  const exitScratch = { x: 0, z: 0 }

  function putDown(i: number, out: { x: number; z: number }): void {
    const slot = PLAY_SLOTS[i]
    out.x = slot.exit[0]
    out.z = slot.exit[1]
    if (!base.canStand(out.x, out.z, BODY_RADIUS) && base.recover(out.x, out.z, BODY_RADIUS, exitScratch)) {
      out.x = exitScratch.x
      out.z = exitScratch.z
    }
    state.leftHeading = slot.exitHeading
  }

  const groundScratch: GroundSample = createGroundSample()

  const nav: PlayerNav = {
    get solidCount() {
      return base.solidCount
    },
    get buildMs() {
      return base.buildMs
    },
    get bounds() {
      return base.bounds
    },

    carry(x, z, out) {
      stepParkPlay(serverNow())
      const carried = base.carry ? base.carry(x, z, out) : false
      if (ride.slot >= 0 && (ride.pending === 'board' || (ride.pending === null && state.slot !== ride.slot))) {
        ride.pending = null
        state.slot = ride.slot
        state.event = 'boarded'
        out.x = PLAY_SLOTS[state.slot].anchor[0]
        out.z = PLAY_SLOTS[state.slot].anchor[1]
        return true
      }
      if (ride.pending === 'leave') {
        const i = ride.pendingSlot >= 0 ? ride.pendingSlot : state.slot
        ride.pending = null
        const wasOn = state.slot >= 0
        state.slot = -1
        if (i >= 0 && (wasOn || ride.pendingSlot >= 0)) {
          state.event = 'left'
          putDown(i, out)
          return true
        }
      }
      if (state.slot < 0) return carried
      if (ride.slot !== state.slot) {
        // Ended elsewhere without a hand-off: just let go where we are.
        state.slot = -1
        state.event = 'left'
        return carried
      }
      const anchor = PLAY_SLOTS[state.slot].anchor
      if (Math.hypot(x - anchor[0], z - anchor[1]) > LOST_RIDE) {
        // Teleported (a reset button, a respawn): the go is over, here.
        state.slot = -1
        state.event = null
        rideLost()
        return carried
      }
      out.x = anchor[0]
      out.z = anchor[1]
      return true
    },

    groundAt(x, z, out) {
      base.groundAt(x, z, out)
      if (state.slot >= 0) out.standable = true
      return out
    },

    canStand(x, z, radius) {
      return base.canStand(x, z, radius)
    },

    move(x, z, dx, dz, radius, out) {
      if (state.slot < 0) return base.move(x, z, dx, dz, radius, out)
      const g = base.groundAt(x, z, groundScratch)
      out.y = g.y
      out.surface = g.surface
      out.speedScale = g.speedScale
      out.onBridge = g.onBridge
      out.onJetty = g.onJetty
      out.x = x
      out.z = z
      out.hit = false
      out.nx = 0
      out.nz = 0
      out.tag = null
      out.travelled = 0
      out.blocked = false
      out.recovered = false
      return out
    },

    recover(x, z, radius, out) {
      if (state.slot >= 0) {
        out.x = PLAY_SLOTS[state.slot].anchor[0]
        out.z = PLAY_SLOTS[state.slot].anchor[1]
        return true
      }
      return base.recover(x, z, radius, out)
    },

    solidsNear(x, z, radius) {
      return base.solidsNear(x, z, radius)
    },

    rideView(out) {
      const under = base.rideView ? base.rideView(out) : false
      const event = state.event
      state.event = null
      if (state.slot < 0) {
        if (event === 'left') {
          out.left = true
          out.boarded = false
          out.aboard = false
          out.chase = null
          out.faceHeading = state.leftHeading
          out.turn = 0
          out.lift = 0
          return true
        }
        return under
      }
      const slot = PLAY_SLOTS[state.slot]
      out.aboard = true
      out.boarded = event === 'boarded'
      out.left = false
      out.faceHeading = Number.NaN
      // Looking at the piece from the side the rider gets off on.
      out.homeYaw = headingToward(slot.focus[0] - slot.exit[0], slot.focus[2] - slot.exit[1])
      out.fromX = out.toX = slot.anchor[0]
      out.fromZ = out.toZ = slot.anchor[1]
      out.turn = 0
      out.lift = 0
      out.floorY = 0
      const c = out.chaseStore
      c.aimX = slot.focus[0]
      c.aimY = slot.focus[1]
      c.aimZ = slot.focus[2]
      c.distance = slot.chaseDistance
      c.minDistance = slot.chaseDistance * 0.7
      c.maxDistance = slot.chaseDistance * 1.6
      c.pitch = CHASE_PITCH
      c.pitchMin = CHASE_PITCH_MIN
      c.pitchMax = 1.1
      out.chase = c
      return true
    },
  }
  return nav
}

/**
 * The ride lens's resting pitch, and the lowest it may be dragged: at 0.3 rad
 * on a 5-8 m boom the lens rides 1.5-2.5 m over the aim point, above every
 * swing bar, seesaw handle and deck rail; at 0.14 it is still over the
 * tallest of them seen from outside the piece's footprint.
 */
export const CHASE_PITCH = 0.3
export const CHASE_PITCH_MIN = 0.14
