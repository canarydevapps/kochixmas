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
 *     it appears at the right moments, with the right depth, for free. It is
 *     applied as a SMOOTH minimum, because a hard one has a corner and the
 *     knee turns a corner in the hip height into a snap.
 *  4. Turning costs steps. A planted foot is counter-rotated so it holds still
 *     in the world while the body turns over it, but only so far — so the
 *     cycle is advanced by the body's ROTATION as well as by its travel, and a
 *     body that pivots on the spot picks its feet up and puts them down. The
 *     alternative, and what this used to do, is a turret.
 *
 * Everything is a pure function of (gait state, speed). Nothing reads a clock,
 * nothing allocates per frame, nothing is random.
 *
 * PUBLISHED CONTRACT: FOOT PLANTS.
 *
 * `updateGaitRig` reports every foot that touched down during the frame in
 * `rig.plants[0 .. rig.plantCount - 1]` — which foot, the cycle phase it landed
 * at, how many seconds before the end of the frame, where it landed, how hard,
 * and whether it was a heel or a forefoot strike. See `FootPlant`.
 *
 * It exists so that NOTHING ELSE HAS TO RE-DERIVE THE GAIT. The footstep audio
 * used to run its own copy of `speed / (2 * stride)` with its own copy of the
 * damping, which agreed with this module by construction on the step RATE and
 * not at all on the step PHASE, and drifted by 1.9% besides. A consumer now
 * reads the plants and is in phase by definition, including through the settle,
 * through a pivot on the spot, and through every retune of the stride curve
 * that will ever happen.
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
/**
 * Extra dip at mid-stance — the knee absorbing the landing. Running only.
 *
 * Raised through the jog. The hips' total rise and fall is this plus whatever
 * the reach ceiling takes at touchdown, and the ceiling's share GROWS with the
 * stride, so with the old table the body oscillated 63 mm at a fast walk, 44 mm
 * at a jog and 88 mm at a sprint — flattest exactly where a real runner bounces
 * most. A jog is a bouncy gait; the stiffness that takes the bounce back out
 * arrives at a sprint, not before.
 */
const STANCE_DIP = [0, 0, 0, 0.006, 0.03, 0.085, 0.056, 0.042, 0.04] as const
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

/**
 * Never quite lock the knee. 0.99 of full extension leaves about 16 degrees of
 * knee flexion, which is roughly where a running leg actually is at touchdown.
 *
 * It was 0.998, which leaves 1.7 mm of slack and 11 degrees — and that is deep
 * inside the two-bone solve's singular region, where the knee angle varies like
 * the SQUARE ROOT of the reach. A couple of millimetres of hip movement there
 * came out as tens of degrees of knee: measured, a 28-degree knee snap in a
 * single frame at every touchdown above 3 m/s. Backing off one per cent of leg
 * length roughly halves that sensitivity, at the cost of a centimetre of ride
 * height.
 */
const IK_REACH = 0.99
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
/** Fraction of the swing spent bringing the toe pad back flat for landing. */
const LAND_FRACTION = 0.3
/**
 * Fraction of the swing over which the lift arc is bled out, so the foot
 * SETTLES onto the ground instead of arriving still moving.
 *
 * `sin(PI * w^LIFT_SKEW)` reaches zero at the end of the swing but not with
 * zero slope: at a sprint it left the ankle descending at 1.46 m/s at the
 * instant of contact, where a planted foot's vertical velocity is zero by
 * construction. A real foot does land with some speed and a real floor gives
 * way under it — but this skeleton has no give, so the whole of that step in
 * velocity went into the knee, as a 21-degree jump in one frame at every
 * touchdown above 4 m/s. Bleeding the arc out over the last fifth of the swing
 * makes the arrival zero-velocity at both ends, which is the only version of it
 * a rigid rig can tell the truth about.
 */
const LAND_SETTLE = 0.2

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

