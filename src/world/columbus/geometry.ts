/**
 * The Columbus ride's meshes, built once as merged, vertex-coloured geometry.
 * Six pieces, one draw call each (`site.COLUMBUS_DRAW_CALLS`):
 *
 *   frame       the two A-frame towers, the axle, the loading platform with
 *               its stair, exit ramp and railings, the fence round the swing,
 *               the queue posts (static, the ride's own frame)
 *   frameBulbs  festoon bulbs up every A-frame leg, along the top ties and
 *               the platform's gate rail (static)
 *   boat        the pirate ship: planked hull with a raised bow and stern and
 *               a carved figurehead, tiered floor, ten rows of benches, the
 *               mast with its furled sail and flag, and the two swing arms
 *               with their hubs (moves as one, about the axle)
 *   boatBulbs   bulbs along both gunwales, up the mast, on the stern lantern
 *   lapBar      one row's lap bar, about its hinge (instanced, ten)
 *   gate        one boarding gate leaf, about its hinge (instanced, four)
 *
 * Bulbs carry an `aChase` attribute (0..1 along their string) for the chase
 * that runs along them as the boat swings (`materials.ts`).
 *
 * FRAMES. `frame`, `frameBulbs` and `gate`: the ride's local frame, x = u,
 * z = v, y up from the ground (the group is turned by site.MODEL_YAW). `boat`
 * and `boatBulbs`: x = bu, z = bv, y = by - ARM (the boat group sits on the
 * axle and is turned by the swing angle about z). `lapBar`: its hinge at the
 * origin, the bar toward +x (outboard) and up.
 */

import { BufferAttribute, BufferGeometry, Color } from 'three'

import {
  ARM,
  AXLE_HALF,
  AXLE_R,
  AXLE_Y,
  BACK_OUT,
  BACK_UP,
  BEAM_HALF,
  BOARD_GATES_U,
  BOARD_GATE_W,
  DECK_Y,
  FENCE,
  FOOTINGS,
  GANGWAY_HALF,
  GATE_RAIL_V,
  HUB_V,
  HULL_HALF,
  LEG_W,
  PAN_UP,
  PLATFORM,
  QUEUE,
  RAIL_H,
  RAMP,
  ROWS_PER_SIDE,
  ROW_BU,
  SEATS_PER_ROW,
  SEAT_BV,
  SEAT_WIDTH,
  SKIN,
  STAIR,
  STRUT_FOOT_BU,
  STRUT_FOOT_BY,
  STRUT_W,
  TOWER_TOP_V,
  floorAtLocal,
  hullHalfWidthAt,
  keelAt,
  legAt,
  rowFloor,
  sectionHalfWidth,
  sheerAt,
} from './site'

/* ------------------------------------------------------------- palette --- */

const PLANK_A = '#7b4a24'
const PLANK_B = '#93602f'
const KEEL = '#3a2313'
const GOLD = '#e2ad3c'
const RED_BAND = '#a3261d'
const INNER = '#5d3b20'
const FLOOR = '#a2733f'
const BENCH = '#c0352b'
const MAST = '#5b3a1e'
const SAIL = '#efe3c2'
const FLAG = '#151515'
const BONE = '#f2efe6'
const STEEL_RED = '#b32a20'
const YELLOW = '#f2c230'
const STEEL = '#8f969c'
const CONCRETE = '#9a948a'
const DECK_TOP = '#86694b'
const DECK_DARK = '#6e553c'
const SKIRT = '#4e3f31'
const FENCE_POST = '#f4f0e6'
const FENCE_RAIL = '#c8302a'
const PAD = '#1d1d1d'

const BULB_COLOURS = ['#ffe6a0', '#ff4a32', '#ffd23a', '#47ff6a', '#4a8cff', '#ff7ad9']

/* ------------------------------------------------------------- builder --- */

type V3 = readonly [number, number, number]

class Builder {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly col: number[] = []
  readonly chase: number[] = []
  private readonly c = new Color()

  private push(p: V3, n: V3, chase: number): void {
    this.pos.push(p[0], p[1], p[2])
    this.nor.push(n[0], n[1], n[2])
    this.col.push(this.c.r, this.c.g, this.c.b)
    this.chase.push(chase)
  }

  /** A triangle; with `out`, flipped if needed so its normal points away from `out`'s opposite (toward out). */
  tri(a: V3, b: V3, c: V3, color: string, out: V3 | null = null, chase = 0): void {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vy = c[1] - a[1]
    const vz = c[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-9) return
    nx /= len
    ny /= len
    nz /= len
    this.c.set(color)
    if (out !== null && nx * out[0] + ny * out[1] + nz * out[2] < 0) {
      const n: V3 = [-nx, -ny, -nz]
      this.push(a, n, chase)
      this.push(c, n, chase)
      this.push(b, n, chase)
      return
    }
    const n: V3 = [nx, ny, nz]
    this.push(a, n, chase)
    this.push(b, n, chase)
    this.push(c, n, chase)
  }

  /** A quad a-b-c-d; `out` (a direction) picks which way it faces. */
  quad(a: V3, b: V3, c: V3, d: V3, color: string, out: V3 | null = null, chase = 0): void {
    this.tri(a, b, c, color, out, chase)
    this.tri(a, c, d, color, out, chase)
  }

