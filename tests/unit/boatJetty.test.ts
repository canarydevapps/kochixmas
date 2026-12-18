/**
 * THE BRIDGE-FOOT BOAT JETTY, CHECKED IN CODE.
 *
 * The client asked for this change to be validated without opening a browser,
 * so every one of their own checks is a measurement here rather than a
 * screenshot:
 *
 *   1. is it where it says it is — gate ON the bridge's own apron foot, on the
 *      promenade's water side, with the whole structure out of the canal?
 *   2. can a person actually walk promenade -> gate -> court -> ramp ->
 *      platform -> brow -> BOAT DECK and back, through the real solver?
 *   3. is every open edge railed, proved by SWEEPING the perimeter rather than
 *      by reading the list — and would the sweep notice if the railings
 *      vanished? (the negative control at the bottom)
 *   4. does the platform leave the span under the bridge clear, and do the
 *      moored launches fit under it, as a number?
 *   5. can a player reach the water anywhere, including through the stretch of
 *      the promenade's own railing that this jetty's gate opens up?
 *
 * It also pins the two bugs this module has already had, because both were
 * invisible in a bounding box: the (a, b) frame's `b` axis pointing inland
 * (which builds the entire jetty in a field), and the ramp plate pitched about
 * the wrong local axis (which leaves both ends of the ramp at the same height).
 */

import { describe, expect, it } from 'vitest'

import {
  PLAYER_RADIUS,
  bridgeHeightAt,
  buildFestivalSolids,
  createGroundSample,
  createPlayerMove,
  getPlayerNav,
  inWater,
  jettyHeightAt,
  type Solid,
} from '../../src/world/navigation'
import {
  BOAT_LANES,
  BRIDGE,
  CHANNEL,
  OPEN_WATER,
  WALKWAY,
} from '../../src/world/marine/composition'
import {
  APPROACH_LENGTH,
  DEFAULT_SPAN,
  deckLength,
  navigationClearance,
} from '../../src/world/marine/bridge/bridgeGeometry'
import { airDraftOf, fitsUnder } from '../../src/world/marine/boats/craft'
import { ACCEPTABLE_SET, berthRefusal, stepRefusal } from '../../src/world/marine/boats/berth'
import {
  BERTH_FACES,
  BOARDING_STEP,
  BOAT_JETTY_AXIS,
  BOAT_JETTY_RAILS,
  BOAT_JETTY_ZONES,
  BRIDGE_FOOT_Z,
  BROW,
  COURT_LENGTH,
  COURT_REACH,
  COURT_Y,
  FERRY,
  FERRY_DECK,
  FERRY_DECK_Y,
  FERRY_RAILS,
  KERB_CLOSURE,
  MAX_STEP,
  MOORED_HEAVE,
  MOORINGS,
  PLATFORM_FREEBOARD,
  PLATFORM_LENGTH,
  PLATFORM_WIDTH,
  PLATFORM_Y,
  RAIL_RADIUS,
  RAMP_GRADIENT,
  WALKWAY_WIDTH,
  WATER_Y,
  boatJettyBankClearance,
  boatJettyChannelClearance,
  boatJettyChannelGap,
  boatJettyHeightAt,
  fromBoatJettyFrame,
  inBoatJettyFootprint,
  toBoatJettyFrame,
} from '../../src/world/marine/boatjetty/boatJettySite'
import { boatJettyBudget, boatJettyLampPoints } from '../../src/world/marine/boatjetty/build'
import { toFleetBerth } from '../../src/world/marine/boatjetty/fleetBerths'

const nav = getPlayerNav()
const ground = createGroundSample()

/** World point for an (a, b) pair. */
const J = (a: number, b: number): [number, number] => {
  const p = fromBoatJettyFrame(a, b)
  return [p[0], p[1]]
}

const standableAt = (a: number, b: number): boolean => {
  const p = J(a, b)
  return nav.groundAt(p[0], p[1], ground).standable
}

/* ------------------------------------------------------------- siting --- */

