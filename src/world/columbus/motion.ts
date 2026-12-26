/**
 * HOW THE COLUMBUS SWINGS. Pure functions of the shared world clock
 * (`serverNow()`, ms): no three.js, no React, no clock of its own. Every
 * client evaluates the same angle from the same time, so the boat somebody
 * rides is where everybody else sees it. The room server keeps the same
 * cycle numbers (`server/columbus.mjs`: CB_CYCLE_MS, CB_BOARD_MS, CB_EPOCH_MS)
 * to know when boarding is open.
 *
 * ONE CYCLE, CYCLE_S long, from the epoch, over and over:
 *
 *   boarding   BOARD_S at rest, the gates open, the lap bars up; the bars
 *              come down over its last seconds.
 *   building   pumped up over BUILD_SWINGS whole swings, the amplitude
 *              growing smoothly from nothing to MAX_SWING (75 degrees).
 *   holding    HOLD_SWINGS whole swings at full amplitude.
 *   slowing    SLOW_SWINGS whole swings, the amplitude dying away to rest.
 *   unloading  at rest; the bars go up, the riders get off.
 *
 * THE SWING is a pendulum's: angle(t) = A(t) sin(w t), with w = 2 pi / PERIOD_S
 * and PERIOD_S = 2 pi sqrt(ARM / g) = 6.65 s for the 11 m arm. A(t) is a
 * smootherstep ramp (zero slope AND zero curvature at both ends), and every
 * phase of the swing is a whole number of periods, so the angle, the angular
 * speed and the angular acceleration are all continuous: at every phase
 * boundary, at the start and end of the swing (A = 0 there) and at the cycle's
 * wrap (rest meets rest). The peak is never more than A, never more than
 * MAX_SWING.
 */

import { GRAVITY } from '../avatar/physics/gravity'
import { ARM, MAX_SWING } from './site'

/* ------------------------------------------------------------ numbers --- */

/** The pendulum's period, seconds: 2 pi sqrt(L / g). */
export const PERIOD_S = 2 * Math.PI * Math.sqrt(ARM / GRAVITY)
export const OMEGA = (2 * Math.PI) / PERIOD_S

export const BUILD_SWINGS = 4
export const HOLD_SWINGS = 4
export const SLOW_SWINGS = 4
export const BUILD_S = BUILD_SWINGS * PERIOD_S
export const HOLD_S = HOLD_SWINGS * PERIOD_S
export const SLOW_S = SLOW_SWINGS * PERIOD_S
/** The whole swing, seconds. */
export const SWING_S = BUILD_S + HOLD_S + SLOW_S

/** Boarding, seconds, from the cycle's start. */
export const BOARD_S = 15
/** The whole cycle, seconds: a whole number, so the server can keep it in ms. */
export const CYCLE_S = 104
/** Unloading: what is left of the cycle. */
export const UNLOAD_S = CYCLE_S - BOARD_S - SWING_S
/** The cycle's epoch on the shared clock, ms. */
export const EPOCH_MS = 7_000

/** Boarding closes this long before the swing starts (the bars come down). */
export const BOARD_CLOSE_S = 2.5
/** The lap bars come down over this long, ending this far before the swing. */
export const BARS_DOWN_S = 1.8
export const BARS_DOWN_LEAD_S = 0.4
/** After the swing: the bars go up over this long, then the riders get off. */
export const BARS_UP_S = 1.2
export const GET_OFF_S = 1.6
/** The boarding gates: closed by this long before the swing, open again this long into unloading. */
export const GATES_CLOSED_LEAD_S = 1.2
export const GATES_MOVE_S = 1.4
export const GATES_OPEN_AFTER_S = 0.6

export type ColumbusPhase = 'boarding' | 'building' | 'holding' | 'slowing' | 'unloading'

export type SwingSample = {
  /** The cycle's number since the epoch. */
  cycle: number
  /** Seconds into the cycle. */
  t: number
  phase: ColumbusPhase
  /** Seconds into the phase, and left in it. */
  phaseT: number
  phaseLeft: number
  /** The swing angle, radians (+ toward +u, bow up), and its rate, rad/s, and acceleration, rad/s^2. */
  angle: number
  omega: number
  alpha: number
  /** The envelope: the amplitude now, radians. */
  amp: number
  /** Lap bars: 0 up (open) .. 1 down (closed). */
  bars: number
  /** Boarding gates: 0 closed .. 1 open. */
  gates: number
}

export function createSwingSample(): SwingSample {
  return { cycle: 0, t: 0, phase: 'boarding', phaseT: 0, phaseLeft: BOARD_S, angle: 0, omega: 0, alpha: 0, amp: 0, bars: 0, gates: 1 }
}

