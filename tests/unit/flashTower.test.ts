import { beforeEach, describe, expect, it } from 'vitest'

import * as server from '../../server/flashtower.mjs'
import { MSG as SERVER_MSG } from '../../server/protocol.mjs'
import { MSG } from '../../src/net/protocol'
import { onLand } from '../../src/world/city/extent'
import { RESERVED_SITES } from '../../src/world/city/extent'
import { cellAt } from '../../src/world/map/grid'
import { MAP_LABELS } from '../../src/world/map/labels'
import { BRIDGE, ISLAND_CENTRE } from '../../src/world/marine/composition'
import { buildFestivalSolids, festivalPavedRuns, type Solid } from '../../src/world/navigation/festivalSolids'
import { createGroundSample, createPlayerMove, getPlayerNav, type PlayerNav } from '../../src/world/navigation/playerNav'
import { CLUB_SITES, STAGE_WORLD } from '../../src/world/stage/site'
import { veliToWorld } from '../../src/world/veli/frame'
import { createRideView } from '../../src/world/avatar/camera/rideView'
import { serverNow } from '../../src/net/serverClock'
import {
  BRAKE,
  BRAKE_STOP,
  CYCLE_S,
  DROP_MIN,
  G,
  LIFT_MAX,
  MANUAL_ACCEL,
  MANUAL_DOWN,
  MANUAL_UP,
  NPC_SEATS,
  REST_S,
  autoAnchorFor,
  autoAt,
  createLiftSample,
  dropAt,
  dropProfile,
  lowerAt,
  manualStep,
  seatAt,
  type SeatRecord,
} from '../../src/world/flashtower/motion'
import {
  BAY_POINTS,
  BODY,
  FLASH_TOWER,
  FLASH_TOWER_DRAW_CALLS,
  FOOTPRINT,
  GATE_V,
  SEAT_COUNT,
  SEAT_U,
  SIT_POINTS,
  flashTowerFloorAt,
  flashTowerSolids,
  inFlashTowerFootprint,
  seatPanY,
  toLocal,
  toWorld,
  DECK_Y,
} from '../../src/world/flashtower/site'
import {
  SELF,
  bindFlashSender,
  boardSeat,
  flashPlayerLeft,
  flashSeats,
  local,
  receiveFlashFrame,
  requestDrop,
  requestLeave,
  resetFlashTower,
  seatFree,
  setLocalInput,
  stepFlashTower,
  toggleMode,
} from '../../src/world/flashtower/store'
import { decodeFlashFrame, encodeClaim, encodeRelease, encodeState } from '../../src/world/flashtower/wire'
import { CHASE, LENS_BACK, LENS_CLEAR, LENS_RAILS, clampFlashCamera, flashBodySeat, withFlashTower, withFlashGround } from '../../src/world/flashtower/nav'
import {
  buildGlowGeometry,
  buildRestraintGeometry,
  buildSeatGeometry,
  buildSignGeometry,
  buildTowerGeometry,
} from '../../src/world/flashtower/geometry'

/* ------------------------------------------------------------ helpers --- */

function penetration(s: Solid, x: number, z: number, radius: number): number {
  if (s.kind === 'circle') return Math.max(0, s.r + radius - Math.hypot(x - s.x, z - s.z))
  if (s.kind === 'capsule') {
    const ex = s.bx - s.ax
    const ez = s.bz - s.az
    const len2 = ex * ex + ez * ez
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - s.ax) * ex + (z - s.az) * ez) / len2)) : 0
    return Math.max(0, s.r + radius - Math.hypot(x - (s.ax + ex * t), z - (s.az + ez * t)))
  }
  const dx = x - s.x
  const dz = z - s.z
  const u = dx * s.cu + dz * s.su
  const v = -dx * s.su + dz * s.cu
  const du = Math.max(0, Math.abs(u) - s.hu)
  const dv = Math.max(0, Math.abs(v) - s.hv)
  return Math.max(0, radius - Math.hypot(du, dv))
}

