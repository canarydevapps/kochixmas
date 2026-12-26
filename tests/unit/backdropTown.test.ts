import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, ShaderLib, Vector3 } from 'three'
import {
  BACKDROP_PALMS,
  BACKDROP_STOREY,
  BACKDROP_TOWN,
  DRY_GROUND_Y,
  KIND_FLOORS,
  backdropOutline,
  backdropTownSolids,
  buildSkylinePlan,
  type BackdropBuilding,
} from '../../src/world/city/backdropTownPlan'
import {
  SKYLINE_PROGRAM_KEY,
  buildSkylineGeometry,
  createBackdropTown,
  createSkylineMaterial,
} from '../../src/world/city/backdropTownGeometry'
import { ATLAS_H, ATLAS_W, buildSkylineAtlas } from '../../src/world/city/skylineAtlas'
import { onLand } from '../../src/world/city/extent'
import { FENCE, fencedLandAt } from '../../src/world/fence/plan'
import { buildFestivalSolids, inWater, type Solid } from '../../src/world/navigation/festivalSolids'
import { backdropGroundY, inBackdropKeepOut, inBackdropLand, inCityZone } from '../../src/world/backdrop/land'
import { OPENING_CAMERA_FOV, OPENING_CAMERA_POSITION, OPENING_CAMERA_TARGET } from '../../src/world/openingView'
import { BRIDGE, ISLAND_CENTRE, RAIN_TREE, TREE } from '../../src/world/marine/composition'
import { STAGE_WORLD } from '../../src/world/stage/site'
import { SANTA_DISPLAY } from '../../src/world/santa/site'
import { KOCHI_SIGN } from '../../src/world/kochisign/site'
import { GIANT_WHEEL_PLOT } from '../../src/world/giantwheel/plot'
import { RAIN_TREE_CENTRE, RIG_ORIGIN } from '../../src/world/veli/dj/danceZone'

/**
 * The Kochi skyline (`city/backdropTownPlan.ts`): Marine Drive towers across
 * the water, the town on the strips outside the fences. What is pinned: it is a
 * real mix of heights and kinds, every building stands on dry ground (near: the
 * festival's land outside the fences; far: the backdrop land's city zones), it
 * covers none of the opening shot's subjects, and it stays cheap -- draw
 * calls, triangles, build time, one warmed program.
 */

const near = BACKDROP_TOWN.filter((b) => b.near)
const far = BACKDROP_TOWN.filter((b) => !b.near)

/** The four corners and centre of a building's (turned) footprint, plus `pad`. */
function footprint(b: BackdropBuilding, pad = 0, n = 4): [number, number][] {
  const c = Math.cos(b.yaw)
  const s = Math.sin(b.yaw)
  const out: [number, number][] = []
  for (let i = 0; i <= n; i += 1) {
    for (let j = 0; j <= n; j += 1) {
      const lx = (-b.w / 2 - pad) + ((b.w + 2 * pad) * i) / n
      const lz = (-b.d / 2 - pad) + ((b.d + 2 * pad) * j) / n
      out.push([b.x + lx * c + lz * s, b.z - lx * s + lz * c])
    }
  }
  return out
}

/** Distance from a point to a solid's outline (negative inside). */
function solidDistance(s: Solid, x: number, z: number): number {
  if (s.kind === 'circle') return Math.hypot(x - s.x, z - s.z) - s.r
  if (s.kind === 'capsule') {
    const vx = s.bx - s.ax
    const vz = s.bz - s.az
    const t = Math.max(0, Math.min(1, ((x - s.ax) * vx + (z - s.az) * vz) / (vx * vx + vz * vz || 1)))
    return Math.hypot(x - s.ax - vx * t, z - s.az - vz * t) - s.r
  }
  const dx = x - s.x
  const dz = z - s.z
  const u = Math.abs(dx * s.cu + dz * s.su) - s.hu
  const v = Math.abs(-dx * s.su + dz * s.cu) - s.hv
  return Math.max(u, v)
}

