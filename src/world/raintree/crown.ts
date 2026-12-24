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
 *   >= 1.004   bulbs and curtain strands              (always visible)
 *   <= 0.972   leaf clusters                          (never occlude a bulb)
 *   0.76       opaque interior shell                  (stops see-through)
 *
 * Nothing in the file may cross those bands without the comment below moving
 * with it.
 *
 * The stars and the bells are NOT in that list any more, and that is the fix
 * for the one thing every visitor asked about. They used to be pinned in the
 * bulbs' band — the stars at 1.05 — on the reasoning that an ornament should
 * never be hidden by a leaf. But a band is a statement about the LIT surface,
 * and the leaves stop well short of it: by the rim taper a leaf may not pass
 * 0.857, so out there a star at 1.05 stood six to nine metres clear of the
 * nearest leaf, on the far side of the hanging lights, tied to nothing. By
 * day, with the bulbs dark, that is a ring of shapes orbiting the tree.
 * Ornaments are hung from what was actually built — a leaf, a limb, a twig —
 * and live in `hangers.ts`, which takes the finished foliage as its input.
 */
export const CANOPY_ANCHOR_Y = 5.5

/**
 * The opaque interior. It exists only so you cannot see the far side's bulbs
 * through a gap in the near foliage, so it sits well inside the leaves rather
 * than standing in for them — which is what it used to do, and why the tree
 * read as a black umbrella.
 *
 * It has to sit *well* inside, and 0.78 did not: cluster centres start at
 * FOLIAGE_INNER 0.8 and a card is roughly 0.04 of scale across, so the shell
 * was not merely touching the inner leaf surface, it was intersecting it.
 * The leaf cloud is discrete and its silhouette is ragged; the shell is a
 * continuous dome. Put the two at the same radius and the dome shows past
 * the ragged edge as a smooth slab lying across the crown — which is exactly
 * what it did, most of the way round, seen from anywhere near the rim.
 * Dropping it here leaves about 0.14 of clearance under the innermost leaf
 * texel, so a ray only reaches the shell after passing through real foliage.
 */
export const SHELL_SCALE = 0.76

/**
 * How far down the crown the shell is drawn, as a fraction of the way from
 * apex to rim.
 *
 * The shell has to stop before the rim does. Everything here is placed by its
 * scale about CANOPY_ANCHOR_Y, so shrinking the shell drags its rim DOWN,
 * towards the anchor, and out from under the leaves — which is why making it
 * smaller made it more visible, not less: at 0.45 its rim hung below the
 * foliage entirely and read as a brown awning slung under the tree. The fix
 * is not a smaller dome but a shorter one. Ending it at 0.84 leaves its open
 * lower edge buried in the densest part of the leaf cloud, and because it is
 * wound outward and drawn single-sided, an edge you never reach from below.
 */
export const SHELL_U_MAX = 0.84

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
/**
 * How far out the buttresses reach at ground level, as a multiple of the bole's
 * own radius. A two-century rain tree stands on flared root plates, not on a
 * post, and from two metres away that flare is the first thing that tells you
 * the trunk is a trunk.
 */
export const BUTTRESS_SPREAD = 1.72
export const BUTTRESS_COUNT = 6
/** Metres over which a buttress fades back into the bole. */
export const BUTTRESS_RISE = 2.6

/** Primary limbs leaving the fork. */
export const LIMB_COUNT = 7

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
    const u = (i / rings) * SHELL_U_MAX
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
      // Wound so the face normals point OUT of the dome. That is not a detail:
      // the shell is drawn single-sided, which is what lets it keep doing its
      // one job (you cannot see the far side's bulbs through a gap in the near
      // foliage) while vanishing completely the moment you walk underneath it.
      // Wound the other way it was a lid, and a lid overhead is precisely the
      // "black sheet" the canopy has been accused of being.
      //
      // Ring 0 collapses to the apex, so it only needs one triangle.
      if (i > 0) indices.push(a, a + 1, b)
      indices.push(b, a + 1, b + 1)
    }
  }

  const geom = new BufferGeometry()
  geom.setAttribute('position', new BufferAttribute(positions, 3))
  geom.setAttribute('color', new BufferAttribute(colors, 3))
  geom.setIndex(indices)
  geom.computeVertexNormals()
  return geom
}

/* -------------------------------------------------------------------------
 * The bole
 * ---------------------------------------------------------------------- */

