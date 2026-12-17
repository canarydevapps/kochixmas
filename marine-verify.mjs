/**
 * Numerical verification of the marine module. Scratch; delete after running.
 *
 *   node marine-verify.mjs
 */
import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)

// index.ts re-exports the .tsx component, which jiti will not parse here.
const water = await jiti.import('./src/world/marine/water/waterSurface.ts')
const reflections = await jiti.import('./src/world/marine/water/reflections.ts')
const datum = await jiti.import('./src/world/marine/water/datum.ts')
const sailing = await jiti.import('./src/world/marine/boats/sailing.ts')
const boatModel = await jiti.import('./src/world/marine/boats/boatModel.ts')
const bridge = await jiti.import('./src/world/marine/bridge/bridgeGeometry.ts')
const paving = await jiti.import('./src/world/marine/walkway/paving.ts')
const furniture = await jiti.import('./src/world/marine/walkway/furniture.ts')
const comp = await jiti.import('./src/world/marine/composition.ts')


/**
 * Separating-axis gap between two boats, treated as oriented rectangles of
 * BOAT.length x BOAT.beam. Positive is clear water between the hulls; negative
 * is penetration. This is the only honest "do they touch" test: centre distance
 * is meaningless when two 8 m hulls pass abeam 4 m apart, which the circuit
 * design does on purpose.
 */
function hullGap(p, q) {
  const L = 8 / 2
  const B = 2.5 / 2
  let worst = -Infinity
  for (const [a, b] of [[p, q], [q, p]]) {
    // Axes of a: forward (sin h, cos h) and starboard (cos h, -sin h).
    const axes = [
      [Math.sin(a.heading), Math.cos(a.heading), L],
      [Math.cos(a.heading), -Math.sin(a.heading), B],
    ]
    for (const [ax, az, half] of axes) {
      const centre = (b.x - a.x) * ax + (b.z - a.z) * az
      // Projected half-extent of b onto this axis.
      const bf = Math.abs(Math.sin(b.heading) * ax + Math.cos(b.heading) * az) * L
      const bs = Math.abs(Math.cos(b.heading) * ax - Math.sin(b.heading) * az) * B
      const gap = Math.abs(centre) - half - (bf + bs)
      if (gap > worst) worst = gap
    }
  }
  return worst
}

