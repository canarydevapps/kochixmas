/**
 * The Santa sleigh display's geometry: THREE merged, vertex-coloured meshes.
 *
 *   body  everything matt: Santa, the sleigh's lacquered body and velvet
 *         seat, the gift sack and presents, the two reindeer, the reins and
 *         a few darker grass tufts where the display meets the lawn. One
 *         MeshStandardMaterial, SMOOTH shaded.
 *   gold  the gilt: runners, edge piping, scrolls, struts, buckle, bells,
 *         ribbons. One MeshStandardMaterial with a little metalness and a
 *         soft gold emissive that rises after dark.
 *   glow  the fairy bulbs along the sleigh's edges and on the wreath, and
 *         Rudolph's nose. One unlit MeshBasicMaterial, pushed past the bloom
 *         threshold at night. No real light (a light recompiles every lit
 *         program in the scene).
 *
 * REBUILT 2026-12-25 at the owner's word ("double its height and more, very
 * much more; make it high quality, the edges and all proper"): no boxes. The
 * figure is lathe-, capsule- and swept-tube shapes with smooth normals; the
 * sleigh's sides are bevelled extrusions of a classic scroll-fronted, high-
 * backed profile with gold piping and spiral scrolls; fur, beard and pompom
 * are noise-displaced ("fluffy") surfaces; the reindeer are a proper pair with
 * jointed legs, branching antlers and a harness, Rudolph leading.
 *
 * DESIGN UNITS. Everything below is drawn at the old display's size (Santa's
 * hat about 8 m, the "unit" frame) and the whole is scaled by `SANTA_SCALE`
 * (`site.ts`) as it is built; only the grass tufts are drawn in real metres,
 * so they stay grass-sized.
 *
 * Built in the MODEL FRAME of `site.ts`: metres, y up, Santa facing +z, the
 * reindeer at the viewer's right. No React, so tests can build and measure it.
 * It stands STRAIGHT ON THE GRASS: no fence, no plinth (the owner, 2026-12-25).
 * The runners' undersides and the hooves sit at y = 0.
 */

import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Matrix4,
  Quaternion,
  Shape,
  Vector3,
} from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

import { REINDEER, SANTA_SCALE, SANTA_Z as SANTA_Z_M, SLEIGH_BOX } from './site'

/** Santa's seat line in design units. */
const SANTA_Z = SANTA_Z_M / SANTA_SCALE

type XYZ = readonly [number, number, number]
type Tint = string | ((x: number, y: number, z: number) => string)

/* ------------------------------------------------------------- palette --- */

const RED = '#c8202c'
const LACQUER = '#8e0f1c'
const FUR = '#f6f3ec'
const SKIN = '#f0bf9c'
const ROSY = '#e7867a'
const NOSE = '#e2766a'
const BLACK = '#1b1a1e'
const WHITE = '#ffffff'
const GOLD = '#d8a93e'
const VELVET = '#1f5236'
const SACK = '#8a6440'
const SACK_LIGHT = '#a37b52'
const GREEN = '#2c6a3a'
const BOW = '#d2222c'
const DEER = '#8b5a32'
const DEER_LIGHT = '#dcc39a'
const DEER_MUZZLE = '#b59676'
const DEER_DARK = '#4b3020'
const HOOF = '#211a16'
const ANTLER = '#dcc79c'
const HARNESS = '#b0121d'
const LEATHER = '#5b1a14'
const PRESENTS = ['#2456a6', '#c8202c', '#2f8a4a', '#7a3aa0']
/** Trampled tufts: a shade or two under the lawn's own '#5f7c48' (city/Terrain). */
const TUFTS = ['#4c6a38', '#56743f', '#46612f']

/** The fairy bulbs: mostly warm white, a few coloured. */
const BULBS = ['#fff0c8', '#ffd27a', '#fff0c8', '#ff5a4a', '#fff0c8', '#ffd27a', '#fff0c8', '#62e07c']
/** Rudolph's nose, baked bright so it blooms first. */
const RUDOLPH = '#ff2a1c'

/* ----------------------------------------------------------------- kit --- */

const tmpM = new Matrix4()
const tmpQ = new Quaternion()
const tmpE = new Euler()
const tmpC = new Color()

class Kit {
  private readonly parts: BufferGeometry[] = []
  /** Applied after each part's own transform: the current sub-assembly. */
  frame: Matrix4

  constructor(frame: Matrix4) {
    this.frame = frame.clone()
  }

  /** Runs `draw` with `local` applied inside the current frame. */
  within(local: Matrix4, draw: () => void): void {
    const saved = this.frame
    this.frame = saved.clone().multiply(local)
    draw()
    this.frame = saved
  }

  add(g: BufferGeometry, tint: Tint, pos: XYZ = [0, 0, 0], rot: XYZ = [0, 0, 0], scale: XYZ = [1, 1, 1]): void {
    tmpE.set(rot[0], rot[1], rot[2])
    tmpQ.setFromEuler(tmpE)
    tmpM.compose(new Vector3(...pos), tmpQ, new Vector3(...scale))
    g.applyMatrix4(tmpM)
    this.put(g, tint)
  }

  /** A part already in assembly coordinates. A function tint is read there. */
  put(g: BufferGeometry, tint: Tint): void {
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal') g.deleteAttribute(name)
    }
    if (!g.attributes.normal) g.computeVertexNormals()
    const pos = g.attributes.position
    const colors = new Float32Array(pos.count * 3)
    for (let i = 0; i < pos.count; i += 1) {
      tmpC.set(typeof tint === 'string' ? tint : tint(pos.getX(i), pos.getY(i), pos.getZ(i)))
      colors[i * 3] = tmpC.r
      colors[i * 3 + 1] = tmpC.g
      colors[i * 3 + 2] = tmpC.b
    }
    g.setAttribute('color', new BufferAttribute(colors, 3))
    g.applyMatrix4(this.frame)
    g.clearGroups()
    // Every part must be indexed for the merge; extrusions come unindexed.
    this.parts.push(g.index ? g : mergeVertices(g, 1e-5))
  }

  build(): BufferGeometry {
    const merged = mergeGeometries(this.parts, false)
    for (const p of this.parts) p.dispose()
    this.parts.length = 0
    if (!merged) throw new Error('santa: nothing to merge')
    merged.computeBoundingBox()
    merged.computeBoundingSphere()
    return merged
  }
}

