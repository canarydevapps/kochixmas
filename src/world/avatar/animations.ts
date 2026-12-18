/**
 * Procedural avatar animation.
 *
 * This file is the FACADE. The work lives in ./body:
 *   body/pose.ts      the pose vector and blending
 *   body/skeleton.ts  segment lengths, the joint graph, pose -> Euler
 *   body/gait.ts      the speed-driven gait and the leg solver
 *   body/stance.ts    standing and the emotes
 *
 * What is here is the state machine the controller talks to, and re-exports of
 * everything callers used to import from this module.
 *
 * THE IMPORTANT PROPERTY: `walk` and `jog` are not different animations. Both
 * evaluate `gaitPose` against the same gait state, so at any given speed they
 * produce the IDENTICAL pose and crossfading between them is a no-op. What
 * changes as you speed up — stride, cadence, duty factor, lean, arm swing — is
 * read continuously off speed, which is why there is no pop anywhere on the
 * ramp from a stroll to a sprint. The states are kept only because the network
 * protocol and the footstep audio already speak them.
 */

export type { AvatarPose, PoseKey } from './body/pose'
export { POSE_KEYS, blendPose, copyPose, createPose, smoothstep } from './body/pose'
export {
  ANKLE_HEIGHT,
  BASE_HEIGHT,
  HIP_HEIGHT,
  LEG_LENGTH,
  SHIN_LENGTH,
  SHOULDER_HEIGHT,
  THIGH_LENGTH,
} from './body/skeleton'
export type { JointName, JointMap } from './body/skeleton'
export {
  GAIT_PARAM_DAMP,
  solveFeet,
  GAIT_START_PHASE,
  JOG_SPEED,
  RUN_SPEED,
  SPRINT_SPEED,
  WALK_SPEED,
  cadenceFor,
  createGaitRig,
  flightProgress,
  gaitParamsFor,
  gaitPose,
  pinnedSolePoint,
  resetGaitRig,
  strideLengthFor,
  updateGaitRig,
} from './body/gait'
export type { FootPlant, GaitParams, GaitRig } from './body/gait'
export { applyTurnLean, cheerPose, dancePose, standPose, wavePose } from './body/stance'

import {
  JOG_SPEED,
  WALK_SPEED,
  createGaitRig,
  gaitPose,
  resetGaitRig,
  solveFeet,
  updateGaitRig,
} from './body/gait'
import type { GaitRig } from './body/gait'
import { applyTurnLean, cheerPose, dancePose, standPose, wavePose } from './body/stance'
import { blendPose, createPose, smoothstep } from './body/pose'
import type { AvatarPose } from './body/pose'

export type AvatarAnimState = 'idle' | 'walk' | 'jog' | 'wave' | 'dance' | 'cheer'

/** Emotes are the states a player can trigger; movement states are automatic. */
export type AvatarEmote = Extract<AvatarAnimState, 'wave' | 'dance' | 'cheer'>

/** Crossfade length between animation states. */
export const BLEND_TIME = 0.25

/**
 * Standing about, for callers that only have a clock.
 *
 * The real stand needs the gait state, because that is what knows where the
 * feet were parked. This shim stands on a rig that has never taken a step, so
 * its feet are under the body — right for a preview or a mannequin, and not
 * what the player uses.
 */
const restRig: GaitRig = createGaitRig(0)
export function idlePose(time: number, out: AvatarPose): AvatarPose {
  return standPose(restRig, time, out)
}

/** Evaluate one state into `out`. */
export function evaluatePose(
  state: AvatarAnimState,
  rig: GaitRig,
  time: number,
  out: AvatarPose,
): AvatarPose {
  switch (state) {
    // Identical on purpose — see the note at the top of the file.
    case 'walk':
    case 'jog':
      return gaitPose(rig, time, out)
    case 'wave':
      return wavePose(rig, time, out)
    case 'dance':
      return dancePose(rig, time, out)
    case 'cheer':
      return cheerPose(rig, time, out)
    case 'idle':
      return standPose(rig, time, out)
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
  /**
   * The gait solver. Its phase is never reset on a state change, so the legs
   * keep their rhythm across walk -> jog -> walk.
   *
   * Also where the frame's FOOT PLANTS come out:
   * `gait.plants[0 .. gait.plantCount - 1]` after each `updateAnimator`. They
   * are the one true account of when a foot hit the ground — do not re-derive
   * the cadence from the speed to get it.
   */
  gait: GaitRig
  /** Latest blended result; the body reads this. */
  pose: AvatarPose
  /** Body facing as last seen, radians, or NaN if nobody has said. */
  bodyYaw: number
  /** Radians per second, smoothed. Drives the lean into a corner. */
  turnRate: number
  /** Scratch poses, so the per-frame update allocates nothing. Internal. */
  scratch: [AvatarPose, AvatarPose]
}

const isGait = (state: AvatarAnimState): boolean => state === 'walk' || state === 'jog'

/**
 * How long a particular transition should take. Settling out of a stride has to
 * carry the trailing foot up level with the other one, so it gets a little
 * longer — at 0.25 s that read as a snap rather than as a last step.
 */
export function blendTimeFor(from: AvatarAnimState, to: AvatarAnimState): number {
  // Between walk and jog there is nothing to fade: the two poses are equal.
  if (isGait(from) && isGait(to)) return 0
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
    bodyYaw: Number.NaN,
    turnRate: 0,
    scratch: [createPose(), createPose()],
  }
}

