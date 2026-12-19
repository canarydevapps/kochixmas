/**
 * NOBODY HAD EVER WATCHED THE SEQUENCE END TO END.
 *
 * `?seq=` has driven the midnight SEQUENCE since it was written — the effigy,
 * the sky, the attention timeline. It did not drive the CLOCK: `useCountdown`
 * read the server reading and nothing else, so a rehearsal showed the burn
 * while the digits said thirteen days, and `Scene.tsx` — which derives
 * `secondsToMidnight` from this same hook and hands it to the Pappanji and the
 * social layer — was being fed the real countdown while the sky was being fed
 * the rehearsal. The two halves of the moment ran on different inputs, which is
 * why the whole thing had never actually been seen.
 *
 * WHAT BREAKS WHAT:
 *
 *  - `read()` in `hooks/useCountdown.ts` stops passing `REHEARSAL` to
 *    `countdownAt` → "the hook hands the rehearsal through" fails.
 *  - `countdownAt` starts consulting `target` under a rehearsal → "a rehearsal
 *    ignores the target completely" fails.
 *  - the rate or loop arithmetic drifts from the sequence driver's → "advances
 *    at the rehearsal rate" / "folds onto the loop span" fail.
 *  - anything changes for an ordinary visitor → "an ordinary visitor is
 *    untouched" fails.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { countdownAt } from '../../src/hooks/useCountdown'
import { readRehearsal, type RehearsalClock } from '../../src/world/pappanji/rehearsal'

const sourceOf = (relative: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${relative}`, import.meta.url)), 'utf8')

/** The real event, for the "ordinary visitor" half. */
const TARGET = new Date('2026-12-31T18:30:00.000Z')

/** A target deliberately nowhere near anything, to prove it is ignored. */
const ABSURD_TARGET = new Date('2041-07-04T00:00:00.000Z')

describe('countdownAt: the ordinary visitor', () => {
  it('is byte-identical to the old server-clock behaviour', () => {
    /*
     * The old `read()` was `split(target.getTime() - serverNow())`. With no
     * rehearsal that is exactly what `countdownAt` must still be, and the
     * monotonic argument must be ignored entirely.
     */
    const serverNowMs = TARGET.getTime() - (13 * 86400 + 4 * 3600 + 22 * 60 + 10) * 1000
    const value = countdownAt(TARGET, serverNowMs, null, 0)
    expect(value.days).toBe(13)
    expect(value.hours).toBe(4)
    expect(value.minutes).toBe(22)
    expect(value.seconds).toBe(10)
    expect(value.arrived).toBe(false)
    expect(value.elapsed).toBe(0)
    expect(value.remaining).toBe(TARGET.getTime() - serverNowMs)

    // The monotonic reading is not consulted with no rehearsal. If it ever is,
    // an ordinary visitor's clock starts depending on how long the tab has been
    // open, which is the subtlest possible way to break this.
    expect(countdownAt(TARGET, serverNowMs, null, 9_999_999)).toEqual(value)
  })

  it('reports arrival and elapsed time after the moment, as before', () => {
    const value = countdownAt(TARGET, TARGET.getTime() + 90_000, null, 0)
    expect(value.arrived).toBe(true)
    expect(value.elapsed).toBe(90_000)
    expect(value.remaining).toBe(0)
    expect(value.days).toBe(0)
    expect(value.seconds).toBe(0)
  })

  it('an ordinary visitor is untouched: no ?seq= means no rehearsal at all', () => {
    // The parse side of the same fact — the parameter cannot fire by accident.
    expect(readRehearsal('')).toBeNull()
    expect(readRehearsal('?hour=23.9')).toBeNull()
    expect(readRehearsal('?rate=6')).toBeNull()
  })
})

