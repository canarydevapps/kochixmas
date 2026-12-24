/**
 * Greetings: the pure parts. Targeting, the client's mirror of the server's
 * rate limits, the accept/drop rule for incoming cards, and the saved-card
 * format. No React, no three.js, no DOM — so all of it is tested in Node.
 */

import {
  GREET_PAIR_LIMIT,
  GREET_PAIR_WINDOW_MS,
  GREET_SENDER_COOLDOWN_MS,
} from '../../net/protocol'
import { displayName } from '../social/nameTags'
import { greetingFromCode } from './presets'

/** Metres. The "Greet <name>" option shows for someone this close. The server
 *  allows a little more (GREET_MAX_DISTANCE_M) to absorb position lag. */
export const GREET_REACH_M = 5

/** cos(70°): inside this half-angle of where you face counts as "in front". */
const FRONT_COS = Math.cos((70 * Math.PI) / 180)

/** Someone behind you counts as this much farther away when choosing. */
const BEHIND_PENALTY = 2

/** Metres of score the current target keeps over a challenger, so the chip
 *  does not flicker between two people standing side by side. */
const STICKY_M = 0.6

export type Positioned = { id: string; x: number; z: number }

/**
 * Picks who "Greet" means right now: the nearest player in front of you, with
 * people behind you counted as twice as far, within `reach`. Returns an index
 * into `views`, or -1.
 *
 * `heading` is localPose.heading: forward is (-sin h, -cos h).
 * `currentId` keeps the existing target unless someone is clearly better.
 * Allocation-free.
 */
export function pickGreetTarget(
  selfX: number,
  selfZ: number,
  heading: number,
  views: readonly Positioned[],
  count: number,
  isExcluded: (id: string) => boolean,
  currentId: string | null = null,
  reach = GREET_REACH_M,
): number {
  const fx = -Math.sin(heading)
  const fz = -Math.cos(heading)
  let best = -1
  let bestScore = Infinity
  let current = -1
  let currentScore = Infinity
  const reachSq = reach * reach
  for (let i = 0; i < count; i++) {
    const v = views[i]
    const dx = v.x - selfX
    const dz = v.z - selfZ
    const d2 = dx * dx + dz * dz
    if (d2 > reachSq) continue
    if (isExcluded(v.id)) continue
    const d = Math.sqrt(d2)
    // Someone standing on top of you is "in front" whatever the angle.
    const inFront = d < 0.3 || (dx * fx + dz * fz) / d >= FRONT_COS
    const score = inFront ? d : d * BEHIND_PENALTY + 0.01
    if (score < bestScore) {
      bestScore = score
      best = i
    }
    if (v.id === currentId) {
      current = i
      currentScore = score
    }
  }
  if (current !== -1 && currentScore <= bestScore + STICKY_M) return current
  return best
}

/**
 * The client's copy of the server's sender limits, so the UI can say "wait a
 * moment" at once instead of after a round trip. The server is still the
 * authority; this only avoids sending what would certainly be refused.
 */
export class SendGuard {
  private last = -Infinity
  private readonly pairs = new Map<string, number[]>()

  /** Milliseconds until a greeting to `to` would be allowed; 0 when allowed. */
  waitMs(to: string, now: number): number {
    let wait = Math.max(0, this.last + GREET_SENDER_COOLDOWN_MS - now)
    const times = this.pairs.get(to)
    if (times !== undefined) {
      let live = 0
      let oldest = Infinity
      for (const t of times) {
        if (now - t < GREET_PAIR_WINDOW_MS) {
          live++
          if (t < oldest) oldest = t
        }
      }
      if (live >= GREET_PAIR_LIMIT) wait = Math.max(wait, oldest + GREET_PAIR_WINDOW_MS - now)
    }
    return wait
  }

  record(to: string, now: number): void {
    this.last = now
    let times = this.pairs.get(to)
    if (times === undefined) {
      times = []
      this.pairs.set(to, times)
    }
    times.push(now)
    // Keep only what can still matter.
    let keep = 0
    for (let i = 0; i < times.length; i++) {
      if (now - times[i] < GREET_PAIR_WINDOW_MS) times[keep++] = times[i]
    }
    times.length = keep
  }

  reset(): void {
    this.last = -Infinity
    this.pairs.clear()
  }
}

/**
 * Whether an incoming card from `from` is shown. Dropped when greetings are
 * muted, the sender is blocked (this session's greeting block or the voice
 * layer's block list), or it claims to be from yourself.
 */
export function acceptGreeting(
  from: string,
  selfId: string | null,
  muted: boolean,
  isBlocked: (id: string) => boolean,
): boolean {
  if (muted) return false
  if (from.length === 0 || from === selfId) return false
  return !isBlocked(from)
}

// ---------------------------------------------------------------------------
// Saved cards
// ---------------------------------------------------------------------------

/** One localStorage key for the whole feature, under the app's namespace. */
export const GREETINGS_STORAGE_KEY = 'canarymas.greetings'
/** The Cards list keeps the most recent this many. */
export const MAX_SAVED_CARDS = 40
/** A "visit" is the night: cards older than this are not brought back. */
export const CARD_KEEP_MS = 18 * 60 * 60 * 1000

export type SavedCard = {
  /** Sender's display name at the time. Names only, never ids. */
  from: string
  code: number
  /** Epoch ms received. */
  at: number
}

export type SavedGreetings = { muted: boolean; cards: SavedCard[] }

/** A display-safe sender name, or a neutral fallback. */
export function cardSenderName(raw: unknown): string {
  const name = typeof raw === 'string' ? displayName(raw) : ''
  return name.length > 0 ? name : 'Someone'
}

/** Parses what was stored. Anything unusable is skipped, never thrown on. */
export function parseSavedGreetings(raw: string | null, now: number): SavedGreetings {
  const empty: SavedGreetings = { muted: false, cards: [] }
  if (raw === null) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return empty
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return empty
  const value = parsed as Record<string, unknown>
  const cards: SavedCard[] = []
  if (Array.isArray(value.cards)) {
    for (const entry of value.cards) {
      if (entry === null || typeof entry !== 'object') continue
      const card = entry as Record<string, unknown>
      if (greetingFromCode(card.c) === null) continue
      const at = card.t
      if (typeof at !== 'number' || !Number.isFinite(at)) continue
      if (now - at > CARD_KEEP_MS || at - now > 60_000) continue
      cards.push({ from: cardSenderName(card.f), code: card.c as number, at })
      if (cards.length >= MAX_SAVED_CARDS) break
    }
  }
  return { muted: value.muted === true, cards }
}

/** Short keys, newest first, capped. */
export function serializeSavedGreetings(saved: SavedGreetings): string {
  return JSON.stringify({
    v: 1,
    muted: saved.muted,
    cards: saved.cards.slice(0, MAX_SAVED_CARDS).map((c) => ({ f: c.from, c: c.code, t: c.at })),
  })
}

/** Plain-English line for a refusal from the server. */
export function refusalText(reason: string | null): string {
  switch (reason) {
    case 'wait':
      return 'Wait a moment before greeting again.'
    case 'far':
      return 'They walked off. Get closer and try again.'
    case 'away':
      return 'They have left.'
    default:
      return 'That greeting did not go through.'
  }
}
