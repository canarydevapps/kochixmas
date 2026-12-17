/**
 * NAVIGATION INVARIANTS — walkable raster, nav graph, routing.
 *
 * These are not smoke tests. Each one states a property the rest of the world
 * relies on and would be visibly broken by:
 *
 *  - a person standing inside a building or on open water,
 *  - a nav node nobody can reach,
 *  - a route whose MIDDLE crosses a wall even though both ends are fine,
 *  - a NaN reaching the GPU through a waypoint,
 *  - two identical route requests returning two different paths.
 *
 * The headline test is `routes never cross a building or open water`: it walks
 * every returned polyline at half-cell spacing rather than checking only the
 * endpoints. Endpoint-only filtering is exactly how this tree has previously
 * shipped geometry sitting in the backwater.
 *
 * LAYOUT FIXTURE: `loadLayout()` cannot run here — it fetches a Vite `?url`
 * import. The survey is read straight off disk instead, which is the same JSON
 * the app receives. Note that only `import type` is used from `layoutSource`,
 * so that module (and its `?url` import) is never evaluated.
 */

import { readFileSync } from 'node:fs'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { FortKochiLayout, Vec2 } from '../../src/world/navigation/layoutSource'
import {
  buildWalkableField,
  composeWalkableFields,
  pointInPolygon,
  polygonArea,
  polygonBounds,
  type Surface,
  type WalkableField,
} from '../../src/world/navigation/walkable'
import { buildNavGraph, type NavGraph } from '../../src/world/navigation/navGraph'
import {
  clearRouteCache,
  createRouteBuffer,
  findRoute,
  routingStats,
  type RouteBuffer,
} from '../../src/world/navigation/routing'
import { expectAllFinite, expectIdentical, seededRng } from '../helpers/numeric'

// --- fixtures ---------------------------------------------------------------

const SURVEY_URL = new URL('../../data/marine-drive-layout.json', import.meta.url)

function loadSurvey(): FortKochiLayout {
  return JSON.parse(readFileSync(SURVEY_URL, 'utf8')) as FortKochiLayout
}

/** A layout with only the pieces a test cares about. */
function fixtureLayout(parts: Partial<FortKochiLayout> = {}): FortKochiLayout {
  return {
    meta: { name: 'fixture', scale: '1 unit = 1 metre' },
    landmarks: [],
    roads: [],
    buildings: [],
    areas: [],
    coastline: [],
    water: [],
    pois: [],
    ...parts,
  }
}

/** One 40 m footway, rastered over a 60 × 20 m window. */
function tinyRoadField(): WalkableField {
  const layout = fixtureLayout({
    roads: [{ osm: 1, kind: 'footway', width: 4, points: [[0, 0] as Vec2, [40, 0] as Vec2] }],
  })
  return buildWalkableField(layout, {
    minX: -10,
    maxX: 50,
    minZ: -10,
    maxZ: 10,
    cell: 1,
    minIslandCells: 1,
  })
}

const SURFACE_NAMES: readonly Surface[] = ['tar', 'sand', 'grass', 'paving']

/** Documented clearance cap, `walkable.ts` CLEARANCE_CAP. */
const CLEARANCE_CAP = 15

/**
 * A deterministic grid of probe points across a field, inset half a cell so a
 * probe never lands exactly on the outer boundary (where `index()` flips).
 */
function probeGrid(field: WalkableField, step: number): Float64Array {
  const xs: number[] = []
  for (let z = field.minZ + 0.5; z < field.maxZ; z += step) {
    for (let x = field.minX + 0.5; x < field.maxX; x += step) {
      xs.push(x, z)
    }
  }
  return Float64Array.from(xs)
}

/**
 * Assert a scan found nothing, reporting WHERE rather than merely that it
 * failed.
 *
 * Used instead of one `expect()` per sample: a 5 000-point probe grid times
 * four checks is 20 000 matcher invocations, which dominated the runtime of
 * this file and said nothing a listed offender does not say better.
 */
function expectNoProblems(problems: readonly string[], label: string): void {
  const detail = problems.length > 0 ? ` — ${problems.slice(0, 5).join('; ')}` : ''
  expect(`${label}: ${problems.length} problems${detail}`).toBe(`${label}: 0 problems`)
}

/** Walkability of each probe as one byte, for bitwise determinism comparison. */
function walkabilityBitmap(field: WalkableField, probes: Float64Array): Uint8Array {
  const out = new Uint8Array(probes.length >> 1)
  for (let i = 0; i < out.length; i++) {
    out[i] = field.isWalkable(probes[i * 2], probes[i * 2 + 1]) ? 1 : 0
  }
  return out
}

// Built once: the default region is 880 × 690 m = 607 200 cells and the graph
// over it is another whole-grid pass. Rebuilt a second time (and only once)
// inside the determinism test.
let survey: FortKochiLayout
let field: WalkableField
let graph: NavGraph
let probes: Float64Array

beforeAll(() => {
  survey = loadSurvey()
  field = buildWalkableField(survey)
  graph = buildNavGraph(survey, field)
  // ~11 m spacing over the default region: 80 × 63 ≈ 5 000 probes. Chosen as a
  // prime-ish stride so the lattice does not land on the 12 m nav lattice.
  probes = probeGrid(field, 11)
})

// --- A. polygon primitives ---------------------------------------------------

describe('polygon primitives', () => {
  const square: Vec2[] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ]
  const reversed: Vec2[] = [...square].reverse()

  it('pointInPolygon answers inside and outside a known square', () => {
    expect(pointInPolygon(square, 5, 5)).toBe(true)
    expect(pointInPolygon(square, 0.001, 0.001)).toBe(true)
    expect(pointInPolygon(square, 9.999, 9.999)).toBe(true)
    expect(pointInPolygon(square, -1, 5)).toBe(false)
    expect(pointInPolygon(square, 11, 5)).toBe(false)
    expect(pointInPolygon(square, 5, -1)).toBe(false)
    expect(pointInPolygon(square, 5, 11)).toBe(false)
    // Outside on the diagonals too — a sign-error in the crossing test shows up
    // here and nowhere else.
    expect(pointInPolygon(square, -1, -1)).toBe(false)
    expect(pointInPolygon(square, 11, 11)).toBe(false)
  })

  it('pointInPolygon is half-open on the boundary, consistently per side', () => {
    // Even-odd crossing with a `>` test is half-open by construction. This is
    // not arbitrary: the raster fill in walkable.ts uses the SAME predicate, so
    // two adjacent polygons sharing an edge tile without double-painting the
    // seam. The assertions below pin that behaviour down rather than bless a
    // particular answer: what matters is that each side gives ONE answer, and
    // that opposite sides disagree (so the seam belongs to exactly one owner).
    const left = pointInPolygon(square, 0, 5)
    const right = pointInPolygon(square, 10, 5)
    const top = pointInPolygon(square, 5, 0)
    const bottom = pointInPolygon(square, 5, 10)
    expect(left).toBe(true)
    expect(right).toBe(false)
    expect(top).toBe(true)
    expect(bottom).toBe(false)
    // The same point must get the same answer whichever way the ring winds.
    expect(pointInPolygon(reversed, 0, 5)).toBe(left)
    expect(pointInPolygon(reversed, 10, 5)).toBe(right)
    expect(pointInPolygon(reversed, 5, 0)).toBe(top)
    expect(pointInPolygon(reversed, 5, 10)).toBe(bottom)
    expect(pointInPolygon(reversed, 5, 5)).toBe(true)
  })

  it('polygonArea is absolute, so winding does not change it', () => {
    const unit: Vec2[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]
    expect(polygonArea(unit)).toBeCloseTo(1, 12)
    expect(polygonArea([...unit].reverse())).toBeCloseTo(1, 12)
    expect(polygonArea(square)).toBeCloseTo(100, 10)
    expect(polygonArea(reversed)).toBeCloseTo(100, 10)
    // A translated copy must measure the same: the shoelace sum is written with
    // (z_j + z_i), which is only translation-invariant because the x-differences
    // telescope to zero round a closed ring.
    const shifted = square.map(([x, z]) => [x + 1000, z - 7000] as Vec2)
    expect(polygonArea(shifted)).toBeCloseTo(100, 6)
  })

  it('polygonBounds matches the extremes of the ring', () => {
    const ring: Vec2[] = [
      [3, -4],
      [-11, 2],
      [7, 9],
      [0, -1],
    ]
    expect(polygonBounds(ring)).toEqual({ minX: -11, maxX: 7, minZ: -4, maxZ: 9 })
    expect(polygonBounds(square)).toEqual({ minX: 0, maxX: 10, minZ: 0, maxZ: 10 })
  })

  it('degenerate rings do not throw and never produce NaN', () => {
    const empty: Vec2[] = []
    const single: Vec2[] = [[4, 5]]
    const pair: Vec2[] = [
      [4, 5],
      [9, 5],
    ]
    for (const ring of [empty, single, pair]) {
      expect(() => pointInPolygon(ring, 6, 5)).not.toThrow()
      expect(pointInPolygon(ring, 6, 5)).toBe(false)
      const area = polygonArea(ring)
      expect(Number.isNaN(area)).toBe(false)
      expect(area).toBe(0)
      const bounds = polygonBounds(ring)
      for (const value of [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ]) {
        expect(Number.isNaN(value)).toBe(false)
      }
    }
    // A degenerate pair must not divide by its own zero height: points[j][1]
    // equals points[i][1] on the horizontal pair above, and the `>` test has to
    // short-circuit before the division.
    expect(pointInPolygon(pair, 6, 5)).toBe(false)
    // An EMPTY ring folds to the ±Infinity sentinel, on purpose: the callers in
    // walkable.ts and navGraph.ts immediately intersect it with the field
    // rectangle, and ±Infinity correctly rejects. Asserted so a future "fix"
    // to 0 is a deliberate decision rather than a silent one.
    expect(polygonBounds(empty)).toEqual({
      minX: Infinity,
      maxX: -Infinity,
      minZ: Infinity,
      maxZ: -Infinity,
    })
    expect(polygonBounds(single)).toEqual({ minX: 4, maxX: 4, minZ: 5, maxZ: 5 })
  })
})

