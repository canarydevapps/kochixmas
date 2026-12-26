import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BOAT_LANES, LANE_HALF_WIDTH, OPEN_WATER } from '../../src/world/marine/composition'
import { jettyFleetBerths } from '../../src/world/marine/jetty/fleetBerths'
import {
  APRON_HALF_WIDTH,
  BERTHS,
  HEAD_S1,
  JETTY_AXIS,
  JETTY_PILES,
  JETTY_ZONES,
  PONTOON_Y,
  WATER_Y,
  berthHullCentre,
  fromJettyFrame,
  inJettyFootprint,
  toJettyFrame,
} from '../../src/world/marine/jetty/jettySite'
import { pontoonDeckTop } from '../../src/world/marine/jetty/JettyPier'
import { calmFactor } from '../../src/world/marine/water/calm'
import {
  LUXURY_DRAW_CALLS,
  boatBudget,
  buildLuxuryFleetGeometry,
} from '../../src/world/marine/yacht/yachtGeometry'
import {
  FLYBRIDGE_DECK,
  LUXURY_BOATS,
  TRIP_BOAT_ID,
  YACHT,
  YACHT_BERTH,
  YACHT_CENTRE,
  YACHT_WATERLINE_Y,
  boatFootprint,
  boatJettyExtent,
  boatBuoy,
  boatToWorld,
  inBoatFootprint,
  inYachtFootprint,
  luxuryBoat,
  luxuryBoatPose,
  setLuxuryBoatPose,
  worldToBoat,
  type LuxuryBoat,
} from '../../src/world/marine/yacht/yachtSite'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

type P = readonly [number, number]

function segmentDistance(px: number, pz: number, a: P, b: P): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len2 = dx * dx + dz * dz || 1
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / len2))
  return Math.hypot(px - (a[0] + t * dx), pz - (a[1] + t * dz))
}

function inPolygon(x: number, z: number, ring: readonly P[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}

/** World points over a boat's hull rectangle, edges included. */
function hullSamples(b: LuxuryBoat, n = 16, m = 6): P[] {
  const out: P[] = []
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      out.push(boatToWorld(b, -b.beam / 2 + (b.beam * j) / m, -b.length / 2 + (b.length * i) / n))
    }
  }
  return out
}

