import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Color,
  DoubleSide,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { createPainter, type Painter } from './geometryKit'
import { SIDES, SPEAKER_TOWER, type Side } from './speakerSite'
export { SIDES, SPEAKER_TOWER, SPEAKER_TOWER_OBBS, SPEAKER_TOWER_QUADS, towerToRig, type Side } from './speakerSite'
import type { BeatState } from './beat'

/**
 * THE GIANT SPEAKER TOWERS either side of the big DJ stage's 44 m LED wall
 * (2026-12-25, the owner: "in that big stage show big speakers on both sides,
 * very big, very big heights, multiple speakers, having wave effects").
 *
 * Each tower, from the ground up:
 *   - a steel riser plate;
 *   - EIGHT double-18 subs, two columns by four rows, every one with two big
 *     cones (surround, cone, dust cap) behind a bevelled black cabinet;
 *   - TEN mid/high boxes above them, two columns by five rows, each a 15-inch
 *     cone beside a horn;
 *   - two ground-support truss legs behind the stack to 24.6 m, a header truss
 *     across them and a flying frame from which a fourteen-box line array
 *     hangs in a J-curve down to about 17 m;
 *   - LED accent strips on every row edge and the stack corners, which pulse
 *     and chase up the tower on the kick.
 *
 * Space: RIG-LOCAL and UNSCALED (not inside DjSetup's `STAGE.scale` group):
 * origin on the ground at the rig origin, +x forward at the crowd, y up, +z
 * the DJ's right. Each tower is authored in its own TOWER-LOCAL frame (origin
 * on the ground under its centre, +x its front, symmetric in z) and placed by
 * `towerMatrix(side)`: out to `lateral`, toed in by `toe` towards the floor.
 *
 * DRAW CALLS: 4 for both towers and every effect.
 *   1  body: cabinets, baffles, grilles, surrounds, horns, truss, trim (merged)
 *   1  cones + dust caps (instanced, 52): pumped by instance matrices
 *   1  LED accent strips (merged, one ShaderMaterial on uniforms)
 *   1  sound-wave rings (instanced additive, 24): expanded in the vertex shader
 * No lights; no per-frame geometry; no material ever changes its program.
 */

/* ------------------------------------------------------------- layout --- */

const DEG = Math.PI / 180

const SUB = { w: 1.95, h: 1.22, d: 1.5, rows: 4, cols: 2, coneR: 0.42, coneZ: 0.47 } as const
const MID = { w: 1.95, h: 0.97, d: 1.3, rows: 5, cols: 2, coneR: 0.32, coneZ: -0.44 } as const
const ARRAY = { boxes: 14, w: 1.9, h: 0.52, d: 1.15, topY: 23.7, frontX: 1.1 } as const
/** Cabinet column centres, tower-local z. */
const COLUMN_Z = [-1.0, 1.0] as const

const SUB_FRONT = 1.36
const MID_FRONT = 1.2
const SUB_BASE = SPEAKER_TOWER.plinth
const MID_BASE = SUB_BASE + SUB.rows * SUB.h + 0.04
export const STACK_TOP = MID_BASE + MID.rows * MID.h

/** Tower-local -> rig-local, for one side. */
export function towerMatrix(side: Side, out = new Matrix4()): Matrix4 {
  out.makeRotationY(side * SPEAKER_TOWER.toe)
  out.setPosition(SPEAKER_TOWER.forward, 0, side * SPEAKER_TOWER.lateral)
  return out
}

/* ------------------------------------------------------------ colours --- */

const CAB = '#0c0d10'
const CAB_LIP = '#1d1f25'
const BAFFLE = '#08090b'
const GRILLE = '#24262d'
const GRILLE_SLAT = '#15161a'
const SURROUND = '#2b2d33'
const BASKET = '#5d626b'
const HORN = '#050506'
const HORN_LIP = '#33363d'
const STEEL = '#8d939d'
const STEEL_DARK = '#4f545c'
/** The stage's brand trim: the wall's magenta and the gold of the festival. */
const BRAND = '#d0217e'
const BRAND_GOLD = '#e0a526'

/* ---------------------------------------------------------- the array --- */

/** One line-array box: its centre, its down-tilt (radians) and front centre. */
type ArrayBox = { cx: number; cy: number; tilt: number; fx: number; fy: number }

