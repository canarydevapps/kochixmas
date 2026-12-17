/**
 * Procedural posing for the crowd: walking, idling, dancing, and the dozen
 * other things people are actually doing at Veli Ground on New Year's Eve.
 *
 * Everything here is a pure function of (phase, speed, behaviour, seed) writing
 * into a pre-allocated `Pose`. Nothing allocates, nothing reads the clock and
 * nothing touches three.js — the renderer turns these joint angles into
 * matrices. That split is what lets the renderer skip the posing work for
 * distant people without the simulation drifting.
 *
 * ANGLE CONVENTION: every joint angle is anatomical and positive means
 * flexion — hip pitch forward, knee bending the shin backwards, elbow bringing
 * the hand forward. The renderer is responsible for turning that into the
 * right sign about the right axis.
 *
 * THE FEET DO NOT SLIDE. That is the whole point of `strideFrequency`. The
 * foot of the stance leg is carried backwards by the hip rotating over it, so
 * the distance covered per step is fixed by the leg length and the swing
 * amplitude: step = 2 * L * sin(A). Given a walking speed we therefore cannot
 * also choose the cadence — it falls out of the geometry. Picking a cadence
 * first (the usual mistake) is exactly what makes game characters moonwalk.
 */

import type { PersonBody } from './person'

export type Behaviour =
  | 'walk'
  | 'idle'
  | 'watch'
  | 'selfie'
  | 'filming'
  | 'sit'
  | 'shoulderRide'
  | 'carried'
  | 'eat'
  | 'bargain'
  | 'sparkler'
  | 'chat'
  | 'dance'

/**
 * A full-body pose. Flat scalar fields rather than nested objects or arrays so
 * that posing hundreds of people allocates nothing at all.
 */
export type Pose = {
  /** Height of the hip joint above the person's own ground plane. */
  hipY: number
  /** Lateral and fore-aft shift of the pelvis, for weight shifts and leaning. */
  pelvisX: number
  pelvisZ: number
  pelvisPitch: number
  pelvisYaw: number
  pelvisRoll: number
  torsoPitch: number
  torsoYaw: number
  torsoRoll: number
  headPitch: number
  headYaw: number
  headRoll: number
  /** Index 0 is the left side, index 1 the right. */
  hipPitch: [number, number]
  hipAbduct: [number, number]
  knee: [number, number]
  armPitch: [number, number]
  armAbduct: [number, number]
  armYaw: [number, number]
  elbow: [number, number]
}

export function createPose(): Pose {
  return {
    hipY: 0.88,
    pelvisX: 0,
    pelvisZ: 0,
    pelvisPitch: 0,
    pelvisYaw: 0,
    pelvisRoll: 0,
    torsoPitch: 0,
    torsoYaw: 0,
    torsoRoll: 0,
    headPitch: 0,
    headYaw: 0,
    headRoll: 0,
    hipPitch: [0, 0],
    hipAbduct: [0, 0],
    knee: [0, 0],
    armPitch: [0, 0],
    armAbduct: [0, 0],
    armYaw: [0, 0],
    elbow: [0, 0],
  }
}

export type PoseInput = {
  /** Gait cycle position, 0..1. Advanced by the simulation, not by the clock. */
  phase: number
  /** Ground speed in metres per second. */
  speed: number
  behaviour: Behaviour
  /** Per-person 0..1 constant, used to de-phase every cycle in the crowd. */
  seed: number
  /** Seconds, for behaviours whose rhythm is independent of walking. */
  time: number
  /** Height of whatever the person is sitting on, metres above their feet. */
  seatHeight: number
  /** Where the person is looking, as a yaw offset from their facing. */
  lookYaw: number
  lookPitch: number
  /**
   * How hard a dancer is going, 0..1. Comes from `danceIntensityAt` times the
   * person's own temperament, so the energy gradients away from the speakers.
   */
  intensity: number
  /** 0..1 through the current beat, from the DJ's shared beat clock. */
  beatPhase: number
  /** Kick envelope: 1 at the beat, decaying to 0 before the next one. */
  punch: number
  /** True while the set is in a drop — hands go up and people jump. */
  drop: boolean
}

const TAU = Math.PI * 2

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

/**
 * Cheap band-limited noise from three incommensurate sines. Good enough for
 * head turns and weight shifts, and perhaps fifty times cheaper than simplex
 * noise — which matters when it runs a few thousand times a frame.
 */
