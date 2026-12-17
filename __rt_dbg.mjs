import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)
const layout = await jiti.import('./src/world/layout.ts')
const crown = await jiti.import('./src/world/raintree/crown.ts')
const lightsM = await jiti.import('./src/world/raintree/lights.ts')
const THREE = await import('three')

const rig = lightsM.buildLights(layout.createRng(1886))
const v = new THREE.Vector3()
const buckets = new Map()
let worst = { s: Infinity }
for (let i = 0; i < rig.kinds.length; i++) {
  const k = rig.kinds[i]
  if (k !== lightsM.KIND_CANOPY && k !== lightsM.KIND_TAIL) continue
  v.set(rig.positions[i*3], rig.positions[i*3+1], rig.positions[i*3+2])
  const s = crown.scaleOf(v)
  const b = Math.floor(s * 20) / 20
  buckets.set(b, (buckets.get(b) || 0) + 1)
  if (s < worst.s) worst = { s, k, y: v.y, horiz: Math.hypot(v.x, v.z), i }
}
console.log('worst', worst)
console.log([...buckets.entries()].sort((a,b)=>a[0]-b[0]).slice(0,10))
// how many below 1.0, split by kind
let lowCanopy = 0, lowTail = 0, nTail = 0, nCan = 0
for (let i = 0; i < rig.kinds.length; i++) {
  const k = rig.kinds[i]
  if (k !== lightsM.KIND_CANOPY && k !== lightsM.KIND_TAIL) continue
  v.set(rig.positions[i*3], rig.positions[i*3+1], rig.positions[i*3+2])
  const s = crown.scaleOf(v)
  if (k === lightsM.KIND_TAIL) { nTail++; if (s < 1) lowTail++ } else { nCan++; if (s < 1) lowCanopy++ }
}
console.log('canopy below 1.0:', lowCanopy, '/', nCan, '  tail below 1.0:', lowTail, '/', nTail)
