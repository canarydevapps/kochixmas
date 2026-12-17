/**
 * Numerical verification for src/world/social. Scratch — delete after running.
 *
 *   node scratch-social.mjs
 */
import { createJiti } from 'jiti'

const jiti = createJiti(import.meta.url)
const E = await jiti.import('./src/world/social/emotes.ts')
const S = await jiti.import('./src/world/social/emoteState.ts')
const B = await jiti.import('./src/world/social/burst.ts')
const N = await jiti.import('./src/world/social/nameTags.ts')
const U = await jiti.import('./src/world/social/unison.ts')
const M = await jiti.import('./src/world/social/midnight.ts')
const L = await jiti.import('./src/world/social/lanterns.ts')
const P = await jiti.import('./src/world/social/photo.ts')
const O = await jiti.import('./src/world/social/occlusion.ts')

let failures = 0
const check = (name, ok, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
const finite = (v) => typeof v === 'number' && Number.isFinite(v)

console.log('\n=== 1. emote burst: NaN sweep, bounds, determinism ===')
{
  let samples = 0
  let bad = 0
  let maxY = 0
  let maxSpread = 0
  let maxAlpha = 0
  let maxBeaconH = 0
  let maxRing = 0
  const q = B.emptyQuad()
  const ring = { radius: 0, alpha: 0 }
  for (const emote of E.EMOTES) {
    for (let seedI = 0; seedI < 64; seedI++) {
      const seed = (seedI * 2654435761) >>> 0
      for (let roarI = 0; roarI <= 10; roarI++) {
        const roar = roarI / 10
        for (let ageI = 0; ageI < 200; ageI++) {
          const age = ageI / 200
          for (let p = 0; p < B.PARTICLES_PER_EMOTE; p++) {
            const live = B.evaluateParticle(emote, age, seed, p, roar, q)
            samples++
            if (!live) continue
            if (!finite(q.x) || !finite(q.y) || !finite(q.z) || !finite(q.width) || !finite(q.height) || !finite(q.alpha) || !finite(q.cell)) bad++
            if (q.alpha < 0 || q.alpha > 1) bad++
            if (q.width <= 0 || q.height <= 0) bad++
            if (q.cell < 0 || q.cell >= B.ATLAS_CELLS) bad++
            maxY = Math.max(maxY, q.y)
            maxSpread = Math.max(maxSpread, Math.hypot(q.x, q.z))
            maxAlpha = Math.max(maxAlpha, q.alpha)
          }
          if (B.evaluateBeacon(emote, age, roar, q)) {
            if (!finite(q.y) || !finite(q.height) || !finite(q.alpha)) bad++
            if (q.alpha < 0 || q.alpha > 1) bad++
            maxBeaconH = Math.max(maxBeaconH, q.height)
          }
          if (B.evaluateRing(emote, age, roar, ring)) {
            if (!finite(ring.radius) || !finite(ring.alpha)) bad++
            if (ring.alpha < 0 || ring.alpha > 1) bad++
            if (ring.radius <= 0) bad++
            maxRing = Math.max(maxRing, ring.radius)
          }
        }
      }
    }
  }
  check(`burst sweep clean (${samples.toLocaleString()} particle samples)`, bad === 0, `${bad} bad`)
  console.log(`      max rise ${maxY.toFixed(2)} m · max spread ${maxSpread.toFixed(2)} m · max alpha ${maxAlpha.toFixed(3)}`)
  console.log(`      max beacon height ${maxBeaconH.toFixed(2)} m · max ring radius ${maxRing.toFixed(2)} m`)

  // Determinism: same inputs, 3 separate passes, bit-identical.
  const snap = (pass) => {
    const out = []
    const quad = B.emptyQuad()
    for (const emote of E.EMOTES) {
      for (let p = 0; p < B.PARTICLES_PER_EMOTE; p++) {
        for (let a = 0; a < 40; a++) {
          B.evaluateParticle(emote, a / 40, 0xdeadbeef, p, 0.5, quad)
          out.push(quad.x, quad.y, quad.z, quad.width, quad.alpha, quad.cell)
        }
      }
    }
    void pass
    return out
  }
  const a = snap(1), b = snap(2), c = snap(3)
  let drift = 0
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] || a[i] !== c[i]) drift++
  check(`burst deterministic across passes (${a.length} values)`, drift === 0, `${drift} drifted`)

  // hash01 range + distribution sanity.
  let hMin = 1, hMax = 0, hBad = 0, hSum = 0, hN = 0
  for (let i = 0; i < 20000; i++) {
    const h = B.hash01(i, i * 7 + 3)
    if (!finite(h) || h < 0 || h >= 1) hBad++
    hMin = Math.min(hMin, h); hMax = Math.max(hMax, h); hSum += h; hN++
  }
  check('hash01 in [0,1)', hBad === 0, `min ${hMin.toFixed(4)} max ${hMax.toFixed(4)} mean ${(hSum / hN).toFixed(4)}`)

  // angularScale / distanceVisibility bounds
  let asBad = 0
  for (let d = 0; d <= 400; d += 0.25) {
    const s = B.angularScale(d)
    if (!finite(s) || s < 1 || s > 4.5) asBad++
    for (const emote of E.EMOTES) {
      const v = B.distanceVisibility(emote, d)
      if (!finite(v) || v < 0 || v > 1) asBad++
    }
  }
  check('angularScale/distanceVisibility bounded', asBad === 0)
  console.log(`      angular scale at 10/40/80/150 m: ${[10,40,80,150].map(d=>B.angularScale(d).toFixed(2)).join(' / ')}`)
  console.log(`      cheer visibility at 40/60/90/110 m: ${[40,60,90,110].map(d=>B.distanceVisibility('cheer',d).toFixed(2)).join(' / ')}`)
}

