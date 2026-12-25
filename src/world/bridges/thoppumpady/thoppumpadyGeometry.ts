/**
 * THOPPUMPADY BRIDGE — the drawing. Three merged geometries, one draw call
 * each:
 *
 *   structure  every piece of concrete, steel, timber, iron and rope, flat
 *              shaded, coloured per vertex (one lit material)
 *   glow       lamp globes, tower beacons and the lift span's red signals
 *              (one unlit material the night grade's bloom picks up)
 *   sign       the "THOPPUMPADY BRIDGE" name plates on the towers' top
 *              girders (one textured quad set)
 *
 * LOCAL FRAME: mount the group at `THOPPUMPADY_ORIGIN` with no rotation. Local
 * x = v (across, + east), local y = WORLD y, local z = world z minus the
 * centre's z, so station `u` along the bridge is local z = LENGTH / 2 - u.
 *
 * Every dimension comes from `thoppumpadySite.ts`; nothing here decides where
 * a body can walk.
 */

import { BufferGeometry, Color, Float32BufferAttribute } from 'three'
import {
  CLEAR_HALF_WIDTH,
  DECK_Y,
  LAMP_SIDE,
  LENGTH,
  LIFT_SPAN,
  OUTER_HALF_WIDTH,
  PARAPET_HEIGHT,
  PIER_HALF,
  RAIL_V,
  RAMP_RUN,
  SLAB_DEPTH,
  STATIONS,
  THOPPUMPADY_CENTRE,
  THOPPUMPADY_LAMPS,
  TOWER,
  WATER_Y,
  deckSurfaceAt,
  type ThoppumpadyLamp,
} from './thoppumpadySite'

/** Where to mount the group, world metres. */
export const THOPPUMPADY_ORIGIN: readonly [number, number, number] = [
  THOPPUMPADY_CENTRE[0],
  0,
  THOPPUMPADY_CENTRE[1],
]

/**
 * The draw-call budget this module is built to, and what the component
 * mounts: structure, lamp globes, name boards, and the festive LED strips.
 */
export const THOPPUMPADY_DRAW_CALLS = 4

/** Local z of a station. */
function lz(u: number): number {
  return LENGTH / 2 - u
}

/* --------------------------------------------------------------- paint --- */

/**
 * The paint, read off the owner's reference photos and the Commons photo
 * "Old Mattanchery Bridge.jpg": black lattice towers and steelwork, grey
 * weathered concrete piers, white railing posts banded black on black pipe
 * rails, grey road and footpaths, grey lamp poles.
 */
export const THOPPUMPADY_PAINT = {
  steel: '#1d2022',
  girder: '#2b2f31',
  rope: '#161616',
  pier: '#8e8a81',
  pierCap: '#9b978d',
  pierStain: '#5f5c54',
  wall: '#96928a',
  asphalt: '#5b5b5b',
  footpath: '#8f8c86',
  kerb: '#a19d95',
  white: '#efefea',
  black: '#141414',
  pole: '#9aa0a4',
  apron: '#a8a49b',
  ledChannel: '#3a3b3c',
} as const

/** Lamp colours, by kind. */
const LAMP_COLOUR: Record<ThoppumpadyLamp['kind'], string> = {
  street: '#ffe2b0',
  beacon: '#ff3b26',
  signal: '#ff2a18',
}

/* ------------------------------------------------------------- builder --- */

type V3 = readonly [number, number, number]

/** Flat-shaded triangle soup with per-vertex colour. */
class Soup {
  readonly position: number[] = []
  readonly normal: number[] = []
  readonly color: number[] = []
  private readonly scratch = new Color()

  private rgb(hex: string): [number, number, number] {
    this.scratch.set(hex)
    return [this.scratch.r, this.scratch.g, this.scratch.b]
  }

  tri(a: V3, b: V3, c: V3, hex: string): void {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vy = c[1] - a[1]
    const vz = c[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-12) return
    nx /= len
    ny /= len
    nz /= len
    const [r, g, bl] = this.rgb(hex)
    for (const p of [a, b, c]) {
      this.position.push(p[0], p[1], p[2])
      this.normal.push(nx, ny, nz)
      this.color.push(r, g, bl)
    }
  }

  /** a, b, c, d counter-clockwise seen from the side the face looks at. */
  quad(a: V3, b: V3, c: V3, d: V3, hex: string): void {
    this.tri(a, b, c, hex)
    this.tri(a, c, d, hex)
  }

