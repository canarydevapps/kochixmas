import { describe, expect, it } from 'vitest'

import { OPENING_CAMERA_POSITION } from '../../src/world/openingView'
import {
  REINDEER,
  SANTA_DISPLAY,
  SANTA_FOOTPRINT,
  SANTA_PIN,
  SANTA_Z,
  SLEIGH_BOX,
  inSantaDisplay,
  santaDisplaySolids,
  santaToWorld,
  worldToSanta,
} from '../../src/world/santa/site'
import { buildSantaDisplay } from '../../src/world/santa/geometry'
import { buildFestivalSolids, inWater, onLand, type Solid } from '../../src/world/navigation/festivalSolids'
import { fencedLandAt } from '../../src/world/fence/plan'
import { cellAt } from '../../src/world/map/grid'
import { MAP_LABELS } from '../../src/world/map/labels'
import { RAIN_TREE } from '../../src/world/marine/composition'
import { CANOPY_RADIUS } from '../../src/world/raintree/crown'

/** Distance from a point to a solid's edge; 0 inside. */
function distanceTo(s: Solid, x: number, z: number): number {
  if (s.kind === 'circle') return Math.max(0, Math.hypot(x - s.x, z - s.z) - s.r)
  if (s.kind === 'capsule') {
    const dx = s.bx - s.ax
    const dz = s.bz - s.az
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1)))
    return Math.max(0, Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t)) - s.r)
  }
  const rx = x - s.x
  const rz = z - s.z
  const u = rx * s.cu + rz * s.su
  const v = -rx * s.su + rz * s.cu
  return Math.hypot(Math.max(0, Math.abs(u) - s.hu), Math.max(0, Math.abs(v) - s.hv))
}

/** Points round the display's plan (sleigh, reindeer, tufts), world metres. */
function outline(): [number, number][] {
  const f = SANTA_FOOTPRINT
  const pts: [number, number][] = []
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const u = f.minX + (f.maxX - f.minX) * t
    const v = f.minZ + (f.maxZ - f.minZ) * t
    pts.push([...santaToWorld(u, f.minZ)] as [number, number], [...santaToWorld(u, f.maxZ)] as [number, number])
    pts.push([...santaToWorld(f.minX, v)] as [number, number], [...santaToWorld(f.maxX, v)] as [number, number])
  }
  return pts
}

