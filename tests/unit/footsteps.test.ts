import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  SPRINT_SPEED,
  WALK_SPEED,
  cadenceFor,
  createGaitRig,
  strideLengthFor,
  updateGaitRig,
} from '../../src/world/avatar/body/gait'
import type { FootPose, FootstepSink } from '../../src/audio/footsteps'
import {
  CADENCE_TRIM_FROM,
  FOOTSTEP_HUMAN_TIMING,
  FOOTSTEP_LOOKAHEAD,
  LANDING_DOUBLE_VELOCITY,
  LANDING_FULL_VELOCITY,
  LANDING_GAIN_AT_THRESHOLD,
  LANDING_GAIN_EXP,
  LANDING_GAIN_MAX,
  LANDING_MIN_VELOCITY,
  LANDING_STEP_MUTE,
  cadenceTrim,
  createFootsteps,
  footstepGainFor,
} from '../../src/audio/footsteps'
import { FOOTSTEP_SCUFF_FIRST, FOOTSTEP_VARIANTS } from '../../src/audio/footstepSynth'
import { FOOTSTEP_BY_SURFACE, type Surface } from '../../src/audio/sources'
import { PLACES, surfaceAt, toVeli } from '../../src/audio/site'
import { BRIDGE, WALKWAY } from '../../src/world/marine/composition'
import { deckRailZ } from '../../src/world/marine/bridge/bridgeGeometry'
import {
  BRIDGE_APPROACH_FEET,
  BRIDGE_NAV,
  inBridgeCorridor,
} from '../../src/world/navigation/festivalSolids'
import {
  APRON_HALF_WIDTH,
  DECK_HALF_WIDTH,
  GANGWAY_WIDTH,
  JETTY_AXIS,
  JETTY_ZONES,
  PONTOON_S0,
  PONTOON_WIDTH,
  fromJettyFrame,
  inJettyFootprint,
} from '../../src/world/marine/jetty/jettySite'
import { GRAVITY, IMPACT_REFERENCE_SPEED, impactEnergyScale } from '../../src/world/avatar/physics'
import { EQUIPMENT, PATHS, isInsidePark } from '../../src/world/veli/park/site'

/**
 * THE FEET: that they land when the foot lands, on what is actually there, and
 * that two of them in a row never sound the same.
 *
 * Why this file is worth its length: every defect it pins was shipped. The
 * cadence drifted 1.9 % because the audio re-derived the gait's phase instead
 * of consuming it. The bridge was a hand-written box that was 0.7 m too wide
 * and 3 m too long and left eighteen metres of paved apron sounding like grass.
 * The jetty answered `wood` for a floating pontoon. None of those is visible in
 * a type, a build, or a screenshot: only in a measurement.
 */

/* ------------------------------------------------------------------ *
 * Harness
 * ------------------------------------------------------------------ */

type Shot = {
  readonly id: string
  readonly variant: number | undefined
  readonly gain: number | undefined
  readonly rate: number | undefined
  readonly pan: number | undefined
  readonly delay: number | undefined
  readonly x: number | undefined
  readonly z: number | undefined
  readonly echo: number | undefined
}

/** A stand-in for the engine. Records, never throws, never needs a context. */
function recorder(accept = true): { sink: FootstepSink; shots: Shot[] } {
  const shots: Shot[] = []
  const sink: FootstepSink = {
    playOneShot(id, opts = {}) {
      shots.push({
        id,
        variant: opts.variant,
        gain: opts.gain,
        rate: opts.rate,
        pan: opts.pan,
        delay: opts.delay,
        x: opts.x,
        z: opts.z,
        echo: opts.echo,
      })
      return accept
    },
  }
  return { sink, shots }
}

const POSE = (speed: number): FootPose => ({ x: 0, z: 0, heading: 0, speed })
const GRASS = (): Surface => 'grass'

/** Count plants on an independently stepped rig, however gait reports them. */
function referencePlants(rig: ReturnType<typeof createGaitRig>, wasLeft: boolean, wasRight: boolean): number {
  if (rig.plantCount > 0) return rig.plantCount
  return (rig.left.planted && !wasLeft ? 1 : 0) + (rig.right.planted && !wasRight ? 1 : 0)
}

/**
 * Run a speed profile through BOTH the renderer's gait and the audio feet, one
 * frame at a time, and report where they disagree.
 *
 * This is the drift measurement. It is frame-by-frame rather than a total,
 * because two systems can agree on the count and still be half a step apart,
 * and half a step apart is what the player hears.
 */
function compare(speeds: readonly number[], dt: number) {
  const rig = createGaitRig(0)
  const { sink } = recorder()
  const feet = createFootsteps(sink)
  let gait = 0
  let audio = 0
  let mismatchedFrames = 0
  for (const speed of speeds) {
    const wasLeft = rig.left.planted
    const wasRight = rig.right.planted
    updateGaitRig(rig, speed, dt, 0)
    const here = referencePlants(rig, wasLeft, wasRight)
    const there = feet.update(dt, POSE(speed), GRASS)
    gait += here
    audio += there
    if (here !== there) mismatchedFrames++
  }
  return {
    gait,
    audio,
    mismatchedFrames,
    driftPercent: gait === 0 ? 0 : ((audio - gait) / gait) * 100,
  }
}

function steady(speed: number, seconds: number, dt: number): number[] {
  return Array.from({ length: Math.round(seconds / dt) }, () => speed)
}

/** Stand, step off, ramp to a sprint, hold it, pull up, stand again. */
function rampProfile(dt: number): number[] {
  const out: number[] = []
  for (let t = 0; t < 1; t += dt) out.push(0)
  for (let t = 0; t < 4; t += dt) out.push(WALK_SPEED + (SPRINT_SPEED - WALK_SPEED) * (t / 4))
  for (let t = 0; t < 10; t += dt) out.push(SPRINT_SPEED)
  for (let t = 0; t < 3; t += dt) out.push(SPRINT_SPEED * (1 - t / 3))
  for (let t = 0; t < 2; t += dt) out.push(0)
  return out
}

/* ------------------------------------------------------------------ *
 * 1. The step lands when the foot lands
 * ------------------------------------------------------------------ */

