/**
 * A software ray caster over the rain tree's leaf cards.
 *
 * The canopy is alpha-tested quads, so neither "is the sky covered?" nor "how
 * much does this cost to draw?" can be read off the triangle list: a card is
 * mostly leaf or mostly air depending on its tile, and what the GPU pays for
 * is fragments, not triangles. This answers both questions the way the
 * renderer would — a ray per pixel, every quad it crosses, the atlas texel it
 * crosses at — with no WebGL, so it runs in the node unit suite.
 *
 * It relies on one fact about `foliage.assemble`: vertices come four to a
 * quad, in the order (-,-) (+,-) (+,+) (-,+), so a quad is the parallelogram
 * on its first, second and fourth vertices. `quadArea` below measures what
 * was actually built, which is not always what the builder meant to build.
 */

import type { BufferGeometry } from 'three'

export type LeafCast = {
  /** Quads the ray crossed, leaf or air: fragments the GPU would rasterise. */
  crossed: number
  /** Of those, how many would still be shaded with a depth test, in draw order. */
  shaded: number
  /** Distance to the nearest leaf texel, or Infinity if the ray reached the sky. */
  nearest: number
}

export type LeafCaster = {
  quadCount: number
  /**
   * Cast one ray. `order`, if given, is an index buffer over the same
   * vertices; the depth-tested count follows the order its quads appear in.
   */
  cast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    out: LeafCast,
  ): LeafCast
}

export function makeLeafCaster(
  geometry: BufferGeometry,
  atlas: Uint8Array,
  atlasSize: number,
  alphaCut: number,
  order?: ArrayLike<number>,
): LeafCaster {
  const positions = geometry.getAttribute('position').array as Float32Array
  const uvs = geometry.getAttribute('uv').array as Float32Array
  const index = order ?? (geometry.index!.array as ArrayLike<number>)
  const quadCount = index.length / 6

  // One entry per quad, in DRAW order: origin, two edges, plane normal, and
  // the uv of the origin with its two uv edges.
  const quads = new Float64Array(quadCount * 18)
  for (let q = 0; q < quadCount; q++) {
    // The six indices of a quad are a, a+1, a+2, a, a+2, a+3.
    const a = index[q * 6]
    const b = a + 1
    const d = a + 3
    const o = q * 18
    const ax = positions[a * 3]
    const ay = positions[a * 3 + 1]
    const az = positions[a * 3 + 2]
    const ex = positions[b * 3] - ax
    const ey = positions[b * 3 + 1] - ay
    const ez = positions[b * 3 + 2] - az
    const fx = positions[d * 3] - ax
    const fy = positions[d * 3 + 1] - ay
    const fz = positions[d * 3 + 2] - az
    quads[o] = ax
    quads[o + 1] = ay
    quads[o + 2] = az
    quads[o + 3] = ex
    quads[o + 4] = ey
    quads[o + 5] = ez
    quads[o + 6] = fx
    quads[o + 7] = fy
    quads[o + 8] = fz
    // Unit normal, or zero for a quad with no area, which `cast` then skips.
    let nx = ey * fz - ez * fy
    let ny = ez * fx - ex * fz
    let nz = ex * fy - ey * fx
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz)
    const flat = nl < 1e-6 * Math.sqrt((ex * ex + ey * ey + ez * ez) * (fx * fx + fy * fy + fz * fz)) + 1e-12
    nx = flat ? 0 : nx / nl
    ny = flat ? 0 : ny / nl
    nz = flat ? 0 : nz / nl
    quads[o + 9] = nx
    quads[o + 10] = ny
    quads[o + 11] = nz
    quads[o + 12] = uvs[a * 2]
    quads[o + 13] = uvs[a * 2 + 1]
    quads[o + 14] = uvs[b * 2] - uvs[a * 2]
    quads[o + 15] = uvs[b * 2 + 1] - uvs[a * 2 + 1]
    quads[o + 16] = uvs[d * 2] - uvs[a * 2]
    quads[o + 17] = uvs[d * 2 + 1] - uvs[a * 2 + 1]
  }

  const cut = alphaCut * 255

  return {
    quadCount,
    cast(ox, oy, oz, dx, dy, dz, out) {
      let crossed = 0
      let shaded = 0
      let depth = Infinity
      for (let q = 0; q < quadCount; q++) {
        const o = q * 18
        const nx = quads[o + 9]
        const ny = quads[o + 10]
        const nz = quads[o + 11]
        const denom = nx * dx + ny * dy + nz * dz
        if (denom > -1e-12 && denom < 1e-12) continue
        const px = quads[o] - ox
        const py = quads[o + 1] - oy
        const pz = quads[o + 2] - oz
        const t = (nx * px + ny * py + nz * pz) / denom
        if (t <= 1e-6) continue
        // The hit, relative to the quad's origin, in its own two edges.
        const hx = ox + dx * t - quads[o]
        const hy = oy + dy * t - quads[o + 1]
        const hz = oz + dz * t - quads[o + 2]
        const ex = quads[o + 3]
        const ey = quads[o + 4]
        const ez = quads[o + 5]
        const fx = quads[o + 6]
        const fy = quads[o + 7]
        const fz = quads[o + 8]
        // Solved through the Gram matrix rather than by projection, so a quad
        // whose edges are not perpendicular is still measured honestly. (The
        // cards' in-surface quads once were not, by a bug; this is how it was
        // found.)
        const ee = ex * ex + ey * ey + ez * ez
        const ff = fx * fx + fy * fy + fz * fz
        const ef = ex * fx + ey * fy + ez * fz
        const det = ee * ff - ef * ef
        if (det < 1e-9 * ee * ff) continue
        const he = hx * ex + hy * ey + hz * ez
        const hf = hx * fx + hy * fy + hz * fz
        const s = (he * ff - hf * ef) / det
        if (s < 0 || s > 1) continue
        const r = (hf * ee - he * ef) / det
        if (r < 0 || r > 1) continue

        crossed++
        // The depth test happens before the fragment is shaded; the alpha
        // test inside it. So a fragment behind a leaf already drawn is free,
        // and one in front of everything is paid for whether it is leaf or air.
        if (t >= depth) continue
        shaded++
        const u = quads[o + 12] + quads[o + 14] * s + quads[o + 16] * r
        const v = quads[o + 13] + quads[o + 15] * s + quads[o + 17] * r
        const tx = Math.min(atlasSize - 1, Math.max(0, Math.floor(u * atlasSize)))
        const ty = Math.min(atlasSize - 1, Math.max(0, Math.floor(v * atlasSize)))
        if (atlas[(ty * atlasSize + tx) * 4 + 3] > cut) depth = t
      }
      out.crossed = crossed
      out.shaded = shaded
      out.nearest = depth
      return out
    },
  }
}

