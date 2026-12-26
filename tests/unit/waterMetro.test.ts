/**
 * THE KOCHI WATER METRO TERMINAL, checked in code.
 *
 * The second pier on the promenade (`src/world/marine/watermetro`). Placement,
 * levels, railings, walkability and solids, each measured against the module
 * that owns the thing it must not hit, not against a typed-in number.
 */

import { describe, expect, it } from 'vitest'
import {
  BOAT_LANES,
  BRIDGE,
  CHANNEL_SOUTH_BANK_Z,
  LANE_HALF_WIDTH,
  WALKWAY,
} from '../../src/world/marine/composition'
import {
  BERTHS,
  KIOSK,
  berthHullCentre,
  fromJettyFrame,
  inJettyFootprint,
} from '../../src/world/marine/jetty/jettySite'
import {
  GANGWAY_S0,
  HALL_HALF_WIDTH,
  PONTOON_S0,
  PONTOON_S1,
  WM_BOARDING_HALF,
  WM_OPEN_EDGES,
  PONTOON_T0,
  PONTOON_T1,
  WATER_METRO_RAILS,
  WATER_METRO_ROOT,
  WATER_METRO_ZONES,
  WM_BOXES,
  WM_FERRY,
  WM_MAX_STEP,
  WM_PASSPORT_SPOT,
  WM_PILES,
  WM_PONTOON_Y,
  WM_POSTS,
  WM_RAIL_RADIUS,
  WM_WATER_Y,
  fromWaterMetroFrame,
  inWaterMetroFootprint,
  toWaterMetroFrame,
  waterMetroHeightAt,
} from '../../src/world/marine/watermetro/waterMetroSite'
import {
  FERRY_DOORS,
  FERRY_DOOR_WIDTH,
  FERRY_DOOR_Z,
  FERRY_DRAUGHT,
  FERRY_DRAW_CALLS,
  FERRY_LIGHTS,
  FERRY_PALETTE,
  FERRY_WALK_AREAS,
  ferryBudget,
  WM_NIGHT_LIGHT,
  applyWaterMetroNight,
  createWaterMetroMaterials,
  ferryParts,
  terminalNightGeometry,
  waterMetroBudget,
  waterMetroNightLevels,
} from '../../src/world/marine/watermetro/waterMetroGeometry'
import { merge } from '../../src/world/marine/jetty/jettyGeometry'
import { readFileSync } from 'node:fs'
import { AdditiveBlending, Color, Matrix4, Vector3, type BufferGeometry } from 'three'
import { ISLAND_EXTENT } from '../../src/world/marine/island/islandSite'
import { buildRibbon } from '../../src/world/marine/walkway/paving'
import {
  buildFestivalSolids,
  inBridgeCorridor,
  inWater,
  veliToWorld,
  type Solid,
} from '../../src/world/navigation/festivalSolids'
import { buildPlayerNav, createGroundSample } from '../../src/world/navigation/playerNav'
import { fenceSolids } from '../../src/world/fence/plan'
import { STAR_SPOTS } from '../../src/world/starhunt/spots'
import { PHOTO_SPOTS } from '../../src/world/photospots/sites'
import { STAGE_SITE } from '../../src/world/stage/site'

type Vec2 = readonly [number, number]

function distanceToSegment(px: number, pz: number, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len2 = dx * dx + dz * dz
  const k = len2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / len2)) : 0
  return Math.hypot(px - (a[0] + dx * k), pz - (a[1] + dz * k))
}

function distanceToPolyline(px: number, pz: number, line: readonly Vec2[]): number {
  let best = Infinity
  for (let i = 0; i + 1 < line.length; i += 1) best = Math.min(best, distanceToSegment(px, pz, line[i], line[i + 1]))
  return best
}

/**
 * Every 0.5 m over the walking surface, out to 1 cm inside each zone's edges
 * (exactly ON an edge, a world-to-frame round trip can land 3e-15 m outside).
 */
const SAMPLES: Vec2[] = (() => {
  const out: Vec2[] = []
  const inset = 0.01
  for (const zone of WATER_METRO_ZONES) {
    for (let s = zone.s0; s <= zone.s1 + 1e-9; s += 0.5) {
      for (let t = zone.t0; t <= zone.t1 + 1e-9; t += 0.5) {
        const si = Math.min(zone.s1 - inset, Math.max(zone.s0 + inset, s))
        const ti = Math.min(zone.t1 - inset, Math.max(zone.t0 + inset, t))
        out.push(fromWaterMetroFrame(si, ti))
      }
    }
  }
  return out
})()