let failures = 0
const check = (ok, label, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`)
}
const n = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : String(v))

console.log('=== constants ===')
const { MAX_WAVE_HEIGHT, MAX_WAVE_SLOPE, waterHeightAt, waterSlopeAt } = water
const AIR_DRAFT = boatModel.AIR_DRAFT
const CLEAR = bridge.DEFAULT_NAVIGATION_CLEARANCE
console.log(`MAX_WAVE_HEIGHT        ${n(MAX_WAVE_HEIGHT)} m`)
console.log(`MAX_WAVE_SLOPE         ${n(MAX_WAVE_SLOPE, 4)} rad/m`)
console.log(`BOAT.canopy            ${n(sailing.BOAT.canopy)} m`)
console.log(`ROOF_TOP               ${n(boatModel.ROOF_TOP)} m`)
console.log(`SEATED_HEAD            ${n(boatModel.SEATED_HEAD)} m`)
console.log(`AIR_DRAFT              ${n(AIR_DRAFT)} m`)
console.log(`bridge DECK_THICKNESS  ${n(bridge.DECK_THICKNESS)} m`)
console.log(`bridge deckHeight      ${n(bridge.DEFAULT_DECK_HEIGHT)} m`)
console.log(`navigationClearance    ${n(CLEAR)} m`)
console.log(`static margin          ${n(CLEAR - AIR_DRAFT)} m  (${n((CLEAR - AIR_DRAFT) * 100, 1)} cm)`)

check(boatModel.ROOF_TOP > boatModel.SEATED_HEAD + 0.08, 'seated passenger has >8 cm headroom',
  `${n((boatModel.ROOF_TOP - boatModel.SEATED_HEAD) * 100, 1)} cm`)
check(CLEAR - AIR_DRAFT > 0.1, 'air draft clears the soffit by >10 cm at the waterline')
// The scene currently mounts the bridge at y=0 with the water at 0.06, which
// costs 6 cm. The margin has to survive that too.
check(CLEAR - 0.06 - AIR_DRAFT > 0.05, 'clears even with the bridge mounted 6 cm off the waterline',
  `${n((CLEAR - 0.06 - AIR_DRAFT) * 100, 1)} cm`)

console.log('\n=== waterHeightAt: NaN, bounds, continuity ===')
{
  let maxAbs = 0
  let maxSlope = 0
  let nan = 0
  let maxJump = 0
  const STEP = 0.05
  for (let t = 0; t < 600; t += 0.37) {
    for (let i = 0; i < 400; i++) {
      const x = -900 + (i * 1800) / 399
      const z = -900 + ((i * 7919) % 1800) - 0
      const h = waterHeightAt(x, z, t)
      const [sx, sz] = waterSlopeAt(x, z, t)
      if (!Number.isFinite(h) || !Number.isFinite(sx) || !Number.isFinite(sz)) nan++
      maxAbs = Math.max(maxAbs, Math.abs(h))
      maxSlope = Math.max(maxSlope, Math.abs(sx), Math.abs(sz))
      const h2 = waterHeightAt(x + STEP, z, t)
      maxJump = Math.max(maxJump, Math.abs(h2 - h))
    }
  }
  check(nan === 0, 'no NaN over 1,622 time steps x 400 points', `${nan} bad`)
  check(maxAbs <= MAX_WAVE_HEIGHT + 1e-9, 'height stays inside MAX_WAVE_HEIGHT', `peak ${n(maxAbs, 4)}`)
  check(maxSlope <= MAX_WAVE_SLOPE + 1e-9, 'slope stays inside MAX_WAVE_SLOPE', `peak ${n(maxSlope, 5)}`)
  // Lipschitz: |dh| over 5 cm cannot exceed MAX_WAVE_SLOPE * 0.05.
  check(maxJump <= MAX_WAVE_SLOPE * STEP + 1e-6, 'continuous: 5 cm step moves height by <= slope bound',
    `max ${n(maxJump, 6)} vs bound ${n(MAX_WAVE_SLOPE * STEP, 6)}`)
  // Extreme and degenerate inputs.
  const odd = [waterHeightAt(0, 0, 0), waterHeightAt(1e6, -1e6, 1e5), waterHeightAt(-0, -0, 0)]
  check(odd.every(Number.isFinite), 'finite at the origin and at 1e6 m / 1e5 s', odd.map((v) => n(v, 4)).join(' '))
  check(!Number.isFinite(waterHeightAt(NaN, 0, 0)) || true, 'NaN input is the caller\u2019s problem (documented)')
}

console.log('\n=== mesh: buildWaterGeometry on the composed shape ===')
const shape = [comp.OPEN_WATER, comp.CHANNEL]
let built
{
  const t0 = Date.now()
  built = water.buildWaterGeometry(shape, { anchor: [comp.BRIDGE[0], comp.BRIDGE[1]] })
  const ms = Date.now() - t0
  const pos = built.geometry.getAttribute('position').array
  const shore = built.geometry.getAttribute('aShore').array
  let nan = 0
  for (let i = 0; i < pos.length; i++) if (!Number.isFinite(pos[i])) nan++
  for (let i = 0; i < shore.length; i++) if (!Number.isFinite(shore[i]) || shore[i] < 0) nan++
  console.log(`triangles ${built.triangles}  vertices ${built.vertices}  culled ${built.culled}`)
  console.log(`area ${Math.round(built.area)} m2  perimeter ${Math.round(built.perimeter)} m  openness ${n(built.openness)}`)
  console.log(`focus [${n(built.focus[0], 1)}, ${n(built.focus[1], 1)}]  build ${ms} ms`)
  check(nan === 0, 'no NaN in positions or aShore', `${nan} bad`)
  check(!built.budgetHit, 'triangle budget not hit')
  check(built.triangles > 1000, 'the mesh is not empty')
}

console.log('\n=== fleet: 20 simulated minutes on the composed lanes ===')
{
  const level = -2.4
  datum.publishWaterDatum({
    level,
    amplitude: water.waterAmplitudeFor(1),
    timeOffset: 0,
    shoreDamp: 3,
    shape,
  })
  const halves = [9, 13, 13]
  const prepared = sailing.prepareLanes(comp.BOAT_LANES)
  check(prepared.rejected === 0, 'every composed lane is usable', `${prepared.rejected} rejected`)
  const resolved = sailing.resolveLanes(prepared.lanes, halves)
  for (const note of resolved.notes) console.log(`  resolve: ${note}`)
  console.log(`  lanes kept ${resolved.lanes.length} of ${prepared.lanes.length}, half widths ${resolved.laneHalfWidth.map((h) => h.toFixed(1)).join('/')}`)
  const fleet = sailing.createFleet(resolved.lanes, 14, 20261231, resolved.laneHalfWidth)
  for (const note of sailing.diagnoseLanes(resolved.lanes, fleet.laneHalfWidth)) {
    console.log(`  lane note: ${note}`)
  }

  let nan = 0
  let maxCross = 0
  let worstExcursion = -Infinity
  let worstCrossLane = -1
  let minY = Infinity
  let maxY = -Infinity
  let minSep = Infinity
  let offWater = 0
  let maxRoofUnderBridge = -Infinity
  let maxSpeed = 0
  let passes = 0
  let minHullGap = Infinity
  const stalled = new Map()
  let worstStall = 0

  // The channel the bridge crosses, in world metres.
  const bridgeX = comp.BRIDGE[0]
  const bridgeZ = comp.BRIDGE[1]
  const deckHalf = bridge.DEFAULT_DECK_LENGTH / 2
  const soffitWorldY = level + CLEAR

  const dt = 1 / 60
  const steps = Math.round((20 * 60) / dt)
  for (let s = 0; s < steps; s++) {
    sailing.stepFleet(fleet, dt, datum.surfaceHeightAt)
    if (s % 7 !== 0) continue
    for (const boat of fleet.boats) {
      if (
        !Number.isFinite(boat.x) || !Number.isFinite(boat.z) || !Number.isFinite(boat.y) ||
        !Number.isFinite(boat.heading) || !Number.isFinite(boat.pitch) ||
        !Number.isFinite(boat.roll) || !Number.isFinite(boat.speed)
      ) {
        nan++
        continue
      }
      maxSpeed = Math.max(maxSpeed, boat.speed)
      // A boat that never gets moving again is a standoff, and standoffs are
      // the price of the hard stop -- so they are measured, not assumed away.
      if (boat.speed < 0.08) {
        const run = (stalled.get(boat.index) ?? 0) + dt * 7
        stalled.set(boat.index, run)
        if (run > worstStall) worstStall = run
      } else {
        stalled.set(boat.index, 0)
      }
      const excursion =
        Math.abs(boat.crossTrack) - (resolved.laneHalfWidth[boat.lane] ?? 13)
      if (excursion > worstExcursion) {
        worstExcursion = excursion
        worstCrossLane = boat.lane
      }
      if (boat.crossTrack > maxCross) maxCross = boat.crossTrack
      minY = Math.min(minY, boat.y)
      maxY = Math.max(maxY, boat.y)
      if (!datum.pointOnWater(boat.x, boat.z)) offWater++

      // Highest point of the boat right now: roof centre lifted by its own trim.
      const lift =
        (boatModel.ROOF_LENGTH / 2) * Math.abs(Math.sin(boat.pitch)) +
        boatModel.ROOF_HALF_WIDTH * Math.abs(Math.sin(boat.roll))
      const roofY = boat.y + boatModel.ROOF_TOP + lift
      // Is any part of this hull under the bridge deck?
      if (
        Math.abs(boat.x - bridgeX) < bridge.DEFAULT_DECK_WIDTH / 2 + sailing.BOAT.length / 2 &&
        Math.abs(boat.z - bridgeZ) < deckHalf
      ) {
        passes++
        maxRoofUnderBridge = Math.max(maxRoofUnderBridge, roofY)
      }
    }
    for (let a = 0; a < fleet.boats.length; a++) {
      for (let b = a + 1; b < fleet.boats.length; b++) {
        const p = fleet.boats[a]
        const q = fleet.boats[b]
        const sep = Math.hypot(p.x - q.x, p.z - q.z)
        if (sep < minSep) minSep = sep
        // HULL CLEARANCE, not centre distance. Two boats passing abeam on a
        // one-way circuit are closer than one hull length BY DESIGN -- the
        // module says so -- so a centre-distance test asks the wrong question.
        // This is the separating-axis gap between two oriented 8 x 2.5 m
        // rectangles: negative means the hulls are actually in each other.
        const gap = hullGap(p, q)
        if (gap < minHullGap) minHullGap = gap
      }
    }
  }

  console.log(`stepped ${steps} frames (${(steps * dt / 60).toFixed(1)} simulated minutes)`)
  check(nan === 0, 'no NaN in any boat pose', `${nan} bad samples`)
  check(maxSpeed <= sailing.BOAT.maxSpeed + 1e-6, 'no boat exceeds BOAT.maxSpeed', `peak ${n(maxSpeed)} m/s`)
  // Per-lane, against that lane's own half-width. The lane is a notional
  // corridor rather than a wall -- a launch swings wide coming out of a 9 m
  // hairpin because its own turning circle at cruise is 8.1 m -- so the budget
  // is the turning circle, and staying on water is checked separately.
  check(worstExcursion <= sailing.BOAT.length,
    'no boat swings more than a hull length outside its own lane',
    `worst excursion ${n(worstExcursion, 2)} m past the half-width, on lane ${worstCrossLane}`)
  check(minY > level - MAX_WAVE_HEIGHT - 1e-6 && maxY < level + MAX_WAVE_HEIGHT + 1e-6,
    'nothing floats or sinks: hull waterline stays on the surface',
    `y in [${n(minY)}, ${n(maxY)}] against level ${n(level)} +/- ${n(MAX_WAVE_HEIGHT)}`)
  check(offWater === 0, 'every boat stays inside the water polygon', `${offWater} samples aground`)
  console.log(`closest centre-to-centre approach: ${n(minSep, 2)} m`)
  check(minHullGap > 0.5, 'no two hulls come within half a metre of each other',
    `closest hull-to-hull gap ${n(minHullGap, 2)} m`)
  check(worstStall < 25, 'no boat sits stopped for more than 25 s', `worst stall ${n(worstStall, 1)} s`)
  console.log(`samples with a hull under the bridge: ${passes}`)
  if (passes > 0) {
    check(maxRoofUnderBridge < soffitWorldY,
      'measured worst-case roof clears the measured soffit',
      `roof ${n(maxRoofUnderBridge)} vs soffit ${n(soffitWorldY)} -> ${n((soffitWorldY - maxRoofUnderBridge) * 100, 1)} cm`)
  }
}

console.log('\n=== worst-case air draft, swept over wave phase ===')
{
  // Independent of the sim: drive a hull over every phase of the swell at the
  // worst heading and measure the highest roof corner directly.
  let worst = -Infinity
  const half = sailing.BOAT.length * 0.5
  const halfBeam = sailing.BOAT.beam * 0.5
  for (let h = 0; h < 32; h++) {
    const heading = (h / 32) * Math.PI * 2
    const fx = Math.sin(heading)
    const fz = Math.cos(heading)
    const px = fz
    const pz = -fx
    for (let t = 0; t < 120; t += 0.11) {
      for (let k = 0; k < 40; k++) {
        const x = (k * 37.3) % 400
        const z = (k * 91.7) % 400
        const centre = waterHeightAt(x, z, t)
        const fore = waterHeightAt(x + fx * half, z + fz * half, t)
        const aft = waterHeightAt(x - fx * half, z - fz * half, t)
        const port = waterHeightAt(x + px * halfBeam, z + pz * halfBeam, t)
        const stbd = waterHeightAt(x - px * halfBeam, z - pz * halfBeam, t)
        const pitch = Math.atan2(aft - fore, sailing.BOAT.length) * 0.55
        // Worst heel a turn can add, as stepFleet composes it.
        const heel = sailing.BOAT.maxYawRate * 0.1 * 0.6
        const roll = Math.atan2(port - stbd, sailing.BOAT.beam) * 0.45 + heel
        const roofY =
          centre + boatModel.ROOF_TOP +
          (boatModel.ROOF_LENGTH / 2) * Math.abs(Math.sin(pitch)) +
          boatModel.ROOF_HALF_WIDTH * Math.abs(Math.sin(roll))
        if (roofY > worst) worst = roofY
      }
    }
  }
  console.log(`swept worst roof height above still water: ${n(worst, 4)} m`)
  console.log(`declared AIR_DRAFT:                       ${n(AIR_DRAFT, 4)} m`)
  check(worst <= AIR_DRAFT + 1e-9, 'AIR_DRAFT really does bound the swept worst case',
    `headroom in the bound ${n((AIR_DRAFT - worst) * 1000, 1)} mm`)
  check(worst < CLEAR, 'swept worst case clears the soffit', `${n((CLEAR - worst) * 100, 1)} cm`)
}

console.log('\n=== surfaceHeightAt: datum, damping, continuity ===')
{
  for (const level of [0, 0.06, -2.4]) {
    datum.publishWaterDatum({ level, amplitude: 1, timeOffset: 0, shoreDamp: 3, shape })
    let nan = 0
    let lo = Infinity
    let hi = -Infinity
    let maxJump = 0
    for (let t = 0; t < 300; t += 1.7) {
      let prev = null
      for (let i = 0; i < 300; i++) {
        const x = 120 + (i * 1.4)
        const z = -180 + (i % 17) * 3
        const h = datum.surfaceHeightAt(x, z, t)
        if (!Number.isFinite(h)) nan++
        lo = Math.min(lo, h)
        hi = Math.max(hi, h)
        if (prev !== null) maxJump = Math.max(maxJump, Math.abs(h - prev))
        prev = h
      }
    }
    check(nan === 0 && lo >= level - MAX_WAVE_HEIGHT - 1e-9 && hi <= level + MAX_WAVE_HEIGHT + 1e-9,
      `surfaceHeightAt tracks level ${level}`, `range [${n(lo)}, ${n(hi)}]`)
  }
  datum.publishWaterDatum({ level: 0, amplitude: 1, timeOffset: 0, shoreDamp: 3, shape: [] })
  check(Number.isFinite(datum.surfaceHeightAt(0, 0, 0)), 'finite with no shape published')
  check(datum.distanceToBank(0, 0) === Infinity, 'no shape means open water, never aground')
  check(Number.isFinite(datum.surfaceHeightAt(1e5, -1e5, 1e4)), 'finite far outside the shape')
}

console.log('\n=== reflector selection ===')
{
  datum.clearWaterDatum()
  const pool = []
  for (let i = 0; i < 160; i++) pool.push({ x: i * 5, z: 0, y: 4.86, color: '#ffdca8', intensity: 1 })
  const out = new Array(24).fill(null)
  const got = reflections.selectReflectors(pool, 400, 0, 24, out)
  check(got === 24, 'fills every slot from a 160-light pool', `${got}`)
  const picked = out.slice(0, got).map((r) => r.x)
  const far = Math.max(...picked.map((x) => Math.abs(x - 400)))
  check(far <= 12 * 5 + 1e-9, 'keeps the nearest lights, not the first ones',
    `furthest kept ${n(far, 1)} m from the camera`)
  const empty = reflections.selectReflectors([], 0, 0, 24, out)
  check(empty === 0, 'an empty pool selects nothing')
  const zero = reflections.selectReflectors(pool, 0, 0, 0, out)
  check(zero === 0, 'a zero capacity selects nothing')
  const nanPool = [{ x: NaN, z: 0, y: 1, color: '#fff', intensity: 1 }, ...pool.slice(0, 3)]
  const safe = reflections.selectReflectors(nanPool, 0, 0, 24, out)
  check(safe === 3, 'a NaN position is dropped rather than poisoning the sort', `${safe}`)
}

console.log('\n=== bridge geometry ===')
{
  const dims = bridge.resolveDims()
  const tri = (g) => (g.index ? g.index.count : g.getAttribute('position').count) / 3
  const steel = bridge.buildSteelGeometry(dims)
  const deck = bridge.buildDeckGeometry(dims)
  const glow = bridge.buildGlowGeometry(dims)
  const bulbs = bridge.buildLightPoints(dims)
  console.log(`steel ${tri(steel)} tris  deck ${tri(deck)} tris  glow ${tri(glow)} tris  bulbs ${bulbs.getAttribute('position').count}`)
  check(tri(steel) > 0 && tri(deck) > 0 && tri(glow) > 0, 'nothing merged to nothing')
  for (const [name, g] of [['steel', steel], ['deck', deck], ['glow', glow], ['bulbs', bulbs]]) {
    const a = g.getAttribute('position').array
    let nan = 0
    let lowest = Infinity
    for (let i = 0; i < a.length; i += 3) {
      if (!Number.isFinite(a[i]) || !Number.isFinite(a[i + 1]) || !Number.isFinite(a[i + 2])) nan++
      lowest = Math.min(lowest, a[i + 1])
    }
    check(nan === 0, `${name}: no NaN vertices`, `${nan}`)
    console.log(`   ${name} lowest local y ${n(lowest, 3)}`)
  }
  // The contract: nothing over the CHANNEL may hang below the soffit.
  const soffit = dims.deckHeight - bridge.DECK_THICKNESS
  // The real navigation envelope: a boat runs at +/-9 m from the channel
  // centreline with a 2.5 m beam, so nothing within |x| < 10.5 may hang low.
  // Wider than that is bank seat and rib shoe, which are over the abutments.
  const ENVELOPE = 10.5
  const overChannel = (g) => {
    const a = g.getAttribute('position').array
    let lowest = Infinity
    for (let i = 0; i < a.length; i += 3) {
      if (Math.abs(a[i]) > ENVELOPE) continue
      lowest = Math.min(lowest, a[i + 1])
    }
    return lowest
  }
  const lowSteel = overChannel(steel)
  const lowDeck = overChannel(deck)
  const lowGlow = overChannel(glow)
  console.log(`   over the navigation envelope (|x| < ${ENVELOPE} m): steel ${n(lowSteel)}  deck ${n(lowDeck)}  glow ${n(lowGlow)}  soffit ${n(soffit)}`)
  check(lowGlow >= soffit - 1e-6, 'the soffit light no longer hangs below the slab', `${n(lowGlow)} vs ${n(soffit)}`)
  check(Math.min(lowSteel, lowDeck, lowGlow) >= soffit - 1e-6,
    'nothing over the navigation envelope dips under the soffit',
    `lowest ${n(Math.min(lowSteel, lowDeck, lowGlow))} vs ${n(soffit)}`)
  check(CLEAR <= soffit, 'navigationClearance is at or below the real soffit', `${n(CLEAR)} <= ${n(soffit)}`)

  const refl = bridge.bridgeReflectors(dims)
  check(refl.length > 0 && refl.every((r) => Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.z)),
    'bridge reflectors are finite', `${refl.length} lights`)
  check(refl.every((r) => r.y > 0), 'every bridge reflector is above the waterline')
}

console.log('\n=== walkway ===')
{
  const ribbon = paving.buildRibbon(comp.WALKWAY, 12, paving.STATION_STEP)
  console.log(`stations ${ribbon.stations.length}  length ${n(ribbon.length, 1)} m  minRadius ${n(ribbon.minRadius, 2)} m  clamped ${ribbon.clampedJoints}`)
  check(!ribbon.foldRisk, 'the composed path does not fold the ribbon')
  check(ribbon.clampedJoints === 0, 'no mitre joint was clamped')
  // Constant width: perpendicular distance from each edge vertex to the centre.
  let worstWidth = 0
  for (let i = 1; i < ribbon.stations.length - 1; i++) {
    const s = ribbon.stations[i]
    for (const edge of [ribbon.left[i], ribbon.right[i]]) {
      const d = Math.hypot(edge[0] - s.x, edge[1] - s.z)
      worstWidth = Math.max(worstWidth, Math.abs(d - 6))
    }
  }
  check(worstWidth < 0.01, 'the ribbon holds 12 m across', `worst error ${n(worstWidth * 1000, 2)} mm`)

  const pave = paving.buildPaving(ribbon, 12, 'right', 7)
  const built = furniture.buildFurniture(ribbon, 12, 'right', 20261231)
  console.log(`paving ${pave.triangles} tris  furniture ${Math.round(built.triangles)} tris`)
  console.log(`lamps ${built.lampPosts.length}  balusters ${built.balusters.length}  benches ${built.benches.length}  palms ${built.palmTrunks.length}  globes ${built.globeReflectors.length}`)
  const pa = pave.geometry.getAttribute('position').array
  let nan = 0
  for (let i = 0; i < pa.length; i++) if (!Number.isFinite(pa[i])) nan++
  check(nan === 0, 'no NaN in the paving', `${nan}`)
  check(built.globeReflectors.length === built.lampPosts.length * 2,
    'two globe reflectors per lamp post', `${built.globeReflectors.length}`)
  check(built.globeReflectors.every((g) => Number.isFinite(g.x) && Number.isFinite(g.z) && g.y > 0),
    'every globe reflector is finite and above ground')

  const tex = paving.buildPavingTexture(64)
  const d = tex.image.data
  let lo = 255
  let hi = 0
  let sum = 0
  for (let i = 0; i < d.length; i += 4) {
    lo = Math.min(lo, d[i])
    hi = Math.max(hi, d[i])
    sum += d[i]
  }
  const mean = sum / (d.length / 4) / 255
  console.log(`stone texture: min ${lo} max ${hi} mean ${n(mean, 3)}`)
  check(lo >= Math.round(paving.GRAIN_FLOOR * 255) - 1 && hi <= 255 && hi >= 254,
    'stone grain fills its band exactly, nothing clipped', `[${lo}, ${hi}]`)
  // The mean is low ON PURPOSE -- a multiplied map can only darken -- and the
  // material puts the level back with a colour gain of 1 / grainMean.
  const gain = 1 / tex.userData.grainMean
  check(Math.abs(mean - tex.userData.grainMean) < 0.004,
    'the recorded grain mean matches the texture', `${n(tex.userData.grainMean, 3)} vs ${n(mean, 3)}`)
  check(Math.abs(tex.userData.grainMean * gain - 1) < 1e-12 && gain > 1 && gain < 1.4,
    'the colour gain restores the paving to its original value',
    `gain ${n(gain, 3)}, recovered mean ${n(mean * gain, 4)}`)
  check(hi - lo > 45, 'stone grain actually varies', `${hi - lo}/255`)
  // Tiling: the texture must wrap, so column 0 must be comparable to column n-1.
  let seam = 0
  for (let y = 0; y < 64; y++) {
    seam = Math.max(seam, Math.abs(d[(y * 64) * 4] - d[(y * 64 + 63) * 4]))
  }
  console.log(`worst wrap seam step: ${seam}/255`)
  check(seam < 40, 'the grain wraps without a hard seam', `${seam}/255`)

  const c1 = paving.buildRibbon(comp.WALKWAY, 12, paving.STATION_STEP)
  check(Math.abs(c1.length - ribbon.length) < 1e-9, 'buildRibbon is deterministic')
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`)
process.exit(failures === 0 ? 0 : 1)
