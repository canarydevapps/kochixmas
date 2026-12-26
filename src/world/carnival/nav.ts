/**
 * RIDING AT THE CARNIVAL: the body on its seat (or in its car), the lens on
 * the ride, and how everyone else's riders are drawn.
 *
 * `withCarnival(base)` wraps the player's nav the way `veli/park/play/nav.ts`
 * does:
 *
 *   carry()     riding, steps the carnival (the bumper cars) and holds the
 *               body on its seat as the seat moves (round with the carousel,
 *               round the loop with the train, wherever you drive your car);
 *               consumes the store's board / leave hand-offs.
 *   groundAt()  riding, standable wherever the seat is.
 *   move()      riding, nowhere: the ride moves the body, not the feet.
 *   rideView()  the carousel and the train: a FIXED show view (the whole
 *               carousel; the whole loop from high over the south-east corner);
 *               the bumper cars: a chase view behind your car, carried with it.
 *
 * THE FIGURE. Yours is drawn by `carnivalBodyPose` and everyone else's by
 * `carnivalRemotePose`, sat on the seat's CURRENT place on the shared clock
 * (hips on the saddle or bench, legs out in front over the animal's shoulder
 * or the carriage floor, never inside a solid shell). Both figures are drawn
 * through the people crowd, whose meshes are never frustum-culled (instances
 * are placed far from the mesh's own origin), so a body carried 20 m round the
 * loop never vanishes.
 */

import type { RideView } from '../avatar/camera/rideView'
import { createGroundSample, type GroundSample, type PlayerNav } from '../navigation/playerNav'
import type { PoseOverride } from '../people/realPlayer'
import { serverNow } from '../../net/serverClock'
import { arenaToWorld, bumperSeatPose, onArenaFloor, worldToArena } from './bumper'
import { CAROUSEL_SEATS, carouselSeatAt, carouselSeatPoint, carouselSeatPose } from './carousel'
import { frameCarnival, noteRemoteDriver, sim } from './runtime'
import { BUMPER_FIRST, CAROUSEL_FIRST, TRAIN_FIRST, localSeat, rideOf } from './seats'
import { CAROUSEL, RIDE_DOORS, TRACK, headingOf, toWorld, type RideKind } from './site'
import { ride, rideLost, seatHeldByOther, stepCarnivalRide } from './store'
import { TRAIN_SEATS, trainSeatAt, trainSeatPoint, trainSeatPose } from './train'
import { inCarnivalZone } from './zone'

/** If the body is found this far from where it was carried, something else moved it: the go ends. */
const LOST_RIDE = 3
const BODY_RADIUS = 0.35

/* ----------------------------------------------------- the show views --- */

/** The carousel's show view: the whole roundabout, from the plaza side. */
export const CAROUSEL_VIEW = {
  aim: [...toWorld(CAROUSEL.cx, CAROUSEL.cz), 2.6] as const,
  distance: 17,
  pitch: 0.36,
  yaw: headingOf(CAROUSEL.cx - RIDE_DOORS.carousel.exit[0], CAROUSEL.cz - RIDE_DOORS.carousel.exit[1]),
}

/** The train's show view: the whole loop, from high over the south-east corner. */
export const TRAIN_VIEW = {
  // Over the loop's middle (it fills the zone's west half), from the south-east.
  aim: [...toWorld(TRACK.cx + 1, 0), 0.8] as const,
  distance: 44,
  pitch: 0.66,
  yaw: headingOf(-1, -1.15),
}

/** The bumper cars' chase view, behind and over your car. */
export const BUMPER_VIEW = { height: 0.9, distance: 7.5, pitch: 0.42 }

/* ------------------------------------------------------------ the seat --- */

type Point = { x: number; z: number; heading: number }
const seatPt: Point = { x: 0, z: 0, heading: 0 }

/** Where the body stands for seat i at `nowMs` (the seat's place on the ground), and the ride's heading there. */
export function seatGround(i: number, nowMs: number, out: Point): Point {
  const kind = rideOf(i)
  const k = localSeat(i)
  if (kind === 'carousel') {
    carouselSeatPoint(k, nowMs, out)
    out.heading = Number.NaN
  } else if (kind === 'train') {
    trainSeatPoint(k, nowMs, out)
  } else {
    const [x, z] = arenaToWorld(sim.x[k], sim.z[k])
    out.x = x
    out.z = z
    out.heading = sim.h[k]
  }
  return out
}

type NavState = {
  seat: number
  kind: RideKind | null
  event: 'boarded' | 'left' | null
  leftKind: RideKind | null
  lastX: number
  lastZ: number
  lastHeading: number
  fromX: number
  fromZ: number
  turn: number
}
const state: NavState = {
  seat: -1,
  kind: null,
  event: null,
  leftKind: null,
  lastX: 0,
  lastZ: 0,
  lastHeading: 0,
  fromX: 0,
  fromZ: 0,
  turn: 0,
}

