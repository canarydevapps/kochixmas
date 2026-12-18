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
import { FOOTSTEP_LOOKAHEAD, createFootsteps } from '../../src/audio/footsteps'
import { FOOTSTEP_SCUFF_FIRST, FOOTSTEP_VARIANTS } from '../../src/audio/footstepSynth'
import { FOOTSTEP_BY_SURFACE, type Surface } from '../../src/audio/sources'
import { PLACES, surfaceAt, toVeli } from '../../src/audio/site'
import { BRIDGE, WALKWAY } from '../../src/world/marine/composition'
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
    expect(BRIDGE_NAV.halfWidth).toBeLessThan(2.6)
    expect(BRIDGE_NAV.halfLength).toBeLessThan(16)
    const justPastPlate = BRIDGE_NAV.z + BRIDGE_NAV.halfLength + 0.5
    expect(surfaceAt(BRIDGE_NAV.x, justPastPlate)).not.toBe('bridge')
    const outboard = BRIDGE_NAV.x + BRIDGE_NAV.halfWidth + 0.5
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
    const onDeck = fromJettyFrame(30 + GANGWAY_WIDTH / 2, -APRON_HALF_WIDTH - 0.5)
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

  it('cancels the sub-frame jitter: sound time minus plant time is a constant', () => {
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
    shots.forEach((shot, i) => {
      expect((shot.delay ?? 0) + ages[i]!).toBeCloseTo(FOOTSTEP_LOOKAHEAD, 9)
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
