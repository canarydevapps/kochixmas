/**
 * The boundary fence, as instances: one transform and one colour per post and
 * per board. Pure three.js maths -- no renderer, no React -- so the whole
 * build is counted and checked in Node by `tests/unit/fence.test.ts`.
 *
 * WHAT IT LOOKS LIKE. A rough post-and-board fence of the kind a festival
 * committee puts up for a week: square posts every 2.3-2.9 m, three planks
 * nailed across the inside face, weathered timber that was never all from the
 * same stack. Nothing is quite true -- that is the brief, "not cartoonish but
 * not surveyed either":
 *
 *   - every post leans a little, mostly along the line, and a few lean more;
 *   - posts vary in height, one in twenty noticeably;
 *   - each plank sits a couple of centimetres off its neighbours' line and
 *     slopes slightly end to end, and the plank mesh itself sags in the middle;
 *   - one plank in forty is missing and one in eighty has lost a nail and hangs;
 *   - colour varies per piece, between a warm tan and a silvered grey.
 *
 * Gates get a taller, heavier pair of posts and a cross-beam over the opening.
 *
 * Seeded from `FENCE_SEED`, so every client draws the same fence.
 */

import { Color, Euler, Matrix4, Quaternion, Vector3 } from 'three'

import { createRng } from '../layout'
import { FENCE_DIMENSIONS, FENCE_LANDS, FENCE_SEED, type FenceLand, type Vec2 } from './plan'

export type FenceInstances = {
  /** Column-major 4x4 per instance. */
  readonly matrices: Float32Array
  /** Linear RGB per instance. */
  readonly colors: Float32Array
  readonly count: number
}

export type FenceLandInstances = {
  readonly id: FenceLand['id']
  readonly posts: FenceInstances
  readonly boards: FenceInstances
}

/** Weathered timber, sRGB. Lighter than real wood so it still reads at night. */
const BOARD_TONES = ['#b4936c', '#a88964', '#bd9f78', '#9c8c78', '#ad8a62', '#a59682']
const POST_TONES = ['#8c7258', '#957b60', '#7f6c5a', '#8a7a68']
const GATE_TONE = '#6e5640'

class Builder {
  private readonly m: number[] = []
  private readonly c: number[] = []
  private readonly mat = new Matrix4()
  private readonly q = new Quaternion()
  private readonly e = new Euler(0, 0, 0, 'YXZ')
  private readonly p = new Vector3()
  private readonly s = new Vector3()
  private readonly col = new Color()

  push(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    roll: number,
    sx: number,
    sy: number,
    sz: number,
    tone: string,
    shade: number,
  ): void {
    this.e.set(pitch, yaw, roll, 'YXZ')
    this.q.setFromEuler(this.e)
    this.mat.compose(this.p.set(x, y, z), this.q, this.s.set(sx, sy, sz))
    for (const v of this.mat.elements) this.m.push(v)
    this.col.set(tone).multiplyScalar(shade)
    this.c.push(this.col.r, this.col.g, this.col.b)
  }

  done(): FenceInstances {
    return {
      matrices: new Float32Array(this.m),
      colors: new Float32Array(this.c),
      count: this.c.length / 3,
    }
  }
}

/** Yaw that turns local +x onto the xz direction `d`. */
const yawOf = (d: Vec2) => Math.atan2(-d[1], d[0])

/** Roughly normal jitter in [-1, 1], weighted to the middle. */
const soft = (rng: () => number) => (rng() + rng() + rng() - 1.5) / 1.5

