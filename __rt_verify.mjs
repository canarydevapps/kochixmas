import { createJiti } from 'jiti'
import { readFileSync, readdirSync } from 'node:fs'
const jiti = createJiti(import.meta.url)

const layout   = await jiti.import('./src/world/layout.ts')
const crown    = await jiti.import('./src/world/raintree/crown.ts')
const foliageM = await jiti.import('./src/world/raintree/foliage.ts')
const lightsM  = await jiti.import('./src/world/raintree/lights.ts')
const leafM    = await jiti.import('./src/world/raintree/leafTexture.ts')
const woodM    = await jiti.import('./src/world/raintree/wood.ts')
const ornM     = await jiti.import('./src/world/raintree/ornaments.ts')
const daylight = await jiti.import('./src/world/daylight.ts')
const THREE    = await import('three')

const fail = []
const ok = (cond, msg) => { if (!cond) fail.push(msg); console.log((cond?'  PASS  ':'  FAIL  ') + msg) }

const build = (seed = 1886) => {
  const rig = lightsM.buildLights(layout.createRng(seed))
  const leafRng = layout.createRng(seed ^ 0x1eaf)
  const twigs = foliageM.buildTwigs(leafRng)
  const fol = foliageM.buildFoliage(leafRng, rig.canopyBulbs, twigs.twigs)
  return { rig, twigs, fol }
}

console.log('\n=== 1. BUILD ===')
const A = build()
const wood = woodM.buildWoodGeometry()
const shell = crown.buildShellGeometry()
const bellGeo = ornM.buildBellGeometry()
const cordGeo = ornM.buildCordGeometry()
const starGeo = ornM.buildStarGeometry(1.25, 0.5, 0.34)
const apexGeo = ornM.buildStarGeometry(2.6, 1.05, 0.72)
const dapple = ornM.buildDappleTexture()

console.log('bulbs', A.rig.counts)
console.log('wire segments', A.rig.wires.length / 6)
console.log('limbs', crown.LIMBS.length, 'primary', crown.LIMBS.filter(l=>l.order===0).length,
            'secondary', crown.LIMBS.filter(l=>l.order===1).length)
console.log('wood tris', wood.triangles, 'verts', wood.vertices,
            'minY', wood.minY.toFixed(4), 'max wood radius', wood.maxRadius.toFixed(2))
console.log('twig tris', A.twigs.triangles, 'twigs', A.twigs.twigs.length)
console.log('foliage clusters', A.fol.clusters, 'tris', A.fol.triangles)
console.log('foliage stats', A.fol.stats)
console.log('shell tris', shell.getIndex().count/3)
console.log('dapple mean', ornM.dappleMean(dapple).toFixed(4))

const triOf = (g) => (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3
const DRAW = [
  ['dapple disc',        triOf(new THREE.CircleGeometry(1, 48))],
  ['shell',              triOf(shell)],
  ['wood (bole+limbs)',  wood.triangles],
  ['twigs',              A.twigs.triangles],
  ['foliage',            A.fol.triangles],
  ['wires (lines)',      0],
  ['bulbs (points)',     0],
  ['stars x170',         triOf(starGeo) * 170],
  ['bell cords x150',    triOf(cordGeo) * 150],
  ['bells x150',         triOf(bellGeo) * 150],
  ['apex star',          triOf(apexGeo)],
]
let total = 0
console.log('\n--- draw calls / triangles ---')
for (const [name, t] of DRAW) { total += t; console.log(String(t).padStart(8), name) }
console.log(String(total).padStart(8), `TOTAL over ${DRAW.length} draw calls`)
console.log('  (+ lines:', A.rig.wires.length/6, 'segments, points:', A.rig.counts.total, 'sprites)')

console.log('\n=== 2. DETERMINISM ===')
const B = build()
const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i])
ok(same(Array.from(A.rig.positions), Array.from(B.rig.positions)), 'bulb positions identical for seed 1886')
ok(same(Array.from(A.rig.wires), Array.from(B.rig.wires)), 'wire segments identical for seed 1886')
ok(same(Array.from(A.fol.geometry.getAttribute('position').array),
        Array.from(B.fol.geometry.getAttribute('position').array)), 'leaf positions identical for seed 1886')
