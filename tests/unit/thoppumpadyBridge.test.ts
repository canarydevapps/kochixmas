/**
 * Thoppumpady Bridge (src/world/bridges/thoppumpady): on the owner's two map
 * pins, walkable end to end, landed on dry ground both sides, clear over the
 * water, and inside its draw-call budget.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  AXIS_X,
  CLEAR_HALF_WIDTH,
  DECK_Y,
  LENGTH,
  LIFT_SPAN,
  NAV_HEADROOM,
  NORTH_FOOT_Z,
  SOUTH_FOOT_Z,
  STATIONS,
  THOPPUMPADY_LANDINGS,
  THOPPUMPADY_PINS,
  WATER_Y,
  deckSurfaceAt,
  thoppumpadyHeightAt,
} from '../../src/world/bridges/thoppumpady/thoppumpadySite'
import { TOWER } from '../../src/world/bridges/thoppumpady/thoppumpadySite'
import {
  PORTAL_HEADROOM,
  THOPPUMPADY_DRAW_CALLS,
  buildThoppumpadyGeometry,
  triangleCount,
} from '../../src/world/bridges/thoppumpady/thoppumpadyGeometry'
import {
  THOPPUMPADY_LED,
  buildThoppumpadyLeds,
  thoppumpadyLedDots,
} from '../../src/world/bridges/thoppumpady/thoppumpadyLeds'
import { CANAL_RECT, BOAT_LANES, LANE_HALF_WIDTH } from '../../src/world/marine/composition'
import { CHANNEL_AIR_DRAFT } from '../../src/world/marine/boats/craft'
import { onLand } from '../../src/world/city/extent'
import { inWater } from '../../src/world/navigation/festivalSolids'
import { buildPlayerNav, createGroundSample, createPlayerMove } from '../../src/world/navigation/playerNav'
import { fencedLandAt } from '../../src/world/fence/plan'

describe('Thoppumpady Bridge', () => {
  it('runs between the two pinned map points', () => {
    expect(Math.hypot(AXIS_X - THOPPUMPADY_PINS.south[0], SOUTH_FOOT_Z - THOPPUMPADY_PINS.south[1])).toBeLessThan(1)
    expect(Math.hypot(AXIS_X - THOPPUMPADY_PINS.north[0], NORTH_FOOT_Z - THOPPUMPADY_PINS.north[1])).toBeLessThan(1)
    expect(THOPPUMPADY_PINS.south).toEqual([-126.3, -137.5])
    expect(THOPPUMPADY_PINS.north).toEqual([-126.7, -175.5])
    expect(LENGTH).toBeCloseTo(38, 6)
  })

  it('crosses the canal and lands on dry ground, inside the right fence, on both sides', () => {
    const south = Math.max(...CANAL_RECT.map((p) => p[1]))
    const north = Math.min(...CANAL_RECT.map((p) => p[1]))
    expect(SOUTH_FOOT_Z).toBeGreaterThan(south)
    expect(NORTH_FOOT_Z).toBeLessThan(north)
    for (const z of [SOUTH_FOOT_Z, NORTH_FOOT_Z]) {
      for (const dx of [-CLEAR_HALF_WIDTH, 0, CLEAR_HALF_WIDTH]) {
        expect(onLand(AXIS_X + dx, z)).toBe(true)
        expect(inWater(AXIS_X + dx, z)).toBe(false)
      }
    }
    expect(fencedLandAt(AXIS_X, SOUTH_FOOT_Z + 1)).toBe('treeSide')
    expect(fencedLandAt(AXIS_X, NORTH_FOOT_Z - 1)).toBe('partySide')
    // The ramp meets the ground at its foot with no step.
    expect(deckSurfaceAt(0)).toBe(0)
    expect(deckSurfaceAt(LENGTH)).toBe(0)
    // Landings published for the breakwater: one per bank, each covering the
    // foot and the bank line.
    expect(THOPPUMPADY_LANDINGS).toHaveLength(2)
    for (const l of THOPPUMPADY_LANDINGS) {
      const bank = l.bank === 'south' ? south : north
      expect(l.minZ).toBeLessThan(bank)
      expect(l.maxZ).toBeGreaterThan(bank)
      expect(l.minX).toBeLessThan(AXIS_X - CLEAR_HALF_WIDTH)
      expect(l.maxX).toBeGreaterThan(AXIS_X + CLEAR_HALF_WIDTH)
    }
  })

  it('is walkable end to end by the player, with no step bigger than a ramp frame', () => {
    const nav = buildPlayerNav()
    const ground = createGroundSample()
    // Standable all along the centreline and near both parapets, over the water too.
    for (let z = SOUTH_FOOT_Z; z >= NORTH_FOOT_Z; z -= 0.25) {
      for (const dx of [-2, 0, 2]) {
        nav.groundAt(AXIS_X + dx, z, ground)
        expect(ground.standable, `z=${z}`).toBe(true)
        expect(ground.y).toBeCloseTo(thoppumpadyHeightAt(AXIS_X + dx, z)!, 9)
      }
    }
    // Walk it at a sprint from 3 m short of the south foot to past the north one.
    const out = createPlayerMove()
    const R = 0.3
    let x = AXIS_X
    let z = SOUTH_FOOT_Z + 3
    let previousY = 0
    let worst = 0
    let maxY = 0
    for (let i = 0; i < 2000 && z > NORTH_FOOT_Z - 3; i += 1) {
      nav.move(x, z, 0, -5.4 / 60, R, out)
      expect(out.blocked, `blocked at z=${z.toFixed(2)}`).toBe(false)
      worst = Math.max(worst, Math.abs(out.y - previousY))
      maxY = Math.max(maxY, out.y)
      previousY = out.y
      x = out.x
      z = out.z
    }
    expect(z).toBeLessThanOrEqual(NORTH_FOOT_Z - 3)
    expect(maxY).toBeCloseTo(DECK_Y, 6)
    expect(worst).toBeLessThan(0.05)
    // And back again, south.
    for (let i = 0; i < 2000 && z < SOUTH_FOOT_Z + 3; i += 1) {
      nav.move(x, z, 0, 5.4 / 60, R, out)
      x = out.x
      z = out.z
    }
    expect(z).toBeGreaterThanOrEqual(SOUTH_FOOT_Z + 3)
  })

  it('keeps a body on the deck: the parapets stop a sideways walk over the water', () => {
    const nav = buildPlayerNav()
    const out = createPlayerMove()
    const R = 0.3
    const zMid = (SOUTH_FOOT_Z + NORTH_FOOT_Z) / 2
    for (const dir of [-1, 1]) {
      let x = AXIS_X
      for (let i = 0; i < 120; i += 1) {
        nav.move(x, zMid, (dir * 5.4) / 60, 0, R, out)
        x = out.x
        expect(out.onBridge).toBe(true)
      }
      expect(Math.abs(x - AXIS_X)).toBeLessThanOrEqual(CLEAR_HALF_WIDTH + 0.01)
    }
  })

  it('leaves headroom over the water for every canal boat, and no lane needs it', () => {
    expect(LIFT_SPAN.soffitY - WATER_Y).toBeCloseTo(NAV_HEADROOM, 9)
    expect(NAV_HEADROOM).toBeGreaterThan(CHANNEL_AIR_DRAFT + 1)
    expect(PORTAL_HEADROOM).toBeGreaterThan(5)
    // Towers about 3-4x the deck's height over the water, as in the photos.
    const ratio = (TOWER.topY - WATER_Y) / (DECK_Y - WATER_Y)
    expect(ratio).toBeGreaterThan(3)
    expect(ratio).toBeLessThan(4.5)
    // The lift span is over the canal, between the tower piers, and the two
    // lift towers stand at the middle of the bridge ("towers in centre").
    expect(STATIONS.liftStart).toBeGreaterThan(STATIONS.southBank)
    expect(STATIONS.liftEnd).toBeLessThan(STATIONS.northBank)
    expect((STATIONS.pierSouth + STATIONS.pierNorth) / 2).toBeCloseTo(LENGTH / 2, 6)
    for (const u of STATIONS.piers) {
      expect(u).toBeGreaterThan(STATIONS.southBank)
      expect(u).toBeLessThan(STATIONS.northBank)
    }
    // No boat lane's corridor comes within 20 m of the bridge.
    BOAT_LANES.forEach((lane, i) => {
      for (const p of lane) {
        expect(Math.abs(p[0] - AXIS_X) - LANE_HALF_WIDTH[i], `lane ${i}`).toBeGreaterThan(20)
      }
    })
  })

  it('stays inside its draw-call and triangle budget with no real lights', () => {
    const built = buildThoppumpadyGeometry()
    const tris = triangleCount(built.structure) + triangleCount(built.glow) + triangleCount(built.sign)
    expect(tris).toBeGreaterThan(1000)
    expect(tris).toBeLessThan(12000)
    const src = readFileSync(new URL('../../src/world/bridges/thoppumpady/ThoppumpadyBridge.tsx', import.meta.url), 'utf8')
    const meshes = (src.match(/<(mesh|points|instancedMesh|lineSegments|line|sprite)\b/g) ?? []).length
    expect(meshes).toBeLessThanOrEqual(THOPPUMPADY_DRAW_CALLS)
    expect(THOPPUMPADY_DRAW_CALLS).toBeLessThanOrEqual(4)
    // The festive LEDs are ONE draw call: a single Points set.
    expect((src.match(/<points\b/g) ?? []).length).toBe(1)
    expect(src).not.toMatch(/<(point|spot|directional|ambient|hemisphere)Light/)
    for (const g of [built.structure, built.glow, built.sign]) {
      for (const v of g.getAttribute('position').array) expect(Number.isFinite(v)).toBe(true)
      g.dispose()
    }
  })

  describe('festive LED strips', () => {
    const dots = thoppumpadyLedDots()
    const uOf = (z: number) => LENGTH / 2 - z
    const pitch = THOPPUMPADY_LED.spacing

    /** Asserts the dots cover [from, to] along `key` with no gap over 1.5 pitches. */
    const covers = (values: number[], from: number, to: number, what: string) => {
      const sorted = [...values].sort((a, b) => a - b)
      expect(sorted.length, what).toBeGreaterThan(10)
      expect(sorted[0], `${what} start`).toBeLessThanOrEqual(from + pitch)
      expect(sorted[sorted.length - 1], `${what} end`).toBeGreaterThanOrEqual(to - pitch)
      let worst = 0
      for (let i = 1; i < sorted.length; i += 1) worst = Math.max(worst, sorted[i] - sorted[i - 1])
      expect(worst, `${what} gap`).toBeLessThanOrEqual(pitch * 1.5)
    }

    it('runs along both sides, parapet top and deck edge, foot to foot over the ramps', () => {
      for (const kind of ['rail', 'deckEdge'] as const) {
        for (const side of [-1, 1] as const) {
          const run = dots.filter((d) => d.kind === kind && d.side === side)
          covers(run.map((d) => uOf(d.z)), 0, LENGTH, `${kind} ${side}`)
          for (const d of run) {
            // On its own side of the bridge, following the deck's profile.
            expect(Math.sign(d.x)).toBe(side)
            const u = uOf(d.z)
            const rise = d.y - deckSurfaceAt(u)
            if (kind === 'rail') expect(rise).toBeGreaterThan(1.0)
            else expect(Math.abs(rise)).toBeLessThan(0.15)
          }
        }
      }
    })

    it('climbs every tower upright and outlines the top, along and across', () => {
      const legs = dots.filter((d) => d.kind === 'leg')
      const columns = new Map<string, number[]>()
      for (const d of legs) {
        const key = `${d.x.toFixed(2)},${d.z.toFixed(2)}`
        columns.set(key, [...(columns.get(key) ?? []), d.y])
      }
      // Four legs a tower, two towers, two corners a leg.
      expect(columns.size).toBe(16)
      for (const [key, ys] of columns) covers(ys, DECK_Y + 0.2, TOWER.topY - 0.12, `leg ${key}`)

      const high = dots.filter((d) => d.y > TOWER.topY - TOWER.girderDepth - 0.3)
      // Along both top girders, tower to tower.
      for (const side of [-1, 1] as const) {
        const chord = high.filter((d) => d.kind === 'chord' && d.side === side && d.y > TOWER.topY - 0.3)
        covers(chord.map((d) => uOf(d.z)), STATIONS.pierSouth - TOWER.alongHalf, STATIONS.pierNorth + TOWER.alongHalf, `top chord ${side}`)
      }
      // Across the road at the top, leg line to leg line.
      const across = high.filter((d) => d.kind === 'across')
      expect(Math.min(...across.map((d) => d.x))).toBeLessThan(-TOWER.v + 0.3)
      expect(Math.max(...across.map((d) => d.x))).toBeGreaterThan(TOWER.v - 0.3)
      // And the overhead portal frames, both towers.
      const portal = dots.filter((d) => d.kind === 'portal')
      expect(new Set(portal.map((d) => Math.sign(d.z))).size).toBe(2)
      expect(dots.some((d) => d.kind === 'girder')).toBe(true)
    })

    it('is one Points geometry of a few thousand small dots, animated by attributes', () => {
      const g = buildThoppumpadyLeds()
      const n = g.getAttribute('position').count
      expect(n).toBe(dots.length)
      expect(n).toBeGreaterThan(2000)
      expect(n).toBeLessThan(5000)
      expect(g.getAttribute('aRun').count).toBe(n)
      expect(g.getAttribute('aSeed').count).toBe(n)
      for (const v of g.getAttribute('position').array) expect(Number.isFinite(v)).toBe(true)
      expect(THOPPUMPADY_LED.spacing).toBeLessThanOrEqual(0.2)
      expect(THOPPUMPADY_LED.size).toBeLessThanOrEqual(0.1)
      g.dispose()
    })
  })
})
