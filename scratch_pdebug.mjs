import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const P = await jiti.import('./src/world/crowd/promenade.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const DT = 1 / 60
const path = P.promenadePath(), smp = P.createPromenadeSample()
const w = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 }); w.phase = 0.55; w.density = 1; w.night = 1
for (let f = 0; f < 1800; f++) { PL.clearCrowdPlayer(); PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT) }
P.samplePromenade(path, 330, smp)
const U = 1.7
const px = smp.x + smp.nx * U, pz = smp.z + smp.nz * U
let minEver = Infinity, minAt = -1, yieldEver = 0, nearEver = 0
const hist = []
for (let f = 0; f < 60 * 180; f++) {
  PL.setCrowdPlayer(px, pz, Math.PI, 0); PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT)
  if (w.playerYielding > yieldEver) yieldEver = w.playerYielding
  if (w.nearPlayer.length > nearEver) nearEver = w.nearPlayer.length
  let md = Infinity, mi = -1
  for (let i = 0; i < w.agents.length; i++) {
    const a = w.agents[i]; if (!a.visible) continue
    const d = Math.hypot(a.x - px, a.z - pz); if (d < md) { md = d; mi = i }
  }
  if (md < minEver) { minEver = md; minAt = f }
  if (f % 600 === 0) hist.push(`f=${f} min=${md.toFixed(2)} zone=${w.groups[w.agents[mi].group].zone} near=${w.nearPlayer.length} yield=${w.playerYielding}`)
}
console.log(hist.join('\n'))
console.log(`closest any agent ever got: ${minEver.toFixed(4)} m at f=${minAt}`)
console.log(`peak giving way ${yieldEver}, peak inside notice ${nearEver}`)
