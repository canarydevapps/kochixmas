/**
 * THE WALK AND THE RUN.
 *
 * The player avatar is on screen in third person at all times, so the gait is
 * not a detail of the body — it IS the body. Every one of these tests is a
 * defect somebody can see from the default camera, measured in millimetres or
 * radians rather than described.
 *
 * Everything is measured through FORWARD KINEMATICS on a real three.js tree
 * built from the renderer's own joint tables (see tests/helpers/gaitHarness.ts),
 * not off the ankle targets the gait hands the IK. The difference matters: an
 * ankle target is a wish, and a leg that cannot reach it leaves the drawn foot
 * somewhere else. That gap is foot slide, and a target-space test cannot see it.
 *
 * None of this drives a browser. Synthetic key-event testing on this project was
 * abandoned once already — the sample interval drifted from 400 ms to 2.2 s
 * under GPU contention, which makes every number it produced a measurement of
 * the machine rather than of the gait. The harness marches a fixed dt, so a
 * figure taken here on a loaded box is the same figure as on an idle one.
 */

import { describe, expect, it } from 'vitest'

import {
  FROUDE_TRANSITION,
  GAIT_START_PHASE,
  JOG_SPEED,
  RUN_SPEED,
  SPRINT_SPEED,
  WALK_SPEED,
  cadenceFor,
  createGaitRig,
  flightAirtime,
  flightArc,
  flightLaunchSpeed,
  flightProgress,
  footCompression,
  froudeNumber,
  gaitParamsFor,
  gaitPose,
  createGaitParams,
  legCompression,
  strideLengthFor,
  updateGaitRig,
} from '../../src/world/avatar/body/gait'
import { GRAVITY } from '../../src/world/avatar/physics'
import { HIP_HEIGHT } from '../../src/world/avatar/body/skeleton'
import type { FootPlant } from '../../src/world/avatar/body/gait'
import { POSE_KEYS } from '../../src/world/avatar/body/pose'
import type { AvatarPose, PoseKey } from '../../src/world/avatar/body/pose'
import {
  createAnimator,
  evaluatePose,
  blendTimeFor,
  movementStateFor,
  updateAnimator,
} from '../../src/world/avatar/animations'
import { createPose } from '../../src/world/avatar/body/pose'
import {
  BODY_ACCEL,
  PLAYER_TOP_SPEED,
  SPEED_RAMP,
  speedForHold as playerSpeedForHold,
  stepSpeed,
} from '../../src/world/avatar/speed'

/**
 * The ramp's SHAPE driven across the gait's own reference gears (walk 1.4 ..
 * sprint 5.4), which is what the boundary and pop tests here are about. The
 * player's game speeds (PLAYER_SPEED) run past the top of the gait table, where
 * cadence simply rises; that is covered by the stopping test below.
 */
const speedForHold = (held: number): number =>
  playerSpeedForHold(held, WALK_SPEED, JOG_SPEED, SPRINT_SPEED)
import {
  measureFlight,
  measurePinSlip,
  measureSlip,
  peakToPeak,
  simulateGait,
} from '../helpers/gaitHarness'
import type { GaitSample } from '../helpers/gaitHarness'

/** Speeds the gait is expected to be correct at, from a shuffle to flat out. */
const SPEED_LADDER = [0.4, 0.8, WALK_SPEED, 1.9, 2.3, 2.7, JOG_SPEED, 3.8, RUN_SPEED, 4.9, SPRINT_SPEED] as const

/** Seconds of settling before anything is measured. */
const WARMUP = 3

/**
 * The gears, plus the speed `movementStateFor` switches the animation state at.
 * That switch is the only one of these the animator can see; the rest are
 * breakpoints in the speed curves.
 */
const BOUNDARIES = [
  WALK_SPEED,
  (WALK_SPEED + JOG_SPEED) * 0.5,
  JOG_SPEED,
  RUN_SPEED,
  SPRINT_SPEED,
] as const

const steady = (speed: number, seconds = 8): GaitSample[] =>
  simulateGait({ speedAt: () => speed, seconds, warmup: WARMUP })

/**
 * Amplitude of the first and second harmonics of the gait CYCLE in a series.
 *
 * The honest way to ask "how many times per stride does this happen". Indexed by
 * the gait's own phase rather than by time, so a speed ramp or a dropped frame
 * cannot smear it.
 */
function harmonics(
  samples: readonly GaitSample[],
  pick: (s: GaitSample) => number,
): [number, number] {
  const mean = samples.reduce((a, s) => a + pick(s), 0) / samples.length
  let c1 = 0
  let s1 = 0
  let c2 = 0
  let s2 = 0
  for (const sample of samples) {
    const angle = sample.phase * Math.PI * 2
    const y = pick(sample) - mean
    c1 += y * Math.cos(angle)
    s1 += y * Math.sin(angle)
    c2 += y * Math.cos(2 * angle)
    s2 += y * Math.sin(2 * angle)
  }
  return [Math.hypot(c1, s1), Math.hypot(c2, s2)]
}

/** Peak-to-peak of one pose channel over a run. */
const channelRange = (samples: readonly GaitSample[], key: PoseKey): number =>
  peakToPeak(samples.map((s) => s.pose[key]))

/* ===================================================================== *
 * 1. The feet do not slide
 * ===================================================================== */

describe('foot plant: the planted foot holds still in the world', () => {
  /*
   * A foot in contact is not a block glued to the floor. It rolls from heel to
   * ball across the stance and it pivots about the ball when the body turns
   * over it, and both of those move the other sole points by exactly as much as
   * the geometry says. So there are two numbers here and they mean different
   * things: the PIN must not move at all, and the rest of the sole must not
   * move more than a roll and a pivot can account for.
   */
  it('holds the pinned contact point within a millimetre at every speed', () => {
    const report: string[] = []
    let worstPin = 0
    let worstSole = 0
    for (const speed of SPEED_LADDER) {
      const samples = steady(speed)
      const pin = measurePinSlip(samples)
      const sole = measureSlip(samples)
      const clamped = Math.max(...samples.map((s) => s.clampedBy))

      expect(pin.contacts).toBeGreaterThan(4)
      // A leg that has to be pulled in to be reachable puts the drawn foot
      // somewhere the gait never asked for, and no amount of pinning helps.
      expect(clamped).toBeLessThan(1e-6)
      expect(pin.worst).toBeLessThan(0.001)
      expect(sole.worst).toBeLessThan(0.015)

      worstPin = Math.max(worstPin, pin.worst)
      worstSole = Math.max(worstSole, sole.worst)
      report.push(
        `${speed.toFixed(2)} m/s  pin ${(pin.worst * 1000).toFixed(2)} mm  ` +
          `sole ${(sole.worst * 1000).toFixed(1)} mm (${sole.where})`,
      )
    }
    console.log('foot slip per step:\n  ' + report.join('\n  '))
    console.log(
      `worst pinned slip ${(worstPin * 1000).toFixed(2)} mm, worst sole sweep ${(worstSole * 1000).toFixed(1)} mm`,
    )
  })

  it('holds through a ramp from a standstill to a sprint', () => {
    const samples = simulateGait({
      speedAt: (t) => Math.min(SPRINT_SPEED, Math.max(0, (t - 0.3) * 1.2)),
      seconds: 10,
      warmup: 1,
    })
    const pin = measurePinSlip(samples)
    expect(pin.worst).toBeLessThan(0.002)
    console.log(`ramp 0 -> sprint: pinned slip ${(pin.worst * 1000).toFixed(2)} mm`)
  })

  it('holds while the speed is whipped back and forth several times a second', () => {
    // Not a thing a player does on purpose, but a thing a stick does, and the
    // solver must not answer it with a squat or a skate.
    const samples = simulateGait({
      speedAt: (t) => 2.7 + 2.7 * Math.sin(t * 7),
      seconds: 8,
      warmup: 1,
    })
    expect(measurePinSlip(samples).worst).toBeLessThan(0.003)
    expect(Math.max(...samples.map((s) => s.clampedBy))).toBeLessThan(1e-6)
  })

  it('holds through a sustained turn and through a spin on the spot', () => {
    const turning = simulateGait({
      speedAt: () => JOG_SPEED,
      yawAt: (t) => t * 1.5,
      seconds: 8,
      warmup: WARMUP,
    })
    const spinning = simulateGait({
      speedAt: () => 0,
      yawAt: (t) => t * 2,
      seconds: 6,
      warmup: 1,
    })
    const turnPin = measurePinSlip(turning)
    const spinPin = measurePinSlip(spinning)
    expect(turnPin.worst).toBeLessThan(0.01)
    expect(spinPin.worst).toBeLessThan(0.01)
    console.log(
      `turn at a jog: pinned slip ${(turnPin.worst * 1000).toFixed(1)} mm; ` +
        `spin on the spot: pinned slip ${(spinPin.worst * 1000).toFixed(1)} mm`,
    )
  })
})

