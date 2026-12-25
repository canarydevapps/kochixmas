/**
 * The backwater surface: the wave model, the tessellated mesh, and the shader.
 *
 * Three things live here because they have to agree exactly:
 *
 *   1. `SWELLS` -- the wave model, as data.
 *   2. `waterHeightAt` / `waterSlopeAt` -- the CPU evaluation of it, which the
 *      boats read so hulls sit on the same swell the shader draws.
 *   3. `waterGlsl()` -- the GLSL evaluation, *generated from the same table*.
 *      It is generated rather than hand-written so the two cannot drift; the
 *      constants are pre-rounded to the same eight decimal places that get
 *      printed into the shader, so CPU and GPU see the same numbers.
 *
 * The wave model is a sum of five long, low sine swells with incommensurate
 * directions and wavelengths. Vembanad at Ernakulam is a lagoon, not open sea:
 * the whole thing peaks at about 20 cm. There is deliberately no Gerstner
 * horizontal displacement, which means height is a pure function of (x, z, t)
 * and the boats get an honest, cheap `waterHeightAt`.
 *
 * Nothing in here knows where the water is. The shape arrives as data and all
 * the scale-dependent dressing -- how wide the foam band is, how far the
 * shallows reach, how finely the mesh is divided -- is derived from the shape
 * that was actually passed, so the same code reads correctly for an 11 m canal
 * and for a 300 m basin.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector3,
  type IUniform,
} from 'three'
import { fixDisabled } from '../../perf/switches'
import { calmGlsl } from './calm'
import { chopGlsl, chopTexture } from './chop'
import { MAX_REFLECTORS, reflectionsGlsl } from './reflections'

export type Vec2 = readonly [number, number]

/** One component of the swell, in real units. */
export type Swell = {
  /** Metres, peak. */
  amplitude: number
  /** Metres, crest to crest. */
  wavelength: number
  /** Metres per second of crest travel. */
  speed: number
  /** Travel direction in the XZ plane; normalised on compile. */
  direction: Vec2
  /** Radians, so the components do not all align at t = 0. */
  phase: number
}

/**
 * Calm lagoon water. Long and slow first, a little chop last. Nothing here is
 * steep enough to break, which is correct -- the backwaters never whitecap.
 */
export const SWELLS: readonly Swell[] = [
  { amplitude: 0.085, wavelength: 46.0, speed: 2.1, direction: [1, 0.35], phase: 0.0 },
  { amplitude: 0.055, wavelength: 29.0, speed: 1.6, direction: [0.6, -1], phase: 1.9 },
  { amplitude: 0.034, wavelength: 17.5, speed: 1.15, direction: [-0.8, -0.6], phase: 3.4 },
  { amplitude: 0.018, wavelength: 9.3, speed: 0.85, direction: [0.15, 1], phase: 5.1 },
  { amplitude: 0.01, wavelength: 5.1, speed: 0.6, direction: [-1, 0.25], phase: 2.3 },
]

/** Rounded to the precision the shader source carries, so CPU == GPU. */
const round8 = (n: number) => Number(n.toFixed(8))

type CompiledSwell = {
  a: number
  /** Angular wavenumber, rad/m. */
  k: number
  /** Angular frequency, rad/s. */
  w: number
  dx: number
  dz: number
  phase: number
  /** a * k, the slope amplitude. */
  ak: number
}

const COMPILED: readonly CompiledSwell[] = SWELLS.map((s) => {
  const len = Math.hypot(s.direction[0], s.direction[1]) || 1
  const k = round8((Math.PI * 2) / s.wavelength)
  const a = round8(s.amplitude)
  return {
    a,
    k,
    w: round8(k * s.speed),
    dx: round8(s.direction[0] / len),
    dz: round8(s.direction[1] / len),
    phase: round8(s.phase),
    ak: round8(a * k),
  }
})

/** Hard bound on |waterHeightAt| at amplitudeScale 1. Nothing can exceed it. */
export const MAX_WAVE_HEIGHT = COMPILED.reduce((sum, s) => sum + s.a, 0)

/** Hard bound on |slope| per axis at amplitudeScale 1. */
export const MAX_WAVE_SLOPE = COMPILED.reduce((sum, s) => sum + s.ak, 0)

/**
 * Water height in metres at a world point, relative to still water.
 *
 * This is the open-water swell. The mesh additionally fades the swell to zero
 * within `SHORE_DAMP_DISTANCE` of the bank so the surface cannot climb over the
 * revetment; apply `shoreDamping()` yourself if you float something that close
 * in. On a narrow channel that damping covers most of the width, so a boat in
 * mid-channel will sit slightly higher than the mesh under it unless you do.
 */
export function waterHeightAt(
  x: number,
  z: number,
  timeSeconds: number,
  amplitudeScale = 1,
): number {
  let h = 0
  for (const s of COMPILED) {
    h += s.a * Math.sin((x * s.dx + z * s.dz) * s.k - s.w * timeSeconds + s.phase)
  }
  return h * amplitudeScale
}

/**
 * Surface gradient [dH/dx, dH/dz] at a world point -- tilt a hull by
 * `atan(slope)` about the matching axis and it sits in the swell rather than on
 * top of it.
 */
export function waterSlopeAt(
  x: number,
  z: number,
  timeSeconds: number,
  amplitudeScale = 1,
): [number, number] {
  let sx = 0
  let sz = 0
  for (const s of COMPILED) {
    const c = s.ak * Math.cos((x * s.dx + z * s.dz) * s.k - s.w * timeSeconds + s.phase)
    sx += c * s.dx
    sz += c * s.dz
  }
  return [sx * amplitudeScale, sz * amplitudeScale]
}

/** Default metres from the bank over which the swell fades in. */
export const SHORE_DAMP_DISTANCE = 2.6

/** Smoothstep ramp from the bank outwards; 0 at the edge, 1 in open water. */
export function shoreDamping(distanceToShore: number, rampMetres = SHORE_DAMP_DISTANCE): number {
  const t = Math.min(Math.max(distanceToShore / Math.max(rampMetres, 1e-3), 0), 1)
  return t * t * (3 - 2 * t)
}

/**
 * Seeds only shift the clock, so two water bodies in one scene do not pulse in
 * sync. Boats must pass `elapsed + waterTimeOffset(seed)` to `waterHeightAt`
 * for the same seed the surface was given. With the default seed it is 0 and
 * plain elapsed time is correct.
 */
export function waterTimeOffset(seed = 0): number {
  if (!Number.isFinite(seed) || seed === 0) return 0
  return (Math.abs(seed) % 1000) * 0.37
}

/**
 * How much of the swell is running. Day is flatter, night a touch livelier.
 * Boats must pass this as `amplitudeScale` to `waterHeightAt` so hulls sit on
 * the same surface the shader draws.
 */
export function waterAmplitudeFor(night: number): number {
  const n = Math.min(Math.max(night, 0), 1)
  return 0.75 + 0.25 * n
}

/* ------------------------------------------------------------- sea swell -- */

/**
 * THE SEA. The owner's note was that the water "looks like a swimming pool":
 * five 20 cm sines read as a pond. This is a second, bigger swell -- long,
 * crested waves rolling in towards the promenade -- that runs only on OPEN
 * water. It is scaled by `seaExposure(distance to bank)`, so the narrow canal
 * and the water along the sea wall keep the calm lagoon swell, and the open
 * basin carries 0.3-0.4 m crests.
 *
 * Height only (no horizontal Gerstner motion), so it stays a pure function of
 * (x, z, t) and `surfaceHeightAt` in datum.ts can return it exactly. Crests
 * are sharpened with h = a (sin p - cos^2 p / 2 + 1/4): peaks narrow and
 * tall (+1.25a), troughs broad and shallow (-0.75a), zero mean.
 *
 * The first `SEA_DISPLACED` waves move vertices; the shorter one is shading
 * only, because the mesh cannot carry a 13 m wave far from its focus.
 */
export const SEA_SWELLS: readonly Swell[] = [
  { amplitude: 0.15, wavelength: 34, speed: 5.4, direction: [-1, 0.25], phase: 0.7 },
  { amplitude: 0.1, wavelength: 21, speed: 4.3, direction: [-0.85, -0.45], phase: 2.6 },
  { amplitude: 0.065, wavelength: 13, speed: 3.4, direction: [-0.95, 0.6], phase: 4.4 },
]

/** Sea waves that displace vertices; the rest are shading only. */
export const SEA_DISPLACED = 2

const SEA: readonly CompiledSwell[] = SEA_SWELLS.map((s) => {
  const len = Math.hypot(s.direction[0], s.direction[1]) || 1
  const k = round8((Math.PI * 2) / s.wavelength)
  const a = round8(s.amplitude)
  return {
    a,
    k,
    w: round8(k * s.speed),
    dx: round8(s.direction[0] / len),
    dz: round8(s.direction[1] / len),
    phase: round8(s.phase),
    ak: round8(a * k),
  }
})

/** Hard bound on |seaHeightAt| at scale 1 (crests are 1.25a). */
export const MAX_SEA_HEIGHT = SEA.slice(0, SEA_DISPLACED).reduce((sum, s) => sum + 1.25 * s.a, 0)

