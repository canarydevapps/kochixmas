/**
 * The activities' shared state: the stars on the tree, the slips in the box,
 * the player's own words, and the midnight latches.
 *
 * One plain module-level store with a version number, read by the 3D parts in
 * their frame loops (no React renders) and by the DOM panels through
 * `useSyncExternalStore`. Online, the server is the authority and this only
 * mirrors it; offline (no room server), the same placement rules run here.
 */

import { EVENT } from '../../event'
import { createNoticeFeed } from './feed'
import { lastScheduledBurn, slipsInBox } from './midnight'
import { FILTERED_TEXT, PER_OWNER, ROOM_CAP, SLIP_CAP, type Star } from './protocol'
import { nearestFreeSlot } from './slots'

export type Notice = { text: string; at: number }
export type Moment = { words: string[]; at: number }
export type MySlip = { text: string; at: number }

type State = {
  stars: Star[]
  /** Ids of the stars this player hung, oldest first. */
  mine: string[]
  /** Server times of the slips in the room's box. */
  slips: number[]
  /** Server time of the last burn this page saw (a rehearsal counts). */
  localBurnAt: number
  /** This player's own slips. Never sent anywhere. */
  mySlips: MySlip[]
  /** Stars lit for midnight. Latched: once lit they stay lit. */
  lit: boolean
  /** performance.now() when they lit, for the light-up ramp; -Infinity when
   *  they were already lit when the page opened. */
  litAt: number
  /** Slips flying into the box: performance.now() starts, and whose. */
  flights: { at: number; self: boolean }[]
  /** The burn's ember burst: performance.now() start and how many slips. */
  burst: { at: number; count: number } | null
  /** Stars that went up this session, for the hang animation. */
  appeared: Map<string, number>
  moment: Moment | null
  notice: Notice | null
  /** Bumped on every change. */
  version: number
}

const MINE_KEY = 'canary.resolutions.mine'
const SLIPS_KEY = 'canary.wish.mine'
const OWNER_KEY = 'canary.activities.owner'

function readJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable: this session only */
  }
}

function loadMySlips(): MySlip[] {
  const raw = readJson<unknown>(SLIPS_KEY, [])
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (s): s is MySlip =>
        s !== null &&
        typeof s === 'object' &&
        typeof (s as MySlip).text === 'string' &&
        typeof (s as MySlip).at === 'number',
    )
    .slice(-20)
}

function loadMine(): string[] {
  const raw = readJson<unknown>(MINE_KEY, [])
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string').slice(-20) : []
}

export const activityState: State = {
  stars: [],
  mine: loadMine(),
  slips: [],
  localBurnAt: Number.NEGATIVE_INFINITY,
  mySlips: loadMySlips(),
  lit: false,
  litAt: Number.NEGATIVE_INFINITY,
  flights: [],
  burst: null,
  appeared: new Map(),
  moment: null,
  notice: null,
  version: 0,
}

const listeners = new Set<() => void>()

function changed(): void {
  activityState.version++
  for (const listener of listeners) listener()
}

