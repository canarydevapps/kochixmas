/**
 * THE PLAYER IS CHARGED FOR THE GROUND EXACTLY ONCE.
 *
 * There are three copies of "how much does this surface cost" in this tree:
 *
 *   src/world/navigation/walkable.ts   SURFACE_SPEED   the crowd's
 *   src/world/navigation/playerNav.ts  SURFACE_SPEED   published as speedScale
 *   src/world/avatar/speed.ts          TERRAIN_COEFFICIENT, derived
 *
 * and for a while the player paid TWO of them. `Scene.tsx` handed the
 * controller a 0.65 sand factor through `surfaceSpeedAt`, which scaled
 * `targetSpeed`, and the controller then ALSO multiplied the frame's
 * displacement by `groundSample.speedScale`, which is 0.82 on sand. 0.65 x
 * 0.82 = 0.533: the body crossed sand at 53% of base while `speed.current` —
 * the number the camera framing, the footstep cadence, the gait's stride and
 * `onMove`'s network report all read — said 65%. Everything that watches the
 * body was told a speed the body was not travelling at.
 *
 * This file is the regression. It asserts the arithmetic of the bug, so the
 * figure is on record, and then asserts that the second multiplication is gone
 * from the place it used to live. The second half is a source scan for the
 * same reason the gravity suite has one: the controller is a `.tsx` that pulls
 * in react-three-fiber and cannot be imported into a node test, so a scan is
 * the only check that can see it at all, and a check that can see it beats a
 * comment asking people not to.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  SURFACE_SPEED_FACTOR,
  TERRAIN_COEFFICIENT,
  WALK_SPEED,
  alongGrade,
  stepGrade,
  surfaceSpeedFactor,
  terrainPace,
} from '../../src/world/avatar/speed'
import { buildPlayerNav, createGroundSample } from '../../src/world/navigation/playerNav'
import { fromJettyFrame } from '../../src/world/marine/jetty/jettySite'

const CONTROLLER = 'src/world/avatar/ThirdPersonController.tsx'
const SCENE = 'src/world/Scene.tsx'

/** `playerNav`'s own table, which is still published and still correct. */
const NAV_SAND_SCALE = 0.82
/** The hand-set figure `Scene.tsx` used to pass for sand. */
const OLD_SCENE_SAND = 0.65

