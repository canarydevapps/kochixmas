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

/* ------------------------------------------------------------------ *
 * Getting going, and pulling up
 * ------------------------------------------------------------------ */

/**
 * How hard a body may change its ground speed, metres per second squared.
 *
 * Not a tuning preference — a measurement. A person accelerating from a stand
 * gets about 4.5 m/s^2 out of the first couple of steps, and braking from a run
 * is the harder of the two at around 6: you can plant a heel and pull up faster
 * than you can push off. Anything past that is not a body, it is a cursor.
 *
 * WHY THIS IS A RATE LIMIT AND NOT A DAMPING CONSTANT. The exponential this
 * replaces reached 0.02 m/s from a 5.4 m/s sprint in 0.35 s and 0.46 m — that
 * is 15 m/s^2, one and a half g, and it stopped the body inside a SINGLE SPRINT
 * STRIDE. No cadence, no settle and no amount of foot pinning can make that
 * look like a person stopping, because a person stopping takes two or three
 * steps to do it. With the limit, the same stop takes 0.9 s and 2.5 m, which is
 * two sprint strides, which is what it costs.
 */
export const BODY_ACCEL = {
  /** Pushing off. */
  accelerate: 4.5,
  /** Pulling up. Braking beats pushing off, on real legs. */
  brake: 6,
  /** The exponential underneath, so small corrections stay smooth. */
  accelDamping: 9,
  decelDamping: 14,
} as const

const clamp = (value: number, min: number, max: number): number =>
  value < min ? min : value > max ? max : value

/**
 * Advance a ground speed one frame toward `target`.
 *
 * Exponential approach, rate-limited. The exponential is what keeps a small
 * correction — easing round a corner, crossing onto sand — from arriving as a
 * ramp; the limit is what stops a sprint dead. Pure, so the whole stopping
 * distance is a thing a test can assert rather than a thing a player notices.
 */
export function stepSpeed(current: number, target: number, dt: number): number {
  if (!(dt > 0) || !Number.isFinite(dt)) return current
  const rising = target > current
  const damping = rising ? BODY_ACCEL.accelDamping : BODY_ACCEL.decelDamping
  const limit = (rising ? BODY_ACCEL.accelerate : BODY_ACCEL.brake) * dt
  const eased = (target - current) * (1 - Math.exp(-damping * dt))
  return current + clamp(eased, -limit, limit)
}
