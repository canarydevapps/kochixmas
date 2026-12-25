/**
 * The canal railing and its fingerposts, as geometry.
 *
 * TWO MESHES, TWO DRAW CALLS:
 *
 *   iron    every railing post, rail and baluster, every fingerpost's post,
 *           finial, arm board, pointed tip and the gold chevron painted on
 *           each tip -- one vertex-coloured, non-indexed geometry;
 *   faces   the painted lettering, one quad per arm per side, UV-mapped into
 *           ONE canvas atlas (`paintSignAtlas`).
 *
 * Built at world coordinates from `bankRailPlan.ts`, so neither mesh needs a
 * transform and neither can drift from the solids navigation lays.
 *
 * Both faces of an arm read left to right for whoever is looking at them --
 * each quad's u runs along its own viewer's right -- so the two faces share
 * one atlas cell. The direction is told by the board itself: a pointed tip
 * with a gold chevron on it, the way a fingerpost does it.
 */

import { BufferGeometry, Color, Float32BufferAttribute } from 'three'

import {
  RAIL_DIMENSIONS,
  SIGN_DIMENSIONS,
  formatDistance,
  type BankRailPlan,
  type SignArm,
  type Vec2,
} from './bankRailPlan'

/** The promenade railing's steel (`walkway/furniture` PALETTE.railing). */
const IRON = '#4a4e55'
const IRON_DARK = '#33363b'
/** Board edges and the tip, matched to the painted face's ground. */
const BOARD = '#123f4a'
const GOLD = '#ffd98a'

/* ------------------------------------------------------------- writer --- */

class Writer {
  readonly position: number[] = []
  readonly normal: number[] = []
  readonly color: number[] = []
  readonly uv: number[] = []
  private readonly c = new Color()

  /** A convex planar quad a-b-c-d, counter-clockwise seen from `n`. */
  quad(
    a: readonly number[],
    b: readonly number[],
    c: readonly number[],
    d: readonly number[],
    n: readonly number[],
    colour: string,
    uv?: readonly [number, number, number, number],
  ): void {
    this.tri(a, b, c, n, colour)
    this.tri(a, c, d, n, colour)
    if (uv) {
      const [u0, v0, u1, v1] = uv
      // a = left-bottom, b = right-bottom, c = right-top, d = left-top.
      this.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1)
    }
  }

  /**
   * One triangle facing `n`. The winding is put right here rather than at
   * every call site: if a-b-c turns clockwise seen from `n`, b and c swap, so
   * a single-sided material always sees the face it should.
   */
  tri(a: readonly number[], b: readonly number[], c: readonly number[], n: readonly number[], colour: string): void {
    const e1x = b[0] - a[0]
    const e1y = b[1] - a[1]
    const e1z = b[2] - a[2]
    const e2x = c[0] - a[0]
    const e2y = c[1] - a[1]
    const e2z = c[2] - a[2]
    const cx = e1y * e2z - e1z * e2y
    const cy = e1z * e2x - e1x * e2z
    const cz = e1x * e2y - e1y * e2x
    const order = cx * n[0] + cy * n[1] + cz * n[2] < 0 ? [a, c, b] : [a, b, c]
    this.c.set(colour)
    for (const p of order) {
      this.position.push(p[0], p[1], p[2])
      this.normal.push(n[0], n[1], n[2])
      this.color.push(this.c.r, this.c.g, this.c.b)
    }
  }

  /**
   * A box standing on its centre (cx, cy, cz), long axis along (ux, uz) in
   * plan. `hu` along, `hv` across, `hy` up: half extents. No bottom face; the
   * top only when `top`.
   */
  box(
    cx: number,
    cy: number,
    cz: number,
    ux: number,
    uz: number,
    hu: number,
    hv: number,
    hy: number,
    colour: string,
    top = true,
    ends = true,
  ): void {
    const vx = -uz
    const vz = ux
    const p = (su: number, sv: number, sy: number) => [
      cx + ux * hu * su + vx * hv * sv,
      cy + hy * sy,
      cz + uz * hu * su + vz * hv * sv,
    ]
    // +v side and -v side.
    this.quad(p(1, 1, -1), p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), [vx, 0, vz], colour)
    this.quad(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1), [-vx, 0, -vz], colour)
    if (ends) {
      this.quad(p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1), [ux, 0, uz], colour)
      this.quad(p(-1, 1, -1), p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), [-ux, 0, -uz], colour)
    }
    if (top) this.quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), [0, 1, 0], colour)
  }

  geometry(withUv: boolean): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.position, 3))
    g.setAttribute('normal', new Float32BufferAttribute(this.normal, 3))
    if (withUv) g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    else g.setAttribute('color', new Float32BufferAttribute(this.color, 3))
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }
}

