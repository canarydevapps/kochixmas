/**
 * The gait: one continuous function of ground speed, from a stroll to a sprint.
 *
 * THERE IS NO WALK/RUN STATE MACHINE HERE. Stride length, cadence, duty factor,
 * crouch, foot lift, ankle angles and posture are all read off speed-indexed
 * curves and eased, so the body lengthens into a run the way a body does. The
 * animator above still has states, but `walk` and `jog` evaluate to the SAME
 * pose at the same speed, which makes the crossfade between them a no-op and
 * removes the pop entirely.
 *
 * THE FEET DO NOT SLIDE, and it is not a tuning job — it is the construction:
 *
 *  1. A foot in contact owns a PIN: a material point on its sole (the heel at a
 *     heel strike, the ball from mid-stance on) together with the body's
 *     odometer reading at the moment it was pinned. For as long as the pin
 *     holds, that point's position relative to the body is
 *     (pin position + distance travelled since). Its WORLD position is
 *     therefore constant by arithmetic, whatever happens to speed, stride or
 *     cadence in the meantime.
 *  2. The ankle is then derived FROM the pin and the sole angle, not animated.
 *     That is what lets the foot roll heel-to-toe through stance — the real
 *     mechanism that gets a 0.72 m step out of an 0.85 m leg without the hips
 *     dropping 12 cm at every heel strike.
 *  3. The hips are never placed higher than a planted leg can reach, so the
 *     two-bone solve never has to clamp. The resulting cap IS the body bob:
 *     it appears at the right moments, with the right depth, for free.
 *
 * Everything is a pure function of (gait state, speed). Nothing reads a clock,
 * nothing allocates per frame, nothing is random.
 */

import { Euler, Quaternion, Vector3 } from 'three'
import {
  ANKLE_HEIGHT,
  BALL_FORWARD,
  HEEL_BACK,
  HIP_HEIGHT,
  HIP_X,
  LEG_LENGTH,
  SHIN_LENGTH,
  THIGH_LENGTH,
} from './skeleton'
import { clamp, sampleCurve, smoothstep } from './pose'
import type { AvatarPose } from './pose'

const TAU = Math.PI * 2

/** Ground speeds the controller uses. Exported so callers stay in sync. */
export const WALK_SPEED = 1.4
export const JOG_SPEED = 3.2
export const RUN_SPEED = 4.3
export const SPRINT_SPEED = 5.4

/* ------------------------------------------------------------------ *
 * Speed curves.
 *
 * Authored as "what this is at a stroll / walk / fast walk / jog / run /
 * sprint" rather than as a formula, because every one of these numbers was
 * checked against a real figure and a formula hides that. Cadence is NOT in
 * the table: it falls out as speed / (2 * stride), which is the whole reason
 * the feet can be planted.
 *
 *   1.40 m/s -> 0.72 m step, 1.94 steps/s (117 spm)
 *   3.20 m/s -> 1.12 m step, 2.86 steps/s (171 spm)
 *   4.30 m/s -> 1.38 m step, 3.12 steps/s (187 spm)
 *   5.40 m/s -> 1.60 m step, 3.38 steps/s (203 spm)
 * ------------------------------------------------------------------ */

const SPEEDS = [0, 0.4, 0.9, 1.4, 2.2, 3.2, 4.3, 5.4, 7] as const

/** Metres covered by ONE step — half a cycle. */
const STRIDE = [0.22, 0.38, 0.56, 0.72, 0.92, 1.12, 1.38, 1.6, 1.92] as const
/** Fraction of the cycle a foot is on the ground. Above 0.5 there is double
 *  support (a walk); below it there is a flight phase (a run). */
const DUTY = [0.7, 0.68, 0.64, 0.6, 0.55, 0.44, 0.36, 0.3, 0.26] as const
/** Metres the hips sit below a locked-knee stand. */
const CROUCH = [0.012, 0.022, 0.034, 0.04, 0.07, 0.12, 0.17, 0.21, 0.24] as const
/** Extra dip at mid-stance — the knee absorbing the landing. Running only. */
const STANCE_DIP = [0, 0, 0, 0.006, 0.025, 0.05, 0.062, 0.07, 0.075] as const
/** Peak extra ankle height during the swing. */
const SWING_LIFT = [0.03, 0.05, 0.07, 0.09, 0.13, 0.19, 0.25, 0.31, 0.36] as const
/** Sole angle at touchdown. Positive is toe-up: a walk lands on the heel, a
 *  sprint lands on the forefoot, and the crossover is continuous. */
const STRIKE_ANGLE = [0.04, 0.16, 0.28, 0.3, 0.26, 0.14, 0.02, -0.08, -0.14] as const
/** Plantarflexion at toe-off (magnitude; the sole angle is its negative). */
const TOE_OFF_ANGLE = [0.18, 0.24, 0.32, 0.4, 0.46, 0.52, 0.56, 0.58, 0.6] as const
/** Ballistic rise of the hips while both feet are off the ground. Small on
 *  purpose: g * t^2 / 8 for a 0.12 s float is 17 mm, not the 10 cm people
 *  expect. The oscillation you see in a run is mostly STANCE_DIP. */
const FLIGHT_RISE = [0, 0, 0, 0, 0, 0.004, 0.012, 0.018, 0.024] as const
/** Half the lateral distance between the feet. Runners land near one line. */
const STANCE_WIDTH = [0.095, 0.092, 0.088, 0.085, 0.078, 0.062, 0.05, 0.042, 0.038] as const
/** Posture blend, 0 = strolling, 1 = flat out. Drives lean, arm swing and
 *  elbow bend only — never the legs. */
const STYLE = [0, 0, 0, 0.02, 0.22, 0.55, 0.82, 0.96, 1] as const

export type GaitParams = {
  stride: number
  duty: number
  crouch: number
  stanceDip: number
  lift: number
  strikeAngle: number
  toeOffAngle: number
  flightRise: number
  width: number
  style: number
}