describe('Santa sleigh display', () => {
  it('stands on the pinned spot, on Tree Side land, in E9', () => {
    // Within a few metres of the owner's pin.
    expect(Math.hypot(SANTA_DISPLAY.x - SANTA_PIN[0], SANTA_DISPLAY.z - SANTA_PIN[1])).toBeLessThan(6)
    expect(cellAt(SANTA_DISPLAY.x, SANTA_DISPLAY.z)?.label).toBe('E9')
    for (const [x, z] of outline()) {
      expect(onLand(x, z)).toBe(true)
      expect(inWater(x, z)).toBe(false)
      expect(fencedLandAt(x, z)).toBe('treeSide')
    }
  })

  it("keeps Santa and the sleigh out from under the rain tree's crown", () => {
    // Santa (8 m) and the sleigh's tall back stand beyond the crown's rim, so
    // no hat in the leaves and no crown edge across him from the opening view.
    // (The low front of the sleigh may run under the rim, 9 m up.)
    for (const [u, v] of [[0, SANTA_Z], [-1.9, SANTA_Z], [REINDEER.x, REINDEER.z]]) {
      const [x, z] = santaToWorld(u, v)
      expect(Math.hypot(x - RAIN_TREE[0], z - RAIN_TREE[1])).toBeGreaterThan(CANOPY_RADIUS)
    }
  })

  it('faces the opening camera within 2 degrees', () => {
    const front = [Math.sin(SANTA_DISPLAY.yaw), Math.cos(SANTA_DISPLAY.yaw)]
    const toCam = [OPENING_CAMERA_POSITION[0] - SANTA_DISPLAY.x, OPENING_CAMERA_POSITION[2] - SANTA_DISPLAY.z]
    const len = Math.hypot(toCam[0], toCam[1])
    const angle = Math.acos(Math.min(1, (front[0] * toCam[0] + front[1] * toCam[1]) / len))
    expect((angle * 180) / Math.PI).toBeLessThan(2)
    // And the frame helpers agree with three's rotation.y: model +z is the front.
    const [fx, fz] = santaToWorld(0, 1)
    expect(fx - SANTA_DISPLAY.x).toBeCloseTo(front[0], 9)
    expect(fz - SANTA_DISPLAY.z).toBeCloseTo(front[1], 9)
    const [u, v] = worldToSanta(...santaToWorld(3.2, -1.7))
    expect(u).toBeCloseTo(3.2, 9)
    expect(v).toBeCloseTo(-1.7, 9)
  })

  it('is clear of every other solid by at least a metre', () => {
    const own = santaDisplaySolids()
    const ownKeys = new Set(own.map((s) => JSON.stringify(s)))
    const others = buildFestivalSolids().filter((s) => !ownKeys.has(JSON.stringify(s)))
    // Nothing else stands inside the display.
    for (const s of others) {
      const at = s.kind === 'capsule' ? [(s.ax + s.bx) / 2, (s.az + s.bz) / 2] : [s.x, s.z]
      expect(inSantaDisplay(at[0], at[1], 1), JSON.stringify(s)).toBe(false)
    }
    const near = others.filter((s) => distanceTo(s, SANTA_DISPLAY.x, SANTA_DISPLAY.z) < 30)
    expect(near.length).toBeGreaterThan(0)
    for (const [x, z] of outline()) {
      for (const s of near) expect(distanceTo(s, x, z), JSON.stringify(s)).toBeGreaterThan(1)
    }
  })

  it('is solid: the sleigh and the reindeer are in festivalSolids, and nothing else', () => {
    const all = buildFestivalSolids()
    const solidAt = (x: number, z: number) => all.some((s) => distanceTo(s, x, z) === 0)
    expect(solidAt(...santaToWorld(SLEIGH_BOX.x, SLEIGH_BOX.z))).toBe(true)
    expect(solidAt(...santaToWorld(REINDEER.x, REINDEER.z))).toBe(true)
    // No fence any more: two boxes, and the grass in front of Santa is open.
    expect(santaDisplaySolids().map((s) => s.kind)).toEqual(['box', 'box'])
    expect(solidAt(...santaToWorld(0, 6))).toBe(false)
  })

  it('is two merged meshes at festival-display size, on a small budget', () => {
    const { body, glow } = buildSantaDisplay()
    // Two geometries, no groups: two draw calls.
    expect(body.groups.length).toBe(0)
    expect(glow.groups.length).toBe(0)
    for (const g of [body, glow]) {
      expect(Object.keys(g.attributes).sort()).toEqual(['color', 'normal', 'position'])
    }
    expect(body.attributes.position.count + glow.attributes.position.count).toBeLessThan(40_000)
    // Santa's hat (and feather) tops out at 7.5-8.5 m; the reindeer's antlers at 5-6.5 m.
    body.computeBoundingBox()
    expect(body.boundingBox!.max.y).toBeGreaterThan(7.5)
    expect(body.boundingBox!.max.y).toBeLessThan(8.5)
    const pos = body.attributes.position
    let deerTop = 0
    for (let i = 0; i < pos.count; i += 1) {
      if (pos.getX(i) > 3.6) deerTop = Math.max(deerTop, pos.getY(i))
    }
    expect(deerTop).toBeGreaterThan(5)
    expect(deerTop).toBeLessThan(6.5)
    // Everything built is inside the published footprint.
    const box = body.boundingBox!
    expect(box.min.x).toBeGreaterThan(SANTA_FOOTPRINT.minX)
    expect(box.max.x).toBeLessThan(SANTA_FOOTPRINT.maxX)
    expect(box.min.z).toBeGreaterThan(SANTA_FOOTPRINT.minZ)
    expect(box.max.z).toBeLessThan(SANTA_FOOTPRINT.maxZ)
  })

  it('stands straight on the grass: runners and hooves at y 0, nothing floating or sunk', () => {
    const { body } = buildSantaDisplay()
    const pos = body.attributes.position
    let lowest = Infinity
    let runner = Infinity
    const hooves = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => {
      const x = sx * REINDEER.legHalfX
      const z = sz * REINDEER.legHalfZ
      const c = Math.cos(REINDEER.yaw)
      const s = Math.sin(REINDEER.yaw)
      return { x: REINDEER.x + x * c + z * s, z: REINDEER.z - x * s + z * c, low: Infinity }
    }))
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      lowest = Math.min(lowest, y)
      if (Math.abs(x) > 1.9 && Math.abs(x) < 2.3 && z > -1.8 && z < 1.4) runner = Math.min(runner, y)
      for (const h of hooves) if (Math.hypot(x - h.x, z - h.z) < 0.2) h.low = Math.min(h.low, y)
    }
    // Only the grass blades' lean takes a hair below 0.
    expect(lowest).toBeGreaterThan(-0.03)
    expect(runner).toBeGreaterThanOrEqual(-0.005)
    expect(runner).toBeLessThan(0.02)
    for (const h of hooves) expect(Math.abs(h.low)).toBeLessThan(0.005)
  })

  it('is on the aerial map', () => {
    const label = MAP_LABELS.find((l) => l.id === 'santa')
    expect(label).toBeDefined()
    expect(label!.x).toBe(SANTA_DISPLAY.x)
    expect(label!.z).toBe(SANTA_DISPLAY.z)
  })
})