/* ------------------------------------------------------------ the arms --- */

/** Where one arm's board is, in world terms. */
type ArmFrame = {
  /** Board centre. */
  cx: number
  cy: number
  cz: number
  /** Unit direction the arm points. */
  dx: number
  dz: number
  /** Unit normal of the face that looks inland. */
  nx: number
  nz: number
}

function armFrames(sign: BankRailPlan['signs'][number]): ArmFrame[] {
  const D = SIGN_DIMENSIONS
  return sign.arms.map((arm, i) => {
    const [dx, dz] = arm.dir
    let nx = -dz
    let nz = dx
    if (nx * sign.inland[0] + nz * sign.inland[1] < 0) {
      nx = -nx
      nz = -nz
    }
    const reach = D.postWidth / 2 + D.armGap + D.armLength / 2
    return { cx: sign.x + dx * reach, cy: D.armY[i] ?? D.armY[D.armY.length - 1], cz: sign.z + dz * reach, dx, dz, nx, nz }
  })
}

/* -------------------------------------------------------------- the iron --- */

/** The railing and the fingerposts' structure: one vertex-coloured geometry. */
export function buildBankRailGeometry(plan: BankRailPlan): BufferGeometry {
  const w = new Writer()
  const R = RAIL_DIMENSIONS

  for (const run of plan.runs) {
    const posts = run.posts
    for (let i = 0; i + 1 < posts.length; i += 1) {
      const a = posts[i]
      const b = posts[i + 1]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (len < 1e-4) continue
      const ux = (b[0] - a[0]) / len
      const uz = (b[1] - a[1]) / len
      const mx = (a[0] + b[0]) / 2
      const mz = (a[1] + b[1]) / 2
      // Rails run post centre to post centre (their ends hidden in the posts).
      const half = len / 2
      w.box(mx, R.topRail.y, mz, ux, uz, half, R.topRail.d / 2, R.topRail.h / 2, IRON, true, false)
      w.box(mx, R.midRail.y, mz, ux, uz, half, R.midRail.d / 2, R.midRail.h / 2, IRON, true, false)
      w.box(mx, R.kickRail.y, mz, ux, uz, half, R.kickRail.d / 2, R.kickRail.h / 2, IRON, true, false)
      // Balusters, evenly between the two posts.
      const bars = Math.max(0, Math.round(len / R.balusterPitch) - 1)
      const y0 = R.kickRail.y
      const y1 = R.topRail.y
      for (let k = 1; k <= bars; k += 1) {
        const t = k / (bars + 1)
        w.box(
          a[0] + (b[0] - a[0]) * t,
          (y0 + y1) / 2,
          a[1] + (b[1] - a[1]) * t,
          ux,
          uz,
          R.balusterWidth / 2,
          R.balusterWidth / 2,
          (y1 - y0) / 2,
          IRON,
          false,
        )
      }
    }
    // Posts, squared to the line, with a cap.
    for (let i = 0; i < posts.length; i += 1) {
      const p = posts[i]
      const q = posts[Math.min(posts.length - 1, i + 1)]
      const o = posts[Math.max(0, i - 1)]
      const dx = q[0] - o[0]
      const dz = q[1] - o[1]
      const len = Math.hypot(dx, dz) || 1
      const ux = dx / len
      const uz = dz / len
      const end = i === 0 || i === posts.length - 1
      const h = R.height + (end ? 0.08 : 0)
      const pw = R.postWidth * (end ? 1.4 : 1)
      w.box(p[0], h / 2, p[1], ux, uz, pw / 2, pw / 2, h / 2, IRON_DARK)
      w.box(p[0], h + 0.02, p[1], ux, uz, pw * 0.75, pw * 0.75, 0.02, IRON_DARK)
    }
  }

  /* --- fingerposts --- */
  const D = SIGN_DIMENSIONS
  for (const sign of plan.signs) {
    const [ix, iz] = sign.inland
    // Post squared to the bank.
    w.box(sign.x, D.postHeight / 2, sign.z, -iz, ix, D.postWidth / 2, D.postWidth / 2, D.postHeight / 2, IRON_DARK)
    w.box(sign.x, D.postHeight + 0.04, sign.z, -iz, ix, D.postWidth * 0.85, D.postWidth * 0.85, 0.04, GOLD)
    w.box(sign.x, D.postHeight + 0.14, sign.z, -iz, ix, 0.035, 0.035, 0.06, GOLD)
    // A collar at the foot.
    w.box(sign.x, 0.09, sign.z, -iz, ix, D.postWidth * 0.9, D.postWidth * 0.9, 0.09, IRON_DARK)

    for (const f of armFrames(sign)) {
      const hu = D.armLength / 2
      const hv = D.armThickness / 2
      const hy = D.armHeight / 2
      // The board.
      w.box(f.cx, f.cy, f.cz, f.dx, f.dz, hu, hv, hy, BOARD)
      // The pointed tip: a wedge from the board's outer end.
      const ex = f.cx + f.dx * hu
      const ez = f.cz + f.dz * hu
      const tx = ex + f.dx * D.tipLength
      const tz = ez + f.dz * D.tipLength
      const top = f.cy + hy
      const bot = f.cy - hy
      for (const side of [1, -1] as const) {
        const ox = f.nx * hv * side
        const oz = f.nz * hv * side
        const n = [f.nx * side, 0, f.nz * side]
        // Counter-clockwise seen from n.
        if (side === 1) w.tri([ex + ox, bot, ez + oz], [tx + ox, f.cy, tz + oz], [ex + ox, top, ez + oz], n, BOARD)
        else w.tri([ex + ox, bot, ez + oz], [ex + ox, top, ez + oz], [tx + ox, f.cy, tz + oz], n, BOARD)
        // The gold chevron on this face of the tip, a hair proud of it.
        const g = 0.004 * side
        const gx = f.nx * g
        const gz = f.nz * g
        const inset = 0.07
        const cxB = ex - f.dx * 0.05
        const czB = ez - f.dz * 0.05
        const tipX = tx - f.dx * inset
        const tipZ = tz - f.dz * inset
        const a = [cxB + ox + gx, bot + inset, czB + oz + gz]
        const b = [tipX + ox + gx, f.cy, tipZ + oz + gz]
        const c = [cxB + ox + gx, top - inset, czB + oz + gz]
        if (side === 1) w.tri(a, b, c, n, GOLD)
        else w.tri(a, c, b, n, GOLD)
      }
      // The two slanted edges of the tip.
      for (const ySign of [1, -1] as const) {
        const yE = ySign > 0 ? top : bot
        const sx = f.nx * hv
        const sz = f.nz * hv
        const p0 = [ex + sx, yE, ez + sz]
        const p1 = [ex - sx, yE, ez - sz]
        const p2 = [tx - sx, f.cy, tz - sz]
        const p3 = [tx + sx, f.cy, tz + sz]
        // Outward normal of the slant: along +d and +-y.
        const l = Math.hypot(hy, D.tipLength) || 1
        const n = [(f.dx * hy) / l, (ySign * D.tipLength) / l, (f.dz * hy) / l]
        if (ySign > 0) w.quad(p1, p0, p3, p2, n, BOARD)
        else w.quad(p0, p1, p2, p3, n, BOARD)
      }
    }
  }

  return w.geometry(false)
}