export function createGaitParams(): GaitParams {
  return {
    stride: STRIDE[0],
    duty: DUTY[0],
    crouch: CROUCH[0],
    stanceDip: 0,
    lift: SWING_LIFT[0],
    strikeAngle: STRIKE_ANGLE[0],
    toeOffAngle: TOE_OFF_ANGLE[0],
    flightRise: 0,
    width: STANCE_WIDTH[0],
    style: 0,
  }
}

/** Instantaneous (un-eased) gait parameters for a ground speed. */
export function gaitParamsFor(speed: number, out: GaitParams): GaitParams {
  const s = Math.abs(speed)
  out.stride = sampleCurve(SPEEDS, STRIDE, s)
  out.duty = sampleCurve(SPEEDS, DUTY, s)
  out.crouch = sampleCurve(SPEEDS, CROUCH, s)
  out.stanceDip = sampleCurve(SPEEDS, STANCE_DIP, s)
  out.lift = sampleCurve(SPEEDS, SWING_LIFT, s)
  out.strikeAngle = sampleCurve(SPEEDS, STRIKE_ANGLE, s)
  out.toeOffAngle = sampleCurve(SPEEDS, TOE_OFF_ANGLE, s)
  out.flightRise = sampleCurve(SPEEDS, FLIGHT_RISE, s)
  out.width = sampleCurve(SPEEDS, STANCE_WIDTH, s)
  out.style = sampleCurve(SPEEDS, STYLE, s)
  return out
}

/** Step length for a ground speed. Exported: the controller and the footstep
 *  audio both want to know the cadence. */
export function strideLengthFor(speed: number): number {
  return sampleCurve(SPEEDS, STRIDE, Math.abs(speed))
}

/** Steps per second at a ground speed. */
export function cadenceFor(speed: number): number {
  return Math.abs(speed) / Math.max(0.05, strideLengthFor(speed))
}

/** e-folds per second for easing the parameters toward their target. */
export const GAIT_PARAM_DAMP = 4.5

/** Never quite lock the knee. 0.998 of full extension is about 5 degrees of
 *  flexion — a relaxed stand. Lower values look permanently crouched. */
const IK_REACH = 0.998
const MAX_LEG_REACH = LEG_LENGTH * IK_REACH
/** The ankle is never this close to the hip; guards the IK's divisions. */
const MIN_LEG_REACH = 0.42
/**
 * How far the hips may ever be driven below a locked-knee stand, metres.
 *
 * The reach ceiling normally sets this, and normally it is gentle. But feed the
 * solver an impossible input — the speed whipped back and forth several times a
 * second — and the two feet can end up far enough apart that the ceiling asks
 * for a full squat. Better to let one leg fall a centimetre short for a frame
 * than to drop the whole body into a crouch nobody asked for.
 */
const MAX_HIP_DROP = 0.3

/** Fraction of stance spent rolling flat from the strike angle. */
const FLATTEN_FRACTION = 0.16
/** Fraction of stance at which the heel starts to come up. */
const HEEL_OFF_AT = 0.68
/** Fraction of the swing spent dorsiflexing clear of the ground. */
const CLEAR_FRACTION = 0.3
/** Sole angle at mid-swing. Toe slightly up: that is the clearance. */
const SWING_CLEAR_ANGLE = 0.14
/** Lift profile exponent. Below 1 the foot snaps up off the toe fast, which is
 *  what keeps the toe from scuffing in the first few per cent of the swing. */
const LIFT_SKEW = 0.62
/** Swing fraction over which a late-started arc fades its lift in. */
const LIFT_FADE_SPAN = 0.3

/* ------------------------------------------------------------------ *
 * Per-foot contact state
 * ------------------------------------------------------------------ */

export type FootState = {
  planted: boolean
  /** Offset of the pinned point from the ankle along the sole: +HEEL_BACK for
   *  a heel pin, -BALL_FORWARD for a ball pin. */
  pinC: number
  /** Rig-local z of the pinned point at the moment it was pinned. */
  pinZ: number
  /** Rig-local x of the pinned point. Held while in contact so a planted foot
   *  cannot drift sideways, and rotated when the body turns under it. */
  pinX: number
  /** Odometer reading when it was pinned, metres. */
  pinOdometer: number
  /** Radians the body has turned since this foot went down, after the cap. */
  pinTwist: number
  /** True once this stance has handed the pin over to the ball. */
  rolled: boolean
  /** Ankle state at toe-off, where the swing arc starts. */
  liftOffZ: number
  liftOffY: number
  liftOffAngle: number
  /**
   * Swing progress the foot's arc was started from, when that was not 0.
   *
   * Only ever non-zero for the foot that is picked up to begin a stride from a
   * stand: it is already flat on the ground part-way through what the cycle
   * thinks is a swing, so the lift has to be faded in from there instead of
   * snapping to whatever the arc says.
   */
  liftFadeFrom: number

  /* resolved every frame, rig-local metres */
  ankleX: number
  ankleY: number
  ankleZ: number
  /** Sole angle, radians. Positive is toe-up. */
  soleAngle: number
  /** Metatarsal break, radians. Positive lifts the toe relative to the foot. */
  toeAngle: number
  /** 1 while in contact, 0 while swinging. */
  stance: number
  /** Swing progress 0..1; 0 while in contact. */
  swing: number
  /** Stance progress 0..1; 0 while swinging. */
  roll: number
}

function createFootState(side: 1 | -1): FootState {
  return {
    planted: false,
    pinC: HEEL_BACK,
    pinZ: 0,
    pinX: side * STANCE_WIDTH[0],
    pinOdometer: 0,
    pinTwist: 0,
    rolled: false,
    liftOffZ: 0,
    liftOffY: ANKLE_HEIGHT,
    liftOffAngle: 0,
    liftFadeFrom: 0,
    ankleX: side * STANCE_WIDTH[0],
    ankleY: ANKLE_HEIGHT,
    ankleZ: 0,
    soleAngle: 0,
    toeAngle: 0,
    stance: 1,
    swing: 0,
    roll: 0,
  }
}

