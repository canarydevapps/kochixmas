/**
 * One person's playhead: which clip they are in, how far through it, and the
 * short cross-fade out of the clip they were in before.
 *
 * Shared by the two things that drive a single real figure from live state —
 * the visitor's own body (`realPlayer.ts`) and everyone else in the room
 * (`remotePeople.ts`) — so a walk blends into a wave the same way whoever is
 * doing it. It owns no geometry and touches no GPU: after `play` it holds the
 * three numbers `PeopleCrowd.add` wants.
 */

import { rowAt, type ClipRows } from './assets'

/** Seconds one clip takes to blend into the next. */
export const BLEND_SECONDS = 0.25

/** A gait is never played slower or faster than this multiple of its capture
 *  speed: beyond it the motion reads as slow motion or as a cartoon. */
const MIN_RATE = 0.4
const MAX_RATE = 1.8

/**
 * The playback rate that makes a locomotion clip's captured ground speed match
 * the speed the body is really covering, so the feet do not slide. 1 for a
 * clip that stays on the spot.
 *
 * @param speed ground speed in m/s
 * @param scale the figure's scale; a taller figure covers more ground a stride
 */
export function gaitRate(clip: ClipRows, speed: number, scale: number): number {
  if (!(clip.speed > 0) || !(scale > 0)) return 1
  return Math.min(MAX_RATE, Math.max(MIN_RATE, speed / (clip.speed * scale)))
}

export class ClipBlend {
  /** The clip being shown, or null before the first `play`. */
  clip: ClipRows | null = null
  /** Baked row to show. */
  rowA = 0
  /** Second row, blended in by `blend`. Equal to `rowA` outside a cross-fade. */
  rowB = 0
  /** 0..1 from `rowA` to `rowB`. */
  blend = 0

  private previous: ClipRows | null = null
  private time = 0
  private previousTime = 0
  private mix = 1

  /** Forget the playhead, so the next `play` shows its clip outright. For a
   *  person who has just appeared, or has changed body. */
  reset(): void {
    this.clip = null
    this.previous = null
    this.time = 0
    this.previousTime = 0
    this.mix = 1
  }

  /**
   * Advance by `delta` seconds showing `next`, cross-fading if it is a change.
   *
   * @param rate playback speed of `next`; see `gaitRate`
   */
  play(next: ClipRows, rate: number, delta: number): void {
    const current = this.clip
    if (current === null) {
      this.clip = next
    } else if (current !== next) {
      // Gait to gait keeps the stride's phase, so the foot that was coming
      // down still comes down. Anything else starts its clip from the top.
      const keepPhase = current.speed > 0 && next.speed > 0
      this.previous = current
      this.previousTime = this.time
      this.time = keepPhase ? (this.time / current.duration) * next.duration : 0
      this.clip = next
      this.mix = 0
    }

    this.time += delta * rate
    if (this.mix < 1) this.mix = Math.min(1, this.mix + delta / BLEND_SECONDS)

    const row = rowAt(next, this.time)
    if (this.previous !== null && this.mix < 1) {
      this.previousTime += delta
      const t = this.mix
      this.rowA = rowAt(this.previous, this.previousTime)
      this.rowB = row
      this.blend = t * t * (3 - 2 * t)
    } else {
      this.previous = null
      this.rowA = row
      this.rowB = row
      this.blend = 0
    }
  }
}
