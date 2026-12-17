// minimal canvas stub so the glow/banner textures can be built under node
;(globalThis as unknown as { document: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => null }) }
import { createBeatClock } from './beat'
import * as dz from './danceZone'
import { createDjLightRig } from './djLights'

// Drop pacing across a whole evening, and no two drops back to back.
for (const phase of [0.2, 0.6, 1.0]) {
  const clock = createBeatClock(7701)
  let t = 0
  const dropPhrases = new Set<number>()
  const phrasesSeen = new Set<number>()
  let strobeFrames = 0, frames = 0
  while (t < 600) {
    t += 1 / 30
    const s = clock.advance(t, phase)
    phrasesSeen.add(s.phraseIndex)
    if (s.drop) dropPhrases.add(s.phraseIndex)
    if (s.strobe) strobeFrames++
    frames++
  }
  let consecutive = 0
  for (const i of dropPhrases) if (dropPhrases.has(i + 1)) consecutive++
  console.log(`phase ${phase}: ${dropPhrases.size}/${phrasesSeen.size} phrases are drops`,
    `(1 in ${(phrasesSeen.size / Math.max(dropPhrases.size, 1)).toFixed(1)})`,
    `back-to-back=${consecutive}`,
    `strobe ${(100 * strobeFrames / frames).toFixed(0)}% of frames`)
}

// Beams must never extend below the grass.
const rig = createDjLightRig(7702)
const clock = createBeatClock(7701)
let worst = 0
for (let i = 0; i < 2000; i++) {
  const beat = clock.advance(i / 30, 1)
  rig.update({ beams: null, lenses: null, pools: null, heads: null }, beat, 1, 1)
  for (const f of rig.fixtures) {
    // replicate the clamp the way update() computes it, for the extreme pitches
    for (const pitch of [f.pitch, 0.56, -0.2]) {
      const dy = -Math.sin(pitch)
      const travel = dy < -0.02 ? Math.min(f.reach, f.position.y / -dy + 0.4) : f.reach
      worst = Math.min(worst, f.position.y + dy * travel)
    }
  }
}
console.log('deepest beam tip below ground:', worst.toFixed(2), 'm (expect ~-0.4)')
console.log('key light colour', rig.keyColor.getHexString(), 'intensity', rig.keyIntensity.toFixed(0))

console.log('counts  0 / .3 / .6 / 1 :',
  dz.suggestedCrowdCount(0), dz.suggestedCrowdCount(0.3),
  dz.suggestedCrowdCount(0.6), dz.suggestedCrowdCount(1))
console.log('tier split @1 :', dz.crowdTierSplit(1))