/** True while the local body is on a carnival seat. Read by the controller. */
export function carnivalBodySeated(): boolean {
  return state.seat >= 0
}

/** The seat the body is on, or -1. */
export function carnivalBodySeat(): number {
  return state.seat
}

/**
 * Where to look THROUGH the fairground while driving: your car, world metres,
 * w = 1. The arena's posts, the bunting poles and the lamps stand between the
 * chase lens and a car near the rail; `material.ts` leaves out what is in the
 * way. w = 0 when not driving.
 */
export function bumperCut(out: { set(x: number, y: number, z: number, w: number): unknown }): void {
  if (state.seat >= 0 && state.kind === 'bumper') out.set(state.lastX, BUMPER_VIEW.height, state.lastZ, 1)
  else out.set(0, 0, 0, 0)
}

const bodyPose: PoseOverride = { clip: 'sit', rate: 0.5, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }

/** Seat i's rider pose, for a figure `heightM` tall. Writes `out`. */
export function seatPose(i: number, nowMs: number, heightM: number, out: PoseOverride): PoseOverride {
  const kind = rideOf(i)
  const k = localSeat(i)
  if (kind === 'carousel') return carouselSeatPose(k, nowMs, heightM, out)
  if (kind === 'train') return trainSeatPose(k, nowMs, heightM, out)
  return bumperSeatPose(sim.x[k], sim.z[k], sim.h[k], heightM, out)
}

/** The local body's ride pose this frame, or null when not riding. */
export function carnivalBodyPose(heightM: number): PoseOverride | null {
  if (state.seat < 0) return null
  return seatPose(state.seat, serverNow(), heightM, bodyPose)
}

/**
 * Another player at (x, z), heading `heading`: on a seat the room says they
 * hold, sat on it. Writes `out`, true; false for anyone just walking about.
 */
export function carnivalRemotePose(x: number, z: number, heading: number, heightM: number, out: PoseOverride): boolean {
  if (!inCarnivalZone(x, z, 1)) return false
  const now = serverNow()
  if (onArenaFloor(x, z, 0.3)) {
    // Only a driver can be on the floor (it is walled). Their car goes where they are.
    noteRemoteDriver(x, z, heading)
    const [ax, az] = worldToArena(x, z)
    bumperSeatPose(ax, az, heading, heightM, out)
    return true
  }
  const c = carouselSeatAt(x, z, now, (k) => seatHeldByOther(CAROUSEL_FIRST + k, now))
  if (c >= 0 && c < CAROUSEL_SEATS) {
    carouselSeatPose(c, now, heightM, out)
    return true
  }
  const t = trainSeatAt(x, z, now, (k) => seatHeldByOther(TRAIN_FIRST + k, now))
  if (t >= 0 && t < TRAIN_SEATS) {
    trainSeatPose(t, now, heightM, out)
    return true
  }
  return false
}

/** For tests: forget the body's seat. */
export function resetCarnivalNav(): void {
  state.seat = -1
  state.kind = null
  state.event = null
}