console.log('\n=== 2. rate limiter under a flood ===')
{
  // Flat-out spam: one attempt per millisecond for 60 s.
  const bucket = new E.TokenBucket(E.LOCAL_EMOTE_RATE, 0)
  let granted = 0
  for (let t = 0; t < 60_000; t++) if (bucket.take(t)) granted++
  const sustained = E.LOCAL_EMOTE_RATE.capacity + E.LOCAL_EMOTE_RATE.refillPerSec * 60
  check(
    `60 s flood of 60,000 attempts -> ${granted} emotes`,
    granted <= Math.ceil(sustained) + 1,
    `theoretical ceiling ${Math.ceil(sustained)}`,
  )
  check('flood refusals counted', bucket.refusedCount === 60_000 - granted, `${bucket.refusedCount}`)

  // Same-millisecond burst: minIntervalMs must stop the bucket emptying in one frame.
  const burst = new E.TokenBucket(E.LOCAL_EMOTE_RATE, 0)
  let sameMs = 0
  for (let i = 0; i < 50; i++) if (burst.take(1000)) sameMs++
  check('burst within one millisecond capped at 1', sameMs === 1, `${sameMs} granted`)

  // Honest human cadence: five claps 500 ms apart then quiet.
  const human = new E.TokenBucket(E.LOCAL_EMOTE_RATE, 0)
  let honest = 0
  for (let i = 0; i < 5; i++) if (human.take(i * 500)) honest++
  check('five claps at 500 ms all allowed', honest === 5, `${honest}/5`)

  // Clock stepping backwards must not mint tokens.
  const stepped = new E.TokenBucket(E.LOCAL_EMOTE_RATE, 100_000)
  let back = 0
  for (let i = 0; i < 100; i++) if (stepped.take(100_000 - i * 1000)) back++
  check('backwards clock does not mint tokens', back <= E.LOCAL_EMOTE_RATE.capacity, `${back} granted`)

  let cdBad = 0
  for (let t = 0; t < 5000; t += 7) {
    const cd = bucket.cooldownSeconds(60_000 + t)
    if (!finite(cd) || cd < 0) cdBad++
  }
  check('cooldownSeconds finite and non-negative', cdBad === 0)
}

console.log('\n=== 3. emote registry under flood ===')
{
  const reg = new S.EmoteRegistry()
  let accepted = 0
  // 200 distinct attackers, 100 emotes each, all inside 100 ms.
  for (let i = 0; i < 100; i++) {
    for (let a = 0; a < 200; a++) {
      if (reg.trigger(`atk${a}`, 'cheer', 1000 + i)) accepted++
    }
  }
  const views = []
  const live = reg.sample(1100, views)
  check(
    `20,000 flood emotes -> ${accepted} accepted, ${live} drawn`,
    live <= S.MAX_ACTIVE_EMOTES,
    `cap ${S.MAX_ACTIVE_EMOTES}`,
  )
  check('registry drops are counted', reg.droppedCount === 20_000 - accepted, `${reg.droppedCount}`)

  let vBad = 0
  for (let i = 0; i < live; i++) {
    const v = views[i]
    if (!finite(v.age) || v.age < 0 || v.age >= 1) vBad++
    if (!finite(v.seed) || v.seed < 0) vBad++
  }
  check('registry views finite and in range', vBad === 0)

  // Expiry is derived: ten minutes later nothing is live, with no timers run.
  const later = reg.sample(1000 + 600_000, views)
  check('all emotes expire by derivation', later === 0, `${later} still live`)

  // Bucket map must not grow without bound.
  const before = reg.bucketCount
  reg.pruneBuckets(1000 + 600_000)
  check(`bucket map pruned (${before} -> ${reg.bucketCount})`, reg.bucketCount === 0)

  // The local player is trusted and must never be throttled.
  const own = new S.EmoteRegistry()
  let mine = 0
  for (let i = 0; i < 20; i++) if (own.trigger('me', 'wave', i * 10, true)) mine++
  check('local emotes bypass the receive budget', mine === 20, `${mine}/20`)

  // hashId is stable and never NaN.
  let hBad = 0
  for (const id of ['', 'a', 'ab', 'z9x8', '🎆', 'a'.repeat(64)]) {
    const h = S.hashId(id)
    if (!Number.isInteger(h) || h < 0 || h > 0xffffffff) hBad++
    if (S.hashId(id) !== h) hBad++
  }
  check('hashId stable, integer, unsigned', hBad === 0)
}