  /** Axis-aligned box in local metres. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, hex: string): void {
    this.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], hex) // top
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], hex) // bottom
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], hex) // +z
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], hex) // -z
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], hex) // +x
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], hex) // -x
  }

  /** A square-section member from a to b, `w` wide and `h` deep. */
  beam(a: V3, b: V3, w: number, h: number, hex: string): void {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz)
    if (len < 1e-9) return
    const d: V3 = [dx / len, dy / len, dz / len]
    // side = d x up, falling back to +x for a vertical member.
    let sx = d[1] * 0 - d[2] * 1
    let sy = d[2] * 0 - d[0] * 0
    let sz = d[0] * 1 - d[1] * 0
    let sl = Math.hypot(sx, sy, sz)
    if (sl < 1e-6) {
      sx = 1
      sy = 0
      sz = 0
      sl = 1
    }
    const s: V3 = [sx / sl, sy / sl, sz / sl]
    const up: V3 = [s[1] * d[2] - s[2] * d[1], s[2] * d[0] - s[0] * d[2], s[0] * d[1] - s[1] * d[0]]
    const corner = (p: V3, i: number, j: number): V3 => [
      p[0] + s[0] * i * (w / 2) + up[0] * j * (h / 2),
      p[1] + s[1] * i * (w / 2) + up[1] * j * (h / 2),
      p[2] + s[2] * i * (w / 2) + up[2] * j * (h / 2),
    ]
    const ring = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const
    for (let k = 0; k < 4; k += 1) {
      const [i0, j0] = ring[k]
      const [i1, j1] = ring[(k + 1) % 4]
      this.quad(corner(a, i0, j0), corner(a, i1, j1), corner(b, i1, j1), corner(b, i0, j0), hex)
    }
    this.quad(corner(a, -1, -1), corner(a, -1, 1), corner(a, 1, 1), corner(a, 1, -1), hex)
    this.quad(corner(b, -1, -1), corner(b, 1, -1), corner(b, 1, 1), corner(b, -1, 1), hex)
  }

  /** A vertical prism over a convex plan outline (x, z), from y0 to y1. */
  prism(outline: readonly (readonly [number, number])[], y0: number, y1: number, hex: string): void {
    const n = outline.length
    for (let i = 0; i < n; i += 1) {
      const a = outline[i]
      const b = outline[(i + 1) % n]
      this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], hex)
    }
    for (let i = 1; i + 1 < n; i += 1) {
      const a = outline[0]
      const b = outline[i]
      const c = outline[i + 1]
      this.tri([a[0], y1, a[1]], [c[0], y1, c[1]], [b[0], y1, b[1]], hex)
    }
  }

  /** A four-sided pyramid on an axis-aligned base. */
  pyramid(cx: number, cz: number, hx: number, hz: number, y0: number, apexY: number, hex: string): void {
    const apex: V3 = [cx, apexY, cz]
    const c: V3[] = [
      [cx - hx, y0, cz - hz],
      [cx + hx, y0, cz - hz],
      [cx + hx, y0, cz + hz],
      [cx - hx, y0, cz + hz],
    ]
    for (let i = 0; i < 4; i += 1) this.tri(c[i], c[(i + 1) % 4], apex, hex)
  }

  /** A wheel whose axle runs along local x. */
  wheelX(cx: number, cy: number, cz: number, r: number, halfWidth: number, segments: number, hex: string): void {
    const pts: [number, number][] = []
    for (let i = 0; i < segments; i += 1) {
      const a = (i / segments) * Math.PI * 2
      pts.push([cy + Math.cos(a) * r, cz + Math.sin(a) * r])
    }
    const x0 = cx - halfWidth
    const x1 = cx + halfWidth
    for (let i = 0; i < segments; i += 1) {
      const [ya, za] = pts[i]
      const [yb, zb] = pts[(i + 1) % segments]
      this.quad([x0, ya, za], [x0, yb, zb], [x1, yb, zb], [x1, ya, za], hex)
      this.tri([x1, cy, cz], [x1, ya, za], [x1, yb, zb], hex)
      this.tri([x0, cy, cz], [x0, yb, zb], [x0, ya, za], hex)
    }
  }

  /**
   * A body that follows the bridge's long profile: across from v0 to v1, its
   * underside at `lo(u)` and its top at `hi(u)`, sampled at `us`.
   */
  profile(
    us: readonly number[],
    v0: number,
    v1: number,
    lo: (u: number) => number,
    hi: (u: number) => number,
    hex: string,
    faces: { top?: boolean; bottom?: boolean; sides?: boolean; ends?: boolean } = {},
  ): void {
    const { top = true, bottom = true, sides = true, ends = true } = faces
    for (let i = 0; i + 1 < us.length; i += 1) {
      const ua = us[i]
      const ub = us[i + 1]
      const za = lz(ua)
      const zb = lz(ub)
      const la = lo(ua)
      const lb = lo(ub)
      const ha = hi(ua)
      const hb = hi(ub)
      if (top) this.quad([v0, ha, za], [v1, ha, za], [v1, hb, zb], [v0, hb, zb], hex)
      if (bottom) this.quad([v0, la, za], [v0, lb, zb], [v1, lb, zb], [v1, la, za], hex)
      if (sides) {
        this.quad([v1, la, za], [v1, lb, zb], [v1, hb, zb], [v1, ha, za], hex)
        this.quad([v0, la, za], [v0, ha, za], [v0, hb, zb], [v0, lb, zb], hex)
      }
    }
    if (ends && us.length > 1) {
      const u0 = us[0]
      const u1 = us[us.length - 1]
      const z0 = lz(u0)
      const z1 = lz(u1)
      this.quad([v0, lo(u0), z0], [v1, lo(u0), z0], [v1, hi(u0), z0], [v0, hi(u0), z0], hex)
      this.quad([v1, lo(u1), z1], [v0, lo(u1), z1], [v0, hi(u1), z1], [v1, hi(u1), z1], hex)
    }
  }

  /** A low-poly ball (an icosahedron), for lamp globes. */
  globe(cx: number, cy: number, cz: number, r: number, hex: string): void {
    const t = (1 + Math.sqrt(5)) / 2
    const raw: V3[] = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ]
    const k = r / Math.hypot(1, t)
    const p = raw.map((q): V3 => [cx + q[0] * k, cy + q[1] * k, cz + q[2] * k])
    const faces = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ]
    for (const [a, b, c] of faces) this.tri(p[a], p[b], p[c], hex)
  }

  toGeometry(): BufferGeometry {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.position, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normal, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(this.color, 3))
    geometry.computeBoundingSphere()
    geometry.computeBoundingBox()
    return geometry
  }
}