/* ----------------------------------------------------------- envelope --- */

/** Smootherstep and its first two derivatives (in its own variable). */
function ease(k: number): number {
  return k * k * k * (k * (6 * k - 15) + 10)
}
function easeD(k: number): number {
  return 30 * k * k * (k - 1) * (k - 1)
}
function easeDD(k: number): number {
  return 60 * k * (k - 1) * (2 * k - 1)
}

function smooth(k: number): number {
  const c = Math.min(1, Math.max(0, k))
  return c * c * (3 - 2 * c)
}

/** The amplitude `s` seconds into the swing, and its first two time derivatives. Writes `out`. */
export function envelopeAt(s: number, out: { a: number; da: number; dda: number }): { a: number; da: number; dda: number } {
  if (s <= 0 || s >= SWING_S) {
    out.a = 0
    out.da = 0
    out.dda = 0
  } else if (s < BUILD_S) {
    const k = s / BUILD_S
    out.a = MAX_SWING * ease(k)
    out.da = (MAX_SWING * easeD(k)) / BUILD_S
    out.dda = (MAX_SWING * easeDD(k)) / (BUILD_S * BUILD_S)
  } else if (s < BUILD_S + HOLD_S) {
    out.a = MAX_SWING
    out.da = 0
    out.dda = 0
  } else {
    const k = (s - BUILD_S - HOLD_S) / SLOW_S
    out.a = MAX_SWING * (1 - ease(k))
    out.da = (-MAX_SWING * easeD(k)) / SLOW_S
    out.dda = (-MAX_SWING * easeDD(k)) / (SLOW_S * SLOW_S)
  }
  return out
}

const env = { a: 0, da: 0, dda: 0 }

/* -------------------------------------------------------------- clock --- */

/** Cycle number and seconds into it at shared-clock time `nowMs`. */
export function cycleOf(nowMs: number): number {
  return Math.floor((nowMs - EPOCH_MS) / (CYCLE_S * 1000))
}

export function cycleTime(nowMs: number): number {
  const ms = nowMs - EPOCH_MS
  const c = Math.floor(ms / (CYCLE_S * 1000))
  return (ms - c * CYCLE_S * 1000) / 1000
}

/** Shared-clock ms the given cycle starts (its boarding opens). */
export function cycleStartMs(cycle: number): number {
  return EPOCH_MS + cycle * CYCLE_S * 1000
}

/** The swing `t` seconds into a cycle. Writes `out`. */
export function swingAtCycleTime(t: number, out: SwingSample): SwingSample {
  const s = t - BOARD_S
  envelopeAt(s, env)
  const w = OMEGA
  if (s > 0 && s < SWING_S) {
    const sn = Math.sin(w * s)
    const cs = Math.cos(w * s)
    out.angle = env.a * sn
    out.omega = env.da * sn + env.a * w * cs
    out.alpha = env.dda * sn + 2 * env.da * w * cs - env.a * w * w * sn
  } else {
    out.angle = 0
    out.omega = 0
    out.alpha = 0
  }
  out.amp = env.a
  out.t = t
  if (t < BOARD_S) {
    out.phase = 'boarding'
    out.phaseT = t
    out.phaseLeft = BOARD_S - t
  } else if (s < BUILD_S) {
    out.phase = 'building'
    out.phaseT = s
    out.phaseLeft = BUILD_S - s
  } else if (s < BUILD_S + HOLD_S) {
    out.phase = 'holding'
    out.phaseT = s - BUILD_S
    out.phaseLeft = BUILD_S + HOLD_S - s
  } else if (s < SWING_S) {
    out.phase = 'slowing'
    out.phaseT = s - BUILD_S - HOLD_S
    out.phaseLeft = SWING_S - s
  } else {
    out.phase = 'unloading'
    out.phaseT = s - SWING_S
    out.phaseLeft = CYCLE_S - t
  }
  out.bars = barsAt(t)
  out.gates = gatesAt(t)
  return out
}

/** The swing at shared-clock time `nowMs`. Writes `out`. */
export function swingAt(nowMs: number, out: SwingSample): SwingSample {
  out.cycle = cycleOf(nowMs)
  return swingAtCycleTime(cycleTime(nowMs), out)
}

/** Lap bars `t` seconds into the cycle: 0 up .. 1 down. */
export function barsAt(t: number): number {
  const downEnd = BOARD_S - BARS_DOWN_LEAD_S
  const downStart = downEnd - BARS_DOWN_S
  if (t < downStart) return 0
  if (t < downEnd) return smooth((t - downStart) / BARS_DOWN_S)
  const up = BOARD_S + SWING_S
  if (t < up) return 1
  return 1 - smooth((t - up) / BARS_UP_S)
}

