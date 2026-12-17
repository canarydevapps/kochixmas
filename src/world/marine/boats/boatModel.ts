/**
 * The boats themselves, built from primitives and merged — no model files, so
 * nothing extra downloads on a phone.
 *
 * LOCAL AXES (shared by every model in this file)
 *   +z = forward, the bow.
 *   +x = the boat's PORT side. With y up and forward = +z, left is
 *        up x forward = (0,1,0) x (0,0,1) = (1,0,0).
 *    y = up, and y = 0 is the WATERLINE, not the keel — so a hull can be
 *        dropped straight onto the water surface with no extra offset, and the
 *        bit below y = 0 is the bit that is meant to be under water.
 *   z = 0 is amidships.
 *
 * Everything that does not move relative to the hull — planking, gunwale,
 * thwarts, canopy posts, roof, fenders, the boatman at the tiller — is merged
 * into ONE vertex-coloured geometry, so the whole fleet of hulls is a single
 * instanced draw call. Passengers are a second geometry because how many are
 * aboard varies per boat and each wants its own clothing tint.
 *
 * ---------------------------------------------------------------------------
 * LIGHT
 *
 * These boats are lit from inside and the scene has no light budget to spare,
 * so there is not one three.js light in here. Three things do the work:
 *
 *   1. Bulb positions (`BULB_OFFSETS`) are rendered by the fleet as a single
 *      additive Points system — the actual glowing globes.
 *   2. The surfaces a bulb would light are PAINTED light: the canopy underside,
 *      the inside of the planking and the thwarts carry pale warm vertex
 *      colours, because that is what a surface under a warm bulb looks like.
 *   3. A small emissive lift on the material at night, so the dark half of the
 *      hull never falls to black. The brief on this project is explicit that
 *      the night must stay readable.
 *
 * Hull topsides and the canopy valance are painted near-white on purpose: the
 * renderer multiplies them by a per-boat `instanceColor`, which is what gives
 * each launch its own paint. Timber, posts and figures are baked in their own
 * colours; multiplied by a pale tint they stay timber-coloured.
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Matrix4,
  SphereGeometry,
} from 'three'
import { BOAT } from './sailing'

/* ------------------------------------------------------------------ *
 * Primitive assembly
 * ------------------------------------------------------------------ */

export type Part = { geometry: BufferGeometry; color: Color }

/**
 * `new Color('#rrggbb')` already converts sRGB into three's linear working
 * space, which is what a vertex-colour attribute wants — so the hex strings
 * below can be read straight off a photograph.
 */
export function place(
  geometry: BufferGeometry,
  color: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): Part {
  const matrix = new Matrix4().makeRotationFromEuler(new Euler(rx, ry, rz))
  matrix.setPosition(x, y, z)
  geometry.applyMatrix4(matrix)
  return { geometry, color: new Color(color) }
}

export function box(
  w: number,
  h: number,
  d: number,
  color: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): Part {
  return place(new BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz)
}

/**
 * A box whose top face is `topScale` of the bottom. A 4-sided cylinder gives
 * this for free: its square cross-section has a half-diagonal of 0.5, so after
 * the 45 degree spin the half-extent is 0.5/sqrt(2), and scaling by w*sqrt(2)
 * lands it exactly on w/2.
 */
export function taper(
  w: number,
  h: number,
  d: number,
  topScale: number,
  color: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): Part {
  const geometry = new CylinderGeometry(0.5 * topScale, 0.5, 1, 4, 1)
  geometry.rotateY(Math.PI / 4)
  geometry.scale(w * Math.SQRT2, h, d * Math.SQRT2)
  return place(geometry, color, x, y, z, rx, ry, rz)
}

export function tube(
  radius: number,
  length: number,
  color: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  segments = 6,
): Part {
  return place(
    new CylinderGeometry(radius, radius, length, segments, 1),
    color,
    x,
    y,
    z,
    rx,
    ry,
    rz,
  )
}

export function blob(
  radius: number,
  color: string,
  x: number,
  y: number,
  z: number,
  sx = 1,
  sy = 1,
  sz = 1,
  widthSegments = 6,
  heightSegments = 4,
): Part {
  const geometry = new SphereGeometry(radius, widthSegments, heightSegments)
  geometry.scale(sx, sy, sz)
  return place(geometry, color, x, y, z)
}

