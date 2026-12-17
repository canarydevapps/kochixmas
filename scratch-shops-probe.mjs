import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true })
const THREE = await jiti.import('three')
const { computeDaylightForHour } = await jiti.import('./src/world/daylight.ts')
const { settingsForNight } = await jiti.import('./src/world/grade/bloom.ts')
const { Color } = THREE
const lin = (hex) => { const c = new Color(hex); return [c.r, c.g, c.b] }
const day = computeDaylightForHour(23)
const hemi = [day.hemiSkyColor.r, day.hemiSkyColor.g, day.hemiSkyColor.b]
const irrShade = [0,1,2].map(i => hemi[i]*day.ambientIntensity + hemi[i]*day.hemiIntensity)
function aces(c){const x=c.map(v=>v/0.6);const v=[0.59719*x[0]+0.35458*x[1]+0.04823*x[2],0.076*x[0]+0.90834*x[1]+0.01566*x[2],0.0284*x[0]+0.13383*x[1]+0.83777*x[2]];const f=v.map(t=>(t*(t+0.0245786)-0.000090537)/(t*(0.983729*t+0.432951)+0.238081));return [1.60475*f[0]-0.53108*f[1]-0.07367*f[2],-0.10208*f[0]+1.10813*f[1]-0.00605*f[2],-0.00327*f[0]-0.07276*f[1]+1.07602*f[2]].map(v2=>Math.min(1,Math.max(0,v2)))}
const toSrgb=(c)=>c.map(v=>v<=0.0031308?v*12.92:1.055*Math.pow(Math.max(v,1e-5),1/2.4)-0.055)
const LUMA=[0.2126,0.7152,0.0722]
function display(rad,night){const s=settingsForNight(night);let c=rad.slice();const grey=c[0]*LUMA[0]+c[1]*LUMA[1]+c[2]*LUMA[2];c=c.map(v=>grey+(v-grey)*s.saturation);const tint=[s.tint.r,s.tint.g,s.tint.b];const tinted=c.map((v,i)=>v*tint[i]);const keep=grey/Math.max(tinted[0]*LUMA[0]+tinted[1]*LUMA[1]+tinted[2]*LUMA[2],1e-5);c=c.map((v,i)=>v+(tinted[i]*Math.max(keep,0)-v)*0.85);let d=toSrgb(aces(c));d=d.map(v=>(v-0.5)*s.contrast+0.5);d=d.map(v=>s.floor+v*(1-s.floor));d=d.map(v=>Math.min(1,Math.max(0,v)));return d[0]*LUMA[0]+d[1]*LUMA[1]+d[2]*LUMA[2]}
const sh=(hex)=>{const a=lin(hex);return display([0,1,2].map(i=>a[i]*irrShade[i]/Math.PI),1)}
for (const hex of process.argv.slice(2)) console.log(hex, (sh(hex)*100).toFixed(2)+'%')
