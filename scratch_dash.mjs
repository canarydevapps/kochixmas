import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
for (const seed of [8311, 1, 2, 3]) {
  const w = B.createCrowd({ count: 880, centerX: -22, centerZ: -91, seed })
  let dash = 0, lawnBig = 0, lawnGroups = 0, children = 0, rides = 0
  for (const g of w.groups) if (g.zone === 'lawn') { lawnGroups++; if (g.members.length >= 3) lawnBig++ }
  for (const a of w.agents) {
    if (a.dashRadius > 0) dash++
    if (a.person.body.archetype === 'child') children++
    if (a.rideOf >= 0) rides++
  }
  console.log(`seed ${seed}: lawn groups ${lawnGroups} (>=3: ${lawnBig})  dashers ${dash}  children ${children}  rides ${rides}`)
}
