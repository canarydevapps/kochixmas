/**
 * Numeric verification of the midnight moment. Scratch — delete after running.
 *
 *   node verify-midnight.mjs
 */
import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)

const sky = await jiti.import('./src/world/sky/show.ts')
const bursts = await jiti.import('./src/world/sky/bursts.ts')
const { FireworksEngine } = await jiti.import('./src/world/sky/engine.ts')
const seq = await jiti.import('./src/world/pappanji/midnightSequence.ts')
const burn = await jiti.import('./src/world/pappanji/burn.ts')
const site = await jiti.import('./src/world/stage/site.ts')
const zones = await jiti.import('./src/world/stage/audienceZones.ts')
const comp = await jiti.import('./src/world/marine/composition.ts')
const reh = await jiti.import('./src/world/pappanji/rehearsal.ts')

let failures = 0
const ok = (name, cond, detail = '') => {
  if (!cond) failures++
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
const num = (v) => Number.isFinite(v)

console.log('\n=== 1. barges are on water ===')
for (let i = 0; i < sky.FIREWORK_BARGES.length; i++) {
  const b = sky.FIREWORK_BARGES[i]
  const inChannel = sky.pointInPolygon(b, comp.CHANNEL)
  const inOpen = sky.pointInPolygon(b, comp.OPEN_WATER)
  const dist = Math.hypot(b[0] - comp.TREE[0], b[1] - comp.TREE[1])
  ok(`barge ${i} (${b}) on water`, inChannel || inOpen,
     `${inChannel ? 'channel' : inOpen ? 'open water' : 'LAND'}, ${dist.toFixed(0)} m from tree`)
}

console.log('\n=== 2. the cue list ===')
const cues = sky.planMidnightShow(31122026)
const cues2 = sky.planMidnightShow(31122026)
const cuesOther = sky.planMidnightShow(999)
ok('deterministic for a seed', JSON.stringify(cues) === JSON.stringify(cues2))
ok('a different seed gives a different show', JSON.stringify(cues) !== JSON.stringify(cuesOther))
ok('sorted by launchAt', cues.every((c, i) => i === 0 || cues[i - 1].launchAt <= c.launchAt))
let badField = null
for (const c of cues) {
  for (const k of ['at', 'launchAt', 'altitude', 'speed', 'size', 'driftX', 'driftZ']) {
    if (!num(c[k])) { badField = `${c.kind}.${k}=${c[k]}`; break }
  }
  if (c.color < 0 || c.color >= sky.SHELL_COLORS.length) badField = `color ${c.color}`
  if (badField) break
}
ok('every cue field is finite and in range', badField === null, badField ?? '')
ok('break altitude matches the solved ballistics',
   cues.filter((c) => c.kind !== 'saluteMine').every((c) => {
     const h = (c.speed * c.speed) / (2 * sky.SKY_GRAVITY)
     return Math.abs(h - c.altitude) < 1e-6
   }))
const kindCount = {}
for (const c of cues) kindCount[c.kind] = (kindCount[c.kind] ?? 0) + 1
console.log('      cues:', cues.length, '| kinds:', JSON.stringify(kindCount))
ok('every burst kind is used at least once',
   bursts.BURST_KINDS.every((k) => (kindCount[k] ?? 0) > 0))
console.log('      first launch t =', cues[0].launchAt.toFixed(2),
            '| last break t =', Math.max(...cues.map((c) => c.at)).toFixed(2))
console.log('      strict upper bound on concurrent stars:', sky.peakConcurrentStars(cues))
console.log('      largest single break:', bursts.MAX_BURST_STARS, 'stars')

console.log('\n=== 3. the wave timeline: no overlap, only the intended gaps ===')
const waves = sky.SHOW_WAVES.filter((w) => w.rate > 0).slice().sort((a, b) => a.from - b.from)
let overlap = null
const gaps = []
for (let i = 1; i < waves.length; i++) {
  if (waves[i].from < waves[i - 1].to - 1e-9) overlap = `${waves[i - 1].name}/${waves[i].name}`
  const gap = waves[i].from - waves[i - 1].to
  if (gap > 1e-9) gaps.push({ after: waves[i - 1].name, from: waves[i - 1].to, to: waves[i].from })
}
ok('no two waves overlap', overlap === null, overlap ?? '')
console.log('      gaps:', gaps.map((g) => `${g.from}..${g.to} (after ${g.after})`).join(', '))
ok('the only sky silence is the 26 s before midnight and the 2 s full stop',
   gaps.length === 2 && gaps[0].from === -26 && gaps[0].to === 1.6
     && gaps[1].from === 600 && gaps[1].to === 602,
   JSON.stringify(gaps))
ok('nothing is in the sky through the last 25 s of the count',
   cues.every((c) => !(c.at > -25 && c.at < -0.0001)))
ok('shells for the wall ARE climbing during that silence',
   cues.some((c) => c.launchAt < -4 && c.launchAt > -6 && c.at >= 0 && c.at < 0.5))

console.log('\n=== 4. the attention timeline is contiguous ===')
const at = seq.ATTENTION_TIMELINE
let contiguous = true
for (let i = 1; i < at.length; i++) if (at[i].from !== at[i - 1].to) contiguous = false
ok('no gap or overlap between attention segments', contiguous,
   at.map((s) => `${s.attention}[${s.from},${s.to})`).join(' '))
ok('starts the minute the countdown does', at[0].from === -seq.COUNTDOWN_LEAD)
ok('ends where the show does', at[at.length - 1].to === seq.SHOW_DURATION)

console.log('\n=== 5. the phase timeline has no holes ===')
const phasesSeen = new Set()
let phaseHole = null
let lastPhase = null
const transitions = []
for (let t = -130; t <= 700; t += 0.05) {
  const s = seq.midnightStateAt(Number(t.toFixed(4)))
  if (typeof s.phase !== 'string') phaseHole = `t=${t}`
  phasesSeen.add(s.phase)
  if (s.phase !== lastPhase) { transitions.push(`${s.phase}@${t.toFixed(2)}`); lastPhase = s.phase }
}
ok('every instant has a phase', phaseHole === null, phaseHole ?? '')
ok('all six phases are reachable', phasesSeen.size === 6, [...phasesSeen].join(','))
console.log('      transitions:', transitions.join(' -> '))

console.log('\n=== 6. nothing in the state or the burn is ever NaN ===')
let stateNaN = null
for (let t = -200; t <= 2100; t += 0.05) {
  const s = seq.midnightStateAt(Number(t.toFixed(4)))
  for (const [k, v] of Object.entries(s)) {
    if (typeof v === 'number' && !num(v)) { stateNaN = `t=${t} ${k}=${v}`; break }
  }
  if (!stateNaN) for (const [k, v] of Object.entries(s.burn)) {
    if (typeof v === 'number' && !num(v)) { stateNaN = `t=${t} burn.${k}=${v}`; break }
  }
  if (stateNaN) break
}
ok('midnightStateAt is finite everywhere (-200 .. +2100 s)', stateNaN === null, stateNaN ?? '')
ok('midnightStateAt(IDLE_T) is finite',
   Object.values(seq.midnightStateAt(seq.IDLE_T)).every((v) => typeof v !== 'number' || num(v)))
let burnNaN = null
for (let t = -50; t <= 2200; t += 0.05) {
  const b = burn.burnStateAt(Number(t.toFixed(4)))
  for (const [k, v] of Object.entries(b)) if (typeof v === 'number' && !num(v)) { burnNaN = `t=${t} ${k}=${v}`; break }
  if (burnNaN) break
}
ok('burnStateAt is finite everywhere', burnNaN === null, burnNaN ?? '')
ok('burn front never passes the hat by more than 2 m',
   [...Array(2000)].every((_, i) => burn.burnStateAt(i * 1.1).burnFront <= burn.EFFIGY_HEIGHT + 2.001))

console.log('\n=== 7. the engine, whole show, frame by frame ===')
function runShow({ maxParticles, maxSmoke, dt, from, to, label, scanEvery = 20 }) {
  const engine = new FireworksEngine({ maxParticles, maxSmoke, seed: 31122026, waterLevel: -2.4 })
  let peak = 0
  let peakSmoke = 0
  let peakFlash = 0
  let breaks = 0
  let frames = 0
  let nan = null
  let overBudget = null
  let minY = Infinity
  let maxY = -Infinity
  const liveTrace = []
  for (let t = from; t <= to; t += dt) {
    const f = engine.advance(dt, t, 1)
    frames++
    breaks += f.breaks
    if (f.liveParticles > peak) peak = f.liveParticles
    if (f.liveSmoke > peakSmoke) peakSmoke = f.liveSmoke
    if (f.flash > peakFlash) peakFlash = f.flash
    if (f.liveParticles > maxParticles) overBudget = `${f.liveParticles} at t=${t.toFixed(2)}`
    if (f.liveSmoke > maxSmoke) overBudget = `smoke ${f.liveSmoke} at t=${t.toFixed(2)}`
    if (!num(f.flash) || !num(f.flashX) || !num(f.flashY) || !num(f.flashZ)) nan = `frame fields at t=${t.toFixed(2)}`
    if (frames % 10 === 0) liveTrace.push(f.liveParticles)
    if (!nan && frames % scanEvery === 0) {
      for (let i = 0; i < maxParticles; i++) {
        if (engine.alpha[i] === 0) continue
        const o = i * 3
        if (!num(engine.position[o]) || !num(engine.position[o + 1]) || !num(engine.position[o + 2])
          || !num(engine.color[o]) || !num(engine.color[o + 1]) || !num(engine.color[o + 2])
          || !num(engine.size[i]) || !num(engine.alpha[i])) {
          nan = `slot ${i} at t=${t.toFixed(2)}`
          break
        }
        const y = engine.position[o + 1]
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
      for (let i = 0; i < maxSmoke; i++) {
        if (engine.smokeAlpha[i] === 0) continue
        const o = i * 3
        if (!num(engine.smokePosition[o]) || !num(engine.smokePosition[o + 1])
          || !num(engine.smokePosition[o + 2]) || !num(engine.smokeSize[i])
          || !num(engine.smokeAlpha[i])) { nan = `smoke slot ${i} at t=${t.toFixed(2)}`; break }
      }
    }
  }
  const starved = engine.advance(0, null, 0).starved
  console.log(`      ${label}: ${frames} frames, ${breaks} breaks, ${starved} starved stars, peak ${peak}/${maxParticles} sparks, ` +
              `peak ${peakSmoke}/${maxSmoke} smoke, peak flash ${peakFlash.toFixed(2)}, ` +
              `live y ${minY.toFixed(1)}..${maxY.toFixed(1)} m`)
  return { engine, peak, peakSmoke, breaks, nan, overBudget, liveTrace, frames, peakFlash, maxY, starved }
}

const desktop = runShow({
  maxParticles: 9000, maxSmoke: 260, dt: 1 / 60, from: -70, to: 700,
  label: 'desktop 9000 @60fps',
})
ok('no NaN anywhere in the desktop run', desktop.nan === null, desktop.nan ?? '')
ok('never exceeds the desktop budget', desktop.overBudget === null, desktop.overBudget ?? '')
ok('the show actually fires', desktop.breaks > 500, `${desktop.breaks} breaks`)
ok('shells reach a real altitude', desktop.maxY > 70, `${desktop.maxY.toFixed(0)} m`)
ok('the desktop budget never starves a single break', desktop.starved === 0,
   `${desktop.starved} stars dropped`)

const mobile = runShow({
  maxParticles: 3000, maxSmoke: 96, dt: 1 / 30, from: -70, to: 700,
  label: 'mobile 3000 @30fps',
})
ok('no NaN anywhere in the mobile run', mobile.nan === null, mobile.nan ?? '')
ok('never exceeds the mobile budget', mobile.overBudget === null, mobile.overBudget ?? '')
ok('the mobile run still fires every cue it should', mobile.breaks > 500, `${mobile.breaks} breaks`)
ok('mobile degrades by thinning breaks, not by dropping them',
   mobile.breaks >= desktop.breaks - 20,
   `${mobile.breaks} vs ${desktop.breaks} breaks, ${mobile.starved} stars thinned`)

const hitch = runShow({
  maxParticles: 9000, maxSmoke: 260, dt: 0.25, from: -70, to: 700,
  label: 'a 4 fps disaster', scanEvery: 4,
})
ok('survives 4 fps with no NaN', hitch.nan === null, hitch.nan ?? '')
ok('survives 4 fps without blowing the pool', hitch.overBudget === null, hitch.overBudget ?? '')

console.log('\n=== 8. determinism ===')
const a = runShow({ maxParticles: 4000, maxSmoke: 128, dt: 1 / 60, from: -70, to: 120, label: 'run A' })
const b = runShow({ maxParticles: 4000, maxSmoke: 128, dt: 1 / 60, from: -70, to: 120, label: 'run B' })
ok('two runs fire the same number of breaks', a.breaks === b.breaks, `${a.breaks} vs ${b.breaks}`)
ok('two runs have an identical live-count trace',
   a.liveTrace.length === b.liveTrace.length && a.liveTrace.every((v, i) => v === b.liveTrace[i]))
let bufDiff = null
for (let i = 0; i < a.engine.position.length; i++) {
  if (a.engine.position[i] !== b.engine.position[i]) { bufDiff = `position[${i}]`; break }
}
if (!bufDiff) for (let i = 0; i < a.engine.alpha.length; i++) {
  if (a.engine.alpha[i] !== b.engine.alpha[i]) { bufDiff = `alpha[${i}]`; break }
}
ok('the final GPU buffers are bit-identical', bufDiff === null, bufDiff ?? '')

console.log('\n=== 9. scrubbing straight into the middle of the show ===')
for (const start of [-5, 0.5, 60, 300, 520, 599]) {
  const r = runShow({
    maxParticles: 9000, maxSmoke: 260, dt: 1 / 60, from: start, to: start + 40,
    label: `start at t=${start}`, scanEvery: 10,
  })
  ok(`scrub to t=${start}: finite and in budget`, r.nan === null && r.overBudget === null,
     `${r.breaks} breaks`)
}

console.log('\n=== 10. the ordinary (non-midnight) sky ===')
for (const intensity of [0, 0.5, 1, 1.8, 2.6]) {
  const engine = new FireworksEngine({ maxParticles: 9000, maxSmoke: 260, seed: 31122026 })
  let peak = 0
  let breaks = 0
  for (let i = 0; i < 60 * 240; i++) {
    const f = engine.advance(1 / 60, null, intensity)
    peak = Math.max(peak, f.liveParticles)
    breaks += f.breaks
  }
  console.log(`      intensity ${intensity}: ${breaks} breaks / 4 min, peak ${peak} sparks`)
  ok(`ambient intensity ${intensity} stays in budget`, peak <= 9000)
  if (intensity === 0) ok('intensity 0 is a completely empty sky', breaks === 0)
}

console.log('\n=== 11. where the midnight moment stands ===')
const stageW = site.siteWorldPosition(site.STAGE_SITE)
const effigyW = site.siteWorldPosition(site.PAPPANJI_SITE)
console.log(`      stage  world (${stageW[0].toFixed(1)}, ${stageW[1].toFixed(1)})`)
console.log(`      effigy world (${effigyW[0].toFixed(1)}, ${effigyW[1].toFixed(1)})`)
const dTree = (p) => Math.hypot(p[0] - comp.TREE[0], p[1] - comp.TREE[1])
ok('the effigy is inside the 230 m city radius', dTree(effigyW) < 230, `${dTree(effigyW).toFixed(0)} m from the tree`)
ok('the stage is inside the 230 m city radius', dTree(stageW) < 230, `${dTree(stageW).toFixed(0)} m from the tree`)
ok('the effigy is inside the fog near plane (90 m), so it is never hazy', dTree(effigyW) < 90,
   `${dTree(effigyW).toFixed(0)} m`)
ok('the effigy is on land, not in the channel',
   !sky.pointInPolygon(effigyW, comp.CHANNEL) && !sky.pointInPolygon(effigyW, comp.OPEN_WATER))
ok('the stage is on land',
   !sky.pointInPolygon(stageW, comp.CHANNEL) && !sky.pointInPolygon(stageW, comp.OPEN_WATER))
// +z is south, so the bank at z = -173 is NORTH of the effigy at z = -156.
const bankGap = effigyW[1] - site.CHANNEL_BANK_Z
ok('the effigy is close to the water it is lit against',
   bankGap > 5 && bankGap < 40, `${bankGap.toFixed(1)} m from the bank`)
console.log(`      stage to effigy: ${site.STAGE_TO_EFFIGY.toFixed(1)} m`)
ok('the stage faces the effigy', (() => {
  const fx = Math.sin(site.STAGE_SITE_YAW)
  const fz = Math.cos(site.STAGE_SITE_YAW)
  const dx = site.PAPPANJI_SITE[0] - site.STAGE_SITE[0]
  const dz = site.PAPPANJI_SITE[1] - site.STAGE_SITE[1]
  const len = Math.hypot(dx, dz)
  return fx * (dx / len) + fz * (dz / len) > 0.999
})())
ok('the effigy faces the stage', (() => {
  // The effigy model faces -z at yaw 0; PAPPANJI_FACING adds the hand-built
  // 0.21 rad tilt, so allow for that.
  const fx = -Math.sin(site.PAPPANJI_SITE_YAW)
  const fz = -Math.cos(site.PAPPANJI_SITE_YAW)
  const dx = site.STAGE_SITE[0] - site.PAPPANJI_SITE[0]
  const dz = site.STAGE_SITE[1] - site.PAPPANJI_SITE[1]
  const len = Math.hypot(dx, dz)
  return fx * (dx / len) + fz * (dz / len) > 0.999
})())
ok('the stage and the effigy are far enough apart for a crowd',
   site.STAGE_TO_EFFIGY > zones.PAPPANJI_KEEP_OUT_RADIUS + zones.STAGE_DEPTH + 30,
   `${site.STAGE_TO_EFFIGY.toFixed(0)} m vs ${zones.PAPPANJI_KEEP_OUT_RADIUS}+${zones.STAGE_DEPTH}+30`)

console.log('\n=== 12. the eight club effigies ===')
const PARK = { west: 1.1, eastApprox: 40.1, north: -167.8, south: -7.8 }
const FLOOR = { x0: -70.9, x1: -48.9, z0: -105.8, z1: -75.8 }
for (let i = 0; i < site.CLUB_SITES.length; i++) {
  const w = site.siteWorldPosition(site.CLUB_SITES[i])
  const inWater = sky.pointInPolygon(w, comp.CHANNEL) || sky.pointInPolygon(w, comp.OPEN_WATER)
  const inPark = w[0] > PARK.west && w[0] < PARK.eastApprox && w[1] > PARK.north && w[1] < PARK.south
  const onFloor = w[0] > FLOOR.x0 && w[0] < FLOOR.x1 && w[1] > FLOOR.z0 && w[1] < FLOOR.z1
  const dEffigy = Math.hypot(w[0] - effigyW[0], w[1] - effigyW[1])
  const dStage = Math.hypot(w[0] - stageW[0], w[1] - stageW[1])
  const dT = dTree(w)
  ok(`club ${i} (${w[0].toFixed(0)}, ${w[1].toFixed(0)}) is clear of everything`,
     !inWater && !inPark && !onFloor
       && dEffigy > zones.PAPPANJI_KEEP_OUT_RADIUS && dStage > 12 && dT > 19 && dT < 160,
     `water=${inWater} park=${inPark} floor=${onFloor} effigy=${dEffigy.toFixed(0)}m ` +
     `stage=${dStage.toFixed(0)}m tree=${dT.toFixed(0)}m`)
}

console.log('\n=== 13. the advisory intensity curve follows the real show ===')
// Count real breaks in a 20 s window and compare its shape to fireworkIntensity.
const samples = []
for (let t = -60; t < 660; t += 20) {
  const inWindow = cues.filter((c) => c.at >= t && c.at < t + 20).length / 20
  const advisory = seq.midnightStateAt(t + 10).fireworkIntensity
  samples.push({ t, rate: inWindow, advisory })
}
const zeroMismatch = samples.filter((s) => (s.rate === 0) !== (s.advisory < 0.001))
ok('the curve is zero exactly where the sky is empty', zeroMismatch.length === 0,
   zeroMismatch.map((s) => `t=${s.t} rate=${s.rate} adv=${s.advisory.toFixed(2)}`).join(' '))
const live = samples.filter((s) => s.rate > 0)
const mean = (xs) => xs.reduce((a, c) => a + c, 0) / xs.length
const mr = mean(live.map((s) => s.rate))
const ma = mean(live.map((s) => s.advisory))
const cov = mean(live.map((s) => (s.rate - mr) * (s.advisory - ma)))
const sd = (xs, m) => Math.sqrt(mean(xs.map((x) => (x - m) ** 2)))
const r = cov / (sd(live.map((s) => s.rate), mr) * sd(live.map((s) => s.advisory), ma))
ok('curve and cue density are strongly correlated', r > 0.8, `r = ${r.toFixed(3)}`)

console.log('\n=== 14. rehearsal URLs ===')
ok('no ?seq means no rehearsal', reh.readRehearsal('?hour=23.9') === null)
const r1 = reh.readRehearsal('?hour=23.9&seq=-70')
ok('?seq=-70 starts 70 s before the moment', r1 && r1.startT === -70 && r1.startSeconds === 70)
ok('?seq=-70 loops by default', r1 && r1.loop && r1.loopSpan === 770)
const r2 = reh.readRehearsal('?seq=520&rate=4&loop=0')
ok('?seq=520&rate=4&loop=0 parses', r2 && r2.startT === 520 && r2.rate === 4 && !r2.loop)
ok('?rehearse=1 is the shorthand', reh.readRehearsal('?rehearse=1')?.startT === -70)
ok('a silly rate is clamped', reh.readRehearsal('?seq=0&rate=99999')?.rate === 60)
ok('rubbish is ignored', reh.readRehearsal('?seq=banana') === null)
// Every documented rehearsal start must land somewhere real in the sequence.
for (const start of [-70, -12, 0, 55, 300, 520]) {
  const s = seq.midnightStateAt(start)
  ok(`?seq=${start} lands in a real phase`, typeof s.phase === 'string' && num(s.cheer),
     `${s.phase}, burn=${s.burn.phase}, fireworks=${s.fireworkIntensity.toFixed(2)}`)
}

console.log('\n=== 15. the water moved down 2.4 m ===')
const paving = await jiti.import('./src/world/marine/walkway/paving.ts')
console.log('      SEA_WALL_DROP =', paving.SEA_WALL_DROP, 'so the water is at y =', -paving.SEA_WALL_DROP)
{
  const wl = -paving.SEA_WALL_DROP
  const engine = new FireworksEngine({ maxParticles: 4000, maxSmoke: 128, seed: 31122026, waterLevel: wl })
  let lowest = Infinity
  let launchY = null
  for (let t = -7; t < 6; t += 1 / 60) {
    engine.advance(1 / 60, t, 1)
    for (let i = 0; i < 4000; i++) {
      if (engine.alpha[i] === 0) continue
      const y = engine.position[i * 3 + 1]
      if (y < lowest) lowest = y
      if (launchY === null && y < wl + 2 && y > wl) launchY = y
    }
  }
  ok('mortars fire from a raft on the water, not out of thin air',
     launchY !== null && launchY > wl && launchY < wl + 2,
     `first low particle at y = ${launchY === null ? 'none' : launchY.toFixed(2)}, water at ${wl}`)
  ok('nothing is spawned below the water', lowest > wl - 30,
     `lowest live particle y = ${lowest.toFixed(1)} (stars do fall in)`)
}

console.log('\n=== 16. a server-clock correction is not mistaken for an hourly replay ===')
console.log('      REPLAY_JUMP_SECONDS =', seq.REPLAY_JUMP_SECONDS)
ok('a 3 s backwards clock correction does NOT look like a replay',
   3 < seq.REPLAY_JUMP_SECONDS)
ok('a 20 s correction (a badly drifted handset) still does not',
   20 < seq.REPLAY_JUMP_SECONDS)
{
  /*
   * Walk real time across a whole hour after midnight and find every backwards
   * jump the driver would see. There should be exactly one per hour — the
   * moment the sequence window closes and folds to idle — and it should be
   * enormous. Anything else in that hour would be a false replay.
   */
  let prev = seq.sequenceSeconds(0, true)
  const jumps = []
  for (let since = 1; since <= 7200; since += 0.25) {
    const t = seq.sequenceSeconds(-since, true)
    if (t < prev - 0.5) jumps.push({ since, from: prev, to: t })
    prev = t
  }
  console.log('      backwards jumps in two hours after midnight:',
    jumps.map((j) => `at +${j.since}s: ${j.from.toFixed(0)} -> ${j.to.toFixed(0)}`).join(', '))
  ok('exactly one backwards jump per hour', jumps.length === 2, `${jumps.length} jumps`)
  ok('and every one of them is far bigger than the threshold',
     jumps.every((j) => j.from - j.to > seq.REPLAY_JUMP_SECONDS * 100))
  // The run-up to the next replay is reached by going FORWARD out of idle, so
  // no second reset fires just as the new countdown starts.
  const idle = seq.sequenceSeconds(-2000, true)
  const runUp = seq.sequenceSeconds(-3550, true)
  ok('idle -> the next run-up is a forward step, not another replay',
     idle <= seq.IDLE_T / 2 && runUp > idle, `${idle} -> ${runUp.toFixed(1)}`)
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`)
process.exit(failures === 0 ? 0 : 1)
