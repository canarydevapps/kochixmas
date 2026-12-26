/**
 * THE EDGE OF THE WORLD.
 *
 * The client asked for the empty ground to go: keep the used area plus a
 * 20-30 m margin, end the land in a natural edge, delete everything outside it,
 * stop the player walking past it, and change nothing inside it.
 *
 * Every assertion here is DERIVED. Not one of them names a coordinate that was
 * measured off today's site, and that is the point: four other agents are
 * moving the park, the DJ stage, the Pappanji and the pier while this is
 * written, so a test that pinned the boundary to today's numbers would be a
 * test that passes on a wrong boundary tomorrow. These assert RELATIONSHIPS --
 * every published footprint is inside the land, every margin is in range, no
 * emitter survives outside the shore -- which hold whatever moves.
 *
 * The one exception is the negative control at the bottom, which deliberately
 * names the old land square so that a silent revert cannot pass.
 */

import { describe, expect, it } from 'vitest'
import {
  KEPT_AREA,
  KEPT_SITES,
  LAND_AREA,
  LAND_CORE,
  LAND_EDGE,
  LAND_MARGIN,
  LAND_OUTER,
  LAND_REACH_FROM_TREE,
  SHORE_BAND,
  SHORE_WANDER,
  onLand,
  type Bounds,
} from '../../src/world/city/extent'
import { CITY_RADIUS } from '../../src/world/city/radius'
import {
  LAND_SQUARE,
  PLAY_BOUNDS,
  buildFestivalSolids,
  inWater,
} from '../../src/world/navigation/festivalSolids'
import { buildPlayerNav, createGroundSample } from '../../src/world/navigation/playerNav'
import { standingSurfaceY } from '../../src/world/crowd/sites'
import { CANAL_FILL, CANAL_RECT, CANAL_WEST_END, CHANNEL, OPEN_WATER, TREE } from '../../src/world/marine/composition'
import { waterPoints } from '../../src/audio/site'
import { FIELD_CENTRE, FIELD_HALF, FIELD_SIZE, FIELD_TEXEL } from '../../src/world/detail/groundField'
import { overlookSite } from '../../src/world/marine/overlook/site'
import { BRIDGE_NAV } from '../../src/world/navigation/festivalSolids'

/** Walks the four sides of a box, `n` samples each, corners included. */
function perimeter(box: Bounds, n = 400): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i <= n; i += 1) {
    const t = i / n
    const x = box.minX + (box.maxX - box.minX) * t
    const z = box.minZ + (box.maxZ - box.minZ) * t
    out.push([x, box.minZ], [x, box.maxZ], [box.minX, z], [box.maxX, z])
  }
  return out
}

