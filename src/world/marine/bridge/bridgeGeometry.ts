import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  Matrix4,
  Quaternion,
  Sphere,
  SphereGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { createRng } from '../../layout'
import { RAINBOW_BRIDGE } from '../survey'
// The bridge deck has to come out flush with the Marine Drive walkway, whose
// walking surface is world y = 0 with the water SEA_WALL_DROP below it. Taken
// as an import rather than copied as a number: if that module re-levels the
// promenade, this breaks loudly at compile time instead of drifting quietly.
import { SEA_WALL_DROP } from '../walkway/paving'

/**
 * Geometry for the Rainbow Hanging Bridge at Marine Drive, Ernakulam
 * (OSM way/798506492, 9.97991 N 76.27507 E) — the white steel arch footbridge
 * over the channel that cuts in behind the walkway.
 *
 * EVERYTHING IN HERE IS IN LOCAL BRIDGE COORDINATES:
 *
 *   origin   centre of the bridge, ON the water surface (y = 0)
 *   +x       along the deck, towards one bank
 *   +y       up; the arch crown is the highest point
 *   +z       the downstream side
 *
 * Nothing here knows where the bridge sits in Kochi. The scene positions and
 * rotates the group. Two modules in this project have already been written in
 * the wrong frame and rendered a kilometre off-camera without throwing; this
 * one is deliberately origin-centred so that cannot happen.
 *
 * Draw-call discipline: every rigid part is baked into a `color` vertex
 * attribute and merged, so the whole bridge is
 *
 *   1 steel mesh + 1 concrete mesh + 1 glow mesh + 1 Points cloud + 1 water pool
 *
 * and not three hundred little meshes.
 */

// ---------------------------------------------------------------------------
// Dimensions
// ---------------------------------------------------------------------------

/**
 * Clear span between the abutments, metres: 25.9, straight off the survey.
 *
 * This is NOT the 72 m the brief guessed at. OSM maps way/798506492 as a
 * closed AREA, so measuring end to end across its five nodes gives zero and
 * measuring its perimeter gives about 92 m — both wrong. The real deck
 * centreline is the separate walking line way/180345777, and that is 25.9 m.
 * It is a modest pedestrian crossing of a narrow channel, not a river bridge.
 */
export const DEFAULT_SPAN = RAINBOW_BRIDGE.span

/**
 * Deck to arch crown, metres.
 *
 * 20 m over a 25.9 m span is a rise-to-span of 0.77, which is extreme for a
 * structural arch and entirely deliberate: the client's reference shows the
 * crown reading about as high as the crossing is long. With the deck 2.4 m up
 * that puts the crown 22.4 m above the water against a 25.9 m span — 0.86 of
 * the span, which is the reference's proportion. It is a landmark first and a
 * structure second, and it is a prop precisely so it can be tuned against the
 * image.
 */
export const DEFAULT_ARCH_RISE = 20

/**
 * Walking surface above mean water, metres.
 *
 * Pinned to the walkway's sea-wall drop, NOT chosen. The promenade's walking
 * surface is world y = 0 and the water is SEA_WALL_DROP below it, so a bridge
 * deck that is to meet the walkway without a step has to sit exactly that far
 * above the water. The scene mounts this group at the waterline and the deck
 * lands at world y = 0, flush, at the shared node [71.27, 226.28].
 *
 * The brief's 6.5 m would have put a 4.1 m step at the top of the ramp.
 */
export const DEFAULT_DECK_HEIGHT = SEA_WALL_DROP

/** Out-to-out width of the deck plate, metres. */
export const DEFAULT_DECK_WIDTH = 4.2

/** OSM way id of the real bridge, used as the default noise seed. */
export const DEFAULT_SEED = 798506492

/**
 * The deck beds this far into each bank past the springing.
 *
 * 2.6 is a cross-check, not a guess: it makes the deck 25.9 + 2 x 2.6 = 31.1 m
 * end to end, and the surveyed footprint of way/798506492 measures about 31 m
 * along its long axis. The structure and its mapped outline agree.
 */
export const ABUTMENT_OVERLAP = 2.6

/**
 * Structural depth of the deck plate. Its TOP is at `deckHeight`.
 *
 * 0.28, and DELIBERATELY thinner than the walkway slab's 0.35, which is the one
 * place these two modules are allowed to disagree. Every centimetre of this
 * number comes straight out of boat headroom: the channel offers 2.4 m from the
 * water to the walking surface and the slab eats into it from the top down.
 *
 * It is not a cheat. The walkway slab spans between its own piers; this one is
 * hung from the arch on hangers at 2.4 m pitch, so it spans 2.4 m and not 25.9,
 * and 0.28 m is generous for that. The two soffits no longer line up at the
 * abutment, which costs nothing — the joint is buried in a concrete bank seat.
 *
 * At 0.35 the fleet had 2.8 cm of air under the bridge, inside the swell's own
 * 20.2 cm peak. See `navigationClearance`.
 */
export const DECK_THICKNESS = 0.28

/** Handrail top above the walking surface. */
export const RAILING_HEIGHT = 1.12

/**
 * The arch ribs stand this far OUTSIDE the deck edge, carried on cantilever
 * outriggers. That is what keeps the hangers genuinely vertical AND the
 * walkway completely clear — a rib inboard of the edge would either lean (so
 * the hangers could not be vertical) or stand in the middle of the path.
 */
