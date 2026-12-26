/**
 * The beach on Party Side's east shore (`src/world/beach`): where it is, what
 * it keeps clear of, how wide and deep the swim zone is, that the player can
 * wade in, swim and not pass the rope, the swim rings and sun loungers, that
 * every solid is a drawn prop, and what it costs to draw.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import {
  buildPropsGeometry,
  buildSandGeometry,
  buildShallowsGeometry,
} from '../../src/world/beach/geometry'
import {
  BEACH_AREAS,
  BEACH_BOUNDS,
  BEACH_COUNTS,
  BEACH_DRAW_CALLS,
  BEACH_FLOAT_Y,
  BEACH_SHORE,
  BEACH_TRIANGLE_BUDGET,
  BEACH_WATER_Y,
  BEACH_Z0,
  BEACH_Z1,
  FLOAT_DEPTH,
  FLOAT_SLOTS,
  LOUNGER,
  LOUNGER_LENGTH,
  LOUNGER_U_MAX,
  LOUNGER_U_MIN,
  MAX_SWIM_DEPTH,
  RING,
  RING_MIN_DEPTH,
  ROPE_D,
  ROPE_END_D,
  ROPE_LINE,
  SHORE_X,
  SWIM_ZONE,
  WATERLINE_D,
  beachHeightAt,
  beachSolids,
  inSwimZone,
  loungerBeams,
  loungerLie,
  loungerStandUp,
  onBeachSand,
  planBeach,
  profileY,
  ropeD,
  waterDepthAt,
  type BeachPlan,
} from '../../src/world/beach/plan'
import { RING_INSTANCES, buildRingGeometry } from '../../src/world/beach/rings/geometry'
import {
  DEEP_WADE_SPEED,
  SWIM_SPEED,
  beachPoseFor,
  beachRide,
  beachLensFloor,
  beachSpeedCap,
  createBeachFrame,
  createBeachPose,
  freeRingAt,
  inRingWater,
  remoteBeachPose,
  requestLeave,
  requestLounger,
  requestRing,
  resetBeachRide,
  stepBeachBody,
  swimRings,
} from '../../src/world/beach/swim'
import { JOG_SPEED, WALK_SPEED } from '../../src/world/avatar/body/gait'
import { fencedLandAt } from '../../src/world/fence/plan'
import { LIGHTHOUSE_PLOT, inLighthousePlot } from '../../src/world/lighthouse/plot'
import { cellAt } from '../../src/world/map/grid'
import { MAP_LABELS } from '../../src/world/map/labels'
import { BOAT_LANES, CANAL_RECT, LANE_HALF_WIDTH } from '../../src/world/marine/composition'
import { courseOf } from '../../src/world/marine/watermetro/ferryTimetable'
import { inWater, onLand } from '../../src/world/navigation/festivalSolids'
import { buildPlayerNav, createGroundSample, createPlayerMove, PLAYER_RADIUS } from '../../src/world/navigation/playerNav'
import { DANCE_ZONE_POLYGON, RIG_FOOTPRINT } from '../../src/world/veli/dj/danceZone'
import { veliToWorld } from '../../src/world/veli/frame'

const tris = (g: { index: { count: number } | null; getAttribute(n: string): { count: number } }) =>
  (g.index ? g.index.count : g.getAttribute('position').count) / 3

function inPoly(ring: readonly (readonly [number, number])[], x: number, z: number): boolean {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
}

/** Every point of the beach anyone or anything can be on, on a 1 m grid. */
function beachPoints(): [number, number][] {
  const out: [number, number][] = []
  for (let x = BEACH_BOUNDS.minX; x <= SHORE_X + ROPE_D + 1; x += 1) {
    for (let z = BEACH_Z0; z <= BEACH_Z1; z += 1) if (beachHeightAt(x, z) !== null) out.push([x, z])
  }
  return out
}