describe('the land is derived from what stands on it', () => {
  it('publishes a usable footprint for everything the client named', () => {
    // The ids are the client's own words. If one of these disappears, the land
    // stopped being a reason for that thing to exist.
    const ids = KEPT_SITES.map((s) => s.id)
    for (const wanted of ['tree', 'park', 'stalls', 'walkway', 'bridge', 'pappanji', 'pier']) {
      expect(ids, `nothing publishes a footprint for the ${wanted}`).toContain(wanted)
    }
    // The DJ stage is named too, under whichever id its owner is using.
    expect(ids.some((id) => /stage/i.test(id)), `no stage in ${ids.join(', ')}`).toBe(true)

    for (const site of KEPT_SITES) {
      const { minX, maxX, minZ, maxZ } = site.bounds
      for (const value of [minX, maxX, minZ, maxZ]) {
        expect(Number.isFinite(value), `${site.id} published ${value}`).toBe(true)
      }
      expect(maxX, site.id).toBeGreaterThanOrEqual(minX)
      expect(maxZ, site.id).toBeGreaterThanOrEqual(minZ)
    }
  })

  it('keeps every footprint, and its margin, well inside the shoreline', () => {
    for (const site of KEPT_SITES) {
      const { minX, maxX, minZ, maxZ } = site.bounds
      // The footprint's own corners and edges, grown by the margin the client
      // asked for. Not the centre: a site is cut off at a corner first.
      const grown: Bounds = {
        minX: minX - LAND_MARGIN,
        maxX: maxX + LAND_MARGIN,
        minZ: minZ - LAND_MARGIN,
        maxZ: maxZ + LAND_MARGIN,
      }
      for (const [x, z] of perimeter(grown, 120)) {
        expect(onLand(x, z), `${site.id} + margin reaches off the land at (${x}, ${z})`).toBe(true)
      }
    }
  })

  it('leaves the guaranteed-land rectangle entirely inside the shoreline', () => {
    // The whole contract of LAND_CORE: `onLand` takes its fast path there, so
    // if any of it is outside the polygon the fast path is a lie.
    for (const [x, z] of perimeter(LAND_CORE, 2000)) {
      expect(onLand(x, z), `LAND_CORE escapes the shoreline at (${x}, ${z})`).toBe(true)
    }
  })

  it('gives the client the margin they asked for, and makes it uneven', () => {
    // 20-30 m "about". The guarantee is LAND_MARGIN of flat ground; the shore
    // band adds between SHORE_BAND - SHORE_WANDER and SHORE_BAND more.
    expect(LAND_MARGIN + SHORE_BAND - SHORE_WANDER).toBeGreaterThanOrEqual(20)
    expect(LAND_MARGIN + SHORE_BAND).toBeLessThanOrEqual(36)
    expect(SHORE_WANDER).toBeLessThanOrEqual(SHORE_BAND)

    // And it really does wander: a shoreline that came out as the rectangle
    // would pass every assertion above and be exactly the square cut-off the
    // client asked us to get rid of.
    //
    // Measured over the DRY edge only. Where the water reaches the boundary the
    // ring stays on the rectangle by design (see `LAND_EDGE`), and since the
    // south end was cut away (2026-12-24) the whole south side and the bottom
    // of the west side are under the frontage's water, so counting them would
    // only measure how much of the coast is wet.
    const dryEdge = LAND_EDGE.filter(([x, z]) => !inWater(x, z))
    expect(dryEdge.length / LAND_EDGE.length).toBeGreaterThan(0.25)
    const offRectangle = dryEdge.filter(
      ([x, z]) =>
        x > LAND_OUTER.minX + 1 &&
        x < LAND_OUTER.maxX - 1 &&
        z > LAND_OUTER.minZ + 1 &&
        z < LAND_OUTER.maxZ - 1,
    )
    expect(offRectangle.length / dryEdge.length).toBeGreaterThan(0.4)

    // Over a metre of relief on the dry edges, not a rounding wobble.
    const insets = LAND_EDGE.map(([x, z]) =>
      Math.min(
        x - LAND_OUTER.minX,
        LAND_OUTER.maxX - x,
        z - LAND_OUTER.minZ,
        LAND_OUTER.maxZ - z,
      ),
    )
    expect(Math.max(...insets)).toBeGreaterThan(SHORE_WANDER / 2)
    expect(Math.max(...insets)).toBeLessThanOrEqual(SHORE_BAND + 1e-6)
  })

  it('never lets the shoreline leave the rectangle the water is clipped to', () => {
    // `city/Terrain.tsx` lays the ground on LAND_EDGE and cuts the composed
    // water out of it as holes clipped to LAND_OUTER. A vertex outside that
    // rectangle would put a hole outside its contour and break the one mesh in
    // the scene that is documented as unable to fail.
    for (const [x, z] of LAND_EDGE) {
      expect(x).toBeGreaterThanOrEqual(LAND_OUTER.minX - 1e-9)
      expect(x).toBeLessThanOrEqual(LAND_OUTER.maxX + 1e-9)
      expect(z).toBeGreaterThanOrEqual(LAND_OUTER.minZ - 1e-9)
      expect(z).toBeLessThanOrEqual(LAND_OUTER.maxZ + 1e-9)
    }
  })

  it('stays on the rectangle wherever the composed water touches the boundary', () => {
    // The other half of the same contract: the hole's clipped boundary runs
    // along LAND_OUTER, so the contour has to be there too.
    const inRing = (ring: readonly (readonly [number, number])[], x: number, z: number) => {
      let hit = false
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
        const [xi, zi] = ring[i]
        const [xj, zj] = ring[j]
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
      }
      return hit
    }
    const wet = (x: number, z: number) => inRing(OPEN_WATER, x, z) || inRing(CHANNEL, x, z)

    // Probed a centimetre INSIDE the rectangle, not on it: point-in-polygon is
    // undefined on a vertex, and these samples land on the corners exactly.
    // A centimetre in is inside the ring if the ring is on the rectangle there
    // and outside it if the ring has pulled back, which is the question.
    const cx = (LAND_OUTER.minX + LAND_OUTER.maxX) / 2
    const cz = (LAND_OUTER.minZ + LAND_OUTER.maxZ) / 2
    let wetSamples = 0
    for (const [x, z] of perimeter(LAND_OUTER, 600)) {
      if (!wet(x, z)) continue
      wetSamples += 1
      const len = Math.hypot(cx - x, cz - z) || 1
      const px = x + ((cx - x) / len) * 0.01
      const pz = z + ((cz - z) / len) * 0.01
      expect(
        onLand(px, pz),
        `water meets the boundary at (${x}, ${z}) but the land has pulled back`,
      ).toBe(true)
    }
    // If this is zero the test proved nothing: the east side is under the
    // backwaters for its whole length and must register.
    expect(wetSamples).toBeGreaterThan(100)
  })
})

