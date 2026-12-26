/**
 * Every seat of the carnival in ONE numbered list, which is what the room
 * server claims and releases (`server/carnival.mjs`, KEEP IN LOCKSTEP):
 *
 *   0 .. 15    the carousel: 12 animals, then 2 chariots of 2
 *   16 .. 27   the train: carriage 0 seats 0..3, carriage 1, carriage 2
 *   28 .. 37   the bumper cars, one seat each
 */

import { BUMPER_RIDE_S, CAR_COUNT } from './bumper'
import { CAROUSEL_RIDE_S, CAROUSEL_SEATS } from './carousel'
import type { RideKind } from './site'
import { TRAIN_CYCLE_S, TRAIN_SEATS } from './train'

export const CAROUSEL_FIRST = 0
export const TRAIN_FIRST = CAROUSEL_FIRST + CAROUSEL_SEATS
export const BUMPER_FIRST = TRAIN_FIRST + TRAIN_SEATS
export const SEAT_COUNT = BUMPER_FIRST + CAR_COUNT

export function rideOf(i: number): RideKind {
  if (i < TRAIN_FIRST) return 'carousel'
  if (i < BUMPER_FIRST) return 'train'
  return 'bumper'
}

/** The seat's index within its own ride. */
export function localSeat(i: number): number {
  const kind = rideOf(i)
  return kind === 'carousel' ? i - CAROUSEL_FIRST : kind === 'train' ? i - TRAIN_FIRST : i - BUMPER_FIRST
}

export function seatRange(kind: RideKind): readonly [number, number] {
  if (kind === 'carousel') return [CAROUSEL_FIRST, TRAIN_FIRST]
  if (kind === 'train') return [TRAIN_FIRST, BUMPER_FIRST]
  return [BUMPER_FIRST, SEAT_COUNT]
}

/**
 * The longest a go on each ride can last, seconds. The train's is a whole
 * cycle (a rider gets on in a dwell and off at the next one).
 */
export const RIDE_MAX_S: Record<RideKind, number> = {
  carousel: CAROUSEL_RIDE_S,
  train: Math.ceil(TRAIN_CYCLE_S),
  bumper: BUMPER_RIDE_S,
}
