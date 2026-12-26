import { describe, expect, it } from 'vitest'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  Points,
  Scene,
  type Object3D,
  type WebGLRenderer,
} from 'three'
import {
  CHASE_HZ,
  CROSSFADE_S,
  CYCLE_S,
  FLICKER_COLORS,
  FLICKER_COLOR_HZ,
  FLICKER_S,
  FLICKER_TWINKLE_HZ,
  ICE,
  ICE_CYCLE_GLSL,
  ICE_HOLD_S,
  LIGHTS_DAY_LEVEL,
  SHARED_TIME_WRAP_S,
  TREE_LIGHT_DRAW_CALLS,
  TREE_LIGHT_POINT_BUDGET,
  createTreeLightMaterial,
  cycleTime,
  flickerWeight,
  secondsToFlicker,
  sharedTime,
  treeLightVertexShader,
  treePhase,
  updateTreeLights,
} from '../../src/world/raintree/iceLights'
import { buildLights } from '../../src/world/raintree/lights'
import { TREE_SEED } from '../../src/world/raintree/foliage'
import { createRng } from '../../src/world/layout'
import { MAX_FLASHES_PER_SECOND, MAX_FLICKER_HZ } from '../../src/world/flashSafety'
import { ShaderWarmup } from '../../src/world/grade/shaderWarmup'

/**
 * The 2026 ice-blue rain tree: 30 s ice blue, 5 s multicolour flicker, 0.4 s
 * cross-fades, on the shared server clock, in one Points draw.
 */

describe('ice tree: the cycle', () => {
  it('is 30 s of ice blue then 5 s of flicker, 35 s round', () => {
    expect(ICE_HOLD_S).toBe(30)
    expect(FLICKER_S).toBe(5)
    expect(CYCLE_S).toBe(35)
    expect(CROSSFADE_S).toBe(0.4)
  })

  it('is pure ice blue from 0 s right up to 30 s', () => {
    expect(flickerWeight(0)).toBe(0)
    expect(flickerWeight(15)).toBe(0)
    expect(flickerWeight(29.999)).toBe(0)
    expect(flickerWeight(30)).toBe(0)
    expect(treePhase(0)).toBe('ice')
    expect(treePhase(29.999)).toBe('ice')
  })

  it('cross-fades into the flicker over 0.4 s from 30 s', () => {
    expect(flickerWeight(30.2)).toBeCloseTo(0.5, 6)
    expect(flickerWeight(30.4)).toBe(1)
    expect(treePhase(30)).toBe('flicker')
    expect(flickerWeight(32.5)).toBe(1)
    expect(flickerWeight(34.6)).toBe(1)
  })

  it('cross-fades back to ice blue by 35 s, which is 0 s of the next cycle', () => {
    expect(flickerWeight(34.8)).toBeCloseTo(0.5, 6)
    expect(flickerWeight(35)).toBe(0)
    expect(flickerWeight(35)).toBe(flickerWeight(0))
    expect(treePhase(34.999)).toBe('flicker')
    expect(treePhase(35)).toBe('ice')
    expect(flickerWeight(70 + 31)).toBe(flickerWeight(31))
  })

  it('never jumps: continuous across every boundary and the wrap', () => {
    const step = 0.001
    // smoothstep's steepest slope is 1.5 / width.
    const allowed = (1.5 / CROSSFADE_S) * step * 1.01
    let worst = 0
    for (let t = -1; t <= 2 * CYCLE_S + 1; t += step) {
      worst = Math.max(worst, Math.abs(flickerWeight(t + step) - flickerWeight(t)))
    }
    expect(worst).toBeLessThanOrEqual(allowed)
    expect(Math.abs(flickerWeight(CYCLE_S - 1e-6) - flickerWeight(0))).toBeLessThan(1e-6)
  })

  it('runs on server time, the same for every visitor', () => {
    const base = 1_798_000_000_000 // a December 2026 epoch ms
    const start = base - (base % (CYCLE_S * 1000))
    expect(cycleTime(start)).toBe(0)
    expect(cycleTime(start + 30_000)).toBe(30)
    expect(cycleTime(start + 35_000)).toBe(0)
    expect(cycleTime(start + 12_345)).toBeCloseTo(12.345, 6)
    // The shared shader time wraps, but always on a whole cycle.
    expect(SHARED_TIME_WRAP_S % CYCLE_S).toBe(0)
    expect(sharedTime(SHARED_TIME_WRAP_S * 1000)).toBe(0)
    expect(sharedTime(-1000)).toBeCloseTo(SHARED_TIME_WRAP_S - 1, 6)
    expect(secondsToFlicker(0)).toBe(30)
    expect(secondsToFlicker(32)).toBe(33)
  })
})

