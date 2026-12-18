/**
 * The player's skeleton: segment lengths, the joint graph, and the one function
 * that turns an `AvatarPose` into Euler angles on real Object3Ds.
 *
 * WHY the hierarchy is DATA and not JSX: the renderer (PlayerBody.tsx) builds
 * its groups by walking `JOINT_CHILDREN`, and the numeric test harness builds a
 * bare three.js tree from the same table. There is therefore exactly one
 * definition of where each joint sits, so a measurement of foot slide taken off
 * the test tree is a measurement of the thing that actually renders — not of a
 * second, hopefully-identical copy of it.
 *
 * All lengths are in rig-local metres at the authored height of 1.70 m. The rig
 * applies a uniform scale for taller or shorter people; the gait solver is fed
 * world speed divided by that scale, so the feet stay planted either way.
 *
 * Proportions are anthropometric for a 1.70 m adult: hip joint at 0.92,
 * acromion at 1.38, fingertip at 0.65, crown at 1.70.
 */

import { Group, Vector3 } from 'three'
import type { Object3D } from 'three'
import type { AvatarPose } from './pose'

/* ---------------- segment lengths ---------------- */

/** The height the body is modelled at. `appearance.height` scales from it. */
export const BASE_HEIGHT = 1.7

/** Hip joint height above the sole, standing with the knees locked. */
export const HIP_HEIGHT = 0.92
export const THIGH_LENGTH = 0.44
export const SHIN_LENGTH = 0.41
/** Hip joint to ankle with the leg straight. */
export const LEG_LENGTH = THIGH_LENGTH + SHIN_LENGTH
/** Ankle height above the sole. Falls out of the three above. */
export const ANKLE_HEIGHT = HIP_HEIGHT - THIGH_LENGTH - SHIN_LENGTH

/** Half the distance between the hip joints. */
export const HIP_X = 0.095

/** Ankle to the ball of the foot, forward (-Z). The gait pins this point. */
export const BALL_FORWARD = 0.115
/** Ankle to the back of the heel, backward (+Z). The gait pins this at a heel
 *  strike. */
export const HEEL_BACK = 0.075
/** Ball of the foot to the tip of the toe. */
export const TOE_LENGTH = 0.085
/** How far above the sole the toe joint (the metatarsal break) sits. */
export const TOE_PIVOT_UP = 0.014

export const LUMBAR_RISE = 0.1
export const CHEST_RISE = 0.17
export const NECK_RISE = 0.19
export const HEAD_RISE = 0.095
/** Shoulder height above the sole: HIP_HEIGHT + the three rises above. */
export const SHOULDER_HEIGHT = HIP_HEIGHT + LUMBAR_RISE + CHEST_RISE + NECK_RISE
/** Half the distance between the shoulder joints. Bideltoid breadth ends up
 *  about 0.49 m once the deltoids are on, which is right for 1.70 m. */
export const SHOULDER_X = 0.18
/**
  * Where the clavicle joint sits: inboard of the shoulder, and NECK_RISE above
  * its parent. The chest joint's own origin is down at the lower thorax, which
  * is the right place to rotate a torso about and very much the wrong place to
  * hang an arm from — put the shoulders there and the fingertips come out 19 cm
  * too high.
  */
export const CLAVICLE_X = 0.045
export const UPPER_ARM = 0.31
export const FOREARM = 0.26
export const HAND_LENGTH = 0.185
export const HEAD_RADIUS = 0.112

/* ---------------- the joint graph ---------------- */

export const JOINT_NAMES = [
  'root',
  'hips',
  'hem',
  'spine',
  'chest',
  'neck',
  'head',
  'hair',
  'leftClavicle',
  'leftUpperArm',
  'leftForearm',
  'leftHand',
  'rightClavicle',
  'rightUpperArm',
  'rightForearm',
  'rightHand',
  'leftThigh',
  'leftShin',
  'leftFoot',
  'leftToe',
  'rightThigh',
  'rightShin',
  'rightFoot',
  'rightToe',
] as const

export type JointName = (typeof JOINT_NAMES)[number]

export const JOINT_PARENT: Readonly<Record<JointName, JointName | null>> = {
  root: null,
  hips: 'root',
  hem: 'hips',
  spine: 'hips',
  chest: 'spine',
  neck: 'chest',
  head: 'neck',
  hair: 'head',
  leftClavicle: 'chest',
  leftUpperArm: 'leftClavicle',
  leftForearm: 'leftUpperArm',
  leftHand: 'leftForearm',
  rightClavicle: 'chest',
  rightUpperArm: 'rightClavicle',
  rightForearm: 'rightUpperArm',
  rightHand: 'rightForearm',
  leftThigh: 'hips',
  leftShin: 'leftThigh',
  leftFoot: 'leftShin',
  leftToe: 'leftFoot',
  rightThigh: 'hips',
  rightShin: 'rightThigh',
  rightFoot: 'rightShin',
  rightToe: 'rightFoot',
}

