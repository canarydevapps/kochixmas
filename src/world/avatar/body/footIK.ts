/**
 * FOOT GROUNDING: the feet meet the surface they are actually standing on.
 *
 * The gait (./gait.ts) solves a body walking on a plane. That plane is the
 * avatar root's own y, which `ThirdPersonController` puts on whatever the
 * navigation layer reports under the body CENTRE. Everything the gait does is
 * right about that plane and wrong about a surface that is going anywhere: on
 * the jetty's 1 : 5.16 gangway the two feet are 1.4 m apart along a fall of
 * 0.19 m per metre, so one of them is 13 cm out — through the planking at the
 * bottom of the step, in the air at the top. In third person, which is the only
 * view this project has, that is the first thing you see.
 *
 * This module is a LAYER OVER the gait, not a change to it. It reads the gait's
 * published per-foot state, fits a plane to the surface under each foot out of
 * the navigation layer's own heights, and re-solves the two legs and the pelvis
 * so that the point the gait pinned lands on that plane at that plane's angle,
 * with neither end of the sole left under the planking.
 * The gait keeps every decision it owns — where a foot goes, when it plants,
 * how the sole rolls — and never learns that the ground is not flat.
 *
 * WHY IT NEVER COMPUTES A SURFACE HEIGHT ITSELF: a hand-copied deck height
 * going stale is the most repeated defect in this tree; one of them had the
 * player walking 2.4 m above the bridge for a whole cycle, and every test
 * passed because the tests were derived from the same wrong number. So the one
 * thing this module knows about the world arrives through `SurfaceProbe`, which
 * the controller wires to `PlayerNav.groundAt` — `bridgeHeightAt`,
 * `jettyHeightAt` and the terrain, as published. There is no constant in here
 * for the deck (0 m), the pontoon (-1.55 m) or the gangway's grade, and there
 * must never be one.
 *
 * WHAT IT IS SCOPED TO: the player, one body, two legs. The crowd shares this
 * skeleton and is the largest cost in the frame — 880 agents x 14 surface
 * probes x 2 leg solves is not affordable and is not needed, because a crowd
 * agent is drawn with reduced parts at distance and walks on level ground
 * anyway. Nothing here is per-agent state, so a future caller could run it for
 * a handful of near agents by holding one `FootIKState` each; that is not wired
 * up and deliberately so.
 *
 * THE GAIT CONTRACT IT CONSUMES (and does not duplicate):
 *   - `FootState.planted`     is this foot in contact
 *   - `FootState.soleAngle`   the sole's pitch the gait chose, toe-up positive
 *   - `FootState.pinC`        where along the sole the gait pinned it
 *   - `FootState.ankleX/Y/Z`  the ankle target, rig-local metres
 *   - `flightProgress(phase, duty)` the run's flight window
 * The gait owns the flight phase and this module asks it rather than inferring
 * one: during flight both feet are legitimately off the ground and pulling them
 * DOWN onto a surface is exactly the artefact this is supposed to remove. The
 * hand-back is one-sided, though — see `FootGrounding.claim` — because a
 * surface ABOVE the body is not something to be dragged onto but something in
 * the way, and the gait's own swing clearance on a plane is a thousandth of a
 * millimetre. If the gait grows an explicit foot-plant event, nothing here
 * needs to change: the fields above are what the grounding needs and they are
 * already published.
 *
 * Only the WINDOW is taken from `flightProgress`, never its shape: the gait is
 * free to make its flight arc ballistic or anything else, and all this layer
 * asks is that the function stay zero at both ends of the window so the
 * hand-over has no step in it.
 *
 * THE PHYSICS CONTRACT IT CONSUMES: `FootIKContext.airborne`.
 * A STRIDE'S FLIGHT PHASE AND A FALLING BODY ARE NOT THE SAME THING and the one
 * must never be used for the other. Flight is a window inside a stride: the
 * body's own y is still a surface, the feet are a few centimetres up, and the
 * next thing that happens is a foot landing on the plane the gait is walking
 * on. A body that has walked off the jetty head is airborne for reasons the
 * stride knows nothing about: its y is a free-fall trajectory and NOT a surface
 * height, the ground is metres below, and the gait will happily keep calling a
 * foot planted all the way down. Conflating the two breaks in both directions —
 * read a fall off the phase and nothing is airborne until the stride says so;
 * let the phase's own weight stand during a fall and the planted foot is
 * dragged toward a surface 2.4 m below, which `MAX_FOOT_LIFT` turns into both
 * legs reaching 0.55 m down and the pelvis riding 0.55 m below the hips all the
 * way to the water. So the ladder in `trackFoot` takes airborne FIRST, and while
 * it is set the ground has no claim on a foot at all, above or below, and the
 * body's own vertical motion is cancelled out of the tracking rather than
 * chased. `FootGrounding.claim` carries the whole ladder, and the measurements
 * behind letting a fall outrank even the one-sided push-up above.
 *
 * `airborne` is optional, and absent it this layer behaves exactly as it did
 * before there was any physics — which is also what keeps the measured figures
 * in `tests/unit/footIK.test.ts` comparable across the change.
 *
 * The wiring is one line in the controller, against `physics/gravity.ts`'s
 * published `BodyVertical`:
 *
 *     ground.airborne = !vertical.grounded
 *
 * and that is ALL this layer takes from the physics module. Not `impactSpeed`:
 * the answer to a hard landing is stance compression, which is the gait's
 * spring, and a second opinion about it from here would fight it rather than add
 * to it. Not `landed` either — the touchdown is the edge of `grounded` and is
 * derived here, so there is one field to get right instead of two that can
 * disagree. `state.landed` is then this module's own view of the same event and
 * should agree with `vertical.landed` frame for frame.
 */

import { Euler, Quaternion } from 'three'

import { ANKLE_HEIGHT, BALL_FORWARD, HEEL_BACK, HIP_HEIGHT } from './skeleton'
import { createLegSolution, flightProgress, solveFootOrientation, solveLeg } from './gait'
import type { FootOrientation, FootState, GaitRig } from './gait'
import { clamp } from './pose'
import type { AvatarPose } from './pose'

/* ------------------------------------------------------------------ *
 * The contract with the world
 * ------------------------------------------------------------------ */

