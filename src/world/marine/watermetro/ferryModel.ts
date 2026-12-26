/**
 * The Kochi Water Metro electric ferry: shape, livery and interior.
 *
 * three.js only, no React, so the budget can be measured in a plain Node test.
 * Everything is in the boat's OWN frame (origin on the waterline at the hull's
 * centre, +z the bow, +x the side that lies against the pontoon, y up), so the
 * moored boat and every instance in the fleet share one set of geometry.
 *
 * Modelled on the owner's photographs of the real boat (Cochin Shipyard's
 * 100-passenger aluminium catamaran), at `WM_FERRY.length` x `WM_FERRY.beam`:
 *
 *   OUTSIDE
 *   - twin violet demi-hulls with pointed bows, darker under the waterline,
 *     joined by a violet bridge deck; a black rubbing strake along the sheer
 *     and black cylindrical fenders hung down the topsides;
 *   - plain "WATER METRO" and "KWM 01" lettering on both topsides;
 *   - a white passenger cabin with one long tinted window band, mullioned;
 *   - a blue wave (deep blue over a light-blue crest) sweeping along the cabin
 *     foot and climbing the aft end of the cabin;
 *   - glass sliding doors amidships on both sides (`FERRY_DOOR_Z`);
 *   - a bold magenta stripe just forward of the doors, wrapped onto the roof;
 *   - a blue forward block with a white-framed side door, under a raised blue
 *     wheelhouse with a big forward-raked windscreen and a white-topped roof
 *     that overhangs the bow deck; a mast with masthead and side lights;
 *   - an open bow deck and a small aft deck with white railings, orange
 *     lifebuoys, bollards;
 *   - rooftop AC units, battery/solar housings with panels, a low roof rail.
 *
 *   INSIDE (seen through the glass, lit by day, glowing at night)
 *   - grey floor, white walls, white ceiling with a central vent;
 *   - two lines of turquoise moulded benches either side of the aisle, with
 *     white pedestals and white aisle-end panels;
 *   - steel grab rails along the ceiling with turquoise hanging handles,
 *     steel poles, white partitions at the door vestibule, a screen forward;
 *   - four long LED strips under the ceiling (in the lit group).
 *
 * THREE groups, one draw call each (also when instanced):
 *   structure  opaque, vertex-coloured: hull, cabin, livery, interior
 *   glass      every pane, for one transparent tinted material
 *   glow       nav lights and interior LED strips, colours may exceed 1
 *              (unlit material, bloom-fed); near-black by day, lit at night
 * No textures, no lights, no per-boat state.
 */

import { BufferAttribute, BufferGeometry, Color, Euler, Matrix4, TorusGeometry, Vector3 } from 'three'
import { box, merge, tube, type Part } from '../jetty/jettyGeometry'
import { WM_FERRY } from './waterMetroSite'

/* ------------------------------------------------------------- palette --- */

/** Colours read off the owner's photographs of the real boat. */
export const FERRY_PALETTE = {
  hull: '#7c55c4',
  hullDark: '#4a2c82',
  strake: '#18181b',
  fender: '#141416',
  deck: '#9ea4a9',
  cabin: '#f5f6f7',
  roof: '#eceef0',
  wave: '#1f6ed6',
  waveLight: '#86cdf2',
  magenta: '#e0338e',
  blue: '#2a5fca',
  frame: '#20262d',
  doorFrame: '#59636e',
  glass: '#2a3f4d',
  glassDoor: '#3a5666',
  buoy: '#f26a1b',
  rail: '#eef1f3',
  steel: '#c3c9ce',
  solar: '#233a68',
  roofKit: '#e2e5e8',
  lettering: '#f4f0fc',
  // Inside.
  floor: '#8d9499',
  seat: '#3cc2b2',
  seatBack: '#2fae9f',
  handle: '#2ab5a6',
  partition: '#f0f2f3',
  vent: '#5b636a',
  screen: '#1a2230',
} as const

/**
 * The ferry's lamps: [colour, gain] in its `glow` group, drawn with the
 * Water Metro `windows` material (near-black by day, ~1.2x at night).
 */
export const FERRY_LIGHTS = {
  masthead: ['#fff6e0', 1.7],
  port: ['#ff2a1f', 1.9],
  starboard: ['#1fe060', 1.7],
  stern: ['#fff6e0', 1.5],
  /** The cabin's long LED strips. */
  led: ['#f2f7ff', 1.3],
} as const satisfies Record<string, readonly [string, number]>

/* ---------------------------------------------------------- dimensions --- */

const L = WM_FERRY.length / 2
const B = WM_FERRY.beam / 2

/**
 * Where the passenger cabin ends and the wheelhouse block begins, metres from
 * midships (+ toward the bow). Tied to the bow, so a shorter boat loses cabin.
 */
const FERRY_CABIN_FRONT = L - 6.5
/**
 * Where the side boarding doors sit along the boat, metres from midships (+
 * toward the bow): just aft of the wheelhouse. The pontoon is laid out so this
 * point lies opposite the gangway mouth.
 */
export const FERRY_DOOR_Z = FERRY_CABIN_FRONT - 1.3
/** Clear width of each boarding door, metres. */
export const FERRY_DOOR_WIDTH = 1.3
/** Hull draught below the waterline, metres. */
export const FERRY_DRAUGHT = 0.95
/** Draw calls one ferry (or one instanced set of them) costs: structure, glass, glow. */
export const FERRY_DRAW_CALLS = 3

