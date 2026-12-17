import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const PARKZ = await jiti.import('./src/world/veli/park/playZones.ts')
const world = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 })
console.log('lanes', PARKZ.PARK_WALKWAYS.length, PARKZ.PARK_WALKWAYS.map(p => p.length))
const wk = world.groups.map((g,i)=>[i,g]).filter(([,g])=>g.zone==='walkway')
console.log('walkway groups', wk.length)
for (const [i,g] of wk) console.log(' g',i,'lane',g.lane,'t',g.laneT.toFixed(1),'dir',g.laneDir,'members',g.members.length,'speed',g.speed.toFixed(2))
// zone census
const census = {}
for (const g of world.groups) census[g.zone] = (census[g.zone]||0) + g.members.length
console.log('census', census)
