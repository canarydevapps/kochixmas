/**
 * Where a real person's bones are, on the CPU.
 *
 * The real people are skinned entirely on the GPU from a baked texture
 * (bake.ts), so no JavaScript object anywhere knows where anybody's hand is.
 * Something held in the hand — a glass of chai — needs exactly that, so this
 * reads it back out of the same numbers the shader reads.
 *
 * ## The arithmetic
 *
 * A baked row holds, per bone, the SKIN transform: bone-world composed with the
 * inverse bind. Applied to a point in bind space it gives that point posed. The
 * bone's own origin in bind space is where the inverse bind sends to zero:
 *
 *     inverseBind(p) = rotate(qI, p) + tI = 0   =>   p = -rotate(conj(qI), tI)
 *
 * and skinning that point gives the bone's posed position, which is exactly
 * the bone-world translation bake.ts computed on the way. Rows are blended the
 * way the shader blends them — a straight mix of the two skinned positions —
 * and the result is placed with the same yaw, scale and offset `PeopleCrowd.add`
 * gives the instance, then carried by the crowd group's world matrix.
 *
 * ## Who reports bodies
 *
 * `realPlayer.ts` (the visitor) and `remotePeople.ts` (everyone else in the
 * room) call `noteBody` with the numbers they hand the renderer, every frame
 * they draw somebody. Nothing is computed unless a listener asks: a body that
 * holds nothing costs one Map write.
 *
 * Pure arithmetic apart from the store; no three.js objects are created here.
 */

import { TEXELS_PER_BONE, TRANSFORM_STRIDE } from './bake'
import { CM, type Avatar } from './assets'

/** Bone indices in public/people/people.json (one rig for every figure). */
export const BONE = {
  HEAD: 14,
  RIGHT_HAND: 37,
  /** Base of the index finger. */
  RIGHT_INDEX: 41,
  /** Base of the middle finger: the knuckles. */
  RIGHT_MIDDLE: 44,
  /** Base of the little finger. */
  RIGHT_PINKY: 50,
} as const

/** The names those indices must carry, checked against the asset index. */
export const BONE_NAMES: Readonly<Record<number, string>> = {
  [BONE.HEAD]: 'Bip01_Head',
  [BONE.RIGHT_HAND]: 'Bip01_R_Hand',
  [BONE.RIGHT_INDEX]: 'Bip01_R_Finger1',
  [BONE.RIGHT_MIDDLE]: 'Bip01_R_Finger2',
  [BONE.RIGHT_PINKY]: 'Bip01_R_Finger4',
}

/* ------------------------------------------------------------------ maths */

/**
 * A bone's origin in bind space (cm): the point its inverse bind sends to 0.
 * Writes three floats at `out[o]`.
 */
export function bindBoneOrigin(
  bind: ArrayLike<number>,
  bone: number,
  out: Float32Array | number[],
  o = 0,
): void {
  const r = bone * TRANSFORM_STRIDE
  const tx = bind[r]
  const ty = bind[r + 1]
  const tz = bind[r + 2]
  // conj(q): negate the vector part.
  const qx = -bind[r + 3]
  const qy = -bind[r + 4]
  const qz = -bind[r + 5]
  const qw = bind[r + 6]
  const cx = 2 * (qy * tz - qz * ty)
  const cy = 2 * (qz * tx - qx * tz)
  const cz = 2 * (qx * ty - qy * tx)
  out[o] = -(tx + qw * cx + (qy * cz - qz * cy))
  out[o + 1] = -(ty + qw * cy + (qz * cx - qx * cz))
  out[o + 2] = -(tz + qw * cz + (qx * cy - qy * cx))
}

/**
 * A bind-space point skinned wholly to one bone, at one baked row, in model
 * space (cm). `data` and `width` are the baked texture's. Writes three floats.
 */
