/**
 * GEOMETRY INVARIANTS
 *
 * Everything asserted here is a property the GPU or the player would notice:
 * a NaN in a position buffer (the whole draw call vanishes), an index past the
 * end of the vertex array (an undefined read), a normal that is not unit
 * length (every lighting term wrong by that factor), a triangle wound against
 * its own normal (an invisible face on a single-sided material), a stats field
 * that disagrees with the array it describes (a budget report that lies), a
 * seeded builder that is not actually deterministic, or a bridge mounted at
 * the wrong yaw.
 *
 * Measured numbers in here were read off the real modules, in Node, not
 * guessed. Where a value is pinned exactly it is because the module promises
 * an exact value; where it is pinned with a tolerance the tolerance is stated
 * and justified in a comment.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { Color, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three'

import {
  expectAllFinite,
  expectIdentical,
  expectIndicesInRange,
  expectNoneBelow,
  expectUnitNormals,
} from '../helpers/numeric'

import { BRIDGE, CHANNEL, CHANNEL_WIDTH, WALKWAY } from '../../src/world/marine/composition'
// The pedestrian contract, so the geometry can be measured against the thing
// that walks on it rather than only against itself.
import { BRIDGE_NAV, BRIDGE_APPROACH_FEET, bridgeHeightAt } from '../../src/world/navigation'
// The solid railing, which the drawn one has to be the picture of.
import { railRuns } from '../../src/world/marine/overlook/site'
import { WALKWAY_PATH } from '../../src/world/marine/survey'
import {
  DECK_THICKNESS as WALKWAY_DECK_THICKNESS,
  SEA_WALL_DROP,
  STATION_STEP,
  buildOffsetLine,
  buildPaving,
  buildPavingTexture,
  buildRibbon,
  emptySurface,
  hexToRgb,
  miterOffset,
  quad,
  ribbonPoint,
  sampleOffsetLine,
  samplePoint,
  sampleRibbon,
  toGeometry,
  type Ribbon,
  type Vec2,
} from '../../src/world/marine/walkway/paving'

import {
  ABUTMENT_OVERLAP,
  ARCH_LEAN,
  ARCH_TUBE_RADIUS,
  CROSSING_FRACTION_OF_RISE,
  DECK_CAMBER_RISE,
  DEFAULT_ARCH_RISE,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SPAN,
  REFERENCE_PAINT,
  REFERENCE_RATIOS,
  STAYS_PER_ARCH_FACE,
  SURVEY_SPAN,
  archCrossingStations,
  archCrossingY,
  archHeightAt,
  archLandmarks,
  archPoint,
  archSpringingZ,
  archTipZ,
  archCentreline,
  bridgeBoundingSphere,
  bridgeReflectors,
  bridgeSurfaceY,
  buildDeckGeometry,
  buildGlowGeometry,
  buildLightPoints,
  buildSteelGeometry,
  APPROACH_RAIL_SETBACK,
  approachFootX,
  KIND_ARCH,
  KIND_CROWN,
  KIND_RAIL,
  KIND_SOFFIT,
  createPainter,
  deckLength,
  deckSurfaceY,
  lightPointCount,
  navigationClearance,
  resolveDims,
  ribStations,
  stayStations,
  sweepTube,
  walkableWidth,
  waterPoolSize,
} from '../../src/world/marine/bridge/bridgeGeometry'

import { buildCity } from '../../src/world/city/buildingGeometry'
import { FACADE } from '../../src/world/city/facade'

import {
  CANOPY_ANCHOR_Y,
  CANOPY_RADIUS,
  CANOPY_RIM_Y,
  CROWN_RISE,
  SHELL_SCALE,
  TREE_HEIGHT,
  buildShellGeometry,
  canopyPoint,
  crownNoise,
  domeProfile,
  meridian,
  outwardFrom,
  rawSurface,
  surfaceNormal,
} from '../../src/world/raintree/crown'

import {
  TUFT_GRID,
  TUFT_SPAN,
  buildLitterGeometry,
  buildLitterInstances,
  buildTuftGeometry,
  buildTuftInstances,
  createScatterMaterial,
  toInstanced,
} from '../../src/world/detail/scatter'

/* ------------------------------------------------------------------ *
 * Local helpers
 * ------------------------------------------------------------------ */

type RawGeometry = {
  positions: ArrayLike<number>
  normals: ArrayLike<number>
  indices: ArrayLike<number>
}

type AttributeHost = {
  attributes: Record<string, { array: ArrayLike<number> } | undefined>
}

/** Everything a geometry's buffers must satisfy at once. */
function expectSaneIndexedGeometry(g: RawGeometry, label: string): void {
  expect(g.positions.length % 3, `${label}: position length`).toBe(0)
  expect(g.normals.length, `${label}: one normal per position`).toBe(g.positions.length)
  expectAllFinite(g.positions, `${label} positions`, 3)
  expectAllFinite(g.normals, `${label} normals`, 3)
  expectIndicesInRange(g.indices, g.positions.length / 3, `${label} indices`)
}

/**
 * Does each triangle's geometric normal agree with its own vertex normals?
 *
 * A single-sided material draws nothing where these disagree, which is the
 * failure mode found from one camera angle a week after shipping. Reported as
 * a count rather than asserted per triangle so the number is visible in the
 * failure message: every geometry in this suite comes out at EXACTLY zero
 * disagreeing triangles, which is why the threshold below is 0 and not a fudge.
 */
function windingAgreement(
  g: RawGeometry,
  label: string,
): { total: number; disagreeing: number; degenerate: number; worst: number[] } {
  const { positions: pos, normals: nor, indices: idx } = g
  let disagreeing = 0
  let degenerate = 0
  let total = 0
  const worst: number[] = []
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const a = idx[t] as number
    const b = idx[t + 1] as number
    const c = idx[t + 2] as number
    const ax = pos[a * 3] as number
    const ay = pos[a * 3 + 1] as number
    const az = pos[a * 3 + 2] as number
    const ux = (pos[b * 3] as number) - ax
    const uy = (pos[b * 3 + 1] as number) - ay
    const uz = (pos[b * 3 + 2] as number) - az
    const vx = (pos[c * 3] as number) - ax
    const vy = (pos[c * 3 + 1] as number) - ay
    const vz = (pos[c * 3 + 2] as number) - az
    const gx = uy * vz - uz * vy
    const gy = uz * vx - ux * vz
    const gz = ux * vy - uy * vx
    const glen = Math.hypot(gx, gy, gz)
    total += 1
    if (glen < 1e-12) {
      degenerate += 1
      continue
    }
    const nx = ((nor[a * 3] as number) + (nor[b * 3] as number) + (nor[c * 3] as number)) / 3
    const ny =
      ((nor[a * 3 + 1] as number) + (nor[b * 3 + 1] as number) + (nor[c * 3 + 1] as number)) / 3
    const nz =
      ((nor[a * 3 + 2] as number) + (nor[b * 3 + 2] as number) + (nor[c * 3 + 2] as number)) / 3
    if ((gx * nx + gy * ny + gz * nz) / glen <= 0) {
      disagreeing += 1
      if (worst.length < 8) worst.push(t / 3)
    }
  }
  if (disagreeing > 0) {
    console.warn(
      `${label}: ${disagreeing}/${total} triangles wound against their vertex ` +
        `normals (first offenders ${worst.join(', ')})`,
    )
  }
  return { total, disagreeing, degenerate, worst }
}

/** Which vertex indices any triangle actually addresses. */
function referencedVertices(indices: ArrayLike<number>): Set<number> {
  const used = new Set<number>()
  for (let i = 0; i < indices.length; i += 1) used.add(indices[i] as number)
  return used
}

/** The normals of only the vertices a triangle actually uses. */
function normalsOfReferenced(
  normals: ArrayLike<number>,
  indices: ArrayLike<number>,
): Float32Array {
  const used = [...referencedVertices(indices)].sort((a, b) => a - b)
  const out = new Float32Array(used.length * 3)
  used.forEach((v, i) => {
    out[i * 3] = normals[v * 3] as number
    out[i * 3 + 1] = normals[v * 3 + 1] as number
    out[i * 3 + 2] = normals[v * 3 + 2] as number
  })
  return out
}

function attr(geometry: AttributeHost, name: string): Float32Array {
  const a = geometry.attributes[name]
  if (!a) throw new Error(`missing attribute ${name}`)
  return a.array as Float32Array
}

/** A synthetic 0,1,2,... index for a non-indexed triangle soup. */
function implicitIndex(vertexCount: number): Uint32Array {
  const out = new Uint32Array(vertexCount)
  for (let i = 0; i < vertexCount; i += 1) out[i] = i
  return out
}

/**
 * Min and max of one lane of a strided array, with the index of each.
 *
 * Range checks over a 16,384-float instance buffer are written through this
 * rather than as an `expect` per element ON PURPose: vitest's `expect` costs
 * roughly a millisecond once a soft failure message is attached, so 65,000 of
 * them is a 20 s test timeout rather than a check. One scan, two assertions,
 * and the offending index still comes out in the message.
 */
function laneExtent(
  values: ArrayLike<number>,
  stride: number,
  lane: number,
): { min: number; max: number; minAt: number; maxAt: number } {
  let min = Infinity
  let max = -Infinity
  let minAt = -1
  let maxAt = -1
  for (let i = lane; i < values.length; i += stride) {
    const v = values[i] as number
    if (v < min) {
      min = v
      minAt = Math.floor(i / stride)
    }
    if (v > max) {
      max = v
      maxAt = Math.floor(i / stride)
    }
  }
  return { min, max, minAt, maxAt }
}

/** Asserts one lane of a strided array stays inside [lo, hi]. */
function expectLaneWithin(
  values: ArrayLike<number>,
  stride: number,
  lane: number,
  lo: number,
  hi: number,
  label: string,
): void {
  const { min, max, minAt, maxAt } = laneExtent(values, stride, lane)
  expect(min, `${label}: element ${minAt} is ${min}, below ${lo}`).toBeGreaterThanOrEqual(lo)
  expect(max, `${label}: element ${maxAt} is ${max}, above ${hi}`).toBeLessThanOrEqual(hi)
}

/* ================================================================== *
 * A. The walkway ribbon
 * ================================================================== */

const WALKWAY_WIDTH = 12
const WALKWAY_HALF = WALKWAY_WIDTH / 2

/** Exactly what Scene.tsx renders — see src/world/Scene.tsx (~line 381). */
function productionRibbon(): Ribbon {
  return buildRibbon(WALKWAY, WALKWAY_WIDTH, STATION_STEP)
}