/** Boarding gates `t` seconds into the cycle: 0 closed .. 1 open. */
export function gatesAt(t: number): number {
  const shut = BOARD_S - GATES_CLOSED_LEAD_S
  if (t < shut - GATES_MOVE_S) return 1
  if (t < shut) return 1 - smooth((t - (shut - GATES_MOVE_S)) / GATES_MOVE_S)
  const open = BOARD_S + SWING_S + GATES_OPEN_AFTER_S
  if (t < open) return 0
  return smooth((t - open) / GATES_MOVE_S)
}

/** May a new rider take a seat `t` seconds into the cycle? */
export function boardingOpenAt(t: number): boolean {
  return t < BOARD_S - BOARD_CLOSE_S
}

/** Seconds from `nowMs` until the next boarding opens (0 while it is open). */
export function secondsToBoarding(nowMs: number): number {
  const t = cycleTime(nowMs)
  if (boardingOpenAt(t)) return 0
  return CYCLE_S - t
}

/** Seconds from `nowMs` until the swing starts this cycle (0 once it has). */
export function secondsToStart(nowMs: number): number {
  return Math.max(0, BOARD_S - cycleTime(nowMs))
}

/** Is it time for this cycle's riders to get off? (`t` seconds into the cycle.) */
export function getOffDue(t: number): boolean {
  return t >= BOARD_S + SWING_S + GET_OFF_S
}

/* ------------------------------------------------------- turning points --- */

/** The swing's turning points (the ends of each swing) are at s = (2k + 1) PERIOD / 4. */
export const TURNS_PER_CYCLE = 2 * (BUILD_SWINGS + HOLD_SWINGS + SLOW_SWINGS)

/** Seconds into the cycle of turning point k (0 .. TURNS_PER_CYCLE - 1). */
export function turnTime(k: number): number {
  return BOARD_S + ((2 * k + 1) * PERIOD_S) / 4
}

/** The amplitude at turning point k, radians. */
export function turnAmplitude(k: number): number {
  return envelopeAt(turnTime(k) - BOARD_S, env).a
}

/** Bottom passages (the fastest moments) are at s = k PERIOD / 2, k = 1 .. TURNS_PER_CYCLE - 1. */
export function bottomTime(k: number): number {
  return BOARD_S + (k * PERIOD_S) / 2
}

/* --------------------------------------------------------------- npcs --- */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type NpcCrew = {
  cycle: number
  /** Per seat: rides this cycle. */
  on: Uint8Array
  /** Per seat: seconds into boarding it sits down, and into unloading it gets off. */
  sitAt: Float32Array
  offAt: Float32Array
  /** Per seat: the visitor's height, metres. */
  height: Float32Array
}

/** NPC visitors per cycle: between these many. */
export const NPC_MIN = 12
export const NPC_MAX = 20

/** The ride's own visitors for `cycle`: which seats, when they sit and leave, how tall. Deterministic. */
export function npcCrew(cycle: number, seats: number, out?: NpcCrew): NpcCrew {
  const crew: NpcCrew = out ?? {
    cycle,
    on: new Uint8Array(seats),
    sitAt: new Float32Array(seats),
    offAt: new Float32Array(seats),
    height: new Float32Array(seats),
  }
  crew.cycle = cycle
  crew.on.fill(0)
  const rng = mulberry32((cycle * 2654435761) ^ 0xc0170b05)
  const count = NPC_MIN + Math.floor(rng() * (NPC_MAX - NPC_MIN + 1))
  const order = Array.from({ length: seats }, (_, i) => i)
  for (let i = seats - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = order[i]
    order[i] = order[j]
    order[j] = tmp
  }
  for (let k = 0; k < seats; k += 1) {
    const i = order[k]
    crew.on[i] = k < count ? 1 : 0
    crew.sitAt[i] = 0.8 + rng() * (BOARD_S - BOARD_CLOSE_S - 2)
    crew.offAt[i] = GET_OFF_S + rng() * 3.2
    crew.height[i] = 1.52 + rng() * 0.3
  }
  return crew
}

/** Is NPC seat `i` of `crew` occupied `t` seconds into the cycle? */
export function npcSeated(crew: NpcCrew, i: number, t: number): boolean {
  if (crew.on[i] === 0) return false
  if (t < BOARD_S) return t >= crew.sitAt[i]
  if (t < BOARD_S + SWING_S) return true
  return t - BOARD_S - SWING_S < crew.offAt[i]
}