/* ===================================================================== *
 * 2. A run is a longer stride, not a faster walk
 * ===================================================================== */

describe('stride and cadence', () => {
  it('lengthens the stride monotonically with speed', () => {
    let previous = -Infinity
    for (let v = 0; v <= 7; v += 0.01) {
      const stride = strideLengthFor(v)
      expect(Number.isFinite(stride)).toBe(true)
      expect(stride).toBeGreaterThanOrEqual(previous)
      previous = stride
    }
  })

  it('gets more of a run out of the stride than out of the cadence', () => {
    // The failure this pins is the comedy shuffle: a sprint animated as a walk
    // played fast. Going from a walk to a sprint is 3.9x the speed; if the
    // cadence carried more of that than the stride did, the legs would be
    // whirring.
    const strideGain = strideLengthFor(SPRINT_SPEED) / strideLengthFor(WALK_SPEED)
    const cadenceGain = cadenceFor(SPRINT_SPEED) / cadenceFor(WALK_SPEED)
    expect(strideGain).toBeGreaterThan(cadenceGain)
    console.log(
      `walk -> sprint: stride x${strideGain.toFixed(2)} (` +
        `${strideLengthFor(WALK_SPEED).toFixed(2)} -> ${strideLengthFor(SPRINT_SPEED).toFixed(2)} m), ` +
        `cadence x${cadenceGain.toFixed(2)} (` +
        `${cadenceFor(WALK_SPEED).toFixed(2)} -> ${cadenceFor(SPRINT_SPEED).toFixed(2)} steps/s)`,
    )
  })

  it('keeps every gear inside a human cadence', () => {
    // 90 to 210 steps per minute covers a stroll to a sprint. Outside it the
    // figure is either moonwalking or running on the spot.
    for (const speed of SPEED_LADDER) {
      const spm = cadenceFor(speed) * 60
      expect(spm).toBeGreaterThan(60)
      expect(spm).toBeLessThan(215)
    }
    console.log(
      'cadence: ' +
        [WALK_SPEED, JOG_SPEED, RUN_SPEED, SPRINT_SPEED]
          .map((v) => `${v} m/s -> ${(cadenceFor(v) * 60).toFixed(0)} spm`)
          .join(', '),
    )
  })

  it('advances the cycle by distance travelled, not by the clock', () => {
    // Same distance at the same speed, different frame rates: the same number
    // of steps. A gait driven off a timer drifts between them, and that drift
    // is what makes a step land in the wrong place on a slow frame.
    const at = (dt: number): number =>
      simulateGait({ speedAt: () => JOG_SPEED, seconds: 6, dt }).reduce(
        (n, s) => n + s.plants.length,
        0,
      )
    const fast = at(1 / 120)
    const slow = at(1 / 30)
    expect(Math.abs(fast - slow)).toBeLessThanOrEqual(1)
  })
})

/* ===================================================================== *
 * 3. Flight phase: a run has one, a walk never does
 * ===================================================================== */

describe('flight phase', () => {
  it('never lets a walk leave the ground', () => {
    // Everything the controller still calls a walk. If any of it floats, the
    // body is jogging while the animation system thinks it is strolling.
    for (let v = 0.2; v <= (WALK_SPEED + JOG_SPEED) * 0.5; v += 0.1) {
      const samples = steady(v, 6)
      const flight = measureFlight(samples)
      expect(flight.bouts).toBe(0)
      // And there must be real double support, not a foot leaving as the other
      // lands: that is the difference between a walk and a very slow run.
      const both = samples.filter((s) => s.planted.left && s.planted.right).length
      expect(both / samples.length).toBeGreaterThan(0.02)
    }
  })

  it('gives every run an airborne phase of a plausible length', () => {
    const report: string[] = []
    for (const speed of [JOG_SPEED, RUN_SPEED, SPRINT_SPEED]) {
      const samples = steady(speed)
      const flight = measureFlight(samples)
      expect(flight.bouts).toBeGreaterThan(4)
      // A real flight phase runs from about 30 ms at a jog to 130 ms flat out.
      // Below 20 ms nobody sees it; above 250 ms it is a bound, not a run.
      expect(flight.longestSeconds).toBeGreaterThan(0.02)
      expect(flight.longestSeconds).toBeLessThan(0.25)
      report.push(
        `${speed} m/s: ${(flight.fraction * 100).toFixed(0)}% airborne, ` +
          `longest ${(flight.longestSeconds * 1000).toFixed(0)} ms, ${flight.bouts} flights`,
      )
    }
    console.log('flight:\n  ' + report.join('\n  '))
  })

  it('agrees with flightProgress about when both feet are up', () => {
    // `flightProgress` is the published, continuous view of the flight window —
    // the foot-IK pass hands the ground over on it. If it ever says "airborne"
    // while a foot is down, that foot stops being grounded mid-stance.
    const samples = steady(SPRINT_SPEED)
    for (const sample of samples) {
      const progress = flightProgress(sample.phase, sample.duty)
      if (progress > 0.2 && progress < 0.8) {
        expect(sample.planted.left || sample.planted.right).toBe(false)
      }
    }
  })

  it('crosses from double support into flight without a gap in the middle', () => {
    // The duty curve has to pass through 0.5 somewhere, and at that speed there
    // is neither double support nor flight. Sweeping it is how you find out the
    // curve never jumps across.
    const params = createGaitParams()
    let previous = gaitParamsFor(0, params).duty
    for (let v = 0; v <= 7; v += 0.02) {
      const duty = gaitParamsFor(v, params).duty
      expect(duty).toBeLessThanOrEqual(previous + 1e-9)
      expect(Math.abs(duty - previous)).toBeLessThan(0.02)
      previous = duty
    }
  })
})


