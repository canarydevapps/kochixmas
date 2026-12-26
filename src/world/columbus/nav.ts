/**
 * RIDING THE COLUMBUS: the body in its seat, the platform underfoot, the lens
 * beside the boat, and how everyone else's riders are drawn.
 *
 * `withColumbus(base)` wraps the player's nav the way `flashtower/nav.ts` does:
 *
 *   carry()     steps the swing (`frameColumbus`) once a frame, so the boat,
 *               your figure on it and the lens read the same angle; turns the
 *               queue into a seat when boarding opens; consumes the store's
 *               board / leave hand-offs. Seated, the body STANDS on its seat's
 *               anchor (the seat's place at rest, inside the fence where no
 *               one can walk) and the figure is drawn on the swinging seat.
 *   groundAt()  seated, the seat's height now; on the platform, its stair and
 *               the exit ramp, their floors.
 *   move()      seated, nowhere: the boat moves the rider, not the feet.
 *   rideView()  seated, a side-on view from the grass side, aimed at the
 *               rider and carried with them every frame (so the springs never
 *               trail a seat doing 13 m/s), with the world swinging past.
 *
 * `columbusLens` keeps that lens out on the grass side, clear of the A-frame
 * and over the platform's railings, however it is dragged; `columbusShowLens`
 * holds its angle on a leash. `columbusBodyPose` / `columbusRemotePose` sit a
 * figure on a seat; `withColumbusGround` stands other players on the deck.
 */

import type { RideView } from '../avatar/camera/rideView'
import type { GroundSample, PlayerMove, PlayerNav } from '../navigation/playerNav'
import type { PoseOverride } from '../people/realPlayer'
import { RIDE_PERCH, RIDE_SEAT } from '../people/rideClips'
import { serverNow } from '../../net/serverClock'
import { boardingOpenAt } from './motion'
import {
  BOARD_EXIT_HEADING,
  COLUMBUS_RIDE,
  DECK_Y,
  ENTRY_POINT,
  EXIT_HEADING,
  LENS_FLOOR,
  LENS_V,
  SEATS,
  SEAT_ANCHORS,
  SEAT_COUNT,
  U_DIR,
  V_DIR,
  boardingExitPoint,
  boatToWorld,
  columbusFloorAt,
  exitPoint,
  seatHeading,
  seatLean,
  type WorldPoint,
} from './site'
import { boardColumbus, frameColumbus, leaveQueue, ride, rideLost, swing } from './store'

/** If the body is found this far from its seat's anchor, something else moved it: the ride ends. */
const LOST_RIDE = 3
/** Queued, walk further than this from the entry gate and you are out of the queue. */
export const QUEUE_REACH = 14
/** A rider leans back into the bench this much. */
export const SIT_RECLINE = -0.1
/** The lens aims at the rider's chest: this far up the seat's own up. */
const AIM_UP = 0.62

/* --------------------------------------------------------------- poses --- */

const pt: WorldPoint = { x: 0, y: 0, z: 0 }

/** Seat i's seat point (under the rider) in the world at swing angle `a`. Writes `out`. */
export function seatPoint(i: number, a: number, out: WorldPoint): WorldPoint {
  const s = SEATS[i]
  return boatToWorld(s.bu, s.by, s.bv, a, out)
}

/** A figure `heightM` tall sat in seat `i` at swing angle `a`: hands forward on the lap bar. Writes `out`. */
export function seatPose(i: number, a: number, heightM: number, out: PoseOverride): PoseOverride {
  seatPoint(i, a, pt)
  const heading = seatHeading(i)
  const pitch = seatLean(i, a) + SIT_RECLINE
  const hipUp = RIDE_SEAT * heightM
  const fx = -Math.sin(heading)
  const fz = -Math.cos(heading)
  const fwd = hipUp * Math.sin(pitch)
  out.clip = RIDE_PERCH
  out.rate = 0.5
  out.x = pt.x - fx * fwd
  out.z = pt.z - fz * fwd
  out.y = pt.y - hipUp * Math.cos(pitch)
  out.pitch = pitch
  out.heading = heading
  return out
}