console.log('\n=== 4. name tags: bounded draw count in a crowd of 880 ===')
{
  // A real perspective projection, matching App.tsx's camera (fov 38).
  const VIEW_W = 1280, VIEW_H = 720
  const FOV = 38
  const makeProject = (camX, camY, camZ) => {
    const f = 1 / Math.tan((FOV * Math.PI) / 360)
    const aspect = VIEW_W / VIEW_H
    return (x, y, z, out) => {
      // Camera looks down -Z, no rotation: view space = world - camera.
      const vx = x - camX, vy = y - camY, vz = z - camZ
      const w = -vz
      if (w <= 0.1) return false
      out.x = (f / aspect) * vx / w
      out.y = f * vy / w
      out.z = 0.5
      return true
    }
  }

  const planner = new N.NameTagPlanner()
  const out = []
  const CROWD = 880

  const run = (label, place, iterations) => {
    let maxDrawn = 0
    let sumDrawn = 0
    let overlapRejects = 0
    let bad = 0
    let totalMs = 0
    for (let it = 0; it < iterations; it++) {
      const candidates = []
      for (let i = 0; i < CROWD; i++) candidates.push(place(i, it))
      const t0 = process.hrtime.bigint()
      const drawn = planner.plan(
        {
          candidates,
          count: CROWD,
          cameraX: 0, cameraY: 1.7, cameraZ: 0,
          project: makeProject(0, 1.7, 0),
          viewportWidth: VIEW_W,
          viewportHeight: VIEW_H,
        },
        out,
      )
      totalMs += Number(process.hrtime.bigint() - t0) / 1e6
      maxDrawn = Math.max(maxDrawn, drawn)
      sumDrawn += drawn
      overlapRejects += planner.overlapRejectedCount
      if (drawn > N.MAX_TAGS) bad++
      // No two drawn tags may overlap on screen.
      for (let i = 0; i < drawn; i++) {
        const t = out[i]
        if (!finite(t.opacity) || t.opacity < 0 || t.opacity > 1) bad++
        if (!finite(t.scale) || t.scale < N.TAG_MIN_SCALE - 1e-9 || t.scale > 1 + 1e-9) bad++
        if (!finite(t.ndcX) || !finite(t.ndcY) || !finite(t.distance)) bad++
        for (let j = i + 1; j < drawn; j++) {
          const u = out[j]
          const hwI = (N.TAG_PIXEL_WIDTH * t.scale) / VIEW_W
          const hhI = (N.TAG_PIXEL_HEIGHT * t.scale) / VIEW_H
          const hwJ = (N.TAG_PIXEL_WIDTH * u.scale) / VIEW_W
          const hhJ = (N.TAG_PIXEL_HEIGHT * u.scale) / VIEW_H
          const overlapX = Math.abs(t.ndcX - u.ndcX) < hwI + hwJ - 1e-9
          const overlapY = Math.abs(t.ndcY - u.ndcY) < hhI + hhJ - 1e-9
          if (overlapX && overlapY) bad++
        }
      }
    }
    console.log(
      `      ${label.padEnd(30)} max drawn ${String(maxDrawn).padStart(2)} · mean ${(sumDrawn / iterations).toFixed(1)}` +
      ` · overlap rejects/frame ${(overlapRejects / iterations).toFixed(0)} · ${(totalMs / iterations).toFixed(3)} ms/frame`,
    )
    check(`${label}: drawn <= MAX_TAGS and no overlaps`, bad === 0, `${bad} violations`)
    return maxDrawn
  }

  // Deterministic pseudo-random, so the numbers are reproducible.
  let rngState = 12345
  const rnd = () => {
    rngState = (rngState * 1103515245 + 12345) & 0x7fffffff
    return rngState / 0x7fffffff
  }
  const person = (x, z, i) => ({
    id: `p${i}`,
    name: `player${i % 100}`,
    x, y: 1.8, z,
    priority: 0,
  })

  // (a) Dense festival blob right in front of the camera — the realistic case.
  const dense = run('880 in a 40 m blob', (i) => {
    const r = Math.sqrt(rnd()) * 20
    const a = rnd() * Math.PI * 2
    return person(Math.cos(a) * r, -8 - Math.abs(Math.sin(a)) * r - rnd() * 20, i)
  }, 60)

  // (b) Shoulder to shoulder, a packed dance floor.
  const packed = run('880 packed at 0.8 m spacing', (i) => {
    const cols = 30
    return person(((i % cols) - cols / 2) * 0.8, -4 - Math.floor(i / cols) * 0.8, i)
  }, 20)

  // (c) Adversarial: spread so that overlap rejection does the least work.
  const spread = run('880 spread over 90 m', (i) => {
    const a = (i / CROWD) * Math.PI * 2
    const r = 6 + (i % 40) * 1.6
    return person(Math.cos(a) * r, -Math.abs(Math.sin(a)) * r - 2, i)
  }, 40)

  // (d) Everyone on a line across the screen at one distance — the configuration
  //     that maximises how many non-overlapping labels can exist at once.
  const lineUp = run('880 on a line at 30 m', (i) =>
    person((i - CROWD / 2) * 0.6, -30, i), 5)

  console.log(`      WORST CASE ACROSS ALL CONFIGURATIONS: ${Math.max(dense, packed, spread, lineUp)} tags drawn (cap ${N.MAX_TAGS})`)

  // Priority really does beat distance.
  const prioritised = []
  for (let i = 0; i < CROWD; i++) {
    prioritised.push({ id: `p${i}`, name: `n${i}`, x: (i % 30) * 0.7 - 10, y: 1.8, z: -3 - Math.floor(i / 30) * 0.7, priority: 0 })
  }
  prioritised.push({ id: 'talker', name: 'talker', x: 2, y: 1.8, z: -55, priority: 2 })
  const drawnP = planner.plan(
    { candidates: prioritised, count: prioritised.length, cameraX: 0, cameraY: 1.7, cameraZ: 0,
      project: makeProject(0, 1.7, 0), viewportWidth: VIEW_W, viewportHeight: VIEW_H },
    out,
  )
  let foundTalker = false
  for (let i = 0; i < drawnP; i++) if (out[i].id === 'talker') foundTalker = true
  check('a speaking player at 55 m outranks 880 nearer silent ones', foundTalker)

  // Blocked and hidden ids never appear.
  const blocked = new Set(prioritised.slice(0, 400).map((p) => p.id))
  const drawnB = planner.plan(
    { candidates: prioritised, count: prioritised.length, cameraX: 0, cameraY: 1.7, cameraZ: 0,
      project: makeProject(0, 1.7, 0), viewportWidth: VIEW_W, viewportHeight: VIEW_H, blocked },
    out,
  )
  let leaked = 0
  for (let i = 0; i < drawnB; i++) if (blocked.has(out[i].id)) leaked++
  check('blocked ids never drawn', leaked === 0, `${leaked} leaked`)

  // Degenerate inputs must not produce NaN or exceed the budget.
  const nasty = [
    { id: 'a', name: 'a', x: NaN, y: 1.8, z: -5, priority: 0 },
    { id: 'b', name: 'b', x: Infinity, y: 1.8, z: -5, priority: 0 },
    { id: 'c', name: '', x: 0, y: 1.8, z: -5, priority: 0 },
    { id: 'd', name: 'd', x: 0, y: 1.8, z: 5, priority: 0 },
    { id: 'e', name: 'e', x: 0, y: 1.8, z: -5, priority: 99 },
  ]
  const drawnN = planner.plan(
    { candidates: nasty, count: nasty.length, cameraX: 0, cameraY: 1.7, cameraZ: 0,
      project: makeProject(0, 1.7, 0), viewportWidth: 0, viewportHeight: 0 },
    out,
  )
  let nBad = 0
  for (let i = 0; i < drawnN; i++) {
    const t = out[i]
    if (!finite(t.opacity) || !finite(t.scale) || !finite(t.ndcX)) nBad++
  }
  check(`degenerate candidates survive (${drawnN} drawn)`, nBad === 0 && drawnN <= N.MAX_TAGS)

  // Scale/opacity curves are monotone and bounded.
  let curveBad = 0, prevScale = 2, prevOpacity = 2
  for (let d = 0; d <= 60; d += 0.1) {
    const sc = N.scaleForDistance(d)
    const op = N.opacityForDistance(d)
    if (!finite(sc) || sc < N.TAG_MIN_SCALE - 1e-9 || sc > 1 + 1e-9) curveBad++
    if (!finite(op) || op < 0 || op > 1) curveBad++
    if (sc > prevScale + 1e-9) curveBad++
    if (op > prevOpacity + 1e-9) curveBad++
    prevScale = sc; prevOpacity = op
  }
  check('tag scale and opacity monotone non-increasing and bounded', curveBad === 0)
}

