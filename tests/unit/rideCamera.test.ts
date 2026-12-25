/**
 * Riding the Water Metro ferry: the camera, the seat, the deck as drawn, the
 * prompt, and the near-only cabin furniture.
 *
 * The owner's complaint: aboard the ferry the third-person lens sat jammed
 * under the cabin ceiling, in the seats and the glazing, and you could not see
 * the world. What is checked here, in plain node, on the real ride nav and the
 * real follow-camera rig:
 *   - a whole crossing with the ferry's chase view: the lens is never inside
 *     the boat (hull, cabin, wheelhouse), always well above the water, and
 *     rides WITH the boat (it does not trail astern or swing as she turns);
 *   - the E prompt seats the player in the clear vestibule, facing the bow;
 *     getting off faces them up the pier;
 *   - the deck height follows the boat's live heave and roll;
 *   - `carryFollowCamera` moves the rig rigidly;
 *   - the prompt says where you are going, how long, and how to get off;
 *   - the interior detail that the fleet drops when no camera is near is ONLY
 *     cabin furniture, at the end of the merged geometry.
 */

import { describe, expect, it } from 'vitest'

import { buildPlayerNav, createGroundSample } from '../../src/world/navigation/playerNav'
import { createRideNav } from '../../src/world/marine/trips/ride'
import {
  FERRY_CAMERA,
  FERRY_SEAT,
  FERRY_TRIP,
  aboardLabel,
  areaAt,
  deckWorldY,
  toLocal,
  toWorld,
  TRIP_WATER_Y,
  type TripPose,
} from '../../src/world/marine/trips/tripBoats'
import {
  createFollowCamera,
  FOLLOW_CAMERA,
  snapFollowCamera,
  updateFollowCamera,
  type FollowCameraConfig,
  type FollowCameraInput,
} from '../../src/world/avatar/camera/followCamera'
import {
  CHASE_ZOOM_GAIN,
  carryFollowCamera,
  createRideView,
  rideCameraConfig,
} from '../../src/world/avatar/camera/rideView'
import { FERRY_TRIM } from '../../src/world/marine/watermetro/ferryLive'
import { FERRY_WALK_AREAS, ferryDetailStart, ferryParts } from '../../src/world/marine/watermetro/ferryModel'
import { merge } from '../../src/world/marine/jetty/jettyGeometry'
import { WM_FERRY } from '../../src/world/marine/watermetro/waterMetroSite'

const nav = buildPlayerNav()
const pose = (): TripPose => ({ x: 0, z: 0, yaw: 0, docked: -1, heading: 0 })

/** A clock at which the ferry has just come alongside `stop` (so a whole dwell is ahead). */
function alongside(stop: number): number {
  const p = pose()
  let wasAway = false
  for (let t = 0; t < 7200; t += 0.5) {
    FERRY_TRIP.poseAt(t, p)
    if (p.docked !== stop) wasAway = true
    else if (wasAway) return t + 1
  }
  throw new Error(`the ferry never comes alongside stop ${stop}`)
}

/** The boat's solid envelope, boat-local: hull to the wheelhouse roof, plus margin. */
const HALF_BEAM = WM_FERRY.beam / 2 + 0.25
const HALF_LENGTH = WM_FERRY.length / 2 + 0.25
const TOP = 4.9 // wheelhouse roof 4.65 over the waterline, plus margin (the thin mast aside)

