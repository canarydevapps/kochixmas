/**
 * THE TRIP LOOP (`src/world/marine/trips/route.ts`): the owner's route for the
 * Water Metro ferry and the trip yacht --
 *
 *   M9, M8, M7, L7, J7, I7, G7, stop at F7, E7, D7, turn slowly into D8,
 *   E8, F8 ... J8, L8, M8, M9, home
 *
 * -- walked in plain node over a whole cycle, at a quarter second:
 *
 *   - every hull (padded) is in water, never north of the canal's north bank
 *     or in the Pappanji's bay / fish pen, never at the Thoppumpady bridge;
 *   - the cells the owner named are visited in that order;
 *   - out on the north lane heading west, back on the south lane heading east;
 *   - the turn at D7/D8: radius, speed, and the hull's corners inside both banks;
 *   - the Rainbow Bridge's lifting span is fully UP whenever a hull is under
 *     its deck, and every hull under the deck is inside the lifting span;
 *   - clear of the landing (except alongside its face), the moored yachts, the
 *     tetrapods, every launch lane, and of each other.
 */

import { describe, expect, it } from 'vitest'

import { inWater } from '../../src/world/navigation/festivalSolids'
import {
  BOAT_LANES,
  BRIDGE,
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
  LANE_HALF_WIDTH,
} from '../../src/world/marine/composition'
import { FENCE_RUNS } from '../../src/world/marine/fishpen/fishPenPlan'
import { planTetrapods } from '../../src/world/marine/breakwater/breakwaterPlan'
import { inBoatFootprint, LUXURY_BOATS } from '../../src/world/marine/yacht/yachtSite'
import { AXIS_X as THOPPUMPADY_X } from '../../src/world/bridges/thoppumpady/thoppumpadySite'
import { inLandingFootprint } from '../../src/world/marine/trips/landingSite'
import { SOUTH_LANE_Z, TURN_X } from '../../src/world/marine/trips/route'
import { trackCurvature } from '../../src/world/marine/trips/course'
import { FERRY_TRIP, TRIP_BOATS, YACHT_TRIP, toLocal, toWorld, type TripBoat, type TripPose } from '../../src/world/marine/trips/tripBoats'
import { JETTY_DWELL, TRIP_YACHT_IDS, YACHT_COURSE } from '../../src/world/marine/trips/yachtTrip'
import { FERRY_OFFSET, FERRY_TIMES } from '../../src/world/marine/watermetro/ferryTimetable'
import { LANDING_DWELL, ROTATION, SLOT, slotDeparture } from '../../src/world/marine/trips/route'
import { boardToWorld, pappanjiBoardSolids, POST_SIZE, POST_X, POST_Z } from '../../src/world/pappanjiboard/site'

const STEP = 0.25
const pose = (): TripPose => ({ x: 0, z: 0, yaw: 0, docked: -1, heading: 0 })
const tetrapods = planTetrapods()

function hullPoints(boat: TripBoat, p: TripPose, pad = 0): [number, number][] {
  const out: [number, number][] = []
  const w = { x: 0, z: 0 }
  const hb = boat.halfBeam + pad
  const hl = boat.halfLength + pad
  for (let i = 0; i <= 6; i += 1) {
    for (let j = 0; j <= 2; j += 1) {
      toWorld(p, -hb + hb * j, -hl + (2 * hl * i) / 6, w)
      out.push([w.x, w.z])
    }
  }
  return out
}

function inHull(boat: TripBoat, p: TripPose, x: number, z: number, pad = 0): boolean {
  const l = { x: 0, z: 0 }
  toLocal(p, x, z, l)
  return Math.abs(l.x) <= boat.halfBeam + pad && Math.abs(l.z) <= boat.halfLength + pad
}

function distToPolyline(x: number, z: number, line: readonly (readonly [number, number])[]): number {
  let best = Infinity
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const ex = bx - ax
    const ez = bz - az
    const len2 = ex * ex + ez * ez
    let t = len2 > 0 ? ((x - ax) * ex + (z - az) * ez) / len2 : 0
    t = Math.max(0, Math.min(1, t))
    best = Math.min(best, Math.hypot(x - (ax + ex * t), z - (az + ez * t)))
  }
  return best
}

