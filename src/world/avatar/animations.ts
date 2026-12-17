/**
 * Procedural avatar animation. No keyframe files, no GLTF clips — every pose is
 * computed from (time, speed), so the whole thing is a few hundred bytes of
 * maths and works offline.
 *
 * SIGN CONVENTIONS (AvatarRig applies these, see its comments):
 *  - pitch  positive = the far end of the segment moves toward the facing
 *           direction (-Z). True for limbs (which hang down) and for the
 *           torso/head (which point up); the rig flips the raw rotation.x for
 *           the upward-pointing ones so authors here only think "forward".
 *  - roll   positive = the far end moves away from the body (outward). The rig
 *           mirrors it per side. For torso/head, positive = lean to the
 *           avatar's right.
 *  - yaw    positive = turn to the avatar's left.
 * All angles are radians; hipsOffsetY is metres.
 *
 * Shin and forearm angles are RELATIVE to their parent (knee / elbow flexion),
 * because the rig nests them. Negative shin pitch = knee flexed (heel back).
 */

/** Every joint channel the rig can pose. AvatarPose is derived from this list
 *  so the two can never drift apart. */
export const POSE_KEYS = [
  'hipsOffsetY',
  'hipsPitch',
  'hipsRoll',
  'hipsYaw',
  'torsoPitch',
  'torsoRoll',
  'torsoYaw',
  'headPitch',
  'headRoll',
  'headYaw',
  'leftArmPitch',
  'leftArmRoll',
  'leftArmYaw',
  'leftForearmPitch',
  'leftForearmRoll',
  'rightArmPitch',
  'rightArmRoll',
  'rightArmYaw',
  'rightForearmPitch',
  'rightForearmRoll',
  'leftThighPitch',
  'leftThighRoll',
  'leftShinPitch',
  'leftFootPitch',
  'rightThighPitch',
  'rightThighRoll',
  'rightShinPitch',
  'rightFootPitch',
] as const

export type PoseKey = (typeof POSE_KEYS)[number]
export type AvatarPose = Record<PoseKey, number>

export type AvatarAnimState = 'idle' | 'walk' | 'jog' | 'wave' | 'dance' | 'cheer'

/** Emotes are the states a player can trigger; movement states are automatic. */
export type AvatarEmote = Extract<AvatarAnimState, 'wave' | 'dance' | 'cheer'>

const TAU = Math.PI * 2

const clamp = (value: number, min: number, max: number) =>
  value < min ? min : value > max ? max : value

/* ------------------------------------------------------------------ *
 * Skeleton measurements. The rig imports these, so the geometry and the
 * animation agree about leg length — that agreement is what keeps feet
 * on the ground.
 * ------------------------------------------------------------------ */

/** Hip pivot height above the sole, metres. */
export const HIP_HEIGHT = 0.92
export const THIGH_LENGTH = 0.44
export const SHIN_LENGTH = 0.41
/** Hip pivot to ankle with the leg straight. */
export const LEG_LENGTH = THIGH_LENGTH + SHIN_LENGTH

/** Ground speeds the controller uses; exported so callers stay in sync. */
export const WALK_SPEED = 1.4
export const JOG_SPEED = 3.2

/** Crossfade length between animation states. */
export const BLEND_TIME = 0.25

/**
 * Phase to start a stride from when stepping off from a standing pose. This is
 * the "passing" position — one foot planted under the body, the other swinging
 * past it — the point in the cycle where the feet are closest to where a
 * standing avatar's feet already are. Starting anywhere else makes the
 * idle -> walk crossfade drag the feet across the ground.
 */
export const GAIT_START_PHASE = 0.27

/* ------------------------------------------------------------------ *
 * Gait parameters.
 *
 * Everything the LEGS do is a function of ground speed alone, never of the
 * walk/jog state. That is deliberate: the walk pose and the jog pose at a given
 * speed then have IDENTICAL legs, so crossfading between them cannot drag a
 * planted foot. The state only restyles the upper body.
 * ------------------------------------------------------------------ */