/** Rest offset of each joint from its parent, rig-local metres. */
export const JOINT_OFFSET: Readonly<Record<JointName, readonly [number, number, number]>> = {
  root: [0, 0, 0],
  hips: [0, HIP_HEIGHT, 0],
  hem: [0, -0.03, 0],
  spine: [0, LUMBAR_RISE, 0],
  chest: [0, CHEST_RISE, 0],
  neck: [0, NECK_RISE, 0],
  head: [0, HEAD_RISE, 0],
  hair: [0, 0.095, 0.048],
  leftClavicle: [-CLAVICLE_X, NECK_RISE + 0.005, 0],
  leftUpperArm: [-(SHOULDER_X - CLAVICLE_X), -0.005, 0],
  leftForearm: [0, -UPPER_ARM, 0],
  leftHand: [0, -FOREARM, 0],
  rightClavicle: [CLAVICLE_X, NECK_RISE + 0.005, 0],
  rightUpperArm: [SHOULDER_X - CLAVICLE_X, -0.005, 0],
  rightForearm: [0, -UPPER_ARM, 0],
  rightHand: [0, -FOREARM, 0],
  leftThigh: [-HIP_X, 0, 0],
  leftShin: [0, -THIGH_LENGTH, 0],
  leftFoot: [0, -SHIN_LENGTH, 0],
  leftToe: [0, -(ANKLE_HEIGHT - TOE_PIVOT_UP), -BALL_FORWARD],
  rightThigh: [HIP_X, 0, 0],
  rightShin: [0, -THIGH_LENGTH, 0],
  rightFoot: [0, -SHIN_LENGTH, 0],
  rightToe: [0, -(ANKLE_HEIGHT - TOE_PIVOT_UP), -BALL_FORWARD],
}

/** Derived once, so the renderer and the harness walk the same tree. */
export const JOINT_CHILDREN: Readonly<Record<JointName, readonly JointName[]>> = (() => {
  const table = {} as Record<JointName, JointName[]>
  for (const name of JOINT_NAMES) table[name] = []
  for (const name of JOINT_NAMES) {
    const parent = JOINT_PARENT[name]
    if (parent !== null) table[parent].push(name)
  }
  return table
})()

/** Filled in by the renderer's ref callbacks, or by `createJointTree`. */
export type JointMap = Record<JointName, Object3D | null>

export function createJointMap(): JointMap {
  const map = {} as JointMap
  for (const name of JOINT_NAMES) map[name] = null
  return map
}

/**
 * A bare skeleton of three.js Groups, no meshes. Used by the numeric harness to
 * run forward kinematics through exactly the transforms the renderer uses.
 */
export function createJointTree(): { root: Group; joints: JointMap } {
  const joints = createJointMap()
  const groups = {} as Record<JointName, Group>
  for (const name of JOINT_NAMES) {
    const group = new Group()
    group.name = name
    const [x, y, z] = JOINT_OFFSET[name]
    group.position.set(x, y, z)
    groups[name] = group
    joints[name] = group
  }
  for (const name of JOINT_NAMES) {
    const parent = JOINT_PARENT[name]
    if (parent !== null) groups[parent].add(groups[name])
  }
  return { root: groups.root, joints }
}

/* ---------------- pose -> Euler ---------------- */

/**
 * Write a pose onto a joint map.
 *
 * Upward-pointing segments take `rotation.x = -pitch`, downward-hanging ones
 * `+pitch`, so that a positive pose pitch always swings the far end forward.
 * Roll is mirrored between left and right so that positive is always outward.
 * Missing joints are skipped: the preview rig can leave the hair or hem out.
 */
