/**
 * The luxury motor yacht's geometry: a 22 m, three-deck boat built from
 * primitives and lofted hull strips, merged into TWO vertex-coloured meshes.
 *
 *   body   glossy white hull, navy boot stripe, dark bottom, teak aft deck and
 *          flybridge sole, white superstructure, chrome rails, radar arch and
 *          dome, the dark raked windscreens, fenders and mooring lines.
 *   glass  the tinted window bands (saloon, hull cabin slits) and two warm deck
 *          strips. One material whose emissive rises with `night`, so by day
 *          they are dark tinted glass and after dark they are lit from inside.
 *
 * Local axes are the fleet's: +z bow, +x port, y = 0 the waterline.
 */

import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three'
import { blob, box, merge, surface, taper, triangleCount, tube, type Part } from '../boats/boatModel'
import { YACHT, YACHT_CENTRE, YACHT_BERTH, YACHT_WATERLINE_Y } from './yachtSite'
import { JETTY_BOLLARDS, toJettyFrame } from '../jetty/jettySite'

const PAINT = {
  hull: '#f5f7f9',
  boot: '#0f2b63',
  bottom: '#172033',
  deck: '#eceff2',
  teak: '#a8703f',
  teakDark: '#8a5a32',
  white: '#f7f8fa',
  chrome: '#d6dde4',
  glassDark: '#16202b',
  arch: '#eef1f4',
  radar: '#2a2f36',
  fender: '#fbfbfb',
  line: '#e8e1cf',
  glass: '#1d2a38',
  strip: '#f2dfb8',
} as const

const HALF = YACHT.length / 2

/* ----------------------------------------------------------- the hull --- */

/** Half-beam at the sheer, u = z / HALF in [-1 stern, 1 bow]. */
export function halfBeam(u: number): number {
  const max = YACHT.beam / 2
  if (u <= -0.2) return max - 0.25 * ((-0.2 - u) / 0.8) ** 2
  const k = Math.min(1, (u + 0.2) / 1.2)
  return max * Math.max(0, 1 - k ** 2.4) ** 0.6
}

/** Sheer (main deck edge) height above the waterline. */
export function sheerAt(u: number): number {
  return 1.55 + 0.8 * Math.max(0, (u + 0.1) / 1.1) ** 2
}

/** Keel height (negative: below the waterline). */
export function keelAt(u: number): number {
  const deep = -YACHT.draught
  if (u > 0.4) return deep + 1.65 * ((u - 0.4) / 0.6) ** 1.6
  if (u < -0.6) return deep + 0.45 * ((-0.6 - u) / 0.4)
  return deep
}

const CHINE_Y = 0.1

/** Half-width of the hull at height y on station u. */
export function halfWidthAt(u: number, y: number): number {
  const beam = halfBeam(u)
  const sheer = sheerAt(u)
  const keel = keelAt(u)
  const chineY = Math.max(CHINE_Y, keel + 0.05)
  const chine = beam * 0.9
  if (y >= chineY) return chine + (beam - chine) * Math.min(1, (y - chineY) / Math.max(0.01, sheer - chineY))
  const k = Math.max(0, Math.min(1, (y - keel) / (chineY - keel)))
  return chine * k ** 0.7
}

const STATIONS = 19

function band(
  side: 1 | -1,
  color: string,
  yLow: (u: number) => number,
  yHigh: (u: number) => number,
  samples: number,
): Part {
  const rings: [number, number, number][][] = []
  for (let i = 0; i < STATIONS; i++) {
    const u = -1 + (2 * i) / (STATIONS - 1)
    const z = u * HALF
    const lo = yLow(u)
    const hi = Math.max(lo, yHigh(u))
    const ring: [number, number, number][] = []
    for (let j = 0; j < samples; j++) {
      // Top to bottom: with rings running stern to bow this winds outward for
      // starboard as drawn and needs the flip on port (see `surface`).
      const y = hi + ((lo - hi) * j) / (samples - 1)
      ring.push([side * halfWidthAt(u, y), y, z])
    }
    rings.push(ring)
  }
  return surface(rings, color, side > 0)
}