/** Metres covered by ONE step (half a cycle) at walk / jog pace. */
const STRIDE_AT_WALK = 0.78
const STRIDE_AT_JOG = 1.15
const STRIDE_MIN = 0.42
/** Just over half the cycle planted at a stroll, exactly half at a jog — a
 *  sliver of double support, and never a flight phase to fake. */
const DUTY_SLOW = 0.6
const DUTY_FAST = 0.5
/** Knees stay a little bent. That is what holds the body bob to the ~5 cm a
 *  real walk has, instead of the 15 cm a straight-legged model produces. */
const CROUCH_SLOW = 0.06
const CROUCH_FAST = 0.145
const FOOT_LIFT_SLOW = 0.05
const FOOT_LIFT_FAST = 0.18
/** Speed at which the "slow" end of those ranges applies. */
const GAIT_SLOW_SPEED = 0.5
/** e-folds per second for easing the parameters. */
export const GAIT_PARAM_DAMP = 4
/** Never fully lock the knee: acos at exactly 1 is a visible snap. */
const IK_REACH = 0.985

export type GaitParams = {
  /** Metres per step (half a cycle). */
  stride: number
  /** Fraction of the cycle each foot is planted. */
  duty: number
  /** Metres the hips sit below a straight-legged stand. */
  crouch: number
  /** Peak ankle height during the swing, metres. */
  lift: number
}

/**
 * Step length for a ground speed. Real people lengthen their stride as they
 * speed up rather than just spinning their legs faster.
 */
export function strideLengthFor(speed: number): number {
  const s = Math.abs(speed)
  const t = (s - WALK_SPEED) / (JOG_SPEED - WALK_SPEED)
  return clamp(
    STRIDE_AT_WALK + (STRIDE_AT_JOG - STRIDE_AT_WALK) * t,
    STRIDE_MIN,
    STRIDE_AT_JOG * 1.2,
  )
}

/** Instantaneous gait parameters for a ground speed, written into `out`. */
export function gaitParamsFor(speed: number, out: GaitParams): GaitParams {
  const pace = clamp((Math.abs(speed) - GAIT_SLOW_SPEED) / (JOG_SPEED - GAIT_SLOW_SPEED), 0, 1)
  out.stride = strideLengthFor(speed)
  out.duty = DUTY_SLOW + (DUTY_FAST - DUTY_SLOW) * pace
  out.crouch = CROUCH_SLOW + (CROUCH_FAST - CROUCH_SLOW) * pace
  out.lift = FOOT_LIFT_SLOW + (FOOT_LIFT_FAST - FOOT_LIFT_SLOW) * pace
  return out
}

/**
 * Advance a gait phase (in cycles, wrapped to [0,1)).
 *
 * Cadence comes from the distance actually travelled, never from a fixed
 * animation rate. One cycle = two steps = 2 * stride metres, so
 * cycles/second = speed / (2 * stride).
 */
export function advanceGaitPhase(
  phase: number,
  speed: number,
  dt: number,
  stride: number = strideLengthFor(speed),
): number {
  const next = phase + (Math.abs(speed) / (2 * Math.max(0.05, stride))) * dt
  return next - Math.floor(next)
}

/* ------------------------------------------------------------------ *
 * The gait solver.
 *
 * Posing legs by forward kinematics (swing the thigh on a sine, bend the knee
 * on another) always skates: a sine moves the foot fastest at mid-stance while
 * the body moves at a constant speed. So we do it the other way round — decide
 * where the FOOT is, then solve the thigh and shin angles that reach it.
 *
 * And a planted foot is not placed by a formula at all. At heel strike we
 * record the body's odometer reading; for as long as that foot is down, its
 * position relative to the body is simply (odometer now - odometer then). It is
 * pinned to its patch of ground by construction, so no amount of accelerating,
 * braking, blending or stride-length change can drag it. That is the whole
 * anti-slide mechanism; everything else is cosmetic.
 * ------------------------------------------------------------------ */