  /** An axis-aligned box from min to max corner. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: string, bottom = false): void {
    const p = (x: number, y: number, z: number): V3 => [x, y, z]
    this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), color, [0, 0, 1])
    this.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), color, [0, 0, -1])
    this.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), color, [1, 0, 0])
    this.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), color, [-1, 0, 0])
    this.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), color, [0, 1, 0])
    if (bottom) this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), color, [0, -1, 0])
  }

  /** An n-sided tube of radius r from a to b (square by default), capped. */
  beam(a: V3, b: V3, r: number, color: string, sides = 4): void {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz)
    if (len < 1e-6) return
    const t: V3 = [dx / len, dy / len, dz / len]
    const ref: V3 = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    let p: V3 = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]]
    const pl = Math.hypot(p[0], p[1], p[2])
    p = [p[0] / pl, p[1] / pl, p[2] / pl]
    const q: V3 = [t[1] * p[2] - t[2] * p[1], t[2] * p[0] - t[0] * p[2], t[0] * p[1] - t[1] * p[0]]
    const ring = (o: V3): V3[] => {
      const out: V3[] = []
      for (let k = 0; k < sides; k += 1) {
        const th = ((k + 0.5) / sides) * Math.PI * 2
        const cs = Math.cos(th) * r
        const sn = Math.sin(th) * r
        out.push([o[0] + p[0] * cs + q[0] * sn, o[1] + p[1] * cs + q[1] * sn, o[2] + p[2] * cs + q[2] * sn])
      }
      return out
    }
    const ra = ring(a)
    const rb = ring(b)
    for (let k = 0; k < sides; k += 1) {
      const k1 = (k + 1) % sides
      const mid: V3 = [
        (ra[k][0] + ra[k1][0]) / 2 - a[0],
        (ra[k][1] + ra[k1][1]) / 2 - a[1],
        (ra[k][2] + ra[k1][2]) / 2 - a[2],
      ]
      this.quad(ra[k], ra[k1], rb[k1], rb[k], color, mid)
    }
    const back: V3 = [-t[0], -t[1], -t[2]]
    for (let k = 1; k + 1 < sides; k += 1) {
      this.tri(ra[0], ra[k], ra[k + 1], color, back)
      this.tri(rb[0], rb[k], rb[k + 1], color, t)
    }
  }

  /** A festoon bulb: an octahedron of radius r at p. */
  bulb(p: V3, r: number, color: string, chase: number): void {
    const [x, y, z] = p
    const top: V3 = [x, y + r * 1.25, z]
    const bot: V3 = [x, y - r * 1.25, z]
    const ring: V3[] = [
      [x + r, y, z],
      [x, y, z + r],
      [x - r, y, z],
      [x, y, z - r],
    ]
    for (let k = 0; k < 4; k += 1) {
      const a = ring[k]
      const b = ring[(k + 1) % 4]
      const out: V3 = [(a[0] + b[0]) / 2 - x, 0.6 * r, (a[2] + b[2]) / 2 - z]
      this.tri(a, b, top, color, out, chase)
      this.tri(a, b, bot, color, [out[0], -out[1], out[2]], chase)
    }
  }

  geometry(withChase = false): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3))
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3))
    if (withChase) g.setAttribute('aChase', new BufferAttribute(new Float32Array(this.chase), 1))
    g.computeBoundingBox()
    g.computeBoundingSphere()
    return g
  }
}

/** Bulbs along a polyline, every `step` metres, chase running 0..1 along it (offset by `phase`). */
function bulbString(b: Builder, pts: readonly V3[], step: number, r: number, phase = 0, colourShift = 0): number {
  let total = 0
  for (let i = 0; i + 1 < pts.length; i += 1) total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1], pts[i + 1][2] - pts[i][2])
  let placed = 0
  let along = 0
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i]
    const c = pts[i + 1]
    const len = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2])
    let s = i === 0 ? 0 : step - (along % step)
    if (s > len) {
      along += len
      continue
    }
    for (; s <= len + 1e-6; s += step) {
      const k = s / len
      const p: V3 = [a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k, a[2] + (c[2] - a[2]) * k]
      const chase = (((along + s) / Math.max(total, 1e-6)) + phase) % 1
      b.bulb(p, r, BULB_COLOURS[(placed + colourShift) % BULB_COLOURS.length], chase)
      placed++
    }
    along += len
  }
  return placed
}

/* ------------------------------------------------------------ the boat --- */

/** Hull stations along the boat, closer together toward the ends. */
function stations(n: number): number[] {
  const out: number[] = []
  for (let j = 0; j <= n; j += 1) out.push(-HULL_HALF * Math.cos((j / n) * Math.PI))
  return out
}

const SECTION_STEPS = 9
/** Boat frame (bu, by, bv) to the boat mesh's own (x, y, z). */
const bp = (bu: number, by: number, bv: number): V3 => [bu, by - ARM, bv]

function bandColour(m: number): string {
  if (m === 0) return KEEL
  if (m === SECTION_STEPS - 1) return RED_BAND
  return m % 2 === 0 ? PLANK_A : PLANK_B
}

