/**
 * THE CAROUSEL'S MOTION, on the shared clock: how far round it has turned,
 * where each seat is, how high each animal rides on its pole, and the rider's
 * pose. Pure numbers; every client computes the same from `serverNow()`.
 *
 * THE SCHEDULE. A cycle of `CYCLE_S`: standing for `REST_S` (people get on),
 * winding up over `RAMP_S`, turning at `OMEGA` for `RUN_S`, winding down over
 * `RAMP_S`. The angle is closed form (whole cycles times the angle of one, plus
 * the part of this one), so a late joiner is at the same angle at once.
 *
 * THE SEATS. Twelve animals on the outer ring (`CAROUSEL.animalR`): horses,
 * and every third one a Kerala temple elephant. Two chariots on the inner ring
 * (`CAROUSEL.chariotR`), two seats each. Sixteen in all.
 *
 * FRAME. The rotor turns about +y by `angle` (three's rotation.y): a local
 * point (lx, lz) on the deck is at (lx cos + lz sin, -lx sin + lz cos) from the
 * centre. Positive angle turns it anticlockwise seen from above.
 */

import type { PoseOverride } from '../people/realPlayer'
import { CAROUSEL, toWorld } from './site'

export const REST_S = 7
export const RAMP_S = 5
export const RUN_S = 43
export const CYCLE_S = REST_S + 2 * RAMP_S + RUN_S
/** Top speed, rad/s: one turn in 15 s, a carousel's stately 4 rpm. */
export const OMEGA = 0.42
/** Angle turned in one whole cycle (the two ramps add one ramp's worth). */
export const CYCLE_ANGLE = OMEGA * (RUN_S + RAMP_S)

export const ANIMAL_COUNT = 12
export const CHARIOT_COUNT = 2
export const SEATS_PER_CHARIOT = 2
export const CAROUSEL_SEATS = ANIMAL_COUNT + CHARIOT_COUNT * SEATS_PER_CHARIOT

/** How long a go on the carousel lasts, seconds. */
export const CAROUSEL_RIDE_S = 50

export type AnimalKind = 'horse' | 'elephant'

/** Animal i's kind: every third an elephant. */
export function animalKind(i: number): AnimalKind {
  return i % 3 === 2 ? 'elephant' : 'horse'
}

/** Rotor angle (rad, unbounded) at shared-clock ms `nowMs`. */
export function carouselAngle(nowMs: number): number {
  const t = nowMs / 1000
  const n = Math.floor(t / CYCLE_S)
  const u = t - n * CYCLE_S
  let a: number
  if (u < REST_S) a = 0
  else if (u < REST_S + RAMP_S) {
    const k = u - REST_S
    a = (OMEGA * k * k) / (2 * RAMP_S)
  } else if (u < REST_S + RAMP_S + RUN_S) a = (OMEGA * RAMP_S) / 2 + OMEGA * (u - REST_S - RAMP_S)
  else {
    const k = u - REST_S - RAMP_S - RUN_S
    a = (OMEGA * RAMP_S) / 2 + OMEGA * RUN_S + OMEGA * k - (OMEGA * k * k) / (2 * RAMP_S)
  }
  // Whole cycles wrapped to one turn, so the angle stays small (n ~ 3e7: still 1e-7 rad exact).
  return ((n * CYCLE_ANGLE) % (Math.PI * 2)) + a
}

/** Angular speed, rad/s, at `nowMs`. */
export function carouselSpeed(nowMs: number): number {
  const u = ((nowMs / 1000) % CYCLE_S + CYCLE_S) % CYCLE_S
  if (u < REST_S) return 0
  if (u < REST_S + RAMP_S) return (OMEGA * (u - REST_S)) / RAMP_S
  if (u < REST_S + RAMP_S + RUN_S) return OMEGA
  return OMEGA * (1 - (u - REST_S - RAMP_S - RUN_S) / RAMP_S)
}

/** Is the carousel standing still (people may step on)? */
export function carouselResting(nowMs: number): boolean {
  return carouselSpeed(nowMs) === 0
}

/* ---------------------------------------------------------------- seats --- */

export type CarouselSeat = {
  /** Deck-local angle of the seat, rad, and its radius. */
  phi: number
  r: number
  /** 'horse' | 'elephant' for the animals, 'chariot' for a bench seat. */
  kind: AnimalKind | 'chariot'
  /** Animal index (0..11) or chariot index (0..1). */
  piece: number
  /** Along the direction of travel (+) from the piece's middle, metres (chariot seats sit side by side: 0). */
  lateral: number
}

/** The sixteen seats in deck-local terms. */
export const CAROUSEL_SEAT_TABLE: readonly CarouselSeat[] = (() => {
  const out: CarouselSeat[] = []
  for (let i = 0; i < ANIMAL_COUNT; i += 1) {
    out.push({ phi: (i / ANIMAL_COUNT) * Math.PI * 2, r: CAROUSEL.animalR, kind: animalKind(i), piece: i, lateral: 0 })
  }
  for (let c = 0; c < CHARIOT_COUNT; c += 1) {
    const phi = (c / CHARIOT_COUNT) * Math.PI * 2 + Math.PI / ANIMAL_COUNT
    for (let s = 0; s < SEATS_PER_CHARIOT; s += 1) {
      // Side by side across the chariot: one nearer the column, one nearer the rim.
      out.push({ phi, r: CAROUSEL.chariotR + (s === 0 ? -0.3 : 0.3), kind: 'chariot', piece: c, lateral: s === 0 ? -0.3 : 0.3 })
    }
  }
  return out
})()