/** Signed shortest way round from `from` to `to`. */
function shortestAngle(from: number, to: number): number {
  const tau = Math.PI * 2
  let delta = (to - from) % tau
  if (delta > Math.PI) delta -= tau
  if (delta < -Math.PI) delta += tau
  return delta
}

/**
 * Step the animator one frame and return its pose.
 *
 * Both the outgoing and the incoming state are evaluated LIVE every frame
 * rather than fading from a frozen snapshot: a snapshot would freeze the legs
 * mid-stride for the length of the fade, which is exactly the skating this is
 * all trying to avoid.
 *
 * `bodyYaw` is optional and everything works without it. Pass the avatar's
 * facing and three things improve: a planted foot stays put in the WORLD while
 * the body turns over it (instead of only in the body's own frame), turning
 * costs STEPS instead of dragging the feet round, and the body leans into
 * corners. Measured, that is 0.37 m/s of foot slide during a hard turn without
 * it and 0.05 m/s with it.
 *
 * `bodyX` and `bodyZ` are optional too, and only affect the foot-plant events:
 * pass them and `animator.gait.plants` carry WORLD positions rather than
 * positions relative to the body. See `FootPlant` in body/gait.ts.
 */
export function updateAnimator(
  animator: AvatarAnimator,
  state: AvatarAnimState,
  speed: number,
  dt: number,
  time: number,
  blendTime?: number,
  bodyYaw?: number,
  bodyX?: number,
  bodyZ?: number,
): AvatarPose {
  if (state !== animator.state) {
    const steppingOff = isGait(state) && !isGait(animator.state)
    animator.previous = animator.state
    animator.state = state
    animator.blend = 0
    animator.blendDuration = blendTime ?? blendTimeFor(animator.previous, state)
    if (steppingOff) resetGaitRig(animator.gait, speed)
  }

  let turnRate = 0
  if (bodyYaw !== undefined && Number.isFinite(bodyYaw)) {
    if (Number.isFinite(animator.bodyYaw) && dt > 0) {
      turnRate = shortestAngle(animator.bodyYaw, bodyYaw) / dt
    }
    animator.bodyYaw = bodyYaw
  }
  // Heavy smoothing: the raw per-frame delta is noisy enough to make the lean
  // flicker, and a lean is a slow thing anyway.
  animator.turnRate += (turnRate - animator.turnRate) * (1 - Math.exp(-6 * dt))

  updateGaitRig(animator.gait, speed, dt, bodyYaw, bodyX, bodyZ)

  if (animator.blend < 1 && animator.blendDuration > 0) {
    animator.blend = Math.min(1, animator.blend + dt / animator.blendDuration)
  } else {
    animator.blend = 1
  }

  let pose: AvatarPose
  if (animator.blend >= 1 || animator.previous === animator.state) {
    animator.previous = animator.state
    pose = evaluatePose(animator.state, animator.gait, time, animator.pose)
  } else {
    const [from, to] = animator.scratch
    evaluatePose(animator.previous, animator.gait, time, from)
    evaluatePose(animator.state, animator.gait, time, to)
    pose = blendPose(from, to, smoothstep(animator.blend), animator.pose)
    // Then put the legs back.
    //
    // Interpolating between two correct IK solutions does not give a correct
    // one: blend a stand with a stride half and half and you get a leg that
    // reaches neither foot, which is a foot sliding for the length of the
    // crossfade. Both poses were solved against the SAME pinned feet, so the
    // fix is simply to re-solve once for the blended pelvis — the feet are
    // where they always were, and only the body above them was ever in doubt.
    // Measured: this is the difference between 14.6 m/s and 0.03 m/s of slide
    // on a dance-to-walk transition.
    solveFeet(animator.gait, pose.hipsOffsetY, pose, pose.hipsOffsetX)
  }

  // Applied last, and to the upper body only: the legs have already been solved
  // against this pelvis, and re-posing the pelvis would move a planted foot.
  if (animator.turnRate !== 0) applyTurnLean(pose, animator.turnRate, speed)
  return pose
}

/**
 * Pick the movement state for a ground speed. Kept so the controller, the
 * network protocol and any remote rig classify speeds identically — the body
 * itself does not care, because walk and jog are the same pose.
 */
export function movementStateFor(speed: number, running: boolean): AvatarAnimState {
  if (speed < 0.12) return 'idle'
  if (running || speed > (WALK_SPEED + JOG_SPEED) * 0.5) return 'jog'
  return 'walk'
}
