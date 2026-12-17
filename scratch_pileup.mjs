import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const P = await jiti.import('./src/world/crowd/promenade.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const DT = 1 / 60
const path = P.promenadePath()
const win = P.promenadeFlowWindow(path)
const smp = P.createPromenadeSample()
const onPath = (s, u) => { P.samplePromenade(path, s, smp); return [smp.x + smp.nx * u, smp.z + smp.nz * u] }

const w = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 })
w.phase = 0.55; w.density = 1; w.night = 1

// Dashers: do children still run circuits, and how fast?
let dashers = 0, maxDash = 0
for (const a of w.agents) if (a.dashRadius > 0) { dashers++; maxDash = Math.max(maxDash, Math.abs(a.dashRate) * a.dashRadius) }
console.log(`children running circuits: ${dashers}, fastest circuit ${maxDash.toFixed(2)} m/s`)

// Settle, then plant the player in the northbound lane (u = +1.6) at s = 330.
PL.clearCrowdPlayer()
for (let f = 0; f < 3600; f++) { PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT) }

const prev = new Map()
const flowSpeed = () => {
  let stopped = 0, slow = 0, reach = 0
  for (const gi of w.promenadeGroups) {
    const g = w.groups[gi]
    const was = prev.get(gi)
    prev.set(gi, g.laneT)
    if (was === undefined) continue
    let moved = (g.laneT - was) * g.laneDir
    if (moved < -300) moved += win.span
    const pace = moved / (DT * 15)
    if (pace < 0.05) stopped++
    else if (pace < g.speed * 0.5) slow++
  }
  return { stopped, slow }
}

const LANE_U = Number(process.argv[2] ?? 1.6)
const [px, pz] = onPath(330, LANE_U)
const log = []
for (let f = 0; f <= 60 * 60; f++) {
  PL.setCrowdPlayer(px, pz, Math.PI, 0)
  PL.updatePlayerPresence(w.player, null, DT)
  B.stepCrowd(w, DT)
  if (f % 15 === 0) {
    const s = flowSpeed()
    if (f % 60 === 0 && f <= 60 * 20) log.push(`  t=${(f / 60).toFixed(0)}s stopped=${s.stopped} slow=${s.slow} yielding=${w.playerYielding} near=${w.nearPlayer.length}`)
  }
}
console.log(`player planted at u=${LANE_U}:`)
for (const line of log) console.log(line)

// And once they walk away again, does the stream recover?
PL.clearCrowdPlayer()
for (let f = 0; f < 60 * 20; f++) { PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT) }
const after = flowSpeed()
console.log(`20 s after the player leaves: stopped=${after.stopped} slow=${after.slow} of ${w.promenadeGroups.length} groups`)
let offLane = 0
for (const gi of w.promenadeGroups) if (Math.abs(w.groups[gi].flowU - w.groups[gi].flowHome) > 0.02) offLane++
console.log(`groups still off their lane: ${offLane}`)