export function applyPoseToJoints(joints: JointMap, pose: AvatarPose): void {
  const hips = joints.hips
  if (hips) {
    hips.position.x = pose.hipsOffsetX
    hips.position.y = HIP_HEIGHT + pose.hipsOffsetY
    hips.rotation.set(-pose.hipsPitch, pose.hipsYaw, -pose.hipsRoll)
  }
  const spine = joints.spine
  if (spine) spine.rotation.set(-pose.spinePitch, pose.spineYaw, -pose.spineRoll)
  const chest = joints.chest
  if (chest) chest.rotation.set(-pose.torsoPitch, pose.torsoYaw, -pose.torsoRoll)
  const neck = joints.neck
  if (neck) neck.rotation.set(-pose.neckPitch, pose.neckYaw, -pose.neckRoll)
  const head = joints.head
  if (head) head.rotation.set(-pose.headPitch, pose.headYaw, -pose.headRoll)
  const hair = joints.hair
  if (hair) hair.rotation.set(pose.hairPitch, pose.hairYaw, 0)
  const hem = joints.hem
  if (hem) hem.rotation.set(pose.hemPitch, 0, -pose.hemRoll)

  // Clavicles point outward, so a shrug is a roll and a shoulder-forward is a
  // yaw — and both mirror.
  const leftClavicle = joints.leftClavicle
  if (leftClavicle) {
    leftClavicle.rotation.set(0, -pose.leftClavicleYaw, -pose.leftClaviclePitch)
  }
  const rightClavicle = joints.rightClavicle
  if (rightClavicle) {
    rightClavicle.rotation.set(0, pose.rightClavicleYaw, pose.rightClaviclePitch)
  }

  const leftUpperArm = joints.leftUpperArm
  if (leftUpperArm) leftUpperArm.rotation.set(pose.leftArmPitch, pose.leftArmYaw, -pose.leftArmRoll)
  const leftForearm = joints.leftForearm
  if (leftForearm) leftForearm.rotation.set(pose.leftForearmPitch, 0, -pose.leftForearmRoll)
  const leftHand = joints.leftHand
  if (leftHand) leftHand.rotation.set(pose.leftHandPitch, 0, -pose.leftHandRoll)

  const rightUpperArm = joints.rightUpperArm
  if (rightUpperArm) {
    rightUpperArm.rotation.set(pose.rightArmPitch, pose.rightArmYaw, pose.rightArmRoll)
  }
  const rightForearm = joints.rightForearm
  if (rightForearm) rightForearm.rotation.set(pose.rightForearmPitch, 0, pose.rightForearmRoll)
  const rightHand = joints.rightHand
  if (rightHand) rightHand.rotation.set(pose.rightHandPitch, 0, pose.rightHandRoll)

  const leftThigh = joints.leftThigh
  if (leftThigh) leftThigh.rotation.set(pose.leftThighPitch, 0, -pose.leftThighRoll)
  const leftShin = joints.leftShin
  if (leftShin) leftShin.rotation.set(pose.leftShinPitch, 0, 0)
  const leftFoot = joints.leftFoot
  if (leftFoot) leftFoot.rotation.set(pose.leftFootPitch, pose.leftFootYaw, -pose.leftFootRoll)
  const leftToe = joints.leftToe
  if (leftToe) leftToe.rotation.set(pose.leftToePitch, 0, 0)

  const rightThigh = joints.rightThigh
  if (rightThigh) rightThigh.rotation.set(pose.rightThighPitch, 0, pose.rightThighRoll)
  const rightShin = joints.rightShin
  if (rightShin) rightShin.rotation.set(pose.rightShinPitch, 0, 0)
  const rightFoot = joints.rightFoot
  if (rightFoot) rightFoot.rotation.set(pose.rightFootPitch, pose.rightFootYaw, pose.rightFootRoll)
  const rightToe = joints.rightToe
  if (rightToe) rightToe.rotation.set(pose.rightToePitch, 0, 0)
}

/* ---------------- measurement ---------------- */

/**
 * The four points of a foot that can touch the ground, in the frame of the
 * joint they belong to. The harness reads these through the real matrices to
 * check that the planted one is not moving and that the others clear.
 */
export const FOOT_LOCAL_POINTS = {
  ankle: { joint: 'Foot', offset: [0, 0, 0] },
  heel: { joint: 'Foot', offset: [0, -ANKLE_HEIGHT, HEEL_BACK] },
  ball: { joint: 'Foot', offset: [0, -ANKLE_HEIGHT, -BALL_FORWARD] },
  toe: { joint: 'Toe', offset: [0, -TOE_PIVOT_UP, -TOE_LENGTH] },
} as const

export type FootPointName = keyof typeof FOOT_LOCAL_POINTS

/**
 * World position of one of a foot's ground points. `root.updateMatrixWorld`
 * must have been called first.
 */
export function footPointWorld(
  joints: JointMap,
  side: 'left' | 'right',
  point: FootPointName,
  out: Vector3,
): Vector3 {
  const spec = FOOT_LOCAL_POINTS[point]
  const name = (side + spec.joint) as JointName
  const joint = joints[name]
  if (!joint) return out.set(0, 0, 0)
  out.set(spec.offset[0], spec.offset[1], spec.offset[2])
  return out.applyMatrix4(joint.matrixWorld)
}
