/**
 * The Santa sleigh display's geometry: TWO merged, vertex-coloured meshes.
 *
 *   body  everything lit: Santa, the sleigh, the reindeer, the reins, and a
 *         few darker grass tufts where the display meets the lawn. One
 *         MeshStandardMaterial, flat shaded.
 *   glow  the warm accents: the sleigh's gold trim, the wreath's bulbs and
 *         the harness bells. One unlit MeshBasicMaterial, pushed past
 *         the bloom threshold at night. No real light (a light recompiles
 *         every lit program in the scene).
 *
 * An original low-poly figure in the world's own style (spheres, struts and
 * boxes, like the Pappanji and the club effigies), after the owner's photo of
 * a Kochi street display: a seated Santa in a red suit with white fur, a big
 * white beard, a wide-brim black hat with a white feather and white gloves on
 * the reins; a cream-and-gold sleigh; a tall tan reindeer with big antlers.
 *
 * Built in the MODEL FRAME of `site.ts`: metres, y up, Santa facing +z, the
 * reindeer at the viewer's right. No React, so tests can build and measure it.
 *
 * It stands STRAIGHT ON THE GRASS: no fence, no plinth (the owner, 2026-12-25).
 * The runners' undersides and the hooves sit at y = 0.
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Matrix4,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import { REINDEER, SANTA_Z, SLEIGH_BOX } from './site'

type XYZ = readonly [number, number, number]

/* ------------------------------------------------------------- palette --- */

const RED = '#c4202b'
const RED_DEEP = '#8f1820'
const FUR = '#f5f2ea'
const SKIN = '#efb994'
const ROSY = '#e58a7c'
const BLACK = '#1c1a1d'
const GOLD = '#d4a63c'
const CREAM = '#efe3c2'
const SEAT = '#a3172a'
const GREEN = '#2f6b3a'
const DEER = '#a8743f'
const DEER_LIGHT = '#d3a56c'
const DEER_DARK = '#6c4527'
const ANTLER = '#e6d3a8'
/** Trampled tufts: a shade or two under the lawn's own '#5f7c48' (city/Terrain). */
const TUFTS = ['#4c6a38', '#56743f', '#46612f']

/** The wreath's fairy bulbs. */
const BULBS = ['#fff0c8', '#ff5a4a', '#fff0c8', '#ffc94a', '#fff0c8', '#5fe07a']

/**
 * The trim is baked dimmer than the bulbs so that, under the one shared colour
 * multiplier, the bulbs bloom first and the gold edges only glow.
 */
const TRIM_LEVEL = 0.7

/* ----------------------------------------------------------------- kit --- */

class Kit {
  private readonly parts: BufferGeometry[] = []
  /** Applied after each part's own transform: the current sub-assembly. */
  frame = new Matrix4()
  private readonly m = new Matrix4()
  private readonly q = new Quaternion()
  private readonly e = new Euler()
  private readonly c = new Color()

  add(g: BufferGeometry, hex: string, pos: XYZ = [0, 0, 0], rot: XYZ = [0, 0, 0], scale: XYZ = [1, 1, 1], level = 1): void {
    this.e.set(rot[0], rot[1], rot[2])
    this.q.setFromEuler(this.e)
    this.m.compose(new Vector3(...pos), this.q, new Vector3(...scale))
    g.applyMatrix4(this.m)
    this.place(g, hex, level)
  }

  /** A tapered cylinder from `a` to `b`: limbs, posts, antler tines, reins. */
  strut(a: XYZ, b: XYZ, r0: number, r1: number, hex: string, segments = 6, level = 1): void {
    const from = new Vector3(...a)
    const dir = new Vector3(...b).sub(from)
    const length = dir.length()
    const g = new CylinderGeometry(r1, r0, length, segments, 1)
    this.q.setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize())
    this.m.compose(from.addScaledVector(dir, length / 2), this.q, new Vector3(1, 1, 1))
    g.applyMatrix4(this.m)
    this.place(g, hex, level)
  }

  private place(g: BufferGeometry, hex: string, level: number): void {
    g.applyMatrix4(this.frame)
    this.c.set(hex).multiplyScalar(level)
    const count = g.attributes.position.count
    const colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i += 1) {
      colors[i * 3] = this.c.r
      colors[i * 3 + 1] = this.c.g
      colors[i * 3 + 2] = this.c.b
    }
    g.setAttribute('color', new BufferAttribute(colors, 3))
    // Only position, normal and colour are used; and every part must carry the
    // same set for the merge.
    g.deleteAttribute('uv')
    g.clearGroups()
    this.parts.push(g)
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