// --- B. the walkable field over the real survey ------------------------------

describe('walkable field over the real survey', () => {
  it('stats are self-consistent and finite', () => {
    const s = field.stats
    expect(s.width).toBe(field.width)
    expect(s.height).toBe(field.height)
    expect(s.cells).toBe(s.width * s.height)
    expect(s.cells).toBeGreaterThan(0)
    expect(s.walkableCells).toBeGreaterThan(0)
    expect(s.walkableCells).toBeLessThan(s.cells)
    expect(s.discardedCells).toBeGreaterThanOrEqual(0)
    expect(s.walkableCells + s.discardedCells).toBeLessThanOrEqual(s.cells)
    expectAllFinite(
      [s.width, s.height, s.cells, s.walkableCells, s.discardedCells, s.buildMs],
      'walkable stats',
    )
    expect(s.buildMs).toBeGreaterThanOrEqual(0)
    for (const link of s.stitched) {
      expectAllFinite([link.x, link.z, link.toX, link.toZ, link.gap], 'stitched link')
      expect(link.gap).toBeGreaterThanOrEqual(0)
      // Never invent a desire-line longer than the documented budget.
      expect(link.gap).toBeLessThanOrEqual(30 + field.cell)
    }
  })

  it('a cell is never both walkable and blocked', () => {
    let both = 0
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      if (field.isWalkable(x, z) && field.isBlocked(x, z)) both++
    }
    expect(both).toBe(0)
  })

  it('no walkable probe sits inside a building footprint', () => {
    // The strongest form of "a person can never be inside a building": the
    // exact polygon test, not the raster, has to agree with the raster.
    const offenders: string[] = []
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      if (!field.isWalkable(x, z)) continue
      const building = field.buildingAt(x, z)
      if (building) {
        offenders.push(`(${x.toFixed(1)}, ${z.toFixed(1)}) in osm ${building.osm}`)
      }
    }
    expect(offenders.slice(0, 10).join('; ')).toBe('')
  })

  it('clearanceAt is finite, non-negative and within the documented cap', () => {
    const problems: string[] = []
    let worst = -Infinity
    for (let i = 0; i < probes.length; i += 2) {
      const c = field.clearanceAt(probes[i], probes[i + 1])
      if (!Number.isFinite(c) || c < 0 || c > CLEARANCE_CAP) {
        problems.push(`(${probes[i]}, ${probes[i + 1]}) = ${String(c)}`)
      }
      if (c > worst) worst = c
    }
    expectNoProblems(problems, 'clearanceAt')
    expect(worst).toBeGreaterThan(0)
    expect(worst).toBeLessThanOrEqual(CLEARANCE_CAP)
  })

  it('clearanceGradient returns a unit vector or a zero vector, never NaN', () => {
    const out = { x: 0, z: 0 }
    const problems: string[] = []
    for (let i = 0; i < probes.length; i += 2) {
      const c = field.clearanceGradient(probes[i], probes[i + 1], out)
      const length = Math.hypot(out.x, out.z)
      if (
        !Number.isFinite(c) ||
        !Number.isFinite(out.x) ||
        !Number.isFinite(out.z) ||
        (length !== 0 && Math.abs(length - 1) >= 1e-6)
      ) {
        problems.push(
          `(${probes[i]}, ${probes[i + 1]}) -> (${String(out.x)}, ${String(out.z)}), |g| = ${length}`,
        )
      }
    }
    expectNoProblems(problems, 'clearanceGradient')
  })

  it('surfaceAt only ever names a documented surface', () => {
    const seen = new Set<Surface>()
    const problems: string[] = []
    for (let i = 0; i < probes.length; i += 2) {
      const surface = field.surfaceAt(probes[i], probes[i + 1])
      if (!SURFACE_NAMES.includes(surface)) {
        problems.push(`(${probes[i]}, ${probes[i + 1]}) = ${String(surface)}`)
      }
      seen.add(surface)
    }
    expectNoProblems(problems, 'surfaceAt')
    // The survey has tar roads and paved footways at minimum; if the set ever
    // collapses to one value the surface bits have stopped being written.
    expect(seen.size).toBeGreaterThan(1)
  })

  it('speedScaleAt is finite and strictly positive wherever a person may stand', () => {
    const problems: string[] = []
    let checked = 0
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      if (!field.isWalkable(x, z)) continue
      checked++
      const scale = field.speedScaleAt(x, z)
      if (!Number.isFinite(scale) || scale <= 0 || scale > 1) {
        problems.push(`(${x}, ${z}) = ${String(scale)}`)
      }
    }
    expectNoProblems(problems, 'speedScaleAt')
    expect(checked).toBeGreaterThan(100)
  })

  it('points outside the region answer safely rather than throwing or returning NaN', () => {
    const out = { x: 0, z: 0 }
    for (const [x, z] of [
      [1e6, 1e6],
      [-1e6, -1e6],
      [field.minX - 1, 0],
      [field.maxX + 1, 0],
      [0, field.minZ - 1],
      [0, field.maxZ + 1],
    ] as const) {
      expect(() => field.isWalkable(x, z)).not.toThrow()
      expect(field.isWalkable(x, z)).toBe(false)
      // Outside the raster counts as blocked: there is no ground there at all,
      // which is what every caller needs to hear.
      expect(field.isBlocked(x, z)).toBe(true)
      expect(SURFACE_NAMES).toContain(field.surfaceAt(x, z))
      expect(Number.isFinite(field.speedScaleAt(x, z))).toBe(true)
      expect(field.speedScaleAt(x, z)).toBeGreaterThan(0)
      expect(Number.isFinite(field.clearanceAt(x, z))).toBe(true)
      expect(field.clearanceAt(x, z)).toBe(0)
      expect(Number.isFinite(field.clearanceGradient(x, z, out))).toBe(true)
      expect(Number.isFinite(out.x)).toBe(true)
      expect(Number.isFinite(out.z)).toBe(true)
      expect(field.lineOfSight(x, z, 0, 0)).toBe(false)
      expect(field.lineOfSight(0, 0, x, z)).toBe(false)
      expect(field.buildingAt(x, z)).toBeNull()
      expect(() => field.snap(x, z, out)).not.toThrow()
    }
  })

  it('is deterministic: two builds of the same region agree bit for bit', () => {
    const again = buildWalkableField(loadSurvey())
    expect(again.width).toBe(field.width)
    expect(again.height).toBe(field.height)
    expect(again.stats.cells).toBe(field.stats.cells)
    expect(again.stats.walkableCells).toBe(field.stats.walkableCells)
    expect(again.stats.discardedCells).toBe(field.stats.discardedCells)
    expect(again.stats.stitched.length).toBe(field.stats.stitched.length)
    for (let i = 0; i < again.stats.stitched.length; i++) {
      expect(again.stats.stitched[i]).toEqual(field.stats.stitched[i])
    }
    expectIdentical(
      walkabilityBitmap(again, probes),
      walkabilityBitmap(field, probes),
      'walkability bitmap',
    )
    // Clearance is a separate pass over the same grid; compare it too.
    const a = Float64Array.from({ length: probes.length >> 1 }, (_unused, i) =>
      again.clearanceAt(probes[i * 2], probes[i * 2 + 1]),
    )
    const b = Float64Array.from({ length: probes.length >> 1 }, (_unused, i) =>
      field.clearanceAt(probes[i * 2], probes[i * 2 + 1]),
    )
    expectIdentical(a, b, 'clearance')
  })

  it('snap lands on walkable ground within its budget', () => {
    const out = { x: 0, z: 0 }
    const budget = 30
    const problems: string[] = []
    let attempted = 0
    let succeeded = 0
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      if (field.isWalkable(x, z)) continue
      attempted++
      if (!field.snap(x, z, out, budget)) continue
      succeeded++
      // THE invariant: whatever snap hands back must itself be standable.
      // Plus the reach it is allowed. snap searches expanding SQUARE rings, so
      // its budget is a Chebyshev budget, not a Euclidean one: the result is
      // within `budget` (plus the half-cell centring) on each axis
      // independently, and so may be up to budget·√2 away as the crow flies.
      // Checked per axis because that is the guarantee the code makes.
      if (
        !Number.isFinite(out.x) ||
        !Number.isFinite(out.z) ||
        !field.isWalkable(out.x, out.z) ||
        field.isBlocked(out.x, out.z) ||
        Math.abs(out.x - x) > budget + field.cell ||
        Math.abs(out.z - z) > budget + field.cell
      ) {
        problems.push(`(${x}, ${z}) -> (${String(out.x)}, ${String(out.z)})`)
      }
    }
    expectNoProblems(problems, 'snap')
    expect(attempted).toBeGreaterThan(100)
    expect(succeeded).toBeGreaterThan(0)
  })

  it('snap is the identity on ground that is already walkable', () => {
    const out = { x: 0, z: 0 }
    const problems: string[] = []
    let checked = 0
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      if (!field.isWalkable(x, z)) continue
      checked++
      if (!field.snap(x, z, out) || out.x !== x || out.z !== z) {
        problems.push(`(${x}, ${z}) -> (${String(out.x)}, ${String(out.z)})`)
      }
    }
    expectNoProblems(problems, 'snap identity')
    expect(checked).toBeGreaterThan(100)
  })

  it('lineOfSight is reflexive on walkable ground and false off it', () => {
    const problems: string[] = []
    let walkableChecked = 0
    let blockedChecked = 0
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      const walkable = field.isWalkable(x, z)
      if (walkable) walkableChecked++
      else blockedChecked++
      if (field.lineOfSight(x, z, x, z) !== walkable) {
        problems.push(`(${x}, ${z}) walkable=${walkable}`)
      }
    }
    expectNoProblems(problems, 'lineOfSight reflexive')
    expect(walkableChecked).toBeGreaterThan(100)
    expect(blockedChecked).toBeGreaterThan(100)
  })

  it('lineOfSight is symmetric', () => {
    // Random float endpoints on purpose. A grid-aligned diagonal passes exactly
    // through cell corners, where the traversal's `tMaxX < tMaxZ` tie-break can
    // legitimately pick a different (equally valid) cell depending on which end
    // it starts from. Real callers pass agent positions, which are never
    // exactly on a corner.
    const rng = seededRng(0x5eed)
    const spanX = field.maxX - field.minX
    const spanZ = field.maxZ - field.minZ
    let mismatches = 0
    let clear = 0
    for (let k = 0; k < 4000; k++) {
      const ax = field.minX + rng() * spanX
      const az = field.minZ + rng() * spanZ
      // Keep the second end nearby: two random points across 880 m are almost
      // always blocked, which would test nothing.
      const bx = ax + (rng() - 0.5) * 120
      const bz = az + (rng() - 0.5) * 120
      const forward = field.lineOfSight(ax, az, bx, bz)
      const backward = field.lineOfSight(bx, bz, ax, az)
      if (forward !== backward) mismatches++
      if (forward) clear++
    }
    // A sight line has to be clear sometimes, or the symmetry check is vacuous.
    expect(clear).toBeGreaterThan(50)
    expect(mismatches).toBe(0)
  })

  it('randomPointNear only ever reports a standable point', () => {
    const rng = seededRng(99)
    const out = { x: 0, z: 0 }
    const problems: string[] = []
    let hits = 0
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      if (!field.isWalkable(x, z)) continue
      if (!field.randomPointNear(rng, x, z, 12, out)) continue
      hits++
      if (
        !field.isWalkable(out.x, out.z) ||
        Math.hypot(out.x - x, out.z - z) > 12 + field.cell
      ) {
        problems.push(`(${x}, ${z}) -> (${String(out.x)}, ${String(out.z)})`)
      }
    }
    expectNoProblems(problems, 'randomPointNear')
    expect(hits).toBeGreaterThan(100)
  })
})