/* Levels, local metres over the waterline. */
const HULL_TOP = 0.95
const DECK_Y = 1.4
const SILL = 2.2
const HEAD = 3.35
const CABIN_TOP = 3.7
const ROOF_TOP = CABIN_TOP + 0.12
const WH_TOP = 4.45

/* Plan, local metres. */
const CAB_HALF = B - 0.6
const WALL = 0.08
const CAB0 = -L + 1.4
const CAB1 = FERRY_CABIN_FRONT
const WH_FRONT = CAB1 + 2.0
const AISLE = 0.5

/**
 * Her solid upper works as upright blocks, for the walking camera
 * (`ferryObstacle.ts`): boat-local, half width in x, z range, heights over the
 * waterline. The cabin, and the wheelhouse block ahead of it.
 */
export const FERRY_BLOCKS = [
  { half: CAB_HALF, z0: CAB0, z1: CAB1, bottom: DECK_Y, top: ROOF_TOP },
  { half: CAB_HALF, z0: CAB1, z1: WH_FRONT, bottom: DECK_Y, top: WH_TOP },
] as const

/* -------------------------------------------------- walkable deck plan --- */

/**
 * Where people stand on the boat, for riding it: boat-local frame (+z bow,
 * +x the pontoon side, y up), metres. Read-only numbers.
 */
/** Height of the open decks' walking surface over the waterline. */
export const FERRY_DECK_Y = DECK_Y + 0.04
/** Height of the cabin floor (a 3 cm floor over the deck). */
export const FERRY_CABIN_FLOOR_Y = DECK_Y + 0.07
/**
 * Walkable rectangles, inside the railings and walls. Bench rows sit in
 * `cabin` either side of `aisle`; the aisle and the door vestibule are clear.
 */
export const FERRY_WALK_AREAS = {
  /** The whole passenger cabin floor (benches stand on it). */
  cabin: { x0: -(CAB_HALF - WALL), x1: CAB_HALF - WALL, z0: CAB0 + WALL, z1: CAB1 - 0.06, y: DECK_Y + 0.07 },
  /** The clear centre aisle, stern door to the front wall. */
  aisle: { x0: -(AISLE - 0.08), x1: AISLE - 0.08, z0: CAB0 + WALL, z1: CAB1 - 0.06, y: DECK_Y + 0.07 },
  /** The clear vestibule between the two side doors. */
  vestibule: {
    x0: -(CAB_HALF - WALL),
    x1: CAB_HALF - WALL,
    z0: FERRY_DOOR_Z - FERRY_DOOR_WIDTH / 2 - 0.25,
    z1: CAB1 - 0.06,
    y: DECK_Y + 0.07,
  },
  /** The open bow deck forward of the wheelhouse block (the nose tapers past z1). */
  bowDeck: { x0: -(B - 0.2), x1: B - 0.2, z0: WH_FRONT, z1: L - 2.6, y: DECK_Y + 0.04 },
  /** The small open aft deck behind the cabin. */
  aftDeck: { x0: -(B - 0.2), x1: B - 0.2, z0: -L + 0.25, z1: CAB0, y: DECK_Y + 0.04 },
  /** The side decks between the cabin wall and the sheer (no railing: boarding side). */
  sideDeckPort: { x0: CAB_HALF, x1: B - 0.2, z0: CAB0, z1: WH_FRONT, y: DECK_Y + 0.04 },
  sideDeckStarboard: { x0: -(B - 0.2), x1: -CAB_HALF, z0: CAB0, z1: WH_FRONT, y: DECK_Y + 0.04 },
} as const

/**
 * The two boarding doors, both at `FERRY_DOOR_Z`: `x` the cabin wall, `sheerX`
 * the hull edge where the gangway lands. +x (port) is the side that lies
 * against the pontoon at the moorings.
 */
export const FERRY_DOORS = [
  { side: 'port', x: CAB_HALF, sheerX: B, z: FERRY_DOOR_Z, width: FERRY_DOOR_WIDTH, y: DECK_Y + 0.04 },
  { side: 'starboard', x: -CAB_HALF, sheerX: -B, z: FERRY_DOOR_Z, width: FERRY_DOOR_WIDTH, y: DECK_Y + 0.04 },
] as const

/* ------------------------------------------------------------- helpers --- */

type P3 = readonly [number, number, number]

/** Flat-shaded triangles as one Part. */
function triangles(colour: string, tris: readonly (readonly P3[])[]): Part {
  const position: number[] = []
  const normal: number[] = []
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  const n = new Vector3()
  const e = new Vector3()
  for (const tri of tris) {
    a.set(...tri[0])
    b.set(...tri[1])
    c.set(...tri[2])
    n.subVectors(b, a).cross(e.subVectors(c, a)).normalize()
    for (const p of [a, b, c]) {
      position.push(p.x, p.y, p.z)
      normal.push(n.x, n.y, n.z)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3))
  return { geometry, color: new Color(colour) }
}

function triNormal(t: readonly P3[]): Vector3 {
  const a = new Vector3(...t[0])
  return new Vector3(...t[1]).sub(a).cross(new Vector3(...t[2]).sub(a))
}