/**
 * A lofted surface through a list of rings: `rings[i][j]` is vertex j of ring
 * i as [x, y, z], and every ring must have the same vertex count. Quads are
 * emitted between consecutive rings; `flip` reverses the winding, which is how
 * the inside of a hull gets built from the same station table as the outside.
 *
 * Normals are computed from the triangles rather than from the station maths,
 * so a hull whose shape is tweaked never ends up lit inside out.
 */
export function surface(
  rings: readonly (readonly (readonly [number, number, number])[])[],
  color: string,
  flip = false,
): Part {
  const ringCount = rings.length
  const perRing = rings[0].length
  const quads = (ringCount - 1) * (perRing - 1)
  const position = new Float32Array(quads * 6 * 3)
  let w = 0
  const push = (p: readonly [number, number, number]) => {
    position[w++] = p[0]
    position[w++] = p[1]
    position[w++] = p[2]
  }

  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < perRing - 1; j++) {
      const a = rings[i][j]
      const b = rings[i][j + 1]
      const c = rings[i + 1][j + 1]
      const d = rings[i + 1][j]
      if (flip) {
        push(a)
        push(c)
        push(b)
        push(a)
        push(d)
        push(c)
      } else {
        push(a)
        push(b)
        push(c)
        push(a)
        push(c)
        push(d)
      }
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(position, 3))
  geometry.computeVertexNormals()
  return { geometry, color: new Color(color) }
}

/**
 * Concatenate parts into one non-indexed geometry carrying position, normal
 * and colour.
 *
 * Written by hand rather than with `mergeGeometries`, and NOT only for the sake
 * of staying self-contained: `mergeGeometries` returns null, silently and
 * without throwing, when the geometries it is given do not all carry the same
 * attributes. That is exactly this module's case — the lofted hull has position
 * and normal, a BoxGeometry seat also has `uv` — so using it here would have
 * rendered the fleet as nothing. This reads only position and normal, and
 * writes position, normal and colour, so a mixed set is normal rather than
 * fatal.
 *
 * A part whose geometry already carries a colour attribute keeps it, which is
 * how a finished boat can be baked into the jetty's static mesh.
 */
export function merge(parts: readonly Part[]): BufferGeometry {
  const flattened = parts.map((part) => ({
    geometry: part.geometry.index ? part.geometry.toNonIndexed() : part.geometry,
    color: part.color,
  }))
  let total = 0
  for (const entry of flattened) {
    total += entry.geometry.getAttribute('position').count
  }

  const position = new Float32Array(total * 3)
  const normal = new Float32Array(total * 3)
  const color = new Float32Array(total * 3)

  let written = 0
  for (const entry of flattened) {
    const sourcePosition = entry.geometry.getAttribute('position')
    const sourceNormal = entry.geometry.getAttribute('normal')
    const count = sourcePosition.count
    const sourceColor = entry.geometry.getAttribute('color')
    for (let i = 0; i < count; i++) {
      const to = (written + i) * 3
      position[to] = sourcePosition.getX(i)
      position[to + 1] = sourcePosition.getY(i)
      position[to + 2] = sourcePosition.getZ(i)
      if (sourceNormal) {
        normal[to] = sourceNormal.getX(i)
        normal[to + 1] = sourceNormal.getY(i)
        normal[to + 2] = sourceNormal.getZ(i)
      }
      if (sourceColor) {
        color[to] = sourceColor.getX(i)
        color[to + 1] = sourceColor.getY(i)
        color[to + 2] = sourceColor.getZ(i)
      } else {
        color[to] = entry.color.r
        color[to + 1] = entry.color.g
        color[to + 2] = entry.color.b
      }
    }
    written += count
    entry.geometry.dispose()
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(position, 3))
  geometry.setAttribute('normal', new BufferAttribute(normal, 3))
  geometry.setAttribute('color', new BufferAttribute(color, 3))
  geometry.computeBoundingSphere()
  return geometry
}

/** Triangles in a merged geometry, for the budget line in the report. */
export function triangleCount(geometry: BufferGeometry): number {
  return geometry.getAttribute('position').count / 3
}

/* ------------------------------------------------------------------ *
 * Palette
 * ------------------------------------------------------------------ */

