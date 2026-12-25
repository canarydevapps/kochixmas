/**
 * RIDING THE FLASH TOWER: the body in its seat, the platform underfoot, the
 * lens over your shoulder, and how everyone else's riders are drawn.
 *
 * `withFlashTower(base)` wraps the player's nav (already wrapped for the
 * boats) the way `marine/trips/ride.ts` does:
 *
 *   carry()     seated, puts the body on its seat's sit point every frame;
 *               consumes the store's board / leave requests (in the seat /
 *               back on the walkway in front of its gate).
 *   groundAt()  seated, the seat's height (standable); on the platform and
 *               its stair, the deck and the treads.
 *   move()      seated, nowhere (W/S drive the seat, not the feet); else the
 *               plain solver with the platform's heights laid over.
 *   rideView()  seated, a chase view over the rider's shoulder, out from the
 *               face, and the seat's climb or fall this frame (`lift`), so the
 *               lens rides with the seat instead of trailing it.
 *
 * `clampFlashCamera` keeps the lens out of the tower and the other seats
 * whichever way the rider drags it; `flashSeatPose` / `flashRemotePose` sit a
 * figure in a seat; `flashGroundHeight` stands another player's name tag and
 * body on the platform or in their seat.
 */

import type { PoseOverride } from '../people/realPlayer'
import type { GroundSample, PlayerMove, PlayerNav } from '../navigation/playerNav'
import { serverNow } from '../../net/serverClock'
import { frameFlashTower, liveLift, local, flashSeats, rideLost } from './store'
import {
  BAY_POINTS,
  BODY,
  FLASH_TOWER,
  RAIL,
  FOOTPRINT_BOX,
  FORWARD,
  RIGHT,
  SEAT_COUNT,
  SEAT_U,
  SIT_POINTS,
  SIT_V,
  flashTowerFloorAt,
  seatBaseY,
  seatPanY,
  toLocal,
  toWorld,
} from './site'

/** If the body is found this far from its seat, something else moved it: the ride ends. */
const LOST_RIDE = 3

/* --------------------------------------------------------------- the nav --- */

export type FlashNavState = {
  /** The seat the body is in, or -1. */
  seat: number
  /** Last frame's lift, for the lens's `lift`. */
  lastLift: number
  event: 'boarded' | 'left' | null
}

/** The one body's seat state: there is one player, and one nav wrapping it. */
const state: FlashNavState = { seat: -1, lastLift: 0, event: null }

/** The seat the local body is sitting in this frame, or -1. Read by the controller. */
export function flashBodySeat(): number {
  return state.seat
}

const bodyPose = createSeatPoseStore()

function createSeatPoseStore(): PoseOverride {
  return { clip: 'sit', rate: 0.5, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }
}

/** The local body's seated pose this frame (a figure `heightM` tall), or null when not seated. */
export function flashBodyPose(heightM: number): PoseOverride | null {
  if (state.seat < 0) return null
  return seatPose(state.seat, flashSeats()[state.seat].l, heightM, bodyPose)
}

const lensOut = { x: 0, z: 0 }

const seatBase = (j: number) => seatBaseY(flashSeats()[j].l)

/** Seated: keep the lens (x, y, z) out of the tower and the other seats. Returns the x/z to use, or null to leave it. */
export function flashLens(x: number, y: number, z: number): { x: number; z: number } | null {
  if (state.seat < 0) return null
  return clampFlashCamera(state.seat, x, y, z, lensOut, seatBase) ? lensOut : null
}

