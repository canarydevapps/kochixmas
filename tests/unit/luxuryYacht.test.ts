import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BOAT_LANES, LANE_HALF_WIDTH } from '../../src/world/marine/composition'
import { jettyFleetBerths } from '../../src/world/marine/jetty/fleetBerths'
import {
  APRON_HALF_WIDTH,
  BERTHS,
  JETTY_PILES,
  JETTY_ZONES,
  PONTOON_Y,
  WATER_Y,
  berthHullCentre,
  inJettyFootprint,
} from '../../src/world/marine/jetty/jettySite'
import { pontoonDeckTop } from '../../src/world/marine/jetty/JettyPier'
import {
  buildYachtGeometry,
  halfWidthAt,
  keelAt,
  mooringLines,
  yachtBudget,
} from '../../src/world/marine/yacht/yachtGeometry'
import {
  YACHT,
  YACHT_BERTH,
  YACHT_CENTRE,
  YACHT_FOOTPRINT,
  YACHT_WATERLINE_Y,
  YACHT_YAW,
  inYachtFootprint,
  yachtJettyExtent,
} from '../../src/world/marine/yacht/yachtSite'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

function segmentDistance(px: number, pz: number, a: readonly number[], b: readonly number[]): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len2 = dx * dx + dz * dz || 1
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / len2))
  return Math.hypot(px - (a[0] + t * dx), pz - (a[1] + t * dz))
}