type FootState = {
  planted: boolean
  /** Odometer reading at heel strike, metres. */
  plantOdometer: number
  /** Position behind the hips at heel strike, metres (negative = in front). */
  plantZ: number
  /** Position behind the hips at toe-off, where the swing arc starts. */
  liftOffZ: number
  /** Resolved this frame: metres behind the hips. */
  z: number
  /** Resolved this frame: ankle height above its rest height. */
  lift: number
  /** Resolved this frame: 1 planted, 0 swinging. */
  stance: number
  /** Resolved this frame: swing progress 0..1, 0 while planted. */
  swing: number
}

export type GaitRig = {
  /** Cycle position, [0,1). Right foot strikes at 0, left at 0.5. */
  phase: number
  /** Distance the body has travelled, metres. Monotonic. */
  odometer: number
  /** Eased leg parameters. */
  params: GaitParams
  left: FootState
  right: FootState
}

function createFootState(): FootState {
  return {
    planted: false,
    plantOdometer: 0,
    plantZ: 0,
    liftOffZ: 0,
    z: 0,
    lift: 0,
    stance: 1,
    swing: 0,
  }
}

export function createGaitRig(speed = 0): GaitRig {
  const rig: GaitRig = {
    phase: GAIT_START_PHASE,
    odometer: 0,
    params: { stride: STRIDE_AT_WALK, duty: DUTY_SLOW, crouch: CROUCH_SLOW, lift: FOOT_LIFT_SLOW },
    left: createFootState(),
    right: createFootState(),
  }
  gaitParamsFor(speed, rig.params)
  return rig
}

/** Cycles per second the gait creeps forward at when the body has stopped but
 *  a foot is still in the air — see the settle logic in updateGaitRig. */
const SETTLE_RATE = 1.1
/** Below this ground speed the gait is considered to be stopping. */
const SETTLE_SPEED = 0.25

function solveFoot(foot: FootState, q: number, params: GaitParams, odometer: number): void {
  const reach = params.stride * params.duty
  const inStance = q < params.duty

  if (inStance) {
    if (!foot.planted) {
      // Heel strike. Where the foot lands is a formula; where it STAYS is not.
      foot.planted = true
      foot.plantOdometer = odometer
      foot.plantZ = -reach + 2 * reach * (q / params.duty)
    }
    foot.z = foot.plantZ + (odometer - foot.plantOdometer)
    foot.lift = 0
    foot.stance = 1
    foot.swing = 0
    return
  }

  if (foot.planted) {
    foot.planted = false
    // Start the arc from where a STILL-planted foot would be this instant, not
    // from last frame's position. The toe-off boundary almost never lands on a
    // frame edge, and using the stale value loses the part of the frame the
    // foot was still down for — a one-frame skid of a full stride's speed.
    foot.liftOffZ = foot.plantZ + (odometer - foot.plantOdometer)
  }
  const w = (q - params.duty) / (1 - params.duty)

  // Cubic Hermite, not a smoothstep. The foot must LEAVE and ARRIVE moving
  // backwards through the body at the body's own speed, because that is zero
  // velocity in world terms: a foot that touches down still drifting forward
  // skids on contact, which is the most obvious skate of the lot. In phase
  // units that tangent is 2 * stride * (1 - duty) at both ends.
  const m = 2 * params.stride * (1 - params.duty)
  const w2 = w * w
  const w3 = w2 * w
  const h00 = 2 * w3 - 3 * w2 + 1
  const h10 = w3 - 2 * w2 + w
  const h01 = -2 * w3 + 3 * w2
  const h11 = w3 - w2
  // Swing ends at -reach, which is where the next stance expects to begin.
  foot.z = h00 * foot.liftOffZ + h10 * m + h01 * -reach + h11 * m
  foot.lift = params.lift * Math.sin(Math.PI * w)
  foot.stance = 0
  foot.swing = w
}