export type GaitRig = {
  /** Cycle position in [0,1). The right foot touches down at 0, the left at 0.5. */
  phase: number
  /** Distance the body has travelled, metres. Monotonic. */
  odometer: number
  /** Eased parameters. The planted foot is held by its pin, not by these, so
   *  they are free to move mid-stance. */
  params: GaitParams
  /** Lightly smoothed ground speed, so posture does not jitter. */
  speed: number
  /** Seconds of shuffling-into-place still allowed. Bounds the settle. */
  settleCredit: number
  /**
   * The body's facing, radians, as last reported. Optional: pass it to
   * `updateGaitRig` and a planted foot stays put in the WORLD while the body
   * turns over it, up to MAX_FOOT_TWIST; leave it out and a planted foot is
   * only pinned in the body's own frame, so turning drags it.
   */
  bodyYaw: number
  left: FootState
  right: FootState
}

/**
 * Phase to start a stride from when stepping off from a stand. This is the
 * passing position, where the feet are closest to where a standing body's feet
 * already are.
 */
export const GAIT_START_PHASE = 0.27

export function createGaitRig(speed = 0): GaitRig {
  const rig: GaitRig = {
    phase: GAIT_START_PHASE,
    odometer: 0,
    params: createGaitParams(),
    speed: Math.abs(speed),
    settleCredit: 0,
    bodyYaw: Number.NaN,
    left: createFootState(-1),
    right: createFootState(1),
  }
  gaitParamsFor(speed, rig.params)
  return rig
}

/** Below this ground speed the body counts as stopping. */
const SETTLE_SPEED = 0.25
/** Cycles per second the gait creeps at while shuffling to a halt. */
const SETTLE_RATE = 1.05
/** Step length used for those shuffling steps, so the last one is short. */
const SETTLE_STRIDE = 0.1
/** Fore-aft gap between the feet that counts as "stood still". */
const SETTLE_SPLIT = 0.045
/** Seconds of shuffle allowed before the body simply stands where it is. */
const SETTLE_BUDGET = 1.8

/**
 * Radians the pelvis may twist over a planted foot before the foot gives up and
 * pivots. About 26 degrees, which is roughly where your own foot starts to
 * scuff if you turn without picking it up.
 */
const MAX_FOOT_TWIST = 0.45

/** Signed shortest way round from `from` to `to`. */
function shortestAngle(from: number, to: number): number {
  let delta = (to - from) % TAU
  if (delta > Math.PI) delta -= TAU
  if (delta < -Math.PI) delta += TAU
  return delta
}

/**
 * Turn the body under a foot that is already on the ground.
 *
 * A pinned point is held in the BODY's frame by the odometer, which is enough
 * while the body travels in a straight line. Turn, and the body's frame rotates
 * under it: to leave the foot where it is in the world, its coordinates in the
 * new frame have to be counter-rotated by the same amount. Past MAX_FOOT_TWIST
 * we stop counter-rotating and let the foot pivot, because that is what a real
 * foot does rather than tear the knee off.
 */
function turnFootUnderBody(foot: FootState, deltaYaw: number, odometer: number): void {
  const allowed = clamp(foot.pinTwist + deltaYaw, -MAX_FOOT_TWIST, MAX_FOOT_TWIST) - foot.pinTwist
  if (allowed === 0) return
  foot.pinTwist += allowed
  const travelled = odometer - foot.pinOdometer
  const z = foot.pinZ + travelled
  const x = foot.pinX
  const c = Math.cos(allowed)
  const sn = Math.sin(allowed)
  foot.pinX = x * c - z * sn
  foot.pinZ = x * sn + z * c - travelled
}

/**
 * Sole angle through the stance: toe-up at a heel strike, flat through
 * mid-stance, plantarflexed at toe-off. Continuous at both ends of stance.
 */
function stanceSoleAngle(roll: number, strike: number, toeOff: number): number {
  if (roll < FLATTEN_FRACTION) {
    return strike * (1 - smoothstep(roll / FLATTEN_FRACTION))
  }
  if (roll < HEEL_OFF_AT) return 0
  return -toeOff * smoothstep((roll - HEEL_OFF_AT) / (1 - HEEL_OFF_AT))
}

/** Sole angle through the swing: dorsiflex hard off the toe, then settle onto
 *  the strike angle. */
function swingSoleAngle(w: number, liftOff: number, strike: number): number {
  if (w < CLEAR_FRACTION) {
    return liftOff + (SWING_CLEAR_ANGLE - liftOff) * smoothstep(w / CLEAR_FRACTION)
  }
  const t = (w - CLEAR_FRACTION) / (1 - CLEAR_FRACTION)
  return SWING_CLEAR_ANGLE + (strike - SWING_CLEAR_ANGLE) * smoothstep(t)
}

/** Ankle height for a sole angle with the pinned point on the ground. */
function ankleHeightFor(angle: number, pinC: number): number {
  return ANKLE_HEIGHT * Math.cos(angle) + pinC * Math.sin(angle)
}

/** Ankle z relative to the pinned point, for a sole angle. */
function ankleOffsetZ(angle: number, pinC: number): number {
  return ANKLE_HEIGHT * Math.sin(angle) - pinC * Math.cos(angle)
}

type StanceGeometry = { front: number; pinZ: number; pinC: number }
const stanceScratch: StanceGeometry = { front: 0, pinZ: 0, pinC: HEEL_BACK }

/**
 * Half the ankle's fore-aft excursion, and where the pin goes down, for the
 * current parameters.
 *
 * The body travels `2 * stride * duty` while one foot is in contact. The foot
 * rolls forward over itself during that time, which buys back a few
 * centimetres; the rest is what the leg has to reach. Splitting the excursion
 * evenly about the hips is what keeps the stride symmetric fore and aft.
 */
