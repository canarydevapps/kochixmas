/**
 * THE PREMIUM YACHTS (owner, 2026-12-26: "make all the yachts premium when
 * entering ... also this yacht top portion remove I think, can't see
 * anything and head is missing").
 *
 * Every yacht in the trip rotation (all five luxury boats):
 *   - nothing stands over the deck where trip riders stand -- no hardtop, no
 *     bimini, no fly-deck overhang -- and nothing at head height round it;
 *   - the boarding spots and the seat are clear for a body;
 *   - the chase camera at rest and across its orbit astern is never inside
 *     her model and always sees the rider;
 *   - the fit-out (teak planking, white leather, stainless, glass, warm LED)
 *     is merged into the same three meshes: three draw calls for the fleet,
 *     no new material, so the shader warm-up already covers it.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Color } from 'three'
import { describe, expect, it } from 'vitest'
import { YACHT_TRIPS, type DeckArea, type TripBoat } from '../../src/world/marine/trips/tripBoats'
import { buildBoatGeometry, buildLuxuryFleetGeometry, LUXURY_DRAW_CALLS } from '../../src/world/marine/yacht/yachtGeometry'
import { LUXURY_BOATS } from '../../src/world/marine/yacht/yachtSite'

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')

/** Head of a standing rider: from 1.3 m over the deck (shoulders) to 2.4 m (a jump). */
const HEAD_LOW = 1.3
const HEAD_HIGH = 2.4

type Box = { x0: number; x1: number; y0: number; z0: number; z1: number }

/**
 * Every point of her body and glass (the solid meshes) on a ~8 cm
 * barycentric grid, but only of triangles that reach into `box` (x/z
 * column, above y0): the rest cannot matter to these checks.
 */
function pointsIn(id: (typeof LUXURY_BOATS)[number]['id'], box: Box): Float64Array {
  const built = buildBoatGeometry(id)
  const out: number[] = []
  for (const g of [built.body, built.glass]) {
    const pos = g.getAttribute('position')
    for (let t = 0; t < pos.count; t += 3) {
      const xs = [pos.getX(t), pos.getX(t + 1), pos.getX(t + 2)]
      const ys = [pos.getY(t), pos.getY(t + 1), pos.getY(t + 2)]
      const zs = [pos.getZ(t), pos.getZ(t + 1), pos.getZ(t + 2)]
      if (Math.max(...ys) < box.y0) continue
      if (Math.max(...xs) < box.x0 || Math.min(...xs) > box.x1) continue
      if (Math.max(...zs) < box.z0 || Math.min(...zs) > box.z1) continue
      const edge = (p: number, q: number) => Math.hypot(xs[p] - xs[q], ys[p] - ys[q], zs[p] - zs[q])
      const N = Math.max(2, Math.min(150, Math.ceil(Math.max(edge(0, 1), edge(1, 2), edge(2, 0)) / 0.08)))
      for (let i = 0; i <= N; i += 1) {
        for (let j = 0; i + j <= N; j += 1) {
          const u = i / N
          const v = j / N
          const w = 1 - u - v
          out.push(xs[0] * w + xs[1] * u + xs[2] * v, ys[0] * w + ys[1] * u + ys[2] * v, zs[0] * w + zs[1] * u + zs[2] * v)
        }
      }
    }
  }
  for (const g of [built.body, built.glass, built.lights]) g.dispose()
  return Float64Array.from(out)
}

function areasBox(areas: readonly DeckArea[], pad: number, y0: number): Box {
  return {
    x0: Math.min(...areas.map((a) => a.x0)) - pad,
    x1: Math.max(...areas.map((a) => a.x1)) + pad,
    z0: Math.min(...areas.map((a) => a.z0)) - pad,
    z1: Math.max(...areas.map((a) => a.z1)) + pad,
    y0,
  }
}

function hitsOver(points: Float64Array, a: DeckArea, grow: number, yLow: number, yHigh: number): string[] {
  const hits: string[] = []
  for (let k = 0; k < points.length; k += 3) {
    const x = points[k]
    const y = points[k + 1]
    const z = points[k + 2]
    if (y <= yLow || y >= yHigh) continue
    if (x > a.x0 - grow && x < a.x1 + grow && z > a.z0 - grow && z < a.z1 + grow) hits.push(`${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`)
  }
  return hits
}