describe('nothing is left outside the edge', () => {
  it('carries no solid whose body is off the land', () => {
    for (const solid of buildFestivalSolids()) {
      const s = solid as unknown as {
        kind: string
        at?: readonly [number, number]
        a?: readonly [number, number]
        b?: readonly [number, number]
        tag?: string
      }
      const points: (readonly [number, number])[] = []
      if (s.at) points.push(s.at)
      if (s.a) points.push(s.a)
      if (s.b) points.push(s.b)
      for (const [x, z] of points) {
        expect(
          x >= LAND_OUTER.minX && x <= LAND_OUTER.maxX && z >= LAND_OUTER.minZ && z <= LAND_OUTER.maxZ,
          `a ${s.tag ?? s.kind} collider stands at (${x.toFixed(1)}, ${z.toFixed(1)}), off the land`,
        ).toBe(true)
      }
    }
  })

  it('carries no water emitter past the shore', () => {
    for (const point of waterPoints()) {
      expect(
        point.x >= LAND_OUTER.minX &&
          point.x <= LAND_OUTER.maxX &&
          point.z >= LAND_OUTER.minZ &&
          point.z <= LAND_OUTER.maxZ,
        `a ${point.kind} emitter sits at (${point.x.toFixed(1)}, ${point.z.toFixed(1)}), off the land`,
      ).toBe(true)
    }
    // ...and still has some, so the cull did not simply silence the water.
    expect(waterPoints().length).toBeGreaterThan(20)
  })

  it('bakes the ground field over the land and nothing but the land', () => {
    // Covers it...
    expect(FIELD_CENTRE[0] + FIELD_HALF).toBeGreaterThanOrEqual(LAND_OUTER.maxX)
    expect(FIELD_CENTRE[0] - FIELD_HALF).toBeLessThanOrEqual(LAND_OUTER.minX)
    expect(FIELD_CENTRE[1] + FIELD_HALF).toBeGreaterThanOrEqual(LAND_OUTER.maxZ)
    expect(FIELD_CENTRE[1] - FIELD_HALF).toBeLessThanOrEqual(LAND_OUTER.minZ)
    // ...and no more than it needs to: one of the four sides is flush.
    const slack = Math.min(
      FIELD_CENTRE[0] + FIELD_HALF - LAND_OUTER.maxX,
      LAND_OUTER.minX - (FIELD_CENTRE[0] - FIELD_HALF),
      FIELD_CENTRE[1] + FIELD_HALF - LAND_OUTER.maxZ,
      LAND_OUTER.minZ - (FIELD_CENTRE[1] - FIELD_HALF),
    )
    expect(slack).toBeLessThan(1)
    // And the texels stay the size this module's header defends.
    expect(Math.abs((FIELD_HALF * 2) / FIELD_SIZE - FIELD_TEXEL)).toBeLessThan(0.1)
  })

  it('keeps the bridge overlook, which hangs outboard of everything, ashore', () => {
    const site = overlookSite(BRIDGE_NAV)
    for (const bay of site.bays) {
      const b = bay as unknown as { x?: number; z?: number; at?: readonly [number, number] }
      const x = b.x ?? b.at?.[0]
      const z = b.z ?? b.at?.[1]
      if (x === undefined || z === undefined) continue
      expect(onLand(x, z) || inWater(x, z), `a viewing bay at (${x}, ${z}) is off the world`).toBe(
        true,
      )
    }
  })
})

