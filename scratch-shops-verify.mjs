import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true })

const THREE = await jiti.import('three')
const L = await jiti.import('./src/world/shops/stallLayout.ts')
const B = await jiti.import('./src/world/shops/stallBuild.ts')
const W = await jiti.import('./src/world/shops/vendorWork.ts')
const RIG = await jiti.import('./src/world/stage/humanRig.ts')
const { computeDaylightForHour } = await jiti.import('./src/world/daylight.ts')
const { settingsForNight } = await jiti.import('./src/world/grade/bloom.ts')

const { Color, Vector3 } = THREE
let failures = 0
const check = (ok, label, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`)
}

/* ===================================================== 1. the layout ===== */
const SEED = 3112
const sites = L.stallSites(['veli'], SEED)
const sitesParade = L.stallSites(['parade', 'veli'], SEED)
console.log(`\n--- LAYOUT ---`)
console.log(`veli pitches      ${sites.length}`)
console.log(`with parade       ${sitesParade.length}`)
const byRing = {}
for (const s of sites) byRing[s.ring] = (byRing[s.ring] ?? 0) + 1
console.log('rings            ', JSON.stringify(byRing))
const trades = {}
for (const s of sites) trades[s.kind] = (trades[s.kind] ?? 0) + 1
console.log('trades           ', JSON.stringify(trades))

// Determinism: same seed, same metres, twice.
const again = L.stallSites(['veli'], SEED)
let maxDrift = 0
for (let i = 0; i < sites.length; i++) {
  maxDrift = Math.max(
    maxDrift,
    Math.abs(sites[i].position.x - again[i].position.x),
    Math.abs(sites[i].position.z - again[i].position.z),
    Math.abs(sites[i].yaw - again[i].yaw),
  )
}
check(maxDrift === 0, 'layout is deterministic for a seed', `max drift ${maxDrift}`)
// Clothing, which is ours and not the stage band's.
{
  const rng = (await jiti.import('./src/world/layout.ts')).createRng(99)
  const seen = new Set()
  for (let i = 0; i < 400; i++) {
    const p = W.stallPalette(rng)
    seen.add(p.shirt); seen.add(p.trousers); seen.add(p.hair); seen.add(p.shoe); seen.add(p.skin)
  }
  globalThis.__palette = [...seen]
}
const other = L.stallSites(['veli'], SEED + 1)
check(
  other.some((s, i) => s.position.x !== sites[i].position.x),
  'a different seed gives a different market',
)

/* ---- no pitch intersects another: SAT on the real rectangles ------------ */
function rect(site) {
  // Outer extent of the pitch: the tarpaulin sheet overhangs the frame.
  const halfAlong = site.van ? 2.4 : (L.STALL_WIDTH + 0.2) / 2
  const halfOut = site.van ? 1.1 : L.STALL_DEPTH / 2 + 0.25
  const b = L.stallBasis(site.yaw)
  const corners = []
  for (const [a, o] of [
    [-halfAlong, -halfOut],
    [halfAlong, -halfOut],
    [halfAlong, halfOut],
    [-halfAlong, halfOut],
  ]) {
    corners.push([
      site.position.x + b.rightX * a + b.forwardX * o,
      site.position.z + b.rightZ * a + b.forwardZ * o,
    ])
  }
  return { corners, axes: [[b.rightX, b.rightZ], [b.forwardX, b.forwardZ]] }
}
function overlap(p, q) {
  for (const axis of [...p.axes, ...q.axes]) {
    let pMin = Infinity, pMax = -Infinity, qMin = Infinity, qMax = -Infinity
    for (const c of p.corners) { const d = c[0] * axis[0] + c[1] * axis[1]; pMin = Math.min(pMin, d); pMax = Math.max(pMax, d) }
    for (const c of q.corners) { const d = c[0] * axis[0] + c[1] * axis[1]; qMin = Math.min(qMin, d); qMax = Math.max(qMax, d) }
    if (pMax < qMin || qMax < pMin) return false
  }
  return true
}
const TARP_WIDTH = L.STALL_WIDTH + 0.2
const rects = sites.map(rect)
let collisions = 0
let closestPitch = Infinity
for (let i = 0; i < sites.length; i++) {
  for (let j = i + 1; j < sites.length; j++) {
    if (overlap(rects[i], rects[j])) {
      collisions++
      if (collisions <= 5) {
        console.log(`   overlap ${i} (${sites[i].ring}) x ${j} (${sites[j].ring})`)
      }
    }
    const d = Math.hypot(
      sites[i].position.x - sites[j].position.x,
      sites[i].position.z - sites[j].position.z,
    )
    closestPitch = Math.min(closestPitch, d)
  }
}
check(collisions === 0, 'no pitch overlaps another (tarp extents, SAT)', `${collisions} overlaps`)
console.log(`closest two pitch centres  ${closestPitch.toFixed(3)} m  (pitch is ${L.RUN_PITCH})`)

// Tarpaulin clearance along a run, which is the number the packing rests on.
let minTarpGap = Infinity
for (let i = 0; i + 1 < sites.length; i++) {
  const a = sites[i], b = sites[i + 1]
  if (a.van || b.van) continue
  if (b.runId !== a.runId || b.runIndex !== a.runIndex + 1) continue
  const d = Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z)
  minTarpGap = Math.min(minTarpGap, d - TARP_WIDTH)
}
check(minTarpGap > 0, 'neighbouring tarpaulins clear each other', `min gap ${minTarpGap.toFixed(3)} m`)

/* ---- clearances the comments claim -------------------------------------- */
let nearestToFloor = Infinity
let nearestToParkFence = Infinity
for (const s of sites) {
  nearestToFloor = Math.min(nearestToFloor, s.position.x - 268)
  nearestToParkFence = Math.min(nearestToParkFence, 318 - s.position.x)
}
console.log(`nearest pitch east of the dance floor edge (x=268)   ${nearestToFloor.toFixed(2)} m`)
console.log(`nearest pitch west of the park fence     (x=318)   ${nearestToParkFence.toFixed(2)} m`)
check(nearestToFloor > 3, 'the dance floor keeps its depth', '')
check(nearestToParkFence > 3, 'the park fence is clear', '')

/* ===================================================== 2. the bake ======= */
const market = B.buildStalls(sites, SEED)
const geo = market.geometry
const pos = geo.getAttribute('position').array
const nor = geo.getAttribute('normal').array
const col = geo.getAttribute('color').array
console.log(`\n--- BAKE ---`)
console.log(`triangles (static market)  ${market.triangles}`)
console.log(`vertices                   ${pos.length / 3}`)
console.log(`vertex data                ${((pos.length + nor.length + col.length) * 4 / 1048576).toFixed(2)} MB`)
console.log(`emissive points            ${market.lights.count}`)
console.log(`glow quads                 ${market.glows.length}`)
console.log(`balloons                   ${market.balloons.length}`)
console.log(`boards                     ${market.boards.length}  from ${market.signRequests.length} painted`)
console.log(`vendors / customers        ${market.vendors.length} / ${market.customers.length}`)

let nan = 0
let belowGround = 0
let lowest = Infinity
for (let i = 0; i < pos.length; i += 3) {
  if (!Number.isFinite(pos[i]) || !Number.isFinite(pos[i + 1]) || !Number.isFinite(pos[i + 2])) nan++
  if (pos[i + 1] < lowest) lowest = pos[i + 1]
  if (pos[i + 1] < -1e-6) belowGround++
}
for (let i = 0; i < nor.length; i++) if (!Number.isFinite(nor[i])) nan++
for (let i = 0; i < col.length; i++) if (!Number.isFinite(col[i]) || col[i] < 0) nan++
check(nan === 0, 'no NaN in the baked mesh', `${nan} bad floats`)
check(
  lowest >= -L.POLE_EMBED - 0.0025 && lowest < 0,
  'the only thing under the ground is the embedded pole feet',
  `lowest vertex y = ${lowest.toFixed(5)} m, poles are driven ${L.POLE_EMBED} m`,
)
let shallow = 0
for (let i = 1; i < pos.length; i += 3) {
  if (pos[i] < -0.0025 && pos[i] > -L.POLE_EMBED - 0.0025) shallow++
}
console.log(`vertices below the sand plane: ${belowGround} (all pole feet, ${shallow} of them inside the embed depth)`)

let normalsUnit = 0
for (let i = 0; i < nor.length; i += 3) {
  const len = Math.hypot(nor[i], nor[i + 1], nor[i + 2])
  if (Math.abs(len - 1) > 1e-3) normalsUnit++
}
check(normalsUnit === 0, 'every baked normal is unit length', `${normalsUnit} bad`)

// Lights
let lightBad = 0
let lightLow = Infinity
let lightHigh = -Infinity
for (let i = 0; i < market.lights.count; i++) {
  const x = market.lights.positions[i * 3]
  const y = market.lights.positions[i * 3 + 1]
  const z = market.lights.positions[i * 3 + 2]
  if (![x, y, z, market.lights.sizes[i], market.lights.seeds[i], market.lights.kinds[i]].every(Number.isFinite)) lightBad++
  if (market.lights.sizes[i] <= 0) lightBad++
  lightLow = Math.min(lightLow, y)
  lightHigh = Math.max(lightHigh, y)
}
check(lightBad === 0, 'no NaN or zero-size emissive point', `${lightBad} bad`)
check(lightLow > 0.3, 'no emissive point at or under the ground', `lowest ${lightLow.toFixed(3)} m`)
console.log(`emissive points span y ${lightLow.toFixed(2)} .. ${lightHigh.toFixed(2)} m (steam rises 0.95 m above its anchor)`)
const kindTally = {}
for (let i = 0; i < market.lights.count; i++) {
  const k = market.lights.kinds[i]
  kindTally[k] = (kindTally[k] ?? 0) + 1
}
console.log(`by kind  bulb ${kindTally[0] ?? 0}  flame ${kindTally[1] ?? 0}  ember ${kindTally[2] ?? 0}  steam ${kindTally[3] ?? 0}`)

// Tallest thing, against the rain tree's 6.97 m rim.
let tallest = -Infinity
for (let i = 1; i < pos.length; i += 3) tallest = Math.max(tallest, pos[i])
const balloonTop = market.balloons.reduce((m, b) => Math.max(m, b.anchor.y + b.offset.y + b.radius * 1.22), 0)
console.log(`tallest baked vertex  ${tallest.toFixed(3)} m   tallest balloon ${balloonTop.toFixed(3)} m`)
check(Math.max(tallest, balloonTop, lightHigh + 0.95) < 6.97, 'everything clears the canopy rim at 6.97 m')
check(Math.max(tallest, balloonTop) <= L.STALL_MAX_HEIGHT + 0.001, 'STALL_MAX_HEIGHT is honest', `claims ${L.STALL_MAX_HEIGHT}, is ${Math.max(tallest, balloonTop).toFixed(3)}`)

// Determinism of the bake, byte for byte.
const market2 = B.buildStalls(L.stallSites(['veli'], SEED), SEED)
const pos2 = market2.geometry.getAttribute('position').array
let bakeDrift = 0
for (let i = 0; i < pos.length; i++) bakeDrift = Math.max(bakeDrift, Math.abs(pos[i] - pos2[i]))
check(bakeDrift === 0 && pos2.length === pos.length, 'the bake is deterministic', `max drift ${bakeDrift}`)

/* ===================================================== 3. the people ===== */
console.log(`\n--- PEOPLE ---`)
// Nobody shares a spot with anybody else, and nobody stands in a stall.
const people = [
  ...market.vendors.map((v) => ({ ...v, who: 'vendor' })),
  ...market.customers.map((c) => ({ ...c, who: 'customer' })),
]
let closestPair = Infinity
let tooClose = 0
for (let i = 0; i < people.length; i++) {
  for (let j = i + 1; j < people.length; j++) {
    const d = Math.hypot(people[i].x - people[j].x, people[i].z - people[j].z)
    if (d < closestPair) closestPair = d
    // 0.46 m centre to centre is shoulder against shoulder for a 1.70 m adult.
    if (d < 0.46) {
      tooClose++
      if (tooClose <= 4) console.log(`   ${people[i].who}@${people[i].stall} and ${people[j].who}@${people[j].stall} are ${d.toFixed(3)} m apart`)
    }
  }
}
check(tooClose === 0, 'no two people occupy the same ground', `closest pair ${closestPair.toFixed(3)} m`)

let inAStall = 0
let tightestToFrame = Infinity
for (const person of people) {
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i]
    // A person standing BEHIND the counter is the vendor of that pitch, which
    // is the one case where being inside the frame is correct.
    if (person.who === 'vendor' && person.stall === i) continue
    const b = L.stallBasis(site.yaw)
    const dx = person.x - site.position.x
    const dz = person.z - site.position.z
    const along = Math.abs(dx * b.rightX + dz * b.rightZ)
    const out = dx * b.forwardX + dz * b.forwardZ
    const halfAlong = site.van ? 2.4 : L.STALL_WIDTH / 2
    const halfOut = site.van ? 1.1 : L.STALL_DEPTH / 2
    // Signed clearance to the frame box, with a 0.2 m shoulder.
    const dAlong = along - halfAlong
    const dOut = Math.abs(out) - halfOut
    const clearance = Math.max(dAlong, dOut)
    if (clearance < 0.2) {
      inAStall++
      if (inAStall <= 4) console.log(`   ${person.who}@${person.stall} is ${clearance.toFixed(3)} m from pitch ${i}'s frame`)
    }
    if (clearance < tightestToFrame) tightestToFrame = clearance
  }
}
check(inAStall === 0, 'no customer stands inside a pitch', `tightest clearance ${tightestToFrame.toFixed(3)} m`)

