/**
 * INTERPOLATION: do remote players move smoothly, and never overshoot.
 *
 * The real RemoteTracks from src/net/interpolation.ts, imported through jiti —
 * the same code the browser runs. Positions are fed in at the rates the server
 * actually produces (10 Hz near, 3.3 Hz mid, 1.25 Hz far) and sampled at frame
 * rate, and the resulting path is measured.
 *
 * Two properties are what matter, and they pull against each other:
 *
 *   SMOOTH    sampling at 60 fps must produce a continuous path, not 10 steps a
 *             second. Measured as the largest single-frame jump: if the buffer
 *             is working, no frame moves further than a frame's worth.
 *
 *   HONEST    the drawn position must always be BETWEEN two positions the
 *             player really occupied. Never beyond the newest one. Extrapolation
 *             would be smoother still and is the wrong trade: it guesses, and a
 *             crowd changes direction constantly, so every guess overshoots and
 *             snaps back. Rubber-banding reads as broken; being 150 ms behind
 *             reads as nothing at all.
 */

import { createJiti } from 'jiti'

import { check, equal, exitWithSummary, note, section } from './harness.mjs'

const jiti = createJiti(import.meta.url)
const interpolation = await jiti.import('../../src/net/interpolation.ts')
const { RemoteTracks, lerpAngle, MIN_RENDER_DELAY_MS, MAX_FAR_RENDER_DELAY_MS } = interpolation

const APPEARANCE = [1, 1, 170]

/**
 * Feeds a straight walk at a chosen packet rate and samples it at 60 fps,
 * returning the drawn path. `jitterMs` perturbs arrival times the way a real
 * link does.
 */
function walk({ packetIntervalMs, speed = 1.4, seconds = 4, jitterMs = 0, frameMs = 1000 / 60 }) {
  const tracks = new RemoteTracks()
  tracks.upsert('p1', 'Walker', APPEARANCE)

  const start = 1_000_000
  const out = []
  const drawn = []
  const truth = []

  let nextPacketAt = start
  let packetIndex = 0

  for (let t = start; t < start + seconds * 1000; t += frameMs) {
    // Deliver any packets that have arrived by now.
    while (nextPacketAt <= t) {
      // The position is sampled from the TRUE path at the moment the packet was
      // produced, then its arrival is delayed by the link's jitter.
      const producedAt = start + packetIndex * packetIntervalMs
      const trueX = ((producedAt - start) / 1000) * speed
      // Arrival time is jittered; the server's tick stamp is not. That is
      // exactly the pair the real client gets, and the difference between them
      // is what the interpolator de-jitters with.
      tracks.push('p1', nextPacketAt, producedAt, trueX, 0, 0, 1)
      truth.push({ t: producedAt, x: trueX })
      packetIndex++
      nextPacketAt =
        start + packetIndex * packetIntervalMs + (jitterMs === 0 ? 0 : Math.random() * jitterMs)
    }

    const n = tracks.sample(t, out)
    if (n > 0) drawn.push({ t, x: out[0].x })
  }

  return { tracks, drawn, truth }
}

/**
 * Largest single-frame jump in the drawn path.
 *
 * `skipMs` drops the start of the run. A track that the server has just slowed
 * down is allowed exactly one hitch — you cannot know a packet is late until it
 * is late — and what matters is that the steady state after the buffer has
 * adapted is smooth. `countHitches` reports how many there were, so "one" can
 * be told from "every packet".
 */
function maxFrameJump(drawn, skipMs = 0) {
  const from = drawn.length === 0 ? 0 : drawn[0].t + skipMs
  let worst = 0
  for (let i = 1; i < drawn.length; i++) {
    if (drawn[i].t < from) continue
    worst = Math.max(worst, Math.abs(drawn[i].x - drawn[i - 1].x))
  }
  return worst
}

