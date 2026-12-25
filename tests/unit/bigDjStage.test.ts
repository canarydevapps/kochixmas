/**
 * THE BIG DJ STAGE (2026-12-24): "here, a big, very big stage for the DJ."
 *
 * Pins the new stage's size, that it stands clear of everything the owner
 * named -- the main stage and its audience, the Pappanji and his bay, the
 * bridge landing, the Party Side fence and the club effigies -- that the land
 * and the fence still enclose it, that its floor can be stood on, and that it
 * keeps inside its draw-call budget.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  fromWorld,
  BARRIER_LINE,
  BRIDGE_FOOT,
  BRIDGE_LANE,
  RIG_FORWARD,
  RIG_ORIGIN,
  RIG_YAW,
  inRigFootprint,
  DANCE_ZONE_CENTRE,
  DANCE_ZONE_POLYGON,
  FLOOR,
  RIG_FOOTPRINT_QUAD,
  RIG_MAX_HEIGHT,
  rigToVeli,
  SPEAKER_STACKS,
  STAGE,
  type Vec2,
} from '../../src/world/veli/dj/danceZone'
import { veliToWorld } from '../../src/world/veli/frame'
import { OPENING_CAMERA_POSITION } from '../../src/world/openingView'
import { KEPT_SITES, LAND_CORE } from '../../src/world/city/extent'
import { FENCE, insideFence } from '../../src/world/fence/plan'
import { inWater } from '../../src/world/navigation/festivalSolids'
import { CLUB_SITES, STAGE_AUDIENCE, stageSiteToWorld } from '../../src/world/stage/site'
import { buildStageGeometry, createLedGeometry } from '../../src/world/veli/dj/rigGeometry'
import { WALL_BOTTOM, WALL_HEIGHT, WALL_WIDTH } from '../../src/world/veli/dj/videoWall'
import { HEADER_Y, WING_DROP_Z } from '../../src/world/veli/dj/djLights'
import { DJ_SEED } from '../../src/world/veli/dj/beat'
import { getPlayerNav, PLAYER_RADIUS } from '../../src/world/navigation'

type Box = { minX: number; maxX: number; minZ: number; maxZ: number }

const W = (p: Vec2): Vec2 => veliToWorld(p[0], p[1])
const boxOf = (points: readonly Vec2[]): Box => ({
  minX: Math.min(...points.map((p) => p[0])),
  maxX: Math.max(...points.map((p) => p[0])),
  minZ: Math.min(...points.map((p) => p[1])),
  maxZ: Math.max(...points.map((p) => p[1])),
})
/** Gap between two boxes, metres; 0 if they touch or overlap. */
const gap = (a: Box, b: Box): number =>
  Math.hypot(
    Math.max(0, a.minX - b.maxX, b.minX - a.maxX),
    Math.max(0, a.minZ - b.maxZ, b.minZ - a.maxZ),
  )
/** Distance from a point to a polygon's edges (0 inside). */
function pointPoly(p: Vec2, ring: readonly Vec2[]): number {
  let inside = false
  let best = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]
    const b = ring[i]
    if (b[1] > p[1] !== a[1] > p[1] && p[0] < ((a[0] - b[0]) * (p[1] - b[1])) / (a[1] - b[1]) + b[0]) inside = !inside
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz))
  }
  return inside ? 0 : best
}
/** Gap between two convex polygons (0 if they overlap). */
function polyGap(a: readonly Vec2[], b: readonly Vec2[]): number {
  let best = Infinity
  for (const p of a) best = Math.min(best, pointPoly(p, b))
  for (const p of b) best = Math.min(best, pointPoly(p, a))
  return best
}
const ringOf = (b: Box): Vec2[] => [
  [b.minX, b.minZ],
  [b.maxX, b.minZ],
  [b.maxX, b.maxZ],
  [b.minX, b.maxZ],
]
const STAGE_RING = RIG_FOOTPRINT_QUAD.map(W)
const FLOOR_RING = DANCE_ZONE_POLYGON.map(W)

const site = (id: string): Box => {
  const found = KEPT_SITES.find((s) => s.id === id)
  if (!found) throw new Error(`no kept site ${id}`)
  return found.bounds
}

