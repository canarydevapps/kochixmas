/**
 * One clock for the whole world, agreed with the room server.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------------
 * Pappanji burns at midnight. That is the one moment this entire thing was
 * built for, and until this file existed every phone decided when midnight was
 * from its own `Date.now()`. Two people standing next to each other on the
 * promenade would see the effigy go up seconds apart, and anyone whose phone
 * clock was wrong — a stale manual timezone, a drifted cheap handset, a device
 * that has not had a network in a week — would see it at the wrong time
 * entirely, alone.
 *
 * So the countdown reads `serverNow()` instead. Every client agrees with the
 * server, and therefore with each other, and midnight is one moment shared by
 * everyone in the world.
 *
 * ---------------------------------------------------------------------------
 * HOW (a miniature NTP)
 * ---------------------------------------------------------------------------
 * For each probe:
 *
 *     t0 = Date.now()            client sends 'p'
 *     tS = server's clock        server answers 'q' the instant it reads t0
 *     t3 = Date.now()            client receives 'q'
 *
 *     rtt    = t3 - t0
 *     offset = tS - (t0 + t3) / 2
 *
 * The offset is only exact if the two legs of the round trip took the same
 * time. They never quite do, and the error in the offset is bounded by half the
 * difference between them — so at worst `rtt / 2`. That bound is the whole
 * strategy:
 *
 *  1. Keep a window of recent samples.
 *  2. Trust the one with the LOWEST round trip. A fast round trip is one that
 *     queued nowhere, and a trip that queued nowhere is close to symmetric.
 *     This is why a window beats an average: averaging folds every delayed
 *     sample into the answer, while the minimum discards them.
 *  3. Slew towards it rather than jumping, so a countdown never stutters.
 *
 * `accuracyMs` reports half the best round trip in the window — the provable
 * bound, not a guess. On a LAN that is sub-millisecond; over Indian mobile data
 * expect 15-40 ms, which is two orders of magnitude finer than anyone can
 * perceive in a crowd counting down out loud.
 *
 * ---------------------------------------------------------------------------
 * RULES FOR CALLERS
 * ---------------------------------------------------------------------------
 * - Anything that decides WHEN something happens in the shared world reads
 *   `serverNow()`. The countdown, the midnight sequence, the finale.
 * - Anything that measures a DURATION locally — animation, interpolation,
 *   timeouts, the jitter maths next door in interpolation.ts — keeps using
 *   `Date.now()` or `performance.now()`. A clock that can be corrected
 *   underneath you is the wrong tool for measuring an interval, and a 40 ms
 *   correction applied mid-frame would show up as a visible hitch.
 * - `serverNow()` is safe before any sync and when there is no server at all:
 *   it falls back to the device clock, which is exactly the behaviour the world
 *   had before. Check `synced` only when you want to say something about it.
 */

/** Samples kept. At one probe per 15 s this is a four-minute window: long
 *  enough to hold a genuinely quiet moment of the network, short enough that a
 *  sample from before a tunnel change has aged out. */
const WINDOW = 16

/** A round trip longer than this is not a measurement, it is a stall — the tab
 *  was backgrounded mid-probe, or the radio was re-establishing. Including it
 *  would be harmless (the minimum ignores it) but discarding it keeps the
 *  window full of usable samples. */
const MAX_USABLE_RTT_MS = 4000

/**
 * A correction bigger than this is not drift, it is a different clock: the
 * device stepped its time, or we have just synced for the first time against a
 * phone that was minutes out. Jump straight to the truth instead of slewing —
 * easing a four-minute error in 20 ms steps would take the whole evening.
 */
const JUMP_THRESHOLD_MS = 250

/** Fraction of the remaining error taken per probe once synced. Halving the gap
 *  each time converges in two or three probes while still filtering the
 *  sample-to-sample noise that survives the minimum-RTT pick. */
const SLEW = 0.5

type Sample = {
  rtt: number
  offset: number
  /** Local time the sample was taken, for ageing the window. */
  at: number
}

export type ClockReading = {
  /** Milliseconds to add to `Date.now()` to get the server's clock. */
  offsetMs: number
  /** Bound on the error of `offsetMs`: half the best round trip seen. */
  accuracyMs: number
  /** Best round trip in the window — the network, not the clock. */
  bestRttMs: number
  /** False until the first usable probe lands. `now()` falls back to the device
   *  clock while this is false. */
  synced: boolean
  /** Usable probes in the window. */
  sampleCount: number
}