describe('walkway ribbon (paving.buildRibbon)', () => {
  const ribbon = productionRibbon()

  it('builds the production walkway to a self-consistent shape', () => {
    /*
     * DELIBERATELY NOT a pin on the measured station count and length.
     * The first version of this test asserted 563 stations and 618.736 m,
     * which are the numbers the composed WALKWAY happened to have when it was
     * written. The world is being resized — WALKWAY went to 263 stations and
     * ~290 m within the hour — and a count pinned to a composition someone is
     * actively editing fails on every intentional change, which teaches people
     * to ignore red. What has to hold whatever size the walkway is:
     *
     *   - a station roughly every STATION_STEP metres along the centreline,
     *   - one left and one right edge point per station,
     *   - arc length that actually reaches the end.
     *
     * The per-station geometry (unit tangents, the exact half-width offsets,
     * the normal convention, fold risk) is asserted in the tests below and
     * those are the ones that catch a real break.
     */
    expect(ribbon.stations.length).toBeGreaterThan(2)
    expect(ribbon.length).toBeGreaterThan(STATION_STEP * 2)
    // One station per step, give or take the final partial one and the
    // fillet-inserted stations at each corner.
    const expected = ribbon.length / STATION_STEP
    expect(ribbon.stations.length).toBeGreaterThanOrEqual(Math.floor(expected))
    expect(ribbon.stations.length).toBeLessThanOrEqual(Math.ceil(expected) + WALKWAY.length * 4)
    expect(ribbon.left.length).toBe(ribbon.stations.length)
    expect(ribbon.right.length).toBe(ribbon.stations.length)
    // The last station's own arc length is the ribbon's length.
    const last = ribbon.stations[ribbon.stations.length - 1]
    expect(last?.s).toBeCloseTo(ribbon.length, 6)
  })

  it('never emits a non-finite station, edge point or scalar', () => {
    const flat: number[] = []
    for (const s of ribbon.stations) flat.push(s.x, s.z, s.tx, s.tz, s.nx, s.nz, s.s)
    expectAllFinite(flat, 'ribbon stations', 7)
    expectAllFinite(ribbon.left.flat(), 'ribbon left edge', 2)
    expectAllFinite(ribbon.right.flat(), 'ribbon right edge', 2)
    expect(Number.isFinite(ribbon.length)).toBe(true)
    expect(Number.isFinite(ribbon.minRadius)).toBe(true)
  })

  it('carries a unit tangent and a unit LEFT normal at every station', () => {
    let worstTangent = 0
    let worstNormal = 0
    for (const s of ribbon.stations) {
      worstTangent = Math.max(worstTangent, Math.abs(Math.hypot(s.tx, s.tz) - 1))
      worstNormal = Math.max(worstNormal, Math.abs(Math.hypot(s.nx, s.nz) - 1))
      // The documented identity: left normal = up x tangent = (tz, -tx).
      // Exact, not approximate: the module assigns it directly.
      expect(s.nx).toBe(s.tz)
      expect(s.nz).toBe(-s.tx)
    }
    // Pure double rounding, about one ULP.
    expect(worstTangent).toBeLessThan(1e-12)
    expect(worstNormal).toBeLessThan(1e-12)
  })

  it('has monotonically non-decreasing arc length ending at `length`', () => {
    expect(ribbon.stations[0].s).toBe(0)
    for (let i = 1; i < ribbon.stations.length; i += 1) {
      expect(
        ribbon.stations[i].s,
        `station ${i} arc length went backwards`,
      ).toBeGreaterThanOrEqual(ribbon.stations[i - 1].s)
    }
    expect(ribbon.stations[ribbon.stations.length - 1].s).toBeCloseTo(ribbon.length, 9)
  })

  it('holds a constant 12 m width measured perpendicular to the centreline', () => {
    /*
     * WHAT "EXACTLY width/2" MEANS HERE. The naive readings of it are both
     * wrong, and asserting either of them would be a TEST bug, not a product
     * bug — so this is spelled out.
     *
     * `left[i]` is offset along the MITRED BISECTOR of the two adjacent
     * segment normals, scaled by 1 / cos(half the turn).
     *
     *   * The straight-line distance |left[i] - station| is therefore
     *     halfWidth / cos(turn/2) >= halfWidth. Measured on the production
     *     path: 6.000 to 6.00167 m. Asserted loosely.
     *   * The projection onto the STATION's own normal is not exact either,
     *     because the station frame comes from a central difference over
     *     centre[i-1]..centre[i+1] while the mitre comes from the two segment
     *     normals; at a bend those differ by half the turn. Measured spread:
     *     6.000 to 6.00167 m. Also asserted loosely.
     *   * What IS exact, and what the module's header actually promises, is
     *     the perpendicular distance from the edge vertex to BOTH ADJACENT
     *     CENTRELINE SEGMENTS. That is asserted to 1e-9.
     */
    const stations = ribbon.stations
    let worstPerpendicular = 0
    let worstFrameProjection = 0
    let worstChord = 0
    let worstSpan = 0
    let worstPerpendicularAt = -1
    let crossedOver = -1

    /** Signed perpendicular distance from `p` to the line a -> b, left positive. */
    const sideOf = (a: Vec2, b: Vec2, p: readonly [number, number]): number => {
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const len = Math.hypot(dx, dz) || 1
      // The left normal of a -> b is (dz, -dx) / len.
      return ((p[0] - a[0]) * dz + (p[1] - a[1]) * -dx) / len
    }

    for (let i = 0; i < stations.length; i += 1) {
      const s = stations[i]
      const l = ribbon.left[i]
      const r = ribbon.right[i]
      const here: Vec2 = [s.x, s.z]

      for (const j of [i - 1, i]) {
        if (j < 0 || j + 1 >= stations.length) continue
        const a: Vec2 = [stations[j].x, stations[j].z]
        const b: Vec2 = [stations[j + 1].x, stations[j + 1].z]
        const error = Math.max(
          Math.abs(sideOf(a, b, l) - WALKWAY_HALF),
          Math.abs(sideOf(a, b, r) + WALKWAY_HALF),
        )
        if (error > worstPerpendicular) {
          worstPerpendicular = error
          worstPerpendicularAt = i
        }
      }

      const projLeft = (l[0] - here[0]) * s.nx + (l[1] - here[1]) * s.nz
      const projRight = (r[0] - here[0]) * s.nx + (r[1] - here[1]) * s.nz
      worstFrameProjection = Math.max(
        worstFrameProjection,
        Math.abs(projLeft - WALKWAY_HALF),
        Math.abs(projRight + WALKWAY_HALF),
      )
      worstChord = Math.max(
        worstChord,
        Math.abs(Math.hypot(l[0] - here[0], l[1] - here[1]) - WALKWAY_HALF),
      )
      worstSpan = Math.max(
        worstSpan,
        Math.abs(Math.hypot(l[0] - r[0], l[1] - r[1]) - WALKWAY_WIDTH),
      )
      // Left and right are on opposite sides, never crossed over.
      if (crossedOver < 0 && !(projLeft > 0 && projRight < 0)) crossedOver = i
    }

    expect(crossedOver, 'a station whose left and right edges crossed over').toBe(-1)
    expect(
      worstPerpendicular,
      `perpendicular distance from an edge vertex to its adjacent centreline ` +
        `segments (worst at station ${worstPerpendicularAt})`,
    ).toBeLessThan(1e-9)
    // 1.7 mm of mitre flare over a 12 m ribbon on the production path.
    expect(worstFrameProjection, 'station-frame projection').toBeLessThan(0.005)
    expect(worstChord, 'bisector chord flare').toBeLessThan(0.005)
    expect(worstSpan, 'left-to-right span').toBeLessThan(0.01)
  })

  it('meets its own precondition on the production path', () => {
    expect(ribbon.foldRisk).toBe(false)
    expect(ribbon.closedRing).toBe(false)
    expect(ribbon.clampedJoints).toBe(0)
    expect(ribbon.minRadius).toBeGreaterThan(WALKWAY_HALF)
    expect(ribbon.minRadius).toBeCloseTo(8.1, 6)
  })

  it('builds the real surveyed walkway too', () => {
    const surveyed = buildRibbon(WALKWAY_PATH, WALKWAY_WIDTH, STATION_STEP)
    expect(surveyed.stations.length).toBe(763)
    expect(surveyed.length).toBeCloseTo(837.8, 1)
    expect(surveyed.foldRisk).toBe(false)
  })

  it('returns an empty ribbon for degenerate input instead of throwing', () => {
    const degenerate: readonly (readonly Vec2[])[] = [
      [],
      [[0, 0]],
      [
        [0, 0],
        [0, 0],
      ],
      [
        [1, 1],
        [1, 1.00001],
      ],
    ]
    for (const path of degenerate) {
      const r = buildRibbon(path, 12, STATION_STEP)
      expect(r.stations).toHaveLength(0)
      expect(r.left).toHaveLength(0)
      expect(r.right).toHaveLength(0)
      expect(r.length).toBe(0)
      expect(r.foldRisk).toBe(false)
      expect(r.closedRing).toBe(false)
    }
  })

  it('warns, rather than silently folding, on a hostile path', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      // A ~170-degree hairpin on an 8.5 m leg: constant width and a clean
      // inner edge are contradictory below halfWidth, and the module says so.
      const hairpin = buildRibbon(
        [
          [0, 0],
          [8.5, 0],
          [0, 0.7],
        ],
        12,
        STATION_STEP,
      )
      expect(hairpin.foldRisk).toBe(true)
      expect(hairpin.minRadius).toBeLessThan(WALKWAY_HALF)
      expect(warn).toHaveBeenCalled()
      expect(String(warn.mock.calls[0]?.[0])).toContain('[walkway]')
      expectAllFinite(hairpin.left.flat(), 'hairpin left edge', 2)
      expectAllFinite(hairpin.right.flat(), 'hairpin right edge', 2)

      warn.mockClear()
      const ring = buildRibbon(
        [
          [0, 0],
          [50, 0],
          [50, 50],
          [0, 50],
          [0, 0],
        ],
        12,
        STATION_STEP,
      )
      expect(ring.closedRing).toBe(true)
      expect(warn).toHaveBeenCalled()
      expect(String(warn.mock.calls[0]?.[0])).toContain('closes on itself')
    } finally {
      warn.mockRestore()
    }
  })

  it('miterOffset emits one point per input point', () => {
    const line: readonly Vec2[] = [
      [0, 0],
      [10, 0],
      [20, 4],
      [30, 4],
    ]
    const left = miterOffset(line, 3)
    const right = miterOffset(line, -3)
    expect(left.edge).toHaveLength(line.length)
    expect(right.edge).toHaveLength(line.length)
    expect(left.clamped).toBe(0)
    expectAllFinite(left.edge.flat(), 'miterOffset left', 2)
    expectAllFinite(right.edge.flat(), 'miterOffset right', 2)
    // Positive offset is to the LEFT: for a path running +x the left normal is
    // (0, -1), so the edge lands at negative z.
    expect(left.edge[0][1]).toBeLessThan(0)
    expect(right.edge[0][1]).toBeGreaterThan(0)
    expect(miterOffset([], 3).edge).toHaveLength(0)
    expect(miterOffset([[2, 5]], 3).edge).toEqual([[2, 5]])
  })
})

describe('walkway ribbon sampling', () => {
  const ribbon = productionRibbon()
  const last = ribbon.stations[ribbon.stations.length - 1]

  it('clamps arc length at both ends and still returns finite fields', () => {
    for (const s of [-100, -1e9, ribbon.length + 100, Number.MAX_SAFE_INTEGER]) {
      const sample = sampleRibbon(ribbon, s)
      expectAllFinite(
        [sample.x, sample.z, sample.tx, sample.tz, sample.nx, sample.nz, sample.s],
        `sampleRibbon(${s})`,
      )
      expect(sample.s).toBeGreaterThanOrEqual(0)
      expect(sample.s).toBeLessThanOrEqual(ribbon.length)
      expect(Math.hypot(sample.tx, sample.tz)).toBeCloseTo(1, 9)
      expect(sample.nx).toBeCloseTo(sample.tz, 12)
      expect(sample.nz).toBeCloseTo(-sample.tx, 12)
    }
  })

  it('agrees with station 0 at s = 0 and the last station at s = length', () => {
    const head = sampleRibbon(ribbon, 0)
    expect(head.x).toBeCloseTo(ribbon.stations[0].x, 9)
    expect(head.z).toBeCloseTo(ribbon.stations[0].z, 9)
    expect(head.s).toBe(0)
    expect(head.left[0]).toBeCloseTo(ribbon.left[0][0], 9)
    expect(head.right[1]).toBeCloseTo(ribbon.right[0][1], 9)

    const tail = sampleRibbon(ribbon, ribbon.length)
    expect(tail.x).toBeCloseTo(last.x, 9)
    expect(tail.z).toBeCloseTo(last.z, 9)
    expect(tail.s).toBeCloseTo(ribbon.length, 9)
    const lastIndex = ribbon.left.length - 1
    expect(tail.left[0]).toBeCloseTo(ribbon.left[lastIndex][0], 9)
    expect(tail.right[1]).toBeCloseTo(ribbon.right[lastIndex][1], 9)

    // Over-running clamps to the same place as the exact end.
    const over = sampleRibbon(ribbon, ribbon.length + 250)
    expect(over.x).toBeCloseTo(tail.x, 12)
    expect(over.z).toBeCloseTo(tail.z, 12)
  })

  it('samples an empty ribbon without throwing', () => {
    const empty = buildRibbon([], 12, STATION_STEP)
    const sample = sampleRibbon(empty, 17)
    expectAllFinite([sample.x, sample.z, sample.tx, sample.tz, sample.s], 'empty sample')
    expect(ribbonPoint(empty, 4, 2, 6)).toEqual([0, 0])
  })

  it('samplePoint and ribbonPoint hold their inset perpendicular to the path', () => {
    const sample = sampleRibbon(ribbon, 300)
    for (const offset of [0, 1.5, 3, 5.9, -1.5, -5.9]) {
      const p = samplePoint(sample, offset, WALKWAY_HALF)
      expectAllFinite(p, `samplePoint(${offset})`, 2)
      const proj = (p[0] - sample.x) * sample.nx + (p[1] - sample.z) * sample.nz
      expect(proj).toBeCloseTo(offset, 6)
    }
    for (const index of [0, 1, 280, ribbon.stations.length - 1]) {
      const p = ribbonPoint(ribbon, index, 4.75, WALKWAY_HALF)
      expectAllFinite(p, `ribbonPoint(${index})`, 2)
    }
    // A zero half width collapses onto the centreline rather than dividing by 0.
    expect(samplePoint(sample, 3, 0)).toEqual([sample.x, sample.z])
  })

  it('builds offset lines whose cumulative table is monotone and ends at length', () => {
    for (const offset of [4.75, -4.75]) {
      const line = buildOffsetLine(ribbon, offset, WALKWAY_HALF)
      expect(line.points).toHaveLength(ribbon.stations.length)
      expect(line.cumulative).toHaveLength(ribbon.stations.length)
      expect(line.cumulative[0]).toBe(0)
      for (let i = 1; i < line.cumulative.length; i += 1) {
        expect(line.cumulative[i]).toBeGreaterThanOrEqual(line.cumulative[i - 1])
      }
      expect(line.cumulative[line.cumulative.length - 1]).toBeCloseTo(line.length, 9)
      expectAllFinite(line.points.flat(), `offset line ${offset}`, 2)

      const mid = sampleOffsetLine(line, line.length / 2)
      expectAllFinite([mid.x, mid.z, mid.tx, mid.tz, mid.nx, mid.nz], 'sampleOffsetLine')
      expect(Math.hypot(mid.tx, mid.tz)).toBeCloseTo(1, 9)
      for (const s of [-50, line.length + 50]) {
        const clamped = sampleOffsetLine(line, s)
        expectAllFinite([clamped.x, clamped.z], `sampleOffsetLine(${s})`)
      }
    }
  })
})

/* ================================================================== *
 * B. The paving surface
 * ================================================================== */

