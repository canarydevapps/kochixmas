/**
 * THE SOIL ISLAND IN THE CANAL — the invariants, checked in code.
 *
 * Every claim the island module makes about the world is re-derived here from
 * the modules that own the facts, not from a number copied out of a comment.
 * The whole point is that a later simplification cannot pass quietly:
 *
 *   - shrink the island back toward a disc and `is not a circle` fails, and
 *     the NEGATIVE CONTROL in the same block proves that test can actually
 *     reject a circle rather than passing on anything;
 *   - narrow the boat lane back to 9 m and `boats still pass` fails with the
 *     measured clearance in the message;
 *   - cut the island out of the water polygon and `nobody can walk onto it`
 *     fails, because that cut is the only thing making it unwalkable;
 *   - re-derive the mound height anywhere but `islandHeightAt` and
 *     `nothing floats or sinks` fails at the vertex that disagrees.
 *
 * NO BROWSER AND NO DEV SERVER. The geometry is built and measured in plain
 * Node; the boats are simulated, not watched.
 */

import { describe, expect, it } from 'vitest'

import {
  BOAT_LANES,
  BRIDGE,
  CHANNEL,
  CHANNEL_CENTRE_Z,
  CHANNEL_HALF_WIDTH,
  CHANNEL_LANE_CLEARANCE,
  CHANNEL_LANE_HALF_WIDTH,
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
  CHANNEL_WIDTH,
  CRUISE_LANE,
  ISLAND_ACROSS,
  ISLAND_CENTRE,
  ISLAND_BAY,
  ISLAND_BAY_CORNERS,
  ISLAND_SETBACK,
  ISLAND_X,
  CANAL_RECT,
  ISLAND_REACH_ACROSS,
  JETTY,
  LANE_HALF_WIDTH,
  OPEN_WATER,
  WIDEST_CHANNEL_BEAM,
} from '../../src/world/marine/composition'
import { cellAt } from '../../src/world/map/grid'
import {
  EFFIGY_GROUND_Y,
  EFFIGY_STANCE,
  FLOODLIGHT_SITES,
  ISLAND_BUILD_RADIUS,
  ISLAND_CROWN_Y,
  ISLAND_EXTENT,
  ISLAND_OUTLINE,
  ISLAND_PLAN,
  ISLAND_RADII,
  ISLAND_RADIUS_RANGE,
  ISLAND_REPORT,
  LAMP_RING,
  MOUND_RISE,
  OUTLINE_BEARINGS,
  SHORE_MARGIN,
  SKIRT_DROP,
  SKIRT_RUN,
  UNIT_AMPLITUDE_SUM,
  WATER_Y,
  buildIslandScatter,
  buildIslandShoreline,
  buildIslandSoil,
  distanceToIslandShore,
  islandGeometryReport,
  islandHeightAt,
  islandRadiusAt,
  onIsland,
  outlineBearing,
} from '../../src/world/marine/island'
import { WATER_Y as JETTY_WATER_Y } from '../../src/world/marine/jetty/jettySite'
import { LAUNCHES } from '../../src/world/marine/boats/craft'
import {
  defaultWaterHeight,
  hullCorners,
  planFleet,
  stepFleet,
} from '../../src/world/marine/boats/sailing'
import { CLUB_SITES, PAPPANJI_SITE, siteWorldPosition } from '../../src/world/stage/site'
import { FIREWORK_BARGES } from '../../src/world/sky/show'
import { createGroundSample, getPlayerNav, inWater } from '../../src/world/navigation'

type Pt = readonly [number, number]

