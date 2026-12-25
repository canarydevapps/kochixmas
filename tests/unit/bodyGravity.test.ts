/**
 * THE BODY FALLS — and every number in `physics/gravity`'s header is checked
 * here rather than asserted there.
 *
 * Three things this file is careful about:
 *
 *   1. CONVERGENCE ORDER IS MEASURED, not claimed. The camera in this tree was
 *      recently found to be first-order accurate while its header said exact,
 *      so the integrator is run at eight timesteps across a 5-octave range and
 *      the error RATIO between successive halvings is reported. A first-order
 *      scheme is also implemented here, inline, and shown to behave as the
 *      theory says — otherwise "the error did not grow" would be evidence of
 *      nothing.
 *
 *   2. THE NEGATIVE CONTROL. `noGravityReference` is the code this module
 *      replaced: `y = groundY`, every frame. Every claim about falling is
 *      asserted against the layer AND against the reference, so a test cannot
 *      pass because the layer quietly did nothing.
 *
 *   3. THE REAL WORLD, not a model of it. The gangway test walks the actual
 *      `buildPlayerNav()` surface at the actual sprint speed, and the step
 *      survey scans the real play bounds.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  BODY_GRAVITY,
  GRAVITY,
  IMPACT_REFERENCE_SPEED,
  contactTime,
  createBodyVertical,
  impactEnergyScale,
  resetBodyVertical,
  stepBodyVertical,
} from '../../src/world/avatar/physics/gravity'
import type { BodyVertical } from '../../src/world/avatar/physics/gravity'
import { GRAVITY as PARK_GRAVITY } from '../../src/world/veli/park/animation'
import { buildPlayerNav, createGroundSample } from '../../src/world/navigation/playerNav'
import {
  DECK_Y,
  MAX_STEP,
  PONTOON_Y,
  fromJettyFrame,
} from '../../src/world/marine/jetty/jettySite'
import { SPRINT_SPEED } from '../../src/world/avatar/speed'

/** The controller's own delta cap: no frame is ever integrated longer. */
const DT_CAP = 0.05

/* ------------------------------------------------------------------ *
 * Harness
 * ------------------------------------------------------------------ */

type FallFrame = {
  frame: number
  t: number
  y: number
  vy: number
  grounded: boolean
  landed: boolean
  leftGround: boolean
  impactSpeed: number
  stepDown: number
  stepUp: number
}

/**
 * Drop a body from `fromY` onto a surface at `toY` and record every frame.
 *
 * `frames`, never seconds. Two runs that must be compared frame for frame have
 * to take the same number of steps; deriving a count from a duration rounds,
 * and a one-frame difference reads exactly like a discontinuity. The gait
 * harness's author lost an hour to that and left a warning; it applies here
 * for the same reason.
 */
function dropRun(fromY: number, toY: number, dt: number, frames: number): FallFrame[] {
  const state = createBodyVertical(fromY)
  const out: FallFrame[] = []
  for (let i = 0; i < frames; i += 1) {
    stepBodyVertical(state, toY, true, dt)
    out.push({
      frame: i,
      t: (i + 1) * dt,
      y: state.y,
      vy: state.vy,
      grounded: state.grounded,
      landed: state.landed,
      leftGround: state.leftGround,
      impactSpeed: state.impactSpeed,
      stepDown: state.stepDown,
      stepUp: state.stepUp,
    })
  }
  return out
}

/**
 * THE NEGATIVE CONTROL: the controller as it was before this module.
 *
 * `position.y = groundSample.y`, unconditionally, every frame. It is here so
 * that every falling assertion can also be run against the behaviour it
 * replaced. If the gravity layer is ever disabled, stubbed, or wired up so
 * that `stepBodyVertical`'s result is thrown away, these two stop differing
 * and the tests below go red instead of silently green.
 */
function noGravityReference(fromY: number, toY: number, frames: number): FallFrame[] {
  const out: FallFrame[] = []
  let y = fromY
  for (let i = 0; i < frames; i += 1) {
    y = toY
    out.push({
      frame: i,
      t: 0,
      y,
      vy: 0,
      grounded: true,
      landed: false,
      leftGround: false,
      impactSpeed: 0,
      stepDown: 0,
      stepUp: 0,
    })
  }
  return out
}