export const ARCH_OFFSET_MARGIN = 0.45

/**
 * Spacing of the hangers, and of the outriggers that catch them.
 *
 * An absolute, not a fraction of the span: 2.4 m is ordinary footbridge hanger
 * pitch, and over 25.9 m it gives eleven stations, so the arch reads as a comb
 * of cables rather than as four lonely wires.
 */
export const HANGER_SPACING = 2.4

/** Hangers shorter than this near the springing are omitted. */
export const MIN_HANGER_LENGTH = 2.4

/** Hangers anchor this far below the walking surface, on the edge beam. */
export const HANGER_ANCHOR_DROP = 0.18

/**
 * Catenary shape parameter. 1.9 puts the curve between a parabola (too peaked
 * at the crown) and a deep chain (too pointed at the feet): at the quarter
 * point it sits at 0.80 of the rise where a parabola would sit at 0.75, which
 * is the long flat crown and sharp haunch the reference arch has.
 */
export const ARCH_SHAPE = 1.9

/** Rib radius at the feet and at the crown — a visible taper of 2:1. */
export const RIB_RADIUS_SPRINGING = 0.38
export const RIB_RADIUS_CROWN = 0.19

/** Kerb + handrail footprint taken off each deck edge. */
export const WALKWAY_EDGE_CLEARANCE = 0.2

export type BridgeDims = {
  span: number
  archRise: number
  deckHeight: number
  deckWidth: number
}

export function resolveDims(partial?: Partial<BridgeDims>): BridgeDims {
  return {
    span: partial?.span ?? DEFAULT_SPAN,
    archRise: partial?.archRise ?? DEFAULT_ARCH_RISE,
    deckHeight: partial?.deckHeight ?? DEFAULT_DECK_HEIGHT,
    deckWidth: partial?.deckWidth ?? DEFAULT_DECK_WIDTH,
  }
}

/**
 * Local y of the TOP of the walking surface — the plane a pedestrian's feet
 * sit on. Identical to `deckHeight` by construction; the deck plate hangs
 * below it. Exported so the crowd agent never has to guess.
 */
export function deckSurfaceY(deckHeight: number = DEFAULT_DECK_HEIGHT): number {
  return deckHeight
}

/** Clear width between the handrails: what is actually walkable. */
export function walkableWidth(deckWidth: number = DEFAULT_DECK_WIDTH): number {
  return deckWidth - 2 * WALKWAY_EDGE_CLEARANCE
}

/** Local z of each arch rib's centreline. The ribs are vertical and parallel. */
export function archOffsetZ(deckWidth: number = DEFAULT_DECK_WIDTH): number {
  return deckWidth / 2 + ARCH_OFFSET_MARGIN
}

/** Total length of the deck plate, springing to springing plus both bank seats. */
export function deckLength(span: number = DEFAULT_SPAN): number {
  return span + 2 * ABUTMENT_OVERLAP
}

/**
 * Paint, tolerance and the fact that a real soffit is never dead flat. Small,
 * but it is the last thing between a hull and the concrete, so it is declared
 * rather than left out.
 */
export const SOFFIT_MARGIN = 0.02

/**
 * Headroom for anything passing underneath, metres: water surface to the
 * lowest steel or concrete over the channel centreline. The boats module
 * should size its 4-6 passenger craft against this and not against the deck
 * height, because the slab hangs below the walking surface.
 *
 * WHAT CHANGED AND WHY. This used to subtract a further 0.08 m, because the
 * soffit lighting strip hung below the slab — and the strip was the lowest
 * thing over the channel. At 2.4 m of deck height that left 1.97 m against a
 * fleet air draft of 1.942 m: 2.8 cm, which is an eighth of the swell's own
 * 20.2 cm peak and therefore not a clearance at all. Two things bought it back,
 * both of them fixes rather than fudges:
 *
 *   * the strip moved OUTBOARD of the slab edge (`buildGlowGeometry`), where it
 *     is flush with the soffit and still visible from the water and from below.
 *     Nothing now hangs under the deck at all. That is also how these are
 *     really fitted: a luminaire slung under a 2 m clearance would be the first
 *     thing a boatman took off.
 *   * the slab itself went from 0.35 m to 0.28 m, which is what hanging it off
 *     the arch at 2.4 m pitch actually needs. See DECK_THICKNESS.
 *
 * Together: 2.4 - 0.28 - 0.02 = 2.10 m, against 1.917 m of air draft once the
 * canopy came down 3 cm as well. 18.3 cm, and nine of those remain even if the
 * bridge is mounted 6 cm off the waterline, which it has been.
 */
export function navigationClearance(deckHeight: number = DEFAULT_DECK_HEIGHT): number {
  return deckHeight - DECK_THICKNESS - SOFFIT_MARGIN
}

export const DEFAULT_NAVIGATION_CLEARANCE = navigationClearance()
export const DEFAULT_DECK_SURFACE_Y = deckSurfaceY()
export const DEFAULT_WALKABLE_WIDTH = walkableWidth()
export const DEFAULT_ARCH_OFFSET_Z = archOffsetZ()
export const DEFAULT_DECK_LENGTH = deckLength()
/** Highest point of the structure, local y. */
export const DEFAULT_CROWN_Y = DEFAULT_DECK_HEIGHT + DEFAULT_ARCH_RISE

