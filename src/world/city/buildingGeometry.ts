/**
 * Extrudes every surveyed footprint in range into one merged triangle soup.
 *
 * One buffer, one draw call, for walls, pitched tile, flat decks, parapets,
 * roof clutter and balconies together. Instancing is the wrong tool: no two of
 * the 447 surveyed footprints are the same shape, so there is nothing to
 * instance. The windows are not in here at all — they are fragment work in
 * `facade.ts`, driven by the `aFacade` attribute this builds alongside the
 * positions.
 *
 * Everything is seeded from the OSM id, so a building keeps its height, its
 * wash, its roof and its lit rooms no matter what radius or centre the scene
 * asks for, and across every build.
 */
import { Color } from 'three'
import { createRng } from '../layout'
import { FACADE, STOREY_HEIGHT, type FacadeCode } from './facade'
import {
  CLUTTER_COLORS,
  RAIL_COLOR,
  ROOF_COLORS,
  TRIM_COLOR,
  hasBalconies,
  profileFor,
  resolveFacade,
  resolveLevels,
  resolveRoof,
} from './buildingProfiles'
import {
  getBuildings,
  isConvexRing,
  ringCentroid,
  ringSignedArea,
  ringTouchesRadius,
  toCcwRing,
  triangulateRing,
} from './layoutData'
import type { Center, Point } from './layoutData'

/** Footprints under this read as map noise once extruded. */
const MIN_FOOTPRINT_AREA = 6
/** A wall shorter than this has no room for a window bay. */
const MIN_WINDOW_WALL = 2.2
/** Nominal window bay; each wall rounds it so the bays divide the wall exactly. */
const BAY_MIN = 3.0
const BAY_RANGE = 0.9
/** A bay wider than this is a shopfront, not a window; split it instead. */
const MAX_BAY = 4.2

const PARAPET_HEIGHT = 0.95
const PARAPET_INSET = 0.28
/** Below this a parapet's inset ring folds through itself. */
const MIN_PARAPET_AREA = 40

const DECK_COLOR = '#8e8a80'

/** Roof clutter only on buildings with a roof big enough to stand on. */
const MIN_CLUTTER_AREA = 150
const MIN_CLUTTER_LEVELS = 3

const BALCONY_DEPTH = 1.25
const BALCONY_SLAB = 0.18
const BALCONY_RAIL_H = 1.0
/** Past this a balcony is well under a pixel; the wall pattern carries it. */
const BALCONY_RADIUS = 700
/** Hard ceiling so a dense residential patch cannot blow the triangle budget. */
const BALCONY_BUDGET = 1600
/**
 * Above this the balconies stop. Set clear of the tallest surveyed block in
 * the city (20 storeys) so no tower is ever left with balconies on its lower
 * floors and a bare shaft above, which reads worse than none at all.
 */
const MAX_BALCONY_LEVELS = 24

export type CityStats = {
  buildings: number
  vertices: number
  triangles: number
  wallTriangles: number
  balconies: number
  clutter: number
  pitchedRoofs: number
  flatRoofs: number
  windowBays: number
}

export type CityGeometry = {
  positions: Float32Array
  normals: Float32Array
  colors: Float32Array
  /** vec4(u along wall, bay width, seed, facade code) — see `facade.ts`. */
  facade: Float32Array
  indices: Uint32Array
  stats: CityStats
}

type Vec3 = readonly [number, number, number]

/** Typed-array builder. Plain arrays while growing, typed once at the end. */
class Soup {
  readonly positions: number[] = []
  readonly normals: number[] = []
  readonly colors: number[] = []
  readonly facade: number[] = []
  readonly indices: number[] = []

  private vertex(p: Vec3, n: Vec3, c: Color, f: readonly [number, number, number, number]) {
    this.positions.push(p[0], p[1], p[2])
    this.normals.push(n[0], n[1], n[2])
    this.colors.push(c.r, c.g, c.b)
    this.facade.push(f[0], f[1], f[2], f[3])
  }