const name = (b: TripBoat) => `${b.id} (${b.luxuryId})`

describe('every trip yacht is open overhead where riders stand', () => {
  it('runs all five luxury boats in the rotation', () => {
    expect(YACHT_TRIPS).toHaveLength(LUXURY_BOATS.length)
    expect(new Set(YACHT_TRIPS.map((b) => b.luxuryId))).toEqual(new Set(LUXURY_BOATS.map((b) => b.id)))
  })

  for (const boat of YACHT_TRIPS) {
    it(`${name(boat)}: no roof, canopy or overhang over the standing deck, nothing at head height round it`, () => {
      const floor = Math.min(...boat.areas.map((a) => a.y))
      const points = pointsIn(boat.luxuryId!, areasBox(boat.areas, 0.5, floor + 0.05))
      for (const a of boat.areas) {
        // Straight over the deck: sky, from the planking up.
        expect(hitsOver(points, a, 0, a.y + 0.05, Infinity).slice(0, 5), `over ${JSON.stringify(a)}`).toEqual([])
        // Round the head of a rider standing at the edge of it.
        expect(hitsOver(points, a, 0.15, a.y + HEAD_LOW, a.y + HEAD_HIGH).slice(0, 5), `head zone ${JSON.stringify(a)}`).toEqual([])
      }
    })
  }
})

describe('every trip yacht keeps her rider spots clear', () => {
  for (const boat of YACHT_TRIPS) {
    it(`${name(boat)}: the seat and both boarding spots are on deck with room for a body`, () => {
      const spots = [boat.seat!.at, ...boat.stops.map((s) => s.door)]
      const floor = Math.min(...boat.areas.map((a) => a.y))
      const points = pointsIn(boat.luxuryId!, areasBox(boat.areas, 1, floor + 0.05))
      for (const [x, z] of spots) {
        const on = boat.areas.find((a) => x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1)
        expect(on, `spot ${x.toFixed(2)}, ${z.toFixed(2)} on deck`).toBeTruthy()
        const R = 0.25
        const hits: string[] = []
        for (let k = 0; k < points.length; k += 3) {
          const y = points[k + 1]
          if (y <= on!.y + 0.05 || y >= on!.y + HEAD_HIGH) continue
          if (Math.hypot(points[k] - x, points[k + 2] - z) < R) hits.push(`${points[k].toFixed(2)}, ${y.toFixed(2)}, ${points[k + 2].toFixed(2)}`)
        }
        expect(hits.slice(0, 5), `body room at ${x.toFixed(2)}, ${z.toFixed(2)}`).toEqual([])
      }
    })
  }
})

describe('every trip yacht keeps the chase camera clear', () => {
  for (const boat of YACHT_TRIPS) {
    it(`${name(boat)}: across the orbit astern the lens is never inside her and always sees the rider`, () => {
      const cam = boat.camera!
      const [px, py, pz] = cam.pivot
      // The lens is never lower than the pivot plus the lowest pitch at the shortest boom.
      const points = pointsIn(boat.luxuryId!, { x0: -50, x1: 50, z0: -50, z1: 50, y0: py - 0.05 })
      const bad: string[] = []
      for (let yaw = -1.0; yaw <= 1.0 + 1e-9; yaw += 0.25) {
        for (const pitch of [cam.pitchMin, cam.pitch, cam.pitchMax]) {
          for (const d of [cam.minDistance, cam.distance]) {
            const ax = px + d * Math.cos(pitch) * Math.sin(yaw)
            const ay = py + d * Math.sin(pitch)
            const az = pz - d * Math.cos(pitch) * Math.cos(yaw)
            const dx = px - ax
            const dy = py - ay
            const dz = pz - az
            const len2 = dx * dx + dy * dy + dz * dz
            for (let k = 0; k < points.length; k += 3) {
              const ex = points[k] - ax
              const ey = points[k + 1] - ay
              const ez = points[k + 2] - az
              if (ex * ex + ey * ey + ez * ez < 0.3 * 0.3) {
                bad.push(`lens inside at yaw ${yaw.toFixed(2)} pitch ${pitch.toFixed(2)} d ${d}`)
                break
              }
              const t = (ex * dx + ey * dy + ez * dz) / len2
              if (t <= 0 || t >= 0.92) continue
              const qx = ex - dx * t
              const qy = ey - dy * t
              const qz = ez - dz * t
              if (qx * qx + qy * qy + qz * qz < 0.05 * 0.05) {
                bad.push(`blocked at yaw ${yaw.toFixed(2)} pitch ${pitch.toFixed(2)} d ${d} by ${points[k].toFixed(2)}, ${points[k + 1].toFixed(2)}, ${points[k + 2].toFixed(2)}`)
                break
              }
            }
          }
        }
      }
      expect(bad.slice(0, 5)).toEqual([])
    })
  }
})

