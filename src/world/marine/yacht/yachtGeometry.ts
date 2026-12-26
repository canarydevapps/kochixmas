/**
 * The luxury boats' geometry: three original stylised yacht DESIGNS (built
 * from lofted hull strips and flat-shaded blocks), repainted and scaled per
 * boat, all merged into THREE skinned meshes shared by every boat.
 *
 *   body    hulls, decks, teak, cushions, superstructure, arches, rails,
 *           screens and dark trim, fenders and lines. Vertex colours.
 *   glass   the cabin windows: saloon glazing and the hull windows. Dark tinted
 *           by day; its material's emissive rises with `night`, so after dark
 *           they read as lit from inside.
 *   lights  accent strips -- cyan underwater-style glow at the waterline and a
 *           pool astern, warm deck courtesy strips, navigation lights.
 *           Additive, so with its material colour at 0 by day it vanishes and
 *           at night it glows.
 *
 * Every vertex carries the index of its boat as a skin index with weight 1, so
 * one bone per boat moves that boat alone (her fenders and lines ride a child
 * bone of their own, n + i, which the renderer scales to nothing while she is
 * away from her berth): independent bobs, one draw call
 * per material. Geometry is in each boat's LOCAL metres (+z bow, +x port,
 * y = 0 the waterline); the bone carries her to the berth.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Matrix4,
  Quaternion,
  TorusGeometry,
  Uint16BufferAttribute,
  Vector3,
} from 'three'
import { blob, box, merge, place, surface, triangleCount, tube, type Part } from '../boats/boatModel'
import { BUOY_AHEAD, LUXURY_BOATS, worldToBoat, type LuxuryBoat, type LuxuryBoatId, type LuxuryDesign, type LuxuryPaint } from './yachtSite'

type V3 = readonly [number, number, number]

/* ============================================================ helpers === */

const UP = new Vector3(0, 1, 0)

/** An open-ended cylinder from a to b. */
function rod(a: V3, b: V3, radius: number, color: string, segments = 5): Part {
  const from = new Vector3(...a)
  const dir = new Vector3(...b).sub(from)
  const length = Math.max(1e-4, dir.length())
  const geometry = new CylinderGeometry(radius, radius, length, segments, 1, true)
  const q = new Quaternion().setFromUnitVectors(UP, dir.normalize())
  geometry.applyMatrix4(new Matrix4().compose(from.clone().addScaledVector(dir, length / 2), q, new Vector3(1, 1, 1)))
  return { geometry, color: new Color(color) }
}

/** Triangles from a flat position list, flat-shaded. */
function fromTriangles(position: number[], color: string): Part {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.computeVertexNormals()
  return { geometry, color: new Color(color) }
}

function sub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
function mean(points: readonly V3[]): V3 {
  const n = points.length
  return [
    points.reduce((s, p) => s + p[0], 0) / n,
    points.reduce((s, p) => s + p[1], 0) / n,
    points.reduce((s, p) => s + p[2], 0) / n,
  ]
}

/** Push quad a b c d as two triangles, wound so the face looks along `out`. */
function pushQuad(into: number[], a: V3, b: V3, c: V3, d: V3, out: V3): void {
  const facing = dot(cross(sub(b, a), sub(c, a)), out) + dot(cross(sub(c, a), sub(d, a)), out)
  if (facing >= 0) into.push(...a, ...b, ...c, ...a, ...c, ...d)
  else into.push(...a, ...c, ...b, ...a, ...d, ...c)
}

/** A single flat quad facing `out`. */
function quad(a: V3, b: V3, c: V3, d: V3, color: string, out: V3): Part {
  const p: number[] = []
  pushQuad(p, a, b, c, d, out)
  return fromTriangles(p, color)
}

/** A hexahedron from 8 corners: bottom ring 0-3, top ring 4-7 in the same order. */
function hexa(c: readonly V3[], color: string): Part {
  const centre = mean(c)
  const faces = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ]
  const p: number[] = []
  for (const f of faces) {
    const q = f.map((i) => c[i])
    pushQuad(p, q[0], q[1], q[2], q[3], sub(mean(q), centre))
  }
  return fromTriangles(p, color)
}

/**
 * A block symmetric about x = `x`: half-widths at back/front of bottom/top, and
 * the z of its back and front at bottom and top, so walls can rake and taper.
 */
type BlockSpec = {
  y0: number
  y1: number
  wb: number
  wbF?: number
  wt: number
  wtF?: number
  zb0: number
  zf0: number
  zb1: number
  zf1: number
  x?: number
}

function blockCorners(s: BlockSpec): V3[] {
  const x = s.x ?? 0
  const wbF = s.wbF ?? s.wb
  const wtF = s.wtF ?? s.wt
  return [
    [x - s.wb, s.y0, s.zb0],
    [x + s.wb, s.y0, s.zb0],
    [x + wbF, s.y0, s.zf0],
    [x - wbF, s.y0, s.zf0],
    [x - s.wt, s.y1, s.zb1],
    [x + s.wt, s.y1, s.zb1],
    [x + wtF, s.y1, s.zf1],
    [x - wtF, s.y1, s.zf1],
  ]
}

function block(s: BlockSpec, color: string): Part {
  return hexa(blockCorners(s), color)
}

type Face = 'port' | 'stbd' | 'front' | 'back'

/** The four corners of a block face as p00, p10, p11, p01 (v along, h up). */
function faceCorners(s: BlockSpec, face: Face): [V3, V3, V3, V3] {
  const c = blockCorners(s)
  switch (face) {
    case 'port':
      return [c[1], c[2], c[6], c[5]]
    case 'stbd':
      return [c[0], c[3], c[7], c[4]]
    case 'front':
      return [c[3], c[2], c[6], c[7]]
    case 'back':
      return [c[0], c[1], c[5], c[4]]
  }
}

function bilinear(q: [V3, V3, V3, V3], v: number, h: number): V3 {
  const lo = [0, 1, 2].map((k) => q[0][k] + (q[1][k] - q[0][k]) * v)
  const hi = [0, 1, 2].map((k) => q[3][k] + (q[2][k] - q[3][k]) * v)
  return [lo[0] + (hi[0] - lo[0]) * h, lo[1] + (hi[1] - lo[1]) * h, lo[2] + (hi[2] - lo[2]) * h]
}

/**
 * A panel lying on a block face, `proud` metres off it: four (v, h) corners in
 * the face's own 0..1 coordinates (v back-to-front or stbd-to-port, h up).
 */
function panel(s: BlockSpec, face: Face, uv: readonly (readonly [number, number])[], color: string, proud = 0.015): Part {
  const q = faceCorners(s, face)
  const centre = mean(blockCorners(s))
  let n = cross(sub(q[1], q[0]), sub(q[3], q[0]))
  if (dot(n, sub(bilinear(q, 0.5, 0.5), centre)) < 0) n = [-n[0], -n[1], -n[2]]
  const len = Math.hypot(n[0], n[1], n[2]) || 1
  const off: V3 = [(n[0] / len) * proud, (n[1] / len) * proud, (n[2] / len) * proud]
  const pts = uv.map(([v, h]) => {
    const p = bilinear(q, v, h)
    return [p[0] + off[0], p[1] + off[1], p[2] + off[2]] as V3
  })
  return quad(pts[0], pts[1], pts[2], pts[3], color, off)
}

/** A rectangular panel on a face: v0..v1 along, h0..h1 up. */
function rectPanel(s: BlockSpec, face: Face, v0: number, v1: number, h0: number, h1: number, color: string, proud = 0.015): Part {
  return panel(s, face, [[v0, h0], [v1, h0], [v1, h1], [v0, h1]], color, proud)
}

/** The same panel on both side faces. */
function sidePanels(s: BlockSpec, uv: readonly (readonly [number, number])[], color: string, proud = 0.015): Part[] {
  return [panel(s, 'port', uv, color, proud), panel(s, 'stbd', uv, color, proud)]
}

/** A run of rail: rods between consecutive points plus stanchions down to `base`. */
function rail(points: readonly V3[], base: (p: V3) => number, color: string, every = 2): Part[] {
  const parts: Part[] = []
  for (let i = 0; i < points.length - 1; i++) parts.push(rod(points[i], points[i + 1], 0.025, color, 4))
  for (let i = 0; i < points.length; i += every) {
    const p = points[i]
    parts.push(rod([p[0], base(p), p[2]], p, 0.02, color, 3))
  }
  return parts
}

/** Flip a part's triangles so its summed normal looks along `out`. */
function orientPart(part: Part, out: V3): Part {
  const pos = part.geometry.getAttribute('position') as BufferAttribute
  let sum = 0
  for (let i = 0; i < pos.count; i += 3) {
    const a: V3 = [pos.getX(i), pos.getY(i), pos.getZ(i)]
    const b: V3 = [pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1)]
    const c: V3 = [pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2)]
    sum += dot(cross(sub(b, a), sub(c, a)), out)
  }
  if (sum >= 0) return part
  for (let i = 0; i < pos.count; i += 3) {
    const x = pos.getX(i + 1)
    const y = pos.getY(i + 1)
    const z = pos.getZ(i + 1)
    pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2))
    pos.setXYZ(i + 2, x, y, z)
  }
  part.geometry.computeVertexNormals()
  return part
}

