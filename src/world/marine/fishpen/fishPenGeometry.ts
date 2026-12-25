/**
 * Geometry and shader snippets for the fish pen. Built once; nothing here
 * runs per frame.
 *
 *  - `buildFishGeometry`: one low-poly fish, 30 triangles, length 1 along +x,
 *    nose at +0.5. Flat-shaded (non-indexed).
 *  - `addFishInstances`: the per-fish swim numbers as instanced attributes.
 *  - `buildFenceGeometry`: two straight open runs (bank to island, island to
 *    bank) of posts, top rope, waterline rope and floats, merged,
 *    vertex-coloured. One draw call.
 *  - `buildNetGeometry`: the net ribbon from the top rope down into the water,
 *    with `aNetUv` = (metres along, metres up from the hem). One draw call.
 *  - `FISH_SWIM_*_GLSL` / `THROUGH_SURFACE_GLSL`: the vertex maths.
 */

import { BufferGeometry, Color, Float32BufferAttribute, InstancedBufferAttribute } from 'three'
import {
  FENCE_RUNS,
  FLOAT_SPACING,
  NET_DEPTH,
  PEN_WATER_Y,
  POST_ABOVE_WATER,
  POST_FOOT_Y,
  ROPE_ABOVE_WATER,
  planFencePosts,
  runLength,
  runPointAt,
  type Fish,
} from './fishPenPlan'

/* --------------------------------------------------------------- fish --- */

