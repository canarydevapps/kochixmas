import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)
const layout = await jiti.import('./src/world/layout.ts')
const crown = await jiti.import('./src/world/raintree/crown.ts')
const lightsM = await jiti.import('./src/world/raintree/lights.ts')
const THREE = await import('three')
const rig = lightsM.buildLights(layout.createRng(1886))
const i = 17569
const x = rig.positions[i*3], y = rig.positions[i*3+1], z = rig.positions[i*3+2]
const theta = Math.atan2(z, x)
console.log('theta', theta.toFixed(4), 'horiz', Math.hypot(x,z).toFixed(3), 'y', y.toFixed(3))
for (let k = 0; k <= 8; k++) {
  const u = 0.86 + (1-0.86)*(k/8)
  const m = crown.meridian(u, theta)
  console.log('  u', u.toFixed(3), 'r', m.r.toFixed(3), 'y+anchor', (m.y+5.5).toFixed(3))
}
const rim = crown.meridian(1, theta)
console.log('rim.r', rim.r.toFixed(3), 'rim.y', rim.y.toFixed(3), ' py', (y-5.5).toFixed(3))
console.log('under-skirt?', (y-5.5)*rim.r <= rim.y*Math.hypot(x,z))
