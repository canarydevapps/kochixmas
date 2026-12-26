/**
 * The Flash Tower's meshes, built once as merged, vertex-coloured, low-poly
 * geometry. No React; tests build and count them.
 *
 *   tower      lattice body, rails, crown, cap, ball, footings, the platform,
 *              its gates, railings, stair and entrance arch: ONE mesh
 *   glow       the night's light strips (an attribute `aChase` runs a light
 *              up them): ONE mesh
 *   signs      the name, on the crown (front and back), the big two-line
 *              FLASH / TOWER board on the back of the body, over the stair,
 *              and the bay numbers: ONE mesh, UVs into one canvas atlas
 *              (`FlashTower.tsx` paints it)
 *   seat       one seat on its carriage, origin at the seat's base under the
 *              middle of the seat, for the 8-instance mesh
 *   restraint  one over-shoulder restraint, origin at its hinge, LOWERED,
 *              for the 8-instance mesh (raised = turned about +x)
 *   lamp       a bay lamp, for the 8-instance mesh
 *
 * MODEL FRAME: metres, y up, +z out from the face (where the riders look),
 * x = -u (so the mesh, turned by `site.MODEL_YAW`, puts u on the riders'
 * right). Ground at y = 0, the face's plane at z = 0.
 */

import { BufferAttribute, BufferGeometry, Color, IcosahedronGeometry } from 'three'

import {
  BALL,
  BODY,
  CROWN,
  DECK_Y,
  GATE_V,
  PLATFORM,
  RAIL,
  SEAT_COUNT,
  SEAT_PITCH,
  SEAT_U,
  STAIR,
  TOWER_TOP,
} from './site'

/* ------------------------------------------------------------- palette --- */

export const YELLOW = '#ffc61a'
export const YELLOW_DEEP = '#f2a900'
export const ORANGE = '#ff7a12'
export const STEEL = '#b9b4a8'
export const DARK = '#2b2622'
export const CONCRETE = '#a49d91'
export const DECK = '#6c655c'

/* ------------------------------------------------------------- builder --- */

class Builder {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly col: number[] = []
  readonly extra: number[] = []
  readonly uv: number[] = []
  private readonly c = new Color()

  /** One flat quad a-b-c-d (counter-clockwise seen from the front). */
  quad(
    a: readonly number[],
    b: readonly number[],
    c: readonly number[],
    d: readonly number[],
    color: string,
    extra = 0,
    uv: readonly number[] | null = null,
  ): void {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = d[0] - a[0]
    const vy = d[1] - a[1]
    const vz = d[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    this.c.set(color)
    for (const p of [a, b, c, a, c, d]) {
      this.pos.push(p[0], p[1], p[2])
      this.nor.push(nx, ny, nz)
      this.col.push(this.c.r, this.c.g, this.c.b)
      this.extra.push(extra)
    }
    if (uv !== null) {
      // uv: [u0, v0, u1, v1] for a..d as (u0,v0) (u1,v0) (u1,v1) (u0,v1)
      const [u0, v0, u1, v1] = uv
      this.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1)
    }
  }

  /** An axis-aligned box from min to max corner. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: string, extra = 0, skipBottom = true): void {
    const p = (x: number, y: number, z: number) => [x, y, z]
    this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), color, extra) // +z
    this.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), color, extra) // -z
    this.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), color, extra) // +x
    this.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), color, extra) // -x
    this.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), color, extra) // +y
    if (!skipBottom) this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), color, extra) // -y
  }

  /** A box centred at (x, y, z), size (sx, sy, sz). */
  cbox(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: string, extra = 0): void {
    this.box(x - sx / 2, y - sy / 2, z - sz / 2, x + sx / 2, y + sy / 2, z + sz / 2, color, extra, false)
  }

  /** A square-section beam of side `w` from a to b. */
  beam(a: readonly number[], b: readonly number[], w: number, color: string, extra = 0): void {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz)
    if (len < 1e-6) return
    const t = [dx / len, dy / len, dz / len]
    // Any vector not parallel to t, then two perpendiculars.
    const ref = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    let p = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]]
    const pl = Math.hypot(p[0], p[1], p[2])
    p = [p[0] / pl, p[1] / pl, p[2] / pl]
    const q = [t[1] * p[2] - t[2] * p[1], t[2] * p[0] - t[0] * p[2], t[0] * p[1] - t[1] * p[0]]
    const h = w / 2
    const corner = (o: readonly number[], sp: number, sq: number) => [
      o[0] + (p[0] * sp + q[0] * sq) * h,
      o[1] + (p[1] * sp + q[1] * sq) * h,
      o[2] + (p[2] * sp + q[2] * sq) * h,
    ]
    const ring = [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ]
    for (let k = 0; k < 4; k += 1) {
      const [s0, q0] = ring[k]
      const [s1, q1] = ring[(k + 1) % 4]
      this.quad(corner(a, s0, q0), corner(a, s1, q1), corner(b, s1, q1), corner(b, s0, q0), color, extra)
    }
  }

  build(withUv = false, withExtra = false): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3))
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3))
    if (withUv) g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2))
    if (withExtra) g.setAttribute('aChase', new BufferAttribute(new Float32Array(this.extra), 1))
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }
}