function inPolygon(x: number, z: number, polygon: readonly Pt[]): boolean {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i]
    const [xj, zj] = polygon[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

const wet = (x: number, z: number) =>
  inPolygon(x, z, OPEN_WATER as readonly Pt[]) || inPolygon(x, z, CHANNEL as readonly Pt[])

/* ------------------------------------------------------- the canal ------ */

describe('the canal, measured before anything was built in it', () => {
  it('is 26.0 m wide, bank to bank, centred under the bridge', () => {
    // Measured off the canal's own rectangle: `CHANNEL` also carries the
    // Pappanji's bay, whose back is not the canal's bank.
    expect(CHANNEL_NORTH_BANK_Z).toBe(Math.min(...CANAL_RECT.map((p) => p[1])))
    expect(CHANNEL_SOUTH_BANK_Z).toBe(Math.max(...CANAL_RECT.map((p) => p[1])))
    expect(CHANNEL_SOUTH_BANK_Z).toBe(Math.max(...CHANNEL.map((p) => p[1])))
    // The bay is the ONLY thing north of the bank in the water polygon.
    for (const p of CHANNEL) {
      if (p[1] < CHANNEL_NORTH_BANK_Z) expect(ISLAND_BAY).toContain(p)
    }
    expect(CHANNEL_WIDTH).toBeCloseTo(26, 6)
    expect(CHANNEL_HALF_WIDTH).toBeCloseTo(13, 6)
    expect(CHANNEL_CENTRE_Z).toBeCloseTo(BRIDGE[1], 6)
    console.log(
      `canal: z ${CHANNEL_NORTH_BANK_Z} .. ${CHANNEL_SOUTH_BANK_Z}, ` +
        `${CHANNEL_WIDTH.toFixed(2)} m wide, centreline z = ${CHANNEL_CENTRE_Z}`,
    )
  })

  it('reports the island at half the canal width across, as asked', () => {
    expect(ISLAND_ACROSS).toBeCloseTo(CHANNEL_WIDTH / 2, 9)
    // And the DRAWN polygon really is that wide, not just the parameter.
    expect(ISLAND_EXTENT.across).toBeCloseTo(CHANNEL_WIDTH / 2, 6)
    expect(ISLAND_REPORT.fractionOfCanalWidth).toBeCloseTo(0.5, 6)
    console.log(
      `island: ${ISLAND_EXTENT.across.toFixed(2)} m across the canal ` +
        `(${(ISLAND_REPORT.fractionOfCanalWidth * 100).toFixed(1)}% of its width), ` +
        `${ISLAND_EXTENT.along.toFixed(2)} m along it; ` +
        `area ${ISLAND_PLAN.area.toFixed(1)} m2, waterline ${ISLAND_PLAN.perimeter.toFixed(1)} m`,
    )
    console.log(
      `open water: ${ISLAND_REPORT.openWaterNorth.toFixed(2)} m to the back of the bay, ` +
        `${ISLAND_REPORT.openWaterSouth.toFixed(2)} m to the Tree Side wall, ` +
        `${ISLAND_REPORT.shoreClearance.toFixed(2)} m to the nearest shore anywhere`,
    )
  })

  it('leaves open water all the way round the island', () => {
    // MOVED BACK 2026-12-24 into its own bay cut into Party Side, then 12.5 m
    // further back with the bay deepened: at least 7 m of open water between
    // the waterline and ANY shore, measured vertex to segment all the way
    // round. MOVED TO GRID E7 (2026-12-24): the island now sits just inside
    // the mouth of a shallower bay, so the open water in front of it is the
    // whole canal, 26.5 m to the Tree Side wall.
    expect(ISLAND_REPORT.shoreClearance).toBeGreaterThan(7)
    expect(ISLAND_REPORT.openWaterNorth).toBeGreaterThan(7)
    expect(ISLAND_REPORT.openWaterSouth).toBeGreaterThan(25)
    // Sampled too, not just measured: a 7 m ring round the waterline is wet.
    for (let i = 0; i < 72; i += 1) {
      const t = (i / 72) * Math.PI * 2
      const r = islandRadiusAt(t) + 7
      const x = ISLAND_CENTRE[0] + Math.cos(t) * r
      const z = ISLAND_CENTRE[1] + Math.sin(t) * r
      expect(wet(x, z), `7 m out at bearing ${i * 5} deg is dry`).toBe(true)
    }
    // Along the canal there is 200 m+ of water either way; this is the check
    // that the island has not grown into the bridge or out of the channel.
    for (const p of ISLAND_OUTLINE) {
      expect(wet(p[0], p[1]), `waterline point ${JSON.stringify(p)} is not over water`).toBe(true)
    }
  })
})

/* ------------------------------------------------------- the seat ------- */

describe('where the island sits', () => {
  it('stands in grid E7, 33 m back from the Tree Side wall, in its bay, with the effigy on its crown', () => {
    // From the aerial map, "move pappanji to E7": E7 is x -80..-60,
    // z -180..-160. Mid-column, and as far north in the cell as it goes.
    expect(ISLAND_X).toBe(-70)
    expect(ISLAND_SETBACK).toBe(33)
    expect(ISLAND_CENTRE[0]).toBeCloseTo(-70, 9)
    expect(ISLAND_CENTRE[1]).toBeCloseTo(-178, 9)
    expect(cellAt(ISLAND_CENTRE[0], ISLAND_CENTRE[1])?.label).toBe('E7')
    expect(CHANNEL_NORTH_BANK_Z - ISLAND_CENTRE[1]).toBeCloseTo(7, 9)
    // The whole island is inside the bay, north of the canal's bank line.
    expect(ISLAND_EXTENT.maxZ).toBeLessThan(CHANNEL_NORTH_BANK_Z)
    expect(ISLAND_EXTENT.minX).toBeGreaterThan(Math.min(...ISLAND_BAY.map((p) => p[0])))
    expect(ISLAND_EXTENT.maxX).toBeLessThan(Math.max(...ISLAND_BAY.map((p) => p[0])))
    // The effigy stands on the crown: its site IS the island's centre.
    const effigyWorld = siteWorldPosition(PAPPANJI_SITE)
    expect(effigyWorld[0]).toBeCloseTo(ISLAND_CENTRE[0], 6)
    expect(effigyWorld[1]).toBeCloseTo(ISLAND_CENTRE[1], 6)
    // 33 m from the Tree Side wall to his feet; it was 11, 17.5, 42.5 and 55 m.
    expect(CHANNEL_SOUTH_BANK_Z - effigyWorld[1]).toBeCloseTo(33, 6)
    expect(cellAt(effigyWorld[0], effigyWorld[1])?.label).toBe('E7')
    expect(onIsland(effigyWorld[0], effigyWorld[1])).toBe(true)
    const there = islandHeightAt(effigyWorld[0], effigyWorld[1])
    expect(there).not.toBeNull()
    console.log(
      `effigy site (${effigyWorld[0]}, ${effigyWorld[1]}): soil at y = ${there!.toFixed(4)}; ` +
        `crown at (${EFFIGY_STANCE[0]}, ${EFFIGY_STANCE[1]}): y = ${EFFIGY_GROUND_Y.toFixed(4)}`,
    )
  })

  it('keeps boats room at the bridge and at the pier', () => {
    // The bridge deck crosses at x = 46. Nothing of the island may be near it.
    const toBridge = BRIDGE[0] - ISLAND_EXTENT.maxX
    expect(toBridge).toBeGreaterThan(40)
    // The pier, from `composition.JETTY`'s own centreline rather than from a
    // number read off it -- it has already been re-seated once during this
    // change, from the middle of the promenade to the bridge end.
    let nearestToJetty = Infinity
    for (const p of ISLAND_OUTLINE) {
      for (const q of JETTY) {
        nearestToJetty = Math.min(nearestToJetty, Math.hypot(p[0] - q[0], p[1] - q[1]))
      }
    }
    expect(nearestToJetty).toBeGreaterThan(40)
    console.log(
      `clearances: ${toBridge.toFixed(2)} m from the bridge deck, ` +
        `${nearestToJetty.toFixed(2)} m from the pier centreline`,
    )
  })
})

/* ------------------------------------------------------- the shape ------ */

/** The shape measurements, for the island and for the circle it must not be. */
function shapeMetrics(radii: readonly number[]) {
  const n = radii.length
  const mean = radii.reduce((a, b) => a + b, 0) / n
  const sd = Math.sqrt(radii.reduce((s, r) => s + (r - mean) ** 2, 0) / n)
  let bumps = 0
  let bays = 0
  for (let i = 0; i < n; i += 1) {
    const a = radii[(i - 1 + n) % n]
    const b = radii[i]
    const c = radii[(i + 1) % n]
    if (b > a && b > c) bumps += 1
    if (b < a && b < c) bays += 1
  }
  const points = radii.map((r, i) => {
    const bearing = outlineBearing(i)
    return [r * Math.cos(bearing), r * Math.sin(bearing)] as Pt
  })
  let reflex = 0
  for (let i = 0; i < n; i += 1) {
    const a = points[(i - 1 + n) % n]
    const b = points[i]
    const c = points[(i + 1) % n]
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
    if (cross < 0) reflex += 1
  }
  return {
    mean,
    sd,
    roughness: sd / mean,
    ratio: Math.max(...radii) / Math.min(...radii),
    bumps,
    bays,
    reflex,
  }
}

describe('the island is a mud bank and not a circle', () => {
  const metrics = shapeMetrics(ISLAND_RADII)

  it('has a radius that varies, bumps, bays and real concavity', () => {
    expect(metrics.ratio).toBeGreaterThan(1.3)
    expect(metrics.roughness).toBeGreaterThan(0.08)
    expect(metrics.bumps).toBeGreaterThanOrEqual(3)
    expect(metrics.bays).toBeGreaterThanOrEqual(3)
    // A convex blob has no reflex vertices at all. Bays are concave or they
    // are not bays.
    expect(metrics.reflex).toBeGreaterThanOrEqual(5)
    console.log(
      `outline: radius ${ISLAND_RADIUS_RANGE.min.toFixed(2)}..${ISLAND_RADIUS_RANGE.max.toFixed(2)} m ` +
        `(ratio ${metrics.ratio.toFixed(2)}), roughness ${metrics.roughness.toFixed(3)}, ` +
        `${metrics.bumps} bumps, ${metrics.bays} bays, ${metrics.reflex}/${OUTLINE_BEARINGS} reflex vertices`,
    )
  })

  it('is WIDER ON ONE SIDE, measurably', () => {
    const offset = Math.hypot(
      ISLAND_PLAN.centroid[0] - ISLAND_CENTRE[0],
      ISLAND_PLAN.centroid[1] - ISLAND_CENTRE[1],
    )
    // A symmetric bank puts its area centroid on its centre. This one does not.
    expect(offset).toBeGreaterThan(0.5)
    // And the lopsidedness is ALONG the canal, not across it: a metre of bulge
    // east or west is free, a metre north or south comes out of the boat lane.
    expect(Math.abs(ISLAND_PLAN.centroid[1] - ISLAND_CENTRE[1])).toBeLessThan(0.1)
    expect(ISLAND_EXTENT.along - ISLAND_EXTENT.across).toBeGreaterThan(1)
    console.log(
      `lopsided: area centroid ${offset.toFixed(2)} m from the nominal centre, ` +
        `${(ISLAND_PLAN.centroid[0] - ISLAND_CENTRE[0]).toFixed(2)} m along the canal`,
    )
  })

  it('stays star-shaped: the harmonics cannot pinch it to a point', () => {
    expect(UNIT_AMPLITUDE_SUM).toBeLessThan(1)
    for (const r of ISLAND_RADII) expect(r).toBeGreaterThan(0)
  })

  /*
   * THE NEGATIVE CONTROL.
   *
   * Every check above is run again on a PERFECT CIRCLE of the same mean radius.
   * If any of them passes on the circle it is not testing what it says it is,
   * and a later "simplify the island to a disc" would sail through. This is the
   * test that makes the three above worth having.
   */
  it('rejects a perfect circle, and rejects an absent island', () => {
    const circle = ISLAND_RADII.map(() => metrics.mean)
    const flat = shapeMetrics(circle)
    expect(flat.ratio).toBeLessThan(1.3)
    expect(flat.roughness).toBeLessThan(0.08)
    expect(flat.bumps).toBeLessThan(3)
    expect(flat.bays).toBeLessThan(3)
    expect(flat.reflex).toBe(0)

    // ...and an island that has quietly vanished. An empty outline must not
    // read as "fine": every downstream check walks `ISLAND_OUTLINE`, and a
    // zero-length one would make all of them vacuously true.
    expect(ISLAND_OUTLINE.length).toBe(OUTLINE_BEARINGS)
    expect(ISLAND_OUTLINE.length).toBeGreaterThanOrEqual(24)
    expect(ISLAND_PLAN.area).toBeGreaterThan(100)
  })
})

/* ------------------------------------------------- ground and waterline -- */

describe('the ground: nothing floats, nothing sinks', () => {
  it('agrees with the rest of the world about where the water is', () => {
    // The pier derives its own waterline from `SEA_WALL_DROP` as well, so this
    // is two modules agreeing rather than one asserting its own arithmetic.
    expect(WATER_Y).toBeCloseTo(JETTY_WATER_Y, 9)
    expect(WATER_Y).toBeCloseTo(-2.4, 9)
  })

  it('rises 1 to 1.5 m above the water at the centre, as the brief asks', () => {
    expect(MOUND_RISE).toBeGreaterThanOrEqual(1)
    expect(MOUND_RISE).toBeLessThanOrEqual(1.5)
    expect(ISLAND_CROWN_Y - WATER_Y).toBeCloseTo(MOUND_RISE, 9)
    expect(EFFIGY_GROUND_Y - WATER_Y).toBeGreaterThan(1)
    expect(EFFIGY_GROUND_Y - WATER_Y).toBeLessThan(1.5)
    console.log(
      `mound: water y = ${WATER_Y}, nominal crown y = ${ISLAND_CROWN_Y.toFixed(3)}, ` +
        `soil at the crown y = ${EFFIGY_GROUND_Y.toFixed(4)} ` +
        `(${(EFFIGY_GROUND_Y - WATER_Y).toFixed(3)} m above water)`,
    )
  })

  it('meets the water EXACTLY at the published waterline', () => {
    for (let i = 0; i < ISLAND_OUTLINE.length; i += 1) {
      const [x, z] = ISLAND_OUTLINE[i]
      const y = islandHeightAt(x, z)
      expect(y).not.toBeNull()
      // Not "close to": the mound profile and the relief fade are both written
      // to be exactly zero here, and a shore ring a centimetre off the water
      // is a visible seam all the way round the island.
      expect(Math.abs(y! - WATER_Y), `shore at bearing ${i} is ${y} not ${WATER_Y}`)
        .toBeLessThan(1e-9)
      expect(Math.abs(distanceToIslandShore(x, z))).toBeLessThan(1e-9)
    }
  })

  it('has a soft sloping shore and no vertical wall anywhere', () => {
    // The profile leaves the water at 2 * MOUND_RISE / radius by construction.
    let steepest = 0
    for (let i = 0; i < OUTLINE_BEARINGS; i += 1) {
      const bearing = outlineBearing(i)
      const r = islandRadiusAt(bearing)
      // Sample the real height field along the bearing rather than trusting
      // the formula: the relief is in there too.
      for (let s = 0.02; s < 1; s += 0.02) {
        const d0 = r * s
        const d1 = r * (s + 0.02)
        const p0 = islandHeightAt(
          ISLAND_CENTRE[0] + Math.cos(bearing) * d0,
          ISLAND_CENTRE[1] + Math.sin(bearing) * d0,
        )
        const p1 = islandHeightAt(
          ISLAND_CENTRE[0] + Math.cos(bearing) * d1,
          ISLAND_CENTRE[1] + Math.sin(bearing) * d1,
        )
        if (p0 === null || p1 === null) continue
        steepest = Math.max(steepest, Math.abs(p1 - p0) / (d1 - d0))
      }
    }
    // 0.6 is 31 degrees. A sea wall is vertical; this is a bank you could
    // walk up if you were allowed to.
    expect(steepest).toBeLessThan(0.6)
    console.log(`steepest soil slope: ${steepest.toFixed(3)} (${(Math.atan(steepest) * 180 / Math.PI).toFixed(1)} degrees)`)
  })

  it('blends under the water instead of ending in a cut edge', () => {
    for (let i = 0; i < OUTLINE_BEARINGS; i += 4) {
      const bearing = outlineBearing(i)
      const r = islandRadiusAt(bearing)
      const toe = r + SKIRT_RUN
      const at = (d: number) =>
        islandHeightAt(
          ISLAND_CENTRE[0] + Math.cos(bearing) * d,
          ISLAND_CENTRE[1] + Math.sin(bearing) * d,
        )
      expect(at(r + SKIRT_RUN * 0.5)).toBeLessThan(WATER_Y)
      expect(at(toe * 0.999 + r * 0.001)).toBeGreaterThanOrEqual(WATER_Y - SKIRT_DROP - 1e-9)
      // ...and past the toe it is open canal, not more island.
      expect(at(toe + 0.5)).toBeNull()
    }
  })

  it('draws the surface it publishes: every soil vertex is islandHeightAt', () => {
    const soil = buildIslandSoil()
    const position = soil.getAttribute('position')
    const floor = WATER_Y - SKIRT_DROP
    let worst = 0
    for (let i = 0; i < position.count; i += 1) {
      const x = position.getX(i)
      const y = position.getY(i)
      const z = position.getZ(i)
      expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true)
      // `?? floor` is the skirt toe, where the height field's own boundary and
      // the float32 round-trip of the vertex disagree in the last bit. The
      // builder's fallback is the same value the field returns there, so the
      // comparison is still exact to within the rounding.
      const expected = islandHeightAt(x, z) ?? floor
      worst = Math.max(worst, Math.abs(y - expected))
    }
    // 1 mm. The only error here is float32 storage of the position the height
    // was computed from; anything larger means the builder has started
    // computing heights of its own, which is the bug this check exists for.
    expect(worst).toBeLessThan(1e-3)
    console.log(`soil mesh vs height field: worst disagreement ${(worst * 1000).toFixed(4)} mm`)
    soil.dispose()
  })

  it('puts every scattered stone, tuft, shrub and log on the bank', () => {
    const scatter = buildIslandScatter()
    const position = scatter.getAttribute('position')
    expect(position.count).toBeGreaterThan(0)
    let off = 0
    for (let i = 0; i < position.count; i += 1) {
      const x = position.getX(i)
      const z = position.getZ(i)
      expect(Number.isFinite(x) && Number.isFinite(position.getY(i)) && Number.isFinite(z)).toBe(true)
      // A blade of grass may overhang the waterline by a few centimetres; a
      // shrub in the canal may not.
      if (distanceToIslandShore(x, z) > 0.25) off += 1
    }
    expect(off).toBe(0)
    scatter.dispose()
  })
})