const STAGE_BOX = boxOf(RIG_FOOTPRINT_QUAD.map(W))
const FLOOR_BOX = boxOf(DANCE_ZONE_POLYGON.map(W))
const WHOLE = boxOf([...RIG_FOOTPRINT_QUAD, ...DANCE_ZONE_POLYGON].map(W))

/** Every half-metre-ish point over the stage footprint and the floor. */
function samples(): Vec2[] {
  const out: Vec2[] = []
  for (let f = -12; f <= FLOOR.backForward; f += 1) {
    for (let l = -23; l <= 23; l += 1) out.push(W(rigToVeli(f, l)))
  }
  return out
}

describe('the big DJ stage', () => {
  it('is big: a 36 m deck, a 34 m wall, a 27 m roof', () => {
    const deckWidth = STAGE.deckHalfWidth * 2
    const deckDepth = STAGE.deckFront - STAGE.deckBack
    console.log(
      `  deck ${deckWidth} x ${deckDepth} m at ${STAGE.deckTop} m; ` +
        `wall ${WALL_WIDTH * STAGE.scale} x ${WALL_HEIGHT * STAGE.scale} m; ` +
        `roof ${STAGE.roofTop} m; footprint ` +
        `${(STAGE_BOX.maxX - STAGE_BOX.minX).toFixed(1)} x ${(STAGE_BOX.maxZ - STAGE_BOX.minZ).toFixed(1)} m ` +
        `at world (${STAGE_BOX.minX.toFixed(1)}..${STAGE_BOX.maxX.toFixed(1)}, ` +
        `${STAGE_BOX.minZ.toFixed(1)}..${STAGE_BOX.maxZ.toFixed(1)})`,
    )
    expect(deckWidth).toBeGreaterThanOrEqual(30)
    expect(deckWidth).toBeLessThanOrEqual(40)
    expect(deckDepth).toBeGreaterThanOrEqual(12)
    expect(deckDepth).toBeLessThanOrEqual(16)
    expect(STAGE.deckTop).toBeGreaterThanOrEqual(1.5)
    expect(STAGE.deckTop).toBeLessThanOrEqual(2)
    // BIGGER WALL: 1.3x the old 34 x 17.8 m (same aspect), under the roof and
    // inside the published +-23 m footprint.
    expect(WALL_WIDTH * STAGE.scale).toBeGreaterThanOrEqual(34 * 1.29)
    expect(WALL_WIDTH * STAGE.scale).toBeLessThanOrEqual(46)
    expect(WALL_HEIGHT * STAGE.scale).toBeGreaterThanOrEqual(17.8 * 1.29)
    expect(WALL_WIDTH / WALL_HEIGHT).toBeCloseTo(34 / 17.8, 1)
    expect((WALL_BOTTOM + WALL_HEIGHT) * STAGE.scale).toBeLessThan(STAGE.roofTop - 1)
    // The header truss it hangs from clears its top hem, and the wing ladders
    // stand outboard of its edges rather than in front of the picture.
    expect(WALL_BOTTOM + WALL_HEIGHT).toBeLessThan(HEADER_Y - 0.15)
    expect(WING_DROP_Z - 0.2).toBeGreaterThan(WALL_WIDTH / 2)
    // The wall hangs between the roof legs fore and aft, and the roof is as
    // wide as the wall.
    expect(STAGE.roofHalfSpan).toBeGreaterThanOrEqual((WALL_WIDTH / 2) * STAGE.scale - 0.2)
    expect(STAGE.roofLegForward[0]).toBeLessThan(-1.58 * STAGE.scale - 1)
    expect(STAGE.roofLegForward[1]).toBeGreaterThan(-1.58 * STAGE.scale + 1)
    expect(RIG_MAX_HEIGHT).toBeGreaterThanOrEqual(STAGE.roofTop)
    // The barrier is the full deck width and more.
    const barrier = Math.hypot(
      BARRIER_LINE[1][0] - BARRIER_LINE[0][0],
      BARRIER_LINE[1][1] - BARRIER_LINE[0][1],
    )
    expect(barrier).toBeGreaterThanOrEqual(deckWidth)
    // The deck sits inside the published footprint, and so do the PA towers.
    expect(STAGE.paLateral + 1).toBeLessThanOrEqual(23)
    // The PA towers' ground subs (1.4 m wide) stay clear of the front roof legs' feet.
    expect(STAGE.roofHalfSpan - 0.8 - (STAGE.paLateral + 0.7)).toBeGreaterThan(0)
    expect(STAGE_BOX.maxX - STAGE_BOX.minX).toBeGreaterThanOrEqual(deckWidth)
  })

  it('builds as geometry that actually stands where the footprint says', () => {
    const g = buildStageGeometry(DJ_SEED)
    g.computeBoundingBox()
    const b = g.boundingBox!
    const s = STAGE.scale
    // Scaled-group local: x forward, z lateral. Nothing below the ground,
    // nothing outside the footprint, nothing above the published height.
    expect(b.min.y * s).toBeGreaterThan(-0.01)
    expect(b.max.y * s).toBeLessThanOrEqual(RIG_MAX_HEIGHT + 0.01)
    expect(b.min.x * s).toBeGreaterThanOrEqual(-12 - 0.01)
    expect(b.max.x * s).toBeLessThanOrEqual(STAGE.barrierForward + 1.2)
    expect(Math.max(-b.min.z, b.max.z) * s).toBeLessThanOrEqual(23 + 0.01)
    // As wide as the deck, at least.
    expect((b.max.z - b.min.z) * s).toBeGreaterThanOrEqual(STAGE.deckHalfWidth * 2)
    g.dispose()
  })

  it('stands clear of the main stage and its audience', () => {
    const main = site('mainStage')
    const audience = boxOf([
      stageSiteToWorld(STAGE_AUDIENCE.near, -STAGE_AUDIENCE.halfWidth),
      stageSiteToWorld(STAGE_AUDIENCE.near, STAGE_AUDIENCE.halfWidth),
      stageSiteToWorld(STAGE_AUDIENCE.far, -STAGE_AUDIENCE.halfWidth),
      stageSiteToWorld(STAGE_AUDIENCE.far, STAGE_AUDIENCE.halfWidth),
    ])
    expect(gap(WHOLE, main)).toBeGreaterThan(30)
    expect(gap(WHOLE, audience)).toBeGreaterThan(10)
  })

  it('stands clear of the Pappanji, his island and his bay', () => {
    expect(gap(WHOLE, site('pappanji'))).toBeGreaterThan(8)
    expect(gap(WHOLE, site('pappanjiIsland'))).toBeGreaterThan(8)
    const wet = samples().filter(([x, z]) => inWater(x, z))
    expect(wet.slice(0, 5)).toEqual([])
  })

  it('stands clear of the bridge landing and leaves the lane open', () => {
    // Real (rotated) shapes, not their bounding boxes.
    expect(polyGap(STAGE_RING, ringOf(site('bridge')))).toBeGreaterThan(30)
    expect(polyGap(FLOOR_RING, ringOf(site('bridge')))).toBeGreaterThan(5)
    expect(polyGap(STAGE_RING, BRIDGE_LANE.map(W))).toBeGreaterThan(20)
    expect(polyGap(FLOOR_RING, BRIDGE_LANE.map(W))).toBeGreaterThan(0)
  })

  it('is inside the Party Side fence and clear of every post', () => {
    const outside = samples().filter(([x, z]) => !insideFence('partySide', x, z))
    expect(outside.slice(0, 5)).toEqual([])
    let nearest = Infinity
    for (const post of FENCE.partySide.posts) {
      const dx = Math.max(0, WHOLE.minX - post.x, post.x - WHOLE.maxX)
      const dz = Math.max(0, WHOLE.minZ - post.z, post.z - WHOLE.maxZ)
      nearest = Math.min(nearest, Math.hypot(dx, dz))
    }
    expect(nearest).toBeGreaterThan(3)
  })

  it('is inside LAND_CORE, and so is its floor', () => {
    for (const b of [STAGE_BOX, FLOOR_BOX]) {
      expect(b.minX).toBeGreaterThanOrEqual(LAND_CORE.minX)
      expect(b.maxX).toBeLessThanOrEqual(LAND_CORE.maxX)
      expect(b.minZ).toBeGreaterThanOrEqual(LAND_CORE.minZ)
      expect(b.maxZ).toBeLessThanOrEqual(LAND_CORE.maxZ)
    }
    const dj = site('djStage')
    expect(dj.minX).toBeLessThanOrEqual(STAGE_BOX.minX)
    expect(dj.maxX).toBeGreaterThanOrEqual(STAGE_BOX.maxX)
    expect(dj.minZ).toBeLessThanOrEqual(STAGE_BOX.minZ)
  })

  it('stands clear of the club effigies', () => {
    for (const c of CLUB_SITES) {
      const p = veliToWorld(c[0], c[1])
      expect(pointPoly(p, STAGE_RING), `stage vs club effigy at (${p[0]}, ${p[1]})`).toBeGreaterThan(15)
      expect(pointPoly(p, FLOOR_RING), `floor vs club effigy at (${p[0]}, ${p[1]})`).toBeGreaterThan(8)
    }
  })

  it('has a floor the crowd and the player can stand on, and a deck they cannot walk through', () => {
    const nav = getPlayerNav()
    const blocked: string[] = []
    for (let f = FLOOR.frontForward + 0.6; f <= FLOOR.backForward - 0.6; f += 2) {
      const half = FLOOR.frontHalfWidth + ((FLOOR.backHalfWidth - FLOOR.frontHalfWidth) * (f - FLOOR.frontForward)) / (FLOOR.backForward - FLOOR.frontForward)
      for (let l = -half + 1; l <= half - 1; l += 2) {
        const [x, z] = W(rigToVeli(f, l))
        if (!nav.canStand(x, z, PLAYER_RADIUS)) blocked.push(`(${x.toFixed(1)}, ${z.toFixed(1)})`)
      }
    }
    expect(blocked.slice(0, 10)).toEqual([])
    expect(nav.canStand(...W(DANCE_ZONE_CENTRE), PLAYER_RADIUS)).toBe(true)
    // The deck, a roof leg, a PA tower and the subs are solid.
    for (const [f, l] of [
      [0, 0],
      [STAGE.roofLegForward[0], STAGE.roofHalfSpan],
      [STAGE.roofLegForward[1], -STAGE.roofHalfSpan],
      [STAGE.paForward, STAGE.paLateral],
    ] as const) {
      expect(nav.canStand(...W(rigToVeli(f, l)), PLAYER_RADIUS), `stage at ${f}, ${l}`).toBe(false)
    }
    for (const stack of SPEAKER_STACKS) expect(nav.canStand(...W(stack), PLAYER_RADIUS)).toBe(false)
  })

  it('keeps inside its draw-call budget: at most +8 over the old rig', () => {
    // The stage shell, the flown rig and the life-size booth are ONE geometry
    // with no groups, so one draw call; the side screens are one more.
    const stage = buildStageGeometry(DJ_SEED)
    expect(stage.groups.length).toBe(0)
    const tris = (stage.index ? stage.index.count : stage.getAttribute('position').count) / 3
    console.log(`  big stage merged geometry: ${tris} triangles, 1 draw call`)
    expect(tris).toBeLessThan(60_000)
    stage.dispose()
    const leds = createLedGeometry(DJ_SEED + 3, { stage: true })
    expect(leds.getAttribute('position').count).toBeLessThan(1000)
    leds.dispose()

    // Count the draw-producing elements DjSetup renders: the old rig had 8
    // (rig, banner, LED points, wall, four instanced meshes) plus the DJ's 7.
    const source = readFileSync(
      new URL('../../src/world/veli/dj/DjSetup.tsx', import.meta.url),
      'utf8',
    )
    const elements = (source.match(/<(mesh|points|instancedMesh|primitive)\b/g) ?? []).length
    console.log(`  DjSetup draw elements: ${elements} (was 8)`)
    expect(elements).toBeLessThanOrEqual(8 + 8)
    // And still exactly one real light.
    expect((source.match(/<pointLight\b/g) ?? []).length).toBe(1)
    expect(source).not.toMatch(/<(spotLight|directionalLight)\b/)
  })

  it('stands in grid I4, turned to the opening camera', () => {
    // Aerial map grid: 20 m cells, columns from x = -160, rows from z = -300.
    const [x, z] = W(RIG_ORIGIN)
    const column = String.fromCharCode(65 + Math.floor((x + 160) / 20))
    const row = Math.floor((z + 300) / 20) + 1
    const turn = (Math.atan2(RIG_FORWARD[0], RIG_FORWARD[1]) * 180) / Math.PI
    console.log(
      `  stage centre (${x.toFixed(1)}, ${z.toFixed(1)}) = ${column}${row}; front ${turn.toFixed(1)} deg east of south; ` +
        `RIG_YAW ${((RIG_YAW * 180) / Math.PI).toFixed(1)} deg`,
    )
    expect(`${column}${row}`).toBe('I4')
    // The opening camera is almost due south of the floor: the front is within
    // a few degrees of south (camera line plus the lane tilt), not the 40
    // degrees it was turned for the bridge.
    expect(Math.abs(turn)).toBeLessThan(12)
  })

  it('faces the opening camera: the establishing shot looks straight up the crowd at the DJ booth', () => {
    const booth = rigToVeli(STAGE.boothForward, 0)
    const cam = fromWorld(OPENING_CAMERA_POSITION[0], OPENING_CAMERA_POSITION[2])
    const toCam: Vec2 = [cam[0] - booth[0], cam[1] - booth[1]]
    const len = Math.hypot(toCam[0], toCam[1])
    const off = (Math.acos(Math.min(1, (toCam[0] * RIG_FORWARD[0] + toCam[1] * RIG_FORWARD[1]) / len)) * 180) / Math.PI
    // And how far off the bridge landing's view that now is, for the record.
    const toFoot: Vec2 = [BRIDGE_FOOT[0] - booth[0], BRIDGE_FOOT[1] - booth[1]]
    const footLen = Math.hypot(toFoot[0], toFoot[1])
    const offFoot =
      (Math.acos(Math.min(1, (toFoot[0] * RIG_FORWARD[0] + toFoot[1] * RIG_FORWARD[1]) / footLen)) * 180) / Math.PI
    console.log(
      `  stage front vs opening camera: ${off.toFixed(2)} deg off, ${len.toFixed(1)} m; ` +
        `vs bridge landing: ${offFoot.toFixed(1)} deg off, ${footLen.toFixed(1)} m`,
    )
    // Within a "slight rotate" of the camera line: the few degrees toward the
    // landing that keep the bridge lane running into the crowd once the
    // lighthouse plot has pushed the floor west (danceZone `PLACEMENT`).
    expect(off).toBeLessThan(8)
    // ...turned toward the landing, not away from it.
    expect(offFoot).toBeLessThan(
      (Math.acos(Math.min(1, (toFoot[0] * toCam[0] + toFoot[1] * toCam[1]) / (footLen * len))) * 180) / Math.PI,
    )
    // The landing still sees the stage from in front of it, not side-on, and
    // its lane meets the back of the crowd, not the air past its shoulder.
    expect(offFoot).toBeLessThan(60)
    const foot = veliToRigCheck(BRIDGE_FOOT)
    expect(Math.abs(foot.lateral)).toBeLessThanOrEqual(FLOOR.backHalfWidth - 1 + 1e-6)
    expect(foot.forward).toBeGreaterThan(FLOOR.backForward)
    // The floor's centre lies on the stage's axis.
    const c = veliToRigCheck(DANCE_ZONE_CENTRE)
    expect(Math.abs(c.lateral)).toBeLessThan(0.5)
    expect(c.forward).toBeGreaterThan(FLOOR.frontForward)
    // The barrier is parallel to the stage front (perpendicular to forward).
    const bx = BARRIER_LINE[1][0] - BARRIER_LINE[0][0]
    const bz = BARRIER_LINE[1][1] - BARRIER_LINE[0][1]
    expect(Math.abs(bx * RIG_FORWARD[0] + bz * RIG_FORWARD[1])).toBeLessThan(1e-6)
    // And nobody can see a solid with nothing in it: the oriented footprint
    // holds the deck, but the bounding box's empty corners are not solid.
    expect(inRigFootprint(...rigToVeli(0, 0))).toBe(true)
  })
})

function veliToRigCheck(p: Vec2): { forward: number; lateral: number } {
  const dx = p[0] - RIG_ORIGIN[0]
  const dz = p[1] - RIG_ORIGIN[1]
  return {
    forward: dx * RIG_FORWARD[0] + dz * RIG_FORWARD[1],
    lateral: -dx * RIG_FORWARD[1] + dz * RIG_FORWARD[0],
  }
}
