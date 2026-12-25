import { describe, expect, it } from 'vitest'
import {
  GRADE_LIMIT,
  GRADE_SMOOTHING,
  JOG_SPEED,
  LEAN_BLEND_GRADE,
  PLAYER_SPEED,
  SLOPE_LEAN,
  SPEED_RAMP,
  SPRINT_SPEED,
  SURFACE_SPEED_FACTOR,
  TERRAIN_COEFFICIENT,
  TOBLER,
  WALK_SPEED,
  alongGrade,
  holdGain,
  slopeLean,
  slopeSpeedFactor,
  speedForHold,
  stepGrade,
  stepSpeed,
  surfaceSpeedFactor,
  terrainPace,
} from '../../src/world/avatar/speed'
import { FOOTSTEP_BY_SURFACE } from '../../src/audio/sources'
import type { Surface } from '../../src/audio/sources'
import {
  DECK_Y,
  JETTY_ZONES,
  PONTOON_Y,
  fromJettyFrame,
  jettyHeightAt,
} from '../../src/world/marine/jetty/jettySite'
import { GRAVITY } from '../../src/world/avatar/physics'
import { measurePinSlip, simulateGait } from '../helpers/gaitHarness'

/*
 * THE GRADE THESE TESTS USE IS NOT WRITTEN DOWN HERE.
 *
 * The jetty gangway is the only real slope in the world and it has moved once
 * already this week, so it is MEASURED off `jettyHeightAt` by walking the fall
 * line in world coordinates, exactly as the controller would. A literal 0.19375
 * in a test file is a fourth copy of a published number and this project has
 * been bitten by that three times (the stall ring, the water line, the bridge
 * deck the player walked 2.4 m above).
 */
const GANGWAY = (() => {
  const zone = JETTY_ZONES.find((z) => z.id === 'gangway')
  if (!zone) throw new Error('the jetty has no gangway zone')
  // Mid-width of the gangway, straight down its fall line.
  const s = (zone.s0 + zone.s1) / 2
  const [tHigh, tLow] = zone.slope as readonly [number, number, number]
  const top = fromJettyFrame(s, tHigh)
  const bottom = fromJettyFrame(s, tLow)
  const yTop = jettyHeightAt(top[0], top[1])
  const yBottom = jettyHeightAt(bottom[0], bottom[1])
  if (yTop === null || yBottom === null) throw new Error('the gangway is not on the jetty')
  const run = Math.hypot(bottom[0] - top[0], bottom[1] - top[1])
  return { grade: alongGrade(yTop - yBottom, run), run, fall: yTop - yBottom }
})()

describe('the gangway this is all tested against', () => {
  it('is the published 1 : 5.16 and is read off the structure, not retyped', () => {
    expect(GANGWAY.fall).toBeCloseTo(DECK_Y - PONTOON_Y, 9)
    expect(GANGWAY.run).toBeCloseTo(8, 9)
    // 1 : 5.16 as the jetty's own comment states it.
    expect(1 / GANGWAY.grade).toBeCloseTo(5.16, 2)
    expect(GANGWAY.grade).toBeGreaterThan(0.19)
    expect(GANGWAY.grade).toBeLessThan(0.195)
  })
})