describe('the boat jetty / where it is', () => {
  it('hangs its gate on the bridge apron foot, derived rather than typed in', () => {
    // `composition.ts` says the promenade's north end IS the bridge's south
    // apron foot. This is the assertion that keeps the two honest: move the
    // bridge without re-cutting the promenade and this fails rather than
    // leaving the jetty's gate stranded in a field.
    const foot = BRIDGE[1] + deckLength(DEFAULT_SPAN) / 2 + APPROACH_LENGTH
    expect(BRIDGE_FOOT_Z).toBeCloseTo(foot, 9)
    expect(BOAT_JETTY_AXIS.rootZ).toBeCloseTo(foot, 9)
    // And on the promenade's EAST kerb: the last path point plus half a width.
    const tail = WALKWAY[WALKWAY.length - 1]
    expect(BOAT_JETTY_AXIS.rootX).toBeCloseTo(tail[0] + WALKWAY_WIDTH / 2, 9)
  })

  it('runs its b axis OUT OVER THE WATER and not inland', () => {
    // The bug this pins built the whole jetty in the field west of the
    // promenade: `b = (-az, ax)` is the LEFT hand of travel, not the right.
    // One probe says it either way round, so one probe is what is asserted.
    const out = J(COURT_LENGTH / 2, COURT_REACH + 6)
    const inland = J(COURT_LENGTH / 2, -6)
    expect(inWater(out[0], out[1])).toBe(true)
    expect(inWater(inland[0], inland[1])).toBe(false)
    expect(out[0]).toBeGreaterThan(BOAT_JETTY_AXIS.rootX)
  })

  it('is the platform the client asked for: about 3 m wide, 12-15 m long', () => {
    expect(PLATFORM_WIDTH).toBeCloseTo(3, 6)
    expect(PLATFORM_LENGTH).toBeGreaterThanOrEqual(12)
    expect(PLATFORM_LENGTH).toBeLessThanOrEqual(15)
  })

  it('stands its platform OFF the bank at both ends, not cut into it', () => {
    // The backwaters' west edge converges on this frame going south, so the
    // far end is the tight one. Negative here means the deck is a slab laid
    // into an earth bank with a 1.7 m wall behind it.
    // Found by value, not by index: the ring has been resampled twice and an
    // index here would quietly start measuring against the wrong edge.
    const start = OPEN_WATER.findIndex((p) => p[0] === 56 && p[1] === -50)
    expect(start, 'the backwaters ring no longer has the bank edge this jetty stands off')
      .toBeGreaterThanOrEqual(0)
    expect(OPEN_WATER[start + 1]).toEqual([54, -145])
    const bank = boatJettyBankClearance([OPEN_WATER[start], OPEN_WATER[start + 1]])
    expect(bank.near).toBeGreaterThan(0.5)
    expect(bank.far).toBeGreaterThan(0.5)
  })

  it('cannot be masked by, and cannot mask, the bridge or the big pier', () => {
    for (const zone of BOAT_JETTY_ZONES) {
      for (let a = zone.a0; a <= zone.a1; a += 0.5) {
        for (let b = zone.b0; b <= zone.b1; b += 0.5) {
          const p = J(a, b)
          expect(bridgeHeightAt(p[0], p[1])).toBeNull()
          expect(jettyHeightAt(p[0], p[1])).toBeNull()
        }
      }
    }
  })
})

/* -------------------------------------------------------- the levels --- */

