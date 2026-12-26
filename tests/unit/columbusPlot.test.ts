/**
 * The Columbus ride plot (`src/world/columbus/plot.ts`): reserved ground for a
 * swinging-boat ride that is not built yet. On the diagonal grass edge from
 * map cell E12 to F13, dry Tree Side land held by `city/extent`, and clear of
 * everything else in the festival.
 */

import { describe, expect, it } from 'vitest'

import { KEPT_SITES, RESERVED_SITES, onLand } from '../../src/world/city/extent'
import { getAreas } from '../../src/world/city/layoutData'
import {
  COLUMBUS_CORNERS,
  COLUMBUS_EDGE,
  COLUMBUS_LABEL,
  COLUMBUS_PLOT,
  COLUMBUS_PLOT_BOUNDS,
  distanceToColumbusPlot,
  fromColumbusFrame,
  inColumbusPlot,
  toColumbusFrame,
} from '../../src/world/columbus/plot'
import { buildColumbusPlotLayers } from '../../src/world/columbus/plotGeometry'
import { FENCE_LANDS, fencedLandAt } from '../../src/world/fence/plan'
import { cellAt } from '../../src/world/map/grid'
import { MAP_LABELS } from '../../src/world/map/labels'
import { WALKWAY } from '../../src/world/marine/composition'
import { WALKWAY_WIDTH } from '../../src/world/marine/walkway/paving'
import { buildFestivalSolids, inWater } from '../../src/world/navigation/festivalSolids'
import { columbusSolids } from '../../src/world/columbus/site'
import { LANDMARKS } from '../../src/world/passport/landmarks'
import { PHOTO_SPOTS, SPOT_KEEP_RADIUS } from '../../src/world/photospots/sites'
import { stallSites } from '../../src/world/shops/stallLayout'
import { CLUB_SITES } from '../../src/world/stage/site'
import { STAR_SPOTS } from '../../src/world/starhunt/spots'
import { veliToWorld } from '../../src/world/veli/frame'

const P = COLUMBUS_PLOT

function samples(box: { minX: number; maxX: number; minZ: number; maxZ: number }, step = 1): [number, number][] {
  const out: [number, number][] = []
  for (let x = box.minX; x <= box.maxX + 1e-9; x += step) {
    for (let z = box.minZ; z <= box.maxZ + 1e-9; z += step) out.push([x, z])
  }
  return out
}

function segmentDistance(px: number, pz: number, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const l2 = dx * dx + dz * dz
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2)) : 0
  return Math.hypot(px - a[0] - dx * t, pz - a[1] - dz * t)
}