console.log('\n=== 5. name sanitisation at the point of drawing ===')
{
  const cases = [
    ['plain', 'Shahin', 'Shahin'],
    ['16 cap', 'abcdefghijklmnopqrstuvwxyz', 'abcdefghijklmnop'],
    ['zalgo', 'h' + '\u0300'.repeat(60) + 'i', 'hi'],
    ['zero width', 'a\u200bb\u200cc\u2060d', 'abcd'],
    ['bidi override', 'abc\u202Edef', 'abcdef'],
    ['angle brackets', '<script>x', 'scriptx'],
    ['control chars', 'a\u0000b\u001fc\u007f', 'abc'],
    ['run collapse', '!'.repeat(16), '!!!'],
    ['whitespace', '  a   b  ', 'a b'],
    ['only marks', '\u0301\u0302\u0303', ''],
    ['empty', '', ''],
    // Control characters are STRIPPED before whitespace is collapsed, exactly as
    // server/protocol.mjs does it — so a newline joins the halves rather than
    // becoming a space. Matching the server matters more than looking nicer:
    // the name drawn must be the name the server stored.
    ['newline', 'a\nb', 'ab'],
    ['lone high surrogate', 'a\uD83C' + 'b', 'ab'],
    ['lone low surrogate', 'a\uDF86' + 'b', 'ab'],
    ['intact emoji', 'a\uD83C\uDF86b', 'a\uD83C\uDF86b'],
  ]
  let bad = 0
  for (const [label, input, expected] of cases) {
    const got = N.displayName(input)
    if (got !== expected) {
      bad++
      console.log(`      MISMATCH ${label}: ${JSON.stringify(got)} !== ${JSON.stringify(expected)}`)
    }
  }
  check(`displayName handles ${cases.length} hostile cases`, bad === 0)

  // No surrogate halves, ever, and never longer than the cap in code points.
  let surrogate = 0, overLong = 0
  for (let i = 0; i < 4000; i++) {
    const emoji = '🎆🎇✨🪔'.repeat(20)
    const out = N.displayName(emoji.slice(0, (i % 40) + 1))
    if (/[\uD800-\uDFFF]/.test(out.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ''))) surrogate++
    if ([...out].length > N.NAME_DRAW_LIMIT) overLong++
  }
  check('no lone surrogates and never over the draw cap', surrogate === 0 && overLong === 0)

  // The server's own sanitiser is the first line; confirm it still caps length.
  const server = await jiti.import('./src/net/protocol.ts')
  const long = server.sanitizeName('x'.repeat(200))
  check(`client/server name cap agree at ${server.MAX_NAME_LENGTH}`, long.length === server.MAX_NAME_LENGTH)
}

