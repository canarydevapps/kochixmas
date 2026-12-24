/**
 * The lighthouse plot (`src/world/lighthouse/plot.ts`): reserved ground for a
 * tower that is not built yet. It must be dry land, at the water's edge, and
 * clear of everything else in the festival.
 */

import { describe, expect, it } from 'vitest'

import { KEPT_SITES, LAND_OUTER, RESERVED_SHORE_CLEARANCE, RESERVED_SITES, onLand } from '../../src/world/city/extent'
import { createCrowd, stepCrowd } from '../../src/world/crowd/behaviours'
import { FENCE_LANDS, fencedLandAt } from '../../src/world/fence/plan'
import {
  LIGHTHOUSE_LABEL,
  LIGHTHOUSE_PLOT,
  LIGHTHOUSE_PLOT_BOUNDS,
  inLighthousePlot,
} from '../../src/world/lighthouse/plot'
import { cellAt } from '../../src/world/map/grid'
import { MAP_LABELS } from '../../src/world/map/labels'
import { TREE } from '../../src/world/marine/composition'
import { buildFestivalSolids, inWater, type Solid } from '../../src/world/navigation/festivalSolids'
import { LANDMARKS } from '../../src/world/passport/landmarks'
import { PHOTO_SPOTS, SPOT_KEEP_RADIUS } from '../../src/world/photospots/sites'
import { stallSites } from '../../src/world/shops/stallLayout'
import { PAPPANJI_KEEP_OUT_RADIUS, STAGE_DEPTH, STAGE_WIDTH } from '../../src/world/stage/audienceZones'
import { CLUB_SITES, PAPPANJI_SITE, STAGE_WORLD } from '../../src/world/stage/site'
import { STAR_SPOTS } from '../../src/world/starhunt/spots'
import { BARRIER_LINE, DANCE_ZONE_POLYGON, RIG_FOOTPRINT_QUAD, SPEAKER_STACKS } from '../../src/world/veli/dj/danceZone'
import { veliToWorld } from '../../src/world/veli/frame'

const P = LIGHTHOUSE_PLOT
const R = P.radius
const dist = (x: number, z: number) => Math.hypot(x - P.x, z - P.z)

/** Points on a grid over a box, step metres apart. */
function samples(box: { minX: number; maxX: number; minZ: number; maxZ: number }, step = 1): [number, number][] {
  const out: [number, number][] = []
  for (let x = box.minX; x <= box.maxX + 1e-9; x += step) {
    for (let z = box.minZ; z <= box.maxZ + 1e-9; z += step) out.push([x, z])
  }
  return out
}

/** Distance from the plot centre to a solid's nearest point, minus its radius. */
function clearance(s: Solid): number {
  if (s.kind === 'circle') return dist(s.x, s.z) - s.r
  if (s.kind === 'capsule') {
    const dx = s.bx - s.ax
    const dz = s.bz - s.az
    const len2 = dx * dx + dz * dz
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((P.x - s.ax) * dx + (P.z - s.az) * dz) / len2))
    return dist(s.ax + dx * t, s.az + dz * t) - s.r
  }
  // Oriented box: into its local frame, clamp, measure.
  const rx = P.x - s.x
  const rz = P.z - s.z
  const u = rx * s.cu + rz * s.su
  const v = -rx * s.su + rz * s.cu
  const cu = Math.max(-s.hu, Math.min(s.hu, u))
  const cv = Math.max(-s.hv, Math.min(s.hv, v))
  return Math.hypot(u - cu, v - cv)
}