/** Metres from the bank where the sea starts, and where it is full. */
export const SEA_FROM = 10
export const SEA_FULL = 55

/**
 * The sea that still runs in the canal and the bays, as a share of the open
 * sea: 0.32 of 0.39 m is a 0.12 m crest -- small, but water that moves, not a
 * pool. Faded to nothing in the last metres at the bank by the same shore
 * damping as the lagoon swell, and at the pontoons by `calm.ts`.
 */
export const SEA_INNER = 0.32

/** `aShore` given to the horizon plane's vertices; see Backwaters. */
export const HORIZON_SHORE = 2e4

/** 0 near the bank and in the canal, 1 on open water. Matches the shader. */
export function seaExposure(distanceToBank: number): number {
  if (!(distanceToBank > SEA_FROM)) return 0
  const t = Math.min((distanceToBank - SEA_FROM) / (SEA_FULL - SEA_FROM), 1)
  return t * t * (3 - 2 * t)
}

/** Displaced sea height, metres, before exposure. What the vertices do. */
export function seaHeightAt(x: number, z: number, t: number, scale = 1): number {
  let h = 0
  for (let i = 0; i < SEA_DISPLACED; i++) {
    const s = SEA[i]
    const p = (x * s.dx + z * s.dz) * s.k - s.w * t + s.phase
    const sn = Math.sin(p)
    const cs = Math.cos(p)
    h += s.a * (sn - 0.5 * cs * cs + 0.25)
  }
  return h * scale
}

/** Gradient of `seaHeightAt`. */
export function seaSlopeAt(x: number, z: number, t: number, scale = 1): [number, number] {
  let sx = 0
  let sz = 0
  for (let i = 0; i < SEA_DISPLACED; i++) {
    const s = SEA[i]
    const p = (x * s.dx + z * s.dz) * s.k - s.w * t + s.phase
    // d/dp (sin p - cos^2 p / 2) = cos p (1 + sin p)
    const c = s.ak * Math.cos(p) * (1 + Math.sin(p))
    sx += c * s.dx
    sz += c * s.dz
  }
  return [sx * scale, sz * scale]
}

/**
 * GLSL for the sea: `canarySeaHeight` (displaced waves, vertex shader) and
 * `canarySea` (fragment: vec3(slope.xz of ALL waves, crest 0..1)).
 */
function seaGlsl(): string {
  const ph = (s: CompiledSwell) =>
    `dot(p, vec2(${f(s.dx)}, ${f(s.dz)})) * ${f(s.k)} - ${f(s.w)} * t + ${f(s.phase)}`
  const heightTerm = (s: CompiledSwell) => `      {
        float ph = ${ph(s)};
        float c = cos(ph);
        h += ${f(s.a)} * (sin(ph) - 0.5 * c * c + 0.25);
      }`
  const fullTerm = (s: CompiledSwell) => `      {
        float ph = ${ph(s)};
        float sn = sin(ph);
        float c = cos(ph);
        float g = ${f(s.ak)} * c * (1.0 + sn);
        sx += g * ${f(s.dx)};
        sz += g * ${f(s.dz)};
        h += ${f(s.a)} * (sn - 0.5 * c * c + 0.25);
      }`
  const total = SEA.reduce((sum, s) => sum + 1.25 * s.a, 0)
  return /* glsl */ `
    // GENERATED from SEA_SWELLS in waterSurface.ts -- do not hand-edit.
    float canarySeaHeight(vec2 p, float t) {
      float h = 0.0;
${SEA.slice(0, SEA_DISPLACED).map(heightTerm).join('\n')}
      return h;
    }
    vec3 canarySea(vec2 p, float t) {
      float h = 0.0;
      float sx = 0.0;
      float sz = 0.0;
${SEA.map(fullTerm).join('\n')}
      return vec3(sx, sz, clamp(h / ${f(total)}, -1.0, 1.0));
    }
    float canarySeaExposure(float shore) {
      return smoothstep(${f(SEA_FROM)}, ${f(SEA_FULL)}, shore);
    }
  `
}

const f = (n: number) => n.toFixed(8)

/**
 * The first swell whose slope is evaluated PER FRAGMENT rather than carried
 * from the vertices.
 *
 * This is the fix for "the water looks like a painted slab when you stand on
 * the bank". The mesh is graded by distance from a focus point, and at the far
 * end of a 500 m basin its edges reach 26 m -- but even near the focus they are
 * 2.2 m, and the scene does not always put the focus where the player is
 * standing. A 2.2 m triangle cannot carry a 5.1 m wave and a 12 m one cannot
 * carry a 17.5 m wave: the slope is sampled at the corners, linearly
 * interpolated, and most of the texture of the surface is simply gone.
 *
 * So the three shortest swells (17.5 m, 9.3 m, 5.1 m) are SUBTRACTED from the
 * varying in the vertex shader and added back exactly in the fragment shader,
 * where the sampling rate is the screen and not the mesh. The sum is identical;
 * the shading no longer depends on how finely the water happens to be divided.
 * Vertex DISPLACEMENT still uses all five, so `waterHeightAt` on the CPU stays
 * the exact authority for the boats.
 *
 * Cost: three cosines a fragment, faded out past 160 m where they would alias
 * anyway.
 */
const DETAIL_FROM = 2

/** The wave model as GLSL: returns vec3(height, dH/dx, dH/dz). */
export function waterGlsl(): string {
  const term = (s: CompiledSwell) => `      {
        float ph = dot(p, vec2(${f(s.dx)}, ${f(s.dz)})) * ${f(s.k)} - ${f(s.w)} * t + ${f(s.phase)};
        h += ${f(s.a)} * sin(ph);
        float c = ${f(s.ak)} * cos(ph);
        sx += c * ${f(s.dx)};
        sz += c * ${f(s.dz)};
      }`

  return /* glsl */ `
    // GENERATED from SWELLS in waterSurface.ts -- do not hand-edit.
    vec3 canaryWater(vec2 p, float t) {
      float h = 0.0;
      float sx = 0.0;
      float sz = 0.0;
${COMPILED.map(term).join('\n')}
      return vec3(h, sx, sz);
    }

${waterDetailGlsl()}
  `
}

/**
 * The slope of the SHORT swells alone -- see DETAIL_FROM. Subtracted from the
 * varying in the vertex shader and added back per fragment, so the two halves
 * sum to `canaryWater`'s own slope by construction. Emitted separately because
 * the fragment shader wants only this half.
 */
export function waterDetailGlsl(): string {
  const slopeTerm = (s: CompiledSwell) => `      {
        float ph = dot(p, vec2(${f(s.dx)}, ${f(s.dz)})) * ${f(s.k)} - ${f(s.w)} * t + ${f(s.phase)};
        float c = ${f(s.ak)} * cos(ph);
        sx += c * ${f(s.dx)};
        sz += c * ${f(s.dz)};
      }`

  return /* glsl */ `
    // GENERATED from SWELLS in waterSurface.ts -- do not hand-edit.
    vec2 canaryWaterDetail(vec2 p, float t) {
      float sx = 0.0;
      float sz = 0.0;
${COMPILED.slice(DETAIL_FROM).map(slopeTerm).join('\n')}
      return vec2(sx, sz);
    }
  `
}

/* ------------------------------------------------------------------ mesh -- */

export type Tessellation = {
  /** Target edge length at the focus point, metres. */
  nearEdge: number
  /** How fast the target grows with distance from focus, metres per metre. */
  grade: number
  /** Ceiling on edge length far out, metres. */
  farEdge: number
  /**
   * Split boundary segments to the local edge target before triangulating.
   *
   * This is the sliver fix. A surveyed waterway pinches to about a metre in
   * places, and ear-clipping a long ribbon whose two banks are described by
   * widely-spaced points produces needles. Refinement cannot undo that --
   * longest-edge bisection grades triangle *size* and provably does not
   * monotonically improve aspect, so chasing slivers after the fact runs away.
   * Matching the point spacing on both banks first fixes it at the source, at a
   * cost bounded by perimeter / nearEdge extra points.
   */
  densifyBoundary: boolean
  /** Safety stop on triangle count. */
  maxTriangles: number
}

export const DEFAULT_TESSELLATION: Tessellation = {
  nearEdge: 2.2,
  grade: 0.06,
  farEdge: 26,
  densifyBoundary: true,
  maxTriangles: 60_000,
}

export type WaterGeometryOptions = {
  /**
   * Where detail concentrates -- normally the camera anchor. If omitted, the
   * shape vertex nearest `anchor` is used, so a water body hundreds of metres
   * away still gets its near bank finely divided.
   */
  focus?: Vec2
  /** Defaults to the world origin. Only read when `focus` is omitted. */
  anchor?: Vec2
  tessellation?: Partial<Tessellation>
  /** Is there dry land at this point just outside the water? See `shoreSegments`. */
  bankAt?: BankTest
}

/** True when a point just outside the water's edge is real, dry bank. */
export type BankTest = (x: number, z: number) => boolean

