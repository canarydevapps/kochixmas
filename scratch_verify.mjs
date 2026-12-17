import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const P = await jiti.import('./src/world/crowd/promenade.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const DJ = await jiti.import('./src/world/veli/dj/danceZone.ts')
const PARK = await jiti.import('./src/world/veli/park/site.ts')
const LAY = await jiti.import('./src/world/layout.ts')

const CENTER = [-22, -91]            // marine composition TREE
const COUNT = 880
const DT = 1 / 60

/* ---------------------------------------------------------------- before -- */
// Same rng, same seed, same draw order as createCrowd's first act, so these are
// exactly the points the floor had before the relaxation was added.
{
  const rng = LAY.createRng(8311)
  const budget = Math.round(COUNT * 0.366)
  const xs = [], zs = []
  for (let i = 0; i < budget; i++) { const [x, z] = DJ.sampleDanceFloorPoint(rng); xs.push(x); zs.push(z) }
  let best = Infinity, pairs040 = 0, pairs055 = 0
  for (let i = 0; i < budget; i++) for (let j = i + 1; j < budget; j++) {
    const d = Math.hypot(xs[i] - xs[j], zs[i] - zs[j])
    if (d < best) best = d
    if (d < 0.40) pairs040++
    if (d < 0.55) pairs055++
  }
  console.log(`BEFORE  dancers=${budget} closest=${best.toFixed(4)} m  pairs<0.40=${pairs040}  pairs<0.55=${pairs055}`)
}

/* ----------------------------------------------------------------- build -- */
const world = B.createCrowd({ count: COUNT, centerX: CENTER[0], centerZ: CENTER[1] })
const { offsetX, offsetZ } = world
console.log(`built  agents=${world.agents.length} groups=${world.groups.length} dancers=${world.danceAgents.length} offset=(${offsetX.toFixed(1)}, ${offsetZ.toFixed(1)})`)

{
  const d = world.danceAgents.map(i => world.agents[i])
  let best = Infinity, pairs040 = 0, pairs055 = 0, worstX = -Infinity
  for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) {
    const q = Math.hypot(d[i].x - d[j].x, d[i].z - d[j].z)
    if (q < best) best = q
    if (q < 0.40) pairs040++
    if (q < 0.55 - 1e-6) pairs055++
  }
  for (const a of d) worstX = Math.max(worstX, a.x)
  console.log(`AFTER   dancers=${d.length} closest=${best.toFixed(4)} m  pairs<0.40=${pairs040}  pairs<0.55=${pairs055}`)
  // Front-to-back gradient preserved? Count dancers in the front third.
  const front = DJ.DANCE_ZONE_POLYGON[0][0] + offsetX
  const back = DJ.DANCE_ZONE_POLYGON[1][0] + offsetX
  const third = front + (back - front) / 3
  const inFront = d.filter(a => a.x <= third).length
  console.log(`        front third holds ${inFront}/${d.length} (${(100 * inFront / d.length).toFixed(0)}%), max x ${worstX.toFixed(2)} vs back edge ${back.toFixed(2)}`)
}

/* -------------------------------------------------------------- the walk -- */
const path = P.promenadePath()
const win = P.promenadeFlowWindow(path)
const bands = P.promenadeBands(path)
const smp = P.createPromenadeSample()
const onPath = (s, u) => { P.samplePromenade(path, s, smp); return [smp.x + smp.nx * u, smp.z + smp.nz * u] }

// Through everything dense, in order, with two deliberate stops.
const legs = [
  { to: [CENTER[0], CENTER[1] + 44], hold: 0 },                 // spawn
  { to: [CENTER[0], CENTER[1] + 8], hold: 3 },                  // under the crown
  { to: [CENTER[0] - 20, CENTER[1] - 6], hold: 0 },             // canopy ring
  { to: [-48, CENTER[1] + 4], hold: 0 },                        // back of the floor
  { to: [-62, CENTER[1] - 3], hold: 12 },                       // INTO the crush
  { to: [-69.5, CENTER[1] + 2], hold: 8 },                      // front row, barricade
  { to: [-52, CENTER[1] - 14], hold: 0 },                       // out of the floor
  { to: [14.1, 1570 + offsetZ], hold: 6 },                      // canopy c3 in the park
  { to: [331 + offsetX, 1596 + offsetZ], hold: 4 },             // past the fort
  { to: [339.5 + offsetX, 1587 + offsetZ], hold: 4 },           // canopy c4
  { to: onPath(300, 1.6), hold: 0 },                            // onto the promenade
  { to: onPath(330, 1.6), hold: 25 },                           // STAND in the north lane
  { to: onPath(330, -1.4), hold: 20 },                          // STAND in the south lane
  { to: onPath(360, -2.9), hold: 10 },                          // at the railing
  { to: onPath(410, 0), hold: 0 },                              // walk the middle
  { to: onPath(470, 1.6), hold: 0 },
  { to: onPath(520, -1.6), hold: 6 },
  { to: [CENTER[0] + 6, CENTER[1] + 20], hold: 0 },             // back to the tree
]