/* =============================================================== hull === */

type HullSpec = {
  length: number
  beam: number
  draught: number
  /** Sheer height above the waterline at the transom and at the stem. */
  sheerAft: number
  sheerFwd: number
  /** Half-beam at the transom, as a fraction of the widest. */
  transom: number
  /** Keel height at the stem (positive: the forefoot is above the water). */
  forefoot: number
  /** Hard chine height above the waterline. */
  chine: number
  /** How sharp the bow is in plan: smaller is finer. */
  entry?: number
}

/** A hard-chine planing hull: plan, profile and section as functions of u = z / half. */
export class Hull {
  readonly half: number
  readonly spec: HullSpec
  constructor(spec: HullSpec) {
    this.spec = spec
    this.half = spec.length / 2
  }

  /** Half-beam at the sheer, u in [-1 stern, 1 bow]. */
  halfBeam(u: number): number {
    const max = this.spec.beam / 2
    if (u <= -0.15) return max * (1 - (1 - this.spec.transom) * ((-0.15 - u) / 0.85) ** 2)
    const k = Math.min(1, (u + 0.15) / 1.15)
    return max * Math.max(0, 1 - k ** (this.spec.entry ?? 2.2)) ** 0.55
  }

  sheerAt(u: number): number {
    const { sheerAft, sheerFwd } = this.spec
    return sheerAft + (sheerFwd - sheerAft) * Math.max(0, (u + 0.2) / 1.2) ** 1.8
  }

  keelAt(u: number): number {
    const deep = -this.spec.draught
    if (u > 0.35) return deep + (this.spec.forefoot - deep) * ((u - 0.35) / 0.65) ** 1.6
    if (u < -0.55) return deep + 0.55 * this.spec.draught * ((-0.55 - u) / 0.45)
    return deep
  }

  /** Half-width of the hull at height y on station u. */
  halfWidthAt(u: number, y: number): number {
    const beam = this.halfBeam(u)
    const sheer = this.sheerAt(u)
    const keel = this.keelAt(u)
    const chineY = Math.max(this.spec.chine, keel + 0.05)
    const chine = beam * 0.92
    if (y >= chineY) return chine + (beam - chine) * Math.min(1, (y - chineY) / Math.max(0.01, sheer - chineY))
    const k = Math.max(0, Math.min(1, (y - keel) / (chineY - keel)))
    return chine * k ** 0.65
  }

  z(u: number): number {
    return u * this.half
  }
}

const STATIONS = 17

/** One strip of hull side between two height functions, over u0..u1. */
function hullBand(
  hull: Hull,
  side: 1 | -1,
  color: string,
  yLow: (u: number) => number,
  yHigh: (u: number) => number,
  samples: number,
  u0 = -1,
  u1 = 1,
  proud = 0,
  stations = STATIONS,
): Part {
  const rings: [number, number, number][][] = []
  for (let i = 0; i < stations; i++) {
    const u = u0 + ((u1 - u0) * i) / (stations - 1)
    const lo = yLow(u)
    const hi = Math.max(lo, yHigh(u))
    const ring: [number, number, number][] = []
    for (let j = 0; j < samples; j++) {
      const y = hi + ((lo - hi) * j) / (samples - 1)
      ring.push([side * (hull.halfWidthAt(u, y) + proud), y, hull.z(u)])
    }
    rings.push(ring)
  }
  return orientPart(surface(rings, color), [side, 0, 0])
}

type HullPaint = {
  bottom: string
  boot: string
  topsides: string
  /** Optional band of a second colour under the sheer, `upperFrom` deep. */
  upper?: string
  upperFrom?: number
  deck: string
  bootTop: number
}

/** Hull sides in colour bands, the deck, and a transom carrying the same bands. */
function hullParts(hull: Hull, paint: HullPaint): Part[] {
  const parts: Part[] = []
  const bootTop = paint.bootTop
  const drop = paint.upperFrom ?? 0.4
  const upperY = (u: number) => (paint.upper ? hull.sheerAt(u) - drop : hull.sheerAt(u))
  for (const side of [1, -1] as const) {
    parts.push(hullBand(hull, side, paint.bottom, (u) => hull.keelAt(u), () => 0, 4))
    parts.push(hullBand(hull, side, paint.boot, (u) => Math.max(0, hull.keelAt(u)), () => bootTop, 2))
    parts.push(hullBand(hull, side, paint.topsides, (u) => Math.max(bootTop, hull.keelAt(u)), upperY, 3))
    if (paint.upper) parts.push(hullBand(hull, side, paint.upper, upperY, (u) => hull.sheerAt(u), 2))
  }
  // Deck at the sheer, port to starboard, normal up.
  const deck: [number, number, number][][] = []
  for (let i = 0; i < STATIONS; i++) {
    const u = -1 + (2 * i) / (STATIONS - 1)
    const b = hull.halfBeam(u)
    deck.push([
      [b, hull.sheerAt(u), hull.z(u)],
      [-b, hull.sheerAt(u), hull.z(u)],
    ])
  }
  parts.push(orientPart(surface(deck, paint.deck), [0, 1, 0]))
  // Transom: flat bands across the stern section.
  const z = hull.z(-1) - 0.005
  const tBand = (lo: number, hi: number, color: string) => {
    const ring = (side: 1 | -1) => {
      const r: [number, number, number][] = []
      for (let j = 0; j < 3; j++) {
        const y = hi + ((lo - hi) * j) / 2
        r.push([side * hull.halfWidthAt(-1, y), y, z])
      }
      return r
    }
    parts.push(orientPart(surface([ring(1), ring(-1)], color), [0, 0, -1]))
  }
  const sheer = hull.sheerAt(-1)
  tBand(hull.keelAt(-1), 0, paint.bottom)
  tBand(0, bootTop, paint.boot)
  if (paint.upper) {
    tBand(bootTop, sheer - drop, paint.topsides)
    tBand(sheer - drop, sheer, paint.upper)
  } else tBand(bootTop, sheer, paint.topsides)
  return parts
}

/** A strip on both topsides, proud of the hull, over u0..u1 between two heights. */
function hullStrip(hull: Hull, color: string, u0: number, u1: number, lo: (u: number) => number, hi: (u: number) => number, stations = 7): Part[] {
  return ([1, -1] as const).map((side) => hullBand(hull, side, color, lo, hi, 2, u0, u1, 0.018, stations))
}

/**
 * An elongated hull window with rounded ends: centred at height `y(u)`,
 * `height` tall amidships, closing to a third of that at its tips.
 */
function ovalWindow(hull: Hull, color: string, u0: number, u1: number, y: (u: number) => number, height: number): Part[] {
  const mid = (u0 + u1) / 2
  const span = (u1 - u0) / 2
  const shape = (u: number) => 0.35 + 0.65 * Math.sqrt(Math.max(0, 1 - ((u - mid) / span) ** 2))
  return hullStrip(hull, color, u0, u1, (u) => y(u) - (height / 2) * shape(u), (u) => y(u) + (height / 2) * shape(u), 9)
}

/** Fenders on the quay side, and bow and stern lines to the quay points. */
function mooring(hull: Hull, b: LuxuryBoat, fenderZ: readonly number[]): Part[] {
  const parts: Part[] = []
  const side = b.quaySide
  for (const z of fenderZ) {
    const u = z / hull.half
    const y = Math.min(hull.sheerAt(u) - 0.45, 0.95)
    parts.push(tube(0.16, 0.7, PAINT.fender, side * (hull.halfWidthAt(u, y) + 0.18), y, z, 0, 0, 0, 7))
  }
  b.lines.forEach((quay, i) => {
    const u = i === 0 ? -0.78 : 0.7
    const cleat: V3 = [side * (hull.halfBeam(u) - 0.18), hull.sheerAt(u) + 0.08, hull.z(u)]
    const local = worldToBoat(b, quay[0], quay[1], quay[2])
    parts.push(rod(cleat, [local[0], local[1], local[2]], 0.022, PAINT.line, 3))
    parts.push(box(0.22, 0.06, 0.08, PAINT.chrome, cleat[0], cleat[1] - 0.02, cleat[2]))
  })
  return parts
}

/* ============================================================ palette === */

const PAINT = {
  white: '#f4f6f7',
  offWhite: '#e6e9eb',
  greyHull: '#c3c9ce',
  greyLight: '#dadee1',
  graphite: '#3b424a',
  charcoal: '#22282f',
  bottom: '#1a2129',
  navy: '#1b2c47',
  rubLine: '#2a3038',
  teak: '#b07a47',
  teakDark: '#8c5d34',
  cream: '#eadfc8',
  creamShade: '#d8ccb3',
  chrome: '#cfd6dc',
  screen: '#10151b',
  canvas: '#dcdcd6',
  lifebuoy: '#ff6a1a',
  fender: '#f6f6f4',
  line: '#e6dcc5',
  glass: '#1a2632',
  glassBlue: '#1c2d3d',
  underwater: '#35d4ff',
  courtesy: '#ffd8a0',
  navRed: '#ff3a2e',
  navGreen: '#3cff6e',
  mast: '#ffffff',
  /* --- the premium decks (owner, 2026-12-26: "make all the yachts premium") --- */
  /** Teak planks in three tones, black caulk seams between them. */
  teakLight: '#c18a55',
  teakMid: '#a56f3e',
  caulk: '#2b2119',
  /** White leather and its piped seams / shaded plinths. */
  leather: '#f6f3ee',
  leatherShade: '#dcd6cc',
  /** Scatter cushions: deep sea blue and sand. */
  pillowBlue: '#2c4d63',
  pillowSand: '#cfb48a',
  /** Polished stainless: brighter than the fittings' chrome. */
  steel: '#eef2f5',
  /** Warm LED strip, as it reads by day (the additive `courtesy` twin glows over it at night). */
  ledDay: '#ffe7c4',
  /** Clear windscreen glass, faintly blue-green. */
  screenGlass: '#5f8a96',
} as const

