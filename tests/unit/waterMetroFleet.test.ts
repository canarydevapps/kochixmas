/**
 * THE WATER METRO FERRY'S ROUTINE: terminal -> the canal loop (a stop at the
 * Pappanji landing in F7) -> terminal, over a day. The loop's own checks
 * (lanes, banks, the turn, the bridge lift) are `tripRoute.test.ts`.
 *
 * `src/world/marine/watermetro/ferryTimetable.ts` is a pure function of the
 * shared clock, so the routine can be walked second by second in plain Node:
 * where it docks, when, how smoothly it moves, and where every hull corner goes.
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  BOAT_LANES,
  BRIDGE,
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
  LANE_HALF_WIDTH,
} from '../../src/world/marine/composition'
import { inJettyFootprint } from '../../src/world/marine/jetty/jettySite'
import { inYachtFootprint } from '../../src/world/marine/yacht/yachtSite'
import { inWater } from '../../src/world/navigation/festivalSolids'
import { LANDING_SITE } from '../../src/world/marine/trips/landingSite'
import { calmFactor } from '../../src/world/marine/water/calm'
import {
  CYCLE,
  FERRY_LANDING_BERTH,
  FERRY_BERTHS,
  FERRY_COUNT,
  FERRY_OFFSET,
  FERRY_SLOT,
  FERRY_TERMINAL_BERTH,
  FERRY_TIMES,
  TERMINAL_DWELL,
  cruiseSpeeds,
  ferryAt,
  ferryFleetAt,
  makeFerryStates,
  nextDepartureAt,
  type FerryState,
} from '../../src/world/marine/watermetro/ferryTimetable'
import { ROTATION, slotDeparture } from '../../src/world/marine/trips/route'
import { WM_FERRY, inWaterMetroFootprint } from '../../src/world/marine/watermetro/waterMetroSite'

type Vec2 = readonly [number, number]

const L = WM_FERRY.length
const B = WM_FERRY.beam
const DAY = 24 * 3600
/** A realistic epoch (seconds), so the reduction to the cycle is exercised too. */
const EPOCH = 1_798_000_000

/** Hull rectangle corners, world x/z. */
function corners(f: FerryState): Vec2[] {
  const fx = Math.sin(f.yaw)
  const fz = Math.cos(f.yaw)
  const px = fz
  const pz = -fx
  const h = L / 2
  const w = B / 2
  return [
    [f.x + fx * h + px * w, f.z + fz * h + pz * w],
    [f.x + fx * h - px * w, f.z + fz * h - pz * w],
    [f.x - fx * h - px * w, f.z - fz * h - pz * w],
    [f.x - fx * h + px * w, f.z - fz * h + pz * w],
  ]
}

/** Points round the hull's outline, every ~1.5 m. */
function outline(f: FerryState): Vec2[] {
  const c = corners(f)
  const out: Vec2[] = []
  for (let i = 0; i < 4; i += 1) {
    const a = c[i]
    const b = c[(i + 1) % 4]
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5)
    for (let k = 0; k < n; k += 1) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return out
}

function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len2 = dx * dx + dz * dz
  const k = len2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2)) : 0
  return Math.hypot(p[0] - (a[0] + dx * k), p[1] - (a[1] + dz * k))
}

function polylineDist(p: Vec2, line: readonly Vec2[]): number {
  let best = Infinity
  for (let i = 0; i + 1 < line.length; i += 1) best = Math.min(best, segDist(p, line[i], line[i + 1]))
  return best
}

/** One whole cycle at `step` seconds. The routine repeats exactly (checked below), so this is every moment of the day. */
function cycle(step: number, visit: (t: number, f: FerryState) => void) {
  const out = makeFerryStates()[0]
  for (let t = 0; t < CYCLE; t += step) visit(t, ferryAt(0, EPOCH + t, out))
}