/* -------------------------------------------------------------- shapes --- */

/**
 * A grid surface p(u, v), u around (wrapping if `closedU`), v along. Smooth
 * normals; turned outward by checking one face against `inside(u, v)`.
 * `poles` merges the normals of the first and last rows (a sphere's caps).
 */
function surface(
  us: number,
  vs: number,
  closedU: boolean,
  closedV: boolean,
  f: (u: number, v: number, out: Vector3) => void,
  inside: (u: number, v: number) => Vector3,
  poles = false,
): BufferGeometry {
  const cols = closedU ? us : us + 1
  const rows = closedV ? vs : vs + 1
  const pos = new Float32Array(cols * rows * 3)
  const p = new Vector3()
  for (let i = 0; i < rows; i += 1) {
    for (let j = 0; j < cols; j += 1) {
      f(j / us, i / vs, p)
      pos.set([p.x, p.y, p.z], (i * cols + j) * 3)
    }
  }
  const index: number[] = []
  for (let i = 0; i < vs; i += 1) {
    const i1 = closedV ? (i + 1) % rows : i + 1
    for (let j = 0; j < us; j += 1) {
      const j1 = closedU ? (j + 1) % cols : j + 1
      const a = i * cols + j
      const b = i1 * cols + j
      const c = i * cols + j1
      const d = i1 * cols + j1
      index.push(a, b, c, b, d, c)
    }
  }
  // Orientation: one face in the middle against its inside point.
  const at = (k: number) => new Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2])
  const mi = Math.floor(vs / 2)
  const mj = Math.floor(us / 2)
  const a = at(mi * cols + mj)
  const b = at(((closedV ? (mi + 1) % rows : mi + 1)) * cols + mj)
  const c = at(mi * cols + (closedU ? (mj + 1) % cols : mj + 1))
  const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a))
  if (n.dot(a.clone().sub(inside(mj / us, mi / vs))) < 0) {
    for (let k = 0; k < index.length; k += 3) {
      const t = index[k + 1]
      index[k + 1] = index[k + 2]
      index[k + 2] = t
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  if (poles) {
    const nrm = g.attributes.normal as BufferAttribute
    for (const row of [0, rows - 1]) {
      const sum = new Vector3()
      for (let j = 0; j < cols; j += 1) sum.add(new Vector3().fromBufferAttribute(nrm, row * cols + j))
      sum.normalize()
      for (let j = 0; j < cols; j += 1) nrm.setXYZ(row * cols + j, sum.x, sum.y, sum.z)
    }
  }
  return g
}

/** Cheap smooth 3-D "noise" for fur and fluff: two octaves of sine products. */
function fluff(seed: number, freq: number): (d: Vector3) => number {
  return (d) =>
    Math.sin(d.x * freq + seed) * Math.sin(d.y * freq * 1.3 + seed * 1.7) * Math.sin(d.z * freq * 0.9 + seed * 2.3) +
    0.5 * Math.sin(d.x * freq * 2.1 - seed) * Math.sin(d.y * freq * 2.3 + seed) * Math.sin(d.z * freq * 1.9 + seed * 0.5)
}

/**
 * One knob for the whole display's tessellation: segment counts below are
 * written at full detail and multiplied by this, to hold the triangle budget
 * (under 60k for the lot; `santaSleigh.test.ts`).
 */
const DETAIL = 0.88
const seg = (n: number, min: number) => Math.max(min, Math.round(n * DETAIL))

/** An ellipsoid, optionally fluffed by `amp` (a fraction of its size). */
function ellipsoid(r: XYZ, usFull = 24, vsFull = 16, amp = 0, seed = 1, freq = 6): BufferGeometry {
  const us = seg(usFull, 6)
  const vs = seg(vsFull, 4)
  const noise = fluff(seed, freq)
  const d = new Vector3()
  const centre = new Vector3()
  return surface(
    us,
    vs,
    true,
    false,
    (u, v, out) => {
      const th = u * Math.PI * 2
      const ph = v * Math.PI
      d.set(Math.sin(ph) * Math.sin(th), Math.cos(ph), Math.sin(ph) * Math.cos(th))
      const k = 1 + amp * noise(d)
      out.set(d.x * r[0] * k, d.y * r[1] * k, d.z * r[2] * k)
    },
    () => centre,
    true,
  )
}

/**
 * A tube swept along a smooth curve through `points`, its radius a function
 * of the way along (0..1). Optionally closed into a ring, fluffed, and capped
 * with balls at the ends.
 */
function tube(
  points: readonly XYZ[],
  radius: number | ((t: number) => number),
  opts: { segs?: number; radial?: number; closed?: boolean; caps?: boolean; amp?: number; seed?: number; freq?: number } = {},
): BufferGeometry[] {
  const { closed = false, caps = false, amp = 0, seed = 3, freq = 9 } = opts
  const segs = seg(opts.segs ?? 24, 4)
  const radial = seg(opts.radial ?? 12, 5)
  const r = typeof radius === 'number' ? () => radius : radius
  const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)), closed, 'centripetal')
  const frames = curve.computeFrenetFrames(segs, closed)
  const centres: Vector3[] = []
  for (let i = 0; i <= segs; i += 1) centres.push(curve.getPointAt(i / segs))
  const noise = fluff(seed, freq)
  const d = new Vector3()
  const g = surface(
    radial,
    segs,
    true,
    closed,
    (u, v, out) => {
      const i = Math.round(v * segs)
      const a = u * Math.PI * 2
      const n = frames.normals[i % frames.normals.length]
      const b = frames.binormals[i % frames.binormals.length]
      d.copy(n).multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a))
      const rr = r(v) * (1 + amp * noise(d.clone().add(centres[i])))
      out.copy(centres[i]).addScaledVector(d, rr)
    },
    (_u, v) => centres[Math.round(v * segs)],
  )
  const out = [g]
  if (caps && !closed) {
    for (const t of [0, 1]) {
      const ball = ellipsoid([r(t), r(t), r(t)], Math.max(6, Math.round(radial * 0.75)), Math.max(4, Math.round(radial * 0.4)))
      const c = centres[t === 0 ? 0 : segs]
      ball.translate(c.x, c.y, c.z)
      out.push(ball)
    }
  }
  return out
}