/**
 * Deliberately bright. These launches are painted and varnished and they are
 * lit from inside; the surfaces a bulb falls on are painted as though it does.
 * The repo's daylight model already runs generous night levels for the same
 * reason — a dark pigment under a dark sky resolves to black and the world
 * reads as empty.
 */
const PAINT = {
  /** Takes the per-boat instanceColor tint; keep it near white. */
  topside: '#eef2f4',
  bootTop: '#20456a',
  /** Inside the planking, as a warm bulb finds it. */
  ceiling: '#c9a473',
  gunwale: '#f6ecda',
  thwart: '#bd9260',
  floor: '#a87f52',
  post: '#7d6650',
  roofTop: '#dbe0e3',
  /** The canopy underside is the brightest surface on the boat. */
  roofUnder: '#ffe3ad',
  valance: '#f4e7cd',
  engine: '#30343a',
  fender: '#26282b',
  rope: '#cbbb97',
  skin: '#8d5a3b',
  shirt: '#f2ead8',
  cloth: '#dcd0b8',
  hair: '#1f1a16',
} as const

/* ------------------------------------------------------------------ *
 * The hull
 * ------------------------------------------------------------------ */

const HALF_LENGTH = BOAT.length / 2
const HALF_BEAM = BOAT.beam / 2

/** Half-breadth at station `t`, where t runs -1 (transom) to +1 (bow). */
function halfBeamAt(t: number): number {
  const forward = Math.max(t, 0)
  const aft = Math.max(-t, 0)
  return HALF_BEAM * (1 - 0.82 * forward ** 2.2) * (1 - 0.3 * aft ** 2.5)
}

/** Gunwale height at station `t`; the bow sheers up, as a working boat does. */
function sheerAt(t: number): number {
  return BOAT.freeboard + 0.3 * Math.max(t, 0) ** 2 + 0.06 * t * t
}

/** Keel depth at station `t`, negative. Shallow at the ends, deepest aft. */
function depthAt(t: number): number {
  return -0.45 * (1 - 0.74 * Math.max(t, 0) ** 3) * (1 - 0.22 * Math.max(-t, 0) ** 3)
}

const STATIONS = 9

/**
 * One transverse ring, port gunwale round the keel to starboard gunwale.
 * `inset` shrinks it to build the inner face of the planking, so both faces
 * come off the same station table and cannot drift apart.
 */
function hullRing(
  t: number,
  inset: number,
): readonly (readonly [number, number, number])[] {
  const hb = Math.max(halfBeamAt(t) - inset, 0.02)
  const sheer = sheerAt(t)
  const depth = depthAt(t) + inset
  const z = t * HALF_LENGTH
  return [
    [hb, sheer, z],
    [hb * 0.95, sheer * 0.18, z],
    [hb * 0.64, depth * 0.52, z],
    [0, depth, z],
    [-hb * 0.64, depth * 0.52, z],
    [-hb * 0.95, sheer * 0.18, z],
    [-hb, sheer, z],
  ]
}

function hullParts(): Part[] {
  const outer: (readonly (readonly [number, number, number])[])[] = []
  const inner: (readonly (readonly [number, number, number])[])[] = []
  for (let i = 0; i < STATIONS; i++) {
    const t = -1 + (2 * i) / (STATIONS - 1)
    outer.push(hullRing(t, 0))
    inner.push(hullRing(t, 0.075))
  }

  const parts: Part[] = [
    // The planking, outside and in. The inner face is wound backwards so you
    // can see down into an open boat without looking through it.
    surface(outer, PAINT.topside),
    surface(inner, PAINT.ceiling, true),
  ]

  // Gunwale cap: a strip joining the outer and inner top edges on each side.
  for (const side of [0, 6]) {
    const capOuter: (readonly (readonly [number, number, number])[])[] = []
    for (let i = 0; i < STATIONS; i++) {
      capOuter.push([outer[i][side], inner[i][side]])
    }
    parts.push(surface(capOuter, PAINT.gunwale, side === 0))
  }

  // Transom and stem caps, same trick between the two faces.
  for (const end of [0, STATIONS - 1]) {
    const ring: (readonly [number, number, number])[][] = [
      [...outer[end]],
      [...inner[end]],
    ]
    parts.push(surface(ring, end === 0 ? PAINT.topside : PAINT.gunwale, end !== 0))
  }

  // Sole boards, so the inside of the boat has a floor rather than a keel.
  parts.push(box(HALF_BEAM * 1.42, 0.06, BOAT.length * 0.74, PAINT.floor, 0, -0.1, -0.2))
  // Waterline stripe, just proud of the planking.
  parts.push(box(BOAT.beam * 1.01, 0.1, BOAT.length * 0.6, PAINT.bootTop, 0, 0.03, -0.3))

  return parts
}