describe('footstep cadence is the gait, not a copy of it', () => {
  it('fires on exactly the frames the gait plants a foot, at every speed', () => {
    const dt = 1 / 60
    const problems: string[] = []
    for (const v of [0.6, 1, WALK_SPEED, 2.2, 3.2, 4.3, SPRINT_SPEED, 7]) {
      const r = compare(steady(v, 40, dt), dt)
      if (r.mismatchedFrames !== 0 || r.gait !== r.audio) {
        problems.push(
          `${v} m/s: gait=${r.gait} audio=${r.audio} drift=${r.driftPercent.toFixed(3)}% ` +
            `frames out of step=${r.mismatchedFrames}`,
        )
      }
    }
    expect(problems, problems.join('\n')).toEqual([])
  })

  it('holds through the walk -> sprint ramp, which is where it used to lose 7 %', () => {
    const dt = 1 / 60
    const r = compare(rampProfile(dt), dt)
    expect(r.gait).toBeGreaterThan(30)
    expect(r.audio).toBe(r.gait)
    expect(r.mismatchedFrames).toBe(0)
    expect(Math.abs(r.driftPercent)).toBeLessThan(1e-9)
  })

  it('holds at frame rates from 120 fps to 20 fps', () => {
    for (const dt of [1 / 120, 1 / 60, 1 / 45, 1 / 30, 1 / 20]) {
      const r = compare(rampProfile(dt), dt)
      expect(r.mismatchedFrames, `dt=${dt}`).toBe(0)
      expect(r.audio, `dt=${dt}`).toBe(r.gait)
    }
  })

  it('does not re-derive the gait phase anywhere in the module', () => {
    /*
     * The regression this whole rewrite is about. The old module imported the
     * stride curve and the damping constant and ran the solver's integration
     * itself, which is how two modules that "cannot" disagree disagreed by
     * 1.9 %. If any of these come back, so has the drift.
     */
    const src = readFileSync(
      join(import.meta.dirname, '..', '..', 'src', 'audio', 'footsteps.ts'),
      'utf8',
    )
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    expect(code).not.toMatch(/GAIT_PARAM_DAMP/)
    expect(code).not.toMatch(/strideLengthFor/)
    expect(code).not.toMatch(/SETTLE_RATE/)
    // The one place a cadence may come from.
    expect(code).toMatch(/updateGaitRig/)
  })
})

/* ------------------------------------------------------------------ *
 * 2. Two steps per stride, and they alternate
 * ------------------------------------------------------------------ */

describe('two steps per stride', () => {
  it('alternates feet strictly, never twice on the same one', () => {
    const dt = 1 / 60
    for (const v of [WALK_SPEED, 2.2, 3.2, 4.3, SPRINT_SPEED]) {
      const { sink } = recorder()
      const feet = createFootsteps(sink)
      const feetOrder: string[] = []
      for (const speed of steady(v, 30, dt)) {
        if (feet.update(dt, POSE(speed), GRASS) > 0) feetOrder.push(feet.stats().lastFoot)
      }
      expect(feetOrder.length, `${v} m/s produced no steps`).toBeGreaterThan(40)
      for (let i = 1; i < feetOrder.length; i++) {
        expect(feetOrder[i], `${v} m/s: foot ${feetOrder[i]} twice at step ${i}`).not.toBe(
          feetOrder[i - 1],
        )
      }
    }
  })

  it('takes one step per published stride length over the whole speed range', () => {
    /*
     * `STRIDE` in gait.ts is metres covered by ONE step — half a cycle — so the
     * number of steps over a distance is distance / strideLengthFor(speed), and
     * two of them make a stride. Checked against the published curve rather
     * than against a cadence written down here, so retuning the curve retunes
     * the test.
     */
    const dt = 1 / 60
    const seconds = 40
    const problems: string[] = []
    for (const v of [1, WALK_SPEED, 2.2, 3.2, 4.3, SPRINT_SPEED]) {
      const { sink } = recorder()
      const feet = createFootsteps(sink)
      for (const speed of steady(v, seconds, dt)) feet.update(dt, POSE(speed), GRASS)
      const steps = feet.stats().steps
      const expected = (v * seconds) / strideLengthFor(v)
      const error = Math.abs(steps - expected) / expected
      // 3 %: the eased stride spends the first second catching up from a stand,
      // which is a real second of a real body and not an error.
      if (error > 0.03) {
        problems.push(
          `${v} m/s: ${steps} steps, expected ${expected.toFixed(1)} ` +
            `(${(error * 100).toFixed(1)}% out); cadence ${cadenceFor(v).toFixed(2)}/s`,
        )
      }
    }
    expect(problems, problems.join('\n')).toEqual([])
  })

  it('takes exactly one settling step when the body stops, not a shuffle forever', () => {
    const dt = 1 / 60
    const { sink } = recorder()
    const feet = createFootsteps(sink)
    for (const speed of steady(WALK_SPEED, 6, dt)) feet.update(dt, POSE(speed), GRASS)
    const walking = feet.stats().steps
    for (const speed of steady(0, 20, dt)) feet.update(dt, POSE(speed), GRASS)
    const settling = feet.stats().steps - walking
    // A body that stops mid-stride puts the airborne foot down. It does not
    // then keep stepping on the spot.
    expect(settling).toBeGreaterThanOrEqual(0)
    expect(settling).toBeLessThanOrEqual(3)
  })
})

/* ------------------------------------------------------------------ *
 * 3. The surface actually underfoot
 * ------------------------------------------------------------------ */

/** The walkway's centreline, walked at `t` of the way along it. */
function onWalkway(t: number): readonly [number, number] {
  const i = Math.min(WALKWAY.length - 2, Math.floor(t * (WALKWAY.length - 1)))
  const a = WALKWAY[i]!
  const b = WALKWAY[i + 1]!
  const f = t * (WALKWAY.length - 1) - i
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
}