function wave(t: number, seed: number): number {
  return (
    Math.sin(t * 0.73 + seed * 12.9) * 0.5 +
    Math.sin(t * 1.31 + seed * 31.7) * 0.3 +
    Math.sin(t * 2.17 + seed * 7.3) * 0.2
  )
}

/**
 * Thigh swing amplitude in radians. People take longer strides when they walk
 * faster rather than only moving their legs quicker, so amplitude rises with
 * speed; the cap is roughly the limit of a brisk walk before it becomes a jog.
 */
export function thighSwing(speed: number): number {
  return clamp(0.18 + 0.19 * speed, 0.16, 0.52)
}

/**
 * Gait cycles per second for a given speed, derived from the no-slip
 * condition. One cycle is two steps, each advancing 2 * legLength * sin(A).
 *
 * `legLength` must be HIP TO ANKLE (`PersonBody.legLength`), not hip height.
 * The swing arc is traced by the ankle; the foot below it contributes nothing,
 * and feeding in the hip height instead makes every step ~8% too long, which
 * shows up as the planted foot creeping forward through stance.
 *
 * Sanity check: a 1.65 m adult (legLength 0.815 m) at 1.35 m/s gets A = 0.436,
 * a step of 0.69 m and 0.98 cycles/s — 118 steps a minute, squarely in the
 * measured range for adult walking. A 1.15 m child gets about 1.4 cycles/s,
 * which is the quick trot children actually use to keep up.
 */
export function strideFrequency(speed: number, legLength: number): number {
  if (speed <= 0.01 || legLength <= 0.01) return 0
  const step = 2 * legLength * Math.sin(thighSwing(speed))
  return speed / (2 * step)
}

/**
 * Fraction of the gait cycle the foot is on the ground.
 *
 * Real walking is about 0.6, with the two legs overlapping for a fifth of the
 * cycle in double support. This model uses exactly 0.5 so the two legs tile
 * the cycle with no overlap, because the trailing foot in double support is
 * rolling onto the toe — and with no ankle joint to roll on, modelling that
 * overlap would mean one foot skidding. 0.5 is the value that makes the
 * no-slip stride frequency land on a realistic cadence (about 120 steps a
 * minute at 1.35 m/s); 0.6 forces either 147 steps a minute or a stride length
 * no one walks with.
 */
const STANCE_END = 0.5

/**
 * Thigh angle through the cycle, positive forward. 0 is heel strike.
 *
 * Stance is a LINEAR ramp from +amp to -amp, not a cosine. This matters twice
 * over: it is what the measured hip angle actually does (the reversal happens
 * in swing, not under load), and because the body travels at a constant speed,
 * only a linear ramp keeps the planted foot planted. A cosine stance leaves
 * the foot creeping ~0.18 m back and forth under the body — visible sliding,
 * even though the net step length is right.
 *
 * Swing is a cubic Hermite from -amp back to +amp whose end slopes match the
 * stance ramp, so there is no hitch at toe-off or at heel strike. It passes
 * through zero at mid-swing and lags before whipping through, which is what a
 * real swing leg does.
 */
function thighAngle(p: number, amp: number): number {
  if (p < STANCE_END) return amp * (1 - (2 * p) / STANCE_END)

  const t = (p - STANCE_END) / (1 - STANCE_END)
  const m = ((-2 * amp) / STANCE_END) * (1 - STANCE_END)
  const t2 = t * t
  const t3 = t2 * t
  return (
    (2 * t3 - 3 * t2 + 1) * -amp +
    (t3 - 2 * t2 + t) * m +
    (-2 * t3 + 3 * t2) * amp +
    (t3 - t2) * m
  )
}

/** Resets the pose to a relaxed standing figure before a behaviour edits it. */
function rest(out: Pose, body: PersonBody): void {
  out.hipY = body.hipJointY
  out.pelvisX = 0
  out.pelvisZ = 0
  out.pelvisPitch = 0
  out.pelvisYaw = 0
  out.pelvisRoll = 0
  out.torsoPitch = body.stoop
  out.torsoYaw = 0
  out.torsoRoll = 0
  out.headPitch = body.stoop * 0.55
  out.headYaw = 0
  out.headRoll = 0
  for (let s = 0; s < 2; s++) {
    out.hipPitch[s] = 0
    out.hipAbduct[s] = 0
    out.knee[s] = 0.04
    out.armPitch[s] = 0
    // Arms hang clear of the hips rather than clipping through them. A visible
    // gap of daylight between arm and torso is a large part of why a figure
    // reads as a person and not as a single mass.
    out.armAbduct[s] = 0.09
    out.armYaw[s] = 0
    out.elbow[s] = 0.14
  }
}

