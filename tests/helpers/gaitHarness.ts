/**
 * Forward-kinematic harness for the gait.
 *
 * WHY this exists rather than reading `rig.left.ankleZ` directly: the ankle
 * targets the gait computes are an INPUT to the IK, not the position the body
 * is drawn at. If the leg solve clamps, or the pelvis rotation is not
 * compensated exactly, the drawn foot is somewhere else and the difference is
 * foot slide that a target-space test cannot see. So this drives a real
 * three.js tree built from the SAME `JOINT_OFFSET` / `JOINT_PARENT` tables the
 * renderer walks, and measures the world position of the heel, ball and toe
 * through the real matrices.
 *
 * The body is marched along its heading by `speed * dt`, exactly as
 * `ThirdPersonController` does, so "world position" here means what a player
 * would see.
 */

import { Vector3 } from 'three'
import type { Group } from 'three'
import { applyPoseToJoints, createJointTree, footPointWorld } from '../../src/world/avatar/body/skeleton'
import type { JointMap, FootPointName } from '../../src/world/avatar/body/skeleton'
import { createPose } from '../../src/world/avatar/body/pose'
import type { AvatarPose } from '../../src/world/avatar/body/pose'
import {
  createGaitRig,
  gaitPose,
  pinnedSolePoint,
  updateGaitRig,
} from '../../src/world/avatar/body/gait'
import type { FootPlant, GaitRig } from '../../src/world/avatar/body/gait'

export type Side = 'left' | 'right'

/** One frame of the simulation, as the renderer would have drawn it. */
export type GaitSample = {
  t: number
  dt: number
  speed: number
  phase: number
  duty: number
  stride: number
  /** Body world position and facing at this frame. */
  bodyX: number
  bodyZ: number
  bodyYaw: number
  /** World positions of each foot's ground points. */
  points: Record<Side, Record<FootPointName, { x: number; y: number; z: number }>>
  /** True while the gait considers the foot to be in contact. */
  planted: Record<Side, boolean>
  /** Which sole point the gait is holding still, per foot. */
  pinned: Record<Side, 'heel' | 'ball'>
  /** The pose, so joint-angle continuity can be checked. */
  pose: AvatarPose
  /** Plants emitted on this frame. */
  plants: readonly FootPlant[]
  /** Worst leg-reach shortfall this frame, metres. */
  clampedBy: number
  /** Pelvis world height, for oscillation measurements. */
  hipsY: number
  headY: number
}

export type SimOptions = {
  /** Ground speed in m/s for a given time, seconds. */
  speedAt: (t: number) => number
  /** Body heading in radians for a given time. Default: straight ahead. */
  yawAt?: (t: number) => number
  dt?: number
  seconds?: number
  /**
   * Exact frame count, instead of `seconds`.
   *
   * Use it whenever two runs have to land on the SAME gait phase: deriving the
   * count from a duration rounds, and a one-frame difference between two runs
   * is a phase difference that looks exactly like a discontinuity. That cost an
   * hour once.
   */
  frames?: number
  /** Skip the first N seconds of samples (lets the easing settle). */
  warmup?: number
  rig?: GaitRig
}

const scratch = new Vector3()
const POINTS: readonly FootPointName[] = ['ankle', 'heel', 'ball', 'toe'] as const

function readPoints(
  joints: JointMap,
  side: Side,
): Record<FootPointName, { x: number; y: number; z: number }> {
  const out = {} as Record<FootPointName, { x: number; y: number; z: number }>
  for (const name of POINTS) {
    footPointWorld(joints, side, name, scratch)
    out[name] = { x: scratch.x, y: scratch.y, z: scratch.z }
  }
  return out
}

/**
 * Run the gait for `seconds` and return every frame.
 *
 * Nothing in here reads a clock: `t` is accumulated from `dt`, so a run is
 * reproducible and a measurement taken on a loaded machine is the same number
 * as one taken on an idle one.
 */
export function simulateGait(options: SimOptions): GaitSample[] {
  const dt = options.dt ?? 1 / 60
  const warmup = options.warmup ?? 0
  const { root, joints } = createJointTree()
  const body = root as Group
  const rig = options.rig ?? createGaitRig(options.speedAt(0))
  const pose = createPose()
  const samples: GaitSample[] = []

  let t = 0
  let bodyX = 0
  let bodyZ = 0
  const frames = options.frames ?? Math.round((options.seconds ?? 0) / dt)
  for (let i = 0; i < frames; i += 1) {
    t += dt
    const speed = options.speedAt(t)
    const yaw = options.yawAt ? options.yawAt(t) : 0

    // Turn, then travel: the order ThirdPersonController uses.
    bodyX += -Math.sin(yaw) * speed * dt
    bodyZ += -Math.cos(yaw) * speed * dt

    updateGaitRig(rig, speed, dt, yaw, bodyX, bodyZ)
    const plants: FootPlant[] = []
    for (let k = 0; k < rig.plantCount; k += 1) plants.push({ ...(rig.plants[k] as FootPlant) })
    gaitPose(rig, t, pose)
    applyPoseToJoints(joints, pose)
    body.position.set(bodyX, 0, bodyZ)
    body.rotation.set(0, yaw, 0)
    body.updateMatrixWorld(true)

    if (t < warmup) continue

    const hips = joints.hips
    const head = joints.head
    samples.push({
      t,
      dt,
      speed,
      phase: rig.phase,
      duty: rig.params.duty,
      stride: rig.params.stride,
      bodyX,
      bodyZ,
      bodyYaw: yaw,
      points: { left: readPoints(joints, 'left'), right: readPoints(joints, 'right') },
      planted: { left: rig.left.planted, right: rig.right.planted },
      pinned: { left: pinnedSolePoint(rig.left), right: pinnedSolePoint(rig.right) },
      pose: { ...pose },
      plants,
      clampedBy: rig.clampedBy,
      hipsY: hips ? hips.getWorldPosition(new Vector3()).y : 0,
      headY: head ? head.getWorldPosition(new Vector3()).y : 0,
    })
  }
  return samples
}

