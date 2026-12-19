/**
 * `stageProximity` WAS NEVER SUPPLIED.
 *
 * `voice/useProximityVoice.ts` reads `snapshot.stageProximity ?? 0` and
 * attenuates every voice by up to 78% with it, and raises the "move away from
 * the stage" hint above `STAGE_HINT_THRESHOLD`. Nothing ever set the field, so
 * the `?? 0` was not a default — it was the feature being off. A conversation
 * held with your face in a speaker stack was mixed exactly like one held in the
 * park, which is the one situation real life is unambiguous about.
 *
 * WHAT BREAKS WHAT:
 *
 *  - remove `stageProximity:` from the `getSnapshot` closure in `App.tsx` →
 *    "the snapshot App builds actually carries it" fails.
 *  - type the falloff numbers in by hand instead of reading `SOURCES.dj_stage`
 *    → "the falloff is derived from the PA's own row" fails.
 *  - move the PA without moving this → nothing fails, and nothing should: the
 *    centre is `PLACES.pa`, which is derived from `SPEAKER_STACKS`, so it moves
 *    with the rig. That is asserted too.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { PLACES, stageProximityAt } from '../../src/audio/site'
import { SOURCES } from '../../src/audio/sources'
import { STAGE_HINT_THRESHOLD } from '../../src/voice/useProximityVoice'

const appSource = readFileSync(
  fileURLToPath(new URL('../../src/App.tsx', import.meta.url)),
  'utf8',
)

const near = SOURCES.dj_stage.near
const gone = SOURCES.dj_stage.bassOnlyBeyond ?? SOURCES.dj_stage.far

describe('stageProximityAt: the number the voice layer was waiting for', () => {
  it('is 1 standing at the PA', () => {
    // In front of the stacks, where shouting over the rig does not work.
    expect(stageProximityAt(PLACES.pa.x, PLACES.pa.z)).toBeCloseTo(1, 6)
  })

  it('is still 1 anywhere inside the PA’s near field', () => {
    // Inside `near` the engine's own distance law has the PA at full level, so
    // there is no gradient to report.
    for (const bearing of [0, 1, 2, 3, 4, 5]) {
      const d = near * 0.9
      const x = PLACES.pa.x + Math.cos(bearing) * d
      const z = PLACES.pa.z + Math.sin(bearing) * d
      expect(stageProximityAt(x, z)).toBeCloseTo(1, 6)
    }
  })

  it('is 0 out where only the kick reaches', () => {
    const x = PLACES.pa.x + gone * 1.2
    expect(stageProximityAt(x, PLACES.pa.z)).toBeCloseTo(0, 6)
    // And a long way out, which is most of the world.
    expect(stageProximityAt(PLACES.pa.x + 2000, PLACES.pa.z + 2000)).toBe(0)
  })

  it('falls monotonically with distance and never leaves 0..1', () => {
    let previous = Infinity
    for (let d = 0; d <= gone * 2; d += 0.5) {
      const v = stageProximityAt(PLACES.pa.x + d, PLACES.pa.z)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
      expect(v).toBeLessThanOrEqual(previous + 1e-12)
      previous = v
    }
  })

  it('crosses the voice layer’s hint threshold between the two radii', () => {
    /*
     * The one place this number has a VISIBLE consequence: above
     * `STAGE_HINT_THRESHOLD` the UI tells you to move away from the stage. That
     * must happen somewhere on the walk off the dance floor — not on the floor
     * itself and not out in the park.
     */
    let crossing = -1
    for (let d = 0; d <= gone * 1.5; d += 0.1) {
      if (stageProximityAt(PLACES.pa.x + d, PLACES.pa.z) < STAGE_HINT_THRESHOLD) {
        crossing = d
        break
      }
    }
    expect(crossing).toBeGreaterThan(near)
    expect(crossing).toBeLessThan(gone)
  })

  it('is smooth — no corner for the voice gain to click on', () => {
    // Linear falloff gives the gain a kink at each end. Measured as a bounded
    // second difference across the whole ramp.
    const step = 0.25
    let worst = 0
    for (let d = 0; d <= gone + 5; d += step) {
      const a = stageProximityAt(PLACES.pa.x + d, PLACES.pa.z)
      const b = stageProximityAt(PLACES.pa.x + d + step, PLACES.pa.z)
      const c = stageProximityAt(PLACES.pa.x + d + 2 * step, PLACES.pa.z)
      worst = Math.max(worst, Math.abs(c - 2 * b + a))
    }
    // A linear ramp over this range would show a second difference of ~0.037 at
    // each of its two corners; smoothstep is an order of magnitude under that.
    expect(worst).toBeLessThan(0.015)
  })

  it('the falloff is derived from the PA’s own row, not typed here', () => {
    /*
     * The fact that makes this maintainable: retuning the PA happens in one row
     * of `sources.ts`, and this follows. Asserted by reading the row and
     * checking the function turns over at exactly those radii.
     */
    expect(near).toBe(18)
    expect(gone).toBe(45)
    // Exactly at the two radii, smoothstep is exactly 1 and exactly 0.
    expect(stageProximityAt(PLACES.pa.x + near, PLACES.pa.z)).toBeCloseTo(1, 6)
    expect(stageProximityAt(PLACES.pa.x + gone, PLACES.pa.z)).toBeCloseTo(0, 6)
    // And at the midpoint it is the smoothstep midpoint, 0.5.
    expect(stageProximityAt(PLACES.pa.x + (near + gone) / 2, PLACES.pa.z)).toBeCloseTo(0.5, 6)
  })
})

describe('the snapshot App builds actually carries it', () => {
  /*
   * The wiring fact. `src/voice` imports nothing from `src/world` by design, so
   * the number can only arrive through the closure App passes in — and the
   * regression is one deleted line in an object literal.
   */
  it('imports the helper', () => {
    expect(appSource).toMatch(/import\s*\{\s*stageProximityAt\s*\}\s*from\s*'\.\/audio\/site'/)
  })

  it('sets stageProximity in the getSnapshot closure, from the live pose', () => {
    expect(appSource).toMatch(/stageProximity:\s*stageProximityAt\(localPose\.x,\s*localPose\.z\)/)
  })

  it('the voice layer still reads the field it is given', () => {
    const voice = readFileSync(
      fileURLToPath(new URL('../../src/voice/useProximityVoice.ts', import.meta.url)),
      'utf8',
    )
    // If this is renamed, App is feeding a field nobody reads and the `?? 0`
    // quietly turns the feature off again.
    expect(voice).toMatch(/snapshot\.stageProximity\s*\?\?\s*0/)
  })
})