/**
 * World y of the walking surface under a world point, or `null` where there is
 * none — open water, off the terrain, inside a building footprint.
 *
 * `null` is not an error. It is the normal answer over the channel, and the
 * only correct response to it is to leave the foot where the gait put it.
 */
export type SurfaceProbe = (x: number, z: number) => number | null

/** Where the avatar is, as the controller already knows it. */
export interface FootIKContext {
  /** Avatar root, world metres. `originY` is the surface under the body. */
  originX: number
  originY: number
  originZ: number
  /** Root facing, radians: the root group's `rotation.y`. */
  yaw: number
  /** Uniform rig scale from `avatarScaleFor`. Rig-local metres x scale = world. */
  scale: number
  probe: SurfaceProbe
  /**
   * TRUE WHILE THE BODY IS NOT BEING HELD UP BY A SURFACE — a fall off an edge,
   * a jump, anything the physics layer is integrating under gravity rather than
   * resting on the ground. From `avatar/physics`, through the controller.
   *
   * This is the one thing this layer cannot work out for itself and must not
   * try to: `originY` is the body's y, and once there is gravity that is a
   * trajectory on the way down and a surface height the rest of the time, with
   * nothing in the value itself to tell the two apart. See the physics contract
   * at the top of this file for what changes while it is set.
   *
   * Optional. Absent or false means supported, which is how every caller
   * behaved before the physics layer existed.
   */
  airborne?: boolean
}

/* ------------------------------------------------------------------ *
 * Tuning
 * ------------------------------------------------------------------ */

/**
 * Vertical response, e-folds per second, asymmetric on purpose.
 *
 * Rising is fast (45 ms): a foot that sinks into a kerb for three frames and
 * then corrects is the artefact everyone can see, and the anti-penetration
 * clamp below would be doing all the work anyway. Falling is slower (90 ms),
 * because stepping DOWN off something is a foot being lowered onto it and a
 * slow settle is what that looks like.
 *
 * Both are applied as `1 - exp(-rate * dt)`, which is exactly frame-rate
 * independent for a held target: n steps of dt leave `exp(-rate * n * dt)` of
 * the error whatever n is. That is the property the 30 Hz / 60 Hz test pins.
 */
export const FOOT_IK_RISE = 22
export const FOOT_IK_FALL = 11
/** Sole tilt response. Slower than the height: a tilt is never a penetration. */
export const FOOT_IK_TILT = 14

/** Largest terrain correction one foot will take, rig-local metres. */
export const MAX_FOOT_LIFT = 0.55

/**
 * Deepest a surface under a foot may be, below the body's own plane, and still
 * be something the foot is STEPPING ONTO. Rig-local metres.
 *
 * Past it the surface is a DROP the body is walking off, and the claim fades to
 * nothing by `MAX_FOOT_LIFT`, where the correction would have been clamped
 * anyway — so the far end of the fade is not a second opinion about how far a
 * leg reaches, it is the same figure.
 *
 * This exists because of what a ledge looks like without it. Walking off the
 * jetty head, the leading foot swings out over the edge several frames before
 * the body's own centre crosses it; the surface under that foot is the pontoon,
 * 1.55 m down, and a layer that treats every surface as a step to be taken
 * reaches the leg toward it — measured, 477 mm of it, the whole of the clamp,
 * with the body still standing level on the deck and nothing yet falling. A
 * person walking off a quay does not feel for the water with one foot first.
 *
 * 0.3 m is chosen to be past anything in the world that is really a step: the
 * jetty publishes 0.18 m as the biggest step on the structure, the park's kerbs
 * are 0.12 m, and the terrain is continuous. It is deliberately NOT a height of
 * anything — see the note at the top of this file about surface constants — it
 * is how far a leg will reach down, which is this module's own business.
 */
export const MAX_FOOT_DROP = 0.3
/** Largest surface tilt a sole will match, radians. 30 deg, well past 1 : 5.16. */
export const MAX_SURFACE_TILT = 0.52

/**
 * Probe arms, rig-local metres: roughly half a shoe fore-aft and half the
 * stance width across, so the sole is fitted to the surface under the shoe
 * rather than to a point.
 */
const PROBE_FORWARD = 0.12
const PROBE_SIDE = 0.06

/**
 * A neighbouring probe this far off the centre is a STEP EDGE, not a slope, and
 * is dropped from the tilt fit. Without this a foot at the lip of a 0.12 m kerb
 * would try to match a 0.5 gradient and tip off it; the centre height still
 * applies, so the foot still stands at the right level.
 */
const MAX_PROBE_STEP = 0.1

/* ------------------------------------------------------------------ *
 * State
 * ------------------------------------------------------------------ */