/** The J-curve: flat at the top, splaying to about 32 degrees at the bottom. */
export const ARRAY_BOXES: readonly ArrayBox[] = (() => {
  const out: ArrayBox[] = []
  // Hinge = the front-top corner of the next box.
  let hx: number = ARRAY.frontX
  let hy: number = ARRAY.topY
  let tilt = 0
  for (let i = 0; i < ARRAY.boxes; i++) {
    tilt += i < 5 ? 0.6 * DEG : i < 10 ? 2.2 * DEG : 4.2 * DEG
    const c = Math.cos(tilt)
    const s = Math.sin(tilt)
    // Box frame: front +x, down -y, turned DOWN by `tilt` (rotation -tilt about z).
    const local = (x: number, y: number): [number, number] => [hx + x * c + y * s, hy - x * s + y * c]
    const [cx, cy] = local(-ARRAY.d / 2, -ARRAY.h / 2)
    const [fx, fy] = local(0, -ARRAY.h / 2)
    out.push({ cx, cy, tilt, fx, fy })
    ;[hx, hy] = local(0, -ARRAY.h)
  }
  return out
})()

/** The lowest point of the array, tower-local y. */
export const ARRAY_BOTTOM = (() => {
  const last = ARRAY_BOXES[ARRAY_BOXES.length - 1]
  return last.cy - ARRAY.h
})()

/** Tallest point of a tower above the ground (speakerSite). */
export { SPEAKER_TOWER_TOP as SPEAKER_TOWER_HEIGHT } from './speakerSite'

/* ---------------------------------------------------------- cones ------ */

export type ConeSlot = {
  /** Tower-local centre of the cone's mouth, on the baffle. */
  readonly x: number
  readonly y: number
  readonly z: number
  readonly radius: number
  readonly kind: 'sub' | 'mid'
  readonly side: Side
}

/** Every visible cone on both towers: 16 sub + 10 mid per tower. */
export const CONE_SLOTS: readonly ConeSlot[] = (() => {
  const out: ConeSlot[] = []
  for (const side of SIDES) {
    for (const col of COLUMN_Z) {
      for (let r = 0; r < SUB.rows; r++) {
        const y = SUB_BASE + SUB.h * (r + 0.5)
        for (const dz of [-SUB.coneZ, SUB.coneZ]) {
          out.push({ x: SUB_FRONT, y, z: col + dz, radius: SUB.coneR, kind: 'sub', side })
        }
      }
      for (let r = 0; r < MID.rows; r++) {
        const y = MID_BASE + MID.h * (r + 0.5)
        // The cone outboard, the horn inboard, mirrored per column.
        out.push({ x: MID_FRONT, y, z: col + Math.sign(col) * -MID.coneZ, radius: MID.coneR, kind: 'mid', side })
      }
    }
  }
  return out
})()

export const CONE_COUNT = CONE_SLOTS.length

/** Rig-local base matrix of each cone: the unit cone, sized and placed. */
export function coneBaseMatrices(): Matrix4[] {
  const tower = new Matrix4()
  return CONE_SLOTS.map((slot) => {
    towerMatrix(slot.side, tower)
    const local = new Matrix4().compose(
      new Vector3(slot.x, slot.y, slot.z),
      new Quaternion(),
      new Vector3(slot.radius, slot.radius, slot.radius),
    )
    return new Matrix4().multiplyMatrices(tower, local)
  })
}

/**
 * The unit cone: mouth radius 1 in the x = 0 plane, facing +x. The paper cone
 * recedes into the box, the dust cap bulges out of its throat. The surround
 * and the basket ring are NOT here: they stay still on the baffle (body).
 */
export function buildConeGeometry(): BufferGeometry {
  const painter = createPainter()
  // Paper cone: a frustum from the mouth (r 0.86) back to the voice coil (r 0.3).
  const cone = new CylinderGeometry(0.86, 0.3, 0.36, 18, 1, true)
  // Cylinder runs along y; turn it so the top (mouth) faces +x.
  cone.rotateZ(-Math.PI / 2)
  painter.add(cone, '#1b1c20', [-0.18, 0, 0])
  // A ring of ribbing, so the cone reads as a cone and not a black hole.
  const rib = new CylinderGeometry(0.62, 0.6, 0.02, 18, 1, true)
  rib.rotateZ(-Math.PI / 2)
  painter.add(rib, '#2a2c32', [-0.08, 0, 0])
  // Dust cap: a flattened half-sphere in the throat.
  const cap = new SphereGeometry(0.34, 14, 5, 0, Math.PI * 2, 0, Math.PI / 2)
  cap.rotateZ(-Math.PI / 2)
  painter.add(cap, '#3c3f46', [-0.3, 0, 0], undefined, [0.55, 1, 1])
  const geometry = painter.build()
  // Both faces of the open frustum are seen; the material is double-sided.
  return geometry
}

