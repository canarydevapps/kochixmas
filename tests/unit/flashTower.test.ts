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
  DESCENT_ACCEL,
  DESCENT_BRAKE,
  DROP_MIN,
  G,
  HANG_S,
  LIFT_MAX,
  LIFT_S,
  LOWER_SPEED,
  MANUAL_ACCEL,
  MANUAL_BRAKE,
  MANUAL_DOWN,
  MANUAL_DOWN_ACCEL,
  MANUAL_UP,
  NPC_SEATS,
  REST_S,
  SETTLE_S,
  autoAnchorFor,
  autoAt,
  createLiftSample,
  descentProfile,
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
  PLATFORM,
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
  ATLAS,
  BLOCK_BOLTS,
  BLOCK_LINES,
  BLOCK_PX,
  NAME_BOLTS,
  NAME_PX,
  archPostsX,
  blockLayout,
  buildGlowGeometry,
  nameLayout,
  namePlanes,
  type PxBox,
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

/* ------------------------------------------- down 3x faster, up as ever --- */

describe('flash tower: coming down is three times faster, going up is not', () => {
  // The speeds before the change (the owner: "the down coming 3x faster, going up is slow ok").
  const OLD_LOWER_SPEED = 3.5
  const OLD_MANUAL_DOWN = 6
  const OLD_SETTLE_S = 2.5
  const OLD_SETTLE_PEAK = (1.5 * BRAKE_STOP) / OLD_SETTLE_S
  const oldLowerSeconds = (l0: number) => (Math.max(0, l0 - 2) + 1.5 * Math.min(2, l0)) / OLD_LOWER_SPEED
  const s = createLiftSample()

  /** Runs a descent and checks it: on track, smooth, braking within bounds, landing on the deck. */
  function traceLowering(l0: number, v0: number) {
    const p = descentProfile(l0, v0)
    const dt = 0.002
    let prevL = l0
    let prevV = v0
    let low = Infinity
    let high = -Infinity
    let fastest = 0
    let maxSpeedUp = 0
    let maxSlow = 0
    for (let t = dt; t <= p.tEnd + 0.5; t += dt) {
      lowerAt(l0, t, s, v0)
      low = Math.min(low, s.l)
      high = Math.max(high, s.l)
      fastest = Math.max(fastest, -s.v)
      const a = (s.v - prevV) / dt
      // Speeding up downward (or slowing a climb) vs slowing a descent.
      if (a < 0) maxSpeedUp = Math.max(maxSpeedUp, -a)
      else if (s.v < 0 || prevV < 0) maxSlow = Math.max(maxSlow, a)
      // The height follows the speed: no jumps anywhere.
      expect(Math.abs(s.l - prevL - ((s.v + prevV) / 2) * dt)).toBeLessThan(1e-4)
      prevL = s.l
      prevV = s.v
    }
    // Just before touchdown it is barely moving; then it is on the deck, stopped.
    lowerAt(l0, Math.max(0, p.tEnd - 0.02), s, v0)
    const touchdown = -s.v
    const done = lowerAt(l0, p.tEnd, s, v0)
    return { p, low, high, fastest, maxSpeedUp, maxSlow, touchdown, done, end: { l: s.l, v: s.v, phase: s.phase } }
  }

  it('cruises down at 3x the old speeds; the climb numbers are untouched', () => {
    expect(LOWER_SPEED).toBeCloseTo(3 * OLD_LOWER_SPEED, 9)
    expect(MANUAL_DOWN).toBeCloseTo(3 * OLD_MANUAL_DOWN, 9)
    expect(MANUAL_DOWN_ACCEL).toBeCloseTo(3 * MANUAL_ACCEL, 9)
    expect(MANUAL_UP).toBe(5)
    expect(MANUAL_ACCEL).toBe(3)
    expect(LIFT_S).toBe(16)
    // The auto lift's peak climb is still 1.5 LIFT_MAX / LIFT_S.
    let climb = 0
    for (let t = REST_S; t < REST_S + LIFT_S; t += 0.01) climb = Math.max(climb, autoAt(t, s).v)
    expect(climb).toBeCloseTo((1.5 * LIFT_MAX) / 16, 3)
    // Never speeding up downward harder than gravity; never slowing harder than the drop's brakes.
    expect(DESCENT_ACCEL).toBeLessThanOrEqual(G)
    expect(DESCENT_BRAKE).toBeLessThanOrEqual(BRAKE)
    expect(MANUAL_DOWN_ACCEL).toBeLessThanOrEqual(G)
    expect(MANUAL_BRAKE).toBeLessThanOrEqual(BRAKE)
  })

  it('get off from the top: 3x the speed, well under half the time, smooth, onto the deck and never under it', () => {
    const r = traceLowering(LIFT_MAX, 0)
    expect(r.fastest).toBeCloseTo(3 * OLD_LOWER_SPEED, 6)
    expect(r.p.tEnd).toBeLessThan(oldLowerSeconds(LIFT_MAX) / 2)
    expect(r.low).toBeGreaterThanOrEqual(0)
    expect(r.high).toBeLessThanOrEqual(LIFT_MAX)
    expect(r.maxSpeedUp).toBeLessThanOrEqual(DESCENT_ACCEL * 1.001)
    expect(r.maxSlow).toBeLessThanOrEqual(DESCENT_BRAKE * 1.001)
    expect(r.maxSlow).toBeGreaterThan(DESCENT_BRAKE * 0.9) // it does brake, firmly
    expect(r.touchdown).toBeLessThan(0.1)
    expect(r.done).toBe(true)
    expect(r.end).toEqual({ l: 0, v: 0, phase: 'rest' })
  })

  it('lowering from anywhere, at any speed it may have, lands cleanly within the bounds', () => {
    for (const l0 of [0.1, 0.5, 1, BRAKE_STOP, 8, 20, 33, LIFT_MAX]) {
      // Held; climbing (the auto lift at that height); coming down in manual
      // (up to its top speed, as fast as its own brake allows there).
      const lifting = autoAt(REST_S + LIFT_S * 0.5, s).v
      const manualMax = Math.min(MANUAL_DOWN, Math.sqrt(2 * MANUAL_BRAKE * l0))
      for (const v0 of [0, l0 < LIFT_MAX - 3 ? lifting : 0, -Math.min(3, manualMax), -manualMax]) {
        const r = traceLowering(l0, v0)
        const at = `from ${l0} m at ${v0.toFixed(2)} m/s`
        expect(r.low, at).toBeGreaterThanOrEqual(0)
        expect(r.high, at).toBeLessThanOrEqual(LIFT_MAX)
        expect(r.fastest, at).toBeLessThanOrEqual(Math.max(LOWER_SPEED, -v0) + 1e-6)
        expect(r.maxSpeedUp, at).toBeLessThanOrEqual(DESCENT_ACCEL * 1.001)
        expect(r.maxSlow, at).toBeLessThanOrEqual(DESCENT_BRAKE * 1.001)
        expect(r.touchdown, at).toBeLessThan(0.5)
        expect(r.end, at).toEqual({ l: 0, v: 0, phase: 'rest' })
      }
    }
  })

  it('a relayed lowering record is the rider’s own lowering, speed carried', () => {
    const rec: SeatRecord = { m: 'lower', n: 10_000, l: 22.5, v: -7.25, a: 0, d: false }
    for (const ms of [10_000, 10_400, 11_000, 12_500, 20_000]) {
      seatAt(rec, ms, s)
      const theirs = { l: s.l, v: s.v }
      lowerAt(22.5, (ms - 10_000) / 1000, s, -7.25)
      expect(theirs).toEqual({ l: s.l, v: s.v })
    }
    // Carried, not dropped: it leaves at the speed it had.
    seatAt(rec, 10_001, s)
    expect(s.v).toBeCloseTo(-7.25, 1)
  })

  it('manual down: 3x the top speed, braking within bounds, stops on the deck', () => {
    let l = LIFT_MAX
    let v = 0
    const dt = 1 / 60
    let fastest = 0
    let seconds = 0
    while (l > 0 && seconds < 30) {
      manualStep(l, v, -1, dt, s)
      fastest = Math.max(fastest, -s.v)
      expect(s.l).toBeGreaterThanOrEqual(0)
      // Each frame's change: picking up at MANUAL_DOWN_ACCEL, braking at MANUAL_BRAKE
      // (a touch more as it eases onto the deck), never past the drop's brakes;
      // only the very last frame onto the deck (< 0.5 m/s) is a hard stop.
      if (s.l > 0) expect(Math.abs(s.v - v)).toBeLessThanOrEqual(BRAKE * dt)
      else expect(-v).toBeLessThan(0.5)
      l = s.l
      v = s.v
      seconds += dt
    }
    expect(fastest).toBeCloseTo(3 * OLD_MANUAL_DOWN, 6)
    expect(l).toBe(0)
    // Old: 2 s up to 6 m/s, 28 m at 6, 2 s to stop = 8.67 s.
    expect(seconds).toBeLessThan(8.67 / 1.9)

    // Let go at full speed: brakes at MANUAL_BRAKE and holds, still above the deck.
    l = 30
    v = -MANUAL_DOWN
    for (let k = 0; k < 60 * 4; k += 1) {
      manualStep(l, v, 0, dt, s)
      if (v < 0) expect(s.v - v).toBeLessThanOrEqual(MANUAL_BRAKE * dt * 1.001)
      l = s.l
      v = s.v
    }
    expect(v).toBe(0)
    expect(l).toBeGreaterThan(0)
    expect(30 - l).toBeCloseTo((MANUAL_DOWN * MANUAL_DOWN) / (2 * MANUAL_BRAKE), 0)

    // Up pressed while coming down: brakes to a stop, then climbs at the climb's own pace.
    l = 20
    v = -MANUAL_DOWN
    for (let k = 0; k < 60 * 6; k += 1) {
      manualStep(l, v, 1, dt, s)
      if (v >= 0) expect(s.v - v).toBeLessThanOrEqual(MANUAL_ACCEL * dt * 1.001)
      l = s.l
      v = s.v
    }
    expect(v).toBeCloseTo(MANUAL_UP, 6)
  })

  it('manual up is exactly what it was', () => {
    // The climb as it was before the change.
    const oldUp = (l: number, v: number, dt: number) => {
      let nv = Math.abs(5 - v) <= 3 * dt ? 5 : v + Math.sign(5 - v) * 3 * dt
      nv = Math.min(nv, Math.sqrt(2 * 3 * Math.max(0, LIFT_MAX - l)))
      let nl = l + ((v + nv) / 2) * dt
      if (nl >= LIFT_MAX) {
        nl = LIFT_MAX
        if (nv > 0) nv = 0
      }
      return { l: nl, v: nv }
    }
    let l = 0
    let v = 0
    let ol = 0
    let ov = 0
    const dt = 1 / 60
    for (let k = 0; k < 60 * 20; k += 1) {
      manualStep(l, v, 1, dt, s)
      l = s.l
      v = s.v
      ;({ l: ol, v: ov } = oldUp(ol, ov, dt))
      expect(l).toBeCloseTo(ol, 9)
      expect(v).toBeCloseTo(ov, 9)
    }
  })

  it('auto: the settle comes in faster and as smoothly; the rest of the cycle is unchanged', () => {
    const drop = dropProfile(LIFT_MAX, 0)
    const settleStart = REST_S + LIFT_S + HANG_S + drop.tEnd
    expect(CYCLE_S).toBeCloseTo(settleStart + SETTLE_S, 9)
    expect(SETTLE_S).toBeLessThan(OLD_SETTLE_S / 1.9)
    let fastest = 0
    let maxSlow = 0
    let maxSpeedUp = 0
    const dt = 0.002
    let prevV = autoAt(settleStart + 1e-9, s).v
    expect(s.l).toBeCloseTo(BRAKE_STOP, 6)
    expect(s.v).toBeCloseTo(0, 6)
    expect(s.phase).toBe('settle')
    for (let t = settleStart + dt; t < CYCLE_S; t += dt) {
      autoAt(t, s)
      expect(s.l).toBeGreaterThanOrEqual(0)
      expect(s.l).toBeLessThanOrEqual(BRAKE_STOP)
      fastest = Math.max(fastest, -s.v)
      const a = (s.v - prevV) / dt
      if (a < 0) maxSpeedUp = Math.max(maxSpeedUp, -a)
      else maxSlow = Math.max(maxSlow, a)
      prevV = s.v
    }
    // The 3 m settle is too short to reach 3x within the bounds, but it gets most of the way.
    expect(fastest).toBeGreaterThan(2.5 * OLD_SETTLE_PEAK)
    expect(maxSpeedUp).toBeLessThanOrEqual(DESCENT_ACCEL * 1.001)
    expect(maxSlow).toBeLessThanOrEqual(DESCENT_BRAKE * 1.001)
    expect(autoAt(CYCLE_S - 1e-6, s).l).toBeLessThan(1e-6)
    expect(autoAt(CYCLE_S + 0.5, s).phase).toBe('rest')
  })
})

