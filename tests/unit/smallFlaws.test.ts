/** Three small faults the owner asked to have fixed (2026-12-27), pinned. */
import { describe, expect, it } from 'vitest'

import type { CameraPrism, ObstacleSet } from '../../src/world/avatar/camera/obstacles'
import { obstacleDistance, sphereCast } from '../../src/world/avatar/camera/obstacles'
import { TERRAIN_OFFSETS } from '../../src/world/city/terrainOffsets'
import { TRIP_BOATS } from '../../src/world/marine/trips/tripBoats'
import { pushFerryObstacles } from '../../src/world/marine/watermetro/ferryObstacle'
import { ferryAt, makeFerryStates } from '../../src/world/marine/watermetro/ferryTimetable'

describe('ground fills', () => {
  it('each stands clear of the next in slope and in units, so none shows through in stripes', () => {
    const order = [TERRAIN_OFFSETS.horizon, TERRAIN_OFFSETS.ground, TERRAIN_OFFSETS.area, TERRAIN_OFFSETS.water, TERRAIN_OFFSETS.reclaimed]
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1][0] - order[i][0]).toBeGreaterThanOrEqual(0.5)
      expect(order[i - 1][1]).toBeGreaterThan(order[i][1])
    }
  })
})

describe('the walking lens and the ferry', () => {
  const ferry = TRIP_BOATS.find((b) => b.kind === 'ferry')!
  const state = makeFerryStates()[0]
  const at = (clock: number): ObstacleSet => {
    const prisms: CameraPrism[] = []
    ferryAt(0, clock, state)
    pushFerryObstacles(clock, state.x, state.z, 14, prisms)
    return { boxes: [], cylinders: [], prisms }
  }

  it('her cabin is solid wherever she is, and only where she is', () => {
    for (let clock = 0; clock < 900; clock += 7) {
      const set = at(clock)
      expect(set.prisms).toHaveLength(2)
      const y = set.prisms[0].bottom + 1
      const inCabin = (lz: number) => obstacleDistance(set, state.x + lz * Math.sin(state.yaw), y, state.z + lz * Math.cos(state.yaw))
      expect(inCabin(0)).toBeLessThan(0)
      expect(inCabin(14)).toBeGreaterThan(0)
      const far: CameraPrism[] = []
      pushFerryObstacles(clock, state.x + 200, state.z, 14, far)
      expect(far).toHaveLength(0)
    }
  })

  it('stepping off at either stop, a lens behind the player stops short of the cabin', () => {
    for (const stop of [0, 1]) {
      const set = at(ferry.nextArrivalAt(stop, 1000) + 2)
      const { stepOff } = ferry.stops[stop]
      const [x, z] = stepOff as unknown as [number, number]
      const eye = set.prisms[0].bottom + 1
      // Straight back at the boat, 3.6 m of boom.
      const d = Math.hypot(state.x - x, state.z - z)
      const back = [Math.cos(state.yaw) * (stop === 0 ? -1 : 1), -Math.sin(state.yaw) * (stop === 0 ? -1 : 1)]
      expect(d).toBeLessThan(12)
      const free = sphereCast(set, x, eye, z, back[0], 0, back[1], 3.6, 0.28)
      expect(free, `stop ${stop}`).toBeLessThan(3)
      expect(free, `stop ${stop}`).toBeGreaterThan(1)
    }
  })
})