/**
 * The trunk's surface radius at a height and a bearing.
 *
 * Three things stack here, and every one of them exists because the old trunk
 * was a 14-sided cylinder that read as a lamp post the moment you walked up to
 * it:
 *
 *  1. The taper, 2.5 m at the ground to 1.5 m at the fork.
 *  2. Six buttress root plates, which at ground level push the bole out to
 *     BUTTRESS_SPREAD of its own radius and have faded out by BUTTRESS_RISE.
 *  3. Bark ridges: a sum of sines in theta whose phase creeps with height, so
 *     the ridges run *up* the trunk and spiral slightly, the way bark does,
 *     rather than ringing it.
 *
 * Shared by the trunk mesh and by the string lights that wrap it, so a bulb
 * sits on the bark rather than inside it.
 */
export function trunkRadius(y: number, theta: number) {
  const t = Math.min(1, Math.max(0, y / TRUNK_HEIGHT))
  const core = TRUNK_BASE_RADIUS + (TRUNK_TOP_RADIUS - TRUNK_BASE_RADIUS) * Math.pow(t, 0.78)

  // Buttresses. Each plate is a narrow ridge in theta, raised to a power so it
  // is a fin rather than a bulge, and it dies away with height.
  const fade = Math.exp(-y / BUTTRESS_RISE)
  let buttress = 0
  if (fade > 0.002) {
    for (let k = 0; k < BUTTRESS_COUNT; k++) {
      const centre = (k / BUTTRESS_COUNT) * Math.PI * 2 + 0.37
      // Angular distance to this plate, wrapped to [-pi, pi].
      let d = theta - centre
      d = Math.atan2(Math.sin(d), Math.cos(d))
      const lobe = Math.max(0, 1 - Math.abs(d) / 0.52)
      // The plates are not all the same size; the sine makes two of six big.
      const weight = 0.72 + 0.28 * Math.sin(k * 2.3 + 1.1)
      buttress = Math.max(buttress, Math.pow(lobe, 1.6) * weight)
    }
  }

  // Bark. Coarse flutes plus a finer ridge, both creeping with height.
  //
  // Deeper than it first was. Measured against a screenshot from two metres
  // the original amplitudes gave a relief of about +/-12% in the vertex tone,
  // which at night, under the tree's own point light, is invisible: the bole
  // read as a smooth dark cone. On a 2.5 m trunk these put a good 15 cm
  // between the crown of a ridge and the bottom of the crevice beside it.
  const twist = y * 0.11
  const ridges =
    0.082 * Math.sin(theta * 7 + twist * 2.1 + 0.4) +
    0.053 * Math.sin(theta * 13 - twist * 1.4 + 2.7) +
    0.028 * Math.sin(theta * 23 + twist * 3.3 + 5.1)

  // Two old scars: healed-over wounds that bulge and then pinch.
  const scar =
    0.1 * Math.exp(-(((y - 2.6) / 1.1) ** 2) - ((Math.sin((theta - 1.2) * 0.5) * 2.4) ** 2)) +
    0.07 * Math.exp(-(((y - 5.1) / 0.9) ** 2) - ((Math.sin((theta + 2.4) * 0.5) * 2.6) ** 2))

  return core * (1 + ridges + scar) + core * (BUTTRESS_SPREAD - 1) * buttress * fade
}

/* -------------------------------------------------------------------------
 * The limb skeleton
 * ---------------------------------------------------------------------- */

/**
 * A limb, sampled.
 *
 * One skeleton, shared by the wood mesh, the string lights that wrap it and
 * the twigs that grow off it. When the limbs were three separate pieces of
 * straight-line trigonometry in three files, a bulb on limb 4 was in a
 * different place from limb 4.
 */
export type Limb = {
  order: 0 | 1
  points: Vector3[]
  tangents: Vector3[]
  /** Parallel-transported frame, so a wrap around the limb is one cosine. */
  n1: Vector3[]
  n2: Vector3[]
  radii: number[]
  /** Arc length, metres. */
  length: number
}

export const LIMB_SAMPLES = 24

/** Fixed-seed stream, so the skeleton is a module constant in every runtime. */
function skeletonRng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Integrate one limb.
 *
 * The tilt starts steep at the fork and flattens towards the tip — that single
 * fact is what makes a rain tree a rain tree. A straight limb at a fixed angle
 * (which is what this was) gives a conifer; a limb that leaves at 60 degrees
 * and arrives almost horizontal gives the umbrella.
 */