/* --------------------------------------------------------- the body ---- */

/**
 * A chamfered box: the bevelled edge of a touring cabinet. three's rounded
 * box comes unindexed; give it a trivial index so it merges with the rest.
 */
function rounded(x: number, y: number, z: number, radius: number): BufferGeometry {
  const g: BufferGeometry = new RoundedBoxGeometry(x, y, z, 1, radius)
  if (!g.index) g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i))
  return g
}

function cabinet(painter: Painter, front: number, depth: number, y: number, z: number, w: number, h: number): void {
  const cx = front - depth / 2
  painter.add(rounded(depth, h - 0.03, w - 0.03, 0.05), CAB, [cx, y, z])
  // A lip round the front: the bevelled edge the eye catches.
  painter.add(new BoxGeometry(0.05, 0.05, w - 0.1), CAB_LIP, [front - 0.01, y + h / 2 - 0.06, z])
  painter.add(new BoxGeometry(0.05, 0.05, w - 0.1), CAB_LIP, [front - 0.01, y - h / 2 + 0.06, z])
  painter.add(new BoxGeometry(0.05, h - 0.1, 0.05), CAB_LIP, [front - 0.01, y, z - w / 2 + 0.06])
  painter.add(new BoxGeometry(0.05, h - 0.1, 0.05), CAB_LIP, [front - 0.01, y, z + w / 2 - 0.06])
  // Handles on the side, which say "touring box" from the floor.
  for (const s of [-1, 1]) {
    painter.add(new BoxGeometry(0.28, 0.06, 0.04), STEEL_DARK, [cx, y + h * 0.2, z + s * (w / 2 - 0.005)])
  }
}

/** A cone's still parts on the baffle: the black recess, the surround, the basket. */
function coneMount(painter: Painter, x: number, y: number, z: number, r: number): void {
  const surround = new TorusGeometry(r * 0.93, r * 0.08, 3, 14)
  surround.rotateY(Math.PI / 2)
  painter.add(surround, SURROUND, [x, y, z])
  const basket = new TorusGeometry(r * 1.03, r * 0.035, 3, 14)
  basket.rotateY(Math.PI / 2)
  painter.add(basket, BASKET, [x + 0.005, y, z])
}

/** The face of a line-array box or a mid: a perforated grille, as slats. */
function grille(painter: Painter, x: number, y: number, z: number, w: number, h: number, rotZ = 0): void {
  painter.add(new BoxGeometry(0.03, h, w), GRILLE, [x, y, z], [0, 0, rotZ])
  const slats = Math.max(2, Math.round(h / 0.12))
  for (let i = 1; i < slats; i++) {
    const t = -h / 2 + (h * i) / slats
    painter.add(
      new BoxGeometry(0.012, 0.025, w - 0.04),
      GRILLE_SLAT,
      [x + 0.02 * Math.cos(rotZ) - t * Math.sin(rotZ), y + t * Math.cos(rotZ) + 0.02 * Math.sin(rotZ), z],
      [0, 0, rotZ],
    )
  }
}

/** A box between two points, the long axis along the segment. */
const sa = new Vector3()
const sb = new Vector3()
const sd = new Vector3()
const UP = new Vector3(0, 1, 0)
const sm = new Matrix4()
function strut(painter: Painter, a: Vector3, b: Vector3, thickness: number, hex: string): void {
  sd.subVectors(b, a)
  const length = sd.length()
  if (length < 1e-4) return
  const g = new BoxGeometry(thickness, length, thickness)
  sd.normalize()
  const axis = sb.crossVectors(UP, sd)
  const angle = Math.acos(Math.max(-1, Math.min(1, UP.dot(sd))))
  if (axis.lengthSq() > 1e-10) g.applyMatrix4(sm.makeRotationAxis(axis.normalize(), angle))
  const mid = sa.copy(a).add(b).multiplyScalar(0.5)
  painter.add(g, hex, [mid.x, mid.y, mid.z])
}