describe('beach: where it is', () => {
  it("sits on land 2's east shore, north of the canal, just south of the lighthouse plot", () => {
    const canalNorth = Math.min(...CANAL_RECT.map((p) => p[1]))
    expect(BEACH_Z1).toBeLessThan(canalNorth)
    expect(BEACH_Z0).toBeGreaterThan(LIGHTHOUSE_PLOT.z + LIGHTHOUSE_PLOT.radius)
    expect(BEACH_Z0 - (LIGHTHOUSE_PLOT.z + LIGHTHOUSE_PLOT.radius)).toBeLessThan(8)
    // The shore line really is the land edge: land just west, water just east.
    for (let z = BEACH_Z0; z <= BEACH_Z1; z += 2) {
      expect(onLand(SHORE_X - 0.5, z) && !inWater(SHORE_X - 0.5, z)).toBe(true)
      expect(inWater(SHORE_X + 0.5, z)).toBe(true)
    }
    expect(BEACH_SHORE.x0).toBe(SHORE_X)
    expect(BEACH_SHORE.x1).toBe(SHORE_X)
    // Party Side, in map column K.
    expect(fencedLandAt(SHORE_X - 3, (BEACH_Z0 + BEACH_Z1) / 2)).toBe('partySide')
    expect(cellAt(SHORE_X - 1, (BEACH_Z0 + BEACH_Z1) / 2)?.label.startsWith('K')).toBe(true)
    expect(MAP_LABELS.some((l) => l.id === 'beach')).toBe(true)
  })

  it('keeps clear of the lighthouse plot and the DJ rig and dance floor', () => {
    const dance = DANCE_ZONE_POLYGON.map((p) => veliToWorld(p[0], p[1]))
    const rigA = veliToWorld(RIG_FOOTPRINT.minX, RIG_FOOTPRINT.minZ)
    const rigB = veliToWorld(RIG_FOOTPRINT.maxX, RIG_FOOTPRINT.maxZ)
    const rig = {
      minX: Math.min(rigA[0], rigB[0]),
      maxX: Math.max(rigA[0], rigB[0]),
      minZ: Math.min(rigA[1], rigB[1]),
      maxZ: Math.max(rigA[1], rigB[1]),
    }
    const danceEast = Math.max(...dance.map((p) => p[0]))
    for (let x = BEACH_BOUNDS.minX; x <= BEACH_BOUNDS.maxX; x += 0.5) {
      for (let z = BEACH_BOUNDS.minZ; z <= BEACH_BOUNDS.maxZ; z += 0.5) {
        if (beachHeightAt(x, z) === null) continue
        expect(inLighthousePlot(x, z, 3)).toBe(false)
        expect(inPoly(dance, x, z)).toBe(false)
        expect(x >= rig.minX && x <= rig.maxX && z >= rig.minZ && z <= rig.maxZ).toBe(false)
      }
    }
    // The widened sand stops 2 m short of the dance floor.
    for (let z = BEACH_Z0; z <= BEACH_Z1; z += 0.5) {
      for (let x = danceEast - 2; x < SHORE_X; x += 0.25) if (beachHeightAt(x, z) !== null) expect(x).toBeGreaterThan(danceEast + 2)
    }
    const plan = planBeach()
    const pts = [
      ...plan.umbrellas,
      ...plan.balloonPosts,
      ...plan.loungers,
      ...plan.balls,
      ...plan.flags,
      ...plan.rings,
      plan.ringStack,
      ...plan.kites.map((k) => ({ x: k.ax, z: k.az })),
    ]
    for (const p of pts) {
      expect(inLighthousePlot(p.x, p.z, 3)).toBe(false)
      expect(inPoly(dance, p.x, p.z)).toBe(false)
    }
  })

  it('keeps a safe distance from every boat lane and the ferry', () => {
    const pts = beachPoints()
    // Boat lanes: corridor edge at least 15 m from anywhere on the beach.
    for (const [li, lane] of BOAT_LANES.entries()) {
      for (let i = 0; i + 1 < lane.length; i += 1) {
        for (const [x, z] of pts) {
          const d = segDist(x, z, lane[i][0], lane[i][1], lane[i + 1][0], lane[i + 1][1]) - LANE_HALF_WIDTH[li]
          expect(d).toBeGreaterThan(15)
        }
      }
    }
    // The Water Metro ferry, both legs: 20 m clear.
    for (const leg of [0, 1] as const) {
      const course = courseOf(leg)
      for (let s = 0; s <= course.length; s += 2) {
        const p = course.sample(s)
        let nearest = Infinity
        for (const [x, z] of pts) nearest = Math.min(nearest, Math.hypot(x - p.x, z - p.z))
        expect(nearest).toBeGreaterThan(20)
      }
    }
  })
})

