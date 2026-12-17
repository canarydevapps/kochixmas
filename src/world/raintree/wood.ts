/**
 * The wood of the Veli rain tree: the bole, its buttress roots and the limbs.
 *
 * This used to be a fourteen-sided cylinder with seven more cylinders stuck in
 * the top of it. That is fine from a hundred metres away and indefensible from
 * two, which is where the player now walks. What is here instead:
 *
 *  - A bole whose radius varies with height *and* bearing, so it has bark
 *    ridges running up it, six buttress plates flaring at the ground and two
 *    healed scars. The profile function lives in `crown.ts` because the string
 *    lights wrap the same surface.
 *  - Limbs that follow the shared skeleton: they leave the fork steeply, flatten
 *    towards horizontal, and each carries two secondaries that climb on into
 *    the leaf mass instead of stopping at its edge.
 *  - Vertex colour everywhere, keyed to how far a vertex stands proud of the
 *    smooth core. Crevices go dark, ridges catch light, the foot of the trunk
 *    goes green with damp. Costs one attribute and saves a texture fetch.
 *
 * The whole lot is one indexed BufferGeometry, so all the wood in the tree is
 * a single draw call — down from nine.
 */

import { BufferAttribute, BufferGeometry, Vector3 } from 'three'
import { LIMBS, TRUNK_HEIGHT, trunkRadius } from './crown'

/**
 * Bark, and the moss at its foot — IN LINEAR LIGHT.
 *
 * Vertex colours are not colour-managed: three.js hands them to the shader
 * exactly as given and multiplies them into a linear-light pipeline. These
 * started life as the sRGB components of #4a3b2c and #3d4a33, which made the
 * bole render five times too bright — a two-century rain tree that looked
 * like a pale plastic pipe, washed out further by the tree's own point light
 * sitting four metres above the fork. These are those same two colours put
 * through the sRGB-to-linear transfer function, which is what the old
 * `meshStandardMaterial color="#4a3b2c"` was doing for free.
 */
const BARK = [0.0684, 0.0439, 0.0251] as const
const MOSS = [0.0467, 0.0684, 0.0331] as const

const TRUNK_RINGS = 22
const TRUNK_SEGMENTS = 34
/** Primaries get more sides and more rings than the secondaries. */
const LIMB_SIDES = [7, 5] as const
const LIMB_STEPS = [12, 7] as const

export type WoodBuild = {
  geometry: BufferGeometry
  triangles: number
  vertices: number
  /** Lowest vertex, so the verifier can prove nothing sinks under the ground. */
  minY: number
  /** Furthest any wood reaches from the trunk axis, metres. */
  maxRadius: number
}

/**
 * Bark tone for a vertex.
 *
 * `relief` is how far this point stands proud of the smooth taper, normalised:
 * positive on a ridge, negative in a crevice. Crevices are where bark actually
 * reads from — a trunk shaded only by its silhouette looks like a dowel.
 */
function barkColor(
  out: number[],
  relief: number,
  y: number,
  theta: number,
  damp: number,
) {
  // Ridges catch light, crevices lose it, and the response is steep: the
  // relief of real bark is almost all in the shadow line down a crevice, and
  // a gentle ramp over it reads as a smooth cylinder with a faint pattern.
  const r = relief * 1.7
  const lit = 1 + (r > 0 ? 0.55 * Math.min(1, r) : 0.5 * Math.max(-1, r))
  // Patchy weathering, so the bole is not one tone all the way round.
  const patch =
    0.88 +
    0.22 * Math.sin(theta * 3.1 + y * 0.42) * Math.sin(y * 0.9 + 1.7) +
    0.08 * Math.sin(theta * 11.0 - y * 1.3)
  const shade = Math.max(0.35, Math.min(1.5, lit * patch))
  // Moss climbs the first couple of metres and favours one side.
  const moss = damp * Math.max(0, 0.55 + 0.45 * Math.sin(theta * 2.0 + 0.8))
  out[0] = BARK[0] * shade * (1 - moss) + MOSS[0] * moss
  out[1] = BARK[1] * shade * (1 - moss) + MOSS[1] * moss
  out[2] = BARK[2] * shade * (1 - moss) + MOSS[2] * moss
}