/** One fish, length 1 along +x (nose +0.5, tail tip -0.5), up +y, flank ±z. */
export function buildFishGeometry(): BufferGeometry {
  const nose = [0.5, 0, 0]
  // Rings: x, half-height, half-width.
  const rings = [
    [0.3, 0.13, 0.06],
    [0.05, 0.17, 0.08],
    [-0.2, 0.1, 0.045],
  ]
  const R = rings.map((r) => [
    [r[0], r[1], 0], // top
    [r[0], 0, r[2]], // +z
    [r[0], -r[1], 0], // bottom
    [r[0], 0, -r[2]], // -z
  ])
  const tailRoot = [-0.3, 0, 0]
  const tris: number[][][] = []
  // Nose fan. Counter-clockwise seen from outside.
  for (let k = 0; k < 4; k++) tris.push([nose, R[0][k], R[0][(k + 1) % 4]])
  // Bands.
  for (let r = 0; r < R.length - 1; r++) {
    for (let k = 0; k < 4; k++) {
      const a = R[r][k]
      const b = R[r][(k + 1) % 4]
      const c = R[r + 1][k]
      const d = R[r + 1][(k + 1) % 4]
      tris.push([a, c, b], [b, c, d])
    }
  }
  // Back fan to the tail root.
  const last = R[R.length - 1]
  for (let k = 0; k < 4; k++) tris.push([tailRoot, last[(k + 1) % 4], last[k]])
  // Tail fin, both faces.
  const tRoot = [-0.27, 0, 0]
  const tTop = [-0.5, 0.17, 0]
  const tBot = [-0.5, -0.17, 0]
  const tNotch = [-0.43, 0, 0]
  tris.push([tRoot, tNotch, tTop], [tRoot, tTop, tNotch])
  tris.push([tRoot, tBot, tNotch], [tRoot, tNotch, tBot])
  // Dorsal fin, both faces.
  const d0 = [0.14, 0.15, 0]
  const d1 = [-0.14, 0.09, 0]
  const d2 = [-0.08, 0.27, 0]
  tris.push([d0, d1, d2], [d0, d2, d1])

  const pos: number[] = []
  for (const t of tris) for (const v of t) pos.push(v[0], v[1], v[2])
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/**
 * Per-fish swim numbers as instanced attributes on `geometry`:
 *  aLoopA  = (cx, cz, a, b)
 *  aLoopB  = (rot, omega, phase, depth)
 *  aSwim   = (lateral, wobble, bob, length)
 *  aLook   = (pattern, beat, seed, 0)
 *  aColor2 = second colour (linear)
 * The base colour goes in the mesh's instanceColor.
 */
export function addFishInstances(geometry: BufferGeometry, fish: readonly Fish[]): void {
  const n = fish.length
  const loopA = new Float32Array(n * 4)
  const loopB = new Float32Array(n * 4)
  const swim = new Float32Array(n * 4)
  const look = new Float32Array(n * 4)
  const color2 = new Float32Array(n * 3)
  const c = new Color()
  fish.forEach((f, i) => {
    loopA.set([f.cx, f.cz, f.a, f.b], i * 4)
    loopB.set([f.rot, f.omega, f.phase, f.depth], i * 4)
    swim.set([f.lateral, f.wobble, f.bob, f.length], i * 4)
    look.set([f.pattern, f.beat, (i * 0.6180339887) % 1, 0], i * 4)
    c.set(f.color2)
    color2.set([c.r, c.g, c.b], i * 3)
  })
  geometry.setAttribute('aLoopA', new InstancedBufferAttribute(loopA, 4))
  geometry.setAttribute('aLoopB', new InstancedBufferAttribute(loopB, 4))
  geometry.setAttribute('aSwim', new InstancedBufferAttribute(swim, 4))
  geometry.setAttribute('aLook', new InstancedBufferAttribute(look, 4))
  geometry.setAttribute('aColor2', new InstancedBufferAttribute(color2, 3))
}

/** Shared uniforms for the through-the-surface depth trick. */
export const THROUGH_SURFACE_PARS_GLSL = /* glsl */ `
uniform float uWaterY;
uniform float uLiftY;
uniform float uLiftOn;
`

/** Vertex-shader declarations for the swim. */
export const FISH_SWIM_PARS_GLSL = /* glsl */ `
uniform float uTime;
attribute vec4 aLoopA;
attribute vec4 aLoopB;
attribute vec4 aSwim;
attribute vec4 aLook;
attribute vec3 aColor2;
varying vec3 vFishLocal;
varying vec3 vFishC2;
varying float vFishPattern;
varying float vFishSeed;
varying float vFishDepth;
`

/**
 * Replaces <beginnormal_vertex>: works out the fish's frame once (these
 * variables stay in scope for <begin_vertex>), wiggles the tail and turns the
 * normal with the body. THE SAME MATHS AS `fishPositionAt`.
 */
export const FISH_SWIM_NORMAL_GLSL = /* glsl */ `
float fPhi = aLoopB.z + aLoopB.y * uTime;
float fCr = cos(aLoopB.x);
float fSr = sin(aLoopB.x);
float fDir = aLoopB.y < 0.0 ? -1.0 : 1.0;
vec2 fTan = vec2(-aLoopA.z * sin(fPhi), aLoopA.w * cos(fPhi)) * fDir;
vec2 fFwd = normalize(vec2(fCr * fTan.x - fSr * fTan.y, fSr * fTan.x + fCr * fTan.y));
vec2 fSide = vec2(-fFwd.y, fFwd.x);
float fLat = aSwim.x + aSwim.y * sin(uTime * 1.3 + aLoopB.z * 3.0);
vec2 fLoc = vec2(aLoopA.z * cos(fPhi), aLoopA.w * sin(fPhi));
vec2 fXZ = aLoopA.xy + vec2(fCr * fLoc.x - fSr * fLoc.y, fSr * fLoc.x + fCr * fLoc.y) + fSide * fLat;
float fY = uWaterY - aLoopB.w + aSwim.z * sin(uTime * 0.9 + aLoopB.z * 2.0);
// Tail beat: a travelling wave, strongest at the tail.
float fWag = smoothstep(0.25, -0.5, position.x);
float fBend = sin(uTime * aLook.y + aLook.z * 6.2832 - position.x * 5.0) * 0.11 * fWag;
vec3 fLocal = position;
fLocal.z += fBend;
// World basis: forward, up, and forward x up for local +z.
vec3 fF = vec3(fFwd.x, 0.0, fFwd.y);
vec3 fS = vec3(-fFwd.y, 0.0, fFwd.x);
vec3 objectNormal = normalize(fF * normal.x + vec3(0.0, normal.y, 0.0) + fS * normal.z);
vFishLocal = position;
vFishC2 = aColor2;
vFishPattern = aLook.x;
vFishSeed = aLook.z;
vFishDepth = aLoopB.w;
#ifdef USE_TANGENT
vec3 objectTangent = vec3( tangent.xyz );
#endif
`

/** Replaces <begin_vertex>: the body in world metres (the mesh has no transform). */
export const FISH_SWIM_BEGIN_GLSL = /* glsl */ `
vec3 fBody = fLocal * aSwim.w;
vec3 transformed = vec3(fXZ.x, fY, fXZ.y) + fF * fBody.x + vec3(0.0, fBody.y, 0.0) + fS * fBody.z;
float surfaceDepth = uWaterY - transformed.y;
`

/**
 * Appended after <project_vertex>: draws an under-water point at the depth of
 * the water surface it is seen through, so the opaque water does not hide it
 * but anything in front of that water (banks, the island, boats, people)
 * still does. Screen position is unchanged: it looks as if the water were
 * clear. `uLiftY` lifts the stand-in surface clear of the swell; `uLiftOn`
 * switches the trick off (e.g. once the water is see-through itself).
 *
 * Expects `surfaceDepth` (metres below still water) to be in scope.
 */
export const THROUGH_SURFACE_GLSL = /* glsl */ `
if (uLiftOn > 0.5 && surfaceDepth > 0.02) {
  // Shallower points get a higher plane, so fish still sort among themselves.
  float planeY = uWaterY + uLiftY - 0.1 * min(surfaceDepth, 2.0);
  vec3 pn = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  vec3 pp = (viewMatrix * vec4(0.0, planeY, 0.0, 1.0)).xyz;
  bool ortho = projectionMatrix[3][3] == 1.0;
  vec3 ro = ortho ? vec3(mvPosition.xy, 0.0) : vec3(0.0);
  vec3 rd = mvPosition.xyz - ro;
  float den = dot(pn, rd);
  if (abs(den) > 1e-6) {
    float tHit = dot(pn, pp - ro) / den;
    if (tHit > 0.0 && tHit < 1.0) {
      vec4 proxy = projectionMatrix * vec4(ro + rd * tHit, 1.0);
      gl_Position.z = proxy.z / proxy.w * gl_Position.w;
    }
  }
}
`

/* -------------------------------------------------------------- fence --- */

const POST_COLOR = new Color('#6b4a2e')
const ROPE_COLOR = new Color('#d9c9a0')
const FLOAT_COLORS = [new Color('#ff3b1f'), new Color('#ffffff'), new Color('#ffd21f')]

type Builder = { pos: number[]; nrm: number[]; col: number[] }

/** Two triangles, corners counter-clockwise seen from outside. */
function pushQuad(b: Builder, p: number[][], n: number[], c: Color) {
  for (const i of [0, 1, 2, 0, 2, 3]) {
    b.pos.push(p[i][0], p[i][1], p[i][2])
    b.nrm.push(n[0], n[1], n[2])
    b.col.push(c.r, c.g, c.b)
  }
}

/** A square post from y0 to y1, half-size h, turned by yaw. No bottom. 10 triangles. */
function pushPost(b: Builder, x: number, z: number, y0: number, y1: number, h: number, yaw: number, c: Color) {
  const cs = Math.cos(yaw)
  const sn = Math.sin(yaw)
  const corner = (u: number, v: number) => [x + cs * u - sn * v, z + sn * u + cs * v]
  // Clockwise in (x, z) seen from above (+y), so the side normals point out.
  const k = [corner(-h, -h), corner(-h, h), corner(h, h), corner(h, -h)]
  for (let i = 0; i < 4; i++) {
    const a = k[i]
    const d = k[(i + 1) % 4]
    const mx = (a[0] + d[0]) / 2 - x
    const mz = (a[1] + d[1]) / 2 - z
    const ml = Math.hypot(mx, mz) || 1
    pushOriented(b, [[a[0], y0, a[1]], [d[0], y0, d[1]], [d[0], y1, d[1]], [a[0], y1, a[1]]], [mx / ml, 0, mz / ml], c)
  }
  const top = c.clone().multiplyScalar(0.8)
  pushOriented(b, [[k[0][0], y1, k[0][1]], [k[3][0], y1, k[3][1]], [k[2][0], y1, k[2][1]], [k[1][0], y1, k[1][1]]], [0, 1, 0], top)
}

/** A thin square rope from a to e, 4 sides, 8 triangles. */
function pushRope(b: Builder, a: number[], e: number[], r: number, c: Color) {
  const dx = e[0] - a[0]
  const dz = e[2] - a[2]
  const len = Math.hypot(dx, dz) || 1
  const sx = -dz / len
  const sz = dx / len
  const sides = [
    [sx * r, 0, sz * r],
    [0, r, 0],
    [-sx * r, 0, -sz * r],
    [0, -r, 0],
  ]
  for (let i = 0; i < 4; i++) {
    const o0 = sides[i]
    const o1 = sides[(i + 1) % 4]
    const n = [o0[0] + o1[0], o0[1] + o1[1], o0[2] + o1[2]]
    const nl = Math.hypot(n[0], n[1], n[2]) || 1
    const quad = [
      [a[0] + o0[0], a[1] + o0[1], a[2] + o0[2]],
      [e[0] + o0[0], e[1] + o0[1], e[2] + o0[2]],
      [e[0] + o1[0], e[1] + o1[1], e[2] + o1[2]],
      [a[0] + o1[0], a[1] + o1[1], a[2] + o1[2]],
    ]
    pushOriented(b, quad, [n[0] / nl, n[1] / nl, n[2] / nl], c)
  }
}

/** Like pushQuad, but flips the winding if it disagrees with the normal. */
function pushOriented(b: Builder, p: number[][], n: number[], c: Color) {
  const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2]
  const wx = p[2][0] - p[0][0], wy = p[2][1] - p[0][1], wz = p[2][2] - p[0][2]
  const cx = uy * wz - uz * wy
  const cy = uz * wx - ux * wz
  const cz = ux * wy - uy * wx
  if (cx * n[0] + cy * n[1] + cz * n[2] < 0) pushQuad(b, [p[3], p[2], p[1], p[0]], n, c)
  else pushQuad(b, p, n, c)
}

