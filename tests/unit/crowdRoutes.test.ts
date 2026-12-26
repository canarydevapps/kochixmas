/**
 * NO PUBLISHED WALKING ROUTE GOES THROUGH A RIDE'S FENCE.
 *
 * The crowd's way from the rain tree to the festival ground was drawn before
 * the fun-fair was there, and nothing noticed when a fence went up across it: a
 * way in the navigation graph is claimed ground, so `findRoute` simply sends
 * people along it. The fences are read off each ride's own published solids,
 * so a ride that moves or grows is checked where it then stands.
 */
import { describe, expect, it } from 'vitest'

import { carnivalSolids } from '../../src/world/carnival/site'
import { CARNIVAL_GATE, CARNIVAL_ZONE, distanceToCarnivalZone } from '../../src/world/carnival/zone'
import { distanceToColumbusPlot } from '../../src/world/columbus/plot'
import { columbusSolids } from '../../src/world/columbus/site'
import type { Solid } from '../../src/world/navigation/festivalSolids'
import { getPlayerNav } from '../../src/world/navigation/playerNav'
import { veliExtraWays } from '../../src/world/navigation/veliSite'
import { ROUTE_POINTS } from '../../src/world/parade/route'
import { veliToWorld } from '../../src/world/veli/frame'
import { RAIN_TREE_AT, TREE } from '../../src/world/veli/park/site'

type P = readonly [number, number]

const FENCES: { ride: string; solid: Solid }[] = [
  ...carnivalSolids().map((solid) => ({ ride: 'carnival', solid })),
  ...columbusSolids().map((solid) => ({ ride: 'columbus', solid })),
]

function gap(p: P, s: Solid): number {
  if (s.kind === 'circle') return Math.hypot(p[0] - s.x, p[1] - s.z) - s.r
  if (s.kind === 'capsule') {
    const dx = s.bx - s.ax
    const dz = s.bz - s.az
    const len2 = dx * dx + dz * dz
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((p[0] - s.ax) * dx + (p[1] - s.az) * dz) / len2)) : 0
    return Math.hypot(p[0] - s.ax - dx * t, p[1] - s.az - dz * t) - s.r
  }
  // An oriented box: its bounding circle is enough, and errs towards failing.
  return Math.hypot(p[0] - s.x, p[1] - s.z) - Math.hypot(s.hu, s.hv)
}

function* along(line: readonly P[], step = 0.25): Generator<P> {
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [a, b] = [line[i], line[i + 1]]
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
    for (let k = 0; k <= n; k += 1) yield [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]
  }
}

const WAYS = veliExtraWays().map((way, i) => ({
  name: `way ${i}`,
  half: way.width / 2,
  line: way.points.map((p) => veliToWorld(p[0], p[1])),
}))

/** Where a line of this half width touches a ride, or null. */
function collision(line: readonly P[], half: number): string | null {
  for (const p of along(line)) {
    const at = `(${p[0].toFixed(1)}, ${p[1].toFixed(1)})`
    if (distanceToCarnivalZone(p[0], p[1]) < half) return `inside the carnival at ${at}`
    if (distanceToColumbusPlot(p[0], p[1]) < half) return `inside the Columbus plot at ${at}`
    for (const { ride, solid } of FENCES) {
      if (gap(p, solid) < half) return `${ride} ${solid.tag} at ${at}`
    }
  }
  return null
}

describe('published crowd routes and the ride fences', () => {
  it('has ways and fences to test at all', () => {
    expect(WAYS.length).toBeGreaterThan(5)
    expect(FENCES.some((f) => f.ride === 'carnival' && f.solid.tag === 'fence')).toBe(true)
    expect(FENCES.some((f) => f.ride === 'columbus')).toBe(true)
  })

  it('keeps every published way, at its full width, outside both rides', () => {
    for (const way of WAYS) expect(collision(way.line, way.half), way.name).toBeNull()
  })

  it('NEGATIVE CONTROL: catches the straight line this replaced', () => {
    const tree = veliToWorld(RAIN_TREE_AT.x + 14, RAIN_TREE_AT.z)
    expect(collision([tree, [-4.9, -91]], 2)).toMatch(/carnival/)
  })

  it('goes round the trunk, not through it', () => {
    const [tx, tz] = veliToWorld(RAIN_TREE_AT.x, RAIN_TREE_AT.z)
    for (const way of WAYS) {
      for (const p of along(way.line)) {
        expect(Math.hypot(p[0] - tx, p[1] - tz), way.name).toBeGreaterThan(TREE.trunkKeepOut)
      }
    }
  })

  it('can be walked by a body, end to end, from the tree and through the park', () => {
    // The shelter, the stalls, the benches and the kit, not only the rides. The
    // walk down the park passes under two gazebos, whose thin posts a walker
    // steps round; anything wider than a post in the way is a fault.
    const nav = getPlayerNav()
    const blocked: string[] = []
    for (const way of WAYS) {
      for (const [x, z] of along(way.line)) {
        if (nav.canStand(x, z)) continue
        const what = nav.solidsNear(x, z, 0.35)
        if (what.length > 0 && what.every((s) => s.kind === 'circle' && s.tag === 'canopy-post')) continue
        blocked.push(`${way.name} (${x.toFixed(1)}, ${z.toFixed(1)}) ${what[0]?.tag ?? 'no ground'}`)
      }
    }
    expect(blocked).toEqual([])
  })

  it('leaves the fair\'s own gate clear, and the parade route outside both rides', () => {
    expect(CARNIVAL_GATE.x).toBe(CARNIVAL_ZONE.x1)
    expect(collision(ROUTE_POINTS, 1)).toBeNull()
  })
})
