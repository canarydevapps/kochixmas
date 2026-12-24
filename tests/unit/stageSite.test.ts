/**
 * THE MAIN STAGE STANDS ON DRY LAND, WITH ROOM IN FRONT OF IT FOR A CROWD.
 *
 * Reported 2026-12-24: the stage was drawn in the canal. `stage/site.ts` put it
 * at world (-84, -148), which was dry bank before the canal rebuild (bd1abd5)
 * re-cut `CHANNEL` to z -171..-145 and so sat 3 m inside the water. These pin
 * the fix: the deck and the standing room in front of it are on Tree Side's
 * fenced land, off the water, clear of every solid, and away from the tree,
 * the stalls, the effigy and the bridge — and everything that reads the site
 * (the solid, the passport stamp, the photo spot) follows it.
 */
import { describe, expect, it } from 'vitest'
import { buildFestivalSolids, type Solid } from '../../src/world/navigation/festivalSolids'
import { PLAYER_RADIUS, buildPlayerNav } from '../../src/world/navigation/playerNav'
import { overWater, insideFence } from '../../src/world/fence/plan'
import { onLand } from '../../src/world/city/extent'
import { BRIDGE, CHANNEL_SOUTH_BANK_Z, TREE } from '../../src/world/marine/composition'
import {
  PAPPANJI_SITE,
  STAGE_AUDIENCE,
  STAGE_SITE,
  STAGE_SITE_YAW,
  siteWorldPosition,
  stageSiteToWorld,
} from '../../src/world/stage/site'
import { PAPPANJI_KEEP_OUT_RADIUS, STAGE_DEPTH, STAGE_WIDTH } from '../../src/world/stage/audienceZones'
import { landmarkById } from '../../src/world/passport/landmarks'
import { PHOTO_SPOTS } from '../../src/world/photospots/sites'
import { STAR_SPOTS } from '../../src/world/starhunt/spots'

const solids = buildFestivalSolids()
const nav = buildPlayerNav()
const stageWorld = siteWorldPosition(STAGE_SITE)

/** Penetration of a disc at (x, z) into one solid, metres (0 if clear). */
function penetration(s: Solid, x: number, z: number, radius: number): number {
  if (s.kind === 'circle') return Math.max(0, s.r + radius - Math.hypot(x - s.x, z - s.z))
  if (s.kind === 'capsule') {
    const ex = s.bx - s.ax
    const ez = s.bz - s.az
    const len2 = ex * ex + ez * ez
    let t = len2 > 0 ? ((x - s.ax) * ex + (z - s.az) * ez) / len2 : 0
    t = Math.max(0, Math.min(1, t))
    return Math.max(0, s.r + radius - Math.hypot(x - (s.ax + ex * t), z - (s.az + ez * t)))
  }
  const rx = x - s.x
  const rz = z - s.z
  const lu = rx * s.cu + rz * s.su
  const lv = -rx * s.su + rz * s.cu
  const du = Math.max(0, Math.abs(lu) - s.hu)
  const dv = Math.max(0, Math.abs(lv) - s.hv)
  if (du === 0 && dv === 0) return radius + Math.min(s.hu - Math.abs(lu), s.hv - Math.abs(lv))
  return Math.max(0, radius - Math.hypot(du, dv))
}

/** Every point on a grid over a stage-frame rectangle, in world metres. */
function grid(f0: number, f1: number, halfW: number, step: number): (readonly [number, number])[] {
  const out: (readonly [number, number])[] = []
  for (let f = f0; f <= f1 + 1e-9; f += step) {
    for (let l = -halfW; l <= halfW + 1e-9; l += step) out.push(stageSiteToWorld(f, l))
  }
  return out
}

/** The whole rig on the ground: deck, towers, subs and side stairs (±8.4 m), plus the back. */
const RIG_HALF_WIDTH = STAGE_WIDTH / 2 + 2.6
const RIG_HALF_DEPTH = STAGE_DEPTH / 2 + 0.6
const rigPoints = grid(-RIG_HALF_DEPTH, RIG_HALF_DEPTH, RIG_HALF_WIDTH, 0.5)
const audiencePoints = grid(STAGE_AUDIENCE.near, STAGE_AUDIENCE.far, STAGE_AUDIENCE.halfWidth, 1)

