/**
 * THE BOATS — the invariants that must not rot, fast enough for every save.
 *
 * The long run lives in `verify-fleet.mjs` at the project root: twenty-one
 * simulated minutes per layout, which is right for a report and wrong for a
 * watch loop. What is here is the set of properties that, if they broke, would
 * put a hull on dry land, a roof through the Rainbow Bridge or a 26 m cruise
 * vessel in a 26 m channel — and that nothing else in the tree would notice.
 *
 * Every one of these is a statement about the WORLD, not about the code:
 *
 *   - three passenger classes seating 4, 6 and 8, because the client asked
 *     for exactly that and a capacity is not a label;
 *   - every channel-capable class clears the measured 1.97 m of headroom;
 *   - the cruise vessel does not, and is refused rather than warned about;
 *   - a seat is on the boat and under the canopy, and a fare's head is not
 *     through the roof;
 *   - two hulls that CROSS are reported as overlapping, which the obvious
 *     endpoint-only distance test gets silently wrong;
 *   - a short run of the composed layout leaves nothing dry, nothing stopped
 *     and nothing inside anything else.
 */

import { describe, expect, it } from 'vitest'

import {
  CHANNEL,
  OPEN_WATER,
  BOAT_LANES,
  LANE_HALF_WIDTH,
  CRUISE_LANE,
} from '../../src/world/marine/composition'
import { navigationClearance } from '../../src/world/marine/bridge/bridgeGeometry'
import {
  CRAFT_CLASSES,
  CRUISE,
  LAUNCHES,
  SEATED_HEAD,
  airDraftOf,
  closeQuarters,
  fitsUnder,
  followGapOf,
  minTurnRadius,
  roofTop,
  safePass,
} from '../../src/world/marine/boats/craft'
import {
  bulbOffsetsOf,
  lampsOf,
  seatOffsetsOf,
  seatsFilled,
  seatsOf,
  thwartsOf,
} from '../../src/world/marine/boats/boatModel'
import { jettyFleetBerths } from '../../src/world/marine/jetty/fleetBerths'
import {
  defaultWaterHeight,
  findCall,
  hullCorners,
  hullGap,
  pickCruiseLane,
  planFleet,
  prepareLanes,
  stepFleet,
} from '../../src/world/marine/boats/sailing'
import { berthRefusal, stepRefusal, type Berth } from '../../src/world/marine/boats/berth'

/**
 * The headroom the fleet is SIZED against: water surface to the lowest
 * lighting strip over the channel, which hangs below the deck soffit. The
 * bridge's own `navigationClearance()` is the more generous figure since the
 * strip moved outboard, and the fleet is required to clear both — checking
 * only the generous one is how a hard-won margin gets spent by a module that
 * has no idea it is spending it.
 */
const MEASURED_CLEARANCE = 1.97

