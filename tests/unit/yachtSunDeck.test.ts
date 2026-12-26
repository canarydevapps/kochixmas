/**
 * THE YACHT RIDE ON HER SUN DECK (owner, 2026-12-25: "in cruise boat, not
 * need inside, can direct enter to top and view the view of the world").
 *
 *   - Her walk zone is the flybridge sun deck only, up in the open: no body
 *     room overlaps any furniture, rail, post or console of the built model,
 *     and nothing at all stands over the open deck (sky, not canvas).
 *   - Boarding by E puts the rider straight up there; the ride carries them
 *     the whole way on it, at the sun deck's height; E at the far stop puts
 *     them ashore on standable ground.
 *   - Walking about up there never leaves the deck, however hard you push.
 */

import { describe, expect, it } from 'vitest'
import { createGroundSample, createPlayerMove, getPlayerNav } from '../../src/world/navigation/playerNav'
import { createRideNav } from '../../src/world/marine/trips/ride'
import {
  areaAt,
  toLocal,
  TRIP_WATER_Y,
  YACHT_CAMERA,
  YACHT_SEAT,
  YACHT_TRIP,
  type TripPose,
} from '../../src/world/marine/trips/tripBoats'
import { YACHT_DEPART_JETTY } from '../../src/world/marine/trips/yachtTrip'
import {
  createFollowCamera,
  FOLLOW_CAMERA,
  snapFollowCamera,
  updateFollowCamera,
  type FollowCameraConfig,
  type FollowCameraInput,
} from '../../src/world/avatar/camera/followCamera'
import { carryFollowCamera, createRideView, rideCameraConfig } from '../../src/world/avatar/camera/rideView'
import { buildBoatGeometry } from '../../src/world/marine/yacht/yachtGeometry'
import { FLYBRIDGE_DECK, luxuryBoat, TRIP_BOAT_ID } from '../../src/world/marine/yacht/yachtSite'

const nav = getPlayerNav()
const pose = (): TripPose => ({ x: 0, z: 0, yaw: 0, docked: -1, heading: 0 })
const SUN = FLYBRIDGE_DECK.sunDeck

type Tri = readonly [number, number, number, number, number, number, number, number, number]

/** Every triangle of her model (body and glass), her local frame. */
function modelTriangles(): Tri[] {
  const built = buildBoatGeometry(TRIP_BOAT_ID)
  const out: Tri[] = []
  for (const g of [built.body, built.glass]) {
    const pos = g.getAttribute('position')
    const index = g.getIndex()
    const tri = index ? index.count / 3 : pos.count / 3
    const at = (k: number) => (index ? index.getX(k) : k)
    for (let t = 0; t < tri; t += 1) {
      const [a, b, c] = [at(t * 3), at(t * 3 + 1), at(t * 3 + 2)]
      out.push([pos.getX(a), pos.getY(a), pos.getZ(a), pos.getX(b), pos.getY(b), pos.getZ(b), pos.getX(c), pos.getY(c), pos.getZ(c)])
    }
  }
  return out
}

/** Height of the highest model surface straight under (x, z) at or below `top`, or -Infinity. */
function floorUnder(tris: readonly Tri[], x: number, z: number, top: number): number {
  let best = -Infinity
  for (const t of tris) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = t
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
    if (Math.abs(d) < 1e-12) continue
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d
    const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d
    const w = 1 - u - v
    if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue
    const y = u * ay + v * by + w * cy
    if (y <= top && y > best) best = y
  }
  return best
}