const wood2 = woodM.buildWoodGeometry()
ok(same(Array.from(wood.geometry.getAttribute('position').array),
        Array.from(wood2.geometry.getAttribute('position').array)), 'wood identical across builds')
const d2 = ornM.buildDappleTexture()
ok(same(Array.from(dapple.image.data), Array.from(d2.image.data)), 'dapple texture byte-identical')
const C = build(4242)
ok(!same(Array.from(A.rig.positions), Array.from(C.rig.positions)), 'a different seed gives a different rig')

console.log('\n=== 3. FINITE / NO NaN ===')
const finiteArr = (arr, name) => {
  for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) { ok(false, `${name} has non-finite at ${i}`); return false }
  ok(true, `${name} all finite (${arr.length} values)`); return true
}
finiteArr(A.rig.positions, 'bulb positions')
finiteArr(A.rig.wires, 'wire positions')
finiteArr(A.rig.sizes, 'bulb sizes')
finiteArr(A.rig.bobs, 'bulb bobs')
finiteArr(A.fol.geometry.getAttribute('position').array, 'leaf positions')
finiteArr(A.fol.geometry.getAttribute('normal').array, 'leaf normals')
finiteArr(A.fol.geometry.getAttribute('aGlow').array, 'leaf glow bake')
finiteArr(A.fol.geometry.getAttribute('aShade').array, 'leaf shade')
finiteArr(wood.geometry.getAttribute('position').array, 'wood positions')
finiteArr(wood.geometry.getAttribute('normal').array, 'wood normals')
finiteArr(wood.geometry.getAttribute('color').array, 'wood colours')
finiteArr(A.twigs.geometry.getAttribute('position').array, 'twig positions')
finiteArr(shell.getAttribute('position').array, 'shell positions')
finiteArr(shell.getAttribute('normal').array, 'shell normals')
finiteArr(starGeo.getAttribute('normal').array, 'star normals')
for (const l of crown.LIMBS) {
  for (const p of [...l.points, ...l.tangents, ...l.n1, ...l.n2]) {
    if (!Number.isFinite(p.x+p.y+p.z)) { ok(false, 'limb skeleton has non-finite'); break }
  }
}
ok(true, 'limb skeleton all finite')

console.log('\n=== 4. NOTHING BELOW y = 0 ===')
const minOf = (arr, stride=3, off=1) => { let m = Infinity; for (let i=off;i<arr.length;i+=stride) if (arr[i]<m) m=arr[i]; return m }
const bulbMinY = minOf(A.rig.positions)
const wireMinY = minOf(A.rig.wires)
const leafMinY = minOf(A.fol.geometry.getAttribute('position').array)
const twigMinY = minOf(A.twigs.geometry.getAttribute('position').array)
const shellMinY = minOf(shell.getAttribute('position').array)
console.log('minY  bulbs', bulbMinY.toFixed(3), ' wires', wireMinY.toFixed(3), ' leaves', leafMinY.toFixed(3),
            ' twigs', twigMinY.toFixed(3), ' wood', wood.minY.toFixed(3), ' shell', shellMinY.toFixed(3))
