import { describe, expect, it } from 'vitest'
import {
  BAND_WIDTH,
  BEACH_GAP,
  BREAKWATER_DRAW_CALLS,
  BREAKWATER_WATER_Y,
  KERB_REACH,
  TETRAPOD_CAP,
  THOPPUMPADY_GAPS,
  breakwaterBlocked,
  buildTetrapodGeometry,
  inPolygon,
  naturalShoreRuns,
  planTetrapods,
  tetrapodTriangles,
  walkwayKerb,
} from '../../src/world/marine/breakwater/breakwaterPlan'
import {
  BOAT_LANES,
  CANAL_RECT,
  CHANNEL,
  ISLAND_BAY,
  JETTY,
  LANE_HALF_WIDTH,
  OPEN_WATER,
  WALKWAY,
} from '../../src/world/marine/composition'
import { onLand } from '../../src/world/city/extent'
import { buildRibbon, WALKWAY_WIDTH } from '../../src/world/marine/walkway/paving'
import { inJettyFootprint } from '../../src/world/marine/jetty/jettySite'
import { inYachtFootprint } from '../../src/world/marine/yacht/yachtSite'
import { inWaterMetroFootprint, WATER_METRO_ROOT, WM_FERRY } from '../../src/world/marine/watermetro/waterMetroSite'

type P = readonly [number, number]

function distToPolyline(x: number, z: number, line: readonly P[]): number {
  let best = Infinity
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const dx = bx - ax
    const dz = bz - az
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)))
  }
  return best
}

const blocks = planTetrapods()
const ribbon = buildRibbon(WALKWAY, WALKWAY_WIDTH, 1.1)
const kerb = walkwayKerb()
const centre = ribbon.stations.map((s) => [s.x, s.z] as P)
const runs = naturalShoreRuns()

/** Is any block within `r` of (x, z)? */
function stoneNear(x: number, z: number, r: number): boolean {
  for (const b of blocks) if (Math.hypot(b.x - x, b.z - z) < r) return true
  return false
}

/** Does something deliberate leave this stretch of edge bare? */
function deliberateGap(x: number, z: number, outX: number, outZ: number): boolean {
  // Probe the band itself, 1-4 m out, as the planner does.
  for (const d of [1, 2.5, 4]) if (breakwaterBlocked(x + outX * d, z + outZ * d)) return true
  return false
}

