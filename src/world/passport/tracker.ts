/**
 * Who is standing where, and for how long: the stamping rule, with no DOM.
 *
 * Fed the player's world position a few times a second. A landmark stamps
 * when the player has been inside one of its spots continuously for its
 * `dwellMs`; stepping out resets the clock. At most one stamp lands per
 * update, so two that come due together play their animations one after the
 * other instead of on top of each other.
 *
 * No allocation per update: the dwell clocks live in one typed array.
 */

import { insideLandmark, type Landmark } from './landmarks'

export type DwellState = {
  /** The landmark being waited on, or null. */
  id: string | null
  /** 0..1 of its dwell. */
  progress: number
}

export type StampTracker = {
  /**
   * Returns the id of a landmark whose stamp is now due, or null.
   * `isCollected` is asked per landmark; already-held stamps are skipped.
   */
  update(x: number, z: number, nowMs: number, isCollected: (id: string) => boolean): string | null
  /** The longest-running unfinished dwell, for a "hold still" hint. Reused object. */
  readonly dwell: DwellState
  /** Forget every clock (left the world, teleported). */
  reset(): void
}

export function createStampTracker(landmarks: readonly Landmark[]): StampTracker {
  const enteredAt = new Float64Array(landmarks.length).fill(Number.NaN)
  const dwell: DwellState = { id: null, progress: 0 }

  return {
    dwell,
    update(x, z, nowMs, isCollected) {
      let due: string | null = null
      dwell.id = null
      dwell.progress = 0
      for (let i = 0; i < landmarks.length; i++) {
        const landmark = landmarks[i]
        if (isCollected(landmark.id) || !insideLandmark(landmark, x, z)) {
          enteredAt[i] = Number.NaN
          continue
        }
        if (Number.isNaN(enteredAt[i])) enteredAt[i] = nowMs
        const held = nowMs - enteredAt[i]
        if (held >= landmark.dwellMs) {
          if (due === null) {
            due = landmark.id
            enteredAt[i] = Number.NaN
          }
        } else {
          const progress = held / landmark.dwellMs
          if (progress >= dwell.progress) {
            dwell.id = landmark.id
            dwell.progress = progress
          }
        }
      }
      return due
    },
    reset() {
      enteredAt.fill(Number.NaN)
      dwell.id = null
      dwell.progress = 0
    },
  }
}