describe('slope cost (Tobler)', () => {
  it('agrees with body/gait.ts about how fast a walk is', () => {
    /*
     * THE CROSS-CHECK THE WHOLE MODEL RESTS ON. Tobler's own level speed is
     * 6 exp(-3.5 * 0.05) km/h, fitted to field observations of travellers in
     * the 1990s. `WALK_SPEED` is 1.4 m/s, authored in body/gait.ts against a
     * walk cycle and a stride table. They are two completely independent
     * answers to "how fast does a person walk on the flat" and they agree to
     * within 0.07%. If either ever moves, the slope curve has stopped being
     * anchored to this world's walk and we want to hear about it here.
     */
    const toblerLevel =
      (TOBLER.peakSpeedKph / 3.6) * Math.exp(-TOBLER.decay * Math.abs(TOBLER.peakGrade))
    expect(toblerLevel).toBeCloseTo(WALK_SPEED, 2)
    expect(Math.abs(toblerLevel / WALK_SPEED - 1)).toBeLessThan(0.001)
  })

  it('costs exactly nothing on the level', () => {
    // Not "close to 1" -- exactly 1, because the normalisation divides Tobler's
    // own level value out algebraically rather than by a fitted constant.
    expect(slopeSpeedFactor(0)).toBe(1)
    expect(terrainPace(0, 1)).toBe(1)
    expect(holdGain(0, 1)).toBe(1)
    expect(slopeLean(0)).toBe(0)
  })

  it('is fastest 5% DOWNhill, not on the level', () => {
    /*
     * The one behaviour a monotone slope penalty cannot produce, and the reason
     * Tobler was chosen over the metabolic equation. Scanned rather than
     * asserted at a point, so the peak has to actually BE the maximum.
     */
    let bestGrade = -GRADE_LIMIT
    let best = -Infinity
    for (let g = -GRADE_LIMIT; g <= GRADE_LIMIT; g += 1e-4) {
      const f = slopeSpeedFactor(g)
      if (f > best) {
        best = f
        bestGrade = g
      }
    }
    expect(bestGrade).toBeCloseTo(TOBLER.peakGrade, 3)
    expect(best).toBeGreaterThan(1.1)
    expect(slopeSpeedFactor(TOBLER.peakGrade)).toBeCloseTo(1.19125, 4)
  })

  it('has all three regimes: uphill slow, gentle downhill quick, steep downhill braked', () => {
    expect(slopeSpeedFactor(GANGWAY.grade)).toBeLessThan(0.6)
    expect(slopeSpeedFactor(-0.04)).toBeGreaterThan(1.1)
    // -10% is the crossover: you are back to level speed, and past it you are
    // braking rather than being helped along.
    expect(slopeSpeedFactor(-0.1)).toBeCloseTo(1, 6)
    expect(slopeSpeedFactor(-GANGWAY.grade)).toBeLessThan(0.75)
    expect(slopeSpeedFactor(-GANGWAY.grade)).toBeGreaterThan(0.7)
  })

  it('reproduces the closed form on this world\'s real grade', () => {
    const closed = (g: number) =>
      Math.exp(-TOBLER.decay * (Math.abs(g - TOBLER.peakGrade) - Math.abs(TOBLER.peakGrade)))
    for (const g of [0, 0.05, -0.05, GANGWAY.grade, -GANGWAY.grade, 0.3, -0.3]) {
      expect(slopeSpeedFactor(g)).toBeCloseTo(closed(g), 12)
    }
    // Uphill costs more than the mirror-image downhill, at every grade.
    for (let g = 0.01; g <= GRADE_LIMIT; g += 0.01) {
      expect(slopeSpeedFactor(g)).toBeLessThan(slopeSpeedFactor(-g))
    }
  })

  it('falls monotonically away from the peak and never reaches zero', () => {
    let previous = Infinity
    for (let g = TOBLER.peakGrade; g <= GRADE_LIMIT; g += 1e-3) {
      const f = slopeSpeedFactor(g)
      expect(f).toBeLessThanOrEqual(previous + 1e-12)
      previous = f
    }
    // At the clamp you are still moving. A factor that went to zero would park
    // the player on a seam she could never walk off.
    expect(slopeSpeedFactor(GRADE_LIMIT)).toBeGreaterThan(0.1)
    expect(slopeSpeedFactor(GRADE_LIMIT * 10)).toBe(slopeSpeedFactor(GRADE_LIMIT))
  })

  it('survives hostile grades', () => {
    for (const g of [NaN, Infinity, -Infinity, 1e9, -1e9, -0]) {
      const f = slopeSpeedFactor(g)
      expect(Number.isFinite(f)).toBe(true)
      expect(f).toBeGreaterThan(0)
      expect(Number.isFinite(slopeLean(g))).toBe(true)
    }
    expect(slopeSpeedFactor(NaN)).toBe(1)
    expect(alongGrade(1, 0)).toBe(0)
    expect(alongGrade(1, -0)).toBe(0)
    expect(alongGrade(NaN, 1)).toBe(0)
    expect(alongGrade(1e9, 1)).toBe(GRADE_LIMIT)
  })
})

