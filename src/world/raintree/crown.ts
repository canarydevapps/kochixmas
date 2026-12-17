/**
 * The shape of the Veli rain tree's crown.
 *
 * This was measured off the reference photographs rather than guessed, and it
 * is now shared by three things that must agree to the millimetre: the light
 * rig, the foliage and the opaque interior shell. Keeping it in one module is
 * what guarantees a bulb never ends up buried inside a leaf cluster.
 *
 * Silhouettes were traced from the five-year strip (2019 green, 2022 white,
 * 2023 red, 2024 blue, 2025 gold) and the 2023 red night shot:
 *
 *   year   lit width : full height
 *   2019      2.95
 *   2022      2.77
 *   2023      2.67
 *   2024      2.76
 *   2025      2.79          -> median 2.79
 *
 * So the crown is nearly three times as wide as the tree is tall: an umbrella,
 * not a half-ball.
 */

import { BufferAttribute, BufferGeometry, Vector3 } from 'three'

/** Height of the foliage apex. The real tree is about 80 ft. */
export const TREE_HEIGHT = 24

/**
 * The lowest point of the crown. Traced from the photographs the drooping rim
 * sits at 0.35-0.38 of the tree's full height, so ~9 m.
 */
export const CANOPY_RIM_Y = 9
export const CROWN_RISE = TREE_HEIGHT - CANOPY_RIM_Y

/**
 * Half the crown spread. With the radial lumps and the fringe this works out
 * at a 34.6 m half-spread against a 25.0 m apex — 2.77 wide to tall, which
 * lands on the 2.79 median of the five traced years.
 */
export const CANOPY_RADIUS = 31

/**
 * Everything on the crown is scaled about this point on the trunk axis, which
 * sits below the rim. Because the dome is star-shaped about it, scaling by
 * less than 1 gives a surface strictly inside the lit one. Every layer of the
 * tree is placed by its scale about this anchor, and that single fact is what
 * keeps the layering honest:
 *
 *   >= 1.004   bulbs, curtain strands, stars, bells   (always visible)
 *   <= 0.958   leaf clusters                          (never occlude a bulb)
 *   0.78       opaque interior shell                  (stops see-through)
 *
 * Nothing in the file may cross those bands without the comment below moving
 * with it.
 */
export const CANOPY_ANCHOR_Y = 5.5

/**
 * The opaque interior. It exists only so you cannot see the far side's bulbs
 * through a gap in the near foliage, so it sits well inside the leaves rather
 * than standing in for them — which is what it used to do, and why the tree
 * read as a black umbrella.
 */
export const SHELL_SCALE = 0.78

/** Outermost and innermost scale a leaf cluster's centre may take. */
export const FOLIAGE_OUTER = 0.934
export const FOLIAGE_INNER = 0.8
/** Hard ceiling, checked per vertex: no leaf texel may reach past this. */
export const FOLIAGE_LIMIT = 0.972

/**
 * Below the rim the dome is overhead-free, so the only lights a leaf could
 * hide there are the free-hanging curtain tails. Those drop from wherever
 * their curtain ended, and the curtains are built to end no further in than
 * this fraction of the rim — so under the skirt the envelope is the cylinder
 * at this radius, not the rim's own.
 *
 * It must stay equal to the lower bound of `uEnd` in RainTree's curtain loop.
 */
export const TAIL_RIM_U = 0.86

/** Stout low bole; rain trees fork early and spread from there. */
export const TRUNK_HEIGHT = 7.2
export const TRUNK_BASE_RADIUS = 2.5
export const TRUNK_TOP_RADIUS = 1.5
export const BRANCH_COUNT = 7
export const BRANCH_LENGTH = 13
export const BRANCH_BASE_RADIUS = 0.75
export const BRANCH_TIP_RADIUS = 0.3
/**
 * Radians above horizontal. Steep enough that every limb tip finishes under
 * the crown, and that the limbs clear the green frame at the base.
 */
export const BRANCH_TILT = 0.88

/**
 * Height of the crown at radius `u` (0 at the trunk, 1 at the rim), as a
 * fraction of CROWN_RISE.
 *
 * Fitted to the traced silhouettes, not to a sphere. Normalised crown height
 * averaged over the five years came out:
 *
 *   u    0.0   0.2   0.3   0.4   0.5   0.6   0.7   0.9
 *   h    1.00  0.97  0.93  0.85  0.73  0.60  0.50  0.36
 *
 * A hemisphere would read 1.00 / 0.98 / 0.95 / 0.92 / 0.87 / 0.80 / 0.71 /
 * 0.44 — far too tall and round through the middle. The real crown is a
 * rounded cap out to ~0.6 of the spread and then a long, almost flat skirt
 * that only falls away at the very edge: the mushroom profile.
 */
