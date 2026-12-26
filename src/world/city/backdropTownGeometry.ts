/**
 * The skyline (`backdropTownPlan.ts`) as TWO merged meshes under ONE material:
 * the buildings on the festival's own land, and the city across the water.
 * Two draw calls, split only so each half can be frustum-culled on its own.
 *
 * SHAPES, not detail. From where anyone sees them (40 m to 500 m) what makes a
 * building read as real is its silhouette: podiums, setbacks, stepped and
 * curved tops, crown frames, masts, fins, lift heads and water tanks. Those
 * are a few boxes and extrusions each. The windows, balconies, slabs and
 * sunshades are not geometry at all: they are the facade atlas
 * (`skylineAtlas.ts`) mapped in bay x storey cells, and which rooms are lit at
 * night is a per-cell hash in the shader, offset by each building's seed.
 * The thin LED outlines on crowns and edges (cyan, white, gold) are emissive
 * strips -- the scene's bloom does the glow. No lights, no shadows cast, no
 * per-frame work: night is a uniform written when it changes.
 *
 * Built once, in a few milliseconds (`tests/unit/backdropTown.test.ts` measures it).
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  MeshStandardMaterial,
  type DataTexture,
  type Material,
} from 'three'
import {
  BACKDROP_EAVE,
  BACKDROP_PALMS,
  BACKDROP_STOREY,
  BACKDROP_TOWN,
  BACKDROP_WASHES,
  type BackdropBuilding,
  type BackdropPalm,
} from './backdropTownPlan'
import { TILE, skylineAtlasTexture } from './skylineAtlas'

type V2 = readonly [number, number]
type V3 = readonly [number, number, number]

/** `aFx.z`: what a triangle is, so one material draws everything. */
export const SKY_KIND = {
  /** Roof decks, posts, tanks, trunks and fronds: vertex colour only. */
  PLAIN: 0,
  /** A wall wearing an atlas tile; lit rooms at night. */
  FACADE: 1,
  /** An LED outline strip: emissive, brighter after dark. */
  LED: 2,
  /** Mangalore tile roof slope. */
  TILE_ROOF: 3,
} as const

/** Wall base, a little under the ground so no seam shows at the shore. */
const BASE_Y = -0.3

const LED_COLORS = ['#5fe6ff', '#fff6e8', '#ffc45a', '#8fd8ff'] as const
const ROOF_TILE_COLORS = ['#a9553c', '#b6603f', '#95472f', '#c06d46'] as const
const DECK = '#8f8c86'
const DARK = '#3a3c40'
const POST = '#d8d6d0'
/** Second tones of Kochi flats: terracotta, slate, teak, sea green, warm grey. */
const ACCENTS = ['#a8674a', '#5f6b75', '#8a6a4c', '#5d7f7b', '#8d8478'] as const
const CROWN_ROOFS = ['#3f7f86', '#b0603e', '#d9c9a0', '#6d7a86'] as const

/* -------------------------------------------------------------- the soup -- */

class Soup {
  readonly positions: number[] = []
  readonly normals: number[] = []
  readonly colors: number[] = []
  readonly cells: number[] = []
  readonly fx: number[] = []
  readonly indices: number[] = []
  // The current building's frame: local (x, z) -> world.
  private ox = 0
  private oy = 0
  private oz = 0
  private c = 1
  private s = 0
  /** aFx.y and aFx.w for everything emitted until the next `frame`. */
  seed = 0
  tint = 0

  frame(x: number, y: number, z: number, yaw: number, seed: number, tint: number) {
    this.ox = x
    this.oy = y
    this.oz = z
    this.c = Math.cos(yaw)
    this.s = Math.sin(yaw)
    this.seed = seed
    this.tint = tint
  }

  get triangles(): number {
    return this.indices.length / 3
  }

  /**
   * A convex polygon (3 or 4 points, local frame) facing `outward`. Winding is
   * fixed from the cross product, so callers only say which way is out.
   * `normals`, when given, are per-vertex (smooth curved walls).
   */
  poly(pts: V3[], outward: V3, col: Color, kind: number, tile = 0, cells?: V2[], normals?: V3[]) {
    const c = this.c
    const sn = this.s
    const n = pts.length
    // Face normal from the first three points, in the local frame (a turn
    // about y keeps it a normal), flipped to face `outward`.
    const [a, b, d] = pts
    const e1x = b[0] - a[0]
    const e1y = b[1] - a[1]
    const e1z = b[2] - a[2]
    const e2x = d[0] - a[0]
    const e2y = d[1] - a[1]
    const e2z = d[2] - a[2]
    let nx = e1y * e2z - e1z * e2y
    let ny = e1z * e2x - e1x * e2z
    let nz = e1x * e2y - e1y * e2x
    const flip = nx * outward[0] + ny * outward[1] + nz * outward[2] < 0
    const l = (flip ? -1 : 1) / (Math.hypot(nx, ny, nz) || 1)
    nx *= l
    ny *= l
    nz *= l
    const base = this.positions.length / 3
    for (let k = 0; k < n; k += 1) {
      const i = flip ? n - 1 - k : k
      const p = pts[i]
      this.positions.push(this.ox + p[0] * c + p[2] * sn, p[1] + this.oy, this.oz - p[0] * sn + p[2] * c)
      const q = normals ? normals[i] : null
      const qx = q ? q[0] : nx
      const qy = q ? q[1] : ny
      const qz = q ? q[2] : nz
      this.normals.push(qx * c + qz * sn, qy, -qx * sn + qz * c)
      this.colors.push(col.r, col.g, col.b)
      if (cells) this.cells.push(cells[i][0], cells[i][1])
      else this.cells.push(0, 0)
      this.fx.push(tile, this.seed, kind, this.tint)
    }
    for (let i = 1; i + 1 < n; i += 1) this.indices.push(base, base + i, base + i + 1)
  }

  /** Both faces of a thin sheet (a palm frond). */
  sheet(pts: V3[], up: V3, col: Color) {
    this.poly(pts, up, col, SKY_KIND.PLAIN)
    this.poly(pts, [-up[0], -up[1], -up[2]], col, SKY_KIND.PLAIN)
  }

