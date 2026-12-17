/**
 * Snapshot buffering for remote players.
 *
 * The server relays positions ten times a second. Drawing whatever arrived last
 * would make everyone else move in 100 ms steps — visibly teleporting, and
 * worse whenever a frame is late. So each player's samples are kept in a small
 * ring buffer and the renderer asks for the world as it was ~100 ms ago, which
 * is always bracketed by two real samples and can therefore be interpolated.
 *
 * WHY local receive time, not the server clock: samples are stamped with the
 * moment they arrived here, and we render RENDER_DELAY_MS behind local `now`.
 * That sidesteps clock synchronisation entirely — no offset estimation, no
 * drift, no NTP-style handshake. Network jitter shows up as uneven arrival
 * times, which is exactly what the delay buffer exists to absorb. The server's
 * own timestamp is kept only to drop out-of-order frames.
 *
 * Everything in the hot path is allocation-free: samples are written into
 * preallocated slots and `sample()` fills a caller-owned array in place, so a
 * packed room does not hand the garbage collector 500 objects a second.
 */

import type { Appearance, PlayerState } from './protocol'
import { STATE } from './protocol'

/** How far behind local time we render. One tick plus a little slack: long
 *  enough to always have a sample on both sides, short enough that nobody
 *  notices the lag on a crowd walking at 1.4 m/s. */
export const RENDER_DELAY_MS = 100

/** 1.2 s of history at 10 Hz — more than the delay needs, so a burst of late
 *  frames still has something to interpolate between. */
const SAMPLE_CAPACITY = 12

/** No sample in this long means the player walked out of our 80 m interest
 *  radius, backgrounded their tab, or died quietly. Either way, stop drawing
 *  them rather than leaving a statue behind. */
const STALE_MS = 3000

/** Two samples further apart than this are not a walk, they are a reconnect or
 *  a spawn. Snap instead of sliding an avatar across Kochi. */
const SNAP_DISTANCE = 15
const SNAP_DISTANCE_SQ = SNAP_DISTANCE * SNAP_DISTANCE

/** What the renderer reads. Mutated in place between frames — treat as a view
 *  valid only until the next `sample()` call. */
export type RemotePlayerView = {
  id: string
  name: string
  appearance: Appearance
  x: number
  z: number
  yaw: number
  state: PlayerState
}

type Sample = {
  /** Local arrival time (performance-style ms from Date.now). */
  t: number
  x: number
  z: number
  yaw: number
  state: PlayerState
}

type Track = {
  id: string
  name: string
  appearance: Appearance
  /** Ring buffer, oldest-to-newest around `head`. */
  samples: Sample[]
  head: number
  count: number
  lastSampleAt: number
}

function emptySamples(): Sample[] {
  const samples: Sample[] = []
  for (let i = 0; i < SAMPLE_CAPACITY; i++) {
    samples.push({ t: 0, x: 0, z: 0, yaw: 0, state: STATE.IDLE })
  }
  return samples
}

/** Shortest-way-around interpolation, so someone turning past north does not
 *  spin 359 degrees the other way. */
export function lerpAngle(from: number, to: number, alpha: number): number {
  const twoPi = Math.PI * 2
  let delta = (to - from) % twoPi
  if (delta > Math.PI) delta -= twoPi
  if (delta < -Math.PI) delta += twoPi
  return from + delta * alpha
}

/**
 * Holds one ring buffer per remote player and answers "where was everyone
 * 100 ms ago". Owned by useRoom; the renderer only calls `sample()`.
 */
export class RemoteTracks {
  private tracks = new Map<string, Track>()

  get size(): number {
    return this.tracks.size
  }

  /** Called on welcome/join, and defensively on the first snapshot row for an
   *  unknown id (a snapshot can overtake its join frame on reconnect). */
  upsert(id: string, name: string, appearance: Appearance): void {
    const existing = this.tracks.get(id)
    if (existing !== undefined) {
      existing.name = name
      existing.appearance = appearance
      return
    }
    this.tracks.set(id, {
      id,
      name,
      appearance,
      samples: emptySamples(),
      head: -1,
      count: 0,
      lastSampleAt: 0,
    })
  }

