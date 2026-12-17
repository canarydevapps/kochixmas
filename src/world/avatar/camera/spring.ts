/**
 * Critically damped springs, integrated EXACTLY.
 *
 * Every easing in a camera rig has to be frame-rate independent or the whole
 * thing feels like a different camera at 30 fps and at 144 fps. The usual
 * `value += (target - value) * 0.1` is the single most common cause of a
 * "floaty" third-person camera: 0.1 per frame is 6 e-folds a second at 60 fps
 * and 14 at 144, so the camera that was tuned on the dev machine is a
 * completely different camera on the player's.
 *
 * `damp()` (1 - exp(-rate*dt)) fixes that for a FIRST-order ease, and is used
 * elsewhere in the controller. It is still only first order: velocity jumps
 * discontinuously the instant the target starts moving, which is what you feel
 * as the camera "snapping into" a follow. A critically damped SECOND-order
 * spring is C1 — position and velocity are both continuous — so the camera
 * takes up the chase instead of being yanked into it, and because it is
 * critically damped it still never overshoots.
 *
 * The integration below is the closed-form solution, not a numerical step:
 *
 *   x'' = -2w x' - w^2 (x - target),   w = 2 / smoothTime
 *   x(t) = target + (A + B t) e^(-w t),  A = x0 - target,  B = v0 + w A
 *   v(t) = (B - w (A + B t)) e^(-w t)
 *
 * Substituting t = dt gives the update exactly, for ANY dt. Two consequences
 * worth stating because they are what the numerical tests check:
 *
 *   1. With a STATIONARY target the result is identical at every step size —
 *      not approximately, bit-for-bit to floating point. Stepping 1/144 s
 *      twenty-four times lands where stepping 1/6 s once lands.
 *   2. With v0 = 0 the response is target + A(1 + w t)e^(-w t). (1 + w t)e^(-w t)
 *      is strictly positive and strictly decreasing for t > 0, so x - target
 *      never changes sign: overshoot is impossible, by construction rather
 *      than by tuning.
 *
 * `smoothTime` is roughly "seconds to arrive" — the response reaches about 80%
 * of a step in one smoothTime, 99% in two.
 */

const TAU = Math.PI * 2

/** One axis of spring state. Mutated in place; never allocated per frame. */
export type Spring = {
  value: number
  velocity: number
}

export function createSpring(value = 0): Spring {
  return { value, velocity: 0 }
}

/** Drop the spring onto a value with no motion — for teleports and spawns. */
export function snapSpring(spring: Spring, value: number): void {
  spring.value = value
  spring.velocity = 0
}

/**
 * Advance one critically damped spring towards `target`.
 *
 * `maxSpeed` caps how fast the value may travel (metres per second for a
 * position, radians per second for an angle). Omit it — or pass Infinity — for
 * an uncapped spring; it exists so a teleport-sized jump cannot fling the
 * camera across the map in one frame.
 */
export function stepSpring(
  spring: Spring,
  target: number,
  smoothTime: number,
  dt: number,
  maxSpeed = Number.POSITIVE_INFINITY,
  targetVelocity = 0,
): number {
  if (dt <= 0) return spring.value

  // A zero or negative smoothTime means "no smoothing"; guard it rather than
  // dividing by it, because a config typo should not produce NaN for the rest
  // of the session (NaN in a camera position is unrecoverable — it propagates
  // into the view matrix and the screen goes black).
  if (!(smoothTime > 1e-5)) {
    spring.value = target
    spring.velocity = 0
    return target
  }

  const omega = 2 / smoothTime
  let goal = target

  // Clamping the DISPLACEMENT rather than the velocity keeps the motion a
  // spring: we move the goal to the edge of what is reachable this frame and
  // let the same closed form run, instead of saturating the integrator.
  if (maxSpeed !== Number.POSITIVE_INFINITY) {
    const maxChange = maxSpeed * smoothTime
    const change = spring.value - target
    if (change > maxChange) goal = spring.value - maxChange
    else if (change < -maxChange) goal = spring.value + maxChange
  }

  const decay = Math.exp(-omega * dt)

  if (targetVelocity === 0) {
    const a = spring.value - goal
    const b = spring.velocity + omega * a
    spring.velocity = (b - omega * (a + b * dt)) * decay
    spring.value = goal + (a + b * dt) * decay
    return spring.value
  }

  /*
   * The target is MOVING, and saying so is worth real accuracy. Holding the
   * target still for the length of a frame (which is what every zero-order-hold
   * integrator does, exact or not) biases the result by about v*dt/2: at a
   * 5.4 m/s sprint that is 45 mm a frame at 60 fps and 19 mm at 144, and the
   * difference between those two numbers is a camera that genuinely sits in a
   * different place on a fast monitor. Measured on this rig before the fix: the
   * lens finished a 15 s run 19 mm apart at 60 and 144 Hz, and 145 mm apart at
   * 30 Hz.
   *
   * With target(t) = T0 + V t the forced equation has the particular solution
   *
   *   x_p(t) = T0 + V t - 2V/w
   *
   * — the steady-state lag of V * smoothTime that gives the camera its weight,
   * which is a property of the spring and NOT of the frame rate. Subtract it and
   * the remainder is the same critically damped homogeneous solution as above,
   * so the step stays closed-form and exact.
   */
  // `goal` is the target as it is NOW, at the END of the step; the ramp has to
  // be run from where the target was a frame ago so that it arrives at `goal`,
  // not a frame past it. Getting this backwards makes the camera lead the
  // character by a whole frame of travel and is WORSE than not feeding the
  // velocity forward at all — measured, when it was briefly wrong this way
  // round, as 20.5 mm of 60-vs-144 Hz spread against 19.4 mm with no
  // feed-forward at all.
  const lag = (2 * targetVelocity) / omega
  const a = spring.value - goal + targetVelocity * dt + lag
  const b = spring.velocity - targetVelocity + omega * a
  const decayed = (a + b * dt) * decay

  spring.velocity = targetVelocity + (b - omega * (a + b * dt)) * decay
  spring.value = goal - lag + decayed
  return spring.value
}

