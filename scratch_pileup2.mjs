import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const P = await jiti.import('./src/world/crowd/promenade.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const DT = 1 / 60
const path = P.promenadePath(), win = P.promenadeFlowWindow(path), smp = P.createPromenadeSample()
const w = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 }); w.phase = 0.55; w.density = 1; w.night = 1
for (let f = 0; f < 1800; f++) { PL.clearCrowdPlayer(); PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT) }
const U = 1.7
P.samplePromenade(path, 330, smp)
const px = smp.x + smp.nx * U, pz = smp.z + smp.nz * U

// Every group that comes within nine metres of the player while it is in its
// lane, and the slowest it ever got while doing so, as a fraction of its own
// comfortable pace.
const seen = new Map()
let peakNear = 0, peakYield = 0, arrivals = 0
const prevT = new Map()
for (let f = 0; f < 60 * 180; f++) {
  PL.setCrowdPlayer(px, pz, Math.PI, 0); PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT)
  if (w.nearPlayer.length > peakNear) peakNear = w.nearPlayer.length
  if (w.playerYielding > peakYield) peakYield = w.playerYielding
  if (f % 6) continue
  for (const gi of w.promenadeGroups) {
    const g = w.groups[gi]
    let to = (330 - g.laneT) * g.laneDir
    if (to < 0) to += win.span
    const prev = prevT.get(gi); prevT.set(gi, g.laneT)
    if (to > 9 || prev === undefined) continue
    let moved = Math.abs(g.laneT - prev); if (moved > 50) continue
    const pace = moved / (6 * DT)
    const frac = pace / g.speed
    const rec = seen.get(gi)
    if (!rec) { arrivals++; seen.set(gi, { n: g.members.length, min: frac, block: g.flowBlock }) }
    else { if (frac < rec.min) rec.min = frac; if (g.flowBlock > rec.block) rec.block = g.flowBlock }
  }
}
const rows = [...seen.entries()].map(([gi, r]) => ({ gi, ...r })).sort((a, b) => a.min - b.min)
console.log(`180 s with the player planted in the northbound lane at u=${U}`)
console.log(`groups that reached nine metres of them: ${arrivals}`)
console.log(`peak people inside notice: ${peakNear}   peak giving way: ${peakYield}`)
let stopped = 0, crawled = 0, slowed = 0
for (const r of rows) { if (r.min < 0.05) stopped++; if (r.min < 0.35) crawled++; if (r.min < 0.75) slowed++ }
console.log(`of those: ${stopped} came to a stop, ${crawled} dropped below a third of their pace, ${slowed} below three quarters`)
console.log('slowest eight (fraction of own pace, seconds held up):')
for (const r of rows.slice(0, 8)) console.log(`   group${r.gi} of ${r.n}: ${(r.min * 100).toFixed(0)}% of pace, held ${r.block.toFixed(1)} s`)
// and the stream recovers
for (let f = 0; f < 60 * 25; f++) { PL.clearCrowdPlayer(); PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT) }
let offLane = 0, slowAfter = 0
for (const gi of w.promenadeGroups) {
  const g = w.groups[gi]
  if (Math.abs(g.flowU - g.flowHome) > 0.05) offLane++
  if (g.flowBlock > 0.01) slowAfter++
}
console.log(`25 s after they leave: ${offLane} groups still off their lane, ${slowAfter} still counting patience`)
