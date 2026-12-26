/**
 * THE COLUMBUS RIDE (src/world/columbus): the pirate-ship swing built on its
 * reserved E13 plot. Its motion on the shared clock, its geometry against the
 * ground, its own towers, platform and fence and everything else in the world,
 * riding it (seats, the queue, getting off, the lens), its room server half in
 * lockstep with the client, its materials (no recompiles), and the way in and
 * out from the nearest path.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BufferGeometry, Mesh, MeshBasicMaterial, Object3D, Scene, ShaderLib, Vector3, type WebGLRenderer } from 'three'

/** The shared clock the ride's nav reads, driven by the tests. */
const clock = vi.hoisted(() => ({ now: 0 }))
vi.mock('../../src/net/serverClock', async (orig) => ({
  ...(await orig<typeof import('../../src/net/serverClock')>()),
  serverNow: () => clock.now,
}))

import * as server from '../../server/columbus.mjs'
import { MSG as SERVER_MSG } from '../../server/protocol.mjs'
import { MSG } from '../../src/net/protocol'
import { RESERVED_SITES, onLand } from '../../src/world/city/extent'
import {
  bridgeParapetSpots,
  bayViewSpots,
  isStandable,
  jettyWaitingSpots,
  promenadeBenchSpots,
  sampleBridgeWalk,
  sampleJettyWalk,
} from '../../src/world/crowd/sites'
import { MAP_LABELS } from '../../src/world/map/labels'
import { buildFestivalSolids, festivalPavedRuns, type Solid } from '../../src/world/navigation/festivalSolids'
import { createGroundSample, createPlayerMove, getPlayerNav } from '../../src/world/navigation/playerNav'
import { createRideView } from '../../src/world/avatar/camera/rideView'
import { ShaderWarmup } from '../../src/world/grade/shaderWarmup'
import { COLUMBUS_LABEL, COLUMBUS_PLOT, inColumbusPlot } from '../../src/world/columbus/plot'
import {
  ARM,
  AXLE_Y,
  COLUMBUS_DRAW_CALLS,
  COLUMBUS_RIDE,
  DECK_Y,
  ENTRY_POINT,
  FENCE,
  HULL_HALF,
  STRUT_FOOT_BU,
  STRUT_FOOT_BY,
  hullHalfWidthAt,
  keelAt,
  sectionHalfWidth,
  sheerAt,
  KEEL_RADIUS,
  FOOTINGS,
  LEG_W,
  LENS_FLOOR,
  LENS_V,
  MAX_SWING,
  PLATFORM,
  QUEUE,
  RAMP,
  SEATS,
  SEAT_ANCHORS,
  SEAT_COUNT,
  STAIR,
  TOWER_TOP_V,
  boatToPlot,
  boatToWorld,
  columbusFloorAt,
  columbusSolids,
  exitPoint,
  boardingExitPoint,
  inColumbusRide,
  legAt,
  toLocal,
  toWorld,
  type PlotPoint,
} from '../../src/world/columbus/site'
import {
  BOARD_S,
  BUILD_S,
  CYCLE_S,
  EPOCH_MS,
  HOLD_S,
  PERIOD_S,
  SWING_S,
  UNLOAD_S,
  createSwingSample,
  cycleStartMs,
  getOffDue,
  npcCrew,
  swingAt,
  swingAtCycleTime,
  type SwingSample,
} from '../../src/world/columbus/motion'
import {
  SELF,
  boardColumbus,
  bindColumbusSender,
  frameColumbus,
  npcInSeat,
  receiveColumbusFrame,
  requestLeave,
  resetColumbus,
  ride,
  seatHolder,
  swing,
} from '../../src/world/columbus/store'
import { decodeColumbusFrame, encodeColumbusClaim, encodeColumbusRelease } from '../../src/world/columbus/wire'
import {
  CHASE,
  LENS_YAW,
  SHOW_ORBIT,
  aimPoint,
  clampColumbusLens,
  columbusBodySeat,
  columbusRemotePose,
  columbusShowLens,
  resetColumbusNav,
  seatPoint,
  withColumbus,
} from '../../src/world/columbus/nav'
import {
  BAR_OPEN,
  BOAT_HALF_WIDTH_MAX,
  buildBoatBulbGeometry,
  buildBoatGeometry,
  buildColumbusGeometry,
  buildFrameGeometry,
  buildLapBarGeometry,
  lapBarHinge,
  triangles,
} from '../../src/world/columbus/geometry'
import { BULB_PROGRAM_KEY, OMEGA_MAX, applyColumbusNight, createColumbusMaterials, stepColumbusChase } from '../../src/world/columbus/materials'
import { columbusCameraObstacles } from '../../src/world/columbus/camera'
import { RIDE_SEAT } from '../../src/world/people/rideClips'
import { columbusSoundEvents, whooshLevel } from '../../src/audio/columbusSound'

/* ------------------------------------------------------------ helpers --- */

const DEG = Math.PI / 180

/** Shared-clock ms `t` seconds into cycle `c`. */
const at = (c: number, t: number) => cycleStartMs(c) + t * 1000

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

/** Distance from point p to segment ab, 3D. */
function segDist(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]]
  const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2
  const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2))
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t)
}

/** Each A-frame leg as a 3D segment (u, y, v), footing to the bearing. */
const LEGS = FOOTINGS.map((f, k) => {
  const [tu, tv] = legAt(k, AXLE_Y - 0.35)
  return { a: [f[0], 0.3, f[1]], b: [tu, AXLE_Y - 0.35, tv] }
})
/** The leg's square tube reaches this far from its centre line. */
const LEG_REACH = (LEG_W / 2) * Math.SQRT2

/** Every vertex of a boat-frame geometry (x = bu, y = by - ARM, z = bv). */
function boatVertices(g: BufferGeometry): Float32Array {
  return g.getAttribute('position').array as Float32Array
}

/** The lap bars' vertices in the boat mesh frame, closed (k = 1) or open (0). */
function lapBarVertices(closed: number): number[] {
  const g = buildLapBarGeometry()
  const p = g.getAttribute('position').array as Float32Array
  const out: number[] = []
  const o = new Object3D()
  const v = new Vector3()
  for (const sign of [1, -1]) {
    for (let row = 0; row < 5; row += 1) {
      const [hx, hy] = lapBarHinge(sign, row)
      o.position.set(hx, hy, 0)
      o.rotation.set(0, sign > 0 ? 0 : Math.PI, BAR_OPEN * (1 - closed))
      o.updateMatrix()
      for (let i = 0; i < p.length; i += 3) {
        v.set(p[i], p[i + 1], p[i + 2]).applyMatrix4(o.matrix)
        out.push(v.x, v.y, v.z)
      }
    }
  }
  return out
}

