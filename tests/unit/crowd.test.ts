/**
 * CROWD NUMERIC INVARIANTS
 *
 * Six modules, one question each:
 *
 *   spacing.ts             does the relaxation actually reach its target separation?
 *   gait.ts                does the posing ever emit a number a matrix cannot use?
 *   person.ts              are the bodies human-shaped, and identical for a seed?
 *   steering.ts            does a walker stay on the floor, out of the walls, and
 *                          out of other walkers?
 *   useCrowdSimulation.ts  THE HEADLINE: drive the real simulation and assert that
 *                          nobody is ever standing in the water or inside a
 *                          building, and that the same seed replays exactly.
 *   behaviours.ts          the coordinate-frame regression `diagnoseCrowdPlacement`
 *                          exists for: local coordinates compared against a world
 *                          camera, everybody culled, field silently empty.
 *
 * Everything here is node-only. No DOM, no WebGL, no R3F render.
 *
 * Note on `loadLayout()`: it fetches a Vite `?url` import and cannot run here, so
 * the survey is read off disk and handed to `attach()` directly — which is exactly
 * the non-React entry point `createCrowdSimulation` publishes for this purpose.
 * (`src/world/city/layoutData.ts` imports the same JSON statically, so the
 * promenade keep-out tables are populated here without any injection.)
 *
 * ON `expect()` IN HOT LOOPS: 300 simulation steps over 280 agents with a dozen
 * matchers each is 1,000,000 `expect()` calls, which costs minutes of matcher
 * bookkeeping and reports no more than one line does. The loops below collect
 * failures with `Problems` and assert once, with a count and the first few
 * offenders' coordinates.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'

import { closestPairDistance, relaxSpacing } from '../../src/world/crowd/spacing'
import type { SpacingClamp } from '../../src/world/crowd/spacing'
import {
  createPose,
  isStationary,
  needsBeat,
  poseBody,
  strideFrequency,
  thighSwing,
} from '../../src/world/crowd/gait'
import type { Behaviour as GaitBehaviour, Pose, PoseInput } from '../../src/world/crowd/gait'
import {
  REF,
  REF_HEIGHT,
  createAppearance,
  createBody,
  createPerson,
  forearmColor,
  hipColor,
  pickArchetype,
  shinColor,
  thighColor,
  upperArmColor,
} from '../../src/world/crowd/person'
import type { Archetype, PersonBody } from '../../src/world/crowd/person'
import { createRng } from '../../src/world/layout'
import {
  DEFAULT_STEERING,
  angleDelta,
  createAgentHash,
  createAgentMotion,
  headingOf,
  rebuildAgentHash,
  stepAgent,
} from '../../src/world/navigation/steering'
import type { AgentMotion } from '../../src/world/navigation/steering'
import { buildWalkableField } from '../../src/world/navigation/walkable'
import type { WalkableField } from '../../src/world/navigation/walkable'
import type { FortKochiLayout } from '../../src/world/navigation/layoutSource'
import { BEHAVIOURS, animationFor } from '../../src/world/navigation/crowdFlow'
import type { AnimationHint } from '../../src/world/navigation/crowdFlow'
import { createCrowdSimulation } from '../../src/world/navigation/useCrowdSimulation'
import { clearRouteCache } from '../../src/world/navigation/routing'
import {
  DEFAULT_CENTER,
  createCrowd,
  crowdBounds,
  diagnoseCrowdPlacement,
  effectiveBehaviour,
  stepCrowd,
} from '../../src/world/crowd/behaviours'
import type { Agent, CrowdWorld } from '../../src/world/crowd/behaviours'
import {
  insideBuilding,
  insideWater,
  promenadeSpotIsClear,
  resetPromenadeCache,
} from '../../src/world/crowd/promenade'
import { standingSurfaceY } from '../../src/world/crowd/sites'
import { TREE as COMPOSED_TREE } from '../../src/world/marine/composition'
import { clearCrowdPlayer } from '../../src/world/crowd/player'
import { expectAllFinite, expectIdentical, seededRng } from '../helpers/numeric'

/* -------------------------------------------------------------------------- */
/* Fixtures and helpers                                                         */
/* -------------------------------------------------------------------------- */

/** Collects loop failures so a million-iteration scan costs one assertion. */
class Problems {
  private readonly samples: string[] = []
  private total = 0

  /** `message` is a thunk: nothing is formatted on the passing path. */
  check(ok: boolean, message: () => string): void {
    if (ok) return
    this.total += 1
    if (this.samples.length < 8) this.samples.push(message())
  }

  finite(value: number, message: () => string): void {
    this.check(Number.isFinite(value), message)
  }

  get count(): number {
    return this.total
  }

  /** Throws with the count and the first few offenders, or returns. */
  report(label: string): void {
    if (this.total === 0) return
    throw new Error(
      `${label}: ${this.total} failure(s). First ${this.samples.length}:\n  ` +
        this.samples.join('\n  '),
    )
  }
}

/** Resolved against this file, not the shell's cwd. */
const LAYOUT_PATH = fileURLToPath(new URL('../../data/marine-drive-layout.json', import.meta.url))

let survey: FortKochiLayout

beforeAll(() => {
  survey = JSON.parse(readFileSync(LAYOUT_PATH, 'utf8')) as FortKochiLayout
})

/**
 * A single 8 m footway from (0,0) to (40,0), rastered at 1 m.
 *
 * Measured on this fixture: the walkable band is z -4..4 with 4 m of clearance
 * down the spine, x -4..41. Eight metres rather than the four a footway normally
 * gets because `wallClearance + radius` is ~1 m from EACH side: in a 4 m corridor
 * the two wall pushes cancel and the test measures nothing about wall avoidance.
 */
const corridorLayout: FortKochiLayout = {
  meta: {},
  landmarks: [],
  roads: [{ osm: 1, kind: 'footway', width: 8, points: [[0, 0], [40, 0]] }],
  buildings: [],
  areas: [],
  coastline: [],
  water: [],
  pois: [],
}

let corridorField: WalkableField | null = null

/** `buildWalkableField`, never `getWalkableField` — the memo Map has no reset. */
function corridor(): WalkableField {
  if (!corridorField) {
    corridorField = buildWalkableField(corridorLayout, {
      minX: -10,
      maxX: 50,
      minZ: -12,
      maxZ: 12,
      cell: 1,
      minIslandCells: 1,
    })
  }
  return corridorField
}

const MOTION_FLOATS = [
  'x',
  'z',
  'vx',
  'vz',
  'yaw',
  'speed',
  'prefSpeed',
  'radius',
  'goalX',
  'goalZ',
  'faceX',
  'faceZ',
  'density',
] as const satisfies readonly (keyof AgentMotion)[]

/** Every float lane of the motion block, reported by name and index. */
function expectMotionFinite(motion: AgentMotion, label: string): void {
  for (const key of MOTION_FLOATS) {
    expectAllFinite(motion[key], `${label}.${key}`)
  }
}

/* -------------------------------------------------------------------------- */
/* 1. spacing.ts                                                                */
/* -------------------------------------------------------------------------- */

const noopClamp: SpacingClamp = (_index, x, z, out) => {
  out[0] = x
  out[1] = z
}

/**
 * `relaxSpacing` stops as soon as the WORST remaining deficit is <= 1e-4 (its
 * own convergence test), so the guarantee it offers is `minSep - 1e-4`, not
 * `minSep`. Measured on the cases below: 0.499958 against a 0.5 m target, i.e.
 * 42 µm short. That is the early exit working, not a defect — asserting an exact
 * `>= minSep` would be asserting something the module never claims.
 */