/** A CONVEX solid from its faces: every face wound outward from the centroid. */
function convex(colour: string, tris: P3[][]): Part {
  const centre = new Vector3()
  let count = 0
  for (const t of tris) {
    for (const p of t) {
      centre.x += p[0]
      centre.y += p[1]
      centre.z += p[2]
      count += 1
    }
  }
  centre.divideScalar(count)
  const out = tris.map((t) => {
    const mid = new Vector3(
      (t[0][0] + t[1][0] + t[2][0]) / 3,
      (t[0][1] + t[1][1] + t[2][1]) / 3,
      (t[0][2] + t[1][2] + t[2][2]) / 3,
    )
    return triNormal(t).dot(mid.sub(centre)) < 0 ? [t[0], t[2], t[1]] : t
  })
  return triangles(colour, out)
}

/** A one-sided decal or panel, every face turned toward `outward`. */
function panel(colour: string, tris: P3[][], outward: P3): Part {
  const o = new Vector3(...outward)
  return triangles(
    colour,
    tris.map((t) => (triNormal(t).dot(o) < 0 ? [t[0], t[2], t[1]] : t)),
  )
}

/** A vertical prism from a convex plan outline (x, z), y0 to y1. */
function prism(colour: string, outline: readonly (readonly [number, number])[], y0: number, y1: number): Part {
  const tris: P3[][] = []
  const n = outline.length
  for (let i = 1; i + 1 < n; i += 1) {
    const [p0, p1, p2] = [outline[0], outline[i], outline[i + 1]]
    tris.push([[p0[0], y1, p0[1]], [p1[0], y1, p1[1]], [p2[0], y1, p2[1]]])
    tris.push([[p0[0], y0, p0[1]], [p1[0], y0, p1[1]], [p2[0], y0, p2[1]]])
  }
  for (let i = 0; i < n; i += 1) {
    const p = outline[i]
    const q = outline[(i + 1) % n]
    tris.push([[p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]]])
    tris.push([[p[0], y0, p[1]], [q[0], y1, q[1]], [p[0], y1, p[1]]])
  }
  return convex(colour, tris)
}

/** A box whose vertex colour is `colour` times `gain` (may exceed 1). */
function litBox(w: number, h: number, d: number, [colour, gain]: readonly [string, number], x: number, y: number, z: number): Part {
  const part = box(w, h, d, colour, x, y, z)
  part.color.multiplyScalar(gain)
  return part
}

/** A box spanning x0..x1, y0..y1, z0..z1 (either order). */
function span(colour: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Part {
  return box(
    Math.abs(x1 - x0),
    Math.abs(y1 - y0),
    Math.abs(z1 - z0),
    colour,
    (x0 + x1) / 2,
    (y0 + y1) / 2,
    (z0 + z1) / 2,
  )
}

/** A horizontal bar of square section `w` from (ax, az) to (bx, bz) at height y. */
function rail(colour: string, ax: number, az: number, bx: number, bz: number, y: number, w: number): Part {
  const len = Math.hypot(bx - ax, bz - az)
  return box(len + w, w, w, colour, (ax + bx) / 2, y, (az + bz) / 2, 0, Math.atan2(-(bz - az), bx - ax), 0)
}

/** A lifebuoy: a low-poly orange ring standing upright, its face turned by `ry`. */
function lifebuoy(x: number, y: number, z: number, ry: number): Part {
  const geometry = new TorusGeometry(0.28, 0.07, 4, 10)
  geometry.applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(0, ry, 0)).setPosition(x, y, z))
  return { geometry, color: new Color(FERRY_PALETTE.buoy) }
}

/**
 * A strip on a wall of constant x facing `side`, from z0 to z1, between the
 * curves bottom(z) and top(z).
 */
function sideStrip(
  colour: string,
  side: number,
  x: number,
  z0: number,
  z1: number,
  n: number,
  bottom: (z: number) => number,
  top: (z: number) => number,
): Part {
  const tris: P3[][] = []
  for (let k = 0; k < n; k += 1) {
    const za = z0 + ((z1 - z0) * k) / n
    const zb = z0 + ((z1 - z0) * (k + 1)) / n
    tris.push([[x, bottom(za), za], [x, bottom(zb), zb], [x, top(zb), zb]])
    tris.push([[x, bottom(za), za], [x, top(zb), zb], [x, top(za), za]])
  }
  return panel(colour, tris, [side, 0, 0])
}

/* ----------------------------------------------------------- lettering --- */

/** A tiny stroke font, glyph units 0..1: [x0, y0, x1, y1] per stroke. */
const GLYPHS: Record<string, readonly (readonly [number, number, number, number])[]> = {
  W: [[0, 1, 0.25, 0], [0.25, 0, 0.5, 0.55], [0.5, 0.55, 0.75, 0], [0.75, 0, 1, 1]],
  A: [[0, 0, 0.5, 1], [0.5, 1, 1, 0], [0.22, 0.4, 0.78, 0.4]],
  T: [[0, 1, 1, 1], [0.5, 1, 0.5, 0]],
  E: [[0, 0, 0, 1], [0, 1, 1, 1], [0, 0.5, 0.75, 0.5], [0, 0, 1, 0]],
  R: [[0, 0, 0, 1], [0, 1, 0.85, 1], [0.85, 1, 0.85, 0.5], [0.85, 0.5, 0, 0.5], [0.35, 0.5, 1, 0]],
  M: [[0, 0, 0, 1], [0, 1, 0.5, 0.45], [0.5, 0.45, 1, 1], [1, 1, 1, 0]],
  O: [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]],
  K: [[0, 0, 0, 1], [0, 0.45, 1, 1], [0.3, 0.62, 1, 0]],
  '0': [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]],
  '1': [[0.5, 0, 0.5, 1], [0.5, 1, 0.2, 0.78]],
  ' ': [],
}