/** What the surface is doing to one foot. */
export interface FootGrounding {
  /**
   * WORLD y the sole is being held at, smoothed.
   *
   * Tracked in the WORLD and not in the rig, which matters more than it looks:
   * the avatar root's y is the surface under the body CENTRE, so it moves —
   * down the gangway continuously, and in one jump the frame the body's centre
   * crosses a kerb. Smooth a rig-local offset and every one of those is a lag
   * at the feet, which measured 100 mm at a 0.12 m step. Track the world height
   * and a foot standing still has a CONSTANT target however the body above it
   * moves.
   */
  surfaceY: number
  /**
   * Rig-local metres added to the gait's ankle height: the whole correction,
   * surface plane and sole geometry together. Written by the solve, not by the
   * tracking, so it is the number the pelvis and the legs actually saw.
   */
  lift: number
  /** Added to the gait's sole angle; positive is toe-up. Smoothed. */
  pitch: number
  /** Sole bank: positive lifts the rig +x (the avatar's right) edge. Smoothed. */
  bank: number
  /**
   * The gait's own view of contact: 1 while a foot may be on the ground, 0 at
   * the middle of a run's flight phase. Reported, not used directly.
   */
  weight: number
  /**
   * How much of the surface this foot is actually given. The ladder, in the
   * order it is tested, is the whole policy of this module:
   *
   *   1. the body is AIRBORNE                      -> 0
   *   2. a surface ABOVE the body's plane          -> 1
   *   3. the gait says this foot is PLANTED        -> 1, x the step-down fade
   *   4. otherwise                                 -> `weight`, the gait's own
   *                                                   flight-window view,
   *                                                   x the step-down fade
   *
   * The step-down fade is `MAX_FOOT_DROP`: a surface below the body is only a
   * step the foot is taking while it is within a long step, and a drop the body
   * is walking off past that.
   *
   * (2) and (4) together are the one-sided hand-back, and it is the oldest rule
   * in here. "Do not ground a foot in flight" means do not DRAG IT DOWN: during
   * a stride's flight both feet are legitimately in the air and a surface under
   * them has no claim at all. A surface ABOVE the body's own walking plane is
   * the opposite problem — it is in the way. Running UP the 1 : 5.16 gangway the
   * planking rises into the swing arc from in front of the foot, and handing the
   * whole flight phase back to a gait that walks on a plane put a toe 90 mm
   * through the deck at 4.5 m/s. Letting the surface push a foot up but never
   * pull it down answers both. Nothing below has weakened it.
   *
   * (1) is a FALL, and it outranks even that, which is the one judgement call in
   * this module and was measured before it was made. The argument for pushing a
   * foot up out of a surface is that the body is walking over that surface and
   * its swing arc has clipped it. A body in free fall is walking over nothing:
   * its y is a trajectory, the deck it stepped off is simply above it now, and
   * for as long as the trailing foot is still horizontally over that deck,
   * clause (2) reads the deck as something in the way and welds the foot to it.
   * Measured walking off the jetty head at 1.4 m/s that is 180 mm of leg, and
   * off a 1.55 m ledge 330 mm — one foot stuck on the lip, the leg stretching,
   * for the length of the fall, which is a far worse thing to look at than a
   * shoe that clips an edge for the three frames it takes to clear it. So while
   * the body is airborne the ground has NO say, above or below, and the feet are
   * exactly the gait's.
   *
   * THIS MAKES THE MEANING OF `ctx.airborne` LOAD-BEARING. It must mean the body
   * is not being held up by the ground at all. It must NOT be set for the flight
   * phase of an ordinary run — the body is still walking over the planking then,
   * and that is precisely the case clause (2) was added for. The two are told
   * apart in `tests/unit/footIK.test.ts` by a pair of tests that are each
   * other's negative control, and the uphill swing-clearance figures are the
   * number to watch if that ever changes.
   *
   * (3) is contact, and it outranks the phase because a body can land in the
   * middle of a stride's flight window: physics decides when the ground is
   * reached, the stride only decides what the legs were doing when it was. In
   * the gait's own model the two never disagree — a planted foot is provably
   * outside the flight windows — so this clause changes nothing without physics
   * and is what keeps a landing honest with it.
   */
  claim: number
  /** False when the probe found no surface under this foot's contact point. */
  grounded: boolean
  /** False until the first frame, which snaps rather than easing in from zero. */
  primed: boolean
  /** Where the probe point was last frame, world metres. Internal. */
  lastX: number
  lastZ: number
}

/** Per-body grounding state. One of these per avatar that is grounded. */
export interface FootIKState {
  left: FootGrounding
  right: FootGrounding
  /** Rig-local metres added to the pelvis: the lower of the two lifts. */
  pelvis: number
  /** Worst leg-reach shortfall left after the pelvis was lowered. Want 0. */
  clampedBy: number
  /** Times the anti-penetration clamp caught a planted foot below the surface. */
  clamps: number
  /** True while either probe returned `null` this frame. */
  offSurface: boolean
  /** The physics layer's airborne flag as of this frame. Reported. */
  airborne: boolean
  /**
   * True on the ONE frame the body stopped being airborne: the touchdown.
   *
   * Reported because it is a real event a caller may want (a scuff, a puff of
   * dust), and used here for exactly one thing — see `trackFoot`.
   */
  landed: boolean
  /** The body's world y last frame, for cancelling its own fall. Internal. */
  lastOriginY: number
  /** False until the first frame that was not degenerate. Internal. */
  tracking: boolean
}

function createFootGrounding(): FootGrounding {
  return {
    surfaceY: 0,
    lift: 0,
    pitch: 0,
    bank: 0,
    weight: 1,
    claim: 1,
    grounded: true,
    primed: false,
    lastX: 0,
    lastZ: 0,
  }
}

export function createFootIKState(): FootIKState {
  return {
    left: createFootGrounding(),
    right: createFootGrounding(),
    pelvis: 0,
    clampedBy: 0,
    clamps: 0,
    offSurface: false,
    airborne: false,
    landed: false,
    lastOriginY: 0,
    tracking: false,
  }
}

/** Drop every correction without a jump, for a teleport or a respawn. */
export function resetFootIK(state: FootIKState): void {
  for (const foot of [state.left, state.right]) {
    foot.surfaceY = 0
    foot.lift = 0
    foot.pitch = 0
    foot.bank = 0
    foot.weight = 1
    foot.claim = 1
    foot.grounded = true
    foot.primed = false
    foot.lastX = 0
    foot.lastZ = 0
  }
  state.pelvis = 0
  state.clampedBy = 0
  state.clamps = 0
  state.offSurface = false
  state.airborne = false
  state.landed = false
  state.lastOriginY = 0
  // A teleport moves the body without falling: forget the last y rather than
  // book the jump as motion the tracking should cancel.
  state.tracking = false
}

/* ------------------------------------------------------------------ *
 * Foot geometry
 * ------------------------------------------------------------------ */

/*
 * The gait pins a material point on the sole — the heel at a strike, the ball
 * from mid-stance on, `FootState.pinC` metres along the sole from the ankle —
 * and derives the ankle from it so the pinned point sits on the plane y = 0.
 *
 * Grounding has to put that same point on the SURFACE instead, at whatever sole
 * angle the surface asks for, so it needs the ankle's offset from the pin at an
 * angle the gait did not use. These two lines are that offset, from the
 * skeleton's own `ANKLE_HEIGHT` and the foot's own `pinC`. They are checked
 * against the live gait in `tests/unit/footIK.test.ts`: a foot standing on the
 * flat must come back to a pin height of exactly zero, so if the gait ever
 * re-models the foot the test fails here rather than the feet quietly sinking.
 */

