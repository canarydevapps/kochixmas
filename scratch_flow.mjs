import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const P = await jiti.import('./src/world/crowd/promenade.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const DT=1/60
const path=P.promenadePath(), win=P.promenadeFlowWindow(path), smp=P.createPromenadeSample()
const w=B.createCrowd({count:880,centerX:-22,centerZ:-91}); w.phase=0.55;w.density=1;w.night=1
PL.clearCrowdPlayer()
for(let f=0;f<1800;f++){PL.updatePlayerPresence(w.player,null,DT);B.stepCrowd(w,DT)}
const U=Number(process.argv[2]??1.7)
P.samplePromenade(path,330,smp)
const px=smp.x+smp.nx*U, pz=smp.z+smp.nz*U
// band plan
const bands=P.promenadeBands(path)
console.log('bands',JSON.stringify(bands),'limit',path.limit)
// northbound groups: flowHome/lo/hi histogram
const north=w.promenadeGroups.filter(gi=>w.groups[gi].laneDir>0)
console.log('north groups',north.length,'south',w.promenadeGroups.length-north.length)
console.log('sample north bands:', north.slice(0,6).map(gi=>{const g=w.groups[gi];return `n${g.members.length} home${g.flowHome.toFixed(2)} [${g.flowLo.toFixed(2)},${g.flowHi.toFixed(2)}]`}).join(' | '))
let prevT=new Map()
for(let f=0;f<=60*90;f++){
  PL.setCrowdPlayer(px,pz,Math.PI,0); PL.updatePlayerPresence(w.player,null,DT); B.stepCrowd(w,DT)
  if(f%60) continue
  // nearest northbound group ahead of the player
  let best=null
  for(const gi of north){
    const g=w.groups[gi]
    let to=(330-g.laneT)*g.laneDir; if(to<0) to+=win.span
    if(!best||to<best.to) best={to,g,gi}
  }
  const g=best.g
  const prev=prevT.get(best.gi); prevT.set(best.gi,g.laneT)
  const pace = prev===undefined?NaN:Math.abs(g.laneT-prev)/1
  console.log(`t=${f/60}s  group${best.gi} n=${g.members.length} to=${best.to.toFixed(2)} flowU=${g.flowU.toFixed(2)} home=${g.flowHome.toFixed(2)} [${g.flowLo.toFixed(2)},${g.flowHi.toFixed(2)}] clear=${Math.abs(g.flowU*g.laneDir-U).toFixed(2)} block=${g.flowBlock.toFixed(2)} pace=${pace.toFixed(2)}/${g.speed.toFixed(2)}`)
}