describe('the surface tax is charged once', () => {
  it('records what the double charge actually cost', () => {
    const doubled = OLD_SCENE_SAND * NAV_SAND_SCALE
    console.log(
      `sand: Scene said ${OLD_SCENE_SAND}, playerNav said ${NAV_SAND_SCALE},`,
      `the body travelled at ${doubled.toFixed(4)} of base while speed.current reported`,
      `${OLD_SCENE_SAND.toFixed(4)} — a ${(((OLD_SCENE_SAND - doubled) / OLD_SCENE_SAND) * 100).toFixed(1)}% discrepancy`,
    )
    expect(doubled).toBeCloseTo(0.533, 3)
    // And what the single, derived charge is now.
    const single = surfaceSpeedFactor('sand')
    console.log(
      `now: one charge, ${single.toFixed(4)} of base (1 / eta, eta = ${TERRAIN_COEFFICIENT.sand}),`,
      `reported and travelled are the same number`,
    )
    expect(single).toBeCloseTo(0.667, 3)
    // The slope agent's derivation only arrives in the build if the second
    // charge is gone: 0.667 x 0.82 would be 0.547, and their Soule & Goldman
    // figure would simply be wrong in the shipped game.
    expect(single * NAV_SAND_SCALE).toBeCloseTo(0.547, 3)
  })

  it('no longer scales the player step by the navigation layer speedScale', () => {
    const text = readFileSync(CONTROLLER, 'utf8')
    /*
     * The exact expression that was here:
     *   const step = speed.current * dt * groundSample.speedScale
     * Any multiplication of the frame's displacement by `speedScale` is the
     * bug coming back, whichever sample it is read from.
     */
    const code = text
      .split('\n')
      .filter((line) => !/^\s*(\*|\/\/)/.test(line))
      .join('\n')
    expect(code).not.toMatch(/speedScale/)
    // And the step itself is the plain one.
    expect(text).toMatch(/const step = speed\.current \* dt\b/)
  })

  it('takes its factor from the derived table rather than a hand-set literal', () => {
    const scene = readFileSync(SCENE, 'utf8')
    expect(scene).toMatch(/surfaceSpeedAt=\{\(x, z\) => surfaceSpeedFactor\(audio\.surfaceAt\(x, z\)\)\}/)
    const code = scene
      .split('\n')
      .filter((line) => !/^\s*(\*|\/\/)/.test(line))
      .join('\n')
    // The literal that used to be in that prop.
    expect(code).not.toMatch(/=== 'sand' \? 0\.65/)
  })

  it('agrees with the navigation table about the ORDER of the surfaces', () => {
    /*
     * The two tables are allowed to differ in magnitude — one is a footstep
     * multiplier someone chose and one is 1/eta from terrain coefficients —
     * but they must not disagree about which ground is slower, or the crowd
     * and the player would be walking on different worlds.
     */
    expect(surfaceSpeedFactor('sand')).toBeLessThan(surfaceSpeedFactor('grass'))
    expect(surfaceSpeedFactor('grass')).toBeLessThan(surfaceSpeedFactor('stone'))
    expect(surfaceSpeedFactor('stone')).toBe(1)
    expect(surfaceSpeedFactor('tar')).toBe(1)
    for (const factor of Object.values(SURFACE_SPEED_FACTOR)) {
      expect(factor).toBeGreaterThan(0)
      expect(factor).toBeLessThanOrEqual(1)
    }
  })

  it('leaves level paving at exactly unity, so the flat is untouched', () => {
    // The one number a change to this layer must not move: a sprint across
    // the Parade Ground is the same sprint it was.
    expect(terrainPace(0, surfaceSpeedFactor('stone'))).toBeCloseTo(1, 12)
    expect(terrainPace(0, surfaceSpeedFactor('tar'))).toBeCloseTo(1, 12)
  })
})

/* ------------------------------------------------------------------ *
 * The grade, as the controller's movement half composes it
 * ------------------------------------------------------------------ */

/**
 * `speed.ts` is tested exhaustively by `slopeCost.test.ts`; what is NOT tested
 * there is the loop that FEEDS it, which lives in the controller and cannot be
 * imported. So this is a deliberate small replica of that loop — measure the
 * rise off the real `nav.groundAt`, measure the run off the distance actually
 * walked, smooth once with `stepGrade` — kept to the few lines it really is,
 * and anchored by a source check that the controller still does the one thing
 * the replica is here to justify.
 */
function walkGangway(dt: number, seconds: number, speed = WALK_SPEED): number[] {
  const nav = buildPlayerNav()
  const sample = createGroundSample()
  const out: number[] = []
  let grade = 0
  let lastGroundY = 0
  let lastStep = 0
  let t = -5 // jetty frame, down-frame along the gangway
  const frames = Math.round(seconds / dt)
  for (let i = 0; i < frames; i += 1) {
    const [x, z] = fromJettyFrame(16.7, t)
    nav.groundAt(x, z, sample)
    if (lastStep > 1e-6) {
      grade = stepGrade(grade, alongGrade(sample.y - lastGroundY, lastStep), dt)
    }
    lastGroundY = sample.y
    out.push(grade)
    // Then travel, at the speed the tax has just set.
    const step = speed * terrainPace(grade, 1) * dt
    t -= step
    lastStep = step
  }
  return out
}