const CONVERGENCE_SLACK = 1.1e-4

describe('crowd/spacing — minimum separation', () => {
  it.each([
    { n: 400, minSep: 0.5, iterations: 60 },
    { n: 322, minSep: 0.53, iterations: 40 },
    { n: 800, minSep: 0.4, iterations: 80 },
  ])('relaxes $n clumped points to $minSep m apart', ({ n, minSep, iterations }) => {
    const rng = seededRng(99)
    const xs = new Float64Array(n)
    const zs = new Float64Array(n)
    for (let i = 0; i < n; i += 1) {
      xs[i] = rng() * 30
      zs[i] = rng() * 30
    }

    const before = closestPairDistance(xs, zs, n)
    expect(before).toBeLessThan(minSep)

    relaxSpacing(xs, zs, n, minSep, iterations, noopClamp)

    expectAllFinite(xs, `relaxed xs (n=${n})`)
    expectAllFinite(zs, `relaxed zs (n=${n})`)
    expect(closestPairDistance(xs, zs, n)).toBeGreaterThanOrEqual(minSep - CONVERGENCE_SLACK)
  })

  it('separates exactly coincident points on a deterministic axis', () => {
    const n = 24
    const xs = new Float64Array(n).fill(5)
    const zs = new Float64Array(n).fill(5)
    expect(closestPairDistance(xs, zs, n)).toBe(0)

    relaxSpacing(xs, zs, n, 0.5, 200, noopClamp)

    expectAllFinite(xs, 'coincident xs')
    expectAllFinite(zs, 'coincident zs')
    expect(closestPairDistance(xs, zs, n)).toBeGreaterThanOrEqual(0.5 - CONVERGENCE_SLACK)

    // Deterministic: the same start must give the same end, byte for byte.
    const xs2 = new Float64Array(n).fill(5)
    const zs2 = new Float64Array(n).fill(5)
    relaxSpacing(xs2, zs2, n, 0.5, 200, noopClamp)
    expectIdentical(xs, xs2, 'coincident xs replay')
    expectIdentical(zs, zs2, 'coincident zs replay')
  })

  it('keeps every point inside a clamping box', () => {
    const n = 200
    const rng = seededRng(5)
    const xs = new Float64Array(n)
    const zs = new Float64Array(n)
    for (let i = 0; i < n; i += 1) {
      xs[i] = 2 + rng() * 6
      zs[i] = 2 + rng() * 6
    }
    const boxClamp: SpacingClamp = (_index, x, z, out) => {
      out[0] = Math.min(8, Math.max(2, x))
      out[1] = Math.min(8, Math.max(2, z))
    }

    relaxSpacing(xs, zs, n, 0.4, 120, boxClamp)

    const problems = new Problems()
    for (let i = 0; i < n; i += 1) {
      problems.check(
        xs[i] >= 2 && xs[i] <= 8 && zs[i] >= 2 && zs[i] <= 8,
        () => `point ${i} escaped the box at (${xs[i]}, ${zs[i]})`,
      )
    }
    problems.report('clamped relaxation')
    // 200 points at 0.4 m in a 36 m² box is well inside hexagonal saturation
    // (~0.138 m² each), so the constraint is still reachable under the clamp.
    expect(closestPairDistance(xs, zs, n)).toBeGreaterThanOrEqual(0.4 - CONVERGENCE_SLACK)
  })

  it('is a no-op below two points or at a non-positive separation', () => {
    const cases: readonly { n: number; minSep: number }[] = [
      { n: 0, minSep: 0.5 },
      { n: 1, minSep: 0.5 },
      { n: 8, minSep: 0 },
      { n: 8, minSep: -1 },
    ]
    for (const { n, minSep } of cases) {
      const rng = seededRng(13)
      const xs = new Float64Array(8)
      const zs = new Float64Array(8)
      for (let i = 0; i < 8; i += 1) {
        xs[i] = rng()
        zs[i] = rng()
      }
      const xs0 = Float64Array.from(xs)
      const zs0 = Float64Array.from(zs)

      relaxSpacing(xs, zs, n, minSep, 50, noopClamp)

      expectIdentical(xs, xs0, `no-op xs (n=${n}, minSep=${minSep})`)
      expectIdentical(zs, zs0, `no-op zs (n=${n}, minSep=${minSep})`)
    }
  })

  it('closestPairDistance reports the true minimum', () => {
    const xs = Float64Array.from([0, 3, 3.25, 10])
    const zs = Float64Array.from([0, 4, 4, 0])
    expect(closestPairDistance(xs, zs, 4)).toBeCloseTo(0.25, 12)
    expect(closestPairDistance(xs, zs, 2)).toBeCloseTo(5, 12)
    // Fewer than two points: nothing to measure.
    expect(closestPairDistance(xs, zs, 1)).toBe(Infinity)
  })
})

/* -------------------------------------------------------------------------- */
/* 2. gait.ts                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Compile-time exhaustive over `gait.Behaviour`. A record, not a list, so that
 * adding a behaviour to the union breaks this file instead of silently going
 * untested. NOTE this union is NOT `crowdFlow.Behaviour`: it has 13 members
 * including `carried`, `eat` and `sparkler`, which crowdFlow does not publish,
 * and it lacks crowdFlow's `queueing`, `browsing`, `hurrying` and the rest.
 */
const GAIT_BEHAVIOUR_SET: Record<GaitBehaviour, true> = {
  walk: true,
  idle: true,
  watch: true,
  selfie: true,
  filming: true,
  sit: true,
  shoulderRide: true,
  carried: true,
  eat: true,
  bargain: true,
  sparkler: true,
  chat: true,
  dance: true,
}
const GAIT_BEHAVIOURS = Object.keys(GAIT_BEHAVIOUR_SET) as GaitBehaviour[]

/** Walks every field of a Pose, whatever they are, and reports the first bad one. */
function findBadPoseField(pose: Pose, label: string): string | null {
  for (const [key, value] of Object.entries(pose)) {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return `${label}: ${key} = ${String(value)}`
    } else if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        const v: unknown = value[i]
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          return `${label}: ${key}[${i}] = ${String(v)}`
        }
      }
    } else {
      return `${label}: ${key} is neither a number nor a numeric tuple`
    }
  }
  return null
}