/** An octahedron float, 8 triangles. */
function pushFloat(b: Builder, x: number, y: number, z: number, r: number, c: Color) {
  const ring = [[x + r, y, z], [x, y, z + r], [x - r, y, z], [x, y, z - r]]
  const apexes = [[x, y + r * 0.75, z], [x, y - r * 0.75, z]]
  for (let i = 0; i < 4; i++) {
    const a = ring[i]
    const d = ring[(i + 1) % 4]
    for (const apex of apexes) {
      let tri = [a, d, apex]
      const ux = d[0] - a[0], uy = d[1] - a[1], uz = d[2] - a[2]
      const wx = apex[0] - a[0], wy = apex[1] - a[1], wz = apex[2] - a[2]
      let nx = uy * wz - uz * wy
      let ny = uz * wx - ux * wz
      let nz = ux * wy - uy * wx
      // Outward = away from the float's centre.
      const ox = (a[0] + d[0] + apex[0]) / 3 - x
      const oy = (a[1] + d[1] + apex[1]) / 3 - y
      const oz = (a[2] + d[2] + apex[2]) / 3 - z
      if (nx * ox + ny * oy + nz * oz < 0) {
        tri = [a, apex, d]
        nx = -nx; ny = -ny; nz = -nz
      }
      const nl = Math.hypot(nx, ny, nz) || 1
      for (const p of tri) {
        b.pos.push(p[0], p[1], p[2])
        b.nrm.push(nx / nl, ny / nl, nz / nl)
        b.col.push(c.r, c.g, c.b)
      }
    }
  }
}

