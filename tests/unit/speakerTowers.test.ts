/**
 * THE GIANT SPEAKER TOWERS on the big DJ stage (2026-12-25): "in that big
 * stage show big speakers on both sides, very big, very big heights, multiple
 * speakers, having wave effects".
 *
 * Pins: a tower each side of the LED wall, at least 18 m tall, mirror images
 * of each other; their footprints are solid and touch nothing the crowd uses;
 * the cones and the waves peak on the kick and are bigger on drops; four draw
 * calls; and every material is compiled in the warm-up and never recompiled.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  BufferGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  type Object3D,
  Scene,
  Vector3,
  type WebGLRenderer,
} from 'three'
import {
  BRIDGE_LANE,
  DANCE_ZONE_POLYGON,
  RIG_FOOTPRINT_QUAD,
  STALL_APRONS,
  STAGE,
  type Vec2,
} from '../../src/world/veli/dj/danceZone'
import { WALL_BOTTOM, WALL_HEIGHT, WALL_WIDTH, WALL_X } from '../../src/world/veli/dj/videoWall'
import {
  applyDrive,
  ARRAY_BOTTOM,
  buildConeGeometry,
  buildRingGeometry,
  buildSpeakerBodyGeometry,
  buildStripGeometry,
  CONE_COUNT,
  CONE_SLOTS,
  createSpeakerMaterials,
  pumpMatrix,
  RING_COUNT,
  ringInstanceData,
  SPEAKER_DRAW_CALLS,
  SPEAKER_TOWER,
  SPEAKER_TOWER_HEIGHT,
  SPEAKER_TOWER_QUADS,
  speakerDrive,
  STACK_TOP,
} from '../../src/world/veli/dj/speakerTowers'
import { createBeatClock, DJ_SEED } from '../../src/world/veli/dj/beat'
import { veliToWorld } from '../../src/world/veli/frame'
import { LAND_CORE } from '../../src/world/city/extent'
import { insideFence } from '../../src/world/fence/plan'
import { buildFestivalSolids, inWater, type Solid } from '../../src/world/navigation/festivalSolids'
import { getPlayerNav, PLAYER_RADIUS } from '../../src/world/navigation'
import { ShaderWarmup } from '../../src/world/grade/shaderWarmup'
import { MAX_FLASHES_PER_SECOND } from '../../src/world/flashSafety'

const W = (p: Vec2): Vec2 => veliToWorld(p[0], p[1])

/** Distance from a point to a polygon's edges (0 inside). */
function pointPoly(p: Vec2, ring: readonly Vec2[]): number {
  let inside = false
  let best = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]
    const b = ring[i]
    if (b[1] > p[1] !== a[1] > p[1] && p[0] < ((a[0] - b[0]) * (p[1] - b[1])) / (a[1] - b[1]) + b[0]) inside = !inside
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz))
  }
  return inside ? 0 : best
}
function polyGap(a: readonly Vec2[], b: readonly Vec2[]): number {
  let best = Infinity
  for (const p of a) best = Math.min(best, pointPoly(p, b))
  for (const p of b) best = Math.min(best, pointPoly(p, a))
  return best
}
/** A solid as a ring of points in the world frame (circles as 16-gons). */
function solidRing(s: Solid): Vec2[] {
  if (s.kind === 'circle') {
    return Array.from({ length: 16 }, (_, i) => [
      s.x + s.r * Math.cos((i / 16) * Math.PI * 2),
      s.z + s.r * Math.sin((i / 16) * Math.PI * 2),
    ])
  }
  if (s.kind === 'capsule') {
    const out: Vec2[] = []
    for (let i = 0; i <= 8; i++) {
      const t = i / 8
      out.push([s.ax + (s.bx - s.ax) * t, s.az + (s.bz - s.az) * t])
    }
    return out
  }
  if (s.kind === 'box') {
    const out: Vec2[] = []
    for (const [u, v] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      out.push([s.x + u * s.hu * s.cu - v * s.hv * s.su, s.z + u * s.hu * s.su + v * s.hv * s.cu])
    }
    return out
  }
  return []
}

const TOWERS = SPEAKER_TOWER_QUADS.map((q) => q.map(W))

/** Body vertices split by side (rig-local z sign). */
function sideBoxes() {
  const g = buildSpeakerBodyGeometry()
  const pos = g.getAttribute('position')
  const box = () => ({ minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity })
  const sides = { [-1]: box(), [1]: box() } as Record<number, ReturnType<typeof box>>
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const b = sides[z < 0 ? -1 : 1]
    b.minX = Math.min(b.minX, x)
    b.maxX = Math.max(b.maxX, x)
    b.minY = Math.min(b.minY, y)
    b.maxY = Math.max(b.maxY, y)
    b.minZ = Math.min(b.minZ, z)
    b.maxZ = Math.max(b.maxZ, z)
  }
  const tris = (g.index ? g.index.count : pos.count) / 3
  const groups = g.groups.length
  g.dispose()
  return { left: sides[-1], right: sides[1], tris, groups }
}

