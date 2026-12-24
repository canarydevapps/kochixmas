import { useEffect, useState } from 'react'
import { kochiHour, type Daylight } from '../world/daylight'
import { chooseLook, hourOverride, lookDaylight, lookPinned } from '../world/look'

function search(): string {
  return typeof window === 'undefined' ? '' : window.location.search
}

/**
 * How often the clock is asked whether the look should change. The looks are
 * fixed presets (see world/look.ts) with three boundaries a day -- 06:00,
 * 18:00, 18:30 -- so a minute is the whole error. Asking costs nothing: the
 * answer is the same string until a boundary, and React skips the update.
 */
const LOOK_RECHECK_MS = 60_000

/**
 * The world's lighting: one of the fixed presets in `world/look.ts`, chosen
 * from the Kochi clock when the page opens. `?look=day|evening|night` names
 * one outright; `?hour=21` maps that hour onto its band.
 *
 * The object is the SAME instance until the preset changes, so the memoised
 * scene does not re-render for the look in between.
 */
/**
 * DEVELOPMENT-DAY HOLD. The owner is building all day on 2026-12-24 and wants
 * daylight the whole time to see what they are placing. Only on the dev server
 * (`npm run dev`), never in a build, and it expires by itself at midnight Kochi
 * time. A `?look=` or `?hour=` in the URL still wins. Delete after today.
 */
const DEV_DAY_UNTIL = Date.parse('2026-12-25T00:00:00+05:30')

function devDayHold(): boolean {
  return import.meta.env.DEV && Date.now() < DEV_DAY_UNTIL
}

export function useDaylight(intervalMs = LOOK_RECHECK_MS): Daylight {
  const [pinned] = useState(() => lookPinned(search()))
  const [hold] = useState(() => !pinned && devDayHold())
  const [look, setLook] = useState(() => (hold ? 'day' : chooseLook(search(), new Date())))

  useEffect(() => {
    if (pinned || hold) return
    const id = window.setInterval(() => setLook(chooseLook(search(), new Date())), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs, pinned, hold])

  return lookDaylight(look)
}

/**
 * The Kochi hour, fractional, for the event's TIMELINE -- the crowd filling
 * up, the stage running order -- which keeps moving with the real clock even
 * though the look does not. `?hour=21` freezes it at that hour, as it always
 * has, so a test URL moves the programme and the crowd as well as the look.
 *
 * Re-read every minute: the running order changes on the quarter hour at the
 * finest, and only the components that ask for it re-render.
 */
export function useKochiHour(intervalMs = 60_000): number {
  const [override] = useState(() => hourOverride(search()))
  const [hour, setHour] = useState(() => override ?? kochiHour(new Date()))

  useEffect(() => {
    if (override !== null) return
    const id = window.setInterval(() => setHour(kochiHour(new Date())), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs, override])

  return hour
}