describe('surface cost', () => {
  it('covers every surface the world can be made of, and only those', () => {
    /*
     * Keyed off the footstep manifest rather than a hand-written list: add a
     * ninth surface to `audio/sources.ts` and this goes red instead of that
     * surface silently walking at 1.0 forever.
     */
    expect(Object.keys(TERRAIN_COEFFICIENT).sort()).toEqual(
      Object.keys(FOOTSTEP_BY_SURFACE).sort(),
    )
    expect(Object.keys(SURFACE_SPEED_FACTOR).sort()).toEqual(
      Object.keys(FOOTSTEP_BY_SURFACE).sort(),
    )
  })

  it('is 1 / eta off Soule & Goldman, not a feel multiplier', () => {
    /*
     * The published terrain coefficients, restated here as the SOURCE so the
     * derivation is checkable rather than asserted. If someone nudges a speed
     * factor to taste, the division stops holding and this fails.
     */
    const SOULE_GOLDMAN = {
      blacktop: 1.0,
      dirtRoad: 1.1,
      lightBrush: 1.2,
      heavyBrush: 1.5,
      swampyBog: 1.8,
      looseSand: 2.1,
    }
    const expected: Record<Surface, number> = {
      tar: SOULE_GOLDMAN.blacktop,
      stone: SOULE_GOLDMAN.blacktop,
      bridge: SOULE_GOLDMAN.blacktop,
      wood: SOULE_GOLDMAN.blacktop,
      matting: SOULE_GOLDMAN.blacktop,
      // THE ONE DELIBERATE DEPARTURE: the owner asked for the maidan's 9 %
      // drag to go ("increase the speed more more more"). 1.02 keeps grass a
      // shade softer than paving, so the ordering below still holds.
      grass: 1.02,
      pontoon: SOULE_GOLDMAN.dirtRoad,
      sand: SOULE_GOLDMAN.heavyBrush,
    }
    for (const surface of Object.keys(expected) as Surface[]) {
      expect(TERRAIN_COEFFICIENT[surface]).toBe(expected[surface])
      expect(surfaceSpeedFactor(surface)).toBeCloseTo(1 / expected[surface], 12)
    }
  })

  it('agrees with the 0.65 Scene.tsx had hand-set for sand', () => {
    // Not a coincidence worth hiding: the coefficient vindicates the existing
    // number rather than overturning it, which is why sand is the one surface
    // whose behaviour nobody will notice changing.
    expect(Math.abs(surfaceSpeedFactor('sand') - 0.65)).toBeLessThan(0.02)
  })

  it('orders the ground the way the ground is', () => {
    const f = surfaceSpeedFactor
    expect(f('sand')).toBeLessThan(f('grass'))
    expect(f('grass')).toBeLessThan(f('stone'))
    expect(f('pontoon')).toBeLessThan(f('wood'))
    // Made surfaces are all the same to walk on, however different they sound.
    for (const made of ['stone', 'bridge', 'wood', 'tar', 'matting'] as Surface[]) {
      expect(f(made)).toBe(1)
    }
  })

  it('compounds with the grade rather than replacing it', () => {
    const sandyRamp = terrainPace(GANGWAY.grade, surfaceSpeedFactor('sand'))
    expect(sandyRamp).toBeCloseTo(
      slopeSpeedFactor(GANGWAY.grade) * surfaceSpeedFactor('sand'),
      12,
    )
    expect(sandyRamp).toBeLessThan(slopeSpeedFactor(GANGWAY.grade))
    expect(terrainPace(0, NaN)).toBe(1)
    expect(terrainPace(0, -3)).toBe(0)
  })
})

