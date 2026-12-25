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

describe('open-water sea swell', () => {
  it('stays within its bound and is crested (tall peaks, shallow troughs)', async () => {
    const { MAX_SEA_HEIGHT, seaHeightAt } = await import('../../src/world/marine/water/waterSurface')
    let hi = -Infinity
    let lo = Infinity
    for (let i = 0; i < 4000; i++) {
      const h = seaHeightAt(i * 1.37 - 300, i * -0.91 + 200, i * 0.173)
      hi = Math.max(hi, h)
      lo = Math.min(lo, h)
    }
    expect(hi).toBeLessThanOrEqual(MAX_SEA_HEIGHT + 1e-9)
    expect(hi).toBeGreaterThan(0.25)
    expect(-lo).toBeLessThan(hi)
    // 0.3-0.4 m crests: sea, but never over the 0.85 m pontoon freeboard
    // even with the lagoon swell on top.
    expect(MAX_SEA_HEIGHT + MAX_WAVE_HEIGHT).toBeLessThan(0.85)
  })

  it('is zero by the bank and in the canal, full on open water', async () => {
    const { seaExposure, SEA_FROM, SEA_FULL } = await import('../../src/world/marine/water/waterSurface')
    expect(seaExposure(0)).toBe(0)
    expect(seaExposure(SEA_FROM)).toBe(0)
    expect(seaExposure(SEA_FULL)).toBe(1)
    expect(seaExposure(Number.POSITIVE_INFINITY)).toBe(1)
  })

  it('floats hulls on the same sea the mesh draws', async () => {
    const datum = await import('../../src/world/marine/water/datum')
    const surface = await import('../../src/world/marine/water/waterSurface')
    datum.clearWaterDatum()
    // No sea published: the surface is the plain lagoon, as before.
    expect(datum.seaSwellAt(10, 10, 3)).toBe(0)
    datum.publishWaterDatum({ level: -2.4, amplitude: 1, timeOffset: 0, shoreDamp: 2.6, shape: [], sea: 1 })
    // No banks -> open water everywhere: surface = level + lagoon + sea.
    const t = 7.25
    const want = -2.4 + surface.waterHeightAt(30, -12, t) + surface.seaHeightAt(30, -12, t)
    expect(datum.surfaceHeightAt(30, -12, t)).toBeCloseTo(want, 12)
    expect(datum.seaSwellAt(30, -12, t)).toBeCloseTo(surface.seaHeightAt(30, -12, t), 12)
    datum.clearWaterDatum()
  })

  it('is in the shader as a uniform, not a recompile', () => {
    const m = createWaterMaterial({ reflectorCapacity: 8 })
    expect(m.uniforms.uSea.value).toBe(1)
    expect(m.vertexShader).toContain('canarySeaHeight(')
    expect(m.fragmentShader).toContain('canarySea(')
  })
})

describe('canal, bay and pontoons', () => {
  it('keeps a small sea running in the canal and calms it at the pontoons', async () => {
    const datum = await import('../../src/world/marine/water/datum')
    const surface = await import('../../src/world/marine/water/waterSurface')
    const calm = await import('../../src/world/marine/water/calm')
    // Inner water: 0.08-0.15 m crests.
    const inner = surface.MAX_SEA_HEIGHT * surface.SEA_INNER
    expect(inner).toBeGreaterThan(0.08)
    expect(inner).toBeLessThan(0.15)
    // Flat at each pontoon, free water well away.
    for (const z of calm.CALM_ZONES) {
      expect(calm.calmFactor(z.x, z.z)).toBe(0)
      expect(calm.calmFactor(z.x + z.r + z.fade + 1, z.z)).toBeGreaterThan(0.5)
    }
    // CPU float height includes the same calm: zero sea at a pontoon.
    datum.publishWaterDatum({ level: -2.4, amplitude: 1, timeOffset: 0, shoreDamp: 2.6, shape: [], sea: 1 })
    const z0 = calm.CALM_ZONES[0]
    expect(datum.seaSwellAt(z0.x, z0.z, 3.3)).toBe(0)
    datum.clearWaterDatum()
  })

  it('bakes the calm zones into the vertex shader', () => {
    const m = createWaterMaterial({ reflectorCapacity: 0 })
    expect(m.vertexShader).toContain('canaryCalm(worldPos.xz)')
    expect(m.fragmentShader).toContain('fwidth(')
  })
})

describe('see-through window over the fish pen', () => {
  it('opaque water discards inside the window; the patch variant is translucent', () => {
    const opaque = createWaterMaterial({ reflectorCapacity: 8 })
    expect(opaque.transparent).toBe(false)
    expect(opaque.fragmentShader).toContain('discard')
    expect(opaque.uniforms.uWindow.value).toBeInstanceOf(Vector3)
    const patch = createWaterMaterial({ reflectorCapacity: 8, seeThrough: 0.42 })
    expect(patch.transparent).toBe(true)
    expect(patch.fragmentShader).not.toContain('discard')
    expect(patch.fragmentShader).toContain('float alpha')
  })

  it('wraps every point of the fish pen fence, with a margin', async () => {
    const { WATER_WINDOW, WINDOW_MARGIN } = await import('../../src/world/marine/water/window')
    const { FISH_PEN_WINDOW } = await import('../../src/world/marine/fishpen/fishPenPlan')
    expect(FISH_PEN_WINDOW.points.length).toBeGreaterThan(2)
    for (const [x, z] of FISH_PEN_WINDOW.points) {
      expect(Math.hypot(x - WATER_WINDOW.x, z - WATER_WINDOW.z)).toBeLessThanOrEqual(
        WATER_WINDOW.r - WINDOW_MARGIN + 1e-9,
      )
    }
  })

  it('falls back to the bay round the island on a bad shape', async () => {
    const { windowAround, FALLBACK_WINDOW } = await import('../../src/world/marine/water/window')
    const { ISLAND_CENTRE } = await import('../../src/world/marine/composition')
    expect(windowAround([])).toBeNull()
    expect(FALLBACK_WINDOW.x).toBe(ISLAND_CENTRE[0])
    expect(FALLBACK_WINDOW.z).toBe(ISLAND_CENTRE[1])
    expect(FALLBACK_WINDOW.r).toBe(16)
  })
})

describe('the see-through window stays out of the canal', () => {
  it('clips the window and every patch vertex at the bay mouth', async () => {
    const { WATER_WINDOW, windowPatch, WINDOW_OVERLAP } = await import('../../src/world/marine/water/window')
    const { CHANNEL_NORTH_BANK_Z } = await import('../../src/world/marine/composition')
    // The discard region is circle AND z < maxZ: never into the canal.
    expect(WATER_WINDOW.maxZ).toBeLessThanOrEqual(CHANNEL_NORTH_BANK_Z + 1e-9)
    const patch = windowPatch(WATER_WINDOW, () => 50)
    for (let i = 0; i < patch.positions.length; i += 3) {
      expect(patch.positions[i + 2]).toBeLessThanOrEqual(CHANNEL_NORTH_BANK_Z + WINDOW_OVERLAP + 1e-6)
    }
    // And the opaque water knows the same line.
    const m = createWaterMaterial({ reflectorCapacity: 0 })
    expect(m.uniforms.uWindowMaxZ).toBeDefined()
    expect(m.fragmentShader).toContain('vWorldPos.z < uWindowMaxZ')
  })
})
