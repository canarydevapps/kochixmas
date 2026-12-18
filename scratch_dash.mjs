import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const DT = 1 / 60
for (const seed of [8311, 1, 42, 999, 3112]) {
  const w = B.createCrowd({ count: 880, centerX: -22, centerZ: -91, seed })
  w.phase = 0.55; w.density = 1; w.night = 1
  let maxR = 0, dashers = 0, maxSpeed = 0
  for (const a of w.agents) if (a.dashRadius > 0) { dashers++; if (a.dashRadius > maxR) maxR = a.dashRadius; const v = Math.abs(a.dashRate) * a.dashRadius; if (v > maxSpeed) maxSpeed = v }
  // worst within-group pair over three minutes, carried children excluded
  let worst = Infinity, wz = '', wdash = false
  for (let f = 0; f < 60 * 180; f++) {
    PL.clearCrowdPlayer(); PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT)
    for (const g of w.groups) {
      for (let a = 0; a < g.members.length; a++) for (let b = a + 1; b < g.members.length; b++) {
        const A = w.agents[g.members[a]], C = w.agents[g.members[b]]
        if (!A.visible || !C.visible || A.rideOf >= 0 || C.rideOf >= 0) continue
        const d = Math.hypot(A.x - C.x, A.z - C.z)
        if (d < worst) { worst = d; wz = g.zone; wdash = A.dashRadius > 0 || C.dashRadius > 0 }
      }
    }
  }
  console.log(`seed ${String(seed).padEnd(9)} ${dashers} runners, widest circuit ${maxR.toFixed(2)} m (bound ${4.4}), fastest ${maxSpeed.toFixed(2)} m/s, worst same-group pair ${worst.toFixed(4)} m in ${wz}${wdash ? ' (a runner)' : ''}`)
  if (maxR > 4.4) console.log('  !! circuit exceeded the placement bound')
}