/** Points over the footprint, every 0.5 m. */
function footprintPoints(): [number, number][] {
  const out: [number, number][] = []
  for (let u = FOOTPRINT.u0; u <= FOOTPRINT.u1 + 1e-6; u += 0.5) {
    for (let v = FOOTPRINT.v0; v <= FOOTPRINT.v1 + 1e-6; v += 0.5) {
      const [x, z] = toWorld(u, v)
      if (inFlashTowerFootprint(x, z, 0.01)) out.push([x, z])
    }
  }
  return out
}

const mine = new Set(flashTowerSolids().map((s) => JSON.stringify(s)))

/* ---------------------------------------------------------- placement --- */

describe('flash tower: placement', () => {
  it('stands in I14, on dry land', () => {
    const [cx, cz] = toWorld(0, (FOOTPRINT.v0 + FOOTPRINT.v1) / 2)
    expect(cellAt(cx, cz)?.label).toBe('I14')
    expect(FLASH_TOWER.cell).toBe('I14')
    for (const [x, z] of footprintPoints()) expect(onLand(x, z)).toBe(true)
  })

  it('keeps every solid of its own 11 m clear of Club effigy 8 (its 10.5 m disc and a body)', () => {
    const [ex, ez] = veliToWorld(CLUB_SITES[7][0], CLUB_SITES[7][1])
    for (const s of flashTowerSolids()) expect(penetration(s, ex, ez, 11.5)).toBe(0)
    for (const [x, z] of footprintPoints()) expect(Math.hypot(x - ex, z - ez)).toBeGreaterThan(11.5)
  })

  it('overlaps nothing else solid, no path and no reserved plot', () => {
    const others = buildFestivalSolids().filter((s) => !mine.has(JSON.stringify(s)))
    const points = footprintPoints()
    for (const s of others) {
      for (const [x, z] of points) {
        if (penetration(s, x, z, 0.5) > 0) throw new Error(`footprint (${x.toFixed(1)}, ${z.toFixed(1)}) hits ${s.tag}`)
      }
    }
    for (const run of festivalPavedRuns()) {
      for (let k = 0; k <= 10; k += 1) {
        const x = run.from[0] + ((run.to[0] - run.from[0]) * k) / 10
        const z = run.from[1] + ((run.to[1] - run.from[1]) * k) / 10
        expect(inFlashTowerFootprint(x, z, run.width / 2 + 0.5)).toBe(false)
      }
    }
    for (const site of RESERVED_SITES) {
      for (const [x, z] of points) {
        const inside = x >= site.bounds.minX && x <= site.bounds.maxX && z >= site.bounds.minZ && z <= site.bounds.maxZ
        expect(inside, site.id).toBe(false)
      }
    }
  })

  it('faces its riders into the festival: between the Rainbow Bridge and the main stage', () => {
    const bearing = (x: number, z: number) => Math.atan2(-(x - FLASH_TOWER.x), -(z - FLASH_TOWER.z))
    const bridge = bearing(BRIDGE[0], BRIDGE[1])
    const stage = bearing(STAGE_WORLD[0], STAGE_WORLD[1])
    const pappanji = bearing(ISLAND_CENTRE[0], ISLAND_CENTRE[1])
    expect(FLASH_TOWER.facing).toBeGreaterThan(bridge)
    expect(FLASH_TOWER.facing).toBeLessThan(Math.max(stage, pappanji))
  })

  it('is on the aerial map', () => {
    const label = MAP_LABELS.find((l) => l.id === 'flashtower')
    expect(label?.text).toBe('Flash Tower')
    expect(inFlashTowerFootprint(label!.x, label!.z)).toBe(true)
  })
})

/* -------------------------------------------------------- the platform --- */