function hullParts(): Part[] {
  const parts: Part[] = []
  const bootTop = 0.42
  for (const side of [1, -1] as const) {
    parts.push(band(side, PAINT.bottom, keelAt, () => 0, 5))
    parts.push(band(side, PAINT.boot, (u) => Math.max(0, keelAt(u)), () => bootTop, 2))
    parts.push(band(side, PAINT.hull, (u) => Math.max(bootTop, keelAt(u)), sheerAt, 4))
  }
  // Main deck: port sheer to starboard sheer, normal up.
  const deck: [number, number, number][][] = []
  for (let i = 0; i < STATIONS; i++) {
    const u = -1 + (2 * i) / (STATIONS - 1)
    const b = halfBeam(u)
    const y = sheerAt(u)
    deck.push([
      [b, y, u * HALF],
      [-b, y, u * HALF],
    ])
  }
  parts.push(surface(deck, PAINT.deck))
  // Transom, with the boot stripe carried round it, and the swim platform.
  const tb = halfBeam(-1)
  const keelAft = keelAt(-1)
  parts.push(box(tb * 2 - 0.1, 1.55 - 0.42, 0.12, PAINT.hull, 0, (1.55 + 0.42) / 2, -HALF + 0.05))
  parts.push(box(tb * 2 - 0.2, 0.42, 0.12, PAINT.boot, 0, 0.21, -HALF + 0.05))
  parts.push(box(tb * 1.4, -keelAft, 0.12, PAINT.bottom, 0, keelAft / 2, -HALF + 0.05))
  parts.push(box(tb * 2 - 0.3, 0.14, 1.1, PAINT.teak, 0, 0.34, -HALF - 0.5))
  // Rub rail: chrome along each sheer.
  for (const side of [1, -1] as const) {
    for (let i = 0; i < STATIONS - 1; i++) {
      const u0 = -1 + (2 * i) / (STATIONS - 1)
      const u1 = -1 + (2 * (i + 1)) / (STATIONS - 1)
      parts.push(
        rod(
          [side * (halfBeam(u0) + 0.02), sheerAt(u0) - 0.06, u0 * HALF],
          [side * (halfBeam(u1) + 0.02), sheerAt(u1) - 0.06, u1 * HALF],
          0.045,
          PAINT.chrome,
          4,
        ),
      )
    }
  }
  return parts
}

/* ------------------------------------------------------------ helpers --- */

type V3 = readonly [number, number, number]

const UP = new Vector3(0, 1, 0)

/** A cylinder from a to b. */
function rod(a: V3, b: V3, radius: number, color: string, segments = 6): Part {
  const from = new Vector3(...a)
  const dir = new Vector3(...b).sub(from)
  const length = Math.max(1e-4, dir.length())
  const geometry = new CylinderGeometry(radius, radius, length, segments, 1)
  const q = new Quaternion().setFromUnitVectors(UP, dir.normalize())
  const m = new Matrix4().compose(
    from.clone().addScaledVector(dir, length / 2),
    q,
    new Vector3(1, 1, 1),
  )
  geometry.applyMatrix4(m)
  return { geometry, color: new Color(color) }
}

/** A run of rail: rods between consecutive points plus stanchions down to `base`. */
function rail(points: readonly V3[], base: (p: V3) => number, color: string, every = 2): Part[] {
  const parts: Part[] = []
  for (let i = 0; i < points.length - 1; i++) parts.push(rod(points[i], points[i + 1], 0.03, color, 5))
  for (let i = 0; i < points.length; i += every) {
    const p = points[i]
    parts.push(rod([p[0], base(p), p[2]], p, 0.022, color, 4))
  }
  return parts
}

/* ---------------------------------------------------- the superstructure --- */

const MAIN_DECK = 1.6
const SALOON_TOP = 3.55
const UPPER_DECK = SALOON_TOP + 0.14
const HARDTOP_Y = 5.62

