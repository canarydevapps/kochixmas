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
 *           lift to the top, a hang, a free fall, hard braking, a quick
 *           settle back onto the deck, and round again. Deterministic.
 *   manual  the rider holds up / down (smooth, speed-limited, slowing to stop
 *           at either end). A DROP from wherever the seat is is a free fall
 *           with the same braking as the cycle, stopping at BRAKE_STOP, and is
 *           deterministic from where it started.
 *   lower   going down to let the rider off: a quick, smooth descent to the
 *           deck. Deterministic from where (and how fast) it started.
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

/** Auto cycle, seconds. (The settle's length is worked out from the descent below: SETTLE_S.) */
export const REST_S = 6
export const LIFT_S = 16
export const HANG_S = 4

/*
 * GOING UP IS SLOW, COMING DOWN IS NOT. Every controlled descent (getting
 * off, the cycle's settle, manual down) runs at three times its first speed;
 * the climb is as it always was. The descents stay inside the ride's own
 * envelope: never speeding up downward harder than gravity (the seat never
 * pulls away from its rider), never slowing harder than the drop's brakes.
 */

/** Manual: top speeds up and down, and the climb's acceleration, m/s and m/s^2. */
export const MANUAL_UP = 5
/** 3 x 6 m/s. */
export const MANUAL_DOWN = 18
export const MANUAL_ACCEL = 3
/** Manual: picking up speed downward, m/s^2 (3 x the climb's, so top speed comes as soon as ever). */
export const MANUAL_DOWN_ACCEL = 3 * MANUAL_ACCEL
/**
 * Manual: slowing a descent, m/s^2: on letting go, and near the deck. 2/pi of
 * the brakes, so that a rider who asks to get off at full speed can always be
 * stopped by the lowering (`descentProfile`) within the brakes' peak.
 */
export const MANUAL_BRAKE = (2 * BRAKE) / Math.PI
/** Lowering to let the rider off, cruise speed, m/s (3 x 3.5). */
export const LOWER_SPEED = 10.5
/** Lowering and settling: peak acceleration downward, m/s^2 (raised-cosine ramps, so smooth at both ends). */
export const DESCENT_ACCEL = G
/** Lowering and settling: peak deceleration, m/s^2: the drop's brakes, never harder. */
export const DESCENT_BRAKE = BRAKE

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

/* ------------------------------------------------------------ descent --- */

/**
 * A controlled descent onto the deck from lift `l0` moving at `v0` (+ up):
 * a raised-cosine ramp to the cruise speed (peak DESCENT_ACCEL), a cruise at
 * LOWER_SPEED, a raised-cosine ramp to a stop exactly on the deck (peak
 * DESCENT_BRAKE). Raised cosines start and end with no acceleration, so there
 * is no jolt anywhere, touchdown included. Too short to reach the cruise
 * speed, the two ramps meet at a lower peak. Speeds are kept as `u`, metres a
 * second DOWNWARD.
 *
 * A ramp from speed a to b over T, peak acceleration P, has T = pi |b - a| / (2P)
 * and covers (a + b) T / 2.
 */
export type DescentProfile = {
  l0: number
  u0: number
  /** The peak (cruise) speed, m/s down. */
  up: number
  /** The first ramp's length, s, and its distance, m. */
  t1: number
  d1: number
  /** The cruise's length, s. */
  tc: number
  /** The last ramp's length, s, and its distance, m (from its start to the deck). */
  t2: number
  d2: number
  tEnd: number
}

/** Distance down a raised-cosine ramp from speed `a` to `b` over `T`, `t` seconds in. */
function rampDist(a: number, b: number, T: number, t: number): number {
  if (T <= 0) return 0
  const w = Math.PI / T
  return a * t + ((b - a) / 2) * (t - Math.sin(w * t) / w)
}

function rampSpeed(a: number, b: number, T: number, t: number): number {
  if (T <= 0) return b
  return a + ((b - a) * (1 - Math.cos((Math.PI * t) / T))) / 2
}

/** Distance a raised-cosine stop from `u` (m/s down) at DESCENT_BRAKE takes, m. */
export function descentStopDistance(u: number): number {
  return (Math.PI * u * u) / (4 * DESCENT_BRAKE)
}