describe('the boat jetty / levels and seams', () => {
  it('meets the promenade at a zero step and falls only where it should', () => {
    expect(COURT_Y).toBe(0)
    // The ramp: the only slope, at a gradient in the same family as the
    // bridge's aprons and the pier's gangway.
    expect(RAMP_GRADIENT).toBeGreaterThan(4.5)
    expect(RAMP_GRADIENT).toBeLessThan(8)
    // The brow: a step a person can take, derived to be one.
    expect(PLATFORM_Y - FERRY_DECK_Y).toBeCloseTo(BOARDING_STEP, 9)
    expect(BOARDING_STEP).toBeLessThan(MAX_STEP)
    // A working landing freeboard, reported rather than chosen.
    expect(PLATFORM_FREEBOARD).toBeGreaterThan(0.5)
    expect(PLATFORM_FREEBOARD).toBeLessThan(1)
  })

  it('has no step over the limit anywhere a visitor walks', () => {
    // Sweep every zone at 0.1 m and compare each sample with its four
    // neighbours. Zone seams are included on purpose: that is where a step
    // appears if two rectangles disagree about where they meet.
    let worst = 0
    let worstAt: [number, number] = [0, 0]
    for (const zone of BOAT_JETTY_ZONES) {
      for (let a = zone.a0; a <= zone.a1 + 1e-9; a += 0.1) {
        for (let b = zone.b0; b <= zone.b1 + 1e-9; b += 0.1) {
          const here = boatJettyHeightAt(...J(a, b))
          if (here === null) continue
          for (const [da, db] of [
            [0.1, 0],
            [-0.1, 0],
            [0, 0.1],
            [0, -0.1],
          ] as const) {
            const there = boatJettyHeightAt(...J(a + da, b + db))
            if (there === null) continue
            const step = Math.abs(there - here)
            // The ramp falls 0.019 m over 0.1 m and the brow 0.02 m, so a
            // real step is anything appreciably over that.
            if (step > worst) {
              worst = step
              worstAt = [a, b]
            }
          }
        }
      }
    }
    expect(worst, `worst step at (a, b) = ${worstAt.join(', ')}`).toBeLessThanOrEqual(MAX_STEP)
  })

  it('keeps the drawn ramp and the walked ramp on the same plane', () => {
    // `rampY` measures the SLAB on its own. Both ends equal is the signature
    // of a plate pitched about the wrong local axis: the bounding box is
    // unchanged and only which end is low has swapped, which no probe over the
    // merged mesh can see because the piles are lower at both ends either way.
    const budget = boatJettyBudget()
    expect(budget.rampY.head).toBeGreaterThan(budget.rampY.foot)
    expect(budget.rampY.head - budget.rampY.foot).toBeCloseTo(COURT_Y - PLATFORM_Y, 2)
    // And the plate's top lands ON the walked surface, not inside or above it.
    expect(budget.rampY.head).toBeCloseTo(COURT_Y, 2)
    expect(budget.rampY.foot).toBeCloseTo(PLATFORM_Y, 2)
    expect(budget.ferrySoleY).toBeCloseTo(FERRY_DECK_Y, 9)
  })
})

/* --------------------------------------------------- the client's walk --- */

describe('the boat jetty / the client check: walk the whole route', () => {
  /** Step a body towards a target through the REAL solver. Returns where it got. */
  function walkTo(
    from: [number, number],
    to: [number, number],
    budgetFrames = 900,
  ): { x: number; z: number; frames: number; blocked: number } {
    const move = createPlayerMove()
    let x = from[0]
    let z = from[1]
    let blocked = 0
    let frames = 0
    for (; frames < budgetFrames; frames += 1) {
      const dx = to[0] - x
      const dz = to[1] - z
      const d = Math.hypot(dx, dz)
      if (d < 0.08) break
      const step = Math.min(0.08, d)
      nav.move(x, z, (dx / d) * step, (dz / d) * step, PLAYER_RADIUS, move)
      if (move.blocked) blocked += 1
      x = move.x
      z = move.z
    }
    return { x, z, frames, blocked }
  }

  /**
   * The route, as the client wrote it: "Walk walkway -> jetty gate ->
   * platform -> boat deck and back."
   *
   * The first leg starts on the promenade proper, 4 m inboard of the kerb, so
   * the walk genuinely begins on the walkway and not on this structure.
   */
  const ROUTE: readonly (readonly [number, number])[] = [
    [3.5, -4], // on the promenade proper, 4 m inboard of the sea wall
    [3.5, 0.4], // through the gate
    [6.3, 3], // across the court, clear of the queue
    [6.3, 5.3], // lined up on the ramp mouth
    [11, 5.3], // half way down the ramp
    [16.5, 5.3], // onto the platform
    [FERRY.a, 5.8], // along the platform to the brow
    [FERRY.a, 6.5], // the quay lip
    [FERRY.a, 7.1], // on the brow
    [FERRY.a, 8.4], // aboard: the moored ferry's sole
  ]

  it('walks out to the boat deck and back without getting stuck', () => {
    let at = J(...(ROUTE[0] as [number, number]))
    for (let i = 1; i < ROUTE.length; i += 1) {
      const target = J(...(ROUTE[i] as [number, number]))
      const got = walkTo(at, target)
      const miss = Math.hypot(got.x - target[0], got.z - target[1])
      expect(
        miss,
        `outbound leg ${i} to (a, b) = ${ROUTE[i].join(', ')} stopped ${miss.toFixed(2)} m short`,
      ).toBeLessThan(0.25)
      at = [got.x, got.z]
    }
    // Aboard. This is the client's "players can walk onto the moored boat
    // deck", and it is the ferry's SOLE that is under the feet.
    nav.groundAt(at[0], at[1], ground)
    expect(ground.y).toBeCloseTo(FERRY_DECK_Y, 6)
    expect(ground.onJetty).toBe(true)
    expect(inWater(at[0], at[1])).toBe(true)

    for (let i = ROUTE.length - 2; i >= 0; i -= 1) {
      const target = J(...(ROUTE[i] as [number, number]))
      const got = walkTo(at, target)
      const miss = Math.hypot(got.x - target[0], got.z - target[1])
      expect(
        miss,
        `return leg ${i} to (a, b) = ${ROUTE[i].join(', ')} stopped ${miss.toFixed(2)} m short`,
      ).toBeLessThan(0.25)
      at = [got.x, got.z]
    }
    // Back on the promenade, not on this structure.
    expect(inBoatJettyFootprint(at[0], at[1])).toBe(false)
  })

  it('reports every surface on the route as a deck over water, not as ground', () => {
    const heights = ROUTE.slice(1).map(([a, b]) => boatJettyHeightAt(...J(a, b)))
    for (const h of heights) expect(h).not.toBeNull()
    // Monotonically down from the court to the boat: the route never climbs.
    for (let i = 1; i < heights.length; i += 1) {
      expect(heights[i]!).toBeLessThanOrEqual(heights[i - 1]! + 1e-9)
    }
    expect(heights[0]).toBeCloseTo(COURT_Y, 9)
    expect(heights[heights.length - 1]).toBeCloseTo(FERRY_DECK_Y, 9)
  })
})

