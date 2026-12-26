/**
 * RIDING A BOAT: the player stands on a moving deck.
 *
 * The rule is one line: while aboard, the player's position is
 *
 *     world = boat pose(now) x local deck point
 *
 * and the local point is what the player moves. So the boat carries them,
 * turns them with it, and they can still walk about the deck, all for a
 * rotate and a translate a frame.
 *
 * HOW IT PLUGS IN. `createRideNav` wraps the player's `PlayerNav` (the solver
 * the third-person controller already calls) and answers for the deck while
 * the player is aboard:
 *
 *   carry()    called by the controller every frame, moving or not: puts the
 *              body back on its deck point at the boat's new pose. This is the
 *              only change the controller needed.
 *   groundAt() over the deck answers the deck's height (standable), so the
 *              body stands on it instead of falling into the water.
 *   move()     aboard: walks the LOCAL point, clamped to the deck's walkable
 *              rectangles; at a stop, walking out of the door onto the pier
 *              steps ashore. Ashore: walking from a stop's pier spot toward a
 *              boat lying alongside steps aboard. Otherwise: the plain solver.
 *
 * `board()` and `getOff()` do the same from the E-key prompt. `board()` puts
 * the player on the boat's `seat` (a clear spot, facing the bow) when it has one.
 *
 *   rideView() called by the controller after `carry`: the boat's motion this
 *              frame (so the camera rides with the boat instead of trailing
 *              it), the boat's camera profile as a world-space chase framing,
 *              and the board / leave one-shots. See `avatar/camera/rideView.ts`.
 *
 * Deck heights include the boat's live heave and roll (`TripBoat.deckLift`),
 * so the body stands on the deck as it is drawn, not on still water.
 *
 * The clock is the shared world clock (`serverNow() / 1000`), so the boat a
 * player rides is the boat every other player sees.
 */

import type { GroundSample, PlayerMove, PlayerNav } from '../../navigation/playerNav'
import type { RideView } from '../../avatar/camera/rideView'
import {
  areaAt,
  deckWorldY,
  dirToLocal,
  toLocal,
  toWorld,
  TRIP_BOATS,
  TRIP_WATER_Y,
  type DeckArea,
  type TripBoat,
  type TripPose,
} from './tripBoats'

/** Metres from a stop's pier spot inside which walking at the boat boards it. */
export const BOARD_REACH = 1.8
/** Fore-and-aft half width of a door, metres, for stepping ashore through it. */
export const DOOR_HALF = 1.3
/** If the body is found this far from where the ride last put it, something else moved it: the ride ends. */
const LOST_RIDE = 4

export type RideState = {
  boat: TripBoat | null
  /** Local deck point. */
  lx: number
  lz: number
  /** Where the ride last put the body, world. */
  wx: number
  wz: number
  /** Queued by the E prompt, applied on the next carry. */
  pending: 'board' | 'off' | null
  pendingBoat: TripBoat | null
  pendingStop: number
  /** The ridden boat's pose at the last carry: origin and yaw, world. */
  ox: number
  oz: number
  yaw: number
  /** Its motion over the last carry: origin from -> to, and the turn, radians. */
  fromX: number
  fromZ: number
  toX: number
  toZ: number
  turn: number
  /** One-shot for the camera, cleared when `rideView` reads it. */
  event: 'boarded' | 'left' | null
  /** Body heading to take with `event` (NaN: keep the one it has). */
  faceHeading: number
}

/** A gate (or ferry door) this far open lets people through on foot. */
export const GATE_PASSABLE = 0.9

/** How far open `boat`'s gate is at `clock` (0..1); a boat without gates is open whenever alongside. */
export function gateOpenAt(boat: TripBoat, clock: number, docked: number): number {
  if (docked < 0) return 0
  return boat.gateAt ? boat.gateAt(clock) : 1
}

/**
 * The deck area under a local point that a body may stand in now: a door's
 * area (`DeckArea.gate`) only while the doors are open.
 */
export function walkAreaAt(areas: readonly DeckArea[], lx: number, lz: number, gateOpen: number, pad = 0): DeckArea | null {
  let best: DeckArea | null = null
  for (const a of areas) {
    if (a.gate && gateOpen < GATE_PASSABLE) continue
    if (lx >= a.x0 - pad && lx <= a.x1 + pad && lz >= a.z0 - pad && lz <= a.z1 + pad) {
      if (!best || a.y > best.y) best = a
    }
  }
  return best
}