describe('riding the Water Metro: the camera', () => {
  it('declares a chase view whose shortest, lowest boom still clears the roof', () => {
    const c = FERRY_CAMERA
    // From any side, the shortest boom puts the lens past the hull's end.
    expect(c.minDistance - Math.abs(c.pivot[2])).toBeGreaterThan(WM_FERRY.length / 2 + 0.5)
    expect(c.minDistance).toBeLessThan(c.distance)
    expect(c.distance).toBeLessThan(c.maxDistance)
    // Lens height over the pivot at the lowest pitch and shortest boom.
    const lowest = c.pivot[1] + Math.sin(c.pitchMin) * c.minDistance
    expect(lowest).toBeGreaterThan(3.9)
  })

  it('a whole crossing: the lens never enters the boat, stays up over the water, and rides with her', () => {
    let clock = alongside(0)
    const rn = createRideNav(nav, () => clock)
    const view = createRideView()
    const carried = { x: 0, z: 0 }
    const [sx, sz] = FERRY_TRIP.stops[0].stepOff
    let x = sx
    let z = sz

    expect(rn.board(FERRY_TRIP)).toBe(true)
    expect(rn.carry(x, z, carried)).toBe(true)
    x = carried.x
    z = carried.z
    expect(rn.rideView(view)).toBe(true)
    expect(view.boarded).toBe(true)
    expect(view.chase).not.toBeNull()

    const rig = createFollowCamera(FOLLOW_CAMERA, view.homeYaw)
    const cfg: FollowCameraConfig = { ...FOLLOW_CAMERA }
    const input: FollowCameraInput = {
      x: 0,
      y: 0,
      z: 0,
      groundY: TRIP_WATER_Y,
      heading: view.homeYaw,
      speed: 0,
      topSpeed: 5.4,
      zoom: 0,
      time: 0,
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
    rig.orbitPitch = FERRY_CAMERA.pitch
    snapFollowCamera(rig, cfg, input)

    const p = pose()
    const l = { x: 0, z: 0 }
    const dt = 1 / 60
    let underway = 0
    let worstInside = 0
    let lowest = Infinity
    let driftMax = 0
    let lastLocal: { x: number; z: number } | null = null
    let maxYawSeen = 0
    const yaw0 = rig.yaw.value
    let arrived = false
    for (let frame = 0; frame < 60 * 900 && !arrived; frame += 1) {
      clock += dt
      input.time += dt
      if (rn.carry(x, z, carried)) {
        x = carried.x
        z = carried.z
      }
      rn.rideView(view)
      expect(view.aboard).toBe(true)
      carryFollowCamera(rig, view)
      feed()
      updateFollowCamera(rig, cfg, input, dt)

      FERRY_TRIP.poseAt(clock, p)
      if (p.docked < 0) underway += 1
      if (p.docked === 1 && underway > 0) arrived = true

      // The lens, boat-local.
      toLocal(p, rig.x, rig.z, l)
      const ly = rig.y - TRIP_WATER_Y
      const inside = Math.abs(l.x) < HALF_BEAM && Math.abs(l.z) < HALF_LENGTH && ly < TOP
      if (inside) worstInside += 1
      lowest = Math.min(lowest, ly)
      // Riding with her: once settled, the lens's place ON THE BOAT barely moves.
      if (frame > 120) {
        if (lastLocal) driftMax = Math.max(driftMax, Math.hypot(l.x - lastLocal.x, l.z - lastLocal.z))
        lastLocal = { x: l.x, z: l.z }
      }
      maxYawSeen = Math.max(maxYawSeen, Math.abs(rig.yaw.value - yaw0))
    }
    expect(arrived, 'reached the far stop').toBe(true)
    expect(underway).toBeGreaterThan(60 * 20)
    expect(worstInside, 'frames with the lens inside the boat').toBe(0)
    expect(lowest).toBeGreaterThan(4)
    // Under 2 cm a frame of slide over the boat: it is carried, not chasing.
    expect(driftMax).toBeLessThan(0.02)
    // The ferry turns on the crossing and the orbit turned with her.
    expect(maxYawSeen).toBeGreaterThan(0.2)
  })

  it('zooms with the wheel on a bigger step, inside the profile range', () => {
    const cfg = rideCameraConfig(FOLLOW_CAMERA, { ...createRideView().chaseStore, ...FERRY_CAMERA, aimX: 0, aimY: 0, aimZ: 0 }, { ...FOLLOW_CAMERA })
    expect(cfg.shoulderOffset).toBe(0)
    expect(cfg.aimHeight).toBe(0)
    expect(cfg.distance).toBe(FERRY_CAMERA.distance)
    expect(CHASE_ZOOM_GAIN).toBeGreaterThan(1)
  })
})

describe('carryFollowCamera', () => {
  it('moves the rig rigidly with the boat and turns the orbit with her', () => {
    const rig = createFollowCamera(FOLLOW_CAMERA, 0)
    rig.posX.value = rig.x = 10
    rig.posZ.value = rig.z = 0
    rig.look.x.value = rig.lookX = 0
    rig.look.z.value = rig.lookZ = 0
    const view = createRideView()
    view.fromX = 0
    view.fromZ = 0
    view.toX = 5
    view.toZ = 5
    view.turn = Math.PI / 2
    carryFollowCamera(rig, view)
    // (10, 0) about the origin by +90 deg in the boats' convention -> (0, -10), then +(5, 5).
    expect(rig.x).toBeCloseTo(5, 9)
    expect(rig.z).toBeCloseTo(-5, 9)
    expect(rig.posX.value).toBeCloseTo(5, 9)
    expect(rig.lookX).toBeCloseTo(5, 9)
    expect(rig.lookZ).toBeCloseTo(5, 9)
    expect(rig.orbitYaw).toBeCloseTo(Math.PI / 2, 9)
    expect(rig.yaw.value).toBeCloseTo(Math.PI / 2, 9)
    // The camera's offset from the aim keeps its length.
    expect(Math.hypot(rig.x - rig.lookX, rig.z - rig.lookZ)).toBeCloseTo(10, 9)
  })

  it('turns a facing the same way the boat turns', () => {
    // The bow at yaw is (sin yaw, cos yaw); heading h faces (-sin h, -cos h): h = yaw + pi.
    const yaw = 0.7
    const h = yaw + Math.PI
    expect(-Math.sin(h)).toBeCloseTo(Math.sin(yaw), 9)
    expect(-Math.cos(h)).toBeCloseTo(Math.cos(yaw), 9)
  })
})

describe('riding the Water Metro: the seat, the deck, the prompt', () => {
  it('the E prompt seats the player in the clear vestibule, facing the bow', () => {
    const clock = alongside(0)
    const rn = createRideNav(nav, () => clock)
    const view = createRideView()
    const out = { x: 0, z: 0 }
    const [sx, sz] = FERRY_TRIP.stops[0].stepOff
    rn.board(FERRY_TRIP)
    rn.carry(sx, sz, out)
    expect(rn.ride.lx).toBeCloseTo(FERRY_SEAT.at[0], 9)
    expect(rn.ride.lz).toBeCloseTo(FERRY_SEAT.at[1], 9)
    // On the walkable deck, in the vestibule, clear of every wall by a metre and the bench rows.
    const v = FERRY_WALK_AREAS.vestibule
    expect(areaAt(FERRY_TRIP.areas, rn.ride.lx, rn.ride.lz)).not.toBeNull()
    expect(rn.ride.lx - v.x0).toBeGreaterThan(1)
    expect(v.x1 - rn.ride.lx).toBeGreaterThan(1)
    expect(rn.ride.lz).toBeGreaterThan(v.z0 + 0.5)
    expect(v.z1 - rn.ride.lz).toBeGreaterThan(0.5)
    rn.rideView(view)
    expect(view.boarded).toBe(true)
    const p = FERRY_TRIP.poseAt(clock, pose())
    expect(Math.cos(view.faceHeading - (p.yaw + Math.PI))).toBeCloseTo(1, 9)
    expect(Math.cos(view.homeYaw - (p.yaw + Math.PI))).toBeCloseTo(1, 9)
    // One-shot.
    rn.carry(out.x, out.z, out)
    rn.rideView(view)
    expect(view.boarded).toBe(false)
  })

  it('getting off faces the player up the pier, away from the boat', () => {
    let clock = alongside(0)
    const rn = createRideNav(nav, () => clock)
    const view = createRideView()
    const out = { x: 0, z: 0 }
    const [sx, sz] = FERRY_TRIP.stops[0].stepOff
    rn.board(FERRY_TRIP)
    rn.carry(sx, sz, out)
    clock += 0.5
    rn.carry(out.x, out.z, out)
    expect(rn.getOff()).toBe(true)
    rn.carry(out.x, out.z, out)
    expect(rn.ride.boat).toBeNull()
    expect(rn.rideView(view)).toBe(true)
    expect(view.left).toBe(true)
    expect(view.aboard).toBe(false)
    const p = FERRY_TRIP.poseAt(clock, pose())
    const door = { x: 0, z: 0 }
    toWorld(p, FERRY_TRIP.stops[0].door[0], FERRY_TRIP.stops[0].door[1], door)
    // Facing (-sin h, -cos h) points from the boat's door toward the pier spot.
    const fx = -Math.sin(view.faceHeading)
    const fz = -Math.cos(view.faceHeading)
    const ex = out.x - door.x
    const ez = out.z - door.z
    expect((fx * ex + fz * ez) / Math.hypot(ex, ez)).toBeGreaterThan(0.99)
    expect(rn.rideView(view)).toBe(false)
  })

  it('stands the body on the deck as drawn: heave and roll lift it', () => {
    const clock = alongside(0)
    const rn = createRideNav(nav, () => clock)
    const out = { x: 0, z: 0 }
    const g = createGroundSample()
    const [sx, sz] = FERRY_TRIP.stops[0].stepOff
    rn.board(FERRY_TRIP)
    rn.carry(sx, sz, out)
    rn.groundAt(out.x, out.z, g)
    const still = g.y
    const area = areaAt(FERRY_TRIP.areas, rn.ride.lx, rn.ride.lz)!
    expect(still).toBeCloseTo(deckWorldY(area), 6)
    try {
      FERRY_TRIM[0].heave = 0.3
      FERRY_TRIM[0].roll = 0.05
      rn.groundAt(out.x, out.z, g)
      expect(g.y).toBeCloseTo(still + 0.3 + rn.ride.lx * Math.sin(0.05), 6)
      expect(g.standable).toBe(true)
    } finally {
      FERRY_TRIM[0].heave = 0
      FERRY_TRIM[0].roll = 0
    }
  })

  it('the prompt says where to, how long, and how to get off', () => {
    const p = pose()
    const t0 = alongside(0)
    FERRY_TRIP.poseAt(t0, p)
    const docked = aboardLabel(FERRY_TRIP, p, t0)
    expect(docked).toMatch(/^Get off at the Water Metro terminal · leaves for .+ in \d+:\d\d$/)
    let t = t0
    while (FERRY_TRIP.poseAt(t, p).docked >= 0) t += 1
    t += 5
    FERRY_TRIP.poseAt(t, p)
    const under = aboardLabel(FERRY_TRIP, p, t)
    expect(under).toMatch(/^On the Water Metro to .+ · arriving in \d+:\d\d · drag to look around$/)
    // Just cast off she is making for the FAR stop (the timetable still names
    // the berth she is leaving while she crabs off and pivots).
    expect(under.startsWith(`On the Water Metro to ${FERRY_TRIP.stops[1].name} ·`)).toBe(true)
    for (let k = t; FERRY_TRIP.poseAt(k, p).docked < 0; k += 2) expect(p.heading).toBe(1)
  })
})

describe('the ferry cabin furniture is near-only', () => {
  it('is the tail of the merged structure, all of it inside the cabin, and worth dropping', () => {
    const parts = ferryParts()
    const start = ferryDetailStart(parts)
    const g = merge(parts.structure)
    const pos = g.getAttribute('position')
    expect(start).toBeGreaterThan(0)
    expect(start).toBeLessThan(pos.count)
    expect(start % 3).toBe(0)
    // A real saving: at least a fifth of the structure's triangles.
    expect((pos.count - start) / pos.count).toBeGreaterThan(0.2)
    const c = FERRY_WALK_AREAS.cabin
    for (let i = start; i < pos.count; i += 1) {
      expect(Math.abs(pos.getX(i))).toBeLessThanOrEqual(c.x1 + 0.01)
      expect(pos.getZ(i)).toBeGreaterThanOrEqual(c.z0 - 0.15)
      expect(pos.getZ(i)).toBeLessThanOrEqual(c.z1 + 0.1)
      expect(pos.getY(i)).toBeGreaterThanOrEqual(1.3)
      expect(pos.getY(i)).toBeLessThanOrEqual(3.75)
    }
    g.dispose()
  })
})
