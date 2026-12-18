/**
 * Pure motion for the park's moving parts.
 *
 * WHY pure functions of (time, seed): the renderer writes instance matrices
 * every frame and must never accumulate state — otherwise a dropped frame or a
 * tab switch leaves a swing hanging at an angle, and two machines drift apart.
 * Everything here is analytic, so any frame can be drawn from the clock alone.
 *
 * The physics is small-angle pendulum and exponentially damped rotation, which
 * is what a real swing and a real roundabout actually do.
 */

export const TAU = Math.PI * 2

/*
 * Gravity is the body's constant, re-exported rather than written down a
 * second time. A swing's period and a player's fall are the same 9.81 and they
 * must not be allowed to drift apart. `physics/gravity` has no imports of its
 * own, so this costs nothing and cannot cycle.
 */
import { GRAVITY } from '../../avatar/physics/gravity'
export { GRAVITY }

/** Widest arc a child on a well-pumped swing reaches: about 45 degrees. */
const MAX_SWING_ARC = 0.78
/** A seesaw is limited by its own frame — roughly 17 degrees each way. */
const MAX_SEESAW_TILT = 0.3
/** A spring rocker's coil only gives this much before it bottoms out. */
const MAX_ROCKER_TILT = 0.3

/**
 * Integer hash to 0..1. Used instead of Math.sin-based hashing so the result
 * is bit-identical on every device: phases and ride timings must be stable.
 */
export function hash01(seed: number): number {
  let s = (Math.round(seed * 65536) ^ 0x9e3779b9) >>> 0
  s = Math.imul(s ^ (s >>> 15), 0x85ebca6b) >>> 0
  s = Math.imul(s ^ (s >>> 13), 0xc2b2ae35) >>> 0
  return ((s ^ (s >>> 16)) >>> 0) / 4294967296
}

/** Angular frequency of a pendulum of this rope length (small-angle). */
export function pendulumOmega(ropeLength: number): number {
  return Math.sqrt(GRAVITY / Math.max(ropeLength, 0.2))
}

/**
 * The shape of one ride: a child climbs on, pumps up to a full arc over a
 * couple of seconds, the arc decays as they tire, then they get off and the
 * seat hangs still for a while before the next child takes it.
 *
 * Returns 0..1, multiplying the amplitude of whatever is moving.
 */
export function rideEnvelope(time: number, seed: number, cycle: number): number {
  const offset = hash01(seed + 7.1) * cycle
  const local = (time + offset) % cycle
  // Roughly a third of the cycle is the seat sitting empty.
  const riding = cycle * 0.64
  if (local > riding) return 0

  // 2.4 s of pumping to work up to the full arc, eased so it doesn't snap on.
  const pump = Math.min(1, local / 2.4)
  const ramp = pump * pump * (3 - 2 * pump)
  // Amplitude damping over the ride — nobody keeps a full arc going.
  const fade = Math.exp(-Math.max(0, local - 3.5) / 9)
  // And it dies down over the last couple of seconds rather than stopping dead.
  const landing = Math.min(1, (riding - local) / 1.8)
  return ramp * fade * landing
}

/**
 * Is this seat being used at all? Early in the evening nearly every swing has
 * a child on it; by midnight most hang empty and still.
 */
export function seatTaken(seed: number, activity: number): boolean {
  return hash01(seed + 21.3) < 0.25 + 0.72 * activity
}

/** How hard this particular child plays, 0 when the seat is empty. */
export function rideVigour(seed: number, activity: number): number {
  if (!seatTaken(seed, activity)) return 0
  return (0.45 + 0.55 * hash01(seed + 33.7)) * (0.5 + 0.5 * activity)
}

/**
 * Swing angle in radians about the top bar. Positive swings towards the
 * frame's local +z. The period comes from the rope length, so the long swings
 * and the toddler buckets visibly keep different time.
 */
export function swingAngle(
  time: number,
  seed: number,
  ropeLength: number,
  vigour: number,
): number {
  if (vigour <= 0) return 0
  // Constant omega even as the arc decays: the real period lengthens by only
  // ~2% at 45 degrees, and holding it fixed keeps the phase continuous, which
  // matters far more to the eye than the exact period.
  const omega = pendulumOmega(ropeLength)
  const amplitude =
    MAX_SWING_ARC * vigour * rideEnvelope(time, seed, 16 + hash01(seed + 3.3) * 12)
  return amplitude * Math.sin(omega * time + hash01(seed + 11.9) * TAU)
}

/**
 * Seesaw tilt in radians about the fulcrum. Positive lifts the local +x end.
 */
export function seesawAngle(time: number, seed: number, vigour: number): number {
  if (vigour <= 0) return 0
  const period = 3.2 + hash01(seed + 5.5) * 1.4
  const phase = hash01(seed + 9.2) * TAU
  const wave = Math.sin((TAU * time) / period + phase)
  // |sin|^0.6 holds the plank near its extremes: children rest on the ground
  // and push off, instead of sweeping smoothly through the middle.
  const dwell = Math.sign(wave) * Math.pow(Math.abs(wave), 0.6)
  // A small judder as the low end taps down on its tyre bumper.
  const judder =
    0.02 * (1 - Math.abs(wave)) * Math.sin((TAU * time * 6) / period + phase * 2)
  const envelope = rideEnvelope(time, seed, 22 + hash01(seed + 1.7) * 10)
  return (dwell * MAX_SEESAW_TILT + judder) * vigour * envelope
}

/**
 * Total roundabout rotation in radians. Someone shoves it every dozen seconds
 * and it coasts to a near stop on its bearing, so the speed is a decaying
 * exponential. Integrated analytically per push cycle, never accumulated.
 */
export function roundaboutAngle(time: number, seed: number, vigour: number): number {
  const pushEvery = 12 + hash01(seed + 2.2) * 7
  /** e-folding time of the spin — a greased bearing coasts a long while. */
  const friction = 5.2
  // ~2.3 rad/s straight after a shove, about 22 rpm: brisk but survivable.
  const top = 2.3 * (0.4 + 0.6 * vigour)
  const direction = hash01(seed + 6.6) < 0.5 ? -1 : 1

  const cycles = Math.floor(time / pushEvery)
  const local = time - cycles * pushEvery
  const perCycle = top * friction * (1 - Math.exp(-pushEvery / friction))
  const sinceShove = top * friction * (1 - Math.exp(-local / friction))

  return hash01(seed + 4.8) * TAU + direction * (cycles * perCycle + sinceShove)
}

/**
 * Spring rocker tilt in radians about the base of its coil. Stiff spring, so
 * it is quick (around 1 Hz) and dies away fast between pushes.
 */
export function rockerAngle(time: number, seed: number, vigour: number): number {
  if (vigour <= 0) return 0
  const omega = 5.6 + hash01(seed + 6.1) * 1.6
  const envelope = rideEnvelope(time, seed, 13 + hash01(seed + 8.4) * 9)
  return (
    MAX_ROCKER_TILT * vigour * envelope * Math.sin(omega * time + hash01(seed + 12.5) * TAU)
  )
}

/**
 * Slow idle sway for anything hanging empty — chains never stop completely in
 * the sea breeze coming off the backwater.
 */
export function idleSway(time: number, seed: number): number {
  return 0.025 * Math.sin(time * 0.6 + hash01(seed + 17.2) * TAU)
}