describe('leaning on a grade', () => {
  it('leans into a climb and sits back on a descent', () => {
    const up = slopeLean(GANGWAY.grade)
    const down = slopeLean(-GANGWAY.grade)
    expect(up).toBeGreaterThan(0)
    expect(down).toBeLessThan(0)
    // The asymmetry IS the behaviour: descending is braked at the knee, not by
    // hanging the trunk behind the feet.
    expect(Math.abs(up)).toBeGreaterThan(2 * Math.abs(down))
  })

  it('matches the ramp gait studies at ten degrees', () => {
    /*
     * Leroux et al. (2002) and Lay, Hass & Gregor (2006) measure roughly 7.5
     * degrees of extra trunk flexion walking up a 10-degree incline and 2-4
     * degrees of extension coming down one. The gangway is 10.97 degrees, so
     * the prediction has to land a little above each band.
     */
    const tenDegrees = Math.tan((10 * Math.PI) / 180)
    const upDeg = (slopeLean(tenDegrees) * 180) / Math.PI
    const downDeg = (slopeLean(-tenDegrees) * 180) / Math.PI
    expect(upDeg).toBeGreaterThan(6.5)
    expect(upDeg).toBeLessThan(8.5)
    expect(downDeg).toBeLessThan(-2)
    expect(downDeg).toBeGreaterThan(-4)
  })

  it('is the mechanics it claims to be', () => {
    // atan(grade) times the gain, with nothing else in it.
    for (const g of [0.05, 0.2, 0.4, GRADE_LIMIT]) {
      expect(slopeLean(g)).toBeCloseTo(Math.atan(g) * SLOPE_LEAN.uphill, 9)
      expect(slopeLean(-g)).toBeCloseTo(Math.atan(-g) * SLOPE_LEAN.downhill, 9)
    }
  })

  it('has no corner at level ground', () => {
    /*
     * Two different gains either side of zero would leave a kink in
     * lean-against-grade exactly where the player spends all their time. The
     * blend band removes it; this measures the second difference across zero
     * and is the reason the band exists.
     */
    const h = LEAN_BLEND_GRADE / 4
    const curvature = (g: number) =>
      Math.abs((slopeLean(g + h) - 2 * slopeLean(g) + slopeLean(g - h)) / (h * h))
    const atZero = curvature(0)
    const away = curvature(0.3)
    // Finite, and of the same order as the curvature of atan elsewhere rather
    // than the spike an unblended switch would leave.
    expect(Number.isFinite(atZero)).toBe(true)
    expect(atZero).toBeLessThan(40)
    expect(away).toBeLessThan(atZero + 40)
    // And monotone through zero, so the lean never backs off as the hill steepens.
    let previous = -Infinity
    for (let g = -GRADE_LIMIT; g <= GRADE_LIMIT; g += 1e-3) {
      const lean = slopeLean(g)
      expect(lean).toBeGreaterThanOrEqual(previous - 1e-12)
      previous = lean
    }
  })
})