/** The moored ferry's plan corners, world metres. */
const FERRY_CORNERS: Vec2[] = (() => {
  const out: Vec2[] = []
  for (const ds of [-WM_FERRY.beam / 2, WM_FERRY.beam / 2]) {
    for (const dt of [-WM_FERRY.length / 2, 0, WM_FERRY.length / 2]) {
      out.push(fromWaterMetroFrame(WM_FERRY.s + ds, WM_FERRY.t + dt))
    }
  }
  return out
})()

describe('where the Water Metro terminal stands', () => {
  it('ends inside aerial grid column L, short of M (x < 80), railings and all', () => {
    // The owner's brief (2026-12-24): a shorter walk, ending in cell L10.
    let maxX = -Infinity
    for (const zone of WATER_METRO_ZONES) {
      for (const s of [zone.s0, zone.s1]) maxX = Math.max(maxX, fromWaterMetroFrame(s, 0)[0])
    }
    for (const [s0, t0, s1, t1] of WATER_METRO_RAILS) {
      maxX = Math.max(maxX, fromWaterMetroFrame(s0, t0)[0] + WM_RAIL_RADIUS, fromWaterMetroFrame(s1, t1)[0] + WM_RAIL_RADIUS)
    }
    for (const p of [...WM_POSTS, ...WM_PILES]) maxX = Math.max(maxX, p.x + p.r)
    expect(maxX).toBeLessThanOrEqual(78)
    expect(maxX).toBeLessThan(80)
    // The pier's own walking length: hall, neck, gangway and pontoon.
    expect(PONTOON_S1).toBeLessThanOrEqual(24.4)
  })


  it('is to the RIGHT of the luxury jetty as seen from the promenade (down-frame, +z)', () => {
    // Looking east at the water, right is +z.
    expect(WATER_METRO_ROOT[1]).toBeGreaterThan(fromJettyFrame(0, 0)[1] + 40)
  })

  it('does not overlap the luxury jetty, and leaves open water between them', () => {
    for (const [x, z] of [...SAMPLES, ...FERRY_CORNERS]) {
      expect(inJettyFootprint(x, z, 20), `(${x.toFixed(1)}, ${z.toFixed(1)}) within 20 m of the jetty`).toBe(false)
    }
    // Nor the luxury jetty's berthed boats: the primary berth's hull centre.
    for (const berth of BERTHS) {
      const hull = berthHullCentre(berth, 8)
      for (const [x, z] of SAMPLES) expect(Math.hypot(x - hull[0], z - hull[1])).toBeGreaterThan(20)
    }
  })

  it('is clear of the bridge, the canal and the Pappanji island', () => {
    for (const [x, z] of [...SAMPLES, ...FERRY_CORNERS]) {
      expect(inBridgeCorridor(x, z, 10)).toBe(false)
      expect(z).toBeGreaterThan(CHANNEL_SOUTH_BANK_Z + 50)
      expect(Math.hypot(x - BRIDGE[0], z - BRIDGE[1])).toBeGreaterThan(80)
      const dx = Math.max(ISLAND_EXTENT.minX - x, 0, x - ISLAND_EXTENT.maxX)
      const dz = Math.max(ISLAND_EXTENT.minZ - z, 0, z - ISLAND_EXTENT.maxZ)
      expect(Math.hypot(dx, dz)).toBeGreaterThan(50)
    }
  })

  it('keeps every boat lane corridor clear: deck, piles and the moored ferry', () => {
    const points: Vec2[] = [...SAMPLES, ...FERRY_CORNERS, ...WM_PILES.map((p) => [p.x, p.z] as const)]
    BOAT_LANES.forEach((lane, i) => {
      // The corridor is the lane's half-width either side, plus a 3 m hull.
      const corridor = LANE_HALF_WIDTH[i] + 3
      let worst = Infinity
      for (const [x, z] of points) worst = Math.min(worst, distanceToPolyline(x, z, lane) - corridor)
      expect(worst, `lane ${i} margin`).toBeGreaterThan(5)
    })
  })

  it('keeps clear of the fence, the stage, photo spots and star-hunt stars', () => {
    const near = (x: number, z: number, r: number) =>
      SAMPLES.some((p) => Math.hypot(p[0] - x, p[1] - z) < r)
    for (const solid of fenceSolids() as Solid[]) {
      const x = solid.kind === 'capsule' ? (solid.ax + solid.bx) / 2 : solid.x
      const z = solid.kind === 'capsule' ? (solid.az + solid.bz) / 2 : solid.z
      expect(near(x, z, 5), 'fence').toBe(false)
    }
    for (const spot of PHOTO_SPOTS) expect(near(spot.x, spot.z, 6), spot.id).toBe(false)
    for (const star of STAR_SPOTS) expect(near(star.x, star.z, 4), star.id).toBe(false)
    const stage = veliToWorld(STAGE_SITE[0], STAGE_SITE[1])
    expect(near(stage[0], stage[1], 30)).toBe(false)
  })

  it('keeps any interaction spot well away from the luxury kiosk', () => {
    const kiosk = fromJettyFrame(KIOSK.s, KIOSK.t)
    expect(Math.hypot(WM_PASSPORT_SPOT.x - kiosk[0], WM_PASSPORT_SPOT.z - kiosk[1])).toBeGreaterThan(6)
  })
})