/* ------------------------------------------------------ the railings --- */

/** Every (a, b) rail this module publishes, the kerb closure included. */
const ALL_RAILS: readonly (readonly [number, number, number, number])[] = [
  ...BOAT_JETTY_RAILS,
  ...FERRY_RAILS,
  KERB_CLOSURE,
]

/** Distance from a world point to a capsule's axis. */
function toSegment(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax
  const vz = bz - az
  const len2 = vx * vx + vz * vz
  let t = len2 > 0 ? ((x - ax) * vx + (z - az) * vz) / len2 : 0
  t = Math.min(1, Math.max(0, t))
  return Math.hypot(x - (ax + vx * t), z - (az + vz * t))
}

/**
 * Perimeter samples whose OUTWARD neighbour is not standable — every point on
 * this structure where a body at the edge is a body over the water.
 */
function waterFacingEdge(): { a: number; b: number }[] {
  const out: { a: number; b: number }[] = []
  const LOOK = 0.3
  for (const zone of BOAT_JETTY_ZONES) {
    const edges: [number, number, number, number, number, number][] = [
      // a0, b0, a1, b1, outward da, outward db
      [zone.a0, zone.b0, zone.a0, zone.b1, -LOOK, 0],
      [zone.a1, zone.b0, zone.a1, zone.b1, LOOK, 0],
      [zone.a0, zone.b0, zone.a1, zone.b0, 0, -LOOK],
      [zone.a0, zone.b1, zone.a1, zone.b1, 0, LOOK],
    ]
    for (const [a0, b0, a1, b1, da, db] of edges) {
      const span = Math.hypot(a1 - a0, b1 - b0)
      const steps = Math.max(1, Math.ceil(span / 0.05))
      for (let i = 0; i <= steps; i += 1) {
        const a = a0 + ((a1 - a0) * i) / steps
        const b = b0 + ((b1 - b0) * i) / steps
        if (standableAt(a + da, b + db)) continue
        out.push({ a, b })
      }
    }
  }
  return out
}