/** `moor` is the fenders and lines: their own bone, so they can be hidden when a boat casts off. */
type BoatParts = { body: Part[]; glass: Part[]; lights: Part[]; moor: Part[]; gatePort: Part[]; gateStbd: Part[] }

/** The size a design is modelled at; a boat of another size is scaled from it. */
type Dims = { length: number; beam: number; draught: number }

const DESIGN_DIMS: Record<LuxuryDesign, Dims> = {
  main: { length: 18, beam: 4.4, draught: 1.1 },
  fly: { length: 15, beam: 4, draught: 1.05 },
  modern: { length: 10, beam: 3.4, draught: 0.85 },
}

/** What a design builder returns, in DESIGN metres: parts, its hull, fender stations. */
type DesignParts = {
  body: Part[]
  glass: Part[]
  lights: Part[]
  hull: HullSpec
  fenderZ: readonly number[]
  /** Her boarding gates (`yachtSite` "THE BOARDING GATES"), closed, port and starboard: each drawn on its own bone. */
  gates?: { port: Part[]; stbd: Part[] }
}

/**
 * How each design's gates open, DESIGN metres: `out` outboard first, to clear
 * the fixed bulwark, then `slide` along the boat (+ forward) past it. The
 * renderer scales them with the boat (`luxuryGateTravel`).
 */
export const GATE_TRAVEL: Record<LuxuryDesign, { readonly slide: number; readonly out: number }> = {
  fly: { slide: 1.75, out: 0.12 },
  main: { slide: -1.5, out: 0.13 },
  modern: { slide: -1.5, out: 0.13 },
}

/** A boat's gate travel in her own metres. */
export function luxuryGateTravel(id: LuxuryBoatId): { slide: number; out: number } {
  const b = LUXURY_BOATS.find((x) => x.id === id)!
  const d = DESIGN_DIMS[b.design]
  const t = GATE_TRAVEL[b.design]
  return { slide: t.slide * (b.length / d.length), out: t.out * (b.beam / d.beam) }
}

/** The gates' parts, port and starboard, filled by each design. */
function newGates(): { port: Part[]; stbd: Part[] } {
  return { port: [], stbd: [] }
}

/** Cyan glow strip low on the transom and the aft quarters, plus a pool on the water astern. */
function underwaterLights(hull: Hull, lights: Part[], poolLength: number): void {
  const z = hull.z(-1) - 0.03
  const w = hull.halfWidthAt(-1, 0.16) - 0.15
  lights.push(quad([-w, 0.1, z], [w, 0.1, z], [w, 0.2, z], [-w, 0.2, z], PAINT.underwater, [0, 0, -1]))
  for (const side of [1, -1] as const) lights.push(hullBand(hull, side, PAINT.underwater, () => 0.1, () => 0.17, 2, -0.98, -0.45, 0.02, 5))
  // A soft pool on the water astern: bright at the transom, black (so, being
  // additive, invisible) at its far edge.
  const pool = new BufferGeometry()
  const y = 0.03
  const wp = w + 0.5
  const zf = z - poolLength
  pool.setAttribute('position', new Float32BufferAttribute([-w, y, z, w, y, z, wp, y, zf, -w, y, z, wp, y, zf, -wp, y, zf], 3))
  const c0 = new Color(PAINT.underwater).multiplyScalar(0.55)
  pool.setAttribute('color', new Float32BufferAttribute([c0.r, c0.g, c0.b, c0.r, c0.g, c0.b, 0, 0, 0, c0.r, c0.g, c0.b, 0, 0, 0, 0, 0, 0], 3))
  pool.computeVertexNormals()
  lights.push(orientPart({ geometry: pool, color: c0 }, [0, 1, 0]))
}

/** Port red / starboard green sidelights and a white masthead light. */
function navLights(lights: Part[], sideZ: number, sideY: number, sideX: number, mast: V3): void {
  lights.push(box(0.05, 0.08, 0.16, PAINT.navRed, sideX + 0.03, sideY, sideZ))
  lights.push(box(0.05, 0.08, 0.16, PAINT.navGreen, -sideX - 0.03, sideY, sideZ))
  lights.push(blob(0.06, PAINT.mast, mast[0], mast[1], mast[2], 1, 1, 1, 6, 4))
}

/** A bow rail along both sides of the foredeck, `height` over the sheer. */
function bowRail(hull: Hull, u0: number, u1: number, height: number): Part[] {
  const parts: Part[] = []
  for (const side of [1, -1] as const) {
    const pts: V3[] = []
    for (let i = 0; i <= 6; i++) {
      const u = u0 + ((u1 - u0) * i) / 6
      pts.push([side * Math.max(0.08, hull.halfBeam(u) - 0.14), hull.sheerAt(u) + height, hull.z(u)])
    }
    parts.push(...rail(pts, (p) => hull.sheerAt(p[2] / hull.half), PAINT.chrome, 2))
  }
  return parts
}

/* ===================================================== premium fit-out === */

const UP_V: V3 = [0, 1, 0]

/**
 * Teak laid fore and aft over x0..x1, z0..z1 at height `y`: planks in three
 * tones with thin black caulk seams between them, as vertex colours only (one
 * quad a plank, one a seam). It lies a few millimetres over the deck it
 * covers, so the floor a rider stands on does not move.
 */
function teakDeck(x0: number, x1: number, z0: number, z1: number, y: number, plank = 0.13): Part[] {
  const parts: Part[] = []
  const n = Math.max(2, Math.round((x1 - x0) / plank))
  const w = (x1 - x0) / n
  const seam = 0.014
  const tones = [PAINT.teakLight, PAINT.teak, PAINT.teakMid, PAINT.teak]
  for (let i = 0; i < n; i++) {
    const a = x0 + i * w
    const b = a + w
    const s = i < n - 1 ? b - seam : b
    parts.push(quad([a, y, z0], [s, y, z0], [s, y, z1], [a, y, z1], tones[i % tones.length], UP_V))
    if (s < b) parts.push(quad([s, y, z0], [b, y, z0], [b, y, z1], [s, y, z1], PAINT.caulk, UP_V))
  }
  return parts
}

/** A warm LED strip: a pale-warm strip on the body by day, its additive twin glowing over it at night. */
function ledStrip(body: Part[], lights: Part[], w: number, h: number, d: number, x: number, y: number, z: number): void {
  body.push(box(w, h, d, PAINT.ledDay, x, y, z))
  lights.push(box(w + 0.01, h + 0.01, d + 0.01, PAINT.courtesy, x, y, z))
}

/**
 * A white leather settee on its plinth: `length` along `along`, `depth`
 * across, its FRONT (where knees go) toward `front` on the other axis. Seat
 * cushions split in `cushions` with piped seams, an optional row of back
 * cushions `back` tall at its rear edge, scatter cushions, and a warm LED
 * toe-kick under the front of the plinth. The footprint is exactly the old
 * block's, so the rider rects inset from it stay right.
 */
type SetteeSpec = {
  x: number
  z: number
  floor: number
  /** Top of the seat cushions. */
  seat: number
  length: number
  depth: number
  along: 'x' | 'z'
  front: 1 | -1
  back?: number
  cushions?: number
  pillows?: number
}

function settee(s: SetteeSpec, body: Part[], lights: Part[]): void {
  const n = s.cushions ?? Math.max(1, Math.round(s.length / 0.75))
  const put = (u: number, v: number, lu: number, lv: number, y0: number, y1: number, color: string, into: Part[] = body) => {
    const x = s.along === 'x' ? s.x + u : s.x + v * s.front
    const z = s.along === 'x' ? s.z + v * s.front : s.z + u
    const w = s.along === 'x' ? lu : lv
    const d = s.along === 'x' ? lv : lu
    into.push(box(w, y1 - y0, d, color, x, (y0 + y1) / 2, z))
  }
  const cushion = Math.min(0.14, (s.seat - s.floor) * 0.45)
  // Plinth, its toe recessed 8 cm under the cushions.
  put(0, -0.04, s.length - 0.04, s.depth - 0.08, s.floor, s.seat - cushion, PAINT.leatherShade)
  const gap = 0.03
  const cw = (s.length - gap * (n - 1)) / n
  for (let i = 0; i < n; i++) {
    const u = -s.length / 2 + cw / 2 + i * (cw + gap)
    put(u, 0, cw, s.depth, s.seat - cushion, s.seat, PAINT.leather)
    if (s.back) put(u, -s.depth / 2 + 0.08, cw, 0.16, s.seat, s.seat + s.back, PAINT.leather)
  }
  // Scatter cushions against the back, alternating blue and sand.
  for (let i = 0; i < (s.pillows ?? 0); i++) {
    const u = -s.length / 2 + ((i + 0.5) * s.length) / (s.pillows ?? 1)
    put(u, -s.depth / 2 + 0.24, 0.34, 0.1, s.seat, s.seat + 0.3, i % 2 ? PAINT.pillowSand : PAINT.pillowBlue)
  }
  // Toe-kick LED along the plinth's front foot.
  const toe = s.depth / 2 - 0.08
  const ux = s.along === 'x'
  ledStrip(
    body,
    lights,
    ux ? s.length - 0.12 : 0.02,
    0.03,
    ux ? 0.02 : s.length - 0.12,
    ux ? s.x : s.x + toe * s.front,
    s.floor + 0.05,
    ux ? s.z + toe * s.front : s.z,
  )
}

