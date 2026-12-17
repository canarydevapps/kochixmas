/**
 * Scratch numeric harness. Deleted after the run.
 *
 * Node has no Web Audio, so this is a mock that records every AudioParam
 * write, counts every node created and disconnected, and fires `onended` off a
 * virtual clock — which is enough to run the REAL AudioEngine against.
 */
import { createJiti } from 'jiti'

/* ---------------------------------------------------- mock Web Audio --- */

let nodesCreated = 0
let nodesConnected = 0 // created and not yet disconnected
const paramWrites = { total: 0, bad: [] }

function check(name, value) {
  paramWrites.total++
  if (!Number.isFinite(value)) paramWrites.bad.push(`${name} = ${value}`)
  return value
}

class Param {
  constructor(name, value, min = -Infinity, max = Infinity) {
    this.name = name
    this.value = value
    this.min = min
    this.max = max
    this.history = []
  }
  record(v) {
    check(this.name, v)
    if (v < this.min - 1e-9 || v > this.max + 1e-9) {
      paramWrites.bad.push(`${this.name} out of range: ${v} not in [${this.min}, ${this.max}]`)
    }
    this.value = v
    this.history.push(v)
    return this
  }
  setValueAtTime(v) { return this.record(v) }
  linearRampToValueAtTime(v) { return this.record(v) }
  exponentialRampToValueAtTime(v) {
    if (v === 0) paramWrites.bad.push(`${this.name}: exponentialRamp to 0`)
    return this.record(v)
  }
  setTargetAtTime(v, when, tau) {
    check(`${this.name}.when`, when)
    check(`${this.name}.tau`, tau)
    return this.record(v)
  }
  cancelScheduledValues() { return this }
}

class Node {
  constructor(ctx, kind) {
    this.ctx = ctx
    this.kind = kind
    this.alive = true
    nodesCreated++
    nodesConnected++
  }
  connect() { return this }
  disconnect() {
    if (this.alive) { this.alive = false; nodesConnected-- }
  }
}

class Source extends Node {
  constructor(ctx, kind) {
    super(ctx, kind)
    this.playbackRate = new Param('playbackRate', 1, 0.01, 8)
    this.frequency = new Param('osc.frequency', 440, 0, 24000)
    this.onended = null
    this.listeners = []
    this.started = false
    this.loop = false
    this.endAt = Infinity
  }
  addEventListener(name, fn) { if (name === 'ended') this.listeners.push(fn) }
  start(when = 0, offset = 0) {
    check('start.when', when)
    check('start.offset', offset)
    if (this.started) throw new Error('already started')
    this.started = true
    this.startAt = Math.max(when, this.ctx.currentTime)
    if (this.endAt === Infinity && !this.loop && this.buffer) {
      this.endAt = this.startAt + this.buffer.duration / Math.max(0.01, this.playbackRate.value)
    }
    this.ctx.pending.add(this)
  }
  stop(when = 0) {
    check('stop.when', when)
    this.endAt = Math.min(this.endAt, Math.max(when, this.ctx.currentTime))
    this.ctx.pending.add(this)
  }
  fireEnded() {
    const fns = [...this.listeners]
    this.listeners.length = 0
    const cb = this.onended
    this.onended = null
    if (cb) cb()
    for (const fn of fns) fn()
  }
}

class Buffer {
  constructor(channels, length, sampleRate) {
    this.numberOfChannels = channels
    this.length = length
    this.sampleRate = sampleRate
    this.duration = length / sampleRate
    this.data = Array.from({ length: channels }, () => new Float32Array(length))
  }
  getChannelData(c) { return this.data[c] }
}

