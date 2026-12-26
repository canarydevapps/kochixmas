/**
 * The far land's buffers: ground, farm buildings and spires in ONE vertex-
 * coloured mesh, every tree in ONE alpha-tested cross-quad mesh, and the night
 * lights in ONE Points. Three draw calls for everything past the festival's edge.
 *
 * LOW GRAPHICS ON PURPOSE. Nobody can walk there; it starts outside the
 * boundary fence and most of it is 300-600 m out, half in the haze. So: no normals, no per-pixel lighting (the 16 night lights would be
 * evaluated over a fifth of the screen for land no one can reach), unlit
 * materials whose vertex colours carry a baked sun, and a day/night tint that
 * is a uniform write. No textures loaded: the tree atlas is 256 x 128 pixels
 * painted in code.
 *
 * Plan (bearings, shore, zones, heights) in `land.ts`. Built once; measured in
 * `tests/unit/backdropLand.test.ts`.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshBasicMaterial,
  NormalBlending,
  PointsMaterial,
  RGBAFormat,
  SRGBColorSpace,
  Sphere,
  UnsignedByteType,
  Vector3,
} from 'three'
import {
  BACKDROP_CENTRE,
  BACKDROP_OUTER_RADIUS,
  BACKDROP_RUNS,
  atBearing,
  backdropGroundY,
  backdropInnerRadius,
  COUNTRY_LANES,
  LANE_WIDTH,
  laneDistance,
  bearingOf,
  dist2d,
  DRY_FROM,
  FESTIVAL_BLEND,
  festivalClearance,
  groundYWith,
  inBackdropLand,
  hillAmount,
  inCityZone,
  inPaddyBearing,
  paddyWeight,
  shoreDistance,
  valueNoise,
} from './land'

/* ------------------------------------------------------------ budgets --- */

/** Draw calls for the whole backdrop: ground mesh, tree mesh, light points. */
export const BACKDROP_DRAW_CALLS = 3
/** Caps the tests hold the build to. */
export const BACKDROP_BUDGET = {
  groundTriangles: 40_000,
  trees: 6_500,
  lights: 4_000,
  buildMs: 100,
} as const

/* ---------------------------------------------------------------- rng --- */

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/* --------------------------------------------------------- ground kind --- */

export type GroundKind = 'shore' | 'city' | 'paddy' | 'grove' | 'forest' | 'hill'

const MAX_DETAIL_R = 720
/** Metres from a scatter cell's centre to anything placed in it (its half-diagonal, rounded up). */
const CELL_REACH = 32


/** What covers the far land at this point. Pure; the tests read it. */
export function groundKind(x: number, z: number, shore = shoreDistance(x, z)): GroundKind {
  const d = shore
  if (d < DRY_FROM + 2) return 'shore'
  if (inCityZone(x, z)) return 'city'
  if (hillAmount(x, z) > 0.35) return 'hill'
  const b = bearingOf(x, z)
  const depth = dist2d(x - BACKDROP_CENTRE[0], z - BACKDROP_CENTRE[1]) - backdropInnerRadius(b)
  if (inPaddyBearing(b) && d > 18 && depth > 12 && depth < 360) return 'paddy'
  return valueNoise(x / 120 + 3, z / 120 - 9) > 0.48 ? 'grove' : 'forest'
}

const C = (hex: string) => new Color(hex)
const GROUND: Record<GroundKind, readonly Color[]> = {
  shore: [C('#7a7155'), C('#6d6a4c')],
  city: [C('#6f6c62'), C('#5f6b4e')],
  paddy: [C('#6f7540'), C('#66703c')],
  grove: [C('#466a30'), C('#4f7434')],
  forest: [C('#3c5c2b'), C('#34522a')],
  hill: [C('#41603a'), C('#4c6840')],
}

const FESTIVAL_GRASS = C('#6e7a56')

/** Fixed sun for the baked shading, from the south-west and high. */
const SUN = (() => {
  const v = [-0.45, 0.8, 0.4]
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
  return [v[0] / l, v[1] / l, v[2] / l] as const
})()

function shadeFor(nx: number, ny: number, nz: number): number {
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
  const dot = (nx * SUN[0] + ny * SUN[1] + nz * SUN[2]) / l
  return 0.62 + 0.42 * Math.max(dot, 0)
}

/* --------------------------------------------------------- the writer --- */

class Tris {
  pos: number[] = []
  col: number[] = []
  tri(
    a: readonly number[],
    b: readonly number[],
    c: readonly number[],
    ca: Color,
    cb: Color = ca,
    cc: Color = ca,
  ) {
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
    this.col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b)
  }
  /** Quad a-b-c-d (any winding: the material is double sided where it matters). */
  quad(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], col: Color) {
    this.tri(a, b, c, col)
    this.tri(a, c, d, col)
  }
  get triangles() {
    return this.pos.length / 9
  }
}

const tmp = new Color()

/** A face colour with the baked sun for normal (nx, ny, nz). */
function lit(base: Color, nx: number, ny: number, nz: number): Color {
  // A shared scratch colour: `tri` copies the numbers out at once.
  return tmp.copy(base).multiplyScalar(shadeFor(nx, ny, nz))
}

/* ------------------------------------------------------------- ground --- */

/**
 * Ring offsets, metres out from the festival's edge (the first is 2 m inside
 * it, under its ground -- no further, or it would lid the canal's west basin,
 * whose end wall stands 2.6 m in). Dense near, where the bay cuts through;
 * the last ring is pinned to the outer radius.
 */
const RING_OFFSETS = [-3, 0, 5, 10, 16, 22, 29, 36, 44, 52, 61, 70, 80, 90, 101, 112, 124, 137, 151, 166, 182, 200, 220, 245, 275, 310, 350, 400, 460, 530, 610, 700]
const COLUMN_STEP = 1.5