export function domeProfile(u: number) {
  if (u <= 0.6) {
    // Rounded cap: 1.00 at the trunk down to 0.60 at the shoulder.
    const t = u / 0.6
    return 1 - 0.4 * t * t
  }
  if (u <= 0.9) {
    // The skirt. Straight line through the measured 0.50 at u=0.7 and
    // 0.44 at u=0.8 — this near-horizontal run is what makes it an umbrella.
    return 0.6 - 0.8 * (u - 0.6)
  }
  // The last tenth of the spread drops away quickly: the drooping rim.
  const t = (u - 0.9) / 0.1
  return 0.36 * Math.sqrt(Math.max(0, 1 - t * t))
}

/**
 * The lit crown surface for a radius/angle, before scaling.
 *
 * The lumps are deliberately big and multi-frequency, and they get stronger
 * towards the rim: in the photographs the edge is ragged, dipping and rising
 * by metres, and nowhere near a clean circle. The vertical wobble fades to
 * nothing at u = 0 so the apex stays a single clean point.
 */
export function rawSurface(u: number, theta: number, target: Vector3) {
  const ramp = 0.35 + 0.65 * u

  const radialLump =
    1 +
    ramp *
      (0.055 * Math.sin(theta * 3 + 0.9) +
        0.04 * Math.sin(theta * 5 + 2.4) +
        0.026 * Math.sin(theta * 8 + 4.1) +
        0.03 * Math.sin(theta * 6 + u * 5))

  // Up to ~2.1 m of dip and rise in the silhouette.
  const wobble =
    Math.min(1, u / 0.12) *
    ramp *
    (0.95 * Math.sin(theta * 3 + 2.2) +
      0.7 * Math.sin(theta * 5 + 0.6) +
      0.45 * Math.sin(theta * 8 + 3.9))

  const radius = CANOPY_RADIUS * u * radialLump
  return target.set(
    radius * Math.cos(theta),
    CANOPY_RIM_Y + CROWN_RISE * domeProfile(u) + wobble,
    radius * Math.sin(theta),
  )
}

/**
 * Scratch output for `meridian`, shared rather than allocated.
 *
 * `meridian` is the innermost loop of the foliage build — tens of thousands of
 * envelope solves, a dozen steps each — and it runs only during the one-off
 * `useMemo`, single threaded. Returning an object here would allocate a few
 * hundred thousand of them for the garbage collector to find.
 */
export const meridianOut = { r: 0, y: 0 }

/**
 * The lit surface along one meridian: horizontal reach and height above the
 * anchor, with none of the trigonometry that turns those into a 3D point.
 *
 * Identical arithmetic to `rawSurface`, minus the two calls that place the
 * result around the trunk axis — which the envelope solve never needs.
 */
export function meridian(u: number, theta: number) {
  const ramp = 0.35 + 0.65 * u

  const radialLump =
    1 +
    ramp *
      (0.055 * Math.sin(theta * 3 + 0.9) +
        0.04 * Math.sin(theta * 5 + 2.4) +
        0.026 * Math.sin(theta * 8 + 4.1) +
        0.03 * Math.sin(theta * 6 + u * 5))

  const wobble =
    Math.min(1, u / 0.12) *
    ramp *
    (0.95 * Math.sin(theta * 3 + 2.2) +
      0.7 * Math.sin(theta * 5 + 0.6) +
      0.45 * Math.sin(theta * 8 + 3.9))

  meridianOut.r = CANOPY_RADIUS * u * radialLump
  meridianOut.y = CANOPY_RIM_Y + CROWN_RISE * domeProfile(u) + wobble - CANOPY_ANCHOR_Y
  return meridianOut
}

/**
 * A crown point scaled about the anchor on the trunk axis. `scale` of 1 is the
 * lit surface. Because the scaling is uniform about the anchor, the ray from
 * the anchor through the result is the same ray for every scale — which is
 * what makes "is this inside the lit surface?" a question about one number.
 */
