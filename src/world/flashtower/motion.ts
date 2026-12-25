/**
 * HOW A FLASH TOWER SEAT MOVES. Pure functions of time: no three.js, no
 * React, no clock of its own. Every client evaluates the same numbers from
 * the same record on the shared world clock (`serverNow()`), so a seat is at
 * the same height on every screen.
 *
 * A seat's height is its LIFT `l`, metres above where it rests on the deck
 * (0 .. LIFT_MAX). It moves in one of three modes:
 *
 *   auto    the ride cycle, from an anchor time: a rest at the bottom, a slow
 *           lift to the top, a hang, a free fall, hard braking, a gentle
 *           settle back onto the deck, and round again. Deterministic.
 *   manual  the rider holds up / down (smooth, speed-limited, slowing to stop
 *           at either end). A DROP from wherever the seat is is a free fall
 *           with the same braking as the cycle, stopping at BRAKE_STOP, and is
 *           deterministic from where it started.
 *   lower   going down to let the rider off: a steady descent to the deck.
 *           Deterministic from where it started.
 *
 * Remote seats in manual are dead-reckoned from the last sample (sent at
 * 8 Hz while moving), and the drawn height is smoothed over that.
 */

import { GRAVITY } from '../avatar/physics/gravity'
import { LIFT_MAX } from './site'

export { LIFT_MAX }

/* ------------------------------------------------------------- numbers --- */

/** Gravity, m/s^2 (the world's one copy, avatar/physics/gravity). The free fall is a real one. */
export const G = GRAVITY
/** Braking deceleration, m/s^2 (1.6 g): magnetic brakes on a real drop tower. */
export const BRAKE = 15.7
/** A drop brakes to a stop this far above the rest, metres; the cycle then settles. */
export const BRAKE_STOP = 3
/** The lowest a drop may start from, metres: below this there is nothing to fall. */
export const DROP_MIN = BRAKE_STOP + 3

/** Auto cycle, seconds. */
export const REST_S = 6
export const LIFT_S = 16
export const HANG_S = 4
export const SETTLE_S = 2.5

/** Manual: top speeds up and down, and the acceleration, m/s and m/s^2. */
export const MANUAL_UP = 5
export const MANUAL_DOWN = 6
export const MANUAL_ACCEL = 3
/** Lowering to let the rider off, m/s. */
export const LOWER_SPEED = 3.5

/* --------------------------------------------------------------- drop --- */

export type LiftSample = {
  /** Lift, metres. */
  l: number
  /** Vertical speed, m/s (+ up). */
  v: number
  /** Which part of the ride, for the HUD and the restraint: see below. */
  phase: Phase
}

export type Phase = 'rest' | 'lift' | 'hang' | 'fall' | 'brake' | 'settle' | 'manual' | 'hold' | 'lower'

export function createLiftSample(): LiftSample {
  return { l: 0, v: 0, phase: 'rest' }
}

/**
 * Where braking starts for a drop from lift `l0` with vertical speed `v0`:
 * the free fall's speed there must stop at BRAKE (constant deceleration)
 * exactly at BRAKE_STOP. From v_b^2 = v0^2 + 2G(l0 - lb) = 2 BRAKE (lb - stop).
 */
export function brakeStartFor(l0: number, v0: number): number {
  return (BRAKE_STOP + (v0 * v0 + 2 * G * l0) / (2 * BRAKE)) / (1 + G / BRAKE)
}

export type DropProfile = {
  l0: number
  v0: number
  /** Where braking starts, and when (s after the drop began), and at what speed (m/s, down). */
  lb: number
  tb: number
  vb: number
  /** When it is stopped at BRAKE_STOP, s after the drop began. */
  tEnd: number
}

export function dropProfile(l0: number, v0: number): DropProfile {
  const lb = Math.min(l0, brakeStartFor(l0, v0))
  // l(t) = l0 + v0 t - G t^2 / 2 reaches lb at the positive root.
  const tb = (v0 + Math.sqrt(Math.max(0, v0 * v0 + 2 * G * (l0 - lb)))) / G
  const vb = G * tb - v0
  const tEnd = tb + vb / BRAKE
  return { l0, v0, lb, tb, vb, tEnd }
}