/** Height of the ankle above the pinned point, for a sole angle. */
function pinRise(angle: number, pinC: number): number {
  return ANKLE_HEIGHT * Math.cos(angle) + pinC * Math.sin(angle)
}

/** Fore-aft offset of the ankle from the pinned point, for a sole angle. */
function pinReach(angle: number, pinC: number): number {
  return ANKLE_HEIGHT * Math.sin(angle) - pinC * Math.cos(angle)
}

/* ------------------------------------------------------------------ *
 * Measuring the surface
 * ------------------------------------------------------------------ */

/** Target this frame, before smoothing. Module-scope: allocates nothing. */
const measured = { height: 0, pitch: 0, bank: 0, grounded: false, drift: 0 }

/**
 * What the surface is doing under one foot: a PLANE, fitted at the ankle.
 *
 * Five probes per foot. The centre one decides the height; the four arms decide
 * the tilt by central difference, each side dropped independently when it is
 * missing or when it is a step edge rather than a slope, so a foot at the lip
 * of something still gets the half of the fit that is real.
 *
 * WHY THE ANKLE AND NOT THE CONTACT POINT: the gait hands the pin over from the
 * heel to the ball at mid-stance, and those two points are 0.19 m apart — 37 mm
 * of surface apart on the gangway. Track the surface at the PIN and that
 * handover is a 37 mm step in the target that the smoothing then lags, which
 * measured as the worst error on the whole slope. The ankle is a single
 * physical point that moves slowly and continuously through a stance, so the
 * fit has nothing to jump over; the pin's height is then read off the fitted
 * plane, where the handover is a change of ARGUMENT and not of state.
 */
function measureSurface(foot: FootState, grounding: FootGrounding, ctx: FootIKContext): void {
  const localX = foot.ankleX
  const localZ = foot.ankleZ

  const sin = Math.sin(ctx.yaw)
  const cos = Math.cos(ctx.yaw)
  // A group with rotation.y = yaw maps local (x, z) to (x cos + z sin, -x sin + z cos).
  const worldX = ctx.originX + ctx.scale * (localX * cos + localZ * sin)
  const worldZ = ctx.originZ + ctx.scale * (-localX * sin + localZ * cos)

  const movedX = grounding.primed ? worldX - grounding.lastX : 0
  const movedZ = grounding.primed ? worldZ - grounding.lastZ : 0
  grounding.lastX = worldX
  grounding.lastZ = worldZ

  const probed = ctx.probe(worldX, worldZ)
  if (probed === null || !Number.isFinite(probed)) {
    measured.grounded = false
    measured.height = ctx.originY
    measured.pitch = 0
    measured.bank = 0
    measured.drift = 0
    return
  }
  measured.grounded = true
  // Bounded against the body's own surface, so a probe answering with 1e9 —
  // or with the far side of something the body is standing inside — can never
  // put the smoothed height somewhere a leg would have to follow.
  const reach = MAX_FOOT_LIFT * ctx.scale
  const centre = clamp(probed, ctx.originY - reach, ctx.originY + reach)
  measured.height = centre

  // Rig -z is forward, rig +x is the avatar's right. In world:
  const forwardX = -sin
  const forwardZ = -cos
  const rightX = cos
  const rightZ = -sin

  const armForward = ctx.scale * PROBE_FORWARD
  const armSide = ctx.scale * PROBE_SIDE
  measured.pitch = clamp(
    Math.atan(
      gradient(
        ctx,
        centre,
        worldX + forwardX * armForward,
        worldZ + forwardZ * armForward,
        worldX - forwardX * armForward,
        worldZ - forwardZ * armForward,
        armForward,
      ),
    ),
    -MAX_SURFACE_TILT,
    MAX_SURFACE_TILT,
  )
  measured.bank = clamp(
    Math.atan(
      gradient(
        ctx,
        centre,
        worldX + rightX * armSide,
        worldZ + rightZ * armSide,
        worldX - rightX * armSide,
        worldZ - rightZ * armSide,
        armSide,
      ),
    ),
    -MAX_SURFACE_TILT,
    MAX_SURFACE_TILT,
  )

  /*
   * How much the surface under the probe point has changed JUST BECAUSE THE
   * FOOT MOVED, read off the plane that was fitted above.
   *
   * This is the term that makes the difference between a foot that lands on the
   * gangway and one that lands 35 mm over it. The smoothing below is an
   * exponential approach, and an exponential approach to a MOVING target lags
   * it by velocity/rate however it is written — a swing foot sweeps forward at
   * twice body speed, which on a 1 : 5.16 grade moves its surface at 0.46 m/s,
   * which at 11 e-folds a second is 42 mm of lag arriving exactly at touchdown.
   * Feeding the known motion forward removes it outright: on any planar surface
   * the prediction is exact, the mismatch stays at zero, and the smoothing is
   * left with only what it was wanted for — a surface that genuinely JUMPS.
   */
  measured.drift =
    Math.tan(measured.pitch) * (movedX * forwardX + movedZ * forwardZ) +
    Math.tan(measured.bank) * (movedX * rightX + movedZ * rightZ)
}

/**
 * Rise per metre from the centre height toward (`aheadX`, `aheadZ`), by central
 * difference where both arms are usable and one-sided where only one is.
 */
function gradient(
  ctx: FootIKContext,
  centre: number,
  aheadX: number,
  aheadZ: number,
  behindX: number,
  behindZ: number,
  arm: number,
): number {
  if (arm <= 1e-6) return 0
  const ahead = usable(ctx.probe(aheadX, aheadZ), centre)
  const behind = usable(ctx.probe(behindX, behindZ), centre)
  let sum = 0
  let count = 0
  if (ahead !== null) {
    sum += (ahead - centre) / arm
    count += 1
  }
  if (behind !== null) {
    sum += (centre - behind) / arm
    count += 1
  }
  return count === 0 ? 0 : sum / count
}

/** A probe result that is finite and close enough to the centre to be a slope. */
function usable(height: number | null, centre: number): number | null {
  if (height === null || !Number.isFinite(height)) return null
  return Math.abs(height - centre) > MAX_PROBE_STEP ? null : height
}