const ball = (r: number, w = 10, h = 7) => new SphereGeometry(r, w, h)
const cube = (x: number, y: number, z: number) => new BoxGeometry(x, y, z)

/* -------------------------------------------------------------- sleigh --- */

function sleigh(body: Kit, glow: Kit): void {
  // Runners: a gold tube each side, curling up and back at the front.
  for (const sx of [-2.1, 2.1]) {
    // Close-spaced points along the flat, so the spline runs dead straight
    // there and only the two curls bend.
    const flat: Vector3[] = []
    for (let z = -3.1; z <= 2.31; z += 0.45) flat.push(new Vector3(sx, 0.14, Math.min(z, 2.3)))
    const curve = new CatmullRomCurve3([
      new Vector3(sx, 0.55, -3.55),
      ...flat,
      new Vector3(sx, 0.55, 3.25),
      new Vector3(sx, 1.35, 3.5),
      new Vector3(sx, 1.85, 3.05),
      new Vector3(sx, 1.5, 2.75),
    ])
    // The spline bellies a little below its flat control points; lift the
    // tube so its underside rests exactly on the grass.
    const runner = new TubeGeometry(curve, 28, 0.14, 6, false)
    runner.computeBoundingBox()
    runner.translate(0, -runner.boundingBox!.min.y, 0)
    body.add(runner, GOLD)
    for (const z of [-2.3, 0, 2.0]) body.strut([sx, 0.2, z], [sx * 1.05, 0.95, z], 0.09, 0.09, GOLD)
  }

  // The tub: floor, two sides, the high back, the dash.
  body.add(cube(4.9, 0.6, 5.3), CREAM, [0, 1.15, -0.3])
  for (const s of [-1, 1]) {
    body.add(cube(0.24, 1.5, 5.0), CREAM, [s * 2.45, 2.2, -0.45])
    // The armrest roll along the top of each side.
    body.add(new CylinderGeometry(0.2, 0.2, 5.0, 8), CREAM, [s * 2.45, 3.0, -0.45], [Math.PI / 2, 0, 0])
    glow.add(cube(0.06, 0.08, 5.0), GOLD, [s * 2.6, 3.0, -0.45], [0, 0, 0], [1, 1, 1], TRIM_LEVEL)
    glow.add(cube(0.06, 0.08, 5.0), GOLD, [s * 2.6, 1.5, -0.45], [0, 0, 0], [1, 1, 1], TRIM_LEVEL)
    // A red medallion with a gold ring on each side.
    body.add(new CylinderGeometry(0.55, 0.55, 0.06, 12), RED_DEEP, [s * 2.59, 2.2, -0.45], [0, 0, Math.PI / 2])
    glow.add(new TorusGeometry(0.58, 0.07, 4, 16), GOLD, [s * 2.62, 2.2, -0.45], [0, Math.PI / 2, 0], [1, 1, 1], TRIM_LEVEL)
  }
  // The back: tall, rising behind Santa, rolled over at the top.
  body.add(cube(4.9, 3.3, 0.35), CREAM, [0, 2.7, -2.85])
  body.add(new CylinderGeometry(0.42, 0.42, 5.1, 10), CREAM, [0, 4.4, -2.75], [0, 0, Math.PI / 2])
  glow.add(new CylinderGeometry(0.1, 0.1, 5.2, 6), GOLD, [0, 4.4, -2.32], [0, 0, Math.PI / 2], [1, 1, 1], TRIM_LEVEL)
  for (const s of [-1, 1]) glow.add(ball(0.32, 8, 6), GOLD, [s * 2.65, 4.4, -2.75], [0, 0, 0], [1, 1, 1], TRIM_LEVEL)
  // The seat cushion.
  body.add(cube(4.6, 0.7, 2.6), SEAT, [0, 1.75, -1.4])
  body.add(cube(4.5, 2.4, 0.3), SEAT, [0, 2.8, -2.6])

  // The dash in front of Santa's knees, raked forward, rolled at the top.
  const rake = 0.3
  body.add(cube(4.9, 1.9, 0.24), CREAM, [0, 2.05, 2.2], [rake, 0, 0])
  const top: XYZ = [0, 2.05 + 0.95 * Math.cos(rake), 2.2 + 0.95 * Math.sin(rake)]
  body.add(new CylinderGeometry(0.24, 0.24, 5.0, 8), CREAM, top, [0, 0, Math.PI / 2])
  glow.add(new CylinderGeometry(0.08, 0.08, 5.1, 6), GOLD, [0, top[1] + 0.22, top[2] + 0.05], [0, 0, Math.PI / 2], [1, 1, 1], TRIM_LEVEL)
  glow.add(cube(4.9, 0.08, 0.06), GOLD, [0, 1.18, 2.05], [rake, 0, 0], [1, 1, 1], TRIM_LEVEL)
  for (const s of [-1, 1]) glow.add(ball(0.26, 8, 6), GOLD, [s * 2.5, top[1], top[2]], [0, 0, 0], [1, 1, 1], TRIM_LEVEL)
  // A wreath on the dash, facing the camera: green ring, red bow, gold bells.
  const wreathAt: XYZ = [0, 2.0, 2.2 + 0.16]
  body.add(new TorusGeometry(0.62, 0.2, 6, 14), GREEN, wreathAt, [rake, 0, 0])
  body.add(ball(0.16, 6, 5), RED, [-0.18, wreathAt[1] - 0.6, wreathAt[2] + 0.15], [0, 0, 0], [1.4, 1, 0.7])
  body.add(ball(0.16, 6, 5), RED, [0.18, wreathAt[1] - 0.6, wreathAt[2] + 0.15], [0, 0, 0], [1.4, 1, 0.7])
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2 + 0.3
    glow.add(ball(0.08, 6, 4), BULBS[i % BULBS.length], [Math.cos(a) * 0.62, wreathAt[1] + Math.sin(a) * 0.6, wreathAt[2] + 0.2])
  }
}

