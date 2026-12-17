import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const DT = 1 / 60
const FRAMES = 2000

function run(label, place) {
  const w = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 })
  w.phase = 0.55; w.density = 1; w.night = 1
  // Warm the JIT on the same code path before timing it.
  for (let f = 0; f < 600; f++) { place(w, f); B.stepCrowd(w, DT) }
  const best = []
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now()
    for (let f = 0; f < FRAMES; f++) { place(w, f); B.stepCrowd(w, DT) }
    best.push((performance.now() - t0) / FRAMES)
  }
  best.sort((a, b) => a - b)
  let visible = 0, near = 0
  for (const a of w.agents) if (a.visible) visible++
  near = w.nearPlayer.length
  console.log(`${label.padEnd(34)} ${best[0].toFixed(3)} ms/frame   (visible ${visible}, nearPlayer ${near})`)
}

run('no player (baseline path)', (w) => { PL.clearCrowdPlayer(); PL.updatePlayerPresence(w.player, null, DT) })

// Standing in the thick of the dance floor: the worst case for the floor, which
// is otherwise skipped entirely.
run('player in the dance crush', (w) => {
  PL.setCrowdPlayer(-62, -92, 0, 0)
  PL.updatePlayerPresence(w.player, null, DT)
})

// Walking the promenade: the worst case for the streams.
run('player walking the promenade', (w, f) => {
  const s = 300 + (f % 600) * 0.025
  PL.setCrowdPlayer(49 + Math.sin(s * 0.01) * 1.5, -60 + (f % 600) * 0.02, 0, 1.4)
  PL.updatePlayerPresence(w.player, null, DT)
})

// Standing under the crown, where the canopy ring is densest.
run('player under the rain tree', (w) => {
  PL.setCrowdPlayer(-22, -82, 0, 0)
  PL.updatePlayerPresence(w.player, null, DT)
})