describe('walkway paving (paving.buildPaving)', () => {
  const ribbon = productionRibbon()
  const paving = buildPaving(ribbon, WALKWAY_WIDTH, 'right')

  it('emits a non-indexed, fully populated vertex-coloured surface', () => {
    const geometry = paving.geometry
    expect(geometry.index, 'paving is deliberately non-indexed').toBeNull()
    const position = attr(geometry, 'position')
    const normal = attr(geometry, 'normal')
    const color = attr(geometry, 'color')
    const uv = attr(geometry, 'uv')
    expect(position).toBeInstanceOf(Float32Array)
    const vertices = position.length / 3
    expect(vertices).toBe(paving.triangles * 3)
    // Scales with the walkway, which is being resized — so the invariant is
    // "triangles track the station count", not a pinned 21,356. See the note
    // on the ribbon shape test above.
    expect(paving.triangles).toBeGreaterThan(ribbon.stations.length)
    expect(normal.length).toBe(vertices * 3)
    expect(color.length).toBe(vertices * 3)
    expect(uv.length).toBe(vertices * 2)
    expectAllFinite(position, 'paving positions', 3)
    expectAllFinite(normal, 'paving normals', 3)
    expectAllFinite(color, 'paving colors', 3)
    expectAllFinite(uv, 'paving uvs', 2)
    expectUnitNormals(normal, 'paving normals')
  })

  it('keeps every colour channel in [0, 1]', () => {
    const color = attr(paving.geometry, 'color')
    let lo = Infinity
    let hi = -Infinity
    for (const c of color) {
      if (c < lo) lo = c
      if (c > hi) hi = c
    }
    expect(lo).toBeGreaterThanOrEqual(0)
    expect(hi).toBeLessThanOrEqual(1)
  })

  it('drops no lower than the sea wall it documents', () => {
    // The lowest thing in this surface is the sea wall face, which runs from
    // the deck (y = 0) down to -SEA_WALL_DROP; the road-side slab edge reaches
    // only -DECK_THICKNESS. So -SEA_WALL_DROP is the real floor, and it is hit.
    const position = attr(paving.geometry, 'position')
    expectNoneBelow(position, -SEA_WALL_DROP - 1e-6, 'paving y', 3, 1)
    expect(SEA_WALL_DROP).toBeGreaterThan(WALKWAY_DECK_THICKNESS)
    let lowest = Infinity
    for (let i = 1; i < position.length; i += 3) lowest = Math.min(lowest, position[i])
    expect(lowest).toBeCloseTo(-SEA_WALL_DROP, 6)
  })

  it('winds every triangle to agree with its own normal', () => {
    const position = attr(paving.geometry, 'position')
    const report = windingAgreement(
      {
        positions: position,
        normals: attr(paving.geometry, 'normal'),
        indices: implicitIndex(position.length / 3),
      },
      'paving',
    )
    expect(report.total).toBe(paving.triangles)
    expect(report.disagreeing, 'triangles wound against their normal').toBe(0)
  })

  it('is byte-identical for a fixed seed', () => {
    const a = buildPaving(ribbon, WALKWAY_WIDTH, 'right', 7)
    const b = buildPaving(ribbon, WALKWAY_WIDTH, 'right', 7)
    expect(a.triangles).toBe(b.triangles)
    for (const name of ['position', 'normal', 'color', 'uv']) {
      expectIdentical(attr(a.geometry, name), attr(b.geometry, name), `paving ${name}`)
    }
    // A different seed must actually change the stone, or the seed is a lie.
    expect(
      Array.from(attr(buildPaving(ribbon, WALKWAY_WIDTH, 'right', 8).geometry, 'color')),
    ).not.toEqual(Array.from(attr(a.geometry, 'color')))
  })

  it('mirrors the surface when the water changes hands', () => {
    const left = buildPaving(ribbon, WALKWAY_WIDTH, 'left')
    expect(left.triangles).toBe(paving.triangles)
    const mirrored = attr(left.geometry, 'position')
    const original = attr(paving.geometry, 'position')
    let differences = 0
    for (let i = 0; i < mirrored.length; i += 1) if (mirrored[i] !== original[i]) differences += 1
    expect(differences, 'waterSide had no effect').toBeGreaterThan(0)
    expectAllFinite(mirrored, 'left-water paving', 3)
  })

  it('emits nothing at all for a degenerate ribbon', () => {
    const result = buildPaving(buildRibbon([], 12, STATION_STEP), 12, 'right')
    expect(result.triangles).toBe(0)
    expect(attr(result.geometry, 'position')).toHaveLength(0)
  })
})

/* ================================================================== *
 * C. The quad winding contract
 * ================================================================== */

describe('paving.quad', () => {
  const RED: readonly [number, number, number] = [1, 0, 0]

  it('emits six vertices in the given order when the winding already agrees', () => {
    const surface = emptySurface()
    // (b - a) x (c - a) = +y, which is the normal supplied: no reversal.
    const a: readonly [number, number, number] = [0, 0, 0]
    const b: readonly [number, number, number] = [0, 0, 1]
    const c: readonly [number, number, number] = [1, 0, 1]
    const d: readonly [number, number, number] = [1, 0, 0]
    quad(surface, a, b, c, d, [0, 1, 0], RED, 0.5)
    expect(surface.positions).toHaveLength(18)
    expect(surface.normals).toHaveLength(18)
    expect(surface.colors).toHaveLength(18)
    expect(surface.uvs).toHaveLength(12)
    expect(surface.positions.slice(0, 9)).toEqual([...a, ...b, ...c])
    expect(surface.positions.slice(9)).toEqual([...a, ...c, ...d])
    // uv is (x, z) * uvScale.
    expect(surface.uvs.slice(0, 2)).toEqual([0, 0])
    expect(surface.uvs.slice(4, 6)).toEqual([0.5, 0.5])
  })

  it('REVERSES the winding when it disagrees with the supplied normal', () => {
    const surface = emptySurface()
    // The same ring the other way round: (b - a) x (c - a) = -y against +y.
    const a: readonly [number, number, number] = [0, 0, 0]
    const b: readonly [number, number, number] = [1, 0, 0]
    const c: readonly [number, number, number] = [1, 0, 1]
    const d: readonly [number, number, number] = [0, 0, 1]
    quad(surface, a, b, c, d, [0, 1, 0], RED, 1)
    expect(surface.positions).toHaveLength(18)
    // The documented reversal: a, d, c then a, c, b.
    expect(surface.positions.slice(0, 9)).toEqual([...a, ...d, ...c])
    expect(surface.positions.slice(9)).toEqual([...a, ...c, ...b])
  })

  it('leaves every emitted triangle facing the normal it was given, either way', () => {
    const rings: readonly (readonly (readonly [number, number, number])[])[] = [
      [
        [0, 0, 0],
        [0, 0, 1],
        [1, 0, 1],
        [1, 0, 0],
      ],
      [
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 1],
        [0, 0, 1],
      ],
    ]
    const normals: readonly (readonly [number, number, number])[] = [
      [0, 1, 0],
      [0, -1, 0],
    ]
    for (const ring of rings) {
      for (const normal of normals) {
        const surface = emptySurface()
        quad(surface, ring[0], ring[1], ring[2], ring[3], normal, RED, 1)
        const report = windingAgreement(
          { positions: surface.positions, normals: surface.normals, indices: implicitIndex(6) },
          'quad',
        )
        expect(report.total).toBe(2)
        expect(report.degenerate).toBe(0)
        expect(report.disagreeing).toBe(0)
      }
    }
  })

  it('toGeometry lays out the four attributes as Float32Arrays', () => {
    const surface = emptySurface()
    quad(surface, [0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 1, 0], [0.2, 0.3, 0.4], 0.5)
    const geometry = toGeometry(surface)
    expect(geometry.index).toBeNull()
    expect(attr(geometry, 'position')).toBeInstanceOf(Float32Array)
    expect(geometry.getAttribute('position').itemSize).toBe(3)
    expect(geometry.getAttribute('normal').itemSize).toBe(3)
    expect(geometry.getAttribute('color').itemSize).toBe(3)
    expect(geometry.getAttribute('uv').itemSize).toBe(2)
    expect(geometry.boundingSphere).not.toBeNull()
    expect(Number.isFinite(geometry.boundingSphere?.radius ?? NaN)).toBe(true)
    expect(toGeometry(emptySurface()).getAttribute('position').count).toBe(0)
  })

  it('hexToRgb round-trips the palette into [0, 1]', () => {
    expect(hexToRgb('#000000')).toEqual([0, 0, 0])
    expect(hexToRgb('#ffffff')).toEqual([1, 1, 1])
    const [r, g, b] = hexToRgb('#b6a287')
    expect(r).toBeCloseTo(0xb6 / 255, 12)
    expect(g).toBeCloseTo(0xa2 / 255, 12)
    expect(b).toBeCloseTo(0x87 / 255, 12)
  })
})

/* ================================================================== *
 * D. The paving texture
 * ================================================================== */

describe('paving.buildPavingTexture', () => {
  it('bakes a tiling grain map in plain Node, with no canvas', () => {
    const texture = buildPavingTexture()
    const data = texture.image.data as Uint8Array
    expect(data).toBeInstanceOf(Uint8Array)
    expect(data.length).toBe(128 * 128 * 4)
    expectAllFinite(data, 'paving texture bytes', 4)
    // Greyscale with a solid alpha, scanned rather than asserted per texel.
    let notGrey = -1
    let notOpaque = -1
    for (let i = 0; i < data.length; i += 4) {
      if (notGrey < 0 && (data[i] !== data[i + 1] || data[i] !== data[i + 2])) notGrey = i / 4
      if (notOpaque < 0 && data[i + 3] !== 255) notOpaque = i / 4
    }
    expect(notGrey, 'first non-greyscale texel').toBe(-1)
    expect(notOpaque, 'first non-opaque texel').toBe(-1)
    // The grain has to have contrast, or it is a flat multiply doing nothing.
    const { min, max } = laneExtent(data, 4, 0)
    expect(min).toBeGreaterThanOrEqual(Math.round(0.78 * 255) - 1)
    expect(max).toBe(255)
    expect(max - min, 'grain contrast').toBeGreaterThan(20)
    const mean = texture.userData.grainMean as number
    expect(Number.isFinite(mean)).toBe(true)
    expect(mean).toBeGreaterThan(0.78)
    expect(mean).toBeLessThanOrEqual(1)
  })

  it('is byte-identical for a fixed seed and differs for another', () => {
    const a = buildPavingTexture(64, 7).image.data as Uint8Array
    const b = buildPavingTexture(64, 7).image.data as Uint8Array
    expectIdentical(a, b, 'paving texture')
    const c = buildPavingTexture(64, 11).image.data as Uint8Array
    expect(Array.from(c)).not.toEqual(Array.from(a))
  })
})

/* ================================================================== *
 * E. Bridge pure functions
 * ================================================================== */