/* ------------------------------------------------------------- helpers --- */

/** Stations from u0 to u1: both ends, every profile kink between, and a step. */
function stations(u0: number, u1: number, step = 0): number[] {
  const out = new Set<number>([u0, u1])
  for (const kink of [RAMP_RUN, LENGTH - RAMP_RUN]) if (kink > u0 && kink < u1) out.add(kink)
  if (step > 0) {
    const n = Math.max(1, Math.ceil((u1 - u0) / step))
    for (let i = 1; i < n; i += 1) out.add(u0 + ((u1 - u0) * i) / n)
  }
  return [...out].sort((a, b) => a - b)
}

/** The drawn deck top, 2 cm over the walking surface so it never fights the ground. */
const LIFT = 0.02
const top = (u: number) => deckSurfaceAt(u) + LIFT

/** Pier foundation depth, world y. */
const FOOTING_Y = WATER_Y - 1.0

/** Top of a pier block, world y: the underside of the deck girders. */
const PIER_CAP_Y = DECK_Y - SLAB_DEPTH

/* --------------------------------------------------------------- build --- */

export type ThoppumpadyGeometry = {
  structure: BufferGeometry
  glow: BufferGeometry
  sign: BufferGeometry
}

/** The fixed deck either side of the lifting span, as station ranges. */
const FIXED_RUNS: readonly (readonly [number, number])[] = [
  [STATIONS.southFoot, LIFT_SPAN.u0],
  [LIFT_SPAN.u1, STATIONS.northFoot],
]

/** A squat pier block standing in the canal, `alongHalf` either side of `u`. */
function pierBlock(s: Soup, u: number, alongHalf: number, acrossHalf: number): void {
  const P = THOPPUMPADY_PAINT
  const z = lz(u)
  // Stained below the tide line, plain weathered concrete above.
  s.box(-acrossHalf, acrossHalf, FOOTING_Y, WATER_Y + 0.35, z - alongHalf, z + alongHalf, P.pierStain)
  s.box(-acrossHalf, acrossHalf, WATER_Y + 0.35, PIER_CAP_Y - 0.15, z - alongHalf, z + alongHalf, P.pier)
  s.box(
    -acrossHalf - 0.1,
    acrossHalf + 0.1,
    PIER_CAP_Y - 0.15,
    PIER_CAP_Y,
    z - alongHalf - 0.1,
    z + alongHalf + 0.1,
    P.pierCap,
  )
}