function growLimb(
  order: 0 | 1,
  start: Vector3,
  azimuth: number,
  tilt0: number,
  flatten: number,
  bend: number,
  length: number,
  baseRadius: number,
  tipRadius: number,
  stopScale: number,
): Limb {
  const points: Vector3[] = [start.clone()]
  const tangents: Vector3[] = []
  const radii: number[] = [baseRadius]

  const step = length / LIMB_SAMPLES
  const cursor = start.clone()
  const dir = new Vector3()
  let used = LIMB_SAMPLES

  for (let i = 0; i < LIMB_SAMPLES; i++) {
    // Midpoint of this step, so the integral is second order.
    const t = (i + 0.5) / LIMB_SAMPLES
    const tilt = tilt0 * (1 - flatten * Math.pow(t, 1.25))
    const az = azimuth + bend * t * t
    dir.set(Math.cos(az) * Math.cos(tilt), Math.sin(tilt), Math.sin(az) * Math.cos(tilt)).normalize()
    tangents.push(dir.clone())
    cursor.addScaledVector(dir, step)
    points.push(cursor.clone())
    const tt = (i + 1) / LIMB_SAMPLES
    radii.push(baseRadius + (tipRadius - baseRadius) * Math.pow(tt, 0.62))

    // Stop before the limb pierces the leaf mass. A branch that pokes out of
    // the canopy reads as a stick stuck through the tree.
    if (scaleOf(cursor) > stopScale) {
      used = i + 1
      break
    }
  }

  points.length = used + 1
  radii.length = used + 1
  tangents.length = used
  // One tangent per point; the last point reuses the last step's direction.
  tangents.push(tangents[tangents.length - 1].clone())

  // Parallel transport a frame along the limb: rotation-minimising, so the
  // wrap of lights does not spin as the limb bends.
  const n1: Vector3[] = []
  const n2: Vector3[] = []
  const seed = new Vector3(0, 1, 0)
  if (Math.abs(tangents[0].y) > 0.9) seed.set(1, 0, 0)
  let prev = seed.clone().cross(tangents[0]).normalize()
  for (let i = 0; i < tangents.length; i++) {
    const tangent = tangents[i]
    // Project the previous normal onto the plane perpendicular to the tangent.
    const projected = prev.clone().addScaledVector(tangent, -prev.dot(tangent))
    if (projected.lengthSq() < 1e-8) projected.copy(seed).cross(tangent)
    projected.normalize()
    n1.push(projected.clone())
    n2.push(tangent.clone().cross(projected).normalize())
    prev = projected
  }

  return { order, points, tangents, n1, n2, radii, length: step * used }
}

/**
 * Seven primaries off the fork, each carrying two secondaries that climb on
 * into the leaf mass. The secondaries are the whole point of the exercise:
 * from underneath, a crown held up by seven bare poles is a ceiling on stilts,
 * and the eye reads the lack of branching long before it reads the leaves.
 */
function buildLimbs(): Limb[] {
  const rng = skeletonRng(0x5a1a3d)
  const limbs: Limb[] = []
  const start = new Vector3()
  const side = new Vector3()

  for (let i = 0; i < LIMB_COUNT; i++) {
    const azimuth = (i / LIMB_COUNT) * Math.PI * 2 + (rng() - 0.5) * 0.3
    // Leave the fork from the bark, not from the axis.
    const forkY = TRUNK_HEIGHT - 0.9 + rng() * 0.9
    start.set(
      Math.cos(azimuth) * TRUNK_TOP_RADIUS * 0.85,
      forkY,
      Math.sin(azimuth) * TRUNK_TOP_RADIUS * 0.85,
    )
    const primary = growLimb(
      0,
      start,
      azimuth,
      1.0 + rng() * 0.18,
      0.86 + rng() * 0.08,
      (rng() - 0.5) * 0.5,
      16 + rng() * 3,
      0.92 + rng() * 0.22,
      0.24,
      FOLIAGE_INNER + 0.03,
    )
    limbs.push(primary)

    for (let s = 0; s < 2; s++) {
      const at = Math.min(
        primary.points.length - 2,
        Math.floor((0.38 + s * 0.26 + rng() * 0.14) * (primary.points.length - 1)),
      )
      const anchor = primary.points[at]
      const tangent = primary.tangents[at]
      // A secondary leaves its parent to one side and climbs.
      const lean = s === 0 ? 1 : -1
      side.copy(primary.n1[at]).multiplyScalar(lean * (0.5 + rng() * 0.45))
      const dir = tangent.clone().add(side).addScaledVector(up, 0.3 + rng() * 0.3).normalize()
      const az = Math.atan2(dir.z, dir.x)
      const tilt = Math.asin(Math.min(1, Math.max(-1, dir.y)))
      limbs.push(
        growLimb(
          1,
          anchor,
          az,
          Math.max(0.22, tilt),
          0.55 + rng() * 0.3,
          (rng() - 0.5) * 0.9,
          6.5 + rng() * 4.5,
          primary.radii[at] * (0.46 + rng() * 0.14),
          0.14,
          FOLIAGE_INNER + 0.07,
        ),
      )
    }
  }

  return limbs
}