describe('bridgeGeometry pure functions', () => {
  /*
   * EVERY DIMENSION IS A RATIO OF THE SPAN, and the span is the canal's.
   *
   * This block is the reason the suite can be trusted after a re-cut of the
   * channel: it asserts the PROPORTIONS off the reference sheet rather than the
   * metres they happen to come to today, so widening the canal cannot quietly
   * change the shape of the bridge. The metre figures are still shown, in the
   * assertion messages, because somebody reading a failure wants both.
   */
  it('derives every dimension as a ratio of the canal span', () => {
    const dims = resolveDims()
    const S = dims.span
    const ground = deckSurfaceY(dims.deckHeight)

    // The span is MEASURED off composition.CHANNEL, not typed here...
    expect(S).toBeCloseTo(CHANNEL_WIDTH, 12)
    // ...and it reconciles with the surveyed span of the real bridge.
    expect(Math.abs(S - SURVEY_SPAN), 'canal and survey disagree').toBeLessThan(0.2)

    expect(dims.archRise / S).toBeCloseTo(REFERENCE_RATIOS.archTip, 9)
    expect((archCrossingY(dims) - ground) / S).toBeCloseTo(REFERENCE_RATIOS.archCrossing, 9)
    expect(dims.deckWidth / S).toBeCloseTo(REFERENCE_RATIOS.deckWidth, 9)
    expect((2 * ARCH_TUBE_RADIUS) / S).toBeCloseTo(REFERENCE_RATIOS.archTubeDiameter, 9)
    expect(DECK_CAMBER_RISE / S).toBeCloseTo(REFERENCE_RATIOS.deckCamber, 9)

    // The crossing is below the tips, which is what leaves something to splay.
    expect(CROSSING_FRACTION_OF_RISE).toBeLessThan(1)
    expect(archCrossingY(dims)).toBeLessThan(ground + dims.archRise)

    // And the sheet's own confidence band on the stays is respected.
    expect(STAYS_PER_ARCH_FACE).toBeGreaterThanOrEqual(14)
    expect(STAYS_PER_ARCH_FACE).toBeLessThanOrEqual(20)

    // A different span scales the whole structure and keeps every ratio.
    const wide = resolveDims({ span: 60, archRise: REFERENCE_RATIOS.archTip * 60 })
    expect(wide.archRise / wide.span).toBeCloseTo(REFERENCE_RATIOS.archTip, 9)
    expect(resolveDims({ span: 40 })).toEqual({ ...dims, span: 40 })
  })

  it('keeps the deck FLAT, with the measured camber recorded and not applied', () => {
    /*
     * The sheet measures a 0.025 S camber. It is deliberately not built: the
     * walked surface is published to navigation, the crowd and the footstep
     * audio as a plane, and cambering the drawing alone is the exact defect
     * this module is worst for. The number is kept so a person can resolve it.
     * DO NOT "fix" this test by cambering the deck here only.
     */
    expect(DECK_CAMBER_RISE).toBeGreaterThan(0)
    const dims = resolveDims()
    const deckTop = deckSurfaceY(dims.deckHeight)
    for (const x of [-15, -8, -3, 0, 3, 8, 15]) {
      expect(bridgeSurfaceY(dims, x)).toBe(deckTop)
    }
  })

  it('derives the published scalars', () => {
    const dims = resolveDims()
    expect(deckSurfaceY()).toBe(2.4)
    expect(walkableWidth()).toBeCloseTo(DEFAULT_DECK_WIDTH - 0.4, 12)
    expect(deckLength()).toBeCloseTo(DEFAULT_SPAN + 2 * ABUTMENT_OVERLAP, 12)
    expect(navigationClearance()).toBeCloseTo(2.1, 12)
    // The clearance is what the boat fleet is sized against: positive, and
    // strictly below the walking surface.
    expect(navigationClearance()).toBeGreaterThan(0)
    expect(navigationClearance()).toBeLessThan(deckSurfaceY())
    expect(walkableWidth()).toBeLessThan(dims.deckWidth)
    // The springings stand well OUTSIDE the deck edge: both arches leave the
    // same abutment and lean in over the deck from there.
    expect(archSpringingZ(dims)).toBeGreaterThan(dims.deckWidth / 2)
    // And the springing offset is the lean, not a chosen margin: an arch
    // leaning at ARCH_LEAN from that z arrives at the centreline exactly at the
    // crossing height.
    expect(archSpringingZ(dims)).toBeCloseTo(
      (archCrossingY(dims) - deckSurfaceY(dims.deckHeight)) * Math.tan(ARCH_LEAN),
      9,
    )
  })

  /*
   * THE DEFINING SILHOUETTE, and a negative control for it.
   *
   * The real bridge is a crossed-arch footbridge: two arches that genuinely
   * MEET above the deck and whose tips splay out past the crossing. Flatten
   * that to one arch, or to two parallel ribs, and the whole likeness is gone
   * while every other assertion in this file still passes — which is precisely
   * what happened before, for an entire development cycle. These three tests
   * exist to fail in that case.
   */
  it('crosses its two arches, and they really touch', () => {
    const dims = resolveDims()
    const stations = archCrossingStations()
    expect(stations, 'the arches never cross').toHaveLength(2)
    expect(stations[0]).toBeCloseTo(-stations[1], 12)

    for (const t of stations) {
      const a = archPoint(dims, t, 1)
      const b = archPoint(dims, t, -1)
      // Same point in space, to the millimetre: that is a crossing, not a
      // near miss.
      expect(a.distanceTo(b), `arches miss each other at t = ${t}`).toBeLessThan(0.002)
      // On the deck centreline, at the height the sheet measures.
      expect(a.z).toBeCloseTo(0, 9)
      expect(a.y).toBeCloseTo(archCrossingY(dims), 9)
      expect(Math.abs(a.x)).toBeLessThan(dims.span / 2)
    }

    // Swept densely, the closest the two centrelines ever come is zero, and it
    // happens at a crossing station rather than somewhere else.
    let best = Infinity
    let bestT = NaN
    for (let i = -1000; i <= 1000; i++) {
      const t = i / 1000
      const d = archPoint(dims, t, 1).distanceTo(archPoint(dims, t, -1))
      if (d < best) {
        best = d
        bestT = t
      }
    }
    expect(best).toBeLessThan(0.01)
    expect(Math.abs(Math.abs(bestT) - Math.abs(stations[1]))).toBeLessThan(0.01)
  })

  it('splays the tips past the crossing, onto the far side', () => {
    const dims = resolveDims()
    const { crossings, tips } = archLandmarks(dims)
    expect(crossings).toHaveLength(2)
    expect(tips).toHaveLength(2)

    for (const { side, point } of tips) {
      // THE SIGN FLIP IS THE WHOLE THING: an arch springing on +z has its tip
      // over -z, because it has leaned clean across the deck. A plain pair of
      // parallel ribs never changes sign, and this is what fails if the form
      // reverts.
      expect(
        Math.sign(point.z),
        `the ${side > 0 ? '+z' : '-z'} arch no longer leans across the deck`,
      ).toBe(-side)
      expect(point.z).toBeCloseTo(archTipZ(dims, side), 9)
      // The tips are the highest points of the structure.
      expect(point.y).toBeCloseTo(deckSurfaceY(dims.deckHeight) + dims.archRise, 9)
      expect(point.y).toBeGreaterThan(archCrossingY(dims))
    }

    // And they are APART: two horns, not one apex.
    const splay = Math.abs(tips[0].point.z - tips[1].point.z)
    expect(splay, 'the two tips have collapsed into one apex').toBeGreaterThan(
      2 * ARCH_TUBE_RADIUS,
    )

    // Below the crossing the arches are on their own side; above it they have
    // swapped. Sampled, not asserted from the formula.
    const belowT = Math.min(...archCrossingStations().map(Math.abs)) + 0.3
    expect(archPoint(dims, belowT, 1).z).toBeGreaterThan(0)
    expect(archPoint(dims, belowT, -1).z).toBeLessThan(0)
  })

  it('is NOT a plain arch: the negative control', () => {
    const dims = resolveDims()
    /*
     * Three properties no single arch and no pair of parallel ribs can have.
     * If a later change flattens the crossed form back to the white truss arch
     * this module used to draw, at least one of these fails loudly.
     */
    // 1. The two arches are NOT at a constant z offset from each other.
    const offsets = [-0.9, -0.45, 0, 0.45, 0.9].map(
      (t) => archPoint(dims, t, 1).z - archPoint(dims, t, -1).z,
    )
    const spread = Math.max(...offsets) - Math.min(...offsets)
    expect(spread, 'the arches are parallel: this is not a crossed arch').toBeGreaterThan(1)
    // 2. That offset changes SIGN, which is the crossing itself.
    expect(Math.min(...offsets)).toBeLessThan(0)
    expect(Math.max(...offsets)).toBeGreaterThan(0)
    // 3. Each arch leans: its z at the springing and at the tip differ by the
    //    whole lean, so a vertical rib fails here too.
    for (const side of [1, -1] as const) {
      const foot = archPoint(dims, 1, side).z
      const tip = archPoint(dims, 0, side).z
      expect(Math.abs(foot - tip)).toBeCloseTo(dims.archRise * Math.tan(ARCH_LEAN), 6)
    }
  })

  it('publishes arch paths the lighting can trace without re-deriving them', () => {
    /*
     * §5 of the sheet: the arch TUBES THEMSELVES are the light source — they
     * read as continuous glowing lines. So the lighting has to walk the real
     * centreline of the real leaning arch, and this is the contract it walks.
     * Colours, order and sequence timing are NOT this module's business.
     */
    const dims = resolveDims()
    for (const side of [1, -1] as const) {
      const path = archCentreline(dims, side, 40)
      expect(path.length).toBeGreaterThanOrEqual(40)
      // Every sample is ON the arch: same height and z as `archPoint` at the
      // station its own x implies.
      for (const p of path) {
        const t = (2 * p.x) / dims.span
        const onArch = archPoint(dims, t, side)
        expect(p.distanceTo(onArch), `light path leaves the arch at x = ${p.x}`).toBeLessThan(0.01)
      }
      // Springing to springing, ends included.
      expect(path[0].x).toBeCloseTo(-dims.span / 2, 6)
      expect(path[path.length - 1].x).toBeCloseTo(dims.span / 2, 6)
      // Evenly along the curve: no chord more than 1.5x any other.
      const chords: number[] = []
      for (let i = 1; i < path.length; i++) chords.push(path[i].distanceTo(path[i - 1]))
      expect(Math.max(...chords) / Math.min(...chords)).toBeLessThan(1.5)
    }
  })

  it('states its paint in one correctable table', () => {
    // The sheet's colours are EYEBALL ESTIMATES, not pipetted samples, and the
    // whole point of the table is that correcting them is one edit. So: every
    // value is a hex colour, and there are no others anywhere in the module.
    const values = Object.values(REFERENCE_PAINT)
    expect(values.length).toBeGreaterThanOrEqual(5)
    for (const hex of values) expect(hex).toMatch(/^#[0-9a-f]{6}$/i)
    const source = readFileSync(
      new URL('../../src/world/marine/bridge/bridgeGeometry.ts', import.meta.url),
      'utf8',
    )
    const literals = source.match(/'#[0-9a-fA-F]{6}'/g) ?? []
    // The five paints, plus the two night colours the lighting agent owns.
    expect(literals.length, `stray colour literals: ${literals.join(' ')}`).toBeLessThanOrEqual(7)
  })

  it('normalises the arch catenary at the crown and both springings', () => {
    expect(archHeightAt(0)).toBe(DEFAULT_ARCH_RISE)
    expect(archHeightAt(1)).toBeCloseTo(0, 12)
    expect(archHeightAt(-1)).toBeCloseTo(0, 12)
    // Symmetric, monotone, never above the rise or below zero.
    let previous = DEFAULT_ARCH_RISE + 1
    let firstBad = ''
    for (let i = 0; i <= 200; i += 1) {
      const t = i / 200
      const h = archHeightAt(t)
      if (firstBad === '') {
        if (!Number.isFinite(h)) firstBad = `archHeightAt(${t}) is ${h}`
        else if (h < -1e-12) firstBad = `archHeightAt(${t}) = ${h} is below 0`
        else if (h > DEFAULT_ARCH_RISE + 1e-12) firstBad = `archHeightAt(${t}) = ${h} exceeds rise`
        else if (h > previous + 1e-12) firstBad = `archHeightAt(${t}) = ${h} rose again`
        else if (Math.abs(archHeightAt(-t) - h) > 1e-12) firstBad = `archHeightAt is asymmetric at ${t}`
      }
      previous = h
    }
    expect(firstBad, 'arch catenary').toBe('')
    // Clamped past the springing rather than diverging.
    expect(archHeightAt(4)).toBeCloseTo(0, 12)
    expect(archHeightAt(-4)).toBeCloseTo(0, 12)
  })

  it('places arch points in the documented local frame and mutates its target', () => {
    const dims = resolveDims()
    const target = new Vector3(99, 99, 99)
    // The TIP of the +z arch: over the centre of the span, at full rise, and
    // leaned across to the -z side.
    const returned = archPoint(dims, 0, 1, target)
    expect(returned).toBe(target)
    expect(target.x).toBeCloseTo(0, 12)
    expect(target.y).toBeCloseTo(dims.deckHeight + DEFAULT_ARCH_RISE, 12)
    expect(target.z).toBeCloseTo(archTipZ(dims, 1), 12)
    expect(target.z).toBeLessThan(0)

    // A SPRINGING of the -z arch: at the abutment, on the deck, and out at the
    // springing offset on its own side.
    archPoint(dims, 1, -1, target)
    expect(target.x).toBeCloseTo(dims.span / 2, 12)
    expect(target.y).toBeCloseTo(dims.deckHeight, 12)
    expect(target.z).toBeCloseTo(-archSpringingZ(dims), 12)
  })

  it('fans its stays evenly along the curve, inside the sheet\'s own band', () => {
    const dims = resolveDims()
    const stations = stayStations(dims)

    /*
     * COUNT. The sheet could not count the stays off a photograph and gives
     * 14-20 per arch face; `STAYS_PER_ARCH_FACE` is the midpoint and the two
     * shortest at each foot fall under `MIN_STAY_LENGTH_RATIO`, so fewer are
     * built than are sampled. Anything inside the band is honest; a count
     * outside it is not. NEEDS A PERSON TO CHECK against the video.
     */
    expect(stations.length).toBeGreaterThanOrEqual(14)
    expect(stations.length).toBeLessThanOrEqual(20)
    expect(stations.length).toBeLessThanOrEqual(STAYS_PER_ARCH_FACE)

    // Symmetric about the crown, inside the span, never on a springing.
    stations.forEach((t, i) => {
      expect(t).toBeCloseTo(-stations[stations.length - 1 - i], 9)
      expect(Math.abs(t)).toBeLessThan(1)
    })

    /*
     * EVEN SPACING ALONG THE CURVE, which is what the sheet says and is NOT an
     * even step in x: at this rise the arch turns through 67 degrees, so equal
     * steps in x bunch the cables badly at the haunches. Measured as the arc
     * between consecutive stations, lean included.
     */
    const arcTo = (t: number): number => {
      let total = 0
      const steps = 4000
      for (let i = 0; i < steps; i++) {
        const a = archPoint(dims, -1 + ((t + 1) * i) / steps, 1)
        const b = archPoint(dims, -1 + ((t + 1) * (i + 1)) / steps, 1)
        total += a.distanceTo(b)
      }
      return total
    }
    const gaps: number[] = []
    for (let i = 1; i < stations.length; i++) {
      gaps.push(arcTo(stations[i]) - arcTo(stations[i - 1]))
    }
    const spread = (Math.max(...gaps) - Math.min(...gaps)) / Math.min(...gaps)
    expect(spread, `stay spacing varies by ${(spread * 100).toFixed(1)}% along the arch`).toBeLessThan(
      0.08,
    )
  })

  it('keeps every stay and arch clear of the walking envelope', () => {
    /*
     * The stays' lower anchor is NOT CONFIRMED by the sheet — it says only
     * that they "fan down to the deck edges", and this module lands each arch's
     * stays on the edge beam on its own springing side. Whichever end they land
     * on, nothing may hang into the space a body occupies, and this is the
     * assertion that would catch the other choice going wrong.
     */
    const dims = resolveDims()
    const deckTop = deckSurfaceY(dims.deckHeight)
    const half = walkableWidth(dims.deckWidth) / 2
    const positions = attr(buildSteelGeometry(dims), 'position')
    let lowest = Infinity
    let at = ''
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]]
      if (Math.abs(z) > half) continue
      if (Math.abs(x) > deckLength(dims.span) / 2) continue
      if (y <= deckTop + 0.02) continue
      if (y < lowest) {
        lowest = y
        at = `(${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)})`
      }
    }
    // 2.2 m of headroom over the clear width, measured, not assumed.
    expect(lowest - deckTop, `steel hangs into the footway at ${at}`).toBeGreaterThan(2.2)
  })

  it('samples rib stations evenly across [-1, 1]', () => {
    expect(ribStations(4)).toEqual([-1, -0.5, 0, 0.5, 1])
    const many = ribStations(56)
    expect(many).toHaveLength(57)
    expect(many[0]).toBe(-1)
    expect(many[56]).toBeCloseTo(1, 12)
    expectAllFinite(many, 'ribStations(56)')
  })

  it('bounds and reflects the whole structure with finite numbers', () => {
    const dims = resolveDims()
    const sphere = bridgeBoundingSphere(dims)
    expect(Number.isFinite(sphere.radius)).toBe(true)
    expect(sphere.radius).toBeGreaterThan(deckLength(dims.span) / 2)
    // The sphere must actually contain the crown beacon and both deck ends,
    // or the renderer culls the arch independently of the deck.
    expect(sphere.containsPoint(new Vector3(0, dims.deckHeight + dims.archRise + 0.5, 0))).toBe(
      true,
    )
    expect(sphere.containsPoint(new Vector3(deckLength(dims.span) / 2, dims.deckHeight, 0))).toBe(
      true,
    )

    const pool = waterPoolSize(dims)
    expect(pool.length).toBeGreaterThan(deckLength(dims.span))
    expect(pool.width).toBeGreaterThan(archSpringingZ(dims) * 2)

    /*
     * FINDING (documentation, not geometry): `bridgeReflectors`' own comment
     * says it samples "six stations a rib" and totals "Fifteen, which leaves
     * the walkway and the boats room in the 24". The code samples FIVE
     * stations a rib and emits 2 x 5 + 2 x 3 + 1 = 17. The hard constraint is
     * the water module's slot budget — Scene.tsx passes
     * reflectorCapacity={24} — so 17 still fits, but the comment's arithmetic
     * is wrong by two and the headroom it promises is 7 slots, not 9.
     */
    const reflectors = bridgeReflectors(dims)
    expect(reflectors).toHaveLength(17)
    expect(reflectors.length, 'the water module only has 24 reflector slots').toBeLessThanOrEqual(
      24,
    )
    for (const r of reflectors) {
      expectAllFinite([r.x, r.y, r.z, r.intensity], 'reflector')
      expect(r.intensity).toBeGreaterThan(0)
      expect(r.color).toMatch(/^#[0-9a-f]{6}$/i)
      // Every reflected light is above the water, not inside it.
      expect(r.y).toBeGreaterThan(0)
    }
  })
})