/** Linear interpolation through key radii spaced evenly along 0..1. */
function taper(...keys: number[]): (t: number) => number {
  return (t) => {
    const x = Math.min(0.9999, Math.max(0, t)) * (keys.length - 1)
    const i = Math.floor(x)
    return keys[i] + (keys[i + 1] - keys[i]) * (x - i)
  }
}

/** A bevelled extrusion of `shape`, centred on its depth (local z). */
function slab(shape: Shape, depth: number, bevel: number, curveSegments = 20): BufferGeometry {
  const g = new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments,
  })
  g.translate(0, 0, -depth / 2)
  return g
}

const box = (x: number, y: number, z: number, r = 0.08) => new RoundedBoxGeometry(x, y, z, 1, r)
const ball = (r: number, us = 12, vs = 8) => ellipsoid([r, r, r], us, vs)
const tf = (pos: XYZ, rot: XYZ = [0, 0, 0], s = 1) =>
  new Matrix4().compose(new Vector3(...pos), new Quaternion().setFromEuler(new Euler(...rot)), new Vector3(s, s, s))

function addTube(kit: Kit, tint: Tint, ...args: Parameters<typeof tube>): void {
  for (const g of tube(...args)) kit.put(g, tint)
}

/* -------------------------------------------------------------- sleigh --- */

/** Inner face of each side panel, |x|. */
const SIDE_X = 2.55
const SIDE_DEPTH = 0.2
const SIDE_BEVEL = 0.06

/** The side profile in (z, y): scroll-curled front, armrest, high rolled back. */
function sideProfile(): Shape {
  const s = new Shape()
  s.moveTo(-2.75, 1.1)
  s.lineTo(1.9, 1.1)
  s.quadraticCurveTo(2.85, 1.1, 3.15, 1.9)
  s.bezierCurveTo(3.4, 2.6, 3.45, 3.5, 2.95, 3.75)
  s.bezierCurveTo(2.55, 3.9, 2.15, 3.6, 2.3, 3.25)
  s.quadraticCurveTo(2.2, 2.88, 1.6, 2.85)
  s.lineTo(-0.9, 2.85)
  s.bezierCurveTo(-1.6, 2.85, -2.0, 4.5, -2.65, 4.75)
  s.quadraticCurveTo(-3.3, 4.85, -3.2, 4.3)
  s.bezierCurveTo(-3.05, 3.4, -2.7, 2.2, -2.75, 1.1)
  return s
}

/** A flat spiral in the (z, y) plane: the scroll on a panel's face. */
function spiral(cz: number, cy: number, r0: number, a0: number, turns: number, dir: 1 | -1, x: number): XYZ[] {
  const pts: XYZ[] = []
  const n = 28
  for (let i = 0; i <= n; i += 1) {
    const t = i / n
    const a = a0 + dir * t * turns * Math.PI * 2
    const r = r0 * (1 - 0.82 * t)
    pts.push([x, cy + r * Math.sin(a), cz + r * Math.cos(a)])
  }
  return pts
}