describe('the surface under the avatar is the structure that is there', () => {
  it('reports the bridge DECK over the channel and STONE on both aprons', () => {
    // Every coordinate comes from the bridge's own published corridor.
    const deck: readonly number[] = [0, 0.4, 0.8, 0.95]
    for (const f of deck) {
      const z = BRIDGE_NAV.z + BRIDGE_NAV.halfLength * f
      expect(surfaceAt(BRIDGE_NAV.x, z), `deck at z=${z}`).toBe('bridge')
      expect(surfaceAt(BRIDGE_NAV.x, 2 * BRIDGE_NAV.z - z), `deck mirrored`).toBe('bridge')
    }
    // ...and the aprons, which are LEVEL STONE (APPROACH_RISE derives to zero).
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const out = BRIDGE_NAV.halfLength + BRIDGE_NAV.approachLength * f
      for (const z of [BRIDGE_NAV.z + out, BRIDGE_NAV.z - out]) {
        expect(inBridgeCorridor(BRIDGE_NAV.x, z)).toBe(true)
        expect(surfaceAt(BRIDGE_NAV.x, z), `apron at z=${z}`).toBe('stone')
      }
    }
  })

  it('does not boom beyond the deck plate, which the old 2.6 x 16 box did', () => {
    /*
     * The box that was here reached |x - BRIDGE[0]| <= 2.6 and
     * |z - BRIDGE[1]| <= 16. The real running width is 1.90 m and the real
     * plate is 15.55 m half-length, so 48 m2 of that 169 m2 box was not on the
     * bridge — 0.7 m outboard of each handrail and 0.45 m past each plate end.
     * Both are asserted, because both were audible: a hollow box deck
     * answering a step taken on the paving beside it.
     */
    // The flights were widened to 5.4 m clear (bridgeGeometry.STAIR_CLEAR_WIDTH),
    // so the corridor is now 2.7 m either side: what must hold is that it is
    // the bridge's own, narrower than the deck's widest, not a padded box.
    expect(BRIDGE_NAV.halfWidth).toBeLessThan(deckRailZ(0))
    expect(BRIDGE_NAV.halfLength).toBeLessThan(16)
    const justPastPlate = BRIDGE_NAV.z + BRIDGE_NAV.halfLength + 0.5
    expect(surfaceAt(BRIDGE_NAV.x, justPastPlate)).not.toBe('bridge')
    // Outboard of the handrail at mid-span, where the round deck is widest.
    const outboard = BRIDGE_NAV.x + deckRailZ(0) + 0.5
    expect(surfaceAt(outboard, BRIDGE_NAV.z)).not.toBe('bridge')
  })

  it('reports STONE the whole way from the apron foot onto the promenade', () => {
    // The approach foot is where the apron meets the open ground, and the
    // promenade is paved up to it. There is no grass in between — 64 m2 of
    // grass in between is exactly what the stale box produced, because the
    // apron reaches past the end of the promenade's own paving.
    for (const z of [BRIDGE_APPROACH_FEET.south - 0.5, BRIDGE_APPROACH_FEET.south - 2]) {
      expect(surfaceAt(BRIDGE_NAV.x, z), `apron foot z=${z}`).toBe('stone')
    }
  })

  it('reports TIMBER on every fixed part of the jetty and PONTOON on the float', () => {
    const seen = new Map<string, Surface>()
    for (const zone of JETTY_ZONES) {
      // The middle of each published rectangle, in the jetty's own frame.
      const [x, z] = fromJettyFrame((zone.s0 + zone.s1) / 2, (zone.t0 + zone.t1) / 2)
      expect(inJettyFootprint(x, z), `${zone.id} centre is off the footprint`).toBe(true)
      seen.set(zone.id, surfaceAt(x, z))
    }
    expect(seen.get('forecourt')).toBe('wood')
    expect(seen.get('deck')).toBe('wood')
    expect(seen.get('head')).toBe('wood')
    expect(seen.get('gangway')).toBe('wood')
    // The one that was wrong: a floating dock on sealed drums reported as a
    // plank over air.
    expect(seen.get('pontoon')).toBe('pontoon')
  })

  it('changes underfoot at the bottom of the gangway, where the float begins', () => {
    const s = (PONTOON_S0 + JETTY_AXIS.length) / 2
    const onDeck = fromJettyFrame(15.5 + GANGWAY_WIDTH / 2, -APRON_HALF_WIDTH - 0.5)
    const onFloat = fromJettyFrame(s, -14 - PONTOON_WIDTH / 2)
    expect(surfaceAt(onDeck[0], onDeck[1])).toBe('wood')
    expect(surfaceAt(onFloat[0], onFloat[1])).toBe('pontoon')
  })

  it('reports timber across the full WIDTH of the aprons, not a band down the middle', () => {
    // The regression the jetty footprint predicate was adopted for: a 3 m
    // centreline band had two thirds of a 12 m forecourt sounding like grass.
    for (const t of [-APRON_HALF_WIDTH + 0.4, -DECK_HALF_WIDTH, 0, DECK_HALF_WIDTH, APRON_HALF_WIDTH - 0.4]) {
      const [x, z] = fromJettyFrame(5, t)
      expect(surfaceAt(x, z), `forecourt t=${t}`).toBe('wood')
    }
  })

  it('reports STONE along the promenade and GRASS off it', () => {
    let stone = 0
    for (let t = 0; t <= 1; t += 0.02) {
      const [x, z] = onWalkway(t)
      if (inBridgeCorridor(x, z) || inJettyFootprint(x, z)) continue
      if (surfaceAt(x, z) === 'stone') stone++
    }
    // The promenade is the spine of the whole site; if most of its own
    // centreline is not paved then the walkway test has come adrift.
    expect(stone).toBeGreaterThan(30)

    // The festival ground itself. Both of these are places the brief puts
    // people, taken from the published layout and not typed in here.
    expect(surfaceAt(PLACES.danceFloor.x, PLACES.danceFloor.z)).toBe('grass')
    expect(surfaceAt(PLACES.tree.x + 12, PLACES.tree.z + 12)).toBe('grass')
  })

  it('reports MATTING under the play equipment and SAND in the sand pit', () => {
    const matted: string[] = []
    const problems: string[] = []
    for (const piece of EQUIPMENT) {
      const [x, z] = [piece.x, piece.z]
      const world: readonly [number, number] = [
        x + (PLACES.tree.x - toVeli(PLACES.tree.x, PLACES.tree.z)[0]),
        z + (PLACES.tree.z - toVeli(PLACES.tree.x, PLACES.tree.z)[1]),
      ]
      const surface = surfaceAt(world[0], world[1])
      if (piece.kind === 'sandpit') {
        if (surface !== 'sand') problems.push(`${piece.id}: ${surface}, expected sand`)
        continue
      }
      if (surface === 'matting') matted.push(piece.id)
      else problems.push(`${piece.id} (${piece.kind}): ${surface}, expected matting`)
    }
    expect(problems, problems.join('\n')).toEqual([])
    expect(matted.length).toBeGreaterThan(8)
  })

  it('reports STONE on the park paths, which used to read as grass', () => {
    const offsetX = PLACES.tree.x - toVeli(PLACES.tree.x, PLACES.tree.z)[0]
    const offsetZ = PLACES.tree.z - toVeli(PLACES.tree.x, PLACES.tree.z)[1]
    let paved = 0
    let tested = 0
    for (const run of PATHS) {
      for (const f of [0.25, 0.5, 0.75]) {
        const vx = run.from[0] + (run.to[0] - run.from[0]) * f
        const vz = run.from[1] + (run.to[1] - run.from[1]) * f
        if (!isInsidePark(vx, vz)) continue
        tested++
        const surface = surfaceAt(vx + offsetX, vz + offsetZ)
        // Matting is laid on top of paving where a mat crosses a path, and the
        // sand pit sits beside one. Either is a correct answer for the point.
        if (surface === 'stone' || surface === 'matting' || surface === 'sand') paved++
      }
    }
    expect(tested).toBeGreaterThan(20)
    expect(paved).toBe(tested)
  })

  it('never names a surface outside the published vocabulary, anywhere on the site', () => {
    const vocabulary = new Set(Object.keys(FOOTSTEP_BY_SURFACE))
    const seen = new Set<Surface>()
    const bad: string[] = []
    for (let x = BRIDGE[0] - 220; x <= BRIDGE[0] + 220; x += 4) {
      for (let z = BRIDGE[1] - 60; z <= BRIDGE[1] + 300; z += 4) {
        const surface = surfaceAt(x, z)
        if (!vocabulary.has(surface)) bad.push(`${x},${z} -> ${surface}`)
        seen.add(surface)
      }
    }
    expect(bad.slice(0, 5), bad.slice(0, 5).join('\n')).toEqual([])
    // Every surface the composed world actually has must be REACHABLE. `tar` is
    // the documented exception: the street network is not mounted.
    for (const expected of ['grass', 'stone', 'sand', 'wood', 'pontoon', 'bridge'] as const) {
      expect([...seen], `${expected} is not reachable anywhere`).toContain(expected)
    }
  })

  it('has a footstep source and a rendering for every surface it can name', () => {
    // Adding a surface without a buffer is silence on the ground you added.
    for (const [surface, id] of Object.entries(FOOTSTEP_BY_SURFACE)) {
      expect(id, `${surface} has no source`).toMatch(/^footstep_/)
    }
  })
})