function groundColour(x: number, z: number, y: number, shore: number, fest: number): Color {
  const kind = groundKind(x, z, shore)
  const pal = GROUND[kind]
  const n = valueNoise(x / 40, z / 40)
  const c = pal[0].clone().lerp(pal[1], n)
  if (y < 0.1) c.lerp(C('#6b6450'), Math.min((0.1 - y) / 2.5, 1)) // wet mud at the water
  // Paddy country away from the fields still reads as farmland, not forest.
  const pw = paddyWeight(bearingOf(x, z))
  if (kind !== 'paddy' && kind !== 'shore' && kind !== 'city' && pw > 0) c.lerp(GROUND.paddy[0], pw * 0.35)
  // Next to the festival, its own grass colour, so the two grounds join without a line.
  if (fest < 40) c.lerp(FESTIVAL_GRASS, 1 - Math.max(fest, 0) / 40)
  return c
}

function buildGround(out: Tris) {
  for (const run of BACKDROP_RUNS) {
    const cols: number[] = []
    for (let b = run.from; b <= run.to + 1e-6; b += COLUMN_STEP) cols.push(b)
    const n = RING_OFFSETS.length + 1
    const grid: { p: number[]; c: Color; shore: number; fest: number }[][] = []
    for (const b of cols) {
      const inner = backdropInnerRadius(b)
      const col: { p: number[]; c: Color; shore: number; fest: number }[] = []
      for (let k = 0; k < n; k++) {
        const r = k < n - 1 ? Math.min(inner + RING_OFFSETS[k], BACKDROP_OUTER_RADIUS) : BACKDROP_OUTER_RADIUS
        const [x, z] = atBearing(b, r)
        const shore = shoreDistance(x, z)
        const fest = festivalClearance(x, z, FESTIVAL_BLEND)
        const y = groundYWith(x, z, shore, fest)
        col.push({ p: [x, y, z], c: new Color(), shore, fest })
      }
      grid.push(col)
    }
    // Colour with baked slope shading (central differences on the grid).
    for (let i = 0; i < grid.length; i++) {
      for (let k = 0; k < n; k++) {
        const p = grid[i][k].p
        const pa = grid[Math.max(i - 1, 0)][k].p
        const pb = grid[Math.min(i + 1, grid.length - 1)][k].p
        const pc = grid[i][Math.max(k - 1, 0)].p
        const pd = grid[i][Math.min(k + 1, n - 1)].p
        const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2]
        const vx = pd[0] - pc[0], vy = pd[1] - pc[1], vz = pd[2] - pc[2]
        let nx = uy * vz - uz * vy
        let ny = uz * vx - ux * vz
        let nz = ux * vy - uy * vx
        if (ny < 0) { nx = -nx; ny = -ny; nz = -nz }
        grid[i][k].c = groundColour(p[0], p[2], p[1], grid[i][k].shore, grid[i][k].fest).multiplyScalar(shadeFor(nx, ny, nz) / shadeFor(0, 1, 0))
      }
    }
    for (let i = 0; i + 1 < grid.length; i++) {
      for (let k = 0; k + 1 < n; k++) {
        const a = grid[i][k], b = grid[i + 1][k], c = grid[i + 1][k + 1], d = grid[i][k + 1]
        out.tri(a.p, c.p, b.p, a.c, c.c, b.c)
        out.tri(a.p, d.p, c.p, a.c, d.c, c.c)
      }
    }
  }
}

/* --------------------------------------------------------- buildings --- */

const WALLS = ['#e9e3d3', '#e4d6b4', '#d3dcc6', '#e8cdb0', '#f0ece2', '#d9c7a4', '#c9d4dc'].map(C)
const ROOFS = ['#9a4a2e', '#8a3f28', '#a4553a', '#7c3925', '#94503a'].map(C)
const FLAT_ROOF = C('#8a8780')

type Box = { x: number; z: number; w: number; d: number; h: number; yaw: number; y0: number }

function corners(b: Box, inset = 0, lift = 0): number[][] {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
  const hw = b.w / 2 - inset, hd = b.d / 2 - inset
  return [
    [-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd],
  ].map(([u, v]) => [b.x + u * c - v * s, b.y0 + lift, b.z + u * s + v * c])
}

/** Four walls (no floor, no top). */
function walls(out: Tris, b: Box, col: Color) {
  const lo = corners(b)
  const hi = corners(b, 0, b.h)
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4
    const nx = (lo[i][2] - lo[j][2]), nz = -(lo[i][0] - lo[j][0])
    // Outward normal from the box centre.
    const mx = (lo[i][0] + lo[j][0]) / 2 - b.x, mz = (lo[i][2] + lo[j][2]) / 2 - b.z
    const sgn = nx * mx + nz * mz >= 0 ? 1 : -1
    out.quad(lo[i], lo[j], hi[j], hi[i], lit(col, nx * sgn, 0, nz * sgn))
  }
}

function flatTop(out: Tris, b: Box, col: Color) {
  const hi = corners(b, 0, b.h)
  out.quad(hi[0], hi[1], hi[2], hi[3], lit(col, 0, 1, 0))
}

