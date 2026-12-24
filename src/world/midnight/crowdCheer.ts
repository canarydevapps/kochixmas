/**
 * Cheering in unison: the two pieces the avatars need that are not avatars.
 *
 * 1. `crowdCheerClip` — for the people renderer (src/world/people, owned
 *    elsewhere). The sequence already publishes how hard the crowd should be
 *    cheering (`midnightBus.state.cheer`, 0..1: a lift through the final ten, 1
 *    at T-0, decaying over a couple of minutes). This turns that into "does
 *    THIS person have their arms up", deterministically per person, so the
 *    whole crowd goes up together at zero and then thins out naturally rather
 *    than everyone stopping on the same frame. Call it first in `clipFor`:
 *
 *        const cheer = crowdCheerClip(seed, midnightBus.state.cheer)
 *        if (cheer !== null) return cheer
 *
 * 2. `RemoteCheerWatcher` — remote players' emotes arrive as their avatar's
 *    pose state (STATE.CHEER and friends), not as emote messages. This spots
 *    the rising edge of that state so the social layer can draw the plume and
 *    count the cheer, exactly as it does for the local player.
 */

import { STATE, type PlayerState } from '../../net/protocol'
import type { EmoteId } from '../social/emotes'

/** Below this the crowd is just a festival crowd. */
const CHEER_FLOOR = 0.12

/** 0..1 from a seed, platform-stable (integer hash, no sine tricks). */
function unit(seed: number, salt: number): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(salt | 0, 0x85ebca6b)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/**
 * The clip a crowd member should play for the midnight cheer, or null to let
 * their ordinary behaviour decide.
 *
 * A person cheers when the crowd's cheer level is above their own threshold.
 * Thresholds are spread from 0.12 to 0.9, so at the peak (1.0) everyone is
 * cheering and as the level decays people drop out one by one.
 */
export function crowdCheerClip(seed: number, cheer: number): 'cheer' | 'cheer2' | null {
  if (!Number.isFinite(cheer) || cheer <= CHEER_FLOOR) return null
  const threshold = CHEER_FLOOR + unit(seed, 11) * 0.78
  if (cheer < threshold) return null
  return unit(seed, 12) < 0.5 ? 'cheer' : 'cheer2'
}

/** The emote a remote avatar's pose state stands for, or null. */
export function emoteForState(state: PlayerState): EmoteId | null {
  switch (state) {
    case STATE.CHEER:
      return 'cheer'
    case STATE.WAVE:
      return 'wave'
    case STATE.DANCE:
      return 'dance'
    default:
      return null
  }
}

type Seen = { state: number; at: number }

/** Remote players tracked at most. The room is 50; this is headroom. */
const MAX_TRACKED = 96
/** Forget a player not seen for this long, ms. */
const FORGET_MS = 5000

export class RemoteCheerWatcher {
  private readonly seen = new Map<string, Seen>()

  /**
   * Reports this frame's pose state for `id`. Returns the emote on the frame it
   * STARTS, null otherwise. The first sighting of a player only sets the
   * baseline: someone walking into range mid-dance has not just started.
   */
  observe(id: string, state: PlayerState, nowMs: number): EmoteId | null {
    const entry = this.seen.get(id)
    if (entry === undefined) {
      if (this.seen.size < MAX_TRACKED) this.seen.set(id, { state, at: nowMs })
      return null
    }
    const previous = entry.state
    entry.state = state
    entry.at = nowMs
    if (previous === state) return null
    return emoteForState(state)
  }

  /** Drops players not seen for a while. Call about once a second. */
  prune(nowMs: number): void {
    for (const [id, entry] of this.seen) {
      if (nowMs - entry.at > FORGET_MS) this.seen.delete(id)
    }
  }

  get size(): number {
    return this.seen.size
  }

  clear(): void {
    this.seen.clear()
  }
}