describe('ice tree: the palettes', () => {
  it('flickers through yellow, red, dark blue, pink and green', () => {
    expect([...FLICKER_COLORS]).toEqual(['#ffd23a', '#ff3040', '#1f4dff', '#ff5fc8', '#3dff6e'])
  })

  it('is ice blue: a cyan-white, between #7fdcff and #bff0ff', () => {
    expect(ICE.deep).toBe('#7fdcff')
    expect(ICE.pale).toBe('#bff0ff')
    for (const hex of [ICE.deep, ICE.mid, ICE.pale, ICE.trunk]) {
      const hsl = { h: 0, s: 0, l: 0 }
      new Color(hex).getHSL(hsl)
      // Cyan to sky blue, never royal blue or teal.
      expect(hsl.h * 360).toBeGreaterThan(188)
      expect(hsl.h * 360).toBeLessThan(210)
      expect(hsl.s).toBeGreaterThan(0.9)
    }
    const deep = new Color(ICE.deep)
    const pale = new Color(ICE.pale)
    const mid = new Color(ICE.mid)
    for (const k of ['r', 'g', 'b'] as const) {
      expect(mid[k]).toBeGreaterThanOrEqual(deep[k])
      expect(mid[k]).toBeLessThanOrEqual(pale[k])
    }
  })

  it('puts exactly those colours and that cycle into the shader', () => {
    for (const hex of [...FLICKER_COLORS, ICE.deep, ICE.pale]) {
      const c = new Color(hex)
      expect(ICE_CYCLE_GLSL).toContain(`vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`)
    }
    expect(ICE_CYCLE_GLSL).toContain('const float CYCLE = 35.0;')
    expect(ICE_CYCLE_GLSL).toContain('const float ICE_HOLD = 30.0;')
    expect(ICE_CYCLE_GLSL).toContain('const float CROSSFADE = 0.4;')
    expect(treeLightVertexShader).toContain('mod(uTime, CYCLE)')
  })

  it('flickers per bulb, slower than the flash limit', () => {
    // A colour step is a flash for that bulb; a sine twinkle reverses twice.
    expect(FLICKER_COLOR_HZ).toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND)
    expect(FLICKER_TWINKLE_HZ).toBeLessThanOrEqual(MAX_FLICKER_HZ)
    expect(CHASE_HZ).toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND)
    // Every bulb steps at its own moment: the step is offset by its seed.
    expect(treeLightVertexShader).toMatch(/floor\(uTime \* rate \+ aSeed \* 17\.0\)/)
  })
})

describe('ice tree: driving it', () => {
  it('writes uniforms only, and keeps the lights on dimly by day', () => {
    const material = createTreeLightMaterial()
    const tint = new Color()
    const t0 = 1_798_000_000_000 - (1_798_000_000_000 % (CYCLE_S * 1000))

    const ice = updateTreeLights(material.uniforms, t0 + 10_000, 1, true, tint)
    expect(ice.phase).toBe('ice')
    expect(ice.flicker).toBe(0)
    expect(tint.getHexString()).toBe(new Color(ICE.mid).getHexString())
    const nightPulse = material.uniforms.uPulse.value

    const flicker = updateTreeLights(material.uniforms, t0 + 32_000, 1, true, tint)
    expect(flicker.phase).toBe('flicker')
    expect(flicker.flicker).toBe(1)
    expect(tint.getHexString()).not.toBe(new Color(ICE.mid).getHexString())

    updateTreeLights(material.uniforms, t0 + 10_000, 0, true)
    expect(material.uniforms.uPulse.value).toBeCloseTo(nightPulse * LIGHTS_DAY_LEVEL, 6)
    expect(material.uniforms.uPulse.value).toBeGreaterThan(0)

    updateTreeLights(material.uniforms, t0, 1, false)
    expect(material.uniforms.uMotion.value).toBe(0)
  })

  it('never touches the compiled program as the cycle runs', () => {
    const material = createTreeLightMaterial()
    const before = {
      version: material.version,
      vertex: material.vertexShader,
      fragment: material.fragmentShader,
      defines: JSON.stringify(material.defines),
      key: material.customProgramCacheKey(),
    }
    const t0 = 1_798_000_000_000
    for (let ms = 0; ms < 2 * CYCLE_S * 1000; ms += 100) {
      updateTreeLights(material.uniforms, t0 + ms, (ms / 1000) % 1, ms % 2000 < 1000, new Color())
    }
    expect(material.version).toBe(before.version)
    expect(material.vertexShader).toBe(before.vertex)
    expect(material.fragmentShader).toBe(before.fragment)
    expect(JSON.stringify(material.defines)).toBe(before.defines)
    expect(material.customProgramCacheKey()).toBe(before.key)
  })
})