/* ---- do the hands reach? ------------------------------------------------ */
// The rig's own reach: (upperArm + forearm) * 0.985, past which clampToReach
// pulls the hand short and the vendor mimes.
const REACH = (RIG.BODY.upperArm + RIG.BODY.forearm) * 0.985
const crafts = ['pour', 'fry', 'turn', 'scoop', 'spin', 'wrap']
const frame = W.createVendorFrame()
const pose = RIG.createPose()
const worst = {}
let poseNan = 0
let poseBelow = 0
let overReach = 0
const SAMPLES = 24000
for (const craft of crafts) {
  let maxShoulder = 0
  let maxPropGap = 0
  let working = 0
  let money = 0
  for (let s = 0; s < SAMPLES; s++) {
    const time = (s / SAMPLES) * 600
    const phase = (s * 0.618) % (Math.PI * 2)
    W.poseVendor(pose, craft, time, phase, frame)
    if (frame.activity === 'money') money++
    else working++
    for (const key of Object.keys(pose)) {
      const v = pose[key]
      if (v && typeof v === 'object' && 'x' in v) {
        if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) poseNan++
        if (v.y < -1e-6) poseBelow++
      } else if (!Number.isFinite(v)) poseNan++
    }
    // Reach BEFORE the rig clamps it: frame.reach. Measuring after poseArms
    // reads exactly the clamp every time and proves nothing.
    maxShoulder = Math.max(maxShoulder, frame.reach)
    // Does the working hand actually touch the thing it is working on? A
    // two-handed job (rolling a cob, folding a cone) is held BETWEEN the hands,
    // so the thing to compare is the midpoint, not either hand.
    let gap
    if (frame.hand === 'both') {
      gap = Math.hypot(
        (pose.handLeft.x + pose.handRight.x) / 2 - frame.prop.x,
        (pose.handLeft.y + pose.handRight.y) / 2 - frame.prop.y,
        (pose.handLeft.z + pose.handRight.z) / 2 - frame.prop.z,
      )
    } else {
      const hand = frame.hand === 'left' ? pose.handLeft : pose.handRight
      gap = Math.hypot(hand.x - frame.prop.x, hand.y - frame.prop.y, hand.z - frame.prop.z)
    }
    maxPropGap = Math.max(maxPropGap, gap)
  }
  worst[craft] = { maxShoulder, maxPropGap, working, money }
  if (maxShoulder > REACH + 1e-6) overReach++
  const pct = ((money / SAMPLES) * 100).toFixed(0)
  console.log(
    `${craft.padEnd(6)} reach max ${maxShoulder.toFixed(4)} m (limit ${REACH.toFixed(4)})` +
    `   hand-to-prop max ${maxPropGap.toFixed(4)} m   taking money ${pct}% of the time`,
  )
}
check(poseNan === 0, 'no NaN in any vendor joint over a 600 s sweep', `${poseNan} bad`)
check(poseBelow === 0, 'no vendor joint below y = 0', `${poseBelow} below`)
check(overReach === 0, 'every vendor hand is within the rig reach, so none mimes')
check(
  crafts.every((c) => worst[c].maxPropGap < 0.02),
  'every working hand stays on its prop',
  `worst ${Math.max(...crafts.map((c) => worst[c].maxPropGap)).toFixed(4)} m`,
)
check(
  crafts.every((c) => worst[c].money > 0 && worst[c].working > 0),
  'every vendor both works and takes money',
)