function superstructureParts(): Part[] {
  const parts: Part[] = []
  // Teak aft cockpit, a touch above the aft sheer.
  parts.push(box(halfBeam(-0.9) * 2 - 0.45, 0.1, 5.4, PAINT.teak, 0, MAIN_DECK, -HALF + 2.85))
  // Cockpit bulwark caps and the aft settee.
  parts.push(box(3.2, 0.45, 0.7, PAINT.white, 0, MAIN_DECK + 0.27, -HALF + 1.4))
  parts.push(box(3.0, 0.12, 0.6, PAINT.teakDark, 0, MAIN_DECK + 0.55, -HALF + 1.4))

  // Main saloon: a raked block, slightly narrower at the roof.
  const saloonLen = 10.5
  const saloonZ = -0.6
  parts.push(
    taper(4.3, SALOON_TOP - MAIN_DECK, saloonLen, 0.92, PAINT.white, 0, (MAIN_DECK + SALOON_TOP) / 2, saloonZ),
  )
  // Low coach roof over the forward cabins, and the raked windscreen.
  parts.push(taper(3.4, 0.55, 4.2, 0.7, PAINT.white, 0, sheerAt(0.6) + 0.2, 6.6))
  const wsLen = Math.hypot(1.4, 1.25)
  parts.push(box(4.0, wsLen, 0.08, PAINT.glassDark, 0, 2.925, 4.75, -Math.atan2(1.4, 1.25)))

  // Upper deck: one slab from the windscreen back over the cockpit (overhang).
  const upperZ0 = -HALF + 1.4
  const upperZ1 = 4.3
  parts.push(box(4.6, 0.14, upperZ1 - upperZ0, PAINT.white, 0, SALOON_TOP + 0.07, (upperZ0 + upperZ1) / 2))
  // Teak flybridge sole aft, where the loungers are.
  parts.push(box(4.1, 0.03, 5.2, PAINT.teak, 0, UPPER_DECK + 0.015, upperZ0 + 2.8))
  // Sun pads and a dining table on the flybridge.
  parts.push(box(3.2, 0.22, 1.6, PAINT.white, 0, UPPER_DECK + 0.14, upperZ0 + 1.2))
  parts.push(box(1.0, 0.06, 1.6, PAINT.teakDark, 0, UPPER_DECK + 0.7, upperZ0 + 3.6))
  parts.push(tube(0.06, 0.7, PAINT.chrome, 0, UPPER_DECK + 0.35, upperZ0 + 3.6))
  // Overhang posts at the cockpit's aft corners.
  for (const x of [-2.05, 2.05]) parts.push(tube(0.06, SALOON_TOP - MAIN_DECK, PAINT.chrome, x, (MAIN_DECK + SALOON_TOP) / 2, upperZ0 + 0.3))

  // Helm console and its low windscreen.
  parts.push(taper(1.9, 0.95, 1.5, 0.75, PAINT.white, 0, UPPER_DECK + 0.47, 1.4))
  parts.push(box(3.9, 0.42, 0.06, PAINT.glassDark, 0, UPPER_DECK + 0.32, 2.95, -0.55))
  parts.push(box(1.5, 0.05, 0.6, PAINT.glassDark, 0, UPPER_DECK + 0.97, 1.3, -0.35))

  // Radar arch: two raked legs, a crossbar, and the hardtop on it.
  const legFoot = -2.6
  const legHead = -1.5
  for (const x of [-1, 1]) {
    parts.push(rod([x * 2.0, UPPER_DECK, legFoot], [x * 1.65, HARDTOP_Y, legHead], 0.11, PAINT.arch, 6))
    parts.push(rod([x * 1.75, UPPER_DECK, 2.2], [x * 1.65, HARDTOP_Y, 1.6], 0.035, PAINT.chrome, 5))
  }
  parts.push(rod([-1.65, HARDTOP_Y - 0.05, legHead], [1.65, HARDTOP_Y - 0.05, legHead], 0.1, PAINT.arch, 6))
  parts.push(box(3.8, 0.12, 4.0, PAINT.white, 0, HARDTOP_Y + 0.06, 0))
  // Radar dome, open-array scanner and two whips.
  parts.push(blob(0.42, PAINT.white, 0, HARDTOP_Y + 0.36, -0.9, 1, 0.55, 1, 10, 6))
  parts.push(box(1.9, 0.08, 0.16, PAINT.radar, 0, HARDTOP_Y + 0.72, 0.4))
  parts.push(tube(0.05, 0.5, PAINT.radar, 0, HARDTOP_Y + 0.4, 0.4))
  for (const x of [-1.3, 1.3]) parts.push(tube(0.02, 1.2, PAINT.chrome, x, HARDTOP_Y + 0.66, -1.4))

  /* --- chrome rails ------------------------------------------------- */
  // Bow pulpit and side rails along the foredeck, sheer + 0.75.
  for (const side of [1, -1] as const) {
    const pts: V3[] = []
    for (let i = 0; i <= 8; i++) {
      const u = 0.42 + (0.5 * i) / 8
      pts.push([side * Math.max(0.12, halfBeam(u) - 0.18), sheerAt(u) + 0.75, u * HALF])
    }
    parts.push(...rail(pts, (p) => sheerAt(p[2] / HALF), PAINT.chrome, 2))
    // Flybridge side rail, aft of the helm.
    const fly: V3[] = []
    for (let i = 0; i <= 6; i++) fly.push([side * 2.2, UPPER_DECK + 0.85, upperZ0 + 0.2 + (7.6 * i) / 6])
    parts.push(...rail(fly, () => UPPER_DECK, PAINT.chrome, 2))
  }
  parts.push(rod([-2.2, UPPER_DECK + 0.85, upperZ0 + 0.2], [2.2, UPPER_DECK + 0.85, upperZ0 + 0.2], 0.03, PAINT.chrome, 5))
  // Bow tip joins the two sides; anchor at the stem.
  const tip = 0.92
  parts.push(box(0.35, 0.25, 0.5, PAINT.radar, 0, sheerAt(tip) - 0.2, tip * HALF + 0.3))

  /* --- fenders and mooring lines on the quay (starboard, -x) side -------- */
  for (const z of [-6, -1, 4]) {
    const u = z / HALF
    parts.push(tube(0.17, 0.75, PAINT.fender, -(halfWidthAt(u, 0.9) + 0.2), 0.9, z, 0, 0, 0, 8))
  }
  for (const line of mooringLines()) parts.push(rod(line[0], line[1], 0.025, PAINT.line, 4))
  return parts
}

