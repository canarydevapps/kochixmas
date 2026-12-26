/**
 * THE BOUNDARY FENCE.
 *
 * One fence round each land's dry sides, ending at the water at both ends, with
 * no gate (Tree Side's south end is water now). These tests hold the things a fence
 * exists for and the ways it could quietly stop doing them:
 *
 *   - it is one unbroken line from water to water, open only at its gates;
 *   - each gate lines up with something real to walk to;
 *   - every post is on dry land, well clear of the shore, and inside nothing;
 *   - a body cannot get through it, or round its ends, anywhere but a gate;
 *   - the spawn, the bridge landings, the jetty and the whole crowd are inside;
 *   - the player bounds reach it, so the fence -- not an invisible line -- is
 *     what stops you;
 *   - it costs four draw calls and a bounded number of triangles.
 */

import { describe, expect, it } from 'vitest'

import { LAND_CORE, LAND_EDGE, onLand } from '../../src/world/city/extent'
import { CHANNEL_SOUTH_BANK_Z, JETTY, RAIN_TREE, TREE, WALKWAY } from '../../src/world/marine/composition'
import {
  END_GAP,
  FENCE,
  FENCE_DIMENSIONS,
  FENCE_LANDS,
  FENCE_REACH,
  fencedLandAt,
  fenceSolids,
  insideFence,
  overWater,
  type FenceLand,
} from '../../src/world/fence/plan'
import { BOARD_TRIANGLES, POST_TRIANGLES, buildFenceInstances } from '../../src/world/fence/build'
import {
  BRIDGE_APPROACH_FEET,
  BRIDGE_NAV,
  PLAY_BOUNDS,
  buildFestivalSolids,
  inBridgeCorridor,
  inWater,
  type Solid,
} from '../../src/world/navigation/festivalSolids'
import { PLAYER_RADIUS, buildPlayerNav, createPlayerMove } from '../../src/world/navigation/playerNav'
import { carnivalSolids } from '../../src/world/carnival/site'
import { columbusSolids } from '../../src/world/columbus/site'
import { createCrowd, stepCrowd } from '../../src/world/crowd/behaviours'
import { overlookDeckHeightAt } from '../../src/world/marine/overlook/site'
import { stallKeepOut, stallSites } from '../../src/world/shops/stallLayout'
import { veliToWorld } from '../../src/world/veli/frame'
import { TREE as PARK_TREE } from '../../src/world/veli/park/site'

type P = readonly [number, number]

const solids = buildFestivalSolids()
/** The boundary fence's own solids. The carnival and the Columbus ride have safety fences too, same tag. */
const boundary = new Set(fenceSolids().map((s) => JSON.stringify(s)))
const others = solids.filter((s) => !boundary.has(JSON.stringify(s)) && s.tag !== 'shore')

function distanceTo(s: Solid, x: number, z: number): number {
  if (s.kind === 'circle') return Math.hypot(x - s.x, z - s.z) - s.r
  if (s.kind === 'capsule') {
    const ex = s.bx - s.ax
    const ez = s.bz - s.az
    const l2 = ex * ex + ez * ez
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - s.ax) * ex + (z - s.az) * ez) / l2)) : 0
    return Math.hypot(x - (s.ax + ex * t), z - (s.az + ez * t)) - s.r
  }
  const rx = x - s.x
  const rz = z - s.z
  const du = Math.max(0, Math.abs(rx * s.cu + rz * s.su) - s.hu)
  const dv = Math.max(0, Math.abs(-rx * s.su + rz * s.cu) - s.hv)
  return Math.hypot(du, dv)
}

/** Distance from a point to the nearest bay of a fence (gates excluded). */
function distanceToFence(land: FenceLand, x: number, z: number): number {
  let best = Infinity
  for (let i = 0; i + 1 < land.posts.length; i += 1) {
    if (land.open[i]) continue
    const a = land.posts[i]
    const b = land.posts[i + 1]
    best = Math.min(best, distanceTo({ kind: 'capsule', tag: 'fence', ax: a.x, az: a.z, bx: b.x, bz: b.z, r: 0 }, x, z))
  }
  return best
}

