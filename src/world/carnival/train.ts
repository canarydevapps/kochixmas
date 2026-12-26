/**
 * THE MINI TRAIN: its loop, its timetable on the shared clock, where each
 * carriage and seat is, and the rider's pose. Pure numbers.
 *
 * THE LOOP is `site.TRACK`, a rounded rectangle over the zone's west half,
 * walked from the middle of its east straight (where the path crosses)
 * southwards past the station, i.e. clockwise seen from above. `s` is metres
 * along it, 0 .. TRACK_LENGTH.
 *
 * THE TIMETABLE. A cycle of `TRAIN_CYCLE_S`: standing at the station for
 * `DWELL_S` (people get on and off), then one full loop: `RAMP_S` pulling away,
 * cruising at `SPEED`, `RAMP_S` braking back into the station. The train runs
 * all day whether anyone rides or not. A rider who gets on during a dwell rides
 * exactly one loop and is set down when the train is back.
 */

import type { PoseOverride } from '../people/realPlayer'
import { TRACK, toWorld } from './site'

/* ---------------------------------------------------------------- loop --- */

type Segment =
  | { kind: 'line'; ax: number; az: number; bx: number; bz: number; length: number }
  | { kind: 'arc'; cx: number; cz: number; r: number; a0: number; a1: number; length: number }

const SEGMENTS: readonly Segment[] = (() => {
  const { cx: o, hx, hz, radius: R } = TRACK
  const ix = hx - R
  const iz = hz - R
  const out: Segment[] = []
  const line = (ax: number, az: number, bx: number, bz: number) =>
    out.push({ kind: 'line', ax: o + ax, az, bx: o + bx, bz, length: Math.hypot(bx - ax, bz - az) })
  const arc = (cx: number, cz: number, a0: number, a1: number) =>
    out.push({ kind: 'arc', cx: o + cx, cz, r: R, a0, a1, length: Math.abs(a1 - a0) * R })
  line(hx, 0, hx, iz)
  arc(ix, iz, 0, Math.PI * 0.5)
  line(ix, hz, -ix, hz)
  arc(-ix, iz, Math.PI * 0.5, Math.PI)
  line(-hx, iz, -hx, -iz)
  arc(-ix, -iz, Math.PI, Math.PI * 1.5)
  line(-ix, -hz, ix, -hz)
  arc(ix, -iz, Math.PI * 1.5, Math.PI * 2)
  line(hx, -iz, hx, 0)
  return out
})()

export const TRACK_LENGTH = SEGMENTS.reduce((sum, s) => sum + s.length, 0)

export type TrackPoint = { x: number; z: number; heading: number }