/* --------------------------------------------------------------- santa --- */

function santa(body: Kit): void {
  const z = SANTA_Z
  // Legs: thighs forward along the seat, shins down behind the dash, boots.
  for (const s of [-1, 1]) {
    const x = s * 0.75
    body.strut([x, 2.55, z], [x, 2.6, z + 2.0], 0.62, 0.55, RED, 8)
    body.add(ball(0.56, 8, 6), RED, [x, 2.6, z + 2.0])
    body.strut([x, 2.6, z + 2.05], [x, 1.7, z + 2.45], 0.5, 0.45, RED, 8)
    body.add(new CylinderGeometry(0.5, 0.52, 0.28, 8), FUR, [x, 2.05, z + 2.33], [-0.42, 0, 0])
    body.add(cube(0.9, 0.7, 0.9), BLACK, [x, 1.6, z + 2.55])
  }
  // The coat: a big round belly, the chest above, the fur hem and placket.
  body.add(ball(1.0, 12, 9), RED, [0, 3.55, z], [0, 0, 0], [1.6, 1.4, 1.35])
  body.add(ball(1.0, 12, 8), RED, [0, 4.75, z - 0.15], [0, 0, 0], [1.45, 0.95, 1.1])
  body.add(new TorusGeometry(1.0, 0.24, 6, 18), FUR, [0, 2.55, z], [Math.PI / 2, 0, 0], [1.25, 1.05, 1])
  body.add(cube(0.5, 1.6, 0.3), FUR, [0, 3.65, z + 1.2])
  // The belt and its gold buckle, tight round the belly.
  body.add(new TorusGeometry(1.0, 0.13, 4, 20), BLACK, [0, 3.3, z], [Math.PI / 2, 0, 0], [1.63, 1.38, 1])
  body.add(cube(0.62, 0.48, 0.14), GOLD, [0, 3.3, z + 1.42])

  // Arms: shoulders, elbows out, forearms forward to the hands on the reins.
  for (const s of [-1, 1]) {
    const shoulder: XYZ = [s * 1.45, 4.95, z - 0.15]
    const elbow: XYZ = [s * 1.85, 3.85, z + 0.55]
    const wrist: XYZ = [s * 1.05, 3.75, z + 1.75]
    body.add(ball(0.5, 8, 6), RED, shoulder)
    body.strut(shoulder, elbow, 0.46, 0.4, RED, 8)
    body.add(ball(0.4, 8, 6), RED, elbow)
    body.strut(elbow, wrist, 0.4, 0.36, RED, 8)
    body.add(new CylinderGeometry(0.42, 0.42, 0.3, 8), FUR, [wrist[0], wrist[1], wrist[2] - 0.1], [Math.PI / 2 - 0.1, 0, 0])
    body.add(ball(0.42, 8, 6), FUR, [wrist[0] * 0.95, wrist[1] - 0.02, wrist[2] + 0.3])
  }

  // Head: face, rosy cheeks and nose, eyes, brows; white hair behind.
  const head: XYZ = [0, 5.95, z + 0.05]
  body.add(ball(0.85, 12, 9), SKIN, head, [0, 0, 0], [1, 1.05, 0.95])
  body.add(ball(0.95, 10, 8), FUR, [0, head[1] + 0.05, head[2] - 0.3], [0, 0, 0], [1, 0.95, 0.8])
  body.add(ball(0.2, 8, 6), ROSY, [0, head[1] - 0.05, head[2] + 0.85])
  for (const s of [-1, 1]) {
    body.add(ball(0.22, 8, 6), ROSY, [s * 0.45, head[1] - 0.12, head[2] + 0.66])
    body.add(ball(0.09, 6, 5), BLACK, [s * 0.3, head[1] + 0.2, head[2] + 0.78])
    body.add(cube(0.36, 0.12, 0.14), FUR, [s * 0.32, head[1] + 0.38, head[2] + 0.76], [0, 0, s * -0.2])
    // Moustache: two swept lobes either side of the nose.
    body.add(ball(0.3, 8, 6), FUR, [s * 0.32, head[1] - 0.3, head[2] + 0.8], [0, 0, s * 0.35], [1.4, 0.65, 0.7])
  }
  // The beard: a big white bib over the chest, as in the photo.
  body.add(ball(1.0, 10, 8), FUR, [0, head[1] - 0.95, head[2] + 0.45], [0.2, 0, 0], [0.95, 1.15, 0.6])
  body.add(new ConeGeometry(0.7, 1.1, 8), FUR, [0, head[1] - 1.95, head[2] + 0.65], [Math.PI - 0.3, 0, 0])

  // The hat: a black wide-brim crown with a red band and a white feather.
  const brimY = head[1] + 0.72
  body.add(new CylinderGeometry(1.55, 1.6, 0.14, 16), BLACK, [0, brimY, head[2] - 0.05], [-0.12, 0, 0])
  body.add(new TorusGeometry(1.5, 0.1, 4, 18), BLACK, [0, brimY + 0.08, head[2] - 0.05], [Math.PI / 2 - 0.12, 0, 0], [1, 1.05, 1])
  body.add(new CylinderGeometry(0.66, 0.8, 1.05, 12), BLACK, [0, brimY + 0.6, head[2] - 0.12], [-0.12, 0, 0])
  body.add(new CylinderGeometry(0.82, 0.82, 0.18, 12), RED_DEEP, [0, brimY + 0.2, head[2] - 0.08], [-0.12, 0, 0])
  body.add(ball(0.32, 8, 6), FUR, [0.62, brimY + 0.85, head[2] - 0.2], [0, 0, -0.45], [0.35, 2.1, 0.8])
}