  /** A quad, wound so `n` is also the front face. */
  quad(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3,
    n: Vec3,
    c: Color,
    f0: readonly [number, number, number, number],
    f1 = f0,
    f2 = f1,
    f3 = f0,
  ) {
    const base = this.positions.length / 3
    this.vertex(p0, n, c, f0)
    this.vertex(p1, n, c, f1)
    this.vertex(p2, n, c, f2)
    this.vertex(p3, n, c, f3)
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  tri(p0: Vec3, p1: Vec3, p2: Vec3, n: Vec3, c: Color, f0: readonly [number, number, number, number], f1 = f0, f2 = f0) {
    const base = this.positions.length / 3
    this.vertex(p0, n, c, f0)
    this.vertex(p1, n, c, f1)
    this.vertex(p2, n, c, f2)
    this.indices.push(base, base + 1, base + 2)
  }

  /**
   * A box aligned to a wall: `u` runs along the wall, y up, and the third axis
   * is derived here as OUTWARD_OF(u) so no caller has to get that sign right.
   * Each face gets its own vertices so the normals stay flat.
   */
  prism(
    cx: number,
    cy: number,
    cz: number,
    ux: number,
    uz: number,
    halfW: number,
    halfH: number,
    halfD: number,
    c: Color,
  ) {
    const nx = -uz
    const nz = ux
    const blank: readonly [number, number, number, number] = [0, 1, 0, FACADE.PLAIN]
    const at = (sw: number, sh: number, sd: number): Vec3 => [
      cx + ux * halfW * sw + nx * halfD * sd,
      cy + halfH * sh,
      cz + uz * halfW * sw + nz * halfD * sd,
    ]
    // +out, -out, +u, -u, top, bottom
    this.quad(at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1), [nx, 0, nz], c, blank)
    this.quad(at(1, -1, -1), at(-1, -1, -1), at(-1, 1, -1), at(1, 1, -1), [-nx, 0, -nz], c, blank)
    this.quad(at(1, -1, 1), at(1, -1, -1), at(1, 1, -1), at(1, 1, 1), [ux, 0, uz], c, blank)
    this.quad(at(-1, -1, -1), at(-1, -1, 1), at(-1, 1, 1), at(-1, 1, -1), [-ux, 0, -uz], c, blank)
    this.quad(at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), at(-1, 1, -1), [0, 1, 0], c, blank)
    this.quad(at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1), [0, -1, 0], c, blank)
  }
}

/**
 * Pushes a ring inward by `inset` along the bisector at each vertex. Used for
 * the inner face of a parapet, which is why it is deliberately conservative:
 * a near-spike vertex falls back to one edge's normal rather than shooting off
 * to infinity down a bisector that is about to divide by zero.
 */
function insetRing(ring: readonly Point[], inset: number): Point[] {
  const n = ring.length
  const out: Point[] = []
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n]
    const here = ring[i]
    const next = ring[(i + 1) % n]
    // Inward normal of a ring edge (a -> b) under `toCcwRing` is (dz, -dx);
    // see the note on wall normals in buildCity for why it is that way round.
    const l0 = Math.hypot(here[0] - prev[0], here[1] - prev[1]) || 1
    const l1 = Math.hypot(next[0] - here[0], next[1] - here[1]) || 1
    const n0x = (here[1] - prev[1]) / l0
    const n0z = -(here[0] - prev[0]) / l0
    const n1x = (next[1] - here[1]) / l1
    const n1z = -(next[0] - here[0]) / l1
    let bx = n0x + n1x
    let bz = n0z + n1z
    const bl = Math.hypot(bx, bz)
    if (bl < 1e-3) {
      bx = n1x
      bz = n1z
    } else {
      bx /= bl
      bz /= bl
    }
    out.push([here[0] + bx * inset, here[1] + bz * inset])
  }
  return out
}

/** Distance from a point to the nearest edge of a triangle, 0 if degenerate. */
function triangleClearance(a: Point, b: Point, c: Point, p: Point): number {
  let best = Infinity
  const corners: readonly [Point, Point][] = [
    [a, b],
    [b, c],
    [c, a],
  ]
  for (const [s, e] of corners) {
    const dx = e[0] - s[0]
    const dz = e[1] - s[1]
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) return 0
    const dist = Math.abs((p[0] - s[0]) * dz - (p[1] - s[1]) * dx) / len
    if (dist < best) best = dist
  }
  return Number.isFinite(best) ? best : 0
}

