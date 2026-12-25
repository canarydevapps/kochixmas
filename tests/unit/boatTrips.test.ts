/**
 * Boat trips (`src/world/marine/trips`): the Pappanji boat landing at F7, and
 * riding the Water Metro ferry (terminal -> the canal loop) and the flybridge
 * yacht (jetty -> the canal loop).
 *
 * What is checked, in plain node:
 *   - the landing: walkable from the land down the steps to the pontoon,
 *     fenced, outside the Pappanji's bay and the fish pen, and agreed with
 *     both boats' berths and doors;
 *   - the timetables: deterministic, periodic, continuous;
 *   - a simulated player: boards at the terminal, rides, gets off at the
 *     landing; and the same on the yacht, jetty -> landing and back. Never in
 *     the water.
 *
 * The ROUTE itself (water, banks, bridge, lanes, the turn) is
 * `tripRoute.test.ts`.
 */

import { describe, expect, it } from 'vitest'

import { buildPlayerNav, createGroundSample, createPlayerMove, PLAYER_RADIUS } from '../../src/world/navigation/playerNav'
import { buildFestivalSolids, inWater } from '../../src/world/navigation/festivalSolids'
import { CHANNEL_NORTH_BANK_Z, ISLAND_BAY_SHAPE } from '../../src/world/marine/composition'
import { inSwimZone } from '../../src/world/beach/plan'
import { FENCE_RUNS } from '../../src/world/marine/fishpen/fishPenPlan'
import { planTetrapods } from '../../src/world/marine/breakwater/breakwaterPlan'
import { FERRY_LANDING_BERTH, FERRY_OFFSET, FERRY_TIMES } from '../../src/world/marine/watermetro/ferryTimetable'
import { ROTATION } from '../../src/world/marine/trips/route'
import { WM_FERRY } from '../../src/world/marine/watermetro/waterMetroSite'
import { fromJettyFrame, jettyHeightAt, KIOSK } from '../../src/world/marine/jetty/jettySite'
import { TRIP_BOAT_ID, luxuryBoat } from '../../src/world/marine/yacht/yachtSite'
import {
  FERRY_GATE_X,
  GATE_HALF,
  LANDING_BOX,
  LANDING_DRAW_CALLS,
  LANDING_PONTOON_Y,
  LANDING_SITE,
  PLATFORM_X0,
  PLATFORM_X1,
  PONTOON_X0,
  PONTOON_X1,
  PONTOON_Z0,
  PONTOON_Z1,
  STEP_RISER,
  STEP_Z1,
  YACHT_GATE_X,
  inLandingFootprint,
  landingHeightAt,
  landingSolids,
} from '../../src/world/marine/trips/landingSite'
import { buildLandingGeometry } from '../../src/world/marine/trips/landingGeometry'
import {
  FERRY_TRIP,
  TRIP_BOATS,
  YACHT_TRIP,
  boardingPlaces,
  placePrompt,
  areaAt,
  toLocal,
  toWorld,
  type TripBoat,
  type TripPose,
} from '../../src/world/marine/trips/tripBoats'
import {
  YACHT_ARRIVE_JETTY,
  YACHT_ARRIVE_LANDING,
  YACHT_COURSE,
  YACHT_CYCLE,
  YACHT_DEPART_JETTY,
  YACHT_DEPART_LANDING,
  YACHT_JETTY_DWELL,
  YACHT_LANDING_BERTH,
  makeYachtTripState,
  yachtTripAt,
} from '../../src/world/marine/trips/yachtTrip'
import { createRideNav } from '../../src/world/marine/trips/ride'

const nav = buildPlayerNav()
const tetrapods = planTetrapods()
const pose = (): TripPose => ({ x: 0, z: 0, yaw: 0, docked: -1, heading: 0 })

/* ------------------------------------------------------------ landing --- */

