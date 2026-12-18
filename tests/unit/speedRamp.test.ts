import { describe, expect, it } from 'vitest'
import {
  JOG_SPEED,
  SPEED_RAMP,
  SPRINT_SPEED,
  WALK_SPEED,
  holdGain,
  speedForHold,
  terrainPace,
} from '../../src/world/avatar/speed'
import { SPRINT_SPEED as GAIT_SPRINT } from '../../src/world/avatar/body/gait'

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
    expect(speedForHold(SPEED_RAMP.sprintAt)).toBe(SPRINT_SPEED)
    expect(speedForHold(60)).toBe(SPRINT_SPEED)
    expect(WALK_SPEED).toBeLessThan(JOG_SPEED)
    expect(JOG_SPEED).toBeLessThan(SPRINT_SPEED)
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
      expect(Math.abs(slope(boundary - 1e-3))).toBeLessThan(0.05)
      expect(Math.abs(slope(boundary + 1e-3))).toBeLessThan(0.05)
    }
  })

  it('accelerates like a body, not like a vehicle', () => {
    let steepest = 0
    for (let t = 0; t <= 8; t += 0.002) {
      const a = Math.abs((speedForHold(t + 1e-4) - speedForHold(t - 1e-4)) / 2e-4)
      steepest = Math.max(steepest, a)
    }
    // A person getting going is well under 1 g; much above this and the
    // camera spring reads it as a shove.
    expect(steepest).toBeLessThan(3)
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
    expect(speedForHold(60) * tax).toBeLessThan(SPRINT_SPEED)
    expect(holdGain(0.2, 1)).toBe(tax)
    // And on the level both doors are shut, exactly, so nothing above moves.
    expect(terrainPace(0, 1)).toBe(1)
    expect(holdGain(0, 1)).toBe(1)
    expect(speedForHold(60) * terrainPace(0, 1)).toBe(SPRINT_SPEED)
  })

  it('survives hostile hold times without producing a non-finite speed', () => {
    for (const t of [-0, -5, 1e9, Number.EPSILON]) {
      expect(Number.isFinite(speedForHold(t))).toBe(true)
    }
    expect(speedForHold(-5)).toBe(WALK_SPEED)
  })
})
