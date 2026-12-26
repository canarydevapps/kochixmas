/**
 * PARK + WATER INVARIANTS
 *
 * Two halves of the world tested together because they share one property:
 * both publish a CONTRACT that other modules build against without ever
 * reading this code. The water publishes a tessellated surface plus a
 * module-global datum; the park publishes a site plan plus a crowd contract.
 * Nothing in the type system notices when a queue point drifts inside a slide
 * or a water vertex lands under a building, so those have to be asserted.
 *
 * Everything in here runs in plain Node: no DOM, no WebGL, no React. Shader
 * COMPILATION is deliberately out of scope -- `createWaterMaterial` builds a
 * ShaderMaterial that never links without a renderer, and the browser suite
 * covers that. Asserting on its uniforms here would be testing three.js.
 *
 * FRAMES, because mixing them is the one mistake that makes every number in
 * here look plausible and be wrong:
 *   - the marine scene is composed world metres, x ~ -300..560, z ~ -430..470.
 *   - the Veli park is the surveyed Fort Kochi frame, x ~ 318..357,
 *     z ~ 1500..1660, origin Parade Ground centre.
 * They are offset by VELI_TO_WORLD in detail/groundField. No assertion in this
 * file compares a coordinate from one against a coordinate from the other.
 */

import { afterEach, describe, expect, it } from 'vitest'

import {
  BRIDGE,
  CHANNEL,
  OPEN_WATER,
  TREE as TREE_WORLD,
} from '../../src/world/marine/composition'
import {
  APPROACH_LENGTH,
  DEFAULT_SPAN,
  deckLength,
} from '../../src/world/marine/bridge/bridgeGeometry'
import { LAND_SQUARE, PLAY_BOUNDS } from '../../src/world/navigation/festivalSolids'
import { safeSpawn } from '../../src/world/navigation/playerNav'
import { standingSurfaceY } from '../../src/world/crowd/sites'
import { FESTOON_POSTS, POST_SPANS } from '../../src/world/veli/park/Lighting'
import {
  MAX_WAVE_HEIGHT,
  MAX_WAVE_SLOPE,
  SHORE_DAMP_DISTANCE,
  SWELLS,
  buildWaterGeometry,
  distanceToSegment,
  reflectorCapacityFor,
  shoreDamping,
  waterAmplitudeFor,
  waterHeightAt,
  waterSlopeAt,
  waterTimeOffset,
} from '../../src/world/marine/water/waterSurface'
import type { Vec2 } from '../../src/world/marine/water/waterSurface'
import {
  clearWaterDatum,
  distanceToBank,
  eachReflector,
  lowestObstruction,
  pointOnWater,
  publishObstruction,
  publishWaterDatum,
  reflectorCount,
  registerReflectors,
  releaseObstruction,
  releaseReflectors,
  surfaceHeightAt,
  surfaceSlopeAt,
  waterDatum,
} from '../../src/world/marine/water/datum'
import type { Reflector } from '../../src/world/marine/water/reflections'

import {
  BENCHES,
  CANOPIES,
  ENTRANCES,
  EQUIPMENT,
  LAMPS,
  PARK,
  PARK_CENTRE,
  PARK_RADIUS,
  PATHS,
  TREE,
  bezier2,
  chuteHeight,
  coverPark,
  createPartList,
  distanceToFort,
  equipmentById,
  faceTowards,
  fortLocal,
  isInsidePark,
  parkNorthEdgeAt,
  placePoint,
  yawForHeading,
  APPROACH_LAMPS,
  APPROACH_PATHS,
  GATE,
  PARK_CORNERS,
  PARK_TURN,
  hedgeRuns,
  isHedgeOpening,
  layoutPoint,
  parkToWorld,
  worldToPark,
} from '../../src/world/veli/park/site'
import {
  BRIDGE_FOOT_TREE_SIDE,
  distanceToOutline,
  isInsideOutline,
  parkArea,
} from '../../src/world/veli/park/outline'
import {
  distanceToPlayApproach,
  distanceToPlayArea,
} from '../../src/world/veli/park/playClearance'
import type { EquipmentKind } from '../../src/world/veli/park/site'
import {
  PARK_ENTRANCES,
  PARK_WALKWAYS,
  PLAY_ZONES,
  activityAt,
  parkPopulation,
  zoneById,
  zonePopulation,
  zonesOfKind,
} from '../../src/world/veli/park/playZones'
import type { PlayZoneKind } from '../../src/world/veli/park/playZones'
import {
  hash01,
  idleSway,
  pendulumOmega,
  rideEnvelope,
  rideVigour,
  rockerAngle,
  roundaboutAngle,
  seatTaken,
  seesawAngle,
  swingAngle,
} from '../../src/world/veli/park/animation'
import {
  buildCanopy,
  buildFort,
  buildPalm,
  pipe,
  toWorld,
} from '../../src/world/veli/park/structures'
import { createRng } from '../../src/world/layout'

import {
  expectAllFinite,
  expectIdentical,
  expectIndicesInRange,
  expectUnitNormals,
  seededRng,
} from '../helpers/numeric'

/* ------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------ */

/** Exactly what Scene.tsx renders. */
const PRODUCTION_SHAPE: readonly (readonly Vec2[])[] = [OPEN_WATER, CHANNEL]
const PRODUCTION_FOCUS: Vec2 = [46, -186]

/**
 * Built once: the production tessellation takes about a second and several
 * tests read it. Determinism gets its own second build.
 */
let cached: ReturnType<typeof buildWaterGeometry> | null = null
const productionWater = (): ReturnType<typeof buildWaterGeometry> => {
  if (!cached) cached = buildWaterGeometry(PRODUCTION_SHAPE, { focus: PRODUCTION_FOCUS })
  return cached
}

const publishProductionDatum = (): void => {
  publishWaterDatum({
    level: 0.06,
    amplitude: waterAmplitudeFor(0),
    timeOffset: waterTimeOffset(0),
    shoreDamp: SHORE_DAMP_DISTANCE,
    shape: PRODUCTION_SHAPE,
  })
}

/** Keys this file registers, so afterEach can always get back to empty. */
const TEST_KEYS = ['test-a', 'test-b', 'test-c'] as const

afterEach(() => {
  clearWaterDatum()
  for (const key of TEST_KEYS) {
    releaseObstruction(key)
    releaseReflectors(key)
  }
})

/** Shortest distance from a point to a segment, independent of production. */
function segmentDistance(
  px: number, pz: number,
  ax: number, az: number,
  bx: number, bz: number,
): number {
  const dx = bx - ax
  const dz = bz - az
  const lenSq = dx * dx + dz * dz
  if (lenSq < 1e-12) return Math.hypot(px - ax, pz - az)
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / lenSq))
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz))
}

/** Samples a polyline at a fixed spacing, endpoints included. */
function samplePolyline(line: readonly Vec2[], spacing: number): Vec2[] {
  const out: Vec2[] = []
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / spacing))
    for (let k = 0; k <= steps; k++) {
      const t = k / steps
      out.push([ax + (bx - ax) * t, az + (bz - az) * t])
    }
  }
  return out
}

/** Distance from a point to the nearest PATH run's paving EDGE, signed. */
function distanceOffPaving(x: number, z: number): number {
  let nearest = Number.POSITIVE_INFINITY
  for (const run of PATHS) {
    const edge =
      segmentDistance(x, z, run.from[0], run.from[1], run.to[0], run.to[1]) - run.width / 2
    if (edge < nearest) nearest = edge
  }
  return nearest
}

/**
 * Where a part's local +x axis ends up in world XZ after a three.js rotation
 * about Y of `yaw`. three's rotation-y maps local (1, 0, 0) to
 * (cos yaw, 0, -sin yaw) -- the sign on z is the whole mirrored-facing trap.
 */
const localXUnderYaw = (yaw: number): Vec2 => [Math.cos(yaw), -Math.sin(yaw)]

const lowestVertex = (values: ArrayLike<number>): number => {
  let lowest = Number.POSITIVE_INFINITY
  for (let i = 1; i < values.length; i += 3) lowest = Math.min(lowest, values[i] as number)
  return lowest
}

const highestVertex = (values: ArrayLike<number>): number => {
  let highest = Number.NEGATIVE_INFINITY
  for (let i = 1; i < values.length; i += 3) highest = Math.max(highest, values[i] as number)
  return highest
}

/* ================================================================== *
 * 1. WATER GEOMETRY
 * ================================================================== */