/* ---- customers ---------------------------------------------------------- */
let custNan = 0
let custBelow = 0
let custReach = 0
let maxCustReach = 0
for (const role of ['served', 'waiting', 'leaving']) {
  for (let s = 0; s < 8000; s++) {
    const time = (s / 8000) * 600
    const phase = (s * 0.618) % (Math.PI * 2)
    const walk = (s * 0.0137) % 1
    W.poseCustomer(pose, role, time, phase, walk, s % 2 === 0)
    for (const key of Object.keys(pose)) {
      const v = pose[key]
      if (v && typeof v === 'object' && 'x' in v) {
        if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) custNan++
        if (v.y < -1e-6) custBelow++
      } else if (!Number.isFinite(v)) custNan++
    }
    const raw = W.poseCustomer(pose, role, time, phase, walk, s % 2 === 0)
    maxCustReach = Math.max(maxCustReach, raw)
    if (raw > REACH + 1e-6) custReach++
  }
}
check(custNan === 0, 'no NaN in any customer joint', `${custNan} bad`)
check(custBelow === 0, 'no customer joint below y = 0', `${custBelow} below`)
check(custReach === 0, 'every customer hand is within reach', `max ${maxCustReach.toFixed(4)} m`)

/* ---- does the handover actually meet? ----------------------------------- */
// The vendor's handover point and the served customer's reaching hand, both in
// world metres, must end up in the same place -- otherwise the glass passes
// through the counter and nobody is handing anybody anything.
{
  const site = sites.find((s) => !s.van)
  const b = L.stallBasis(site.yaw)
  const toWorld = (ox, oz, originOut, originAlong, flip) => {
    // A point in a figure's own frame, where the figure stands at
    // (originAlong, originOut) in the stall's frame facing +out or -out.
    const localAlong = flip ? -ox : ox
    const localOut = flip ? -oz : oz
    const along = originAlong + localAlong
    const out = originOut + localOut
    return {
      x: site.position.x + b.rightX * along + b.forwardX * out,
      z: site.position.z + b.rightZ * along + b.forwardZ * out,
    }
  }
  const vendorHand = toWorld(L.PROP.handover.x, L.PROP.handover.z, L.VENDOR_STAND_OUT, 0, false)
  const station = L.STALL_STATIONS[0]
  W.poseCustomer(pose, 'served', 3.1, 0, 0, true)
  const custHand = toWorld(pose.handLeft.x, pose.handLeft.z, station.out, station.along, true)
  const gap = Math.hypot(vendorHand.x - custHand.x, vendorHand.z - custHand.z)
  const heightGap = Math.abs(L.PROP.handover.y - pose.handLeft.y)
  console.log(`handover: vendor hand to customer hand  ${gap.toFixed(3)} m in plan, ${heightGap.toFixed(3)} m in height`)
  check(gap < 0.35 && heightGap < 0.2, 'the goods change hands over the counter, not through it')
}