/** Every point of every triangle of her model, sampled on a barycentric grid of about 8 cm. */
function modelPoints(): Float64Array {
  const built = buildBoatGeometry(TRIP_BOAT_ID)
  const out: number[] = []
  for (const g of [built.body, built.glass]) {
    const pos = g.getAttribute('position')
    const index = g.getIndex()
    const tri = index ? index.count / 3 : pos.count / 3
    const at = (k: number) => (index ? index.getX(k) : k)
    for (let t = 0; t < tri; t += 1) {
      const a = at(t * 3)
      const b = at(t * 3 + 1)
      const c = at(t * 3 + 2)
      // Only what stands on the fly deck matters here.
      if (Math.max(pos.getY(a), pos.getY(b), pos.getY(c)) < 3.62) continue
      if (Math.min(pos.getZ(a), pos.getZ(b), pos.getZ(c)) > 0.5) continue
      const edge = (p: number, q: number) => Math.hypot(pos.getX(p) - pos.getX(q), pos.getY(p) - pos.getY(q), pos.getZ(p) - pos.getZ(q))
      const N = Math.max(2, Math.min(120, Math.ceil(Math.max(edge(a, b), edge(b, c), edge(c, a)) / 0.08)))
      for (let i = 0; i <= N; i += 1) {
        for (let j = 0; i + j <= N; j += 1) {
          const u = i / N
          const v = j / N
          const w = 1 - u - v
          out.push(
            pos.getX(a) * w + pos.getX(b) * u + pos.getX(c) * v,
            pos.getY(a) * w + pos.getY(b) * u + pos.getY(c) * v,
            pos.getZ(a) * w + pos.getZ(b) * u + pos.getZ(c) * v,
          )
        }
      }
    }
  }
  return Float64Array.from(out)
}

describe('the yacht sun deck', () => {
  const points = modelPoints()
  const tris = modelTriangles()
  const fly = luxuryBoat(TRIP_BOAT_ID)

  it('is the whole of her walk zone, up on the flybridge, inside her hull', () => {
    expect(YACHT_TRIP.areas.length).toBe(SUN.rects.length)
    for (const a of YACHT_TRIP.areas) {
      expect(a.y).toBe(SUN.y)
      expect(a.y).toBeGreaterThan(3.4)
      expect(a.x0).toBeGreaterThanOrEqual(-fly.beam / 2 + 0.4)
      expect(a.x1).toBeLessThanOrEqual(fly.beam / 2 - 0.4)
      expect(a.z0).toBeGreaterThan(-fly.length / 2)
      expect(a.z1).toBeLessThan(0)
    }
    // One connected zone: each walkway touches the open deck.
    const [main, ...ways] = YACHT_TRIP.areas
    for (const w of ways) {
      const touches = w.x0 <= main.x1 && w.x1 >= main.x0 && w.z0 <= main.z1 && w.z1 >= main.z0
      expect(touches).toBe(true)
    }
    // The boarding spot is on it, at both stops.
    for (const stop of YACHT_TRIP.stops) expect(areaAt(YACHT_TRIP.areas, stop.door[0], stop.door[1])).toBe(main)
  })

  it('stands on the fly deck: a floor of her model right under every rect', () => {
    for (const a of YACHT_TRIP.areas) {
      for (let x = a.x0; x <= a.x1 + 1e-9; x += 0.25) {
        for (let z = a.z0; z <= a.z1 + 1e-9; z += 0.25) {
          const floor = floorUnder(tris, x, z, a.y + 0.02)
          expect(a.y - floor, `floor under ${x.toFixed(2)}, ${z.toFixed(2)}`).toBeLessThan(0.05)
        }
      }
    }
  })

  it('has room for a body: no seat, rail, post or console inside it', () => {
    const R = 0.2
    const hits: string[] = []
    for (const a of YACHT_TRIP.areas) {
      for (let k = 0; k < points.length; k += 3) {
        const x = points[k]
        const y = points[k + 1]
        const z = points[k + 2]
        if (y < a.y + 0.05 || y > a.y + 1.75) continue
        const inside = x > a.x0 - R && x < a.x1 + R && z > a.z0 - R && z < a.z1 + R
        if (inside) hits.push(`${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`)
      }
    }
    expect(hits.slice(0, 5)).toEqual([])
  })

  it('is open to the sky over the open deck: no canvas, no roof', () => {
    const a = YACHT_TRIP.areas[0]
    const hits: string[] = []
    for (let k = 0; k < points.length; k += 3) {
      const x = points[k]
      const y = points[k + 1]
      const z = points[k + 2]
      if (y < a.y + 0.05) continue
      const over = x > a.x0 && x < a.x1 && z > a.z0 && z < a.z1 - 0.2
      if (over) hits.push(`${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`)
    }
    expect(hits.slice(0, 5)).toEqual([])
  })
})