  remove(id: string): void {
    this.tracks.delete(id)
  }

  clear(): void {
    this.tracks.clear()
  }

  has(id: string): boolean {
    return this.tracks.has(id)
  }

  /**
   * Records where a player was at local time `t`.
   * Out-of-order and duplicate arrivals are dropped: with UDP-like reordering
   * on a flaky mobile link, an older sample overwriting a newer one shows up as
   * a visible stutter.
   */
  push(id: string, t: number, x: number, z: number, yaw: number, state: PlayerState): void {
    const track = this.tracks.get(id)
    if (track === undefined) return

    if (track.count > 0) {
      const newest = track.samples[track.head]
      if (t < newest.t) return
    }

    track.head = (track.head + 1) % SAMPLE_CAPACITY
    const slot = track.samples[track.head]
    slot.t = t
    slot.x = x
    slot.z = z
    slot.yaw = yaw
    slot.state = state
    if (track.count < SAMPLE_CAPACITY) track.count++
    track.lastSampleAt = t
  }

  /** Index into the ring, `age` steps back from the newest sample. */
  private at(track: Track, age: number): Sample {
    const index = (track.head - age + SAMPLE_CAPACITY * 2) % SAMPLE_CAPACITY
    return track.samples[index]
  }

  /**
   * Fills `out` with every player worth drawing and returns how many were
   * written. `out` is reused across frames; entries past the returned count are
   * stale leftovers and must be ignored, not cleared (clearing them would mean
   * touching memory for nothing every frame).
   *
   * @param now local Date.now() — passed in so the caller can keep one clock.
   */
  sample(now: number, out: RemotePlayerView[]): number {
    const renderTime = now - RENDER_DELAY_MS
    let written = 0

    for (const track of this.tracks.values()) {
      if (track.count === 0) continue
      if (now - track.lastSampleAt > STALE_MS) continue

      const newest = this.at(track, 0)
      let x = newest.x
      let z = newest.z
      let yaw = newest.yaw
      let state = newest.state

      if (renderTime < newest.t) {
        // Walk back to the first sample at or before renderTime. `older` ends
        // up bracketing it together with the sample one step newer.
        let age = 1
        while (age < track.count && this.at(track, age).t > renderTime) age++

        if (age < track.count) {
          const older = this.at(track, age)
          const newer = this.at(track, age - 1)
          const span = newer.t - older.t
          const dx = newer.x - older.x
          const dz = newer.z - older.z

          if (dx * dx + dz * dz > SNAP_DISTANCE_SQ) {
            x = newer.x
            z = newer.z
            yaw = newer.yaw
            state = newer.state
          } else if (span <= 0) {
            x = newer.x
            z = newer.z
            yaw = newer.yaw
            state = newer.state
          } else {
            const alpha = Math.min(1, Math.max(0, (renderTime - older.t) / span))
            x = older.x + dx * alpha
            z = older.z + dz * alpha
            yaw = lerpAngle(older.yaw, newer.yaw, alpha)
            // Pose follows whichever sample we are closer to; blending an
            // animation index would be meaningless.
            state = alpha < 0.5 ? older.state : newer.state
          }
        } else {
          // We only have history newer than renderTime (player just appeared).
          // Showing the oldest known pose beats showing nothing.
          const oldest = this.at(track, track.count - 1)
          x = oldest.x
          z = oldest.z
          yaw = oldest.yaw
          state = oldest.state
        }
      }
      // else: renderTime is past our newest sample (a dropped frame or two).
      // Hold the last known pose rather than extrapolating — a wrong guess
      // rubber-bands, a held pose just pauses.

      const view = out[written]
      if (view === undefined) {
        out.push({ id: track.id, name: track.name, appearance: track.appearance, x, z, yaw, state })
      } else {
        view.id = track.id
        view.name = track.name
        view.appearance = track.appearance
        view.x = x
        view.z = z
        view.yaw = yaw
        view.state = state
      }
      written++
    }

    return written
  }
}
