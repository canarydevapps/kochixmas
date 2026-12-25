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
 *     two-bone solve never has to clamp. The resulting cap is half the body
 *     bob: it appears at the right moments, with the right depth, for free —
 *     and in a walk it IS the step-to-step collision, the body falling forward
 *     off one leg onto the next. It is applied as a SMOOTH minimum, because a
 *     hard one has a corner and the knee turns a corner in the hip height into
 *     a snap. WHILE THE BODY IS IN THE AIR IT IS NOT ALLOWED TO DO THIS: see
 *     `limitSwingReach`. Nothing is touching the ground, so nothing but gravity
 *     may move the body vertically, and a swinging leg that cannot reach where
 *     it is going has to bend instead.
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
 *
 * THE BODY OBEYS GRAVITY. See "vertical dynamics" below: the flight phase is a
 * ballistic arc derived from the airtime the cadence and duty actually imply,
 * and the stance compression is the vertical trajectory of a body under the
 * ground reaction a running step really produces, starting from the speed the
 * body was really falling at. Neither is a curve any more, and `GRAVITY` is
 * imported from `avatar/physics` rather than written down again.
 *
 * TWO FIELDS THE CALLER MAY WRITE, both optional, both doing nothing if left
 * alone: `rig.landingImpact`, the one-frame `impactSpeed` the physics module
 * publishes when the body lands from a fall, which the next leg to take the
 * weight then absorbs; and `rig.grade`, the already-smoothed ground slope from
 * `speed.stepGrade`, which leans the trunk into a hill.
 */

import { Euler, Quaternion, Vector3 } from 'three'
import { GRAVITY } from '../physics'
import { slopeLean } from '../speed'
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
 *
 * Past 7 m/s the table runs on into the PLAYER's arcade speeds (up to 13.5,
 * `avatar/speed.ts` PLAYER_SPEED): the step keeps lengthening (2.8 m at 14,
 * a bounding stride no person has) so the cadence tops out near 5 steps/s
 * instead of spinning the legs, with a flight-heavy duty and full sprint style.
 * ------------------------------------------------------------------ */

const SPEEDS = [0, 0.4, 0.9, 1.4, 2.2, 3.2, 4.3, 5.4, 7, 9.5, 14] as const

/** Metres covered by ONE step — half a cycle. */
const STRIDE = [0.22, 0.38, 0.56, 0.72, 0.92, 1.12, 1.38, 1.6, 1.92, 2.3, 2.8] as const
/**
 * Fraction of the cycle a foot is on the ground. Above 0.5 there is double
 * support (a walk); below it there is a flight phase (a run).
 *
 * THE RUN END OF THIS CURVE IS A CONTACT TIME, not a free parameter, and it was
 * wrong. It said 0.44 at a jog, which with a 0.70 s cycle is a 0.31 s contact
 * and a 42 ms flight — and a 42 ms flight is 2 mm of ballistic rise, i.e. not a
 * run. Force-plate contact times for a 3.2 m/s jog are 0.25-0.28 s with
 * 80-110 ms of flight, which is duty 0.36-0.40; at 4.3 m/s it is 0.22 s of
 * contact, duty 0.345. Those are the numbers now, and the airtime, the arc
 * height and the leg's compression all follow from them (see "vertical
 * dynamics"), so a wrong contact time can no longer hide behind a flight height
 * that was tuned to look right.
 *
 * It also puts the walk-to-run transition — where this crosses 0.5 — at
 * 2.49 m/s instead of 2.66, i.e. at Froude 0.69 instead of 0.78 against the
 * 0.5 the inverted-pendulum argument predicts. Still late, deliberately: see
 * `FROUDE_TRANSITION`.
 */
const DUTY = [0.7, 0.68, 0.64, 0.6, 0.55, 0.38, 0.345, 0.3, 0.26, 0.23, 0.2] as const
/** Metres the hips sit below a locked-knee stand. */
const CROUCH = [0.012, 0.022, 0.034, 0.055, 0.09, 0.12, 0.17, 0.21, 0.24, 0.25, 0.26] as const
/** Peak extra ankle height during the swing. */
const SWING_LIFT = [0.03, 0.05, 0.07, 0.09, 0.13, 0.19, 0.25, 0.31, 0.36, 0.4, 0.44] as const
/** Sole angle at touchdown. Positive is toe-up: a walk lands on the heel, a
 *  sprint lands on the forefoot, and the crossover is continuous. */