describe('water geometry over the real composition shape', () => {
  it('emits a complete, addressable, finite mesh at the production tessellation', () => {
    const result = productionWater()
    const geometry = result.geometry

    expect(geometry.name).toBe('canary-backwaters')

    const position = geometry.getAttribute('position')
    const shore = geometry.getAttribute('aShore')
    expect(position.itemSize).toBe(3)
    expect(shore.itemSize).toBe(1)
    expect(position.array).toBeInstanceOf(Float32Array)
    expect(shore.array).toBeInstanceOf(Float32Array)

    // The reported vertex count IS the attribute count. A mismatch means the
    // index addresses vertices that were never packed.
    expect(position.count).toBe(result.vertices)
    expect(shore.count).toBe(result.vertices)

    expectAllFinite(position.array, 'water position', 3)
    expectAllFinite(shore.array, 'water aShore')

    const index = geometry.index
    expect(index).not.toBeNull()
    expect(index!.count).toBe(result.triangles * 3)
    expectIndicesInRange(index!.array, result.vertices, 'water index')

    // aShore is a distance. Negative is meaningless, and the shader divides by
    // uShoreDamp and clamps, so a negative would silently read as the bank.
    for (let i = 0; i < shore.count; i++) {
      const d = shore.getX(i)
      if (!(d >= 0)) throw new Error(`aShore[${i}] = ${d} is negative or NaN`)
    }

    // The mesh is flat: the swell is added in the vertex shader, and the CPU
    // authority (waterHeightAt) is only correct if y starts at zero.
    for (let i = 0; i < position.count; i++) {
      if (position.getY(i) !== 0) throw new Error(`vertex ${i} is not flat: y = ${position.getY(i)}`)
    }

    expect(result.area).toBeGreaterThan(0)
    expect(result.perimeter).toBeGreaterThan(0)
    expect(Number.isFinite(result.openness)).toBe(true)
    expect(result.openness).toBeGreaterThan(0)
    expect(result.culled).toBe(0)
    expect(result.focus).toEqual(PRODUCTION_FOCUS)

    // The budget exists to stop a runaway refinement, not to be hit in
    // production. If it ever trips here the surveyed water is being delivered
    // coarse over half the scene with no warning anywhere.
    expect(result.budgetHit).toBe(false)

    // Measured on this shape (8817 vertices, 17236 triangles, 400697 m^2,
    // 3903 m of bank). Pinned loosely: the point is to catch a change that
    // halves or doubles the mesh, not to freeze the tessellator.
    expect(result.vertices).toBeGreaterThan(5_000)
    expect(result.vertices).toBeLessThan(20_000)
    expect(result.triangles).toBeGreaterThan(result.vertices)
    expect(result.area).toBeGreaterThan(300_000)
    expect(result.perimeter).toBeGreaterThan(3_000)
  })

  it('leaves a bounding sphere that actually contains the mesh plus the swell', () => {
    const { geometry } = productionWater()
    const sphere = geometry.boundingSphere
    expect(sphere).not.toBeNull()
    // Inflated by the wave height, because the vertex shader moves y AFTER
    // culling has already run against this sphere.
    expect(sphere!.radius).toBeGreaterThan(MAX_WAVE_HEIGHT + 0.5)

    const position = geometry.getAttribute('position')
    for (let i = 0; i < position.count; i++) {
      const dx = position.getX(i) - sphere!.center.x
      const dy = position.getY(i) - sphere!.center.y
      const dz = position.getZ(i) - sphere!.center.z
      if (Math.hypot(dx, dy, dz) > sphere!.radius + 1e-3) {
        throw new Error(`vertex ${i} sits outside the bounding sphere`)
      }
    }
    expect(geometry.boundingBox).not.toBeNull()
  })

  it('is deterministic: two builds are bitwise identical', () => {
    const a = buildWaterGeometry(PRODUCTION_SHAPE, { focus: PRODUCTION_FOCUS })
    const b = buildWaterGeometry(PRODUCTION_SHAPE, { focus: PRODUCTION_FOCUS })

    expectIdentical(
      a.geometry.getAttribute('position').array,
      b.geometry.getAttribute('position').array,
      'water position',
    )
    expectIdentical(
      a.geometry.getAttribute('aShore').array,
      b.geometry.getAttribute('aShore').array,
      'water aShore',
    )
    expectIdentical(a.geometry.index!.array, b.geometry.index!.array, 'water index')
    expect(a.triangles).toBe(b.triangles)
    expect(a.vertices).toBe(b.vertices)
    expect(a.area).toBe(b.area)
    expect(a.openness).toBe(b.openness)
  }, 60_000)

  it('derives the focus from the anchor when none is given', () => {
    /*
     * Anchor and expectation both DERIVED from the channel, not pinned. The
     * channel moves whenever the bridge moves -- it has already moved 28 m
     * down-frame once -- and a hard-coded corner turns a composition change
     * into a mystery test failure about water tessellation.
     */
    const west = Math.min(...CHANNEL.map((p) => p[0]))
    const south = Math.max(...CHANNEL.map((p) => p[1]))
    const result = buildWaterGeometry([CHANNEL], {
      anchor: [west + 1, south - 1],
      tessellation: { nearEdge: 14, grade: 0.4, farEdge: 40 },
    })
    // The channel's own vertex nearest that anchor. The corner itself is no
    // longer one: the canal's west end is a basin with rounded corners.
    const nearest = [...CHANNEL].sort(
      (a, b) =>
        Math.hypot(a[0] - west - 1, a[1] - south + 1) - Math.hypot(b[0] - west - 1, b[1] - south + 1),
    )[0]
    expect(result.focus).toEqual([nearest[0], nearest[1]])
    expect(Math.hypot(nearest[0] - west, nearest[1] - south)).toBeLessThan(3)
  })

  /**
   * BOTH SIDES OF THE INDEX-WIDTH BRANCH.
   *
   * `count > 65535 ? Uint32Array : Uint16Array`. Get this wrong and every
   * vertex past 65535 wraps modulo 65536 and the mesh draws as a shredded star
   * field -- not a subtle failure, but invisible to tsc and to any test that
   * only ever builds the production mesh.
   *
   * The fine build takes about five seconds, hence the raised timeout. It
   * tessellates the CHANNEL alone (a 510 x 26 m ribbon) rather than the whole
   * composition, because that is the cheapest way over the 65535 line.
   */
  it('indexes as Uint16 below 65536 vertices and Uint32 above it', () => {
    const coarse = productionWater()
    expect(coarse.vertices).toBeLessThanOrEqual(65535)
    expect(coarse.geometry.index!.array).toBeInstanceOf(Uint16Array)

    /*
     * nearEdge tightened 1 -> 0.8. The channel is the cheapest shape to push
     * over the 65535 line, but it is sized to the bridge span, so when the
     * bridge moved down-frame and the channel was redrawn this build came out
     * at 59,259 vertices and silently stopped exercising the Uint32 side of
     * the branch -- the test still passed its Uint16 half and proved nothing
     * about the half it exists to cover.
     *
     * Back to 1 when the Pappanji's bay was re-cut round grid E7 (2026-12-24):
     * at 0.8 the new shoreline tessellates to 554k triangles and trips the
     * 400k budget; at 1 it is 178,686 vertices / 356,841 triangles, still
     * well over the 65535 line and under budget.
     */
    const fine = buildWaterGeometry([CHANNEL], {
      focus: PRODUCTION_FOCUS,
      tessellation: { nearEdge: 1, grade: 0.02, farEdge: 8, maxTriangles: 400_000 },
    })
    expect(fine.vertices).toBeGreaterThan(65535)
    expect(fine.budgetHit).toBe(false)
    expect(fine.geometry.index!.array).toBeInstanceOf(Uint32Array)
    // And the wide index is still addressable, which is the point of the branch.
    expectIndicesInRange(fine.geometry.index!.array, fine.vertices, 'fine water index')
    expect(fine.geometry.index!.count).toBe(fine.triangles * 3)
    expect(fine.geometry.getAttribute('position').count).toBe(fine.vertices)
  }, 120_000)

  it('stops at the triangle budget rather than running away', () => {
    const capped = buildWaterGeometry(PRODUCTION_SHAPE, {
      focus: PRODUCTION_FOCUS,
      tessellation: { maxTriangles: 2_000 },
    })
    expect(capped.budgetHit).toBe(true)
    expect(capped.triangles).toBeGreaterThan(0)
    expectIndicesInRange(capped.geometry.index!.array, capped.vertices, 'capped water index')
  })

  it('survives degenerate shapes without emitting NaN', () => {
    const cases: readonly (readonly [string, readonly (readonly Vec2[])[]])[] = [
      ['empty', []],
      ['two points', [[[0, 0], [1, 0]]]],
      ['duplicate points', [[[0, 0], [0, 0], [10, 0], [10, 10], [0, 0]]]],
    ]
    for (const [label, shape] of cases) {
      const result = buildWaterGeometry(shape, { focus: [0, 0] })
      const position = result.geometry.getAttribute('position')
      const shore = result.geometry.getAttribute('aShore')
      if (position) expectAllFinite(position.array, `${label} position`, 3)
      if (shore) expectAllFinite(shore.array, `${label} aShore`)
      expect(Number.isFinite(result.area), `${label} area`).toBe(true)
      expect(Number.isFinite(result.perimeter), `${label} perimeter`).toBe(true)
      expect(Number.isFinite(result.openness), `${label} openness`).toBe(true)
    }
  })
})

/* ================================================================== *
 * 2. EVERY WATER VERTEX IS INSIDE THE WATER
 * ================================================================== */

describe('water vertices stay inside the water polygon', () => {
  /**
   * TOLERANCE, stated: `pointOnWater` is an even-odd ray cast, so a vertex
   * sitting exactly ON a bank is a coin toss -- and every boundary vertex of
   * the mesh sits exactly on a bank by construction. A vertex is accepted when
   * it is either inside the polygon or within 1e-4 m of a bank segment.
   *
   * Measured on the production shape: 8817 vertices, of which 170 read as
   * outside, every one of them within 7.1e-6 m of a bank. Nothing is loose.
   */
  const BOUNDARY_TOLERANCE = 1e-4

  it('has no vertex adrift outside the shape', () => {
    const result = productionWater()
    publishProductionDatum()

    const position = result.geometry.getAttribute('position')
    const offenders: string[] = []
    let onBoundary = 0

    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i)
      const z = position.getZ(i)
      if (pointOnWater(x, z)) continue
      const d = distanceToBank(x, z)
      if (d <= BOUNDARY_TOLERANCE) {
        onBoundary++
        continue
      }
      if (offenders.length < 10) {
        offenders.push(`vertex ${i} at (${x.toFixed(3)}, ${z.toFixed(3)}), ${d.toFixed(4)} m outside`)
      }
    }

    if (offenders.length > 0) {
      throw new Error(`water geometry outside the water shape:\n  ${offenders.join('\n  ')}`)
    }
    // Sanity: the boundary really is dense, so the tolerance above is not
    // quietly excusing a mesh that has drifted wholesale.
    expect(onBoundary).toBeGreaterThan(0)
    expect(onBoundary).toBeLessThan(position.count * 0.1)
  })

  it('agrees with aShore: no interior vertex is recorded as sitting on the bank', () => {
    const result = productionWater()
    publishProductionDatum()
    const position = result.geometry.getAttribute('position')
    const shore = result.geometry.getAttribute('aShore')

    // Deterministic sample rather than all 8817, because distanceToBank is
    // O(perimeter) per call and the full cross-check runs into minutes.
    const rng = seededRng(0x5eed)
    for (let n = 0; n < 400; n++) {
      const i = Math.floor(rng() * position.count)
      const recorded = shore.getX(i)
      const actual = distanceToBank(position.getX(i), position.getZ(i))
      // aShore is measured against the DENSIFIED boundary, distanceToBank
      // against the raw survey rings, so they agree only to the sagitta of a
      // densified chord. Half a metre is generous and still catches a vertex
      // whose shore distance came from the wrong polygon entirely.
      expect(Math.abs(recorded - actual), `aShore[${i}] vs distanceToBank`).toBeLessThan(0.5)
    }
  })
})

/* ================================================================== *
 * 3. THE WAVE MODEL
 * ================================================================== */

describe('the wave model respects its own published bounds', () => {
  it('keeps |height| under MAX_WAVE_HEIGHT and |slope| under MAX_WAVE_SLOPE', () => {
    // The constant is a sum of per-swell amplitudes, so it is a true ceiling
    // by construction. Anything over means the table and the evaluation have
    // drifted, and the mesh would climb the revetment.
    expect(MAX_WAVE_HEIGHT).toBeCloseTo(SWELLS.reduce((sum, s) => sum + s.amplitude, 0), 8)

    const rng = seededRng(99)
    let worstHeight = 0
    let worstSlope = 0
    for (let n = 0; n < 6_000; n++) {
      const x = (rng() - 0.5) * 2_000
      const z = (rng() - 0.5) * 2_000
      const t = rng() * 5_000
      const h = waterHeightAt(x, z, t)
      const [sx, sz] = waterSlopeAt(x, z, t)
      if (!Number.isFinite(h)) throw new Error(`waterHeightAt(${x}, ${z}, ${t}) = ${h}`)
      if (!Number.isFinite(sx) || !Number.isFinite(sz)) {
        throw new Error(`waterSlopeAt(${x}, ${z}, ${t}) = [${sx}, ${sz}]`)
      }
      worstHeight = Math.max(worstHeight, Math.abs(h))
      worstSlope = Math.max(worstSlope, Math.abs(sx), Math.abs(sz))
    }
    expect(worstHeight).toBeLessThanOrEqual(MAX_WAVE_HEIGHT + 1e-9)
    expect(worstSlope).toBeLessThanOrEqual(MAX_WAVE_SLOPE + 1e-9)
    // And the bound is not vacuous: the swell really reaches most of it.
    expect(worstHeight).toBeGreaterThan(MAX_WAVE_HEIGHT * 0.8)
  })

  it('scales linearly with amplitude and is exactly zero at amplitude zero', () => {
    const base = waterHeightAt(12.5, -40.25, 7)
    // Math.abs, because the sum is negative here and `h * 0` is -0, which is
    // a perfectly flat surface and not a defect.
    expect(Math.abs(waterHeightAt(12.5, -40.25, 7, 0))).toBe(0)
    expect(waterHeightAt(12.5, -40.25, 7, 0.5)).toBeCloseTo(base * 0.5, 12)
    const [sx, sz] = waterSlopeAt(12.5, -40.25, 7)
    const [hx, hz] = waterSlopeAt(12.5, -40.25, 7, 0.5)
    expect(hx).toBeCloseTo(sx * 0.5, 12)
    expect(hz).toBeCloseTo(sz * 0.5, 12)
  })

  it('maps night to an amplitude inside [0.75, 1] and clamps out-of-range input', () => {
    expect(waterAmplitudeFor(0)).toBe(0.75)
    expect(waterAmplitudeFor(1)).toBe(1)
    expect(waterAmplitudeFor(-5)).toBe(0.75)
    expect(waterAmplitudeFor(5)).toBe(1)
    expect(waterAmplitudeFor(0.5)).toBeCloseTo(0.875, 12)
  })

  it('offsets the clock only for non-zero, finite seeds', () => {
    expect(waterTimeOffset()).toBe(0)
    expect(waterTimeOffset(0)).toBe(0)
    expect(waterTimeOffset(Number.NaN)).toBe(0)
    expect(waterTimeOffset(Number.POSITIVE_INFINITY)).toBe(0)
    expect(waterTimeOffset(7)).toBeCloseTo(2.59, 12)
    expect(waterTimeOffset(-7)).toBe(waterTimeOffset(7))
  })

  it('ramps shore damping from 0 to 1, monotonically', () => {
    expect(shoreDamping(0)).toBe(0)
    expect(shoreDamping(-5)).toBe(0)
    expect(shoreDamping(SHORE_DAMP_DISTANCE)).toBe(1)
    expect(shoreDamping(1e9)).toBe(1)
    // A zero ramp must not divide by zero.
    expect(Number.isFinite(shoreDamping(0, 0))).toBe(true)
    expect(Number.isFinite(shoreDamping(5, 0))).toBe(true)

    let previous = -1
    for (let d = 0; d <= 6; d += 0.02) {
      const value = shoreDamping(d)
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
      expect(value, `shoreDamping fell at ${d}`).toBeGreaterThanOrEqual(previous - 1e-12)
      previous = value
    }
    expect(previous).toBe(1)
    // The ramp length is a parameter, so a wider ramp damps harder at a fixed
    // distance. Checked in both directions: an inverted ramp still looks smooth.
    expect(shoreDamping(1.3, 2.6)).toBeCloseTo(0.5, 12)
    expect(shoreDamping(1.3, 10)).toBeLessThan(shoreDamping(1.3, 2.6))
  })

  it('measures point-to-segment distance correctly, degenerate segment included', () => {
    expect(distanceToSegment(0, 1, 0, 0, 10, 0)).toBeCloseTo(1, 12)
    expect(distanceToSegment(5, 3, 0, 0, 10, 0)).toBeCloseTo(3, 12)
    // Past the end: clamps to the endpoint rather than the infinite line.
    expect(distanceToSegment(-3, 0, 0, 0, 10, 0)).toBeCloseTo(3, 12)
    expect(distanceToSegment(14, 0, 0, 0, 10, 0)).toBeCloseTo(4, 12)
    // Zero-length segment: distance to the point. Without the lenSq guard this
    // is 0/0 and every shore distance downstream becomes NaN.
    expect(distanceToSegment(5, 5, 2, 2, 2, 2)).toBeCloseTo(Math.hypot(3, 3), 12)
    expect(distanceToSegment(2, 2, 2, 2, 2, 2)).toBe(0)
    // Diagonal, hand-computed: perpendicular foot of (1, 0) on y = x.
    expect(distanceToSegment(1, 0, 0, 0, 10, 10)).toBeCloseTo(Math.SQRT1_2, 12)
  })

  it('buckets reflector capacity in eights without exceeding the shader limit', () => {
    expect(reflectorCapacityFor(0)).toBe(0)
    expect(reflectorCapacityFor(-4)).toBe(0)
    expect(reflectorCapacityFor(1)).toBe(8)
    expect(reflectorCapacityFor(8)).toBe(8)
    expect(reflectorCapacityFor(9)).toBe(16)
    const ceiling = reflectorCapacityFor(100_000)
    expect(ceiling % 8).toBe(0)
    // Monotone, or adding one lamp could SHRINK the compiled capacity and
    // silently drop the brightest reflections.
    let previous = 0
    for (let n = 0; n <= 400; n++) {
      const capacity = reflectorCapacityFor(n)
      expect(capacity).toBeGreaterThanOrEqual(previous)
      expect(capacity).toBeLessThanOrEqual(ceiling)
      expect(capacity).toBeGreaterThanOrEqual(n === 0 ? 0 : Math.min(n, ceiling))
      previous = capacity
    }
  })
})