export type WaterGeometryResult = {
  geometry: BufferGeometry
  triangles: number
  vertices: number
  /** True if the triangle budget stopped refinement early. */
  budgetHit: boolean
  /** Sliver triangles dropped as sub-pixel. Expect a handful on real survey. */
  culled: number
  /** Plan area of the polygons, m^2. */
  area: number
  /** Total boundary length, m. */
  perimeter: number
  /** 90th percentile of vertex distance-to-bank -- how "open" this water is. */
  openness: number
  focus: Vec2
  /** The real banks, from `shoreSegments`: [ax, az, bx, bz] per segment. */
  banks: Float64Array
}

const signedArea = (ring: readonly Vec2[]): number => {
  let a = 0
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]
    const q = ring[(i + 1) % ring.length]
    a += p[0] * q[1] - q[0] * p[1]
  }
  return a / 2
}

const cross2 = (ax: number, az: number, bx: number, bz: number) => ax * bz - az * bx

function pointInTriangle(
  px: number, pz: number,
  ax: number, az: number,
  bx: number, bz: number,
  cx: number, cz: number,
): boolean {
  const d1 = cross2(bx - ax, bz - az, px - ax, pz - az)
  const d2 = cross2(cx - bx, cz - bz, px - bx, pz - bz)
  const d3 = cross2(ax - cx, az - cz, px - cx, pz - cz)
  const neg = d1 < 0 || d2 < 0 || d3 < 0
  const pos = d1 > 0 || d2 > 0 || d3 > 0
  return !(neg && pos)
}

/**
 * Ear clipping for a simple polygon, concave allowed -- and the surveyed
 * waterway is extremely concave, a ribbon that doubles back on itself, so this
 * has to be the real algorithm and not a fan.
 *
 * Holes are not supported: pass disjoint polygons instead. A channel under a
 * bridge is just an arm of the same polygon, or another polygon.
 */
function earClip(ring: readonly Vec2[]): number[] {
  const n = ring.length
  if (n < 3) return []

  const idx = Array.from({ length: n }, (_, i) => i)
  if (signedArea(ring) < 0) idx.reverse()

  const out: number[] = []
  let guard = n * n + 16

  while (idx.length > 2 && guard-- > 0) {
    let clipped = false
    for (let i = 0; i < idx.length; i++) {
      const m = idx.length
      const ia = idx[(i + m - 1) % m]
      const ib = idx[i]
      const ic = idx[(i + 1) % m]
      const [ax, az] = ring[ia]
      const [bx, bz] = ring[ib]
      const [cx, cz] = ring[ic]

      // Convex corner? (Ring is CCW by now, so a left turn.) The test is
      // relative to the edge lengths, i.e. on sin(angle), because the absolute
      // cross product means nothing when coordinates run to hundreds of metres
      // and densified boundary points sit centimetres apart.
      const abx = bx - ax
      const abz = bz - az
      const bcx = cx - bx
      const bcz = cz - bz
      const turn = cross2(abx, abz, bcx, bcz)
      const scale = Math.hypot(abx, abz) * Math.hypot(bcx, bcz)
      if (turn <= 1e-9 * Math.max(scale, 1e-9)) continue

      let contains = false
      for (let j = 0; j < m; j++) {
        const iv = idx[j]
        if (iv === ia || iv === ib || iv === ic) continue
        const [vx2, vz2] = ring[iv]
        if (pointInTriangle(vx2, vz2, ax, az, bx, bz, cx, cz)) {
          contains = true
          break
        }
      }
      if (contains) continue

      out.push(ia, ib, ic)
      idx.splice(i, 1)
      clipped = true
      break
    }

    if (!clipped) {
      // Self-intersecting or fully collinear input. Fan what is left so we
      // still produce a surface rather than a hole, and move on.
      for (let i = 1; i < idx.length - 1; i++) out.push(idx[0], idx[i], idx[i + 1])
      break
    }
  }

  return out
}

const EDGE_STRIDE = 1e7
const edgeKeyOf = (a: number, b: number) => (a < b ? a * EDGE_STRIDE + b : b * EDGE_STRIDE + a)

/** Shortest distance from a point to a segment, in the XZ plane. */
export function distanceToSegment(
  px: number, pz: number,
  ax: number, az: number,
  bx: number, bz: number,
): number {
  const dx = bx - ax
  const dz = bz - az
  const lenSq = dx * dx + dz * dz
  if (lenSq < 1e-12) return Math.hypot(px - ax, pz - az)
  let t = ((px - ax) * dx + (pz - az) * dz) / lenSq
  t = t < 0 ? 0 : t > 1 ? 1 : t
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz))
}

function inRing(ring: readonly Vec2[], x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1] || 1e-12) + a[0]) {
      inside = !inside
    }
  }
  return inside
}

/** `aShore` where the water has no bank at all: as good as infinitely open. */
const NO_SHORE = 1e4

/** Longest piece a polygon edge is cut into before each piece is classified. */
const BANK_PIECE = 1
/** How far either side of the edge the classifier looks, metres. */
const BANK_PROBE = 0.25

/**
 * The stretches of the water's outline that are REAL BANKS, as flat segments
 * [ax, az, bx, bz, ...]. Everything else on the outline is dropped:
 *
 *  - a SEAM, where two of the polygons meet edge to edge and there is water on
 *    both sides -- the canal's banks east of the walkway, where the canal runs
 *    on through the notch in `OPEN_WATER`;
 *  - an edge with no land behind it (`bankAt` false) -- the canal and the south
 *    frontage water running on past the west end of the land.
 *
 * Both used to count as shore, so the foam band, the silty shallow tint and
 * the swell damping were drawn along them: dark lines straight across open
 * water on the aerial map. `aShore` is now distance to THESE, so the band ends
 * where the bank ends. Built once with the mesh, not per frame.
 */
export function shoreSegments(shape: readonly (readonly Vec2[])[], bankAt?: BankTest): Float64Array {
  const wet = (x: number, z: number) => {
    for (const ring of shape) if (ring.length >= 3 && inRing(ring, x, z)) return true
    return false
  }
  const out: number[] = []
  for (const ring of shape) {
    const n = ring.length
    if (n < 3) continue
    for (let i = 0; i < n; i++) {
      const p = ring[i]
      const q = ring[(i + 1) % n]
      const dx = q[0] - p[0]
      const dz = q[1] - p[1]
      const len = Math.hypot(dx, dz)
      if (len < 1e-6) continue
      const nx = -dz / len
      const nz = dx / len
      const steps = Math.min(Math.ceil(len / BANK_PIECE), 4096)
      let runFrom = -1
      for (let k = 0; k <= steps; k++) {
        let bank = false
        if (k < steps) {
          const t = (k + 0.5) / steps
          const mx = p[0] + dx * t
          const mz = p[1] + dz * t
          const ax = mx + nx * BANK_PROBE
          const az = mz + nz * BANK_PROBE
          const bx = mx - nx * BANK_PROBE
          const bz = mz - nz * BANK_PROBE
          const wa = wet(ax, az)
          const wb = wet(bx, bz)
          // Water both sides: a seam. Neither side (a degenerate sliver): keep.
          if (!(wa && wb)) {
            const dry = wa ? [bx, bz] : [ax, az]
            bank = bankAt ? bankAt(dry[0], dry[1]) : true
          }
        }
        if (bank && runFrom < 0) runFrom = k
        if (!bank && runFrom >= 0) {
          out.push(
            p[0] + (dx * runFrom) / steps, p[1] + (dz * runFrom) / steps,
            p[0] + (dx * k) / steps, p[1] + (dz * k) / steps,
          )
          runFrom = -1
        }
      }
    }
  }
  return Float64Array.from(out)
}

/** Shortest distance from a point to any of `shoreSegments`' banks; Infinity if none. */
export function distanceToShore(banks: Float64Array, x: number, z: number): number {
  const grid = shoreGridOn ? bankGridOf(banks) : null
  if (grid !== null) {
    const exact = gridDistance(grid, banks, x, z)
    if (exact >= 0) return exact
  }
  let best = Infinity
  for (let s = 0; s + 3 < banks.length; s += 4) {
    const d = distanceToSegment(x, z, banks[s], banks[s + 1], banks[s + 2], banks[s + 3])
    if (d < best) best = d
  }
  return best
}

/*
 * A uniform grid over the bank segments, so `distanceToShore` stops scanning
 * every bank for every water vertex. MEASURED (production build, cold load,
 * Intel UHD laptop): the brute-force scan was the single largest function in
 * building the world, 1.3 s of `distanceToSegment` on the main thread before
 * the first frame, because the water mesh asks it once per vertex.
 *
 * EXACT, not approximate: it returns the minimum of the very same
 * `distanceToSegment` values, over a set of segments proven to contain the
 * nearest one, so every vertex gets bit-for-bit the number it got before. The
 * search walks square rings of cells outwards from the query's cell and stops
 * once the best distance found is no further than the nearest point any
 * unvisited ring could hold (`ring * cell`, since the query lies inside the
 * centre cell). Queries outside the grid fall back to the full scan.
 */
type BankGrid = {
  minX: number
  minZ: number
  cell: number
  nx: number
  nz: number
  /** CSR: segment offsets (into `banks`, already *4) for cell c are items[start[c]..start[c+1]). */
  start: Int32Array
  items: Int32Array
}

/** `/?nofix=shoregrid` turns the index off, for an A/B in one build. */
const shoreGridOn = !fixDisabled('shoregrid')
const bankGrids = new WeakMap<Float64Array, BankGrid | null>()
/** Below this many segments a scan is as fast as an index. */
const GRID_MIN_SEGMENTS = 48
const GRID_MAX_SIDE = 256