console.log('\n=== 6. unison meter ===')
{
  const meter = new U.UnisonMeter()
  const out = U.emptyUnisonReading()
  let bad = 0
  // 40 people cheer at t=0, then silence for 10 s.
  for (let i = 0; i < 40; i++) meter.record(i, 0)
  let peak = 0
  for (let t = 0; t <= 10_000; t += 16) {
    meter.read(t, 0.016, out)
    if (!finite(out.roar) || out.roar < 0 || out.roar > 1) bad++
    if (!finite(out.instant) || out.instant < 0 || out.instant > 1) bad++
    peak = Math.max(peak, out.roar)
  }
  check('roar stays in [0,1] through a 40-person cheer', bad === 0)
  check('40 simultaneous cheers saturate the roar', peak > 0.95, `peak ${peak.toFixed(3)}`)
  meter.read(10_000, 0.016, out)
  check('roar decays to zero after the window', out.roar === 0, `${out.roar}`)

  // Attack timing: how long to reach 90% from a standing start.
  const m2 = new U.UnisonMeter()
  for (let i = 0; i < 40; i++) m2.record(i, 0)
  let reached = -1
  for (let t = 0; t <= 2000; t += 16) {
    m2.read(t, 0.016, out)
    if (reached < 0 && out.roar >= 0.9) reached = t
  }
  console.log(`      attack to 90%: ${reached} ms · release to zero: ~${U.UNISON_WINDOW_MS} ms after the last cheer`)

  // One person must not sound like a crowd.
  const m3 = new U.UnisonMeter()
  m3.record(1, 0)
  let solo = 0
  for (let t = 0; t <= 3000; t += 16) { m3.read(t, 0.016, out); solo = Math.max(solo, out.roar) }
  check('one person peaks low', solo < 0.1, `${solo.toFixed(3)}`)

  // A flood past the ring capacity must not break anything.
  const m4 = new U.UnisonMeter()
  for (let i = 0; i < 100_000; i++) m4.record(i % 5000, i % 2000)
  m4.read(2000, 0.016, out)
  check('100,000 recorded events leave the reading bounded', finite(out.roar) && out.roar <= 1 && out.cheerers <= 192)

  // A server claiming an absurd room-wide count must not pin the roar.
  const m5 = new U.UnisonMeter()
  m5.recordRoomTick(1e9, 0)
  m5.read(0, 0.016, out)
  check('absurd room count is clamped', out.roomCheerers <= 1e9 && finite(out.roar))
  const batch = E.decodeEmoteBatch({ t: 'x', n: 1, c: 1e9, p: [['a', 1]] })
  check(`decodeEmoteBatch clamps a hostile room count to ${batch.roomCount}`, batch.roomCount <= E.MAX_BATCH_ROWS * 2)

  // Crowd join curve.
  let cBad = 0
  for (let r = 0; r <= 1.0001; r += 0.01) {
    for (let p = 0; p <= 1.0001; p += 0.25) {
      const v = U.crowdJoinIntensity(r, p)
      if (!finite(v) || v < 0 || v > 1) cBad++
    }
  }
  check('crowdJoinIntensity bounded', cBad === 0 && U.crowdJoinIntensity(0, 1) === 0 && U.crowdJoinIntensity(NaN, 1) === 0)
}

