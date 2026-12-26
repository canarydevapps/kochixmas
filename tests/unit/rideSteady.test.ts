/**
 * THE RIDER IS ROCK-STEADY ON A MOVING BOAT (owner, 2026-12-25: "the person
 * is not correct when moving, he flickers -- test it properly while the boat
 * moves").
 *
 * The cause was time, not geometry: the hull was posed at one moment of the
 * shared clock (`serverNow()`, read at priority -1) and the rider and the lens
 * at another (read again some milliseconds later at priority 0, after the
 * rest of the frame's work), by a varying amount each frame. At 10 m/s every
 * millisecond is a centimetre of rider against deck. `trips/frameClock`
 * latches ONE boat time per frame; everything in the frame reads it.
 *
 * Simulated here, in plain node, frame by frame with an uneven frame rate,
 * a shared clock that is read at different moments within each frame and is
 * corrected underneath (the time sync's slews):
 *   - a rider seated on a yacht's sun deck at full canal speed and through
 *     the D7/D8 U-turn keeps the same deck point under the hull AS DRAWN to
 *     within a millimetre, every frame; read off the raw clock instead, the
 *     same simulation shows centimetres (so the test can see the bug);
 *   - the chase lens's distance to the rider moves smoothly: no spikes;
 *   - boarding by E and stepping off through the gate are each ONE clean
 *     transition (deck <-> pier), never flip-flopping;
 *   - the boats' gates and doors open only alongside, on the timetable, and
 *     the walk ashore is blocked while they are shut.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const fakeClock = vi.hoisted(() => ({ ms: 0 }))
vi.mock('../../src/net/serverClock', () => ({ serverNow: () => fakeClock.ms }))

import { createGroundSample, createPlayerMove, getPlayerNav } from '../../src/world/navigation/playerNav'
import { resetTripClock, tickTripClock, tripClock } from '../../src/world/marine/trips/frameClock'
import { createRideNav, GATE_PASSABLE, walkAreaAt } from '../../src/world/marine/trips/ride'
import { FERRY_TRIP, TRIP_BOATS, TRIP_WATER_Y, toLocal, YACHT_TRIP, YACHT_TRIPS, type TripPose } from '../../src/world/marine/trips/tripBoats'
import { CANAL_SPEED, ROTATION, TURN_X } from '../../src/world/marine/trips/route'
import { TRIP_YACHTS } from '../../src/world/marine/trips/yachtTrip'
import {
  createFollowCamera,
  FOLLOW_CAMERA,
  snapFollowCamera,
  updateFollowCamera,
  type FollowCameraConfig,
  type FollowCameraInput,
} from '../../src/world/avatar/camera/followCamera'
import { carryFollowCamera, createRideView, rideCameraConfig } from '../../src/world/avatar/camera/rideView'
import { overSpan, spanLensY, type SpanLens } from '../../src/world/marine/trips/spanLens'
import { BOAT_OPENING, DECK_WORLD_Y } from '../../src/world/marine/bridge/bridgeGeometry'

const nav = getPlayerNav()
const pose = (): TripPose => ({ x: 0, z: 0, yaw: 0, docked: -1, heading: 0 })

/** A small deterministic PRNG, so a failure reproduces. */
function prng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const Y = TRIP_YACHTS[0]
/** Clock (seconds, cycle 0) yacht 0 is alongside the landing, a few seconds into her dwell. */
const AT_LANDING = Y.departJetty + Y.arriveLanding + 4

describe('the frame clock', () => {
  beforeEach(() => resetTripClock())

  it('gives every reader in a frame the same boat time, eased onto the shared clock', () => {
    fakeClock.ms = 1_000_000
    tickTripClock(0, 1 / 60)
    const a = tripClock()
    fakeClock.ms += 7 // the frame's work between the hull and the rider
    expect(tripClock()).toBe(a)
    // A 40 ms correction of the shared clock is taken over about a second, not in one frame.
    let wall = 1_000_000
    let worstStep = 0
    let last = a
    for (let f = 1; f < 240; f += 1) {
      wall += 1000 / 60
      fakeClock.ms = wall + (f > 60 ? 40 : 0)
      tickTripClock(f / 60, 1 / 60)
      worstStep = Math.max(worstStep, Math.abs(tripClock() - last - 1 / 60))
      last = tripClock()
    }
    expect(worstStep).toBeLessThan(0.002)
    expect(Math.abs(tripClock() - fakeClock.ms / 1000)).toBeLessThan(0.003)
  })

  it('holds through a very slow frame: a second of work between the hull and the rider changes nothing', () => {
    fakeClock.ms = 1_000_000
    tickTripClock(0, 1 / 60)
    fakeClock.ms += 1000
    tickTripClock(1, 1)
    const hull = tripClock()
    fakeClock.ms += 1200
    expect(tripClock()).toBe(hull)
    // But with nobody ticking it, it gives way to the shared clock.
    fakeClock.ms += 10_000
    expect(tripClock()).toBeCloseTo(fakeClock.ms / 1000, 6)
  })
})