/** Breathing, as a micro-oscillation of the chest rather than a scale change. */
function breathe(out: Pose, input: PoseInput): void {
  const b = Math.sin(input.time * 1.3 + input.seed * TAU) * 0.012
  out.torsoPitch -= b
}

/**
 * Walk. Leg phase 0 is heel strike of the left foot; stance runs to about 0.6
 * of the cycle and swing fills the rest.
 */
function poseWalk(out: Pose, body: PersonBody, input: PoseInput): void {
  const amp = thighSwing(input.speed)
  const theta = input.phase * TAU

  let maxStance = 0
  for (let s = 0; s < 2; s++) {
    // The right leg is half a cycle behind the left.
    const p = s === 0 ? input.phase : (input.phase + 0.5) % 1

    let pitch = thighAngle(p, amp)

    // Knee: nearly straight through stance so the foot stays put, with a small
    // loading-response flex just after heel strike, then a big swing flex that
    // peaks at mid-swing to get the foot off the ground.
    let knee = 0.06
    if (p < 0.3) knee += 0.26 * Math.sin((Math.PI * p) / 0.3)
    if (p > STANCE_END) {
      knee += 1.18 * Math.sin((Math.PI * (p - STANCE_END)) / (1 - STANCE_END))
    }
    out.knee[s] = knee

    // Bending the knee under load would swing the planted ankle backwards, so
    // the hip extends to cancel it — which is exactly what a real hip does.
    // The leg is about half thigh and half shin, so half the flex does it.
    if (p < STANCE_END) {
      pitch += (knee - 0.06) * 0.5
      maxStance = Math.max(maxStance, Math.abs(pitch))
    }
    out.hipPitch[s] = pitch

    // A little abduction keeps the swinging leg from scuffing the stance leg.
    out.hipAbduct[s] = 0.025 + 0.03 * Math.max(0, Math.sin((p - STANCE_END) * 7.5))
  }

  // Hip height follows from the same geometry. With one foot down the hip sits
  // legLength * cos(thigh angle) above it, so it peaks over a vertical stance
  // leg; during double support both legs are splayed and the more splayed one
  // sets the floor, which is the bottom of the bob. The 0.6 factor is the share
  // of that geometric drop NOT absorbed by stance-knee flexion — leave it out
  // and the bob comes out about twice life size.
  const drop = (1 - Math.cos(maxStance)) * 0.6
  out.hipY = body.hipJointY * (1 - drop)

  // Pelvis drops on the swing side and counter-rotates against the shoulders.
  // That shoulder/hip counter-rotation is the single most legible cue that a
  // figure is walking rather than sliding.
  out.pelvisRoll = 0.055 * Math.sin(theta)
  out.pelvisYaw = 0.1 * Math.sin(theta)
  out.torsoYaw = -0.085 * Math.sin(theta)
  out.torsoRoll = -0.03 * Math.sin(theta)
  out.torsoPitch = body.stoop + 0.035 + input.speed * 0.028

  // Arms counter-swing: the left arm goes with the right leg.
  const armAmp = 0.1 + amp * 0.62
  for (let s = 0; s < 2; s++) {
    const swing = s === 0 ? -Math.cos(theta) : Math.cos(theta)
    out.armPitch[s] = armAmp * swing
    // The elbow folds on the forward swing and straightens on the back swing.
    out.elbow[s] = 0.18 + Math.max(0, swing) * (0.55 + amp)
    out.armAbduct[s] = 0.085 + 0.02 * Math.max(0, swing)
  }

  // The head stays level and forward while the shoulders rotate under it.
  out.headYaw = -out.torsoYaw * 0.8 + input.lookYaw
  out.headPitch = body.stoop * 0.6 + input.lookPitch - 0.02
  out.headRoll = -out.torsoRoll * 0.5
}

/**
 * Standing. Real people never stand symmetrically: they park their weight on
 * one leg, hold it for several seconds, then swap. The hip hikes over the
 * loaded leg and the shoulders tilt the other way — a contrapposto, and the
 * difference between a standing person and a post.
 */
