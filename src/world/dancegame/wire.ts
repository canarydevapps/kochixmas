/**
 * Dance-off messages, and the small bridge that carries them over the room
 * socket.
 *
 * On the wire every dance-off frame is `{t:'d', p:{k:kind, ...}}` (MSG.DANCE in
 * src/net/protocol.ts and server/protocol.mjs). The inner shapes live here and
 * in server/danceoff.mjs, which validates every one of them; KEEP THE TWO IN
 * STEP. Everything is small and rare: a challenge, an answer, a start, score
 * updates at most 4 a second while a dance-off runs, and one result.
 *
 * Client -> server
 *   ch  {k:'ch', to}            challenge the player `to`
 *   ac  {k:'ac', id}            accept challenge `id`
 *   dn  {k:'dn', id}            decline challenge `id`
 *   sc  {k:'sc', id, s, c}      my score and combo, <= 4 Hz
 *   fn  {k:'fn', id, s}         my final score
 *   qt  {k:'qt', id}            I quit (forfeit), or cancel my challenge
 *
 * Server -> client
 *   ch  {k:'ch', id, from, n}   someone challenged you
 *   pd  {k:'pd', id, to}        your challenge is waiting for an answer
 *   no  {k:'no', id, r}         challenge refused: r = busy|far|gone|rate|declined|timeout|cancelled
 *   go  {k:'go', id, a, b, an, bn, seed, at}   dance-off starts at server time `at`
 *   sc  {k:'sc', id, from, s, c}               the other dancer's score
 *   rs  {k:'rs', id, a, b, an, bn, sa, sb, w}  result, to the whole room; w = winner id or ''
 *
 * The bridge exists so that `useRoom` (which owns the socket) needs only two
 * small hooks into this feature instead of a new field on its API that every
 * consumer of the room object would have to carry.
 */

/** Mirrors of the server's limits (server/danceoff.mjs). */
export const DANCE_MAX_SCORE = 100_000
/** The server drops score updates closer together than this (4 Hz + jitter). */
export const DANCE_SCORE_MIN_INTERVAL_MS = 200
/** What the client actually sends at: a little under 4 Hz. */
export const DANCE_SCORE_SEND_MS = 300
export const DANCE_INVITE_TTL_MS = 15_000
export const DANCE_CHALLENGE_COOLDOWN_MS = 5_000
/** Metres: how close another dancer must be to be challenged. */
export const DANCE_CHALLENGE_RANGE_M = 4
export const MAX_DANCE_ID_LENGTH = 64

export type DanceRefusal =
  | 'busy'
  | 'far'
  | 'gone'
  | 'rate'
  | 'declined'
  | 'timeout'
  | 'cancelled'

const REFUSALS: ReadonlySet<string> = new Set([
  'busy',
  'far',
  'gone',
  'rate',
  'declined',
  'timeout',
  'cancelled',
])

export type DanceServerEvent =
  | { k: 'ch'; id: string; from: string; name: string }
  | { k: 'pd'; id: string; to: string }
  | { k: 'no'; id: string; reason: DanceRefusal }
  | { k: 'go'; id: string; a: string; b: string; aName: string; bName: string; seed: number; at: number }
  | { k: 'sc'; id: string; from: string; score: number; combo: number }
  | {
      k: 'rs'
      id: string
      a: string
      b: string
      aName: string
      bName: string
      aScore: number
      bScore: number
      winner: string
    }

export type DanceClientFrame =
  | { k: 'ch'; to: string }
  | { k: 'ac'; id: string }
  | { k: 'dn'; id: string }
  | { k: 'sc'; id: string; s: number; c: number }
  | { k: 'fn'; id: string; s: number }
  | { k: 'qt'; id: string }

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_DANCE_ID_LENGTH
}

function isScore(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= DANCE_MAX_SCORE
  )
}

function asName(value: unknown): string {
  if (typeof value !== 'string') return 'guest'
  // Names were sanitised by the server already; this only stops a broken or
  // hostile relay from putting markup-ish or oversized text into the overlay.
  // oxlint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim()
  return cleaned.length > 0 ? Array.from(cleaned).slice(0, 16).join('') : 'guest'
}

/** Validates an inbound dance event. Never throws; null when unusable. */
export function readDanceEvent(payload: unknown): DanceServerEvent | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null
  const p = payload as Record<string, unknown>
  if (!isId(p.id)) return null
  switch (p.k) {
    case 'ch':
      return isId(p.from) ? { k: 'ch', id: p.id, from: p.from, name: asName(p.n) } : null
    case 'pd':
      return isId(p.to) ? { k: 'pd', id: p.id, to: p.to } : null
    case 'no':
      return typeof p.r === 'string' && REFUSALS.has(p.r)
        ? { k: 'no', id: p.id, reason: p.r as DanceRefusal }
        : null
    case 'go': {
      if (!isId(p.a) || !isId(p.b) || p.a === p.b) return null
      const seed = p.seed
      const at = p.at
      if (typeof seed !== 'number' || !Number.isInteger(seed) || seed <= 0 || seed > 0x7fffffff) {
        return null
      }
      if (typeof at !== 'number' || !Number.isFinite(at)) return null
      return { k: 'go', id: p.id, a: p.a, b: p.b, aName: asName(p.an), bName: asName(p.bn), seed, at }
    }
    case 'sc':
      if (!isId(p.from) || !isScore(p.s)) return null
      return {
        k: 'sc',
        id: p.id,
        from: p.from,
        score: p.s,
        combo: typeof p.c === 'number' && Number.isInteger(p.c) && p.c >= 0 ? Math.min(p.c, 9999) : 0,
      }
    case 'rs': {
      if (!isId(p.a) || !isId(p.b) || !isScore(p.sa) || !isScore(p.sb)) return null
      const winner = p.w === p.a || p.w === p.b ? p.w : ''
      return {
        k: 'rs',
        id: p.id,
        a: p.a,
        b: p.b,
        aName: asName(p.an),
        bName: asName(p.bn),
        aScore: p.sa,
        bScore: p.sb,
        winner,
      }
    }
    default:
      return null
  }
}

/** Clamps a score for sending: an integer the server will accept. */
export function wireScore(score: number): number {
  if (!Number.isFinite(score) || score < 0) return 0
  return Math.min(DANCE_MAX_SCORE, Math.floor(score))
}

/* ---------------------------------------------------------------- bridge --- */

type Sender = (payload: DanceClientFrame) => boolean
type Listener = (event: DanceServerEvent) => void

let sender: Sender | null = null
const listeners = new Set<Listener>()

/**
 * Called by `useRoom` with a function that sends one frame over the live
 * socket (false when there is none). Returns the matching detach.
 */
export function setDanceSender(next: Sender): () => void {
  sender = next
  return () => {
    if (sender === next) sender = null
  }
}

/** Sends one frame. False offline, which callers treat as "no dance-off". */
export function sendDance(frame: DanceClientFrame): boolean {
  if (sender === null) return false
  try {
    return sender(frame)
  } catch {
    return false
  }
}

/** Called by `useRoom` with the inner payload of every inbound 'd' frame. */
export function deliverDanceFrame(payload: unknown): void {
  const event = readDanceEvent(payload)
  if (event === null) return
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (cause) {
      console.warn('[dancegame] listener threw', cause)
    }
  }
}

export function subscribeDance(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