/* ------------------------------------------------------ what stands here - */

describe('what may stand on the bank', () => {
  it('publishes a buildable disc that is inside the narrowest bay', () => {
    expect(ISLAND_BUILD_RADIUS).toBeCloseTo(ISLAND_RADIUS_RANGE.min - SHORE_MARGIN, 9)
    expect(ISLAND_BUILD_RADIUS).toBeGreaterThan(3)
    // Every bearing must clear it, not just the average one.
    for (let i = 0; i < OUTLINE_BEARINGS; i += 1) {
      expect(ISLAND_RADII[i] - ISLAND_BUILD_RADIUS).toBeGreaterThanOrEqual(SHORE_MARGIN - 1e-9)
    }
    console.log(
      `buildable: ${ISLAND_BUILD_RADIUS.toFixed(2)} m radius ` +
        `(${(ISLAND_BUILD_RADIUS * 2).toFixed(2)} m across) with a ${SHORE_MARGIN} m bare shore`,
    )
  })

  it('stands the four floodlights on soil, not in the canal', () => {
    expect(FLOODLIGHT_SITES).toHaveLength(4)
    for (const light of FLOODLIGHT_SITES) {
      expect(onIsland(light.x, light.z)).toBe(true)
      expect(light.y).toBeCloseTo(islandHeightAt(light.x, light.z)!, 9)
      expect(light.y).toBeGreaterThan(WATER_Y)
      // Out on the bare shore, clear of whatever base the figure ends up with.
      expect(Math.hypot(light.x - ISLAND_CENTRE[0], light.z - ISLAND_CENTRE[1]))
        .toBeGreaterThan(LAMP_RING.radius)
      expect(-distanceToIslandShore(light.x, light.z)).toBeGreaterThan(SHORE_MARGIN - 1e-6)
    }
    console.log(
      'floodlights: ' +
        FLOODLIGHT_SITES.map((l) => `(${l.x.toFixed(2)}, ${l.y.toFixed(2)}, ${l.z.toFixed(2)})`).join(' '),
    )
  })

  it('rings the base with lamps inside the buildable disc', () => {
    expect(LAMP_RING.radius).toBeLessThan(ISLAND_BUILD_RADIUS)
    expect(LAMP_RING.count).toBeGreaterThan(6)
    for (let i = 0; i < LAMP_RING.count; i += 1) {
      const bearing = (i / LAMP_RING.count) * Math.PI * 2
      const x = ISLAND_CENTRE[0] + Math.cos(bearing) * LAMP_RING.radius
      const z = ISLAND_CENTRE[1] + Math.sin(bearing) * LAMP_RING.radius
      expect(onIsland(x, z)).toBe(true)
      expect(islandHeightAt(x, z)).not.toBeNull()
    }
  })
})