class MockContext {
  constructor() {
    this.currentTime = 0
    this.sampleRate = 48000
    this.state = 'running'
    this.destination = new Node(this, 'destination')
    this.pending = new Set()
  }
  createGain() { const n = new Node(this, 'gain'); n.gain = new Param('gain', 1, -1e6, 1e6); return n }
  createStereoPanner() { const n = new Node(this, 'pan'); n.pan = new Param('pan', 0, -1, 1); return n }
  createBiquadFilter() {
    const n = new Node(this, 'biquad')
    n.type = 'lowpass'
    n.frequency = new Param('filter.frequency', 350, 0, 24000)
    n.Q = new Param('Q', 1)
    n.gain = new Param('shelf.gain', 0, -40, 40)
    return n
  }
  createDynamicsCompressor() {
    const n = new Node(this, 'comp')
    for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new Param(k, 0)
    return n
  }
  createDelay() { const n = new Node(this, 'delay'); n.delayTime = new Param('delayTime', 0); return n }
  createBufferSource() { return new Source(this, 'bufferSource') }
  createOscillator() { const n = new Source(this, 'osc'); n.type = 'sine'; return n }
  createBuffer(channels, length, sampleRate) { return new Buffer(channels, length, sampleRate) }
  async resume() { this.state = 'running' }
  async suspend() { this.state = 'suspended' }
  async close() { this.state = 'closed' }
  advance(dt) {
    this.currentTime += dt
    for (const src of [...this.pending]) {
      if (src.endAt <= this.currentTime) {
        this.pending.delete(src)
        src.fireEnded()
      }
    }
  }
}

let ctx = null
globalThis.window = {
  AudioContext: function () { ctx = new MockContext(); return ctx },
  matchMedia: () => ({ matches: false }),
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (fn, ms) => setTimeout(fn, ms),
}

/* ---------------------------------------------------------- the test --- */

const jiti = createJiti(import.meta.url)
const { AudioEngine } = await jiti.import('./src/audio/AudioEngine.ts')
const site = await jiti.import('./src/audio/site.ts')
const zones = await jiti.import('./src/audio/zones.ts')
const spatial = await jiti.import('./src/audio/spatial.ts')
const { SOURCES, ALL_SOURCE_IDS, isSilentSource, FOOTSTEP_BY_SURFACE } = await jiti.import('./src/audio/sources.ts')
const { createFootsteps } = await jiti.import('./src/audio/footsteps.ts')
const { createDjMusic } = await jiti.import('./src/audio/djMusic.ts')
const { renderPlaceholder, placeholderVariants } = await jiti.import('./src/audio/placeholders.ts')