function stanceGeometry(params: GaitParams, out: StanceGeometry): StanceGeometry {
  const travel = 2 * params.stride * params.duty
  const strike = params.strikeAngle
  const pinC = strike >= 0 ? HEEL_BACK : -BALL_FORWARD
  const eStrike = ankleOffsetZ(strike, pinC)
  // Where the ankle ends up at toe-off, measured from the strike pin. Holds for
  // a heel pin that later hands over to the ball AND for a forefoot strike that
  // never does: with pinC = -BALL_FORWARD the handover terms cancel.
  const eToeOff =
    -pinC -
    BALL_FORWARD -
    ANKLE_HEIGHT * Math.sin(params.toeOffAngle) +
    BALL_FORWARD * Math.cos(params.toeOffAngle)
  out.front = (travel + eToeOff - eStrike) / 2
  out.pinZ = -out.front - eStrike
  out.pinC = pinC
  return out
}

function plantFoot(
  foot: FootState,
  params: GaitParams,
  odometer: number,
  roll: number,
  side: 1 | -1,
): void {
  const geometry = stanceGeometry(params, stanceScratch)
  foot.planted = true
  foot.rolled = geometry.pinC < 0
  foot.pinC = geometry.pinC
  foot.pinZ = geometry.pinZ
  foot.pinX = side * params.width
  foot.pinTwist = 0
  // Back-date the pin by however far into stance this frame already is, so
  // touchdown lands where the geometry says and not up to a frame late.
  foot.pinOdometer = odometer - 2 * params.stride * params.duty * roll
}

function resolveStance(foot: FootState, roll: number, params: GaitParams, odometer: number): void {
  const angle = stanceSoleAngle(roll, params.strikeAngle, params.toeOffAngle)

  // Hand the pin from the heel to the ball once the foot is flat. Both points
  // are on the ground at that instant, so the swap moves nothing.
  if (!foot.rolled && roll >= FLATTEN_FRACTION) {
    const ankleZ = foot.pinZ + (odometer - foot.pinOdometer) + ankleOffsetZ(angle, foot.pinC)
    foot.pinZ = ankleZ - ankleOffsetZ(angle, -BALL_FORWARD)
    foot.pinOdometer = odometer
    foot.pinC = -BALL_FORWARD
    foot.rolled = true
  }

  foot.soleAngle = angle
  foot.ankleX = foot.pinX
  foot.ankleY = ankleHeightFor(angle, foot.pinC)
  foot.ankleZ = foot.pinZ + (odometer - foot.pinOdometer) + ankleOffsetZ(angle, foot.pinC)
  // Keep the toe pad flat on the ground as the heel comes up; let it relax
  // while the sole is toe-up and the toe is in the air anyway.
  foot.toeAngle = Math.max(0, -angle)
  foot.stance = 1
  foot.swing = 0
  foot.roll = roll
}

function resolveSwing(foot: FootState, w: number, params: GaitParams): void {
  const geometry = stanceGeometry(params, stanceScratch)
  const strike = params.strikeAngle
  const strikeY = ankleHeightFor(strike, geometry.pinC)
  const strikeZ = geometry.pinZ + ankleOffsetZ(strike, geometry.pinC)

  // Cubic Hermite in z. The tangent at BOTH ends is the rate a pinned foot
  // moves backwards through the body, because that is zero velocity in world
  // terms. A foot that touches down still drifting forward skids on contact,
  // and that is the most obvious skate there is.
  const m = 2 * params.stride * (1 - params.duty)
  const w2 = w * w
  const w3 = w2 * w
  const h00 = 2 * w3 - 3 * w2 + 1
  const h10 = w3 - 2 * w2 + w
  const h01 = -2 * w3 + 3 * w2
  const h11 = w3 - w2
  foot.ankleZ = h00 * foot.liftOffZ + h10 * m + h01 * strikeZ + h11 * m

  // Skewed arc: up fast off the toe, down gently onto the heel.
  const arc = Math.sin(Math.PI * Math.pow(w, LIFT_SKEW))
  const fade =
    foot.liftFadeFrom > 0 ? smoothstep((w - foot.liftFadeFrom) / LIFT_FADE_SPAN) : 1
  foot.ankleY =
    foot.liftOffY + (strikeY - foot.liftOffY) * smoothstep(w) + params.lift * arc * fade

  foot.soleAngle = swingSoleAngle(w, foot.liftOffAngle, strike)
  foot.toeAngle = Math.max(0, -foot.soleAngle) * (1 - smoothstep(w / CLEAR_FRACTION))
  foot.stance = 0
  foot.swing = w
  foot.roll = 0
}

function solveFoot(
  foot: FootState,
  q: number,
  params: GaitParams,
  odometer: number,
  side: 1 | -1,
): void {
  const duty = clamp(params.duty, 0.2, 0.92)
  if (q < duty) {
    const roll = q / duty
    if (!foot.planted) plantFoot(foot, params, odometer, roll, side)
    resolveStance(foot, roll, params, odometer)
    return
  }

  if (foot.planted) {
    // Snapshot the ankle where a STILL-pinned foot would be this instant, not
    // where it was last frame: toe-off almost never lands on a frame boundary,
    // and the stale value loses the part of the frame the foot was still down
    // for, which is a one-frame skid at a full stride's speed.
    const angle = stanceSoleAngle(1, params.strikeAngle, params.toeOffAngle)
    foot.liftOffZ = foot.pinZ + (odometer - foot.pinOdometer) + ankleOffsetZ(angle, foot.pinC)
    foot.liftOffY = ankleHeightFor(angle, foot.pinC)
    foot.liftOffAngle = angle
    foot.liftFadeFrom = 0
    foot.planted = false
  }

  resolveSwing(foot, (q - duty) / (1 - duty), params)
  // A swinging foot tracks the body's current stance width; only a planted one
  // holds a pinned lateral position.
  foot.ankleX = side * params.width
}

const paramScratch = createGaitParams()

