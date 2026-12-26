import { describe, expect, it } from 'vitest'

import { OPENING_FACING_GROUND } from '../../src/world/openingView'
import {
  OLD_SANTA_HEIGHT,
  REINDEER,
  SANTA_DISPLAY,
  SANTA_HEIGHT,
  SANTA_FOOTPRINT,
  SANTA_PIN,
  SANTA_PAPPANJI_RATIO,
  SANTA_SCALE,
  REINDEER_HEIGHT,
  SANTA_Z,
  SLEIGH_BOX,
  inSantaDisplay,
  santaDisplaySolids,
  santaToWorld,
  worldToSanta,
} from '../../src/world/santa/site'
import { buildSantaDisplay, hoofPoints } from '../../src/world/santa/geometry'
import { PHOTO_SPOTS } from '../../src/world/photospots/sites'
import { WISH_BOX } from '../../src/world/activities/sites'
import { buildFestivalSolids, inWater, onLand, type Solid } from '../../src/world/navigation/festivalSolids'
import { fencedLandAt } from '../../src/world/fence/plan'
import { cellAt } from '../../src/world/map/grid'
import { MAP_LABELS } from '../../src/world/map/labels'
import { RAIN_TREE } from '../../src/world/marine/composition'
import { CANOPY_RADIUS, canopyPoint } from '../../src/world/raintree/crown'
import { EFFIGY_HEIGHT } from '../../src/world/pappanji/burn'
import { EFFIGY_STANCE } from '../../src/world/marine/island/islandSite'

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

/** How far the grown display may sit from the owner's pin, metres. */
const PIN_SLACK = 30