/* ===================================================================== *
 * 3b. Gravity
 *
 * The run used to float, and tuning the flight HEIGHT could never fix it,
 * because the height was never what was wrong: the arc was a half-sine, which
 * leaves the ground with no vertical speed and arrives with none either. These
 * tests are about the SHAPE of the body's vertical motion and about where the
 * numbers in it come from, which is gravity and the landing the body measured,
 * not a curve somebody fitted by eye.
 * ===================================================================== */

describe('gravity', () => {
  it('traces a parabola through the flight, not a half-sine', () => {
    const t = 0.12
    const peak = (GRAVITY * t * t) / 8
    expect(flightArc(t, 0.5)).toBeCloseTo(peak, 12)
    expect(flightArc(t, 0)).toBe(0)
    expect(flightArc(t, 1)).toBe(0)

    // THE DISCRIMINATOR. A parabola and a half-sine of the same height differ by
    // only 6% at the quarter point, which is why the old one survived for so
    // long, and by EVERYTHING at the ends: the parabola lands at -g t / 2 and
    // the sine lands at zero. A test on the peak alone cannot tell them apart,
    // so this one asks for the slope.
    expect(flightArc(t, 0.25) / peak).toBeCloseTo(0.75, 9)
    expect(Math.abs(flightArc(t, 0.25) / peak - Math.sin(Math.PI * 0.25))).toBeGreaterThan(0.04)

    const h = 1e-7
    const landing = (flightArc(t, 1) - flightArc(t, 1 - h)) / (h * t)
    const launch = (flightArc(t, h) - flightArc(t, 0)) / (h * t)
    expect(landing).toBeCloseTo(-flightLaunchSpeed(t), 5)
    expect(launch).toBeCloseTo(flightLaunchSpeed(t), 5)
    expect(flightLaunchSpeed(t)).toBeCloseTo((GRAVITY * t) / 2, 12)
  })

  it('takes gravity from the physics module and keeps no copy of it', () => {
    /*
     * The negative control for the one mistake this tree has made three times:
     * a constant copied by hand into a second file and then left behind. These
     * identities hold ONLY if `gait.ts` is reading the same `GRAVITY` the
     * physics module publishes — re-declare 9.81 locally and they survive, but
     * the moment either number moves, this fails and says so.
     */
    for (const t of [0.05, 0.09, 0.12, 0.2]) {
      expect(flightArc(t, 0.5)).toBeCloseTo((GRAVITY * t * t) / 8, 12)
      expect(flightLaunchSpeed(t)).toBeCloseTo((GRAVITY * t) / 2, 12)
      // The leg spring's own weight term is in the same units of the same g.
      expect(legCompression(0, t, 0.5)).toBeCloseTo(
        0.5 * GRAVITY * t * t * (1 / Math.PI - 0.25),
        12,
      )
    }
  })

  it('keeps airtime, flight height and duty factor one consistent set', () => {
    /*
     * They used to be three independent curves, and they had drifted: the
     * authored flight height was 1.85x what gravity asks for the airtime the
     * duty and the cadence imply at a jog. Now the height is COMPUTED from the
     * airtime, so the only thing left to check is that the airtime the gait
     * publishes is the airtime the body actually spends off the ground.
     */
    const report: string[] = []
    for (const speed of [JOG_SPEED, 3.8, RUN_SPEED, 4.9, SPRINT_SPEED]) {
      const samples = steady(speed)
      const flight = measureFlight(samples)
      const rig = createGaitRig(speed)
      for (let i = 0; i < 600; i += 1) updateGaitRig(rig, speed, 1 / 60, 0)

      // The published airtime, against the airtime measured frame by frame on
      // the drawn body. One frame of quantisation either way at 60 Hz.
      expect(rig.airtime).toBeGreaterThan(0)
      expect(Math.abs(rig.airtime - flight.longestSeconds)).toBeLessThan(1 / 50)
      // And against the definition, from the cadence rather than from the rig.
      expect(rig.airtime).toBeCloseTo(
        flightAirtime(rig.params.duty, cadenceFor(speed) / 2),
        2,
      )
      report.push(
        `${speed} m/s: duty ${rig.params.duty.toFixed(3)}, airtime ${(rig.airtime * 1000).toFixed(0)} ms ` +
          `(measured ${(flight.longestSeconds * 1000).toFixed(0)} ms), rise ${(flightArc(rig.airtime, 0.5) * 1000).toFixed(1)} mm, ` +
          `lands at ${flightLaunchSpeed(rig.airtime).toFixed(2)} m/s`,
      )
    }
    console.log('ballistics:\n  ' + report.join('\n  '))
  })

  it('gives every run a contact time a force plate would recognise', () => {
    // The duty factor at a run IS a contact time, and it was wrong: 0.44 at a
    // jog is a 0.31 s contact and a 42 ms flight, which is not a run. Measured
    // ground contact for a 3.2 m/s jog is 0.25-0.28 s, falling to about 0.16 s
    // flat out, with 80-140 ms of flight throughout.
    for (const [speed, lo, hi] of [
      [JOG_SPEED, 0.22, 0.3],
      [RUN_SPEED, 0.18, 0.25],
      [SPRINT_SPEED, 0.14, 0.21],
    ] as const) {
      const rig = createGaitRig(speed)
      for (let i = 0; i < 600; i += 1) updateGaitRig(rig, speed, 1 / 60, 0)
      const contact = rig.params.duty / rig.cycleRate
      expect(contact).toBeGreaterThan(lo)
      expect(contact).toBeLessThan(hi)
      expect(rig.airtime).toBeGreaterThan(0.07)
      expect(rig.airtime).toBeLessThan(0.14)
    }
  })

  it('compresses the leg by what it lands with, not by what speed it is going', () => {
    /*
     * THE NEGATIVE CONTROL FOR THE STANCE DIP. The old dip was a lookup indexed
     * by speed, so the same stride always produced the same dip whatever the
     * body arrived with. Hand the gait a real landing — the physics module's
     * `impactSpeed`, which is what a fall publishes — and the leg has to give
     * way further. Put a table back and both of these collapse to one number.
     */
    const dipAfterImpact = (impact: number): number => {
      const rig = createGaitRig(WALK_SPEED)
      const pose = createPose()
      for (let i = 0; i < 400; i += 1) {
        updateGaitRig(rig, WALK_SPEED, 1 / 60, 0)
        gaitPose(rig, i / 60, pose)
      }
      rig.landingImpact = impact
      let deepest = 0
      for (let i = 0; i < 40; i += 1) {
        updateGaitRig(rig, WALK_SPEED, 1 / 60, 0)
        gaitPose(rig, i / 60, pose)
        deepest = Math.max(deepest, footCompression(rig.left), footCompression(rig.right))
      }
      return deepest
    }

    const stride = dipAfterImpact(0)
    const gentle = dipAfterImpact(0.3)
    const firmer = dipAfterImpact(0.6)
    const bridge = dipAfterImpact(6.86) // the bridge deck, 2.40 m
    expect(gentle).toBeGreaterThan(stride + 0.01)
    expect(firmer).toBeGreaterThan(gentle + 0.01)
    expect(bridge).toBeGreaterThan(firmer)
    // And it is BOUNDED. A 2.40 m drop asks the leg for more travel than a leg
    // has — v tc / PI is 1.3 m at a walking contact time — so the leg bottoms
    // out instead of driving the pelvis through the floor. What happens next is
    // a stumble, and a stumble belongs to whoever owns stumbling, not here.
    expect(bridge).toBeLessThanOrEqual(0.09)
    console.log(
      `leg give-way at a walk: stride ${(stride * 1000).toFixed(1)} mm, ` +
        `0.3 m/s ${(gentle * 1000).toFixed(1)} mm, 0.6 m/s ${(firmer * 1000).toFixed(1)} mm, ` +
        `2.40 m drop ${(bridge * 1000).toFixed(1)} mm (bottomed out)`,
    )
  })

  it('walks as an inverted pendulum: highest at mid-stance, lowest at the step', () => {
    /*
     * The vault is not scripted. It is what the leg geometry does when the hips
     * are never put higher than a planted leg can reach — so the only honest way
     * to check it is to go and look at the drawn pelvis.
     */
    const samples = steady(WALK_SPEED, 10)
    // Folded onto the HALF cycle, because the two steps are the same event: one
    // touchdown and one vault each. `u` is 0 at a touchdown and `duty` at the
    // mid-stance of the foot that just landed.
    const bins = 24
    const sum = new Array<number>(bins).fill(0)
    const count = new Array<number>(bins).fill(0)
    for (const sample of samples) {
      const u = (sample.phase % 0.5) * 2
      const bin = Math.min(bins - 1, Math.floor(u * bins))
      sum[bin] = (sum[bin] as number) + sample.hipsY
      count[bin] = (count[bin] as number) + 1
    }
    const profile = sum.map((v, i) => v / Math.max(1, count[i] as number))
    let high = 0
    let low = 0
    for (let i = 0; i < bins; i += 1) {
      if ((profile[i] as number) > (profile[high] as number)) high = i
      if ((profile[i] as number) < (profile[low] as number)) low = i
    }
    const duty = samples[0]!.duty
    // Highest where the body is directly over the foot it is vaulting on.
    // Asked as "mid-stance is at the top", not as "the top is at mid-stance":
    // the top is a PLATEAU — the leg is nearly straight for a third of the
    // stance — so the argmax inside it is arbitrary and only its height means
    // anything.
    const atMidStance = profile[Math.min(bins - 1, Math.floor(duty * bins))] as number
    expect((profile[high] as number) - atMidStance).toBeLessThan(0.002)
    // ...and lowest at the step-to-step transition, where it falls forward onto
    // the next leg. That is double support in a walk, and the test above
    // ("never lets a walk leave the ground") has already proved there is some.
    expect(Math.min(low / bins, 1 - low / bins)).toBeLessThan(1 / 6)
    // A real walk's pelvis rises and falls about 50 mm at this speed.
    expect(peakToPeak(profile)).toBeGreaterThan(0.025)
    expect(peakToPeak(profile)).toBeLessThan(0.07)
    console.log(
      `walk vault: pelvis highest at ${(high / bins).toFixed(2)} of the step ` +
        `(mid-stance ${duty.toFixed(2)}), lowest at ${(low / bins).toFixed(2)}, ` +
        `${(peakToPeak(profile) * 1000).toFixed(0)} mm of travel`,
    )
  })

  it('leans the trunk into a hill, and not at all on the flat', () => {
    /*
     * The grade lean comes from `speed.slopeLean`, which owns the asymmetry (a
     * person flexes forward uphill much more than they extend back downhill).
     * What is checked here is the WIRING: that the gait reads the grade the
     * controller hands it, that it reads the published one rather than
     * smoothing its own, and that level ground is untouched.
     */
    const feet: number[][] = []
    const poseAt = (grade: number): AvatarPose => {
      const rig = createGaitRig(WALK_SPEED)
      rig.grade = grade
      const pose = createPose()
      for (let i = 0; i < 300; i += 1) {
        updateGaitRig(rig, WALK_SPEED, 1 / 60, 0)
        rig.grade = grade
        gaitPose(rig, 1.5, pose)
      }
      feet.push([
        rig.left.ankleX, rig.left.ankleY, rig.left.ankleZ,
        rig.right.ankleX, rig.right.ankleY, rig.right.ankleZ,
      ])
      return { ...pose }
    }
    const flat = poseAt(0)
    const up = poseAt(0.1938) // the jetty gangway, 1 : 5.16
    const down = poseAt(-0.1938)

    // Level ground is byte-identical to no grade at all.
    expect(flat.torsoPitch).toBe(poseAt(0).torsoPitch)
    expect(up.torsoPitch).toBeGreaterThan(flat.torsoPitch)
    expect(down.torsoPitch).toBeLessThan(flat.torsoPitch)
    // Uphill is the bigger effect by about two and a half times: descent is
    // braked at the knee, not by hanging the trunk behind the feet.
    const upLean = up.torsoPitch - flat.torsoPitch
    const downLean = flat.torsoPitch - down.torsoPitch
    expect(upLean).toBeGreaterThan(downLean * 2)
    expect(upLean).toBeLessThan(downLean * 3.5)
    // And it does not move a FOOT. The joint angles do change — they have to,
    // because the pelvis has rotated and the leg solve compensates for it
    // exactly — but the ankle the gait is asking for is identical, which is what
    // stops a lean from becoming foot slide on every ramp in the world.
    for (let i = 0; i < 6; i += 1) {
      expect((feet[1] as number[])[i]).toBeCloseTo((feet[0] as number[])[i] as number, 12)
      expect((feet[2] as number[])[i]).toBeCloseTo((feet[0] as number[])[i] as number, 12)
    }
    console.log(
      `trunk lean on the gangway: ${((upLean * 180) / Math.PI).toFixed(2)} degrees up, ` +
        `${((downLean * 180) / Math.PI).toFixed(2)} degrees down`,
    )
  })

  it('gives up walking at a Froude number a body could still walk at', () => {
    /*
     * Fr = v^2 / (g L) is the ratio of the centripetal acceleration needed to
     * arc over a straight stance leg to the gravity available to supply it.
     * Above Fr = 1 a walk is impossible. People in fact change gait at about
     * 0.5; this gait holds the walk a little longer, which a player holding a
     * walk key expects. What it must never be is past 1.
     */
    const params = createGaitParams()
    let transition = Number.NaN
    for (let v = 0.5; v <= 7; v += 0.001) {
      if (gaitParamsFor(v, params).duty <= 0.5) {
        transition = v
        break
      }
    }
    expect(Number.isFinite(transition)).toBe(true)
    const froude = froudeNumber(transition)
    expect(froude).toBeGreaterThan(FROUDE_TRANSITION * 0.8)
    expect(froude).toBeLessThan(1)
    expect(froudeNumber(transition)).toBeCloseTo(
      (transition * transition) / (GRAVITY * HIP_HEIGHT),
      12,
    )
    // Below it, no flight; above it, flight. That is what the number MEANS.
    expect(gaitParamsFor(transition - 0.1, params).duty).toBeGreaterThan(0.5)
    expect(gaitParamsFor(transition + 0.1, params).duty).toBeLessThan(0.5)
    console.log(
      `walk-to-run at ${transition.toFixed(2)} m/s: Froude ${froude.toFixed(3)} ` +
        `(the pendulum limit is 1, people change gait near ${FROUDE_TRANSITION})`,
    )
  })
})

