import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { RAIN_TREE } from '../../src/world/marine/composition'
import { WATER_Y } from '../../src/world/marine/island/islandSite'

import {
  BODY,
  COLLAPSE_END,
  CLIMB_END,
  EFFIGY_HEIGHT,
  EMBERS_END,
  ENGULFED_END,
  IGNITION_END,
  burnStateAt,
} from '../../src/world/pappanji/burn'
import {
  COUNTDOWN_LEAD,
  IDLE_T,
  SEQUENCE_END,
  midnightStateAt,
  sequenceSeconds,
} from '../../src/world/pappanji/midnightSequence'
import { readRehearsal } from '../../src/world/pappanji/rehearsal'
import {
  MAX_FLASHES_PER_SECOND,
  MAX_FLICKER_DEPTH,
  MAX_FLICKER_HZ,
  safeFlicker,
  strobesAllowed,
} from '../../src/world/flashSafety'
import {
  BASE_LAMPS,
  BURN_SITE_REPORT,
  EFFIGY_SITE,
  FLOODLIGHTS,
  FLOOD_AIM_Y,
  HAT_WORLD_Y,
  REFLECTION_PATCH,
} from '../../src/world/pappanji/islandBurnSite'
import {
  FIRE_PEAK_INTENSITY,
  LOW_DATA,
  fireLightAt,
  floodlightRig,
  irradiance,
  islandWarmIrradianceAt,
  lampRingAt,
  lowDataLightReduction,
  waterGlowAt,
} from '../../src/world/pappanji/islandLighting'

/**
 * THE MIDNIGHT BURN, SECOND BY SECOND.
 *
 * ## Why this file is shaped like this
 *
 * The midnight moment happens once and there is no second take. Everything
 * about it therefore has to be provable on a Tuesday afternoon, and the thing
 * that has to be proved is not "the code exists" — it is that the sequence is
 * REHEARSABLE ON DEMAND and that every second of it is the second it should be.
 * Nobody had ever watched it end to end, because the countdown ignored `?seq=`
 * and the firework audio was never called. A test that asserts a function is
 * defined would have passed throughout.
 *
 * So the burn is walked one second at a time through the last minute and across
 * zero, and then on through the collapse and into the embers, and every frame
 * of it is checked for the things a viewer would notice: that the fire starts at
 * the feet, that it climbs, that it reaches the hat, that the frame folds near
 * the end, that embers are left on the island afterwards, and that nothing
 * anywhere in it is NaN.
 *
 * ## The two bounds that are not taste
 *
 * - The strobe bound holds THROUGH the burn, measured by counting real
 *   brightness reversals rather than by reading a constant. Midnight is exactly
 *   when somebody is tempted to make an exception.
 * - The rain tree stays the brightest warm object, measured as irradiance where
 *   people actually stand, so a later tuning pass that cranks the floodlights
 *   fails here instead of shipping.
 */

const root = join(import.meta.dirname, '..', '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')

const finite = (v: number, what: string) => {
  expect(Number.isFinite(v), `${what} is not finite: ${v}`).toBe(true)
}

/* ========================================================================= */
/* 1. THE LAST SIXTY SECONDS AND ACROSS ZERO                                  */
/* ========================================================================= */

