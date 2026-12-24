/**
 * When the activities react to midnight. Pure functions of time, so they can be
 * tested and so a rehearsal (`?seq=`) and the real night take the same path.
 *
 * The sequence clock is the Pappanji's own (`liveSequenceSeconds()`): seconds
 * relative to the moment, negative before, folded onto the hourly replay, and
 * honouring `?seq=`/`?rate=`. Nothing here reads the device clock.
 */

import { IDLE_T } from '../pappanji/midnightSequence'
import { IGNITION_END } from '../pappanji/burn'

/**
 * Seconds after the moment that the wish box's slips fly into the fire: once
 * the rag at the boots has caught (IGNITION_END) and the flames have started
 * up the robe, so the embers land in visible fire rather than on a figure that
 * is only smoking.
 */
export const SLIP_BURN_T = IGNITION_END + 4

/** How long the "Let it go" moment stays on screen, ms. */
export const MOMENT_MS = 7000

/** True once the sequence has reached the moment (stars light at T-0). */
export function reachedMoment(t: number): boolean {
  return t > IDLE_T / 2 && t >= 0
}

/** True on the one frame the sequence crosses `at`, going forward. A jump of
 *  more than a few seconds is a seek or a replay, not a crossing. */
export function crossed(previous: number, t: number, at: number): boolean {
  return previous > IDLE_T / 2 && previous < at && t >= at && t - previous < 3
}

/**
 * The most recent scheduled slip burn at or before `serverMs`, as a server
 * time: midnight + SLIP_BURN_T, then the same point of every hourly replay.
 * -Infinity before the first one. Slips dropped before this have burned.
 */
export function lastScheduledBurn(serverMs: number, targetMs: number): number {
  const first = targetMs + SLIP_BURN_T * 1000
  if (!(serverMs >= first)) return Number.NEGATIVE_INFINITY
  return first + Math.floor((serverMs - first) / 3_600_000) * 3_600_000
}

/** Slips still in the box: dropped after the last burn, real or rehearsed. */
export function slipsInBox(slips: readonly number[], lastBurn: number): number {
  let count = 0
  for (const at of slips) if (at > lastBurn) count++
  return count
}