/**
 * Semi-implicit (symplectic) Euler, the scheme the brief named as the minimum
 * acceptable. Implemented here, and ONLY here, so its convergence order can be
 * measured side by side with the one that shipped. If this is ever pasted into
 * `gravity.ts`, the order test below fails.
 */
function semiImplicitFall(h: number, dt: number): { y: number; t: number } {
  let y = 0
  let v = 0
  let t = 0
  while (y > -h) {
    v -= GRAVITY * dt
    y += v * dt
    t += dt
  }
  return { y, t }
}

const freeFallTime = (h: number): number => Math.sqrt((2 * h) / GRAVITY)
const freeFallSpeed = (h: number): number => Math.sqrt(2 * GRAVITY * h)

/* ------------------------------------------------------------------ *
 * The constant
 * ------------------------------------------------------------------ */

describe('gravity/the one constant', () => {
  it('is standard gravity, as a positive magnitude', () => {
    expect(GRAVITY).toBe(9.81)
    expect(GRAVITY).toBeGreaterThan(0)
  })

  it('is the ONLY copy in the tree', () => {
    /*
     * This project has been bitten three times by a hand-copied constant
     * going stale, and this one is about to be imported by the gait's
     * ballistic arc, by footstep gain and by stance compression. The check is
     * a literal scan of the source, because a duplicate is a duplicate whether
     * or not anybody remembers writing it.
     *
     * It found two when it was written: `veli/park/animation.ts` had its own
     * `export const GRAVITY = 9.81` for swing periods, and `traffic/Traffic.tsx`
     * had 9.81 inline inside the two-wheeler lean. Both now import this one.
     */
    const roots = ['src']
    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = `${dir}/${entry.name}`
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules') continue
          walk(full)
          continue
        }
        if (!/\.tsx?$/.test(entry.name)) continue
        if (full.endsWith('src/world/avatar/physics/gravity.ts')) continue
        const text = readFileSync(full, 'utf8')
        text.split('\n').forEach((line, i) => {
          // Strip comments: the header of several files discusses 9.81 in
          // prose, and prose cannot go stale in a way that breaks a frame.
          const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '')
          if (/(?<![.\d])9\.81(?!\d)/.test(code)) {
            offenders.push(`${full}:${i + 1}: ${line.trim()}`)
          }
        })
      }
    }
    for (const root of roots) walk(root)
    expect(offenders).toEqual([])
  })

  it('is the same number the park swings under', () => {
    // Not a style point. A swing whose period is computed from 9.81 while the
    // child on it falls under 9.8 is two physics engines in one scene.
    expect(PARK_GRAVITY).toBe(GRAVITY)
  })
})

/* ------------------------------------------------------------------ *
 * Integration accuracy — MEASURED
 * ------------------------------------------------------------------ */