describe('the levels', () => {
  it('joins the promenade with a zero step, rooted on or inside the kerb', () => {
    expect(waterMetroHeightAt(WATER_METRO_ROOT[0], WATER_METRO_ROOT[1])).toBe(0)
    const kerb = buildRibbon(WALKWAY.map((p) => [p[0], p[1]] as const), 12, 2).right
    // Over the whole gate the kerb is at or seaward of the root: no sliver.
    for (const p of kerb) {
      if (Math.abs(p[1] - WATER_METRO_ROOT[1]) > HALL_HALF_WIDTH) continue
      expect(p[0]).toBeGreaterThanOrEqual(WATER_METRO_ROOT[0])
      expect(p[0] - WATER_METRO_ROOT[0]).toBeLessThan(1.5)
    }
  })

  it('floats the pontoon at a usable boarding height', () => {
    expect(WM_PONTOON_Y - WM_WATER_Y).toBeCloseTo(0.85, 9)
    const mid = fromWaterMetroFrame((PONTOON_S0 + PONTOON_S1) / 2, 0)
    expect(waterMetroHeightAt(mid[0], mid[1])).toBeCloseTo(WM_PONTOON_Y, 9)
  })

  it('walks from the gate to the pontoon with no step and no grade steeper than 1 : 5', () => {
    let prev = waterMetroHeightAt(...fromWaterMetroFrame(0, 0))!
    const step = 0.05
    for (let s = step; s <= PONTOON_S1; s += step) {
      const y = waterMetroHeightAt(...fromWaterMetroFrame(s, 0))
      expect(y, `no surface at s=${s.toFixed(2)}`).not.toBeNull()
      expect(Math.abs(y! - prev)).toBeLessThan(WM_MAX_STEP)
      expect(Math.abs(y! - prev) / step).toBeLessThanOrEqual(1 / 5 + 1e-6)
      prev = y!
    }
    expect(prev).toBeCloseTo(WM_PONTOON_Y, 9)
    // The gangway starts flush with the walkway.
    expect(waterMetroHeightAt(...fromWaterMetroFrame(GANGWAY_S0, 0))).toBe(0)
  })

  it('reports nothing off the structure', () => {
    expect(waterMetroHeightAt(...fromWaterMetroFrame(-1, 0))).toBeNull()
    expect(waterMetroHeightAt(...fromWaterMetroFrame(GANGWAY_S0 + 4, 4))).toBeNull()
    expect(waterMetroHeightAt(...fromWaterMetroFrame(PONTOON_S1 + 1, 0))).toBeNull()
  })
})