describe('the player stops at the edge, and does not fall off it', () => {
  const nav = buildPlayerNav()
  const sample = createGroundSample()

  it('refuses to stand anywhere off the land', () => {
    // A ring of probes a few metres outside the shore, all the way round.
    for (let i = 0; i < LAND_EDGE.length; i += 1) {
      const [x, z] = LAND_EDGE[i]
      const [px, pz] = LAND_EDGE[(i + 1) % LAND_EDGE.length]
      const dx = px - x
      const dz = pz - z
      const len = Math.hypot(dx, dz) || 1
      // Outward normal for a clockwise ring in xz.
      const nx = -dz / len
      const nz = dx / len
      for (const out of [4, 12, 40]) {
        const ox = x + nx * out
        const oz = z + nz * out
        if (onLand(ox, oz)) continue // a concavity: still land, fine
        expect(
          nav.canStand(ox, oz),
          `the player may stand ${out} m off the shore at (${ox.toFixed(1)}, ${oz.toFixed(1)})`,
        ).toBe(false)
        expect(nav.groundAt(ox, oz, sample).standable).toBe(false)
        expect(
          standingSurfaceY(ox, oz),
          `the crowd may stand ${out} m off the shore at (${ox.toFixed(1)}, ${oz.toFixed(1)})`,
        ).toBeNull()
      }
    }
  })

  it('has no drop at the edge to fall down', () => {
    /*
     * The body has real gravity now, so "cannot walk there" is only half the
     * answer: a boundary that stops movement but leaves a step beyond it drops
     * whoever reaches it by any other route (a recover() spiral, a spawn, a
     * knock-back). Every standable sample in and around the shore is at y = 0,
     * flat, so there is nothing to fall off -- which is also why the shoreline
     * is drawn 30 cm above the horizon plane rather than over a void.
     */
    for (const [x, z] of LAND_EDGE) {
      for (const inward of [0, 2, 6]) {
        const cx = x + (LAND_CORE.minX + LAND_CORE.maxX) / 2 - x
        const cz = z + (LAND_CORE.minZ + LAND_CORE.maxZ) / 2 - z
        const len = Math.hypot(cx - x, cz - z) || 1
        const px = x + ((cx - x) / len) * inward
        const pz = z + ((cz - z) / len) * inward
        const g = nav.groundAt(px, pz, sample)
        if (!g.standable) continue
        expect(Math.abs(g.y), `a step of ${g.y} m at the shore (${px}, ${pz})`).toBeLessThan(2.5)
      }
    }
  })

  it('keeps the play bounds inside the land they are drawn on', () => {
    expect(PLAY_BOUNDS.minX).toBeGreaterThanOrEqual(LAND_SQUARE.minX)
    expect(PLAY_BOUNDS.maxX).toBeLessThanOrEqual(LAND_SQUARE.maxX)
    expect(PLAY_BOUNDS.minZ).toBeGreaterThanOrEqual(LAND_SQUARE.minZ)
    expect(PLAY_BOUNDS.maxZ).toBeLessThanOrEqual(LAND_SQUARE.maxZ)
  })
})

