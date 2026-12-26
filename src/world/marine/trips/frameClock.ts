/**
 * THE BOATS' FRAME CLOCK: one boat time per rendered frame.
 *
 * WHY. Everything about a ridden boat is a pure function of the shared clock
 * (`serverNow() / 1000`): the hull the renderer draws, the deck point the ride
 * carries the body to, the lens carried with it, the remote riders' decks.
 * `serverNow()` is `Date.now()` plus an offset, read at the instant it is
 * called, so before this file each of those read a DIFFERENT time inside one
 * frame: the yachts were posed at priority -1, the rider and the lens some
 * milliseconds later at priority 0 (after the crowd, the water, the stage...),
 * and how many milliseconds varied frame to frame with the work in between.
 * At 10 m/s every millisecond is a centimetre, so the rider and the camera
 * jittered against the deck they stood on by 2 to 8 cm, frame to frame: the
 * "he flickers when the boat moves" the owner saw. On top of that `Date.now()`
 * ticks in whole milliseconds and the clock offset is slewed in 20-50 ms steps
 * by the time sync, each a visible hop of the whole boat.
 *
 * WHAT. `tickTripClock` is called once a frame, first thing (the boat modules'
 * earliest `useFrame`, idempotent per frame), and LATCHES the boat time:
 * advanced by the renderer's own frame delta (smooth: the same delta every
 * subscriber of the frame gets), eased toward the shared clock by a fraction
 * of the error each frame (so every player still sees the same boats, within
 * a few ms), and jumped only on a large error (first frame, a backgrounded tab,
 * a clock step). Every reader in that frame then gets THE SAME number, so the
 * hull, the rider, the lens and the remote riders are all at one pose.
 *
 * No frames (tests, the aerial map without the trips, a tab gone quiet): the
 * latch goes stale and `tripClock()` falls back to the shared clock itself.
 *
 * Pure: no three.js, no React.
 */

import { serverNow } from '../../../net/serverClock'

/** Error past which the latch jumps to the shared clock instead of easing, seconds. */
export const TRIP_CLOCK_JUMP = 0.25
/** Fraction of the error taken per second of frames while easing. */
const EASE_PER_SECOND = 1.5
/**
 * A latch this far behind the shared clock is stale (nobody is ticking it),
 * seconds. Well over the longest frame: at 0.5 a one-second hitch went stale
 * HALFWAY THROUGH the frame, and the rider was put 1.5 m off the hull drawn.
 */
const STALE = 5

let latched = Number.NaN
let frameKey = Number.NaN

/** The shared clock, seconds. */
function shared(): number {
  return serverNow() / 1000
}

/**
 * Latch this frame's boat time. `key` identifies the frame (R3F's
 * `state.clock.elapsedTime`, the same for every callback of one frame) and
 * `delta` is the frame's seconds. A second call with the same key is a no-op,
 * so every boat module may tick it from its own first callback.
 */
export function tickTripClock(key: number, delta: number): number {
  if (key === frameKey && Number.isFinite(latched)) return latched
  frameKey = key
  const target = shared()
  if (!Number.isFinite(latched) || !(delta >= 0) || !Number.isFinite(delta)) {
    latched = target
    return latched
  }
  const next = latched + delta
  const error = target - next
  if (Math.abs(error) > TRIP_CLOCK_JUMP) latched = target
  else latched = next + error * Math.min(1, delta * EASE_PER_SECOND)
  return latched
}

/** The boat time of the frame being drawn, seconds (the shared clock when nothing ticks). */
export function tripClock(): number {
  if (!Number.isFinite(latched)) return shared()
  const now = shared()
  return Math.abs(now - latched) > STALE ? now : latched
}

/** Forget the latch (tests). */
export function resetTripClock(): void {
  latched = Number.NaN
  frameKey = Number.NaN
}