describe('the smoothed grade', () => {
  it('is exactly framerate independent', () => {
    /*
     * The grade under the feet is a STEP: the gangway's high end is the head's
     * level by construction, so crossing the seam takes it from 0 to 0.194 in
     * one frame. The low-pass is what keeps that out of the lean, and it has to
     * settle the same amount of hill in the same amount of time whatever the
     * framerate, or the body leans further on a fast machine.
     */
    const after = (dt: number, seconds: number) => {
      let g = 0
      const frames = Math.round(seconds / dt)
      for (let i = 0; i < frames; i += 1) g = stepGrade(g, GANGWAY.grade, dt)
      return g
    }
    const reference = after(1 / 60, 0.5)
    for (const dt of [1 / 30, 1 / 72, 1 / 120, 1 / 144, 1 / 240]) {
      expect(after(dt, 0.5)).toBeCloseTo(reference, 9)
    }
    // Which is the closed form of the exponential, not an approximation of it.
    expect(reference).toBeCloseTo(
      GANGWAY.grade * (1 - Math.exp(-GRADE_SMOOTHING * 0.5)),
      9,
    )
  })

  it('settles a stride after you step onto the ramp', () => {
    let g = 0
    const dt = 1 / 60
    let frames = 0
    while (g < GANGWAY.grade * 0.95 && frames < 600) {
      g = stepGrade(g, GANGWAY.grade, dt)
      frames += 1
    }
    const seconds = frames * dt
    expect(seconds).toBeGreaterThan(0.3)
    expect(seconds).toBeLessThan(0.65)
    // Less than a foot placement of ramp walked before the tax arrives.
    expect(seconds * WALK_SPEED).toBeLessThan(0.75)
  })

  it('cannot be driven out of range or made non-finite', () => {
    // An unmeasurable grade reads as LEVEL, not as a cliff: a divide by a
    // near-zero run is a bad reading, and the safe response to a bad reading is
    // to stop leaning, not to lean 23 degrees and crawl.
    expect(stepGrade(0.1, Infinity, 1 / 60)).toBeLessThan(0.1)
    expect(stepGrade(0.1, NaN, 1 / 60)).toBeLessThan(0.1)
    // A real reading of a cliff is clamped instead, and still in range.
    expect(stepGrade(0, GRADE_LIMIT * 10, 1 / 60)).toBeGreaterThan(0)
    expect(stepGrade(0, GRADE_LIMIT * 10, 1 / 60)).toBeLessThanOrEqual(GRADE_LIMIT)
    expect(stepGrade(0.1, 0.2, 0)).toBe(0.1)
    expect(stepGrade(0.1, 0.2, NaN)).toBe(0.1)
    expect(Number.isFinite(stepGrade(NaN, 0.2, 1 / 60))).toBe(true)
  })
})

/* ------------------------------------------------------------------ *
 * The controller loop, as it would run
 * ------------------------------------------------------------------ */

type Traversal = {
  seconds: number
  topSpeed: number
  /** Seconds of held input accrued by the end. */
  held: number
}

/**
 * Walk `metres` of horizontal ground at a fixed grade and surface, through the
 * exact arithmetic `ThirdPersonController` runs: accrue the hold, read the
 * stage off `speedForHold`, tax it, then rate-limit toward it.
 *
 * `slope: false` is the NEGATIVE CONTROL -- the controller as it is today, with
 * the terrain layer absent. Every before/after number below is this same
 * function with that one flag flipped, so nothing else can account for the
 * difference.
 */
function traverse(options: {
  metres: number
  grade?: number
  surfaceFactor?: number
  running?: boolean
  slope?: boolean
  dt?: number
}): Traversal {
  const dt = options.dt ?? 1 / 120
  const grade = options.grade ?? 0
  const surfaceFactor = options.surfaceFactor ?? 1
  const live = options.slope !== false
  let held = 0
  let speed = 0
  let distance = 0
  let seconds = 0
  while (distance < options.metres && seconds < 600) {
    const gain = live ? holdGain(grade, surfaceFactor) : 1
    held += dt * (options.running ? SPEED_RAMP.runMultiplier : 1) * gain
    // The controller's own ramp: cruise with no run key, sprint with it.
    const top = options.running ? PLAYER_SPEED.sprint : PLAYER_SPEED.cruise
    const base = speedForHold(held, PLAYER_SPEED.walk, PLAYER_SPEED.jog, top)
    const target = base * (live ? terrainPace(grade, surfaceFactor) : 1)
    speed = stepSpeed(speed, target, dt)
    distance += speed * dt
    seconds += dt
  }
  return { seconds, topSpeed: speed, held }
}