describe('flash tower: the platform', () => {
  it('has a deck and a stair of 0.17 m steps, and nothing to stand on elsewhere', () => {
    const [bx, bz] = BAY_POINTS[3]
    expect(flashTowerFloorAt(bx, bz)).toBe(DECK_Y)
    let last = 0
    for (let v = 6.15; v >= 3.75; v -= 0.1) {
      const [x, z] = toWorld(0, v)
      const y = flashTowerFloorAt(x, z)!
      expect(y).toBeGreaterThanOrEqual(last)
      expect(y - last).toBeLessThanOrEqual(0.2)
      last = y
    }
    const [ox, oz] = toWorld(0, 9)
    expect(flashTowerFloorAt(ox, oz)).toBeNull()
  })

  it('can be walked onto up the stair, to every bay; the seats behind the gate cannot', () => {
    const nav = withFlashTower(getPlayerNav())
    const move = createPlayerMove()
    // From the stair's foot, up onto the deck.
    let [x, z] = toWorld(0, 7.2)
    const walk = (tx: number, tz: number, steps = 400) => {
      for (let k = 0; k < steps; k += 1) {
        const dx = tx - x
        const dz = tz - z
        const d = Math.hypot(dx, dz)
        if (d < 0.05) break
        const s = Math.min(0.1, d)
        nav.move(x, z, (dx / d) * s, (dz / d) * s, 0.35, move)
        x = move.x
        z = move.z
      }
    }
    for (let i = 0; i < SEAT_COUNT; i += 1) {
      walk(...toWorld(0, 3.0))
      walk(BAY_POINTS[i][0], BAY_POINTS[i][1])
      expect(Math.hypot(x - BAY_POINTS[i][0], z - BAY_POINTS[i][1]), `bay ${i + 1}`).toBeLessThan(0.15)
      expect(move.y).toBe(DECK_Y)
    }
    // And on through the gate toward the seat: stopped at the gate rail.
    walk(SIT_POINTS[2][0], SIT_POINTS[2][1])
    const at = toLocal(x, z, { u: 0, v: 0 })
    expect(at.v).toBeGreaterThan(GATE_V + 0.3)
    // Round the back, into the lattice: stopped.
    ;[x, z] = toWorld(0, BODY.v0 - 3)
    walk(...toWorld(0, BODY.v0 + 0.5))
    expect(toLocal(x, z, { u: 0, v: 0 }).v).toBeLessThan(BODY.v0)
  })
})

/* ------------------------------------------------------------- motion --- */