/**
 * Step the gait one frame. Call once, then read poses from it.
 *
 * `bodyYaw` is optional and the whole thing works without it; supply the
 * avatar's facing and planted feet additionally hold still in WORLD space while
 * the body turns over them.
 */
export function updateGaitRig(
  rig: GaitRig,
  speed: number,
  dt: number,
  bodyYaw?: number,
): GaitRig {
  const ground = Math.abs(speed)
  rig.speed += (ground - rig.speed) * (1 - Math.exp(-12 * dt))

  // Turn FIRST, then travel. That is the order the controller works in — it
  // swings the heading round and then walks along the new one — and getting it
  // backwards leaves a per-frame commutation error of v * dt * dYaw, which
  // measured as a steady 0.03 m/s of foot slide through a sustained turn.
  if (bodyYaw !== undefined && Number.isFinite(bodyYaw)) {
    if (Number.isFinite(rig.bodyYaw)) {
      const deltaYaw = shortestAngle(rig.bodyYaw, bodyYaw)
      if (deltaYaw !== 0) {
        if (rig.left.planted) turnFootUnderBody(rig.left, deltaYaw, rig.odometer)
        if (rig.right.planted) turnFootUnderBody(rig.right, deltaYaw, rig.odometer)
      }
    }
    rig.bodyYaw = bodyYaw
  }

  rig.odometer += ground * dt

  const split = Math.abs(rig.left.ankleZ - rig.right.ankleZ)
  const airborne = !(rig.left.planted && rig.right.planted)

  gaitParamsFor(ground, paramScratch)

  let cycles = (ground / (2 * Math.max(0.05, rig.params.stride))) * dt

  if (ground < SETTLE_SPEED) {
    // Stopping mid-stride would freeze a foot in the air, and a crossfade out
    // of that drags it through the ground. Instead let the cycle creep on, with
    // a short step length, until both feet are down and level under the body —
    // which is what a person does when they stop. The planted foot is
    // unaffected: its pin is held by the odometer, which has stopped.
    if (rig.settleCredit > 0 && (airborne || split > SETTLE_SPLIT)) {
      cycles = Math.max(cycles, SETTLE_RATE * dt)
      rig.settleCredit -= dt
      paramScratch.stride = SETTLE_STRIDE
    }
  } else {
    rig.settleCredit = SETTLE_BUDGET
  }

  const next = rig.phase + cycles
  rig.phase = next - Math.floor(next)

  const k = 1 - Math.exp(-GAIT_PARAM_DAMP * dt)
  const p = rig.params
  p.stride += (paramScratch.stride - p.stride) * k
  p.duty += (paramScratch.duty - p.duty) * k
  p.crouch += (paramScratch.crouch - p.crouch) * k
  p.stanceDip += (paramScratch.stanceDip - p.stanceDip) * k
  p.lift += (paramScratch.lift - p.lift) * k
  p.strikeAngle += (paramScratch.strikeAngle - p.strikeAngle) * k
  p.toeOffAngle += (paramScratch.toeOffAngle - p.toeOffAngle) * k
  p.flightRise += (paramScratch.flightRise - p.flightRise) * k
  p.width += (paramScratch.width - p.width) * k
  p.style += (paramScratch.style - p.style) * k

  const leftPhase = rig.phase >= 0.5 ? rig.phase - 0.5 : rig.phase + 0.5
  solveFoot(rig.right, rig.phase, p, rig.odometer, 1)
  solveFoot(rig.left, leftPhase, p, rig.odometer, -1)
  return rig
}

/**
 * Step off into a stride.
 *
 * Snaps the parameters to the new speed — nothing is mid-swing worth protecting
 * — but deliberately leaves the PHASE and the PINS exactly where they are. An
 * earlier version restarted the cycle at the passing position, which looks
 * tidy on paper and in practice teleports whichever foot was already on the
 * ground to wherever the new cycle thinks it should be: measured, a quarter of
 * a metre in one frame, 14.6 m/s of slide, on every stand-to-walk. The feet are
 * already somewhere; the cycle has to start from there.
 */
export function resetGaitRig(rig: GaitRig, speed: number): void {
  gaitParamsFor(speed, rig.params)
  rig.settleCredit = SETTLE_BUDGET

  const p = rig.params
  const geometry = stanceGeometry(p, stanceScratch)
  const travel = 2 * p.stride * p.duty

  // Take the weight on whichever foot is further forward and swing the other
  // one, which is what a body does: you push off the back foot.
  const rightLeads = rig.right.ankleZ <= rig.left.ankleZ
  const stance = rightLeads ? rig.right : rig.left
  const swing = rightLeads ? rig.left : rig.right

  // Where in a stride does the weight-bearing foot's CURRENT position put it?
  // Entering the cycle at that point is what makes the first step short — the
  // foot has less than a full stance left to run — instead of asking it to stay
  // down until it is half a metre behind anything the leg can reach.
  const floor = p.duty > 0.5 ? (p.duty - 0.5) / p.duty + 0.03 : 0.05
  const roll = clamp((stance.ankleZ + geometry.front) / Math.max(0.05, travel), floor, 0.86)
  const q = roll * p.duty
  const phase = rightLeads ? q : q + 0.5
  rig.phase = phase - Math.floor(phase)

  // Re-pin the stance foot exactly where it stands, so taking the weight on it
  // does not move it.
  const angle = stanceSoleAngle(roll, p.strikeAngle, p.toeOffAngle)
  stance.planted = true
  stance.rolled = true
  stance.pinC = -BALL_FORWARD
  stance.pinOdometer = rig.odometer
  stance.pinZ = stance.ankleZ - ankleOffsetZ(angle, -BALL_FORWARD)
  stance.pinTwist = 0

  // Start the other foot's arc from where it is standing, with its lift faded
  // in rather than snapped on.
  const swingQ = rightLeads ? q + 0.5 : q
  swing.planted = false
  swing.liftOffZ = swing.ankleZ
  swing.liftOffY = swing.ankleY
  swing.liftOffAngle = swing.soleAngle
  swing.liftFadeFrom = clamp((swingQ - p.duty) / Math.max(0.05, 1 - p.duty), 0, 0.9)
}