/** Step the solver one frame. Call once, then read poses from it. */
export function updateGaitRig(rig: GaitRig, speed: number, dt: number): GaitRig {
  rig.odometer += Math.abs(speed) * dt

  let cycles = (Math.abs(speed) / (2 * Math.max(0.05, rig.params.stride))) * dt

  // Stopping with a foot in the air would freeze it there, and the crossfade to
  // idle would then drag it through the ground. Instead let the cycle creep on
  // at its own pace until that foot has landed — which is what a person does:
  // one last settling step. A planted foot is unaffected, because the odometer
  // has stopped.
  if (Math.abs(speed) < SETTLE_SPEED && !(rig.left.planted && rig.right.planted)) {
    cycles = Math.max(cycles, SETTLE_RATE * dt)
  }

  const next = rig.phase + cycles
  rig.phase = next - Math.floor(next)

  // Easing is safe now: a planted foot is held by the odometer, not by these.
  const target = paramScratch
  gaitParamsFor(speed, target)
  const k = 1 - Math.exp(-GAIT_PARAM_DAMP * dt)
  rig.params.stride += (target.stride - rig.params.stride) * k
  rig.params.duty += (target.duty - rig.params.duty) * k
  rig.params.crouch += (target.crouch - rig.params.crouch) * k
  rig.params.lift += (target.lift - rig.params.lift) * k

  const leftPhase = rig.phase + 0.5 >= 1 ? rig.phase - 0.5 : rig.phase + 0.5
  solveFoot(rig.right, rig.phase, rig.params, rig.odometer)
  solveFoot(rig.left, leftPhase, rig.params, rig.odometer)
  return rig
}

const paramScratch: GaitParams = {
  stride: STRIDE_AT_WALK,
  duty: DUTY_SLOW,
  crouch: CROUCH_SLOW,
  lift: FOOT_LIFT_SLOW,
}

/**
 * Start a fresh stride from a standing pose. Nothing is mid-stance at that
 * point, so there is no contact to protect and we can snap to the right stride
 * for the speed immediately.
 */
export function resetGaitRig(rig: GaitRig, speed: number): void {
  rig.phase = GAIT_START_PHASE
  gaitParamsFor(speed, rig.params)
  rig.left.planted = false
  rig.right.planted = false
}

type LegAngles = { thigh: number; shin: number }

/**
 * Two-bone IK in the sagittal plane. `z` is metres behind the hip, `y` the
 * hip's height above the ankle. Knee forward, as a human's is.
 */
function solveLeg(z: number, y: number, out: LegAngles): LegAngles {
  const limit = LEG_LENGTH * IK_REACH
  let d = Math.hypot(z, y)
  if (d > limit) d = limit
  if (d < 0.05) d = 0.05

  // Angle of the hip->ankle line from straight down; positive = foot forward.
  const lineAngle = Math.atan2(-z, y)
  const alpha = Math.acos(
    clamp(
      (THIGH_LENGTH * THIGH_LENGTH + d * d - SHIN_LENGTH * SHIN_LENGTH) / (2 * THIGH_LENGTH * d),
      -1,
      1,
    ),
  )
  const beta = Math.acos(
    clamp(
      (SHIN_LENGTH * SHIN_LENGTH + d * d - THIGH_LENGTH * THIGH_LENGTH) / (2 * SHIN_LENGTH * d),
      -1,
      1,
    ),
  )

  out.thigh = lineAngle + alpha
  out.shin = -(alpha + beta)
  return out
}

const leftAngles: LegAngles = { thigh: 0, shin: 0 }
const rightAngles: LegAngles = { thigh: 0, shin: 0 }

/** Highest the hips may sit with this foot planted, before the knee locks. */
function hipCeilingFor(foot: FootState): number {
  if (foot.stance < 0.5) return Infinity
  const limit = LEG_LENGTH * IK_REACH
  const span = limit * limit - foot.z * foot.z
  return span <= 0 ? 0.1 : Math.sqrt(span)
}

/* ------------------------------------------------------------------ *
 * Poses
 * ------------------------------------------------------------------ */

export function createPose(): AvatarPose {
  const pose = {} as AvatarPose
  for (const key of POSE_KEYS) pose[key] = 0
  return pose
}

