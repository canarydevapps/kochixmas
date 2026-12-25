/**
 * The Rainbow Hanging Bridge (Mazhavil Paalam), Marine Drive, Kochi.
 *
 * Checks the stair, the circular deck plan, the walking surface end to end,
 * the solids that must stop a walker (arch legs, railings, kiosk) and the
 * clear boat opening under the FIXED deck: the tallest trip boat, measured
 * off its model, passes under with `BRIDGE_CLEARANCE_MARGIN` to spare, and
 * there is no lifting span any more.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { BufferGeometry } from 'three'

import {
  BOAT_OPENING,
  BANK_Y,
  APPROACH_GATE,
  BRIDGE_CLEARANCE_MARGIN,
  RAINBOW_BRIDGE_CLEARANCE,
  STAIR_LANDING,
  STAIR_LANDING_AFTER,
  TALLEST_BOAT_AIR_DRAFT,
  buildGlowGeometry,
  buildLedGeometry,
  buildSignGeometry,
  buildSteelGeometry,
  stairRiserU,
  DECK_MID_CLEAR_HALF_WIDTH,
  DECK_WORLD_Y,
  DEFAULT_DECK_HEIGHT,
  DEFAULT_SPAN,
  REAL_BRIDGE,
  ARCH_PLINTH_HALF,
  ARCH_WIDTH,
  APPROACH_LENGTH,
  BRIDGEHEAD_FOOTPRINT,
  KIOSK,
  STAIR_CLEAR_HALF_WIDTH,
  STAIR_CLEAR_WIDTH,
  STAIR_OUTER_HALF_WIDTH,
  STAIR_WALL,
  STAIR_RISE,
  STAIR_RISER,
  STAIR_RISERS,
  STAIR_RUN,
  STAIR_TREAD,
  archDepthAt,
  archLegCapsules,
  archPoint,
  archStations,
  buildConcreteGeometry,
  deckClearHalfWidthAt,
  deckLength,
  deckPlanRadius,
  navigationClearance,
  resolveDims,
  stairHeightAt,
} from '../../src/world/marine/bridge/bridgeGeometry'
import { BRIDGE, CHANNEL_NORTH_BANK_Z, CHANNEL_SOUTH_BANK_Z } from '../../src/world/marine/composition'
import { SEA_WALL_DROP } from '../../src/world/marine/walkway/paving'
import {
  BRIDGE_APPROACH_FEET,
  BRIDGE_NAV,
  bridgeHeightAt,
  buildFestivalSolids,
} from '../../src/world/navigation/festivalSolids'
import { bankRailSolids } from '../../src/world/marine/bankrail/bankRailPlan'
import { inJettyFootprint } from '../../src/world/marine/jetty/jettySite'
import { inWaterMetroFootprint } from '../../src/world/marine/watermetro/waterMetroSite'
import * as bridgeModule from '../../src/world/marine/bridge'
import * as bridgeGeometryModule from '../../src/world/marine/bridge/bridgeGeometry'
import { FLYBRIDGE_DECK, LUXURY_BOATS } from '../../src/world/marine/yacht/yachtSite'
import { boatBudget } from '../../src/world/marine/yacht/yachtGeometry'
import { ferryGeometries } from '../../src/world/marine/watermetro/ferryModel'
import { CHANNEL_AIR_DRAFT } from '../../src/world/marine/boats/craft'
import type { Solid } from '../../src/world/navigation/festivalSolids'

const dims = resolveDims()
const halfDeck = deckLength(DEFAULT_SPAN) / 2

/** Bridge local (along, across) to world (x, z), as Scene.tsx mounts it. */
function toWorld(along: number, across: number): [number, number] {
  return [BRIDGE[0] + across, BRIDGE[1] - along]
}

/** Signed distance from a point to a solid's footprint (negative inside). */
function distanceTo(s: Solid, x: number, z: number): number {
  if (s.kind === 'circle') return Math.hypot(x - s.x, z - s.z) - s.r
  if (s.kind === 'capsule') {
    const dx = s.bx - s.ax
    const dz = s.bz - s.az
    const len2 = dx * dx + dz * dz
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2)) : 0
    return Math.hypot(x - (s.ax + t * dx), z - (s.az + t * dz)) - s.r
  }
  const px = x - s.x
  const pz = z - s.z
  const u = Math.abs(px * s.cu + pz * s.su) - s.hu
  const v = Math.abs(-px * s.su + pz * s.cu) - s.hv
  return Math.max(u, v)
}

