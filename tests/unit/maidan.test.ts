/**
 * THE OPEN FESTIVAL GROUND — what replaced the children's park on Land 1.
 *
 * The change request is four sentences long and three of them are about things
 * NOT being there:
 *
 *   "Where the park was, make open festival ground: flat grass or packed earth
 *    matching the ground around the tree. Use it as crowd space between the
 *    tree and the walkway, with food and ice-cream stalls along the edge and
 *    clear walking lanes to the walkway. Leave no leftover park pieces, paths
 *    or invisible walls."
 *
 * "No invisible walls" is the claim this file exists to make good on, and it is
 * not a claim that can be made by reading the code. This project has shipped an
 * invisible wall before: the bridge approach carried parapet colliders with no
 * drawn parapets, so players were turned aside by handrails that did not exist,
 * and nobody saw it because nobody swept the ground. So the ground is SWEPT
 * here, on a 1 m lattice, through the same `canStand` the third-person
 * controller calls every frame, and every square metre that is not standable
 * has to be explained by something that is published and drawn.
 *
 * WHAT THIS SUITE CANNOT DO. The park's own kit — its equipment, benches,
 * lamps, canopy posts and fort — is the park agent's to move, and while it is
 * still standing on Land 1 its colliders are legitimately in this footprint.
 * `parkStillClaimsThisGround` is how that is allowed for, and it is deliberately
 * tied to the park's OWN extent test: the moment the park's site plan stops
 * claiming a piece of ground, anything of the park's still standing on it
 * becomes a leftover and this file fails. It does not go quiet when the park
 * moves; it gets stricter.
 *
 * THE PARK HAS COME BACK, into a corner of this ground, and that made this file
 * STRICTER rather than quieter — which is what its own note below promised.
 * Three things changed with it and each has its own block:
 *
 *   - the ground this suite sweeps is `isOnMaidan`, which is now the rectangle
 *     LESS the park. The park's lawn is not this ground and is not swept; the
 *     3 098 m2 beside it are, and nothing of the park's may stand on them.
 *   - the food frontage moved off the walkway edge, which the park's arm now
 *     fills, onto the park's INNER edge. It still faces west, into the open
 *     ground and at the trunk.
 *   - the three lanes all aimed at promenade openings the arm now stands in
 *     front of. They run down the open side of the frontage and out through
 *     `FAR_LANE`, the clear lane across the far end of the arm, which is the
 *     user's own requirement and is measured here through the real solids.
 *
 * FRAMES. The festival ground's site plan is in the surveyed Fort Kochi frame
 * (x ~ 318..361, z ~ 1528..1660, origin Parade Ground centre). Navigation,
 * `canStand` and the ground bake are in composed WORLD metres. `W()` is the one
 * seam and it is the navigation layer's own `veliToWorld`, not a copy of it.
 */

import { isOnDanceFloor } from '../../src/world/veli/dj/danceZone'
import { describe, expect, it } from 'vitest'

import {
  buildFestivalSolids,
  getPlayerNav,
  veliToWorld,
} from '../../src/world/navigation'
import type { Solid } from '../../src/world/navigation'
import type { Barrier } from '../../src/world/navigation/walkable'
import { veliBarriers, veliExtraWays } from '../../src/world/navigation/veliSite'
import { RAIN_TREE, WALKWAY } from '../../src/world/marine/composition'
import { STALL_GAME_BOOTHS } from '../../src/world/navigation/festivalSolids'
import { flashTowerSolids, inFlashTowerFootprint } from '../../src/world/flashtower/site'
import { bakeGroundField, sampleField } from '../../src/world/detail/groundField'
import {
  FAR_LANE_PROMENADE_Z,
  FRONTAGE_SETBACK,
  LANE_CORE_HALF,
  MAIDAN,
  LANE_WEAR,
  MAIDAN_WEAR,
  MAIDAN_WEAR_FEATHER,
  PARK_CLEARANCE,
  isOnMaidan,
  maidanFollowsTheTree,
  maidanLanes,
  maidanStallRuns,
  parkWestEdgeAt,
} from '../../src/world/veli/maidan'
import {
  RAIN_TREE_AT,
  TREE,
  isInsidePark,
} from '../../src/world/veli/park/site'
import { buildStalls } from '../../src/world/shops/stallBuild'
import { stallSites, stallKeepOut } from '../../src/world/shops/stallLayout'

const nav = getPlayerNav()

/** A Veli-frame point in composed world metres. One seam, borrowed not copied. */
const W = (x: number, z: number): [number, number] => {
  const p = veliToWorld(x, z)
  return [p[0], p[1]]
}

