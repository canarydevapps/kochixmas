import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: false, moduleCache: false })
const b = await jiti.import('./src/world/crowd/behaviours.ts')
const dj = await jiti.import('./src/world/veli/dj/danceZone.ts')
const world = b.createCrowd({ count: 880, centerX: 294.9, centerZ: 1576.8 })
console.log('agents', world.agents.length, 'groups', world.groups.length)
console.log('dance', world.danceAgents.length)
// closest dancer pair
const d = world.danceAgents.map(i => world.agents[i])
let best = Infinity, pairs = 0
for (let i = 0; i < d.length; i++) for (let j = i+1; j < d.length; j++) {
  const dx = d[i].x - d[j].x, dz = d[i].z - d[j].z
  const q = Math.hypot(dx, dz)
  if (q < best) best = q
  if (q < 0.40) pairs++
}
console.log('closest dancer pair', best.toFixed(4), 'pairs<0.40', pairs)
const t0 = performance.now()
for (let f = 0; f < 2000; f++) b.stepCrowd(world, 1/60)
const t1 = performance.now()
console.log('stepCrowd ms/frame', ((t1-t0)/2000).toFixed(3))