function sleigh(body: Kit, gold: Kit, glow: Kit): void {
  const profile = sideProfile()
  const outline = profile.getSpacedPoints(150)
  outline.pop()
  const face = SIDE_X + SIDE_DEPTH / 2 + SIDE_BEVEL

  for (const s of [-1, 1]) {
    // The side panel: profile in (z, y), extruded across x.
    const side = slab(profile, SIDE_DEPTH, SIDE_BEVEL, 12)
    side.rotateY(-Math.PI / 2)
    side.translate(s * (SIDE_X + SIDE_DEPTH / 2), 0, 0)
    body.put(side, LACQUER)
    // Gold piping round the outer face's edge, and an inset oval.
    const pipe: XYZ[] = outline.map((p) => [s * (face + 0.01), p.y, p.x])
    addTube(gold, GOLD, pipe, 0.065, { segs: 120, radial: 6, closed: true })
    const oval: XYZ[] = []
    for (let i = 0; i < 24; i += 1) {
      const a = (i / 24) * Math.PI * 2
      oval.push([s * (face + 0.01), 2.0 + 0.5 * Math.sin(a), -0.35 + 1.45 * Math.cos(a)])
    }
    addTube(gold, GOLD, oval, 0.05, { segs: 40, radial: 6, closed: true })
    // Scrolls on the front curl and the back roll.
    addTube(gold, GOLD, spiral(2.78, 3.33, 0.4, -0.4, 1.5, 1, s * (face + 0.02)), taper(0.075, 0.05, 0.035), { segs: 36, radial: 6, caps: true })
    addTube(gold, GOLD, spiral(-2.86, 4.38, 0.33, Math.PI + 0.4, 1.4, -1, s * (face + 0.02)), taper(0.07, 0.045, 0.03), { segs: 30, radial: 6, caps: true })
    // A gold holly-leaf star at the oval's heart.
    gold.add(ball(0.16, 12, 8), GOLD, [s * (face + 0.02), 2.0, -0.35], [0, 0, 0], [0.5, 1, 1])

    // Fairy bulbs along the panel's top edge (armrest, scroll and back roll).
    let k = 0
    for (let i = 0; i < outline.length; i += 5) {
      const p = outline[i]
      if (p.y < 2.8) continue
      glow.add(ball(0.075, 6, 4), BULBS[k % BULBS.length], [s * (face + 0.08), p.y + 0.05, p.x])
      k += 1
    }

    // Runners: flat on the grass, curling up and over at the front.
    const x = s * 2.2
    const run: XYZ[] = [
      [x, 0.62, -3.5],
      [x, 0.2, -3.15],
      [x, 0.13, -2.6],
      [x, 0.13, -1.0],
      [x, 0.13, 0.6],
      [x, 0.13, 2.1],
      [x, 0.32, 2.95],
      [x, 0.95, 3.5],
      [x, 1.75, 3.62],
      [x, 2.25, 3.25],
      [x, 2.15, 2.82],
      [x, 1.8, 2.78],
      [x, 1.72, 3.02],
    ]
    const runner = tube(run, taper(0.1, 0.14, 0.14, 0.14, 0.13, 0.1, 0.07), { segs: 72, radial: 8, caps: true })
    // Rest the flat exactly on the grass.
    let low = Infinity
    for (const g of runner) {
      g.computeBoundingBox()
      low = Math.min(low, g.boundingBox!.min.y)
    }
    for (const g of runner) {
      g.translate(0, -low, 0)
      gold.put(g, GOLD)
    }
    // S-curved struts from runner to floor.
    for (const z of [-2.3, -0.4, 1.5]) {
      addTube(gold, GOLD, [[x, 0.2, z], [x * 1.01, 0.5, z + 0.18], [x * 1.02, 0.82, z - 0.15], [x * 1.03, 1.12, z]], 0.075, { segs: 12, radial: 6 })
    }
  }

  // Floor.
  body.add(box(5.0, 0.3, 4.9, 0.1), LACQUER, [0, 1.25, -0.4])

  // The high back: arched, leaning back a little, gold piping on its arch.
  const back = new Shape()
  back.moveTo(-2.45, 0)
  back.lineTo(2.45, 0)
  back.lineTo(2.45, 3.45)
  back.bezierCurveTo(1.6, 3.5, 0.9, 3.95, 0, 3.95)
  back.bezierCurveTo(-0.9, 3.95, -1.6, 3.5, -2.45, 3.45)
  back.closePath()
  const backFrame = tf([0, 1.15, -2.85], [-0.12, 0, 0])
  body.within(backFrame, () => body.put(slab(back, 0.22, 0.06, 12), LACQUER))
  const arch = back.getSpacedPoints(120).filter((p) => p.y > 3.3)
  arch.sort((a, b) => a.x - b.x)
  gold.within(backFrame, () => {
    addTube(gold, GOLD, arch.map((p) => [p.x, p.y + 0.02, 0.17] as XYZ), 0.07, { segs: 40, radial: 6, caps: true })
    addTube(gold, GOLD, arch.map((p) => [p.x, p.y + 0.02, -0.17] as XYZ), 0.07, { segs: 40, radial: 6, caps: true })
  })
  glow.within(backFrame, () => {
    for (let i = 0; i < arch.length; i += 5) glow.add(ball(0.075, 6, 4), BULBS[i % BULBS.length], [arch[i].x, arch[i].y + 0.14, 0])
  })

  // The dash: arched, raked forward, gold-piped, the wreath on its front.
  const dash = new Shape()
  dash.moveTo(-2.45, 0)
  dash.lineTo(2.45, 0)
  dash.lineTo(2.45, 1.35)
  dash.bezierCurveTo(1.3, 1.35, 0.9, 1.7, 0, 1.7)
  dash.bezierCurveTo(-0.9, 1.7, -1.3, 1.35, -2.45, 1.35)
  dash.closePath()
  const dashFrame = tf([0, 1.15, 2.05], [0.3, 0, 0])
  body.within(dashFrame, () => body.put(slab(dash, 0.2, 0.06, 12), LACQUER))
  const rim = dash.getSpacedPoints(100).filter((p) => p.y > 1.2)
  rim.sort((a, b) => a.x - b.x)
  gold.within(dashFrame, () => {
    addTube(gold, GOLD, rim.map((p) => [p.x, p.y + 0.02, 0.15] as XYZ), 0.07, { segs: 36, radial: 6, caps: true })
    addTube(gold, GOLD, [[-2.3, 0.1, 0.17], [0, 0.1, 0.17], [2.3, 0.1, 0.17]], 0.05, { segs: 8, radial: 8, caps: true })
  })
  glow.within(dashFrame, () => {
    for (let i = 0; i < rim.length; i += 5) glow.add(ball(0.075, 6, 4), BULBS[(i + 3) % BULBS.length], [rim[i].x, rim[i].y + 0.14, 0.05])
  })
  // The wreath: a fluffed evergreen ring, red bow, warm bulbs.
  const wreathFrame = tf([0, 0.78, 0.32], [0, 0, 0])
  const dashWreath = dashFrame.clone().multiply(wreathFrame)
  const ring: XYZ[] = []
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2
    ring.push([0.55 * Math.cos(a), 0.55 * Math.sin(a), 0])
  }
  body.within(dashWreath, () => {
    addTube(body, GREEN, ring, 0.2, { segs: 40, radial: 10, closed: true, amp: 0.35, freq: 22, seed: 7 })
    body.add(ellipsoid([0.2, 0.14, 0.08], 12, 8), BOW, [-0.2, -0.58, 0.18], [0, 0, 0.4])
    body.add(ellipsoid([0.2, 0.14, 0.08], 12, 8), BOW, [0.2, -0.58, 0.18], [0, 0, -0.4])
    body.add(ball(0.08, 10, 6), BOW, [0, -0.58, 0.22])
    addTube(body, BOW, [[-0.05, -0.62, 0.2], [-0.15, -0.85, 0.18], [-0.2, -1.0, 0.16]], 0.04, { segs: 8, radial: 6 })
    addTube(body, BOW, [[0.05, -0.62, 0.2], [0.15, -0.85, 0.18], [0.2, -1.0, 0.16]], 0.04, { segs: 8, radial: 6 })
  })
  glow.within(dashWreath, () => {
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * Math.PI * 2 + 0.3
      glow.add(ball(0.07, 8, 6), BULBS[i % BULBS.length], [0.58 * Math.cos(a), 0.58 * Math.sin(a), 0.2])
    }
  })

  // The velvet seat and back cushion, button-tufted.
  body.add(box(4.7, 0.6, 2.75, 0.2), VELVET, [0, 1.68, -1.45])
  body.within(tf([0, 1.15, -2.62], [-0.12, 0, 0]), () => {
    body.add(box(4.6, 2.5, 0.42, 0.18), VELVET, [0, 1.9, 0])
  })
  gold.within(tf([0, 1.15, -2.62], [-0.12, 0, 0]), () => {
    for (const bx of [-1.8, -0.6, 0.6, 1.8]) for (const by of [1.3, 2.4]) gold.add(ball(0.06, 6, 4), GOLD, [bx, by, 0.22])
  })
}

/* --------------------------------------------------------------- santa --- */

/** Torso half-width at height y (lathe profile, design units). */
const TORSO = taper(1.1, 1.45, 1.6, 1.63, 1.56, 1.43, 1.25, 0.95, 0.35)
const TORSO_Y0 = 2.0
const TORSO_Y1 = 5.25
/** The belly's push forward at height y. */
const belly = (y: number) => 0.45 * Math.exp(-(((y - 3.2) / 0.75) ** 2))

/** A point on the coat's surface at height y, angle th (0 = front), pushed out by `out`. */
function coatAt(y: number, th: number, out: number, p: Vector3): Vector3 {
  const r0 = TORSO((y - TORSO_Y0) / (TORSO_Y1 - TORSO_Y0))
  const c = Math.cos(th)
  const front = c > 0 ? belly(y) * c ** 1.5 : 0
  return p.set(Math.sin(th) * (r0 + out), y, SANTA_Z + c * ((r0 + out) * 0.82 + front))
}