/* ================================================================== *
 * 4. THE DATUM SINGLETON
 * ================================================================== */

describe('water datum lifecycle', () => {
  it('degenerates to open water before anything publishes', () => {
    expect(waterDatum().shape).toHaveLength(0)
    expect(pointOnWater(46, -186)).toBe(false)
    // Infinity, NOT zero: zero would read as "aground" and sink the fleet the
    // moment the water unmounts.
    expect(distanceToBank(46, -186)).toBe(Number.POSITIVE_INFINITY)
    // With no shape the damping is full, so the surface is the bare swell.
    expect(surfaceHeightAt(46, -186, 1)).toBeCloseTo(waterHeightAt(46, -186, 1), 12)
  })

  it('answers from the published shape, and forgets it on clear', () => {
    publishProductionDatum()
    /*
     * Sampled at the BRIDGE CENTRE, which is mid-channel by construction, and
     * imported rather than written out: the literal (46, -186) that used to be
     * here was mid-channel until the bridge moved 28 m down-frame, after which
     * it was a point on dry land and this test was asserting that dry land is
     * wet. The distance to bank is half the channel's 26 m width.
     *
     * The three wave numbers are position-dependent and were recomputed for
     * the new sample point. They pin determinism, not any particular value --
     * if they change again, check that the sample point moved before assuming
     * the swell broke.
     */
    expect(pointOnWater(...BRIDGE)).toBe(true)
    expect(distanceToBank(...BRIDGE)).toBeCloseTo(13, 6)
    expect(surfaceHeightAt(...BRIDGE, 1)).toBeCloseTo(-0.0810992515, 8)
    const [sx, sz] = surfaceSlopeAt(...BRIDGE, 1)
    expect(sx).toBeCloseTo(-0.0112347362, 7)
    expect(sz).toBeCloseTo(-0.0033446255, 7)

    // Dry land: the rain tree's seat in the marine frame, well clear of both
    // polygons.
    expect(pointOnWater(-22, -91)).toBe(false)
    expect(distanceToBank(-22, -91)).toBeGreaterThan(50)

    clearWaterDatum()
    expect(pointOnWater(...BRIDGE)).toBe(false)
    expect(distanceToBank(...BRIDGE)).toBe(Number.POSITIVE_INFINITY)
    expect(waterDatum().level).toBe(0)
    expect(waterDatum().shape).toHaveLength(0)
  })

  it('never lets the surface climb more than the live swell above its level', () => {
    publishProductionDatum()
    const { level, amplitude } = waterDatum()
    const rng = seededRng(4242)
    for (let n = 0; n < 2_000; n++) {
      const x = -300 + rng() * 860
      const z = -430 + rng() * 900
      const t = rng() * 900
      const y = surfaceHeightAt(x, z, t)
      if (!Number.isFinite(y)) throw new Error(`surfaceHeightAt(${x}, ${z}, ${t}) = ${y}`)
      expect(Math.abs(y - level)).toBeLessThanOrEqual(MAX_WAVE_HEIGHT * amplitude + 1e-9)
      const [sx, sz] = surfaceSlopeAt(x, z, t)
      expect(Math.abs(sx)).toBeLessThanOrEqual(MAX_WAVE_SLOPE * amplitude + 1e-9)
      expect(Math.abs(sz)).toBeLessThanOrEqual(MAX_WAVE_SLOPE * amplitude + 1e-9)
    }
  })

  it('flattens the surface to exactly the level at the bank', () => {
    publishProductionDatum()
    /*
     * A point ON the channel's south bank line: damping is 0 there, so the
     * surface is still water. This is what stops the swell riding over the
     * revetment. Taken from CHANNEL rather than written out, because the old
     * literal -173 WAS the bank until the bridge moved and then quietly became
     * a point 2 m inland, where the assertion means nothing.
     */
    const bankZ = Math.max(...CHANNEL.map((p) => p[1]))
    expect(surfaceHeightAt(0, bankZ, 12.5)).toBeCloseTo(waterDatum().level, 12)
    // Compared componentwise, not with toEqual([0, 0]): damping multiplies a
    // negative gradient by zero, so these come out as -0, and toEqual uses
    // Object.is, under which Object.is(-0, 0) is false. The surface is flat
    // either way -- asserting the sign of zero would be asserting nothing.
    const [bankSx, bankSz] = surfaceSlopeAt(0, bankZ, 12.5)
    expect(bankSx === 0).toBe(true)
    expect(bankSz === 0).toBe(true)
  })
})

describe('the obstruction registry', () => {
  it('reports the lowest soffit and updates as publishers come and go', () => {
    expect(lowestObstruction()).toBeNull()

    publishObstruction('test-a', { soffitY: 4.2, x: 46, z: -186, label: 'arch bridge' })
    publishObstruction('test-b', { soffitY: 3.1, x: 10, z: -186, label: 'low gantry' })
    expect(lowestObstruction()?.label).toBe('low gantry')
    expect(lowestObstruction()?.soffitY).toBe(3.1)

    releaseObstruction('test-b')
    expect(lowestObstruction()?.label).toBe('arch bridge')

    // Re-publishing the same key replaces rather than accumulates.
    publishObstruction('test-a', { soffitY: 9.9, x: 46, z: -186, label: 'arch bridge raised' })
    expect(lowestObstruction()?.soffitY).toBe(9.9)

    releaseObstruction('test-a')
    expect(lowestObstruction()).toBeNull()
    // Releasing an unknown key is a no-op, not a throw: teardown order varies.
    expect(() => releaseObstruction('test-c')).not.toThrow()
  })
})

describe('the reflector pool', () => {
  const lamp = (x: number): Reflector => ({ x, z: -180, y: 4, color: '#ffd36b', intensity: 1 })

  it('counts and visits exactly the registered lights', () => {
    expect(reflectorCount()).toBe(0)
    let visits = 0
    eachReflector(() => { visits++ })
    expect(visits).toBe(0)

    registerReflectors('test-a', [lamp(1), lamp(2), lamp(3)])
    registerReflectors('test-b', [lamp(10)])
    expect(reflectorCount()).toBe(4)

    const seen: number[] = []
    eachReflector((reflector) => { seen.push(reflector.x) })
    expect(seen).toHaveLength(4)
    expect(seen.slice().sort((a, b) => a - b)).toEqual([1, 2, 3, 10])

    // Re-registering a key replaces its list.
    registerReflectors('test-a', [lamp(1)])
    expect(reflectorCount()).toBe(2)

    releaseReflectors('test-b')
    expect(reflectorCount()).toBe(1)
    releaseReflectors('test-a')
    expect(reflectorCount()).toBe(0)
    eachReflector(() => { throw new Error('visited a released reflector') })
  })

  it('reads lists that mutate in place, as the boats require', () => {
    const live: Reflector[] = [lamp(1), lamp(2)]
    registerReflectors('test-a', live)
    expect(reflectorCount()).toBe(2)
    live.push(lamp(3))
    expect(reflectorCount()).toBe(3)
    live.length = 0
    expect(reflectorCount()).toBe(0)
    releaseReflectors('test-a')
  })
})

/* ================================================================== *
 * 5. PARK SITE DATA
 * ================================================================== */

const EQUIPMENT_KINDS: readonly EquipmentKind[] = [
  'swings', 'slide', 'seesaw', 'roundabout', 'climber', 'rockers', 'sandpit', 'structure',
]

