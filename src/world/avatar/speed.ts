/**
 * How holding a direction turns into ground speed.
 *
 * Split out of `ThirdPersonController.tsx` so it can be imported and measured
 * in plain Node: the controller is a `.tsx` that pulls in react-three-fiber,
 * which makes the one genuinely testable piece of movement maths unreachable
 * from a test. Nothing here touches React, three.js, a clock or the renderer.
 *
 * FRAME: metres per second, seconds of sustained input.
 */

import { JOG_SPEED, SPRINT_SPEED, WALK_SPEED } from './body/gait'

export { JOG_SPEED, SPRINT_SPEED, WALK_SPEED }

/**
 * How long you have to keep moving before each stage arrives, in seconds.
 * Holding a direction should feel like a body getting going: a step or two at
 * a walk, then lengthening into a jog, then running, then flat out. A constant
 * speed from the first frame is the thing that makes a world feel like a
 * diagram rather than a place.
 */
export const SPEED_RAMP = {
  /** Walk only, no build-up at all. Long enough that nudging a key is a walk. */
  walkUntil: 0.9,
  /** Reaches jog speed here. */
  jogAt: 2.6,
  /** Reaches sprint here. */
  sprintAt: 5.4,
  /** Shift multiplies how fast the build-up accrues; it does not skip stages. */
  runMultiplier: 2.8,
  /** Momentum bleeds off this many times faster than it builds. */
  decayRate: 2.2,
  /** Stand still longer than this and you start from a walk again. */
  resetAfter: 0.7,
} as const

/**
 * Ground speed for a given amount of sustained movement. Smoothstep between
 * stages rather than linear, so there is no detectable corner as you cross
 * from walking into jogging -- you feel it lengthen, you do not see it switch.
 */
export function speedForHold(
  heldSeconds: number,
  walk: number = WALK_SPEED,
  jog: number = JOG_SPEED,
  sprint: number = SPRINT_SPEED,
): number {
  if (heldSeconds <= SPEED_RAMP.walkUntil) return walk
  if (heldSeconds >= SPEED_RAMP.sprintAt) return sprint

  if (heldSeconds < SPEED_RAMP.jogAt) {
    const t = (heldSeconds - SPEED_RAMP.walkUntil) / (SPEED_RAMP.jogAt - SPEED_RAMP.walkUntil)
    return walk + (jog - walk) * t * t * (3 - 2 * t)
  }

  const t = (heldSeconds - SPEED_RAMP.jogAt) / (SPEED_RAMP.sprintAt - SPEED_RAMP.jogAt)
  return jog + (sprint - jog) * t * t * (3 - 2 * t)
}
