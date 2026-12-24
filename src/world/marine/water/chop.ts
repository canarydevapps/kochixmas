/**
 * Wind chop: the small waves you see when you stand at the sea wall, on the
 * jetty or on the bridge and look DOWN at the backwaters.
 *
 * The swell in `waterSurface.ts` is five long, slow sines. From an aerial frame
 * that is right; from 4 m above the water it is a glassy sheet with a gentle
 * tilt, because nothing on it is shorter than five metres. Real harbour water
 * in an evening breeze is covered in short, crossing, irregular chop -- 20 cm
 * to 2 m between crests -- and that is what catches the light.
 *
 * HOW IT IS MADE, cheaply:
 *
 *   * A 128 x 128 tileable SLOPE field is generated once on the CPU (a few
 *     milliseconds, then cached for the session): a seeded sum of ~30 sine
 *     waves whose wave vectors are whole numbers of cycles per tile, so it
 *     wraps seamlessly, spread around a prevailing wind with a falling
 *     spectrum. RG holds the slope, B the height (for crest tint and foam
 *     lace). No download.
 *   * The fragment shader samples it three times -- three tile sizes, rotated
 *     against each other and drifting in different directions -- so the
 *     pattern never visibly repeats and the interference keeps changing.
 *   * It is SHADING ONLY. No vertex moves, so `waterHeightAt` on the CPU stays
 *     the exact authority for boats, pontoons and piles.
 *   * It fades out with distance from the eye (`chopFade`). Mipmaps average
 *     slopes towards zero as the texture shrinks, which removes far shimmer by
 *     itself; the explicit fade makes sure distant water costs nothing to look
 *     at and keeps the calm, long-swell look the aerial frames were tuned on.
 *
 * Pure data and maths up top so it can be tested in Node; the three.js texture
 * is made lazily and shared by every water material.
 */

import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RGBAFormat,
  RepeatWrapping,
  UnsignedByteType,
} from 'three'

/** Texels per side. 128 x 128 x RGBA8 = 64 KB, plus mips. */
export const CHOP_SIZE = 128

/** Waves summed into the tile. */
export const CHOP_WAVES = 30

/**
 * The fade with distance from the eye, metres. Full chop inside NEAR, none
 * past FAR. 18 / 95 puts all of it on the water a visitor on the promenade,
 * jetty or bridge is looking down at, and none of it on the basin seen from
 * the air.
 */
export const CHOP_NEAR = 18
export const CHOP_FAR = 95

/**
 * The finest layer (centimetre ripple) has its own, much shorter fade: past
 * ~30 m it is below a pixel and would only crawl.
 */
export const RIPPLE_NEAR = 4
export const RIPPLE_FAR = 30

/**
 * The three layers: tile size in metres, rotation of the layer in radians,
 * drift in tiles per second, and slope strength. Incommensurate sizes and
 * angles so the repeat is never visible. Strengths sum to the steepest a face
 * can be -- about 0.32, i.e. 18 degrees -- which is wind chop, not surf.
 */
export const CHOP_LAYERS = [
  { tile: 7.3, angle: 0.0, drift: [0.021, 0.012], strength: 0.13 },
  { tile: 4.1, angle: 1.1, drift: [-0.016, 0.027], strength: 0.11 },
  { tile: 1.7, angle: 2.49, drift: [0.047, -0.031], strength: 0.08 },
] as const

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1)
  return t * t * (3 - 2 * t)
}

/** 1 near the eye, 0 past CHOP_FAR. Matches the shader exactly. */
export function chopFade(eyeDistance: number): number {
  return 1 - smooth(CHOP_NEAR, CHOP_FAR, eyeDistance)
}

/** 1 near the eye, 0 past RIPPLE_FAR. Matches the shader exactly. */
export function rippleFade(eyeDistance: number): number {
  return 1 - smooth(RIPPLE_NEAR, RIPPLE_FAR, eyeDistance)
}