describe('the canal runs from the backwaters to its basin past the Thoppumpady Bridge', () => {
  it('is water from the land\'s east edge to the basin, so a boat can pass under the bridge', () => {
    const zs = CANAL_RECT.map((p) => p[1])
    const xs = CANAL_RECT.map((p) => p[0])
    expect(Math.min(...xs)).toBe(CANAL_WEST_END)
    expect(CANAL_WEST_END).toBeGreaterThan(LAND_OUTER.minX)
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(LAND_OUTER.maxX)
    // And it is water the whole way between.
    const mid = (Math.min(...zs) + Math.max(...zs)) / 2
    for (let x = CANAL_WEST_END + 1; x <= LAND_OUTER.maxX; x += 4) {
      expect(inWater(x, mid), `the canal is dry at x = ${x}`).toBe(true)
    }
  })

  it('is filled west of the basin (the owner, 2026-12-26: "yes fill land")', () => {
    for (let x = CANAL_FILL.minX; x < CANAL_FILL.maxX; x += 2) {
      for (let z = CANAL_FILL.minZ; z <= CANAL_FILL.maxZ; z += 2) {
        expect(inWater(x, z), `water left at (${x}, ${z})`).toBe(false)
      }
    }
  })
})

describe('the land is actually smaller', () => {
  /*
   * NEGATIVE CONTROL. Everything above is a relationship and would hold just as
   * well on the old 340 x 340 square about the rain tree -- that square held
   * every footprint too. These are the two assertions that fail if the land
   * silently reverts, and they are the only places in this file that name a
   * number somebody measured.
   */
  const OLD_SQUARE: Bounds = { minX: -192, maxX: 148, minZ: -261, maxZ: 79 }
  const OLD_AREA = (OLD_SQUARE.maxX - OLD_SQUARE.minX) * (OLD_SQUARE.maxZ - OLD_SQUARE.minZ)

  it('is not the old tree-centred square any more', () => {
    expect(LAND_AREA).toBeLessThan(OLD_AREA)
    // The dead ground behind the tree is the thing the client pointed at. The
    // old square reached 170 m west of the trunk; the kept area does not.
    expect(LAND_OUTER.minX).toBeGreaterThan(OLD_SQUARE.minX)
    expect(KEPT_AREA.minX - LAND_OUTER.minX).toBeLessThanOrEqual(LAND_MARGIN + SHORE_BAND)
  })

  it('no longer pretends the land is centred on the rain tree', () => {
    // If this ever goes back to being a square about the tree, the reach and
    // the half-extents agree again -- and the margin on the south side goes
    // back under what the client asked for.
    const halfX = (LAND_OUTER.maxX - LAND_OUTER.minX) / 2
    const halfZ = (LAND_OUTER.maxZ - LAND_OUTER.minZ) / 2
    const centred = Math.abs(LAND_OUTER.minX + halfX - TREE[0]) < 1 &&
      Math.abs(LAND_OUTER.minZ + halfZ - TREE[1]) < 1
    expect(centred, 'the land has gone back to being a square about the tree').toBe(false)
    // CITY_RADIUS is now only the survey clip and must cover the land.
    expect(CITY_RADIUS).toBe(LAND_REACH_FROM_TREE)
    expect(CITY_RADIUS).toBeGreaterThanOrEqual(halfX)
  })
})