  /** An axis-aligned (local) box, no bottom face; walls plain or wearing `tile`. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, col: Color, kind: number = SKY_KIND.PLAIN, tile = 0) {
    const ring: V2[] = [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ]
    this.walls(ring, y0, y1, col, kind === SKY_KIND.FACADE ? tile : -1, 3.2)
    this.cap(ring, y1, col)
  }

  /** A closed plain box, underside included: ledges and canopies seen from below. */
  ledge(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, col: Color) {
    this.box(x0, x1, y0, y1, z0, z1, col)
    this.poly([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], col, SKY_KIND.PLAIN)
  }

  /**
   * One real balcony on a front (+z) wall at `z0`, out to `z1`: a slab with its
   * floor at `y` and a rail round the three open sides, seen from in and out.
   */
  balcony(x0: number, x1: number, z0: number, z1: number, y: number, slab: Color, rail: Color) {
    const lo = y - 0.22
    const mid = y + 0.08
    const hi = y + 1.05
    const k = SKY_KIND.PLAIN
    this.poly([[x0, lo, z0], [x1, lo, z0], [x1, lo, z1], [x0, lo, z1]], [0, -1, 0], slab, k)
    this.poly([[x0, mid, z0], [x1, mid, z0], [x1, mid, z1], [x0, mid, z1]], [0, 1, 0], slab, k)
    this.poly([[x0, lo, z1], [x1, lo, z1], [x1, mid, z1], [x0, mid, z1]], [0, 0, 1], slab, k)
    this.poly([[x0, mid, z1], [x1, mid, z1], [x1, hi, z1], [x0, hi, z1]], [0, 0, 1], rail, k)
    this.poly([[x0, mid, z1], [x1, mid, z1], [x1, hi, z1], [x0, hi, z1]], [0, 0, -1], rail, k)
    this.poly([[x0, lo, z0], [x0, lo, z1], [x0, hi, z1], [x0, hi, z0]], [-1, 0, 0], rail, k)
    this.poly([[x1, lo, z0], [x1, lo, z1], [x1, hi, z1], [x1, hi, z0]], [1, 0, 0], rail, k)
  }

  /**
   * The walls round a convex ring (local frame) from y0 to y1. With `tile`
   * >= 0 they wear that atlas tile in cells `bay` wide and a storey tall,
   * counted from y = 0 so every wall of a building shares its floor lines.
   * `tiles` per edge overrides it. `smooth` gives curved walls soft normals.
   */
  walls(
    ring: readonly V2[],
    y0: number,
    y1: number,
    col: Color,
    tile: number | readonly number[],
    bay: number,
    smooth = false,
  ) {
    let cx = 0
    let cz = 0
    for (const [x, z] of ring) {
      cx += x
      cz += z
    }
    cx /= ring.length
    cz /= ring.length
    const v0 = y0 / BACKDROP_STOREY
    const v1 = y1 / BACKDROP_STOREY
    let u = 0
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (len < 1e-4) continue
      const t = typeof tile === 'number' ? tile : tile[i % tile.length]
      const bays = smooth ? len / bay : Math.max(1, Math.round(len / bay))
      const mx = (a[0] + b[0]) / 2 - cx
      const mz = (a[1] + b[1]) / 2 - cz
      // Outward: the edge's perpendicular on the side away from the centre.
      let ox = b[1] - a[1]
      let oz = -(b[0] - a[0])
      if (ox * mx + oz * mz < 0) {
        ox = -ox
        oz = -oz
      }
      const pts: V3[] = [
        [a[0], y0, a[1]],
        [b[0], y0, b[1]],
        [b[0], y1, b[1]],
        [a[0], y1, a[1]],
      ]
      const cells: V2[] = [
        [u, v0],
        [u + bays, v0],
        [u + bays, v1],
        [u, v1],
      ]
      let normals: V3[] | undefined
      if (smooth) {
        const na = norm2(a[0] - cx, a[1] - cz)
        const nb = norm2(b[0] - cx, b[1] - cz)
        normals = [
          [na[0], 0, na[1]],
          [nb[0], 0, nb[1]],
          [nb[0], 0, nb[1]],
          [na[0], 0, na[1]],
        ]
      }
      if (t >= 0) this.poly(pts, [ox, 0, oz], col, SKY_KIND.FACADE, t, cells, normals)
      else this.poly(pts, [ox, 0, oz], col, SKY_KIND.PLAIN, 0, undefined, normals)
      u += bays
    }
  }

  /** A flat cap over a convex ring, fanned from its centre. */
  cap(ring: readonly V2[], y: number, col: Color, kind: number = SKY_KIND.PLAIN) {
    let cx = 0
    let cz = 0
    for (const [x, z] of ring) {
      cx += x
      cz += z
    }
    cx /= ring.length
    cz /= ring.length
    if (ring.length === 4) {
      this.poly(ring.map(([x, z]) => [x, y, z] as V3), [0, 1, 0], col, kind)
      return
    }
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      this.poly([[cx, y, cz], [a[0], y, a[1]], [b[0], y, b[1]]], [0, 1, 0], col, kind)
    }
  }

  /** A pyramid (or hip) over a convex ring up to `apex` height above `y`. */
  pyramid(ring: readonly V2[], y: number, rise: number, col: Color, kind: number = SKY_KIND.PLAIN) {
    let cx = 0
    let cz = 0
    for (const [x, z] of ring) {
      cx += x
      cz += z
    }
    cx /= ring.length
    cz /= ring.length
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const mx = (a[0] + b[0]) / 2 - cx
      const mz = (a[1] + b[1]) / 2 - cz
      this.poly([[a[0], y, a[1]], [b[0], y, b[1]], [cx, y + rise, cz]], [mx, rise * 0.5, mz], col, kind, 0, [
        [0, 0],
        [0, 0],
        [Math.hypot(mx, mz, rise), 0],
      ])
    }
  }

  /**
   * An LED strip from a to b (local), `t` thick: a square bar, four long faces.
   * Works for horizontal and vertical runs alike.
   */
  led(a: V3, b: V3, t: number, col: Color) {
    const d = norm3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    // A side vector: horizontal and square to the run (or local x if vertical).
    let sx = -d[2]
    let sz = d[0]
    const sl = Math.hypot(sx, sz)
    if (sl < 1e-3) {
      sx = 1
      sz = 0
    } else {
      sx /= sl
      sz /= sl
    }
    // The other: square to both.
    const ux = d[1] * sz - d[2] * 0
    const uy = d[2] * sx - d[0] * sz
    const uz = d[0] * 0 - d[1] * sx
    const h = t / 2
    const sides: [V3, V3][] = [
      [[sx, 0, sz], [ux, uy, uz]],
      [[ux, uy, uz], [-sx, 0, -sz]],
      [[-sx, 0, -sz], [-ux, -uy, -uz]],
      [[-ux, -uy, -uz], [sx, 0, sz]],
    ]
    for (const [o, along] of sides) {
      const off = (k: number, j: number): V3 => [
        o[0] * h + along[0] * h * j + (k ? b[0] : a[0]),
        o[1] * h + along[1] * h * j + (k ? b[1] : a[1]),
        o[2] * h + along[2] * h * j + (k ? b[2] : a[2]),
      ]
      this.poly([off(0, -1), off(1, -1), off(1, 1), off(0, 1)], o, col, SKY_KIND.LED)
    }
  }

  /** LED along every edge of a ring at height y. */
  ledRing(ring: readonly V2[], y: number, t: number, col: Color, only?: (i: number) => boolean) {
    for (let i = 0; i < ring.length; i += 1) {
      if (only && !only(i)) continue
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      this.led([a[0], y, a[1]], [b[0], y, b[1]], t, col)
    }
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3))
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.colors), 3))
    g.setAttribute('aCell', new BufferAttribute(new Float32Array(this.cells), 2))
    g.setAttribute('aFx', new BufferAttribute(new Float32Array(this.fx), 4))
    const n = this.positions.length / 3
    g.setIndex(new BufferAttribute(n > 65535 ? new Uint32Array(this.indices) : new Uint16Array(this.indices), 1))
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }
}