/* ------------------------------------------------------------------ *
 * The solve
 * ------------------------------------------------------------------ */

const leftLeg = createLegSolution()
const rightLeg = createLegSolution()
const leftAngles: FootOrientation = { pitch: 0, yaw: 0, roll: 0 }
const rightAngles: FootOrientation = { pitch: 0, yaw: 0, roll: 0 }
const chainEuler = new Euler()
const chainQuat = new Quaternion()
const partQuat = new Quaternion()
const bankQuat = new Quaternion()
const soleQuat = new Quaternion()
const soleEuler = new Euler()

/** Ankle targets, rig-local. Module-scope so the solve allocates nothing. */
const target = {
  leftY: 0,
  leftZ: 0,
  rightY: 0,
  rightZ: 0,
  leftSole: 0,
  rightSole: 0,
  leftYaw: 0,
  rightYaw: 0,
}

/** One foot resolved against its fitted plane. Reused; copy what you keep. */
const resolved = { sole: 0, ankleY: 0, ankleZ: 0, lift: 0, pinSurfaceY: 0 }

/**
 * The two points along the sole that can carry weight, as offsets from the
 * ankle in the gait's own `pinC` convention: positive behind, negative ahead.
 * These are the skeleton's figures, not a second opinion about them.
 */
const SOLE_POINTS: readonly number[] = [HEEL_BACK, -BALL_FORWARD]

/**
 * Where one foot's ankle has to go for its PINNED POINT to sit on the fitted
 * surface plane at the fitted tilt.
 *
 * Three things happen here and they are all forced, not chosen:
 *  - the sole takes the surface's own pitch, because a flat foot on a 1 : 5.16
 *    grade has one end of it 4 cm out;
 *  - the pin's height is read off the plane at the pin's own distance forward
 *    of the ankle, so the heel-to-ball handover costs nothing;
 *  - the ankle moves BOTH up and fore-aft, because tilting the sole about the
 *    ankle would otherwise drag the contact point across the planking, which is
 *    foot slide this layer would have invented.
 */
function resolveFoot(foot: FootState, grounding: FootGrounding, ctx: FootIKContext): boolean {
  const angle = foot.soleAngle
  const pinC = foot.pinC
  const sole = angle + grounding.pitch
  const forward = pinReach(sole, pinC)
  const behind = pinReach(angle, pinC)
  resolved.sole = sole
  resolved.ankleZ = foot.ankleZ + forward - behind

  /*
   * The ankle, in RIG-local metres like everything the gait publishes.
   *
   * A DELTA on the gait's own ankle height, never a replacement for it. For a
   * planted foot the two are the same thing — the gait's `ankleY` is exactly
   * `pinRise(angle, pinC)`, so adding the delta puts the pin on the plane — but
   * for a SWINGING foot the gait's height is the arc, which is the whole lift
   * over the ground, and writing an absolute height here throws that away.
   */
  const planeY = grounding.surfaceY + Math.tan(grounding.pitch) * ctx.scale * forward
  let ankleY =
    foot.ankleY +
    (planeY - ctx.originY) / ctx.scale +
    pinRise(sole, pinC) -
    pinRise(angle, pinC)

  /*
   * Then the plane is checked against the surface really under the SOLE, at
   * both of the points that can carry weight.
   *
   * Two things make this necessary. A plane fitted at the ankle extrapolates,
   * and at a CONVEX seam it extrapolates through the planking — at the bottom of
   * the gangway the fit is still falling at 1 : 5.16 while the pontoon has gone
   * level, which put a toe 7 mm inside it. And the gait's own swing clearance is
   * a fraction of a millimetre, so the heel can graze a rising surface in the
   * frames before it is pinned, when it is not the pinned point at all.
   *
   * On a plane this costs nothing and binds nothing: the sole is parallel to the
   * surface, so both points ask for the same ankle height, and whichever one the
   * gait has pinned is the one that asks for the most. It can only ever raise
   * the foot, and it is weighted by `claim` like everything else, so a foot
   * mid-flight over ground below it is still left entirely alone.
   *
   * The TOE is left out: it is past the sole on its own metatarsal joint, whose
   * angle is the gait's business, and the gait flattens the toe pad for landing
   * for exactly this reason.
   */
  const sin = Math.sin(ctx.yaw)
  const cos = Math.cos(ctx.yaw)
  let clamped = false
  for (const c of SOLE_POINTS) {
    // No claim at all — a falling body, or the dead centre of a flight phase —
    // is no claim here either. Weighted, the floor below collapses to the body's
    // own plane, and while the body is airborne that plane is a trajectory and
    // not a surface: nothing about it is a floor. Two probes a foot saved on the
    // way down, as well.
    if (grounding.claim <= 0) break
    const localZ = resolved.ankleZ - pinReach(sole, c)
    const under = ctx.probe(
      ctx.originX + ctx.scale * (foot.ankleX * cos + localZ * sin),
      ctx.originZ + ctx.scale * (-foot.ankleX * sin + localZ * cos),
    )
    if (under === null || !Number.isFinite(under)) continue
    const floor = ((under - ctx.originY) * grounding.claim) / ctx.scale
    const needed = floor + pinRise(sole, c)
    if (needed > ankleY) {
      ankleY = needed
      clamped = true
    }
  }

  // Bounded like the tracked height it came from, so a probe answering with
  // nonsense cannot hand the leg solver a target it has to drag the body to.
  resolved.lift = clamp(ankleY - foot.ankleY, -MAX_FOOT_LIFT, MAX_FOOT_LIFT)
  resolved.ankleY = foot.ankleY + resolved.lift
  resolved.pinSurfaceY =
    ctx.originY + ctx.scale * (resolved.ankleY - pinRise(sole, pinC))
  return clamped
}

/**
 * The sole yaw the pose was built with, recovered from the pose itself.
 *
 * The gait yaws each foot outward by its own toe-out, which is private to it.
 * Rather than keep a second copy of that number — the exact kind of constant
 * this tree has watched go stale — the whole leg chain is composed forward out
 * of the pose and the sole's own yaw read back off it. Whatever the gait does
 * with toe-out, grounding follows.
 */