describe('crowd/gait — procedural posing', () => {
  it('thighSwing is clamped to its documented band', () => {
    expect(thighSwing(1.35)).toBeCloseTo(0.4365, 10)
    expect(thighSwing(0)).toBeCloseTo(0.18, 10)
    // Below the lower knee of the ramp and above the upper, the clamp holds.
    expect(thighSwing(-5)).toBe(0.16)
    expect(thighSwing(10)).toBe(0.52)

    const problems = new Problems()
    for (let speed = -2; speed <= 6; speed += 0.013) {
      const amp = thighSwing(speed)
      problems.check(
        Number.isFinite(amp) && amp >= 0.16 && amp <= 0.52,
        () => `thighSwing(${speed}) = ${amp}`,
      )
    }
    problems.report('thighSwing band')
  })

  it('reproduces the documented 1.65 m adult cadence', () => {
    // From the module docstring: legLength 0.815 m at 1.35 m/s -> 0.98 cycles/s
    // (118 steps a minute). This is the no-slip condition; if it drifts, feet
    // slide.
    expect(strideFrequency(1.35, 0.815)).toBeCloseTo(0.98, 2)
  })

  it('gives short legs a faster cadence at the same speed', () => {
    // A 1.15 m child's hip-to-ankle on the child canon: (0.49 - 0.045) * 1.15.
    const childLeg = (0.49 - 0.045) * 1.15
    const adultLeg = 0.815
    expect(childLeg).toBeLessThan(adultLeg)
    for (const speed of [0.8, 1.0, 1.2, 1.35]) {
      expect(strideFrequency(speed, childLeg)).toBeGreaterThan(strideFrequency(speed, adultLeg))
    }
    // The docstring's figure for that child, to one decimal place.
    expect(strideFrequency(1.05, childLeg)).toBeCloseTo(1.4, 1)
  })

  it('strideFrequency is zero below the standing threshold', () => {
    expect(strideFrequency(0, 0.8)).toBe(0)
    expect(strideFrequency(0.01, 0.8)).toBe(0)
    expect(strideFrequency(-1, 0.8)).toBe(0)
    expect(strideFrequency(1.35, 0)).toBe(0)
    expect(strideFrequency(1.35, 0.01)).toBe(0)
    expect(strideFrequency(0.011, 0.8)).toBeGreaterThan(0)

    const problems = new Problems()
    for (let speed = 0; speed <= 4; speed += 0.021) {
      for (const leg of [0.3, 0.51, 0.815, 1.0]) {
        const f = strideFrequency(speed, leg)
        problems.check(
          Number.isFinite(f) && f >= 0,
          () => `strideFrequency(${speed}, ${leg}) = ${f}`,
        )
      }
    }
    problems.report('strideFrequency sweep')
  })

  it('poseBody emits only finite joint angles, for every behaviour', () => {
    const pose = createPose()
    expect(findBadPoseField(pose, 'createPose')).toBeNull()
    // A guard on the field count, so a Pose that gains a nested object rather
    // than a scalar or a pair is caught by the "neither" branch above.
    expect(Object.keys(pose).length).toBeGreaterThanOrEqual(19)

    const bodies: PersonBody[] = (['man', 'woman', 'teen', 'child', 'elder'] as const).map(
      (archetype, i) => createBody(createRng(500 + i), archetype),
    )

    const speeds = [0, 0.01, 0.5, 1.35, 3, 50, -1]
    const phases = [0, 0.25, 0.5, 0.999, 1, 1.7, -0.3]
    const problems = new Problems()
    let posed = 0
    for (const body of bodies) {
      for (const behaviour of GAIT_BEHAVIOURS) {
        for (const speed of speeds) {
          for (const phase of phases) {
            for (const extra of [0, 1]) {
              const input: PoseInput = {
                phase,
                speed,
                behaviour,
                seed: 0.3,
                time: extra * 97.3,
                seatHeight: extra * 0.45,
                lookYaw: extra * 0.6,
                lookPitch: -extra * 0.3,
                intensity: extra,
                beatPhase: Math.abs(phase % 1),
                punch: extra,
                drop: extra === 1,
              }
              poseBody(pose, body, input)
              const bad = findBadPoseField(
                pose,
                `${body.archetype}/${behaviour}/speed=${speed}/phase=${phase}/extra=${extra}`,
              )
              problems.check(bad === null, () => bad ?? '')
              posed += 1
            }
          }
        }
      }
    }
    problems.report('poseBody sweep')
    expect(posed).toBe(bodies.length * GAIT_BEHAVIOURS.length * speeds.length * phases.length * 2)
  })

  it('poseBody is a pure function of its input', () => {
    const body = createBody(createRng(31), 'man')
    const a = createPose()
    const b = createPose()
    const input: PoseInput = {
      phase: 0.37,
      speed: 1.2,
      behaviour: 'walk',
      seed: 0.61,
      time: 12.5,
      seatHeight: 0,
      lookYaw: 0.2,
      lookPitch: 0,
      intensity: 0.5,
      beatPhase: 0.4,
      punch: 0.2,
      drop: false,
    }
    // Pose `a` a second time from a dirty state: the result must not depend on
    // what was in `out` before, or distant people re-posed after a gap drift.
    poseBody(a, body, { ...input, behaviour: 'dance', phase: 0.9 })
    poseBody(a, body, input)
    poseBody(b, body, input)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })

  it('classifies which behaviours move and which need the beat', () => {
    const moving = GAIT_BEHAVIOURS.filter((b) => !isStationary(b)).sort()
    expect(moving).toEqual(['shoulderRide', 'walk'])
    expect(GAIT_BEHAVIOURS.filter(needsBeat)).toEqual(['dance'])
  })
})

/* -------------------------------------------------------------------------- */
/* 3. person.ts                                                                 */
/* -------------------------------------------------------------------------- */

const ARCHETYPES: readonly Archetype[] = ['man', 'woman', 'teen', 'child', 'elder']

/** Stature bands straight out of the BUILDS table in person.ts. */
const HEIGHT_BAND: Record<Archetype, readonly [number, number]> = {
  man: [1.6, 1.79],
  woman: [1.47, 1.65],
  teen: [1.42, 1.64],
  child: [0.98, 1.32],
  elder: [1.48, 1.66],
}

const POSITIVE_BODY_FIELDS = [
  'headHeight',
  'chestLength',
  'pelvisLength',
  'shoulderWidth',
  'chestDepth',
  'waistWidth',
  'hipWidth',
  'hipDepth',
  'thighLength',
  'shinLength',
  'upperArmLength',
  'forearmLength',
  'thighScale',
  'shinScale',
  'upperArmScale',
  'forearmScale',
  'girth',
] as const satisfies readonly (keyof PersonBody)[]