/** Frames that moved more than twice a frame's worth of true motion. */
function countHitches(drawn, speed = 1.4, frameMs = 1000 / 60) {
  const budget = (speed * frameMs) / 1000 * 2
  let hitches = 0
  for (let i = 1; i < drawn.length; i++) {
    if (Math.abs(drawn[i].x - drawn[i - 1].x) > budget) hitches++
  }
  return hitches
}

/** How far the drawn path ever got AHEAD of the newest truth available to it.
 *  Any positive value means extrapolation. */
function maxOvershoot(drawn, truth) {
  let worst = 0
  for (const point of drawn) {
    let newest = -Infinity
    for (const sample of truth) {
      if (sample.t <= point.t) newest = Math.max(newest, sample.x)
    }
    if (newest === -Infinity) continue
    worst = Math.max(worst, point.x - newest)
  }
  return worst
}

section('A near player at the full 10 Hz')
{
  const { drawn, truth } = walk({ packetIntervalMs: 100 })
  const jump = maxFrameJump(drawn)
  // At 1.4 m/s and 60 fps a frame is 2.3 cm. A teleporting implementation would
  // show 14 cm jumps (a whole packet's worth) every tenth of a second.
  note('frames drawn', drawn.length)
  note('largest single-frame jump', `${(jump * 100).toFixed(2)} cm`)
  note('a frame of true motion', `${((1.4 / 60) * 100).toFixed(2)} cm`)
  check(
    'motion is continuous, not stepped at the packet rate',
    jump < 0.05,
    `${(jump * 100).toFixed(2)} cm jump — that is packet-rate stepping`,
  )
  check('never draws ahead of the truth', maxOvershoot(drawn, truth) <= 0.001)
}

section('A mid-tier player at 3.3 Hz')
{
  const { drawn, truth, tracks } = walk({ packetIntervalMs: 300, seconds: 6 })
  note('track interval learned', `${tracks.trackIntervalMs('p1').toFixed(0)} ms`)
  note('buffer chosen for it', `${tracks.trackDelayMs('p1').toFixed(0)} ms`)
  note('largest jump once adapted', `${(maxFrameJump(drawn, 1500) * 100).toFixed(2)} cm`)
  note('hitches over the whole run', countHitches(drawn))
  check(
    'the buffer grew to cover a 300 ms packet interval',
    tracks.trackDelayMs('p1') > 300,
    `${tracks.trackDelayMs('p1').toFixed(0)} ms is not enough for 300 ms packets`,
  )
  check(
    'smooth at a third of the packet rate once adapted',
    maxFrameJump(drawn, 1500) < 0.05,
    `${(maxFrameJump(drawn, 1500) * 100).toFixed(2)} cm`,
  )
  check(
    'adapting costs at most a couple of hitches, not one per packet',
    countHitches(drawn) <= 2,
    `${countHitches(drawn)} hitches`,
  )
  check('still never ahead of the truth', maxOvershoot(drawn, truth) <= 0.001)
}

section('A far player at 1.25 Hz — the case that hops without a per-track buffer')
{
  const { drawn, truth, tracks } = walk({ packetIntervalMs: 800, seconds: 10 })
  note('track interval learned', `${tracks.trackIntervalMs('p1').toFixed(0)} ms`)
  note('buffer chosen for it', `${tracks.trackDelayMs('p1').toFixed(0)} ms`)
  note('largest jump once adapted', `${(maxFrameJump(drawn, 2500) * 100).toFixed(2)} cm`)
  note('hitches over the whole run', countHitches(drawn))
  check(
    'the buffer grew past the 800 ms packet interval',
    tracks.trackDelayMs('p1') > 800,
    `${tracks.trackDelayMs('p1').toFixed(0)} ms — a track at 1.25 Hz will hop`,
  )
  check(
    'smooth at 1.25 Hz once adapted',
    maxFrameJump(drawn, 2500) < 0.05,
    `${(maxFrameJump(drawn, 2500) * 100).toFixed(2)} cm`,
  )
  check(
    'adapting costs at most a couple of hitches',
    countHitches(drawn) <= 2,
    `${countHitches(drawn)} hitches`,
  )
  check('still never ahead of the truth', maxOvershoot(drawn, truth) <= 0.001)
  check('the buffer is capped', tracks.trackDelayMs('p1') <= MAX_FAR_RENDER_DELAY_MS)
}

