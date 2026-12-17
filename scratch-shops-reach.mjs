import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true })
const W = await jiti.import('./src/world/shops/vendorWork.ts')
const RIG = await jiti.import('./src/world/stage/humanRig.ts')
const REACH = (RIG.BODY.upperArm + RIG.BODY.forearm) * 0.985
const f = W.createVendorFrame(); const p = RIG.createPose()
let worst = []
for (const craft of ['pour','fry','turn','scoop','spin','wrap']) {
  let best = {d:0}
  for (let s=0;s<24000;s++){
    const time=(s/24000)*600, phase=(s*0.618)%(Math.PI*2)
    W.poseVendor(p, craft, time, phase, f)
    const dl=p.handLeft.distanceTo(p.shoulderLeft), dr=p.handRight.distanceTo(p.shoulderRight)
    // note: handL/R were already clamped by poseArms, so recompute raw targets
    if (f.reach>best.d) best={d:f.reach,craft,time,phase,act:f.activity,
      L:[p.handLeft.x,p.handLeft.y,p.handLeft.z], R:[p.handRight.x,p.handRight.y,p.handRight.z],
      SL:[p.shoulderLeft.x,p.shoulderLeft.y,p.shoulderLeft.z], SR:[p.shoulderRight.x,p.shoulderRight.y,p.shoulderRight.z],
      dl, dr}
  }
  worst.push(best)
}
for (const w of worst) console.log(w.craft, w.act, 'reach', w.d.toFixed(4), 'limit', REACH.toFixed(4),
  '\n   clampedL', w.dl.toFixed(4), 'clampedR', w.dr.toFixed(4),
  '\n   handL', w.L.map(v=>v.toFixed(3)).join(','), 'shoulderL', w.SL.map(v=>v.toFixed(3)).join(','),
  '\n   handR', w.R.map(v=>v.toFixed(3)).join(','), 'shoulderR', w.SR.map(v=>v.toFixed(3)).join(','))