/** Separating-axis overlap of two turned footprints. */
function overlap(a: BackdropBuilding, b: BackdropBuilding): boolean {
  const axes = [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2].map((t) => [Math.cos(t), -Math.sin(t)])
  const corners = (q: BackdropBuilding) => footprint(q, 0, 1)
  for (const [ax, az] of axes) {
    const pa = corners(a).map(([x, z]) => x * ax + z * az)
    const pb = corners(b).map(([x, z]) => x * ax + z * az)
    if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false
  }
  return true
}

describe('the skyline: what stands', () => {
  it('is a real city: dozens of buildings, every kind, heights from 2 floors to 30', () => {
    console.log(`  ${BACKDROP_TOWN.length} buildings (${near.length} near, ${far.length} far), ${BACKDROP_PALMS.length} palms`)
    expect(near.length).toBeGreaterThanOrEqual(20)
    expect(far.length).toBeGreaterThanOrEqual(30)
    const kinds = new Set(BACKDROP_TOWN.map((b) => b.kind))
    for (const k of Object.keys(KIND_FLOORS)) expect(kinds.has(k as BackdropBuilding['kind']), k).toBe(true)
    for (const b of BACKDROP_TOWN) {
      const [lo, hi] = KIND_FLOORS[b.kind]
      expect(b.floors, `${b.kind} ${b.id}`).toBeGreaterThanOrEqual(lo)
      expect(b.floors, `${b.kind} ${b.id}`).toBeLessThanOrEqual(hi)
    }
    const heights = BACKDROP_TOWN.map((b) => b.height)
    console.log(`  heights ${Math.min(...heights).toFixed(1)} .. ${Math.max(...heights).toFixed(1)} m`)
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(2 * BACKDROP_STOREY)
    expect(Math.max(...heights)).toBeLessThanOrEqual(30 * BACKDROP_STOREY + 1)
    // Marine Drive: towers of 15+ floors across the water, more than a handful.
    expect(far.filter((b) => b.floors >= 15).length).toBeGreaterThanOrEqual(10)
  })

  it('fills the bare corners and strips outside both fences', () => {
    const zones = new Set(near.map((b) => b.zone))
    expect([...zones].sort()).toEqual(['partySideNorth', 'partySideWest', 'treeSideWest'])
    // Tree Side's two corners: a building within 20 m of each end of its fence.
    const posts = FENCE.treeSide.posts
    const ends = [posts[0], posts[posts.length - 1]]
    for (const e of ends) {
      const nearest = Math.min(...near.map((b) => Math.hypot(b.x - e.x, b.z - e.z)))
      expect(nearest, `corner at (${e.x.toFixed(0)}, ${e.z.toFixed(0)})`).toBeLessThan(20)
    }
    // The south-west one has only the sea behind it (the owner's screenshot of
    // the bare corner), so what hides it must be tall, not a pair of houses.
    const sw = posts.reduce((a, p) => (p.z - p.x > a.z - a.x ? p : a))
    const tall = near.filter((b) => b.floors >= 10 && Math.hypot(b.x - sw.x, b.z - sw.z) < 35)
    expect(tall.length, `towers at (${sw.x.toFixed(0)}, ${sw.z.toFixed(0)})`).toBeGreaterThanOrEqual(2)
  })

  it('stands the near town on dry land outside both fences, clear of the posts', () => {
    const allPosts = Object.values(FENCE).flatMap((l) => l.posts)
    for (const b of near) {
      for (const [x, z] of footprint(b, b.kind === 'heritage' ? 0.45 : 0)) {
        const at = `${b.zone} ${b.kind} ${b.id} at (${x.toFixed(1)}, ${z.toFixed(1)})`
        expect(onLand(x, z), `${at} off the land`).toBe(true)
        expect(inWater(x, z), `${at} in the water`).toBe(false)
        expect(fencedLandAt(x, z), `${at} inside a fence`).toBeNull()
      }
      for (const p of allPosts) {
        for (const [x, z] of footprint(b)) expect(Math.hypot(p.x - x, p.z - z), `${b.id} on a post`).toBeGreaterThan(1.5)
      }
    }
  })

  it('stands every far building and palm on the backdrop land, in a city zone, above the water', () => {
    for (const b of far) {
      for (const [x, z] of footprint(b, 0, 2)) {
        const at = `${b.zone} ${b.kind} ${b.id} at (${x.toFixed(0)}, ${z.toFixed(0)})`
        expect(inBackdropLand(x, z), `${at} off the far land`).toBe(true)
        expect(inCityZone(x, z), `${at} outside the city zones`).not.toBeNull()
        expect(inBackdropKeepOut(x, z), `${at} in a keep-out`).toBe(false)
        expect(onLand(x, z) || inWater(x, z), `${at} on the festival or its water`).toBe(false)
        expect(backdropGroundY(x, z), `${at} ground below the tide`).toBeGreaterThanOrEqual(DRY_GROUND_Y)
      }
      // Its walls start at or under the ground: nothing floats.
      expect(b.y).toBeLessThanOrEqual(Math.min(...footprint(b, 0, 2).map(([x, z]) => backdropGroundY(x, z))))
    }
    for (const p of BACKDROP_PALMS) {
      if (p.near) {
        expect(onLand(p.x, p.z) && !inWater(p.x, p.z) && fencedLandAt(p.x, p.z) === null).toBe(true)
      } else {
        expect(inBackdropLand(p.x, p.z), `palm (${p.x.toFixed(0)}, ${p.z.toFixed(0)})`).toBe(true)
        expect(backdropGroundY(p.x, p.z)).toBeGreaterThanOrEqual(DRY_GROUND_Y)
      }
    }
  })

  it('does not overlap itself', () => {
    for (let i = 0; i < BACKDROP_TOWN.length; i += 1) {
      for (let j = i + 1; j < BACKDROP_TOWN.length; j += 1) {
        const a = BACKDROP_TOWN[i]
        const b = BACKDROP_TOWN[j]
        if (Math.hypot(a.x - b.x, a.z - b.z) > 60) continue
        expect(overlap(a, b), `buildings ${i} and ${j}`).toBe(false)
      }
    }
  })

  it('keeps off every other festival solid, and festivalSolids carries a box for each near building', () => {
    const ours = backdropTownSolids()
    expect(ours.length).toBe(near.length)
    const key = (s: Solid) => JSON.stringify(s)
    const ourKeys = new Set(ours.map(key))
    const all = buildFestivalSolids()
    const allKeys = new Set(all.map(key))
    for (const s of ours) expect(allKeys.has(key(s))).toBe(true)
    const others = all.filter((s) => !ourKeys.has(key(s)) && s.tag !== 'shore')
    for (const b of near) {
      const pts = footprint(b, 0.5, 6)
      for (const s of others) {
        const hit = pts.some(([x, z]) => solidDistance(s, x, z) < 0)
        expect(hit, `${b.zone} ${b.kind} ${b.id} over a ${s.tag}`).toBe(false)
      }
    }
  })

  it('leaves the opening shot\'s subjects uncovered: no building between the camera and any of them', () => {
    const DJ: [number, number] = [RIG_ORIGIN[0] - RAIN_TREE_CENTRE[0] + TREE[0], RIG_ORIGIN[1] - RAIN_TREE_CENTRE[1] + TREE[1]]
    const subjects: [string, number, number, number][] = [
      ['rain tree', RAIN_TREE[0], 12, RAIN_TREE[1]],
      ['Christmas tree', TREE[0], 12, TREE[1]],
      ['Rainbow Bridge', BRIDGE[0], 8, BRIDGE[1]],
      ['Pappanji, feet', ISLAND_CENTRE[0], 0, ISLAND_CENTRE[1]],
      ['Pappanji, hat', ISLAND_CENTRE[0], 30, ISLAND_CENTRE[1]],
      ['main stage', STAGE_WORLD[0], 15, STAGE_WORLD[1]],
      ['giant wheel', GIANT_WHEEL_PLOT.x, 30, GIANT_WHEEL_PLOT.z],
      ['DJ stage', DJ[0], 15, DJ[1]],
      ['Santa sleigh', SANTA_DISPLAY.x, 2, SANTA_DISPLAY.z],
      ['I ❤ KOCHI sign', KOCHI_SIGN.x, 2, KOCHI_SIGN.z],
    ]
    const [cx, cy, cz] = OPENING_CAMERA_POSITION
    // Slab test of the camera->subject segment against each building's box,
    // in its own frame, crown and mast allowance included.
    const blocks = (b: BackdropBuilding, x: number, y: number, z: number) => {
      const c = Math.cos(b.yaw)
      const s = Math.sin(b.yaw)
      const toLocal = (px: number, pz: number) => {
        const dx = px - b.x
        const dz = pz - b.z
        return [dx * c - dz * s, dx * s + dz * c]
      }
      const [ax, az] = toLocal(cx, cz)
      const [bx, bz] = toLocal(x, z)
      const lo = [-b.w / 2 - 1, b.y, -b.d / 2 - 1]
      const hi = [b.w / 2 + 1, b.y + b.height + 14, b.d / 2 + 1]
      const p0 = [ax, cy, az]
      const d = [bx - ax, y - cy, bz - az]
      let t0 = 0
      let t1 = 1
      for (let k = 0; k < 3; k += 1) {
        if (Math.abs(d[k]) < 1e-9) {
          if (p0[k] < lo[k] || p0[k] > hi[k]) return false
          continue
        }
        let ta = (lo[k] - p0[k]) / d[k]
        let tb = (hi[k] - p0[k]) / d[k]
        if (ta > tb) [ta, tb] = [tb, ta]
        t0 = Math.max(t0, ta)
        t1 = Math.min(t1, tb)
        if (t0 > t1) return false
      }
      return true
    }
    for (const [name, x, y, z] of subjects) {
      for (const b of BACKDROP_TOWN) expect(blocks(b, x, y, z), `${b.zone} ${b.kind} ${b.id} covers the ${name}`).toBe(false)
    }
    // And the skyline is IN the shot: some far towers show above the festival.
    const cam = new PerspectiveCamera(OPENING_CAMERA_FOV, 16 / 9, 0.1, 700)
    cam.position.set(...OPENING_CAMERA_POSITION)
    cam.lookAt(...OPENING_CAMERA_TARGET)
    cam.updateMatrixWorld()
    cam.updateProjectionMatrix()
    const seen = far.filter((b) => {
      const v = new Vector3(b.x, b.y + b.height, b.z).project(cam)
      return v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1
    })
    console.log(`  ${seen.length} far tower tops inside the 16:9 opening frame`)
    expect(seen.length).toBeGreaterThanOrEqual(10)
  })
})