/** Model x of a point at u along the face. */
const X = (u: number) => -u

/* --------------------------------------------------------------- tower --- */

/** Girder levels, metres apart. */
const LEVEL = 4

/**
 * The big name board on the back of the body (the side that faces the
 * maidan), 2026-12-25. The owner: "in the tower too, I can't see the F of
 * FLASH TOWER ... show the TOWER text below FLASH". It was a 1.8 m strip of
 * stacked letters, 0.3 m off the lattice; now it is a dark board standing
 * 0.55 m proud of the lattice on brackets, FLASH on the top line and TOWER
 * under it, 11.2 m by 5.25 m (letters about 1.6 m tall), framed in chase
 * lights. The sign plane is 6 cm in front of the board's face, and nothing of
 * the tower or its light strips is between it and anyone looking at it
 * (`flashTower.test.ts` holds that). Faces -z (model frame): the back.
 */
export const BACK_SIGN = { y: 31, w: 11.2, h: 5.25, z: BODY.v0 - 0.81 } as const
/** Its board: front face, back face (z), and the border round the sign. */
export const BACK_BOARD = { z0: BODY.v0 - 0.75, z1: BODY.v0 - 0.55, pad: 0.32 } as const

export function buildTowerGeometry(): BufferGeometry {
  const b = new Builder()
  const x0 = X(BODY.u1)
  const x1 = X(BODY.u0)
  const z0 = BODY.v0
  const z1 = BODY.v1
  const top = CROWN.y0

  // Footings.
  for (const x of [x0, x1]) for (const z of [z0, z1]) b.cbox(x, 0.2, z, 1.3, 0.4, 1.3, CONCRETE)

  // Legs: the four corners, and two more along each long face.
  const legXs = [x0, x0 + (x1 - x0) / 3, x0 + (2 * (x1 - x0)) / 3, x1]
  for (const x of legXs) {
    for (const z of [z0, z1]) {
      const w = x === x0 || x === x1 ? 0.5 : 0.36
      b.box(x - w / 2, 0, z - w / 2, x + w / 2, top, z + w / 2, YELLOW)
    }
  }

  // Girders every LEVEL metres, orange; X-bracing in every panel, yellow.
  for (let y = LEVEL; y <= top - 0.5; y += LEVEL) {
    // Perimeter.
    b.beam([x0, y, z0], [x1, y, z0], 0.24, ORANGE)
    b.beam([x0, y, z1], [x1, y, z1], 0.24, ORANGE)
    b.beam([x0, y, z0], [x0, y, z1], 0.24, ORANGE)
    b.beam([x1, y, z0], [x1, y, z1], 0.24, ORANGE)
    const ya = y - LEVEL
    // Long faces: three panels each.
    for (let k = 0; k < 3; k += 1) {
      const a = legXs[k]
      const c = legXs[k + 1]
      for (const z of [z0, z1]) {
        b.beam([a, ya, z], [c, y, z], 0.13, YELLOW_DEEP)
        b.beam([c, ya, z], [a, y, z], 0.13, YELLOW_DEEP)
      }
    }
    // Ends.
    for (const x of [x0, x1]) {
      b.beam([x, ya, z0], [x, y, z1], 0.13, YELLOW_DEEP)
      b.beam([x, ya, z1], [x, y, z0], 0.13, YELLOW_DEEP)
    }
  }

  // The eight tracks: two rails each in the face's plane, on brackets back to the body.
  const railTop = CROWN.y0 + 0.2
  for (const u of SEAT_U) {
    for (const s of [-1, 1]) {
      const x = X(u + s * RAIL.du)
      const h = RAIL.size / 2
      b.box(x - h, 0.9, RAIL.v - h, x + h, railTop, RAIL.v + h, STEEL)
      for (let y = LEVEL; y <= railTop - 0.5; y += LEVEL) {
        b.box(x - 0.04, y - 0.12, z1, x + 0.04, y + 0.12, RAIL.v - h, ORANGE)
      }
    }
    // A stop at the top of each track.
    b.box(X(u) - 0.55, railTop - 0.1, RAIL.v - 0.2, X(u) + 0.55, railTop + 0.15, RAIL.v + 0.12, DARK)
  }

  // The crown: a box round the top of the body, standing proud of the face.
  const cx0 = X(BODY.u1 + 0.3)
  const cx1 = X(BODY.u0 - 0.3)
  const cz0 = BODY.v0 - 0.2
  const cz1 = -0.85
  b.box(cx0, CROWN.y0, cz0, cx1, CROWN.y1, cz1, ORANGE, 0, false)
  // Cap and mast.
  b.box(cx0 - 0.1, CROWN.y1, cz0 - 0.1, cx1 + 0.1, CROWN.y1 + 0.5, cz1 + 0.1, DARK)
  b.box(-0.35, CROWN.y1 + 0.5, (cz0 + cz1) / 2 - 0.35, 0.35, BALL.y - BALL.r + 0.2, (cz0 + cz1) / 2 + 0.35, YELLOW)
  void TOWER_TOP

  // The platform: one slab, its walkway markings, the gate rail and its gates.
  const px0 = X(PLATFORM.u1)
  const px1 = X(PLATFORM.u0)
  b.box(px0, 0, PLATFORM.v0, px1, DECK_Y, PLATFORM.v1, CONCRETE)
  // Deck top, darker, and a yellow edge stripe along the front.
  b.box(px0, DECK_Y, PLATFORM.v0, px1, DECK_Y + 0.01, PLATFORM.v1, DECK)
  b.box(px0, DECK_Y + 0.01, PLATFORM.v1 - 0.18, px1, DECK_Y + 0.02, PLATFORM.v1 - 0.06, YELLOW)
  // Each bay's boarding box on the walkway.
  for (const u of SEAT_U) {
    const x = X(u)
    const w = SEAT_PITCH * 0.36
    b.box(x - w, DECK_Y + 0.01, GATE_V + 0.25, x + w, DECK_Y + 0.025, GATE_V + 1.15, YELLOW_DEEP)
  }
  // Gate rail: a post between every two bays and at the ends, a top rail, and per bay a gate.
  const postTop = DECK_Y + 1.1
  for (let k = 0; k <= SEAT_COUNT; k += 1) {
    const u = (k - SEAT_COUNT / 2) * SEAT_PITCH
    const x = X(Math.max(PLATFORM.u0 + 0.1, Math.min(PLATFORM.u1 - 0.1, u)))
    b.box(x - 0.07, DECK_Y, GATE_V - 0.07, x + 0.07, postTop, GATE_V + 0.07, ORANGE)
  }
  b.box(px0 + 0.05, postTop - 0.06, GATE_V - 0.05, px1 - 0.05, postTop + 0.02, GATE_V + 0.05, ORANGE)
  for (const u of SEAT_U) {
    const x = X(u)
    const w = SEAT_PITCH / 2 - 0.12
    for (const y of [DECK_Y + 0.45, DECK_Y + 0.85]) b.box(x - w, y - 0.035, GATE_V - 0.03, x + w, y + 0.035, GATE_V + 0.03, YELLOW)
    b.box(x - 0.03, DECK_Y + 0.3, GATE_V - 0.03, x + 0.03, DECK_Y + 0.95, GATE_V + 0.03, YELLOW)
  }
  // Railings round the deck: ends and front (either side of the stair).
  const rail = (ax: number, az: number, bx: number, bz: number) => {
    const len = Math.hypot(bx - ax, bz - az)
    const n = Math.max(1, Math.round(len / 1.4))
    for (let k = 0; k <= n; k += 1) {
      const t = k / n
      const x = ax + (bx - ax) * t
      const z = az + (bz - az) * t
      b.box(x - 0.05, DECK_Y, z - 0.05, x + 0.05, DECK_Y + 1.05, z + 0.05, YELLOW)
    }
    b.beam([ax, DECK_Y + 1.05, az], [bx, DECK_Y + 1.05, bz], 0.09, ORANGE)
    b.beam([ax, DECK_Y + 0.55, az], [bx, DECK_Y + 0.55, bz], 0.06, YELLOW)
  }
  rail(px0 + 0.05, PLATFORM.v0, px0 + 0.05, PLATFORM.v1 - 0.05)
  rail(px1 - 0.05, PLATFORM.v0, px1 - 0.05, PLATFORM.v1 - 0.05)
  rail(px0 + 0.05, PLATFORM.v1 - 0.05, X(STAIR.u1), PLATFORM.v1 - 0.05)
  rail(X(STAIR.u0), PLATFORM.v1 - 0.05, px1 - 0.05, PLATFORM.v1 - 0.05)

  // The stair: treads, each a block down to the ground, and its two strings with a handrail.
  const tread = (STAIR.v1 - STAIR.v0) / STAIR.steps
  const sx0 = X(STAIR.u1)
  const sx1 = X(STAIR.u0)
  for (let k = 0; k < STAIR.steps; k += 1) {
    const top = DECK_Y - ((k + 1) * DECK_Y) / (STAIR.steps + 1)
    const za = STAIR.v0 + k * tread
    b.box(sx0, 0, za, sx1, top, za + tread, CONCRETE)
    b.box(sx0, top, za + tread - 0.1, sx1, top + 0.012, za + tread - 0.02, YELLOW)
  }
  for (const x of [sx0, sx1]) {
    b.box(x - 0.08, 0, STAIR.v0, x + 0.08, DECK_Y + 0.15, STAIR.v1, CONCRETE)
    b.beam([x, DECK_Y + 1.05, STAIR.v0], [x, 0.95, STAIR.v1], 0.08, ORANGE)
    b.box(x - 0.05, 0, STAIR.v1 - 0.1, x + 0.05, 0.95, STAIR.v1, YELLOW)
  }
  // The entrance arch over the stair's foot: a header (the sign is on it) and
  // two posts OUTSIDE its ends, so neither stands in front of a letter.
  const ax0 = sx0 - ARCH.overhang
  const ax1 = sx1 + ARCH.overhang
  for (const x of archPostsX()) b.box(x - 0.18, 0, STAIR.v1 - 0.25, x + 0.18, ARCH.y1 + 0.15, STAIR.v1 + 0.11, ORANGE)
  b.box(ax0 - 0.02, ARCH.y0 - 0.12, STAIR.v1 - 0.2, ax1 + 0.02, ARCH.y1 + 0.12, STAIR.v1 + 0.02, DARK)

  // The name board on the back, on brackets off the back girders (see BACK_SIGN).
  {
    const hw = BACK_SIGN.w / 2 + BACK_BOARD.pad
    const hh = BACK_SIGN.h / 2 + BACK_BOARD.pad
    b.box(-hw, BACK_SIGN.y - hh, BACK_BOARD.z0, hw, BACK_SIGN.y + hh, BACK_BOARD.z1, DARK, 0, false)
    for (let y = LEVEL; y <= top - 0.5; y += LEVEL) {
      if (y < BACK_SIGN.y - hh || y > BACK_SIGN.y + hh) continue
      for (const x of [-hw + 0.8, legXs[1], legXs[2], hw - 0.8]) {
        b.box(x - 0.09, y - 0.12, BACK_BOARD.z1 - 0.01, x + 0.09, y + 0.12, z0 - 0.1, ORANGE)
      }
    }
  }

  // A little control booth on the ground at the platform's left end.
  const bx = X(PLATFORM.u0 - 1.4)
  b.box(bx - 0.9, 0, 0.6, bx + 0.9, 2.3, 2.2, YELLOW)
  b.box(bx - 1.0, 2.3, 0.5, bx + 1.0, 2.45, 2.3, ORANGE)

  const tower = b.build()
  // The ball on top: its own low-poly sphere, merged by hand.
  return appendBall(tower)
}

