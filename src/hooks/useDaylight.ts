import { useEffect, useState } from 'react'
import {
  computeDaylight,
  computeDaylightForHour,
  type Daylight,
} from '../world/daylight'

/**
 * `?hour=21` freezes the world at that Kochi hour. Handy for checking the night
 * scene in the middle of the afternoon; ordinary visitors never pass it.
 */
function frozenHour(): number | null {
  if (typeof window === 'undefined') return null
  const raw = new URLSearchParams(window.location.search).get('hour')
  if (raw == null) return null
  const value = Number(raw)
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 24) : null
}

/**
 * Re-reads the clock every minute. Sky colours shift slowly enough that a
 * minute is imperceptible, and it keeps the scene off the render loop.
 */
export function useDaylight(intervalMs = 60_000): Daylight {
  const [override] = useState(frozenHour)
  const [daylight, setDaylight] = useState(() =>
    override == null ? computeDaylight(new Date()) : computeDaylightForHour(override),
  )

  useEffect(() => {
    if (override != null) return
    const id = window.setInterval(
      () => setDaylight(computeDaylight(new Date())),
      intervalMs,
    )
    return () => window.clearInterval(id)
  }, [intervalMs, override])

  return daylight
}