describe('riding the yacht on her sun deck', () => {
  it('E boards straight up onto the sun deck, the ride stays up there, E gets off ashore', () => {
    // She lies at the jetty until a minute before the jetty departure.
    let clock = YACHT_DEPART_JETTY - 15
    const rn = createRideNav(nav, () => clock)
    const p = pose()
    YACHT_TRIP.poseAt(clock, p)
    expect(p.docked).toBe(0)
    const g = createGroundSample()
    const m = createPlayerMove()
    const l = { x: 0, z: 0 }
    const carried = { x: 0, z: 0 }
    let [x, z] = YACHT_TRIP.stops[0].stepOff

    expect(rn.board(YACHT_TRIP)).toBe(true)
    expect(rn.carry(x, z, carried)).toBe(true)
    x = carried.x
    z = carried.z
    expect(rn.ride.boat).toBe(YACHT_TRIP)
    toLocal(p, x, z, l)
    expect(areaAt(YACHT_TRIP.areas, l.x, l.z, 0.01)).toBe(YACHT_TRIP.areas[0])
    rn.groundAt(x, z, g)
    expect(g.standable).toBe(true)
    expect(Math.abs(g.y - (TRIP_WATER_Y + SUN.y))).toBeLessThan(0.03) // her slow sway (`posedTrim`)

    // Ride the whole way to the far stop, pushing hard in every direction.
    let arrived = false
    let push = 0
    for (; clock < 1400; clock += 1 / 30) {
      if (rn.carry(x, z, carried)) {
        x = carried.x
        z = carried.z
      }
      YACHT_TRIP.poseAt(clock, p)
      if (p.docked < 0) {
        push += 0.11
        rn.move(x, z, Math.cos(push) * 0.12, Math.sin(push * 1.3) * 0.12, 0.3, m)
        x = m.x
        z = m.z
        expect(Math.abs(m.y - (TRIP_WATER_Y + SUN.y))).toBeLessThan(0.03)
      }
      expect(rn.ride.boat, `still aboard at ${clock.toFixed(2)}`).toBe(YACHT_TRIP)
      toLocal(p, x, z, l)
      expect(areaAt(YACHT_TRIP.areas, l.x, l.z, 0.01), `on the sun deck at ${clock.toFixed(2)}`).not.toBeNull()
      rn.groundAt(x, z, g)
      expect(Math.abs(g.y - (TRIP_WATER_Y + SUN.y))).toBeLessThan(0.03) // her slow sway (`posedTrim`)
      if (p.docked === 1) {
        arrived = true
        break
      }
    }
    expect(arrived).toBe(true)

    // E: off at the far stop, onto standable ground; the fall from the deck is the body's.
    expect(rn.getOff()).toBe(true)
    rn.carry(x, z, carried)
    expect(rn.ride.boat).toBeNull()
    nav.groundAt(carried.x, carried.z, g)
    expect(g.standable).toBe(true)
    expect(g.y).toBeLessThan(TRIP_WATER_Y + SUN.y)
  })
})