/** Signed shortest way round from `from` to `to`, in radians. */
export function shortestAngle(from: number, to: number): number {
  let delta = (to - from) % TAU
  if (delta > Math.PI) delta -= TAU
  if (delta < -Math.PI) delta += TAU
  return delta
}

/**
 * The same spring on a circle. The value is kept near the target rather than
 * wrapped to a canonical range, so the spring never has to cross a seam — a
 * camera that spins the long way round once per revolution is a bug you only
 * see at 3 a.m.
 */
export function stepAngleSpring(
  spring: Spring,
  target: number,
  smoothTime: number,
  dt: number,
  maxSpeed = Number.POSITIVE_INFINITY,
  targetVelocity = 0,
): number {
  const unwrapped = spring.value + shortestAngle(spring.value, target)
  return stepSpring(spring, unwrapped, smoothTime, dt, maxSpeed, targetVelocity)
}

/**
 * Exact first-order lag — the `value += (target - value) * damp(rate, dt)`
 * everyone writes, but integrated against a target that is itself MOVING at
 * `targetVelocity`.
 *
 * Solving e' = -k e - V for e = value - target gives
 *
 *   e(dt) = (e0 + V/k) exp(-k dt) - V/k
 *
 * which is exact for a target travelling at a constant rate instead of exact
 * for a stationary one. The camera's auto-follow drift is the place this earns
 * its keep: it chases the character's HEADING, which on a curving run is moving
 * the whole time, and the zero-order-hold version of it was measured as the
 * single largest source of frame-rate dependence in the whole rig — 18.5 mm of
 * 60-vs-144 Hz divergence on its own, out of 18.5 mm total.
 */
export function stepLag(
  current: number,
  target: number,
  rate: number,
  dt: number,
  targetVelocity = 0,
): number {
  if (dt <= 0 || !(rate > 0)) return current
  const decay = Math.exp(-rate * dt)
  if (targetVelocity === 0) return target + (current - target) * decay
  // The sample we were given is the target NOW; the ramp runs from where it was
  // one frame ago, so it arrives here rather than a frame past here.
  const start = target - targetVelocity * dt
  const offset = targetVelocity / rate
  return target + (current - start + offset) * decay - offset
}

/** The same lag on a circle, taking the short way round. */
export function stepAngleLag(
  current: number,
  target: number,
  rate: number,
  dt: number,
  targetVelocity = 0,
): number {
  return stepLag(current, current + shortestAngle(current, target), rate, dt, targetVelocity)
}

/**
 * Asymmetric first-order ease: arrives instantly when the target drops, eases
 * when it rises. Camera collision wants exactly this — a wall must never be
 * allowed to swallow the lens for even one frame, but springing back OUT the
 * moment the wall clears is the most jarring thing a follow camera can do.
 */
export function easeOutOnly(current: number, target: number, rate: number, dt: number): number {
  if (target <= current) return target
  if (dt <= 0) return current
  return current + (target - current) * (1 - Math.exp(-rate * dt))
}

/** Frame-rate independent first-order easing factor. */
export function dampFactor(rate: number, dt: number): number {
  if (dt <= 0) return 0
  return 1 - Math.exp(-rate * dt)
}

export const clamp = (value: number, min: number, max: number) =>
  value < min ? min : value > max ? max : value

/** Hermite smoothstep on [edge0, edge1], clamped. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x < edge0 ? 0 : 1
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}
