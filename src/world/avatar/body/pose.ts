/**
 * The pose vector: every joint channel the player body can be driven through.
 *
 * One flat `Record<PoseKey, number>` rather than nested objects, because the
 * whole animation system blends poses channel-by-channel and allocates nothing
 * per frame. Adding a channel here automatically widens `AvatarPose`,
 * `createPose`, `copyPose` and `blendPose` — they are all derived from this
 * list, so they can never drift apart from it.
 *
 * SIGN CONVENTIONS (skeleton.ts turns these into Euler angles):
 *  - pitch  positive moves the far end of the segment toward the facing
 *           direction (-Z). True for segments that hang down (arms, legs) and
 *           for ones that point up (spine, head) alike — the skeleton flips
 *           rotation.x for the upward ones so authors only think "forward".
 *  - roll   positive moves the far end AWAY from the body midline (abduction).
 *           Mirrored per side by the skeleton. For spine/chest/head, positive
 *           means leaning to the avatar's own right.
 *  - yaw    positive turns to the avatar's left.
 * Radians everywhere; `hipsOffsetX` and `hipsOffsetY` are metres.
 */

export const POSE_KEYS = [
  /* pelvis. `hipsOffsetX` is lateral: a walking pelvis does not just bob, it
   * also shifts about 2 cm toward whichever foot is carrying the weight, and
   * without that the body reads as sliding along a rail. Positive is the
   * avatar's own right. The leg solver is given it, so it never moves a
   * planted foot. */
  'hipsOffsetX',
  'hipsOffsetY',
  'hipsPitch',
  'hipsRoll',
  'hipsYaw',
  /* lumbar */
  'spinePitch',
  'spineRoll',
  'spineYaw',
  /* thorax. Named `torso*` because that is what the old single-segment rig
   * called it, and the controller's pose type is shared with multiplayer. */
  'torsoPitch',
  'torsoRoll',
  'torsoYaw',
  /* cervical */
  'neckPitch',
  'neckRoll',
  'neckYaw',
  /* skull, on top of the neck */
  'headPitch',
  'headRoll',
  'headYaw',
  /* shoulder girdle: pitch = shrug (up positive), yaw = protraction (forward) */
  'leftClaviclePitch',
  'leftClavicleYaw',
  'rightClaviclePitch',
  'rightClavicleYaw',
  /* arms */
  'leftArmPitch',
  'leftArmRoll',
  'leftArmYaw',
  'leftForearmPitch',
  'leftForearmRoll',
  'leftHandPitch',
  'leftHandRoll',
  'rightArmPitch',
  'rightArmRoll',
  'rightArmYaw',
  'rightForearmPitch',
  'rightForearmRoll',
  'rightHandPitch',
  'rightHandRoll',
  /* legs */
  'leftThighPitch',
  'leftThighRoll',
  'leftShinPitch',
  'leftFootPitch',
  'leftFootYaw',
  'leftFootRoll',
  'leftToePitch',
  'rightThighPitch',
  'rightThighRoll',
  'rightShinPitch',
  'rightFootPitch',
  'rightFootYaw',
  'rightFootRoll',
  'rightToePitch',
  /* secondary motion: hair tail and the hem of a shirt / kurta */
  'hairPitch',
  'hairYaw',
  'hemPitch',
  'hemRoll',
] as const

export type PoseKey = (typeof POSE_KEYS)[number]
export type AvatarPose = Record<PoseKey, number>

export function createPose(): AvatarPose {
  const pose = {} as AvatarPose
  for (const key of POSE_KEYS) pose[key] = 0
  return pose
}

export function copyPose(from: AvatarPose, to: AvatarPose): AvatarPose {
  for (const key of POSE_KEYS) to[key] = from[key]
  return to
}

export const clamp = (value: number, min: number, max: number): number =>
  value < min ? min : value > max ? max : value

/** Ease-in-out. A crossfade driven through this has zero velocity at both
 *  ends, so nothing pops in or out. */
export function smoothstep(t: number): number {
  const k = clamp(t, 0, 1)
  return k * k * (3 - 2 * k)
}

/** Linear per-channel blend. Every channel is a small angle far from +-PI, so
 *  there is no wrap-around to worry about. */
export function blendPose(a: AvatarPose, b: AvatarPose, t: number, out: AvatarPose): AvatarPose {
  const k = clamp(t, 0, 1)
  for (const key of POSE_KEYS) out[key] = a[key] + (b[key] - a[key]) * k
  return out
}

/**
 * Piecewise-linear lookup over a rising table of breakpoints. Used for every
 * gait parameter, so each one is authored as "what it is at walk / jog / run /
 * sprint" rather than as a formula nobody can read.
 *
 * `xs` must be sorted ascending. Outside the table the end value is held.
 */
export function sampleCurve(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length
  if (n === 0) return 0
  if (x <= (xs[0] as number)) return ys[0] as number
  const last = n - 1
  if (x >= (xs[last] as number)) return ys[last] as number
  let i = 1
  while (i < last && (xs[i] as number) < x) i++
  const x0 = xs[i - 1] as number
  const x1 = xs[i] as number
  const y0 = ys[i - 1] as number
  const y1 = ys[i] as number
  const span = x1 - x0
  if (span <= 0) return y1
  return y0 + ((y1 - y0) * (x - x0)) / span
}
