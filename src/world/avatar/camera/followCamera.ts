/**
 * The third-person follow camera, as a pure numeric rig.
 *
 * No three.js, no React, no scene graph: it takes the avatar's state and a
 * configuration, and writes a camera position, a look-at point and a field of
 * view into its own mutable state object. That is not architecture for its own
 * sake — a camera is the one part of a world you cannot verify by looking at a
 * screenshot, so this one is built to be driven for a hundred thousand frames
 * in a bare Node process and have its claims measured.
 *
 * WHAT MAKES IT FEEL LIKE A CAMERA OPERATOR RATHER THAN A CONSTRAINT
 *
 *  - Position and look-at are SEPARATE springs, and the look-at is the faster
 *    of the two. The eye keeps the character framed while the body of the
 *    camera is still catching up, which is exactly what a human operator does
 *    with a shoulder rig: the head turns first.
 *  - Both are critically damped and integrated in closed form (see spring.ts),
 *    so there is no overshoot wobble and the behaviour is identical at 30 and
 *    144 fps.
 *  - The camera's steady-state lag behind a character moving at v is
 *    v * smoothTime — about 0.75 m at a 5.4 m/s sprint. That lag IS the sense
 *    of weight: it builds while you accelerate, holds while you run, and
 *    unwinds to nothing when you stop.
 *  - Distance, height, aim point and field of view all open out with speed, on
 *    their own slow spring. Walking is a close shot over the shoulder;
 *    sprinting is wider, lower and longer, with ~6 degrees more lens, which is
 *    where most of the sensation of speed comes from.
 *  - Collision is a sphere cast from the character to the lens, pulled in HARD
 *    and eased back out slowly after a delay.
 */

import type { ObstacleSet } from './obstacles'
import { EMPTY_OBSTACLES, obstacleDistance, sphereCast } from './obstacles'
import type { Spring } from './spring'
import {
  clamp,
  createSpring,
  easeOutOnly,
  shortestAngle,
  snapSpring,
  stepAngleLag,
  stepAngleSpring,
  stepSpring,
} from './spring'

export type FollowCameraConfig = {
  /** Boom length at a standstill, metres, before the player's own zoom. */
  distance: number
  /** Extra boom at full speed. The shot opens out as you wind up. */
  sprintDistance: number
  minDistance: number
  maxDistance: number

  /** Resting elevation of the boom above the aim point, radians. */
  pitch: number
  /** Added to the resting pitch at full speed. Negative = lower, flatter shot. */
  sprintPitch: number
  pitchMin: number
  pitchMax: number

  /** Aim height above the feet at a standstill, metres. */
  aimHeight: number
  /** Metres the aim point drops at full speed, flattening the shot further. */
  sprintAimDrop: number
  /** Metres the aim point is pushed along the direction of travel at full
   *  speed, so a sprint shows you where you are going rather than where you
   *  are. */
  sprintLookAhead: number
  /** Metres the whole framing is trucked sideways. Positive = character right
   *  of centre, clear ground ahead-left. */
  shoulderOffset: number

  /** Vertical field of view in degrees, at rest and the extra at full speed. */
  fov: number
  sprintFov: number

  /** Spring response times in SECONDS — roughly "how long to arrive". */
  positionSmoothing: number
  /** Response time at full speed. Shorter, or the camera trails off-screen. */
  sprintPositionSmoothing: number
  lookSmoothing: number
  orbitSmoothing: number
  /** How fast the framing responds to a change of gait. Deliberately slow. */
  speedSmoothing: number

  /** Seconds after a manual look before the camera drifts back behind. */
  autoFollowDelay: number
  /** e-folds per second of drift, at rest and the extra at full speed. */
  autoFollowRate: number
  sprintAutoFollowRate: number

  /** Radius of the ball swept from the character to the lens, metres. */
  collisionRadius: number
  /** The boom is never shortened past this. */
  collisionMinDistance: number
  /** Seconds the camera waits, fully clear, before easing back out. */
  collisionReturnDelay: number
  /** e-folds per second of that ease-out. Low: snapping out is jarring. */
  collisionReturnRate: number

  /** The lens never comes closer than this to the ground, metres. */
  minGroundClearance: number
  /** Safety cap on how fast the body of the camera may travel, m/s. */
  maxFollowSpeed: number
}