/**
 * The estimator. A class rather than module state so it can be driven directly
 * by a test with a fabricated network and a fabricated device clock — which is
 * the only honest way to show that a phone with a wrong clock ends up right.
 */
export class ServerClock {
  private samples: Sample[] = []
  private offset = 0
  private syncedFlag = false
  private best = Infinity
  private readonly readLocalTime: () => number

  /** @param readLocalTime the device clock. Injectable so a test can lie. */
  constructor(readLocalTime: () => number = Date.now) {
    this.readLocalTime = readLocalTime
  }

  /**
   * Folds in one completed round trip.
   *
   * @param sentAt       local time the probe was sent (t0)
   * @param serverTime   the server's clock as it answered (tS)
   * @param receivedAt   local time the answer arrived (t3)
   * @returns whether the sample was usable
   */
  addSample(sentAt: number, serverTime: number, receivedAt: number): boolean {
    const rtt = receivedAt - sentAt
    // Reject the impossible as well as the merely slow. A negative round trip
    // means the echo was not ours or the device clock stepped mid-probe; a
    // non-finite server time means the frame was malformed. Neither should be
    // allowed anywhere near the offset.
    if (!Number.isFinite(rtt) || rtt < 0 || rtt > MAX_USABLE_RTT_MS) return false
    if (!Number.isFinite(serverTime) || serverTime <= 0) return false

    const offset = serverTime - (sentAt + receivedAt) / 2
    if (!Number.isFinite(offset)) return false

    this.samples.push({ rtt, offset, at: receivedAt })
    if (this.samples.length > WINDOW) this.samples.shift()

    /*
     * Pick the least-delayed sample in the window and move towards its offset.
     *
     * `<=`, not `<`, and the window is in arrival order — so among samples
     * that tie on round trip, the NEWEST wins. This matters more than it looks:
     * on wifi, and on anything local, round trips cluster hard at the floor of
     * the timer's resolution, so ties are the common case rather than the
     * exotic one. With a strict `<` the estimate would latch onto the oldest
     * sample in the window and refuse to move until it aged out four minutes
     * later — the clock would quietly stop tracking exactly where the link is
     * good enough to track it best.
     */
    let bestSample = this.samples[0]
    for (const sample of this.samples) {
      if (sample.rtt <= bestSample.rtt) bestSample = sample
    }
    this.best = bestSample.rtt

    if (!this.syncedFlag) {
      this.offset = bestSample.offset
      this.syncedFlag = true
      return true
    }

    const delta = bestSample.offset - this.offset
    this.offset += Math.abs(delta) > JUMP_THRESHOLD_MS ? delta : delta * SLEW
    return true
  }

  /** Drops the window and the agreement. Called when the socket drops: the path
   *  behind those samples is gone, and a route that changed is exactly the case
   *  where a stale minimum is worse than no sample at all. The offset itself is
   *  KEPT — a known-good estimate from thirty seconds ago still beats the raw
   *  device clock while the first probe of the new connection is in flight. */
  invalidate(): void {
    this.samples.length = 0
    this.best = Infinity
  }

  /** The server's clock, as best we know it. Falls back to the device clock
   *  before the first sync, so this is always safe to call. */
  now(): number {
    return this.readLocalTime() + this.offset
  }

  get offsetMs(): number {
    return this.offset
  }

  get synced(): boolean {
    return this.syncedFlag
  }

  read(): ClockReading {
    return {
      offsetMs: this.offset,
      accuracyMs: this.samples.length === 0 ? Infinity : this.best / 2,
      bestRttMs: this.best,
      synced: this.syncedFlag,
      sampleCount: this.samples.length,
    }
  }
}

/**
 * The world's clock.
 *
 * A module singleton on purpose. The countdown is rendered outside the Canvas,
 * the midnight sequence inside it, and the audio cues somewhere else again;
 * threading an offset through all three as props would mean every one of those
 * components re-rendering each time the estimate was nudged by a millisecond.
 * The clock is a property of the device's relationship with the server, not of
 * any component, and there is exactly one of each.
 */
export const serverClock = new ServerClock()

/**
 * Server time in milliseconds since the epoch. Use this, not `Date.now()`, for
 * anything the whole world must agree on.
 */
export function serverNow(): number {
  return serverClock.now()
}