/** A small table: polished teak top with a stainless edge, on a stainless pedestal and foot. */
function cocktailTable(body: Part[], x: number, z: number, floor: number, top: number, w: number, d: number): void {
  body.push(box(w, 0.04, d, PAINT.teakDark, x, top - 0.02, z))
  body.push(box(w + 0.03, 0.02, d + 0.03, PAINT.steel, x, top - 0.05, z))
  body.push(tube(0.05, top - floor - 0.06, PAINT.steel, x, (floor + top - 0.06) / 2, z, 0, 0, 0, 8))
  body.push(tube(0.2, 0.03, PAINT.steel, x, floor + 0.015, z, 0, 0, 0, 10))
}

/**
 * Stairs at x: `n` teak treads climbing from `y0` to `y1` toward the bow,
 * the lowest at `zLow`, each tread `run` deep and `width` wide, with a white
 * riser under each nose and a warm LED strip along the riser's top.
 */
function stairs(body: Part[], lights: Part[], x: number, zLow: number, y0: number, y1: number, n: number, width: number, run: number): void {
  const rise = (y1 - y0) / (n + 1)
  for (let k = 1; k <= n; k++) {
    const y = y0 + rise * k
    const z = zLow + (k - 1) * run
    body.push(box(width, 0.05, run + 0.04, PAINT.teak, x, y - 0.025, z))
    body.push(box(width - 0.02, rise - 0.05, 0.03, PAINT.white, x, y - 0.05 - (rise - 0.05) / 2, z - run / 2 + 0.02))
    ledStrip(body, lights, width - 0.1, 0.02, 0.012, x, y - 0.075, z - run / 2 + 0.003)
  }
}

/** A polished stainless rail on posts along a bulwark top at |x| = `x`, z0..z1, with a gap round each `gaps` z. */
function bulwarkRail(body: Part[], x: number, base: number, top: number, z0: number, z1: number, gaps: readonly number[] = [], gap = 0.7): void {
  // Split the run at the gaps (boarding stations, where the gates are).
  let runs: [number, number][] = [[z0, z1]]
  for (const g of gaps) {
    runs = runs.flatMap(([a, b]): [number, number][] => {
      if (g + gap <= a || g - gap >= b) return [[a, b]]
      const out: [number, number][] = []
      if (g - gap - a > 0.3) out.push([a, g - gap])
      if (b - (g + gap) > 0.3) out.push([g + gap, b])
      return out
    })
  }
  for (const side of [1, -1] as const) {
    for (const [a, b] of runs) {
      body.push(rod([side * x, top, a], [side * x, top, b], 0.024, PAINT.steel, 6))
      const posts = Math.max(2, Math.round((b - a) / 1.1) + 1)
      for (let i = 0; i < posts; i++) {
        const z = a + ((b - a) * i) / (posts - 1)
        body.push(rod([side * x, base, z], [side * x, top, z], 0.018, PAINT.steel, 4))
      }
    }
  }
}

/** A raked glass windscreen over x -w..w, from (y0, z0) at its foot to (y1, z1) at its head, with a stainless capping. */
function windscreen(body: Part[], glass: Part[], w: number, y0: number, z0: number, y1: number, z1: number): void {
  glass.push(quad([-w, y0, z0], [w, y0, z0], [w * 0.97, y1, z1], [-w * 0.97, y1, z1], PAINT.screenGlass, [0, 0.4, 1]))
  glass.push(quad([-w, y0, z0], [w, y0, z0], [w * 0.97, y1, z1], [-w * 0.97, y1, z1], PAINT.screenGlass, [0, -0.4, -1]))
  body.push(rod([-w * 0.97, y1, z1], [w * 0.97, y1, z1], 0.02, PAINT.steel, 5))
}

/* ========================================================= the main 18 === */

/**
 * The owner's "exactly this, in white" (photo 46): an all-white modern
 * flybridge yacht. Sharp raked bow, three long dark oval hull windows over a
 * thin dark rub line, a white superstructure wrapped in a dark window band
 * with a raked screen, cream sunpads on the foredeck behind a rail, a raised
 * flybridge whose white hardtop stands on slim posts over the helm, a radar
 * arch on it with two white domes and a mast, and an orange lifebuoy on the
 * fly's aft rail. The fly ends at the saloon's aft wall, so the teak cockpit
 * where trip riders stand is open to the sky.
 */