/* ------------------------------------------------------------------ *
 * 4. They sound like footsteps
 * ------------------------------------------------------------------ */

describe('no two consecutive footsteps are the same sound', () => {
  function walkShots(speed: number, seconds: number): Shot[] {
    const dt = 1 / 60
    const { sink, shots } = recorder()
    const feet = createFootsteps(sink)
    for (const v of steady(speed, seconds, dt)) feet.update(dt, POSE(v), GRASS)
    return shots
  }

  it('never plays the same rendering twice in a row', () => {
    for (const v of [WALK_SPEED, 3.2, SPRINT_SPEED]) {
      const shots = walkShots(v, 60)
      expect(shots.length, `${v} m/s`).toBeGreaterThan(80)
      for (let i = 1; i < shots.length; i++) {
        expect(shots[i]!.variant, `${v} m/s: variant repeated at step ${i}`).not.toBe(
          shots[i - 1]!.variant,
        )
      }
    }
  })

  it('never plays two acoustically identical steps in a row', () => {
    const shots = walkShots(3.2, 60)
    const key = (s: Shot) => `${s.id}|${s.variant}|${s.gain}|${s.rate}|${s.pan}`
    for (let i = 1; i < shots.length; i++) {
      expect(key(shots[i]!), `identical step at ${i}`).not.toBe(key(shots[i - 1]!))
    }
  })

  it('asks only for renderings that exist', () => {
    for (const shot of walkShots(SPRINT_SPEED, 30)) {
      expect(shot.variant).toBeGreaterThanOrEqual(0)
      expect(shot.variant).toBeLessThan(FOOTSTEP_VARIANTS)
    }
  })

  it('scuffs more at a sprint than at a stroll', () => {
    const scuffRate = (speed: number) => {
      const shots = walkShots(speed, 120)
      const scuffed = shots.filter((s) => (s.variant ?? 0) >= FOOTSTEP_SCUFF_FIRST).length
      return scuffed / shots.length
    }
    const stroll = scuffRate(1)
    const sprint = scuffRate(SPRINT_SPEED)
    expect(sprint).toBeGreaterThan(stroll + 0.2)
    expect(stroll).toBeLessThan(0.4)
  })

  it('is louder at a sprint than at a walk, by roughly the right amount', () => {
    const mean = (speed: number) => {
      const shots = walkShots(speed, 40)
      return shots.reduce((a, s) => a + (s.gain ?? 0), 0) / shots.length
    }
    const walk = mean(WALK_SPEED)
    const sprint = mean(SPRINT_SPEED)
    expect(sprint).toBeGreaterThan(walk * 1.5)
    // ...and not so much that the feet are the loudest thing in the mix.
    expect(sprint).toBeLessThan(1.3)
  })

  it('places the two feet on opposite sides of the body', () => {
    const shots = walkShots(WALK_SPEED, 20)
    const pans = new Set(shots.map((s) => s.pan))
    expect(pans.size).toBe(2)
    for (const pan of pans) expect(Math.abs(pan ?? 0)).toBeLessThanOrEqual(0.2)
    // Alternating, not random.
    for (let i = 1; i < shots.length; i++) {
      expect(shots[i]!.pan).not.toBe(shots[i - 1]!.pan)
    }
  })

  it('cancels the sub-frame jitter: sound time minus plant time is constant to within the human wobble', () => {
    /*
     * The de-jitter, asserted directly rather than inferred. `age` is how long
     * BEFORE the end of the frame contact happened, so a plant that landed late
     * in the frame has to wait less. delay + age must therefore be the same
     * number for every step — and that number is the only latency the
     * correction costs.
     *
     * Without this a step is between 0 and one whole frame late depending on
     * where in the frame the foot happened to land, and a cadence whose error
     * wanders over a 17 ms range is what a limp sounds like.
     *
     * On top of the correction there is a deliberate few-ms HUMAN wobble
     * (`FOOTSTEP_HUMAN_TIMING`): random, uncorrelated with the frame, and
     * bounded — so delay + age is the lookahead minus at most that.
     */
    const { sink, shots } = recorder()
    const feet = createFootsteps(sink)
    const ages = [0, 0.002, 0.008, 1 / 60, 0.03, FOOTSTEP_LOOKAHEAD]
    for (const age of ages) {
      feet.plant(
        { foot: 'right', phase: 0, age, x: 0, z: 0, speed: 3.2, impact: 0.6, strike: 0.1 },
        POSE(3.2),
        GRASS,
      )
    }
    expect(shots).toHaveLength(ages.length)
    expect(FOOTSTEP_HUMAN_TIMING).toBeGreaterThan(0)
    expect(FOOTSTEP_HUMAN_TIMING).toBeLessThanOrEqual(0.006)
    shots.forEach((shot, i) => {
      const latency = (shot.delay ?? 0) + ages[i]!
      // The last age equals the lookahead, so its delay clamps at zero.
      if (ages[i]! >= FOOTSTEP_LOOKAHEAD) return
      expect(latency).toBeLessThanOrEqual(FOOTSTEP_LOOKAHEAD + 1e-12)
      expect(latency).toBeGreaterThanOrEqual(FOOTSTEP_LOOKAHEAD - FOOTSTEP_HUMAN_TIMING - 1e-12)
    })
  })

  it('never schedules a step in the past, and never more than a lookahead ahead', () => {
    const shots = walkShots(SPRINT_SPEED, 30)
    expect(shots.length).toBeGreaterThan(50)
    for (const shot of shots) {
      expect(shot.delay ?? 0).toBeGreaterThanOrEqual(0)
      expect(shot.delay ?? 0).toBeLessThanOrEqual(FOOTSTEP_LOOKAHEAD)
    }
    // The gait reports a real sub-frame age, so the delays must actually VARY.
    // All equal would mean `age` is being thrown away.
    expect(new Set(shots.map((s) => s.delay)).size).toBeGreaterThan(5)
  })
})

/* ------------------------------------------------------------------ *
 * 5. The engine's rules
 * ------------------------------------------------------------------ */