describe('railings', () => {
  it('rails every open edge; only the shore gate is open', () => {
    const covered = (x: number, z: number) =>
      WATER_METRO_RAILS.some(([s0, t0, s1, t1]) =>
        distanceToSegment(x, z, fromWaterMetroFrame(s0, t0), fromWaterMetroFrame(s1, t1)) <= WM_RAIL_RADIUS + 0.05,
      )
    let checked = 0
    let opened = 0
    for (const zone of WATER_METRO_ZONES) {
      const edges: [number, number, number, number, number, number][] = [
        // s0, t0, s1, t1, outward ds, outward dt
        [zone.s0, zone.t0, zone.s1, zone.t0, 0, -1],
        [zone.s0, zone.t1, zone.s1, zone.t1, 0, 1],
        [zone.s0, zone.t0, zone.s0, zone.t1, -1, 0],
        [zone.s1, zone.t0, zone.s1, zone.t1, 1, 0],
      ]
      for (const [s0, t0, s1, t1, ds, dt] of edges) {
        const len = Math.hypot(s1 - s0, t1 - t0)
        for (let d = 0.05; d < len - 0.05; d += 0.1) {
          const s = s0 + ((s1 - s0) * d) / len
          const t = t0 + ((t1 - t0) * d) / len
          const outside = fromWaterMetroFrame(s + ds * 0.05, t + dt * 0.05)
          if (inWaterMetroFootprint(outside[0], outside[1])) continue // a seam, not an edge
          if (Math.abs(s) < 1e-9 && ds < 0) continue // the shore gate
          // The boarding opening opposite the ferry's door (2026-12-25): no
          // rail, but the unseen stop at its lip must be there instead.
          if (ds > 0 && Math.abs(s - PONTOON_S1) < 1e-9 && Math.abs(t) < WM_BOARDING_HALF) {
            expect(WM_OPEN_EDGES.some(([a0, b0, a1, b1]) => a0 > PONTOON_S1 && a1 > PONTOON_S1 && Math.min(b0, b1) <= t && Math.max(b0, b1) >= t)).toBe(true)
            opened += 1
            continue
          }
          const at = fromWaterMetroFrame(s, t)
          expect(covered(at[0], at[1]), `open edge at s=${s.toFixed(2)} t=${t.toFixed(2)}`).toBe(true)
          checked += 1
        }
      }
    }
    expect(checked).toBeGreaterThan(500)
    expect(opened).toBeGreaterThan(90)
  })
})