function mainYacht(d: Dims, _paint: LuxuryPaint): DesignParts {
  const hull = new Hull({
    length: d.length,
    beam: d.beam,
    draught: d.draught,
    sheerAft: 1.75,
    sheerFwd: 2.55,
    transom: 0.94,
    forefoot: 0.65,
    chine: 0.15,
    entry: 1.8,
  })
  const H = hull.half
  const body: Part[] = []
  const glass: Part[] = []
  const lights: Part[] = []

  body.push(
    ...hullParts(hull, {
      bottom: PAINT.navy,
      boot: PAINT.white,
      topsides: PAINT.white,
      deck: PAINT.offWhite,
      bootTop: 0.25,
    }),
  )
  // Thin dark rub line low along the topsides, rising with the sheer.
  body.push(...hullStrip(hull, PAINT.rubLine, -1, 0.9, (u) => 0.5 + 0.35 * Math.max(0, u), (u) => 0.56 + 0.35 * Math.max(0, u), 13))
  // Three long dark hull windows, stepping up towards the bow.
  const winY = (u: number) => 1.12 + 0.28 * Math.max(0, u + 0.3)
  glass.push(...ovalWindow(hull, PAINT.glass, -0.62, -0.26, winY, 0.34))
  glass.push(...ovalWindow(hull, PAINT.glass, -0.18, 0.18, winY, 0.34))
  glass.push(...ovalWindow(hull, PAINT.glass, 0.3, 0.52, winY, 0.28))

  /* --- the stern: swim platform, cockpit, aft settee ------------------- */
  const tw = hull.halfBeam(-1)
  const deckAft = hull.sheerAt(-1)
  body.push(box(tw * 2 - 0.1, 0.12, 1.4, PAINT.teak, 0, 0.4, -H - 0.7))
  body.push(box(tw * 2 - 0.3, 0.05, 3.6, PAINT.teak, 0, deckAft + 0.025, -H + 1.8))
  // Premium fit-out (owner, 2026-12-26): planked teak platform and cockpit,
  // lit transom stairs either side, a white leather settee with scatter
  // cushions, a pedestal table, stainless rails, warm LED along the deck
  // edges. The fly deck no longer reaches aft over the cockpit (see below),
  // so the trip riders standing here are under open sky.
  body.push(...teakDeck(-(tw - 0.1), tw - 0.1, -H - 1.38, -H - 0.02, 0.463))
  body.push(...teakDeck(-(tw - 0.16), tw - 0.16, -H + 0.02, -H + 3.58, deckAft + 0.053))
  for (const side of [1, -1] as const) {
    stairs(body, lights, side * (tw - 0.4), -H - 0.9, 0.46, deckAft + 0.05, 3, 0.6, 0.26)
    ledStrip(body, lights, 0.02, 0.03, 3.5, side * (tw - 0.175), deckAft + 0.08, -H + 1.8)
  }
  body.push(box(2.8, 0.5, 0.14, PAINT.leatherShade, 0, deckAft + 0.55, -H + 0.34))
  settee({ x: 0, z: -H + 0.6, floor: deckAft + 0.05, seat: deckAft + 0.44, length: 2.8, depth: 0.6, along: 'x', front: 1, back: 0.34, cushions: 3, pillows: 4 }, body, lights)
  cocktailTable(body, 0, -H + 1.6, deckAft + 0.05, deckAft + 0.72, 1.0, 0.8)
  bulwarkRail(body, tw - 0.1, deckAft + 0.8, deckAft + 1.12, -H + 0.1, -H + 2.1)
  // Cockpit bulwarks, the forward part of each (by the aft deck's boarding
  // station) a gate that slides aft outboard of the rest (`GATE_TRAVEL`).
  const gates = newGates()
  for (const side of [1, -1] as const) {
    body.push(box(0.12, 0.8, 2.16, PAINT.white, side * (tw - 0.1), deckAft + 0.4, -H + 1.08))
    gates[side > 0 ? 'port' : 'stbd'].push(box(0.12, 0.8, 1.45, PAINT.white, side * (tw - 0.1), deckAft + 0.4, -H + 2.875))
  }

  /* --- the saloon, wrapped in a dark window band ----------------------- */
  const y0 = hull.sheerAt(-0.4)
  const saloon: BlockSpec = { y0, y1: 3.55, wb: 1.85, wt: 1.7, wbF: 1.7, wtF: 1.35, zb0: -H + 3.6, zf0: 4.2, zb1: -H + 3.6, zf1: 2.2 }
  body.push(block(saloon, PAINT.white))
  // Side band, deepest amidships and sweeping down into the raked front.
  glass.push(...sidePanels(saloon, [[0.04, 0.38], [0.97, 0.3], [0.99, 0.86], [0.04, 0.86]], PAINT.glass))
  glass.push(rectPanel(saloon, 'back', 0.12, 0.88, 0.04, 0.9, PAINT.glassBlue))
  // The raked screen wraps the front.
  body.push(rectPanel(saloon, 'front', 0.03, 0.97, 0.3, 0.94, PAINT.screen))
  // Walk-round side decks: a chrome rail along each, from cockpit to bow.
  for (const side of [1, -1] as const) {
    const pts: V3[] = []
    for (let i = 0; i <= 6; i++) {
      const u = -0.62 + (0.95 * i) / 6
      pts.push([side * (hull.halfBeam(u) - 0.12), hull.sheerAt(u) + 0.75, hull.z(u)])
    }
    body.push(...rail(pts, (p) => hull.sheerAt(p[2] / H), PAINT.chrome, 2))
  }

  /* --- foredeck: cream sunpads behind the bow rail --------------------- */
  const foreY = hull.sheerAt(0.45)
  const fore: BlockSpec = { y0: hull.sheerAt(0.25), y1: foreY + 0.28, wb: 1.5, wt: 1.4, wbF: 0.95, wtF: 0.8, zb0: 3.8, zf0: 6.8, zb1: 3.8, zf1: 6.5 }
  body.push(block(fore, PAINT.white))
  body.push(box(2.5, 0.18, 2.2, PAINT.cream, 0, fore.y1 + 0.09, 5.0))
  body.push(block({ y0: fore.y1, y1: fore.y1 + 0.45, wb: 1.25, wt: 1.25, zb0: 3.85, zf0: 4.2, zb1: 3.85, zf1: 4.0 }, PAINT.creamShade))
  body.push(box(1.6, 0.16, 1.3, PAINT.cream, 0, fore.y1 + 0.08, 6.9))
  body.push(...bowRail(hull, 0.4, 0.96, 0.7))
  body.push(box(0.3, 0.2, 0.5, PAINT.chrome, 0, hull.sheerAt(0.96) - 0.1, H * 0.96))

  /* --- the flybridge ---------------------------------------------------- */
  const FLY = 3.55
  // Fly deck slab over the saloon. It used to reach 4.2 m aft over the
  // cockpit as its roof, 1.75 m over the sole: the trip riders' heads were in
  // it and the chase camera looked through it (owner, 2026-12-26: "top
  // portion remove ... can't see anything and head is missing"). Now it
  // stops at the saloon's aft wall, and the cockpit is under open sky.
  const FLY_AFT = -H + 3.6
  body.push(block({ y0: FLY, y1: FLY + 0.16, wb: 1.95, wt: 1.95, wbF: 1.5, wtF: 1.45, zb0: FLY_AFT, zf0: 2.4, zb1: FLY_AFT, zf1: 2.2 }, PAINT.white))
  // White bulwark round the fly's forward half, a low dark screen on its
  // nose and a raked glass windscreen over that.
  const cowl: BlockSpec = { y0: FLY + 0.16, y1: FLY + 0.85, wb: 1.9, wt: 1.82, wbF: 1.45, wtF: 1.2, zb0: -2.2, zf0: 2.2, zb1: -2.2, zf1: 1.2 }
  body.push(block(cowl, PAINT.white))
  body.push(rectPanel(cowl, 'front', 0.1, 0.9, 0.6, 0.98, PAINT.screen))
  windscreen(body, glass, 1.12, FLY + 0.85, 1.15, FLY + 1.17, 0.85)
  body.push(box(1.0, 0.45, 0.7, PAINT.offWhite, 0.6, FLY + 1.08, -0.5))
  settee({ x: -0.2, z: -1.6, floor: FLY + 0.85, seat: FLY + 1.23, length: 1.8, depth: 0.6, along: 'x', front: 1, back: 0.35, cushions: 2 }, body, lights)
  // Aft fly, over the saloon: planked teak, a white leather L-settee with
  // scatter cushions, a pedestal table.
  body.push(...teakDeck(-1.72, 1.72, FLY_AFT + 0.08, -2.22, FLY + 0.163))
  settee({ x: 0, z: FLY_AFT + 0.4, floor: FLY + 0.16, seat: FLY + 0.56, length: 3.3, depth: 0.6, along: 'x', front: 1, back: 0.34, cushions: 4, pillows: 4 }, body, lights)
  settee({ x: -1.45, z: (FLY_AFT + 1.0 - 2.3) / 2, floor: FLY + 0.16, seat: FLY + 0.56, length: -2.3 - FLY_AFT - 1.0, depth: 0.6, along: 'z', front: 1, back: 0.3, cushions: 2 }, body, lights)
  cocktailTable(body, 0.1, -3.6, FLY + 0.16, FLY + 0.72, 1.0, 0.8)
  // Aft and side rails in polished stainless, the orange lifebuoy on the aft rail.
  const RAIL = FLY + 1.0
  const RAIL_AFT = FLY_AFT + 0.05
  for (const side of [1, -1] as const) body.push(rod([side * 1.9, RAIL, RAIL_AFT], [side * 1.9, RAIL, -2.2], 0.025, PAINT.steel, 6))
  body.push(rod([-1.9, RAIL, RAIL_AFT], [1.9, RAIL, RAIL_AFT], 0.025, PAINT.steel, 6))
  for (const x of [-1.9, -0.6, 0.6, 1.9]) body.push(rod([x, FLY + 0.16, RAIL_AFT], [x, RAIL, RAIL_AFT], 0.02, PAINT.steel, 4))
  for (const side of [1, -1] as const) body.push(rod([side * 1.9, FLY + 0.16, -3.7], [side * 1.9, RAIL, -3.7], 0.02, PAINT.steel, 4))
  body.push(place(new TorusGeometry(0.32, 0.075, 4, 10), PAINT.lifebuoy, 1.15, FLY + 0.6, RAIL_AFT + 0.08))
  // Hardtop: a white roof on slim posts over the helm only (it used to run
  // aft over the whole fly too).
  const TOP = FLY + 2.25
  body.push(block({ y0: TOP, y1: TOP + 0.12, wb: 1.78, wt: 1.74, wbF: 1.6, wtF: 1.55, zb0: -2.3, zf0: 0.6, zb1: -2.2, zf1: 0.4 }, PAINT.white))
  for (const side of [1, -1] as const) {
    body.push(rod([side * 1.82, FLY + 0.85, 0.4], [side * 1.6, TOP, 0.2], 0.035, PAINT.white, 4))
    body.push(rod([side * 1.85, FLY + 0.85, -1.9], [side * 1.68, TOP, -2.0], 0.035, PAINT.white, 4))
  }
  // Radar arch at the hardtop's aft end: two white domes and a mast.
  const ARCH = TOP + 0.12
  const AZ = -2.2
  body.push(block({ y0: ARCH, y1: ARCH + 0.35, wb: 1.1, wt: 0.85, zb0: AZ + 0.05, zf0: AZ + 1.25, zb1: AZ + 0.25, zf1: AZ + 0.95 }, PAINT.white))
  for (const x of [-0.55, 0.55]) {
    body.push(tube(0.07, 0.2, PAINT.white, x, ARCH + 0.45, AZ + 0.6))
    body.push(blob(0.3, PAINT.white, x, ARCH + 0.65, AZ + 0.6, 1, 0.75, 1, 8, 5))
  }
  body.push(rod([0, ARCH + 0.35, AZ + 0.45], [0, ARCH + 1.15, AZ + 0.55], 0.04, PAINT.white, 4))
  body.push(box(0.9, 0.04, 0.04, PAINT.white, 0, ARCH + 1.0, AZ + 0.53))
  for (const x of [-0.9, 0.9]) body.push(tube(0.016, 0.8, PAINT.chrome, x, ARCH + 0.8, AZ + 0.35))

  /* --- night accents ---------------------------------------------------- */
  underwaterLights(hull, lights, 3.2)
  // A warm strip along the top of the saloon's aft wall, over the cockpit.
  ledStrip(body, lights, 3.4, 0.03, 0.03, 0, FLY - 0.04, FLY_AFT - 0.02)
  lights.push(box(2.8, 0.02, 2.6, PAINT.courtesy, 0, TOP - 0.012, -0.85))
  lights.push(box(tw * 2 - 0.3, 0.03, 0.04, PAINT.courtesy, 0, 0.33, -H - 1.4))
  for (const side of [1, -1] as const) lights.push(box(0.03, 0.04, 3.2, PAINT.courtesy, side * (tw - 0.17), deckAft + 0.6, -H + 1.8))
  navLights(lights, 2.0, FLY + 0.9, 1.75, [0, ARCH + 1.2, AZ + 0.55])

  return { body, glass, lights, hull: hull.spec, fenderZ: [-5.2, -0.5, 4.2], gates }
}