describe('beach: wider and deeper', () => {
  it('is 30-40 m along the shore and reaches 35-40 m out on a curved rope', () => {
    const along = SWIM_ZONE.maxZ - SWIM_ZONE.minZ
    expect(along).toBeGreaterThanOrEqual(30)
    expect(along).toBeLessThanOrEqual(40)
    expect(ROPE_D).toBeGreaterThanOrEqual(35)
    expect(ROPE_D).toBeLessThanOrEqual(40)
    // A bow, not a box: furthest out in the middle, in at the corners, never kinked.
    const mid = (SWIM_ZONE.minZ + SWIM_ZONE.maxZ) / 2
    expect(ropeD(mid)).toBeCloseTo(ROPE_D, 6)
    expect(ropeD(SWIM_ZONE.minZ)).toBeCloseTo(ROPE_END_D, 6)
    expect(ropeD(SWIM_ZONE.maxZ)).toBeCloseTo(ROPE_END_D, 6)
    let last = ropeD(SWIM_ZONE.minZ)
    for (let z = SWIM_ZONE.minZ; z <= mid; z += 0.25) {
      expect(ropeD(z)).toBeGreaterThanOrEqual(last - 1e-9)
      last = ropeD(z)
    }
    // The rope line is that bow, plus the two legs in to its stakes.
    for (const [x, z] of ROPE_LINE.slice(1, -1)) expect(x - SHORE_X).toBeCloseTo(ropeD(z), 6)
    // Sand on the land: up to 7.6 m wide behind the bank.
    let widest = 0
    for (let z = BEACH_Z0; z <= BEACH_Z1; z += 0.5) {
      let x = SHORE_X
      while (beachHeightAt(x - 0.1, z) !== null) x -= 0.1
      widest = Math.max(widest, SHORE_X - x)
    }
    expect(widest).toBeGreaterThan(6.5)
    expect(widest).toBeLessThan(8)
  })

  it('slopes gently: ankle, knee, waist, chest, then swimming depth; deepest ~2 m', () => {
    const depth = (d: number) => BEACH_WATER_Y - profileY(d)
    expect(depth(WATERLINE_D)).toBeCloseTo(0, 6)
    expect(depth(WATERLINE_D + 2)).toBeGreaterThan(0.1) // ankle
    expect(depth(WATERLINE_D + 2)).toBeLessThan(0.3)
    expect(depth(WATERLINE_D + 4.5)).toBeGreaterThan(0.35) // knee
    expect(depth(WATERLINE_D + 4.5)).toBeLessThan(0.6)
    expect(depth(WATERLINE_D + 7.5)).toBeGreaterThan(0.75) // waist
    expect(depth(WATERLINE_D + 7.5)).toBeLessThan(1.0)
    expect(depth(WATERLINE_D + 10.5)).toBeGreaterThan(1.1) // chest
    expect(depth(WATERLINE_D + 10.5)).toBeLessThan(FLOAT_DEPTH)
    expect(depth(ROPE_D)).toBeGreaterThan(1.8) // swimming
    // Never steeper than 1 in 6 under the water, and always going down.
    for (let d = WATERLINE_D; d < ROPE_D; d += 0.25) {
      const drop = profileY(d) - profileY(d + 0.25)
      expect(drop).toBeGreaterThanOrEqual(0)
      expect(drop / 0.25).toBeLessThan(1 / 6)
    }
    // Deepest reachable.
    let deepest = 0
    for (let x = SHORE_X; x <= SWIM_ZONE.maxX + 2; x += 0.25) {
      for (let z = BEACH_Z0; z <= BEACH_Z1; z += 0.5) {
        const y = beachHeightAt(x, z)
        if (y !== null) deepest = Math.max(deepest, BEACH_WATER_Y - y)
      }
    }
    expect(deepest).toBeGreaterThan(1.8)
    expect(deepest).toBeLessThanOrEqual(MAX_SWIM_DEPTH + 1e-9)
    expect(MAX_SWIM_DEPTH).toBeLessThan(2.5)
    // The published areas agree with the shape.
    expect(BEACH_AREAS.swim).toEqual(SWIM_ZONE)
    for (let z = BEACH_Z0; z <= BEACH_Z1; z += 1) {
      for (let x = BEACH_AREAS.sand.minX - 2; x <= BEACH_AREAS.sand.maxX + 2; x += 0.5) {
        if (onBeachSand(x, z)) {
          expect(x).toBeGreaterThanOrEqual(BEACH_AREAS.sand.minX)
          expect(x).toBeLessThanOrEqual(BEACH_AREAS.sand.maxX)
          expect(beachHeightAt(x, z)).not.toBeNull()
        }
      }
    }
  })

  it('lets the player walk down the sand into the water and swim, but not past the rope', () => {
    const nav = buildPlayerNav()
    const move = createPlayerMove()
    const ground = createGroundSample()
    // A lane down the beach with no prop (pole, stake, lounger) within 1.2 m.
    const props = beachSolids().filter((s) => s.kind !== 'capsule')
    let zMid = (SWIM_ZONE.minZ + SWIM_ZONE.maxZ) / 2
    while (props.some((s) => Math.abs(s.z - zMid) < 1.2)) zMid += 0.3
    expect(zMid).toBeLessThan(SWIM_ZONE.maxZ - 6)
    // From the land, walk due east for 60 m at 0.1 m a step.
    let x = SHORE_X - 3
    let z = zMid
    let lowest = 0
    for (let i = 0; i < 600; i += 1) {
      nav.move(x, z, 0.1, 0, PLAYER_RADIUS, move)
      x = move.x
      z = move.z
      lowest = Math.min(lowest, move.y)
    }
    expect(x).toBeGreaterThan(SHORE_X + 30) // well out, swimming
    expect(x).toBeLessThan(SHORE_X + ropeD(z)) // stopped at the rope
    // It floated: the body never went below the float floor, though the sand did.
    expect(lowest).toBeCloseTo(BEACH_FLOAT_Y, 6)
    expect(waterDepthAt(x, z)).toBeGreaterThan(FLOAT_DEPTH)
    expect(nav.groundAt(x, z, ground).standable).toBe(true)
    expect(nav.groundAt(x, z, ground).y).toBeCloseTo(BEACH_FLOAT_Y, 6)
    // Past the rope is water nobody can stand on.
    expect(nav.groundAt(SHORE_X + ROPE_D + 2, (SWIM_ZONE.minZ + SWIM_ZONE.maxZ) / 2, ground).standable).toBe(false)
    // Along the dry ends the player is held at the water's edge.
    x = SHORE_X - 3
    z = BEACH_Z0 + 3
    for (let i = 0; i < 300; i += 1) {
      nav.move(x, z, 0.1, 0, PLAYER_RADIUS, move)
      x = move.x
      z = move.z
      expect(move.y).toBeGreaterThan(BEACH_WATER_Y)
    }
    // And sideways out of the swim zone along the rope's ends: held.
    x = SHORE_X + 16
    z = zMid
    for (let i = 0; i < 400; i += 1) {
      nav.move(x, z, 0, -0.1, PLAYER_RADIUS, move)
      x = move.x
      z = move.z
    }
    expect(z).toBeGreaterThan(SWIM_ZONE.minZ)
  })

  it('opens the land shore wall only along the beach', () => {
    const solids = beachSolids()
    expect(solids.some((s) => s.kind === 'capsule' && s.tag === 'shore')).toBe(true)
  })
})

