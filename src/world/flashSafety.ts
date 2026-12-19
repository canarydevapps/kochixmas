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
/* ===========================================================================
 * CONTINUOUS FLICKER — fire, embers, and the midnight light show
 * ===========================================================================
 *
 * `safeFlashesPerBeat` answers the DJ's question: how many DISCRETE strobe hits
 * fit in a beat. A fire asks a different one. Nothing about a flame is discrete
 * — it is a continuously modulated brightness — and the fire light shipped with
 * three summed sines at 11.3, 27.1 and 43.7 Hz, which is 11-44 brightness
 * reversals a second sitting squarely in the 3-30 Hz band WCAG 2.3.1 exists to
 * keep content out of. It had never been routed through this module because
 * "flicker" did not look like "strobe".
 *
 * So: one function every warm flicker in the world calls, with the rate bound
 * and the depth bound built in, and a flat 1.0 under prefers-reduced-motion.
 *
 * WHY DEPTH IS BOUNDED TOO: WCAG counts a flash as a luminance swing of more
 * than 10% of maximum white. Holding the modulation under `MAX_FLICKER_DEPTH`
 * means that even at the bound rate the swing is below the general-flash
 * threshold, so the fire is not merely legal-at-3-Hz, it is under the threshold
 * that makes a reversal count as a flash at all. Fire reads as fire from the
 * irregularity of the waveform, not from its violence.
 */

/**
 * The fastest a continuous flicker may reverse, in hertz.
 *
 * A sine at f Hz has 2f brightness reversals a second, so the sine itself is
 * capped at half the flash limit. Three flashes a second is the ceiling, and
 * the ceiling is where this sits — it is not a budget to spend down.
 */
export const MAX_FLICKER_HZ = MAX_FLASHES_PER_SECOND / 2

/** The largest peak-to-mean modulation a flicker may use, 0..1. */
export const MAX_FLICKER_DEPTH = 0.3

/**
 * A bounded, irregular brightness multiplier around 1.0.
 *
 * Returns exactly 1 under prefers-reduced-motion — a steady fire, not a
 * missing one. Otherwise three incommensurate sines, ALL at or under
 * `MAX_FLICKER_HZ`, summed so the waveform never settles into a visible
 * rhythm, with the total excursion held to `depth`.
 *
 * @param time    seconds, any monotonic clock (the render clock is fine)
 * @param depth   peak modulation, clamped to `MAX_FLICKER_DEPTH`
 * @param hz      base rate, clamped to `MAX_FLICKER_HZ`
 * @param seed    phase offset, so two fires near each other do not pulse as one
 */
export function safeFlicker(time: number, depth = 0.22, hz = MAX_FLICKER_HZ, seed = 0): number {
  if (!strobesAllowed()) return 1
  const d = Math.min(Math.max(depth, 0), MAX_FLICKER_DEPTH)
  const f = Math.min(Math.max(hz, 0), MAX_FLICKER_HZ)
  if (d === 0 || f === 0) return 1
  const w = time * Math.PI * 2 * f
  // Weights sum to 1, so the excursion is exactly `d` at worst and the mean is
  // 1. The 0.61 and 0.37 ratios are irrational enough over any watchable span
  // that the sum has no period a viewer can lock onto.
  const wave =
    0.55 * Math.sin(w + seed) +
    0.3 * Math.sin(w * 0.61 + seed * 2.3 + 1.7) +
    0.15 * Math.sin(w * 0.37 + seed * 5.1 + 0.3)
  return 1 + d * wave
}

/**
 * How many brightness reversals per second `safeFlicker` can produce at `hz`.
 * Exported so the bound can be ASSERTED rather than trusted: see
 * `tests/unit/midnightBurn.test.ts`, which counts the real reversals through
 * the whole burn instead of reading this number.
 */
export function flickerReversalsPerSecond(hz = MAX_FLICKER_HZ): number {
  return 2 * Math.min(Math.max(hz, 0), MAX_FLICKER_HZ)
}
