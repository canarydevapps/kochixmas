import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const DT = 1 / 60
const w = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 }); w.phase = 0.55; w.density = 1; w.night = 1
let worst = Infinity, wi = -1, wj = -1, wf = -1
for (let f = 0; f < 60 * 180; f++) {
  PL.clearCrowdPlayer(); PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT)
  for (const g of w.groups) {
    if (g.zone !== 'lawn') continue
    for (let a = 0; a < g.members.length; a++) for (let b = a + 1; b < g.members.length; b++) {
      const A = w.agents[g.members[a]], C = w.agents[g.members[b]]
      if (!A.visible || !C.visible || A.rideOf >= 0 || C.rideOf >= 0) continue
      const d = Math.hypot(A.x - C.x, A.z - C.z)
      if (d < worst) { worst = d; wi = g.members[a]; wj = g.members[b]; wf = f }
    }
  }
}
const A = w.agents[wi], C = w.agents[wj], g = w.groups[A.group]
console.log(`worst lawn pair ${worst.toFixed(4)} m at f=${wf} (t=${(wf / 60).toFixed(1)} s)`)
console.log(`group ${A.group}: size ${g.members.length} state ${g.state} behaviour ${g.behaviour ?? '-'} dashRadius a=${A.dashRadius} b=${C.dashRadius}`)
console.log(`  A slot (${A.slotX.toFixed(2)}, ${A.slotZ.toFixed(2)}) base (${A.baseSlotX.toFixed(2)}, ${A.baseSlotZ.toFixed(2)}) beh ${A.behaviour} carried ${A.rideOf}`)
console.log(`  B slot (${C.slotX.toFixed(2)}, ${C.slotZ.toFixed(2)}) base (${C.baseSlotX.toFixed(2)}, ${C.baseSlotZ.toFixed(2)}) beh ${C.behaviour} carried ${C.rideOf}`)
console.log(`  slot separation: ${Math.hypot(A.slotX - C.slotX, A.slotZ - C.slotZ).toFixed(3)} m   base separation: ${Math.hypot(A.baseSlotX - C.baseSlotX, A.baseSlotZ - C.baseSlotZ).toFixed(3)} m`)
// replay the window around wf
const w2 = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 }); w2.phase = 0.55; w2.density = 1; w2.night = 1
for (let f = 0; f < 60 * 180; f++) {
  PL.clearCrowdPlayer(); PL.updatePlayerPresence(w2.player, null, DT); B.stepCrowd(w2, DT)
  if (f >= wf - 90 && f <= wf + 90 && f % 15 === 0) {
    const A2 = w2.agents[wi], C2 = w2.agents[wj], g2 = w2.groups[A2.group]
    console.log(`  f=${f} d=${Math.hypot(A2.x - C2.x, A2.z - C2.z).toFixed(3)} state=${g2.state} beh=${g2.behaviour ?? '-'} slotd=${Math.hypot(A2.slotX - C2.slotX, A2.slotZ - C2.slotZ).toFixed(2)}`)
  }
}