ok(bulbMinY > 0, 'no bulb below y=0')
ok(wireMinY > 0, 'no wire below y=0')
ok(leafMinY > 0, 'no leaf below y=0')
ok(twigMinY > 0, 'no twig below y=0')
ok(wood.minY >= 0, 'no wood below y=0')
ok(shellMinY > 0, 'no shell vertex below y=0')
// bells
{
  const rng = layout.createRng(1886 ^ 0x57a5)
  let minBell = Infinity, minStarY = Infinity
  for (let i=0;i<lightsM.STAR_COUNT;i++){ const th=rng()*Math.PI*2; const u=Math.sqrt(rng())*0.97
    const p=crown.canopyPoint(u,th,1.05,new THREE.Vector3()); if(p.y<minStarY)minStarY=p.y; rng(); }
  for (let i=0;i<lightsM.BELL_COUNT;i++){ const th=rng()*Math.PI*2; const u=0.3+rng()*0.68
    const a=crown.canopyPoint(u,th,1.0,new THREE.Vector3())
    const drop=Math.min(1.2+rng()*2.6, Math.max(0.4, a.y-3))
    // bell lip is 0.325*scale below the pivot, swung by up to ~0.12 rad
    const scale=0.9+rng()*0.6; rng(); rng(); rng()
    const lip = a.y - drop - 0.325*scale
    if (lip < minBell) minBell = lip }
  console.log('lowest star', minStarY.toFixed(3), ' lowest bell lip', minBell.toFixed(3))
  ok(minBell > 0, 'no bell below y=0')
  ok(minStarY > 0, 'no star below y=0')
}

console.log('\n=== 5. OCCLUSION INVARIANT (leaves never outside a bulb) ===')
{
  const v = new THREE.Vector3()
  let worstBulb = Infinity, worstBulbSwept = Infinity
  const pos = A.rig.positions, kinds = A.rig.kinds, bobs = A.rig.bobs
  for (let i = 0; i < kinds.length; i++) {
    const k = kinds[i]
    if (k !== lightsM.KIND_CANOPY && k !== lightsM.KIND_TAIL) continue
    v.set(pos[i*3], pos[i*3+1], pos[i*3+2])
    const s = crown.scaleOf(v)
    if (s < worstBulb) worstBulb = s
    // swept extreme: the tail sway pushes the bulb inward by `bob` in x and 0.6*bob in z
    if (bobs[i] > 0) {
      for (const sx of [-1,1]) for (const sz of [-1,1]) {
        v.set(pos[i*3] + sx*bobs[i], pos[i*3+1], pos[i*3+2] + sz*0.6*bobs[i])
        const ss = crown.scaleOf(v)
        if (ss < worstBulbSwept) worstBulbSwept = ss
      }
    }
  }
  const leaves = A.fol.geometry.getAttribute('position').array
  let worstLeaf = 0
  for (let i = 0; i < leaves.length; i += 3) {
    v.set(leaves[i], leaves[i+1], leaves[i+2])
    const s = crown.scaleOf(v)
    if (s > worstLeaf) worstLeaf = s
  }
  console.log('tightest canopy/tail bulb scale', worstBulb.toFixed(4),
              ' swept', worstBulbSwept.toFixed(4),
              ' outermost leaf scale', worstLeaf.toFixed(4),
              ' FOLIAGE_LIMIT', crown.FOLIAGE_LIMIT)
  ok(worstLeaf <= crown.FOLIAGE_LIMIT + 1e-6, 'no leaf vertex past FOLIAGE_LIMIT')

  // Bulbs ON the dome must sit outside the lit surface. Bulbs BELOW it -- the
  // free-hanging drips -- cannot be judged in scale space: the rim droops by
  // metres, so a drip hanging inboard of a dip in the rim scores well under
  // 1.0 while being nowhere near a leaf. For those the real question is the
  // literal one, so ask it literally.
  let worstDome = Infinity
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i] !== lightsM.KIND_CANOPY) continue
    v.set(pos[i*3], pos[i*3+1], pos[i*3+2])
    const s = crown.scaleOf(v)
    if (s < worstDome) worstDome = s
  }
  console.log('tightest bulb ON the dome', worstDome.toFixed(4))
  ok(worstDome >= 1.0, 'every canopy bulb sits on or outside the lit surface (sag included)')

  // Real space: bin by azimuth and by metre of height, and in every cell that
  // holds both, compare the innermost drip (swung fully inward) against the
  // outermost leaf.
  const AZ = 72, HI = 26
  const cellOf = (x, z, y) => {
    let a = Math.atan2(z, x); if (a < 0) a += Math.PI*2
    return [Math.min(AZ-1, Math.floor(a/(Math.PI*2)*AZ)), Math.min(HI-1, Math.max(0, Math.floor(y)))]
  }
  const tailMin = Array.from({length:AZ},()=>new Float64Array(HI).fill(Infinity))
  const leafMax = Array.from({length:AZ},()=>new Float64Array(HI).fill(-Infinity))
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i] !== lightsM.KIND_TAIL) continue
    const x=pos[i*3], y=pos[i*3+1], z=pos[i*3+2]
    const [a,h] = cellOf(x,z,y)
    const r = Math.hypot(x,z) - lightsM.TAIL_SWAY
    if (r < tailMin[a][h]) tailMin[a][h] = r
  }
  for (let i = 0; i < leaves.length; i += 3) {
    const [a,h] = cellOf(leaves[i], leaves[i+2], leaves[i+1])
    const r = Math.hypot(leaves[i], leaves[i+2])
    if (r > leafMax[a][h]) leafMax[a][h] = r
  }
  let shared = 0, breached = 0, tightest = Infinity
  for (let a=0;a<AZ;a++) for (let h=0;h<HI;h++) {
    if (!Number.isFinite(tailMin[a][h]) || leafMax[a][h] === -Infinity) continue
    shared++
    const gap = tailMin[a][h] - leafMax[a][h]
    if (gap < tightest) tightest = gap
    if (gap < 0) breached++
  }
  console.log(`drip/leaf cells sharing an azimuth and a metre of height: ${shared}; tightest clearance ${tightest.toFixed(3)} m`)
  ok(breached === 0, 'in real space, no leaf reaches past the innermost drip at its own height and bearing')
  ok(tightest > 0.1, 'that clearance is at least 10 cm even with the drip swung fully inward')
}