function buildDeck(s: Soup): void {
  const P = THOPPUMPADY_PAINT
  const { southBank, northBank } = STATIONS

  // --- the fixed deck: dark steel girders over the water, grey concrete
  // embankment walls over the land where our ramps come down ------------
  const regions: { a: number; b: number; overWater: boolean }[] = [
    { a: 0, b: southBank, overWater: false },
    { a: southBank, b: LIFT_SPAN.u0, overWater: true },
    { a: LIFT_SPAN.u1, b: northBank, overWater: true },
    { a: northBank, b: LENGTH, overWater: false },
  ]
  for (const r of regions) {
    if (r.overWater) {
      s.profile(stations(r.a, r.b), -OUTER_HALF_WIDTH, OUTER_HALF_WIDTH, (u) => top(u) - SLAB_DEPTH, top, P.girder, {
        top: false,
      })
      // The girder flanges, a lighter line under the railing.
      for (const side of [-1, 1] as const) {
        const v0 = side * OUTER_HALF_WIDTH
        const v1 = side * (OUTER_HALF_WIDTH + 0.04)
        s.profile(stations(r.a, r.b), Math.min(v0, v1), Math.max(v0, v1), (u) => top(u) - 0.14, top, P.kerb, {
          ends: false,
        })
      }
    } else {
      s.profile(stations(r.a, r.b), -OUTER_HALF_WIDTH, OUTER_HALF_WIDTH, () => -0.3, top, P.wall, {
        top: false,
        bottom: false,
      })
    }
  }

  // --- the running surface: grey road, concrete footpaths, kerbs --------
  const ROAD_HALF = 1.8
  const surface = (a: number, b: number, v0: number, v1: number, hex: string) =>
    s.profile(stations(a, b), v0, v1, top, top, hex, { bottom: false, sides: false, ends: false })
  for (const [a, b] of [...FIXED_RUNS, [LIFT_SPAN.u0, LIFT_SPAN.u1] as const]) {
    surface(a, b, -ROAD_HALF, ROAD_HALF, P.asphalt)
    for (const side of [-1, 1] as const) {
      const v0 = side * ROAD_HALF
      const v1 = side * CLEAR_HALF_WIDTH
      surface(a, b, Math.min(v0, v1), Math.max(v0, v1), P.footpath)
      const k0 = side * CLEAR_HALF_WIDTH
      const k1 = side * OUTER_HALF_WIDTH
      s.profile(stations(a, b), Math.min(k0, k1), Math.max(k0, k1), top, (u) => top(u) + 0.12, P.kerb, {
        bottom: false,
        ends: false,
      })
    }
  }

  // --- landing aprons at each foot, flush with the ground ---------------
  for (const [u0, u1] of [
    [-2.5, 0],
    [LENGTH, LENGTH + 2.5],
  ] as const) {
    s.quad(
      [-OUTER_HALF_WIDTH - 0.8, 0.025, lz(u0)],
      [OUTER_HALF_WIDTH + 0.8, 0.025, lz(u0)],
      [OUTER_HALF_WIDTH + 0.8, 0.025, lz(u1)],
      [-OUTER_HALF_WIDTH - 0.8, 0.025, lz(u1)],
      P.apron,
    )
  }

  // --- abutments at the banks, and the squat pier blocks ----------------
  for (const bank of [southBank, northBank]) {
    const landward = bank === southBank ? -1 : 1
    const ua = bank
    const ub = bank + landward * 1.0
    s.box(
      -OUTER_HALF_WIDTH - 0.3,
      OUTER_HALF_WIDTH + 0.3,
      FOOTING_Y,
      Math.min(deckSurfaceAt(ua), deckSurfaceAt(ub)) - SLAB_DEPTH,
      Math.min(lz(ua), lz(ub)),
      Math.max(lz(ua), lz(ub)),
      P.pier,
    )
  }
  for (const u of STATIONS.piers) pierBlock(s, u, 0.55, OUTER_HALF_WIDTH - 0.4)
  for (const u of [STATIONS.pierSouth, STATIONS.pierNorth]) pierBlock(s, u, PIER_HALF, TOWER.v + 0.5)
}