function poseIdle(out: Pose, body: PersonBody, input: PoseInput): void {
  // tanh of a slow sine: holds near +1 or -1 and flips over about a second.
  const slow = Math.sin(input.time * 0.17 + input.seed * TAU)
  const shift = Math.tanh(slow * 3.2)
  const loaded = shift > 0 ? 1 : 0
  const free = 1 - loaded

  out.pelvisX = shift * body.hipWidth * 0.1
  out.pelvisRoll = -shift * 0.07
  out.torsoRoll = shift * 0.045
  out.torsoYaw = shift * 0.03
  out.headRoll = -shift * 0.03

  const weight = Math.abs(shift)
  out.knee[loaded] = 0.03
  out.knee[free] = 0.1 + weight * 0.18
  out.hipPitch[free] = -0.04 - weight * 0.1
  out.hipAbduct[free] = 0.05 + weight * 0.06
  out.hipAbduct[loaded] = 0.015
  // Hip height drops slightly as the free leg unloads.
  out.hipY = body.hipJointY - weight * 0.012

  out.armPitch[0] = -0.02 + wave(input.time * 0.4, input.seed) * 0.03
  out.armPitch[1] = -0.02 + wave(input.time * 0.4, input.seed + 3.1) * 0.03
  out.elbow[0] = 0.16 + shift * 0.05
  out.elbow[1] = 0.16 - shift * 0.05

  // Slow look-around, plus whatever the behaviour layer wants them watching.
  out.headYaw = wave(input.time * 0.24, input.seed * 4.7) * 0.5 + input.lookYaw
  out.headPitch =
    body.stoop * 0.6 + wave(input.time * 0.19, input.seed * 9.1) * 0.09 + input.lookPitch

  // Every nine seconds or so: a scratch, a hair adjustment, a hand to the hip.
  const gestureCycle = (input.time * 0.11 + input.seed) % 1
  if (gestureCycle < 0.16) {
    const g = Math.sin((Math.PI * gestureCycle) / 0.16)
    const side = input.seed < 0.5 ? 0 : 1
    out.armPitch[side] += g * 0.55
    out.elbow[side] += g * 1.7
    out.armAbduct[side] += g * 0.22
    out.headPitch -= g * 0.06
  }
}

/**
 * Standing and watching something — a parent at the edge of the play court, a
 * grandmother keeping an eye on a child on the swings.
 *
 * This used to be a figure leaning on the promenade railing with its forearms
 * on the rail. There is no railing at Veli Ground, so the lean has gone and
 * what is left is the real posture: planted, still, arms folded or hands on
 * the hips, head tracking whatever is being watched.
 */
function poseWatch(out: Pose, body: PersonBody, input: PoseInput): void {
  poseIdle(out, body, input)

  if (input.seed < 0.55) {
    // Arms folded across the chest: both elbows well up, forearms crossing in.
    for (let s = 0; s < 2; s++) {
      out.armPitch[s] = 0.42
      out.armAbduct[s] = 0.3
      out.armYaw[s] = s === 0 ? -0.55 : 0.55
      out.elbow[s] = 2.0
    }
    // The left forearm rides over the right, so lift that shoulder slightly.
    out.armPitch[0] += 0.12
  } else {
    // Hands on the hips: elbows winged out, forearms angled back and down.
    for (let s = 0; s < 2; s++) {
      out.armPitch[s] = -0.3
      out.armAbduct[s] = 0.62
      out.armYaw[s] = s === 0 ? 0.3 : -0.3
      out.elbow[s] = 1.5
    }
  }

  out.torsoPitch = body.stoop + 0.03
  // Watching is attentive: the head holds on the target and only drifts a
  // little, rather than idling's wide look-around.
  out.headYaw = input.lookYaw + wave(input.time * 0.21, input.seed * 2.3) * 0.16
  out.headPitch =
    body.stoop * 0.5 + input.lookPitch + wave(input.time * 0.26, input.seed) * 0.05
}