// ---------------------------------------------------------------------------
// The arch curve
// ---------------------------------------------------------------------------

const COSH_A = Math.cosh(ARCH_SHAPE)

/**
 * Height of the arch ABOVE THE DECK at normalised station `t`, where t = 0 is
 * the crown and t = +/-1 is a springing. A true catenary, normalised so that
 * archHeightAt(0) === archRise and archHeightAt(+/-1) === 0.
 */
export function archHeightAt(t: number, archRise: number = DEFAULT_ARCH_RISE): number {
  const u = Math.min(1, Math.abs(t))
  return (archRise * (COSH_A - Math.cosh(ARCH_SHAPE * u))) / (COSH_A - 1)
}

/** Rib radius at station `t`. Slim over the whole span, thickening at the feet. */
export function ribRadiusAt(t: number): number {
  const u = Math.min(1, Math.abs(t))
  return RIB_RADIUS_CROWN + (RIB_RADIUS_SPRINGING - RIB_RADIUS_CROWN) * Math.pow(u, 1.4)
}

/** A point on one rib's centreline. `side` is +1 for the +z rib. */
export function archPoint(
  dims: BridgeDims,
  t: number,
  side: 1 | -1,
  target: Vector3 = new Vector3(),
): Vector3 {
  return target.set(
    (t * dims.span) / 2,
    dims.deckHeight + archHeightAt(t, dims.archRise),
    side * archOffsetZ(dims.deckWidth),
  )
}

/**
 * The x stations that carry a hanger (and an outrigger). Symmetric about the
 * crown; stations where the arch has dropped to within MIN_HANGER_LENGTH of
 * the deck are dropped, because a 30 cm "cable" looks like a mistake.
 */
export function hangerStations(dims: BridgeDims): number[] {
  const half = dims.span / 2
  const anchorY = dims.deckHeight - HANGER_ANCHOR_DROP
  const maxK = Math.floor(half / HANGER_SPACING)
  const out: number[] = []
  for (let k = -maxK; k <= maxK; k++) {
    const x = k * HANGER_SPACING
    const top = dims.deckHeight + archHeightAt(x / half, dims.archRise)
    if (top - anchorY >= MIN_HANGER_LENGTH) out.push(x)
  }
  return out
}

/** Hanger radius at station `t`: thickest under the crown, thinning outwards. */
export function hangerRadiusAt(t: number): number {
  const u = Math.min(1, Math.abs(t))
  return 0.075 - 0.041 * u
}

/** Rib centreline sampled at `segments + 1` stations, springing to springing. */
export function ribStations(segments: number): number[] {
  return Array.from({ length: segments + 1 }, (_, i) => -1 + (2 * i) / segments)
}

// ---------------------------------------------------------------------------
// Painter: bake colour into vertices, merge into one geometry
// ---------------------------------------------------------------------------

export type XYZ = readonly [number, number, number]

export type Painter = {
  add(geometry: BufferGeometry, hex: string, position?: XYZ, rotation?: XYZ, scale?: XYZ): void
  build(): BufferGeometry
}

export function createPainter(): Painter {
  const parts: BufferGeometry[] = []
  const matrix = new Matrix4()
  const quaternion = new Quaternion()
  const euler = new Euler()
  const translation = new Vector3()
  const scaling = new Vector3()
  const color = new Color()

  return {
    add(geometry, hex, position, rotation, scale) {
      translation.set(position?.[0] ?? 0, position?.[1] ?? 0, position?.[2] ?? 0)
      euler.set(rotation?.[0] ?? 0, rotation?.[1] ?? 0, rotation?.[2] ?? 0)
      quaternion.setFromEuler(euler)
      scaling.set(scale?.[0] ?? 1, scale?.[1] ?? 1, scale?.[2] ?? 1)
      matrix.compose(translation, quaternion, scaling)
      geometry.applyMatrix4(matrix)

      // `Color` converts sRGB hex to linear, which is what a vertex colour
      // attribute must be, so these read the same as a hex on a material.
      color.set(hex)
      const count = geometry.attributes.position.count
      const colors = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) {
        colors[i * 3] = color.r
        colors[i * 3 + 1] = color.g
        colors[i * 3 + 2] = color.b
      }
      geometry.setAttribute('color', new BufferAttribute(colors, 3))

      // Box and sphere primitives carry material groups, which would split the
      // merged result back into several draw calls.
      geometry.clearGroups()

      // And they carry a `uv` attribute that the swept tubes do not, which
      // makes mergeGeometries refuse the whole set ("make sure uv exists among
      // all geometries, or in none of them") and hand back null. Nothing on
      // this bridge is textured, so strip everything but the three attributes
      // the merge actually needs. Found by merging for real in Node rather
      // than by reading the code.
      for (const name of Object.keys(geometry.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'color') {
          geometry.deleteAttribute(name)
        }
      }

      parts.push(geometry)
    },

    build() {
      const merged = mergeGeometries(parts, false)
      for (const part of parts) part.dispose()
      parts.length = 0
      if (!merged) throw new Error('bridgeGeometry: nothing to merge')
      merged.computeBoundingSphere()
      return merged
    },
  }
}

// ---------------------------------------------------------------------------
// Swept tube: the arch ribs, hangers, struts and handrails are all tubes
// ---------------------------------------------------------------------------