describe('flash tower: getting off, from auto and from manual', () => {
  beforeEach(() => {
    resetFlashTower()
    bindFlashSender(() => true)
  })

  const ride = (from: number, seconds: number, dt = 1 / 60) => {
    let t = from
    let fastest = 0
    let low = Infinity
    for (let k = 0; k < seconds / dt && local.seat >= 0; k += 1) {
      t += dt * 1000
      stepFlashTower(t, dt)
      if (local.seat >= 0) {
        fastest = Math.max(fastest, -flashSeats()[local.seat].v)
        low = Math.min(low, flashSeats()[local.seat].l)
      }
    }
    return { t, fastest, low }
  }

  it('E at the top of the auto cycle: down at 3x the old speed, off in well under half the old time', () => {
    let now = 70_000_000
    stepFlashTower(now, 0)
    expect(boardSeat(0, now)).toBe(true)
    // Boarded with 3 s of rest left; then the 16 s lift; into the hang.
    now = ride(now, 3 + LIFT_S + 1).t
    expect(flashSeats()[0].phase).toBe('hang')
    expect(flashSeats()[0].l).toBeCloseTo(LIFT_MAX, 3)
    const asked = now
    requestLeave(now)
    expect(local.mode).toBe('lower')
    const r = ride(now, 20)
    expect(local.seat).toBe(-1)
    expect(local.pending).toBe('leave')
    expect(r.fastest).toBeCloseTo(3 * 3.5, 2)
    expect(r.low).toBeGreaterThanOrEqual(0)
    const took = (r.t - asked) / 1000
    expect(took).toBeLessThan(11.7 / 2)
  })

  it('E part way up the auto lift: carries the climb into the descent, no jolt', () => {
    let now = 80_000_000
    stepFlashTower(now, 0)
    boardSeat(0, now)
    now = ride(now, 3 + LIFT_S / 2).t
    const at = flashSeats()[0]
    expect(at.phase).toBe('lift')
    const v0 = at.v
    expect(v0).toBeGreaterThan(1)
    requestLeave(now)
    const dt = 1 / 60
    stepFlashTower(now + dt * 1000, dt)
    // One frame on: still nearly the climb's speed, not a sudden fall.
    expect(Math.abs(flashSeats()[0].v - v0)).toBeLessThan(DESCENT_ACCEL * dt * 1.01)
    const r = ride(now + dt * 1000, 20)
    expect(local.seat).toBe(-1)
    expect(r.low).toBeGreaterThanOrEqual(0)
  })

  it('E while coming down fast in manual: brakes within bounds and lands', () => {
    let now = 90_000_000
    stepFlashTower(now, 0)
    boardSeat(0, now)
    toggleMode(now)
    setLocalInput(true, false, now)
    now = ride(now, 12).t
    setLocalInput(false, true, now)
    // 2 s picks up the full 18 m/s; the deck's brake curve is still below.
    now = ride(now, 2.1).t
    const v0 = flashSeats()[0].v
    expect(v0).toBeLessThan(-MANUAL_DOWN + 0.5)
    requestLeave(now)
    const dt = 1 / 120
    let prevV = flashSeats()[0].v
    let t = now
    let low = Infinity
    while (local.seat >= 0 && t < now + 20_000) {
      t += dt * 1000
      stepFlashTower(t, dt)
      if (local.seat < 0) break
      const seat = flashSeats()[0]
      expect(Math.abs(seat.v - prevV) / dt).toBeLessThanOrEqual(DESCENT_BRAKE * 1.02)
      low = Math.min(low, seat.l)
      prevV = seat.v
    }
    expect(local.seat).toBe(-1)
    expect(low).toBeGreaterThanOrEqual(0)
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

  it('passes every speed the faster descents send, unclamped (the server never runs the cycle)', () => {
    // The server's one motion number is its speed clamp: every speed a client
    // can put in a frame must fit under it, or riders would be seen wrong.
    const drop = dropProfile(LIFT_MAX, 0)
    const fastest = Math.max(MANUAL_UP, MANUAL_DOWN, LOWER_SPEED, drop.vb)
    expect(server.FT_SPEED_MAX_CM).toBeGreaterThanOrEqual(fastest * 100)
    for (const rec of [
      { m: 'lower', n: 1000, l: 30, v: -LOWER_SPEED, a: 0, d: false },
      { m: 'manual', n: 1000, l: 20, v: -MANUAL_DOWN, a: 0, d: false },
    ] as SeatRecord[]) {
      const f = frame(encodeState(0, rec)) as { v?: number } | null
      expect(f?.v).toBe(Math.round(rec.v * 100))
    }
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

/* -------------------------------------------------------------- signs --- */

describe('flash tower: the name signs', () => {
  const inside = (a: PxBox, b: PxBox) => a.x >= b.x - 1e-6 && a.y >= b.y - 1e-6 && a.x + a.w <= b.x + b.w + 1e-6 && a.y + a.h <= b.y + b.h + 1e-6
  const overlaps = (a: PxBox, b: PxBox) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  /** Atlas pixel to world (x, y) on a sign plane, through the mesh's own positions and UVs. */
  const mapper = (id: string) => {
    const plane = namePlanes().find((s) => s.id === id)!
    const signs = buildSignGeometry()
    const pos = signs.getAttribute('position')
    const uv = signs.getAttribute('uv')
    const nor = signs.getAttribute('normal')
    let quad = -1
    for (let i = 0; i < pos.count; i += 6) if (Math.abs(pos.getZ(i) - plane.z) < 1e-4 && Math.abs(pos.getY(i) - (plane.y - plane.h / 2)) < 1e-4) quad = i
    expect(quad, id).toBeGreaterThanOrEqual(0)
    expect(nor.getZ(quad), `${id} faces its viewers`).toBeCloseTo(plane.facing)
    // a: (u0, v0), b: (u1, v0), d: (u0, v1)
    const [a, b, d] = [0, 1, 5].map((k) => ({ x: pos.getX(quad + k), y: pos.getY(quad + k), u: uv.getX(quad + k), v: uv.getY(quad + k) }))
    expect(a.u).toBeCloseTo(plane.px.x / ATLAS)
    expect(b.u).toBeCloseTo((plane.px.x + plane.px.w) / ATLAS)
    expect(a.v).toBeCloseTo(1 - (plane.px.y + plane.px.h) / ATLAS)
    expect(d.v).toBeCloseTo(1 - plane.px.y / ATLAS)
    const world = (px: number, py: number) => ({
      x: a.x + (b.x - a.x) * ((px / ATLAS - a.u) / (b.u - a.u)),
      y: a.y + (d.y - a.y) * ((1 - py / ATLAS - a.v) / (d.v - a.v)),
    })
    return { plane, world }
  }

  it('nothing of the tower or its light strips stands in front of any name sign', () => {
    const meshes = [buildTowerGeometry(), buildGlowGeometry()]
    for (const s of namePlanes()) {
      let hits = 0
      for (const g of meshes) {
        const p = g.getAttribute('position').array as ArrayLike<number>
        for (let t = 0; t < p.length; t += 9) {
          const xs = [p[t], p[t + 3], p[t + 6]]
          const ys = [p[t + 1], p[t + 4], p[t + 7]]
          const zs = [p[t + 2], p[t + 5], p[t + 8]]
          // Any of the triangle on the viewer's side of the sign's plane, over the sign?
          const ahead = s.facing > 0 ? Math.max(...zs) > s.z + 1e-4 : Math.min(...zs) < s.z - 1e-4
          if (!ahead) continue
          // The arch's back is read from the deck's front edge, 2.4 m away: the
          // lattice beyond that is behind whoever reads it.
          const reach = s.id === 'arch-back' ? s.z - (PLATFORM.v1 - 0.2) : Infinity
          if (s.facing < 0 && Math.max(...zs) < s.z - reach) continue
          const overX = Math.min(...xs) < s.x + s.w / 2 && Math.max(...xs) > s.x - s.w / 2
          const overY = Math.min(...ys) < s.y + s.h / 2 && Math.max(...ys) > s.y - s.h / 2
          if (overX && overY) hits += 1
        }
      }
      expect(hits, s.id).toBe(0)
    }
  })

  it('the back board reads FLASH on top and TOWER under it, left to right as seen, every letter on the panel', () => {
    const { cells } = blockLayout()
    expect(BLOCK_LINES).toEqual(['FLASH', 'TOWER'])
    expect(cells.map((c) => c.ch).join('')).toBe('FLASHTOWER')
    const flash = cells.filter((c) => c.line === 0)
    const tower = cells.filter((c) => c.line === 1)
    expect(flash.map((c) => c.ch).join('')).toBe('FLASH')
    expect(tower.map((c) => c.ch).join('')).toBe('TOWER')
    // Atlas y runs down: every FLASH letter ends above where every TOWER letter starts.
    expect(Math.max(...flash.map((c) => c.y + c.h))).toBeLessThan(Math.min(...tower.map((c) => c.y)))
    for (const c of cells) {
      expect(inside(c, BLOCK_PX), c.ch).toBe(true)
      for (const bolt of BLOCK_BOLTS) expect(overlaps(c, bolt), `${c.ch} clear of the bolt`).toBe(false)
    }
    for (const bolt of BLOCK_BOLTS) expect(inside(bolt, BLOCK_PX)).toBe(true)

    const { plane, world } = mapper('back-board')
    // Letters at least 1.1 m tall on the board.
    expect((flash[0].h / BLOCK_PX.h) * plane.h).toBeGreaterThan(1.1)
    for (const c of cells) {
      for (const [px, py] of [[c.x, c.y], [c.x + c.w, c.y + c.h]]) {
        const w = world(px, py)
        expect(Math.abs(w.x - plane.x), `${c.ch} x`).toBeLessThanOrEqual(plane.w / 2 + 1e-6)
        expect(Math.abs(w.y - plane.y), `${c.ch} y`).toBeLessThanOrEqual(plane.h / 2 + 1e-6)
      }
    }
    const centres = cells.map((c) => world(c.x + c.w / 2, c.y + c.h / 2))
    // FLASH above TOWER in the world ...
    expect(Math.min(...centres.slice(0, 5).map((c) => c.y))).toBeGreaterThan(Math.max(...centres.slice(5).map((c) => c.y)))
    // ... and, facing -z (looking along +z your right is -x), left to right: not mirrored.
    for (let k = 1; k < 5; k += 1) {
      expect(centres[k].x).toBeLessThan(centres[k - 1].x)
      expect(centres[5 + k].x).toBeLessThan(centres[5 + k - 1].x)
    }
  })

  it('the one-line name fits whole: the F and the R are on the sign, inside the border, clear of the bolts', () => {
    const { cells } = nameLayout()
    expect(cells.map((c) => c.ch).join('')).toBe('FLASHTOWER')
    const border = { x: NAME_PX.x + 14, y: NAME_PX.y + 14, w: NAME_PX.w - 28, h: NAME_PX.h - 28 }
    for (const c of cells) {
      expect(inside(c, border), c.ch).toBe(true)
      for (const bolt of NAME_BOLTS) expect(overlaps(c, bolt), `${c.ch} clear of the bolt`).toBe(false)
    }
  })

  it('on the stair arch every letter and bolt lies inside the clear span between the posts, both faces, read the right way', () => {
    const [p0, p1] = archPostsX()
    const clear = [Math.min(p0, p1) + 0.18 + 0.1, Math.max(p0, p1) - 0.18 - 0.1] // the posts' inner faces, less 10 cm
    const boxes = [...nameLayout().cells, ...NAME_BOLTS]
    for (const id of ['arch-front', 'arch-back']) {
      const { plane, world } = mapper(id)
      for (const c of boxes) {
        for (const [px, py] of [[c.x, c.y], [c.x + c.w, c.y + c.h]]) {
          const w = world(px, py)
          expect(w.x, id).toBeGreaterThan(clear[0])
          expect(w.x, id).toBeLessThan(clear[1])
          expect(Math.abs(w.y - plane.y), id).toBeLessThanOrEqual(plane.h / 2 + 1e-6)
        }
      }
      // F before R as its viewers read it: facing +z your right is +x; facing -z it is -x.
      const cells = nameLayout().cells
      const f = world(cells[0].x, cells[0].y).x
      const r = world(cells[cells.length - 1].x, cells[0].y).x
      expect(Math.sign(r - f), id).toBe(plane.facing)
    }
  })
})