/**
 * How far into a flight phase the body is, 0..1, zero at both boundaries.
 *
 * Derived from the phase rather than from "are both feet up", because that test
 * is a square wave and this has to be continuous. With duty below 0.5 the
 * flight windows are [duty, 0.5) and [0.5 + duty, 1) — and inside them both
 * feet are provably off the ground, which the harness asserts.
 */
export function flightProgress(phase: number, duty: number): number {
  const span = 0.5 - duty
  if (span <= 0) return 0
  if (phase >= duty && phase < 0.5) return (phase - duty) / span
  if (phase >= 0.5 + duty) return (phase - 0.5 - duty) / span
  return 0
}

/* ------------------------------------------------------------------ *
 * Inverse kinematics
 * ------------------------------------------------------------------ */

const ikHip = new Vector3()
const ikLocal = new Vector3()
const pelvisEuler = new Euler()
const pelvisQuat = new Quaternion()
const pelvisInverse = new Quaternion()
const chainQuat = new Quaternion()
const segmentQuat = new Quaternion()
const desiredQuat = new Quaternion()
const localQuat = new Quaternion()
const footEuler = new Euler()
const scratchEuler = new Euler()

export type LegSolution = {
  thighPitch: number
  thighRoll: number
  shinPitch: number
  /** Hip-to-ankle distance actually used, metres. */
  reach: number
  /** Metres the target had to be pulled in to be reachable. Should be 0. */
  clampedBy: number
}

export function createLegSolution(): LegSolution {
  return { thighPitch: 0, thighRoll: 0, shinPitch: 0, reach: 0, clampedBy: 0 }
}

/**
 * A two-degree hip (pitch and abduction) plus a one-degree knee, solved in
 * closed form for the hierarchy the skeleton actually builds: the thigh's local
 * rotation is Euler 'XYZ' with no yaw, so its matrix is Rx(pitch) * Rz(roll),
 * and the knee is a further Rx.
 *
 * Solving the real composition rather than a flat sagittal-plane approximation
 * is what lets the pelvis roll, yaw, pitch and rise without dragging the planted
 * foot sideways — the target is brought into the pelvis frame first, so
 * whatever the pelvis does is compensated exactly.
 */
export function solveLeg(
  targetX: number,
  targetY: number,
  targetZ: number,
  hipsOffsetY: number,
  hipsPitch: number,
  hipsRoll: number,
  hipsYaw: number,
  side: 1 | -1,
  out: LegSolution,
): LegSolution {
  pelvisEuler.set(-hipsPitch, hipsYaw, -hipsRoll, 'XYZ')
  pelvisQuat.setFromEuler(pelvisEuler)
  pelvisInverse.copy(pelvisQuat).invert()

  ikHip.set(side * HIP_X, 0, 0).applyQuaternion(pelvisQuat)
  ikLocal
    .set(targetX - ikHip.x, targetY - (HIP_HEIGHT + hipsOffsetY + ikHip.y), targetZ - ikHip.z)
    .applyQuaternion(pelvisInverse)

  let d = ikLocal.length()
  out.clampedBy = 0
  if (d > MAX_LEG_REACH) {
    out.clampedBy = d - MAX_LEG_REACH
    ikLocal.multiplyScalar(MAX_LEG_REACH / d)
    d = MAX_LEG_REACH
  } else if (d < MIN_LEG_REACH) {
    if (d < 1e-6) ikLocal.set(0, -MIN_LEG_REACH, 0)
    else ikLocal.multiplyScalar(MIN_LEG_REACH / d)
    d = MIN_LEG_REACH
  }
  out.reach = d

  // Write the ankle out through Rx(pitch) * Rz(roll) * (knee chain) and
  // eliminate the knee: P, the ankle's projection onto the thigh axis, comes
  // out in closed form and everything else follows from it.
  const vx = ikLocal.x
  const vy = ikLocal.y
  const vz = ikLocal.z
  const P = (d * d + THIGH_LENGTH * THIGH_LENGTH - SHIN_LENGTH * SHIN_LENGTH) / (2 * THIGH_LENGTH)
  const lateral = clamp(vx, -P * 0.98, P * 0.98)
  const across = Math.sqrt(Math.max(1e-10, P * P - lateral * lateral))
  // Knee forward: the shin's far end trails the thigh, so take the negative root.
  const b = -Math.sqrt(Math.max(0, d * d - P * P))

  const denom = across * across + b * b
  out.thighPitch =
    denom > 1e-10 ? Math.atan2(b * vy - across * vz, -across * vy - b * vz) : Math.atan2(-vz, -vy)
  // The skeleton mirrors roll per side, so both legs abduct outward on positive.
  out.thighRoll = side === 1 ? Math.atan2(lateral, across) : -Math.atan2(lateral, across)
  out.shinPitch = Math.atan2(b, P - THIGH_LENGTH)
  return out
}

export type FootOrientation = { pitch: number; yaw: number; roll: number }

/**
 * Local Euler angles for a foot whose sole must sit at `soleAngle` in rig-local
 * space, given everything above it in the chain.
 *
 * Done with quaternions rather than by adding pitches up, because the small
 * rolls in the pelvis and thigh do not commute with the large pitches in the
 * leg, and the millimetre of error that leaves at the ball of the foot is a
 * millimetre of foot slide.
 */
