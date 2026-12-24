/**
 * THE SOUTH FRONTAGE.
 *
 * The owner cut the empty south end of Tree Side (map rows 17-20, z > +20) and
 * asked for the promenade to "go round" with water under it, so the cut edge
 * is a waterfront. These hold that:
 *
 *   - the walkway turns the corner and runs west along the new south shore,
 *     with the water on its right the whole way;
 *   - every metre of it is dry land, and the water starts just past its sea
 *     wall, as on the east side;
 *   - the sea-wall railing runs the whole frontage and round the corner, and a
 *     player pushing at the water from the paving stays on the paving;
 *   - a player can walk it end to end, round the corner and on up the
 *     promenade;
 *   - there is no dry land left south of it;
 *   - the Tree Side fence comes down to that water west of the frontage, so
 *     the frontage is inside it.
 */

import { describe, expect, it } from 'vitest'

import { LAND_CORE, LAND_OUTER, onLand } from '../../src/world/city/extent'
import { OPEN_WATER, WALKWAY } from '../../src/world/marine/composition'
import { buildRibbon, WALKWAY_WIDTH } from '../../src/world/marine/walkway/paving'
import { FENCE, insideFence } from '../../src/world/fence/plan'
import { buildFestivalSolids, inWater, type Solid } from '../../src/world/navigation/festivalSolids'
import { PLAYER_RADIUS, buildPlayerNav, createPlayerMove } from '../../src/world/navigation/playerNav'
import { STAR_SPOTS } from '../../src/world/starhunt/spots'

type P = readonly [number, number]

const ribbon = buildRibbon(WALKWAY.map((p) => [p[0], p[1]] as P), WALKWAY_WIDTH, 2)
const HALF = WALKWAY_WIDTH / 2

/** The frontage and its corner: every station south of where it joins the old line. */
const CORNER_END_Z = -6
const frontStations = ribbon.stations
  .map((s, i) => ({ s, i }))
  .filter(({ s }) => s.z > CORNER_END_Z + 0.01)

const WEST_END = WALKWAY[0]

const nav = buildPlayerNav()
const out = createPlayerMove()

function capsuleDistance(s: Solid, x: number, z: number): number {
  if (s.kind !== 'capsule') return Infinity
  const ex = s.bx - s.ax
  const ez = s.bz - s.az
  const l2 = ex * ex + ez * ez
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - s.ax) * ex + (z - s.az) * ez) / l2)) : 0
  return Math.hypot(x - (s.ax + ex * t), z - (s.az + ez * t)) - s.r
}