export function copyPose(from: AvatarPose, to: AvatarPose): AvatarPose {
  for (const key of POSE_KEYS) to[key] = from[key]
  return to
}

/** Linear per-channel blend. Every channel is a small angle well away from
 *  +-PI, so there is no wrap-around to worry about. */
export function blendPose(
  a: AvatarPose,
  b: AvatarPose,
  t: number,
  out: AvatarPose,
): AvatarPose {
  const k = clamp(t, 0, 1)
  for (const key of POSE_KEYS) out[key] = a[key] + (b[key] - a[key]) * k
  return out
}

/** Ease-in-out, so a crossfade has zero velocity at both ends and nothing pops. */
export function smoothstep(t: number): number {
  const k = clamp(t, 0, 1)
  return k * k * (3 - 2 * k)
}

/**
 * Vertical offset the hips need so the longest leg's ankle sits exactly at its
 * rest height — that foot is then planted, neither floating nor buried.
 *
 * Only valid for poses whose legs are roughly SYMMETRIC (idle, dance, cheer),
 * where "longest leg" and "planted leg" are the same leg. The gait does not use
 * it: mid-swing, a bent leg with a dangling shin can be vertically longer than
 * the stance leg, which would lift the planted foot off the ground.
 */
export function hipsOffsetForLegs(
  leftThigh: number,
  leftShin: number,
  rightThigh: number,
  rightShin: number,
): number {
  const reach = (thigh: number, shin: number) =>
    THIGH_LENGTH * Math.cos(thigh) + SHIN_LENGTH * Math.cos(thigh + shin)
  return Math.max(reach(leftThigh, leftShin), reach(rightThigh, rightShin)) - LEG_LENGTH
}

/** Standing about: slow breathing plus a lazy weight shift. */
export function idlePose(time: number, out: AvatarPose): AvatarPose {
  // ~0.23 Hz breathing, with two slower incommensurate sways so the loop never
  // visibly repeats.
  const breathe = Math.sin(time * 1.45)
  const sway = Math.sin(time * 0.62)
  const drift = Math.sin(time * 0.41 + 1.1)

  const leftThigh = 0.012 * sway
  const rightThigh = -0.012 * sway
  // Knees softly bent, not locked: it looks relaxed, and it halves the hip
  // height change when stepping off into (or settling out of) a stride.
  const leftShin = -0.17 - 0.015 * sway
  const rightShin = -0.17 + 0.015 * sway

  out.hipsOffsetY =
    hipsOffsetForLegs(leftThigh, leftShin, rightThigh, rightShin) + 0.006 * breathe
  out.hipsPitch = 0
  out.hipsRoll = 0.035 * sway
  out.hipsYaw = 0.03 * drift

  out.torsoPitch = 0.035 + 0.018 * breathe
  out.torsoRoll = -0.02 * sway
  out.torsoYaw = 0.04 * drift

  out.headPitch = -0.02 - 0.012 * breathe
  out.headRoll = 0.02 * sway
  out.headYaw = 0.07 * Math.sin(time * 0.33) - 0.025 * drift

  const armRoll = 0.1 + 0.012 * breathe
  out.leftArmPitch = -0.02 + 0.03 * sway
  out.leftArmRoll = armRoll
  out.leftArmYaw = 0
  out.leftForearmPitch = 0.2 + 0.03 * breathe
  out.leftForearmRoll = 0.05

  out.rightArmPitch = -0.02 - 0.03 * sway
  out.rightArmRoll = armRoll
  out.rightArmYaw = 0
  out.rightForearmPitch = 0.2 - 0.03 * breathe
  out.rightForearmRoll = 0.05

  out.leftThighPitch = leftThigh
  out.leftThighRoll = 0.02
  out.leftShinPitch = leftShin
  out.leftFootPitch = -(leftThigh + leftShin)

  out.rightThighPitch = rightThigh
  out.rightThighRoll = 0.02
  out.rightShinPitch = rightShin
  out.rightFootPitch = -(rightThigh + rightShin)

  return out
}