describe('in the solid world and navigation', () => {
  const solids = buildFestivalSolids()

  it('publishes its rails, posts, counter, fare gates and seats as solids', () => {
    const railCaps = solids.filter(
      (s) => s.kind === 'capsule' && s.tag === 'railing' && inWaterMetroFootprint((s.ax + s.bx) / 2, (s.az + s.bz) / 2, 0.2),
    )
    expect(railCaps.length).toBeGreaterThanOrEqual(WATER_METRO_RAILS.length)
    for (const post of WM_POSTS) {
      expect(solids.some((s) => s.kind === 'circle' && s.x === post.x && s.z === post.z)).toBe(true)
    }
    for (const piece of WM_BOXES) {
      const at = fromWaterMetroFrame(piece.s, piece.t)
      expect(
        solids.some((s) => s.kind === 'box' && Math.abs(s.x - at[0]) < 1e-9 && Math.abs(s.z - at[1]) < 1e-9),
        piece.id,
      ).toBe(true)
    }
  })

  it('opens the promenade railing and the shore wall at its gate', () => {
    const blocking = solids.filter(
      (s): s is Extract<Solid, { kind: 'capsule' }> =>
        s.kind === 'capsule' && (s.tag === 'railing' || s.tag === 'shore'),
    )
    // Walk a line straight in through the gate, from the promenade to s = 6.
    for (const t of [-3, 0, 3]) {
      for (let s = -3; s <= 6; s += 0.1) {
        const [x, z] = fromWaterMetroFrame(s, t)
        const hit = blocking.some((c) => distanceToSegment(x, z, [c.ax, c.az], [c.bx, c.bz]) < c.r + 0.35)
        expect(hit, `blocked entering the gate at s=${s.toFixed(1)} t=${t}`).toBe(false)
      }
    }
  })

  it('is standable everywhere on it, at the published height, and not beside it', () => {
    const nav = buildPlayerNav()
    const ground = createGroundSample()
    for (const [x, z] of SAMPLES) {
      nav.groundAt(x, z, ground)
      expect(ground.standable, `(${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(true)
      expect(ground.y).toBeCloseTo(waterMetroHeightAt(x, z)!, 9)
    }
    // Water just off the pontoon, the walkway and the gangway: not standable.
    const pontoonMid = (PONTOON_S0 + PONTOON_S1) / 2
    for (const [s, t] of [
      [PONTOON_S1 + 1.5, 0],
      [GANGWAY_S0 + 4, 4],
      [pontoonMid, PONTOON_T1 + 2],
      [pontoonMid, PONTOON_T0 - 2],
    ] as const) {
      const [x, z] = fromWaterMetroFrame(s, t)
      expect(nav.groundAt(x, z, ground).standable, `s=${s} t=${t}`).toBe(false)
    }
  })

  it('can be walked from the promenade to the pontoon past the fare gates', () => {
    const nav = buildPlayerNav()
    // Down the middle lane between the two inner fare gates (t = 0).
    for (let s = -4; s <= PONTOON_S0 + 2; s += 0.25) {
      const [x, z] = fromWaterMetroFrame(s, 0)
      expect(nav.canStand(x, z), `cannot stand at s=${s.toFixed(2)}`).toBe(true)
    }
  })
})

describe('the ferry and the budget', () => {
  it('moors the ferry in open water, clear of the pontoon and every pile', () => {
    for (const [x, z] of FERRY_CORNERS) {
      expect(inWater(x, z), `ferry corner (${x.toFixed(1)}, ${z.toFixed(1)}) dry`).toBe(true)
      expect(inWaterMetroFootprint(x, z)).toBe(false)
    }
    for (const pile of WM_PILES) {
      const [s, t] = toWaterMetroFrame(pile.x, pile.z)
      const inside =
        Math.abs(s - WM_FERRY.s) < WM_FERRY.beam / 2 + pile.r && Math.abs(t - WM_FERRY.t) < WM_FERRY.length / 2 + pile.r
      expect(inside).toBe(false)
    }
    // Lies along the pontoon face, within its length.
    expect(WM_FERRY.t - WM_FERRY.length / 2).toBeGreaterThanOrEqual(PONTOON_T0)
    expect(WM_FERRY.t + WM_FERRY.length / 2).toBeLessThanOrEqual(PONTOON_T1)
  })

  it('costs at most eight draw calls (one of them night-only, three the instanced ferries) and a modest triangle count', () => {
    const budget = waterMetroBudget()
    expect(budget.drawCalls).toBeLessThanOrEqual(8)
    // The night dress is a small mesh: LED bars, panes and a few fans.
    expect(budget.nightTriangles).toBeGreaterThan(100)
    expect(budget.nightTriangles).toBeLessThan(1_000)
    expect(budget.triangles).toBeGreaterThan(500)
    expect(budget.triangles).toBeLessThan(25_000)
    // Built where the contract says: nothing landward of the promenade, nothing past the ferry.
    expect(budget.bounds.minX).toBeGreaterThan(WATER_METRO_ROOT[0] - 1)
    expect(budget.bounds.maxX).toBeLessThan(WM_FERRY.x + WM_FERRY.beam / 2 + 1)
    expect(budget.bounds.maxY).toBeLessThan(8)
  })
})

describe('the moored Kochi Water Metro ferry', () => {
  /** The ferry's merged hull and cabin, placed in the world as the component places it at rest. */
  const world = (() => {
    const geometry = merge(ferryParts().structure)
    const m = new Matrix4().makeRotationY(WM_FERRY.yaw).setPosition(WM_FERRY.x, WM_WATER_Y, WM_FERRY.z)
    geometry.applyMatrix4(m)
    geometry.computeBoundingBox()
    const box = geometry.boundingBox!
    const pos = geometry.getAttribute('position')
    const local = merge(ferryParts().structure)
    local.computeBoundingBox()
    return { geometry, box, pos, local: local.boundingBox! }
  })()

  it('is the shortened boat: 18 m long, 6 m in the beam (the same 3 : 1)', () => {
    expect(WM_FERRY.length).toBe(18)
    expect(WM_FERRY.beam).toBe(6)
    // Measured off the geometry: bow to stern along +t (world z), beam across s (world x).
    expect(world.local.max.z - world.local.min.z).toBeCloseTo(18, 1)
    const beam = world.local.max.x - world.local.min.x
    expect(beam).toBeGreaterThan(5.8)
    expect(beam).toBeLessThan(6.5) // 6 m hull plus the fenders
    // The wheelhouse keeps its size; the door stays aft of it, on the cabin.
    expect(FERRY_DOOR_Z + FERRY_DOOR_WIDTH / 2).toBeLessThan(WM_FERRY.length / 2 - 6.5)
    // Bow north, along the pontoon.
    const bow = new Vector3(0, 0, 1).applyAxisAngle(new Vector3(0, 1, 0), WM_FERRY.yaw)
    expect(bow.z).toBeCloseTo(-1, 6)
  })

  it('sits AT the waterline: hulls in the water to their draught, decks clear of it', () => {
    expect(world.box.min.y).toBeCloseTo(WM_WATER_Y - FERRY_DRAUGHT, 3)
    expect(FERRY_DRAUGHT).toBeGreaterThan(0.6)
    expect(FERRY_DRAUGHT).toBeLessThan(1.3)
    // The bob is clamped to +-0.3 m, so the hull never lifts clear nor floods.
    expect(FERRY_DRAUGHT).toBeGreaterThan(0.3 + 0.3)
    // Not a skyscraper: wheelhouse mast under 7 m over the water.
    expect(world.box.max.y - WM_WATER_Y).toBeLessThan(7)
    expect(world.box.max.y - WM_WATER_Y).toBeGreaterThan(3.5)
  })

  it('lies alongside the pontoon without touching it, its roof or its piles', () => {
    // World x is s + root (s due east). Nothing of the boat landward of the pontoon face.
    const [faceX] = fromWaterMetroFrame(PONTOON_S1, 0)
    expect(world.box.min.x).toBeGreaterThan(faceX + 0.3) // the pontoon's fenders are 0.24 m
    expect(world.box.min.x).toBeLessThan(faceX + 1) // but alongside, not adrift
    // Above the pontoon roof's eave level, the boat stays clear of its overhang (face + 0.6 m).
    const eaveY = WM_PONTOON_Y + 3.0
    for (let i = 0; i < world.pos.count; i += 1) {
      if (world.pos.getY(i) < eaveY - 0.3) continue
      expect(world.pos.getX(i)).toBeGreaterThan(faceX + 0.6 + 0.3)
    }
    // Lengthwise inside the pontoon, with a door opposite the gangway mouth.
    const [, zN] = fromWaterMetroFrame(0, PONTOON_T1)
    const [, zS] = fromWaterMetroFrame(0, PONTOON_T0)
    expect(world.box.min.z).toBeGreaterThanOrEqual(zN - 1e-6)
    expect(world.box.max.z).toBeLessThanOrEqual(zS + 1e-6)
    const doorT = WM_FERRY.t + FERRY_DOOR_Z
    expect(Math.abs(doorT)).toBeLessThan(FERRY_DOOR_WIDTH)
    for (const pile of WM_PILES) {
      const inPlan = pile.x > world.box.min.x - pile.r && pile.x < world.box.max.x + pile.r &&
        pile.z > world.box.min.z - pile.r && pile.z < world.box.max.z + pile.r
      expect(inPlan, `pile at (${pile.x.toFixed(1)}, ${pile.z.toFixed(1)})`).toBe(false)
    }
  })

  it('is drawn in the game scene and on the aerial map, and nothing opaque lies over its waterline', () => {
    const root = new URL('../../', import.meta.url)
    const read = (f: string) => readFileSync(new URL(f, root), 'utf8')
    expect(read('src/world/Scene.tsx')).toMatch(/<WaterMetroTerminal\b/)
    expect(read('src/world/map/MapWorld.tsx')).toMatch(/<WaterMetroTerminal\b/)
    const component = read('src/world/marine/watermetro/WaterMetroTerminal.tsx')
    // The ferry and its glass/lights are drawn for the whole fleet, instanced.
    expect(component).toMatch(/geometry: built\.ferry\b/)
    expect(component).toMatch(/geometry: built\.windows\b/)
    expect(component).toMatch(/<FerryFleet parts=\{fleetParts\}/)
    // The terrain's horizon sea once lay 2.1 m above the real water and hid the hulls.
    const sea = /const SEA_Y = (-?[\d.]+)/.exec(read('src/world/city/Terrain.tsx'))
    expect(sea, 'Terrain SEA_Y').not.toBeNull()
    expect(Number(sea![1])).toBeLessThan(WM_WATER_Y - 0.3)
  })
})

describe('the terminal and the ferry at night', () => {
  it('leaves the day exactly as it was: the night mesh adds nothing and is not even drawn', () => {
    const day = waterMetroNightLevels(0)
    expect(day.nightMesh).toBe(0)
    expect(day.nightVisible).toBe(false)
    // The day values the terminal has always had.
    expect(day.glow).toBeCloseTo(0.82, 6)
    expect(day.windows).toBeCloseTo(0.035, 6)
    expect(day.solidEmissive).toBeCloseTo(0.08, 6)
    expect(day.sign).toBeCloseTo(0.12, 6)
    expect(day.lampOpacity).toBeCloseTo(0.12, 6)
    expect(day.lampSize).toBeCloseTo(0.4, 6)
    const materials = createWaterMetroMaterials()
    applyWaterMetroNight(materials, 0)
    expect(materials.night.color.r + materials.night.color.g + materials.night.color.b).toBe(0)
    // Additive and unlit: black adds nothing to the frame.
    expect(materials.night.blending).toBe(AdditiveBlending)
    expect(materials.night.depthWrite).toBe(false)
  })

  it('lights up after dark: night mesh on, glass, boards and lamps brighter', () => {
    const day = waterMetroNightLevels(0)
    const night = waterMetroNightLevels(1)
    expect(night.nightVisible).toBe(true)
    expect(night.nightMesh).toBe(1)
    expect(night.windows).toBeGreaterThan(1)
    expect(night.glow).toBeGreaterThan(day.glow)
    expect(night.sign).toBeGreaterThan(1)
    expect(night.solidEmissive).toBeGreaterThan(day.solidEmissive)
    expect(night.lampOpacity).toBeCloseTo(1, 6)
    expect(night.lampSize).toBeGreaterThan(day.lampSize)
    // Monotonic through dusk, and clamped outside 0..1.
    let previous = -1
    for (let n = 0; n <= 1.0001; n += 0.1) {
      const level = waterMetroNightLevels(n)
      expect(level.windows).toBeGreaterThan(previous)
      previous = level.windows
    }
    expect(waterMetroNightLevels(2)).toEqual(night)
    expect(waterMetroNightLevels(-1)).toEqual(day)
  })

  it('never recompiles at dusk: only material values change, never a define or a program key', () => {
    const materials = createWaterMetroMaterials()
    const key = (m: { defines?: Record<string, unknown>; vertexColors: boolean; transparent: boolean; blending: number; toneMapped: boolean }) =>
      JSON.stringify([m.defines ?? null, m.vertexColors, m.transparent, m.blending, m.toneMapped])
    const before = Object.values(materials).map(key)
    const versions = Object.values(materials).map((m) => m.version)
    for (const n of [0, 0.3, 0.7, 1]) applyWaterMetroNight(materials, n)
    expect(Object.values(materials).map(key)).toEqual(before)
    // `needsUpdate` bumps `version`, which is what forces a program rebuild.
    expect(Object.values(materials).map((m) => m.version)).toEqual(versions)
  })

  it('has the night dress where it belongs, bright enough to bloom but not to blow out', () => {
    const geometry = terminalNightGeometry()
    const pos = geometry.getAttribute('position')
    const col = geometry.getAttribute('color')
    expect(pos.count % 3).toBe(0)
    let maxLevel = 0
    for (let i = 0; i < pos.count; i += 1) {
      // Inside the terminal's built extent: shore root to just past the pontoon roof.
      expect(pos.getX(i)).toBeGreaterThan(WATER_METRO_ROOT[0] - 1)
      expect(pos.getX(i)).toBeLessThan(fromWaterMetroFrame(PONTOON_S1 + 0.8, 0)[0])
      expect(pos.getY(i)).toBeLessThan(8)
      maxLevel = Math.max(maxLevel, col.getX(i), col.getY(i), col.getZ(i))
    }
    // The LED lines reach the bloom (night threshold 0.75) like the jetty's
    // lamp glow (emissive 2.0) does, and stay at or under it.
    expect(maxLevel).toBeGreaterThan(1)
    expect(maxLevel).toBeLessThanOrEqual(2.05)
    // The big glazed areas sit under the threshold so the hall glows, not flares.
    expect(WM_NIGHT_LIGHT.pane[1]).toBeLessThan(0.75)
    expect(WM_NIGHT_LIGHT.pool[1]).toBeLessThan(0.75)
    geometry.dispose()
  })

  it("lights the ferry's navigation lights in its own (local) glass mesh, port red to port", () => {
    const glow = merge(ferryParts().glow)
    const pos = glow.getAttribute('position')
    const col = glow.getAttribute('color')
    let red = 0
    let green = 0
    for (let i = 0; i < pos.count; i += 1) {
      // Bright red: x > 0 is port (facing +z, the bow, with y up).
      if (col.getX(i) > 1 && col.getY(i) < 0.2) {
        expect(pos.getX(i)).toBeGreaterThan(0)
        red += 1
      }
      if (col.getY(i) > 1 && col.getX(i) < 0.2) {
        expect(pos.getX(i)).toBeLessThan(0)
        green += 1
      }
    }
    expect(red).toBeGreaterThan(0)
    expect(green).toBeGreaterThan(0)
    expect(FERRY_LIGHTS.masthead[1]).toBeGreaterThan(1)
    glow.dispose()
  })

  it('draws the night mesh in the component and offers its lamps to the water', () => {
    const root = new URL('../../', import.meta.url)
    const component = readFileSync(new URL('src/world/marine/watermetro/WaterMetroTerminal.tsx', root), 'utf8')
    expect(component).toMatch(/geometry=\{built\.night\}/)
    expect(component).toMatch(/registerReflectors\('water-metro'/)
    // No real lights: emissive materials and the bloom only.
    expect(component).not.toMatch(/<(point|spot|directional|ambient|hemisphere|rectArea)Light\b/)
    expect(component).not.toMatch(/new (Point|Spot|Directional|Ambient|Hemisphere|RectArea)Light\b/)
  })
})

describe('the ferry looks like the real Kochi Water Metro boat', () => {
  /** True if some vertex of `geometry` carries `hex` (as merged: linear, within a hair). */
  const hasColour = (geometry: BufferGeometry, hex: string) => {
    const want = new Color(hex)
    const col = geometry.getAttribute('color')
    for (let i = 0; i < col.count; i += 1) {
      if (Math.abs(col.getX(i) - want.r) + Math.abs(col.getY(i) - want.g) + Math.abs(col.getZ(i) - want.b) < 1e-3) return true
    }
    return false
  }

  it('fits one ferry in three draw calls and under 8k triangles', () => {
    const budget = ferryBudget()
    expect(FERRY_DRAW_CALLS).toBe(3)
    expect(budget.drawCalls).toBeLessThanOrEqual(4)
    expect(budget.triangles).toBeLessThanOrEqual(8_000)
    // Detailed enough to carry the livery and the interior.
    expect(budget.structure).toBeGreaterThan(2_500)
    expect(budget.glass).toBeGreaterThan(0)
    expect(budget.glow).toBeGreaterThan(0)
  })

  it('wears the livery: violet hull, white cabin, blue wheelhouse and wave, magenta stripe, turquoise seats inside', () => {
    const structure = merge(ferryParts().structure)
    for (const key of ['hull', 'hullDark', 'cabin', 'blue', 'wave', 'waveLight', 'magenta', 'fender', 'buoy', 'seat', 'handle', 'lettering'] as const) {
      expect(hasColour(structure, FERRY_PALETTE[key]), key).toBe(true)
    }
    // Violet: blue and red over green; the wheelhouse: blue well over red.
    const hull = new Color(FERRY_PALETTE.hull)
    expect(hull.b).toBeGreaterThan(hull.g)
    expect(hull.r).toBeGreaterThan(hull.g)
    const blue = new Color(FERRY_PALETTE.blue)
    expect(blue.b).toBeGreaterThan(blue.r * 2)
    const seat = new Color(FERRY_PALETTE.seat)
    expect(seat.g).toBeGreaterThan(seat.r * 2)
    structure.dispose()
  })

  it('keeps its interior inside the cabin and its glass in one transparent material', () => {
    const glass = merge(ferryParts().glass)
    glass.computeBoundingBox()
    // Panes stay within the hull plan, and above the deck.
    expect(glass.boundingBox!.min.y).toBeGreaterThan(1.3)
    expect(Math.max(-glass.boundingBox!.min.x, glass.boundingBox!.max.x)).toBeLessThan(WM_FERRY.beam / 2)
    glass.dispose()
    const materials = createWaterMetroMaterials()
    expect(materials.glass.transparent).toBe(true)
    expect(materials.glass.depthWrite).toBe(false)
    applyWaterMetroNight(materials, 0)
    const dayOpacity = materials.glass.opacity
    expect(dayOpacity).toBeGreaterThan(0.3)
    expect(dayOpacity).toBeLessThan(0.9)
    expect(materials.glass.emissiveIntensity).toBe(0)
    applyWaterMetroNight(materials, 1)
    expect(materials.glass.emissiveIntensity).toBeGreaterThan(0)
    expect(materials.glass.opacity).toBeLessThan(dayOpacity)
    for (const m of Object.values(materials)) m.dispose()
    // The bench rows fit the cabin floor, clear of the aisle.
    const { cabin, aisle } = FERRY_WALK_AREAS
    expect(aisle.x1 - aisle.x0).toBeGreaterThan(0.7)
    expect(cabin.x1).toBeLessThan(WM_FERRY.beam / 2)
  })

  it('opens its boarding doors opposite the gangway, on both sides', () => {
    expect(FERRY_DOORS).toHaveLength(2)
    for (const door of FERRY_DOORS) {
      expect(door.z).toBe(FERRY_DOOR_Z)
      expect(door.width).toBe(FERRY_DOOR_WIDTH)
      expect(Math.abs(door.sheerX)).toBeCloseTo(WM_FERRY.beam / 2, 9)
    }
    // +x is the side against the pontoon: the port door faces it.
    expect(FERRY_DOORS.find((d) => d.side === 'port')!.x).toBeGreaterThan(0)
    // The door's middle lies opposite the gangway mouth (t = 0).
    expect(Math.abs(WM_FERRY.t + FERRY_DOOR_Z)).toBeLessThan(FERRY_DOOR_WIDTH / 2)
  })
})