describe('luxury yachts at the jetty', () => {
  it('moors five boats, 10 to 18 m, from three designs in three paints', () => {
    expect(LUXURY_BOATS.length).toBeGreaterThanOrEqual(5)
    expect(LUXURY_BOATS.length).toBeLessThanOrEqual(6)
    expect(new Set(LUXURY_BOATS.map((b) => b.id)).size).toBe(LUXURY_BOATS.length)
    expect(new Set(LUXURY_BOATS.map((b) => b.design))).toEqual(new Set(['main', 'fly', 'modern']))
    expect(new Set(LUXURY_BOATS.map((b) => b.paint))).toEqual(new Set(['white', 'grey', 'navy']))
    for (const b of LUXURY_BOATS) {
      expect(b.length).toBeGreaterThanOrEqual(10)
      expect(b.length).toBeLessThanOrEqual(18)
      expect(b.beam / b.length).toBeGreaterThan(0.22)
      expect(b.beam / b.length).toBeLessThan(0.36)
    }
    const main = luxuryBoat('main')
    expect(main.length).toBe(18)
    expect(main.design).toBe('main')
    expect(main.paint).toBe('white')
    expect(luxuryBoat('flybridge').design).toBe('fly')
    expect(luxuryBoat('flybridge').length).toBe(15)
  })

  it('lies the main yacht alongside the head-north show berth, which the fleet never uses', () => {
    expect(YACHT_BERTH.id).toBe('head-north')
    expect(YACHT_BERTH.boarding).toBe(false)
    expect(jettyFleetBerths().map((b) => b.key)).not.toContain('jetty-head-north')
    const main = luxuryBoat('main')
    expect(main.face).toBe('head-north')
    expect(YACHT.length).toBeLessThanOrEqual(YACHT_BERTH.maxLength)
    const [s0, s1, t0] = boatJettyExtent(main)
    expect(t0).toBeCloseTo(APRON_HALF_WIDTH + main.fender, 6)
    // Along the face (s 6 .. 25.5), bow seaward.
    expect(s0).toBeGreaterThanOrEqual(6 - 1e-6)
    expect(s1).toBeLessThanOrEqual(HEAD_S1)
    expect(Math.sin(main.yaw)).toBeCloseTo(YACHT_BERTH.bow[0], 6)
    expect(Math.cos(main.yaw)).toBeCloseTo(YACHT_BERTH.bow[1], 6)
    expect(YACHT_CENTRE).toEqual(main.centre)
  })

  it('lies each quay boat one fender off its face, and the moored pair off on buoys', () => {
    for (const b of LUXURY_BOATS) {
      const [s0, s1, t0, t1] = boatJettyExtent(b)
      if (b.face === 'head-north') expect(t0).toBeCloseTo(APRON_HALF_WIDTH + b.fender, 6)
      if (b.face === 'forecourt-south') expect(t1).toBeCloseTo(-APRON_HALF_WIDTH - b.fender, 6)
      if (b.face === 'head-end') {
        expect(s0).toBeCloseTo(HEAD_S1 + b.fender, 6)
        // Stern short of the head's down-frame corner: the basin mouth is open.
        expect(t0).toBeGreaterThan(-APRON_HALF_WIDTH)
      }
      if (b.face === 'buoy') {
        expect(b.lines).toHaveLength(0)
        expect(t0).toBeGreaterThan(luxuryBoat('main').frame[1] + luxuryBoat('main').beam / 2 + 2)
      } else expect(b.lines).toHaveLength(2)
      expect(s1).toBeGreaterThan(s0)
    }
  })

  it('round-trips the local frame', () => {
    for (const b of LUXURY_BOATS) {
      const w = boatToWorld(b, 1.2, 3.4)
      const l = worldToBoat(b, w[0], WATER_Y + 0.5, w[1])
      expect(l[0]).toBeCloseTo(1.2, 9)
      expect(l[1]).toBeCloseTo(0.5, 9)
      expect(l[2]).toBeCloseTo(3.4, 9)
      // Local +z is the bow: (sin yaw, cos yaw).
      const bow = boatToWorld(b, 0, 1)
      expect(bow[0] - b.centre[0]).toBeCloseTo(Math.sin(b.yaw), 9)
      expect(bow[1] - b.centre[1]).toBeCloseTo(Math.cos(b.yaw), 9)
    }
  })

  it('floats every boat at the waterline with a real draught, under its air draft', () => {
    expect(YACHT_WATERLINE_Y).toBe(WATER_Y)
    expect(WATER_Y).toBeCloseTo(-2.4, 6)
    for (const b of LUXURY_BOATS) {
      const m = boatBudget(b.id)
      expect(m.minY).toBeCloseTo(-b.draught, 2)
      expect(m.maxY).toBeLessThanOrEqual(b.airDraft)
      expect(m.maxY).toBeGreaterThan(b.airDraft - 0.5)
      // Hull length as built: transom to stem, plus a swim platform astern.
      expect(m.maxZ).toBeGreaterThanOrEqual(b.length / 2 - 1e-3)
      expect(m.minZ).toBeLessThan(-b.length / 2 - 0.8)
      expect(m.maxX).toBeLessThan(b.beam / 2 + 0.6)
    }
  })

  it('keeps the jetty inside grid column L and the boats in the water', () => {
    expect(JETTY_AXIS.rootX + HEAD_S1).toBeLessThanOrEqual(78)
    for (const b of LUXURY_BOATS) {
      for (const c of boatFootprint(b)) {
        // A little past column L (x 80) at most, never on the promenade bank.
        expect(c[0]).toBeLessThan(82.5)
        expect(c[0]).toBeGreaterThan(56)
        // Short of the canal's south edge (z = -145).
        expect(c[1]).toBeGreaterThan(-145 + 5)
        expect(inPolygon(c[0], c[1], OPEN_WATER)).toBe(true)
      }
    }
  })

  it('is clear of the jetty structure, its piles and the fleet berths', () => {
    for (const b of LUXURY_BOATS) {
      for (const [x, z] of hullSamples(b)) expect(inJettyFootprint(x, z, 0.3)).toBe(false)
      for (const pile of JETTY_PILES) expect(inBoatFootprint(b, pile.x, pile.z, pile.r + 0.3)).toBe(false)
    }
    // The launches' berths: their whole hull rectangles, plus a metre.
    for (const berth of BERTHS.filter((x) => x.boarding)) {
      const hull = berthHullCentre(berth, 3, 0.35)
      const [hs, ht] = toJettyFrame(hull[0], hull[1])
      const along = Math.abs(berth.bow[0]) > 0.5
      for (let i = -4; i <= 4; i++) {
        for (let j = -2; j <= 2; j++) {
          const s = hs + (along ? (berth.maxLength / 2) * (i / 4) : 1.5 * (j / 2))
          const t = ht + (along ? 1.5 * (j / 2) : (berth.maxLength / 2) * (i / 4))
          const [x, z] = fromJettyFrame(s, t)
          expect(inYachtFootprint(x, z, 1)).toBe(false)
        }
      }
    }
    // The jetty loop's berth, (72, -93.05), and its 9.6 m launch.
    for (let dx = -5; dx <= 5; dx += 1) expect(inYachtFootprint(72 + dx, -93.05, 3)).toBe(false)
  })

  it('keeps the boats clear of each other', () => {
    for (const a of LUXURY_BOATS) {
      for (const b of LUXURY_BOATS) {
        if (a === b) continue
        for (const [x, z] of hullSamples(a)) expect(inBoatFootprint(b, x, z, 0.8)).toBe(false)
      }
    }
  })

  it('keeps out of every boat lane corridor', () => {
    BOAT_LANES.forEach((lane, index) => {
      const half = LANE_HALF_WIDTH[index]
      for (const b of LUXURY_BOATS) {
        for (const [x, z] of hullSamples(b, 8, 2)) {
          let best = Infinity
          for (let k = 0; k + 1 < lane.length; k++) best = Math.min(best, segmentDistance(x, z, lane[k], lane[k + 1]))
          expect(best).toBeGreaterThan(half + 2)
        }
      }
    })
  })

  it('rides calm water at every berth', () => {
    for (const b of LUXURY_BOATS) expect(calmFactor(b.centre[0], b.centre[1])).toBeLessThan(0.35)
  })

  it('ties the quay boats up with lines that reach the deck', () => {
    for (const b of LUXURY_BOATS) {
      for (const p of b.lines) {
        expect(p[1]).toBeGreaterThan(0)
        // On the structure, within reach of the hull.
        expect(inJettyFootprint(p[0], p[2], 0.05)).toBe(true)
        expect(inBoatFootprint(b, p[0], p[2], 2.5)).toBe(true)
      }
    }
  })

  it('costs three draw calls for the whole fleet, at under 6k triangles a boat', () => {
    expect(LUXURY_DRAW_CALLS).toBe(3)
    const fleet = buildLuxuryFleetGeometry()
    expect(fleet.trianglesPerBoat).toHaveLength(LUXURY_BOATS.length)
    for (const t of fleet.trianglesPerBoat) {
      expect(t).toBeGreaterThan(500)
      expect(t).toBeLessThanOrEqual(6000)
    }
    for (const g of [fleet.body, fleet.glass, fleet.lights]) {
      expect(g.getAttribute('color')).toBeTruthy()
      const index = g.getAttribute('skinIndex')
      const weight = g.getAttribute('skinWeight')
      expect(index.count).toBe(g.getAttribute('position').count)
      let max = 0
      for (let i = 0; i < index.count; i++) {
        max = Math.max(max, index.getX(i))
        expect(weight.getX(i)).toBe(1)
      }
      // One bone per boat, one per boat's mooring gear, and one per boarding gate (port, starboard).
      expect(max).toBeLessThan(LUXURY_BOATS.length * 4)
    }
    const src = read('src/world/marine/yacht/LuxuryYacht.tsx')
    expect(src.match(/new SkinnedMesh\(/g)).toHaveLength(1)
    expect(src.match(/= mesh\(built\./g)).toHaveLength(3)
  })

  it('casts no shadow, allocates nothing per frame and never recompiles at dusk', () => {
    const src = read('src/world/marine/yacht/LuxuryYacht.tsx')
    expect(src).not.toMatch(/castShadow/)
    const frame = src.slice(src.indexOf('useFrame('))
    const body = frame.slice(0, frame.indexOf('\n  })'))
    expect(body).not.toMatch(/new [A-Z]/)
    // Night drives uniforms only.
    const nightEffect = src.slice(src.indexOf('mats.body.emissiveIntensity'), src.indexOf('}, [mats, rig, night])'))
    expect(nightEffect).not.toMatch(/needsUpdate|defines|transparent\s*=/)
  })

  it('lets the trips module sail the flybridge, with deck bounds in her frame', () => {
    expect(TRIP_BOAT_ID).toBe('flybridge')
    expect(luxuryBoatPose('flybridge')).toBeUndefined()
    const pose = { x: 100, z: -60, yaw: 1 }
    setLuxuryBoatPose('flybridge', pose)
    expect(luxuryBoatPose('flybridge')).toBe(pose)
    setLuxuryBoatPose('flybridge', null)
    expect(luxuryBoatPose('flybridge')).toBeUndefined()
    const fly = luxuryBoat('flybridge')
    const [x0, x1, z0, z1] = FLYBRIDGE_DECK.cockpit.rect
    expect(x1 - x0).toBeLessThan(fly.beam)
    expect(z0).toBeGreaterThan(-fly.length / 2)
    expect(z1).toBeLessThan(0)
    expect(FLYBRIDGE_DECK.board[2]).toBeLessThan(-fly.length / 2)
    expect(FLYBRIDGE_DECK.swimPlatform.y).toBeGreaterThan(0.2)
    expect(read('src/world/marine/yacht/LuxuryYacht.tsx')).toMatch(/luxuryBoatPose\(b\.id\)/)
  })

  it("leaves the trip boat's lane north of the head clear: x 77..86, z -145..-124", () => {
    for (const b of LUXURY_BOATS) {
      if (b.id === TRIP_BOAT_ID) continue
      for (let x = 77; x <= 86; x += 0.5) {
        for (let z = -145; z <= -124; z += 0.5) expect(inBoatFootprint(b, x, z, 0.5)).toBe(false)
      }
      const buoy = boatBuoy(b)
      if (buoy) {
        expect(buoy[0]).toBeLessThan(76)
        expect(Math.hypot(buoy[0] - 79.95, buoy[1] + 140)).toBeGreaterThan(8)
      }
    }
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
    expect(Number(m![1])).toBeLessThan(WATER_Y - 0.25)
  })
})