/**
 * Bow and stern lines from the yacht's quay-side cleats to the head's nearest
 * bollards, in LOCAL coordinates. The bollards are the jetty's own published
 * positions, converted into the hull's frame, so the lines end on them.
 */
export function mooringLines(): [V3, V3][] {
  const [sc, tc] = toJettyFrame(YACHT_CENTRE[0], YACHT_CENTRE[1])
  const sideSign = YACHT_BERTH.waterSide[1] < 0 ? 1 : -1
  const local = (x: number, y: number, z: number): V3 => {
    const [s, t] = toJettyFrame(x, z)
    // Local +z is +s along the head; local +x (port) is the water side, +t here.
    return [(t - tc) * sideSign, y - YACHT_WATERLINE_Y, s - sc]
  }
  const head = JETTY_BOLLARDS.filter((b) => b.y === 0)
  if (head.length < 2) return []
  const sorted = [...head].sort((a, b) => toJettyFrame(a.x, a.z)[0] - toJettyFrame(b.x, b.z)[0])
  const aft = local(sorted[0].x, sorted[0].y + 0.5, sorted[0].z)
  const fore = local(sorted[sorted.length - 1].x, sorted[sorted.length - 1].y + 0.5, sorted[sorted.length - 1].z)
  const sternCleat: V3 = [-(halfBeam(-0.8) - 0.25), sheerAt(-0.8) + 0.35, -0.8 * HALF]
  const bowCleat: V3 = [-(halfBeam(0.72) - 0.2), sheerAt(0.72) + 0.35, 0.72 * HALF]
  return [
    [sternCleat, aft],
    [bowCleat, fore],
  ]
}

/* --------------------------------------------------------- the glass --- */

function glassParts(): Part[] {
  const parts: Part[] = []
  // Saloon window band, both sides, proud of the raked walls.
  const saloonY = 2.72
  const wall = 4.3 * (1 - 0.08 * ((saloonY - MAIN_DECK) / (SALOON_TOP - MAIN_DECK)))
  parts.push(box(wall + 0.06, 0.78, 8.6, PAINT.glass, 0, saloonY, -0.9))
  // Aft saloon doors into the cockpit.
  parts.push(box(3.0, 1.45, 0.06, PAINT.glass, 0, MAIN_DECK + 0.85, -0.6 - 10.5 * 0.96 / 2 - 0.02))
  // Hull cabin slits: three long windows a side.
  for (const side of [1, -1] as const) {
    for (const z of [-3.6, -1.2, 1.2]) {
      const u = z / HALF
      const x = side * (halfWidthAt(u, 1.0) + 0.012)
      parts.push(box(0.04, 0.26, 1.7, PAINT.glass, x, 1.0, z))
    }
  }
  // Warm deck strips: the cockpit ceiling under the overhang, and the transom step.
  parts.push(box(3.6, 0.02, 4.6, PAINT.strip, 0, SALOON_TOP - 0.01, -HALF + 3.2))
  parts.push(box(halfBeam(-1) * 2 - 0.6, 0.05, 0.03, PAINT.strip, 0, 1.05, -HALF - 0.02))
  return parts
}

/* --------------------------------------------------------- the build --- */

export type YachtGeometry = { body: BufferGeometry; glass: BufferGeometry }

export function buildYachtGeometry(): YachtGeometry {
  return {
    body: merge([...hullParts(), ...superstructureParts()]),
    glass: merge(glassParts()),
  }
}

/** Measured, for the test and the report. */
export function yachtBudget(): { drawCalls: number; triangles: number; minY: number; maxY: number } {
  const built = buildYachtGeometry()
  let minY = Infinity
  let maxY = -Infinity
  for (const g of [built.body, built.glass]) {
    const p = g.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      minY = Math.min(minY, p.getY(i))
      maxY = Math.max(maxY, p.getY(i))
    }
  }
  const triangles = triangleCount(built.body) + triangleCount(built.glass)
  built.body.dispose()
  built.glass.dispose()
  return { drawCalls: 2, triangles, minY, maxY }
}