/** White-and-black concrete railing posts with two black pipe rails, both sides, end to end. */
function buildRailings(s: Soup): void {
  const P = THOPPUMPADY_PAINT
  const KERB = 0.12
  const n = Math.round(LENGTH / 1.6)
  const posts: number[] = []
  for (let i = 0; i <= n; i += 1) posts.push((LENGTH * i) / n)
  for (const side of [-1, 1] as const) {
    const v = side * RAIL_V
    for (const u of posts) {
      const y = top(u) + KERB
      const z = lz(u)
      const h = 0.09
      s.box(v - h, v + h, y, y + 0.3, z - h, z + h, P.black)
      s.box(v - h, v + h, y + 0.3, y + 0.62, z - h, z + h, P.white)
      s.box(v - h, v + h, y + 0.62, y + 0.72, z - h, z + h, P.black)
      s.box(v - h, v + h, y + 0.72, y + PARAPET_HEIGHT - KERB, z - h, z + h, P.white)
    }
    // The festive LED strip's cap channel, laid over the post tops foot to
    // foot (see `thoppumpadyLeds.ts`).
    const cap = stations(0, LENGTH)
    for (let k = 0; k + 1 < cap.length; k += 1) {
      s.beam(
        [v, top(cap[k]) + PARAPET_HEIGHT + 0.005, lz(cap[k])],
        [v, top(cap[k + 1]) + PARAPET_HEIGHT + 0.005, lz(cap[k + 1])],
        0.06,
        0.03,
        P.ledChannel,
      )
    }
    for (const dy of [0.45, 0.85]) {
      for (let i = 0; i + 1 < posts.length; i += 1) {
        const ua = posts[i]
        const ub = posts[i + 1]
        const pts = stations(ua, ub)
        for (let k = 0; k + 1 < pts.length; k += 1) {
          s.beam(
            [v, top(pts[k]) + KERB + dy, lz(pts[k])],
            [v, top(pts[k + 1]) + KERB + dy, lz(pts[k + 1])],
            0.07,
            0.07,
            P.black,
          )
        }
      }
    }
  }
}

function buildLiftSpan(s: Soup): void {
  const P = THOPPUMPADY_PAINT
  const { u0, u1 } = LIFT_SPAN
  const z0 = lz(u0)
  const z1 = lz(u1)
  const zLo = Math.min(z0, z1)
  const zHi = Math.max(z0, z1)
  // A dark steel plate-girder span: two deep edge girders, cross girders, a
  // steel deck plate under the road.
  s.box(-OUTER_HALF_WIDTH, OUTER_HALF_WIDTH, DECK_Y - 0.15, DECK_Y, zLo, zHi, P.steel)
  for (const side of [-1, 1] as const) {
    s.box(side * OUTER_HALF_WIDTH - 0.25, side * OUTER_HALF_WIDTH, LIFT_SPAN.soffitY, DECK_Y, zLo, zHi, P.steel)
    // Stiffeners down the girder's outer face.
    const stiff = 8
    for (let i = 0; i <= stiff; i += 1) {
      const z = z0 + ((z1 - z0) * i) / stiff
      const x = side * (OUTER_HALF_WIDTH + 0.03)
      s.box(x - 0.03, x + 0.03, LIFT_SPAN.soffitY, DECK_Y, z - 0.05, z + 0.05, P.girder)
    }
  }
  for (let i = 0; i <= 5; i += 1) {
    const z = z0 + ((z1 - z0) * i) / 5
    s.box(-OUTER_HALF_WIDTH, OUTER_HALF_WIDTH, LIFT_SPAN.soffitY + 0.1, DECK_Y - 0.15, z - 0.1, z + 0.1, P.girder)
  }
}

/** One face of lattice bracing: a ladder of ties with an X in every panel. */
function latticeFace(
  s: Soup,
  a: (t: number, y: number) => V3,
  y0: number,
  y1: number,
  panels: number,
  hex: string,
): void {
  for (let i = 0; i <= panels; i += 1) {
    const y = y0 + ((y1 - y0) * i) / panels
    s.beam(a(0, y), a(1, y), 0.16, 0.16, hex)
  }
  for (let i = 0; i < panels; i += 1) {
    const ya = y0 + ((y1 - y0) * i) / panels
    const yb = y0 + ((y1 - y0) * (i + 1)) / panels
    s.beam(a(0, ya), a(1, yb), 0.1, 0.1, hex)
    s.beam(a(1, ya), a(0, yb), 0.1, 0.1, hex)
  }
}

