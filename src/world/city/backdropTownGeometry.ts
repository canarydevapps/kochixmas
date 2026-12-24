/**
 * The backdrop town (`backdropTownPlan.ts`) as ONE merged mesh under ONE material:
 * a single draw call for the whole row.
 *
 * The material is the city's own facade shader (`facade.ts`): vertex colour
 * for each wash, and the windows, shopfronts, floor lines, tile courses and
 * the few rooms lit after dark drawn in the fragment stage from the `aFacade`
 * attribute. Lit rooms are emissive in that shader; there are no lights. No
 * per-frame work: night is a uniform written when it changes.
 */
import { BufferAttribute, BufferGeometry, Color, type Material } from 'three'
import {
  BACKDROP_EAVE,
  BACKDROP_TOWN,
  BACKDROP_WASHES,
  type BackdropBuilding,
} from './backdropTownPlan'
import { CLUTTER_COLORS, ROOF_COLORS, TRIM_COLOR } from './buildingProfiles'
import { FACADE, createFacadeMaterial } from './facade'

type V3 = readonly [number, number, number]
type F4 = readonly [number, number, number, number]

/** Wall base, a little under the ground so no seam shows at the shore. */
const BASE_Y = -0.25

class Soup {
  readonly positions: number[] = []
  readonly normals: number[] = []
  readonly colors: number[] = []
  readonly facade: number[] = []
  readonly indices: number[] = []

  /**
   * A convex polygon (3 or 4 points) facing `outward`. The winding is fixed
   * up here from the cross product, so callers only say which way is out.
   */
  poly(pts: V3[], outward: V3, c: Color, f: F4[]) {
    const [a, b, d] = pts
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
    let n: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
    if (n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2] < 0) {
      pts = [...pts].reverse()
      f = [...f].reverse()
      n = [-n[0], -n[1], -n[2]]
    }
    const l = Math.hypot(n[0], n[1], n[2]) || 1
    const base = this.positions.length / 3
    for (let i = 0; i < pts.length; i += 1) {
      this.positions.push(pts[i][0], pts[i][1], pts[i][2])
      this.normals.push(n[0] / l, n[1] / l, n[2] / l)
      this.colors.push(c.r, c.g, c.b)
      const fi = f[i] ?? f[0]
      this.facade.push(fi[0], fi[1], fi[2], fi[3])
    }
    for (let i = 1; i + 1 < pts.length; i += 1) this.indices.push(base, base + i, base + i + 1)
  }

  /** An axis-aligned box with plain (window-less) faces, top included. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: Color) {
    const plain: F4[] = [[0, 1, 0, FACADE.PLAIN]]
    this.poly([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], [1, 0, 0], c, plain)
    this.poly([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], c, plain)
    this.poly([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], c, plain)
    this.poly([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, -1], c, plain)
    this.poly([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0], c, plain)
  }
}

/** Walls with the window pattern; `u` runs along each wall from its corner. */
function walls(s: Soup, b: BackdropBuilding, c: Color) {
  const kind = b.floors <= 3 && !b.tall ? FACADE.LOW : FACADE.RESIDENTIAL
  const top = b.height
  const wall = (p0: [number, number], p1: [number, number], out: V3) => {
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    const bay = len / Math.max(1, Math.round(len / 3))
    const f0: F4 = [0, bay, b.seed, kind]
    const f1: F4 = [len, bay, b.seed, kind]
    s.poly(
      [
        [p0[0], BASE_Y, p0[1]],
        [p1[0], BASE_Y, p1[1]],
        [p1[0], top, p1[1]],
        [p0[0], top, p0[1]],
      ],
      out,
      c,
      [f0, f1, f1, f0],
    )
  }
  wall([b.maxX, b.minZ], [b.maxX, b.maxZ], [1, 0, 0])
  wall([b.minX, b.maxZ], [b.minX, b.minZ], [-1, 0, 0])
  wall([b.minX, b.minZ], [b.maxX, b.minZ], [0, 0, -1])
  wall([b.maxX, b.maxZ], [b.minX, b.maxZ], [0, 0, 1])
}