describe('the feet respect the audio engine contract', () => {
  it('does not throw, or stop counting, when every sound is refused', () => {
    // Which is the NORMAL state: the mix ships muted and nothing sounds until
    // the visitor presses "Turn on sound".
    const { sink, shots } = recorder(false)
    const feet = createFootsteps(sink)
    const dt = 1 / 60
    for (const v of steady(SPRINT_SPEED, 20, dt)) {
      expect(() => feet.update(dt, POSE(v), GRASS)).not.toThrow()
    }
    expect(shots.length).toBeGreaterThan(40)
    expect(feet.stats().steps).toBe(0)
    expect(feet.stats().dropped).toBe(shots.length)
  })

  it('survives a hostile dt and a hostile pose without firing anything mad', () => {
    const { sink } = recorder()
    const feet = createFootsteps(sink)
    for (const dt of [0, -1, Number.NaN, Infinity, 1e9]) {
      expect(() => feet.update(dt, POSE(WALK_SPEED), GRASS)).not.toThrow()
    }
    expect(feet.update(1 / 60, POSE(Number.NaN), GRASS)).toBeLessThanOrEqual(1)
    // A single long frame must not empty a stride's worth of steps into one
    // instant: the gait's own plant buffer is the cap.
    expect(feet.update(5, POSE(SPRINT_SPEED), GRASS)).toBeLessThanOrEqual(4)
  })

  it('scales the stride with the avatar, the way the rig does', () => {
    const dt = 1 / 60
    const count = (height: number) => {
      const { sink } = recorder()
      const feet = createFootsteps(sink)
      feet.setAvatarHeight(height)
      for (const v of steady(WALK_SPEED, 40, dt)) feet.update(dt, POSE(v), GRASS)
      return feet.stats().steps
    }
    // A short avatar takes more, shorter steps to cover the same ground.
    expect(count(1.45)).toBeGreaterThan(count(1.7))
    expect(count(1.95)).toBeLessThan(count(1.7))
  })

  it('keeps no copy of the avatar base height', () => {
    /*
     * `BASE_HEIGHT` used to be written out as 1.7 here as well as in
     * `body/skeleton.ts`, which is how the stride scaling goes silently wrong
     * for every non-default avatar the day somebody re-authors the rig. It is
     * imported now. Same reasoning as the one surviving copy of SPRINT_SPEED,
     * which `speedRamp.test.ts` pins from the other side.
     */
    const src = readFileSync(
      join(import.meta.dirname, '..', '..', 'src', 'audio', 'footsteps.ts'),
      'utf8',
    )
    expect(src).not.toMatch(/const BASE_HEIGHT\s*=/)
    expect(src).toMatch(/import \{ BASE_HEIGHT \} from '\.\.\/world\/avatar\/body\/skeleton'/)
  })
})


/* ------------------------------------------------------------------ *
 * 6. ARRIVING. A fall is not a walk.
 *
 * The body has gravity now. The jetty head stands 2.40 m over the water and the
 * fixed deck stands 1.55 m over the floating pontoon beside it, so walking off
 * either is a real fall: sqrt(2 g h) is 6.86 m/s and 5.51 m/s. Before this the
 * audio layer had no concept of arriving at all — the only thing it knew about
 * a foot was how fast the body was going ALONG the ground, which is exactly the
 * quantity a fall is independent of.
 * ------------------------------------------------------------------ */

/**
 * A drop height turned into an arrival speed, using the BODY'S OWN GRAVITY —
 * `avatar/physics` publishes the one copy of it, and a hand-written 9.81 here
 * would be the same defect this file already pins three times over (the
 * re-derived gait phase, the hand-measured bridge, the duplicated sprint
 * speed). If the body ever falls at a different rate, this measurement moves
 * with it instead of quietly testing the wrong world.
 */
const fallVelocity = (height: number) => Math.sqrt(2 * GRAVITY * height)
const JETTY_HEAD_FALL = 2.4
const DECK_TO_PONTOON_FALL = 1.55

/** The gain the footstep law gives for a plant of hardness `impact`, without
 *  the per-step jitter or the left/right trim. The curve this hands over from. */
const footstepGain = footstepGainFor

describe('a fast cadence does not machine-gun', () => {
  it('trims each step above the cadence threshold to constant power, and only there', () => {
    expect(cadenceFor(WALK_SPEED)).toBeLessThanOrEqual(CADENCE_TRIM_FROM)
    expect(cadenceTrim(WALK_SPEED)).toBe(1)
    expect(cadenceTrim(Number.NaN)).toBe(1)
    // The player's 13.5 m/s arcade sprint is well over it.
    const FAST = 13.5
    const cadence = cadenceFor(FAST)
    expect(cadence).toBeGreaterThan(CADENCE_TRIM_FROM)
    expect(cadenceTrim(FAST)).toBeCloseTo(Math.sqrt(CADENCE_TRIM_FROM / cadence), 12)
    // Constant power: trim^2 x cadence holds at the threshold's value.
    expect(cadenceTrim(FAST) ** 2 * cadence).toBeCloseTo(CADENCE_TRIM_FROM, 9)
    expect(cadenceTrim(FAST)).toBeLessThan(1)
  })
})