describe('park site data integrity', () => {
  it('has twelve uniquely identified, well-formed equipment pieces', () => {
    expect(EQUIPMENT).toHaveLength(12)
    const ids = new Set<string>()
    for (const piece of EQUIPMENT) {
      expect(ids.has(piece.id), `duplicate equipment id ${piece.id}`).toBe(false)
      ids.add(piece.id)
      expect(EQUIPMENT_KINDS, `unknown kind on ${piece.id}`).toContain(piece.kind)
      expect(Number.isFinite(piece.x), `${piece.id}.x`).toBe(true)
      expect(Number.isFinite(piece.z), `${piece.id}.z`).toBe(true)
      expect(Number.isFinite(piece.yaw), `${piece.id}.yaw`).toBe(true)
      expect(piece.size, `${piece.id}.size`).toBeGreaterThan(0)
      expect(Number.isInteger(piece.bays), `${piece.id}.bays`).toBe(true)
      expect(piece.bays, `${piece.id}.bays`).toBeGreaterThanOrEqual(1)
      expect(piece.label.length, `${piece.id}.label`).toBeGreaterThan(0)
      expect(equipmentById(piece.id)).toBe(piece)
    }
    expect(equipmentById('no-such-piece')).toBeUndefined()
    // Exactly one fort: FORT, fortLocal and distanceToFort all assume it.
    expect(EQUIPMENT.filter((piece) => piece.kind === 'structure')).toHaveLength(1)
  })

  it('keeps every piece of equipment inside the park and clear of the trunk', () => {
    const outside = EQUIPMENT
      .filter((piece) => !isInsidePark(piece.x, piece.z))
      .map((piece) =>
        `${piece.id} at (${piece.x}, ${piece.z}); north edge here is ${parkNorthEdgeAt(piece.x)?.toFixed(2) ?? 'off the arm'}`,
      )
    expect(outside, `equipment outside the park: ${outside.join(', ')}`).toEqual([])
  })

  it('keeps every bench, canopy and lamp inside the park', () => {
    expect(BENCHES).toHaveLength(16)
    expect(CANOPIES).toHaveLength(6)
    expect(LAMPS).toHaveLength(14)

    const strays: string[] = []
    for (const bench of BENCHES) if (!isInsidePark(bench.x, bench.z)) strays.push(`bench ${bench.id}`)
    for (const canopy of CANOPIES) if (!isInsidePark(canopy.x, canopy.z)) strays.push(`canopy ${canopy.id}`)
    for (const lamp of LAMPS) if (!isInsidePark(lamp.x, lamp.z)) strays.push(`lamp at (${lamp.x}, ${lamp.z})`)
    expect(strays, `outside the park: ${strays.join(', ')}`).toEqual([])

    expect(new Set(BENCHES.map((bench) => bench.id)).size).toBe(BENCHES.length)
    expect(new Set(CANOPIES.map((canopy) => canopy.id)).size).toBe(CANOPIES.length)

    for (const canopy of CANOPIES) {
      expect(canopy.radius, `${canopy.id}.radius`).toBeGreaterThan(0)
      expect(canopy.eaves, `${canopy.id}.eaves`).toBeGreaterThan(0)
      expect(canopy.rise, `${canopy.id}.rise`).toBeGreaterThan(0)
      expect([4, 6], `${canopy.id}.sides`).toContain(canopy.sides)
    }
    for (const lamp of LAMPS) expect(lamp.height).toBeGreaterThan(0)
  })

  it('never points a bench or canopy at its own position', () => {
    // faceTowards(x, z, [x, z]) is atan2(0, 0) = 0, i.e. a silent "face east".
    const selfFacing: string[] = []
    for (const bench of BENCHES) {
      if (bench.lookAt[0] === bench.x && bench.lookAt[1] === bench.z) selfFacing.push(`bench ${bench.id}`)
      expect(
        Math.hypot(bench.lookAt[0] - bench.x, bench.lookAt[1] - bench.z),
        `bench ${bench.id} lookAt is on top of the bench`,
      ).toBeGreaterThan(0.5)
    }
    for (const canopy of CANOPIES) {
      if (canopy.lookAt[0] === canopy.x && canopy.lookAt[1] === canopy.z) selfFacing.push(`canopy ${canopy.id}`)
      expect(
        Math.hypot(canopy.lookAt[0] - canopy.x, canopy.lookAt[1] - canopy.z),
        `canopy ${canopy.id} lookAt is on top of the canopy`,
      ).toBeGreaterThan(0.5)
    }
    expect(selfFacing, `degenerate lookAt: ${selfFacing.join(', ')}`).toEqual([])
  })

  /**
   * THE PARK IS OPEN. There is no fence and there are no gates, so what used to
   * be three openings in a west wall is now a set of arrival points on ALL FOUR
   * sides -- that is the client's "accessible freely from everywhere", and a
   * regression to west-only would be invisible without this.
   */
  it('publishes entrances on every side, exactly one of them main', () => {
    expect(ENTRANCES.length).toBeGreaterThanOrEqual(8)
    expect(ENTRANCES.filter((entrance) => entrance.main)).toHaveLength(1)

    const seen = new Set<string>()
    const sides = new Set<string>()
    for (const entrance of ENTRANCES) {
      expect(seen.has(entrance.id), `duplicate entrance id ${entrance.id}`).toBe(false)
      seen.add(entrance.id)
      expect(entrance.width, `${entrance.id}.width`).toBeGreaterThan(0)
      expect(Number.isFinite(entrance.into), `${entrance.id}.into`).toBe(true)
      // On park ground, so the standing area is not half in the street.
      expect(
        isInsidePark(entrance.x, entrance.z),
        `entrance ${entrance.id} at (${entrance.x}, ${entrance.z}) is outside the park`,
      ).toBe(true)
      // `into` must point INTO the park: a step along it stays inside.
      expect(
        isInsidePark(entrance.x + Math.cos(entrance.into) * 2, entrance.z + Math.sin(entrance.into) * 2),
        `entrance ${entrance.id} faces out of the park`,
      ).toBe(true)
      sides.add(
        Math.abs(Math.cos(entrance.into)) > 0.5
          ? Math.cos(entrance.into) > 0
            ? 'west'
            : 'east'
          : Math.sin(entrance.into) > 0
            ? 'north'
            : 'south',
      )
    }
    expect([...sides].sort()).toEqual(['east', 'north', 'south', 'west'])
  })

  it('has eighteen finite, positive-width path runs', () => {
    // The canal walk, the corner, the spine, three gate aprons and the spur.
    expect(PATHS).toHaveLength(18)
    for (const [i, run] of PATHS.entries()) {
      expectAllFinite([run.from[0], run.from[1], run.to[0], run.to[1]], `PATHS[${i}] endpoints`)
      expect(run.width, `PATHS[${i}].width`).toBeGreaterThan(0)
      // A zero-length run has no direction, so its paving quad degenerates.
      expect(
        Math.hypot(run.to[0] - run.from[0], run.to[1] - run.from[1]),
        `PATHS[${i}] has no length`,
      ).toBeGreaterThan(0.5)
    }
  })

  it('describes the park envelope consistently', () => {
    // THE PARK IS AN L NOW, so the envelope is a polygon and the bounding box
    // is only a bounding box: most of it is not park. `parkNorthEdgeAt` answers
    // for the canal arm and returns null where the park does not reach.
    // The middle of the canal arm, which is not the middle of the box.
    const midX = CANOPIES[1].x
    const northHere = parkNorthEdgeAt(midX)
    expect(northHere).not.toBeNull()
    expect(northHere as number).toBeLessThan(PARK.south)
    // The bounding box's own south-west corner is OUTSIDE the park: that is the
    // notch of the L, and it is the negative control for the shape being a
    // shape rather than a box.
    expect(isInsidePark(PARK.west + 1, PARK.south - 1)).toBe(false)
    expect(isInsidePark(0, 0)).toBe(false)
    const outside: readonly (readonly [string, number, number])[] = [
      ['past the canal berm', midX, PARK.north - 2],
      ['past the far end', midX, PARK.south + 2],
      ['past the walkway edge', PARK.eastApprox + 2, (PARK.north + PARK.south) / 2],
      ['in the notch', PARK.west + 6, (PARK.north + PARK.south) / 2],
      ['west of the canal arm', PARK.west - 2, CANOPIES[1].z],
    ] as const
    for (const [label, x, z] of outside) {
      expect(isInsidePark(x, z), `${label} at (${x.toFixed(2)}, ${z.toFixed(2)})`).toBe(false)
    }
    // `margin` bites from every side.
    const canopy = CANOPIES[1]
    expect(isInsidePark(canopy.x, canopy.z, 1)).toBe(true)
    for (const corner of PARK_CORNERS) expect(isInsidePark(corner[0], corner[1], 1)).toBe(false)
    // The rain tree is on the same bank again, so this is measured against the
    // BOUNDARY rather than against the park's middle: the client listed the
    // tree first under "do not touch" and its 23 m crown has to stay clear.
    const toTree = Math.min(
      ...PARK_CORNERS.map((corner) => Math.hypot(corner[0] - TREE.x, corner[1] - TREE.z)),
    )
    expect(toTree).toBeGreaterThan(40)

    // Everything the park publishes fits in the sphere used to cull it.
    const points: readonly (readonly [number, number])[] = [
      ...EQUIPMENT.map((piece) => [piece.x, piece.z] as const),
      ...BENCHES.map((bench) => [bench.x, bench.z] as const),
      ...CANOPIES.map((canopy) => [canopy.x, canopy.z] as const),
      ...LAMPS.map((lamp) => [lamp.x, lamp.z] as const),
    ]
    for (const [x, z] of points) {
      expect(
        Math.hypot(x - PARK_CENTRE[0], z - PARK_CENTRE[2]),
        `(${x}, ${z}) is outside PARK_RADIUS`,
      ).toBeLessThan(PARK_RADIUS)
    }
    expect(PARK_CENTRE[1]).toBe(0)
  })

  it('measures the fort against its own obstacle union, not a circle', () => {
    const fort = equipmentById('play-fort')!
    expect(fortLocal(fort.x, fort.z)[0]).toBeCloseTo(0, 9)
    expect(fortLocal(fort.x, fort.z)[1]).toBeCloseTo(0, 9)
    // Under the fort reads as zero distance.
    expect(distanceToFort(fort.x, fort.z)).toBe(0)
    /* Probes in the fort's OWN frame, carried out by `toWorld`: the fort has
     * been moved and turned three times, and a survey literal then measures the
     * distance to a patch of grass it used to stand on. 3 m off its climbing
     * wall is 3 m wherever it stands; and a circle would not say 3 m there and
     * open ground in the crook of its L, which is the point of the union. */
    const probe = (lx: number, lz: number) => {
      const [x, , z] = toWorld(fort, lx, 0, lz)
      return distanceToFort(x, z)
    }
    expect(probe(9.5, 0)).toBeCloseTo(3, 8)
    expect(probe(0, -4.2)).toBeCloseTo(Math.min(3, Math.hypot(2.3, 0)), 8)
    expect(probe(60, 0)).toBeGreaterThan(50)
    expect(Number.isFinite(distanceToFort(0, 0))).toBe(true)

    // fortLocal is the inverse of toWorld, which is the only reason the
    // obstacle rectangles mean anything in world space.
    for (const [lx, lz] of [[2, 3], [-5, 1.5], [0, 0], [6.5, -1.2]] as const) {
      const [wx, , wz] = toWorld(fort, lx, 0, lz)
      const [bx, bz] = fortLocal(wx, wz)
      expect(bx).toBeCloseTo(lx, 9)
      expect(bz).toBeCloseTo(lz, 9)
    }
  })

  it('shapes chutes and bezier plans the way the builders assume', () => {
    expect(bezier2([0, 0], [1, 2], [2, 0], 0.5)).toEqual([1, 1])
    expect(bezier2([0, 0], [1, 2], [2, 0], 0)).toEqual([0, 0])
    expect(bezier2([0, 0], [1, 2], [2, 0], 1)).toEqual([2, 0])

    expect(chuteHeight(0.5, 2.4)).toBeCloseTo(0.946350817, 8)
    expect(chuteHeight(0, 2.4)).toBeCloseTo(2.4, 12)
    expect(chuteHeight(1, 2.4)).toBeCloseTo(0.3, 12)
    // Monotonically descending, never under its run-out: a chute that dips
    // below ground is a child disappearing into the grass.
    let previous = Number.POSITIVE_INFINITY
    for (let step = 0; step <= 100; step++) {
      const h = chuteHeight(step / 100, 2.4)
      expect(h).toBeGreaterThanOrEqual(0.3 - 1e-12)
      expect(h).toBeLessThanOrEqual(previous + 1e-12)
      previous = h
    }
  })

  it('covers the whole park with one bounding sphere for culling', () => {
    const list = createPartList()
    list.add(pipe(0.05, 2), '#ffffff', { position: [1, 1, 1] })
    const merged = list.merge()
    expect(coverPark(merged)).toBe(merged)
    expect(merged.boundingSphere!.radius).toBe(PARK_RADIUS)
    expect(merged.boundingSphere!.center.toArray()).toEqual([...PARK_CENTRE])
  })

  it('bakes non-indexed, vertex-coloured parts', () => {
    const list = createPartList()
    expect(list.length).toBe(0)
    list.add(pipe(0.05, 2), '#ff0000')
    expect(list.length).toBe(1)
    list.add(pipe(0.05, 2), '#ff0000', { position: [0, 0, 3], shade: 0.5 })
    expect(list.length).toBe(2)

    const merged = list.merge()
    // merge() consumes the parts, so a second merge is not a second copy.
    expect(list.length).toBe(0)
    expect(merged.index).toBeNull()
    const color = merged.getAttribute('color')
    expect(color.itemSize).toBe(3)
    expect(color.array).toBeInstanceOf(Float32Array)
    expectAllFinite(color.array, 'baked colour', 3)
    // `shade` really multiplies the linear-space colour.
    const first = color.getX(0)
    const last = color.getX(color.count - 1)
    expect(first).toBeGreaterThan(0)
    expect(last).toBeCloseTo(first * 0.5, 6)
    // An empty list merges to an empty geometry rather than throwing.
    expect(createPartList().merge().getAttribute('position')).toBeUndefined()
  })
})

/* ================================================================== *
 * 6. THE FACING CONVENTION
 * ================================================================== */

describe('faceTowards / yawForHeading convention', () => {
  it('reports headings in the documented frame', () => {
    expect(faceTowards(0, 0, [1, 0])).toBeCloseTo(0, 12)
    expect(faceTowards(0, 0, [0, 1])).toBeCloseTo(Math.PI / 2, 12)
    expect(faceTowards(0, 0, [-1, 0])).toBeCloseTo(Math.PI, 12)
    expect(faceTowards(0, 0, [0, -1])).toBeCloseTo(-Math.PI / 2, 12)
    expect(faceTowards(0, 0, [1, 1])).toBeCloseTo(0.7853981634, 9)
    // Translation-invariant: it is a direction, not a position.
    expect(faceTowards(330, 1540, [331, 1541])).toBeCloseTo(Math.PI / 4, 12)
    // Degenerate self-target reads as east. Documented here so nobody
    // mistakes a wrong facing for a missing one.
    expect(faceTowards(5, 5, [5, 5])).toBe(0)
  })

  it('negates the heading to make a three.js rotation-y', () => {
    for (const heading of [0, 0.5, -1.25, Math.PI, 3.9]) {
      expect(yawForHeading(heading)).toBe(-heading)
    }
  })

  /**
   * THE ROUND TRIP A RENDERER HAS TO DO.
   *
   * playZones warns that `rotation.y = zone.facing` faces mirrored about the
   * east axis. Pinned here on the real zone table: rotating a part's local +x
   * by `yawForHeading(facing)` must point at the thing the zone exists to look
   * at, and using the raw facing as a rotation must NOT.
   */
  it('points a rotated avatar at what the zone is looking at', () => {
    const queues = zonesOfKind('queue')
    expect(queues.length).toBeGreaterThan(0)
    let mirroredCases = 0

    for (const zone of queues) {
      const piece = equipmentById(zone.equipment!)!
      const dx = piece.x - zone.center[0]
      const dz = piece.z - zone.center[2]
      const length = Math.hypot(dx, dz)
      expect(length, `${zone.id} stands on top of its own equipment`).toBeGreaterThan(0.5)

      const [fx, fz] = localXUnderYaw(yawForHeading(zone.facing))
      expect(Math.hypot(fx, fz)).toBeCloseTo(1, 12)
      expect((fx * dx + fz * dz) / length, `${zone.id} faces the wrong way`).toBeCloseTo(1, 9)

      // The mirrored version: identical only when the heading is due east or
      // due west, where sin(facing) is zero.
      const [mx, mz] = localXUnderYaw(zone.facing)
      if (Math.abs(Math.sin(zone.facing)) > 0.05) {
        mirroredCases++
        expect(
          (mx * dx + mz * dz) / length,
          `${zone.id}: the mirrored yaw happens to work, so the warning is untestable here`,
        ).toBeLessThan(0.999)
      }
    }
    // The warning is about a real hazard on this data, not a hypothetical one.
    expect(mirroredCases).toBeGreaterThan(5)
  })
})

/* ================================================================== *
 * 7. THE CROWD CONTRACT
 * ================================================================== */

const ZONE_KINDS: readonly PlayZoneKind[] = ['queue', 'watch', 'seat', 'gate']