/** Hard bound on the chop's slope magnitude per axis, after fading. */
export const MAX_CHOP_SLOPE = CHOP_LAYERS.reduce((sum, l) => sum + l.strength, 0)

export type ChopField = {
  size: number
  /** RGBA8: R,G = slope (127.5 = flat), B = height, A = 255. */
  data: Uint8Array
  /** Largest |slope| before normalising, per tile unit. Diagnostic. */
  slopeScale: number
}

/** Small seeded PRNG (mulberry32), so the field is the same every load. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Builds the tileable chop field. Every wave vector is a whole number of
 * cycles across the tile, so u = 0 and u = 1 are the same texel and the field
 * repeats without a seam.
 *
 * Separable: sin(a + b) = sin a cos b + cos a sin b, with a depending only on
 * the column and b only on the row, so the per-texel cost is a handful of
 * multiplies per wave and the whole tile is a few milliseconds.
 */
export function buildChopField(size = CHOP_SIZE, waves = CHOP_WAVES, seed = 0x6b0c41): ChopField {
  const rand = mulberry32(seed)
  const TAU = Math.PI * 2

  // Prevailing wind across the tile; the spread keeps it chop rather than
  // corduroy. Two waves in five come from a second, weaker direction -- the
  // backwash off the sea wall and the boat wakes that cross every harbour.
  const windA = 0.35
  const windB = windA + 2.2

  const m: number[] = []
  const n: number[] = []
  const amp: number[] = []
  const phase: number[] = []
  const seen = new Set<string>()
  let guard = waves * 50
  while (m.length < waves && guard-- > 0) {
    const cross = rand() < 0.4
    const theta = (cross ? windB : windA) + (rand() - 0.5) * (cross ? 1.2 : 1.9)
    // Cycles per tile, 2..13 -- so on the 7.3 m layer crests 0.56 m to 3.6 m.
    const k = 2 + Math.pow(rand(), 1.3) * 11
    const mi = Math.round(Math.cos(theta) * k)
    const ni = Math.round(Math.sin(theta) * k)
    if (mi === 0 && ni === 0) continue
    const key = `${mi},${ni}`
    if (seen.has(key)) continue
    seen.add(key)
    const kl = Math.hypot(mi, ni)
    m.push(mi)
    n.push(ni)
    // Falling spectrum: long chop is taller, short chop steeper per height.
    amp.push(Math.pow(kl, -1.45) * (cross ? 0.55 : 1) * (0.7 + 0.6 * rand()))
    phase.push(rand() * TAU)
  }
  const count = m.length

  // Per-wave row and column tables.
  const sa = new Float64Array(count * size)
  const ca = new Float64Array(count * size)
  const sb = new Float64Array(count * size)
  const cb = new Float64Array(count * size)
  for (let w = 0; w < count; w++) {
    for (let i = 0; i < size; i++) {
      const s = i / size
      const a = TAU * m[w] * s + phase[w]
      const b = TAU * n[w] * s
      sa[w * size + i] = Math.sin(a)
      ca[w * size + i] = Math.cos(a)
      sb[w * size + i] = Math.sin(b)
      cb[w * size + i] = Math.cos(b)
    }
  }

  const texels = size * size
  const hx = new Float32Array(texels)
  const sx = new Float32Array(texels)
  const sz = new Float32Array(texels)
  let maxSlope = 1e-9
  let minH = Infinity
  let maxH = -Infinity
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      let h = 0
      let du = 0
      let dv = 0
      for (let w = 0; w < count; w++) {
        const iu = w * size + u
        const iv = w * size + v
        const sn = sa[iu] * cb[iv] + ca[iu] * sb[iv]
        const cs = ca[iu] * cb[iv] - sa[iu] * sb[iv]
        const a = amp[w]
        h += a * sn
        const c = a * TAU * cs
        du += c * m[w]
        dv += c * n[w]
      }
      const t = v * size + u
      hx[t] = h
      sx[t] = du
      sz[t] = dv
      const s = Math.max(Math.abs(du), Math.abs(dv))
      if (s > maxSlope) maxSlope = s
      if (h < minH) minH = h
      if (h > maxH) maxH = h
    }
  }

  const data = new Uint8Array(texels * 4)
  const hSpan = Math.max(maxH - minH, 1e-9)
  for (let t = 0; t < texels; t++) {
    data[t * 4] = Math.round(127.5 + 127.5 * (sx[t] / maxSlope))
    data[t * 4 + 1] = Math.round(127.5 + 127.5 * (sz[t] / maxSlope))
    data[t * 4 + 2] = Math.round((255 * (hx[t] - minH)) / hSpan)
    data[t * 4 + 3] = 255
  }

  return { size, data, slopeScale: maxSlope }
}