describe('lighthouse plot', () => {
  it('is a planned 12-16 m plot round an 6-8 m base, in map cell K3', () => {
    expect(P.status).toBe('planned')
    expect(2 * R).toBeGreaterThanOrEqual(12)
    expect(2 * R).toBeLessThanOrEqual(16)
    expect(2 * P.baseRadius).toBeGreaterThanOrEqual(6)
    expect(2 * P.baseRadius).toBeLessThanOrEqual(8)
    expect(R).toBeGreaterThan(P.baseRadius)
    expect(P.cell).toBe('K3')
    expect(cellAt(P.x, P.z)?.label).toBe(P.cell)
    expect(P.note.length).toBeGreaterThan(0)
  })

  it('is reserved in city/extent, and the land holds it plus its shore clearance', () => {
    expect(RESERVED_SITES.map((s) => s.id)).toContain('lighthouse')
    const guard = {
      minX: LIGHTHOUSE_PLOT_BOUNDS.minX - RESERVED_SHORE_CLEARANCE,
      maxX: LIGHTHOUSE_PLOT_BOUNDS.maxX + RESERVED_SHORE_CLEARANCE,
      minZ: LIGHTHOUSE_PLOT_BOUNDS.minZ - RESERVED_SHORE_CLEARANCE,
      maxZ: LIGHTHOUSE_PLOT_BOUNDS.maxZ + RESERVED_SHORE_CLEARANCE,
    }
    expect(guard.minX).toBeGreaterThanOrEqual(LAND_OUTER.minX)
    expect(guard.maxX).toBeLessThanOrEqual(LAND_OUTER.maxX)
    expect(guard.minZ).toBeGreaterThanOrEqual(LAND_OUTER.minZ)
    expect(guard.maxZ).toBeLessThanOrEqual(LAND_OUTER.maxZ)
    // The shoreline polygon itself, sampled, not just its bounding box.
    const offLand = samples(guard, 0.5).filter(([x, z]) => !onLand(x, z))
    expect(offLand.slice(0, 5)).toEqual([])
  })

  it('is dry ground at the water\'s edge', () => {
    const wet = samples(LIGHTHOUSE_PLOT_BOUNDS, 0.5).filter(([x, z]) => inLighthousePlot(x, z) && inWater(x, z))
    expect(wet.slice(0, 5)).toEqual([])
    // Water within a few metres of the plot's rim, round at least part of it.
    let seaward = 0
    for (let a = 0; a < 360; a += 5) {
      const t = (a * Math.PI) / 180
      const at = R + 3
      if (inWater(P.x + Math.cos(t) * at, P.z + Math.sin(t) * at)) seaward += 1
    }
    expect(seaward).toBeGreaterThan(0)
  })

  it('is inside the Party Side fence, with no fence post on it', () => {
    const outside = samples(LIGHTHOUSE_PLOT_BOUNDS).filter(([x, z]) => inLighthousePlot(x, z) && fencedLandAt(x, z) !== 'partySide')
    expect(outside.slice(0, 5)).toEqual([])
    for (const land of FENCE_LANDS) {
      for (const post of land.posts) expect(inLighthousePlot(post.x, post.z, 1), `${land.id} post`).toBe(false)
    }
  })

  it('has nothing else placed on it', () => {
    const near: string[] = []
    const check = (what: string, x: number, z: number, pad = 0) => {
      if (inLighthousePlot(x, z, pad)) near.push(`${what} (${x.toFixed(1)}, ${z.toFixed(1)})`)
    }
    for (const s of stallSites()) {
      const [x, z] = veliToWorld(s.position.x, s.position.z)
      check('stall', x, z, 3)
    }
    check('main stage', STAGE_WORLD[0], STAGE_WORLD[1], Math.hypot(STAGE_WIDTH, STAGE_DEPTH) / 2)
    {
      const [x, z] = veliToWorld(PAPPANJI_SITE[0], PAPPANJI_SITE[1])
      check('pappanji', x, z, PAPPANJI_KEEP_OUT_RADIUS)
    }
    for (const c of CLUB_SITES) {
      const [x, z] = veliToWorld(c[0], c[1])
      check('club effigy', x, z, 4)
    }
    for (const p of [...DANCE_ZONE_POLYGON, ...SPEAKER_STACKS, ...BARRIER_LINE]) {
      const [x, z] = veliToWorld(p[0], p[1])
      check('dj', x, z, 1)
    }
    {
      // The rig's REAL (turned) footprint, sampled over the quad: its
      // axis-aligned bound has empty corners that reach toward the plot.
      const [a, b, c, d] = RIG_FOOTPRINT_QUAD
      for (let u = 0; u <= 1 + 1e-9; u += 0.02) {
        for (let v = 0; v <= 1 + 1e-9; v += 0.02) {
          const x = (1 - u) * (1 - v) * a[0] + u * (1 - v) * b[0] + u * v * c[0] + (1 - u) * v * d[0]
          const z = (1 - u) * (1 - v) * a[1] + u * (1 - v) * b[1] + u * v * c[1] + (1 - u) * v * d[1]
          const [wx, wz] = veliToWorld(x, z)
          check('dj rig', wx, wz, 1)
        }
      }
    }
    for (const s of PHOTO_SPOTS) check(`photo spot ${s.id}`, s.x, s.z, SPOT_KEEP_RADIUS)
    for (const s of STAR_SPOTS) check(`star ${s.id}`, s.x, s.z, 1)
    for (const l of LANDMARKS) for (const s of l.spots) check(`landmark ${l.id}`, s.x, s.z)
    for (const k of KEPT_SITES) {
      // The DJ stage is rotated, so its kept box is a loose union of rig, floor,
      // speakers and barrier with empty corners; those parts are checked one by
      // one above, and its solids below.
      if (k.id === 'djStage') continue
      const b = k.bounds
      check(`kept site ${k.id}`, Math.max(b.minX, Math.min(b.maxX, P.x)), Math.max(b.minZ, Math.min(b.maxZ, P.z)))
    }
    for (const s of buildFestivalSolids()) if (clearance(s) < R) near.push(`solid ${s.tag} (${s.kind})`)
    expect(near).toEqual([])
  })

  it('is kept clear by the crowd', () => {
    const world = createCrowd({ count: 880, centerX: TREE[0], centerZ: TREE[1] })
    world.density = 1
    world.phase = 0.55
    const on: string[] = []
    for (let i = 0; i < 60 * 20; i += 1) {
      stepCrowd(world, 1 / 60)
      if (i % 60 !== 0) continue
      for (const a of world.agents) if (a.visible && inLighthousePlot(a.x, a.z, 1)) on.push(`(${a.x.toFixed(1)}, ${a.z.toFixed(1)})`)
    }
    expect(on.slice(0, 5)).toEqual([])
  }, 120_000)

  it('is labelled on the map, in progress', () => {
    const label = MAP_LABELS.find((l) => l.id === 'lighthouse')
    expect(label?.text).toBe('Lighthouse (in progress)')
    expect(label?.text).toBe(LIGHTHOUSE_LABEL)
    expect(label?.x).toBe(P.x)
    expect(label?.z).toBe(P.z)
  })
})