describe('flash tower: how a seat moves', () => {
  const s = createLiftSample()

  it('auto: rests, lifts slowly to the top, hangs, falls, brakes hard but safely, settles, repeats', () => {
    let prev = autoAt(0, createLiftSample()).l
    let top = 0
    let maxUp = 0
    let maxDown = 0
    let maxDecel = 0
    let prevV = 0
    const dt = 0.005
    for (let t = dt; t < CYCLE_S * 2; t += dt) {
      autoAt(t, s)
      top = Math.max(top, s.l)
      // Continuous: no jump bigger than the speed allows.
      expect(Math.abs(s.l - prev)).toBeLessThan(25 * dt)
      maxUp = Math.max(maxUp, s.v)
      maxDown = Math.min(maxDown, s.v)
      if (s.phase === 'brake') maxDecel = Math.max(maxDecel, (s.v - prevV) / dt)
      expect(s.l).toBeGreaterThanOrEqual(-1e-9)
      prev = s.l
      prevV = s.v
    }
    expect(top).toBeCloseTo(LIFT_MAX, 6)
    expect(maxUp).toBeLessThan(4.5) // a slow climb
    expect(maxDown).toBeLessThan(-18) // a real free fall
    expect(maxDecel).toBeLessThan(1.7 * G)
    expect(autoAt(CYCLE_S - 0.01, s).l).toBeLessThan(0.01)
    expect(autoAt(REST_S / 2, s).phase).toBe('rest')
  })

  it('a drop from any height brakes to a stop at BRAKE_STOP, never under it', () => {
    for (const [l0, v0] of [
      [LIFT_MAX, 0],
      [20, 0],
      [DROP_MIN, 0],
      [30, 3],
    ]) {
      const p = dropProfile(l0, v0)
      let low = Infinity
      for (let t = 0; t <= p.tEnd + 1; t += 0.002) {
        dropAt(p, t, s)
        low = Math.min(low, s.l)
      }
      expect(low).toBeGreaterThan(BRAKE_STOP - 1e-6)
      expect(dropAt(p, p.tEnd + 0.01, s)).toBe(true)
      expect(s.l).toBe(BRAKE_STOP)
      expect(p.vb / (p.tEnd - p.tb)).toBeCloseTo(BRAKE, 6)
    }
  })

  it('manual: never faster than its limits, never out of the track, stops at both ends', () => {
    let l = 0
    let v = 0
    const dt = 1 / 60
    for (let k = 0; k < 60 * 30; k += 1) {
      manualStep(l, v, 1, dt, s)
      expect(s.v).toBeLessThanOrEqual(MANUAL_UP + 1e-9)
      // Eased: the stop at the top brakes a touch harder than it accelerates;
      // only the final frame that settles onto the stop (< 0.2 m/s) is a hard stop.
      if (s.l < LIFT_MAX) expect(Math.abs(s.v - v)).toBeLessThanOrEqual(MANUAL_ACCEL * dt * 1.5)
      else expect(v).toBeLessThan(0.2)
      l = s.l
      v = s.v
    }
    expect(l).toBeCloseTo(LIFT_MAX, 1)
    expect(l).toBeLessThanOrEqual(LIFT_MAX)
    for (let k = 0; k < 60 * 30; k += 1) {
      manualStep(l, v, -1, dt, s)
      expect(s.v).toBeGreaterThanOrEqual(-MANUAL_DOWN - 1e-9)
      expect(s.l).toBeGreaterThanOrEqual(0)
      l = s.l
      v = s.v
    }
    expect(l).toBeLessThan(0.05)
  })

  it('joins the cycle at the height it is at, and lowers to the deck', () => {
    for (const l of [0, 12, 33]) {
      const anchor = autoAnchorFor(l, 100)
      expect(autoAt(100 - anchor, s).l).toBeCloseTo(l, 3)
    }
    lowerAt(30, 0, s)
    expect(s.l).toBe(30)
    expect(lowerAt(30, 60, s)).toBe(true)
    expect(s.l).toBe(0)
  })

  it('every client computes the same height from the same record (deterministic on the shared clock)', () => {
    const rec: SeatRecord = { m: 'auto', n: 0, l: 0, v: 0, a: 1_000_000, d: false }
    const a = seatAt(rec, 1_012_345, createLiftSample()).l
    const b = seatAt({ ...rec }, 1_012_345, createLiftSample()).l
    expect(a).toBe(b)
    const drop: SeatRecord = { m: 'manual', n: 5000, l: 30, v: 0, a: 0, d: true }
    expect(seatAt(drop, 6000, s).l).toBeCloseTo(30 - 0.5 * G, 6)
  })
})

/* -------------------------------------------------------------- seats --- */

