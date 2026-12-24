/**
 * FIXED LOOKS. The world no longer runs a continuous day/night cycle: it shows
 * one of three still-life lighting presets, picked when the page opens and
 * re-checked every minute, so the two switches a day land on time.
 *
 *   day       06:00-17:59 Kochi time. Sun up, bright sky; the lamps are off.
 *   evening   18:00-18:29. The sunset: the sun on the horizon, an orange sky,
 *             the festival's lamps just coming on.
 *   night     18:30-05:59. Full night, every lamp, string and bulb lit -- the
 *             whole New Year's Eve night, midnight included.
 *
 * `?look=day|evening|night` names one outright; `?hour=` maps that hour onto
 * the same three bands.
 *
 * WHY. The owner asked for exactly these three moments rather than a sky that
 * moves, to take lag out of the world: with the sun standing still the shadow
 * map is drawn when it can have changed instead of every frame (see
 * grade/StaticShadows.tsx), the grade keeps one program set in every look (see
 * `NightBloom.keepChain`), and the scene never re-renders because a colour
 * drifted a minute's worth.
 *
 * WHAT IS NOT FIXED. Only the LOOK -- sun, sky, fog, ambient, bloom/grade, and
 * the `nightFactor` that lamps and night emissives read. The event's timeline
 * (countdown, Pappanji burn, fireworks density, lanterns, the stage programme,
 * crowd fill) still runs on the real clock and on `?seq=` rehearsals exactly
 * as before; none of it reads this module.
 *
 * Time is Kochi time, as it always was in `daylight.ts`: the world is Kochi.
 */

import { computeDaylightForHour, kochiHour, type Daylight } from './daylight'

export type LookName = 'day' | 'evening' | 'night'

export const LOOK_NAMES: readonly LookName[] = ['day', 'evening', 'night']

/** The three bands, in Kochi hours: day from 06:00, evening 18:00, night 18:30. */
export const DAY_FROM = 6
export const EVENING_FROM = 18
export const NIGHT_FROM = 18.5

/** Which look an hour of the Kochi day gets. Also what `?hour=` maps onto. */
export function lookForHour(hour: number): LookName {
  const h = ((hour % 24) + 24) % 24
  if (h >= NIGHT_FROM || h < DAY_FROM) return 'night'
  if (h >= EVENING_FROM) return 'evening'
  return 'day'
}

function isLookName(value: string | null): value is LookName {
  return value === 'day' || value === 'evening' || value === 'night'
}

/** `?hour=` as a number in 0..24, or null when absent or not a number. */
export function hourOverride(search: string): number | null {
  const raw = new URLSearchParams(search).get('hour')
  if (raw === null || raw.trim() === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 24) : null
}

/**
 * The look for a page: `?look=` wins, then `?hour=`, then the Kochi clock.
 * Pure, so it can be tested without a window.
 */
export function chooseLook(search: string, now: Date): LookName {
  const named = new URLSearchParams(search).get('look')
  if (isLookName(named)) return named
  const hour = hourOverride(search)
  if (hour !== null) return lookForHour(hour)
  return lookForHour(kochiHour(now))
}

/**
 * True when the URL pins the look (`?look=` or `?hour=`), so there is no
 * point re-checking the clock.
 */
export function lookPinned(search: string): boolean {
  const params = new URLSearchParams(search)
  return isLookName(params.get('look')) || hourOverride(search) !== null
}

/** The hour each preset is cut from in the keyframed model of `daylight.ts`. */
export const LOOK_HOUR: Readonly<Record<LookName, number>> = {
  // Mid-afternoon: high enough for a bright sky, low enough for shadows with
  // some length to them.
  day: 15,
  // The keyframe tuned as the sunset (see daylight.ts, "THE DUSK HOLE").
  evening: 18.2,
  night: 22,
}

/**
 * At 18:12 the modelled sun is 1.75 m under the 2 m line `showSun` draws it
 * above, so the evening preset would have no sun in it. It borrows the disc's
 * place from 18:00 instead -- sitting on the horizon -- and keeps every colour
 * and level of the tuned 18:12 keyframe.
 */
const EVENING_DISC_HOUR = 18.0

function build(name: LookName): Daylight {
  const base = computeDaylightForHour(LOOK_HOUR[name])
  if (name !== 'evening') return base
  const disc = computeDaylightForHour(EVENING_DISC_HOUR).sunDiscPosition
  return { ...base, sunDiscPosition: disc, showSun: true, showMoon: false }
}

const cache = new Map<LookName, Daylight>()

/**
 * The preset itself. The SAME object every call, so a component memoised on
 * it never re-renders for the look; treat it as read-only.
 */
export function lookDaylight(name: LookName): Daylight {
  let daylight = cache.get(name)
  if (daylight === undefined) {
    daylight = build(name)
    cache.set(name, daylight)
  }
  return daylight
}