/* ===================================================== the flybridge 15 === */

/**
 * After the owner's first photo (38): a white flybridge motor yacht -- long
 * white hull, a dark window band along it, saloon glazing, and a raised
 * flybridge open to the sky (its bimini came off on 2026-12-26: the trip
 * riders up there were under it), teak-planked, in white leather.
 */
function flybridgeYacht(d: Dims, paint: LuxuryPaint): DesignParts {
  const hull = new Hull({
    length: d.length,
    beam: d.beam,
    draught: d.draught,
    sheerAft: 1.5,
    sheerFwd: 2.2,
    transom: 0.9,
    forefoot: 0.4,
    chine: 0.12,
  })
  const H = hull.half
  const body: Part[] = []
  const glass: Part[] = []
  const lights: Part[] = []

  body.push(
    ...hullParts(
      hull,
      paint === 'navy'
        ? { bottom: PAINT.bottom, boot: PAINT.white, topsides: PAINT.navy, upper: PAINT.white, upperFrom: 0.38, deck: PAINT.offWhite, bootTop: 0.2 }
        : { bottom: PAINT.navy, boot: PAINT.chrome, topsides: PAINT.white, deck: PAINT.offWhite, bootTop: 0.2 },
    ),
  )
  // The long dark hull band, tapering up towards the bow.
  glass.push(...hullStrip(hull, PAINT.glass, -0.5, 0.5, (u) => 0.92 + 0.18 * (u + 0.5), (u) => 1.2 + 0.32 * (u + 0.5)))

  const tw = hull.halfBeam(-1)
  const deckAft = hull.sheerAt(-1)
  body.push(box(tw * 2 - 0.2, 0.1, 1.2, PAINT.teak, 0, 0.36, -H - 0.6))
  body.push(box(tw * 2 - 0.3, 0.05, 3.6, PAINT.teak, 0, deckAft + 0.025, -H + 1.8))
  // Premium fit-out (owner, 2026-12-26): planked teak, lit transom stairs, a
  // white leather settee and a pedestal table in the cockpit, warm LED along
  // the deck edges.
  body.push(...teakDeck(-(tw - 0.15), tw - 0.15, -H - 1.18, -H - 0.02, 0.413))
  body.push(...teakDeck(-(tw - 0.16), tw - 0.16, -H + 0.02, -H + 3.58, deckAft + 0.053))
  for (const side of [1, -1] as const) {
    stairs(body, lights, side * (tw - 0.4), -H - 0.85, 0.41, deckAft + 0.05, 3, 0.55, 0.25)
    ledStrip(body, lights, 0.02, 0.03, 3.5, side * (tw - 0.175), deckAft + 0.08, -H + 1.8)
  }
  body.push(box(2.8, 0.45, 0.14, PAINT.leatherShade, 0, deckAft + 0.52, -H + 0.25))
  settee({ x: 0, z: -H + 0.5, floor: deckAft + 0.05, seat: deckAft + 0.42, length: 2.8, depth: 0.55, along: 'x', front: 1, back: 0.3, cushions: 3, pillows: 3 }, body, lights)
  cocktailTable(body, 0, -H + 1.9, deckAft + 0.05, deckAft + 0.72, 0.9, 0.7)
  // Cockpit bulwarks: the aft part of each a gate that slides forward,
  // outboard of the fixed part (`GATE_TRAVEL`).
  const gates = newGates()
  for (const side of [1, -1] as const) {
    body.push(box(0.12, 0.75, 1.7, PAINT.white, side * (tw - 0.1), deckAft + 0.37, -H + 2.75))
    gates[side > 0 ? 'port' : 'stbd'].push(box(0.12, 0.75, 1.9, PAINT.white, side * (tw - 0.1), deckAft + 0.37, -H + 0.95))
  }

  const y0 = hull.sheerAt(-0.4)
  const saloon: BlockSpec = { y0, y1: 3.45, wb: 1.85, wt: 1.72, wbF: 1.75, wtF: 1.5, zb0: -H + 3.6, zf0: 3.0, zb1: -H + 3.6, zf1: 1.7 }
  body.push(block(saloon, PAINT.white))
  glass.push(...sidePanels(saloon, [[0.04, 0.35], [0.9, 0.35], [0.97, 0.86], [0.04, 0.86]], PAINT.glass))
  body.push(rectPanel(saloon, 'front', 0.06, 0.94, 0.35, 0.92, PAINT.screen))
  glass.push(rectPanel(saloon, 'back', 0.15, 0.85, 0.04, 0.88, PAINT.glassBlue))

  const fore: BlockSpec = {
    y0: hull.sheerAt(0.3),
    y1: hull.sheerAt(0.3) + 0.35,
    wb: 1.45,
    wt: 1.3,
    wbF: 0.9,
    wtF: 0.75,
    zb0: 2.8,
    zf0: 5.2,
    zb1: 2.8,
    zf1: 4.9,
  }
  body.push(block(fore, PAINT.white))
  body.push(box(1.9, 0.14, 1.6, PAINT.cream, 0, fore.y1 + 0.07, 3.7))
  body.push(...bowRail(hull, 0.3, 0.92, 0.65))
  body.push(box(0.26, 0.18, 0.45, PAINT.chrome, 0, hull.sheerAt(0.95) - 0.1, H * 0.95))

  // Flybridge: deck slab over the saloon reaching back over the cockpit, a
  // white console with a small black screen behind a glass windscreen, a helm
  // seat and a companion bench, and aft of them an OPEN SUN DECK under the sky
  // with a settee across its aft rail. Trip riders ride up here (`yachtSite`
  // `FLYBRIDGE_DECK.sunDeck`): the deck between the settee and the bench is
  // kept clear of furniture, and nothing at all stands over it or its
  // walkways, so the sky -- and a follow camera behind the rider -- is never
  // under canvas.
  // 1.9 m of headroom over the cockpit sole (1.55) below.
  const FLY = 3.45
  // The fly slab: straight-sided (half-beam 1.9) the length of the sun deck,
  // so its bulwarks stand ON its edge with no daylight under them (the one
  // tapered slab left them overhanging open air by up to 0.25 m forward),
  // then tapering forward round the console. The blocks share their joint.
  body.push(block({ y0: FLY, y1: FLY + 0.15, wb: 1.9, wt: 1.9, zb0: -H + 1.4, zf0: -0.3, zb1: -H + 1.4, zf1: -0.3 }, PAINT.white))
  body.push(block({ y0: FLY, y1: FLY + 0.15, wb: 1.9, wt: 1.9, wbF: 1.6, wtF: 1.55, zb0: -0.3, zf0: 1.9, zb1: -0.3, zf1: 1.6 }, PAINT.white))
  const cowl: BlockSpec = { y0: FLY + 0.15, y1: FLY + 0.75, wb: 1.75, wt: 1.6, wbF: 1.5, wtF: 1.2, zb0: -0.6, zf0: 1.6, zb1: -0.4, zf1: 0.6 }
  body.push(block(cowl, PAINT.white))
  body.push(rectPanel(cowl, 'front', 0.1, 0.9, 0.55, 0.98, PAINT.screen))
  body.push(box(0.9, 0.5, 0.7, PAINT.offWhite, 0.55, FLY + 0.4, -1.0))
  // Planked teak over the whole sun deck (3 mm proud: the floor riders stand on).
  body.push(...teakDeck(-1.8, 1.8, -H + 1.5, -0.62, FLY + 0.153))
  // Companion bench behind the helm, narrow enough to walk past either end:
  // white leather, its back to the sun deck.
  settee({ x: -0.2, z: -2.0, floor: FLY + 0.15, seat: FLY + 0.51, length: 1.2, depth: 0.6, along: 'x', front: 1, back: 0.3, cushions: 2 }, body, lights)
  // Aft settee across the rail, facing forward over the sun deck: white
  // leather with scatter cushions.
  body.push(box(3.0, 0.32, 0.12, PAINT.leatherShade, 0, FLY + 0.71, -H + 2.0))
  settee({ x: 0, z: -H + 2.3, floor: FLY + 0.15, seat: FLY + 0.55, length: 3.0, depth: 0.6, along: 'x', front: 1, back: 0.3, cushions: 4, pillows: 4 }, body, lights)
  // Warm LED along the foot of the sun deck's bulwarks.
  for (const side of [1, -1] as const) ledStrip(body, lights, 0.015, 0.02, H - 2.0, side * 1.8, FLY + 0.17, (-H + 1.5 - 0.5) / 2)
  // A raked glass windscreen over the console's dark screen.
  windscreen(body, glass, 1.15, FLY + 0.75, 0.55, FLY + 1.05, 0.3)
  // Sun-deck bulwarks ON the slab's edge (their foot 5 cm into it: no crack),
  // a chrome rail over them on stanchions (it used to float with none), and
  // in each side the BOARDING GATE: the run beside the boarding station
  // (z -4.9..-3.1) -- bulwark, rail and two posts -- on its own bone, which
  // steps out and slides it forward along the fixed run.
  const RAIL_Y = FLY + 0.95
  const bulwark = (side: 1 | -1, z0: number, z1: number) => box(0.08, 0.5, z1 - z0, PAINT.white, side * 1.86, FLY + 0.35, (z0 + z1) / 2)
  for (const side of [1, -1] as const) {
    body.push(bulwark(side, -H + 1.4, -4.88), bulwark(side, -3.12, -0.3))
    body.push(rod([side * 1.86, RAIL_Y, -H + 1.45], [side * 1.86, RAIL_Y, -4.9], 0.025, PAINT.chrome, 4))
    body.push(rod([side * 1.86, RAIL_Y, -3.1], [side * 1.86, RAIL_Y, -0.3], 0.025, PAINT.chrome, 4))
    for (const z of [-H + 1.45, -5.0, -3.0, -1.65, -0.35]) body.push(rod([side * 1.86, FLY + 0.55, z], [side * 1.86, RAIL_Y, z], 0.02, PAINT.chrome, 3))
    const g = gates[side > 0 ? 'port' : 'stbd']
    g.push(bulwark(side, -4.9, -3.1))
    g.push(rod([side * 1.86, RAIL_Y, -4.88], [side * 1.86, RAIL_Y, -3.12], 0.025, PAINT.chrome, 4))
    for (const z of [-4.8, -3.2]) g.push(rod([side * 1.86, FLY + 0.55, z], [side * 1.86, RAIL_Y, z], 0.02, PAINT.chrome, 3))
  }
  // The aft rail across the fly's stern, on three posts from the deck.
  body.push(rod([-1.86, RAIL_Y, -H + 1.45], [1.86, RAIL_Y, -H + 1.45], 0.025, PAINT.chrome, 4))
  for (const x of [-0.9, 0, 0.9]) body.push(rod([x, FLY + 0.1, -H + 1.45], [x, RAIL_Y, -H + 1.45], 0.02, PAINT.chrome, 3))
  // No bimini any more (owner, 2026-12-26: "top portion remove"): nothing
  // stands over the sun deck or its walkways, only a slim radar mast on the
  // console, forward of them all.
  const MAST = FLY + 2.55
  body.push(rod([0, FLY + 0.75, -0.15], [0, MAST, -0.3], 0.05, PAINT.white, 5))
  body.push(blob(0.22, PAINT.white, 0, MAST + 0.08, -0.3, 1, 0.5, 1, 8, 4))

  underwaterLights(hull, lights, 2.6)
  lights.push(box(3.4, 0.03, 0.05, PAINT.courtesy, 0, FLY - 0.02, -H + 1.45))
  lights.push(box(tw * 2 - 0.3, 0.03, 0.04, PAINT.courtesy, 0, 0.29, -H - 1.2))
  navLights(lights, 1.9, FLY + 0.8, 1.6, [0, MAST + 0.4, -0.3])

  return { body, glass, lights, hull: hull.spec, fenderZ: [-4.5, 0, 3.6], gates }
}