section('A jittery link (10 Hz packets, up to 80 ms of arrival jitter)')
{
  const { drawn, truth, tracks } = walk({ packetIntervalMs: 100, jitterMs: 80, seconds: 8 })
  note('jitter measured', `${tracks.jitterEstimateMs.toFixed(1)} ms`)
  note('widest gap seen', `${tracks.trackIntervalMs('p1').toFixed(0)} ms`)
  note('buffer sized to', `${tracks.trackDelayMs('p1').toFixed(0)} ms`)
  note('largest jump including warm-up', `${(maxFrameJump(drawn) * 100).toFixed(2)} cm`)
  note('largest jump once adapted', `${(maxFrameJump(drawn, 1000) * 100).toFixed(2)} cm`)
  note('hitches over the whole run', countHitches(drawn))
  check(
    'the buffer grew to cover the widest gap the link produced',
    tracks.trackDelayMs('p1') > tracks.trackIntervalMs('p1'),
    `buffer ${tracks.trackDelayMs('p1').toFixed(0)} ms vs widest gap ` +
      `${tracks.trackIntervalMs('p1').toFixed(0)} ms`,
  )
  check(
    'motion is smooth once the track has settled',
    maxFrameJump(drawn, 500) < 0.035,
    `${(maxFrameJump(drawn, 500) * 100).toFixed(2)} cm against a true 2.33 cm`,
  )
  // At most one, in the first few frames of a track appearing. Zero on most
  // runs. This was EIGHT before the de-jittering and the buffer slew went in.
  check(
    'jitter costs at most one hitch, as the track appears',
    countHitches(drawn) <= 1,
    `${countHitches(drawn)} hitches in ${drawn.length} frames`,
  )
  check('still never ahead of the truth', maxOvershoot(drawn, truth) <= 0.001)
}

section('A player who stops dead')
{
  // The dangerous moment for anything that extrapolates: the last two samples
  // say "moving", then nothing changes. An extrapolator keeps walking them into
  // the sea and then snaps them back.
  const tracks = new RemoteTracks()
  tracks.upsert('p1', 'Stopper', APPEARANCE)
  const out = []
  const start = 2_000_000
  for (let i = 0; i < 10; i++)
    tracks.push('p1', start + i * 100, start + i * 100, i * 0.14, 0, 0, 1)
  const stoppedX = 9 * 0.14
  for (let i = 10; i < 25; i++)
    tracks.push('p1', start + i * 100, start + i * 100, stoppedX, 0, 0, 0)

  let furthest = 0
  for (let t = start + 900; t < start + 2500; t += 16) {
    if (tracks.sample(t, out) > 0) furthest = Math.max(furthest, out[0].x)
  }
  note('they stopped at', `${stoppedX.toFixed(3)} m`)
  note('furthest drawn', `${furthest.toFixed(3)} m`)
  check(
    'a player who stops is never walked past where they stopped',
    furthest <= stoppedX + 0.001,
    `drawn ${furthest.toFixed(3)} m past a stop at ${stoppedX.toFixed(3)} m`,
  )
}

