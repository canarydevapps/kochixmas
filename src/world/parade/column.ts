/**
 * WHERE EVERY PART OF THE COLUMN IS: pure, allocation-free, from the head's
 * distance along the route. The renderer, the sound and the tests all ask
 * here, so the drum sound is always where the drummers are drawn.
 */

import { MELAM_AT, PARADE_SPEED, type ParadeUnit } from './config'
import { PATH_LENGTH, createPathSample, samplePath, yawOf, type PathSample } from './route'
import { forcedParadeStart, paradeStateAt, type ParadeState } from './schedule'

/** How far the head of the column has walked, metres, `elapsedS` into a parade. */
export function headDistance(elapsedS: number): number {
  return elapsedS * PARADE_SPEED
}

export type UnitPose = {
  x: number
  z: number
  /** Model yaw: a model built facing +z, turned to face along the route. */
  yaw: number
  /** Metres along the path of the unit's centre. */
  s: number
  /** False before the unit has entered or after it has left. */
  visible: boolean
}

export function createUnitPose(): UnitPose {
  return { x: 0, z: 0, yaw: 0, s: 0, visible: false }
}

const front = createPathSample()
const back = createPathSample()
const mid = createPathSample()

/**
 * Pose one unit with the head at `headS`. Long units (floats) are laid along
 * the chord between their front and back wheels, so they turn corners like a
 * trailer instead of pivoting on their middle.
 */
export function poseUnit(unit: ParadeUnit, headS: number, out: UnitPose): UnitPose {
  const s = headS - unit.at
  out.s = s
  out.visible = s >= 0 && s <= PATH_LENGTH
  if (!out.visible) return out
  let tx: number
  let tz: number
  let cx: number
  let cz: number
  if (unit.length > 2) {
    samplePath(s + unit.length * 0.4, front)
    samplePath(s - unit.length * 0.4, back)
    tx = front.x - back.x
    tz = front.z - back.z
    const l = Math.hypot(tx, tz)
    if (l < 1e-6) {
      samplePath(s, mid)
      tx = mid.tx
      tz = mid.tz
    } else {
      tx /= l
      tz /= l
    }
    cx = (front.x + back.x) / 2
    cz = (front.z + back.z) / 2
  } else {
    samplePath(s, mid)
    tx = mid.tx
    tz = mid.tz
    cx = mid.x
    cz = mid.z
  }
  // The marchers' left is (tz, -tx): a model's +x after turning by yawOf.
  out.x = cx + tz * unit.side
  out.z = cz - tx * unit.side
  out.yaw = yawOf(tx, tz)
  return out
}

const melamSample: PathSample = createPathSample()
const melamState: ParadeState = { active: false, startMs: 0, elapsedS: 0, nextStartMs: 0, untilNextS: 0 }

/**
 * Where the chenda melam is at server time `t` (ms), or null when no parade
 * is on. Written into `out`; allocates nothing.
 */
export function melamPositionAt(t: number, out: { x: number; z: number }): { x: number; z: number } | null {
  const state = paradeStateAt(t, forcedParadeStart(t), melamState)
  if (!state.active) return null
  const s = headDistance(state.elapsedS) - MELAM_AT
  if (s < 0 || s > PATH_LENGTH) return null
  samplePath(s, melamSample)
  out.x = melamSample.x
  out.z = melamSample.z
  return out
}

/**
 * Seconds into the melam's own rhythm at `t`: counted from the parade's start,
 * so every client is on the same stroke. Null when no parade is on.
 */
export function melamSecondsAt(t: number): number | null {
  const state = paradeStateAt(t, forcedParadeStart(t), melamState)
  return state.active ? state.elapsedS : null
}