/**
 * Plain lettering on the topside at x (facing `side`), centred on zc, baseline
 * y0, cap height h. Reads left to right from outside the boat on either side.
 */
function lettering(text: string, side: number, x: number, zc: number, y0: number, h: number): Part {
  const w = h * 0.7
  const advance = h * 1.05
  const stroke = h * 0.16
  const total = (text.length - 1) * advance + w
  // Seen from +x the reader's right is -z; from -x it is +z.
  const dir = side > 0 ? -1 : 1
  const start = zc - (dir * total) / 2
  const tris: P3[][] = []
  for (let i = 0; i < text.length; i += 1) {
    const origin = start + dir * i * advance
    for (const [ax, ay, bx, by] of GLYPHS[text[i]] ?? []) {
      let az = origin + dir * ax * w
      let ayy = y0 + ay * h
      let bz = origin + dir * bx * w
      let byy = y0 + by * h
      const len = Math.hypot(bz - az, byy - ayy) || 1
      const dz = (bz - az) / len
      const dy = (byy - ayy) / len
      // Square ends, so strokes meet at the corners.
      az -= (dz * stroke) / 2
      ayy -= (dy * stroke) / 2
      bz += (dz * stroke) / 2
      byy += (dy * stroke) / 2
      const nz = (-dy * stroke) / 2
      const ny = (dz * stroke) / 2
      tris.push([[x, ayy - ny, az - nz], [x, byy - ny, bz - nz], [x, byy + ny, bz + nz]])
      tris.push([[x, ayy - ny, az - nz], [x, byy + ny, bz + nz], [x, ayy + ny, az + nz]])
    }
  }
  return panel(FERRY_PALETTE.lettering, tris, [side, 0, 0])
}

/* --------------------------------------------------------------- model --- */

export type FerryParts = {
  /** Opaque, vertex-coloured: hull, cabin, livery, interior. */
  structure: Part[]
  /** Every pane: one transparent tinted material. */
  glass: Part[]
  /** Navigation lights and interior LED strips: unlit, near-black by day, lit at night. */
  glow: Part[]
  /**
   * Index into `structure` where the cabin furniture starts (benches, grab
   * rails, poles, handles, partitions, LED housings, vent, screen). Everything
   * before it is the boat's shell and is always drawn; everything from it on is
   * near-only detail. See `ferryDetailStart`.
   */
  interiorFrom: number
}

/** Vertices `merge` writes for one part (it de-indexes). */
function mergedCount(part: Part): number {
  return part.geometry.index ? part.geometry.index.count : part.geometry.getAttribute('position').count
}

/**
 * The first VERTEX of the cabin furniture in `merge(parts.structure)`: draw
 * `[0, this)` for the shell alone (`geometry.setDrawRange`), everything for the
 * full boat. Read before merging (merge disposes the parts).
 */
export function ferryDetailStart(parts: FerryParts): number {
  let n = 0
  for (let i = 0; i < parts.interiorFrom; i += 1) n += mergedCount(parts.structure[i])
  return n
}

/**
 * The ferry in its OWN frame: origin on the waterline at the hull's centre,
 * +z the bow, x across the beam, +x the side that lies against the pontoon.
 * The caller places, bobs and (for the fleet) instances it.
 */
/**
 * THE SLIDING DOORS. Each boarding door is two glazed leaves meeting on the
 * door's centre line; at a berth they slide apart, each into the cabin wall
 * beside the opening (`FERRY_DOOR_SLIDE`), and close again before she leaves
 * (`ferryTimetable.ferryGateAt`). One leaf's geometry, centred on its own
 * origin (x across the wall, z along the boat); the fleet instances it four
 * times a boat and moves each with an instance matrix only.
 */
export const FERRY_DOOR_LEAF_WIDTH = FERRY_DOOR_WIDTH / 2
/** How far each leaf slides when open, metres: its whole width, into the wall. */
export const FERRY_DOOR_SLIDE = FERRY_DOOR_LEAF_WIDTH + 0.02
/** The four leaves' closed centres, boat-local: [x, y, z, which way it opens along z (-1 aft, +1 forward), side (+1 port)]. */
export const FERRY_DOOR_LEAVES: readonly (readonly [number, number, number, number, number])[] = (() => {
  const out: [number, number, number, number, number][] = []
  for (const side of [1, -1]) {
    const xm = side * (CAB_HALF - WALL / 2)
    for (const dir of [-1, 1]) out.push([xm, (DECK_Y + HEAD) / 2, FERRY_DOOR_Z + dir * (FERRY_DOOR_LEAF_WIDTH / 2), dir, side])
  }
  return out
})()

/** One leaf: a glass pane in a steel frame with a kick rail, centred on its origin. */
export function ferryDoorLeaf(): BufferGeometry {
  const w = FERRY_DOOR_LEAF_WIDTH
  const h = HEAD - DECK_Y
  const P = FERRY_PALETTE
  const half = h / 2
  return merge([
    span(P.glassDoor, -0.012, 0.012, -half + 0.04, half - 0.08, -w / 2 + 0.03, w / 2 - 0.03),
    // Stiles at both edges, the rail at hand height, top and bottom rails.
    span(P.doorFrame, -0.03, 0.03, -half, half, -w / 2, -w / 2 + 0.035),
    span(P.doorFrame, -0.03, 0.03, -half, half, w / 2 - 0.035, w / 2),
    span(P.doorFrame, -0.025, 0.025, -half + 0.9, -half + 0.96, -w / 2, w / 2),
    span(P.doorFrame, -0.025, 0.025, -half, -half + 0.05, -w / 2, w / 2),
    span(P.doorFrame, -0.025, 0.025, half - 0.08, half, -w / 2, w / 2),
  ])
}