/** Deck height of the saddle (where the hips go) of an animal at rest, metres over the ground. */
export const SADDLE_Y = 1.45
/** How far an animal rides up and down its pole. */
export const BOB = 0.2
/** Chariot bench pan, over the ground. */
export const CHARIOT_PAN_Y = CAROUSEL.deckY + 0.64

/** Animal i's rise on its pole (-BOB..BOB) at rotor angle `angle`: the cranks turn with the rotor. */
export function animalBob(i: number, angle: number): number {
  return BOB * Math.sin(angle * 6 + (i % 2) * Math.PI + (i * Math.PI) / 3)
}

/** Deck-local yaw (three's rotation.y) of a piece facing along the direction of travel at angle phi. */
export function pieceYaw(phi: number): number {
  return Math.PI - phi
}

/** World x/z of a deck-local point at rotor angle `angle`. Writes `out`. */
export function deckToWorld(lx: number, lz: number, angle: number, out: { x: number; z: number }): { x: number; z: number } {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const [cx, cz] = toWorld(CAROUSEL.cx, CAROUSEL.cz)
  out.x = cx + lx * c + lz * s
  out.z = cz - lx * s + lz * c
  return out
}

const p = { x: 0, z: 0 }

/** Hip height of the "sit" clip over the figure's origin, as a share of its height (beach/swim.ts). */
export const SIT_HIP = 0.345

/**
 * A figure `heightM` tall riding carousel seat `i` at `nowMs`. Writes `out`.
 * Hips on the saddle (or the bench), facing the way the seat travels, bobbing
 * with an animal; leaning a touch back on a bench, forward on an animal.
 */
export function carouselSeatPose(i: number, nowMs: number, heightM: number, out: PoseOverride): PoseOverride {
  const seat = CAROUSEL_SEAT_TABLE[i]
  const angle = carouselAngle(nowMs)
  const lx = Math.cos(seat.phi) * seat.r
  const lz = Math.sin(seat.phi) * seat.r
  deckToWorld(lx, lz, angle, p)
  // Travel direction at the seat (anticlockwise from above): (dz, -dx) from the centre.
  const [cx, cz] = toWorld(CAROUSEL.cx, CAROUSEL.cz)
  const heading = Math.atan2(-(p.z - cz), p.x - cx)
  const hipY = seat.kind === 'chariot' ? CHARIOT_PAN_Y + 0.04 : SADDLE_Y + animalBob(seat.piece, angle) + 0.02
  const pitch = seat.kind === 'chariot' ? -0.1 : 0.06
  const hipUp = SIT_HIP * heightM
  const fx = -Math.sin(heading)
  const fz = -Math.cos(heading)
  out.clip = 'sit'
  out.rate = 0.5
  out.pitch = pitch
  out.heading = heading
  out.x = p.x - fx * hipUp * Math.sin(pitch)
  out.z = p.z - fz * hipUp * Math.sin(pitch)
  out.y = hipY - hipUp * Math.cos(pitch)
  return out
}

/** World x/z of seat i's hips at `nowMs`. Writes `out`. */
export function carouselSeatPoint(i: number, nowMs: number, out: { x: number; z: number }): { x: number; z: number } {
  const seat = CAROUSEL_SEAT_TABLE[i]
  return deckToWorld(Math.cos(seat.phi) * seat.r, Math.sin(seat.phi) * seat.r, carouselAngle(nowMs), out)
}

/**
 * Which seat a remote figure at (x, z) is riding, among `held` (seats the room
 * says somebody else holds), or -1. The figure is drawn up to ~0.3 s behind
 * (interpolation), which at 0.42 rad/s is under 8 degrees: well inside the 15
 * degrees to the next animal. So: on the deck, the held seat on the same ring
 * nearest in angle.
 */
export function carouselSeatAt(x: number, z: number, nowMs: number, held: (i: number) => boolean): number {
  const [cx, cz] = toWorld(CAROUSEL.cx, CAROUSEL.cz)
  const dx = x - cx
  const dz = z - cz
  const r = Math.hypot(dx, dz)
  if (r > CAROUSEL.deckR + 0.3) return -1
  // Into the deck's frame: undo the rotor's turn.
  const angle = carouselAngle(nowMs)
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const lx = dx * c - dz * s
  const lz = dx * s + dz * c
  const phi = Math.atan2(lz, lx)
  let best = -1
  let bestScore = Infinity
  for (let i = 0; i < CAROUSEL_SEATS; i += 1) {
    if (!held(i)) continue
    const seat = CAROUSEL_SEAT_TABLE[i]
    let d = Math.abs(phi - seat.phi) % (Math.PI * 2)
    if (d > Math.PI) d = Math.PI * 2 - d
    const score = d * seat.r + Math.abs(r - seat.r) * 2
    if (score < bestScore) {
      bestScore = score
      best = i
    }
  }
  return bestScore < 2.4 ? best : -1
}