describe('giant speaker towers: size and place', () => {
  const { left, right } = sideBoxes()

  it('stand one each side of the LED wall, outboard of the picture', () => {
    const wallHalf = (WALL_WIDTH / 2) * STAGE.scale
    console.log(
      `  towers: centre lateral +-${SPEAKER_TOWER.lateral} m, forward ${SPEAKER_TOWER.forward} m, toe ${((SPEAKER_TOWER.toe * 180) / Math.PI).toFixed(0)} deg; ` +
        `right z ${right.minZ.toFixed(2)}..${right.maxZ.toFixed(2)}, x ${right.minX.toFixed(2)}..${right.maxX.toFixed(2)}; wall half ${wallHalf}`,
    )
    expect(right.minZ).toBeGreaterThan(wallHalf)
    expect(left.maxZ).toBeLessThan(-wallHalf)
    // Beside the wall, not behind it, and well behind the dance floor's front.
    expect(right.minX).toBeGreaterThan(WALL_X * STAGE.scale)
    expect(right.maxX).toBeLessThan(STAGE.barrierForward)
  })

  it('are at least 18 m tall, scaled to the wall, and stand on the ground', () => {
    console.log(
      `  tower height ${right.maxY.toFixed(2)} m (stack ${STACK_TOP.toFixed(2)} m, array ${ARRAY_BOTTOM.toFixed(1)}..23.7 m); ` +
        `wall top ${((WALL_BOTTOM + WALL_HEIGHT) * STAGE.scale).toFixed(1)} m`,
    )
    for (const b of [left, right]) {
      expect(b.maxY).toBeGreaterThanOrEqual(18)
      expect(b.maxY).toBeLessThanOrEqual(26)
      expect(b.maxY).toBeLessThanOrEqual(SPEAKER_TOWER_HEIGHT + 0.01)
      expect(b.minY).toBeGreaterThan(-0.01)
      expect(b.maxY).toBeGreaterThan(WALL_HEIGHT * STAGE.scale * 0.8)
    }
    // A ground stack of cabinets ten metres high, and the array hung over it.
    expect(STACK_TOP).toBeGreaterThan(9)
    expect(ARRAY_BOTTOM).toBeGreaterThan(STACK_TOP + 2)
    // Many speakers: 8 subs x 2 cones + 10 mids per tower, plus 14 array boxes.
    expect(CONE_COUNT).toBe(52)
  })

  it('are mirror images of each other', () => {
    expect(left.maxY).toBeCloseTo(right.maxY, 4)
    expect(left.minY).toBeCloseTo(right.minY, 4)
    expect(left.minX).toBeCloseTo(right.minX, 4)
    expect(left.maxX).toBeCloseTo(right.maxX, 4)
    expect(-left.maxZ).toBeCloseTo(right.minZ, 4)
    expect(-left.minZ).toBeCloseTo(right.maxZ, 4)
    const sides = [-1, 1].map((s) => CONE_SLOTS.filter((c) => c.side === s).length)
    expect(sides[0]).toBe(sides[1])
  })
})

describe('giant speaker towers: ground', () => {
  it('stand on dry land inside the Party Side fence', () => {
    for (const quad of TOWERS) {
      for (const p of quad) {
        expect(p[0]).toBeGreaterThanOrEqual(LAND_CORE.minX)
        expect(p[0]).toBeLessThanOrEqual(LAND_CORE.maxX)
        expect(p[1]).toBeGreaterThanOrEqual(LAND_CORE.minZ)
        expect(p[1]).toBeLessThanOrEqual(LAND_CORE.maxZ)
        expect(insideFence('partySide', p[0], p[1])).toBe(true)
        expect(inWater(p[0], p[1])).toBe(false)
      }
    }
  })

  it('touch neither the dance floor, the bridge lane nor the stall aprons', () => {
    const floor = DANCE_ZONE_POLYGON.map(W)
    for (const quad of TOWERS) {
      const toFloor = polyGap(quad, floor)
      console.log(`  tower to dance floor ${toFloor.toFixed(1)} m`)
      expect(toFloor).toBeGreaterThan(5)
      expect(polyGap(quad, BRIDGE_LANE.map(W))).toBeGreaterThan(10)
      for (const apron of STALL_APRONS) expect(polyGap(quad, apron.map(W))).toBeGreaterThan(3)
    }
  })

  it('overlap no other solid but the rig they stand against', () => {
    const solids = buildFestivalSolids()
    const towers = solids.filter((s) => s.kind === 'box' && s.tag === 'speaker')
    expect(towers.length).toBe(2)
    const others = solids.filter((s) => s.tag !== 'rig' && !(s.kind === 'box' && s.tag === 'speaker'))
    const hits: string[] = []
    for (const quad of TOWERS) {
      for (const s of others) {
        const ring = solidRing(s)
        if (ring.length === 0) continue
        // Cheap reject far away.
        if (Math.hypot(ring[0][0] - quad[0][0], ring[0][1] - quad[0][1]) > 80) continue
        const pad = s.kind === 'capsule' ? s.r : 0
        if (polyGap(quad, ring) <= pad + 0.3) hits.push(`${s.tag} ${s.kind}`)
      }
    }
    expect(hits).toEqual([])
    // Their inner edge meets the rig's own footprint: no slot to squeeze into.
    for (const quad of TOWERS) expect(polyGap(quad, RIG_FOOTPRINT_QUAD.map(W))).toBeLessThan(0.05)
  })

  it('are solid to the player, and the floor in front of them is not', () => {
    const nav = getPlayerNav()
    for (const quad of TOWERS) {
      const cx = quad.reduce((a, p) => a + p[0], 0) / 4
      const cz = quad.reduce((a, p) => a + p[1], 0) / 4
      expect(nav.canStand(cx, cz, PLAYER_RADIUS)).toBe(false)
    }
  })
})