/* ------------------------------------------------------------------ *
 * Thwarts, canopy and fittings
 * ------------------------------------------------------------------ */

/** Where the three passenger thwarts sit, local z in metres. */
export const THWART_Z = [2.0, 0.3, -1.4] as const

/** Top of a thwart above the waterline, metres. */
export const SEAT_HEIGHT = 0.4

/**
 * Where a passenger sits: two to a thwart, offset to port and starboard. Six
 * seats, which is the top of the 4-6 the brief asks for. `passengers` picks
 * how many of these are filled, front to back.
 */
export const SEAT_OFFSETS: readonly (readonly [number, number, number])[] = [
  [0.52, SEAT_HEIGHT, THWART_Z[0]],
  [-0.52, SEAT_HEIGHT, THWART_Z[0]],
  [0.54, SEAT_HEIGHT, THWART_Z[1]],
  [-0.54, SEAT_HEIGHT, THWART_Z[1]],
  [0.5, SEAT_HEIGHT, THWART_Z[2]],
  [-0.5, SEAT_HEIGHT, THWART_Z[2]],
]

/**
 * The bulbs strung along the canopy, in local metres. One Points system draws
 * every bulb in the fleet, so this list is the only thing that decides what a
 * lit boat looks like after dark.
 */
export const BULB_OFFSETS: readonly (readonly [number, number, number])[] = [
  [1.1, BOAT.canopy - 0.1, 2.6],
  [1.1, BOAT.canopy - 0.1, 0.9],
  [1.1, BOAT.canopy - 0.1, -0.8],
  [1.1, BOAT.canopy - 0.1, -2.5],
  [-1.1, BOAT.canopy - 0.1, 2.6],
  [-1.1, BOAT.canopy - 0.1, 0.9],
  [-1.1, BOAT.canopy - 0.1, -0.8],
  [-1.1, BOAT.canopy - 0.1, -2.5],
  // Steaming light at the stem and a stern lamp over the tiller.
  [0, 1.18, 3.5],
  [0, 1.26, -3.55],
]

/** Canopy roof, fore and aft. */
export const ROOF_LENGTH = 6.1
/** Canopy roof, half its width. */
export const ROOF_HALF_WIDTH = 1.16
/** Roof build-up above the canopy underside: 3 cm liner plus a 7 cm slab. */
export const ROOF_THICKNESS = 0.105