/* ----------------------------------------------------------- the faces --- */

/** Atlas layout: cells of CELL_W x CELL_H pixels, COLUMNS across. */
export const ATLAS = { cellW: 512, cellH: 128, columns: 2, gutter: 4 } as const

/** What one atlas cell says. */
export type SignCell = {
  readonly primary: string
  readonly primaryDistance: string
  readonly secondary: string | null
  readonly secondaryDistance: string | null
}

export function cellOf(arm: SignArm): SignCell {
  return {
    primary: arm.primary.name,
    primaryDistance: formatDistance(arm.primary.distance),
    secondary: arm.secondary?.name ?? null,
    secondaryDistance: arm.secondary ? formatDistance(arm.secondary.distance) : null,
  }
}

/** Every arm's cell, in plan order (sign by sign, arm by arm). */
export function signCells(plan: BankRailPlan): SignCell[] {
  return plan.signs.flatMap((sign) => sign.arms.map(cellOf))
}

export function atlasSize(cells: number): { width: number; height: number; rows: number } {
  const rows = Math.max(1, Math.ceil(cells / ATLAS.columns))
  return { width: ATLAS.cellW * ATLAS.columns, height: ATLAS.cellH * rows, rows }
}

/** The painted lettering: one quad per arm per side, UVs into the atlas. */
export function buildSignFaceGeometry(plan: BankRailPlan): BufferGeometry {
  const w = new Writer()
  const D = SIGN_DIMENSIONS
  const total = plan.signs.reduce((n, s) => n + s.arms.length, 0)
  const { width, height } = atlasSize(total)
  let cell = 0
  for (const sign of plan.signs) {
    for (const f of armFrames(sign)) {
      const col = cell % ATLAS.columns
      const row = Math.floor(cell / ATLAS.columns)
      cell += 1
      const g = ATLAS.gutter
      const u0 = (col * ATLAS.cellW + g) / width
      const u1 = ((col + 1) * ATLAS.cellW - g) / width
      // Canvas rows run down; texture v runs up (flipY).
      const v1 = 1 - (row * ATLAS.cellH + g) / height
      const v0 = 1 - ((row + 1) * ATLAS.cellH - g) / height
      const hu = D.armLength / 2 - 0.03
      const hy = D.armHeight / 2 - 0.03
      for (const side of [1, -1] as const) {
        // This face looks along n; its viewer looks along -n, and the
        // viewer's right is (n.z, -n.x).
        const nx = f.nx * side
        const nz = f.nz * side
        const rx = nz
        const rz = -nx
        const off = D.armThickness / 2 + 0.003
        const cx = f.cx + nx * off
        const cz = f.cz + nz * off
        const lb = [cx - rx * hu, f.cy - hy, cz - rz * hu]
        const rb = [cx + rx * hu, f.cy - hy, cz + rz * hu]
        const rt = [cx + rx * hu, f.cy + hy, cz + rz * hu]
        const lt = [cx - rx * hu, f.cy + hy, cz - rz * hu]
        w.quad(lb, rb, rt, lt, [nx, 0, nz], '#ffffff', [u0, v0, u1, v1])
      }
    }
  }
  return w.geometry(true)
}