let shared: DataTexture | null = null

/**
 * The chop texture, built on first use and shared by every water material for
 * the session. Never disposed: it is 64 KB and the water lives as long as the
 * world does.
 */
export function chopTexture(): DataTexture {
  if (shared) return shared
  const field = buildChopField()
  const texture = new DataTexture(field.data, field.size, field.size, RGBAFormat, UnsignedByteType)
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  // Mipmaps are the anti-aliasing: a shrunk tile averages its slopes towards
  // flat, which is exactly what far water should do.
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  // The water is mostly seen at a grazing angle; without this the near chop
  // blurs out a few metres from the wall. three clamps to what the GPU has.
  texture.anisotropy = 4
  texture.colorSpace = NoColorSpace
  texture.flipY = false
  texture.name = 'canary-water-chop'
  texture.needsUpdate = true
  shared = texture
  return texture
}

const f = (x: number) => x.toFixed(6)

/**
 * The GLSL half. Constants are printed from `CHOP_LAYERS` and the fade
 * distances above, so the tested numbers are the shipped numbers.
 *
 * Returns vec4(slope.x, slope.z, crest, fade): slope already faded and in
 * world units; crest the chop's height 0..1 (unfaded); fade the chop fade
 * times `uChop`, so a caller can blend its own crest-driven effects out with
 * the waves.
 */
export function chopGlsl(): string {
  const layer = (l: (typeof CHOP_LAYERS)[number], fade: string, crestWeight: number) => {
    const c = Math.cos(l.angle)
    const s = Math.sin(l.angle)
    // q = R p; the slope sampled in q-space maps back to world as R^T g.
    return `
      {
        vec2 q = vec2(${f(c)} * p.x - ${f(s)} * p.y, ${f(s)} * p.x + ${f(c)} * p.y);
        vec4 tx = texture2D(uChopTex, q * ${f(1 / l.tile)} + vec2(${f(l.drift[0])}, ${f(l.drift[1])}) * t);
        vec2 g = (tx.rg * 2.0 - 1.0) * ${f(l.strength)} * ${fade};
        slope += vec2(${f(c)} * g.x + ${f(s)} * g.y, -${f(s)} * g.x + ${f(c)} * g.y);
        crest += tx.b * ${f(crestWeight)};
      }`
  }
  return /* glsl */ `
    // GENERATED from CHOP_LAYERS in chop.ts -- do not hand-edit.
    uniform sampler2D uChopTex;
    uniform float uChop;

    vec4 canaryChop(vec2 p, float t, float eyeDist) {
      float chopFade = 1.0 - smoothstep(${f(CHOP_NEAR)}, ${f(CHOP_FAR)}, eyeDist);
      float rippleFade = 1.0 - smoothstep(${f(RIPPLE_NEAR)}, ${f(RIPPLE_FAR)}, eyeDist);
      vec2 slope = vec2(0.0);
      float crest = 0.0;
      ${layer(CHOP_LAYERS[0], 'chopFade', 0.5)}
      ${layer(CHOP_LAYERS[1], 'chopFade', 0.5)}
      ${layer(CHOP_LAYERS[2], 'rippleFade', 0)}
      // Crest is the two chop layers' mean height, 0..1.
      return vec4(slope * uChop, crest, chopFade * uChop);
    }
  `
}