/* ---- the leaver's circuit never enters a pitch -------------------------- */
{
  const CENTRE_OUT = 3.6, RAD_ALONG = 2.0, RAD_OUT = 1.3
  let worstClear = Infinity
  for (let i = 0; i < sites.length; i++) {
    for (let s = 0; s < 360; s++) {
      const a = (s / 360) * Math.PI * 2
      const along = Math.sin(a) * RAD_ALONG
      const out = CENTRE_OUT - Math.cos(a) * RAD_OUT
      const b = L.stallBasis(sites[i].yaw)
      const x = sites[i].position.x + b.rightX * along + b.forwardX * out
      const z = sites[i].position.z + b.rightZ * along + b.forwardZ * out
      for (let j = 0; j < sites.length; j++) {
        const t = sites[j]
        const tb = L.stallBasis(t.yaw)
        const dx = x - t.position.x
        const dz = z - t.position.z
        const ta = Math.abs(dx * tb.rightX + dz * tb.rightZ)
        const to = Math.abs(dx * tb.forwardX + dz * tb.forwardZ)
        const clear = Math.max(ta - (t.van ? 2.4 : L.STALL_WIDTH / 2), to - (t.van ? 1.1 : L.STALL_DEPTH / 2))
        worstClear = Math.min(worstClear, clear)
      }
    }
  }
  check(worstClear > 0.15, 'the walk-away circuit never passes through a pitch', `tightest ${worstClear.toFixed(3)} m`)
}