function inPolygon(x: number, z: number, polygon: readonly (readonly [number, number])[]) {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i]
    const [xj, zj] = polygon[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

const wet = (x: number, z: number) => inPolygon(x, z, OPEN_WATER) || inPolygon(x, z, CHANNEL)

describe('the fleet is tourist craft in three passenger classes', () => {
  it('seats 4, 6 and 8, two to a thwart', () => {
    expect(LAUNCHES.map((craft) => craft.seats)).toEqual([4, 6, 8])
    for (const craft of LAUNCHES) {
      expect(thwartsOf(craft)).toHaveLength(craft.seats / 2)
      expect(seatOffsetsOf(craft)).toHaveLength(craft.seats)
    }
  })

  it('sizes the hull to the capacity rather than labelling it', () => {
    // 1.7 m of thwart pitch, 2.2 m forward of the first and 2.3 m abaft the
    // last. A class that stops obeying this has had its length picked by eye.
    for (const craft of LAUNCHES) {
      const rows = craft.seats / 2
      expect(craft.length).toBeCloseTo(1.7 * (rows - 1) + 4.5, 1)
    }
    // And they are ordered, so "the big one" is always the last.
    for (let i = 1; i < LAUNCHES.length; i++) {
      expect(LAUNCHES[i].length).toBeGreaterThan(LAUNCHES[i - 1].length)
      expect(LAUNCHES[i].beam).toBeGreaterThan(LAUNCHES[i - 1].beam)
    }
  })

  it('gives the cruise vessel her own seating and lamps, not a row of thwarts', () => {
    // `seatOffsetsOf` would lay her 48 covers out as a 28 m row of thwarts on
    // a 26 m hull -- nonsense, silently. The dispatchers are what callers use.
    expect(seatsOf(CRUISE)).not.toEqual(seatOffsetsOf(CRUISE))
    expect(lampsOf(CRUISE)).not.toEqual(bulbOffsetsOf(CRUISE))
    expect(seatsOf(LAUNCHES[1])).toEqual(seatOffsetsOf(LAUNCHES[1]))
    for (const [, , z] of seatsOf(CRUISE)) {
      expect(Math.abs(z)).toBeLessThan(CRUISE.length / 2)
    }
  })

  it('puts every seat inside the hull and under the canopy', () => {
    for (const craft of CRAFT_CLASSES) {
      for (const [x, y, z] of seatsOf(craft)) {
        expect(Math.abs(z)).toBeLessThan(craft.length / 2)
        expect(Math.abs(x)).toBeLessThan(craft.beam / 2)
        expect(y).toBeGreaterThan(0)
      }
    }
    // A seated fare's head must not be through the canopy. 11.7 cm on the
    // launches: a tall passenger ducks, which is true of the real boats.
    for (const craft of LAUNCHES) {
      expect(SEATED_HEAD).toBeLessThan(craft.canopy)
      expect(craft.canopy - SEATED_HEAD).toBeGreaterThan(0.1)
    }
  })

  it('hangs its lamps on the canopy and nowhere else', () => {
    for (const craft of LAUNCHES) {
      const bulbs = bulbOffsetsOf(craft)
      // Generous on purpose: this world's most repeated complaint is that it
      // reads as black at night.
      expect(bulbs.length).toBeGreaterThanOrEqual(8)
      for (const [x, y, z] of bulbs) {
        expect(Math.abs(x)).toBeLessThanOrEqual(craft.roofHalfWidth)
        expect(Math.abs(z)).toBeLessThanOrEqual(craft.length / 2)
        // Never ABOVE the roof: a lamp on top of the canopy is air draft.
        expect(y).toBeLessThanOrEqual(roofTop(craft))
      }
    }
  })

  it('never seats more fares than it has seats', () => {
    for (const craft of LAUNCHES) {
      expect(seatsFilled(999, craft.seats)).toBe(craft.seats)
      expect(seatsFilled(-3, craft.seats)).toBe(0)
    }
  })
})

describe('air draft, the hard constraint', () => {
  it('clears the measured 1.97 m on every channel-capable class', () => {
    for (const craft of LAUNCHES) {
      expect(craft.channelCapable).toBe(true)
      expect(airDraftOf(craft)).toBeLessThan(MEASURED_CLEARANCE)
      expect(fitsUnder(craft, MEASURED_CLEARANCE)).toBe(true)
      expect(fitsUnder(craft, navigationClearance())).toBe(true)
    }
  })

  it('leaves a real margin, not a rounding error', () => {
    // 5 cm is the smallest margin anyone has argued for on this bridge; below
    // that the swell's own 20 cm peak eats it in one crest.
    for (const craft of LAUNCHES) {
      expect(MEASURED_CLEARANCE - airDraftOf(craft)).toBeGreaterThan(0.05)
    }
  })

  it('refuses the cruise vessel the channel outright', () => {
    expect(CRUISE.channelCapable).toBe(false)
    expect(airDraftOf(CRUISE)).toBeGreaterThan(5)
    expect(fitsUnder(CRUISE, MEASURED_CLEARANCE)).toBe(false)
    // Even given headroom she would fit under, she is still refused: a 26 m
    // ship in a 26 m channel cannot turn, pass or be stopped in the room.
    expect(fitsUnder(CRUISE, 50)).toBe(false)
  })

  it('grows with the hull, so a bigger class cannot be assumed to fit', () => {
    for (let i = 1; i < LAUNCHES.length; i++) {
      expect(airDraftOf(LAUNCHES[i])).toBeGreaterThan(airDraftOf(LAUNCHES[i - 1]))
    }
  })
})

describe('pairwise traffic rules scale with the pair, not the fleet', () => {
  it('asks a bigger craft for more room', () => {
    expect(followGapOf(CRUISE)).toBeGreaterThan(followGapOf(LAUNCHES[2]) * 2)
    expect(safePass(CRUISE, LAUNCHES[0])).toBeGreaterThan(
      safePass(LAUNCHES[0], LAUNCHES[0]),
    )
    expect(closeQuarters(CRUISE, LAUNCHES[0])).toBeGreaterThan(
      (CRUISE.length + LAUNCHES[0].length) * 0.5,
    )
  })

  it('needs more water to turn the bigger she gets', () => {
    for (let i = 1; i < LAUNCHES.length; i++) {
      expect(minTurnRadius(LAUNCHES[i])).toBeGreaterThan(minTurnRadius(LAUNCHES[i - 1]))
    }
    expect(minTurnRadius(CRUISE)).toBeGreaterThan(minTurnRadius(LAUNCHES[2]))
  })
})

describe('hull geometry', () => {
  const pose = (x: number, z: number, heading: number, craft = LAUNCHES[1]) => ({
    index: 0,
    lane: 0,
    x,
    z,
    y: 0,
    heading,
    pitch: 0,
    roll: 0,
    speed: 0,
    progress: 0,
    offset: 0,
    crossTrack: 0,
    cruise: 2,
    passengers: craft.seats,
    tint: 0,
    craft,
    dwell: 0,
    lastCall: -1,
    berth: null,
  })

  it('puts the corners a half-length and a half-beam from the centre', () => {
    const out: number[] = []
    const craft = LAUNCHES[1]
    hullCorners(pose(0, 0, 0), out)
    expect(out).toHaveLength(8)
    for (let k = 0; k < 4; k++) {
      expect(Math.abs(out[k * 2])).toBeCloseTo(craft.beam / 2, 6)
      expect(Math.abs(out[k * 2 + 1])).toBeCloseTo(craft.length / 2, 6)
    }
  })

  it('reports two hulls lying side by side as clear', () => {
    const gap = hullGap(pose(0, 0, 0), pose(6, 0, 0))
    expect(gap).toBeCloseTo(6 - LAUNCHES[1].beam, 6)
  })

  /*
   * THE ONE THAT MATTERS. Two hulls crossing in an X have every endpoint well
   * clear of the other's centreline, so a distance built only from
   * endpoint-to-segment tests reports a comfortable gap for a pair that are
   * physically through each other. That is the worst possible failure for a
   * check whose whole job is to catch it, and it is the obvious way to write
   * the function.
   */
  it('reports two hulls crossing at right angles as overlapping', () => {
    const gap = hullGap(pose(0, 0, 0), pose(0, 0, Math.PI / 2))
    expect(gap).toBeLessThan(0)
  })

  it('reports a launch lying across the cruise vessel as overlapping', () => {
    expect(hullGap(pose(0, 0, 0, CRUISE), pose(0, 8, Math.PI / 2, LAUNCHES[0]))).toBeLessThan(0)
  })
})

describe('the berth contract', () => {
  const berth: Berth = {
    key: 'test',
    x: 0,
    z: 0,
    heading: 0,
    side: 'port',
    deckY: 0.75,
    length: 8,
    clearWater: 4,
    standOff: 3,
    dwell: 20,
  }

  it('refuses a craft too long or too wide for the berth', () => {
    expect(berthRefusal(LAUNCHES[0], berth)).toBeNull()
    expect(berthRefusal(LAUNCHES[2], berth)).toMatch(/alongside/)
    expect(berthRefusal(CRUISE, berth)).not.toBeNull()
  })

  it('refuses a stand-off that would put the hull through the deck face', () => {
    expect(berthRefusal(LAUNCHES[0], { ...berth, standOff: 0.5 })).toMatch(/deck face/)
  })

  it('says when the step aboard is a climb rather than a step', () => {
    // Water at 0.06, a 0.56 m freeboard: a gunwale at 0.62.
    expect(stepRefusal(LAUNCHES[0], berth, 0.06)).toBeNull()
    expect(stepRefusal(LAUNCHES[0], { ...berth, deckY: 2.2 }, 0.06)).toMatch(/climb/)
    expect(stepRefusal(LAUNCHES[0], { ...berth, deckY: -1 }, 0.06)).toMatch(/BELOW/)
  })
})

describe('lane assignment', () => {
  const prepared = prepareLanes(BOAT_LANES)

  it('never puts the cruise vessel on a restricted lane', () => {
    const halves = [9, 13, 13]
    // Every lane restricted: she has nowhere to go and must say so, not pick
    // the least bad one.
    expect(
      pickCruiseLane(prepared.lanes, halves, [1.97, 1.97, 1.97]),
    ).toBe(-1)
    // Lane 0 is the channel. Whatever she gets, it is not that.
    const chosen = pickCruiseLane(prepared.lanes, halves, [1.97, Infinity, Infinity])
    expect(chosen).not.toBe(0)
    expect(chosen).toBeGreaterThanOrEqual(0)
  })

  it('picks the lane with sea room, not the widest one', () => {
    // Lanes 0 and 1 pass 29.5 m apart and she is 26 m long, so lane 1 cannot
    // hold her however wide it is drawn. This is the regression: the first
    // version took the widest lane, and `resolveLanes` then DROPPED a lane to
    // keep the circuits apart -- a third of the traffic gone, silently.
    const chosen = pickCruiseLane(prepared.lanes, [9, 13, 13], [1.97, Infinity, Infinity])
    expect(chosen).toBe(2)
  })
})

describe('the composed layout, run for two simulated minutes', () => {
  /*
   * Short on purpose. `verify-fleet.mjs` runs twenty-one minutes and reports
   * the numbers; this is the tripwire that catches a change which breaks the
   * water on the first lap, and it has to be quick enough to run on a save.
   */
  const built = planFleet({
    routes: BOAT_LANES,
    // Imported, not pinned: a hand-copied list here went NaN the moment the
    // jetty loop and the cruise circuit were added to BOAT_LANES.
    laneHalfWidth: LANE_HALF_WIDTH,
    /*
     * SELF-SIZING. A literal three-entry list here left lanes 3 and 4 with an
     * `undefined` headroom the moment the jetty loop and the cruise circuit
     * were added, which pushed the cruise onto a lane her 38 m turn cannot
     * hold and put 198 hull corners on dry land. Only lane 0 runs under the
     * bridge; every other lane is open sky, and that stays true however many
     * are appended. `Boats.tsx` does not take a list at all -- it measures
     * which lanes pass an obstruction -- so this is the only copy.
     */
    routeClearance: BOAT_LANES.map((_, i) => (i === 0 ? MEASURED_CLEARANCE : Infinity)),
    launches: 14,
    /*
     * The cruise MUST be named, not auto-picked. Left to choose, she took lane
     * 3 -- the jetty loop, whose turns are 12 m because the water west of the
     * pier is a pocket -- and she turns in 38 m at cruise. Her hull swung
     * outside the corridor and grounded: 198 corners on dry land. The scene
     * passes composition's CRUISE_LANE for the same reason.
     */
    cruiseLane: CRUISE_LANE,
    seed: 20261231,
  })

  const fleet = built.fleet

  it('puts a mixed fleet on the water, cruise vessel included', () => {
    expect(fleet.boats.length).toBeGreaterThanOrEqual(15)
    const ids = new Set(fleet.boats.map((boat) => boat.craft.id))
    for (const craft of LAUNCHES) expect(ids.has(craft.id)).toBe(true)
    expect(ids.has(CRUISE.id)).toBe(true)
  })

  it('fills its boats: a tour boat with two fares aboard reads as unwanted', () => {
    for (const boat of fleet.boats) {
      expect(boat.passengers).toBeGreaterThanOrEqual(boat.craft.seats - 1)
      expect(boat.passengers).toBeLessThanOrEqual(boat.craft.seats)
    }
  })

  it('keeps every hull wet, apart and moving', () => {
    const corners: number[] = []
    let dry = 0
    let overlaps = 0
    let worstStall = 0
    const stopped = fleet.boats.map(() => 0)
    const step = 1 / 60

    for (let i = 0; i < 120 * 60; i++) {
      stepFleet(fleet, step, defaultWaterHeight)
      for (let b = 0; b < fleet.boats.length; b++) {
        const boat = fleet.boats[b]
        // A boat lying at a berth is stopped on purpose and is not a stall.
        if (boat.speed < 0.05 && boat.dwell <= 0) {
          stopped[b] += step
          worstStall = Math.max(worstStall, stopped[b])
        } else {
          stopped[b] = 0
        }
      }
      if (i % 12 !== 0) continue
      for (let b = 0; b < fleet.boats.length; b++) {
        hullCorners(fleet.boats[b], corners)
        for (let k = 0; k < 4; k++) {
          if (!wet(corners[k * 2], corners[k * 2 + 1])) dry++
        }
        for (let o = b + 1; o < fleet.boats.length; o++) {
          if (hullGap(fleet.boats[b], fleet.boats[o]) < 0) overlaps++
        }
      }
    }

    expect(dry).toBe(0)
    expect(overlaps).toBe(0)
    expect(worstStall).toBeLessThan(30)
  })

  it('keeps the cruise vessel out of the channel', () => {
    const cruise = fleet.boats.find((boat) => boat.craft.id === CRUISE.id)
    expect(cruise).toBeDefined()
    const corners: number[] = []
    for (let i = 0; i < 120 * 60; i++) {
      stepFleet(fleet, 1 / 60, defaultWaterHeight)
      if (i % 12 !== 0 || !cruise) continue
      hullCorners(cruise, corners)
      for (let k = 0; k < 4; k++) {
        expect(inPolygon(corners[k * 2], corners[k * 2 + 1], CHANNEL)).toBe(false)
      }
    }
  })
})

describe('calling at the jetty', () => {
  /*
   * THE LANE IS A PROPOSAL, not yet in the composition — the coordinator owns
   * `composition.ts` and will land it. It is pinned here because the geometry
   * is derived from the pier's published berth and from this module's own
   * movement model, and neither end would notice if the other moved.
   *
   * WHEN IT LANDS: delete the literal and read the lane out of `BOAT_LANES`.
   * The pier's own suite has the mirror of this test (`reports honestly that
   * no lane calls here yet`), which is pinned to fail the moment a lane comes
   * within 150 m — that failure is the handshake, not a regression.
   */
  const JETTY_LOOP_HALF = 7
  const JETTY_LOOP: readonly (readonly [number, number])[] = [
    [84, 58.4],
    [200, 58.4],
    [202.5, 59.1],
    [204.3, 60.9],
    [205, 63.4],
    [204.3, 65.9],
    [202.5, 67.7],
    [200, 68.4],
    [84, 68.4],
    [81.5, 67.7],
    [79.7, 65.9],
    [79, 63.4],
    [79.7, 60.9],
    [81.5, 59.1],
    [84, 58.4],
  ]

  const berths = jettyFleetBerths()

  it('finds the pontoon from the proposed loop, within a hull length', () => {
    const [lane] = prepareLanes([JETTY_LOOP]).lanes
    const { call, note } = findCall(lane, JETTY_LOOP_HALF, berths, LAUNCHES[2])
    expect(call, note ?? 'no call').not.toBeNull()
    expect(call?.berth.key).toBe('jetty-pontoon-south')
    // ACCEPTABLE_SET is 9 m; this lane was derived from the berth, so if it
    // has drifted even a metre the derivation has been broken, not loosened.
    expect(call?.set).toBeLessThan(1)
  })

  it('actually stops boats alongside, and lets them go again', () => {
    const built = planFleet({
      routes: [...BOAT_LANES, JETTY_LOOP],
      laneHalfWidth: [9, 13, 13, JETTY_LOOP_HALF],
      routeClearance: [MEASURED_CLEARANCE, Infinity, Infinity, Infinity],
      launches: 14,
      seed: 20261231,
      berths,
    })
    const fleet = built.fleet
    const onLoop = fleet.boats.filter((boat) => boat.lane === 3)
    expect(onLoop.length).toBeGreaterThan(0)

    let alongside = 0
    const called = new Set<number>()
    for (let i = 0; i < 300 * 60; i++) {
      stepFleet(fleet, 1 / 60, defaultWaterHeight)
      for (const boat of onLoop) {
        if (boat.dwell > 0) {
          alongside++
          called.add(boat.index)
          expect(boat.berth?.key).toBe('jetty-pontoon-south')
        }
      }
    }
    // Stopped alongside at some point, and NOT stuck there: five minutes of
    // traffic over a 26 s dwell should see several visits and every boat under
    // way again afterwards.
    expect(alongside).toBeGreaterThan(0)
    expect(called.size).toBeGreaterThan(0)
    for (const boat of onLoop) expect(boat.dwell).toBeLessThanOrEqual(berths[0].dwell)
  })

  it('cannot serve the inner basin, and that is a fact about the basin', () => {
    /*
     * `jetty-pontoon-north` is 8 m of water closed at the shore end: a boat
     * noses in and BACKS OUT. Every lane in this module is a one-way circuit
     * driven by pure pursuit — there is no astern and no standing turn — so
     * this berth cannot be served however the lane is drawn. Pinned so that
     * nobody spends an afternoon trying.
     */
    const north = berths.find((berth) => berth.key === 'jetty-pontoon-north')
    expect(north).toBeDefined()
    if (!north) return
    // It refuses nothing on size — a 4-seater fits — so the refusal is not
    // something `berthRefusal` can express, which is why it is written down.
    expect(berthRefusal(LAUNCHES[0], north)).toBeNull()
    // Turning inside it is the thing that cannot happen: 3 m of clear water
    // against a 6.2 m hull. There is not room to swing her end for end at any
    // speed, so the only way out is astern, and nothing here goes astern.
    expect(north.clearWater).toBeLessThan(LAUNCHES[0].length)
  })
})
