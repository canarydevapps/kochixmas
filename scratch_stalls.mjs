import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const S = await jiti.import('./src/world/shops/stallLayout.ts')
const PK = await jiti.import('./src/world/veli/park/index.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const AFTER = await jiti.import('./src/world/crowd/behaviours.ts')
const BEFORE = await jiti.import('./src/world/crowd/behavioursNoStalls.ts')
const DT = 1 / 60
const keep = S.stallSites(['veli']).map(S.stallKeepOut)
const ds = keep.map(k => Math.hypot(k.x - PK.TREE.x, k.z - PK.TREE.z)).sort((a, b) => a - b)
console.log(`FRAME CHECK  park tree (${PK.TREE.x}, ${PK.TREE.z}) === shops tree (${S.VELI_TREE_CENTRE.x}, ${S.VELI_TREE_CENTRE.z}): ${PK.TREE.x === S.VELI_TREE_CENTRE.x && PK.TREE.z === S.VELI_TREE_CENTRE.z}`)
console.log(`${keep.length} pitches, ${ds[0].toFixed(1)}-${ds[ds.length - 1].toFixed(1)} m from the trunk, radii ${Math.min(...keep.map(k => k.radius)).toFixed(2)}-${Math.max(...keep.map(k => k.radius)).toFixed(2)} m`)
console.log(`crowd canopy band is ${(PK.TREE.trunkKeepOut + 1.6).toFixed(1)}-${(PK.TREE.halfSpread + 7).toFixed(1)} m, so the bazaar is inside it\n`)

// Production frame: agents in world metres, stalls in survey metres.
const OFF = [-22 - PK.TREE.x, -91 - PK.TREE.z]
function inStalls(w) {
  const zones = new Map(); let deepest = 0, deepestZone = ''
  const hit = new Set()
  for (let i = 0; i < w.agents.length; i++) {
    const a = w.agents[i]
    const lx = a.x - w.offsetX, lz = a.z - w.offsetZ
    for (const k of keep) {
      const over = k.radius - Math.hypot(lx - k.x, lz - k.z)
      if (over > 0) {
        const zone = w.groups[a.group].zone
        zones.set(zone, (zones.get(zone) ?? 0) + 1); hit.add(i)
        if (over > deepest) { deepest = over; deepestZone = zone }
      }
    }
  }
  return { n: hit.size, zones: Object.fromEntries(zones), deepest, deepestZone }
}
function run(mod, seed, minutes, wade) {
  const w = mod.createCrowd({ count: 880, centerX: -22, centerZ: -91, seed })
  w.phase = 0.55; w.density = 1; w.night = 1
  const atBuild = inStalls(w)
  let worst = atBuild.n, worstDeep = atBuild.deepest
  for (let f = 0; f < 60 * 60 * minutes; f++) {
    if (wade) {
      const t = f / 60
      const ang = t * 0.12
      const r = 10 + 26 * (0.5 + 0.5 * Math.sin(t * 0.21))
      PL.setCrowdPlayer(PK.TREE.x + OFF[0] + Math.cos(ang) * r, PK.TREE.z + OFF[1] + Math.sin(ang) * r, ang, 1.4)
    } else PL.clearCrowdPlayer()
    PL.updatePlayerPresence(w.player, null, DT); mod.stepCrowd(w, DT)
    if (f % 30 === 0) { const s = inStalls(w); if (s.n > worst) worst = s.n; if (s.deepest > worstDeep) worstDeep = s.deepest }
  }
  return { atBuild, worst, worstDeep, canopy: w.groups.filter(g => g.zone === 'canopy').length }
}
console.log('people standing inside a stall frame, production frame, 880 agents')
console.log('seed      before(build/worst)   after(build/worst)   deepest before')
for (const seed of [8311, 1, 2, 7, 42, 999, 20261231, 3112]) {
  const b = run(BEFORE, seed, 1, false)
  const a = run(AFTER, seed, 1, false)
  console.log(`${String(seed).padEnd(10)}${String(b.atBuild.n).padStart(5)} / ${String(b.worst).padEnd(13)}${String(a.atBuild.n).padStart(5)} / ${String(a.worst).padEnd(13)} ${b.worstDeep.toFixed(2)} m ${b.atBuild.deepestZone} ${JSON.stringify(b.atBuild.zones)}`)
}
console.log('\nwith a player wading through the bazaar for two minutes (seed 8311):')
const bw = run(BEFORE, 8311, 2, true)
const aw = run(AFTER, 8311, 2, true)
console.log(`  before: worst ${bw.worst}, deepest ${bw.worstDeep.toFixed(2)} m`)
console.log(`  after:  worst ${aw.worst}, deepest ${aw.worstDeep.toFixed(2)} m`)
const t0 = performance.now(); for (let i = 0; i < 5; i++) AFTER.createCrowd({ count: 880, centerX: -22, centerZ: -91, seed: 100 + i })
console.log(`\ncreateCrowd with the keep-out: ${((performance.now() - t0) / 5).toFixed(0)} ms`)