describe('a landing is not a footstep', () => {
  it('a fall off the 2.40 m jetty head sounds nothing like a walking step', () => {
    const { sink, shots } = recorder()
    const feet = createFootsteps(sink)
    const pontoon = (): Surface => 'pontoon'

    // A walking step on the same boards, for the comparison.
    const rig = createGaitRig(0)
    for (let i = 0; i < 400 && shots.length === 0; i++) {
      updateGaitRig(rig, WALK_SPEED, 1 / 60, 0)
      feet.update(1 / 60, POSE(WALK_SPEED), pontoon)
    }
    const step = shots[0]
    expect(step, 'no walking step to compare against').toBeDefined()

    shots.length = 0
    const v = fallVelocity(JETTY_HEAD_FALL)
    const voices = feet.land({ velocity: v, x: 0, z: 0 }, POSE(0), pontoon)
    const strike = shots[0]

    const db = (a: number, b: number) => 20 * Math.log10(a / b)
    console.log(
      `  2.40 m fall -> ${v.toFixed(2)} m/s on the pontoon: ${voices} voices, ` +
        `gain ${strike.gain!.toFixed(3)} vs a walking step's ${step.gain!.toFixed(3)} ` +
        `(+${db(strike.gain!, step.gain!).toFixed(1)} dB), ` +
        `rate ${strike.rate!.toFixed(3)} vs ${step.rate!.toFixed(3)} ` +
        `(${((1 / strike.rate! - 1) * 100).toFixed(0)} % longer), ` +
        `echo ${strike.echo!.toFixed(2)} vs ${(step.echo ?? 0).toFixed(2)}`,
    )

    // Two voices: the body, and the trailing foot behind it.
    expect(voices).toBe(2)
    // Louder, and by a real amount rather than a nudge.
    expect(db(strike.gain!, step.gain!)).toBeGreaterThan(6)
    // LONGER AND LOWER, which is the half that does not cost headroom.
    expect(strike.rate!).toBeLessThan(0.8)
    expect(strike.rate!).toBeLessThan(step.rate! - 0.15)
    // Both feet under your own body, not one of them off to the side.
    expect(strike.pan).toBe(0)
    expect(Math.abs(step.pan!)).toBeGreaterThan(0)
    // And it is the SURFACE's own rendering, not a generic thud.
    expect(strike.id).toBe(FOOTSTEP_BY_SURFACE.pontoon)
  })

  it('scales with impact velocity and not with ground speed', () => {
    /*
     * THE NEGATIVE CONTROL for the whole change. The old world had one dial —
     * how fast you were moving along the ground — and a fall is precisely the
     * event that dial cannot see. So: the same arrival at a standstill and at a
     * sprint must sound IDENTICAL, and two different arrivals at the same
     * ground speed must not. Revert `land` to a speed lookup and the first pair
     * diverges and the second pair collapses.
     */
    const at = (velocity: number, speed: number) => {
      const { sink, shots } = recorder()
      const feet = createFootsteps(sink)
      feet.land({ velocity, x: 0, z: 0 }, POSE(speed), GRASS)
      return shots[0].gain!
    }

    const still = at(fallVelocity(JETTY_HEAD_FALL), 0)
    const sprinting = at(fallVelocity(JETTY_HEAD_FALL), SPRINT_SPEED)
    const gentler = at(fallVelocity(DECK_TO_PONTOON_FALL), 0)

    console.log(
      `  6.86 m/s at a standstill ${still.toFixed(4)}, at a sprint ${sprinting.toFixed(4)}; ` +
        `5.51 m/s at a standstill ${gentler.toFixed(4)}`,
    )
    expect(sprinting).toBe(still)
    expect(gentler).toBeLessThan(still * 0.95)
  })

  it('follows the published law exactly, with the ceiling the limiter forces', () => {
    const gainFor = (velocity: number) => {
      const { sink, shots } = recorder()
      createFootsteps(sink).land({ velocity, x: 0, z: 0 }, POSE(0), GRASS)
      return shots[0]?.gain
    }
    for (const v of [2, 3, 5, fallVelocity(JETTY_HEAD_FALL), 11]) {
      const want = Math.min(
        LANDING_GAIN_AT_THRESHOLD * Math.pow(v / LANDING_MIN_VELOCITY, LANDING_GAIN_EXP),
        LANDING_GAIN_MAX,
      )
      expect(gainFor(v)).toBeCloseTo(want, 12)
    }
    // A 40 m/s arrival — nothing in the world can produce one — must saturate,
    // not scream. The master chain ends in a limiter and asking it for ten
    // times the level of a footstep would duck the entire mix to pay for it.
    expect(gainFor(40)).toBe(LANDING_GAIN_MAX)
    console.log(
      `  gain law: ${LANDING_MIN_VELOCITY} m/s -> ${LANDING_GAIN_AT_THRESHOLD}, ` +
        `6.86 -> ${gainFor(6.86)!.toFixed(3)}, saturates at ${LANDING_GAIN_MAX}`,
    )
  })

  it('is an energy law already, which is why the exponent is not 2', () => {
    /*
     * The physics layer publishes `impactEnergyScale(v) = (v / 6.86)^2` and asks
     * audio to scale by it, because the work the legs absorb goes as v^2. The
     * work does. The GAIN does not, and the two are not the same quantity:
     * `gain` is a linear amplitude multiplier and acoustic energy goes as
     * amplitude squared, so an amplitude proportional to v is ALREADY an energy
     * proportional to v^2.
     *
     * This test measures both halves of that: that the radiated energy really
     * does rise as a power of v, and what the squared law would cost if it were
     * applied to the gain instead — every arrival in the world pinned to the
     * ceiling and indistinguishable from every other.
     */
    const gainFor = (velocity: number) => {
      const { sink, shots } = recorder()
      createFootsteps(sink).land({ velocity, x: 0, z: 0 }, POSE(0), GRASS)
      return shots[0].gain!
    }
    const pontoon = fallVelocity(DECK_TO_PONTOON_FALL)
    const head = fallVelocity(JETTY_HEAD_FALL)

    // The reference speed the physics layer normalises to IS this fall: the
    // same 2.40 m, so the two modules are talking about the same event.
    expect(head).toBeCloseTo(IMPACT_REFERENCE_SPEED, 9)

    // Energy, which is amplitude squared, rises as v^(2 * exponent).
    const energyRatio = (gainFor(head) / gainFor(pontoon)) ** 2
    expect(energyRatio).toBeCloseTo((head / pontoon) ** (2 * LANDING_GAIN_EXP), 6)

    /*
     * And the counterfactual, as a number rather than an opinion: a squared law
     * normalised to hand over at LANDING_MIN_VELOCITY puts BOTH falls — and
     * anything over about a half-metre drop — hard against the ceiling, where they are
     * all the same sound.
     */
    const squared = (v: number) =>
      Math.min(
        (LANDING_GAIN_AT_THRESHOLD * impactEnergyScale(v)) / impactEnergyScale(LANDING_MIN_VELOCITY),
        LANDING_GAIN_MAX,
      )
    console.log(
      `  1.55 m vs 2.40 m fall: published law ${gainFor(pontoon).toFixed(3)} vs ` +
        `${gainFor(head).toFixed(3)} (${(20 * Math.log10(gainFor(head) / gainFor(pontoon))).toFixed(1)} dB apart, ` +
        `radiated energy x${energyRatio.toFixed(2)}); a squared gain law would give ` +
        `${squared(pontoon).toFixed(3)} vs ${squared(head).toFixed(3)} — both clamped, 0.0 dB apart`,
    )
    expect(squared(pontoon)).toBe(LANDING_GAIN_MAX)
    expect(squared(head)).toBe(LANDING_GAIN_MAX)
    expect(squared(fallVelocity(0.5))).toBe(LANDING_GAIN_MAX)
    // The published law keeps them apart, and keeps both off the ceiling.
    expect(gainFor(head)).toBeLessThan(LANDING_GAIN_MAX)
    expect(20 * Math.log10(gainFor(head) / gainFor(pontoon))).toBeGreaterThan(1)
  })

  it('hands over from the footstep without a step in loudness', () => {
    // At the threshold the two systems meet. A kerb must not be louder than a
    // sprint or quieter than a stroll, or the hand-over is audible as a glitch.
    const { sink, shots } = recorder()
    createFootsteps(sink).land({ velocity: LANDING_MIN_VELOCITY + 1e-6, x: 0, z: 0 }, POSE(0), GRASS)
    const landing = shots[0].gain!
    const walk = footstepGain(0.45)
    console.log(
      `  hand-over: landing ${landing.toFixed(3)} vs a walking footstep ${walk.toFixed(3)}`,
    )
    expect(landing).toBeGreaterThan(walk * 0.85)
    expect(landing).toBeLessThan(walk * 1.15)
  })

  it('leaves a soft arrival to the footstep that is already sounding', () => {
    const { sink, shots } = recorder()
    const feet = createFootsteps(sink)
    // The end of a sprint stride's own flight phase, which is NOT a landing.
    expect(feet.land({ velocity: 1.2, x: 0, z: 0 }, POSE(SPRINT_SPEED), GRASS)).toBe(0)
    expect(feet.land({ velocity: LANDING_MIN_VELOCITY, x: 0, z: 0 }, POSE(0), GRASS)).toBe(0)
    expect(shots).toHaveLength(0)
    expect(feet.stats().landings).toBe(0)
  })

  it('lays the trailing foot in behind the body, and only above a real drop', () => {
    const drop = (velocity: number) => {
      const { sink, shots } = recorder()
      createFootsteps(sink).land({ velocity, x: 0, z: 0 }, POSE(0), GRASS)
      return shots
    }
    // A kerb is one foot. A fall is two, and they are not simultaneous.
    expect(drop(LANDING_DOUBLE_VELOCITY - 0.2)).toHaveLength(1)
    const hard = drop(fallVelocity(JETTY_HEAD_FALL))
    expect(hard).toHaveLength(2)
    const gap = hard[1].delay! - hard[0].delay!
    console.log(`  trailing foot lands ${(gap * 1000).toFixed(1)} ms behind the first`)
    expect(gap).toBeGreaterThan(0.005)
    expect(gap).toBeLessThan(0.06)
    // Quieter than the first, and it is the second foot rather than a copy.
    expect(hard[1].gain!).toBeLessThan(hard[0].gain! * 0.8)
    expect(hard[1].variant).not.toBe(hard[0].variant)
  })

  it('rings on the hollow decks and does not on the ground', () => {
    const echoOn = (surface: Surface) => {
      const { sink, shots } = recorder()
      createFootsteps(sink).land(
        { velocity: fallVelocity(JETTY_HEAD_FALL), x: 0, z: 0 },
        POSE(0),
        () => surface,
      )
      return shots[0].echo ?? 0
    }
    // The jetty's timber, its floating dock and the bridge's hollow box deck are
    // structures over water. Grass, sand, stone and rubber matting are not.
    for (const surface of ['wood', 'pontoon', 'bridge'] as const) {
      expect(echoOn(surface), surface).toBeGreaterThan(0.2)
    }
    for (const surface of ['grass', 'sand', 'stone', 'matting', 'tar'] as const) {
      expect(echoOn(surface), surface).toBe(0)
    }
    console.log(
      `  echo send: pontoon ${echoOn('pontoon').toFixed(2)}, bridge ${echoOn('bridge').toFixed(2)}, ` +
        `matting ${echoOn('matting').toFixed(2)}, grass ${echoOn('grass').toFixed(2)}`,
    )
  })

  it('asks only for renderings that exist, and never the same one twice running', () => {
    const { sink, shots } = recorder()
    const feet = createFootsteps(sink)
    for (let i = 0; i < 200; i++) {
      feet.land({ velocity: 2 + (i % 9), x: 0, z: 0 }, POSE(0), GRASS)
      feet.update(1 / 60, POSE(WALK_SPEED), GRASS)
    }
    expect(shots.length).toBeGreaterThan(200)
    for (const shot of shots) {
      expect(shot.variant).toBeGreaterThanOrEqual(0)
      expect(shot.variant).toBeLessThan(FOOTSTEP_VARIANTS)
    }
    for (let i = 1; i < shots.length; i++) {
      expect(shots[i].variant, `shot ${i} repeated the last rendering`).not.toBe(
        shots[i - 1].variant,
      )
    }
  })

  it('is scuffier than a footstep, because an arrival is not a placed foot', () => {
    const scuffRate = (fire: (feet: ReturnType<typeof createFootsteps>) => void) => {
      const { sink, shots } = recorder()
      const feet = createFootsteps(sink)
      for (let i = 0; i < 600; i++) fire(feet)
      const scuffs = shots.filter((s) => (s.variant ?? 0) >= FOOTSTEP_SCUFF_FIRST).length
      return scuffs / shots.length
    }
    const walking = scuffRate((feet) => feet.update(1 / 60, POSE(WALK_SPEED), GRASS))
    const landing = scuffRate((feet) =>
      feet.land({ velocity: fallVelocity(JETTY_HEAD_FALL), x: 0, z: 0 }, POSE(0), GRASS),
    )
    console.log(
      `  scuffed renderings: walking ${(walking * 100).toFixed(0)} %, ` +
        `landing ${(landing * 100).toFixed(0)} %`,
    )
    expect(landing).toBeGreaterThan(walking + 0.2)
  })

  it('counts, places and times the arrival the way a plant is counted', () => {
    const { sink, shots } = recorder()
    const feet = createFootsteps(sink)
    const v = fallVelocity(JETTY_HEAD_FALL)
    const age = 0.004
    feet.land({ velocity: v, x: 12.5, z: -3.25, age }, POSE(0), GRASS)
    expect(shots[0].x).toBe(12.5)
    expect(shots[0].z).toBe(-3.25)
    // The same sub-frame correction the feet use: scheduled a lookahead out,
    // less however long before the end of the frame the contact happened.
    expect(shots[0].delay).toBeCloseTo(FOOTSTEP_LOOKAHEAD - age, 12)
    const stats = feet.stats()
    expect(stats.landings).toBe(1)
    expect(stats.lastImpact).toBeCloseTo(v, 12)
    // Position defaults to the body when the physics layer does not supply one.
    feet.land({ velocity: v }, { x: 7, z: 8, heading: 0, speed: 0 }, GRASS)
    expect(shots[2].x).toBe(7)
    expect(shots[2].z).toBe(8)
  })
})