/* ------------------------------------------------------------- boats ---- */

describe('boats keep clear of the island', () => {
  /*
   * The island used to sit INSIDE lane 0's racetrack, boats passing it on both
   * sides. Moved back against the north bank (2026-12-24) there is no water
   * left there for the north leg, so lane 0 now TURNS SHORT of it, east of the
   * island: its drawn west end is east of the waterline by more than the
   * racetrack reaches past an end.
   */
  it('turns lane 0 short of the island, with water to spare', () => {
    const west = BOAT_LANES[0][0][0]
    const turnReach = west - CHANNEL_LANE_HALF_WIDTH
    expect(BOAT_LANES[0].every((p) => p[0] >= west)).toBe(true)
    expect(turnReach - ISLAND_EXTENT.maxX).toBeGreaterThan(SKIRT_RUN + 8)
    console.log(
      `lane 0 turns at x = ${west}, sweeping to x = ${turnReach.toFixed(2)}; ` +
        `island waterline at x = ${ISLAND_EXTENT.maxX.toFixed(2)}`,
    )
  })

  it('runs lane 0 at the width the layout publishes, with nothing silently narrowed', () => {
    expect(LANE_HALF_WIDTH[0]).toBeCloseTo(CHANNEL_LANE_HALF_WIDTH, 12)
    // The lane runs midway between the island's edge and the bank, which is
    // what makes the two clearances equal.
    expect(CHANNEL_LANE_HALF_WIDTH).toBeCloseTo(
      (CHANNEL_HALF_WIDTH + ISLAND_REACH_ACROSS) / 2,
      12,
    )
    expect(CHANNEL_LANE_CLEARANCE).toBeCloseTo(
      CHANNEL_HALF_WIDTH - CHANNEL_LANE_HALF_WIDTH - WIDEST_CHANNEL_BEAM / 2,
      12,
    )
    expect(CHANNEL_LANE_CLEARANCE).toBeGreaterThan(1.5)

    /*
     * AND THE FLEET REALLY RUNS AT THAT WIDTH. `resolveLanes` silently NARROWS
     * a lane that passes too close to another -- lane 1 is already cut from its
     * requested 13 m to 9.93 m by exactly that rule -- and a lane 0 narrowed
     * behind the layout's back is a clearance you think you have and do not.
     * So the check is not "is 9.78 under some ceiling I computed" but "did the
     * planner hand back the number this file published".
     */
    const planned = planFleet({
      routes: BOAT_LANES,
      laneHalfWidth: LANE_HALF_WIDTH,
      routeClearance: BOAT_LANES.map((_, i) => (i === 0 ? 1.97 : Infinity)),
      launches: 14,
      cruiseLane: CRUISE_LANE,
      seed: 20261231,
    })
    expect(planned.fleet.laneHalfWidth[0]).toBeCloseTo(CHANNEL_LANE_HALF_WIDTH, 12)
    console.log(
      `lane 0: requested ${CHANNEL_LANE_HALF_WIDTH.toFixed(4)} m, ` +
        `planner runs ${planned.fleet.laneHalfWidth[0].toFixed(4)} m; ` +
        `clearance ${CHANNEL_LANE_CLEARANCE.toFixed(3)} m to each bank; ` +
        `widest channel beam ${WIDEST_CHANNEL_BEAM} m`,
    )
  })

  it('keeps every hull wet, off the island, and clear of both banks', () => {
    const built = planFleet({
      routes: BOAT_LANES,
      laneHalfWidth: LANE_HALF_WIDTH,
      routeClearance: BOAT_LANES.map((_, i) => (i === 0 ? 1.97 : Infinity)),
      launches: 14,
      cruiseLane: CRUISE_LANE,
      seed: 20261231,
    })
    /*
     * Nothing may be dropped or narrowed by adding the island. `planFleet`
     * reports both as prose in `notes`, which is the only place it reports
     * them -- so the check reads the prose. Lane 1 is narrowed by a rule that
     * predates this island (it passes too close to lane 0 for a 26 m hull), so
     * the assertion is specifically that LANE 0 is not touched, rather than
     * that nothing anywhere is.
     */
    for (const note of built.notes) {
      expect(note, `the fleet dropped a lane: ${note}`).not.toMatch(/DROPPED/)
    }
    /*
     * And lane 0 runs at the width the layout published. The prose note about
     * lanes 0 and 1 being "narrowed" is about LANE 1 -- it asks for 13 m and
     * gets 9.9, by a rule that predates this island -- so reading the note is
     * not the check. The resolved number is.
     */
    expect(built.fleet.laneHalfWidth[0]).toBeCloseTo(CHANNEL_LANE_HALF_WIDTH, 12)

    const fleet = built.fleet
    const corners: number[] = []
    let dry = 0
    let aground = 0
    let inSkirt = 0
    let nearestIsland = Infinity
    let northBank = Infinity
    let southBank = Infinity
    let turnBank = Infinity
    let westmost = Infinity
    const turnX = BOAT_LANES[0][0][0]

    // Eight simulated minutes at the renderer's own step. `verify-fleet.mjs`
    // runs twenty-one; this is the tripwire that is quick enough to run on a
    // save, and it is long enough for every launch to transit the island.
    for (let i = 0; i < 8 * 60 * 60; i += 1) {
      stepFleet(fleet, 1 / 60, defaultWaterHeight)
      if (i % 6 !== 0) continue
      for (const boat of fleet.boats) {
        hullCorners(boat, corners)
        for (let k = 0; k < 4; k += 1) {
          const x = corners[k * 2]
          const z = corners[k * 2 + 1]
          if (!wet(x, z)) dry += 1
          if (onIsland(x, z)) aground += 1
          const toShore = distanceToIslandShore(x, z)
          if (toShore < SKIRT_RUN) inSkirt += 1
          if (toShore < nearestIsland) nearestIsland = toShore
          /*
           * Bank and island clearances are measured on LANE 0 ONLY, and only
           * inside the canal's straight reach. The first version of this check
           * measured every boat and reported a clearance of -124 m: the jetty
           * loop runs at z = -81, which is 64 m up-frame of the canal's south
           * bank and nowhere near it. Past the canal's mouth lane 0 itself
           * legitimately leaves the 26 m channel too.
           */
          if (boat.lane !== 0) continue
          if (z < CHANNEL_NORTH_BANK_Z || z > CHANNEL_SOUTH_BANK_Z) continue
          westmost = Math.min(westmost, x)
          const bank = Math.min(z - CHANNEL_NORTH_BANK_Z, CHANNEL_SOUTH_BANK_Z - z)
          if (x < turnX + 2 * CHANNEL_LANE_HALF_WIDTH) {
            // The west turn, and the straight it swings out onto: a launch
            // runs wide through a hairpin as a real one does, and settles back
            // onto its leg within about one turn diameter of the end.
            turnBank = Math.min(turnBank, bank)
          } else if (x < 150) {
            if (z < CHANNEL_CENTRE_Z) northBank = Math.min(northBank, bank)
            else southBank = Math.min(southBank, bank)
          }
        }
      }
    }

    expect(dry).toBe(0)
    expect(aground).toBe(0)
    // Not even the submerged skirt is touched: a launch drawing half a metre
    // meets it 0.6 m out from the waterline, and nothing gets that close.
    expect(inSkirt).toBe(0)
    // Lane 0 turns short of the island now, so nothing comes anywhere near it.
    expect(nearestIsland).toBeGreaterThan(8)
    expect(westmost - ISLAND_EXTENT.maxX).toBeGreaterThan(8)
    expect(northBank).toBeGreaterThan(1.5)
    expect(southBank).toBeGreaterThan(1.5)
    // And the turn itself stays a metre off both banks.
    expect(Number.isFinite(turnBank)).toBe(true)
    expect(turnBank).toBeGreaterThan(1)

    console.log(
      `8 simulated minutes, ${fleet.boats.length} craft: 0 dry, 0 aground, 0 in the skirt.\n` +
        `  nearest hull corner to the waterline: ${nearestIsland.toFixed(3)} m\n` +
        `  westmost lane-0 hull corner: x = ${westmost.toFixed(2)} (island waterline x = ${ISLAND_EXTENT.maxX.toFixed(2)})\n` +
        `  hull to bank, north: ${northBank.toFixed(3)} m; south: ${southBank.toFixed(3)} m; in the turn: ${turnBank.toFixed(3)} m\n` +
        `  widest hull: ${Math.max(...LAUNCHES.map((c) => c.beam))} m beam, ` +
        `${Math.max(...LAUNCHES.map((c) => c.length))} m long`,
    )
  })

  it('still runs a lane through the channel at all', () => {
    // The negative control for the two above: if the island had closed the
    // canal by making the fleet drop lane 0, every "nothing is aground" check
    // would pass with no boats in the canal to be aground.
    const through = BOAT_LANES.filter((lane) =>
      lane.some((p) => inPolygon(p[0], p[1], CHANNEL as readonly Pt[])),
    )
    expect(through.length).toBeGreaterThan(0)
    const built = planFleet({
      routes: BOAT_LANES,
      laneHalfWidth: LANE_HALF_WIDTH,
      routeClearance: BOAT_LANES.map((_, i) => (i === 0 ? 1.97 : Infinity)),
      launches: 14,
      cruiseLane: CRUISE_LANE,
      seed: 20261231,
    })
    expect(built.fleet.boats.filter((b) => b.lane === 0).length).toBeGreaterThan(0)
  })
})

