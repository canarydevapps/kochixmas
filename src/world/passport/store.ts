/**
 * Passport progress: which stamps this browser has, and when each landed.
 *
 * Saved to localStorage under a VERSIONED key, so a reload keeps the stamps and
 * a future change of format can start a fresh key instead of misreading this
 * one. Ids not in today's landmark list are dropped on load, so retiring a
 * landmark never leaves the count stuck above the total.
 *
 * Tokens: each new stamp earns STAMP_TOKENS, the full set a further
 * SET_BONUS_TOKENS, through the shared wallet. Only a NEW stamp pays, so the
 * same stamp can never be cashed twice.
 */

import { earnTokens } from '../tokens/wallet'
import { LANDMARKS, STAMP_TOTAL, landmarkById, type Landmark } from './landmarks'

export const PASSPORT_KEY = 'kochixmas.passport.v1'
export const STAMP_TOKENS = 10
export const SET_BONUS_TOKENS = 100

export type PassportState = {
  /** Landmark id -> epoch ms the stamp landed. */
  readonly stamps: Readonly<Record<string, number>>
  /** Epoch ms the last stamp landed, or null until the set is complete. */
  readonly completedAt: number | null
}

export type StampEvent = {
  readonly landmark: Landmark
  /** Stamps held after this one. */
  readonly count: number
  readonly total: number
  /** This stamp finished the set. */
  readonly completed: boolean
  readonly tokens: number
}

const listeners = new Set<() => void>()
const stampListeners = new Set<(event: StampEvent) => void>()

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Parse a saved passport, keeping only known ids and sane times. */
export function parsePassport(raw: string | null): PassportState {
  const empty: PassportState = { stamps: {}, completedAt: null }
  if (!raw) return empty
  try {
    const parsed = JSON.parse(raw) as { stamps?: unknown; completedAt?: unknown }
    if (!parsed || typeof parsed !== 'object' || !parsed.stamps || typeof parsed.stamps !== 'object') {
      return empty
    }
    const stamps: Record<string, number> = {}
    for (const landmark of LANDMARKS) {
      const at = (parsed.stamps as Record<string, unknown>)[landmark.id]
      if (typeof at === 'number' && Number.isFinite(at) && at > 0) stamps[landmark.id] = at
    }
    const complete = Object.keys(stamps).length === STAMP_TOTAL
    const savedAt = typeof parsed.completedAt === 'number' ? parsed.completedAt : null
    const completedAt = complete ? (savedAt ?? Math.max(...Object.values(stamps))) : null
    return { stamps, completedAt }
  } catch {
    return empty
  }
}

let state: PassportState = parsePassport(storage()?.getItem(PASSPORT_KEY) ?? null)

function commit(next: PassportState): void {
  state = next
  try {
    storage()?.setItem(PASSPORT_KEY, JSON.stringify(state))
  } catch {
    // Private mode or full storage: the passport still works for this visit.
  }
  for (const listener of listeners) listener()
}

/** The current passport. Same object until something changes. */
export function passportState(): PassportState {
  return state
}

export function hasStamp(id: string): boolean {
  return state.stamps[id] !== undefined
}

export function stampCount(): number {
  return Object.keys(state.stamps).length
}

/**
 * Land a stamp. Returns the event, or null if it was already held (or the id is
 * unknown) -- in which case nothing is saved and nothing is paid.
 */
export function collectStamp(id: string, now = Date.now()): StampEvent | null {
  const landmark = landmarkById(id)
  if (!landmark || hasStamp(id)) return null
  const stamps = { ...state.stamps, [id]: now }
  const count = Object.keys(stamps).length
  const completed = count === STAMP_TOTAL
  const tokens = STAMP_TOKENS + (completed ? SET_BONUS_TOKENS : 0)
  commit({ stamps, completedAt: completed ? now : null })
  earnTokens(tokens)
  const event: StampEvent = { landmark, count, total: STAMP_TOTAL, completed, tokens }
  for (const listener of stampListeners) listener(event)
  return event
}

export function subscribePassport(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Fires once per new stamp, after it is saved. */
export function onStampCollected(listener: (event: StampEvent) => void): () => void {
  stampListeners.add(listener)
  return () => {
    stampListeners.delete(listener)
  }
}

/** Re-read from storage. For tests, and for a second tab's changes. */
export function reloadPassport(): void {
  state = parsePassport(storage()?.getItem(PASSPORT_KEY) ?? null)
  for (const listener of listeners) listener()
}

/** For tests: forget everything, in memory and in storage. */
export function resetPassportForTests(): void {
  try {
    storage()?.removeItem(PASSPORT_KEY)
  } catch {
    // ignore
  }
  state = { stamps: {}, completedAt: null }
  for (const listener of listeners) listener()
}
