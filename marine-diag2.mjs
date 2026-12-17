import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)
const water = await jiti.import('./src/world/marine/water/waterSurface.ts')
const datum = await jiti.import('./src/world/marine/water/datum.ts')
const sailing = await jiti.import('./src/world/marine/boats/sailing.ts')
const comp = await jiti.import('./src/world/marine/composition.ts')
datum.publishWaterDatum({ level: -2.4, amplitude: water.waterAmplitudeFor(1), timeOffset: 0, shoreDamp: 3, shape: [comp.OPEN_WATER, comp.CHANNEL] })
const prepared = sailing.prepareLanes(comp.BOAT_LANES)
const resolved = sailing.resolveLanes(prepared.lanes, [9, 13, 13])
const fleet = sailing.createFleet(resolved.lanes, 14, 20261231, resolved.laneHalfWidth)
const dt = 1 / 60
const b5 = fleet.boats[5]
console.log('b5 offset', b5.offset, 'cruise', b5.cruise.toFixed(2), 'lane', b5.lane, 'half', resolved.laneHalfWidth[b5.lane])
let last = -1
for (let s = 0; s < Math.round(1200 / dt); s++) {
  sailing.stepFleet(fleet, dt, datum.surfaceHeightAt)
  const t = s * dt
  if (t - last < 20) continue
  last = t
  console.log(`t=${t.toFixed(0).padStart(4)} b5 p=${b5.progress.toFixed(1).padStart(7)} x=${b5.x.toFixed(1).padStart(7)} z=${b5.z.toFixed(1).padStart(7)} v=${b5.speed.toFixed(2)} ct=${b5.crossTrack.toFixed(1).padStart(5)} hd=${(b5.heading * 57.3).toFixed(0).padStart(4)}`)
}
