/**
 * What the Pappanji countdown board says, as a pure function of the countdown.
 *
 * The board reads the SAME countdown the HUD does (`readCountdown` in
 * `hooks/useCountdown.ts`: the room server's clock, or a `?seq=` rehearsal),
 * and this file only turns that reading into text. No canvas, no clock, no
 * three.js: every claim is checked in plain Node by
 * `tests/unit/pappanjiBoard.test.ts`.
 *
 * Modes:
 *   countdown  more than a minute to go: DD days HH:MM:SS
 *   final      the last 60 s: the seconds alone, big, pulsing (emissive only)
 *   greeting   from midnight: "HAPPY NEW YEAR 2027" and the Malayalam
 *              greeting, with a drawn flame. The flame glows hardest for the
 *              first `FINALE_DURATION_MS` (the fireworks); the greeting then
 *              stays for the rest of the night, there being nothing left to
 *              count down to.
 */

import { EVENT, FINALE_DURATION_MS } from '../../event'
import type { Countdown } from '../../hooks/useCountdown'

/** "Pappanji burns in". */
export const TITLE_EN = 'PAPPANJI BURNS IN'
/**
 * "പപ്പാഞ്ഞി കത്തിക്കാൻ" (to burn the Pappanji). Written as escapes so the
 * code points cannot be reordered or normalised by an editor; the test pins
 * them. Drawn as ONE string so the shaper forms the conjuncts (പ്പ, ഞ്ഞ, ത്ത,
 * ക്ക); never draw Malayalam a character at a time.
 */
export const TITLE_ML =
  '\u0D2A\u0D2A\u0D4D\u0D2A\u0D3E\u0D1E\u0D4D\u0D1E\u0D3F \u0D15\u0D24\u0D4D\u0D24\u0D3F\u0D15\u0D4D\u0D15\u0D3E\u0D7B'
export const FOOTER = '31 Dec \u00B7 Midnight \u00B7 Fort Kochi'
export const GREETING_EN = `HAPPY NEW YEAR ${EVENT.year}`
/** "പുതുവത്സരാശംസകൾ" (Happy New Year). Same rule as `TITLE_ML`. */
export const GREETING_ML =
  '\u0D2A\u0D41\u0D24\u0D41\u0D35\u0D24\u0D4D\u0D38\u0D30\u0D3E\u0D36\u0D02\u0D38\u0D15\u0D7E'
/** The whole greeting as one line, for anything that wants it flat. The flame is drawn, not an emoji. */
export const GREETING_LINE = `${GREETING_EN} \u00B7 ${GREETING_ML}`

export const FONT_LATIN = `'Segoe UI', system-ui, Roboto, 'Helvetica Neue', Arial, sans-serif`
export const FONT_MALAYALAM = `'Nirmala UI', 'Kartika', 'Noto Sans Malayalam', sans-serif`

export type BoardMode = 'countdown' | 'final' | 'greeting'

export type BoardFace = {
  mode: BoardMode
  /** Two-digit groups, zero padded. Days are capped at 99 for the fixed layout. */
  days: string
  hours: string
  minutes: string
  seconds: string
  /** True for the first FINALE_DURATION_MS after midnight: the flame burns brightest. */
  celebrating: boolean
  /** Changes exactly when the drawn face changes: the redraw trigger. */
  key: string
}

/** The last stretch that shows the seconds alone, ms. */
export const FINAL_MS = 60_000

const pad2 = (n: number) => String(Math.max(0, Math.min(99, Math.floor(n)))).padStart(2, '0')

export function boardFace(c: Countdown): BoardFace {
  const days = pad2(c.days)
  const hours = pad2(c.hours)
  const minutes = pad2(c.minutes)
  const seconds = pad2(c.seconds)
  if (c.arrived) {
    const celebrating = c.elapsed < FINALE_DURATION_MS
    return { mode: 'greeting', days, hours, minutes, seconds, celebrating, key: `greeting|${celebrating}` }
  }
  const mode: BoardMode = c.remaining < FINAL_MS ? 'final' : 'countdown'
  return {
    mode,
    days,
    hours,
    minutes,
    seconds,
    celebrating: false,
    key: `${mode}|${days}${hours}${minutes}${seconds}`,
  }
}

/** The countdown as the board reads it: "06 days 00:40:43", or the greeting. */
export function formatBoard(c: Countdown): string {
  const f = boardFace(c)
  if (f.mode === 'greeting') return GREETING_LINE
  if (f.mode === 'final') return f.seconds
  return `${f.days} days ${f.hours}:${f.minutes}:${f.seconds}`
}

/**
 * Pulse for the last minute, 0..1, once a second: a raised cosine of the
 * fraction of the displayed second, so it is 0 at every turn-over (no step,
 * no flash) and swells to 1 half-way through. The caller scales emissive by
 * at most a third with it: a breath, not a strobe.
 */
export function finalPulse(c: Countdown): number {
  if (c.arrived || c.remaining >= FINAL_MS) return 0
  const frac = (c.remaining % 1000) / 1000
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * frac)
}