export function solveFootOrientation(
  soleAngle: number,
  yaw: number,
  hipsPitch: number,
  hipsRoll: number,
  hipsYaw: number,
  thighPitch: number,
  thighRoll: number,
  shinPitch: number,
  side: 1 | -1,
  out: FootOrientation,
): FootOrientation {
  scratchEuler.set(-hipsPitch, hipsYaw, -hipsRoll, 'XYZ')
  chainQuat.setFromEuler(scratchEuler)
  scratchEuler.set(thighPitch, 0, side === 1 ? thighRoll : -thighRoll, 'XYZ')
  segmentQuat.setFromEuler(scratchEuler)
  chainQuat.multiply(segmentQuat)
  scratchEuler.set(shinPitch, 0, 0, 'XYZ')
  segmentQuat.setFromEuler(scratchEuler)
  chainQuat.multiply(segmentQuat)

  scratchEuler.set(soleAngle, yaw, 0, 'XYZ')
  desiredQuat.setFromEuler(scratchEuler)
  localQuat.copy(chainQuat).invert().multiply(desiredQuat)
  footEuler.setFromQuaternion(localQuat, 'XYZ')

  out.pitch = footEuler.x
  out.yaw = footEuler.y
  out.roll = side === 1 ? footEuler.z : -footEuler.z
  return out
}

/**
 * Highest the hips may sit for this foot's ankle target to be reachable at all.
 * Closed form: the hip joint's lateral and fore-aft offset from the ankle does
 * not depend on `hipsOffsetY`, so the vertical term is all that is left.
 *
 * Applied to the SWINGING foot as well as the planted one. A foot about to
 * touch down has to be able to reach where it is going, or the leg locks and
 * the step lands short — and the shortfall grows and shrinks over a few frames,
 * which reads as a stutter. Honouring it is also what produces the second half
 * of the body bob: the hips drop onto the leading leg at touchdown, exactly as
 * they do at double support in a real walk.
 */
function hipCeilingFor(
  foot: FootState,
  hipsPitch: number,
  hipsRoll: number,
  hipsYaw: number,
  side: 1 | -1,
): number {
  pelvisEuler.set(-hipsPitch, hipsYaw, -hipsRoll, 'XYZ')
  pelvisQuat.setFromEuler(pelvisEuler)
  ikHip.set(side * HIP_X, 0, 0).applyQuaternion(pelvisQuat)
  const dx = foot.ankleX - ikHip.x
  const dz = foot.ankleZ - ikHip.z
  const span = MAX_LEG_REACH * MAX_LEG_REACH - dx * dx - dz * dz
  if (span <= 0) return -HIP_HEIGHT + 0.25
  return foot.ankleY - (HIP_HEIGHT + ikHip.y) + Math.sqrt(span)
}

/* ------------------------------------------------------------------ *
 * The pose
 * ------------------------------------------------------------------ */

const leftLeg = createLegSolution()
const rightLeg = createLegSolution()
const leftFootAngles: FootOrientation = { pitch: 0, yaw: 0, roll: 0 }
const rightFootAngles: FootOrientation = { pitch: 0, yaw: 0, roll: 0 }

/** Radians of toe-out. Put in the foot's yaw rather than baked into the shoe
 *  geometry so the solver can account for it. */
const TOE_OUT = 0.1

/** Half-sine over a foot's stance, 0 at both ends. Drives the mid-stance dip. */
function stanceBump(foot: FootState): number {
  return foot.stance > 0.5 ? Math.sin(Math.PI * foot.roll) : 0
}

/**
 * Place the hips and solve both legs for wherever the feet currently are.
 *
 * The caller sets the pelvis orientation on `out` first; this reads it, drops
 * the hips to `hipTarget` or to whatever the legs can actually reach —
 * whichever is lower — and writes every leg and foot channel.
 *
 * Shared by the gait, the stand and every emote, which is the point: a pose
 * change can never move a foot, because every pose gets its feet from the same
 * pinned state through the same solver.
 */
export function solveFeet(rig: GaitRig, hipTarget: number, out: AvatarPose): void {
  const { left, right } = rig
  let hipY = hipTarget
  const ceilingLeft = hipCeilingFor(left, out.hipsPitch, out.hipsRoll, out.hipsYaw, -1)
  const ceilingRight = hipCeilingFor(right, out.hipsPitch, out.hipsRoll, out.hipsYaw, 1)
  if (ceilingLeft < hipY) hipY = ceilingLeft
  if (ceilingRight < hipY) hipY = ceilingRight
  if (hipY < -MAX_HIP_DROP) hipY = -MAX_HIP_DROP
  out.hipsOffsetY = hipY

  solveLeg(
    left.ankleX,
    left.ankleY,
    left.ankleZ,
    hipY,
    out.hipsPitch,
    out.hipsRoll,
    out.hipsYaw,
    -1,
    leftLeg,
  )
  solveLeg(
    right.ankleX,
    right.ankleY,
    right.ankleZ,
    hipY,
    out.hipsPitch,
    out.hipsRoll,
    out.hipsYaw,
    1,
    rightLeg,
  )
  gaitDiagnostics.clampedBy = Math.max(leftLeg.clampedBy, rightLeg.clampedBy)
  gaitDiagnostics.leftReach = leftLeg.reach
  gaitDiagnostics.rightReach = rightLeg.reach

  out.leftThighPitch = leftLeg.thighPitch
  out.leftThighRoll = leftLeg.thighRoll
  out.leftShinPitch = leftLeg.shinPitch
  out.rightThighPitch = rightLeg.thighPitch
  out.rightThighRoll = rightLeg.thighRoll
  out.rightShinPitch = rightLeg.shinPitch

  solveFootOrientation(
    left.soleAngle,
    -TOE_OUT,
    out.hipsPitch,
    out.hipsRoll,
    out.hipsYaw,
    leftLeg.thighPitch,
    leftLeg.thighRoll,
    leftLeg.shinPitch,
    -1,
    leftFootAngles,
  )
  solveFootOrientation(
    right.soleAngle,
    TOE_OUT,
    out.hipsPitch,
    out.hipsRoll,
    out.hipsYaw,
    rightLeg.thighPitch,
    rightLeg.thighRoll,
    rightLeg.shinPitch,
    1,
    rightFootAngles,
  )
  out.leftFootPitch = leftFootAngles.pitch
  out.leftFootYaw = leftFootAngles.yaw
  out.leftFootRoll = leftFootAngles.roll
  out.leftToePitch = left.toeAngle
  out.rightFootPitch = rightFootAngles.pitch
  out.rightFootYaw = rightFootAngles.yaw
  out.rightFootRoll = rightFootAngles.roll
  out.rightToePitch = right.toeAngle
}

