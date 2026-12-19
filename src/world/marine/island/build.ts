/**
 * build.ts — the soil island's geometry.
 *
 * Three geometries, three draw calls, and NOT ONE HEIGHT COMPUTED HERE. Every
 * vertex of the soil, every stone, every tuft and every piece of driftwood gets
 * its y from `islandSite.islandHeightAt`. That is the whole discipline of this
 * file: the surface the renderer draws and the surface the effigy, the
 * floodlights and the rope stakes stand on are one function evaluated twice,
 * so "nothing floats or sinks" is true by construction rather than by
 * inspection. A builder that re-derived the dome from `MOUND_RISE` and a cosine
 * would look identical and be wrong by whatever the two expressions disagreed
 * about, for as long as nobody rendered it next to something placed the other
 * way.
 *
 *   soil       the mound and its submerged skirt, one merged mesh, vertex
 *              colours carrying wet mud at the waterline through damp brown to
 *              drier soil at the crown. Flat shaded: a mud bank is faceted.
 *   scatter    stones, grass tufts, small shrubs, driftwood -- merged into one
 *              mesh rather than forty, for the same reason the effigy is.
 *   shoreline  the foam line and two bands of ripple, flat on the water.
 *
 * No React and no hooks, so the geometry can be built and measured in plain
 * Node -- `tests/unit/island.test.ts` counts its triangles and checks every
 * vertex against the height field without a browser.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  IcosahedronGeometry,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three'

import { createRng } from '../../layout'
import {
  ISLAND_CENTRE,
  ISLAND_RADIUS_RANGE,
  LAMP_RING,
  SKIRT_RUN,
  SHORE_MARGIN,
  WATER_Y,
  islandHeightAt,
  islandRadiusAt,
  onIsland,
} from './islandSite'
import { OUTLINE_BEARINGS, outlineBearing } from './outline'

/* --------------------------------------------------------------- palette */

/**
 * Brown soil and packed mud, as the brief asks. Darker and bluer at the
 * waterline where it is permanently wet, warmer and paler at the crown where
 * it dries out.
 */
export const SOIL_COLORS = {
  drowned: '#241c15',
  wet: '#392c20',
  damp: '#574130',
  soil: '#6d5339',
  dry: '#80674a',
  stone: '#6e6a63',
  stoneDark: '#565249',
  grass: '#5c6b3a',
  grassDry: '#8a8046',
  shrub: '#45542f',
  shrubStem: '#4b3c28',
  drift: '#8d8275',
  driftDark: '#6b6155',
} as const

/* ------------------------------------------------------------- assembly */

type Part = { geometry: BufferGeometry; color: Color }

/**
 * Collects placed, coloured primitives and merges them into one geometry with
 * one colour attribute. The same trade the effigy makes: forty meshes read
 * identically to one and cost forty draw calls on a phone.
 */
