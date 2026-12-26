/**
 * THE WATER METRO FERRY'S ROUTINE: terminal -> the canal loop -> terminal, as
 * pure arithmetic.
 *
 * ONE BOAT, the sixth of the landing's rotation (`marine/trips/route.ts`:
 * five luxury yachts, then the Water Metro, a boat a minute, 6 min round):
 * dock at the Water Metro terminal and dwell, run north up the fairway and
 * into the canal under the Rainbow Bridge, stop at the Pappanji landing in
 * F7, carry on round the turn at D7/D8 and come back down the canal's other
 * side and home (`marine/trips/route.ts` has the loop and the owner's
 * words). People ride it (`marine/trips`).
 *
 * No three.js, no React: `FerryFleet.tsx` draws what `ferryAt` returns, the
 * trips module attaches riders to it, `water/calm.ts` reads the landing berth,
 * it passes under the fixed Rainbow Bridge, and `tests/unit/waterMetroFleet.test.ts` and
 * `tests/unit/tripRoute.test.ts` walk it in plain Node.
 *
 * ---------------------------------------------------------------------------
 * THE TIMETABLE -- one clock, every player sees the same boat.
 *
 * The clock is `serverNow() / 1000` (net/serverClock), the one the countdown
 * and midnight read, so every client in the room agrees. CYCLE = the
 * rotation, 6 minutes; she leaves the landing at her slot (`FERRY_SLOT`),
 * so her terminal departure is `FERRY_OFFSET` into it:
 *
 *   crab out      sideways off the berth into the fairway (10 s)
 *   pivot         on the spot onto the course (10 s)
 *   OUT           the fairway's outbound (eastern) lane north up x 138, into
 *                 M8/M7, west into the canal's north lane, under the bridge,
 *                 alongside the Pappanji landing -- speed set by the water:
 *                 `FERRY_OPEN_SPEED` in the open (solved, below), 7 in the
 *                 canal, 3 under the bridge, braking to a stop at the pontoon
 *   at the landing  the rotation's `LANDING_DWELL`, bow west, starboard side to
 *   BACK          west past the bay, the slow turn at D7/D8, east along the
 *                 south lane, under the bridge, out through M8 and down the
 *                 fairway's homebound lane (x 126) to the terminal's
 *   pivot, crab in  bow north and sideways onto the fenders (10 s + 10 s)
 *   at the terminal  what the rotation leaves: `TERMINAL_DWELL`
 *
 * The exact seconds are in `FERRY_TIMES` (printed by the tests).
 */

import { WM_FERRY } from './waterMetroSite'
import { FERRY_DOOR_Z } from './ferryModel'
import { gateOpenness } from '../yacht/yachtSite'
import {
  coursePose,
  crabLeg,
  holdLeg,
  makeCourse,
  pivotLeg,
  runLeg,
  trackEndYaw,
  wrap,
  type Course,
  type CoursePose,
  type Leg,
} from '../trips/course'
import { FERRY_GATE_X, LANDING_SITE } from '../trips/landingSite'
import {
  CANAL_SPEED,
  LANDING_DWELL as ROTATION_DWELL,
  loopLateral,
  loopSpeed,
  ROTATION,
  slotDeparture,
  SOUTH_LANE_Z,
  turnPoints,
} from '../trips/route'

export type Vec2 = readonly [number, number]

const mod = (a: number, n: number) => ((a % n) + n) % n

/* ------------------------------------------------------------ berths --- */

export type FerryBerth = {
  readonly id: 'terminal' | 'landing'
  /** Hull centre, world metres. */
  readonly x: number
  readonly z: number
  /** World yaw at the berth (local +z, the bow, -> (sin yaw, cos yaw)). */
  readonly yaw: number
}

/** Hull side to quay face, metres -- the terminal's figure. */
export const FERRY_FENDER = 0.6