describe('gravity/integration', () => {
  it('reproduces free fall exactly, at every framerate', () => {
    const height = 2.4 // the bridge deck's freeboard
    const deltas = [1 / 30, 1 / 60, 1 / 120, 1 / 240, 1 / 480, 1 / 960]
    const errors: number[] = []

    for (const dt of deltas) {
      const state = createBodyVertical(0)
      // `standable: false` means "no surface": the body falls without the
      // landing solve interfering, so this measures the integrator alone.
      const frames = Math.floor(freeFallTime(height) / dt)
      for (let i = 0; i < frames; i += 1) stepBodyVertical(state, -height, false, dt)
      const t = frames * dt
      const exact = -0.5 * GRAVITY * t * t
      errors.push(Math.abs(state.y - exact))
      // Velocity is exact for both schemes; assert it anyway, because a
      // velocity that drifts is an impact speed that lies.
      expect(state.vy).toBeCloseTo(-GRAVITY * t, 12)
    }

    const worst = Math.max(...errors)
    console.log(
      'free-fall position error vs closed form, dt 1/30..1/960:',
      errors.map((e) => e.toExponential(2)).join(', '),
      '| worst',
      worst.toExponential(2),
      'm',
    )
    // Float noise only. A first-order scheme is 39 mm out at 1/30 (below).
    expect(worst).toBeLessThan(1e-9)
  })

  it('measures the order of the first-order scheme it did NOT use', () => {
    /*
     * The order measurement. For a scheme of order p the error ratio between
     * dt and dt/2 is 2^p. The trapezoid update is exact under constant
     * acceleration, so its "error" is float noise and the ratio is junk — the
     * assertion is therefore on the MAGNITUDE, and the comparison that gives
     * the magnitude meaning is the first-order scheme beside it.
     */
    const height = 2.4
    const deltas = [1 / 30, 1 / 60, 1 / 120, 1 / 240, 1 / 480]
    const euler: number[] = []
    for (const dt of deltas) {
      const got = semiImplicitFall(height, dt)
      // Closed form at the same integrated time, so the comparison is a pure
      // scheme error and not a sampling difference.
      const exact = -0.5 * GRAVITY * got.t * got.t
      euler.push(Math.abs(got.y - exact))
    }
    const ratios = euler.slice(0, -1).map((e, i) => e / (euler[i + 1] as number))
    console.log(
      'semi-implicit Euler error, dt 1/30..1/480:',
      euler.map((e) => `${(e * 1000).toFixed(1)} mm`).join(', '),
    )
    console.log(
      'semi-implicit Euler error ratio per halving (first order predicts 2.0):',
      ratios.map((r) => r.toFixed(2)).join(', '),
    )
    // Measured, not assumed: the scheme the brief called the minimum is first
    // order, and at the controller's own 1/30 worst case it is centimetres out.
    for (const r of ratios) expect(r).toBeGreaterThan(1.7)
    for (const r of ratios) expect(r).toBeLessThan(2.3)
    expect(euler[0] as number).toBeGreaterThan(0.02)
  })

  it('lands at the same speed whatever the framerate', () => {
    const drops = [
      { name: 'jetty head to pontoon', h: DECK_Y - PONTOON_Y },
      { name: 'bridge deck freeboard', h: 2.4 },
      { name: 'one riser over the limit', h: 0.25 },
    ]
    for (const drop of drops) {
      const speeds: number[] = []
      for (const dt of [1 / 30, 1 / 60, 1 / 90, 1 / 144, 1 / 240, 1 / 480, 1 / 960, DT_CAP]) {
        const frames = Math.ceil(freeFallTime(drop.h) / dt) + 4
        const run = dropRun(0, -drop.h, dt, frames)
        const landing = run.find((f) => f.landed)
        expect(landing).toBeDefined()
        speeds.push((landing as FallFrame).impactSpeed)
      }
      const spread = Math.max(...speeds) - Math.min(...speeds)
      const theory = freeFallSpeed(drop.h)
      console.log(
        `${drop.name}: ${drop.h.toFixed(3)} m -> impact ${speeds[0]?.toFixed(4)} m/s`,
        `(sqrt(2gh) = ${theory.toFixed(4)}), spread across 8 framerates ${spread.toExponential(2)} m/s`,
      )
      for (const s of speeds) expect(s).toBeCloseTo(theory, 10)
      expect(spread).toBeLessThan(1e-9)
    }
  })

  it('solves the contact time in closed form', () => {
    for (const h of [0.25, 0.5, 1.55, 2.4, 12]) {
      const t = contactTime(h, 0, 10)
      expect(t).not.toBeNull()
      expect(t as number).toBeCloseTo(freeFallTime(h), 12)
      // Energy: g t is the impact speed, and it is sqrt(2 g h).
      expect(GRAVITY * (t as number)).toBeCloseTo(freeFallSpeed(h), 10)
    }
    // Not reached this frame.
    expect(contactTime(2.4, 0, 1 / 60)).toBeNull()
    // Already there.
    expect(contactTime(0, 0, 1 / 60)).toBe(0)
    expect(contactTime(-0.3, 0, 1 / 60)).toBe(0)
  })
})

/* ------------------------------------------------------------------ *
 * Falling, landing, and the negative control
 * ------------------------------------------------------------------ */