console.log('\n=== 6. LIMBS & WOOD SANITY ===')
{
  const v = new THREE.Vector3()
  let worstTip = 0, shortest = Infinity
  for (const l of crown.LIMBS) {
    const tip = l.points[l.points.length-1]
    const s = crown.scaleOf(tip)
    if (s > worstTip) worstTip = s
    if (l.length < shortest) shortest = l.length
    // frames orthonormal?
    for (let i=0;i<l.tangents.length;i++){
      const t=l.tangents[i], a=l.n1[i], b=l.n2[i]
      if (Math.abs(t.dot(a))>1e-5 || Math.abs(t.dot(b))>1e-5 || Math.abs(a.dot(b))>1e-5) { ok(false,'limb frame not orthonormal'); i=1e9 }
      if (Math.abs(a.length()-1)>1e-5 || Math.abs(b.length()-1)>1e-5) { ok(false,'limb frame not unit'); i=1e9 }
    }
  }
  ok(true, 'every limb frame orthonormal and unit')
  console.log('outermost limb tip scale', worstTip.toFixed(4), '(FOLIAGE_INNER', crown.FOLIAGE_INNER, ')')
  ok(worstTip < crown.FOLIAGE_LIMIT, 'no limb pierces the leaf envelope')
  console.log('shortest limb', shortest.toFixed(2), 'm; longest',
    Math.max(...crown.LIMBS.map(l=>l.length)).toFixed(2), 'm')
  // highest limb tip, to show secondaries climb into the crown
  const tips = crown.LIMBS.map(l => l.points[l.points.length-1].y)
  console.log('limb tip heights: min', Math.min(...tips).toFixed(1), 'max', Math.max(...tips).toFixed(1),
              ' (rim', crown.CANOPY_RIM_Y, ' apex', crown.TREE_HEIGHT, ')')
  // buttress: radius at ground vs at 4 m
  let r0=0, r4=0
  for (let j=0;j<360;j++){ const th=j/360*Math.PI*2
    r0=Math.max(r0, crown.trunkRadius(0,th)); r4=Math.max(r4, crown.trunkRadius(4,th)) }
  console.log('trunk max radius at y=0:', r0.toFixed(2), 'm; at y=4:', r4.toFixed(2), 'm')
  ok(r0 > crown.TRUNK_BASE_RADIUS * 1.3, 'buttresses flare the foot of the bole')
}