/**
 * Defaults, framed against the GTA V reference the client supplied: lens behind
 * and a little above the shoulder, tilted down ~11 degrees at a walk so you can
 * read the ground ahead, character a touch right of frame centre.
 */
export const FOLLOW_CAMERA: FollowCameraConfig = {
  distance: 3.6,
  sprintDistance: 1.5,
  minDistance: 1.6,
  maxDistance: 9,

  pitch: 0.2,
  sprintPitch: -0.055,
  pitchMin: -0.2,
  pitchMax: 1.0,

  aimHeight: 1.22,
  sprintAimDrop: 0.16,
  sprintLookAhead: 1.6,
  shoulderOffset: 0.45,

  fov: 55,
  sprintFov: 7,

  positionSmoothing: 0.195,
  sprintPositionSmoothing: 0.14,
  lookSmoothing: 0.085,
  orbitSmoothing: 0.1,
  speedSmoothing: 0.55,

  autoFollowDelay: 1.4,
  autoFollowRate: 1.1,
  sprintAutoFollowRate: 2.6,

  collisionRadius: 0.28,
  collisionMinDistance: 1.0,
  collisionReturnDelay: 0.35,
  collisionReturnRate: 1.8,

  minGroundClearance: 0.5,
  maxFollowSpeed: 90,
}

export type FollowCameraInput = {
  /** Avatar feet, world metres. */
  x: number
  y: number
  z: number
  /** Ground height under the avatar; the lens is kept clear of it. */
  groundY: number
  /** Avatar facing, radians. Forward is (-sin h, 0, -cos h). */
  heading: number
  /** Ground speed, m/s. */
  speed: number
  /** Speed that counts as "full speed" for the framing response. */
  topSpeed: number
  /** The player's own dolly, metres, from the wheel or pinch. */
  zoom: number
  /** Elapsed seconds; only differences are used. */
  time: number
}

export type FollowCameraState = {
  /** Output: where to put the lens. */
  x: number
  y: number
  z: number
  /** Output: where to point it. */
  lookX: number
  lookY: number
  lookZ: number
  /** Output: vertical field of view in degrees. */
  fov: number

  /** Where the player has asked to look, before smoothing. Written by input. */
  orbitYaw: number
  orbitPitch: number
  /** Last time the player steered the camera by hand, in input `time`. */
  lastManualLook: number

  /** Smoothed orbit, the frame the boom actually hangs in. */
  yaw: Spring
  pitch: Spring

  /** 0 at a standstill, 1 at `topSpeed`. Drives every framing change. */
  speedNorm: Spring

  posX: Spring
  posY: Spring
  posZ: Spring
  look: { x: Spring; y: Spring; z: Spring }

  /** Current boom length after collision, and how long it has been clear. */
  boom: number
  clearFor: number

  /** Set to snap everything into place on the next update. */
  needsSnap: boolean

  /** Last frame's heading and gait, so their RATES can be fed forward into the
   *  filters that chase them. Both are physically bounded, which is what makes
   *  inferring them safe. */
  prevHeading: number
  prevSpeedTarget: number
  prevOrbitYaw: number
  prevPitchTarget: number

  /** Diagnostics: the last distance collision asked for, and the raw desire. */
  desiredBoom: number
  collidedBoom: number
}

/**
 * Caps on the inferred rates above. The avatar's own turn is rate-limited to
 * 7.5 rad/s by the controller, and the gait ramp cannot cross 0..1 faster than
 * a few times a second, so these are physical bounds rather than fudge factors
 * — but they are still CAPS, because a teleport must not be read as a turn at
 * four hundred radians a second and fed forward as one.
 */
const MAX_HEADING_RATE = 8
const MAX_GAIT_RATE = 30
/** Radians a second of hand-driven orbit that still counts as a real spin. */
const MAX_ORBIT_RATE = 12