function bankGridOf(banks: Float64Array): BankGrid | null {
  let grid = bankGrids.get(banks)
  if (grid !== undefined) return grid
  grid = buildBankGrid(banks)
  bankGrids.set(banks, grid)
  return grid
}

function buildBankGrid(banks: Float64Array): BankGrid | null {
  const segments = banks.length >> 2
  if (segments < GRID_MIN_SEGMENTS) return null
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
  for (let i = 0; i < segments * 4; i += 2) {
    const x = banks[i], z = banks[i + 1]
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const w = Math.max(maxX - minX, 1)
  const h = Math.max(maxZ - minZ, 1)
  // About one segment per cell on average, at least 1 m, at most 256 a side.
  let cell = Math.max(Math.sqrt((w * h) / segments), 1)
  cell = Math.max(cell, w / GRID_MAX_SIDE, h / GRID_MAX_SIDE)
  const nx = Math.floor(w / cell) + 1
  const nz = Math.floor(h / cell) + 1
  const counts = new Int32Array(nx * nz + 1)
  const span = (s: number, visit: (c: number) => void) => {
    const ax = banks[s], az = banks[s + 1], bx = banks[s + 2], bz = banks[s + 3]
    const x0 = Math.floor((Math.min(ax, bx) - minX) / cell)
    const x1 = Math.floor((Math.max(ax, bx) - minX) / cell)
    const z0 = Math.floor((Math.min(az, bz) - minZ) / cell)
    const z1 = Math.floor((Math.max(az, bz) - minZ) / cell)
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) visit(cz * nx + cx)
  }
  for (let s = 0; s < segments * 4; s += 4) span(s, (c) => counts[c + 1]++)
  for (let c = 0; c < nx * nz; c++) counts[c + 1] += counts[c]
  const start = counts
  const fill = start.slice(0, nx * nz)
  const items = new Int32Array(start[nx * nz])
  for (let s = 0; s < segments * 4; s += 4) span(s, (c) => { items[fill[c]++] = s })
  return { minX, minZ, cell, nx, nz, start, items }
}

/** Exact nearest-bank distance via the grid, or -1 when the point is off the grid. */
function gridDistance(g: BankGrid, banks: Float64Array, x: number, z: number): number {
  const cx = Math.floor((x - g.minX) / g.cell)
  const cz = Math.floor((z - g.minZ) / g.cell)
  if (!(cx >= 0 && cz >= 0 && cx < g.nx && cz < g.nz)) return -1
  const maxRing = Math.max(cx, cz, g.nx - 1 - cx, g.nz - 1 - cz)
  let best = Infinity
  for (let r = 0; r <= maxRing; r++) {
    const z0 = cz - r, z1 = cz + r, x0 = cx - r, x1 = cx + r
    for (let iz = z0; iz <= z1; iz++) {
      if (iz < 0 || iz >= g.nz) continue
      const edgeRow = iz === z0 || iz === z1
      for (let ix = x0; ix <= x1; ix += edgeRow ? 1 : x1 - x0 || 1) {
        if (ix < 0 || ix >= g.nx) continue
        const c = iz * g.nx + ix
        for (let k = g.start[c]; k < g.start[c + 1]; k++) {
          const s = g.items[k]
          const d = distanceToSegment(x, z, banks[s], banks[s + 1], banks[s + 2], banks[s + 3])
          if (d < best) best = d
        }
      }
    }
    if (best <= r * g.cell) return best
  }
  return best
}

/**
 * Builds the surface mesh: ear-clip the polygons, then refine by Rivara
 * longest-edge bisection until every triangle meets a distance-dependent edge
 * target. Bisection propagates across the shared edge, so the result is
 * *conforming* -- no T-junctions. That matters because the vertex shader moves
 * y, and a hanging vertex would open a visible crack in the swell.
 *
 * Each vertex also carries `aShore`, its distance to the nearest bank, which
 * the shader uses for the foam band, the shallow tint, and for fading the swell
 * out at the edge.
 */
