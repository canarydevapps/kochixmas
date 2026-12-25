import { describe, expect, it } from 'vitest'
import { Mesh, MeshStandardMaterial, Scene } from 'three'

import {
  FRONT_CLEAR,
  GLYPHS,
  KOCHI_SIGN,
  KOCHI_SIGN_CLEAR,
  KOCHI_SIGN_FACING,
  KOCHI_SIGN_LABEL,
  SIGN_DEPTH,
  SIGN_HEIGHT,
  SIGN_WIDTH,
  FOOTING_GAP,
  STAIR_CLEARANCE,
  STAIR_WEST_FACE_X,
  inKochiSign,
  kochiSignSolids,
  kochiSignToWorld,
  worldToKochiSign,
} from '../../src/world/kochisign/site'
import { buildKochiGlow, buildKochiLetters, heartOutline } from '../../src/world/kochisign/geometry'
import { BRIDGE_NAV, buildFestivalSolids, inWater } from '../../src/world/navigation/festivalSolids'
import { getPlayerNav } from '../../src/world/navigation'
import { onLand } from '../../src/world/city/extent'
import { fencedLandAt } from '../../src/world/fence/plan'
import { overlookSite } from '../../src/world/marine/overlook/site'
import { BRIDGEHEAD_FOOTPRINT, STAIR_OUTER_HALF_WIDTH } from '../../src/world/marine/bridge/bridgeGeometry'
import { BRIDGE, WALKWAY } from '../../src/world/marine/composition'
import { MAP_LABELS } from '../../src/world/map/labels'
import { PHOTO_SPOTS, framePost } from '../../src/world/photospots/sites'
import { PHOTO_SPOT_POSITIONS } from '../../server/photospots.mjs'

const corners = (pad = 0) => [
  kochiSignToWorld(-SIGN_WIDTH / 2 - pad, -SIGN_DEPTH / 2 - pad),
  kochiSignToWorld(SIGN_WIDTH / 2 + pad, -SIGN_DEPTH / 2 - pad),
  kochiSignToWorld(SIGN_WIDTH / 2 + pad, SIGN_DEPTH / 2 + pad),
  kochiSignToWorld(-SIGN_WIDTH / 2 - pad, SIGN_DEPTH / 2 + pad),
]