/* ===================================================================== *
 * 4. The gear boundaries
 * ===================================================================== */

describe('walk / jog / sprint boundaries', () => {
  it('evaluates walk and jog to the same pose, so the crossfade is a no-op', () => {
    const rig = createGaitRig(JOG_SPEED)
    for (let i = 0; i < 300; i += 1) updateGaitRig(rig, JOG_SPEED, 1 / 60, 0)
    const walk = evaluatePose('walk', rig, 1.23, createPose())
    const jog = evaluatePose('jog', rig, 1.23, createPose())
    for (const key of POSE_KEYS) expect(jog[key]).toBe(walk[key])
    expect(blendTimeFor('walk', 'jog')).toBe(0)
    expect(blendTimeFor('jog', 'walk')).toBe(0)
  })

  it('does not reset the phase when the movement state flips', () => {
    // movementStateFor switches somewhere in the middle of the ramp. If that
    // switch reset the cycle, the legs would snap to the step-off position in
    // the middle of a stride, which is the pop this whole design exists to
    // avoid.
    const animator = createAnimator('walk')
    let worst = 0
    let previous = animator.gait.phase
    for (let i = 0; i < 600; i += 1) {
      const held = i / 60
      const speed = speedForHold(held)
      updateAnimator(animator, movementStateFor(speed, false), speed, 1 / 60, i / 60, undefined, 0)
      const advance = animator.gait.phase - previous
      const wrapped = advance < 0 ? advance + 1 : advance
      worst = Math.max(worst, wrapped)
      previous = animator.gait.phase
    }
    // A single frame may never advance more than a fraction of a cycle.
    expect(worst).toBeLessThan(0.1)
  })

  it('has no pop in any joint at any point on the ramp', () => {
    /*
     * The only discontinuity an eye can see is a JUMP IN TIME, and the way to
     * tell one from a joint that is merely moving fast is to halve the frame
     * time. A continuous motion's per-frame change halves with it. A jump does
     * not move at all.
     *
     * The distinction matters here because this gait has two places where a
     * joint genuinely moves very fast, and both are right: the knee extends
     * through the last of its swing at about a thousand degrees a second, and
     * it reverses into flexion at toe-off, which is the sharpest inflection in
     * the whole of human gait. A test that only looked at the size of the
     * change would call both of those defects and would be wrong twice.
     */
    const sweep = (dt: number) => {
      const animator = createAnimator('idle')
      let previous: Record<string, number> | null = null
      const worst = { speed: 0, key: 'hipsOffsetY' as PoseKey, delta: 0 }
      let worstBoundary = 0
      const frames = Math.round((SPEED_RAMP.sprintAt + 3) / dt)
      for (let i = 0; i < frames; i += 1) {
        const held = i * dt
        const speed = speedForHold(held)
        const pose = updateAnimator(
          animator,
          movementStateFor(speed, false),
          speed,
          dt,
          held,
          undefined,
          0,
        )
        const snapshot: Record<string, number> = {}
        for (const key of POSE_KEYS) snapshot[key] = pose[key]
        if (previous !== null && held > 0.5) {
          const nearBoundary = BOUNDARIES.some((b) => Math.abs(speed - b) < 0.05)
          for (const key of POSE_KEYS) {
            const delta = Math.abs(snapshot[key]! - previous[key]!)
            expect(Number.isFinite(delta)).toBe(true)
            if (delta > worst.delta) {
              worst.delta = delta
              worst.key = key
              worst.speed = speed
            }
            if (nearBoundary && delta > worstBoundary) worstBoundary = delta
          }
        }
        previous = snapshot
      }
      return { worst, worstBoundary }
    }

    const coarse = sweep(1 / 60)
    const fine = sweep(1 / 240)
    console.log(
      `ramp at 60 fps: worst single-frame joint change ${coarse.worst.delta.toFixed(4)} rad ` +
        `(${coarse.worst.key} at ${coarse.worst.speed.toFixed(2)} m/s), ` +
        `${coarse.worstBoundary.toFixed(4)} rad within 0.05 m/s of a gear boundary; ` +
        `at 240 fps ${fine.worst.delta.toFixed(4)} rad ` +
        `(ratio ${(fine.worst.delta / coarse.worst.delta).toFixed(3)}, 0.25 would be perfectly smooth)`,
    )
    // Four times the frame rate, at most 40% of the change. A jump would stay
    // put; this leaves room for the inflection at toe-off, where the change is
    // second order and so falls off more slowly than linearly.
    expect(fine.worst.delta).toBeLessThan(coarse.worst.delta * 0.4)
    // And nothing may teleport: half a radian in a frame is not a fast joint.
    expect(coarse.worst.delta).toBeLessThan(0.5)
    // A gear boundary must not be the worst place on the ramp.
    expect(coarse.worstBoundary).toBeLessThanOrEqual(coarse.worst.delta)
  })

  it('is continuous in speed either side of every gear boundary', () => {
    /*
     * Everything the pose depends on, as a function of speed, is one of these
     * eight numbers — it was ten, until the flight height and the stance dip
     * stopped being authored at all and became consequences of gravity and of
     * the landing the body measured. If each of them is continuous at the
     * boundary then so is the
     * body, because the rest of the gait is a composition of continuous
     * functions of them and of the PHASE — which does not care what gear it is
     * in.
     *
     * Continuity is established the way it has to be: by shrinking epsilon. A
     * steep slope and a jump look identical at one epsilon and nothing alike at
     * two, and the gait parameters are piecewise linear, so a kink in the SLOPE
     * is expected at every breakpoint and is not a defect — nothing can see a
     * kink in a quantity that is itself low-pass filtered before use.
     */
    const read = (speed: number): number[] => {
      const p = gaitParamsFor(speed, createGaitParams())
      return [
        p.stride, p.duty, p.crouch, p.lift,
        p.strikeAngle, p.toeOffAngle, p.width, p.style,
      ]
    }
    for (const boundary of BOUNDARIES) {
      let coarse = 0
      let fine = 0
      const wide = read(boundary + 0.02)
      const wideLow = read(boundary - 0.02)
      const tight = read(boundary + 0.0005)
      const tightLow = read(boundary - 0.0005)
      for (let i = 0; i < wide.length; i += 1) {
        coarse = Math.max(coarse, Math.abs(wide[i]! - wideLow[i]!))
        fine = Math.max(fine, Math.abs(tight[i]! - tightLow[i]!))
      }
      // Forty times less speed, at least twenty times less difference. A jump
      // would barely shrink at all.
      expect(fine).toBeLessThan(coarse / 20 + 1e-9)
    }
  })

  it('does not move the touchdown point when the strike rolls onto the forefoot', () => {
    /*
     * The one place the gait BRANCHES on speed: the pin goes down under the
     * heel while the sole lands toe-up and under the ball once it lands
     * toe-down, and the strike angle crosses zero at about 4.5 m/s. The pin
     * reference moves 19 cm at that switch, and the geometry is written so the
     * terms cancel — this is the test that says they do.
     *
     * Measured at the ANKLE, not at the pin, and averaged over many plants.
     * The pin itself legitimately steps 19 cm forward at the crossover — it has
     * moved from the heel to the ball of the foot, which is where the contact
     * actually is — and `FootPlant` says so. The ankle is the joint, and the
     * joint may not move.
     */
    const reachAt = (speed: number): number => {
      const samples = simulateGait({ speedAt: () => speed, seconds: 12, warmup: 4 })
      let total = 0
      let n = 0
      for (const sample of samples) {
        for (const plant of sample.plants) {
          // Facing is -Z, so a plant AHEAD of the body has the smaller z.
          total += sample.bodyZ - sample.points[plant.foot].ankle.z
          n += 1
        }
      }
      return n === 0 ? 0 : total / n
    }
    const below = reachAt(4.3)
    const above = reachAt(4.7)
    // Over 0.4 m/s the reach grows a little; it must not step.
    expect(Math.abs(above - below)).toBeLessThan(0.05)
    console.log(
      `touchdown reach across the heel-to-forefoot crossover: ` +
        `${below.toFixed(3)} m at 4.3 m/s, ${above.toFixed(3)} m at 4.7 m/s`,
    )
  })
})