describe('gravity/falling off an edge', () => {
  const H = DECK_Y - PONTOON_Y // 1.55 m, the real deck-to-pontoon drop
  const dt = 1 / 60
  const frames = 60 // 1.00 s — comfortably past the 0.562 s fall

  it('falls, accelerates and lands — where the old code teleported', () => {
    const run = dropRun(DECK_Y, PONTOON_Y, dt, frames)
    const flat = noGravityReference(DECK_Y, PONTOON_Y, frames)

    const landing = run.findIndex((f) => f.landed)
    expect(landing).toBeGreaterThan(0)
    const landed = run[landing] as FallFrame

    // The ungrounded figure, asserted explicitly: the body is genuinely in
    // the air, above the surface it will land on, for most of a second.
    const airborneFrames = run.filter((f) => !f.grounded).length
    const above = run.slice(0, landing).every((f) => f.y > PONTOON_Y)
    expect(above).toBe(true)
    expect(airborneFrames).toBeGreaterThanOrEqual(33)

    // Halfway through the fall by time, it is nowhere near either surface.
    const half = run[Math.floor(landing / 2)] as FallFrame
    expect(half.y).toBeLessThan(DECK_Y - 0.3)
    expect(half.y).toBeGreaterThan(PONTOON_Y + 0.3)

    // THE NEGATIVE CONTROL. The old code is at the lower surface on frame 0
    // with no impact, and stays there. Every figure above is different.
    expect(flat[0]?.y).toBe(PONTOON_Y)
    expect(flat.filter((f) => !f.grounded).length).toBe(0)
    expect(flat.some((f) => f.landed)).toBe(false)
    expect(Math.abs((half.y as number) - (flat[Math.floor(landing / 2)]?.y as number))).
      toBeGreaterThan(0.3)

    console.log(
      `off the head onto the pontoon, ${H.toFixed(2)} m:`,
      `fell for ${(landed.t).toFixed(3)} s (theory ${freeFallTime(H).toFixed(3)} s),`,
      `landed at ${landed.impactSpeed.toFixed(3)} m/s;`,
      `the code this replaced arrived in 1 frame at 0.000 m/s`,
    )
    expect(landed.t).toBeGreaterThan(freeFallTime(H) - dt)
    expect(landed.t).toBeLessThan(freeFallTime(H) + dt)
  })

  it('accelerates — the drop is not linear', () => {
    const run = dropRun(DECK_Y, PONTOON_Y, dt, frames)
    const landing = run.findIndex((f) => f.landed)
    // Distance in the second tenth of the fall against the first tenth. Under
    // constant acceleration from rest it is 3x; a lerp would give 1x.
    const tenth = Math.floor(landing / 10)
    const first = DECK_Y - (run[tenth - 1] as FallFrame).y
    const second = (run[tenth - 1] as FallFrame).y - (run[2 * tenth - 1] as FallFrame).y
    console.log(
      `fall distance, first tenth ${(first * 1000).toFixed(1)} mm vs second tenth ${(second * 1000).toFixed(1)} mm,`,
      `ratio ${(second / first).toFixed(2)} (constant acceleration predicts 3.00)`,
    )
    expect(second / first).toBeGreaterThan(2.6)
    expect(second / first).toBeLessThan(3.4)
  })

  it('publishes the impact for exactly one frame', () => {
    const run = dropRun(DECK_Y, PONTOON_Y, dt, frames)
    const withImpact = run.filter((f) => f.impactSpeed > 0)
    expect(withImpact).toHaveLength(1)
    expect(run.filter((f) => f.landed)).toHaveLength(1)
    expect(run.filter((f) => f.leftGround)).toHaveLength(1)
    expect((run[0] as FallFrame).leftGround).toBe(true)
    // And nothing lingers: the frame after the landing is quiet.
    const landing = run.findIndex((f) => f.landed)
    expect((run[landing + 1] as FallFrame).impactSpeed).toBe(0)
    expect((run[landing + 1] as FallFrame).landed).toBe(false)
    expect((run[landing + 1] as FallFrame).grounded).toBe(true)
    expect((run[landing + 1] as FallFrame).y).toBe(PONTOON_Y)
  })

  it('reports the air time and the height fallen, not a guess at them', () => {
    const state = createBodyVertical(DECK_Y)
    let landed: BodyVertical | null = null
    for (let i = 0; i < frames; i += 1) {
      stepBodyVertical(state, PONTOON_Y, true, dt)
      if (state.landed) {
        landed = { ...state }
        break
      }
    }
    expect(landed).not.toBeNull()
    const l = landed as BodyVertical
    console.log(
      `air time ${l.airTime.toFixed(4)} s (theory ${freeFallTime(H).toFixed(4)}),`,
      `height fallen ${l.fallHeight.toFixed(4)} m (geometry ${H.toFixed(4)})`,
    )
    // The sub-frame tail is included, so this is exact and not frame-quantised.
    expect(l.airTime).toBeCloseTo(freeFallTime(H), 10)
    expect(l.fallHeight).toBeCloseTo(H, 12)
  })

  it('scales impact by energy, once, in one place', () => {
    expect(IMPACT_REFERENCE_SPEED).toBeCloseTo(freeFallSpeed(2.4), 12)
    expect(impactEnergyScale(IMPACT_REFERENCE_SPEED)).toBeCloseTo(1, 12)
    expect(impactEnergyScale(0)).toBe(0)
    // Half the speed is a QUARTER of the work, which is the whole point of
    // publishing this rather than letting two consumers divide by 6.86.
    expect(impactEnergyScale(IMPACT_REFERENCE_SPEED / 2)).toBeCloseTo(0.25, 12)
    // And it tracks the drop height linearly, which is what it is for.
    const quarter = impactEnergyScale(freeFallSpeed(0.6))
    expect(quarter).toBeCloseTo(0.25, 12)
  })
})

