/**
 * WHEN THE PARADE IS ON: pure functions of the shared clock.
 *
 * Every client asks these with `serverNow()` and gets the same answer, so the
 * drummers are at the same metre of the route on every screen. Nothing is
 * sent, nothing is stored.
 *
 * `?parade=now` (dev builds) starts a parade for THIS client at the moment the
 * world first asks, on top of the timetable, and repeats it back to back; `?parade=90`
 * starts it 90 s in, for checking the back of the column without a wait.
 */

import { COLUMN_LENGTH, PARADE_SCHEDULE, PARADE_SPEED } from './config'
import { PATH_LENGTH } from './route'

const MIN = 60_000

/** Seconds a parade lasts: the head walks the whole path, then the tail clears it. */
export const PARADE_DURATION_S = (PATH_LENGTH + COLUMN_LENGTH) / PARADE_SPEED
export const PARADE_DURATION_MS = PARADE_DURATION_S * 1000

/** `?parade=now` repeats its parade this often, ms. */
const FORCED_CYCLE_MS = PARADE_DURATION_MS + 30_000

/** The start grid in force at `t`, minutes. */
function periodAt(t: number): number {
  const { nye } = PARADE_SCHEDULE
  return t >= nye.fromMs && t < nye.toMs ? nye.periodMin : PARADE_SCHEDULE.periodMin
}

/** The latest scheduled start at or before `t`, ms. */
export function lastStartAtOrBefore(t: number): number {
  const p = periodAt(t) * MIN
  return Math.floor(t / p) * p
}

/** The first scheduled start at or after `t`, ms. */
export function nextStartAtOrAfter(t: number): number {
  const { nye } = PARADE_SCHEDULE
  const p = periodAt(t) * MIN
  const next = Math.ceil(t / p) * p
  // Leaving the New Year window: its edge is on both grids, so it is a start.
  if (t < nye.toMs && next > nye.toMs) return nye.toMs
  return next
}

export type ParadeState = {
  /** True while any of the column is on the route. */
  active: boolean
  /** Start of the parade that is on, or of the last one, ms. */
  startMs: number
  /** Seconds since `startMs` (meaningful while active). */
  elapsedS: number
  /** The next start strictly after now (or the current one, if not yet begun), ms. */
  nextStartMs: number
  /** Seconds until `nextStartMs`. */
  untilNextS: number
}

/**
 * Where the timetable stands at `t`. `forcedStartMs` is the `?parade=now`
 * anchor: from it, forced parades repeat back to back (every duration + 30 s),
 * so a slow load or a long look never misses one. They count as extra runs
 * on top of the timetable.
 */
export function paradeStateAt(
  t: number,
  forcedStartMs: number | null = null,
  out: ParadeState = { active: false, startMs: 0, elapsedS: 0, nextStartMs: 0, untilNextS: 0 },
): ParadeState {
  let startMs = lastStartAtOrBefore(t)
  let forcedLast: number | null = null
  let forcedNext: number | null = forcedStartMs
  if (forcedStartMs !== null && forcedStartMs <= t) {
    forcedLast = forcedStartMs + Math.floor((t - forcedStartMs) / FORCED_CYCLE_MS) * FORCED_CYCLE_MS
    forcedNext = forcedLast + FORCED_CYCLE_MS
  }
  if (forcedLast !== null && forcedLast > startMs) startMs = forcedLast
  const elapsedS = (t - startMs) / 1000
  const active = elapsedS >= 0 && elapsedS < PARADE_DURATION_S
  let nextStartMs = nextStartAtOrAfter(t)
  if (nextStartMs === t) nextStartMs = nextStartAtOrAfter(t + 1)
  if (forcedNext !== null && forcedNext > t && forcedNext < nextStartMs) nextStartMs = forcedNext
  // Written into `out`, so a per-frame caller allocates nothing.
  out.active = active
  out.startMs = startMs
  out.elapsedS = elapsedS
  out.nextStartMs = nextStartMs
  out.untilNextS = (nextStartMs - t) / 1000
  return out
}

/** "1:00", "12:05", "0:09" — whole seconds, rounded up so it never reads 0:00 early. */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

/** A server time as IST wall-clock "21:40". IST is a fixed UTC+5:30 (no DST). */
export function formatIst(ms: number): string {
  const ist = Math.floor(ms / MIN) + 330
  const minutes = ((ist % 1440) + 1440) % 1440
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/**
 * The HUD toast's text, or null when there is nothing to say. Only shown to
 * players near the route (the caller measures that).
 */
export function toastText(state: ParadeState): string | null {
  if (state.active) return '🎉 The carnival parade is passing now!'
  if (state.untilNextS <= PARADE_SCHEDULE.announceS) return `🎉 Carnival parade starting in ${formatCountdown(state.untilNextS)}`
  return null
}

/**
 * Which announcement is due: two minutes, one minute and ten seconds before
 * the start, then the parade itself. Each is shown once, for
 * `PARADE_SCHEDULE.toastShowS`, so the key changes once per announcement and
 * names the parade it is about. Null when there is nothing to say.
 */
export function toastKey(state: ParadeState): string | null {
  if (state.active) return `${state.startMs}:now`
  const s = state.untilNextS
  if (s > PARADE_SCHEDULE.announceS) return null
  return `${state.nextStartMs}:${s > 60 ? 'soon' : s > 10 ? 'minute' : 'last'}`
}

/** The schedule sign's lines at the route start. Changes once per parade, not per second. */
export function signLines(state: ParadeState): [string, string] {
  if (state.active) return ['PARADE NOW!', `next ${formatIst(state.nextStartMs)} IST`]
  return [`NEXT ${formatIst(state.nextStartMs)}`, `IST · every ${periodAt(state.nextStartMs)} min`]
}

/* ------------------------------------------------- `?parade=now` (dev) --- */

/**
 * The URL's forced start: seconds INTO a parade to begin at (0 for `now`), or
 * null when there is none. Pure, for the tests.
 */
export function parseParadeParam(search: string): number | null {
  const raw = new URLSearchParams(search).get('parade')
  if (raw === null) return null
  if (raw === '' || raw === 'now' || raw === '1') return 0
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.min(n, PARADE_DURATION_S - 1) : null
}

let forced: number | null | undefined

/**
 * The `?parade=` forced start on the shared clock, fixed the first time the
 * world asks (so a slow load does not eat the parade). Null without the param.
 */
export function forcedParadeStart(now: number): number | null {
  if (forced !== undefined) return forced
  if (typeof window === 'undefined' || !import.meta.env?.DEV) return (forced = null)
  const into = parseParadeParam(window.location.search)
  forced = into === null ? null : now - into * 1000
  return forced
}