// --- walkable field fixtures -------------------------------------------------

describe('walkable field fixtures', () => {
  it('rasters a single footway into a corridor of the right width', () => {
    const tiny = tinyRoadField()
    expect(tiny.width).toBe(60)
    expect(tiny.height).toBe(20)
    expect(tiny.stats.cells).toBe(1200)
    expect(tiny.stats.walkableCells).toBeGreaterThan(0)
    // 4 m carriageway -> 2 m half width, so the centreline and one metre out
    // are floor and four metres out is not.
    expect(tiny.isWalkable(20, 0)).toBe(true)
    expect(tiny.isWalkable(20, 1)).toBe(true)
    expect(tiny.isWalkable(20, 4)).toBe(false)
    expect(tiny.isWalkable(-5, 0)).toBe(false)
    expect(tiny.surfaceAt(20, 0)).toBe('paving')
    expect(tiny.lineOfSight(1, 0, 39, 0)).toBe(true)
    expect(tiny.lineOfSight(1, 0, 39, 8)).toBe(false)
  })

  it('composeWalkableFields rejects an empty list and passes a single field through', () => {
    expect(() => composeWalkableFields([])).toThrow(/at least one field/)
    const single = tinyRoadField()
    expect(composeWalkableFields([single])).toBe(single)
  })

  it('a composite field keeps its parts separate and sums their stats', () => {
    const left = buildWalkableField(
      fixtureLayout({
        roads: [{ osm: 1, kind: 'footway', width: 4, points: [[0, 0], [40, 0]] }],
      }),
      { minX: -10, maxX: 50, minZ: -10, maxZ: 10, cell: 1, minIslandCells: 1 },
    )
    const right = buildWalkableField(
      fixtureLayout({
        roads: [{ osm: 2, kind: 'footway', width: 4, points: [[500, 0], [540, 0]] }],
      }),
      { minX: 490, maxX: 550, minZ: -10, maxZ: 10, cell: 1, minIslandCells: 1 },
    )
    const composite = composeWalkableFields([left, right])
    expect(composite.regions).toHaveLength(2)
    expect(composite.stats.cells).toBe(left.stats.cells + right.stats.cells)
    expect(composite.stats.walkableCells).toBe(
      left.stats.walkableCells + right.stats.walkableCells,
    )
    expect(composite.isWalkable(20, 0)).toBe(true)
    expect(composite.isWalkable(520, 0)).toBe(true)
    // The gap between the parts is not ground, and no sight line spans it.
    expect(composite.isWalkable(250, 0)).toBe(false)
    expect(composite.lineOfSight(20, 0, 520, 0)).toBe(false)
    expect(composite.lineOfSight(20, 0, 39, 0)).toBe(true)
  })

  it('a building footprint is carved out of a road that crosses it', () => {
    const layout = fixtureLayout({
      roads: [{ osm: 1, kind: 'footway', width: 4, points: [[0, 0], [40, 0]] }],
      buildings: [
        {
          osm: 7,
          kind: 'yes',
          points: [
            [18, -6],
            [26, -6],
            [26, 6],
            [18, 6],
          ],
        },
      ],
    })
    const carved = buildWalkableField(layout, {
      minX: -10,
      maxX: 50,
      minZ: -10,
      maxZ: 10,
      cell: 1,
      minIslandCells: 1,
      maxStitchGap: 0,
    })
    expect(carved.isWalkable(22, 0)).toBe(false)
    expect(carved.isBlocked(22, 0)).toBe(true)
    expect(carved.buildingAt(22, 0)?.osm).toBe(7)
    // Obstacles are grown by the body margin, so the cell just outside the wall
    // is not floor either.
    expect(carved.isWalkable(17.6, 0)).toBe(false)
    expect(carved.lineOfSight(5, 0, 35, 0)).toBe(false)
  })

  it.fails('BUG: a published pavedRun paints floor straight over a building', () => {
    // GENUINE BUG in buildWalkableField's paint order, latent in this survey
    // but reachable from code that ships.
    //
    // walkable.ts states as a HARD GUARANTEE, in its own header: "A person can
    // never be inside a building: footprints are carved out and every
    // integration step is rejected against the mask." Step 3's comment repeats
    // it: "Buildings always win".
    //
    // They do not. The paint order is areas (1), roads (2), buildings (3),
    // water (4), pavedRuns (4b), barriers (4c). Step 4b writes
    //
    //     grid[i] = (grid[i] & ~(BIT_WALK | SURF_MASK)) | (BIT_WALK | surface)
    //
    // which SETS the walkable bit and leaves BIT_BLOCKED standing. A cell
    // under a building that a paved run crosses therefore comes out walkable
    // AND blocked at once, `buildingAt` still names the building, and the
    // island pass keeps it because it only looks at BIT_WALK.
    //
    // Observed on the fixture below: isWalkable(22, 0) === true,
    // isBlocked(22, 0) === true, buildingAt(22, 0).osm === 7.
    //
    // WHY IT MATTERS: `WalkableOptions.pavedRuns` is not a test-only knob.
    // `veliSite.ts` passes `veliPavedRuns()` and
    // `marine/walkway/furniture.ts` builds `corridor.pavedRuns` explicitly
    // shaped "to drop straight into the navigation layer's
    // WalkableOptions.pavedRuns". A walkway run that clips a footprint — or
    // open water, which step 4 paints just before it, with the same
    // consequence — puts the crowd inside the solid thing.
    //
    // Contrast step 2: roads are painted BEFORE buildings, so a road through a
    // footprint is correctly carved back out. Only paved runs (and barriers,
    // which deliberately win) are painted afterwards.
    //
    // FIX SHAPE (not applied — walkable.ts is another agent's file): either
    // paint pavedRuns before step 3, or make fillSegment clear BIT_BLOCKED
    // only when it is painting over ground that was never carved — the road
    // case already has the precedent in fillWater's "A road corridor over
    // water is a bridge" check.
    const layout = fixtureLayout({
      buildings: [
        {
          osm: 7,
          kind: 'yes',
          points: [
            [18, -6],
            [26, -6],
            [26, 6],
            [18, 6],
          ],
        },
      ],
    })
    const paved = buildWalkableField(layout, {
      minX: -10,
      maxX: 50,
      minZ: -10,
      maxZ: 10,
      cell: 1,
      minIslandCells: 1,
      maxStitchGap: 0,
      pavedRuns: [{ from: [0, 0], to: [40, 0], width: 4 }],
    })
    // The guarantee as written. Each line is what walkable.ts promises; the
    // first of them is what actually breaks.
    expect(
      `walkable=${paved.isWalkable(22, 0)} blocked=${paved.isBlocked(22, 0)} building=${
        paved.buildingAt(22, 0)?.osm ?? null
      }`,
    ).toBe('walkable=false blocked=true building=7')
  })

  it('open water is carved out but a road over it stays walkable as a bridge', () => {
    const layout = fixtureLayout({
      roads: [{ osm: 1, kind: 'footway', width: 4, points: [[0, 0], [40, 0]] }],
      water: [
        {
          osm: 9,
          points: [
            [15, -8],
            [30, -8],
            [30, 8],
            [15, 8],
          ],
        },
      ],
    })
    const bridged = buildWalkableField(layout, {
      minX: -10,
      maxX: 50,
      minZ: -10,
      maxZ: 10,
      cell: 1,
      minIslandCells: 1,
    })
    // On the bridge: still floor.
    expect(bridged.isWalkable(22, 0)).toBe(true)
    // Off the bridge, in the water: not floor, and explicitly blocked.
    expect(bridged.isWalkable(22, 5)).toBe(false)
    expect(bridged.isBlocked(22, 5)).toBe(true)
    expect(bridged.isWalkable(22, 5) && bridged.isBlocked(22, 5)).toBe(false)
  })

  it('a barrier disc blocks the corridor it sits on', () => {
    const layout = fixtureLayout({
      roads: [{ osm: 1, kind: 'footway', width: 4, points: [[0, 0], [40, 0]] }],
    })
    const blocked = buildWalkableField(layout, {
      minX: -10,
      maxX: 50,
      minZ: -10,
      maxZ: 10,
      cell: 1,
      minIslandCells: 1,
      maxStitchGap: 0,
      barriers: [{ kind: 'disc', at: [20, 0], radius: 3 }],
    })
    expect(blocked.isWalkable(20, 0)).toBe(false)
    expect(blocked.isBlocked(20, 0)).toBe(true)
    expect(blocked.lineOfSight(5, 0, 35, 0)).toBe(false)
  })
})