/* ================================================================== *
 * F. Bridge geometry emitters
 * ================================================================== */

describe('bridgeGeometry emitters', () => {
  const dims = resolveDims()
  const steel = buildSteelGeometry(dims)
  const deck = buildDeckGeometry(dims)
  const glow = buildGlowGeometry(dims)

  it('builds the steel as one indexed, correctly wound mesh', () => {
    const positions = attr(steel, 'position')
    const normals = attr(steel, 'normal')
    const indices = steel.index?.array
    expect(indices, 'steel must be indexed').toBeDefined()
    expect(steel.getAttribute('position').count).toBe(11916)
    expect(indices).toBeInstanceOf(Uint16Array)
    expectSaneIndexedGeometry({ positions, normals, indices: indices as Uint16Array }, 'bridge steel')
    expectUnitNormals(normals, 'bridge steel normals')
    expectAllFinite(attr(steel, 'color'), 'bridge steel colors', 3)
    const report = windingAgreement(
      { positions, normals, indices: indices as Uint16Array },
      'bridge steel',
    )
    expect(report.total).toBe((indices as Uint16Array).length / 3)
    expect(report.degenerate).toBe(0)
    expect(report.disagreeing, 'steel triangles wound against their normal').toBe(0)
  })

  it('builds the deck and the glow with sane buffers', () => {
    for (const [label, geometry] of [
      ['bridge deck', deck],
      ['bridge glow', glow],
    ] as const) {
      const positions = attr(geometry, 'position')
      const normals = attr(geometry, 'normal')
      const indices = geometry.index?.array
      expect(indices, `${label} must be indexed`).toBeDefined()
      expectSaneIndexedGeometry(
        { positions, normals, indices: indices as ArrayLike<number> },
        label,
      )
      expectUnitNormals(normals, `${label} normals`)
      expectAllFinite(attr(geometry, 'color'), `${label} colors`, 3)
      const report = windingAgreement(
        { positions, normals, indices: indices as ArrayLike<number> },
        label,
      )
      expect(report.degenerate, `${label} degenerate triangles`).toBe(0)
      expect(report.disagreeing, `${label} winding`).toBe(0)
    }
    expect(deck.getAttribute('position').count).toBe(1608)
    expect(glow.getAttribute('position').count).toBe(531)
  })

  it('keeps every bridge vertex at or above the water surface', () => {
    /*
     * `buildDeckGeometry` states outright that "nothing in this module goes
     * below y = 0": the bank seats stand ON the water line and rise to the
     * soffit, and the rib shoes are explicitly clamped so the toe stops 0.3 m
     * above y = 0 with its own section radius allowed for. So y = 0 is the real
     * floor for all three parts and NOTHING is excluded here. Measured floors:
     * steel 0.635 m, deck 5.7e-8 m (the bank seat base — float noise on an
     * exact zero), glow 2.12 m.
     */
    const floor = -1e-6
    for (const [label, geometry] of [
      ['bridge steel', steel],
      ['bridge deck', deck],
      ['bridge glow', glow],
    ] as const) {
      expectNoneBelow(attr(geometry, 'position'), floor, `${label} y`, 3, 1)
    }

    // And nothing hangs into the navigation envelope over the channel: the
    // lowest deck vertex within the slab's own footprint must clear it.
    const position = attr(deck, 'position')
    let lowestOverChannel = Infinity
    for (let i = 0; i < position.length; i += 3) {
      if (
        Math.abs(position[i + 2]) <= dims.deckWidth / 2 + 1e-6 &&
        Math.abs(position[i]) <= dims.span / 2
      ) {
        lowestOverChannel = Math.min(lowestOverChannel, position[i + 1])
      }
    }
    expect(lowestOverChannel).toBeGreaterThanOrEqual(navigationClearance() - 1e-6)
  })

  it('agrees with its own closed-form bulb count, and is deterministic', () => {
    const geometry = buildLightPoints(dims)
    const count = geometry.getAttribute('position').count
    expect(count).toBe(lightPointCount(dims))
    expect(count).toBe(404)
    for (const [name, itemSize] of [
      ['position', 3],
      ['aTint', 3],
      ['aSeed', 1],
      ['aSize', 1],
      ['aKind', 1],
      ['aRun', 1],
    ] as const) {
      const a = geometry.getAttribute(name)
      expect(a, `missing ${name}`).toBeDefined()
      expect(a.itemSize).toBe(itemSize)
      expect(a.count).toBe(count)
      expectAllFinite(a.array as Float32Array, `light points ${name}`, itemSize)
    }
    // aRun is a 0..1 chase parameter; aKind is one of the four declared kinds.
    expectLaneWithin(attr(geometry, 'aRun'), 1, 0, 0, 1, 'light point aRun')
    expectLaneWithin(attr(geometry, 'aKind'), 1, 0, KIND_ARCH, KIND_CROWN, 'light point aKind')
    const kinds = new Set(attr(geometry, 'aKind'))
    expect([...kinds].sort()).toEqual([KIND_ARCH, KIND_RAIL, KIND_SOFFIT, KIND_CROWN].sort())
    expect(laneExtent(attr(geometry, 'aSize'), 1, 0).min).toBeGreaterThan(0)
    // Bulbs sit on the structure, so they are above the water too.
    expectNoneBelow(attr(geometry, 'position'), -1e-6, 'light point y', 3, 1)

    const again = buildLightPoints(dims)
    for (const name of ['position', 'aTint', 'aSeed', 'aSize', 'aKind', 'aRun']) {
      expectIdentical(attr(geometry, name), attr(again, name), `light points ${name}`)
    }
    // A different seed must move the shimmer phases.
    expect(Array.from(attr(buildLightPoints(dims, 12345), 'aSeed'))).not.toEqual(
      Array.from(attr(geometry, 'aSeed')),
    )
    // The closed form has to track a changed span, not just the default.
    const wide = resolveDims({ span: 60 })
    expect(buildLightPoints(wide).getAttribute('position').count).toBe(lightPointCount(wide))
  })
})

/* ================================================================== *
 * G. Bridge orientation against the channel
 * ================================================================== */

