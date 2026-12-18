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
import { CRUISE, SEAT_HEIGHT, type CraftClass } from './craft'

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
  /** Varnished teak: the sheer stripe, the benches, the trim. */
  thwart: '#bd9260',
  /** Upholstery on the thwarts — these are tour boats, not working boats. */
  cushion: '#9fb7c6',
  /** The varnished stripe under the gunwale. */
  sheerStripe: '#8a5a2e',
  /** Stainless grab rails and stanchions. */
  rail: '#d9dfe3',
  /**
   * A lit saloon seen from outside, which is what a window band on a cruise
   * boat at night IS. Painted bright on purpose: it carries an emissive lift
   * as well, because the one complaint this project has heard most is that the
   * night reads as black.
   */
  window: '#ffe9b8',
  funnel: '#2c3238',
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

/**
 * Half-breadth at station `t`, where t runs -1 (transom) to +1 (bow). One
 * hull FORM, scaled to each class's own beam: these are sisters out of one
 * yard, not four unrelated boats, and a shared form is also the only way the
 * air-draft arithmetic in craft.ts can be trusted to describe all of them.
 */
function halfBeamAt(craft: CraftClass, t: number): number {
  const forward = Math.max(t, 0)
  const aft = Math.max(-t, 0)
  return (craft.beam / 2) * (1 - 0.82 * forward ** 2.2) * (1 - 0.3 * aft ** 2.5)
}

/** Gunwale height at station `t`; the bow sheers up, as a sea boat does. */
function sheerAt(craft: CraftClass, t: number): number {
  return craft.freeboard + 0.3 * Math.max(t, 0) ** 2 + 0.06 * t * t
}

/** Keel depth at station `t`, negative. Shallow at the ends, deepest aft. */
function depthAt(craft: CraftClass, t: number): number {
  const draft = 0.45 * (craft.beam / 2.5)
  return -draft * (1 - 0.74 * Math.max(t, 0) ** 3) * (1 - 0.22 * Math.max(-t, 0) ** 3)
}

const STATIONS = 9

/**
 * One transverse ring, port gunwale round the keel to starboard gunwale.
 * `inset` shrinks it to build the inner face of the planking, so both faces
 * come off the same station table and cannot drift apart.
 */