const up = new Vector3(0, 1, 0)

/* -------------------------------------------------------------------------
 * Where a point sits relative to the lit crown
 * ---------------------------------------------------------------------- */

/**
 * The innermost radius a free-hanging curtain tail can occupy at a bearing.
 *
 * A flat fraction of the rim is not good enough — the crown's radial lumps are
 * several metres deep, so the tightest tail can sit well inside the rim.
 * Sampling the band the curtains end in gives the real line. Every leaf that
 * hangs below the dome stays inboard of it, which is what keeps the wall of
 * light the outermost thing on the tree.
 */
export function tailReach(theta: number) {
  let tightest = Infinity
  for (let k = 0; k <= 8; k++) {
    const r = meridian(TAIL_RIM_U + (1 - TAIL_RIM_U) * (k / 8), theta).r
    if (r < tightest) tightest = r
  }
  return tightest
}

/**
 * Where a world point sits relative to the lit crown surface: 1.0 means it is
 * exactly on it, less means inside, more means it would stick out past the
 * bulbs.
 *
 * Because `canopyPoint` scales uniformly about the anchor, every scale of the
 * surface shares one ray from the anchor, so this is a one-dimensional search
 * along a known meridian rather than a general ray/surface intersection.
 *
 * Below the rim ray the dome has no surface overhead, so there is nothing to
 * occlude but the hanging curtain tails. There the envelope is the cylinder at
 * TAIL_RIM_U of the rim's reach — the innermost line a tail can hang on — so
 * leaves under the skirt stay inboard of every drip.
 *
 * It lives here rather than in `foliage.ts` because the limb skeleton above
 * needs it to know where to stop, and the limbs are read by three modules.
 */
export function scaleOf(point: Vector3) {
  const px = point.x
  const py = point.y - CANOPY_ANCHOR_Y
  const pz = point.z
  const theta = Math.atan2(pz, px)
  const horiz = Math.hypot(px, pz)
  if (horiz < 1e-6) {
    // On the axis: compare against the apex directly.
    return Math.abs(py) / Math.max(1e-6, meridian(0, theta).y)
  }

  // Everything below compares elevations as cross products rather than angles.
  // `horiz` and `m.r` are both non-negative, so m.y / m.r > py / horiz is the
  // same question as m.y * horiz > py * m.r, without two arctangents a step.
  const rim = meridian(1, theta)
  if (py * rim.r <= rim.y * horiz) {
    // Under the skirt: measure against the innermost line any curtain tail can
    // hang on at this azimuth.
    return horiz / Math.max(1e-6, tailReach(theta))
  }

  // Elevation falls monotonically from the apex to the rim, so bisect.
  // 13 halvings resolve u to 1e-4, which on a 31 m crown is a third of a
  // millimetre; more than that is just wasted sines, and this runs tens of
  // thousands of times while the tree is being built.
  let lo = 0
  let hi = 1
  for (let i = 0; i < 13; i++) {
    const mid = (lo + hi) * 0.5
    const m = meridian(mid, theta)
    if (m.y * horiz > py * m.r) lo = mid
    else hi = mid
  }
  const m = meridian((lo + hi) * 0.5, theta)
  return Math.hypot(px, py, pz) / Math.max(1e-6, Math.hypot(m.r, m.y))
}

/** The whole skeleton: 7 primaries, each with 2 secondaries. */
export const LIMBS: Limb[] = buildLimbs()