function createMerger() {
  const parts: Part[] = []
  const quaternion = new Quaternion()
  const axis = new Vector3()
  return {
    add(
      source: BufferGeometry,
      color: string,
      at: readonly [number, number, number],
      scale: readonly [number, number, number] = [1, 1, 1],
      tilt: readonly [number, number, number, number] = [0, 1, 0, 0],
    ): void {
      // Non-indexed up front: flat shading wants unshared vertices, and
      // merging indexed geometries would mean rebuilding the index buffer.
      // Guarded, because three warns on a geometry that already is.
      const geometry = source.index ? source.toNonIndexed() : source.clone()
      source.dispose()
      axis.set(tilt[0], tilt[1], tilt[2])
      // A zero axis normalises to NaN and poisons the whole merged buffer, so
      // a caller that happens to randomise one is given the y axis instead.
      if (axis.lengthSq() < 1e-12) axis.set(0, 1, 0)
      axis.normalize()
      quaternion.setFromAxisAngle(axis, tilt[3])
      geometry.applyMatrix4(
        new Matrix4().compose(
          new Vector3(at[0], at[1], at[2]),
          quaternion,
          new Vector3(scale[0], scale[1], scale[2]),
        ),
      )
      geometry.computeVertexNormals()
      parts.push({ geometry, color: new Color(color) })
    },
    merge(): BufferGeometry {
      let count = 0
      for (const part of parts) count += part.geometry.getAttribute('position').count
      const positions = new Float32Array(count * 3)
      const normals = new Float32Array(count * 3)
      const colors = new Float32Array(count * 3)
      let offset = 0
      for (const part of parts) {
        const position = part.geometry.getAttribute('position') as BufferAttribute
        const normal = part.geometry.getAttribute('normal') as BufferAttribute
        positions.set(position.array as Float32Array, offset * 3)
        normals.set(normal.array as Float32Array, offset * 3)
        for (let i = 0; i < position.count; i += 1) {
          colors[(offset + i) * 3] = part.color.r
          colors[(offset + i) * 3 + 1] = part.color.g
          colors[(offset + i) * 3 + 2] = part.color.b
        }
        offset += position.count
        part.geometry.dispose()
      }
      const merged = new BufferGeometry()
      merged.setAttribute('position', new BufferAttribute(positions, 3))
      merged.setAttribute('normal', new BufferAttribute(normals, 3))
      merged.setAttribute('color', new BufferAttribute(colors, 3))
      merged.computeBoundingSphere()
      parts.length = 0
      return merged
    },
  }
}

/* ------------------------------------------------------------------ soil */

/**
 * Radial fractions the mound is tessellated at, 0 at the crown, 1 at the
 * waterline.
 *
 * Bunched toward the shore on purpose: that is where the profile bends hardest
 * (`moundProfile` leaves the water at about 21 degrees and arrives at the crown
 * flat) and where the colour changes, so even spacing would facet the bank and
 * waste rings on a crown that is nearly level.
 */
const LAND_RINGS = [0, 0.18, 0.34, 0.48, 0.6, 0.7, 0.79, 0.86, 0.92, 0.965, 1] as const

/** Fractions of `SKIRT_RUN` the submerged skirt is tessellated at. */
const SKIRT_RINGS = [0.35, 0.7, 1] as const

/**
 * Where a vertex goes if the height field says "not on the island".
 *
 * It cannot happen -- every sample below is taken at a distance the field
 * answers for -- and it is spelled out rather than defaulted to `WATER_Y`
 * because a skirt vertex quietly snapped up to the water surface is a visible
 * crease that looks like a shading bug, not like a missing sample.
 */
const SKIRT_DROP_FLOOR = 0.85

/** Vertex colour for a point on the soil, from how far it is above the water. */
function soilColorAt(x: number, z: number, y: number): string {
  const above = y - WATER_Y
  if (above < -0.02) return SOIL_COLORS.drowned
  // A blotchy band rather than a clean gradient: real mud dries in patches.
  const blot = Math.sin(x * 1.7 + z * 2.3) * 0.5 + Math.sin(x * 4.1 - z * 3.3) * 0.25
  const t = above + blot * 0.08
  if (t < 0.12) return SOIL_COLORS.wet
  if (t < 0.42) return SOIL_COLORS.damp
  if (t < 0.85) return SOIL_COLORS.soil
  return SOIL_COLORS.dry
}

/**
 * The mound and its skirt: one merged, flat-shaded mesh.
 *
 * Built as a radial grid on the SAME bearings the outline is published at, so
 * the drawn shore ring passes through the published waterline vertices exactly
 * and there is no "nearly the same shape" to go stale.
 */