/** Posts, top rope, waterline rope and floats, merged. World metres. */
export function buildFenceGeometry(): BufferGeometry {
  const b: Builder = { pos: [], nrm: [], col: [] }
  const topY = PEN_WATER_Y + POST_ABOVE_WATER
  const ropeY = PEN_WATER_Y + ROPE_ABOVE_WATER
  const floatY = PEN_WATER_Y + 0.05
  let postIndex = 0
  let floatIndex = 0
  planFencePosts().forEach((posts, r) => {
    const run = FENCE_RUNS[r]
    // Open runs: ropes join each post to the next, not the last to the first.
    const yaw = Math.atan2(run[1][1] - run[0][1], run[1][0] - run[0][0])
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i]
      const tone = POST_COLOR.clone().multiplyScalar(0.85 + ((postIndex++ * 37) % 10) / 40)
      pushPost(b, p[0], p[1], POST_FOOT_Y, topY, 0.08, yaw, tone)
      if (i === posts.length - 1) break
      const q = posts[i + 1]
      pushRope(b, [p[0], ropeY, p[1]], [q[0], ropeY, q[1]], 0.025, ROPE_COLOR)
      pushRope(b, [p[0], floatY, p[1]], [q[0], floatY, q[1]], 0.02, ROPE_COLOR)
    }
    const len = runLength(run)
    const floats = Math.max(1, Math.round(len / FLOAT_SPACING))
    for (let i = 0; i < floats; i++) {
      const [x, z] = runPointAt(run, ((i + 0.5) / floats) * len)
      pushFloat(b, x, floatY, z, 0.12, FLOAT_COLORS[floatIndex++ % FLOAT_COLORS.length])
    }
  })
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(b.pos, 3))
  g.setAttribute('normal', new Float32BufferAttribute(b.nrm, 3))
  g.setAttribute('color', new Float32BufferAttribute(b.col, 3))
  g.computeBoundingSphere()
  return g
}

