/**
 * Clicking a sun lounger (in the beach's merged props mesh) to lie on it, or
 * get up from it. The ring's own click lives with the rings.
 */

import { localPose } from '../../../player/localPose'
import { loungerLie } from '../plan'
import { LOUNGER_REACH, beachPlan, beachRide, requestLeave, requestLounger, rideFree } from '../swim'

/** Clicking a lounger in the beach's props mesh: lie on the nearest one, if the player is beside it. */
export function clickLounger(point: { x: number; z: number }): boolean {
  const plan = beachPlan()
  let best = -1
  let bestD = 1.6
  for (let i = 0; i < plan.loungers.length; i += 1) {
    const lie = loungerLie(plan.loungers[i])
    const d = Math.hypot(lie.x - point.x, lie.z - point.z)
    if (d < bestD) {
      best = i
      bestD = d
    }
  }
  if (best < 0) return false
  if (beachRide.mode === 'lounger' && beachRide.index === best) {
    requestLeave()
    return true
  }
  const lie = loungerLie(plan.loungers[best])
  if (!rideFree() || Math.hypot(lie.x - localPose.x, lie.z - localPose.z) > LOUNGER_REACH + 0.8) return false
  requestLounger(best)
  return true
}