export function skinPoint(
  data: ArrayLike<number>,
  width: number,
  row: number,
  bone: number,
  px: number,
  py: number,
  pz: number,
  out: Float32Array | number[],
  o = 0,
): void {
  const t = (row * width + bone * TEXELS_PER_BONE) * 4
  const qx = data[t]
  const qy = data[t + 1]
  const qz = data[t + 2]
  const qw = data[t + 3]
  const cx = 2 * (qy * pz - qz * py)
  const cy = 2 * (qz * px - qx * pz)
  const cz = 2 * (qx * py - qy * px)
  out[o] = px + qw * cx + (qy * cz - qz * cy) + data[t + 4]
  out[o + 1] = py + qw * cy + (qz * cx - qx * cz) + data[t + 5]
  out[o + 2] = pz + qw * cz + (qx * cy - qy * cx) + data[t + 6]
}

const blendB = new Float32Array(3)

/**
 * The same, between two rows mixed by `blend` exactly as the vertex shader
 * mixes them (`PeopleCrowd`): mix(skinA(p), skinB(p), blend).
 */
export function skinPointBlended(
  data: ArrayLike<number>,
  width: number,
  rowA: number,
  rowB: number,
  blend: number,
  bone: number,
  px: number,
  py: number,
  pz: number,
  out: Float32Array | number[],
  o = 0,
): void {
  skinPoint(data, width, rowA, bone, px, py, pz, out, o)
  // The shader skips row B below this; match it so a hand never twitches.
  if (!(blend > 0.001)) return
  skinPoint(data, width, rowB, bone, px, py, pz, blendB, 0)
  out[o] += (blendB[0] - out[o]) * blend
  out[o + 1] += (blendB[1] - out[o + 1]) * blend
  out[o + 2] += (blendB[2] - out[o + 2]) * blend
}

/* ------------------------------------------------------------------ store */

/** Anything with a world matrix: the crowd group a body is drawn in. */
export type WorldFrame = { readonly matrixWorld: { readonly elements: ArrayLike<number> } }

/** One body as it was last handed to the renderer. */
export type PlacedBody = {
  avatar: Avatar
  frame: WorldFrame
  x: number
  y: number
  z: number
  /** Figure yaw about +y; 0 faces +z (PeopleCrowd's convention). */
  yaw: number
  scale: number
  rowA: number
  rowB: number
  blend: number
  /** Forward lean about the feet, radians (PeopleCrowd's `lean`): a swimmer laid flat, a sprint. */
  lean?: number
  /** `performance.now()` when it was placed, ms. */
  at: number
}

/** The key the visitor's own body is noted under. No server id has a colon. */
export const LOCAL_BODY = ':self'

const bodies = new Map<string, PlacedBody>()
let listener: ((key: string, body: PlacedBody) => void) | null = null
/** Further listeners (the beach toys carried in hands). Any number. */
const extraListeners = new Set<(key: string, body: PlacedBody) => void>()

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

/**
 * Report a body as drawn this frame. Called by `RealPlayer.update` and
 * `RemotePeople.place` with the numbers they pass `PeopleCrowd.add`.
 * Allocation-free after the first call for a key.
 */
export function noteBody(
  key: string,
  avatar: Avatar,
  frame: WorldFrame,
  x: number,
  y: number,
  z: number,
  yaw: number,
  scale: number,
  rowA: number,
  rowB: number,
  blend: number,
  lean = 0,
): void {
  let body = bodies.get(key)
  if (body === undefined) {
    body = { avatar, frame, x, y, z, yaw, scale, rowA, rowB, blend, lean, at: 0 }
    bodies.set(key, body)
  }
  body.avatar = avatar
  body.frame = frame
  body.x = x
  body.y = y
  body.z = z
  body.yaw = yaw
  body.scale = scale
  body.rowA = rowA
  body.rowB = rowB
  body.blend = blend
  body.lean = lean
  body.at = now()
  if (listener !== null) listener(key, body)
  if (extraListeners.size > 0) for (const extra of extraListeners) extra(key, body)
}