export type GaitDiagnostics = {
  /** Worst distance either leg was out of reach by, metres. Want 0. */
  clampedBy: number
  /** Hip-to-ankle distance of each leg, metres. */
  leftReach: number
  rightReach: number
}

/** Overwritten by every `gaitPose` call. Read by the harness, not by the game. */
export const gaitDiagnostics: GaitDiagnostics = { clampedBy: 0, leftReach: 0, rightReach: 0 }

/**
 * Pose the whole body from the gait state.
 *
 * `breath` is a slow phase in seconds, used only for breathing and micro-sway
 * so that a body standing still is never perfectly rigid. It does not touch the
 * feet, so the pose's foot placement stays a pure function of the gait state.
 */
export function gaitPose(rig: GaitRig, breath: number, out: AvatarPose): AvatarPose {
  const p = rig.params
  const style = clamp(p.style, 0, 1)
  const { left, right } = rig

  /* ---- pelvis, decided before the legs so the solve can compensate ---- */

  const sway = Math.sin(rig.phase * TAU)
  const stridePhase = clamp(
    (right.ankleZ - left.ankleZ) / Math.max(0.2, 2 * p.stride * p.duty),
    -1,
    1,
  )

  // Lean into the speed. The pelvis carries a third of it: it can, because the
  // leg solve runs in the pelvis frame and therefore cancels it at the feet.
  const lean = 0.03 + 0.3 * style
  const twist = (0.075 + 0.055 * style) * stridePhase
  out.hipsPitch = lean * 0.3
  out.hipsRoll = 0.035 * sway * (1 - 0.4 * style)
  out.hipsYaw = twist

  /* ---- feet ---- */

  const dip = p.stanceDip * Math.max(stanceBump(left), stanceBump(right))
  const flight = p.flightRise * Math.sin(Math.PI * flightProgress(rig.phase, p.duty))
  solveFeet(rig, -p.crouch - dip + flight, out)

  /* ---- spine, chest, head ---- */

  const breathe = Math.sin(breath * (1.45 + 2.6 * style))

  out.spinePitch = lean * 0.3 + 0.01 * breathe
  out.spineRoll = -0.022 * sway
  out.spineYaw = twist * -0.35

  out.torsoPitch = lean * 0.4 + 0.012 * breathe
  out.torsoRoll = -0.03 * sway * (1 - 0.3 * style)
  // Shoulders counter-rotate against the stride. That twist is most of what
  // makes a walk read as a walk rather than as a figure sliding along.
  out.torsoYaw = -twist * (1.1 + 1.4 * style)

  // The head is stabilised: a walking person's gaze stays level whatever the
  // chest is doing, and nothing reads as "animation" faster than a head that
  // nods along with the torso.
  const chainPitch = out.hipsPitch + out.spinePitch + out.torsoPitch
  const chainRoll = out.hipsRoll + out.spineRoll + out.torsoRoll
  const chainYaw = out.hipsYaw + out.spineYaw + out.torsoYaw
  out.neckPitch = -chainPitch * 0.45
  out.neckRoll = -chainRoll * 0.5
  out.neckYaw = -chainYaw * 0.35
  out.headPitch = -chainPitch * 0.4
  out.headRoll = -chainRoll * 0.3 + 0.012 * sway
  out.headYaw = -chainYaw * 0.3

  /* ---- arms ---- */

  // Each arm swings against its own leg. Driving it off the SOLVED thigh angle
  // rather than off a sine means the swing picks up the stride's asymmetries
  // for free and its amplitude scales with the step, not with a tuned gain.
  const armGain = 0.7 + 0.45 * style
  const elbow = 0.2 + 1.05 * style
  const pump = 0.14 + 0.7 * style
  const abduct = 0.13 - 0.04 * style
  const shrug = 0.02 + 0.07 * style

  const leftSwing = -armGain * rightLeg.thighPitch
  const rightSwing = -armGain * leftLeg.thighPitch

  out.leftArmPitch = leftSwing
  out.leftArmRoll = abduct
  out.leftArmYaw = 0.04 * style
  out.leftForearmPitch = elbow + pump * Math.max(0, leftSwing)
  out.leftForearmRoll = 0.05
  out.leftHandPitch = -0.12 * leftSwing
  out.leftHandRoll = 0.08
  out.leftClaviclePitch = shrug
  out.leftClavicleYaw = 0.1 * leftSwing

  out.rightArmPitch = rightSwing
  out.rightArmRoll = abduct
  out.rightArmYaw = -0.04 * style
  out.rightForearmPitch = elbow + pump * Math.max(0, rightSwing)
  out.rightForearmRoll = 0.05
  out.rightHandPitch = -0.12 * rightSwing
  out.rightHandRoll = 0.08
  out.rightClaviclePitch = shrug
  out.rightClavicleYaw = 0.1 * rightSwing

  /* ---- secondary motion ---- */

  // Hair and hem trail the body. Pure functions of phase and speed, never
  // springs: a spring would make the pose depend on its own history, and a pose
  // that cannot be reproduced from (speed, time) cannot be tested.
  const bounce = Math.sin(rig.phase * TAU * 2 + 1.1)
  out.hairPitch = 0.1 + 0.42 * style + 0.09 * bounce
  out.hairYaw = 0.1 * Math.sin(rig.phase * TAU + 0.6) * (0.4 + 0.6 * style)
  out.hemPitch = -(0.04 + 0.22 * style) - 0.05 * bounce
  out.hemRoll = 0.05 * sway

  return out
}