// Walking four hulls through a whole cycle point by point is slow on a busy
// machine: the heavy cases get five minutes.
/** Aerial-map cell of a point (`map/grid.ts`: 20 m cells, A from x -160, row 1 from z -300). */
function cell(x: number, z: number): string {
  return String.fromCharCode(65 + Math.floor((x + 160) / 20)) + (Math.floor((z + 300) / 20) + 1)
}

describe('the trip loop', () => {
  for (const boat of TRIP_BOATS) {
    it(`${boat.id}: visits the owner's cells in order`, () => {
      const p = pose()
      const seen: string[] = []
      // From leaving home to being home again.
      for (let t = 0; t < 2 * ROTATION; t += STEP) {
        boat.poseAt(t, p)
        const c = cell(p.x, p.z)
        if (seen[seen.length - 1] !== c) seen.push(c)
      }
      const path = seen.join(' ')
      // The ferry comes up the fairway through M8 into M7; the yachts leave
      // the jetty (L10/M10) straight north through L8 into L7 at the canal's
      // mouth. Then the owner's loop, and home through L8/M8.
      const want =
        boat.kind === 'ferry'
          ? ['M8', 'M7', 'L7', 'J7', 'I7', 'G7', 'F7', 'E7', 'D7', 'D8', 'E8', 'F8', 'J8', 'L8', 'M8']
          : ['L8', 'L7', 'J7', 'I7', 'G7', 'F7', 'E7', 'D7', 'D8', 'E8', 'F8', 'J8', 'L8', 'M8']
      let at = 0
      for (const c of want) {
        const i = seen.indexOf(c, at)
        expect(i, `${boat.id} never reaches ${c} after ${seen[at - 1] ?? 'home'}: ${path}`).toBeGreaterThanOrEqual(0)
        at = i + 1
      }
      console.log(`${boat.id}: ${path}`)
    })

    it(`${boat.id}: in water, in the canal's banks, clear of everything, all cycle`, () => {
      const p = pose()
      const otherYachts = LUXURY_BOATS.filter((b) => !TRIP_YACHT_IDS.includes(b.id))
      let northMargin = Infinity
      let southMargin = Infinity
      for (let t = 0; t < ROTATION; t += STEP) {
        boat.poseAt(t, p)
        for (const [x, z] of hullPoints(boat, p, 0.4)) {
          expect(inWater(x, z), `${boat.id} t ${t} at ${x.toFixed(1)}, ${z.toFixed(1)} dry`).toBe(true)
        }
        for (const [x, z] of hullPoints(boat, p)) {
          // West of the canal's mouth the hull is between the banks.
          if (x < 54) {
            northMargin = Math.min(northMargin, z - CHANNEL_NORTH_BANK_Z)
            southMargin = Math.min(southMargin, CHANNEL_SOUTH_BANK_Z - z)
            expect(z, `${boat.id} t ${t} north of the bank`).toBeGreaterThan(CHANNEL_NORTH_BANK_Z + 0.5)
          }
          // The Pappanji's bay and its fish fence are north of the bank.
          for (const run of FENCE_RUNS) {
            const [[ax, az], [bx]] = run
            if (x > Math.min(ax, bx) - 2 && x < Math.max(ax, bx) + 2) expect(z - az).toBeGreaterThan(1.5)
          }
          expect(x - THOPPUMPADY_X, `${boat.id} t ${t} at the Thoppumpady bridge`).toBeGreaterThan(15)
          for (const y of otherYachts) expect(inBoatFootprint(y, x, z, 1), `${boat.id} t ${t} hits ${y.id}`).toBe(false)
          for (let i = 0; i < BOAT_LANES.length; i += 1) {
            // Every launch lane, the canal's included: a racetrack reaches
            // its half-width either side of the line, plus a launch's beam.
            expect(distToPolyline(x, z, BOAT_LANES[i]), `${boat.id} t ${t} in lane ${i}`).toBeGreaterThan(LANE_HALF_WIDTH[i] + 3)
          }
        }
        // The landing: only ever alongside its face, never on it.
        for (const [x, z] of hullPoints(boat, p, 0.25)) expect(inLandingFootprint(x, z), `${boat.id} t ${t} hits the landing`).toBe(false)
        for (const s of tetrapods) {
          if (Math.abs(s.x - p.x) > 14 || Math.abs(s.z - p.z) > 14) continue
          expect(inHull(boat, p, s.x, s.z, s.scale + 0.5), `${boat.id} t ${t} hits a tetrapod`).toBe(false)
        }
      }
      console.log(`${boat.id}: closest to the north bank ${northMargin.toFixed(2)} m, to the south bank ${southMargin.toFixed(2)} m`)
      expect(northMargin).toBeGreaterThan(0.7)
      expect(southMargin).toBeGreaterThan(0.7)
    }, 300_000)

    it(`${boat.id}: out on the north lane heading west, back on the south lane heading east`, () => {
      const p = pose()
      const q = pose()
      let west = 0
      let east = 0
      for (let t = 0; t < ROTATION; t += STEP) {
        boat.poseAt(t, p)
        boat.poseAt(t + 1, q)
        // The straight canal between the turn and the mouth, away from the landing's stop.
        if (p.x < TURN_X + 25 || p.x > 40) continue
        const dx = q.x - p.x
        if (Math.abs(dx) < 0.3) continue
        if (dx < 0) {
          west += 1
          expect(p.z, `${boat.id} t ${t} westbound off the north lane`).toBeLessThan(-161)
        } else {
          east += 1
          expect(p.z, `${boat.id} t ${t} eastbound off the south lane`).toBeCloseTo(SOUTH_LANE_Z, 1)
        }
      }
      expect(west).toBeGreaterThan(20)
      expect(east).toBeGreaterThan(20)
    })
  }

  it('turns slowly and gently at D7/D8, and nowhere tighter', () => {
    for (const boat of TRIP_BOATS) {
      const p = pose()
      const q = pose()
      let tightest = Infinity
      let turnSpeed = 0
      for (let t = 0; t < ROTATION; t += STEP) {
        boat.poseAt(t, p)
        boat.poseAt(t + STEP, q)
        let dy = Math.abs(q.yaw - p.yaw) % (2 * Math.PI)
        if (dy > Math.PI) dy = 2 * Math.PI - dy
        const ds = Math.hypot(q.x - p.x, q.z - p.z)
        // Yaw rate never more than a gentle 0.3 rad/s (17 degrees a second).
        expect(dy / STEP, `${boat.id} yaw rate t ${t}`).toBeLessThan(0.3)
        // Turning radius while making way (pivots on the spot are separate legs).
        if (ds / STEP > 0.5 && dy > 1e-4) {
          const r = ds / dy
          if (r < tightest) tightest = r
          if (p.x < TURN_X + 12 && r < 8) turnSpeed = Math.max(turnSpeed, ds / STEP)
        }
      }
      console.log(`${boat.id}: tightest turn ${tightest.toFixed(2)} m, top speed in the D7/D8 turn ${turnSpeed.toFixed(2)} m/s`)
      expect(tightest).toBeGreaterThan(4)
      expect(turnSpeed).toBeLessThan(1.75)
      expect(turnSpeed).toBeGreaterThan(0.6)
    }
    // And the path itself: the smoothed track never curves tighter than 4 m.
    for (const leg of YACHT_COURSE.legs) {
      if (leg.kind !== 'run') continue
      const k = trackCurvature(leg.track)
      expect(Math.max(...k)).toBeLessThan(1 / 4)
    }
  })

  it('passes under the fixed Rainbow Bridge in the middle of its span, in its own lane', () => {
    // The span no longer lifts (owner: "make it fixed, increase the height"):
    // every boat passes straight under it, mid-channel, clear of the piers.
    let under = 0
    for (let t = 0; t < ROTATION; t += STEP) {
      for (const boat of TRIP_BOATS) {
        const p = pose()
        boat.poseAt(t, p)
        for (const [x, z] of hullPoints(boat, p)) {
          if (Math.abs(x - BRIDGE[0]) > 5.2 + 1) continue
          if (z < CHANNEL_NORTH_BANK_Z || z > CHANNEL_SOUTH_BANK_Z) continue
          under += 1
          expect(Math.abs(z - BRIDGE[1]), `${boat.id} t ${t} near the bridge's piers`).toBeLessThan(9)
        }
      }
    }
    expect(under).toBeGreaterThan(100)
  })

  it('keeps all six boats apart: never closer than passing in their own lanes', () => {
    // The canal's lanes put a boat in the north lane 9.5 m (centre to centre)
    // from one in the south lane: 4.5 m of water between a 6 m ferry's and a
    // 4 m yacht's sides as they pass. Nothing may come closer than that.
    const poses = TRIP_BOATS.map(() => pose())
    const worst = new Map<string, number>()
    // Fifth-of-a-second steps: at 10 m/s, half a second hid a near miss.
    for (let t = 0; t < ROTATION; t += 0.2) {
      TRIP_BOATS.forEach((b, i) => b.poseAt(t, poses[i]))
      for (let i = 0; i < TRIP_BOATS.length; i += 1) {
        for (let j = i + 1; j < TRIP_BOATS.length; j += 1) {
          const key = `${TRIP_BOATS[i].id}/${TRIP_BOATS[j].id}`
          for (const [x, z] of hullPoints(TRIP_BOATS[j], poses[j])) {
            expect(inHull(TRIP_BOATS[i], poses[i], x, z, 4.2), `${key} at t ${t}`).toBe(false)
          }
          const l = { x: 0, z: 0 }
          let d = Infinity
          for (const [x, z] of hullPoints(TRIP_BOATS[j], poses[j])) {
            toLocal(poses[i], x, z, l)
            d = Math.min(d, Math.hypot(Math.max(Math.abs(l.x) - TRIP_BOATS[i].halfBeam, 0), Math.max(Math.abs(l.z) - TRIP_BOATS[i].halfLength, 0)))
          }
          worst.set(key, Math.min(worst.get(key) ?? Infinity, d))
        }
      }
    }
    console.log(`closest hull to hull: ${[...worst].map(([k, d]) => `${k} ${d.toFixed(1)} m`).join(', ')}`)
  }, 300_000)

  it('a boat is alongside each stop most of the time, and nobody waits long', () => {
    const poses = TRIP_BOATS.map(() => pose())
    const longest = new Map<string, number>()
    const alongside = new Map<string, number>()
    const run = new Map<string, number>()
    for (let t = 0; t < 2 * ROTATION; t += 0.5) {
      TRIP_BOATS.forEach((b, i) => b.poseAt(t, poses[i]))
      for (const id of ['terminal', 'landing', 'jetty']) {
        const here = TRIP_BOATS.some((b, i) => poses[i].docked >= 0 && b.stops[poses[i].docked].id === id)
        run.set(id, here ? 0 : (run.get(id) ?? 0) + 0.5)
        if (t < ROTATION) continue
        longest.set(id, Math.max(longest.get(id) ?? 0, run.get(id)!))
        if (here) alongside.set(id, (alongside.get(id) ?? 0) + 0.5)
      }
    }
    for (const id of ['terminal', 'landing', 'jetty']) {
      console.log(`${id}: a boat alongside ${(((alongside.get(id) ?? 0) / ROTATION) * 100).toFixed(0)}% of the time, longest wait ${longest.get(id)!.toFixed(0)} s`)
    }
    // The landing: only the hand-over between one boat and the next.
    expect(longest.get('landing')!).toBeLessThanOrEqual(SLOT - LANDING_DWELL + 0.5)
    expect((alongside.get('landing') ?? 0) / ROTATION).toBeGreaterThan(0.6)
    // The jetty: a yacht a slot, but for the ferry's slot.
    expect(longest.get('jetty')!).toBeLessThanOrEqual(2 * SLOT - JETTY_DWELL + 1)
    // The terminal: the ferry once a rotation.
    expect(longest.get('terminal')!).toBeLessThan(ROTATION)
  })

  it('runs the rotation at the landing: a boat a minute, yacht x5 then the Water Metro, one at the berth', () => {
    const order = TRIP_BOATS.map((b) => {
      // When each boat leaves the landing, t mod ROTATION.
      const t = b.nextDepartureAt(b.nextArrivalAt(1, 0) + 1)
      return { kind: b.kind, at: ((t % ROTATION) + ROTATION) % ROTATION }
    }).sort((a, b) => a.at - b.at)
    expect(order.map((o) => o.kind)).toEqual(['yacht', 'yacht', 'yacht', 'yacht', 'yacht', 'ferry'])
    console.log(`landing departures: ${order.map((o) => `${o.kind} ${o.at.toFixed(2)}`).join(", ")}`)
    order.forEach((o, k) => expect(o.at, `slot ${k}`).toBeCloseTo(slotDeparture(k), 3))
    expect(((FERRY_OFFSET + FERRY_TIMES.departLanding) % ROTATION)).toBeCloseTo(slotDeparture(5), 3)
    // Never two alongside the pontoon at once; one there all but the hand-over.
    const p = pose()
    let moored = 0
    for (let t = 0; t < ROTATION; t += 0.25) {
      const here = TRIP_BOATS.filter((b) => b.poseAt(t, p).docked === 1).length
      expect(here, `t ${t}`).toBeLessThanOrEqual(1)
      if (here) moored += 0.25
    }
    expect(Math.abs(moored - TRIP_BOATS.length * LANDING_DWELL)).toBeLessThan(2)
  })

  it('stops at the landing for a while, then carries on round', () => {
    expect(FERRY_TIMES.departLanding - FERRY_TIMES.arriveLanding).toBeGreaterThanOrEqual(22)
    const p = pose()
    FERRY_TRIP.poseAt(FERRY_OFFSET + (FERRY_TIMES.arriveLanding + FERRY_TIMES.departLanding) / 2, p)
    expect(p.docked).toBe(1)
    expect(cell(p.x, p.z)).toBe('F7')
    YACHT_TRIP.poseAt(0, p)
  })
})

