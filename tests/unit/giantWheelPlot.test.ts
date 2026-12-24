/**
 * The giant wheel plot (`src/world/giantwheel/plot.ts`): reserved ground for
 * a Ferris wheel that is not built yet. Dry land in map cell F4, held by
 * `city/extent`, and clear of everything else in the festival.
 */

import { describe, expect, it } from 'vitest'

import { KEPT_SITES, RESERVED_SITES, onLand } from '../../src/world/city/extent'
import { createCrowd, stepCrowd } from '../../src/world/crowd/behaviours'
import { FENCE_LANDS, fencedLandAt } from '../../src/world/fence/plan'
import {
  GIANT_WHEEL_CORNERS,
  GIANT_WHEEL_LABEL,
  GIANT_WHEEL_PLOT,
  GIANT_WHEEL_PLOT_BOUNDS,
  distanceToGiantWheelPlot,
  inGiantWheelPlot,
} from '../../src/world/giantwheel/plot'
import { cellAt } from '../../src/world/map/grid'
import { MAP_LABELS } from '../../src/world/map/labels'
import { TREE } from '../../src/world/marine/composition'
import { buildFestivalSolids, inWater } from '../../src/world/navigation/festivalSolids'
import { LANDMARKS } from '../../src/world/passport/landmarks'
import { PHOTO_SPOTS, SPOT_KEEP_RADIUS } from '../../src/world/photospots/sites'
import { stallSites } from '../../src/world/shops/stallLayout'
import { PAPPANJI_KEEP_OUT_RADIUS } from '../../src/world/stage/audienceZones'
import { CLUB_SITES, PAPPANJI_SITE, STAGE_AUDIENCE, stageSiteToWorld } from '../../src/world/stage/site'
import { STAR_SPOTS } from '../../src/world/starhunt/spots'
import {
  BARRIER_LINE,
  DANCE_ZONE_POLYGON,
  RIG_FOOTPRINT_QUAD,
  SPEAKER_STACKS,
} from '../../src/world/veli/dj/danceZone'
import { veliToWorld } from '../../src/world/veli/frame'
import { OPENING_CAMERA_POSITION } from '../../src/world/openingView'

const P = GIANT_WHEEL_PLOT

function samples(box: { minX: number; maxX: number; minZ: number; maxZ: number }, step = 1): [number, number][] {
  const out: [number, number][] = []
  for (let x = box.minX; x <= box.maxX + 1e-9; x += step) {
    for (let z = box.minZ; z <= box.maxZ + 1e-9; z += step) out.push([x, z])
  }
  return out
}