/** Distance from a point to the shoreline ring of the land. */
function distanceToLandEdge(x: number, z: number): number {
  let best = Infinity
  for (let i = 0, j = LAND_EDGE.length - 1; i < LAND_EDGE.length; j = i, i += 1) {
    const a = LAND_EDGE[j]
    const b = LAND_EDGE[i]
    best = Math.min(best, distanceTo({ kind: 'capsule', tag: 'shore', ax: a[0], az: a[1], bx: b[0], bz: b[1], r: 0 }, x, z))
  }
  return best
}

/** Every point along a fence's bays at `step` metres, with the inward normal there. */
function samples(land: FenceLand, step: number): { x: number; z: number; nx: number; nz: number }[] {
  const out: { x: number; z: number; nx: number; nz: number }[] = []
  for (let i = 0; i + 1 < land.posts.length; i += 1) {
    if (land.open[i]) continue
    const a = land.posts[i]
    const b = land.posts[i + 1]
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    let nx = -(b.z - a.z) / len
    let nz = (b.x - a.x) / len
    if (nx * land.inward[i][0] + nz * land.inward[i][1] < 0) {
      nx = -nx
      nz = -nz
    }
    for (let s = 0; s < len; s += step) {
      const t = s / len
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, nx, nz })
    }
  }
  return out
}

describe('the two lands', () => {
  it('holds the rain tree, its whole crown and its bazaar well inside Tree Side', () => {
    // The client's own cell on the aerial map (grid D10: x -100..-80, z -120..-100).
    expect(RAIN_TREE[0]).toBeCloseTo(-88, 6)
    expect(RAIN_TREE[1]).toBeCloseTo(-108, 6)
    // The crown is a kept site, so the land -- and the fence with it -- grew
    // west to take it: no post stands under the crown's rim.
    const posts = FENCE.treeSide.posts
    const rim = PARK_TREE.halfSpread
    let nearestPost = Infinity
    for (const p of posts) {
      nearestPost = Math.min(nearestPost, Math.hypot(p.x - RAIN_TREE[0], p.z - RAIN_TREE[1]))
    }
    expect(nearestPost).toBeGreaterThan(rim)
    // Every pitch of the ring and the lane is inside, 10 m or more off a post.
    for (const site of stallSites(['veli'])) {
      const k = stallKeepOut(site)
      const [x, z] = veliToWorld(k.x, k.z)
      expect(fencedLandAt(x, z)).toBe('treeSide')
      for (const p of posts) expect(Math.hypot(p.x - x, p.z - z) - k.radius).toBeGreaterThan(10)
      // And well back from the canal's Tree Side wall.
      expect(z - k.radius - CHANNEL_SOUTH_BANK_Z).toBeGreaterThan(10)
    }
  })

  it('fences Tree Side south of the canal and Party Side north of it, separately', () => {
    expect(FENCE_LANDS.map((l) => l.id)).toEqual(['treeSide', 'partySide'])
    // Tree Side holds the rain tree; Party Side the bridge's far landing.
    expect(fencedLandAt(RAIN_TREE[0], RAIN_TREE[1])).toBe('treeSide')
    expect(fencedLandAt(BRIDGE_NAV.x, BRIDGE_APPROACH_FEET.north - 2)).toBe('partySide')
    // And they do not overlap anywhere on dry ground.
    for (let x = LAND_CORE.minX; x <= LAND_CORE.maxX; x += 4) {
      for (let z = LAND_CORE.minZ; z <= LAND_CORE.maxZ; z += 4) {
        if (inWater(x, z)) continue
        expect(insideFence('treeSide', x, z) && insideFence('partySide', x, z)).toBe(false)
      }
    }
  })

  it('is big: each run stands within a few metres of the guaranteed land, as asked', () => {
    for (const land of FENCE_LANDS) {
      const xs = land.posts.map((p) => p.x)
      expect(Math.min(...xs) - LAND_CORE.minX).toBeLessThan(10)
    }
    // Tree Side has no south run: its fence comes straight down to the south
    // frontage's water (the south end of the land was cut away, 2026-12-24).
    const treeEnd = FENCE.treeSide.posts[FENCE.treeSide.posts.length - 1]
    expect(overWater(treeEnd.x, treeEnd.z + 1)).toBe(true)
    expect(treeEnd.z).toBeGreaterThan(WALKWAY[0][1])
    expect(Math.min(...FENCE.partySide.posts.map((p) => p.z)) - LAND_CORE.minZ).toBeLessThan(10)
  })

  it('is not a ruled rectangle: the line wanders, bends and jogs', () => {
    for (const land of FENCE_LANDS) {
      // Along the west run, the posts' x spreads over more than a metre.
      const west = land.posts.filter((p) => p.x < LAND_CORE.minX + 20)
      const xs = west.map((p) => p.x)
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(1)
      // And the turn between consecutive bays is never a hard angle except at
      // the corner, where it is spread over several bends.
      let maxTurn = 0
      for (let i = 1; i + 1 < land.posts.length; i += 1) {
        const a = land.posts[i - 1]
        const b = land.posts[i]
        const c = land.posts[i + 1]
        const t1 = Math.atan2(b.z - a.z, b.x - a.x)
        const t2 = Math.atan2(c.z - b.z, c.x - b.x)
        let d = Math.abs(t2 - t1)
        if (d > Math.PI) d = 2 * Math.PI - d
        maxTurn = Math.max(maxTurn, d)
      }
      expect(maxTurn).toBeLessThan((70 * Math.PI) / 180)
    }
  })
})