/**
 * The entrance arch's sign board: its y, and how far it runs past the stair
 * either side. 1.3 m tall by 5.7 m wide, near the name atlas's own 4:1, so the
 * letters are not squashed.
 */
export const ARCH = { y0: 3.0, y1: 4.3, overhang: 0.65 } as const

/** The arch posts' centres, model x: just outside the board's ends (0.36 m square). */
export function archPostsX(): [number, number] {
  return [X(STAIR.u1) - ARCH.overhang - 0.2, X(STAIR.u0) + ARCH.overhang + 0.2]
}

function appendBall(tower: BufferGeometry): BufferGeometry {
  const ball = new IcosahedronGeometry(BALL.r, 1).toNonIndexed()
  ball.translate(0, BALL.y, (BODY.v0 - 0.2 - 0.85) / 2)
  ball.computeVertexNormals()
  const n = ball.getAttribute('position').count
  const color = new Color(YELLOW)
  const colors = new Float32Array(n * 3)
  for (let i = 0; i < n; i += 1) {
    colors[i * 3] = color.r
    colors[i * 3 + 1] = color.g
    colors[i * 3 + 2] = color.b
  }
  const merged = new BufferGeometry()
  for (const name of ['position', 'normal']) {
    const a = tower.getAttribute(name).array as Float32Array
    const c = ball.getAttribute(name).array as Float32Array
    const out = new Float32Array(a.length + c.length)
    out.set(a)
    out.set(c, a.length)
    merged.setAttribute(name, new BufferAttribute(out, 3))
  }
  {
    const a = tower.getAttribute('color').array as Float32Array
    const out = new Float32Array(a.length + colors.length)
    out.set(a)
    out.set(colors, a.length)
    merged.setAttribute('color', new BufferAttribute(out, 3))
  }
  tower.dispose()
  ball.dispose()
  merged.computeBoundingSphere()
  merged.computeBoundingBox()
  return merged
}