export function buildWaterGeometry(
  shape: readonly (readonly Vec2[])[],
  options: WaterGeometryOptions = {},
): WaterGeometryResult {
  const tess = { ...DEFAULT_TESSELLATION, ...options.tessellation }
  const anchor: Vec2 = options.anchor ?? [0, 0]

  // Focus first, because the boundary densify below needs the edge target, and
  // the target is a function of distance from focus. Taken from the raw input
  // so it does not depend on anything we build.
  let focus: Vec2 = options.focus ?? [0, 0]
  if (!options.focus) {
    let best = Infinity
    for (const ring of shape) {
      for (const p of ring) {
        const d = Math.hypot(p[0] - anchor[0], p[1] - anchor[1])
        if (d < best) {
          best = d
          focus = [p[0], p[1]]
        }
      }
    }
  }

  /**
   * Target edge length, graded by distance from focus.
   *
   * Deliberately a function of distance only. An earlier version also capped
   * the target by the distance to the nearest bank, to force triangles across a
   * narrow neck -- but distance-to-bank is just as small beside a wide shore as
   * it is in a channel, so that capped the target along every shoreline, put a
   * two-metre band around a four-kilometre perimeter and blew the triangle
   * budget. Grading plus the Delaunay pass handles the surveyed waterway well
   * (worst aspect 15); a narrow neck inside a *large* basin can still reach
   * about 90, which is harmless here -- turn `grade` down if a shape like that
   * ever needs it.
   */
  const targetEdgeAt = (x: number, z: number) => {
    const d = Math.hypot(x - focus[0], z - focus[1])
    return Math.min(tess.farEdge, tess.nearEdge + d * tess.grade)
  }

  /**
   * Lays extra points along each boundary segment so both banks of a channel
   * are described at comparable spacing. Without this, ear clipping a ribbon
   * whose banks are 60 m apart in point spacing but 2 m apart in width emits
   * needles that no amount of later refinement can repair.
   */
  const densify = (ring: readonly Vec2[]): Vec2[] => {
    const out: Vec2[] = []
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]
      const q = ring[(i + 1) % ring.length]
      out.push(p)
      const len = Math.hypot(q[0] - p[0], q[1] - p[1])
      const target = targetEdgeAt((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
      const steps = Math.min(Math.max(Math.ceil(len / target), 1), 512)
      for (let k = 1; k < steps; k++) {
        const t = k / steps
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
      }
    }
    return out
  }

  const vx: number[] = []
  const vz: number[] = []
  const vertKey = new Map<string, number>()
  const addVertex = (x: number, z: number): number => {
    const key = `${x.toFixed(4)},${z.toFixed(4)}`
    const existing = vertKey.get(key)
    if (existing !== undefined) return existing
    vx.push(x)
    vz.push(z)
    vertKey.set(key, vx.length - 1)
    return vx.length - 1
  }

  const triV: number[] = []
  const triAlive: boolean[] = []
  const edgeTris = new Map<number, number[]>()

  const triEdges = (t: number): [number, number, number] => [
    edgeKeyOf(triV[t * 3], triV[t * 3 + 1]),
    edgeKeyOf(triV[t * 3 + 1], triV[t * 3 + 2]),
    edgeKeyOf(triV[t * 3 + 2], triV[t * 3]),
  ]

  const attach = (t: number) => {
    for (const key of triEdges(t)) {
      const list = edgeTris.get(key)
      if (list) list.push(t)
      else edgeTris.set(key, [t])
    }
  }

  const detach = (t: number) => {
    for (const key of triEdges(t)) {
      const list = edgeTris.get(key)
      if (!list) continue
      const at = list.indexOf(t)
      if (at >= 0) list.splice(at, 1)
    }
  }

  const addTriangle = (a: number, b: number, c: number): number => {
    const t = triAlive.length
    triV.push(a, b, c)
    triAlive.push(true)
    attach(t)
    return t
  }

  let liveTriangles = 0
  let area = 0
  let perimeter = 0

  for (const ringRaw of shape) {
    // Strip repeated and wrapped-closing points; a duplicate makes ear
    // clipping stall, and surveyed rings normally come closed.
    const ring: Vec2[] = []
    for (const p of ringRaw) {
      const last = ring[ring.length - 1]
      if (last && Math.abs(last[0] - p[0]) < 1e-6 && Math.abs(last[1] - p[1]) < 1e-6) continue
      ring.push(p)
    }
    while (
      ring.length > 1 &&
      Math.abs(ring[0][0] - ring[ring.length - 1][0]) < 1e-6 &&
      Math.abs(ring[0][1] - ring[ring.length - 1][1]) < 1e-6
    ) {
      ring.pop()
    }
    if (ring.length < 3) continue

    area += Math.abs(signedArea(ring))
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]
      const q = ring[(i + 1) % ring.length]
      perimeter += Math.hypot(q[0] - p[0], q[1] - p[1])
    }

    const outline = tess.densifyBoundary ? densify(ring) : ring
    const ids = outline.map((p) => addVertex(p[0], p[1]))

    const clipped = earClip(outline)
    for (let i = 0; i + 2 < clipped.length; i += 3) {
      addTriangle(ids[clipped[i]], ids[clipped[i + 1]], ids[clipped[i + 2]])
      liveTriangles++
    }
  }

  // --- Delaunay edge flips --------------------------------------------------
  /**
   * Ear clipping is correct but, on a long ribbon, systemically ugly: it peels
   * triangles off one end, so a channel comes out as a fan of needles spanning
   * its length rather than a strip across its width. Refinement cannot repair
   * that -- longest-edge bisection grades size, not shape.
   *
   * Flipping every interior edge that fails the in-circle test converts the
   * ear-clipped mesh into the Delaunay triangulation of the same points, which
   * maximises the smallest angle. It changes no vertex, no boundary edge and no
   * area, and leaves the mesh conforming, so everything downstream is
   * unaffected. This is the standard fix and it is where the slivers go.
   */
  const inCircle = (
    ax: number, az: number, bx: number, bz: number,
    cx: number, cz: number, dx: number, dz: number,
  ): boolean => {
    const adx = ax - dx
    const adz = az - dz
    const bdx = bx - dx
    const bdz = bz - dz
    const cdx = cx - dx
    const cdz = cz - dz
    const ad = adx * adx + adz * adz
    const bd = bdx * bdx + bdz * bdz
    const cd = cdx * cdx + cdz * cdz
    return (
      adx * (bdz * cd - bd * cdz) -
        adz * (bdx * cd - bd * cdx) +
        ad * (bdx * cdz - bdz * cdx) >
      1e-12
    )
  }

  const flipEdges = () => {
    // One sweep per pass; passes stop when a sweep changes nothing. The cap is
    // generous -- real meshes settle in a handful of passes.
    for (let pass = 0; pass < 64; pass++) {
      let flipped = 0
      for (const [key, list] of edgeTris) {
        if (list.length !== 2) continue
        const t1 = list[0]
        const t2 = list[1]
        if (!triAlive[t1] || !triAlive[t2]) continue

        // Orient: t1 holds the edge as a -> b, t2 holds it as b -> a.
        let a = -1
        let b = -1
        let r = -1
        for (let j = 0; j < 3; j++) {
          const p = triV[t1 * 3 + j]
          const q = triV[t1 * 3 + ((j + 1) % 3)]
          if (edgeKeyOf(p, q) === key) {
            a = p
            b = q
            r = triV[t1 * 3 + ((j + 2) % 3)]
            break
          }
        }
        if (a < 0) continue
        let sv = -1
        for (let j = 0; j < 3; j++) {
          const v = triV[t2 * 3 + j]
          if (v !== a && v !== b) sv = v
        }
        if (sv < 0 || sv === r) continue

        if (!inCircle(vx[a], vz[a], vx[b], vz[b], vx[r], vz[r], vx[sv], vz[sv])) continue

        // The flip is only legal if the quad a, s, b, r is convex, which is the
        // same as both replacement triangles coming out positively wound.
        const area1 =
          (vx[sv] - vx[a]) * (vz[r] - vz[a]) - (vz[sv] - vz[a]) * (vx[r] - vx[a])
        const area2 =
          (vx[b] - vx[sv]) * (vz[r] - vz[sv]) - (vz[b] - vz[sv]) * (vx[r] - vx[sv])
        if (area1 <= 1e-12 || area2 <= 1e-12) continue

        detach(t1)
        detach(t2)
        triAlive[t1] = false
        triAlive[t2] = false
        addTriangle(a, sv, r)
        addTriangle(sv, b, r)
        flipped++
      }
      if (flipped === 0) break
    }
  }

  flipEdges()

  // --- refinement -----------------------------------------------------------
  const edgeLenSq = (a: number, b: number) => {
    const dx = vx[a] - vx[b]
    const dz = vz[a] - vz[b]
    return dx * dx + dz * dz
  }

  /**
   * The triangle's longest edge under a *strict total order* (length, then edge
   * key). Two triangles sharing an edge measure it identically, so the
   * propagation chain below is strictly increasing and therefore terminates.
   */
  const longestEdgeOf = (t: number): { a: number; b: number; key: number; lenSq: number } => {
    const v = [triV[t * 3], triV[t * 3 + 1], triV[t * 3 + 2]]
    let best = { a: v[0], b: v[1], key: edgeKeyOf(v[0], v[1]), lenSq: edgeLenSq(v[0], v[1]) }
    for (let i = 1; i < 3; i++) {
      const a = v[i]
      const b = v[(i + 1) % 3]
      const lenSq = edgeLenSq(a, b)
      const key = edgeKeyOf(a, b)
      if (lenSq > best.lenSq || (lenSq === best.lenSq && key > best.key)) {
        best = { a, b, key, lenSq }
      }
    }
    return best
  }

  const neighbourAcross = (key: number, self: number): number => {
    const list = edgeTris.get(key)
    if (!list) return -1
    for (const t of list) if (t !== self && triAlive[t]) return t
    return -1
  }

  const midpoints = new Map<number, number>()
  const midpointOf = (key: number, a: number, b: number): number => {
    const found = midpoints.get(key)
    if (found !== undefined) return found
    const id = addVertex((vx[a] + vx[b]) / 2, (vz[a] + vz[b]) / 2)
    midpoints.set(key, id)
    return id
  }

  const pending: number[] = []

  const splitOnEdge = (key: number, a: number, b: number, tris: readonly number[]) => {
    const m = midpointOf(key, a, b)
    for (const t of tris) {
      if (t < 0 || !triAlive[t]) continue
      const v = [triV[t * 3], triV[t * 3 + 1], triV[t * 3 + 2]]
      for (let j = 0; j < 3; j++) {
        const p = v[j]
        const q = v[(j + 1) % 3]
        const r = v[(j + 2) % 3]
        // Split preserving winding, so no triangle comes out inverted.
        if (p === a && q === b) {
          detach(t)
          triAlive[t] = false
          pending.push(addTriangle(a, m, r), addTriangle(m, b, r))
          liveTriangles++
          break
        }
        if (p === b && q === a) {
          detach(t)
          triAlive[t] = false
          pending.push(addTriangle(b, m, r), addTriangle(m, a, r))
          liveTriangles++
          break
        }
      }
    }
  }

  const needsRefine = (t: number): boolean => {
    const a = triV[t * 3]
    const b = triV[t * 3 + 1]
    const c = triV[t * 3 + 2]
    const cx = (vx[a] + vx[b] + vx[c]) / 3
    const cz = (vz[a] + vz[b] + vz[c]) / 3
    const target = targetEdgeAt(cx, cz)
    return longestEdgeOf(t).lenSq > target * target
  }

  const bisect = (start: number) => {
    const stack = [start]
    let guard = 8192
    while (stack.length > 0 && guard-- > 0) {
      const t = stack[stack.length - 1]
      if (!triAlive[t]) {
        stack.pop()
        continue
      }
      const e = longestEdgeOf(t)
      const n = neighbourAcross(e.key, t)
      if (n === -1) {
        splitOnEdge(e.key, e.a, e.b, [t])
        stack.pop()
        continue
      }
      if (longestEdgeOf(n).key === e.key) {
        splitOnEdge(e.key, e.a, e.b, [t, n])
        stack.pop()
        continue
      }
      // n's longest edge is strictly longer than the shared one: refine it
      // first, then come back. Strictly increasing, so this cannot loop.
      stack.push(n)
    }
  }

  for (let t = 0; t < triAlive.length; t++) pending.push(t)

  // FIFO, via a cursor rather than shift(). Depth-first would pour the whole
  // budget into one corner, so if the safety stop ever fires the mesh would be
  // finely divided in one place and raw everywhere else.
  let cursor = 0
  let budgetHit = false
  while (cursor < pending.length) {
    if (liveTriangles >= tess.maxTriangles) {
      budgetHit = true
      break
    }
    const t = pending[cursor++]
    if (!triAlive[t]) continue
    if (!needsRefine(t)) continue
    bisect(t)
  }

  // --- shore distance -------------------------------------------------------
  // Distance to the REAL banks only -- not seams between polygons, not edges
  // with no land behind them. See `shoreSegments`.
  const count = vx.length
  const shore = new Float32Array(count)
  const banks = shoreSegments(shape, options.bankAt)
  for (let i = 0; i < count; i++) {
    const best = distanceToShore(banks, vx[i], vz[i])
    shore[i] = Number.isFinite(best) ? best : NO_SHORE
  }

  const sorted = Float32Array.from(shore).sort()
  const openness = sorted.length > 0 ? sorted[Math.floor((sorted.length - 1) * 0.9)] : 1

  // --- pack -----------------------------------------------------------------
  const positions = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    positions[i * 3] = vx[i]
    positions[i * 3 + 1] = 0
    positions[i * 3 + 2] = vz[i]
  }

  /**
   * Survey pinches -- the waterway narrows to about 1.3 m in places -- leave a
   * handful of slivers that ear clipping cannot avoid. Anything under this is
   * dropped: it covers less than a square centimetre of world, far below one
   * pixel at any camera distance, and in float32 it would likely collapse to
   * zero area on the GPU anyway. The remaining thin triangles are kept; the
   * only interpolated attribute is aShore, and normals come analytically from
   * world position, so a thin triangle shades identically to a fat one.
   */
  const MIN_TRIANGLE_AREA = 1e-5
  const indices: number[] = []
  let culled = 0
  for (let t = 0; t < triAlive.length; t++) {
    if (!triAlive[t]) continue
    const a = triV[t * 3]
    const b = triV[t * 3 + 1]
    const c = triV[t * 3 + 2]
    const doubleArea = Math.abs(
      (vx[b] - vx[a]) * (vz[c] - vz[a]) - (vz[b] - vz[a]) * (vx[c] - vx[a]),
    )
    if (doubleArea < MIN_TRIANGLE_AREA * 2) {
      culled++
      continue
    }
    indices.push(a, b, c)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('aShore', new BufferAttribute(shore, 1))
  geometry.setIndex(
    new BufferAttribute(
      count > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
      1,
    ),
  )
  geometry.computeBoundingSphere()
  if (geometry.boundingSphere) geometry.boundingSphere.radius += MAX_WAVE_HEIGHT + 0.5
  geometry.computeBoundingBox()
  geometry.name = 'canary-backwaters'

  return {
    geometry,
    triangles: indices.length / 3,
    vertices: count,
    budgetHit,
    culled,
    area,
    perimeter,
    openness: Math.max(openness, 0.5),
    focus,
    banks,
  }
}