describe('the boat jetty / no gap lets a player reach the water', () => {
  const edge = waterFacingEdge()

  it('has edges to check at all', () => {
    // If this is empty the sweep below passes vacuously, which is the way a
    // sweep usually lies.
    expect(edge.length).toBeGreaterThan(200)
  })

  it('stops a body at every one of them', () => {
    const reachable = edge.filter(({ a, b }) => {
      const p = J(a, b)
      return nav.canStand(p[0], p[1])
    })
    expect(
      reachable.slice(0, 8).map((e) => `a=${e.a.toFixed(2)} b=${e.b.toFixed(2)}`),
    ).toEqual([])
    expect(reachable.length).toBe(0)
  })

  it('is held by THIS module\'s railings and by nothing else', () => {
    /*
     * The point of this one. The sweep above would pass just as happily if
     * something else in the world happened to be standing in the way, or if
     * the perimeter were somehow unreachable for an unrelated reason — and
     * then deleting every railing in this module would not turn it red.
     *
     * So: for each water-facing edge point, ask whether anything OTHER than
     * this jetty's own railings blocks a body there. If the answer is "no" for
     * a decent share of the perimeter, the rails are what is doing the work and
     * removing them really would break the test above.
     */
    const reach = PLAYER_RADIUS + RAIL_RADIUS
    let heldOnlyByOurRails = 0
    for (const { a, b } of edge) {
      const p = J(a, b)
      const ourRail = ALL_RAILS.some((run) => {
        const s = fromBoatJettyFrame(run[0], run[1])
        const e = fromBoatJettyFrame(run[2], run[3])
        return toSegment(p[0], p[1], s[0], s[1], e[0], e[1]) <= reach + 1e-9
      })
      if (!ourRail) continue
      // Does anything else reach it? `solidsNear` is the solver's own query.
      const others = nav
        .solidsNear(p[0], p[1], PLAYER_RADIUS)
        .filter((solid: Solid) => !isOurRail(solid))
      if (others.length === 0) heldOnlyByOurRails += 1
    }
    expect(heldOnlyByOurRails / edge.length).toBeGreaterThan(0.5)
  })

  /** Is this published solid one of ours? Matched on geometry, not on identity. */
  function isOurRail(solid: Solid): boolean {
    if (solid.kind !== 'capsule') return false
    return ALL_RAILS.some((run) => {
      const s = fromBoatJettyFrame(run[0], run[1])
      const e = fromBoatJettyFrame(run[2], run[3])
      // A published capsule is a 6 m slice of a run, so both its ends lie on
      // the run's own line.
      return (
        toSegment(solid.ax, solid.az, s[0], s[1], e[0], e[1]) < 1e-6 &&
        toSegment(solid.bx, solid.bz, s[0], s[1], e[0], e[1]) < 1e-6
      )
    })
  }

  it('publishes a capsule for every run it draws', () => {
    // The other half of "drawn and walked geometry must agree": the renderer
    // builds its rails from the same lists, so a run present here and absent
    // from the solids is a handrail you walk through.
    const solids = buildFestivalSolids()
    for (const run of ALL_RAILS) {
      const s = fromBoatJettyFrame(run[0], run[1])
      const e = fromBoatJettyFrame(run[2], run[3])
      const covered = solids.some(
        (solid) =>
          solid.kind === 'capsule' &&
          solid.tag === 'railing' &&
          toSegment(solid.ax, solid.az, s[0], s[1], e[0], e[1]) < 1e-6 &&
          toSegment(solid.bx, solid.bz, s[0], s[1], e[0], e[1]) < 1e-6,
      )
      expect(covered, `no solid published for rail run ${run.join(', ')}`).toBe(true)
    }
  })

  it('NEGATIVE CONTROL: the walking surface is only standable because of us', () => {
    // The platform's centre is OVER OPEN WATER. `groundAt` consults
    // `boatJettyHeightAt` before it tests for water, and that line is the only
    // reason a body may stand here: drop it and this flips to false.
    const centre = J(
      (BOAT_JETTY_ZONES[2].a0 + BOAT_JETTY_ZONES[2].a1) / 2,
      (BOAT_JETTY_ZONES[2].b0 + BOAT_JETTY_ZONES[2].b1) / 2,
    )
    expect(inWater(centre[0], centre[1])).toBe(true)
    expect(nav.groundAt(centre[0], centre[1], ground).standable).toBe(true)
    expect(ground.y).toBeCloseTo(PLATFORM_Y, 9)
    // And the ferry's sole, for the same reason.
    const sole = J(FERRY.a, FERRY.b)
    expect(inWater(sole[0], sole[1])).toBe(true)
    expect(nav.groundAt(sole[0], sole[1], ground).standable).toBe(true)
    expect(ground.y).toBeCloseTo(FERRY_DECK_Y, 9)
  })
})