/** Gable roof along the box's width axis, with eaves overhang. */
function gable(out: Tris, b: Box, rise: number, col: Color) {
  const e = 0.6
  const eave = corners({ ...b, w: b.w + 2 * e, d: b.d + 2 * e }, 0, b.h)
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
  const hw = b.w / 2 + e
  const ridgeA = [b.x - hw * c, b.y0 + b.h + rise, b.z - hw * s]
  const ridgeB = [b.x + hw * c, b.y0 + b.h + rise, b.z + hw * s]
  // Slope normals: across the ridge (local v axis), tilted up.
  const vx = -s, vz = c
  const k = rise / (b.d / 2 + e)
  out.quad(eave[0], eave[1], ridgeB, ridgeA, lit(col, -vx * k, 1, -vz * k))
  out.quad(eave[3], eave[2], ridgeB, ridgeA, lit(col, vx * k, 1, vz * k))
  // Gable ends.
  const wall = WALLS[0]
  out.tri(eave[0], eave[3], ridgeA, lit(wall, -c, 0, -s))
  out.tri(eave[1], eave[2], ridgeB, lit(wall, c, 0, s))
}

/** Four-sided pyramid (hip roof / spire) on a box's top. */
function pyramid(out: Tris, b: Box, rise: number, col: Color, overhang = 0.5) {
  const base = corners({ ...b, w: b.w + 2 * overhang, d: b.d + 2 * overhang }, 0, b.h)
  const apex = [b.x, b.y0 + b.h + rise, b.z]
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4
    const mx = (base[i][0] + base[j][0]) / 2 - b.x, mz = (base[i][2] + base[j][2]) / 2 - b.z
    out.tri(base[i], base[j], apex, lit(col, mx, Math.max(b.w, b.d) / 2 / Math.max(rise, 0.1), mz))
  }
}

/**
 * The height function buildings and fields stand on. The scatter swaps in a
 * cheaper one for a cell that is wholly inland (see `buildBackdrop`).
 */
let yAt: (x: number, z: number) => number = backdropGroundY

function groundUnder(x: number, z: number, w: number, d: number): number {
  const r = Math.max(w, d) / 2
  return Math.min(yAt(x - r, z - r), yAt(x + r, z - r), yAt(x - r, z + r), yAt(x + r, z + r)) - 0.4
}

function house(out: Tris, x: number, z: number, yaw: number, r: () => number) {
  const w = 7 + r() * 5
  const d = 5 + r() * 3
  const flat = r() < 0.3
  const h = flat ? (r() < 0.5 ? 6.5 : 3.6) : 3.2 + r() * 1.4
  const b: Box = { x, z, w, d, h, yaw, y0: groundUnder(x, z, w, d) }
  b.h += 0.4
  walls(out, b, WALLS[Math.floor(r() * WALLS.length)])
  if (flat) flatTop(out, b, FLAT_ROOF)
  else if (r() < 0.45) pyramid(out, b, 2.2 + r(), ROOFS[Math.floor(r() * ROOFS.length)], 0.6)
  else gable(out, b, 2 + r() * 0.8, ROOFS[Math.floor(r() * ROOFS.length)])
  return b
}

function shed(out: Tris, x: number, z: number, yaw: number, r: () => number) {
  const b: Box = { x, z, w: 5 + r() * 3, d: 3.5 + r() * 1.5, h: 2.6, yaw, y0: 0 }
  b.y0 = groundUnder(x, z, b.w, b.d)
  b.h += 0.4
  walls(out, b, C('#a08a68'))
  gable(out, b, 1.2, C('#5b5348'))
}

const WHITE = C('#f2f0ea')
const GOLD = C('#d4a83a')
const LATERITE = C('#9a5a3c')
const COPPER = C('#5f3a2c')
const GREEN = C('#3f8a5a')

function church(out: Tris, x: number, z: number, yaw: number) {
  const nave: Box = { x, z, w: 10, d: 17, h: 9, yaw, y0: groundUnder(x, z, 10, 17) }
  walls(out, nave, WHITE)
  gable(out, { ...nave, w: nave.d, d: nave.w, yaw: yaw + Math.PI / 2 }, 4, C('#8e3f2a'))
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const tx = x - s * 10, tz = z + c * 10 // the tower at the front end
  const tower: Box = { x: tx, z: tz, w: 4.2, d: 4.2, h: 20, yaw, y0: groundUnder(tx, tz, 4.2, 4.2) }
  walls(out, tower, WHITE)
  pyramid(out, tower, 8, WHITE, 0.2)
  const cross: Box = { x: tx, z: tz, w: 0.4, d: 0.4, h: 2.4, yaw, y0: tower.y0 + tower.h + 8 }
  walls(out, cross, GOLD)
  walls(out, { ...cross, w: 1.6, h: 0.35, y0: cross.y0 + 1.5 }, GOLD)
}

function temple(out: Tris, x: number, z: number, yaw: number) {
  const y0 = groundUnder(x, z, 16, 16)
  const plinth: Box = { x, z, w: 16, d: 16, h: 1.4, yaw, y0 }
  walls(out, plinth, LATERITE)
  flatTop(out, plinth, LATERITE)
  const shrine: Box = { x, z, w: 9, d: 9, h: 4.5, yaw, y0: y0 + 1.4 }
  walls(out, shrine, C('#b8714a'))
  pyramid(out, shrine, 3.2, COPPER, 1.4)
  const upper: Box = { x, z, w: 5, d: 5, h: 2.4, yaw, y0: shrine.y0 + shrine.h + 1.6 }
  walls(out, upper, C('#b8714a'))
  pyramid(out, upper, 2.8, COPPER, 0.9)
  // The kodimaram: the gold flag mast in front of the shrine.
  const c = Math.cos(yaw), s = Math.sin(yaw)
  walls(out, { x: x - s * 11, z: z + c * 11, w: 0.6, d: 0.6, h: 17, yaw, y0: groundUnder(x - s * 11, z + c * 11, 1, 1) }, GOLD)
}