function soleYawOf(pose: AvatarPose, side: 1 | -1): number {
  const left = side === -1
  chainEuler.set(-pose.hipsPitch, pose.hipsYaw, -pose.hipsRoll, 'XYZ')
  chainQuat.setFromEuler(chainEuler)
  const thighPitch = left ? pose.leftThighPitch : pose.rightThighPitch
  const thighRoll = left ? -pose.leftThighRoll : pose.rightThighRoll
  chainEuler.set(thighPitch, 0, thighRoll, 'XYZ')
  chainQuat.multiply(partQuat.setFromEuler(chainEuler))
  chainEuler.set(left ? pose.leftShinPitch : pose.rightShinPitch, 0, 0, 'XYZ')
  chainQuat.multiply(partQuat.setFromEuler(chainEuler))
  chainEuler.set(
    left ? pose.leftFootPitch : pose.rightFootPitch,
    left ? pose.leftFootYaw : pose.rightFootYaw,
    left ? -pose.leftFootRoll : pose.rightFootRoll,
    'XYZ',
  )
  chainQuat.multiply(partQuat.setFromEuler(chainEuler))
  soleEuler.setFromQuaternion(chainQuat, 'XYZ')
  return Number.isFinite(soleEuler.y) ? soleEuler.y : 0
}

/**
 * Local Euler angles for a sole that must sit at `pitch` AND `bank`.
 *
 * `solveFootOrientation` does the hard part — composing the real pelvis, thigh
 * and shin rotations, which do not commute — but has no bank channel, since on
 * a plane there is nothing to bank to. Bank is a further rotation of the sole
 * about its own forward axis, so it post-multiplies the LOCAL rotation that
 * solver returns, and the chain above it is never recomposed here. One copy of
 * the chain, and it is the gait's.
 */
function solveSole(
  pitch: number,
  bank: number,
  yaw: number,
  pose: AvatarPose,
  thighPitch: number,
  thighRoll: number,
  shinPitch: number,
  side: 1 | -1,
  out: FootOrientation,
): FootOrientation {
  solveFootOrientation(
    pitch,
    yaw,
    pose.hipsPitch,
    pose.hipsRoll,
    pose.hipsYaw,
    thighPitch,
    thighRoll,
    shinPitch,
    side,
    out,
  )
  if (bank === 0) return out
  // The solver mirrors its roll per side; undo that, bank, and mirror back.
  chainEuler.set(out.pitch, out.yaw, side === 1 ? out.roll : -out.roll, 'XYZ')
  soleQuat.setFromEuler(chainEuler)
  bankQuat.setFromEuler(chainEuler.set(0, 0, bank, 'XYZ'))
  soleQuat.multiply(bankQuat)
  soleEuler.setFromQuaternion(soleQuat, 'XYZ')
  out.pitch = soleEuler.x
  out.yaw = soleEuler.y
  out.roll = side === 1 ? soleEuler.z : -soleEuler.z
  return out
}

/**
 * Exponential approach to `goal`, written as a decay of the MISMATCH so that the
 * value is re-anchored to the current goal every frame.
 *
 * Only the jump part of a goal change should ever be smoothed. The smooth part
 * — the foot travelling across a slope — is cancelled before this is called, by
 * `measured.drift`; on its own this would lag a moving goal by velocity/rate
 * like any other exponential follower, whichever way it is written, which is
 * where the 35 mm heel strike on the gangway came from.
 *
 * Frame-rate independent by construction: n steps of dt leave
 * `exp(-rate * n * dt)` of the mismatch, whatever n is.
 */
function trail(current: number, goal: number, rate: number, dt: number, primed: boolean): number {
  if (!primed) return goal
  const residual = current - goal
  if (!Number.isFinite(residual)) return goal
  return goal + residual * Math.exp(-rate * dt)
}

/**
 * What the BODY is doing this frame, as opposed to what either foot is: set
 * once per `applyFootIK` and read by both feet. Module-scope: allocates
 * nothing, like every other scratch in here.
 */
const bodyFrame = { aloft: false, landed: false, rose: 0 }