/** Points of every arm's tip, for tests: where the board points to. */
export function armTips(plan: BankRailPlan): { sign: string; tip: Vec2 }[] {
  const D = SIGN_DIMENSIONS
  return plan.signs.flatMap((sign) =>
    armFrames(sign).map((f) => ({
      sign: sign.id,
      tip: [f.cx + f.dx * (D.armLength / 2 + D.tipLength), f.cz + f.dz * (D.armLength / 2 + D.tipLength)] as Vec2,
    })),
  )
}

/** Paint the atlas. Null outside a browser. */
export function paintSignAtlas(cells: readonly SignCell[]): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const { width, height, rows } = atlasSize(cells.length)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = BOARD
  ctx.fillRect(0, 0, width, height)
  const font = '"Segoe UI", "Noto Sans", sans-serif'
  cells.forEach((cell, i) => {
    const col = i % ATLAS.columns
    const row = Math.floor(i / ATLAS.columns)
    if (row >= rows) return
    const x0 = col * ATLAS.cellW
    const y0 = row * ATLAS.cellH
    const W = ATLAS.cellW
    const H = ATLAS.cellH
    ctx.save()
    ctx.translate(x0, y0)
    // A thin gold keyline, like the landing's board.
    ctx.strokeStyle = GOLD
    ctx.globalAlpha = 0.55
    ctx.lineWidth = 4
    ctx.strokeRect(10, 9, W - 20, H - 18)
    ctx.globalAlpha = 1
    ctx.textBaseline = 'middle'
    const pad = 26
    const two = cell.secondary !== null
    const y1 = two ? 46 : H / 2
    // Distance first, so the name knows how much room it has.
    ctx.font = `700 ${two ? 40 : 46}px ${font}`
    ctx.fillStyle = GOLD
    ctx.textAlign = 'right'
    ctx.fillText(cell.primaryDistance, W - pad, y1)
    const dW = ctx.measureText(cell.primaryDistance).width
    ctx.fillStyle = '#ffeec6'
    ctx.textAlign = 'left'
    ctx.fillText(cell.primary, pad, y1, W - pad * 2 - dW - 16)
    if (two && cell.secondary !== null && cell.secondaryDistance !== null) {
      ctx.font = `600 29px ${font}`
      ctx.fillStyle = '#cfe9ef'
      ctx.textAlign = 'right'
      ctx.fillText(cell.secondaryDistance, W - pad, 92)
      const sW = ctx.measureText(cell.secondaryDistance).width
      ctx.textAlign = 'left'
      ctx.fillText(cell.secondary, pad, 92, W - pad * 2 - sW - 16)
    }
    ctx.restore()
  })
  return canvas
}

/** Triangles in a non-indexed geometry. */
export function triangleCount(geometry: BufferGeometry): number {
  return geometry.getAttribute('position').count / 3
}