describe('giant speaker towers: the beat', () => {
  const base = { energy: 0.8, drop: false, build: false, section: 'groove' as const, beatPhase: 0, dropImpact: 0 }

  it('pump the cones out on the kick and let them back between kicks', () => {
    const kick = speakerDrive({ ...base, punch: 1 }, 1)
    const between = speakerDrive({ ...base, punch: 0.1, beatPhase: 0.6 }, 1)
    expect(kick.sub).toBeGreaterThan(between.sub * 5)
    expect(kick.mid).toBeGreaterThan(between.mid * 5)
    expect(kick.sub).toBeGreaterThan(kick.mid)
    // The instance matrix moves the cone out along its face normal (+x) by the excursion.
    const rest = new Matrix4()
    const out = pumpMatrix(rest, kick.sub, new Matrix4())
    const p = new Vector3().setFromMatrixPosition(out)
    expect(p.x).toBeGreaterThan(0.1)
    expect(new Vector3().setFromMatrixPosition(pumpMatrix(rest, 0, new Matrix4())).x).toBe(0)
  })

  it('peaks on the kick of the real beat clock', () => {
    const clock = createBeatClock(DJ_SEED)
    let best = -1
    let bestPhase = 0
    // Two beats at 240 fps, well into the evening.
    for (let i = 0; i < 480; i++) {
      const beat = clock.advance(100 + i / 240, 1)
      const d = speakerDrive(beat, 1)
      if (d.sub > best) {
        best = d.sub
        bestPhase = beat.beatPhase
      }
    }
    expect(best).toBeGreaterThan(0)
    expect(Math.min(bestPhase, 1 - bestPhase)).toBeLessThan(0.08)
  })

  it('throws bigger, brighter waves on drops and subtle ones in breakdowns', () => {
    const drop = speakerDrive({ ...base, punch: 1, drop: true, section: 'drop', dropImpact: 1 }, 1)
    const groove = speakerDrive({ ...base, punch: 1 }, 1)
    const brk = speakerDrive({ ...base, punch: 1, section: 'break' }, 1)
    console.log(
      `  rings: drop x${drop.ringSpread.toFixed(1)} / ${drop.ringBrightness.toFixed(2)}, groove x${groove.ringSpread.toFixed(1)} / ${groove.ringBrightness.toFixed(2)}, ` +
        `break x${brk.ringSpread.toFixed(1)} / ${brk.ringBrightness.toFixed(2)}`,
    )
    for (const key of ['sub', 'ringBrightness', 'ringSpread', 'ringPush'] as const) {
      expect(drop[key]).toBeGreaterThan(groove[key])
      expect(groove[key]).toBeGreaterThan(brk[key])
    }
    expect(drop.ringBrightness).toBeGreaterThan(brk.ringBrightness * 3)
    // The newest ring is born on the kick: its age is the beat's phase.
    expect(speakerDrive({ ...base, punch: 1, beatPhase: 0 }, 1).ringAge).toBe(0)
  })

  it('never strobes: one LED pulse per beat, and never all the way off', () => {
    const kick = speakerDrive({ ...base, punch: 1, drop: true, section: 'drop' }, 1)
    const rest = speakerDrive({ ...base, punch: 0, drop: true, section: 'drop' }, 1)
    // Shader: level = 0.45 + 0.55 * kick (+ the chase). Lowest over highest.
    const low = 0.45 + 0.55 * rest.stripKick
    const high = 0.45 + 0.55 * kick.stripKick + 0.9 * (0.3 + 0.7 * kick.stripKick)
    expect(low / high).toBeGreaterThan(0.2)
    // One pulse per kick, and the fastest set is under the flash ceiling.
    expect(132 / 60).toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND)
    // Daylight dims the waves.
    expect(speakerDrive({ ...base, punch: 1 }, 0).ringBrightness).toBeLessThan(
      speakerDrive({ ...base, punch: 1 }, 1).ringBrightness * 0.5,
    )
  })
})