/**
 * A FOOT HITTING THE GROUND. The published contract; see the block comment at
 * the top of this file.
 *
 * Emitted by `updateGaitRig` into `rig.plants[0 .. rig.plantCount - 1]`. The
 * entries are REUSED between frames so the gait still allocates nothing per
 * frame: read or copy what you need before the next `updateGaitRig` call.
 */
export type FootPlant = {
  /** Which foot landed. */
  foot: 'left' | 'right'
  /**
   * Cycle phase at the instant of contact: 0 for the right foot, 0.5 for the
   * left, by construction. Carried so a consumer can assert it rather than
   * assume it.
   */
  phase: number
  /**
   * Seconds BEFORE the end of this frame that contact happened, in [0, dt).
   *
   * Contact almost never falls on a frame boundary. A consumer that schedules a
   * sound at "now" is up to a frame (17 ms) late and the error is not constant,
   * which is audible as a limp; subtract this and it is not.
   */
  age: number
  /**
   * Where the foot landed. World metres when the caller has supplied a body
   * origin to `updateGaitRig`, otherwise rig-local metres with the body at the
   * origin. `rig.positioned` says which.
   *
   * This is the PINNED point — the heel at a heel strike, the ball at a
   * forefoot strike — not the ankle, so it is the point that is about to hold
   * still, and it is already corrected for the fraction of the frame that had
   * elapsed when the foot touched down.
   *
   * WHICH point it is changes with speed: `strike` above zero means the heel,
   * below it the ball, and the two are 19 cm apart along the foot. So the
   * reported position steps forward by that much as the gait rolls from a heel
   * strike onto a forefoot strike, somewhere around 4.5 m/s. That is not a
   * glitch — it is the contact point genuinely moving to the front of the foot
   * — but it does mean a consumer must not difference successive plant
   * positions to get a stride length. Use `strideLengthFor` for that.
   */
  x: number
  z: number
  /** Ground speed at contact, m/s. */
  speed: number
  /** 0 at a stroll, 1 flat out. How hard the foot lands. */
  impact: number
  /**
   * Sole angle at contact, radians, positive toe-up. Above zero the heel lands
   * first; below it the forefoot does, which is a different sound.
   */
  strike: number
}

/**
 * Which point on the sole the gait is currently holding still: the heel through
 * the first sixth of a stance, the ball from there to toe-off, and the ball
 * outright at the forefoot strike a sprint lands on.
 *
 * Published because it is what "the foot is planted" MEANS here, and a test (or
 * a foot-IK pass) that wants to check the foot is not sliding has to know which
 * point is supposed to be still. The other sole points legitimately move: a
 * foot rolls over itself, and it pivots about the ball when the body turns.
 */
export function pinnedSolePoint(foot: FootState): 'heel' | 'ball' {
  return foot.pinC >= 0 ? 'heel' : 'ball'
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
   * turns over it, up to MAX_FOOT_TWIST, AND turning starts costing steps
   * instead of dragging. Leave it out and a planted foot is only pinned in the
   * body's own frame, so a turn drags it round.
   */
  bodyYaw: number
  /**
   * Body origin in world metres as last reported. Optional in the same way
   * `bodyYaw` is: supply it and `rig.plants` carry world positions, leave it out
   * and they carry rig-local ones.
   */
  bodyX: number
  bodyZ: number
  /** True once a caller has supplied a body origin, so plant positions are
   *  world coordinates rather than rig-local ones. */
  positioned: boolean
  /**
   * Longitudinal acceleration, m/s^2, smoothed. Negative while braking. Drives
   * the forward lean: a body that is still getting going leans into it, and one
   * that is pulling up leans back against it.
   */
  accel: number
  /**
   * Foot plants emitted by the LAST `updateGaitRig` call: valid entries are
   * `plants[0 .. plantCount - 1]`. Reused between frames, so copy anything you
   * need to keep.
   */
  plants: FootPlant[]
  plantCount: number
  /**
   * Worst distance either leg was out of reach by in the last `solveFeet`,
   * metres. Wants to be 0: anything else is a foot that is NOT where the gait
   * put it, which is foot slide the pinning cannot prevent.
   */
  clampedBy: number
  left: FootState
  right: FootState
}