/** Local point and heading (controller convention) at `s` metres along the loop. Writes `out`. */
export function trackPointLocal(s: number, out: TrackPoint): TrackPoint {
  let u = ((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH
  for (const seg of SEGMENTS) {
    if (u > seg.length) {
      u -= seg.length
      continue
    }
    const k = seg.length > 0 ? u / seg.length : 0
    if (seg.kind === 'line') {
      out.x = seg.ax + (seg.bx - seg.ax) * k
      out.z = seg.az + (seg.bz - seg.az) * k
      out.heading = Math.atan2(-(seg.bx - seg.ax), -(seg.bz - seg.az))
    } else {
      const a = seg.a0 + (seg.a1 - seg.a0) * k
      out.x = seg.cx + Math.cos(a) * seg.r
      out.z = seg.cz + Math.sin(a) * seg.r
      // d/da (cos a, sin a) = (-sin a, cos a), times the sign of travel.
      const dir = Math.sign(seg.a1 - seg.a0)
      out.heading = Math.atan2(Math.sin(a) * dir, -Math.cos(a) * dir)
    }
    return out
  }
  return out
}

/** Nearest distance from a local point to the track's centreline (coarse, for tests and matching). */
export function distanceToTrack(lx: number, lz: number): number {
  const { cx, hx, hz, radius: R } = TRACK
  const ax = Math.abs(lx - cx)
  const qx = Math.max(ax - (hx - R), 0)
  const qz = Math.max(Math.abs(lz) - (hz - R), 0)
  const outer = Math.hypot(qx, qz) - R
  if (qx > 0 || qz > 0) return Math.abs(outer)
  // Inside the inner rectangle: to the nearest straight.
  return Math.min(hx - ax, hz - Math.abs(lz))
}

/* ----------------------------------------------------------- the train --- */

export const LOCO_LENGTH = 2.6
export const CAR_LENGTH = 2.2
export const COUPLING = 0.35
export const CARRIAGES = 3
export const SEATS_PER_CARRIAGE = 4
export const TRAIN_SEATS = CARRIAGES * SEATS_PER_CARRIAGE
export const TRAIN_WIDTH = 1.2

/** Centre of the loco and of carriage k, metres BEHIND the loco's centre. */
export const CAR_OFFSETS: readonly number[] = Array.from(
  { length: CARRIAGES + 1 },
  (_, k) => (k === 0 ? 0 : LOCO_LENGTH / 2 + COUPLING + CAR_LENGTH / 2 + (k - 1) * (CAR_LENGTH + COUPLING)),
)

/**
 * Where the loco's centre stops: 13.6 m down the east straight from the
 * crossing, so the loco stands at the platform's south end and the three
 * carriages behind it along the platform.
 */
export const STOP_S = 13.6

export const DWELL_S = 14
/** Cruise, m/s: a gentle 5.8 km/h, so one loop of the ~101 m track is about 66 s. */
export const SPEED = 1.6
export const RAMP_S = 3
/** One loop: the two ramps cover SPEED * RAMP_S between them, the rest is cruised. */
export const RUN_S = (TRACK_LENGTH - SPEED * RAMP_S) / SPEED + 2 * RAMP_S
export const TRAIN_CYCLE_S = DWELL_S + RUN_S

/** Last moment in a dwell a new rider may get on, seconds into the cycle. */
export const BOARD_UNTIL_S = DWELL_S - 1.5

/** Metres travelled `tau` seconds into the run (trapezoid speed). */
export function runDistance(tau: number): number {
  if (tau <= 0) return 0
  if (tau >= RUN_S) return TRACK_LENGTH
  const accel = SPEED / RAMP_S
  if (tau < RAMP_S) return 0.5 * accel * tau * tau
  const cruiseEnd = RUN_S - RAMP_S
  if (tau < cruiseEnd) return 0.5 * SPEED * RAMP_S + SPEED * (tau - RAMP_S)
  const k = RUN_S - tau
  return TRACK_LENGTH - 0.5 * accel * k * k
}

/** Seconds into the current cycle at shared ms `nowMs`. */
export function trainPhase(nowMs: number): number {
  const t = nowMs / 1000
  return ((t % TRAIN_CYCLE_S) + TRAIN_CYCLE_S) % TRAIN_CYCLE_S
}

/** Shared ms the current cycle began. */
export function trainCycleStart(nowMs: number): number {
  return nowMs - trainPhase(nowMs) * 1000
}

/** Is the train standing at the station, open to new riders? */
export function trainBoarding(nowMs: number): boolean {
  return trainPhase(nowMs) < BOARD_UNTIL_S
}

/** Seconds until the next train can be boarded (0 while boarding). */
export function trainDueIn(nowMs: number): number {
  const u = trainPhase(nowMs)
  return u < BOARD_UNTIL_S ? 0 : TRAIN_CYCLE_S - u
}

/** The loco's s at `nowMs`. */
export function locoS(nowMs: number): number {
  const u = trainPhase(nowMs)
  return STOP_S + (u < DWELL_S ? 0 : runDistance(u - DWELL_S))
}

/** Train speed, m/s, at `nowMs`. */
export function trainSpeed(nowMs: number): number {
  const u = trainPhase(nowMs) - DWELL_S
  if (u <= 0 || u >= RUN_S) return 0
  if (u < RAMP_S) return (SPEED * u) / RAMP_S
  if (u > RUN_S - RAMP_S) return (SPEED * (RUN_S - u)) / RAMP_S
  return SPEED
}

const front: TrackPoint = { x: 0, z: 0, heading: 0 }
const back: TrackPoint = { x: 0, z: 0, heading: 0 }

/**
 * Car k (0 the loco) at loco position `sLoco`: its centre, local frame, and
 * heading, from its two bogies (so it cuts the corners as a real car does).
 */
export function carPose(k: number, sLoco: number, out: TrackPoint): TrackPoint {
  const half = (k === 0 ? LOCO_LENGTH : CAR_LENGTH) * 0.36
  const s = sLoco - CAR_OFFSETS[k]
  trackPointLocal(s + half, front)
  trackPointLocal(s - half, back)
  out.x = (front.x + back.x) / 2
  out.z = (front.z + back.z) / 2
  out.heading = Math.atan2(-(front.x - back.x), -(front.z - back.z))
  return out
}

/** Seat j of a carriage: (along the direction of travel, to the right). */
export const SEAT_OFFSETS: readonly (readonly [number, number])[] = [
  [0.45, -0.29],
  [0.45, 0.29],
  [-0.5, -0.29],
  [-0.5, 0.29],
]
/** Bench pan over the ground. */
export const BENCH_PAN_Y = 0.66

const car: TrackPoint = { x: 0, z: 0, heading: 0 }

/** Train seat i (0..11) at `nowMs`: hips, world, and heading. Writes `out`. */
export function trainSeatPoint(i: number, nowMs: number, out: TrackPoint): TrackPoint {
  const k = 1 + Math.floor(i / SEATS_PER_CARRIAGE)
  const [a, b] = SEAT_OFFSETS[i % SEATS_PER_CARRIAGE]
  carPose(k, locoS(nowMs), car)
  const fx = -Math.sin(car.heading)
  const fz = -Math.cos(car.heading)
  const rx = Math.cos(car.heading)
  const rz = -Math.sin(car.heading)
  const [wx, wz] = toWorld(car.x + fx * a + rx * b, car.z + fz * a + rz * b)
  out.x = wx
  out.z = wz
  out.heading = car.heading
  return out
}

const seatScratch: TrackPoint = { x: 0, z: 0, heading: 0 }
const SIT_HIP = 0.345
const SIT_PITCH = -0.08

/** A figure `heightM` tall on train seat i at `nowMs`. Writes `out`. */
export function trainSeatPose(i: number, nowMs: number, heightM: number, out: PoseOverride): PoseOverride {
  trainSeatPoint(i, nowMs, seatScratch)
  const hipUp = SIT_HIP * heightM
  const fx = -Math.sin(seatScratch.heading)
  const fz = -Math.cos(seatScratch.heading)
  out.clip = 'sit'
  out.rate = 0.5
  out.pitch = SIT_PITCH
  out.heading = seatScratch.heading
  out.x = seatScratch.x - fx * hipUp * Math.sin(SIT_PITCH)
  out.z = seatScratch.z - fz * hipUp * Math.sin(SIT_PITCH)
  out.y = BENCH_PAN_Y + 0.04 - hipUp * Math.cos(SIT_PITCH)
  return out
}

/**
 * Which held train seat a remote figure at (x, z) is on, or -1: within 1.3 m
 * of where that seat is now or was up to 0.6 s ago (their drawn position lags).
 */
export function trainSeatAt(x: number, z: number, nowMs: number, held: (i: number) => boolean): number {
  let best = -1
  let bestD = 1.3
  for (let i = 0; i < TRAIN_SEATS; i += 1) {
    if (!held(i)) continue
    for (const lag of [0, 200, 400, 600]) {
      trainSeatPoint(i, nowMs - lag, seatScratch)
      const d = Math.hypot(seatScratch.x - x, seatScratch.z - z)
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
  }
  return best
}
