/**
 * THE LENS ON A MOVING FLOOR (a boat being ridden).
 *
 * Two things go wrong with an ordinary follow camera on a boat, and this module
 * is the cure for both, as pure numbers the controller applies:
 *
 *  1. THE BOAT MOVES UNDER THE RIG. The follow springs chase the body, so on a
 *     boat doing 5 m/s the lens trails a metre astern and wobbles as the boat
 *     turns, and the view swings round as the boat comes about (the orbit was
 *     in WORLD yaw). `carryFollowCamera` moves every positional channel of the
 *     rig rigidly with the boat (translate + turn about its origin) and turns
 *     the orbit with it, so the springs only ever see the body's own walking.
 *
 *  2. A LOW CABIN HAS NO ROOM FOR A BOOM. A 3.6 m boom behind a body standing in
 *     a 2.2 m tall ferry cabin puts the lens against the ceiling, in the seats
 *     and through the glazing. A boat can instead declare a CHASE view: the
 *     lens orbits a point on the boat (not the body), far and high enough to
 *     see the boat, the water, the shore and where it is going. The boat's own
 *     hull is never an occluder in that view, so collision is off.
 *
 * The nav fills a `RideView` (see `PlayerNav.rideView`) once a frame; the
 * controller reads it. No three.js, no React: tested in plain node.
 */

import type { FollowCameraConfig, FollowCameraState } from './followCamera'

/** The chase framing, in WORLD terms for this frame (the nav converts the boat-local pivot). */
export type RideChase = {
  /** The point the lens orbits and looks at, world. */
  aimX: number
  aimY: number
  aimZ: number
  /** Boom, metres. */
  distance: number
  minDistance: number
  maxDistance: number
  /** Resting pitch and the pitch range, radians up from level. */
  pitch: number
  pitchMin: number
  pitchMax: number
}

export type RideView = {
  /** True while the body is aboard. */
  aboard: boolean
  /** One-shot: the ride began this frame (stepped aboard, or put aboard by the E prompt). */
  boarded: boolean
  /** One-shot: the body left the boat this frame. */
  left: boolean
  /**
   * Body heading to snap to on a one-shot (`boarded` by the prompt: facing the
   * bow; `left`: facing up the pier, away from the boat). NaN: leave it.
   */
  faceHeading: number
  /** Camera yaw to swing to on boarding: behind the boat, looking at its bow. */
  homeYaw: number
  /** The boat's motion since last frame: its origin from -> to, and the turn, radians. */
  fromX: number
  fromZ: number
  toX: number
  toZ: number
  turn: number
  /**
   * The floor's climb (+) or fall (-) since last frame, metres: a Flash Tower
   * seat (`flashtower/nav.ts`). The rig is lifted with it, rigidly, like the
   * boat's motion above. 0 for anything that stays level.
   */
  lift: number
  /** Still water under the boat, world y: the lens's floor in a chase view. */
  floorY: number
  /** Chase framing, or null for the ordinary follow camera (still carried with the boat). */
  chase: RideChase | null
  /** Storage for `chase`, so filling it never allocates. */
  readonly chaseStore: RideChase
}

export function createRideView(): RideView {
  const chaseStore: RideChase = {
    aimX: 0,
    aimY: 0,
    aimZ: 0,
    distance: 15,
    minDistance: 8,
    maxDistance: 28,
    pitch: 0.3,
    pitchMin: 0.1,
    pitchMax: 1.2,
  }
  return {
    aboard: false,
    boarded: false,
    left: false,
    faceHeading: Number.NaN,
    homeYaw: 0,
    fromX: 0,
    fromZ: 0,
    toX: 0,
    toZ: 0,
    turn: 0,
    lift: 0,
    floorY: 0,
    chase: null,
    chaseStore,
  }
}

/**
 * Move a point rigidly with the boat: about the old origin by `turn` (the same
 * yaw convention the boats use: wx = x + lx cos + lz sin, wz = z - lx sin + lz cos),
 * then onto the new origin. Writes into `out`.
 */