function santa(body: Kit, gold: Kit): void {
  const z0 = SANTA_Z
  // The coat: a revolved, pear-bellied torso.
  body.put(
    surface(
      32,
      22,
      true,
      false,
      (u, v, out) => coatAt(TORSO_Y1 - v * (TORSO_Y1 - TORSO_Y0), u * Math.PI * 2, 0, out),
      (_u, v) => new Vector3(0, TORSO_Y1 - v * (TORSO_Y1 - TORSO_Y0), z0),
      true,
    ),
    RED,
  )
  // Fur hem round the bottom, fluffed.
  const hem: XYZ[] = []
  const placket: XYZ[] = []
  const p = new Vector3()
  for (let i = 0; i < 24; i += 1) {
    coatAt(2.3, (i / 24) * Math.PI * 2, 0.06, p)
    hem.push([p.x, p.y, p.z])
  }
  addTube(body, FUR, hem, 0.26, { segs: 48, radial: 10, closed: true, amp: 0.22, freq: 14, seed: 2 })
  for (let y = 2.35; y <= 4.6; y += 0.25) {
    coatAt(y, 0, 0.04, p)
    placket.push([p.x, p.y, p.z])
  }
  addTube(body, FUR, placket, 0.2, { segs: 22, radial: 8, caps: true, amp: 0.2, freq: 14, seed: 5 })
  // The belt: a half-round black band, and its gold buckle.
  body.put(
    surface(
      36,
      5,
      true,
      false,
      (u, v, out) => {
        const a = v * Math.PI
        coatAt(3.25 + 0.2 * Math.cos(a), u * Math.PI * 2, 0.02 + 0.07 * Math.sin(a), out)
      },
      () => new Vector3(0, 3.25, z0),
    ),
    BLACK,
  )
  coatAt(3.25, 0, 0.12, p)
  gold.add(box(0.78, 0.62, 0.1, 0.05), GOLD, [p.x, p.y, p.z + 0.08])
  body.add(box(0.48, 0.34, 0.1, 0.04), BLACK, [p.x, p.y, p.z + 0.12])
  gold.add(box(0.06, 0.3, 0.08, 0.025), GOLD, [p.x + 0.05, p.y, p.z + 0.17])

  // Legs: thighs along the seat, shins down behind the dash, black boots.
  for (const s of [-1, 1]) {
    const x = s * 0.78
    addTube(body, RED, [[x * 0.9, 2.45, z0 + 0.35], [x, 2.55, z0 + 1.25], [x * 1.04, 2.55, z0 + 1.9]], taper(0.66, 0.6, 0.55), { segs: 12, radial: 14, caps: true })
    addTube(body, RED, [[x * 1.04, 2.55, z0 + 1.9], [x * 1.05, 2.1, z0 + 2.15], [x * 1.05, 1.75, z0 + 2.3]], taper(0.52, 0.47, 0.44), { segs: 10, radial: 14, caps: true })
    body.add(new CylinderGeometry(0.47, 0.45, 0.55, 14, 1), BLACK, [x * 1.05, 1.68, z0 + 2.3])
    body.add(ellipsoid([0.44, 0.27, 0.62], 16, 10), BLACK, [x * 1.05, 1.62, z0 + 2.45])
    addTube(body, FUR, ringAround([x * 1.05, 2.0, z0 + 2.3], 0.5), 0.13, { segs: 24, radial: 6, closed: true, amp: 0.25, freq: 16, seed: 9 + s })
  }

  // Arms: one smooth bend from shoulder to wrist, fur cuffs, black mittens.
  for (const s of [-1, 1]) {
    const shoulder: XYZ = [s * 1.28, 4.72, z0 - 0.05]
    const elbow: XYZ = [s * 1.92, 3.78, z0 + 0.45]
    const wrist: XYZ = [s * 1.1, 3.56, z0 + 1.72]
    addTube(body, RED, [shoulder, [s * 1.75, 4.35, z0 + 0.1], elbow, [s * 1.6, 3.6, z0 + 1.15], wrist], taper(0.58, 0.5, 0.44, 0.4, 0.37), { segs: 20, radial: 14, caps: true })
    const dir = new Vector3(wrist[0] - elbow[0] * 0.5 - s * 0.8, wrist[1] - 3.6, wrist[2] - (z0 + 1.15)).normalize()
    const cuff = new Vector3(...wrist).addScaledVector(dir, 0.05)
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), dir)
    const e = new Euler().setFromQuaternion(q)
    const cuffRing: XYZ[] = []
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2
      const v = new Vector3(Math.cos(a) * 0.4, Math.sin(a) * 0.4, 0).applyQuaternion(q).add(cuff)
      cuffRing.push([v.x, v.y, v.z])
    }
    addTube(body, FUR, cuffRing, 0.15, { segs: 24, radial: 8, closed: true, amp: 0.25, freq: 16, seed: 4 + s })
    const hand = new Vector3(...wrist).addScaledVector(dir, 0.42)
    body.add(ellipsoid([0.33, 0.3, 0.42], 14, 10), BLACK, [hand.x, hand.y, hand.z], [e.x, e.y, e.z])
    const thumb = hand.clone().add(new Vector3(-s * 0.22, 0.2, -0.05))
    body.add(ellipsoid([0.12, 0.2, 0.12], 12, 8), BLACK, [thumb.x, thumb.y, thumb.z], [0.3, 0, s * 0.5])
  }

  // Head and face.
  const H: XYZ = [0, 5.95, z0 + 0.15]
  const at = (dx: number, dy: number, dz: number): XYZ => [H[0] + dx, H[1] + dy, H[2] + dz]
  body.add(ellipsoid([0.78, 0.85, 0.78], 24, 16), SKIN, H)
  body.add(ball(0.2, 16, 12), NOSE, at(0, -0.05, 0.73))
  for (const s of [-1, 1]) {
    body.add(ellipsoid([0.22, 0.17, 0.12], 14, 10), ROSY, at(s * 0.42, -0.12, 0.6))
    body.add(ellipsoid([0.085, 0.1, 0.06], 12, 8), BLACK, at(s * 0.27, 0.17, 0.68))
    body.add(ball(0.028, 8, 6), WHITE, at(s * 0.27 + 0.03, 0.21, 0.735))
    addTube(body, FUR, [at(s * 0.1, 0.36, 0.7), at(s * 0.3, 0.43, 0.66), at(s * 0.5, 0.36, 0.55)], taper(0.085, 0.075, 0.05), { segs: 10, radial: 8, caps: true, amp: 0.25, freq: 30 })
  }
  // Hair round the back, sideburns, a full beard in three fluffed masses.
  body.add(ellipsoid([0.86, 0.72, 0.58], 18, 12, 0.06, 11, 9), FUR, at(0, -0.02, -0.35))
  for (const s of [-1, 1]) body.add(ellipsoid([0.26, 0.48, 0.36], 14, 10, 0.08, 12 + s, 10), FUR, at(s * 0.68, -0.25, 0.08))
  body.add(ellipsoid([0.86, 0.6, 0.5], 22, 14, 0.07, 13, 9), FUR, at(0, -0.52, 0.42))
  body.add(ellipsoid([0.98, 1.02, 0.46], 24, 16, 0.07, 14, 8), FUR, at(0, -1.22, 0.88))
  body.add(ellipsoid([0.6, 0.58, 0.32], 16, 10, 0.08, 15, 9), FUR, at(0, -1.95, 1.08))
  // Moustache: two swept, tapered lobes.
  for (const s of [-1, 1]) {
    addTube(body, FUR, [at(s * 0.03, -0.28, 0.78), at(s * 0.32, -0.34, 0.74), at(s * 0.6, -0.26, 0.6), at(s * 0.8, -0.08, 0.44)], taper(0.18, 0.17, 0.12, 0.06), { segs: 12, radial: 10, caps: true, amp: 0.12, freq: 20, seed: 6 + s })
  }

  // The classic red hat: a soft cone flopping back to his right, fur band, pompom.
  const hatPts: XYZ[] = [at(0, 0.48, -0.05), at(0, 1.0, -0.1), at(-0.1, 1.48, -0.28), at(-0.45, 1.8, -0.48), at(-0.9, 1.78, -0.62), at(-1.2, 1.45, -0.68)]
  addTube(body, RED, hatPts, taper(0.84, 0.66, 0.46, 0.3, 0.19, 0.12), { segs: 28, radial: 18 })
  addTube(body, FUR, ringAround(at(0, 0.5, -0.05), 0.84, -0.06), 0.22, { segs: 40, radial: 10, closed: true, amp: 0.22, freq: 14, seed: 8 })
  body.add(ellipsoid([0.3, 0.3, 0.3], 18, 12, 0.14, 16, 12), FUR, at(-1.22, 1.36, -0.68))
}