const fail = []
const note = (ok, msg) => { if (!ok) fail.push(msg); console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`) }

console.log('\n=== 1. geometry ===')
console.log('PA at', site.PLACES.pa, 'tree at', site.PLACES.tree, 'floor at', site.PLACES.danceFloor)
console.log('PA axis', site.PA_AXIS, 'absorbers', site.absorberCount())
console.log('water emitters', site.waterPoints().length,
  '(channel', site.waterPoints().filter((p) => p.kind === 'channel').length, ')')
note(
  Math.hypot(site.PLACES.pa.x - site.PLACES.tree.x, site.PLACES.pa.z - site.PLACES.tree.z) < 80,
  `PA is within 80 m of the tree (is ${Math.hypot(site.PLACES.pa.x - site.PLACES.tree.x, site.PLACES.pa.z - site.PLACES.tree.z).toFixed(1)} m)`,
)
note(site.waterPoints().length > 20 && site.waterPoints().length < 400, 'water emitter count is sane')

console.log('\n=== 2. distance model is monotonic ===')
{
  let worstGain = 0
  let worstCut = 0
  for (const id of ALL_SOURCE_IDS) {
    const d = SOURCES[id]
    if (d.global) continue
    let prevG = Infinity
    let prevC = Infinity
    for (let dist = 0; dist <= d.far + 20; dist += 0.25) {
      const g = spatial.attenuation(dist, d.near, d.far)
      const c = spatial.distanceCutoffHz(dist, d.far, { bassOnlyBeyond: d.bassOnlyBeyond, bassHz: d.bassHz })
      if (!Number.isFinite(g) || g < 0 || g > 1) fail.push(`${id} gain ${g} at ${dist}`)
      if (!Number.isFinite(c) || c < 60 || c > 20000) fail.push(`${id} cutoff ${c} at ${dist}`)
      if (g > prevG + 1e-12) worstGain = Math.max(worstGain, g - prevG)
      if (c > prevC + 1e-9) worstCut = Math.max(worstCut, c - prevC)
      prevG = g
      prevC = c
    }
  }
  note(worstGain === 0, `gain never rises with distance (worst rise ${worstGain})`)
  note(worstCut === 0, `cutoff never rises with distance (worst rise ${worstCut.toFixed(6)} Hz)`)
  const dj = SOURCES.dj_stage
  for (const dist of [0, 18, 30, 45, 60, 100, 150, 200, 259]) {
    console.log(
      `  dj @${String(dist).padStart(3)} m  gain ${spatial.attenuation(dist, dj.near, dj.far).toFixed(4)}` +
      `  cutoff ${Math.round(spatial.distanceCutoffHz(dist, dj.far, { bassOnlyBeyond: dj.bassOnlyBeyond, bassHz: dj.bassHz }))} Hz`,
    )
  }
}

console.log('\n=== 3. occlusion field ===')
{
  let bad = 0
  let max = 0
  for (let x = -140; x <= 140; x += 2) {
    for (let z = -230; z <= 120; z += 2) {
      const v = site.occlusionBetween(x, z, site.PLACES.pa.x, site.PLACES.pa.z)
      if (!Number.isFinite(v) || v < 0 || v > 1) bad++
      max = Math.max(max, v)
      const db = spatial.occlusionDb(v)
      if (!Number.isFinite(db) || db > 0 || db < -10.0001) bad++
    }
  }
  note(bad === 0, `occlusion in [0,1] and dB in [-10,0] over 25,000 points (max blocked ${max.toFixed(3)})`)
  // Directly behind the trunk from the PA: the tree is at x -22, the PA at -74.
  const behindTree = site.occlusionBetween(20, -91, site.PLACES.pa.x, site.PLACES.pa.z)
  const openGround = site.occlusionBetween(20, -40, site.PLACES.pa.x, site.PLACES.pa.z)
  console.log(`  behind the tree ${behindTree.toFixed(3)} (${spatial.occlusionDb(behindTree).toFixed(1)} dB), ` +
    `clear of it ${openGround.toFixed(3)}`)
  note(behindTree > 0.5 && openGround < 0.05, 'the tree occludes the PA from directly behind it, and not beside it')
}

console.log('\n=== 4. surfaces ===')
{
  const seen = new Map()
  for (let x = -120; x <= 160; x += 1) {
    for (let z = -220; z <= 260; z += 1) {
      const s = site.surfaceAt(x, z)
      if (!FOOTSTEP_BY_SURFACE[s]) { fail.push(`bad surface ${s}`); continue }
      seen.set(s, (seen.get(s) ?? 0) + 1)
    }
  }
  console.log('  ', [...seen].map(([k, v]) => `${k}:${v}`).join('  '))
  note(seen.size >= 4, `at least four surfaces are reachable (${seen.size})`)
  note(site.surfaceAt(46, -186) === 'bridge', 'the bridge deck is the bridge surface')
  note(site.surfaceAt(46, 0) === 'stone', 'the promenade is paving')
  note(site.surfaceAt(site.PLACES.tree.x, site.PLACES.tree.z) === 'grass', 'the ground under the tree is grass')
}

console.log('\n=== 5. zone bed level ===')
{
  let bad = 0
  let min = Infinity
  let max = -Infinity
  for (let x = -200; x <= 200; x += 3) {
    for (let z = -260; z <= 300; z += 3) {
      const w = zones.zoneWeights(x, z)
      const sum = Object.values(w).reduce((a, b) => a + b, 0)
      if (Math.abs(sum - 1) > 1e-9) bad++
      const level = zones.bedLevelAt(x, z)
      if (!Number.isFinite(level)) bad++
      min = Math.min(min, level)
      max = Math.max(max, level)
    }
  }
  note(bad === 0, 'zone weights always sum to exactly 1 and the bed level is finite')
  console.log(`  bed level ranges ${min.toFixed(3)} .. ${max.toFixed(3)}`)
  note(min > 0.3 && max < 1.3, 'bed level stays inside its intended band')
}

console.log('\n=== 6. synthesised buffers ===')
{
  const engine0 = new AudioEngine()
  await engine0.unlock()
  const c = ctx
  let bad = 0
  let bytes = 0
  const ids = ['sea_wash', 'crowd_murmur', 'bell', 'firework_boom', 'breeze', 'canopy', 'water_lap',
    'step_grass', 'step_stone', 'step_sand', 'step_tar', 'step_wood', 'step_bridge']
  for (const id of ids) {
    const variants = placeholderVariants(id)
    let peak = 0
    for (let v = 0; v < variants; v++) {
      const buf = renderPlaceholder(c, id, v)
      bytes += buf.length * buf.numberOfChannels * 4
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const data = buf.getChannelData(ch)
        for (let i = 0; i < data.length; i++) {
          const s = data[i]
          if (!Number.isFinite(s)) { bad++; break }
          if (Math.abs(s) > 1) { bad++; break }
          if (Math.abs(s) > peak) peak = Math.abs(s)
        }
      }
    }
    console.log(`  ${id.padEnd(14)} ${variants} variant(s)  peak ${peak.toFixed(3)}`)
    if (peak < 0.2) fail.push(`${id} rendered nearly silent (peak ${peak})`)
  }
  note(bad === 0, 'every rendered sample is finite and inside [-1, 1]')
  console.log(`  total PCM held: ${(bytes / 1048576).toFixed(2)} MiB`)
  note(bytes < 48 * 1048576, 'synthesised PCM stays under 48 MiB')
  await engine0.dispose()
}

console.log('\n=== 7. silent sources, declared honestly ===')
{
  const silent = ALL_SOURCE_IDS.filter(isSilentSource)
  const audible = ALL_SOURCE_IDS.filter((id) => !isSilentSource(id))
  console.log(`  audible ${audible.length}/${ALL_SOURCE_IDS.length}:`, audible.join(', '))
  console.log(`  SILENT  ${silent.length}/${ALL_SOURCE_IDS.length}:`, silent.join(', '))
  for (const id of silent) {
    if (!/SILENT/.test(SOURCES[id].note)) fail.push(`${id} is silent but its note does not say so`)
  }
  note(true, 'silent sources all declare themselves in their note')
}

/* --------------------------------------------- the long walk and sprint --- */

console.log('\n=== 8. an hour of sprinting ===')
{
  nodesCreated = 0
  nodesConnected = 0
  paramWrites.total = 0
  paramWrites.bad.length = 0

  const engine = new AudioEngine()
  await engine.unlock()
  const c = ctx
  engine.setOcclusionProbe(site.occlusionBetween)
  engine.prewarmNow(ALL_SOURCE_IDS)

  const feet = createFootsteps(engine)
  const music = createDjMusic(engine)

  // A loop that crosses the whole site: the dance floor, under the tree, the
  // park, the promenade, over the bridge and back.
  const route = [
    [-60, -91], [-22, -91], [20, -88], [40, -60], [46, 0], [46, -120],
    [46, -186], [46, -210], [60, -140], [70, 40], [40, 120], [-40, 40], [-60, -91],
  ]
  const SPRINT = 5.4
  const dt = 1 / 60
  let leg = 0
  let along = 0
  let simulated = 0
  let nowMs = 0
  const samples = []
  const emitters = []
  const water = site.waterPoints()
  let steps = 0

  const HOURS = 1
  const frames = Math.round((HOURS * 3600) / dt)
  const plateau = []

  for (let f = 0; f < frames; f++) {
    const a = route[leg]
    const b = route[(leg + 1) % route.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    along += SPRINT * dt
    if (along >= len) { along -= len; leg = (leg + 1) % route.length }
    const t = along / len
    const x = a[0] + (b[0] - a[0]) * t
    const z = a[1] + (b[1] - a[1]) * t
    const heading = Math.atan2(-(b[0] - a[0]) / len, -(b[1] - a[1]) / len)
    const pose = { x, z, heading, speed: SPRINT }

    simulated += dt
    nowMs += dt * 1000
    c.advance(dt)

    engine.setListener({ x, z, yaw: heading, vx: -Math.sin(heading) * SPRINT, vz: -Math.cos(heading) * SPRINT })
    steps += feet.update(dt, pose, site.surfaceAt)
    music.update(nowMs, { x, z, yaw: heading, vx: 0, vz: 0 }, 0.8, site.occlusionBetween(x, z, site.PLACES.pa.x, site.PLACES.pa.z))

    // Rebuild the emitter list on the same 45 ms cadence the hook uses.
    if (f % 3 === 0) {
      emitters.length = 0
      emitters.push({ key: 'bed', sourceId: 'bed_open', x, z, gain: zones.bedLevelAt(x, z), global: true })
      emitters.push({ key: 'canopy', sourceId: 'rain_tree_bells', x: site.PLACES.tree.x, z: site.PLACES.tree.z, gain: 0.75 })
      const near = []
      for (let i = 0; i < water.length; i++) {
        const p = water[i]
        const d = Math.hypot(p.x - x, p.z - z)
        if (d < 110) near.push({ i, d })
      }
      near.sort((p, q) => p.d - q.d)
      for (const n of near.slice(0, 10)) {
        const p = water[n.i]
        emitters.push({ key: `water:${n.i}`, sourceId: p.kind === 'channel' ? 'water_lap' : 'sea_waves', x: p.x, z: p.z })
      }
      for (let i = 0; i < 4; i++) {
        emitters.push({ key: `floor:${i}`, sourceId: 'crowd_murmur', x: site.PLACES.danceFloor.x + i * 3, z: site.PLACES.danceFloor.z + i * 2, gain: 1 })
      }
      engine.setEmitters(emitters)
    }
    engine.update(nowMs)

    if (f % Math.round(300 / dt) === 0 && f > 0) {
      const st = engine.stats()
      plateau.push({ minute: Math.round(simulated / 60), live: st.nodesLive, created: st.nodesCreated, voices: st.loopVoices, oneShots: st.oneShots, musicLive: music.stats().nodesLive })
    }
    if (f % 997 === 0) {
      const st = engine.stats()
      samples.push(st.nodesLive + music.stats().nodesLive)
    }
  }

  const st = engine.stats()
  const ms = music.stats()
  console.log('  minute-by-minute (every 5 min):')
  for (const p of plateau) {
    console.log(`    t+${String(p.minute).padStart(2)}m  engine nodes live ${String(p.live).padStart(3)}  created ${String(p.created).padStart(7)}  loop voices ${p.voices}  one-shots ${p.oneShots}  PA nodes live ${p.musicLive}`)
  }
  console.log(`  simulated ${(simulated / 60).toFixed(1)} min of continuous sprinting`)
  console.log(`  footsteps fired: ${steps}  (${(steps / simulated).toFixed(2)} per second, ${feet.stats().dropped} dropped)`)
  console.log(`  PA notes scheduled: ${ms.notes}`)
  console.log(`  engine nodes: ${st.nodesCreated} created, ${st.nodesLive} live at the end`)
  console.log(`  PA nodes: ${ms.nodesLive} live at the end`)
  console.log(`  mock accounting: ${nodesCreated} created, ${nodesConnected} still connected`)
  console.log(`  peak combined live nodes over the run: ${Math.max(...samples)}`)
  console.log(`  AudioParam writes: ${paramWrites.total}, non-finite/out-of-range: ${paramWrites.bad.length}`)
  if (paramWrites.bad.length) console.log('   first few:', paramWrites.bad.slice(0, 5))

  note(paramWrites.bad.length === 0, 'no NaN, no infinity and nothing out of range in any AudioParam write')
  note(Math.max(...samples) < 220, `live node count stays bounded (peak ${Math.max(...samples)})`)
  note(
    plateau.length > 2 && plateau[plateau.length - 1].live <= plateau[1].live + 24,
    `node count plateaus rather than climbing (5 min: ${plateau[1]?.live}, end: ${plateau[plateau.length - 1]?.live})`,
  )
  note(st.loopVoices <= engine.maxVoices, `loop voices within budget (${st.loopVoices} <= ${engine.maxVoices})`)
  note(Math.abs(steps / simulated - 4.2) < 1.2, `sprint cadence is ${(steps / simulated).toFixed(2)} steps/s (a real sprint is ~4)`)
  await engine.dispose()
  note(engine.stats().nodesLive === 0, `dispose clears the engine's node ledger (now ${engine.stats().nodesLive} live; the ${nodesConnected} mock nodes left are the closed context's own)`)
}

console.log('\n=== 9. cadence follows speed ===')
{
  const engine = new AudioEngine()
  await engine.unlock()
  engine.prewarmNow(['footstep_grass'])
  const feet = createFootsteps(engine)
  const dt = 1 / 60
  const rows = []
  for (const speed of [0.4, 0.8, 1.4, 2.2, 3.2, 4.2, 5.4]) {
    let fired = 0
    let travelled = 0
    for (let i = 0; i < 60 * 30; i++) {
      ctx.advance(dt)
      travelled += speed * dt
      engine.setListener({ x: travelled, z: 0, yaw: 0, vx: 0, vz: 0 })
      fired += feet.update(dt, { x: travelled, z: 0, heading: 0, speed }, () => 'grass')
    }
    rows.push({ speed, perSec: fired / 30, metresPerStep: travelled / fired })
  }
  for (const r of rows) {
    console.log(`  ${r.speed.toFixed(1)} m/s -> ${r.perSec.toFixed(2)} steps/s, ${r.metresPerStep.toFixed(2)} m per step`)
  }
  let monotonic = true
  for (let i = 1; i < rows.length; i++) if (rows[i].perSec < rows[i - 1].perSec - 1e-6) monotonic = false
  note(monotonic, 'step rate rises monotonically with speed')
  // The stride curve belongs to world/avatar/body/gait.ts and is retuned
  // there; the contract this test enforces is that the audio's metres-per-step
  // IS that curve, not a number of its own.
  const gait = await jiti.import('./src/world/avatar/body/gait.ts')
  const worst = Math.max(...rows.map((r) => Math.abs(r.metresPerStep / gait.strideLengthFor(r.speed) - 1)))
  for (const r of rows) {
    console.log(`     at ${r.speed} m/s the renderer's stride is ${gait.strideLengthFor(r.speed).toFixed(2)} m`)
  }
  note(worst < 0.06, `metres per step matches the renderer's own stride curve within ${(worst * 100).toFixed(1)}%`)
  // Standing still must fire at most the one settling step, then nothing.
  let idleSteps = 0
  for (let i = 0; i < 60 * 60; i++) { ctx.advance(dt); idleSteps += feet.update(dt, { x: 0, z: 0, heading: 0, speed: 0 }, () => 'grass') }
  console.log(`  one minute standing still fired ${idleSteps} step(s)`)
  note(idleSteps <= 1, 'a standing avatar takes at most one settling step and then is silent')
  await engine.dispose()
}