/* ============================================== 4. night luminance ======= */
console.log(`\n--- NIGHT LUMINANCE, through daylight.ts and ACES filmic ---`)
const lin = (hex) => { const c = new Color(hex); return [c.r, c.g, c.b] }
const PI = Math.PI
const day = computeDaylightForHour(23)
const hemi = [day.hemiSkyColor.r, day.hemiSkyColor.g, day.hemiSkyColor.b]
const sun = [day.sunColor.r, day.sunColor.g, day.sunColor.b]
const Lp = day.lightPosition
const dotNL = Math.max(0, Lp[1] / Math.hypot(Lp[0], Lp[1], Lp[2]))
const irrLit = [0, 1, 2].map((i) => hemi[i] * day.ambientIntensity + hemi[i] * day.hemiIntensity + sun[i] * day.sunIntensity * dotNL)
const irrShade = [0, 1, 2].map((i) => hemi[i] * day.ambientIntensity + hemi[i] * day.hemiIntensity)

function aces(c) {
  const x = c.map((v) => v / 0.6)
  const v = [
    0.59719 * x[0] + 0.35458 * x[1] + 0.04823 * x[2],
    0.07600 * x[0] + 0.90834 * x[1] + 0.01566 * x[2],
    0.02840 * x[0] + 0.13383 * x[1] + 0.83777 * x[2],
  ]
  const f = v.map((t) => (t * (t + 0.0245786) - 0.000090537) / (t * (0.983729 * t + 0.432951) + 0.238081))
  return [
    1.60475 * f[0] - 0.53108 * f[1] - 0.07367 * f[2],
    -0.10208 * f[0] + 1.10813 * f[1] - 0.00605 * f[2],
    -0.00327 * f[0] - 0.07276 * f[1] + 1.07602 * f[2],
  ].map((v2) => Math.min(1, Math.max(0, v2)))
}
const toSrgb = (c) => c.map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 1e-5), 1 / 2.4) - 0.055))
const LUMA = [0.2126, 0.7152, 0.0722]