describe('PLAY_ZONES crowd contract', () => {
  it('publishes uniquely identified, well-formed zones of exactly four kinds', () => {
    expect(PLAY_ZONES.length).toBeGreaterThan(0)
    const ids = new Set<string>()
    const equipmentIds = EQUIPMENT.map((piece) => piece.id)

    for (const zone of PLAY_ZONES) {
      expect(ids.has(zone.id), `duplicate zone id ${zone.id}`).toBe(false)
      ids.add(zone.id)
      // A fifth kind is an undefined lookup in crowd/behaviours, which keys a
      // record by this union. That failure surfaces as "people stand still".
      expect(ZONE_KINDS, `zone ${zone.id} has an unknown kind`).toContain(zone.kind)
      // "y is always 0 (ground)".
      expect(zone.center[1], `${zone.id}.center.y`).toBe(0)
      expectAllFinite([zone.center[0], zone.center[2]], `${zone.id} centre`)
      expect(zone.radius, `${zone.id}.radius`).toBeGreaterThan(0)
      expect(Number.isFinite(zone.facing), `${zone.id}.facing`).toBe(true)
      expect(Number.isInteger(zone.capacity), `${zone.id}.capacity`).toBe(true)
      expect(zone.capacity, `${zone.id}.capacity`).toBeGreaterThanOrEqual(1)
      expect(zone.lateNight, `${zone.id}.lateNight`).toBeGreaterThanOrEqual(0)
      expect(zone.lateNight, `${zone.id}.lateNight`).toBeLessThanOrEqual(1)
      if (zone.equipment !== null) {
        expect(equipmentIds, `${zone.id} names equipment that does not exist`).toContain(zone.equipment)
      }
      expect(zoneById(zone.id)).toBe(zone)
    }

    expect(zoneById('no-such-zone')).toBeUndefined()
    expect(zonesOfKind('queue')).toHaveLength(EQUIPMENT.length)
    expect(zonesOfKind('seat')).toHaveLength(BENCHES.length)
    expect(zonesOfKind('gate')).toHaveLength(ENTRANCES.length)
    // Nothing falls outside the four kinds.
    expect(
      zonesOfKind('queue').length + zonesOfKind('watch').length +
      zonesOfKind('seat').length + zonesOfKind('gate').length,
    ).toBe(PLAY_ZONES.length)
  })

  it('puts every zone centre inside the park', () => {
    const strays = PLAY_ZONES
      .filter((zone) => !isInsidePark(zone.center[0], zone.center[2]))
      .map((zone) => `${zone.id} at (${zone.center[0]}, ${zone.center[2]})`)
    expect(strays, `zone centres outside the park: ${strays.join(', ')}`).toEqual([])
  })

  it('never centres a zone inside the fort footprint', () => {
    // Standing circles are allowed to brush it -- see the next test -- but a
    // CENTRE inside the plan obstacle is a spawn point in a wall.
    const inside = PLAY_ZONES
      .filter((zone) => distanceToFort(zone.center[0], zone.center[2]) <= 0)
      .map((zone) => zone.id)
    expect(inside, `zone centres inside the fort footprint: ${inside.join(', ')}`).toEqual([])
  })

  /**
   * This used to pin two standing circles that reached inside the fort's plan
   * obstacle, by up to 1.35 m. Every waiting and watching spot is measured
   * against the park now, so the count is a limit: none may.
   */
  it('keeps every standing circle out of the fort', () => {
    const overlaps = PLAY_ZONES
      .map((zone) => ({ zone, slack: distanceToFort(zone.center[0], zone.center[2]) - zone.radius }))
      .filter((entry) => entry.slack < 0)
      .map((entry) => `${entry.zone.id} by ${(-entry.slack).toFixed(2)} m`)
    expect(overlaps).toEqual([])
  })

  it('keeps everybody waiting or watching out of the lanes to the play places', () => {
    // The owner asked for clear walk-ins to the play places. A bench or gazebo
    // is furniture and is held by its own tests; these are people.
    const inLane = PLAY_ZONES
      .filter((zone) => zone.kind === 'queue' || zone.id.startsWith('watch-'))
      .map((zone) => ({
        zone,
        lane: distanceToPlayApproach(zone.center[0], zone.center[2]) - 2,
        kit: distanceToPlayArea(zone.center[0], zone.center[2]),
      }))
      .filter((e) => Math.min(e.lane, e.kit) < e.zone.radius)
      .map((e) => `${e.zone.id} (lane ${e.lane.toFixed(2)} m, matting ${e.kit.toFixed(2)} m)`)
    expect(inLane).toEqual([])
  })

  it('stands each queue by its own piece', () => {
    for (const zone of zonesOfKind('queue')) {
      const piece = equipmentById(zone.equipment!)!
      expect(
        Math.hypot(piece.x - zone.center[0], piece.z - zone.center[2]),
        `${zone.id} is too far from it`,
      ).toBeLessThanOrEqual(6)
    }
  })

  /**
   * The shelter zones stand people UNDER a canopy on purpose, so a distance
   * test against the roof would be backwards. What matters is the POSTS: a
   * canopy's columns stand on a ring of `radius * 0.74` (see buildCanopy), so
   * the standing circle has to fit inside that ring or somebody is placed with
   * a column through their chest. playZones sizes it as `radius - 1.1`, which
   * is the claim being checked.
   */
  it('fits every shelter zone inside its canopy post ring', () => {
    const shelters = PLAY_ZONES.filter((zone) => zone.id.startsWith('shelter-'))
    expect(shelters).toHaveLength(CANOPIES.length)
    for (const zone of shelters) {
      const canopy = CANOPIES.find((item) => `shelter-${item.id}` === zone.id)!
      expect(zone.center[0]).toBe(canopy.x)
      expect(zone.center[2]).toBe(canopy.z)
      const postRing = canopy.radius * 0.74
      expect(
        zone.radius,
        `${zone.id} reaches ${(zone.radius - postRing).toFixed(2)} m past the post ring`,
      ).toBeLessThan(postRing)
      // And somebody standing at the edge still has headroom under the eaves.
      expect(canopy.eaves).toBeGreaterThan(2.1)
    }
  })

  it('curves activity down from 1 to the 0.18 night floor', () => {
    expect(activityAt(0)).toBeCloseTo(1, 12)
    expect(activityAt(1)).toBeCloseTo(0.18, 12)
    // Clamped, because phase arrives from a clock nobody here controls.
    expect(activityAt(-3)).toBeCloseTo(1, 12)
    expect(activityAt(4)).toBeCloseTo(0.18, 12)

    let previous = Number.POSITIVE_INFINITY
    for (let step = 0; step <= 200; step++) {
      const value = activityAt(step / 200)
      expect(value).toBeGreaterThanOrEqual(0.18 - 1e-12)
      expect(value).toBeLessThanOrEqual(1 + 1e-12)
      expect(value, `activityAt rose at phase ${step / 200}`).toBeLessThanOrEqual(previous + 1e-12)
      previous = value
    }
  })

  it('populates zones with non-negative integers that thin out overnight', () => {
    for (const zone of PLAY_ZONES) {
      let previous = Number.POSITIVE_INFINITY
      for (const phase of [0, 0.25, 0.5, 0.75, 1]) {
        const heads = zonePopulation(zone, phase)
        expect(Number.isInteger(heads), `${zone.id} at phase ${phase} -> ${heads}`).toBe(true)
        expect(heads, `${zone.id} at phase ${phase}`).toBeGreaterThanOrEqual(0)
        expect(heads, `${zone.id} at phase ${phase}`).toBeLessThanOrEqual(zone.capacity)
        // lateNight <= 1 for every zone, so nobody should gain people.
        expect(heads, `${zone.id} filled up between phases`).toBeLessThanOrEqual(previous)
        previous = heads
      }
      expect(zonePopulation(zone, 0)).toBe(zone.capacity)
      // Out-of-range phase is clamped, not extrapolated into negative heads.
      expect(zonePopulation(zone, -1)).toBe(zone.capacity)
      expect(zonePopulation(zone, 9)).toBe(zonePopulation(zone, 1))
    }

    expect(parkPopulation(0)).toBeGreaterThan(0)
    expect(parkPopulation(0)).toBeGreaterThanOrEqual(parkPopulation(0.5))
    expect(parkPopulation(0.5)).toBeGreaterThanOrEqual(parkPopulation(1))
    expect(parkPopulation(0)).toBe(PLAY_ZONES.reduce((sum, zone) => sum + zone.capacity, 0))
  })

  it('derives entrances from the published arrival points', () => {
    expect(PARK_ENTRANCES).toHaveLength(ENTRANCES.length)
    expect(PARK_ENTRANCES.filter((entrance) => entrance.main)).toHaveLength(1)
    for (const [i, entrance] of PARK_ENTRANCES.entries()) {
      expect(entrance.at[0]).toBe(ENTRANCES[i].x)
      expect(entrance.at[1]).toBe(ENTRANCES[i].z)
      expect(entrance.width).toBe(ENTRANCES[i].width)
      expect(entrance.into).toBe(ENTRANCES[i].into)
      expect(isInsidePark(entrance.at[0], entrance.at[1])).toBe(true)
    }
    // Every entrance also has a `gate` zone, and they agree on where it is.
    for (const entrance of ENTRANCES) {
      const zone = zoneById(`gate-${entrance.id}`)
      expect(zone, `no zone for entrance ${entrance.id}`).toBeDefined()
      expect(zone?.center[0]).toBe(entrance.x)
      expect(zone?.center[2]).toBe(entrance.z)
      expect(zone?.facing).toBe(entrance.into)
    }
  })
})

/* ================================================================== *
 * 8. THE WALKWAY NETWORK
 * ================================================================== */

describe('furniture and lights keep to the L', () => {
  it('keeps the playground benches off the play kit', () => {
    // Four benches had ended up on the matting and one inside the fort.
    const onKit = BENCHES
      .filter((bench) => distanceToPlayArea(bench.x, bench.z) < 0.6)
      .map((bench) => bench.id)
    expect(onKit, `benches on the play matting: ${onKit.join(', ')}`).toEqual([])
    for (let i = 0; i < BENCHES.length; i += 1) {
      for (let j = i + 1; j < BENCHES.length; j += 1) {
        const [a, b] = [BENCHES[i], BENCHES[j]]
        expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.id} overlaps ${b.id}`).toBeGreaterThan(1.8)
      }
    }
  })

  it('keeps the festoon posts in the park and off the matting and the lanes', () => {
    // Eight of the twelve used to stand on the old rectangle, out on the
    // festival field, and one of those inside the Flash Tower's platform.
    for (const [i, post] of FESTOON_POSTS.entries()) {
      expect(isInsidePark(post.x, post.z), `post ${i} is outside the park`).toBe(true)
      expect(distanceToPlayArea(post.x, post.z), `post ${i} is on the matting`).toBeGreaterThan(0)
      expect(distanceToPlayApproach(post.x, post.z), `post ${i} is in a lane`).toBeGreaterThan(2)
      expect(distanceOffPaving(post.x, post.z), `post ${i} is on a path`).toBeGreaterThan(-0.05)
    }
  })

  it('hangs no string of lights outside the park', () => {
    for (const [a, b] of POST_SPANS) {
      const from = FESTOON_POSTS[a]
      const to = FESTOON_POSTS[b]
      for (const [x, z] of samplePolyline([[from.x, from.z], [to.x, to.z]], 0.5)) {
        expect(isInsidePark(x, z), `string ${a}-${b} at (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(true)
      }
    }
  })
})

