import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const P = await jiti.import('./src/world/crowd/promenade.ts')
// Pay the promenade's own one-off cost first; it is pre-existing and is the
// same whether or not the placement search exists.
let t=performance.now(); P.promenadePath(); P.promenadeFlowWindow(P.promenadePath())
console.log('promenade tables ms', (performance.now()-t).toFixed(0))
for (let k=0;k<4;k++){
  const t0=performance.now()
  const w=B.createCrowd({count:880,centerX:-22,centerZ:-91})
  const t1=performance.now()
  if(k===3){const census={};for(const g of w.groups)census[g.zone]=(census[g.zone]||0)+g.members.length
    console.log('groups',w.groups.length,JSON.stringify(census))}
  console.log('createCrowd ms', (t1-t0).toFixed(0))
}
