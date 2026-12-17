import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: false, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const world = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 })
world.phase = 0.55; world.density = 1; world.night = 1
const DT=1/60
let worst = null
for(let f=0;f<=12000;f++){
  if(f) B.stepCrowd(world,DT)
  if(f%20) continue
  const a=world.agents
  for(let i=0;i<a.length;i++){
    if(!a[i].visible||a[i].rideOf>=0) continue
    const gi=world.groups[a[i].group]
    if(gi.zone!=='walkway') continue
    for(const j of gi.members){
      if(j<=i) continue
      if(!a[j].visible||a[j].rideOf>=0) continue
      const d=Math.hypot(a[i].x-a[j].x,a[i].z-a[j].z)
      if(!worst||d<worst.d) worst={d,f,i,j,g:a[i].group,
        lane:gi.lane,laneT:gi.laneT,dir:gi.laneDir,state:gi.state,
        si:[a[i].slotX,a[i].slotZ],sj:[a[j].slotX,a[j].slotZ],
        bi:a[i].behaviour,bj:a[j].behaviour,
        ri:[a[i].rideOf,a[i].carrying],rj:[a[j].rideOf,a[j].carrying],
        dash:[a[i].dashRadius,a[j].dashRadius],
        members:gi.members.length}
    }
  }
}
console.log(JSON.stringify(worst,null,1))