const solids = buildFestivalSolids()
function blockedAt(x: number, z: number, radius: number, tags?: string[]): boolean {
  return solids.some((s) => (!tags || tags.includes(s.tag)) && distanceTo(s, x, z) < radius)
}

describe('the stair to the raised deck', () => {
  it('says what the real flight had, and keeps comfortable steps', () => {
    expect(REAL_BRIDGE.risersPerFlight).toBe(24)
    expect(STAIR_RISER).toBeCloseTo(0.175, 9)
    expect(STAIR_TREAD).toBeCloseTo(0.27, 9)
    // 0.15-0.18 m risers, a stride (2R + G) of 0.60-0.65 m.
    expect(STAIR_RISER).toBeGreaterThanOrEqual(0.15)
    expect(STAIR_RISER).toBeLessThanOrEqual(0.18)
    expect(2 * STAIR_RISER + STAIR_TREAD).toBeGreaterThanOrEqual(0.6)
    expect(2 * STAIR_RISER + STAIR_TREAD).toBeLessThanOrEqual(0.65)
  })

  it('climbs 37 risers of 0.175 m to a deck 6.475 m above the promenade', () => {
    expect(STAIR_RISERS).toBe(37)
    expect(STAIR_RISE).toBeCloseTo(6.475, 9)
    expect(DECK_WORLD_Y).toBeCloseTo(6.475, 9)
    expect(DEFAULT_DECK_HEIGHT).toBeCloseTo(8.875, 9)
    expect(STAIR_RUN).toBeCloseTo(35 * 0.27 + STAIR_LANDING, 9)
  })

  it('breaks the climb with a landing into two flights of at most 19 risers', () => {
    expect(STAIR_LANDING_AFTER).toBe(18)
    expect(STAIR_RISERS - STAIR_LANDING_AFTER).toBeLessThanOrEqual(19)
    expect(STAIR_LANDING).toBeGreaterThanOrEqual(1.2)
    const a = stairRiserU(STAIR_LANDING_AFTER)
    const b = stairRiserU(STAIR_LANDING_AFTER + 1)
    expect(b - a).toBeCloseTo(STAIR_LANDING, 9)
    // Level all the way across.
    const h = stairHeightAt(a + 0.01)
    for (let u = a + 0.01; u < b - 0.01; u += 0.05) expect(stairHeightAt(u)).toBeCloseTo(h, 9)
    expect(h).toBeCloseTo(STAIR_RISE - STAIR_LANDING_AFTER * STAIR_RISER, 9)
  })

  it('fits the whole climb in the same 12 m approach, leaving a forecourt', () => {
    expect(APPROACH_LENGTH).toBe(12)
    expect(APPROACH_LENGTH - STAIR_RUN).toBeGreaterThan(1)
  })

  it('has exactly STAIR_RISERS distinct risers, each one riser high', () => {
    const heights: number[] = []
    for (let u = 0; u <= STAIR_RUN + 0.5; u += 0.01) heights.push(stairHeightAt(u))
    let risers = 0
    for (let i = 1; i < heights.length; i++) {
      const drop = heights[i - 1] - heights[i]
      expect(drop).toBeGreaterThanOrEqual(-1e-9)
      if (drop > 1e-6) {
        risers += 1
        expect(drop).toBeCloseTo(STAIR_RISER, 6)
      }
    }
    // The first riser is at u = 0+ (the deck nosing), the last drops onto the
    // walkway past the last tread.
    expect(risers).toBe(STAIR_RISERS)
    expect(stairHeightAt(STAIR_RUN + 0.01)).toBeCloseTo(0, 9)
  })
})