/** A drop `t` seconds after it began. Writes `out`; `done` when stopped. */
export function dropAt(p: DropProfile, t: number, out: LiftSample): boolean {
  if (t <= 0) {
    out.l = p.l0
    out.v = p.v0
    out.phase = 'fall'
    return false
  }
  if (t < p.tb) {
    out.l = p.l0 + p.v0 * t - 0.5 * G * t * t
    out.v = p.v0 - G * t
    out.phase = 'fall'
    return false
  }
  if (t < p.tEnd) {
    const s = t - p.tb
    out.l = p.lb - p.vb * s + 0.5 * BRAKE * s * s
    out.v = -p.vb + BRAKE * s
    out.phase = 'brake'
    return false
  }
  out.l = BRAKE_STOP
  out.v = 0
  out.phase = 'hold'
  return true
}

/* --------------------------------------------------------- auto cycle --- */

const AUTO_DROP = dropProfile(LIFT_MAX, 0)
/** One whole auto cycle, seconds. */
export const CYCLE_S = REST_S + LIFT_S + HANG_S + AUTO_DROP.tEnd + SETTLE_S

function smooth(t: number): number {
  return t * t * (3 - 2 * t)
}

/** Seconds into the lift phase at which the lift reaches `l` (inverse of the ease). */
export function liftTimeAt(l: number): number {
  const target = Math.min(1, Math.max(0, l / LIFT_MAX))
  // Bisection on the monotone smoothstep: 30 halvings is far below a millimetre.
  let lo = 0
  let hi = 1
  for (let k = 0; k < 30; k += 1) {
    const mid = (lo + hi) / 2
    if (smooth(mid) < target) lo = mid
    else hi = mid
  }
  return ((lo + hi) / 2) * LIFT_S
}

/** The auto cycle `t` seconds after its anchor. Writes `out`. */
export function autoAt(t: number, out: LiftSample): LiftSample {
  let s = t % CYCLE_S
  if (s < 0) s += CYCLE_S
  if (s < REST_S) {
    out.l = 0
    out.v = 0
    out.phase = 'rest'
    return out
  }
  s -= REST_S
  if (s < LIFT_S) {
    const k = s / LIFT_S
    out.l = LIFT_MAX * smooth(k)
    out.v = (LIFT_MAX * 6 * k * (1 - k)) / LIFT_S
    out.phase = 'lift'
    return out
  }
  s -= LIFT_S
  if (s < HANG_S) {
    out.l = LIFT_MAX
    out.v = 0
    out.phase = 'hang'
    return out
  }
  s -= HANG_S
  if (s < AUTO_DROP.tEnd) {
    dropAt(AUTO_DROP, s, out)
    return out
  }
  s -= AUTO_DROP.tEnd
  const k = Math.min(1, s / SETTLE_S)
  out.l = BRAKE_STOP * (1 - smooth(k))
  out.v = (-BRAKE_STOP * 6 * k * (1 - k)) / SETTLE_S
  out.phase = 'settle'
  return out
}

/**
 * The anchor (seconds) that joins the cycle at lift `l`, at time `now`
 * (seconds): resting at the bottom, a short rest; part way up, the lift at
 * that height. No jump in height either way.
 */
export function autoAnchorFor(l: number, now: number, restLeft = 2): number {
  if (l <= 0.02) return now - (REST_S - restLeft)
  return now - REST_S - liftTimeAt(l)
}

/* ------------------------------------------------------------- manual --- */

/**
 * One manual step: `input` +1 up, -1 down, 0 coast to a stop. Speed eases
 * toward the asked-for speed at MANUAL_ACCEL, and is capped near each end so
 * the seat can always stop in the room left. Writes `out`.
 */
export function manualStep(l: number, v: number, input: number, dt: number, out: LiftSample): LiftSample {
  const want = input > 0 ? MANUAL_UP : input < 0 ? -MANUAL_DOWN : 0
  const dv = want - v
  const step = MANUAL_ACCEL * dt
  let nv = Math.abs(dv) <= step ? want : v + Math.sign(dv) * step
  // Never faster than can stop before the end it is heading for.
  const upRoom = Math.max(0, LIFT_MAX - l)
  const downRoom = Math.max(0, l)
  const upCap = Math.sqrt(2 * MANUAL_ACCEL * upRoom)
  const downCap = Math.sqrt(2 * MANUAL_ACCEL * downRoom)
  if (nv > upCap) nv = upCap
  if (nv < -downCap) nv = -downCap
  let nl = l + ((v + nv) / 2) * dt
  if (nl >= LIFT_MAX) {
    nl = LIFT_MAX
    if (nv > 0) nv = 0
  }
  if (nl <= 0) {
    nl = 0
    if (nv < 0) nv = 0
  }
  out.l = nl
  out.v = nv
  out.phase = Math.abs(nv) > 1e-3 || input !== 0 ? 'manual' : nl <= 0 ? 'rest' : 'hold'
  return out
}

