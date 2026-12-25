/**
 * BOATS MOVE ONLY TO PICK UP AND DROP OFF (owner, 2026-12-25: "not need to go
 * there, only the nearest move to pick and drop only").
 *
 * The rideable boats (the Water Metro ferry and all five luxury yachts, one
 * rotation a boat a minute: `trips/route.ts`) run only the service: berth ->
 * the canal loop and the Pappanji landing in F7 -> berth. Nothing roams the
 * open sea. The route's own checks (lanes, banks, the turn, spacing,
 * the bridge) are `tripRoute.test.ts`.
 */

import { describe, expect, it } from 'vitest'
import { TRIP_BOATS, toWorld, type TripPose } from '../../src/world/marine/trips/tripBoats'
import { TRIP_YACHT_IDS } from '../../src/world/marine/trips/yachtTrip'
import { ROTATION } from '../../src/world/marine/trips/route'
import { LUXURY_BOATS } from '../../src/world/marine/yacht/yachtSite'

/**
 * The service water: from the turn at D7/D8 (x -100) east to the Water Metro
 * fairway's outbound lane (x 138 + a hull), from the canal's north bank
 * (z -171) south to the terminal (z ~ -30). The open sea is all outside it.
 */
const AREA = { x0: -100, x1: 150, z0: -172, z1: -25 }

describe('the boats only pick up and drop off', () => {
  it('every rideable boat stays in the jetty-canal-landing-terminal water, all cycle', () => {
    const p: TripPose = { x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }
    const w = { x: 0, z: 0 }
    for (const boat of TRIP_BOATS) {
      let minX = Infinity
      let maxX = -Infinity
      let minZ = Infinity
      let maxZ = -Infinity
      for (let t = 0; t < ROTATION; t += 1) {
        boat.poseAt(t, p)
        for (const [lx, lz] of [
          [-boat.halfBeam, -boat.halfLength],
          [boat.halfBeam, -boat.halfLength],
          [-boat.halfBeam, boat.halfLength],
          [boat.halfBeam, boat.halfLength],
        ]) {
          toWorld(p, lx, lz, w)
          minX = Math.min(minX, w.x)
          maxX = Math.max(maxX, w.x)
          minZ = Math.min(minZ, w.z)
          maxZ = Math.max(maxZ, w.z)
        }
      }
      console.log(`${boat.id}: x ${minX.toFixed(0)}..${maxX.toFixed(0)}, z ${minZ.toFixed(0)}..${maxZ.toFixed(0)}`)
      expect(minX, boat.id).toBeGreaterThan(AREA.x0)
      expect(maxX, boat.id).toBeLessThan(AREA.x1)
      expect(minZ, boat.id).toBeGreaterThan(AREA.z0)
      expect(maxZ, boat.id).toBeLessThan(AREA.z1)
    }
  })

  it('every rideable boat calls at the landing once a cycle, and is otherwise going there or home', () => {
    const p: TripPose = { x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }
    for (const boat of TRIP_BOATS) {
      let calls = 0
      let was = boat.poseAt(ROTATION - 0.5, p).docked
      for (let t = ROTATION; t < 2 * ROTATION; t += 0.5) {
        boat.poseAt(t, p)
        if (p.docked === 1 && was !== 1) calls += 1
        was = p.docked
      }
      expect(calls, boat.id).toBe(1)
    }
  })

  it('all five luxury yachts work the rotation, in order, then the ferry', () => {
    expect([...TRIP_YACHT_IDS].sort()).toEqual(LUXURY_BOATS.map((b) => b.id).sort())
    expect(TRIP_BOATS.filter((b) => b.kind === 'yacht').map((b) => b.luxuryId)).toEqual([...TRIP_YACHT_IDS])
    expect(TRIP_BOATS.filter((b) => b.kind === 'ferry')).toHaveLength(1)
  })

  it('never has two yachts at the jetty at once, and never leaves it empty long', () => {
    const p: TripPose = { x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }
    const yachts = TRIP_BOATS.filter((b) => b.kind === 'yacht')
    let empty = 0
    let longest = 0
    for (let t = 0; t < 2 * ROTATION; t += 0.5) {
      const here = yachts.filter((b) => b.poseAt(t, p).docked === 0).length
      expect(here, `t ${t}`).toBeLessThanOrEqual(1)
      empty = here ? 0 : empty + 0.5
      if (t >= ROTATION) longest = Math.max(longest, empty)
    }
    // A yacht a minute, 30 s alongside; the ferry's slot makes one 90 s gap a rotation.
    expect(longest).toBeLessThanOrEqual(91)
  })
})