describe('bridge placement crosses the channel', () => {
  /*
   * THE ORIENTATION TEST. This project has already shipped a bridge mounted at
   * the wrong yaw, with its deck running ALONG the channel instead of across
   * it. `bridgeGeometry` is frame-agnostic — origin at the bridge centre on the
   * water surface, deck along local +x, arch up in +y, ribs at z = +/-
   * archOffsetZ — so the whole question lives in Scene.tsx.
   *
   * A JSX component's props cannot be imported, so the placement below is a
   * set of LITERALS MIRRORED FROM src/world/Scene.tsx (~line 422):
   *
   *   <group position={[BRIDGE[0], -2.4, BRIDGE[1]]} rotation={[0, Math.PI / 2, 0]}>
   *
   * and from its water, ~line 388:
   *
   *   <Backwaters ... level={-2.4} reflectorCapacity={24} />
   *
   * NOTE FOR WHOEVER READS THIS NEXT: the brief this suite was written from
   * said the group was mounted at y = 0 with the water at +0.06. It is not,
   * any more — Scene.tsx now mounts the bridge at the WATERLINE, y = -2.4,
   * which is -SEA_WALL_DROP, so the bridge's own local deck surface (+2.4)
   * lands at world y = 0, flush with the promenade, exactly as the bridge
   * module's header asks for. The literals below track the file as it stands.
   *
   * They must be changed together with those lines. The first test in this
   * block greps Scene.tsx, checks BOTH the literals and their meaning
   * (mount y === water level === -SEA_WALL_DROP, yaw === PI/2), and fails
   * loudly if either stops holding, rather than this suite silently adapting.
   */
  const SCENE_YAW = Math.PI / 2
  /** Y the bridge group is mounted at — the waterline. */
  const SCENE_MOUNT_Y = -2.4
  /** Water level, mirrored from Scene.tsx's <Backwaters level={-2.4} />. */
  const SCENE_WATER_LEVEL = -2.4

  const sceneSource = readFileSync(new URL('../../src/world/Scene.tsx', import.meta.url), 'utf8')

  it('still matches the placement Scene.tsx actually uses', () => {
    const mount = sceneSource.match(
      /position=\{\[BRIDGE\[0\],\s*(-?[\d.]+),\s*BRIDGE\[1\]\]\}\s*rotation=\{\[0,\s*Math\.PI\s*\/\s*2,\s*0\]\}/,
    )
    expect(
      mount,
      'Scene.tsx no longer mounts the bridge at [BRIDGE[0], <y>, BRIDGE[1]] with a ' +
        '+PI/2 Y rotation. Do NOT adapt this test silently: re-derive the ' +
        'orientation assertions below from the new placement and report the change.',
    ).not.toBeNull()
    expect(Number(mount?.[1]), 'bridge mount y drifted from Scene.tsx').toBe(SCENE_MOUNT_Y)

    const level = sceneSource.match(/<Backwaters[^>]*level=\{(-?[\d.]+)\}/)
    expect(level, 'Scene.tsx no longer sets an explicit backwater level').not.toBeNull()
    expect(Number(level?.[1]), 'backwater level drifted from Scene.tsx').toBe(SCENE_WATER_LEVEL)

    // And the meaning behind both literals: the bridge is mounted ON the water
    // surface, which is the walkway's sea-wall drop below the promenade. That
    // is the whole of the bridge module's vertical contract.
    expect(SCENE_MOUNT_Y).toBe(-SEA_WALL_DROP)
    expect(SCENE_WATER_LEVEL).toBe(SCENE_MOUNT_Y)
  })

  /** Rotate a local point by SCENE_YAW about +y, then place it in the world. */
  function toWorld(x: number, y: number, z: number): [number, number, number] {
    const c = Math.cos(SCENE_YAW)
    const s = Math.sin(SCENE_YAW)
    return [BRIDGE[0] + (x * c + z * s), SCENE_MOUNT_Y + y, BRIDGE[1] + (-x * s + z * c)]
  }

  const dims = resolveDims()
  const halfDeck = deckLength(dims.span) / 2
  const deckY = deckSurfaceY(dims.deckHeight)
  const endA = toWorld(-halfDeck, deckY, 0)
  const endB = toWorld(halfDeck, deckY, 0)

  const channelMinZ = Math.min(...CHANNEL.map((p) => p[1]))
  const channelMaxZ = Math.max(...CHANNEL.map((p) => p[1]))
  const channelMinX = Math.min(...CHANNEL.map((p) => p[0]))
  const channelMaxX = Math.max(...CHANNEL.map((p) => p[0]))

  it('reads the channel as a long east-west rectangle', () => {
    const width = channelMaxZ - channelMinZ
    const run = channelMaxX - channelMinX
    expect(run).toBeGreaterThan(width * 5)
    expect(width).toBeCloseTo(26, 6)
  })

  it('runs the deck perpendicular to the channel', () => {
    const deckAxis = [endB[0] - endA[0], endB[2] - endA[2]]
    const length = Math.hypot(deckAxis[0], deckAxis[1])
    expect(length).toBeCloseTo(deckLength(dims.span), 6)
    // The channel's long axis is world +x; the deck's component along it must
    // be ~0 for the crossing to be square.
    const degreesOffPerpendicular =
      (Math.asin(Math.min(1, Math.abs(deckAxis[0] / length))) * 180) / Math.PI
    expect(degreesOffPerpendicular, 'deck is not square to the channel').toBeLessThan(3)
  })

  it('lands the two deck ends on OPPOSITE banks', () => {
    const zs = [endA[2], endB[2]].sort((a, b) => a - b)
    expect(zs[0], `deck end ${zs[0]} is not clear of the channel's far edge`).toBeLessThan(
      channelMinZ,
    )
    expect(zs[1], `deck end ${zs[1]} is not clear of the channel's near edge`).toBeGreaterThan(
      channelMaxZ,
    )
    // And the bridge centre is over the water, not beside it.
    expect(BRIDGE[1]).toBeGreaterThan(channelMinZ)
    expect(BRIDGE[1]).toBeLessThan(channelMaxZ)
    expect(BRIDGE[0]).toBeGreaterThan(channelMinX)
    expect(BRIDGE[0]).toBeLessThan(channelMaxX)
  })

  it('spans at least the full width of the water', () => {
    expect(dims.span).toBeGreaterThanOrEqual(channelMaxZ - channelMinZ - 0.2)
    expect(deckLength(dims.span)).toBeGreaterThan(channelMaxZ - channelMinZ)
  })

  it('keeps the walking surface clear of the water and flush with the promenade', () => {
    const worldDeckY = endA[1]
    expect(worldDeckY).toBe(endB[1])
    expect(worldDeckY).toBeGreaterThan(SCENE_WATER_LEVEL)
    // Flush with the promenade, whose walking surface is world y = 0.
    expect(worldDeckY).toBeCloseTo(0, 12)
    expect(navigationClearance(dims.deckHeight)).toBeGreaterThan(0)
    // The group is mounted ON the water surface, so the headroom a boat gets
    // over the water is the clearance itself — no further deduction.
    const worldSoffitY = SCENE_MOUNT_Y + navigationClearance(dims.deckHeight)
    expect(worldSoffitY - SCENE_WATER_LEVEL).toBeCloseTo(navigationClearance(dims.deckHeight), 12)
    expect(worldSoffitY - SCENE_WATER_LEVEL).toBeGreaterThan(1.9)
    expect(worldSoffitY).toBeLessThan(worldDeckY)
  })

  it('lines its deck up with the promenade it is supposed to continue', () => {
    /*
     * This used to assert that BRIDGE was literally a vertex of WALKWAY. It no
     * longer is, ON PURPOSE: composition.ts was trimmed, and its own comment
     * says "the old south end at z=-186 was the bridge CENTRE, so the last
     * 13 m were paved out over the channel; it now stops at the south ramp
     * foot, where the bridge approach begins." Pinning the old arrangement was
     * testing a decision, not an invariant.
     *
     * What still has to be true is that someone can walk from the paving onto
     * the deck. That is two things: the walkway's last vertex must be on the
     * deck's axis, and it must reach the deck.
     *
     * BOTH NOW HOLD, and the finding this comment used to carry is closed.
     * It read: "the walkway ends at z = -158 and the deck's north end is at
     * -170.45, so there are 12.45 m of unpaved ground between the end of the
     * promenade and the start of the bridge", with the tolerance parked at 13 m
     * and the note that "a gap of zero is what it should eventually be".
     *
     * Two things closed it. The bridge module now BUILDS the 12 m approach
     * apron that navigation had always published, so those metres are paving
     * rather than field; and `composition.WALKWAY`'s last node moved to the
     * apron foot. So the measurement is no longer deck end to promenade but
     * APPROACH FOOT to promenade, and the tolerance is 1 cm rather than 13 m.
     * Anything bigger is a strip of bare ground at the mouth of the crossing.
     */
    const end = WALKWAY[WALKWAY.length - 1]
    expect(end, 'WALKWAY is empty').toBeDefined()
    if (end === undefined) return
    expect(end[0], 'the walkway no longer ends on the deck axis').toBeCloseTo(BRIDGE[0], 6)

    const footZ = BRIDGE[1] + approachFootX(dims.span)
    const gap = end[1] - footZ
    expect(gap, 'the walkway now ends PAST the approach, overlapping its paving').toBeLessThan(0.01)
    expect(
      gap,
      `${gap.toFixed(2)} m of unpaved ground between the promenade and the bridge approach`,
    ).toBeGreaterThan(-0.01)
  })

  /*
   * DRAWN SURFACE vs WALKED SURFACE, which is the one relationship on this
   * bridge that nothing in 356 tests was checking, and which was wrong by the
   * whole deck height.
   *
   * `navigation.bridgeHeightAt` is where the player's feet go. Every assertion
   * about it in `playerNav.test.ts` is DERIVED from `BRIDGE_NAV.deckY`, so it
   * passed just as happily when that number was 2.4 m too high and the player
   * was walking in the air over the handrails. The only way to catch that is to
   * measure the geometry itself, in world space, under the real mount — so this
   * raycasts the merged deck from above, exactly as a foot finds a floor.
   *
   * The 8 cm patch is because the paving is laid in bays with a 2 cm joint
   * between them: a single ray dropped into a joint reports the plate 5.5 cm
   * down, and a 2 cm groove is not a hole a foot falls into.
   */
  /*
   * THE PARAPET AND THE COLLIDERS, which is the same class of defect one step
   * along: a handrail you can walk through, or one that stops you where there
   * is nothing to see.
   *
   * The approach parapet is broken by an apron gate so a visitor can step
   * sideways onto the bench apron beside the footway. That gap is cut out of
   * the SOLID rail by `marine/overlook`'s `railRuns` and out of the DRAWN rail
   * by the bridge's `approachParapetRuns` — two code paths, two frames, one
   * published `BRIDGE_NAV.gate`. This casts a ray ACROSS the corridor at the
   * four rail heights, which is what a shoulder does, and insists steel is in
   * the way at every z a body is stopped and at no z it is not.
   */
  it('opens its parapet exactly where navigation opens the railing', () => {
    const mesh = new Mesh(buildSteelGeometry(dims), new MeshBasicMaterial())
    mesh.position.set(BRIDGE[0], SCENE_MOUNT_Y, BRIDGE[1])
    mesh.rotation.y = SCENE_YAW
    mesh.updateMatrixWorld(true)

    const caster = new Raycaster()
    const from = new Vector3()
    const railed = (z: number, side: 1 | -1): boolean => {
      const surface = bridgeHeightAt(BRIDGE_NAV.x, z) ?? 0
      for (const h of [0.3, 0.58, 0.86, 1.12]) {
        caster.set(from.set(BRIDGE_NAV.x, surface + h, z), new Vector3(side, 0, 0))
        caster.far = BRIDGE_NAV.halfWidth + 0.6
        const hits = caster.intersectObject(mesh, false)
        caster.far = Infinity
        if (hits.length > 0) return true
      }
      return false
    }

    const z0 = BRIDGE_APPROACH_FEET.north + APPROACH_RAIL_SETBACK
    const z1 = BRIDGE_APPROACH_FEET.south - APPROACH_RAIL_SETBACK
    const runs = railRuns(BRIDGE_NAV, z0, z1)
    // Four apron gates' worth of openings, plus the deck between them: the run
    // list must actually be cut, or this test passes by asserting nothing.
    expect(runs.length, 'the solid railing is not gapped at all').toBeGreaterThan(1)

    // A 0.12 m skin either side of each boundary is excluded: a ray exactly on
    // the end of a run is genuinely ambiguous, and a jamb post is 0.11 m thick.
    const stopped = (z: number): boolean => runs.some(([a, b]) => z > a + 0.12 && z < b - 0.12)
    const open = (z: number): boolean => !runs.some(([a, b]) => z > a - 0.12 && z < b + 0.12)

    let undrawn = ''
    let unstopped = ''
    let checked = 0
    for (let z = z0; z <= z1; z += 0.1) {
      for (const side of [1, -1] as const) {
        const drawn = railed(z, side)
        if (stopped(z)) {
          checked += 1
          if (!drawn && undrawn === '') undrawn = `z ${z.toFixed(2)}, side ${side}`
        } else if (open(z)) {
          checked += 1
          if (drawn && unstopped === '') unstopped = `z ${z.toFixed(2)}, side ${side}`
        }
      }
    }

    expect(checked).toBeGreaterThan(900)
    expect(undrawn, 'a body is stopped where no handrail is drawn').toBe('')
    expect(unstopped, 'a handrail is drawn where a body walks through it').toBe('')
  })

  it('draws its walking surface exactly where navigation walks people', () => {
    const mesh = new Mesh(buildDeckGeometry(dims), new MeshBasicMaterial())
    mesh.position.set(BRIDGE[0], SCENE_MOUNT_Y, BRIDGE[1])
    mesh.rotation.y = SCENE_YAW
    mesh.updateMatrixWorld(true)

    const caster = new Raycaster()
    const down = new Vector3(0, -1, 0)
    const from = new Vector3()
    const highest = (x: number, z: number): number | null => {
      let best: number | null = null
      for (const ox of [-0.04, 0, 0.04]) {
        for (const oz of [-0.04, 0, 0.04]) {
          caster.set(from.set(x + ox, SCENE_MOUNT_Y + 40, z + oz), down)
          const hits = caster.intersectObject(mesh, false)
          if (hits.length > 0 && (best === null || hits[0].point.y > best)) best = hits[0].point.y
        }
      }
      return best
    }

    // Every half metre from foot to foot, plus the four joins and the centre of
    // the span exactly, across the full clear width.
    const alongs: number[] = []
    for (let z = BRIDGE_APPROACH_FEET.north; z <= BRIDGE_APPROACH_FEET.south; z += 0.5) alongs.push(z)
    for (const z of [
      BRIDGE_APPROACH_FEET.north,
      BRIDGE_APPROACH_FEET.south,
      BRIDGE_NAV.z - BRIDGE_NAV.halfLength,
      BRIDGE_NAV.z + BRIDGE_NAV.halfLength,
      BRIDGE_NAV.z,
    ]) {
      alongs.push(z, z - 1e-4, z + 1e-4)
    }

    let worst = 0
    let worstAt = ''
    let unbuilt = ''
    let checked = 0
    for (const z of alongs) {
      for (const u of [-1, -0.5, 0, 0.5, 1]) {
        const x = BRIDGE_NAV.x + u * BRIDGE_NAV.halfWidth
        const walked = bridgeHeightAt(x, z)
        if (walked === null) continue
        checked += 1
        const drawn = highest(x, z)
        if (drawn === null) {
          if (unbuilt === '') unbuilt = `nothing is drawn under (${x}, ${z}), walked at ${walked}`
          continue
        }
        if (Math.abs(drawn - walked) > worst) {
          worst = Math.abs(drawn - walked)
          worstAt = `(${x.toFixed(2)}, ${z.toFixed(2)}): walked ${walked}, drawn ${drawn}`
        }
      }
    }

    expect(checked).toBeGreaterThan(500)
    expect(unbuilt, 'the player walks on something nobody built').toBe('')
    expect(worst, `drawn and walked surfaces disagree at ${worstAt}`).toBeLessThan(0.01)
  })
})

/* ================================================================== *
 * H. The Painter contract
 * ================================================================== */

describe('bridgeGeometry.createPainter', () => {
  function unitTube() {
    return sweepTube([new Vector3(0, 0, 0), new Vector3(1, 0, 0)], [0.1, 0.1], 6, true)
  }

  /*
   * FINDING: `build()` on an EMPTY painter does throw, but never with the
   * message the module wrote for it.
   *
   *   build() { const merged = mergeGeometries(parts, false); ...
   *             if (!merged) throw new Error('bridgeGeometry: nothing to merge') }
   *
   * With `parts` empty, three's `mergeGeometries` dereferences
   * `geometries[0].index` first and throws
   *
   *   TypeError: Cannot read properties of undefined (reading 'index')
   *
   * so the guard below it is unreachable for the empty case and the diagnostic
   * a caller actually sees names three, not this module. The contract
   * ("an empty build throws") holds; only the message is lost. A one-line
   * `if (parts.length === 0) throw ...` ahead of the merge would fix it.
   * NOT fixed here — this file owns no production code.
   *
   * Asserted as "throws", so the day the guard is moved up this test still
   * passes rather than pinning the bug in place.
   */
  it('throws when there is nothing to merge', () => {
    expect(() => createPainter().build()).toThrow()
  })

  it('throws on a second build, because the first consumed the parts', () => {
    const painter = createPainter()
    painter.add(unitTube(), '#ffffff')
    const merged = painter.build()
    expect(merged.getAttribute('position').count).toBeGreaterThan(0)
    // build() disposes and clears `parts`, so the painter is now empty — same
    // throw, same caveat about the message as above.
    expect(() => painter.build()).toThrow()
  })

  it('MUTATES the geometry it is handed', () => {
    const geometry = unitTube()
    const before = Float32Array.from(attr(geometry, 'position'))
    const painter = createPainter()
    painter.add(geometry, '#ff0000', [10, 20, 30])
    const after = attr(geometry, 'position')
    let moved = 0
    for (let i = 0; i < before.length; i += 1) if (after[i] !== before[i]) moved += 1
    expect(moved, 'add() did not transform its argument in place').toBeGreaterThan(0)
    // Translated by exactly the offset asked for.
    for (let i = 0; i < before.length; i += 3) {
      expect(after[i]).toBeCloseTo(before[i] + 10, 4)
      expect(after[i + 1]).toBeCloseTo(before[i + 1] + 20, 4)
      expect(after[i + 2]).toBeCloseTo(before[i + 2] + 30, 4)
    }
    // And given a vertex colour of its own.
    const colors = attr(geometry, 'color')
    expect(colors.length).toBe(before.length)
    expectAllFinite(colors, 'painter colors', 3)
    painter.build()
  })

  it('strips every attribute except position, normal and colour', () => {
    const geometry = unitTube()
    const count = geometry.getAttribute('position').count
    geometry.setAttribute('uv', geometry.getAttribute('position').clone())
    expect(Object.keys(geometry.attributes)).toContain('uv')
    const painter = createPainter()
    painter.add(geometry, '#00ff00')
    expect(Object.keys(geometry.attributes).sort()).toEqual(['color', 'normal', 'position'])
    expect(geometry.groups).toHaveLength(0)
    expect(geometry.getAttribute('position').count).toBe(count)
    painter.build()
  })

  it('merges several parts into one buffer', () => {
    const painter = createPainter()
    const a = unitTube()
    const b = unitTube()
    const expected = a.getAttribute('position').count + b.getAttribute('position').count
    painter.add(a, '#ffffff')
    painter.add(b, '#000000', [0, 3, 0])
    const merged = painter.build()
    expect(merged.getAttribute('position').count).toBe(expected)
    expect(merged.boundingSphere).not.toBeNull()
    expectAllFinite(attr(merged, 'position'), 'merged positions', 3)
    expectAllFinite(attr(merged, 'color'), 'merged colors', 3)
  })
})