/** At the terminal: exactly where the ferry has always lain (`WM_FERRY`), bow north. */
export const FERRY_TERMINAL_BERTH: FerryBerth = {
  id: 'terminal',
  x: WM_FERRY.x,
  z: WM_FERRY.z,
  yaw: WM_FERRY.yaw,
}

/**
 * At the Pappanji landing (`marine/trips/landingSite`): alongside the
 * pontoon's south face, bow WEST, her starboard door opposite the landing's
 * ferry gate. Her north side lies `FERRY_FENDER` off the face; this z is her
 * whole north lane up the canal.
 */
export const FERRY_LANDING_BERTH: FerryBerth = {
  id: 'landing',
  // Bow west: boat-local z runs to world -x, so the door at local z
  // FERRY_DOOR_Z is at world x = centre - FERRY_DOOR_Z.
  x: FERRY_GATE_X + FERRY_DOOR_Z,
  z: LANDING_SITE.faceZ + FERRY_FENDER + WM_FERRY.beam / 2,
  yaw: -Math.PI / 2,
}

/** Index 0 the terminal, 1 the landing. `FerryState.berth` indexes this. */
export const FERRY_BERTHS: readonly FerryBerth[] = [FERRY_TERMINAL_BERTH, FERRY_LANDING_BERTH]

/**
 * Where the ferry turns off the terminal: the fairway abeam the berth, 10.8 m
 * out. Pivoting there, its corners sweep a 9.49 m circle, which keeps them
 * 4.3 m off the pontoon roof's eave.
 */
const FAIRWAY_OFFSET = 10.8
export const TERMINAL_FAIRWAY: Vec2 = [FERRY_TERMINAL_BERTH.x + FAIRWAY_OFFSET, FERRY_TERMINAL_BERTH.z]

/**
 * The fairway between the terminal and the canal, one lane each way. Both
 * go round the east end of the jetty launches' loop (BOAT_LANES[3]) and west
 * of the cruise circuit (BOAT_LANES[4]): out up x 138, then north-west into
 * the canal's north lane at x ~116; home along the south lane to x ~122,
 * east of where the yachts turn off it for the jetty (x 112), and down x 126.
 */
const FAIRWAY_OUT: readonly Vec2[] = [TERMINAL_FAIRWAY, [113, -55], [138, -77], [138, -120], [127, -138]]
const FAIRWAY_BACK: readonly Vec2[] = [[122, SOUTH_LANE_Z], [127, -128], [126, -112], [126, -78], [124, -46], [106, -33], TERMINAL_FAIRWAY]

/* ---------------------------------------------------------- timetable --- */

/** One boat (the renderer instances whatever runs). */
export const FERRY_COUNT = 1
/** Her place in the landing's rotation: after the five yachts. */
export const FERRY_SLOT = 5

export const CYCLE = ROTATION
/** Seconds between her calls at either stop: the whole rotation. */
export const FERRY_HEADWAY = CYCLE
export const CRAB_OUT = 5
export const PIVOT = 6
export const CRAB_IN = 5
/** The least she lies at the terminal each rotation; her open-water speed is solved to give it. */
export const TERMINAL_MIN_DWELL = 14

const runOpts = (open: number, canal: number) => ({ radius: 18, vmax: loopSpeed(open, canal), aLat: loopLateral, accel: 1.0, brake: 0.8, smooth: 1.2 })

/** OUT: terminal fairway -> M8 -> M7 -> the north lane -> alongside the landing. */
const runOut = (open: number, canal: number) => {
  const b = FERRY_LANDING_BERTH
  return runLeg([...FAIRWAY_OUT, [116, b.z], [b.x, b.z]], runOpts(open, canal))
}

/** BACK: the landing -> D7, the turn, the south lane -> M8 -> the fairway -> the terminal's. */
const runBack = (open: number, canal: number) => {
  const b = FERRY_LANDING_BERTH
  return runLeg([[b.x, b.z], ...turnPoints(b.z), ...FAIRWAY_BACK], runOpts(open, canal))
}

const MAX_OPEN = 12

