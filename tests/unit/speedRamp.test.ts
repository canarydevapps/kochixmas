import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MAX_RATE, SPRINT_LEAN, sprintLean } from '../../src/world/people/clipBlend'
import {
  BODY_ACCEL,
  PLAYER_SPEED,
  SPEED_RAMP,
  SPRINT_SPEED,
  holdGain,
  speedForHold,
  stepSpeed,
  terrainPace,
} from '../../src/world/avatar/speed'
import { SPRINT_SPEED as GAIT_SPRINT } from '../../src/world/avatar/body/gait'

// The PLAYER's ramp. `SPRINT_SPEED` (5.4) is the gait's reference sprint and
// is only checked for having one definition; the player runs faster.
const WALK_SPEED = PLAYER_SPEED.walk
const JOG_SPEED = PLAYER_SPEED.jog
const TOP_SPEED = PLAYER_SPEED.sprint

/*
 * The brief for this was "not always same speed, initially normal then
 * increase then run then speedily run" -- so what is pinned here is the SHAPE
 * of the curve a player feels, not the numbers it happens to hit today.
 */
describe('progressive walking speed', () => {
  it('stays a walk when you only nudge a key', () => {
    expect(speedForHold(0)).toBe(WALK_SPEED)
    expect(speedForHold(SPEED_RAMP.walkUntil)).toBe(WALK_SPEED)
    // A tap-and-release must never start a jog, or the world feels twitchy.
    expect(speedForHold(SPEED_RAMP.walkUntil - 0.01)).toBe(WALK_SPEED)
  })

  it('passes through every stage in order and tops out at a sprint', () => {
    expect(speedForHold(SPEED_RAMP.jogAt)).toBeCloseTo(JOG_SPEED, 6)
    expect(speedForHold(SPEED_RAMP.sprintAt)).toBe(TOP_SPEED)
    expect(speedForHold(60)).toBe(TOP_SPEED)
    expect(WALK_SPEED).toBeLessThan(JOG_SPEED)
    expect(JOG_SPEED).toBeLessThan(PLAYER_SPEED.cruise)
    expect(PLAYER_SPEED.cruise).toBeLessThan(TOP_SPEED)
    // Holding a direction with no run key is already faster than the gait's
    // reference sprint: the owner found the old ramp far too slow.
    expect(PLAYER_SPEED.cruise).toBeGreaterThan(SPRINT_SPEED)
  })

  it('never slows down while the key is held', () => {
    let previous = -Infinity
    for (let t = 0; t <= 8; t += 0.002) {
      const speed = speedForHold(t)
      expect(Number.isFinite(speed)).toBe(true)
      expect(speed).toBeGreaterThanOrEqual(previous - 1e-12)
      previous = speed
    }
  })

  it('has no detectable gear change at a stage boundary', () => {
    /*
     * A linear blend would leave a corner in the speed where two stages meet
     * and read as the avatar SWITCHING gait rather than lengthening into it.
     * Smoothstep is flat at both ends, so the slope approaches zero from each
     * side of every boundary. That flatness IS the feel, so it is asserted.
     */
    const slope = (t: number) =>
      (speedForHold(t + 1e-4) - speedForHold(t - 1e-4)) / 2e-4
    for (const boundary of [SPEED_RAMP.walkUntil, SPEED_RAMP.jogAt, SPEED_RAMP.sprintAt]) {
      // 0.2 m/s per s, a millisecond either side: the stages are short now
      // (0.35-0.55 s), so the same smoothstep is steeper in absolute terms,
      // but still flat at the joins next to its ~20 m/s^2 middle.
      expect(Math.abs(slope(boundary - 1e-3))).toBeLessThan(0.2)
      expect(Math.abs(slope(boundary + 1e-3))).toBeLessThan(0.2)
    }
  })

  it('accelerates like a body, not like a vehicle', () => {
    let steepest = 0
    for (let t = 0; t <= 8; t += 0.002) {
      const a = Math.abs((speedForHold(t + 1e-4) - speedForHold(t - 1e-4)) / 2e-4)
      steepest = Math.max(steepest, a)
    }
    // The ramp is arcade-quick now (the owner asked for it, twice), but still a
    // ramp rather than a step, and the body's own limiter (BODY_ACCEL) sits on
    // top of it.
    expect(steepest).toBeLessThan(25)
    expect(steepest).toBeGreaterThan(0.5)
  })

  it('keeps ONE definition of sprint speed in the tree', () => {
    /*
     * There used to be three separate `SPRINT_SPEED = 5.4` literals: here, in
     * body/gait.ts and in audio/footsteps.ts. Three copies of a number is how
     * the stall ring stayed at 19 m after the market moved to 17.5, and how
     * the water sat 6 cm above the promenade. gait.ts owns it; everyone else
     * imports. If this fails, someone has reintroduced a copy.
     */
    expect(SPRINT_SPEED).toBe(GAIT_SPRINT)
  })

  it('stays terrain-blind, and leaves the hill to the terrain layer', () => {
    /*
     * THE DIVISION OF LABOUR, pinned where the ramp lives.
     *
     * `speedForHold` is a function of held seconds and nothing else: the stage
     * boundaries above are a property of the BODY winding up, not of the ground
     * it is winding up on. A hill reaches the ramp through two doors and only
     * two -- `holdGain` scaling how fast `heldSeconds` accrues, and
     * `terrainPace` scaling the speed that comes out -- and keeping them out of
     * here is what lets every assertion above stay a statement about the curve's
     * shape. If someone threads a grade argument into `speedForHold`, the
     * smoothstep boundaries and the no-gear-change test stop meaning anything,
     * because they would then hold only for level ground.
     */
    // Any uphill grade will do here; the real one is measured off the jetty in
    // slopeCost.test.ts rather than retyped into a second test file.
    const tax = terrainPace(0.2, 1)
    expect(tax).toBeLessThan(1)
    expect(speedForHold(60) * tax).toBeLessThan(TOP_SPEED)
    expect(holdGain(0.2, 1)).toBe(tax)
    // And on the level both doors are shut, exactly, so nothing above moves.
    expect(terrainPace(0, 1)).toBe(1)
    expect(holdGain(0, 1)).toBe(1)
    expect(speedForHold(60) * terrainPace(0, 1)).toBe(TOP_SPEED)
  })

  it('survives hostile hold times without producing a non-finite speed', () => {
    for (const t of [-0, -5, 1e9, Number.EPSILON]) {
      expect(Number.isFinite(speedForHold(t))).toBe(true)
    }
    expect(speedForHold(-5)).toBe(WALK_SPEED)
  })

  it('gets to a run quickly once the run key is held', () => {
    // The owner: "make all the movement fast ... run starts quick", then
    // "increase the speed more more more". Hold Shift from a standstill and the
    // controller's own ramp + limiter reach 13 m/s in well under a second.
    const reach = (top: number, gain: number, want: number) => {
      const dt = 1 / 120
      let held = 0
      let speed = 0
      let t = 0
      while (speed < want && t < 5) {
        held += dt * gain
        speed = stepSpeed(speed, speedForHold(held, PLAYER_SPEED.walk, PLAYER_SPEED.jog, top), dt)
        t += dt
      }
      return t
    }
    expect(reach(PLAYER_SPEED.sprint, SPEED_RAMP.runMultiplier, 13)).toBeLessThan(0.75)
    // No run key: the 8.5 cruise in about a second.
    expect(reach(PLAYER_SPEED.cruise, 1, 8.2)).toBeLessThan(1.3)
    expect(PLAYER_SPEED.cruise).toBeGreaterThanOrEqual(8)
    expect(PLAYER_SPEED.sprint).toBeGreaterThanOrEqual(13)
    expect(BODY_ACCEL.accelerate).toBeGreaterThanOrEqual(25)
  })

  it('keeps the drawn run believable at arcade speed: capped cadence, a lean instead', () => {
    // The real figure's run cycle is played at speed / captured speed, capped
    // at MAX_RATE. No human stride covers 13.5 m/s at a believable cadence, so
    // the cap holds the step rate under ~7/s and the body leans into it.
    const index = JSON.parse(readFileSync('public/people/people.json', 'utf8')) as {
      clips: { name: string; speed: number; duration: number }[]
    }
    const run = index.clips.find((clip) => clip.name === 'run')
    expect(run).toBeDefined()
    const { speed, duration } = run as { speed: number; duration: number }
    // Covers at least the old 7.5 m/s sprint with feet planted...
    expect(7.5 / ((speed / 100) * 0.94)).toBeLessThanOrEqual(MAX_RATE)
    // ...without passing ~7 steps a second (two steps a cycle).
    expect((MAX_RATE * 2) / duration).toBeLessThan(7)
    expect(sprintLean(PLAYER_SPEED.walk)).toBe(0)
    expect(sprintLean(PLAYER_SPEED.sprint)).toBeCloseTo(SPRINT_LEAN, 6)
    expect(sprintLean(PLAYER_SPEED.cruise)).toBeGreaterThan(0)
    expect(sprintLean(PLAYER_SPEED.cruise)).toBeLessThan(SPRINT_LEAN)
  })
})