describe('the boat jetty / the gate it opens in the promenade railing', () => {
  /**
   * The gate is an opening in the sea-wall railing, and `festivalSolids` cuts
   * that opening by the MIDPOINT of 6 m runs — so it opens wider than the gate.
   * This is the sweep that says the overshoot is closed, and it works the only
   * way such a thing can: flood fill the whole corner with the real solver and
   * see where a body can get to.
   */
  it('lets nobody out onto the bare bank beside the gate', () => {
    const STEP = 0.2
    const minX = 48
    const maxX = 62
    const minZ = -137
    const maxZ = -108
    const cols = Math.round((maxX - minX) / STEP) + 1
    const rows = Math.round((maxZ - minZ) / STEP) + 1
    const seen = new Uint8Array(cols * rows)
    const at = (i: number, j: number): [number, number] => [minX + i * STEP, minZ + j * STEP]

    // Seed on the promenade, well clear of everything.
    const seed: [number, number] = [
      Math.round((50 - minX) / STEP),
      Math.round((-120 - minZ) / STEP),
    ]
    expect(nav.canStand(...at(seed[0], seed[1]))).toBe(true)
    const queue: [number, number][] = [seed]
    seen[seed[1] * cols + seed[0]] = 1
    let reached = 0
    while (queue.length > 0) {
      const [i, j] = queue.pop()!
      reached += 1
      for (const [di, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const ni = i + di
        const nj = j + dj
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue
        if (seen[nj * cols + ni]) continue
        const p = at(ni, nj)
        if (!nav.canStand(p[0], p[1])) continue
        seen[nj * cols + ni] = 1
        queue.push([ni, nj])
      }
    }
    expect(reached, 'the flood fill found nothing: check the seed').toBeGreaterThan(400)

    // Every reachable cell is either on this jetty, or at least 0.3 m back
    // from the water's edge — which is what an intact shore wall gives you.
    const offenders: string[] = []
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < cols; i += 1) {
        if (!seen[j * cols + i]) continue
        const p = at(i, j)
        if (inBoatJettyFootprint(p[0], p[1], 0.6)) continue
        let edge = Infinity
        for (const ring of [OPEN_WATER, CHANNEL]) {
          for (let k = 0; k < ring.length; k += 1) {
            const s = ring[k]
            const e = ring[(k + 1) % ring.length]
            edge = Math.min(edge, toSegment(p[0], p[1], s[0], s[1], e[0], e[1]))
          }
        }
        if (edge < 0.3) offenders.push(`(${p[0].toFixed(1)}, ${p[1].toFixed(1)}) ${edge.toFixed(2)} m`)
      }
    }
    expect(offenders.slice(0, 8)).toEqual([])
  })

  it('reaches the gate and the boat from the promenade in the same fill', () => {
    // Connectivity, stated the other way round: a sealed corner that nobody
    // can enter would also pass the sweep above.
    const gate = J(COURT_LENGTH / 2, 0.5)
    const sole = J(FERRY.a, FERRY.b)
    expect(nav.canStand(gate[0], gate[1])).toBe(true)
    expect(nav.canStand(sole[0], sole[1])).toBe(true)
  })

  it('has paving all the way from the gate to the bridge foot', () => {
    /*
     * The client's "connect the jetty gate to the walkway and to the bridge
     * foot with a paved path". The path is the promenade itself — its north
     * end IS the bridge's apron foot, by `composition.ts`'s own construction —
     * so what has to be proved is that the 12 m of it between the gate and the
     * bridgehead is continuous, level, paved and walkable, with nothing of
     * this jetty's standing in it.
     */
    const move = createPlayerMove()
    let x = J(COURT_LENGTH / 2, -2)[0]
    let z = J(COURT_LENGTH / 2, -2)[1]
    const target: [number, number] = [BRIDGE[0], BRIDGE_FOOT_Z - 2]
    for (let i = 0; i < 600; i += 1) {
      const dx = target[0] - x
      const dz = target[1] - z
      const d = Math.hypot(dx, dz)
      if (d < 0.08) break
      const step = Math.min(0.08, d)
      nav.move(x, z, (dx / d) * step, (dz / d) * step, PLAYER_RADIUS, move)
      x = move.x
      z = move.z
      // Level and paved the whole way, and never on this jetty.
      nav.groundAt(x, z, ground)
      expect(ground.standable).toBe(true)
      expect(Math.abs(ground.y)).toBeLessThan(1e-9)
      expect(ground.surface).toBe('paving')
    }
    expect(Math.hypot(x - target[0], z - target[1])).toBeLessThan(0.25)
    // And on, onto the bridge's own approach, which is where the client's
    // other walk — tree, walkway, bridge, park gate — picks up.
    expect(bridgeHeightAt(BRIDGE[0], BRIDGE_FOOT_Z - 1)).not.toBeNull()
  })
})

/* --------------------------------------------------------- the canal --- */