/* ===================================================================== *
 * 5. The published foot-plant contract
 * ===================================================================== */

describe('foot-plant events', () => {
  it('fires exactly twice per stride, alternating feet', () => {
    const seconds = 8
    const samples = simulateGait({ speedAt: () => JOG_SPEED, seconds, warmup: 0 })
    const plants: FootPlant[] = []
    for (const sample of samples) plants.push(...sample.plants)

    const cycles = (JOG_SPEED * seconds) / (2 * strideLengthFor(JOG_SPEED))
    // Two plants per cycle, plus or minus the partial cycle at each end.
    expect(plants.length).toBeGreaterThanOrEqual(Math.floor(2 * cycles) - 2)
    expect(plants.length).toBeLessThanOrEqual(Math.ceil(2 * cycles) + 2)

    for (let i = 1; i < plants.length; i += 1) {
      expect(plants[i]!.foot).not.toBe(plants[i - 1]!.foot)
    }
    console.log(`plants over ${seconds} s at a jog: ${plants.length} for ${cycles.toFixed(2)} cycles`)
  })

  it('reports the phase and the foot the gait actually planted', () => {
    const samples = simulateGait({ speedAt: () => WALK_SPEED, seconds: 8, warmup: 0 })
    let checked = 0
    for (const sample of samples) {
      for (const plant of sample.plants) {
        expect(plant.phase).toBe(plant.foot === 'right' ? 0 : 0.5)
        // The foot it names has to be the one that is down this frame.
        expect(sample.planted[plant.foot]).toBe(true)
        expect(plant.age).toBeGreaterThanOrEqual(0)
        // Never more than the frame it happened in. Equal to it only on the
        // very first plant after a rig is created, where the cycle started
        // part-way through a stance and there is no earlier frame to be in.
        expect(plant.age).toBeLessThanOrEqual(sample.dt)
        expect(plant.impact).toBeGreaterThanOrEqual(0)
        expect(plant.impact).toBeLessThanOrEqual(1)
        checked += 1
      }
    }
    expect(checked).toBeGreaterThan(10)
  })

  it('reports where the foot landed, to the millimetre', () => {
    /*
     * This is the whole point of the contract: a consumer must be able to put a
     * sound at the place the foot is, not at the body's centre. So the reported
     * position is checked against the drawn pin, through forward kinematics,
     * for the whole of the stance that follows — because a planted foot does
     * not move, the plant position should still be where the foot is several
     * frames later.
     */
    const samples = simulateGait({
      speedAt: () => RUN_SPEED,
      yawAt: (t) => 0.4 * Math.sin(t),
      seconds: 8,
      warmup: 0,
    })
    let worst = 0
    let checked = 0
    for (let i = 0; i < samples.length; i += 1) {
      for (const plant of samples[i]!.plants) {
        const side = plant.foot
        // The strike angle says which point went down: toe-up lands on the
        // heel, toe-down on the ball. Tracking it past the heel-to-ball
        // handover would compare two different points on the same foot, which
        // differ by the length of it.
        const pinned = plant.strike >= 0 ? 'heel' : 'ball'
        for (let k = i; k < Math.min(i + 4, samples.length); k += 1) {
          const sample = samples[k]!
          if (!sample.planted[side] || sample.pinned[side] !== pinned) break
          const point = sample.points[side][pinned]
          worst = Math.max(worst, Math.hypot(point.x - plant.x, point.z - plant.z))
          checked += 1
        }
      }
    }
    expect(checked).toBeGreaterThan(20)
    expect(worst).toBeLessThan(0.01)
    console.log(`plant position vs the drawn pin: worst ${(worst * 1000).toFixed(2)} mm`)
  })

  it('tells a heel strike from a forefoot strike', () => {
    // A walk lands on the heel and a sprint lands on the forefoot, and they do
    // not sound the same. The crossover is continuous, so what is pinned is the
    // sign at each end.
    const walk = simulateGait({ speedAt: () => WALK_SPEED, seconds: 6, warmup: 0 })
      .flatMap((s) => s.plants)
      .filter((p) => p.speed > 1)
    const sprint = simulateGait({ speedAt: () => SPRINT_SPEED, seconds: 6, warmup: 2 })
      .flatMap((s) => s.plants)
    expect(walk.length).toBeGreaterThan(3)
    expect(sprint.length).toBeGreaterThan(3)
    expect(walk.at(-1)!.strike).toBeGreaterThan(0.1)
    expect(sprint.at(-1)!.strike).toBeLessThan(0)
  })

  it('reuses its buffer and allocates nothing per frame', () => {
    // The gait is the one animation in the frame that runs every frame for the
    // whole session. A per-frame allocation here is a per-frame allocation for
    // the life of the page.
    const rig = createGaitRig(JOG_SPEED)
    const buffers = rig.plants
    for (let i = 0; i < 400; i += 1) {
      updateGaitRig(rig, JOG_SPEED, 1 / 60, 0, i * 0.05, 0)
      expect(rig.plants).toBe(buffers)
      expect(rig.plantCount).toBeLessThanOrEqual(buffers.length)
    }
  })
})