describe('ice tree: budget and warm-up', () => {
  const rig = buildLights(createRng(TREE_SEED))

  function lightPoints() {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(rig.positions, 3))
    geometry.setAttribute('aTint', new BufferAttribute(rig.tints, 3))
    geometry.setAttribute('aSeed', new BufferAttribute(rig.seeds, 1))
    geometry.setAttribute('aSize', new BufferAttribute(rig.sizes, 1))
    geometry.setAttribute('aKind', new BufferAttribute(rig.kinds, 1))
    geometry.setAttribute('aSparkle', new BufferAttribute(rig.sparkles, 1))
    geometry.setAttribute('aBob', new BufferAttribute(rig.bobs, 1))
    return new Points(geometry, createTreeLightMaterial())
  }

  it('stays within the point budget', () => {
    expect(rig.counts.total).toBe(29457)
    expect(rig.counts.total).toBeGreaterThanOrEqual(15_000)
    expect(rig.counts.total).toBeLessThanOrEqual(TREE_LIGHT_POINT_BUDGET)
    // Every bulb, curtain, wrap and ball is in it.
    const { canopy, tail, trunk, green, ball } = rig.counts
    expect(canopy + tail + trunk + green + ball).toBe(rig.counts.total)
  })

  it('is one draw call: one Points, one material, every attribute the same length', () => {
    const points = lightPoints()
    let drawables = 0
    points.traverse((o) => {
      const d = o as Object3D & { isPoints?: boolean; isMesh?: boolean; isLine?: boolean }
      if (d.isPoints || d.isMesh || d.isLine) drawables++
    })
    expect(drawables).toBe(TREE_LIGHT_DRAW_CALLS)
    expect(Array.isArray(points.material)).toBe(false)
    const n = rig.counts.total
    for (const [name, attribute] of Object.entries(points.geometry.attributes)) {
      expect(attribute.count, name).toBe(n)
    }
    // Every attribute the shader declares is on the geometry.
    for (const [, name] of treeLightVertexShader.matchAll(/attribute \w+ (\w+);/g)) {
      expect(points.geometry.getAttribute(name), name).toBeDefined()
    }
  })

  it('is compiled in the shader warm-up with the rest of the world', () => {
    const program = { ready: false, isReady: () => program.ready, getUniforms: () => {}, getAttributes: () => {} }
    const renderer = { info: { programs: [program] }, shadowMap: { type: 1 } } as unknown as WebGLRenderer
    const warmup = new ShaderWarmup(renderer)
    const scene = new Scene()
    const points = lightPoints()
    scene.add(new Mesh(), points)
    const compiled: Object3D[] = []
    const seen: Object3D[] = []
    const compile = (root: Object3D) => {
      compiled.push(root)
      root.traverse((o) => seen.push(o))
    }
    // Nothing is drawn until the first batch — which includes the tree's
    // lights, mounted with the world — has compiled.
    expect(warmup.prepare(scene, compile, 0)).toBe(false)
    expect(seen).toContain(points)
    program.ready = true
    expect(warmup.prepare(scene, compile, 16)).toBe(true)
    // And the cycle running afterwards never asks for another compile.
    const version = points.material.version
    for (let ms = 0; ms < CYCLE_S * 1000; ms += 250) {
      updateTreeLights((points.material as ReturnType<typeof createTreeLightMaterial>).uniforms, ms, 1, true)
    }
    expect(points.material.version).toBe(version)
    expect(warmup.prepare(scene, compile, 32)).toBe(true)
    expect(compiled).toEqual([scene])
    warmup.release()
  })
})