describe('the Pappanji boat landing', () => {
  it('stands in F7 on the canal north bank, east of the bay and outside the fish pen', () => {
    // Grid F7: x -60..-40, z -180..-160. Its middle is in F7, and the boats stop there.
    const mid = (PONTOON_X0 + PONTOON_X1) / 2
    expect(mid).toBeGreaterThan(-60)
    expect(mid).toBeLessThan(-40)
    expect(FERRY_LANDING_BERTH.x).toBeGreaterThan(-60)
    expect(FERRY_LANDING_BERTH.x).toBeLessThan(-40)
    expect(LANDING_SITE.bankZ).toBe(CHANNEL_NORTH_BANK_Z)
    // East of the bay's rounded east mouth corner and of the fish pen's fence.
    const bayEast = ISLAND_BAY_SHAPE.cx + ISLAND_BAY_SHAPE.a
    expect(LANDING_BOX.minX).toBeGreaterThan(bayEast + 2)
    for (const run of FENCE_RUNS) for (const [x] of run) expect(LANDING_BOX.minX - x).toBeGreaterThan(2.5)
    // Nothing over the bay's water north of the bank, and nothing in the swim zone.
    for (let x = PONTOON_X0; x <= PONTOON_X1; x += 0.5) {
      for (let z = PONTOON_Z0; z <= PONTOON_Z1; z += 0.5) {
        expect(inSwimZone(x, z, 2)).toBe(false)
        expect(inWater(x, z), `pontoon over water at ${x}, ${z}`).toBe(true)
      }
    }
    // Sticks out at most 4.6 m into the 26 m canal.
    expect(PONTOON_Z1 - LANDING_SITE.bankZ).toBeLessThanOrEqual(4.61)
  })

  it('puts both boats alongside its face, doors opposite the gates', () => {
    // Ferry: north side 0.6 m off the face, bow west, its door step-off in the gate.
    expect(FERRY_LANDING_BERTH.z - WM_FERRY.beam / 2 - LANDING_SITE.faceZ).toBeCloseTo(0.6, 6)
    const ferryStop = FERRY_TRIP.stops[1]
    expect(ferryStop.id).toBe('landing')
    expect(ferryStop.side).toBe(-1)
    expect(Math.abs(ferryStop.stepOff[0] - FERRY_GATE_X)).toBeLessThan(GATE_HALF - 0.4)
    expect(landingHeightAt(ferryStop.stepOff[0], ferryStop.stepOff[1])).toBeCloseTo(LANDING_PONTOON_Y, 6)
    const yachtStop = YACHT_TRIP.stops[1]
    expect(Math.abs(yachtStop.stepOff[0] - YACHT_GATE_X)).toBeLessThan(GATE_HALF - 0.2)
    expect(landingHeightAt(yachtStop.stepOff[0], yachtStop.stepOff[1])).toBeCloseTo(LANDING_PONTOON_Y, 6)
    const fly = luxuryBoat(TRIP_BOAT_ID)
    expect(YACHT_LANDING_BERTH.z - fly.beam / 2 - LANDING_SITE.faceZ).toBeGreaterThan(0.3)
    // Every boat that calls here, the second ferry and the cruiser too.
    for (const boat of TRIP_BOATS) {
      const stop = boat.stops[1]
      expect(stop.id, boat.id).toBe('landing')
      const gate = boat.kind === 'ferry' ? FERRY_GATE_X : YACHT_GATE_X
      expect(Math.abs(stop.stepOff[0] - gate), boat.id).toBeLessThan(GATE_HALF - 0.2)
      expect(landingHeightAt(stop.stepOff[0], stop.stepOff[1]), boat.id).toBeCloseTo(LANDING_PONTOON_Y, 6)
    }
  })

  it('offers ONE prompt per place, naming the boat alongside now before any boat on its way', () => {
    const places = boardingPlaces()
    expect(places.map((p) => p.id).sort()).toEqual(['jetty', 'landing', 'terminal'])
    const landing = places.find((p) => p.id === 'landing')!
    expect(landing.calls).toHaveLength(6)
    const scratch = pose()
    let boarded = 0
    for (let t = 0; t < ROTATION; t += 2) {
      const { label, boat } = placePrompt(landing, t, scratch)
      const alongside = TRIP_BOATS.filter((b) => b.poseAt(t, scratch).docked === 1)
      if (alongside.length) {
        boarded += 1
        expect(boat, `t ${t}`).toBe(alongside[0])
        // "Board the yacht to the Luxury jetty · leaves in 0:42 · next: Water Metro in 1:02"
        expect(label, label).toMatch(new RegExp(`^Board ${boat!.label} to the (Luxury jetty|Water Metro terminal) · leaves in 0:[0-4]\\d · next: (Yacht|Water Metro) in [01]:\\d\\d$`))
      } else {
        // Between boats: the next one is under 20 s off, and the one after it is named too.
        expect(boat).toBeNull()
        expect(label).toMatch(/· next boat in 0:[01]\d · then (Yacht|Water Metro) in [01]:\d\d$/)
      }
    }
    expect(boarded / (ROTATION / 2)).toBeGreaterThan(0.65)
  })

  it('is walkable from the land down the steps to the pontoon, and fenced', () => {
    const g = createGroundSample()
    // Every point of the platform, the steps and the pontoon stands, at its height.
    const zMid = (PONTOON_Z0 + STEP_Z1) / 2
    for (let x = PONTOON_X0 + 0.2; x < PLATFORM_X1 - 0.2; x += 0.25) {
      nav.groundAt(x, zMid, g)
      expect(g.standable, `landing x ${x}`).toBe(true)
      expect(g.y).toBeCloseTo(landingHeightAt(x, zMid) ?? NaN, 6)
    }
    expect(STEP_RISER).toBeLessThan(0.2)
    // Walk it: from the land north of the bank, south onto the platform...
    const m = createPlayerMove()
    let x = (PLATFORM_X0 + PLATFORM_X1) / 2
    let z = LANDING_SITE.bankZ - 6
    for (let i = 0; i < 200 && z < STEP_Z1 - 1.2; i += 1) {
      nav.move(x, z, 0, 0.1, PLAYER_RADIUS, m)
      x = m.x
      z = m.z
    }
    expect(z, 'walked onto the platform').toBeGreaterThan(STEP_Z1 - 1.3)
    // ...west down the steps onto the pontoon...
    for (let i = 0; i < 400 && x > FERRY_GATE_X; i += 1) {
      nav.move(x, z, -0.1, 0, PLAYER_RADIUS, m)
      x = m.x
      z = m.z
    }
    expect(x, 'walked down to the ferry gate').toBeLessThan(FERRY_GATE_X + 0.2)
    expect(m.y).toBeCloseTo(LANDING_PONTOON_Y, 5)
    // ...and the rail stops anyone walking off the west end into the water.
    for (let i = 0; i < 200; i += 1) {
      nav.move(x, z, -0.1, 0, PLAYER_RADIUS, m)
      x = m.x
      z = m.z
    }
    expect(x).toBeGreaterThan(PONTOON_X0)
    nav.groundAt(x, z, g)
    expect(g.standable).toBe(true)
  })

  it('cannot be stepped onto from the quay wall except at the platform', () => {
    const m = createPlayerMove()
    // On the land beside the pontoon, walking south at the water: held on the bank.
    for (const x0 of [PONTOON_X0 + 2, (PONTOON_X0 + PONTOON_X1) / 2, PLATFORM_X0 - 1.5]) {
      let x = x0
      let z = LANDING_SITE.bankZ - 4
      for (let i = 0; i < 200; i += 1) {
        nav.move(x, z, 0, 0.1, PLAYER_RADIUS, m)
        x = m.x
        z = m.z
      }
      expect(z, `held on the bank at x ${x0}`).toBeLessThan(LANDING_SITE.bankZ)
    }
  })

  it('has no breakwater stone on it, and its solids are in the world', () => {
    for (const t of tetrapods) expect(inLandingFootprint(t.x, t.z, 2)).toBe(false)
    const all = buildFestivalSolids()
    expect(all.length).toBeGreaterThan(0)
    expect(landingSolids().length).toBeGreaterThan(8)
    // The old beach landing is gone: nothing walkable out on the beach's south end.
    expect(landingHeightAt(62, -195.5)).toBeNull()
    expect(landingHeightAt(70, -190)).toBeNull()
  })

  it('costs two draw calls', () => {
    expect(LANDING_DRAW_CALLS).toBe(2)
    const geometry = buildLandingGeometry()
    const tris = geometry.getAttribute('position').count / 3
    expect(tris).toBeGreaterThan(200)
    expect(tris).toBeLessThan(20000)
  })
})