describe('the circular deck plan', () => {
  it('is a true circular arc between the heads of the flights', () => {
    const r = deckPlanRadius()
    const sag = DECK_MID_CLEAR_HALF_WIDTH - STAIR_CLEAR_HALF_WIDTH
    const centreZ = STAIR_CLEAR_HALF_WIDTH + sag - r
    for (let x = -halfDeck; x <= halfDeck; x += 0.37) {
      const z = deckClearHalfWidthAt(x)
      expect(Math.hypot(x, z - centreZ)).toBeCloseTo(r, 6)
    }
    expect(deckClearHalfWidthAt(0)).toBeCloseTo(DECK_MID_CLEAR_HALF_WIDTH, 9)
    expect(deckClearHalfWidthAt(halfDeck)).toBeCloseTo(STAIR_CLEAR_HALF_WIDTH, 9)
  })

  it('draws the deck edge with fine enough stations that no facet is visible', () => {
    const g = buildConcreteGeometry(dims)
    expect(g.getAttribute('position').count).toBeGreaterThan(0)
    // Sagitta of one 31.2/128 m chord on the arc: well under a millimetre.
    const chord = (2 * halfDeck) / 128
    expect((chord * chord) / (8 * deckPlanRadius())).toBeLessThan(0.001)
  })
})

describe('walking the bridge end to end', () => {
  it('has a surface from forecourt to forecourt along the axis, never stepping more than a riser', () => {
    const reach = halfDeck + BRIDGE_NAV.approachLength - 0.05
    let prev: number | null = null
    let top = -Infinity
    for (let a = -reach; a <= reach; a += 0.02) {
      const [x, z] = toWorld(a, 0)
      const h = bridgeHeightAt(x, z)
      expect(h).not.toBeNull()
      if (prev !== null) expect(Math.abs((h as number) - prev)).toBeLessThanOrEqual(STAIR_RISER + 1e-6)
      prev = h
      top = Math.max(top, h as number)
    }
    expect(top).toBeCloseTo(DECK_WORLD_Y, 6)
    // Both ends meet the promenade.
    expect(bridgeHeightAt(...toWorld(reach, 0))).toBeCloseTo(0, 6)
    expect(bridgeHeightAt(...toWorld(-reach, 0))).toBeCloseTo(0, 6)
  })

  it('is walkable across the round deck out to the rail', () => {
    for (let a = -halfDeck + 0.5; a <= halfDeck - 0.5; a += 1) {
      const w = deckClearHalfWidthAt(a) - 0.05
      for (const across of [-w, 0, w]) {
        expect(bridgeHeightAt(...toWorld(a, across))).toBeCloseTo(DECK_WORLD_Y, 6)
      }
    }
  })

  it('leaves the stairs and deck free of solids along the walking line', () => {
    const reach = halfDeck + BRIDGE_NAV.approachLength - 0.3
    for (let a = -reach; a <= reach; a += 0.25) {
      // The whole width of the (widened) flight, not just the middle of it.
      const w = STAIR_CLEAR_HALF_WIDTH - 0.35
      for (let across = -w; across <= w + 1e-9; across += w / 4) {
        const [x, z] = toWorld(a, across)
        expect(blockedAt(x, z, 0.3, ['railing', 'wall', 'stall'])).toBe(false)
      }
    }
  })
})

describe('what stops a walker', () => {
  it('rails the deck edge and the stair sides', () => {
    for (const a of [-12, -6, 0, 6, 12]) {
      const edge = deckClearHalfWidthAt(a) + 0.1
      for (const side of [1, -1]) expect(blockedAt(...toWorld(a, side * edge), 0.05, ['railing'])).toBe(true)
    }
    for (const u of [1, 4, 7]) {
      const a = halfDeck + u
      for (const side of [1, -1]) {
        expect(blockedAt(...toWorld(a, side * (STAIR_CLEAR_HALF_WIDTH + 0.1)), 0.05, ['railing'])).toBe(true)
      }
    }
  })

  it('makes the arch legs and their footings solid', () => {
    for (const leg of archLegCapsules(dims)) {
      expect(blockedAt(...toWorld(leg.ax, leg.az), 0.05, ['wall'])).toBe(true)
    }
    expect(archLegCapsules(dims)).toHaveLength(4)
  })

  it('makes the kiosk solid', () => {
    const at = toWorld((KIOSK.x0 + KIOSK.x1) / 2, (KIOSK.z0 + KIOSK.z1) / 2)
    expect(solids.some((s) => s.tag === 'stall' && distanceTo(s, ...at) < 0)).toBe(true)
  })
})