function mosque(out: Tris, x: number, z: number, yaw: number) {
  const hall: Box = { x, z, w: 13, d: 13, h: 7.5, yaw, y0: groundUnder(x, z, 13, 13) }
  walls(out, hall, WHITE)
  flatTop(out, hall, WHITE)
  pyramid(out, { ...hall, w: 6, d: 6, y0: hall.y0, h: hall.h }, 5, GREEN, 0.4)
  const c = Math.cos(yaw), s = Math.sin(yaw)
  for (const side of [-1, 1]) {
    const mx = x + c * 7.5 * side, mz = z + s * 7.5 * side
    const m: Box = { x: mx, z: mz, w: 1.7, d: 1.7, h: 22, yaw, y0: groundUnder(mx, mz, 2, 2) }
    walls(out, m, WHITE)
    pyramid(out, m, 3, GREEN, 0.3)
  }
}

/* --------------------------------------------------------- paddies --- */

const FIELD = ['#7fae3e', '#8fbc45', '#9cc24a', '#a9c95a', '#c9b25a', '#d6bf63', '#b9b257', '#6f9a86'].map(C)

function field(out: Tris, b0: number, b1: number, d0: number, d1: number, col: Color) {
  const pts = [[b0, d0], [b1, d0], [b1, d1], [b0, d1]].map(([b, d]) => {
    const [x, z] = atBearing(b, backdropInnerRadius(b) + d)
    return [x, yAt(x, z) + 0.45, z]
  })
  out.quad(pts[0], pts[1], pts[2], pts[3], col)
}

/* ----------------------------------------------------------- lanes --- */

const LANE_TOP = C('#a5805a')
const LANE_BANK = C('#6d6438')
/** The lane's crown over the ground: just above the fields, which lie at 0.45. */
const LANE_LIFT = 0.75
/** Horizontal run of the grassy shoulder down to the ground, metres. */
const LANE_SHOULDER = 1.6

/** The laterite lanes over the filled canal: raised bund roads with sloping shoulders. */
function buildLanes(out: Tris) {
  const half = LANE_WIDTH / 2
  for (const line of COUNTRY_LANES) {
    // Resample every ~6 m so the lane follows the ground.
    const pts: [number, number][] = []
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, az] = line[i], [bx, bz] = line[i + 1]
      const n = Math.max(1, Math.round(dist2d(bx - ax, bz - az) / 6))
      for (let k = 0; k < n; k++) pts.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
    }
    pts.push([line[line.length - 1][0], line[line.length - 1][1]])
    let prev: number[][] | null = null
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, pts.length - 1)]
      const l = dist2d(b[0] - a[0], b[1] - a[1]) || 1
      const nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l
      const [x, z] = pts[i]
      const top = backdropGroundY(x, z) + LANE_LIFT
      const row = [-half - LANE_SHOULDER, -half, half, half + LANE_SHOULDER].map((v, j) => {
        const px = x + nx * v, pz = z + nz * v
        return [px, j === 0 || j === 3 ? backdropGroundY(px, pz) - 0.3 : top, pz]
      })
      if (prev) {
        out.quad(prev[0], prev[1], row[1], row[0], lit(LANE_BANK, 0, 1, 0))
        out.quad(prev[1], prev[2], row[2], row[1], lit(LANE_TOP, 0, 1, 0))
        out.quad(prev[2], prev[3], row[3], row[2], lit(LANE_BANK, 0, 1, 0))
      }
      prev = row
    }
  }
}

/* ------------------------------------------------------------- trees --- */

export const TREE_KINDS = { palm: 0, broad: 1 } as const
type TreeKind = (typeof TREE_KINDS)[keyof typeof TREE_KINDS]

class Trees {
  pos: number[] = []
  uv: number[] = []
  col: number[] = []
  idx: number[] = []
  count = 0
  private vert(x: number, y: number, z: number, u: number, v: number, c: Color) {
    this.pos.push(x, y, z)
    this.uv.push(u, v)
    this.col.push(c.r, c.g, c.b)
    return this.pos.length / 3 - 1
  }
  add(kind: TreeKind, x: number, y0: number, z: number, h: number, yaw: number, tint: Color) {
    const y = y0 - 0.3
    const w = kind === 0 ? h * 0.62 : h * 0.95
    // Side tiles: palm u 0..0.25, broad 0.25..0.5. Top tiles: palm (0.5..0.75, 0..0.5), broad (0.5..0.75, 0.5..1).
    const u0 = kind === 0 ? 0 : 0.25
    const u1 = u0 + 0.25
    for (let q = 0; q < 2; q++) {
      const a = yaw + (q * Math.PI) / 2
      const dx = (Math.cos(a) * w) / 2, dz = (Math.sin(a) * w) / 2
      const i0 = this.vert(x - dx, y, z - dz, u0, 0, tint)
      const i1 = this.vert(x + dx, y, z + dz, u1, 0, tint)
      const i2 = this.vert(x + dx, y + h, z + dz, u1, 1, tint)
      const i3 = this.vert(x - dx, y + h, z - dz, u0, 1, tint)
      this.idx.push(i0, i1, i2, i0, i2, i3)
    }
    // A flat crown seen from above (the opening camera looks down 27 degrees).
    const cy = y + h * (kind === 0 ? 0.86 : 0.62)
    const cr = kind === 0 ? w * 0.5 : w * 0.46
    const v0 = kind === 0 ? 0 : 0.5
    const ca = Math.cos(yaw), sa = Math.sin(yaw)
    const corner = (u: number, v: number) => [x + (u * ca - v * sa) * cr, z + (u * sa + v * ca) * cr]
    const k = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
    const top = tint.clone().multiplyScalar(1.08)
    const j0 = this.vert(k[0][0], cy, k[0][1], 0.5, v0, top)
    const j1 = this.vert(k[1][0], cy, k[1][1], 0.75, v0, top)
    const j2 = this.vert(k[2][0], cy, k[2][1], 0.75, v0 + 0.5, top)
    const j3 = this.vert(k[3][0], cy, k[3][1], 0.5, v0 + 0.5, top)
    this.idx.push(j0, j1, j2, j0, j2, j3)
    this.count++
  }
}