describe('riding a yacht at full speed and through the U-turn', () => {
  beforeEach(() => resetTripClock())

  /**
   * One ride: board at the landing, then frame by frame on to the U-turn and
   * back down the south lane. `latched` false reads the raw shared clock for
   * the rider (the old bug), true the frame clock.
   */
  function ride(latched: boolean) {
    const rand = prng(7)
    let wall = AT_LANDING * 1000
    fakeClock.ms = wall
    tickTripClock(0, 0)
    const clock = () => (latched ? tripClock() : fakeClock.ms / 1000)
    const rn = createRideNav(nav, clock)
    const carried = { x: 0, z: 0 }
    let [x, z] = Y.landingBerth ? YACHT_TRIP.stops[1].stepOff : [0, 0]
    expect(rn.board(YACHT_TRIP)).toBe(true)
    expect(rn.carry(x, z, carried)).toBe(true)
    x = carried.x
    z = carried.z

    const view = createRideView()
    rn.rideView(view)
    const rig = createFollowCamera(FOLLOW_CAMERA, view.homeYaw)
    const cfg: FollowCameraConfig = { ...FOLLOW_CAMERA }
    const input: FollowCameraInput = {
      x: 0, y: 0, z: 0, groundY: TRIP_WATER_Y, heading: view.homeYaw, speed: 0, topSpeed: 5.4, zoom: 0, time: 0,
      groundAt: () => TRIP_WATER_Y,
    }
    const feed = () => {
      const chase = view.chase!
      rideCameraConfig(FOLLOW_CAMERA, chase, cfg)
      input.x = chase.aimX
      input.y = chase.aimY
      input.z = chase.aimZ
    }
    feed()
    snapFollowCamera(rig, cfg, input)

    const drawn = pose()
    const l = { x: 0, z: 0 }
    let local0: { x: number; z: number } | null = null
    let worstSlip = 0
    let topSpeed = 0
    let sawTurn = false
    const dists: number[] = []
    let lastX = 0
    let lastZ = 0
    let lastT = 0
    for (let f = 1; f < 60 * 75; f += 1) {
      // An uneven frame: 7 to 50 ms, and now and then a long one.
      const dt = rand() < 0.02 ? 0.09 : 0.007 + rand() * 0.043
      wall += dt * 1000
      // The time sync corrects the shared clock now and then (20-40 ms slews).
      const slew = f % 600 === 300 ? 30 : f % 900 === 450 ? -25 : 0
      fakeClock.ms = wall + slew
      // Priority -2: the hull is posed and drawn at the frame's boat time.
      tickTripClock(f, dt)
      const tHull = tripClock()
      YACHT_TRIP.poseAt(tHull, drawn)
      // ...the rest of the frame's work, then the controller (priority 0).
      fakeClock.ms += rand() * 9
      if (rn.carry(x, z, carried)) {
        x = carried.x
        z = carried.z
      }
      rn.rideView(view)
      carryFollowCamera(rig, view)
      feed()
      input.time += dt
      updateFollowCamera(rig, cfg, input, dt)

      // The rider's deck point under the hull as it is DRAWN this frame.
      toLocal(drawn, x, z, l)
      if (drawn.docked < 0) {
        if (!local0) local0 = { x: l.x, z: l.z }
        worstSlip = Math.max(worstSlip, Math.hypot(l.x - local0.x, l.z - local0.z))
        if (lastT > 0) topSpeed = Math.max(topSpeed, Math.hypot(drawn.x - lastX, drawn.z - lastZ) / (tHull - lastT))
        if (drawn.x < TURN_X + 8) sawTurn = true
        dists.push(Math.hypot(rig.x - x, rig.z - z, rig.y - (TRIP_WATER_Y + 3.6)))
      }
      lastX = drawn.x
      lastZ = drawn.z
      lastT = tHull
    }
    return { worstSlip, topSpeed, sawTurn, dists }
  }

  it('keeps the rider on the same deck point of the hull as drawn, within 1 mm, every frame', () => {
    const r = ride(true)
    expect(r.sawTurn, 'rode through the D7/D8 U-turn').toBe(true)
    expect(r.topSpeed, 'at full canal speed').toBeGreaterThan(CANAL_SPEED * 0.9)
    expect(r.worstSlip).toBeLessThan(0.001)
  })

  it('(the old way, the raw clock read twice a frame, slips by centimetres: the bug the test is for)', () => {
    const r = ride(false)
    expect(r.worstSlip).toBeGreaterThan(0.02)
  })

  it('moves the lens smoothly with the rider: no frame-to-frame spikes in its distance', () => {
    const { dists } = ride(true)
    // Settled after the first second of the ride.
    const steps = dists.slice(60).map((d, i, a) => (i ? Math.abs(d - a[i - 1]) : 0))
    const worst = Math.max(...steps)
    expect(worst).toBeLessThan(0.02)
  })
})