export function ferryParts(): FerryParts {
  const S: Part[] = []
  const G: Part[] = []
  const E: Part[] = []
  const P = FERRY_PALETTE

  /* -- hulls -------------------------------------------------------------- */
  const hullHalf = 0.85
  for (const side of [-1, 1]) {
    const cx = side * (B - hullHalf)
    const outline: (readonly [number, number])[] = [
      [cx - hullHalf, -L],
      [cx + hullHalf, -L],
      [cx + hullHalf, L - 3.6],
      [cx + 0.15, L],
      [cx - 0.15, L],
      [cx - hullHalf, L - 3.6],
    ]
    S.push(prism(P.hullDark, outline, -FERRY_DRAUGHT, 0.12))
    S.push(prism(P.hull, outline, 0.12, HULL_TOP))
  }
  // Violet bridge deck between the hulls, its nose tapered toward the bows.
  S.push(span(P.hull, -B, B, HULL_TOP, DECK_Y, -L, L - 2.6))
  S.push(prism(P.hull, [[-B, L - 2.6], [B, L - 2.6], [B - 1.2, L - 0.7], [-B + 1.2, L - 0.7]], HULL_TOP - 0.05, DECK_Y))
  // Grey walking deck, inset so a violet gunwale shows round it.
  S.push(span(P.deck, -B + 0.2, B - 0.2, DECK_Y, DECK_Y + 0.04, -L + 0.15, L - 2.6))
  S.push(
    prism(P.deck, [[-B + 0.25, L - 2.6], [B - 0.25, L - 2.6], [B - 1.35, L - 0.85], [-B + 1.35, L - 0.85]], DECK_Y, DECK_Y + 0.04),
  )

  const fenderZ = [-8.0, -6.3, -2.0, 0.0, 2.0, 4.1]
  for (const side of [-1, 1]) {
    // Violet gunwale cap and the black rubbing strake along the sheer.
    S.push(span(P.hull, side * (B - 0.2), side * B, DECK_Y, DECK_Y + 0.1, -L, L - 2.6))
    S.push(span(P.strake, side * (B - 0.02), side * (B + 0.06), DECK_Y - 0.12, DECK_Y + 0.04, -L + 0.2, L - 2.7))
    // Black cylindrical fenders hung down the topsides.
    for (const z of fenderZ) S.push(tube(0.09, 0.9, P.fender, side * (B + 0.07), 0.85, z, 0, 0, 0, 8))
    // Plain lettering on the violet topsides.
    S.push(lettering('WATER METRO', side, side * (B + 0.012), -4.15, 0.5, 0.28))
    S.push(lettering('KWM 01', side, side * (B + 0.012), 3.05, 0.55, 0.22))
  }

  /* -- passenger cabin ---------------------------------------------------- */
  const cabHalf = CAB_HALF
  const WT = WALL
  const cab0 = CAB0
  const cab1 = CAB1
  const d0 = FERRY_DOOR_Z - FERRY_DOOR_WIDTH / 2
  const d1 = FERRY_DOOR_Z + FERRY_DOOR_WIDTH / 2
  const w0 = cab0 + 0.9
  const w1 = d0 - 0.45

  for (const side of [-1, 1]) {
    const xo = side * cabHalf
    const xi = side * (cabHalf - WT)
    const xm = side * (cabHalf - WT / 2)
    const fo = xo + side * 0.01
    const fi = xi - side * 0.01
    const wall = (y0: number, y1: number, z0: number, z1: number) => S.push(span(P.cabin, xi, xo, y0, y1, z0, z1))
    // Below the windows, aft of and forward of the door.
    wall(DECK_Y, SILL, cab0, d0)
    wall(DECK_Y, SILL, d1, cab1)
    // At window height: aft end, between band and door, forward of the door.
    wall(SILL, HEAD, cab0, w0)
    wall(SILL, HEAD, w1, d0)
    wall(SILL, HEAD, d1, cab1)
    // Over the windows and the door.
    wall(HEAD, CABIN_TOP, cab0, cab1)

    // The long tinted window band: one pane, dark frame top and bottom, mullions.
    G.push(span(P.glass, xm - 0.015, xm + 0.015, SILL, HEAD, w0, w1))
    S.push(span(P.frame, fi, fo, SILL - 0.06, SILL, w0 - 0.06, w1 + 0.06))
    S.push(span(P.frame, fi, fo, HEAD, HEAD + 0.06, w0 - 0.06, w1 + 0.06))
    const panes = 4
    for (let k = 0; k <= panes; k += 1) {
      const z = k === 0 ? w0 - 0.03 : k === panes ? w1 + 0.03 : w0 + ((w1 - w0) * k) / panes
      S.push(span(P.frame, fi, fo, SILL, HEAD, z - 0.03, z + 0.03))
    }

    // Glass sliding doors: steel frame, two glazed leaves.
    const df = xo + side * 0.015
    S.push(span(P.doorFrame, fi, df, DECK_Y, HEAD, d0 - 0.08, d0))
    S.push(span(P.doorFrame, fi, df, DECK_Y, HEAD, d1, d1 + 0.08))
    S.push(span(P.doorFrame, fi, df, HEAD - 0.08, HEAD, d0, d1))
    // The two glazed LEAVES are not here: they slide (`ferryDoorLeaf`,
    // instanced and moved by the fleet on the timetable), back into pockets
    // in the cabin wall either side of the opening.

    // The wave: a light-blue crest behind a deep-blue swell along the cabin
    // foot, climbing the aft end of the cabin where there is no window.
    const climb = (z: number) => (z < w0 ? (w0 - z) / (w0 - cab0) : 0)
    const swell = (z: number) => DECK_Y + 0.34 + 0.15 * Math.sin((2 * Math.PI * (z - cab0)) / 2.7) + climb(z) * 1.15
    const crest = (z: number) => Math.min(SILL - 0.05, swell(z - 0.45) + 0.17) + climb(z) * 0.25
    const floor = () => DECK_Y + 0.02
    S.push(sideStrip(P.waveLight, side, xo + side * 0.012, cab0, d0 - 0.08, 32, floor, crest))
    S.push(sideStrip(P.wave, side, xo + side * 0.024, cab0, d0 - 0.08, 32, floor, swell))

    // Magenta stripe forward of the door, wrapped over the roof edge.
    S.push(span(P.magenta, xo, xo + side * 0.025, DECK_Y + 0.02, CABIN_TOP, d1 + 0.14, cab1 - 0.02))
    S.push(span(P.magenta, side * (cabHalf - 0.35), side * (cabHalf + 0.06), ROOF_TOP, ROOF_TOP + 0.02, d1 + 0.14, cab1 - 0.02))
  }

  // Aft end wall with a glazed stern door.
  const ad = 0.5
  S.push(span(P.cabin, -cabHalf, -ad, DECK_Y, CABIN_TOP, cab0, cab0 + WT))
  S.push(span(P.cabin, ad, cabHalf, DECK_Y, CABIN_TOP, cab0, cab0 + WT))
  S.push(span(P.cabin, -ad, ad, HEAD, CABIN_TOP, cab0, cab0 + WT))
  S.push(span(P.doorFrame, -ad - 0.06, ad + 0.06, HEAD - 0.06, HEAD, cab0 - 0.01, cab0 + WT + 0.01))
  G.push(span(P.glassDoor, -ad, ad, DECK_Y + 0.04, HEAD - 0.06, cab0 + 0.025, cab0 + 0.055))
  // Blue stern panels either side of the door, as on the real boat.
  S.push(span(P.wave, -cabHalf, -ad - 0.08, DECK_Y + 0.02, DECK_Y + 0.9, cab0 - 0.02, cab0))
  S.push(span(P.wave, ad + 0.08, cabHalf, DECK_Y + 0.02, DECK_Y + 0.9, cab0 - 0.02, cab0))

  // Roof slab, a little proud of the walls.
  S.push(span(P.roof, -cabHalf - 0.06, cabHalf + 0.06, CABIN_TOP, ROOF_TOP, cab0 - 0.15, cab1))

  /* -- rooftop kit -------------------------------------------------------- */
  // AC units aft, battery/solar housing down the middle with its panels,
  // equipment boxes forward, a low rail round the edge.
  for (const side of [-1, 1]) {
    S.push(span(P.roofKit, side * 0.5, side * 1.75, ROOF_TOP, ROOF_TOP + 0.42, cab0 + 0.3, cab0 + 1.5))
    S.push(span(P.frame, side * 0.62, side * 1.63, ROOF_TOP + 0.42, ROOF_TOP + 0.44, cab0 + 0.45, cab0 + 1.35))
    S.push(span(P.roofKit, side * 0.9, side * 1.7, ROOF_TOP, ROOF_TOP + 0.45, cab1 - 1.4, cab1 - 0.5))
    const rx = side * (cabHalf - 0.06)
    S.push(rail(P.rail, rx, cab0 + 0.1, rx, cab1 - 0.3, ROOF_TOP + 0.32, 0.04))
    for (let z = cab0 + 0.1; z <= cab1 - 0.25; z += 1.7) S.push(tube(0.02, 0.32, P.rail, rx, ROOF_TOP + 0.16, z, 0, 0, 0, 4))
  }
  S.push(span(P.roofKit, -0.95, 0.95, ROOF_TOP, ROOF_TOP + 0.22, cab0 + 2.0, cab1 - 1.8))
  for (let k = 0; k < 3; k += 1) {
    const z0 = cab0 + 2.15 + k * 2.15
    S.push(span(P.solar, -0.88, 0.88, ROOF_TOP + 0.22, ROOF_TOP + 0.26, z0, z0 + 2.0))
  }

  /* -- cabin shell inside: floor and front lining (always drawn) ---------- */
  const inX = cabHalf - WT
  S.push(span(P.floor, -inX, inX, DECK_Y + 0.04, DECK_Y + 0.07, cab0 + WT, cab1))
  S.push(span(P.partition, -inX, inX, DECK_Y, CABIN_TOP, cab1 - 0.06, cab1))

  /* -- wheelhouse block --------------------------------------------------- */
  const whF = WH_FRONT
  const whHalf = cabHalf - 0.1
  // Blue forward block, deck to cabin roof, and the raised wheelhouse over it.
  S.push(span(P.blue, -cabHalf, cabHalf, DECK_Y, CABIN_TOP, cab1, whF))
  S.push(span(P.blue, -whHalf, whHalf, CABIN_TOP, WH_TOP, cab1 - 0.2, whF))
  // Forward-raked windscreen: its foot on the block, its head under the visor.
  const footY = 2.75
  const headY = WH_TOP - 0.1
  const lean = 0.45
  const screenLen = Math.hypot(lean, headY - footY)
  const rake = Math.atan2(lean, headY - footY)
  S.push(span(P.frame, -whHalf + 0.1, whHalf - 0.1, footY + 0.05, headY, whF, whF + 0.02))
  G.push(box(whHalf * 2 - 0.2, screenLen, 0.04, P.glass, 0, (footY + headY) / 2, whF + lean / 2, rake, 0, 0))
  S.push(span(P.cabin, -cabHalf, cabHalf, footY - 0.14, footY, whF, whF + 0.06))
  for (const side of [-1, 1]) {
    // Blue cheeks closing the rake each side.
    const x0 = side * (whHalf - 0.1)
    const x1 = side * whHalf
    const cheek: [number, number][] = [[whF, footY - 0.02], [whF, WH_TOP], [whF + lean + 0.05, WH_TOP]]
    const tris: P3[][] = [cheek.map(([z, y]) => [x0, y, z] as P3), cheek.map(([z, y]) => [x1, y, z] as P3)]
    for (let i = 0; i < 3; i += 1) {
      const [za, ya] = cheek[i]
      const [zb, yb] = cheek[(i + 1) % 3]
      tris.push([[x0, ya, za], [x1, ya, za], [x1, yb, zb]], [[x0, ya, za], [x1, yb, zb], [x0, yb, zb]])
    }
    S.push(convex(P.blue, tris))
    // Wheelhouse side windows: dark behind, glass over.
    const xs = side * whHalf
    S.push(span(P.frame, xs, xs + side * 0.01, 3.85, 4.3, cab1 + 0.5, whF - 0.12))
    G.push(span(P.glass, xs + side * 0.01, xs + side * 0.03, 3.85, 4.3, cab1 + 0.5, whF - 0.12))
    // White-framed side door on the blue block, with a small window.
    const xd = side * cabHalf
    S.push(span(P.cabin, xd, xd + side * 0.02, DECK_Y + 0.05, DECK_Y + 2.05, cab1 + 0.45, cab1 + 1.3))
    S.push(span(P.blue, xd + side * 0.02, xd + side * 0.03, DECK_Y + 0.12, DECK_Y + 1.98, cab1 + 0.52, cab1 + 1.23))
    S.push(span(P.frame, xd + side * 0.03, xd + side * 0.035, DECK_Y + 1.3, DECK_Y + 1.8, cab1 + 0.62, cab1 + 1.13))
    G.push(span(P.glass, xd + side * 0.035, xd + side * 0.05, DECK_Y + 1.3, DECK_Y + 1.8, cab1 + 0.62, cab1 + 1.13))
  }
  // Roof: blue fascia, white top, overhanging the bow deck.
  S.push(span(P.blue, -whHalf - 0.12, whHalf + 0.12, WH_TOP, WH_TOP + 0.15, cab1 - 0.3, whF + lean + 0.3))
  S.push(span(P.cabin, -whHalf - 0.04, whHalf + 0.04, WH_TOP + 0.15, WH_TOP + 0.2, cab1 - 0.22, whF + lean + 0.22))
  // Mast, radar and lights. Facing the bow (+z) with y up the left hand points
  // to +x: port (red) is +x, starboard (green) -x.
  const roofY = WH_TOP + 0.2
  const mastZ = cab1 + 0.7
  S.push(tube(0.04, 1.3, P.cabin, 0, roofY + 0.65, mastZ, 0, 0, 0, 5))
  S.push(span(P.cabin, -0.45, 0.45, roofY + 0.98, roofY + 1.02, mastZ - 0.02, mastZ + 0.02))
  S.push(tube(0.22, 0.12, P.roofKit, 0.9, roofY + 0.06, mastZ + 0.6, 0, 0, 0, 8))
  E.push(litBox(0.18, 0.18, 0.18, FERRY_LIGHTS.masthead, 0, roofY + 1.38, mastZ))
  E.push(litBox(0.16, 0.16, 0.16, FERRY_LIGHTS.port, 0.45, roofY + 1.1, mastZ))
  E.push(litBox(0.16, 0.16, 0.16, FERRY_LIGHTS.starboard, -0.45, roofY + 1.1, mastZ))
  E.push(litBox(0.16, 0.14, 0.1, FERRY_LIGHTS.stern, 0, DECK_Y + 1.12, -L + 0.2))

  /* -- open decks: railings, lifebuoys, bollards -------------------------- */
  const RAIL_H = 1.0
  const railRun = (ax: number, az: number, bx: number, bz: number) => {
    S.push(rail(P.rail, ax, az, bx, bz, DECK_Y + RAIL_H, 0.05))
    S.push(rail(P.rail, ax, az, bx, bz, DECK_Y + 0.5, 0.03))
    const len = Math.hypot(bx - ax, bz - az)
    const n = Math.max(1, Math.ceil(len / 1.2))
    for (let k = 0; k <= n; k += 1) {
      const f = k / n
      S.push(tube(0.025, RAIL_H, P.rail, ax + (bx - ax) * f, DECK_Y + RAIL_H / 2, az + (bz - az) * f, 0, 0, 0, 4))
    }
  }
  const rx = B - 0.12
  const noseX = B - 1.4
  const noseZ = L - 0.95
  for (const side of [-1, 1]) {
    // Bow deck: along the side from the wheelhouse, then in toward the nose.
    railRun(side * rx, whF - 0.3, side * rx, L - 2.6)
    railRun(side * rx, L - 2.6, side * noseX, noseZ)
    // Aft deck.
    railRun(side * rx, -L + 0.2, side * rx, cab0 - 0.1)
    S.push(lifebuoy(side * (rx + 0.06), DECK_Y + 0.72, whF + 0.5, Math.PI / 2))
    S.push(lifebuoy(side * (rx + 0.06), DECK_Y + 0.72, L - 3.2, Math.PI / 2))
    S.push(lifebuoy(side * (rx + 0.06), DECK_Y + 0.72, -L + 0.9, Math.PI / 2))
    // Bollards fore and aft for the mooring lines.
    S.push(tube(0.12, 0.35, P.fender, side * (B - 0.7), DECK_Y + 0.2, L - 2.9, 0, 0, 0, 6))
    S.push(tube(0.12, 0.35, P.fender, side * (B - 0.7), DECK_Y + 0.2, -L + 0.6, 0, 0, 0, 6))
  }
  railRun(-noseX, noseZ, noseX, noseZ)
  railRun(-rx, -L + 0.2, rx, -L + 0.2)

  /* -- interior detail: drawn only near the boat (`interiorFrom`) --------- */
  // EVERYTHING from here to the end of `S` is the cabin's furniture, so the
  // fleet can stop drawing it (a draw range, same draw call) when no camera is
  // near enough to see it through the tinted glass.
  const interiorFrom = S.length
  S.push(span(P.vent, -0.22, 0.22, CABIN_TOP - 0.05, CABIN_TOP, cab0 + 0.5, cab1 - 0.5))
  // LED strips: a white housing (lit by the sun by day) with the lamp under it.
  for (const x of [-0.8, 0.8, -(inX - 0.3), inX - 0.3]) {
    S.push(span(P.partition, x - 0.09, x + 0.09, CABIN_TOP - 0.035, CABIN_TOP, cab0 + 0.4, cab1 - 0.4))
    E.push(litBox(0.07, 0.012, cab1 - cab0 - 0.9, FERRY_LIGHTS.led, x, CABIN_TOP - 0.04, (cab0 + cab1) / 2))
  }
  // Turquoise moulded benches, facing forward either side of the aisle.
  const outer = inX - 0.05
  const benchW = outer - AISLE
  for (let z = cab0 + 0.9; z <= d0 - 0.55; z += 0.92) {
    for (const side of [-1, 1]) {
      const xc = side * (AISLE + benchW / 2)
      S.push(box(benchW - 0.1, 0.4, 0.34, P.partition, xc, DECK_Y + 0.27, z))
      S.push(box(benchW, 0.1, 0.48, P.seat, xc, DECK_Y + 0.5, z))
      S.push(box(benchW, 0.56, 0.08, P.seatBack, xc, DECK_Y + 0.82, z - 0.26, -0.14, 0, 0))
      S.push(box(0.06, 0.74, 0.56, P.partition, side * (AISLE - 0.03), DECK_Y + 0.44, z - 0.02))
    }
  }
  // Grab rails along the ceiling, poles down to the floor, turquoise handles.
  const railY = CABIN_TOP - 0.3
  for (const side of [-1, 1]) {
    const x = side * AISLE
    S.push(rail(P.steel, x, cab0 + 0.4, x, cab1 - 0.4, railY, 0.035))
    for (let k = 0; k < 4; k += 1) {
      const z = cab0 + 1.25 + k * 1.84
      S.push(tube(0.022, railY - DECK_Y, P.steel, x, (DECK_Y + railY) / 2, z, 0, 0, 0, 6))
    }
    for (let z = cab0 + 0.6; z <= cab1 - 0.5; z += 0.44) {
      S.push(box(0.03, 0.2, 0.1, P.handle, x, railY - 0.13, z))
    }
    // White partition at the door vestibule.
    S.push(span(P.partition, side * inX, side * 1.45, DECK_Y, DECK_Y + 1.25, d0 - 0.36, d0 - 0.3))
  }
  // The passenger screen on the front wall.
  S.push(span(P.screen, -0.4, 0.4, 2.95, 3.35, cab1 - 0.1, cab1 - 0.06))

  return { structure: S, glass: G, glow: E, interiorFrom }
}

/** The three merged ferry geometries, local frame, ready to draw or instance. */
export function ferryGeometries(): { structure: BufferGeometry; glass: BufferGeometry; glow: BufferGeometry } {
  const parts = ferryParts()
  return { structure: merge(parts.structure), glass: merge(parts.glass), glow: merge(parts.glow) }
}

/** One ferry's cost: draw calls (per instanced set) and triangles per group. */
export function ferryBudget(): { drawCalls: number; structure: number; glass: number; glow: number; triangles: number } {
  const g = ferryGeometries()
  const count = (geometry: BufferGeometry) => geometry.getAttribute('position').count / 3
  const out = { structure: count(g.structure), glass: count(g.glass), glow: count(g.glow) }
  for (const geometry of Object.values(g)) geometry.dispose()
  return { drawCalls: FERRY_DRAW_CALLS, ...out, triangles: out.structure + out.glass + out.glow }
}