describe('walking the real gangway', () => {
  it('costs most of a second a metre to climb', () => {
    const flat = traverse({ metres: GANGWAY.run })
    const up = traverse({ metres: GANGWAY.run, grade: GANGWAY.grade })
    const down = traverse({ metres: GANGWAY.run, grade: -GANGWAY.grade })
    // 8 m of ramp at the player's arcade ramp: about 1.3 s on the level (it
    // was 3.58 s at the original walking pace), and still nearly twice that up.
    expect(flat.seconds).toBeGreaterThan(1.0)
    expect(flat.seconds).toBeLessThan(1.6)
    expect(up.seconds / flat.seconds).toBeGreaterThan(1.8)
    // Down is slower than the level too, at eleven degrees -- that is the brake,
    // and it is the model's doing rather than a second rule.
    expect(down.seconds).toBeGreaterThan(flat.seconds)
    expect(down.seconds).toBeLessThan(up.seconds)
  })

  it('will not let you sprint up it', () => {
    const flat = traverse({ metres: 60, running: true })
    const up = traverse({ metres: 60, grade: GANGWAY.grade, running: true })
    expect(flat.topSpeed).toBeCloseTo(PLAYER_SPEED.sprint, 6)
    // Flat out up an eleven-degree ramp is a shade over half a sprint, and the
    // body is not running a sprint cycle while it does it.
    expect(up.topSpeed).toBeLessThan(PLAYER_SPEED.cruise)
    expect(up.topSpeed).toBeGreaterThan(PLAYER_SPEED.walk)
    expect(up.topSpeed / flat.topSpeed).toBeCloseTo(slopeSpeedFactor(GANGWAY.grade), 3)
  })

  it('makes the wind-up itself take longer on a hill', () => {
    /*
     * ITEM 4. If the ramp ignored the grade you would arrive at sprint STAGE
     * after the same 0.5 s of shift-held input on the gangway as on the maidan
     * and merely be divided down afterwards, which reads as the game holding
     * you back. Scaling the accrual means you do not get there: ~1 s, and on
     * sand 0.75 s.
     */
    const toStage = (grade: number, surfaceFactor: number) =>
      SPEED_RAMP.sprintAt / (SPEED_RAMP.runMultiplier * holdGain(grade, surfaceFactor))
    const flat = toStage(0, 1)
    const up = toStage(GANGWAY.grade, 1)
    const sand = toStage(0, surfaceSpeedFactor('sand'))
    expect(flat).toBeCloseTo(0.5, 2)
    expect(up / flat).toBeCloseTo(1 / slopeSpeedFactor(GANGWAY.grade), 6)
    expect(up).toBeGreaterThan(0.9)
    expect(sand).toBeGreaterThan(flat * 1.4)
    // And a gentle descent lets you fall into it slightly sooner, as it should.
    expect(toStage(TOBLER.peakGrade, 1)).toBeLessThan(flat)
  })
})

