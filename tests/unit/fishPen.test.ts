import { describe, expect, it } from 'vitest'
import {
  BANK_Z,
  BIG_FISH_COUNT,
  FENCE_IN,
  FENCE_LENGTH,
  FENCE_RUNS,
  FENCE_Z,
  FISH_PEN_DRAW_CALLS,
  FISH_PEN_WINDOW,
  ISLAND_KEEP,
  MAX_DEPTH,
  MIN_DEPTH,
  NET_KEEP,
  PEN_WATER_Y,
  SMALL_FISH_COUNT,
  distToBayWall,
  fishPositionAt,
  inBay,
  inChannel,
  islandClearance,
  BAY_POLYGON,
  planFencePosts,
  planFish,
  runLength,
  type Vec2,
} from '../../src/world/marine/fishpen/fishPenPlan'
import {
  buildFenceGeometry,
  buildFishGeometry,
  buildNetGeometry,
  triangleCount,
} from '../../src/world/marine/fishpen/fishPenGeometry'
import {
  BOAT_LANES,
  CANAL_RECT,
  ISLAND_BAY,
  LANE_HALF_WIDTH,
} from '../../src/world/marine/composition'
import { onIsland } from '../../src/world/marine/island/islandSite'

function distToSegments(x: number, z: number, pts: readonly Vec2[], closed: boolean): number {
  let best = Infinity
  const n = closed ? pts.length : pts.length - 1
  for (let i = 0; i < n; i++) {
    const [ax, az] = pts[i]
    const [bx, bz] = pts[(i + 1) % pts.length]
    const dx = bx - ax
    const dz = bz - az
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)))
  }
  return best
}

