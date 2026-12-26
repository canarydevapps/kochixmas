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
import {
  GANGWAY_HALF_WIDTH,
  GANGWAY_S0 as WM_GANGWAY_S0,
  PONTOON_S0 as WM_PONTOON_S0,
  PONTOON_S1 as WM_PONTOON_S1,
  PONTOON_T0 as WM_PONTOON_T0,
  PONTOON_T1 as WM_PONTOON_T1,
  WALKWAY_HALF_WIDTH,
  WATER_METRO_ROOT,
  WM_AFC_GATES,
  WM_BOARDING_HALF,
  WM_FERRY,
  WM_PONTOON_Y,
} from '../../src/world/marine/watermetro/waterMetroSite'
import { HEAD_END_OPEN_HALF, HEAD_S1, fromJettyFrame, jettyHeightAt, KIOSK } from '../../src/world/marine/jetty/jettySite'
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
  GHAT_Z1,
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
import { spotDistance } from '../../src/world/interact/registry'
import type { Solid } from '../../src/world/navigation/festivalSolids'

/** Distance from (x, z) to a capsule solid's axis. */
function segDistance(x: number, z: number, s: Solid): number {
  if (s.kind !== 'capsule') return Infinity
  const dx = s.bx - s.ax
  const dz = s.bz - s.az
  const len2 = dx * dx + dz * dz
  const k = len2 > 0 ? Math.min(1, Math.max(0, ((x - s.ax) * dx + (z - s.az) * dz) / len2)) : 0
  return Math.hypot(s.ax + dx * k - x, s.az + dz * k - z)
}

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

  it('is walkable straight from the quay down the ghat to the open berth face, anywhere along it', () => {
    const g = createGroundSample()
    expect(STEP_RISER).toBeLessThan(0.2)
    // Every point of the ghat and the pontoon stands, at its height, with no
    // step between neighbours a body cannot take.
    for (let x = PONTOON_X0 + 0.3; x < PONTOON_X1 - 0.3; x += 0.5) {
      let last = 0
      for (let z = LANDING_SITE.bankZ - 0.5; z < PONTOON_Z1 - 0.05; z += 0.05) {
        nav.groundAt(x, z, g)
        expect(g.standable, `landing ${x}, ${z}`).toBe(true)
        expect(Math.abs(g.y - last), `step at ${x}, ${z}`).toBeLessThan(0.18)
        last = g.y
      }
    }
    // Walk it: from the land 6 m back from the bank, due south, at six places
    // along the ghat. Straight down onto the pontoon and up to the face.
    const m = createPlayerMove()
    for (const x0 of [PONTOON_X0 + 1, FERRY_GATE_X, -44, YACHT_GATE_X, -38.5, PONTOON_X1 - 1]) {
      let x = x0
      let z = LANDING_SITE.bankZ - 6
      for (let i = 0; i < 300; i += 1) {
        nav.move(x, z, 0, 0.1, PLAYER_RADIUS, m)
        x = m.x
        z = m.z
      }
      // Straight: at most a nudge where the body meets the edge, never round anything.
      expect(Math.abs(x - x0), `kept a straight line at x ${x0}`).toBeLessThan(0.35)
      expect(z, `reached the berth face at x ${x0}`).toBeGreaterThan(PONTOON_Z1 - PLAYER_RADIUS - 0.1)
      expect(z, `but not off it at x ${x0}`).toBeLessThanOrEqual(PONTOON_Z1)
      expect(m.y).toBeCloseTo(LANDING_PONTOON_Y, 5)
      nav.groundAt(x, z, g)
      expect(g.standable).toBe(true)
    }
  })

  it('keeps rails on the open-water ends only, and none across the quay or the berth face', () => {
    const solids = landingSolids()
    const rails = solids.filter((s) => s.tag === 'railing')
    const crosses = (x: number, z0: number, z1: number) =>
      solids.some((s) => {
        if (s.kind !== 'capsule' || s.tag === 'shore') return false
        if (Math.abs(s.az - s.bz) > 1e-6) return false
        const z = s.az
        return z > Math.min(z0, z1) && z < Math.max(z0, z1) && x >= Math.min(s.ax, s.bx) - s.r && x <= Math.max(s.ax, s.bx) + s.r
      })
    for (let x = PONTOON_X0 + 0.4; x <= PONTOON_X1 - 0.4; x += 0.25) {
      expect(crosses(x, LANDING_SITE.bankZ - 5, PONTOON_Z1 - 0.01), `a rail across the walk at x ${x}`).toBe(false)
    }
    // The open-water ends ARE railed: the west end (the bay mouth), the
    // platform's west edge on down the pontoon's east end, and the platform's
    // seaward edge and east end.
    const along = (x: number, z: number) => rails.some((r) => r.kind === 'capsule' && segDistance(x, z, r) < 0.05)
    for (let z = LANDING_SITE.bankZ + 0.2; z < PONTOON_Z1; z += 0.5) {
      expect(along(PONTOON_X0, z), `west end at z ${z}`).toBe(true)
      expect(along(PLATFORM_X0, z), `east end at z ${z}`).toBe(true)
    }
    for (let x = PLATFORM_X0 + 0.2; x < PLATFORM_X1; x += 0.5) expect(along(x, STEP_Z1), `platform edge x ${x}`).toBe(true)
    // ...and the berth face has its unseen stop.
    expect(solids.some((s) => s.kind === 'capsule' && s.tag === 'shore' && Math.abs(s.az - PONTOON_Z1) < 0.1)).toBe(true)
  })

  it('offers the boarding prompt anywhere along the open berth face, and on the lower ghat', () => {
    const landing = boardingPlaces().find((p) => p.id === 'landing')!
    expect(landing.segment).toBeDefined()
    for (let x = PONTOON_X0 + 0.3; x <= PONTOON_X1 - 0.3; x += 0.5) {
      for (const z of [PONTOON_Z1 - 0.3, GHAT_Z1, GHAT_Z1 - 1]) {
        expect(spotDistance(landing, x, z), `prompt at ${x}, ${z}`).toBeLessThanOrEqual(landing.radius)
      }
    }
    // Not from the promenade of the bank 6 m back.
    expect(spotDistance(landing, -44, LANDING_SITE.bankZ - 6)).toBeGreaterThan(landing.radius)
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
        expect(Math.hypot(b.x - a.x, b.z - a.z), `${boat.id} t ${t}`).toBeLessThan(1.25)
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
  // Her gate (yacht) or doors (ferry) slide open over 1.5 s after she makes
  // fast: wait aboard, carried, until they are open before walking out.
  for (let i = 0; i < 40 && (boat.gateAt?.(clock) ?? 1) < 0.9; i += 1) {
    clock += 0.1
    if (rn.carry(x, z, carried)) {
      x = carried.x
      z = carried.z
    }
  }
  expect(boat.gateAt?.(clock) ?? 1, `${boat.id}: gate open at ${boat.stops[to].id}`).toBeGreaterThanOrEqual(0.9)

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

/* ------------------------------------------- direct boarding, all three --- */

describe('boarding is a straight, open walk at every landing', () => {
  const solids = buildFestivalSolids()
  const places = boardingPlaces()
  const blocking = (s: Solid) => s.tag !== 'shore'

  /** Walk due east from (x, z) for up to `n` steps; where it ends. */
  function walkEast(x: number, z: number, n = 600) {
    const m = createPlayerMove()
    for (let i = 0; i < n; i += 1) {
      nav.move(x, z, 0.1, 0, PLAYER_RADIUS, m)
      x = m.x
      z = m.z
    }
    return m
  }

  /** No solid but the unseen water's-edge stop within a body of the line from a to b. */
  function clearLine(ax: number, az: number, bx: number, bz: number): string[] {
    const hits: string[] = []
    const len = Math.hypot(bx - ax, bz - az)
    for (let d = 0; d <= len; d += 0.25) {
      const x = ax + ((bx - ax) * d) / len
      const z = az + ((bz - az) * d) / len
      for (const s of solids) {
        if (!blocking(s)) continue
        const dist =
          s.kind === 'capsule'
            ? segDistance(x, z, s) - s.r
            : s.kind === 'circle'
              ? Math.hypot(s.x - x, s.z - z) - s.r
              : Math.max(Math.abs((x - s.x) * s.cu + (z - s.z) * s.su) - s.hu, Math.abs(-(x - s.x) * s.su + (z - s.z) * s.cu) - s.hv)
        if (dist < PLAYER_RADIUS) hits.push(`${s.tag} at ${x.toFixed(1)}, ${z.toFixed(1)}`)
      }
    }
    return hits
  }

  it('Water Metro: promenade -> hall -> walkway -> gangway -> the boat, one straight lane, no gates', () => {
    const [rx, rz] = WATER_METRO_ROOT
    expect(WM_AFC_GATES).toHaveLength(0)
    expect(WALKWAY_HALF_WIDTH).toBe(GANGWAY_HALF_WIDTH)
    expect(GANGWAY_HALF_WIDTH * 2).toBeGreaterThanOrEqual(5)
    // The line from the promenade to the boarding face, and 2 m either side of it.
    for (const dt of [-2, 0, 2]) {
      expect(clearLine(rx - 5, rz - dt, rx + WM_PONTOON_S1 - 0.05, rz - dt), `lane t ${dt}`).toEqual([])
    }
    const m = walkEast(rx - 5, rz)
    expect(m.x).toBeGreaterThan(rx + WM_PONTOON_S1 - PLAYER_RADIUS - 0.15)
    expect(m.x).toBeLessThanOrEqual(rx + WM_PONTOON_S1 + 0.05)
    expect(Math.abs(m.z - rz)).toBeLessThan(0.35)
    expect(m.y).toBeCloseTo(WM_PONTOON_Y, 4)
    // The prompt is up all the way down the gangway and along the opening.
    const terminal = places.find((p) => p.id === 'terminal')!
    for (let s = WM_GANGWAY_S0; s <= WM_PONTOON_S1; s += 0.5) {
      expect(spotDistance(terminal, rx + s, rz), `prompt at s ${s}`).toBeLessThanOrEqual(terminal.radius)
    }
    for (let t = -WM_BOARDING_HALF; t <= WM_BOARDING_HALF; t += 0.5) {
      expect(spotDistance(terminal, rx + WM_PONTOON_S1 - 0.5, rz - t), `prompt at t ${t}`).toBeLessThanOrEqual(terminal.radius)
    }
    // Rails stay where there is open water and no boat: the pontoon's two ends
    // and the seaward face beyond the opening.
    const railed = (x: number, z: number) => solids.some((s) => s.tag === 'railing' && segDistance(x, z, s) < 0.05)
    expect(railed(rx + WM_PONTOON_S1, rz - (WM_PONTOON_T0 + 0.5))).toBe(true)
    expect(railed(rx + WM_PONTOON_S1, rz - (WM_PONTOON_T1 - 0.5))).toBe(true)
    expect(railed(rx + WM_PONTOON_S1, rz)).toBe(false)
    expect(railed(rx + (WM_PONTOON_S0 + WM_PONTOON_S1) / 2, rz - WM_PONTOON_T1)).toBe(true)
    expect(railed(rx + (WM_PONTOON_S0 + WM_PONTOON_S1) / 2, rz - WM_PONTOON_T0)).toBe(true)
  })

  it('Luxury jetty: promenade -> forecourt -> neck -> head -> the yacht across its open end', () => {
    const [rx, rz] = fromJettyFrame(0, 0)
    for (const dt of [-1.5, 0, 1.5]) {
      expect(clearLine(rx - 5, rz - dt, rx + HEAD_S1 - 0.05, rz - dt), `pier lane t ${dt}`).toEqual([])
    }
    const m = walkEast(rx - 5, rz)
    expect(m.x).toBeGreaterThan(rx + HEAD_S1 - PLAYER_RADIUS - 0.15)
    expect(m.x).toBeLessThanOrEqual(rx + HEAD_S1 + 0.05)
    expect(Math.abs(m.z - rz)).toBeLessThan(0.35)
    // The yachts' step-off spot is on the open end, and the prompt covers the end.
    const jetty = places.find((p) => p.id === 'jetty')!
    for (let t = -HEAD_END_OPEN_HALF; t <= HEAD_END_OPEN_HALF; t += 0.5) {
      const [x, z] = fromJettyFrame(HEAD_S1 - 0.5, t)
      expect(spotDistance(jetty, x, z), `prompt at t ${t}`).toBeLessThanOrEqual(jetty.radius)
    }
    for (const boat of TRIP_BOATS) {
      if (boat.kind !== 'yacht') continue
      const [x, z] = boat.stops[0].stepOff
      expect(jettyHeightAt(x, z), boat.id).not.toBeNull()
      expect(spotDistance(jetty, x, z), boat.id).toBeLessThanOrEqual(jetty.radius)
    }
    // The head's corners and its long sides keep their rails.
    const railed = (s: number, t: number) => {
      const [x, z] = fromJettyFrame(s, t)
      return solids.some((q) => q.tag === 'railing' && segDistance(x, z, q) < 0.05)
    }
    expect(railed(HEAD_S1, 0)).toBe(false)
    expect(railed(HEAD_S1, -5.5)).toBe(true)
    expect(railed(HEAD_S1, 5.5)).toBe(true)
    expect(railed(HEAD_S1 - 4, 6)).toBe(true)
  })
})