/** Square box truss between two points: four chords and a zig-zag per face. */
function truss(painter: Painter, from: Vector3, to: Vector3, section: number, pitch: number): void {
  const dir = new Vector3().subVectors(to, from)
  const length = dir.length()
  dir.normalize()
  const ref = Math.abs(dir.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)
  const u = new Vector3().crossVectors(dir, ref).normalize()
  const v = new Vector3().crossVectors(dir, u).normalize()
  const h = section / 2
  const corners = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) =>
    new Vector3().addScaledVector(u, a * h).addScaledVector(v, b * h),
  )
  for (const c of corners) strut(painter, from.clone().add(c), to.clone().add(c), 0.08, STEEL)
  const steps = Math.max(2, Math.round(length / pitch))
  for (let face = 0; face < 4; face++) {
    const c0 = corners[face]
    const c1 = corners[(face + 1) % 4]
    for (let i = 0; i < steps; i++) {
      const p0 = from.clone().addScaledVector(dir, (i / steps) * length).add(i % 2 ? c1 : c0)
      const p1 = from.clone().addScaledVector(dir, ((i + 1) / steps) * length).add(i % 2 ? c0 : c1)
      strut(painter, p0, p1, 0.045, STEEL_DARK)
    }
  }
}

/** One tower, tower-local. */
function paintTower(painter: Painter): void {
  const T = SPEAKER_TOWER
  // Riser plate and a ballast skirt round it.
  painter.add(new BoxGeometry(T.halfDepth * 2, T.plinth, T.halfWidth * 2), STEEL_DARK, [0, T.plinth / 2, 0])
  painter.add(new BoxGeometry(T.halfDepth * 2 + 0.1, 0.06, T.halfWidth * 2 + 0.1), BRAND, [0, T.plinth - 0.03, 0])

  // Subs.
  for (const col of COLUMN_Z) {
    for (let r = 0; r < SUB.rows; r++) {
      const y = SUB_BASE + SUB.h * (r + 0.5)
      cabinet(painter, SUB_FRONT, SUB.d, y, col, SUB.w, SUB.h)
      painter.add(new BoxGeometry(0.02, SUB.h - 0.16, SUB.w - 0.16), BAFFLE, [SUB_FRONT + 0.005, y, col])
      for (const dz of [-SUB.coneZ, SUB.coneZ]) coneMount(painter, SUB_FRONT + 0.02, y, col + dz, SUB.coneR)
    }
    // Mids: a cone outboard, a horn inboard.
    for (let r = 0; r < MID.rows; r++) {
      const y = MID_BASE + MID.h * (r + 0.5)
      cabinet(painter, MID_FRONT, MID.d, y, col, MID.w, MID.h)
      painter.add(new BoxGeometry(0.02, MID.h - 0.14, MID.w - 0.14), BAFFLE, [MID_FRONT + 0.005, y, col])
      const coneZ = col + Math.sign(col) * -MID.coneZ
      coneMount(painter, MID_FRONT + 0.02, y, coneZ, MID.coneR)
      const hornZ = col + Math.sign(col) * MID.coneZ
      // Horn: a dark throat behind a four-sided flare.
      painter.add(new BoxGeometry(0.04, 0.42, 0.7), HORN, [MID_FRONT - 0.01, y, hornZ])
      for (const s of [-1, 1]) {
        painter.add(new BoxGeometry(0.16, 0.035, 0.78), HORN_LIP, [MID_FRONT - 0.04, y + s * 0.23, hornZ], [0, 0, s * 0.35])
        painter.add(new BoxGeometry(0.16, 0.48, 0.035), HORN_LIP, [MID_FRONT - 0.04, y, hornZ + s * 0.38], [0, s * -0.35, 0])
      }
      painter.add(new BoxGeometry(0.03, 0.06, 0.06), '#2d3036', [MID_FRONT - 0.06, y, hornZ])
    }
  }
  // Brand trim across the top of the stack: a magenta and gold fascia.
  painter.add(new BoxGeometry(0.08, 0.34, SUB.w * 2 + 0.06), BRAND, [MID_FRONT + 0.02, STACK_TOP + 0.17, 0])
  painter.add(new BoxGeometry(0.09, 0.06, SUB.w * 2 + 0.06), BRAND_GOLD, [MID_FRONT + 0.025, STACK_TOP + 0.03, 0])
  painter.add(new BoxGeometry(MID.d, 0.34, SUB.w * 2), CAB, [MID_FRONT - MID.d / 2, STACK_TOP + 0.17, 0])

  // Ground-support truss: two legs behind the stack, a header, a flying frame.
  const top = T.trussTop
  for (const s of [-1, 1]) {
    painter.add(new BoxGeometry(1.0, 0.1, 1.0), STEEL_DARK, [T.trussX, T.plinth + 0.05, s * T.trussZ])
    truss(painter, new Vector3(T.trussX, T.plinth, s * T.trussZ), new Vector3(T.trussX, top, s * T.trussZ), 0.52, 1.5)
    // Cantilever arm forward to the flying frame.
    truss(painter, new Vector3(T.trussX, top, s * T.trussZ), new Vector3(ARRAY.frontX - 0.2, top, s * T.trussZ), 0.4, 1.2)
    // Back-stay from the arm's tip down to the leg, which is what lets it carry the array.
    strut(painter, new Vector3(ARRAY.frontX - 0.2, top - 0.2, s * T.trussZ), new Vector3(T.trussX, top - 3.4, s * T.trussZ), 0.1, STEEL)
  }
  truss(painter, new Vector3(T.trussX, top, -T.trussZ), new Vector3(T.trussX, top, T.trussZ), 0.52, 1.2)
  // Header fascia carrying the brand trim.
  painter.add(new BoxGeometry(0.1, 0.9, T.trussZ * 2 + 0.8), BRAND, [T.trussX + 0.32, top, 0])
  painter.add(new BoxGeometry(0.11, 0.12, T.trussZ * 2 + 0.8), BRAND_GOLD, [T.trussX + 0.33, top - 0.3, 0])
  // Flying frame (bumper) and the chain motors over it.
  const frameX = ARRAY.frontX - ARRAY.d / 2
  painter.add(new BoxGeometry(ARRAY.d + 0.2, 0.16, ARRAY.w + 0.2), STEEL_DARK, [frameX, ARRAY.topY + 0.25, 0])
  for (const s of [-1, 1]) {
    painter.add(new BoxGeometry(0.3, 0.35, 0.3), '#202227', [frameX, top - 0.3, s * 0.8])
    strut(painter, new Vector3(frameX, top - 0.45, s * 0.8), new Vector3(frameX, ARRAY.topY + 0.33, s * 0.8), 0.04, BASKET)
    strut(painter, new Vector3(frameX, top + 0.2, s * 0.8), new Vector3(frameX, top + 0.45, s * 0.8), 0.04, BASKET)
  }

  // The line array.
  for (const box of ARRAY_BOXES) {
    painter.add(
      rounded(ARRAY.d, ARRAY.h - 0.02, ARRAY.w, 0.04),
      CAB,
      [box.cx, box.cy, 0],
      [0, 0, -box.tilt],
    )
    grille(painter, box.fx + 0.01 * Math.cos(box.tilt), box.fy - 0.01 * Math.sin(box.tilt), 0, ARRAY.w - 0.12, ARRAY.h - 0.1, -box.tilt)
    // Rigging plates at both sides of every box.
    for (const s of [-1, 1]) {
      painter.add(new BoxGeometry(0.5, ARRAY.h * 0.9, 0.03), STEEL_DARK, [box.cx - 0.25, box.cy, s * (ARRAY.w / 2 + 0.015)], [0, 0, -box.tilt])
    }
  }
}

