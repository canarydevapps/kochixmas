import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)
const layout = await jiti.import('./src/world/layout.ts')
const crown = await jiti.import('./src/world/raintree/crown.ts')
const foliageM = await jiti.import('./src/world/raintree/foliage.ts')
const lightsM = await jiti.import('./src/world/raintree/lights.ts')
const leafM = await jiti.import('./src/world/raintree/leafTexture.ts')

const rig = lightsM.buildLights(layout.createRng(1886))
const leafRng = layout.createRng(1886 ^ 0x1eaf)
const twigs = foliageM.buildTwigs(leafRng)
const fol = foliageM.buildFoliage(leafRng, rig.canopyBulbs, twigs.twigs)
const atlas = leafM.buildLeafAtlasData(layout.createRng(1886 ^ 0x1eaf))

console.log('bulbs', rig.counts, 'minY', rig.minY.toFixed(3))
console.log('twig tris', twigs.triangles, 'twigs', twigs.twigs.length)
console.log('foliage clusters', fol.clusters, 'tris', fol.triangles, fol.stats)
console.log('atlas coverage', atlas.coverage.toFixed(4))
const shell = crown.buildShellGeometry()
console.log('shell tris', shell.getIndex().count/3, 'verts', shell.getAttribute('position').count)

// shell winding check: are face normals outward?
const pos = shell.getAttribute('position').array
const idx = shell.getIndex().array
let outward=0, inward=0
for (let i=0;i<idx.length;i+=3){
  const a=idx[i]*3,b=idx[i+1]*3,c=idx[i+2]*3
  const ux=pos[b]-pos[a], uy=pos[b+1]-pos[a+1], uz=pos[b+2]-pos[a+2]
  const vx=pos[c]-pos[a], vy=pos[c+1]-pos[a+1], vz=pos[c+2]-pos[a+2]
  const nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx
  const cx=(pos[a]+pos[b]+pos[c])/3, cy=(pos[a+1]+pos[b+1]+pos[c+1])/3 - crown.CANOPY_ANCHOR_Y, cz=(pos[a+2]+pos[b+2]+pos[c+2])/3
  if (nx*cx+ny*cy+nz*cz > 0) outward++; else inward++
}
console.log('shell faces outward/inward', outward, inward)
