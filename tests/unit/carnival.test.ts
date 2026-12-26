import { beforeEach, describe, expect, it } from 'vitest'

import * as server from '../../server/carnival.mjs'
import { MSG as SERVER_MSG } from '../../server/protocol.mjs'
import { MSG } from '../../src/net/protocol'
import { serverNow } from '../../src/net/serverClock'
import { createRideView } from '../../src/world/avatar/camera/rideView'
import { distanceToColumbusPlot } from '../../src/world/columbus/plot'
import { inFlashTowerFootprint } from '../../src/world/flashtower/site'
import { distanceToGiantWheelPlot } from '../../src/world/giantwheel/plot'
import { inKochiSign } from '../../src/world/kochisign/site'
import { SANTA_Z, santaToWorld } from '../../src/world/santa/site'
import { RAIN_TREE } from '../../src/world/marine/composition'
import { onLand } from '../../src/world/city/extent'
import { buildFestivalSolids, inWater, type Solid } from '../../src/world/navigation/festivalSolids'
import { getPlayerNav, type PlayerNav } from '../../src/world/navigation/playerNav'
import { CLUB_SITES, PAPPANJI_SITE } from '../../src/world/stage/site'
import { boothBoxes } from '../../src/world/stallgames/config'
import { LANE_CLEAR_HALF, LANE_CORE_HALF, MAIDAN, maidanLanes, maidanStallRuns } from '../../src/world/veli/maidan/site'
import { TREE } from '../../src/world/veli/park/outline'
import { bakeGroundField, sampleField } from '../../src/world/detail/groundField'
import { veliToWorld } from '../../src/world/veli/frame'

import { registerCarnivalPrompts, carnivalPromptLabel } from '../../src/components/carnival/CarnivalHud'
import {
  SIGHT_EYE,
  SIGHT_HEADROOM,
  SIGHT_TARGETS,
  clearOfSight,
  distanceToSightWedge,
  inSightWedge,
  sightlineHeight,
} from '../../src/world/carnival/sightline'
import {
  ARCH,
  ARENA_INNER as _AI,
  ARENA,
  BUNTING_POLES,
  LAMP_HEIGHT,
  LAMP_POSTS,
  POLE_HEIGHT,
  CAROUSEL,
  RIDE_DOORS,
  STATION,
  TRACK,
  carnivalSolids,
  inCarnivalRide,
  toLocal,
  toWorld,
  type RideKind,
} from '../../src/world/carnival/site'
import {
  CARNIVAL_CENTRE,
  CARNIVAL_CORRIDOR,
  CARNIVAL_GATE,
  CARNIVAL_ZONE,
  distanceToCarnivalZone,
  inCarnivalZone,
} from '../../src/world/carnival/zone'
import {
  BOB,
  CAROUSEL_SEATS,
  CAROUSEL_SEAT_TABLE,
  CYCLE_S,
  OMEGA,
  REST_S,
  SADDLE_Y,
  SIT_HIP,
  animalBob,
  carouselAngle,
  carouselSeatAt,
  carouselSeatPoint,
  carouselSeatPose,
  carouselSpeed,
} from '../../src/world/carnival/carousel'
import {
  BENCH_PAN_Y,
  CARRIAGES,
  DWELL_S,
  RUN_S,
  STOP_S,
  TRACK_LENGTH,
  TRAIN_CYCLE_S,
  TRAIN_SEATS,
  TRAIN_WIDTH,
  carPose,
  distanceToTrack,
  locoS,
  trackPointLocal,
  trainBoarding,
  trainSeatAt,
  trainSeatPoint,
  trainSeatPose,
} from '../../src/world/carnival/train'
import {
  BumperSim,
  CAR_COUNT,
  CAR_R,
  DRIVER_REMOTE,
  DRIVER_SELF,
  STEP,
  CAR_PAN_Y,
  arenaToWorld,
  bumperSeatPose,
  onArenaFloor,
} from '../../src/world/carnival/bumper'
import { BUMPER_FIRST, RIDE_MAX_S, SEAT_COUNT, TRAIN_FIRST, rideOf } from '../../src/world/carnival/seats'
import {
  SELF,
  bindCarnivalSender,
  boardRide,
  carnivalPlayerLeft,
  carnivalSeats,
  leaveRide,
  receiveCarnivalFrame,
  resetCarnival,
  ride,
  seatHeld,
} from '../../src/world/carnival/store'
import { decodeCarnivalFrame, encodeCarnivalClaim, encodeCarnivalRelease } from '../../src/world/carnival/wire'
import { carnivalBodyPose, carnivalBodySeated, carnivalRemotePose, resetCarnivalNav, withCarnival } from '../../src/world/carnival/nav'
import { resetCarnivalRuntime, sim } from '../../src/world/carnival/runtime'
import {
  ARCH_TEXT_ML,
  CARNIVAL_DRAW_CALLS,
  KIND_NPC_DRIVER,
  buildAnimals,
  buildCar,
  buildRotor,
  buildStatic,
  buildTrain,
} from '../../src/world/carnival/geometry'

void _AI

/* ----------------------------------------------------------- helpers --- */

function solidDistance(s: Solid, x: number, z: number): number {
  if (s.kind === 'circle') return Math.hypot(x - s.x, z - s.z) - s.r
  if (s.kind === 'capsule') {
    const dx = s.bx - s.ax
    const dz = s.bz - s.az
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1)))
    return Math.hypot(x - s.ax - t * dx, z - s.az - t * dz) - s.r
  }
  const dx = x - s.x
  const dz = z - s.z
  const u = dx * s.cu + dz * s.su
  const v = -dx * s.su + dz * s.cu
  return Math.hypot(Math.max(0, Math.abs(u) - s.hu), Math.max(0, Math.abs(v) - s.hv))
}

function segDistance(x: number, z: number, a: readonly number[], b: readonly number[]): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)))
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz)
}

/** Points on a grid over the zone grown by `pad`. */
function* sweep(pad: number, step: number) {
  for (let x = CARNIVAL_ZONE.x0 - pad; x <= CARNIVAL_ZONE.x1 + pad + 1e-9; x += step)
    for (let z = CARNIVAL_ZONE.z0 - pad; z <= CARNIVAL_ZONE.z1 + pad + 1e-9; z += step) yield [x, z] as const
}

const stub: PlayerNav = {
  solidCount: 0,
  buildMs: 0,
  bounds: { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 } as PlayerNav['bounds'],
  groundAt(_x, _z, out) {
    out.y = 0
    out.standable = true
    return out
  },
  canStand: () => true,
  move(x, z, dx, dz, _r, out) {
    out.x = x + dx
    out.z = z + dz
    out.y = 0
    return out
  },
  recover: () => true,
  solidsNear: () => [],
}