/** Phone held up at arm's length, head tipped towards it, free arm round a friend. */
function poseSelfie(out: Pose, body: PersonBody, input: PoseInput): void {
  poseIdle(out, body, input)
  const hand = input.seed < 0.5 ? 0 : 1
  const other = 1 - hand
  // Small drift, because nobody holds a phone perfectly still.
  const drift = Math.sin(input.time * 1.7 + input.seed * TAU) * 0.04

  out.armPitch[hand] = 1.48 + drift
  out.armAbduct[hand] = 0.42
  out.armYaw[hand] = hand === 0 ? 0.25 : -0.25
  out.elbow[hand] = 1.05

  out.armPitch[other] = 0.18
  out.armAbduct[other] = 0.52
  out.elbow[other] = 1.5

  out.torsoPitch = body.stoop + 0.04
  out.torsoYaw = hand === 0 ? 0.1 : -0.1
  out.headPitch = -0.1 + drift * 0.5
  out.headYaw = (hand === 0 ? 0.14 : -0.14) + drift
  out.headRoll = hand === 0 ? -0.1 : 0.1
}

/** Filming the fireworks or the lit tree: one arm straight up, head tipped back. */
function poseFilming(out: Pose, body: PersonBody, input: PoseInput): void {
  poseIdle(out, body, input)
  const hand = input.seed < 0.5 ? 0 : 1
  const sway = Math.sin(input.time * 0.8 + input.seed * TAU) * 0.07
  out.armPitch[hand] = 1.95 + sway
  out.armAbduct[hand] = 0.3
  out.elbow[hand] = 0.95
  out.armPitch[1 - hand] = 0.1
  out.elbow[1 - hand] = 0.35
  out.torsoPitch = body.stoop - 0.07
  out.headPitch = 0.34 + sway * 0.4 + input.lookPitch * 0.4
  out.headYaw = input.lookYaw * 0.5 + sway
}

/**
 * Sitting on the low sea-wall parapet or cross-legged on the slab. The knee
 * angle is solved so the shin actually reaches the ground from whatever height
 * the seat is — otherwise sitters float or sink.
 */
function poseSit(out: Pose, body: PersonBody, input: PoseInput): void {
  const seat = clamp(input.seatHeight, 0.16, body.hipJointY * 0.7)
  out.hipY = seat

  if (seat < 0.26) {
    // Cross-legged on the ground: thighs out to the sides, shins tucked in.
    for (let s = 0; s < 2; s++) {
      out.hipPitch[s] = 1.42
      out.hipAbduct[s] = 0.62
      out.knee[s] = 2.3
    }
    out.torsoPitch = body.stoop + 0.12
  } else {
    // On a parapet: thighs roughly level, shins splayed forward to the ground.
    // cos(shin angle from vertical) = seat / shinLength gives the reach.
    const reach = clamp(seat / body.shinLength, -1, 1)
    const shinWorld = Math.acos(reach)
    const thigh = 1.46
    for (let s = 0; s < 2; s++) {
      out.hipPitch[s] = thigh + (s === 0 ? 0.03 : -0.03)
      out.hipAbduct[s] = 0.1 + input.seed * 0.12
      out.knee[s] = thigh - shinWorld
    }
    out.torsoPitch = body.stoop + 0.06
  }

  // Hands resting beside the hips, with a slow sway and the odd shift.
  const sway = Math.sin(input.time * 0.33 + input.seed * TAU)
  out.torsoRoll = sway * 0.035
  out.pelvisRoll = -sway * 0.02
  for (let s = 0; s < 2; s++) {
    out.armPitch[s] = -0.3
    out.armAbduct[s] = 0.3
    out.elbow[s] = 0.2
  }
  out.headYaw = wave(input.time * 0.22, input.seed * 5.3) * 0.45 + input.lookYaw
  out.headPitch = wave(input.time * 0.17, input.seed * 2.7) * 0.08 + input.lookPitch
  breathe(out, input)
}

/** The adult underneath a shoulder ride: arms up, holding the child's shins. */
function poseShoulderRide(out: Pose, body: PersonBody, input: PoseInput): void {
  if (input.speed > 0.15) {
    poseWalk(out, body, input)
  } else {
    poseIdle(out, body, input)
  }
  // Both hands up and out, gripping the ankles over the shoulders.
  for (let s = 0; s < 2; s++) {
    out.armPitch[s] = 1.25
    out.armAbduct[s] = 0.62
    out.elbow[s] = 1.95
    out.armYaw[s] = s === 0 ? 0.2 : -0.2
  }
  // Carrying twenty kilos on your neck shortens the stride and straightens you.
  out.torsoPitch = body.stoop + 0.02
  out.headPitch = -0.05
  out.headYaw = 0
}