describe('flash tower: eight separate seats', () => {
  let sent: string[] = []
  beforeEach(() => {
    resetFlashTower()
    sent = []
    bindFlashSender((t) => {
      sent.push(t)
      return true
    })
  })

  const step = (from: number, seconds: number, dt = 1 / 30) => {
    let t = from
    for (let k = 0; k < seconds / dt; k += 1) {
      t += dt * 1000
      stepFlashTower(t, dt)
    }
    return t
  }

  it('boards only a free seat at the bottom, and claims it with the room', () => {
    const now = 10_000_000
    stepFlashTower(now, 0)
    const free = [0, 2, 3, 5, 7].find((i) => seatFree(i, now))!
    expect(boardSeat(free, now)).toBe(true)
    expect(flashSeats()[free].holder).toBe(SELF)
    expect(decodeFlashFrame(sent[0])).toBeNull() // a client frame, not a server one
    expect(JSON.parse(sent[0])).toEqual({ t: 'ft', k: 'c', i: free })
    // A second seat while riding: no.
    expect(boardSeat((free + 1) % 8, now)).toBe(false)
  })

  it('moves each seat on its own: yours manual, another rider auto, the rest at rest', () => {
    let now = 20_000_000
    stepFlashTower(now, 0)
    boardSeat(0, now)
    // Another player has seat 3, in auto from now.
    receiveFlashFrame(JSON.stringify({ t: 'ft', k: 'c', i: 3, b: 'bob' }), now)
    receiveFlashFrame(JSON.stringify({ t: 'ft', k: 's', i: 3, b: 'bob', m: 'a', n: now, l: 0, v: 0, a: now - REST_S * 1000 }), now)
    setLocalInput(true, false, now)
    expect(local.mode).toBe('manual')
    now = step(now, 6)
    const seats = flashSeats()
    expect(seats[0].l).toBeGreaterThan(10)
    // Seat 3 is on its cycle's lift, and at a different height from yours.
    expect(seats[3].phase).toBe('lift')
    expect(Math.abs(seats[3].l - seats[0].l)).toBeGreaterThan(1)
    // The empty, non-NPC seats sit still at the bottom.
    for (const i of [2, 5, 7]) expect(seats[i].l).toBe(0)
    // Let go: yours holds; theirs keeps climbing.
    setLocalInput(false, false, now)
    now = step(now, 3)
    const held = seats[0].l
    const theirs = seats[3].l
    now = step(now, 2)
    expect(seats[0].l).toBeCloseTo(held, 6)
    expect(seats[3].l).toBeGreaterThan(theirs)
  })

  it('a seat that is up cannot be boarded, and a taken one shows as taken', () => {
    const now = 30_000_000
    receiveFlashFrame(JSON.stringify({ t: 'ft', k: 'c', i: 2, b: 'bob' }), now)
    expect(seatFree(2, now)).toBe(false)
    expect(boardSeat(2, now)).toBe(false)
    // Bob gets off up top (his client lowers first, but say he dropped): the seat comes down before it is free.
    flashSeats()[2].l = 20
    flashPlayerLeft('bob')
    expect(flashSeats()[2].holder).toBeNull()
    expect(seatFree(2, now)).toBe(false)
    const later = step(now, 8)
    expect(seatFree(2, later)).toBe(true)
  })

  it('drop (F) from manual falls and brakes; E up top takes you down first, then off', () => {
    let now = 40_000_000
    stepFlashTower(now, 0)
    boardSeat(0, now)
    toggleMode(now)
    expect(local.mode).toBe('manual')
    setLocalInput(true, false, now)
    now = step(now, 10)
    setLocalInput(false, false, now)
    now = step(now, 2)
    const top = flashSeats()[0].l
    expect(top).toBeGreaterThan(DROP_MIN)
    expect(requestDrop(now)).toBe(true)
    now = step(now, 0.6)
    expect(flashSeats()[0].phase).toBe('fall')
    now = step(now, 5)
    expect(flashSeats()[0].l).toBeCloseTo(BRAKE_STOP, 3)
    // E while up: going down, then off at the bottom, with a release to the room.
    requestLeave(now)
    expect(local.leaving).toBe(true)
    expect(local.seat).toBe(0)
    now = step(now, 6)
    expect(local.seat).toBe(-1)
    expect(local.pending).toBe('leave')
    expect(sent.some((t) => JSON.parse(t).k === 'r')).toBe(true)
  })

  it('the server refusing your claim puts you back on the walkway', () => {
    const now = 50_000_000
    stepFlashTower(now, 0)
    boardSeat(0, now)
    receiveFlashFrame(JSON.stringify({ t: 'ft', k: 'x', i: 0, b: 'carol' }), now)
    expect(local.seat).toBe(-1)
    expect(local.pending).toBe('leave')
    expect(flashSeats()[0].holder).toBe('carol')
  })

  it('NPC visitors ride some empty seats, on their own cycles', () => {
    let now = 60_000_000
    now = step(now, CYCLE_S)
    const heights = NPC_SEATS.map((i) => flashSeats()[i].l)
    expect(NPC_SEATS.some((i) => flashSeats()[i].npc)).toBe(true)
    expect(new Set(heights.map((h) => h.toFixed(2))).size).toBeGreaterThan(1)
  })
})

/* ----------------------------------------------------- rider attached --- */