export function carryPoint(view: RideView, x: number, z: number, out: { x: number; z: number }): void {
  const c = Math.cos(view.turn)
  const s = Math.sin(view.turn)
  const dx = x - view.fromX
  const dz = z - view.fromZ
  out.x = view.toX + dx * c + dz * s
  out.z = view.toZ - dx * s + dz * c
}

const p = { x: 0, z: 0 }

/**
 * Carry the whole rig with the boat for one frame: every position channel
 * (springs and their velocities, the outputs, the targets) moved rigidly, and
 * every yaw channel turned by the boat's turn. Nothing is smoothed here: the
 * boat's own motion is not the camera's to lag behind.
 */
export function carryFollowCamera(state: FollowCameraState, view: RideView): void {
  if (view.lift !== 0) liftFollowCamera(state, view.lift)
  const moved = view.toX !== view.fromX || view.toZ !== view.fromZ
  if (!moved && view.turn === 0) return

  carryPoint(view, state.posX.value, state.posZ.value, p)
  state.posX.value = p.x
  state.posZ.value = p.z
  carryPoint(view, state.look.x.value, state.look.z.value, p)
  state.look.x.value = p.x
  state.look.z.value = p.z
  carryPoint(view, state.x, state.z, p)
  state.x = p.x
  state.z = p.z
  carryPoint(view, state.lookX, state.lookZ, p)
  state.lookX = p.x
  state.lookZ = p.z
  carryPoint(view, state.wantX, state.wantZ, p)
  state.wantX = p.x
  state.wantZ = p.z

  if (view.turn !== 0) {
    // Velocities are directions: turn them, do not translate them.
    const c = Math.cos(view.turn)
    const s = Math.sin(view.turn)
    const rot = (a: { velocity: number }, b: { velocity: number }) => {
      const vx = a.velocity
      const vz = b.velocity
      a.velocity = vx * c + vz * s
      b.velocity = -vx * s + vz * c
    }
    rot(state.posX, state.posZ)
    rot(state.look.x, state.look.z)
    state.yaw.value += view.turn
    state.orbitYaw += view.turn
    state.prevOrbitYaw += view.turn
    state.prevHeading += view.turn
  }
}

/**
 * Lift the whole rig by `dy` metres, rigidly: every height channel (spring,
 * output, target, and the feet height the climb feed-forward reads) moves
 * together, so a seat climbing at 4 m/s or falling at 20 is not something the
 * vertical spring chases.
 */
export function liftFollowCamera(state: FollowCameraState, dy: number): void {
  state.posY.value += dy
  state.look.y.value += dy
  state.y += dy
  state.lookY += dy
  state.wantY += dy
  state.prevY += dy
}

/**
 * The rig settings for a chase view: the base camera with the boom, pitch and
 * framing of the chase, the aim ON the pivot (no shoulder truck, no sprint
 * look-ahead, no aim height: the pivot already is the aim). Writes `out`, which
 * the caller keeps, so a frame allocates nothing.
 */
export function rideCameraConfig<T extends FollowCameraConfig>(base: T, chase: RideChase, out: T): T {
  Object.assign(out, base)
  out.distance = chase.distance
  out.minDistance = chase.minDistance
  out.maxDistance = chase.maxDistance
  out.pitch = chase.pitch
  out.pitchMin = chase.pitchMin
  out.pitchMax = chase.pitchMax
  out.sprintDistance = 0
  out.sprintPitch = 0
  out.sprintAimDrop = 0
  out.sprintLookAhead = 0
  out.sprintFov = 0
  out.shoulderOffset = 0
  out.aimHeight = 0
  return out
}

/**
 * The wheel zoom, which is metres off the WALKING boom (about -2 .. +5.4), as
 * metres off the chase boom: the same notches, a bigger step.
 */
export const CHASE_ZOOM_GAIN = 2.5
