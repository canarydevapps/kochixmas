import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)
const layout = await jiti.import('./src/world/layout.ts')
const crown = await jiti.import('./src/world/raintree/crown.ts')
const lightsM = await jiti.import('./src/world/raintree/lights.ts')
const foliageM = await jiti.import('./src/world/raintree/foliage.ts')

const rig = lightsM.buildLights(layout.createRng(1886))
const leafRng = layout.createRng(1886 ^ 0x1eaf)
const twigs = foliageM.buildTwigs(leafRng)
const fol = foliageM.buildFoliage(leafRng, rig.canopyBulbs, twigs.twigs)

// Real-space test, below the lowest point of the lit rim: in each
// (azimuth, height) cell, is the innermost drip still outside the outermost leaf?
const AZ = 72, HI = 24
const cell = (x, z, y) => {
  let a = Math.atan2(z, x); if (a < 0) a += Math.PI*2
  return [Math.min(AZ-1, Math.floor(a/(Math.PI*2)*AZ)), Math.min(HI-1, Math.max(0, Math.floor(y)))]
}
const tailMin = Array.from({length:AZ},()=>new Float64Array(HI).fill(Infinity))
const leafMax = Array.from({length:AZ},()=>new Float64Array(HI).fill(-Infinity))

for (let i = 0; i < rig.kinds.length; i++) {
  if (rig.kinds[i] !== lightsM.KIND_TAIL) continue
  const x=rig.positions[i*3], y=rig.positions[i*3+1], z=rig.positions[i*3+2]
  const [a,h] = cell(x,z,y)
  const r = Math.hypot(x,z) - lightsM.TAIL_SWAY      // worst case: swung fully inward
  if (r < tailMin[a][h]) tailMin[a][h] = r
}
const P = fol.geometry.getAttribute('position').array
for (let i = 0; i < P.length; i += 3) {
  const [a,h] = cell(P[i], P[i+2], P[i+1])
  const r = Math.hypot(P[i], P[i+2])
  if (r > leafMax[a][h]) leafMax[a][h] = r
}
let cells=0, bad=0, worstGap=Infinity, worstCell=null
for (let a=0;a<AZ;a++) for (let h=0;h<HI;h++) {
  if (!isFinite(tailMin[a][h]) || leafMax[a][h] === -Infinity) continue
  cells++
  const gap = tailMin[a][h] - leafMax[a][h]
  if (gap < worstGap) { worstGap = gap; worstCell = {a,h,tail:tailMin[a][h],leaf:leafMax[a][h]} }
  if (gap < 0) bad++
}
console.log('cells where both a drip and a leaf exist:', cells)
console.log('cells where a leaf reaches further out than the innermost drip:', bad)
console.log('tightest clearance', worstGap.toFixed(3), 'm', worstCell)