export function buildIslandSoil(): BufferGeometry {
  const bearings = OUTLINE_BEARINGS
  const rows: { x: number; z: number; y: number }[][] = []

  const sample = (bearing: number, distance: number) => {
    const x = ISLAND_CENTRE[0] + Math.cos(bearing) * distance
    const z = ISLAND_CENTRE[1] + Math.sin(bearing) * distance
    // The height field is the only source of y in this file. See the header.
    return { x, z, y: islandHeightAt(x, z) ?? WATER_Y - SKIRT_DROP_FLOOR }
  }

  for (const t of LAND_RINGS) {
    const row: { x: number; z: number; y: number }[] = []
    for (let j = 0; j < bearings; j += 1) {
      const bearing = outlineBearing(j)
      row.push(sample(bearing, islandRadiusAt(bearing) * t))
    }
    rows.push(row)
  }
  for (const s of SKIRT_RINGS) {
    const row: { x: number; z: number; y: number }[] = []
    for (let j = 0; j < bearings; j += 1) {
      const bearing = outlineBearing(j)
      row.push(sample(bearing, islandRadiusAt(bearing) + SKIRT_RUN * s))
    }
    rows.push(row)
  }

  // Row 0 is the crown, where every bearing collapses onto one point, so it is
  // drawn as a fan from a single vertex rather than as a ring of slivers.
  const crown = rows[0][0]
  const triangles: number[] = []
  const colors: number[] = []
  const pushTriangle = (
    a: { x: number; z: number; y: number },
    b: { x: number; z: number; y: number },
    c: { x: number; z: number; y: number },
  ) => {
    for (const p of [a, b, c]) {
      triangles.push(p.x, p.y, p.z)
      const colour = new Color(soilColorAt(p.x, p.z, p.y))
      colors.push(colour.r, colour.g, colour.b)
    }
  }

  for (let j = 0; j < bearings; j += 1) {
    const k = (j + 1) % bearings
    pushTriangle(crown, rows[1][k], rows[1][j])
  }
  for (let i = 1; i < rows.length - 1; i += 1) {
    for (let j = 0; j < bearings; j += 1) {
      const k = (j + 1) % bearings
      pushTriangle(rows[i][j], rows[i][k], rows[i + 1][j])
      pushTriangle(rows[i][k], rows[i + 1][k], rows[i + 1][j])
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(triangles), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

/* --------------------------------------------------------------- scatter */

/**
 * Stones, grass tufts, small shrubs and driftwood, merged into one mesh.
 *
 * Every piece is REJECTION-SAMPLED against the real outline: a candidate is
 * kept only if it is at least `inset` metres inside the waterline, which is
 * cheap here and is the only way to scatter on a shape with bays without
 * sprinkling tufts into the canal. The seed is fixed, so the bank looks the
 * same on every reload and a screenshot can be compared with the next one.
 */
export function buildIslandScatter(): BufferGeometry {
  const merger = createMerger()
  const rng = createRng(0x15_1a_4d)

  /** A point on the bank at least `inset` m inside the shore, or null. */
  const pick = (inset: number, minFromCentre: number): { x: number; z: number; y: number } | null => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const bearing = rng() * Math.PI * 2
      const reach = islandRadiusAt(bearing)
      const d = minFromCentre + rng() * Math.max(reach - inset - minFromCentre, 0)
      if (d <= 0) continue
      const x = ISLAND_CENTRE[0] + Math.cos(bearing) * d
      const z = ISLAND_CENTRE[1] + Math.sin(bearing) * d
      if (!onIsland(x, z)) continue
      const y = islandHeightAt(x, z)
      if (y === null) continue
      if (reach - d < inset) continue
      return { x, z, y }
    }
    return null
  }

  // --- stones. A few, part-sunk, mostly down by the waterline where a bank
  // collects them. Low-poly icosahedra squashed flat, not spheres.
  for (let i = 0; i < 16; i += 1) {
    const at = pick(0.25, 1.2)
    if (!at) continue
    const r = 0.14 + rng() * 0.3
    merger.add(
      new IcosahedronGeometry(r, 0),
      rng() < 0.4 ? SOIL_COLORS.stoneDark : SOIL_COLORS.stone,
      // Sunk by a third, which is what stops a stone reading as a dropped prop.
      [at.x, at.y - r * 0.35, at.z],
      [1, 0.62 + rng() * 0.3, 1],
      [0, 1, 0, rng() * Math.PI],
    )
  }

  // --- grass tufts, in clumps. Each blade is a tapered cylinder with three
  // sides: at this distance a blade is two pixels, and anything rounder is
  // triangles nobody sees.
  for (let clump = 0; clump < 13; clump += 1) {
    const at = pick(0.5, LAMP_RING.radius * 0.5)
    if (!at) continue
    const blades = 3 + Math.floor(rng() * 4)
    for (let b = 0; b < blades; b += 1) {
      const spread = 0.42
      const bx = at.x + (rng() - 0.5) * spread
      const bz = at.z + (rng() - 0.5) * spread
      const by = islandHeightAt(bx, bz)
      if (by === null) continue
      const h = 0.28 + rng() * 0.34
      merger.add(
        new CylinderGeometry(0.004, 0.035, h, 3),
        rng() < 0.3 ? SOIL_COLORS.grassDry : SOIL_COLORS.grass,
        [bx, by + h / 2, bz],
        [1, 1, 1],
        [rng() - 0.5, 0, rng() - 0.5, 0.18 + rng() * 0.3],
      )
    }
  }

  // --- small shrubs: a short woody stem under a loose cluster of foliage
  // lumps. Kept off the buildable crown, which the effigy's frame, firewood
  // and straw need clear.
  for (let i = 0; i < 6; i += 1) {
    const at = pick(0.8, LAMP_RING.radius + 0.6)
    if (!at) continue
    const h = 0.5 + rng() * 0.45
    merger.add(
      new CylinderGeometry(0.035, 0.06, h, 5),
      SOIL_COLORS.shrubStem,
      [at.x, at.y + h / 2, at.z],
    )
    const lumps = 3 + Math.floor(rng() * 3)
    for (let k = 0; k < lumps; k += 1) {
      const r = 0.2 + rng() * 0.17
      merger.add(
        new IcosahedronGeometry(r, 0),
        SOIL_COLORS.shrub,
        [
          at.x + (rng() - 0.5) * 0.4,
          at.y + h + r * 0.4 + rng() * 0.16,
          at.z + (rng() - 0.5) * 0.4,
        ],
        [1, 0.8, 1],
        [0, 1, 0, rng() * Math.PI],
      )
    }
  }

  // --- driftwood: a bleached trunk lying along the bank with one broken limb.
  for (let i = 0; i < 5; i += 1) {
    const at = pick(0.7, LAMP_RING.radius + 0.4)
    if (!at) continue
    const length = 1.1 + rng() * 1.5
    const radius = 0.055 + rng() * 0.05
    const yaw = rng() * Math.PI * 2
    merger.add(
      new CylinderGeometry(radius * 0.72, radius, length, 6),
      rng() < 0.45 ? SOIL_COLORS.driftDark : SOIL_COLORS.drift,
      [at.x, at.y + radius * 0.8, at.z],
      [1, 1, 1],
      // Rolled flat onto the mud: a quarter turn about a horizontal axis.
      [Math.cos(yaw), 0, Math.sin(yaw), Math.PI / 2],
    )
    if (rng() < 0.6) {
      const limb = 0.4 + rng() * 0.5
      merger.add(
        new CylinderGeometry(radius * 0.4, radius * 0.6, limb, 5),
        SOIL_COLORS.driftDark,
        [
          at.x + Math.cos(yaw + 1.1) * limb * 0.4,
          at.y + radius * 1.5,
          at.z + Math.sin(yaw + 1.1) * limb * 0.4,
        ],
        [1, 1, 1],
        [Math.cos(yaw + 1.1), 0, Math.sin(yaw + 1.1), Math.PI / 2 - 0.35],
      )
    }
  }

  // --- a last handful of pebbles right at the waterline, where the wet mud is.
  for (let i = 0; i < 10; i += 1) {
    const at = pick(0.06, ISLAND_RADIUS_RANGE.min - SHORE_MARGIN * 0.5)
    if (!at) continue
    const r = 0.07 + rng() * 0.11
    merger.add(
      new IcosahedronGeometry(r, 0),
      SOIL_COLORS.stoneDark,
      [at.x, at.y - r * 0.4, at.z],
      [1, 0.55, 1],
      [0, 1, 0, rng() * Math.PI],
    )
  }

  return merger.merge()
}

/* ------------------------------------------------------------- shoreline */

/**
 * The foam line and the ripples, as flat bands lying on the water.
 *
 * Drawn 3 cm above still water with depth writing off, so the water surface
 * still reads through them and no amount of swell makes them z-fight. The
 * alpha is in a FOUR-component colour attribute rather than in the material,
 * which is what lets one mesh fade from a bright foam line at the shore to
 * nothing two metres out: a per-material opacity would fade all three bands
 * together and read as a ring of fog.
 *
 * `bands` is the faint-ripple reach and `foam` the bright line at the sand.
 */
export function buildIslandShoreline(): BufferGeometry {
  const bearings = OUTLINE_BEARINGS
  // [distance past the waterline, alpha]. The first is slightly INSIDE, so the
  // foam laps over the mud rather than stopping short of it.
  const bands: readonly (readonly [number, number])[] = [
    [-0.22, 0.0],
    [0.1, 0.5],
    [0.55, 0.26],
    [1.3, 0.12],
    [2.4, 0.0],
  ]
  const positions: number[] = []
  const colors: number[] = []
  const y = WATER_Y + 0.03

  const at = (j: number, band: number): readonly [number, number, number, number] => {
    const bearing = outlineBearing(j)
    const d = islandRadiusAt(bearing) + bands[band][0]
    // A slow wobble round the ring so the foam line is uneven, as a real one is.
    const fade = bands[band][1] * (0.72 + 0.28 * Math.sin(bearing * 5 + 1.3))
    return [
      ISLAND_CENTRE[0] + Math.cos(bearing) * d,
      y,
      ISLAND_CENTRE[1] + Math.sin(bearing) * d,
      fade,
    ]
  }

  for (let band = 0; band + 1 < bands.length; band += 1) {
    for (let j = 0; j < bearings; j += 1) {
      const k = (j + 1) % bearings
      const a = at(j, band)
      const b = at(k, band)
      const c = at(j, band + 1)
      const d = at(k, band + 1)
      for (const [p, q, r] of [
        [a, b, c],
        [b, d, c],
      ] as const) {
        for (const v of [p, q, r]) {
          positions.push(v[0], v[1], v[2])
          colors.push(1, 1, 0.97, v[3])
        }
      }
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 4))
  geometry.computeBoundingSphere()
  return geometry
}

/* ---------------------------------------------------------------- report */

/**
 * Triangles and draw calls, measured from the geometries themselves.
 *
 * `drawCalls` is 3 and is a fact about how the component mounts them, not a
 * guess: one mesh for the soil, one for the scatter, one for the shoreline.
 * There is no frame rate here and there will not be one -- no real phone has
 * ever run this project, and a number nobody measured is worse than none.
 */
export function islandGeometryReport(): {
  soil: number
  scatter: number
  shoreline: number
  triangles: number
  drawCalls: number
} {
  const soil = buildIslandSoil()
  const scatter = buildIslandScatter()
  const shoreline = buildIslandShoreline()
  const tris = (g: BufferGeometry) => g.getAttribute('position').count / 3
  const report = {
    soil: tris(soil),
    scatter: tris(scatter),
    shoreline: tris(shoreline),
    triangles: tris(soil) + tris(scatter) + tris(shoreline),
    drawCalls: 3,
  }
  soil.dispose()
  scatter.dispose()
  shoreline.dispose()
  return report
}