/* ---------------------------------------------------------------- glow --- */

/**
 * The light strips: up the four corners of the body (aChase 0 at the foot,
 * 1 at the top), round the crown, along the deck's front edge and the stair's
 * noses, and a ring round the ball. Colours are the strips' own; the material
 * scales them by day and night.
 */
export function buildGlowGeometry(): BufferGeometry {
  const b = new Builder()
  const x0 = X(BODY.u1) - 0.3
  const x1 = X(BODY.u0) + 0.3
  const z0 = BODY.v0 - 0.3
  const z1 = BODY.v1 + 0.3
  const top = CROWN.y0 - 0.2
  // Corner strips, in short pieces so the chase runs up them.
  const pieces = 24
  for (const x of [x0, x1]) {
    for (const z of [z0, z1]) {
      for (let k = 0; k < pieces; k += 1) {
        const ya = 1.5 + ((top - 1.5) * k) / pieces
        const yb = 1.5 + ((top - 1.5) * (k + 1)) / pieces - 0.15
        b.box(x - 0.07, ya, z - 0.07, x + 0.07, yb, z + 0.07, k % 2 === 0 ? YELLOW : ORANGE, k / pieces, false)
      }
    }
  }
  // Crown outline, front and back faces.
  const cx0 = X(BODY.u1 + 0.3) - 0.04
  const cx1 = X(BODY.u0 - 0.3) + 0.04
  for (const z of [BODY.v0 - 0.25, -0.8]) {
    for (const y of [CROWN.y0 + 0.08, CROWN.y1 - 0.08]) b.box(cx0, y - 0.07, z - 0.05, cx1, y + 0.07, z + 0.05, YELLOW, 1)
    for (const x of [cx0, cx1]) b.box(x - 0.07, CROWN.y0, z - 0.05, x + 0.07, CROWN.y1, z + 0.05, YELLOW, 1)
  }
  // The deck's front edge and each stair nose.
  b.box(X(PLATFORM.u1), DECK_Y - 0.12, PLATFORM.v1 + 0.0, X(PLATFORM.u0), DECK_Y - 0.04, PLATFORM.v1 + 0.04, ORANGE, 0)
  const tread = (STAIR.v1 - STAIR.v0) / STAIR.steps
  for (let k = 0; k < STAIR.steps; k += 1) {
    const top = DECK_Y - ((k + 1) * DECK_Y) / (STAIR.steps + 1)
    const z = STAIR.v0 + (k + 1) * tread
    b.box(X(STAIR.u1), top - 0.06, z, X(STAIR.u0), top - 0.01, z + 0.03, YELLOW, 0)
  }
  // A ring round the ball, and the arch's outline.
  const bz = (BODY.v0 - 0.2 - 0.85) / 2
  const segments = 20
  for (let k = 0; k < segments; k += 1) {
    const a0 = (k / segments) * Math.PI * 2
    const a1 = ((k + 1) / segments) * Math.PI * 2
    const r = BALL.r + 0.12
    b.beam([Math.cos(a0) * r, BALL.y, bz + Math.sin(a0) * r], [Math.cos(a1) * r, BALL.y, bz + Math.sin(a1) * r], 0.12, ORANGE, 1)
  }
  const ax0 = X(STAIR.u1) - ARCH.overhang
  const ax1 = X(STAIR.u0) + ARCH.overhang
  for (const y of [ARCH.y0 - 0.16, ARCH.y1 + 0.16]) b.box(ax0, y - 0.04, STAIR.v1 + 0.02, ax1, y + 0.04, STAIR.v1 + 0.06, YELLOW, 0)
  // Chase lights round the back name board, in its border: a light runs round
  // it after dark (aChase is the distance round, 0 to 1).
  {
    const hw = BACK_SIGN.w / 2 + BACK_BOARD.pad / 2
    const hh = BACK_SIGN.h / 2 + BACK_BOARD.pad / 2
    const y0 = BACK_SIGN.y - hh
    const y1 = BACK_SIGN.y + hh
    const corners: [number, number][] = [
      [hw, y0],
      [-hw, y0],
      [-hw, y1],
      [hw, y1],
      [hw, y0],
    ]
    const perimeter = 4 * hw + 4 * hh
    const t = 0.07
    const z0 = BACK_BOARD.z0 - 0.07
    const z1 = BACK_BOARD.z0
    let run = 0
    for (let k = 0; k < 4; k += 1) {
      const [ax, ay] = corners[k]
      const [bx, by] = corners[k + 1]
      const len = Math.hypot(bx - ax, by - ay)
      const n = Math.max(1, Math.round(len / 0.55))
      for (let j = 0; j < n; j += 1) {
        const s0 = (j / n) * len + 0.05
        const s1 = ((j + 1) / n) * len - 0.05
        const px0 = ax + ((bx - ax) * s0) / len
        const py0 = ay + ((by - ay) * s0) / len
        const px1 = ax + ((bx - ax) * s1) / len
        const py1 = ay + ((by - ay) * s1) / len
        const chase = (run + (s0 + s1) / 2) / perimeter
        b.box(Math.min(px0, px1) - t, Math.min(py0, py1) - t, z0, Math.max(px0, px1) + t, Math.max(py0, py1) + t, z1, j % 2 === 0 ? YELLOW : ORANGE, chase, false)
      }
      run += len
    }
  }
  return b.build(false, true)
}