/** Both towers' still parts, merged, rig-local. One draw call. */
export function buildSpeakerBodyGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = []
  const m = new Matrix4()
  for (const side of SIDES) {
    const painter = createPainter()
    paintTower(painter)
    const g = painter.build()
    g.applyMatrix4(towerMatrix(side, m))
    parts.push(g)
  }
  const merged = mergeGeometries(parts, false)
  for (const g of parts) g.dispose()
  if (!merged) throw new Error('speakerTowers: nothing to merge')
  merged.computeBoundingSphere()
  return merged
}

/* ------------------------------------------------------ LED strips ----- */

const STRIP_CYAN = new Color('#19d3ff')
const STRIP_MAGENTA = new Color('#ff2fb3')
const STRIP_GOLD = new Color('#ffb02e')

/**
 * Thin emissive bars on the cabinet edges: a horizontal bar under every row,
 * the four front corners of the ground stack, and the bottom lip of every
 * line-array box. `aU` is the bar's height over the tower (0..1) for the
 * chase; `aTint` its colour.
 */
export function buildStripGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = []
  const tower = new Matrix4()
  const local = new Matrix4()
  const q = new Quaternion()
  const e = new Vector3()
  const push = (side: Side, w: number, h: number, d: number, x: number, y: number, z: number, rotZ: number, tint: Color) => {
    const g = new BoxGeometry(d, h, w)
    g.deleteAttribute('uv')
    g.deleteAttribute('normal')
    q.setFromAxisAngle(e.set(0, 0, 1), rotZ)
    local.compose(new Vector3(x, y, z), q, new Vector3(1, 1, 1))
    g.applyMatrix4(local)
    g.applyMatrix4(towerMatrix(side, tower))
    const n = g.getAttribute('position').count
    const u = new Float32Array(n).fill(Math.min(1, y / SPEAKER_TOWER.trussTop))
    const tints = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) tint.toArray(tints, i * 3)
    g.setAttribute('aU', new BufferAttribute(u, 1))
    g.setAttribute('aTint', new BufferAttribute(tints, 3))
    g.clearGroups()
    parts.push(g)
  }
  for (const side of SIDES) {
    const width = SUB.w * 2
    // Under every row, across both columns.
    for (let r = 0; r <= SUB.rows; r++) {
      push(side, width, 0.05, 0.05, SUB_FRONT + 0.03, SUB_BASE + r * SUB.h, 0, 0, r % 2 ? STRIP_MAGENTA : STRIP_CYAN)
    }
    for (let r = 1; r <= MID.rows; r++) {
      push(side, width, 0.04, 0.05, MID_FRONT + 0.03, MID_BASE + r * MID.h, 0, 0, r % 2 ? STRIP_CYAN : STRIP_MAGENTA)
    }
    // The four front corners of the ground stack, top to bottom.
    for (const z of [-SUB.w, SUB.w]) {
      push(side, 0.05, SUB.rows * SUB.h, 0.05, SUB_FRONT + 0.03, SUB_BASE + (SUB.rows * SUB.h) / 2, z, 0, STRIP_GOLD)
      push(side, 0.05, MID.rows * MID.h, 0.05, MID_FRONT + 0.03, MID_BASE + (MID.rows * MID.h) / 2, z, 0, STRIP_GOLD)
    }
    // Under the brand fascia on the header.
    push(side, SPEAKER_TOWER.trussZ * 2 + 0.8, 0.06, 0.05, SPEAKER_TOWER.trussX + 0.39, SPEAKER_TOWER.trussTop - 0.42, 0, 0, STRIP_CYAN)
    // The bottom lip of every line-array box.
    for (let i = 0; i < ARRAY_BOXES.length; i++) {
      const b = ARRAY_BOXES[i]
      const c = Math.cos(b.tilt)
      const s = Math.sin(b.tilt)
      // Front-bottom edge: front centre plus half a box down the face.
      const x = b.fx + 0.02 * c - (ARRAY.h / 2) * s
      const y = b.fy - 0.02 * s - (ARRAY.h / 2) * c
      push(side, ARRAY.w - 0.05, 0.035, 0.04, x, y, 0, -b.tilt, i % 2 ? STRIP_MAGENTA : STRIP_CYAN)
    }
  }
  const merged = mergeGeometries(parts, false)
  for (const g of parts) g.dispose()
  if (!merged) throw new Error('speakerTowers: no strips')
  merged.computeBoundingSphere()
  return merged
}