/** The project's real chain: scene radiance -> tonemap -> sRGB -> night grade. */
function display(radiance, night, additive = [0, 0, 0]) {
  const s = settingsForNight(night)
  let c = radiance.slice()
  const grey = c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]
  c = c.map((v) => grey + (v - grey) * s.saturation)
  const tint = [s.tint.r, s.tint.g, s.tint.b]
  const tinted = c.map((v, i) => v * tint[i])
  const keep = grey / Math.max(tinted[0] * LUMA[0] + tinted[1] * LUMA[1] + tinted[2] * LUMA[2], 1e-5)
  c = c.map((v, i) => v + (tinted[i] * Math.max(keep, 0) - v) * 0.85)
  // Additive passes are raw ShaderMaterial output: they land in the framebuffer
  // AFTER tone mapping and sRGB encoding, which is why they are added here.
  let d = toSrgb(aces(c)).map((v, i) => Math.min(1, v + additive[i]))
  d = d.map((v) => (v - 0.5) * s.contrast + 0.5)
  d = d.map((v) => s.floor + v * (1 - s.floor))
  d = d.map((v) => Math.min(1, Math.max(0, v)))
  return { rgb: d, luma: d[0] * LUMA[0] + d[1] * LUMA[1] + d[2] * LUMA[2] }
}