/* --------------------------------------------------------------- signs --- */

/**
 * The atlas the signs read (painted by `FlashTower.tsx`, 1024 x 1024):
 *   NAME     the one-line "FLASH TOWER", the top quarter (crown and arch)
 *   BLOCK    the two-line FLASH / TOWER for the back board, 1024 x 480
 *   DIGITS   1-8, eight 128 px cells in a row under it
 * UV v runs up from the bottom of the canvas (three's flipY), so the regions
 * are given in canvas pixels and converted here.
 *
 * WHY THE F WENT MISSING (2026-12-25). The name was painted at 150 px Arial
 * Black, centred, with no fit: "FLASH TOWER" is 1200 px wide at that size,
 * so on a 1024 px atlas the F (and the R) ran off the canvas's left (right)
 * edge, under the border and the lightning bolts; the crown and the arch read
 * "LASH TOWE". The arch's posts also stood in front of both ends of its board.
 * Now every letter is laid out here, in its own cell inside its region, and
 * the painter fits each glyph (stroke and all) into its cell.
 */
export const ATLAS = 1024
export const NAME_PX = { x: 0, y: 0, w: 1024, h: 256 } as const
export const BLOCK_PX = { x: 0, y: 256, w: 1024, h: 480 } as const
export const DIGITS_PX = { x: 0, y: 736, w: 1024, h: 128 } as const