describe('Columbus ride plot', () => {
  it('is a Columbus-sized plot running diagonally from E12 to F13, now built on', () => {
    expect(P.status).toBe('built')
    expect(cellAt(P.x, P.z)?.label).toBe(P.cell)
    // In E13, the cell between E12 and F13: its north end in E12, its south end reaching F13.
    expect(P.cell).toBe('E13')
    expect(cellAt(...fromColumbusFrame(-P.swingReach, 0))?.label).toBe('E12')
    expect(cellAt(...fromColumbusFrame(-P.length / 2, 0))?.label).toBe('E12')
    expect(cellAt(...fromColumbusFrame(P.length / 2, 0))?.label).toBe('F13')
    expect(P.cells).toEqual(['E12', 'E13', 'F13'])
    // Diagonal: neither north-south nor east-west.
    const deg = (P.swingYaw * 180) / Math.PI
    expect(deg).toBeGreaterThan(30)
    expect(deg).toBeLessThan(75)
    // Big enough for the planned ride's full swing, and nested in order.
    const r = P.ride
    const reach = r.armLength * Math.sin((r.maxSwingDeg * Math.PI) / 180) + (r.boatLength / 2) * Math.cos((r.maxSwingDeg * Math.PI) / 180)
    expect(P.swingReach).toBeGreaterThanOrEqual(reach)
    expect(P.swingHalfWidth).toBeGreaterThan(r.boatBeam / 2)
    expect(P.swingReach).toBeLessThan(P.fenceHalfLength)
    expect(P.swingHalfWidth).toBeLessThan(P.fenceHalfWidth)
    expect(P.fenceHalfLength).toBeLessThan(P.length / 2)
    expect(P.fenceHalfWidth).toBeLessThan(P.width / 2)
    for (const [u, v] of P.footings) {
      expect(Math.abs(v)).toBeGreaterThan(P.swingHalfWidth)
      expect(Math.abs(v)).toBeLessThan(P.fenceHalfWidth)
      expect(Math.abs(u)).toBeLessThan(P.fenceHalfLength)
    }
    expect(P.note.length).toBeGreaterThan(0)
  })

  it('straddles the surveyed grass edge between the two grounds, swinging along it', () => {
    const edges: [readonly [number, number], readonly [number, number]][] = []
    for (const a of getAreas()) {
      for (let i = 0; i < a.points.length; i += 1) edges.push([a.points[i], a.points[(i + 1) % a.points.length]])
    }
    const near = (p: readonly [number, number], q: readonly [number, number]) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.5
    expect(edges.some(([a, b]) => near(a, COLUMBUS_EDGE[0]) && near(b, COLUMBUS_EDGE[1]))).toBe(true)
    expect(segmentDistance(P.x, P.z, COLUMBUS_EDGE[0], COLUMBUS_EDGE[1])).toBeLessThan(0.1)
    // ...and within a few metres of the E12/F13 corner it was asked for.
    expect(Math.hypot(P.x + 60, P.z + 60)).toBeLessThan(8)
    const ex = COLUMBUS_EDGE[1][0] - COLUMBUS_EDGE[0][0]
    const ez = COLUMBUS_EDGE[1][1] - COLUMBUS_EDGE[0][1]
    expect(Math.abs(Math.atan2(ez, ex) - P.swingYaw)).toBeLessThan(1e-9)
  })

  it('maps world <-> plot frame both ways', () => {
    for (const [u, v] of [[0, 0], [10, -3], [-17, 10], [5.5, 7.25]]) {
      const [x, z] = fromColumbusFrame(u, v)
      const back = toColumbusFrame(x, z)
      expect(back.u).toBeCloseTo(u, 9)
      expect(back.v).toBeCloseTo(v, 9)
    }
  })

  it('is reserved in city/extent, on dry land inside the Tree Side fence', () => {
    const reserved = RESERVED_SITES.find((s) => s.id === 'columbus')
    expect(reserved?.bounds).toEqual(COLUMBUS_PLOT_BOUNDS)
    const bad = samples(COLUMBUS_PLOT_BOUNDS, 1)
      .filter(([x, z]) => inColumbusPlot(x, z))
      .filter(([x, z]) => !onLand(x, z) || inWater(x, z) || fencedLandAt(x, z) !== 'treeSide')
    expect(bad.slice(0, 5)).toEqual([])
    for (const [x, z] of COLUMBUS_CORNERS) expect(onLand(x, z)).toBe(true)
  })

  it('has nothing else placed on it', () => {
    const on: string[] = []
    const check = (what: string, x: number, z: number, pad = 0) => {
      if (distanceToColumbusPlot(x, z) <= pad) on.push(`${what} (${x.toFixed(1)}, ${z.toFixed(1)})`)
    }
    for (const s of stallSites()) {
      const [x, z] = veliToWorld(s.position.x, s.position.z)
      check('stall', x, z, 3)
    }
    for (const c of CLUB_SITES) {
      const [x, z] = veliToWorld(c[0], c[1])
      check('club effigy', x, z, 4)
    }
    for (const s of PHOTO_SPOTS) check(`photo spot ${s.id}`, s.x, s.z, SPOT_KEEP_RADIUS)
    for (const s of STAR_SPOTS) check(`star ${s.id}`, s.x, s.z, 1)
    for (const l of LANDMARKS) for (const s of l.spots) check(`landmark ${l.id}`, s.x, s.z)
    for (const land of FENCE_LANDS) for (const post of land.posts) check(`${land.id} fence post`, post.x, post.z, 1)
    for (let i = 0; i + 1 < WALKWAY.length; i += 1) {
      for (let t = 0; t <= 1; t += 0.1) {
        const a = WALKWAY[i]
        const b = WALKWAY[i + 1]
        check('walkway', a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, WALKWAY_WIDTH / 2)
      }
    }
    for (const k of KEPT_SITES) {
      // Loose boxes: the tree's, the bazaar's, the walkway's, the club effigies' and the DJ stage's are unions
      // with empty ground in them (their real parts are checked one by one).
      if (k.id === 'djStage' || k.id === 'tree' || k.id === 'stalls' || k.id === 'walkway' || k.id === 'clubEffigies') continue
      for (const [x, z] of samples(k.bounds, 1)) check(`kept site ${k.id}`, x, z)
    }
    // The ride's own fence, railings and footings are on it, and only those (tests/unit/columbusRide.test.ts).
    const ride = new Set(columbusSolids().map((s) => JSON.stringify(s)))
    for (const s of buildFestivalSolids()) {
      if (ride.has(JSON.stringify(s))) continue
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

  it('marks the ground in two layers that stay inside the plot', () => {
    const { lines, tint } = buildColumbusPlotLayers()
    for (const layer of [lines, tint]) {
      expect(layer.positions.length).toBeGreaterThan(0)
      expect(layer.positions.length % 9).toBe(0)
      expect(layer.colors.length).toBe(layer.positions.length)
      for (let i = 0; i < layer.positions.length; i += 3) {
        expect(inColumbusPlot(layer.positions[i], layer.positions[i + 2], 1e-3)).toBe(true)
        expect(layer.positions[i + 1]).toBeGreaterThan(0)
        expect(layer.positions[i + 1]).toBeLessThan(0.1)
      }
    }
  })

  it('is labelled on the map as the built ride', () => {
    const label = MAP_LABELS.find((l) => l.id === 'columbus')
    expect(label?.text).toBe('Columbus ride')
    expect(label?.text).toBe(COLUMBUS_LABEL)
    expect(label?.x).toBe(P.x)
    expect(label?.z).toBe(P.z)
  })
})