/** Every vertex of `g` in bridge-local frame. */
function* vertices(g: BufferGeometry): Generator<[number, number, number]> {
  const p = g.getAttribute('position')
  for (let i = 0; i < p.count; i++) yield [p.getX(i), p.getY(i), p.getZ(i)]
}

describe('the fixed, raised bridge: every boat goes under', () => {
  it('knows its tallest boat: the 18 m main yacht, measured off her model', () => {
    const yachts = LUXURY_BOATS.map((b) => ({ id: b.id, published: b.airDraft, measured: boatBudget(b.id).maxY }))
    const ferry = ferryGeometries()
    let ferryTop = -Infinity
    for (const g of Object.values(ferry)) {
      for (const [, y] of vertices(g)) ferryTop = Math.max(ferryTop, y)
      g.dispose()
    }
    // A rider standing on the flybridge's sun deck, to the top of the head.
    const rider = FLYBRIDGE_DECK.sunDeck.y + 1.9
    const heights = [
      ...yachts.map((y) => Math.max(y.published, y.measured)),
      ferryTop,
      rider,
      CHANNEL_AIR_DRAFT,
    ]
    const tallest = Math.max(...heights)
    expect(tallest).toBeCloseTo(TALLEST_BOAT_AIR_DRAFT, 9)
    const main = yachts.find((y) => y.id === 'main')!
    expect(Math.max(main.published, main.measured)).toBe(tallest)
    expect(main.measured).toBeGreaterThan(7)
    expect(ferryTop).toBeGreaterThan(6)
  })

  it('needs the tallest boat plus 0.6 m: 7.9 m of clear height', () => {
    expect(BRIDGE_CLEARANCE_MARGIN).toBeCloseTo(0.6, 9)
    expect(RAINBOW_BRIDGE_CLEARANCE).toBeCloseTo(TALLEST_BOAT_AIR_DRAFT + 0.6, 9)
    expect(RAINBOW_BRIDGE_CLEARANCE).toBeCloseTo(7.9, 9)
    expect(navigationClearance()).toBeGreaterThanOrEqual(RAINBOW_BRIDGE_CLEARANCE)
    expect(BOAT_OPENING.clearHeight).toBeGreaterThanOrEqual(RAINBOW_BRIDGE_CLEARANCE)
  })

  it('draws nothing lower than the clearance anywhere over the channel', () => {
    // The channel is bank to bank, local |x| < span / 2 (the bank seats start
    // at the water's edge). Every drawn vertex there -- slab, fascia, LEDs,
    // signs, lamps, rails, cables, arches -- must be above the clearance.
    const geometries = [
      buildConcreteGeometry(dims),
      buildSteelGeometry(dims),
      buildLedGeometry(dims),
      buildSignGeometry(dims),
      buildGlowGeometry(dims),
    ]
    let lowest = Infinity
    let seen = 0
    for (const g of geometries) {
      for (const [x, y] of vertices(g)) {
        if (Math.abs(x) >= DEFAULT_SPAN / 2 - 1e-6) continue
        seen += 1
        lowest = Math.min(lowest, y)
      }
      g.dispose()
    }
    expect(seen).toBeGreaterThan(1000)
    // Local y is measured from the water surface.
    expect(lowest).toBeGreaterThanOrEqual(RAINBOW_BRIDGE_CLEARANCE)
    expect(lowest).toBeCloseTo(DEFAULT_DECK_HEIGHT - 0.9, 6)
  })

  it('has no lifting span: no lift module, no lift or gate exports', () => {
    expect(existsSync(resolve(process.cwd(), 'src/world/marine/bridge/bridgeLift.ts'))).toBe(false)
    for (const mod of [bridgeModule, bridgeGeometryModule]) {
      const names = Object.keys(mod)
      expect(names.filter((n) => /lift/i.test(n))).toEqual([])
      for (const gone of ['gatePlacements', 'buildGateArmGeometry', 'GATE_OFFSET', 'DEFAULT_LIFT_CUT']) {
        expect(names).not.toContain(gone)
      }
    }
  })
})