export function buildWoodGeometry(): WoodBuild {
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  const indices: number[] = []

  const rgb = [0, 0, 0]
  let minY = Infinity
  let footprint = 0

  const pushVertex = (
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
  ) => {
    positions.push(px, py, pz)
    normals.push(nx, ny, nz)
    colors.push(rgb[0], rgb[1], rgb[2])
    if (py < minY) minY = py
    const r = Math.hypot(px, pz)
    if (r > footprint) footprint = r
  }

  // --- The bole ------------------------------------------------------------
  // Rings are bunched towards the ground: that is where the buttresses are and
  // where the player's eye is. `^1.55` puts half the rings in the first fifth
  // of the height.
  const trunkFirst = positions.length / 3
  for (let i = 0; i <= TRUNK_RINGS; i++) {
    const y = TRUNK_HEIGHT * Math.pow(i / TRUNK_RINGS, 1.55)
    // The mean radius of this ring is the smooth bole the relief is measured
    // against, so a buttress plate reads as a ridge and the hollow between two
    // plates reads as a crevice — without either of them having to be known
    // about here.
    let mean = 0
    for (let j = 0; j < TRUNK_SEGMENTS; j++) {
      mean += trunkRadius(y, (j / TRUNK_SEGMENTS) * Math.PI * 2)
    }
    mean /= TRUNK_SEGMENTS

    const damp = Math.max(0, 1 - y / 2.2) * 0.5

    for (let j = 0; j <= TRUNK_SEGMENTS; j++) {
      const theta = (j / TRUNK_SEGMENTS) * Math.PI * 2
      const radius = trunkRadius(y, theta)
      const x = Math.cos(theta) * radius
      const z = Math.sin(theta) * radius

      // Analytic-ish normal: tilt the outward direction by the local slope of
      // the radius in theta and in y. Finite differences, because the radius
      // function is a stack of sines and a hand-derived gradient would rot the
      // first time anyone tunes it.
      const dT = 0.02
      const dY = 0.08
      const rPlus = trunkRadius(y, theta + dT)
      const rMinus = trunkRadius(y, theta - dT)
      const dRdT = (rPlus - rMinus) / (2 * dT)
      const yHi = Math.min(TRUNK_HEIGHT, y + dY)
      const yLo = Math.max(0, y - dY)
      const dRdY = (trunkRadius(yHi, theta) - trunkRadius(yLo, theta)) / (yHi - yLo || 1)

      // Surface tangents of P(theta, y) = (r cos t, y, r sin t):
      //   dP/dtheta = (tTx, 0, tTz)   dP/dy = (tYx, 1, tYz)
      const ct = Math.cos(theta)
      const st = Math.sin(theta)
      const tTx = dRdT * ct - radius * st
      const tTz = dRdT * st + radius * ct
      const tYx = dRdY * ct
      const tYz = dRdY * st
      // n = dP/dy x dP/dtheta, which for a plain cylinder reduces to the
      // outward radial direction — so the sign is right by construction.
      let nx = tTz
      let ny = tYz * tTx - tYx * tTz
      let nz = -tTx
      const len = Math.hypot(nx, ny, nz) || 1
      nx /= len
      ny /= len
      nz /= len

      barkColor(rgb, (radius - mean) / Math.max(0.2, mean * 0.35), y, theta, damp)
      pushVertex(x, y, z, nx, ny, nz)
    }
  }

  const stride = TRUNK_SEGMENTS + 1
  for (let i = 0; i < TRUNK_RINGS; i++) {
    for (let j = 0; j < TRUNK_SEGMENTS; j++) {
      const a = trunkFirst + i * stride + j
      const b = a + stride
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }

  // Cap the top of the bole. It sits inside the fork knot and under seven
  // limbs, but an open tube shows its inside through the gaps between them.
  const capCentre = positions.length / 3
  barkColor(rgb, 0, TRUNK_HEIGHT, 0, 0)
  pushVertex(0, TRUNK_HEIGHT, 0, 0, 1, 0)
  const capRing = positions.length / 3
  for (let j = 0; j <= TRUNK_SEGMENTS; j++) {
    const theta = (j / TRUNK_SEGMENTS) * Math.PI * 2
    const radius = trunkRadius(TRUNK_HEIGHT, theta)
    barkColor(rgb, 0, TRUNK_HEIGHT, theta, 0)
    pushVertex(Math.cos(theta) * radius, TRUNK_HEIGHT, Math.sin(theta) * radius, 0, 1, 0)
  }
  for (let j = 0; j < TRUNK_SEGMENTS; j++) {
    indices.push(capCentre, capRing + j, capRing + j + 1)
  }

  // --- The limbs -----------------------------------------------------------
  const point = new Vector3()
  const normal = new Vector3()

  for (const limb of LIMBS) {
    const sides = LIMB_SIDES[limb.order]
    const steps = Math.min(LIMB_STEPS[limb.order], limb.points.length - 1)
    if (steps < 2) continue
    const first = positions.length / 3

    for (let s = 0; s <= steps; s++) {
      // Resample the skeleton; `f` indexes the stored samples.
      const f = (s / steps) * (limb.points.length - 1)
      const i0 = Math.min(limb.points.length - 1, Math.floor(f))
      const i1 = Math.min(limb.points.length - 1, i0 + 1)
      const frac = f - i0
      point.lerpVectors(limb.points[i0], limb.points[i1], frac)
      const radius = limb.radii[i0] + (limb.radii[i1] - limb.radii[i0]) * frac
      const n1 = limb.n1[Math.min(limb.n1.length - 1, i0)]
      const n2 = limb.n2[Math.min(limb.n2.length - 1, i0)]
      const alongY = point.y

      for (let k = 0; k <= sides; k++) {
        const ang = (k / sides) * Math.PI * 2
        // Limb bark: a shallow flute so the cross-section is not a circle.
        const flute = 1 + 0.085 * Math.sin(ang * 3 + s * 0.8) + 0.05 * Math.sin(ang * 5 - s * 0.5)
        normal
          .copy(n1)
          .multiplyScalar(Math.cos(ang))
          .addScaledVector(n2, Math.sin(ang))
          .normalize()
        const r = radius * flute
        barkColor(
          rgb,
          (flute - 1) / 0.085,
          alongY,
          ang + s * 0.3,
          // Limbs never go mossy; that is a ground-level thing.
          0,
        )
        pushVertex(
          point.x + normal.x * r,
          point.y + normal.y * r,
          point.z + normal.z * r,
          normal.x,
          normal.y,
          normal.z,
        )
      }
    }

    const ring = sides + 1
    for (let s = 0; s < steps; s++) {
      for (let k = 0; k < sides; k++) {
        const a = first + s * ring + k
        const b = a + ring
        indices.push(a, b, a + 1, a + 1, b, b + 1)
      }
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(Float32Array.from(normals), 3))
  geometry.setAttribute('color', new BufferAttribute(Float32Array.from(colors), 3))
  geometry.setIndex(indices)
  geometry.computeBoundingSphere()

  return {
    geometry,
    triangles: indices.length / 3,
    vertices: positions.length / 3,
    minY,
    maxRadius: footprint,
  }
}