/** Her canal speed: the loop's. */
export const FERRY_CANAL_SPEED = CANAL_SPEED

/** The slowest open-water cruise (5..9 m/s) that leaves her `TERMINAL_MIN_DWELL` at the terminal. */
export const FERRY_OPEN_SPEED = (() => {
  // A pivot takes PIVOT + 1 s (`pivotFor`: its sweep over PIVOT - 2 s, plus the course's 3 s of easing).
  const fixed = CRAB_OUT + 2 * (PIVOT + 1) + CRAB_IN + ROTATION_DWELL
  const used = (v: number) => fixed + runOut(v, FERRY_CANAL_SPEED).duration + runBack(v, FERRY_CANAL_SPEED).duration
  let lo = 5
  let hi = MAX_OPEN
  if (used(hi) > CYCLE - TERMINAL_MIN_DWELL) throw new Error(`ferry routine cannot fit the ${CYCLE} s rotation (${used(hi).toFixed(1)} s: out ${runOut(hi, FERRY_CANAL_SPEED).duration.toFixed(1)}, back ${runBack(hi, FERRY_CANAL_SPEED).duration.toFixed(1)})`)
  if (used(lo) <= CYCLE - TERMINAL_MIN_DWELL) return lo
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2
    if (used(mid) > CYCLE - TERMINAL_MIN_DWELL) lo = mid
    else hi = mid
  }
  return hi
})()

const RUN_OUT = runOut(FERRY_OPEN_SPEED, FERRY_CANAL_SPEED)
const RUN_BACK = runBack(FERRY_OPEN_SPEED, FERRY_CANAL_SPEED)

const pivotFor = (at: Vec2, from: number, to: number) => {
  const delta = wrap(to - from)
  return pivotLeg(at, from, delta, Math.max(Math.abs(delta), 0.2) / (PIVOT - 2))
}

export type FerryPhase = 'moored' | 'unberthing' | 'turning' | 'underway' | 'berthing'

type Segment = { leg: Leg; phase: FerryPhase; berth: number; moored: boolean }

/** Seconds alongside the landing: the rotation's. */
export const LANDING_DWELL = ROTATION_DWELL

const SEGMENTS: readonly Segment[] = (() => {
  const t = FERRY_TERMINAL_BERTH
  const l = FERRY_LANDING_BERTH
  const outYaw = trackEndYaw(RUN_OUT.track, 0, false)
  const homeYaw = trackEndYaw(RUN_BACK.track, 1, false)
  const crabOut = crabLeg([t.x, t.z], TERMINAL_FAIRWAY, t.yaw, CRAB_OUT)
  const pivotOut = pivotFor(TERMINAL_FAIRWAY, t.yaw, outYaw)
  const pivotIn = pivotFor(TERMINAL_FAIRWAY, homeYaw, t.yaw)
  const crabIn = crabLeg(TERMINAL_FAIRWAY, [t.x, t.z], t.yaw, CRAB_IN)
  const moving: Segment[] = [
    { leg: crabOut, phase: 'unberthing', berth: 0, moored: false },
    { leg: pivotOut, phase: 'turning', berth: 0, moored: false },
    { leg: RUN_OUT, phase: 'underway', berth: 1, moored: false },
    { leg: holdLeg([l.x, l.z], l.yaw, LANDING_DWELL), phase: 'moored', berth: 1, moored: true },
    { leg: RUN_BACK, phase: 'underway', berth: 0, moored: false },
    { leg: pivotIn, phase: 'turning', berth: 0, moored: false },
    { leg: crabIn, phase: 'berthing', berth: 0, moored: false },
  ]
  const used = moving.reduce((s, m) => s + m.leg.duration, 0)
  if (used > CYCLE - TERMINAL_MIN_DWELL + 0.01) throw new Error(`ferry routine takes ${used.toFixed(1)} s of a ${CYCLE} s cycle`)
  moving.push({ leg: holdLeg([t.x, t.z], t.yaw, CYCLE - used), phase: 'moored', berth: 0, moored: true })
  return moving
})()

