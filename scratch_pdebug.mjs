import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const P = await jiti.import('./src/world/crowd/promenade.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const DT=1/60
const path=P.promenadePath(), smp=P.createPromenadeSample()
P.samplePromenade(path,330,smp)
const U=1.7
const px=smp.x+smp.nx*U, pz=smp.z+smp.nz*U
console.log('player at', px, pz, 'sample', smp.x, smp.z, 'n', smp.nx, smp.nz)
const w=B.createCrowd({count:880,centerX:-22,centerZ:-91}); w.phase=0.55;w.density=1;w.night=1
for(let f=0;f<3600;f++){PL.clearCrowdPlayer();PL.updatePlayerPresence(w.player,null,DT);B.stepCrowd(w,DT)}
for(let f=0;f<600;f++){
  PL.setCrowdPlayer(px,pz,Math.PI,0); PL.updatePlayerPresence(w.player,null,DT); B.stepCrowd(w,DT)
  if(f%120===0){
    let within=0, minD=Infinity, vis=0
    for(const a of w.agents){ if(!a.visible) continue; vis++
      const d=Math.hypot(a.x-px,a.z-pz); if(d<minD)minD=d; if(d<3.4)within++ }
    console.log(`f=${f} active=${w.player.active} px=${w.player.x.toFixed(2)} near=${w.nearPlayer.length} within3.4=${within} minD=${minD.toFixed(2)} visible=${vis}`)
  }
}
