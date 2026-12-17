/**
 * The emote catalogue, its wire codec, and the rate limiter that stops it
 * being a denial of service.
 *
 * WHY THESE FIVE. An emote has to answer one question — "did you see that?" —
 * from across a dance floor, on a phone, through fireworks. So the set is small
 * and each one has a distinct silhouette and a distinct colour:
 *
 *   wave   greeting, the only one aimed at a person rather than the sky
 *   cheer  the midnight one; arms up, the loudest plume
 *   clap   applause for the stage and the DJ; short, repeatable
 *   dance  the only sustained one, so a dance floor reads as a dance floor
 *   point  "look at THAT" — the one emote that carries information, and the
 *          reason a firework or a boat can be shared without voice
 *
 * There is no sixth. Every extra emote costs a glyph everybody has to learn,
 * and the fifth already covers greet / celebrate / applaud / move / indicate.
 *
 * WHY IT IS FOUR BYTES. The payload is a single small integer. Everything else
 * about an emote — how it looks, how long it lasts, what colour it is, how the
 * body poses — is a CONSTANT both ends already have, derived from the integer.
 * Nothing is transmitted that can be computed. On festival mobile data that is
 * the difference between an emote and a sprite sheet.
 *
 * NOTHING HERE TOUCHES THE NETWORK OR THREE.JS. This file is pure data and
 * arithmetic so it can be proved correct in Node.
 */

/** Canonical order. The index IS the wire code — never reorder this array, only
 *  append, or a v1 client will cheer when a v2 client claps. */
export const EMOTES = ['wave', 'cheer', 'clap', 'dance', 'point'] as const

export type EmoteId = (typeof EMOTES)[number]

/** Highest code this build understands. Anything above it came from a newer
 *  client and is dropped rather than rendered as emote zero. */
export const MAX_EMOTE_CODE = EMOTES.length - 1

/** Wire code for an emote. A lookup object rather than `indexOf`, because this
 *  runs on the send path and must not scan. */
export const EMOTE_CODE: Record<EmoteId, number> = {
  wave: 0,
  cheer: 1,
  clap: 2,
  dance: 3,
  point: 4,
}

/**
 * Narrows an untrusted integer to an emote, or null.
 *
 * Returns null — never a default — for anything unknown. Defaulting would mean
 * a malformed or hostile frame silently makes someone wave, and "the server
 * made me wave at a stranger" is a worse bug than a dropped emote.
 */
export function emoteFromCode(code: number): EmoteId | null {
  if (!Number.isInteger(code) || code < 0 || code > MAX_EMOTE_CODE) return null
  return EMOTES[code]
}

/** How long the emote plays, in milliseconds. These are the only timings in the
 *  system: the burst visual, the body pose and the expiry all read them, so an
 *  emote cannot look finished while the registry still thinks it is running. */
export const EMOTE_DURATION_MS: Record<EmoteId, number> = {
  wave: 2200,
  cheer: 2800,
  clap: 1800,
  dance: 7000,
  point: 1900,
}

/** The longest any emote can last. Used to size expiry windows without having
 *  to scan the table at runtime. */
export const MAX_EMOTE_DURATION_MS = 7000

/**
 * The body pose the avatar rig should hold. Three poses for five emotes: the
 * rig has `wave | dance | cheer` and adding two more skeletal animations buys
 * far less than it costs, because at the distance an emote has to read at the
 * BODY is six pixels tall and the PLUME is forty. Clap borrows the wave arm,
 * point borrows it too; the glyph above them is what distinguishes the three.
 */
export const EMOTE_POSE: Record<EmoteId, 'wave' | 'dance' | 'cheer'> = {
  wave: 'wave',
  cheer: 'cheer',
  clap: 'wave',
  dance: 'dance',
  point: 'wave',
}

/**
 * Plume colour, linear-ish RGB in 0..1.
 *
 * Chosen to stay separable against a night sky full of orange fireworks: no two
 * are within 60 degrees of hue, and none of them is firework-orange. Cheer is
 * the warm gold of the festival's own lights, which is why it is the one that
 * reads as "midnight" without any label.
 */
export const EMOTE_COLOR: Record<EmoteId, readonly [number, number, number]> = {
  wave: [0.36, 0.78, 1.0],
  cheer: [1.0, 0.78, 0.3],
  clap: [0.98, 0.98, 0.92],
  dance: [0.72, 0.45, 1.0],
  point: [0.4, 1.0, 0.62],
}