function fittingParts(): Part[] {
  const parts: Part[] = []
  const roofY = BOAT.canopy
  const roofLength = ROOF_LENGTH
  const roofHalf = ROOF_HALF_WIDTH

  // Canopy posts, three a side, standing on the gunwale.
  for (const z of [2.5, 0.2, -2.3]) {
    for (const x of [roofHalf - 0.1, -(roofHalf - 0.1)]) {
      const foot = sheerAt(z / HALF_LENGTH)
      parts.push(
        tube(0.045, roofY - foot, PAINT.post, x, (roofY + foot) / 2, z, 0, 0, 0, 5),
      )
    }
  }

  // Roof: a liner first, so the surface a bulb actually lights is the warm one.
  // There is deliberately NO camber board on top. It looked better and cost
  // 12 cm of air draft, which is most of the margin under the bridge.
  parts.push(box(roofHalf * 2 - 0.04, 0.03, roofLength - 0.06, PAINT.roofUnder, 0, roofY + 0.02, 0.1))
  parts.push(box(roofHalf * 2, 0.07, roofLength, PAINT.roofTop, 0, roofY + 0.07, 0.1))

  // Valance the bulbs hang from. It hangs BELOW the roof, so it costs no air.
  for (const x of [roofHalf, -roofHalf]) {
    parts.push(box(0.05, 0.16, roofLength, PAINT.valance, x, roofY - 0.08, 0.1))
  }

  // Thwarts, with a low back rail so they read as seats and not as planks.
  for (const z of THWART_Z) {
    const hb = halfBeamAt(z / HALF_LENGTH)
    parts.push(box(hb * 1.86, 0.07, 0.44, PAINT.thwart, 0, SEAT_HEIGHT, z))
    parts.push(box(hb * 1.8, 0.26, 0.05, PAINT.thwart, 0, SEAT_HEIGHT + 0.17, z - 0.22))
  }

  // Bow locker and stern platform.
  parts.push(taper(1.0, 0.3, 1.3, 0.55, PAINT.thwart, 0, 0.34, 2.95))
  parts.push(box(1.5, 0.08, 0.8, PAINT.floor, 0, 0.3, -3.0))

  // Boatman's seat, outboard and tiller.
  parts.push(box(1.1, 0.07, 0.4, PAINT.thwart, 0, 0.46, -2.85))
  parts.push(box(0.34, 0.5, 0.42, PAINT.engine, 0, 0.22, -3.85))
  parts.push(tube(0.05, 0.9, PAINT.engine, 0.1, 0.52, -3.5, 0.34, 0, 0.18, 5))
  parts.push(tube(0.07, 0.6, PAINT.engine, 0, -0.18, -4.02, 0, 0, 0, 5))

  // Fenders over the side, which is what stops a boat looking like a bath toy.
  for (const z of [2.2, -0.4, -2.6]) {
    const hb = halfBeamAt(z / HALF_LENGTH)
    for (const sign of [1, -1]) {
      parts.push(
        tube(0.16, 0.11, PAINT.fender, sign * (hb + 0.04), 0.22, z, 0, 0, Math.PI / 2, 6),
      )
    }
  }

  // Painter coiled on the foredeck.
  parts.push(tube(0.13, 0.07, PAINT.rope, 0, 0.52, 3.1, 0, 0, 0, 7))

  return parts
}

/* ------------------------------------------------------------------ *
 * Figures
 * ------------------------------------------------------------------ */

/**
 * A seated figure, local origin at the seat surface, facing +z. No gait: these
 * people are sitting down, which is the whole reason the fleet can carry sixty
 * of them for the price of one draw call and no skeleton.
 *
 * `lean` leans the torso forward, `turn` turns the head — between them a dozen
 * instances of the same mesh stop reading as a row of identical dolls.
 */
export function figureParts(lean: number, turn: number, shirt: string): Part[] {
  const parts: Part[] = []
  parts.push(box(0.4, 0.2, 0.34, PAINT.cloth, 0, 0.1, 0))
  parts.push(taper(0.42, 0.48, 0.27, 0.86, shirt, 0, 0.43, 0.02 + lean * 0.1, lean))
  // Arms, one box each from shoulder to wrist with a slight bend forward.
  for (const sign of [1, -1]) {
    parts.push(
      box(0.1, 0.38, 0.11, shirt, sign * 0.23, 0.45, 0.06 + lean * 0.09, lean * 1.4 + 0.22),
    )
    parts.push(box(0.09, 0.1, 0.2, PAINT.skin, sign * 0.21, 0.29, 0.23))
  }
  // Thighs forward, shins down.
  for (const sign of [1, -1]) {
    parts.push(box(0.15, 0.14, 0.44, PAINT.cloth, sign * 0.11, 0.05, 0.24))
    parts.push(box(0.12, 0.4, 0.13, PAINT.cloth, sign * 0.11, -0.18, 0.42))
  }
  parts.push(tube(0.055, 0.09, PAINT.skin, 0, 0.71, 0.04 + lean * 0.16, 0, 0, 0, 5))
  parts.push(blob(0.112, PAINT.skin, 0, 0.8, 0.05 + lean * 0.18, 1, 1.1, 1.05))
  parts.push(
    place(
      new SphereGeometry(0.118, 6, 3),
      PAINT.hair,
      0,
      0.835,
      0.04 + lean * 0.18,
      0,
      turn,
      0,
    ),
  )
  return parts
}

/* ------------------------------------------------------------------ *
 * Public builders
 * ------------------------------------------------------------------ */