/* ================================================================== *
 * I. sweepTube
 * ================================================================== */

describe('bridgeGeometry.sweepTube', () => {
  it('throws the documented messages on bad input', () => {
    expect(() => sweepTube([], [])).toThrowError('sweepTube: need at least two stations')
    expect(() => sweepTube([new Vector3()], [0.1])).toThrowError(
      'sweepTube: need at least two stations',
    )
    expect(() => sweepTube([new Vector3(), new Vector3(1, 0, 0)], [0.1])).toThrowError(
      'sweepTube: one radius per station',
    )
    expect(() => sweepTube([new Vector3(), new Vector3(1, 0, 0)], [0.1, 0.1, 0.1])).toThrowError(
      'sweepTube: one radius per station',
    )
  })

  it('emits ringCount vertices per station plus two caps', () => {
    const centres = [new Vector3(0, 0, 0), new Vector3(0, 5, 0), new Vector3(0, 10, 0)]
    const radii = [0.4, 0.3, 0.2]
    const capped = sweepTube(centres, radii, 8, true)
    expect(capped.getAttribute('position').count).toBe(3 * 8 + 2)
    const open = sweepTube(centres, radii, 8, false)
    expect(open.getAttribute('position').count).toBe(3 * 8)
    expect(open.getAttribute('uv')).toBeUndefined()

    for (const [label, geometry] of [
      ['sweepTube capped', capped],
      ['sweepTube open', open],
    ] as const) {
      const positions = attr(geometry, 'position')
      const normals = attr(geometry, 'normal')
      const indices = geometry.index?.array as ArrayLike<number>
      expectSaneIndexedGeometry({ positions, normals, indices }, label)
      expectUnitNormals(normals, `${label} normals`)
      const report = windingAgreement({ positions, normals, indices }, label)
      expect(report.degenerate, `${label} degenerate triangles`).toBe(0)
      expect(report.disagreeing, `${label} winding`).toBe(0)
    }

    // The section radius is honoured: every ring vertex sits `radius` from its
    // own station centre.
    const positions = attr(capped, 'position')
    for (let station = 0; station < 3; station += 1) {
      for (let j = 0; j < 8; j += 1) {
        const v = (station * 8 + j) * 3
        const d = Math.hypot(
          positions[v] - centres[station].x,
          positions[v + 1] - centres[station].y,
          positions[v + 2] - centres[station].z,
        )
        expect(d).toBeCloseTo(radii[station], 5)
      }
    }
  })

  it('survives a repeated station instead of emitting NaN', () => {
    const geometry = sweepTube(
      [new Vector3(0, 0, 0), new Vector3(0, 0, 0), new Vector3(0, 4, 0)],
      [0.2, 0.2, 0.2],
      6,
      true,
    )
    expectAllFinite(attr(geometry, 'position'), 'degenerate sweepTube positions', 3)
    expectAllFinite(attr(geometry, 'normal'), 'degenerate sweepTube normals', 3)
  })
})

/* ================================================================== *
 * J. The city
 * ================================================================== */

describe('city.buildCity', () => {
  /** Exactly what Scene.tsx renders: WORLD_CENTER = TREE, CITY_RADIUS = 230. */
  const CENTER: readonly [number, number] = [-22, -91]
  const RADIUS = 230
  const city = buildCity(CENTER, RADIUS)

  it('returns null when nothing is in range', () => {
    expect(buildCity([100000, 100000], 10)).toBeNull()
    expect(buildCity([100000, 100000], 0)).toBeNull()
  })

  it('builds the production city with self-consistent stats', () => {
    expect(city).not.toBeNull()
    const { positions, normals, colors, facade, indices, stats } = city!
    expect(positions).toBeInstanceOf(Float32Array)
    expect(indices, 'indices are always Uint32').toBeInstanceOf(Uint32Array)

    // Stats must describe the arrays, not a guess about them.
    expect(positions.length).toBe(stats.vertices * 3)
    expect(normals.length).toBe(stats.vertices * 3)
    expect(colors.length).toBe(stats.vertices * 3)
    expect(facade.length).toBe(stats.vertices * 4)
    expect(indices.length).toBe(stats.triangles * 3)
    expect(stats.buildings).toBeGreaterThan(0)

    expectAllFinite(positions, 'city positions', 3)
    expectAllFinite(normals, 'city normals', 3)
    expectAllFinite(colors, 'city colors', 3)
    expectAllFinite(facade, 'city facade', 4)
    expectIndicesInRange(indices, stats.vertices, 'city indices')
    expectUnitNormals(normals, 'city normals')

    let maxIndex = -1
    for (const i of indices) if (i > maxIndex) maxIndex = i
    expect(maxIndex).toBeLessThan(stats.vertices)

    // Measured production figures.
    expect(stats.buildings).toBe(16)
    expect(stats.vertices).toBe(1855)
    expect(stats.triangles).toBe(927)
    expect(stats.pitchedRoofs + stats.flatRoofs).toBeLessThanOrEqual(stats.buildings)
  })

  it('stands the city on the ground and winds its walls outward', () => {
    expectNoneBelow(city!.positions, -1e-6, 'city y', 3, 1)
    const report = windingAgreement(
      { positions: city!.positions, normals: city!.normals, indices: city!.indices },
      'city',
    )
    expect(report.total).toBe(city!.stats.triangles)
    expect(report.degenerate).toBe(0)
    expect(report.disagreeing, 'city triangles wound against their normal').toBe(0)
  })

  it('writes a facade attribute the shader can read', () => {
    const { facade, stats } = city!
    // vec4(u along wall, bay width, seed, facade code).
    expect(laneExtent(facade, 4, 1).min, 'negative bay width').toBeGreaterThanOrEqual(0)
    expectLaneWithin(facade, 4, 2, 0, 1, 'city facade seed')
    let nonInteger = -1
    for (let v = 0; v < stats.vertices; v += 1) {
      if (!Number.isInteger(facade[v * 4 + 3])) {
        nonInteger = v
        break
      }
    }
    expect(nonInteger, 'first vertex with a non-integer facade code').toBe(-1)
    // Every code must be one `facade.ts` declares: PLAIN 0 .. TILE 4.
    const known = Object.values(FACADE) as number[]
    const codes = [
      ...new Set(Array.from({ length: stats.vertices }, (_, v) => facade[v * 4 + 3])),
    ].sort()
    expect(codes.length).toBeGreaterThan(1)
    expect(
      codes.every((c) => known.includes(c)),
      `facade codes ${codes.join(',')} against the declared ${known.join(',')}`,
    ).toBe(true)
  })

  it('is deterministic: the same centre and radius give identical arrays', () => {
    const again = buildCity(CENTER, RADIUS)!
    expect(again.stats).toEqual(city!.stats)
    expectIdentical(city!.positions, again.positions, 'city positions')
    expectIdentical(city!.normals, again.normals, 'city normals')
    expectIdentical(city!.colors, again.colors, 'city colors')
    expectIdentical(city!.facade, again.facade, 'city facade')
    expectIdentical(city!.indices, again.indices, 'city indices')
  })

  it('does not shrink as the radius grows', () => {
    // Seeded from the OSM id, so adding neighbours must not drop a building
    // that was already in range.
    const small = buildCity(CENTER, 120)
    if (small) {
      expect(small.stats.buildings).toBeLessThanOrEqual(city!.stats.buildings)
      expectAllFinite(small.positions, 'city positions (r=120)', 3)
      expectIndicesInRange(small.indices, small.stats.vertices, 'city indices (r=120)')
    }
  })
})

/* ================================================================== *
 * K. The rain tree crown
 * ================================================================== */