/** A box in atlas pixels (x right, y down). */
export interface PxBox {
  x: number
  y: number
  w: number
  h: number
}

/** One letter's cell, atlas pixels: its glyph, stroke and all, is painted inside it. */
export interface LetterCell extends PxBox {
  ch: string
  /** 0 for the top line, 1 for the next. */
  line: number
}

/** Arial Black's advance widths (em), measured in Chrome; other fonts are fitted to the same cells. */
const ADVANCE_EM: Readonly<Record<string, number>> = {
  ' ': 0.333,
  A: 0.778,
  E: 0.722,
  F: 0.667,
  H: 0.833,
  L: 0.667,
  O: 0.833,
  R: 0.778,
  S: 0.722,
  T: 0.722,
  W: 1.0,
}
/** Cap height (em), the outline's width (em), and the gap between letters (em). */
export const SIGN_FONT = { capEm: 0.719, strokeEm: 0.1, trackEm: 0.05 } as const

/**
 * Lay out `lines` in `box`: one font size for every line (the widest line
 * fits the width, every line fits its share of the height), each line
 * centred, each letter in a cell `advance + stroke` wide and `cap + stroke`
 * tall. Spaces take room but get no cell.
 */
export function layoutLetters(
  lines: readonly string[],
  box: PxBox,
  margin: { x: number; y: number; gap: number },
  fill = 0.9,
): { font: number; cells: LetterCell[] } {
  const { capEm, strokeEm, trackEm } = SIGN_FONT
  const em = (line: string) =>
    [...line].reduce((sum, ch) => sum + (ADVANCE_EM[ch] ?? 0.8) + strokeEm, 0) + (line.length - 1) * trackEm
  const widest = Math.max(...lines.map(em))
  const rowH = (box.h - 2 * margin.y - (lines.length - 1) * margin.gap) / lines.length
  const font = Math.floor(Math.min((box.w - 2 * margin.x) / widest, (rowH * fill) / (capEm + strokeEm)))
  const cells: LetterCell[] = []
  lines.forEach((line, row) => {
    let x = box.x + (box.w - em(line) * font) / 2
    const h = (capEm + strokeEm) * font
    const y = box.y + margin.y + row * (rowH + margin.gap) + (rowH - h) / 2
    for (const ch of line) {
      const w = ((ADVANCE_EM[ch] ?? 0.8) + strokeEm) * font
      if (ch !== ' ') cells.push({ ch, line: row, x, y, w, h })
      x += w + trackEm * font
    }
  })
  return { font, cells }
}