/**
 * The one gait pose, shared by walk and jog. `run` (0..1) changes only posture
 * — lean, arm swing, elbow bend — never the legs, so a walk -> jog crossfade
 * cannot make the feet skate.
 */
export function gaitPose(rig: GaitRig, run: number, out: AvatarPose): AvatarPose {
  const style = clamp(run, 0, 1)
  const { left, right } = rig

  // Sit as high as the crouch allows, but never higher than a planted leg can
  // reach — that cap is what produces the body bob, for free and in the right
  // places.
  const hipY = Math.min(
    LEG_LENGTH - rig.params.crouch,
    hipCeilingFor(left),
    hipCeilingFor(right),
  )

  solveLeg(left.z, hipY - left.lift, leftAngles)
  solveLeg(right.z, hipY - right.lift, rightAngles)

  out.hipsOffsetY = hipY - LEG_LENGTH

  out.leftThighPitch = leftAngles.thigh
  out.leftShinPitch = leftAngles.shin
  out.leftThighRoll = 0.025
  out.rightThighPitch = rightAngles.thigh
  out.rightShinPitch = rightAngles.shin
  out.rightThighRoll = 0.025

  // Sole flat on the ground through stance; toe drops a little in the air.
  out.leftFootPitch =
    -(leftAngles.thigh + leftAngles.shin) - 0.3 * Math.sin(Math.PI * left.swing)
  out.rightFootPitch =
    -(rightAngles.thigh + rightAngles.shin) - 0.3 * Math.sin(Math.PI * right.swing)

  const split = (rightAngles.thigh - leftAngles.thigh) * 0.5
  const sway = Math.sin(rig.phase * TAU)

  // The pelvis is kept nearly still: the IK above is solved in the hips' local
  // frame, so rolling or twisting the hips would move the planted foot.
  out.hipsPitch = 0
  out.hipsRoll = 0.03 * sway
  out.hipsYaw = 0.04 * split

  // Shoulders counter-rotate against the stride — that twist is most of what
  // makes a walk read as a walk.
  out.torsoPitch = 0.05 + 0.24 * style
  out.torsoRoll = -0.02 * sway
  out.torsoYaw = -0.5 * split * (0.7 + 0.5 * style)

  // Head stays level and faces where we are going, whatever the body does.
  out.headPitch = -out.torsoPitch * 0.55
  out.headRoll = 0.015 * sway
  out.headYaw = -out.torsoYaw * 0.6

  // Arms swing opposite their own leg.
  const armGain = 0.75 + 0.35 * style
  const elbow = 0.22 + 0.9 * style
  const elbowPump = 0.12 + 0.5 * style

  out.leftArmPitch = -armGain * leftAngles.thigh
  out.leftArmRoll = 0.12 - 0.03 * style
  out.leftArmYaw = 0
  out.leftForearmPitch = elbow + elbowPump * Math.max(0, out.leftArmPitch)
  out.leftForearmRoll = 0.04

  out.rightArmPitch = -armGain * rightAngles.thigh
  out.rightArmRoll = 0.12 - 0.03 * style
  out.rightArmYaw = 0
  out.rightForearmPitch = elbow + elbowPump * Math.max(0, out.rightArmPitch)
  out.rightForearmRoll = 0.04

  return out
}

export function walkPose(rig: GaitRig, out: AvatarPose): AvatarPose {
  return gaitPose(rig, 0, out)
}

export function jogPose(rig: GaitRig, out: AvatarPose): AvatarPose {
  return gaitPose(rig, 1, out)
}

/** Big friendly wave with the right arm; the rest of the body keeps idling. */
export function wavePose(time: number, out: AvatarPose): AvatarPose {
  idlePose(time, out)

  const w = Math.sin(time * 7.2)
  out.rightArmPitch = 0.12
  out.rightArmRoll = 1.95 + 0.07 * w
  out.rightArmYaw = 0.12
  out.rightForearmPitch = 0.3
  out.rightForearmRoll = 0.4 + 0.55 * w

  out.torsoYaw += 0.08
  out.torsoRoll += 0.04
  out.headYaw = 0.1
  out.headPitch = -0.05
  return out
}

