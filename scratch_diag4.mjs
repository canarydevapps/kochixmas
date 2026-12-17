import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: false, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const P = await jiti.import('./src/world/crowd/promenade.ts')
const world = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 })
world.phase=0.55; world.density=1; world.night=1
const path=P.promenadePath(), pr=P.createPromenadeProjection()
const DT=1/60
let worst=null
for(let f=0;f<=12000;f++){ if(f) B.stepCrowd(world,DT); if(f%60) continue
  const a=world.agents
  for(let i=0;i<a.length;i++){ if(!a[i].visible||a[i].rideOf>=0)continue
    const zi=world.groups[a[i].group].zone
    for(let j=i+1;j<a.length;j++){ if(!a[j].visible||a[j].rideOf>=0)continue
      const zj=world.groups[a[j].group].zone
      const pair=[zi,zj].sort().join('/')
      if(pair!=='lawn/promenade'&&pair!=='canopy/promenade'&&pair!=='lawn/railing')continue
      const d=Math.hypot(a[i].x-a[j].x,a[i].z-a[j].z)
      if(!worst||d<worst.d) worst={d,f,pair,i,j,zi,zj,
        gi:a[i].group,gj:a[j].group,
        ai:[world.groups[a[i].group].anchorX,world.groups[a[i].group].anchorZ],
        homei:[world.groups[a[i].group].homeX,world.groups[a[i].group].homeZ],
        pi:[a[i].x,a[i].z],pj:[a[j].x,a[j].z],
        dashi:a[i].dashRadius,dashj:a[j].dashRadius,
        sizei:world.groups[a[i].group].members.length}
    }}}
if(worst){
  const lawnAgent = worst.zi==='lawn'||worst.zi==='canopy' ? worst.i : worst.j
  const g = world.groups[world.agents[lawnAgent].group]
  P.projectOntoPromenade(path, g.homeX, g.homeZ, pr)
  console.log(JSON.stringify(worst,null,1))
  console.log('home projection off =', pr.off.toFixed(3), 'limit', path.limit)
  P.projectOntoPromenade(path, world.agents[lawnAgent].x, world.agents[lawnAgent].z, pr)
  console.log('agent projection off =', pr.off.toFixed(3))
} else console.log('none')