describe("the controller's grade pipeline", () => {
  it('finds the real gangway grade from the real ground, not from a constant', () => {
    const run = walkGangway(1 / 60, 6)
    const settled = run[run.length - 1] as number
    console.log(
      `walking down the gangway: smoothed grade settles at ${settled.toFixed(4)}`,
      `(the structure's own 1 : 5.16 is ${(-1 / 5.16).toFixed(4)})`,
    )
    // Descending, so negative, and it is the structure's grade and not a
    // number anybody typed into the avatar layer.
    expect(settled).toBeLessThan(0)
    expect(settled).toBeCloseTo(-0.1938, 3)
    // It starts level — the body is on the head — and arrives there smoothly.
    expect(run[0]).toBe(0)
  })

  it('reaches the same grade at 30, 60 and 144 Hz', () => {
    // Exact frame counts for a fixed 3.0 s, so all three runs cover the same
    // time. Deriving frames from a duration that does not divide would land
    // the runs a frame apart, and a frame of a 6/s low-pass is a real
    // difference that would read as framerate dependence.
    const at30 = walkGangway(1 / 30, 3)
    const at60 = walkGangway(1 / 60, 3)
    const at144 = walkGangway(1 / 144, 3)
    const last = (a: number[]): number => a[a.length - 1] as number
    const spread = Math.max(last(at30), last(at60), last(at144)) -
      Math.min(last(at30), last(at60), last(at144))
    console.log(
      `grade after 3.0 s of descent: 30 Hz ${last(at30).toFixed(5)},`,
      `60 Hz ${last(at60).toFixed(5)}, 144 Hz ${last(at144).toFixed(5)}, spread ${spread.toExponential(2)}`,
    )
    // Not identical to machine precision — the body itself is at slightly
    // different places on the ramp at each rate, because the step size differs
    // — but the grade is a property of the ramp, so they agree to a part in
    // ten thousand rather than to a part in two.
    expect(spread).toBeLessThan(1e-4)
  })

  it('HOLDS the grade while the body is stationary instead of decaying it', () => {
    /*
     * The one place this deviates from the slope agent's suggested snippet,
     * and the reason: `alongGrade` returns 0 for a zero run, and its own
     * comment says that is because the grade is UNMEASURABLE from two heights
     * when nothing has moved — not because it is level. Feeding "unmeasurable"
     * into a low-pass as though it meant "level" is a sensor dropout: stop
     * halfway down the gangway and the lean straightens over half a second,
     * set off again and it comes back. So the controller gates the update on
     * there having been a run.
     *
     * Both halves are asserted, because the holding version alone would pass
     * just as well if the update never ran at all.
     */
    const onTheRamp = -0.1938
    let held = onTheRamp
    let decayed = onTheRamp
    const dt = 1 / 60
    for (let i = 0; i < 120; i += 1) {
      // The controller's gate: no run, no update.
      const run = 0
      if (run > 1e-6) held = stepGrade(held, alongGrade(0, run), dt)
      // The literal snippet, for comparison.
      decayed = stepGrade(decayed, alongGrade(0, run), dt)
    }
    console.log(
      `two seconds standing still on the gangway: held ${held.toFixed(4)},`,
      `decayed ${decayed.toFixed(4)} — a lean that straightens itself`,
    )
    expect(held).toBe(onTheRamp)
    expect(Math.abs(decayed)).toBeLessThan(Math.abs(onTheRamp) * 0.05)
  })

  it('still gates the update on a real run, in the controller itself', () => {
    const code = readFileSync(CONTROLLER, 'utf8')
      .split('\n')
      .filter((line) => !/^\s*(\*|\/\/)/.test(line))
      .join('\n')
    // The gate, and the fact that the run is the distance travelled rather
    // than the distance asked for.
    expect(code).toMatch(/lastStep\.current > 1e-6/)
    expect(code).toMatch(/lastStep\.current = Math\.hypot\(playerMove\.x - position\.x/)
    // And exactly one smoothing of the grade in the whole file.
    const smoothings = code.match(/stepGrade\(/g) ?? []
    expect(smoothings).toHaveLength(1)
  })
})
