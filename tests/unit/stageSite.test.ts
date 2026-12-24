/**
 * THE MAIN STAGE STANDS ON DRY LAND, WITH ROOM IN FRONT OF IT FOR A CROWD.
 *
 * Reported 2026-12-24: the stage was drawn in the canal. `stage/site.ts` put it
 * at world (-84, -148), which was dry bank before the canal rebuild (bd1abd5)
 * re-cut `CHANNEL` to z -171..-145 and so sat 3 m inside the water. It then
 * went to Tree Side's west lawn, and the client asked the same day for it on
 * the SECOND LAND, Party Side, north of the canal. These pin that: the deck and
 * the standing room in front of it are on Party Side's fenced land, off the
 * water, clear of every solid, the DJ's ground, the bridge landing and the club
 * effigies — and everything that reads the site (the solid, the passport
 * stamp, the photo spot, the star) follows it.
 */
import { describe, expect, it } from 'vitest'
import { buildFestivalSolids, type Solid } from '../../src/world/navigation/festivalSolids'
import { PLAYER_RADIUS, buildPlayerNav } from '../../src/world/navigation/playerNav'
import { overWater, insideFence } from '../../src/world/fence/plan'
import { onLand } from '../../src/world/city/extent'
import { KEPT_SITES } from '../../src/world/city/extent'
import { FENCE } from '../../src/world/fence/plan'
import { BRIDGE, CHANNEL_NORTH_BANK_Z, ISLAND_BAY, ISLAND_CENTRE, TREE } from '../../src/world/marine/composition'
import { APPROACH_LENGTH, DEFAULT_SPAN, deckLength } from '../../src/world/marine/bridge/bridgeGeometry'
import { EFFIGY_STANCE } from '../../src/world/marine/island/islandSite'
import { OPENING_CAMERA_POSITION } from '../../src/world/openingView'
import {
  CLUB_SITES,
  PAPPANJI_SITE,
  STAGE_AUDIENCE,
  STAGE_SITE,
  STAGE_SITE_YAW,
  STAGE_WORLD,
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

/** Distance from (x, z) to the nearest bay of a land's fence, metres. */
function toFence(land: 'treeSide' | 'partySide', x: number, z: number): number {
  const posts = FENCE[land].posts
  let best = Infinity
  for (let i = 0; i + 1 < posts.length; i++) {
    const a = posts[i]
    const b = posts[i + 1]
    const ex = b.x - a.x
    const ez = b.z - a.z
    const len2 = ex * ex + ez * ez
    const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / (len2 || 1)))
    best = Math.min(best, Math.hypot(x - (a.x + ex * t), z - (a.z + ez * t)))
  }
  return best
}