/** The child on top: legs straddling the neck, hands on the adult's head. */
function poseCarried(out: Pose, body: PersonBody, input: PoseInput): void {
  rest(out, body)
  out.hipY = body.hipJointY
  for (let s = 0; s < 2; s++) {
    out.hipPitch[s] = 0.55
    out.hipAbduct[s] = 0.78
    out.knee[s] = 1.5
  }
  const wiggle = Math.sin(input.time * 1.4 + input.seed * TAU)
  out.torsoPitch = -0.06
  out.torsoRoll = wiggle * 0.05
  for (let s = 0; s < 2; s++) {
    out.armPitch[s] = -0.15 + wiggle * 0.1
    out.armAbduct[s] = 0.55
    out.elbow[s] = 1.1
  }
  // Children up there are always pointing at something.
  const point = (input.time * 0.13 + input.seed) % 1
  if (point < 0.22) {
    const g = Math.sin((Math.PI * point) / 0.22)
    const side = input.seed < 0.5 ? 0 : 1
    out.armPitch[side] = -0.15 + g * 1.9
    out.elbow[side] = 1.1 - g * 1.0
    out.headYaw = g * (side === 0 ? 0.35 : -0.35)
  } else {
    out.headYaw = wave(input.time * 0.3, input.seed) * 0.4
  }
  out.headPitch = 0.1 + input.lookPitch * 0.6
}

/** Eating at a stall: hand to mouth on a slow loop, with a chewing nod. */
function poseEat(out: Pose, body: PersonBody, input: PoseInput): void {
  poseIdle(out, body, input)
  const hand = input.seed < 0.5 ? 0 : 1
  const bite = (Math.sin(input.time * 1.35 + input.seed * TAU) + 1) * 0.5
  out.armPitch[hand] = 0.65 + bite * 0.95
  out.elbow[hand] = 1.15 + bite * 1.25
  out.armAbduct[hand] = 0.2
  // Other hand holds the paper cone at waist height.
  out.armPitch[1 - hand] = 0.45
  out.elbow[1 - hand] = 1.5
  out.armAbduct[1 - hand] = 0.14
  out.torsoPitch = body.stoop + 0.07
  // Chewing, at roughly 1.4 Hz, which is what jaws actually do.
  out.headPitch = -0.12 + Math.sin(input.time * 8.6) * 0.016 + bite * 0.04
  out.headYaw = input.lookYaw * 0.6
}

/** Haggling at a stall: leaning in, both hands working, head shaking "no". */
function poseBargain(out: Pose, body: PersonBody, input: PoseInput): void {
  poseIdle(out, body, input)
  const beat = input.time * 2.3 + input.seed * TAU
  out.torsoPitch = body.stoop + 0.16
  out.pelvisZ = -0.04
  out.armPitch[0] = 0.72 + Math.sin(beat) * 0.3
  out.armPitch[1] = 0.72 + Math.sin(beat + 2.1) * 0.3
  out.elbow[0] = 1.55 + Math.sin(beat + 0.7) * 0.4
  out.elbow[1] = 1.55 + Math.sin(beat + 2.6) * 0.4
  out.armAbduct[0] = 0.3
  out.armAbduct[1] = 0.3
  // The Kerala head wobble — sideways, not a shake.
  out.headRoll = Math.sin(beat * 0.8) * 0.13
  out.headYaw = Math.sin(beat * 0.55) * 0.14 + input.lookYaw * 0.5
  out.headPitch = -0.06
}

/** Waving a sparkler: a wide arc traced out at arm's length. */
function poseSparkler(out: Pose, body: PersonBody, input: PoseInput): void {
  poseIdle(out, body, input)
  const hand = input.seed < 0.5 ? 0 : 1
  const t = input.time * 2.4 + input.seed * TAU
  // Two different frequencies, so the tip traces a figure rather than a line.
  out.armPitch[hand] = 0.95 + Math.sin(t) * 0.55
  out.armAbduct[hand] = 0.85 + Math.sin(t * 0.62 + 1.2) * 0.45
  out.armYaw[hand] = (hand === 0 ? 0.2 : -0.2) + Math.sin(t * 0.8) * 0.2
  out.elbow[hand] = 0.35 + Math.max(0, Math.sin(t + 0.5)) * 0.3
  out.armPitch[1 - hand] = 0.08
  out.elbow[1 - hand] = 0.3
  // Watching the sparkler, not the camera.
  out.headYaw = (hand === 0 ? 0.3 : -0.3) + Math.sin(t * 0.62) * 0.12
  out.headPitch = 0.14 + Math.sin(t) * 0.07
  out.torsoYaw = (hand === 0 ? 0.08 : -0.08) * 1
  out.torsoPitch = body.stoop - 0.03
}