const STRIKE_ANGLE = [0.04, 0.16, 0.28, 0.3, 0.26, 0.14, 0.02, -0.08, -0.14, -0.16, -0.18] as const
/** Plantarflexion at toe-off (magnitude; the sole angle is its negative). */
const TOE_OFF_ANGLE = [0.18, 0.24, 0.32, 0.4, 0.46, 0.52, 0.56, 0.58, 0.6, 0.62, 0.64] as const
/** Half the lateral distance between the feet. Runners land near one line. */
const STANCE_WIDTH = [0.095, 0.092, 0.088, 0.085, 0.078, 0.062, 0.05, 0.042, 0.038, 0.035, 0.033] as const
/** Posture blend, 0 = strolling, 1 = flat out. Drives lean, arm swing and
 *  elbow bend only — never the legs. */
const STYLE = [0, 0, 0, 0.02, 0.22, 0.55, 0.82, 0.96, 1, 1, 1] as const

/**
 * The authored half of the gait. NOTE WHAT IS NOT HERE: the flight height and
 * the stance dip used to be two more curves, and they are now derived from
 * gravity and from the landing the body actually took. A hand-authored flight
 * height can disagree with the airtime the duty and the cadence imply — and did,
 * by a factor of two at a jog — and nothing in a table can tell you that.
 */
export type GaitParams = {
  stride: number
  duty: number
  crouch: number
  lift: number
  strikeAngle: number
  toeOffAngle: number
  width: number
  style: number
}

