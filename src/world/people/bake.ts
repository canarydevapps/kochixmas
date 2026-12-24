/**
 * Turn sampled clips into the per-frame SKIN transforms one avatar is drawn
 * with. Pure arithmetic on typed arrays: no three.js, no DOM, so it runs in a
 * unit test exactly as it runs in the browser.
 *
 * ## Why bake at all
 *
 * A crowd of animated people costs CPU in two places: stepping an animation
 * mixer per person, and walking a skeleton per person to produce bone
 * matrices. Both are done ONCE here, for every frame of every clip, and the
 * result is uploaded as a texture. At draw time a person is two numbers (which
 * row to read, and a second row to blend towards); the vertex shader does the
 * rest. A hundred people then cost the CPU a hundred small attribute writes.
 *
 * ## What a row holds
 *
 * One row per sampled frame, two texels per bone:
 *
 *     texel 2b      skin rotation, a unit quaternion (x, y, z, w)
 *     texel 2b + 1  skin translation in centimetres (x, y, z, 0)
 *
 * "Skin" means bone-world composed with the inverse bind, so a vertex in its
 * bind position goes straight to its posed position:
 *
 *     posed = rotate(q, bindPosition) + t
 *
 * Both halves of that are rigid (Rocketbox bones are never scaled, which the
 * converter asserts), so a quaternion and a vector say everything a 4x4 matrix
 * would in half the texels.
 *
 * ## Retargeting
 *
 * The clips store LOCAL bone rotations, which mean the same thing on every
 * Rocketbox figure because they all share one rig. Bone LENGTHS come from the
 * avatar being baked, so a child and a tall man play the same walk on their
 * own proportions. The only translation a clip carries is the root's, and that
 * is rescaled by leg length so the feet still reach the ground.
 */

/** Seven floats per bone: position xyz, then quaternion xyzw. */
export const TRANSFORM_STRIDE = 7

/** The converter writes this in a quaternion's w when a bone has no track. */
export const NO_TRACK = -32768

/** Texels per bone in a baked row. */
export const TEXELS_PER_BONE = 2

export interface BakeClip {
  /** Sampled frames in this clip. */
  frames: number
  /** Thigh + shin of the figure the clip was captured on, cm. */
  leg: number
  /** frames x bones x 4, int16-normalised local rotations. */
  quat: Int16Array
  /** frames x 3, root position in cm with the travel removed. */
  root: Float32Array
}

export interface BakeInput {
  /** Parent of each bone, -1 for the root. Parents always precede children. */
  parents: readonly number[]
  /** Rest pose, local, `TRANSFORM_STRIDE` per bone. */
  rest: Float32Array
  /** Inverse bind as a rigid transform, `TRANSFORM_STRIDE` per bone. */
  bind: Float32Array
  /** Thigh + shin of this avatar, cm. */
  leg: number
  clips: readonly BakeClip[]
}

export interface BakeOutput {
  /** RGBA float texels, `width` x `height`. */
  data: Float32Array
  width: number
  height: number
  /** First row of each clip, in the order the clips were given. */
  firstRow: number[]
}

/** out = a * b (Hamilton product), all xyzw. */
function mulQuat(
  out: Float32Array,
  o: number,
  ax: number,
  ay: number,
  az: number,
  aw: number,
  bx: number,
  by: number,
  bz: number,
  bw: number,
): void {
  out[o] = aw * bx + ax * bw + ay * bz - az * by
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz
}

/** out = rotate(q, v) + add. */
function rotateAdd(
  out: Float32Array,
  o: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  vx: number,
  vy: number,
  vz: number,
  ax: number,
  ay: number,
  az: number,
): void {
  // t = 2 * cross(q.xyz, v);  v' = v + q.w * t + cross(q.xyz, t)
  const tx = 2 * (qy * vz - qz * vy)
  const ty = 2 * (qz * vx - qx * vz)
  const tz = 2 * (qx * vy - qy * vx)
  out[o] = vx + qw * tx + (qy * tz - qz * ty) + ax
  out[o + 1] = vy + qw * ty + (qz * tx - qx * tz) + ay
  out[o + 2] = vz + qw * tz + (qx * ty - qy * tx) + az
}