/** 120 bpm bounce — the New Year party tempo. */
export function dancePose(time: number, out: AvatarPose): AvatarPose {
  const beat = time * TAU * 2
  const s = Math.sin(beat)
  const c = Math.cos(beat)
  // Double-time dip: knees compress twice per beat.
  const dip = 0.5 - 0.5 * Math.cos(beat * 2)

  const leftThigh = 0.12 * s
  const rightThigh = -0.12 * s
  const leftShin = -0.24 - 0.26 * dip
  const rightShin = -0.24 - 0.26 * dip

  out.hipsOffsetY = hipsOffsetForLegs(leftThigh, leftShin, rightThigh, rightShin)
  out.hipsPitch = 0.04 * c
  out.hipsRoll = 0.13 * s
  out.hipsYaw = 0.13 * c

  out.torsoPitch = 0.06 - 0.05 * c
  out.torsoRoll = -0.11 * s
  out.torsoYaw = 0.18 * Math.sin(beat * 0.5)

  out.headPitch = -0.06 + 0.07 * c
  out.headRoll = 0.06 * s
  out.headYaw = 0.16 * s

  out.leftArmPitch = -0.2 + 0.25 * c
  out.leftArmRoll = 1.3 + 0.4 * s
  out.leftArmYaw = 0.1
  out.leftForearmPitch = 0.95
  out.leftForearmRoll = 0.3 * s

  out.rightArmPitch = -0.2 - 0.25 * c
  out.rightArmRoll = 1.3 - 0.4 * s
  out.rightArmYaw = -0.1
  out.rightForearmPitch = 0.95
  out.rightForearmRoll = -0.3 * s

  out.leftThighPitch = leftThigh
  out.leftThighRoll = 0.06
  out.leftShinPitch = leftShin
  out.leftFootPitch = -(leftThigh + leftShin)

  out.rightThighPitch = rightThigh
  out.rightThighRoll = 0.06
  out.rightShinPitch = rightShin
  out.rightFootPitch = -(rightThigh + rightShin)

  return out
}

/** Both arms up, bouncing on the spot, head tipped back at the fireworks. */
export function cheerPose(time: number, out: AvatarPose): AvatarPose {
  const hop = time * TAU * 1.6
  const s = Math.sin(hop)
  const shake = Math.sin(time * 9.5)
  const crouch = 0.5 - 0.5 * Math.cos(hop)

  const thigh = 0.05 * s
  const shin = -0.12 - 0.4 * crouch

  out.hipsOffsetY = hipsOffsetForLegs(thigh, shin, -thigh, shin)
  out.hipsPitch = 0
  out.hipsRoll = 0.03 * s
  out.hipsYaw = 0

  out.torsoPitch = -0.12 - 0.05 * crouch
  out.torsoRoll = 0.02 * s
  out.torsoYaw = 0.05 * s

  // Looking up — there are fireworks over the water.
  out.headPitch = -0.3
  out.headRoll = 0.03 * s
  out.headYaw = 0.08 * s

  const lift = 2.55 + 0.1 * shake
  out.leftArmPitch = -0.12
  out.leftArmRoll = lift
  out.leftArmYaw = 0.14
  out.leftForearmPitch = 0.14
  out.leftForearmRoll = 0.1 * shake

  out.rightArmPitch = -0.12
  out.rightArmRoll = lift
  out.rightArmYaw = -0.14
  out.rightForearmPitch = 0.14
  out.rightForearmRoll = -0.1 * shake

  out.leftThighPitch = thigh
  out.leftThighRoll = 0.04
  out.leftShinPitch = shin
  out.leftFootPitch = -(thigh + shin) * 0.7

  out.rightThighPitch = -thigh
  out.rightThighRoll = 0.04
  out.rightShinPitch = shin
  out.rightFootPitch = -(-thigh + shin) * 0.7

  return out
}

