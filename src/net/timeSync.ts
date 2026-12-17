/**
 * Gets the clock right BEFORE anyone enters the world.
 *
 * ---------------------------------------------------------------------------
 * THE GAP THIS CLOSES
 * ---------------------------------------------------------------------------
 * The WebSocket clock probe in useRoom.ts only starts once a player has chosen
 * a name and entered — but the countdown is on screen from the moment the page
 * loads, and so is the approach to midnight. A visitor who opens the page at
 * 23:59:50 on a phone whose clock is three seconds fast would watch the last
 * ten seconds, and quite possibly the burn itself, on the wrong clock, because
 * `serverNow()` falls back to the device clock until the first sample lands.
 *
 * So the countdown primes the clock over plain HTTP on mount. Three small
 * requests, a few hundred bytes in total, and the clock is right before the
 * first digit is drawn.
 *
 * It is also the fallback that matters most on a festival network. Captive
 * portals and corporate proxies block WebSocket upgrades fairly often; where
 * that happens the world runs single-player — but it still runs on the shared
 * clock, and Pappanji still burns at the same moment as everyone else's.
 *
 * ---------------------------------------------------------------------------
 * WHY HTTP IS GOOD ENOUGH HERE
 * ---------------------------------------------------------------------------
 * The arithmetic is identical to the socket probe (see serverClock.ts): stamp
 * the request, read the server's clock from the reply, halve the round trip.
 * HTTP adds connection setup to the FIRST request, which makes that sample a
 * poor one — which is exactly why three are sent and the estimator keeps only
 * the least-delayed. The socket probes take over once a player enters and will
 * normally better it, since they ride a connection that is already warm.
 */

import { serverClock } from './serverClock'
import { resolveHttpUrl } from './serverUrl'

/**
 * Probes per prime, not counting the warm-up below.
 *
 * Four, because the estimator adopts its FIRST sample outright (it has nothing
 * to compare against) and then only halves the gap on each one after. Too few
 * probes and a single unlucky first sample is still half-believed when the
 * countdown reads the clock.
 */
const PROBE_COUNT = 4

/**
 * The first request is thrown away without being measured.
 *
 * It pays for the TCP, TLS and HTTP connection setup, which has nothing to do
 * with how far apart the two clocks are, and it is the one sample guaranteed to
 * be the worst. Measured against a live server on the same machine — where the
 * true offset is exactly zero — feeding it in left a 15.6 ms residual error
 * after three probes; discarding it leaves a fraction of a millisecond.
 *
 * It costs one request on page load and nothing afterwards.
 */
const WARMUP_PROBES = 1

/** A clock probe that takes longer than this is not going to produce a usable
 *  sample, and on the night we would rather have the device clock than a page
 *  waiting on a dead server. */
const PROBE_TIMEOUT_MS = 2500

/** Set once a prime has been attempted, so a remount does not re-fetch. The
 *  countdown mounts once per page load, but React StrictMode mounts every
 *  effect twice in development and this must not become six requests. */
let primed = false

/**
 * Agrees the clock with the server over HTTP. Idempotent, never throws, and
 * safe to call when there is no server at all.
 *
 * @param explicitUrl overrides VITE_ROOM_SERVER; for tests.
 * @returns whether at least one usable sample was folded in.
 */
export async function primeServerClock(explicitUrl?: string): Promise<boolean> {
  if (primed && explicitUrl === undefined) return serverClock.synced
  primed = true
  if (typeof fetch !== 'function') return false

  const base = resolveHttpUrl(explicitUrl)
  let usable = 0

  for (let probe = 0; probe < PROBE_COUNT + WARMUP_PROBES; probe++) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    const timer =
      controller === null ? null : setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
    try {
      const sentAt = Date.now()
      const response = await fetch(`${base}/time?c=${sentAt}`, {
        cache: 'no-store',
        signal: controller?.signal,
      })
      const receivedAt = Date.now()
      if (!response.ok) continue
      const body: unknown = await response.json()
      if (body === null || typeof body !== 'object') continue
      const serverTime = (body as Record<string, unknown>).n
      if (typeof serverTime !== 'number') continue
      // `sentAt` is used rather than the echoed `c`, since we are the only
      // caller and already hold it. The echo exists for the socket probe, where
      // several can be in flight at once.
      if (probe < WARMUP_PROBES) continue
      if (serverClock.addSample(sentAt, serverTime, receivedAt)) usable++
    } catch {
      // No server, no network, blocked by CORS, or we aborted it. The world
      // falls back to the device clock, which is where it was before.
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  return usable > 0
}

/** Test seam: lets a suite prime more than once in a single process. */
export function resetPrimeForTests(): void {
  primed = false
}