function surface(hex, shaded, additive) {
  const a = lin(hex)
  const irr = shaded ? irrShade : irrLit
  return display([0, 1, 2].map((i) => (a[i] * irr[i]) / PI), 1, additive)
}

// Every distinct albedo this module bakes, darkest first.
const PAINTS = [
  ['festoon flex       ', '#4a463c'],
  ['van hatch / glazing', '#3f4856'],
  ['toy pegboard       ', '#474e62'],
  ['brazier, burner, tyre', '#45454c'],
  ['blue tarpaulin     ', '#2f6fa8'],
  ['green tarpaulin    ', '#2f8a5a'],
  ['cash tin           ', '#5a4a32'],
  ['dark counter ply   ', '#6b4a2a'],
  ['counter ply        ', '#7a5a35'],
  ['eucalyptus pole    ', '#9a7a50'],
  ['steel pot / rack   ', '#9aa0a6'],
  ['brass urn          ', '#b58a3c'],
  ['grey tarpaulin     ', '#c7c2b4'],
  ['paper / cone       ', '#e2d6b8'],
  ['van body           ', '#f2ece0'],
]
// The additive glow across a stall mouth, at its centre: tint * strength, which
// the shader writes straight into the framebuffer.
const MOUTH = [1.0 * 0.24, 0.68 * 0.24, 0.38 * 0.24]
const POOL = [1.0 * 0.46, 0.68 * 0.46, 0.38 * 0.46]
let darkest = { luma: 1, name: '' }
let darkestGlow = { luma: 1, name: '' }
console.log('                        lit     shadow   shadow+mouth glow')
for (const [name, hex] of PAINTS) {
  const litV = surface(hex, false, [0, 0, 0])
  const shV = surface(hex, true, [0, 0, 0])
  const glowV = surface(hex, true, MOUTH)
  console.log(
    `${name}  ${(litV.luma * 100).toFixed(1).padStart(5)}%  ${(shV.luma * 100).toFixed(1).padStart(5)}%  ${(glowV.luma * 100).toFixed(1).padStart(5)}%`,
  )
  if (shV.luma < darkest.luma) darkest = { luma: shV.luma, name }
  if (glowV.luma < darkestGlow.luma) darkestGlow = { luma: glowV.luma, name }
}
console.log(`\nDARKEST SURFACE, unaided          ${(darkest.luma * 100).toFixed(1)}%  (${darkest.name.trim()})`)
console.log(`DARKEST SURFACE, inside the glow  ${(darkestGlow.luma * 100).toFixed(1)}%  (${darkestGlow.name.trim()})`)
console.log(`ground inside a pool of light, added over whatever is under it: +${(POOL[0] * LUMA[0] + POOL[1] * LUMA[1] + POOL[2] * LUMA[2]) * 100} points of display luminance at its centre`)
check(darkest.luma > 0.04, 'the darkest baked surface is above the 4% "reads as black" line', `${(darkest.luma * 100).toFixed(1)}%`)