/**
 * A solid's centre in world metres.
 *
 * `Solid` is a union of three shapes and only two of them carry an (x, z); a
 * capsule carries its two ends. Collapsing it here, once, is what lets the
 * assertions below be about WHERE things are rather than about which arm of a
 * union they came from.
 */
function solidCentre(s: Solid): [number, number] {
  if (s.kind === 'capsule') return [(s.ax + s.bx) / 2, (s.az + s.bz) / 2]
  return [s.x, s.z]
}

/** The world-metre inverse, for reading a solid back into the site frame. */
const V = (x: number, z: number): [number, number] => {
  const origin = veliToWorld(0, 0)
  return [x - origin[0], z - origin[1]]
}

const frontage = stallSites(['maidan'])
const bazaar = stallSites(['veli'])

/** Distance from a world point to the promenade's centreline. */
function distanceToWalkway(x: number, z: number): number {
  let best = Infinity
  for (let i = 0; i + 1 < WALKWAY.length; i += 1) {
    const a = WALKWAY[i]
    const b = WALKWAY[i + 1]
    const vx = b[0] - a[0]
    const vz = b[1] - a[1]
    const len2 = vx * vx + vz * vz
    let t = len2 > 0 ? ((x - a[0]) * vx + (z - a[1]) * vz) / len2 : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    best = Math.min(best, Math.hypot(x - (a[0] + vx * t), z - (a[1] + vz * t)))
  }
  return best
}

/** Half the promenade, from `composition.WALKWAY`'s documented 12 m width. */
const WALKWAY_HALF = 6

/**
 * Does the park's own site plan still claim this ground?
 *
 * `isInsidePark` is the park's published extent test, so this asks the park
 * itself rather than second-guessing it. While the park is still on Land 1 it
 * answers yes over this whole footprint; once the park's site plan is rewritten
 * to Land 2 it answers no, and every assertion below that leans on it tightens
 * rather than relaxes.
 */
function parkStillClaimsThisGround(vx: number, vz: number): boolean {
  return isInsidePark(vx, vz)
}

/**
 * The open festival ground, as 1 m samples.
 *
 * `isOnMaidan` is the rectangle LESS the park and less `PARK_CLEARANCE` around
 * its hedge, so this is the ground that is supposed to be open — and the only
 * ground this module owns. Sampling the park's lawn here would have asked the
 * park's own kit to justify itself on the park's own grass.
 */
function openGround(): { x: number; z: number; vx: number; vz: number }[] {
  const out: { x: number; z: number; vx: number; vz: number }[] = []
  for (let z = MAIDAN.north; z <= MAIDAN.south; z += 1) {
    for (let x = MAIDAN.west; x <= MAIDAN.eastAt(z); x += 1) {
      if (!isOnMaidan(x, z)) continue
      const w = W(x, z)
      out.push({ x: w[0], z: w[1], vx: x, vz: z })
    }
  }
  return out
}

/**
 * Is this solid the PALM WALKWAY's, rather than this ground's?
 *
 * The promenade carries benches, lamps, palms, railings and a clipped hedge of
 * its own, and some of them stand close enough to the maidan's east edge that
 * their grown footprints reach half a metre inside it. The client listed the
 * walkway under "do not touch", so those are not leftovers to clear: they are
 * the neighbour's, and the test for "whose is this?" is where the thing itself
 * STANDS. Four of them caught this suite out by being counted as park strays
 * when they are the promenade's own furniture, 0.7 to 2.0 m outside the line.
 */
function belongsToTheWalkway(x: number, z: number, tag: string): boolean {
  if (!['bench', 'lamp', 'palm', 'railing', 'wall'].includes(tag)) return false
  const v = V(x, z)
  return !isOnMaidan(v[0], v[1])
}

/** Is this world point inside a drawn frontage pitch? */
function insideFrontage(x: number, z: number, pad = 0): boolean {
  for (const site of frontage) {
    const k = stallKeepOut(site)
    const w = W(k.x, k.z)
    if (Math.hypot(x - w[0], z - w[1]) <= k.radius + pad) return true
  }
  return false
}