describe('the boat opening under the deck', () => {
  it('spans the channel bank to bank with the full clearance', () => {
    expect(BOAT_OPENING.waterY).toBeCloseTo(-SEA_WALL_DROP, 9)
    expect(BOAT_OPENING.zMin).toBe(CHANNEL_NORTH_BANK_Z)
    expect(BOAT_OPENING.zMax).toBe(CHANNEL_SOUTH_BANK_Z)
    expect(BOAT_OPENING.width).toBeGreaterThan(20)
    expect(BOAT_OPENING.clearHeight).toBeCloseTo(navigationClearance(DEFAULT_DECK_HEIGHT), 9)
    expect(BOAT_OPENING.clearHeight).toBeGreaterThanOrEqual(RAINBOW_BRIDGE_CLEARANCE)
    expect(BOAT_OPENING.soffitY - BOAT_OPENING.waterY).toBeCloseTo(BOAT_OPENING.clearHeight, 9)
  })

  it('lets the tallest boat, 4.4 m wide, pass under the whole deck with the margin', () => {
    const boatHeight = TALLEST_BOAT_AIR_DRAFT + BRIDGE_CLEARANCE_MARGIN
    const boatHalfWidth = 2.2
    // The deck runs across the channel (world z); a boat runs along it (world x).
    // Every z the boat's beam can occupy in the channel must have air.
    for (let zc = BOAT_OPENING.zMin + boatHalfWidth; zc <= BOAT_OPENING.zMax - boatHalfWidth; zc += 0.5) {
      expect(BOAT_OPENING.waterY + boatHeight).toBeLessThanOrEqual(BOAT_OPENING.soffitY)
      // Nothing walkable or solid stands in the water under the deck: the
      // walking surface over the channel is the deck itself, far overhead.
      for (const dz of [-boatHalfWidth, 0, boatHalfWidth]) {
        const z = zc + dz
        const h = bridgeHeightAt(BRIDGE[0], z)
        if (h !== null) expect(h - BOAT_OPENING.waterY).toBeGreaterThan(boatHeight + 0.9)
        expect(blockedAt(BRIDGE[0], z, boatHalfWidth, ['wall', 'stall'])).toBe(false)
      }
    }
  })

  it('keeps the arch feet on the banks, out of the channel', () => {
    for (const side of [1, -1] as const) {
      for (const t of [-1, 1]) {
        const foot = archPoint(dims, t, side)
        expect(foot.y).toBeCloseTo(BANK_Y, 6)
        const [, z] = toWorld(foot.x, foot.z)
        expect(z < CHANNEL_NORTH_BANK_Z || z > CHANNEL_SOUTH_BANK_Z).toBe(true)
      }
    }
  })
})

