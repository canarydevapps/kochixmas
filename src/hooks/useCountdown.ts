import { useEffect, useState } from 'react'

import { serverNow } from '../net/serverClock'
import { primeServerClock } from '../net/timeSync'
import { REHEARSAL, type RehearsalClock } from '../world/pappanji/rehearsal'

export type Countdown = {
  days: number
  hours: number
  minutes: number
  seconds: number
  /** Milliseconds remaining; 0 once the target has passed. */
  remaining: number
  /** Milliseconds since the target passed; 0 before it. */
  elapsed: number
  arrived: boolean
}

/*
 * SERVER TIME, NOT DEVICE TIME.
 *
 * This countdown decides when Pappanji burns — App.tsx derives
 * `secondsToMidnight` from it and hands that to the midnight sequence. Reading
 * `Date.now()` here meant every phone chose its own midnight: two people
 * standing together saw the effigy go up seconds apart, and anyone with a
 * drifted or manually-set clock saw it at the wrong time entirely, on their own.
 *
 * `serverNow()` is the device clock plus the offset agreed with the room server
 * (see src/net/serverClock.ts). With no server, before the first probe, or with
 * multiplayer switched off it falls back to `Date.now()`, so the single-player
 * world behaves exactly as it did.
 */

/*
 * ...AND REHEARSAL TIME, WHICH IS NEITHER.
 *
 * `?seq=` (see `world/pappanji/rehearsal.ts`) exists so the midnight moment can
 * be watched on a Tuesday afternoon, at any second, at any speed. The sequence
 * driver has honoured it since it was written. THIS module did not — and this
 * module is where `secondsToMidnight` comes from for both `Scene.tsx` (which
 * feeds the Pappanji and the social layer) and the on-screen digits.
 *
 * The consequence was that nobody had ever watched the sequence end to end: a
 * rehearsal moved the effigy and the sky but left the clock reading thirteen
 * days, and the two halves of the moment were driven by different inputs. A
 * rehearsal now drives everything from one number.
 *
 * This does not break the no-wall-clock rule. Under a rehearsal `target` is
 * ignored COMPLETELY, and the time that has passed is measured on the monotonic
 * clock — `performance.now()`, which cannot be changed by the user, by NTP or
 * by a timezone and only ever goes forward. The rehearsal's own `startSeconds`
 * is the origin. There is no reading of what time it is anywhere on this path.
 */

/**
 * The monotonic reading at which this page load's rehearsal is taken to have
 * begun. Captured once, at module load, for the same reason `REHEARSAL` itself
 * is: a rehearsal is a property of the page load, and an anchor that moved
 * would make the clock jump.
 */
const REHEARSAL_ANCHOR_MS = typeof performance !== 'undefined' ? performance.now() : 0

const monotonicNow = (): number => (typeof performance !== 'undefined' ? performance.now() : 0)

function split(diffMs: number): Countdown {
  if (diffMs <= 0) {
    return {
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      remaining: 0,
      elapsed: -diffMs,
      arrived: true,
    }
  }

  const totalSeconds = Math.floor(diffMs / 1000)
  return {
    days: Math.floor(totalSeconds / 86400),
    hours: Math.floor(totalSeconds / 3600) % 24,
    minutes: Math.floor(totalSeconds / 60) % 60,
    seconds: totalSeconds % 60,
    remaining: diffMs,
    elapsed: 0,
    arrived: false,
  }
}

/**
 * The countdown, as a pure function of its three inputs. The whole decision
 * lives here so it can be tested without a `window`, a server or a clock.
 *
 * @param target the moment, for an ordinary visitor. IGNORED under a rehearsal.
 * @param serverNowMs the server-corrected reading of now, in ms. Ignored under
 *        a rehearsal.
 * @param rehearsal this page load's `?seq=`, or `null` for every real visitor.
 * @param sinceRehearsalStartMs monotonic milliseconds since the rehearsal
 *        began — `performance.now()` minus the anchor, NOT a wall-clock value.
 *        Ignored when `rehearsal` is null.
 *
 * The rehearsal arithmetic is deliberately the same as the sequence driver's
 * `liveSequenceSeconds()`: elapsed time scaled by `rate`, folded onto
 * `loopSpan` when the rehearsal loops. Two clocks that have to agree to the
 * second are written as one expression in two places rather than two different
 * expressions that happen to match today.
 */
