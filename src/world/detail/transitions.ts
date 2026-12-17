/**
 * The two seams that give a flat-shaded world away at eye height: where the
 * lawn meets the promenade's paving, and where the ground meets the water.
 *
 * Both are, right now, a straight line between two flat colours. Nothing in
 * nature does that. A real kerb has a half metre of grit and dust swept off
 * the stone onto the dirt, and a real waterline has a band of dark wet ground
 * that is neither the land's colour nor the water's.
 *
 * WHY GEOMETRY HERE AND SHADER FOR THE REST. The ground shader (groundShader)
 * works on the terrain's own fills and cannot know where another module's
 * paving stops -- Walkway owns that edge and builds it from a filleted ribbon.
 * The honest way to meet that edge exactly is to build from the SAME ribbon,
 * which is what this does: it imports marine/walkway/paving's `buildRibbon`
 * rather than approximating the promenade with a straight line, so the verge
 * follows every fillet the stone does.
 *
 * BUDGET, counted in Node. One geometry, one draw call, vertex-coloured with
 * alpha so the bands fade out instead of trading one hard edge for two.
 *   verge   309 spans x 3 quads = 1,854 triangles, x2 for both edges
 *   shore   culled to 300 m of the festival at 4 m steps = 2,484 triangles
 *   total   6,192 triangles
 *
 * FRAME: world metres, +x east, +z south. Everything here is pure geometry --
 * no clock, no camera, no renderer -- so it runs and can be measured in Node.
 */

import { BufferAttribute, BufferGeometry } from 'three'
import { buildRibbon, ribbonPoint } from '../marine/walkway/paving'
import type { Vec2 } from './groundField'

export type Band = {
  geometry: BufferGeometry
  triangles: number
}

/**
 * Height of every band above the ground plane.
 *
 * 3 cm, and the number matters in both directions. Lower and it z-fights the
 * terrain fills it lies on at any distance -- a 24-bit depth buffer resolves
 * about 6 mm at 100 m. Higher and it would reach the park's paving at 5 cm.
 * A flat band has no silhouette, so 3 cm of lift costs nothing visually.
 */
const BAND_Y = 0.03

type Row = {
  /** Offset across the seam, metres. */
  offset: number
  colour: readonly [number, number, number]
  alpha: number
}

function hash(i: number, salt: number): number {
  let h = Math.imul(i | 0, 374761393) ^ Math.imul(salt | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** sRGB hex to the linear working space three's vertex colours are read in. */
export function linearRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16)
  const to = (v: number) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  return [to((n >> 16) & 255), to((n >> 8) & 255), to(n & 255)]
}

type Accum = {
  positions: number[]
  normals: number[]
  colors: number[]
  indices: number[]
}

function accum(): Accum {
  return { positions: [], normals: [], colors: [], indices: [] }
}

/** One cross-section's worth of vertices, at a point along the seam. */
function pushRow(
  out: Accum,
  points: readonly Vec2[],
  rows: readonly Row[],
  jitter: number,
): number {
  const base = out.positions.length / 3
  for (let r = 0; r < rows.length; r++) {
    out.positions.push(points[r][0], BAND_Y, points[r][1])
    out.normals.push(0, 1, 0)
    const row = rows[r]
    out.colors.push(row.colour[0], row.colour[1], row.colour[2], row.alpha * jitter)
  }
  return base
}

function stitch(out: Accum, a: number, b: number, rows: number): void {
  for (let r = 0; r < rows - 1; r++) {
    const a0 = a + r
    const a1 = a + r + 1
    const b0 = b + r
    const b1 = b + r + 1
    out.indices.push(a0, b0, b1, a0, b1, a1)
  }
}

function toGeometry(out: Accum): Band {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(out.positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(out.normals), 3))
  // Four components: three reads an itemSize-4 colour attribute as RGBA and
  // turns on vertex alpha, which is the whole point of these bands.
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(out.colors), 4))
  geometry.setIndex(new BufferAttribute(new Uint32Array(out.indices), 1))
  geometry.computeBoundingSphere()
  return { geometry, triangles: out.indices.length / 3 }
}

/* ------------------------------------------------------------------ *
 * Lawn to paving
 * ------------------------------------------------------------------ */

/**
 * Grit, dust and worn dirt either side of the promenade's landward kerb.
 *
 * Four rows across the seam, so the band fades to nothing on the lawn, is at
 * its strongest just off the stone, and carries a little way ONTO the stone --
 * which is what makes the join read as swept rather than cut.
 */
const VERGE_ROWS: Row[] = [
  { offset: 2.3, colour: linearRgb('#6f6750'), alpha: 0 },
  { offset: 0.55, colour: linearRgb('#7b7158'), alpha: 0.62 },
  { offset: -0.75, colour: linearRgb('#857b61'), alpha: 0.5 },
  { offset: -1.9, colour: linearRgb('#8a8168'), alpha: 0 },
]

/**
 * `waterSide` names the hand the backwater is on looking along the path, the
 * same convention Walkway uses. The verge goes on the OTHER hand: the water
 * edge is a 2.4 m sea wall, and grit does not gather on a wall.
 */
