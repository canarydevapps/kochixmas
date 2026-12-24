/**
 * "I was there — Kochi 2027".
 *
 * A keepsake for every player who was in the world at the stroke of midnight.
 * Saved in localStorage on this device (no account, nothing on the wire) and
 * readable by any other feature — a passport page, a profile card — through
 * `readMidnightBadge` / `hasMidnightBadge` / `subscribeMidnightBadge`.
 *
 * WHEN IT IS EARNED. Only at the REAL midnight: not at an hourly replay, and
 * never under a `?seq=` rehearsal (the toast still shows there, marked as a
 * rehearsal, so the moment can be tested without minting fake keepsakes).
 */

import { EVENT } from '../../event'

export const MIDNIGHT_BADGE_ID = `kochi-${EVENT.year}-i-was-there`
export const MIDNIGHT_BADGE_TITLE = `I was there — ${EVENT.city} ${EVENT.year}`
/** Versioned key, so a later format can coexist with this one. */
export const MIDNIGHT_BADGE_STORAGE_KEY = `canary.badge.${MIDNIGHT_BADGE_ID}.v1`

/**
 * How close to the real midnight the cheer has to land to count, in seconds.
 * The cheer fires on the first frame at or after T-0; a backgrounded tab or a
 * slow first frame can put that a few seconds late. Past this it was a replay.
 */
export const BADGE_WINDOW_BEFORE_S = 2
export const BADGE_WINDOW_AFTER_S = 15

export type MidnightBadge = {
  id: string
  title: string
  year: number
  /** Server-clock milliseconds when it was earned. */
  earnedAt: number
}

export type BadgeDecision = 'award' | 'rehearsal' | 'none'

/**
 * Should the cheer that just fired earn the badge?
 *
 * @param rawSecondsToMidnight seconds to the REAL midnight by the server clock
 *        (negative after), not the folded sequence time.
 */
export function badgeDecision(opts: {
  inWorld: boolean
  rehearsal: boolean
  rawSecondsToMidnight: number
}): BadgeDecision {
  if (!opts.inWorld) return 'none'
  if (opts.rehearsal) return 'rehearsal'
  const s = opts.rawSecondsToMidnight
  if (!Number.isFinite(s)) return 'none'
  const since = -s
  return since >= -BADGE_WINDOW_BEFORE_S && since <= BADGE_WINDOW_AFTER_S ? 'award' : 'none'
}

/** Narrows untrusted storage contents to a badge, or null. */
export function parseMidnightBadge(raw: string | null): MidnightBadge | null {
  if (raw === null || raw.length === 0 || raw.length > 2000) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (v.id !== MIDNIGHT_BADGE_ID) return null
  if (typeof v.earnedAt !== 'number' || !Number.isFinite(v.earnedAt)) return null
  return {
    id: MIDNIGHT_BADGE_ID,
    title: MIDNIGHT_BADGE_TITLE,
    year: EVENT.year,
    earnedAt: v.earnedAt,
  }
}

/* ------------------------------------------------------------------ store */

type Listener = (badge: MidnightBadge | null) => void
const listeners = new Set<Listener>()
/** Used when localStorage is missing or refuses (private mode, quota). */
let memoryCopy: MidnightBadge | null = null

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The badge on this device, or null. */
export function readMidnightBadge(): MidnightBadge | null {
  const store = storage()
  if (store !== null) {
    try {
      const saved = parseMidnightBadge(store.getItem(MIDNIGHT_BADGE_STORAGE_KEY))
      if (saved !== null) return saved
    } catch {
      // Fall through to the in-memory copy.
    }
  }
  return memoryCopy
}

export function hasMidnightBadge(): boolean {
  return readMidnightBadge() !== null
}

/**
 * Saves the badge. Idempotent: a second award keeps the first `earnedAt`.
 * Returns the badge and whether it is new on this device.
 */
export function awardMidnightBadge(earnedAt: number): { badge: MidnightBadge; isNew: boolean } {
  const existing = readMidnightBadge()
  if (existing !== null) return { badge: existing, isNew: false }
  const badge: MidnightBadge = {
    id: MIDNIGHT_BADGE_ID,
    title: MIDNIGHT_BADGE_TITLE,
    year: EVENT.year,
    earnedAt: Number.isFinite(earnedAt) ? Math.round(earnedAt) : 0,
  }
  memoryCopy = badge
  const store = storage()
  if (store !== null) {
    try {
      store.setItem(MIDNIGHT_BADGE_STORAGE_KEY, JSON.stringify(badge))
    } catch {
      // Quota or private mode: the in-memory copy still lasts the session.
    }
  }
  for (const listener of listeners) {
    try {
      listener(badge)
    } catch (cause) {
      console.warn('[midnight] badge listener threw', cause)
    }
  }
  return { badge, isNew: true }
}

/** Called with the badge whenever one is newly earned. Returns an unsubscribe. */
export function subscribeMidnightBadge(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Tests only. */
export function resetMidnightBadgeForTests(): void {
  memoryCopy = null
  listeners.clear()
  const store = storage()
  try {
    store?.removeItem(MIDNIGHT_BADGE_STORAGE_KEY)
  } catch {
    // ignore
  }
}
