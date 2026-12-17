import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)
const layout = await jiti.import('./src/world/layout.ts')
const leafM = await jiti.import('./src/world/raintree/leafTexture.ts')
const foliageM = await jiti.import('./src/world/raintree/foliage.ts')
const lightsM = await jiti.import('./src/world/raintree/lights.ts')
const atlas = leafM.buildLeafAtlasData(layout.createRng(1886 ^ 0x1eaf))
const cut = leafM.LEAF_ALPHA_TEST * 255
const s2l = v => { v/=255; return v <= 0.04045 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4) }
let lums = []
for (let i=0;i<atlas.data.length;i+=4){ if(atlas.data[i+3]<=cut) continue
  lums.push(0.2126*s2l(atlas.data[i])+0.7152*s2l(atlas.data[i+1])+0.0722*s2l(atlas.data[i+2])) }
lums.sort((a,b)=>a-b)
const q = p => lums[Math.floor(p*(lums.length-1))]
console.log('atlas opaque texel luminance (linear): min', q(0).toFixed(4), '1st', q(0.01).toFixed(4),
  '5th', q(0.05).toFixed(4), 'median', q(0.5).toFixed(4), 'max', q(1).toFixed(4))

const rig = lightsM.buildLights(layout.createRng(1886))
const r2 = layout.createRng(1886 ^ 0x1eaf)
const tw = foliageM.buildTwigs(r2)
const fol = foliageM.buildFoliage(r2, rig.canopyBulbs, tw.twigs)
const S = fol.geometry.getAttribute('aShade').array
const G = fol.geometry.getAttribute('aGlow').array
const sv=[...S].sort((a,b)=>a-b), gv=[...G].sort((a,b)=>a-b)
const qq=(a,p)=>a[Math.floor(p*(a.length-1))]
console.log('aShade: min',qq(sv,0).toFixed(3),'5th',qq(sv,0.05).toFixed(3),'median',qq(sv,0.5).toFixed(3),'max',qq(sv,1).toFixed(3))
console.log('aGlow : min',qq(gv,0).toFixed(3),'5th',qq(gv,0.05).toFixed(3),'median',qq(gv,0.5).toFixed(3),'max',qq(gv,1).toFixed(3))
let atFloor=0; for(const v of S) if (v<0.585) atFloor++
console.log('vertices at the shade floor:', atFloor, '/', S.length, (100*atFloor/S.length).toFixed(1)+'%')
let dark=0; for(const v of G) if (v<0.02) dark++
console.log('vertices with essentially no bulb light:', dark, '/', G.length, (100*dark/G.length).toFixed(1)+'%')