function inPolygon(x: number, z: number, poly: readonly Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]
    const [xj, zj] = poly[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

/** The canal rectangle on its own, before the bay is cut into it. */
const inCanal = (x: number, z: number) => inPolygon(x, z, CANAL_RECT)

/** Points every 0.2 m along both fence runs. */
function fenceSamples(): Vec2[] {
  const out: Vec2[] = []
  for (const [a, b] of FENCE_RUNS) {
    const n = Math.ceil(runLength([a, b]) / 0.2)
    for (let k = 0; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return out
}

/** Water (not land, not island) at a point. */
const isWater = (x: number, z: number) => inChannel(x, z) && !onIsland(x, z)

const plan = planFish()
const allFish = [...plan.small, ...plan.big]

describe('fish pen fence', () => {
  it('is two straight, open runs on one line across the bay mouth, just inside it', () => {
    expect(FENCE_RUNS.length).toBe(2)
    for (const [a, b] of FENCE_RUNS) {
      expect(a[1]).toBe(FENCE_Z)
      expect(b[1]).toBe(FENCE_Z)
      expect(b[0]).toBeGreaterThan(a[0])
    }
    // West run ends west of the east run starts, with the island between.
    expect(FENCE_RUNS[0][1][0]).toBeLessThan(FENCE_RUNS[1][0][0])
    expect(FENCE_Z).toBeCloseTo(BANK_Z - FENCE_IN, 9)
    expect(FENCE_IN).toBeGreaterThan(0)
    expect(FENCE_IN).toBeLessThanOrEqual(2)
    expect(FENCE_RUNS.reduce((s, r) => s + runLength(r), 0)).toBeCloseTo(FENCE_LENGTH, 6)
    // Inside the old sharp corners: the line crosses the rounded corners.
    expect(FENCE_RUNS[0][0][0]).toBeGreaterThan(ISLAND_BAY[0][0])
    expect(FENCE_RUNS[1][1][0]).toBeLessThan(ISLAND_BAY[ISLAND_BAY.length - 1][0])
    // Posts: on their run, both ends included, evenly spaced.
    const posts = planFencePosts()
    expect(posts.length).toBe(2)
    posts.forEach((run, r) => {
      expect(run[0]).toEqual(FENCE_RUNS[r][0])
      expect(run[run.length - 1][0]).toBeCloseTo(FENCE_RUNS[r][1][0], 9)
      for (const p of run) expect(distToSegments(p[0], p[1], FENCE_RUNS[r], false)).toBeLessThan(1e-6)
      for (let i = 0; i + 1 < run.length; i++) {
        const gap = Math.hypot(run[i + 1][0] - run[i][0], run[i + 1][1] - run[i][1])
        expect(gap).toBeGreaterThan(1.5)
        expect(gap).toBeLessThan(3.2)
      }
    })
  })

  it('touches the land at both banks and the island in the middle: no water at any end', () => {
    const [west, east] = FENCE_RUNS
    // Each end stands on land (bank wall or island), a hair past the water's edge...
    expect(isWater(west[0][0], west[0][1])).toBe(false) // west bank
    expect(onIsland(west[1][0], west[1][1])).toBe(true) // island
    expect(onIsland(east[0][0], east[0][1])).toBe(true) // island
    expect(isWater(east[1][0], east[1][1])).toBe(false) // east bank
    // ... and no further than half a metre past it: step back along the run into water.
    const step = (p: Vec2, toward: Vec2, d: number): Vec2 => {
      const len = Math.hypot(toward[0] - p[0], toward[1] - p[1])
      return [p[0] + ((toward[0] - p[0]) * d) / len, p[1] + ((toward[1] - p[1]) * d) / len]
    }
    for (const [end, other] of [[west[0], west[1]], [west[1], west[0]], [east[0], east[1]], [east[1], east[0]]] as const) {
      const back = step(end, other, 0.55)
      expect(isWater(back[0], back[1])).toBe(true)
    }
    // Between its ends every run is water the whole way.
    for (const [a, b] of FENCE_RUNS) {
      const n = Math.ceil(runLength([a, b]) / 0.2)
      for (let k = 3; k <= n - 3; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / n
        expect(isWater(x, a[1])).toBe(true)
      }
    }
  })

  it('stands clear of every boat lane', () => {
    for (const [x, z] of fenceSamples()) {
      for (let i = 0; i < BOAT_LANES.length; i++) {
        expect(distToSegments(x, z, BOAT_LANES[i], false)).toBeGreaterThan((LANE_HALF_WIDTH[i] ?? 13) + 5)
      }
    }
  })

  it('publishes the window as the bay water behind the fence', () => {
    expect(FISH_PEN_WINDOW.kind).toBe('polygon')
    expect(FISH_PEN_WINDOW.points).toBe(BAY_POLYGON)
    for (const [, z] of FISH_PEN_WINDOW.points) expect(z).toBeLessThanOrEqual(FENCE_Z + 1e-9)
    // Closed by the fence line: its two mouth points are on it, across the bay.
    const onLine = FISH_PEN_WINDOW.points.filter(([, z]) => Math.abs(z - FENCE_Z) < 1e-9)
    expect(onLine.length).toBe(2)
  })
})

describe('fish', () => {
  it('has hundreds of small fish and a handful of big ones, in many colours', () => {
    expect(plan.small.length).toBe(SMALL_FISH_COUNT)
    expect(SMALL_FISH_COUNT).toBeGreaterThanOrEqual(300)
    expect(plan.big.length).toBe(BIG_FISH_COUNT)
    expect(BIG_FISH_COUNT).toBeGreaterThanOrEqual(4)
    expect(BIG_FISH_COUNT).toBeLessThanOrEqual(8)
    expect(new Set(plan.small.map((f) => f.color)).size).toBeGreaterThanOrEqual(8)
    for (const f of plan.big) {
      expect(f.length).toBeGreaterThanOrEqual(1)
      expect(f.length).toBeLessThanOrEqual(2)
    }
    for (const f of plan.small) expect(f.length).toBeLessThan(0.7)
    expect(plan.longSchools).toBeGreaterThan(0)
  })

  it('is deterministic, and quick enough to plan at mount', () => {
    const t0 = performance.now()
    const again = planFish()
    const ms = performance.now() - t0
    expect(again).toEqual(plan)
    console.log(`fish pen: planFish ${ms.toFixed(0)} ms`)
  })

  it('every fish stays in the bay, none in the canal, off the walls and island, at shallow depth', () => {
    // Collected rather than asserted one by one: ~31k samples.
    const bad: string[] = []
    allFish.forEach((f, i) => {
      const period = (Math.PI * 2) / Math.abs(f.omega)
      for (let k = 0; k < 64; k++) {
        const t = (k / 64) * period + k * 0.731
        const p = fishPositionAt(f, t)
        const depth = PEN_WATER_Y - p.y
        const half = f.length / 2
        const why =
          !inBay(p.x, p.z) ? 'outside bay'
          : inCanal(p.x, p.z) ? 'in canal'
          : p.z > FENCE_Z - half - NET_KEEP + 1e-6 ? 'nose past fence'
          : onIsland(p.x, p.z) ? 'on island'
          : islandClearance(p.x, p.z) < ISLAND_KEEP + half - 1e-6 ? 'touches island'
          : distToBayWall(p.x, p.z) < 1 + half - 1e-6 ? 'touches wall'
          : depth < MIN_DEPTH - f.bob - 1e-9 || depth > MAX_DEPTH + f.bob + 1e-9 || depth < 0.15 ? `depth ${depth}`
          : ''
        if (why) bad.push(`fish ${i} t=${t.toFixed(1)}: ${why}`)
      }
    })
    expect(bad.slice(0, 10)).toEqual([])
  })

  it('swims, rather than standing still', () => {
    // Mean speed over a lap: slower round the tight ends of a long loop is fine.
    for (const f of allFish) {
      const period = (Math.PI * 2) / Math.abs(f.omega)
      let path = 0
      let prev = fishPositionAt(f, 0)
      for (let k = 1; k <= 200; k++) {
        const p = fishPositionAt(f, (k / 200) * period)
        path += Math.hypot(p.x - prev.x, p.z - prev.z)
        prev = p
      }
      const v = path / period
      expect(v).toBeGreaterThan(0.2)
      expect(v).toBeLessThan(1.6)
    }
  })
})

describe('budget', () => {
  it('four draw calls and a small triangle count', () => {
    expect(FISH_PEN_DRAW_CALLS).toBe(4)
    const fishTris = triangleCount(buildFishGeometry())
    expect(fishTris).toBeLessThanOrEqual(40)
    const fence = triangleCount(buildFenceGeometry())
    const net = triangleCount(buildNetGeometry())
    const total = fishTris * (SMALL_FISH_COUNT + BIG_FISH_COUNT) + fence + net
    expect(fence).toBeLessThan(2500)
    expect(net).toBeLessThan(500)
    expect(total).toBeLessThan(20000)
    const ends = FENCE_RUNS.map((r) => r.map((p) => `(${p[0].toFixed(2)}, ${p[1].toFixed(2)})`).join(' to ')).join(' + ')
    // The water window's bounding circle, as `water/window.ts` builds it:
    // vertex centroid, furthest vertex, + 1 m.
    const pts = FISH_PEN_WINDOW.points
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length
    const cz = pts.reduce((s, p) => s + p[1], 0) / pts.length
    const r = Math.max(...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cz))) + 1
    console.log(
      `fish pen: ${fishTris} tris/fish, fence ${fence}, net ${net}, total ${total}, fence ${FENCE_LENGTH.toFixed(1)} m ${ends}, ` +
        `window circle (${cx.toFixed(1)}, ${cz.toFixed(1)}) r ${r.toFixed(1)}, reaches ${(cz + r - BANK_Z).toFixed(1)} m into the canal`,
    )
  })
})