export function buildCity(center: Center, radius: number): CityGeometry | null {
  const soup = new Soup()
  const stats: CityStats = {
    buildings: 0,
    vertices: 0,
    triangles: 0,
    wallTriangles: 0,
    balconies: 0,
    clutter: 0,
    pitchedRoofs: 0,
    flatRoofs: 0,
    windowBays: 0,
  }

  const wash = new Color()
  const tile = new Color()
  const deck = new Color(DECK_COLOR)
  const trim = new Color(TRIM_COLOR)
  const rail = new Color(RAIL_COLOR)
  const clutter = new Color()

  for (const building of getBuildings()) {
    // A footprint is at most ~120 m across, so a vertex test plus slack culls
    // without ever dropping one that straddles the edge of the view.
    if (!ringTouchesRadius(building.points, center, radius, 60)) continue

    const ring = toCcwRing(building.points)
    if (ring.length < 3) continue
    const area = ringSignedArea(ring)
    if (area < MIN_FOOTPRINT_AREA) continue

    // Seeded from the OSM id. Draw order below is fixed, so the same building
    // resolves to the same city on every build.
    const rng = createRng(building.osm >>> 0)
    const seed = rng()
    const profile = profileFor(building.kind)
    const levels = resolveLevels(building.levels, profile, area, rng)
    const jitter = building.levels === null ? (rng() - 0.5) * 0.6 : 0
    const height = levels * STOREY_HEIGHT + jitter
    const facade = resolveFacade(profile, levels, seed)
    const convex = isConvexRing(ring)
    const roofStyle = resolveRoof(profile, levels, area, convex)
    wash.set(profile.palette[Math.floor(rng() * profile.palette.length)] ?? '#efe6d2')
    tile.set(ROOF_COLORS[Math.floor(rng() * ROOF_COLORS.length)] ?? ROOF_COLORS[0])
    const bayTarget = BAY_MIN + rng() * BAY_RANGE
    const balconies =
      hasBalconies(profile, facade, levels) &&
      ringTouchesRadius(building.points, center, BALCONY_RADIUS)

    stats.buildings++

    // --- walls -------------------------------------------------------------
    const edges: { index: number; length: number }[] = []
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const length = Math.hypot(dx, dz)
      if (length < 0.05) continue
      edges.push({ index: i, length })

      // `toCcwRing` normalises to the winding whose signed area is POSITIVE
      // under layoutData's shoelace, and that shoelace is the negated standard
      // one — so these rings run clockwise in the xz plane and the interior
      // sits to the RIGHT of every edge. (dz, -dx) therefore points INTO the
      // building and the outward normal is (-dz, dx). Measured, not assumed:
      // for every convex footprint in the survey, (dz, -dx) points at the
      // centroid, 194 edges out of 194. The previous build had this the other
      // way round, so every wall faced inward: front-face culling then threw
      // the near walls away and lit the inside of the far ones, which is a
      // large part of why the city read as flat grey slabs.
      const nx = -dz / length
      const nz = dx / length
      // Bays divide the wall exactly, so windows are centred on it without a
      // margin fudge; one extra bay where rounding down would leave a window
      // wide enough to drive through.
      let bays = Math.max(1, Math.round(length / bayTarget))
      if (length / bays > MAX_BAY) bays += 1
      const bay = length / bays
      const code: FacadeCode = length >= MIN_WINDOW_WALL ? facade : FACADE.PLAIN
      // Each wall offsets the seed so two walls of one building do not light
      // the same rooms in the same places.
      const wallSeed = (seed + i * 0.3718) % 1
      const f0: readonly [number, number, number, number] = [0, bay, wallSeed, code]
      const f1: readonly [number, number, number, number] = [length, bay, wallSeed, code]
      soup.quad(
        [a[0], 0, a[1]],
        [b[0], 0, b[1]],
        [b[0], height, b[1]],
        [a[0], height, a[1]],
        [nx, 0, nz],
        wash,
        f0,
        f1,
        f1,
        f0,
      )
      stats.wallTriangles += 2
      if (code !== FACADE.PLAIN) stats.windowBays += bays * levels
    }

    // --- roof --------------------------------------------------------------
    if (roofStyle === 'pitched') {
      stats.pitchedRoofs++
      const [cx, cz] = ringCentroid(ring)
      const pitch = Math.min(3.2, Math.sqrt(area) / 4.2)
      // Each slope keeps its own three vertices: sharing the rim would average
      // the normals and the hip would read as a dome.
      for (const { index } of edges) {
        const a = ring[index]
        const b = ring[(index + 1) % ring.length]
        const mx = (a[0] + b[0]) / 2
        const mz = (a[1] + b[1]) / 2
        const slope = Math.hypot(Math.hypot(cx - mx, cz - mz), pitch)
        const ax = cx - a[0]
        const az = cz - a[1]
        const bx = b[0] - a[0]
        const bz = b[1] - a[1]
        // -((apex - a) x (b - a)), with the zero y of the second edge folded
        // out. Negated, and the triangle wound b-apex-a to match, for the same
        // reason the wall normals are: these rings run clockwise in xz, so the
        // unnegated cross product points down and into the hip. Unfixed, every
        // pitched roof in the city was a front face aimed at the ground.
        let nx = -pitch * bz
        let ny = ax * bz - az * bx
        let nz = pitch * bx
        const len = Math.hypot(nx, ny, nz) || 1
        nx /= len
        ny /= len
        nz /= len
        // Eave vertices sit exactly on the wall top, so the roof closes.
        soup.tri(
          [b[0], height, b[1]],
          [cx, height + pitch, cz],
          [a[0], height, a[1]],
          [nx, ny, nz],
          tile,
          [0, 1, seed, FACADE.TILE],
          [slope, 1, seed, FACADE.TILE],
          [0, 1, seed, FACADE.TILE],
        )
      }
    } else {
      stats.flatRoofs++
      const faces = triangulateRing(ring)
      if (faces.length > 0) {
        const base = soup.positions.length / 3
        for (const p of ring) {
          soup.positions.push(p[0], height, p[1])
          soup.normals.push(0, 1, 0)
          soup.colors.push(deck.r, deck.g, deck.b)
          soup.facade.push(0, 1, seed, FACADE.PLAIN)
        }
        // CCW in xz faces down once mapped to the ground plane, so the triples
        // are reversed to point the deck at the sky.
        for (const f of faces) soup.indices.push(base + f[0], base + f[2], base + f[1])
      }

      // Parapet: the outer face continues the wall, so it closes by
      // construction; the inner face and coping sit on the deck rim.
      if (area >= MIN_PARAPET_AREA) {
        const inner = insetRing(ring, PARAPET_INSET)
        const top = height + PARAPET_HEIGHT
        for (const { index, length } of edges) {
          const a = ring[index]
          const b = ring[(index + 1) % ring.length]
          const ia = inner[index]
          const ib = inner[(index + 1) % ring.length]
          const nx = -(b[1] - a[1]) / length
          const nz = (b[0] - a[0]) / length
          const blank: readonly [number, number, number, number] = [0, 1, seed, FACADE.PLAIN]
          soup.quad(
            [a[0], height, a[1]],
            [b[0], height, b[1]],
            [b[0], top, b[1]],
            [a[0], top, a[1]],
            [nx, 0, nz],
            wash,
            blank,
          )
          soup.quad(
            [ib[0], height, ib[1]],
            [ia[0], height, ia[1]],
            [ia[0], top, ia[1]],
            [ib[0], top, ib[1]],
            [-nx, 0, -nz],
            trim,
            blank,
          )
          soup.quad(
            [a[0], top, a[1]],
            [b[0], top, b[1]],
            [ib[0], top, ib[1]],
            [ia[0], top, ia[1]],
            [0, 1, 0],
            trim,
            blank,
          )
        }
      }

      // Tanks, stairwell heads and an aerial. Each sits at the centroid of a
      // triangle of the footprint's own triangulation and is clamped to that
      // triangle's clearance, so nothing can hang over the edge.
      if (area >= MIN_CLUTTER_AREA && levels >= MIN_CLUTTER_LEVELS) {
        const faces = triangulateRing(ring)
        const count = faces.length > 0 ? 1 + Math.floor(rng() * 3) : 0
        for (let k = 0; k < count; k++) {
          const face = faces[Math.floor(rng() * faces.length)]
          if (!face) continue
          const a = ring[face[0]]
          const b = ring[face[1]]
          const c = ring[face[2]]
          const p: Point = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]
          const room = triangleClearance(a, b, c, p) - 0.35
          if (room < 0.35) continue
          const pick = rng()
          clutter.set(CLUTTER_COLORS[Math.floor(rng() * CLUTTER_COLORS.length)] ?? '#c4bfb3')
          if (pick < 0.42) {
            // Poly water tank.
            const r = Math.min(0.62, room)
            soup.prism(p[0], height + 0.62, p[1], 1, 0, r, 0.62, r, clutter)
          } else if (pick < 0.82) {
            // Stairwell head / lift overrun.
            const r = Math.min(1.5, room)
            const h = 1.2 + rng() * 0.9
            soup.prism(p[0], height + h, p[1], 1, 0, r, h, r * 0.8, clutter)
          } else {
            // Aerial mast.
            const h = 1.6 + rng() * 1.6
            soup.prism(p[0], height + h, p[1], 1, 0, 0.07, h, 0.07, rail)
          }
          stats.clutter++
        }
      }
    }

    // --- balconies ---------------------------------------------------------
    if (balconies && stats.balconies < BALCONY_BUDGET) {
      // The two longest walls only: those are the ones a flat's living room
      // faces, and it keeps the triangle count proportional to the frontage
      // rather than to the vertex count of a fiddly footprint.
      const longest = edges
        .slice()
        .sort((l, r) => r.length - l.length)
        .slice(0, 2)
      const topLevel = Math.min(levels - 1, MAX_BALCONY_LEVELS)
      for (const { index, length } of longest) {
        if (length < 6) continue
        const a = ring[index]
        const b = ring[(index + 1) % ring.length]
        const ux = (b[0] - a[0]) / length
        const uz = (b[1] - a[1]) / length
        // Same outward axis `prism` uses, so slab and railing hang off the
        // front of the wall rather than inside the flat.
        const nx = -uz
        const nz = ux
        let bays = Math.max(1, Math.round(length / bayTarget))
        if (length / bays > MAX_BAY) bays += 1
        const bay = length / bays
        const perLevel = Math.min(3, bays)
        const stride = Math.max(1, Math.floor(bays / perLevel))
        for (let level = 1; level <= topLevel; level++) {
          for (let k = 0; k < perLevel; k++) {
            if (stats.balconies >= BALCONY_BUDGET) break
            const bayIndex = k * stride
            if (bayIndex >= bays) break
            const along = (bayIndex + 0.5) * bay
            const halfW = Math.min(bay * 0.38, 2.2)
            const floorY = level * STOREY_HEIGHT
            const px = a[0] + ux * along
            const pz = a[1] + uz * along
            // Slab, half-buried in the wall so there is no seam at the back.
            soup.prism(
              px + nx * (BALCONY_DEPTH / 2 - 0.1),
              floorY + BALCONY_SLAB / 2,
              pz + nz * (BALCONY_DEPTH / 2 - 0.1),
              ux,
              uz,
              halfW,
              BALCONY_SLAB / 2,
              BALCONY_DEPTH / 2,
              trim,
            )
            // Railing panel at the lip, with the slab visible under it.
            soup.prism(
              px + nx * (BALCONY_DEPTH - 0.14),
              floorY + BALCONY_SLAB + BALCONY_RAIL_H / 2,
              pz + nz * (BALCONY_DEPTH - 0.14),
              ux,
              uz,
              halfW,
              BALCONY_RAIL_H / 2,
              0.05,
              rail,
            )
            stats.balconies++
          }
        }
      }
    }
  }

  if (soup.indices.length === 0) return null

  stats.vertices = soup.positions.length / 3
  stats.triangles = soup.indices.length / 3

  return {
    positions: new Float32Array(soup.positions),
    normals: new Float32Array(soup.normals),
    colors: new Float32Array(soup.colors),
    facade: new Float32Array(soup.facade),
    indices: new Uint32Array(soup.indices),
    stats,
  }
}