/**
 * The net: a ribbon along each fence run from the top rope to `NET_DEPTH` under
 * water, with a row of vertices just above the waterline so only the under-
 * water band is drawn through the surface. aNetUv = (metres along, metres
 * above the hem). The mesh holes are cut in the fragment shader.
 */
export function buildNetGeometry(): BufferGeometry {
  const rows = [PEN_WATER_Y - NET_DEPTH, PEN_WATER_Y + 0.04, PEN_WATER_Y + ROPE_ABOVE_WATER]
  const hem = rows[0]
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  const R = rows.length
  let along = 0
  for (const run of FENCE_RUNS) {
    const len = runLength(run)
    const cols = Math.max(1, Math.ceil(len / 0.8))
    const base = pos.length / 3
    for (let i = 0; i <= cols; i++) {
      const s = (i / cols) * len
      const [x, z] = runPointAt(run, s)
      for (const y of rows) {
        pos.push(x, y, z)
        uv.push(along + s, y - hem)
      }
    }
    for (let i = 0; i < cols; i++) {
      for (let r = 0; r < R - 1; r++) {
        const a = base + i * R + r
        const b = base + (i + 1) * R + r
        idx.push(a, b, a + 1, b, b + 1, a + 1)
      }
    }
    along += len
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('aNetUv', new Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}

export function triangleCount(g: BufferGeometry): number {
  return g.index ? g.index.count / 3 : g.getAttribute('position').count / 3
}