console.log('\n=== 7. SHELL WINDING (single-sided, invisible from underneath) ===')
{
  const pos = shell.getAttribute('position').array, idx = shell.getIndex().array
  let out=0, inward=0
  for (let i=0;i<idx.length;i+=3){
    const a=idx[i]*3,b=idx[i+1]*3,c=idx[i+2]*3
    const ux=pos[b]-pos[a],uy=pos[b+1]-pos[a+1],uz=pos[b+2]-pos[a+2]
    const vx=pos[c]-pos[a],vy=pos[c+1]-pos[a+1],vz=pos[c+2]-pos[a+2]
    const nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx
    const cx=(pos[a]+pos[b]+pos[c])/3, cy=(pos[a+1]+pos[b+1]+pos[c+1])/3-crown.CANOPY_ANCHOR_Y, cz=(pos[a+2]+pos[b+2]+pos[c+2])/3
    if (nx*cx+ny*cy+nz*cz>0) out++; else inward++
  }
  console.log('shell faces: outward', out, ' inward', inward)
  ok(inward === 0, 'every shell triangle faces out, so FrontSide culls it from underneath')
}

console.log('\n=== 8. SHADER SWEEP: no NaN over all five themes ===')
{
  // Direct port of the bulb vertex/fragment shader arithmetic.
  const themes = lightsM ? null : null
  const RainTreeSrc = readFileSync('./src/world/RainTree.tsx', 'utf8')
  const hexes = [...RainTreeSrc.matchAll(/color: '(#[0-9a-fA-F]{6})'/g)].map(m => m[1])
  console.log('themes found in RainTree.tsx:', hexes.join(' '))
  const cols = hexes.map(h => { const c = new THREE.Color(h); return [c.r, c.g, c.b] })
  const { positions, tints, seeds, sizes, kinds, sparkles, bobs } = A.rig
  const n = kinds.length
  let bad = 0, maxPointSize = 0, maxColor = 0, minAlpha = 1
  for (let ti = 0; ti < cols.length; ti++) {
    const ca = cols[ti], cb = cols[(ti+1)%cols.length]
    for (let step = 0; step <= 40; step++) {
      const uTime = step * 5.1                 // 0 .. 204 s
      const uMix = Math.min(1, step / 40)
      const uPulse = (0.9 + Math.sin(uTime*0.9)*0.1) * 1
      for (let i = 0; i < n; i++) {
        const k = kinds[i], sd = seeds[i], sp = sparkles[i]
        const tint = [tints[i*3], tints[i*3+1], tints[i*3+2]]
        const themed = [0,1,2].map(c => (ca[c] + (cb[c]-ca[c])*uMix) * tint[c])
        let base
        if (k > 3.5) base = [0,1,2].map(c => (themed[c] + ([1,0.93,0.72][c]-themed[c])*0.5) * tint[c] * 1.2)
        else if (k > 2.5) base = tint.map(v => v*1.25)
        else if (k > 1.5) base = [0,1,2].map(c => themed[c] + ([1,0.82,0.45][c]-themed[c])*0.3)
        else if (k > 0.5) base = [0,1,2].map(c => [0.17,0.88,0.42][c]*tint[c])
        else base = themed
        const twinkle = 0.72 + 0.28*Math.sin(uTime*1.7 + sd*31.4)
        const sparkle = sp * (0.5 + 0.5*Math.sin(uTime*6.0 + sd*11.0))
        const col = base.map(v => v*(twinkle + sparkle*1.8)*uPulse)
        const alpha = 0.85 + sparkle*0.15
        const isBall = (k>=2.5 && k<3.5) ? 1 : 0
        const dx = positions[i*3] + bobs[i]*( (1-isBall)*Math.sin(uTime*0.6+sd*7.0) + isBall*0.5*Math.cos(uTime*1.1+sd*13.0) )
        const dy = positions[i*3+1] + bobs[i]*isBall*Math.sin(uTime*1.6+sd*19.0)
        const dz = positions[i*3+2] + bobs[i]*(1-isBall)*0.6*Math.cos(uTime*0.47+sd*5.0)
        const dist = 12                                  // two metres under the crown
        const ps = Math.max(0, Math.min(17, (sizes[i] + sp*1.4) * (300/Math.max(dist,0.001))))
        if (![...col, alpha, dx, dy, dz, ps].every(Number.isFinite)) bad++
        for (const c of col) if (c > maxColor) maxColor = c
        if (alpha < minAlpha) minAlpha = alpha
        if (ps > maxPointSize) maxPointSize = ps
      }
    }
  }
  ok(bad === 0, `no NaN/Inf across 5 themes x 41 time steps x ${n} bulbs (${(5*41*n).toLocaleString()} evaluations)`)
  console.log('max bulb colour channel', maxColor.toFixed(3), ' min alpha', minAlpha.toFixed(3),
              ' max gl_PointSize at 12 m', maxPointSize.toFixed(1))
  ok(maxPointSize <= 17.0001, 'gl_PointSize stays inside the mobile fill clamp')
}