describe('the festival ground is the ground the park vacated', () => {
  it('still describes the strip east of the rain tree', () => {
    // The tripwire. If this fails the park's published footprint has moved and
    // `veli/maidan/site` is now describing the wrong ground: freeze the Land 1
    // extent there, do not widen this.
    expect(maidanFollowsTheTree()).toBe(true)
    expect(MAIDAN.west).toBeGreaterThan(TREE.x + 20)
    expect(MAIDAN.south - MAIDAN.north).toBeGreaterThan(100)
    const width = MAIDAN.eastAt(TREE.z) - MAIDAN.west
    expect(width).toBeGreaterThan(30)
    console.log(
      `festival ground: x ${MAIDAN.west}..${MAIDAN.eastAt(MAIDAN.north).toFixed(1)}-` +
        `${MAIDAN.eastAt(MAIDAN.south).toFixed(1)}, z ${MAIDAN.north}..${MAIDAN.south}, ` +
        `${(width * (MAIDAN.south - MAIDAN.north)).toFixed(0)} m2`,
    )
  })
})

describe('the old park area is fully clear and walkable', () => {
  /**
   * THE USER'S OWN CHECK, and the one they will look at first.
   *
   * Sampled on a 1 m lattice over the WHOLE footprint, through the real
   * navigation code. Three separate things are asserted about every sample that
   * comes back unstandable, because they fail differently:
   *
   *   - a HOLE IN THE GROUND reports no solid at all,
   *   - an INVISIBLE WALL reports a solid nobody draws,
   *   - a LEFTOVER PARK PIECE reports a park solid on ground the park has
   *     stopped claiming.
   */
  const samples = openGround()

  const blocked = samples.filter((s) => !nav.canStand(s.x, s.z))

  it('samples the whole footprint and reports what it found', () => {
    // 3 098 m2 of open ground, down from 4 820 because the park has taken the
    // L back. Bounded below so that a change which quietly shrinks the open
    // ground towards nothing cannot make the rest of this suite vacuous.
    expect(samples.length).toBeGreaterThan(2800)
    const standable = samples.length - blocked.length
    console.log(
      `swept ${samples.length} m2 of the freed ground: ${standable} standable ` +
        `(${((100 * standable) / samples.length).toFixed(1)} %), ${blocked.length} blocked`,
    )
    const tags = new Map<string, number>()
    for (const s of blocked) {
      const near = nav.solidsNear(s.x, s.z, 1.4)
      const tag = near.length === 0 ? 'NOTHING-DRAWN' : near[0].tag
      tags.set(tag, (tags.get(tag) ?? 0) + 1)
    }
    console.log('blocked by:', [...tags.entries()].sort((a, b) => b[1] - a[1]))
  })

  it('has no hole in the ground: every blocked square metre has a solid in it', () => {
    // A gap in the terrain, an unfilled polygon or a stray water carve reports
    // "you cannot stand here" with nothing standing there. That is the failure
    // mode a visual inspection never catches.
    const holes = blocked.filter((s) => nav.solidsNear(s.x, s.z, 1.4).length === 0)
    expect(holes.slice(0, 8).map((s) => `${s.vx.toFixed(0)},${s.vz.toFixed(0)}`)).toEqual([])
  })

  it('has no invisible wall and no leftover park piece', () => {
    /*
     * Everything that blocks a square metre of OPEN ground must be either the
     * food frontage, or something on the promenade whose footprint reaches in.
     * Anything else is a collider with no owner.
     *
     * THE PARK'S EXCUSE IS GONE, and that is the point. While the park stood
     * over this whole footprint, `parkStillClaimsThisGround` legitimately
     * covered its equipment, benches, lamps and canopy posts. The park has
     * since been redrawn as an L and `isOnMaidan` excludes it, so the samples
     * here are ground the park's own site plan has STOPPED claiming — and a
     * swing standing on it is a leftover by the park's own account of itself.
     * The failure message names where to send it.
     */
    const orphans = blocked.filter((s) => {
      if (insideFrontage(s.x, s.z, 0.45)) return false
      // Or one of the two stall-game booths, which stand in a gap of the food
      // frontage on purpose (src/world/stallgames) and are solid.
      if (
        STALL_GAME_BOOTHS.some(
          (b) => s.x >= b.minX - 0.6 && s.x <= b.maxX + 0.6 && s.z >= b.minZ - 0.6 && s.z <= b.maxZ + 0.6,
        )
      ) {
        return false
      }
      // Or the Flash Tower drop ride, which stands on this ground in I14 on
      // purpose (src/world/flashtower/site.ts owns it) and is solid.
      if (inFlashTowerFootprint(s.x, s.z, 1.0)) return false
      // Or something standing on the promenade whose footprint reaches in.
      const near = nav.solidsNear(s.x, s.z, 1.4)
      return !near.some((solid) => {
        const c = solidCentre(solid)
        return belongsToTheWalkway(c[0], c[1], solid.tag)
      })
    })
    const named = orphans.slice(0, 8).map((s) => {
      const near = nav.solidsNear(s.x, s.z, 1.4)
      const tag = near.length === 0 ? 'NOTHING-DRAWN' : near[0].tag
      return `${s.vx.toFixed(0)},${s.vz.toFixed(0)} [${tag}]`
    })
    expect(named, 'a tag of equipment/bench/lamp/canopy-post here is park kit ' +
      'on ground the park no longer claims: park/site owns it').toEqual([])
  })

  it('carries no solid of its own but the food frontage', () => {
    // The same claim from the other end: read every published solid and ask
    // which of them stand on this ground.
    // Standing ON this ground, which is what ownership turns on: a bench whose
    // centre is on the promenade is the promenade's bench, however far its
    // footprint reaches.
    const inside = buildFestivalSolids().filter((s) => {
      const c = solidCentre(s)
      const v = V(c[0], c[1])
      return isOnMaidan(v[0], v[1])
    })
    // The Flash Tower's own solids are owned by flashtower/site.ts.
    const tower = new Set(flashTowerSolids().map((s) => JSON.stringify(s)))
    const unowned = inside.filter((s) => s.tag !== 'stall' && !tower.has(JSON.stringify(s)))
    expect(
      unowned.map((s) => {
        const c = solidCentre(s)
        const v = V(c[0], c[1])
        const owner = parkStillClaimsThisGround(v[0], v[1]) ? 'park' : 'nobody'
        return `${s.tag} at ${c[0].toFixed(1)},${c[1].toFixed(1)} (${owner})`
      }),
    ).toEqual([])
    const stalls = inside.filter((s) => s.tag === 'stall')
    console.log(
      `solids on the festival ground: ${stalls.length} frontage pitches, ` +
        `${inside.length - stalls.length} still the park's`,
    )
  })

  it('leaves the crowd raster nothing on this ground but the frontage', () => {
    // `veliBarriers` is what the crowd's walkable raster carves. A barrier here
    // with no stall drawn at it is the crowd's version of an invisible wall.
    const onGround: { at: readonly [number, number]; radius: number }[] = []
    for (const barrier of veliBarriers() as Barrier[]) {
      if (barrier.kind !== 'disc') continue
      if (!isOnMaidan(barrier.at[0], barrier.at[1])) continue
      onGround.push({ at: barrier.at, radius: barrier.radius })
    }
    expect(onGround.length).toBe(frontage.length)
    for (const b of onGround) {
      const drawn = frontage.some(
        (s) => Math.hypot(s.position.x - b.at[0], s.position.z - b.at[1]) < 0.01,
      )
      expect(drawn).toBe(true)
    }
  })
})