/* -------------------------------------------------------------- material -- */

export type WaterMaterialOptions = {
  /**
   * How many reflector slots the shader is compiled for. Slots beyond the live
   * reflector count are given a black colour and contribute nothing, so adding
   * or removing a reflector inside the capacity costs no recompile.
   */
  reflectorCapacity: number
  /** Deep water, full daylight. Greener and flatter than night. */
  dayColor?: string
  /** Deep water, full night. Dark blue-teal -- but never black. */
  nightColor?: string
  /** Silty shallows near the bank. */
  shallowColor?: string
  foamColor?: string
  /**
   * Near-field wind chop (see `chop.ts`). On by default. Off compiles the
   * shader without it -- three texture reads and a few dozen ALU a fragment
   * fewer -- for an A/B measurement (`?nofix=waterchop`). Decided at
   * creation; never toggled at runtime, so it never costs a recompile.
   */
  chop?: boolean
  /**
   * Build the SEE-THROUGH variant: alpha at about this value (raised by
   * fresnel and foam, as real water is), for the small patch over the fish
   * pen. Omitted, the water is opaque. Compiled in at creation.
   */
  seeThrough?: number
  /**
   * Build the FLOOR variant, for the horizon sea under the see-through
   * window: inside `uSeeWindow` it shades as a murky silt bed instead of open
   * sea (no whitecaps), so what the fish swim over through the window is a
   * bed, not a second, brighter sea. Compiled in at creation.
   */
  floor?: boolean
}

/**
 * Metres over which the see-through patch fades from fully opaque at its
 * edge (where it meets the opaque water, at the fish pen's fence) to its
 * see-through alpha. Over this band the patch IS the opaque water, pixel for
 * pixel, so there is no seam to see.
 */
export const WINDOW_FEATHER = 3.5

/** Pure mirror of the shader's feather: 1 = opaque (at/after the edge), down to `alpha` inside. */
export function windowAlpha(
  win: { x: number; z: number; r: number; maxZ: number },
  x: number,
  z: number,
  alpha: number,
): number {
  const edge = Math.min(win.r - Math.hypot(x - win.x, z - win.z), win.maxZ - z)
  const t = Math.min(1, Math.max(0, edge / WINDOW_FEATHER))
  const inner = t * t * (3 - 2 * t)
  return 1 + (alpha - 1) * inner
}

export const WATER_COLORS = {
  // Estuary green-teal by day.
  // Sea, not pool: a murky grey-green-blue, like Marine Drive's water under
  // haze. Was '#2d6b74', a saturated teal that read as a swimming pool.
  dayColor: '#3a5759',
  // Night. Measured against the city's #2e2b27 ground: this sits a little
  // below it in luminance so the shoreline still reads, while the fresnel
  // sheen and the sky floor in the shader keep it off black. The client's
  // standing complaint on this project is unreadable night scenes, so treat
  // this as the floor, not a starting point for going darker.
  nightColor: '#142e38',
  shallowColor: '#46564a',
  foamColor: '#dceaf0',
} as const

/** Rounds a live reflector count up to a stable capacity bucket. */
export function reflectorCapacityFor(count: number): number {
  if (count <= 0) return 0
  return Math.min(MAX_REFLECTORS, Math.max(8, Math.ceil(count / 8) * 8))
}

/**
 * One ShaderMaterial for the whole surface. Everything -- swell, normals,
 * shallows, foam, reflections, fog, tone mapping -- happens in here, so the
 * water is a single draw call. No three.js lights are used or needed.
 */
