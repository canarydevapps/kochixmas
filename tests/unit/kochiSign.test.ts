import { describe, expect, it } from 'vitest'
import { Mesh, MeshStandardMaterial, Scene } from 'three'

import {
  FRONT_CLEAR,
  GLYPHS,
  KOCHI_SIGN,
  KOCHI_SIGN_CLEAR,
  KOCHI_SIGN_FACING,
  KOCHI_SIGN_LABEL,
  KOCHI_SIGN_BRIDGE,
  KOCHI_SIGN_NORTH,
  KOCHI_SIGNS,
  KOCHI_SIGNS_DRAWN,
  BRIDGE_SIGN_POSTS,
  BRIDGE_SIGN_SCALE,
  SIGN_DEPTH,
  SIGN_HEIGHT,
  SIGN_WIDTH,
  FOOTING_GAP,
  STAIR_CLEARANCE,
  STAIR_WEST_FACE_X,
  inKochiSign,
  kochiSignClear,
  kochiSignFacing,
  kochiSignSolids,
  onKochiSign,
  signToWorld,
  kochiSignToWorld,
  worldToKochiSign,
} from '../../src/world/kochisign/site'
import {
  buildKochiGlow,
  buildKochiGlowWorld,
  buildKochiLetters,
  buildKochiLettersWorld,
  heartOutline,
} from '../../src/world/kochisign/geometry'
import { BRIDGE_NAV, buildFestivalSolids, inWater } from '../../src/world/navigation/festivalSolids'
import { getPlayerNav } from '../../src/world/navigation'
import { onLand } from '../../src/world/city/extent'
import { fencedLandAt } from '../../src/world/fence/plan'
import { overlookSite } from '../../src/world/marine/overlook/site'
import {
  APPROACH_GATE,
  BRIDGEHEAD_FOOTPRINT,
  DECK_WORLD_Y,
  DEFAULT_DECK_LENGTH,
  RAILING_HEIGHT,
  STAIR_OUTER_HALF_WIDTH,
  deckClearHalfWidthAt,
  deckRailZ,
  postStations,
} from '../../src/world/marine/bridge/bridgeGeometry'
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

  it('costs two draw calls for every sign together: one letters mesh, one glow mesh', () => {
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
    expect(solids).toHaveLength(KOCHI_SIGNS.length)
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
    const mine = kochiSignSolids()
    const isMine = (s: (typeof mine)[number]) =>
      s.kind === 'box' && s.tag === 'wall' && mine.some((m) => m.kind === 'box' && m.x === s.x && m.z === s.z)
    for (const s of buildFestivalSolids()) {
      if (isMine(s)) continue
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
    for (const id of ['sw-p1', 'se-p0', 'se-p1', 'nw-p1', 'ne-p0', 'ne-p1']) expect(ids).toContain(id)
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

describe('I ❤ KOCHI sign: the twin on the north bank plaza', () => {
  const nav = getPlayerNav()
  const north = KOCHI_SIGN_NORTH
  const northCorners = (pad = 0) => [
    signToWorld(north, -SIGN_WIDTH / 2 - pad, -SIGN_DEPTH / 2 - pad),
    signToWorld(north, SIGN_WIDTH / 2 + pad, -SIGN_DEPTH / 2 - pad),
    signToWorld(north, SIGN_WIDTH / 2 + pad, SIGN_DEPTH / 2 + pad),
    signToWorld(north, -SIGN_WIDTH / 2 - pad, SIGN_DEPTH / 2 + pad),
  ]
  const northWalk = BRIDGEHEAD_FOOTPRINT.north.walk
  const northWhole = BRIDGEHEAD_FOOTPRINT.north.whole

  it('exists: two signs, the first unchanged, the second on the far bank', () => {
    expect(KOCHI_SIGNS).toHaveLength(2)
    expect(KOCHI_SIGNS[0]).toBe(KOCHI_SIGN)
    expect(KOCHI_SIGNS[1]).toBe(north)
    expect(north.z).toBeLessThan(BRIDGE[1])
    expect(KOCHI_SIGN.z).toBeGreaterThan(BRIDGE[1])
  })

  it('is the same exact sign: one model, identical size and shape, at a second transform', () => {
    const model = buildKochiLetters()
    const world = buildKochiLettersWorld(KOCHI_SIGNS)
    const n = model.getAttribute('position').count
    expect(world.getAttribute('position').count).toBe(2 * n)
    expect(world.getAttribute('color').count).toBe(2 * n)
    expect(world.groups.length).toBe(0)
    // Every vertex of each copy, taken back into that sign's model frame, is
    // the model's own vertex: same letters, same heart, same size.
    const mp = model.getAttribute('position')
    const wp = world.getAttribute('position')
    const mc = model.getAttribute('color')
    const wc = world.getAttribute('color')
    KOCHI_SIGNS.forEach((sign, k) => {
      for (let i = 0; i < n; i += 97) {
        const j = k * n + i
        const [u, v] = [wp.getX(j) - sign.x, wp.getZ(j) - sign.z]
        const c = Math.cos(sign.yaw)
        const s = Math.sin(sign.yaw)
        expect(u * c - v * s).toBeCloseTo(mp.getX(i), 4)
        expect(wp.getY(j)).toBeCloseTo(mp.getY(i), 6)
        expect(u * s + v * c).toBeCloseTo(mp.getZ(i), 4)
        expect(wc.getX(j)).toBe(mc.getX(i))
      }
    })
    // Its own box: as tall and as wide as the first.
    const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity }
    for (let j = n; j < 2 * n; j++) {
      box.minX = Math.min(box.minX, wp.getX(j))
      box.maxX = Math.max(box.maxX, wp.getX(j))
      box.minY = Math.min(box.minY, wp.getY(j))
      box.maxY = Math.max(box.maxY, wp.getY(j))
      box.minZ = Math.min(box.minZ, wp.getZ(j))
      box.maxZ = Math.max(box.maxZ, wp.getZ(j))
    }
    const own = model.boundingBox!
    expect(box.maxX - box.minX).toBeCloseTo(own.max.x - own.min.x, 4)
    expect(box.maxZ - box.minZ).toBeCloseTo(own.max.z - own.min.z, 4)
    expect(box.maxY).toBeCloseTo(SIGN_HEIGHT, 1)
    expect(box.minY).toBeGreaterThanOrEqual(-0.001)
    model.dispose()
    world.dispose()
  })

  it('costs no extra draw call: both signs are still one letters mesh and one glow mesh', () => {
    const scene = new Scene()
    scene.add(new Mesh(buildKochiLettersWorld(KOCHI_SIGNS), new MeshStandardMaterial()))
    scene.add(new Mesh(buildKochiGlowWorld(KOCHI_SIGNS), new MeshStandardMaterial()))
    let meshes = 0
    scene.traverse((o) => {
      if ((o as Mesh).isMesh) meshes += 1
    })
    expect(meshes).toBe(2)
    // The glow pool is doubled, not a second program: still a tiny disc pair.
    const glow = buildKochiGlowWorld(KOCHI_SIGNS)
    expect(glow.getAttribute('position').count).toBe(2 * buildKochiGlow().getAttribute('position').count)
  })

  it('stands on dry land on the north bridgehead plaza, near the bridge', () => {
    for (const [x, z] of northCorners(0.2)) {
      expect(inWater(x, z), `wet ${x},${z}`).toBe(false)
      expect(onLand(x, z), `land ${x},${z}`).toBe(true)
    }
    expect(Math.hypot(north.x - BRIDGE[0], north.z - BRIDGE[1])).toBeLessThan(25)
    // On the nw overlook apron's paving, or its paved entry, between the water
    // parapet and the approach foot.
    const apron = overlookSite(BRIDGE_NAV).aprons.find((a) => a.id === 'nw')!
    expect(north.z).toBeGreaterThan(apron.z0 + 3)
    expect(north.z).toBeLessThan(apron.z1 - 3)
    const east = Math.max(...northCorners().map((c) => c[0]))
    expect(east).toBeGreaterThan(apron.x0 + 3)
    expect(east).toBeLessThan(apron.x1)
  })

  it('keeps 2 m+ off the north stair flight and a walking gap to the arch footing', () => {
    const east = Math.max(...northCorners().map((c) => c[0]))
    expect(northWalk.minX - east).toBeGreaterThanOrEqual(STAIR_CLEARANCE - 1e-6)
    expect(northWhole.minX - east).toBeGreaterThanOrEqual(FOOTING_GAP - 1e-6)
    const gapX = (east + northWhole.minX) / 2
    for (let z = north.z - 1.5; z <= north.z + 1.5; z += 0.25) {
      expect(nav.canStand(gapX, z, 0.3), `gap ${z.toFixed(2)}`).toBe(true)
    }
  })

  it('leaves the north flight and its side opening wide open', () => {
    // The opening on the flight's west side: APPROACH_GATE metres past the deck end.
    const deckEnd = BRIDGE[1] - DEFAULT_DECK_LENGTH / 2
    const g0 = deckEnd - APPROACH_GATE.far
    const g1 = deckEnd - APPROACH_GATE.near
    expect(g1 - g0).toBeGreaterThanOrEqual(3.25)
    const clear = kochiSignClear(north)
    // Neither the letters nor their photo space reach the opening's z band.
    expect(clear.z0).toBeGreaterThan(g1)
    // The opening itself, and a 1.5 m apron of paving outside it, walkable.
    for (let z = g0 + 0.15; z <= g1 - 0.15; z += 0.25) {
      for (const dx of [0.5, 1.0, 1.5]) {
        expect(nav.canStand(northWalk.minX - dx, z, 0.3), `gate ${dx},${z.toFixed(2)}`).toBe(true)
      }
    }
    // And the stair flight never touches the sign.
    for (const [x, z] of northCorners(0.5)) {
      expect(x < northWalk.minX || z < northWalk.minZ || z > northWalk.maxZ).toBe(true)
    }
  })

  it('faces the plaza approach (north), away from the water, and its front is open paving', () => {
    const facing = kochiSignFacing(north)
    expect(facing[1]).toBeLessThan(-0.99)
    // The water parapet is behind it.
    const parapet = overlookSite(BRIDGE_NAV).parapets.find((p) => p.id === 'nw-water')!
    expect(parapet.z0).toBeGreaterThan(north.z)
    expect(nav.canStand(north.x, north.z)).toBe(false)
    for (let u = -2; u <= 2; u += 0.5) {
      for (const v of [0.6, 1.0, 1.4]) {
        const [x, z] = signToWorld(north, u, SIGN_DEPTH / 2 + v)
        expect(nav.canStand(x, z, 0.3), `front ${u.toFixed(1)},${v}`).toBe(true)
      }
    }
  })

  it('has its own solid, and touches no other solid but its own', () => {
    const mine = kochiSignSolids()
    const box = mine.find((s) => s.kind === 'box' && s.x === north.x && s.z === north.z)
    expect(box).toBeDefined()
    const all = buildFestivalSolids()
    expect(all.some((s) => s.kind === 'box' && s.tag === 'wall' && s.x === north.x && s.z === north.z)).toBe(true)
    for (const s of all) {
      if (s.kind === 'box' && s.tag === 'wall' && mine.some((m) => m.kind === 'box' && m.x === s.x && m.z === s.z)) continue
      const points: [number, number][] =
        s.kind === 'capsule'
          ? Array.from({ length: 9 }, (_, i) => [s.ax + ((s.bx - s.ax) * i) / 8, s.az + ((s.bz - s.az) * i) / 8])
          : [[s.x, s.z]]
      const reach = s.kind === 'box' ? Math.hypot(s.hu, s.hv) : s.r
      for (const [x, z] of points) {
        expect(onKochiSign(north, x, z, reach + 0.1), `${s.tag} ${s.kind} at ${x.toFixed(1)},${z.toFixed(1)}`).toBe(false)
      }
    }
  })

  it('took the place of the north plaza planter in its photo space, and kept the lamps and bench', () => {
    const site = overlookSite(BRIDGE_NAV)
    expect(site.planters.map((p) => p.id)).not.toContain('nw-p0')
    for (const id of ['nw-l1', 'nw-l2', 'nw-l3', 'nw-l4']) expect(site.lamps.map((l) => l.id)).toContain(id)
    expect(site.benches.map((b) => b.id)).toContain('nw')
    for (const lamp of site.lamps) expect(onKochiSign(north, lamp.x, lamp.z, 0.6), lamp.id).toBe(false)
  })
})

describe('I ❤ KOCHI sign: the very small one on the Rainbow Bridge rail', () => {
  const nav = getPlayerNav()
  const sign = KOCHI_SIGN_BRIDGE
  // Bridge-local (x along the deck, z across) from world: the bridge is turned PI/2.
  const toLocal = (x: number, z: number): [number, number] => [BRIDGE[1] - z, x - BRIDGE[0]]

  /** The bridge sign's vertices, world, out of the one merged letters geometry. */
  const bridgeCopy = () => {
    const model = buildKochiLetters()
    const n = model.getAttribute('position').count
    const world = buildKochiLettersWorld(KOCHI_SIGNS_DRAWN)
    const p = world.getAttribute('position')
    const k = KOCHI_SIGNS_DRAWN.indexOf(sign)
    const pts: [number, number, number][] = []
    for (let j = k * n; j < (k + 1) * n; j++) pts.push([p.getX(j), p.getY(j), p.getZ(j)])
    model.dispose()
    world.dispose()
    return pts
  }

  it('exists: drawn with the other two, but not one of the big ground signs', () => {
    expect(KOCHI_SIGNS_DRAWN).toHaveLength(3)
    expect(KOCHI_SIGNS_DRAWN).toContain(sign)
    expect(KOCHI_SIGNS).not.toContain(sign)
  })

  it('is on the west rail, in the third bay north of mid-span (the owner’s bay)', () => {
    const west = postStations()
      .filter(([, side]) => side === -1)
      .map(([x]) => x)
      .sort((a, b) => a - b)
    const i = west.findIndex((x) => x > 0)
    expect(BRIDGE_SIGN_POSTS[0]).toBe(west[i + 2])
    expect(BRIDGE_SIGN_POSTS[1]).toBe(west[i + 3])
    // About 3.1 and 4.4 m north of the deck centre.
    expect(BRIDGE_SIGN_POSTS[0]).toBeCloseTo(3.12, 1)
    expect(BRIDGE_SIGN_POSTS[1]).toBeCloseTo(4.37, 1)
    const [lx, lz] = toLocal(sign.x, sign.z)
    expect(lx).toBeGreaterThan(BRIDGE_SIGN_POSTS[0])
    expect(lx).toBeLessThan(BRIDGE_SIGN_POSTS[1])
    expect(Math.abs(lx - (BRIDGE_SIGN_POSTS[0] + BRIDGE_SIGN_POSTS[1]) / 2)).toBeLessThan(0.02)
    // West side (world x below the deck axis), just inboard of the rail line.
    expect(sign.x).toBeLessThan(BRIDGE[0])
    expect(-lz).toBeLessThan(deckRailZ(lx))
    expect(-lz).toBeGreaterThan(deckRailZ(lx) - 0.1)
    // Standing on the rail: its foot on the lowest rail tube, above the deck.
    expect(sign.y).toBeCloseTo(DECK_WORLD_Y + 0.42, 6)
  })

  it('is small: under 0.7 m tall and short enough to sit between the two posts', () => {
    expect(BRIDGE_SIGN_SCALE).toBeLessThan(0.2)
    const pts = bridgeCopy()
    const ys = pts.map((p) => p[1])
    const height = Math.max(...ys) - Math.min(...ys)
    expect(height).toBeGreaterThan(0.5)
    expect(height).toBeLessThan(0.7)
    // Under the hand rail (its tube is 3 cm in radius).
    expect(Math.max(...ys)).toBeLessThan(DECK_WORLD_Y + RAILING_HEIGHT - 0.03)
    expect(Math.min(...ys)).toBeGreaterThan(DECK_WORLD_Y + 0.3)
    // Along the rail it stays clear of both post fins (0.12 m wide).
    const along = pts.map((p) => toLocal(p[0], p[2])[0])
    expect(Math.min(...along)).toBeGreaterThan(BRIDGE_SIGN_POSTS[0] + 0.06 + 0.02)
    expect(Math.max(...along)).toBeLessThan(BRIDGE_SIGN_POSTS[1] - 0.06 - 0.02)
    expect(Math.max(...along) - Math.min(...along)).toBeGreaterThan(0.9)
  })

  it('costs no extra draw call: the same letters mesh, the same glow mesh', () => {
    const n = buildKochiLetters().getAttribute('position').count
    const letters = buildKochiLettersWorld(KOCHI_SIGNS_DRAWN)
    expect(letters.getAttribute('position').count).toBe(3 * n)
    expect(letters.groups.length).toBe(0)
    const scene = new Scene()
    scene.add(new Mesh(letters, new MeshStandardMaterial()))
    scene.add(new Mesh(buildKochiGlowWorld(KOCHI_SIGNS), new MeshStandardMaterial()))
    let meshes = 0
    scene.traverse((o) => {
      if ((o as Mesh).isMesh) meshes += 1
    })
    expect(meshes).toBe(2)
  })

  it('keeps the walkway clear: nothing inside the clear deck width, no new solid, the deck walkable beside it', () => {
    for (const [x, , z] of bridgeCopy()) {
      const [lx, lz] = toLocal(x, z)
      expect(-lz, `vertex at ${lx.toFixed(2)}`).toBeGreaterThanOrEqual(deckClearHalfWidthAt(lx) - 1e-3)
      expect(-lz).toBeLessThan(deckRailZ(lx) + 0.05)
    }
    expect(kochiSignSolids()).toHaveLength(2)
    // A body can stand on the deck right in front of it and walk past it.
    for (const lx of [BRIDGE_SIGN_POSTS[0] - 0.5, (BRIDGE_SIGN_POSTS[0] + BRIDGE_SIGN_POSTS[1]) / 2, BRIDGE_SIGN_POSTS[1] + 0.5]) {
      const lz = -(deckClearHalfWidthAt(lx) - 0.45)
      const [x, z] = [BRIDGE[0] + lz, BRIDGE[1] - lx]
      expect(nav.canStand(x, z, 0.3), `deck at ${lx.toFixed(2)}`).toBe(true)
    }
  })

  it('faces in across the deck, toward the owner’s view from the deck', () => {
    const [fx, fz] = kochiSignFacing(sign)
    // Toward the deck's axis (east), square to the rail.
    expect(fx).toBeGreaterThan(0.98)
    // The owner's screenshot was taken from about (48.3, -158.5) on the deck,
    // looking west; the letters turn to within 30 degrees of it.
    const [cx, cz] = [48.3 - sign.x, -158.5 - sign.z]
    expect((fx * cx + fz * cz) / Math.hypot(cx, cz)).toBeGreaterThan(Math.cos((30 * Math.PI) / 180))
  })
})