/* ------------------------------------------------------------- atlas --- */

export const ATLAS_W = 256
export const ATLAS_H = 128

function distSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  return Math.sqrt(segDist2(px, py, ax, ay, bx, by))
}
function segDist2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const ex = bx - ax, ez = bz - az
  const len2 = ex * ex + ez * ez
  let t = len2 > 0 ? ((px - ax) * ex + (pz - az) * ez) / len2 : 0
  t = t < 0 ? 0 : t > 1 ? 1 : t
  const dx = ax + ex * t - px, dz = az + ez * t - pz
  return dx * dx + dz * dz
}

/**
 * The tree atlas, painted in code: four tiles across 256 x 128.
 *   u 0.00-0.25  coconut palm, side      u 0.25-0.50  broadleaf, side
 *   u 0.50-0.75  palm crown from above (v 0-0.5), broadleaf crown (v 0.5-1)
 * Row 0 is the BOTTOM (v = 0), as a DataTexture uploads it.
 */
export function paintTreeAtlas(): Uint8Array {
  const data = new Uint8Array(ATLAS_W * ATLAS_H * 4)
  const set = (x: number, y: number, r: number, g: number, b: number) => {
    const i = (y * ATLAS_W + x) * 4
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255
  }
  // Palm side: curved trunk + drooping fronds from the crown.
  const crown = [32, 104]
  const fronds: number[][][] = []
  const frondBox: number[][] = []
  for (let f = 0; f < 9; f++) {
    const a = -Math.PI * 0.95 + (f / 8) * Math.PI * 0.9 + 0.05
    const len = 24 + (f % 3) * 3
    const pts: number[][] = []
    for (let t = 0; t <= 1.0001; t += 0.2) {
      const droop = t * t * 18
      pts.push([crown[0] + Math.cos(a) * len * t * 1.05, crown[1] - Math.sin(a) * len * t * 0.55 - droop])
    }
    fronds.push(pts)
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1])
    frondBox.push([Math.min(...xs) - 3, Math.max(...xs) + 3, Math.min(...ys) - 3, Math.max(...ys) + 3])
  }
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 64; x++) {
      const tx = 32 + Math.sin((y / 104) * 1.6) * 4
      if (y < 104 && Math.abs(x - tx) < 1.6 + (104 - y) / 104) {
        set(x, y, 112 + (y % 7) * 3, 96, 74)
        continue
      }
      let best = 99
      for (let f = 0; f < fronds.length; f++) {
        const [x0, x1, y0, y1] = frondBox[f]
        if (x < x0 || x > x1 || y < y0 || y > y1) continue
        const pts = fronds[f]
        for (let i = 0; i + 1 < pts.length; i++) best = Math.min(best, distSeg(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]))
      }
      if (best < 2.3) {
        const g = 120 + ((x * 7 + y * 3) % 30)
        set(x, y, 52, g, 44)
      } else if (dist2d(x - crown[0], y - crown[1]) < 4) set(x, y, 90, 110, 40)
    }
  }
  // Broadleaf side: short trunk + clustered canopy blobs.
  const blobs = [[32, 74, 22], [18, 64, 14], [46, 64, 14], [24, 88, 14], [42, 90, 13], [32, 100, 11]]
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 64; x++) {
      const X = x + 64
      let inside = false
      let shade = 0
      for (const [bx, by, br] of blobs) {
        const d = dist2d(x - bx, (y - by) * 1.1)
        if (d < br) { inside = true; shade = Math.max(shade, 1 - d / br + (y - 50) / 120) }
      }
      if (inside) {
        const n = ((x * 13 + y * 7) % 11) / 11
        const k = 0.55 + 0.45 * Math.min(Math.max(shade, 0), 1) + n * 0.12
        set(X, y, Math.round(48 * k), Math.round(112 * k), Math.round(42 * k))
      } else if (y < 58 && Math.abs(x - 32) < 2.4) set(X, y, 96, 78, 60)
    }
  }
  // Palm crown from above: a star of fronds (v 0-0.5 = rows 0-63).
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const dx = x - 32, dy = y - 32
      const r = dist2d(dx, dy)
      const a = Math.atan2(dy, dx)
      const fr = Math.abs(Math.sin(a * 4.5))
      if (r < 30 && (fr < 0.28 + (1 - r / 30) * 0.5 || r < 5)) set(x + 128, y, 56, 128 + ((x + y) % 20), 46)
    }
  }
  // Broadleaf crown from above: a lumpy disc (rows 64-127).
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const dx = x - 32, dy = y - 32
      const a = Math.atan2(dy, dx)
      const edge = 26 + 3 * Math.sin(a * 5) + 2 * Math.sin(a * 9)
      const r = dist2d(dx, dy)
      if (r < edge) {
        const k = 0.7 + 0.3 * (1 - r / edge) + ((x * 5 + y * 11) % 9) / 60
        set(x + 128, y + 64, Math.round(50 * k), Math.round(110 * k), Math.round(42 * k))
      }
    }
  }
  // Spread colour into transparent texels so mip levels do not halo dark.
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) { data[i] = 50; data[i + 1] = 100; data[i + 2] = 44 }
  }
  return data
}