/* ========================================================= the sport 10 === */

/**
 * After the owner's second photo (39), at 10 m: an angular light-grey hull
 * with dark window strips, black glazing on a low deckhouse, a teak swim
 * platform and aft deck, white leather pads round a pedestal table. Her dark
 * hardtop arch came off on 2026-12-26 (owner: "this yacht top portion
 * remove ... head is missing"): the cockpit, where trip riders stand, is
 * open to the sky; a glass windscreen and a radar dome sit on the deckhouse.
 */
function sportYacht(d: Dims, paint: LuxuryPaint): DesignParts {
  const hull = new Hull({
    length: d.length,
    beam: d.beam,
    draught: d.draught,
    sheerAft: 1.25,
    sheerFwd: 1.7,
    transom: 0.95,
    forefoot: 0.35,
    chine: 0.1,
  })
  const H = hull.half
  const body: Part[] = []
  const glass: Part[] = []
  const lights: Part[] = []

  body.push(
    ...hullParts(
      hull,
      paint === 'navy'
        ? { bottom: PAINT.bottom, boot: PAINT.white, topsides: PAINT.navy, upper: PAINT.white, upperFrom: 0.22, deck: PAINT.offWhite, bootTop: 0.2 }
        : { bottom: PAINT.bottom, boot: PAINT.graphite, topsides: PAINT.greyHull, upper: PAINT.greyLight, upperFrom: 0.22, deck: PAINT.offWhite, bootTop: 0.2 },
    ),
  )
  // Angular hull window strips: a long low one and a rising wedge forward.
  glass.push(...hullStrip(hull, PAINT.glass, -0.45, 0.05, () => 0.62, (u) => 0.8 + 0.1 * (u + 0.45)))
  glass.push(...hullStrip(hull, PAINT.glass, 0.12, 0.42, (u) => 0.74 + 0.4 * (u - 0.12), (u) => 0.92 + 0.6 * (u - 0.12)))

  const tw = hull.halfBeam(-1)
  const deckAft = hull.sheerAt(-1)
  body.push(box(tw * 2 - 0.1, 0.1, 1.2, PAINT.teak, 0, 0.34, -H - 0.6))
  body.push(box(tw * 2 - 0.3, 0.05, 4.4, PAINT.teak, 0, deckAft + 0.025, -H + 2.2))
  // Premium fit-out (owner, 2026-12-26): planked teak on the swim platform and
  // the cockpit sole, white leather sunpad and U-lounge round a pedestal table,
  // leather helm chairs, stainless rails, a glass windscreen, warm LED strips
  // along the toe-kicks, the deck edges and the transom stair risers -- and
  // NO hardtop: the cockpit is open to the sky, so a rider's head and the
  // chase camera behind them never meet a roof (owner: "this yacht top
  // portion remove ... can't see anything and head is missing").
  body.push(...teakDeck(-(tw - 0.1), tw - 0.1, -H - 1.18, -H - 0.02, 0.393))
  body.push(...teakDeck(-(tw - 0.16), tw - 0.16, -H + 0.02, -H + 4.38, deckAft + 0.053))
  for (const side of [1, -1] as const) {
    stairs(body, lights, side * (tw - 0.36), -H - 0.95, 0.39, deckAft + 0.05, 3, 0.55, 0.25)
    ledStrip(body, lights, 0.02, 0.03, 4.3, side * (tw - 0.155), deckAft + 0.08, -H + 2.2)
  }
  bulwarkRail(body, tw - 0.08, deckAft + 0.5, deckAft + 0.86, -H + 0.08, -H + 2.9)
  const gates = newGates()
  // Leather sunpad aft, a U-lounge ahead of it round the table (the cross
  // seat's back to the sunpad), leather helm chairs before the deckhouse.
  // Footprints are the old cream blocks'.
  settee({ x: 0, z: -H + 0.75, floor: deckAft + 0.05, seat: deckAft + 0.29, length: 2.5, depth: 1.3, along: 'x', front: -1, cushions: 2 }, body, lights)
  settee({ x: 0, z: -H + 1.75, floor: deckAft + 0.05, seat: deckAft + 0.38, length: 2.5, depth: 0.5, along: 'x', front: 1, back: 0.37, cushions: 3, pillows: 3 }, body, lights)
  for (const side of [1, -1] as const) {
    settee({ x: side * 1.1, z: -H + 2.65, floor: deckAft + 0.05, seat: deckAft + 0.38, length: 1.3, depth: 0.5, along: 'z', front: side > 0 ? -1 : 1, back: 0.32, cushions: 2 }, body, lights)
    // Side bulwark; its forward part (by the cockpit's boarding station) a gate that slides aft outboard of the rest.
    body.push(box(0.12, 0.5, 2.95, PAINT.greyLight, side * (tw - 0.08), deckAft + 0.25, -H + 1.475))
    gates[side > 0 ? 'port' : 'stbd'].push(box(0.12, 0.5, 1.45, PAINT.greyLight, side * (tw - 0.08), deckAft + 0.25, -H + 3.675))
  }
  cocktailTable(body, 0, -H + 2.65, deckAft + 0.05, deckAft + 0.625, 0.8, 0.7)
  for (const x of [-0.55, 0.55]) {
    settee({ x, z: -0.5, floor: deckAft + 0.05, seat: deckAft + 0.525, length: 0.6, depth: 0.6, along: 'x', front: 1, back: 0.42, cushions: 1 }, body, lights)
  }

  // Angular deckhouse with big black glazing and a raked black screen.
  const y0 = hull.sheerAt(-0.1)
  const house: BlockSpec = { y0, y1: y0 + 0.95, wb: 1.5, wt: 1.35, wbF: 1.15, wtF: 0.9, zb0: -0.1, zf0: 2.6, zb1: -0.1, zf1: 1.2 }
  body.push(block(house, PAINT.offWhite))
  glass.push(...sidePanels(house, [[0.05, 0.2], [0.8, 0.2], [0.95, 0.85], [0.05, 0.85]], PAINT.glass))
  body.push(rectPanel(house, 'front', 0.05, 0.95, 0.15, 0.92, PAINT.screen))
  // Glass doors from the cockpit into the deckhouse.
  glass.push(rectPanel(house, 'back', 0.2, 0.8, 0.05, 0.9, PAINT.glassBlue))
  const fore: BlockSpec = { y0: hull.sheerAt(0.4), y1: hull.sheerAt(0.4) + 0.2, wb: 1.1, wt: 1.0, wbF: 0.6, wtF: 0.5, zb0: 2.6, zf0: 4.2, zb1: 2.6, zf1: 4.0 }
  body.push(block(fore, PAINT.offWhite))
  body.push(box(1.6, 0.12, 1.2, PAINT.cream, 0, fore.y1 + 0.06, 3.2))
  // No hardtop (it roofed the cockpit at head height): a raked glass
  // windscreen on the deckhouse roof's leading edge instead, and a short
  // radar mast with its dome on the roof, well forward of the cockpit.
  const ROOF = y0 + 0.95
  windscreen(body, glass, 0.84, ROOF, 1.15, ROOF + 0.3, 0.82)
  body.push(rod([0, ROOF, 0.45], [0, ROOF + 0.45, 0.4], 0.035, PAINT.white, 5))
  body.push(blob(0.2, PAINT.white, 0, ROOF + 0.52, 0.4, 1, 0.5, 1, 8, 4))
  body.push(...bowRail(hull, 0.45, 0.93, 0.4))

  underwaterLights(hull, lights, 2.0)
  lights.push(box(tw * 2 - 0.3, 0.03, 0.04, PAINT.courtesy, 0, 0.27, -H - 1.2))
  navLights(lights, 1.2, hull.sheerAt(0.25) + 0.1, hull.halfBeam(0.25) - 0.02, [0, ROOF + 0.68, 0.4])

  return { body, glass, lights, hull: hull.spec, fenderZ: [-2.8, 1.4], gates }
}