export type ViewCost = {
  /** Rays that crossed at least one card. */
  pixels: number
  /** Of those, the share that reached no leaf at all. */
  open: number
  /** Mean cards crossed per such ray: raw overdraw. */
  layers: number
  /** Mean cards shaded per such ray once the depth test is counted. */
  shaded: number
}

/**
 * Cost and coverage of the leaves from a pinhole camera, on a small grid.
 *
 * `fovY` is the full vertical field of view in degrees, as three.js has it.
 */
export function viewCost(
  caster: LeafCaster,
  eye: [number, number, number],
  target: [number, number, number],
  fovY: number,
  width: number,
  height: number,
): ViewCost {
  // Camera basis: forward, right, up.
  let fx = target[0] - eye[0]
  let fy = target[1] - eye[1]
  let fz = target[2] - eye[2]
  const fl = Math.hypot(fx, fy, fz)
  fx /= fl
  fy /= fl
  fz /= fl
  // right = forward x worldUp, unless looking straight up or down.
  let rx = -fz
  let ry = 0
  let rz = fx
  if (Math.abs(fy) > 0.999) {
    rx = 1
    rz = 0
  }
  const rl = Math.hypot(rx, ry, rz)
  rx /= rl
  rz /= rl
  const ux = ry * fz - rz * fy
  const uy = rz * fx - rx * fz
  const uz = rx * fy - ry * fx

  const tan = Math.tan((fovY * Math.PI) / 360)
  const aspect = width / height
  const hit: LeafCast = { crossed: 0, shaded: 0, nearest: 0 }

  let pixels = 0
  let open = 0
  let crossed = 0
  let shaded = 0
  for (let j = 0; j < height; j++) {
    const sy = (1 - (2 * (j + 0.5)) / height) * tan
    for (let i = 0; i < width; i++) {
      const sx = ((2 * (i + 0.5)) / width - 1) * tan * aspect
      const dx = fx + rx * sx + ux * sy
      const dy = fy + ry * sx + uy * sy
      const dz = fz + rz * sx + uz * sy
      const dl = Math.hypot(dx, dy, dz)
      caster.cast(eye[0], eye[1], eye[2], dx / dl, dy / dl, dz / dl, hit)
      if (hit.crossed === 0) continue
      pixels++
      crossed += hit.crossed
      shaded += hit.shaded
      if (hit.nearest === Infinity) open++
    }
  }

  return {
    pixels,
    open: pixels > 0 ? open / pixels : 0,
    layers: pixels > 0 ? crossed / pixels : 0,
    shaded: pixels > 0 ? shaded / pixels : 0,
  }
}

/** Area of every quad in the geometry, summed, from its vertices. */
export function quadArea(geometry: BufferGeometry) {
  const positions = geometry.getAttribute('position').array as Float32Array
  let total = 0
  for (let a = 0; a + 3 < positions.length / 3; a += 4) {
    const ex = positions[(a + 1) * 3] - positions[a * 3]
    const ey = positions[(a + 1) * 3 + 1] - positions[a * 3 + 1]
    const ez = positions[(a + 1) * 3 + 2] - positions[a * 3 + 2]
    const fx = positions[(a + 3) * 3] - positions[a * 3]
    const fy = positions[(a + 3) * 3 + 1] - positions[a * 3 + 1]
    const fz = positions[(a + 3) * 3 + 2] - positions[a * 3 + 2]
    total += Math.hypot(ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx)
  }
  return total
}