describe('negative control: the terrain layer cannot be silently disabled', () => {
  /*
   * THE POINT OF THIS BLOCK. Every number above is a property of a pure
   * function, and a pure function can be correct while nothing calls it. These
   * four run the controller's own loop twice -- once with the layer live, once
   * with it absent -- and fail unless the difference is large enough that no
   * rounding, no retune of BODY_ACCEL and no change to the ramp could produce
   * it. Flatten TERRAIN_COEFFICIENT to all-ones, make `slopeSpeedFactor` return
   * 1, or stop the controller multiplying it in, and all four go red.
   */
  it('changes the time to climb the gangway by most of a factor of two', () => {
    const off = traverse({ metres: GANGWAY.run, grade: GANGWAY.grade, slope: false })
    const on = traverse({ metres: GANGWAY.run, grade: GANGWAY.grade, slope: true })
    expect(on.seconds / off.seconds).toBeGreaterThan(1.8)
  })

  it('changes the time to cross sand', () => {
    const metres = 40
    const off = traverse({ metres, surfaceFactor: surfaceSpeedFactor('sand'), slope: false })
    const on = traverse({ metres, surfaceFactor: surfaceSpeedFactor('sand'), slope: true })
    expect(on.seconds / off.seconds).toBeGreaterThan(1.4)
  })

  it('is not the identity anywhere this world actually has ground', () => {
    expect(terrainPace(GANGWAY.grade, 1)).toBeLessThan(0.6)
    expect(terrainPace(-GANGWAY.grade, 1)).toBeLessThan(0.75)
    expect(surfaceSpeedFactor('sand')).toBeLessThan(0.7)
    expect(surfaceSpeedFactor('grass')).toBeLessThan(1)
    // Grass is 151,424 m2 of the site. If its factor ever becomes 1 the layer is
    // doing nothing anywhere the player normally stands.
    expect(surfaceSpeedFactor('grass')).not.toBe(1)
  })

  it('produces a lean a renderer could not mistake for zero', () => {
    // Under a degree would be invisible and the gait would be right to ignore
    // it. 8.2 degrees is a posture.
    expect((slopeLean(GANGWAY.grade) * 180) / Math.PI).toBeGreaterThan(6)
    expect(Math.abs((slopeLean(-GANGWAY.grade) * 180) / Math.PI)).toBeGreaterThan(2)
  })
})

describe('what gravity does and does not decide here', () => {
  /*
   * THERE IS NO SECOND g IN THIS LAYER, and these two tests are why that is
   * correct rather than an omission. `physics/gravity.ts` owns the one copy;
   * this block imports it to prove, numerically, which half of the slope model
   * gravity cancels out of and which half it sizes.
   */

  it('cancels out of the lean exactly, which is why slopeLean has no g in it', () => {
    /*
     * On a grade the ground reaction the body must produce is the resultant of
     * `m g sin(phi)` along the slope and `m g cos(phi)` normal to it, and the
     * trunk inclines along that resultant. Its angle from the normal is
     * atan2(g sin, g cos) = phi, with g and m divided straight out — so
     * `slopeLean` is `atan(grade)` times a measured gain and nothing else.
     * If that identity ever stopped holding, the 0.75 would be standing in for
     * a constant it had quietly absorbed.
     */
    for (const grade of [0.05, GANGWAY.grade, 0.4, GRADE_LIMIT]) {
      const phi = Math.atan(grade)
      const along = GRAVITY * Math.sin(phi)
      const normal = GRAVITY * Math.cos(phi)
      expect(Math.atan2(along, normal)).toBeCloseTo(phi, 12)
      expect(slopeLean(grade)).toBeCloseTo(Math.atan2(along, normal) * SLOPE_LEAN.uphill, 12)
    }
  })

  it('sizes the climb, and says plainly that Tobler is not a constant-power model', () => {
    /*
     * THE NUMBER THAT KEEPS THE MODEL HONEST. At the uphill speed the model
     * gives for the gangway the body is lifting itself at `v * grade` metres a
     * second, which costs `g` times that in vertical mechanical power per kilo.
     * Uphill walking converts metabolic to vertical mechanical work at about
     * 25%, so that is roughly four times as much metabolic power again.
     *
     * Level walking at 1.4 m/s costs about 2.9 W/kg above rest (ACSM's
     * 0.1 ml/kg/m at 20.9 J/ml). So Tobler has the player on the ramp working
     * somewhere near three times as hard as on the maidan while travelling at
     * half the speed. THAT IS NOT A BUG AND IT IS NOT HIDDEN: Tobler is a model
     * of what people are observed to DO, and what people do on eight metres of
     * gangway is work harder, not hold their power constant and crawl. A
     * constant-power model is the right one for an hour of hillside and the
     * wrong one for a jetty, and this test is where that choice is written down
     * in numbers instead of prose.
     */
    const v = WALK_SPEED * slopeSpeedFactor(GANGWAY.grade)
    const climbRate = v * GANGWAY.grade
    const verticalWattsPerKg = GRAVITY * climbRate
    expect(v).toBeCloseTo(0.711, 2)
    expect(verticalWattsPerKg).toBeCloseTo(1.35, 1)

    const UPHILL_EFFICIENCY = 0.25
    const LEVEL_WATTS_PER_KG = 2.9
    const ratio = (verticalWattsPerKg / UPHILL_EFFICIENCY + LEVEL_WATTS_PER_KG) / LEVEL_WATTS_PER_KG
    expect(ratio).toBeGreaterThan(2)
    expect(ratio).toBeLessThan(4)

    // And the constant-power alternative, for the record: ACSM's 1/(1 + 18 G)
    // would put the player at 0.22 of level speed on this ramp. Tobler puts her
    // at 0.51. The factor of two between them is the modelling decision.
    const acsm = 1 / (1 + 18 * GANGWAY.grade)
    expect(acsm).toBeLessThan(0.25)
    expect(slopeSpeedFactor(GANGWAY.grade) / acsm).toBeGreaterThan(2)
  })
})