function createAtlas(): DataTexture {
  const tex = new DataTexture(paintTreeAtlas(), ATLAS_W, ATLAS_H, RGBAFormat, UnsignedByteType)
  tex.colorSpace = SRGBColorSpace
  tex.generateMipmaps = true
  tex.minFilter = LinearMipmapLinearFilter
  tex.magFilter = LinearFilter
  tex.anisotropy = 1
  tex.needsUpdate = true
  return tex
}

/** A soft round dot for the lights, 16 x 16. */
function createDot(): DataTexture {
  const n = 16
  const data = new Uint8Array(n * n * 4)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = dist2d(x - 7.5, y - 7.5) / 7.5
    const a = Math.max(0, 1 - d)
    const i = (y * n + x) * 4
    data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; data[i + 3] = Math.round(255 * Math.min(1, a * a * 1.8))
  }
  const tex = new DataTexture(data, n, n, RGBAFormat, UnsignedByteType)
  tex.magFilter = LinearFilter
  tex.minFilter = LinearFilter
  tex.generateMipmaps = false
  tex.needsUpdate = true
  return tex
}

/* ------------------------------------------------------------ lights --- */

class Lights {
  pos: number[] = []
  col: number[] = []
  add(x: number, y: number, z: number, c: Color) {
    this.pos.push(x, y, z)
    this.col.push(c.r * LIGHT_GAIN, c.g * LIGHT_GAIN, c.b * LIGHT_GAIN)
  }
  get count() {
    return this.pos.length / 3
  }
}

const WARM = C('#ffc27a')
const SODIUM = C('#ffa94a')
const COOL = C('#e6ecff')
/** Extra lamps per 44 x 40 m cell of country, by what covers it. */
const COUNTRY_LIGHTS: Record<Exclude<GroundKind, 'city'>, number> = { shore: 0.8, paddy: 0.7, grove: 2.2, forest: 1.5, hill: 0.8 }
/** Lamps are brighter than white-on-screen, so they carry through the haze. */
const LIGHT_GAIN = 2.2
const STAR_COLOURS = ['#ff4a4a', '#ffd84a', '#5aff7a', '#ff7ad9'].map(C)

/* -------------------------------------------------------------- build --- */

export type BackdropStats = {
  groundTriangles: number
  trees: number
  treeTriangles: number
  lights: number
  houses: number
  fields: number
  spires: number
  buildMs: number
  /** Where the build time went, ms. */
  parts: { ground: number; scatter: number; atlas: number }
}

export type BackdropBuild = {
  ground: BufferGeometry
  trees: BufferGeometry
  lights: BufferGeometry
  groundMaterial: MeshBasicMaterial
  treeMaterial: MeshBasicMaterial
  lightMaterial: PointsMaterial
  stats: BackdropStats
  /** 0 = day, 1 = night. Uniform writes only: never recompiles. */
  setNight(night: number): void
  dispose(): void
}

/** Everything lies within the outer radius of the centre, up to the hill tops. */
const WORLD_SPHERE = new Sphere(new Vector3(BACKDROP_CENTRE[0], 0, BACKDROP_CENTRE[1]), BACKDROP_OUTER_RADIUS + 60)

const DAY_TINT = new Color(1, 1, 1)
const DUSK_TINT = new Color(0.62, 0.5, 0.48)
const NIGHT_TINT = new Color(0.17, 0.19, 0.28)

/** The tint at a night factor: day -> dusk -> night. */
export function backdropTint(night: number, out = new Color()): Color {
  const n = Math.min(Math.max(night, 0), 1)
  if (n < 0.5) return out.copy(DAY_TINT).lerp(DUSK_TINT, n / 0.5)
  return out.copy(DUSK_TINT).lerp(NIGHT_TINT, (n - 0.5) / 0.5)
}

/** Light opacity at a night factor: off by day, on from dusk. */
export function backdropLightOpacity(night: number): number {
  const t = Math.min(Math.max((night - 0.3) / 0.4, 0), 1)
  return t * t * (3 - 2 * t)
}