export function withCarnival(base: PlayerNav): PlayerNav {
  resetCarnivalNav()
  const exitScratch = { x: 0, z: 0 }
  const groundScratch: GroundSample = createGroundSample()

  function putDown(kind: RideKind, out: { x: number; z: number }): void {
    const door = RIDE_DOORS[kind]
    const [x, z] = toWorld(door.exit[0], door.exit[1])
    out.x = x
    out.z = z
    if (!base.canStand(out.x, out.z, BODY_RADIUS) && base.recover(out.x, out.z, BODY_RADIUS, exitScratch)) {
      out.x = exitScratch.x
      out.z = exitScratch.z
    }
  }

  function hold(out: { x: number; z: number }, now: number): void {
    seatGround(state.seat, now, seatPt)
    state.fromX = state.lastX
    state.fromZ = state.lastZ
    const h = Number.isFinite(seatPt.heading) ? seatPt.heading : state.lastHeading
    let turn = h - state.lastHeading
    turn -= Math.round(turn / (Math.PI * 2)) * Math.PI * 2
    state.turn = state.kind === 'bumper' ? turn : 0
    state.lastHeading = h
    state.lastX = seatPt.x
    state.lastZ = seatPt.z
    out.x = seatPt.x
    out.z = seatPt.z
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
      frameCarnival(now, typeof performance !== 'undefined' ? performance.now() : Date.now())
      stepCarnivalRide(now)
      const carried = base.carry ? base.carry(x, z, out) : false
      if (ride.seat >= 0 && (ride.pending === 'board' || (ride.pending === null && state.seat !== ride.seat))) {
        ride.pending = null
        state.seat = ride.seat
        state.kind = rideOf(ride.seat)
        state.event = 'boarded'
        seatGround(state.seat, now, seatPt)
        state.lastX = seatPt.x
        state.lastZ = seatPt.z
        state.lastHeading = Number.isFinite(seatPt.heading) ? seatPt.heading : 0
        hold(out, now)
        state.turn = 0
        return true
      }
      if (ride.pending === 'leave') {
        const i = ride.pendingSeat >= 0 ? ride.pendingSeat : state.seat
        ride.pending = null
        const wasOn = state.seat >= 0
        state.seat = -1
        if (i >= 0 && (wasOn || ride.pendingSeat >= 0)) {
          state.event = 'left'
          state.leftKind = rideOf(i)
          putDown(state.leftKind, out)
          return true
        }
      }
      if (state.seat < 0) return carried
      if (ride.seat !== state.seat) {
        state.seat = -1
        state.event = 'left'
        state.leftKind = state.kind
        return carried
      }
      if (Math.hypot(x - state.lastX, z - state.lastZ) > LOST_RIDE) {
        // Teleported (a reset button, a respawn): the go is over, here.
        state.seat = -1
        state.event = null
        rideLost()
        return carried
      }
      hold(out, now)
      return true
    },

    groundAt(x, z, out) {
      base.groundAt(x, z, out)
      if (state.seat >= 0) out.standable = true
      return out
    },

    canStand(x, z, radius) {
      return base.canStand(x, z, radius)
    },

    move(x, z, dx, dz, radius, out) {
      if (state.seat < 0) return base.move(x, z, dx, dz, radius, out)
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
      if (state.seat >= 0) {
        out.x = state.lastX
        out.z = state.lastZ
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
        if (event === 'left' && state.leftKind !== null) {
          out.left = true
          out.boarded = false
          out.aboard = false
          out.chase = null
          out.faceHeading = RIDE_DOORS[state.leftKind].exitHeading
          out.turn = 0
          out.lift = 0
          return true
        }
        return under
      }
      out.aboard = true
      out.boarded = event === 'boarded'
      out.left = false
      out.lift = 0
      out.floorY = 0
      const c = out.chaseStore
      if (state.kind === 'bumper') {
        out.faceHeading = event === 'boarded' ? state.lastHeading : Number.NaN
        out.homeYaw = state.lastHeading
        out.fromX = state.fromX
        out.fromZ = state.fromZ
        out.toX = state.lastX
        out.toZ = state.lastZ
        out.turn = state.turn
        c.aimX = state.lastX
        c.aimY = BUMPER_VIEW.height
        c.aimZ = state.lastZ
        c.distance = BUMPER_VIEW.distance
        c.minDistance = 5
        c.maxDistance = 12
        c.pitch = BUMPER_VIEW.pitch
        c.pitchMin = 0.25
        c.pitchMax = 1.0
      } else {
        const view = state.kind === 'train' ? TRAIN_VIEW : CAROUSEL_VIEW
        out.faceHeading = Number.NaN
        out.homeYaw = view.yaw
        // A fixed show view: the rig is not carried with the seat.
        out.fromX = out.toX = state.lastX
        out.fromZ = out.toZ = state.lastZ
        out.turn = 0
        c.aimX = view.aim[0]
        c.aimZ = view.aim[1]
        c.aimY = view.aim[2]
        c.distance = view.distance
        c.minDistance = view.distance * 0.6
        c.maxDistance = view.distance * 1.4
        c.pitch = view.pitch
        c.pitchMin = 0.18
        c.pitchMax = 1.2
      }
      out.chase = c
      return true
    },
  }
  return nav
}

/** The seat index of bumper car c. */
export function bumperSeat(c: number): number {
  return BUMPER_FIRST + c
}

/* ---------------------------------------------- the show view's leash --- */

/** How far a drag may swing the carousel / train show view, how long it holds, how fast it returns. */
const SHOW_ORBIT = 0.5
const SHOW_PITCH_GIVE = 0.25
const SHOW_HOLD_S = 2.5
const SHOW_RETURN = 1.6

/** True while riding the carousel or the train (a fixed show view, not a chase). */
export function carnivalShowView(): boolean {
  return state.seat >= 0 && state.kind !== 'bumper'
}

/**
 * On the carousel or the train, the lens keeps its show angle: a drag swings
 * it half a radian at most, and after a moment it eases back. Same leash as
 * the park rides use; called by the controller after the ride view.
 */
export function carnivalShowLens(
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
