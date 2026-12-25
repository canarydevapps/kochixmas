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
 *  speed: beyond it the motion reads as slow motion or as a cartoon.
 *
 *  MAX_RATE was 1.8, which capped the ~3.07 m/s run clip at ~5.5 m/s; the
 *  player now sprints at 7.5 (`avatar/speed.ts` PLAYER_SPEED), and past the cap
 *  the feet skate. 2.6 covers 7.5 m/s for any figure down to ~0.94 of capture
 *  height — fast legs read as a sprint, skating reads as a bug. */
const MIN_RATE = 0.4
export const MAX_RATE = 2.6

/** Ground speed a sprint lean starts at, and where it is full, m/s. */
const LEAN_FROM = 6
const LEAN_FULL = 13.5
/** Full sprint lean, radians: about 13 degrees, a sprinter's drive phase. */
export const SPRINT_LEAN = 0.23

/**
 * Forward lean of the whole figure for a ground speed, radians.
 *
 * WHY. Past ~7 m/s the captured run clip cannot cover the ground with a
 * believable step rate — a 13.5 m/s player sprint would need 3.9 m steps at
 * 3.5 steps/s, or 11 steps/s at the clip's own stride — so the clip is held at
 * MAX_RATE and the body leans into it instead, which is what reads as "flat
 * out" at a distance. Smoothstep in, so a jog never tips.
 */
export function sprintLean(speed: number): number {
  if (!(speed > LEAN_FROM)) return 0
  const t = Math.min(1, (speed - LEAN_FROM) / (LEAN_FULL - LEAN_FROM))
  return SPRINT_LEAN * t * t * (3 - 2 * t)
}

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
