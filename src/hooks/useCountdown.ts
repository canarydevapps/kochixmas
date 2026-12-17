import { useEffect, useState } from 'react'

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

function read(target: Date): Countdown {
  const diff = target.getTime() - Date.now()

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

  useEffect(() => {
    let frame = 0

    const tick = () => {
      setValue(read(target))
      // Schedule the next tick on the next whole second rather than every 1000ms.
      frame = window.setTimeout(tick, 1000 - (Date.now() % 1000))
    }

    frame = window.setTimeout(tick, 1000 - (Date.now() % 1000))
    return () => window.clearTimeout(frame)
  }, [target])

  return value
}