export function withFlashTower(base: PlayerNav): PlayerNav {
  state.seat = -1
  state.event = null

  function seatedLift(): number {
    return state.seat >= 0 ? flashSeats()[state.seat].l : 0
  }

  function fillSeat(out: GroundSample | PlayerMove): void {
    out.y = seatPanY(seatedLift())
    out.surface = 'paving'
    out.speedScale = 1
    out.onBridge = false
    out.onJetty = false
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
      // The tower's one step this frame: the body and its seat read the same.
      frameFlashTower(serverNow(), performance.now())
      const boat = base.carry ? base.carry(x, z, out) : false
      // Boarded, or seated in the store while this wrapper is new (a remount,
      // a hot reload): sit the body in the seat the store holds.
      if (local.seat >= 0 && (local.pending === 'board' || (local.pending === null && state.seat !== local.seat))) {
        local.pending = null
        state.seat = local.seat
        state.lastLift = seatedLift()
        state.event = 'boarded'
        out.x = SIT_POINTS[state.seat][0]
        out.z = SIT_POINTS[state.seat][1]
        return true
      }
      if (local.pending === 'leave') {
        const i = local.pendingSeat
        local.pending = null
        if (state.seat >= 0 || i >= 0) {
          const bay = BAY_POINTS[i >= 0 ? i : state.seat]
          state.seat = -1
          state.event = 'left'
          out.x = bay[0]
          out.z = bay[1]
          return true
        }
      }
      if (state.seat < 0) return boat
      // Seated, and the store agrees? Else the ride was ended elsewhere.
      if (local.seat !== state.seat) {
        state.seat = -1
        state.event = 'left'
        return boat
      }
      const sit = SIT_POINTS[state.seat]
      if (Math.hypot(x - sit[0], z - sit[1]) > LOST_RIDE) {
        // Teleported or respawned out of the seat: let it go.
        state.seat = -1
        state.event = 'left'
        rideLost()
        local.pending = null
        return boat
      }
      out.x = sit[0]
      out.z = sit[1]
      return true
    },

    groundAt(x, z, out) {
      base.groundAt(x, z, out)
      if (state.seat >= 0) {
        fillSeat(out)
        out.standable = true
        return out
      }
      const floor = flashTowerFloorAt(x, z)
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
      const floor = flashTowerFloorAt(out.x, out.z)
      if (floor !== null) {
        out.y = floor
        out.surface = 'paving'
        out.speedScale = 1
      }
      return out
    },

    recover(x, z, radius, out) {
      if (state.seat >= 0) {
        out.x = SIT_POINTS[state.seat][0]
        out.z = SIT_POINTS[state.seat][1]
        return true
      }
      return base.recover(x, z, radius, out)
    },

    solidsNear(x, z, radius) {
      return base.solidsNear(x, z, radius)
    },

    rideView(out) {
      const boat = base.rideView ? base.rideView(out) : false
      out.lift = 0
      const event = state.event
      state.event = null
      if (state.seat < 0) {
        if (event === 'left') {
          // Back on the walkway, facing out the way the seat did.
          out.left = true
          out.boarded = false
          out.aboard = false
          out.chase = null
          out.faceHeading = FLASH_TOWER.facing
          out.turn = 0
          return true
        }
        return boat
      }
      const i = state.seat
      const l = seatedLift()
      out.aboard = true
      out.boarded = event === 'boarded'
      out.left = false
      out.faceHeading = event === 'boarded' ? FLASH_TOWER.facing : Number.NaN
      out.homeYaw = FLASH_TOWER.facing
      const sit = SIT_POINTS[i]
      out.fromX = out.toX = sit[0]
      out.fromZ = out.toZ = sit[1]
      out.turn = 0
      out.lift = event === 'boarded' ? 0 : l - state.lastLift
      state.lastLift = l
      out.floorY = 0
      const c = out.chaseStore
      const [ax, az] = toWorld(SEAT_U[i], CHASE.aimOut)
      c.aimX = ax
      c.aimZ = az
      c.aimY = seatPanY(l) + CHASE.aimUp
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

/**
 * The rider's lens. It orbits a point 2.5 m out in front of the seat, a hair
 * under head height, on a 3.5 m boom pitched 10 degrees down: at rest that
 * puts the lens just behind and above the rider's head, in the open slot
 * between the seat's carriage and the lattice (nothing of the tower is there,
 * by design: `site.BODY` starts 1.2 m behind the face). The rider's head and
 * shoulders sit at the bottom of the frame with the festival straight ahead.
 */
export const CHASE = {
  aimOut: 2.5,
  aimUp: 0.95,
  distance: 3.5,
  minDistance: 2.6,
  maxDistance: 3.7,
  pitch: 0.18,
  pitchMin: -0.25,
  pitchMax: 0.9,
} as const

/* ------------------------------------------------------------- the lens --- */

/** The lens may go no further back than this (the lattice starts at BODY.v1). */
export const LENS_BACK = BODY.v1 + 0.08
/** Out of its own track's slot, the lens stays in front of the rails (at RAIL.v, 0.12 thick). */
export const LENS_RAILS = RAIL.v + 0.17
/** Beside a neighbour's seat at its height, it stays this far out in front of the seats. */
export const LENS_CLEAR = 1.25
/** The slot between your own rails the lens may sit back in, half width, and where the ramp out of it ends. */
const SLOT = 0
const SLOT_EDGE = RAIL.du - RAIL.size / 2 - 0.02
/** A neighbour's column: its carriage is 0.6 m either side of its track. */
const COLUMN = 0.75
const COLUMN_EDGE = 1.4

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

const lens = { u: 0, v: 0 }

/**
 * Keep the lens out of the tower and the other seats, for seat `seat`.
 *
 *   - Behind the face only in your own track's slot, between its two rails:
 *     out of line with it, the lens is kept in front of the rails. Nothing
 *     of the tower is in that slot (the lattice starts 1.2 m behind the face),
 *     and the rails' brackets are on the rails' line.
 *   - Beside a neighbour's seat, AT ITS HEIGHT, the lens is kept out in front
 *     of the seats (a rider's knees reach 0.75 m out); at another height it is
 *     free to pass above or below it.
 *
 * Every limit is ramped (smoothstep), never switched, so dragging the view
 * round moves the lens continuously. `baseY(j)` is seat j's base, world y.
 * Writes `out` (x/z) and returns true when it moved the lens.
 */
export function clampFlashCamera(
  seat: number,
  x: number,
  y: number,
  z: number,
  out: { x: number; z: number },
  baseY: (j: number) => number,
): boolean {
  toLocal(x, z, lens)
  const du = Math.abs(lens.u - SEAT_U[seat])
  const own = LENS_BACK + (LENS_RAILS - LENS_BACK) * smoothstep(SLOT, SLOT_EDGE, du)
  let vMin = own
  for (let j = 0; j < SEAT_COUNT; j += 1) {
    if (j === seat) continue
    const dj = Math.abs(lens.u - SEAT_U[j])
    if (dj >= COLUMN_EDGE) continue
    const b = baseY(j)
    const outside = Math.max(b - 0.4 - y, y - (b + 2.1))
    const w = (1 - smoothstep(COLUMN, COLUMN_EDGE, dj)) * (1 - smoothstep(0, 0.6, outside))
    if (w > 0) vMin = Math.max(vMin, own + (LENS_CLEAR - own) * w)
  }
  if (lens.v >= vMin) return false
  const u = lens.u
  const v = vMin
  out.x = FLASH_TOWER.x + u * RIGHT[0] + v * FORWARD[0]
  out.z = FLASH_TOWER.z + u * RIGHT[1] + v * FORWARD[1]
  return true
}

/** The seat the body is in, or -1. */
export function flashSeatOfBody(): number {
  return local.seat >= 0 && local.pending === null ? local.seat : -1
}

/* ----------------------------------------------------------- the riders --- */

/** Hip height of the "sit" clip over the figure's origin, as a share of its height (beach/swim.ts). */
const SIT_HIP = 0.345
/** A little back into the seat's shell. */
const SIT_PITCH = -0.12

export function createSeatPose(): PoseOverride {
  return { clip: 'sit', rate: 0.5, pitch: SIT_PITCH, heading: FLASH_TOWER.facing, x: 0, y: 0, z: 0 }
}

/** A figure `heightM` tall sitting in seat `i` at lift `l`. Writes `out`. */
export function seatPose(i: number, l: number, heightM: number, out: PoseOverride): PoseOverride {
  const hipUp = SIT_HIP * heightM
  // Rotating the figure's (forward, up) plane by the pitch, about its feet.
  const c = Math.cos(SIT_PITCH)
  const s = Math.sin(SIT_PITCH)
  const fwd = hipUp * s
  const up = hipUp * c
  const [hx, hz] = SIT_POINTS[i]
  out.clip = 'sit'
  out.rate = 0.5
  out.pitch = SIT_PITCH
  out.heading = FLASH_TOWER.facing
  out.x = hx - FORWARD[0] * fwd
  out.z = hz - FORWARD[1] * fwd
  out.y = seatPanY(l) + 0.04 - up
  return out
}

/** The seat whose sit point (x, z) is on, or -1. */
export function seatAtPoint(x: number, z: number, reach = 0.4): number {
  if (x < FOOTPRINT_BOX.minX || x > FOOTPRINT_BOX.maxX || z < FOOTPRINT_BOX.minZ || z > FOOTPRINT_BOX.maxZ) return -1
  toLocal(x, z, lens)
  if (Math.abs(lens.v - SIT_V) > reach) return -1
  for (let i = 0; i < SEAT_COUNT; i += 1) if (Math.abs(lens.u - SEAT_U[i]) <= reach) return i
  return -1
}

/**
 * Another player, drawn from where they are: on a seat's sit point (nobody can
 * walk there, it is behind the gate) they are its rider, sat in it at its
 * height. False otherwise.
 */
export function flashRemotePose(x: number, z: number, heightM: number, out: PoseOverride): boolean {
  const i = seatAtPoint(x, z)
  if (i < 0) return false
  return seatPose(i, liveLift(i, serverNow()), heightM, out) !== null
}

/**
 * Wraps a remote-ground function: another player on the platform stands on
 * the deck; in a seat, at the seat (their name tag then floats over them).
 */
export function withFlashGround(base: (x: number, z: number) => number): (x: number, z: number) => number {
  return (x, z) => {
    if (x < FOOTPRINT_BOX.minX || x > FOOTPRINT_BOX.maxX || z < FOOTPRINT_BOX.minZ || z > FOOTPRINT_BOX.maxZ) return base(x, z)
    const i = seatAtPoint(x, z)
    if (i >= 0) return seatPanY(liveLift(i, serverNow())) - 0.75
    const floor = flashTowerFloorAt(x, z)
    return floor ?? base(x, z)
  }
}
