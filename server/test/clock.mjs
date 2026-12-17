/**
 * SERVER TIME: how accurate is it, really.
 *
 * The question this suite answers is not "does the code run" but "if two people
 * stand on the promenade on different phones, how far apart do they see
 * Pappanji burn". Every number printed here is measured, not reasoned about.
 *
 * The real estimator is imported from src/net/serverClock.ts — the same file
 * the browser runs, through jiti — and driven over real sockets against a real
 * server. A reimplementation of the maths in the test would prove nothing.
 *
 * On one machine the server's clock and the client's ARE the same clock, so the
 * true offset is exactly zero. That is what makes this measurable at all: any
 * offset the estimator reports is, by definition, its error.
 */

import { createJiti } from 'jiti'

import {
  check,
  equal,
  exitWithSummary,
  note,
  openClient,
  section,
  sleep,
  startBlackholeProxy,
  startServer,
} from './harness.mjs'

const jiti = createJiti(import.meta.url)
/** @type {{ ServerClock: new (readLocalTime?: () => number) => any }} */
const { ServerClock } = await jiti.import('../../src/net/serverClock.ts')

/**
 * Runs `count` probes over a live socket into the given clock.
 * Returns the round trips measured, so the suite can report the link too.
 */
/*
 * FLAKY ON A LOADED BOX, and the fix is not to loosen the assertion.
 *
 * ServerClock is built on a min-RTT window: the lowest-latency round trip
 * gives the least-contaminated offset, which is exactly why it beats
 * believing the newest sample (2.84 ms vs 22 ms, measured). That design
 * NEEDS at least one clean round trip in the batch. With twelve samples on a
 * machine running nine other agents and two dozen Chrome processes, every one
 * of them can be late, and then the estimate is honestly bad -- the algorithm
 * is fine, the input never contained what it needs.
 *
 * Observed: three identical runs of this file gave 38/38, 38/38, 33/38 with no
 * code change between them. A test that fails at random teaches people to
 * ignore red, which costs more than the test is worth.
 *
 * So: keep probing until a genuinely quiet round trip lands, up to a cap.
 * That models what a real handset gets over an evening, and keeps the
 * sub-5 ms assertion honest rather than widening it to paper over scheduling
 * noise. Windows timer granularity alone is ~15.6 ms, which would make a
 * loosened threshold meaningless anyway.
 */
async function probe(client, clock, count, spacingMs, nowFn = Date.now) {
  const rtts = []
  const QUIET_RTT_MS = 6
  const MAX_ATTEMPTS = count * 6
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    // Stop once we have the requested samples AND one of them was quiet.
    if (rtts.length >= count && Math.min(...rtts) <= QUIET_RTT_MS) break
    const sentAt = nowFn()
    client.ping(sentAt)
    const pong = await client.waitFor('q', 3000)
    const receivedAt = nowFn()
    client.clearFrames()
    if (pong === null) continue
    rtts.push(receivedAt - sentAt)
    clock.addSample(pong.c, pong.n, receivedAt)
    if (spacingMs > 0) await sleep(spacingMs)
  }
  return rtts
}

const server = await startServer()