console.log('\n=== 7. midnight timeline ===')
{
  let bad = 0
  const seen = new Set()
  for (let s = 400; s >= -400; s -= 0.01) {
    const t = M.midnightPhaseAt(s)
    seen.add(t.phase)
    if (!finite(t.progress) || t.progress < 0 || t.progress > 1) bad++
    if (!Number.isInteger(t.count)) bad++
    if (t.phase === 'countin' && (t.count < 1 || t.count > 10)) bad++
    const m = M.momentIntensity(t)
    if (!finite(m) || m < 0 || m > 1) bad++
  }
  check('timeline progress and moment bounded over +-400 s', bad === 0)
  check('every phase is reachable', seen.size === 6, [...seen].join(','))
  check('NaN seconds degrade to off', M.midnightPhaseAt(NaN).phase === 'off')
  check('Infinity seconds degrade to off', M.midnightPhaseAt(Infinity).phase === 'off')

  // The count must tick once per second, with no skipped or repeated integer.
  const ticks = []
  for (let s = 10; s > 0; s -= 0.001) {
    const c = M.midnightPhaseAt(s).count
    if (ticks[ticks.length - 1] !== c) ticks.push(c)
  }
  check(`count ticks 10..1 exactly once each`, ticks.join(',') === '10,9,8,7,6,5,4,3,2,1', ticks.join(','))

  // CountIn: once-only firing, dedup, bounded.
  const ci = new M.CountIn()
  for (let i = 0; i < 500; i++) ci.join(`p${i % 20}`)
  check('repeat joins count once', ci.count === 20, `${ci.count}`)
  for (let i = 0; i < 500; i++) ci.join(`q${i}`)
  check(`join set bounded at ${M.MAX_JOINED}`, ci.count === M.MAX_JOINED, `${ci.count}`)
  const strike = M.midnightPhaseAt(-1)
  let fires = 0
  for (let i = 0; i < 1000; i++) if (ci.fire(1000 + i, strike)) fires++
  check('the release fires exactly once', fires === 1, `${fires}`)
  const ci2 = new M.CountIn()
  check('the release does not fire outside the strike', !ci2.fire(0, M.midnightPhaseAt(50)))
}

console.log('\n=== 8. lanterns ===')
{
  const flock = new L.LanternFlock()
  for (let i = 0; i < 300; i++) flock.release(`p${i}`, i * 3, i * 2, 0, 1000)
  check(`300 releases bounded at ${L.MAX_LANTERNS} airborne`, flock.airborne === L.MAX_LANTERNS, `${flock.airborne}`)

  const dup = new L.LanternFlock()
  for (let i = 0; i < 100; i++) dup.release('same', 0, 0, 0, 1000 + i)
  check('one player cannot fill the sky', dup.airborne === 1, `${dup.airborne}`)

  const views = []
  let bad = 0, maxY = 0, maxDrift = 0
  for (let t = 1000; t <= 1000 + L.LANTERN_LIFE_MS; t += 100) {
    const n = flock.sample(t, views)
    for (let i = 0; i < n; i++) {
      const v = views[i]
      if (!finite(v.x) || !finite(v.y) || !finite(v.z) || !finite(v.scale) || !finite(v.alpha)) bad++
      if (v.alpha < 0 || v.alpha > 1) bad++
      if (v.scale <= 0) bad++
      if (v.age < 0 || v.age > 1) bad++
      maxY = Math.max(maxY, v.y)
      const index = Number(v.id.slice(1))
      maxDrift = Math.max(maxDrift, Math.hypot(v.x - index * 3, v.z - index * 2))
    }
  }
  check('lantern flight clean over a full life', bad === 0)
  console.log(`      peak altitude ${maxY.toFixed(1)} m · peak lateral drift ${maxDrift.toFixed(1)} m over ${(L.LANTERN_LIFE_MS / 1000)} s`)
  const after = flock.sample(1000 + L.LANTERN_LIFE_MS + 1, views)
  check('lanterns retire at end of life', after === 0, `${after} left`)

  // Determinism of the flight path.
  const a = L.emptyLanternView(), b = L.emptyLanternView()
  let drift = 0
  for (let t = 0; t < L.LANTERN_LIFE_MS; t += 37) {
    L.flightAt('abc', 1234, 10, 20, 0, t, a)
    L.flightAt('abc', 1234, 10, 20, 0, t, b)
    if (a.x !== b.x || a.y !== b.y || a.z !== b.z || a.alpha !== b.alpha) drift++
  }
  check('lantern flight is deterministic', drift === 0)

  // Garbage input must not produce a NaN lantern.
  const junk = new L.LanternFlock()
  check('NaN release refused', junk.release('x', NaN, 0, 0, 1000) === false)
  check('empty id refused', junk.release('', 0, 0, 0, 1000) === false)
  junk.release('ok', 0, 0, NaN, 1000)
  const jn = junk.sample(2000, views)
  check('NaN ground height degrades to zero', jn === 1 && finite(views[0].y), `${views[0]?.y}`)
}