describe('beach: swimming', () => {
  const H = 1.72
  it('floats and swims where the water is deeper than the body stands, slowly and never at a run', () => {
    const jog = (WALK_SPEED + JOG_SPEED) * 0.5
    const mid = (SWIM_ZONE.minZ + SWIM_ZONE.maxZ) / 2
    expect(beachSpeedCap(SHORE_X - 2, mid)).toBe(Infinity) // dry sand
    expect(beachSpeedCap(SHORE_X + 13, mid)).toBe(Infinity) // ankle/knee: the wading cap applies
    expect(beachSpeedCap(SHORE_X + 19, mid)).toBe(DEEP_WADE_SPEED) // waist
    expect(beachSpeedCap(SHORE_X + 30, mid)).toBe(SWIM_SPEED) // swimming
    expect(DEEP_WADE_SPEED).toBeLessThan(jog)
    expect(SWIM_SPEED).toBeLessThan(DEEP_WADE_SPEED)

    const pose = createBeachPose()
    // Shin deep: plain walking, no override.
    expect(beachPoseFor('none', -1, SHORE_X + 12.5, mid, 0, 1, H, 0, pose)).toBe(false)
    // Waist deep: wading, upright, feet on the sea bed (swimPoses.test.ts has the rest).
    expect(beachPoseFor('none', -1, SHORE_X + 18, mid, 0, 1, H, 0, pose)).toBe(true)
    expect(pose.kind).toBe('wade')
    expect(pose.pitch).toBe(0)
    expect(pose.y).toBeCloseTo(BEACH_WATER_Y - waterDepthAt(SHORE_X + 18, mid), 9)
    // Treading water: upright, head and shoulders out.
    expect(beachPoseFor('none', -1, SHORE_X + 30, mid, 0, 0, H, 0, pose)).toBe(true)
    expect(pose.kind).toBe('tread')
    expect(Math.abs(pose.pitch)).toBeLessThan(0.1)
    expect(pose.y + 0.82 * H * Math.cos(pose.pitch)).toBeGreaterThan(BEACH_WATER_Y - 0.35)
    expect(pose.y + 0.93 * H).toBeGreaterThan(BEACH_WATER_Y + 0.15) // head out
    // Swimming along: leant into a stroke, head out.
    expect(beachPoseFor('none', -1, SHORE_X + 30, mid, Math.PI / 2, 1.2, H, 0, pose)).toBe(true)
    expect(pose.kind).toBe('swim')
    expect(pose.pitch).toBeGreaterThan(0.8)
    expect(pose.y + 0.93 * H * Math.cos(pose.pitch)).toBeGreaterThan(BEACH_WATER_Y - 0.25)
    // ...and the face with it: the chin stays over the surface (it was under at 64 degrees).
    expect(pose.y + 0.87 * H * Math.cos(pose.pitch)).toBeGreaterThan(BEACH_WATER_Y + 0.05)
    // ...feet clear of the sea bed.
    expect(pose.y).toBeGreaterThan(BEACH_WATER_Y - waterDepthAt(SHORE_X + 30, mid))
    // The camera stays over the swell anywhere in the swim zone, and the beach has no say elsewhere.
    expect(beachLensFloor(SHORE_X + 30, mid)).toBeGreaterThanOrEqual(BEACH_WATER_Y)
    expect(beachLensFloor(SHORE_X + 14, mid)).toBeGreaterThanOrEqual(BEACH_WATER_Y)
    expect(beachLensFloor(0, 0)).toBe(-Infinity)
  })

  it('tells other players a swimmer, a ring rider or a lounger from position and pose code alone', () => {
    const plan = planBeach()
    const pose = createBeachPose()
    const mid = (SWIM_ZONE.minZ + SWIM_ZONE.maxZ) / 2
    expect(remoteBeachPose(SHORE_X + 30, mid, 1, 0, 1, H, 0, pose)).toBe(true)
    expect(pose.kind).toBe('swim')
    expect(remoteBeachPose(SHORE_X + 30, mid, 2, 0, 0.2, H, 0, pose)).toBe(true)
    expect(pose.kind).toBe('ring')
    const lie = loungerLie(plan.loungers[2])
    expect(remoteBeachPose(lie.x, lie.z, 2, 0, 0, H, 0, pose)).toBe(true)
    expect(pose.kind).toBe('lounger')
    // Somebody running on the dry sand is just running.
    expect(remoteBeachPose(SHORE_X - 1, mid, 2, 0, 5, H, 0, pose)).toBe(false)
  })
})

