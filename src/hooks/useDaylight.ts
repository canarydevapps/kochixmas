import { useEffect, useState } from 'react'
import { computeDaylight, type Daylight } from '../world/daylight'

/**
 * Re-reads the clock every minute. Sky colours shift slowly enough that a
 * minute is imperceptible, and it keeps the scene off the render loop.
 */
export function useDaylight(intervalMs = 60_000): Daylight {
  const [daylight, setDaylight] = useState(() => computeDaylight(new Date()))

  useEffect(() => {
    const id = window.setInterval(
      () => setDaylight(computeDaylight(new Date())),
      intervalMs,
    )
    return () => window.clearInterval(id)
  }, [intervalMs])

  return daylight
}