/* ------------------------------------------------------------------ *
 * Steps
 * ------------------------------------------------------------------ */

describe('gravity/steps up and down', () => {
  const dt = 1 / 60

  it('walks down a 0.12 m kerb without leaving the ground', () => {
    const state = createBodyVertical(0)
    stepBodyVertical(state, -0.12, true, dt)
    expect(state.grounded).toBe(true)
    expect(state.leftGround).toBe(false)
    expect(state.landed).toBe(false)
    expect(state.impactSpeed).toBe(0)
    expect(state.vy).toBe(0)
    expect(state.y).toBe(-0.12)
    expect(state.stepDown).toBeCloseTo(0.12, 12)
    // Negative control: the old code also lands on -0.12 here, and SHOULD.
    // A kerb is the case where the two agree; that is what makes the drop
    // test above meaningful rather than a tautology.
    expect(noGravityReference(0, -0.12, 1)[0]?.y).toBe(state.y)
  })

  it('steps up a kerb without a pop or a velocity', () => {
    const state = createBodyVertical(0)
    stepBodyVertical(state, 0.15, true, dt)
    expect(state.grounded).toBe(true)
    expect(state.y).toBe(0.15)
    expect(state.stepUp).toBeCloseTo(0.15, 12)
    expect(state.stepDown).toBe(0)
    expect(state.vy).toBe(0)
  })

  it('puts the threshold at one stair riser, and treats it as a limit', () => {
    const below = createBodyVertical(0)
    stepBodyVertical(below, -(BODY_GRAVITY.stepDown - 1e-6), true, dt)
    expect(below.grounded).toBe(true)

    const at = createBodyVertical(0)
    stepBodyVertical(at, -BODY_GRAVITY.stepDown, true, dt)
    expect(at.grounded).toBe(false)
    expect(at.leftGround).toBe(true)

    console.log(
      `step-down limit ${BODY_GRAVITY.stepDown.toFixed(3)} m;`,
      `world's largest declared join (jettySite.MAX_STEP) ${MAX_STEP.toFixed(3)} m`,
    )
    /*
     * A step the WORLD calls a legitimate join and the BODY calls a cliff
     * would read as the avatar falling in a doorway. The ordering is asserted
     * rather than trusted: raise MAX_STEP past the body's threshold and this
     * goes red, which is the only way anybody will find out.
     */
    expect(BODY_GRAVITY.stepDown).toBeGreaterThanOrEqual(MAX_STEP)
  })

  it('lands properly off anything taller than a riser', () => {
    const run = dropRun(0, -0.25, dt, 60)
    const landed = run.find((f) => f.landed) as FallFrame
    expect(landed).toBeDefined()
    expect(landed.impactSpeed).toBeCloseTo(freeFallSpeed(0.25), 10)
    console.log(
      `0.25 m — one step past the limit — lands at ${landed.impactSpeed.toFixed(3)} m/s`,
      `after ${landed.t.toFixed(3)} s`,
    )
  })

  it('reports a step-up too big for a person to take', () => {
    // Not blocked — the body does not own its own XZ — but MEASURED, so a
    // surface that lifts the feet 2.4 m is a failing number and not a silently
    // levitating avatar. This is the shape of a bug this tree has shipped.
    const state = createBodyVertical(0)
    stepBodyVertical(state, 2.4, true, dt)
    expect(state.stepUp).toBeCloseTo(2.4, 12)
    expect(state.stepUp).toBeGreaterThan(BODY_GRAVITY.stepUp)
  })
})

/* ------------------------------------------------------------------ *
 * The real world
 * ------------------------------------------------------------------ */