const COURSE: Course = makeCourse(SEGMENTS.map((s) => s.leg))

/** The moments of her routine, seconds after her terminal departure (which is `FERRY_OFFSET` into the cycle). */
export const FERRY_TIMES = {
  departTerminal: 0,
  arriveLanding: COURSE.starts[3],
  departLanding: COURSE.starts[4],
  arriveTerminal: COURSE.starts[7],
  outRun: RUN_OUT.duration,
  backRun: RUN_BACK.duration,
} as const

/** Seconds alongside the terminal each cycle. */
export const TERMINAL_DWELL = CYCLE - FERRY_TIMES.arriveTerminal

/** t mod CYCLE she leaves the terminal: so she leaves the landing at her rotation slot. */
export const FERRY_OFFSET = mod(slotDeparture(FERRY_SLOT) - FERRY_TIMES.departLanding, CYCLE)
/** Ferry `i`'s routine runs this many seconds into the cycle (there is one: `FERRY_OFFSET`). */
export function ferryOffset(ferry: number): number {
  return mod(FERRY_OFFSET + ferry * FERRY_HEADWAY, CYCLE)
}

/* ------------------------------------------------------------- courses --- */

/** A sample of a voyage: position, heading `h` ((cos h, sin h) in world x/z), signed curvature `k`. */
export type Pose = { x: number; z: number; h: number; k: number }

/** The voyage course of a run (0 out to the landing, 1 back home), for the tests and anyone drawing it. */
export function courseOf(leg: 0 | 1): { length: number; sample: (distance: number) => Pose } {
  const track = (leg === 0 ? RUN_OUT : RUN_BACK).track
  const at = (d: number, out: { x: number; z: number }) => {
    const s = track.s
    const dd = Math.max(0, Math.min(track.length, d))
    let lo = 0
    let hi = s.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (s[mid] <= dd) lo = mid
      else hi = mid
    }
    const span = s[hi] - s[lo]
    const k = span > 1e-9 ? (dd - s[lo]) / span : 0
    out.x = track.xs[lo] + (track.xs[hi] - track.xs[lo]) * k
    out.z = track.zs[lo] + (track.zs[hi] - track.zs[lo]) * k
  }
  const a = { x: 0, z: 0 }
  const b = { x: 0, z: 0 }
  const c = { x: 0, z: 0 }
  return {
    length: track.length,
    sample(d: number): Pose {
      const h = 1
      const d0 = Math.max(0, Math.min(track.length - 2 * h, d - h))
      at(d0, a)
      at(d0 + h, b)
      at(d0 + 2 * h, c)
      const h0 = Math.atan2(b.z - a.z, b.x - a.x)
      const h1 = Math.atan2(c.z - b.z, c.x - b.x)
      const k = wrap(h1 - h0) / h
      const heading = Math.atan2(c.z - a.z, c.x - a.x)
      at(d, b)
      return { x: b.x, z: b.z, h: heading, k }
    },
  }
}

/** Top speed of each run, m/s (out, back). */
export function cruiseSpeeds(): number[] {
  return [RUN_OUT, RUN_BACK].map((r) => r.speeds.reduce((m, v) => Math.max(m, v), 0))
}

/* --------------------------------------------------------------- state --- */

export type FerryState = {
  /** Hull centre on the waterline, world metres. */
  x: number
  z: number
  /** World yaw: local +z (the bow) points along (sin yaw, cos yaw). */
  yaw: number
  /** Speed over the water, m/s. */
  speed: number
  /** Signed lateral acceleration (speed x yaw rate), m/s^2, for a touch of heel. */
  lateral: number
  phase: FerryPhase
  /** Alongside and made fast: boarding is open. */
  moored: boolean
  /** The berth she is at, leaving, or making for: 0 the terminal, 1 the landing. */
  berth: number
}