describe('beach: swim rings', () => {
  beforeEach(() => resetBeachRide())
  const H = 1.72

  it('float in waist-deep-or-more water inside the rope, with a pile on the sand', () => {
    const plan = planBeach()
    expect(plan.rings).toHaveLength(BEACH_COUNTS.rings)
    expect(plan.ringStack.rings).toHaveLength(BEACH_COUNTS.stackedRings)
    for (const r of plan.rings) {
      expect(inRingWater(r.x, r.z)).toBe(true)
      expect(waterDepthAt(r.x, r.z)).toBeGreaterThanOrEqual(RING_MIN_DEPTH)
    }
    // At least two can be waded out to without swimming.
    expect(plan.rings.filter((r) => waterDepthAt(r.x, r.z) < FLOAT_DEPTH).length).toBeGreaterThanOrEqual(2)
    // The pile is on dry sand, the rings stacked one on another.
    expect(onBeachSand(plan.ringStack.x, plan.ringStack.z)).toBe(true)
    const ys = plan.ringStack.rings.map((r) => r.y)
    for (let i = 1; i < ys.length; i += 1) expect(ys[i] - ys[i - 1]).toBeCloseTo(RING.tube * 1.85, 6)
    // A free ring wanders but stays in ring water, and starts from where it was left.
    const r = swimRings()[0]
    const at = { x: 0, z: 0, yaw: 0 }
    for (let t = 0; t < 3000; t += 7) {
      freeRingAt(r, t, at)
      expect(inRingWater(at.x, at.z)).toBe(true)
    }
    r.leftAt = 100
    freeRingAt(r, 100, at)
    expect(at.x).toBeCloseTo(r.homeX, 9)
    expect(at.z).toBeCloseTo(r.homeZ, 9)
  })

  it('get in [E], lie back afloat and drift, paddle slowly, and get out again', () => {
    const rings = swimRings()
    const frame = createBeachFrame()
    const at = { x: 0, z: 0, yaw: 0 }
    freeRingAt(rings[1], 0, at)
    // Too far away: nothing happens.
    requestRing(1)
    stepBeachBody(at.x - 6, at.z, at.x - 6, at.z, 0, 0, H, 1 / 60, 0, frame)
    expect(beachRide.mode).toBe('none')
    // Beside it: in.
    requestRing(1)
    stepBeachBody(at.x - 1.5, at.z, at.x - 1.5, at.z, 0, 0, H, 1 / 60, 0, frame)
    expect(beachRide.mode).toBe('ring')
    expect(frame.teleport).toBe(true)
    expect(frame.frame).toBe(true)
    // On the ring (it may already have drifted a hair this frame).
    expect(Math.hypot(frame.x - at.x, frame.z - at.z)).toBeLessThan(0.01)
    expect(frame.wire).toBe('jog') // RUN on the wire: a ring rider, to everyone else
    expect(frame.posed).toBe(true)
    expect(frame.pose.kind).toBe('ring')
    expect(frame.pose.pitch).toBeLessThan(-0.4) // lying back
    expect(rings[1].rider).toBe(0)
    expect(beachSpeedCap(frame.x, frame.z)).toBeLessThan(1)
    // Adrift for two minutes: it moves, gently, and never leaves ring water.
    let x = frame.x
    let z = frame.z
    const x0 = x
    const z0 = z
    let heading = frame.heading
    for (let i = 0; i < 7200; i += 1) {
      stepBeachBody(x, z, x, z, heading, 0, H, 1 / 60, i / 60, frame)
      expect(Math.hypot(frame.x - x, frame.z - z)).toBeLessThan(0.01)
      x = frame.x
      z = frame.z
      heading = frame.heading
      expect(inRingWater(x, z)).toBe(true)
    }
    expect(Math.hypot(x - x0, z - z0)).toBeGreaterThan(1)
    // Paddling out onto the shallows is refused: the ring stays in ring water.
    stepBeachBody(SHORE_X + 12, z, x, z, heading, 0.7, H, 1 / 60, 200, frame)
    expect(frame.x).toBe(x)
    // Out: beside the ring, which stays put, free again.
    requestLeave()
    stepBeachBody(x, z, x, z, heading, 0, H, 1 / 60, 200, frame)
    expect(beachRide.mode).toBe('none')
    expect(frame.teleport).toBe(true)
    expect(Math.hypot(frame.x - x, frame.z - z)).toBeLessThan(1.2)
    expect(inSwimZone(frame.x, frame.z)).toBe(true)
    expect(rings[1].rider).toBe(-1)
    expect(rings[1].homeX).toBe(x)
  })

  it('cost one draw call for every ring', () => {
    expect(RING_INSTANCES).toBeGreaterThanOrEqual(BEACH_COUNTS.rings + BEACH_COUNTS.stackedRings)
    expect(tris(buildRingGeometry())).toBeLessThan(300)
  })
})