// --- C. nav graph CSR invariants ---------------------------------------------

describe('nav graph over the real survey', () => {
  it('has nodes and edges at all', () => {
    expect(graph.nodeCount).toBeGreaterThan(0)
    expect(graph.edgeTo.length).toBeGreaterThan(0)
  })

  it('CSR row offsets are well formed', () => {
    expect(graph.edgeStart.length).toBe(graph.nodeCount + 1)
    expect(graph.edgeStart[0]).toBe(0)
    expect(graph.edgeStart[graph.nodeCount]).toBe(graph.edgeTo.length)
    const problems: string[] = []
    for (let i = 0; i < graph.nodeCount; i++) {
      if (graph.edgeStart[i + 1] < graph.edgeStart[i]) {
        problems.push(`row ${i}: ${graph.edgeStart[i]} then ${graph.edgeStart[i + 1]}`)
      }
    }
    expectNoProblems(problems, 'edgeStart monotonic')
  })

  it('the parallel edge arrays are all the same length', () => {
    const n = graph.edgeTo.length
    expect(graph.edgeCost.length).toBe(n)
    expect(graph.edgeLength.length).toBe(n)
    expect(graph.edgeWidth.length).toBe(n)
    expect(graph.nodeX.length).toBe(graph.nodeCount)
    expect(graph.nodeZ.length).toBe(graph.nodeCount)
  })

  it('every edge target is a real node id', () => {
    const problems: string[] = []
    for (let k = 0; k < graph.edgeTo.length; k++) {
      const to = graph.edgeTo[k]
      if (!Number.isInteger(to) || to < 0 || to >= graph.nodeCount) {
        problems.push(`edgeTo[${k}] = ${String(to)}`)
      }
    }
    expectNoProblems(problems, 'edgeTo range')
  })

  it('node coordinates are finite and inside the field', () => {
    expectAllFinite(graph.nodeX, 'nav nodeX')
    expectAllFinite(graph.nodeZ, 'nav nodeZ')
    const problems: string[] = []
    for (let i = 0; i < graph.nodeCount; i++) {
      if (
        graph.nodeX[i] < field.minX ||
        graph.nodeX[i] > field.maxX ||
        graph.nodeZ[i] < field.minZ ||
        graph.nodeZ[i] > field.maxZ
      ) {
        problems.push(`#${i} (${graph.nodeX[i]}, ${graph.nodeZ[i]})`)
      }
    }
    expectNoProblems(problems, 'node inside field')
  })

  it('edge weights are finite and strictly positive', () => {
    expectAllFinite(graph.edgeCost, 'edgeCost')
    expectAllFinite(graph.edgeLength, 'edgeLength')
    expectAllFinite(graph.edgeWidth, 'edgeWidth')
    const problems: string[] = []
    for (let k = 0; k < graph.edgeTo.length; k++) {
      if (graph.edgeCost[k] <= 0 || graph.edgeLength[k] <= 0 || graph.edgeWidth[k] <= 0) {
        problems.push(
          `edge ${k}: cost ${graph.edgeCost[k]}, length ${graph.edgeLength[k]}, width ${graph.edgeWidth[k]}`,
        )
      }
    }
    expectNoProblems(problems, 'edge weights')
  })

  it('there are no self-edges', () => {
    const problems: string[] = []
    for (let i = 0; i < graph.nodeCount; i++) {
      for (let k = graph.edgeStart[i]; k < graph.edgeStart[i + 1]; k++) {
        if (graph.edgeTo[k] === i) problems.push(`node ${i} at slot ${k}`)
      }
    }
    expectNoProblems(problems, 'self-edges')
  })

  it('every edge appears in both directions with the same weights', () => {
    // CSR here is an undirected graph stored twice. A one-way entry would make
    // A* find a route one way and fail the other, which reads as "the crowd
    // can get to the stage but never comes back".
    let missing = 0
    for (let i = 0; i < graph.nodeCount; i++) {
      for (let k = graph.edgeStart[i]; k < graph.edgeStart[i + 1]; k++) {
        const j = graph.edgeTo[k]
        let found = false
        for (let m = graph.edgeStart[j]; m < graph.edgeStart[j + 1]; m++) {
          if (
            graph.edgeTo[m] === i &&
            graph.edgeCost[m] === graph.edgeCost[k] &&
            graph.edgeLength[m] === graph.edgeLength[k] &&
            graph.edgeWidth[m] === graph.edgeWidth[k]
          ) {
            found = true
            break
          }
        }
        if (!found) missing++
      }
    }
    expect(missing).toBe(0)
  })

  it('edgeLength agrees with the distance between the endpoints it joins', () => {
    let worst = 0
    let worstAt = -1
    for (let i = 0; i < graph.nodeCount; i++) {
      for (let k = graph.edgeStart[i]; k < graph.edgeStart[i + 1]; k++) {
        const j = graph.edgeTo[k]
        const d = Math.hypot(graph.nodeX[i] - graph.nodeX[j], graph.nodeZ[i] - graph.nodeZ[j])
        const error = Math.abs(d - graph.edgeLength[k])
        if (error > worst) {
          worst = error
          worstAt = k
        }
      }
    }
    // TOLERANCE, and why it is not zero: `addEdge` computes the length from
    // Float64 scratch coordinates, but the graph stores Float32 ones, so a
    // 500 m ordinate loses ~6e-5 m. Measured worst case on this survey is
    // well under a millimetre; 1 cm is the assertion so a re-survey does not
    // break it.
    //
    // THERE IS A LATENT SECOND SOURCE: lengths are computed when the edge is
    // added, but `buildNavGraph` then NUDGES any node that is not on walkable
    // ground onto the nearest floor with `field.snap(xs[i], zs[i], probe, 4)`
    // — after every addEdge call. An edge touching a nudged node therefore
    // keeps its pre-nudge length and cost, which can be out by up to ~5.7 m
    // per end. It does not show up on this survey because the nudged nodes
    // happen to end up pruned, but the assertion below would catch it if the
    // data changed, and that is deliberate: a wrong edgeCost silently biases
    // every A* result.
    expect(worst).toBeLessThan(0.01)
    expect(worstAt).toBeGreaterThanOrEqual(0)
  })

  it('stats report the arrays that were actually built', () => {
    expect(graph.stats.nodeCount).toBe(graph.nodeCount)
    expect(graph.stats.edgeCount).toBe(graph.edgeTo.length)
    expectAllFinite(
      [
        graph.stats.nodeCount,
        graph.stats.edgeCount,
        graph.stats.latticeNodes,
        graph.stats.droppedNodes,
        graph.stats.prunedNodes,
        graph.stats.blockedEdges,
        graph.stats.buildMs,
      ],
      'nav graph stats',
    )
    for (const value of [
      graph.stats.latticeNodes,
      graph.stats.droppedNodes,
      graph.stats.prunedNodes,
      graph.stats.blockedEdges,
    ]) {
      expect(value).toBeGreaterThanOrEqual(0)
    }
    expect(Array.isArray(graph.stats.areasWithLattice)).toBe(true)
  })

  it('every node stands on walkable ground', () => {
    // A nav node inside a building or on water is a real bug: A* will happily
    // route a crowd through it and the steering layer then shoves everyone at a
    // wall. Reported with positions so it can be found on the map.
    const offenders: string[] = []
    for (let i = 0; i < graph.nodeCount; i++) {
      if (field.isWalkable(graph.nodeX[i], graph.nodeZ[i])) continue
      offenders.push(`#${i} (${graph.nodeX[i].toFixed(1)}, ${graph.nodeZ[i].toFixed(1)})`)
    }
    expect(`${offenders.length} of ${graph.nodeCount}: ${offenders.slice(0, 8).join(', ')}`).toBe(
      `0 of ${graph.nodeCount}: `,
    )
  })

  it('no node sits inside a building footprint', () => {
    const offenders: string[] = []
    for (let i = 0; i < graph.nodeCount; i++) {
      const building = field.buildingAt(graph.nodeX[i], graph.nodeZ[i])
      if (building) offenders.push(`#${i} in osm ${building.osm}`)
    }
    expect(offenders.slice(0, 8).join(', ')).toBe('')
  })

  it('every edge has clear ground along its whole length', () => {
    // buildNavGraph drops edges the raster rejects. Re-check it here, because
    // this is the property findRoute leans on when it string-pulls: it assumes
    // graph edges are already clear and only re-tests the two joining legs.
    let bad = 0
    for (let i = 0; i < graph.nodeCount; i++) {
      for (let k = graph.edgeStart[i]; k < graph.edgeStart[i + 1]; k++) {
        const j = graph.edgeTo[k]
        if (!field.lineOfSight(graph.nodeX[i], graph.nodeZ[i], graph.nodeX[j], graph.nodeZ[j])) {
          bad++
        }
      }
    }
    expect(bad).toBe(0)
  })

  it('the kept graph is connected per region', () => {
    // buildNavGraph promises "inside a core, every node can reach every other".
    // The default region is a single rectangle, so that means one component.
    const seen = new Uint8Array(graph.nodeCount)
    const stack: number[] = [0]
    seen[0] = 1
    let reached = 1
    while (stack.length > 0) {
      const v = stack.pop() as number
      for (let k = graph.edgeStart[v]; k < graph.edgeStart[v + 1]; k++) {
        const w = graph.edgeTo[k]
        if (seen[w]) continue
        seen[w] = 1
        reached++
        stack.push(w)
      }
    }
    expect(reached).toBe(graph.nodeCount)
  })

  it('nearestNode finds a node standing on it, and nothing far outside the world', () => {
    for (const i of [0, 1, graph.nodeCount >> 2, graph.nodeCount >> 1, graph.nodeCount - 1]) {
      const found = graph.nearestNode(graph.nodeX[i], graph.nodeZ[i])
      expect(found).toBeGreaterThanOrEqual(0)
      expect(graph.nodeX[found]).toBe(graph.nodeX[i])
      expect(graph.nodeZ[found]).toBe(graph.nodeZ[i])
    }
    expect(graph.nearestNode(50_000, 50_000)).toBe(-1)
    expect(graph.nearestNode(-50_000, -50_000)).toBe(-1)
    // And it honours its radius rather than always answering.
    expect(graph.nearestNode(50_000, 50_000, 10)).toBe(-1)
  })

  it('nearestVisibleNode prefers a node in sight, and only falls back when none is', () => {
    // The documented contract has two halves and both are checked here:
    //   (a) return a node with clear ground between it and the point, and
    //   (b) "Falls back to the plain nearest node" when there is none.
    // Half (b) is the one worth policing: a blind fallback returned while a
    // visible node was available means somebody's first leg walks into a wall.
    // So every blind answer is re-examined against the 16 truly nearest nodes,
    // which is the set the implementation says it considers.
    const blind: number[] = []
    let checked = 0
    let visible = 0
    let unserved = 0
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      if (!field.isWalkable(x, z)) continue
      const node = graph.nearestVisibleNode(field, x, z)
      // -1 is a real answer here, not a failure of this function: the ring
      // budget genuinely holds no node. Counted, and policed by the coverage
      // test below.
      if (node < 0) {
        unserved++
        continue
      }
      expect(node).toBeLessThan(graph.nodeCount)
      checked++
      if (field.lineOfSight(x, z, graph.nodeX[node], graph.nodeZ[node])) visible++
      else blind.push(i)
    }
    expect(checked).toBeGreaterThan(100)
    expect(unserved).toBeGreaterThanOrEqual(0)
    // Most of the served floor can see a node; pockets behind a wall cannot.
    expect(visible / checked).toBeGreaterThan(0.75)

    const order: number[] = Array.from({ length: graph.nodeCount }, (_unused, k) => k)
    const missed: string[] = []
    for (const i of blind) {
      const x = probes[i]
      const z = probes[i + 1]
      order.sort(
        (p, q) =>
          (graph.nodeX[p] - x) ** 2 +
          (graph.nodeZ[p] - z) ** 2 -
          ((graph.nodeX[q] - x) ** 2 + (graph.nodeZ[q] - z) ** 2),
      )
      for (let k = 0; k < Math.min(16, order.length); k++) {
        const n = order[k]
        if (field.lineOfSight(x, z, graph.nodeX[n], graph.nodeZ[n])) {
          missed.push(`(${x.toFixed(1)}, ${z.toFixed(1)}) could have seen node ${n}`)
          break
        }
      }
    }
    expect(`${missed.length} blind fallbacks with a visible alternative: ${missed
      .slice(0, 5)
      .join(' | ')}`).toBe('0 blind fallbacks with a visible alternative: ')
  })

  it('records how much walkable ground the nav graph does not cover', () => {
    // FINDING — the two modules' "nobody is ever stranded" guarantees disagree.
    //
    // walkable.ts keeps the largest connected component of CELLS and promises
    // "every walkable cell can reach every other walkable cell". navGraph.ts
    // keeps the largest connected component of NODES per region and promises
    // "inside a core, every node can reach every other". Those are two
    // different components: the node prune throws away whole streets whose
    // cells the raster still reports as standable (prunedNodes is a third of
    // the raw node count on this survey), and the desire-line the raster
    // carves is walkable by cells but is only a graph edge where a stitched
    // chain happened to be laid.
    //
    // The result is floor a person can stand on with no nav node within the
    // 125 m ring budget. crowdFlow spawns agents with `field.snap()` and
    // `field.randomPointNear()` — off the FIELD, not off the graph — and then
    // calls findRoute from the agent's live position, so this is reachable in
    // the shipping build, not a theoretical hole.
    //
    // This test does not fail the suite: it fixes the CURRENT numbers so the
    // gap cannot silently widen, and names the bug. The consequence is
    // asserted as a bug in `routing over the real survey` below.
    let walkableProbes = 0
    let unserved = 0
    let blind = 0
    let served = 0
    let worstDistance = 0
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      if (!field.isWalkable(x, z)) continue
      walkableProbes++
      const node = graph.nearestVisibleNode(field, x, z)
      if (node < 0) {
        unserved++
        continue
      }
      const d = Math.hypot(graph.nodeX[node] - x, graph.nodeZ[node] - z)
      if (d > worstDistance) worstDistance = d
      if (field.lineOfSight(x, z, graph.nodeX[node], graph.nodeZ[node])) served++
      else blind++
    }
    expect(walkableProbes).toBeGreaterThan(100)
    expect(served + blind + unserved).toBe(walkableProbes)
    // Measured at the time of writing: 172 served / 35 blind / 49 unserved of
    // 256 walkable probes on an 11 m grid. These bounds are deliberately loose
    // enough to survive a re-survey and tight enough to catch a regression.
    expect(served / walkableProbes).toBeGreaterThan(0.6)
    expect(unserved / walkableProbes).toBeLessThan(0.3)
    // nearestVisibleNode's `maxMetres` is a RING budget, not a distance bound:
    // it stops expanding at ceil(maxMetres / 25) buckets but never rejects a
    // node on distance, so it can answer with one further away than asked.
    expect(worstDistance).toBeGreaterThan(120)
    expect(worstDistance).toBeLessThan(25 * (Math.ceil(120 / 25) + 1) * Math.SQRT2)
  })

  it('is deterministic: two builds over the same field agree bit for bit', () => {
    const again = buildNavGraph(survey, field)
    expect(again.nodeCount).toBe(graph.nodeCount)
    expectIdentical(again.nodeX, graph.nodeX, 'nodeX')
    expectIdentical(again.nodeZ, graph.nodeZ, 'nodeZ')
    expectIdentical(again.edgeStart, graph.edgeStart, 'edgeStart')
    expectIdentical(again.edgeTo, graph.edgeTo, 'edgeTo')
    expectIdentical(again.edgeCost, graph.edgeCost, 'edgeCost')
    expectIdentical(again.edgeLength, graph.edgeLength, 'edgeLength')
    expectIdentical(again.edgeWidth, graph.edgeWidth, 'edgeWidth')
  })
})

