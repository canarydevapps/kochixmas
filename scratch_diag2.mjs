import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const world = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 })
world.phase = 0.55; world.density = 1; world.night = 1
const DT = 1/60
let best = {}
function scan(tag) {
  const a = world.agents
  for (let i=0;i<a.length;i++){
    if(!a[i].visible||a[i].rideOf>=0) continue
    for(let j=i+1;j<a.length;j++){
      if(!a[j].visible||a[j].rideOf>=0) continue
      const d=Math.hypot(a[i].x-a[j].x,a[i].z-a[j].z)
      if(d>1.0) continue
      const zi=world.groups[a[i].group].zone, zj=world.groups[a[j].group].zone
      const k=[zi,zj].sort().join('/')+(a[i].group===a[j].group?' same':' diff')
      if(!best[k]||d<best[k].d) best[k]={d,tag,i,j}
    }
  }
}
scan('f0')
for(let f=1;f<=10800;f++){ B.stepCrowd(world,DT); if(f%60===0) scan('f'+f) }
const rows=Object.entries(best).sort((x,y)=>x[1].d-y[1].d)
for(const [k,v] of rows) console.log(k.padEnd(28), v.d.toFixed(4), v.tag)