/* ------------------------------------------------------------ reindeer --- */

/** A point in the reindeer's own frame (it faces +z), in the model frame. */
function reindeerToModel(x: number, y: number, z: number): XYZ {
  const c = Math.cos(REINDEER.yaw)
  const s = Math.sin(REINDEER.yaw)
  return [REINDEER.x + x * c + z * s, y, REINDEER.z - x * s + z * c]
}

/** The collar: centre, half-way up the neck, and its axis (the neck's line). */
const COLLAR: XYZ = [0, 3.6, 1.9]
const NECK_AXIS = new Vector3(0, 1.0, 0.7).normalize()
/** Across the collar: the reindeer's +x, and the collar's "down-forward". */
const COLLAR_E1 = new Vector3(1, 0, 0)
const COLLAR_E2 = new Vector3().crossVectors(NECK_AXIS, COLLAR_E1).negate()
const COLLAR_R = 0.62

function reindeer(body: Kit, glow: Kit): void {
  const saved = body.frame.clone()
  const frame = new Matrix4().compose(
    new Vector3(REINDEER.x, 0, REINDEER.z),
    new Quaternion().setFromEuler(new Euler(0, REINDEER.yaw, 0)),
    new Vector3(1, 1, 1),
  )
  body.frame = frame
  glow.frame = frame

  // Barrel, chest and rump.
  body.add(ball(1.0, 12, 8), DEER, [0, 2.65, 0], [0, 0, 0], [0.85, 0.85, 1.75])
  body.add(ball(1.0, 10, 8), DEER, [0, 2.85, 1.3], [0, 0, 0], [0.86, 0.95, 0.9])
  body.add(ball(0.55, 8, 6), DEER_LIGHT, [0, 2.75, 2.0], [0, 0, 0], [1, 1.2, 0.6])
  body.add(new ConeGeometry(0.2, 0.5, 6), DEER_LIGHT, [0, 3.1, -1.75], [-1.05, 0, 0])

  // Legs: thick upper, slim lower, dark hooves.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * REINDEER.legHalfX
      const z = sz * REINDEER.legHalfZ
      body.strut([x, 2.35, z], [x, 1.1, z + sz * 0.05], 0.3, 0.2, DEER, 7)
      body.strut([x, 1.12, z + sz * 0.05], [x, 0.22, z], 0.17, 0.15, DEER_DARK, 6)
      body.add(new CylinderGeometry(0.19, 0.22, 0.24, 7), BLACK, [x, 0.12, z])
    }
  }

  // Neck up and forward, head nodding down a little, muzzle, nose, ears, eyes.
  body.strut([0, 3.1, 1.55], [0, 4.1, 2.25], 0.45, 0.34, DEER, 8)
  body.add(ball(1.0, 10, 8), DEER, [0, 4.25, 2.55], [0.35, 0, 0], [0.4, 0.42, 0.62])
  body.add(ball(1.0, 8, 6), DEER_LIGHT, [0, 4.06, 3.02], [0.2, 0, 0], [0.27, 0.26, 0.34])
  body.add(ball(0.13, 6, 5), BLACK, [0, 4.08, 3.34])
  for (const s of [-1, 1]) {
    body.add(ball(0.075, 6, 5), BLACK, [s * 0.31, 4.38, 2.75])
    body.add(new ConeGeometry(0.13, 0.48, 6), DEER, [s * 0.42, 4.55, 2.38], [0, 0, s * -1.1])
  }

  // Antlers: a main beam each side, swept back and out, with three tines.
  for (const s of [-1, 1]) {
    const root: XYZ = [s * 0.2, 4.55, 2.45]
    const a: XYZ = [s * 0.62, 5.1, 2.2]
    const b: XYZ = [s * 0.98, 5.6, 1.85]
    const tip: XYZ = [s * 1.08, 6.0, 1.45]
    body.strut(root, a, 0.11, 0.1, ANTLER, 5)
    body.strut(a, b, 0.1, 0.08, ANTLER, 5)
    body.strut(b, tip, 0.08, 0.05, ANTLER, 5)
    body.strut(a, [s * 0.55, 5.6, 2.62], 0.07, 0.04, ANTLER, 5)
    body.strut(b, [s * 1.4, 5.95, 2.1], 0.07, 0.04, ANTLER, 5)
    body.strut(b, [s * 0.78, 6.0, 2.0], 0.06, 0.04, ANTLER, 5)
  }

  // Harness: a red collar with gold bells, and a red girth round the barrel.
  // The collar lies square to the neck: its ring's +z normal turned onto it.
  const tilt = -Math.atan2(NECK_AXIS.y, NECK_AXIS.z)
  body.add(new TorusGeometry(COLLAR_R, 0.11, 5, 14), RED, COLLAR, [tilt, 0, 0])
  body.add(new TorusGeometry(0.88, 0.09, 5, 16), RED, [0, 2.65, 0.45], [0, 0, 0], [0.98, 1, 1])
  for (let i = 0; i < 7; i += 1) {
    const t = ((i - 3) / 3) * 1.2
    const p = new Vector3(...COLLAR)
      .addScaledVector(COLLAR_E1, Math.sin(t) * (COLLAR_R + 0.08))
      .addScaledVector(COLLAR_E2, Math.cos(t) * (COLLAR_R + 0.08))
    glow.add(ball(0.11, 6, 5), GOLD, [p.x, p.y, p.z])
  }

  body.frame = saved
  glow.frame = new Matrix4()
}

