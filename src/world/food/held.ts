/**
 * What the visitor is holding, and for how long.
 *
 * Taking something is free and puts it in the right hand; two minutes later
 * (HOLD_SECONDS in menu.ts) it is finished and gone, or sooner if they press
 * the chip's ✕. One thing at a time: taking something new replaces whatever
 * was in hand, and so does picking up a beach toy or getting into a swim ring
 * (those put the food away: `putFoodAway`).
 *
 * A module-level store, read by the menu (React, via `subscribeHeld`) and by the
 * 3D layer (every frame, via `heldFood`). Times are milliseconds on whatever
 * clock the caller passes, `performance.now()` in the browser, so tests can
 * drive it with plain numbers.
 */

import type { FoodId } from '../../net/protocol'
import { BITE_EVERY, BITE_SECONDS, FIRST_BITE, LAST_BITE_SHARE, holdSeconds } from './menu'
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
  publishHeld(next.item, next.startedAt)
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

/**
 * The hand is wanted for something else (a beach toy, a swim ring): the food
 * is put away. The same as finishing it; named for the reader at the call site.
 */
export function putFoodAway(): void {
  finishFood()
}

/** Seconds since it was taken; 0 with nothing in hand. */
export function heldSeconds(now: number): number {
  return state.item === null ? 0 : Math.max(0, (now - state.startedAt) / 1000)
}

/** Whole seconds left, for the readout. */
export function secondsLeft(now: number): number {
  return state.item === null ? 0 : Math.max(0, Math.ceil(holdSeconds(state.item) - heldSeconds(now)))
}

/** "1:05", for the readout. */
export function clockLabel(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds))
  const m = Math.floor(whole / 60)
  const s = whole % 60
  return `${m}:${s < 10 ? '0' : ''}${s}`
}

/**
 * How much of the edible part is left, `seconds` after taking it, for an item
 * that lasts `total` seconds: 1 when taken, down to LAST_BITE_SHARE at the end.
 * It goes down a step with each bite (eased through the bite itself), so the
 * scoop visibly gets smaller when the hand comes down, not by creeping.
 */
export function remainingShare(seconds: number, total: number): number {
  if (!(seconds > 0)) return 1
  if (seconds >= total) return LAST_BITE_SHARE
  const bites = Math.max(1, Math.floor((total - FIRST_BITE) / BITE_EVERY) + 1)
  const since = seconds - FIRST_BITE
  let done = 0
  if (since >= 0) {
    const whole = Math.floor(since / BITE_EVERY)
    const phase = since - whole * BITE_EVERY
    // The bite in progress counts as it closes: 0 at its start, 1 at its end.
    const part = phase < BITE_SECONDS ? smooth(phase / BITE_SECONDS) : 1
    done = Math.min(bites, whole + part)
  }
  return 1 - (1 - LAST_BITE_SHARE) * (done / bites)
}

function smooth(t: number): number {
  const u = Math.min(1, Math.max(0, t))
  return u * u * (3 - 2 * u)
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
 * The first comes FIRST_BITE seconds in, then one every BITE_EVERY seconds:
 * up over the first 35%, held at the mouth, down over the last 35%.
 */
export function biteAmount(seconds: number): number {
  const since = seconds - FIRST_BITE
  if (since < 0) return 0
  const phase = since % BITE_EVERY
  if (phase >= BITE_SECONDS) return 0
  const u = phase / BITE_SECONDS
  if (u < 0.35) return smooth(u / 0.35)
  if (u > 0.65) return smooth((1 - u) / 0.35)
  return 1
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