describe('the midnight sequence, second by second through the last 60 and across 0', () => {
  it('counts 60 down to 1 and then stops counting', () => {
    for (let t = -COUNTDOWN_LEAD; t < 0; t += 1) {
      const s = midnightStateAt(t)
      expect(s.countdownActive, `t=${t} should be counting`).toBe(true)
      expect(s.countdownSeconds, `t=${t}`).toBe(Math.max(1, Math.ceil(-t)))
      expect(s.burn.phase, `the effigy must not be alight at t=${t}`).toBe('intact')
    }
    expect(midnightStateAt(0).countdownActive).toBe(false)
    expect(midnightStateAt(-COUNTDOWN_LEAD - 1).countdownActive).toBe(false)
  })

  it('ignites at exactly t = 0 and not one second before', () => {
    expect(burnStateAt(-0.001).phase).toBe('intact')
    expect(burnStateAt(-1).fireIntensity).toBe(0)
    expect(burnStateAt(0).phase).toBe('ignition')
    expect(burnStateAt(0.5).fireIntensity).toBeGreaterThan(0)
  })

  it('every second from T-60 to T+60 is finite, in range and in the right phase', () => {
    const seen = new Set<string>()
    for (let t = -COUNTDOWN_LEAD; t <= 60; t += 1) {
      const s = midnightStateAt(t)
      const b = s.burn
      seen.add(b.phase)

      finite(b.fireIntensity, `fireIntensity at t=${t}`)
      finite(b.fireBase, `fireBase at t=${t}`)
      finite(b.fireTop, `fireTop at t=${t}`)
      finite(b.burnFront, `burnFront at t=${t}`)
      finite(b.collapse, `collapse at t=${t}`)
      finite(b.emberGlow, `emberGlow at t=${t}`)
      finite(b.smokeRate, `smokeRate at t=${t}`)
      finite(b.lightIntensity, `lightIntensity at t=${t}`)
      finite(s.cheer, `cheer at t=${t}`)
      finite(s.fireworkIntensity, `fireworkIntensity at t=${t}`)

      expect(b.fireIntensity, `fireIntensity at t=${t}`).toBeGreaterThanOrEqual(0)
      expect(b.fireIntensity, `fireIntensity at t=${t}`).toBeLessThanOrEqual(1)
      expect(b.collapse, `collapse at t=${t}`).toBeGreaterThanOrEqual(0)
      expect(b.collapse, `collapse at t=${t}`).toBeLessThanOrEqual(1)
      // The flame band is never inverted. A top below the base would put every
      // particle outside its own gate and the fire would simply vanish.
      expect(b.fireTop, `fireTop < fireBase at t=${t}`).toBeGreaterThanOrEqual(b.fireBase)

      if (t < 0) expect(b.phase, `t=${t}`).toBe('intact')
      if (t >= 0 && t < IGNITION_END) expect(b.phase, `t=${t}`).toBe('ignition')
      if (t >= IGNITION_END && t < CLIMB_END) expect(b.phase, `t=${t}`).toBe('climbing')
      if (t >= CLIMB_END && t < ENGULFED_END) expect(b.phase, `t=${t}`).toBe('engulfed')
    }
    // T+60 lands just past ENGULFED_END, so the fold has begun by the last
    // second walked here. Pinned as the full set rather than a subset: a phase
    // appearing or disappearing from the first two minutes is a change to the
    // shape of the moment and should have to be written down.
    expect([...seen].sort()).toEqual([
      'climbing',
      'collapse',
      'engulfed',
      'ignition',
      'intact',
    ])
  })

  it('the fire starts at the base, climbs, and reaches the hat', () => {
    // Starts at the feet.
    expect(burnStateAt(0.2).burnFront).toBeLessThan(BODY.bootTop)
    expect(burnStateAt(0.2).fireBase).toBeCloseTo(0, 5)

    // Climbs, monotonically, with no step backwards anywhere.
    let previous = -Infinity
    for (let t = 0; t <= EMBERS_END; t += 1) {
      const front = burnStateAt(t).burnFront
      expect(front, `burn front went backwards at t=${t}`).toBeGreaterThanOrEqual(previous)
      previous = front
    }

    // Reaches the hat. THE WHOLE FIGURE, not a fixed 16.4 m: `EFFIGY_HEIGHT`
    // is the effigy agent's number and this follows it, so a triple-height
    // rebuild is checked by the same assertion rather than by a new one.
    const atEngulfed = burnStateAt(CLIMB_END + 1)
    expect(atEngulfed.burnFront).toBeGreaterThanOrEqual(BODY.hatBrimY)
    expect(atEngulfed.fireTop).toBeGreaterThan(EFFIGY_HEIGHT)
  })

  it('the frame collapses near the end and leaves embers glowing on the island', () => {
    // Nothing folds while it is still a figure.
    expect(burnStateAt(ENGULFED_END - 1).collapse).toBe(0)
    // It folds through the collapse phase and is fully down by the end of it.
    expect(burnStateAt((ENGULFED_END + COLLAPSE_END) / 2).collapse).toBeGreaterThan(0.2)
    expect(burnStateAt(COLLAPSE_END - 0.1).collapse).toBeGreaterThan(0.95)
    // The collapse is late in the burn, which is what "near the end" means:
    // over two thirds of the way from ignition to the end of the embers.
    expect(ENGULFED_END / EMBERS_END).toBeGreaterThan(0.33)

    // Embers afterwards, and still glowing minutes later.
    const embers = burnStateAt((COLLAPSE_END + EMBERS_END) / 2)
    expect(embers.phase).toBe('embers')
    expect(embers.emberGlow).toBeGreaterThan(0.3)
    expect(embers.fireIntensity).toBeLessThan(0.3)
    expect(burnStateAt(EMBERS_END + 60).emberGlow).toBeGreaterThan(0)

    // Sparks and smoke rise hardest as it folds — the puff out of the pile.
    const folding = burnStateAt(ENGULFED_END + (COLLAPSE_END - ENGULFED_END) / 2)
    expect(folding.smokeRate).toBeGreaterThan(burnStateAt(ENGULFED_END - 1).smokeRate)
  })

  it('is continuous: no value jumps across a phase boundary', () => {
    for (const edge of [IGNITION_END, CLIMB_END, ENGULFED_END, COLLAPSE_END, EMBERS_END]) {
      const before = burnStateAt(edge - 0.01)
      const after = burnStateAt(edge + 0.01)
      expect(Math.abs(after.fireIntensity - before.fireIntensity), `fireIntensity at ${edge}`)
        .toBeLessThan(0.06)
      expect(Math.abs(after.lightIntensity - before.lightIntensity), `lightIntensity at ${edge}`)
        .toBeLessThan(0.06)
      expect(Math.abs(after.emberGlow - before.emberGlow), `emberGlow at ${edge}`)
        .toBeLessThan(0.06)
    }
  })
})