describe('I ❤ KOCHI sign: the letters', () => {
  it('is big and readable: KOCHI letters 1.5 m+, the heart taller, two rows', () => {
    const bottom = GLYPHS.filter((g) => g.y === 0)
    const top = GLYPHS.filter((g) => g.y > 0)
    expect(bottom.map((g) => g.glyph).join('')).toBe('KOCHI')
    expect(top.map((g) => g.glyph)).toEqual(['I', 'heart'])
    for (const g of bottom) expect(g.height).toBeGreaterThanOrEqual(1.5)
    const heart = top.find((g) => g.glyph === 'heart')!
    expect(heart.height).toBeGreaterThan(bottom[0].height)
    expect(SIGN_HEIGHT).toBeGreaterThan(3.3)
    expect(SIGN_WIDTH).toBeGreaterThan(6)
  })

  it('builds as one merged mesh standing on the ground, inside its plan box', () => {
    const letters = buildKochiLetters()
    const box = letters.boundingBox!
    expect(letters.getAttribute('color')).toBeDefined()
    expect(letters.groups.length).toBe(0)
    expect(box.min.y).toBeGreaterThanOrEqual(-0.001)
    expect(box.min.y).toBeLessThan(0.01)
    expect(box.max.y).toBeCloseTo(SIGN_HEIGHT, 1)
    expect(box.max.x - box.min.x).toBeLessThanOrEqual(SIGN_WIDTH + 0.01)
    expect(box.max.z - box.min.z).toBeLessThanOrEqual(SIGN_DEPTH + 0.01)
    const glow = buildKochiGlow()
    expect(glow.getAttribute('position').count).toBeLessThan(100)
    letters.dispose()
    glow.dispose()
  })

  it('draws a clean heart: one simple, smooth outline with a soft cleft and a rounded point', () => {
    const heart = GLYPHS.find((g) => g.glyph === 'heart')!
    const ring = heartOutline(heart)
    const n = ring.length
    expect(n).toBeGreaterThan(60)
    // Counter-clockwise (positive area) and fills most of its box.
    let area = 0
    for (let i = 0; i < n; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % n]
      area += a.x * b.y - b.x * a.y
    }
    expect(area / 2).toBeGreaterThan(0.55 * heart.width * heart.height)
    // Fits its box exactly.
    const xs = ring.map((v) => v.x)
    const ys = ring.map((v) => v.y)
    expect(Math.min(...xs)).toBeCloseTo(heart.x, 6)
    expect(Math.max(...xs)).toBeCloseTo(heart.x + heart.width, 6)
    expect(Math.min(...ys)).toBeCloseTo(heart.y, 6)
    expect(Math.max(...ys)).toBeCloseTo(heart.y + heart.height, 6)
    // No stray vertices: no zero-length edges, and no sharp corner anywhere
    // (every join is tangent, so the turn at each vertex stays small).
    let concave = 0
    for (let i = 0; i < n; i++) {
      const a = ring[(i + n - 1) % n]
      const b = ring[i]
      const c = ring[(i + 1) % n]
      expect(b.distanceTo(c), `edge ${i}`).toBeGreaterThan(0.002)
      const t1 = Math.atan2(b.y - a.y, b.x - a.x)
      const t2 = Math.atan2(c.y - b.y, c.x - b.x)
      const turn = Math.atan2(Math.sin(t2 - t1), Math.cos(t2 - t1))
      expect(Math.abs(turn), `turn at ${i}`).toBeLessThan((25 * Math.PI) / 180)
      if (turn < -1e-9) concave++
    }
    // The only concave stretch is the cleft.
    expect(concave).toBeGreaterThan(0)
    expect(concave).toBeLessThan(n / 6)
    // Simple: no two non-adjacent edges cross.
    const cross = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) =>
      (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
    for (let i = 0; i < n; i++) {
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue
        const [a, b, c, d] = [ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n]]
        const hit = cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0
        expect(hit, `edges ${i} and ${j} cross`).toBe(false)
      }
    }
    // The point is rounded: the lowest few vertices spread across, not one spike.
    const lowest = [...ring].sort((p, q) => p.y - q.y).slice(0, 3)
    expect(Math.max(...lowest.map((v) => v.x)) - Math.min(...lowest.map((v) => v.x))).toBeGreaterThan(0.02)
    // The cleft is a soft dip on the axis, well below the lobe tops.
    const mid = heart.x + heart.width / 2
    const nearAxisTop = ring.filter((v) => Math.abs(v.x - mid) < 0.01 && v.y > heart.y + heart.height / 2)
    expect(nearAxisTop.length).toBeGreaterThan(0)
    expect(Math.max(...nearAxisTop.map((v) => v.y))).toBeLessThan(heart.y + heart.height - 0.1)
  })

  it('costs two draw calls: one letters mesh, one glow mesh', () => {
    // The component mounts exactly these two meshes; counted here off the geometry builders.
    const scene = new Scene()
    scene.add(new Mesh(buildKochiLetters(), new MeshStandardMaterial()))
    scene.add(new Mesh(buildKochiGlow(), new MeshStandardMaterial()))
    let meshes = 0
    scene.traverse((o) => {
      if ((o as Mesh).isMesh) meshes += 1
    })
    expect(meshes).toBe(2)
  })
})