describe('the walkway goes round', () => {
  it('starts at the west end of the frontage, heads east, and turns north up the promenade', () => {
    const [a, b] = [WALKWAY[0], WALKWAY[1]]
    // Due east along the south shore.
    expect(b[0] - a[0]).toBeGreaterThan(100)
    expect(Math.abs(b[1] - a[1])).toBeLessThan(1)
    // In map row 16 (z 0..20): paving from z = 8 to 20.
    expect(a[1] - HALF).toBeGreaterThanOrEqual(0)
    expect(a[1] + HALF).toBeLessThanOrEqual(20 + 1e-9)
    // The corner turns a quarter turn, never sharper than the builder allows.
    const corner = frontStations.map(({ s }) => s)
    const first = corner[0]
    const last = corner[corner.length - 1]
    expect(Math.abs(first.tz)).toBeLessThan(0.02)
    expect(first.tx).toBeGreaterThan(0.99)
    expect(last.tz).toBeLessThan(-0.99)
    for (let i = 1; i + 1 < WALKWAY.length; i += 1) {
      const p = WALKWAY[i - 1]
      const q = WALKWAY[i]
      const r = WALKWAY[i + 1]
      const l1 = Math.hypot(q[0] - p[0], q[1] - p[1])
      const l2 = Math.hypot(r[0] - q[0], r[1] - q[1])
      const turn = Math.abs(
        Math.atan2((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]),
          (q[0] - p[0]) * (r[0] - q[0]) + (q[1] - p[1]) * (r[1] - q[1])),
      )
      if (turn < 1e-6) continue
      // Equivalent radius of the vertex: the shorter chord over 2 tan(turn / 2).
      expect(Math.min(l1, l2) / (2 * Math.tan(turn / 2))).toBeGreaterThan(HALF)
    }
  })

  it('is dry land under every metre of paving, frontage and corner', () => {
    expect(frontStations.length).toBeGreaterThan(60)
    expect(ribbon.foldRisk).toBe(false)
    for (const { s } of frontStations) {
      for (const k of [-0.95, -0.5, 0, 0.5, 0.95]) {
        // Across the paving: (-tz, tx) is the right of travel.
        const x = s.x + -s.tz * k * HALF
        const z = s.z + s.tx * k * HALF
        expect(onLand(x, z), `(${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(true)
        expect(inWater(x, z), `(${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(false)
      }
    }
  })

  it('has the water on its right, just past the sea wall, the whole way round', () => {
    for (const { s } of frontStations) {
      // Right of travel, in this +z-south frame, is (-tz, tx).
      const nx = -s.tz
      const nz = s.tx
      // 3 m past the kerb: the 2 m berm, then water.
      expect(inWater(s.x + nx * (HALF + 3), s.z + nz * (HALF + 3))).toBe(true)
      // And the land side is not water.
      expect(inWater(s.x - nx * (HALF + 3), s.z - nz * (HALF + 3))).toBe(false)
    }
  })
})

describe('the removed land', () => {
  it('is water now: no dry ground south of the frontage anywhere across the land', () => {
    const dry: string[] = []
    for (let x = LAND_OUTER.minX; x <= LAND_OUTER.maxX; x += 2) {
      for (let z = 22.5; z <= 110; z += 2) {
        if (onLand(x, z) && !inWater(x, z)) dry.push(`(${x}, ${z})`)
      }
    }
    expect(dry.slice(0, 5)).toEqual([])
  })

  it('took rows 17-20 off the land: the guaranteed land ends inside row 17 and it is all under water', () => {
    // The frontage sets the land's south edge now (its kerb at z = 20, plus
    // the 16 m margin), not the old promenade tail at z = 68.
    expect(LAND_CORE.maxZ).toBeCloseTo(WALKWAY[0][1] + HALF + 16, 6)
    expect(LAND_CORE.maxZ).toBeLessThan(40)
    // OPEN_WATER runs under the whole cut, past both ends of the land.
    const xs = OPEN_WATER.map((p) => p[0])
    expect(Math.min(...xs)).toBeLessThan(LAND_OUTER.minX)
  })
})

describe('railed and walkable', () => {
  const solids = buildFestivalSolids()
  const rails = solids.filter((s) => s.tag === 'railing' && s.kind === 'capsule')

  it('runs the sea-wall railing along the whole frontage and round the corner', () => {
    const bare: string[] = []
    for (const { i } of frontStations) {
      const [x, z] = ribbon.right[i]
      let best = Infinity
      for (const r of rails) best = Math.min(best, capsuleDistance(r, x, z))
      if (best > 0.3) bare.push(`(${x.toFixed(1)}, ${z.toFixed(1)})`)
    }
    expect(bare).toEqual([])
  })

  it('keeps a player who runs at the water on the paving', () => {
    for (const { s } of frontStations.filter((_, k) => k % 4 === 0)) {
      const nx = -s.tz
      const nz = s.tx
      let x = s.x
      let z = s.z
      if (!nav.canStand(x, z, PLAYER_RADIUS)) continue
      for (let i = 0; i < 90; i += 1) {
        nav.move(x, z, nx * (5.4 / 60), nz * (5.4 / 60), PLAYER_RADIUS, out)
        x = out.x
        z = out.z
      }
      // Never past the kerb, let alone in the water.
      expect((x - s.x) * nx + (z - s.z) * nz).toBeLessThan(HALF + 0.05)
      expect(inWater(x, z)).toBe(false)
    }
  })

  it('can be walked end to end: from the west end, round the corner, up the promenade', () => {
    // Steer at stations 4 m ahead along the centreline.
    const line = ribbon.stations.filter((s) => s.z > -30)
    let x = line[0].x + line[0].tx * 2
    let z = line[0].z
    expect(nav.canStand(x, z, PLAYER_RADIUS)).toBe(true)
    let k = 0
    for (let step = 0; step < 60 * 120 && k < line.length - 1; step += 1) {
      while (k < line.length - 1 && Math.hypot(line[k].x - x, line[k].z - z) < 4) k += 1
      const dx = line[k].x - x
      const dz = line[k].z - z
      const d = Math.hypot(dx, dz) || 1
      nav.move(x, z, (dx / d) * (5 / 60), (dz / d) * (5 / 60), PLAYER_RADIUS, out)
      x = out.x
      z = out.z
    }
    expect(k).toBe(line.length - 1)
    expect(z).toBeLessThan(-20)
  })
})

describe('inside the fence, and the things that moved', () => {
  it('the Tree Side fence comes down to the frontage water west of the walkway end', () => {
    const posts = FENCE.treeSide.posts
    const last = posts[posts.length - 1]
    // West of the walkway's end cap, on land, at the water's edge.
    expect(last.x).toBeLessThan(WEST_END[0] - HALF - 5)
    expect(inWater(last.x, last.z)).toBe(false)
    expect(inWater(last.x, last.z + 1)).toBe(true)
    expect(last.z).toBeGreaterThan(WEST_END[1] + HALF)
    // No gate: nothing runs out of the land to the south any more.
    expect(FENCE.treeSide.gates).toEqual([])
  })

  it('the whole frontage is inside the Tree Side fence', () => {
    for (const { s } of frontStations) expect(insideFence('treeSide', s.x, s.z)).toBe(true)
    expect(insideFence('treeSide', WEST_END[0], WEST_END[1])).toBe(true)
  })

  it('the star that stood at the old south tail is on the frontage now, on standable paving', () => {
    const star = STAR_SPOTS.find((s) => s.id === 'promenade-palm')!
    expect(star.z).toBeLessThan(20)
    expect(star.z).toBeGreaterThan(8)
    expect(onLand(star.x, star.z)).toBe(true)
    expect(nav.canStand(star.x, star.z, PLAYER_RADIUS)).toBe(true)
  })
})
