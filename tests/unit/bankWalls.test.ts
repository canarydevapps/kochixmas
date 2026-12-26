/**
 * "Why the water and land feel not realistic, why the gaps, just a paper
 * plane" (owner, 2026-12-25): every land edge stood 2.4 m over the water with
 * nothing under it. `city/bankWalls` lays a stone wall down every edge of the
 * ground fill. This pins that the wall is there along the banks that matter,
 * reaches below both water levels, faces the water, and never stands out in
 * open water.
 */
import { describe, expect, it } from 'vitest'
import { buildTerrainBanks, bankPieces, courses, BELOW_WATER } from '../../src/world/city/bankWalls'
import { LAND_EDGE, LAND_OUTER, onLand } from '../../src/world/city/extent'
import { clipPolygonToBounds } from '../../src/world/city/layoutData'
import { CANAL_WEST_END, CHANNEL, CHANNEL_NORTH_BANK_Z, CHANNEL_SOUTH_BANK_Z, OPEN_WATER } from '../../src/world/marine/composition'
import { WINDOW_FEATHER, createWaterMaterial, distanceToSegment, windowAlpha } from '../../src/world/marine/water/waterSurface'
import { WATER_WINDOW } from '../../src/world/marine/water/window'

const WATER = [OPEN_WATER, CHANNEL] as const
const HOLES = WATER.map((h) => clipPolygonToBounds(h, LAND_OUTER)).filter((h) => h.length >= 3)
const built = buildTerrainBanks(LAND_EDGE, HOLES, WATER)

function nearestWall(x: number, z: number): number {
  const s = built.segments
  let best = Infinity
  for (let i = 0; i + 3 < s.length; i += 4) best = Math.min(best, distanceToSegment(x, z, s[i], s[i + 1], s[i + 2], s[i + 3]))
  return best
}

describe('bank walls', () => {
  it('is one modest merged mesh', () => {
    expect(built.triangles).toBeGreaterThan(1000)
    expect(built.triangles).toBeLessThan(120_000)
    expect(built.length).toBeGreaterThan(500)
  })

  it('walls both canal banks wherever there is land behind them', () => {
    let checked = 0
    for (let x = CANAL_WEST_END + 3; x <= 40; x += 7) {
      for (const [z, landZ] of [
        [CHANNEL_SOUTH_BANK_Z, CHANNEL_SOUTH_BANK_Z + 0.5],
        [CHANNEL_NORTH_BANK_Z, CHANNEL_NORTH_BANK_Z - 0.5],
      ] as const) {
        if (!onLand(x, landZ)) continue
        // Skip the bay's mouth on the north bank: there the bank is the bay wall.
        if (z === CHANNEL_NORTH_BANK_Z && x > -95 && x < -45) continue
        checked += 1
        expect(nearestWall(x, z), `bank at ${x}, ${z}`).toBeLessThan(0.05)
      }
    }
    expect(checked).toBeGreaterThan(40)
  })

  it('closes the canal\'s west end with a wall, bank to bank', () => {
    for (let z = CHANNEL_NORTH_BANK_Z + 3; z <= CHANNEL_SOUTH_BANK_Z - 3; z += 1) {
      expect(nearestWall(CANAL_WEST_END, z), `end wall at z ${z}`).toBeLessThan(0.05)
    }
  })

  it('goes below the water and the horizon sea', () => {
    expect(courses(-2.4)[0]).toBe(0)
    expect(courses(-2.4).at(-1)).toBeCloseTo(-2.4 - BELOW_WATER)
    expect(courses(-3).at(-1)!).toBeLessThan(-3.5)
    const pos = built.geometry.getAttribute('position')
    let minY = Infinity
    let maxY = -Infinity
    for (let i = 0; i < pos.count; i++) {
      minY = Math.min(minY, pos.getY(i))
      maxY = Math.max(maxY, pos.getY(i))
    }
    expect(maxY).toBeCloseTo(0, 6)
    expect(minY).toBeLessThan(-3.2)
  })

  it('faces away from the land and never stands in open water', () => {
    const runs = bankPieces([LAND_EDGE, ...HOLES], {
      ground: (x, z) => onLand(x, z) && !HOLES.some((h) => inside(h, x, z)),
      wet: () => true,
    })
    for (const run of runs) {
      for (const p of run) {
        const mx = (p.a[0] + p.b[0]) / 2
        const mz = (p.a[1] + p.b[1]) / 2
        const out = [mx + p.nx * 0.6, mz + p.nz * 0.6]
        const back = [mx - p.nx * 0.6, mz - p.nz * 0.6]
        const ground = (x: number, z: number) => onLand(x, z) && !HOLES.some((h) => inside(h, x, z))
        expect(ground(out[0], out[1])).toBe(false)
        expect(ground(back[0], back[1])).toBe(true)
      }
    }
  })
})

function inside(h: readonly (readonly [number, number])[], x: number, z: number): boolean {
  let c = false
  for (let i = 0, j = h.length - 1; i < h.length; j = i++) {
    const a = h[i]
    const b = h[j]
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1] || 1e-12) + a[0]) c = !c
  }
  return c
}

describe('see-through window edge', () => {
  it('is fully opaque at the fence and fades in over WINDOW_FEATHER, inside the bay', () => {
    const win = WATER_WINDOW
    // On the clip line (the fish pen fence) the patch IS the opaque water.
    expect(windowAlpha(win, win.x, win.maxZ, 0.42)).toBeCloseTo(1, 6)
    expect(windowAlpha(win, win.x, win.maxZ + 1, 0.42)).toBeCloseTo(1, 6)
    // Past the feather it is the see-through alpha.
    expect(windowAlpha(win, win.x, win.maxZ - WINDOW_FEATHER - 0.01, 0.42)).toBeCloseTo(0.42, 6)
    // Monotonic in between: no step anywhere.
    let last = 1
    for (let d = 0; d <= WINDOW_FEATHER; d += 0.1) {
      const a = windowAlpha(win, win.x, win.maxZ - d, 0.42)
      expect(a).toBeLessThanOrEqual(last + 1e-9)
      expect(last - a).toBeLessThan(0.05)
      last = a
    }
  })

  it('is compiled into the patch, and the floor variant shades the bed', () => {
    const patch = createWaterMaterial({ reflectorCapacity: 0, seeThrough: 0.42 })
    expect(patch.fragmentShader).toContain('alpha = mix(1.0, alpha, seeInner)')
    expect(patch.uniforms.uSeeWindow).toBeDefined()
    const floor = createWaterMaterial({ reflectorCapacity: 0, floor: true })
    expect(floor.fragmentShader).toContain('colour = mix(colour, bed, bedIn)')
    const opaque = createWaterMaterial({ reflectorCapacity: 0 })
    expect(opaque.fragmentShader).not.toContain('bedIn')
    expect(opaque.fragmentShader).toContain('discard')
  })
})
