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
 *   rideView()  playing, the slot's fixed SHOW ANGLE (showAngle.ts): the whole
 *               ride framed from a 3/4 view a little above, clear of roofs.
 *
 * The figure itself is drawn by `parkBodyPose` (yours) and `parkRemotePose`
 * (others, recognised by standing on an anchor of a slot the room says they
 * hold), both from `rideMotion.ridePose` on the shared clock.
 */

import type { PoseOverride } from '../../../people/realPlayer'
import { createGroundSample, type GroundSample, type PlayerNav } from '../../../navigation/playerNav'
import { serverNow } from '../../../../net/serverClock'
import { createRidePose, ridePose } from './rideMotion'
import { PHONE_CAMERA, cameraProfileFor, readCameraViewport } from '../../../avatar/camera/phoneCamera'
import { SHOW_FOV, SHOW_ORBIT, showAngle, showBoom, showDrop } from './showAngle'
import { PLAY_SLOTS, slotAtPoint, type PlaySlot } from './slots'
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

  /**
   * The way to face on getting off: the slot's own, or the nearest turn from it
   * that leaves the follow camera room behind the body. The lens goes behind
   * the body, and off the end baby swing that was a lamp post a metre back: the
   * view filled with the visitor's own shirt.
   */
  function openHeading(x: number, z: number, heading: number): number {
    let best = heading
    let bestRoom = -1
    // A wide lane first: a post just beside the lens's line pulls it in too.
    for (const width of EXIT_WIDTHS) {
      for (const turn of EXIT_TURNS) {
        const h = heading + turn
        let room = 0.4
        while (room < EXIT_ROOM && base.canStand(x + Math.sin(h) * room, z + Math.cos(h) * room, width)) room += 0.2
        if (room >= EXIT_ROOM) return h
        if (room > bestRoom + 1e-6) {
          bestRoom = room
          best = h
        }
      }
    }
    return best
  }

  function putDown(i: number, out: { x: number; z: number }): void {
    const slot = PLAY_SLOTS[i]
    out.x = slot.exit[0]
    out.z = slot.exit[1]
    if (!base.canStand(out.x, out.z, BODY_RADIUS) && base.recover(out.x, out.z, BODY_RADIUS, exitScratch)) {
      out.x = exitScratch.x
      out.z = exitScratch.z
    }
    state.leftHeading = openHeading(out.x, out.z, slot.exitHeading)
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
      // The slot's SHOW ANGLE (showAngle.ts): one fixed 3/4 view from a little
      // above, on the open side, framing the whole ride. Dragging may turn it
      // SHOW_ORBIT each way; `parkShowLens` springs it back.
      const show = showAngle(slot)
      out.homeYaw = show.yaw
      out.fromX = out.toX = slot.anchor[0]
      out.fromZ = out.toZ = slot.anchor[1]
      out.turn = 0
      out.lift = 0
      out.floorY = 0
      const c = out.chaseStore
      c.aimX = show.aim[0]
      c.aimZ = show.aim[2]
      // A tall, narrow phone screen sees less across: back off to keep it all in.
      c.aimY = show.aim[1] - screenBoom(slot, c)
      c.pitch = show.pitch
      c.pitchMin = show.pitch - SHOW_PITCH_GIVE
      c.pitchMax = show.pitch + SHOW_PITCH_GIVE
      out.chase = c
      return true
    },
  }
  return nav
}

/** Clear ground wanted behind a visitor getting off, metres, and the turns tried for it. */
const EXIT_ROOM = 3.8
/** Half widths of the clear lane tried, widest first, metres. */
const EXIT_WIDTHS = [1, 0.45, 0.25]
const EXIT_TURNS = [0, 30, -30, 60, -60, 90, -90].map((d) => (d * Math.PI) / 180)

/** How far out the wheel or a pinch may push the boom. */
const SHOW_ZOOM_OUT = 1.5
/** How far the show angle's pitch may be dragged either way, radians. */
export const SHOW_PITCH_GIVE = 0.14
/** Seconds after the last drag before the lens springs back to the show angle, and its rate. */
export const SHOW_HOLD_S = 0.9
const SHOW_RETURN = 2.6

/** The boom for this slot on this screen, written as the controller reads it; returns how far to lower the aim. */
function screenBoom(slot: PlaySlot, c: { distance: number; minDistance: number; maxDistance: number }): number {
  const view = readCameraViewport()
  const { width, height } = view
  const profile = cameraProfileFor(view)
  const phone = profile !== 'desktop'
  const fov = profile === 'phone-portrait' ? (PHONE_CAMERA.portrait.fov * Math.PI) / 180 : SHOW_FOV
  const boom = showBoom(slot, fov, width > 0 && height > 0 ? width / height : 16 / 9, phone)
  // On a phone the controller lengthens an open chase by `chaseScale`
  // (`pullBackChase`). The boom above is already the phone's, so hand it over
  // less that, with a leash long enough that the chase always counts as open.
  c.distance = phone ? boom / PHONE_CAMERA.chaseScale : boom
  c.minDistance = c.distance * 0.8
  c.maxDistance = phone ? Math.max(PHONE_CAMERA.chaseOpenBoom, boom * SHOW_ZOOM_OUT) : boom * SHOW_ZOOM_OUT
  return showDrop(slot, fov, boom, phone)
}

/**
 * Keep a playing visitor's lens on the show angle: a drag may turn it up to
 * SHOW_ORBIT either side (and tip it SHOW_PITCH_GIVE), and once let go it
 * springs back. Called by the controller every frame while on a park slot.
 */
export function parkShowLens(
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
  // Keep the orbit's own winding: move it by the change only.
  rig.orbitYaw += next - off
  rig.orbitPitch = pitch
}