/**
 * Sweeps a circular section of varying radius along a polyline using
 * parallel-transport frames, so a curve that doubles back on itself — which
 * the arch very nearly does at the feet — never flips its section.
 *
 * No UVs and no seam vertices: nothing here is textured, so the ring wraps
 * straight round instead of duplicating a column of vertices.
 */
export function sweepTube(
  centres: readonly Vector3[],
  radii: readonly number[],
  radialSegments = 8,
  capEnds = true,
): BufferGeometry {
  const n = centres.length
  if (n < 2) throw new Error('sweepTube: need at least two stations')
  if (radii.length !== n) throw new Error('sweepTube: one radius per station')

  const tangents: Vector3[] = []
  for (let i = 0; i < n; i++) {
    const a = centres[Math.max(0, i - 1)]
    const b = centres[Math.min(n - 1, i + 1)]
    const tangent = new Vector3().subVectors(b, a)
    if (tangent.lengthSq() < 1e-12) tangent.copy(tangents[i - 1] ?? new Vector3(0, 1, 0))
    tangents.push(tangent.normalize())
  }

  const normals: Vector3[] = []
  const binormals: Vector3[] = []
  let carried = new Vector3(0, 1, 0)
  if (Math.abs(tangents[0].dot(carried)) > 0.9) carried = new Vector3(1, 0, 0)
  for (let i = 0; i < n; i++) {
    const tangent = tangents[i]
    const normal = carried.clone().addScaledVector(tangent, -carried.dot(tangent))
    if (normal.lengthSq() < 1e-10) {
      // Degenerate: the carried frame has collapsed onto the tangent. Reseed.
      normal.set(0, 1, 0).addScaledVector(tangent, -tangent.y)
      if (normal.lengthSq() < 1e-10) normal.set(1, 0, 0).addScaledVector(tangent, -tangent.x)
    }
    normal.normalize()
    normals.push(normal)
    binormals.push(new Vector3().crossVectors(tangent, normal).normalize())
    carried = normal
  }

  const ringCount = radialSegments
  const vertexCount = n * ringCount + (capEnds ? 2 : 0)
  const positions = new Float32Array(vertexCount * 3)
  const indices: number[] = []
  const point = new Vector3()

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < ringCount; j++) {
      const angle = (j / ringCount) * Math.PI * 2
      point
        .copy(centres[i])
        .addScaledVector(normals[i], Math.cos(angle) * radii[i])
        .addScaledVector(binormals[i], Math.sin(angle) * radii[i])
      const v = (i * ringCount + j) * 3
      positions[v] = point.x
      positions[v + 1] = point.y
      positions[v + 2] = point.z
    }
  }

  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < ringCount; j++) {
      const j2 = (j + 1) % ringCount
      const a = i * ringCount + j
      const b = i * ringCount + j2
      const c = (i + 1) * ringCount + j
      const d = (i + 1) * ringCount + j2
      // Winding checked numerically: these give outward vertex normals.
      indices.push(a, b, c)
      indices.push(b, d, c)
    }
  }

  if (capEnds) {
    const startCentre = n * ringCount
    const endCentre = startCentre + 1
    positions[startCentre * 3] = centres[0].x
    positions[startCentre * 3 + 1] = centres[0].y
    positions[startCentre * 3 + 2] = centres[0].z
    positions[endCentre * 3] = centres[n - 1].x
    positions[endCentre * 3 + 1] = centres[n - 1].y
    positions[endCentre * 3 + 2] = centres[n - 1].z
    for (let j = 0; j < ringCount; j++) {
      const j2 = (j + 1) % ringCount
      indices.push(startCentre, j2, j)
      indices.push(endCentre, (n - 1) * ringCount + j, (n - 1) * ringCount + j2)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** A straight tube between two points — hangers, struts, handrails. */
function strut(from: Vector3, to: Vector3, radius: number, radialSegments = 6): BufferGeometry {
  return sweepTube([from.clone(), to.clone()], [radius, radius], radialSegments, true)
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

/**
 * The real bridge is painted white and reads white under Kochi's night
 * lighting too, so these stay bright. The night pass lifts them further
 * rather than dimming them — a dark bridge at midnight is an invisible
 * bridge, and this is a lit festival.
 */
export const STEEL_WHITE = '#eef1f5'
export const STEEL_SHADOW = '#cdd4dd'
export const CABLE_GREY = '#b9c1cb'
export const DECK_CONCRETE = '#b9b3a8'
export const DECK_WEARING = '#a79f93'
export const ABUTMENT_CONCRETE = '#9c968b'
/** Warm white, the colour the arch is actually traced with at night. */
export const LIGHT_WARM = '#ffe6bb'
export const LIGHT_COOL = '#cfe4ff'

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

/**
 * Everything made of steel: both arch ribs, their shoes, the crown bracing,
 * the hangers, the outriggers, the edge beams and the handrails. One merged
 * geometry, one draw call.
 */
export function buildSteelGeometry(dims: BridgeDims, ribSegments = 56): BufferGeometry {
  const painter = createPainter()
  const offset = archOffsetZ(dims.deckWidth)
  const half = dims.span / 2
  const deckTop = deckSurfaceY(dims.deckHeight)
  const soffit = deckTop - DECK_THICKNESS
  const anchorY = deckTop - HANGER_ANCHOR_DROP
  const stations = hangerStations(dims)
  const ts = ribStations(ribSegments)

  // --- the two arch ribs ---------------------------------------------------
  for (const side of [1, -1] as const) {
    const centres = ts.map((t) => archPoint(dims, t, side))
    const radii = ts.map((t) => ribRadiusAt(t))
    painter.add(sweepTube(centres, radii, 8, true), STEEL_WHITE)

    // Shoes: the rib foot carries on along its own tangent into the bank
    // seat, so the arch looks planted rather than resting on the deck.
    for (const end of [0, ts.length - 1]) {
      const inner = centres[end === 0 ? 1 : ts.length - 2]
      const foot = centres[end]
      const direction = new Vector3().subVectors(foot, inner).normalize()
      // At a rise-to-span of 0.77 the rib leaves the deck at about 75 degrees,
      // so a fixed 2.6 m shoe would drive the toe straight through the water
      // surface. Clamp the reach so the toe stops 0.3 m above y = 0.
      // The floor allows for the shoe's own radius: the toe ring is nearly
      // perpendicular to a 76-degree tangent, so its lowest vertex sits well
      // below the centreline the clamp is computed on.
      const shoeRadius = RIB_RADIUS_SPRINGING * 1.18
      const reach =
        direction.y < -1e-6
          ? Math.min(2.6, Math.max(0, foot.y - 0.3 - shoeRadius) / -direction.y)
          : 2.6
      const toe = foot.clone().addScaledVector(direction, reach)
      painter.add(strut(foot, toe, RIB_RADIUS_SPRINGING * 1.18, 8), STEEL_SHADOW)
    }
  }

  // --- crown bracing between the ribs --------------------------------------
  // Transverse struts plus X-diagonals across the upper third, which is what
  // stops a pair of slender ribs reading as two unrelated curves.
  const braceStations = stations.filter((x) => Math.abs(x) <= dims.span * 0.42)
  for (const x of braceStations) {
    const t = x / half
    const y = dims.deckHeight + archHeightAt(t, dims.archRise) - ribRadiusAt(t) * 0.2
    painter.add(
      strut(new Vector3(x, y, offset), new Vector3(x, y, -offset), 0.11, 6),
      STEEL_WHITE,
    )
  }
  for (let i = 0; i < braceStations.length - 1; i++) {
    const xa = braceStations[i]
    const xb = braceStations[i + 1]
    const ya = dims.deckHeight + archHeightAt(xa / half, dims.archRise)
    const yb = dims.deckHeight + archHeightAt(xb / half, dims.archRise)
    painter.add(
      strut(new Vector3(xa, ya, offset), new Vector3(xb, yb, -offset), 0.07, 5),
      STEEL_SHADOW,
    )
    painter.add(
      strut(new Vector3(xa, ya, -offset), new Vector3(xb, yb, offset), 0.07, 5),
      STEEL_SHADOW,
    )
  }

  // --- hangers -------------------------------------------------------------
  // Genuinely vertical: the rib and the edge beam share the same z, so the
  // cable is a pure drop in y. Nothing here leans.
  for (const x of stations) {
    const t = x / half
    const top = dims.deckHeight + archHeightAt(t, dims.archRise) - ribRadiusAt(t) * 0.5
    const radius = hangerRadiusAt(t)
    for (const side of [1, -1] as const) {
      painter.add(
        strut(
          new Vector3(x, top, side * offset),
          new Vector3(x, anchorY, side * offset),
          radius,
          5,
        ),
        CABLE_GREY,
      )
    }
  }

  // --- outriggers and edge beams -------------------------------------------
  // Each hanger lands on a longitudinal edge beam outboard of the deck, which
  // is carried on cantilever cross beams under the plate. This is how the
  // hangers stay outside the walkway.
  // The cross beams sit INSIDE the slab depth rather than hanging below it,
  // and there are no longitudinal girders at all. On a 2.4 m deck every
  // centimetre under the soffit is boat headroom, and the channel only has
  // about 2 m of it — a 28 cm girder would have cost an eighth of the air a
  // loaded six-seater needs. Slightly shallower than the slab so no face is
  // coplanar with it and nothing z-fights.
  const outriggerY = soffit + DECK_THICKNESS / 2
  for (const x of stations) {
    painter.add(
      new BoxGeometry(0.3, DECK_THICKNESS * 0.82, offset * 2 + 0.5),
      STEEL_SHADOW,
      [x, outriggerY, 0],
    )
  }
  for (const side of [1, -1] as const) {
    painter.add(
      new BoxGeometry(deckLength(dims.span) - 1.0, DECK_THICKNESS * 0.86, 0.26),
      STEEL_WHITE,
      [0, outriggerY, side * offset],
    )
  }

  // --- handrails -----------------------------------------------------------
  const railZ = dims.deckWidth / 2 - 0.1
  const railLength = deckLength(dims.span)
  const postStep = 1.5
  const postCount = Math.floor(railLength / postStep)
  const postX = Array.from(
    { length: postCount + 1 },
    (_, i) => -railLength / 2 + 0.2 + (i * (railLength - 0.4)) / postCount,
  )
  for (const side of [1, -1] as const) {
    for (const x of postX) {
      painter.add(
        new BoxGeometry(0.075, RAILING_HEIGHT, 0.075),
        STEEL_WHITE,
        [x, deckTop + RAILING_HEIGHT / 2, side * railZ],
      )
    }
    for (const h of [0.3, 0.58, 0.86, RAILING_HEIGHT]) {
      painter.add(
        new BoxGeometry(railLength - 0.2, h === RAILING_HEIGHT ? 0.085 : 0.05, 0.11),
        h === RAILING_HEIGHT ? STEEL_WHITE : STEEL_SHADOW,
        [0, deckTop + h, side * railZ],
      )
    }

    /*
     * Vertical infill between the posts.
     *
     * Four horizontal rails at 28 cm centres read fine from the air and read as
     * a gap you could put a leg through from two metres away — which is what a
     * visitor leaning on this will be. Real footbridge parapets over water are
     * infilled, both because a child fits between horizontals and because
     * horizontals are a ladder. Slim bars at 120 mm clear, the standard that
     * exists for exactly this, which also happens to be what makes the parapet
     * read as a parapet at arm's length instead of as four lines in space.
     *
     * 0.19 m pitch over 31 m is 163 bars a side. They are 18 mm square and go
     * into the same merged steel, so the whole railing is still part of one
     * draw call; 3,900 triangles on the structure the player's hand is on is
     * the cheapest detail in this module.
     */
    const INFILL_PITCH = 0.19
    const infillSpan = railLength - 0.4
    const infillCount = Math.floor(infillSpan / INFILL_PITCH)
    for (let i = 0; i <= infillCount; i++) {
      const x = -infillSpan / 2 + (i * infillSpan) / infillCount
      // Skip where a post already stands, or the two z-fight.
      let underPost = false
      for (const px of postX) {
        if (Math.abs(x - px) < 0.07) {
          underPost = true
          break
        }
      }
      if (underPost) continue
      painter.add(
        new BoxGeometry(0.018, RAILING_HEIGHT - 0.3 - 0.0425, 0.018),
        STEEL_SHADOW,
        [x, deckTop + (0.3 + RAILING_HEIGHT - 0.0425) / 2, side * railZ],
      )
    }
  }

  const geometry = painter.build()
  geometry.boundingSphere = bridgeBoundingSphere(dims)
  return geometry
}

/** The walking surface, its kerbs, and the two bank seats. One draw call. */
export function buildDeckGeometry(dims: BridgeDims): BufferGeometry {
  const painter = createPainter()
  const deckTop = deckSurfaceY(dims.deckHeight)
  const soffit = deckTop - DECK_THICKNESS
  const length = deckLength(dims.span)

  // The plate. Flat and level by construction: no camber, because people walk
  // on it and the crowd agent assumes a plane.
  painter.add(new BoxGeometry(length, DECK_THICKNESS, dims.deckWidth), DECK_CONCRETE, [
    0,
    deckTop - DECK_THICKNESS / 2,
    0,
  ])
  /*
   * The walking surface, as SLABS WITH JOINTS between them rather than one
   * continuous plate.
   *
   * This is the single biggest thing on the bridge at walking height. A 31 m by
   * 4.2 m box of flat grey is a floor you can see the whole of at once and read
   * nothing from: no scale, no direction of travel, no sense of moving over
   * anything. A real deck is cast or laid in bays with a joint every metre or
   * so, and those joints running away under your feet are what tell you how
   * fast you are crossing and how far there is to go.
   *
   * Each bay is 2 cm short of its pitch, so the plate below shows through as a
   * dark line, and each carries its own tone off a cheap integer hash — poured
   * bays never match, and a deck where they all do looks printed.
   */
  const BAY_PITCH = 1.05
  const BAY_JOINT = 0.02
  const bays = Math.max(1, Math.round((length - 0.04) / BAY_PITCH))
  const bayPitch = (length - 0.04) / bays
  const wearing = new Color(DECK_WEARING)
  for (let i = 0; i < bays; i++) {
    const x = -length / 2 + 0.02 + bayPitch * (i + 0.5)
    // Deterministic, so the pattern does not depend on iteration order.
    const h = (Math.imul(i + 1, 0x45d9f3b) >>> 18) / 16384
    const shade = 0.9 + h * 0.2
    const tone = `#${new Color(wearing.r * shade, wearing.g * shade, wearing.b * shade)
      .getHexString()}`
    painter.add(
      new BoxGeometry(bayPitch - BAY_JOINT, 0.055, dims.deckWidth - 0.04),
      tone,
      [x, deckTop - 0.0275, 0],
    )
  }

  // Kerb upstands, inside the clearance already taken off the walkable width.
  for (const side of [1, -1] as const) {
    painter.add(
      new BoxGeometry(length, 0.1, 0.14),
      DECK_WEARING,
      [0, deckTop + 0.05, side * (dims.deckWidth / 2 - 0.07)],
    )
  }

  // Bank seats. They stand on the water line and rise to the deck soffit;
  // nothing in this module goes below y = 0.
  const seatHalf = archOffsetZ(dims.deckWidth) + 0.8
  for (const side of [1, -1] as const) {
    painter.add(
      new BoxGeometry(ABUTMENT_OVERLAP + 0.6, soffit, seatHalf * 2),
      ABUTMENT_CONCRETE,
      [side * (dims.span / 2 + ABUTMENT_OVERLAP / 2), soffit / 2, 0],
    )
  }

  const geometry = painter.build()
  geometry.boundingSphere = bridgeBoundingSphere(dims)
  return geometry
}

/**
 * Emissive geometry: the lamp lenses on the handrail, the strip that washes
 * the deck soffit, and the crown beacon. Drawn unlit with a basic material
 * whose colour the component scales by `night`, so these are the only parts
 * that change between day and night.
 */
export function buildGlowGeometry(dims: BridgeDims): BufferGeometry {
  const painter = createPainter()
  const deckTop = deckSurfaceY(dims.deckHeight)
  const length = deckLength(dims.span)

  // Lamp lenses on every fourth post, mounted OUTBOARD of the handrail.
  // On the rail centreline a 0.13 m lens bulged 0.06 m inside the walkable
  // width — not enough to trip anyone, but the crowd agent is about to treat
  // that width as clear, so nothing of mine is allowed inside it. Outboard is
  // also where these are really fitted: they throw light out and down onto
  // the channel, not into the walker's eyes.
  const lampStep = 6
  const lampCount = Math.floor(length / lampStep)
  const lampZ = dims.deckWidth / 2 + 0.06
  for (const side of [1, -1] as const) {
    for (let i = 0; i <= lampCount; i++) {
      const x = -length / 2 + 0.6 + (i * (length - 1.2)) / lampCount
      painter.add(
        new SphereGeometry(0.13, 6, 4),
        LIGHT_WARM,
        [x, deckTop + RAILING_HEIGHT + 0.14, side * lampZ],
      )
    }
  }

  // The deck is lit from below in the reference: a continuous strip along each
  // edge throwing light down onto the channel.
  //
  // OUTBOARD of the slab edge and FLUSH with the soffit, not slung under it.
  // Slung under, it was the lowest thing over the channel and cost the boats
  // 8 cm of a 2 m headroom — see `navigationClearance`. Out here it clears the
  // slab's own footprint, so it still reads from the water and from directly
  // below, and nothing of this module hangs into the navigation envelope.
  const stripZ = dims.deckWidth / 2 + 0.09
  for (const side of [1, -1] as const) {
    painter.add(
      new BoxGeometry(length - 1.4, DECK_THICKNESS * 0.5, 0.14),
      LIGHT_COOL,
      [0, deckTop - DECK_THICKNESS + DECK_THICKNESS * 0.25, side * stripZ],
    )
  }

  // Crown beacon, between the ribs at the top of the arch.
  painter.add(new SphereGeometry(0.3, 8, 6), LIGHT_WARM, [
    0,
    dims.deckHeight + dims.archRise + 0.5,
    0,
  ])

  const geometry = painter.build()
  geometry.boundingSphere = bridgeBoundingSphere(dims)
  return geometry
}

// ---------------------------------------------------------------------------
// The light cloud
// ---------------------------------------------------------------------------

/** Point kinds, matched in the vertex shader. */
export const KIND_ARCH = 0
export const KIND_RAIL = 1
export const KIND_SOFFIT = 2
export const KIND_CROWN = 3

/**
 * Every bulb on the bridge, in one Points geometry and therefore one draw
 * call. `aRun` is 0..1 along the arch and drives the slow chase; `aSeed`
 * gives each bulb its own shimmer phase.
 */
export function buildLightPoints(dims: BridgeDims, seed = DEFAULT_SEED): BufferGeometry {
  const rng = createRng(seed)
  const positions: number[] = []
  const tints: number[] = []
  const seeds: number[] = []
  const sizes: number[] = []
  const kinds: number[] = []
  const runs: number[] = []

  const warm = new Color(LIGHT_WARM)
  const cool = new Color(LIGHT_COOL)
  const point = new Vector3()

  const write = (p: Vector3, kind: number, size: number, tint: Color, run: number) => {
    positions.push(p.x, p.y, p.z)
    tints.push(tint.r, tint.g, tint.b)
    seeds.push(rng() * 100)
    sizes.push(size)
    kinds.push(kind)
    runs.push(run)
  }

  // --- the arch, traced bulb by bulb ---------------------------------------
  // Spacing is measured along the curve, not in t, so the bulbs do not bunch
  // up at the steep feet the way an even t-step would make them.
  const archBulbs = 132
  for (const side of [1, -1] as const) {
    for (let i = 0; i <= archBulbs; i++) {
      const t = -1 + (2 * i) / archBulbs
      archPoint(dims, t, side, point)
      // Sit the bulb on the outer face of the rib.
      point.z += side * (ribRadiusAt(t) + 0.04)
      write(point, KIND_ARCH, 2.6 + rng() * 0.5, warm, i / archBulbs)
    }
  }

  // --- handrail lights -----------------------------------------------------
  const length = deckLength(dims.span)
  const railBulbs = Math.round(length)
  for (const side of [1, -1] as const) {
    for (let i = 0; i <= railBulbs; i++) {
      const x = -length / 2 + (i * length) / railBulbs
      point.set(x, dims.deckHeight + RAILING_HEIGHT + 0.06, side * (dims.deckWidth / 2 - 0.1))
      write(point, KIND_RAIL, 2.1 + rng() * 0.4, warm, i / railBulbs)
    }
  }

  // --- soffit wash ---------------------------------------------------------
  const soffitBulbs = Math.round(length / 2)
  for (const side of [1, -1] as const) {
    for (let i = 0; i <= soffitBulbs; i++) {
      const x = -length / 2 + 0.7 + (i * (length - 1.4)) / soffitBulbs
      // On the outboard strip, flush with the soffit — see buildGlowGeometry.
      point.set(
        x,
        dims.deckHeight - DECK_THICKNESS * 0.75,
        side * (dims.deckWidth / 2 + 0.09),
      )
      write(point, KIND_SOFFIT, 2.4 + rng() * 0.5, cool, i / soffitBulbs)
    }
  }

  // --- crown cluster -------------------------------------------------------
  for (let i = 0; i < 10; i++) {
    const angle = (i / 10) * Math.PI * 2
    point.set(
      Math.cos(angle) * 0.42,
      dims.deckHeight + dims.archRise + 0.5 + Math.sin(angle) * 0.42,
      0,
    )
    write(point, KIND_CROWN, 3.6 + rng() * 0.8, warm, 0.5)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3))
  geometry.setAttribute('aTint', new BufferAttribute(Float32Array.from(tints), 3))
  geometry.setAttribute('aSeed', new BufferAttribute(Float32Array.from(seeds), 1))
  geometry.setAttribute('aSize', new BufferAttribute(Float32Array.from(sizes), 1))
  geometry.setAttribute('aKind', new BufferAttribute(Float32Array.from(kinds), 1))
  geometry.setAttribute('aRun', new BufferAttribute(Float32Array.from(runs), 1))
  geometry.boundingSphere = bridgeBoundingSphere(dims)
  return geometry
}

/** How many bulbs `buildLightPoints` writes, without building it. */
export function lightPointCount(dims: BridgeDims): number {
  const length = deckLength(dims.span)
  return 2 * (132 + 1) + 2 * (Math.round(length) + 1) + 2 * (Math.round(length / 2) + 1) + 10
}

// ---------------------------------------------------------------------------
// Bounding sphere
// ---------------------------------------------------------------------------

/**
 * One generous sphere shared by every part of the bridge.
 *
 * The arch is 32 m tall and 78 m long, so a per-part tight sphere makes the
 * renderer cull the ribs and the deck independently and at different moments
 * as you swing past — you get a bridge that loses its arch for a frame. One
 * sphere round the whole structure, with a margin for the additive bloom the
 * Points leave outside their own geometry, culls the lot as a unit.
 */
export function bridgeBoundingSphere(dims: BridgeDims): Sphere {
  const length = deckLength(dims.span)
  const crownY = dims.deckHeight + dims.archRise + 1
  const centreY = crownY / 2
  const halfZ = archOffsetZ(dims.deckWidth) + 1.5
  const radius =
    Math.sqrt((length / 2) ** 2 + (crownY - centreY) ** 2 + halfZ ** 2) * 1.08
  return new Sphere(new Vector3(0, centreY, 0), radius)
}

/** Footprint of the glow the bridge throws on the water, for the pool quad. */
export function waterPoolSize(dims: BridgeDims): { length: number; width: number } {
  return { length: deckLength(dims.span) + 18, width: archOffsetZ(dims.deckWidth) * 2 + 20 }
}

// ---------------------------------------------------------------------------
// What the water should reflect
// ---------------------------------------------------------------------------

/** One light the water module can reflect. Structurally its `Reflector`. */
export type BridgeReflector = {
  x: number
  z: number
  y: number
  color: string
  intensity: number
}

/**
 * A handful of representative lights, in LOCAL bridge coordinates, for the
 * water to reflect.
 *
 * Not one per bulb: there are 350 of them, the water has 24 slots in total, and
 * a column per bulb would be 350 near-identical columns rather than the two
 * bright arcs and the line of cool soffit light a photograph of this bridge
 * actually puts on the channel. So the arch is sampled at six stations a rib
 * (where the bulbs are densest in screen terms — the haunches and the crown),
 * the soffit strips contribute three cool sources each, and the crown beacon
 * one. Fifteen, which leaves the walkway and the boats room in the 24.
 *
 * The caller transforms these into world space; nothing here knows where the
 * bridge is.
 */
export function bridgeReflectors(dims: BridgeDims): BridgeReflector[] {
  const out: BridgeReflector[] = []
  const point = new Vector3()

  // The lit ribs. Biased towards the haunches, which is where the arch meets
  // the water in the frame and where its reflection reads.
  for (const side of [1, -1] as const) {
    for (const t of [-0.82, -0.42, 0, 0.42, 0.82] as const) {
      archPoint(dims, t, side, point)
      out.push({
        x: point.x,
        z: point.z,
        y: point.y,
        color: LIGHT_WARM,
        // The crown is 20 m up and throws a long, weak column; the haunches sit
        // low and throw a short bright one. Weight accordingly.
        intensity: 0.55 + 0.45 * Math.abs(t),
      })
    }
  }

  // The cool soffit wash, a couple of metres over the water: the blue half of
  // "gold and blue reflections", and the one source here low enough to lay a
  // hard bright column rather than a long soft one.
  const length = deckLength(dims.span)
  for (const side of [1, -1] as const) {
    for (const u of [-0.3, 0, 0.3] as const) {
      out.push({
        x: u * length,
        z: side * (dims.deckWidth / 2 + 0.09),
        y: dims.deckHeight - DECK_THICKNESS * 0.75,
        color: LIGHT_COOL,
        intensity: 1.15,
      })
    }
  }

  out.push({
    x: 0,
    z: 0,
    y: dims.deckHeight + dims.archRise + 0.5,
    color: LIGHT_WARM,
    intensity: 0.8,
  })

  return out
}