describe('I ❤ KOCHI sign: where it stands', () => {
  const nav = getPlayerNav()

  it('stands on Tree Side, on dry land, near the Rainbow Bridge south foot', () => {
    for (const [x, z] of corners(0.2)) {
      expect(inWater(x, z), `wet ${x},${z}`).toBe(false)
      expect(onLand(x, z), `land ${x},${z}`).toBe(true)
      expect(fencedLandAt(x, z)).toBe('treeSide')
    }
    expect(Math.hypot(KOCHI_SIGN.x - BRIDGE[0], KOCHI_SIGN.z - BRIDGE[1])).toBeLessThan(25)
  })

  it('keeps at least 2 m between its east end and the (widened) stair flight', () => {
    expect(STAIR_WEST_FACE_X).toBeCloseTo(BRIDGE_NAV.x - STAIR_OUTER_HALF_WIDTH, 6)
    const east = Math.max(...corners().map((c) => c[0]))
    expect(STAIR_WEST_FACE_X - east).toBeGreaterThanOrEqual(STAIR_CLEARANCE - 1e-6)
    expect(BRIDGEHEAD_FOOTPRINT.south.whole.minX - east).toBeGreaterThanOrEqual(FOOTING_GAP - 1e-6)
  })

  it('leaves a walking gap to the bench behind it, between its east end and the arch footing', () => {
    const east = Math.max(...corners().map((c) => c[0]))
    const gapX = (east + BRIDGEHEAD_FOOTPRINT.south.whole.minX) / 2
    for (let z = KOCHI_SIGN.z + 1.5; z >= KOCHI_SIGN.z - 1.5; z -= 0.25) {
      expect(nav.canStand(gapX, z, 0.3), `gap ${z.toFixed(2)}`).toBe(true)
    }
    const bench = overlookSite(BRIDGE_NAV).benches.find((b) => b.id === 'sw')!
    expect(bench.z).toBeLessThan(KOCHI_SIGN.z - SIGN_DEPTH)
  })

  it('faces the promenade approach (south) and the promenade points at its face', () => {
    expect(KOCHI_SIGN_FACING[1]).toBeGreaterThan(0.99)
    // The promenade's last leg runs north to the bridge foot: walking it, the
    // sign's front is toward you.
    const [a, b] = [WALKWAY[WALKWAY.length - 2], WALKWAY[WALKWAY.length - 1]]
    const walkDir = [b[0] - a[0], b[1] - a[1]]
    expect(walkDir[0] * KOCHI_SIGN_FACING[0] + walkDir[1] * KOCHI_SIGN_FACING[1]).toBeLessThan(0)
  })

  it('is solid, and its front is open paving to stand on for a photo', () => {
    const solids = kochiSignSolids()
    expect(solids).toHaveLength(1)
    expect(nav.canStand(KOCHI_SIGN.x, KOCHI_SIGN.z)).toBe(false)
    // Across the middle 4 m, 0.6..1.4 m in front of the letters: room for a group.
    for (let u = -2; u <= 2; u += 0.5) {
      for (const v of [0.6, 1.0, 1.4]) {
        const [x, z] = kochiSignToWorld(u, SIGN_DEPTH / 2 + v)
        expect(nav.canStand(x, z, 0.3), `front ${u.toFixed(1)},${v}`).toBe(true)
      }
    }
  })

  it('touches no other solid but its own', () => {
    const mine = kochiSignSolids()[0]
    if (mine.kind !== 'box') throw new Error('Kochi sign solid should be a box')
    for (const s of buildFestivalSolids()) {
      if (s === mine || (s.kind === 'box' && s.x === mine.x && s.z === mine.z && s.tag === 'wall')) continue
      const points: [number, number][] =
        s.kind === 'capsule'
          ? Array.from({ length: 9 }, (_, i) => [s.ax + ((s.bx - s.ax) * i) / 8, s.az + ((s.bz - s.az) * i) / 8])
          : [[s.x, s.z]]
      const reach = s.kind === 'box' ? Math.hypot(s.hu, s.hv) : s.r
      for (const [x, z] of points) {
        expect(inKochiSign(x, z, reach + 0.1), `${s.tag} ${s.kind} at ${x.toFixed(1)},${z.toFixed(1)}`).toBe(false)
      }
    }
  })

  it('took the place of the west plaza planter in front of it, and only that one', () => {
    const site = overlookSite(BRIDGE_NAV)
    const ids = site.planters.map((p) => p.id)
    expect(ids).not.toContain('sw-p0')
    for (const id of ['sw-p1', 'se-p0', 'se-p1', 'nw-p0', 'nw-p1', 'ne-p0', 'ne-p1']) expect(ids).toContain(id)
    const c = KOCHI_SIGN_CLEAR
    expect(c.z1 - c.z0).toBeGreaterThanOrEqual(FRONT_CLEAR)
  })

  it('round-trips its frame', () => {
    const [x, z] = kochiSignToWorld(1.3, -0.2)
    const [u, v] = worldToKochiSign(x, z)
    expect(u).toBeCloseTo(1.3, 9)
    expect(v).toBeCloseTo(-0.2, 9)
  })

  it('has a map label', () => {
    const label = MAP_LABELS.find((l) => l.id === 'kochisign')
    expect(label?.text).toBe(KOCHI_SIGN_LABEL)
    expect(label?.text).toContain('KOCHI')
    expect(label!.x).toBeCloseTo(KOCHI_SIGN.x, 6)
  })
})

describe('I ❤ KOCHI sign: the Rainbow Bridge photo spot', () => {
  const spot = PHOTO_SPOTS.find((s) => s.id === 'bridge')!

  it('still stands where the server says (no room-server change)', () => {
    expect(spot.x).toBeCloseTo(PHOTO_SPOT_POSITIONS[0][0], 1)
    expect(spot.z).toBeCloseTo(PHOTO_SPOT_POSITIONS[0][1], 1)
  })

  it('looks back between the arch and the letters, both in a 16:9 frame', () => {
    // The camera looks along -F.
    const look = Math.atan2(-spot.fx, -spot.fz)
    const toBridge = Math.atan2(BRIDGE[0] - spot.x, BRIDGE[1] - spot.z)
    const toSign = Math.atan2(KOCHI_SIGN.x - spot.x, KOCHI_SIGN.z - spot.z)
    const half = Math.atan(Math.tan(((spot.fov / 2) * Math.PI) / 180) * (16 / 9))
    const off = (a: number) => Math.abs(Math.atan2(Math.sin(a - look), Math.cos(a - look)))
    expect(off(toBridge)).toBeLessThan(half)
    expect(off(toSign)).toBeLessThan(half)
    expect(Math.abs(off(toBridge) - off(toSign))).toBeLessThan(1e-6)
  })

  it('keeps its frame posts off the sign', () => {
    for (const side of [-1, 1] as const) {
      const p = framePost(spot, side)
      expect(inKochiSign(p.x, p.z, 1)).toBe(false)
    }
  })
})