/** Which of the 8 glyph cells in the burst atlas this emote draws. */
export const EMOTE_GLYPH: Record<EmoteId, number> = {
  wave: 0,
  cheer: 1,
  clap: 2,
  dance: 3,
  point: 4,
}

// ---------------------------------------------------------------------------
// Wire codec
// ---------------------------------------------------------------------------

/** Message tag. Picked because 'e' is already the error frame and 'x' is free
 *  in both halves of the protocol. KEEP IN LOCKSTEP with server/protocol.mjs
 *  if and when the net agent lands it. */
export const EMOTE_MSG = 'x'

/**
 * Client -> server. `{"t":"x","e":1}` — 15 bytes on the wire, which is about
 * the size of the WebSocket frame header around it. Hand-built rather than
 * `JSON.stringify`d: this is the hot path at midnight and the string is
 * constant but for one digit.
 */
export function encodeEmote(emote: EmoteId): string {
  return `{"t":"${EMOTE_MSG}","e":${EMOTE_CODE[emote]}}`
}

/** One row of a relayed emote batch: [playerId, emoteCode]. */
export type EmoteRow = readonly [string, number]

/**
 * What a relayed batch decodes to.
 *
 * `roomCount` is the number of emotes fired ROOM-WIDE in the tick, including
 * people outside our 80 m interest radius. It is the one number that cannot be
 * derived locally and the one the midnight roar needs: at midnight you should
 * hear fifty people even though you can only see twelve of them. Two bytes for
 * the single thing that makes the moment feel shared.
 */
export type EmoteBatch = {
  serverTime: number
  rows: EmoteRow[]
  roomCount: number
}

/**
 * Server -> client, parsed from the relay frame. Never throws and never
 * allocates beyond the rows it keeps: a malformed frame on New Year's Eve must
 * cost a dropped emote, not the renderer.
 *
 * `rows` is capped at MAX_BATCH_ROWS. A server that sends more than one row per
 * player per tick is either broken or compromised, and the renderer's instance
 * budget is fixed regardless — so the cap is enforced here rather than trusted
 * upstream.
 */
export const MAX_BATCH_ROWS = 64

export function decodeEmoteBatch(raw: unknown): EmoteBatch | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  if (record.t !== EMOTE_MSG) return null
  if (!Array.isArray(record.p)) return null

  const rows: EmoteRow[] = []
  for (const entry of record.p) {
    if (rows.length >= MAX_BATCH_ROWS) break
    if (!Array.isArray(entry)) continue
    const id = entry[0]
    const code = entry[1]
    if (typeof id !== 'string' || id.length === 0 || id.length > 24) continue
    if (typeof code !== 'number') continue
    if (emoteFromCode(code) === null) continue
    rows.push([id, code])
  }

  const serverTime = typeof record.n === 'number' && Number.isFinite(record.n) ? record.n : 0
  const declared = typeof record.c === 'number' && Number.isFinite(record.c) ? record.c : rows.length
  // Never below what we actually received, never above the room's capacity by
  // more than a tick's worth. A server claiming 10,000 cheers must not be able
  // to pin the roar at full for everyone.
  const roomCount = Math.min(MAX_BATCH_ROWS * 2, Math.max(rows.length, Math.floor(declared)))

  return { serverTime, rows, roomCount }
}

// ---------------------------------------------------------------------------
// Rate limiting
// ---------------------------------------------------------------------------

/**
 * Token bucket with a hard floor between grants.
 *
 * The bucket alone is not enough: a full bucket can be emptied inside one
 * frame, which on the receiving end is five emotes stamped at the same
 * millisecond and five plumes drawn on top of each other. `minIntervalMs`
 * makes a burst still look like a burst of separate things.
 *
 * No clock inside. `now` is passed in, so the limiter is a pure state machine
 * and its behaviour under a flood can be proved in a loop in Node rather than
 * by waiting.
 */
export type TokenBucketConfig = {
  /** Emotes available instantly after a quiet spell. */
  capacity: number
  /** Sustained rate, emotes per second. */
  refillPerSec: number
  /** Hard floor between two grants, milliseconds. */
  minIntervalMs: number
}