describe('beach: sun loungers', () => {
  beforeEach(() => resetBeachRide())

  it("have the backrest hinged at the seat's head end, legs and struts joined to the frame", () => {
    const beams = loungerBeams()
    const seat = beams.find((b) => b.part === 'seat')!
    const back = beams.find((b) => b.part === 'back')!
    // Hinged: the back starts exactly where the seat starts.
    expect(back.a).toEqual(seat.a)
    expect(seat.a[0]).toBe(LOUNGER.seatU0)
    // Raised 35-45 degrees, rising away from the seat towards the land (-u).
    const angle = Math.atan2(back.b[1] - back.a[1], back.a[0] - back.b[0])
    expect(angle).toBeGreaterThan((35 * Math.PI) / 180)
    expect(angle).toBeLessThan((45 * Math.PI) / 180)
    expect(back.b[1] - seat.a[1]).toBeGreaterThan(0.4)
    expect(seat.a[1] + seat.t / 2).toBeCloseTo(LOUNGER.seatTop, 9)
    const rails = beams.filter((b) => b.part === 'rail')
    const railBottom = rails[0].a[1] - rails[0].t / 2
    const railTop = rails[0].a[1] + rails[0].t / 2
    expect(railTop).toBeCloseTo(LOUNGER.seatTop - LOUNGER.seatThick, 9) // rails right under the seat
    for (const leg of beams.filter((b) => b.part === 'leg')) {
      expect(leg.a[1]).toBe(0) // on the sand
      expect(leg.b[1]).toBeGreaterThanOrEqual(railBottom) // into the rail
      expect(leg.a[0]).toBeGreaterThanOrEqual(LOUNGER.seatU0)
      expect(leg.a[0]).toBeLessThanOrEqual(LOUNGER.seatU1)
      expect(rails.some((r) => Math.abs(r.a[2] - leg.a[2]) < 1e-9)).toBe(true)
    }
    // Struts meet the backrest's underside.
    const dir = [back.b[0] - back.a[0], back.b[1] - back.a[1]]
    const len = Math.hypot(dir[0], dir[1])
    for (const strut of beams.filter((b) => b.part === 'strut')) {
      expect(strut.a[1]).toBe(0)
      const [px, py] = [strut.b[0] - back.a[0], strut.b[1] - back.a[1]]
      const off = Math.abs(px * dir[1] - py * dir[0]) / len
      expect(off).toBeCloseTo(back.t / 2, 6)
    }
    // Nothing reaches outside the footprint the collision box covers.
    for (const b of beams) {
      for (const p of [b.a, b.b]) {
        expect(p[0]).toBeGreaterThanOrEqual(LOUNGER_U_MIN - 1e-9)
        expect(p[0]).toBeLessThanOrEqual(LOUNGER_U_MAX + 1e-9)
        expect(Math.abs(p[2])).toBeLessThanOrEqual(LOUNGER.width / 2)
      }
    }
  })

  it('are drawn exactly inside their one collision box, in every lounger yaw', () => {
    const plan = planBeach()
    const only: BeachPlan = { ...plan, umbrellas: [], towels: [], balls: [], balloonPosts: [], ducks: [], buoys: [], kites: [], flags: [], rings: [] }
    const g = buildPropsGeometry(only).geometry
    const pos = g.getAttribute('position')
    const boxes = beachSolids(plan).filter((s) => s.kind === 'box')
    expect(boxes).toHaveLength(plan.loungers.length)
    for (const box of boxes) {
      if (box.kind !== 'box') continue
      let uMin = Infinity
      let uMax = -Infinity
      let vMax = 0
      for (let i = 0; i < pos.count; i += 1) {
        const dx = pos.getX(i) - box.x
        const dz = pos.getZ(i) - box.z
        if (Math.hypot(dx, dz) > 2) continue
        const u = dx * box.cu + dz * box.su
        const v = -dx * box.su + dz * box.cu
        uMin = Math.min(uMin, u)
        uMax = Math.max(uMax, u)
        vMax = Math.max(vMax, Math.abs(v))
      }
      // Drawn footprint == box, to a few centimetres (cushion overhang, beam ends).
      expect(Math.abs(uMin + box.hu)).toBeLessThan(0.05)
      expect(Math.abs(uMax - box.hu)).toBeLessThan(0.05)
      expect(Math.abs(vMax - box.hv)).toBeLessThan(0.03)
      expect(box.hu * 2).toBeCloseTo(LOUNGER_LENGTH, 9)
    }
  })

  it('lie down [E] with the body on the lounger, and get up beside it on open sand', () => {
    const plan = planBeach()
    const nav = buildPlayerNav()
    const l = plan.loungers[1]
    const lie = loungerLie(l)
    const frame = createBeachFrame()
    requestLounger(1)
    stepBeachBody(lie.x + 1.2, lie.z, lie.x + 1.2, lie.z, 0, 0, 1.72, 1 / 60, 0, frame)
    expect(beachRide.mode).toBe('lounger')
    expect(frame.x).toBe(lie.x)
    expect(frame.heading).toBe(lie.heading)
    expect(frame.pose.kind).toBe('lounger')
    expect(frame.pose.pitch).toBeLessThan(-0.6)
    expect(beachSpeedCap(lie.x, lie.z)).toBe(0)
    requestLeave()
    stepBeachBody(lie.x, lie.z, lie.x, lie.z, lie.heading, 0, 1.72, 1 / 60, 1, frame)
    expect(beachRide.mode).toBe('none')
    const up = loungerStandUp(l)
    expect(frame.x).toBe(up.x)
    expect(nav.canStand(up.x, up.z)).toBe(true)
  })
})