describe('closed except at the gates', () => {
  it('runs from water to water with no gap but its gateways', () => {
    for (const land of FENCE_LANDS) {
      const { posts, open, gates } = land
      // Bays are bay-sized: nothing longer than a gate, nothing missing.
      for (let i = 0; i + 1 < posts.length; i += 1) {
        const gap = Math.hypot(posts[i + 1].x - posts[i].x, posts[i + 1].z - posts[i].z)
        if (open[i]) {
          expect(gap).toBeGreaterThan(FENCE_DIMENSIONS.gateWidth)
          expect(gap).toBeLessThan(FENCE_DIMENSIONS.gateWidth + 0.5)
        } else {
          expect(gap).toBeGreaterThan(1)
          expect(gap).toBeLessThan(3.05)
        }
      }
      expect(open.filter(Boolean).length).toBe(gates.length)
      // Both ends stand on land a hand's width from the water, and the end's
      // reach runs on into it.
      for (const [post, reach] of [
        [posts[0], land.endReach[0]],
        [posts[posts.length - 1], land.endReach[1]],
      ] as const) {
        expect(overWater(post.x, post.z)).toBe(false)
        expect(overWater(reach[0], reach[1])).toBe(true)
        expect(Math.hypot(reach[0] - post.x, reach[1] - post.z)).toBeGreaterThan(END_GAP)
      }
    }
  })

  it('hands navigation a solid for every bay and both end reaches, and none across a gate', () => {
    const fence = fenceSolids()
    // Every 'fence' solid but the two rides' own safety fences, so a stray or
    // left-over run of the boundary still fails here.
    const rides = new Set([...carnivalSolids(), ...columbusSolids()].map((s) => JSON.stringify(s)))
    const inTable = solids.filter((s) => s.tag === 'fence' && !rides.has(JSON.stringify(s)))
    expect(inTable).toEqual(fence)
    for (const land of FENCE_LANDS) {
      for (const gate of land.gates) {
        const c = gate.centre
        for (const s of inTable) expect(distanceTo(s, c[0], c[1])).toBeGreaterThan(1.8)
      }
    }
  })
})