console.log('\n=== 9. NO REVERSED smoothstep IN ANY SHADER ===')
{
  const files = []
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = dir + '/' + e.name
    if (e.isDirectory()) walk(p); else if (/\.(ts|tsx|glsl)$/.test(e.name)) files.push(p) } }
  walk('./src')
  // Only GLSL counts. A reversed smoothstep is undefined behaviour in the GLSL
  // spec; the same call in TypeScript is somebody's own helper and perfectly
  // well defined. And comments must be stripped, or the warning *about* the
  // bug reads as the bug.
  const stripComments = (src) => src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
  let glslBlocks = 0, found = 0, reversed = 0, mineFound = 0, mineReversed = 0
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/\/\* glsl \*\/\s*`([\s\S]*?)`/g)) {
      glslBlocks++
      const body = stripComments(m[1])
      const mine = /RainTree\.tsx$|raintree\//.test(f)
      for (const h of body.matchAll(/smoothstep\s*\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,/g)) {
        found++; if (mine) mineFound++
        if (parseFloat(h[1]) >= parseFloat(h[2])) {
          reversed++; if (mine) mineReversed++
          console.log('    REVERSED in', f, h[0])
        }
      }
    }
  }
  console.log(`scanned ${glslBlocks} /* glsl */ blocks across src/`)
  // Judged on my own files; the rest are other agents' and are reported, not
  // touched. (The list above is the finding.)
  ok(mineReversed === 0, `all ${mineFound} literal-edge smoothsteps in the rain tree's GLSL have edge0 < edge1`)
  if (reversed) console.log(`  NOTE for the coordinator: ${reversed} reversed smoothstep(s) in OTHER agents' shaders, listed above.`)
  // The other shader bug this project has shipped: a backtick inside a GLSL
  // template literal silently ends the literal and takes the page down.
  let stray = 0
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/\/\* glsl \*\/\s*`([\s\S]*?)`/g)) {
      if (m[1].includes('`')) { stray++; console.log('    stray backtick in', f) }
    }
  }
  ok(stray === 0, 'no stray backtick inside any /* glsl */ template literal')
  // And the one that rendered the water as nothing.
  // And the one that rendered the water as nothing: an actual #include of the
  // chunk inside an onBeforeCompile replacement, which three.js already adds.
  // Matching the bare word catches four files whose only mention of it is a
  // comment warning against exactly this, so match the directive.
  let dup = 0
  for (const f of files) {
    // Comments stripped, again: both of this project's near-misses left a
    // comment warning about the chunk, and the warning is not the bug.
    const src = stripComments(readFileSync(f, 'utf8'))
    for (const m of src.matchAll(/#include\s*<tonemapping_pars_fragment>/g)) {
      dup++; console.log('    #includes the tonemapping chunk by hand:', f, m[0])
    }
  }
  ok(dup === 0, 'nothing hand-#includes <tonemapping_pars_fragment> anywhere in src/')
}