/** The whole boat's vertices (hull, rig, bulbs, lap bars open and closed), boat mesh frame. */
const BOAT_POINTS: number[] = (() => {
  const out: number[] = []
  for (const g of [buildBoatGeometry(), buildBoatBulbGeometry()]) for (const x of boatVertices(g)) out.push(x)
  for (const x of lapBarVertices(1)) out.push(x)
  for (const x of lapBarVertices(0)) out.push(x)
  // Each distinct point once: the triangles share most of theirs.
  const seen = new Set<string>()
  const unique: number[] = []
  for (let i = 0; i < out.length; i += 3) {
    const key = `${out[i]},${out[i + 1]},${out[i + 2]}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(out[i], out[i + 1], out[i + 2])
  }
  return unique
})()

/** Boat-mesh point at angle a into the plot frame. */
function meshToPlot(x: number, y: number, z: number, a: number, out: PlotPoint): PlotPoint {
  return boatToPlot(x, y + ARM, z, a, out)
}

beforeEach(() => {
  resetColumbus()
  resetColumbusNav()
})

/* ------------------------------------------------------------- motion --- */

describe('columbus: the swing', () => {
  const s = createSwingSample()

  it('is a pendulum of the 11 m arm: ~6.7 s a swing, whole swings in every phase, a whole-second cycle', () => {
    expect(PERIOD_S).toBeCloseTo(2 * Math.PI * Math.sqrt(11 / 9.81), 6)
    expect(PERIOD_S).toBeGreaterThan(6.4)
    expect(PERIOD_S).toBeLessThan(7)
    // Measured: successive upward zero crossings in the hold, one period apart.
    const ups: number[] = []
    let last = swingAtCycleTime(BOARD_S + BUILD_S, s).angle
    for (let t = BOARD_S + BUILD_S + 0.001; t < BOARD_S + BUILD_S + HOLD_S; t += 0.001) {
      const a = swingAtCycleTime(t, s).angle
      if (last < 0 && a >= 0) ups.push(t)
      last = a
    }
    expect(ups.length).toBeGreaterThanOrEqual(3)
    for (let k = 1; k < ups.length; k += 1) expect(Math.abs(ups[k] - ups[k - 1] - PERIOD_S)).toBeLessThan(0.005)
    expect(Number.isInteger(CYCLE_S)).toBe(true)
    expect(UNLOAD_S).toBeGreaterThan(5)
    expect(BOARD_S).toBeGreaterThanOrEqual(12)
    expect(BOARD_S + SWING_S + UNLOAD_S).toBeCloseTo(CYCLE_S, 9)
  })

  it('rests through boarding and unloading, builds up, holds at 75 degrees, winds down', () => {
    let peak = 0
    let holdMin = Infinity
    const phases = new Set<string>()
    for (let t = 0; t < CYCLE_S; t += 0.01) {
      swingAtCycleTime(t, s)
      phases.add(s.phase)
      peak = Math.max(peak, Math.abs(s.angle))
      expect(Math.abs(s.angle)).toBeLessThanOrEqual(MAX_SWING + 1e-9)
      expect(Math.abs(s.angle)).toBeLessThanOrEqual(s.amp + 1e-9)
      if (s.phase === 'boarding' || s.phase === 'unloading') {
        expect(s.angle).toBe(0)
        expect(s.omega).toBe(0)
      }
      if (s.phase === 'holding') holdMin = Math.min(holdMin, s.amp)
    }
    expect([...phases]).toEqual(['boarding', 'building', 'holding', 'slowing', 'unloading'])
    expect(peak).toBeGreaterThan(MAX_SWING * 0.995)
    expect(holdMin).toBeCloseTo(MAX_SWING, 9)
    // The build-up is several swings, each higher than the last.
    const peaks: number[] = []
    for (let k = 0; k < 8; k += 1) peaks.push(Math.abs(swingAtCycleTime(BOARD_S + ((2 * k + 1) * PERIOD_S) / 4, s).angle))
    for (let k = 1; k < peaks.length; k += 1) expect(peaks[k]).toBeGreaterThan(peaks[k - 1])
    expect(MAX_SWING).toBeCloseTo(75 * DEG, 12)
  })

  it('angle, speed and acceleration are continuous: every phase boundary, the swing ends, the cycle wrap', () => {
    const h = 1e-4
    const omegaMax = MAX_SWING * ((2 * Math.PI) / PERIOD_S) * 1.2
    const alphaMax = MAX_SWING * ((2 * Math.PI) / PERIOD_S) ** 2 * 1.6
    const b = createSwingSample()
    for (const t of [BOARD_S, BOARD_S + BUILD_S, BOARD_S + BUILD_S + HOLD_S, BOARD_S + SWING_S]) {
      swingAtCycleTime(t - h, s)
      swingAtCycleTime(t + h, b)
      expect(Math.abs(b.angle - s.angle)).toBeLessThan(2 * h * omegaMax)
      expect(Math.abs(b.omega - s.omega)).toBeLessThan(2 * h * alphaMax)
      expect(Math.abs(b.alpha - s.alpha)).toBeLessThan(0.01)
    }
    // The wrap, on the clock itself: the last instant of a cycle and the first of the next.
    swingAt(at(41, CYCLE_S) - 0.1, s)
    swingAt(at(42, 0) + 0.1, b)
    expect(s.cycle).toBe(41)
    expect(b.cycle).toBe(42)
    expect(s.angle).toBe(b.angle)
    expect(s.omega).toBe(b.omega)
    // And everywhere: the speed is the angle's own derivative, the steps are bounded.
    let prev: SwingSample | null = null
    for (let t = 0; t <= CYCLE_S; t += 0.002) {
      const cur = swingAtCycleTime(t, createSwingSample())
      const plus = swingAtCycleTime(t + 1e-5, createSwingSample()).angle
      const minus = swingAtCycleTime(t - 1e-5, createSwingSample()).angle
      if (t > 1e-4 && t < CYCLE_S - 1e-4) expect(Math.abs((plus - minus) / 2e-5 - cur.omega)).toBeLessThan(1e-3)
      expect(Math.abs(cur.omega)).toBeLessThan(omegaMax)
      if (prev !== null) {
        expect(Math.abs(cur.angle - prev.angle)).toBeLessThan(0.002 * omegaMax)
        expect(Math.abs(cur.omega - prev.omega)).toBeLessThan(0.002 * alphaMax)
      }
      prev = cur
    }
    // The lap bars and the gates move smoothly too, and match at the wrap.
    expect(swingAtCycleTime(CYCLE_S - 1e-6, s).bars).toBeCloseTo(swingAtCycleTime(0, b).bars, 6)
    expect(swingAtCycleTime(CYCLE_S - 1e-6, s).gates).toBeCloseTo(swingAtCycleTime(0, b).gates, 6)
    // Bars down and gates shut for the whole swing; up and open to board.
    for (let t = BOARD_S; t < BOARD_S + SWING_S; t += 0.5) {
      swingAtCycleTime(t, s)
      expect(s.bars).toBe(1)
      expect(s.gates).toBe(0)
    }
    expect(swingAtCycleTime(1, s).bars).toBe(0)
    expect(swingAtCycleTime(1, s).gates).toBe(1)
  })

  it('is deterministic from the clock alone: the same time, the same swing, every client, every cycle', () => {
    const a = createSwingSample()
    const b = createSwingSample()
    for (const now of [EPOCH_MS, 1.767e12 + 123.4, 1.8e12 + 98_765.4321]) {
      swingAt(now, a)
      swingAt(now, b)
      expect(b).toEqual(a)
      swingAt(now + CYCLE_S * 1000 * 37, b)
      expect(b.angle).toBeCloseTo(a.angle, 9)
      expect(b.phase).toBe(a.phase)
    }
    // The ride's own visitors are the same for a cycle everywhere, and change between cycles.
    expect(npcCrew(77, SEAT_COUNT)).toEqual(npcCrew(77, SEAT_COUNT))
    expect(npcCrew(77, SEAT_COUNT).on).not.toEqual(npcCrew(78, SEAT_COUNT).on)
  })

  it('creaks at the ends of the swings, whooshes at the bottom, and the riders whoa at the peaks', () => {
    const events = columbusSoundEvents(at(5, 0), at(6, 0))
    const creaks = events.filter((e) => e.kind === 'creak')
    const whoas = events.filter((e) => e.kind === 'whoa')
    expect(creaks.length).toBeGreaterThan(15)
    expect(whoas.length).toBeGreaterThan(6)
    for (const e of creaks) {
      swingAt(e.atMs, swing)
      // At a turn the boat stops; while the swing grows or dies away the speed there is only the envelope's own.
      expect(Math.abs(swing.omega)).toBeLessThan(0.08 * OMEGA_MAX + 0.02)
    }
    // Still at rest: no wind. At a bottom passage in the hold: loud wind.
    expect(whooshLevel(at(5, 3))).toBe(0)
    expect(whooshLevel(at(5, BOARD_S + BUILD_S + PERIOD_S / 2))).toBeGreaterThan(0.95)
    expect(whooshLevel(at(5, BOARD_S + BUILD_S + PERIOD_S / 4))).toBeLessThan(0.01)
  })
})

/* ----------------------------------------------------------- geometry --- */

describe('columbus: the boat clears everything as it swings', () => {
  it('every point of the boat, its riders\' seats, bars and bulbs, at every angle, clears the ground, towers, platform and fence', () => {
    const p: PlotPoint = { u: 0, v: 0, y: 0 }
    let lowest = Infinity
    let towerGap = Infinity
    let widest = 0
    let reach = 0
    let overFence = Infinity
    let platformGap = Infinity
    let bearingWidth = 0
    // Worst cases are gathered and judged at the end: an expect a point is millions of them.
    for (let deg = -75; deg <= 75; deg += 1.5) {
      const a = deg * DEG
      for (let i = 0; i < BOAT_POINTS.length; i += 3) {
        meshToPlot(BOAT_POINTS[i], BOAT_POINTS[i + 1], BOAT_POINTS[i + 2], a, p)
        lowest = Math.min(lowest, p.y)
        widest = Math.max(widest, Math.abs(p.v))
        reach = Math.max(reach, Math.abs(p.u))
        // Over the fence with room to spare wherever it passes it.
        if (Math.abs(p.u) > FENCE.hu - 0.5) overFence = Math.min(overFence, p.y - FENCE.height)
        // Clear of the platform (and its gate rail) to the grass side.
        platformGap = Math.min(platformGap, p.v - PLATFORM.v1)
        for (const leg of LEGS) towerGap = Math.min(towerGap, segDist([p.u, p.y, p.v], leg.a, leg.b) - LEG_REACH)
        // The bearings on top of the towers.
        if (Math.abs(p.u) < 0.75 && p.y > AXLE_Y - 0.75) bearingWidth = Math.max(bearingWidth, Math.abs(p.v))
      }
    }
    expect(lowest).toBeGreaterThan(0.25)
    expect(overFence).toBeGreaterThan(0.5)
    expect(platformGap).toBeGreaterThan(0.2)
    expect(bearingWidth).toBeLessThan(TOWER_TOP_V - 0.45)
    expect(towerGap).toBeGreaterThan(0.15)
    expect(widest).toBeLessThanOrEqual(BOAT_HALF_WIDTH_MAX)
    expect(reach).toBeLessThan(FENCE.hu - 0.5)
    expect(reach).toBeLessThanOrEqual(COLUMBUS_PLOT.swingReach)
  })

  it('no part of the boat is farther from the axle than its keel at midships, so its ends never dig in', () => {
    let far = 0
    for (let i = 0; i < BOAT_POINTS.length; i += 3) far = Math.max(far, Math.hypot(BOAT_POINTS[i], BOAT_POINTS[i + 1]))
    expect(far).toBeLessThanOrEqual(KEEL_RADIUS + 1e-3)
    // At any angle at all, not only the sampled ones: 0.35 m over the ground.
    expect(AXLE_Y - far).toBeGreaterThan(0.34)
  })

  it('nothing inside the boat pokes out through its planks or under its keel', () => {
    // Only the rub-rail (0.025 m proud of the planks at its middle, so ~0.045 at its lower edge) and the swing arms' feet are outside the skin.
    let worst = 0
    let at = ''
    const v = buildBoatGeometry().getAttribute('position').array as Float32Array
    for (let i = 0; i < v.length; i += 3) {
      const [bu, by, bv] = [v[i], v[i + 1] + ARM, Math.abs(v[i + 2])]
      if (Math.abs(bu) > HULL_HALF - 0.6 || by > sheerAt(bu)) continue
      if (Math.abs(Math.abs(bu) - STRUT_FOOT_BU) < 0.5 && Math.abs(by - STRUT_FOOT_BY) < 0.6 && bv > hullHalfWidthAt(bu, by) - 0.05) continue
      const out = by < keelAt(bu) - 1e-3 ? keelAt(bu) - by : bv - Math.max(hullHalfWidthAt(bu, by), sectionHalfWidth(bu, 0))
      if (out > worst) [worst, at] = [out, `${bu.toFixed(2)}, ${by.toFixed(2)}, ${bv.toFixed(2)}`]
    }
    expect(worst, at).toBeLessThan(0.05)
  })

  it('every seat corner rides inside the swing box and over the ground', () => {
    const p: PlotPoint = { u: 0, v: 0, y: 0 }
    for (const s of SEATS) {
      for (const [du, dv, dy] of [[-0.25, -0.42, 0], [0.25, -0.42, 0], [-0.25, 0.42, 0], [0.25, 0.42, 0], [0.3, 0, 0.6]]) {
        for (let deg = -75; deg <= 75; deg += 5) {
          boatToPlot(s.bu + du, s.by + dy, s.bv + dv, deg * DEG, p)
          expect(p.y).toBeGreaterThan(1)
          expect(Math.abs(p.v)).toBeLessThan(COLUMBUS_PLOT.swingHalfWidth)
          expect(Math.abs(p.u)).toBeLessThan(COLUMBUS_PLOT.swingReach)
        }
      }
    }
  })

  it('at rest the gangway is level with the deck, and the riders sit facing the middle', () => {
    expect(AXLE_Y - ARM).toBe(DECK_Y)
    const p: PlotPoint = { u: 0, v: 0, y: 0 }
    boatToPlot(0, 0, 0, 0, p)
    expect(p.y).toBe(DECK_Y)
    expect(COLUMBUS_PLOT.ride.pivotHeight).toBe(AXLE_Y)
    expect(COLUMBUS_PLOT.ride.armLength).toBe(ARM)
    expect(COLUMBUS_PLOT.ride.maxSwingDeg * DEG).toBeCloseTo(MAX_SWING, 12)
  })

  it('the whole ride stays inside its reserved plot, on dry land', () => {
    const frame = buildFrameGeometry()
    const pos = frame.getAttribute('position').array as Float32Array
    for (let i = 0; i < pos.length; i += 3) {
      const [x, z] = toWorld(pos[i], pos[i + 2])
      expect(inColumbusPlot(x, z, 1e-3)).toBe(true)
      expect(pos[i + 1]).toBeGreaterThanOrEqual(-1e-6)
    }
    const p: PlotPoint = { u: 0, v: 0, y: 0 }
    let far = 0
    let wide = 0
    for (let deg = -75; deg <= 75; deg += 5) {
      for (let i = 0; i < BOAT_POINTS.length; i += 3) {
        meshToPlot(BOAT_POINTS[i], BOAT_POINTS[i + 1], BOAT_POINTS[i + 2], deg * DEG, p)
        far = Math.max(far, Math.abs(p.u))
        wide = Math.max(wide, Math.abs(p.v))
      }
    }
    expect(far).toBeLessThan(COLUMBUS_PLOT.length / 2)
    expect(wide).toBeLessThan(COLUMBUS_PLOT.width / 2)
    for (const s of columbusSolids()) {
      const pts = s.kind === 'capsule' ? [[s.ax, s.az], [s.bx, s.bz]] : s.kind === 'circle' ? [[s.x, s.z]] : [[s.x, s.z]]
      for (const [x, z] of pts) {
        expect(inColumbusPlot(x, z)).toBe(true)
        expect(onLand(x, z)).toBe(true)
      }
    }
  })

  it('nothing else in the world is on it: solids, paths, reserved plots, crowd lanes and spots', () => {
    const mine = new Set(columbusSolids().map((s) => JSON.stringify(s)))
    const others = buildFestivalSolids().filter((s) => !mine.has(JSON.stringify(s)))
    expect(buildFestivalSolids().length - others.length).toBe(columbusSolids().length)
    // The ride's footprint and its queue apron, every 0.5 m.
    const pts: [number, number][] = []
    for (let u = -COLUMBUS_PLOT.length / 2; u <= COLUMBUS_PLOT.length / 2; u += 0.5) {
      for (let v = -COLUMBUS_PLOT.width / 2; v <= COLUMBUS_PLOT.width / 2; v += 0.5) pts.push(toWorld(u, v) as [number, number])
    }
    for (const s of others) for (const [x, z] of pts) if (penetration(s, x, z, 0) > 0) throw new Error(`${s.tag} at (${x.toFixed(1)}, ${z.toFixed(1)})`)
    for (const run of festivalPavedRuns()) {
      for (let k = 0; k <= 20; k += 1) {
        const x = run.from[0] + ((run.to[0] - run.from[0]) * k) / 20
        const z = run.from[1] + ((run.to[1] - run.from[1]) * k) / 20
        expect(inColumbusPlot(x, z, run.width / 2)).toBe(false)
      }
    }
    for (const site of RESERVED_SITES) {
      if (site.id === 'columbus') continue
      for (const [x, z] of pts) {
        const inside = x >= site.bounds.minX && x <= site.bounds.maxX && z >= site.bounds.minZ && z <= site.bounds.maxZ
        expect(inside, site.id).toBe(false)
      }
    }
    const spots: { x: number; z: number }[] = [
      ...promenadeBenchSpots(),
      ...bridgeParapetSpots(),
      ...jettyWaitingSpots(),
      ...bayViewSpots(),
    ]
    for (let t = 0; t <= 1; t += 0.01) spots.push(sampleBridgeWalk(t), sampleJettyWalk(t))
    for (const s of spots) expect(inColumbusPlot(s.x, s.z, 2)).toBe(false)
    // The crowd never stands on the ride (riders only), but may watch from the apron.
    for (const [x, z] of pts) if (inColumbusRide(x, z)) expect(isStandable(x, z)).toBe(false)
  })

  it('is six draw calls, low-poly, and its numbers are on record', () => {
    const g = buildColumbusGeometry()
    expect(Object.keys(g)).toHaveLength(COLUMBUS_DRAW_CALLS)
    expect(COLUMBUS_DRAW_CALLS).toBeLessThanOrEqual(6)
    const tri = Object.fromEntries(Object.entries(g).map(([k, v]) => [k, triangles(v)]))
    const total = tri.frame + tri.frameBulbs + tri.boat + tri.boatBulbs + tri.lapBar * 10 + tri.gate * 4
    console.info('columbus triangles', JSON.stringify({ ...tri, total }))
    expect(tri.boat).toBeLessThan(14_000)
    expect(tri.frame).toBeLessThan(14_000)
    expect(tri.frameBulbs + tri.boatBulbs).toBeLessThan(4_000)
    expect(total).toBeLessThan(30_000)
    // Bulbs carry their chase; the rest does not need it.
    expect(g.frameBulbs.getAttribute('aChase').count).toBe(g.frameBulbs.getAttribute('position').count)
    expect(g.boatBulbs.getAttribute('aChase').count).toBe(g.boatBulbs.getAttribute('position').count)
    for (const geo of Object.values(g)) {
      expect(geo.getAttribute('color').count).toBe(geo.getAttribute('position').count)
      expect(geo.getAttribute('normal').count).toBe(geo.getAttribute('position').count)
    }
    // The boat is about 15 m by 4.5 m with its figurehead; the towers stand to the axle.
    g.boat.computeBoundingBox()
    const bb = g.boat.boundingBox!
    expect(bb.max.x - bb.min.x).toBeGreaterThan(15)
    expect(bb.max.x - bb.min.x).toBeLessThan(17.5)
    g.frame.computeBoundingBox()
    expect(g.frame.boundingBox!.max.y).toBeGreaterThan(AXLE_Y)
  })
})

/* -------------------------------------------------------------- riding --- */

describe('columbus: riding it', () => {
  const sent: string[] = []
  const bind = () => {
    sent.length = 0
    bindColumbusSender((t) => {
      sent.push(t)
      return true
    })
  }

  it('has 40 seats, 5 rows a side of 4, every seat facing the middle, every anchor its own', () => {
    expect(SEAT_COUNT).toBe(40)
    expect(SEATS).toHaveLength(COLUMBUS_PLOT.ride.seats)
    expect(new Set(SEATS.map((s) => `${s.side}:${s.row}:${s.col}`)).size).toBe(40)
    for (let i = 0; i < SEAT_COUNT; i += 1) {
      for (let j = i + 1; j < SEAT_COUNT; j += 1) {
        expect(Math.hypot(SEAT_ANCHORS[i][0] - SEAT_ANCHORS[j][0], SEAT_ANCHORS[i][1] - SEAT_ANCHORS[j][1])).toBeGreaterThan(0.75)
      }
      // Inside the fence and behind the gate rail: nobody walks onto an anchor.
      expect(inColumbusRide(SEAT_ANCHORS[i][0], SEAT_ANCHORS[i][1])).toBe(true)
      expect(toLocal(SEAT_ANCHORS[i][0], SEAT_ANCHORS[i][1]).v).toBeGreaterThan(PLATFORM.v1)
    }
  })

  it('E while boarding takes a free seat and claims it; E again while boarding gets you off and lets it go', () => {
    bind()
    frameColumbus(at(100, 2), 0)
    expect(boardColumbus(at(100, 2))).toBe('seated')
    expect(ride.seat).toBeGreaterThanOrEqual(0)
    expect(seatHolder(ride.seat)).toBe(SELF)
    expect(JSON.parse(sent[0])).toEqual({ t: 'cb', k: 'c', i: ride.seat })
    // A free seat the ride's own visitors would not be in.
    expect(npcCrewFor(100).on[ride.seat]).toBe(0)
    expect(boardColumbus(at(100, 3))).toBe('busy')
    const i = ride.seat
    // Mid-boarding (the nav has not sat the body yet): no getting off.
    expect(requestLeave()).toBe(false)
    ride.pending = null // the nav sat the body
    expect(requestLeave()).toBe(true)
    expect(ride.seat).toBe(-1)
    expect(ride.pending).toBe('leave')
    expect(ride.leaveKind).toBe('boarding')
    expect(JSON.parse(sent[1])).toEqual({ t: 'cb', k: 'r', i })
    expect(seatHolder(i)).toBeNull()
  })

  it('cannot get off while it swings; is put off on the deck by the exit when it stops', () => {
    bind()
    frameColumbus(at(100, 5), 0)
    boardColumbus(at(100, 5))
    const i = ride.seat
    ride.pending = null
    frameColumbus(at(100, BOARD_S + 20), 1)
    expect(requestLeave()).toBe(false)
    expect(ride.seat).toBe(i)
    // Unloading, bars up, then off.
    frameColumbus(at(100, BOARD_S + SWING_S + 0.5), 2)
    expect(ride.seat).toBe(i)
    expect(getOffDue(BOARD_S + SWING_S + 0.5)).toBe(false)
    frameColumbus(at(100, BOARD_S + SWING_S + 2), 3)
    expect(ride.seat).toBe(-1)
    expect(ride.pending).toBe('leave')
    expect(ride.leaveKind).toBe('unload')
    expect(JSON.parse(sent[sent.length - 1])).toEqual({ t: 'cb', k: 'r', i })
  })

  it('pressing E while it swings joins the queue, and the next boarding seats you', () => {
    bind()
    frameColumbus(at(200, BOARD_S + 30), 0)
    expect(boardColumbus(at(200, BOARD_S + 30))).toBe('queued')
    expect(ride.queued).toBe(true)
    expect(ride.seat).toBe(-1)
    expect(sent).toHaveLength(0)
    // The nav turns the queue into a seat once boarding opens, while you wait by the gate.
    const nav = withColumbus(getPlayerNav())
    const out = { x: 0, z: 0 }
    const [ex, ez] = ENTRY_POINT
    clock.now = at(200, BOARD_S + 31)
    try {
      nav.carry!(ex, ez, out)
      expect(ride.queued).toBe(true)
      clock.now = at(201, 0.5)
      nav.carry!(ex, ez, out)
      expect(ride.queued).toBe(false)
      expect(ride.seat).toBeGreaterThanOrEqual(0)
      nav.carry!(out.x, out.z, out)
      expect(columbusBodySeat()).toBe(ride.seat)
      expect(out.x).toBeCloseTo(SEAT_ANCHORS[ride.seat][0], 9)
      expect(out.z).toBeCloseTo(SEAT_ANCHORS[ride.seat][1], 9)
      expect(ride.cycle).toBe(201)
    } finally {
      serverNowOverride(null)
    }
  })

  it('walking away from the gate leaves the queue', () => {
    frameColumbus(at(300, BOARD_S + 30), 0)
    boardColumbus(at(300, BOARD_S + 30))
    const nav = withColumbus(getPlayerNav())
    serverNowOverride(() => at(300, BOARD_S + 31))
    try {
      nav.carry!(ENTRY_POINT[0] + 30, ENTRY_POINT[1], { x: 0, z: 0 })
      expect(ride.queued).toBe(false)
    } finally {
      serverNowOverride(null)
    }
  })

  it('getting off puts you on the platform, on walkable deck, out of every solid', () => {
    const base = getPlayerNav()
    for (let i = 0; i < SEAT_COUNT; i += 1) {
      for (const p of [exitPoint(i), boardingExitPoint(i)]) {
        expect(columbusFloorAt(p[0], p[1])).toBe(DECK_Y)
        expect(base.canStand(p[0], p[1], 0.35)).toBe(true)
        for (const s of columbusSolids()) expect(penetration(s, p[0], p[1], 0.35)).toBe(0)
      }
    }
    // Through the nav: seated, then off at unloading.
    serverNowOverride(() => at(400, 3))
    try {
      const nav = withColumbus(base)
      const out = { x: 0, z: 0 }
      frameColumbus(at(400, 3), 0)
      boardColumbus(at(400, 3))
      const i = ride.seat
      nav.carry!(ENTRY_POINT[0], ENTRY_POINT[1], out)
      expect(columbusBodySeat()).toBe(i)
      const g = createGroundSample()
      nav.groundAt(out.x, out.z, g)
      expect(g.y).toBeCloseTo(seatPoint(i, 0, { x: 0, y: 0, z: 0 }).y, 6)
      serverNowOverride(() => at(400, BOARD_S + SWING_S + 3))
      nav.carry!(out.x, out.z, out)
      expect(columbusBodySeat()).toBe(-1)
      expect(out.x).toBeCloseTo(exitPoint(i)[0], 9)
      expect(out.z).toBeCloseTo(exitPoint(i)[1], 9)
      nav.groundAt(out.x, out.z, g)
      expect(g.y).toBe(DECK_Y)
      expect(g.standable).toBe(true)
      const view = createRideView()
      expect(nav.rideView!(view)).toBe(true)
      expect(view.left).toBe(true)
    } finally {
      serverNowOverride(null)
    }
  })

  it('the rider is sat on the swinging seat: hips on the pan, leaning with the boat, facing the middle', () => {
    const pose = { clip: '', rate: 0, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }
    const sp = { x: 0, y: 0, z: 0 }
    for (const a of [0, 0.4, -0.9, MAX_SWING]) {
      swing.angle = a
      for (const i of [0, 7, 19, 20, 33, 39]) {
        const [ax, az] = SEAT_ANCHORS[i]
        expect(columbusRemotePose(ax, az, 1.7, pose)).toBe(true)
        seatPoint(i, a, sp)
        // The figure's seat (RIDE_SEAT up its own leaning up axis) lands on the seat point.
        const hip = RIDE_SEAT * 1.7
        const fx = -Math.sin(pose.heading)
        const fz = -Math.cos(pose.heading)
        expect(pose.x + fx * hip * Math.sin(pose.pitch)).toBeCloseTo(sp.x, 6)
        expect(pose.z + fz * hip * Math.sin(pose.pitch)).toBeCloseTo(sp.z, 6)
        expect(pose.y + hip * Math.cos(pose.pitch)).toBeCloseTo(sp.y, 6)
        // Facing the middle of the boat.
        const mid = boatToWorld(0, SEATS[i].by, SEATS[i].bv, 0, { x: 0, y: 0, z: 0 })
        const [rx, rz] = SEAT_ANCHORS[i]
        expect(fx * (mid.x - rx) + fz * (mid.z - rz)).toBeGreaterThan(0)
        expect(pose.clip).toBe('ride-perch')
      }
    }
    // Off the anchors, nobody is posed.
    expect(columbusRemotePose(ENTRY_POINT[0], ENTRY_POINT[1], 1.7, pose)).toBe(false)
  })

  it('the ride\'s own visitors fill some seats each cycle, and make way for players', () => {
    frameColumbus(at(500, BOARD_S + 10), 0)
    let n = 0
    for (let i = 0; i < SEAT_COUNT; i += 1) if (npcInSeat(i)) n++
    expect(n).toBeGreaterThanOrEqual(12)
    expect(n).toBeLessThanOrEqual(20)
    const taken = [...Array(SEAT_COUNT).keys()].find((i) => npcInSeat(i))!
    receiveColumbusFrame(server.encodeColumbusClaim(taken, 'bob', 500), at(500, BOARD_S + 10))
    expect(npcInSeat(taken)).toBe(false)
    expect(seatHolder(taken)).toBe('bob')
    // Bob's seat was for that ride only.
    frameColumbus(at(501, 1), 1)
    expect(seatHolder(taken)).toBeNull()
  })

  it('the lens never enters the hull, the A-frames, the platform or the fence, round a whole cycle, however it is dragged', { timeout: 240_000 }, () => {
    const frame = buildFrameGeometry().getAttribute('position').array as Float32Array
    const framePts: number[][] = []
    for (let i = 0; i < frame.length; i += 3 * 4) framePts.push([frame[i], frame[i + 1], frame[i + 2]])
    const aim = { x: 0, y: 0, z: 0 }
    const s = createSwingSample()
    let checked = 0
    let nearestFrame = Infinity
    for (let t = 0; t < CYCLE_S; t += 0.8) {
      swingAtCycleTime(t, s)
      for (let i = 0; i < SEAT_COUNT; i += 3) {
        aimPoint(i, s.angle, aim)
        for (const yawOff of [-SHOW_ORBIT, 0, SHOW_ORBIT]) {
          for (const pitch of [CHASE.pitchMin, CHASE.pitch, CHASE.pitchMax]) {
            for (const d of [CHASE.minDistance, CHASE.distance, CHASE.maxDistance]) {
              const yaw = LENS_YAW + yawOff
              let x = aim.x + Math.sin(yaw) * Math.cos(pitch) * d
              let y = aim.y + Math.sin(pitch) * d
              let z = aim.z + Math.cos(yaw) * Math.cos(pitch) * d
              const c = clampColumbusLens(x, y, z)
              if (c !== null) {
                x = c.x
                y = c.y
                z = c.z
              }
              const l = toLocal(x, z)
              // The boat (|v| <= BOAT_HALF_WIDTH_MAX) and the towers' legs are all on the far side of this.
              expect(l.v).toBeLessThanOrEqual(-LENS_V + 1e-9)
              expect(y).toBeGreaterThanOrEqual(LENS_FLOOR - 1e-9)
              for (const leg of LEGS) expect(segDist([l.u, y, l.v], leg.a, leg.b)).toBeGreaterThan(LEG_REACH + 0.4)
              if (checked % 97 === 0) {
                for (const q of framePts) nearestFrame = Math.min(nearestFrame, Math.hypot(q[0] - l.u, q[1] - y, q[2] - l.v))
              }
              checked++
            }
          }
        }
      }
    }
    expect(LENS_V - BOAT_HALF_WIDTH_MAX).toBeGreaterThan(3)
    expect(nearestFrame).toBeGreaterThan(0.3)
    expect(checked).toBeGreaterThan(30_000)
    // The leash: a drag swings the view SHOW_ORBIT at most.
    const rig = { orbitYaw: LENS_YAW + 2, orbitPitch: 0.16, lastManualLook: 0 }
    columbusShowLens(rig, LENS_YAW, CHASE.pitch, 0.1, 0.016)
    expect(Math.abs(rig.orbitYaw - LENS_YAW)).toBeLessThanOrEqual(SHOW_ORBIT + 1e-9)
  })

  it('the ride view is carried with the rider, so the lens never trails a seat doing 13 m/s', () => {
    serverNowOverride(() => at(600, 4))
    try {
      const nav = withColumbus(getPlayerNav())
      const out = { x: 0, z: 0 }
      frameColumbus(at(600, 4), 0)
      boardColumbus(at(600, 4))
      nav.carry!(0, 0, out)
      const view = createRideView()
      nav.rideView!(view)
      expect(view.boarded).toBe(true)
      expect(view.chase).not.toBeNull()
      let lastY = view.chase!.aimY
      for (let t = BOARD_S + 20; t < BOARD_S + 22; t += 1 / 60) {
        serverNowOverride(() => at(600, t))
        nav.carry!(out.x, out.z, out)
        nav.rideView!(view)
        expect(view.aboard).toBe(true)
        // The carry is exactly the aim's own motion.
        expect(view.toX).toBeCloseTo(view.chase!.aimX, 9)
        expect(view.toZ).toBeCloseTo(view.chase!.aimZ, 9)
        expect(lastY + view.lift).toBeCloseTo(view.chase!.aimY, 9)
        lastY = view.chase!.aimY
      }
    } finally {
      serverNowOverride(null)
    }
  })
})

/* -------------------------------------------------------------- server --- */

describe('columbus: the room server', () => {
  const makeRoom = (n = 3) => {
    const sent: Record<string, string[]> = {}
    const players = new Map<string, Record<string, unknown>>()
    for (let k = 0; k < n; k += 1) {
      const id = `p${k}`
      sent[id] = []
      players.set(id, { id, x: COLUMBUS_RIDE.x + 3, z: COLUMBUS_RIDE.z - 8, offline: false, send: (t: string) => sent[id].push(t) })
    }
    return { room: { players } as Record<string, unknown>, sent, players }
  }
  const frame = (text: string) => server.readColumbusFrame(JSON.parse(text))
  const boarding = at(900, 4)

  it('shares its tag, its seats, its centre and its cycle with the client; the protocol copies agree', () => {
    expect(SERVER_MSG.COLUMBUS).toBe(server.CB)
    expect(MSG.COLUMBUS).toBe(server.CB)
    expect(MSG).toEqual(SERVER_MSG)
    expect(new Set(Object.values(MSG)).size).toBe(Object.values(MSG).length)
    expect(server.CB_SEATS).toBe(SEAT_COUNT)
    expect(server.CB_CENTRE).toEqual([COLUMBUS_RIDE.x, COLUMBUS_RIDE.z])
    expect(server.CB_CYCLE_MS).toBe(CYCLE_S * 1000)
    expect(server.CB_BOARD_MS).toBe(BOARD_S * 1000)
    expect(server.CB_EPOCH_MS).toBe(EPOCH_MS)
    for (const now of [at(5, 0), at(5, 50), at(5, CYCLE_S - 0.001), 1.79e12 + 4321]) expect(server.columbusCycleOf(now)).toBe(swingAt(now, createSwingSample()).cycle)
  })

  it('round-trips every frame between the halves', () => {
    expect(frame(encodeColumbusClaim(7))).toEqual({ k: 'c', i: 7 })
    expect(frame(encodeColumbusRelease(39))).toEqual({ k: 'r', i: 39 })
    expect(decodeColumbusFrame(server.encodeColumbusClaim(7, 'bob', 12, true))).toEqual({ k: 'c', i: 7, b: 'bob', c: 12, mine: true })
    expect(decodeColumbusFrame(server.encodeColumbusRelease(7, 'bob'))).toEqual({ k: 'r', i: 7, b: 'bob' })
    expect(decodeColumbusFrame(server.encodeColumbusRefusal(7, 'bob', 'taken'))).toEqual({ k: 'x', i: 7, b: 'bob', why: 'taken' })
    expect(decodeColumbusFrame(server.encodeColumbusRefusal(7, null, 'closed'))).toEqual({ k: 'x', i: 7, b: null, why: 'closed' })
  })

  it('join and leave: first claim wins, one seat each, only the rider lets it go', () => {
    const { room, sent, players } = makeRoom()
    const p0 = players.get('p0')!
    const p1 = players.get('p1')!
    expect(server.applyColumbusFrame(room, p0, frame(encodeColumbusClaim(4)), boarding)).toBe('ok')
    expect(decodeColumbusFrame(sent.p0[0])).toEqual({ k: 'c', i: 4, b: 'p0', c: 900, mine: true })
    expect(decodeColumbusFrame(sent.p1[0])).toEqual({ k: 'c', i: 4, b: 'p0', c: 900, mine: false })
    expect(server.applyColumbusFrame(room, p1, frame(encodeColumbusClaim(4)), boarding + 10)).toBe('taken')
    expect(decodeColumbusFrame(sent.p1[1])).toMatchObject({ k: 'x', i: 4, b: 'p0', why: 'taken' })
    expect(server.applyColumbusFrame(room, p0, frame(encodeColumbusClaim(9)), boarding + 20)).toBe('ok')
    expect(server.columbusSeatOf(room, 'p0')).toBe(9)
    expect(sent.p2.map((t) => decodeColumbusFrame(t)?.k)).toEqual(['c', 'r', 'c'])
    expect(server.applyColumbusFrame(room, p1, frame(encodeColumbusRelease(9)), boarding + 30)).toBe('not-yours')
    expect(server.applyColumbusFrame(room, p0, frame(encodeColumbusRelease(9)), boarding + 40)).toBe('ok')
    expect(server.columbusSeatOf(room, 'p0')).toBe(-1)
  })

  it('a disconnect frees the seat at once; a newcomer hears who sits where; a seat lasts one ride', () => {
    const { room, sent, players } = makeRoom()
    const p0 = players.get('p0')!
    server.applyColumbusFrame(room, p0, frame(encodeColumbusClaim(12)), boarding)
    expect(server.columbusBacklog(room, boarding + 1000).map((t: string) => decodeColumbusFrame(t))).toEqual([{ k: 'c', i: 12, b: 'p0', c: 900, mine: false }])
    // Still held while it swings; gone when the next boarding opens.
    expect(server.columbusBacklog(room, at(900, BOARD_S + 40))).toHaveLength(1)
    expect(server.columbusBacklog(room, at(901, 1))).toHaveLength(0)
    p0.offline = true
    server.columbusPlayerGone(room, p0)
    expect(decodeColumbusFrame(sent.p1[sent.p1.length - 1])).toEqual({ k: 'r', i: 12, b: 'p0' })
    expect(server.columbusRiders(room, boarding)).toBe(0)
    expect(server.applyColumbusFrame(room, players.get('p1')!, frame(encodeColumbusClaim(12)), boarding + 50)).toBe('ok')
  })

  it('holds 40 riders and no more', () => {
    const { room, players } = makeRoom(41)
    const ids = [...players.keys()]
    for (let k = 0; k < 40; k += 1) expect(server.applyColumbusFrame(room, players.get(ids[k])!, frame(encodeColumbusClaim(k)), boarding + k)).toBe('ok')
    expect(server.columbusRiders(room, boarding + 100)).toBe(40)
    for (let i = 0; i < 40; i += 1) expect(server.applyColumbusFrame(room, players.get(ids[40])!, frame(encodeColumbusClaim(i)), boarding + 200 + i * 200)).toBe('taken')
    expect(server.columbusSeatOf(room, ids[40])).toBe(-1)
  })

  it('refuses claims while it swings, from afar, malformed frames, and floods', () => {
    const { room, sent, players } = makeRoom()
    const p0 = players.get('p0')!
    expect(server.applyColumbusFrame(room, p0, frame(encodeColumbusClaim(1)), at(900, BOARD_S + 30))).toBe('closed')
    expect(decodeColumbusFrame(sent.p0[0])).toEqual({ k: 'x', i: 1, b: null, why: 'closed' })
    // A moment either side of the boarding window is still boarding (the wire's slack).
    expect(server.columbusBoardingCycle(at(901, 0) - 1000)).toBe(901)
    expect(server.columbusBoardingCycle(at(900, BOARD_S + 1))).toBe(900)
    expect(server.columbusBoardingCycle(at(900, BOARD_S + 10))).toBeNull()
    const far = players.get('p1')!
    far.x = COLUMBUS_RIDE.x + 300
    expect(server.applyColumbusFrame(room, far, frame(encodeColumbusClaim(2)), boarding)).toBe('far')
    for (const bad of [
      { t: 'cb', k: 'c', i: 40 },
      { t: 'cb', k: 'c', i: -1 },
      { t: 'cb', k: 'c', i: 1.5 },
      { t: 'cb', k: 'c', i: '3' },
      { t: 'cb', k: 'zz', i: 0 },
      { t: 'cb', k: 'c' },
    ]) {
      expect(server.readColumbusFrame(bad)).toBeNull()
      expect(server.handleColumbusMessage(room, p0, bad, boarding)).toBe(false)
    }
    const p2 = players.get('p2')!
    let rated = 0
    for (let k = 0; k < 30; k += 1) if (server.applyColumbusFrame(room, p2, frame(encodeColumbusClaim(5)), boarding) === 'rate') rated++
    expect(rated).toBe(30 - server.CB_RATE)
  })

  it('the client follows the room: a refused claim while swinging queues you; another player\'s seat shows', () => {
    bindColumbusSender(() => true)
    frameColumbus(at(910, 13), 0)
    expect(boardColumbus(at(910, 1))).toBe('seated')
    const i = ride.seat
    receiveColumbusFrame(server.encodeColumbusRefusal(i, null, 'closed'), at(910, 1))
    expect(ride.seat).toBe(-1)
    expect(ride.queued).toBe(true)
    receiveColumbusFrame(server.encodeColumbusClaim(3, 'zoe', 910), at(910, 2))
    expect(seatHolder(3)).toBe('zoe')
    receiveColumbusFrame(server.encodeColumbusRelease(3, 'zoe'), at(910, 3))
    expect(seatHolder(3)).toBeNull()
  })
})

/* ---------------------------------------------------- shader warm-up --- */

describe('columbus: materials', () => {
  it('are in the scene from mount, so the warm-up compiles them with the world', () => {
    const m = createColumbusMaterials()
    const g = buildColumbusGeometry()
    const scene = new Scene()
    for (const [geo, mat] of [[g.frame, m.body], [g.frameBulbs, m.bulbs], [g.boat, m.body], [g.boatBulbs, m.bulbs]] as const) scene.add(new Mesh(geo, mat))
    const program = { isReady: () => true, getUniforms: () => {}, getAttributes: () => {} }
    const warmup = new ShaderWarmup({ info: { programs: [program] }, shadowMap: { type: 1 } } as unknown as WebGLRenderer)
    const seen = new Set<unknown>()
    expect(warmup.prepare(scene, (root) => root.traverse((o) => (o as Mesh).isMesh && seen.add((o as Mesh).material)), 0)).toBe(true)
    expect(seen.has(m.body)).toBe(true)
    expect(seen.has(m.bulbs)).toBe(true)
    warmup.release()
  })

  it('a minute of swinging, day into night, recompiles nothing', () => {
    const m = createColumbusMaterials()
    // The bulbs' program: its own cache key, and the chase spliced in.
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: ShaderLib.basic.vertexShader,
      fragmentShader: ShaderLib.basic.fragmentShader,
    }
    m.bulbs.onBeforeCompile(shader as never, undefined as never)
    expect(shader.vertexShader).toContain('attribute float aChase')
    expect(shader.fragmentShader).toContain('uniform float uPhase')
    expect(shader.uniforms.uPhase).toBe(m.uniforms.uPhase)
    const before = {
      body: m.body.version,
      bulbs: m.bulbs.version,
      key: m.bulbs.customProgramCacheKey(),
      defines: JSON.stringify(m.body.defines ?? {}),
      bulbDefines: JSON.stringify(m.bulbs.defines ?? {}),
    }
    expect(before.key).toBe(BULB_PROGRAM_KEY)
    const start = at(1000, BOARD_S + 5)
    let phase = m.uniforms.uPhase.value
    for (let f = 0; f < 60 * 60; f += 1) {
      const now = start + (f * 1000) / 60
      frameColumbus(now, f * 16.7)
      stepColumbusChase(m, 1 / 60, swing.omega)
      applyColumbusNight(m, f / 3600)
      expect(m.uniforms.uPhase.value).not.toBe(phase)
      phase = m.uniforms.uPhase.value
    }
    expect(m.body.version).toBe(before.body)
    expect(m.bulbs.version).toBe(before.bulbs)
    expect(m.bulbs.customProgramCacheKey()).toBe(before.key)
    expect(JSON.stringify(m.body.defines ?? {})).toBe(before.defines)
    expect(JSON.stringify(m.bulbs.defines ?? {})).toBe(before.bulbDefines)
    expect(m.uniforms.uNight.value).toBeGreaterThan(0.99)
    expect(m.bulbs).toBeInstanceOf(MeshBasicMaterial)
  })
})

/* ---------------------------------------------------------- navigation --- */

describe('columbus: getting there, on and off', () => {
  it('the queue, the stair to the entry gate, the exit ramp and back are all walkable from the nearest path', () => {
    const nav = withColumbus(getPlayerNav())
    const move = createPlayerMove()
    const move2 = createPlayerMove()
    // The nearest paved path.
    let best = { x: 0, z: 0, d: Infinity }
    for (const run of festivalPavedRuns()) {
      for (let k = 0; k <= 40; k += 1) {
        const x = run.from[0] + ((run.to[0] - run.from[0]) * k) / 40
        const z = run.from[1] + ((run.to[1] - run.from[1]) * k) / 40
        const d = Math.hypot(x - ENTRY_POINT[0], z - ENTRY_POINT[1])
        if (d < best.d) best = { x, z, d }
      }
    }
    expect(best.d).toBeLessThan(250)
    // A grid search over the nav, every 0.5 m: an edge is a step the nav takes cleanly, never a climb over 0.25 m.
    const step = 0.5
    const [sx, sz] = [best.x, best.z]
    const minX = Math.min(sx, COLUMBUS_RIDE.x) - 25
    const maxX = Math.max(sx, COLUMBUS_RIDE.x) + 25
    const minZ = Math.min(sz, COLUMBUS_RIDE.z) - 25
    const maxZ = Math.max(sz, COLUMBUS_RIDE.z) + 25
    const nx = Math.ceil((maxX - minX) / step) + 1
    const nz = Math.ceil((maxZ - minZ) / step) + 1
    const g = createGroundSample()
    const floor = (x: number, z: number) => nav.groundAt(x, z, g).y
    const idx = (x: number, z: number) => Math.round((x - minX) / step) * nz + Math.round((z - minZ) / step)
    const seen = new Int32Array(nx * nz).fill(-1)
    const queue: number[] = []
    const startI = idx(sx, sz)
    seen[startI] = startI
    queue.push(startI)
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
    while (queue.length > 0) {
      const cur = queue.shift()!
      const cx = minX + Math.floor(cur / nz) * step
      const cz = minZ + (cur % nz) * step
      const cy = floor(cx, cz)
      for (const [dx, dz] of dirs) {
        const tx = cx + dx * step
        const tz = cz + dz * step
        if (tx < minX || tx > maxX || tz < minZ || tz > maxZ) continue
        const ti = idx(tx, tz)
        if (seen[ti] !== -1) continue
        nav.move(cx, cz, dx * step, dz * step, 0.35, move)
        if (move.blocked || Math.hypot(move.x - tx, move.z - tz) > 0.02) continue
        if (Math.abs(move.y - cy) > 0.25) {
          // A stair: the edge spans more than one tread. Walk it in short steps; none may climb more than 0.25 m.
          let px = cx
          let pz = cz
          let py = cy
          for (let k = 1; k <= 7; k += 1) {
            nav.move(px, pz, (dx * step) / 7, (dz * step) / 7, 0.35, move2)
            if (Math.abs(move2.y - py) > 0.25) throw new Error(`a ${Math.abs(move2.y - py).toFixed(2)} m climb from (${px}, ${pz})`)
            px = move2.x
            pz = move2.z
            py = move2.y
          }
        }
        seen[ti] = cur
        queue.push(ti)
      }
    }
    const reached = (x: number, z: number) => seen[idx(x, z)] !== -1
    const snap = (p: readonly [number, number]) => [minX + Math.round((p[0] - minX) / step) * step, minZ + Math.round((p[1] - minZ) / step) * step] as const
    // The queue apron, the stair's foot and top, the entry gate, the exit landing and the ramp's foot.
    const targets: Record<string, readonly [number, number]> = {
      queue: toWorld((QUEUE.u0 + QUEUE.u1) / 2, QUEUE.v0 + 0.6),
      stairFoot: toWorld((STAIR.u0 + STAIR.u1) / 2, STAIR.v1 - 0.4),
      entry: ENTRY_POINT,
      exitLanding: toWorld((RAMP.landU0 + RAMP.landU1) / 2, (RAMP.v0 + RAMP.v1) / 2),
      rampFoot: toWorld(RAMP.u1 + 0.6, (RAMP.v0 + RAMP.v1) / 2),
      exitPoint: exitPoint(5),
    }
    for (const [name, p] of Object.entries(targets)) {
      const [x, z] = snap(p)
      expect(reached(x, z), name).toBe(true)
    }
    // The entry and exit are up on the deck; the deck is reached only by the stair or the ramp (no climbs found above).
    expect(floor(...snap(ENTRY_POINT))).toBe(DECK_Y)
    // Nobody walks into the swing.
    for (const a of SEAT_ANCHORS) expect(reached(...snap(a))).toBe(false)
  })

  it('is on the aerial map as the Columbus ride, built', () => {
    expect(COLUMBUS_PLOT.status).toBe('built')
    expect(COLUMBUS_LABEL).toBe('Columbus ride')
    const label = MAP_LABELS.find((l) => l.id === 'columbus')
    expect(label?.text).toBe('Columbus ride')
    expect(label?.x).toBe(COLUMBUS_RIDE.x)
    expect(label?.z).toBe(COLUMBUS_RIDE.z)
  })

  it('puts the walking lens\'s obstacles round the swing and the towers, never over the deck where you stand', () => {
    const set = columbusCameraObstacles()
    expect(set.prisms.length).toBeGreaterThan(15)
    const inside = (x: number, y: number, z: number) =>
      set.prisms.some((p) => {
        const dx = x - p.x
        const dz = z - p.z
        const u = dx * p.cu + dz * p.su
        const v = -dx * p.su + dz * p.cu
        return Math.abs(u) <= p.hu && Math.abs(v) <= p.hv && y >= p.bottom && y <= p.top
      })
    // A body standing anywhere on the deck between the gate rail and the outer railing: its chest is clear.
    for (let u = PLATFORM.u0 + 0.5; u <= PLATFORM.u1 - 0.5; u += 0.5) {
      for (let v = PLATFORM.v0 + 0.4; v <= PLATFORM.v1 - 0.5; v += 0.25) {
        const [x, z] = toWorld(u, v)
        if (columbusSolids().some((s) => penetration(s, x, z, 0.35) > 0)) continue
        // Beside a tower leg its own prism is at your shoulder: that is the leg.
        if (FOOTINGS.some((_, k) => {
          const [lu, lv] = legAt(k, DECK_Y + 1.5)
          return Math.hypot(lu - u, lv - v) < 1.3
        })) continue
        expect(inside(x, DECK_Y + 1.5, z), `(${u}, ${v})`).toBe(false)
      }
    }
    // The boat's rest place and the legs are covered.
    const [bx, bz] = toWorld(4, 0)
    expect(inside(bx, 2.5, bz)).toBe(true)
    const [lu, lv] = legAt(0, 6)
    const [lx, lz] = toWorld(lu, lv)
    expect(inside(lx, 6, lz)).toBe(true)
  })
})

/* -------------------------------------------------------------- shims --- */

function npcCrewFor(cycle: number) {
  return npcCrew(cycle, SEAT_COUNT)
}

/** Drive the shared clock the nav reads. */
function serverNowOverride(fn: (() => number) | null): void {
  clock.now = fn ? fn() : 0
}
