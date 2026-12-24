import { describe, expect, it } from 'vitest'
import { Color, DataTexture, LinearMipmapLinearFilter, RepeatWrapping, Vector3 } from 'three'
import {
  CHOP_FAR,
  CHOP_LAYERS,
  CHOP_NEAR,
  CHOP_SIZE,
  MAX_CHOP_SLOPE,
  RIPPLE_FAR,
  buildChopField,
  chopFade,
  chopGlsl,
  chopTexture,
  rippleFade,
} from '../../src/world/marine/water/chop'
import {
  MAX_WAVE_HEIGHT,
  createWaterMaterial,
  waterHeightAt,
} from '../../src/world/marine/water/waterSurface'

describe('wind chop field', () => {
  const field = buildChopField()

  it('is a full RGBA8 tile', () => {
    expect(field.size).toBe(CHOP_SIZE)
    expect(field.data.length).toBe(CHOP_SIZE * CHOP_SIZE * 4)
    expect(field.slopeScale).toBeGreaterThan(0)
  })

  it('is deterministic for a seed', () => {
    const again = buildChopField()
    expect(Buffer.from(again.data).equals(Buffer.from(field.data))).toBe(true)
    const other = buildChopField(CHOP_SIZE, undefined, 1234)
    expect(Buffer.from(other.data).equals(Buffer.from(field.data))).toBe(false)
  })

  it('uses the full slope range and averages to flat', () => {
    let minR = 255
    let maxR = 0
    let sumR = 0
    let sumG = 0
    const texels = CHOP_SIZE * CHOP_SIZE
    for (let t = 0; t < texels; t++) {
      const r = field.data[t * 4]
      minR = Math.min(minR, r)
      maxR = Math.max(maxR, r)
      sumR += r
      sumG += field.data[t * 4 + 1]
      expect(field.data[t * 4 + 3]).toBe(255)
    }
    // Normalised to its own peak, so the 8 bits are not wasted.
    expect(maxR - minR).toBeGreaterThan(200)
    // A sum of whole-cycle sines has zero mean slope: the tile is level overall,
    // so mip levels fade towards flat water, not towards a tilt.
    expect(Math.abs(sumR / texels - 127.5)).toBeLessThan(2)
    expect(Math.abs(sumG / texels - 127.5)).toBeLessThan(2)
  })

  it('wraps without a seam', () => {
    // The step across the wrap is no bigger than steps inside the tile.
    const at = (u: number, v: number) => field.data[(v * CHOP_SIZE + u) * 4 + 2]
    let worstInside = 0
    let worstWrap = 0
    for (let v = 0; v < CHOP_SIZE; v++) {
      for (let u = 0; u < CHOP_SIZE - 1; u++) worstInside = Math.max(worstInside, Math.abs(at(u + 1, v) - at(u, v)))
      worstWrap = Math.max(worstWrap, Math.abs(at(0, v) - at(CHOP_SIZE - 1, v)))
    }
    expect(worstWrap).toBeLessThanOrEqual(worstInside + 1)
  })

  it('builds fast enough not to be felt at load', () => {
    const start = performance.now()
    buildChopField(CHOP_SIZE, undefined, 99)
    // Generous for a loaded CI box; it is a few ms on a desktop.
    expect(performance.now() - start).toBeLessThan(120)
  })
})