describe('flash tower: the rider sits in the seat', () => {
  beforeEach(() => {
    resetFlashTower()
    bindFlashSender(() => false)
  })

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

  it('a remounted nav (a hot reload, re-entering) sits the body back in the seat the store holds', () => {
    const now = serverNow()
    stepFlashTower(now, 0)
    withFlashTower(stub).carry!(BAY_POINTS[2][0], BAY_POINTS[2][1], { x: 0, z: 0 })
    expect(boardSeat(2, now)).toBe(true)
    const first = withFlashTower(stub)
    const out = { x: 0, z: 0 }
    expect(first.carry!(BAY_POINTS[2][0], BAY_POINTS[2][1], out)).toBe(true)
    expect(flashBodySeat()).toBe(2)
    // The scene remounts mid-ride: a new wrapper, the store still seated.
    const again = withFlashTower(stub)
    expect(flashBodySeat()).toBe(-1)
    expect(again.carry!(BAY_POINTS[2][0], BAY_POINTS[2][1], out)).toBe(true)
    expect(out.x).toBeCloseTo(SIT_POINTS[2][0], 9)
    expect(out.z).toBeCloseTo(SIT_POINTS[2][1], 9)
    expect(flashBodySeat()).toBe(2)
  })

  it('is carried to the sit point, stands at the seat height, cannot walk, and the lens rises with it', () => {
    const nav = withFlashTower(stub)
    // The nav steps the tower on the real shared clock.
    const now = serverNow()
    stepFlashTower(now, 0)
    const [bx, bz] = BAY_POINTS[5]
    expect(boardSeat(5, now)).toBe(true)
    const out = { x: 0, z: 0 }
    expect(nav.carry!(bx, bz, out)).toBe(true)
    expect(out.x).toBeCloseTo(SIT_POINTS[5][0], 9)
    expect(out.z).toBeCloseTo(SIT_POINTS[5][1], 9)
    expect(flashBodySeat()).toBe(5)
    const view = createRideView()
    expect(nav.rideView!(view)).toBe(true)
    expect(view.boarded).toBe(true)
    expect(view.faceHeading).toBe(FLASH_TOWER.facing)
    expect(view.chase).not.toBeNull()
    // Up it goes (manual), and the body, the ground and the lens's lift follow exactly.
    setLocalInput(true, false, now)
    flashSeats()[5].l = 12.5
    const ground = nav.groundAt(out.x, out.z, createGroundSample())
    expect(ground.y).toBeCloseTo(seatPanY(12.5), 9)
    const move = nav.move(out.x, out.z, 1, 1, 0.35, createPlayerMove())
    expect(move.x).toBe(out.x)
    expect(move.z).toBe(out.z)
    expect(move.y).toBeCloseTo(seatPanY(12.5), 9)
    nav.rideView!(view)
    expect(view.lift).toBeCloseTo(12.5, 9)
    expect(view.chase!.aimY).toBeCloseTo(seatPanY(12.5) + CHASE.aimUp, 9)
    // A remote figure there would be drawn at the same height (their ground for the name tag too).
    const ground2 = withFlashGround(() => 0)
    expect(ground2(SIT_POINTS[5][0], SIT_POINTS[5][1])).toBeGreaterThan(10)
  })

  it('the lens never goes into the lattice or another seat, however it is dragged', () => {
    const out = { x: 0, z: 0 }
    const at = { u: 0, v: 0 }
    // Every seat at the same height as yours: the worst case for the neighbours.
    const level = (_j: number) => seatPanY(20) - 0.46
    const lensY = seatPanY(20) + 1.6
    for (const seat of [0, 3, 7]) {
      const [ax, az] = toWorld(SEAT_U[seat], CHASE.aimOut)
      let last: { u: number; v: number } | null = null
      for (let yaw = -Math.PI; yaw <= Math.PI; yaw += 0.01) {
        const d = CHASE.distance
        const x = ax + Math.sin(yaw) * d
        const z = az + Math.cos(yaw) * d
        const moved = clampFlashCamera(seat, x, lensY, z, out, level)
        toLocal(moved ? out.x : x, moved ? out.z : z, at)
        expect(at.v).toBeGreaterThanOrEqual(LENS_BACK - 1e-9)
        // Behind the rails only in its own slot, between them.
        const du = Math.abs(at.u - SEAT_U[seat])
        if (at.v < LENS_RAILS - 1e-6) expect(du).toBeLessThan(0.36)
        // Beside another seat's column, out in front of the seats.
        for (let j = 0; j < SEAT_COUNT; j += 1) {
          if (j !== seat && Math.abs(at.u - SEAT_U[j]) < 0.75) expect(at.v).toBeGreaterThanOrEqual(LENS_CLEAR - 1e-9)
        }
        // Continuous: a 0.01 rad drag never moves it more than a few centimetres.
        if (last !== null) expect(Math.hypot(at.u - last.u, at.v - last.v)).toBeLessThan(0.25)
        last = { u: at.u, v: at.v }
      }
    }
    // A neighbour far below does not push the lens out.
    const below = (_j: number) => seatPanY(0) - 0.46
    const [ax, az] = toWorld(SEAT_U[3], CHASE.aimOut)
    const x = ax + Math.sin(0.5) * CHASE.distance
    const z = az + Math.cos(0.5) * CHASE.distance
    clampFlashCamera(3, x, lensY, z, out, below)
    toLocal(out.x, out.z, at)
    expect(at.v).toBeLessThan(LENS_CLEAR)
  })
})