describe('the premium fit-out costs no draw calls and no new shaders', () => {
  it('is still three skinned meshes for the whole fleet, under 6k triangles a boat', () => {
    expect(LUXURY_DRAW_CALLS).toBe(3)
    const src = read('src/world/marine/yacht/LuxuryYacht.tsx')
    expect(src.match(/= mesh\(built\./g)).toHaveLength(3)
    const fleet = buildLuxuryFleetGeometry()
    for (const t of fleet.trianglesPerBoat) expect(t).toBeLessThanOrEqual(6000)
    const total = fleet.trianglesPerBoat.reduce((s, t) => s + t, 0)
    expect(total).toBeLessThanOrEqual(16000)
    for (const g of [fleet.body, fleet.glass, fleet.lights]) g.dispose()
  })

  it('makes no material or texture of its own: the three shared ones, which the warm-up compiles with the jetty', () => {
    const geometry = read('src/world/marine/yacht/yachtGeometry.ts')
    expect(geometry).not.toMatch(/Material\b|Texture\b|CanvasTexture|new Image/)
    const src = read('src/world/marine/yacht/LuxuryYacht.tsx')
    expect(src.match(/new Mesh\w*Material\(/g)).toHaveLength(3)
    expect(src).not.toMatch(/\bmap:\s/)
    // Mounted with the world (the jetty pier), so the first warm-up batch sees them.
    expect(read('src/world/marine/jetty/JettyPier.tsx')).toMatch(/<LuxuryYacht night=\{night\} \/>/)
    // No `needsUpdate` / define flips at dusk: night only moves uniforms.
    const night = src.slice(src.indexOf('mats.body.emissiveIntensity'), src.indexOf('}, [mats, rig, night])'))
    expect(night).not.toMatch(/needsUpdate|defines/)
  })

  it('wears the fit-out on every design: teak planking, white leather, warm LED, stainless', () => {
    const want = ['teakLight', 'caulk', 'leather', 'ledDay', 'steel'].map((k) => k)
    const colours: Record<string, string> = { teakLight: '#c18a55', caulk: '#2b2119', leather: '#f6f3ee', ledDay: '#ffe7c4', steel: '#eef2f5' }
    for (const b of LUXURY_BOATS) {
      const built = buildBoatGeometry(b.id)
      const col = built.body.getAttribute('color')
      const seen = new Set<string>()
      const probe = Object.fromEntries(want.map((k) => [k, new Color(colours[k])]))
      for (let i = 0; i < col.count; i += 3) {
        for (const k of want) {
          const c = probe[k]
          if (Math.abs(col.getX(i) - c.r) < 1e-3 && Math.abs(col.getY(i) - c.g) < 1e-3 && Math.abs(col.getZ(i) - c.b) < 1e-3) seen.add(k)
        }
      }
      expect([...seen].sort(), b.id).toEqual([...want].sort())
      // A warm LED glow at night, in the additive lights mesh.
      expect(built.lights.getAttribute('position').count).toBeGreaterThan(100)
      for (const g of [built.body, built.glass, built.lights]) g.dispose()
    }
  })
})