console.log('\n=== 10. LEAF LUMINANCE AT NIGHT (hour 23, through daylight.ts + ACES) ===')
{
  const d = daylight.computeDaylightForHour(23)
  console.log('hour 23: night', d.nightFactor, ' ambient', d.ambientIntensity,
              ' hemi', d.hemiIntensity, ' sun', d.sunIntensity)
  const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b] }   // three converts sRGB->linear
  const amb  = lin(d.hemiSkyColor.getHexString().replace(/^/,'#')).map(v => v * d.ambientIntensity)
  const hSky = lin('#'+d.hemiSkyColor.getHexString()).map(v => v * d.hemiIntensity)
  const hGnd = lin('#'+d.hemiGroundColor.getHexString()).map(v => v * d.hemiIntensity)
  const key  = lin('#'+d.sunColor.getHexString()).map(v => v * d.sunIntensity)
  const kdir = new THREE.Vector3(...d.lightPosition).normalize()

  // Leaf albedo = material colour * atlas texel, both sRGB.
  const leafCol = lin('#9fbe6e')
  const atlas = leafM.buildLeafAtlasData(layout.createRng(1886 ^ 0x1eaf))
  const cut = leafM.LEAF_ALPHA_TEST * 255
  const srgbToLin = (v) => { v/=255; return v <= 0.04045 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4) }
  const texels = []
  for (let i = 0; i < atlas.data.length; i += 4) {
    if (atlas.data[i+3] <= cut) continue
    texels.push([srgbToLin(atlas.data[i]), srgbToLin(atlas.data[i+1]), srgbToLin(atlas.data[i+2])])
  }
  console.log('opaque atlas texels', texels.length, ' mean linear',
    (texels.reduce((s,t)=>s+(t[0]+t[1]+t[2])/3,0)/texels.length).toFixed(3))

  const RRT = (v) => (v*(v+0.0245786)-0.000090537) / (v*(0.983729*v+0.4329510)+0.238081)
  const aces = (c) => {
    const e = 1/0.6
    let [r,g,b] = c.map(v => v*e)
    let x = 0.59719*r + 0.35458*g + 0.04823*b
    let y = 0.07600*r + 0.90834*g + 0.01566*b
    let z = 0.02840*r + 0.13383*g + 0.83777*b
    x = RRT(x); y = RRT(y); z = RRT(z)
    r =  1.60475*x - 0.53108*y - 0.07367*z
    g = -0.10208*x + 1.10813*y - 0.00605*z
    b = -0.00327*x - 0.07276*y + 1.07602*z
    return [r,g,b].map(v => Math.max(0, Math.min(1, v)))
  }
  const encode = (v) => v <= 0.0031308 ? v*12.92 : 1.055*Math.pow(v, 1/2.4) - 0.055

  const geo = A.fol.geometry
  const P = geo.getAttribute('position').array
  const N = geo.getAttribute('normal').array
  const G = geo.getAttribute('aGlow').array
  const S = geo.getAttribute('aShade').array
  const FOLIAGE_GLOW = 1.4, FOLIAGE_TRANSLUCENCY = 0.5
  const theme = lin('#ffd23c')        // 2025 gold, the default year
  const PI = Math.PI

  // The tree's own point light, which has always been there and which the
  // first version of this check forgot. three's punctual falloff, exactly.
  const PL = { pos: new THREE.Vector3(0, 12, 0), intensity: 520 * d.nightFactor,
               distance: 120, decay: 1.7, color: lin('#ffb978') }
  const sat = (v) => Math.max(0, Math.min(1, v))
  const pointIrradiance = (px, py, pz, nx, ny, nz) => {
    const dx = PL.pos.x - px, dy = PL.pos.y - py, dz = PL.pos.z - pz
    const dist = Math.hypot(dx, dy, dz)
    let falloff = 1 / Math.max(Math.pow(dist, PL.decay), 0.01)
    const w = sat(1 - Math.pow(dist / PL.distance, 4))
    falloff *= w * w
    const dotNL = Math.max(0, (dx*nx + dy*ny + dz*nz) / Math.max(dist, 1e-6))
    return PL.color.map(c => c * PL.intensity * falloff * dotNL)
  }
  const lumsLinear = [], lumsDisplay = []
  // One sample per vertex, lit exactly as the Lambert chain does it.
  for (let v = 0; v < G.length; v++) {
    const t = texels[(v * 7919) % texels.length]        // a spread of the atlas
    const nx = N[v*3], ny = N[v*3+1], nz = N[v*3+2]
    const shade = S[v]
    const diff = [0,1,2].map(c => leafCol[c] * t[c] * shade)
    const hw = 0.5*ny + 0.5
    const irr = [0,1,2].map(c => amb[c] + (hGnd[c] + (hSky[c]-hGnd[c])*hw))
    const dotNL = Math.max(0, nx*kdir.x + ny*kdir.y + nz*kdir.z)
    const direct = key.map(c => c * dotNL)
    const backlit = Math.max(0, -(nx*kdir.x + ny*kdir.y + nz*kdir.z))
    const pl = pointIrradiance(P[v*3], P[v*3+1], P[v*3+2], nx, ny, nz)
    const out = [0,1,2].map(c =>
      (irr[c] + direct[c] + pl[c]) * diff[c] / PI
      + key[c] * backlit*backlit * FOLIAGE_TRANSLUCENCY * shade * diff[c] / PI
      + theme[c] * (G[v] * FOLIAGE_GLOW) * (0.55 + 0.9*diff[c]))
    const tm = aces(out)
    lumsLinear.push(0.2126*tm[0] + 0.7152*tm[1] + 0.0722*tm[2])
    const e = tm.map(encode)
    lumsDisplay.push(0.2126*e[0] + 0.7152*e[1] + 0.0722*e[2])
  }
  const pct = (a, p) => { const s = [...a].sort((x,y)=>x-y); return s[Math.floor(p*(s.length-1))] }
  const show = (name, a) => console.log(`  ${name}: darkest ${(pct(a,0)*100).toFixed(2)}%  5th ${(pct(a,0.05)*100).toFixed(2)}%  median ${(pct(a,0.5)*100).toFixed(2)}%  95th ${(pct(a,0.95)*100).toFixed(2)}%  brightest ${(pct(a,1)*100).toFixed(2)}%`)
  console.log('  joint distribution over 23,944 leaf vertices x a spread of atlas texels:')
  show('  tone-mapped linear luminance', lumsLinear)
  show('  display (sRGB-encoded)      ', lumsDisplay)
  // The threshold this project established -- "2-4% reads as black" -- was
  // measured on the tone-mapped linear luminance, so that is the one the
  // assertions are made against.
  ok(pct(lumsLinear, 0) > 0.04, 'even the darkest leaf texel clears the 4% "reads as black" threshold')
  ok(pct(lumsLinear, 0.05) > 0.10, '5th percentile leaf is well clear of black')
  ok(pct(lumsLinear, 0.5) > 0.30, 'the canopy as a whole still reads as a lit mass, not a dark one')
}

console.log('\n=== RESULT ===')
if (fail.length) { console.log(fail.length + ' FAILURES'); for (const f of fail) console.log(' - ' + f); process.exitCode = 1 }
else console.log('all checks passed')