export function buildBackdrop(seed = 0x4b0c41): BackdropBuild {
  const t0 = performance.now()
  const r = rng(seed)
  // The country lights roll their own dice, so tuning them never moves a tree.
  const rl = rng(seed ^ 0x51f3)
  const ground = new Tris()
  const trees = new Trees()
  const lights = new Lights()
  let houses = 0
  let fields = 0
  let spires = 0

  buildGround(ground)
  buildLanes(ground)
  const tGround = performance.now()

  const palmTint = () => C('#ffffff').multiplyScalar(0.82 + r() * 0.3)
  const broadTint = () => new Color(0.75 + r() * 0.25, 0.8 + r() * 0.25, 0.7 + r() * 0.2)

  const rand = (a: number, b: number) => a + (b - a) * r()
  const dry = (x: number, z: number, margin = 0) => inBackdropLand(x, z) && (margin <= 0 || shoreDistance(x, z) >= DRY_FROM + margin)
  const yawTo = (x: number, z: number) =>
    Math.atan2(x - BACKDROP_CENTRE[0], -(z - BACKDROP_CENTRE[1])) + (r() < 0.5 ? 0 : Math.PI / 2)

  // Cells over the land, by depth out from the festival's edge.
  const DEPTH_STEP = 40
  const ARC = 44
  const spireAt: { x: number; z: number }[] = []
  for (const run of BACKDROP_RUNS) {
    for (let d0 = 0; d0 < BACKDROP_OUTER_RADIUS - 200; d0 += DEPTH_STEP) {
      const approxR = 230 + d0
      const step = (ARC / approxR) * (180 / Math.PI)
      for (let b0 = run.from; b0 + step <= run.to; b0 += step) {
        const bc = b0 + step / 2
        const inner = backdropInnerRadius(bc)
        if (!Number.isFinite(inner)) continue
        const dc = d0 + DEPTH_STEP / 2
        const rc = inner + dc
        if (rc > BACKDROP_OUTER_RADIUS - 40) continue
        const [cx, cz] = atBearing(bc, rc)
        const far = rc
        if (far > MAX_DETAIL_R + 80) continue
        const shore = shoreDistance(cx, cz)
        if (shore < -10) continue // a cell out on the water
        const kind = groundKind(cx, cz, shore)
        // A cell wholly inland (every point in it at least CELL_REACH from its
        // centre's clearances) needs no per-point keep-out queries: the bank
        // and the festival blend are both saturated there. Most cells are.
        const interiorShore = shore - CELL_REACH >= 24
        const cellFest = festivalClearance(cx, cz, FESTIVAL_BLEND + CELL_REACH + 5)
        const interiorFest = cellFest - CELL_REACH >= FESTIVAL_BLEND
        const probeShore = (x: number, z: number) => (interiorShore ? shore - CELL_REACH : shoreDistance(x, z))
        const probeFest = (x: number, z: number) => (interiorFest ? FESTIVAL_BLEND : festivalClearance(x, z, FESTIVAL_BLEND))
        const dry = (x: number, z: number, margin = 0) =>
          probeShore(x, z) >= DRY_FROM + Math.max(margin, 0) && probeFest(x, z) >= 0
        const cellY = (x: number, z: number) => groundYWith(x, z, probeShore(x, z), probeFest(x, z))
        yAt = cellY
        const detail = far > MAX_DETAIL_R ? 0.3 : far > 560 ? 0.6 : 1
        const inCell = (dice = r): readonly [number, number] => {
          const b = b0 + step * (0.1 + 0.8 * dice())
          const dd = d0 + DEPTH_STEP * (0.1 + 0.8 * dice())
          return atBearing(b, backdropInnerRadius(b) + dd)
        }
        const tree = (palm: boolean, hMin: number, hMax: number, k = 1) => {
          const [x, z] = inCell()
          const sh = probeShore(x, z)
          if (sh < DRY_FROM) return
          const fc = probeFest(x, z)
          if (fc < 0 || laneDistance(x, z) < LANE_WIDTH / 2 + 2) return
          const y = groundYWith(x, z, sh, fc)
          trees.add(palm ? 0 : 1, x, y, z, rand(hMin, hMax), r() * 3, (palm ? palmTint() : broadTint()).multiplyScalar(k))
        }
        // Coconut palms crowd every water edge: the backwater bank of Kerala.
        if (shore < 30 && kind !== 'city') for (let i = 0; i < 6 * detail; i++) tree(true, 11, 18)

        // Night: porch lamps and village lights over the country, above the
        // bushes, so the land past the towers does not go black.
        if (kind !== 'city') {
          const n = Math.floor(COUNTRY_LIGHTS[kind] * (0.4 + 1.2 * rl()) + rl())
          for (let i = 0; i < n; i++) {
            const [x, z] = inCell(rl)
            if (dry(x, z)) lights.add(x, cellY(x, z) + 4 + 7 * rl(), z, rl() < 0.8 ? WARM : rl() < 0.6 ? SODIUM : COOL)
          }
        }

        if (kind === 'paddy') {
          // A cell of fields: 2-3 along, 1-2 deep, bunds between.
          const nb = 2 + Math.floor(r() * 2)
          const nd = 1 + Math.floor(r() * 2)
          const gapB = (1.6 / approxR) * (180 / Math.PI)
          const base = Math.floor(r() * FIELD.length)
          for (let i = 0; i < nb; i++) {
            for (let j = 0; j < nd; j++) {
              if (r() < 0.06) continue
              const fb0 = b0 + (step * i) / nb + gapB / 2
              const fb1 = b0 + (step * (i + 1)) / nb - gapB / 2
              const fd0 = d0 + (DEPTH_STEP * j) / nd + 0.8
              const fd1 = d0 + (DEPTH_STEP * (j + 1)) / nd - 0.8
              const ok = [[fb0, fd0], [fb1, fd0], [fb1, fd1], [fb0, fd1]].every(([fb, fd]) => {
                const [x, z] = atBearing(fb, backdropInnerRadius(fb) + fd)
                return dry(x, z) && probeFest(x, z) > 4
              })
              if (!ok) continue
              const pick = r() < 0.65 ? base : Math.floor(r() * FIELD.length)
              field(ground, fb0, fb1, fd0, fd1, FIELD[pick].clone().multiplyScalar(0.92 + r() * 0.12))
              fields++
            }
          }
          if (r() < 0.14) {
            const [x, z] = inCell()
            if (dry(x, z, 4) && laneDistance(x, z) > 9) {
              shed(ground, x, z, yawTo(x, z), r)
              if (r() < 0.6) lights.add(x, cellY(x, z) + 2.5, z, WARM)
            }
          }
          if (r() < 0.3 * detail) tree(true, 10, 16)
        } else if (kind === 'city') {
          for (let i = 0; i < 3 * detail; i++) tree(r() < 0.5, 8, 13)
          const nl = Math.round(rand(10, 16) * detail)
          for (let i = 0; i < nl; i++) {
            const [x, z] = inCell()
            if (dry(x, z)) lights.add(x, cellY(x, z) + rand(2, 16), z, r() < 0.62 ? WARM : COOL)
          }
        } else if (kind === 'hill') {
          const n = Math.round(rand(5, 10) * detail)
          for (let i = 0; i < n; i++) tree(false, 12, 20, 0.85)
          if (r() < 0.05) {
            const [x, z] = inCell()
            if (dry(x, z)) lights.add(x, cellY(x, z) + 3, z, WARM)
          }
        } else if (kind === 'grove' || kind === 'forest') {
          const grove = kind === 'grove'
          const n = Math.round((grove ? rand(10, 18) : rand(9, 15)) * detail)
          for (let i = 0; i < n; i++) {
            const palm = grove ? r() < 0.85 : r() < 0.3
            tree(palm, palm ? 11 : 9, palm ? 18 : 16)
          }
          // Homesteads under the palms.
          const nh = far > MAX_DETAIL_R ? 0 : grove ? Math.floor(rand(0.4, 3.4)) : Math.floor(rand(0, 1.7))
          for (let i = 0; i < nh; i++) {
            const [x, z] = inCell()
            if (!dry(x, z, 5) || laneDistance(x, z) < 11) continue
            house(ground, x, z, yawTo(x, z), r)
            houses++
            const y = cellY(x, z)
            if (r() < 0.6) lights.add(x, y + 2.2, z, WARM)
            if (r() < 0.22) lights.add(x + 2, y + 4.2, z, STAR_COLOURS[Math.floor(r() * STAR_COLOURS.length)])
          }
          // A landmark now and then: church, temple or mosque.
          if (dc > 40 && dc < 300 && far < 620 && r() < 0.11) {
            const [x, z] = [cx, cz]
            if (dry(x, z, 14) && laneDistance(x, z) > 22 && spireAt.every((p) => dist2d(p.x - x, p.z - z) > 130)) {
              const pick = spireAt.length % 4
              if (pick === 0 || pick === 2) church(ground, x, z, yawTo(x, z))
              else if (pick === 1) temple(ground, x, z, yawTo(x, z))
              else mosque(ground, x, z, yawTo(x, z))
              spireAt.push({ x, z })
              spires++
              const y = cellY(x, z)
              lights.add(x, y + 9, z, WARM)
              lights.add(x, y + 24, z, pick === 3 ? C('#7aff9a') : WARM)
            }
          }
        }
      }
    }
    yAt = backdropGroundY
    // A country road round the land, 70 m out from the festival, with its lamps.
    for (let b = run.from + 1; b <= run.to - 1; ) {
      const inner = backdropInnerRadius(b)
      const [x, z] = atBearing(b, inner + 70)
      const city = inCityZone(x, z)
      const gap = valueNoise(b * 0.35, 1.7) < 0.25 && !city
      if (!gap && dry(x, z)) lights.add(x, backdropGroundY(x, z) + 6, z, city ? COOL : SODIUM)
      b += ((city ? 11 : 18) / (inner + 70)) * (180 / Math.PI)
    }
  }

  const tScatter = performance.now()
  // ---- buffers ----
  const groundGeo = new BufferGeometry()
  groundGeo.setAttribute('position', new BufferAttribute(new Float32Array(ground.pos), 3))
  groundGeo.setAttribute('color', new BufferAttribute(new Float32Array(ground.col), 3))
  groundGeo.boundingSphere = WORLD_SPHERE.clone()

  const treeGeo = new BufferGeometry()
  treeGeo.setAttribute('position', new BufferAttribute(new Float32Array(trees.pos), 3))
  treeGeo.setAttribute('uv', new BufferAttribute(new Float32Array(trees.uv), 2))
  treeGeo.setAttribute('color', new BufferAttribute(new Float32Array(trees.col), 3))
  treeGeo.setIndex(new BufferAttribute(new Uint32Array(trees.idx), 1))
  treeGeo.boundingSphere = WORLD_SPHERE.clone()

  const lightGeo = new BufferGeometry()
  lightGeo.setAttribute('position', new BufferAttribute(new Float32Array(lights.pos), 3))
  lightGeo.setAttribute('color', new BufferAttribute(new Float32Array(lights.col), 3))
  lightGeo.boundingSphere = WORLD_SPHERE.clone()

  const groundMaterial = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })
  groundMaterial.name = 'canary-backdrop-ground'
  const tAtlas0 = performance.now()
  const atlas = createAtlas()
  const tAtlas = performance.now() - tAtlas0
  const treeMaterial = new MeshBasicMaterial({ vertexColors: true, map: atlas, alphaTest: 0.5, side: DoubleSide })
  treeMaterial.name = 'canary-backdrop-trees'
  const dot = createDot()
  const lightMaterial = new PointsMaterial({
    size: 3.2,
    sizeAttenuation: false,
    vertexColors: true,
    map: dot,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    opacity: 0,
  })
  lightMaterial.name = 'canary-backdrop-lights'

  const tint = new Color()
  const setNight = (night: number) => {
    backdropTint(night, tint)
    groundMaterial.color.copy(tint)
    treeMaterial.color.copy(tint)
    lightMaterial.opacity = backdropLightOpacity(night)
  }
  setNight(0)

  const stats: BackdropStats = {
    groundTriangles: ground.triangles,
    trees: trees.count,
    treeTriangles: trees.idx.length / 3,
    lights: lights.count,
    houses,
    fields,
    spires,
    buildMs: performance.now() - t0,
    parts: { ground: tGround - t0, scatter: tScatter - tGround, atlas: tAtlas },
  }

  return {
    ground: groundGeo,
    trees: treeGeo,
    lights: lightGeo,
    groundMaterial,
    treeMaterial,
    lightMaterial,
    stats,
    setNight,
    dispose() {
      groundGeo.dispose()
      treeGeo.dispose()
      lightGeo.dispose()
      groundMaterial.dispose()
      treeMaterial.dispose()
      lightMaterial.dispose()
      atlas.dispose()
      dot.dispose()
    },
  }
}