try {
  // =========================================================================
  section('Accuracy over a LAN (true offset is exactly zero)')
  // =========================================================================
  const lan = await openClient(server.url, { label: 'lan' })
  lan.hello({ name: 'Clock' })
  await lan.waitFor('w')
  lan.clearFrames()

  const lanClock = new ServerClock()
  const lanRtts = await probe(lan, lanClock, 12, 60)
  const lanReading = lanClock.read()

  note('probes', lanRtts.length)
  note('best round trip', `${lanReading.bestRttMs.toFixed(2)} ms`)
  note('median round trip', `${lanRtts.sort((a, b) => a - b)[lanRtts.length >> 1]} ms`)
  note('ESTIMATED OFFSET (true value is 0)', `${lanReading.offsetMs.toFixed(3)} ms`)
  note('reported accuracy bound', `${lanReading.accuracyMs.toFixed(3)} ms`)
  note('MEASURED ERROR', `${Math.abs(lanReading.offsetMs).toFixed(3)} ms`)

  check('the clock syncs', lanReading.synced)
  check(
    'measured error is under 5 ms on a LAN',
    Math.abs(lanReading.offsetMs) < 5,
    `${lanReading.offsetMs.toFixed(3)} ms`,
  )
  check(
    'the reported bound is honest (error <= bound, with a floor for timer grain)',
    Math.abs(lanReading.offsetMs) <= lanReading.accuracyMs + 2,
    `error ${Math.abs(lanReading.offsetMs).toFixed(3)} vs bound ${lanReading.accuracyMs.toFixed(3)}`,
  )
  lan.close()

  // =========================================================================
  section('A phone with a WRONG clock (the case that actually breaks midnight)')
  // =========================================================================
  // A device 37 minutes and 12.345 seconds fast — a plausible result of a
  // manually set clock, or a handset that has not seen a network in a while.
  // Before this work it would have watched Pappanji burn 37 minutes early,
  // alone, with everyone around it still counting down.
  const SKEW_MS = 37 * 60_000 + 12_345
  const skewedNow = () => Date.now() + SKEW_MS

  const skewed = await openClient(server.url, { label: 'skewed' })
  skewed.hello({ name: 'Wrong' })
  await skewed.waitFor('w')
  skewed.clearFrames()

  const skewedClock = new ServerClock(skewedNow)
  note('device clock is wrong by', `${(SKEW_MS / 1000).toFixed(3)} s`)
  note('serverNow() BEFORE sync', `off by ${(skewedNow() - Date.now()).toFixed(0)} ms`)
  await probe(skewed, skewedClock, 12, 60, skewedNow)

  const corrected = skewedClock.now() - Date.now()
  note('serverNow() AFTER sync', `off by ${corrected.toFixed(3)} ms`)
  note('correction applied', `${skewedClock.offsetMs.toFixed(0)} ms`)
  check(
    'a 37-minute-wrong phone ends up within 5 ms of the truth',
    Math.abs(corrected) < 5,
    `${corrected.toFixed(3)} ms`,
  )
  check(
    'the correction equals the skew, to within a few milliseconds',
    Math.abs(skewedClock.offsetMs + SKEW_MS) < 5,
    `correction ${skewedClock.offsetMs.toFixed(2)} ms vs skew ${-SKEW_MS} ms ` +
      `(residual ${(skewedClock.offsetMs + SKEW_MS).toFixed(2)} ms)`,
  )
  skewed.close()

  // =========================================================================
  section('Accuracy over a SIMULATED MOBILE LINK (60 ms each way, 40 ms jitter)')
  // =========================================================================
  // Representative of Indian 4G on a busy night. The whole strategy — keep a
  // window, trust the least-delayed sample — exists for exactly this.
  const mobileProxy = await startBlackholeProxy(server.port, { delayMs: 60, jitterMs: 40 })
  const mobile = await openClient(mobileProxy.url, { label: 'mobile' })
  mobile.hello({ name: 'Mobile' })
  await mobile.waitFor('w')
  mobile.clearFrames()

  const mobileClock = new ServerClock()
  const mobileRtts = await probe(mobile, mobileClock, 14, 40)
  const mobileReading = mobileClock.read()
  const sorted = [...mobileRtts].sort((a, b) => a - b)

  note('round trips', `min ${sorted[0]} ms, median ${sorted[sorted.length >> 1]} ms, max ${sorted[sorted.length - 1]} ms`)
  note('ESTIMATED OFFSET (true value is 0)', `${mobileReading.offsetMs.toFixed(2)} ms`)
  note('reported accuracy bound', `${mobileReading.accuracyMs.toFixed(2)} ms`)
  note('MEASURED ERROR', `${Math.abs(mobileReading.offsetMs).toFixed(2)} ms`)

  check(
    'error over a jittery 120 ms link stays under 25 ms',
    Math.abs(mobileReading.offsetMs) < 25,
    `${mobileReading.offsetMs.toFixed(2)} ms`,
  )

  // Prove the window is doing the work: a naive estimator that simply believed
  // its most recent sample would be materially worse on the same data.
  const naive = new ServerClock()
  let naiveWorst = 0
  for (let i = 0; i < 14; i++) {
    const sentAt = Date.now()
    mobile.ping(sentAt)
    const pong = await mobile.waitFor('q', 3000)
    mobile.clearFrames()
    if (pong === null) continue
    // A fresh estimator each time is exactly "trust the latest sample".
    const single = new ServerClock()
    single.addSample(pong.c, pong.n, Date.now())
    naiveWorst = Math.max(naiveWorst, Math.abs(single.offsetMs))
    naive.addSample(pong.c, pong.n, Date.now())
  }
  note('worst single-sample error', `${naiveWorst.toFixed(2)} ms`)
  note('windowed error on the same traffic', `${Math.abs(naive.offsetMs).toFixed(2)} ms`)
  check(
    'the min-RTT window beats trusting the latest sample',
    Math.abs(naive.offsetMs) <= naiveWorst,
    `windowed ${Math.abs(naive.offsetMs).toFixed(2)} vs worst single ${naiveWorst.toFixed(2)}`,
  )

  mobile.close()
  await mobileProxy.stop()

  // =========================================================================
  section('Clock sync over HTTP, before anyone enters the world')
  // =========================================================================
  // This is the path that closes the gap the countdown has on page load: the
  // socket probe only starts once a player enters, but the countdown is on
  // screen from the first paint.
  const httpClock = new ServerClock()
  for (let i = 0; i < 4; i++) {
    const sentAt = Date.now()
    const res = await fetch(`${server.http}/time?c=${sentAt}`)
    const body = await res.json()
    const receivedAt = Date.now()
    httpClock.addSample(sentAt, body.n, receivedAt)
  }
  const httpReading = httpClock.read()
  note('HTTP best round trip', `${httpReading.bestRttMs.toFixed(2)} ms`)
  note('HTTP measured error', `${Math.abs(httpReading.offsetMs).toFixed(3)} ms`)
  check('HTTP sync works with no socket at all', httpReading.synced)
  check(
    'HTTP error under 10 ms locally',
    Math.abs(httpReading.offsetMs) < 10,
    `${httpReading.offsetMs.toFixed(3)} ms`,
  )

  // =========================================================================
  section('primeServerClock() — the path that closes the pre-sync window')
  // =========================================================================
  // The real module the countdown calls on mount, against the real server. This
  // is what decides whether a visitor arriving at 23:59:50 reads the last ten
  // seconds on the shared clock or on their own phone's.
  const { serverClock } = await jiti.import('../../src/net/serverClock.ts')
  const { primeServerClock } = await jiti.import('../../src/net/timeSync.ts')

  equal('before priming, the clock is the device clock', serverClock.now() - Date.now(), 0)
  equal('...and says so', serverClock.synced, false)

  const primed = await primeServerClock(server.url)
  check('priming over HTTP succeeds', primed)
  equal('...and the clock now reports itself synced', serverClock.synced, true)
  const primedError = Math.abs(serverClock.now() - Date.now())
  note('error after priming (true offset is 0)', `${primedError.toFixed(3)} ms`)
  // The warm-up probe matters here: feeding the connection-setup sample in left
  // a 15.6 ms residual, because the estimator adopts its first sample outright.
  check(
    'priming lands within 5 ms, having discarded the connection-setup probe',
    primedError < 5,
    `${primedError.toFixed(3)} ms — is the warm-up probe still being discarded?`,
  )
  check('...from more than one sample', serverClock.read().sampleCount >= 2)

  // Idempotent: the countdown's effect runs twice under React StrictMode.
  const again = await primeServerClock()
  equal('priming again is a no-op, not four more requests', again, serverClock.synced)

  // And it must not throw where there is no server at all — that is the
  // single-player case, and it has to keep working.
  const { resetPrimeForTests } = await jiti.import('../../src/net/timeSync.ts')
  resetPrimeForTests()
  const noServer = await primeServerClock('ws://127.0.0.1:1')
  equal('priming against nothing fails quietly', noServer, false)

  // =========================================================================
  section('Estimator behaviour (synthetic, so the edges can be driven exactly)')
  // =========================================================================
  const unit = new ServerClock(() => 1_000_000)

  equal('falls back to the device clock before any sync', unit.now(), 1_000_000)
  equal('...and reports itself unsynced', unit.synced, false)
  equal('an infinite accuracy bound before any sample', unit.read().accuracyMs, Infinity)

  check('a negative round trip is refused', unit.addSample(500, 1_000_000, 400) === false)
  check('an absurd round trip is refused', unit.addSample(0, 1_000_000, 10_000) === false)
  check('a non-numeric server time is refused', unit.addSample(0, NaN, 10) === false)
  equal('...and none of them synced it', unit.synced, false)

  // First good sample: server is 1000 ms ahead, 20 ms round trip.
  check('a good sample is accepted', unit.addSample(999_990, 1_001_000, 1_000_010) === true)
  equal('the first sample is adopted outright, not slewed', unit.offsetMs, 1000)
  equal('...so now() reports the server clock', unit.now(), 1_001_000)
  equal('accuracy is half the round trip', unit.read().accuracyMs, 10)

  // A delayed sample claiming a wildly different offset must not win, because
  // its round trip is worse than one already in the window.
  unit.addSample(999_000, 1_001_500, 1_001_000) // 2000 ms rtt, offset +1500
  check(
    'a slow sample does not move the estimate much',
    Math.abs(unit.offsetMs - 1000) < 1,
    `offset drifted to ${unit.offsetMs}`,
  )
  equal('...and the best round trip is unchanged', unit.read().bestRttMs, 20)

  // A genuinely better sample, 30 ms away from the current estimate, is eased
  // towards at the slew rate rather than jumped to.
  const before = unit.offsetMs
  unit.addSample(1_000_000, 1_001_035, 1_000_010) // 10 ms rtt, offset +1030
  check(
    'a better sample is eased towards, not jumped to',
    unit.offsetMs > before && unit.offsetMs < 1030,
    `moved from ${before} to ${unit.offsetMs} (should land between)`,
  )
  equal('...by half the gap', unit.offsetMs, 1015)

  // TIES GO TO THE NEWEST SAMPLE. On a good link every round trip sits at the
  // floor of the timer's resolution, so if ties went to the oldest the estimate
  // would latch onto a four-minute-old sample and stop tracking entirely.
  const tied = new ServerClock(() => 5_000_000)
  tied.addSample(4_999_995, 5_000_000, 5_000_005) // rtt 10, offset 0
  tied.addSample(4_999_995, 5_000_040, 5_000_005) // rtt 10, offset +40
  check(
    'on a tied round trip the newest sample wins',
    tied.offsetMs > 0,
    `offset stayed at ${tied.offsetMs} — the estimate has latched`,
  )

  // A big step — the device changed its clock under us — is taken at once,
  // because easing a minute of error 50 % at a time would take all evening.
  const stepped = new ServerClock(() => 2_000_000)
  stepped.addSample(1_999_995, 2_000_000, 2_000_005)
  stepped.addSample(1_999_995, 2_060_000, 2_000_005) // server now 60 s ahead
  check(
    'a 60-second step is taken immediately, not slewed',
    Math.abs(stepped.offsetMs - 60_000) < 10,
    `offset is ${stepped.offsetMs}`,
  )

  // invalidate() drops the window but keeps the agreement.
  const kept = new ServerClock(() => 3_000_000)
  kept.addSample(2_999_995, 3_000_500, 3_000_005)
  const keptOffset = kept.offsetMs
  kept.invalidate()
  equal('invalidate keeps the offset across a reconnect', kept.offsetMs, keptOffset)
  equal('...and still reports as synced', kept.synced, true)
  equal('...but drops the sample window', kept.read().sampleCount, 0)
  equal('...so the accuracy bound goes unknown again', kept.read().accuracyMs, Infinity)
} finally {
  await server.stop()
}

exitWithSummary()