function buildHull(b: Builder): void {
  const st = stations(40)
  for (let j = 0; j + 1 < st.length; j += 1) {
    const u0 = st[j]
    const u1 = st[j + 1]
    for (const side of [1, -1]) {
      for (let m = 0; m < SECTION_STEPS; m += 1) {
        const s0 = m / SECTION_STEPS
        const s1 = (m + 1) / SECTION_STEPS
        const pt = (u: number, s: number, inset: number): V3 => {
          const k = keelAt(u)
          const y = k + (sheerAt(u) - k) * s
          const w = Math.max(0, sectionHalfWidth(u, s) - inset)
          return bp(u, y, side * w)
        }
        const mid = (u0 + u1) / 2
        const midY = (keelAt(mid) + sheerAt(mid)) / 2
        // Outer skin, facing out from the boat's centre line.
        const a = pt(u0, s0, 0)
        const c = pt(u1, s1, 0)
        const out: V3 = [0, (a[1] + c[1]) / 2 - (midY - ARM), side * 1.5]
        b.quad(a, pt(u1, s0, 0), c, pt(u0, s1, 0), bandColour(m), out)
        // Inner skin above the floor, facing in.
        if (s1 * (sheerAt(mid) - keelAt(mid)) + keelAt(mid) > -0.05) {
          b.quad(pt(u0, s0, SKIN), pt(u1, s0, SKIN), pt(u1, s1, SKIN), pt(u0, s1, SKIN), INNER, [-out[0], -out[1] * 0.2, -out[2]])
        }
      }
      // The gunwale's gold cap, between the skins.
      const top = (u: number, inset: number): V3 => bp(u, sheerAt(u), side * Math.max(0, sectionHalfWidth(u, 1) - inset))
      b.quad(top(u0, 0), top(u1, 0), top(u1, SKIN + 0.04), top(u0, SKIN + 0.04), GOLD, [0, 1, 0])
    }
    // The keel's flat bottom between the two sides.
    const kb = (u: number, side: number): V3 => bp(u, keelAt(u), side * sectionHalfWidth(u, 0))
    b.quad(kb(u0, 1), kb(u1, 1), kb(u1, -1), kb(u0, -1), KEEL, [0, -1, 0])
  }
  // A gold rub-rail along each side, just under the gunwale, standing proud of the planks.
  for (const side of [1, -1]) {
    for (let j = 3; j + 4 < st.length; j += 1) {
      const u0 = st[j]
      const u1 = st[j + 1]
      const y0 = sheerAt(u0) - 0.32
      const y1 = sheerAt(u1) - 0.32
      const w0 = hullHalfWidthAt(u0, y0) + 0.025
      const w1 = hullHalfWidthAt(u1, y1) + 0.025
      b.quad(bp(u0, y0 - 0.06, side * w0), bp(u1, y1 - 0.06, side * w1), bp(u1, y1 + 0.06, side * w1), bp(u0, y0 + 0.06, side * w0), GOLD, [0, 0, side])
    }
  }
}

/** The inner half-width the deck furniture may fill at height by, over a station range. */
function innerWidth(buA: number, buB: number, by: number): number {
  let w = Infinity
  for (let k = 0; k <= 4; k += 1) {
    const u = buA + ((buB - buA) * k) / 4
    w = Math.min(w, hullHalfWidthAt(u, by))
  }
  return Math.max(0.2, w - SKIN - 0.03)
}

/**
 * A block of flooring across the boat between stations x0 < x1, its sides
 * following the hull's own curve inside the skin (a square box as wide at the
 * bottom as at the top would stick out through the bilge).
 */
function floorBlock(b: Builder, x0: number, x1: number, bottom: number, top: number): void {
  const LEVELS = 3
  const w = (x: number, y: number): number => Math.max(0.05, hullHalfWidthAt(x, y) - SKIN - 0.03)
  for (let k = 0; k < LEVELS; k += 1) {
    const y0 = bottom + ((top - bottom) * k) / LEVELS
    const y1 = bottom + ((top - bottom) * (k + 1)) / LEVELS
    for (const side of [1, -1]) {
      b.quad(bp(x0, y0, side * w(x0, y0)), bp(x1, y0, side * w(x1, y0)), bp(x1, y1, side * w(x1, y1)), bp(x0, y1, side * w(x0, y1)), FLOOR, [0, 0, side])
    }
    for (const [x, out] of [[x0, -1], [x1, 1]]) {
      b.quad(bp(x, y0, w(x, y0)), bp(x, y0, -w(x, y0)), bp(x, y1, -w(x, y1)), bp(x, y1, w(x, y1)), FLOOR, [out, 0, 0])
    }
  }
  b.quad(bp(x0, top, w(x0, top)), bp(x1, top, w(x1, top)), bp(x1, top, -w(x1, top)), bp(x0, top, -w(x0, top)), FLOOR, [0, 1, 0])
}

