import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: false, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const PZ = await jiti.import('./src/world/veli/park/playZones.ts')
const world = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 })
world.phase=0.55;world.density=1;world.night=1
const DT=1/60
let worst=null
for(let f=0;f<=12000;f++){ if(f)B.stepCrowd(world,DT); if(f%20)continue
  const a=world.agents
  for(const gi of world.walkwayGroups) for(const gj of world.walkwayGroups){
    if(gj<=gi)continue
    for(const i of world.groups[gi].members) for(const j of world.groups[gj].members){
      if(!a[i].visible||!a[j].visible)continue
      const d=Math.hypot(a[i].x-a[j].x,a[i].z-a[j].z)
      if(!worst||d<worst.d) worst={d,f,gi,gj,
        lane_i:world.groups[gi].lane,lane_j:world.groups[gj].lane,
        t_i:+world.groups[gi].laneT.toFixed(2),t_j:+world.groups[gj].laneT.toFixed(2),
        pos_i:[+a[i].x.toFixed(2),+a[i].z.toFixed(2)],
        anchor_i:[+world.groups[gi].anchorX.toFixed(2),+world.groups[gi].anchorZ.toFixed(2)],
        anchor_j:[+world.groups[gj].anchorX.toFixed(2),+world.groups[gj].anchorZ.toFixed(2)],
        state_i:world.groups[gi].state,state_j:world.groups[gj].state}
    }}}
console.log(JSON.stringify(worst))
for (const gi of world.walkwayGroups) {
  const g=world.groups[gi]
  console.log('lane',g.lane,'members',g.members.length,'flowU',g.flowU.toFixed(2),'seed',g.seed.toFixed(3))
}
console.log('lane endpoints:')
PZ.PARK_WALKWAYS.forEach((p,i)=>console.log(i, JSON.stringify(p)))