/* --------------------------------------------------------- timetable --- */

describe('the yacht timetable', () => {
  it('fits its cycle: out, a stop at the landing, back home', () => {
    expect(YACHT_ARRIVE_LANDING).toBeGreaterThan(YACHT_DEPART_JETTY + 30)
    expect(YACHT_DEPART_LANDING).toBeGreaterThan(YACHT_ARRIVE_LANDING + 20)
    expect(YACHT_ARRIVE_JETTY - YACHT_DEPART_JETTY).toBeCloseTo(YACHT_CYCLE - YACHT_JETTY_DWELL, 6)
    expect(YACHT_JETTY_DWELL).toBeGreaterThanOrEqual(15)
    expect(YACHT_CYCLE).toBe(ROTATION)
    expect(YACHT_COURSE.duration).toBeGreaterThan(100)
  })

  it('is deterministic, periodic, and starts and ends on her berths', () => {
    const a = makeYachtTripState()
    const b = makeYachtTripState()
    const epoch = 1_798_761_600 // 2027-01-01, a real-sized clock
    for (let t = 0; t < YACHT_CYCLE; t += 3.7) {
      yachtTripAt(epoch + t, a)
      yachtTripAt(epoch + t + YACHT_CYCLE * 7, b)
      expect(a.x).toBeCloseTo(b.x, 4)
      expect(a.z).toBeCloseTo(b.z, 4)
      expect(a.phase).toBe(b.phase)
    }
    const jetty = luxuryBoat(TRIP_BOAT_ID)
    yachtTripAt(YACHT_DEPART_JETTY - 0.01, a)
    yachtTripAt(YACHT_DEPART_JETTY + 0.01, b)
    expect(Math.hypot(a.x - jetty.centre[0], a.z - jetty.centre[1])).toBeLessThan(1e-6)
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.05)
    yachtTripAt(YACHT_ARRIVE_JETTY - 0.01, a)
    expect(Math.hypot(a.x - jetty.centre[0], a.z - jetty.centre[1])).toBeLessThan(0.05)
    yachtTripAt((YACHT_ARRIVE_LANDING + YACHT_DEPART_LANDING) / 2, a)
    expect(a.docked).toBe(1)
    expect(Math.hypot(a.x - YACHT_LANDING_BERTH.x, a.z - YACHT_LANDING_BERTH.z)).toBeLessThan(1e-6)
  })

  it('moves smoothly: no jumps in position or heading', () => {
    for (const boat of TRIP_BOATS) {
      const a = pose()
      const b = pose()
      for (let t = 0; t < ROTATION; t += 0.1) {
        boat.poseAt(t, a)
        boat.poseAt(t + 0.1, b)
        expect(Math.hypot(b.x - a.x, b.z - a.z), `${boat.id} t ${t}`).toBeLessThan(0.8)
        let dy = Math.abs(b.yaw - a.yaw) % (2 * Math.PI)
        if (dy > Math.PI) dy = 2 * Math.PI - dy
        expect(dy, `${boat.id} yaw t ${t}`).toBeLessThan(0.06)
      }
    }
  })

  it('keeps the yacht prompt clear of the jetty kiosk', () => {
    const kiosk = fromJettyFrame(KIOSK.s, KIOSK.t)
    expect(Math.hypot(YACHT_TRIP.stops[0].stepOff[0] - kiosk[0], YACHT_TRIP.stops[0].stepOff[1] - kiosk[1])).toBeGreaterThan(6)
  })
})