function buildTowers(s: Soup): void {
  const P = THOPPUMPADY_PAINT
  const { pierSouth, pierNorth } = STATIONS
  const T = TOWER
  const half = T.leg / 2
  for (const pier of [pierSouth, pierNorth]) {
    const toSpan = pier === pierSouth ? 1 : -1
    const zA = lz(pier - T.alongHalf)
    const zB = lz(pier + T.alongHalf)
    // Four legs, from the pier block to the top.
    for (const side of [-1, 1] as const) {
      const x = side * T.v
      for (const z of [zA, zB]) s.box(x - half, x + half, PIER_CAP_Y, T.topY, z - half, z + half, P.steel)
      // The side face: X-braced from the deck up, the full height.
      latticeFace(s, (t, y) => [x, y, zA + (zB - zA) * t], DECK_Y + 0.9, T.topY, 6, P.steel)
      // The sheave housing on top, and the iron rope down to the span.
      const zc = lz(pier)
      s.box(x - 0.3, x + 0.3, T.topY, T.topY + 0.7, zc - 0.85, zc + 0.85, P.steel)
      s.wheelX(x + side * 0.34, T.topY + 0.35, lz(pier + toSpan * 0.4), 0.32, 0.04, 10, P.girder)
      const end = toSpan === 1 ? LIFT_SPAN.u0 + 0.4 : LIFT_SPAN.u1 - 0.4
      s.beam([x, T.topY, lz(pier + toSpan * 0.72)], [side * (OUTER_HALF_WIDTH - 0.12), DECK_Y + 0.05, lz(end)], 0.05, 0.05, P.rope)
      // The counterweight, parked high in the tower while the span is down.
      s.box(x - 0.22, x + 0.22, T.topY - 2.4, T.topY - 1.2, zc - 0.5, zc + 0.5, P.girder)
    }
    // Across the road: braced only above the traffic, on both faces.
    for (const z of [zA, zB]) {
      latticeFace(s, (t, y) => [-T.v + 2 * T.v * t, y, z], T.portalY, T.topY, 2, P.steel)
    }
  }
  // The lattice girder tying the two towers together at the top, each side,
  // and the walkway ties across between them.
  const uA = pierSouth + T.alongHalf
  const uB = pierNorth - T.alongHalf
  const yTop = T.topY
  const yBot = T.topY - T.girderDepth
  const panels = 8
  for (const side of [-1, 1] as const) {
    const x = side * T.v
    s.beam([x, yTop, lz(uA)], [x, yTop, lz(uB)], 0.22, 0.2, P.steel)
    s.beam([x, yBot, lz(uA)], [x, yBot, lz(uB)], 0.22, 0.2, P.steel)
    for (let i = 0; i <= panels; i += 1) {
      const u = uA + ((uB - uA) * i) / panels
      s.beam([x, yBot, lz(u)], [x, yTop, lz(u)], 0.12, 0.12, P.steel)
      if (i < panels) {
        const un = uA + ((uB - uA) * (i + 1)) / panels
        const up = i % 2 === 0
        s.beam([x, up ? yBot : yTop, lz(u)], [x, up ? yTop : yBot, lz(un)], 0.09, 0.09, P.steel)
      }
    }
    // The name plate's backing, on the girder's outer face.
    const xp = side * (T.v + SIGN.standOff - 0.02)
    s.box(xp - 0.02, xp + 0.02, SIGN.y0 - 0.06, SIGN.y1 + 0.06, -SIGN.halfW - 0.06, SIGN.halfW + 0.06, P.girder)
  }
  for (let i = 0; i <= 4; i += 1) {
    const u = uA + ((uB - uA) * i) / 4
    s.beam([-T.v, yTop, lz(u)], [T.v, yTop, lz(u)], 0.14, 0.14, P.steel)
  }
}

/** The name plate on each top girder's outer face. Centred on the span. */
const SIGN = {
  halfW: 2.2,
  y0: TOWER.topY - TOWER.girderDepth / 2 - 0.3,
  y1: TOWER.topY - TOWER.girderDepth / 2 + 0.3,
  /** Out from the leg line. */
  standOff: 0.16,
} as const

