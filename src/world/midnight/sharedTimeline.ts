/**
 * One clock for the shared moment.
 *
 * The midnight sequence (Pappanji, fireworks, stage wall) runs on
 * `liveSequenceSeconds()`: the server clock, folded onto the hourly replay and
 * overridden by a `?seq=` rehearsal. The social count-in used to read the raw
 * server clock instead, so under a rehearsal or an hourly replay the big "3, 2,
 * 1" and the cheer were on a different clock from the effigy and the wall of
 * shells — the two halves of the moment could not line up.
 *
 * This resolves the count-in from the SAME number the sequence uses whenever a
 * sequence is running, and from the raw server clock otherwise (the two-minute
 * gather before the sequence's own one-minute lead, and the plain festival
 * night). Pure in `resolveMomentSeconds`; the reader below just wires it to
 * the live clocks.
 */

import { EVENT } from '../../event'
import { serverNow } from '../../net/serverClock'
import { IDLE_T, liveSequenceSeconds } from '../pappanji/midnightSequence'
import { midnightPhaseInto, type MidnightTimeline } from '../social/midnight'

/**
 * Seconds to the moment for the social layer: positive before, negative after.
 *
 * @param sequenceT the sequence's own `t` (negative before the moment), or
 *        `IDLE_T` when no sequence is running.
 * @param rawSecondsToMidnight seconds to the real midnight by the server clock.
 */
export function resolveMomentSeconds(sequenceT: number, rawSecondsToMidnight: number): number {
  if (Number.isFinite(sequenceT) && sequenceT > IDLE_T / 2) return -sequenceT
  return rawSecondsToMidnight
}

/** Seconds to the real midnight by the server clock. Never the device clock alone. */
export function rawSecondsToMidnight(): number {
  return (EVENT.target.getTime() - serverNow()) / 1000
}

const shared: MidnightTimeline = { phase: 'off', progress: 0, secondsToMidnight: 0, count: -1 }

/**
 * The count-in timeline, right now. Returns the SAME object every call (no
 * per-frame allocation); read it, do not keep it.
 *
 * @param fallbackSeconds raw seconds to midnight, if the caller already has
 *        them; read from the server clock otherwise.
 */
export function readSharedTimeline(fallbackSeconds?: number): MidnightTimeline {
  const raw =
    fallbackSeconds !== undefined && Number.isFinite(fallbackSeconds)
      ? fallbackSeconds
      : rawSecondsToMidnight()
  return midnightPhaseInto(resolveMomentSeconds(liveSequenceSeconds(), raw), shared)
}