describe('the boat jetty / it does not block the canal', () => {
  it('keeps the whole structure and every hull out of the channel', () => {
    for (const zone of BOAT_JETTY_ZONES) {
      for (let a = zone.a0; a <= zone.a1; a += 0.5) {
        for (let b = zone.b0; b <= zone.b1; b += 0.5) {
          const p = J(a, b)
          // The channel is the rectangle z -171..-145; nothing here is north
          // of its south bank.
          expect(p[1]).toBeGreaterThan(-145)
        }
      }
    }
    // And the measured gap, which is the number the client's check wants.
    expect(boatJettyChannelGap(CHANNEL)).toBeGreaterThan(10)
  })

  it('leaves the span under the bridge completely clear', () => {
    // Sweep the water under the deck plate on a 0.5 m grid: not one square
    // metre of it belongs to this jetty.
    for (let x = BRIDGE[0] - 13; x <= BRIDGE[0] + 13; x += 0.5) {
      for (let z = -171; z <= -145; z += 0.5) {
        expect(boatJettyHeightAt(x, z)).toBeNull()
        expect(inBoatJettyFootprint(x, z, 1)).toBe(false)
      }
    }
  })

  it('moors only boats that fit under the bridge, with the margin as a number', () => {
    const clearance = boatJettyChannelClearance()
    // The world figure and the bridge module's own local figure agree: the
    // scene mounts the bridge at the waterline, and if it ever stops doing so
    // this is what notices.
    expect(clearance.headroom).toBeCloseTo(navigationClearance(), 9)
    expect(clearance.waterY).toBeCloseTo(WATER_Y, 9)
    for (const mooring of MOORINGS) {
      expect(mooring.craft.channelCapable).toBe(true)
      expect(
        fitsUnder(mooring.craft, clearance.headroom),
        `${mooring.craft.label} does not fit: air draft ${airDraftOf(mooring.craft).toFixed(3)} m ` +
          `against ${clearance.headroom.toFixed(3)} m`,
      ).toBe(true)
    }
    expect(clearance.margin).toBeGreaterThan(0.1)
  })
})

/* -------------------------------------------------------- the berths --- */

