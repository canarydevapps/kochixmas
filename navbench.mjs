import * as nv from './navbundle.mjs'
const R = nv.PLAYER_RADIUS
const f = (v, n = 3) => v.toFixed(n)

let t = performance.now()
const nav = nv.buildPlayerNav()
console.log('buildPlayerNav (esbuild bundle, cold) ' + f(performance.now() - t, 1) + ' ms, ' + nav.solidCount + ' solids')

const gs = nv.createGroundSample()
const mv = nv.createPlayerMove()

// Calibration: how much does one call through this bundle cost at all?
let acc = 0
const CAL = 5000000
t = performance.now()
for (let i = 0; i < CAL; i += 1) acc += nv.bridgeHeightAt(46, -186) ?? 0
const calUs = ((performance.now() - t) * 1000) / CAL
console.log('calibration bridgeHeightAt      ' + f(calUs, 4) + ' us/call  (acc ' + acc.toFixed(0) + ')')

let seed = 7
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
const route = []
while (route.length < 512) {
  const x = nav.bounds.minX + rnd() * (nav.bounds.maxX - nav.bounds.minX)
  const z = nav.bounds.minZ + rnd() * (nav.bounds.maxZ - nav.bounds.minZ)
  if (nav.canStand(x, z, R)) route.push([x, z])
}
// Routes that are actually touching something, for the worst case.
const hugging = []
for (const [x, z] of route) {
  for (let a = 0; a < 8 && hugging.length < 256; a += 1) {
    const ang = (a / 8) * Math.PI * 2
    const px = x + Math.cos(ang) * 0.4
    const pz = z + Math.sin(ang) * 0.4
    if (nav.canStand(px, pz, R) && nav.solidsNear(px, pz, R + 0.25).length > 0) hugging.push([px, pz])
  }
}

const dt = 1 / 60, speed = 5.4
function bench(label, fn, N, reps = 7) {
  // The machine this runs on has a dozen other builds on it, so a single pass
  // measures the load as much as the code. Take the BEST of several passes:
  // noise only ever adds time, so the minimum is the closest thing to the
  // code's own cost that a loaded box can give you.
  for (let i = 0; i < 400000; i += 1) fn(i)
  let best = Infinity
  const all = []
  for (let r = 0; r < reps; r += 1) {
    const t0 = performance.now()
    for (let i = 0; i < N; i += 1) fn(i)
    const us = ((performance.now() - t0) * 1000) / N
    all.push(us)
    if (us < best) best = us
  }
  all.sort((a, b) => a - b)
  console.log('  ' + label.padEnd(36) + 'best ' + f(best, 3) + '  median ' + f(all[reps >> 1], 3) + ' us/call')
  return best
}

// Floor: what an empty call through this bundle costs in this harness.
bench('baseline: empty indexed closure', (i) => { const p = route[i & 511]; acc += p[0] }, 2000000)

console.log('\nper-query cost (esbuild bundle = what the browser runs):')
const N = 1500000
bench('groundAt(), open lawn', (i) => { const p = route[i & 511]; nav.groundAt(p[0], p[1], gs) }, N)
bench('move(), open lawn, 60 Hz sprint', (i) => { const p = route[i & 511]; nav.move(p[0], p[1], speed * dt, 0, R, mv) }, N)
if (hugging.length > 0) {
  bench('move(), body touching a solid', (i) => {
    const p = hugging[i % hugging.length]
    nav.move(p[0], p[1], speed * dt, 0, R, mv)
  }, N)
}
bench('move(), pressed into the park wall', () => nav.move(1.55, -123, -speed * dt, 0, R, mv), N)
bench('move(), 0.25 s lag spike (2 substeps)', (i) => {
  const p = route[i & 511]; nav.move(p[0], p[1], speed * 0.25, 0, R, mv)
}, N)
bench('canStand()', (i) => { const p = route[i & 511]; nav.canStand(p[0], p[1], R) }, N)
console.log('\n  hugging samples: ' + hugging.length)