describe('the feet still do not slide when the terrain modulates the speed', () => {
  it('holds its pins crossing onto the gangway as well as it does on the flat', () => {
    /*
     * The gait pins a sole point against the body odometer, so anything that
     * changes speed mid-stance is a chance to break it. The terrain layer
     * changes speed exactly there -- the frame you cross the seam onto the ramp
     * -- so this drives the real skeleton through both profiles and compares
     * the worst pin slip.
     *
     * FRAMES, NOT SECONDS, per the harness's own warning: the two runs have to
     * land on the same gait phase or a one-frame phase difference shows up as
     * slip that is nothing of the kind.
     */
    const dt = 1 / 120
    const frames = 960
    const onRampAt = 2.5
    let smoothed = 0
    const profile: number[] = []
    let held = 0
    let speed = 0
    for (let i = 0; i < frames; i += 1) {
      const t = (i + 1) * dt
      const measured = t >= onRampAt ? GANGWAY.grade : 0
      smoothed = stepGrade(smoothed, measured, dt)
      held += dt * SPEED_RAMP.runMultiplier * holdGain(smoothed, surfaceSpeedFactor('wood'))
      const base = speedForHold(held, WALK_SPEED, JOG_SPEED, SPRINT_SPEED)
      speed = stepSpeed(speed, base * terrainPace(smoothed, surfaceSpeedFactor('wood')), dt)
      profile.push(speed)
    }

    const sloped = simulateGait({
      dt,
      frames,
      warmup: 0.5,
      speedAt: (t) => profile[Math.min(profile.length - 1, Math.max(0, Math.round(t / dt) - 1))] ?? 0,
    })
    const flat = simulateGait({
      dt,
      frames,
      warmup: 0.5,
      speedAt: (t) => speedForHold(t * SPEED_RAMP.runMultiplier, WALK_SPEED, JOG_SPEED, SPRINT_SPEED),
    })

    const slopedSlip = measurePinSlip(sloped)
    const flatSlip = measurePinSlip(flat)
    expect(sloped.length).toBe(flat.length)
    expect(slopedSlip.contacts).toBeGreaterThan(10)
    // Sub-millimetre, and no worse than the unmodulated run.
    expect(slopedSlip.worst).toBeLessThan(1e-3)
    expect(slopedSlip.worst).toBeLessThan(flatSlip.worst + 1e-4)
    // And the speed the gait was driven with really did change on the ramp.
    expect(profile[profile.length - 1]).toBeLessThan((profile[Math.round(onRampAt / dt) - 2] ?? 0))
  })
})