/** The body last noted under `key`, if any. */
export function placedBody(key: string): PlacedBody | undefined {
  return bodies.get(key)
}

/**
 * Be told the moment a body is placed, so whatever rides it is moved in the
 * same frame whatever order the frame callbacks run in. ONE listener (the
 * held-food layer); setting another replaces it. Returns an unsubscribe.
 */
export function onBodyPlaced(next: (key: string, body: PlacedBody) => void): () => void {
  listener = next
  return () => {
    if (listener === next) listener = null
  }
}

/**
 * As `onBodyPlaced`, but alongside it rather than instead of it: for a second
 * thing that rides bodies (a beach ball in somebody's hands). Keep it cheap;
 * it runs for every body drawn. Returns an unsubscribe.
 */
export function addBodyListener(next: (key: string, body: PlacedBody) => void): () => void {
  extraListeners.add(next)
  return () => {
    extraListeners.delete(next)
  }
}

/** Forget bodies not placed for `olderThanMs`. Cheap; call now and then. */
export function pruneBodies(olderThanMs: number): void {
  const cutoff = now() - olderThanMs
  for (const [key, body] of bodies) if (body.at < cutoff) bodies.delete(key)
}

/** For tests. */
export function resetBodies(): void {
  bodies.clear()
  listener = null
  extraListeners.clear()
  standResolver = null
}

/* ------------------------------------------------------------ stand clip */

let standResolver: ((key: string) => string | null) | null = null

/**
 * The clip a body that is standing still should play instead of its idle, or
 * null for the idle. Asked by `RealPlayer` and `RemotePeople` every frame a
 * body stands; answered by whoever has set a resolver (somebody holding food
 * holds it up in front of them).
 */
export function standClipFor(key: string): string | null {
  return standResolver === null ? null : standResolver(key)
}

/** Install the stand-clip resolver. Returns an uninstall. */
export function setStandClipResolver(next: (key: string) => string | null): () => void {
  standResolver = next
  return () => {
    if (standResolver === next) standResolver = null
  }
}

/* -------------------------------------------------------------- the hand */

/** The right palm, in world metres. */
export type HandFrame = {
  /** Middle of the palm. */
  x: number
  y: number
  z: number
  /** Unit vector out of the palm (the side a held thing is on). */
  nx: number
  ny: number
  nz: number
  /** Unit vector the body faces, in the ground plane. */
  fx: number
  fz: number
}

const originsOf = new WeakMap<Avatar, Float32Array>()
const HAND_BONES = [BONE.RIGHT_HAND, BONE.RIGHT_MIDDLE, BONE.RIGHT_INDEX, BONE.RIGHT_PINKY]

/** Bind-space origins of the four hand bones, cached per figure. */
function handOrigins(avatar: Avatar): Float32Array | null {
  let origins = originsOf.get(avatar)
  if (origins !== undefined) return origins
  const bind = avatar.bind
  if (bind === undefined || bind.length < (BONE.RIGHT_PINKY + 1) * TRANSFORM_STRIDE) return null
  origins = new Float32Array(HAND_BONES.length * 3)
  for (let i = 0; i < HAND_BONES.length; i++) bindBoneOrigin(bind, HAND_BONES[i], origins, i * 3)
  originsOf.set(avatar, origins)
  return origins
}

/** Posed hand bones in model space: wrist, knuckles, index, pinky (cm). */
const posed = new Float32Array(12)

/**
 * The palm in MODEL space (cm, figure facing +z), into `out` as
 * [x, y, z, nx, ny, nz]. False if the figure carries no bind data.
 */