function buildDecks(b: Builder): void {
  // The gangway floor between the halves.
  floorBlock(b, -GANGWAY_HALF, GANGWAY_HALF, -0.25, 0)
  for (const sign of [1, -1]) {
    for (let k = 0; k < ROWS_PER_SIDE; k += 1) {
      const r = ROW_BU[k]
      const inner = r - 0.5
      const outer = k + 1 < ROWS_PER_SIDE ? ROW_BU[k + 1] - 0.5 : r + 0.42
      const top = rowFloor(k)
      const [x0, x1] = sign > 0 ? [inner, outer] : [-outer, -inner]
      // Down to just over the keel's arc, so the tier never pokes out under the hull.
      const bottom = Math.min(top - 0.1, Math.max(top - 0.45, keelAt(outer) + 0.05))
      floorBlock(b, x0, x1, bottom, top)
      // The bench: pan, backrest, and armrests between the seats.
      const pan = top + PAN_UP
      const half = (SEATS_PER_ROW * SEAT_WIDTH) / 2
      const bw = Math.min(half, innerWidth(r - 0.2, r + BACK_OUT, pan) - 0.02)
      const pa = sign * (r - 0.2)
      const pb = sign * (r + 0.26)
      b.box(Math.min(pa, pb), pan - 0.1 - ARM, -bw, Math.max(pa, pb), pan - ARM, bw, BENCH)
      // The bench's front panel down to the floor.
      const fa = sign * (r - 0.2)
      b.box(Math.min(fa, fa + sign * 0.05), top - ARM, -bw, Math.max(fa, fa + sign * 0.05), pan - 0.1 - ARM, bw, RED_BAND)
      const ba = sign * (r + BACK_OUT - 0.04)
      const bb = sign * (r + BACK_OUT + 0.04)
      const backW = Math.min(half, innerWidth(r + BACK_OUT - 0.1, r + BACK_OUT + 0.1, pan + BACK_UP) - 0.02)
      b.box(Math.min(ba, bb), pan - ARM, -backW, Math.max(ba, bb), pan + BACK_UP - ARM, backW, BENCH)
      b.box(Math.min(ba, bb) - 0.01, pan + BACK_UP - ARM, -backW, Math.max(ba, bb) + 0.01, pan + BACK_UP + 0.05 - ARM, backW, GOLD)
      for (let c = 0; c <= SEATS_PER_ROW; c += 1) {
        const z = -half + c * SEAT_WIDTH
        if (Math.abs(z) > bw + 0.01) continue
        const za = Math.max(-bw, z - 0.035)
        const zb = Math.min(bw, z + 0.035)
        b.box(Math.min(pa, pb), pan - ARM, za, Math.max(pa, pb), pan + 0.22 - ARM, zb, GOLD)
      }
    }
    // The castle deck at the end, over the last row, with a rail round it.
    const c0 = ROW_BU[ROWS_PER_SIDE - 1] + 0.42
    const c1 = HULL_HALF - 0.75
    const cy = rowFloor(ROWS_PER_SIDE - 1) + 0.75
    const [x0, x1] = sign > 0 ? [c0, c1] : [-c1, -c0]
    floorBlock(b, x0, x1, cy - 0.35, cy)
  }
}