export function buildVerge(
  path: readonly Vec2[],
  width = 12,
  waterSide: 'left' | 'right' = 'right',
  seed = 4211,
): Band {
  const out = accum()
  const ribbon = buildRibbon(path, width, 2)
  const stations = ribbon.stations
  if (stations.length < 2) return toGeometry(out)

  const halfWidth = width / 2
  // Water on the right means the land is on the left, where `offset` is
  // positive in ribbonPoint's convention.
  const landSign = waterSide === 'right' ? 1 : -1

  let previous = -1
  for (let i = 0; i < stations.length; i++) {
    // Dust gathers unevenly. Without this the band is a perfectly parallel
    // stripe, which is the same tell as the hard edge it replaces.
    const jitter = 0.55 + 0.45 * hash(i, seed)
    const points = VERGE_ROWS.map((row) =>
      ribbonPoint(ribbon, i, landSign * (halfWidth + row.offset), halfWidth),
    )
    const base = pushRow(out, points, VERGE_ROWS, jitter)
    if (previous >= 0) stitch(out, previous, base, VERGE_ROWS.length)
    previous = base
  }

  return toGeometry(out)
}

/* ------------------------------------------------------------------ *
 * Ground to water
 * ------------------------------------------------------------------ */

const SHORE_ROWS: Row[] = [
  // Half a metre into the water, so a wobble in the water surface can never
  // open a gap. The water is drawn above this and hides it.
  { offset: -0.5, colour: linearRgb('#5b513f'), alpha: 0.92 },
  { offset: 0.9, colour: linearRgb('#6b6049'), alpha: 0.88 },
  { offset: 2.6, colour: linearRgb('#8a7c5e'), alpha: 0.55 },
  { offset: 5.2, colour: linearRgb('#9b8e6d'), alpha: 0 },
]

function ringContains(x: number, z: number, ring: readonly Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

function signedArea(ring: readonly Vec2[]): number {
  let area = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  }
  return area / 2
}

export type ShoreOptions = {
  /** Only build shoreline within this distance of `focus`. */
  focus: Vec2
  radius: number
  /** Metres between cross-sections. */
  step?: number
  seed?: number
}

/**
 * Wet ground along every waterline near the festival.
 *
 * Culling is the whole trick: the open backwater's outline is two and a half
 * kilometres long and almost all of it is past the fog. Only the runs within
 * `radius` of the festival are built, and a run that turns out to lie inside
 * ANOTHER water polygon -- which is what happens where the channel opens into
 * the backwaters -- is dropped, because there is no shore there to wet.
 */
export function buildShoreBand(
  rings: readonly (readonly Vec2[])[],
  options: ShoreOptions,
): Band {
  const out = accum()
  const step = options.step ?? 4
  const seed = options.seed ?? 9177
  const [fx, fz] = options.focus
  const r2 = options.radius * options.radius

  let salt = seed
  for (const ring of rings) {
    // Outward is away from the water, whichever way the ring was wound.
    const outward = signedArea(ring) > 0 ? -1 : 1
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = ring[j][0]
      const az = ring[j][1]
      const bx = ring[i][0]
      const bz = ring[i][1]
      const dx = bx - ax
      const dz = bz - az
      const len = Math.hypot(dx, dz)
      if (len < 1e-6) continue
      // Unit normal, turned to point at the land.
      const nx = (dz / len) * outward
      const nz = (-dx / len) * outward
      const spans = Math.max(1, Math.round(len / step))

      let previous = -1
      for (let s = 0; s <= spans; s++) {
        const t = s / spans
        const px = ax + dx * t
        const pz = az + dz * t
        salt += 1
        // Past the fog there is nothing to see and every triangle is waste.
        const inRange = (px - fx) * (px - fx) + (pz - fz) * (pz - fz) < r2
        // A metre inland: if that is inside another water body this is not a
        // shore at all, it is the seam between two pieces of the same water.
        const lx = px + nx * 1.5
        const lz = pz + nz * 1.5
        let drowned = false
        for (const other of rings) {
          if (other === ring) continue
          if (ringContains(lx, lz, other)) drowned = true
        }
        if (!inRange || drowned) {
          previous = -1
          continue
        }
        const jitter = 0.6 + 0.4 * hash(salt, seed)
        const points = SHORE_ROWS.map(
          (row) => [px + nx * row.offset, pz + nz * row.offset] as Vec2,
        )
        const base = pushRow(out, points, SHORE_ROWS, jitter)
        if (previous >= 0) stitch(out, previous, base, SHORE_ROWS.length)
        previous = base
      }
    }
  }

  return toGeometry(out)
}

/** Merges the bands into one buffer, so the pair costs a single draw call. */
export function mergeBands(bands: readonly Band[]): Band {
  const out = accum()
  for (const band of bands) {
    const position = band.geometry.getAttribute('position')
    const normal = band.geometry.getAttribute('normal')
    const color = band.geometry.getAttribute('color')
    const index = band.geometry.getIndex()
    if (!position || !index) continue
    const base = out.positions.length / 3
    for (let i = 0; i < position.count; i++) {
      out.positions.push(position.getX(i), position.getY(i), position.getZ(i))
      out.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i))
      out.colors.push(color.getX(i), color.getY(i), color.getZ(i), color.getW(i))
    }
    for (let i = 0; i < index.count; i++) out.indices.push(base + index.getX(i))
    band.geometry.dispose()
  }
  return toGeometry(out)
}