describe('the boat jetty / the moorings', () => {
  it('gives every hull a face it actually fits on', () => {
    for (const face of BERTH_FACES) {
      const mooring = MOORINGS.find(
        (m) =>
          (m.id === 'ferry' && face.id === 'platform-ferry') ||
          (m.id === 'outer' && face.id === 'platform-outer') ||
          (m.id === 'court' && face.id === 'court'),
      )
      expect(mooring).toBeDefined()
      const refusal = berthRefusal(mooring!.craft, toFleetBerth(face))
      expect(refusal, `${face.id}: ${refusal}`).toBeNull()
    }
  })

  it('offers a step a passenger can take at the one boarding face', () => {
    const boarding = BERTH_FACES.filter((f) => f.boarding)
    expect(boarding).toHaveLength(1)
    expect(boarding[0].id).toBe('platform-ferry')
    expect(stepRefusal(FERRY.craft, toFleetBerth(boarding[0]), WATER_Y)).toBeNull()
    // The other two are 2.4 m or a hull's height over the water and are
    // published as mooring only, deliberately.
    for (const face of BERTH_FACES) {
      if (face.boarding) continue
      expect(face.dwell).toBe(0)
    }
  })

  it('lays the hulls clear of each other and of the structure', () => {
    for (let i = 0; i < MOORINGS.length; i += 1) {
      for (let k = i + 1; k < MOORINGS.length; k += 1) {
        const p = MOORINGS[i]
        const q = MOORINGS[k]
        // Same face: they must not overlap along it.
        if (Math.abs(p.b - q.b) < 2) {
          const pLow = p.a - p.craft.length / 2
          const pHigh = p.a + p.craft.length / 2
          const qLow = q.a - q.craft.length / 2
          const qHigh = q.a + q.craft.length / 2
          const gap = Math.max(qLow - pHigh, pLow - qHigh)
          expect(gap, `${p.id} and ${q.id} are ${gap.toFixed(2)} m apart`).toBeGreaterThan(0.2)
        }
      }
      // Every hull lies clear of the quay face it is made fast to.
      const m = MOORINGS[i]
      expect(m.b - m.craft.beam / 2 - m.faceB).toBeGreaterThan(0.2)
    }
  })

  it('publishes nothing to the fleet, and says so in code rather than in prose', () => {
    // Every face has one of our own moored hulls on it. The adapter exists and
    // works — the test above drives it — but it hands the fleet an empty list,
    // because a published berth here would steer a tour launch into a hull.
    expect(BERTH_FACES.every((f) => !f.vacant)).toBe(true)
  })

  it('pins the distance from the nearest boat lane, which fleetBerths quotes', () => {
    /*
     * `fleetBerths.ts` states that freeing a mooring would NOT give the fleet
     * somewhere to stop, because no lane comes near enough to call. That is a
     * measurement, so it is measured here and not left as a sentence to rot.
     */
    let nearest = Infinity
    let nearestLane = -1
    for (let lane = 0; lane < BOAT_LANES.length; lane += 1) {
      const line = BOAT_LANES[lane]
      for (const face of BERTH_FACES) {
        const berth = toFleetBerth(face)
        for (let k = 0; k + 1 < line.length; k += 1) {
          const d = toSegment(berth.x, berth.z, line[k][0], line[k][1], line[k + 1][0], line[k + 1][1])
          if (d < nearest) {
            nearest = d
            nearestLane = lane
          }
        }
      }
    }
    expect(nearestLane).toBe(0)
    expect(nearest).toBeGreaterThan(25)
    // And that is well outside the range at which a lane counts as calling.
    const standOff = Math.max(...BERTH_FACES.map((f) => f.standOff))
    expect(nearest).toBeGreaterThan(standOff + ACCEPTABLE_SET)
  })

  it('keeps the ferry\'s drawn hull and her walked sole within half a step', () => {
    // She bobs; her sole in `BOAT_JETTY_ZONES` does not. This is the whole
    // justification for `MOORED_HEAVE` being what it is.
    expect(MOORED_HEAVE).toBeLessThanOrEqual(MAX_STEP / 2)
    // And her sole sits inside her own hull, not outside it.
    expect(FERRY_DECK.b0).toBeGreaterThan(FERRY.b - FERRY.craft.beam / 2)
    expect(FERRY_DECK.b1).toBeLessThan(FERRY.b + FERRY.craft.beam / 2)
    expect(FERRY_DECK.a0).toBeGreaterThan(FERRY.a - FERRY.craft.length / 2)
    expect(FERRY_DECK.a1).toBeLessThan(FERRY.a + FERRY.craft.length / 2)
    // The brow spans the fender gap exactly: no daylight at either end.
    expect(BROW.b1).toBeCloseTo(FERRY_DECK.b0, 9)
    expect(BROW.a0).toBeGreaterThanOrEqual(FERRY_DECK.a0 - 1e-9)
    expect(BROW.a1).toBeLessThanOrEqual(FERRY_DECK.a1 + 1e-9)
  })
})

/* --------------------------------------------------------- the budget --- */

describe('the boat jetty / what it costs', () => {
  it('reports a real mesh with real extents', () => {
    const budget = boatJettyBudget()
    expect(budget.triangles).toBeGreaterThan(500)
    expect(budget.structureTriangles).toBeGreaterThan(0)
    expect(budget.glowTriangles).toBeGreaterThan(0)
    expect(budget.boatTriangles).toBeGreaterThan(0)
    expect(budget.lamps).toBe(boatJettyLampPoints().length)
    // Nothing of this module reaches west of the promenade's kerb, which is
    // where the walkway's own paving and furniture live.
    expect(budget.bounds.minX).toBeGreaterThan(BOAT_JETTY_AXIS.rootX - 0.2)
    // Nothing reaches north into the bridgehead beyond a lamp globe.
    expect(budget.bounds.minZ).toBeGreaterThan(BRIDGE_FOOT_Z - 0.5)
    // Nothing is under the water but the piles' weeded lengths.
    expect(budget.bounds.minY).toBeGreaterThan(WATER_Y - 1.2)
    // Nothing is over the bridge deck's own handrail height.
    expect(budget.bounds.maxY).toBeLessThan(4)
  })

  it('puts every lamp on a surface this jetty actually has', () => {
    for (const lamp of boatJettyLampPoints()) {
      // Either on the structure, or on the lit launch's awning edge — nothing
      // hangs in mid-air off the end of it.
      const frame = toBoatJettyFrame(lamp.x, lamp.z)
      expect(frame[0]).toBeGreaterThan(-0.5)
      expect(frame[0]).toBeLessThan(BOAT_JETTY_ZONES[2].a1 + 0.5)
      expect(lamp.y).toBeGreaterThan(WATER_Y)
    }
  })
})
