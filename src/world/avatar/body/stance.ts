/**
 * Standing and the emotes.
 *
 * Every pose in here puts its feet down through `solveFeet`, the same solver
 * the gait uses, against the same pinned contact state. That is deliberate: a
 * pose cannot move a foot even if it wanted to, so the crossfade from a stride
 * into a stand — or into a dance, mid-stride — can never drag one. The poses
 * only get to choose the pelvis, how low the hips sit, and everything above
 * the waist.
 *
 * Nothing here is random and nothing reads a clock of its own: `time` comes in
 * as a parameter so the same (state, time) always gives the same pose.
 */

import { solveFeet } from './gait'
import type { GaitRig } from './gait'
import { clamp } from './pose'
import type { AvatarPose } from './pose'

const TAU = Math.PI * 2

/**
 * Cheap band-limited noise from three incommensurate sines. Enough for idle
 * head turns and weight shifts, and it never visibly repeats.
 */
function wave(t: number, seed: number): number {
  return (
    Math.sin(t * 0.73 + seed * 12.9) * 0.5 +
    Math.sin(t * 1.31 + seed * 31.7) * 0.3 +
    Math.sin(t * 2.17 + seed * 7.3) * 0.2
  )
}

/** Relaxed arms, so every pose that does not care about the arms still has
 *  plausible ones. */
function relaxArms(out: AvatarPose, bend: number, abduct: number): void {
  out.leftArmPitch = -0.02
  out.leftArmRoll = abduct
  out.leftArmYaw = 0.02
  out.leftForearmPitch = bend
  out.leftForearmRoll = 0.06
  out.leftHandPitch = 0.1
  out.leftHandRoll = 0.1
  out.leftClaviclePitch = 0
  out.leftClavicleYaw = 0

  out.rightArmPitch = -0.02
  out.rightArmRoll = abduct
  out.rightArmYaw = -0.02
  out.rightForearmPitch = bend
  out.rightForearmRoll = 0.06
  out.rightHandPitch = 0.1
  out.rightHandRoll = 0.1
  out.rightClaviclePitch = 0
  out.rightClavicleYaw = 0
}

/**
 * Standing about: breathing, a slow weight shift from one hip to the other, and
 * the head drifting around the view. The feet are wherever the gait parked
 * them, flat on the ground.
 */
export function standPose(rig: GaitRig, time: number, out: AvatarPose): AvatarPose {
  // ~0.23 Hz breathing plus two slower, incommensurate sways.
  const breathe = Math.sin(time * 1.45)
  const sway = Math.sin(time * 0.62)
  const drift = wave(time * 0.5, 3.1)

  out.hipsPitch = 0.01
  out.hipsRoll = 0.04 * sway
  out.hipsYaw = 0.03 * drift

  // Knees softly unlocked. `solveFeet` will drop the hips further if the feet
  // are not quite together, which is what gives a parked stance its slight
  // asymmetry instead of a mannequin's perfect one.
  solveFeet(rig, -0.012 - 0.01 * Math.abs(sway) + 0.006 * breathe, out)

  out.spinePitch = 0.012 + 0.008 * breathe
  out.spineRoll = -0.025 * sway
  out.spineYaw = -0.02 * drift

  out.torsoPitch = 0.02 + 0.014 * breathe
  out.torsoRoll = -0.02 * sway
  out.torsoYaw = 0.035 * drift

  out.neckPitch = -0.02 - 0.01 * breathe
  out.neckRoll = 0.012 * sway
  out.neckYaw = 0.04 * wave(time * 0.33, 7.7)
  out.headPitch = -0.015 - 0.008 * breathe
  out.headRoll = 0.015 * sway
  out.headYaw = 0.09 * wave(time * 0.31, 1.4) - 0.02 * drift

  relaxArms(out, 0.22 + 0.03 * breathe, 0.1 + 0.012 * breathe)
  out.leftArmPitch = -0.02 + 0.03 * sway
  out.rightArmPitch = -0.02 - 0.03 * sway
  out.leftClaviclePitch = 0.01 * breathe
  out.rightClaviclePitch = 0.01 * breathe

  out.hairPitch = 0.06 + 0.02 * breathe
  out.hairYaw = 0.05 * drift
  out.hemPitch = -0.02
  out.hemRoll = 0.02 * sway

  return out
}

/** A big, unmistakable wave with the right arm. The rest of the body keeps
 *  standing, with a shoulder turned toward whoever is being waved at. */
export function wavePose(rig: GaitRig, time: number, out: AvatarPose): AvatarPose {
  standPose(rig, time, out)

  const w = Math.sin(time * 7.2)
  out.rightClaviclePitch = 0.12
  out.rightClavicleYaw = 0.08
  out.rightArmPitch = 0.1
  out.rightArmRoll = 1.98 + 0.07 * w
  out.rightArmYaw = 0.14
  out.rightForearmPitch = 0.28
  out.rightForearmRoll = 0.42 + 0.55 * w
  out.rightHandPitch = 0.05
  out.rightHandRoll = 0.2 * w

  out.torsoYaw += 0.09
  out.torsoRoll += 0.04
  out.headYaw = 0.12
  out.headPitch = -0.05
  return out
}

/**
 * 120 bpm bounce — the New Year party tempo. The knees compress twice a beat,
 * which the leg solver turns into a dip because the feet cannot move.
 */
