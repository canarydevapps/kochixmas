/**
 * Star hunt progress: which stars this player has found, saved on this device.
 *
 * PER PLAYER ON THIS DEVICE. Progress is filed under the visitor's name (as
 * the entry panel saved it, case- and space-folded), so two people sharing a
 * laptop each hunt their own twelve. Nothing is sent anywhere.
 *
 * VERSIONED KEY. A future change of format starts a fresh key rather than
 * misreading this one. Every read is defensive: localStorage can throw (locked
 * down private mode), can hold an older build's JSON, and can be edited by
 * hand. Any of that degrades to "nothing found yet", never to an error.
 *
 * REWARDS ONCE ONLY. Tokens are paid when a star is first added to the saved
 * set and the Star Finder bonus when the badge flag is first set, both in the
 * same write; a star already in the set, or a badge already held, pays nothing.
 *
 * No React, no three. The 3D layer calls `collectStar`; the HUD subscribes.
 */

import { earnTokens } from '../tokens/wallet'
import {
  FINDER_BONUS_TOKENS,
  STAR_SPOTS,
  STAR_TOKENS,
  STAR_TOTAL,
  starIndexById,
} from './spots'

export const STARHUNT_KEY = 'kochixmas.starhunt.v1'

/** How many players' progress one device keeps; the least recently seen go first. */
export const MAX_SAVED_PLAYERS = 16

export type PlayerStars = {
  /** Found star ids, in the order found. */
  found: string[]
  /** The Star Finder badge (all twelve). */
  badge: boolean
  /** Epoch ms of the last change, for pruning. */
  at: number
}

export type StarHuntSave = {
  v: 1
  players: Record<string, PlayerStars>
}

export type StarEvent = {
  id: string
  /** How many found now, 1-based: "Star 4 of 12". */
  count: number
  total: number
  /** Tokens paid by this pickup, bonus included. */
  tokens: number
  /** This pickup completed the set and earned the badge. */
  finder: boolean
}

/** Fold a display name into a storage key: trimmed, single-spaced, lower case. */
export function playerKey(name: string | null | undefined): string {
  const key = (name ?? '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 32)
  return key || 'guest'
}

function emptySave(): StarHuntSave {
  return { v: 1, players: {} }
}

/** Read a saved string. Pure and total: anything in, a valid save out. */
export function parseStarHunt(raw: string | null): StarHuntSave {
  if (!raw) return emptySave()
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return emptySave()
  }
  if (!parsed || typeof parsed !== 'object') return emptySave()
  const record = parsed as { v?: unknown; players?: unknown }
  if (record.v !== 1 || !record.players || typeof record.players !== 'object') return emptySave()
  const players: Record<string, PlayerStars> = {}
  for (const [key, value] of Object.entries(record.players as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue
    const entry = value as { found?: unknown; badge?: unknown; at?: unknown }
    const found: string[] = []
    if (Array.isArray(entry.found)) {
      for (const id of entry.found) {
        if (typeof id === 'string' && starIndexById(id) >= 0 && !found.includes(id)) found.push(id)
      }
    }
    const at = Number(entry.at)
    players[key] = {
      found,
      // The badge stands only if it was earned: a hand-edited flag with fewer
      // than twelve stars is dropped, so it cannot block the real bonus later.
      badge: entry.badge === true && found.length === STAR_TOTAL,
      at: Number.isFinite(at) ? at : 0,
    }
  }
  return { v: 1, players }
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/* ------------------------------------------------------------- state --- */

let save: StarHuntSave | null = null
let player: string | null = null
/** Found flags for the active player, by spot index. Read per frame by the 3D layer. */
const foundFlags = new Uint8Array(STAR_TOTAL)
let foundCount = 0
let version = 0

const listeners = new Set<() => void>()
const starListeners = new Set<(event: StarEvent) => void>()

function loaded(): StarHuntSave {
  if (!save) save = parseStarHunt(readRaw())
  return save
}

function readRaw(): string | null {
  try {
    return storage()?.getItem(STARHUNT_KEY) ?? null
  } catch {
    return null
  }
}

function persist(): void {
  const data = loaded()
  const keys = Object.keys(data.players)
  if (keys.length > MAX_SAVED_PLAYERS) {
    keys
      .sort((a, b) => data.players[b].at - data.players[a].at)
      .slice(MAX_SAVED_PLAYERS)
      .forEach((key) => {
        if (key !== player) delete data.players[key]
      })
  }
  try {
    storage()?.setItem(STARHUNT_KEY, JSON.stringify(data))
  } catch {
    // Private mode or full storage: the hunt still works for this visit.
  }
}

function syncFlags(): void {
  foundFlags.fill(0)
  foundCount = 0
  const entry = player ? loaded().players[player] : undefined
  if (entry) {
    for (const id of entry.found) {
      const index = starIndexById(id)
      if (index >= 0 && !foundFlags[index]) {
        foundFlags[index] = 1
        foundCount++
      }
    }
  }
  version++
  for (const listener of listeners) listener()
}

/**
 * Who is hunting. Pass the visitor's name on entering the world and null on
 * leaving; no star can be picked up while it is null.
 */
export function setStarPlayer(name: string | null): void {
  const next = name === null ? null : playerKey(name)
  if (next === player) return
  player = next
  syncFlags()
}

export function starPlayer(): string | null {
  return player
}

/** Found flags by spot index for the active player. Do not write to it. */
export function starFoundFlags(): Readonly<Uint8Array> {
  return foundFlags
}

export function starFoundCount(): number {
  return foundCount
}

export function starHasBadge(): boolean {
  return player ? loaded().players[player]?.badge === true : false
}

/** Bumps on every change; a cheap snapshot for `useSyncExternalStore`. */
export function starHuntVersion(): number {
  return version
}

export function subscribeStarHunt(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Called once per new star found, after it has been saved and paid. */
export function onStarFound(listener: (event: StarEvent) => void): () => void {
  starListeners.add(listener)
  return () => starListeners.delete(listener)
}

/**
 * Record a star as found by the active player and pay for it.
 * Returns the event, or null when there is no player, the id is unknown, or
 * this player already has it (which pays nothing).
 */
export function collectStar(id: string, now = Date.now()): StarEvent | null {
  if (!player) return null
  const index = starIndexById(id)
  if (index < 0) return null
  const data = loaded()
  const entry: PlayerStars = data.players[player] ?? { found: [], badge: false, at: now }
  if (entry.found.includes(id)) return null

  entry.found.push(id)
  entry.at = now
  let tokens = STAR_TOKENS
  let finder = false
  if (entry.found.length >= STAR_TOTAL && !entry.badge) {
    entry.badge = true
    finder = true
    tokens += FINDER_BONUS_TOKENS
  }
  data.players[player] = entry
  persist()
  earnTokens(tokens)
  syncFlags()

  const event: StarEvent = { id, count: entry.found.length, total: STAR_TOTAL, tokens, finder }
  for (const listener of starListeners) listener(event)
  return event
}

/** For tests: forget the in-memory copy so the next read comes from storage. */
export function reloadStarHunt(): void {
  save = null
  syncFlags()
}

/** For tests: wipe every player's saved progress on this device. */
export function resetStarHunt(): void {
  try {
    storage()?.removeItem(STARHUNT_KEY)
  } catch {
    // ignore
  }
  save = emptySave()
  syncFlags()
}

/** Every spot, with its found flag for the active player. Allocates; not for per-frame use. */
export function starList(): { id: string; found: boolean }[] {
  return STAR_SPOTS.map((spot, i) => ({ id: spot.id, found: foundFlags[i] === 1 }))
}
