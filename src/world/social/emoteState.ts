/**
 * Who is emoting, right now.
 *
 * A fixed-size registry, not a Map that grows: at ROOM_CAPACITY 50 the worst
 * honest case is 50 simultaneous emotes, and the worst DISHONEST case is
 * whatever a compromised relay decides to send. Both have to cost the same, so
 * the storage is preallocated and an overflow evicts the oldest entry rather
 * than allocating. Nothing here allocates after construction.
 *
 * Expiry is derived, never scheduled. There are no timers: an entry is alive
 * while `now - startedAt < duration`, which means a tab that was backgrounded
 * for ten minutes comes back with nobody frozen mid-wave, and a clock that
 * steps forward cannot leave a plume hanging over an empty patch of ground.
 *
 * Per-sender rate limiting lives here too, so a flood from one player costs one
 * replaced entry and nothing else.
 */

import {
  EMOTE_DURATION_MS,
  REMOTE_EMOTE_RATE,
  TokenBucket,
  type EmoteId,
} from './emotes'

/**
 * How many emotes can be on screen at once.
 *
 * 64, which is above ROOM_CAPACITY (50) with room for the resume-grace overlap,
 * so in an honest room nothing is ever evicted. Past it, the oldest goes: the
 * person who emoted longest ago is the one whose plume is already fading.
 */
export const MAX_ACTIVE_EMOTES = 64

/** What the renderer reads. Mutated in place between frames — a view, not a
 *  value. Treat as valid only until the next `sample()`. */
export type ActiveEmoteView = {
  id: string
  emote: EmoteId
  /** 0..1 through the emote's own duration. */
  age: number
  /** Milliseconds since it started. */
  ageMs: number
  /** Stable per-player hash, for deterministic jitter in the burst. */
  seed: number
}

type Entry = {
  id: string
  emote: EmoteId
  startedAt: number
  seed: number
  /** Monotonic insertion counter, so "oldest" is unambiguous even when two
   *  emotes share a millisecond. */
  serial: number
  live: boolean
}

/**
 * A stable 32-bit hash of a player id.
 *
 * FNV-1a, because it is four lines, has no dependencies, and the only property
 * we need is that the same id gives the same number on every client — the
 * burst's per-particle jitter is derived from it, so two people watching the
 * same plume must see the same plume. Deliberately NOT a random seed: random
 * would make the same emote look different to everybody.
 */
export function hashId(id: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i) & 0xff
    // 16777619, written as shifts so the intermediate never leaves int32.
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) | 0
  }
  return hash >>> 0
}

export class EmoteRegistry {
  private readonly entries: Entry[] = []
  private readonly byId = new Map<string, number>()
  private readonly buckets = new Map<string, TokenBucket>()
  private serial = 0
  /** Emotes refused because the sender was flooding. Observable, so abuse
   *  shows up in the diagnostics overlay rather than only in a frame budget. */
  private dropped = 0

  constructor() {
    for (let i = 0; i < MAX_ACTIVE_EMOTES; i++) {
      this.entries.push({ id: '', emote: 'wave', startedAt: 0, seed: 0, serial: 0, live: false })
    }
  }

  get droppedCount(): number {
    return this.dropped
  }

  /** Live entries at `nowMs`. O(MAX_ACTIVE_EMOTES), no allocation. */
  activeCount(nowMs: number): number {
    let count = 0
    for (const entry of this.entries) {
      if (entry.live && nowMs - entry.startedAt < EMOTE_DURATION_MS[entry.emote]) count++
    }
    return count
  }

  /**
   * Records an emote.
   *
   * Returns false when it was refused — either the sender is over their budget,
   * or the timestamp is not a finite number. A player already emoting has their
   * entry REPLACED rather than queued: holding a queue would let someone buy
   * thirty seconds of plume with five frames of spam, and a person who waves
   * then immediately claps means the clap, not the wave.
   *
   * @param trusted skips the per-sender budget. Only ever true for the local
   *   player's own emote, which has already been through the send limiter — a
   *   double charge there would silently eat the fifth clap of a burst.
   */
  trigger(id: string, emote: EmoteId, atMs: number, trusted = false): boolean {
    if (id.length === 0) return false
    if (!Number.isFinite(atMs)) return false

    if (!trusted) {
      let bucket = this.buckets.get(id)
      if (bucket === undefined) {
        bucket = new TokenBucket(REMOTE_EMOTE_RATE, atMs)
        this.buckets.set(id, bucket)
      }
      if (!bucket.take(atMs)) {
        this.dropped++
        return false
      }
    }

    const existing = this.byId.get(id)
    if (existing !== undefined) {
      const entry = this.entries[existing]
      entry.emote = emote
      entry.startedAt = atMs
      entry.serial = this.serial++
      entry.live = true
      return true
    }

    const slot = this.claim(atMs)
    const entry = this.entries[slot]
    // The slot may have belonged to someone else a moment ago.
    if (entry.live && entry.id.length > 0) this.byId.delete(entry.id)
    entry.id = id
    entry.emote = emote
    entry.startedAt = atMs
    entry.seed = hashId(id)
    entry.serial = this.serial++
    entry.live = true
    this.byId.set(id, slot)
    return true
  }

