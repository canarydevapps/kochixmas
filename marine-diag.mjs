import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)
const water = await jiti.import('./src/world/marine/water/waterSurface.ts')
const datum = await jiti.import('./src/world/marine/water/datum.ts')
const sailing = await jiti.import('./src/world/marine/boats/sailing.ts')
const comp = await jiti.import('./src/world/marine/composition.ts')
const shape = [comp.OPEN_WATER, comp.CHANNEL]
datum.publishWaterDatum({ level: -2.4, amplitude: water.waterAmplitudeFor(1), timeOffset: 0, shoreDamp: 3, shape })
const prepared = sailing.prepareLanes(comp.BOAT_LANES)
const resolved = sailing.resolveLanes(prepared.lanes, [9, 13, 13])
const fleet = sailing.createFleet(resolved.lanes, 14, 20261231, resolved.laneHalfWidth)
const dt = 1 / 60
const stall = fleet.boats.map(() => ({ run: 0, worst: 0, atX: 0, atZ: 0, atT: 0, partner: -1, nearest: 0 }))
let worstPair = { gap: Infinity }
for (let s = 0; s < Math.round(1200 / dt); s++) {
  sailing.stepFleet(fleet, dt, datum.surfaceHeightAt)
  if (s % 7) continue
  const t = s * dt
  fleet.boats.forEach((b, i) => {
    if (b.speed < 0.08) {
      stall[i].run += dt * 7
      if (stall[i].run > stall[i].worst) {
        stall[i].worst = stall[i].run
        stall[i].atX = b.x; stall[i].atZ = b.z; stall[i].atT = t
        let near = Infinity, who = -1
        for (const o of fleet.boats) {
          if (o === b) continue
          const d = Math.hypot(o.x - b.x, o.z - b.z)
          if (d < near) { near = d; who = o.index }
        }
        stall[i].partner = who
        stall[i].nearest = near
      }
    } else stall[i].run = 0
  })
  for (let a = 0; a < 14; a++) for (let b = a + 1; b < 14; b++) {
    const p = fleet.boats[a], q = fleet.boats[b]
    const d = Math.hypot(p.x - q.x, p.z - q.z)
    if (d < worstPair.gap) worstPair = { gap: +d.toFixed(2), a: p.index, b: q.index, t: +t.toFixed(0), la: p.lane, lb: q.lane, ax: +p.x.toFixed(1), az: +p.z.toFixed(1), bx: +q.x.toFixed(1), bz: +q.z.toFixed(1), pa: +p.progress.toFixed(0), pb: +q.progress.toFixed(0) }
  }
}
console.log('worst pair', JSON.stringify(worstPair))
console.log('\nidx lane worstStall    at t        x        z  nearest  dist')
stall.forEach((s, i) => {
  if (s.worst < 5) return
  console.log(`${String(i).padStart(3)} ${String(fleet.boats[i].lane).padStart(4)} ${s.worst.toFixed(1).padStart(10)} ${s.atT.toFixed(0).padStart(7)} ${s.atX.toFixed(1).padStart(8)} ${s.atZ.toFixed(1).padStart(8)} ${String(s.partner).padStart(8)} ${s.nearest.toFixed(1).padStart(5)}`)
})