describe('luxury yacht at the jetty', () => {
  it('lies at the head-north show berth, which the fleet never uses', () => {
    expect(YACHT_BERTH.id).toBe('head-north')
    expect(YACHT_BERTH.boarding).toBe(false)
    const fleetKeys = jettyFleetBerths().map((b) => b.key)
    expect(fleetKeys).not.toContain('jetty-head-north')
    expect(YACHT.length).toBeLessThanOrEqual(YACHT_BERTH.maxLength)
    expect(YACHT.beam).toBeLessThanOrEqual(YACHT_BERTH.maxBeam)
  })

  it('sits alongside the face, bow along the berth bow, hull centre from berthHullCentre', () => {
    const expected = berthHullCentre(YACHT_BERTH, YACHT.beam, YACHT.fender)
    expect(YACHT_CENTRE[0]).toBeCloseTo(expected[0], 6)
    expect(YACHT_CENTRE[1]).toBeCloseTo(expected[1], 6)
    expect(Math.sin(YACHT_YAW)).toBeCloseTo(YACHT_BERTH.bow[0], 6)
    expect(Math.cos(YACHT_YAW)).toBeCloseTo(YACHT_BERTH.bow[1], 6)
  })

  it('floats at the waterline with a real draught', () => {
    expect(YACHT_WATERLINE_Y).toBe(WATER_Y)
    expect(WATER_Y).toBeCloseTo(-2.4, 6)
    const { minY, maxY } = yachtBudget()
    // Keel below the water by the draught, nothing deeper.
    expect(minY).toBeCloseTo(-YACHT.draught, 1)
    expect(keelAt(0)).toBeCloseTo(-YACHT.draught, 6)
    // Three decks and an arch: tall, but under the quoted air draft.
    expect(maxY).toBeGreaterThan(6)
    expect(maxY).toBeLessThanOrEqual(YACHT.airDraft)
    // The hull is wider at the sheer than at the keel (a real V, not a box).
    expect(halfWidthAt(0, 1.5)).toBeGreaterThan(halfWidthAt(0, -0.8) + 1)
  })

  it('is clear of the jetty structure, its piles and the other berths', () => {
    const [s0, s1, t0] = yachtJettyExtent()
    // Up-frame of the head's edge by at least the fender.
    expect(t0).toBeGreaterThanOrEqual(APRON_HALF_WIDTH + YACHT.fender - 1e-6)
    expect(s1).toBeGreaterThan(s0)
    for (const corner of YACHT_FOOTPRINT) expect(inJettyFootprint(corner[0], corner[1], 0.3)).toBe(false)
    // Sample the hull rectangle against every zone (pontoon and gangway included).
    for (let i = 0; i <= 20; i++) {
      for (let j = 0; j <= 6; j++) {
        const a = YACHT_FOOTPRINT[0]
        const b = YACHT_FOOTPRINT[1]
        const d = YACHT_FOOTPRINT[3]
        const x = a[0] + ((b[0] - a[0]) * i) / 20 + ((d[0] - a[0]) * j) / 6
        const z = a[1] + ((b[1] - a[1]) * i) / 20 + ((d[1] - a[1]) * j) / 6
        expect(inJettyFootprint(x, z, 0.3)).toBe(false)
      }
    }
    for (const pile of JETTY_PILES) expect(inYachtFootprint(pile.x, pile.z, pile.r + 0.3)).toBe(false)
    for (const berth of BERTHS) {
      if (berth.id === YACHT_BERTH.id) continue
      const hull = berthHullCentre(berth, Math.min(berth.maxBeam, 3))
      expect(inYachtFootprint(hull[0], hull[1], 6)).toBe(false)
    }
  })

  it('keeps out of every boat lane corridor', () => {
    BOAT_LANES.forEach((lane, index) => {
      const half = LANE_HALF_WIDTH[index]
      for (const corner of YACHT_FOOTPRINT) {
        let best = Infinity
        for (let k = 0; k + 1 < lane.length; k++) best = Math.min(best, segmentDistance(corner[0], corner[1], lane[k], lane[k + 1]))
        expect(best).toBeGreaterThan(half + 2)
      }
    })
  })

  it('ties up to the head bollards with lines that reach the quay', () => {
    const lines = mooringLines()
    expect(lines).toHaveLength(2)
    for (const [, quay] of lines) expect(quay[1]).toBeGreaterThan(0 - WATER_Y) // above the head deck, local
  })

  it('costs two draw calls of merged geometry', () => {
    const budget = yachtBudget()
    expect(budget.drawCalls).toBe(2)
    expect(budget.triangles).toBeGreaterThan(500)
    expect(budget.triangles).toBeLessThan(12000)
    const built = buildYachtGeometry()
    expect(built.body.getAttribute('color')).toBeTruthy()
    expect(built.glass.getAttribute('color')).toBeTruthy()
  })

  it('casts no shadow and allocates nothing per frame', () => {
    const src = read('src/world/marine/yacht/LuxuryYacht.tsx')
    expect(src).not.toMatch(/castShadow/)
    const frame = src.slice(src.indexOf('useFrame('))
    const body = frame.slice(0, frame.indexOf('\n  })'))
    expect(body).not.toMatch(/new [A-Z]/)
  })

  it('is mounted by the jetty pier, which the game and the aerial map both mount', () => {
    expect(read('src/world/marine/jetty/JettyPier.tsx')).toMatch(/<LuxuryYacht night=\{night\} \/>/)
    expect(read('src/world/map/MapWorld.tsx')).toMatch(/<JettyPier\b/)
    expect(read('src/world/Scene.tsx')).toMatch(/JettyPier|marine\/jetty/)
  })
})

describe('the pontoon deck is drawn and can be seen', () => {
  it('has planking at the pontoon level, above the water', () => {
    const pontoon = JETTY_ZONES.find((z) => z.id === 'pontoon')
    expect(pontoon).toBeTruthy()
    const { top, span } = pontoonDeckTop()
    expect(top).toBeCloseTo(PONTOON_Y, 2)
    expect(span).toBeGreaterThan(pontoon!.s1 - pontoon!.s0 - 1)
    expect(top).toBeGreaterThan(WATER_Y + 0.5)
  })

  it('is not lidded by the terrain horizon sea', () => {
    const src = read('src/world/city/Terrain.tsx')
    const m = src.match(/const SEA_Y = (-?[\d.]+)/)
    expect(m).toBeTruthy()
    // Under the backwaters (-2.4) and its swell, so the real water, the
    // pontoon (-1.55) and the boats' hulls are not hidden under it.
    expect(Number(m![1])).toBeLessThan(WATER_Y - 0.25)
  })
})