/** Plants one frame can hold. Two is a stride; four covers a 100 ms hitch at a
 *  sprint, and past that dropping them is better than a burst. */
const PLANT_CAPACITY = 4

function createPlant(): FootPlant {
  return { foot: 'right', phase: 0, age: 0, x: 0, z: 0, speed: 0, impact: 0, strike: 0 }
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
    bodyX: 0,
    bodyZ: 0,
    positioned: false,
    accel: 0,
    plants: [createPlant(), createPlant(), createPlant(), createPlant()],
    plantCount: 0,
    clampedBy: 0,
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
 * is dragged round with the body.
 *
 * 46 degrees. A real foot pivots on the ball through most of that without
 * scuffing, and the hip's own axial range runs out at about the same place.
 * Raised from 26 degrees once TURNING STARTED PRODUCING STEPS: until then this
 * cap was the only thing between a spin and a dragged foot, and it lost —
 * measured, 0.43 m of skate through a twelve-radian spin on the spot. It is now
 * a backstop that a sane turn never reaches.
 */
const MAX_FOOT_TWIST = 0.8

/**
 * Radians of body turn ONE foot absorbs while it is down, before the next step
 * has to arrive.
 *
 * This is what makes turning on the spot a sequence of shuffle steps instead of
 * a turret: the cycle is driven by the body's rotation as well as by its
 * travel, whichever demands more. Deliberately below MAX_FOOT_TWIST — the cap
 * is the failure mode, this is the working limit.
 */
const TURN_PER_STANCE = 0.52

/**
 * The most of a cycle one frame may advance ON ACCOUNT OF TURNING.
 *
 * A heading spring can snap through a radian in a frame when the camera is
 * yanked round, and without this that single frame would ask for three strides
 * at once. Travel is not capped — it cannot be, because the cycle has to follow
 * the distance actually covered or the feet skate — but a turn is allowed to
 * fall behind, and the twist cap catches whatever is left.
 */
const MAX_CYCLES_PER_FRAME = 0.5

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

/**
 * Record the plant this frame. See `FootPlant` for what a consumer gets.
 *
 * The position reported is the PIN, read through the body transform the frame
 * ended on. That is exact rather than approximate: the pin does not move for
 * the rest of the stance, so wherever it is now is where the foot touched down,
 * however far into the frame that was.
 */
function emitPlant(
  rig: GaitRig,
  foot: FootState,
  side: 1 | -1,
  q: number,
  cycles: number,
  dt: number,
  speed: number,
  strike: number,
): void {
  if (rig.plantCount >= PLANT_CAPACITY) return
  const plant = rig.plants[rig.plantCount] as FootPlant
  rig.plantCount += 1

  const lx = foot.pinX
  const lz = foot.pinZ + (rig.odometer - foot.pinOdometer)
  const yaw = Number.isFinite(rig.bodyYaw) ? rig.bodyYaw : 0
  const c = Math.cos(yaw)
  const sn = Math.sin(yaw)

  plant.foot = side === 1 ? 'right' : 'left'
  plant.phase = side === 1 ? 0 : 0.5
  plant.age = cycles > 0 && dt > 0 ? clamp((q / cycles) * dt, 0, dt) : 0
  plant.x = (rig.positioned ? rig.bodyX : 0) + lx * c + lz * sn
  plant.z = (rig.positioned ? rig.bodyZ : 0) - lx * sn + lz * c
  plant.speed = speed
  plant.impact = clamp(speed / SPRINT_SPEED, 0, 1)
  plant.strike = strike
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

  // Skewed arc: up fast off the toe, down gently onto the heel, and SETTLING —
  // the taper is what makes the last of the descent zero-velocity rather than
  // an impact the knee has to swallow in one frame.
  const settle = 1 - smoothstep((w - (1 - LAND_SETTLE)) / LAND_SETTLE)
  const arc = Math.sin(Math.PI * Math.pow(w, LIFT_SKEW)) * settle
  const fade =
    foot.liftFadeFrom > 0 ? smoothstep((w - foot.liftFadeFrom) / LIFT_FADE_SPAN) : 1
  foot.ankleY =
    foot.liftOffY + (strikeY - foot.liftOffY) * smoothstep(w) + params.lift * arc * fade

  foot.soleAngle = swingSoleAngle(w, foot.liftOffAngle, strike)
  // The toe pad lies flat with the sole twice over: just after toe-off, where
  // it is still rolling off the ground, and again as the foot comes down. The
  // second one is not cosmetic — a sprint lands toe-down at -0.08 rad, and a
  // toe left hanging at that angle is 7 mm BELOW the ground at touchdown, every
  // step. Measured: -5.1 mm of toe tip through the floor at 5.4 m/s.
  const rolling = 1 - smoothstep(w / CLEAR_FRACTION)
  const landing = smoothstep((w - (1 - LAND_FRACTION)) / LAND_FRACTION)
  foot.toeAngle = Math.max(0, -foot.soleAngle) * Math.max(rolling, landing)
  foot.stance = 0
  foot.swing = w
  foot.roll = 0
}

function solveFoot(
  rig: GaitRig,
  side: 1 | -1,
  q: number,
  params: GaitParams,
  cycles: number,
  dt: number,
  speed: number,
): void {
  const foot = side === 1 ? rig.right : rig.left
  const odometer = rig.odometer
  const duty = clamp(params.duty, 0.2, 0.92)
  if (q < duty) {
    const roll = q / duty
    if (!foot.planted) {
      plantFoot(foot, params, odometer, roll, side)
      emitPlant(rig, foot, side, q, cycles, dt, speed, params.strikeAngle)
    }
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
 * Step the gait one frame. Call once, then read poses from it, and read any
 * foot plants out of `rig.plants[0 .. rig.plantCount - 1]`.
 *
 * `bodyYaw`, `bodyX` and `bodyZ` are all optional and the gait works without
 * any of them. Supply the facing and planted feet additionally hold still in
 * WORLD space while the body turns over them, AND turning starts costing steps
 * instead of dragging. Supply the origin as well and plant positions come out
 * in world coordinates rather than rig-local ones.
 *
 * A frame longer than half a cycle can swallow a plant: `plants` only reports
 * the transition the frame ENDED on, so a foot that went down and came up again
 * inside one frame is not reported. At 60 Hz that needs a 300 ms hitch.
 */
export function updateGaitRig(
  rig: GaitRig,
  speed: number,
  dt: number,
  bodyYaw?: number,
  bodyX?: number,
  bodyZ?: number,
): GaitRig {
  const ground = Math.abs(speed)
  rig.plantCount = 0

  // Acceleration, taken BEFORE the speed filter is advanced so the two are not
  // the same number differenced against itself. Heavily smoothed: the
  // controller's own ramp is exponential, so the raw derivative is a spike at
  // every key press and a lean must not flicker.
  if (dt > 0) {
    const raw = (ground - rig.speed) / dt
    rig.accel += (raw - rig.accel) * (1 - Math.exp(-6 * dt))
  }
  rig.speed += (ground - rig.speed) * (1 - Math.exp(-12 * dt))

  // Turn FIRST, then travel. That is the order the controller works in — it
  // swings the heading round and then walks along the new one — and getting it
  // backwards leaves a per-frame commutation error of v * dt * dYaw, which
  // measured as a steady 0.03 m/s of foot slide through a sustained turn.
  let turned = 0
  if (bodyYaw !== undefined && Number.isFinite(bodyYaw)) {
    if (Number.isFinite(rig.bodyYaw)) {
      const deltaYaw = shortestAngle(rig.bodyYaw, bodyYaw)
      if (deltaYaw !== 0) {
        turned = Math.abs(deltaYaw)
        if (rig.left.planted) turnFootUnderBody(rig.left, deltaYaw, rig.odometer)
        if (rig.right.planted) turnFootUnderBody(rig.right, deltaYaw, rig.odometer)
      }
    }
    rig.bodyYaw = bodyYaw
  }
  if (
    bodyX !== undefined &&
    bodyZ !== undefined &&
    Number.isFinite(bodyX) &&
    Number.isFinite(bodyZ)
  ) {
    rig.bodyX = bodyX
    rig.bodyZ = bodyZ
    rig.positioned = true
  }

  rig.odometer += ground * dt

  const split = Math.abs(rig.left.ankleZ - rig.right.ankleZ)
  const airborne = !(rig.left.planted && rig.right.planted)

  gaitParamsFor(ground, paramScratch)

  let cycles = (ground / (2 * Math.max(0.05, rig.params.stride))) * dt

  /*
   * TURNING COSTS STEPS.
   *
   * Travel is not the only thing that uses a stride up. A planted foot can only
   * be twisted so far under a turning pelvis before it has to be picked up and
   * put down square again, so the cycle is driven by whichever of travel and
   * rotation demands more. Without this the body pivots like a turret: it turns
   * on feet that never leave the ground, and past the twist cap they are simply
   * dragged round — measured at 0.43 m of skate through a spin on the spot,
   * which is sixty times the worst slip anywhere in a straight line.
   */
  const pivotCycles = (turned * clamp(rig.params.duty, 0.2, 0.92)) / TURN_PER_STANCE
  if (pivotCycles > cycles) {
    cycles = Math.min(pivotCycles, MAX_CYCLES_PER_FRAME)
    // Steps are now arriving faster than travel alone asked for, so each one
    // covers less ground. The stride has to shrink to match or the swing foot
    // reaches out for a step the body never takes, and lands in front of a
    // stance foot it should have passed.
    paramScratch.stride = Math.max(SETTLE_STRIDE, (ground * dt) / (2 * cycles))
  }

  if (ground < SETTLE_SPEED) {
    if (pivotCycles > 0) {
      // Turning is a legitimate reason to keep stepping on the spot, so it does
      // not spend the settle budget — and it renews it, so the feet are still
      // levelled up once the turn stops.
      rig.settleCredit = SETTLE_BUDGET
    } else if (rig.settleCredit > 0 && (airborne || split > SETTLE_SPLIT)) {
      // Stopping mid-stride would freeze a foot in the air, and a crossfade out
      // of that drags it through the ground. Instead let the cycle creep on,
      // with a short step length, until both feet are down and level under the
      // body — which is what a person does when they stop. The planted foot is
      // unaffected: its pin is held by the odometer, which has stopped.
      if (SETTLE_RATE * dt > cycles) cycles = SETTLE_RATE * dt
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
  solveFoot(rig, 1, rig.phase, p, cycles, dt, ground)
  solveFoot(rig, -1, leftPhase, p, cycles, dt, ground)
  // Oldest first, so a consumer scheduling sounds walks them in the order they
  // happened. At most two, so this is one compare.
  if (rig.plantCount === 2) {
    const a = rig.plants[0] as FootPlant
    const b = rig.plants[1] as FootPlant
    if (b.age > a.age) {
      rig.plants[0] = b
      rig.plants[1] = a
    }
  }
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
 * is what lets the pelvis roll, yaw, pitch, rise and SHIFT SIDEWAYS without
 * dragging the planted foot — the target is brought into the pelvis frame
 * first, so whatever the pelvis does is compensated exactly. The lateral shift
 * is why: a walking pelvis moves 2 cm toward the stance foot every step, and
 * that is a 2 cm skate unless the legs are solved against it.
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
  /** Lateral pelvis shift, metres, positive to the avatar's right. Last and
   *  optional so that a caller which does not sway still compiles. */
  hipsOffsetX = 0,
): LegSolution {
  pelvisEuler.set(-hipsPitch, hipsYaw, -hipsRoll, 'XYZ')
  pelvisQuat.setFromEuler(pelvisEuler)
  pelvisInverse.copy(pelvisQuat).invert()

  ikHip.set(side * HIP_X, 0, 0).applyQuaternion(pelvisQuat)
  ikLocal
    .set(
      targetX - (hipsOffsetX + ikHip.x),
      targetY - (HIP_HEIGHT + hipsOffsetY + ikHip.y),
      targetZ - ikHip.z,
    )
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
  hipsOffsetX: number,
  hipsPitch: number,
  hipsRoll: number,
  hipsYaw: number,
  side: 1 | -1,
): number {
  pelvisEuler.set(-hipsPitch, hipsYaw, -hipsRoll, 'XYZ')
  pelvisQuat.setFromEuler(pelvisEuler)
  ikHip.set(side * HIP_X, 0, 0).applyQuaternion(pelvisQuat)
  const dx = foot.ankleX - (hipsOffsetX + ikHip.x)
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

/**
 * Radians of extra trunk lean per m/s^2 of acceleration.
 *
 * 0.045 puts about 9 degrees on a hard start and 6 off a hard stop, on top of
 * whatever the speed itself asks for. Clamped at both ends in `gaitPose`,
 * because a frame with a huge dt can hand this an acceleration no body has.
 */
const ACCEL_LEAN = 0.045

/** Half-sine over a foot's stance, 0 at both ends. Drives the mid-stance dip. */
function stanceBump(foot: FootState): number {
  return foot.stance > 0.5 ? Math.sin(Math.PI * foot.roll) : 0
}

/**
 * Metres over which the hips ease onto a reach ceiling instead of hitting it.
 *
 * A plain `Math.min` has a CORNER, and a corner in the hip height is a step in
 * hip velocity. The knee, nearly straight at touchdown, turns a step in hip
 * velocity into a step in knee velocity multiplied by the two-bone solve's
 * sensitivity there — which is how a 2 mm corner became a visible snap. Easing
 * over 4 cm costs up to 10 mm of extra ride height and removes it.
 */
const CEILING_SOFTNESS = 0.04

/**
 * Smooth minimum: `min(a, b)`, rounded off over `k`.
 *
 * The quadratic form, so the result is continuous in value AND in slope, which
 * is the whole reason for using it. It always returns at or below both inputs,
 * which is what makes it safe here: the ceiling is the HIGHEST the hips may sit,
 * so erring low can never put a foot out of reach.
 */
function softMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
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
export function solveFeet(
  rig: GaitRig,
  hipTarget: number,
  out: AvatarPose,
  hipLateral = 0,
): void {
  const { left, right } = rig
  const ceilingLeft = hipCeilingFor(left, hipLateral, out.hipsPitch, out.hipsRoll, out.hipsYaw, -1)
  const ceilingRight = hipCeilingFor(right, hipLateral, out.hipsPitch, out.hipsRoll, out.hipsYaw, 1)
  let hipY = softMin(
    softMin(hipTarget, ceilingLeft, CEILING_SOFTNESS),
    ceilingRight,
    CEILING_SOFTNESS,
  )
  if (hipY < -MAX_HIP_DROP) hipY = -MAX_HIP_DROP
  out.hipsOffsetY = hipY
  // Written here, not by the caller, so that a pose which does not think about
  // lateral sway cannot inherit a stale value from the frame before.
  out.hipsOffsetX = hipLateral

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
    hipLateral,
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
    hipLateral,
  )
  rig.clampedBy = Math.max(leftLeg.clampedBy, rightLeg.clampedBy)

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

  // Lean into the speed, and into the CHANGE in speed. A body getting going
  // leans ahead of its feet and a body pulling up leans back against them, and
  // without that term a sprint start and a sprint stop are the same posture at
  // different cadences. The pelvis carries a third of the lean: it can, because
  // the leg solve runs in the pelvis frame and therefore cancels it at the feet.
  const lean = 0.03 + 0.3 * style + clamp(rig.accel * ACCEL_LEAN, -0.1, 0.16)
  const twist = (0.075 + 0.055 * style) * stridePhase
  out.hipsPitch = lean * 0.3
  // Pelvic obliquity: the swing-side hip drops and the body leans onto the leg
  // that is carrying it. 3.2 degrees at a walk is what a real pelvis does — the
  // 2.0 this used to be is about half of it, and halving the only weight
  // transfer a body has is most of why a walk reads as a figure on rails.
  out.hipsRoll = 0.055 * sway * (1 - 0.3 * style)
  out.hipsYaw = twist

  /* ---- feet ---- */

  const dip = p.stanceDip * Math.max(stanceBump(left), stanceBump(right))
  const flight = p.flightRise * Math.sin(Math.PI * flightProgress(rig.phase, p.duty))
  // The fourth argument is the pelvis's LATERAL shift: a walking pelvis moves
  // about 24 mm onto whichever leg is carrying it, and that shift is the last
  // piece of weight transfer this gait has. It is safe only because BOTH
  // solvers are given it — this one and `footIK.applyFootIK`, which re-solves
  // the same two legs every frame over real terrain. Give it to one and not the
  // other and the renderer draws the pelvis 24 mm across from the pelvis the
  // legs were solved against, and the whole shift comes out as foot slide.
  // Measured through forward kinematics with both solvers fed: 0.1 mm of travel
  // on a planted sole point, flat and on the 1 : 5.16 gangway alike.
  solveFeet(rig, -p.crouch - dip + flight, out, (0.024 - 0.014 * style) * sway)

  /* ---- spine, chest, head ---- */

  const breathe = Math.sin(breath * (1.45 + 2.6 * style))

  out.spinePitch = lean * 0.3 + 0.01 * breathe
  // The trunk counters some of the pelvis's lean but nowhere near all of it:
  // countering it almost exactly, as this did, cancels the lateral travel the
  // obliquity was there to produce and leaves the shoulders dead level.
  out.spineRoll = -0.012 * sway
  out.spineYaw = twist * -0.35

  out.torsoPitch = lean * 0.4 + 0.012 * breathe
  out.torsoRoll = -0.016 * sway * (1 - 0.3 * style)
  // Shoulders counter-rotate against the stride. That twist is most of what
  // makes a walk read as a walk rather than as a figure sliding along.
  out.torsoYaw = -twist * (1.3 + 1.2 * style)

  // The head is stabilised: a walking person's gaze stays level whatever the
  // chest is doing, and nothing reads as "animation" faster than a head that
  // nods along with the torso.
  const chainPitch = out.hipsPitch + out.spinePitch + out.torsoPitch
  const chainRoll = out.hipsRoll + out.spineRoll + out.torsoRoll
  const chainYaw = out.hipsYaw + out.spineYaw + out.torsoYaw
  out.neckPitch = -chainPitch * 0.45
  out.neckRoll = -chainRoll * 0.5
  out.neckYaw = -chainYaw * 0.45
  out.headPitch = -chainPitch * 0.4
  out.headRoll = -chainRoll * 0.3 + 0.012 * sway
  // Yaw is stabilised harder than pitch or roll, because that is the axis the
  // thorax swings most: the chest counter-rotates nearly 14 degrees at a
  // sprint, and a head that went with it would be looking across the track.
  out.headYaw = -chainYaw * 0.38

  /* ---- arms ---- */

  // Each arm swings against its own leg. Driving it off the SOLVED thigh angle
  // rather than off a sine means the swing picks up the stride's asymmetries
  // for free and its amplitude scales with the step, not with a tuned gain.
  // Shoulder range: about 35 degrees at a walk and 105 flat out, which is what
  // a real arm does. Driving the swing off the SOLVED thigh angle is what makes
  // it pick up the stride's asymmetries for free — but the thigh swings further
  // than the shoulder ever does, so the gain is well under one. At 0.7 to 1.15
  // the arms described a 152-degree arc at a sprint, half as far again as an
  // arm goes.
  const armGain = 0.5 + 0.28 * style
  // 15 degrees of elbow at a stroll, 84 at a sprint. A runner's elbow sits near
  // a right angle; a walker's hangs nearly straight, and the whole range in
  // between is what reads as "how fast is this person going".
  const elbow = 0.26 + 1.2 * style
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