describe('crowd/person — body model', () => {
  it('builds physically sane bodies for every archetype', () => {
    const problems = new Problems()
    for (const archetype of ARCHETYPES) {
      const [minHeight, maxHeight] = HEIGHT_BAND[archetype]
      for (let s = 0; s < 120; s += 1) {
        const body = createBody(createRng(1000 + s), archetype)
        const where = `${archetype}#${s}`

        for (const [key, value] of Object.entries(body)) {
          if (typeof value === 'number') {
            problems.finite(value, () => `${where}.${key} = ${String(value)}`)
          }
        }

        problems.check(body.archetype === archetype, () => `${where} archetype`)
        problems.check(
          body.height >= minHeight && body.height <= maxHeight,
          () => `${where} stature ${body.height} outside ${minHeight}..${maxHeight}`,
        )

        // Landmarks must climb the body in order, or the skeleton is inside out.
        problems.check(
          body.ankleY > 0 &&
            body.ankleY < body.kneeY &&
            body.kneeY < body.hipJointY &&
            body.hipJointY < body.waistY &&
            body.waistY < body.shoulderY &&
            body.shoulderY < body.chinY &&
            body.chinY < body.height,
          () =>
            `${where} landmarks out of order: ankle ${body.ankleY} knee ${body.kneeY} ` +
            `hip ${body.hipJointY} waist ${body.waistY} shoulder ${body.shoulderY} ` +
            `chin ${body.chinY} height ${body.height}`,
        )

        // The swing pendulum is hip-to-ankle: shorter than the hip height, and
        // far shorter than the stature. Feeding the hip height in instead is the
        // documented 8 %-too-long-stride bug.
        problems.check(
          Math.abs(body.legLength - (body.thighLength + body.shinLength)) < 1e-12,
          () => `${where} legLength ${body.legLength} != thigh + shin`,
        )
        problems.check(
          body.legLength < body.hipJointY &&
            body.legLength < body.height * 0.55 &&
            body.legLength > body.height * 0.35,
          () => `${where} legLength ${body.legLength} against height ${body.height}`,
        )

        for (const key of POSITIVE_BODY_FIELDS) {
          problems.check(body[key] > 0, () => `${where}.${key} = ${body[key]}`)
        }

        // Shoulders wider than the waist in every build — the silhouette cue
        // the whole module exists for. Chest wide and shallow, not a tube.
        problems.check(
          body.shoulderWidth > body.waistWidth,
          () => `${where} shoulders ${body.shoulderWidth} <= waist ${body.waistWidth}`,
        )
        problems.check(
          body.chestDepth < body.shoulderWidth,
          () => `${where} chest deeper than wide`,
        )

        // Limb geometry is baked once at REF and scaled, so the scale factors
        // must stay near 1 or the pre-baked joint spheres go visibly oval.
        problems.check(
          Math.abs(body.thighScale - body.thighLength / REF.thighLength) < 1e-12 &&
            Math.abs(body.shinScale - body.shinLength / REF.shinLength) < 1e-12,
          () => `${where} limb scale does not match REF`,
        )
        // MEASURED over 3,000 seeds per archetype: adults 0.834..1.053 (worst
        // 0.167 off REF), children 0.529..0.802 (worst 0.472 off). The module
        // docstring's "the scale factors all sit near 1.0" holds for adults and
        // emphatically does not for a 0.98 m child, whose shins are scaled to
        // just over half the reference. Asserted at what the code does.
        const spread = archetype === 'child' ? 0.5 : 0.25
        for (const scale of [
          body.thighScale,
          body.shinScale,
          body.upperArmScale,
          body.forearmScale,
        ]) {
          problems.check(
            Math.abs(scale - 1) < spread,
            () => `${where} limb scale ${scale} is more than ${spread} off REF`,
          )
        }

        problems.check(
          archetype === 'elder' ? body.stoop > 0 : body.stoop === 0,
          () => `${where} stoop ${body.stoop}`,
        )
      }
    }
    problems.report('person bodies')
    expect(REF_HEIGHT).toBe(1.7)
  })

  it('emits colour channels inside 0..1 and a seed matched to the prop hand', () => {
    const problems = new Problems()
    for (const archetype of ARCHETYPES) {
      for (let s = 0; s < 80; s += 1) {
        const person = createPerson(createRng(2000 + s), archetype, { night: 0.8, festive: 0.6 })
        const where = `${archetype}#${s}`
        const colors = [
          person.look.skin,
          person.look.hair,
          person.look.shirt,
          person.look.lower,
          person.look.glasses,
          person.look.propColor,
          thighColor(person.look),
          shinColor(person.look),
          upperArmColor(person.look),
          forearmColor(person.look),
          hipColor(person.look),
        ]
        for (const color of colors) {
          problems.check(
            [color.r, color.g, color.b].every((c) => Number.isFinite(c) && c >= 0 && c <= 1),
            () => `${where} colour out of gamut: ${color.r}, ${color.g}, ${color.b}`,
          )
        }

        problems.check(
          person.seed >= 0 && person.seed <= 1,
          () => `${where} seed ${person.seed}`,
        )
        // gait.ts picks the raised hand from the seed's half, so the halves must
        // agree with propSide or people raise an empty hand.
        problems.check(
          person.look.propSide === 0 ? person.seed < 0.5 : person.seed >= 0.5,
          () => `${where} seed ${person.seed} against propSide ${person.look.propSide}`,
        )

        const skirt = person.look.skirt
        if (skirt) {
          problems.check(
            skirt.length > 0 && skirt.width > 0 && skirt.depth > 0,
            () => `${where} degenerate skirt`,
          )
        }
        problems.check(
          person.look.hairStyle !== 'bald' || !person.look.hasCap,
          () => `${where} wears a cap on a bald head`,
        )
      }
    }
    problems.report('person appearance')
  })

  it('is byte-identical for the same seed', () => {
    for (const archetype of ARCHETYPES) {
      const a = createPerson(createRng(77), archetype, { night: 1, festive: 1 })
      const b = createPerson(createRng(77), archetype, { night: 1, festive: 1 })
      expect(JSON.stringify(a.body)).toBe(JSON.stringify(b.body))
      expect(a.seed).toBe(b.seed)
      expect(a.look.garment).toBe(b.look.garment)
      expect(a.look.hairStyle).toBe(b.look.hairStyle)
      expect(a.look.prop).toBe(b.look.prop)
      expect(a.look.skin.getHex()).toBe(b.look.skin.getHex())
      expect(a.look.lower.getHex()).toBe(b.look.lower.getHex())
      expect(a.look.shirt.getHex()).toBe(b.look.shirt.getHex())
    }

    // The same rng stream must also replay a whole crowd identically.
    const crowdOf = (): string[] => {
      const rng = createRng(4242)
      const out: string[] = []
      for (let i = 0; i < 200; i += 1) {
        const archetype = pickArchetype(rng)
        const body = createBody(rng, archetype)
        const look = createAppearance(rng, body, { night: 0.5, festive: 0.5 })
        out.push(`${archetype}|${body.height}|${look.garment}|${look.lower.getHex()}`)
      }
      return out
    }
    expect(crowdOf()).toEqual(crowdOf())
  })

  it('draws every archetype from pickArchetype', () => {
    const rng = createRng(9)
    const counts = new Map<Archetype, number>()
    for (let i = 0; i < 4000; i += 1) {
      const a = pickArchetype(rng)
      counts.set(a, (counts.get(a) ?? 0) + 1)
    }
    for (const archetype of ARCHETYPES) {
      expect(counts.get(archetype) ?? 0, `no ${archetype} in 4000 draws`).toBeGreaterThan(0)
    }
    // Men are the largest single share (0.33 of the roll) and children a real
    // minority (0.15) — a crowd of all one thing is the failure this catches.
    expect(counts.get('man') ?? 0).toBeGreaterThan(4000 * 0.25)
    expect(counts.get('child') ?? 0).toBeGreaterThan(4000 * 0.08)
  })
})

/* -------------------------------------------------------------------------- */
/* 4. steering.ts                                                               */
/* -------------------------------------------------------------------------- */