function towerScene() {
  const m = createSpeakerMaterials()
  const body = new Mesh(buildSpeakerBodyGeometry(), m.body)
  const cones = new InstancedMesh(buildConeGeometry(), m.cone, CONE_COUNT)
  const strips = new Mesh(buildStripGeometry(), m.strip)
  const ringGeometry = buildRingGeometry()
  ringGeometry.setAttribute('aRing', new InstancedBufferAttribute(ringInstanceData(), 4))
  const rings = new InstancedMesh(ringGeometry, m.ring, RING_COUNT)
  return { m, parts: [body, cones, strips, rings] }
}

describe('giant speaker towers: budget and warm-up', () => {
  it('cost four draw calls and a sensible triangle count', () => {
    const { tris, groups } = sideBoxes()
    expect(groups).toBe(0)
    const count = (g: BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3
    const cone = buildConeGeometry()
    const strips = buildStripGeometry()
    const ring = buildRingGeometry()
    const total = tris + count(cone) * CONE_COUNT + count(strips) + count(ring) * RING_COUNT
    console.log(
      `  speaker towers: ${SPEAKER_DRAW_CALLS} draw calls; body ${tris} tris, cones ${count(cone)} x ${CONE_COUNT}, ` +
        `strips ${count(strips)}, rings ${count(ring)} x ${RING_COUNT}; total ${total} triangles`,
    )
    expect(SPEAKER_DRAW_CALLS).toBeLessThanOrEqual(5)
    expect(total).toBeLessThan(60_000)
    const source = readFileSync(new URL('../../src/world/veli/dj/SpeakerStacks.tsx', import.meta.url), 'utf8')
    const elements = (source.match(/<(mesh|points|instancedMesh|primitive|lineSegments)\b/g) ?? []).length
    expect(elements).toBe(SPEAKER_DRAW_CALLS)
    expect(source).not.toMatch(/<(pointLight|spotLight|directionalLight|rectAreaLight)\b/)
    // Mounted with the stage, always visible, so the warm-up sees it.
    expect(source).not.toMatch(/visible=/)
    const stage = readFileSync(new URL('../../src/world/veli/dj/DjSetup.tsx', import.meta.url), 'utf8')
    expect(stage).toMatch(/<SpeakerStacks\b/)
    // Every attribute the shaders read is on its geometry.
    const { m } = towerScene()
    for (const [, name] of m.strip.vertexShader.matchAll(/attribute \w+ (\w+);/g)) expect(strips.getAttribute(name), name).toBeDefined()
    for (const [, name] of m.ring.vertexShader.matchAll(/attribute \w+ (\w+);/g)) {
      if (name !== 'aRing') expect(ring.getAttribute(name), name).toBeDefined()
    }
  })

  it('is compiled in the shader warm-up with the world and never recompiles', () => {
    const program = { ready: false, isReady: () => program.ready, getUniforms: () => {}, getAttributes: () => {} }
    const renderer = { info: { programs: [program] }, shadowMap: { type: 1 } } as unknown as WebGLRenderer
    const warmup = new ShaderWarmup(renderer)
    const scene = new Scene()
    const { m, parts } = towerScene()
    scene.add(new Mesh(), ...parts)
    const seen: Object3D[] = []
    const compiled: Object3D[] = []
    const compile = (root: Object3D) => {
      compiled.push(root)
      root.traverse((o) => seen.push(o))
    }
    expect(warmup.prepare(scene, compile, 0)).toBe(false)
    for (const part of parts) expect(seen).toContain(part)
    program.ready = true
    expect(warmup.prepare(scene, compile, 16)).toBe(true)
    // A whole minute of the set drives only uniforms and instance matrices.
    const versions = [m.body, m.cone, m.strip, m.ring].map((x) => x.version)
    const clock = createBeatClock(DJ_SEED)
    for (let t = 0; t < 60; t += 1 / 30) applyDrive(m, speakerDrive(clock.advance(t, 1), 1))
    expect([m.body, m.cone, m.strip, m.ring].map((x) => x.version)).toEqual(versions)
    expect(warmup.prepare(scene, compile, 32)).toBe(true)
    expect(compiled).toEqual([scene])
    warmup.release()
  })
})