export function palmInModel(
  avatar: Avatar,
  rowA: number,
  rowB: number,
  blend: number,
  out: Float32Array | number[],
): boolean {
  const origins = handOrigins(avatar)
  if (origins === null) return false
  const image = avatar.anim.image as { data?: ArrayLike<number> | null; width?: number }
  const data = image.data
  const width = image.width
  if (data === null || data === undefined || typeof width !== 'number') return false
  for (let i = 0; i < HAND_BONES.length; i++) {
    skinPointBlended(
      data,
      width,
      rowA,
      rowB,
      blend,
      HAND_BONES[i],
      origins[i * 3],
      origins[i * 3 + 1],
      origins[i * 3 + 2],
      posed,
      i * 3,
    )
  }
  const wx = posed[0]
  const wy = posed[1]
  const wz = posed[2]
  // Halfway from the wrist to the knuckles is the middle of the palm.
  out[0] = (wx + posed[3]) * 0.5
  out[1] = (wy + posed[4]) * 0.5
  out[2] = (wz + posed[5]) * 0.5
  // Out of the palm: (index - wrist) x (pinky - wrist). For the RIGHT hand that
  // points out of the palm side; pinned against the real rig in a test.
  const ax = posed[6] - wx
  const ay = posed[7] - wy
  const az = posed[8] - wz
  const bx = posed[9] - wx
  const by = posed[10] - wy
  const bz = posed[11] - wz
  let nx = ay * bz - az * by
  let ny = az * bx - ax * bz
  let nz = ax * by - ay * bx
  const length = Math.hypot(nx, ny, nz)
  if (length > 1e-6) {
    nx /= length
    ny /= length
    nz /= length
  } else {
    nx = 1
    ny = 0
    nz = 0
  }
  out[3] = nx
  out[4] = ny
  out[5] = nz
  return true
}

const palm = new Float32Array(6)

/**
 * The right palm of a placed body, in world metres. False when it cannot be
 * known (a figure without bind data, a texture without its CPU copy).
 */
export function rightHandFrame(body: PlacedBody, out: HandFrame): boolean {
  if (!palmInModel(body.avatar, body.rowA, body.rowB, body.blend, palm)) return false
  const s = body.scale * CM
  const cos = Math.cos(body.yaw)
  const sin = Math.sin(body.yaw)
  // Model -> instance: lean about local x, then rotate about +y by yaw
  // (PeopleCrowd's matrix), scale. Without the lean, a thing in a swimmer's
  // hand hung in the air where the hand of a standing body would be.
  const lean = body.lean ?? 0
  const cl = Math.cos(lean)
  const sl = Math.sin(lean)
  const mx = palm[0]
  const my = cl * palm[1] - sl * palm[2]
  const mz = sl * palm[1] + cl * palm[2]
  const px = palm[3]
  const py = cl * palm[4] - sl * palm[5]
  const pz = sl * palm[4] + cl * palm[5]
  const ix = (cos * mx + sin * mz) * s + body.x
  const iy = my * s + body.y
  const iz = (-sin * mx + cos * mz) * s + body.z
  const nx = cos * px + sin * pz
  const ny = py
  const nz = -sin * px + cos * pz

  // Instance -> world: the crowd group's world matrix (column-major).
  const e = body.frame.matrixWorld.elements
  out.x = e[0] * ix + e[4] * iy + e[8] * iz + e[12]
  out.y = e[1] * ix + e[5] * iy + e[9] * iz + e[13]
  out.z = e[2] * ix + e[6] * iy + e[10] * iz + e[14]
  let wx = e[0] * nx + e[4] * ny + e[8] * nz
  let wy = e[1] * nx + e[5] * ny + e[9] * nz
  let wz = e[2] * nx + e[6] * ny + e[10] * nz
  const nl = Math.hypot(wx, wy, wz) || 1
  wx /= nl
  wy /= nl
  wz /= nl
  out.nx = wx
  out.ny = wy
  out.nz = wz
  // Facing: model +z through the yaw, then the group's rotation.
  const fx = e[0] * sin + e[8] * cos
  const fz = e[2] * sin + e[10] * cos
  const fl = Math.hypot(fx, fz) || 1
  out.fx = fx / fl
  out.fz = fz / fl
  return true
}