export function createGaitParams(): GaitParams {
  return {
    stride: STRIDE[0],
    duty: DUTY[0],
    crouch: CROUCH[0],
    lift: SWING_LIFT[0],
    strikeAngle: STRIKE_ANGLE[0],
    toeOffAngle: TOE_OFF_ANGLE[0],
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
  out.lift = sampleCurve(SPEEDS, SWING_LIFT, s)
  out.strikeAngle = sampleCurve(SPEEDS, STRIKE_ANGLE, s)
  out.toeOffAngle = sampleCurve(SPEEDS, TOE_OFF_ANGLE, s)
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
 * VERTICAL DYNAMICS: gravity, the flight arc, and the leg spring.
 *
 * `GRAVITY` is imported from `avatar/physics`, which owns falling and landing
 * and publishes the one copy. It is NOT redeclared here: this tree has already
 * had a hand-copied bridge deck height leave the player walking 2.4 m in mid
 * air for a whole development cycle, and a body that flies at one g and lands
 * at another is the same bug wearing a different hat.
 *
 * TWO THINGS USED TO BE CURVES AND ARE NOW CONSEQUENCES.
 *
 *  1. THE FLIGHT WAS A HALF-SINE. `rise * sin(PI * u)` has ZERO vertical
 *     velocity at both ends: the body left the ground without rising and
 *     arrived without falling. A thrown body does neither — it leaves at +v0,
 *     comes back at -v0 and traces a PARABOLA, which is the only shape with
 *     constant downward acceleration. That is why the old run read as floaty
 *     however the height was tuned: the height was never the problem, the
 *     SHAPE was. The arc here is `g t^2 / 2 * u(1 - u)`, whose peak is the
 *     g t^2 / 8 everyone knows, whose slope at touchdown is the full -g t / 2,
 *     and which cannot drift out of step with the airtime because it is
 *     computed FROM the airtime.
 *
 *     Measured against the old table: the hand-tuned heights were 1.85x what
 *     gravity asks at a jog, 1.21x at a run and 1.05x at a sprint — close
 *     enough at speed that nobody would have found it by looking at the peak,
 *     and wrong at every instant in between.
 *
 *  2. THE STANCE DIP WAS A LOOKUP INDEXED BY SPEED, described in the code as
 *     "the knee absorbing the landing". An absorption is a RESPONSE: it is
 *     however much the leg has to give way to stop the body at the rate the
 *     body is actually arriving. So the dip is now a leg spring's response to
 *     the measured touchdown speed, which means a landing from a fall and a
 *     landing from a stride produce different compressions WITHOUT a second
 *     curve, and a 2.4 m drop (6.86 m/s, per the physics module's contract)
 *     bottoms the leg out instead of being absorbed by a table that has never
 *     heard of it.
 * ------------------------------------------------------------------ */

/**
 * Longest flight this gait will ever credit, seconds.
 *
 * Not a tuning knob: a backstop. The airtime is `(0.5 - duty) / cycleRate`, and
 * a cycle rate that collapses — the speed yanked to nothing while the duty is
 * still eased down at a sprint's value — would divide by almost zero and ask
 * for a long hang time and a metre of rise. 0.2 s is already past the 0.13 s a
 * flat-out sprint produces and past the 0.25 s the tests call "a bound, not a
 * run", so nothing legitimate ever reaches it.
 */
const MAX_AIRTIME = 0.2

/**
 * Cycle fraction of DOUBLE SUPPORT past which the landing leg barely flexes.
 *
 * A walk does not absorb its landings with the leading leg. Both feet are down
 * through the transition, the trailing leg is still bearing load and its
 * push-off redirects the body over the new one: the two legs are a truss, and
 * the vertical velocity is turned by their GEOMETRY rather than stored in a
 * spring. That is why a real walker's knee flexes a few degrees at loading
 * response and a runner's gives way 40 mm — not because walking is gentler, but
 * because running has no second leg to hand the job to.
 *
 * So the spring's share fades out as the double support grows, reaching zero at
 * 16% of the cycle — a walk at 1.4 m/s has 20%. The crossover sits either side
 * of duty = 0.5, which is the same place the flight phase appears, because it
 * is the same event: the second leg leaving.
 */
const DOUBLE_SUPPORT_FULL = 0.16

/**
 * Most the leg spring may ever give way, metres, before the hip drop cap.
 *
 * 90 mm is about the limit of a runner's knee-and-ankle yield before it becomes
 * a crouch and then a collapse. Past this the body has landed from a height no
 * gait can absorb and the right answer is somebody else's — a stumble, a roll,
 * a prone — not a deeper dip.
 */
const MAX_COMPRESSION = 0.09

/**
 * Margin, metres, by which a swinging foot is kept inside what the leg can
 * reach from where the body is. See `limitSwingReach`.
 *
 * Wider than it looks like it needs to be, and the width is the point: the hips
 * are eased onto a reach ceiling over CEILING_SOFTNESS = 40 mm, so a ceiling
 * that merely CLEARS the ballistic arc is still inside the smoothing band and
 * still bends it. Measured with a 30 mm margin, the body's descent at touchdown
 * came out at 0.41 m/s against the 0.58 the arc demands, and wobbled, because
 * the soft minimum was tracking the swinging leg's reach the whole way down.
 * 60 mm puts the whole flight outside the band, and the arc is then exactly the
 * arc.
 */
const SWING_REACH_MARGIN = 0.06

/**
 * THE WALK IS AN INVERTED PENDULUM, and this is the number that says so.
 *
 * Froude `v^2 / (g L)` compares the centripetal acceleration the body needs to
 * arc over a straight stance leg with the gravity available to supply it. At
 * Fr = 1 a walk is impossible — the body would have to be pulled down harder
 * than it weighs to stay on the arc — and people in fact give up and run at
 * about Fr = 0.5, which for this skeleton's 0.92 m hip height is 2.12 m/s.
 *
 * This gait's own transition, where DUTY crosses 0.5 and the double support
 * becomes a flight, is at 2.49 m/s: Fr = 0.69. Late, and deliberately so rather
 * than by accident — a player holding the walk key expects to keep walking, and
 * 2.49 m/s is still well under the Fr = 1 wall and inside what a hurrying
 * person does on a pavement. What it must NOT be is past 1, which would be a
 * walk no physics allows, and it must not drift there silently; the test pins
 * both ends of that window.
 *
 * The vault itself is not scripted anywhere. It comes out of the leg geometry:
 * the hips are never placed higher than a planted leg can reach, so they rise
 * to a maximum when the stance foot is under them and fall as it moves away.
 * Measured on the drawn body at 1.4 m/s: highest at 73% of the left stance,
 * lowest at touchdown, 54 mm of travel. That is the pendulum, for free.
 */
export const FROUDE_TRANSITION = 0.5

/** Froude number of a ground speed: `v^2 / (g L)`, L the hip height. */
export function froudeNumber(speed: number): number {
  return (speed * speed) / (GRAVITY * HIP_HEIGHT)
}

/**
 * Seconds the body is in the air, for a duty factor and a cycle rate.
 *
 * The flight is the part of the cycle neither foot is in contact for, which is
 * `(0.5 - duty)` of it twice over, so one flight lasts `(0.5 - duty) / rate`.
 * Published because the airtime, the flight height and the duty have to be ONE
 * set of numbers: three independent curves can and did drift apart.
 */
export function flightAirtime(duty: number, cycleRate: number): number {
  const span = 0.5 - duty
  if (span <= 0 || !(cycleRate > 1e-3)) return 0
  return Math.min(span / cycleRate, MAX_AIRTIME)
}

/** Vertical speed a flight of `airtime` leaves the ground at, and lands at. */
export function flightLaunchSpeed(airtime: number): number {
  return 0.5 * GRAVITY * airtime
}

/**
 * Height of the body above its take-off level, `u` of the way through a flight.
 *
 * `g t^2 / 2 * u (1 - u)`: the parabola, written so the peak `g t^2 / 8` falls
 * out at u = 0.5 and the endpoints are exactly zero.
 */
export function flightArc(airtime: number, u: number): number {
  if (airtime <= 0) return 0
  const k = clamp(u, 0, 1)
  return 0.5 * GRAVITY * airtime * airtime * k * (1 - k)
}

/**
 * Fraction of a landing the compressing leg has to take on its own.
 *
 * 1 in a run, fading to 0 as the double support grows. See DOUBLE_SUPPORT_FULL.
 */
export function landingAbsorbShare(duty: number): number {
  return 1 - smoothstep(Math.max(0, 2 * duty - 1) / DOUBLE_SUPPORT_FULL)
}

/**
 * How far the leg gives way at mid-stance, for a landing at `impactSpeed` and a
 * contact of `seconds` at this duty factor.
 *
 * NOT A CURVE AND NOT A SPRING CONSTANT EITHER. It is the vertical trajectory
 * of a body held up by the ground reaction a running step actually produces,
 * integrated twice. Two facts fix it completely and leave nothing to tune:
 *
 *  1. THE FORCE IS A HALF-SINE over the contact. That is what a force plate
 *     measures under a runner, and it is the only assumption in here.
 *  2. ITS AMPLITUDE IS WHATEVER TURNS THIS LANDING AROUND. The body arrives at
 *     `impactSpeed` and has to leave at the same speed upward, so
 *     `a0 (2 tc / PI) = 2 v + g tc`. Nothing is chosen.
 *
 * Integrating `a0 sin(PI u) - g` twice from `(0, -v)`, with `u = t / tc`:
 *
 *     drop(u) = (v tc / PI) sin(PI u)
 *             + (g tc^2 / 2) (sin(PI u) / PI - u (1 - u))
 *
 * and everything worth having falls out of it rather than being asserted:
 *
 *  - `drop(0) = drop(1) = 0`: the leg gives the height back by toe-off, so the
 *    cycle closes and nothing drifts downward stride on stride.
 *  - The slope is exactly `-v` at touchdown and `+v` at toe-off, so the fall,
 *    the give-way and the launch are ONE continuous motion. A dip read off a
 *    table starts from rest, which steps the body's vertical velocity at every
 *    touchdown — an infinite acceleration — and this skeleton turns a step in
 *    hip velocity into a snap in a nearly-straight knee.
 *  - The velocity is zero at mid-stance for any v and any tc, so the deepest
 *    point is mid-stance and the stance is symmetric about it.
 *
 * Peak, at u = 1/2, is `v tc / PI + 0.0342 g tc^2`. The second term is what
 * gravity does while the force is building and decaying, and it is why a jog
 * bounces more than a sprint despite landing softer: it goes as the SQUARE of
 * the contact time, and a jog's contact is nearly twice a sprint's.
 *
 * Checked against the hand-tuned table this replaces, which was fitted by eye
 * to the same body: 52 mm against 85 at a jog, 50 against 56 at a run, 44
 * against 42 at a sprint. Same shape, same order, and now with a reason.
 *
 * Deliberately UNDAMPED. Damping is more honest about one step and less honest
 * about the gait: a damped leg takes off slower than it landed, so either the
 * body sinks further every stride or something has to put the energy back. A
 * real leg does put it back, out of the tendon and the calf; saying so in one
 * line beats modelling the muscle.
 */
export function legCompression(
  impactSpeed: number,
  seconds: number,
  u: number,
  support = 1,
): number {
  if (!(seconds > 0)) return 0
  const k = clamp(u, 0, 1)
  const wave = Math.sin(Math.PI * k) / Math.PI
  const arrest = Math.max(0, impactSpeed) * seconds * wave
  // `support` is how much of the body's weight this leg is carrying alone; see
  // `landingAbsorbShare`. It scales the weight term and NOT the arrest, because
  // a second leg on the ground shares the load but cannot un-fall a body that
  // is already falling.
  const weight = support * 0.5 * GRAVITY * seconds * seconds * (wave - k * (1 - k))
  return arrest + weight
}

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
  /**
   * Downward speed this foot's landing had to absorb, m/s, latched at contact.
   *
   * The body's REAL vertical speed at that instant — read off the hip height
   * the solver last drew, not predicted from a curve — plus anything the
   * physics layer handed over through `rig.landingImpact`.
   */
  impactSpeed: number
  /** Seconds this contact is expected to last, latched with the landing: the
   *  time the leg has to turn `impactSpeed` around in. */
  contactSeconds: number
  /** How much of the body's weight this leg is carrying on its own, 0..1 — 1 in
   *  a run, falling to 0 as the double support grows. See
   *  `landingAbsorbShare`. */
  support: number
  /**
   * Scales the whole give-way curve, 1 normally.
   *
   * Below 1 for the two reasons a leg is not a free spring: a walk hands the
   * job to its second leg (see `landingAbsorbShare`), and a landing too hard to
   * absorb has to be clipped — scaled rather than cut off, so the curve keeps
   * its shape and its zero ends instead of growing a corner.
   */
  compressionScale: number
  /** Metres the leg gives way at the deepest point of this stance, after the
   *  scale. Reporting and tests; the pose reads `footCompression`. */
  compression: number
  /**
   * Stance progress the current compression started from.
   *
   * 0 for an ordinary touchdown. Non-zero only when a fall lands on a foot that
   * is already down: the spring restarts from there with whatever is left of
   * the contact to give the energy back in.
   */
  compressionFrom: number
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
    impactSpeed: 0,
    contactSeconds: 0,
    support: 1,
    compressionScale: 1,
    compression: 0,
    compressionFrom: 0,
    stance: 1,
    swing: 0,
    roll: 0,
  }
}

/**
 * Metres the leg spring is giving way under this foot right now.
 *
 * Zero while it is in the air and at both ends of its contact, so the two feet's
 * contributions can simply be taken at their maximum without a seam.
 */
export function footCompression(foot: FootState): number {
  if (foot.stance <= 0.5 || foot.compressionScale <= 0) return 0
  const span = 1 - foot.compressionFrom
  if (span <= 0) return 0
  const u = (foot.roll - foot.compressionFrom) / span
  if (u <= 0 || u >= 1) return 0
  return (
    foot.compressionScale *
    legCompression(foot.impactSpeed, foot.contactSeconds, u, foot.support)
  )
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
  /**
   * Cycles per second the gait is actually advancing at, lightly smoothed.
   *
   * Not `speed / (2 * stride)`: that is only one of the things driving the
   * cycle. Turning on the spot and the settle both advance it too, and the
   * airtime has to be the airtime of the steps being TAKEN or the body hangs
   * in the air through a pirouette.
   */
  cycleRate: number
  /** Seconds this cycle spends with both feet off the ground. 0 in a walk. */
  airtime: number
  /**
   * Hip offset the vertical dynamics asked for this frame, metres, negative
   * down, relative to a locked-knee stand. Crouch, leg-spring compression and
   * the ballistic arc, before the reach ceiling in `solveFeet` has its say.
   */
  hipTarget: number
  /** Hip offset the last `solveFeet` actually drew, and its rate of change,
   *  m and m/s. The landing speed a foot plants with is read off these. */
  hipY: number
  hipVelY: number
  /** Internal: previous frame's `hipY`, for differencing. */
  hipYPrev: number
  /**
   * Downward speed, m/s positive, that the PHYSICS layer says the body just
   * landed from — `BodyVertical.impactSpeed` off `avatar/physics`, which is
   * published for exactly one frame.
   *
   * Set it and the next foot to take the weight compresses under the whole
   * landing instead of under its stride's share. Left at 0 the gait is
   * self-contained and absorbs only its own flight. Consumed once: it is zeroed
   * as soon as a leg has taken it, so one fall is absorbed one time.
   */
  landingImpact: number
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
   * Grade of the ground under the body, rise over run, as published by
   * `speed.stepGrade`. Positive uphill. Drives the trunk lean through
   * `speed.slopeLean` and nothing else.
   *
   * ALREADY SMOOTHED when it gets here, and it is not smoothed again: `speed.ts`
   * publishes exactly one grade per frame on purpose, so the lean and the ground
   * speed are on the same hill. A second filter here would read as a lag nobody
   * could find.
   */
  grade: number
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
    cycleRate: 0,
    airtime: 0,
    hipTarget: -CROUCH[0],
    hipY: -CROUCH[0],
    hipVelY: 0,
    hipYPrev: -CROUCH[0],
    landingImpact: 0,
    settleCredit: 0,
    bodyYaw: Number.NaN,
    bodyX: 0,
    bodyZ: 0,
    positioned: false,
    accel: 0,
    grade: 0,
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

/**
 * Seconds this foot will be in contact for, at the rate the cycle is turning.
 *
 * The leg spring's half-period, so it is what sets how far the leg gives way.
 * Floored, because a cycle rate of almost zero would otherwise hand the spring
 * an unbounded stance and a metre of travel.
 */
function contactSeconds(rig: GaitRig, params: GaitParams): number {
  if (!(rig.cycleRate > 1e-3)) return 0
  return Math.min(params.duty / rig.cycleRate, 1.2)
}

/**
 * Take the landing on this leg.
 *
 * The impact speed is MEASURED — the rate the hips were actually descending at,
 * off the height the solver last drew — and not predicted, so it already
 * contains whatever the flight arc, the reach ceiling and the terrain between
 * them did to the body. `rig.landingImpact` adds the part the gait cannot see:
 * a fall the physics layer resolved.
 */
function absorbLanding(rig: GaitRig, foot: FootState, params: GaitParams, from: number): void {
  // Whichever is the bigger fall: what this cycle's own airtime arithmetic says
  // the body must be doing — `g t / 2`, exactly, and available without a frame
  // of lag — or what the hips were measured doing, which is what catches a
  // descent the GEOMETRY produced in a gait with no flight at all. Differencing
  // alone under-reported the run's landing by a fifth, because the only velocity
  // a frame can difference is the one it has already finished.
  const share = landingAbsorbShare(params.duty)
  // The gait's own landing is SHARED with the trailing leg — in a walk, almost
  // entirely. A fall is not: the physics layer's `impactSpeed` is the body
  // arriving from a height, and no amount of double support catches that for
  // you. So the share applies to the gait's descent and to the weight the leg
  // is holding up, and not to the fall.
  const descent = Math.max(flightLaunchSpeed(rig.airtime), -rig.hipVelY, 0)
  foot.impactSpeed = share * descent + rig.landingImpact
  rig.landingImpact = 0
  foot.support = share
  foot.compressionFrom = clamp(from, 0, 0.95)
  foot.contactSeconds = contactSeconds(rig, params) * (1 - foot.compressionFrom)

  // How deep it is allowed to go. Never so deep that the hip-drop backstop has
  // to clip it: a clip is a corner, and a corner in the hip height is a snap in
  // a nearly-straight knee. Scaled rather than cut off, for the same reason.
  const peak = legCompression(foot.impactSpeed, foot.contactSeconds, 0.5, share)
  const room = Math.min(MAX_COMPRESSION, Math.max(0, MAX_HIP_DROP - params.crouch - 0.02))
  foot.compressionScale = peak > room && room > 0 ? room / peak : peak > 0 ? 1 : 0
  foot.compression = foot.compressionScale * peak
}

function plantFoot(
  rig: GaitRig,
  foot: FootState,
  params: GaitParams,
  odometer: number,
  roll: number,
  side: 1 | -1,
): void {
  const geometry = stanceGeometry(params, stanceScratch)
  absorbLanding(rig, foot, params, 0)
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

/**
 * Keep a swinging foot inside what the leg can reach from where the body IS.
 *
 * The swing's fore-aft curve is a cubic Hermite whose tangent at both ends is
 * the speed a planted foot moves backwards through the body — that is what makes
 * the landing skid-free, and it is not negotiable. The price is that the cubic
 * OVERSHOOTS: measured at a sprint, the ankle reaches 0.60 m ahead of the hips
 * mid-flight and comes back to 0.36 m by touchdown. That overshoot is real
 * enough — a sprinter's foot does reach out and paw back — but 0.60 m ahead at
 * that height is further than a 0.84 m leg can reach from a hip at running
 * height, and the reach ceiling in `solveFeet` then took over and dragged the
 * HIPS DOWN 34 mm, in mid air, and let them back up 20 mm before the foot
 * landed. A body in flight cannot do that to itself: nothing is touching the
 * ground, so the only thing that may move it vertically is gravity. The knee is
 * what gives way in that situation, not the pelvis.
 *
 * So the foot's forward reach is capped at what the leg can span from the
 * ballistic hip, softly, a few centimetres short. It bites only in the middle of
 * the swing, where the overshoot lives; at both ends there is tens of
 * centimetres of slack, so the skid-free tangents survive untouched.
 */
function limitSwingReach(foot: FootState, hipY: number, side: 1 | -1, gate: number): void {
  if (gate <= 0) return
  const dx = foot.ankleX - side * HIP_X
  const dy = HIP_HEIGHT + hipY - foot.ankleY
  const span = MAX_LEG_REACH * MAX_LEG_REACH - dx * dx - dy * dy
  if (span <= 0) return
  // Relaxed to nothing outside the flight window. ON THE GROUND THE CEILING IS
  // HONEST: a body with a foot down really is lowered when the other leg
  // reaches out, and that is the step-to-step collision a walk lives by — the
  // hips drop onto the leading leg at every heel strike, which is where half
  // the walk's body bob comes from. Clamping there instead pulled the walk's
  // swing foot 200 mm short of where the stance geometry then pinned it, and
  // the touchdown frame paid for it with a 0.37 rad jump in both knees.
  const ahead = Math.sqrt(span) - SWING_REACH_MARGIN + (1 - gate) * MAX_LEG_REACH
  if (ahead <= 0) return
  // -z is forward. softMin rounds the corner off over 4 cm and is inert outside
  // it, so a foot nowhere near the limit is not pulled back a millimetre.
  foot.ankleZ = -softMin(-foot.ankleZ, ahead, 0.04)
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
      plantFoot(rig, foot, params, odometer, roll, side)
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

  const w = (q - duty) / (1 - duty)
  resolveSwing(foot, w, params)
  // A swinging foot tracks the body's current stance width; only a planted one
  // holds a pinned lateral position.
  foot.ankleX = side * params.width
  foot.impactSpeed = 0
  foot.contactSeconds = 0
  foot.support = 1
  foot.compressionScale = 1
  foot.compression = 0
  foot.compressionFrom = 0
  /*
   * The limit is gated twice, and both gates are there because a limit that
   * arrives suddenly is itself a defect.
   *
   *  - BY AIRTIME, not by the flight window. The window would switch the limit
   *    on inside one 40 ms flight at 3.1 m/s; measured, that was a 0.3 rad step
   *    in the knee. The airtime changes only with the speed, on the parameter
   *    easing's time constant, so this fades in across tenths of a second. It
   *    is off below a 50 ms flight, where there is no arc worth protecting.
   * It is NOT additionally tapered off over the end of the swing, which was
   * tried: the limit is already inert at touchdown by geometry — 0.49 m of
   * reach against the 0.36 m the foot asks for at a sprint — so a taper has
   * nothing left to protect, and releasing one over the last tenth of a 0.4 s
   * swing walks the ankle 80 mm forward in 40 ms with the leg nearly straight.
   * Measured, that was a 0.21 rad step in the shin. Letting the limit run to
   * touchdown, where it does nothing, is both simpler and smoother.
   */
  limitSwingReach(
    foot,
    rig.hipTarget,
    side,
    smoothstep((rig.airtime - 0.05) / 0.03),
  )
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

  // The body's own vertical velocity, differenced off the hip height the LAST
  // `solveFeet` drew. Read here, at the top, so the value a touchdown later in
  // this frame latches is the descent the body arrived with and not one
  // contaminated by the rise that contact is about to produce. Barely filtered:
  // the hip height is already a smooth function of the phase, and a long filter
  // here would quietly halve the landing speed of a 0.12 s flight.
  if (dt > 0) {
    const raw = (rig.hipY - rig.hipYPrev) / dt
    rig.hipVelY += (raw - rig.hipVelY) * (1 - Math.exp(-150 * dt))
    rig.hipYPrev = rig.hipY
  }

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
  p.lift += (paramScratch.lift - p.lift) * k
  p.strikeAngle += (paramScratch.strikeAngle - p.strikeAngle) * k
  p.toeOffAngle += (paramScratch.toeOffAngle - p.toeOffAngle) * k
  p.width += (paramScratch.width - p.width) * k
  p.style += (paramScratch.style - p.style) * k

  // Cycles per second as actually advanced, which is what the airtime has to be
  // measured against — see `rig.cycleRate`. Smoothed on the same time constant
  // as the parameters, because it is used with them.
  if (dt > 0) rig.cycleRate += (cycles / dt - rig.cycleRate) * k
  rig.airtime = flightAirtime(p.duty, rig.cycleRate)

  // A fall that lands on a foot already bearing weight. The leg has whatever is
  // left of this contact to give the energy back in, and the spring restarts
  // from where the stance has got to rather than pretending it is a touchdown.
  if (rig.landingImpact > 0) {
    if (rig.left.planted) absorbLanding(rig, rig.left, p, rig.left.roll)
    else if (rig.right.planted) absorbLanding(rig, rig.right, p, rig.right.roll)
  }

  const leftPhase = rig.phase >= 0.5 ? rig.phase - 0.5 : rig.phase + 0.5
  solveFoot(rig, 1, rig.phase, p, cycles, dt, ground)
  solveFoot(rig, -1, leftPhase, p, cycles, dt, ground)

  /*
   * WHERE THE HIPS WANT TO BE, under gravity.
   *
   *   crouch       how low the body rides at this speed, authored.
   *   compression  the leg spring giving way under the landing it measured.
   *   flight       the ballistic arc, zero at both ends of the flight window.
   *
   * Written here rather than in `gaitPose` so that the vertical state is part
   * of stepping the gait — it needs dt, it has to be latched before the next
   * swing is resolved against it, and a pose is not allowed to invent it.
   */
  rig.hipTarget =
    -p.crouch -
    Math.max(footCompression(rig.left), footCompression(rig.right)) +
    flightArc(rig.airtime, flightProgress(rig.phase, p.duty))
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
  // does not move it. It takes the weight at whatever height the body is
  // already at, so there is no landing to absorb: stepping off is not a drop.
  const angle = stanceSoleAngle(roll, p.strikeAngle, p.toeOffAngle)
  stance.impactSpeed = 0
  stance.contactSeconds = 0
  stance.support = 0
  stance.compressionScale = 0
  stance.compression = 0
  stance.compressionFrom = 0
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
  // The height the body is DRAWN at, kept so the next frame can difference it
  // into a vertical velocity and a foot that lands can be told how hard. Every
  // pose goes through here, so a landing during an emote is still measured.
  rig.hipY = hipY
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
  // ...and into the HILL. On a grade the ground reaction is the resultant of
  // mg sin(phi) and mg cos(phi), which is tilted from the surface normal by
  // exactly phi — g and the body mass cancel, which is why `speed.ts` needs no
  // copy of the gravity constant to derive it. `slopeLean` owns that curve, and
  // it is deliberately asymmetric: a person flexes forward three quarters of the
  // mechanics
  // uphill and extends back only a third of it downhill, because a descent is
  // braked at the knee rather than by hanging the trunk behind the feet.
  const lean =
    0.03 + 0.3 * style + clamp(rig.accel * ACCEL_LEAN, -0.1, 0.16) + slopeLean(rig.grade)
  const twist = (0.075 + 0.055 * style) * stridePhase
  out.hipsPitch = lean * 0.3
  // Pelvic obliquity: the swing-side hip drops and the body leans onto the leg
  // that is carrying it. 3.2 degrees at a walk is what a real pelvis does — the
  // 2.0 this used to be is about half of it, and halving the only weight
  // transfer a body has is most of why a walk reads as a figure on rails.
  out.hipsRoll = 0.055 * sway * (1 - 0.3 * style)
  out.hipsYaw = twist

  /* ---- feet ---- */

  // The hip height is NOT decided here. `updateGaitRig` has already resolved the
  // crouch, the leg spring's give and the ballistic arc into `rig.hipTarget`,
  // under gravity and with a dt in hand; a pose only asks for it.
  //
  // The fourth argument is the pelvis's LATERAL shift: a walking pelvis moves
  // about 24 mm onto whichever leg is carrying it, and that shift is the last
  // piece of weight transfer this gait has. It is safe only because BOTH
  // solvers are given it — this one and `footIK.applyFootIK`, which re-solves
  // the same two legs every frame over real terrain. Give it to one and not the
  // other and the renderer draws the pelvis 24 mm across from the pelvis the
  // legs were solved against, and the whole shift comes out as foot slide.
  // Measured through forward kinematics with both solvers fed: 0.1 mm of travel
  // on a planted sole point, flat and on the 1 : 5.16 gangway alike.
  solveFeet(rig, rig.hipTarget, out, (0.024 - 0.014 * style) * sway)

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