/* ------------------------------------------------------- walkability ---- */

describe('nobody can walk onto the island', () => {
  const nav = getPlayerNav()
  const sample = createGroundSample()

  it('is unwalkable at every point on the bank', () => {
    let tested = 0
    for (let x = ISLAND_EXTENT.minX - 1; x <= ISLAND_EXTENT.maxX + 1; x += 0.4) {
      for (let z = ISLAND_EXTENT.minZ - 1; z <= ISLAND_EXTENT.maxZ + 1; z += 0.4) {
        if (!onIsland(x, z)) continue
        tested += 1
        // Two independent reasons, both of which must hold: the point is over
        // a published water ring, and the navigation refuses to stand a body
        // there. The island is deliberately NOT cut out of the water polygon,
        // and this is why.
        expect(inWater(x, z), `(${x}, ${z}) is not over water`).toBe(true)
        expect(nav.groundAt(x, z, sample).standable, `can stand at (${x}, ${z})`).toBe(false)
        expect(nav.canStand(x, z)).toBe(false)
      }
    }
    // A grid that matched nothing would make the loop above vacuous.
    expect(tested).toBeGreaterThan(500)
    console.log(`walkability: ${tested} points sampled on the bank, none standable`)
  })

  it('has not blocked the banks, the bridge or the water route as a side effect', () => {
    // THE NEGATIVE CONTROL. If "unwalkable" had been achieved by walling off
    // the whole area, these would fail.
    //
    // Tree Side, 4 m clear of the south bank; Party Side 4 m behind the back
    // of the bay; and the canal's north bank 4 m clear either side of the bay's
    // mouth: all still standable ground.
    const bayBack = Math.min(...ISLAND_BAY.map((p) => p[1]))
    const mouthW = ISLAND_BAY[0][0]
    const mouthE = ISLAND_BAY[ISLAND_BAY.length - 1][0]
    for (const [x, z] of [
      [ISLAND_CENTRE[0], CHANNEL_SOUTH_BANK_Z + 4],
      [ISLAND_CENTRE[0], bayBack - 4],
      [mouthW - 4, CHANNEL_NORTH_BANK_Z - 4],
      [mouthE + 4, CHANNEL_NORTH_BANK_Z - 4],
    ]) {
      expect(nav.groundAt(x, z, sample).standable, `bank at (${x}, ${z})`).toBe(true)
    }
    // The bridge deck still carries a walker across the canal.
    expect(nav.groundAt(BRIDGE[0], BRIDGE[1], sample).standable).toBe(true)
    // And the water route is still water: the island is drawn on the channel,
    // not cut out of it, so the lane centreline through it is still wet.
    expect(wet(ISLAND_CENTRE[0], ISLAND_CENTRE[1])).toBe(true)
    expect(inWater(ISLAND_CENTRE[0], ISLAND_CENTRE[1])).toBe(true)
  })
})