function norm2(x: number, z: number): V2 {
  const l = Math.hypot(x, z) || 1
  return [x / l, z / l]
}

function norm3(x: number, y: number, z: number): V3 {
  const l = Math.hypot(x, y, z) || 1
  return [x / l, y / l, z / l]
}

/* ------------------------------------------------------------ footprints -- */

const rect = (w: number, d: number, ox = 0, oz = 0): V2[] => [
  [ox - w / 2, oz - d / 2],
  [ox + w / 2, oz - d / 2],
  [ox + w / 2, oz + d / 2],
  [ox - w / 2, oz + d / 2],
]

/** A rectangle with its four corners cut at 45 degrees. */
function chamfered(w: number, d: number, c: number): V2[] {
  const x = w / 2
  const z = d / 2
  return [
    [-x + c, -z],
    [x - c, -z],
    [x, -z + c],
    [x, z - c],
    [x - c, z],
    [-x + c, z],
    [-x, z - c],
    [-x, -z + c],
  ]
}

/**
 * Flat back, a half-ellipse bulging toward +z: the curved hotel's plan.
 * Edges 0..n-1 are the curve, edge n is the flat back.
 */
function dShape(w: number, d: number, n = 10): V2[] {
  const out: V2[] = []
  for (let i = 0; i <= n; i += 1) {
    const t = (Math.PI * i) / n
    out.push([(w / 2) * Math.cos(t), -d / 2 + d * Math.sin(t)])
  }
  return out
}

/** A ring scaled about its centroid. */
function scaled(ring: readonly V2[], sx: number, sz: number = sx): V2[] {
  let cx = 0
  let cz = 0
  for (const [x, z] of ring) {
    cx += x
    cz += z
  }
  cx /= ring.length
  cz /= ring.length
  return ring.map(([x, z]) => [cx + (x - cx) * sx, cz + (z - cz) * sz] as V2)
}

/* -------------------------------------------------------------- builders -- */

type Paint = {
  wall: Color
  deck: Color
  dark: Color
  post: Color
  led: Color
  roof: Color
  /** The second tone: feature bays, bases and balcony rails of the near blocks. */
  accent: Color
}