describe('PARK_WALKWAYS routing contract', () => {
  it('publishes well-formed polylines entirely inside the park', () => {
    expect(PARK_WALKWAYS.length).toBeGreaterThan(0)
    for (const [li, line] of PARK_WALKWAYS.entries()) {
      expect(line.length, `walkway ${li} has fewer than two points`).toBeGreaterThanOrEqual(2)
      for (const [pi, point] of line.entries()) {
        expectAllFinite([point[0], point[1]], `walkway ${li} point ${pi}`)
        expect(
          isInsidePark(point[0], point[1]),
          `walkway ${li} point ${pi} at (${point[0]}, ${point[1]}) is outside the park`,
        ).toBe(true)
        if (pi === 0) continue
        const previous = line[pi - 1]
        // A zero-length segment gives a 0/0 tangent, and every heading derived
        // from it downstream is NaN.
        expect(
          Math.hypot(point[0] - previous[0], point[1] - previous[1]),
          `walkway ${li} repeats point ${pi}`,
        ).toBeGreaterThan(0.1)
      }
    }
  })

  it('keeps the documented 0.8 m corridor clear of the fort', () => {
    // The module says the fort blocks the old straight spur at z = 1541 and
    // that the walkers now go round it. If a walkway crossed the matting
    // again, the crowd would walk through a tower leg.
    let worst = Number.POSITIVE_INFINITY
    let worstAt = ''
    for (const [li, line] of PARK_WALKWAYS.entries()) {
      for (const [x, z] of samplePolyline(line, 0.5)) {
        const d = distanceToFort(x, z)
        if (d < worst) {
          worst = d
          worstAt = `walkway ${li} at (${x.toFixed(2)}, ${z.toFixed(2)})`
        }
      }
    }
    expect(
      worst,
      `closest approach to the fort: ${worstAt} at ${worst.toFixed(3)} m`,
    ).toBeGreaterThanOrEqual(0.8)
  })

  /**
   * "These ... mirror PATHS in ./site exactly -- agents walk on paving that
   * exists." Checked by measuring every 0.5 m sample against the nearest PATH
   * run's paving edge. RESULT: every sampled point of every walkway does lie
   * on paving. The 0.8 m corridor does not -- see the next test.
   */
  it('runs every walkway over paving that exists', () => {
    const offPaving: string[] = []
    for (const [li, line] of PARK_WALKWAYS.entries()) {
      for (const [x, z] of samplePolyline(line, 0.5)) {
        const nearest = distanceOffPaving(x, z)
        if (nearest > 0 && offPaving.length < 10) {
          offPaving.push(
            `walkway ${li} at (${x.toFixed(2)}, ${z.toFixed(2)}) is ${nearest.toFixed(3)} m off the paving`,
          )
        }
      }
    }
    expect(offPaving, `walkway centre lines off the paving:\n  ${offPaving.join('\n  ')}`).toEqual([])
  })

  /**
   * FIXED, and pinned so it cannot come back. PARK_WALKWAYS[1] used to carry
   * the west-entrance route east as
   *   (318.6, 1577) -> (327.5, 1577) -> (338, 1575) -> (345, 1575)
   * while the PATH run it mirrors is a single straight
   *   (327.5, 1577) -> (345, 1575), width 2.6.
   * That kink at (338, 1575) sat 0.795 m off the centre line, leaving 0.505 m
   * of paving on the near side, so the 0.8 m corridor this module documents
   * overhung the grass by up to 0.295 m for about 6 m of route. The vertex is
   * now at z = 1575.8, which is exactly where that centre line passes at
   * x = 338 -- so all four points are collinear with it and the corridor holds.
   *
   * There is now NO shortfall anywhere, so this asserts zero rather than a
   * budget: a future reroute that clips a corner fails here instead of being
   * quietly absorbed.
   */
  it('holds the documented 0.8 m corridor on every walkway', () => {
    const CORRIDOR = 0.8
    let worstShortfall = 0
    let worstAt = ''
    let tightest = Number.POSITIVE_INFINITY
    const lines = new Set<number>()

    for (const [li, line] of PARK_WALKWAYS.entries()) {
      for (const [x, z] of samplePolyline(line, 0.5)) {
        const paving = -distanceOffPaving(x, z)
        if (paving < tightest) tightest = paving
        const shortfall = CORRIDOR - paving
        if (shortfall > 0) lines.add(li)
        if (shortfall > worstShortfall) {
          worstShortfall = shortfall
          worstAt = `walkway ${li} at (${x.toFixed(2)}, ${z.toFixed(2)})`
        }
      }
    }
    expect([...lines].sort((a, b) => a - b)).toEqual([])
    expect(worstShortfall, `worst corridor shortfall: ${worstAt}`).toBe(0)
    // The narrowest paving any walkway rides on, as a fact about the site.
    expect(tightest).toBeGreaterThanOrEqual(CORRIDOR)
  })
})

/* ================================================================== *
 * 9. ANIMATION
 * ================================================================== */

describe('park animation is pure, bounded and deterministic', () => {
  it('hashes seeds to [0, 1) deterministically', () => {
    for (let seed = -500; seed <= 500; seed += 1) {
      const value = hash01(seed)
      expect(value, `hash01(${seed})`).toBeGreaterThanOrEqual(0)
      expect(value, `hash01(${seed})`).toBeLessThan(1)
      expect(hash01(seed)).toBe(value)
    }
    for (const seed of [0.5, 3.3, 21.3, 1e6, -7.125]) {
      const value = hash01(seed)
      expect(Number.isFinite(value), `hash01(${seed})`).toBe(true)
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
      expect(hash01(seed)).toBe(value)
    }
    // Well spread: a hash that collapses makes every swing move in lockstep.
    const buckets = new Array<number>(10).fill(0)
    for (let seed = 0; seed < 1_000; seed++) buckets[Math.floor(hash01(seed) * 10)]++
    for (const [i, n] of buckets.entries()) expect(n, `hash01 bucket ${i}`).toBeGreaterThan(30)
  })

  it('derives a sane pendulum frequency', () => {
    expect(pendulumOmega(2.2)).toBeCloseTo(Math.sqrt(9.81 / 2.2), 12)
    // Short ropes are clamped, so a zero or negative length cannot divide by
    // zero and launch the seat.
    expect(Number.isFinite(pendulumOmega(0))).toBe(true)
    expect(Number.isFinite(pendulumOmega(-5))).toBe(true)
    expect(pendulumOmega(1.5)).toBeGreaterThan(pendulumOmega(2.2))
  })

  it('keeps the ride envelope in [0, 1] and lets the seat rest', () => {
    // Raw comparisons rather than expect() inside the sweep: expect() costs
    // ~70 us a call here, and a 24 000-sample sweep with three of them per
    // sample is five seconds of nothing but matcher bookkeeping.
    let sawZero = false
    let sawFull = false
    for (let seed = 0; seed < 40; seed++) {
      for (let step = 0; step < 600; step++) {
        const envelope = rideEnvelope(step * 0.1, seed, 16)
        if (!(envelope >= 0 && envelope <= 1)) {
          throw new Error(`rideEnvelope(${step * 0.1}, ${seed}, 16) = ${envelope}`)
        }
        if (envelope === 0) sawZero = true
        if (envelope > 0.9) sawFull = true
      }
    }
    expect(sawZero, 'the seat is never empty').toBe(true)
    expect(sawFull, 'the ride never reaches a full arc').toBe(true)
  })

  it('empties the seats as the evening wears on', () => {
    const taken = (activity: number): number => {
      let n = 0
      for (let seed = 0; seed < 500; seed++) if (seatTaken(seed, activity)) n++
      return n
    }
    expect(taken(1)).toBeGreaterThan(taken(0))
    for (let seed = 0; seed < 200; seed++) {
      const vigour = rideVigour(seed, 0.5)
      expect(vigour).toBeGreaterThanOrEqual(0)
      expect(vigour).toBeLessThanOrEqual(1)
      if (!seatTaken(seed, 0.5)) expect(vigour).toBe(0)
    }
  })

  /**
   * EMPIRICAL BOUNDS. MAX_SWING_ARC / MAX_SEESAW_TILT / MAX_ROCKER_TILT are
   * module-private, so these are measured over a dense sweep rather than
   * imported. Observed worst cases over 300 seeds x 160 times x 4 vigours and
   * both rope lengths that appear in the EQUIPMENT table:
   *   |swingAngle|  <= 0.77999988   (45 degrees, as documented)
   *   |seesawAngle| <= 0.30000000
   *   |rockerAngle| <= 0.30000000
   *   |idleSway|    <= 0.02500000
   * The assertions allow a hair over each. A swing past 0.8 rad would carry a
   * child over the top bar.
   */
  it('bounds every angle and returns exactly zero for an empty seat', () => {
    let maxSwing = 0
    let maxSeesaw = 0
    let maxRocker = 0
    let maxIdle = 0

    for (let seed = 0; seed < 300; seed++) {
      for (let step = 0; step < 160; step++) {
        const t = step * 0.37
        for (const vigour of [0.2, 0.5, 0.8, 1]) {
          for (const rope of [1.5, 2.2]) {
            const swing = swingAngle(t, seed, rope, vigour)
            if (!Number.isFinite(swing)) {
              throw new Error(`swingAngle(${t}, ${seed}, ${rope}, ${vigour}) = ${swing}`)
            }
            maxSwing = Math.max(maxSwing, Math.abs(swing))
          }
          const seesaw = seesawAngle(t, seed, vigour)
          const rocker = rockerAngle(t, seed, vigour)
          if (!Number.isFinite(seesaw)) throw new Error(`seesawAngle(${t}, ${seed}, ${vigour}) = ${seesaw}`)
          if (!Number.isFinite(rocker)) throw new Error(`rockerAngle(${t}, ${seed}, ${vigour}) = ${rocker}`)
          maxSeesaw = Math.max(maxSeesaw, Math.abs(seesaw))
          maxRocker = Math.max(maxRocker, Math.abs(rocker))
        }
        maxIdle = Math.max(maxIdle, Math.abs(idleSway(t, seed)))

        // Empty and nonsense vigours must park the part, not invert it.
        for (const vigour of [0, -0.5, -1]) {
          const parked = [
            swingAngle(t, seed, 2.2, vigour),
            rockerAngle(t, seed, vigour),
            seesawAngle(t, seed, vigour),
          ]
          if (parked.some((angle) => angle !== 0)) {
            throw new Error(`vigour ${vigour} at t = ${t}, seed ${seed} still moves: ${parked.join(', ')}`)
          }
        }
      }
    }

    expect(maxSwing).toBeLessThanOrEqual(0.785)
    expect(maxSwing).toBeGreaterThan(0.7)
    expect(maxSeesaw).toBeLessThanOrEqual(0.305)
    expect(maxSeesaw).toBeGreaterThan(0.25)
    expect(maxRocker).toBeLessThanOrEqual(0.305)
    expect(maxRocker).toBeGreaterThan(0.25)
    expect(maxIdle).toBeLessThanOrEqual(0.0251)
  }, 60_000)

  it('spins the roundabout monotonically in one direction', () => {
    for (let seed = 0; seed < 60; seed++) {
      const start = roundaboutAngle(0, seed, 0.8)
      expect(Number.isFinite(start)).toBe(true)
      // The direction is chosen per seed, so monotonic means "never reverses",
      // not "always increases". A reversal is a visible jerk every push cycle.
      const direction = Math.sign(roundaboutAngle(240, seed, 0.8) - start) || 1
      let previous = start
      for (let step = 1; step <= 960; step++) {
        const t = step * 0.25
        const angle = roundaboutAngle(t, seed, 0.8)
        if (!Number.isFinite(angle)) throw new Error(`roundaboutAngle(${t}, ${seed}, 0.8) = ${angle}`)
        if ((angle - previous) * direction < -1e-9) {
          throw new Error(
            `roundabout ${seed} reversed at t = ${t}: ${previous} -> ${angle} (direction ${direction})`,
          )
        }
        previous = angle
      }
      // It still turns with nobody on it -- a greased bearing coasts -- but
      // PlayEquipment floors its vigour at 0.25, so the dead-stop case never
      // reaches production. Asserted as finite, not as zero, deliberately.
      expect(Number.isFinite(roundaboutAngle(10, seed, 0))).toBe(true)
    }
  }, 60_000)

  it('is a pure function of its arguments', () => {
    // Called from more than one renderer per frame: the same arguments must
    // give the same angle, or the seat and its occupant separate.
    expect(swingAngle(3, 1, 2.2, 0.8)).toBeCloseTo(0.0549071345, 9)
    expect(swingAngle(3, 1, 2.2, 0.8)).toBe(swingAngle(3, 1, 2.2, 0.8))
    expect(seesawAngle(13.5, 7, 0.8)).toBe(seesawAngle(13.5, 7, 0.8))
    expect(rockerAngle(13.5, 7, 0.8)).toBe(rockerAngle(13.5, 7, 0.8))
    expect(roundaboutAngle(13.5, 7, 0.8)).toBe(roundaboutAngle(13.5, 7, 0.8))
    expect(idleSway(3, 1)).toBe(idleSway(3, 1))
    // The idle sway is a 2.5 cm nudge, never a swing in disguise.
    for (let step = 0; step < 400; step++) {
      expect(Math.abs(idleSway(step * 0.21, step % 37))).toBeLessThanOrEqual(0.025 + 1e-12)
    }
  })
})

/* ================================================================== *
 * 10. STRUCTURE BUILDERS
 * ================================================================== */

/**
 * The real floor. Several parts are deliberately bedded INTO the ground: the
 * fort's concrete footings are 0.22 m cylinders centred at y = 0.06, so they
 * reach -0.05; a canopy's post pads reach -0.01; a palm trunk segment is
 * 0.04 m longer than its run and reaches -0.026. Measured worst case over the
 * whole park is -0.050, so -0.06 is the line below which something has
 * genuinely fallen through.
 */
const GROUND_FLOOR = -0.06

