/**
 * A tiny mesh builder for the carnival: flat-shaded boxes, cylinders, cones,
 * bulbs, flags and textured quads, all pushed into ONE vertex stream so each
 * rigid part of the fair is one geometry and one draw call.
 *
 * Per vertex, besides position / normal / colour / uv:
 *   aGlow   how strongly it lights itself (0 painted wood, ~1 a bulb, ~0.9 a sign)
 *   aChase  the phase of the gentle chase that runs along strings of bulbs
 *   aKind   for kind-merged instanced meshes: -1 always drawn, else drawn only
 *           by instances of that kind (material.ts collapses the rest)
 *   aPaint  1 where an instance's own colour is multiplied in (a car's body)
 *
 * Everything textured samples one atlas (material.ts); untextured faces sample
 * its white corner, `WHITE_UV`.
 */

import { BufferGeometry, Float32BufferAttribute, Matrix4, Vector3, Color } from 'three'

/** The atlas's white corner. */
export const WHITE_UV: readonly [number, number] = [4 / 1024, 1 - 4 / 512]

export type Paint = {
  glow?: number
  chase?: number
  kind?: number
  paint?: number
}

const va = new Vector3()
const vb = new Vector3()
const vc = new Vector3()
const n = new Vector3()
const e1 = new Vector3()
const e2 = new Vector3()
const tmpColor = new Color()

export class MeshBuilder {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly col: number[] = []
  readonly uv: number[] = []
  readonly glow: number[] = []
  readonly chase: number[] = []
  readonly kind: number[] = []
  readonly paint: number[] = []
  /** Applied to every point pushed (a "current transform"). */
  m = new Matrix4()

  get triangles(): number {
    return this.pos.length / 9
  }

  private vert(p: Vector3, c: Color, u: number, v: number, o: Paint): void {
    this.pos.push(p.x, p.y, p.z)
    this.nor.push(n.x, n.y, n.z)
    this.col.push(c.r, c.g, c.b)
    this.uv.push(u, v)
    this.glow.push(o.glow ?? 0)
    this.chase.push(o.chase ?? 0)
    this.kind.push(o.kind ?? -1)
    this.paint.push(o.paint ?? 0)
  }

  /** One triangle, local points through `m`. `uvs` optional (else white). */
  tri(
    a: readonly number[],
    b: readonly number[],
    c: readonly number[],
    color: string | Color,
    o: Paint = {},
    uvs?: readonly (readonly [number, number])[],
  ): void {
    va.set(a[0], a[1], a[2]).applyMatrix4(this.m)
    vb.set(b[0], b[1], b[2]).applyMatrix4(this.m)
    vc.set(c[0], c[1], c[2]).applyMatrix4(this.m)
    e1.subVectors(vb, va)
    e2.subVectors(vc, va)
    n.crossVectors(e1, e2)
    if (n.lengthSq() < 1e-14) return
    n.normalize()
    const col = typeof color === 'string' ? tmpColor.set(color) : color
    const w = WHITE_UV
    this.vert(va, col, uvs ? uvs[0][0] : w[0], uvs ? uvs[0][1] : w[1], o)
    this.vert(vb, col, uvs ? uvs[1][0] : w[0], uvs ? uvs[1][1] : w[1], o)
    this.vert(vc, col, uvs ? uvs[2][0] : w[0], uvs ? uvs[2][1] : w[1], o)
  }

  /** A quad a-b-c-d (counter-clockwise seen from its front). */
  quad(
    a: readonly number[],
    b: readonly number[],
    c: readonly number[],
    d: readonly number[],
    color: string | Color,
    o: Paint = {},
    uvs?: readonly (readonly [number, number])[],
  ): void {
    this.tri(a, b, c, color, o, uvs ? [uvs[0], uvs[1], uvs[2]] : undefined)
    this.tri(a, c, d, color, o, uvs ? [uvs[0], uvs[2], uvs[3]] : undefined)
  }