/** Standing in a circle talking: nods, gestures, turning to whoever is talking. */
function poseChat(out: Pose, body: PersonBody, input: PoseInput): void {
  poseIdle(out, body, input)
  // Who is speaking rotates slowly around the group; a listener nods.
  const turn = (input.time * 0.09 + input.seed) % 1
  const speaking = turn < 0.3
  if (speaking) {
    const g = Math.sin((Math.PI * turn) / 0.3)
    const beat = input.time * 2.9 + input.seed * TAU
    out.armPitch[0] += g * (0.45 + Math.sin(beat) * 0.2)
    out.armPitch[1] += g * (0.4 + Math.sin(beat + 1.8) * 0.2)
    out.elbow[0] += g * (1.2 + Math.sin(beat + 0.6) * 0.3)
    out.elbow[1] += g * (1.15 + Math.sin(beat + 2.4) * 0.3)
    out.armAbduct[0] += g * 0.18
    out.armAbduct[1] += g * 0.18
    out.headRoll += Math.sin(beat * 0.5) * 0.08 * g
  } else {
    // Listening: a slow nod and a laugh every so often.
    out.headPitch += Math.sin(input.time * 1.1 + input.seed * TAU) * 0.055
    const laugh = (input.time * 0.07 + input.seed * 1.7) % 1
    if (laugh < 0.08) {
      const g = Math.sin((Math.PI * laugh) / 0.08)
      out.torsoPitch -= g * 0.1
      out.headPitch += g * 0.18
      out.headRoll += g * 0.07
    }
  }
  out.headYaw = input.lookYaw + wave(input.time * 0.4, input.seed * 6.1) * 0.14
}

/**
 * Dancing in front of the DJ.
 *
 * THE BOUNCE IS A REAL SQUAT, not a translation. The hips drop by `dip` and the
 * knee angle is solved so the ankles stay exactly where they were — same
 * principle as the walk. If you instead slide the whole body down, the feet
 * sink through the ground and the crowd looks like it is on a lift.
 *
 * Solving it: with the hip directly over the ankle, the thigh swings forward by
 * a and the shin back by b, and the ankle only stays put if
 * thigh*sin(a) = shin*sin(b). Substituting that into the vertical closure
 * gives a = sqrt(2 * dip * shin / (thigh * (thigh + shin))) for small dips,
 * which is accurate to a millimetre over the range a dancer actually uses.
 *
 * People land ON the kick, so the lowest point of the bounce is at beatPhase 0
 * and they rise through the beat — which is what `punch` already describes.
 */