describe('the gates', () => {
  it('are gone: Tree Side closes from the canal to the frontage water with no gap', () => {
    // The old gate stood where the promenade ran out to the south. The
    // promenade now turns the corner along the new south shore instead, so
    // there is nothing for a gate to line up with and the fence is closed.
    expect(FENCE_LANDS.flatMap((l) => l.gates)).toEqual([])
    expect(FENCE.treeSide.open.some(Boolean)).toBe(false)
  })

  it('leaves the whole walkway, south frontage included, inside Tree Side', () => {
    for (const p of WALKWAY) {
      if (p[1] < BRIDGE_APPROACH_FEET.south) continue
      expect(insideFence('treeSide', p[0], p[1]), `(${p[0]}, ${p[1]})`).toBe(true)
      expect(distanceToFence(FENCE.treeSide, p[0], p[1])).toBeGreaterThan(10)
    }
  })

  it('stand as a taller, heavier pair', () => {
    for (const land of FENCE_LANDS) {
      for (const gate of land.gates) {
        expect(land.posts[gate.a].gate).toBe(true)
        expect(land.posts[gate.b].gate).toBe(true)
        expect(land.open[gate.a]).toBe(true)
        expect(gate.b).toBe(gate.a + 1)
      }
      expect(land.posts.filter((p) => p.gate).length).toBe(land.gates.length * 2)
    }
    expect(FENCE_DIMENSIONS.gatePostHeight).toBeGreaterThan(FENCE_DIMENSIONS.postHeight + 0.5)
  })
})

describe('where the posts stand', () => {
  it('on dry land, at least 6 m in from the shoreline, except the two ends at the water', () => {
    for (const land of FENCE_LANDS) {
      land.posts.forEach((p, i) => {
        expect(onLand(p.x, p.z)).toBe(true)
        expect(inWater(p.x, p.z)).toBe(false)
        expect(distanceToLandEdge(p.x, p.z)).toBeGreaterThan(6)
        // Only the end posts are anywhere near water.
        if (i > 0 && i < land.posts.length - 1) {
          let near = false
          for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
            if (inWater(p.x + Math.cos(a) * 1.5, p.z + Math.sin(a) * 1.5)) near = true
          }
          expect(near).toBe(false)
        }
      })
    }
  })

  it('inside nothing else: every bay is clear of every other solid by a body width', () => {
    for (const land of FENCE_LANDS) {
      // Broad phase: only solids with any part within 40 m of a post.
      const near = others.filter((o) =>
        land.posts.some((p) => distanceTo(o, p.x, p.z) < 40),
      )
      for (const s of samples(land, 0.5)) {
        for (const o of near) {
          expect(distanceTo(o, s.x, s.z)).toBeGreaterThan(PLAYER_RADIUS * 2)
        }
      }
    }
  })

  it('inside the player bounds, so the fence and not an invisible line is the edge', () => {
    expect(PLAY_BOUNDS.minX).toBeLessThan(FENCE_REACH.minX - 1)
    expect(PLAY_BOUNDS.minZ).toBeLessThan(FENCE_REACH.minZ - 1)
    expect(PLAY_BOUNDS.maxZ).toBeGreaterThan(FENCE_REACH.maxZ + 1)
  })
})

describe('solid', () => {
  const nav = buildPlayerNav()
  const out = createPlayerMove()

  it('stops a sprinting player everywhere along it, head on, from inside', () => {
    const escaped: string[] = []
    let tried = 0
    let total = 0
    for (const land of FENCE_LANDS) {
      for (const s of samples(land, 1.3)) {
        total += 1
        let x = s.x + s.nx * 1.5
        let z = s.z + s.nz * 1.5
        if (!nav.canStand(x, z, PLAYER_RADIUS)) continue
        tried += 1
        for (let i = 0; i < 60; i += 1) {
          nav.move(x, z, -s.nx * (5.4 / 60), -s.nz * (5.4 / 60), PLAYER_RADIUS, out)
          x = out.x
          z = out.z
        }
        // Still on the inside of the line.
        if ((x - s.x) * s.nx + (z - s.z) * s.nz < 0) escaped.push(`${land.id} at (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`)
      }
    }
    expect(escaped).toEqual([])
    // Not vacuous: the inside of the fence is open ground nearly everywhere.
    expect(tried).toBeGreaterThan(total * 0.95)
  })

  it('cannot be slipped round at either end', () => {
    for (const land of FENCE_LANDS) {
      for (const [k, reach] of [
        [0, land.endReach[0]],
        [land.posts.length - 1, land.endReach[1]],
      ] as const) {
        const post = land.posts[k]
        const n = land.inward[k]
        // Walk along the shore, from just inside the end post, outward across it.
        const along: P = [-n[0], -n[1]]
        let x = post.x + n[0] * 1.2 + (reach[0] - post.x) * 0.4
        let z = post.z + n[1] * 1.2 + (reach[1] - post.z) * 0.4
        if (!nav.canStand(x, z, PLAYER_RADIUS)) {
          x = post.x + n[0] * 1.2
          z = post.z + n[1] * 1.2
        }
        for (let i = 0; i < 120; i += 1) {
          nav.move(x, z, along[0] * 0.09, along[1] * 0.09, PLAYER_RADIUS, out)
          x = out.x
          z = out.z
        }
        expect((x - post.x) * n[0] + (z - post.z) * n[1]).toBeGreaterThan(0)
      }
    }
  })

  it('is a low wall to the camera, so the lens looks over it', async () => {
    const { SOLID_CAMERA_HEIGHT } = await import('../../src/world/avatar/camera/worldObstacles')
    expect(SOLID_CAMERA_HEIGHT.fence).toBeGreaterThan(1)
    expect(SOLID_CAMERA_HEIGHT.fence).toBeLessThan(1.7)
  })
})