/* ------------------------------------------------------------ riding --- */

function ride(boat: TripBoat, from: number, to: number, start: number) {
  let clock = start
  const rn = createRideNav(nav, () => clock)
  const g = createGroundSample()
  const m = createPlayerMove()
  const p = pose()
  const l = { x: 0, z: 0 }
  const w = { x: 0, z: 0 }
  const carried = { x: 0, z: 0 }

  boat.poseAt(clock, p)
  expect(p.docked, 'the boat is alongside at the start').toBe(from)
  const stop = boat.stops[from]
  let [x, z] = stop.stepOff
  nav.groundAt(x, z, g)
  expect(g.standable, `${boat.id} pier spot at ${stop.id} stands`).toBe(true)

  // Walk at the boat: toward its door.
  toWorld(p, stop.door[0], stop.door[1], w)
  for (let i = 0; i < 60 && !rn.ride.boat; i += 1) {
    const dx = w.x - x
    const dz = w.z - z
    const n = Math.hypot(dx, dz)
    rn.move(x, z, (dx / n) * 0.08, (dz / n) * 0.08, PLAYER_RADIUS, m)
    x = m.x
    z = m.z
  }
  expect(rn.ride.boat, `${boat.id}: walked aboard at ${stop.id}`).toBe(boat)

  // Ride: carried every frame, wandering about the deck now and then.
  let wander = 0
  let arrived = -1
  for (; clock < start + 900; clock += 0.1) {
    if (rn.carry(x, z, carried)) {
      x = carried.x
      z = carried.z
    }
    expect(rn.ride.boat, `${boat.id} still aboard at ${clock}`).toBe(boat)
    wander += 0.37
    rn.move(x, z, Math.sin(wander) * 0.05, Math.cos(wander * 0.7) * 0.05, PLAYER_RADIUS, m)
    x = m.x
    z = m.z
    boat.poseAt(clock, p)
    toLocal(p, x, z, l)
    expect(areaAt(boat.areas, l.x, l.z, 0.01), `${boat.id} on deck at ${clock}`).not.toBeNull()
    rn.groundAt(x, z, g)
    expect(g.standable).toBe(true)
    expect(g.y).toBeGreaterThan(-2.4)
    if (p.docked === to && clock > start + 30) {
      arrived = clock
      break
    }
  }
  expect(arrived, `${boat.id} reached ${boat.stops[to].id}`).toBeGreaterThan(0)

  // Get off: under way that is refused; alongside, walk out of the door.
  const dest = boat.stops[to]
  // First walk to the door.
  for (let i = 0; i < 200; i += 1) {
    boat.poseAt(clock, p)
    toLocal(p, x, z, l)
    const dx = dest.door[0] - l.x
    const dz = dest.door[1] - l.z
    if (Math.hypot(dx, dz) < 0.1) break
    toWorld({ x: 0, z: 0, yaw: p.yaw }, dx, dz, w)
    const n = Math.hypot(w.x, w.z)
    rn.move(x, z, (w.x / n) * Math.min(0.08, n), (w.z / n) * Math.min(0.08, n), PLAYER_RADIUS, m)
    x = m.x
    z = m.z
  }
  // Then step out toward the pier.
  for (let i = 0; i < 60 && rn.ride.boat; i += 1) {
    boat.poseAt(clock, p)
    toWorld({ x: 0, z: 0, yaw: p.yaw }, dest.side, 0, w)
    rn.move(x, z, w.x * 0.08, w.z * 0.08, PLAYER_RADIUS, m)
    x = m.x
    z = m.z
  }
  expect(rn.ride.boat, `${boat.id}: stepped off at ${dest.id}`).toBeNull()
  nav.groundAt(x, z, g)
  expect(g.standable, `${boat.id}: ashore on standable ground at ${dest.id}`).toBe(true)
  expect(inWater(x, z) && landingHeightAt(x, z) === null && jettyHeightAt(x, z) === null && g.y === 0).toBe(false)
  return { x, z, y: g.y }
}