describe('Santa sleigh display', () => {
  it('stands on the pinned spot, on Tree Side land, in E9', () => {
    // Near the owner's pin: grown 2.7x, it moved only as far as it had to
    // (24 m, to the nearest clear spot on the same lawn), then 1.6 m left
    // when it shrank to 2.0x (see site.ts).
    expect(Math.hypot(SANTA_DISPLAY.x - SANTA_PIN[0], SANTA_DISPLAY.z - SANTA_PIN[1])).toBeLessThan(PIN_SLACK)
    expect(cellAt(SANTA_DISPLAY.x, SANTA_DISPLAY.z)?.label).toBe(SANTA_DISPLAY.cell)
    for (const [x, z] of outline()) {
      expect(onLand(x, z)).toBe(true)
      expect(inWater(x, z)).toBe(false)
      expect(fencedLandAt(x, z)).toBe('treeSide')
    }
  })

  it("keeps Santa and the sleigh out from under the rain tree's crown", () => {
    // Santa (16.1 m), the sleigh's tall back and the antlers all stand
    // beyond the crown's rim (9 m up), so no hat in the leaves and no crown
    // edge across him from the opening view: every corner of the sleigh's
    // box and the reindeer pair's centre.
    const pts: [number, number][] = [[0, SANTA_Z], [REINDEER.x, REINDEER.z]]
    for (const a of [-1, 1]) for (const b of [-1, 1]) pts.push([SLEIGH_BOX.x + a * SLEIGH_BOX.hx, SLEIGH_BOX.z + b * SLEIGH_BOX.hz])
    for (const [u, v] of pts) {
      const [x, z] = santaToWorld(u, v)
      expect(Math.hypot(x - RAIN_TREE[0], z - RAIN_TREE[1])).toBeGreaterThan(CANOPY_RADIUS)
    }
  })

  it("keeps the sleigh's plan out of the rain tree's light curtains", () => {
    // The curtains hang from the crown's lit rim almost to the grass, and on
    // this bearing the rim's lumps reach 32-33 m, past the nominal 31. Moving
    // the display left (toward the tree) is limited by this: every point round
    // the sleigh's plan box stays half a metre or more outside the lit rim.
    const b = SLEIGH_BOX
    let least = Infinity
    for (let t = 0; t <= 1.0001; t += 0.02) {
      const u = b.x - b.hx + 2 * b.hx * t
      const v = b.z - b.hz + 2 * b.hz * t
      for (const [p, q] of [[u, b.z - b.hz], [u, b.z + b.hz], [b.x - b.hx, v], [b.x + b.hx, v]]) {
        const [x, z] = santaToWorld(p, q)
        const dx = x - RAIN_TREE[0]
        const dz = z - RAIN_TREE[1]
        const rim = canopyPoint(1, Math.atan2(dz, dx), 1.004)
        least = Math.min(least, Math.hypot(dx, dz) - Math.hypot(rim.x, rim.z))
      }
    }
    expect(least).toBeGreaterThan(0.5)
  })

  it('stands well under the Pappanji, and left of him from the front', () => {
    // The owner, 2026-12-26: "reduce the red pappanji size because the blue
    // pappanji is not visible", then "move some left".
    expect(SANTA_SCALE).toBe(2)
    expect(SANTA_HEIGHT).toBeLessThanOrEqual(SANTA_PAPPANJI_RATIO * EFFIGY_HEIGHT)
    expect(SANTA_HEIGHT / EFFIGY_HEIGHT).toBeLessThan(0.55)
    // Seen from Santa's front, the Pappanji stands to the viewer's right of
    // Santa's centre line (model +x), past Santa's shoulders, so his chest
    // shows between Santa and the reindeer rather than behind Santa.
    const [u, v] = worldToSanta(EFFIGY_STANCE[0], EFFIGY_STANCE[1])
    expect(v).toBeLessThan(-40)
    expect(u).toBeGreaterThan(8)
  })

  it('faces the opening camera within 2 degrees', () => {
    const front = [Math.sin(SANTA_DISPLAY.yaw), Math.cos(SANTA_DISPLAY.yaw)]
    const toCam = [OPENING_FACING_GROUND[0] - SANTA_DISPLAY.x, OPENING_FACING_GROUND[1] - SANTA_DISPLAY.z]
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
    const near = others.filter((s) => distanceTo(s, SANTA_DISPLAY.x, SANTA_DISPLAY.z) < 45)
    expect(near.length).toBeGreaterThan(0)
    for (const [x, z] of outline()) {
      for (const s of near) expect(distanceTo(s, x, z), JSON.stringify(s)).toBeGreaterThan(1)
    }
  })

  it("keeps clear of the wish box and the Pappanji photo spot's stand and camera line", () => {
    expect(inSantaDisplay(WISH_BOX.x, WISH_BOX.z, WISH_BOX.radius)).toBe(false)
    const spot = PHOTO_SPOTS.find((p) => p.id === 'pappanji')!
    for (let d = -1.5; d <= 9; d += 0.5) {
      expect(inSantaDisplay(spot.x + spot.fx * d, spot.z + spot.fz * d, 2), `line ${d}`).toBe(false)
    }
  })

  it('is solid: the sleigh and the reindeer are in festivalSolids, and nothing else', () => {
    const all = buildFestivalSolids()
    const solidAt = (x: number, z: number) => all.some((s) => distanceTo(s, x, z) === 0)
    expect(solidAt(...santaToWorld(SLEIGH_BOX.x, SLEIGH_BOX.z))).toBe(true)
    expect(solidAt(...santaToWorld(REINDEER.x, REINDEER.z))).toBe(true)
    for (const [x, z] of hoofPoints()) expect(solidAt(...santaToWorld(x, z))).toBe(true)
    // No fence, no plinth: two boxes, and the grass in front of Santa is open.
    expect(santaDisplaySolids().map((s) => s.kind)).toEqual(['box', 'box'])
    expect(solidAt(...santaToWorld(0, SLEIGH_BOX.z + SLEIGH_BOX.hz + 3))).toBe(false)
  })

  it('is three merged meshes, about 2x the old height, on a budget', () => {
    const { body, gold, glow } = buildSantaDisplay()
    // Three geometries, no groups: three draw calls.
    let tris = 0
    for (const g of [body, gold, glow]) {
      expect(g.groups.length).toBe(0)
      expect(Object.keys(g.attributes).sort()).toEqual(['color', 'normal', 'position'])
      tris += g.index ? g.index.count / 3 : g.attributes.position.count / 3
    }
    expect(tris).toBeLessThan(60_000)
    // Santa's hat tops out about twice the old display's 8 m (shrunk from
    // 2.7x on 2026-12-26 so the Pappanji shows), and under 0.55 of the Pappanji.
    body.computeBoundingBox()
    const top = body.boundingBox!.max.y
    expect(top / OLD_SANTA_HEIGHT).toBeGreaterThanOrEqual(1.8)
    expect(top / OLD_SANTA_HEIGHT).toBeLessThanOrEqual(2.2)
    expect(top).toBeLessThanOrEqual(SANTA_PAPPANJI_RATIO * EFFIGY_HEIGHT)
    expect(Math.abs(top - SANTA_HEIGHT)).toBeLessThan(0.3)
    // The antlers: tall, but under Santa.
    const pos = body.attributes.position
    let deerTop = 0
    for (let i = 0; i < pos.count; i += 1) {
      if (pos.getX(i) > SLEIGH_BOX.hx + 1) deerTop = Math.max(deerTop, pos.getY(i))
    }
    expect(Math.abs(deerTop - REINDEER_HEIGHT)).toBeLessThan(0.5)
    expect(deerTop).toBeLessThan(top)
    // Everything built is inside the published footprint; no plinth: nothing
    // wide and flat at the bottom beyond the runners.
    for (const g of [body, gold, glow]) {
      g.computeBoundingBox()
      const box = g.boundingBox!
      expect(box.min.x).toBeGreaterThan(SANTA_FOOTPRINT.minX)
      expect(box.max.x).toBeLessThan(SANTA_FOOTPRINT.maxX)
      expect(box.min.z).toBeGreaterThan(SANTA_FOOTPRINT.minZ)
      expect(box.max.z).toBeLessThan(SANTA_FOOTPRINT.maxZ)
    }
  })

  it('stands straight on the grass: runners and hooves at y 0, nothing floating or sunk', () => {
    const { body, gold } = buildSantaDisplay()
    let lowest = Infinity
    let runner = Infinity
    const hooves = hoofPoints().map(([x, z]) => ({ x, z, low: Infinity }))
    const g = gold.attributes.position
    for (let i = 0; i < g.count; i += 1) {
      const x = g.getX(i)
      const z = g.getZ(i)
      // The runners, in design units (scaled): |x| 2.04-2.37, z -1.85-1.48.
      const S = SANTA_SCALE
      if (Math.abs(x) > 2.04 * S && Math.abs(x) < 2.37 * S && z > -1.85 * S && z < 1.48 * S) runner = Math.min(runner, g.getY(i))
    }
    const pos = body.attributes.position
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      lowest = Math.min(lowest, y)
      for (const h of hooves) if (Math.hypot(x - h.x, z - h.z) < 0.5) h.low = Math.min(h.low, y)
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