/** The reins: from each glove to the near side of the collar, sagging a little. */
function reins(body: Kit): void {
  const side = new Vector3(...COLLAR).addScaledVector(COLLAR_E1, -(COLLAR_R + 0.05))
  for (const s of [-1, 1]) {
    const hand: XYZ = [s * 1.0, 3.75, SANTA_Z + 2.05]
    const end = reindeerToModel(side.x, side.y + s * 0.12, side.z)
    const mid: XYZ = [(hand[0] + end[0]) / 2, (hand[1] + end[1]) / 2 - 0.45, (hand[2] + end[2]) / 2]
    body.strut(hand, mid, 0.05, 0.05, RED_DEEP, 4)
    body.strut(mid, end, 0.05, 0.05, RED_DEEP, 4)
  }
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

/** One tuft: three thin blades leaning out, standing on y = 0. */
function tuft(body: Kit, x: number, z: number, size: number, hex: string, turn: number): void {
  for (let i = 0; i < 3; i += 1) {
    const a = turn + (i / 3) * Math.PI * 2
    const h = size * (0.8 + 0.25 * i)
    const blade = new ConeGeometry(0.05 * size + 0.03, h, 3)
    blade.translate(0, h / 2, 0)
    body.add(blade, hex, [x + Math.cos(a) * 0.06, 0, z + Math.sin(a) * 0.06], [Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35])
  }
}

/**
 * Darker trampled grass round the runners and hooves, where a real display's
 * lawn is walked down, so the pieces read as standing IN the grass.
 */
function grass(body: Kit): void {
  const random = rng(0x5a17a)
  const ring = (cx: number, cz: number, rx: number, rz: number, turn: number, count: number) => {
    const c = Math.cos(turn)
    const s = Math.sin(turn)
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2 + random() * 0.4
      const k = 0.82 + random() * 0.18
      const u = Math.cos(a) * rx * k
      const v = Math.sin(a) * rz * k
      tuft(body, cx + u * c + v * s, cz - u * s + v * c, 0.28 + random() * 0.22, TUFTS[i % TUFTS.length], random() * 6.28)
    }
  }
  ring(SLEIGH_BOX.x, SLEIGH_BOX.z, SLEIGH_BOX.hx + 0.45, SLEIGH_BOX.hz + 0.35, 0, 30)
  ring(REINDEER.x, REINDEER.z, REINDEER.hx + 0.55, REINDEER.hz + 0.45, REINDEER.yaw, 16)
}

/* --------------------------------------------------------------- build --- */

export type SantaDisplayGeometry = {
  readonly body: BufferGeometry
  readonly glow: BufferGeometry
}

export function buildSantaDisplay(): SantaDisplayGeometry {
  const body = new Kit()
  const glow = new Kit()
  sleigh(body, glow)
  santa(body)
  reindeer(body, glow)
  reins(body)
  grass(body)
  return { body: body.build(), glow: glow.build() }
}