export type SlipReport = {
  /** Worst displacement of a grounded contact point within one contact, metres. */
  worst: number
  /** Which foot and point it happened on. */
  where: string
  /** Time of the worst frame. */
  at: number
  /** Number of distinct contacts measured. */
  contacts: number
}

/** Height below which a sole point counts as touching the ground. */
const GROUND_EPSILON = 0.002

/**
 * Worst-case slip of the point the gait says it is HOLDING STILL.
 *
 * This is the measurement that matters, and it is narrower than `measureSlip`
 * on purpose. A foot in contact is not a rigid block stuck to the floor: it
 * rolls from heel to ball through the stance, and it pivots about the ball when
 * the body turns over it. Both of those move the other sole points, legitimately
 * and by exactly as much as the geometry says. What must NOT move is the pinned
 * point itself, for as long as it is the pin.
 */
export function measurePinSlip(samples: readonly GaitSample[]): SlipReport {
  const report: SlipReport = { worst: 0, where: 'none', at: 0, contacts: 0 }
  for (const side of ['left', 'right'] as const) {
    let originX = 0
    let originZ = 0
    let open = false
    let was: 'heel' | 'ball' | 'none' = 'none'
    for (const sample of samples) {
      const pin = sample.pinned[side]
      if (!sample.planted[side]) {
        open = false
        was = 'none'
        continue
      }
      const p = sample.points[side][pin]
      // A handover from heel to ball happens with the sole flat, so both points
      // are on the ground and the swap moves nothing — but it does change which
      // point is being tracked, so the run restarts there.
      if (!open || pin !== was) {
        open = true
        was = pin
        originX = p.x
        originZ = p.z
        report.contacts += 1
        continue
      }
      const slip = Math.hypot(p.x - originX, p.z - originZ)
      if (slip > report.worst) {
        report.worst = slip
        report.where = `${side} ${pin}`
        report.at = sample.t
      }
    }
  }
  return report
}

/**
 * Worst-case slip of any grounded sole point, per contact.
 *
 * A point counts as in contact while it is within `GROUND_EPSILON` of the
 * ground AND the gait says that foot is planted. Within one such run of
 * frames, the slip is the spread of its world position: a point that is
 * genuinely planted traces a single spot.
 */
export function measureSlip(samples: readonly GaitSample[]): SlipReport {
  const report: SlipReport = { worst: 0, where: 'none', at: 0, contacts: 0 }
  const sides: readonly Side[] = ['left', 'right']
  const grounded: readonly FootPointName[] = ['heel', 'ball', 'toe']

  for (const side of sides) {
    for (const point of grounded) {
      let originX = 0
      let originZ = 0
      let open = false
      for (const sample of samples) {
        const p = sample.points[side][point]
        const touching = sample.planted[side] && p.y <= GROUND_EPSILON
        if (!touching) {
          open = false
          continue
        }
        if (!open) {
          open = true
          originX = p.x
          originZ = p.z
          report.contacts += 1
          continue
        }
        const slip = Math.hypot(p.x - originX, p.z - originZ)
        if (slip > report.worst) {
          report.worst = slip
          report.where = `${side} ${point}`
          report.at = sample.t
        }
      }
    }
  }
  return report
}

/** Fraction of frames with no foot in contact, and the longest such run. */
export function measureFlight(samples: readonly GaitSample[]): {
  fraction: number
  longestSeconds: number
  bouts: number
} {
  let airborne = 0
  let longest = 0
  let run = 0
  let bouts = 0
  for (const sample of samples) {
    const up = !sample.planted.left && !sample.planted.right
    if (up) {
      if (run === 0) bouts += 1
      run += sample.dt
      airborne += 1
      if (run > longest) longest = run
    } else {
      run = 0
    }
  }
  return {
    fraction: samples.length === 0 ? 0 : airborne / samples.length,
    longestSeconds: longest,
    bouts,
  }
}

/** Peak-to-peak of a sampled series. */
export function peakToPeak(values: readonly number[]): number {
  if (values.length === 0) return 0
  let lo = Infinity
  let hi = -Infinity
  for (const v of values) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return hi - lo
}