function buildLand(land: FenceLand, rng: () => number): FenceLandInstances {
  const D = FENCE_DIMENSIONS
  const posts = new Builder()
  const boards = new Builder()
  const n = land.posts.length

  // Posts. Each one's yaw follows the line at that point; lean is mostly ALONG
  // the line (the way a post knocked by a crowd or a mallet goes), a little
  // across it, and a few have taken a real knock.
  for (let i = 0; i < n; i += 1) {
    const post = land.posts[i]
    const a = land.posts[Math.max(0, i - 1)]
    const b = land.posts[Math.min(n - 1, i + 1)]
    const along: Vec2 = [b.x - a.x, b.z - a.z]
    const yaw = yawOf(along) + soft(rng) * 0.05
    const knocked = rng() < 0.06 ? 2.4 : 1
    const leanAlong = soft(rng) * 0.026 * knocked
    const leanAcross = soft(rng) * 0.014 * knocked
    if (post.gate) {
      const h = D.gatePostHeight + soft(rng) * 0.03
      posts.push(post.x, -0.08, post.z, yaw, leanAcross * 0.3, leanAlong * 0.3, D.gatePostWidth, h + 0.08, D.gatePostWidth, GATE_TONE, 0.95 + rng() * 0.1)
      continue
    }
    const odd = rng()
    const h = D.postHeight + soft(rng) * 0.05 + (odd < 0.03 ? -0.14 : odd > 0.975 ? 0.12 : 0)
    const w = D.postWidth * (0.92 + rng() * 0.16)
    const tone = POST_TONES[Math.floor(rng() * POST_TONES.length)]
    posts.push(post.x, -0.06, post.z, yaw, leanAcross, leanAlong, w, h + 0.06, w * (0.95 + rng() * 0.1), tone, 0.9 + rng() * 0.18)
  }

  // Boards: three per bay, nailed on the inward face and lapped 4 cm over each
  // post so two bays' planks meet ON the post, as they would be nailed.
  const faceOffset = D.postWidth / 2 + D.boardThickness / 2
  for (let i = 0; i + 1 < n; i += 1) {
    const a = land.posts[i]
    const b = land.posts[i + 1]
    if (land.open[i]) {
      // The gate's cross-beam, centred over the opening on the posts' line.
      const len = Math.hypot(b.x - a.x, b.z - a.z) + D.gatePostWidth
      const y = D.gatePostHeight - 0.16
      boards.push((a.x + b.x) / 2, y, (a.z + b.z) / 2, yawOf([b.x - a.x, b.z - a.z]), 0, 0, len, 0.2, 0.1, GATE_TONE, 1)
      continue
    }
    const dx = b.x - a.x
    const dz = b.z - a.z
    const bay = Math.hypot(dx, dz)
    const d: Vec2 = [dx / bay, dz / bay]
    // Which side is in: the bay's own normal, turned to agree with the land's.
    let nrm: Vec2 = [-d[1], d[0]]
    const hint = land.inward[i]
    if (nrm[0] * hint[0] + nrm[1] * hint[1] < 0) nrm = [-nrm[0], -nrm[1]]
    const yaw = yawOf(d)
    for (const height of D.boardHeights) {
      const roll = rng()
      if (roll < 0.025) continue // lost
      const depth = D.boardDepth * (0.9 + rng() * 0.18)
      const tone = BOARD_TONES[Math.floor(rng() * BOARD_TONES.length)]
      const shade = 0.88 + rng() * 0.2
      const off = faceOffset + rng() * 0.008
      if (roll < 0.037) {
        // Lost a nail at one end: hangs from the other, dropped 10-16 degrees.
        const len = bay + 0.04
        const drop = -(0.17 + rng() * 0.11)
        const fromA = rng() < 0.5
        const pivot: Vec2 = fromA ? [a.x, a.z] : [b.x, b.z]
        const dir = fromA ? 1 : -1
        const cx = pivot[0] + d[0] * dir * Math.cos(drop) * (len / 2) + nrm[0] * off
        const cz = pivot[1] + d[1] * dir * Math.cos(drop) * (len / 2) + nrm[1] * off
        const cy = height + Math.sin(drop) * (len / 2)
        boards.push(cx, cy, cz, yaw, 0, drop * dir, len, depth, D.boardThickness, tone, shade)
        continue
      }
      const ha = height + soft(rng) * 0.025
      const hb = height + soft(rng) * 0.025
      const len = bay + 0.08
      const cx = (a.x + b.x) / 2 + nrm[0] * off
      const cz = (a.z + b.z) / 2 + nrm[1] * off
      const tilt = Math.atan2(hb - ha, bay)
      boards.push(cx, (ha + hb) / 2, cz, yaw + soft(rng) * 0.006, 0, tilt, len, depth, D.boardThickness, tone, shade)
    }
  }

  return { id: land.id, posts: posts.done(), boards: boards.done() }
}

/** Every instance of both fences. Deterministic; built once. */
export function buildFenceInstances(): FenceLandInstances[] {
  const rng = createRng(FENCE_SEED ^ 0x5eed)
  return FENCE_LANDS.map((land) => buildLand(land, rng))
}

/** Triangles per instance of each piece: a box, with the plank's sag split. */
export const POST_TRIANGLES = 12
export const BOARD_TRIANGLES = 20
