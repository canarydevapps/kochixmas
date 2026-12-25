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
 *  - A LANDING has weight. The rig is bolted to a body, and a body that has
 *    just fallen 2.4 m off the jetty head arrives at 6.9 m/s; a mount with any
 *    compliance at all dips and settles. `landFollowCamera` is that channel —
 *    see the block comment above it for why it is strictly additive and why
 *    that is what keeps it out of the follow spring's way.
 */

import type { ObstacleSet } from './obstacles'
import { EMPTY_OBSTACLES, obstacleCount, obstacleDistance, sphereCast } from './obstacles'
import type { Spring } from './spring'
import {
  clamp,
  createSpring,
  dampFactor,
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

  /* ---- the landing channel; see `landFollowCamera` ---- */

  /**
   * Metres per second of DOWNWARD LENS VELOCITY handed to the settle spring per
   * metre per second of impact. Dimensionless: it is how much of the body's
   * arrival the mount passes on rather than absorbs.
   *
   * The peak dip that follows is `landingKick * v / (omega * e)` with
   * `omega = 2 / landingSmoothing` — 0.34 and 0.26 s put a 6.9 m/s arrival
   * (the 2.4 m jetty head) 112 mm down at its lowest, and a 2.2 m/s hop 36 mm.
   */
  landingKick: number
  /** Settle time of that dip, seconds. ~0.13 s down, ~0.5 s back. */
  landingSmoothing: number
  /** Hard ceiling on the dip, metres, whatever arrives. */
  landingMaxDrop: number
  /**
   * Impacts below this are not a landing, m/s. The gait's own flight phase ends
   * at around 1 m/s and a sprint stride a little above that, so a threshold
   * here is the difference between a camera with weight and a camera that
   * shakes once per stride. 2.2 m/s is a 0.25 m drop — a kerb.
   */
  landingMinVelocity: number
  /**
   * The kick saturates here, m/s. A 10 m fall is already past anything the site
   * contains; past that the response must stop growing rather than fling the
   * lens on the frame a teleport or a NaN is read as an arrival.
   */
  landingMaxVelocity: number
}

/**
 * Defaults, framed against the GTA V reference the client supplied: lens behind
 * and a little above the shoulder, tilted down ~11 degrees at a walk so you can
 * read the ground ahead, character a touch right of frame centre.
 */
