/**
 * What the visitor is holding, and for how long.
 *
 * Buying spends tokens and puts the item in the right hand; forty seconds later
 * (HOLD_SECONDS) it is finished and gone, or sooner if they press Finish. One
 * thing at a time: buying something new finishes whatever was in hand.
 *
 * A module-level store, read by the menu (React, via `subscribeHeld`) and by the
 * 3D layer (every frame, via `heldFood`). Times are milliseconds on whatever
 * clock the caller passes, `performance.now()` in the browser, so tests can
 * drive it with plain numbers.
 */

import type { FoodId } from '../../net/protocol'
import { spendTokens } from '../tokens/wallet'
import { BITE_EVERY, BITE_SECONDS, FOOD, HOLD_SECONDS } from './menu'
import { publishHeld } from './foodNet'

export type HeldState = {
  readonly item: FoodId | null
  /** When it was bought, ms. */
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

export type BuyResult = 'bought' | 'short'

/**
 * Pay for `item` and take it. 'short' when the wallet cannot cover it, in which
 * case nothing changes — not the wallet, not what is in hand.
 */
export function buyFood(item: FoodId, now: number, spend: (tokens: number) => boolean = spendTokens): BuyResult {
  if (!spend(FOOD[item].price)) return 'short'
  set({ item, startedAt: now })
  return 'bought'
}

/** Finish (or drop) whatever is in hand. */
export function finishFood(): void {
  if (state.item === null) return
  set(NOTHING)
}

/** Seconds since it was bought; 0 with nothing in hand. */
export function heldSeconds(now: number): number {
  return state.item === null ? 0 : Math.max(0, (now - state.startedAt) / 1000)
}

/** Whole seconds left, for the readout. */
export function secondsLeft(now: number): number {
  return state.item === null ? 0 : Math.max(0, Math.ceil(HOLD_SECONDS - heldSeconds(now)))
}

/**
 * Finish the item if its time is up. Call often (the 3D layer calls it every
 * frame, the readout every second). Returns true on the call that finished it.
 */
export function tickHeld(now: number): boolean {
  if (state.item === null || heldSeconds(now) < HOLD_SECONDS) return false
  set(NOTHING)
  return true
}

/**
 * How far into a sip or bite the hand is, 0..1..0, at `seconds` since buying.
 * The first comes two seconds in, then one every BITE_EVERY seconds.
 */
export function biteAmount(seconds: number): number {
  const since = seconds - 2
  if (since < 0) return 0
  const phase = since % BITE_EVERY
  return phase < BITE_SECONDS ? Math.sin((Math.PI * phase) / BITE_SECONDS) : 0
}

/** Sips or bites taken by `seconds` since buying. */
export function bitesTaken(seconds: number): number {
  const since = Math.min(seconds, HOLD_SECONDS) - 2
  return since < 0 ? 0 : Math.floor(since / BITE_EVERY) + 1
}

/** For tests. */
export function resetHeld(): void {
  state = NOTHING
  listeners.clear()
}
