/**
 * What the visitor is holding, and for how long.
 *
 * Taking something is free and puts it in the right hand; a few seconds later
 * (its `seconds` in menu.ts, 7 to 9) it is finished and gone, or sooner if they
 * press Finish. One thing at a time: taking something new finishes whatever was
 * in hand.
 *
 * A module-level store, read by the menu (React, via `subscribeHeld`) and by the
 * 3D layer (every frame, via `heldFood`). Times are milliseconds on whatever
 * clock the caller passes, `performance.now()` in the browser, so tests can
 * drive it with plain numbers.
 */

import type { FoodId } from '../../net/protocol'
import { BITE_EVERY, BITE_SECONDS, FIRST_BITE, holdSeconds } from './menu'
import { publishHeld } from './foodNet'

export type HeldState = {
  readonly item: FoodId | null
  /** When it was taken, ms. */
  readonly startedAt: number
}

const NOTHING: HeldState = { item: null, startedAt: 0 }

let state: HeldState = NOTHING
const listeners = new Set<() => void>()

function set(next: HeldState): void {
  state = next
  publishHeld(next.item)
  for (const listener of listeners) listener()
}

export function heldFood(): HeldState {
  return state
}

export function subscribeHeld(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Take `item` (free). Replaces whatever was in hand. */
export function takeFood(item: FoodId, now: number): void {
  set({ item, startedAt: now })
}

/** Finish (or drop) whatever is in hand. */
export function finishFood(): void {
  if (state.item === null) return
  set(NOTHING)
}

/** Seconds since it was taken; 0 with nothing in hand. */
export function heldSeconds(now: number): number {
  return state.item === null ? 0 : Math.max(0, (now - state.startedAt) / 1000)
}

/** Whole seconds left, for the readout. */
export function secondsLeft(now: number): number {
  return state.item === null ? 0 : Math.max(0, Math.ceil(holdSeconds(state.item) - heldSeconds(now)))
}

/**
 * Finish the item if its time is up. Call often (the 3D layer calls it every
 * frame, the readout every second). Returns true on the call that finished it.
 */
export function tickHeld(now: number): boolean {
  if (state.item === null || heldSeconds(now) < holdSeconds(state.item)) return false
  set(NOTHING)
  return true
}

/**
 * How far into a sip or bite the hand is, 0..1..0, at `seconds` since taking.
 * The first comes FIRST_BITE seconds in, then one every BITE_EVERY seconds.
 */
export function biteAmount(seconds: number): number {
  const since = seconds - FIRST_BITE
  if (since < 0) return 0
  const phase = since % BITE_EVERY
  return phase < BITE_SECONDS ? Math.sin((Math.PI * phase) / BITE_SECONDS) : 0
}

/** Sips or bites of `item` taken by `seconds` since taking it. */
export function bitesTaken(item: FoodId, seconds: number): number {
  const since = Math.min(seconds, holdSeconds(item)) - FIRST_BITE
  return since < 0 ? 0 : Math.floor(since / BITE_EVERY) + 1
}

/** For tests. */
export function resetHeld(): void {
  state = NOTHING
  listeners.clear()
}