describe('riding', () => {
  it('Water Metro: board at the terminal, ride, get off at the Pappanji landing', () => {
    const end = ride(FERRY_TRIP, 0, 1, FERRY_OFFSET + FERRY_TIMES.arriveTerminal + 5)
    expect(landingHeightAt(end.x, end.z)).toBeCloseTo(LANDING_PONTOON_Y, 5)
  })

  it('Water Metro: and on round the loop from the landing to the terminal', () => {
    const end = ride(FERRY_TRIP, 1, 0, FERRY_OFFSET + FERRY_TIMES.arriveLanding + 5)
    expect(end.y).toBeLessThan(0)
  })

  it('yacht: board at the jetty, ride, get off at the Pappanji landing', () => {
    const end = ride(YACHT_TRIP, 0, 1, YACHT_DEPART_JETTY - 15)
    expect(landingHeightAt(end.x, end.z)).toBeCloseTo(LANDING_PONTOON_Y, 5)
  })

  it('yacht: and on round the loop from the landing to the jetty head', () => {
    const end = ride(YACHT_TRIP, 1, 0, YACHT_ARRIVE_LANDING + 5)
    expect(jettyHeightAt(end.x, end.z)).not.toBeNull()
  })

  it('the E prompt boards a boat alongside and refuses one under way', () => {
    let clock = FERRY_OFFSET + FERRY_TIMES.arriveTerminal + 5
    const rn = createRideNav(nav, () => clock)
    const carried = { x: 0, z: 0 }
    const [sx, sz] = FERRY_TRIP.stops[0].stepOff
    expect(rn.board(FERRY_TRIP)).toBe(true)
    expect(rn.carry(sx, sz, carried)).toBe(true)
    expect(rn.ride.boat).toBe(FERRY_TRIP)
    clock = FERRY_OFFSET + ROTATION + FERRY_TIMES.arriveLanding - 20 // under way
    rn.carry(carried.x, carried.z, carried)
    expect(rn.getOff()).toBe(false)
    clock = FERRY_OFFSET + ROTATION + (FERRY_TIMES.arriveLanding + FERRY_TIMES.departLanding) / 2 // alongside at the landing
    rn.carry(carried.x, carried.z, carried)
    expect(rn.getOff()).toBe(true)
    rn.carry(carried.x, carried.z, carried)
    expect(rn.ride.boat).toBeNull()
    expect(landingHeightAt(carried.x, carried.z)).toBeCloseTo(LANDING_PONTOON_Y, 5)
    // A yacht under way cannot be boarded.
    clock = YACHT_DEPART_JETTY + 20
    expect(rn.board(YACHT_TRIP)).toBe(false)
  })
})