describe('chop distance fade', () => {
  it('is full near the eye and gone past the far distance', () => {
    expect(chopFade(0)).toBe(1)
    expect(chopFade(CHOP_NEAR)).toBe(1)
    expect(chopFade(CHOP_FAR)).toBe(0)
    expect(chopFade(CHOP_FAR * 4)).toBe(0)
    expect(rippleFade(RIPPLE_FAR + 1)).toBe(0)
    expect(rippleFade(0)).toBe(1)
  })

  it('never rises with distance', () => {
    let last = 1
    for (let d = 0; d <= CHOP_FAR + 10; d += 0.5) {
      const v = chopFade(d)
      expect(v).toBeLessThanOrEqual(last + 1e-12)
      expect(v).toBeGreaterThanOrEqual(0)
      last = v
    }
  })

  it('keeps every face gentle -- chop, not surf', () => {
    // 0.35 is about 19 degrees.
    expect(MAX_CHOP_SLOPE).toBeLessThan(0.35)
    expect(MAX_CHOP_SLOPE).toBeCloseTo(
      CHOP_LAYERS.reduce((s, l) => s + l.strength, 0),
      12,
    )
  })

  it('prints the tested constants into the shader', () => {
    const glsl = chopGlsl()
    expect(glsl).toContain(CHOP_NEAR.toFixed(6))
    expect(glsl).toContain(CHOP_FAR.toFixed(6))
    for (const l of CHOP_LAYERS) expect(glsl).toContain(l.strength.toFixed(6))
    // Three samples, no more.
    expect(glsl.match(/texture2D\(/g)?.length).toBe(3)
  })
})

describe('wave height is untouched by the chop', () => {
  it('stays within the swell bound -- the chop is shading only', () => {
    for (let i = 0; i < 2000; i++) {
      const h = waterHeightAt(i * 3.7 - 400, i * -2.3 + 150, i * 0.41)
      expect(Math.abs(h)).toBeLessThanOrEqual(MAX_WAVE_HEIGHT + 1e-9)
    }
    // A few centimetres, so hulls, piles and pontoons never visibly intersect.
    expect(MAX_WAVE_HEIGHT).toBeLessThan(0.25)
  })
})

describe('water material with chop', () => {
  it('shares one mipmapped, repeating chop texture', () => {
    const a = createWaterMaterial({ reflectorCapacity: 8 })
    const b = createWaterMaterial({ reflectorCapacity: 24 })
    const tex = a.uniforms.uChopTex.value as DataTexture
    expect(tex).toBe(chopTexture())
    // Not cloned by UniformsUtils.merge: one upload for the session.
    expect(b.uniforms.uChopTex.value).toBe(tex)
    expect(tex.wrapS).toBe(RepeatWrapping)
    expect(tex.wrapT).toBe(RepeatWrapping)
    expect(tex.minFilter).toBe(LinearMipmapLinearFilter)
    expect(tex.generateMipmaps).toBe(true)
  })

  it('declares every new uniform the shader reads', () => {
    const m = createWaterMaterial({ reflectorCapacity: 8 })
    for (const name of ['uSunDir', 'uSunColor', 'uHorizonColor', 'uSparkle', 'uChopTex', 'uChop']) {
      expect(m.uniforms[name], name).toBeDefined()
      expect(m.fragmentShader).toContain(name)
    }
    expect(m.uniforms.uSunDir.value).toBeInstanceOf(Vector3)
    expect(m.uniforms.uSunColor.value).toBeInstanceOf(Color)
    expect(m.fragmentShader).toContain('canaryChop(')
  })

  it('compiles the chop out entirely when switched off', () => {
    const m = createWaterMaterial({ reflectorCapacity: 8, chop: false })
    expect(m.uniforms.uChopTex).toBeUndefined()
    expect(m.fragmentShader).not.toContain('texture2D')
    expect(m.fragmentShader).not.toContain('canaryChop(')
    // Light uniforms stay, so Backwaters' frame loop writes the same set either way.
    expect(m.uniforms.uSunDir).toBeDefined()
  })

  it('updates by uniform value only -- the program text never depends on time or light', () => {
    const m = createWaterMaterial({ reflectorCapacity: 8 })
    const before = m.fragmentShader + m.vertexShader
    const keys = Object.keys(m.uniforms).sort().join(',')
    m.uniforms.uTime.value = 1234.5
    ;(m.uniforms.uSunDir.value as Vector3).set(0, 1, 0)
    ;(m.uniforms.uSunColor.value as Color).setRGB(1, 0.5, 0.2)
    ;(m.uniforms.uHorizonColor.value as Color).setRGB(0.8, 0.6, 0.4)
    expect(m.fragmentShader + m.vertexShader).toBe(before)
    expect(Object.keys(m.uniforms).sort().join(',')).toBe(keys)
    expect(m.version).toBe(0)
  })
})
