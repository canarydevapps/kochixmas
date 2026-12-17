/**
 * Integration: the midnight storm. Mimics SocialLayer's per-frame loop exactly
 * (minus three.js) and checks nothing overflows, nothing is NaN, and the
 * instance budget holds.
 */
import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)
const E = await jiti.import('./src/world/social/emotes.ts')
const S = await jiti.import('./src/world/social/emoteState.ts')
const B = await jiti.import('./src/world/social/burst.ts')
const U = await jiti.import('./src/world/social/unison.ts')
const M = await jiti.import('./src/world/social/midnight.ts')
const L = await jiti.import('./src/world/social/lanterns.ts')

const PLUME_CAP = B.burstInstanceBudget(S.MAX_ACTIVE_EMOTES)
const plumeBuf = new Float32Array(PLUME_CAP * 10)
const ringBuf = new Float32Array(S.MAX_ACTIVE_EMOTES * 8)

const registry = new S.EmoteRegistry()
const meter = new U.UnisonMeter()
const flock = new L.LanternFlock()
const countIn = new M.CountIn()
const buckets = new Map()

// 50 players, each with their own send budget, all spamming through midnight.
const players = Array.from({ length: 50 }, (_, i) => ({
  id: `p${i.toString(36)}`,
  x: (i % 10) * 3 - 15,
  z: -5 - Math.floor(i / 10) * 4,
  h: 1.55 + (i % 7) * 0.06,
}))
for (const p of players) buckets.set(p.id, new E.TokenBucket(E.LOCAL_EMOTE_RATE, 0))

const quad = B.emptyQuad()
const ring = { radius: 0, alpha: 0 }
const emoteViews = []
const lanternViews = []
const reading = U.emptyUnisonReading()

let maxPlumes = 0, maxRings = 0, maxLanterns = 0, maxRoar = 0
let nan = 0, overflow = 0, sent = 0, refused = 0
let frames = 0

const START_MS = 1_000_000
const FRAME_MS = 1000 / 60
// T-20 s to T+40 s, every frame, at 60 fps.
for (let t = -20_000; t <= 40_000; t += FRAME_MS) {
  frames++
  const now = START_MS + t
  const secondsToMidnight = -t / 1000
  const phases = M.midnightPhaseAt(secondsToMidnight)

  // Everybody mashes the cheer button every single frame.
  for (const p of players) {
    const bucket = buckets.get(p.id)
    if (!bucket.take(now)) { refused++; continue }
    sent++
    registry.trigger(p.id, 'cheer', now, true)
    meter.record(S.hashId(p.id), now)
    if (M.joinWindowOpen(phases)) countIn.join(p.id)
  }
  meter.recordRoomTick(players.length, now)
  meter.read(now, FRAME_MS / 1000, reading)
  const roar = reading.roar
  maxRoar = Math.max(maxRoar, roar)
  if (!Number.isFinite(roar) || roar < 0 || roar > 1) nan++

  const n = registry.sample(now, emoteViews)
  let plumeIndex = 0, ringIndex = 0
  for (let i = 0; i < n; i++) {
    const v = emoteViews[i]
    const p = players.find((q) => q.id === v.id)
    if (!p) continue
    const distance = Math.hypot(p.x, 1.7, p.z)
    const vis = B.distanceVisibility(v.emote, distance)
    if (vis <= 0) continue
    const grow = B.angularScale(distance)

    if (B.evaluateBeacon(v.emote, v.age, roar, quad)) {
      if (plumeIndex >= PLUME_CAP) overflow++
      else {
        const o = plumeIndex++ * 10
        plumeBuf[o] = p.x + quad.x; plumeBuf[o+1] = p.h + quad.y; plumeBuf[o+2] = p.z + quad.z
        plumeBuf[o+3] = quad.width * grow; plumeBuf[o+4] = quad.height
        plumeBuf[o+5] = quad.alpha * vis; plumeBuf[o+6] = quad.cell
      }
    }
    const count = B.particleCountFor(v.emote, roar)
    for (let k = 0; k < count; k++) {
      const index = Math.floor((k * B.PARTICLES_PER_EMOTE) / count)
      if (!B.evaluateParticle(v.emote, v.age, v.seed, index, roar, quad)) continue
      if (plumeIndex >= PLUME_CAP) { overflow++; break }
      const o = plumeIndex++ * 10
      plumeBuf[o] = p.x + quad.x; plumeBuf[o+1] = p.h + quad.y; plumeBuf[o+2] = p.z + quad.z
      plumeBuf[o+3] = quad.width * grow; plumeBuf[o+4] = quad.height * grow
      plumeBuf[o+5] = quad.alpha * vis; plumeBuf[o+6] = quad.cell
    }
    if (B.evaluateRing(v.emote, v.age, roar, ring)) {
      if (ringIndex >= S.MAX_ACTIVE_EMOTES) overflow++
      else {
        const o = ringIndex++ * 8
        ringBuf[o] = p.x; ringBuf[o+1] = 0.035; ringBuf[o+2] = p.z
        ringBuf[o+3] = ring.radius; ringBuf[o+4] = ring.alpha * vis
      }
    }
  }
  for (let i = 0; i < plumeIndex * 10; i++) if (!Number.isFinite(plumeBuf[i])) nan++
  for (let i = 0; i < ringIndex * 8; i++) if (!Number.isFinite(ringBuf[i])) nan++
  maxPlumes = Math.max(maxPlumes, plumeIndex)
  maxRings = Math.max(maxRings, ringIndex)

  if (countIn.fire(now, phases)) {
    countIn.forEach((id) => {
      const p = players.find((q) => q.id === id)
      if (p) flock.release(id, p.x, p.z, 0, now)
    })
  }
  const lc = flock.sample(now, lanternViews)
  for (let i = 0; i < lc; i++) {
    const v = lanternViews[i]
    if (!Number.isFinite(v.x + v.y + v.z + v.scale + v.alpha)) nan++
  }
  maxLanterns = Math.max(maxLanterns, lc)
}

const ok = nan === 0 && overflow === 0
console.log(`frames simulated            ${frames}  (T-20 s to T+40 s at 60 fps)`)
console.log(`50 players mashing cheer    ${sent} emotes sent, ${refused} refused by the limiter`)
console.log(`                            = ${(sent / 50 / 60).toFixed(2)} emotes per player per second`)
console.log(`peak roar                   ${maxRoar.toFixed(3)}`)
console.log(`peak plume instances        ${maxPlumes} / ${PLUME_CAP}`)
console.log(`peak ring instances         ${maxRings} / ${S.MAX_ACTIVE_EMOTES}`)
console.log(`peak lanterns airborne      ${maxLanterns} / ${L.MAX_LANTERNS}`)
console.log(`joined the count            ${countIn.count}`)
console.log(`NaN written to a buffer     ${nan}`)
console.log(`instance overflows          ${overflow}`)
console.log(`\n${ok ? 'STORM CLEAN' : 'STORM FAILED'}`)
process.exit(ok ? 0 : 1)