function buildRig(b: Builder): void {
  // The mast, its yard with the furled sail, the crow's nest, the flag.
  const mastTop = 6.2
  b.beam(bp(0, -0.2, 0), bp(0, mastTop, 0), 0.14, MAST, 8)
  b.beam(bp(0, 4.6, -1.9), bp(0, 4.6, 1.9), 0.07, MAST, 6)
  b.beam(bp(0.02, 4.4, -1.72), bp(0.02, 4.4, 1.72), 0.2, SAIL, 8)
  for (const z of [-1.2, -0.4, 0.4, 1.2]) b.beam(bp(0.02, 4.4, z - 0.04), bp(0.02, 4.4, z + 0.04), 0.215, '#b89a6a', 8)
  b.box(-0.45, 5.15 - ARM, -0.45, 0.45, 5.35 - ARM, 0.45, MAST)
  // The flag: black, a white cross of bones, both faces.
  const fy0 = mastTop - 0.85
  const fy1 = mastTop - 0.1
  const fx = 1.25
  for (const face of [0.01, -0.01]) {
    const n: V3 = [0, 0, face > 0 ? 1 : -1]
    b.quad([0.1, fy0 - ARM, face], [0.1 + fx, fy0 - ARM, face], [0.1 + fx, fy1 - ARM, face], [0.1, fy1 - ARM, face], FLAG, n)
    const bone = (ax: number, ay: number, bx: number, by: number) => {
      const dx = bx - ax
      const dy = by - ay
      const l = Math.hypot(dx, dy)
      const nx = (-dy / l) * 0.05
      const ny = (dx / l) * 0.05
      const z = face * 2
      b.quad([ax + nx, ay + ny - ARM, z], [bx + nx, by + ny - ARM, z], [bx - nx, by - ny - ARM, z], [ax - nx, ay - ny - ARM, z], BONE, n)
    }
    bone(0.35, fy0 + 0.15, 0.1 + fx - 0.25, fy1 - 0.15)
    bone(0.35, fy1 - 0.15, 0.1 + fx - 0.25, fy0 + 0.15)
    b.box(0.62, fy0 + 0.3 - ARM, face * 2 - 0.004, 0.88, fy0 + 0.55 - ARM, face * 2 + 0.004, BONE)
  }
  b.tri(bp(0, mastTop + 0.35, 0.01), bp(0.7, mastTop + 0.2, 0.01), bp(0, mastTop + 0.05, 0.01), GOLD, [0, 0, 1])
  b.tri(bp(0, mastTop + 0.35, -0.01), bp(0.7, mastTop + 0.2, -0.01), bp(0, mastTop + 0.05, -0.01), GOLD, [0, 0, -1])
  b.beam(bp(0, mastTop, 0), bp(0, mastTop + 0.4, 0), 0.05, GOLD, 6)

  // The figurehead at the bow: a carved, gilded figure leaning out from the stem, arms swept back.
  const stemTop = sheerAt(HULL_HALF)
  const fhBase: V3 = bp(HULL_HALF - 0.15, stemTop - 1.25, 0)
  const fhNeck: V3 = bp(HULL_HALF + 0.75, stemTop - 0.35, 0)
  b.beam(fhBase, fhNeck, 0.2, GOLD, 6)
  b.beam(bp(HULL_HALF + 0.75, stemTop - 0.35, 0), bp(HULL_HALF + 0.95, stemTop - 0.1, 0), 0.15, GOLD, 6)
  b.bulb(bp(HULL_HALF + 1.02, stemTop + 0.02, 0), 0.2, '#f0c050', 0)
  for (const z of [-1, 1]) {
    b.beam(bp(HULL_HALF + 0.55, stemTop - 0.5, z * 0.12), bp(HULL_HALF - 0.2, stemTop - 0.75, z * 0.75), 0.06, GOLD, 4)
    b.beam(bp(HULL_HALF - 0.2, stemTop - 0.75, z * 0.75), bp(HULL_HALF - 0.6, stemTop - 0.35, z * 0.95), 0.05, GOLD, 4)
  }
  // The stern: a carved scroll and a lantern post.
  b.beam(bp(-HULL_HALF + 0.1, stemTop - 0.9, 0), bp(-HULL_HALF - 0.45, stemTop - 0.1, 0), 0.16, GOLD, 6)
  b.beam(bp(-HULL_HALF - 0.45, stemTop - 0.1, 0), bp(-HULL_HALF - 0.25, stemTop + 0.25, 0), 0.12, GOLD, 6)
  b.beam(bp(-HULL_HALF + 0.9, sheerAt(HULL_HALF - 0.9) - 0.1, 0), bp(-HULL_HALF + 0.9, sheerAt(HULL_HALF - 0.9) + 0.7, 0), 0.05, MAST, 6)

  // The swing arms: on each side a V of two struts from the hub down to the hull, a tie across, the hub.
  for (const side of [1, -1]) {
    const hub: V3 = bp(0, ARM, side * HUB_V)
    const footW = hullHalfWidthAt(STRUT_FOOT_BU, STRUT_FOOT_BY) + STRUT_W / 2 + 0.02
    for (const end of [1, -1]) {
      const foot: V3 = bp(end * STRUT_FOOT_BU, STRUT_FOOT_BY, side * footW)
      b.beam(hub, foot, STRUT_W / 2 * Math.SQRT2, STEEL_RED, 4)
      // The foot's mounting plate on the hull side.
      b.box(end * STRUT_FOOT_BU - 0.28, STRUT_FOOT_BY - 0.35 - ARM, side * footW - 0.06, end * STRUT_FOOT_BU + 0.28, STRUT_FOOT_BY + 0.12 - ARM, side * footW + 0.06, YELLOW)
    }
    const tieY = 3.2
    const k = (ARM - tieY) / (ARM - STRUT_FOOT_BY)
    const tieW = HUB_V + (footW - HUB_V) * k
    b.beam(bp(-STRUT_FOOT_BU * k, tieY, side * tieW), bp(STRUT_FOOT_BU * k, tieY, side * tieW), 0.08, YELLOW, 4)
    const k2 = (ARM - 7.2) / (ARM - STRUT_FOOT_BY)
    const tieW2 = HUB_V + (footW - HUB_V) * k2
    b.beam(bp(-STRUT_FOOT_BU * k2, 7.2, side * tieW2), bp(STRUT_FOOT_BU * k2, 7.2, side * tieW2), 0.07, YELLOW, 4)
    b.beam(bp(0, ARM, side * (HUB_V - 0.15)), bp(0, ARM, side * (HUB_V + 0.15)), 0.5, YELLOW, 8)
  }
}

export function buildBoatGeometry(): BufferGeometry {
  const b = new Builder()
  buildHull(b)
  buildDecks(b)
  buildRig(b)
  return b.geometry()
}

export function buildBoatBulbGeometry(): BufferGeometry {
  const b = new Builder()
  const st = stations(40)
  for (const side of [1, -1]) {
    const pts: V3[] = []
    for (let j = 2; j + 2 < st.length; j += 1) {
      const u = st[j]
      pts.push(bp(u, sheerAt(u) + 0.06, side * (sectionHalfWidth(u, 1) - 0.03)))
    }
    bulbString(b, pts, 0.46, 0.055, side > 0 ? 0 : 0.5, side > 0 ? 0 : 3)
  }
  // Up the mast and out along the yard.
  bulbString(b, [bp(0.16, 0.6, 0), bp(0.16, 5.9, 0)], 0.42, 0.05, 0.25, 1)
  bulbString(b, [bp(0.1, 4.72, -1.85), bp(0.1, 4.72, 1.85)], 0.37, 0.045, 0.6, 2)
  // The stern lantern.
  const sy = sheerAt(HULL_HALF - 0.9) + 0.85
  b.bulb(bp(-HULL_HALF + 0.9, sy, 0), 0.16, '#ffcf6a', 0.9)
  return b.geometry(true)
}

/* ------------------------------------------------------------ lap bars --- */

/** A lap bar's hinge, in its row: |bu| inboard of the row line, and over the pan. */
export const BAR_HINGE = { inboard: 0.35, up: 0.0 } as const
/** The bar, closed, from the hinge: outboard (toward the rider) and up. */
export const BAR_REACH = { out: 0.15, up: 0.26 } as const
/** Open, it swings forward off the lap by this much. */
export const BAR_OPEN = 0.9