/**
 * The tower's logo, a zig-zag lightning bolt (the "flash"), as a filled
 * polygon in a unit box (x right, y down), painted into the atlas: the same
 * everywhere, no emoji font. The owner, 2026-12-25: "use the symbol of flash".
 */
export const BOLT_SHAPE: readonly (readonly [number, number])[] = [
  [0.708, 0],
  [0, 0.534],
  [0.5, 0.534],
  [0.167, 1],
  [1, 0.409],
  [0.5, 0.409],
]

/** The back board's words, top line first. */
export const BLOCK_LINES = ['FLASH', 'TOWER'] as const
/** A big bolt either side of the two lines, the full height of the board. */
export const BLOCK_BOLTS: readonly PxBox[] = [
  { x: BLOCK_PX.x + 16, y: BLOCK_PX.y + 40, w: 112, h: BLOCK_PX.h - 80 },
  { x: BLOCK_PX.x + BLOCK_PX.w - 128, y: BLOCK_PX.y + 40, w: 112, h: BLOCK_PX.h - 80 },
]
export const blockLayout = () => layoutLetters(BLOCK_LINES, BLOCK_PX, { x: 136, y: 36, gap: 30 })

/** The one-line name (crown, arch), with a bolt either side, inside the border. */
export const NAME_BOLTS: readonly PxBox[] = [
  { x: NAME_PX.x + 26, y: NAME_PX.y + 36, w: 56, h: NAME_PX.h - 72 },
  { x: NAME_PX.x + NAME_PX.w - 82, y: NAME_PX.y + 36, w: 56, h: NAME_PX.h - 72 },
]
export const nameLayout = () => layoutLetters(['FLASH TOWER'], NAME_PX, { x: 96, y: 34, gap: 0 }, 0.82)

export function uvOf(px: PxBox): [number, number, number, number] {
  return [px.x / ATLAS, 1 - (px.y + px.h) / ATLAS, (px.x + px.w) / ATLAS, 1 - px.y / ATLAS]
}

function digitUv(d: number): [number, number, number, number] {
  const w = DIGITS_PX.w / SEAT_COUNT
  return uvOf({ x: DIGITS_PX.x + d * w, y: DIGITS_PX.y, w, h: DIGITS_PX.h })
}

/** A sign plane facing +z (front) or -z (back), centred at (x, y, z), w x h. */
function plane(b: Builder, x: number, y: number, z: number, w: number, h: number, back: boolean, uv: readonly number[]): void {
  const hw = w / 2
  const hh = h / 2
  if (!back) {
    b.quad([x - hw, y - hh, z], [x + hw, y - hh, z], [x + hw, y + hh, z], [x - hw, y + hh, z], '#ffffff', 0, uv)
  } else {
    // Seen from behind (-z), the text's left is at +x.
    b.quad([x + hw, y - hh, z], [x - hw, y - hh, z], [x - hw, y + hh, z], [x + hw, y + hh, z], '#ffffff', 0, uv)
  }
}

/**
 * Every name sign, model frame: centre, size, which way it faces (+1 = +z,
 * -1 = -z) and its atlas region. Each stands 6 cm off what it is mounted on
 * (no z-fighting at 300 m with a 0.1 m near plane).
 */
export interface SignPlane {
  id: string
  x: number
  y: number
  z: number
  w: number
  h: number
  facing: 1 | -1
  px: PxBox
}