export function canopyPoint(u: number, theta: number, scale: number, target = new Vector3()) {
  rawSurface(u, theta, target)
  target.x *= scale
  target.z *= scale
  target.y = CANOPY_ANCHOR_Y + (target.y - CANOPY_ANCHOR_Y) * scale
  return target
}

/** Outward direction at a crown point, used to face the stars out of the dome. */
export function outwardFrom(point: Vector3, target: Vector3) {
  return target
    .set(point.x, point.y - CANOPY_ANCHOR_Y, point.z)
    .normalize()
    .add(point)
}

const nA = new Vector3()
const nB = new Vector3()
const nC = new Vector3()
const nU = new Vector3()
const nV = new Vector3()

/**
 * True outward normal of the lit surface, by finite difference.
 *
 * The ray from the anchor is a poor stand-in out on the skirt, where the
 * surface runs almost flat while the ray is almost horizontal. Leaves shaded
 * by the ray instead of the normal look like a dome of scales; shaded by this
 * they look like a canopy.
 */
export function surfaceNormal(u: number, theta: number, target: Vector3) {
  const du = 0.004
  const dt = 0.004
  const uLo = Math.max(0.0005, u - du)
  const uHi = Math.min(1, u + du)
  rawSurface(uHi, theta, nA)
  rawSurface(uLo, theta, nB)
  nU.subVectors(nA, nB)
  rawSurface(u, theta + dt, nA)
  rawSurface(u, theta - dt, nB)
  nV.subVectors(nA, nB)

  target.copy(nC.crossVectors(nV, nU)).normalize()
  if (!Number.isFinite(target.x) || target.lengthSq() < 0.5) {
    // The apex, where the meridian derivative collapses: straight up.
    target.set(0, 1, 0)
  }
  // The cross product's sign flips with the parameterisation; force outward.
  rawSurface(u, theta, nA)
  if (target.dot(nB.set(nA.x, nA.y - CANOPY_ANCHOR_Y, nA.z)) < 0) target.negate()
  return target
}

/**
 * Low-frequency field over the crown, in [0, 1].
 *
 * Drives where the foliage thins to holes and how the mass mottles. It is a
 * sum of sines rather than real noise because it has to give the same answer
 * in the browser, in Node and in six months' time.
 */
export function crownNoise(u: number, theta: number) {
  return (
    0.5 +
    0.5 *
      (0.45 * Math.sin(theta * 4.3 + u * 7.1 + 0.7) +
        0.32 * Math.sin(theta * 7.7 - u * 11.3 + 2.1) +
        0.23 * Math.sin(theta * 2.3 + u * 17.0 + 4.4))
  )
}

/**
 * The opaque interior. Built from the same surface function as the bulbs so
 * the lumps line up exactly, then pulled right in to SHELL_SCALE about the
 * anchor so the leaves — not this — are what you actually see.
 *
 * Vertex-coloured: a flat dome overhead reads as a ceiling, and the one thing
 * the client has complained about more than darkness is a canopy that looks
 * like a sheet. The mottling is the same field the foliage gaps use, so the
 * dark patches you glimpse through a hole line up with the hole.
 */
export function buildShellGeometry() {
  const rings = 18
  const segments = 56
  const count = (rings + 1) * (segments + 1)
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const indices: number[] = []
  const point = new Vector3()

  let v = 0
  for (let i = 0; i <= rings; i++) {
    const u = i / rings
    for (let j = 0; j <= segments; j++) {
      const theta = (j / segments) * Math.PI * 2
      canopyPoint(u, theta, SHELL_SCALE, point)
      positions[v * 3] = point.x
      positions[v * 3 + 1] = point.y
      positions[v * 3 + 2] = point.z

      const mottle = 0.74 + 0.5 * crownNoise(u * 1.6, theta * 1.25)
      // Slightly warmer deep in the middle, where the bulbs cannot reach.
      colors[v * 3] = mottle * 1.04
      colors[v * 3 + 1] = mottle
      colors[v * 3 + 2] = mottle * 0.9
      v++
    }
  }

  const stride = segments + 1
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * stride + j
      const b = a + stride
      // Ring 0 collapses to the apex, so it only needs one triangle.
      if (i > 0) indices.push(a, b, a + 1)
      indices.push(b, b + 1, a + 1)
    }
  }

  const geom = new BufferGeometry()
  geom.setAttribute('position', new BufferAttribute(positions, 3))
  geom.setAttribute('color', new BufferAttribute(colors, 3))
  geom.setIndex(indices)
  geom.computeVertexNormals()
  return geom
}