let px = legs[0].to[0], pz = legs[0].to[1], leg = 1, held = 0
const WALK = 1.55
function stepPlayer(dt) {
  if (leg >= legs.length) return
  const target = legs[leg].to
  const dx = target[0] - px, dz = target[1] - pz
  const d = Math.hypot(dx, dz)
  if (d < 0.05) {
    held += dt
    if (held >= legs[leg].hold) { held = 0; leg++ }
    PL.setCrowdPlayer(px, pz, Math.atan2(-dx, -dz), 0)
    return
  }
  const step = Math.min(d, WALK * dt)
  px += (dx / d) * step
  pz += (dz / d) * step
  // Avatar forward is (-sin h, -cos h), so heading = atan2(-dx, -dz).
  PL.setCrowdPlayer(px, pz, Math.atan2(-dx, -dz), WALK)
}

/* ------------------------------------------------------------ the checks -- */
const stats = {
  frames: 0, nan: 0,
  minAgentAgent: Infinity, minAgentAgentWho: '',
  minPlayer: Infinity, minPlayerWho: '',
  inWater: 0, inBuilding: 0, inFort: 0, inPost: 0, offFloor: 0, offCorridor: 0,
  maxYield: 0, maxNotice: 0, maxSpeed: 0,
  minFlowGapSeen: Infinity, maxStalled: 0, maxStalledAt: '',
}

function postClearance(x, z) {
  let best = Infinity
  for (const c of PARK.CANOPIES) {
    const ring = c.radius * 0.74
    const step = (Math.PI * 2) / c.sides
    for (let i = 0; i < c.sides; i++) {
      const a = step / 2 + i * step
      best = Math.min(best, Math.hypot(x - (c.x + Math.cos(a) * ring), z - (c.z + Math.sin(a) * ring)))
    }
  }
  return best
}

// Grid-accelerated closest visible pair.
function closestVisiblePair(w) {
  const cell = 1.2
  const map = new Map()
  const vis = []
  for (let i = 0; i < w.agents.length; i++) {
    const a = w.agents[i]
    if (!a.visible || a.rideOf >= 0) continue
    vis.push(i)
    const k = `${Math.floor(a.x / cell)},${Math.floor(a.z / cell)}`
    let b = map.get(k); if (!b) { b = []; map.set(k, b) }
    b.push(i)
  }
  let best = Infinity, who = ''
  for (const i of vis) {
    const a = w.agents[i]
    const cx = Math.floor(a.x / cell), cz = Math.floor(a.z / cell)
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      const b = map.get(`${cx + ox},${cz + oz}`)
      if (!b) continue
      for (const j of b) {
        if (j <= i) continue
        const o = w.agents[j]
        const d = Math.hypot(a.x - o.x, a.z - o.z)
        if (d < best) { best = d; who = `${w.groups[a.group].zone}/${w.groups[o.group].zone}` }
      }
    }
  }
  return [best, who]
}

const MINUTES = Number(process.argv[2] ?? 5)
const FRAMES = Math.round(MINUTES * 60 * 60)
world.phase = 0.55
world.density = 1
world.night = 1