/** Track one foot's grounding for this frame. */
function trackFoot(
  foot: FootState,
  grounding: FootGrounding,
  ctx: FootIKContext,
  weight: number,
  dt: number,
  state: FootIKState,
): void {
  /*
   * A LANDING IS AN ARRIVAL, AND AN ARRIVAL IS NOT SOMETHING TO EASE INTO.
   *
   * The easing in this module exists for a surface that changes UNDER a foot
   * that is already in contact — a kerb crossing under the shoe, the seam at
   * the top of the gangway — where a jump in the target is not a jump in the
   * world and a slow settle is what being lowered onto something looks like.
   * A body that has just fallen 1.55 m is the other case entirely: it is ON the
   * surface this frame, by definition, because the surface is what stopped it.
   * Dropping the priming here snaps the height AND the sole angle to the plane
   * actually under each foot, so the foot lands on the slope at the slope's own
   * angle instead of landing flat and rolling onto it over the next 70 ms.
   *
   * What it deliberately does NOT do is absorb anything. The knee flexion that
   * swallows a 6 m/s impact is stance compression, which is the gait's, and a
   * second opinion about it from here would fight the gait's spring rather than
   * add to it. This layer's whole job on the frame of touchdown is to put the
   * soles exactly on the surface and then get out of the way.
   */
  if (bodyFrame.landed) grounding.primed = false

  measureSurface(foot, grounding, ctx)
  grounding.grounded = measured.grounded
  if (!measured.grounded) state.offSurface = true

  // How much of a surface BELOW the body is a step the foot is taking, and how
  // much of it is a drop the body is walking off. 1 down to `MAX_FOOT_DROP`,
  // fading to 0 at `MAX_FOOT_LIFT`, where `measureSurface` has already clamped
  // the probe — so the fade is exactly spent when the clamp takes over, and a
  // surface the leg could not have reached anyway is left alone instead of
  // reached at.
  const span = (MAX_FOOT_LIFT - MAX_FOOT_DROP) * ctx.scale
  const stepDown = clamp((MAX_FOOT_LIFT * ctx.scale - (ctx.originY - measured.height)) / span, 0, 1)

  // The claim ladder. Documented in full on `FootGrounding.claim`; the order of
  // these four is the policy and is not arbitrary. Continuous at the crossing of
  // the surface test, where both expressions are `originY`.
  const claim = bodyFrame.aloft
    ? 0
    : measured.height > ctx.originY
      ? 1
      : (foot.planted || bodyFrame.landed ? 1 : weight) * stepDown
  const goal = ctx.originY + (measured.height - ctx.originY) * claim
  const pitchGoal = measured.pitch * claim
  const bankGoal = measured.bank * claim

  // Carry the tracked height along with the foot's own travel across the fitted
  // plane first, so the easing below never has to chase that part of the motion.
  if (grounding.primed) grounding.surfaceY += measured.drift * claim

  /*
   * And carry it along with the BODY, while the body is falling.
   *
   * Same argument as `measured.drift` and the same arithmetic: an exponential
   * approach lags a MOVING goal by velocity/rate, and with no claim on the
   * ground the goal is `originY`, which during a fall is moving at whatever
   * gravity has reached. At the 6.8 m/s a 2.4 m drop ends at, 11 e-folds a
   * second is 0.62 m of lag — past `MAX_FOOT_LIFT`, so the whole of the clamp,
   * for the whole of the fall: both feet pinned half a metre above the body's
   * own plane, up around its knees. Cancelling the body's own motion leaves the
   * goal stationary in the frame the easing works in, so a falling body's feet
   * come out exactly where the gait put them.
   *
   * Weighted by `1 - claim` because that is how much of the goal `originY` is,
   * which makes it zero for a surface that has a full claim — a real surface
   * does not move just because the body does. With the ladder as it stands that
   * weight is always 1 here, since airborne means no claim at all; it is written
   * this way so it stays right, and continuous, if a surface ever keeps part of
   * a claim through a fall.
   *
   * Only while airborne: a SUPPORTED body's y is a surface height, and its
   * motion is already answered by `measured.drift`, which tracks the foot's own
   * travel across the same surface the body is standing on.
   */
  if (grounding.primed && bodyFrame.aloft) grounding.surfaceY += bodyFrame.rose * (1 - claim)

  // Rising is faster than falling: a foot going UP onto something has to be
  // there before it lands, and the clamp below would be doing the work anyway;
  // a foot being lowered off something is allowed to take its time, because
  // that is what being lowered looks like.
  const rate = goal > grounding.surfaceY ? FOOT_IK_RISE : FOOT_IK_FALL
  grounding.surfaceY = trail(grounding.surfaceY, goal, rate, dt, grounding.primed)
  grounding.pitch = trail(grounding.pitch, pitchGoal, FOOT_IK_TILT, dt, grounding.primed)
  grounding.bank = trail(grounding.bank, bankGoal, FOOT_IK_TILT, dt, grounding.primed)
  grounding.primed = true
  grounding.weight = weight
  grounding.claim = claim

  // The one hard rule: a foot in contact is never under the surface. Smoothing
  // may lag a foot being lowered; it may not leave a planted sole inside the
  // planking while it catches up.
  //
  // Not while airborne, where `planted` is the gait still walking on its own
  // plane with nothing under it: there is no contact to protect, the goal is the
  // body's own y, and forcing the tracked height up to it would be undoing the
  // cancellation above a frame after making it.
  if (foot.planted && !bodyFrame.aloft && measured.grounded && grounding.surfaceY < goal) {
    grounding.surfaceY = goal
    state.clamps += 1
  }

  if (!Number.isFinite(grounding.surfaceY)) grounding.surfaceY = ctx.originY
  if (!Number.isFinite(grounding.pitch)) grounding.pitch = 0
  if (!Number.isFinite(grounding.bank)) grounding.bank = 0
  // Bounded in the world, where the probe was bounded, so the derived rig-local
  // lift is bounded too however odd the scale is.
  const reach = MAX_FOOT_LIFT * ctx.scale
  grounding.surfaceY = clamp(grounding.surfaceY, ctx.originY - reach, ctx.originY + reach)
}

/**
 * Ground a posed body: re-place both feet on the real surface and re-solve.
 *
 * Call AFTER the animator has produced `pose` and BEFORE it is applied to the
 * rig. Reads the pelvis orientation and the sole yaw off the pose it is given,
 * overwrites every leg and foot channel, and leaves everything above the hips
 * alone.
 *
 * Returns `state`, which doubles as the frame's diagnostics.
 */
