/**
 * The stroke of midnight, for the player: everyone cheers, a title card, a
 * keepsake.
 *
 * The SEQUENCE (effigy, wall of shells, bells, stage wall) is driven by
 * `pappanji/midnightSequence.ts` and announced on `midnightBus` — this module
 * does not keep time of its own. It listens for the sequence's one-shot
 * `cheer` at T-0 and, on that same frame:
 *
 *   1. makes the local avatar cheer (through the ordinary emote path, so the
 *      plume, the unison meter, the count-in and the wire pose all see it —
 *      which is how every other player's screen shows you cheering too);
 *   2. shows a short "Happy New Year" title card;
 *   3. at the REAL midnight only, saves the "I was there" badge and toasts it.
 *
 * The UI reads a tiny external store (`useMidnightMoment`), so nothing here
 * re-renders anything outside the overlay.
 */

import { useSyncExternalStore } from 'react'

import { serverNow } from '../../net/serverClock'
import { midnightBus } from '../pappanji/midnightSequence'
import { REHEARSAL } from '../pappanji/rehearsal'
import { socialBus } from '../social/bus'
import { setLocalEmote } from '../social/localEmote'
import { awardMidnightBadge, badgeDecision, type MidnightBadge } from './badge'
import { rawSecondsToMidnight } from './sharedTimeline'

/** How long the "Happy New Year" card stays up, ms. Short: play goes on. */
export const TITLE_CARD_MS = 7000
/** How long the badge toast stays, ms. Appears with the card, outlasts it. */
export const BADGE_TOAST_MS = 9000

export type BadgeToast =
  /** Earned just now. */
  | { kind: 'new'; badge: MidnightBadge }
  /** Already on this device (a reload at midnight); shown, not re-saved. */
  | { kind: 'kept'; badge: MidnightBadge }
  /** `?seq=` rehearsal: the moment plays, nothing is saved. */
  | { kind: 'rehearsal' }

export type MidnightMomentView = {
  titleCard: boolean
  toast: BadgeToast | null
}

const IDLE_VIEW: MidnightMomentView = { titleCard: false, toast: null }
let view: MidnightMomentView = IDLE_VIEW
const listeners = new Set<() => void>()
let titleTimer: ReturnType<typeof setTimeout> | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null

function set(next: MidnightMomentView): void {
  view = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function read(): MidnightMomentView {
  return view
}

/** The overlay's view of the moment. */
export function useMidnightMoment(): MidnightMomentView {
  return useSyncExternalStore(subscribe, read, read)
}

/** The current view, outside React (tests, other features). */
export function midnightMomentView(): MidnightMomentView {
  return view
}

export type StrikeContext = {
  inWorld: boolean
  rehearsal: boolean
  rawSecondsToMidnight: number
  nowMs: number
}

/**
 * What happens at T-0 for this player. Pure apart from the stores it writes,
 * so a test can drive it without a sequence, a canvas or a server.
 */
export function strikeMidnight(ctx: StrikeContext): MidnightMomentView {
  // In the lobby there is no avatar to cheer and no "there" to have been.
  if (!ctx.inWorld) return view

  // The avatar cheers whatever the emote rate limiter thinks: someone who was
  // mashing emotes at 23:59:59 still gets their arms up at zero.
  setLocalEmote('cheer')
  // And through the emote path, so the plume, the unison meter and the
  // count-in see it exactly as if the player had pressed 2.
  socialBus.requestEmote('cheer')

  const decision = badgeDecision(ctx)
  let toast: BadgeToast | null = null
  if (decision === 'award') {
    const { badge, isNew } = awardMidnightBadge(ctx.nowMs)
    toast = { kind: isNew ? 'new' : 'kept', badge }
  } else if (decision === 'rehearsal') {
    toast = { kind: 'rehearsal' }
  }

  if (titleTimer !== null) clearTimeout(titleTimer)
  titleTimer = setTimeout(() => {
    titleTimer = null
    set({ ...view, titleCard: false })
  }, TITLE_CARD_MS)

  if (toast !== null) {
    if (toastTimer !== null) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      toastTimer = null
      set({ ...view, toast: null })
    }, BADGE_TOAST_MS)
  }

  set({ titleCard: true, toast: toast ?? view.toast })
  return view
}

/** Clears the card and toast (leaving the world, a replay, tests). */
export function resetMidnightMoment(): void {
  if (titleTimer !== null) clearTimeout(titleTimer)
  if (toastTimer !== null) clearTimeout(toastTimer)
  titleTimer = null
  toastTimer = null
  if (view !== IDLE_VIEW) set(IDLE_VIEW)
}

/**
 * Wires the moment to the sequence. Returns an unsubscribe, usable as an
 * effect cleanup. `isInWorld` is a getter so the subscription never has to be
 * torn down and rebuilt when the player enters or leaves.
 */
export function attachMidnightMoment(isInWorld: () => boolean): () => void {
  const offCheer = midnightBus.on('cheer', () => {
    strikeMidnight({
      inWorld: isInWorld(),
      rehearsal: REHEARSAL !== null,
      rawSecondsToMidnight: rawSecondsToMidnight(),
      nowMs: serverNow(),
    })
  })
  const offReplay = midnightBus.on('replay', () => resetMidnightMoment())
  return () => {
    offCheer()
    offReplay()
  }
}