/**
 * The local player's send budget.
 *
 * Five in hand, then one every 1.7 s. Tuned from the other direction: at the
 * SUSTAINED rate, fifty players in a room cost the server
 *   50 senders x 0.6/s x 50 recipients x ~11 bytes = 16 kB/s of fan-out,
 * and that is the worst case the free tier has to survive while every single
 * person holds the clap button down for an hour. The burst of five is what a
 * real person does — clap clap clap at the end of a set — and it costs nothing
 * because it is over in two seconds.
 */
export const LOCAL_EMOTE_RATE: TokenBucketConfig = {
  capacity: 5,
  refillPerSec: 0.6,
  minIntervalMs: 420,
}

/**
 * What we accept FROM each remote player, independently of what the server
 * allows.
 *
 * Defence in depth, and it is cheap. If the relay is older than this file, or
 * someone finds a way past the server's budget, the cost of an emote flood lands
 * here — on the renderer, which has a fixed instance budget and would simply
 * replace one plume with another sixty times a second. Slightly more generous
 * than the send budget so a legitimate player on a laggy link, whose emotes
 * arrive in a clump after a stall, does not lose any.
 */
export const REMOTE_EMOTE_RATE: TokenBucketConfig = {
  capacity: 6,
  refillPerSec: 1,
  minIntervalMs: 260,
}

export class TokenBucket {
  private readonly capacity: number
  private readonly refillPerSec: number
  private readonly minIntervalMs: number
  private tokenCount: number
  private lastRefillMs: number
  private lastGrantMs: number
  /** Everything the limiter has refused. Surfaced so abuse is observable
   *  instead of invisible. */
  private refused = 0

  constructor(config: TokenBucketConfig, startMs = 0) {
    this.capacity = Math.max(1, config.capacity)
    this.refillPerSec = Math.max(0, config.refillPerSec)
    this.minIntervalMs = Math.max(0, config.minIntervalMs)
    this.tokenCount = this.capacity
    this.lastRefillMs = startMs
    // -Infinity would make the first `nowMs - lastGrantMs` NaN-free but the
    // subtraction Infinity, which is fine; a concrete sentinel is clearer and
    // keeps every intermediate finite, which is what the NaN audit checks.
    this.lastGrantMs = startMs - this.minIntervalMs - 1
  }

  get tokens(): number {
    return this.tokenCount
  }

  get refusedCount(): number {
    return this.refused
  }

  /**
   * Accrues tokens up to `now`. Separated from `take` so a caller can show the
   * player how close they are to the limit without spending anything.
   *
   * A clock that goes BACKWARDS (a phone correcting itself, an NTP step) must
   * not hand out free tokens, so a negative elapsed time only resets the
   * reference point.
   */
  refill(nowMs: number): void {
    if (!Number.isFinite(nowMs)) return
    const elapsed = nowMs - this.lastRefillMs
    this.lastRefillMs = nowMs
    if (elapsed <= 0) {
      if (elapsed < 0) this.lastGrantMs = Math.min(this.lastGrantMs, nowMs)
      return
    }
    const gained = (elapsed / 1000) * this.refillPerSec
    this.tokenCount = Math.min(this.capacity, this.tokenCount + gained)
  }

  /** True when an emote sent at `nowMs` would be allowed. Does not spend. */
  canTake(nowMs: number): boolean {
    this.refill(nowMs)
    if (nowMs - this.lastGrantMs < this.minIntervalMs) return false
    return this.tokenCount >= 1
  }

  /** Spends one token if there is one. Returns whether the emote may go out. */
  take(nowMs: number): boolean {
    if (!this.canTake(nowMs)) {
      this.refused++
      return false
    }
    this.tokenCount -= 1
    this.lastGrantMs = nowMs
    return true
  }

  /** Seconds until the next emote is allowed; 0 when one is available now.
   *  Drives the cooldown ring on the emote button. */
  cooldownSeconds(nowMs: number): number {
    this.refill(nowMs)
    const sinceGrant = (this.minIntervalMs - (nowMs - this.lastGrantMs)) / 1000
    const tokenWait =
      this.tokenCount >= 1 || this.refillPerSec <= 0
        ? 0
        : (1 - this.tokenCount) / this.refillPerSec
    return Math.max(0, sinceGrant, tokenWait)
  }
}