describe('the chase lens under the Rainbow Bridge', () => {
  // The full rig on the real ground (whose height over the span is the DECK),
  // for every boat, both ways under the bridge, at rest zoom and zoomed out.
  for (const boat of TRIP_BOATS) {
    for (const zoom of [0, 2, 4, 8]) {
      it(`${boat.id}, zoom +${zoom} m: never jumps, never in the deck`, () => {
        const g = createGroundSample()
        const span: SpanLens = { over: false }
        const dt = 1 / 60
        let passes = 0
        let clock = 0
        const p = pose()
        while (boat.poseAt(clock, p).docked !== 1 || (boat.gateAt?.(clock) ?? 1) < 1) clock += 0.1
        for (const start of [clock, boat.nextArrivalAt(1, clock + 60) - 30]) {
          clock = start
          const rn = createRideNav(nav, () => clock)
          const view = createRideView()
          const carried = { x: 0, z: 0 }
          // Aboard at the landing; or put aboard there and the clock moved on to the way out.
          clock = boat.nextArrivalAt(1, start - 60) + 4
          expect(rn.board(boat)).toBe(true)
          rn.carry(0, 0, carried)
          clock = start
          rn.carry(carried.x, carried.z, carried)
          rn.rideView(view)
          const rig = createFollowCamera(FOLLOW_CAMERA, view.homeYaw)
          const cfg: FollowCameraConfig = { ...FOLLOW_CAMERA }
          const input: FollowCameraInput = {
            x: 0, y: 0, z: 0, groundY: view.floorY, heading: view.homeYaw, speed: 0, topSpeed: 5.4, zoom, time: 0,
            groundAt: (x, z) => (overSpan(x, z) ? Number.NEGATIVE_INFINITY : nav.groundAt(x, z, g).y),
          }
          const feed = () => {
            rideCameraConfig(FOLLOW_CAMERA, view.chase!, cfg)
            input.x = view.chase!.aimX
            input.y = view.chase!.aimY
            input.z = view.chase!.aimZ
          }
          feed()
          snapFollowCamera(rig, cfg, input)
          let last = Number.NaN
          for (let f = 0; f < 60 * 75; f += 1) {
            clock += dt
            rn.carry(carried.x, carried.z, carried)
            rn.rideView(view)
            carryFollowCamera(rig, view)
            feed()
            input.time += dt
            updateFollowCamera(rig, cfg, input, dt)
            const y = spanLensY(span, rig.x, rig.y, rig.z)
            if (f > 60) expect(Math.abs(y - last), `lens step at x ${rig.x.toFixed(1)}, y ${y.toFixed(2)}`).toBeLessThan(0.12)
            last = y
            if (rig.x > BOAT_OPENING.xMin && rig.x < BOAT_OPENING.xMax && rig.z > BOAT_OPENING.zMin && rig.z < BOAT_OPENING.zMax) {
              passes += 1
              expect(y < BOAT_OPENING.soffitY - 0.2 || y > DECK_WORLD_Y + 1, `lens in the deck: y ${y.toFixed(2)}`).toBe(true)
            }
          }
        }
        expect(passes, 'went under the bridge').toBeGreaterThan(60)
      })
    }
  }
})