export function createWaterMaterial(options: WaterMaterialOptions): ShaderMaterial {
  const capacity = Math.max(0, Math.min(options.reflectorCapacity, MAX_REFLECTORS))

  const uniforms: Record<string, IUniform> = UniformsUtils.merge([
    UniformsLib.fog,
    {
      uTime: { value: 0 },
      uNight: { value: 1 },
      uAmplitude: { value: 1 },
      uShoreDamp: { value: SHORE_DAMP_DISTANCE },
      uDayColor: { value: new Color(options.dayColor ?? WATER_COLORS.dayColor) },
      uNightColor: { value: new Color(options.nightColor ?? WATER_COLORS.nightColor) },
      uShallowColor: { value: new Color(options.shallowColor ?? WATER_COLORS.shallowColor) },
      uFoamColor: { value: new Color(options.foamColor ?? WATER_COLORS.foamColor) },
      uSkyColor: { value: new Color('#0b1a35') },
      uFoamWidth: { value: 1.4 },
      uShallowDepth: { value: 12 },
      uSheen: { value: 1 },
      uReflectionStrength: { value: 0.3 },
      uStreakLength: { value: 1 },
      uStreakWidth: { value: 1 },
      uStreakMax: { value: 160 },
      /**
       * World y of still water -- the same number the mesh is positioned at.
       * The reflection construction needs heights measured off the WATER, and
       * at eye level the difference between that and height-above-origin is
       * most of the number.
       */
      uWaterLevel: { value: 0 },
      /** Sea swell scale on open water (SEA_SWELLS). 0 is a flat lagoon. */
      uSea: { value: 1 },
    },
  ])

  if (capacity > 0) {
    uniforms.uReflectorPos = { value: Array.from({ length: capacity }, () => new Vector3()) }
    uniforms.uReflectorColor = { value: Array.from({ length: capacity }, () => new Vector3()) }
  }

  const chop = options.chop !== false
  /*
   * Light the waves pick up. Added AFTER the merge on purpose: UniformsUtils
   * clones what it merges, and a cloned texture is a second GPU upload of the
   * same 64 KB.
   *
   * uSunDir / uSunColor: the scene's key light (sun at sunset, moon at night),
   * found and copied in by Backwaters each frame -- what puts a glitter path
   * on the water. uHorizonColor: the haze at the horizon, which is what most
   * of a wave face actually reflects from eye height. uSparkle: the sharp
   * glint, turned down under prefers-reduced-motion.
   */
  uniforms.uSunDir = { value: new Vector3(-0.9, 0.12, -0.4).normalize() }
  uniforms.uSunColor = { value: new Color(0, 0, 0) }
  uniforms.uHorizonColor = { value: new Color('#0b1a35') }
  uniforms.uSparkle = { value: 1 }
  /**
   * The see-through window: (x, z, radius), world metres. The OPAQUE water
   * drops its fragments inside it so the see-through patch drawn there is
   * the only surface. Radius 0 means no window.
   */
  uniforms.uWindow = { value: new Vector3(0, 0, 0) }
  /** The window is clipped to z <= this (the bay mouth; the canal stays opaque). */
  uniforms.uWindowMaxZ = { value: 1e9 }
  /**
   * The same window, as the see-through patch and the floor read it (the
   * opaque water's `uWindow` cuts; this one only shades). Backwaters hands
   * both the opaque material's `uWindow` object, so one write moves all three.
   */
  uniforms.uSeeWindow = { value: new Vector3(0, 0, 0) }
  if (chop) {
    uniforms.uChopTex = { value: chopTexture() }
    uniforms.uChop = { value: 1 }
  }

  const material = new ShaderMaterial({
    uniforms,
    fog: true,
    // The water is seen from above and, in the channel under the bridge, from
    // almost level with it -- so both faces have to shade.
    side: DoubleSide,
    transparent: options.seeThrough !== undefined,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uAmplitude;
      uniform float uShoreDamp;
      uniform float uSea;

      attribute float aShore;

      varying vec3 vWorldPos;
      varying vec2 vSlope;
      varying float vShore;
      /** The live amplitude AFTER shore damping, so the fragment half matches. */
      varying float vDamp;
      /** Sea swell scale here: uSea times exposure (open water only). */
      varying float vSea;

      #include <fog_pars_vertex>

      ${waterGlsl()}
      ${seaGlsl()}
      ${calmGlsl()}

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);

        // Fade the swell out at the bank, so the surface cannot ride up over
        // the revetment and the foam band has something flat to sit on.
        float damp = clamp(aShore / max(uShoreDamp, 0.001), 0.0, 1.0);
        damp = damp * damp * (3.0 - 2.0 * damp);

        // aShore above HORIZON_SHORE marks the horizon plane (Backwaters):
        // four corners km apart cannot carry any swell, so they get none --
        // its sea is shaded per pixel in the fragment shader instead.
        float horizon = step(${f(HORIZON_SHORE * 0.75)}, aShore);

        vec3 wave = canaryWater(worldPos.xz, uTime);
        float amp = uAmplitude * damp * (1.0 - horizon);

        worldPos.y += wave.x * amp;
        // The short swells are handed to the fragment shader instead, which can
        // sample them at screen rate rather than at mesh rate. Taking them out
        // here keeps the total exact -- see DETAIL_FROM in waterSurface.ts.
        vSlope = (wave.yz - canaryWaterDetail(worldPos.xz, uTime)) * amp;
        vDamp = amp;

        // The sea: bigger crested swell, open water only (see SEA_SWELLS).
        float sea = uSea * damp * mix(${f(SEA_INNER)}, 1.0, canarySeaExposure(aShore))
          * canaryCalm(worldPos.xz);
        worldPos.y += canarySeaHeight(worldPos.xz, uTime) * sea * (1.0 - horizon);
        vSea = sea;
        vWorldPos = worldPos.xyz;
        vShore = aShore;

        vec4 mvPosition = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPosition;

        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      uniform float uAmplitude;
      uniform vec3 uDayColor;
      uniform vec3 uNightColor;
      uniform vec3 uShallowColor;
      uniform vec3 uFoamColor;
      uniform vec3 uSkyColor;
      uniform float uFoamWidth;
      uniform float uShallowDepth;
      uniform float uSheen;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uHorizonColor;
      uniform float uSparkle;
      uniform vec3 uWindow;
      uniform float uWindowMaxZ;
      uniform vec3 uSeeWindow;

      varying vec3 vWorldPos;
      varying vec2 vSlope;
      varying float vShore;
      varying float vDamp;
      varying float vSea;
      uniform float uSea;

      #include <fog_pars_fragment>
      // NOTE: do NOT #include <tonemapping_pars_fragment> here. three.js
      // injects it into the fragment PREFIX for every non-raw ShaderMaterial
      // whenever toneMapping !== NoToneMapping, so including it again
      // redefines toneMappingExposure and every tone-map function, and the
      // shader silently fails to compile -- the water renders as nothing.
      // The <tonemapping_fragment> call site below still works: it is the
      // prefix copy that declares it.

      ${waterDetailGlsl()}
      ${seaGlsl()}
      ${reflectionsGlsl(capacity)}
      ${chop ? chopGlsl() : ''}

      // Cheap value noise (sin-free hash, safe at large world coordinates).
      float canaryHash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float canaryNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(canaryHash(i), canaryHash(i + vec2(1.0, 0.0)), u.x),
          mix(canaryHash(i + vec2(0.0, 1.0)), canaryHash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      /**
       * Centimetre-scale ripple, as shading only -- it never moves a vertex, so
       * waterHeightAt on the CPU stays exact for the boats.
       *
       * The two coarse terms (5 m and 3.5 m) carry the whole texture of the
       * daylit surface at any distance. The two fine ones (1.1 m and 0.8 m) are
       * what a visitor standing on the bank actually sees -- from 1.7 m the
       * water three metres away is all capillary ripple -- and they are faded
       * out with 'near' because at fifty metres they are smaller than a pixel
       * and would only alias into a crawling moire.
       */
      vec2 canaryMicroSlope(vec2 p, float t, float near) {
        vec2 coarse = vec2(
          0.013 * cos(p.x * 1.21 + p.y * 0.37 + t * 1.9) +
            0.008 * cos(p.y * 1.77 - p.x * 0.52 - t * 1.3),
          0.013 * cos(p.y * 1.09 - p.x * 0.44 - t * 1.6) +
            0.008 * cos(p.x * 1.91 + p.y * 0.61 + t * 2.2)
        );
        vec2 fine = vec2(
          0.016 * cos(p.x * 5.6 - p.y * 2.3 + t * 3.1) +
            0.011 * cos(p.y * 7.9 + p.x * 3.4 - t * 4.2),
          0.016 * cos(p.y * 5.1 + p.x * 2.7 - t * 2.8) +
            0.011 * cos(p.x * 8.3 - p.y * 3.1 + t * 3.7)
        );
        return coarse + fine * near;
      }

      void main() {
        float eyeDist = distance(cameraPosition, vWorldPos);
        // Pixel footprint in metres: what every high-frequency term below is
        // faded to its average against, so nothing aliases from the air.
        float footprint = length(fwidth(vWorldPos.xz));

        // Low-frequency variation over the sea: two octaves of noise at 85 m
        // and 37 m, slowly drifting. A sum of a few sines repeats; this makes
        // patches of the sea livelier or calmer, so no tile ever looks like
        // the one beside it from the aerial view. 0.35..1.
        vec2 mp = vWorldPos.xz;
        float seaMask = 0.35 + 0.65 * (
          0.6 * canaryNoise(mp * 0.01176 + vec2(uTime * 0.004, 0.0)) +
          0.4 * canaryNoise(vec2(0.8 * mp.x - 0.6 * mp.y, 0.6 * mp.x + 0.8 * mp.y) * 0.027 - vec2(0.0, uTime * 0.006))
        );
        // Close enough that the screen can resolve centimetre ripple.
        float near = 1.0 - smoothstep(8.0, 55.0, eyeDist);
        // Close enough that the metre-scale chop is worth evaluating at all.
        // Past this it is below the sampling rate and reads as noise.
        float detail = 1.0 - smoothstep(55.0, 170.0, eyeDist);

        // The swell: long waves, as before. Drives the far look on its own.
        // The sea swell, per pixel: crisp crests at any mesh density.
        vec3 sea = canarySea(vWorldPos.xz, uTime);
        vec2 swell =
          sea.xy * vSea * seaMask +
          vSlope +
          canaryWaterDetail(vWorldPos.xz, uTime) * vDamp * detail +
          canaryMicroSlope(vWorldPos.xz, uTime, ${chop ? '0.0' : 'near'}) * uAmplitude;

        // The chop: short crossing wind waves near the eye (chop.ts). Replaces
        // the fine sine ripple above, which was too regular to read as water.
        ${
          chop
            ? 'vec4 chop = canaryChop(vWorldPos.xz, uTime, eyeDist);'
            : 'vec4 chop = vec4(0.0);'
        }
        vec2 slope = swell + chop.xy * uAmplitude * mix(0.6, 1.0, seaMask);
        float chopOn = chop.w;
        float crest = chop.z;

        vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));
        vec3 viewDir = normalize(cameraPosition - vWorldPos);

        // Schlick-ish fresnel. This is what stops the night water going black:
        // at grazing angles -- most of a wide aerial frame -- the surface picks
        // up the sky instead of its own body colour.
        float facing = clamp(dot(viewDir, normal), 0.0, 1.0);
        float fresnel = pow(1.0 - facing, 4.0);

        // What each wave face actually mirrors. A face turned towards the eye
        // reflects higher sky; a face turned away reflects the horizon haze,
        // and the back of a wave -- reflecting below the horizon -- picks up
        // the dark far bank. That light/dark split, face by face, is what reads
        // as waves rather than as a tilted sheet.
        vec3 R = reflect(-viewDir, normal);
        vec3 horizon = mix(uHorizonColor, uSkyColor, 0.45 * uNight);
        vec3 skyRefl = mix(horizon, uSkyColor, smoothstep(0.03, 0.5, R.y));
        skyRefl *= mix(1.0, 0.45 + 0.55 * smoothstep(-0.18, 0.02, R.y), chopOn);

        vec3 body = mix(uDayColor, uNightColor, uNight);

        // Silty shallows. Pulled back at night, when you would not see the bed.
        float shallow = 1.0 - clamp(vShore / max(uShallowDepth, 0.001), 0.0, 1.0);
        shallow = shallow * shallow;
        body = mix(body, uShallowColor, shallow * 0.32 * (1.0 - 0.55 * uNight));

        // Sky sheen plus a small unconditional floor, so the darkest patch of
        // water still sits above black and the shoreline reads against it.
        vec3 colour = body
          + skyRefl * fresnel * mix(0.60, 0.42, uNight) * uSheen
          + uSkyColor * 0.14;

        // Light coming up through the thin top of a crest: the greenish-brown
        // of backwater silt, only where the chop is, mostly before dark.
        colour += uShallowColor * smoothstep(0.58, 0.95, crest) * chopOn * mix(0.16, 0.05, uNight);

        // Ripple shading, and the whole texture of the surface by day: without
        // it the daylit estuary rendered as a painted slab with a six percent
        // spread from edge to edge. A facet tilted towards the sky picks up
        // more of it, one tilted away less -- so this is signed along the view
        // azimuth, which is what gives water its light and dark banding rather
        // than a uniform lift. Weighted down at night, where the reflection
        // streaks carry the variation instead.
        //
        // On the SWELL slope only: the chop has its own, physical, banding
        // through skyRefl above, and fed through here its steeper faces just
        // saturate the clamp into a hard two-tone.
        vec2 viewAz = normalize(vec2(cameraPosition.x - vWorldPos.x, cameraPosition.z - vWorldPos.z) + 1e-5);
        // (Lagoon swell only: the sea's steep faces band through skyRefl.)
        float facet = 0.5 + 0.5 * clamp(dot(swell - sea.xy * vSea * seaMask, viewAz) / 0.045, -1.0, 1.0);
        colour += uSkyColor * (facet - 0.25) * mix(0.30, 0.10, uNight) * uSheen * mix(0.55, 1.0, seaMask);

        // The sea's own bands, so the swell reads from the aerial frame too:
        // faces tilted towards the eye lighter, the backs darker, and the
        // crests lifted against the troughs. Not faded with distance -- the
        // swell is 13-34 m long and resolves fine from the air.
        float seaLit = clamp(vSea, 0.0, 1.2) * seaMask;
        float seaFacet = clamp(dot(sea.xy * vSea, viewAz) / 0.07, -1.0, 1.0);
        colour += skyRefl * seaFacet * 0.22 * seaLit * mix(1.0, 0.55, uNight);
        colour *= 1.0 + sea.z * 0.16 * seaLit;

        // Sun (or moon) glint. A broad lobe draws the glitter path towards a
        // low sun; a very tight one, on the chop's faces, is the sparkle.
        // uSunColor is zero when the light is below the horizon (Backwaters).
        float toSun = max(dot(R, uSunDir), 0.0);
        float broad = pow(toSun, 70.0);
        float sharp = pow(toSun, 1100.0);
        colour += uSunColor * (broad * 0.10 + sharp * 5.0 * uSparkle * chopOn) * (0.25 + fresnel);

        // Whitecaps: sparse foam on the sea's highest crests, brightest on the
        // face running downwind, broken up by the chop near the eye and by a
        // slow coarse field far out so they come and go rather than striping.
        float capNoise = 0.5 + 0.5 * sin(vWorldPos.x * 0.83 + vWorldPos.z * 0.61 + uTime * 0.55)
                                   * sin(vWorldPos.z * 1.27 - vWorldPos.x * 0.43 - uTime * 0.41);
        float capField = mix(capNoise, crest, chopOn);
        // Pixel footprint, metres. Where one pixel covers more than the
        // breakup field's detail, the field is replaced by its average and
        // the threshold softened: far whitecaps become a steady fleck of foam
        // along each crest instead of a crawling, aliasing sparkle.
        float capFar = smoothstep(0.6, 3.0, footprint);
        capField = mix(capField, 0.55, capFar);
        vec2 wind = vec2(-0.970143, 0.242536);
        float downwind = clamp(-dot(sea.xy, wind) / 0.12, 0.0, 1.0);
        float whitecap = smoothstep(mix(0.42, 0.5, capFar), 0.92, sea.z) * smoothstep(0.12, 0.6, vSea)
          * smoothstep(mix(0.38, 0.2, capFar), mix(0.8, 0.9, capFar), capField) * (0.5 + 0.7 * downwind)
          * smoothstep(0.3, 0.8, seaMask);
        colour = mix(colour, uFoamColor * mix(0.95, 0.30, uNight), clamp(whitecap * mix(0.7, 0.5, capFar), 0.0, 1.0));

        // The headline: shore lights streaking down the water. Gated on night,
        // because a street lamp throws no visible reflection at noon -- without
        // this the daylit estuary came out brighter than the night one. Only a
        // third of the chop goes in: the streaks should shiver, not shatter.
        colour += canaryReflections(vWorldPos, swell + chop.xy * 0.35 * uAmplitude, cameraPosition, uTime) * uNight;

        /* ---------------------------------------------------------------- *
         * The bank.
         *
         * At 1.7 m this is the whole problem. Two flat colours meeting along a
         * dead-straight line reads as a cut-out, and no amount of wave detail
         * out in the basin fixes it -- the eye goes straight to the join. Three
         * things break it, in order of how much they matter:
         *
         *   1. the water DARKENS into the bank. Against a revetment there is
         *      shadow, less sky to reflect at that angle, and silt in
         *      suspension; a lagoon is never the same colour at the wall as it
         *      is thirty metres out.
         *   2. the foam is a CREST at the top of the run-up, not a gradient
         *      filling a band. A gradient is exactly what reads as a drawn
         *      outline, which is what was here before.
         *   3. the lip ADVANCES AND RETREATS. A still edge is a static edge;
         *      two slow crossing swells run it up and back along the shore, so
         *      the line is never straight for two frames together.
         * ------------------------------------------------------------------ */
        // Surf: on a sea day the wash at the wall is wider and arrives with
        // each swell (sea.z is the swell's phase here, not damped by shore).
        float band = max(uFoamWidth, 0.001) * (1.0 + 0.6 * uSea);

        // Where the water has run to, 0.35 to 1.15 of the band, varying along
        // the shore and in time.
        float surge =
          0.5
          + 0.25 * sin(vWorldPos.x * 0.19 + vWorldPos.z * 0.23 - uTime * 0.52)
          + 0.25 * sin(vWorldPos.z * 0.41 - vWorldPos.x * 0.31 - uTime * 0.83);
        surge = mix(surge, 0.5 + 0.5 * sea.z, 0.55 * clamp(uSea, 0.0, 1.0));
        float lip = band * (0.35 + 0.80 * surge);

        // 1. Darken into the bank. Squared, so it is a soft gradient out in the
        // shallows and a real shadow in the angle itself.
        float contact = 1.0 - smoothstep(0.0, band * 1.6, vShore);
        colour *= mix(1.0, 0.58, contact * contact);

        // 2 and 3. Lace, not a line: a product of two incommensurate ripples,
        // so the crest is broken into fingers rather than running on evenly.
        //    (Value noise, not a product of sines: sin x sin is literally a
        //    checkerboard, and from the air that is exactly what it showed.)
        float laceN =
          0.65 * canaryNoise(vWorldPos.xz * 0.9 + vec2(uTime * 0.21, -uTime * 0.13)) +
          0.35 * canaryNoise(vWorldPos.xz * 2.3 - vec2(uTime * 0.31, uTime * 0.17));
        float lace = smoothstep(0.25, 0.75, laceN) * 1.15 + 0.2;
        // Fade the breakup to its average once a pixel is wider than it, so a
        // distant bank is a soft, even white band instead of a crawling one.
        lace = mix(lace, 0.78, smoothstep(0.25, 1.2, footprint));
        // Near the eye the chop's own crests decide where the lace gathers, so
        // the foam follows the waves that are visibly arriving at the wall.
        lace *= mix(1.0, 0.35 + 1.3 * crest, chopOn);
        float run = (vShore - lip * 0.45) / (lip * 0.55 + 0.03 + footprint * 0.6);
        float foam = exp(-run * run) * lace;
        // And a thin wash right at the wall, so the crest never looks as though
        // it is floating offshore with clear water behind it.
        foam += (1.0 - smoothstep(0.0, lip * 0.5 + 0.05 + footprint * 0.5, vShore)) * 0.5 * lace;
        // Clearly white by day; held back at night so it does not bloom.
        colour = mix(colour, uFoamColor * mix(1.0, 0.5, uNight), clamp(foam * mix(0.62, 0.9, clamp(uSea, 0.0, 1.0)), 0.0, 1.0));

        // Metres inside the see-through window's edge (negative outside).
        float seeEdge = uSeeWindow.z > 0.0
          ? min(uSeeWindow.z - distance(vWorldPos.xz, uSeeWindow.xy), uWindowMaxZ - vWorldPos.z)
          : -1.0;
        ${
          options.floor
            ? `// The bed under the window: silt, mottled, dark -- not open sea.
        float bedIn = smoothstep(-1.0, 1.5, seeEdge);
        float silt = 0.78 + 0.34 * canaryNoise(vWorldPos.xz * 0.55) + 0.12 * canaryNoise(vWorldPos.xz * 2.1);
        vec3 bed = mix(uShallowColor * 0.55 + uDayColor * 0.18, uNightColor * 0.6, uNight) * silt;
        colour = mix(colour, bed, bedIn);`
            : ''
        }
        ${
          options.seeThrough === undefined
            ? `// Inside the see-through window the patch is the surface.
        if (uWindow.z > 0.0 && vWorldPos.z < uWindowMaxZ && distance(vWorldPos.xz, uWindow.xy) < uWindow.z) discard;
        gl_FragColor = vec4(max(colour, vec3(0.0)), 1.0);`
            : `// Murky water: you see a metre or so in looking down, nothing at a
        // grazing angle, and nothing through foam. Fully opaque at the
        // window's edge, fading in over WINDOW_FEATHER, so where it meets the
        // opaque water it is the same surface and no seam shows.
        float seeT = clamp(seeEdge / ${f(WINDOW_FEATHER)}, 0.0, 1.0);
        float seeInner = seeT * seeT * (3.0 - 2.0 * seeT);
        float alpha = clamp(${f(options.seeThrough)} + fresnel * 0.7 + foam * 0.6 + whitecap * 0.6, 0.0, 1.0);
        alpha = mix(1.0, alpha, seeInner);
        gl_FragColor = vec4(max(colour, vec3(0.0)), alpha);`
        }

        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })

  material.name = 'canary-backwaters'
  return material
}