describe('the main stage is on dry land', () => {
  it('stands on Tree Side, 66 m west and 9 m south of the rain tree', () => {
    expect(stageWorld[0]).toBeCloseTo(TREE[0] - 66, 6)
    expect(stageWorld[1]).toBeCloseTo(TREE[1] + 9, 6)
    expect(stageWorld).toEqual([-88, -82])
    // South of the canal, with real bank between.
    expect(stageWorld[1] - CHANNEL_SOUTH_BANK_Z).toBeGreaterThan(30)
  })

  it('has every point of the rig on land, off the water and inside the Tree Side fence', () => {
    const wet = rigPoints.filter(([x, z]) => overWater(x, z) || !onLand(x, z))
    const outside = rigPoints.filter(([x, z]) => !insideFence('treeSide', x, z))
    expect(wet).toEqual([])
    expect(outside).toEqual([])
  })

  it('is solid itself, and the deck overlaps no other solid', () => {
    const own = solids.filter((s) => s.tag === 'stage')
    expect(own).toHaveLength(1)
    expect(own[0].kind === 'box' && Math.hypot(own[0].x - stageWorld[0], own[0].z - stageWorld[1])).toBeLessThan(1e-6)
    expect(nav.canStand(stageWorld[0], stageWorld[1])).toBe(false)
    const hits = new Set<string>()
    for (const [x, z] of rigPoints) {
      for (const s of solids) if (s.tag !== 'stage' && penetration(s, x, z, 0.5) > 0) hits.add(s.tag)
    }
    expect([...hits]).toEqual([])
  })

  it('keeps clear of the tree, the stall ring, the effigy and the bridge landing', () => {
    const [ex, ez] = siteWorldPosition(PAPPANJI_SITE)
    const reach = Math.hypot(RIG_HALF_WIDTH, RIG_HALF_DEPTH)
    expect(Math.hypot(stageWorld[0] - TREE[0], stageWorld[1] - TREE[1]) - reach).toBeGreaterThan(40)
    expect(Math.hypot(stageWorld[0] - ex, stageWorld[1] - ez) - reach).toBeGreaterThan(PAPPANJI_KEEP_OUT_RADIUS + 40)
    expect(Math.hypot(stageWorld[0] - BRIDGE[0], stageWorld[1] - BRIDGE[1])).toBeGreaterThan(120)
    for (const s of solids) {
      if (s.tag !== 'stall' || s.kind !== 'box') continue
      expect(Math.hypot(s.x - stageWorld[0], s.z - stageWorld[1])).toBeGreaterThan(reach + 25)
    }
  })

  it('still faces the effigy', () => {
    const [ex, ez] = siteWorldPosition(PAPPANJI_SITE)
    const [fx, fz] = stageSiteToWorld(1, 0)
    const ahead = Math.atan2(ex - stageWorld[0], ez - stageWorld[1])
    expect(Math.atan2(fx - stageWorld[0], fz - stageWorld[1])).toBeCloseTo(ahead, 9)
    expect(STAGE_SITE_YAW).toBeCloseTo(ahead, 9)
  })
})

describe('the audience area in front of the stage', () => {
  it('is all dry land inside the Tree Side fence', () => {
    expect(audiencePoints.length).toBeGreaterThan(500)
    const bad = audiencePoints.filter(
      ([x, z]) => overWater(x, z) || !onLand(x, z) || !insideFence('treeSide', x, z),
    )
    expect(bad).toEqual([])
  })

  it('is standable everywhere: nothing solid stands in the crowd', () => {
    // Every solid, measured directly on the 1 m grid...
    const hits = new Set<string>()
    for (const [x, z] of audiencePoints) {
      for (const s of solids) if (penetration(s, x, z, PLAYER_RADIUS) > 0) hits.add(s.tag)
    }
    expect([...hits]).toEqual([])
    // ...and the player's own collision world (water, fence, shore) on a 3 m one.
    const blocked = grid(STAGE_AUDIENCE.near, STAGE_AUDIENCE.far, STAGE_AUDIENCE.halfWidth - 1, 3).filter(
      ([x, z]) => !nav.canStand(x, z),
    )
    expect(blocked).toEqual([])
  }, 240_000)

  it('stays back from the canal bank', () => {
    // +z is south: the bank is the smallest z the crowd may reach.
    const furthestNorth = Math.min(...audiencePoints.map(([, z]) => z))
    expect(furthestNorth - CHANNEL_SOUTH_BANK_Z).toBeGreaterThan(5)
  })
})

describe('what reads the stage site follows it', () => {
  it('the passport stamp is at the stage', () => {
    const lm = landmarkById('stage')
    expect(lm).toBeTruthy()
    const spot = lm!.spots[0]
    expect(Math.hypot(spot.x - stageWorld[0], spot.z - stageWorld[1])).toBeLessThan(1e-6)
  })

  it('the star hunt star "behind-stage" is just behind the deck', () => {
    const star = STAR_SPOTS.find((s) => s.id === 'behind-stage')!
    const dx = star.x - stageWorld[0]
    const dz = star.z - stageWorld[1]
    // Upstage (negative forward), within a few metres of the back.
    const forward = dx * Math.sin(STAGE_SITE_YAW) + dz * Math.cos(STAGE_SITE_YAW)
    expect(forward).toBeLessThan(-STAGE_DEPTH / 2 - 1)
    expect(Math.hypot(dx, dz)).toBeLessThan(10)
    expect(nav.canStand(star.x, star.z)).toBe(true)
  })

  it('the photo spot is beside the crowd, on dry land, with the deck behind the group', () => {
    const p = PHOTO_SPOTS.find((s) => s.id === 'stage')!
    expect(overWater(p.x, p.z)).toBe(false)
    expect(onLand(p.x, p.z)).toBe(true)
    expect(insideFence('treeSide', p.x, p.z)).toBe(true)
    expect(nav.canStand(p.x, p.z)).toBe(true)
    const d = Math.hypot(stageWorld[0] - p.x, stageWorld[1] - p.z)
    expect(d).toBeGreaterThan(10)
    expect(d).toBeLessThan(25)
    // F points from the people toward the camera, i.e. away from the stage.
    expect(p.fx).toBeCloseTo((p.x - stageWorld[0]) / d, 6)
    expect(p.fz).toBeCloseTo((p.z - stageWorld[1]) / d, 6)
  })
})