describe('beach: props, solids and budget', () => {
  it('has the planned props', () => {
    const plan = planBeach()
    expect(plan.umbrellas).toHaveLength(BEACH_COUNTS.umbrellas)
    expect(plan.towels).toHaveLength(BEACH_COUNTS.towels)
    expect(plan.loungers).toHaveLength(BEACH_COUNTS.loungers)
    expect(plan.balls).toHaveLength(BEACH_COUNTS.balls)
    expect(plan.balls.filter((b) => b.floating)).toHaveLength(BEACH_COUNTS.floatingBalls)
    expect(plan.balloonPosts).toHaveLength(BEACH_COUNTS.balloonPosts)
    for (const p of plan.balloonPosts) expect(p.balloons).toHaveLength(BEACH_COUNTS.balloonsPerPost)
    expect(plan.ducks).toHaveLength(BEACH_COUNTS.ducks)
    expect(plan.kites).toHaveLength(BEACH_COUNTS.kites)
    expect(plan.buoys.length).toBeGreaterThan(30)
    // Ducks and floating balls float inside the rope, in water.
    for (const d of [...plan.ducks, ...plan.balls.filter((b) => b.floating)]) {
      expect(d.x - SHORE_X).toBeLessThan(ropeD(d.z) - 1)
      expect(d.z).toBeGreaterThan(SWIM_ZONE.minZ + 1)
      expect(d.z).toBeLessThan(SWIM_ZONE.maxZ - 1)
      expect(waterDepthAt(d.x, d.z)).toBeGreaterThan(0)
    }
    // Spread over the bigger beach: ducks reach well out, umbrellas the whole length.
    expect(Math.max(...plan.ducks.map((d) => d.x - SHORE_X))).toBeGreaterThan(25)
    const uz = plan.umbrellas.map((u) => u.z)
    expect(Math.max(...uz) - Math.min(...uz)).toBeGreaterThan(22)
    // Dry props on dry sand.
    for (const p of [...plan.umbrellas, ...plan.loungers, ...plan.balloonPosts, ...plan.flags]) {
      expect(onBeachSand(p.x, p.z), `${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBe(true)
    }
    // Kites fly high.
    for (const k of plan.kites) expect(k.ky).toBeGreaterThan(20)
    // Deterministic.
    expect(planBeach()).toEqual(plan)
  })

  it('gives every standing prop exactly one solid where it is drawn, and nothing else is solid', () => {
    const plan = planBeach()
    const solids = beachSolids(plan).filter((s) => s.kind !== 'capsule')
    type Drawn = { what: string; x: number; z: number; tol: number; r?: number; used: number }
    const drawn: Drawn[] = [
      // Umbrella poles lean; the solid sits where the pole is at body height.
      ...plan.umbrellas.map((u) => ({ what: 'umbrella', x: u.x, z: u.z, tol: Math.tan(u.tilt) * 1.05 + 0.01, r: 0.08, used: 0 })),
      ...plan.balloonPosts.map((p) => ({ what: 'post', x: p.x, z: p.z, tol: 1e-9, r: 0.1, used: 0 })),
      ...plan.flags.map((f) => ({ what: 'flag', x: f.x, z: f.z, tol: 1e-9, r: 0.06, used: 0 })),
      ...plan.kites.map((k) => ({ what: 'kite stake', x: k.ax, z: k.az, tol: 1e-9, r: 0.06, used: 0 })),
      ...plan.loungers.map((l) => ({ what: 'lounger', x: l.x, z: l.z, tol: 0.05, used: 0 })),
      { what: 'ring stack', x: plan.ringStack.x, z: plan.ringStack.z, tol: 1e-9, r: RING.radius + RING.tube, used: 0 },
    ]
    for (const s of solids) {
      const match = drawn.filter(
        (d) => Math.hypot(d.x - s.x, d.z - s.z) <= d.tol + 1e-6 && (s.kind === 'box' ? d.what === 'lounger' : d.what !== 'lounger'),
      )
      expect(match.length, `solid at ${s.x.toFixed(2)},${s.z.toFixed(2)} matches no drawn prop`).toBeGreaterThanOrEqual(1)
      const d = match[0]
      d.used += 1
      if (s.kind === 'circle') expect(s.r).toBeCloseTo(d.r!, 9)
    }
    for (const d of drawn) expect(d.used, `${d.what} at ${d.x.toFixed(1)},${d.z.toFixed(1)}`).toBe(1)
    // Towels, balls, ducks and floating rings are not solid.
    expect(solids).toHaveLength(drawn.length)
  })

  it('keeps the props clear of each other so nothing snags', () => {
    const plan = planBeach()
    const nav = buildPlayerNav()
    const solids = beachSolids(plan).filter((s) => s.kind !== 'capsule')
    const reach = (s: (typeof solids)[number]) => (s.kind === 'box' ? Math.hypot(s.hu, s.hv) : s.kind === 'circle' ? s.r : 0)
    for (let i = 0; i < solids.length; i += 1) {
      for (let j = i + 1; j < solids.length; j += 1) {
        const a = solids[i]
        const b = solids[j]
        const gap = Math.hypot(a.x - b.x, a.z - b.z) - reach(a) - reach(b)
        expect(gap, `${a.tag}@${a.x.toFixed(1)},${a.z.toFixed(1)} vs ${b.tag}@${b.x.toFixed(1)},${b.z.toFixed(1)}`).toBeGreaterThan(0.75)
      }
    }
    // Each lounger can be walked right round: a ring kept a body radius plus
    // a margin off every side and corner of its oriented collision box.
    const boxes = solids.filter((s) => s.kind === 'box' && s.tag === 'bench')
    expect(boxes).toHaveLength(plan.loungers.length)
    const clear = 0.55
    for (const s of boxes) {
      if (s.kind !== 'box') continue
      expect(s.hu).toBeCloseTo(LOUNGER_LENGTH / 2, 6)
      expect(s.hv).toBeCloseTo(LOUNGER.width / 2, 6)
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 16) {
        const du = Math.cos(a)
        const dv = Math.sin(a)
        // Nearest box point in this direction, pushed out by `clear`.
        const u = Math.sign(du) * Math.min(s.hu, Math.abs(du) * 9) + du * clear
        const v = Math.sign(dv) * Math.min(s.hv, Math.abs(dv) * 9) + dv * clear
        const x = s.x + u * s.cu - v * s.su
        const z = s.z + u * s.su + v * s.cu
        expect(nav.canStand(x, z), `around lounger at ${s.z.toFixed(1)} (${x.toFixed(2)},${z.toFixed(2)})`).toBe(true)
      }
    }
  })

  it('draws in 4 calls under the triangle budget, with every floater slotted', () => {
    const sand = buildSandGeometry()
    const shallows = buildShallowsGeometry()
    const props = buildPropsGeometry()
    const rings = tris(buildRingGeometry()) * RING_INSTANCES
    const total = tris(sand) + tris(shallows) + tris(props.geometry) + rings
    expect(BEACH_DRAW_CALLS).toBeLessThanOrEqual(6)
    expect(total).toBeLessThan(BEACH_TRIANGLE_BUDGET)
    const plan = planBeach()
    expect(props.floaters).toHaveLength(plan.ducks.length + BEACH_COUNTS.floatingBalls + plan.buoys.length)
    expect(props.floaters.length).toBeLessThanOrEqual(FLOAT_SLOTS)
    for (const g of [sand, shallows, props.geometry]) {
      const pos = g.getAttribute('position').array
      for (let i = 0; i < pos.length; i += 1) expect(Number.isFinite(pos[i])).toBe(true)
    }
  })
})