/** The seat whose anchor (x, z) is on, or -1. */
export function seatAtAnchor(x: number, z: number, reach = 0.3): number {
  const dx = x - COLUMBUS_RIDE.x
  const dz = z - COLUMBUS_RIDE.z
  if (dx * dx + dz * dz > 64) return -1
  for (let i = 0; i < SEAT_COUNT; i += 1) {
    const a = SEAT_ANCHORS[i]
    if (Math.abs(x - a[0]) <= reach && Math.abs(z - a[1]) <= reach) return i
  }
  return -1
}

/**
 * Another player (or one of the ride's own visitors) at (x, z): on a seat's
 * anchor -- inside the fence, where only a rider can be -- they are sat in
 * that seat as the boat swings this frame. False otherwise.
 */
export function columbusRemotePose(x: number, z: number, heightM: number, out: PoseOverride): boolean {
  const i = seatAtAnchor(x, z)
  if (i < 0) return false
  seatPose(i, swing.angle, heightM, out)
  return true
}

/**
 * Wraps a remote-ground function: another player on the platform, the stair
 * or the ramp stands on it; in a seat, at the seat's height now (their name
 * tag rides with it).
 */
export function withColumbusGround(base: (x: number, z: number) => number): (x: number, z: number) => number {
  return (x, z) => {
    const dx = x - COLUMBUS_RIDE.x
    const dz = z - COLUMBUS_RIDE.z
    if (dx * dx + dz * dz > 22 * 22) return base(x, z)
    const i = seatAtAnchor(x, z)
    if (i >= 0) return seatPoint(i, swing.angle, pt).y - 0.5
    return columbusFloorAt(x, z) ?? base(x, z)
  }
}

/* ------------------------------------------------------------- the nav --- */

type NavState = {
  seat: number
  event: 'boarded' | 'left' | null
  leftHeading: number
  /** Last frame's aim, for carrying the lens. */
  aimX: number
  aimY: number
  aimZ: number
}

const state: NavState = { seat: -1, event: null, leftHeading: 0, aimX: 0, aimY: 0, aimZ: 0 }

/** True while the local body is in a Columbus seat. Read by the controller. */
export function columbusBodySeated(): boolean {
  return state.seat >= 0
}

/** The seat the body is in, or -1. */
export function columbusBodySeat(): number {
  return state.seat
}

const bodyPose: PoseOverride = { clip: RIDE_PERCH, rate: 0.5, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }

/** The local body's seated pose this frame, or null when not seated. */
export function columbusBodyPose(heightM: number): PoseOverride | null {
  if (state.seat < 0) return null
  return seatPose(state.seat, swing.angle, heightM, bodyPose)
}

/** The lens's aim for seat i at angle a: the rider's chest, along the seat's own up. Writes `out`. */
export function aimPoint(i: number, a: number, out: WorldPoint): WorldPoint {
  const s = SEATS[i]
  return boatToWorld(s.bu, s.by + AIM_UP, s.bv, a, out)
}

/** For tests: forget the body's seat. */
export function resetColumbusNav(): void {
  state.seat = -1
  state.event = null
}