describe('navigation/steering — angles', () => {
  it('angleDelta returns the shortest signed turn, within half a revolution', () => {
    expect(angleDelta(0, 0)).toBe(0)
    expect(angleDelta(0, 0.5)).toBeCloseTo(0.5, 12)
    expect(angleDelta(0.5, 0)).toBeCloseTo(-0.5, 12)
    // Across the wrap: 0.1 rad short of a full turn is a 0.1 rad turn back.
    expect(angleDelta(0, Math.PI * 2 - 0.1)).toBeCloseTo(-0.1, 12)
    expect(angleDelta(Math.PI * 2 - 0.1, 0)).toBeCloseTo(0.1, 12)
    // And it does not care how many revolutions are baked into the inputs —
    // which matters, because `motion.yaw` is never normalised and grows.
    expect(angleDelta(-20 * Math.PI + 0.3, 0.9)).toBeCloseTo(0.6, 10)

    const problems = new Problems()
    for (let from = -9; from <= 9; from += 0.37) {
      for (let to = -9; to <= 9; to += 0.23) {
        const d = angleDelta(from, to)
        // NOTE the real range is the CLOSED [-PI, PI]: a difference of exactly
        // -PI is left alone by both branches of the implementation. Asserted as
        // written, not as the half-open interval the doc comment implies.
        problems.check(
          Number.isFinite(d) && Math.abs(d) <= Math.PI + 1e-12,
          () => `angleDelta(${from}, ${to}) = ${d} is outside [-pi, pi]`,
        )
        // It really is the shortest turn: applying it lands on `to`, mod 2pi.
        const landed = Math.abs(((from + d - to) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
        problems.check(
          Math.min(landed, Math.PI * 2 - landed) < 1e-9,
          () => `angleDelta(${from}, ${to}) = ${d} does not land on the target`,
        )
        // Antisymmetric, except at the antipode where both directions are
        // equally short and the sign is a tie the implementation has to break.
        const back = angleDelta(to, from)
        if (Math.abs(Math.abs(d) - Math.PI) < 1e-9) {
          problems.check(
            Math.abs(Math.abs(back) - Math.PI) < 1e-9,
            () => `antipodal pair (${from}, ${to}) is not antipodal both ways`,
          )
        } else {
          problems.check(
            Math.abs(d + back) < 1e-9,
            () => `antisymmetry broken at (${from}, ${to}): ${d} vs ${back}`,
          )
        }
      }
    }
    problems.report('angleDelta sweep')
  })

  it('headingOf follows the +Z-forward convention', () => {
    // yaw 0 faces +Z (south, in this survey frame); forward is (sin yaw, cos yaw).
    expect(headingOf(0, 1)).toBeCloseTo(0, 12)
    expect(headingOf(1, 0)).toBeCloseTo(Math.PI / 2, 12)
    expect(headingOf(0, -1)).toBeCloseTo(Math.PI, 12)
    expect(headingOf(-1, 0)).toBeCloseTo(-Math.PI / 2, 12)
    expect(headingOf(1, 1)).toBeCloseTo(Math.PI / 4, 12)

    // Round trip: the heading of a direction reproduces that direction.
    const problems = new Problems()
    for (let a = -Math.PI; a < Math.PI; a += 0.017) {
      const dx = Math.sin(a)
      const dz = Math.cos(a)
      const yaw = headingOf(dx, dz)
      problems.check(
        Math.abs(Math.sin(yaw) - dx) < 1e-9 && Math.abs(Math.cos(yaw) - dz) < 1e-9,
        () => `headingOf round trip failed at ${a}`,
      )
    }
    problems.report('headingOf round trip')
  })
})

describe('navigation/steering — walking a corridor', () => {
  it('walks one agent 40 m down an 8 m footway without leaving it', () => {
    const field = corridor()
    const motion = createAgentMotion(4)
    const hash = createAgentHash(4, DEFAULT_STEERING.neighbourRadius)
    const indices = Int32Array.from([0])

    motion.x[0] = 2
    motion.z[0] = 0
    motion.goalX[0] = 38
    motion.goalZ[0] = 0
    motion.prefSpeed[0] = 1.35
    motion.radius[0] = 0.24
    motion.active[0] = 1
    motion.goalIsFinal[0] = 1
    motion.yaw[0] = Math.PI / 2

    const startDistance = Math.hypot(motion.goalX[0] - motion.x[0], motion.goalZ[0] - motion.z[0])
    const problems = new Problems()
    let peakSpeed = 0
    let advanced = false

    for (let step = 0; step < 600; step += 1) {
      rebuildAgentHash(hash, motion, indices, 1)
      stepAgent(motion, 0, hash, field, 1 / 15, DEFAULT_STEERING, true)

      expectMotionFinite(motion, `step ${step}`)
      const x = motion.x[0]
      const z = motion.z[0]
      problems.check(
        field.isWalkable(x, z),
        () => `step ${step}: stepped off the floor at (${x.toFixed(2)}, ${z.toFixed(2)})`,
      )
      // `desiredSpeed` is capped at maxSpeed and the velocity only ever blends
      // towards it from rest, so this is a real guarantee on this path.
      problems.check(
        motion.speed[0] >= 0 && motion.speed[0] <= DEFAULT_STEERING.maxSpeed + 1e-4,
        () => `step ${step}: speed ${motion.speed[0]} outside 0..${DEFAULT_STEERING.maxSpeed}`,
      )
      if (motion.speed[0] > peakSpeed) peakSpeed = motion.speed[0]
      if (x > 20) advanced = true
    }
    problems.report('single-agent corridor walk')

    expect(advanced, 'agent never got halfway').toBe(true)
    const endDistance = Math.hypot(motion.goalX[0] - motion.x[0], motion.goalZ[0] - motion.z[0])
    expect(endDistance, `ended ${endDistance.toFixed(2)} m from its goal`).toBeLessThan(
      DEFAULT_STEERING.arriveRadius,
    )
    expect(endDistance).toBeLessThan(startDistance)
    // It walks, it does not jog: prefSpeed is the ceiling here, not maxSpeed.
    expect(peakSpeed).toBeLessThanOrEqual(1.35 + 1e-4)
  })

  it('does not move a pinned agent, but does turn its head', () => {
    const field = corridor()
    const motion = createAgentMotion(1)
    const hash = createAgentHash(1, DEFAULT_STEERING.neighbourRadius)
    const indices = Int32Array.from([0])

    motion.x[0] = 10
    motion.z[0] = 0
    motion.goalX[0] = 38
    motion.goalZ[0] = 0
    motion.faceX[0] = 15
    motion.faceZ[0] = 0
    motion.radius[0] = 0.24
    motion.active[0] = 1
    motion.pinned[0] = 1
    motion.yaw[0] = 0

    const problems = new Problems()
    for (let step = 0; step < 120; step += 1) {
      rebuildAgentHash(hash, motion, indices, 1)
      stepAgent(motion, 0, hash, field, 1 / 15, DEFAULT_STEERING, true)
      problems.check(
        motion.x[0] === 10 &&
          motion.z[0] === 0 &&
          motion.speed[0] === 0 &&
          motion.vx[0] === 0 &&
          motion.vz[0] === 0,
        () => `step ${step}: pinned agent moved to (${motion.x[0]}, ${motion.z[0]})`,
      )
    }
    problems.report('pinned agent')
    // Looking east along the corridor: +x is yaw +pi/2 in the +Z-forward frame.
    expect(motion.yaw[0]).toBeCloseTo(Math.PI / 2, 6)
  })

  it('keeps 40 counter-flowing walkers out of each other', () => {
    const field = corridor()
    const n = 40
    const motion = createAgentMotion(n)
    const hash = createAgentHash(n, DEFAULT_STEERING.neighbourRadius)
    const indices = new Int32Array(n)
    const rng = seededRng(4242)

    // Two non-overlapping lanes walking at each other. Starting them already
    // overlapped would measure the initial condition, not the steering.
    for (let i = 0; i < n; i += 1) {
      indices[i] = i
      const eastbound = i % 2 === 0
      motion.x[i] = eastbound ? 1 + (i >> 1) * 1.4 : 38 - (i >> 1) * 1.4
      motion.z[i] = eastbound ? -1.6 : 1.6
      motion.goalX[i] = eastbound ? 38 : 0
      motion.goalZ[i] = (rng() - 0.5) * 3
      motion.prefSpeed[i] = 1.1 + rng() * 0.5
      motion.radius[i] = 0.22 + rng() * 0.06
      motion.active[i] = 1
      motion.goalIsFinal[i] = 1
      motion.yaw[i] = eastbound ? Math.PI / 2 : -Math.PI / 2
    }

    const problems = new Problems()
    let closestRatio = Infinity
    let closestAt = ''
    for (let step = 0; step < 600; step += 1) {
      rebuildAgentHash(hash, motion, indices, n)
      for (let i = 0; i < n; i += 1) {
        stepAgent(motion, i, hash, field, 1 / 15, DEFAULT_STEERING, true)
      }
      expectMotionFinite(motion, `crowd step ${step}`)

      for (let i = 0; i < n; i += 1) {
        problems.check(
          field.isWalkable(motion.x[i], motion.z[i]),
          () =>
            `step ${step}: agent ${i} off the floor at ` +
            `(${motion.x[i].toFixed(2)}, ${motion.z[i].toFixed(2)})`,
        )
        problems.check(
          motion.speed[i] >= 0 && motion.speed[i] <= DEFAULT_STEERING.maxSpeed + 1e-4,
          () => `step ${step}: agent ${i} speed ${motion.speed[i]}`,
        )
        for (let j = i + 1; j < n; j += 1) {
          const d = Math.hypot(motion.x[j] - motion.x[i], motion.z[j] - motion.z[i])
          const ratio = d / (motion.radius[i] + motion.radius[j])
          if (ratio < closestRatio) {
            closestRatio = ratio
            closestAt = `step ${step}, agents ${i}/${j}, ${d.toFixed(3)} m apart`
          }
        }
      }
    }
    problems.report('counter-flowing walkers')

    // The module promises no explicit minimum, so the invariant asserted is the
    // one that is physically meaningful: two bodies never share space. Measured
    // headroom on this fixture is 1.976x the summed radii, i.e. the separation
    // and head-on-dodge terms keep a clear metre between shoulders throughout;
    // 0.9x is a deliberately loose floor so a tuning change is not a failure.
    expect(closestRatio, `closest approach: ${closestAt}`).toBeGreaterThan(0.9)
  })
})

/* -------------------------------------------------------------------------- */
/* 5. useCrowdSimulation.ts — the headline                                      */
/* -------------------------------------------------------------------------- */

const ANIMATION_HINTS: readonly AnimationHint[] = [
  'walk',
  'idle',
  'watch',
  'sit',
  'eat',
  'bargain',
  'chat',
  'dance',
]

const SURFACES = ['tar', 'sand', 'grass', 'paving']

describe('navigation/useCrowdSimulation — the real simulation', () => {
  it(
    'never puts anybody in the water or inside a building',
    () => {
      const sim = createCrowdSimulation({ maxAgents: 300, seed: 7, hour: 23.5, cores: 1 })
      try {
        sim.attach(survey)
        expect(sim.ready).toBe(true)
        const field = sim.field
        expect(field).not.toBeNull()
        if (!field) return

        // Inside the Marine Drive core, so a real share of the crowd lands in
        // LOD 0/1 and actually runs the neighbour query and the full steering.
        sim.setViewer(40, 60)

        const problems = new Problems()
        const behavioursSeen = new Set<number>()
        let offFloor = 0
        let inWater = 0
        let inBuilding = 0
        let peakActive = 0
        const seen = new Uint8Array(sim.capacity)
        let stamp = 0

        for (let step = 0; step < 300; step += 1) {
          sim.advance(1 / 15)

          const count = sim.activeCount
          problems.check(
            count >= 0 && count <= sim.capacity,
            () => `step ${step}: activeCount ${count} against capacity ${sim.capacity}`,
          )
          if (count > peakActive) peakActive = count

          stamp += 1
          for (let k = 0; k < count; k += 1) {
            const id = sim.activeIds[k]
            problems.check(
              id >= 0 && id < sim.capacity,
              () => `step ${step}: activeIds[${k}] = ${id} is out of range`,
            )
            if (id >= 0 && id < sim.capacity) {
              problems.check(seen[id] !== stamp, () => `step ${step}: id ${id} listed twice`)
              seen[id] = stamp
            }

            const x = sim.x[id]
            const z = sim.z[id]
            const finite =
              Number.isFinite(x) &&
              Number.isFinite(z) &&
              Number.isFinite(sim.yaw[id]) &&
              Number.isFinite(sim.speed[id]) &&
              Number.isFinite(sim.intensity[id])
            problems.check(
              finite,
              () =>
                `step ${step}: agent ${id} non-finite — x=${x} z=${z} yaw=${sim.yaw[id]} ` +
                `speed=${sim.speed[id]} intensity=${sim.intensity[id]}`,
            )
            if (!finite) continue

            // NO AGENT IN WATER AND NO AGENT INSIDE A BUILDING.
            if (!field.isWalkable(x, z)) {
              offFloor += 1
              problems.check(
                false,
                () =>
                  `step ${step}: agent ${id} off the walkable floor at ` +
                  `(${x.toFixed(1)}, ${z.toFixed(1)}), ${BEHAVIOURS[sim.behaviour[id]] ?? '?'}`,
              )
            }
            if (field.isBlocked(x, z)) {
              inWater += 1
              problems.check(
                false,
                () =>
                  `step ${step}: agent ${id} on blocked ground (water or footprint) at ` +
                  `(${x.toFixed(1)}, ${z.toFixed(1)})`,
              )
            }
            const building = field.buildingAt(x, z)
            if (building) {
              inBuilding += 1
              problems.check(
                false,
                () =>
                  `step ${step}: agent ${id} inside ${building.name ?? building.osm} at ` +
                  `(${x.toFixed(1)}, ${z.toFixed(1)})`,
              )
            }

            const code = sim.behaviour[id]
            behavioursSeen.add(code)
            problems.check(
              code < BEHAVIOURS.length,
              () => `step ${step}: behaviour code ${code} is not an index into BEHAVIOURS`,
            )
            problems.check(
              sim.speed[id] >= 0 && sim.speed[id] <= DEFAULT_STEERING.maxSpeed + 1e-4,
              () => `step ${step}: agent ${id} speed ${sim.speed[id]}`,
            )
            problems.check(
              sim.intensity[id] >= 0 && sim.intensity[id] <= 1,
              () => `step ${step}: agent ${id} intensity ${sim.intensity[id]}`,
            )
            problems.check(
              sim.lod[id] <= 3,
              () => `step ${step}: agent ${id} lod ${sim.lod[id]}`,
            )
          }
        }

        problems.report(
          `crowd placement (${offFloor} off-floor, ${inWater} on blocked ground, ` +
            `${inBuilding} inside a building)`,
        )

        // Every behaviour the run produced maps onto a documented animation hint.
        for (const code of behavioursSeen) {
          expect(BEHAVIOURS[code]).toBeTypeOf('string')
          expect(ANIMATION_HINTS, `animationFor(${code})`).toContain(animationFor(code))
        }
        for (let k = 0; k < sim.activeCount; k += 1) {
          expect(SURFACES).toContain(sim.surfaceOf(sim.activeIds[k]))
        }

        expect(peakActive, 'the crowd never populated').toBeGreaterThan(50)
        expect(behavioursSeen.size, 'everybody did the same thing').toBeGreaterThan(1)
        expect(sim.version).toBe(300)
        expect(sim.stats.stepsLastFrame).toBe(1)

        const statFields: readonly (readonly [string, number])[] = [
          ['lastFrameMs', sim.stats.lastFrameMs],
          ['averageMs', sim.stats.averageMs],
          ['fieldBuildMs', sim.stats.fieldBuildMs],
          ['graphBuildMs', sim.stats.graphBuildMs],
          ...sim.stats.lodCounts.map((v, i) => [`lodCounts[${i}]`, v] as const),
        ]
        for (const [label, value] of statFields) {
          expect(Number.isFinite(value), `stats.${label} = ${String(value)}`).toBe(true)
          expect(value, `stats.${label}`).toBeGreaterThanOrEqual(0)
        }
        expect(sim.stats.lodCounts.reduce((a, b) => a + b, 0)).toBe(sim.activeCount)
      } finally {
        sim.dispose()
      }
    },
    120_000,
  )

  it(
    'replays identically from the same seed',
    () => {
      const run = (): { x: Float32Array; z: Float32Array; yaw: Float32Array; count: number } => {
        // The only documented module-global in this path. `promenade` and
        // `player` belong to crowd/behaviours, not to this simulation, but they
        // are reset too so the order tests run in cannot matter.
        clearRouteCache()
        resetPromenadeCache()
        clearCrowdPlayer()
        const sim = createCrowdSimulation({ maxAgents: 200, seed: 1, hour: 23, cores: 1 })
        sim.attach(survey)
        sim.setViewer(40, 60)
        for (let i = 0; i < 150; i += 1) sim.advance(1 / 15)
        const snapshot = {
          x: Float32Array.from(sim.x),
          z: Float32Array.from(sim.z),
          yaw: Float32Array.from(sim.yaw),
          count: sim.activeCount,
        }
        sim.dispose()
        return snapshot
      }

      const first = run()
      const second = run()
      expect(second.count).toBe(first.count)
      expectIdentical(first.x, second.x, 'replay x')
      expectIdentical(first.z, second.z, 'replay z')
      expectIdentical(first.yaw, second.yaw, 'replay yaw')
    },
    120_000,
  )

  it('is inert before attach and after dispose', () => {
    const sim = createCrowdSimulation({ maxAgents: 16, seed: 3, hour: 22, cores: 1 })
    expect(sim.ready).toBe(false)
    expect(sim.field).toBeNull()
    expect(sim.graph).toBeNull()
    expect(sim.flow).toBeNull()
    sim.advance(1 / 15)
    expect(sim.activeCount).toBe(0)
    expect(sim.version).toBe(0)
    expect(sim.surfaceOf(0)).toBe('tar')

    sim.attach(survey)
    sim.setViewer(40, 60)
    sim.advance(1 / 15)
    expect(sim.version).toBe(1)

    sim.dispose()
    const frozen = sim.version
    for (let i = 0; i < 10; i += 1) sim.advance(1 / 15)
    expect(sim.version).toBe(frozen)
  })

  it('treats advance() as a fixed-timestep accumulator', () => {
    const sim = createCrowdSimulation({ maxAgents: 32, seed: 11, hour: 22, cores: 1 })
    try {
      sim.attach(survey)
      sim.setViewer(40, 60)

      // Less than one 15 Hz tick: nothing runs, but the remainder is banked.
      sim.advance(1 / 60)
      expect(sim.stats.stepsLastFrame).toBe(0)
      sim.advance(1 / 60)
      expect(sim.stats.stepsLastFrame).toBe(0)
      sim.advance(1 / 60)
      expect(sim.stats.stepsLastFrame).toBe(0)
      sim.advance(1 / 60)
      expect(sim.stats.stepsLastFrame).toBe(1)

      // A long stall is clamped to three steps, never a cascade.
      sim.advance(10)
      expect(sim.stats.stepsLastFrame).toBe(3)
      sim.advance(10)
      expect(sim.stats.stepsLastFrame).toBe(3)
    } finally {
      sim.dispose()
    }
  })
})

/* -------------------------------------------------------------------------- */
/* 6. behaviours.ts — the coordinate-frame regression                           */
/* -------------------------------------------------------------------------- */

const AGENT_SCALARS = [
  'x',
  'z',
  'groundY',
  'yaw',
  'speed',
  'gaitPhase',
  'seatHeight',
  'lookYaw',
  'lookPitch',
  'intensity',
  'dashRadius',
  'dashRate',
  'slotX',
  'slotZ',
  'baseSlotX',
  'baseSlotZ',
  'baseRestYaw',
  'restYaw',
  'walkSpeed',
  'notice',
  'displaced',
] as const satisfies readonly (keyof Agent)[]

function buildAndStep(centerX: number, centerZ: number, count: number, seed: number): CrowdWorld {
  const world = createCrowd({ count, centerX, centerZ, seed })
  world.density = 1
  world.phase = 1
  for (let i = 0; i < 120; i += 1) stepCrowd(world, 1 / 60)
  return world
}

/**
 * A point inside a surveyed footprint, and one in the backwaters, FOUND by
 * probing the current `data/marine-drive-layout.json` rather than taken from a
 * comment. (The 33 m apartment block that promenade.ts's own docstring places at
 * x 10..54, z -165..-116 is not in this survey at all — see the findings note on
 * `promenadeFlowWindow`.) These exist so that the "nobody is trapped" assertion
 * below cannot pass vacuously.
 *
 * The building point is deliberately 220 m south-west of the walkway: every
 * surveyed footprint in the strip x 70..140, z -85..-10 ALSO reads as water,
 * because the composed `OPEN_WATER` ring from `marine/composition` overlaps
 * them. `insideBuilding` and `insideWater` are not disjoint, so a fixture that
 * needed them to be would be testing the composition, not the predicate.
 */
/** `Scene.tsx`'s WORLD_CENTER: the composed site's rain tree. */
const COMPOSED_CENTER: readonly [number, number] = [COMPOSED_TREE[0], COMPOSED_TREE[1]]

const INSIDE_A_BUILDING = { x: -16, z: -221 }
/**
 * MOVED WITH THE CHANNEL. This used to be (-60, -190), which was inside the
 * channel when the channel was centred on z = -186; the bridge and its water
 * came 28 m down-frame and that point has been dry land ever since, so the
 * vacuity guard was itself vacuous. Now taken from `CHANNEL`'s own span
 * (z -171..-145) at an x well clear of the bridge corridor, so it is water that
 * nothing is built over.
 */
const IN_THE_BACKWATERS = { x: 0, z: -158 }

describe('crowd/behaviours — placement is in WORLD survey metres', () => {
  beforeAll(() => {
    // `promenadePath()` costs 64-170 ms on its first call and memoises; pay it
    // once here rather than inside a timed assertion.
    resetPromenadeCache()
    clearCrowdPlayer()
  })

  it('the keep-out predicates are not vacuous', () => {
    // If `getBuildings()` ever came back empty — which is how the promenade
    // keep-out silently stops working — every assertion in the next test would
    // pass for the wrong reason. This is the guard against that.
    expect(insideBuilding(INSIDE_A_BUILDING.x, INSIDE_A_BUILDING.z)).toBe(true)
    expect(insideWater(INSIDE_A_BUILDING.x, INSIDE_A_BUILDING.z)).toBe(false)
    expect(promenadeSpotIsClear(INSIDE_A_BUILDING.x, INSIDE_A_BUILDING.z)).toBe(false)

    expect(insideWater(IN_THE_BACKWATERS.x, IN_THE_BACKWATERS.z)).toBe(true)
    expect(promenadeSpotIsClear(IN_THE_BACKWATERS.x, IN_THE_BACKWATERS.z)).toBe(false)

    const open = { x: DEFAULT_CENTER[0], z: DEFAULT_CENTER[1] }
    expect(insideBuilding(open.x, open.z)).toBe(false)
    expect(insideWater(open.x, open.z)).toBe(false)
    expect(promenadeSpotIsClear(open.x, open.z)).toBe(true)
  })

  it.each([
    { label: 'the default centre (the rain tree)', dx: 0, dz: 0 },
    { label: 'a centre shifted +50/+50', dx: 50, dz: 50 },
    { label: 'a centre shifted +200/+200', dx: 200, dz: 200 },
    { label: 'a centre shifted -120/+80', dx: -120, dz: 80 },
  ])(
    'places a visible, on-camera, finite crowd at $label',
    ({ dx, dz }) => {
      const centerX = DEFAULT_CENTER[0] + dx
      const centerZ = DEFAULT_CENTER[1] + dz
      const world = buildAndStep(centerX, centerZ, 200, 1)

      const bounds = crowdBounds(world)
      expect(bounds.count, 'nothing visible — density or phase never applied').toBeGreaterThan(0)
      for (const key of ['minX', 'maxX', 'minZ', 'maxZ'] as const) {
        expect(Number.isFinite(bounds[key]), `bounds.${key} = ${bounds[key]}`).toBe(true)
      }
      // The box must contain the centre it was built around: that is precisely
      // the local-vs-world mix-up `diagnoseCrowdPlacement` was written for.
      expect(bounds.minX).toBeLessThanOrEqual(centerX)
      expect(bounds.maxX).toBeGreaterThanOrEqual(centerX)
      expect(bounds.minZ).toBeLessThanOrEqual(centerZ)
      expect(bounds.maxZ).toBeGreaterThanOrEqual(centerZ)

      // THE regression: a camera standing at the centre must be able to see them.
      expect(diagnoseCrowdPlacement(world, { x: centerX, y: 1.7, z: centerZ }, 260)).toBeNull()

      const problems = new Problems()
      for (const agent of world.agents) {
        if (!agent.visible) continue
        for (const key of AGENT_SCALARS) {
          const value = agent[key]
          problems.finite(
            value,
            () => `agent at (${agent.x}, ${agent.z}) has ${key} = ${String(value)}`,
          )
        }
        problems.check(
          agent.gaitPhase >= 0 && agent.gaitPhase <= 1,
          () => `gaitPhase ${agent.gaitPhase} left its cycle`,
        )
        problems.check(agent.speed >= 0, () => `negative speed ${agent.speed}`)
        problems.check(
          agent.intensity >= 0 && agent.intensity <= 1,
          () => `intensity ${agent.intensity} outside 0..1`,
        )
        const behaviour = effectiveBehaviour(agent)
        problems.check(
          GAIT_BEHAVIOURS.includes(behaviour),
          () => `effectiveBehaviour returned ${behaviour}, which gait.ts does not pose`,
        )

        // NOBODY IN A WALL OR IN THE BACKWATERS, at every centre.
        problems.check(
          !insideBuilding(agent.x, agent.z),
          () => `agent inside a building at (${agent.x.toFixed(1)}, ${agent.z.toFixed(1)})`,
        )
        /**
         * NOBODY IN THE WATER — unless they are standing on something.
         *
         * The plan-view test alone was right while the whole crowd stood on
         * flat ground and became wrong when people were put on the bridge and
         * the jetty: both are over water by construction, so `insideWater`
         * calls somebody in the middle of a 26 m span "in the backwaters".
         * `standingSurfaceY` is the crowd's own query and knows the difference.
         *
         * These cases build the crowd at centres hundreds of metres from the
         * composed site, to check the frame arithmetic, so the TERRAIN half of
         * that query cannot be asserted here — there is no ground at the Veli
         * survey frame. The test below does that at the centre the scene ships.
         */
        problems.check(
          !insideWater(agent.x, agent.z) || standingSurfaceY(agent.x, agent.z) !== null,
          () => `agent in the water at (${agent.x.toFixed(1)}, ${agent.z.toFixed(1)})`,
        )
      }
      problems.report(`crowd at centre (${centerX.toFixed(1)}, ${centerZ.toFixed(1)})`)
    },
    60_000,
  )

  /**
   * THE CENTRE THE SCENE ACTUALLY SHIPS, where the whole surface invariant can
   * be asserted: `<Crowd center={WORLD_CENTER} />` with WORLD_CENTER =
   * `composition.TREE`, which is the only centre the composed terrain, water,
   * bridge and jetty exist around.
   *
   * This is the regression guard for two measured defects. ELEVEN people stood
   * in the channel on play-park equipment the bridge's move had flooded, and
   * nobody at all stood on the bridge or the jetty — the two structures a
   * visitor is most likely to walk out onto. See `verify-crowd.mjs`, which runs
   * the same checks over five seeds and two simulated minutes.
   */
  it('stands everybody on a real surface at the composed centre', () => {
    const world = buildAndStep(COMPOSED_CENTER[0], COMPOSED_CENTER[1], 400, 1)
    const problems = new Problems()
    for (const agent of world.agents) {
      const surface = standingSurfaceY(agent.x, agent.z)
      problems.check(
        surface !== null,
        () =>
          `nothing to stand on at (${agent.x.toFixed(1)}, ${agent.z.toFixed(1)})` +
          `${insideWater(agent.x, agent.z) ? ' — in the water' : ' — off the terrain'}`,
      )
      // A carried child's root is their parent's shoulder, not the ground.
      if (surface !== null && agent.rideOf < 0) {
        problems.check(
          Math.abs(surface - agent.groundY) < 1e-6,
          () =>
            `agent at (${agent.x.toFixed(1)}, ${agent.z.toFixed(1)}) stands at ` +
            `${agent.groundY.toFixed(3)} on a surface of ${surface.toFixed(3)}`,
        )
      }
    }
    problems.report('crowd at the composed centre')
  })

  it('keeps the promenade on its surveyed corridor, whatever the centre is', () => {
    // The promenade is the ONE part that does not move with `center`. Two crowds
    // 200 m apart must therefore agree exactly on where the walkway is — if a
    // future change starts translating it, this is what notices.
    const near = buildAndStep(DEFAULT_CENTER[0], DEFAULT_CENTER[1], 200, 1)
    const far = buildAndStep(DEFAULT_CENTER[0] + 200, DEFAULT_CENTER[1] + 200, 200, 1)
    const nearBounds = crowdBounds(near)
    const farBounds = crowdBounds(far)
    // Minimum x/z come from the promenade end, which is fixed in world metres.
    expect(farBounds.minX).toBeCloseTo(nearBounds.minX, 9)
    expect(farBounds.minZ).toBeCloseTo(nearBounds.minZ, 9)
    // Maximum x/z come from the Veli arrangement, which does move.
    expect(farBounds.maxX).toBeCloseTo(nearBounds.maxX + 200, 6)
    expect(farBounds.maxZ).toBeCloseTo(nearBounds.maxZ + 200, 6)
  })

  it('complains when the crowd could not possibly be on screen', () => {
    const world = buildAndStep(DEFAULT_CENTER[0], DEFAULT_CENTER[1], 60, 1)
    // The exact failure the function was written for: a camera that thinks the
    // crowd is at the origin while the crowd is 1.5 km away in survey metres.
    const complaint = diagnoseCrowdPlacement(world, { x: 0, y: 1.7, z: -1200 }, 260)
    expect(complaint).not.toBeNull()
    expect(complaint).toContain('past the 260 m cull')
    expect(complaint).toContain('WORLD survey metres')

    // An empty crowd is its own, different complaint. Note that `density = 0`
    // alone does NOT empty the crowd — measured, four agents stay visible after
    // `applyVisibility` — so the empty case is built by hiding them directly
    // rather than by asserting something about the visibility curve.
    for (const agent of world.agents) agent.visible = false
    expect(crowdBounds(world).count).toBe(0)
    expect(
      diagnoseCrowdPlacement(world, { x: DEFAULT_CENTER[0], y: 1.7, z: DEFAULT_CENTER[1] }, 260),
    ).toContain('no visible agents')
  })

  it('steps the same crowd identically from the same seed', () => {
    const fingerprint = (): string => {
      resetPromenadeCache()
      clearCrowdPlayer()
      const world = buildAndStep(DEFAULT_CENTER[0], DEFAULT_CENTER[1], 120, 5)
      return world.agents
        .map((a) => `${a.visible ? 1 : 0}:${a.x}:${a.z}:${a.yaw}:${a.gaitPhase}`)
        .join('|')
    }
    expect(fingerprint()).toBe(fingerprint())
  })
})