describe('riding the yacht: the camera', () => {
  const points = modelPoints()
  const fly = luxuryBoat(TRIP_BOAT_ID)

  it('E seats the rider mid sun deck facing the bow, and frames her in a chase view', () => {
    let clock = YACHT_DEPART_JETTY - 15
    const rn = createRideNav(nav, () => clock)
    const view = createRideView()
    const carried = { x: 0, z: 0 }
    const [sx, sz] = YACHT_TRIP.stops[0].stepOff
    expect(rn.board(YACHT_TRIP)).toBe(true)
    rn.carry(sx, sz, carried)
    expect(rn.rideView(view)).toBe(true)
    expect(view.boarded).toBe(true)
    expect(view.chase).not.toBeNull()
    const p = pose()
    YACHT_TRIP.poseAt(clock, p)
    // Seated where the seat says, which is on the open deck.
    const l = { x: 0, z: 0 }
    toLocal(p, carried.x, carried.z, l)
    expect(l.x).toBeCloseTo(YACHT_SEAT.at[0], 6)
    expect(l.z).toBeCloseTo(YACHT_SEAT.at[1], 6)
    // Facing the bow: avatar forward (-sin h, -cos h) is the boat's +z (sin yaw, cos yaw).
    expect(Math.cos(view.faceHeading - (p.yaw + Math.PI))).toBeCloseTo(1, 6)
    clock += 1
  })

  it('a whole crossing: the lens stays clear of her, sees the rider, and rides with her', () => {
    let clock = YACHT_DEPART_JETTY - 15
    const rn = createRideNav(nav, () => clock)
    const view = createRideView()
    const carried = { x: 0, z: 0 }
    let [x, z] = YACHT_TRIP.stops[0].stepOff
    rn.board(YACHT_TRIP)
    rn.carry(x, z, carried)
    x = carried.x
    z = carried.z
    rn.rideView(view)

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
    rig.orbitPitch = YACHT_CAMERA.pitch
    snapFollowCamera(rig, cfg, input)

    const p = pose()
    const l = { x: 0, z: 0 }
    const dt = 1 / 60
    let underway = 0
    let arrived = false
    let inside = 0
    let blocked = 0
    let driftMax = 0
    let last: { x: number; z: number } | null = null
    const [px, py, pz] = YACHT_CAMERA.pivot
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
      YACHT_TRIP.poseAt(clock, p)
      if (p.docked < 0) underway += 1
      if (p.docked === 1 && underway > 0) arrived = true

      toLocal(p, rig.x, rig.z, l)
      const ly = rig.y - TRIP_WATER_Y
      // Her envelope: hull and swim platform to the top of the bimini.
      if (Math.abs(l.x) < fly.beam / 2 + 0.25 && l.z > -fly.length / 2 - 1.5 && l.z < fly.length / 2 + 0.25 && ly < 5.8) inside += 1
      if (frame > 120) {
        if (last) driftMax = Math.max(driftMax, Math.hypot(l.x - last.x, l.z - last.z))
        last = { x: l.x, z: l.z }
      }
      // Line of sight from the lens to the rider, every half second.
      if (frame % 30 === 0) {
        const ax = l.x
        const ay = ly
        const az = l.z
        const dx = px - ax
        const dy = py - ay
        const dz = pz - az
        const len2 = dx * dx + dy * dy + dz * dz
        for (let k = 0; k < points.length; k += 3) {
          const t = ((points[k] - ax) * dx + (points[k + 1] - ay) * dy + (points[k + 2] - az) * dz) / len2
          if (t <= 0 || t >= 0.92) continue
          const qx = ax + dx * t - points[k]
          const qy = ay + dy * t - points[k + 1]
          const qz = az + dz * t - points[k + 2]
          if (qx * qx + qy * qy + qz * qz < 0.05 * 0.05) {
            blocked += 1
            break
          }
        }
      }
    }
    expect(arrived, 'reached the beach').toBe(true)
    expect(underway).toBeGreaterThan(60 * 20)
    expect(inside, 'frames with the lens inside her').toBe(0)
    expect(blocked, 'samples with her model between the lens and the rider').toBe(0)
    // Carried with her, not chasing: under 2 cm a frame of slide over the deck.
    expect(driftMax).toBeLessThan(0.02)
  })
})
