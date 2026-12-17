import { useEffect, useState } from 'react'

import { serverNow } from '../net/serverClock'
import { primeServerClock } from '../net/timeSync'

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
function read(target: Date): Countdown {
  const diff = target.getTime() - serverNow()

  if (diff <= 0) {
    return {
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      remaining: 0,
      elapsed: -diff,
      arrived: true,
    }
  }

  const totalSeconds = Math.floor(diff / 1000)
  return {
    days: Math.floor(totalSeconds / 86400),
    hours: Math.floor(totalSeconds / 3600) % 24,
    minutes: Math.floor(totalSeconds / 60) % 60,
    seconds: totalSeconds % 60,
    remaining: diff,
    elapsed: 0,
    arrived: false,
  }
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
  useEffect(() => {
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
      // Land each tick on the next whole second OF THE SERVER'S CLOCK, not of
      // this device's. The delay itself is a local interval, but where the
      // boundary falls is the shared thing: it is what makes a hundred phones
      // flip from 0:03 to 0:02 together.
      frame = window.setTimeout(tick, 1000 - (serverNow() % 1000))
    }

    frame = window.setTimeout(tick, 1000 - (serverNow() % 1000))
    return () => window.clearTimeout(frame)
  }, [target])

  return value
}