describe('park structure builders', () => {
  const buildFortOnce = (seed: number) => {
    const paint = createPartList()
    const hard = createPartList()
    buildFort(equipmentById('play-fort')!, paint, hard, createRng(seed))
    return {
      paintLength: paint.length,
      hardLength: hard.length,
      paint: paint.merge(),
      hard: hard.merge(),
    }
  }

  it('builds the fort as finite, unit-normalled, above-ground geometry', () => {
    const fort = buildFortOnce(1)
    // One baked sub-assembly of painted steel, one footing per tower corner.
    expect(fort.paintLength).toBe(1)
    expect(fort.hardLength).toBe(12)

    const batches: readonly (readonly [string, typeof fort.paint])[] = [
      ['fort paint', fort.paint],
      ['fort footings', fort.hard],
    ]
    for (const [label, geometry] of batches) {
      const position = geometry.getAttribute('position')
      expect(position.count, label).toBeGreaterThan(0)
      expect(geometry.index, `${label} should be non-indexed after merge`).toBeNull()
      expect(Object.keys(geometry.attributes).sort()).toEqual(['color', 'normal', 'position', 'uv'])
      expectAllFinite(position.array, `${label} position`, 3)
      expectAllFinite(geometry.getAttribute('normal').array, `${label} normal`, 3)
      expectAllFinite(geometry.getAttribute('color').array, `${label} color`, 3)
      expectUnitNormals(geometry.getAttribute('normal').array, `${label} normals`, 2e-3)
      expect(lowestVertex(position.array), `${label} lowest vertex`).toBeGreaterThanOrEqual(GROUND_FLOOR)
    }

    // Built in the fort's own frame and baked into the world by one transform,
    // so the result has to land on the piece, not at the origin.
    const piece = equipmentById('play-fort')!
    const sphere = fort.paint.boundingSphere!
    expect(sphere.center.x).toBeCloseTo(piece.x, 0)
    expect(sphere.center.z).toBeCloseTo(piece.z, 0)

    // Nothing of it pokes outside the fence. Strided and raw-compared, because
    // 10092 expect() calls would dominate the runtime of this whole file for
    // no extra coverage.
    const position = fort.paint.getAttribute('position')
    for (let i = 0; i < position.count; i += 7) {
      const x = position.getX(i)
      const z = position.getZ(i)
      // Negative margin: a half metre of overhang past the fence line is the
      // fascia and the roof, not a structure in the street.
      if (!isInsidePark(x, z, -0.5)) {
        throw new Error(`fort vertex ${i} at (${x.toFixed(2)}, ${z.toFixed(2)}) is outside the park`)
      }
    }
    // And its tallest finial clears nothing it should not: the clearance audit
    // in site.ts claims 5.66 m.
    expect(highestVertex(position.array)).toBeGreaterThan(5)
    expect(highestVertex(position.array)).toBeLessThan(6.5)
  })

  it('builds the same fort twice from the same seed', () => {
    const a = buildFortOnce(5)
    const b = buildFortOnce(5)
    expectIdentical(
      a.paint.getAttribute('position').array,
      b.paint.getAttribute('position').array,
      'fort position',
    )
    expectIdentical(
      a.paint.getAttribute('color').array,
      b.paint.getAttribute('color').array,
      'fort colour',
    )
    expectIdentical(
      a.hard.getAttribute('position').array,
      b.hard.getAttribute('position').array,
      'footing position',
    )

    // And a different seed really does change the dressing, or the rng is dead
    // and every "random" shade in the park is the same shade.
    const c = buildFortOnce(6)
    const left = a.paint.getAttribute('color').array
    const right = c.paint.getAttribute('color').array
    let differs = false
    for (let i = 0; i < left.length; i++) {
      if (left[i] !== right[i]) {
        differs = true
        break
      }
    }
    expect(differs, 'two fort seeds produced identical vertex colours').toBe(true)
  })

  it('builds every shade canopy clean and above ground', () => {
    const steel = createPartList()
    const masonry = createPartList()
    for (const canopy of CANOPIES) buildCanopy(steel, masonry, canopy, createRng(11))
    expect(steel.length).toBeGreaterThan(CANOPIES.length)
    const steelGeometry = steel.merge()
    const masonryGeometry = masonry.merge()

    const batches: readonly (readonly [string, typeof steelGeometry])[] = [
      ['canopy steel', steelGeometry],
      ['canopy masonry', masonryGeometry],
    ]
    for (const [label, geometry] of batches) {
      expectAllFinite(geometry.getAttribute('position').array, `${label} position`, 3)
      expectAllFinite(geometry.getAttribute('color').array, `${label} color`, 3)
      expectUnitNormals(geometry.getAttribute('normal').array, `${label} normals`, 2e-3)
      expect(
        lowestVertex(geometry.getAttribute('position').array),
        `${label} lowest vertex`,
      ).toBeGreaterThanOrEqual(GROUND_FLOOR)
    }

    // Each roof clears the people under it and stays under the rain tree's
    // 6.97 m rim (UNDER_CANOPY_HEIGHT_LIMIT is 6.5).
    const tallest = highestVertex(masonryGeometry.getAttribute('position').array)
    expect(tallest).toBeGreaterThan(2.4)
    expect(tallest).toBeLessThan(6.5)
  })

  it('builds a palm with finite, unit-normalled geometry despite non-uniform frond scaling', () => {
    const build = (seed: number) => {
      const planting = createPartList()
      buildPalm(planting, 330, 1600, 9, 1.2, 0.8, createRng(seed))
      return planting.merge()
    }
    const a = build(3)
    const b = build(3)

    expectAllFinite(a.getAttribute('position').array, 'palm position', 3)
    expectAllFinite(a.getAttribute('color').array, 'palm color', 3)
    // The fronds are cones scaled [1, 0.34, 1]; applyMatrix4 has to renormalise
    // or every lit frond is wrong by that factor.
    expectUnitNormals(a.getAttribute('normal').array, 'palm normals', 2e-3)
    expect(lowestVertex(a.getAttribute('position').array)).toBeGreaterThanOrEqual(GROUND_FLOOR)
    expectIdentical(
      a.getAttribute('position').array,
      b.getAttribute('position').array,
      'palm position',
    )
    expectIdentical(a.getAttribute('color').array, b.getAttribute('color').array, 'palm colour')

    // The crown sits at the top of the trunk, not at its foot.
    const top = highestVertex(a.getAttribute('position').array)
    expect(top).toBeGreaterThan(8.5)
    expect(top).toBeLessThan(10.5)
  })

  it('places local points into the world with the piece yaw', () => {
    const piece = equipmentById('play-fort')!
    expect(toWorld(piece, 0, 1.5, 0)).toEqual([piece.x, 1.5, piece.z])
    const [wx, wy, wz] = toWorld(piece, 3, 0.5, 0)
    expect(wy).toBe(0.5)
    expect(Math.hypot(wx - piece.x, wz - piece.z)).toBeCloseTo(3, 9)

    // pipe() is the common primitive: a real cylinder, not an empty geometry.
    const cylinder = pipe(0.05, 2)
    expect(cylinder.getAttribute('position').count).toBeGreaterThan(0)
    expectAllFinite(cylinder.getAttribute('position').array, 'pipe position', 3)
    expectUnitNormals(cylinder.getAttribute('normal').array, 'pipe normals', 2e-3)
    cylinder.dispose()
  })
})

/* ================================================================== *
 * 10. THE PARK HAS CROSSED THE CANAL
 *
 * The client asked for the whole park to be moved as one unit onto Land 2,
 * close to the far foot of the arch bridge, keeping the same size and layout.
 * These tests MEASURE that rather than trusting it: where every placed object
 * ended up, how far the gate is from the bridge, that the move is rigid to the
 * millimetre, and — the negative control — that the park has not quietly
 * drifted back to Land 1.
 * ================================================================== */