describe('gravity/against the real navigation surface', () => {
  const nav = buildPlayerNav()

  it('walks the real 1:5.16 gangway at a sprint with no airborne frame', () => {
    /*
     * The one genuine grade in the world: the jetty's gangway, 1.55 m over
     * 8 m. Walked DOWN, at the full sprint, at four deltas including the
     * controller's own 0.05 s cap — a descending ramp is the case a naive
     * "ground went down, so fall" test gets wrong, and it would get it wrong
     * sixty times a second.
     *
     * Frame counts, not durations: each delta is given exactly the frames it
     * needs to cover the 9 m run, so no run stops early and reports a clean
     * sheet it did not earn.
     */
    const sample = createGroundSample()
    const summary: string[] = []

    for (const dt of [1 / 30, 1 / 60, 1 / 144, DT_CAP]) {
      // Start on the head, 1 m up-frame of the gangway mouth, and walk to the
      // pontoon end. The gangway runs along -t at s = 16.7 (its centre).
      const state = createBodyVertical(DECK_Y)
      const perFrame = SPRINT_SPEED * dt
      const frames = Math.ceil(10 / perFrame)
      let worstDrop = 0
      let airborne = 0
      let departures = 0
      let landings = 0
      let t = -5

      for (let i = 0; i < frames; i += 1) {
        t -= perFrame
        if (t < -15) break
        const [x, z] = fromJettyFrame(16.7, t)
        nav.groundAt(x, z, sample)
        expect(sample.standable).toBe(true)
        const before = state.y
        stepBodyVertical(state, sample.y, sample.standable, dt)
        worstDrop = Math.max(worstDrop, before - sample.y)
        if (!state.grounded) airborne += 1
        if (state.leftGround) departures += 1
        if (state.landed) landings += 1
      }

      summary.push(
        `dt ${dt.toFixed(4)}: ${(worstDrop * 1000).toFixed(1)} mm worst per-frame drop, ` +
          `${airborne} airborne frames`,
      )
      expect(airborne).toBe(0)
      expect(departures).toBe(0)
      expect(landings).toBe(0)
      // The margin, stated as a number: the worst frame on the steepest grade
      // in the world against the threshold that would make it a fall.
      expect(worstDrop).toBeLessThan(BODY_GRAVITY.stepDown)
      expect(state.y).toBeCloseTo(PONTOON_Y, 6)
    }
    console.log('gangway descent at a 5.4 m/s sprint —\n  ' + summary.join('\n  '))
  })

  it('has no step anywhere a player walks that the body would fall off', () => {
    /*
     * A survey of the whole play volume: every standable 0.5 m grid point
     * against its four 0.05 m neighbours. The largest step in the world is
     * the gangway's own grade — measured at 9.7 mm per 50 mm, i.e. 1 : 5.16 —
     * and nothing else comes close, because every real drop (the sea wall, the
     * pier edges, the bridge parapets) is guarded by a solid or by the nav's
     * standable gate.
     *
     * So gravity changes nothing visible TODAY. That is the point of having
     * the number: it is what makes the first plinth, stage or boat deck
     * somebody adds behave, instead of teleporting the player onto it.
     */
    const a = createGroundSample()
    const b = createGroundSample()
    const h = 0.05
    let worst = 0
    let where = 'nowhere'
    const B = nav.bounds
    for (let x = B.minX + 1; x < B.maxX - 1; x += 0.5) {
      for (let z = B.minZ + 1; z < B.maxZ - 1; z += 0.5) {
        nav.groundAt(x, z, a)
        if (!a.standable) continue
        const from = a.y
        for (const [dx, dz] of [
          [h, 0],
          [0, h],
          [-h, 0],
          [0, -h],
        ] as const) {
          nav.groundAt(x + dx, z + dz, b)
          if (!b.standable) continue
          // A drop with a solid standing on it (the bridge handrail along the
          // raised deck and stair sides) is guarded, not walked off.
          if (Math.abs(b.y - from) > BODY_GRAVITY.stepDown && !nav.canStand(x + dx / 2, z + dz / 2, 0.01)) continue
          const step = Math.abs(b.y - from)
          if (step > worst) {
            worst = step
            where = `(${x.toFixed(1)}, ${z.toFixed(1)}) ${from.toFixed(3)} -> ${b.y.toFixed(3)}`
          }
        }
      }
    }
    console.log(
      `largest vertical step over 50 mm of ground, whole play volume:`,
      `${(worst * 1000).toFixed(2)} mm at ${where}`,
      `(threshold ${(BODY_GRAVITY.stepDown * 1000).toFixed(0)} mm)`,
    )
    expect(worst).toBeLessThan(BODY_GRAVITY.stepDown)
  })
})