export function buildLapBarGeometry(): BufferGeometry {
  const b = new Builder()
  const half = (SEATS_PER_ROW * SEAT_WIDTH) / 2 - 0.02
  const bar: V3 = [BAR_REACH.out, BAR_REACH.up, 0]
  b.beam([bar[0], bar[1], -half], [bar[0], bar[1], half], 0.045, YELLOW, 6)
  for (const z of SEAT_BV) b.beam([bar[0], bar[1], z - 0.3], [bar[0], bar[1], z + 0.3], 0.065, PAD, 6)
  for (const z of [-half, half]) b.beam([0, 0, z], [bar[0], bar[1], z], 0.04, YELLOW, 4)
  return b.geometry()
}

/** Where row k's lap bar hinge is on side `sign`, boat mesh frame (x, y). */
export function lapBarHinge(sign: number, k: number): readonly [number, number] {
  return [sign * (ROW_BU[k] - BAR_HINGE.inboard), rowFloor(k) + PAN_UP + BAR_HINGE.up - ARM]
}

/* --------------------------------------------------------------- gates --- */

/** A boarding gate leaf: hinge at the origin, the leaf along +x, BOARD_GATE_W long, standing on y = 0. */
export function buildGateGeometry(): BufferGeometry {
  const b = new Builder()
  const w = BOARD_GATE_W - 0.08
  b.beam([0, 0.05, 0], [w, 0.05, 0], 0.035, YELLOW, 4)
  b.beam([0, 0.95, 0], [w, 0.95, 0], 0.035, YELLOW, 4)
  b.beam([0, 0.05, 0], [0, 0.95, 0], 0.035, YELLOW, 4)
  b.beam([w, 0.05, 0], [w, 0.95, 0], 0.035, YELLOW, 4)
  for (let k = 1; k < 5; k += 1) b.beam([(w * k) / 5, 0.05, 0], [(w * k) / 5, 0.95, 0], 0.015, STEEL, 4)
  return b.geometry()
}

/** Gate g's hinge (u, v) and the leaf's yaw closed (along +u or -u). Its far end is away from the A-frame legs. */
export function gateHinge(g: number): { u: number; v: number; dir: 1 | -1 } {
  const c = BOARD_GATES_U[g]
  const dir: 1 | -1 = Math.abs(c) < 4 ? (c > 0 ? 1 : -1) : c > 0 ? -1 : 1
  return { u: c - (dir * BOARD_GATE_W) / 2, v: GATE_RAIL_V, dir }
}

/* --------------------------------------------------------- the frame --- */

/** A railing along (ua, va) -> (ub, vb), posts every ~1.4 m, standing on the floor at each point. */
function railing(b: Builder, ua: number, va: number, ub: number, vb: number, color = YELLOW, floor?: (u: number, v: number) => number): void {
  const at = floor ?? ((u: number, v: number) => floorAtLocal(u, v) ?? 0)
  const len = Math.hypot(ub - ua, vb - va)
  const n = Math.max(1, Math.round(len / 1.4))
  const pts: V3[] = []
  for (let k = 0; k <= n; k += 1) {
    const u = ua + ((ub - ua) * k) / n
    const v = va + ((vb - va) * k) / n
    pts.push([u, at(u, v), v])
  }
  for (const p of pts) b.beam(p, [p[0], p[1] + RAIL_H, p[2]], 0.05, color, 4)
  for (let k = 0; k + 1 < pts.length; k += 1) {
    const a = pts[k]
    const c = pts[k + 1]
    b.beam([a[0], a[1] + RAIL_H, a[2]], [c[0], c[1] + RAIL_H, c[2]], 0.045, color, 4)
    b.beam([a[0], a[1] + RAIL_H * 0.5, a[2]], [c[0], c[1] + RAIL_H * 0.5, c[2]], 0.03, color, 4)
  }
}

/** Sample a floor just inside a railing line, so posts stand on the deck / ramp / tread, not the ground beside it. */
function floorInside(du: number, dv: number): (u: number, v: number) => number {
  return (u, v) => floorAtLocal(u + du, v + dv) ?? 0
}

