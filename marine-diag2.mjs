import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)
const sailing = await jiti.import('./src/world/marine/boats/sailing.ts')
const comp = await jiti.import('./src/world/marine/composition.ts')
const proposed = [
  comp.BOAT_LANES[0],
  comp.BOAT_LANES[1],
  [[320, 400], [362, 240], [406, 70], [446, -100], [486, -280]],
]
const prepared = sailing.prepareLanes(proposed)
const r = sailing.resolveLanes(prepared.lanes, [9, 13, 13])
console.log('rejected', prepared.rejected.length)
console.log('kept', r.lanes.length, 'of', prepared.lanes.length, 'halves', r.laneHalfWidth)
for (const n of r.notes) console.log('note:', n)
for (const n of sailing.diagnoseLanes(r.lanes, r.laneHalfWidth)) console.log('diag:', n)

const water = await jiti.import('./src/world/marine/water/waterSurface.ts')
const datum = await jiti.import('./src/world/marine/water/datum.ts')
datum.publishWaterDatum({ level: -2.4, amplitude: water.waterAmplitudeFor(1), timeOffset: 0, shoreDamp: 3, shape: [comp.OPEN_WATER, comp.CHANNEL] })
const fleet = sailing.createFleet(r.lanes, 14, 20261231, r.laneHalfWidth)
const dt = 1 / 60
let worstStall = 0, aground = 0, maxCross = 0, nan = 0
const run = fleet.boats.map(() => 0)
for (let s = 0; s < Math.round(1200 / dt); s++) {
  sailing.stepFleet(fleet, dt, datum.surfaceHeightAt)
  if (s % 7) continue
  fleet.boats.forEach((b, i) => {
    if (!Number.isFinite(b.x + b.z + b.y + b.heading)) nan++
    if (b.speed < 0.08) { run[i] += dt * 7; if (run[i] > worstStall) worstStall = run[i] } else run[i] = 0
    const over = Math.abs(b.crossTrack) - r.laneHalfWidth[b.lane]
    if (over > maxCross) maxCross = over
    if (!datum.pointOnWater(b.x, b.z)) aground++
  })
}
const perLane = [0, 0, 0]
for (const b of fleet.boats) perLane[b.lane]++
console.log('per lane', perLane, '| worst stall', worstStall.toFixed(1), 's | worst excursion', maxCross.toFixed(2), 'm | aground', aground, '| NaN', nan)