export function createFollowCamera(
  cfg: FollowCameraConfig = FOLLOW_CAMERA,
  heading = 0,
): FollowCameraState {
  return {
    x: 0,
    y: 0,
    z: 0,
    lookX: 0,
    lookY: 0,
    lookZ: 0,
    fov: cfg.fov,

    orbitYaw: heading,
    orbitPitch: cfg.pitch,
    lastManualLook: Number.NEGATIVE_INFINITY,

    yaw: createSpring(heading),
    pitch: createSpring(cfg.pitch),
    speedNorm: createSpring(0),

    posX: createSpring(0),
    posY: createSpring(0),
    posZ: createSpring(0),
    look: { x: createSpring(0), y: createSpring(0), z: createSpring(0) },

    boom: cfg.distance,
    clearFor: 0,

    needsSnap: true,
    prevHeading: heading,
    prevSpeedTarget: 0,
    prevOrbitYaw: heading,
    prevPitchTarget: cfg.pitch,
    desiredBoom: cfg.distance,
    collidedBoom: cfg.distance,
  }
}

/** Orbit the camera by hand. Deltas in radians; pitch is clamped. */
export function orbitFollowCamera(
  state: FollowCameraState,
  cfg: FollowCameraConfig,
  deltaYaw: number,
  deltaPitch: number,
  time: number,
): void {
  if (deltaYaw === 0 && deltaPitch === 0) return
  state.orbitYaw += deltaYaw
  state.orbitPitch = clamp(state.orbitPitch + deltaPitch, cfg.pitchMin, cfg.pitchMax)
  state.lastManualLook = time
}

/* ------------------------------------------------------------------ *
 * Scratch. Module-level, because the whole point is that `update` does
 * not allocate — not one object, not one closure, sixty times a second
 * for the length of a session.
 * ------------------------------------------------------------------ */

let aimX = 0
let aimY = 0
let aimZ = 0
let boomX = 0
let boomY = 0
let boomZ = 0
let wantX = 0
let wantY = 0
let wantZ = 0

/**
 * Where the lens WANTS to be this frame, before any smoothing: the aim point,
 * plus the boom, pulled in by collision and lifted clear of the ground.
 * Writes `aim*` and `want*`; returns nothing.
 */