function hullRing(
  craft: CraftClass,
  t: number,
  inset: number,
): readonly (readonly [number, number, number])[] {
  const hb = Math.max(halfBeamAt(craft, t) - inset, 0.02)
  const sheer = sheerAt(craft, t)
  const depth = depthAt(craft, t) + inset
  const z = t * (craft.length / 2)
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

function hullParts(craft: CraftClass): Part[] {
  const outer: (readonly (readonly [number, number, number])[])[] = []
  const inner: (readonly (readonly [number, number, number])[])[] = []
  const plank = 0.075 * (craft.beam / 2.5)
  for (let i = 0; i < STATIONS; i++) {
    const t = -1 + (2 * i) / (STATIONS - 1)
    outer.push(hullRing(craft, t, 0))
    inner.push(hullRing(craft, t, plank))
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
  parts.push(
    box(
      (craft.beam / 2) * 1.42,
      0.06,
      craft.length * 0.74,
      PAINT.floor,
      0,
      -0.1,
      -0.2,
    ),
  )
  // Boot-top: a dark stripe at the waterline, just proud of the planking. It
  // is what stops a white hull reading as a bar of soap, and after dark it is
  // the line that says where the water is.
  parts.push(
    box(craft.beam * 1.01, 0.1, craft.length * 0.6, PAINT.bootTop, 0, 0.03, -0.3),
  )
  // A varnished sheer stripe under the gunwale — the tell that this is a
  // tourist launch and not a working boat.
  parts.push(
    box(craft.beam * 1.012, 0.09, craft.length * 0.52, PAINT.sheerStripe, 0, craft.freeboard - 0.2, 0.1),
  )

  return parts
}

/* ------------------------------------------------------------------ *
 * Thwarts, canopy and fittings
 * ------------------------------------------------------------------ */

/**
 * Where the thwarts sit, local z in metres, bow-most first.
 *
 * DERIVED FROM THE CAPACITY, which is the whole point of having classes: two
 * fares abreast on a thwart, thwarts pitched 1.7 m apart, 2.2 m of foredeck
 * and locker forward of the first and 2.3 m of boatman, engine box and
 * boarding platform abaft the last. That is the same arithmetic `craft.ts`
 * used to pick the hull lengths, so the seats always land on the boat.
 */
export function thwartsOf(craft: CraftClass): number[] {
  const rows = Math.max(Math.round(craft.seats / 2), 1)
  const first = craft.length / 2 - 2.2
  const out: number[] = []
  for (let i = 0; i < rows; i++) out.push(first - i * 1.7)
  return out
}

/**
 * Where a passenger sits: two to a thwart, offset to port and starboard, in
 * the order they are filled — forward thwarts first, because that is where
 * people sit on a boat that is not full.
 */
export function seatOffsetsOf(
  craft: CraftClass,
): readonly (readonly [number, number, number])[] {
  const out: [number, number, number][] = []
  for (const z of thwartsOf(craft)) {
    // Far enough apart to read as two people, inboard enough to sit on the
    // thwart rather than on the gunwale: 0.42 of the local half-breadth.
    const across = halfBeamAt(craft, z / (craft.length / 2)) * 0.42
    out.push([across, SEAT_HEIGHT, z])
    out.push([-across, SEAT_HEIGHT, z])
  }
  return out
}

/**
 * The bulbs strung along the canopy, in local metres. One Points system draws
 * every bulb in the fleet, so this list is the only thing that decides what a
 * lit boat looks like after dark — and this world's loudest and most repeated
 * complaint is that it reads as black at night, so these are generous.
 *
 * Spaced at roughly 1.4 m along both valances, plus a masthead light at the
 * stem and a stern lamp over the tiller. The 8-seater therefore carries the
 * longest string, which is right: it is the one with the sound system.
 */
export function bulbOffsetsOf(
  craft: CraftClass,
): readonly (readonly [number, number, number])[] {
  const out: [number, number, number][] = []
  const y = craft.canopy - 0.1
  const z0 = roofCentre(craft)
  const span = craft.roofLength - 0.5
  const lamps = Math.max(Math.round(span / 1.4), 2)
  for (const sign of [1, -1]) {
    for (let i = 0; i < lamps; i++) {
      const t = lamps === 1 ? 0.5 : i / (lamps - 1)
      out.push([sign * (craft.roofHalfWidth - 0.06), y, z0 + span * (0.5 - t)])
    }
  }
  out.push([0, craft.freeboard + 0.56, craft.length / 2 - 0.45])
  out.push([0, craft.freeboard + 0.64, -craft.length / 2 + 0.4])
  return out
}

/**
 * Where a craft's fares sit and where its lamps hang, whatever kind it is.
 *
 * DISPATCHERS, and they exist because the alternative is a footgun that has
 * already gone off once: `seatOffsetsOf` lays out thwarts two abreast at a
 * 1.7 m pitch, which for the cruise vessel's forty-eight covers produces a
 * 28 m row of seats on a 26 m hull — nonsense, silently, with no type error.
 * Her passengers are on benches round the sun deck and her lamps are dressing
 * lines fore and aft, so she has her own builders. Call these, not those.
 */
export function seatsOf(craft: CraftClass): readonly (readonly [number, number, number])[] {
  return craft.id === CRUISE.id ? cruiseSeats(craft) : seatOffsetsOf(craft)
}

export function lampsOf(craft: CraftClass): readonly (readonly [number, number, number])[] {
  return craft.id === CRUISE.id ? cruiseBulbs(craft) : bulbOffsetsOf(craft)
}

/**
 * Where the canopy sits fore and aft, local z: centred on the seating, which
 * leaves open deck at the stem to board over and at the transom for the
 * boatman. Not amidships — amidships on an 8-seater puts the roof over the
 * engine box and the forward thwart out in the rain.
 */
function roofCentre(craft: CraftClass): number {
  const thwarts = thwartsOf(craft)
  return (thwarts[0] + thwarts[thwarts.length - 1]) / 2 + 0.1
}

function fittingParts(craft: CraftClass): Part[] {
  const parts: Part[] = []
  const roofY = craft.canopy
  const roofLength = craft.roofLength
  const roofHalf = craft.roofHalfWidth
  const halfLength = craft.length / 2
  const z0 = roofCentre(craft)
  const thwarts = thwartsOf(craft)

  // Canopy posts: one pair at each end of the roof plus a pair between every
  // other thwart, so a longer canopy gets more legs rather than a longer span.
  const postZ: number[] = [z0 + roofLength / 2 - 0.25, z0 - roofLength / 2 + 0.25]
  for (let i = 1; i < thwarts.length - 1; i += 1) postZ.push(thwarts[i] - 0.85)
  for (const z of postZ) {
    for (const x of [roofHalf - 0.1, -(roofHalf - 0.1)]) {
      const foot = sheerAt(craft, z / halfLength)
      parts.push(
        tube(0.045, roofY - foot, PAINT.post, x, (roofY + foot) / 2, z, 0, 0, 0, 5),
      )
    }
  }

  // Roof: a liner first, so the surface a bulb actually lights is the warm one.
  // There is deliberately NO camber board on top. It looked better and cost
  // 12 cm of air draft, which is most of the margin under the bridge.
  parts.push(box(roofHalf * 2 - 0.04, 0.03, roofLength - 0.06, PAINT.roofUnder, 0, roofY + 0.02, z0))
  parts.push(box(roofHalf * 2, 0.07, roofLength, PAINT.roofTop, 0, roofY + 0.07, z0))

  // Valance the bulbs hang from. It hangs BELOW the roof, so it costs no air.
  for (const x of [roofHalf, -roofHalf]) {
    parts.push(box(0.05, 0.16, roofLength, PAINT.valance, x, roofY - 0.08, z0))
  }

  // Thwarts: upholstered cushion on a varnished bench, with a back rest. These
  // are tour boats, so the seats are seats and not planks to perch on.
  for (const z of thwarts) {
    const hb = halfBeamAt(craft, z / halfLength)
    parts.push(box(hb * 1.86, 0.07, 0.46, PAINT.thwart, 0, SEAT_HEIGHT - 0.04, z))
    parts.push(box(hb * 1.78, 0.06, 0.42, PAINT.cushion, 0, SEAT_HEIGHT + 0.015, z))
    parts.push(box(hb * 1.8, 0.3, 0.06, PAINT.thwart, 0, SEAT_HEIGHT + 0.19, z - 0.24))
    parts.push(box(hb * 1.72, 0.26, 0.05, PAINT.cushion, 0, SEAT_HEIGHT + 0.19, z - 0.205))
  }

  // Grab rails down both sides, at the height a standing passenger holds.
  for (const sign of [1, -1]) {
    const hb = halfBeamAt(craft, 0) - 0.07
    parts.push(
      tube(0.028, roofLength * 0.92, PAINT.rail, sign * hb, craft.freeboard + 0.02, z0, Math.PI / 2, 0, 0, 5),
    )
  }

  // Bow locker, foredeck and stern platform.
  parts.push(taper(craft.beam * 0.4, 0.3, 1.3, 0.55, PAINT.thwart, 0, 0.34, halfLength - 1.0))
  parts.push(box(craft.beam * 0.6, 0.08, 0.8, PAINT.floor, 0, 0.3, -halfLength + 0.95))

  // The boarding gate: a gap in the rail amidships on the PORT side (+x),
  // which is the side a berth contract asks a boat to come alongside on.
  parts.push(box(0.06, 0.34, 0.9, PAINT.rail, halfBeamAt(craft, 0) - 0.04, craft.freeboard + 0.17, z0 + 0.6))
  parts.push(box(0.06, 0.34, 0.9, PAINT.rail, halfBeamAt(craft, 0) - 0.04, craft.freeboard + 0.17, z0 - 0.6))

  // Helm: the boatman's seat, a console, the engine box and its exhaust.
  const helmZ = -halfLength + 1.1
  parts.push(box(craft.beam * 0.44, 0.07, 0.4, PAINT.thwart, 0, 0.46, helmZ))
  parts.push(box(craft.beam * 0.26, 0.5, 0.42, PAINT.engine, 0, 0.22, helmZ - 1.0))
  parts.push(tube(0.05, 0.9, PAINT.engine, 0.1, 0.52, helmZ - 0.65, 0.34, 0, 0.18, 5))
  parts.push(tube(0.07, 0.6, PAINT.engine, 0, -0.18, helmZ - 1.17, 0, 0, 0, 5))

  // Fenders over the side, which is what stops a boat looking like a bath toy.
  for (let i = 0; i < 3; i++) {
    const z = halfLength * (0.55 - i * 0.6)
    const hb = halfBeamAt(craft, z / halfLength)
    for (const sign of [1, -1]) {
      parts.push(
        tube(0.16, 0.11, PAINT.fender, sign * (hb + 0.04), 0.22, z, 0, 0, Math.PI / 2, 6),
      )
    }
  }

  // Painter coiled on the foredeck.
  parts.push(tube(0.13, 0.07, PAINT.rope, 0, 0.52, halfLength - 0.85, 0, 0, 0, 7))

  return parts
}

/* ------------------------------------------------------------------ *
 * The cruise vessel
 * ------------------------------------------------------------------ */

/**
 * The double-deck cruise vessel: enclosed saloon on the main deck, open sun
 * deck above it under an awning, funnel, and strings of festival lights fore
 * and aft. Built from the same primitives and merged into one geometry, so she
 * costs ONE draw call however many of her there are (there is one).
 *
 * She is the centrepiece of the water, and the brief on this project is that
 * the night must not read as black — so the window band is painted as a lit
 * saloon seen from outside, which is the brightest surface in the scene after
 * the DJ rig. It is vertex colour and an emissive lift, not a light: there is
 * no light budget left and she does not need one.
 */
function cruiseParts(craft: CraftClass): Part[] {
  const parts = hullParts(craft)
  const halfLength = craft.length / 2
  const halfBeam = craft.beam / 2
  // Main-deck sole, saloon head, saloon roof, sun-deck sole, awning.
  const soleY = craft.freeboard + 0.05
  const saloonTop = 3.9
  const sunSole = 4.0
  const awningY = craft.canopy

  // --- main deck: the saloon ---------------------------------------------
  const saloonLength = craft.length * 0.72
  const saloonHalf = halfBeam - 0.55
  const saloonZ = -0.6
  // Side decks are left outside the saloon, so there is somewhere to walk.
  parts.push(box(saloonHalf * 2, 0.08, saloonLength, PAINT.floor, 0, soleY, saloonZ))
  // Coamings under the glass and a pelmet over it: the glass band sits between.
  parts.push(box(saloonHalf * 2 + 0.1, 0.72, saloonLength, PAINT.topside, 0, soleY + 0.4, saloonZ))
  parts.push(
    box(saloonHalf * 2 + 0.12, 1.3, saloonLength - 0.5, PAINT.window, 0, soleY + 1.45, saloonZ),
  )
  parts.push(box(saloonHalf * 2 + 0.14, 0.34, saloonLength, PAINT.topside, 0, soleY + 2.27, saloonZ))
  // Mullions, so the glass band reads as windows and not as a stripe.
  const bays = Math.round(saloonLength / 1.8)
  for (let i = 0; i <= bays; i++) {
    const z = saloonZ - saloonLength / 2 + 0.25 + (i * (saloonLength - 0.5)) / bays
    for (const sign of [1, -1]) {
      parts.push(box(0.09, 1.3, 0.1, PAINT.topside, sign * (saloonHalf + 0.07), soleY + 1.45, z))
    }
  }
  // Saloon roof, which is the sun deck's floor.
  parts.push(box(craft.beam, 0.12, saloonLength + 1.2, PAINT.roofTop, 0, saloonTop, saloonZ))

  // --- sun deck -----------------------------------------------------------
  parts.push(box(craft.beam - 0.3, 0.08, saloonLength, PAINT.floor, 0, sunSole, saloonZ))
  // Guard rails all round: two courses plus stanchions.
  const railLength = saloonLength + 1.0
  for (const sign of [1, -1]) {
    for (const h of [0.45, 1.0]) {
      parts.push(
        tube(0.035, railLength, PAINT.rail, sign * (halfBeam - 0.18), sunSole + h, saloonZ, Math.PI / 2, 0, 0, 5),
      )
    }
    const stanchions = Math.round(railLength / 1.6)
    for (let i = 0; i <= stanchions; i++) {
      const z = saloonZ - railLength / 2 + (i * railLength) / stanchions
      parts.push(tube(0.032, 1.0, PAINT.rail, sign * (halfBeam - 0.18), sunSole + 0.5, z, 0, 0, 0, 5))
    }
  }
  // Awning over the after two-thirds of the sun deck, on posts.
  const awnLength = craft.roofLength
  const awnHalf = craft.roofHalfWidth
  const awnZ = saloonZ - 1.2
  parts.push(box(awnHalf * 2 - 0.06, 0.03, awnLength - 0.06, PAINT.roofUnder, 0, awningY + 0.02, awnZ))
  parts.push(box(awnHalf * 2, 0.07, awnLength, PAINT.roofTop, 0, awningY + 0.07, awnZ))
  for (const sign of [1, -1]) {
    parts.push(box(0.06, 0.2, awnLength, PAINT.valance, sign * awnHalf, awningY - 0.1, awnZ))
    for (let i = 0; i < 4; i++) {
      const z = awnZ + awnLength / 2 - 0.4 - (i * (awnLength - 0.8)) / 3
      parts.push(
        tube(0.06, awningY - sunSole, PAINT.post, sign * (awnHalf - 0.12), (awningY + sunSole) / 2, z, 0, 0, 0, 5),
      )
    }
  }

  // Benches on the sun deck, under the awning, where the passengers in
  // `cruiseSeats` actually sit. Built from the same list, so a passenger can
  // never end up seated on thin air.
  for (const seat of cruiseSeats(craft)) {
    parts.push(box(0.62, 0.08, 0.5, PAINT.thwart, seat[0], seat[1] - 0.05, seat[2]))
    parts.push(box(0.58, 0.06, 0.44, PAINT.cushion, seat[0], seat[1] + 0.01, seat[2]))
    parts.push(box(0.6, 0.3, 0.06, PAINT.thwart, seat[0], seat[1] + 0.2, seat[2] - 0.26))
  }

  // --- wheelhouse, funnel, mast -------------------------------------------
  const houseZ = saloonZ + saloonLength / 2 - 1.4
  parts.push(box(craft.beam * 0.52, 1.5, 2.4, PAINT.topside, 0, sunSole + 0.85, houseZ))
  parts.push(box(craft.beam * 0.54, 0.8, 2.2, PAINT.window, 0, sunSole + 1.15, houseZ))
  parts.push(box(craft.beam * 0.56, 0.14, 2.6, PAINT.roofTop, 0, sunSole + 1.67, houseZ))
  parts.push(taper(0.9, 1.6, 1.1, 0.8, PAINT.funnel, 0, sunSole + 0.8, saloonZ - saloonLength / 2 + 1.2))
  parts.push(tube(0.07, 2.2, PAINT.rail, 0, sunSole + 2.8, houseZ, 0, 0, 0, 5))

  // --- bulwarks, boarding gate and fenders --------------------------------
  for (const sign of [1, -1]) {
    for (const h of [0.5, 1.05]) {
      parts.push(
        tube(0.035, craft.length * 0.8, PAINT.rail, sign * (halfBeam - 0.12), craft.freeboard + h, 0, Math.PI / 2, 0, 0, 5),
      )
    }
  }
  for (let i = 0; i < 5; i++) {
    const z = halfLength * (0.72 - i * 0.36)
    const hb = halfBeamAt(craft, z / halfLength)
    for (const sign of [1, -1]) {
      parts.push(tube(0.24, 0.16, PAINT.fender, sign * (hb + 0.06), 0.5, z, 0, 0, Math.PI / 2, 6))
    }
  }

  return parts
}

/**
 * The cruise vessel's bulbs: her strings run bow to masthead to stern the way
 * a dressed ship's do, plus the awning valance and her navigation lights.
 */
export function cruiseBulbs(
  craft: CraftClass,
): readonly (readonly [number, number, number])[] {
  const out: [number, number, number][] = []
  const halfLength = craft.length / 2
  const awnZ = -1.8
  // Awning valance, both sides.
  const lamps = Math.round((craft.roofLength - 0.6) / 1.5)
  for (const sign of [1, -1]) {
    for (let i = 0; i <= lamps; i++) {
      const t = i / lamps
      out.push([
        sign * (craft.roofHalfWidth - 0.08),
        craft.canopy - 0.14,
        awnZ + (craft.roofLength - 0.6) * (0.5 - t),
      ])
    }
  }
  // Dressing lines: stem to masthead and masthead to transom.
  const mastY = 4.0 + 3.9
  const mastZ = 7.2
  const rungs = 7
  for (let i = 1; i <= rungs; i++) {
    const t = i / (rungs + 1)
    out.push([0, craft.freeboard + 0.6 + (mastY - craft.freeboard - 0.6) * t, halfLength - (halfLength - mastZ) * t])
    out.push([0, craft.freeboard + 0.6 + (mastY - craft.freeboard - 0.6) * t, -halfLength + (mastZ + halfLength) * t])
  }
  // Masthead, and the side lights at the break of the fo'c'sle.
  out.push([0, mastY + 0.1, mastZ])
  out.push([craft.beam / 2 - 0.1, craft.freeboard + 1.2, halfLength - 2.2])
  out.push([-(craft.beam / 2 - 0.1), craft.freeboard + 1.2, halfLength - 2.2])
  out.push([0, craft.freeboard + 1.1, -halfLength + 0.5])
  return out
}

/**
 * Where the cruise vessel's passengers sit: benches round the sun deck.
 *
 * SIX ROWS OF FOUR, so twenty-four figures, not her forty-eight covers. The
 * other half are in the saloon below, behind a window band that is painted as
 * a lit room rather than modelled as one — and that is a budget decision taken
 * on purpose: a seated figure is 204 triangles, so drawing the full licensed
 * capacity would cost nearly ten thousand triangles for people nobody can
 * pick out at the distance this vessel is seen from. `seatsFilled` clamps to
 * whatever this returns, so raising it is the only change needed if the
 * triangle budget ever grows.
 */
export function cruiseSeats(
  craft: CraftClass,
): readonly (readonly [number, number, number])[] {
  const out: [number, number, number][] = []
  const sunSole = 4.08
  const halfBeam = craft.beam / 2
  const rows = 6
  for (let i = 0; i < rows; i++) {
    const z = -0.6 + craft.length * 0.26 - (i * craft.length * 0.52) / Math.max(rows - 1, 1)
    for (const sign of [1, -1]) {
      out.push([sign * (halfBeam - 0.62), sunSole, z])
      out.push([sign * (halfBeam - 1.9), sunSole, z])
    }
  }
  return out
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
 * the boat. One geometry per CLASS, so each class is one instanced draw call
 * however many of that class are afloat.
 *
 * The boatman is baked in rather than instanced because he is never absent —
 * a launch under way always has somebody on the tiller — and baking him saves
 * both a mesh and the risk of a boat putting to sea unmanned.
 */
export function buildBoatBody(craft: CraftClass): BufferGeometry {
  if (craft.id === CRUISE.id) return buildCruiseBody(craft)
  const parts = [...hullParts(craft), ...fittingParts(craft)]
  // The boatman, sitting aft at the tiller, half turned to watch his water.
  for (const part of figureParts(0.16, 0.5, PAINT.shirt)) {
    part.geometry.translate(0, 0.46 + 0.07, -craft.length / 2 + 1.1)
    parts.push(part)
  }
  return merge(parts)
}

/**
 * The cruise vessel, with her master in the wheelhouse. Separate from
 * `buildBoatBody` only in what it assembles — the caller treats both the same.
 */
export function buildCruiseBody(craft: CraftClass = CRUISE): BufferGeometry {
  const parts = cruiseParts(craft)
  const houseZ = -0.6 + craft.length * 0.36 - 1.4
  for (const part of figureParts(0.1, 0.1, PAINT.shirt)) {
    part.geometry.translate(0, 4.08 + 0.46, houseZ - 0.3)
    parts.push(part)
  }
  return merge(parts)
}

/** One seated passenger, origin at the seat surface, facing +z. */
export function buildPassenger(): BufferGeometry {
  return merge(figureParts(0.1, 0, '#ffffff'))
}

/**
 * How many of a class's seats are worth drawing. Clamped to the seat count so
 * a bad `passengers` value can never index off the end.
 */
export function seatsFilled(passengers: number, seats: number): number {
  return Math.min(Math.max(Math.round(passengers), 0), seats)
}

/** Shared palette, so the jetty is painted out of the same tin as the boats. */
export { PAINT }

/* ------------------------------------------------------------------ *
 * Air draft — the hard constraint, not a style choice
 * ------------------------------------------------------------------ */

/*
 * The arithmetic lives in craft.ts, next to the dimensions it reads, and is
 * re-exported here because this is the module everything else in the directory
 * already imports. Having ONE definition matters more than where it lives: the
 * last time the hull geometry and the air-draft formula were in different
 * files with different copies of the roof dimensions, the two disagreed by
 * 12 cm and the disagreement was the whole margin under the bridge.
 *
 * `AIR_DRAFT` is the worst case over every CHANNEL-CAPABLE class, which is the
 * number to check a channel against. The cruise vessel's own figure is much
 * larger and is deliberately NOT folded in: she never goes there, and letting
 * her into this maximum would fail the bridge check for the whole fleet.
 */
export {
  SEAT_HEIGHT,
  SEATED_HEAD,
  airDraftOf,
  roofTop,
  CHANNEL_AIR_DRAFT as AIR_DRAFT,
  MAX_AIR_DRAFT,
} from './craft'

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