export const FOLLOW_CAMERA: FollowCameraConfig = {
  distance: 3.6,
  // Pull-back and FOV widening at the 13.5 m/s player sprint (avatar/speed.ts):
  // 1.5 m / +7 deg were sized for a 5.4 m/s sprint and read as no change at all.
  sprintDistance: 2.2,
  minDistance: 1.6,
  maxDistance: 9,

  pitch: 0.2,
  sprintPitch: -0.055,
  pitchMin: -0.2,
  pitchMax: 1.0,

  aimHeight: 1.22,
  sprintAimDrop: 0.16,
  sprintLookAhead: 2.3,
  shoulderOffset: 0.45,

  fov: 55,
  sprintFov: 11,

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

  landingKick: 0.34,
  landingSmoothing: 0.26,
  landingMaxDrop: 0.16,
  landingMinVelocity: 2.2,
  landingMaxVelocity: 14,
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
  /**
   * Ground height anywhere, for keeping the LENS clear of the floor.
   *
   * `groundY` is the floor under the CHARACTER, and on the flat the two are the
   * same thing. On a grade they are not, and the difference is a camera that
   * clips the deck: walking down the jetty's 1:5.16 gangway the ground behind
   * the player is 0.70 m higher than the ground under them over a 3.6 m boom,
   * which is 0.20 m more than the whole ground clearance. Optional, because a
   * caller with no terrain function at all should still get a working camera —
   * it then falls back to `groundY`, which is what the rig did before.
   */
  groundAt?: (x: number, z: number) => number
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
  /**
   * Metres the boom is currently held IN below what the framing asked for.
   *
   * The collision channel used to be expressed as an absolute boom length that
   * eased towards whatever was allowed. That conflated two completely different
   * things: a wall shortening the boom, which must bite instantly and relax
   * slowly, and the shot opening out with speed, which is already smooth
   * because it hangs off the gait spring. Winding up to a sprint lengthens the
   * boom by 1.5 m, so EVERY departure from a standstill looked to that code
   * like a wall that had just cleared — and the boom spent the whole run
   * crawling out behind the framing at 1.8 e-folds a second, under a
   * first-order ease that is only exact for a target holding still. Measured as
   * 6.1 mm of the 9.9 mm total 30-vs-60 Hz divergence, and as a dead feed-
   * forward channel (`lengthVel` was permanently zero), which is where the
   * 50 mm of settle-back after a stop came from. Tracking the DEFICIT separates
   * them: the framing passes straight through, collision still eases.
   */
  boomDeficit: number

  /**
   * The landing settle, metres, NEGATIVE DOWNWARD, with its own velocity.
   *
   * Added to the lens AFTER the follow springs rather than folded into their
   * target — see `landFollowCamera`. Its target is a dead zero, which is what
   * makes it exact at any timestep: `stepSpring` against a stationary target is
   * identical bit-for-bit however the interval is cut up.
   */
  landing: Spring

  /** Set to snap everything into place on the next update. */
  needsSnap: boolean

  /** Last frame's heading and gait, so their RATES can be fed forward into the
   *  filters that chase them. Both are physically bounded, which is what makes
   *  inferring them safe. */
  prevHeading: number
  prevSpeedTarget: number
  prevOrbitYaw: number
  prevPitchTarget: number
  /** Last frame's body speed, so the body velocity can be read at the interval
   *  MIDPOINT rather than at its end. See `updateFollowCamera`. */
  prevSpeed: number
  /** Last frame's feet height, for the character's VERTICAL velocity. Walking a
   *  grade moves the aim point up or down and the eye has to be told. */
  prevY: number

  /** Diagnostics: the last distance collision asked for, and the raw desire. */
  desiredBoom: number
  collidedBoom: number
  /**
   * Where the lens wanted to be this frame, before the follow springs. On the
   * state rather than in a module-scoped scratch variable so a test can ask
   * whether the springs ever went PAST their own target — which is the only
   * honest statement of "no overshoot" for a rig whose target moves.
   */
  wantX: number
  wantY: number
  wantZ: number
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
/**
 * Metres a second of climb or FALL that is still a body, not a teleport.
 *
 * It was 6, sized off the steepest walkable surface in the world — the jetty
 * gangway at 1:5.16, which at a 5.4 m/s sprint is 1.05 m/s of climb. That was
 * the right bound for a world where the feet were glued to the ground, and it
 * stopped being right the moment the body got gravity: stepping off the 2.4 m
 * jetty head arrives at sqrt(2 g h) = 6.86 m/s, so the clamp bit on the real
 * motion and fed the eye 6 m/s while the character fell at 6.9. A feed-forward
 * velocity that is wrong by W leaves the spring's reconstructed start W*dt out,
 * and an error proportional to dt is a different camera at every frame rate —
 * the exact defect class this rig spent nine fixes removing.
 *
 * 25 m/s is a 32 m fall, which is past anything the site contains in any
 * direction, so it is a teleport guard again rather than a working limit.
 */
const MAX_RISE_RATE = 25
/** How far inside its own ball a sphere cast's origin has to be before the cast
 *  is abandoned rather than shrunk. One centimetre. */
const CAST_MARGIN = 0.01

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
    boomDeficit: 0,

    landing: createSpring(0),

    needsSnap: true,
    prevHeading: heading,
    prevSpeedTarget: 0,
    prevOrbitYaw: heading,
    prevPitchTarget: cfg.pitch,
    prevSpeed: 0,
    prevY: 0,
    desiredBoom: cfg.distance,
    collidedBoom: cfg.distance,
    wantX: 0,
    wantY: 0,
    wantZ: 0,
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

/**
 * THE BODY LANDED. Dip the lens and let it settle.
 *
 * `impactVelocity` is the body's DOWNWARD speed at contact in m/s, from the
 * physics layer — not a guess from the gait, and not a lookup against the
 * horizontal speed. 2.4 m of jetty freeboard is 6.86 m/s; a kerb is 2.2; the
 * end of a sprint stride's flight is about 1.2 and is deliberately below the
 * threshold.
 *
 * WHY A VELOCITY KICK AND NOT A SCRIPTED CURVE. A shake is a curve somebody
 * authored, and it is instantly recognisable as one: the same shape every time,
 * the same duration whatever happened, and a discontinuity at both ends. What a
 * real mount does is take the body's velocity through its compliance and give it
 * back over the next few tenths. So this sets the settle spring's VELOCITY and
 * lets the spring do the rest — one impulse response, critically damped, whose
 * amplitude and whose timing are both consequences of how hard you hit rather
 * than of an animation curve. Position is untouched, so the lens does not jump
 * on the landing frame: it starts moving, which is what weight looks like.
 *
 * WHY IT IS APPLIED AFTER THE FOLLOW SPRINGS AND NOT TO THEIR TARGET. Folding
 * the dip into `wantY` would put it through a second filter of smoothTime
 * 0.195 s, which would swallow most of a 0.13 s response and leave the SHAPE
 * owned by the follow spring instead of by this one — and it would then have to
 * be fed forward into `camVelY` to keep the rig second order, which is a term
 * that has to be right at the interval midpoint or the whole frame-rate
 * independence argument goes. Adding it to the output instead means the follow
 * spring never sees it at all: the landing channel cannot perturb the lag, the
 * collision cast, the NaN guard or the 30-vs-60 Hz divergence, and the proof is
 * that the two channels are literally separate state. What it still passes
 * through is the final sphere cast and the ground clamp, which are applied
 * after it — a camera is not allowed to settle into a handrail.
 *
 * Returns the metres per second of dip actually handed to the spring (0 when
 * the impact was below the threshold), so a caller or a test can see whether an
 * arrival registered.
 */
export function landFollowCamera(
  state: FollowCameraState,
  cfg: FollowCameraConfig,
  impactVelocity: number,
): number {
  if (!Number.isFinite(impactVelocity)) return 0
  const v = Math.abs(impactVelocity)
  if (!(v > cfg.landingMinVelocity)) return 0
  const kick = cfg.landingKick * Math.min(v, cfg.landingMaxVelocity)
  state.landing.velocity -= kick
  /*
   * Cap the ACCUMULATED velocity, not just this one kick. Two arrivals inside
   * one settle — a bounce down a flight of steps — must read as a heavier
   * landing than either alone and still not as a catapult.
   */
  const ceiling = cfg.landingKick * cfg.landingMaxVelocity
  if (state.landing.velocity < -ceiling) state.landing.velocity = -ceiling
  return kick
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
 * The biggest ball that can be swept from (x, y, z) without already touching
 * something — capped at the configured collision radius.
 *
 * A sphere cast whose origin is already inside the swept ball's reach
 * degenerates: it touches at t = 0, reports a hit at zero distance, and
 * collapses the boom. The old guard was a FLAT one — if the nearest surface was
 * closer than the full 0.28 m sweep radius, skip collision entirely — and it
 * was correct for the case it was written for, a player standing inside the
 * play fort's hull who wants to see out.
 *
 * It stopped being correct the moment the bridge and the jetty handrails
 * entered the table, because a handrail is the thing people deliberately stand
 * AGAINST. A player 0.25 m off a rail put the aim point inside the guard, which
 * switched the whole of camera collision off — boom cast and final-position
 * cast both — and the lens then flew straight through the next bin, lamp or
 * kiosk it met. Measured on the bridge: 191 mm into a litter bin while leaning
 * on the parapet, with the full table loaded and every cast silently disabled.
 *
 * Shrinking the ball instead of abandoning the cast keeps collision live right
 * up to the surface: next to a rail the camera sweeps a 24 cm ball, touching it
 * a 1 cm one, and only a lens whose origin is genuinely INSIDE geometry gives
 * up — which is the case the guard was for, and the only one it now covers.
 */
function sweepRadius(
  obstacles: ObstacleSet,
  cfg: FollowCameraConfig,
  x: number,
  y: number,
  z: number,
): number {
  if (obstacleCount(obstacles) === 0) return 0
  const clear = obstacleDistance(obstacles, x, y, z) - CAST_MARGIN
  return clear < cfg.collisionRadius ? clear : cfg.collisionRadius
}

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

  const offSweep = sweepRadius(obstacles, cfg, input.x, aimY, input.z)
  if (offLength > 1e-6 && offSweep > 0) {
    const hit = sphereCast(
      obstacles,
      input.x,
      aimY,
      input.z,
      offX / offLength,
      0,
      offZ / offLength,
      offLength,
      offSweep,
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
  const sweep = sweepRadius(obstacles, cfg, aimX, aimY, aimZ)
  if (sweep > 0) {
    const hit = sphereCast(
      obstacles,
      aimX,
      aimY,
      aimZ,
      boomX,
      boomY,
      boomZ,
      desired,
      sweep,
    )
    if (hit < desired) allowed = Math.max(cfg.collisionMinDistance, hit)
  }
  state.collidedBoom = allowed

  /*
   * The collision channel, as a DEFICIT against the framing rather than as an
   * absolute length — see `boomDeficit`. In at once: a wall must not be allowed
   * to swallow the lens for even one frame. Out only after a beat, and slowly,
   * because springing back out the moment a wall clears is the single most
   * jarring thing a follow camera can do.
   *
   * The ease is first order, which is exact only for a target holding still —
   * and a deficit's target DOES hold still: it is `wantDeficit`, which is zero
   * whenever nothing is in the way and constant while a wall is. That is the
   * whole reason for expressing it this way round.
   */
  const wantDeficit = desired - allowed
  if (wantDeficit >= state.boomDeficit) {
    state.boomDeficit = wantDeficit
    state.clearFor = 0
  } else {
    state.clearFor += dt
    if (state.clearFor >= cfg.collisionReturnDelay) {
      state.boomDeficit +=
        (wantDeficit - state.boomDeficit) * dampFactor(cfg.collisionReturnRate, dt)
    }
  }
  state.boom = Math.max(cfg.collisionMinDistance, desired - state.boomDeficit)

  wantX = aimX + boomX * state.boom
  wantY = aimY + boomY * state.boom
  wantZ = aimZ + boomZ * state.boom

  // Last line of defence on the floor. The sphere cast does not know about the
  // ground plane (it is not scenery, it is everywhere), and a low pitch puts
  // the lens below the aim point, so clamp — against the ground under the LENS,
  // not under the character, or a grade puts the lens inside the deck.
  const floor = floorUnder(cfg, input, wantX, wantZ)
  if (wantY < floor) wantY = floor

  state.wantX = wantX
  state.wantY = wantY
  state.wantZ = wantZ
}

/**
 * The lowest the lens may sit at (x, z).
 *
 * Reads the terrain under the LENS rather than under the character. On the flat
 * the two agree; on the jetty's 1:5.16 gangway they differ by 0.70 m over a
 * 3.6 m boom, which is 0.20 m more than the entire ground clearance — so the
 * character's own floor height is exactly 0.20 m of deck through the lens.
 * A caller with no terrain function falls back to the old behaviour rather than
 * to no clamp at all.
 */
function floorUnder(
  cfg: FollowCameraConfig,
  input: FollowCameraInput,
  x: number,
  z: number,
): number {
  const under = input.groundAt ? input.groundAt(x, z) : input.groundY
  // `groundAt` may legitimately answer for a surface BELOW the character — the
  // lens hanging out over the water off the end of the jetty, where the floor
  // is the sea. Taking the higher of the two keeps the lens clear of the deck
  // the character is standing on in that case rather than letting it drop to
  // the waterline and look up through the pier.
  const floor = Number.isFinite(under) ? Math.max(under, input.groundY) : input.groundY
  return floor + cfg.minGroundClearance
}

/** Put the camera exactly where it wants to be, with no motion. */
export function snapFollowCamera(
  state: FollowCameraState,
  cfg: FollowCameraConfig,
  input: FollowCameraInput,
  obstacles: ObstacleSet = EMPTY_OBSTACLES,
): void {
  snapSpring(state.yaw, state.orbitYaw)
  snapSpring(state.speedNorm, clamp(input.speed / Math.max(input.topSpeed, 0.001), 0, 1))
  /*
   * The pitch snaps to the SPEED-ADJUSTED target, not to the raw orbit pitch.
   *
   * Snapping to `orbitPitch` while moving left the rig one `sprintPitch` out of
   * true — 0.055 rad at a sprint — and the next frame then sprang that gap
   * closed, feeding a STEP forward as if it were a ramp at `step / dt`. A rate
   * that has dt in its denominator is a different rate at every frame rate, and
   * since a spring's whole trajectory depends on its first frame, the error
   * never washed out: it was the entire 1.2 mm of 30-vs-60 Hz divergence left
   * on a dead-straight run at constant speed, where there is nothing else for a
   * closed-form rig to get wrong. Found by asserting exactness on the one case
   * that must be exact, not by looking at the picture.
   */
  const snapPitch = clamp(
    state.orbitPitch + cfg.sprintPitch * state.speedNorm.value,
    cfg.pitchMin,
    cfg.pitchMax,
  )
  snapSpring(state.pitch, snapPitch)
  state.prevHeading = input.heading
  state.prevSpeedTarget = state.speedNorm.value
  state.prevOrbitYaw = state.orbitYaw
  state.prevPitchTarget = snapPitch
  state.prevSpeed = input.speed
  state.prevY = input.y
  // A snap adopts whatever collision allows, with no deficit carried in from
  // before: a teleport must not arrive with the last wall's boom still pulled.
  state.boomDeficit = 0
  // And it arrives with no settle still running. A teleport is not a landing.
  snapSpring(state.landing, 0)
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
  guardLook(state)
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
  const fastBefore = state.speedNorm.value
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
  /*
   * The gait at the interval MIDPOINT, for the two things it controls that are
   * not framing but INTEGRATION CONSTANTS: the follow spring's response time and
   * the auto-follow's drift rate. A closed-form spring step is exact for a
   * constant omega; when omega itself is swept across the step, evaluating it
   * at the end of the interval is a first-order error, and a first-order error
   * is a camera that behaves differently at 30 and 60 fps even though every
   * integral under it is closed form. Evaluating at the midpoint is the
   * midpoint rule and is second order. The FRAMING — distance, pitch, aim drop,
   * look-ahead, field of view — still reads the end-of-interval value, because
   * those are the target the step is aiming AT rather than constants of it.
   */
  const midFast = (fastBefore + fast) * 0.5

  /* ---------------- auto-follow ---------------- */

  // Drift back behind the avatar once the player has stopped steering. Faster
  // at a run, because at a run you need to see where you are going; at a walk
  // it should be slow enough that you can look at a stall as you pass it.
  const headingBefore = state.prevHeading
  const speedBefore = state.prevSpeed
  /**
   * The character's VERTICAL rate, from the only place it can come: a
   * difference. Unlike the boom, this one is safe to difference because the nav
   * solver guarantees the feet never teleport between frames — and it is
   * clamped anyway, so that a `teleport()` that forgot to snap the rig cannot
   * be read as a 400 m/s climb and fed forward as one.
   */
  const riseRate = clamp((input.y - state.prevY) / dt, -MAX_RISE_RATE, MAX_RISE_RATE)
  state.prevY = input.y
  const headingRate = clamp(
    shortestAngle(state.prevHeading, input.heading) / dt,
    -MAX_HEADING_RATE,
    MAX_HEADING_RATE,
  )
  state.prevHeading = input.heading
  state.prevSpeed = input.speed

  if (input.speed > 0.2 && input.time - state.lastManualLook > cfg.autoFollowDelay) {
    const rate = cfg.autoFollowRate + cfg.sprintAutoFollowRate * midFast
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
  const yawBefore = state.yaw.value
  const pitchBefore = state.pitch.value
  const boomBefore = state.boom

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

  /* ---------------- the landing settle ---------------- */

  /*
   * Towards a dead zero, with no target velocity. That is the one case
   * `stepSpring` is exact for at ANY step size — see the proof in spring.ts —
   * so this channel contributes exactly nothing to the rig's frame-rate
   * divergence, and the test measures that rather than assuming it.
   */
  if (state.landing.value !== 0 || state.landing.velocity !== 0) {
    stepSpring(state.landing, 0, cfg.landingSmoothing, dt)
    // Settled to inside a tenth of a millimetre: stop, so the rig is EXACTLY
    // still when the player is still rather than asymptotically nearly still.
    if (Math.abs(state.landing.value) < 1e-4 && Math.abs(state.landing.velocity) < 1e-4) {
      state.landing.value = 0
      state.landing.velocity = 0
    }
  }
  const drop = clamp(state.landing.value, -cfg.landingMaxDrop, cfg.landingMaxDrop)

  /* ---------------- where it wants to be ---------------- */

  solveDesired(state, cfg, input, obstacles, dt)

  /* ---------------- the two springs that carry the feel ---------------- */

  // The body of the camera: slower, so it lags under acceleration and settles
  // when you stop. Tightens a little at speed or it trails out of the shot.
  const positionSmoothing =
    cfg.positionSmoothing + (cfg.sprintPositionSmoothing - cfg.positionSmoothing) * midFast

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
  /*
   * EVERY TERM AT THE INTERVAL MIDPOINT, not at its end.
   *
   * The springs' velocities are read after their own step, and the yaw, the
   * pitch, the boom length, the heading and the speed are all read after theirs,
   * so taking them raw describes the END of the interval. Each of those is a
   * FACTOR in a product — `boom * yawRate * cos(yaw)` and friends — and a
   * factor that is half a frame late leaves an O(dt) error in the velocity fed
   * to the follow springs, which a spring converts straight into an O(dt)
   * steady-state position error. That is first order, and it showed up exactly
   * as first order: 3.74 mm of 30-vs-60 Hz divergence against 2.26 mm of
   * 60-vs-144, a ratio of 1.65 where the first-order prediction is 1.71 and the
   * second-order prediction is 3.64. Averaging the start and end of each factor
   * is the trapezium rule; it costs four trig calls a frame, once, and takes
   * the residual to second order.
   */
  const midHeading = headingBefore + shortestAngle(headingBefore, input.heading) * 0.5
  const midSpeed = (speedBefore + input.speed) * 0.5

  const bodyVelX = -Math.sin(midHeading) * midSpeed
  const bodyVelZ = -Math.cos(midHeading) * midSpeed

  const yawRate = (yawVelBefore + state.yaw.velocity) * 0.5
  const pitchRate = (pitchVelBefore + state.pitch.velocity) * 0.5
  const midYaw = yawBefore + shortestAngle(yawBefore, state.yaw.value) * 0.5
  const midPitch = (pitchBefore + state.pitch.value) * 0.5
  const sinY = Math.sin(midYaw)
  const cosY = Math.cos(midYaw)
  const sinP = Math.sin(midPitch)
  const cosP = Math.cos(midPitch)
  const boom = (boomBefore + state.boom) * 0.5

  // d/dt of the shoulder truck: right = (cos yaw, -sin yaw), so the aim point
  // swings at yawRate * shoulderOffset as the orbit turns.
  const truckVelX = yawRate * cfg.shoulderOffset * sinY
  const truckVelZ = yawRate * cfg.shoulderOffset * cosY

  // d/dt of the framing that opens out with the gait. The gait filter is itself
  // a spring, so its rate of change is sitting right there in its velocity.
  const gaitVel = (gaitVelBefore + state.speedNorm.velocity) * 0.5
  const leadVel = cfg.sprintLookAhead * gaitVel

  /*
   * THE LOOK-AHEAD IS A VECTOR, AND IT TURNS.
   *
   * It is `-(sin h, cos h) * sprintLookAhead * fast`, so its rate has two
   * terms: the gait opening it out, and the HEADING SWINGING IT ROUND. Only the
   * first was here, and the omission was not a cosmetic one — `stepSpring`
   * reconstructs where the target was a frame ago as `goal - V dt`, so a V that
   * is wrong by W puts the reconstructed start W*dt out, and an error
   * proportional to dt is a camera that is a different camera at every frame
   * rate. Measured: this single missing term was 3.2 mm of the 4.1 mm that
   * remained between 30 Hz and 60 Hz after the collision channel was fixed.
   */
  const leadSwingX = -Math.cos(midHeading) * headingRate * cfg.sprintLookAhead * midFast
  const leadSwingZ = Math.sin(midHeading) * headingRate * cfg.sprintLookAhead * midFast

  const aimVelX = bodyVelX + truckVelX - Math.sin(midHeading) * leadVel + leadSwingX
  // The character's own climb, which on a ramp is most of the aim point's
  // vertical motion and was simply absent: the eye lagged a grade by
  // riseRate * lookSmoothing and the shot sank into the deck behind.
  const aimVelY = riseRate - cfg.sprintAimDrop * gaitVel
  const aimVelZ = bodyVelZ + truckVelZ - Math.cos(midHeading) * leadVel + leadSwingZ

  /*
   * d/dt of boomDir * boom. The LENGTH term is included only while the boom is
   * at its uncollided length AND the framing is free to move it: when collision
   * owns the length it steps rather than flows, and when the player's own dolly
   * has driven the request onto `minDistance` or `maxDistance` the length does
   * not respond to the gait at all. Feeding either case forward as a velocity is
   * exactly how a camera flings itself across a courtyard.
   */
  const rawDesired = cfg.distance + cfg.sprintDistance * fast + input.zoom
  const lengthFree =
    state.boomDeficit < 1e-6 &&
    rawDesired > cfg.minDistance + 1e-9 &&
    rawDesired < cfg.maxDistance - 1e-9
  const lengthVel = lengthFree ? cfg.sprintDistance * gaitVel : 0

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
  // The settle rides ON TOP of the follow spring's answer, so the spring's own
  // state stays clean: every write-back below removes it again.
  let y = state.posY.value + drop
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
  if (obstacleCount(obstacles) > 0) {
    let dx = x - aimX
    let dy = y - aimY
    let dz = z - aimZ
    const span = Math.sqrt(dx * dx + dy * dy + dz * dz)
    const sweep = sweepRadius(obstacles, cfg, aimX, aimY, aimZ)
    if (span > 1e-4 && sweep > 0) {
      dx /= span
      dy /= span
      dz /= span
      const hit = sphereCast(obstacles, aimX, aimY, aimZ, dx, dy, dz, span, sweep)
      if (hit < span) {
        x = aimX + dx * hit
        y = aimY + dy * hit
        z = aimZ + dz * hit
        // Write back, or the spring integrates from a position it is not at and
        // the clamp has to fight the same metre of travel every frame. MINUS
        // the settle: the follow spring does not own that offset, and baking it
        // in would leave the lens permanently low once the settle decayed.
        state.posX.value = x
        state.posY.value = y - drop
        state.posZ.value = z
      }
    }
  }

  // The springs can carry the lens below the floor on the way to a point that
  // is itself legal — a step down a kerb, say. Clamp the OUTPUT too, and bleed
  // the velocity so the spring does not keep pushing into the ground.
  const floor = floorUnder(cfg, input, x, z)
  if (y < floor) {
    y = floor
    state.posY.value = floor - drop
    if (state.posY.velocity < 0) state.posY.velocity = 0
    /*
     * A settle that has been stopped by the floor must stop PUSHING at it, or
     * the lens sits pinned to the clearance height for the rest of the decay
     * and then steps back up when it expires. Killing the downward velocity
     * leaves the dip to unwind from where it got to.
     */
    if (state.landing.velocity < 0) state.landing.velocity = 0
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
  guardLook(state)
  state.fov = cfg.fov + cfg.sprintFov * fast
}

/**
 * The nearest the look-at point may be to the lens, metres.
 *
 * Backed into a wall, collision can pull the lens right up to the aim point —
 * legitimately: the wall is there. A lens ON its own look-at point has no view
 * direction at all, and one a few centimetres from it swings wildly with every
 * centimetre the body moves. So the output look-at is pushed forward along the
 * boom by however much it is short of this, which is continuous (no snap at the
 * threshold) and leaves the eye spring's own state untouched.
 */
const LOOK_MIN = 0.6

export function guardLook(state: FollowCameraState): void {
  const dx = state.lookX - state.x
  const dy = state.lookY - state.y
  const dz = state.lookZ - state.z
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
  if (!(d < LOOK_MIN)) return
  // -boom is "forward and a little down": the way the shot was looking anyway.
  // Push along it by exactly as much as lands the look-at LOOK_MIN from the
  // lens: |v + s f| = LOOK_MIN, the positive root, always real since d < LOOK_MIN.
  const along = -(dx * boomX + dy * boomY + dz * boomZ)
  const push = -along + Math.sqrt(along * along - d * d + LOOK_MIN * LOOK_MIN)
  state.lookX -= boomX * push
  state.lookY -= boomY * push
  state.lookZ -= boomZ * push
}

/**
 * Metres the lens is currently trailing behind where it wants to be.
 *
 * Reads the state rather than the module scratch, so it answers for the rig it
 * is handed instead of for whichever rig was updated last. With one camera in
 * the scene that distinction never bites; with the lobby camera and the follow
 * camera both alive during the entry transition, it does.
 *
 * INCLUDES the landing settle, which is a real displacement of the lens from
 * where the framing asked for it. For the spring lag alone — the v * smoothTime
 * weight — read `state.posY.value` against `state.wantY` directly; the settle is
 * deliberately not in either of those, which is the whole point of it being a
 * separate channel.
 */
export function followLag(state: FollowCameraState): number {
  const dx = state.x - state.wantX
  const dy = state.y - state.wantY
  const dz = state.z - state.wantZ
  return Math.sqrt(dx * dx + dy * dy + dz * dz)
}