describe('clear walking lanes to the walkway', () => {
  const lanes = maidanLanes()

  it('runs three lanes from the bazaar aisle out to the promenade', () => {
    expect(lanes.length).toBe(3)
    // All three now leave through the one opening the park's arm does not
    // stand in front of, which is what `FAR_LANE` exists to keep clear.
    for (const lane of lanes) {
      expect(lane[lane.length - 1][1]).toBeCloseTo(FAR_LANE_PROMENADE_Z, 6)
    }
    for (const lane of lanes) {
      const west = lane[0]
      const east = lane[lane.length - 1]
      // The west end sits in the bazaar's open east arc, short of the ground.
      expect(west[0]).toBeLessThan(MAIDAN.west)
      // The east end is ON the promenade, not short of it. Measured against the
      // path the walkway is actually built from, not against a remembered kerb.
      const w = W(east[0], east[1])
      const d = distanceToWalkway(w[0], w[1])
      expect(d).toBeLessThanOrEqual(WALKWAY_HALF)
      console.log(
        `lane at z=${lane[0][1].toFixed(1)}: ends ${(WALKWAY_HALF - d).toFixed(2)} m inside ` +
          'the promenade kerb',
      )
    }
  })

  it('is walkable along its whole length', () => {
    for (const lane of lanes) {
      for (let i = 0; i + 1 < lane.length; i += 1) {
        const a = lane[i]
        const b = lane[i + 1]
        const steps = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])))
        for (let s = 0; s <= steps; s += 1) {
          const t = s / steps
          const w = W(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
          expect(nav.canStand(w[0], w[1])).toBe(true)
        }
      }
    }
  })

  it('keeps the food frontage out of every lane', () => {
    /*
     * THE LANES NO LONGER CROSS THE ROW, they run down the open side of it, so
     * the claim has changed shape: it is a LATERAL clearance now rather than a
     * gap in the row, and it is measured as the shortest distance from any
     * pitch's keep-out circle to any segment of any lane.
     *
     * `LANE_CORE_HALF + LANE_CLEAR_HALF` is what `maidanLanes` sets the walk
     * back by, so a queue standing at a counter — the furthest customer station
     * is 1.62 m out — is not standing in bare lane.
     */
    let closest = Infinity
    for (const lane of lanes) {
      for (let i = 0; i + 1 < lane.length; i += 1) {
        for (const site of frontage) {
          const k = stallKeepOut(site)
          const a = lane[i]
          const b = lane[i + 1]
          const vx = b[0] - a[0]
          const vz = b[1] - a[1]
          const len2 = vx * vx + vz * vz
          let t = len2 > 0 ? ((k.x - a[0]) * vx + (k.z - a[1]) * vz) / len2 : 0
          t = t < 0 ? 0 : t > 1 ? 1 : t
          const d = Math.hypot(k.x - (a[0] + vx * t), k.z - (a[1] + vz * t)) - k.radius
          closest = Math.min(closest, d)
        }
      }
    }
    console.log(
      `nearest pitch to a lane centreline: ${closest.toFixed(2)} m from its ` +
        `keep-out circle (lane core is ${LANE_CORE_HALF} m either side)`,
    )
    expect(closest).toBeGreaterThan(LANE_CORE_HALF)
  })

  it('publishes the lanes to the navigation graph', () => {
    // Negative control for the navigation half of the fill: if the lanes stop
    // being published as footways, the crowd stops using them and this fails.
    const ways = veliExtraWays()
    for (const lane of lanes) {
      const found = ways.some((way) =>
        way.points.some((p) => Math.hypot(p[0] - lane[0][0], p[1] - lane[0][1]) < 0.01),
      )
      expect(found).toBe(true)
    }
    // And nothing left pointing at the park's old spine: every way has to end
    // on ground this site still owns. The dance floor counts: it is on Party
    // Side now and has its own way, from the bridge's far foot onto the floor.
    for (const way of ways) {
      const last = way.points[way.points.length - 1]
      const onPark = way.points.some((p) => isInsidePark(p[0], p[1]))
      const onMaidan = isOnMaidan(last[0], last[1], -4)
      const onWalkway = distanceToWalkway(...W(last[0], last[1])) <= WALKWAY_HALF
      const onFloor = isOnDanceFloor(last[0], last[1])
      expect(onPark || onMaidan || onWalkway || onFloor).toBe(true)
    }
  })

  it('lets a person under the tree reach the palm walkway', () => {
    // The user's walk-through, as a flood fill on a 1 m lattice through the real
    // `canStand`. Not a straight-line test: a maze would pass that.
    // THE TARGET MOVED WITH THE PARK. It used to be 3 m past the ground's east
    // edge at the trunk's own latitude; the park's arm stands there now, so the
    // walk has to come out through `FAR_LANE` — which is the whole point of
    // keeping that lane clear, and this is the fill that proves you can.
    //
    // THE START MOVED WITH THE TREE. `TREE` is the surveyed tree; the rain tree
    // people stand under is at `RAIN_TREE` now, 66 m further west, and the old
    // spot is inside the carnival's fenced bumper-car arena. The walk passes
    // the fair, through the corridor kept free round it.
    const start: readonly [number, number] = [RAIN_TREE[0] + 8, RAIN_TREE[1]]
    const target = W(MAIDAN.eastAt(FAR_LANE_PROMENADE_Z) + 3, FAR_LANE_PROMENADE_Z)
    const box = {
      minX: V(RAIN_TREE[0] - 4, RAIN_TREE[1])[0],
      maxX: MAIDAN.eastAt(MAIDAN.south) + 8,
      minZ: MAIDAN.north - 6,
      maxZ: FAR_LANE_PROMENADE_Z + 6,
    }
    const seen = new Set<string>()
    const queue: [number, number][] = [[Math.round(start[0]), Math.round(start[1])]]
    seen.add(`${queue[0][0]},${queue[0][1]}`)
    let reached = false
    const goal = [Math.round(target[0]), Math.round(target[1])]
    while (queue.length > 0) {
      const [x, z] = queue.pop() as [number, number]
      if (Math.abs(x - goal[0]) <= 1 && Math.abs(z - goal[1]) <= 1) {
        reached = true
        break
      }
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx
        const nz = z + dz
        const v = V(nx, nz)
        if (v[0] < box.minX || v[0] > box.maxX || v[1] < box.minZ || v[1] > box.maxZ) continue
        const key = `${nx},${nz}`
        if (seen.has(key)) continue
        seen.add(key)
        if (!nav.canStand(nx, nz)) continue
        queue.push([nx, nz])
      }
    }
    expect(reached).toBe(true)
    console.log(`tree -> palm walkway: reachable across ${seen.size} m2 of open ground`)
  })
})