describe('the skyline: what it costs', () => {
  it('draws in at most 3 calls: one material, no geometry groups', () => {
    const town = createBackdropTown()
    expect(town.meshes.length).toBeGreaterThanOrEqual(1)
    expect(town.meshes.length).toBeLessThanOrEqual(3)
    const materials = new Set(town.meshes.map((m) => m.material))
    expect(materials.size).toBe(1)
    for (const m of town.meshes) {
      expect(Array.isArray(m.material)).toBe(false)
      expect(m.geometry.groups.length).toBeLessThanOrEqual(1)
    }
    town.dispose()
  })

  it('stays inside its triangle budget (reported)', () => {
    const g = buildSkylineGeometry()
    const nearTris = g.near.index!.count / 3
    const farTris = g.far.index!.count / 3
    console.log(`  triangles: ${g.triangles} (near ${nearTris}, far ${farTris}); ${BACKDROP_TOWN.length} buildings, ${(g.triangles / BACKDROP_TOWN.length).toFixed(0)} avg incl. palms`)
    expect(g.triangles).toBe(nearTris + farTris)
    expect(g.triangles).toBeLessThan(40_000)
  })

  it('builds in well under 100 ms (plan + buffers + atlas), measured against a reference loop', () => {
    /*
     * This box runs at 100% CPU with other agents and a dev server, and even a
     * thread's own CPU time swings tenfold with it (a one-line lerp measured
     * at 4 us a call). So every number is taken as THIS THREAD's CPU time
     * (`process.threadCpuUsage`), averaged over 8 builds (the Windows tick is
     * 15.6 ms), best of 3, and also read against a fixed reference loop timed
     * the same way: 2M square roots, about 6 ms on an idle laptop core. The
     * budget is checked on that normalised figure; the raw ones are printed.
     */
    const proc = process as unknown as { threadCpuUsage?: (prev?: { user: number; system: number }) => { user: number; system: number } }
    const usage = proc.threadCpuUsage ? proc.threadCpuUsage.bind(process) : process.cpuUsage.bind(process)
    const N = 8
    const IDLE_REF_MS = 6
    const cpu = (f: () => unknown) => {
      const c = usage()
      for (let i = 0; i < N; i += 1) f()
      const d = usage(c)
      return (d.user + d.system) / 1000 / N
    }
    const refLoop = () => {
      let acc = 0
      for (let k = 0; k < 2_000_000; k += 1) acc += Math.sqrt(k)
      return acc
    }
    buildSkylinePlan()
    buildSkylineGeometry()
    let best = { total: Infinity, plan: 0, geom: 0, atlas: 0, ref: 0 }
    for (let i = 0; i < 3; i += 1) {
      const r0 = cpu(refLoop)
      const plan = cpu(() => buildSkylinePlan())
      const geom = cpu(() => buildSkylineGeometry())
      const atlas = cpu(() => buildSkylineAtlas())
      const ref = Math.max(IDLE_REF_MS, (r0 + cpu(refLoop)) / 2)
      const k = IDLE_REF_MS / ref
      if ((plan + geom + atlas) * k < best.total) best = { total: (plan + geom + atlas) * k, plan, geom, atlas, ref }
    }
    const k = IDLE_REF_MS / best.ref
    console.log(
      `  thread CPU per build: plan ${best.plan.toFixed(1)} ms, geometry ${best.geom.toFixed(1)} ms, atlas ${best.atlas.toFixed(2)} ms; reference loop ${best.ref.toFixed(1)} ms\n` +
        `  normalised to an idle core: plan ${(best.plan * k).toFixed(1)} ms, geometry ${(best.geom * k).toFixed(1)} ms, atlas ${(best.atlas * k).toFixed(2)} ms`,
    )
    expect(best.total).toBeLessThan(100)
  })

  it('uses a small atlas', () => {
    expect(ATLAS_W * ATLAS_H).toBeLessThanOrEqual(128 * 64)
    expect(buildSkylineAtlas().length).toBe(ATLAS_W * ATLAS_H * 4)
  })

  it('compiles one warmed program: a fixed cache key, every shader hook found, night is a uniform', () => {
    const sky = createSkylineMaterial()
    expect(sky.material.customProgramCacheKey()).toBe(SKYLINE_PROGRAM_KEY)
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: ShaderLib.standard.vertexShader,
      fragmentShader: ShaderLib.standard.fragmentShader,
    }
    sky.material.onBeforeCompile(shader as never, undefined as never)
    expect(shader.vertexShader).toContain('vCell = aCell')
    expect(shader.fragmentShader).toContain('textureGrad(uAtlas')
    expect(shader.fragmentShader).toContain('totalEmissiveRadiance += gSkyGlow')
    expect(shader.uniforms.uNight).toBeDefined()
    expect(shader.uniforms.uAtlas).toBeDefined()
    // Day to night and back never touches the program.
    const version = sky.material.version
    sky.setNight(1)
    sky.setNight(0.4)
    expect(sky.material.version).toBe(version)
    expect(shader.uniforms.uNight.value).toBe(0.4)
    sky.material.dispose()
    sky.atlas.dispose()
  })

  it('is deterministic', () => {
    const a = buildSkylineGeometry()
    const b = buildSkylineGeometry()
    expect(Array.from(a.far.getAttribute('position').array)).toEqual(Array.from(b.far.getAttribute('position').array))
    expect(JSON.stringify(buildSkylinePlan())).toBe(JSON.stringify(buildSkylinePlan()))
  })

  it('names no real hotel or brand anywhere in the plan', () => {
    const text = JSON.stringify(BACKDROP_TOWN).toLowerCase()
    for (const name of ['taj', 'crowne', 'plaza', 'marriott', 'hilton', 'hyatt', 'radisson', 'lulu', 'grand']) {
      expect(text.includes(name), name).toBe(false)
    }
  })

  it('outlines stay round the walls', () => {
    for (const b of BACKDROP_TOWN) {
      const o = backdropOutline(b)
      expect(o.maxX - o.minX).toBeGreaterThanOrEqual(Math.min(b.w, b.d) - 1e-6)
    }
  })
})