/** A ring of points round a vertical axis at `c`, tilted `tilt` about x. */
function ringAround(c: XYZ, r: number, tilt = 0): XYZ[] {
  const pts: XYZ[] = []
  for (let i = 0; i < 20; i += 1) {
    const a = (i / 20) * Math.PI * 2
    const x = r * Math.sin(a)
    const z = r * Math.cos(a)
    pts.push([c[0] + x, c[1] - z * Math.sin(tilt), c[2] + z * Math.cos(tilt)])
  }
  return pts
}

/* ------------------------------------------------------ sack & presents --- */

function present(body: Kit, gold: Kit, size: number, colour: string, pos: XYZ, rot: XYZ): void {
  const frame = tf(pos, rot)
  body.within(frame, () => body.add(box(size, size, size, size * 0.08), colour))
  gold.within(frame, () => {
    const w = size * 0.16
    gold.add(new RoundedBoxGeometry(w, size * 1.02, size * 1.02, 1, w * 0.3), GOLD)
    gold.add(new RoundedBoxGeometry(size * 1.02, size * 1.02, w, 1, w * 0.3), GOLD)
    for (const s of [-1, 1]) gold.add(ellipsoid([size * 0.2, size * 0.12, size * 0.06], 10, 6), GOLD, [s * size * 0.16, size * 0.56, 0], [0, 0, -s * 0.5])
  })
}

function cargo(body: Kit, gold: Kit): void {
  // The gift sack at his left shoulder, tied with gold, presents peeping out.
  body.add(ellipsoid([0.66, 1.0, 0.62], 24, 16, 0.06, 21, 5), (_x, y) => (y > 0.3 ? SACK_LIGHT : SACK), [-1.88, 3.05, -1.95], [0.05, 0, 0.12])
  body.add(ellipsoid([0.26, 0.3, 0.26], 14, 8, 0.1, 22, 9), SACK, [-2.0, 4.08, -2.0])
  body.add(ellipsoid([0.44, 0.22, 0.42], 18, 10, 0.12, 23, 9), SACK_LIGHT, [-2.02, 4.38, -2.0])
  addTube(gold, GOLD, ringAround([-2.0, 4.12, -2.0], 0.27), 0.055, { segs: 24, radial: 8, closed: true })
  present(body, gold, 0.5, PRESENTS[1], [-1.85, 4.62, -1.9], [0.3, 0.4, 0.2])
  present(body, gold, 0.42, PRESENTS[2], [-2.22, 4.55, -2.12], [-0.2, 0.8, -0.3])
  // A stack of presents on his right.
  present(body, gold, 0.82, PRESENTS[0], [1.86, 2.4, -1.85], [0, 0.2, 0])
  present(body, gold, 0.6, PRESENTS[1], [1.82, 3.12, -1.9], [0, -0.35, 0])
  present(body, gold, 0.42, PRESENTS[3], [1.88, 3.64, -1.86], [0, 0.5, 0])
}

/* ------------------------------------------------------------ reindeer --- */

/** Where each deer of the pair stands in the pair's own frame (it faces +z), design units. */
export const DEER_OFFSETS = [
  { id: 'rudolph', x: -1.05, z: 0.55 },
  { id: 'dasher', x: 1.05, z: -0.55 },
] as const

/** The pair's frame in design units (`REINDEER` is in metres). */
function pairFrame(): Matrix4 {
  return tf([REINDEER.x / SANTA_SCALE, 0, REINDEER.z / SANTA_SCALE], [0, REINDEER.yaw, 0])
}

/** A deer's own frame (design units) within the model. */
function deerFrame(i: number): Matrix4 {
  const o = DEER_OFFSETS[i]
  return pairFrame().multiply(tf([o.x, 0, o.z]))
}