/* ------------------------------------------------------- wave rings ---- */

export const RINGS_PER_EMITTER = 4

export type RingEmitter = {
  readonly side: Side
  /** Tower-local centre of the face the waves leave. */
  readonly x: number
  readonly y: number
  /** Down-tilt of the face, radians. */
  readonly tilt: number
  /** Starting radius, metres. */
  readonly radius: number
  /** 0..1 how hard this emitter pushes air. */
  readonly strength: number
}

export const RING_EMITTERS: readonly RingEmitter[] = (() => {
  const out: RingEmitter[] = []
  const mid = ARRAY_BOXES[Math.floor(ARRAY_BOXES.length / 2)]
  for (const side of SIDES) {
    out.push({ side, x: SUB_FRONT + 0.05, y: SUB_BASE + (SUB.rows * SUB.h) / 2, tilt: 0, radius: 1.7, strength: 1 })
    out.push({ side, x: MID_FRONT + 0.05, y: MID_BASE + (MID.rows * MID.h) / 2, tilt: 0, radius: 1.4, strength: 0.7 })
    out.push({ side, x: mid.fx + 0.05, y: mid.fy, tilt: mid.tilt, radius: 1.5, strength: 0.8 })
  }
  return out
})()

export const RING_COUNT = RING_EMITTERS.length * RINGS_PER_EMITTER

/** Rig-local matrix of every ring instance: at its emitter, facing out of it. */
export function ringMatrices(): Matrix4[] {
  const out: Matrix4[] = []
  const tower = new Matrix4()
  for (const e of RING_EMITTERS) {
    towerMatrix(e.side, tower)
    const local = new Matrix4().makeRotationZ(-e.tilt).setPosition(e.x, e.y, 0)
    const m = new Matrix4().multiplyMatrices(tower, local)
    for (let k = 0; k < RINGS_PER_EMITTER; k++) out.push(m.clone())
  }
  return out
}