/** A deterministic sub-rng per building, so shapes do not shift when one changes. */
function dice(seed: number): () => number {
  let s = Math.floor(seed * 4294967296) >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Parapet band and roof deck on a ring at height h. */
function roofOver(s: Soup, ring: readonly V2[], h: number, p: Paint, parapet = 0.9) {
  s.walls(ring, h, h + parapet, p.wall, -1, 3.2)
  s.cap(ring, h + parapet, p.deck)
}

/** A black poly water tank on its stand. */
function tank(s: Soup, x: number, z: number, y: number, p: Paint) {
  s.box(x - 0.9, x + 0.9, y, y + 1.9, z - 0.9, z + 0.9, p.dark)
}

function mast(s: Soup, x: number, z: number, y: number, h: number, p: Paint, ledT: number) {
  s.box(x - 0.18, x + 0.18, y, y + h, z - 0.18, z + 0.18, p.post)
  s.led([x, y + h, z], [x, y + h + 0.8, z], ledT * 1.2, p.led)
}

function glassTower(s: Soup, b: BackdropBuilding, p: Paint, ledT: number) {
  const r = dice(b.seed)
  const H = b.height
  const podFloors = 2 + Math.floor(r() * 2)
  const podH = podFloors * BACKDROP_STOREY
  // Podium: the whole footprint, ribbon glazing, a deck on top.
  const pod = rect(b.w, b.d)
  s.walls(pod, BASE_Y, podH, p.wall, TILE.RIBBON, 3.4)
  s.cap(pod, podH, p.deck)
  // Shaft: chamfered or square, inset from the podium.
  const sw = b.w - 2.4 - r() * 1.6
  const sd = b.d - 2.4 - r() * 1.6
  const shape = r()
  const shaft = shape < 0.45 ? chamfered(sw, sd, 1.6 + r() * 1.2) : rect(sw, sd)
  const tile = r() < 0.65 ? TILE.GLASS : TILE.FINS
  // One or two setbacks near the top.
  const steps = r() < 0.6 ? 2 : 1
  const y1 = steps === 2 ? H * (0.72 + r() * 0.1) : H
  s.walls(shaft, podH, y1, p.wall, tile, 3.4)
  let top = shaft
  if (steps === 2) {
    s.cap(shaft, y1, p.deck)
    s.ledRing(shaft, y1 + 0.1, ledT, p.led)
    top = scaled(shaft, 0.74, 0.8)
    s.walls(top, y1, H, p.wall, tile, 3.4)
  }
  // The crown: the facade carried up past the roof as an open frame.
  const crownH = 4 + r() * 4
  s.cap(top, H, p.deck)
  const frame = scaled(top, 0.98)
  const corners = frame.length === 4 ? frame : [frame[0], frame[2], frame[4], frame[6]]
  for (const [x, z] of corners) s.box(x - 0.35, x + 0.35, H, H + crownH, z - 0.35, z + 0.35, p.post)
  for (let i = 0; i < frame.length; i += 1) {
    const a = frame[i]
    const c = frame[(i + 1) % frame.length]
    s.led([a[0], H + crownH, a[1]], [c[0], H + crownH, c[1]], ledT, p.led)
  }
  // LED down the two front corners of the top tier.
  if (r() < 0.6) {
    const fr = top.filter(([, z]) => z > 0).sort((a, c) => a[0] - c[0])
    for (const [x, z] of [fr[0], fr[fr.length - 1]]) s.led([x, (steps === 2 ? y1 : podH) + 0.2, z], [x, H, z], ledT * 0.8, p.led)
  }
  // Lift core and a mast.
  s.box(-1.6, 1.6, H, H + 2.6, -1.8, 1.4, p.wall, SKY_KIND.FACADE, TILE.BLANK)
  if (r() < 0.7) mast(s, 0.6 * (r() - 0.5) * sw, 0, H + 2.6, 6 + r() * 8, p, ledT)
}

function curvedHotel(s: Soup, b: BackdropBuilding, p: Paint, ledT: number) {
  const r = dice(b.seed)
  const H = b.height
  const podH = 3 * BACKDROP_STOREY
  const pod = rect(b.w, b.d)
  s.walls(pod, BASE_Y, podH, p.wall, TILE.GLASS, 3.4)
  s.cap(pod, podH, p.deck)
  const plan = dShape(b.w * 0.94, b.d * 0.9)
  // Three tiers, each a little smaller, each edge picked out in light.
  const tiers = [H * (0.74 + r() * 0.06), H * (0.88 + r() * 0.04), H]
  let y = podH
  let ring = plan
  for (let i = 0; i < tiers.length; i += 1) {
    s.walls(ring, y, tiers[i], p.wall, TILE.GLASS, 3.4, true)
    s.cap(ring, tiers[i], p.deck)
    // LED along the curved front only.
    s.ledRing(ring, tiers[i] + 0.1, ledT, p.led, (k) => k < ring.length - 1)
    y = tiers[i]
    ring = scaled(ring, 0.86, 0.82)
  }
  // A white blade rising behind the top tier: the hotel's sign-less signature.
  const bw = Math.min(5, b.w * 0.2)
  s.box(-bw / 2, bw / 2, podH, H + 7 + r() * 4, -b.d * 0.45, -b.d * 0.45 + 1.4, p.post)
  s.led([-bw / 2 - 0.05, H + 2, -b.d * 0.45 + 1.45], [-bw / 2 - 0.05, H + 9, -b.d * 0.45 + 1.45], ledT, p.led)
}

function whiteHotel(s: Soup, b: BackdropBuilding, p: Paint, ledT: number) {
  const r = dice(b.seed)
  const H = b.height
  const podH = 2 * BACKDROP_STOREY
  const pod = rect(b.w, b.d)
  s.walls(pod, BASE_Y, podH, p.wall, TILE.GLASS, 3.4)
  s.cap(pod, podH, p.deck)
  // The slab: balconies on the long faces, punched windows on the ends.
  const mw = b.w - 1.2
  const md = b.d - 3.2
  const main = rect(mw, md)
  s.walls(main, podH, H, p.wall, [TILE.BALCONY, TILE.PUNCHED, TILE.BALCONY, TILE.PUNCHED], 3.2)
  roofOver(s, main, H, p, 1.0)
  if (b.near) {
    // Real balconies either side of the spine, a pair a floor.
    for (let f = 2; f < b.floors; f += 1) {
      const y = f * BACKDROP_STOREY
      s.balcony(-mw / 2 + 0.5, -3.2, md / 2, md / 2 + 1.25, y, p.post, p.wall)
      s.balcony(3.2, mw / 2 - 0.5, md / 2, md / 2 + 1.25, y, p.post, p.wall)
    }
    // Sunshade ledges round the ends, and the porch over the door.
    for (let f = 3; f <= b.floors; f += 1) {
      const y = f * BACKDROP_STOREY - 0.35
      for (const e of [-1, 1]) s.ledge(Math.min(e * mw, e * (mw + 1)) / 2, Math.max(e * mw, e * (mw + 1)) / 2, y, y + 0.18, -md / 2 + 0.6, md / 2 - 0.6, p.post)
    }
  }
  // A glazed spine standing proud of the front, a little above the roof.
  const spw = 3.6 + r() * 1.6
  s.box(-spw / 2, spw / 2, podH, H + 3.5, md / 2 - 0.3, md / 2 + 1.3, p.wall, SKY_KIND.FACADE, TILE.GLASS)
  // The crown: a pavilion with a pyramid roof, edged in gold.
  const pw = Math.min(mw * 0.42, 11)
  const pd = Math.min(md * 0.6, 8)
  const pav = r() < 0.5 ? rect(pw, pd) : chamfered(pw, pd, 1.4)
  const ph = BACKDROP_STOREY * 1.6
  s.walls(pav, H + 1, H + 1 + ph, p.wall, TILE.BLANK, 3.2)
  s.pyramid(pav, H + 1 + ph, 2.5 + r() * 2.5, p.roof)
  s.ledRing(pav, H + 1 + ph + 0.1, ledT, p.led)
  s.ledRing(main, H + 1.05, ledT * 0.8, p.led, (k) => k % 2 === 0)
  if (r() < 0.5) mast(s, 0, 0, H + 1 + ph + 2, 4 + r() * 4, p, ledT)
}

/**
 * A slim tower on the festival's own bank, where people stand 40 m from it.
 * Same footprint as the plain one, but built up in volumes: a base storey, a
 * main block, a taller feature bay cut through it in the second tone, stepped
 * shoulders, real balconies in stacks and sunshade ledges down the sides.
 */
function slimNear(s: Soup, b: BackdropBuilding, p: Paint, ledT: number) {
  const r = dice(b.seed)
  const H = b.height
  const F = BACKDROP_STOREY
  const out = 1.4
  const side = 0.7
  const x = b.w / 2 - side
  const back = -b.d / 2
  const face = b.d / 2 - out
  const mz = (back + face) / 2
  const md = face - back
  // Shoulders: one end of the block stops two or three floors short.
  const low = H - (2 + Math.floor(r() * 2)) * F
  const flip = r() < 0.5 ? -1 : 1
  const bay = b.w * (0.24 + r() * 0.06)
  const wing = (e: number, top: number) => {
    const x0 = e < 0 ? -x : bay / 2
    const x1 = e < 0 ? -bay / 2 : x
    const ring = rect(x1 - x0, md, (x0 + x1) / 2, mz)
    s.walls(ring, F * 2, top, p.wall, [TILE.PAIRED, TILE.PAIRED, TILE.BALCONY, TILE.PAIRED], 3.2)
    roofOver(s, ring, top, p, 1.0)
    for (let f = 2; f * F < top - 1; f += 1) {
      const y = f * F
      s.balcony(x0 + 0.25, x1 - 0.25, face, face + out - 0.1, y, p.post, f % 6 === 5 ? p.accent : p.wall)
      // Sunshade over the end windows.
      const wall = e * x
      s.ledge(Math.min(wall, wall + e * side), Math.max(wall, wall + e * side), y + 2.75, y + 2.93, back + 0.8, face - 0.8, p.post)
    }
  }
  wing(flip, H)
  wing(-flip, low)
  // The feature bay: second tone, right through the block and above the roof.
  const spine = rect(bay, md + 0.9, 0, mz + 0.45)
  const topY = H + F * 1.3
  s.walls(spine, F * 2, H, p.accent, [TILE.PUNCHED, TILE.PUNCHED, TILE.GLASS, TILE.PUNCHED], 3.2)
  s.walls(spine, H, topY, p.accent, TILE.BLANK, 3.2)
  s.cap(spine, topY, p.deck)
  // End bays: a narrow rib up each side so the end is never one flat sheet.
  for (const e of [-1, 1]) {
    const w0 = e * x
    const h = e === flip ? H + 1.6 : low + 1.6
    s.box(Math.min(w0, w0 + e * side), Math.max(w0, w0 + e * side), F * 2, h, mz - 1.3, mz + 1.3, p.accent)
  }
  // The base: full footprint, glazed lobby and car deck, a canopy at the door.
  const base = rect(b.w, b.d - 0.4, 0, -0.2)
  s.walls(base, BASE_Y, F * 2, p.accent, [TILE.RIBBON, TILE.RIBBON, TILE.GLASS, TILE.RIBBON], 3.2)
  s.cap(base, F * 2, p.deck)
  s.ledge(-bay, bay, F - 0.15, F + 0.15, b.d / 2 - 0.4, b.d / 2, p.post)
  tank(s, -flip * (x - 1.4), back + 1.5, low + 1, p)
  tank(s, flip * (x - 1.4), back + 1.5, H + 1, p)
  const lit = flip * x
  if (r() < 0.55) s.led([lit, F * 2, face + 0.05], [lit, H + 1, face + 0.05], ledT * 0.7, p.led)
  s.ledRing(spine, topY + 0.05, ledT * 0.7, p.led, (k) => k === 2)
  if (r() < 0.6) mast(s, 0, mz, topY, 4 + r() * 4, p, ledT)
}

function slimResidential(s: Soup, b: BackdropBuilding, p: Paint, ledT: number) {
  if (b.near) {
    slimNear(s, b, p, ledT)
    return
  }
  const r = dice(b.seed)
  const H = b.height
  const fin = 0.7
  const sw = b.w
  const sd = b.d - fin * 2
  const body = rect(sw, sd)
  s.walls(body, BASE_Y, H, p.wall, [TILE.PAIRED, TILE.PAIRED, TILE.BALCONY, TILE.PAIRED], 3.2)
  roofOver(s, body, H, p, 1.0)
  // White fins up the front (and back) faces.
  const n = 2 + Math.floor(r() * 2)
  for (let i = 0; i < n; i += 1) {
    const x = -sw / 2 + ((i + 0.5) * sw) / n
    s.box(x - 0.25, x + 0.25, 3, H + 1.8, sd / 2, sd / 2 + fin, p.post)
    if (r() < 0.5) s.box(x - 0.25, x + 0.25, 3, H + 1.0, -sd / 2 - fin, -sd / 2, p.post)
  }
  // Lift head and tanks.
  const lx = (r() - 0.5) * (sw - 4)
  s.box(lx - 1.5, lx + 1.5, H + 1, H + 4.4, -1.6, 1.6, p.wall, SKY_KIND.FACADE, TILE.BLANK)
  tank(s, -sw / 2 + 1.3, -sd / 2 + 1.3, H + 1, p)
  if (r() < 0.6) tank(s, sw / 2 - 1.3, -sd / 2 + 1.3, H + 1, p)
  if (r() < 0.55) {
    // An LED stripe up one front corner, the way Kochi's new towers do it.
    const x = r() < 0.5 ? -sw / 2 : sw / 2
    s.led([x, 4, sd / 2 + 0.05], [x, H + 1, sd / 2 + 0.05], ledT, p.led)
    s.led([-sw / 2, H + 1.05, sd / 2 + 0.05], [sw / 2, H + 1.05, sd / 2 + 0.05], ledT, p.led)
  }
  if (r() < 0.5) mast(s, lx, 0, H + 4.4, 3 + r() * 5, p, ledT)
}

/**
 * A 5-10 floor block of flats on the festival's bank: shops at the foot under
 * an awning, two stacks of real balconies, a stair tower in the second tone
 * and a roof half covered with a terrace room.
 */
function midNear(s: Soup, b: BackdropBuilding, p: Paint, ledT: number) {
  const r = dice(b.seed)
  const H = b.height
  const F = BACKDROP_STOREY
  const out = 1.1
  const face = b.d / 2 - out
  const back = -b.d / 2
  const mz = (face + back) / 2
  const md = face - back
  const tile = r() < 0.5 ? TILE.PAIRED : TILE.PUNCHED
  const ring = rect(b.w, md, 0, mz)
  s.walls(ring, F, H, p.wall, [tile, tile, TILE.PAIRED, tile], 3.2)
  roofOver(s, ring, H, p, 0.9)
  s.walls(ring, BASE_Y, F, p.accent, [TILE.PUNCHED, TILE.PUNCHED, TILE.GLASS, TILE.PUNCHED], 3.2)
  s.ledge(-b.w / 2 + 0.3, b.w / 2 - 0.3, F - 0.35, F - 0.15, face, face + out, p.accent)
  // The stair tower, off centre, full height and a floor over.
  const stair = (r() < 0.5 ? -1 : 1) * b.w * 0.12
  const half = 1.5
  s.box(stair - half, stair + half, BASE_Y, H + 3, face - 2.5, face + 0.7, p.accent, SKY_KIND.FACADE, TILE.PUNCHED)
  const stacks: V2[] = [
    [-b.w / 2 + 0.6, stair - half - 0.4],
    [stair + half + 0.4, b.w / 2 - 0.6],
  ]
  const rail = r() < 0.5 ? p.wall : p.accent
  for (let f = 1; f < b.floors; f += 1) {
    for (const [x0, x1] of stacks) if (x1 - x0 > 1.6) s.balcony(x0, x1, face, face + out - 0.05, f * F, p.post, rail)
  }
  // A terrace room with a sheet roof over part of the deck, and the tanks.
  const tw = b.w * 0.34
  const tx = -Math.sign(stair) * (b.w / 2 - tw / 2 - 0.6)
  s.box(tx - tw / 2, tx + tw / 2, H + 0.9, H + 3.3, back + 0.6, back + md * 0.6, p.wall, SKY_KIND.FACADE, TILE.PUNCHED)
  s.ledge(tx - tw / 2 - 0.4, tx + tw / 2 + 0.4, H + 3.3, H + 3.5, back + 0.2, back + md * 0.6 + 0.8, p.roof)
  tank(s, Math.sign(stair) * (b.w / 2 - 1.5), back + 1.5, H + 0.9, p)
  if (r() < 0.35) s.led([-b.w / 2, H + 0.95, face + 0.05], [b.w / 2, H + 0.95, face + 0.05], ledT * 0.6, p.led)
}

function midRise(s: Soup, b: BackdropBuilding, p: Paint, ledT: number) {
  if (b.near) {
    midNear(s, b, p, ledT)
    return
  }
  const r = dice(b.seed)
  const H = b.height
  const tile = r() < 0.5 ? TILE.PAIRED : TILE.PUNCHED
  const front = r() < 0.5 ? TILE.BALCONY : tile
  if (r() < 0.45 && b.w > 11) {
    // Two wings stepping down: an L of heights rather than one box.
    const split = -b.w / 2 + b.w * (0.45 + r() * 0.15)
    const hb = Math.max(2, Math.round(b.floors * (0.6 + r() * 0.2))) * BACKDROP_STOREY
    const a: V2[] = [
      [-b.w / 2, -b.d / 2],
      [split, -b.d / 2],
      [split, b.d / 2],
      [-b.w / 2, b.d / 2],
    ]
    const c: V2[] = [
      [split, -b.d / 2],
      [b.w / 2, -b.d / 2],
      [b.w / 2, b.d / 2],
      [split, b.d / 2],
    ]
    s.walls(a, BASE_Y, H, p.wall, [tile, tile, front, tile], 3.2)
    roofOver(s, a, H, p, 0.9)
    s.walls(c, BASE_Y, hb, p.wall, [tile, tile, front, tile], 3.2)
    roofOver(s, c, hb, p, 0.9)
    tank(s, (split + b.w / 2) / 2, 0, hb + 0.9, p)
  } else {
    const body = rect(b.w, b.d)
    s.walls(body, BASE_Y, H, p.wall, [tile, tile, front, tile], 3.2)
    roofOver(s, body, H, p, 0.9)
  }
  const tanks = 1 + Math.floor(r() * 2)
  for (let i = 0; i < tanks; i += 1) tank(s, -b.w / 2 + 1.4 + i * 2.4, -b.d / 2 + 1.4, H + 0.9, p)
  s.box(-1.4, 1.4, H + 0.9, H + 3.4, -1.4, 1.4, p.wall, SKY_KIND.FACADE, TILE.BLANK)
  if (r() < 0.2) s.ledRing(rect(b.w, b.d), H + 0.95, ledT * 0.8, p.led, (k) => k === 2)
}

function heritage(s: Soup, b: BackdropBuilding, p: Paint) {
  const H = b.height
  const body = rect(b.w, b.d)
  s.walls(body, BASE_Y, H, p.wall, TILE.HERITAGE, 3.0)
  // Mangalore-tile hip roof over the eaves, ridge on the long axis.
  const e = BACKDROP_EAVE
  const x0 = -b.w / 2 - e
  const x1 = b.w / 2 + e
  const z0 = -b.d / 2 - e
  const z1 = b.d / 2 + e
  const alongX = x1 - x0 >= z1 - z0
  const half = (alongX ? z1 - z0 : x1 - x0) / 2
  const rise = half * 0.62
  const top = H + rise
  const slope = Math.hypot(half, rise)
  const eave: V2 = [0, 0]
  const ridge: V2 = [0, slope]
  const roof = p.roof
  const k = SKY_KIND.TILE_ROOF
  if (alongX) {
    const ra: V3 = [x0 + half, top, 0]
    const rb: V3 = [x1 - half, top, 0]
    s.poly([[x0, H, z0], [x1, H, z0], rb, ra], [0, 1, -1], roof, k, 0, [eave, eave, ridge, ridge])
    s.poly([[x1, H, z1], [x0, H, z1], ra, rb], [0, 1, 1], roof, k, 0, [eave, eave, ridge, ridge])
    s.poly([[x0, H, z1], [x0, H, z0], ra], [-1, 1, 0], roof, k, 0, [eave, eave, ridge])
    s.poly([[x1, H, z0], [x1, H, z1], rb], [1, 1, 0], roof, k, 0, [eave, eave, ridge])
  } else {
    const ra: V3 = [0, top, z0 + half]
    const rb: V3 = [0, top, z1 - half]
    s.poly([[x0, H, z0], [x0, H, z1], rb, ra], [-1, 1, 0], roof, k, 0, [eave, eave, ridge, ridge])
    s.poly([[x1, H, z1], [x1, H, z0], ra, rb], [1, 1, 0], roof, k, 0, [eave, eave, ridge, ridge])
    s.poly([[x0, H, z0], [x1, H, z0], ra], [0, 1, -1], roof, k, 0, [eave, eave, ridge])
    s.poly([[x1, H, z1], [x0, H, z1], rb], [0, 1, 1], roof, k, 0, [eave, eave, ridge])
  }
  // Soffit, so the eaves do not show sky from below.
  s.poly([[x0, H, z0], [x1, H, z0], [x1, H, z1], [x0, H, z1]], [0, -1, 0], p.deck, SKY_KIND.PLAIN)
}

const FROND_GREEN = ['#4f7a2e', '#5d8a34', '#466e2a'] as const

/** A coconut palm: a leaning three-sided trunk and seven drooping fronds. */
function palm(s: Soup, t: BackdropPalm, trunk: Color, frond: Color) {
  const r = dice(t.seed)
  s.frame(t.x, t.y, t.z, r() * Math.PI * 2, t.seed, 0)
  const lean = 0.08 + r() * 0.14
  const h = t.height
  const top: V3 = [h * lean, h, 0]
  const mid: V3 = [h * lean * 0.35, h * 0.55, 0]
  const tri = (c: V3, rad: number): V3[] =>
    [0, 1, 2].map((i) => {
      const a = (i * Math.PI * 2) / 3
      return [c[0] + Math.cos(a) * rad, c[1], c[2] + Math.sin(a) * rad] as V3
    })
  const rings = [tri([0, -0.2, 0], 0.28), tri(mid, 0.22), tri(top, 0.17)]
  for (let k = 0; k < 2; k += 1) {
    for (let i = 0; i < 3; i += 1) {
      const a0 = rings[k][i]
      const a1 = rings[k][(i + 1) % 3]
      const b0 = rings[k + 1][i]
      const b1 = rings[k + 1][(i + 1) % 3]
      const cx = (a0[0] + a1[0]) / 2 - (rings[k][0][0] + rings[k][1][0] + rings[k][2][0]) / 3
      const cz = (a0[2] + a1[2]) / 2 - (rings[k][0][2] + rings[k][1][2] + rings[k][2][2]) / 3
      s.poly([a0, a1, b1, b0], [cx, 0, cz], trunk, SKY_KIND.PLAIN)
    }
  }
  const n = 7
  for (let i = 0; i < n; i += 1) {
    const a = (i * Math.PI * 2) / n + r() * 0.4
    const dx = Math.cos(a)
    const dz = Math.sin(a)
    const len = 3.6 + r() * 1.4
    const base: V3 = [top[0], top[1] + 0.2, top[2]]
    const midP: V3 = [top[0] + dx * len * 0.5, top[1] + 0.7, top[2] + dz * len * 0.5]
    const tip: V3 = [top[0] + dx * len, top[1] - 1.1 - r() * 0.8, top[2] + dz * len]
    const wx = -dz * 0.55
    const wz = dx * 0.55
    const l: V3 = [midP[0] + wx, midP[1], midP[2] + wz]
    const rr: V3 = [midP[0] - wx, midP[1], midP[2] - wz]
    s.sheet([base, l, rr], [0, 1, 0], frond)
    s.sheet([l, tip, rr], [0, 1, 0], frond)
  }
}

/* ------------------------------------------------------------- assembly -- */

export type SkylineBuild = {
  near: BufferGeometry
  far: BufferGeometry
  /** Triangles in both, for the budget test. */
  triangles: number
}

/** Both meshes' buffers. Pure: the same plan in gives the same buffers out. */
export function buildSkylineGeometry(
  buildings: readonly BackdropBuilding[] = BACKDROP_TOWN,
  palms: readonly BackdropPalm[] = BACKDROP_PALMS,
): SkylineBuild {
  const near = new Soup()
  const far = new Soup()
  const p: Paint = {
    wall: new Color(),
    deck: new Color(DECK),
    dark: new Color(DARK),
    post: new Color(POST),
    led: new Color(),
    roof: new Color(),
    accent: new Color(),
  }
  for (const b of buildings) {
    const s = b.near ? near : far
    const r = dice(b.seed + 0.5)
    s.frame(b.x, b.y, b.z, b.yaw, b.seed, Math.floor(r() * 4))
    p.wall.set(BACKDROP_WASHES[b.wash % BACKDROP_WASHES.length])
    p.accent.set(ACCENTS[Math.floor(b.seed * 7919) % ACCENTS.length])
    p.led.set(LED_COLORS[Math.floor(r() * LED_COLORS.length)])
    p.roof.set(b.kind === 'heritage' ? ROOF_TILE_COLORS[b.id % ROOF_TILE_COLORS.length] : CROWN_ROOFS[b.id % CROWN_ROOFS.length])
    // LED bars thick enough to survive a pixel at their usual distance.
    const ledT = b.near ? 0.3 : 0.6
    switch (b.kind) {
      case 'glassTower':
        glassTower(s, b, p, ledT)
        break
      case 'curvedHotel':
        curvedHotel(s, b, p, ledT)
        break
      case 'whiteHotel':
        whiteHotel(s, b, p, ledT)
        break
      case 'slimResidential':
        slimResidential(s, b, p, ledT)
        break
      case 'midRise':
        midRise(s, b, p, ledT)
        break
      case 'heritage':
        heritage(s, b, p)
        break
    }
  }
  const trunk = new Color('#8a7358')
  const frond = new Color()
  for (const t of palms) {
    frond.set(FROND_GREEN[Math.floor(t.seed * 997) % FROND_GREEN.length])
    // Each palm goes in the mesh of the ground it stands on.
    palm(t.near ? near : far, t, trunk, frond)
  }
  return { near: near.geometry(), far: far.geometry(), triangles: near.triangles + far.triangles }
}

/* ------------------------------------------------------------- material -- */

const GLSL_COMMON = /* glsl */ `
uniform float uNight;
varying vec2 vCell;
varying vec4 vFx;
varying float vUp;
`

const GLSL_FRAG_HEAD = /* glsl */ `
uniform sampler2D uAtlas;
float skyHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.1137, 0.4191));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
vec3 gSkyGlow = vec3(0.0);
`

/**
 * Facades: atlas masks, glass, lit rooms. LEDs: emissive bars. Tile roofs:
 * batten courses. Everything: the warm street spill at the foot after dark and
 * a floor of haze-lit colour so nothing goes pure black.
 */
const GLSL_COLOR = /* glsl */ `
#include <color_fragment>
{
  float kind = vFx.z;
  if (kind > 0.5 && kind < 1.5) {
    float tile = vFx.x;
    vec2 org = vec2(mod(tile, 4.0), floor(tile / 4.0 + 0.01)) * vec2(0.25, 0.5);
    vec2 span = vec2(0.25, 0.5) * (30.0 / 32.0);
    vec2 uv = org + vec2(0.25, 0.5) * (1.0 / 32.0) + fract(vCell) * span;
    // Gradients of the continuous cell coordinate, never of its fract():
    // the tile seam would pick the smallest mip otherwise.
    vec4 t = textureGrad(uAtlas, uv, dFdx(vCell) * span, dFdy(vCell) * span);
    float shade = t.r * 2.0;
    float glass = t.g;
    vec3 id = vec3(floor(vCell), floor(vFx.y * 97.0));
    float h1 = skyHash(id + 1.7);
    float h2 = skyHash(id + 9.3);
    float h3 = skyHash(id + 23.1);
    // Glass: blue-green, blue-grey, bronze or silver per building; a little
    // brighter up the tower, where it reflects more sky.
    float tint = vFx.w;
    vec3 gc = tint < 0.5 ? vec3(0.16, 0.27, 0.30) : tint < 1.5 ? vec3(0.20, 0.25, 0.32) : tint < 2.5 ? vec3(0.24, 0.21, 0.17) : vec3(0.30, 0.33, 0.36);
    gc *= 0.8 + 0.4 * h2;
    gc += vec3(0.05, 0.07, 0.09) * clamp(vUp / 60.0, 0.0, 1.0);
    gc = mix(gc, vec3(0.03, 0.035, 0.045), uNight * 0.85);
    vec3 col = diffuseColor.rgb * shade;
    col = mix(col, vec3(0.86, 0.86, 0.83) * min(shade, 1.15), t.a);
    col = mix(col, vec3(0.10, 0.17, 0.15), t.b);
    col = mix(col, gc, glass);
    // Rooms: some lit, warm or cool, some dark. Offices fewer than flats.
    float office = (tile < 0.5 || (tile > 3.5 && tile < 5.5)) ? 1.0 : 0.0;
    float litFrac = mix(0.36, 0.28, office) * uNight;
    float lit = 1.0 - step(litFrac, h1);
    vec3 warm = vec3(1.0, 0.66, 0.34);
    vec3 cool = vec3(0.78, 0.88, 1.0);
    vec3 room = mix(warm, cool, step(mix(0.7, 0.45, office), h2)) * (0.55 + 0.6 * h3);
    // Past about a cell per pixel the room pattern would sparkle: fade it to
    // its own average instead.
    float px = max(length(fwidth(vCell)), 1e-4);
    float resolved = clamp(1.8 - 1.6 * px, 0.0, 1.0);
    vec3 avg = mix(warm, cool, 0.4) * 0.8 * litFrac;
    vec3 glow = mix(avg, room * lit, resolved);
    col = mix(col, glow * 0.45, glass * uNight * 0.6);
    diffuseColor.rgb = col;
    gSkyGlow = glow * glass * 0.9;
  } else if (kind > 1.5 && kind < 2.5) {
    gSkyGlow = diffuseColor.rgb * (0.12 + 2.2 * uNight);
    diffuseColor.rgb *= 0.55;
  } else if (kind > 2.5) {
    // Mangalore pantile: a batten shadow every 34 cm up the slope.
    float cf = vCell.y / 0.34;
    float d = max(fwidth(cf), 1e-4);
    float course = fract(cf);
    float groove = smoothstep(0.0, 0.09 + d, course) * smoothstep(1.0, 0.91 - d, course);
    float sharp = clamp(1.0 - 2.0 * d, 0.0, 1.0);
    diffuseColor.rgb *= mix(1.0, mix(0.76, 1.07, groove), sharp);
  }
  // After dark the festival's lamps reach the foot of a wall, not its top.
  if (kind < 1.5 || kind > 2.5) diffuseColor.rgb *= 1.0 - 0.5 * uNight * smoothstep(2.0, 18.0, vUp);
  float spill = exp(-max(vUp - 1.0, 0.0) * 0.2) * uNight;
  gSkyGlow += vec3(1.0, 0.72, 0.42) * spill * 0.15;
  gSkyGlow += vec3(0.035, 0.040, 0.050) * uNight;
}
`

export type SkylineMaterial = {
  material: MeshStandardMaterial
  atlas: DataTexture
  /** 0 = day, 1 = night. A uniform write: the program is never recompiled. */
  setNight: (night: number) => void
}

/** Program cache key: one program for every skyline mesh. */
export const SKYLINE_PROGRAM_KEY = 'kochi-skyline-2'

export function createSkylineMaterial(): SkylineMaterial {
  const atlas = skylineAtlasTexture()
  const uniforms = { uNight: { value: 0 }, uAtlas: { value: atlas } }
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0 })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = uniforms.uNight
    shader.uniforms.uAtlas = uniforms.uAtlas
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec2 aCell;\nattribute vec4 aFx;\n${GLSL_COMMON}`)
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  vCell = aCell;\n  vFx = aFx;\n  vUp = transformed.y;',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL_COMMON}${GLSL_FRAG_HEAD}`)
      .replace('#include <color_fragment>', GLSL_COLOR)
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n  totalEmissiveRadiance += gSkyGlow;',
      )
  }
  material.customProgramCacheKey = () => SKYLINE_PROGRAM_KEY
  return {
    material,
    atlas,
    setNight: (night: number) => {
      uniforms.uNight.value = night
    },
  }
}

/* ------------------------------------------------------------ the bundle -- */

export type BackdropTownMesh = { readonly geometry: BufferGeometry; readonly material: Material }

/**
 * Everything the component draws: one mesh per entry, so `meshes.length` IS
 * the draw-call count (single material each, no geometry groups).
 */
export function createBackdropTown(): {
  meshes: readonly BackdropTownMesh[]
  triangles: number
  setNight: (night: number) => void
  dispose: () => void
} {
  const build = buildSkylineGeometry()
  const sky = createSkylineMaterial()
  return {
    meshes: [
      { geometry: build.near, material: sky.material },
      { geometry: build.far, material: sky.material },
    ],
    triangles: build.triangles,
    setNight: sky.setNight,
    dispose: () => {
      build.near.dispose()
      build.far.dispose()
      sky.material.dispose()
      sky.atlas.dispose()
    },
  }
}