/**
 * The hull, canopy, fittings and the boatman: everything rigidly attached to
 * the boat. One geometry, so the whole fleet is one instanced draw call.
 *
 * The boatman is baked in rather than instanced because he is never absent —
 * a launch under way always has somebody on the tiller — and baking him saves
 * both a mesh and the risk of a boat putting to sea unmanned.
 */
export function buildBoatBody(): BufferGeometry {
  const parts = [...hullParts(), ...fittingParts()]
  // The boatman, sitting aft at the tiller, half turned to watch his water.
  for (const part of figureParts(0.16, 0.5, PAINT.shirt)) {
    part.geometry.translate(0, 0.46 + 0.07, -2.85)
    parts.push(part)
  }
  return merge(parts)
}

/** One seated passenger, origin at the seat surface, facing +z. */
export function buildPassenger(): BufferGeometry {
  return merge(figureParts(0.1, 0, '#ffffff'))
}

/**
 * How many passengers of `SEAT_OFFSETS` are worth drawing. Clamped to the
 * seat count so a bad `passengers` value can never index off the end.
 */
export function seatsFilled(passengers: number): number {
  return Math.min(Math.max(Math.round(passengers), 0), SEAT_OFFSETS.length)
}

/** Shared palette, so the jetty is painted out of the same tin as the boats. */
export { PAINT }

/* ------------------------------------------------------------------ *
 * Air draft — the hard constraint, not a style choice
 * ------------------------------------------------------------------ */

/** Highest point of a boat above its own waterline, dead level. */
export const ROOF_TOP = BOAT.canopy + ROOF_THICKNESS

/** Top of a seated passenger's head above the waterline. */
export const SEATED_HEAD = SEAT_HEIGHT + 0.953

/**
 * Worst-case height of the highest point of the boat above STILL water, with
 * the swell, the trim it induces and the heel of a hard turn all added at once.
 *
 * This is what has to clear the Rainbow Bridge. The bridge offers 2.10 m over
 * the channel — the 2.40 m deck surface is NOT the lowest thing, the soffit of
 * the hung slab below it is — and `Boats` checks this number against the
 * WORLD height of the soffit the bridge publishes, rather than against the
 * clearance it was authored with. That distinction is the whole point: the
 * bridge was mounted 6 cm off the waterline and a check against a constant
 * could not see it.
 *
 * Defaults match the water module's own bounds, `MAX_WAVE_HEIGHT` (0.202 m) and
 * `MAX_WAVE_SLOPE` (0.0602 rad/m). They are passed rather than imported so this
 * file stays free of cross-module coupling; pass the real ones if they move.
 */
export function airDraft(waveHeight = 0.202, waveSlope = 0.0602): number {
  // Trim comes from the height difference across the hull, bounded either by
  // twice the wave amplitude or by the slope over that baseline, whichever
  // binds first. Both damping factors match `stepFleet`.
  const alongRise = Math.min(2 * waveHeight, waveSlope * BOAT.length)
  const acrossRise = Math.min(2 * waveHeight, waveSlope * BOAT.beam)
  const pitch = Math.atan2(alongRise, BOAT.length) * 0.55
  const heel = BOAT.maxYawRate * 0.1 * 0.6
  const roll = Math.atan2(acrossRise, BOAT.beam) * 0.45 + heel
  const lift =
    (ROOF_LENGTH / 2) * Math.sin(Math.abs(pitch)) +
    ROOF_HALF_WIDTH * Math.sin(Math.abs(roll))
  return ROOF_TOP + lift + waveHeight
}

/** The default worst case, for the budget line and for the clearance check. */
export const AIR_DRAFT = airDraft()

/**
 * Multiply a geometry's own vertex colours by a tint, in place. Baking a boat
 * into a static mesh loses its per-instance paint, so this puts it back.
 */
export function tintGeometry(geometry: BufferGeometry, hex: string): BufferGeometry {
  const attribute = geometry.getAttribute('color')
  if (!attribute) return geometry
  const tint = new Color(hex)
  for (let i = 0; i < attribute.count; i++) {
    attribute.setXYZ(
      i,
      attribute.getX(i) * tint.r,
      attribute.getY(i) * tint.g,
      attribute.getZ(i) * tint.b,
    )
  }
  attribute.needsUpdate = true
  return geometry
}