/* ===================================================================== *
 * 6. Weight transfer
 * ===================================================================== */

describe('pelvis and trunk', () => {
  it('rises and falls twice per stride', () => {
    /*
     * Two steps, two loads, two dips. Once per stride would be a limp.
     *
     * Counted spectrally rather than by looking for local minima: the hip
     * height carries small ripples from the breath and from the obliquity, and
     * a minimum-counter finds every one of them. Projecting onto the first and
     * second harmonics of the CYCLE asks the question directly — is the
     * dominant rhythm one per stride or two.
     */
    for (const speed of [WALK_SPEED, JOG_SPEED, SPRINT_SPEED]) {
      const samples = steady(speed, 10)
      const [first, second] = harmonics(samples, (s) => s.hipsY)
      expect(second).toBeGreaterThan(first * 1.5)
    }
  })

  it('oscillates by a human amount, peaking around a jog', () => {
    /*
     * Not monotonic, and it should not be. A body's centre of mass rises and
     * falls about 50 mm at a walk, most of all around a jog at 60 to 70, and
     * LESS again at a sprint, where the leg is a stiffer spring and the flight
     * is flatter. An animation that keeps adding bounce with speed is the
     * giveaway of a gait that has only one dial.
     */
    const travel = new Map<number, number>()
    for (const speed of [0.8, WALK_SPEED, 2.2, JOG_SPEED, RUN_SPEED, SPRINT_SPEED]) {
      const hips = peakToPeak(steady(speed).map((s) => s.hipsY))
      expect(hips).toBeGreaterThan(0.02)
      expect(hips).toBeLessThan(0.1)
      travel.set(speed, hips)
    }
    const walk = travel.get(WALK_SPEED) as number
    const jog = travel.get(JOG_SPEED) as number
    const sprint = travel.get(SPRINT_SPEED) as number
    expect(walk).toBeGreaterThan(travel.get(0.8) as number)
    expect(jog).toBeGreaterThan(walk)
    expect(sprint).toBeLessThan(jog)
    console.log(
      'pelvis vertical travel: ' +
        [...travel].map(([v, m]) => `${v} m/s ${(m * 1000).toFixed(0)} mm`).join(', '),
    )
  })

  it('sways side to side once per stride, not twice', () => {
    // Lateral weight transfer happens once a stride: you are on the right foot,
    // then the left. Vertical happens twice. Getting them the same way round is
    // the classic tell of a sine-driven walk.
    const samples = steady(WALK_SPEED, 10)
    const [first, second] = harmonics(samples, (s) => s.pose.hipsRoll)
    expect(first).toBeGreaterThan(second * 4)
    // And it has to be a real amount of it: 2 to 8 degrees of pelvic obliquity,
    // peak to peak. Below that the body is being carried along on rails.
    expect(channelRange(samples, 'hipsRoll')).toBeGreaterThan(0.035)
    expect(channelRange(samples, 'hipsRoll')).toBeLessThan(0.14)
    console.log(
      `pelvic obliquity at a walk: ${(channelRange(samples, 'hipsRoll') * (180 / Math.PI)).toFixed(1)} degrees peak to peak`,
    )
  })

  it('counter-rotates the shoulders against the pelvis', () => {
    // The pelvis goes round with the swing leg and the thorax goes the other
    // way. That counter-rotation is most of what makes a walk read as a walk
    // rather than as a figure sliding along a rail.
    for (const speed of [WALK_SPEED, JOG_SPEED, SPRINT_SPEED]) {
      const samples = steady(speed)
      let agree = 0
      let oppose = 0
      let chestRange = 0
      let lo = Infinity
      let hi = -Infinity
      for (const sample of samples) {
        const pelvis = sample.pose.hipsYaw
        const chest = sample.pose.hipsYaw + sample.pose.spineYaw + sample.pose.torsoYaw
        if (pelvis * chest > 0) agree += 1
        else oppose += 1
        if (chest < lo) lo = chest
        if (chest > hi) hi = chest
      }
      chestRange = hi - lo
      expect(oppose).toBeGreaterThan(agree * 4)
      // 4 to 30 degrees of thorax rotation, peak to peak, from a stroll to flat
      // out. Zero is a mannequin; 40 is a dance.
      expect(chestRange).toBeGreaterThan(0.06)
      expect(chestRange).toBeLessThan(0.55)
    }
  })

  it('stabilises the head against the trunk', () => {
    // People hold their gaze. The head may not swing as far as the chest it is
    // sitting on, in any axis.
    for (const speed of [WALK_SPEED, JOG_SPEED, SPRINT_SPEED]) {
      const samples = steady(speed)
      for (const axis of ['Pitch', 'Roll', 'Yaw'] as const) {
        const chest = samples.map(
          (s) =>
            s.pose[`hips${axis}` as PoseKey] +
            s.pose[`spine${axis}` as PoseKey] +
            s.pose[`torso${axis}` as PoseKey],
        )
        const head = samples.map(
          (s, i) => chest[i]! + s.pose[`neck${axis}` as PoseKey] + s.pose[`head${axis}` as PoseKey],
        )
        expect(peakToPeak(head)).toBeLessThan(peakToPeak(chest))
      }
    }
  })
})