// Skin and cloth, because the vendors are the thing you look at.
console.log('\nevery colour a stall person can wear, in shadow under a tarpaulin:')
let darkestCloth = { luma: 1, hex: '' }
for (const hex of globalThis.__palette.sort()) {
  const sh = surface(hex, true, [0, 0, 0])
  const gl = surface(hex, true, MOUTH)
  console.log(`  ${hex}  ${(sh.luma * 100).toFixed(1).padStart(5)}%   with the stall glow ${(gl.luma * 100).toFixed(1).padStart(5)}%`)
  if (sh.luma < darkestCloth.luma) darkestCloth = { luma: sh.luma, hex }
}
check(darkestCloth.luma > 0.04, 'no stall person wears anything that reads as black', `darkest ${darkestCloth.hex} at ${(darkestCloth.luma * 100).toFixed(1)}%`)
console.log('for comparison, the stage band palette this module used to borrow:')
for (const [name, hex] of [['navy shirt', '#1c2742'], ['black shirt', '#2b2b33'], ['trousers', '#15181f'], ['hair', '#17171c'], ['shoes', '#1a1a1e']]) {
  console.log(`  ${name.padEnd(12)} ${hex}  ${(surface(hex, true, [0, 0, 0]).luma * 100).toFixed(1)}%`)
}

/* ============================================== 5. sprite sizes ========== */
console.log(`\n--- SPRITE SIZE AT EYE LEVEL (1080 lines, 75 degree field) ---`)
const pixelScale = 1080 / Math.tan((75 * Math.PI) / 360)
for (const [name, radius] of [['bulb', 0.085], ['big bulb', 0.1], ['toy LED', 0.055], ['gas flame', 0.05], ['ember', 0.035], ['steam (mid-rise)', 0.16 * 1.55]]) {
  const row = [2, 4, 12, 40].map((d) => {
    const px = Math.min(170, Math.max(1, (radius * pixelScale) / d))
    const metres = (px / 1080) * 2 * Math.tan((75 * Math.PI) / 360) * d
    return `${d} m: ${px.toFixed(0)} px = ${metres.toFixed(3)} m`
  })
  console.log(`${name.padEnd(17)} ${row.join('   ')}`)
}
const old = (1.2 * 300) / 3
console.log(`for comparison, the OLD formula put a bulb at 3 m on ${old.toFixed(0)} px = ${((old / 1080) * 2 * Math.tan((75 * Math.PI) / 360) * 3).toFixed(3)} m across`)


/* ======================== 6. the terrain is at exactly y = 0 now ========= */
// Another agent moved every terrain fill to exactly y = 0 with polygonOffset
// holding the stack apart. Anything of ours COPLANAR with that plane would
// z-fight. Count what sits within a millimetre of it.
{
  let coplanar = 0
  let lowestAbove = Infinity
  for (let i = 1; i < pos.length; i += 3) {
    if (Math.abs(pos[i]) < 0.001) coplanar++
    if (pos[i] > 0.001 && pos[i] < lowestAbove) lowestAbove = pos[i]
  }
  console.log(`\n--- AGAINST THE TERRAIN PLANE AT y = 0 ---`)
  console.log(`baked vertices within 1 mm of y = 0:  ${coplanar}`)
  console.log(`lowest baked vertex ABOVE the plane:  ${lowestAbove.toFixed(4)} m`)
  const flatGlow = market.glows.filter((g) => g.flat)
  const glowY = flatGlow.map((g) => g.position[1])
  console.log(`ground glow quads lie at y =          ${Math.min(...glowY).toFixed(3)} .. ${Math.max(...glowY).toFixed(3)} m`)
  check(coplanar === 0, 'nothing baked is coplanar with the terrain plane')
  check(Math.min(...glowY) > 0.02, 'the additive ground pools clear the terrain plane', `${Math.min(...glowY)} m up`)
}
console.log(`\n${failures === 0 ? 'ALL CHECKS PASS (including the terrain check)' : failures + ' CHECK(S) FAILED'}`)

process.exit(failures === 0 ? 0 : 1)