/* ============================================================ the build === */

const DESIGNS: Record<LuxuryDesign, { dims: Dims; build: (d: Dims, paint: LuxuryPaint) => DesignParts }> = {
  main: { dims: DESIGN_DIMS.main, build: mainYacht },
  fly: { dims: DESIGN_DIMS.fly, build: flybridgeYacht },
  modern: { dims: DESIGN_DIMS.modern, build: sportYacht },
}

/** Design metres to the boat's own: length and height by one factor, beam by another. */
function scaleParts(parts: readonly Part[], k: number, kb: number): Part[] {
  if (k === 1 && kb === 1) return [...parts]
  const m = new Matrix4().makeScale(kb, k, k)
  for (const part of parts) part.geometry.applyMatrix4(m)
  return [...parts]
}

/** A swinging mooring: a buoy ahead of the bow and its pennant to the stem. */
function buoyMooring(hull: Hull): Part[] {
  const H = hull.half
  const buoy: V3 = [0, 0.2, H + BUOY_AHEAD]
  const stem: V3 = [0, hull.sheerAt(0.96) + 0.05, H * 0.96]
  return [
    blob(0.38, PAINT.white, buoy[0], buoy[1], buoy[2], 1, 0.75, 1, 8, 5),
    tube(0.4, 0.08, PAINT.lifebuoy, buoy[0], buoy[1] - 0.1, buoy[2], 0, 0, 0, 8),
    rod(stem, [buoy[0], buoy[1] + 0.25, buoy[2]], 0.025, PAINT.line, 3),
  ]
}

export type LuxuryFleetGeometry = {
  body: BufferGeometry
  glass: BufferGeometry
  lights: BufferGeometry
  /** Triangles per boat, in `LUXURY_BOATS` order. */
  trianglesPerBoat: number[]
}

/** Tag every vertex of a merged boat with its bone (skin index, weight 1). */
function skinned(geometry: BufferGeometry, bone: number): BufferGeometry {
  const n = geometry.getAttribute('position').count
  const index = new Uint16Array(n * 4)
  const weight = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    index[i * 4] = bone
    weight[i * 4] = 1
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(index, 4))
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weight, 4))
  return geometry
}

const ATTRIBUTES = ['position', 'normal', 'color', 'skinIndex', 'skinWeight'] as const

/** Concatenate geometries that all carry position/normal/color/skinIndex/skinWeight. */
function concat(list: readonly BufferGeometry[]): BufferGeometry {
  const out = new BufferGeometry()
  for (const name of ATTRIBUTES) {
    const size = list[0].getAttribute(name).itemSize
    const total = list.reduce((s, g) => s + g.getAttribute(name).count, 0) * size
    const isIndex = name === 'skinIndex'
    const array = isIndex ? new Uint16Array(total) : new Float32Array(total)
    let at = 0
    for (const g of list) {
      const src = (g.getAttribute(name) as BufferAttribute).array
      if (isIndex) (array as Uint16Array).set(src as Uint16Array, at)
      else (array as Float32Array).set(src as Float32Array, at)
      at += src.length
    }
    out.setAttribute(name, isIndex ? new Uint16BufferAttribute(array, size) : new BufferAttribute(array, size))
  }
  for (const g of list) g.dispose()
  return out
}

function boatParts(id: LuxuryBoatId): BoatParts {
  const b = LUXURY_BOATS.find((x) => x.id === id)
  if (!b) throw new Error(`[yacht] no luxury boat ${id}`)
  const design = DESIGNS[b.design]
  const k = b.length / design.dims.length
  const kb = b.beam / design.dims.beam
  const built = design.build(design.dims, b.paint)
  // The mooring is drawn at her TRUE size, since its lines end on the quay.
  const spec = built.hull
  const hull = new Hull({
    ...spec,
    length: spec.length * k,
    beam: spec.beam * kb,
    draught: spec.draught * k,
    sheerAft: spec.sheerAft * k,
    sheerFwd: spec.sheerFwd * k,
    forefoot: spec.forefoot * k,
    chine: spec.chine * k,
  })
  return {
    body: scaleParts(built.body, k, kb),
    glass: scaleParts(built.glass, k, kb),
    lights: scaleParts(built.lights, k, kb),
    moor: b.face === 'buoy' ? buoyMooring(hull) : mooring(hull, b, built.fenderZ.map((z) => z * k)),
    gatePort: scaleParts(built.gates?.port ?? [], k, kb),
    gateStbd: scaleParts(built.gates?.stbd ?? [], k, kb),
  }
}

/** Every luxury boat, merged per material, each vertex bound to its boat's bone. */
export function buildLuxuryFleetGeometry(): LuxuryFleetGeometry {
  const bodies: BufferGeometry[] = []
  const glasses: BufferGeometry[] = []
  const lightsList: BufferGeometry[] = []
  const trianglesPerBoat: number[] = []
  LUXURY_BOATS.forEach((b, i) => {
    const parts = boatParts(b.id)
    const n = LUXURY_BOATS.length
    // Bones: the boat (i), her lines (n + i), her port gate (2n + i), her starboard gate (3n + i).
    const body = concat([
      skinned(merge(parts.body), i),
      skinned(merge(parts.moor), n + i),
      ...(parts.gatePort.length ? [skinned(merge(parts.gatePort), 2 * n + i)] : []),
      ...(parts.gateStbd.length ? [skinned(merge(parts.gateStbd), 3 * n + i)] : []),
    ])
    const glass = skinned(merge(parts.glass), i)
    const lights = skinned(merge(parts.lights), i)
    trianglesPerBoat.push(triangleCount(body) + triangleCount(glass) + triangleCount(lights))
    bodies.push(body)
    glasses.push(glass)
    lightsList.push(lights)
  })
  return { body: concat(bodies), glass: concat(glasses), lights: concat(lightsList), trianglesPerBoat }
}

/** One boat's parts merged, in her local frame (for tests and inspection). */
export function buildBoatGeometry(id: LuxuryBoatId): { body: BufferGeometry; glass: BufferGeometry; lights: BufferGeometry } {
  const parts = boatParts(id)
  return { body: merge([...parts.body, ...parts.moor, ...parts.gatePort, ...parts.gateStbd]), glass: merge(parts.glass), lights: merge(parts.lights) }
}

/** The draw calls the whole luxury fleet costs: body, glass, lights. */
export const LUXURY_DRAW_CALLS = 3

/**
 * Measured per boat, for the test and the report. Extents ignore anything
 * more than half the beam (+0.6 m) off the centreline, which is only the
 * mooring lines running off to the quay.
 */
export function boatBudget(id: LuxuryBoatId): { triangles: number; minY: number; maxY: number; minZ: number; maxZ: number; maxX: number } {
  const b = LUXURY_BOATS.find((x) => x.id === id)!
  const built = buildBoatGeometry(id)
  const geoms = [built.body, built.glass, built.lights]
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  let maxX = 0
  for (const g of geoms) {
    const p = g.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(p.getX(i)) > b.beam / 2 + 0.6) continue
      minY = Math.min(minY, p.getY(i))
      maxY = Math.max(maxY, p.getY(i))
      minZ = Math.min(minZ, p.getZ(i))
      maxZ = Math.max(maxZ, p.getZ(i))
      maxX = Math.max(maxX, Math.abs(p.getX(i)))
    }
  }
  const triangles = geoms.reduce((s, g) => s + triangleCount(g), 0)
  for (const g of geoms) g.dispose()
  return { triangles, minY, maxY, minZ, maxZ, maxX }
}
