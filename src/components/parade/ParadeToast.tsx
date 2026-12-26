import { useEffect, useState } from 'react'
import { serverNow } from '../../net/serverClock'
import { localPose } from '../../player/localPose'
import { PARADE_SCHEDULE } from '../../world/parade/config'
import { pathPolyline } from '../../world/parade/route'
import { forcedParadeStart, paradeStateAt, toastKey, toastText } from '../../world/parade/schedule'

/**
 * "🎉 Carnival parade starting in 1:00" — a small chip for players near the
 * parade route, two minutes, one minute and ten seconds before the start and
 * once when it sets off. Each announcement stays `toastShowS` and fades, so
 * it never sits over the scene (on a phone held sideways it moves right, clear of
 * the star hunt's Hint button; it used to stay up for the whole parade, over
 * the Pappanji's countdown board). Drawn in the Hud's top-left column.
 * Polled twice a second from the shared clock; nothing is sent anywhere.
 */

const FADE_MS = 700

/** The announcement last shown and when, kept across photo mode's unmount so none repeats. */
let shownKey: string | null = null
let shownAt = 0

/** The route every 4 m, for the "near the route" test. */
const ROUTE = pathPolyline(4)

/** Metres from (x, z) to the nearest point of the route. */
export function distanceToRoute(x: number, z: number): number {
  let best = Infinity
  for (const [px, pz] of ROUTE) {
    const d = (px - x) * (px - x) + (pz - z) * (pz - z)
    if (d < best) best = d
  }
  return Math.sqrt(best)
}

/** `held`: the controls card is open in the same column, so wait: an announcement still due is made when it shuts. */
export default function ParadeToast({ held }: { held: boolean }) {
  const [text, setText] = useState<string | null>(null)
  const [fading, setFading] = useState(false)

  useEffect(() => {
    const check = () => {
      const t = serverNow()
      const state = paradeStateAt(t, forcedParadeStart(t))
      const near = distanceToRoute(localPose.x, localPose.z) <= PARADE_SCHEDULE.toastRangeM
      const key = near && !held ? toastKey(state) : null
      const now = performance.now()
      if (key !== null && key !== shownKey) {
        shownKey = key
        shownAt = now
      }
      const age = now - shownAt
      const showMs = PARADE_SCHEDULE.toastShowS * 1000
      if (key === null || age >= showMs + FADE_MS) setText(null)
      else {
        setText(toastText(state))
        setFading(age >= showMs)
      }
    }
    check()
    const id = window.setInterval(check, 500)
    return () => window.clearInterval(id)
  }, [held])

  if (!text) return null
  return (
    <div
      data-parade-toast
      role="status"
      className={`pointer-events-none max-w-[calc(100vw-1.5rem)] rounded-full border border-amber-300/50 bg-fuchsia-950/75 px-3 py-1 text-xs font-semibold text-amber-100 shadow-sm backdrop-blur-md transition-opacity duration-700 max-sm:mt-9 sm:[@media(max-height:480px)]:mt-4 sm:[@media(max-height:480px)]:ml-60 ${
        fading ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {text}
    </div>
  )
}