/* -------------------------------------------------------------- server --- */

describe('flash tower: the room server', () => {
  const makeRoom = () => {
    const sent: Record<string, string[]> = { alice: [], bob: [], carol: [] }
    const players = new Map<string, Record<string, unknown>>()
    for (const id of ['alice', 'bob', 'carol']) {
      players.set(id, { id, x: FLASH_TOWER.x + 2, z: FLASH_TOWER.z - 3, offline: false, send: (t: string) => sent[id].push(t) })
    }
    return { room: { players } as Record<string, unknown>, sent, players }
  }
  const frame = (text: string) => server.readFlashFrame(JSON.parse(text))

  it('shares its tag and its numbers with the client', () => {
    expect(SERVER_MSG.FLASH_TOWER).toBe(server.FT)
    expect(MSG.FLASH_TOWER).toBe(server.FT)
    expect(server.FT_SEATS).toBe(SEAT_COUNT)
    expect(server.FT_CENTRE).toEqual([FLASH_TOWER.x, FLASH_TOWER.z])
    expect(server.FT_LIFT_MAX_CM).toBe(LIFT_MAX * 100)
  })

  it('first claim wins; the second is refused and told who has it', () => {
    const { room, sent, players } = makeRoom()
    expect(server.applyFlashFrame(room, players.get('alice'), frame(encodeClaim(4)), 1000)).toBe('ok')
    expect(decodeFlashFrame(sent.alice[0])).toEqual({ k: 'c', i: 4, b: 'alice', mine: true })
    expect(decodeFlashFrame(sent.bob[0])).toEqual({ k: 'c', i: 4, b: 'alice', mine: false })
    expect(server.applyFlashFrame(room, players.get('bob'), frame(encodeClaim(4)), 1001)).toBe('taken')
    expect(decodeFlashFrame(sent.bob[1])).toEqual({ k: 'x', i: 4, b: 'alice' })
  })

  it('one seat each; only the rider sends its state or lets it go', () => {
    const { room, sent, players } = makeRoom()
    const alice = players.get('alice')
    server.applyFlashFrame(room, alice, frame(encodeClaim(1)), 1000)
    server.applyFlashFrame(room, alice, frame(encodeClaim(2)), 1001)
    expect(server.flashSeatOf(room, 'alice')).toBe(2)
    expect(sent.bob.map((t) => decodeFlashFrame(t)?.k)).toEqual(['c', 'r', 'c'])
    const rec: SeatRecord = { m: 'auto', n: 1002, l: 0, v: 0, a: 900, d: false }
    expect(server.applyFlashFrame(room, players.get('bob'), frame(encodeState(2, rec)), 1002)).toBe('not-yours')
    expect(server.applyFlashFrame(room, alice, frame(encodeState(2, rec)), 1002)).toBe('ok')
    const relayed = decodeFlashFrame(sent.bob[sent.bob.length - 1])
    expect(relayed).toMatchObject({ k: 's', i: 2, b: 'alice', rec: { m: 'auto', a: 900 } })
    expect(server.applyFlashFrame(room, players.get('bob'), frame(encodeRelease(2)), 1003)).toBe('not-yours')
    expect(server.applyFlashFrame(room, alice, frame(encodeRelease(2)), 1004)).toBe('ok')
    expect(server.flashSeatOf(room, 'alice')).toBe(-1)
  })

  it('frees a seat when its rider disconnects, and a newcomer hears who rides what', () => {
    const { room, sent, players } = makeRoom()
    const alice = players.get('alice')!
    server.applyFlashFrame(room, alice, frame(encodeClaim(6)), 1000)
    server.applyFlashFrame(room, alice, frame(encodeState(6, { m: 'manual', n: 1000, l: 12.34, v: 1.5, a: 0, d: false })), 1000)
    const backlog = server.flashBacklog(room).map((t: string) => decodeFlashFrame(t))
    expect(backlog[0]).toMatchObject({ k: 'c', i: 6, b: 'alice' })
    expect(backlog[1]).toMatchObject({ k: 's', i: 6, rec: { m: 'manual', l: 12.34, v: 1.5 } })
    alice.offline = true
    server.flashPlayerGone(room, alice)
    expect(decodeFlashFrame(sent.bob[sent.bob.length - 1])).toEqual({ k: 'r', i: 6, b: 'alice' })
    expect(server.flashBacklog(room)).toHaveLength(0)
    expect(server.applyFlashFrame(room, players.get('bob'), frame(encodeClaim(6)), 2000)).toBe('ok')
  })

  it('refuses claims from afar, malformed frames, and floods', () => {
    const { room, players } = makeRoom()
    const carol = players.get('carol')!
    carol.x = FLASH_TOWER.x + 200
    expect(server.applyFlashFrame(room, carol, frame(encodeClaim(0)), 1000)).toBe('far')
    expect(server.readFlashFrame({ t: 'ft', k: 'c', i: 8 })).toBeNull()
    expect(server.readFlashFrame({ t: 'ft', k: 's', i: 0, m: 'q', n: 1, l: 0, v: 0 })).toBeNull()
    expect(server.readFlashFrame({ t: 'ft', k: 'zz', i: 0 })).toBeNull()
    expect((server.readFlashFrame({ t: 'ft', k: 's', i: 0, m: 'm', n: 1, l: 999999, v: 0 }) as { l?: number } | null)?.l).toBe(server.FT_LIFT_MAX_CM)
    const bob = players.get('bob')!
    let rated = 0
    for (let k = 0; k < 40; k += 1) if (server.applyFlashFrame(room, bob, frame(encodeClaim(1)), 5000) === 'rate') rated++
    expect(rated).toBe(40 - server.FT_RATE)
  })
})

/* --------------------------------------------------------------- mesh --- */

describe('flash tower: meshes', () => {
  it('builds each piece as one geometry, low-poly, within budget', () => {
    const tower = buildTowerGeometry()
    const glow = buildGlowGeometry()
    const signs = buildSignGeometry()
    const seat = buildSeatGeometry()
    const restraint = buildRestraintGeometry()
    const tris = (g: { getAttribute(n: string): { count: number } }) => g.getAttribute('position').count / 3
    expect(tris(tower)).toBeLessThan(40_000)
    expect(tris(glow)).toBeLessThan(6_000)
    expect(tris(seat)).toBeLessThan(400)
    expect(tris(restraint)).toBeLessThan(200)
    expect(signs.getAttribute('uv').count).toBe(signs.getAttribute('position').count)
    // The tower is 50 m and change, and stands on the ground.
    tower.computeBoundingBox()
    expect(tower.boundingBox!.max.y).toBeGreaterThan(52)
    expect(tower.boundingBox!.min.y).toBeGreaterThan(-0.1)
    expect(FLASH_TOWER_DRAW_CALLS).toBe(6)
  })
})