export function buildFrameGeometry(): BufferGeometry {
  const b = new Builder()

  // The A-frame towers: two legs each from the footings to the bearing under the axle, ties and braces.
  for (const sv of [1, -1]) {
    const legs = FOOTINGS.map((f, k) => ({ f, k })).filter(({ f }) => Math.sign(f[1]) === sv)
    for (const { f, k } of legs) {
      b.box(f[0] - 0.65, 0, f[1] - 0.65, f[0] + 0.65, 0.3, f[1] + 0.65, CONCRETE)
      const [tu, tv] = legAt(k, AXLE_Y - 0.35)
      b.beam([f[0], 0.3, f[1]], [tu, AXLE_Y - 0.35, tv], (LEG_W / 2) * Math.SQRT2, STEEL_RED, 4)
    }
    const [a, c] = legs.map(({ k }) => k)
    for (const y of [3.6, 7.4]) {
      const pa = legAt(a, y)
      const pc = legAt(c, y)
      b.beam([pa[0], y, pa[1]], [pc[0], y, pc[1]], 0.12, YELLOW, 4)
    }
    // Diagonal braces between the ties.
    {
      const p0 = legAt(a, 3.6)
      const p1 = legAt(c, 7.4)
      const p2 = legAt(c, 3.6)
      const p3 = legAt(a, 7.4)
      b.beam([p0[0], 3.6, p0[1]], [p1[0], 7.4, p1[1]], 0.08, YELLOW, 4)
      b.beam([p2[0], 3.6, p2[1]], [p3[0], 7.4, p3[1]], 0.08, YELLOW, 4)
    }
    // The bearing housing on top.
    b.box(-0.55, AXLE_Y - 0.6, sv * TOWER_TOP_V - 0.35, 0.55, AXLE_Y + 0.55, sv * TOWER_TOP_V + 0.35, STEEL_RED, true)
    b.box(-0.6, AXLE_Y + 0.55, sv * TOWER_TOP_V - 0.4, 0.6, AXLE_Y + 0.68, sv * TOWER_TOP_V + 0.4, YELLOW, true)
  }
  // The axle.
  b.beam([0, AXLE_Y, -AXLE_HALF], [0, AXLE_Y, AXLE_HALF], AXLE_R, STEEL, 10)

  // The platform deck: planks along u, a skirt down to the ground.
  {
    const { u0, u1, v0, v1 } = PLATFORM
    const planks = Math.round((v1 - v0) / 0.3)
    for (let k = 0; k < planks; k += 1) {
      const a = v0 + ((v1 - v0) * k) / planks
      const c = v0 + ((v1 - v0) * (k + 1)) / planks
      b.quad([u0, DECK_Y, a], [u1, DECK_Y, a], [u1, DECK_Y, c], [u0, DECK_Y, c], k % 2 === 0 ? DECK_TOP : DECK_DARK, [0, 1, 0])
    }
    b.quad([u0, 0, v1], [u1, 0, v1], [u1, DECK_Y, v1], [u0, DECK_Y, v1], SKIRT, [0, 0, 1])
    b.quad([u0, 0, v0], [u1, 0, v0], [u1, DECK_Y, v0], [u0, DECK_Y, v0], SKIRT, [0, 0, -1])
    b.quad([u0, 0, v0], [u0, 0, v1], [u0, DECK_Y, v1], [u0, DECK_Y, v0], SKIRT, [-1, 0, 0])
    b.quad([u1, 0, v0], [u1, 0, v1], [u1, DECK_Y, v1], [u1, DECK_Y, v0], SKIRT, [1, 0, 0])
    // A yellow safety edge along the boarding side.
    b.quad([u0, DECK_Y + 0.005, v1 - 0.12], [u1, DECK_Y + 0.005, v1 - 0.12], [u1, DECK_Y + 0.005, v1], [u0, DECK_Y + 0.005, v1], YELLOW, [0, 1, 0])
  }
  // The stair's treads.
  {
    const tread = (STAIR.v0 - STAIR.v1) / STAIR.steps
    for (let k = 0; k < STAIR.steps - 1; k += 1) {
      const top = DECK_Y - ((k + 1) * DECK_Y) / STAIR.steps
      const va = STAIR.v0 - (k + 1) * tread
      const vb = STAIR.v0 - k * tread
      b.box(STAIR.u0, 0, va, STAIR.u1, top, vb, k % 2 === 0 ? DECK_TOP : DECK_DARK)
    }
  }
  // The exit landing and ramp.
  {
    const { landU0, landU1, u1, v0, v1 } = RAMP
    b.box(landU0, 0, v0, landU1, DECK_Y, v1, DECK_TOP)
    const n = 8
    for (let k = 0; k < n; k += 1) {
      const ua = landU1 + ((u1 - landU1) * k) / n
      const ub = landU1 + ((u1 - landU1) * (k + 1)) / n
      const ya = floorAtLocal(ua + 1e-3, (v0 + v1) / 2) ?? 0
      const yb = floorAtLocal(ub - 1e-3, (v0 + v1) / 2) ?? 0
      b.quad([ua, ya, v0], [ub, yb, v0], [ub, yb, v1], [ua, ya, v1], k % 2 === 0 ? DECK_TOP : DECK_DARK, [0, 1, 0])
      b.quad([ua, 0, v0], [ub, 0, v0], [ub, yb, v0], [ua, ya, v0], SKIRT, [0, 0, -1])
    }
  }
  // Railings: the gate rail (with gaps for the gates), the deck's ends and outer edge, the stair, the ramp.
  {
    const gaps = [...BOARD_GATES_U].sort((p, q) => p - q)
    let from = PLATFORM.u0
    for (const g of gaps) {
      railing(b, from, GATE_RAIL_V, g - BOARD_GATE_W / 2, GATE_RAIL_V, YELLOW, () => DECK_Y)
      from = g + BOARD_GATE_W / 2
    }
    railing(b, from, GATE_RAIL_V, PLATFORM.u1, GATE_RAIL_V, YELLOW, () => DECK_Y)
    railing(b, PLATFORM.u0, GATE_RAIL_V, PLATFORM.u0, PLATFORM.v0, YELLOW, () => DECK_Y)
    railing(b, PLATFORM.u1, GATE_RAIL_V, PLATFORM.u1, PLATFORM.v0, YELLOW, () => DECK_Y)
    railing(b, PLATFORM.u0, PLATFORM.v0, STAIR.u0, PLATFORM.v0, YELLOW, () => DECK_Y)
    railing(b, STAIR.u1, PLATFORM.v0, RAMP.landU0, PLATFORM.v0, YELLOW, () => DECK_Y)
    railing(b, RAMP.landU1, PLATFORM.v0, PLATFORM.u1, PLATFORM.v0, YELLOW, () => DECK_Y)
    railing(b, STAIR.u0, PLATFORM.v0 - 0.01, STAIR.u0, STAIR.v1, YELLOW, floorInside(0.05, 0))
    railing(b, STAIR.u1, PLATFORM.v0 - 0.01, STAIR.u1, STAIR.v1, YELLOW, floorInside(-0.05, 0))
    railing(b, RAMP.landU0, RAMP.v1 - 0.01, RAMP.landU0, RAMP.v0, YELLOW, floorInside(0.05, 0))
    railing(b, RAMP.landU0, RAMP.v0, RAMP.u1, RAMP.v0, YELLOW, floorInside(0, 0.05))
  }
  // The fence round the swing (its grass side only beyond the platform): white posts, red rails.
  {
    const F = FENCE
    const runs: [number, number, number, number][] = [
      [-F.hu, F.hv, F.hu, F.hv],
      [-F.hu, -F.hv, -F.hu, F.hv],
      [F.hu, -F.hv, F.hu, F.hv],
      [-F.hu, -F.hv, PLATFORM.u0, -F.hv],
      [PLATFORM.u1, -F.hv, F.hu, -F.hv],
    ]
    for (const [ua, va, ub, vb] of runs) {
      const len = Math.hypot(ub - ua, vb - va)
      const n = Math.max(1, Math.round(len / 2.5))
      for (let k = 0; k <= n; k += 1) {
        const u = ua + ((ub - ua) * k) / n
        const v = va + ((vb - va) * k) / n
        b.box(u - 0.06, 0, v - 0.06, u + 0.06, F.height + 0.08, v + 0.06, FENCE_POST)
      }
      for (const h of [0.45, F.height]) b.beam([ua, h, va], [ub, h, vb], 0.05, FENCE_RAIL, 4)
    }
  }
  // The queue: stanchions with a rope, in front of the stair.
  {
    const { u0, u1, v0 } = QUEUE
    const v = v0 + 0.5
    const pts: V3[] = []
    for (let k = 0; k <= 4; k += 1) pts.push([u0 + ((u1 - u0) * k) / 4, 0, v])
    for (const p of pts) b.beam(p, [p[0], 0.95, p[2]], 0.035, STEEL, 6)
    for (let k = 0; k + 1 < pts.length; k += 1) b.beam([pts[k][0], 0.88, v], [pts[k + 1][0], 0.88, v], 0.02, FENCE_RAIL, 4)
  }
  return b.geometry()
}