  /** Both faces of a quad (a flag, a pennant, a thin sign). */
  quad2(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], color: string | Color, o: Paint = {}): void {
    this.quad(a, b, c, d, color, o)
    this.quad(d, c, b, a, color, o)
  }

  /**
   * An axis box centred at (x, y, z) in the current frame, sized (w, h, d),
   * turned `yaw` about y and `pitch` about x first. No bottom face unless asked.
   */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: string | Color, o: Paint = {}, yaw = 0, pitch = 0, bottom = false): void {
    const save = this.m.clone()
    const local = new Matrix4().makeTranslation(x, y, z)
    if (yaw !== 0) local.multiply(new Matrix4().makeRotationY(yaw))
    if (pitch !== 0) local.multiply(new Matrix4().makeRotationX(pitch))
    this.m = save.clone().multiply(local)
    const hx = w / 2
    const hy = h / 2
    const hz = d / 2
    const P = (sx: number, sy: number, sz: number) => [sx * hx, sy * hy, sz * hz]
    this.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), color, o)
    this.quad(P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1), color, o)
    this.quad(P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), color, o)
    this.quad(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), color, o)
    this.quad(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1), color, o)
    if (bottom) this.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), color, o)
    this.m = save
  }

  /**
   * A cylinder or cone frustum along +y from y0 to y1 at (x, z), radii r0 (bottom)
   * and r1 (top). `color` may be a function of the side's index for stripes.
   */
  cylinder(
    x: number,
    z: number,
    y0: number,
    y1: number,
    r0: number,
    r1: number,
    seg: number,
    color: string | Color | ((i: number) => string | Color),
    o: Paint | ((i: number) => Paint) = {},
    cap = true,
  ): void {
    for (let i = 0; i < seg; i += 1) {
      const a0 = (i / seg) * Math.PI * 2
      const a1 = ((i + 1) / seg) * Math.PI * 2
      const c = typeof color === 'function' ? color(i) : color
      const p = typeof o === 'function' ? o(i) : o
      const b0 = [x + Math.cos(a0) * r0, y0, z + Math.sin(a0) * r0]
      const b1 = [x + Math.cos(a1) * r0, y0, z + Math.sin(a1) * r0]
      const t0 = [x + Math.cos(a0) * r1, y1, z + Math.sin(a0) * r1]
      const t1 = [x + Math.cos(a1) * r1, y1, z + Math.sin(a1) * r1]
      this.quad(b1, b0, t0, t1, c, p)
      if (cap && r1 > 0.001) this.tri([x, y1, z], t1, t0, c, p)
    }
  }

  /** A cylinder lying along an arbitrary segment (a rail, a boiler, a wire). */
  tube(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, seg: number, color: string | Color, o: Paint = {}): void {
    const dir = new Vector3(bx - ax, by - ay, bz - az)
    const len = dir.length()
    if (len < 1e-6) return
    dir.normalize()
    const save = this.m.clone()
    const q = new Matrix4().lookAt(new Vector3(0, 0, 0), dir, Math.abs(dir.y) > 0.99 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0))
    // lookAt points -z along dir; we build along +y: rotate +y onto -z first.
    const local = new Matrix4().makeTranslation(ax, ay, az).multiply(q).multiply(new Matrix4().makeRotationX(-Math.PI / 2))
    this.m = save.clone().multiply(local)
    this.cylinder(0, 0, 0, len, r, r, seg, color, o)
    this.m = save
  }

  /** A little bulb: an octahedron of half-size `s`. */
  bulb(x: number, y: number, z: number, s: number, color: string | Color, o: Paint): void {
    const P = [
      [x + s, y, z],
      [x, y + s, z],
      [x - s, y, z],
      [x, y - s, z],
      [x, y, z + s],
      [x, y, z - s],
    ]
    const faces = [
      [0, 1, 4],
      [1, 2, 4],
      [2, 3, 4],
      [3, 0, 4],
      [1, 0, 5],
      [2, 1, 5],
      [3, 2, 5],
      [0, 3, 5],
    ]
    for (const f of faces) this.tri(P[f[0]], P[f[1]], P[f[2]], color, o)
  }

  /** A textured quad (a sign) from pixel box `px` of the atlas, a-b-c-d counter-clockwise from the front. */
  sign(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[], px: { x: number; y: number; w: number; h: number }, o: Paint, mirror = false): void {
    const u0 = px.x / 1024
    const u1 = (px.x + px.w) / 1024
    const v0 = 1 - (px.y + px.h) / 512
    const v1 = 1 - px.y / 512
    const L = mirror ? u1 : u0
    const R = mirror ? u0 : u1
    this.quad(a, b, c, d, '#ffffff', o, [
      [L, v0],
      [R, v0],
      [R, v1],
      [L, v1],
    ])
  }

  build(): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3))
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3))
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    g.setAttribute('aGlow', new Float32BufferAttribute(this.glow, 1))
    g.setAttribute('aChase', new Float32BufferAttribute(this.chase, 1))
    g.setAttribute('aKind', new Float32BufferAttribute(this.kind, 1))
    g.setAttribute('aPaint', new Float32BufferAttribute(this.paint, 1))
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }
}