export function applyFootIK(
  pose: AvatarPose,
  rig: GaitRig,
  ctx: FootIKContext,
  state: FootIKState,
  dt: number,
): FootIKState {
  state.offSurface = false
  // A zero or negative scale, or a non-finite step, means somebody is still
  // initialising. Leave the pose exactly as the gait made it.
  if (!(ctx.scale > 1e-4) || !Number.isFinite(dt) || dt <= 0) return state
  if (!Number.isFinite(ctx.originY) || !Number.isFinite(ctx.yaw)) return state

  /* ---- what the body is doing ---- */

  /*
   * Airborne, and the frame it stopped being airborne, which this layer works
   * out itself from the edge rather than asking for a second field: physics
   * owns whether the body is supported, and "it was not and now it is" is the
   * landing, whatever velocity it arrived with. That makes the landing honest
   * even if the body only left the ground for two frames stepping off a kerb,
   * and it means this layer needs nothing from the physics module but the one
   * boolean. The impact velocity is deliberately not consumed — the response to
   * it is stance compression and that is the gait's.
   */
  const aloft = ctx.airborne === true
  bodyFrame.aloft = aloft
  bodyFrame.landed = state.tracking && state.airborne && !aloft
  bodyFrame.rose = state.tracking ? ctx.originY - state.lastOriginY : 0
  state.airborne = aloft
  state.landed = bodyFrame.landed
  state.lastOriginY = ctx.originY
  state.tracking = true

  /* ---- how much claim the ground has on each foot ---- */

  // The gait owns the flight window; `flightProgress` is its published view of
  // it. Shaped by a half sine so the hand-over is zero-velocity at both
  // boundaries. The shape is this layer's, not a copy of the gait's arc: all
  // that is read from the gait is WHEN the window is, which is why a ballistic
  // flight arc changes nothing here. This is a stride's flight and has nothing
  // to do with `ctx.airborne` — see the physics contract at the top.
  const flight = Math.sin(Math.PI * clamp(flightProgress(rig.phase, rig.params.duty), 0, 1))
  const weight = clamp(1 - flight, 0, 1)

  trackFoot(rig.left, state.left, ctx, weight, dt, state)
  trackFoot(rig.right, state.right, ctx, weight, dt, state)

  /* ---- ankle targets ---- */

  if (resolveFoot(rig.left, state.left, ctx)) state.clamps += 1
  target.leftSole = resolved.sole
  target.leftY = resolved.ankleY
  target.leftZ = resolved.ankleZ
  state.left.lift = resolved.lift
  if (resolveFoot(rig.right, state.right, ctx)) state.clamps += 1
  target.rightSole = resolved.sole
  target.rightY = resolved.ankleY
  target.rightZ = resolved.ankleZ
  state.right.lift = resolved.lift

  target.leftYaw = soleYawOf(pose, -1)
  target.rightYaw = soleYawOf(pose, 1)

  /* ---- the pelvis goes with the lower foot ---- */

  // Not the average: at the lower foot the leg is already as long as it gets,
  // so splitting the difference asks it to stretch and the solver clamps, which
  // is the body visibly growing. Dropping to the lower foot leaves the HIGHER
  // leg to take up the difference by bending, which is what a person does
  // standing across a slope.
  state.pelvis = clamp(
    Math.min(state.left.lift, state.right.lift),
    -MAX_FOOT_LIFT,
    MAX_FOOT_LIFT,
  )

  /* ---- legs ---- */

  // `pose.hipsOffsetX` is the pelvis's lateral shift onto the carrying leg, set
  // by the gait and APPLIED BY THE RENDERER, so the legs have to be solved
  // against it or the shift is drawn as foot slide. Measured with it: 0.1 mm of
  // travel on a planted sole point. Without it: 31 mm, which is most of the
  // 24 mm shift and visible as a shimmy at every step.
  let hipY = pose.hipsOffsetY + state.pelvis
  // Normally one pass: the pelvis went down with the lower foot, so both legs
  // are inside their reach by construction. The loop is for the frame where
  // they are not — a step onto something while the body is already crouched —
  // and it asks the SOLVER how far out of reach it was rather than keeping a
  // second copy of the leg's length to compare against. It always ends on a
  // solve taken AT the `hipY` that gets written, so the two can never disagree.
  for (let pass = 0; ; pass += 1) {
    solveLeg(
      rig.left.ankleX,
      target.leftY,
      target.leftZ,
      hipY,
      pose.hipsPitch,
      pose.hipsRoll,
      pose.hipsYaw,
      -1,
      leftLeg,
      pose.hipsOffsetX,
    )
    solveLeg(
      rig.right.ankleX,
      target.rightY,
      target.rightZ,
      hipY,
      pose.hipsPitch,
      pose.hipsRoll,
      pose.hipsYaw,
      1,
      rightLeg,
      pose.hipsOffsetX,
    )
    const over = Math.max(leftLeg.clampedBy, rightLeg.clampedBy)
    if (over <= 1e-5 || pass >= 4) break
    // Dropping the pelvis only shortens a leg while the hip is ABOVE the ankle.
    // With a foot up on something higher than the hip — which the clamps above
    // bound but do not forbid — dropping further would lengthen the reach, so
    // stop and let the solver's own clamp show up in the diagnostics instead.
    if (HIP_HEIGHT + hipY <= Math.max(target.leftY, target.rightY)) break
    hipY -= over
  }
  state.clampedBy = Math.max(leftLeg.clampedBy, rightLeg.clampedBy)
  pose.hipsOffsetY = hipY

  pose.leftThighPitch = leftLeg.thighPitch
  pose.leftThighRoll = leftLeg.thighRoll
  pose.leftShinPitch = leftLeg.shinPitch
  pose.rightThighPitch = rightLeg.thighPitch
  pose.rightThighRoll = rightLeg.thighRoll
  pose.rightShinPitch = rightLeg.shinPitch

  /* ---- feet ---- */

  solveSole(
    target.leftSole,
    state.left.bank,
    target.leftYaw,
    pose,
    leftLeg.thighPitch,
    leftLeg.thighRoll,
    leftLeg.shinPitch,
    -1,
    leftAngles,
  )
  solveSole(
    target.rightSole,
    state.right.bank,
    target.rightYaw,
    pose,
    rightLeg.thighPitch,
    rightLeg.thighRoll,
    rightLeg.shinPitch,
    1,
    rightAngles,
  )
  pose.leftFootPitch = leftAngles.pitch
  pose.leftFootYaw = leftAngles.yaw
  pose.leftFootRoll = leftAngles.roll
  pose.rightFootPitch = rightAngles.pitch
  pose.rightFootYaw = rightAngles.yaw
  pose.rightFootRoll = rightAngles.roll

  return state
}

/* ------------------------------------------------------------------ *
 * Measurement, for the harness
 * ------------------------------------------------------------------ */

/**
 * World y the grounded sole of one foot is being asked to sit at, and the
 * surface height it was measured against. The test asserts these agree; the
 * renderer never calls it.
 */
export function groundedSoleY(
  rig: GaitRig,
  state: FootIKState,
  ctx: FootIKContext,
  side: 'left' | 'right',
): { soleY: number; surfaceY: number | null } {
  const foot = side === 'left' ? rig.left : rig.right
  const grounding = side === 'left' ? state.left : state.right
  resolveFoot(foot, grounding, ctx)
  // The pin's own rig-local z, from the ankle the solve is aiming at.
  const localZ = resolved.ankleZ - pinReach(resolved.sole, foot.pinC)
  const sin = Math.sin(ctx.yaw)
  const cos = Math.cos(ctx.yaw)
  const worldX = ctx.originX + ctx.scale * (foot.ankleX * cos + localZ * sin)
  const worldZ = ctx.originZ + ctx.scale * (-foot.ankleX * sin + localZ * cos)
  return {
    soleY: ctx.originY + ctx.scale * (resolved.ankleY - pinRise(resolved.sole, foot.pinC)),
    surfaceY: ctx.probe(worldX, worldZ),
  }
}