export function countdownAt(
  target: Date,
  serverNowMs: number,
  rehearsal: RehearsalClock | null,
  sinceRehearsalStartMs: number,
): Countdown {
  if (rehearsal !== null) {
    let elapsedSeconds = (Math.max(0, sinceRehearsalStartMs) / 1000) * rehearsal.rate
    if (rehearsal.loop && rehearsal.loopSpan > 0) elapsedSeconds %= rehearsal.loopSpan
    // `startSeconds` is positive before the moment, matching `remaining`.
    const secondsToMoment = rehearsal.startSeconds - elapsedSeconds
    return split(secondsToMoment * 1000)
  }

  return split(target.getTime() - serverNowMs)
}

/**
 * This page load's countdown, right now.
 *
 * A thin call. `REHEARSAL` is passed through here and NOWHERE else, which is
 * the single wiring fact that `tests/unit/countdownRehearsal.test.ts` pins: if
 * this stops handing the rehearsal to `countdownAt`, `?seq=` silently goes back
 * to showing thirteen days and the test fails.
 */
function read(target: Date): Countdown {
  return countdownAt(target, serverNow(), REHEARSAL, monotonicNow() - REHEARSAL_ANCHOR_MS)
}

/**
 * The same reading `useCountdown` ticks with, for something that polls in its
 * own frame loop instead of re-rendering — the Pappanji countdown board
 * (`world/pappanjiboard`). One function, so the board in the world and the
 * HUD digits can never disagree: same server clock, same `?seq=` rehearsal.
 */
export function readCountdown(target: Date): Countdown {
  return read(target)
}

/**
 * How long to wait before redrawing.
 *
 * Ordinarily: land each tick on the next whole second OF THE SERVER'S CLOCK,
 * not of this device's. The delay itself is a local interval, but where the
 * boundary falls is the shared thing: it is what makes a hundred phones flip
 * from 0:03 to 0:02 together.
 *
 * Under a rehearsal at `rate` there is no shared boundary to land on and a
 * displayed second goes by in `1000 / rate` real milliseconds — so at `?rate=6`
 * a once-a-second tick would show every sixth digit and the last ten would be
 * two frames. It ticks per DISPLAYED second instead, floored at 50 ms so
 * `?rate=60` cannot ask for a redraw every frame.
 */
function nextTickMs(rehearsal: RehearsalClock | null): number {
  if (rehearsal !== null) return Math.max(50, 1000 / Math.max(rehearsal.rate, 0.05))
  return 1000 - (serverNow() % 1000)
}

/** Ticks once a second, re-aligning to the wall clock so it never drifts. */
export function useCountdown(target: Date): Countdown {
  const [value, setValue] = useState(() => read(target))

  // Agree the clock with the server before the first digit is drawn.
  //
  // The socket-based sync in useRoom only starts once a player enters the
  // world, and this countdown is on screen from page load — so without this a
  // visitor arriving at 23:59:50 would watch the last ten seconds, and possibly
  // the burn, on their own phone's clock. One fetch, idempotent, fire and
  // forget: if it fails we are exactly where we were, on the device clock.
  //
  // Skipped entirely under a rehearsal, which does not consult the server
  // reading at all and so has nothing to wait for.
  useEffect(() => {
    if (REHEARSAL !== null) return
    void primeServerClock().then((synced) => {
      // Redraw once the offset lands, rather than waiting up to a second for
      // the next tick to notice. Matters only in the last few seconds, which is
      // the only time it matters at all.
      if (synced) setValue(read(target))
    })
  }, [target])

  useEffect(() => {
    let frame = 0

    const tick = () => {
      setValue(read(target))
      frame = window.setTimeout(tick, nextTickMs(REHEARSAL))
    }

    frame = window.setTimeout(tick, nextTickMs(REHEARSAL))
    return () => window.clearTimeout(frame)
  }, [target])

  return value
}