export function subscribeActivities(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function activityVersion(): number {
  return activityState.version
}

const perfNow = () => (typeof performance !== 'undefined' ? performance.now() : 0)

/** Other players' new stars, waiting to be told (feed.ts throttles them). */
const feed = createNoticeFeed()

/** An opaque random token for "this browser", so a reconnect (new player id)
 *  still counts towards the same three stars. Never shown to anyone. */
export function ownerToken(): string {
  const existing = readJson<unknown>(OWNER_KEY, null)
  if (typeof existing === 'string' && /^[a-z0-9]{8,32}$/.test(existing)) return existing
  let token = ''
  for (let i = 0; i < 16; i++) token += Math.floor(Math.random() * 36).toString(36)
  writeJson(OWNER_KEY, token)
  return token
}

// ---------------------------------------------------------------------------
// Placement — the same rules as server/activities.mjs `placeStar`
// ---------------------------------------------------------------------------

/**
 * Adds `star` to `stars` (oldest first, mutated). The owner's oldest go past
 * `perOwner`, the room's oldest past `cap`; the slot moves to the nearest free
 * one if taken. Returns the ids that came down.
 */
export function placeStar(
  stars: Star[],
  star: Star,
  isSameOwner: (other: Star) => boolean,
  perOwner = PER_OWNER,
  cap = ROOM_CAP,
): string[] {
  const dropped: string[] = []
  const owned = stars.filter(isSameOwner)
  let excess = owned.length - (perOwner - 1)
  for (let k = 0; excess > 0 && k < owned.length; k++, excess--) {
    stars.splice(stars.indexOf(owned[k]), 1)
    dropped.push(owned[k].id)
  }
  while (stars.length >= cap) {
    const gone = stars.shift()
    if (gone) dropped.push(gone.id)
  }
  star.slot = nearestFreeSlot(star.slot, new Set(stars.map((s) => s.slot)))
  stars.push(star)
  return dropped
}

// ---------------------------------------------------------------------------
// From the server
// ---------------------------------------------------------------------------

export function applyList(stars: Star[], slips: number[]): void {
  activityState.stars = stars.slice(-ROOM_CAP)
  activityState.slips = slips.slice(-SLIP_CAP)
  // Ids we hung that are no longer on the tree are not ours any more.
  const present = new Set(stars.map((s) => s.id))
  activityState.mine = activityState.mine.filter((id) => present.has(id) || id.startsWith('local-'))
  writeJson(MINE_KEY, activityState.mine)
  changed()
}

export function applyHung(star: Star, dropped: readonly string[], yours: boolean): void {
  const gone = new Set(dropped)
  const stars = activityState.stars.filter((s) => !gone.has(s.id) && s.id !== star.id)
  // The server already resolved the slot; a clash here means our copy is
  // stale, and the server's word wins.
  const clash = stars.findIndex((s) => s.slot === star.slot)
  if (clash >= 0) stars.splice(clash, 1)
  stars.push(star)
  activityState.stars = stars.slice(-ROOM_CAP)
  activityState.appeared.set(star.id, perfNow())
  if (yours) {
    activityState.mine = [...activityState.mine.filter((id) => !gone.has(id)), star.id].slice(-20)
    writeJson(MINE_KEY, activityState.mine)
    notify(
      star.text === FILTERED_TEXT
        ? 'Your star is up. Its words were kept off the tree.'
        : 'Your star is up on the tree.',
    )
  } else {
    // Everyone else in the room hears about it, one notice at a time.
    feed.push({ name: star.name, text: star.text, filtered: star.text === FILTERED_TEXT })
    pumpNotices()
  }
  changed()
}

export function applySlipped(at: number, yours: boolean): void {
  activityState.slips.push(at)
  if (activityState.slips.length > SLIP_CAP) activityState.slips.splice(0, 1)
  activityState.flights.push({ at: perfNow(), self: yours })
  if (activityState.flights.length > 8) activityState.flights.shift()
  if (yours) notify('Your slip is in the box. Only you know what it says.')
  changed()
}

export function notify(text: string): void {
  const now = perfNow()
  activityState.notice = { text, at: now }
  feed.shown(now)
  changed()
}

/**
 * Shows the next "X hung a resolution" notice if one is waiting and the last
 * notice has had its time. Called when a star arrives and on the overlay's
 * clock, so a queued one follows by itself.
 */
export function pumpNotices(now = perfNow()): boolean {
  const text = feed.take(now)
  if (text === null) return false
  activityState.notice = { text, at: now }
  changed()
  return true
}

// ---------------------------------------------------------------------------
// Local (offline, or the player's own private words)
// ---------------------------------------------------------------------------

let localSeq = 0

/** Offline hang: same rules as the server, applied here. */
export function hangLocal(text: string, name: string, slot: number, at: number): Star {
  const mine = new Set(activityState.mine)
  const star: Star = { id: `local-${Date.now().toString(36)}-${++localSeq}`, slot, name, text, at }
  const stars = activityState.stars.slice()
  const dropped = placeStar(stars, star, (s) => mine.has(s.id))
  activityState.stars = stars
  activityState.mine = activityState.mine.filter((id) => !dropped.includes(id))
  applyHung(star, [], true)
  return star
}

/** Keeps the writer's own words, on this device only. */
export function rememberMySlip(text: string, at: number): void {
  activityState.mySlips = [...activityState.mySlips, { text, at }].slice(-20)
  writeJson(SLIPS_KEY, activityState.mySlips)
}

// ---------------------------------------------------------------------------
// Midnight
// ---------------------------------------------------------------------------

/** The burn time slips are counted against: a real/scheduled one or the last
 *  one this page saw in a rehearsal, whichever is later. */
export function lastBurn(serverMs: number): number {
  return Math.max(lastScheduledBurn(serverMs, EVENT.target.getTime()), activityState.localBurnAt)
}

export function boxCount(serverMs: number): number {
  return slipsInBox(activityState.slips, lastBurn(serverMs))
}

/** Light every star. Idempotent. `animate` false when the page opened after
 *  midnight and there is nothing to watch light up. */
export function lightStars(animate: boolean): void {
  if (activityState.lit) return
  activityState.lit = true
  activityState.litAt = animate ? perfNow() : Number.NEGATIVE_INFINITY
  changed()
}

/**
 * The box burns: embers for every slip in it, and the player's own words (any
 * dropped since the last burn) handed to the on-screen moment.
 */
export function burnSlips(serverMs: number): void {
  // The burn BEFORE this one. This is called within a frame of the crossing,
  // so three seconds back is safely before it and after any earlier one.
  const since = lastBurn(serverMs - 3000)
  const count = slipsInBox(activityState.slips, since)
  const words = activityState.mySlips.filter((s) => s.at > since && s.at <= serverMs).map((s) => s.text)
  activityState.localBurnAt = serverMs
  activityState.burst = { at: perfNow(), count }
  activityState.moment = { words, at: perfNow() }
  // Burned words are gone, here too.
  activityState.mySlips = activityState.mySlips.filter((s) => s.at > serverMs)
  writeJson(SLIPS_KEY, activityState.mySlips)
  changed()
}

/** For tests. */
export function resetActivityState(): void {
  activityState.stars = []
  activityState.mine = []
  activityState.slips = []
  activityState.localBurnAt = Number.NEGATIVE_INFINITY
  activityState.mySlips = []
  activityState.lit = false
  activityState.litAt = Number.NEGATIVE_INFINITY
  activityState.flights = []
  activityState.burst = null
  activityState.appeared.clear()
  activityState.moment = null
  activityState.notice = null
  activityState.version = 0
  feed.reset()
}