export function makeFerryStates(): FerryState[] {
  return Array.from({ length: FERRY_COUNT }, () => ({
    x: FERRY_TERMINAL_BERTH.x,
    z: FERRY_TERMINAL_BERTH.z,
    yaw: FERRY_TERMINAL_BERTH.yaw,
    speed: 0,
    lateral: 0,
    phase: 'moored' as FerryPhase,
    moored: true,
    berth: 0,
  }))
}

const pose: CoursePose = { x: 0, z: 0, yaw: 0, speed: 0 }
const ahead: CoursePose = { x: 0, z: 0, yaw: 0, speed: 0 }

/** Ferry `ferry`'s state at `clock` seconds (any epoch -- `serverNow() / 1000`). */
export function ferryAt(ferry: number, clock: number, out: FerryState): FerryState {
  // Reduce to the cycle first: epoch seconds (~1.8e9) would eat float precision.
  const t = mod(mod(clock, CYCLE) - ferryOffset(ferry), CYCLE)
  let i = SEGMENTS.length - 1
  for (let k = 0; k < SEGMENTS.length; k += 1) {
    if (t < COURSE.starts[k] + SEGMENTS[k].leg.duration) {
      i = k
      break
    }
  }
  coursePose(COURSE, t, pose)
  const seg = SEGMENTS[i]
  out.x = pose.x
  out.z = pose.z
  out.yaw = pose.yaw
  out.speed = Math.abs(pose.speed)
  out.phase = seg.phase
  out.moored = seg.moored
  out.berth = seg.berth
  out.lateral = 0
  if (seg.phase === 'underway') {
    coursePose(COURSE, Math.min(t + 0.25, COURSE.starts[i] + seg.leg.duration), ahead)
    out.lateral = (out.speed * wrap(ahead.yaw - pose.yaw)) / 0.25
  }
  return out
}

/**
 * How far open ferry `ferry`'s sliding side doors are at `clock` (0 shut, 1
 * open): sliding open over 1.5 s once she is made fast at either stop, shut
 * again 2 s before she casts off (`yachtSite.gateOpenness`, the same rule as
 * the yachts' gates). Shut under way.
 */
export function ferryGateAt(ferry: number, clock: number): number {
  const t = mod(mod(clock, CYCLE) - ferryOffset(ferry), CYCLE)
  if (t >= FERRY_TIMES.arriveTerminal) return gateOpenness(t - FERRY_TIMES.arriveTerminal, CYCLE - t)
  if (t >= FERRY_TIMES.arriveLanding && t < FERRY_TIMES.departLanding) {
    return gateOpenness(t - FERRY_TIMES.arriveLanding, FERRY_TIMES.departLanding - t)
  }
  return 0
}

/** Every ferry at `clock` seconds, written into `out` (allocation-free per frame). */
export function ferryFleetAt(clock: number, out: FerryState[] = makeFerryStates()): FerryState[] {
  for (let i = 0; i < FERRY_COUNT; i += 1) ferryAt(i, clock, out[i])
  return out
}

/**
 * Clock seconds of ferry `ferry`'s next departure (from either stop) at or
 * after `clock`, same epoch as `clock`. For a ride prompt or a departure bell.
 */
export function nextDepartureAt(ferry: number, clock: number): number {
  const t = mod(clock - ferryOffset(ferry), CYCLE)
  const base = clock - t
  if (t <= 0) return base
  if (t <= FERRY_TIMES.departLanding) return base + FERRY_TIMES.departLanding
  return base + CYCLE
}

/** Clock seconds ferry `ferry` is next alongside `stop` (0 the terminal, 1 the landing), at or after `clock`. */
export function ferryNextArrivalAt(stop: number, clock: number, ferry = 0): number {
  const at = stop === 1 ? FERRY_TIMES.arriveLanding : FERRY_TIMES.arriveTerminal
  const t = mod(clock - ferryOffset(ferry), CYCLE)
  const base = clock - t
  return t <= at ? base + at : base + CYCLE + at
}