/* ------------------------------------------- the Pappanji countdown board --- */

type Quad = [number, number][]

/** Corners of an oriented box: centre, unit u axis, half-extents along u and v (v = u turned +90 deg). */
function boxCorners(x: number, z: number, cu: number, su: number, hu: number, hv: number): Quad {
  const out: Quad = []
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) out.push([x + cu * hu * a - su * hv * b, z + su * hu * a + cu * hv * b])
  return out
}

function overlaps(a: Quad, b: Quad): boolean {
  for (const q of [a, b]) {
    for (let i = 0; i < 4; i += 1) {
      const [x0, z0] = q[i]
      const [x1, z1] = q[(i + 1) % 4]
      const nx = z0 - z1
      const nz = x1 - x0
      const pa = a.map(([x, z]) => x * nx + z * nz)
      const pb = b.map(([x, z]) => x * nx + z * nz)
      if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false
    }
  }
  return true
}

/** Least distance between two convex quads (0 when they overlap). */
function quadGap(a: Quad, b: Quad): number {
  if (overlaps(a, b)) return 0
  let best = Infinity
  for (const [p, q] of [[a, b], [b, a]]) {
    for (const [x, z] of p) for (let i = 0; i < 4; i += 1) best = Math.min(best, distToPolyline(x, z, [q[i], q[(i + 1) % 4]]))
  }
  return best
}