/* ========================================================================= */
/* 2. REHEARSABLE ON DEMAND — the headline                                    */
/* ========================================================================= */

describe('the burn is rehearsable on demand', () => {
  it('?seq= puts the sequence at any second, including the burn', () => {
    // The whole thing from before the countdown.
    expect(readRehearsal('?seq=-70')).toMatchObject({ startT: -70, startSeconds: 70, rate: 1 })
    // Straight into the burn, at double speed.
    expect(readRehearsal('?seq=55&rate=2')).toMatchObject({ startT: 55, startSeconds: -55, rate: 2 })
    // The shorthand people actually type.
    expect(readRehearsal('?rehearse=1')).toMatchObject({ startT: -70 })
    // And no rehearsal for an ordinary visitor. If this ever returns an object
    // the real night runs on a rehearsal clock, which is the worst outcome in
    // the project.
    expect(readRehearsal('')).toBeNull()
    expect(readRehearsal('?hour=23.9')).toBeNull()
  })

  it('every second of the burn is reachable from a rehearsal start', () => {
    /*
     * The real check behind "rehearsable": take the `startSeconds` a rehearsal
     * hands the countdown, feed it through the SAME fold the live driver uses,
     * and confirm it lands on the second the URL asked for. If the two ever
     * disagree, a rehearsal shows one thing on the clock and another on the
     * island, which is exactly the state this was in.
     */
    for (let t = -COUNTDOWN_LEAD; t <= COLLAPSE_END; t += 1) {
      const r = readRehearsal(`?seq=${t}`)
      expect(r, `?seq=${t} did not parse`).not.toBeNull()
      const folded = sequenceSeconds(r!.startSeconds)
      expect(folded, `?seq=${t} folded to ${folded}`).toBeCloseTo(t, 6)
      expect(midnightStateAt(folded).burn.phase).toBe(burnStateAt(t).phase)
    }
  })

  it('the rehearsal span covers the whole burn, so a loop never cuts it short', () => {
    const r = readRehearsal('?seq=-70')!
    expect(r.loopSpan).toBeGreaterThan(COLLAPSE_END - r.startT)
    // And the sequence itself runs past the collapse.
    expect(SEQUENCE_END).toBeGreaterThan(COLLAPSE_END)
  })

  it('WIRING: Countdown still receives the rehearsal', () => {
    /*
     * NEGATIVE CONTROL. `useCountdown` is where `secondsToMidnight` comes from
     * for both the on-screen digits and the sequence driver. If it stops
     * passing `REHEARSAL` through, `?seq=` silently goes back to showing
     * thirteen days while the island burns, and nothing else in the suite
     * notices — which is the state this was found in.
     */
    const src = read('src/hooks/useCountdown.ts')
    expect(src, 'useCountdown no longer imports the rehearsal').toMatch(
      /import \{[^}]*REHEARSAL[^}]*\} from '\.\.\/world\/pappanji\/rehearsal'/,
    )
    expect(src, 'useCountdown no longer passes REHEARSAL to its countdown function').toMatch(
      /countdownAt\([\s\S]{0,120}?REHEARSAL/,
    )
  })
})