/* ===================================================================== *
 * 7. Arms and lean
 * ===================================================================== */

describe('arms and posture', () => {
  it('swings each arm against the opposite leg', () => {
    for (const speed of [WALK_SPEED, JOG_SPEED, SPRINT_SPEED]) {
      const samples = steady(speed)
      let oppose = 0
      for (const sample of samples) {
        // Left arm against right leg: the signs must differ whenever either is
        // appreciably off zero.
        const arm = sample.pose.leftArmPitch
        const leg = sample.pose.rightThighPitch
        if (Math.abs(arm) > 0.05 && Math.abs(leg) > 0.05 && arm * leg < 0) oppose += 1
      }
      expect(oppose / samples.length).toBeGreaterThan(0.5)
    }
  })

  it('swings harder and bends the elbow more as it speeds up', () => {
    const report: string[] = []
    let previousSwing = 0
    let previousElbow = 0
    for (const speed of [WALK_SPEED, JOG_SPEED, SPRINT_SPEED]) {
      const samples = steady(speed)
      const swing = channelRange(samples, 'leftArmPitch')
      const elbow = samples.reduce((m, s) => Math.max(m, s.pose.leftForearmPitch), 0)
      expect(swing).toBeGreaterThan(previousSwing)
      expect(elbow).toBeGreaterThan(previousElbow)
      previousSwing = swing
      previousElbow = elbow
      report.push(
        `${speed} m/s: shoulder ${(swing * (180 / Math.PI)).toFixed(0)} deg swing, ` +
          `elbow up to ${(elbow * (180 / Math.PI)).toFixed(0)} deg`,
      )
    }
    console.log('arms:\n  ' + report.join('\n  '))
  })

  it('leans further forward the faster it goes', () => {
    let previous = -Infinity
    for (const speed of [0.6, WALK_SPEED, JOG_SPEED, RUN_SPEED, SPRINT_SPEED]) {
      const samples = steady(speed)
      const mean =
        samples.reduce((a, s) => a + s.pose.hipsPitch + s.pose.spinePitch + s.pose.torsoPitch, 0) /
        samples.length
      expect(mean).toBeGreaterThan(previous)
      previous = mean
    }
    console.log(`trunk lean at a sprint: ${(previous * (180 / Math.PI)).toFixed(1)} degrees`)
  })

  it('leans into an acceleration and back out of a stop', () => {
    // A body getting going is ahead of its feet; a body pulling up is behind
    // them. Without this, a sprint start and a sprint stop are the same posture
    // at different cadences.
    const trunk = (s: GaitSample): number => s.pose.hipsPitch + s.pose.spinePitch + s.pose.torsoPitch
    const accelerating = simulateGait({
      speedAt: (t) => Math.min(JOG_SPEED, t * 3),
      seconds: 1.1,
      warmup: 0.6,
    })
    const steadyJog = steady(JOG_SPEED)
    const braking = simulateGait({
      speedAt: (t) => (t < 2 ? SPRINT_SPEED : Math.max(0, SPRINT_SPEED - (t - 2) * 6)),
      seconds: 2.6,
      warmup: 2.2,
    })
    const mean = (xs: readonly GaitSample[]): number =>
      xs.reduce((a, s) => a + trunk(s), 0) / xs.length

    expect(mean(accelerating)).toBeGreaterThan(mean(steadyJog))
    expect(mean(braking)).toBeLessThan(mean(steady(SPRINT_SPEED)))
    console.log(
      `trunk lean: accelerating ${(mean(accelerating) * (180 / Math.PI)).toFixed(1)} deg vs ` +
        `steady jog ${(mean(steadyJog) * (180 / Math.PI)).toFixed(1)} deg; ` +
        `braking ${(mean(braking) * (180 / Math.PI)).toFixed(1)} deg vs ` +
        `steady sprint ${(mean(steady(SPRINT_SPEED)) * (180 / Math.PI)).toFixed(1)} deg`,
    )
  })
})