describe('countdownAt: under a rehearsal', () => {
  const rehearsal = (search: string): RehearsalClock => {
    const parsed = readRehearsal(search)
    if (parsed === null) throw new Error(`no rehearsal in ${search}`)
    return parsed
  }

  it('a rehearsal ignores the target completely', () => {
    /*
     * THE WHOLE POINT. `?seq=-70` means "start seventy seconds before the
     * moment", whatever the calendar says. Two absurdly different targets and
     * two absurdly different server readings must give the same clock.
     */
    const seq = rehearsal('?seq=-70')
    const a = countdownAt(TARGET, TARGET.getTime(), seq, 0)
    const b = countdownAt(ABSURD_TARGET, 0, seq, 0)
    expect(a).toEqual(b)
    expect(a.arrived).toBe(false)
    expect(a.days).toBe(0)
    expect(a.hours).toBe(0)
    expect(a.minutes).toBe(1)
    expect(a.seconds).toBe(10)
    expect(a.remaining).toBeCloseTo(70_000, 6)
  })

  it('starts at the second ?seq= names, on both sides of the moment', () => {
    // Before: ?seq=-70 is seventy seconds to go.
    expect(countdownAt(TARGET, 0, rehearsal('?seq=-70'), 0).remaining).toBeCloseTo(70_000, 6)
    // After: ?seq=55 is fifty-five seconds INTO the burn, so already arrived.
    const burning = countdownAt(TARGET, 0, rehearsal('?seq=55'), 0)
    expect(burning.arrived).toBe(true)
    expect(burning.elapsed).toBeCloseTo(55_000, 6)
    // `?rehearse=1` is the shorthand everybody types: ten seconds of ordinary
    // sky, then the whole minute.
    expect(countdownAt(TARGET, 0, rehearsal('?rehearse=1'), 0).remaining).toBeCloseTo(70_000, 6)
  })

  it('advances on the monotonic clock, second by second, across zero', () => {
    const seq = rehearsal('?seq=-10')
    // The last ten seconds and the first five after, one real second at a time.
    const digits: string[] = []
    for (let ms = 0; ms <= 15_000; ms += 1000) {
      const v = countdownAt(ABSURD_TARGET, 0, seq, ms)
      digits.push(v.arrived ? `+${Math.round(v.elapsed / 1000)}` : `-${Math.round(v.remaining / 1000)}`)
    }
    expect(digits).toEqual([
      '-10', '-9', '-8', '-7', '-6', '-5', '-4', '-3', '-2', '-1',
      // Zero reads as arrived: `remaining <= 0` is the moment, which is the
      // same boundary the real clock uses.
      '+0', '+1', '+2', '+3', '+4', '+5',
    ])
  })

  it('advances at the rehearsal rate', () => {
    const fast = rehearsal('?seq=-60&rate=6')
    expect(fast.rate).toBe(6)
    // Six seconds of sequence time in one real second.
    expect(countdownAt(ABSURD_TARGET, 0, fast, 1000).remaining).toBeCloseTo(54_000, 6)
    // The whole minute in ten real seconds.
    expect(countdownAt(ABSURD_TARGET, 0, fast, 10_000).arrived).toBe(true)

    const slow = rehearsal('?seq=-60&rate=0.5')
    expect(countdownAt(ABSURD_TARGET, 0, slow, 10_000).remaining).toBeCloseTo(55_000, 6)
  })

  it('folds onto the loop span, so a looping rehearsal comes round again', () => {
    const seq = rehearsal('?seq=-70')
    expect(seq.loop).toBe(true)
    // One whole pass later it is back where it started.
    const start = countdownAt(ABSURD_TARGET, 0, seq, 0)
    const wrapped = countdownAt(ABSURD_TARGET, 0, seq, seq.loopSpan * 1000)
    expect(wrapped.remaining).toBeCloseTo(start.remaining, 3)
    // And halfway through the pass it is not.
    const middle = countdownAt(ABSURD_TARGET, 0, seq, (seq.loopSpan / 2) * 1000)
    expect(middle.arrived).toBe(true)
  })

  it('a non-looping rehearsal runs on past the end instead of wrapping', () => {
    const once = rehearsal('?seq=-70&loop=0')
    expect(once.loop).toBe(false)
    const far = countdownAt(ABSURD_TARGET, 0, once, (once.loopSpan + 500) * 1000)
    expect(far.arrived).toBe(true)
    expect(far.elapsed / 1000).toBeGreaterThan(once.loopSpan)
  })

  it('never goes backwards within one pass', () => {
    const seq = rehearsal('?seq=-70&loop=0')
    let previous = -Infinity
    for (let ms = 0; ms <= 200_000; ms += 250) {
      const v = countdownAt(ABSURD_TARGET, 0, seq, ms)
      const t = v.arrived ? v.elapsed : -v.remaining
      expect(t).toBeGreaterThanOrEqual(previous)
      expect(Number.isFinite(t)).toBe(true)
      previous = t
    }
  })

  it('a negative monotonic reading cannot wind the clock forward', () => {
    // `performance.now()` minus an anchor captured at module load is never
    // negative in practice, but a clamped input is one less thing to reason
    // about at the only moment of the year that matters.
    const seq = rehearsal('?seq=-70')
    expect(countdownAt(ABSURD_TARGET, 0, seq, -5000).remaining).toBeCloseTo(70_000, 6)
  })
})

describe('the hook hands the rehearsal through', () => {
  /*
   * The wiring fact, pinned textually: `read()` is the one place `REHEARSAL`
   * enters the countdown, and the regression is one deleted argument. A
   * behavioural test would need a `window.location.search` at module load,
   * which a rehearsal is read from exactly once and cannot be re-read.
   */
  const hook = sourceOf('hooks/useCountdown.ts')

  it('imports the rehearsal', () => {
    expect(hook).toMatch(/import\s*\{\s*REHEARSAL,[^}]*\}\s*from\s*'\.\.\/world\/pappanji\/rehearsal'/)
  })

  it('passes REHEARSAL into countdownAt', () => {
    expect(hook).toMatch(/countdownAt\(target,\s*serverNow\(\),\s*REHEARSAL,/)
  })

  it('measures rehearsal time on the monotonic clock, never the wall clock', () => {
    /*
     * The module's standing rule. `performance.now()` only ever measures the
     * GAP since the anchor; `Date.now()` must not be CALLED on this path at
     * all. Comments are stripped first — the header discusses `Date.now()` at
     * length, which is the point of the header.
     */
    const code = hook
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
    expect(code).toMatch(/performance\.now\(\)/)
    expect(code).not.toMatch(/Date\.now\(\)/)
  })

  it('ticks fast enough for the digits to move under ?rate=', () => {
    // At ?rate=6 a once-a-second redraw would show every sixth digit and the
    // final ten would be two frames.
    expect(hook).toMatch(/1000\s*\/\s*Math\.max\(rehearsal\.rate/)
  })
})
