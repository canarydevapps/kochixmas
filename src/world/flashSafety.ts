/**
 * Strobe safety, shared by every rig that flashes.
 *
 * WCAG 2.3.1 (Three Flashes or Below Threshold): content must not flash more
 * than three times in any one second. Flashing in the 3–30 Hz band can trigger
 * seizures in photosensitive people. The DJ rig strobed at 2–4 flashes a beat
 * and the stage at up to 4, which at 128 BPM is 4–8.5 flashes a second.
 *
 * Strobes now flash at most as often per beat as keeps them under the limit at
 * the tempo actually playing, so they still land on the beat; and with
 * prefers-reduced-motion they do not flash at all.
 *
 * Pure module, no React, so the frame loops can call it directly. The media
 * query is read once and then followed, so changing the OS setting mid-visit
 * takes effect on the next frame.
 */

export const MAX_FLASHES_PER_SECOND = 3

let reducedMotion = false

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const query = window.matchMedia('(prefers-reduced-motion: reduce)')
  reducedMotion = query.matches
  query.addEventListener?.('change', (event) => {
    reducedMotion = event.matches
  })
}

/** False when the visitor has asked for reduced motion. */
export function strobesAllowed(): boolean {
  return !reducedMotion
}

/**
 * The most flashes per beat that stay at or under three a second at `bpm`,
 * never more than `requested`. 0 means "do not strobe at this tempo".
 */
export function safeFlashesPerBeat(requested: number, bpm: number): number {
  if (!strobesAllowed() || requested <= 0 || bpm <= 0) return 0
  const limit = Math.floor((MAX_FLASHES_PER_SECOND * 60) / bpm)
  return Math.max(0, Math.min(requested, limit))
}