describe('boarding and stepping off: one clean transition each', () => {
  beforeEach(() => resetTripClock())

  it('E boards onto the deck, the ride stays on the deck, and the open gate puts the body on the pier once', () => {
    let clock = AT_LANDING
    const rn = createRideNav(nav, () => clock)
    const carried = { x: 0, z: 0 }
    const g = createGroundSample()
    const m = createPlayerMove()
    let [x, z] = YACHT_TRIP.stops[1].stepOff
    expect(rn.board(YACHT_TRIP)).toBe(true)
    rn.carry(x, z, carried)
    x = carried.x
    z = carried.z
    const deckY = TRIP_WATER_Y + YACHT_TRIP.areas[0].y
    let aboardFlips = 0
    let wasAboard = true
    const p = pose()
    // Ride on to the jetty: 60 fps, the body standing still.
    let home = false
    for (let f = 0; f < 60 * ROTATION && !home; f += 1) {
      clock += 1 / 60
      if (rn.carry(x, z, carried)) {
        x = carried.x
        z = carried.z
      }
      rn.groundAt(x, z, g)
      expect(Math.abs(g.y - deckY), `deck height at frame ${f}`).toBeLessThan(0.05)
      const aboard = rn.ride.boat !== null
      if (aboard !== wasAboard) aboardFlips += 1
      wasAboard = aboard
      YACHT_TRIP.poseAt(clock, p)
      if (p.docked === 0 && (YACHT_TRIP.gateAt?.(clock) ?? 0) >= GATE_PASSABLE) home = true
    }
    expect(home, 'reached the jetty with her gate open').toBe(true)
    expect(aboardFlips).toBe(0)
    // Walk out through the open gate (port side at the jetty).
    const stop = YACHT_TRIP.stops[0]
    const local = { x: 0, z: 0 }
    let ashoreAt = -1
    const ys: number[] = []
    for (let f = 0; f < 60 && ashoreAt < 0; f += 1) {
      clock += 1 / 60
      rn.carry(x, z, carried)
      x = carried.x
      z = carried.z
      YACHT_TRIP.poseAt(clock, p)
      const step = 0.08
      const dx = Math.cos(p.yaw) * stop.side * step
      const dz = -Math.sin(p.yaw) * stop.side * step
      rn.move(x, z, dx, dz, 0.3, m)
      x = m.x
      z = m.z
      ys.push(m.y)
      if (!rn.ride.boat) ashoreAt = f
      toLocal(p, x, z, local)
    }
    expect(ashoreAt, 'stepped ashore through the gate').toBeGreaterThanOrEqual(0)
    // Exactly one change of floor: deck ... deck, then the pier.
    const changes = ys.slice(1).filter((y, i) => Math.abs(y - ys[i]) > 0.3).length
    expect(changes).toBe(1)
    expect(ys[ys.length - 1]).toBeLessThan(deckY - 1)
  })
})

describe('the gates and doors, on the timetable', () => {
  it('open only alongside: shut under way, open through the dwell, shut again before she leaves', () => {
    const p = pose()
    for (const boat of TRIP_BOATS) {
      expect(boat.gateAt, `${boat.id} has gates`).toBeDefined()
      let openSeen = false
      for (let t = 0; t < ROTATION; t += 0.25) {
        boat.poseAt(t, p)
        const g = boat.gateAt!(t)
        if (p.docked < 0) expect(g, `${boat.id} t ${t} under way`).toBe(0)
        if (g >= 1) openSeen = true
        // Shut 2 s before she casts off.
        if (p.docked >= 0 && boat.nextDepartureAt(t) - t < 2) expect(g).toBe(0)
      }
      expect(openSeen, `${boat.id} opens at a stop`).toBe(true)
    }
  })

  it('blocks the way ashore while shut, and lets people through while open', () => {
    const p = pose()
    for (const boat of [YACHT_TRIPS[0], YACHT_TRIPS[3], FERRY_TRIP]) {
      // Find a moment alongside the landing with the gate still opening (E boards, the rail still blocks) and one with it open.
      let shut = -1
      let open = -1
      for (let t = 0; t < ROTATION && (shut < 0 || open < 0); t += 0.05) {
        boat.poseAt(t, p)
        if (p.docked !== 1) continue
        const g = boat.gateAt!(t)
        if (g > 0 && g < 0.5 && shut < 0) shut = t
        if (g >= 1 && open < 0) open = t
      }
      expect(shut).toBeGreaterThanOrEqual(0)
      expect(open).toBeGreaterThanOrEqual(0)
      for (const [t, through] of [
        [shut, false],
        [open, true],
      ] as const) {
        const rn = createRideNav(nav, () => t)
        const carried = { x: 0, z: 0 }
        const [sx, sz] = boat.stops[1].stepOff
        expect(rn.board(boat)).toBe(true)
        rn.carry(sx, sz, carried)
        let x = carried.x
        let z = carried.z
        boat.poseAt(t, p)
        const m = createPlayerMove()
        const side = boat.stops[1].side
        for (let k = 0; k < 120 && rn.ride.boat; k += 1) {
          rn.move(x, z, Math.cos(p.yaw) * side * 0.08, -Math.sin(p.yaw) * side * 0.08, 0.3, m)
          x = m.x
          z = m.z
        }
        expect(rn.ride.boat === null, `${boat.id} at ${t.toFixed(2)} ${through ? 'open' : 'shut'}`).toBe(through)
      }
    }
  })

  it("a ferry doorway is walkable only while her doors are open", () => {
    const door = FERRY_TRIP.areas.find((a) => a.gate)!
    expect(door).toBeDefined()
    const cx = (door.x0 + door.x1) / 2
    const cz = (door.z0 + door.z1) / 2
    expect(walkAreaAt(FERRY_TRIP.areas, cx, cz, 0)).not.toBe(door)
    expect(walkAreaAt(FERRY_TRIP.areas, cx, cz, 1)).toBe(door)
  })
})