const TAU = Math.PI * 2
/** `b - a` wrapped into (-pi, pi]. */
function turnBetween(a: number, b: number): number {
  let d = (b - a) % TAU
  if (d > Math.PI) d -= TAU
  if (d < -Math.PI) d += TAU
  return d
}

export type RideNav = PlayerNav & {
  /** Move the body with the boat it is aboard. True if it was moved. */
  carry(x: number, z: number, out: { x: number; z: number }): boolean
  readonly ride: RideState
  /** Board `boat` at the stop it lies alongside (E prompt). False if it is not alongside. */
  board(boat: TripBoat): boolean
  /** Step ashore at the stop the boat lies alongside (E prompt). False under way. */
  getOff(): boolean
  /** The pose of the boat being ridden (or of `boat`) at the clock now. */
  poseOf(boat: TripBoat, out: TripPose): TripPose
  /** The clock this nav runs on, seconds. */
  now(): number
  /** The camera's view of the ride this frame; see `PlayerNav.rideView`. */
  rideView(out: RideView): boolean
}

export function createRideState(): RideState {
  return {
    boat: null,
    lx: 0,
    lz: 0,
    wx: 0,
    wz: 0,
    pending: null,
    pendingBoat: null,
    pendingStop: -1,
    ox: 0,
    oz: 0,
    yaw: 0,
    fromX: 0,
    fromZ: 0,
    toX: 0,
    toZ: 0,
    turn: 0,
    event: null,
    faceHeading: Number.NaN,
  }
}

