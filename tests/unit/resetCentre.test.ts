/**
 * THE RESET BUTTONS (`src/world/avatar/resetCentre.ts`): "Centre here" must
 * pick the right area (boat, jetty, bridge, water, land) and must NEVER put a
 * body inside a solid or in the water, from anywhere.
 */

import { describe, expect, it } from 'vitest'

import { buildPlayerNav, createGroundSample, PLAYER_RADIUS } from '../../src/world/navigation/playerNav'
import { bridgeHeightAt, inWater } from '../../src/world/navigation/festivalSolids'
import {
  PIERS,
  SAFE_RADIUS,
  boatCentre,
  centreTarget,
  holdDeckPoint,
  inWaterAt,
  isSafeSpot,
  landZones,
  pierAt,
  requestReset,
  takeResetRequest,
} from '../../src/world/avatar/resetCentre'
import { fromJettyFrame, jettyHeightAt } from '../../src/world/marine/jetty/jettySite'
import { fromWaterMetroFrame, waterMetroHeightAt } from '../../src/world/marine/watermetro/waterMetroSite'
import {
  PONTOON_X0,
  PONTOON_X1,
  PONTOON_Z0,
  PONTOON_Z1,
  landingHeightAt,
} from '../../src/world/marine/trips/landingSite'
import { areaAt, toWorld, TRIP_BOATS, type TripPose } from '../../src/world/marine/trips/tripBoats'
import { createRideState } from '../../src/world/marine/trips/ride'
import { BRIDGE_NAV } from '../../src/world/navigation/festivalSolids'
import { BEACH_Z0, BEACH_Z1, SHORE_X, beachIsWet, onBeachSand } from '../../src/world/beach/plan'
import { inSwimmingWater } from '../../src/world/beach/swim'
import { FENCE as COLUMBUS_FENCE, toLocal as columbusToLocal } from '../../src/world/columbus/site'
import { CHANNEL_CENTRE_Z, RAIN_TREE } from '../../src/world/marine/composition'

const nav = buildPlayerNav()
const g = createGroundSample()

/** The one promise: standable, clear of every solid, and dry. */
function expectSafe(x: number, z: number): void {
  expect(nav.canStand(x, z, PLAYER_RADIUS)).toBe(true)
  expect(nav.canStand(x, z, SAFE_RADIUS)).toBe(true)
  expect(isSafeSpot(nav, x, z)).toBe(true)
  expect(inWaterAt(nav, x, z)).toBe(false)
  const ground = nav.groundAt(x, z, g)
  expect(ground.standable).toBe(true)
  // The beach's sand runs out past the land edge over what `inWater` calls
  // water; there, dry means the sand is above the still water.
  if (ground.surface === 'sand') expect(x > SHORE_X && beachIsWet(x, z)).toBe(false)
  else if (!ground.onJetty && !ground.onBridge) expect(inWater(x, z)).toBe(false)
}

describe('reset requests', () => {
  it('queues one request and hands it over once; a newer ask wins', () => {
    expect(takeResetRequest()).toBeNull()
    requestReset('start')
    requestReset('centre')
    expect(takeResetRequest()).toBe('centre')
    expect(takeResetRequest()).toBeNull()
  })
})

describe('land', () => {
  it('has safe centres for the named places on both lands', () => {
    const zones = landZones(nav)
    expect(zones.length).toBeGreaterThanOrEqual(10)
    for (const zone of zones) expectSafe(zone.x, zone.z)
    const lands = new Set(zones.map((z) => z.land))
    expect(lands.has('treeSide')).toBe(true)
    expect(lands.has('partySide')).toBe(true)
  })

  it('sends a walker by the rain tree to a land centre, on dry, clear ground', () => {
    const t = centreTarget(nav, RAIN_TREE[0], RAIN_TREE[1] + 44)
    expect(t.area).toBe('land')
    expect(t.name).toMatch(/^Centre of /)
    expectSafe(t.x, t.z)
    expect(t.y).toBeCloseTo(nav.groundAt(t.x, t.z, g).y, 6)
  })

  it('centres on the Columbus ride by its entry, never inside the swing fence', () => {
    const zone = landZones(nav).find((z) => z.id === 'columbus')
    expect(zone).toBeDefined()
    const { u, v } = columbusToLocal(zone!.x, zone!.z)
    expect(Math.abs(u) > COLUMBUS_FENCE.hu || Math.abs(v) > COLUMBUS_FENCE.hv).toBe(true)
    expect(v).toBeLessThan(0) // the grass side, where the steps are
    const t = centreTarget(nav, zone!.x + 1, zone!.z)
    expect(t.name).toBe('Centre of Columbus ride')
    expectSafe(t.x, t.z)
  })

  it('gets a body out of the inside of a solid', () => {
    // The rain tree's trunk itself: not a place anybody can stand.
    expect(nav.canStand(RAIN_TREE[0], RAIN_TREE[1])).toBe(false)
    const t = centreTarget(nav, RAIN_TREE[0], RAIN_TREE[1])
    expectSafe(t.x, t.z)
  })

  it('keeps a walker on the dry beach on dry ground', () => {
    const z = (BEACH_Z0 + BEACH_Z1) / 2
    const x = SHORE_X + 2
    expect(onBeachSand(x, z)).toBe(true)
    const t = centreTarget(nav, x, z)
    expect(t.area).toBe('land')
    expectSafe(t.x, t.z)
  })
})