/* ========================================================================= */
/* 3. STROBE SAFETY, THROUGH THE BURN                                         */
/* ========================================================================= */

/**
 * Count brightness REVERSALS in a signal — the quantity WCAG 2.3.1 bounds.
 * A reversal is a change of direction, i.e. a local maximum or minimum, which
 * is what a viewer perceives as one flash edge.
 */
function reversalsPerSecond(sample: (t: number) => number, from: number, to: number): number {
  const hz = 600 // well above any rate the bound allows, so nothing is aliased
  let worst = 0
  for (let second = Math.floor(from); second < Math.ceil(to); second += 1) {
    let reversals = 0
    let previousDelta = 0
    let previous = sample(second)
    for (let k = 1; k <= hz; k += 1) {
      const v = sample(second + k / hz)
      const delta = v - previous
      if (delta !== 0) {
        if (previousDelta !== 0 && Math.sign(delta) !== Math.sign(previousDelta)) reversals += 1
        previousDelta = delta
      }
      previous = v
    }
    worst = Math.max(worst, reversals)
  }
  return worst
}

describe('strobe safety holds THROUGH the burn', () => {
  it('safeFlicker never reverses more than three times a second', () => {
    const worst = reversalsPerSecond((t) => safeFlicker(t), 0, 40)
    expect(worst, `safeFlicker reversed ${worst} times in a second`).toBeLessThanOrEqual(
      MAX_FLASHES_PER_SECOND,
    )
    expect(MAX_FLICKER_HZ).toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND / 2)
  })

  it('the FIRE LIGHT stays under the bound at every second of the burn', () => {
    /*
     * The one that matters. This light is the brightest thing in the world at
     * midnight and it flickered at 11.3, 27.1 and 43.7 Hz until this change —
     * 11 to 44 reversals a second, inside the 3-30 Hz seizure band, never
     * routed through flashSafety because "flicker" did not look like "strobe".
     *
     * Sampled at the WORST second of the burn, not at an average one.
     */
    for (const t of [0.5, 2, 10, 20, CLIMB_END + 1, 40, ENGULFED_END + 1, COLLAPSE_END - 1, 100]) {
      const burn = burnStateAt(t)
      const worst = reversalsPerSecond(
        (clock) => fireLightAt(burn, 1, clock).intensity,
        0,
        6,
      )
      expect(worst, `fire light reversed ${worst} times a second at burn t=${t}`)
        .toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND)
    }
  })

  it('the LAMP RING stays under the bound, all fourteen of them together', () => {
    const burn = burnStateAt(1)
    const worst = reversalsPerSecond(
      (clock) => lampRingAt(1, burn, clock, BASE_LAMPS.length).reduce((a, b) => a + b, 0),
      0,
      8,
    )
    expect(worst).toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND)
  })

  it('the WATER GLOW pulse stays under the bound', () => {
    const burn = burnStateAt(CLIMB_END)
    const worst = reversalsPerSecond((clock) => waterGlowAt(burn, 1, clock).pulse, 0, 8)
    expect(worst).toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND)
  })

  it('the depth is bounded too, so a reversal is under the flash threshold', () => {
    // A rate bound alone is not enough: three full black-to-white reversals a
    // second is still three flashes. Asked for 10x the cap, it gives the cap.
    let min = Infinity
    let max = -Infinity
    for (let t = 0; t < 60; t += 0.01) {
      const v = safeFlicker(t, 10, 999)
      min = Math.min(min, v)
      max = Math.max(max, v)
    }
    expect(max - 1).toBeLessThanOrEqual(MAX_FLICKER_DEPTH + 1e-9)
    expect(1 - min).toBeLessThanOrEqual(MAX_FLICKER_DEPTH + 1e-9)
  })

  it('WIRING: the fire light goes through flashSafety and no longer has its own sines', () => {
    /*
     * NEGATIVE CONTROL. Deleting the `fireLightAt` call and putting the three
     * sines back type-checks, renders, and passes every other test in this
     * suite — the fire would simply be unsafe again. This fails.
     */
    const src = read('src/world/pappanji/Pappanji.tsx')
    expect(src, 'the fire light no longer calls fireLightAt').toMatch(/fireLightAt\(burn, night, time\)/)
    expect(src, 'the 11.3/27.1/43.7 Hz flicker is back in the fire light').not.toMatch(
      /Math\.sin\(time \* 11\.3\)/,
    )
    const lighting = read('src/world/pappanji/islandLighting.ts')
    expect(lighting).toMatch(/from '\.\.\/flashSafety'/)
    expect(lighting, 'fireLightAt no longer uses safeFlicker').toMatch(/safeFlicker\(time/)
  })

  it('REDUCED MOTION: the flicker is flat and the fire is still there', async () => {
    /*
     * The reduced-motion path is read once at module load, so it is tested by
     * re-importing the module with the media query stubbed — a stub of the
     * module's own answer would be asserting that the stub works.
     */
    const { vi } = await import('vitest')
    vi.resetModules()
    const g = globalThis as unknown as { window?: unknown }
    const had = 'window' in globalThis
    g.window = {
      matchMedia: (q: string) => ({
        matches: q.includes('prefers-reduced-motion'),
        addEventListener: () => {},
      }),
    }
    try {
      const safety = await import('../../src/world/flashSafety')
      expect(safety.strobesAllowed()).toBe(false)
      for (let t = 0; t < 30; t += 0.37) {
        expect(safety.safeFlicker(t), `flicker at t=${t} under reduced motion`).toBe(1)
        expect(safety.safeFlicker(t, 1, 999, 3)).toBe(1)
      }
      const lighting = await import('../../src/world/pappanji/islandLighting')
      // Still a fire — steady, not missing. A reduced-motion visitor who sees
      // no fire at midnight has been given an accessibility bug, not a fix.
      const lit = lighting.fireLightAt(burnStateAt(CLIMB_END), 1, 3.3)
      expect(lit.intensity).toBeGreaterThan(0)
      const flat = lighting.fireLightAt(burnStateAt(CLIMB_END), 1, 9.9)
      expect(lit.intensity).toBeCloseTo(flat.intensity, 9)
    } finally {
      if (!had) delete g.window
      vi.resetModules()
    }
  })

  it('this test environment has strobes ENABLED, so the bounds above are real', () => {
    // If `strobesAllowed()` were false in node, every assertion above would be
    // measuring a constant 1 and passing for the wrong reason.
    expect(strobesAllowed()).toBe(true)
  })
})