const tStart = performance.now()
for (let f = 0; f < FRAMES; f++) {
  stepPlayer(DT)
  PL.setCrowdPlayer(px, pz, PL.crowdPlayerOverride().heading, PL.crowdPlayerOverride().speed)
  PL.updatePlayerPresence(world.player, null, DT)
  B.stepCrowd(world, DT)
  stats.frames++

  // Cheap, every frame: NaN, player clearance, yield count.
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i]
    if (!Number.isFinite(a.x) || !Number.isFinite(a.z) || !Number.isFinite(a.yaw) ||
        !Number.isFinite(a.speed) || !Number.isFinite(a.groundY) || !Number.isFinite(a.notice) ||
        !Number.isFinite(a.gaitPhase) || !Number.isFinite(a.lookYaw)) stats.nan++
    if (!a.visible || a.rideOf >= 0) continue
    const d = Math.hypot(a.x - world.player.x, a.z - world.player.z)
    if (d < stats.minPlayer) { stats.minPlayer = d; stats.minPlayerWho = `${world.groups[a.group].zone} f${f}` }
    if (a.speed > stats.maxSpeed) stats.maxSpeed = a.speed
    if (a.notice > stats.maxNotice) stats.maxNotice = a.notice
  }
  for (const g of world.groups) {
    if (!Number.isFinite(g.anchorX) || !Number.isFinite(g.anchorZ) || !Number.isFinite(g.laneT) ||
        !Number.isFinite(g.flowU) || !Number.isFinite(g.facing)) stats.nan++
  }
  if (world.playerYielding > stats.maxYield) stats.maxYield = world.playerYielding

  // Pile-up: how many promenade groups are moving at under a third of their
  // comfortable pace, and how far the queue reaches back.
  if (f % 15 === 0) {
    let stalled = 0
    for (const gi of world.promenadeGroups) {
      const g = world.groups[gi]
      const moved = Math.hypot(g.anchorX - (g.pvx ?? g.anchorX), g.anchorZ - (g.pvz ?? g.anchorZ))
      if (moved < g.speed * DT * 15 * 0.34) stalled++
      g.pvx = g.anchorX; g.pvz = g.anchorZ
    }
    if (stalled > stats.maxStalled) { stats.maxStalled = stalled; stats.maxStalledAt = `f${f} leg${leg}` }
  }

  // Expensive, every half second.
  if (f % 30 === 0) {
    const [d, who] = closestVisiblePair(world)
    if (d < stats.minAgentAgent) { stats.minAgentAgent = d; stats.minAgentAgentWho = `${who} f${f}` }
    for (const a of world.agents) {
      if (!a.visible || a.rideOf >= 0) continue
      const zone = world.groups[a.group].zone
      if (P.insideWater(a.x, a.z, 0)) stats.inWater++
      if (PARK.distanceToFort(a.x - offsetX, a.z - offsetZ) <= 0) stats.inFort++
      if (zone === 'play' || zone === 'walkway' || zone === 'canopy' || zone === 'lawn') {
        if (postClearance(a.x - offsetX, a.z - offsetZ) < 0.10) stats.inPost++
      }
      if (zone === 'dance' && !DJ.isOnDanceFloor(a.x - offsetX, a.z - offsetZ)) stats.offFloor++
      if (zone === 'promenade' || zone === 'railing') {
        const pr = P.createPromenadeProjection()
        P.projectOntoPromenade(path, a.x, a.z, pr)
        if (pr.off > path.limit + 0.05) stats.offCorridor++
      }
    }
  }
  if (f % 600 === 0) {
    for (const a of world.agents) {
      if (!a.visible || a.rideOf >= 0) continue
      if (P.insideBuilding(a.x, a.z, 0)) stats.inBuilding++
    }
  }
}
const tEnd = performance.now()

console.log('')
console.log(`walked ${MINUTES} simulated minutes (${stats.frames} frames), legs completed ${leg}/${legs.length}`)
console.log(`NaN fields                 ${stats.nan}`)
console.log(`closest visible pair       ${stats.minAgentAgent.toFixed(4)} m   (${stats.minAgentAgentWho})`)
console.log(`closest agent to player    ${stats.minPlayer.toFixed(4)} m   (${stats.minPlayerWho})`)
console.log(`agents in water            ${stats.inWater}`)
console.log(`agents inside a building   ${stats.inBuilding}`)
console.log(`agents inside the fort     ${stats.inFort}`)
console.log(`agents inside a post       ${stats.inPost}`)
console.log(`dancers off the floor      ${stats.offFloor}`)
console.log(`walkers off the corridor   ${stats.offCorridor}`)
console.log(`peak people giving way     ${stats.maxYield}`)
console.log(`peak stalled flow groups   ${stats.maxStalled} of ${world.promenadeGroups.length}   (${stats.maxStalledAt})`)
console.log(`peak notice / peak speed   ${stats.maxNotice.toFixed(2)} / ${stats.maxSpeed.toFixed(2)} m/s`)
console.log(`wall clock for the walk    ${((tEnd - tStart) / 1000).toFixed(1)} s (checks included)`)