export function bakeSkinRows(input: BakeInput): BakeOutput {
  const bones = input.parents.length
  const width = bones * TEXELS_PER_BONE
  const height = input.clips.reduce((sum, clip) => sum + clip.frames, 0)
  const data = new Float32Array(width * height * 4)
  const firstRow: number[] = []

  // World rotation and position of every bone for the frame being baked.
  const worldQ = new Float32Array(bones * 4)
  const worldP = new Float32Array(bones * 3)

  let row = 0
  for (const clip of input.clips) {
    firstRow.push(row)
    const rootScale = clip.leg > 0 ? input.leg / clip.leg : 1
    for (let f = 0; f < clip.frames; f++, row++) {
      for (let b = 0; b < bones; b++) {
        const r = b * TRANSFORM_STRIDE
        const c = (f * bones + b) * 4

        // Local rotation: the clip's, or the rest pose where it has no track.
        let lx: number
        let ly: number
        let lz: number
        let lw: number
        if (clip.quat[c + 3] === NO_TRACK) {
          lx = input.rest[r + 3]
          ly = input.rest[r + 4]
          lz = input.rest[r + 5]
          lw = input.rest[r + 6]
        } else {
          lx = clip.quat[c]
          ly = clip.quat[c + 1]
          lz = clip.quat[c + 2]
          lw = clip.quat[c + 3]
          const inv = 1 / (Math.hypot(lx, ly, lz, lw) || 1)
          lx *= inv
          ly *= inv
          lz *= inv
          lw *= inv
        }

        // Local position: the avatar's own bone offset, except the root, which
        // the clip moves (hip bob, sway, sitting down).
        let px = input.rest[r]
        let py = input.rest[r + 1]
        let pz = input.rest[r + 2]
        const parent = input.parents[b]
        if (parent < 0) {
          px = clip.root[f * 3] * rootScale
          py = clip.root[f * 3 + 1] * rootScale
          pz = clip.root[f * 3 + 2] * rootScale
          worldQ[b * 4] = lx
          worldQ[b * 4 + 1] = ly
          worldQ[b * 4 + 2] = lz
          worldQ[b * 4 + 3] = lw
          worldP[b * 3] = px
          worldP[b * 3 + 1] = py
          worldP[b * 3 + 2] = pz
        } else {
          const pq = parent * 4
          const qx = worldQ[pq]
          const qy = worldQ[pq + 1]
          const qz = worldQ[pq + 2]
          const qw = worldQ[pq + 3]
          mulQuat(worldQ, b * 4, qx, qy, qz, qw, lx, ly, lz, lw)
          rotateAdd(
            worldP,
            b * 3,
            qx,
            qy,
            qz,
            qw,
            px,
            py,
            pz,
            worldP[parent * 3],
            worldP[parent * 3 + 1],
            worldP[parent * 3 + 2],
          )
        }

        // Skin = world o inverseBind.
        const wq = b * 4
        const o = (row * width + b * TEXELS_PER_BONE) * 4
        mulQuat(
          data,
          o,
          worldQ[wq],
          worldQ[wq + 1],
          worldQ[wq + 2],
          worldQ[wq + 3],
          input.bind[r + 3],
          input.bind[r + 4],
          input.bind[r + 5],
          input.bind[r + 6],
        )
        rotateAdd(
          data,
          o + 4,
          worldQ[wq],
          worldQ[wq + 1],
          worldQ[wq + 2],
          worldQ[wq + 3],
          input.bind[r],
          input.bind[r + 1],
          input.bind[r + 2],
          worldP[b * 3],
          worldP[b * 3 + 1],
          worldP[b * 3 + 2],
        )
        data[o + 7] = 0
      }
    }
  }

  return { data, width, height, firstRow }
}