export function withColumbus(base: PlayerNav): PlayerNav {
  resetColumbusNav()
  const aim: WorldPoint = { x: 0, y: 0, z: 0 }

  function seatY(): number {
    return state.seat >= 0 ? seatPoint(state.seat, swing.angle, pt).y : DECK_Y
  }

  function fillSeat(out: GroundSample | PlayerMove): void {
    out.y = seatY()
    out.surface = 'paving'
    out.speedScale = 1
    out.onBridge = false
    out.onJetty = false
  }

  function sit(i: number): void {
    state.seat = i
    state.event = 'boarded'
    aimPoint(i, swing.angle, aim)
    state.aimX = aim.x
    state.aimY = aim.y
    state.aimZ = aim.z
  }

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
      const now = serverNow()
      // The ride's one step this frame: the boat and its riders read the same angle.
      frameColumbus(now, typeof performance !== 'undefined' ? performance.now() : Date.now())
      const carried = base.carry ? base.carry(x, z, out) : false
      // Queued: a seat as soon as boarding opens, while still by the gate.
      if (ride.queued && ride.seat < 0 && ride.pending === null) {
        if (Math.hypot(x - ENTRY_POINT[0], z - ENTRY_POINT[1]) > QUEUE_REACH) leaveQueue('You left the Columbus queue')
        else if (boardingOpenAt(swing.t)) boardColumbus(now)
      }
      // Boarded, or seated in the store while this wrapper is new (a remount).
      if (ride.seat >= 0 && (ride.pending === 'board' || (ride.pending === null && state.seat !== ride.seat))) {
        ride.pending = null
        sit(ride.seat)
        out.x = SEAT_ANCHORS[ride.seat][0]
        out.z = SEAT_ANCHORS[ride.seat][1]
        return true
      }
      if (ride.pending === 'leave') {
        const i = ride.pendingSeat >= 0 ? ride.pendingSeat : state.seat
        ride.pending = null
        const wasOn = state.seat >= 0
        state.seat = -1
        if (i >= 0 && (wasOn || ride.pendingSeat >= 0)) {
          const boarding = ride.leaveKind === 'boarding'
          const p = boarding ? boardingExitPoint(i) : exitPoint(i)
          state.event = 'left'
          state.leftHeading = boarding ? BOARD_EXIT_HEADING : EXIT_HEADING
          out.x = p[0]
          out.z = p[1]
          return true
        }
      }
      if (state.seat < 0) return carried
      // Seated, and the store agrees? Else the ride was ended elsewhere.
      if (ride.seat !== state.seat) {
        state.seat = -1
        state.event = null
        return carried
      }
      const anchor = SEAT_ANCHORS[state.seat]
      if (Math.hypot(x - anchor[0], z - anchor[1]) > LOST_RIDE) {
        // Teleported or respawned out of the seat: let it go.
        state.seat = -1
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
      if (state.seat >= 0) {
        fillSeat(out)
        out.standable = true
        return out
      }
      const floor = columbusFloorAt(x, z)
      if (floor !== null) {
        out.y = floor
        out.standable = true
        out.surface = 'paving'
        out.speedScale = 1
      }
      return out
    },

    canStand(x, z, radius) {
      return base.canStand(x, z, radius)
    },

    move(x, z, dx, dz, radius, out) {
      if (state.seat >= 0) {
        out.x = x
        out.z = z
        fillSeat(out)
        out.hit = false
        out.nx = 0
        out.nz = 0
        out.tag = null
        out.travelled = 0
        out.blocked = false
        out.recovered = false
        return out
      }
      base.move(x, z, dx, dz, radius, out)
      const floor = columbusFloorAt(out.x, out.z)
      if (floor !== null) {
        out.y = floor
        out.surface = 'paving'
        out.speedScale = 1
      }
      return out
    },

    recover(x, z, radius, out) {
      if (state.seat >= 0) {
        out.x = SEAT_ANCHORS[state.seat][0]
        out.z = SEAT_ANCHORS[state.seat][1]
        return true
      }
      return base.recover(x, z, radius, out)
    },

    solidsNear(x, z, radius) {
      return base.solidsNear(x, z, radius)
    },

    rideView(out: RideView) {
      const under = base.rideView ? base.rideView(out) : false
      const event = state.event
      state.event = null
      if (state.seat < 0) {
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
      const i = state.seat
      aimPoint(i, swing.angle, aim)
      out.aboard = true
      out.boarded = event === 'boarded'
      out.left = false
      out.faceHeading = event === 'boarded' ? seatHeading(i) : Number.NaN
      out.homeYaw = LENS_YAW
      // Carry the rig rigidly with the rider: the seat's motion since last frame.
      out.fromX = state.aimX
      out.fromZ = state.aimZ
      out.toX = aim.x
      out.toZ = aim.z
      out.turn = 0
      out.lift = event === 'boarded' ? 0 : aim.y - state.aimY
      state.aimX = aim.x
      state.aimY = aim.y
      state.aimZ = aim.z
      out.floorY = 0
      const c = out.chaseStore
      c.aimX = aim.x
      c.aimY = aim.y
      c.aimZ = aim.z
      c.distance = CHASE.distance
      c.minDistance = CHASE.minDistance
      c.maxDistance = CHASE.maxDistance
      c.pitch = CHASE.pitch
      c.pitchMin = CHASE.pitchMin
      c.pitchMax = CHASE.pitchMax
      out.chase = c
      return true
    },
  }
  return nav
}