describe('jetties', () => {
  const cases: [string, readonly [number, number], (x: number, z: number) => number | null][] = [
    ['jetty', fromJettyFrame(20, 0), jettyHeightAt],
    ['watermetro', fromWaterMetroFrame(5, 0), waterMetroHeightAt],
    ['landing', [(PONTOON_X0 + PONTOON_X1) / 2, (PONTOON_Z0 + PONTOON_Z1) / 2], landingHeightAt],
  ]
  for (const [id, [x, z], heightAt] of cases) {
    it(`${id}: centre is on that structure's own deck, clear and dry`, () => {
      expect(heightAt(x, z)).not.toBeNull()
      expect(pierAt(x, z)?.id).toBe(id)
      const t = centreTarget(nav, x, z)
      expect(t.area).toBe('jetty')
      expect(heightAt(t.x, t.z)).not.toBeNull()
      expect(pierAt(t.x, t.z)?.id).toBe(id)
      expectSafe(t.x, t.z)
      expect(t.y).toBeCloseTo(heightAt(t.x, t.z)!, 6)
    })
  }

  it('every pier is known', () => {
    expect(PIERS.map((p) => p.id).sort()).toEqual(['jetty', 'landing', 'watermetro'])
  })
})

describe('bridge', () => {
  it('on the Rainbow Bridge deck: mid-deck, on the bridge', () => {
    if (bridgeHeightAt(BRIDGE_NAV.x, BRIDGE_NAV.z + 1) === null) return // the bridge is being rebuilt
    const t = centreTarget(nav, BRIDGE_NAV.x, BRIDGE_NAV.z + 1)
    expect(t.area).toBe('bridge')
    expect(bridgeHeightAt(t.x, t.z)).not.toBeNull()
    expectSafe(t.x, t.z)
  })
})

describe('water', () => {
  it('swimming at the beach: out to dry sand or a jetty deck', () => {
    const z = (BEACH_Z0 + BEACH_Z1) / 2
    const x = SHORE_X + 25
    expect(inSwimmingWater(x, z)).toBe(true)
    expect(inWaterAt(nav, x, z)).toBe(true)
    const t = centreTarget(nav, x, z)
    expect(t.area).toBe('water')
    expectSafe(t.x, t.z)
    expect(beachIsWet(t.x, t.z) && t.x > SHORE_X).toBe(false)
  })

  it('in the middle of the canal: out of the water', () => {
    // Somewhere along the channel's centreline that is open water.
    let x = -200
    while (x < 200 && !(inWater(x, CHANNEL_CENTRE_Z) && !nav.groundAt(x, CHANNEL_CENTRE_Z, g).standable)) x += 5
    expect(x).toBeLessThan(200)
    const t = centreTarget(nav, x, CHANNEL_CENTRE_Z)
    expect(t.area).toBe('water')
    expectSafe(t.x, t.z)
  })
})

describe('boats', () => {
  const pose: TripPose = { x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }
  for (const boat of TRIP_BOATS) {
    it(`${boat.id}: the boat's own centre, on its deck, moving with it`, () => {
      const c = boatCentre(boat)
      expect(areaAt(boat.areas, c.lx, c.lz)).not.toBeNull()
      const ride = createRideState()
      ride.boat = boat
      ride.lx = boat.areas[0].x0 // somewhere at the rail
      ride.lz = boat.areas[0].z0
      for (const clock of [0, 37.5, 123.25, 901]) {
        const t = centreTarget(nav, 0, 0, { state: ride, clock })
        expect(t.area).toBe('boat')
        expect(t.deck?.boat).toBe(boat)
        expect(t.deck?.lx).toBe(c.lx)
        expect(t.deck?.lz).toBe(c.lz)
        boat.poseAt(clock, pose)
        const w = { x: 0, z: 0 }
        toWorld(pose, c.lx, c.lz, w)
        expect(t.x).toBeCloseTo(w.x, 6)
        expect(t.z).toBeCloseTo(w.z, 6)
        expect(Number.isFinite(t.y)).toBe(true)
        // Hold it: the ride keeps the new deck point, and expects the body there.
        holdDeckPoint(ride, t.deck!.lx, t.deck!.lz, t.x, t.z)
        expect(ride.lx).toBe(c.lx)
        expect(ride.wx).toBe(t.x)
      }
    })
  }
})

describe('never in a solid, never in the water', () => {
  it('from 600 points across the world', () => {
    const { minX, maxX, minZ, maxZ } = nav.bounds
    let seed = 12345
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed / 0x7fffffff
    }
    const areas = new Set<string>()
    for (let i = 0; i < 600; i += 1) {
      const x = minX + rand() * (maxX - minX)
      const z = minZ + rand() * (maxZ - minZ)
      const t = centreTarget(nav, x, z)
      areas.add(t.area)
      expect(Number.isFinite(t.x) && Number.isFinite(t.z) && Number.isFinite(t.y)).toBe(true)
      expectSafe(t.x, t.z)
    }
    expect(areas.has('land')).toBe(true)
    expect(areas.has('water')).toBe(true)
  })
})