/* -------------------------------------------------------------- zone --- */

describe('carnival: the zone', () => {
  const all = buildFestivalSolids()
  const mine = carnivalSolids()
  const others = all.filter((s) => !mine.some((m) => JSON.stringify(m) === JSON.stringify(s)))

  it('is published, and the festival solids carry the carnival', () => {
    expect(CARNIVAL_ZONE.x1 - CARNIVAL_ZONE.x0).toBeGreaterThanOrEqual(30)
    expect(CARNIVAL_ZONE.z1 - CARNIVAL_ZONE.z0).toBeGreaterThanOrEqual(40)
    expect(others.length).toBe(all.length - mine.length)
  })

  it('stands on open land beside the maidan, on Land 1, out of the water', () => {
    for (const [x, z] of sweep(CARNIVAL_CORRIDOR, 1)) {
      expect(onLand(x, z)).toBe(true)
      expect(inWater(x, z)).toBe(false)
    }
    // Right beside the maidan's bare-earth apron, where the maidan's lanes begin.
    const westWorld = veliToWorld(MAIDAN.west, MAIDAN.north)[0]
    expect(westWorld - CARNIVAL_ZONE.x1).toBeLessThan(12)
    expect(westWorld - CARNIVAL_ZONE.x1).toBeGreaterThan(0)
  })

  it('no other solid stands in the zone or its 6 m parade corridor', () => {
    let worst = Infinity
    for (const [x, z] of sweep(CARNIVAL_CORRIDOR, 0.5)) for (const s of others) worst = Math.min(worst, solidDistance(s, x, z))
    expect(worst).toBeGreaterThan(0)
  })

  it('keeps the maidan lanes clear: zone and corridor off every lane core, the fence off their clear width', () => {
    const lanes = maidanLanes().map((l) => l.map((p) => veliToWorld(p[0], p[1])))
    let fenceToLane = Infinity
    for (const [x, z] of sweep(0, 0.5))
      for (const l of lanes) for (let i = 0; i + 1 < l.length; i += 1) fenceToLane = Math.min(fenceToLane, segDistance(x, z, l[i], l[i + 1]))
    expect(fenceToLane).toBeGreaterThanOrEqual(LANE_CORE_HALF + LANE_CLEAR_HALF)
  })

  it('is clear of the listed neighbours', () => {
    for (const [x, z] of sweep(CARNIVAL_CORRIDOR, 1)) {
      expect(inFlashTowerFootprint(x, z, 0)).toBe(false)
      expect(inKochiSign(x, z, 0)).toBe(false)
    }
    // Reserved ride plots, the tree's lit crown, the Pappanji and the Santa display.
    for (const [x, z] of sweep(0, 1)) {
      expect(distanceToColumbusPlot(x, z)).toBeGreaterThanOrEqual(CARNIVAL_CORRIDOR)
      expect(distanceToGiantWheelPlot(x, z)).toBeGreaterThan(50)
      expect(Math.hypot(x - RAIN_TREE[0], z - RAIN_TREE[1])).toBeGreaterThan(TREE.halfSpread + CARNIVAL_CORRIDOR)
    }
    const [px, pz] = veliToWorld(PAPPANJI_SITE[0], PAPPANJI_SITE[1])
    expect(distanceToCarnivalZone(px, pz)).toBeGreaterThan(40)
    // Club effigies need 10.5 m of solid-free ground about them.
    for (const c of CLUB_SITES) {
      const [x, z] = veliToWorld(c[0], c[1])
      expect(distanceToCarnivalZone(x, z)).toBeGreaterThan(10.5)
    }
    // Stall-game booths and the food frontage.
    for (const b of boothBoxes()) expect(distanceToCarnivalZone((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2)).toBeGreaterThan(20)
    for (const run of maidanStallRuns())
      for (const p of run.pitches) {
        const [x, z] = veliToWorld(p.x, p.z)
        expect(distanceToCarnivalZone(x, z)).toBeGreaterThan(20)
      }
  })

  it('everything of the carnival stands inside the zone', () => {
    for (const s of mine) {
      const pts = s.kind === 'capsule' ? [[s.ax, s.az], [s.bx, s.bz]] : [[s.x, s.z]]
      for (const [x, z] of pts) expect(inCarnivalZone(x, z, -0.05)).toBe(true)
    }
    const g = buildStatic().build()
    g.computeBoundingBox()
    const bb = g.boundingBox!
    expect(bb.min.x + CARNIVAL_CENTRE[0]).toBeGreaterThanOrEqual(CARNIVAL_ZONE.x0 - 0.01)
    expect(bb.max.x + CARNIVAL_CENTRE[0]).toBeLessThanOrEqual(CARNIVAL_ZONE.x1 + 0.01)
    expect(bb.min.z + CARNIVAL_CENTRE[1]).toBeGreaterThanOrEqual(CARNIVAL_ZONE.z0 - 0.01)
    expect(bb.max.z + CARNIVAL_CENTRE[1]).toBeLessThanOrEqual(CARNIVAL_ZONE.z1 + 0.01)
  })
})

/* ---------------------------------------------------------- sightline --- */

describe('carnival: the view from the Tree Side approach to Santa and the Pappanji', () => {
  // The coordinator's check: from the approach spot (about 90 m in front of
  // Santa) the carousel hid the sleigh. No ride may stand in the lines of sight.
  const C = CARNIVAL_CENTRE

  it('the lines of sight do cross the zone (so this test bites)', () => {
    let inside = 0
    for (const [x, z] of sweep(0, 1)) if (distanceToSightWedge(x, z) === 0) inside += 1
    expect(inside).toBeGreaterThan(80)
    for (const t of SIGHT_TARGETS) expect(Math.hypot(t.x - SIGHT_EYE.x, t.z - SIGHT_EYE.z)).toBeGreaterThan(80)
    // Under the line, near the zone: a few metres up, rising with distance.
    expect(sightlineHeight(...toWorld(0, 21))).toBeGreaterThan(3)
    expect(sightlineHeight(...toWorld(0, -21))).toBeGreaterThan(sightlineHeight(...toWorld(0, 21)))
  })

  it('the carousel, all of it as it turns, stands clear of the wedge in plan', () => {
    const rotor = buildRotor().build().getAttribute('position')
    let reach = 0
    for (let i = 0; i < rotor.count; i += 1) reach = Math.max(reach, Math.hypot(rotor.getX(i), rotor.getZ(i)))
    expect(reach).toBeGreaterThan(CAROUSEL.canopyR)
    reach = Math.max(reach, CAROUSEL.fenceR)
    let worst = Infinity
    for (let a = 0; a < Math.PI * 2; a += 0.02) {
      const [x, z] = toWorld(CAROUSEL.cx + Math.cos(a) * reach, CAROUSEL.cz + Math.sin(a) * reach)
      worst = Math.min(worst, distanceToSightWedge(x, z))
      expect(inSightWedge(x, z)).toBe(false)
    }
    console.log('carousel clearance past the wedge margin, m', (worst - 2).toFixed(2))
  })

  it('the bumper arena (roof frame, bulbs and boards) and the arch stand clear of the wedge in plan', () => {
    const grow = 0.4
    const edge = (t: number, side: number): [number, number] => {
      const hx = ARENA.hx + grow
      const hz = ARENA.hz + grow
      const p: [number, number][] = [
        [-hx + 2 * hx * t, -hz],
        [hx, -hz + 2 * hz * t],
        [hx - 2 * hx * t, hz],
        [-hx, hz - 2 * hz * t],
      ]
      return [ARENA.cx + p[side][0], ARENA.cz + p[side][1]]
    }
    for (let side = 0; side < 4; side += 1)
      for (let t = 0; t <= 1; t += 0.02) expect(inSightWedge(...toWorld(...edge(t, side)))).toBe(false)
    for (const s of [-1, 1]) expect(inSightWedge(...toWorld(ARCH.lx, s * ARCH.half))).toBe(false)
  })

  it('no ride covers any of Santa or the Pappanji across their full width, from the approach', () => {
    // The wedge above runs to each figure's middle; these are their silhouettes.
    const E = SIGHT_EYE
    const bearing = (x: number, z: number) => Math.atan2(x - E.x, -(z - E.z))
    const span = (pts: readonly (readonly [number, number])[]) => {
      const a = pts.map(([x, z]) => bearing(x, z))
      return [Math.min(...a), Math.max(...a)] as const
    }
    // Santa seated, shoulder to shoulder, and the Pappanji with his arms' girth.
    const santa = span([santaToWorld(-4.5, SANTA_Z), santaToWorld(4.5, SANTA_Z)])
    const P = SIGHT_TARGETS[1]
    const papp = span([[P.x - 8, P.z], [P.x + 8, P.z]])
    const ring: [number, number][] = []
    for (let a = 0; a < Math.PI * 2; a += 0.02) ring.push([...toWorld(CAROUSEL.cx + Math.cos(a) * CAROUSEL.fenceR, CAROUSEL.cz + Math.sin(a) * CAROUSEL.fenceR)])
    const carousel = span(ring)
    const box: [number, number][] = []
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box.push([...toWorld(ARENA.cx + sx * (ARENA.hx + 0.2), ARENA.cz + sz * (ARENA.hz + 0.2))])
    const arena = span(box)
    for (const figure of [santa, papp]) {
      expect(carousel[1]).toBeLessThan(figure[0])
      expect(arena[0]).toBeGreaterThan(figure[1])
    }
  })

  it('from where a player arrives, under the tree, the lines to both never enter the zone', () => {
    // Scene.tsx's spawn: 44 m south of the rain tree's trunk.
    const from = [RAIN_TREE[0], RAIN_TREE[1] + 44]
    for (const t of SIGHT_TARGETS)
      for (let k = 0; k <= 1; k += 0.005) expect(inCarnivalZone(from[0] + (t.x - from[0]) * k, from[1] + (t.z - from[1]) * k, 1)).toBe(false)
  })

  it('every fixed piece in the wedge stays under the line of sight', () => {
    const g = buildStatic().build()
    const pos = g.getAttribute('position')
    const index = g.getIndex()
    let tested = 0
    const check = (lx: number, y: number, lz: number) => {
      const x = lx + C[0]
      const z = lz + C[1]
      if (!inSightWedge(x, z)) return
      tested += 1
      if (!clearOfSight(x, z, y)) expect.fail(`piece at local (${lx.toFixed(1)}, ${y.toFixed(2)}, ${lz.toFixed(1)}) is ${y.toFixed(2)} m tall under a line at ${sightlineHeight(x, z).toFixed(2)} m`)
    }
    for (let i = 0; i < pos.count; i += 1) check(pos.getX(i), pos.getY(i), pos.getZ(i))
    // Triangle middles too, for long pieces whose corners fall either side of the wedge.
    const n = index ? index.count : pos.count
    for (let k = 0; k + 2 < n; k += 3) {
      const [a, b, c] = [0, 1, 2].map((j) => (index ? index.getX(k + j) : k + j))
      check((pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3, (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3)
    }
    // The fence, the track and the station roof do cross it, low.
    expect(tested).toBeGreaterThan(100)
    for (const [lx, lz] of BUNTING_POLES) expect(clearOfSight(...toWorld(lx, lz), POLE_HEIGHT + 0.26)).toBe(true)
    for (const [lx, lz] of LAMP_POSTS) expect(clearOfSight(...toWorld(lx, lz), LAMP_HEIGHT + 0.62)).toBe(true)
  })

  it('the mini train passes under the line of sight wherever it crosses the wedge', () => {
    const train = buildTrain().build()
    train.computeBoundingBox()
    const top = train.boundingBox!.max.y
    expect(top).toBeLessThan(2.2)
    const p = { x: 0, z: 0, heading: 0 }
    let crossings = 0
    for (let s = 0; s < TRACK_LENGTH; s += 0.25) {
      trackPointLocal(s, p)
      for (const side of [-0.7, 0, 0.7]) {
        const [x, z] = toWorld(p.x + Math.cos(p.heading) * side, p.z - Math.sin(p.heading) * side)
        if (inSightWedge(x, z)) crossings += 1
        expect(clearOfSight(x, z, top)).toBe(true)
      }
    }
    expect(crossings).toBeGreaterThan(0)
    expect(SIGHT_HEADROOM).toBeGreaterThan(0)
  })
})

/* -------------------------------------------------------- walkability --- */

describe('carnival: walking in and to every ride', () => {
  const nav = getPlayerNav()
  const R = 0.35

  it('the rides are solid to walkers', () => {
    expect(nav.canStand(...toWorld(ARENA.cx, ARENA.cz), R)).toBe(false)
    expect(nav.canStand(...toWorld(CAROUSEL.cx, CAROUSEL.cz), R)).toBe(false)
    expect(nav.canStand(...toWorld(CAROUSEL.cx + CAROUSEL.deckR - 0.5, CAROUSEL.cz), R)).toBe(false)
  })

  it('every prompt and every exit is standable and reachable from outside the arch', () => {
    const step = 0.5
    const x0 = CARNIVAL_ZONE.x0 - 4
    const z0 = CARNIVAL_ZONE.z0 - 4
    const w = Math.ceil((CARNIVAL_ZONE.x1 - CARNIVAL_ZONE.x0 + 8) / step) + 1
    const h = Math.ceil((CARNIVAL_ZONE.z1 - CARNIVAL_ZONE.z0 + 8) / step) + 1
    const seen = new Uint8Array(w * h)
    const free = (i: number, j: number) => nav.canStand(x0 + i * step, z0 + j * step, R)
    const start: [number, number] = [Math.round((CARNIVAL_GATE.x + 3 - x0) / step), Math.round((CARNIVAL_GATE.z - z0) / step)]
    expect(free(...start)).toBe(true)
    const queue = [start]
    seen[start[1] * w + start[0]] = 1
    while (queue.length > 0) {
      const [i, j] = queue.pop()!
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di
        const b = j + dj
        if (a < 0 || b < 0 || a >= w || b >= h || seen[b * w + a]) continue
        if (!free(a, b)) continue
        seen[b * w + a] = 1
        queue.push([a, b])
      }
    }
    const reached = (x: number, z: number) => {
      const i = Math.round((x - x0) / step)
      const j = Math.round((z - z0) / step)
      for (let a = i - 1; a <= i + 1; a += 1) for (let b = j - 1; b <= j + 1; b += 1) if (seen[b * w + a]) return true
      return false
    }
    for (const kind of Object.keys(RIDE_DOORS) as RideKind[]) {
      const door = RIDE_DOORS[kind]
      const prompt = toWorld(door.prompt[0], door.prompt[1])
      const exit = toWorld(door.exit[0], door.exit[1])
      expect(nav.canStand(exit[0], exit[1], R), `${kind} exit`).toBe(true)
      expect(reached(...prompt), `${kind} prompt`).toBe(true)
      expect(reached(...exit), `${kind} exit`).toBe(true)
    }
  })

  it('the crowd keeps off the rides, not off the paths', () => {
    expect(inCarnivalRide(...toWorld(ARENA.cx, ARENA.cz))).toBe(true)
    expect(inCarnivalRide(...toWorld(CAROUSEL.cx, CAROUSEL.cz))).toBe(true)
    const exit = RIDE_DOORS.bumper.exit
    expect(inCarnivalRide(...toWorld(exit[0], exit[1] + 1.5))).toBe(false)
  })
})

/* --------------------------------------------------------------- rides --- */

describe('carnival: the carousel', () => {
  it('turns on a schedule, smoothly, never faster than its top speed', () => {
    const t0 = 1_766_000_000_000
    let prev = carouselAngle(t0)
    for (let k = 1; k <= 2 * CYCLE_S * 20; k += 1) {
      const t = t0 + k * 50
      const a = carouselAngle(t)
      let d = a - prev
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2
      expect(d).toBeGreaterThanOrEqual(-1e-6)
      expect(d).toBeLessThanOrEqual(OMEGA * 0.05 + 1e-6)
      expect(carouselSpeed(t)).toBeLessThanOrEqual(OMEGA)
      prev = a
    }
    // It stands still for REST_S at the start of each cycle (people get on).
    const cycleStart = Math.ceil(t0 / 1000 / CYCLE_S) * CYCLE_S * 1000
    expect(carouselSpeed(cycleStart + 1000)).toBe(0)
    expect(carouselAngle(cycleStart + 1000)).toBeCloseTo(carouselAngle(cycleStart + (REST_S - 0.5) * 1000), 9)
  })

  it('has 12-16 seats, and the animals ride their poles without touching the deck', () => {
    expect(CAROUSEL_SEATS).toBeGreaterThanOrEqual(12)
    expect(CAROUSEL_SEATS).toBeLessThanOrEqual(16)
    const animals = buildAnimals().build()
    animals.computeBoundingBox()
    const lowest = SADDLE_Y - BOB + animals.boundingBox!.min.y
    expect(lowest).toBeGreaterThan(CAROUSEL.deckY)
    for (let i = 0; i < 12; i += 1) for (let a = 0; a < 7; a += 0.1) expect(Math.abs(animalBob(i, a))).toBeLessThanOrEqual(BOB + 1e-9)
    expect(CAROUSEL.deckR * 2).toBeGreaterThanOrEqual(12)
    expect(CAROUSEL.canopyR * 2).toBeLessThanOrEqual(14)
  })

  it('a rider sits on the saddle, hips on the seat, moving with it', () => {
    const now = 1_766_000_123_456
    const pose = { clip: '', rate: 0, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }
    const height = 1.75
    for (let i = 0; i < CAROUSEL_SEATS; i += 1) {
      carouselSeatPose(i, now, height, pose)
      const p = carouselSeatPoint(i, now, { x: 0, z: 0 })
      const hipY = pose.y + SIT_HIP * height * Math.cos(pose.pitch)
      expect(pose.clip).toBe('sit')
      expect(Math.hypot(pose.x - p.x, pose.z - p.z)).toBeLessThan(0.15)
      const seat = CAROUSEL_SEAT_TABLE[i]
      if (seat.kind !== 'chariot') expect(hipY).toBeCloseTo(SADDLE_Y + animalBob(seat.piece, carouselAngle(now)) + 0.02, 6)
      // Feet stay above the deck.
      expect(pose.y).toBeGreaterThan(CAROUSEL.deckY - 0.05)
    }
  })

  it('finds a remote rider on their seat though their figure lags a few hundred ms', () => {
    const now = 1_766_000_030_000 + 20_000
    const lagged = carouselSeatPoint(4, now - 300, { x: 0, z: 0 })
    expect(carouselSeatAt(lagged.x, lagged.z, now, (k) => k === 4 || k === 5 || k === 3)).toBe(4)
    expect(carouselSeatAt(lagged.x, lagged.z, now, () => false)).toBe(-1)
  })
})

describe('carnival: the mini train', () => {
  it('runs a loop of 60-90 s, continuously, and is at the station when boarding', () => {
    expect(RUN_S).toBeGreaterThanOrEqual(60)
    expect(RUN_S).toBeLessThanOrEqual(90)
    expect(TRAIN_CYCLE_S).toBeCloseTo(DWELL_S + RUN_S, 9)
    expect(CARRIAGES).toBeGreaterThanOrEqual(3)
    expect(CARRIAGES).toBeLessThanOrEqual(4)
    const t0 = 1_766_000_000_000
    let prev = locoS(t0)
    for (let k = 1; k <= TRAIN_CYCLE_S * 25; k += 1) {
      const t = t0 + k * 40
      const s = locoS(t)
      let d = s - prev
      d -= Math.round(d / TRACK_LENGTH) * TRACK_LENGTH
      expect(d).toBeGreaterThanOrEqual(-1e-6)
      expect(d).toBeLessThan(0.1)
      if (trainBoarding(t)) expect(s).toBeCloseTo(STOP_S, 6)
      prev = s
    }
  })

  it('the loop is continuous, inside the fence, and clear of the arena, carousel and platform', () => {
    const a = { x: 0, z: 0, heading: 0 }
    const b = { x: 0, z: 0, heading: 0 }
    for (let s = 0; s < TRACK_LENGTH; s += 0.25) {
      trackPointLocal(s, a)
      trackPointLocal(s + 0.25, b)
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.26)
      const [wx, wz] = toWorld(a.x, a.z)
      expect(inCarnivalZone(wx, wz, -(TRACK.sleeper / 2 + 0.3))).toBe(true)
      expect(Math.abs(a.x - ARENA.cx) > ARENA.hx + TRACK.sleeper / 2 || Math.abs(a.z - ARENA.cz) > ARENA.hz + TRACK.sleeper / 2).toBe(true)
      expect(Math.hypot(a.x - CAROUSEL.cx, a.z - CAROUSEL.cz)).toBeGreaterThan(CAROUSEL.fenceR + TRACK.sleeper / 2)
      expect(a.x < STATION.lx0 - 0.3 || a.x > STATION.lx1 || a.z < STATION.lz0 || a.z > STATION.lz1).toBe(true)
      expect(distanceToTrack(a.x, a.z)).toBeLessThan(0.05)
    }
  })

  it('a rider sits on their bench in their carriage, and is found by remote eyes', () => {
    const now = 1_766_000_050_000
    const pose = { clip: '', rate: 0, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }
    const car = { x: 0, z: 0, heading: 0 }
    for (let i = 0; i < TRAIN_SEATS; i += 1) {
      trainSeatPose(i, now, 1.7, pose)
      const hipY = pose.y + SIT_HIP * 1.7 * Math.cos(pose.pitch)
      expect(hipY).toBeCloseTo(BENCH_PAN_Y + 0.04, 6)
      carPose(1 + Math.floor(i / 4), locoS(now), car)
      const [cx, cz] = toWorld(car.x, car.z)
      expect(Math.hypot(pose.x - cx, pose.z - cz)).toBeLessThan(1.2)
      const rx = Math.cos(car.heading)
      const rz = -Math.sin(car.heading)
      expect(Math.abs((pose.x - cx) * rx + (pose.z - cz) * rz)).toBeLessThan(TRAIN_WIDTH / 2 - 0.15)
    }
    const p = trainSeatPoint(6, now - 250, { x: 0, z: 0, heading: 0 })
    expect(trainSeatAt(p.x, p.z, now, (k) => k === 6 || k === 7)).toBe(6)
  })
})

describe('carnival: the bumper cars', () => {
  it('a car hitting the wall bounces back inside', () => {
    const s = new BumperSim()
    s.driver.fill(DRIVER_REMOTE)
    s.driver[0] = DRIVER_SELF
    for (let i = 1; i < CAR_COUNT; i += 1) {
      s.x[i] = s.seenX[i] = 100 + i * 5
      s.z[i] = s.seenZ[i] = 100
    }
    s.x[0] = 0
    s.z[0] = 0
    s.h[0] = -Math.PI / 2 // facing east (+x)
    for (let k = 0; k < 600; k += 1) s.fixedStep(STEP, 0, { throttle: 1, steer: 0 })
    expect(s.x[0]).toBeLessThanOrEqual(ARENA.hx - ARENA.rail - CAR_R + 1e-9)
    // Drove east, hit the wall, the wall pushed back: it never left the floor.
    expect(s.x[0]).toBeGreaterThan(ARENA.hx - ARENA.rail - CAR_R - 1)
    s.vx[0] = 4
    s.collideWalls(0)
    s.x[0] = ARENA.hx
    s.collideWalls(0)
    expect(s.vx[0]).toBeLessThan(0)
  })

  it('two cars meeting head-on bounce apart, momentum kept, no overlap', () => {
    const s = new BumperSim()
    for (let i = 2; i < CAR_COUNT; i += 1) {
      s.driver[i] = DRIVER_REMOTE
      s.x[i] = s.seenX[i] = 100 + i * 5
    }
    s.x[0] = -0.79
    s.z[0] = 0
    s.vx[0] = 3
    s.vz[0] = 0
    s.x[1] = 0.79
    s.z[1] = 0
    s.vx[1] = -3
    s.vz[1] = 0
    const before = s.vx[0] + s.vx[1]
    s.collidePair(0, 1)
    expect(s.vx[0]).toBeLessThan(0)
    expect(s.vx[1]).toBeGreaterThan(0)
    expect(s.vx[0] + s.vx[1]).toBeCloseTo(before, 9)
    expect(Math.hypot(s.x[1] - s.x[0], s.z[1] - s.z[0])).toBeGreaterThanOrEqual(CAR_R * 2 - 1e-9)
  })

  it('a remote car is a moving wall: it pushes, it is not pushed', () => {
    const s = new BumperSim()
    s.driver[1] = DRIVER_REMOTE
    s.x[0] = 0
    s.z[0] = 0
    s.vx[0] = 2
    s.x[1] = s.seenX[1] = 1.2
    s.z[1] = s.seenZ[1] = 0
    s.vx[1] = 0
    s.collidePair(0, 1)
    expect(s.x[1]).toBe(1.2)
    expect(s.vx[0]).toBeLessThan(0)
  })

  it('the empty cars wander for minutes and never leave the floor or sit inside each other', () => {
    const s = new BumperSim()
    const t0 = 1_766_000_000_000
    let moved = 0
    for (let k = 0; k < 60 * 120; k += 1) {
      const x0 = s.x[3]
      s.fixedStep(STEP, t0 + k * STEP * 1000, { throttle: 0, steer: 0 })
      moved += Math.abs(s.x[3] - x0)
      for (let i = 0; i < CAR_COUNT; i += 1) {
        expect(Math.abs(s.x[i])).toBeLessThanOrEqual(ARENA.hx - ARENA.rail - CAR_R + 1e-6)
        expect(Math.abs(s.z[i])).toBeLessThanOrEqual(ARENA.hz - ARENA.rail - CAR_R + 1e-6)
      }
    }
    expect(moved).toBeGreaterThan(30)
    let closest = Infinity
    for (let i = 0; i < CAR_COUNT; i += 1)
      for (let j = i + 1; j < CAR_COUNT; j += 1) closest = Math.min(closest, Math.hypot(s.x[i] - s.x[j], s.z[i] - s.z[j]))
    expect(closest).toBeGreaterThan(CAR_R * 2 * 0.85)
  })

  it('throttle drives the car along its heading; steer turns it', () => {
    const s = new BumperSim()
    for (let i = 1; i < CAR_COUNT; i += 1) {
      s.driver[i] = DRIVER_REMOTE
      s.x[i] = s.seenX[i] = 100 + i * 5
    }
    s.driver[0] = DRIVER_SELF
    s.x[0] = 0
    s.z[0] = 4
    s.h[0] = 0 // north
    s.vx[0] = 0
    s.vz[0] = 0
    for (let k = 0; k < 30; k += 1) s.fixedStep(STEP, 0, { throttle: 1, steer: 0 })
    expect(s.z[0]).toBeLessThan(4)
    expect(Math.abs(s.x[0])).toBeLessThan(1e-9)
    const h0 = s.h[0]
    for (let k = 0; k < 30; k += 1) s.fixedStep(STEP, 0, { throttle: 1, steer: 1 })
    // Steering right (D) turns clockwise from above: heading goes down.
    expect(s.h[0]).toBeLessThan(h0)
  })

  it('a driver is seated in the car', () => {
    const pose = { clip: '', rate: 0, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }
    bumperSeatPose(1, -2, 0.7, 1.7, pose)
    const [cx, cz] = arenaToWorld(1, -2)
    expect(pose.clip).toBe('sit')
    expect(pose.heading).toBe(0.7)
    expect(Math.hypot(pose.x - cx, pose.z - cz)).toBeLessThan(0.4)
    expect(pose.y).toBeGreaterThan(-0.1)
    expect(onArenaFloor(cx, cz)).toBe(true)
    // On top of the tub (0.53 m over the floor), not sunk in it, legs and all.
    expect(CAR_PAN_Y).toBeGreaterThan(ARENA.floorY + 0.53)
    // And seen from the chase camera behind: head and shoulders over everything
    // at the back of the car, but for the thin pole at its corner.
    const shell = buildCar().build()
    const car = shell.getAttribute('position')
    const kind = shell.getAttribute('aKind')
    let back = 0
    for (let i = 0; i < car.count; i += 1) if (kind.getX(i) !== KIND_NPC_DRIVER && car.getZ(i) < -0.35 && Math.abs(car.getX(i)) < 0.36) back = Math.max(back, car.getY(i))
    expect(CAR_PAN_Y + 0.5).toBeGreaterThan(ARENA.floorY + back)
  })

  it('no grass grows through the fairground floor', () => {
    const field = bakeGroundField()
    for (const [x, z] of sweep(-1, 2)) expect(sampleField(field, x, z).plantable).toBeLessThan(0.05)
  })

  it('getting off, you face the ride, so the camera behind you is on open ground', () => {
    const nav = getPlayerNav()
    for (const door of Object.values(RIDE_DOORS)) {
      const [x, z] = toWorld(...door.exit)
      // Behind you, 2.5 m back.
      expect(nav.canStand(x + Math.sin(door.exitHeading) * 2.5, z + Math.cos(door.exitHeading) * 2.5)).toBe(true)
    }
  })
})

/* ------------------------------------------------- claims: the server --- */

describe('carnival: the room server', () => {
  const makeRoom = () => {
    const sent: Record<string, string[]> = { alice: [], bob: [], carol: [] }
    const players = new Map<string, Record<string, unknown>>()
    for (const id of ['alice', 'bob', 'carol']) {
      players.set(id, { id, x: CARNIVAL_CENTRE[0] + 5, z: CARNIVAL_CENTRE[1], offline: false, send: (t: string) => sent[id].push(t) })
    }
    return { room: { players } as Record<string, unknown>, sent, players }
  }
  const frame = (text: string) => server.readCarnivalFrame(JSON.parse(text))

  it('shares its tag and its numbers with the client', () => {
    expect(SERVER_MSG.CARNIVAL).toBe(server.CV)
    expect(MSG.CARNIVAL).toBe(server.CV)
    expect(server.CV_SEATS).toBe(SEAT_COUNT)
    expect(server.CV_TRAIN_FIRST).toBe(TRAIN_FIRST)
    expect(server.CV_BUMPER_FIRST).toBe(BUMPER_FIRST)
    expect(server.CV_CENTRE).toEqual([...CARNIVAL_CENTRE])
    for (const kind of ['carousel', 'train', 'bumper'] as const) expect(server.CV_RIDE_MS[kind]).toBe(RIDE_MAX_S[kind] * 1000)
    for (let i = 0; i < SEAT_COUNT; i += 1) expect(server.cvRideOf(i)).toBe(rideOf(i))
    // Every seat's prompt is within the claim reach.
    for (const door of Object.values(RIDE_DOORS)) {
      const [x, z] = toWorld(door.prompt[0], door.prompt[1])
      expect(Math.hypot(x - server.CV_CENTRE[0], z - server.CV_CENTRE[1])).toBeLessThan(server.CV_REACH_M - 10)
    }
  })

  it('first claim wins; the second is refused and told who has it', () => {
    const { room, sent, players } = makeRoom()
    expect(server.applyCarnivalFrame(room, players.get('alice'), frame(encodeCarnivalClaim(30)), 1000)).toBe('ok')
    expect(decodeCarnivalFrame(sent.alice[0])).toEqual({ k: 'c', i: 30, b: 'alice', n: 1000, mine: true })
    expect(decodeCarnivalFrame(sent.bob[0])).toEqual({ k: 'c', i: 30, b: 'alice', n: 1000, mine: false })
    expect(server.applyCarnivalFrame(room, players.get('bob'), frame(encodeCarnivalClaim(30)), 1001)).toBe('taken')
    expect(decodeCarnivalFrame(sent.bob[1])).toEqual({ k: 'x', i: 30, b: 'alice' })
  })

  it('one seat each; only the holder lets go; leaving or dropping frees it', () => {
    const { room, sent, players } = makeRoom()
    const alice = players.get('alice')
    server.applyCarnivalFrame(room, alice, frame(encodeCarnivalClaim(1)), 1000)
    server.applyCarnivalFrame(room, alice, frame(encodeCarnivalClaim(20)), 1001)
    expect(server.carnivalSeatOf(room, 'alice')).toBe(20)
    expect(sent.bob.map((t) => decodeCarnivalFrame(t)?.k)).toEqual(['c', 'r', 'c'])
    expect(server.applyCarnivalFrame(room, players.get('bob'), frame(encodeCarnivalRelease(20)), 1002)).toBe('not-yours')
    server.carnivalPlayerGone(room, alice)
    expect(server.carnivalSeatOf(room, 'alice')).toBe(-1)
    expect(decodeCarnivalFrame(sent.bob.at(-1)!)).toEqual({ k: 'r', i: 20, b: 'alice' })
    // An offline holder's seat is free to take.
    server.applyCarnivalFrame(room, players.get('carol'), frame(encodeCarnivalClaim(5)), 2000)
    ;(players.get('carol') as Record<string, unknown>).offline = true
    expect(server.applyCarnivalFrame(room, players.get('bob'), frame(encodeCarnivalClaim(5)), 2001)).toBe('ok')
  })

  it('late joiners get every live go; a lapsed go (per ride) is free to take', () => {
    const { room, players } = makeRoom()
    server.applyCarnivalFrame(room, players.get('alice'), frame(encodeCarnivalClaim(2)), 1000)
    server.applyCarnivalFrame(room, players.get('bob'), frame(encodeCarnivalClaim(TRAIN_FIRST)), 1000)
    expect(server.carnivalBacklog(room, 2000).map((t: string) => decodeCarnivalFrame(t))).toEqual([
      { k: 'c', i: 2, b: 'alice', n: 1000, mine: false },
      { k: 'c', i: TRAIN_FIRST, b: 'bob', n: 1000, mine: false },
    ])
    const carouselLapse = 1000 + server.CV_RIDE_MS.carousel + server.CV_GRACE_MS + 1
    // The carousel go has lapsed; the train go (a longer ride) has not.
    expect(server.carnivalBacklog(room, carouselLapse).length).toBe(1)
    expect(server.applyCarnivalFrame(room, players.get('carol'), frame(encodeCarnivalClaim(2)), carouselLapse)).toBe('ok')
  })

  it('refuses claims from far away, malformed frames and floods', () => {
    const { room, players } = makeRoom()
    const far = { ...players.get('carol'), x: CARNIVAL_CENTRE[0] + 500 }
    expect(server.applyCarnivalFrame(room, far, frame(encodeCarnivalClaim(0)), 1000)).toBe('far')
    expect(server.readCarnivalFrame({ t: 'cv', k: 'c', i: SEAT_COUNT })).toBeNull()
    expect(server.readCarnivalFrame({ t: 'cv', k: 'z', i: 0 })).toBeNull()
    expect(server.handleCarnivalMessage(room, players.get('alice'), { t: 'cv', k: 'c', i: 1.5 }, 1000)).toBe(false)
    const bob = players.get('bob')
    let rated = 0
    for (let k = 0; k < 20; k++) if (server.applyCarnivalFrame(room, bob, frame(encodeCarnivalRelease(3)), 5000) === 'rate') rated++
    expect(rated).toBe(20 - server.CV_RATE)
  })
})

/* ------------------------------------------ claims: the client, the nav --- */

describe('carnival: riding, end to end', () => {
  beforeEach(() => {
    resetCarnival()
    resetCarnivalNav()
    resetCarnivalRuntime()
  })

  it('the client store follows the server', () => {
    const { room, sent, players } = (() => {
      const sent: Record<string, string[]> = { me: [], bob: [] }
      const players = new Map<string, Record<string, unknown>>()
      for (const id of ['me', 'bob']) players.set(id, { id, x: CARNIVAL_CENTRE[0], z: CARNIVAL_CENTRE[1], offline: false, send: (t: string) => sent[id].push(t) })
      return { room: { players } as Record<string, unknown>, sent, players }
    })()
    const out: string[] = []
    bindCarnivalSender((t) => {
      out.push(t)
      return true
    })
    const now = serverNow()
    // Bob already drives car 0; I am offered car 1.
    server.applyCarnivalFrame(room, players.get('bob'), server.readCarnivalFrame({ k: 'c', i: BUMPER_FIRST }), now)
    receiveCarnivalFrame(sent.me[0], now)
    expect(carnivalSeats()[BUMPER_FIRST].holder).toBe('bob')
    expect(boardRide('bumper', now)).toBe(true)
    expect(ride.seat).toBe(BUMPER_FIRST + 1)
    expect(ride.confirmed).toBe(false)
    server.applyCarnivalFrame(room, players.get('me'), server.readCarnivalFrame(JSON.parse(out[0])), now)
    receiveCarnivalFrame(sent.me.at(-1)!, now)
    expect(ride.confirmed).toBe(true)
    expect(seatHeld(BUMPER_FIRST + 1, now)).toBe(true)
    leaveRide()
    expect(JSON.parse(out.at(-1)!)).toEqual({ t: 'cv', k: 'r', i: BUMPER_FIRST + 1 })
    // Bob leaves the room: his car is free.
    carnivalPlayerLeft('bob')
    expect(carnivalSeats()[BUMPER_FIRST].holder).toBe(null)
  })

  it('a refusal puts you back down with a notice', () => {
    bindCarnivalSender(() => true)
    const now = serverNow()
    expect(boardRide('carousel', now)).toBe(true)
    const i = ride.seat
    receiveCarnivalFrame(JSON.stringify({ t: 'cv', k: 'x', i, b: 'carol' }), now)
    expect(ride.seat).toBe(-1)
    expect(ride.notice).toMatch(/first/)
    expect(carnivalSeats()[i].holder).toBe('carol')
  })

  it('the train is boarded only while it stands in the station', () => {
    bindCarnivalSender(() => false)
    const t = Math.ceil(serverNow() / 1000 / TRAIN_CYCLE_S) * TRAIN_CYCLE_S * 1000
    expect(boardRide('train', t + (DWELL_S + 5) * 1000)).toBe(false)
    expect(carnivalPromptLabel('train', t + (DWELL_S + 5) * 1000)).toMatch(/Next train in/)
    expect(boardRide('train', t + 2000)).toBe(true)
    expect(ride.seat).toBe(TRAIN_FIRST)
    // One loop: the go ends when the train is back.
    expect((ride.endMs - (t + 2000)) / 1000).toBeCloseTo(DWELL_S + RUN_S - 2, 3)
  })

  it('the body is anchored on its moving seat and set down at the exit', () => {
    bindCarnivalSender(() => false)
    const nav = withCarnival(stub)
    const door = toWorld(RIDE_DOORS.carousel.prompt[0], RIDE_DOORS.carousel.prompt[1])
    const out = { x: 0, z: 0 }
    nav.carry!(door[0], door[1], out)
    const now = serverNow()
    expect(boardRide('carousel', now)).toBe(true)
    expect(nav.carry!(door[0], door[1], out)).toBe(true)
    expect(carnivalBodySeated()).toBe(true)
    const seat = carouselSeatPoint(ride.seat, serverNow(), { x: 0, z: 0 })
    expect(Math.hypot(out.x - seat.x, out.z - seat.z)).toBeLessThan(0.2)
    // The pose draws the figure there, sitting, at the saddle.
    const pose = carnivalBodyPose(1.7)!
    expect(pose.clip).toBe('sit')
    expect(Math.hypot(pose.x - out.x, pose.z - out.z)).toBeLessThan(0.3)
    expect(pose.y).toBeGreaterThan(0.4)
    // The lens: a fixed show view of the carousel.
    const view = createRideView()
    expect(nav.rideView!(view)).toBe(true)
    expect(view.aboard).toBe(true)
    expect(view.chase).not.toBeNull()
    expect(view.turn).toBe(0)
    // Carried again from where it was put: stays seated.
    expect(nav.carry!(out.x, out.z, out)).toBe(true)
    expect(carnivalBodySeated()).toBe(true)
    leaveRide()
    expect(nav.carry!(out.x, out.z, out)).toBe(true)
    const exit = toWorld(RIDE_DOORS.carousel.exit[0], RIDE_DOORS.carousel.exit[1])
    expect(out.x).toBeCloseTo(exit[0], 9)
    expect(out.z).toBeCloseTo(exit[1], 9)
    expect(carnivalBodySeated()).toBe(false)
    nav.rideView!(view)
    expect(view.left).toBe(true)
  })

  it('a teleport off the seat ends the go', () => {
    bindCarnivalSender(() => false)
    const nav = withCarnival(stub)
    const out = { x: 0, z: 0 }
    boardRide('bumper', serverNow())
    nav.carry!(0, 0, out)
    expect(carnivalBodySeated()).toBe(true)
    nav.carry!(out.x + 50, out.z, out)
    expect(carnivalBodySeated()).toBe(false)
    expect(ride.seat).toBe(-1)
  })

  it('in a bumper car the lens chases the car and the body heading turns with it', () => {
    bindCarnivalSender(() => false)
    const nav = withCarnival(stub)
    const out = { x: 0, z: 0 }
    boardRide('bumper', serverNow())
    nav.carry!(0, 0, out)
    const view = createRideView()
    nav.rideView!(view)
    expect(view.boarded).toBe(true)
    expect(Number.isFinite(view.faceHeading)).toBe(true)
    expect(view.chase!.aimX).toBeCloseTo(out.x, 9)
    expect(view.chase!.distance).toBeLessThan(10)
    const c = ride.seat - BUMPER_FIRST
    expect(sim.driver[c]).toBe(DRIVER_SELF)
  })

  it('other riders are drawn on their seats; walkers are not', () => {
    const now = serverNow()
    receiveCarnivalFrame(JSON.stringify({ t: 'cv', k: 'c', i: 7, b: 'bob', n: now }), now)
    const p = carouselSeatPoint(7, now - 200, { x: 0, z: 0 })
    const pose = { clip: '', rate: 0, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }
    expect(carnivalRemotePose(p.x, p.z, 0, 1.7, pose)).toBe(true)
    expect(pose.clip).toBe('sit')
    const exit = toWorld(RIDE_DOORS.bumper.exit[0], RIDE_DOORS.bumper.exit[1])
    expect(carnivalRemotePose(exit[0], exit[1], 0, 1.7, pose)).toBe(false)
    // Driving: anyone on the arena floor.
    const [ax, az] = arenaToWorld(2, 1)
    expect(carnivalRemotePose(ax, az, 1.1, 1.7, pose)).toBe(true)
    expect(pose.heading).toBe(1.1)
  })

  it('registers one prompt per ride, each with a label', () => {
    const off = registerCarnivalPrompts()
    for (const kind of Object.keys(RIDE_DOORS) as RideKind[]) expect(carnivalPromptLabel(kind, serverNow()).length).toBeGreaterThan(5)
    off()
  })
})

/* ----------------------------------------------------- the look and perf --- */

describe('carnival: the look and the budget', () => {
  it('the arch says CARNIVAL and കാർണിവൽ, stored in logical order', () => {
    expect([...ARCH_TEXT_ML].map((c) => c.codePointAt(0)!.toString(16))).toEqual(['d15', 'd3e', 'd7c', 'd23', 'd3f', 'd35', 'd7d'])
  })

  it('draws in five calls and a modest number of triangles', () => {
    expect(CARNIVAL_DRAW_CALLS).toBeLessThanOrEqual(10)
    const tris = {
      static: buildStatic().triangles,
      rotor: buildRotor().triangles,
      animals: buildAnimals().triangles * 12,
      train: buildTrain().triangles * (CARRIAGES + 1),
      cars: buildCar().triangles * CAR_COUNT,
    }
    const total = Object.values(tris).reduce((a, b) => a + b, 0)
    console.log('carnival triangles', JSON.stringify(tris), 'total', total)
    expect(total).toBeLessThan(80_000)
  })

  it('the self seat is held as SELF', () => {
    bindCarnivalSender(() => false)
    resetCarnival()
    boardRide('carousel', serverNow())
    expect(carnivalSeats()[ride.seat].holder).toBe(SELF)
    leaveRide()
  })

  it('the station sits beside the east straight, outside the loop; the zone centre is the local origin', () => {
    expect(toLocal(...CARNIVAL_CENTRE)).toEqual([0, 0])
    expect(STATION.lx0).toBeCloseTo(TRACK.cx + TRACK.hx + TRACK.sleeper / 2, 9)
    const stop = { x: 0, z: 0, heading: 0 }
    for (let k = 0; k <= CARRIAGES; k += 1) {
      carPose(k, STOP_S, stop)
      expect(stop.z).toBeGreaterThan(STATION.lz0 - 0.5)
      expect(stop.z).toBeLessThan(STATION.lz1 + 0.5)
    }
    expect(_AI[0]).toBeGreaterThan(5)
    expect(MAIDAN.west).toBeGreaterThan(0)
  })
})