/** The bridle's side rings, deer frame. */
const BRIDLE: XYZ = [0.27, 4.12, 2.72]
/** Girth strap's side, deer frame. */
const GIRTH: XYZ = [0.74, 2.62, 0.55]

/** Legs: [x sign, front?] and their joints, deer frame. Hooves end at y 0. */
function legPoints(sx: number, front: boolean): XYZ[] {
  const x = sx * 0.38
  return front
    ? [[x, 2.55, 1.12], [x, 1.9, 1.08], [x, 1.2, 1.2], [x, 0.5, 1.22], [x, 0.22, 1.3]]
    : [[x * 1.05, 2.62, -1.15], [x, 1.98, -0.88], [x, 1.32, -1.45], [x, 0.5, -1.32], [x, 0.22, -1.25]]
}

/** The hooves' centres in the model frame, metres (for the tests). */
export function hoofPoints(): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < DEER_OFFSETS.length; i += 1) {
    const m = deerFrame(i)
    for (const sx of [-1, 1]) {
      for (const front of [true, false]) {
        const p = legPoints(sx, front)[4]
        const v = new Vector3(p[0], 0, p[2]).applyMatrix4(m).multiplyScalar(SANTA_SCALE)
        out.push([v.x, v.z])
      }
    }
  }
  return out
}

function legTint(_x: number, y: number): string {
  return y > 1.25 ? DEER : y > 0.55 ? DEER_DARK : DEER_LIGHT
}

/** One reindeer, drawn in its own frame: the caller sets every kit's frame. */
function reindeer(body: Kit, gold: Kit, glow: Kit, i: number): void {
  const rudolph = DEER_OFFSETS[i].id === 'rudolph'
  const draw = () => {
    // Barrel, chest, rump: a deer's long body, lighter underneath.
    const coat = (_x: number, y: number) => (y < 2.25 ? DEER_LIGHT : DEER)
    body.add(ellipsoid([0.72, 0.78, 1.35], 22, 14), coat, [0, 2.65, 0])
    body.add(ellipsoid([0.7, 0.84, 0.72], 18, 12), DEER, [0, 2.82, 1.02])
    body.add(ellipsoid([0.68, 0.76, 0.66], 18, 12), DEER, [0, 2.8, -1.08])
    body.add(ellipsoid([0.18, 0.22, 0.14], 10, 8, 0.12, 31, 12), FUR, [0, 3.05, -1.72], [0.5, 0, 0])
    // The pale neck ruff, the neck, the head.
    body.add(ellipsoid([0.55, 0.72, 0.5], 16, 12, 0.12, 32, 11), DEER_LIGHT, [0, 3.12, 1.55])
    addTube(body, DEER, [[0, 2.9, 1.25], [0, 3.6, 1.85], [0, 4.22, 2.15]], taper(0.52, 0.42, 0.34), { segs: 12, radial: 14 })
    body.add(ellipsoid([0.34, 0.37, 0.55], 18, 12), DEER, [0, 4.42, 2.4], [0.5, 0, 0])
    body.add(ellipsoid([0.25, 0.24, 0.33], 14, 10), DEER_MUZZLE, [0, 4.12, 2.82], [0.5, 0, 0])
    if (rudolph) glow.add(ball(0.17, 16, 12), RUDOLPH, [0, 3.98, 3.08])
    else body.add(ball(0.13, 14, 10), HOOF, [0, 3.99, 3.06])
    for (const s of [-1, 1]) {
      body.add(ellipsoid([0.07, 0.08, 0.06], 10, 8), HOOF, [s * 0.26, 4.5, 2.58])
      body.add(ball(0.022, 6, 4), WHITE, [s * 0.28, 4.53, 2.63])
      body.add(ellipsoid([0.08, 0.25, 0.13], 12, 8), DEER, [s * 0.4, 4.62, 2.2], [0, 0, -s * 1.0])
      // Antlers: a swept main beam with four tines.
      const beam: XYZ[] = [[s * 0.16, 4.7, 2.28], [s * 0.5, 5.22, 2.18], [s * 0.86, 5.68, 1.9], [s * 1.02, 6.12, 1.5], [s * 0.96, 6.42, 1.12]]
      addTube(body, ANTLER, beam, taper(0.1, 0.085, 0.07, 0.055, 0.035), { segs: 14, radial: 6, caps: true })
      const tines: [XYZ, XYZ, XYZ][] = [
        [[s * 0.3, 4.95, 2.25], [s * 0.3, 5.1, 2.6], [s * 0.34, 5.18, 2.85]],
        [[s * 0.48, 5.2, 2.2], [s * 0.52, 5.55, 2.45], [s * 0.5, 5.78, 2.68]],
        [[s * 0.84, 5.66, 1.92], [s * 1.02, 5.95, 2.1], [s * 1.18, 6.12, 2.3]],
        [[s * 1.0, 6.05, 1.58], [s * 1.25, 6.28, 1.62], [s * 1.42, 6.38, 1.72]],
      ]
      for (const t of tines) addTube(body, ANTLER, t, taper(0.065, 0.045, 0.028), { segs: 6, radial: 5 })
    }
    // Four jointed legs, hooves on the grass.
    for (const sx of [-1, 1]) {
      for (const front of [true, false]) {
        const pts = legPoints(sx, front)
        addTube(body, legTint, pts, front ? taper(0.3, 0.19, 0.13, 0.12, 0.13) : taper(0.36, 0.24, 0.14, 0.12, 0.13), { segs: 14, radial: 9, caps: true })
        body.add(new CylinderGeometry(0.13, 0.165, 0.22, 12, 1), HOOF, [pts[4][0], 0.11, pts[4][2]])
      }
    }
    // Harness: red collar with gold bells, girth and pad, bridle.
    const collar: XYZ[] = []
    const neckDir = new Vector3(0, 0.65, 0.55).normalize()
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), neckDir)
    const cc = new Vector3(0, 3.32, 1.62)
    for (let k = 0; k < 18; k += 1) {
      const a = (k / 18) * Math.PI * 2
      const v = new Vector3(Math.sin(a) * 0.54, 0, Math.cos(a) * 0.54).applyQuaternion(q).add(cc)
      collar.push([v.x, v.y, v.z])
      if (k >= 5 && k <= 13 && k % 2 === 1) {
        const b = new Vector3(Math.sin(a) * 0.64, 0, Math.cos(a) * 0.64).applyQuaternion(q).add(cc)
        gold.add(ball(0.1, 8, 6), GOLD, [b.x, b.y - 0.04, b.z])
      }
    }
    addTube(body, HARNESS, collar, 0.11, { segs: 24, radial: 8, closed: true })
    const girth: XYZ[] = []
    for (let k = 0; k < 18; k += 1) {
      const a = (k / 18) * Math.PI * 2
      girth.push([Math.sin(a) * 0.7, 2.65 + Math.cos(a) * 0.76, 0.55])
    }
    addTube(body, HARNESS, girth, 0.075, { segs: 24, radial: 6, closed: true })
    body.add(box(0.62, 0.14, 0.52, 0.05), HARNESS, [0, 3.38, 0.55])
    for (const s of [-1, 1]) gold.add(ball(0.06, 8, 6), GOLD, [s * 0.22, 3.48, 0.55])
    const bridle: XYZ[] = []
    for (let k = 0; k < 14; k += 1) {
      const a = (k / 14) * Math.PI * 2
      const v = new Vector3(Math.sin(a) * 0.29, Math.cos(a) * 0.28, 0).applyEuler(new Euler(0.5, 0, 0)).add(new Vector3(0, 4.14, 2.74))
      bridle.push([v.x, v.y, v.z])
    }
    addTube(body, HARNESS, bridle, 0.035, { segs: 18, radial: 5, closed: true })
    for (const s of [-1, 1]) gold.add(ball(0.05, 8, 6), GOLD, [s * BRIDLE[0], BRIDLE[1], BRIDLE[2]])
  }
  draw()
}