/** Headroom under the across-road tower bracing, metres over the deck. */
export const PORTAL_HEADROOM = TOWER.portalY - DECK_Y

function buildLamps(s: Soup, glow: Soup): void {
  const P = THOPPUMPADY_PAINT
  for (const lamp of THOPPUMPADY_LAMPS) {
    const x = lamp.v
    const z = lz(lamp.u)
    if (lamp.kind === 'street') {
      // A tall grey pole on the railing line, one arm out over the road.
      const poleX = LAMP_SIDE * RAIL_V
      const base = top(lamp.u) + 0.12
      const head = lamp.y
      s.box(poleX - 0.13, poleX + 0.13, base, base + 0.5, z - 0.13, z + 0.13, P.pole)
      s.box(poleX - 0.06, poleX + 0.06, base + 0.5, head + 0.25, z - 0.06, z + 0.06, P.pole)
      s.beam([poleX, head + 0.2, z], [x, head + 0.12, z], 0.07, 0.07, P.pole)
      s.box(x - 0.28, x + 0.12, head + 0.02, head + 0.14, z - 0.12, z + 0.12, P.pole)
      glow.globe(x - 0.08, head, z, 0.13, LAMP_COLOUR.street)
    } else if (lamp.kind === 'beacon') {
      glow.globe(x, lamp.y + 0.45, z, 0.14, LAMP_COLOUR.beacon)
    } else {
      const inner = Math.sign(x) * (OUTER_HALF_WIDTH - 0.02)
      s.box(Math.min(inner, x), Math.max(inner, x), lamp.y + 0.12, lamp.y + 0.2, z - 0.04, z + 0.04, P.black)
      glow.globe(x, lamp.y, z, 0.14, LAMP_COLOUR.signal)
    }
  }
}

/** The name plates. Position, normal and uv only. */
function buildSign(): BufferGeometry {
  const position: number[] = []
  const normal: number[] = []
  const uv: number[] = []
  const zc = lz((LIFT_SPAN.u0 + LIFT_SPAN.u1) / 2)
  for (const facing of [1, -1] as const) {
    const x = facing * (TOWER.v + SIGN.standOff)
    // Seen from +x (looking -x) the reader's right is -z; from -x it is +z.
    const zl = zc + facing * SIGN.halfW
    const zr = zc - facing * SIGN.halfW
    const quad: [number, number, number, number, number][] = [
      [x, SIGN.y0, zl, 0, 0],
      [x, SIGN.y0, zr, 1, 0],
      [x, SIGN.y1, zr, 1, 1],
      [x, SIGN.y1, zl, 0, 1],
    ]
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [px, py, pz, u, w] = quad[k]
      position.push(px, py, pz)
      normal.push(facing, 0, 0)
      uv.push(u, w)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.computeBoundingSphere()
  return geometry
}

/** The plate's aspect, width over height, for the texture drawn on it. */
export const SIGN_ASPECT = (2 * SIGN.halfW) / (SIGN.y1 - SIGN.y0)

/** Build everything. Call once; dispose the three geometries when done. */
export function buildThoppumpadyGeometry(): ThoppumpadyGeometry {
  const structure = new Soup()
  const glow = new Soup()
  buildDeck(structure)
  buildRailings(structure)
  buildLiftSpan(structure)
  buildTowers(structure)
  buildLamps(structure, glow)
  return {
    structure: structure.toGeometry(),
    glow: glow.toGeometry(),
    sign: buildSign(),
  }
}

/** Triangles in a non-indexed geometry. */
export function triangleCount(geometry: BufferGeometry): number {
  return geometry.getAttribute('position').count / 3
}

/** Lamps the water mirrors at night, in WORLD metres: those over the canal. */
export function thoppumpadyReflectors(): { x: number; y: number; z: number; color: string; intensity: number }[] {
  const out: { x: number; y: number; z: number; color: string; intensity: number }[] = []
  for (const lamp of THOPPUMPADY_LAMPS) {
    const overWater = lamp.u > STATIONS.southBank && lamp.u < STATIONS.northBank
    if (!overWater || lamp.kind === 'beacon') continue
    out.push({
      x: THOPPUMPADY_ORIGIN[0] + lamp.v,
      y: lamp.y,
      z: THOPPUMPADY_ORIGIN[2] + lz(lamp.u),
      color: LAMP_COLOUR[lamp.kind],
      intensity: lamp.kind === 'signal' ? 0.5 : 0.7,
    })
  }
  return out
}