describe('the park is on Tree Side, an L along the canal and the walkway', () => {
  /** Every placed point the park puts on the ground, in WORLD metres. */
  const placedPoints = (): { what: string; x: number; z: number }[] => {
    const out: { what: string; x: number; z: number }[] = []
    const add = (what: string, x: number, z: number) => {
      const [wx, wz] = parkToWorld(x, z)
      out.push({ what, x: wx, z: wz })
    }
    for (const piece of EQUIPMENT) add(`equipment ${piece.id}`, piece.x, piece.z)
    for (const bench of BENCHES) add(`bench ${bench.id}`, bench.x, bench.z)
    for (const canopy of CANOPIES) add(`canopy ${canopy.id}`, canopy.x, canopy.z)
    for (const [i, lamp] of LAMPS.entries()) add(`lamp ${i}`, lamp.x, lamp.z)
    for (const [i, lamp] of APPROACH_LAMPS.entries()) add(`approach lamp ${i}`, lamp.x, lamp.z)
    for (const [i, post] of FESTOON_POSTS.entries()) add(`festoon post ${i}`, post.x, post.z)
    for (const entrance of ENTRANCES) add(`entrance ${entrance.id}`, entrance.x, entrance.z)
    for (const [i, run] of PATHS.entries()) {
      add(`path ${i} from`, run.from[0], run.from[1])
      add(`path ${i} to`, run.to[0], run.to[1])
    }
    for (const [i, run] of APPROACH_PATHS.entries()) {
      add(`approach ${i} from`, run.from[0], run.from[1])
      add(`approach ${i} to`, run.to[0], run.to[1])
    }
    for (const [i, run] of hedgeRuns().entries()) {
      add(`hedge ${i} from`, run.from[0], run.from[1])
      add(`hedge ${i} to`, run.to[0], run.to[1])
    }
    for (const zone of PLAY_ZONES) add(`zone ${zone.id}`, zone.center[0], zone.center[2])
    for (const [i, line] of PARK_WALKWAYS.entries()) {
      for (const [j, p] of line.entries()) add(`walkway ${i}.${j}`, p[0], p[1])
    }
    add('gate', GATE.at[0], GATE.at[1])
    for (const [i, corner] of PARK_CORNERS.entries()) add(`corner ${i}`, corner[0], corner[1])
    return out
  }

  it('reports where the park now stands', () => {
    const points = placedPoints()
    const xs = points.map((p) => p.x)
    const zs = points.map((p) => p.z)
    const corners = PARK_CORNERS.map((c) => parkToWorld(c[0], c[1]))
    const gate = parkToWorld(GATE.at[0], GATE.at[1])
    const footWorld = parkToWorld(BRIDGE_FOOT_TREE_SIDE[0], BRIDGE_FOOT_TREE_SIDE[1])
    console.log(
      `park footprint, world metres: x ${Math.min(...xs).toFixed(1)}..${Math.max(...xs).toFixed(1)}, ` +
        `z ${Math.min(...zs).toFixed(1)}..${Math.max(...zs).toFixed(1)} over ${points.length} placed points\n` +
        `corners ${corners.map((c) => `(${c[0].toFixed(1)}, ${c[1].toFixed(1)})`).join(' ')}\n` +
        `gate at (${gate[0].toFixed(1)}, ${gate[1].toFixed(1)}), bridge foot at ` +
        `(${footWorld[0]}, ${footWorld[1]}), ` +
        `${hedgeRuns().length} planted hedge runs`,
    )
    expect(points.length).toBeGreaterThan(200)
  })

  /**
   * THE NEGATIVE CONTROL. Everything else in this block is an invariant a park
   * standing in the wrong place could still satisfy; this one cannot be
   * satisfied from Party Side at all. The channel spans a fixed band of z and
   * Tree Side is down-frame of it, so this fails on the first object if the
   * park goes back across the water, or is left straddling it.
   */
  it('has every single placed object on Tree Side, none across the canal', () => {
    const channelFar = Math.min(...CHANNEL.map((p) => p[1]))
    const channelNear = Math.max(...CHANNEL.map((p) => p[1]))
    expect(channelFar).toBeLessThan(channelNear)
    const strays = placedPoints()
      .filter((p) => p.z < channelNear)
      .map((p) => `${p.what} at (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`)
    expect(
      strays.slice(0, 10),
      `${strays.length} object(s) over or across the canal (its near bank is z = ${channelNear})`,
    ).toEqual([])
    expect(parkToWorld(PARK.west, PARK.north)[1]).toBeGreaterThan(channelNear)
  })

  it('keeps every placed object on dry land, west of the water', () => {
    // The open water's west edge beside the park, off the polygon itself.
    const parkSouth = parkToWorld(PARK.west, PARK.south)[1]
    const parkNorth = parkToWorld(PARK.west, PARK.north)[1]
    const waterEdge = Math.min(
      ...OPEN_WATER.filter((p) => p[1] >= parkNorth && p[1] <= parkSouth).map((p) => p[0]),
    )
    expect(Number.isFinite(waterEdge)).toBe(true)

    const wet: string[] = []
    const floating: string[] = []
    for (const p of placedPoints()) {
      if (p.x > waterEdge - 1) wet.push(`${p.what} at x ${p.x.toFixed(1)} (water at ${waterEdge})`)
      const surface = standingSurfaceY(p.x, p.z)
      if (surface === null) wet.push(`${p.what} at (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) has no ground`)
      else if (Math.abs(surface) > 1e-9) floating.push(`${p.what} at y ${surface}`)
    }
    expect(wet.slice(0, 10), `${wet.length} object(s) in or over the water`).toEqual([])
    // "Level the ground under it. No floating or sunk objects." The bank is flat
    // at y = 0, and every object is measured against the same surface sampler
    // the crowd and the player stand on rather than against an assumption.
    expect(floating.slice(0, 10), `${floating.length} object(s) off the ground`).toEqual([])
  })

  it('reaches the park gate within 30 m of the bridge foot', () => {
    // The foot is re-derived from the composition and the bridge's own
    // geometry, not read from the park, so this measures the two independently.
    const foot: readonly [number, number] = [
      BRIDGE[0],
      BRIDGE[1] + deckLength(DEFAULT_SPAN) / 2 + APPROACH_LENGTH,
    ]
    const published = parkToWorld(BRIDGE_FOOT_TREE_SIDE[0], BRIDGE_FOOT_TREE_SIDE[1])
    expect(published[0]).toBeCloseTo(foot[0], 9)
    expect(published[1]).toBeCloseTo(foot[1], 9)

    const main = ENTRANCES.filter((entrance) => entrance.main)
    expect(main).toHaveLength(1)
    const gate = parkToWorld(main[0].x, main[0].z)
    const walk = Math.hypot(gate[0] - foot[0], gate[1] - foot[1])
    console.log(`bridge foot to park gate: ${walk.toFixed(2)} m`)
    // "Within about 20-30 m" is the brief's ceiling. Back on the bridge's own
    // bank the gate is nearer than that; what it may not do is stand in the
    // foot's own forecourt.
    expect(walk).toBeGreaterThanOrEqual(6)
    expect(walk).toBeLessThanOrEqual(30)

    // And the gate faces the bridge: a step out through it heads back towards
    // the foot rather than along the hedge or into the park.
    const outward = main[0].into + Math.PI
    const towardsFoot = Math.atan2(foot[1] - gate[1], foot[0] - gate[0])
    let turn = Math.abs(outward - towardsFoot) % (Math.PI * 2)
    if (turn > Math.PI) turn = Math.PI * 2 - turn
    expect(turn, `gate faces ${(turn * 57.2958).toFixed(1)} degrees off the bridge`).toBeLessThan(0.6)
  })

  it('keeps the drawing and the ground one rigid frame, and the L its own size', () => {
    // The two frames are safe to work in at once: the round trip is exact.
    for (const piece of EQUIPMENT) {
      const back = layoutPoint(piece.x, piece.z)
      const there = placePoint(back[0], back[1])
      expect(there[0]).toBeCloseTo(piece.x, 9)
      expect(there[1]).toBeCloseTo(piece.z, 9)
    }

    // Every pairwise distance in the park is untouched: that is "same size".
    for (let i = 0; i < EQUIPMENT.length; i += 1) {
      for (let j = i + 1; j < EQUIPMENT.length; j += 1) {
        const a = EQUIPMENT[i]
        const b = EQUIPMENT[j]
        const la = layoutPoint(a.x, a.z)
        const lb = layoutPoint(b.x, b.z)
        expect(
          Math.hypot(a.x - b.x, a.z - b.z),
          `${a.id} to ${b.id} changed length`,
        ).toBeCloseTo(Math.hypot(la[0] - lb[0], la[1] - lb[1]), 9)
      }
    }

    // And every bearing turned by exactly the same angle: that is "as one
    // unit". A per-piece sign error in `placeYaw` survives every distance test
    // ever written and points the slides the wrong way.
    for (const piece of EQUIPMENT) {
      // A piece's local +x points along world heading -yaw (see `toWorld`), so
      // take a step along it IN THE LAYOUT FRAME, place the result, and the
      // bearing it comes out on must be the placed piece's own -yaw.
      const layoutYaw = piece.yaw + PARK_TURN
      const local = layoutPoint(piece.x, piece.z)
      const nose = placePoint(local[0] + Math.cos(-layoutYaw), local[1] + Math.sin(-layoutYaw))
      const bearing = Math.atan2(nose[1] - piece.z, nose[0] - piece.x)
      expect(Math.cos(bearing + piece.yaw), `${piece.id} yaw`).toBeCloseTo(1, 9)
    }

    // And the footprint is the L that was asked for: two arms, not a block.
    expect(parkArea()).toBeGreaterThan(1_600)
    expect(parkArea()).toBeLessThan(1_850)
    const box = (PARK.eastApprox - PARK.west) * (PARK.south - PARK.north)
    expect(parkArea() / box).toBeLessThan(0.45)
  })

  it('leaves no path cut off: every run joins the network, and the gate joins the bridge', () => {
    // Union-find over every paved run the park and its approach publish. A run
    // whose ends touch no other run is a path to nowhere, which is exactly what
    // "no paths cut off" means.
    const runs = [...PATHS, ...APPROACH_PATHS]
    const parent = runs.map((_, i) => i)
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
    const join = (a: number, b: number) => {
      const ra = find(a)
      const rb = find(b)
      if (ra !== rb) parent[ra] = rb
    }
    const touches = (a: (typeof runs)[number], b: (typeof runs)[number]): boolean => {
      const reach = (a.width + b.width) / 2
      for (const p of [a.from, a.to]) {
        if (segmentDistance(p[0], p[1], b.from[0], b.from[1], b.to[0], b.to[1]) <= reach) {
          return true
        }
      }
      for (const p of [b.from, b.to]) {
        if (segmentDistance(p[0], p[1], a.from[0], a.from[1], a.to[0], a.to[1]) <= reach) {
          return true
        }
      }
      return false
    }
    for (let i = 0; i < runs.length; i += 1) {
      for (let j = i + 1; j < runs.length; j += 1) {
        if (touches(runs[i], runs[j])) join(i, j)
      }
    }
    const islands = new Set(runs.map((_, i) => find(i)))
    const orphans = runs
      .map((run, i) => ({ run, i }))
      .filter(({ i }) => runs.filter((_, j) => j !== i && touches(runs[i], runs[j])).length === 0)
      .map(({ run }) => `(${run.from[0].toFixed(1)}, ${run.from[1].toFixed(1)})`)
    expect(orphans, `path runs joined to nothing: ${orphans.join(', ')}`).toEqual([])
    expect(islands.size, `${islands.size} disconnected paved islands`).toBe(1)

    // The approach is a continuous chain from the bridge foot to the gate.
    const foot = APPROACH_PATHS[0].from
    expect(Math.hypot(...parkToWorld(foot[0], foot[1]).map(
      (v, i) => v - parkToWorld(BRIDGE_FOOT_TREE_SIDE[0], BRIDGE_FOOT_TREE_SIDE[1])[i],
    ) as [number, number])).toBeLessThan(0.01)
    for (let i = 0; i + 1 < APPROACH_PATHS.length; i += 1) {
      expect(
        Math.hypot(
          APPROACH_PATHS[i].to[0] - APPROACH_PATHS[i + 1].from[0],
          APPROACH_PATHS[i].to[1] - APPROACH_PATHS[i + 1].from[1],
        ),
        `approach run ${i} does not meet run ${i + 1}`,
      ).toBeLessThan(1e-9)
    }
    const last = APPROACH_PATHS[APPROACH_PATHS.length - 1].to
    expect(Math.hypot(last[0] - GATE.at[0], last[1] - GATE.at[1])).toBeLessThan(1e-9)
    // One post each side: the walk is 9 m from the bridge foot, not 24.
    expect(APPROACH_LAMPS.length, 'the approach has street lamps').toBeGreaterThanOrEqual(1)
  })

  it('hedges the boundary and leaves a gap at every way in', () => {
    const runs = hedgeRuns()
    expect(runs.length).toBeGreaterThanOrEqual(8)
    const planted = runs.reduce(
      (total, run) => total + Math.hypot(run.to[0] - run.from[0], run.to[1] - run.from[1]),
      0,
    )
    let perimeter = 0
    for (let i = 0; i < PARK_CORNERS.length; i += 1) {
      const a = PARK_CORNERS[i]
      const b = PARK_CORNERS[(i + 1) % PARK_CORNERS.length]
      perimeter += Math.hypot(b[0] - a[0], b[1] - a[1])
    }
    console.log(
      `boundary: ${perimeter.toFixed(0)} m, ${planted.toFixed(0)} m planted in ${runs.length} runs, ` +
        `${(perimeter - planted).toFixed(0)} m of openings for ${ENTRANCES.length} ways in`,
    )
    /*
     * MOST OF IT IS OPEN NOW, on the owner's word: enterable from the walking
     * area "from everywhere", and no planter between a path and a slide. So
     * there is no share to hold; what is held is that a gap is always a gap
     * somebody asked for, and that hedge still stands where nobody did.
     */
    expect(planted / perimeter).toBeGreaterThan(0.05)
    expect(planted / perimeter).toBeLessThan(0.95)
    for (const run of runs) {
      for (const [x, z] of samplePolyline([run.from, run.to], 0.5).slice(1, -1)) {
        expect(
          distanceToPlayArea(x, z),
          `hedge against the play kit at (${x.toFixed(1)}, ${z.toFixed(1)})`,
        ).toBeGreaterThan(0.5)
      }
    }

    // No run crosses an entrance. This is the invariant that keeps the park
    // enterable: the renderer and `festivalSolids` both build from this list,
    // so a hedge across a gateway would be a wall you can see AND walk into.
    const blocked: string[] = []
    for (const entrance of ENTRANCES) {
      for (const run of runs) {
        const gap = segmentDistance(
          entrance.x, entrance.z, run.from[0], run.from[1], run.to[0], run.to[1],
        )
        if (gap < entrance.width / 2) blocked.push(`${entrance.id} (hedge ${gap.toFixed(2)} m away)`)
      }
    }
    expect(blocked, `hedge across: ${blocked.join(', ')}`).toEqual([])

    // And a step in through every entrance clears the hedge line entirely.
    for (const entrance of ENTRANCES) {
      const x = entrance.x + Math.cos(entrance.into) * 1.5
      const z = entrance.z + Math.sin(entrance.into) * 1.5
      expect(isInsidePark(x, z), `${entrance.id} does not lead inside`).toBe(true)
      expect(isHedgeOpening(entrance.x, entrance.z), `${entrance.id} is not an opening`).toBe(true)
    }
  })

  it('leaves nothing of the park behind on the old rectangle, spawn points included', () => {
    // The ground the park gave up when it became an L: everything of it stands
    // on the L or, for the boundary itself, on its line. The approach walk is
    // outside by design and is held to the bridge foot and the gate above.
    const left = placedPoints()
      .filter((p) => !p.what.startsWith('approach'))
      .filter((p) => {
        const [x, z] = worldToPark(p.x, p.z)
        return !isInsideOutline(x, z) && Math.abs(distanceToOutline(x, z)) > 0.05
      })
      .map((p) => `${p.what} at (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`)
    expect(left.slice(0, 10), `${left.length} park piece(s) off the L`).toEqual([])

    // The scene's spawn and the player solver's recovery anchor are both at the
    // rain tree, which was never inside the park.
    const spawn = safeSpawn(TREE_WORLD[0], TREE_WORLD[1] + 44)
    expect(standingSurfaceY(spawn[0], spawn[1])).toBe(0)
    expect(isInsidePark(...worldToPark(spawn[0], spawn[1]))).toBe(false)

    // And the play bounds reach the park, which is the one shared navigation
    // number the move had to change.
    const corners = PARK_CORNERS.map((c) => parkToWorld(c[0], c[1]))
    for (const corner of corners) {
      expect(corner[0], 'park corner west of the play bounds').toBeGreaterThan(PLAY_BOUNDS.minX)
      expect(corner[0], 'park corner east of the play bounds').toBeLessThan(PLAY_BOUNDS.maxX)
      expect(corner[1], 'park corner beyond the play bounds').toBeGreaterThan(PLAY_BOUNDS.minZ)
      expect(corner[1]).toBeLessThan(PLAY_BOUNDS.maxZ)
    }
    expect(PLAY_BOUNDS.minZ).toBeGreaterThanOrEqual(LAND_SQUARE.minZ)
  })

  /**
   * The park's LOD cut-offs compare the CAMERA's position against
   * `PARK_CENTRE`, and the camera is not inside the group that carries the
   * Veli cluster onto the site. `parkToWorld` is the conversion both renderers
   * now apply before that comparison; without it the distance came out as a
   * constant ~1.7 km from anywhere, past both the 650 m detail range and the
   * 320 m animation range, so the festoon bulbs never drew and the swings
   * never moved — including while standing in the park.
   *
   * This pins the conversion, not the ranges: a visitor at the gate is a few
   * dozen metres from the centre, and nothing but a frame mix-up can make that
   * a kilometre.
   */
  it('measures its own LOD distances in the frame the camera is in', () => {
    const centre = parkToWorld(PARK_CENTRE[0], PARK_CENTRE[2])
    const gate = parkToWorld(GATE.at[0], GATE.at[1])
    const fromGate = Math.hypot(gate[0] - centre[0], gate[1] - centre[1])
    const fromSpawn = Math.hypot(
      TREE_WORLD[0] - centre[0],
      TREE_WORLD[1] + 44 - centre[1],
    )
    console.log(
      `park centre to the gate: ${fromGate.toFixed(1)} m; to the scene spawn: ${fromSpawn.toFixed(1)} m`,
    )
    expect(fromGate).toBeLessThan(PARK_RADIUS)
    // The spawn is a walk away, but not 1.7 km.
    expect(fromSpawn).toBeLessThan(400)
  })
})
