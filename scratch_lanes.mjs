import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: false, moduleCache: false })
const PZ = await jiti.import('./src/world/veli/park/playZones.ts')
function cum(points){let c=[0],t=0;for(let i=1;i<points.length;i++){t+=Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]);c.push(t)}return{c,t}}
function at(points,cc,t){let i=1;while(i<cc.c.length-1&&cc.c[i]<t)i++;const a=points[i-1],b=points[i];const span=cc.c[i]-cc.c[i-1];const f=span>1e-3?(t-cc.c[i-1])/span:0;return[a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f]}
for (const extra of [1.6]) {
for (let li=0; li<PZ.PARK_WALKWAYS.length; li++){
  const pts=PZ.PARK_WALKWAYS[li]; const cc=cum(pts)
  let best={from:0,to:0}, run=-1
  for(let t=0;t<=cc.t+1e-9;t+=0.25){
    const [x,z]=at(pts,cc,Math.min(t,cc.t))
    let clear=true, hit=''
    for(const zone of PZ.PLAY_ZONES){
      if(Math.hypot(x-zone.center[0],z-zone.center[2])<zone.radius+extra){clear=false;hit=zone.id;break}
    }
    if(clear){ if(run<0)run=t; if(t-run>best.to-best.from)best={from:run,to:t} } else run=-1
  }
  console.log(`lane ${li} len ${cc.t.toFixed(1)}  clear window [${best.from.toFixed(1)}, ${best.to.toFixed(1)}] = ${(best.to-best.from).toFixed(1)} m`)
}}