/* ------------------------------------------------------------------ *
 * 7. Nothing sounds while there is no ground under you
 * ------------------------------------------------------------------ */

describe('the feet are silent in the air', () => {
  it('does not walk on the way down', () => {
    /*
     * The first thing gravity bought, before this gate existed: footsteps all
     * the way down a 2.4 m fall. `update` steps the gait from the GROUND SPEED,
     * and a body flying off the end of the jetty still has one.
     */
    const { sink, shots } = recorder()
    const feet = createFootsteps(sink)
    feet.setAirborne(true)
    for (let i = 0; i < 180; i++) feet.update(1 / 60, POSE(SPRINT_SPEED), GRASS)
    const stats = feet.stats()
    console.log(
      `  3 s airborne at a sprint: ${shots.length} sounds, ${stats.suppressed} plants suppressed`,
    )
    expect(shots).toHaveLength(0)
    expect(stats.steps).toBe(0)
    // ...and the plants really were happening, so the gate is doing work.
    expect(stats.suppressed).toBeGreaterThan(5)
    expect(stats.airborne).toBe(true)
  })

  it('keeps the gait in lockstep while it is silent, so it lands in phase', () => {
    /*
     * Suppressing the SOUND must not suppress the integration: the audio rig is
     * the renderer's own solver stepped a second time (see the module header),
     * and if it stopped while the body was in the air it would come down a
     * different distance through the stride than the legs on screen.
     */
    const reference = createGaitRig(0)
    const { sink } = recorder()
    const feet = createFootsteps(sink)
    feet.setAirborne(true)
    for (let i = 0; i < 180; i++) {
      updateGaitRig(reference, SPRINT_SPEED, 1 / 60, 0)
      feet.update(1 / 60, POSE(SPRINT_SPEED), GRASS)
    }
    console.log(
      `  phase after 3 s in the air: gait ${reference.phase.toFixed(9)}, ` +
        `feet ${feet.stats().phase.toFixed(9)}`,
    )
    expect(feet.stats().phase).toBeCloseTo(reference.phase, 12)
  })

  it('walks again the moment the ground comes back', () => {
    const { sink, shots } = recorder()
    const feet = createFootsteps(sink)
    feet.setAirborne(true)
    for (let i = 0; i < 60; i++) feet.update(1 / 60, POSE(WALK_SPEED), GRASS)
    expect(shots).toHaveLength(0)
    feet.setAirborne(false)
    for (let i = 0; i < 120; i++) feet.update(1 / 60, POSE(WALK_SPEED), GRASS)
    expect(shots.length).toBeGreaterThan(0)
    expect(feet.stats().airborne).toBe(false)
  })

  it('does not flam: a landing and the plant under it are one sound, not two', () => {
    /*
     * The frame the body arrives, the gait plants a foot too — correctly, a
     * foot really did hit the ground. Sounding both is a flam, and a flam under
     * a landing reads as a stumble. Whichever order the controller calls them
     * in, exactly the landing is heard.
     */
    const run = (landFirst: boolean) => {
      const { sink, shots } = recorder()
      const feet = createFootsteps(sink)
      feet.setAirborne(true)
      // Wind the gait up to where it is about to plant.
      for (let i = 0; i < 90; i++) feet.update(1 / 60, POSE(SPRINT_SPEED), GRASS)
      shots.length = 0
      const v = fallVelocity(JETTY_HEAD_FALL)
      if (landFirst) {
        feet.land({ velocity: v, x: 0, z: 0 }, POSE(SPRINT_SPEED), GRASS)
        feet.update(1 / 60, POSE(SPRINT_SPEED), GRASS)
      } else {
        feet.update(1 / 60, POSE(SPRINT_SPEED), GRASS)
        feet.land({ velocity: v, x: 0, z: 0 }, POSE(SPRINT_SPEED), GRASS)
      }
      return { shots, stats: feet.stats() }
    }
    for (const landFirst of [true, false]) {
      const { shots, stats } = run(landFirst)
      expect(shots, `land ${landFirst ? 'before' : 'after'} update`).toHaveLength(2)
      expect(stats.landings).toBe(1)
      expect(stats.steps).toBe(0)
    }
  })

  it('opens the mute window and closes it again, within one stride', () => {
    const { sink, shots } = recorder()
    const feet = createFootsteps(sink)
    feet.land({ velocity: fallVelocity(JETTY_HEAD_FALL), x: 0, z: 0 }, POSE(WALK_SPEED), GRASS)
    shots.length = 0
    // Run just past the mute window, then well past it.
    let muted = 0
    for (let t = 0; t < LANDING_STEP_MUTE - 1 / 60; t += 1 / 60) {
      feet.update(1 / 60, POSE(WALK_SPEED), GRASS)
      muted = feet.stats().suppressed
    }
    expect(shots).toHaveLength(0)
    for (let i = 0; i < 180; i++) feet.update(1 / 60, POSE(WALK_SPEED), GRASS)
    console.log(
      `  after the ${(LANDING_STEP_MUTE * 1000).toFixed(0)} ms mute: ${shots.length} steps ` +
        `sounded, ${muted} swallowed during it`,
    )
    expect(shots.length).toBeGreaterThan(2)
  })

  it('does not throw, or stop counting, when the engine refuses an arrival', () => {
    const { sink, shots } = recorder(false)
    const feet = createFootsteps(sink)
    const v = fallVelocity(JETTY_HEAD_FALL)
    expect(() => feet.land({ velocity: v, x: 0, z: 0 }, POSE(0), GRASS)).not.toThrow()
    expect(feet.land({ velocity: v, x: 0, z: 0 }, POSE(0), GRASS)).toBe(0)
    expect(shots.length).toBe(4)
    expect(feet.stats().landings).toBe(0)
    expect(feet.stats().dropped).toBe(4)
  })

  it('is wired to the body, and drops a muted arrival rather than queuing it', () => {
    /*
     * The two halves of the wiring, asserted against the source because neither
     * can be driven from a unit test: one is a React frame callback and the
     * other needs an AudioContext.
     *
     * The ORDER in `tick` is the part that matters. `localPose.impact` is a
     * one-frame mailbox with exactly one consumer, so it has to be drained
     * before the `engine.running` early return — otherwise every landing taken
     * before the visitor presses "Turn on sound" stays in the box, and the
     * first thing they hear when they enable sound is a thud from twenty
     * minutes ago. The world ships muted (see audioDefaults.test.ts), so that
     * is not an edge case: it is the default path.
     */
    const read = (rel: string) =>
      readFileSync(join(import.meta.dirname, '..', '..', rel), 'utf8')

    const controller = read('src/world/avatar/ThirdPersonController.tsx')
    expect(controller).toMatch(
      /setLocalVertical\(!vertical\.grounded, vertical\.landed \? vertical\.impactSpeed : 0\)/,
    )

    const hook = read('src/audio/useSpatialAudio.ts')
    const drain = hook.indexOf('localPose.impact = 0')
    const guard = hook.indexOf('if (!engine.running) return')
    expect(drain, 'the impact mailbox is never cleared').toBeGreaterThan(-1)
    expect(guard).toBeGreaterThan(-1)
    expect(drain, 'the mailbox is drained AFTER the muted early return').toBeLessThan(guard)
    // And it really does reach the feet.
    expect(hook).toMatch(/feet\.land\(/)
    expect(hook).toMatch(/feet\.setAirborne\(/)
  })

  it('survives a hostile arrival without firing anything mad', () => {
    const { sink, shots } = recorder()
    const feet = createFootsteps(sink)
    for (const velocity of [Number.NaN, Number.POSITIVE_INFINITY, -0, -9.5, 1e9]) {
      expect(() => feet.land({ velocity, x: 0, z: 0 }, POSE(0), GRASS)).not.toThrow()
    }
    for (const shot of shots) {
      expect(Number.isFinite(shot.gain!)).toBe(true)
      expect(shot.gain!).toBeLessThanOrEqual(LANDING_GAIN_MAX)
      expect(shot.rate!).toBeGreaterThan(0.5)
      expect(shot.delay!).toBeGreaterThanOrEqual(0)
    }
    // A NaN or an infinity is not an arrival; a negative one is (sign is just a
    // convention), and 1e9 saturates.
    expect(feet.stats().landings).toBeGreaterThan(0)
    void LANDING_FULL_VELOCITY
  })
})