describe('food and ice-cream stalls along the edge', () => {
  it('stands thirteen pitches, food and ice cream only', () => {
    // Negative control for the frontage: if the 'maidan' ring is dropped from
    // the stall kit or from the scene's default rings, this is zero.
    expect(frontage.length).toBeGreaterThanOrEqual(12)
    const runs = maidanStallRuns()
    // Three runs of four, spread down the 97 m of the park's inner edge that
    // lies south of the canal arm and north of the far lane, with 22.7 m of
    // open ground between runs so the boundary stays approachable.
    expect(runs.length).toBe(3)
    expect(runs.every((r) => r.pitches.length === 4)).toBe(true)
    expect(runs.filter((r) => r.van !== null).length).toBe(1)
    const trades = new Set(frontage.map((s) => s.kind))
    for (const trade of trades) {
      // Food and ice cream only (kulfi took the chai slot: mostly ice cream).
      expect(['tea', 'snacks', 'corn', 'icecream', 'cottoncandy', 'kulfi']).toContain(trade)
    }
    expect(trades.has('icecream')).toBe(true)
    expect(frontage.some((s) => s.van)).toBe(true)
    console.log(
      `frontage: ${frontage.length} pitches in ${runs.length} runs — ` +
        [...trades].sort().join(', '),
    )
  })

  it('stands on the park\'s inner edge, on open ground, off the promenade', () => {
    /*
     * The re-seat, stated as the three things it has to be at once: on this
     * ground, set back from the PARK (not from the walkway, which is 17 m away
     * now), and nowhere near the promenade.
     */
    let nearestPark = Infinity
    for (const site of frontage) {
      expect(isOnMaidan(site.position.x, site.position.z)).toBe(true)
      expect(isInsidePark(site.position.x, site.position.z)).toBe(false)
      const west = parkWestEdgeAt(site.position.z)
      expect(west).not.toBeNull()
      // The whole pitch, frame and all, stands clear of the park's boundary.
      const k = stallKeepOut(site)
      const setback = (west as number) - site.position.x
      expect(setback).toBeGreaterThanOrEqual(FRONTAGE_SETBACK - 0.65)
      nearestPark = Math.min(nearestPark, setback - k.radius)
      const w = W(k.x, k.z)
      expect(distanceToWalkway(w[0], w[1])).toBeGreaterThan(WALKWAY_HALF + k.radius)
    }
    console.log(
      `frontage: nearest pitch footprint to the park boundary ` +
        `${nearestPark.toFixed(2)} m (clearance kept off the hedge is ` +
        `${PARK_CLEARANCE.toFixed(2)} m)`,
    )
    expect(nearestPark).toBeGreaterThan(PARK_CLEARANCE)
  })

  it('does not clash with anything already standing', () => {
    // Against the bazaar under the tree, and against the palm walkway's own
    // furniture, which the client listed as not to be touched.
    for (const site of frontage) {
      const k = stallKeepOut(site)
      for (const other of bazaar) {
        const o = stallKeepOut(other)
        expect(Math.hypot(k.x - o.x, k.z - o.z)).toBeGreaterThan(k.radius + o.radius + 2)
      }
    }
    const w = frontage.map((s) => {
      const k = stallKeepOut(s)
      const p = W(k.x, k.z)
      return { x: p[0], z: p[1], r: k.radius }
    })
    let closestPalm = Infinity
    let closestHedge = Infinity
    for (const solid of buildFestivalSolids()) {
      const c = solidCentre(solid)
      if (solid.tag === 'palm' || solid.tag === 'railing') {
        for (const s of w) {
          closestPalm = Math.min(closestPalm, Math.hypot(c[0] - s.x, c[1] - s.z) - s.r)
        }
      } else if (solid.tag === 'wall') {
        // The promenade's clipped hedge, which is the closest thing of all to
        // this frontage line and is the walkway's, not ours.
        for (const s of w) {
          closestHedge = Math.min(closestHedge, Math.hypot(c[0] - s.x, c[1] - s.z) - s.r)
        }
      }
    }
    expect(closestPalm).toBeGreaterThan(2)
    expect(closestHedge).toBeGreaterThan(1)
    console.log(
      `nearest walkway palm or railing to a frontage pitch: ${closestPalm.toFixed(1)} m; ` +
        `nearest hedge or wall: ${closestHedge.toFixed(1)} m`,
    )
  })

  it('packs each run without the pitches intersecting', () => {
    for (let i = 0; i < frontage.length; i += 1) {
      for (let j = i + 1; j < frontage.length; j += 1) {
        const a = stallKeepOut(frontage[i])
        const b = stallKeepOut(frontage[j])
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(Math.max(a.radius, b.radius))
      }
    }
  })

  it('faces its counters at the tree and the open ground', () => {
    /*
     * The user's words: "facing the tree and the open ground". On this line
     * they are one direction, and this asserts both halves separately rather
     * than trusting that they coincide — a row re-seated onto the park's other
     * edge would pass the first half and fail the second.
     */
    for (const site of frontage) {
      // `stallBasis`: forward = (sin yaw, cos yaw). West is -x.
      expect(Math.sin(site.yaw)).toBeLessThan(-0.99)
      expect(Math.abs(Math.cos(site.yaw))).toBeLessThan(0.05)
      // And west of here really is the trunk and open ground, not the park:
      // every metre from the counter to the trunk's longitude is standable.
      for (let x = site.position.x - 2; x > TREE.x + 20; x -= 1) {
        expect(isInsidePark(x, site.position.z)).toBe(false)
      }
      expect(site.position.x).toBeGreaterThan(TREE.x)
    }
    const mid = frontage[Math.floor(frontage.length / 2)]
    console.log(
      `counters face due west; the trunk is ${Math.hypot(
        mid.position.x - TREE.x,
        mid.position.z - TREE.z,
      ).toFixed(0)} m that way from the middle of the row`,
    )
  })
})