describe('raintree crown', () => {
  it('pins the shape functions to their measured values', () => {
    expect(domeProfile(0)).toBeCloseTo(1, 12)
    expect(domeProfile(0.5)).toBeCloseTo(0.7222222222222221, 12)
    // Not exactly 0: the rim branch is 0.36 * sqrt(1 - t^2) with
    // t = (u - 0.9) / 0.1, and at u = 1 that t is 0.9999999999999998, so the
    // square root of the 4.4e-16 residue leaves 7.6e-9. Scaled by CROWN_RISE
    // that is 110 nanometres of crown height. Rounding, not a defect.
    expect(domeProfile(1)).toBeCloseTo(0, 7)
    expect(Math.abs(domeProfile(1))).toBeLessThan(1e-8)
    // Monotone decreasing from trunk to rim, and never negative.
    let previous = Infinity
    let profileFault = ''
    for (let i = 0; i <= 100; i += 1) {
      const u = i / 100
      const h = domeProfile(u)
      if (profileFault === '') {
        if (!Number.isFinite(h)) profileFault = `domeProfile(${u}) is ${h}`
        else if (h > previous + 1e-12) profileFault = `domeProfile(${u}) = ${h} rose again`
        else if (h < -1e-12) profileFault = `domeProfile(${u}) = ${h} is negative`
      }
      previous = h
    }
    expect(profileFault, 'dome profile').toBe('')

    expect(crownNoise(0.5, 1)).toBeCloseTo(0.593243717, 9)
    let noiseMin = Infinity
    let noiseMax = -Infinity
    for (let i = 0; i <= 60; i += 1) {
      for (let j = 0; j <= 48; j += 1) {
        const n = crownNoise(i / 60, (j / 48) * Math.PI * 2)
        if (n < noiseMin) noiseMin = n
        if (n > noiseMax) noiseMax = n
      }
    }
    expect(noiseMin, 'crownNoise fell below 0').toBeGreaterThanOrEqual(0)
    expect(noiseMax, 'crownNoise rose above 1').toBeLessThanOrEqual(1)

    /*
     * Pin the SHAPE at scale 1, and the SCALING LAW separately.
     *
     * This used to pin canopyPoint(0.5, 1.0, SHELL_SCALE) to three absolute
     * coordinates, which made SHELL_SCALE untunable: the tree agent moved it
     * 0.78 -> 0.76 to fix a real artifact (the shell read as flat painted
     * slabs across the crown because it intersected the inner leaves), and
     * this test failed on arithmetic alone -- 6.578045011 * 0.76/0.78 is
     * exactly the value it then saw. The shape functions had not changed at
     * all. A test that goes red on every intentional tune teaches people to
     * ignore red.
     */
    const unit = canopyPoint(0.5, 1.0, 1)
    expect(unit.x).toBeCloseTo(8.433391040, 8)
    expect(unit.y).toBeCloseTo(18.780785401, 8)
    expect(unit.z).toBeCloseTo(13.134228350, 8)

    // x and z scale about the trunk axis; y scales about the canopy anchor,
    // NOT about the ground -- which is why shrinking the shell drags its rim
    // DOWN and OUT from under the foliage rather than tucking it in.
    const p = canopyPoint(0.5, 1.0, SHELL_SCALE)
    expect(p.x).toBeCloseTo(unit.x * SHELL_SCALE, 9)
    expect(p.z).toBeCloseTo(unit.z * SHELL_SCALE, 9)
    expect(p.y).toBeCloseTo(
      CANOPY_ANCHOR_Y + (unit.y - CANOPY_ANCHOR_Y) * SHELL_SCALE,
      9,
    )

    const n = surfaceNormal(0.5, 1.0, new Vector3())
    expect(n.x).toBeCloseTo(0.483383303, 8)
    expect(n.y).toBeCloseTo(0.833888047, 8)
    expect(n.z).toBeCloseTo(0.266404407, 8)
    expect(n.length()).toBeCloseTo(1, 9)
  })

  it('scales uniformly about the anchor, so a smaller scale is strictly inside', () => {
    const outer = new Vector3()
    const inner = new Vector3()
    for (const u of [0.05, 0.3, 0.62, 0.9, 1]) {
      for (const theta of [0, 1.3, 2.9, 4.7, 6.1]) {
        canopyPoint(u, theta, 1, outer)
        canopyPoint(u, theta, SHELL_SCALE, inner)
        const ro = Math.hypot(outer.x, outer.y - CANOPY_ANCHOR_Y, outer.z)
        const ri = Math.hypot(inner.x, inner.y - CANOPY_ANCHOR_Y, inner.z)
        expect(ri).toBeCloseTo(ro * SHELL_SCALE, 9)
        // The same ray from the anchor, whatever the scale — which is what
        // makes "is this inside the lit surface?" a question about one number.
        if (ro > 1e-6) {
          expect(inner.x / ri).toBeCloseTo(outer.x / ro, 8)
          expect((inner.y - CANOPY_ANCHOR_Y) / ri).toBeCloseTo((outer.y - CANOPY_ANCHOR_Y) / ro, 8)
        }
      }
    }
  })

  it('puts the apex at the tree height and the rim within the canopy radius', () => {
    const apex = canopyPoint(0, 0, 1, new Vector3())
    expect(apex.x).toBeCloseTo(0, 12)
    expect(apex.z).toBeCloseTo(0, 12)
    expect(apex.y).toBeCloseTo(CANOPY_RIM_Y + CROWN_RISE, 12)
    expect(apex.y).toBeCloseTo(TREE_HEIGHT, 12)
    let maxReach = 0
    let nonFiniteAt = -1
    const point = new Vector3()
    for (let j = 0; j < 360; j += 1) {
      rawSurface(1, (j / 360) * Math.PI * 2, point)
      maxReach = Math.max(maxReach, Math.hypot(point.x, point.z))
      if (nonFiniteAt < 0 && !Number.isFinite(point.y)) nonFiniteAt = j
    }
    expect(nonFiniteAt, 'first rim bearing with a non-finite height').toBe(-1)
    // The radial lumps add up to a little over the nominal radius, never a lot.
    expect(maxReach).toBeGreaterThan(CANOPY_RADIUS)
    expect(maxReach).toBeLessThan(CANOPY_RADIUS * 1.2)
  })

  it('returns the SHARED meridian singleton, which callers must copy', () => {
    const a = meridian(0.4, 1.1)
    const b = meridian(0.8, 2.2)
    expect(a).toBe(b)
    // Its values agree with rawSurface, minus the anchor offset.
    const point = rawSurface(0.4, 1.1, new Vector3())
    const fresh = meridian(0.4, 1.1)
    expect(fresh.r).toBeCloseTo(Math.hypot(point.x, point.z), 9)
    expect(fresh.y).toBeCloseTo(point.y - CANOPY_ANCHOR_Y, 9)
  })

  it('falls back to straight up where the surface derivative collapses', () => {
    const n = surfaceNormal(0, 0, new Vector3())
    expect([n.x, n.y, n.z]).toEqual([0, 1, 0])
  })

  it('points surface normals and outwardFrom away from the anchor', () => {
    const point = new Vector3()
    const normal = new Vector3()
    const outward = new Vector3()
    const ray = new Vector3()
    let worstLength = 0
    let inwardAt = ''
    let worstStep = 0
    for (let i = 1; i <= 40; i += 1) {
      const u = i / 40
      for (let j = 0; j < 24; j += 1) {
        const theta = (j / 24) * Math.PI * 2
        rawSurface(u, theta, point)
        surfaceNormal(u, theta, normal)
        worstLength = Math.max(worstLength, Math.abs(normal.length() - 1))
        ray.set(point.x, point.y - CANOPY_ANCHOR_Y, point.z)
        if (inwardAt === '' && normal.dot(ray) <= 0) inwardAt = `u=${u} theta=${theta}`
        outwardFrom(point, outward)
        worstStep = Math.max(worstStep, Math.abs(outward.distanceTo(point) - 1))
      }
    }
    expect(worstLength, 'surface normals are not unit length').toBeLessThan(1e-6)
    expect(inwardAt, 'first crown normal pointing inward').toBe('')
    expect(worstStep, 'outwardFrom did not step exactly one metre out').toBeLessThan(1e-6)
  })

  it('builds the opaque shell with sane buffers and outward winding', () => {
    const geometry = buildShellGeometry()
    const positions = attr(geometry, 'position')
    const normals = attr(geometry, 'normal')
    const colors = attr(geometry, 'color')
    const indices = geometry.index?.array as Uint16Array
    expect(geometry.getAttribute('position').count).toBe(19 * 57)
    expect(indices.length).toBe(5880)
    expect(indices).toBeInstanceOf(Uint16Array)
    expectSaneIndexedGeometry({ positions, normals, indices }, 'crown shell')
    expectAllFinite(colors, 'crown shell colors', 3)
    expect(colors.length).toBe(positions.length)

    /*
     * PRODUCTION NOTE, deliberately asserted rather than silently skipped.
     *
     * Vertex 0 — ring 0, column 0, at the apex — is the one vertex no triangle
     * addresses: ring 0 collapses to a point and the index loop skips its
     * `a, a + 1, b` triangle at i === 0, so index 0 is never emitted. Three's
     * `computeVertexNormals` leaves an unreferenced vertex's normal at
     * (0, 0, 0), so a blanket `expectUnitNormals` over the whole array fails on
     * it. It is harmless today — nothing reads a vertex no triangle names — but
     * it is pinned here so that the day a triangle DOES start referencing it,
     * somebody finds out from this test and not from a black facet at the apex.
     */
    const used = referencedVertices(indices)
    const unused: number[] = []
    for (let v = 0; v < geometry.getAttribute('position').count; v += 1) {
      if (!used.has(v)) unused.push(v)
    }
    expect(unused, 'exactly one unreferenced apex vertex, index 0').toEqual([0])
    expect([normals[0], normals[1], normals[2]]).toEqual([0, 0, 0])
    expectUnitNormals(normalsOfReferenced(normals, indices), 'crown shell normals (referenced)')

    const report = windingAgreement({ positions, normals, indices }, 'crown shell')
    expect(report.total).toBe(1960)
    expect(report.degenerate).toBe(0)
    expect(report.disagreeing, 'shell triangles wound against their normal').toBe(0)

    // The shell has to sit inside the lit surface at SHELL_SCALE, never outside
    // it, or it occludes the bulbs it exists to hide the far side of.
    let maxRadius = 0
    for (let i = 0; i < positions.length; i += 3) {
      maxRadius = Math.max(maxRadius, Math.hypot(positions[i], positions[i + 2]))
    }
    expect(maxRadius).toBeLessThan(CANOPY_RADIUS * 1.2 * SHELL_SCALE + 1e-6)

    // And nothing pokes below the ground, which would read as a visible skirt.
    expectNoneBelow(positions, 0, 'crown shell y', 3, 1)
  })

  it('is deterministic', () => {
    const a = buildShellGeometry()
    const b = buildShellGeometry()
    expectIdentical(attr(a, 'position'), attr(b, 'position'), 'shell positions')
    expectIdentical(attr(a, 'color'), attr(b, 'color'), 'shell colors')
    expectIdentical(attr(a, 'normal'), attr(b, 'normal'), 'shell normals')
  })
})

/* ================================================================== *
 * L. Near-field scatter
 * ================================================================== */

describe('detail scatter', () => {
  it('builds one tuft as three two-segment blades, rooted below ground', () => {
    const geometry = buildTuftGeometry()
    const positions = attr(geometry, 'position')
    const normals = attr(geometry, 'normal')
    const indices = geometry.index?.array as Uint16Array
    expect(geometry.getAttribute('position').count).toBe(18)
    expect(indices).toBeInstanceOf(Uint16Array)
    expect(indices.length).toBe(36)
    expectSaneIndexedGeometry({ positions, normals, indices }, 'tuft')
    expectUnitNormals(normals, 'tuft normals')
    // Lit like the ground it grows out of, not like a card.
    for (let i = 0; i < normals.length; i += 3) {
      expect([normals[i], normals[i + 1], normals[i + 2]]).toEqual([0, 1, 0])
    }
    // Root buried at a quarter of the instance height so no blade ever floats.
    let lowest = Infinity
    let highest = -Infinity
    for (let i = 1; i < positions.length; i += 3) {
      lowest = Math.min(lowest, positions[i])
      highest = Math.max(highest, positions[i])
    }
    expect(lowest).toBeCloseTo(-0.25, 6)
    expect(highest).toBeCloseTo(1, 6)
  })

  it('builds litter as one flat unit square', () => {
    const geometry = buildLitterGeometry()
    const positions = attr(geometry, 'position')
    const normals = attr(geometry, 'normal')
    const indices = geometry.index?.array as Uint16Array
    expect(geometry.getAttribute('position').count).toBe(4)
    expect(Array.from(indices)).toEqual([0, 2, 1, 0, 3, 2])
    expectSaneIndexedGeometry({ positions, normals, indices }, 'litter')
    expectUnitNormals(normals, 'litter normals')
    for (let i = 1; i < positions.length; i += 3) expect(positions[i]).toBe(0)

    /*
     * FIXED. The litter quad's winding used to DISAGREE WITH ITS OWN NORMALS:
     * corners (-0.5,0,-0.5), (0.5,0,-0.5), (0.5,0,0.5), (-0.5,0,0.5) indexed
     * [0,1,2, 0,2,3] give (v1-v0) x (v2-v0) = (0,-1,0), the front face
     * pointing DOWN, while every vertex normal points UP. Both triangles.
     *
     * It was invisible only because `createScatterMaterial` sets DoubleSide,
     * so the back face rasterised anyway and the up-facing normals lit it.
     * Anyone switching that to FrontSide for a draw-call saving would have
     * made all 240 pieces vanish when seen from above -- the only angle a
     * walking player ever has.
     *
     * The index is now [0,2,1, 0,3,2] and the two must AGREE. The DoubleSide
     * assertion below stays: it is no longer load-bearing, but if someone
     * changes it the winding is what will be keeping the litter visible, and
     * this test is where that is written down.
     */
    const report = windingAgreement({ positions, normals, indices }, 'litter')
    expect(report.total).toBe(2)
    expect(report.degenerate).toBe(0)
    expect(
      report.disagreeing,
      'litter winding must agree with its normals — see the note above',
    ).toBe(0)
    expect(
      createScatterMaterial({
        color: new Color('#cfc8b8'),
        wrap: 1e6,
        range: [46, 64],
        plant: [-1, -0.5],
        tintMode: 1,
        wash: 0.02,
      }).material.side,
      'litter material side changed — winding now carries visibility; see the note above',
    ).toBe(DoubleSide)
  })

  it('lays tuft instances out over exactly one wrap cell', () => {
    /*
     * The brief this suite was written from quoted grid 62 / span 52 / 15,376
     * floats. The MODULE says TUFT_GRID = 64 and TUFT_SPAN = 32, and its own
     * comment explains why 52 m was abandoned (1.2 tufts per square metre read
     * as bare dirt with weeds on it). Derived from the exported constants
     * rather than hardcoded, so this tracks the module instead of the brief.
     */
    const instances = buildTuftInstances()
    expect(TUFT_GRID).toBe(64)
    expect(TUFT_SPAN).toBe(32)
    expect(instances).toBeInstanceOf(Float32Array)
    expect(instances.length).toBe(TUFT_GRID * TUFT_GRID * 4)
    expect(instances.length).toBe(16384)
    expectAllFinite(instances, 'tuft instances', 4)

    const half = TUFT_SPAN / 2
    expectLaneWithin(instances, 4, 0, -half, half, 'tuft x')
    expectLaneWithin(instances, 4, 1, -half, half, 'tuft z')
    expectLaneWithin(instances, 4, 2, 0, Math.PI * 2, 'tuft yaw')
    // Blade height is 0.12 + hash * 0.12 metres.
    expectLaneWithin(instances, 4, 3, 0.12, 0.24, 'tuft blade height')
    // The grid is jittered, not random: it must actually cover the cell rather
    // than clump, so the extremes have to reach most of the way out.
    expect(laneExtent(instances, 4, 0).min).toBeLessThan(-half * 0.9)
    expect(laneExtent(instances, 4, 0).max).toBeGreaterThan(half * 0.9)
    expect(laneExtent(instances, 4, 1).min).toBeLessThan(-half * 0.9)
    expect(laneExtent(instances, 4, 1).max).toBeGreaterThan(half * 0.9)
  })

  it('is byte-identical for a fixed seed, and moves for another', () => {
    expectIdentical(buildTuftInstances(), buildTuftInstances(), 'tuft instances')
    expectIdentical(
      buildTuftInstances(16, 20, 99),
      buildTuftInstances(16, 20, 99),
      'tuft instances (custom)',
    )
    expect(Array.from(buildTuftInstances(TUFT_GRID, TUFT_SPAN, 999))).not.toEqual(
      Array.from(buildTuftInstances()),
    )
    expect(buildTuftInstances(16, 20, 99).length).toBe(16 * 16 * 4)
  })

  it('rejection-samples litter onto plantable ground only', () => {
    const instances = buildLitterInstances()
    expect(instances).toBeInstanceOf(Float32Array)
    expect(instances.length % 4).toBe(0)
    // Rejection sampling gives up at count * 40 tries, so fewer than `count` is
    // legal in general. On the defaults it fills completely: 240 instances.
    expect(instances.length).toBe(960)
    expectAllFinite(instances, 'litter instances', 4)
    expectLaneWithin(instances, 4, 2, 0, Math.PI * 2, 'litter yaw')
    expectLaneWithin(instances, 4, 3, 0.1, 0.23, 'litter scale')
    expectIdentical(buildLitterInstances(), buildLitterInstances(), 'litter instances')
    // A smaller count must not over-fill.
    const few = buildLitterInstances(10, 8123)
    expect(few.length).toBeLessThanOrEqual(40)
    expect(few.length % 4).toBe(0)
  })

  it('wraps a base geometry and an instance buffer into one draw call', () => {
    const base = buildTuftGeometry()
    const instances = buildTuftInstances()
    const geometry = toInstanced(base, instances)
    expect(geometry.index).toBe(base.index)
    // position and normal are SHARED BY REFERENCE, not copied: the whole point
    // is one upload for 4,096 tufts.
    expect(geometry.getAttribute('position')).toBe(base.getAttribute('position'))
    expect(geometry.getAttribute('normal')).toBe(base.getAttribute('normal'))
    const scatter = geometry.getAttribute('aScatter')
    expect(scatter.itemSize).toBe(4)
    expect(scatter.array).toBe(instances)
    expect(geometry.instanceCount).toBe(instances.length / 4)
    expect(geometry.instanceCount).toBe(TUFT_GRID * TUFT_GRID)
    // Positions are computed in the vertex shader, so the bounds are a huge
    // stub rather than null.
    expect(geometry.boundingSphere).not.toBeNull()
    expect(geometry.boundingSphere?.radius).toBe(1e6)
  })
})
