/**
 * rehearsal.ts — driving the midnight sequence from the URL.
 *
 * ## Why this exists
 *
 * The midnight moment happens once, at midnight on 31 December 2026, and there
 * is no second take. Everything about it therefore has to be watchable on a
 * Tuesday afternoon in December, at any second of the sequence, at any speed,
 * as many times as it takes — otherwise it gets built blind and debugged on the
 * night.
 *
 * `?hour=` already freezes the sky at a chosen Kochi hour. This adds `?seq=`,
 * which freezes the COUNTDOWN: it tells the sequence driver to ignore the real
 * countdown entirely and start the whole thing at a chosen second.
 *
 * ```
 * http://localhost:5173/?hour=23.9&seq=-70
 *   the full thing: ten seconds of ordinary sky, the minute countdown, the
 *   silence, the wall of shells at zero, the effigy going up, the show.
 *
 * http://localhost:5173/?hour=23.9&seq=-70&rate=6
 *   the same, at six times speed. The whole eleven-minute show in under two.
 *
 * http://localhost:5173/?hour=23.9&seq=520
 *   straight into the build and the finale.
 *
 * http://localhost:5173/?hour=23.9&seq=55&rate=2
 *   the burn: the effigy catching, climbing, engulfed and folding.
 * ```
 *
 * ## Still no device clock
 *
 * The rule in `midnightSequence.ts` is that nothing in this module reads
 * `Date.now()`, because a countdown on the device clock is a countdown that is
 * wrong. A rehearsal does not break that rule: `?seq=` gives a STARTING POINT
 * on the sequence, and the time that elapses from it is measured with
 * `performance.now()`, which is monotonic and is not the wall clock. There is
 * still no reading of what time it is anywhere in this module.
 *
 * ## It cannot fire by accident
 *
 * A visitor who does not type `?seq=` gets the real countdown. The parameter is
 * read exactly once, at module load, and logged to the console when it is
 * active, so nobody can be looking at a rehearsal and think it is the night.
 */

/** How far past the moment a rehearsal runs before it loops. */
const REHEARSAL_TAIL = 700

export type RehearsalClock = {
  /**
   * Where the rehearsal starts, in seconds relative to the moment. Negative is
   * before midnight. This is the `t` the sequence functions take.
   */
  startT: number
  /**
   * `secondsToMidnight` the driver should anchor on — the same number the real
   * countdown would supply at `startT`. Positive before the moment.
   */
  startSeconds: number
  /** Playback rate. 1 is real time; 6 watches the whole show in under two minutes. */
  rate: number
  /** Loop back to `startT` once the show is over. */
  loop: boolean
  /** Seconds of sequence time one loop covers. */
  loopSpan: number
}

/**
 * Parse a rehearsal out of a query string. Returns null when there is none,
 * which is the case for every real visitor.
 *
 * Exported separately from the module-load read below so it can be tested in
 * Node without a `window`.
 */
export function readRehearsal(search: string): RehearsalClock | null {
  const params = new URLSearchParams(search)

  const raw = params.get('seq') ?? params.get('sequence')
  const shorthand = params.get('rehearse') ?? params.get('rehearsal')

  let startT: number | null = null
  if (raw != null && raw !== '') {
    const value = Number(raw)
    if (Number.isFinite(value)) startT = value
  } else if (shorthand != null && shorthand !== '0' && shorthand !== 'false') {
    // `?rehearse=1` is the one people will actually type. Ten seconds of
    // ordinary sky, then the whole minute.
    startT = -70
  }
  if (startT === null) return null

  // Clamped to the span the show script covers, plus a little room on each end.
  startT = Math.min(Math.max(startT, -600), REHEARSAL_TAIL - 5)

  const rateRaw = Number(params.get('rate') ?? '1')
  const rate = Number.isFinite(rateRaw) ? Math.min(Math.max(rateRaw, 0.05), 60) : 1

  const loopRaw = params.get('loop')
  const loop = loopRaw !== '0' && loopRaw !== 'false'

  return {
    startT,
    startSeconds: -startT,
    rate,
    loop,
    loopSpan: Math.max(REHEARSAL_TAIL - startT, 10),
  }
}

/**
 * The rehearsal for this page load, read once. `null` for every ordinary
 * visitor, which is the whole point.
 */
export const REHEARSAL: RehearsalClock | null =
  typeof window === 'undefined' ? null : readRehearsal(window.location.search)

if (REHEARSAL !== null && typeof console !== 'undefined') {
  // Loud on purpose. Anyone looking at a rehearsal must know they are.
  console.info(
    `[midnight] REHEARSAL — starting at t = ${REHEARSAL.startT}s, rate ${REHEARSAL.rate}x, ` +
      `${REHEARSAL.loop ? `looping every ${REHEARSAL.loopSpan}s` : 'once'}. ` +
      'The real countdown is ignored. Remove ?seq= from the URL to go back to it.',
  )
}