/**
 * Points well inside the OPEN ground, for the wear assertions.
 *
 * 8 m in from every edge the apron has — including, now, the park's inner edge,
 * which is a new edge of this ground and which the apron feathers out over the
 * same 3.5 m as the others. Sampling on the old rectangle's interior would have
 * put a third of these points on the park's lawn, where the festival ground's
 * wear is correctly absent, and the assertion would have read as a regression.
 */
function interiorSamples(): [number, number][] {
  const out: [number, number][] = []
  for (let z = MAIDAN.north + 8; z <= MAIDAN.south - 8; z += 6) {
    for (let x = MAIDAN.west + 6; x <= MAIDAN.eastAt(z) - 6; x += 4) {
      if (!isOnMaidan(x, z, 8)) continue
      out.push([x, z])
    }
  }
  return out
}

describe('flat grass or packed earth matching the ground around the tree', () => {
  const field = bakeGroundField()
  const wearAt = (vx: number, vz: number) => {
    const w = W(vx, vz)
    return sampleField(field, w[0], w[1]).wear
  }

  it('wears the whole festival ground down to packed earth', () => {
    // NEGATIVE CONTROL. Delete the apron block from `detail/groundField` and
    // these interior samples collapse to the bare desire-line value, which is
    // far below the floor asserted here. The control point is open ground on
    // the same terrain fill well outside the apron and off every desire line,
    // so the assertion is a CONTRAST and not an absolute: a change that raised
    // the wear everywhere would not pass it.
    const interior = interiorSamples().map((p) => wearAt(p[0], p[1]))
    const lowest = Math.min(...interior)
    const mean = interior.reduce((a, b) => a + b, 0) / interior.length
    // 50 m south of the ground, on the same grass, off every line.
    const control = wearAt(MAIDAN.west + 12, MAIDAN.south + 46)
    console.log(
      `festival ground wear: mean ${mean.toFixed(2)}, lowest ${lowest.toFixed(2)}; ` +
        `control grass off the ground ${control.toFixed(2)}`,
    )
    expect(lowest).toBeGreaterThan(MAIDAN_WEAR - 0.1)
    expect(mean).toBeGreaterThan(control + 0.4)
  })

  it('cuts the walking lanes as bare earth across it', () => {
    // The lanes have to be VISIBLE against the apron or they are not lanes.
    //
    // Compared against the open ground BETWEEN the worn lines: the lanes and
    // the tree-to-frontage line cover half of what is left of this field, so a
    // mean over all of it would be comparing the lanes with themselves.
    const lines = [...maidanLanes(), [[MAIDAN.west - 4, TREE.z], [MAIDAN.eastAt(TREE.z), TREE.z]] as const]
    const offLines = (x: number, z: number) =>
      lines.every((line) =>
        line.slice(1).every((b, i) => {
          const a = line[i]
          const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
          const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)))
          return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) > LANE_CORE_HALF + 3.5
        }),
      )
    const apron = interiorSamples().filter((p) => offLines(p[0], p[1])).map((p) => wearAt(p[0], p[1]))
    expect(apron.length).toBeGreaterThan(5)
    const apronMean = apron.reduce((a, b) => a + b, 0) / apron.length
    // As DRAWN, not as baked: `detail/groundShader` paints wear through this
    // curve, so two values above 0.74 look the same however far apart they are.
    const drawn = (w: number) => {
      const t = Math.max(0, Math.min(1, (w * 1.15 - 0.26) / (0.74 - 0.26)))
      return t * t * (3 - 2 * t)
    }
    for (const lane of maidanLanes()) {
      // Mid-lane, where nothing else reaches: `lane[2]` is the halfway point.
      const mid = lane[2]
      const on = wearAt(mid[0], mid[1])
      expect(on).toBeGreaterThan(apronMean + 0.15)
      expect(drawn(on)).toBeGreaterThan(drawn(apronMean) + 0.5)
      expect(on).toBeGreaterThanOrEqual(LANE_WEAR - 0.02)
      // And the lane is a strip, not a wash: 5 m off it the ground is apron
      // again (or the desire line that happens to run there, which is why this
      // only asserts it is not still at full lane value).
      expect(wearAt(mid[0], mid[1] + LANE_CORE_HALF + 5)).toBeLessThan(LANE_WEAR)
    }
  })

  it('leaves the ground around the tree alone', () => {
    // The client listed the tree first under "do not touch". The apron starts
    // 23.1 m east of the trunk and feathers OUTWARDS over 3.5 m, so it must not
    // have reached back under the crown at all. Unchanged by the park's return:
    // the park took ground off the apron's EAST side, not its west.
    const justWestOfTheApron = wearAt(MAIDAN.west - MAIDAN_WEAR_FEATHER - 2, TREE.z - 20)
    expect(justWestOfTheApron).toBeLessThan(0.1)
    // The trunk's own root plate and the busiest desire line in the scene are
    // both still there, untouched by this change. Measured off the TRUNK,
    // which moved ~64 m west of the frame anchor `TREE` (RAIN_TREE_SHIFT): the
    // root plate went with it, and nothing is worn where the trunk used to be.
    const underTree = wearAt(RAIN_TREE_AT.x + 4, RAIN_TREE_AT.z + 4)
    expect(underTree).toBeGreaterThan(0.6)
    expect(RAIN_TREE_AT.x).toBeLessThan(TREE.x - 25)
    const westOfTree = wearAt(RAIN_TREE_AT.x - 40, RAIN_TREE_AT.z - 30)
    expect(westOfTree).toBeLessThan(MAIDAN_WEAR)
    console.log(
      `wear 5.5 m west of the apron edge: ${justWestOfTheApron.toFixed(3)} ` +
        `(the apron does not bleed back towards the tree)`,
    )
  })

  it('still bakes in one pass at startup', () => {
    // REPORTED, and only loosely bounded. The module's own note measures 112 ms
    // cold and 34 ms warmed on a quiet machine; this one has had several agents
    // building at once all afternoon and the same bake has come back anywhere
    // between 167 ms and 640 ms, so a tight wall-clock assertion here would
    // only ever fail for the load. What the bound is actually for is catching
    // an order-of-magnitude change: the apron is ONE ring with four edges and
    // an AABB reject, against the ~70 segment tests a hatching of parallel
    // desire lines over 5 200 m2 would have cost every one of 65 536 texels.
    console.log(`ground bake: ${field.buildMs} ms for ${field.size * field.size} texels`)
    expect(field.buildMs).toBeLessThan(4000)
  })
})

describe('what the fill costs', () => {
  it('adds the frontage triangles and no draw call', () => {
    // MEASURED, not claimed, and these are triangles and not frames: no phone
    // has ever run this project, so there is no frame rate here to report.
    //
    // Draw calls are unchanged by construction. The frontage is built by the
    // same `Stalls` component as the bazaar, whose group is a fixed eight draw
    // calls whatever the stall count, and the festival ground itself draws
    // nothing at all — its surface is the terrain's own fill and its wear and
    // its lanes are channels in a texture that is baked either way.
    const before = buildStalls(stallSites(['veli']), 3112)
    const after = buildStalls(stallSites(['veli', 'maidan']), 3112)
    const added = after.triangles - before.triangles
    console.log(
      `market triangles: bazaar alone ${before.triangles}, with the frontage ` +
        `${after.triangles} (+${added}, +${((100 * added) / before.triangles).toFixed(0)} %) ` +
        `for ${frontage.length} pitches; draw calls unchanged at 8`,
    )
    expect(added).toBeGreaterThan(0)
    // Half the bazaar's pitches, so comfortably under its triangle count.
    expect(added).toBeLessThan(before.triangles)
  })
})