function solveDesired(
  state: FollowCameraState,
  cfg: FollowCameraConfig,
  input: FollowCameraInput,
  obstacles: ObstacleSet,
  dt: number,
): void {
  const fast = state.speedNorm.value

  // Aim point. Trucked sideways by the shoulder offset (camera AND target by
  // the same vector, so the character sits off-centre rather than the camera
  // simply rotating to re-centre them), and pushed forward with speed.
  const yaw = state.yaw.value
  const sinYaw = Math.sin(yaw)
  const cosYaw = Math.cos(yaw)
  // Camera-right in world terms, for a camera looking along (-sin, 0, -cos).
  const rightX = cosYaw
  const rightZ = -sinYaw

  aimY = input.y + cfg.aimHeight - cfg.sprintAimDrop * fast

  /*
   * The shoulder truck and the speed look-ahead move the aim point off the
   * character, and THAT POINT HAS TO STAY OUT OF THE SCENERY. It is the origin
   * of every collision cast below, and a cast whose origin is already buried
   * has no legal answer — which is how, before this clamp, walking briskly past
   * the east wall of the play fort pushed the aim 1.25 m into the wall, took
   * collision out of the loop entirely, and let the lens sit 1.76 m inside a
   * climbing tower. Found by the sweep in the numerical tests, not by eye.
   *
   * So the offset is itself swept: cast from the character's own chest point
   * along it, and keep only as much of it as fits.
   */
  let offX = -rightX * cfg.shoulderOffset - Math.sin(input.heading) * cfg.sprintLookAhead * fast
  let offZ = -rightZ * cfg.shoulderOffset - Math.cos(input.heading) * cfg.sprintLookAhead * fast
  const offLength = Math.sqrt(offX * offX + offZ * offZ)

  if (
    offLength > 1e-6 &&
    (obstacles.boxes.length > 0 || obstacles.cylinders.length > 0)
  ) {
    const hit = sphereCast(
      obstacles,
      input.x,
      aimY,
      input.z,
      offX / offLength,
      0,
      offZ / offLength,
      offLength,
      cfg.collisionRadius,
    )
    if (hit < offLength) {
      // Back off a further 5 cm so the boom cast below starts comfortably
      // clear rather than exactly on the tolerance.
      const keep = Math.max(0, hit - 0.05) / offLength
      offX *= keep
      offZ *= keep
    }
  }

  aimX = input.x + offX
  aimZ = input.z + offZ

  // Boom direction: straight back from the aim point, up by the pitch.
  const pitch = state.pitch.value
  const cosPitch = Math.cos(pitch)
  boomX = sinYaw * cosPitch
  boomY = Math.sin(pitch)
  boomZ = cosYaw * cosPitch

  const desired = clamp(
    cfg.distance + cfg.sprintDistance * fast + input.zoom,
    cfg.minDistance,
    cfg.maxDistance,
  )
  state.desiredBoom = desired

  /* ---------------- collision ---------------- */

  let allowed = desired
  if (obstacles.boxes.length > 0 || obstacles.cylinders.length > 0) {
    // If the aim point itself is buried in scenery the cast degenerates: the
    // ball is already touching at t = 0 and every distance reads as a hit. Walk
    // the origin is NOT a case to solve by shortening the boom to nothing — the
    // player is standing inside the fort's hull and wants to see out — so we
    // detect it and leave the boom alone.
    const atOrigin = obstacleDistance(obstacles, aimX, aimY, aimZ) - cfg.collisionRadius
    if (atOrigin > 1e-3) {
      const hit = sphereCast(
        obstacles,
        aimX,
        aimY,
        aimZ,
        boomX,
        boomY,
        boomZ,
        desired,
        cfg.collisionRadius,
      )
      if (hit < desired) allowed = Math.max(cfg.collisionMinDistance, hit)
    }
  }
  state.collidedBoom = allowed

  // In at once — a wall must not be allowed to swallow the lens for even one
  // frame. Out only after a beat, and slowly.
  if (allowed <= state.boom) {
    state.boom = allowed
    state.clearFor = 0
  } else {
    state.clearFor += dt
    if (state.clearFor >= cfg.collisionReturnDelay) {
      state.boom = easeOutOnly(state.boom, allowed, cfg.collisionReturnRate, dt)
    }
  }

  wantX = aimX + boomX * state.boom
  wantY = aimY + boomY * state.boom
  wantZ = aimZ + boomZ * state.boom

  // Last line of defence on the floor. The sphere cast does not know about the
  // ground plane (it is not scenery, it is everywhere), and a low pitch puts
  // the lens below the aim point, so clamp.
  const floor = input.groundY + cfg.minGroundClearance
  if (wantY < floor) wantY = floor
}

/** Put the camera exactly where it wants to be, with no motion. */
export function snapFollowCamera(
  state: FollowCameraState,
  cfg: FollowCameraConfig,
  input: FollowCameraInput,
  obstacles: ObstacleSet = EMPTY_OBSTACLES,
): void {
  snapSpring(state.yaw, state.orbitYaw)
  snapSpring(state.pitch, state.orbitPitch)
  snapSpring(state.speedNorm, clamp(input.speed / Math.max(input.topSpeed, 0.001), 0, 1))
  state.prevHeading = input.heading
  state.prevSpeedTarget = state.speedNorm.value
  state.prevOrbitYaw = state.orbitYaw
  state.prevPitchTarget = state.pitch.value
  state.boom = clamp(
    cfg.distance + cfg.sprintDistance * state.speedNorm.value + input.zoom,
    cfg.minDistance,
    cfg.maxDistance,
  )
  state.clearFor = cfg.collisionReturnDelay

  solveDesired(state, cfg, input, obstacles, 0)

  snapSpring(state.posX, wantX)
  snapSpring(state.posY, wantY)
  snapSpring(state.posZ, wantZ)
  snapSpring(state.look.x, aimX)
  snapSpring(state.look.y, aimY)
  snapSpring(state.look.z, aimZ)

  state.x = wantX
  state.y = wantY
  state.z = wantZ
  state.lookX = aimX
  state.lookY = aimY
  state.lookZ = aimZ
  state.fov = cfg.fov + cfg.sprintFov * state.speedNorm.value
  state.needsSnap = false
}