function poseDance(out: Pose, body: PersonBody, input: PoseInput): void {
  const power = clamp(input.intensity, 0, 1)
  const beat = input.beatPhase
  const punch = input.punch

  // Four temperaments, picked by seed and gated by how near the decks they are.
  // Everyone at the barricade has their hands up; the back sways and films.
  const roll = (input.seed * 7.13) % 1
  const handsUp = power > 0.55 ? roll < 0.52 : roll < 0.18
  const pump = !handsUp && (power > 0.5 ? roll < 0.78 : roll < 0.45)
  const jumper = power > 0.62 && roll > 0.74

  /* ---- bounce ---------------------------------------------------------- */
  let dip = punch * (0.045 + 0.085 * power)
  let lift = 0
  if (jumper && input.drop) {
    // A ballistic hop that leaves and lands exactly on the beat.
    lift = 0.16 * power * 4 * beat * (1 - beat)
    dip *= 0.3
  }

  const a = body.thighLength
  const b = body.shinLength
  const alpha = Math.sqrt(Math.max(0, (2 * dip * b) / (a * (a + b))))
  const beta = (a * alpha) / b

  out.hipY = body.hipJointY - dip + lift
  for (let s = 0; s < 2; s++) {
    out.hipPitch[s] = alpha + lift * 1.6
    // Knees tuck up in the air; on the ground the flex is whatever the squat needs.
    out.knee[s] = alpha + beta + lift * 3.2 + 0.05
    out.hipAbduct[s] = 0.06 + power * 0.07
  }

  /* ---- weight shift, two beats to a side ------------------------------- */
  // Half the beat rate, so the sway lands on the bar rather than fighting it.
  const sway = Math.sin((input.beatPhase + (input.seed * 4) % 2) * Math.PI)
  out.pelvisX = sway * body.hipWidth * 0.1 * power
  out.pelvisRoll = -sway * 0.05 * power
  out.torsoRoll = sway * 0.055 * power
  out.torsoYaw = sway * 0.08 * power
  out.torsoPitch = body.stoop + 0.04 + punch * 0.06

  /* ---- arms ------------------------------------------------------------ */
  // armPitch is measured from hanging-down, so PI is straight overhead. 2.85
  // stops just short of vertical, which is where a raised arm actually sits.
  if (handsUp) {
    const wave = Math.sin(beat * TAU + input.seed * TAU) * 0.22
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? 1 : -1
      out.armPitch[s] = 2.5 + power * 0.35 + punch * 0.12
      // Splayed into a V, and swaying together side to side.
      out.armAbduct[s] = 0.26 + power * 0.16 + side * wave
      out.armYaw[s] = side * (0.12 + wave * 0.5)
      out.elbow[s] = 0.18 + (1 - power) * 0.5
    }
  } else if (pump) {
    // One fist punching the air on every beat, the other arm loose.
    const hand = input.seed < 0.5 ? 0 : 1
    const side = hand === 0 ? 1 : -1
    out.armPitch[hand] = 1.5 + punch * (1.0 + power * 0.3)
    out.armAbduct[hand] = 0.3 + punch * 0.12
    out.armYaw[hand] = side * 0.2
    out.elbow[hand] = 1.35 - punch * 1.1
    out.armPitch[1 - hand] = 0.25 + sway * 0.2
    out.armAbduct[1 - hand] = 0.22
    out.elbow[1 - hand] = 0.95 + sway * 0.25
  } else {
    // Swaying: forearms up at chest height, moving with the weight shift.
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? 1 : -1
      out.armPitch[s] = 0.5 + power * 0.35 + punch * 0.18
      out.armAbduct[s] = 0.34 + side * sway * 0.18
      out.armYaw[s] = side * 0.25
      out.elbow[s] = 1.5 + side * sway * 0.3
    }
  }

  /* ---- head ------------------------------------------------------------ */
  // Nodding on the kick, plus the Kerala sideways wobble on the off-beat.
  out.headPitch = -0.06 - punch * 0.16 + input.lookPitch * 0.4
  out.headRoll = sway * 0.1
  out.headYaw = input.lookYaw * 0.3 + sway * 0.12
}

/**
 * Fills `out` with the pose for one person this frame. Safe to call at any
 * rate: it reads only `input`, so skipping frames for distant people costs
 * nothing but staleness.
 */
export function poseBody(out: Pose, body: PersonBody, input: PoseInput): void {
  rest(out, body)

  switch (input.behaviour) {
    case 'walk':
      poseWalk(out, body, input)
      break
    case 'watch':
      poseWatch(out, body, input)
      break
    case 'selfie':
      poseSelfie(out, body, input)
      break
    case 'filming':
      poseFilming(out, body, input)
      break
    case 'sit':
      poseSit(out, body, input)
      return
    case 'shoulderRide':
      poseShoulderRide(out, body, input)
      break
    case 'carried':
      poseCarried(out, body, input)
      return
    case 'eat':
      poseEat(out, body, input)
      break
    case 'bargain':
      poseBargain(out, body, input)
      break
    case 'sparkler':
      poseSparkler(out, body, input)
      break
    case 'chat':
      poseChat(out, body, input)
      break
    case 'dance':
      poseDance(out, body, input)
      // No breathing pass: nobody sees a 12 mm chest rise on a figure that is
      // bouncing 10 cm, and it costs a sine per dancer per frame.
      return
    default:
      poseIdle(out, body, input)
  }

  breathe(out, input)
}

/** Behaviours that keep a person rooted to the spot. */
export function isStationary(behaviour: Behaviour): boolean {
  return behaviour !== 'walk' && behaviour !== 'shoulderRide'
}

/** Behaviours that need the beat clock and the dance-floor intensity field. */
export function needsBeat(behaviour: Behaviour): boolean {
  return behaviour === 'dance'
}