/**
 * The ring: a unit circle in the x = 0 plane (normal +x), as a band of 40
 * quads. `position` is the unit direction; `aEdge` is -1 inside, +1 outside,
 * and the shader sets the radius and width. Per instance, `aRing` is
 * (slot k, emitter strength, start radius, tint 0..1).
 */
export function buildRingGeometry(): BufferGeometry {
  const segments = 40
  const positions = new Float32Array((segments + 1) * 2 * 3)
  const edges = new Float32Array((segments + 1) * 2)
  const index: number[] = []
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2
    for (let j = 0; j < 2; j++) {
      const v = i * 2 + j
      positions[v * 3] = 0
      positions[v * 3 + 1] = Math.cos(a)
      positions[v * 3 + 2] = Math.sin(a)
      edges[v] = j === 0 ? -1 : 1
    }
    if (i < segments) {
      const a0 = i * 2
      index.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  g.setAttribute('aEdge', new BufferAttribute(edges, 1))
  g.setIndex(index)
  // The rings grow in the shader; bound the largest one so culling never bites.
  g.boundingSphere = null
  return g
}

/** Per-instance ring attribute, matching `ringMatrices()`'s order. */
export function ringInstanceData(): Float32Array {
  const data = new Float32Array(RING_COUNT * 4)
  let i = 0
  RING_EMITTERS.forEach((e, n) => {
    for (let k = 0; k < RINGS_PER_EMITTER; k++, i++) {
      data[i * 4] = k
      data[i * 4 + 1] = e.strength
      data[i * 4 + 2] = e.radius
      data[i * 4 + 3] = (n % 3) / 2
    }
  })
  return data
}

/* ------------------------------------------------------ the drive ------ */

/** How hard each section of the set moves air. Subtle in breakdowns. */
export function sectionGain(section: BeatState['section'], drop: boolean, build: boolean): number {
  if (drop || section === 'drop') return 1
  if (build || section === 'build') return 0.7
  if (section === 'break') return 0.22
  if (section === 'intro' || section === 'outro') return 0.42
  return 0.6
}

export type SpeakerDrive = {
  /** 0..~1.3 sub cone excursion, peaks on the kick. */
  sub: number
  /** Mid cone excursion, smaller and quicker. */
  mid: number
  /** 0..~1.5 ring brightness for the ring launched on the latest kick. */
  ringBrightness: number
  /** How far the rings grow, multiples of their start radius. */
  ringSpread: number
  /** How far forward the rings travel, metres, over their life. */
  ringPush: number
  /** 0..1 through the current beat: the age of the newest ring. */
  ringAge: number
  /** 0..1.4 height of the chase sweeping up the tower. */
  chase: number
  /** LED strip level multiplier, day-scaled. */
  strip: number
  /** Kick add-on for the strips, 0..1. Never a full on/off flash. */
  stripKick: number
}

type DriveBeat = Pick<BeatState, 'punch' | 'energy' | 'drop' | 'build' | 'section' | 'beatPhase' | 'dropImpact'>

/**
 * Beat -> speaker motion. Pure, for the tests and for the frame loop.
 * Everything here peaks at the kick (`punch` = 1, `beatPhase` = 0) and is
 * bigger on drops than in breakdowns.
 */
export function speakerDrive(beat: DriveBeat, night: number, out?: SpeakerDrive): SpeakerDrive {
  const o = out ?? {
    sub: 0,
    mid: 0,
    ringBrightness: 0,
    ringSpread: 0,
    ringPush: 0,
    ringAge: 0,
    chase: 0,
    strip: 0,
    stripKick: 0,
  }
  const gain = sectionGain(beat.section, beat.drop, beat.build)
  const energy = 0.55 + 0.45 * Math.min(1, Math.max(0, beat.energy))
  const punch = Math.min(1, Math.max(0, beat.punch))
  const impact = Math.min(1, Math.max(0, beat.dropImpact))
  o.sub = Math.pow(punch, 1.4) * gain * energy * (1 + 0.3 * impact)
  o.mid = Math.pow(punch, 2.2) * gain * energy * 0.7
  o.ringBrightness = gain * energy * (1 + 0.5 * impact) * (0.35 + 0.65 * night)
  o.ringSpread = 1.6 + 2.4 * gain + 1.2 * impact
  o.ringPush = 2 + 5 * gain
  o.ringAge = Math.min(1, Math.max(0, beat.beatPhase))
  o.chase = Math.min(1, Math.max(0, beat.beatPhase)) * 1.4
  o.strip = 0.22 + 1.6 * night
  o.stripKick = punch * (0.35 + 0.45 * gain)
  return o
}

/** Cone excursion -> its instance matrix: pushed out along +x and stretched. */
const pumpOffset = new Matrix4()
export function pumpMatrix(base: Matrix4, excursion: number, out: Matrix4): Matrix4 {
  // In cone units (radius 1): out by up to 0.3, and the cone deepens by 40%.
  pumpOffset.makeScale(1 + 0.4 * excursion, 1, 1).setPosition(0.3 * excursion, 0, 0)
  return out.multiplyMatrices(base, pumpOffset)
}

/* ------------------------------------------------------- materials ----- */

const stripVertex = /* glsl */ `
  attribute vec3 aTint;
  attribute float aU;
  uniform float uChase;
  uniform float uLevel;
  uniform float uKick;
  varying vec3 vColor;
  void main() {
    // A band of light running up the tower once per beat.
    float d = (aU - uChase) * 5.0;
    float sweep = exp(-d * d);
    float k = 0.45 + 0.55 * uKick + 0.9 * sweep * (0.3 + 0.7 * uKick);
    vColor = aTint * k * uLevel;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const stripFragment = /* glsl */ `
  varying vec3 vColor;
  void main() {
    gl_FragColor = vec4(vColor, 1.0);
  }
`

const ringVertex = /* glsl */ `
  attribute float aEdge;
  attribute vec4 aRing;
  uniform float uAge;
  uniform float uSpread;
  uniform float uPush;
  varying float vAlpha;
  varying float vEdge;
  varying float vTint;
  void main() {
    // The ring launched k beats ago: age in beats, over its four-beat life.
    float t = (uAge + aRing.x) / ${RINGS_PER_EMITTER.toFixed(1)};
    float radius = aRing.z * (1.0 + t * uSpread);
    float band = aRing.z * (0.08 + 0.22 * t);
    vec3 p = vec3(t * uPush, position.yz * (radius + aEdge * band));
    vAlpha = aRing.y * (1.0 - t) * (1.0 - t) * smoothstep(0.0, 0.04, t);
    vEdge = aEdge;
    vTint = aRing.w;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
  }
`
const ringFragment = /* glsl */ `
  uniform float uBrightness;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying float vAlpha;
  varying float vEdge;
  varying float vTint;
  void main() {
    float soft = 1.0 - abs(vEdge);
    soft *= soft;
    vec3 c = mix(uColorA, uColorB, vTint);
    gl_FragColor = vec4(c * soft * vAlpha * uBrightness, 1.0);
  }
`

export type SpeakerMaterials = {
  body: MeshStandardMaterial
  cone: MeshStandardMaterial
  strip: ShaderMaterial
  ring: ShaderMaterial
  dispose(): void
}

export function createSpeakerMaterials(): SpeakerMaterials {
  const body = new MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.15 })
  const cone = new MeshStandardMaterial({ vertexColors: true, roughness: 0.66, metalness: 0.05, side: DoubleSide })
  const strip = new ShaderMaterial({
    vertexShader: stripVertex,
    fragmentShader: stripFragment,
    uniforms: { uChase: { value: 0 }, uLevel: { value: 0.3 }, uKick: { value: 0 } },
  })
  const ring = new ShaderMaterial({
    vertexShader: ringVertex,
    fragmentShader: ringFragment,
    uniforms: {
      uAge: { value: 0 },
      uSpread: { value: 2 },
      uPush: { value: 3 },
      uBrightness: { value: 0 },
      uColorA: { value: new Color('#3ad8ff') },
      uColorB: { value: new Color('#ff4fc4') },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  })
  return {
    body,
    cone,
    strip,
    ring,
    dispose() {
      body.dispose()
      cone.dispose()
      strip.dispose()
      ring.dispose()
    },
  }
}

/** Write one frame's drive into the materials' uniforms. No recompiles. */
export function applyDrive(materials: SpeakerMaterials, drive: SpeakerDrive): void {
  const s = materials.strip.uniforms
  s.uChase.value = drive.chase
  s.uLevel.value = drive.strip
  s.uKick.value = drive.stripKick
  const r = materials.ring.uniforms
  r.uAge.value = drive.ringAge
  r.uSpread.value = drive.ringSpread
  r.uPush.value = drive.ringPush
  r.uBrightness.value = drive.ringBrightness
}

/** Draw calls for both towers and all their effects. */
export const SPEAKER_DRAW_CALLS = 4