/* -------------------------------------------------------------- lower --- */

/** Lowering from `l0` (speed `v0`), `t` seconds on: eases to LOWER_SPEED, then onto the deck. Writes `out`. */
export function lowerAt(l0: number, t: number, out: LiftSample): boolean {
  // Down at LOWER_SPEED, easing in over the last 2 m. Starting speed is not
  // carried: the seat was coasting or held when the rider asked to get off.
  const ease = 2
  const straight = Math.max(0, l0 - ease)
  const tStraight = straight / LOWER_SPEED
  // The eased tail: l = ease * (1 - smooth(k)), whose peak speed is 1.5 ease / T.
  // Matching LOWER_SPEED at its start would need a different curve; this tail
  // is short enough that the kink does not read.
  const tTail = (1.5 * Math.min(ease, l0)) / LOWER_SPEED
  if (t < tStraight) {
    out.l = l0 - LOWER_SPEED * t
    out.v = -LOWER_SPEED
    out.phase = 'lower'
    return false
  }
  const tail = Math.min(ease, l0)
  const k = tTail > 0 ? Math.min(1, (t - tStraight) / tTail) : 1
  out.l = tail * (1 - smooth(k))
  out.v = tTail > 0 ? (-tail * 6 * k * (1 - k)) / tTail : 0
  out.phase = k >= 1 ? 'rest' : 'lower'
  return k >= 1
}

/* ------------------------------------------------------------- record --- */

/**
 * A seat's state as it travels and as every client keeps it. Times are the
 * shared clock, ms.
 *
 *   m 'auto'    a = the cycle's anchor
 *   m 'manual'  (l, v) sampled at n; d true when a drop started AT that sample
 *   m 'lower'   lowering from (l, v) sampled at n
 */
export type SeatMode = 'auto' | 'manual' | 'lower'

export type SeatRecord = {
  m: SeatMode
  n: number
  l: number
  v: number
  a: number
  d: boolean
}

export function createSeatRecord(): SeatRecord {
  return { m: 'auto', n: 0, l: 0, v: 0, a: 0, d: false }
}

/** How long a manual sample is dead-reckoned for, s, before it is held. */
export const RECKON_S = 0.3

/**
 * Where a seat is at `nowMs`, from its record. Auto, drops and lowering are
 * exact; manual between samples is dead-reckoned for up to RECKON_S.
 */
export function seatAt(rec: SeatRecord, nowMs: number, out: LiftSample): LiftSample {
  const t = (nowMs - rec.n) / 1000
  if (rec.m === 'auto') return autoAt((nowMs - rec.a) / 1000, out)
  if (rec.m === 'lower') {
    lowerAt(rec.l, t, out)
    return out
  }
  if (rec.d) {
    dropAt(dropProfile(rec.l, rec.v), t, out)
    return out
  }
  const s = Math.min(Math.max(t, 0), RECKON_S)
  out.l = Math.min(LIFT_MAX, Math.max(0, rec.l + rec.v * s))
  out.v = t < RECKON_S ? rec.v : 0
  out.phase = Math.abs(out.v) > 1e-3 ? 'manual' : out.l <= 0 ? 'rest' : 'hold'
  return out
}

/** At the bottom: boarding and getting off happen only here. */
export const AT_BOTTOM = 0.05

export function atBottom(l: number): boolean {
  return l <= AT_BOTTOM
}

/* --------------------------------------------------------------- npcs --- */

/** Seats that carry a visitor of their own when nobody real is in them (0-based). */
export const NPC_SEATS: readonly number[] = [1, 4, 6]

/** Each NPC seat's own cycle anchor, s: spread round the cycle so they never move together. */
export function npcAnchor(seat: number): number {
  const k = NPC_SEATS.indexOf(seat)
  return k < 0 ? 0 : (k / NPC_SEATS.length) * CYCLE_S + 3.7 * k
}