describe('everything that belongs inside is inside', () => {
  it('the spawn, both bridge landings and the jetty root', () => {
    const spawn: P = [RAIN_TREE[0], RAIN_TREE[1] + 44]
    const checks: [string, P, 'treeSide' | 'partySide'][] = [
      ['spawn', spawn, 'treeSide'],
      ['bridge south landing', [BRIDGE_NAV.x, BRIDGE_APPROACH_FEET.south], 'treeSide'],
      ['bridge north landing', [BRIDGE_NAV.x, BRIDGE_APPROACH_FEET.north], 'partySide'],
      ['jetty root', [JETTY[0][0], JETTY[0][1]], 'treeSide'],
      ['jetty head', [JETTY[1][0], JETTY[1][1]], 'treeSide'],
    ]
    for (const [name, p, land] of checks) {
      expect(insideFence(land, p[0], p[1]), name).toBe(true)
      // And none of them is anywhere near the fence.
      expect(distanceToFence(FENCE[land], p[0], p[1]), name).toBeGreaterThan(30)
    }
  })

  it('the whole crowd, over two simulated minutes', () => {
    const world = createCrowd({ count: 880, centerX: TREE[0], centerZ: TREE[1] })
    world.density = 1
    world.phase = 0.55
    const outside: string[] = []
    for (let i = 0; i < 60 * 120; i += 1) {
      stepCrowd(world, 1 / 60)
      if (i % 120 !== 0) continue
      for (const a of world.agents) {
        if (!a.visible) continue
        if (fencedLandAt(a.x, a.z)) continue
        // The bridge and its viewing bays are between the two lands.
        if (inBridgeCorridor(a.x, a.z, 0.5) || overlookDeckHeightAt(BRIDGE_NAV, a.x, a.z) !== null) continue
        outside.push(`(${a.x.toFixed(1)}, ${a.z.toFixed(1)})`)
      }
    }
    expect(outside.slice(0, 5)).toEqual([])
  }, 120_000)
})

describe('cost', () => {
  it('is four instanced meshes and a bounded triangle count', () => {
    const lands = buildFenceInstances()
    expect(lands.length).toBe(2)
    let triangles = 0
    for (const land of lands) {
      expect(land.posts.count).toBeGreaterThan(20)
      expect(land.boards.count).toBeGreaterThan(50)
      expect(land.posts.matrices.length).toBe(land.posts.count * 16)
      expect(land.boards.colors.length).toBe(land.boards.count * 3)
      for (const v of land.posts.matrices) expect(Number.isFinite(v)).toBe(true)
      for (const v of land.boards.matrices) expect(Number.isFinite(v)).toBe(true)
      triangles += land.posts.count * POST_TRIANGLES + land.boards.count * BOARD_TRIANGLES
    }
    expect(triangles).toBeLessThan(40_000)
  })

  it('is deterministic', () => {
    const a = buildFenceInstances()
    const b = buildFenceInstances()
    expect(Array.from(a[0].boards.matrices.slice(0, 64))).toEqual(Array.from(b[0].boards.matrices.slice(0, 64)))
  })
})