describe('giant wheel plot', () => {
  it('is a planned, giant-wheel-sized plot centred in map cell F4', () => {
    expect(P.status).toBe('planned')
    expect(P.cell).toBe('F4')
    expect(cellAt(P.x, P.z)?.label).toBe('F4')
    expect(P.wheelDiameter).toBeGreaterThanOrEqual(50)
    expect(P.wheelDiameter).toBeLessThanOrEqual(60)
    expect(P.length).toBeGreaterThan(P.baseLength)
    expect(P.width).toBeGreaterThan(P.baseWidth)
    expect(P.length * P.width).toBeGreaterThanOrEqual(36 * 24)
    expect(P.note.length).toBeGreaterThan(0)
  })

  it('turns the wheel face to the opening camera', () => {
    // The wheel's plane must be square to the line of sight from the opening
    // camera (2026-12-24): its face, the axle direction, points at the camera.
    const plane = [Math.cos(P.planeYaw), Math.sin(P.planeYaw)]
    const tx = OPENING_CAMERA_POSITION[0] - P.x
    const tz = OPENING_CAMERA_POSITION[2] - P.z
    const len = Math.hypot(tx, tz)
    // The plane is within a degree of perpendicular to the sight line...
    expect(Math.abs(plane[0] * tx + plane[1] * tz) / len).toBeLessThan(Math.sin(Math.PI / 180))
    // ...and that is nearly east-west, no longer the old north-south plane.
    expect(Math.abs(Math.cos(P.planeYaw))).toBeGreaterThan(0.95)
  })

  it('is reserved in city/extent, on dry land inside the Party Side fence', () => {
    const reserved = RESERVED_SITES.find((s) => s.id === 'giantWheel')
    expect(reserved?.bounds).toEqual(GIANT_WHEEL_PLOT_BOUNDS)
    const bad = samples(GIANT_WHEEL_PLOT_BOUNDS, 1)
      .filter(([x, z]) => inGiantWheelPlot(x, z))
      .filter(([x, z]) => !onLand(x, z) || inWater(x, z) || fencedLandAt(x, z) !== 'partySide')
    expect(bad.slice(0, 5)).toEqual([])
    for (const [x, z] of GIANT_WHEEL_CORNERS) expect(onLand(x, z)).toBe(true)
  })

  it('has nothing else placed on it', () => {
    const on: string[] = []
    const check = (what: string, x: number, z: number, pad = 0) => {
      if (distanceToGiantWheelPlot(x, z) <= pad) on.push(`${what} (${x.toFixed(1)}, ${z.toFixed(1)})`)
    }
    for (const s of stallSites()) {
      const [x, z] = veliToWorld(s.position.x, s.position.z)
      check('stall', x, z, 3)
    }
    {
      const [x, z] = veliToWorld(PAPPANJI_SITE[0], PAPPANJI_SITE[1])
      check('pappanji', x, z, PAPPANJI_KEEP_OUT_RADIUS)
    }
    for (const c of CLUB_SITES) {
      const [x, z] = veliToWorld(c[0], c[1])
      check('club effigy', x, z, 4)
    }
    for (const p of [...DANCE_ZONE_POLYGON, ...SPEAKER_STACKS, ...BARRIER_LINE, ...RIG_FOOTPRINT_QUAD]) {
      const [x, z] = veliToWorld(p[0], p[1])
      check('dj', x, z, 1)
    }
    // The main stage's deck and its whole audience, sampled in the stage's frame.
    for (let f = -3; f <= STAGE_AUDIENCE.far; f += 0.5) {
      for (let l = -STAGE_AUDIENCE.halfWidth; l <= STAGE_AUDIENCE.halfWidth; l += 0.5) {
        const [x, z] = stageSiteToWorld(f, l)
        check('main stage / audience', x, z, 1)
      }
    }
    for (const s of PHOTO_SPOTS) check(`photo spot ${s.id}`, s.x, s.z, SPOT_KEEP_RADIUS)
    for (const s of STAR_SPOTS) check(`star ${s.id}`, s.x, s.z, 1)
    for (const l of LANDMARKS) for (const s of l.spots) check(`landmark ${l.id}`, s.x, s.z)
    for (const land of FENCE_LANDS) for (const post of land.posts) check(`${land.id} fence post`, post.x, post.z, 1)
    for (const k of KEPT_SITES) {
      // The DJ stage is rotated: its kept box is a loose union with empty
      // corners, and its real parts are checked one by one above.
      if (k.id === 'djStage') continue
      const b = k.bounds
      for (const [x, z] of samples(b, 1)) check(`kept site ${k.id}`, x, z)
    }
    for (const s of buildFestivalSolids()) {
      if (s.kind === 'circle') check(`solid ${s.tag}`, s.x, s.z, s.r)
      else if (s.kind === 'capsule') {
        for (let t = 0; t <= 1; t += 0.05) check(`solid ${s.tag}`, s.ax + (s.bx - s.ax) * t, s.az + (s.bz - s.az) * t, s.r)
      } else {
        for (let a = -1; a <= 1; a += 0.25) {
          for (let b = -1; b <= 1; b += 0.25) {
            check(`solid ${s.tag}`, s.x + a * s.hu * s.cu - b * s.hv * s.su, s.z + a * s.hu * s.su + b * s.hv * s.cu)
          }
        }
      }
    }
    expect([...new Set(on)].slice(0, 10)).toEqual([])
  })

  it('is kept clear by the crowd', () => {
    const world = createCrowd({ count: 880, centerX: TREE[0], centerZ: TREE[1] })
    world.density = 1
    world.phase = 0.55
    const on: string[] = []
    for (let i = 0; i < 60 * 20; i += 1) {
      stepCrowd(world, 1 / 60)
      if (i % 60 !== 0) continue
      for (const a of world.agents) if (a.visible && inGiantWheelPlot(a.x, a.z, 0.5)) on.push(`(${a.x.toFixed(1)}, ${a.z.toFixed(1)})`)
    }
    expect(on.slice(0, 5)).toEqual([])
  }, 120_000)

  it('is labelled on the map, in progress', () => {
    const label = MAP_LABELS.find((l) => l.id === 'giantwheel')
    expect(label?.text).toBe('Giant wheel (in progress)')
    expect(label?.text).toBe(GIANT_WHEEL_LABEL)
    expect(label?.x).toBe(P.x)
    expect(label?.z).toBe(P.z)
  })
})