/* ---------------------------------------------------------- the budget -- */

describe('what the island costs to draw', () => {
  it('is three draw calls and a few thousand triangles', () => {
    const report = islandGeometryReport()
    expect(report.drawCalls).toBe(3)
    expect(report.triangles).toBeLessThan(8000)
    expect(report.soil).toBeGreaterThan(500)
    console.log(
      `geometry: ${report.triangles} triangles in ${report.drawCalls} draw calls ` +
        `(soil ${report.soil}, scatter ${report.scatter}, shoreline ${report.shoreline}). ` +
        'No frame rate is claimed: no real phone has run this project.',
    )
  })

  it('builds a shoreline with per-vertex alpha so the bands fade apart', () => {
    const shoreline = buildIslandShoreline()
    const colour = shoreline.getAttribute('color')
    expect(colour.itemSize).toBe(4)
    let minAlpha = Infinity
    let maxAlpha = -Infinity
    for (let i = 0; i < colour.count; i += 1) {
      const a = colour.getW(i)
      minAlpha = Math.min(minAlpha, a)
      maxAlpha = Math.max(maxAlpha, a)
    }
    expect(minAlpha).toBeCloseTo(0, 6)
    expect(maxAlpha).toBeGreaterThan(0.2)
    shoreline.dispose()
  })
})