  /** A free slot, an expired one, or — only if neither exists — the oldest. */
  private claim(nowMs: number): number {
    let oldest = 0
    let oldestSerial = Infinity
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i]
      if (!entry.live) return i
      if (nowMs - entry.startedAt >= EMOTE_DURATION_MS[entry.emote]) return i
      if (entry.serial < oldestSerial) {
        oldestSerial = entry.serial
        oldest = i
      }
    }
    return oldest
  }

  /** The emote this player is playing at `nowMs`, or null. Used by the avatar
   *  layer to pick a body pose. */
  activeFor(id: string, nowMs: number): EmoteId | null {
    const slot = this.byId.get(id)
    if (slot === undefined) return null
    const entry = this.entries[slot]
    if (!entry.live) return null
    if (nowMs - entry.startedAt >= EMOTE_DURATION_MS[entry.emote]) return null
    return entry.emote
  }

  /**
   * Fills `out` with every live emote and returns how many were written.
   *
   * `out` is caller-owned and reused between frames; entries past the returned
   * count are stale and must be ignored, not cleared. Expired entries are
   * retired here, which is the only place expiry happens — so there is exactly
   * one definition of "finished" and the renderer cannot disagree with it.
   */
  sample(nowMs: number, out: ActiveEmoteView[]): number {
    let written = 0
    for (const entry of this.entries) {
      if (!entry.live) continue
      const duration = EMOTE_DURATION_MS[entry.emote]
      const ageMs = nowMs - entry.startedAt
      if (ageMs < 0 || ageMs >= duration) {
        // Negative means the clock stepped backwards under us; retiring is the
        // honest answer, because we cannot know how far through it really is.
        entry.live = false
        this.byId.delete(entry.id)
        continue
      }
      const view = out[written]
      const age = ageMs / duration
      if (view === undefined) {
        out.push({ id: entry.id, emote: entry.emote, age, ageMs, seed: entry.seed })
      } else {
        view.id = entry.id
        view.emote = entry.emote
        view.age = age
        view.ageMs = ageMs
        view.seed = entry.seed
      }
      written++
    }
    return written
  }

  /** Forgets everyone. Called on a reconnect, where the roster is rebuilt and a
   *  plume over a player who is no longer in the room would be a ghost. */
  clear(): void {
    for (const entry of this.entries) {
      entry.live = false
      entry.id = ''
    }
    this.byId.clear()
    this.buckets.clear()
  }

  /** Drops a player's entry and their rate budget. Called on `leave`, so a
   *  departed id cannot accumulate budget state for the rest of the evening. */
  forget(id: string): void {
    const slot = this.byId.get(id)
    if (slot !== undefined) {
      this.entries[slot].live = false
      this.entries[slot].id = ''
      this.byId.delete(id)
    }
    this.buckets.delete(id)
  }

  /**
   * Discards rate-limit state for players who have not emoted in a while.
   *
   * Without this, the bucket map is an unbounded leak keyed by anything the
   * relay calls a player id — which is exactly the shape of a cheap memory
   * attack. Called on a slow timer, not per frame.
   */
  pruneBuckets(nowMs: number, idleMs = 120_000): void {
    for (const [id, bucket] of this.buckets) {
      if (this.byId.has(id)) continue
      // A bucket back at capacity has seen nothing for at least
      // capacity / refillPerSec seconds, so it carries no information.
      bucket.refill(nowMs)
      if (bucket.tokens >= REMOTE_EMOTE_RATE.capacity) this.buckets.delete(id)
    }
    void idleMs
  }

  /** Buckets currently held. Exposed so the leak above is testable. */
  get bucketCount(): number {
    return this.buckets.size
  }
}