describe('one ferry, the sixth boat of the landing rotation', () => {
  it('is one boat, leaving the landing in her rotation slot, after the five yachts', () => {
    expect(FERRY_COUNT).toBe(1)
    expect(ferryFleetAt(EPOCH)).toHaveLength(1)
    expect(FERRY_SLOT).toBe(5)
    expect(CYCLE).toBe(ROTATION)
    const leaves = (FERRY_OFFSET + FERRY_TIMES.departLanding) % CYCLE
    expect(leaves).toBeCloseTo(slotDeparture(FERRY_SLOT), 6)
  })

  it('calls at the terminal once a rotation, and lies there long enough to board', () => {
    const fleet = makeFerryStates()
    let calls = 0
    let was = ferryFleetAt(EPOCH - 0.5, fleet)[0].moored && fleet[0].berth === 0
    for (let t = 0; t < CYCLE; t += 0.5) {
      ferryFleetAt(EPOCH + t, fleet)
      const here = fleet[0].moored && fleet[0].berth === 0
      if (here && !was) calls += 1
      was = here
    }
    expect(calls).toBe(1)
    expect(TERMINAL_DWELL).toBeGreaterThanOrEqual(14)
  })

  it('docks at the terminal exactly where the ferry always lay, bow north, and up the canal at the landing, bow west', () => {
    expect(FERRY_TERMINAL_BERTH.x).toBeCloseTo(WM_FERRY.x, 9)
    expect(FERRY_TERMINAL_BERTH.z).toBeCloseTo(WM_FERRY.z, 9)
    expect(FERRY_TERMINAL_BERTH.yaw).toBe(WM_FERRY.yaw)
    expect(FERRY_TERMINAL_BERTH.z).toBeGreaterThan(CHANNEL_SOUTH_BANK_Z)
    expect(FERRY_LANDING_BERTH.yaw).toBeCloseTo(-Math.PI / 2, 9)
    expect(FERRY_LANDING_BERTH.z - B / 2).toBeGreaterThan(CHANNEL_NORTH_BANK_Z)
    expect(FERRY_LANDING_BERTH.z + B / 2).toBeLessThan(CHANNEL_SOUTH_BANK_Z)
  })

  it('lies in open water at both berths, a fender off its quay face, in calm water', () => {
    for (const b of FERRY_BERTHS) {
      const f: FerryState = { x: b.x, z: b.z, yaw: b.yaw, speed: 0, lateral: 0, phase: 'moored', moored: true, berth: 0 }
      for (const [x, z] of outline(f)) {
        expect(inWater(x, z), `${b.id} (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(true)
        expect(inWaterMetroFootprint(x, z, 0.3)).toBe(false)
      }
      // A fender off the quay face: the terminal's to the west, the landing's to the north.
      if (b.id === 'terminal') expect(inWaterMetroFootprint(b.x - B / 2 - 0.6 - 0.05, b.z)).toBe(true)
      else expect(b.z - B / 2 - LANDING_SITE.faceZ).toBeCloseTo(0.6, 9)
      expect(calmFactor(b.x, b.id === 'terminal' ? b.z : b.z - B / 2), b.id).toBeLessThan(0.05)
    }
  })
})

describe('the timetable', () => {
  it('runs a round of one rotation: out, a stop at the landing, round the loop, home, a dwell at the terminal', () => {
    expect(CYCLE).toBe(ROTATION)
    const T = FERRY_TIMES
    expect(T.departLanding - T.arriveLanding).toBeGreaterThanOrEqual(22)
    expect(TERMINAL_DWELL).toBeGreaterThanOrEqual(14)
    const at = (t: number) => ferryAt(0, EPOCH - (EPOCH % CYCLE) + FERRY_OFFSET + t, makeFerryStates()[0])
    expect(at(T.arriveLanding + 1)).toMatchObject({ moored: true, berth: 1 })
    expect(at(T.departLanding - 1)).toMatchObject({ moored: true, berth: 1 })
    expect(at(T.arriveTerminal + 1)).toMatchObject({ moored: true, berth: 0 })
    expect(at(CYCLE - 1)).toMatchObject({ moored: true, berth: 0 })
    expect(at(1).moored).toBe(false)
    expect(at(T.departLanding + 1).moored).toBe(false)
    console.log(
      `ferry: leaves the terminal at 0 s, alongside the landing ${T.arriveLanding.toFixed(0)}-${T.departLanding.toFixed(0)} s, ` +
        `home at ${T.arriveTerminal.toFixed(0)} s, ${TERMINAL_DWELL.toFixed(0)} s at the terminal`,
    )
  })

  it('alternates terminal and landing, a departure from each once a cycle, all day', () => {
    const f = makeFerryStates()[0]
    let was = ferryAt(0, EPOCH, f).moored
    let lastBerth = -1
    const departures: number[] = []
    for (let t = 1; t < DAY; t += 1) {
      ferryAt(0, EPOCH + t, f)
      if (f.moored && !was) {
        expect(f.berth).not.toBe(lastBerth)
        lastBerth = f.berth
      }
      if (!f.moored && was) departures.push(t)
      was = f.moored
    }
    expect(departures.length).toBeGreaterThan(DAY / (CYCLE / 2) - 2)
    for (let i = 2; i < departures.length; i += 1) expect(departures[i] - departures[i - 2]).toBe(CYCLE)
  })

  it('names the next departure correctly', () => {
    const f = makeFerryStates()[0]
    for (let t = 0; t < CYCLE * 2; t += 7.5) {
      const now = EPOCH + t
      const next = nextDepartureAt(0, now)
      expect(next).toBeGreaterThanOrEqual(now)
      expect(next - now).toBeLessThanOrEqual(CYCLE - FERRY_TIMES.departLanding)
      expect(ferryAt(0, next + 1, f).moored).toBe(false)
      expect(ferryAt(0, next - 1, f).moored).toBe(true)
    }
  })

  it('shows every player reading the same clock the same boat, and repeats each cycle', () => {
    for (const t of [0, 17.25, 123.5, 299.9, 444, 86399]) {
      expect(ferryFleetAt(EPOCH + t)).toEqual(ferryFleetAt(EPOCH + t))
      const a = ferryFleetAt(EPOCH + t)[0]
      const c = ferryFleetAt(EPOCH + t + CYCLE * 37)[0]
      expect(c.x).toBeCloseTo(a.x, 5)
      expect(c.z).toBeCloseTo(a.z, 5)
    }
  })

  it('moves smoothly: no jumps in position or heading between frames', () => {
    const f = makeFerryStates()[0]
    let last = { ...ferryAt(0, EPOCH, f) }
    const dt = 0.1
    for (let t = dt; t < CYCLE + 1; t += dt) {
      ferryAt(0, EPOCH + t, f)
      expect(Math.hypot(f.x - last.x, f.z - last.z), `at ${t.toFixed(1)}`).toBeLessThan(12.5 * dt)
      let dy = Math.abs(f.yaw - last.yaw) % (2 * Math.PI)
      if (dy > Math.PI) dy = 2 * Math.PI - dy
      expect(dy, `yaw at ${t.toFixed(1)}`).toBeLessThan(0.35 * dt)
      last = { ...f }
    }
  })

  it('cruises briskly (owner: "faster" again): the canal at 10 m/s, about 19 knots, at the top', () => {
    for (const v of cruiseSpeeds()) {
      expect(v).toBeGreaterThan(9)
      expect(v).toBeLessThan(12.2)
    }
  })
})

describe('the course', () => {
  it('keeps every hull point afloat and off the terminal, the luxury jetty and its yachts', () => {
    cycle(1, (t, f) => {
      for (const [x, z] of outline(f)) {
        expect(inWater(x, z), `(${x.toFixed(1)}, ${z.toFixed(1)}) at ${t}`).toBe(true)
        expect(inWaterMetroFootprint(x, z, 0.3), `terminal at ${t}`).toBe(false)
        expect(inJettyFootprint(x, z, 10), `jetty at ${t}`).toBe(false)
        expect(inYachtFootprint(x, z, 8), `yachts at ${t}`).toBe(false)
      }
    })
  })

  it('goes under the fixed Rainbow Bridge mid-span, clear of its piers', () => {
    let under = 0
    cycle(0.5, (t, f) => {
      for (const p of corners(f)) {
        if (Math.abs(p[0] - BRIDGE[0]) > 6 || p[1] < CHANNEL_NORTH_BANK_Z || p[1] > CHANNEL_SOUTH_BANK_Z) continue
        under += 1
        expect(Math.abs(p[1] - BRIDGE[1]), `at ${t}`).toBeLessThan(9)
      }
    })
    expect(under).toBeGreaterThan(10)
  })

  it('stays out of every launch lane and the cruise circuit', () => {
    const worst = BOAT_LANES.map(() => Infinity)
    cycle(1, (_, f) => {
      for (const p of corners(f)) {
        BOAT_LANES.forEach((lane, i) => {
          // The lane's corridor plus a 4 m half-beam for whatever sails it.
          worst[i] = Math.min(worst[i], polylineDist(p, lane) - LANE_HALF_WIDTH[i] - 4)
        })
      }
    })
    // Every lane, the launches' canal lane included: it turns back east of
    // the canal's mouth now, and the ferry never enters it.
    worst.forEach((w, i) => expect(w, `lane ${i}`).toBeGreaterThan(2))
  })
})

describe('drawing it', () => {
  const root = new URL('../../', import.meta.url)
  const read = (f: string) => readFileSync(new URL(f, root), 'utf8')

  it('instances every ferry part, with no lights, on the shared clock, mounted by the terminal', () => {
    const fleet = read('src/world/marine/watermetro/FerryFleet.tsx')
    // The parts, and the sliding door leaves (moved by instance matrices on the timetable).
    expect(fleet.match(/new InstancedMesh\(/g)?.length).toBe(2)
    expect(fleet).toMatch(/parts\.map/)
    // The shared clock, latched once a frame (`trips/frameClock`).
    expect(fleet).toMatch(/tripClock\(\)/)
    expect(fleet).not.toMatch(/\b(Point|Spot|Directional|Ambient|Hemisphere)Light\b/)
    expect(read('src/world/marine/watermetro/WaterMetroTerminal.tsx')).toMatch(/<FerryFleet\b/)
  })
})