export function descentProfile(l0: number, v0: number): DescentProfile {
  const l = Math.max(0, l0)
  const u0 = -v0
  const A = DESCENT_ACCEL
  const B = DESCENT_BRAKE
  const V = LOWER_SPEED
  // Already coming down too fast to stop within the brakes' peak (only from a
  // rounded-off record): one ramp straight to the deck, a touch firmer.
  if (u0 > 0 && descentStopDistance(u0) >= l) {
    const t2 = l > 0 ? (2 * l) / u0 : 0
    return { l0: l, u0, up: u0, t1: 0, d1: 0, tc: 0, t2, d2: l, tEnd: t2 }
  }
  const quarter = Math.PI / 4
  // Ramp to V (speeding up at A, or slowing at B when faster than V), then stop.
  const toV = V >= u0 ? (quarter * (V * V - u0 * u0)) / A : (quarter * (u0 * u0 - V * V)) / B
  const full = toV + descentStopDistance(V)
  let up = V
  let cruise = l - full
  if (cruise < 0) {
    // Short (so u0 < V): the two ramps meet at `up`, from
    // pi (up^2 - u0^2) / 4A + pi up^2 / 4B = l.
    up = Math.sqrt((l + (quarter * u0 * u0) / A) / (quarter * (1 / A + 1 / B)))
    cruise = 0
  }
  const t1 = (Math.PI * Math.abs(up - u0)) / (2 * (up >= u0 ? A : B))
  const d1 = ((u0 + up) / 2) * t1
  const tc = up > 0 ? cruise / up : 0
  const t2 = (Math.PI * up) / (2 * B)
  const d2 = (up / 2) * t2
  return { l0: l, u0, up, t1, d1, tc, t2, d2, tEnd: t1 + tc + t2 }
}

/** A descent `t` seconds after it began. Writes `out` (phase left to the caller); `done` when on the deck. */
export function descentAt(p: DescentProfile, t: number, out: LiftSample): boolean {
  if (t >= p.tEnd) {
    out.l = 0
    out.v = 0
    return true
  }
  if (t <= 0) {
    out.l = p.l0
    out.v = -p.u0
    return false
  }
  if (t < p.t1) {
    out.l = p.l0 - rampDist(p.u0, p.up, p.t1, t)
    out.v = -rampSpeed(p.u0, p.up, p.t1, t)
    return false
  }
  if (t < p.t1 + p.tc) {
    // The cruise ends where the last ramp starts, d2 above the deck.
    out.l = p.d2 + p.up * (p.t1 + p.tc - t)
    out.v = -p.up
    return false
  }
  // Measured from the deck, so it lands exactly on it and never under.
  const s = t - p.t1 - p.tc
  out.l = Math.max(0, p.d2 - rampDist(p.up, 0, p.t2, s))
  out.v = -rampSpeed(p.up, 0, p.t2, s)
  return false
}

/* --------------------------------------------------------- auto cycle --- */

const AUTO_DROP = dropProfile(LIFT_MAX, 0)
/** The cycle's settle: from the brake stop onto the deck, as a descent. */
const SETTLE = descentProfile(BRAKE_STOP, 0)
/** The settle's length, seconds. */
export const SETTLE_S = SETTLE.tEnd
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
  descentAt(SETTLE, s, out)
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
 * toward the asked-for speed: anything to do with climbing at MANUAL_ACCEL
 * (as it always was), picking up speed downward at MANUAL_DOWN_ACCEL, slowing
 * a descent at MANUAL_BRAKE. It is capped near each end so the seat can
 * always stop in the room left. Writes `out`.
 */
export function manualStep(l: number, v: number, input: number, dt: number, out: LiftSample): LiftSample {
  const want = input > 0 ? MANUAL_UP : input < 0 ? -MANUAL_DOWN : 0
  const dv = want - v
  const climbing = v > 0 || (v === 0 && want > 0)
  const rate = climbing ? MANUAL_ACCEL : dv < 0 ? MANUAL_DOWN_ACCEL : MANUAL_BRAKE
  const step = rate * dt
  let nv = Math.abs(dv) <= step ? want : v + Math.sign(dv) * step
  // A descent brakes to a stop; the climb after it starts at the climb's own pace.
  if (v < 0 && nv > 0) nv = 0
  // Never faster than can stop before the end it is heading for.
  const upRoom = Math.max(0, LIFT_MAX - l)
  const downRoom = Math.max(0, l)
  const upCap = Math.sqrt(2 * MANUAL_ACCEL * upRoom)
  const downCap = Math.sqrt(2 * MANUAL_BRAKE * downRoom)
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

/**
 * Lowering from `l0` moving at `v0` (+ up), `t` seconds on: the descent
 * (`descentProfile`), carrying the speed the seat had so it never jerks.
 * Writes `out`; `done` on the deck.
 */
export function lowerAt(l0: number, t: number, out: LiftSample, v0 = 0): boolean {
  const done = descentAt(descentProfile(l0, v0), t, out)
  out.phase = done ? 'rest' : 'lower'
  return done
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
    lowerAt(rec.l, t, out, rec.v)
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