describe('the wider flights (owner: "step side make more wider")', () => {
  /** u metres out from the deck end, on the south (local -x) or north (+x) flight. */
  const along = (end: 1 | -1, u: number) => end * (halfDeck + u)

  it('are 1.8 x the real 3.0 m stair, and the corridor everyone reads is that width', () => {
    expect(STAIR_CLEAR_WIDTH).toBeCloseTo(5.4, 9)
    expect(STAIR_CLEAR_WIDTH / REAL_BRIDGE.stairClearWidth).toBeGreaterThanOrEqual(1.6)
    expect(STAIR_CLEAR_WIDTH / REAL_BRIDGE.stairClearWidth).toBeLessThanOrEqual(2)
    expect(2 * STAIR_CLEAR_HALF_WIDTH).toBeCloseTo(STAIR_CLEAR_WIDTH, 9)
    expect(2 * BRIDGE_NAV.halfWidth).toBeCloseTo(STAIR_CLEAR_WIDTH, 9)
    // Still narrower than the deck's widest, so the deck still swells.
    expect(STAIR_CLEAR_HALF_WIDTH).toBeLessThan(DECK_MID_CLEAR_HALF_WIDTH)
  })

  it('stands the walker on the exact tread across the whole width of both flights', () => {
    for (const end of [1, -1] as const) {
      // Mid-tread on every tread (a sample on a nosing is a coin toss in floats).
      for (let k = 1; k < STAIR_RISERS; k++) {
        const u = (stairRiserU(k) + stairRiserU(k + 1)) / 2
        const want = stairHeightAt(u)
        expect(want).toBeCloseTo(STAIR_RISE - k * STAIR_RISER, 9)
        for (let c = -STAIR_CLEAR_HALF_WIDTH + 0.02; c <= STAIR_CLEAR_HALF_WIDTH - 0.02; c += 0.2) {
          expect(bridgeHeightAt(...toWorld(along(end, u), c))).toBeCloseTo(want, 6)
        }
      }
    }
  })

  it('levels the forecourt to the promenade across the whole width', () => {
    for (const end of [1, -1] as const) {
      for (let u = STAIR_RUN + 0.1; u < APPROACH_LENGTH; u += 0.5) {
        for (let c = -STAIR_CLEAR_HALF_WIDTH + 0.02; c <= STAIR_CLEAR_HALF_WIDTH - 0.02; c += 0.3) {
          expect(bridgeHeightAt(...toWorld(along(end, u), c))).toBeCloseTo(0, 6)
        }
      }
    }
  })

  it('meets the deck flush: same width at the head of the flight, no step anywhere across it', () => {
    expect(deckClearHalfWidthAt(halfDeck)).toBeCloseTo(STAIR_CLEAR_HALF_WIDTH, 9)
    expect(deckClearHalfWidthAt(halfDeck - 0.5)).toBeGreaterThanOrEqual(STAIR_CLEAR_HALF_WIDTH)
    for (const end of [1, -1] as const) {
      for (let c = -STAIR_CLEAR_HALF_WIDTH + 0.02; c <= STAIR_CLEAR_HALF_WIDTH - 0.02; c += 0.2) {
        // Walk from 1 m onto the deck to the foot of the flight on this line.
        let prev: number | null = null
        for (let a = -1; a <= STAIR_RUN + 0.5; a += 0.02) {
          const h = bridgeHeightAt(...toWorld(along(end, a), c))
          expect(h).not.toBeNull()
          if (prev !== null) expect(Math.abs((h as number) - prev)).toBeLessThanOrEqual(STAIR_RISER + 1e-6)
          prev = h
        }
      }
    }
  })

  it('rails both new edges of both flights, and nothing walkable lies outside the walls', () => {
    for (const end of [1, -1] as const) {
      for (const u of [0.5, 2, 4, 5.2, 6, 7.8, 10.4]) {
        for (const side of [1, -1] as const) {
          // The rail line is the wall's centreline: solid right at the clear edge.
          expect(blockedAt(...toWorld(along(end, u), side * (STAIR_CLEAR_HALF_WIDTH + STAIR_WALL / 2)), 0.05, ['railing'])).toBe(true)
          // ...and not a hair inside the walking width.
          expect(blockedAt(...toWorld(along(end, u), side * (STAIR_CLEAR_HALF_WIDTH - 0.25)), 0.05, ['railing'])).toBe(false)
          // Past the wall there is no tread to stand on (nothing floats mid-air).
          const off = bridgeHeightAt(...toWorld(along(end, u), side * (STAIR_OUTER_HALF_WIDTH + 0.15)))
          expect(off === null || Math.abs(off) < 0.01).toBe(true)
        }
      }
    }
  })

  it('keeps the arch legs and their footings outside the flights, clear above the walking width', () => {
    for (const side of [1, -1] as const) {
      for (const t of archStations(400)) {
        const p = archPoint(dims, t, side)
        const u = Math.abs(p.x) - halfDeck
        if (u < 0 || u > APPROACH_LENGTH) continue
        // Bottom of the leg's section here, against a 2.1 m head on the tread below.
        const under = p.y - archDepthAt(t) / 2 - BANK_Y
        const head = stairHeightAt(u) + 2.1
        if (under > head) continue
        expect(Math.abs(p.z) - ARCH_WIDTH / 2 - STAIR_CLEAR_HALF_WIDTH).toBeGreaterThan(0.4)
      }
      // The footing block's inner face is outboard of the stair wall.
      expect(Math.abs(archPoint(dims, 1, side).z) - ARCH_PLINTH_HALF).toBeGreaterThan(STAIR_OUTER_HALF_WIDTH + 0.5)
    }
    // And the kiosk stands off the outer face of the wall.
    expect(Math.abs(KIOSK.z0)).toBeGreaterThan(STAIR_OUTER_HALF_WIDTH)
  })

  it('publishes the bridgehead footprint in world metres, both banks', () => {
    const { south, north } = BRIDGEHEAD_FOOTPRINT
    expect(south.walk.maxZ).toBeCloseTo(BRIDGE_APPROACH_FEET.south, 6)
    expect(north.walk.minZ).toBeCloseTo(BRIDGE_APPROACH_FEET.north, 6)
    for (const head of [south, north]) {
      expect(head.walk.maxX - head.walk.minX).toBeCloseTo(2 * STAIR_OUTER_HALF_WIDTH, 6)
      expect(head.whole.minX).toBeLessThanOrEqual(head.walk.minX)
      expect(head.whole.maxX).toBeGreaterThanOrEqual(head.walk.maxX)
      // Every walking point of the flight is inside `walk`.
      for (let u = 0.1; u < APPROACH_LENGTH; u += 1) {
        for (const c of [-STAIR_CLEAR_HALF_WIDTH, 0, STAIR_CLEAR_HALF_WIDTH]) {
          const end = head === south ? -1 : 1
          const [x, z] = toWorld(end * (halfDeck + u), c)
          expect(x >= head.walk.minX - 1e-9 && x <= head.walk.maxX + 1e-9).toBe(true)
          expect(z >= head.walk.minZ - 1e-9 && z <= head.walk.maxZ + 1e-9).toBe(true)
        }
      }
    }
    // The kiosk is inside the south `whole`.
    const k = toWorld(KIOSK.x1, KIOSK.z1)
    expect(k[0]).toBeGreaterThanOrEqual(south.whole.minX - 1e-9)
    expect(k[1]).toBeLessThanOrEqual(south.whole.maxZ + 1e-9)
  })

  it('keeps each side entry onto the forecourt at least 3 m wide, open and level (owner: open entries)', () => {
    expect(APPROACH_GATE.far - APPROACH_GATE.near).toBeGreaterThanOrEqual(3)
    expect(APPROACH_GATE.near).toBeGreaterThanOrEqual(STAIR_RUN)
    for (const end of [1, -1] as const) {
      // From the wall's end cap (plus a body radius) round the corner onto the promenade.
      for (let u = APPROACH_GATE.near + 0.12; u <= APPROACH_GATE.far; u += 0.25) {
        // Across the forecourt and 1.8 m out onto the apron either side.
        for (let c = -(STAIR_CLEAR_HALF_WIDTH + 1.8); c <= STAIR_CLEAR_HALF_WIDTH + 1.8 + 1e-9; c += 0.3) {
          const [x, z] = toWorld(along(end, u), c)
          expect(blockedAt(x, z, 0.3), `blocked at u ${u.toFixed(2)} across ${c.toFixed(2)}`).toBe(false)
          const h = bridgeHeightAt(x, z)
          expect(h === null || Math.abs(h) < 0.01).toBe(true)
        }
      }
    }
  })

  it('stays clear of the canal bank railing, the luxury jetty and the Water Metro landing', () => {
    const rails = bankRailSolids(BRIDGE_NAV)
    for (const head of [BRIDGEHEAD_FOOTPRINT.south, BRIDGEHEAD_FOOTPRINT.north]) {
      const r = head.walk
      for (let x = r.minX; x <= r.maxX + 1e-9; x += 0.25) {
        for (let z = r.minZ + 0.1; z <= r.maxZ - 0.1; z += 0.25) {
          expect(rails.some((s) => distanceTo(s, x, z) < 0.05)).toBe(false)
        }
      }
      const w = head.whole
      for (let x = w.minX; x <= w.maxX + 1e-9; x += 0.5) {
        for (let z = w.minZ; z <= w.maxZ + 1e-9; z += 0.5) {
          expect(inJettyFootprint(x, z)).toBe(false)
          expect(inWaterMetroFootprint(x, z)).toBe(false)
        }
      }
    }
  })
})