export function buildFrameBulbGeometry(): BufferGeometry {
  const b = new Builder()
  // Up each A-frame leg (on its outer face), and along the top ties.
  for (let k = 0; k < FOOTINGS.length; k += 1) {
    const pts: V3[] = []
    for (let y = 0.9; y <= AXLE_Y - 0.7; y += 0.5) {
      const [u, v] = legAt(k, y)
      const out = Math.sign(FOOTINGS[k][1]) * (LEG_W / 2 + 0.07)
      pts.push([u, y, v + out])
    }
    bulbString(b, pts, 0.55, 0.06, k * 0.25, k)
  }
  for (const sv of [1, -1]) {
    const legs = FOOTINGS.map((f, k) => ({ f, k })).filter(({ f }) => Math.sign(f[1]) === sv)
    const [a, c] = legs.map(({ k }) => k)
    const pa = legAt(a, 7.4)
    const pc = legAt(c, 7.4)
    bulbString(b, [[pa[0], 7.62, pa[1]], [pc[0], 7.62, pc[1]]], 0.55, 0.055, 0.5, 2)
    // A crown of bulbs round the bearing.
    for (let k = 0; k < 8; k += 1) {
      const th = (k / 8) * Math.PI * 2
      b.bulb([Math.cos(th) * 0.75, AXLE_Y + 0.8 + Math.sin(th) * 0.15, sv * TOWER_TOP_V + Math.sin(th) * 0.5], 0.07, BULB_COLOURS[k % BULB_COLOURS.length], k / 8)
    }
  }
  // Along the gate rail's top.
  bulbString(b, [[PLATFORM.u0, DECK_Y + RAIL_H + 0.1, GATE_RAIL_V], [PLATFORM.u1, DECK_Y + RAIL_H + 0.1, GATE_RAIL_V]], 0.7, 0.05, 0, 4)
  // The entry stair's two posts.
  for (const u of [STAIR.u0, STAIR.u1]) b.bulb([u, DECK_Y + RAIL_H + 0.14, PLATFORM.v0], 0.09, '#ffd23a', 0.5)
  return b.geometry(true)
}

/* ------------------------------------------------------------- helpers --- */

export type ColumbusGeometry = {
  frame: BufferGeometry
  frameBulbs: BufferGeometry
  boat: BufferGeometry
  boatBulbs: BufferGeometry
  lapBar: BufferGeometry
  gate: BufferGeometry
}

export function buildColumbusGeometry(): ColumbusGeometry {
  return {
    frame: buildFrameGeometry(),
    frameBulbs: buildFrameBulbGeometry(),
    boat: buildBoatGeometry(),
    boatBulbs: buildBoatBulbGeometry(),
    lapBar: buildLapBarGeometry(),
    gate: buildGateGeometry(),
  }
}

/** Triangles in a geometry. */
export function triangles(g: BufferGeometry): number {
  return g.getAttribute('position').count / 3
}

/** The hull's beam, for the tests: never wider than this, arms and bulbs included (|bv|). */
export const BOAT_HALF_WIDTH_MAX = HUB_V + 0.2

export { BEAM_HALF }