/* ----------------------------------------------- the bay, deepened ------ */

describe('the bay, re-cut round the island in grid E7', () => {
  /** Least distance from (x, z) to the bay's drawn shoreline, metres. */
  const toBayShore = (x: number, z: number) => {
    let best = Infinity
    for (let i = 0; i + 1 < ISLAND_BAY.length; i += 1) {
      const [ax, az] = ISLAND_BAY[i]
      const [bx, bz] = ISLAND_BAY[i + 1]
      const dx = bx - ax
      const dz = bz - az
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)))
      best = Math.min(best, Math.hypot(x - (ax + t * dx), z - (az + t * dz)))
    }
    return best
  }

  it('reaches back to z -192.5 and opens 34.6 m wide onto the canal, round the island', () => {
    const back = Math.min(...ISLAND_BAY.map((p) => p[1]))
    expect(back).toBeCloseTo(-192.5, 6)
    // The same 14.5 m of bay behind his feet as at every seat before.
    expect(ISLAND_CENTRE[1] - back).toBeCloseTo(14.5, 6)
    // Both mouth points on the canal's north bank, straddling the island.
    expect(ISLAND_BAY[0][1]).toBe(CHANNEL_NORTH_BANK_Z)
    expect(ISLAND_BAY[ISLAND_BAY.length - 1][1]).toBe(CHANNEL_NORTH_BANK_Z)
    // The superellipse's own mouth, before its two land corners were rounded
    // (`ISLAND_BAY_CORNER_RADIUS`); the drawn shoreline leaves the bank a few
    // metres further out on each side, where the rounding meets it.
    expect(ISLAND_BAY_CORNERS[0][0]).toBeCloseTo(-88.29, 1)
    expect(ISLAND_BAY_CORNERS[1][0]).toBeCloseTo(-53.71, 1)
    const mouth = ISLAND_BAY_CORNERS[1][0] - ISLAND_BAY_CORNERS[0][0]
    expect(mouth).toBeGreaterThan(30)
    expect(mouth).toBeLessThan(35)
    expect(ISLAND_BAY[0][0]).toBeLessThan(ISLAND_BAY_CORNERS[0][0])
    expect(ISLAND_BAY[ISLAND_BAY.length - 1][0]).toBeGreaterThan(ISLAND_BAY_CORNERS[1][0])
    const drawnMouth = ISLAND_BAY[ISLAND_BAY.length - 1][0] - ISLAND_BAY[0][0]
    expect(drawnMouth - mouth).toBeLessThan(8)
    // The whole bay lies north of the canal, in grid D6-F7 round E7.
    for (const [x, z] of ISLAND_BAY) {
      expect(z).toBeLessThanOrEqual(CHANNEL_NORTH_BANK_Z)
      expect(['D6', 'E6', 'F6', 'D7', 'E7', 'F7']).toContain(cellAt(x, z)?.label)
    }
    // Rounded, not a slot: the bay narrows steadily from its mouth to its
    // back, never pinching and widening again, and at his feet it is still the
    // island's width plus 7 m of water either side.
    const widthAt = (z: number) => {
      const xs: number[] = []
      for (let i = 0; i + 1 < ISLAND_BAY.length; i += 1) {
        const [ax, az] = ISLAND_BAY[i]
        const [bx, bz] = ISLAND_BAY[i + 1]
        if ((az - z) * (bz - z) <= 0 && az !== bz) xs.push(ax + ((z - az) / (bz - az)) * (bx - ax))
      }
      return Math.max(...xs) - Math.min(...xs)
    }
    let previous = drawnMouth
    for (let z = CHANNEL_NORTH_BANK_Z - 1; z > back + 0.5; z -= 1) {
      const w = widthAt(z)
      expect(w, `bay width at z ${z}`).toBeLessThanOrEqual(previous + 1e-6)
      previous = w
    }
    const islandWidth = ISLAND_EXTENT.maxX - ISLAND_EXTENT.minX
    expect(widthAt(ISLAND_CENTRE[1])).toBeGreaterThan(islandWidth + 14)
  })

  it('has filled the old bay back in: Party Side is dry again where it was', () => {
    // The old bay was x -42.5..-7.5, back to z -214.5, round (-24, -200).
    for (const [x, z] of [[-24, -200], [-24, -180], [-40, -175], [-10, -175], [-24, -212]]) {
      expect(wet(x, z), `old bay at (${x}, ${z}) is still water`).toBe(false)
    }
    // And the canal's north bank runs straight there again: wet just south of
    // z -171, dry just north of it.
    for (let x = -50; x <= 40; x += 5) {
      expect(wet(x, CHANNEL_NORTH_BANK_Z + 1)).toBe(true)
      expect(wet(x, CHANNEL_NORTH_BANK_Z - 1)).toBe(false)
    }
  })

  it('keeps 10 m of dry ground between the bay and every club effigy', () => {
    for (const site of CLUB_SITES) {
      const [x, z] = siteWorldPosition(site)
      expect(wet(x, z), `club site (${x}, ${z}) is in the water`).toBe(false)
      expect(toBayShore(x, z), `club site (${x}, ${z})`).toBeGreaterThan(10)
    }
  })

  it('keeps every fireworks barge on the water and 15 m+ clear of the island', () => {
    for (const [bx, bz] of FIREWORK_BARGES) {
      expect(wet(bx, bz), `barge (${bx}, ${bz}) is not on water`).toBe(true)
      const nearest = Math.min(...ISLAND_OUTLINE.map((p) => Math.hypot(p[0] - bx, p[1] - bz)))
      expect(nearest, `barge (${bx}, ${bz})`).toBeGreaterThan(15)
    }
  })
})