console.log('\n=== 9. photo geometry ===')
{
  let bad = 0
  const sizes = [[1920, 1080], [390, 844], [2560, 1440], [1, 1], [3, 7], [4096, 2160]]
  for (const [w, h] of sizes) {
    for (const aspect of P.PHOTO_ASPECTS) {
      const r = P.cropRect(w, h, aspect.ratio)
      if (!Number.isInteger(r.x) || !Number.isInteger(r.y) || !Number.isInteger(r.width) || !Number.isInteger(r.height)) bad++
      if (r.x < 0 || r.y < 0) bad++
      if (r.x + r.width > w || r.y + r.height > h) bad++
      if (r.width < 1 || r.height < 1) bad++
      if (aspect.ratio > 0 && Math.min(w, h) > 8) {
        const got = r.width / r.height
        // Integer rounding costs at most one pixel on each edge.
        if (Math.abs(got - aspect.ratio) / aspect.ratio > 0.02) bad++
      }
    }
  }
  check(`cropRect integer, in-bounds and on-ratio across ${sizes.length} canvases`, bad === 0)
  check('zero-size canvas is survivable', P.cropRect(0, 0, 1).width === 1)
  check('NaN ratio falls back to the full canvas', P.cropRect(100, 50, NaN).width === 100)

  // Camera clamps and the orbit solve.
  let camBad = 0
  const solved = { posX: 0, posY: 0, posZ: 0, aimX: 0, aimY: 0, aimZ: 0 }
  for (let yaw = -20; yaw < 20; yaw += 0.37) {
    for (let pitch = -4; pitch < 4; pitch += 0.31) {
      for (const d of [-5, 0.1, 4, 100, NaN, Infinity]) {
        const c = P.clampPhotoCamera({ yaw, pitch, distance: d, targetHeight: 1.2, fov: 36, roll: 0 })
        if (!finite(c.yaw) || Math.abs(c.yaw) > Math.PI + 1e-9) camBad++
        if (c.distance < P.PHOTO_CAMERA_LIMITS.minDistance - 1e-9) camBad++
        if (c.distance > P.PHOTO_CAMERA_LIMITS.maxDistance + 1e-9) camBad++
        if (c.pitch < P.PHOTO_CAMERA_LIMITS.minPitch - 1e-9) camBad++
        if (c.pitch > P.PHOTO_CAMERA_LIMITS.maxPitch + 1e-9) camBad++
        P.solvePhotoCamera(c, 100, 2, -50, solved)
        for (const v of Object.values(solved)) if (!finite(v)) camBad++
        // The camera must never end up below the ground it is standing on.
        if (solved.posY < 2 + P.MIN_CAMERA_GROUND_CLEARANCE - 1e-9) camBad++
      }
    }
  }
  check('photo camera clamped, finite, and never underground', camBad === 0)

  // Filenames and captions.
  const d = new Date('2026-12-31T18:30:00Z')
  check(`filename is IST-dated (${P.photoFilename(d)})`, P.photoFilename(d) === 'canarymas-20270101-000000.png')
  check(`caption reads ${JSON.stringify(P.photoCaption(d))}`, P.photoCaption(d) === 'Fort Kochi · 01.01.2027 · 00:00 IST')
  check('filename rejects path characters', !/[\\/:*?"<>|]/.test(P.photoFilename(d, '../../etc/passwd')))
}

console.log('\n=== 10. occlusion scheduler ===')
{
  const sched = new O.OcclusionScheduler(O.RAYS_PER_FRAME)
  const ids = Array.from({ length: 16 }, (_, i) => `t${i}`)
  const out = []
  const touched = new Set()
  let frames = 0
  while (touched.size < ids.length && frames < 100) {
    const n = sched.next(ids, ids.length, out)
    for (let i = 0; i < n; i++) touched.add(out[i])
    frames++
  }
  check(
    `all 16 tags tested within ${frames} frames at ${O.RAYS_PER_FRAME} rays/frame`,
    touched.size === ids.length && frames <= 4,
  )
  console.log(`      full sweep every ${frames} frames = ${(frames / 60 * 1000).toFixed(0)} ms at 60 fps`)

  // Hysteresis: one stray result must not flip a tag.
  sched.report('t0', true, 1000)
  check('one occluded result does not hide', !sched.isHidden('t0', 1000))
  sched.report('t0', true, 1016)
  check('two in a row does hide', sched.isHidden('t0', 1016))
  sched.report('t0', false, 1032)
  check('one clear result does not unhide', sched.isHidden('t0', 1032))
  sched.report('t0', false, 1048)
  check('two clear results unhide', !sched.isHidden('t0', 1048))

  // Stale evidence expires into visible, never into hidden.
  sched.report('t1', true, 2000)
  sched.report('t1', true, 2016)
  check('hidden while fresh', sched.isHidden('t1', 2100))
  check('stale evidence expires to visible', !sched.isHidden('t1', 2016 + O.TRUST_MS + 1))

  // Unbounded id growth is pruned.
  const leak = new O.OcclusionScheduler()
  for (let i = 0; i < 50_000; i++) leak.report(`ghost${i}`, true, 0)
  const before = leak.size
  leak.prune(60_000)
  check(`id map pruned (${before.toLocaleString()} -> ${leak.size})`, leak.size === 0)

  const empty = sched.next([], 0, out)
  check('empty tag list is survivable', empty === 0)
}

console.log('\n=== 11. wire codec ===')
{
  let bad = 0
  for (const emote of E.EMOTES) {
    const wire = E.encodeEmote(emote)
    const parsed = JSON.parse(wire)
    if (parsed.t !== E.EMOTE_MSG) bad++
    if (E.emoteFromCode(parsed.e) !== emote) bad++
    if (new TextEncoder().encode(wire).length > 15) bad++
  }
  check('every emote encodes in <= 15 bytes and round-trips', bad === 0)
  console.log(`      wire frames: ${E.EMOTES.map((e) => `${e}=${new TextEncoder().encode(E.encodeEmote(e)).length}B`).join(' ')}`)

  const hostile = [
    null, undefined, 0, '', [], {}, { t: 'x' }, { t: 'y', p: [] },
    { t: 'x', p: 'nope' },
    { t: 'x', p: [['a', 99], ['b', -1], ['c', 1.5], [1, 1], ['d'], ['e', 'f'], ['', 1]] },
    { t: 'x', p: [['x'.repeat(500), 1]] },
    { t: 'x', p: Array.from({ length: 5000 }, (_, i) => [`p${i}`, 1]) },
    { t: 'x', p: [['a', 1]], n: 'soon', c: 'many' },
  ]
  let hBad = 0
  for (const frame of hostile) {
    const parsed = E.decodeEmoteBatch(frame)
    if (parsed === null) continue
    if (parsed.rows.length > E.MAX_BATCH_ROWS) hBad++
    if (!finite(parsed.serverTime) || !finite(parsed.roomCount)) hBad++
    for (const row of parsed.rows) {
      if (typeof row[0] !== 'string' || row[0].length === 0 || row[0].length > 24) hBad++
      if (E.emoteFromCode(row[1]) === null) hBad++
    }
  }
  check(`${hostile.length} hostile frames decode safely`, hBad === 0)
  const big = E.decodeEmoteBatch({ t: 'x', p: Array.from({ length: 5000 }, (_, i) => [`p${i}`, 1]) })
  check(`a 5,000-row frame is truncated to ${big.rows.length}`, big.rows.length === E.MAX_BATCH_ROWS)
  check('unknown codes are dropped, never defaulted', E.emoteFromCode(99) === null && E.emoteFromCode(-1) === null && E.emoteFromCode(1.5) === null)

  // Bandwidth of one relayed tick at full room.
  const rows = Array.from({ length: 50 }, (_, i) => [`ab${i.toString(36)}`, i % 5])
  const frameBytes = new TextEncoder().encode(JSON.stringify({ t: 'x', n: 1767196800000, c: 50, p: rows })).length
  console.log(`      a 50-player relay tick is ${frameBytes} B (${(frameBytes / 50).toFixed(1)} B per emote)`)
}

console.log('\n=== 12. instance and draw-call budget ===')
{
  const plumeCap = B.burstInstanceBudget(S.MAX_ACTIVE_EMOTES)
  const total = plumeCap + S.MAX_ACTIVE_EMOTES + N.MAX_TAGS + L.MAX_LANTERNS
  console.log(`      plumes+beacons ${plumeCap} · rings ${S.MAX_ACTIVE_EMOTES} · tags ${N.MAX_TAGS} · lanterns ${L.MAX_LANTERNS}`)
  console.log(`      worst-case instances ${total} across 4 draw calls = ${total * 2} triangles, 0 new lights`)
  check('instance ceiling is fixed and small', total === plumeCap + 64 + 16 + 72)

  // Particle count never exceeds the per-emote budget at any roar.
  let pBad = 0
  for (const emote of E.EMOTES) {
    for (let r = 0; r <= 1.0001; r += 0.01) {
      const n = B.particleCountFor(emote, r)
      if (!Number.isInteger(n) || n < 1 || n > B.PARTICLES_PER_EMOTE) pBad++
    }
    if (B.particleCountFor(emote, NaN) > B.PARTICLES_PER_EMOTE) pBad++
  }
  check('particle count bounded at every roar', pBad === 0)
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}\n`)
process.exit(failures === 0 ? 0 : 1)