export function createRideNav(base: PlayerNav, clock: () => number, ride: RideState = createRideState()): RideNav {
  const pose: TripPose = { x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }
  const other: TripPose = { x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }
  const w = { x: 0, z: 0 }
  const l = { x: 0, z: 0 }
  const d = { x: 0, z: 0 }
  const scratch = base.groundAt(0, 0, {
    y: 0,
    standable: true,
    surface: 'grass',
    speedScale: 1,
    onBridge: false,
    onJetty: false,
  } as GroundSample)

  /** Aboard `boat` at local (lx, lz); `facing` (radians from the bow, boat-local) turns the body, NaN keeps it. */
  function place(boat: TripBoat, lx: number, lz: number, facing = Number.NaN): void {
    ride.boat = boat
    ride.lx = lx
    ride.lz = lz
    boat.poseAt(clock(), pose)
    toWorld(pose, lx, lz, w)
    ride.wx = w.x
    ride.wz = w.z
    ride.ox = ride.fromX = ride.toX = pose.x
    ride.oz = ride.fromZ = ride.toZ = pose.z
    ride.yaw = pose.yaw
    ride.turn = 0
    ride.event = 'boarded'
    // Heading h faces (-sin h, -cos h); the bow is (sin yaw, cos yaw).
    ride.faceHeading = Number.isFinite(facing) ? pose.yaw + facing + Math.PI : Number.NaN
  }

  function ashore(boat: TripBoat, stop: number): void {
    const s = boat.stops[stop]
    const spot = s.stepOff
    // Face up the pier: from the door the body came out of, to where it lands.
    boat.poseAt(clock(), other)
    toWorld(other, s.door[0], s.door[1], w)
    ride.boat = null
    ride.wx = spot[0]
    ride.wz = spot[1]
    ride.turn = 0
    ride.fromX = ride.toX
    ride.fromZ = ride.toZ
    ride.event = 'left'
    ride.faceHeading = Math.atan2(-(spot[0] - w.x), -(spot[1] - w.z))
  }

  function fillDeck(out: PlayerMove | GroundSample, area: DeckArea, boat: TripBoat, lx: number, lz: number): void {
    out.y = deckWorldY(area) + (boat.deckLift ? boat.deckLift(lx, lz) : 0)
    out.surface = 'paving'
    out.speedScale = 1
    out.onBridge = false
    out.onJetty = true
  }

  const nav: RideNav = {
    get solidCount() {
      return base.solidCount
    },
    get buildMs() {
      return base.buildMs
    },
    get bounds() {
      return base.bounds
    },
    ride,
    now: clock,

    poseOf(boat, out) {
      return boat.poseAt(clock(), out)
    },

    board(boat) {
      const now = clock()
      boat.poseAt(now, other)
      if (other.docked < 0) return false
      // Not through a shut gate: only once it has begun to open.
      if (gateOpenAt(boat, now, other.docked) <= 0) return false
      ride.pending = 'board'
      ride.pendingBoat = boat
      ride.pendingStop = other.docked
      return true
    },

    getOff() {
      if (!ride.boat) return false
      const now = clock()
      ride.boat.poseAt(now, other)
      if (other.docked < 0) return false
      if (gateOpenAt(ride.boat, now, other.docked) <= 0) return false
      ride.pending = 'off'
      return true
    },

    carry(x, z, out) {
      if (ride.pending === 'board' && ride.pendingBoat) {
        const boat = ride.pendingBoat
        const stop = boat.stops[ride.pendingStop]
        ride.pending = null
        ride.pendingBoat = null
        const seat = boat.seat
        if (seat) place(boat, seat.at[0], seat.at[1], seat.facing)
        else place(boat, stop.door[0], stop.door[1])
        out.x = ride.wx
        out.z = ride.wz
        return true
      }
      if (ride.pending === 'off' && ride.boat) {
        ride.pending = null
        ride.boat.poseAt(clock(), pose)
        if (pose.docked >= 0) {
          ashore(ride.boat, pose.docked)
          out.x = ride.wx
          out.z = ride.wz
          return true
        }
      }
      ride.pending = null
      const boat = ride.boat
      if (!boat) return false
      // Moved by something else (a teleport, a respawn): the ride is over.
      if (Math.hypot(x - ride.wx, z - ride.wz) > LOST_RIDE) {
        ride.boat = null
        ride.turn = 0
        ride.event = 'left'
        ride.faceHeading = Number.NaN
        return false
      }
      boat.poseAt(clock(), pose)
      // The boat's own motion since the last carry, for the camera.
      ride.fromX = ride.ox
      ride.fromZ = ride.oz
      ride.toX = ride.ox = pose.x
      ride.toZ = ride.oz = pose.z
      ride.turn = turnBetween(ride.yaw, pose.yaw)
      ride.yaw = pose.yaw
      toWorld(pose, ride.lx, ride.lz, w)
      ride.wx = w.x
      ride.wz = w.z
      out.x = w.x
      out.z = w.z
      return true
    },

    groundAt(x, z, out) {
      const boat = ride.boat
      if (boat) {
        boat.poseAt(clock(), pose)
        toLocal(pose, x, z, l)
        const area = areaAt(boat.areas, l.x, l.z, 0.4)
        if (area) {
          fillDeck(out, area, boat, l.x, l.z)
          out.standable = true
          return out
        }
      }
      return base.groundAt(x, z, out)
    },

    canStand(x, z, radius) {
      return base.canStand(x, z, radius)
    },

    move(x, z, dx, dz, radius, out) {
      const boat = ride.boat
      const now = clock()
      if (boat) {
        boat.poseAt(now, pose)
        dirToLocal(pose.yaw, dx, dz, d)
        const tx = ride.lx + d.x
        const tz = ride.lz + d.z
        const gate = gateOpenAt(boat, now, pose.docked)
        // Stepping ashore: out through the door on the pier side, at a stop,
        // once her gate there is open (shut, it blocks like the rail).
        if (pose.docked >= 0 && gate >= GATE_PASSABLE) {
          const stop = boat.stops[pose.docked]
          if (tx * stop.side > boat.sheer - 0.05 && Math.abs(tz - stop.door[1]) < DOOR_HALF && d.x * stop.side > 0) {
            ashore(boat, pose.docked)
            const spot = stop.stepOff
            base.groundAt(spot[0], spot[1], scratch)
            out.x = spot[0]
            out.z = spot[1]
            out.y = scratch.y
            out.hit = false
            out.nx = 0
            out.nz = 0
            out.tag = null
            out.travelled = 1
            out.blocked = false
            out.recovered = false
            out.surface = scratch.surface
            out.speedScale = scratch.speedScale
            out.onBridge = scratch.onBridge
            out.onJetty = scratch.onJetty
            return out
          }
        }
        // Walk the deck: take the step if it lands on deck, else slide along
        // whichever axis does, else stay put.
        let nx = ride.lx
        let nz = ride.lz
        let hit = false
        if (walkAreaAt(boat.areas, tx, tz, gate)) {
          nx = tx
          nz = tz
        } else if (walkAreaAt(boat.areas, tx, ride.lz, gate)) {
          nx = tx
          hit = true
        } else if (walkAreaAt(boat.areas, ride.lx, tz, gate)) {
          nz = tz
          hit = true
        } else {
          hit = true
        }
        const asked = Math.hypot(d.x, d.z)
        const went = Math.hypot(nx - ride.lx, nz - ride.lz)
        ride.lx = nx
        ride.lz = nz
        toWorld(pose, nx, nz, w)
        ride.wx = w.x
        ride.wz = w.z
        const area = areaAt(boat.areas, nx, nz, 0.01) ?? boat.areas[0]
        out.x = w.x
        out.z = w.z
        fillDeck(out, area, boat, nx, nz)
        out.hit = hit
        out.nx = 0
        out.nz = 0
        out.tag = null
        out.travelled = asked > 1e-9 ? Math.min(1, went / asked) : 1
        out.blocked = hit && went < 1e-6
        out.recovered = false
        return out
      }

      // Ashore: walking from a stop's pier spot toward a boat alongside boards it.
      const step = Math.hypot(dx, dz)
      if (step > 1e-6) {
        for (const candidate of TRIP_BOATS) {
          candidate.poseAt(now, other)
          if (other.docked < 0) continue
          // Only through an open gate.
          if (gateOpenAt(candidate, now, other.docked) < GATE_PASSABLE) continue
          const stop = candidate.stops[other.docked]
          const sx = stop.stepOff[0]
          const sz = stop.stepOff[1]
          if (Math.hypot(x - sx, z - sz) > BOARD_REACH) continue
          // Toward the boat: the direction from the pier spot to the door.
          toWorld(other, stop.door[0], stop.door[1], w)
          const ex = w.x - sx
          const ez = w.z - sz
          const el = Math.hypot(ex, ez)
          if ((dx * ex + dz * ez) / (step * el) < 0.7) continue
          // Only once the body is at the pier's edge, i.e. the solver would
          // not let it go any further that way.
          base.move(x, z, dx, dz, radius, out)
          if (out.travelled > 0.5 && Math.hypot(out.x - sx, out.z - sz) < BOARD_REACH) {
            const ahead = Math.hypot(out.x + (dx / step) * 0.6 - w.x, out.z + (dz / step) * 0.6 - w.z)
            if (ahead > 2.2) return out
          }
          place(candidate, stop.door[0], stop.door[1])
          const area = areaAt(candidate.areas, stop.door[0], stop.door[1], 0.01) ?? candidate.areas[0]
          out.x = ride.wx
          out.z = ride.wz
          fillDeck(out, area, candidate, stop.door[0], stop.door[1])
          out.hit = false
          out.nx = 0
          out.nz = 0
          out.tag = null
          out.travelled = 1
          out.blocked = false
          out.recovered = false
          return out
        }
      }
      return base.move(x, z, dx, dz, radius, out)
    },

    recover(x, z, radius, out) {
      if (ride.boat) {
        out.x = ride.wx
        out.z = ride.wz
        return true
      }
      return base.recover(x, z, radius, out)
    },

    solidsNear(x, z, radius) {
      return base.solidsNear(x, z, radius)
    },

    rideView(out) {
      const boat = ride.boat
      const event = ride.event
      ride.event = null
      out.boarded = event === 'boarded'
      out.left = event === 'left'
      out.faceHeading = event ? ride.faceHeading : Number.NaN
      out.aboard = boat !== null
      out.chase = null
      out.turn = 0
      out.fromX = out.toX = ride.toX
      out.fromZ = out.toZ = ride.toZ
      if (!boat) return out.left
      out.fromX = ride.fromX
      out.fromZ = ride.fromZ
      out.toX = ride.toX
      out.toZ = ride.toZ
      out.turn = ride.turn
      // Behind the boat, looking at her bow.
      out.homeYaw = ride.yaw + Math.PI
      out.floorY = TRIP_WATER_Y
      const profile = boat.camera
      if (profile) {
        const c = out.chaseStore
        const [px, py, pz] = profile.pivot
        const cy = Math.cos(ride.yaw)
        const sy = Math.sin(ride.yaw)
        c.aimX = ride.ox + px * cy + pz * sy
        c.aimZ = ride.oz - px * sy + pz * cy
        c.aimY = TRIP_WATER_Y + py + (boat.deckLift ? boat.deckLift(px, pz) : 0)
        c.distance = profile.distance
        c.minDistance = profile.minDistance
        c.maxDistance = profile.maxDistance
        c.pitch = profile.pitch
        c.pitchMin = profile.pitchMin
        c.pitchMax = profile.pitchMax
        out.chase = c
      }
      return true
    },
  }
  return nav
}