/** Evaluate one state into `out`. */
export function evaluatePose(
  state: AvatarAnimState,
  rig: GaitRig,
  time: number,
  out: AvatarPose,
): AvatarPose {
  switch (state) {
    case 'walk':
      return gaitPose(rig, 0, out)
    case 'jog':
      return gaitPose(rig, 1, out)
    case 'wave':
      return wavePose(time, out)
    case 'dance':
      return dancePose(time, out)
    case 'cheer':
      return cheerPose(time, out)
    case 'idle':
      return idlePose(time, out)
  }
}

/* ------------------------------------------------------------------ *
 * State machine with crossfading
 * ------------------------------------------------------------------ */

export type AvatarAnimator = {
  state: AvatarAnimState
  /** State we are fading out of. Equal to `state` once the fade is done. */
  previous: AvatarAnimState
  /** Fade progress, 0 -> fully `previous`, 1 -> fully `state`. */
  blend: number
  /** Seconds the current fade runs for; see blendTimeFor. */
  blendDuration: number
  /** The gait solver. Its phase is never reset on a state change, so the legs
   *  keep their rhythm across walk -> jog -> walk. */
  gait: GaitRig
  /** Latest blended result; the rig reads this. */
  pose: AvatarPose
  /** Scratch poses so the per-frame update allocates nothing. Internal. */
  scratch: [AvatarPose, AvatarPose]
}

const isGait = (state: AvatarAnimState) => state === 'walk' || state === 'jog'

/**
 * How long a particular transition should take. Settling out of a stride has to
 * carry the trailing foot up level with the other one, so it gets a little
 * longer — at 0.25 s that read as a snap rather than as a last step.
 */
export function blendTimeFor(from: AvatarAnimState, to: AvatarAnimState): number {
  if (isGait(from) && !isGait(to)) return 0.34
  return BLEND_TIME
}

export function createAnimator(initial: AvatarAnimState = 'idle'): AvatarAnimator {
  return {
    state: initial,
    previous: initial,
    blend: 1,
    blendDuration: BLEND_TIME,
    gait: createGaitRig(0),
    pose: createPose(),
    scratch: [createPose(), createPose()],
  }
}

/**
 * Step the animator one frame and return its pose.
 *
 * Both the outgoing and the incoming state are evaluated LIVE every frame
 * rather than fading from a frozen snapshot: a snapshot would freeze the legs
 * mid-stride for the length of the fade, which is exactly the skating we are
 * trying to avoid.
 */
export function updateAnimator(
  animator: AvatarAnimator,
  state: AvatarAnimState,
  speed: number,
  dt: number,
  time: number,
  blendTime?: number,
): AvatarPose {
  if (state !== animator.state) {
    const steppingOff = isGait(state) && !isGait(animator.state)
    animator.previous = animator.state
    animator.state = state
    animator.blend = 0
    animator.blendDuration = blendTime ?? blendTimeFor(animator.previous, state)
    if (steppingOff) resetGaitRig(animator.gait, speed)
  }

  updateGaitRig(animator.gait, speed, dt)

  if (animator.blend < 1 && animator.blendDuration > 0) {
    animator.blend = Math.min(1, animator.blend + dt / animator.blendDuration)
  } else {
    animator.blend = 1
  }

  if (animator.blend >= 1 || animator.previous === animator.state) {
    animator.previous = animator.state
    return evaluatePose(animator.state, animator.gait, time, animator.pose)
  }

  const [from, to] = animator.scratch
  evaluatePose(animator.previous, animator.gait, time, from)
  evaluatePose(animator.state, animator.gait, time, to)
  return blendPose(from, to, smoothstep(animator.blend), animator.pose)
}

/**
 * Pick the movement state for a ground speed. Kept here so the controller and
 * any remote-player rig classify speeds identically.
 */
export function movementStateFor(speed: number, running: boolean): AvatarAnimState {
  if (speed < 0.12) return 'idle'
  if (running || speed > (WALK_SPEED + JOG_SPEED) * 0.5) return 'jog'
  return 'walk'
}