export function dancePose(rig: GaitRig, time: number, out: AvatarPose): AvatarPose {
  const beat = time * TAU * 2
  const s = Math.sin(beat)
  const c = Math.cos(beat)
  const dip = 0.5 - 0.5 * Math.cos(beat * 2)

  out.hipsPitch = 0.04 * c
  out.hipsRoll = 0.14 * s
  out.hipsYaw = 0.14 * c
  solveFeet(rig, -0.06 - 0.12 * dip, out)

  out.spinePitch = 0.03 - 0.03 * c
  out.spineRoll = -0.06 * s
  out.spineYaw = 0.1 * Math.sin(beat * 0.5)

  out.torsoPitch = 0.05 - 0.05 * c
  out.torsoRoll = -0.09 * s
  out.torsoYaw = 0.14 * Math.sin(beat * 0.5)

  out.neckPitch = -0.04 + 0.04 * c
  out.neckRoll = 0.04 * s
  out.neckYaw = 0.08 * s
  out.headPitch = -0.05 + 0.05 * c
  out.headRoll = 0.05 * s
  out.headYaw = 0.12 * s

  out.leftClaviclePitch = 0.12 + 0.06 * c
  out.leftClavicleYaw = 0.05 * c
  out.leftArmPitch = -0.2 + 0.25 * c
  out.leftArmRoll = 1.32 + 0.4 * s
  out.leftArmYaw = 0.12
  out.leftForearmPitch = 0.95
  out.leftForearmRoll = 0.3 * s
  out.leftHandPitch = 0.1 + 0.2 * s
  out.leftHandRoll = 0.15

  out.rightClaviclePitch = 0.12 - 0.06 * c
  out.rightClavicleYaw = -0.05 * c
  out.rightArmPitch = -0.2 - 0.25 * c
  out.rightArmRoll = 1.32 - 0.4 * s
  out.rightArmYaw = -0.12
  out.rightForearmPitch = 0.95
  out.rightForearmRoll = -0.3 * s
  out.rightHandPitch = 0.1 - 0.2 * s
  out.rightHandRoll = 0.15

  out.hairPitch = 0.1 + 0.3 * dip
  out.hairYaw = 0.22 * s
  out.hemPitch = -0.05 - 0.14 * dip
  out.hemRoll = 0.12 * s
  return out
}

/** Both arms up, bouncing on the spot, head tipped back at the fireworks. */
export function cheerPose(rig: GaitRig, time: number, out: AvatarPose): AvatarPose {
  const hop = time * TAU * 1.6
  const s = Math.sin(hop)
  const shake = Math.sin(time * 9.5)
  const crouch = 0.5 - 0.5 * Math.cos(hop)

  out.hipsPitch = -0.02
  out.hipsRoll = 0.03 * s
  out.hipsYaw = 0.02 * s
  solveFeet(rig, -0.03 - 0.16 * crouch, out)

  out.spinePitch = -0.05 - 0.02 * crouch
  out.spineRoll = 0.015 * s
  out.spineYaw = 0.03 * s

  out.torsoPitch = -0.1 - 0.04 * crouch
  out.torsoRoll = 0.02 * s
  out.torsoYaw = 0.04 * s

  // Looking up — there are fireworks over the water.
  out.neckPitch = -0.16
  out.neckRoll = 0.02 * s
  out.neckYaw = 0.04 * s
  out.headPitch = -0.2
  out.headRoll = 0.02 * s
  out.headYaw = 0.06 * s

  const lift = 2.58 + 0.1 * shake
  out.leftClaviclePitch = 0.22
  out.leftClavicleYaw = 0.04
  out.leftArmPitch = -0.1
  out.leftArmRoll = lift
  out.leftArmYaw = 0.14
  out.leftForearmPitch = 0.14
  out.leftForearmRoll = 0.1 * shake
  out.leftHandPitch = -0.15
  out.leftHandRoll = 0.1

  out.rightClaviclePitch = 0.22
  out.rightClavicleYaw = -0.04
  out.rightArmPitch = -0.1
  out.rightArmRoll = lift
  out.rightArmYaw = -0.14
  out.rightForearmPitch = 0.14
  out.rightForearmRoll = -0.1 * shake
  out.rightHandPitch = -0.15
  out.rightHandRoll = 0.1

  out.hairPitch = 0.05 + 0.35 * crouch
  out.hairYaw = 0.1 * s
  out.hemPitch = -0.03 - 0.1 * crouch
  out.hemRoll = 0.04 * s
  return out
}

/**
 * Turning lean, applied ON TOP of a finished pose.
 *
 * Banking into a corner is upper body only: the pelvis is left alone because
 * the legs were already solved against it, and re-solving them would mean the
 * planted foot had to move. Chest, neck, head and the outside arm carry it,
 * which is where you feel it on a real body anyway.
 *
 * `turnRate` is radians per second, positive turning to the avatar's left.
 */
export function applyTurnLean(out: AvatarPose, turnRate: number, speed: number): void {
  // A fast turn at walking pace is a glance; the same turn at a sprint is a
  // whole-body bank, so the lean scales with both.
  const bank = clamp(turnRate, -2.5, 2.5) * clamp(speed / 4, 0.06, 1) * 0.3
  if (bank === 0) return
  out.torsoRoll += bank
  out.spineRoll += bank * 0.5
  out.neckRoll -= bank * 0.35
  out.headRoll -= bank * 0.3
  out.torsoYaw -= bank * 0.4
  out.headYaw += bank * 0.8
  // Outside arm swings a little wider, inside arm tucks in.
  out.leftArmRoll += bank * 0.5
  out.rightArmRoll -= bank * 0.5
}