/** Runs `fn` with the same extra frame on several kits at once. */
function withFrames(kits: Kit[], m: Matrix4, fn: () => void): void {
  const saved = kits.map((k) => k.frame)
  for (const k of kits) k.frame = k.frame.clone().multiply(m)
  fn()
  kits.forEach((k, i) => (k.frame = saved[i]))
}

/** A deer-frame point in design units of the model frame. */
function deerToModel(i: number, p: XYZ): Vector3 {
  return new Vector3(...p).applyMatrix4(deerFrame(i))
}

/** Reins from Santa's mittens to the bridles, and traces from the dash to the girths. */
function tack(body: Kit): void {
  const handL: XYZ = [-0.98, 3.5, SANTA_Z + 2.1]
  const handR: XYZ = [0.98, 3.5, SANTA_Z + 2.1]
  const sag = (a: XYZ, b: Vector3, drop: number): XYZ[] => {
    const pts: XYZ[] = []
    for (let k = 0; k <= 6; k += 1) {
      const t = k / 6
      pts.push([a[0] + (b.x - a[0]) * t, a[1] + (b.y - a[1]) * t - drop * Math.sin(Math.PI * t), a[2] + (b.z - a[2]) * t])
    }
    return pts
  }
  addTube(body, LEATHER, sag(handL, deerToModel(0, [-BRIDLE[0], BRIDLE[1], BRIDLE[2]]), 0.3), 0.045, { segs: 40, radial: 6 })
  addTube(body, LEATHER, sag(handR, deerToModel(1, [BRIDLE[0], BRIDLE[1], BRIDLE[2]]), 0.3), 0.045, { segs: 48, radial: 6 })
  // Traces: the sleigh's front-right to each deer's near girth.
  addTube(body, LEATHER, sag([2.6, 1.9, 2.6], deerToModel(0, [-GIRTH[0], GIRTH[1], GIRTH[2]]), 0.35), 0.06, { segs: 24, radial: 6 })
  addTube(body, LEATHER, sag([2.6, 1.7, 1.6], deerToModel(1, [-GIRTH[0], GIRTH[1], GIRTH[2]]), 0.35), 0.06, { segs: 24, radial: 6 })
}

/* --------------------------------------------------------------- grass --- */

/** Deterministic 0..1, so the tufts are the same on every load. */
function rng(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t = (t + 0x6d2b79f5) >>> 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

/** One tuft: three thin blades leaning out, standing on y = 0. Real metres. */
function tuft(body: Kit, x: number, z: number, size: number, hex: string, turn: number): void {
  for (let i = 0; i < 3; i += 1) {
    const a = turn + (i / 3) * Math.PI * 2
    const h = size * (0.8 + 0.25 * i)
    const blade = new ConeGeometry(0.05 * size + 0.03, h, 3)
    blade.translate(0, h / 2, 0)
    body.add(blade, hex, [x + Math.cos(a) * 0.06, 0, z + Math.sin(a) * 0.06], [Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35])
  }
}

/** Darker trampled grass round the runners and hooves. Real metres. */
function grass(body: Kit): void {
  const random = rng(0x5a17a)
  const ring = (cx: number, cz: number, rx: number, rz: number, turn: number, count: number) => {
    const c = Math.cos(turn)
    const s = Math.sin(turn)
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2 + random() * 0.4
      const k = 0.85 + random() * 0.15
      const u = Math.cos(a) * rx * k
      const v = Math.sin(a) * rz * k
      tuft(body, cx + u * c + v * s, cz - u * s + v * c, 0.3 + random() * 0.25, TUFTS[i % TUFTS.length], random() * 6.28)
    }
  }
  ring(SLEIGH_BOX.x, SLEIGH_BOX.z, SLEIGH_BOX.hx + 0.6, SLEIGH_BOX.hz + 0.5, 0, 70)
  for (const [x, z] of hoofPoints()) ring(x, z, 0.9, 0.9, 0, 5)
}

/* --------------------------------------------------------------- build --- */

export type SantaDisplayGeometry = {
  readonly body: BufferGeometry
  readonly gold: BufferGeometry
  readonly glow: BufferGeometry
}

export function buildSantaDisplay(): SantaDisplayGeometry {
  const unit = new Matrix4().makeScale(SANTA_SCALE, SANTA_SCALE, SANTA_SCALE)
  const body = new Kit(unit)
  const gold = new Kit(unit)
  const glow = new Kit(unit)
  sleigh(body, gold, glow)
  santa(body, gold)
  cargo(body, gold)
  for (let i = 0; i < DEER_OFFSETS.length; i += 1) {
    withFrames([body, gold, glow], deerFrame(i), () => reindeer(body, gold, glow, i))
  }
  tack(body)
  body.frame = new Matrix4()
  grass(body)
  return { body: body.build(), gold: gold.build(), glow: glow.build() }
}