describe('tetrapod breakwater', () => {
  it('places a real bank of blocks, within the cap', () => {
    expect(blocks.length).toBeGreaterThan(700)
    expect(blocks.length).toBeLessThanOrEqual(TETRAPOD_CAP)
  })

  it('is deterministic', () => {
    expect(planTetrapods()).toEqual(blocks)
  })

  it('every block sits in a band just outside a sea edge, partly submerged', () => {
    for (const b of blocks) {
      const fromKerb = distToPolyline(b.x, b.z, kerb)
      const fromShore = Math.min(
        ...runs.map((r) => distToPolyline(b.x, b.z, r.points.map((p) => [p.x, p.z] as P))),
      )
      // Either the promenade's band or a natural shore's.
      expect(Math.min(fromKerb, fromShore)).toBeLessThanOrEqual(BAND_WIDTH + 0.6)
      // Never on the paving.
      expect(distToPolyline(b.x, b.z, centre)).toBeGreaterThan(WALKWAY_WIDTH / 2)
      // Over water, never on dry land behind the shore.
      // (the backwaters, or the horizon sea past the land's outer edge).
      if (fromKerb > BAND_WIDTH + 0.6) expect(inPolygon(b.x, b.z, OPEN_WATER) || !onLand(b.x, b.z)).toBe(true)
      // Centre below the wall top, never far under the water.
      expect(b.y).toBeLessThan(-0.6)
      expect(b.y).toBeGreaterThan(BREAKWATER_WATER_Y - 1.5)
      // Tip of the tallest leg stays under the wall top: no new walkable surface.
      expect(b.y + 1.0 * b.scale).toBeLessThan(0)
    }
  })

  it('finds every natural sea shore: west of the frontage, the bridge apron, Party Side east', () => {
    // Each run is real shore: land behind it, open sea in front.
    for (const r of runs) {
      for (const p of r.points) {
        expect(onLand(p.x - p.wx, p.z - p.wz)).toBe(true)
        if (r.kind === 'shore') expect(inPolygon(p.x + p.wx, p.z + p.wz, OPEN_WATER)).toBe(true)
        else expect(onLand(p.x + p.wx * 2, p.z + p.wz * 2)).toBe(false)
      }
    }
    const covers = (x: number, z: number, within = 1) =>
      runs.some((r) => r.points.some((p) => Math.hypot(p.x - x, p.z - z) < within))
    expect(covers(-125, 22)).toBe(true) // west of the walkway's end, inside the fence
    expect(covers(-150, 22)).toBe(true) // past the fence, out to the land's west edge
    expect(covers(54.2, -138)).toBe(true) // the bridge apron's sea side
    expect(covers(54, -200)).toBe(true) // Party Side's east shore
    expect(covers(54, -280)).toBe(true)
    // The land's outer edges, facing the horizon sea past the fences.
    // (the edge wanders inland by up to 12 m, so look within 13 m).
    expect(covers(-156.6, -60, 13)).toBe(true) // west
    expect(covers(-40, -288.2, 13)).toBe(true) // north
    // And the promenade's own berm is NOT a natural shore: the wall band has it.
    for (const r of runs) {
      for (const p of r.points) {
        // The berm is 2 m; past the kerb's ends the shore may come closer.
        const nearestInterior = distToPolyline(p.x, p.z, kerb.slice(1, -1))
        expect(nearestInterior).toBeGreaterThan(Math.min(KERB_REACH, 2.2))
      }
    }
  })

  it('lines every sea edge with stones, except where a gap is deliberate', () => {
    // The promenade's sea wall, every 2 m along the kerb.
    let checked = 0
    for (let i = 0; i < ribbon.stations.length; i += 2) {
      const st = ribbon.stations[i]
      const [kx, kz] = kerb[i]
      // Water side is the RIGHT of travel: from the centreline out to the kerb.
      const dx = kx - st.x
      const dz = kz - st.z
      const len = Math.hypot(dx, dz) || 1
      const outX = dx / len
      const outZ = dz / len
      if (deliberateGap(kx, kz, outX, outZ)) continue
      checked += 1
      expect(stoneNear(kx + outX * 2.5, kz + outZ * 2.5, 2.6), `kerb at ${kx.toFixed(1)}, ${kz.toFixed(1)}`).toBe(true)
    }
    expect(checked).toBeGreaterThan(90)
    // Every natural shore, every 2 m.
    let shoreChecked = 0
    for (const r of runs) {
      for (let k = 0; k < r.points.length; k += 4) {
        const p = r.points[k]
        if (deliberateGap(p.x, p.z, p.wx, p.wz)) continue
        shoreChecked += 1
        expect(stoneNear(p.x + p.wx * 2, p.z + p.wz * 2, 2.6), `shore at ${p.x.toFixed(1)}, ${p.z.toFixed(1)}`).toBe(true)
      }
    }
    expect(shoreChecked).toBeGreaterThan(60)
  })

  it('covers the south-west corner the owner pointed at: the whole frontage, four rows deep', () => {
    // The far west of the frontage used to get two rows; now the full bank.
    const west = blocks.filter((b) => b.x < -35 && b.x > -103 && b.z > 14)
    // 68 m x 4 rows / 1.7 m = 160 blocks.
    expect(west.length).toBeGreaterThan(140)
    // And on past the end of the walkway, along the grass shore to the land's edge.
    expect(blocks.filter((b) => b.x < -105 && b.z > 21).length).toBeGreaterThan(60)
  })

  it('keeps out of the canal, the Pappanji bay and its fish pen, and the bridge', () => {
    const canalBox = {
      minX: Math.min(...CANAL_RECT.map((p) => p[0])),
      maxX: Math.max(...CANAL_RECT.map((p) => p[0])),
      minZ: Math.min(...CANAL_RECT.map((p) => p[1])),
      maxZ: Math.max(...CANAL_RECT.map((p) => p[1])),
    }
    for (const b of blocks) {
      expect(inPolygon(b.x, b.z, CHANNEL)).toBe(false)
      expect(inPolygon(b.x, b.z, [...ISLAND_BAY] as P[])).toBe(false)
      const inCanal =
        b.x >= canalBox.minX && b.x <= canalBox.maxX && b.z >= canalBox.minZ - 1 && b.z <= canalBox.maxZ + 1
      expect(inCanal).toBe(false)
    }
  })

  it('leaves a gap at every pier, gate and moored boat', () => {
    for (const b of blocks) {
      expect(inJettyFootprint(b.x, b.z, 3)).toBe(false)
      expect(inYachtFootprint(b.x, b.z, 3)).toBe(false)
      expect(inWaterMetroFootprint(b.x, b.z, 3)).toBe(false)
      expect(
        Math.abs(b.x - WM_FERRY.x) < WM_FERRY.beam / 2 + 3 &&
          Math.abs(b.z - WM_FERRY.z) < WM_FERRY.length / 2 + 3,
      ).toBe(false)
      expect(breakwaterBlocked(b.x, b.z)).toBe(false)
    }
    // The gates in the sea wall stay open: nothing in front of either root.
    for (const root of [JETTY[0], WATER_METRO_ROOT]) {
      expect(stoneNear(root[0] + 3, root[1], 4)).toBe(false)
    }
  })

  it('leaves the Party Side beach and the Thoppumpady landings bare', () => {
    const inBox = (b: { minX: number; maxX: number; minZ: number; maxZ: number }, x: number, z: number) =>
      x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ
    for (const b of blocks) {
      expect(inBox(BEACH_GAP.box, b.x, b.z)).toBe(false)
      for (const g of THOPPUMPADY_GAPS.boxes) expect(inBox(g, b.x, b.z)).toBe(false)
    }
    // The beach is on Party Side's east shore, south of the lighthouse.
    expect(BEACH_GAP.box.maxX).toBeGreaterThan(54)
    expect(BEACH_GAP.box.minZ).toBeLessThan(-200)
  })

  it('keeps every boat lane corridor clear', () => {
    for (const b of blocks) {
      BOAT_LANES.forEach((lane, i) => {
        expect(distToPolyline(b.x, b.z, lane)).toBeGreaterThan(LANE_HALF_WIDTH[i] + 2)
      })
    }
  })

  it('is one draw call of a low-poly block, inside the triangle budget', () => {
    expect(BREAKWATER_DRAW_CALLS).toBe(1)
    const tris = tetrapodTriangles(buildTetrapodGeometry())
    expect(tris).toBeGreaterThanOrEqual(40)
    expect(tris).toBeLessThanOrEqual(60)
    // The whole bank, for lag: at most 70k triangles, even at the cap.
    expect(tris * blocks.length).toBeLessThanOrEqual(70_000)
    expect(tris * TETRAPOD_CAP).toBeLessThanOrEqual(70_200)
  })
})