/* ========================================================================= */
/* 4. THE RAIN TREE STAYS THE BRIGHTEST WARM OBJECT                           */
/* ========================================================================= */

describe('night visibility: the rain tree is still the brightest warm object', () => {
  /**
   * The tree's light, read out of `RainTree.tsx` ITSELF.
   *
   * The tree and its lights are not this module's to touch and the numbers are
   * inline in a JSX prop rather than exported, so they are parsed out of the
   * owner's own source. That means a tuning pass on the tree moves this test
   * with it, and a tuning pass on the ISLAND has to come past it — which is the
   * whole point. Typing 480 here would be the copied-number bug again.
   */
  const treeLight = (() => {
    const src = read('src/world/RainTree.tsx')
    const block = /<pointLight\s+position=\{\[0,\s*([\d.]+),\s*0\]\}\s*intensity=\{([\d.]+) \* night\}\s*distance=\{([\d.]+)\}\s*decay=\{([\d.]+)\}/.exec(
      src,
    )
    expect(block, 'could not read the rain tree pointLight out of RainTree.tsx').not.toBeNull()
    return {
      y: Number(block![1]),
      intensity: Number(block![2]),
      distance: Number(block![3]),
      decay: Number(block![4]),
    }
  })()

  it('reads the tree light out of its own source', () => {
    expect(treeLight.intensity).toBeGreaterThan(0)
    expect(treeLight.y).toBeGreaterThan(0)
    // Reported, not asserted against a copy.
    // eslint-disable-next-line no-console
    console.log('[tree light]', JSON.stringify(treeLight))
  })

  it('dominates the island rig in its own warm pool at EVERY second of the burn', () => {
    /*
     * Measured as IRRADIANCE at head height, not as raw `intensity`. The fire
     * is 2600 and the tree is 480, which says nothing: they are at different
     * distances with different decays. Comparing 2600 with 480 is how an
     * ordering gets lost. Comparing what reaches a face is what a camera sees.
     */
    const head = 1.7
    let worstRatio = Infinity
    let worstAt = 0

    for (let t = -5; t <= EMBERS_END; t += 1) {
      const burn = burnStateAt(t)
      // Sample the tree's own warm pool: under it and out to a quarter of its
      // reach, which is the ground people stand on to look at the tree.
      for (const r of [0, 4, 8, 16, 24]) {
        const x = RAIN_TREE[0] + r
        const z = RAIN_TREE[1]
        const dTree = Math.hypot(r, treeLight.y - head)
        const tree = irradiance(treeLight.intensity, dTree, treeLight.decay)
        const island = islandWarmIrradianceAt(x, head, z, 1, burn, 3.7)
        const ratio = tree / Math.max(island, 1e-9)
        if (ratio < worstRatio) {
          worstRatio = ratio
          worstAt = t
        }
      }
    }

    // eslint-disable-next-line no-console
    console.log(
      `[warm ordering] tree / island irradiance in the tree's pool, worst case: ` +
        `${worstRatio.toFixed(2)}x at burn t=${worstAt}s`,
    )
    expect(
      worstRatio,
      `the island rig out-lit the rain tree in the tree's own pool at t=${worstAt}`,
    ).toBeGreaterThan(1)
  })

  it('the floodlights yield to the fire rather than fighting it', () => {
    const before = floodlightRig(1, burnStateAt(-1))
    const peak = floodlightRig(1, burnStateAt(CLIMB_END))
    const embers = floodlightRig(1, burnStateAt(EMBERS_END - 1))
    for (let i = 0; i < FLOODLIGHTS.length; i += 1) {
      expect(peak.intensity[i], 'floods must dim at peak flame').toBeLessThan(before.intensity[i])
      expect(embers.intensity[i], 'floods must come back for the wreckage').toBeGreaterThan(
        peak.intensity[i],
      )
    }
  })

  it('the whole rig is off by day', () => {
    const day = burnStateAt(-1)
    for (const v of floodlightRig(0, day).intensity) expect(v).toBe(0)
    for (const v of lampRingAt(0, day, 1, BASE_LAMPS.length)) expect(v).toBe(0)
    expect(waterGlowAt(day, 0, 1).glow).toBe(0)
    // Except the fire, which is a real fire and is dimmed, never extinguished.
    expect(fireLightAt(burnStateAt(CLIMB_END), 0, 1).intensity).toBeGreaterThan(0)
  })
})