describe('the main stage is on dry land', () => {
  it('stands on Party Side, the second land, north-west of the Pappanji bay at world (-84, -247.5)', () => {
    // Moved 12.5 m north with the island (2026-12-24), then nudged 15 m west
    // when it turned to face the opening camera, so the giant wheel plot keeps
    // map cell F4 east of its turned audience.
    expect(STAGE_WORLD).toEqual([-84, -247.5])
    expect(stageWorld[0]).toBeCloseTo(-84, 9)
    expect(stageWorld[1]).toBeCloseTo(-247.5, 9)
    expect(Math.hypot(ISLAND_CENTRE[0] - stageWorld[0], ISLAND_CENTRE[1] - stageWorld[1])).toBeCloseTo(70.9, 1)
    // North of the canal (+z is south), with real ground between.
    expect(CHANNEL_NORTH_BANK_Z - stageWorld[1]).toBeGreaterThan(40)
    expect(insideFence('partySide', stageWorld[0], stageWorld[1])).toBe(true)
    expect(insideFence('treeSide', stageWorld[0], stageWorld[1])).toBe(false)
  })

  it('is placed in world metres, not dragged by the rain tree', () => {
    // The Veli-frame site converts back to exactly STAGE_WORLD through the same
    // tree the Scene's mount uses, whatever that tree's world position is.
    expect(Math.hypot(stageWorld[0] - STAGE_WORLD[0], stageWorld[1] - STAGE_WORLD[1])).toBeLessThan(1e-9)
  })

  it('has every point of the rig on land, off the water and inside the Party Side fence', () => {
    const wet = rigPoints.filter(([x, z]) => overWater(x, z) || !onLand(x, z))
    const outside = rigPoints.filter(([x, z]) => !insideFence('partySide', x, z))
    expect(wet).toEqual([])
    expect(outside).toEqual([])
  })

  it('stands well inside the fence, with room behind the deck', () => {
    const tight = rigPoints.filter(([x, z]) => toFence('partySide', x, z) < 6)
    expect(tight).toEqual([])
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
    // The bridge's north foot and its landing: the whole deck-plus-approach
    // corridor's far end, with the rig and the crowd well west of it.
    const northFootZ = BRIDGE[1] - deckLength(DEFAULT_SPAN) / 2 - APPROACH_LENGTH
    expect(Math.hypot(stageWorld[0] - BRIDGE[0], stageWorld[1] - northFootZ)).toBeGreaterThan(80)
    for (const [x] of [...rigPoints, ...audiencePoints]) expect(BRIDGE[0] - x).toBeGreaterThan(50)
    for (const s of solids) {
      if (s.tag !== 'stall' || s.kind !== 'box') continue
      expect(Math.hypot(s.x - stageWorld[0], s.z - stageWorld[1])).toBeGreaterThan(reach + 25)
    }
  })

  it('leaves the DJ rig, its stacks, barrier and dance floor their own ground', () => {
    const dj = KEPT_SITES.find((k) => k.id === 'djStage')!.bounds
    // Every point of the stage and its crowd at least 30 m west of anything
    // the DJ owns, so both crowds have room and neither stands in the other.
    const gap = Math.min(...[...rigPoints, ...audiencePoints].map(([x]) => dj.minX - x))
    expect(gap).toBeGreaterThan(30)
  })

  it('faces the opening camera, read from openingView', () => {
    // TURNED 2026-12-24: square to the countdown's establishing shot, not to
    // the island. Asserted as where the deck LOOKS.
    expect(EFFIGY_STANCE).toEqual(ISLAND_CENTRE)
    const [fx, fz] = stageSiteToWorld(1, 0)
    const ahead = Math.atan2(OPENING_CAMERA_POSITION[0] - stageWorld[0], OPENING_CAMERA_POSITION[2] - stageWorld[1])
    expect(Math.atan2(fx - stageWorld[0], fz - stageWorld[1])).toBeCloseTo(ahead, 9)
    expect(STAGE_SITE_YAW).toBeCloseTo(ahead, 9)
    // About 20 degrees east of south: no longer the old due-south line.
    expect((STAGE_SITE_YAW * 180) / Math.PI).toBeGreaterThan(15)
    expect((STAGE_SITE_YAW * 180) / Math.PI).toBeLessThan(25)
    // Still facing down-frame, over the canal, toward Tree Side, and the
    // effigy is still ahead of the crowd, within 45 degrees of the deck's axis.
    expect(Math.cos(STAGE_SITE_YAW)).toBeGreaterThan(0.7)
    const [ex, ez] = EFFIGY_STANCE
    const toEffigy = Math.atan2(ex - stageWorld[0], ez - stageWorld[1])
    expect(Math.abs(toEffigy - STAGE_SITE_YAW)).toBeLessThan(Math.PI / 4)
  })
})

describe('the audience area in front of the stage', () => {
  it('is all dry land inside the Party Side fence', () => {
    expect(audiencePoints.length).toBeGreaterThan(500)
    const bad = audiencePoints.filter(
      ([x, z]) => overWater(x, z) || !onLand(x, z) || !insideFence('partySide', x, z),
    )
    expect(bad).toEqual([])
  })

  it('keeps out of every club effigy\'s ground (each stands up to 9 m off its site)', () => {
    for (const site of CLUB_SITES) {
      const [cx, cz] = siteWorldPosition(site)
      const nearest = Math.min(...audiencePoints.map(([x, z]) => Math.hypot(x - cx, z - cz)))
      expect(nearest, `club site (${cx}, ${cz})`).toBeGreaterThan(10.5)
    }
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

  it('stops well short of the Pappanji bay\'s shore', () => {
    let nearest = Infinity
    for (const [x, z] of audiencePoints) {
      for (let i = 0; i + 1 < ISLAND_BAY.length; i += 1) {
        const [ax, az] = ISLAND_BAY[i]
        const [bx, bz] = ISLAND_BAY[i + 1]
        const dx = bx - ax
        const dz = bz - az
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)))
        nearest = Math.min(nearest, Math.hypot(x - (ax + t * dx), z - (az + t * dz)))
      }
    }
    expect(nearest).toBeGreaterThan(6)
  })

  it('stays back from the canal bank', () => {
    // +z is south: on Party Side the north bank is the largest z the crowd may reach.
    const furthestSouth = Math.max(...audiencePoints.map(([, z]) => z))
    expect(CHANNEL_NORTH_BANK_Z - furthestSouth).toBeGreaterThan(5)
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
    expect(insideFence('partySide', p.x, p.z)).toBe(true)
    expect(nav.canStand(p.x, p.z)).toBe(true)
    const d = Math.hypot(stageWorld[0] - p.x, stageWorld[1] - p.z)
    expect(d).toBeGreaterThan(10)
    expect(d).toBeLessThan(25)
    // F points from the people toward the camera, i.e. away from the stage.
    expect(p.fx).toBeCloseTo((p.x - stageWorld[0]) / d, 6)
    expect(p.fz).toBeCloseTo((p.z - stageWorld[1]) / d, 6)
  })
})