// --- D. routing ---------------------------------------------------------------

/**
 * Deterministic, well-spread endpoints that are REALLY on the floor.
 *
 * Derived from the field rather than hard-coded: the surveyed area has already
 * been narrowed once in this tree, and a fixed list of coordinates quietly
 * stops being walkable when it is narrowed again — which is how a routing test
 * ends up proving nothing. Farthest-point sampling from the first walkable
 * probe is deterministic and picks endpoints that are genuinely far apart,
 * which is what forces A* to run instead of the short-hop short-circuit.
 */
function routeAnchors(count = 10): { x: number; z: number }[] {
  const walkable: number[] = []
  for (let i = 0; i < probes.length; i += 2) {
    const x = probes[i]
    const z = probes[i + 1]
    if (!field.isWalkable(x, z)) continue
    // Walkable is not enough: a third of the floor in this survey has no nav
    // node in reach (see "nav graph coverage of walkable ground" below). An
    // anchor there tests the coverage gap, not the router, so routing tests
    // start from ground the graph can actually serve.
    const node = graph.nearestVisibleNode(field, x, z)
    if (node < 0) continue
    if (!field.lineOfSight(x, z, graph.nodeX[node], graph.nodeZ[node])) continue
    walkable.push(i)
  }
  const chosen: { x: number; z: number }[] = []
  if (walkable.length === 0) return chosen
  const first = walkable[0]
  chosen.push({ x: probes[first], z: probes[first + 1] })
  while (chosen.length < count) {
    let bestI = -1
    let bestD = -1
    for (const i of walkable) {
      const x = probes[i]
      const z = probes[i + 1]
      let nearest = Infinity
      for (const c of chosen) {
        const d = (c.x - x) ** 2 + (c.z - z) ** 2
        if (d < nearest) nearest = d
      }
      if (nearest > bestD) {
        bestD = nearest
        bestI = i
      }
    }
    if (bestI < 0 || bestD <= 0) break
    chosen.push({ x: probes[bestI], z: probes[bestI + 1] })
  }
  return chosen
}