/** A Mangalore-tile hip roof over the walls plus eaves, ridge on the long axis. */
function hipRoof(s: Soup, b: BackdropBuilding, tile: Color, soffit: Color) {
  const e = BACKDROP_EAVE
  const x0 = b.minX - e
  const x1 = b.maxX + e
  const z0 = b.minZ - e
  const z1 = b.maxZ + e
  const y = b.height
  const along = z1 - z0 >= x1 - x0
  const half = (along ? x1 - x0 : z1 - z0) / 2
  const rise = half * 0.62
  const top = y + rise
  const slope = Math.hypot(half, rise)
  const eave: F4 = [0, 1, 0, FACADE.TILE]
  const ridge: F4 = [slope, 1, 0, FACADE.TILE]
  if (along) {
    const cx = (x0 + x1) / 2
    const ra: V3 = [cx, top, z0 + half]
    const rb: V3 = [cx, top, z1 - half]
    s.poly([[x0, y, z0], [x0, y, z1], rb, ra], [-1, 1, 0], tile, [eave, eave, ridge, ridge])
    s.poly([[x1, y, z1], [x1, y, z0], ra, rb], [1, 1, 0], tile, [eave, eave, ridge, ridge])
    s.poly([[x0, y, z0], [x1, y, z0], ra], [0, 1, -1], tile, [eave, eave, ridge])
    s.poly([[x1, y, z1], [x0, y, z1], rb], [0, 1, 1], tile, [eave, eave, ridge])
  } else {
    const cz = (z0 + z1) / 2
    const ra: V3 = [x0 + half, top, cz]
    const rb: V3 = [x1 - half, top, cz]
    s.poly([[x0, y, z0], [x1, y, z0], rb, ra], [0, 1, -1], tile, [eave, eave, ridge, ridge])
    s.poly([[x1, y, z1], [x0, y, z1], ra, rb], [0, 1, 1], tile, [eave, eave, ridge, ridge])
    s.poly([[x0, y, z1], [x0, y, z0], ra], [-1, 1, 0], tile, [eave, eave, ridge])
    s.poly([[x1, y, z0], [x1, y, z1], rb], [1, 1, 0], tile, [eave, eave, ridge])
  }
  // The underside of the overhang, so the eaves do not show sky from below.
  s.poly([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], [0, -1, 0], soffit, [[0, 1, 0, FACADE.PLAIN]])
}

/** Flat deck with a parapet lip, an optional tank, a stair head on the tall ones. */
function flatRoof(s: Soup, b: BackdropBuilding, deck: Color, tank: Color, stair: Color) {
  const y = b.height
  s.box(b.minX - 0.12, b.maxX + 0.12, y, y + 0.7, b.minZ - 0.12, b.maxZ + 0.12, deck)
  const cx = (b.minX + b.maxX) / 2
  const cz = (b.minZ + b.maxZ) / 2
  if (b.tall) {
    s.box(cx - 1.4, cx + 1.4, y + 0.7, y + 3.2, cz - 1.6, cz + 1.6, stair)
  }
  if (b.tank) {
    // On its little stand, set off the centre so it sits on a corner of the deck.
    const tx = b.seed < 0.5 ? b.minX + 1.6 : b.maxX - 1.6
    const tz = b.seed * 7 % 1 < 0.5 ? b.minZ + 1.6 : b.maxZ - 1.6
    s.box(tx - 0.95, tx + 0.95, y + 0.7, y + 2.6, tz - 0.95, tz + 0.95, tank)
  }
}

/** The whole row as one geometry. Pure: same plan in, same buffers out. */
export function buildBackdropTownGeometry(buildings: readonly BackdropBuilding[] = BACKDROP_TOWN): BufferGeometry {
  const s = new Soup()
  const c = new Color()
  const tile = new Color()
  const soffit = new Color(TRIM_COLOR).multiplyScalar(0.55)
  const deck = new Color(TRIM_COLOR)
  const tank = new Color(CLUTTER_COLORS[2])
  const stair = new Color(CLUTTER_COLORS[0])
  for (const b of buildings) {
    c.set(BACKDROP_WASHES[b.wash % BACKDROP_WASHES.length])
    walls(s, b, c)
    if (b.roof === 'tile') {
      tile.set(ROOF_COLORS[b.id % ROOF_COLORS.length])
      hipRoof(s, b, tile, soffit)
    } else {
      flatRoof(s, b, deck, tank, stair)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(s.positions), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(s.normals), 3))
  g.setAttribute('color', new BufferAttribute(new Float32Array(s.colors), 3))
  g.setAttribute('aFacade', new BufferAttribute(new Float32Array(s.facade), 4))
  g.setIndex(new BufferAttribute(new Uint32Array(s.indices), 1))
  g.computeBoundingSphere()
  return g
}

export type BackdropTownMesh = { readonly geometry: BufferGeometry; readonly material: Material }

/**
 * Everything the component draws: one mesh per entry, so `meshes.length` IS
 * the draw-call count (single material each, no geometry groups).
 */
export function createBackdropTown(): {
  meshes: readonly BackdropTownMesh[]
  setNight: (night: number) => void
  dispose: () => void
} {
  const geometry = buildBackdropTownGeometry()
  const facade = createFacadeMaterial()
  return {
    meshes: [{ geometry, material: facade.material }],
    setNight: facade.setNight,
    dispose: () => {
      geometry.dispose()
      facade.material.dispose()
    },
  }
}