describe('the Pappanji countdown board in the water off F7', () => {
  const [solid] = pappanjiBoardSolids()
  if (solid.kind !== 'box') throw new Error('the board is one box')
  const board = boxCorners(solid.x, solid.z, solid.cu, solid.su, solid.hu, solid.hv)
  const piles = [-POST_X, POST_X].map((px) => {
    const [x, z] = boardToWorld(px, POST_Z)
    return boxCorners(x, z, solid.cu, solid.su, POST_SIZE / 2, POST_SIZE / 2)
  })

  it('its box holds both piles', () => {
    for (const pile of piles) {
      for (const [x, z] of pile) {
        const u = (x - solid.x) * solid.cu + (z - solid.z) * solid.su
        const v = -(x - solid.x) * solid.su + (z - solid.z) * solid.cu
        expect(Math.abs(u)).toBeLessThanOrEqual(solid.hu)
        expect(Math.abs(v)).toBeLessThanOrEqual(solid.hv)
      }
    }
  })

  for (const boat of TRIP_BOATS) {
    it(`${boat.id}: her hull, full beam, keeps >= 1 m off the board and its piles all rotation`, () => {
      const p = pose()
      let worst = Infinity
      let at = 0
      for (let t = 0; t < ROTATION; t += 0.1) {
        boat.poseAt(t, p)
        if (Math.hypot(p.x - solid.x, p.z - solid.z) > boat.halfLength + solid.hu + 6) continue
        const hull = boxCorners(p.x, p.z, Math.cos(p.yaw), -Math.sin(p.yaw), boat.halfBeam, boat.halfLength)
        for (const q of [board, ...piles]) {
          const d = quadGap(hull, q)
          if (d < worst) {
            worst = d
            at = t
          }
        }
      }
      console.log(`${boat.id}: closest to the Pappanji board ${worst.toFixed(2)} m (t ${at.toFixed(1)})`)
      expect(worst, `${boat.id} at t ${at.toFixed(1)}`).toBeGreaterThanOrEqual(1)
    })
  }
})