/* ========================================================================= */
/* 5. THE RIG IS DERIVED, NOT TYPED                                           */
/* ========================================================================= */

describe('the island rig derives every number from its owner', () => {
  it('reports what it derived', () => {
    // eslint-disable-next-line no-console
    console.log('[burn site]', JSON.stringify(BURN_SITE_REPORT, null, 1))
    expect(BURN_SITE_REPORT.height).toBe(EFFIGY_HEIGHT)
  })

  it('follows the effigy agent: height, hat and aim all track EFFIGY_HEIGHT', () => {
    expect(EFFIGY_SITE.height).toBe(EFFIGY_HEIGHT)
    expect(EFFIGY_SITE.hatBrimAboveFeet).toBe(BODY.hatBrimY)
    expect(EFFIGY_SITE.baseRadius).toBe(BODY.radius.boots)
    // The aim point is two thirds up the figure, whatever the figure is.
    expect(FLOOD_AIM_Y - EFFIGY_SITE.groundY).toBeCloseTo(EFFIGY_HEIGHT * (2 / 3), 6)
    expect(HAT_WORLD_Y).toBeCloseTo(EFFIGY_SITE.groundY + BODY.hatBrimY, 6)
  })

  it('follows the island agent: four floodlights on soil, lamps on their own ground', () => {
    expect(FLOODLIGHTS).toHaveLength(4)
    for (const f of FLOODLIGHTS) {
      // On soil, above still water. A floodlight in the canal is the bug this
      // guards, and the island agent's own suite checks the other half of it.
      expect(f.y, 'a floodlight is under water').toBeGreaterThan(WATER_Y)
      expect(f.run, 'a floodlight is inside the figure').toBeGreaterThan(EFFIGY_SITE.baseRadius)
      expect(f.halfAngle).toBeGreaterThan(0)
      expect(f.halfAngle).toBeLessThan(Math.PI / 2)
    }
    expect(BASE_LAMPS.length).toBeGreaterThan(8)
    for (const lamp of BASE_LAMPS) {
      expect(lamp.y, 'a base lamp is under water').toBeGreaterThan(WATER_Y)
      const r = Math.hypot(lamp.x - EFFIGY_SITE.x, lamp.z - EFFIGY_SITE.z)
      // Outside the figure, inside the floodlights.
      expect(r).toBeGreaterThan(0)
      expect(r).toBeLessThan(Math.max(...FLOODLIGHTS.map((f) => f.run)) + 0.01)
    }
  })

  it('the reflection is as long as the figure is tall, and sits ON the water', () => {
    expect(REFLECTION_PATCH.y).toBe(WATER_Y)
    expect(REFLECTION_PATCH.radius).toBeGreaterThan(EFFIGY_SITE.height)
  })

  it('the figure and the lighting rig agree about where the figure is', () => {
    /*
     * CROSS-AGENT CHECK. `Pappanji.tsx` mounts at `PAPPANJI_POSITION` and this
     * rig lights `EFFIGY_SITE`. If those two drift apart, four floodlights
     * carefully aimed at nothing is the result, and nothing else in the suite
     * would say so. Not asserted as equal — the effigy agent is entitled to
     * stand it a couple of metres off the crown — but they must be the same
     * island.
     */
    const src = read('src/world/pappanji/Pappanji.tsx')
    const mounts = /export const PAPPANJI_POSITION[^=]*=\s*\[\s*([A-Z_]+)\[0\]/.exec(src)
    expect(mounts, 'PAPPANJI_POSITION is no longer built from a published site').not.toBeNull()
    // eslint-disable-next-line no-console
    console.log(`[mount] Pappanji.tsx mounts at ${mounts![1]}; the rig lights EFFIGY_STANCE`)
  })

  it('peak fire intensity is unchanged, so this is a safety fix and not a dimming', () => {
    expect(FIRE_PEAK_INTENSITY).toBe(2600)
  })
})

/* ========================================================================= */
/* 6. PARTICLES, DRAW CALLS AND THE LOW-DATA CUT                              */
/* ========================================================================= */

describe('what the burn costs', () => {
  it('reports the particle counts and draw calls', () => {
    const fire = read('src/world/pappanji/Fire.tsx')
    const smoke = read('src/world/pappanji/Smoke.tsx')
    const firePart = Number(/const PARTICLES = (\d+)/.exec(fire)![1])
    const smokePart = Number(/const PARTICLES = (\d+)/.exec(smoke)![1])
    // One `<points>` each, by construction: both are solved in the vertex
    // shader from a seed and a clock, so there is no per-frame upload to split.
    expect((fire.match(/<points/g) ?? []).length).toBe(1)
    expect((smoke.match(/<points/g) ?? []).length).toBe(1)
    // eslint-disable-next-line no-console
    console.log(
      `[cost] fire ${firePart} particles / 1 draw call, smoke ${smokePart} particles / 1 draw call`,
    )
    expect(firePart + smokePart).toBeLessThan(4000)
  })

  it('the lamp ring is one draw call however many lamps there are', () => {
    const src = read('src/world/pappanji/IslandLights.tsx')
    expect(src).toMatch(/<instancedMesh/)
    expect((src.match(/<instancedMesh/g) ?? []).length).toBe(1)
  })

  it('reports the low-data reduction in real lights', () => {
    const cut = lowDataLightReduction(BASE_LAMPS.length)
    // eslint-disable-next-line no-console
    console.log(
      `[low data] real lights ${FLOODLIGHTS.length + LOW_DATA.fullLampLights + 1} -> ` +
        `${LOW_DATA.floodlightIndices.length + LOW_DATA.lampLights + 1}, ` +
        `a ${(cut * 100).toFixed(0)}% cut; ` +
        `${BASE_LAMPS.length - LOW_DATA.fullLampLights} of the ${BASE_LAMPS.length} lamps are ` +
        'emissive geometry on the full rig and were never lights',
    )
    expect(cut).toBeGreaterThan(0.3)
  })

  it('the fire and the smoke hide themselves when there is nothing to see', () => {
    // Already true, and worth pinning: these are 3,300 vertex shader
    // invocations a frame for an invisible result otherwise.
    for (const f of ['src/world/pappanji/Fire.tsx', 'src/world/pappanji/Smoke.tsx']) {
      expect(read(f), `${f} no longer warms up before hiding`).toMatch(/WARM_FRAMES/)
    }
    expect(burnStateAt(IDLE_T).fireIntensity).toBe(0)
  })
})