console.log('\n=== 10. the PA across the world ===')
{
  nodesCreated = 0; nodesConnected = 0; paramWrites.bad.length = 0
  const engine = new AudioEngine()
  await engine.unlock()
  engine.setOcclusionProbe(site.occlusionBetween)
  const music = createDjMusic(engine)
  const pa = site.PLACES.pa
  const rows = []
  let mt = 0
  // Walk a straight line east from the decks, across the floor, past the
  // tree, over the ground, down the promenade and out over the water.
  for (const x of [-70, -58, -40, -22, 0, 46, 100, 200, 300]) {
    const z = -91
    const listener = { x, z, yaw: Math.PI / 2, vx: 0, vz: 0 }
    for (let i = 0; i < 40; i++) { ctx.advance(1 / 60); music.update(mt += 16, listener, 0.8, site.occlusionBetween(x, z, pa.x, pa.z)) }
    const s = music.stats()
    rows.push({ x, dist: Math.hypot(x - pa.x, z - pa.z), level: s.level, cutoff: s.cutoffHz, nodes: s.nodesLive })
  }
  for (const r of rows) {
    console.log(`  x=${String(r.x).padStart(4)}  ${r.dist.toFixed(0).padStart(3)} m from the decks  level ${r.level.toFixed(4)}  cutoff ${Math.round(r.cutoff)} Hz  nodes ${r.nodes}`)
  }
  let mono = true
  for (let i = 2; i < rows.length; i++) if (rows[i].level > rows[i - 1].level + 1e-6) mono = false
  note(mono, 'the PA gets quieter as you walk away from it, all the way out')
  const onFloor = rows.find((r) => r.x === -58)
  const acrossGround = rows.find((r) => r.x === 0)
  const acrossWater = rows.find((r) => r.x === 100)
  note(onFloor.cutoff > 10000, `the PA is full-range on the dance floor (${Math.round(onFloor.cutoff)} Hz)`)
  note(acrossGround.cutoff < 2500, `by 74 m it is down to the bottom octaves (${Math.round(acrossGround.cutoff)} Hz)`)
  note(acrossWater.cutoff < 800, `and across the water it is the kick and little else (${Math.round(acrossWater.cutoff)} Hz)`)
  note(paramWrites.bad.length === 0, 'the PA chain writes no NaN')
  // Behind the stacks.
  const front = { x: -40, z: -91, yaw: 0, vx: 0, vz: 0 }
  const back = { x: -110, z: -91, yaw: 0, vx: 0, vz: 0 }
  for (let i = 0; i < 40; i++) { ctx.advance(1 / 60); music.update(mt += 16, front, 0.8, 0) }
  const frontStats = { ...music.stats() }
  for (let i = 0; i < 40; i++) { ctx.advance(1 / 60); music.update(mt += 16, back, 0.8, 0) }
  const backStats = { ...music.stats() }
  console.log(`  34 m in front: level ${frontStats.level.toFixed(4)} cutoff ${Math.round(frontStats.cutoffHz)} Hz`)
  console.log(`  35 m behind:   level ${backStats.level.toFixed(4)} cutoff ${Math.round(backStats.cutoffHz)} Hz`)
  note(backStats.level < frontStats.level * 0.75, 'the stacks throw forward: behind them is quieter at the same distance')
  note(backStats.cutoffHz < frontStats.cutoffHz * 0.6, 'and duller')
  await engine.dispose()
}