export function namePlanes(): SignPlane[] {
  const w = BODY.u1 - BODY.u0 + 0.4
  // 3.2 m of the crown's 4 m: clear of its light outline and the track stops.
  const h = 3.2
  const y = (CROWN.y0 + CROWN.y1) / 2
  const aw = STAIR.u1 - STAIR.u0 + 2 * ARCH.overhang - 0.1
  const ay = (ARCH.y0 + ARCH.y1) / 2
  const ah = ARCH.y1 - ARCH.y0
  return [
    { id: 'crown-front', x: 0, y, z: -0.85 + 0.06, w, h, facing: 1, px: NAME_PX },
    { id: 'crown-back', x: 0, y, z: BODY.v0 - 0.2 - 0.06, w, h, facing: -1, px: NAME_PX },
    { id: 'back-board', x: 0, y: BACK_SIGN.y, z: BACK_SIGN.z, w: BACK_SIGN.w, h: BACK_SIGN.h, facing: -1, px: BLOCK_PX },
    { id: 'arch-front', x: 0, y: ay, z: STAIR.v1 + 0.02 + 0.06, w: aw, h: ah, facing: 1, px: NAME_PX },
    { id: 'arch-back', x: 0, y: ay, z: STAIR.v1 - 0.2 - 0.06, w: aw, h: ah, facing: -1, px: NAME_PX },
  ]
}

export function buildSignGeometry(): BufferGeometry {
  const b = new Builder()
  for (const s of namePlanes()) plane(b, s.x, s.y, s.z, s.w, s.h, s.facing < 0, uvOf(s.px))
  // Bay numbers on the gate rail, facing the walkway.
  for (let i = 0; i < SEAT_COUNT; i += 1) {
    plane(b, X(SEAT_U[i]), DECK_Y + 1.32, GATE_V + 0.075, 0.42, 0.42, false, digitUv(i))
  }
  return b.build(true)
}

/** World-free numbers the component needs to place the number plates' backing. */
export const NUMBER_PLATE_Y = DECK_Y + 1.32

/* -------------------------------------------------------------- the seat --- */

/** Where the restraint's hinge is over the seat's base, model frame. */
export const HINGE = { y: 1.2, z: -0.12 } as const

export function buildSeatGeometry(): BufferGeometry {
  const b = new Builder()
  // Carriage, round the two rails.
  b.box(-0.6, 0, RAIL.v - 0.2, 0.6, 1.5, RAIL.v + 0.1, ORANGE, 0, false)
  for (const s of [-1, 1]) {
    for (const y of [0.15, 1.25]) b.cbox(s * RAIL.du, y, RAIL.v, 0.26, 0.22, 0.3, DARK)
  }
  // Shell: back, headrest, pan, bolsters.
  b.box(-0.31, 0.3, -0.22, 0.31, 1.05, -0.06, YELLOW, 0, false)
  b.box(-0.24, 1.05, -0.2, 0.24, 1.32, -0.06, YELLOW_DEEP, 0, false)
  b.box(-0.3, 0.34, -0.06, 0.3, 0.46, 0.5, YELLOW, 0, false)
  for (const s of [-1, 1]) b.box(s * 0.3 - 0.04, 0.34, -0.2, s * 0.3 + 0.04, 0.62, 0.42, YELLOW_DEEP, 0, false)
  // Frame under the pan and the footrest.
  b.box(-0.08, 0.0, -0.06, 0.08, 0.34, 0.36, DARK, 0, false)
  b.box(-0.3, 0.0, 0.36, 0.3, 0.06, 0.6, DARK, 0, false)
  return b.build()
}

/** The restraint, LOWERED, origin at its hinge (`HINGE`): pads over the shoulders down to a lap bar. */
export function buildRestraintGeometry(): BufferGeometry {
  const b = new Builder()
  for (const s of [-1, 1]) {
    b.beam([s * 0.16, 0.02, 0.0], [s * 0.17, -0.12, 0.28], 0.12, ORANGE)
    b.beam([s * 0.17, -0.12, 0.28], [s * 0.15, -0.5, 0.42], 0.12, ORANGE)
  }
  b.beam([-0.24, -0.52, 0.44], [0.24, -0.52, 0.44], 0.1, ORANGE)
  b.beam([0, -0.52, 0.44], [0, -0.6, 0.48], 0.08, DARK)
  b.beam([-0.22, 0.03, -0.02], [0.22, 0.03, -0.02], 0.1, DARK)
  return b.build()
}

/** The restraint's turn when raised, radians about +x (up and back over the headrest). */
export const RESTRAINT_OPEN = -1.75

/** A bay lamp: a small rounded box, facing the walkway. */
export function buildLampGeometry(): BufferGeometry {
  const b = new Builder()
  b.cbox(0, 0, 0, 0.16, 0.16, 0.1, '#ffffff')
  return b.build()
}

/** Where a seat's bay lamp sits, model frame, for seat `i`. */
export function lampPosition(i: number): readonly [number, number, number] {
  return [X(SEAT_U[i]), DECK_Y + 1.62, GATE_V + 0.03]
}

/** Seat `i`'s carriage origin, model frame, at lift `l`. */
export function seatModelX(i: number): number {
  return X(SEAT_U[i])
}
