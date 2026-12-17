import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true })
const L = await jiti.import('./src/world/shops/stallLayout.ts')
const B = await jiti.import('./src/world/shops/stallBuild.ts')
const sites = L.stallSites(['veli'], 3112)
const m = B.buildStalls(sites, 3112)
const pos = m.geometry.getAttribute('position').array
const hits = []
for (let i = 1; i < pos.length; i += 3) {
  if (Math.abs(pos[i]) < 0.001) hits.push([pos[i-1], pos[i], pos[i+1]])
}
console.log('count', hits.length)
// cluster by nearest site
const by = {}
for (const h of hits) {
  let best = -1, bd = Infinity
  sites.forEach((s, k) => { const d = Math.hypot(h[0]-s.position.x, h[2]-s.position.z); if (d < bd) { bd = d; best = k } })
  const key = `${best}:${sites[best].ring}:${sites[best].kind}:van=${sites[best].van}`
  by[key] = (by[key] ?? 0) + 1
}
console.log(by)