console.log('\n=== 11. mix, mute and the slider floor ===')
{
  const engine = new AudioEngine()
  await engine.unlock()
  engine.prewarmNow(['bed_open'])
  engine.setEmitters([{ key: 'bed', sourceId: 'bed_open', x: 0, z: 0, gain: 1, global: true }])
  let bad = 0
  for (const muted of [false, true, false]) {
    engine.setMuted(muted)
    for (const v of [0, 0.25, 0.5, 0.75, 1]) {
      engine.setVolume('music', v)
      engine.setVolume('ambience', v)
      engine.setVolume('voice', v)
      for (let i = 0; i < 20; i++) { ctx.advance(0.05); engine.update(i * 50 + 1000) }
      const bus = engine.busNode('ambience')
      if (!Number.isFinite(bus.gain.value) || bus.gain.value < 0 || bus.gain.value > 1) bad++
      if (muted && bus.gain.value !== 0) bad++
    }
  }
  note(bad === 0 && paramWrites.bad.length === 0, 'bus gains stay in [0,1] and mute really is zero')
  await engine.dispose()
}

console.log('\n' + (fail.length === 0 ? `ALL CHECKS PASSED` : `${fail.length} FAILURES:\n` + fail.map((f) => ' - ' + f).join('\n')))
process.exit(fail.length === 0 ? 0 : 1)
