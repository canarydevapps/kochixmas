import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: true, moduleCache: false })
const B = await jiti.import('./src/world/crowd/behaviours.ts')
const PL = await jiti.import('./src/world/crowd/player.ts')
const DT = 1 / 60
const FRAMES = 1500

const cases = {
  'no player (baseline path)': () => { PL.clearCrowdPlayer() },
  'player in the dance crush': () => { PL.setCrowdPlayer(-62, -92, 0, 0) },
  'player walking the promenade': (f) => { PL.setCrowdPlayer(49, -60 + (f % 600) * 0.02, 0, 1.4) },
  'player under the rain tree': () => { PL.setCrowdPlayer(-22, -82, 0, 0) },
  'player at the railing': () => { PL.setCrowdPlayer(55.4, 40, 0, 0) },
}
const worlds = {}
const best = {}
for (const k of Object.keys(cases)) {
  const w = B.createCrowd({ count: 880, centerX: -22, centerZ: -91 })
  w.phase = 0.55; w.density = 1; w.night = 1
  worlds[k] = w
  best[k] = Infinity
}
// Interleaved, minimum of N: a load spike on this machine inflates whichever
// case it lands on, so the smallest time each case ever achieved is the only
// figure the others can be compared against.
for (let rep = 0; rep < 22; rep++) {
  for (const [k, place] of Object.entries(cases)) {
    const w = worlds[k]
    for (let f = 0; f < 200; f++) { place(f); PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT) }
    const t0 = performance.now()
    for (let f = 0; f < FRAMES; f++) { place(f); PL.updatePlayerPresence(w.player, null, DT); B.stepCrowd(w, DT) }
    const ms = (performance.now() - t0) / FRAMES
    if (ms < best[k]) best[k] = ms
  }
}
for (const k of Object.keys(cases)) {
  const w = worlds[k]
  let visible = 0
  for (const a of w.agents) if (a.visible) visible++
  console.log(`${k.padEnd(32)} ${best[k].toFixed(3)} ms/frame  (visible ${visible}, nearPlayer ${w.nearPlayer.length}, yielding ${w.playerYielding})`)
}