/* ------------------------------------------------------------- the lens --- */

/**
 * The rider's lens: side-on from the grass side, 8.5 m out from the rider's
 * chest, a little above it. The boat fills the frame with the rider in it,
 * and the festival swings past behind.
 */
export const CHASE = {
  distance: 8.5,
  minDistance: 7,
  maxDistance: 11,
  pitch: 0.16,
  pitchMin: 0.06,
  pitchMax: 0.7,
} as const

/** The camera's yaw for that view: its boom points out along -v (the follow camera sits at aim + (sin yaw, cos yaw) * boom). */
export const LENS_YAW = Math.atan2(-V_DIR[0], -V_DIR[1])

/** How far a drag may swing the view, how long it holds, how fast it returns. */
export const SHOW_ORBIT = 0.6
const SHOW_PITCH_GIVE = 0.3
const SHOW_HOLD_S = 2.5
const SHOW_RETURN = 1.4

/** On the ride the lens keeps its side-on angle: a drag swings it SHOW_ORBIT at most, then it eases back. */
export function columbusShowLens(
  rig: { orbitYaw: number; orbitPitch: number; lastManualLook: number },
  homeYaw: number,
  homePitch: number,
  time: number,
  dt: number,
): void {
  const off = Math.atan2(Math.sin(rig.orbitYaw - homeYaw), Math.cos(rig.orbitYaw - homeYaw))
  const clamped = Math.max(-SHOW_ORBIT, Math.min(SHOW_ORBIT, off))
  let pitch = Math.max(homePitch - SHOW_PITCH_GIVE, Math.min(homePitch + SHOW_PITCH_GIVE, rig.orbitPitch))
  let next = clamped
  if (time - rig.lastManualLook > SHOW_HOLD_S) {
    const k = Math.exp(-SHOW_RETURN * dt)
    next = clamped * k
    pitch = homePitch + (pitch - homePitch) * k
  }
  rig.orbitYaw += next - off
  rig.orbitPitch = pitch
}

const lensOut = { x: 0, y: 0, z: 0 }

/**
 * Keep a lens at (x, y, z) out of the ride: on the grass side at least LENS_V
 * from the axle line (outside the A-frame legs, the arms and the boat), and
 * at least LENS_FLOOR up (over the platform's railings). Both are a min / max,
 * so dragging the view round moves the lens continuously. Null when it is
 * already clear.
 */
export function clampColumbusLens(x: number, y: number, z: number): { x: number; y: number; z: number } | null {
  const dx = x - COLUMBUS_RIDE.x
  const dz = z - COLUMBUS_RIDE.z
  const u = dx * U_DIR[0] + dz * U_DIR[1]
  const v = dx * V_DIR[0] + dz * V_DIR[1]
  const nv = Math.min(v, -LENS_V)
  const ny = Math.max(y, LENS_FLOOR)
  if (nv === v && ny === y) return null
  lensOut.x = COLUMBUS_RIDE.x + u * U_DIR[0] + nv * V_DIR[0]
  lensOut.z = COLUMBUS_RIDE.z + u * U_DIR[1] + nv * V_DIR[1]
  lensOut.y = ny
  return lensOut
}

/** Seated: the lens kept clear of the ride (see `clampColumbusLens`); null when not seated or clear. */
export function columbusLens(x: number, y: number, z: number): { x: number; y: number; z: number } | null {
  if (state.seat < 0) return null
  return clampColumbusLens(x, y, z)
}
