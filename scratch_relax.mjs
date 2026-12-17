import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: false, moduleCache: false })
const DJ = await jiti.import('./src/world/veli/dj/danceZone.ts')
const SP = await jiti.import('./src/world/crowd/spacing.ts')
const LAY = await jiti.import('./src/world/layout.ts')

const FRONT = DJ.DANCE_ZONE_POLYGON[0][0], BACK = DJ.DANCE_ZONE_POLYGON[1][0]
const AXIS = (DJ.DANCE_ZONE_POLYGON[0][1] + DJ.DANCE_ZONE_POLYGON[3][1]) / 2
const FH = Math.abs(DJ.DANCE_ZONE_POLYGON[3][1] - DJ.DANCE_ZONE_POLYGON[0][1]) / 2
const BH = Math.abs(DJ.DANCE_ZONE_POLYGON[2][1] - DJ.DANCE_ZONE_POLYGON[1][1]) / 2
const M = 0.26
const clamp = (_i, x, z, out) => {
  const lo = FRONT + M, hi = BACK - M
  const cx = x < lo ? lo : x > hi ? hi : x
  const d = (cx - FRONT) / (BACK - FRONT)
  const half = FH + (BH - FH) * d - M
  const dz = z - AXIS
  out[0] = cx; out[1] = AXIS + (dz > half ? half : dz < -half ? -half : dz)
}
for (const [sep, passes] of [[0,1],[0.50,400],[0.51,400],[0.52,400],[0.525,400],[0.53,400],[0.53,1200],[0.55,1200]]) {
  const rng = LAY.createRng(8311)
  const n = 322
  const xs = new Float64Array(n), zs = new Float64Array(n)
  for (let i = 0; i < n; i++) { const [x,z] = DJ.sampleDanceFloorPoint(rng); xs[i]=x; zs[i]=z }
  const t0 = performance.now()
  if (sep > 0) SP.relaxSpacing(xs, zs, n, sep, passes, clamp)
  const t1 = performance.now()
  let best = Infinity, under = 0
  for (let i=0;i<n;i++) for (let j=i+1;j<n;j++){const d=Math.hypot(xs[i]-xs[j],zs[i]-zs[j]); if(d<best)best=d; if(d<sep-1e-4)under++}
  // front-third occupancy
  const third = FRONT + (BACK-FRONT)/3
  let inFront = 0; for (let i=0;i<n;i++) if (xs[i] <= third) inFront++
  // Density profile in four depth bands, to show the crush survived.
  const bands = [0,0,0,0]
  for (let i=0;i<n;i++) bands[Math.min(3, Math.floor(((xs[i]-FRONT)/(BACK-FRONT))*4))]++
  console.log(`sep=${sep} passes=${passes}  closest=${best.toFixed(4)}  under=${under}  bands=${bands.join('/')}  ${(t1-t0).toFixed(1)} ms`)
}