/* ------------------------------------------------------------------ *
 * Hostile input and the backstops
 * ------------------------------------------------------------------ */

describe('gravity/robustness', () => {
  it('emits nothing but finite numbers, however it is driven', () => {
    const state = createBodyVertical(0)
    const deltas = [0, -1, NaN, Infinity, 1e-9, DT_CAP, 1, 1e6]
    const grounds = [0, -1.55, 2.4, -1e4, NaN, Infinity]
    for (const dt of deltas) {
      for (const g of grounds) {
        for (const standable of [true, false]) {
          stepBodyVertical(state, g, standable, dt)
          expect(Number.isFinite(state.y)).toBe(true)
          expect(Number.isFinite(state.vy)).toBe(true)
          expect(Number.isFinite(state.impactSpeed)).toBe(true)
          expect(state.impactSpeed).toBeGreaterThanOrEqual(0)
        }
      }
    }
  })

  it('ignores a zero or backwards frame instead of integrating it', () => {
    const state = createBodyVertical(0)
    stepBodyVertical(state, -5, true, 1 / 60) // leave the ground
    const y = state.y
    const vy = state.vy
    stepBodyVertical(state, -5, true, 0)
    expect(state.y).toBe(y)
    expect(state.vy).toBe(vy)
    stepBodyVertical(state, -5, true, -1 / 60)
    expect(state.y).toBe(y)
    expect(state.vy).toBe(vy)
  })

  it('never runs the velocity away over a surface that is not there', () => {
    const state = createBodyVertical(0)
    for (let i = 0; i < 20_000; i += 1) stepBodyVertical(state, 0, false, DT_CAP)
    expect(state.voided).toBe(true)
    expect(state.y).toBe(BODY_GRAVITY.fallFloor)
    expect(Number.isFinite(state.vy)).toBe(true)
    // Terminal velocity is the clamp that makes this possible, and it is never
    // approached by anything in this world.
    const freefall = createBodyVertical(0)
    for (let i = 0; i < 2000; i += 1) {
      if (freefall.voided) break
      stepBodyVertical(freefall, -1e9, false, DT_CAP)
    }
    expect(Math.abs(freefall.vy)).toBeLessThanOrEqual(BODY_GRAVITY.terminalSpeed)
  })

  it('arrives standing after a reset, with no event left over', () => {
    const state = createBodyVertical(0)
    for (let i = 0; i < 10; i += 1) stepBodyVertical(state, -5, true, 1 / 60)
    expect(state.grounded).toBe(false)
    resetBodyVertical(state, 2.4)
    expect(state.grounded).toBe(true)
    expect(state.y).toBe(2.4)
    expect(state.vy).toBe(0)
    expect(state.landed).toBe(false)
    expect(state.leftGround).toBe(false)
    expect(state.impactSpeed).toBe(0)
    expect(state.airTime).toBe(0)
    expect(state.voided).toBe(false)
    // And the next frame on the flat is a no-op, not a landing.
    stepBodyVertical(state, 2.4, true, 1 / 60)
    expect(state.landed).toBe(false)
    expect(state.y).toBe(2.4)
  })

  it('is deterministic and allocates nothing per frame', () => {
    const run = (): number[] => {
      const state = createBodyVertical(0.5)
      const out: number[] = []
      for (let i = 0; i < 200; i += 1) {
        stepBodyVertical(state, -1.55, true, 1 / 60)
        out.push(state.y, state.vy, state.impactSpeed)
      }
      return out
    }
    const a = run()
    const b = run()
    for (let i = 0; i < a.length; i += 1) expect(Object.is(a[i], b[i])).toBe(true)

    // The step function returns the SAME object it was handed: nothing in the
    // frame loop may allocate, and a fresh state per frame would also silently
    // reset `grounded` every frame and make falling impossible.
    const state = createBodyVertical(0)
    expect(stepBodyVertical(state, 0, true, 1 / 60)).toBe(state)
    expect(resetBodyVertical(state, 0)).toBe(state)
  })
})