section('A player who reverses direction')
{
  // The case that makes extrapolation visibly wrong: walk east, turn, walk west.
  const tracks = new RemoteTracks()
  tracks.upsert('p1', 'Turner', APPEARANCE)
  const out = []
  const start = 3_000_000
  const path = []
  for (let i = 0; i < 10; i++) path.push(i * 0.14)
  for (let i = 1; i <= 10; i++) path.push(9 * 0.14 - i * 0.14)
  path.forEach((x, i) => tracks.push('p1', start + i * 100, start + i * 100, x, 0, 0, 1))

  const peak = Math.max(...path)
  let furthest = -Infinity
  for (let t = start + 150; t < start + 2000; t += 16) {
    if (tracks.sample(t, out) > 0) furthest = Math.max(furthest, out[0].x)
  }
  note('the turn happened at', `${peak.toFixed(3)} m`)
  note('furthest drawn', `${furthest.toFixed(3)} m`)
  check(
    'a reversal never overshoots the turn',
    furthest <= peak + 0.001,
    `overshot the turn by ${((furthest - peak) * 100).toFixed(1)} cm — that is rubber-banding`,
  )
}

section('Teleports, staleness and bookkeeping')
{
  const tracks = new RemoteTracks()
  tracks.upsert('p1', 'Jumper', APPEARANCE)
  const out = []
  const start = 4_000_000
  tracks.push('p1', start, start, 0, 0, 0, 1)
  tracks.push('p1', start + 100, start + 100, 1, 0, 0, 1)
  // A 500 m jump: a respawn or a reconnect, not a walk.
  tracks.push('p1', start + 200, start + 200, 501, 0, 0, 1)
  tracks.push('p1', start + 300, start + 300, 502, 0, 0, 1)
  tracks.sample(start + 320, out)
  check(
    'a teleport snaps rather than sliding an avatar across Kochi',
    out[0].x > 400,
    `drew ${out[0].x} — it is interpolating across the jump`,
  )

  const stale = new RemoteTracks()
  stale.upsert('p2', 'Gone', APPEARANCE)
  stale.push('p2', start, start, 5, 5, 0, 1)
  equal('a fresh track is drawn', stale.sample(start + 200, out), 1)
  equal('a track silent for over 3 s is dropped', stale.sample(start + 4000, out), 0)
  equal('...and comes back the moment it is heard from', (() => {
    stale.push('p2', start + 4100, start + 4100, 5, 5, 0, 1)
    return stale.sample(start + 4200, out)
  })(), 1)

  const ordering = new RemoteTracks()
  ordering.upsert('p3', 'Reordered', APPEARANCE)
  ordering.push('p3', start + 500, start + 500, 10, 0, 0, 1)
  ordering.push('p3', start + 400, start + 400, 99, 0, 0, 1) // late, out of order
  ordering.sample(start + 520, out)
  check(
    'an out-of-order arrival is discarded, not drawn',
    Math.abs(out[0].x - 10) < 0.001,
    `drew ${out[0].x}`,
  )

  // `sample()` must not allocate per frame: it fills a caller-owned array.
  const reuse = new RemoteTracks()
  reuse.upsert('a', 'A', APPEARANCE)
  reuse.upsert('b', 'B', APPEARANCE)
  reuse.push('a', start, start, 1, 1, 0, 1)
  reuse.push('b', start, start, 2, 2, 0, 1)
  const buffer = []
  reuse.sample(start + 150, buffer)
  const firstObject = buffer[0]
  reuse.push('a', start + 100, start + 100, 1.1, 1, 0, 1)
  reuse.push('b', start + 100, start + 100, 2.1, 2, 0, 1)
  reuse.sample(start + 250, buffer)
  check('sample() reuses its view objects between frames', buffer[0] === firstObject)
  equal('...and the buffer does not grow', buffer.length, 2)
}

section('Angle interpolation')
{
  const quarter = lerpAngle(0, Math.PI / 2, 0.5)
  check('halfway round a right angle', Math.abs(quarter - Math.PI / 4) < 1e-9, `${quarter}`)
  // The one that matters: turning past north must not spin the long way round.
  const wrapped = lerpAngle(Math.PI * 1.9, Math.PI * 0.1, 0.5)
  const normalised = ((wrapped % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
  check(
    'turning past north takes the short way',
    normalised < 0.1 || normalised > Math.PI * 2 - 0.1,
    `${normalised} rad — it went the long way round`,
  )
}

exitWithSummary()