/** Every waypoint pair of a route, sampled at half-cell spacing. */
function sampleRoute(route: RouteBuffer, step: number): Float64Array {
  const xs: number[] = []
  for (let i = 0; i + 1 < route.count; i++) {
    const ax = route.points[i * 2]
    const az = route.points[i * 2 + 1]
    const bx = route.points[(i + 1) * 2]
    const bz = route.points[(i + 1) * 2 + 1]
    const length = Math.hypot(bx - ax, bz - az)
    const steps = Math.max(1, Math.ceil(length / step))
    for (let s = 0; s <= steps; s++) {
      const t = s / steps
      xs.push(ax + (bx - ax) * t, az + (bz - az) * t)
    }
  }
  return Float64Array.from(xs)
}

function snapshotPoints(route: RouteBuffer): Float32Array {
  return route.points.slice(0, route.count * 2)
}

describe('routing over the real survey', () => {
  beforeEach(() => {
    clearRouteCache()
  })

  it('plans a route between far-apart anchors at all', () => {
    const anchors = routeAnchors()
    expect(anchors.length).toBeGreaterThanOrEqual(6)
    const route = createRouteBuffer()
    let planned = 0
    for (let a = 0; a < anchors.length; a++) {
      for (let b = a + 1; b < anchors.length; b++) {
        if (findRoute(graph, field, anchors[a].x, anchors[a].z, anchors[b].x, anchors[b].z, route)) {
          planned++
        }
      }
    }
    // Every node is in one component and every anchor snapped onto it, so a
    // route must exist between essentially all of them.
    const pairs = (anchors.length * (anchors.length - 1)) / 2
    expect(planned / pairs).toBeGreaterThan(0.9)
  })

  it('never emits a NaN waypoint, and reports a sane distance', () => {
    const anchors = routeAnchors()
    const route = createRouteBuffer()
    for (let a = 0; a < anchors.length; a++) {
      for (let b = 0; b < anchors.length; b++) {
        if (a === b) continue
        if (!findRoute(graph, field, anchors[a].x, anchors[a].z, anchors[b].x, anchors[b].z, route))
          continue
        expect(route.count).toBeGreaterThanOrEqual(2)
        expect(route.count).toBeLessThanOrEqual(route.points.length >> 1)
        expectAllFinite(snapshotPoints(route), 'route points', 2)
        expect(Number.isFinite(route.distance)).toBe(true)
        expect(route.distance).toBeGreaterThan(0)
        // A route may wander, but never less than the straight line.
        const direct = Math.hypot(anchors[b].x - anchors[a].x, anchors[b].z - anchors[a].z)
        expect(route.distance).toBeGreaterThanOrEqual(direct - 1e-3)
        // The ends are the caller's own points, verbatim through Float32.
        expect(route.points[0]).toBe(Math.fround(anchors[a].x))
        expect(route.points[1]).toBe(Math.fround(anchors[a].z))
        expect(route.points[(route.count - 1) * 2]).toBe(Math.fround(anchors[b].x))
        expect(route.points[(route.count - 1) * 2 + 1]).toBe(Math.fround(anchors[b].z))
      }
    }
  })

  it('HEADLINE: no route ever crosses a building or open water', () => {
    // Densely sampled along EVERY segment, not just at the waypoints. A filter
    // that tests only the endpoints is how this tree has previously shipped a
    // walkway over the backwater.
    const anchors = routeAnchors()
    const route = createRouteBuffer()
    const step = field.cell * 0.5
    const offenders: string[] = []
    let sampled = 0
    let routes = 0
    for (let a = 0; a < anchors.length; a++) {
      for (let b = 0; b < anchors.length; b++) {
        if (a === b) continue
        if (!findRoute(graph, field, anchors[a].x, anchors[a].z, anchors[b].x, anchors[b].z, route))
          continue
        routes++
        const points = sampleRoute(route, step)
        for (let i = 0; i < points.length; i += 2) {
          const x = points[i]
          const z = points[i + 1]
          sampled++
          if (!field.isWalkable(x, z)) {
            offenders.push(`anchor ${a}->${b} off-floor at (${x.toFixed(2)}, ${z.toFixed(2)})`)
          } else if (field.isBlocked(x, z)) {
            offenders.push(`anchor ${a}->${b} blocked at (${x.toFixed(2)}, ${z.toFixed(2)})`)
          } else {
            const building = field.buildingAt(x, z)
            if (building) {
              offenders.push(
                `anchor ${a}->${b} inside osm ${building.osm} at (${x.toFixed(2)}, ${z.toFixed(2)})`,
              )
            }
          }
        }
      }
    }
    expect(routes).toBeGreaterThan(50)
    expect(sampled).toBeGreaterThan(10_000)
    expect(`${offenders.length} bad samples: ${offenders.slice(0, 6).join(' | ')}`).toBe(
      '0 bad samples: ',
    )
  })

  it('HEADLINE: the same holds for routes between graph nodes across the map', () => {
    // A second, wider sweep whose endpoints are graph nodes rather than snapped
    // anchors, so the legs that join a walker to the network are trivial and
    // what is being tested is the string-pulled middle.
    const route = createRouteBuffer()
    const step = field.cell * 0.5
    const stride = Math.max(1, Math.floor(graph.nodeCount / 14))
    const picks: number[] = []
    for (let i = 0; i < graph.nodeCount && picks.length < 14; i += stride) picks.push(i)
    const offenders: string[] = []
    let routes = 0
    for (let a = 0; a < picks.length; a++) {
      for (let b = a + 1; b < picks.length; b++) {
        const i = picks[a]
        const j = picks[b]
        if (
          !findRoute(
            graph,
            field,
            graph.nodeX[i],
            graph.nodeZ[i],
            graph.nodeX[j],
            graph.nodeZ[j],
            route,
          )
        ) {
          continue
        }
        routes++
        const points = sampleRoute(route, step)
        for (let k = 0; k < points.length; k += 2) {
          const x = points[k]
          const z = points[k + 1]
          if (!field.isWalkable(x, z) || field.isBlocked(x, z) || field.buildingAt(x, z)) {
            offenders.push(`node ${i}->${j} at (${x.toFixed(2)}, ${z.toFixed(2)})`)
          }
        }
      }
    }
    expect(routes).toBeGreaterThan(50)
    expect(`${offenders.length} bad samples: ${offenders.slice(0, 6).join(' | ')}`).toBe(
      '0 bad samples: ',
    )
  })

  interface Sweep {
    tried: number
    refused: number
    clean: number
    dirty: number
    worstOffMetres: number
    examples: string[]
  }
  let sweepCache: Sweep | null = null

  /**
   * Route from EVERY walkable probe on the map to the three best-served
   * anchors, sample each polyline at half a cell, and classify the result.
   * This is the whole-population version of the headline test: the anchors
   * above are chosen to be well served, which is the right way to test the
   * router, but it is not the only ground a person can be standing on.
   */
  function routeSweep(): Sweep {
    if (sweepCache) return sweepCache
    const targets = routeAnchors().slice(0, 3)
    const route = createRouteBuffer()
    const result: Sweep = {
      tried: 0,
      refused: 0,
      clean: 0,
      dirty: 0,
      worstOffMetres: 0,
      examples: [],
    }
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      if (!field.isWalkable(x, z)) continue
      for (const t of targets) {
        if (Math.abs(t.x - x) < 1 && Math.abs(t.z - z) < 1) continue
        result.tried++
        if (!findRoute(graph, field, x, z, t.x, t.z, route)) {
          result.refused++
          continue
        }
        const points = sampleRoute(route, field.cell * 0.5)
        let off = 0
        for (let k = 0; k < points.length; k += 2) {
          if (!field.isWalkable(points[k], points[k + 1])) off++
        }
        if (off === 0) {
          result.clean++
          continue
        }
        result.dirty++
        const metres = off * field.cell * 0.5
        if (metres > result.worstOffMetres) result.worstOffMetres = metres
        if (result.examples.length < 5) {
          result.examples.push(
            `(${x}, ${z}) -> (${t.x}, ${t.z}): ${metres.toFixed(0)} m off the floor`,
          )
        }
      }
    }
    sweepCache = result
    return result
  }

  it('refuses outright when the start has no nav node at all', () => {
    // The good half of the behaviour, and the precondition for the bug test
    // below: on ground with no node inside the ring budget, nearestVisibleNode
    // returns -1 and findRoute correctly answers false rather than inventing
    // something. Asserted separately so the `it.fails` below cannot pass for
    // the wrong reason.
    const sweep = routeSweep()
    expect(sweep.tried).toBeGreaterThan(300)
    expect(sweep.refused).toBeGreaterThan(0)
    expect(sweep.clean).toBeGreaterThan(300)
    expect(sweep.refused + sweep.clean + sweep.dirty).toBe(sweep.tried)
  })

  it.fails('BUG: findRoute returns true with a leg straight through solid ground', () => {
    // GENUINE PRODUCTION BUG. Confirmed by reading findRoute(), and reproduced
    // minimally below.
    //
    // MINIMAL REPRODUCTION (default region, data/marine-drive-layout.json):
    //   start  (-69.5, -240.5)  — field.isWalkable === true, clearance 1.0 m
    //   target (  -3.5, -108.5) — field.isWalkable === true
    //   graph.nearestVisibleNode(field, -69.5, -240.5) === node 14 at
    //     (-7.2, -110.7), 144.0 m away, with lineOfSight === FALSE.
    //   findRoute returns TRUE with 3 waypoints:
    //     (-69.5, -240.5) -> (-7.2, -110.7) -> (-3.5, -108.5)
    //   Every WAYPOINT is walkable; the 144 m first LEG is not. Sampling that
    //   leg at half a cell finds 184 samples (~92 m of it) off the floor.
    //
    // WHY: `nearestVisibleNode` is documented to "fall back to the plain
    // nearest node" when nothing is in sight, and findRoute's only defence
    // against that is `repairVisibility`, which probes at most 30 m from the
    // start. Over a 144 m blocked leg it always fails. When it fails, NO
    // intermediate point is inserted and the function carries on:
    //
    //     if (!field.lineOfSight(sx, sz, firstX, firstZ) &&
    //         repairVisibility(field, sx, sz, firstX, firstZ, via)) { ... }
    //
    // The string pull cannot remove the leg either — with no later point in
    // sight from the start it falls back to `best = anchor + 1` and keeps it.
    //
    // WHY IT IS A BUG AND NOT A DOCUMENTED LIMIT: findRoute says "Returns
    // false when either end is off the walkable network". BOTH ends here are
    // on it, so neither escape clause applies, and walkable.ts's stated hard
    // guarantee is "a person can never be inside a building". crowdFlow spawns
    // agents with `field.snap()` / `field.randomPointNear()` off the FIELD and
    // then calls findRoute from the agent's live position, so this is the
    // shipping path, not a synthetic one.
    //
    // ROOT CAUSE is upstream: the raster keeps a larger connected component
    // than the graph does (see "records how much walkable ground the nav graph
    // does not cover"). Either the graph must cover every walkable cell, or
    // findRoute must refuse when the joining leg cannot be made clear.
    //
    // NOT FIXED HERE: routing.ts and navGraph.ts belong to other agents.
    const sweep = routeSweep()
    expect(
      `${sweep.dirty} of ${sweep.tried} routes leave the floor (worst ${sweep.worstOffMetres.toFixed(
        0,
      )} m): ${sweep.examples.join(' | ')}`,
    ).toBe('0 routes leave the floor')
  })

  it('is deterministic across a cleared cache', () => {
    const anchors = routeAnchors()
    const first = createRouteBuffer()
    const second = createRouteBuffer()
    for (let a = 0; a < anchors.length; a++) {
      for (let b = a + 1; b < anchors.length; b++) {
        clearRouteCache()
        const okA = findRoute(
          graph,
          field,
          anchors[a].x,
          anchors[a].z,
          anchors[b].x,
          anchors[b].z,
          first,
        )
        clearRouteCache()
        const okB = findRoute(
          graph,
          field,
          anchors[a].x,
          anchors[a].z,
          anchors[b].x,
          anchors[b].z,
          second,
        )
        expect(okB).toBe(okA)
        if (!okA) continue
        expect(second.count).toBe(first.count)
        expect(second.truncated).toBe(first.truncated)
        expect(second.distance).toBe(first.distance)
        expectIdentical(snapshotPoints(second), snapshotPoints(first), `route ${a}->${b}`)
      }
    }
  })

  it('the path cache returns the same route, not merely a valid one', () => {
    const anchors = routeAnchors()
    const first = createRouteBuffer()
    const second = createRouteBuffer()
    clearRouteCache()
    let compared = 0
    for (let a = 0; a < anchors.length; a++) {
      for (let b = a + 1; b < anchors.length; b++) {
        // Deliberately NOT clearing between the two calls.
        const okA = findRoute(
          graph,
          field,
          anchors[a].x,
          anchors[a].z,
          anchors[b].x,
          anchors[b].z,
          first,
        )
        const okB = findRoute(
          graph,
          field,
          anchors[a].x,
          anchors[a].z,
          anchors[b].x,
          anchors[b].z,
          second,
        )
        expect(okB).toBe(okA)
        if (!okA) continue
        compared++
        expect(second.count).toBe(first.count)
        expect(second.distance).toBe(first.distance)
        expectIdentical(snapshotPoints(second), snapshotPoints(first), `cached route ${a}->${b}`)
      }
    }
    expect(compared).toBeGreaterThan(20)
  })

  it('routingStats counts searches and cache hits', () => {
    const anchors = routeAnchors()
    const route = createRouteBuffer()
    clearRouteCache()
    const before = { ...routingStats() }
    // Far enough apart to need the graph rather than the direct short-circuit.
    let a = 0
    let b = anchors.length - 1
    for (let i = 0; i < anchors.length; i++) {
      for (let j = i + 1; j < anchors.length; j++) {
        if (Math.hypot(anchors[j].x - anchors[i].x, anchors[j].z - anchors[i].z) > 300) {
          a = i
          b = j
        }
      }
    }
    expect(findRoute(graph, field, anchors[a].x, anchors[a].z, anchors[b].x, anchors[b].z, route))
      .toBe(true)
    const afterFirst = { ...routingStats() }
    expect(afterFirst.searches).toBe(before.searches + 1)
    expect(findRoute(graph, field, anchors[a].x, anchors[a].z, anchors[b].x, anchors[b].z, route))
      .toBe(true)
    const afterSecond = { ...routingStats() }
    expect(afterSecond.searches).toBe(afterFirst.searches)
    expect(afterSecond.cacheHits).toBe(afterFirst.cacheHits + 1)
    expect(afterSecond.expansions).toBeGreaterThanOrEqual(afterFirst.expansions)
    // routingStats hands back the LIVE object, which is why every assertion
    // above spreads it into a snapshot first. Pin that down so a future change
    // to a defensive copy is a deliberate one.
    expect(routingStats()).toBe(routingStats())
  })

  it('start == target produces a degenerate but well-formed route', () => {
    const anchors = routeAnchors()
    const route = createRouteBuffer()
    for (const anchor of anchors) {
      const ok = findRoute(graph, field, anchor.x, anchor.z, anchor.x, anchor.z, route)
      expect(ok).toBe(true)
      expect(route.count).toBe(2)
      expectAllFinite(snapshotPoints(route), 'degenerate route', 2)
      expect(route.distance).toBe(0)
      expect(route.truncated).toBe(false)
      expect(route.points[0]).toBe(Math.fround(anchor.x))
      expect(route.points[2]).toBe(Math.fround(anchor.x))
    }
  })

  it('a buffer too small to hold two waypoints is refused', () => {
    const anchors = routeAnchors()
    const tooSmall = createRouteBuffer(1)
    expect(
      findRoute(graph, field, anchors[0].x, anchors[0].z, anchors[1].x, anchors[1].z, tooSmall),
    ).toBe(false)
    expect(tooSmall.count).toBe(0)
    expect(tooSmall.distance).toBe(0)
  })

  it('a long route into a tiny buffer is decimated and flagged, never overrun', () => {
    const anchors = routeAnchors()
    const capacity = 4
    const small = createRouteBuffer(capacity)
    let sawTruncated = false
    for (let a = 0; a < anchors.length; a++) {
      for (let b = a + 1; b < anchors.length; b++) {
        if (!findRoute(graph, field, anchors[a].x, anchors[a].z, anchors[b].x, anchors[b].z, small))
          continue
        expect(small.count).toBeLessThanOrEqual(capacity)
        expect(small.count).toBeGreaterThanOrEqual(2)
        expectAllFinite(snapshotPoints(small), 'decimated route', 2)
        expect(Number.isFinite(small.distance)).toBe(true)
        if (small.truncated) {
          sawTruncated = true
          // NOTE: `truncated` does NOT imply `count === capacity`. The
          // decimation keeps every keepEvery-th interior point, with
          // keepEvery = ceil((count-2)/(capacity-2)); when that divides
          // unevenly the result is SHORTER than the buffer. Verified against
          // writeRoute() in routing.ts — this is the intended uniform-stride
          // behaviour, not an off-by-one.
          expect(small.count).toBeGreaterThanOrEqual(2)
        }
      }
    }
    expect(sawTruncated).toBe(true)
  })

  it('unsmoothed routes are still finite and still end where they were asked to', () => {
    const anchors = routeAnchors()
    const route = createRouteBuffer()
    let planned = 0
    for (let a = 0; a < anchors.length; a++) {
      for (let b = a + 1; b < anchors.length; b++) {
        if (
          !findRoute(graph, field, anchors[a].x, anchors[a].z, anchors[b].x, anchors[b].z, route, {
            smooth: false,
          })
        ) {
          continue
        }
        planned++
        expectAllFinite(snapshotPoints(route), 'raw route', 2)
        expect(route.count).toBeGreaterThanOrEqual(2)
        expect(route.points[(route.count - 1) * 2]).toBe(Math.fround(anchors[b].x))
        expect(route.points[(route.count - 1) * 2 + 1]).toBe(Math.fround(anchors[b].z))
      }
    }
    expect(planned).toBeGreaterThan(20)
  })

  it('keepLeft keeps every waypoint on the floor (but NOT the legs between them)', () => {
    // FINDING, recorded rather than asserted away. `keepLeft` shifts interior
    // waypoints sideways and re-tests only THE WAYPOINT (`isWalkable` plus a
    // 0.6 m clearance), never the two legs into and out of it. With a 1.2 m
    // bias the polyline therefore clips corners it was string-pulled to clear,
    // and a dense sweep of the resulting legs finds samples off the floor —
    // see the reported numbers below.
    //
    // NOT marked `it.fails`, and the suite is not failed on it, because
    // `RouteOptions.keepLeft` has no caller in src/: the lane bias that ships
    // is `steering.ts`'s own `keepLeftBias`, applied per-agent at steering
    // time against the live raster. So this is a latent flaw in an unused
    // option, not a shipped defect — but it must not be switched on without
    // re-testing the legs.
    const anchors = routeAnchors()
    const route = createRouteBuffer()
    const step = field.cell * 0.5
    let planned = 0
    let offSamples = 0
    let totalSamples = 0
    let worstExcursion = 0
    for (let a = 0; a < anchors.length; a++) {
      for (let b = a + 1; b < anchors.length; b++) {
        if (
          !findRoute(graph, field, anchors[a].x, anchors[a].z, anchors[b].x, anchors[b].z, route, {
            keepLeft: 1.2,
          })
        ) {
          continue
        }
        planned++
        expectAllFinite(snapshotPoints(route), 'biased route', 2)
        // THE part the code does guarantee: every waypoint is standable.
        for (let i = 0; i < route.count; i++) {
          const x = route.points[i * 2]
          const z = route.points[i * 2 + 1]
          expect(field.isWalkable(x, z)).toBe(true)
        }
        const points = sampleRoute(route, step)
        for (let i = 0; i < points.length; i += 2) {
          totalSamples++
          if (field.isWalkable(points[i], points[i + 1])) continue
          offSamples++
          // How far off the floor the excursion actually goes.
          const out = { x: 0, z: 0 }
          if (field.snap(points[i], points[i + 1], out, 8)) {
            const d = Math.hypot(out.x - points[i], out.z - points[i + 1])
            if (d > worstExcursion) worstExcursion = d
          }
        }
      }
    }
    expect(planned).toBeGreaterThan(20)
    expect(totalSamples).toBeGreaterThan(1000)
    // The excursion is bounded by the bias itself plus the raster's own
    // half-cell: the shift cannot move a leg further than it moved its end.
    expect(worstExcursion).toBeLessThanOrEqual(1.2 + field.cell)
    // Reported as a number rather than asserted to zero, because that is the
    // honest state of it: on the well-served anchors used here the bias happens
    // to clip nothing, but nothing in the code prevents it.
    expect(offSamples).toBeLessThanOrEqual(Math.ceil(totalSamples * 0.02))
  })

  it('a target deep inside a building still yields a well-formed answer', () => {
    // What findRoute actually guarantees is in its own words: "Returns false
    // when either end is off the walkable network." It does NOT promise to
    // refuse an unreachable target — it hands back the caller's own point as
    // the final waypoint. So the contract asserted here is: either false, or a
    // finite path whose LAST LEG is the only part off the floor, with every
    // earlier waypoint standable. Steering is what stops at the door.
    const anchors = routeAnchors()
    const route = createRouteBuffer()
    // Targets taken from the probe grid rather than from building centroids: a
    // bounding-box centroid is not necessarily inside its own footprint. Sorted
    // by how close the nav graph gets, because a footprint 400 m from the
    // nearest node is refused for a different reason (no node at all) and would
    // tell us nothing about the in-a-building case.
    const inside: { x: number; z: number; d: number }[] = []
    for (let i = 0; i < probes.length; i += 2) {
      const x = probes[i]
      const z = probes[i + 1]
      if (!field.buildingAt(x, z)) continue
      if (field.isWalkable(x, z)) continue
      const node = graph.nearestNode(x, z, 1000)
      if (node < 0) continue
      inside.push({ x, z, d: Math.hypot(graph.nodeX[node] - x, graph.nodeZ[node] - z) })
    }
    inside.sort((a, b) => a.d - b.d)
    expect(inside.length).toBeGreaterThan(0)

    let planned = 0
    let refused = 0
    for (const target of inside.slice(0, 12)) {
      const ok = findRoute(graph, field, anchors[0].x, anchors[0].z, target.x, target.z, route)
      if (!ok) {
        refused++
        expect(route.count).toBe(0)
        continue
      }
      planned++
      expectAllFinite(snapshotPoints(route), 'route into a building', 2)
      expect(route.count).toBeGreaterThanOrEqual(2)
      expect(Number.isFinite(route.distance)).toBe(true)
      expect(route.distance).toBeGreaterThan(0)
      // Every waypoint but the last is standable: the graph nodes it strings
      // together are all on the floor.
      for (let i = 0; i < route.count - 1; i++) {
        expect(field.isWalkable(route.points[i * 2], route.points[i * 2 + 1])).toBe(true)
      }
      // And the last point is exactly what the caller asked for, not a guess.
      expect(route.points[(route.count - 1) * 2]).toBe(Math.fround(target.x))
      expect(route.points[(route.count - 1) * 2 + 1]).toBe(Math.fround(target.z))
    }
    expect(planned + refused).toBe(Math.min(12, inside.length))
    // Both answers are legitimate under the contract as written; what matters
    // is that neither produces a NaN or an empty-but-true buffer.
    expect(planned).toBeGreaterThan(0)
  })

  it('a start far outside the rastered world is refused', () => {
    const anchors = routeAnchors()
    const route = createRouteBuffer()
    expect(
      findRoute(graph, field, 50_000, 50_000, anchors[0].x, anchors[0].z, route),
    ).toBe(false)
    expect(route.count).toBe(0)
    expect(
      findRoute(graph, field, anchors[0].x, anchors[0].z, 50_000, 50_000, route),
    ).toBe(false)
    expect(route.count).toBe(0)
  })
})
