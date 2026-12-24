/**
 * The real people are posed by a texture baked from the clips (bake.ts). A
 * mistake there bends every figure in the world the wrong way, and nothing
 * else would notice, so the arithmetic is pinned here on a two-bone figure
 * small enough to work out by hand: a hip 100 cm up, and one bone 50 cm
 * above it.
 */
import { describe, expect, it } from 'vitest'
import {
  bakeSkinRows,
  NO_TRACK,
  TEXELS_PER_BONE,
  TRANSFORM_STRIDE,
  type BakeClip,
} from '../../src/world/people/bake'

const PARENTS = [-1, 0]
const BONES = PARENTS.length
const ONE = 32767
const HALF_TURN = Math.round(Math.SQRT1_2 * ONE) // sin and cos of 45 degrees

/** position xyz then quaternion xyzw, per bone. */
function transforms(...bones: number[][]): Float32Array {
  const out = new Float32Array(bones.length * TRANSFORM_STRIDE)
  bones.forEach((bone, i) => out.set(bone, i * TRANSFORM_STRIDE))
  return out
}

const REST = transforms([0, 100, 0, 0, 0, 0, 1], [0, 50, 0, 0, 0, 0, 1])
// Inverse of each bone's rest WORLD transform.
const BIND = transforms([0, -100, 0, 0, 0, 0, 1], [0, -150, 0, 0, 0, 0, 1])

function clip(frames: number[][][], roots: number[][], leg = 80): BakeClip {
  const quat = new Int16Array(frames.length * BONES * 4)
  frames.forEach((frame, f) => frame.forEach((q, b) => quat.set(q, (f * BONES + b) * 4)))
  return { frames: frames.length, leg, quat, root: new Float32Array(roots.flat()) }
}

const IDENTITY = [0, 0, 0, ONE]
const QUARTER_TURN_Z = [0, 0, HALF_TURN, HALF_TURN]
const UNTRACKED = [0, 0, 0, NO_TRACK]

/** Where a vertex in its bind position ends up, skinned wholly to one bone. */
function pose(
  baked: ReturnType<typeof bakeSkinRows>,
  row: number,
  bone: number,
  v: [number, number, number],
): [number, number, number] {
  const o = (row * baked.width + bone * TEXELS_PER_BONE) * 4
  const [qx, qy, qz, qw, tx, ty, tz] = baked.data.subarray(o, o + 7)
  const cx = 2 * (qy * v[2] - qz * v[1])
  const cy = 2 * (qz * v[0] - qx * v[2])
  const cz = 2 * (qx * v[1] - qy * v[0])
  return [
    v[0] + qw * cx + (qy * cz - qz * cy) + tx,
    v[1] + qw * cy + (qz * cx - qx * cz) + ty,
    v[2] + qw * cz + (qx * cy - qy * cx) + tz,
  ]
}

function expectPoint(actual: number[], expected: number[]): void {
  expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 2))
}

describe('baking clips into skin rows', () => {
  it('lays out one row per frame and two texels per bone', () => {
    const baked = bakeSkinRows({
      parents: PARENTS,
      rest: REST,
      bind: BIND,
      leg: 80,
      clips: [
        clip([[IDENTITY, IDENTITY]], [[0, 100, 0]]),
        clip(
          [
            [IDENTITY, IDENTITY],
            [IDENTITY, IDENTITY],
            [IDENTITY, IDENTITY],
          ],
          [
            [0, 100, 0],
            [0, 100, 0],
            [0, 100, 0],
          ],
        ),
      ],
    })
    expect(baked.width).toBe(BONES * TEXELS_PER_BONE)
    expect(baked.height).toBe(4)
    expect(baked.firstRow).toEqual([0, 1])
    expect(baked.data.length).toBe(baked.width * baked.height * 4)
  })

  it('leaves the figure exactly in its bind pose when the clip is the rest pose', () => {
    const baked = bakeSkinRows({
      parents: PARENTS,
      rest: REST,
      bind: BIND,
      leg: 80,
      clips: [clip([[IDENTITY, IDENTITY]], [[0, 100, 0]])],
    })
    expectPoint(pose(baked, 0, 0, [7, 120, 3]), [7, 120, 3])
    expectPoint(pose(baked, 0, 1, [-4, 160, 9]), [-4, 160, 9])
  })

  it('carries a child bone round with its parent', () => {
    // The hip turns a quarter turn about z (up swings to the left); the upper
    // bone has no track, so it keeps its rest rotation and simply follows.
    const baked = bakeSkinRows({
      parents: PARENTS,
      rest: REST,
      bind: BIND,
      leg: 80,
      clips: [clip([[QUARTER_TURN_Z, UNTRACKED]], [[0, 100, 0]])],
    })
    // The upper bone's joint: 50 above the hip, so now 50 to its left.
    expectPoint(pose(baked, 0, 1, [0, 150, 0]), [-50, 100, 0])
    // A point 10 further up the upper bone.
    expectPoint(pose(baked, 0, 1, [0, 160, 0]), [-60, 100, 0])
    // The hip joint itself does not move.
    expectPoint(pose(baked, 0, 0, [0, 100, 0]), [0, 100, 0])
  })

  it('writes unit quaternions even though clips store them as int16', () => {
    const baked = bakeSkinRows({
      parents: PARENTS,
      rest: REST,
      bind: BIND,
      leg: 80,
      clips: [clip([[QUARTER_TURN_Z, QUARTER_TURN_Z]], [[0, 100, 0]])],
    })
    for (let bone = 0; bone < BONES; bone++) {
      const o = bone * TEXELS_PER_BONE * 4
      expect(Math.hypot(...baked.data.subarray(o, o + 4))).toBeCloseTo(1, 4)
    }
  })

  it('scales the hip height to the legs of the figure being baked', () => {
    // A clip captured on 80 cm legs, played by a child with 40 cm legs: the
    // hip rides at half the height, so the feet still meet the ground.
    const baked = bakeSkinRows({
      parents: PARENTS,
      rest: REST,
      bind: BIND,
      leg: 40,
      clips: [clip([[IDENTITY, IDENTITY]], [[0, 100, 0]], 80)],
    })
    expectPoint(pose(baked, 0, 0, [0, 100, 0]), [0, 50, 0])
    // Bone lengths are the figure's own and are not scaled.
    expectPoint(pose(baked, 0, 1, [0, 150, 0]), [0, 100, 0])
  })
})