/* ===================================================================== *
 * 8. Starting, stopping, turning
 * ===================================================================== */

describe('starting, stopping and turning', () => {
  it('never asks a body for an acceleration a body cannot produce', () => {
    let worstUp = 0
    let worstDown = 0
    for (const dt of [1 / 120, 1 / 60, 1 / 30]) {
      let speed = 0
      for (let i = 0; i < 400; i += 1) {
        const target = i < 200 ? SPRINT_SPEED : 0
        const next = stepSpeed(speed, target, dt)
        const a = (next - speed) / dt
        worstUp = Math.max(worstUp, a)
        worstDown = Math.min(worstDown, a)
        speed = next
      }
    }
    expect(worstUp).toBeLessThanOrEqual(BODY_ACCEL.accelerate + 1e-9)
    expect(worstDown).toBeGreaterThanOrEqual(-BODY_ACCEL.brake - 1e-9)
  })

  it('takes a real distance to pull up from a sprint', () => {
    // The exponential this replaced stopped a 5.4 m/s sprint in 0.35 s and
    // 0.46 m -- inside ONE sprint stride, which no cadence and no settle can
    // make look like a person stopping. The limit is game-crisp now (the owner
    // asked for fast movement) but the player's 7.5 m/s sprint still takes
    // most of a second and a stride or so to pull up, not a frame.
    const dt = 1 / 60
    let speed: number = PLAYER_TOP_SPEED
    let distance = 0
    let time = 0
    while (speed > 0.02 && time < 5) {
      speed = stepSpeed(speed, 0, dt)
      distance += speed * dt
      time += dt
    }
    expect(time).toBeGreaterThan(0.5)
    expect(distance).toBeGreaterThan(1.4)
    expect(distance).toBeLessThan(4)
    const strides = distance / strideLengthFor(PLAYER_TOP_SPEED)
    expect(strides).toBeGreaterThan(0.8)
    console.log(
      `sprint to a stop: ${time.toFixed(2)} s, ${distance.toFixed(2)} m, ${strides.toFixed(1)} steps`,
    )
  })

  it('steps round a turn on the spot instead of pivoting like a turret', () => {
    // The feet have to come up. A body that turns on planted feet drags them:
    // measured at 0.43 m of skate through a twelve-radian spin before turning
    // started costing steps.
    const spinning = simulateGait({
      speedAt: () => 0,
      yawAt: (t) => t * 2,
      seconds: 6,
      warmup: 0.5,
    })
    const plants = spinning.reduce((n, s) => n + s.plants.length, 0)
    const turnedRadians = 2 * (6 - 0.5)
    expect(plants).toBeGreaterThan(6)
    // And not so many that it reads as a panic: one step per 20 degrees is
    // already brisk.
    expect(plants).toBeLessThan(turnedRadians / 0.25)
    console.log(
      `spin on the spot: ${plants} steps for ${turnedRadians.toFixed(1)} rad ` +
        `(${(turnedRadians / plants).toFixed(2)} rad per step)`,
    )
  })

  it('stands still on still feet', () => {
    // The opposite failure: a body that shuffles forever because the settle
    // never converges. After the budget is spent the feet must stop.
    const samples = simulateGait({ speedAt: () => 0, seconds: 6, warmup: 4 })
    const plants = samples.reduce((n, s) => n + s.plants.length, 0)
    expect(plants).toBe(0)
    expect(measurePinSlip(samples).worst).toBeLessThan(1e-6)
  })

  it('starts from a stand without teleporting a foot', () => {
    // resetGaitRig deliberately keeps the pins where they are. An earlier
    // version restarted the cycle at the passing position, which moved a
    // planted foot a quarter of a metre in one frame.
    const animator = createAnimator('idle')
    const dt = 1 / 60
    for (let i = 0; i < 120; i += 1) updateAnimator(animator, 'idle', 0, dt, i * dt, undefined, 0)
    const before = { ...animator.gait.right }
    updateAnimator(animator, 'walk', WALK_SPEED, dt, 2, undefined, 0)
    const after = animator.gait.right
    const moved = Math.hypot(after.ankleX - before.ankleX, after.ankleZ - before.ankleZ)
    expect(moved).toBeLessThan(0.05)
  })
})

/* ===================================================================== *
 * 9. Nothing non-finite, ever
 * ===================================================================== */

describe('numeric safety', () => {
  it('survives absurd inputs without emitting a NaN', () => {
    const rig = createGaitRig(0)
    const pose = createPose()
    const inputs = [0, -3, 1e-9, 40, -40, SPRINT_SPEED]
    const steps = [1 / 240, 1 / 60, 0.25, 1]
    let frame = 0
    for (const speed of inputs) {
      for (const dt of steps) {
        for (let i = 0; i < 40; i += 1) {
          frame += 1
          updateGaitRig(rig, speed, dt, Math.sin(frame) * 6, frame, -frame)
          evaluatePose('walk', rig, frame * 0.1, pose)
          for (const key of POSE_KEYS) {
            if (!Number.isFinite(pose[key])) {
              throw new Error(`${key} is ${String(pose[key])} at speed ${speed}, dt ${dt}`)
            }
          }
          expect(rig.phase).toBeGreaterThanOrEqual(0)
          expect(rig.phase).toBeLessThan(1)
        }
      }
    }
  })

  it('starts its cycle at the passing position', () => {
    expect(createGaitRig(0).phase).toBe(GAIT_START_PHASE)
  })
})