/**
 * Advance the rig by `dt` seconds. Allocation-free, and safe for dt of 0.
 */
export function updateFollowCamera(
  state: FollowCameraState,
  cfg: FollowCameraConfig,
  input: FollowCameraInput,
  dt: number,
  obstacles: ObstacleSet = EMPTY_OBSTACLES,
): void {
  if (state.needsSnap || !Number.isFinite(state.x)) {
    snapFollowCamera(state, cfg, input, obstacles)
    return
  }
  if (!(dt > 0)) return

  /* ---------------- gait, and the framing that hangs off it ---------------- */

  const topSpeed = Math.max(input.topSpeed, 0.001)
  const fastTarget = clamp(input.speed / topSpeed, 0, 1)
  const gaitVelBefore = state.speedNorm.velocity
  const gaitRate = clamp((fastTarget - state.prevSpeedTarget) / dt, -MAX_GAIT_RATE, MAX_GAIT_RATE)
  state.prevSpeedTarget = fastTarget
  stepSpring(
    state.speedNorm,
    fastTarget,
    cfg.speedSmoothing,
    dt,
    Number.POSITIVE_INFINITY,
    gaitRate,
  )
  const fast = state.speedNorm.value

  /* ---------------- auto-follow ---------------- */

  // Drift back behind the avatar once the player has stopped steering. Faster
  // at a run, because at a run you need to see where you are going; at a walk
  // it should be slow enough that you can look at a stall as you pass it.
  const headingRate = clamp(
    shortestAngle(state.prevHeading, input.heading) / dt,
    -MAX_HEADING_RATE,
    MAX_HEADING_RATE,
  )
  state.prevHeading = input.heading

  if (input.speed > 0.2 && input.time - state.lastManualLook > cfg.autoFollowDelay) {
    const rate = cfg.autoFollowRate + cfg.sprintAutoFollowRate * fast
    state.orbitYaw = stepAngleLag(state.orbitYaw, input.heading, rate, dt, headingRate)
  }

  /* ---------------- orbit ---------------- */

  // The orbit is a ramp whenever the player is dragging or the stick is held, so
  // its rate is fed forward too. Clamped, because a pointer-capture glitch that
  // reports a thousand pixels in one event must not be read as a real spin.
  const orbitRate = clamp(
    shortestAngle(state.prevOrbitYaw, state.orbitYaw) / dt,
    -MAX_ORBIT_RATE,
    MAX_ORBIT_RATE,
  )
  state.prevOrbitYaw = state.orbitYaw

  const yawVelBefore = state.yaw.velocity
  const pitchVelBefore = state.pitch.velocity

  const pitchTarget = clamp(
    state.orbitPitch + cfg.sprintPitch * fast,
    cfg.pitchMin,
    cfg.pitchMax,
  )
  const pitchTargetRate = clamp(
    (pitchTarget - state.prevPitchTarget) / dt,
    -MAX_ORBIT_RATE,
    MAX_ORBIT_RATE,
  )
  state.prevPitchTarget = pitchTarget

  stepAngleSpring(
    state.yaw,
    state.orbitYaw,
    cfg.orbitSmoothing,
    dt,
    Number.POSITIVE_INFINITY,
    orbitRate,
  )
  stepSpring(
    state.pitch,
    pitchTarget,
    cfg.orbitSmoothing,
    dt,
    Number.POSITIVE_INFINITY,
    pitchTargetRate,
  )

  /* ---------------- where it wants to be ---------------- */

  solveDesired(state, cfg, input, obstacles, dt)

  /* ---------------- the two springs that carry the feel ---------------- */

  // The body of the camera: slower, so it lags under acceleration and settles
  // when you stop. Tightens a little at speed or it trails out of the shot.
  const positionSmoothing =
    cfg.positionSmoothing + (cfg.sprintPositionSmoothing - cfg.positionSmoothing) * fast

  /*
   * Both springs are told HOW FAST THEIR TARGET IS MOVING, which is what makes
   * the closed form above exact rather than merely exact-for-a-stationary-
   * target. It changes nothing about the feel — the v * smoothTime lag that
   * gives the camera its weight is a property of the differential equation, not
   * of the integrator — it only stops that lag being measured in frames.
   *
   * The velocity is assembled from terms we already know exactly, NOT inferred
   * by differencing the target. That distinction matters: differencing would
   * pick up the one-frame step the boom takes when collision snaps it inward,
   * read it as 120 m/s, and fling the lens. So:
   *
   *   - the body's own velocity, from heading and speed;
   *   - the boom swinging round as the orbit turns, from the yaw and pitch
   *     springs' OWN velocities (which is the nice thing about a second-order
   *     filter: it already knows how fast it is going);
   *   - and the shoulder truck rotating with the yaw.
   *
   * Deliberately absent: any term for the boom getting LONGER or SHORTER. That
   * is the collision channel, and it is the one that steps.
   */
  const bodyVelX = -Math.sin(input.heading) * input.speed
  const bodyVelZ = -Math.cos(input.heading) * input.speed

  /*
   * MIDPOINT rates. The springs' velocities are read after their own step, so
   * using them raw would describe the END of the interval and leave a residual
   * O(dt) error in everything that hangs off the orbit — which is most of the
   * boom. Averaging the start and end velocities is the trapezium rule and
   * costs two additions. Worth it: on a 0.8 rad/s hand-held orbit it took the
   * 60-vs-144 Hz spread from 15.5 mm to the figure quoted in the test output.
   */
  const yawRate = (yawVelBefore + state.yaw.velocity) * 0.5
  const pitchRate = (pitchVelBefore + state.pitch.velocity) * 0.5
  const sinY = Math.sin(state.yaw.value)
  const cosY = Math.cos(state.yaw.value)
  const sinP = Math.sin(state.pitch.value)
  const cosP = Math.cos(state.pitch.value)
  const boom = state.boom

  // d/dt of the shoulder truck: right = (cos yaw, -sin yaw), so the aim point
  // swings at yawRate * shoulderOffset as the orbit turns.
  const truckVelX = yawRate * cfg.shoulderOffset * sinY
  const truckVelZ = yawRate * cfg.shoulderOffset * cosY

  // d/dt of the framing that opens out with the gait. The gait filter is itself
  // a spring, so its rate of change is sitting right there in its velocity.
  const gaitVel = (gaitVelBefore + state.speedNorm.velocity) * 0.5
  const leadVel = cfg.sprintLookAhead * gaitVel

  const aimVelX = bodyVelX + truckVelX - Math.sin(input.heading) * leadVel
  const aimVelY = -cfg.sprintAimDrop * gaitVel
  const aimVelZ = bodyVelZ + truckVelZ - Math.cos(input.heading) * leadVel

  /*
   * d/dt of boomDir * boom. The LENGTH term is included only while the boom is
   * at its uncollided length: when collision owns the length it steps rather
   * than flows, and feeding a step forward as a velocity is exactly how a
   * camera flings itself across a courtyard.
   */
  const lengthVel =
    Math.abs(state.boom - state.desiredBoom) < 1e-6 ? cfg.sprintDistance * gaitVel : 0

  const camVelX =
    aimVelX +
    boom * (yawRate * cosY * cosP - pitchRate * sinY * sinP) +
    lengthVel * sinY * cosP
  const camVelY = aimVelY + boom * pitchRate * cosP + lengthVel * sinP
  const camVelZ =
    aimVelZ +
    boom * (-yawRate * sinY * cosP - pitchRate * cosY * sinP) +
    lengthVel * cosY * cosP

  stepSpring(state.posX, wantX, positionSmoothing, dt, cfg.maxFollowSpeed, camVelX)
  stepSpring(state.posY, wantY, positionSmoothing, dt, cfg.maxFollowSpeed, camVelY)
  stepSpring(state.posZ, wantZ, positionSmoothing, dt, cfg.maxFollowSpeed, camVelZ)

  // The eye: faster, and aimed at the RAW aim point rather than the smoothed
  // camera's idea of it, so the character stays framed through the lag.
  stepSpring(state.look.x, aimX, cfg.lookSmoothing, dt, cfg.maxFollowSpeed, aimVelX)
  stepSpring(state.look.y, aimY, cfg.lookSmoothing, dt, cfg.maxFollowSpeed, aimVelY)
  stepSpring(state.look.z, aimZ, cfg.lookSmoothing, dt, cfg.maxFollowSpeed, aimVelZ)

  let x = state.posX.value
  let y = state.posY.value
  let z = state.posZ.value

  /*
   * THE LAG IS NOT EXEMPT FROM COLLISION. Shortening the boom only fixes where
   * the camera is HEADING; the smoothed body of the camera trails behind that
   * point, and when you walk briskly up to the fort the trailing position is
   * exactly where the wall is. So the final position gets its own sphere cast,
   * from the aim point out to wherever the springs have put it. This is the
   * invariant the numerical tests assert — not "the boom was shortened", but
   * "the lens is outside every obstacle, on every frame".
   */
  if (obstacles.boxes.length > 0 || obstacles.cylinders.length > 0) {
    let dx = x - aimX
    let dy = y - aimY
    let dz = z - aimZ
    const span = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (span > 1e-4 && obstacleDistance(obstacles, aimX, aimY, aimZ) > cfg.collisionRadius) {
      dx /= span
      dy /= span
      dz /= span
      const hit = sphereCast(obstacles, aimX, aimY, aimZ, dx, dy, dz, span, cfg.collisionRadius)
      if (hit < span) {
        x = aimX + dx * hit
        y = aimY + dy * hit
        z = aimZ + dz * hit
        // Write back, or the spring integrates from a position it is not at and
        // the clamp has to fight the same metre of travel every frame.
        state.posX.value = x
        state.posY.value = y
        state.posZ.value = z
      }
    }
  }

  // The springs can carry the lens below the floor on the way to a point that
  // is itself legal — a step down a kerb, say. Clamp the OUTPUT too, and bleed
  // the velocity so the spring does not keep pushing into the ground.
  const floor = input.groundY + cfg.minGroundClearance
  if (y < floor) {
    y = floor
    state.posY.value = floor
    if (state.posY.velocity < 0) state.posY.velocity = 0
  }

  /* ---------------- NaN containment ---------------- */

  // Nothing above can produce a NaN from finite input, but a NaN arriving from
  // outside (a bad ground function, an un-initialised avatar) would otherwise
  // be permanent: it poisons the springs and the view matrix, and the screen
  // goes black with no way back. One check, and a reset, is cheap insurance.
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(z) ||
    !Number.isFinite(state.look.x.value) ||
    !Number.isFinite(state.look.y.value) ||
    !Number.isFinite(state.look.z.value)
  ) {
    state.needsSnap = true
    if (
      Number.isFinite(input.x) &&
      Number.isFinite(input.y) &&
      Number.isFinite(input.z) &&
      Number.isFinite(input.heading)
    ) {
      state.orbitYaw = Number.isFinite(state.orbitYaw) ? state.orbitYaw : input.heading
      state.orbitPitch = Number.isFinite(state.orbitPitch) ? state.orbitPitch : cfg.pitch
      snapFollowCamera(state, cfg, input, obstacles)
    }
    return
  }

  state.x = x
  state.y = y
  state.z = z
  state.lookX = state.look.x.value
  state.lookY = state.look.y.value
  state.lookZ = state.look.z.value
  state.fov = cfg.fov + cfg.sprintFov * fast
}

/** Metres the lens is currently trailing behind where it wants to be. */
export function followLag(state: FollowCameraState): number {
  const dx = state.x - wantX
  const dy = state.y - wantY
  const dz = state.z - wantZ
  return Math.sqrt(dx * dx + dy * dy + dz * dz)
}
