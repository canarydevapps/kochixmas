/**
 * Leaves for the Veli rain tree.
 *
 * The canopy used to be a single closed surface painted #17301c — 2% luminance,
 * flat shaded, at night. It read as a black umbrella with bulbs stuck on the
 * outside, which is exactly what it was. This builds the thing that was
 * missing: a few thousand leaf-cluster cards spread through the crown volume,
 * dense enough to be a canopy and broken enough to show depth, sky and limbs
 * through it.
 *
 * Three decisions carry most of the look:
 *
 *  1. Cards are placed by their *scale about the crown anchor*, the same
 *     coordinate the bulbs use. That turns "can a leaf swallow a bulb?" into a
 *     comparison of two numbers, which can then be checked for every vertex.
 *
 *  2. Every card is sized so its outward reach still clears FOLIAGE_LIMIT.
 *     Small finely-divided cards on the outside, big bulk ones deeper in —
 *     which is also how a real crown is built, so the silhouette gets its
 *     fine edge for free.
 *
 *  3. Light from the 2,000 string-light bulbs is *baked per vertex at build
 *     time* as a scalar, not computed per frame and not approximated with real
 *     three.js lights. The scalar is multiplied by the live theme colour in the
 *     shader, so the leaves turn red in the 2023 theme and blue in the 2024
 *     one, the way the photographs do — at zero per-frame cost.
 */

import { BufferAttribute, BufferGeometry, Vector3 } from 'three'
import {
  CANOPY_ANCHOR_Y,
  CANOPY_RADIUS,
  FOLIAGE_INNER,
  FOLIAGE_LIMIT,
  FOLIAGE_OUTER,
  LIMBS,
  canopyPoint,
  crownNoise,
  scaleOf,
  surfaceNormal,
} from './crown'

/**
 * Re-exported: the envelope test moved into `crown.ts` when the limb skeleton
 * started needing it to know where to stop. Everything that used to import it
 * from here still can.
 */
export { scaleOf } from './crown'

/** Total leaf-cluster cards. Two crossed quads each: 4 triangles, 8 vertices. */
export const CLUSTER_COUNT = 3000

/**
 * Global scale on card size.
 *
 * Fill rate, not triangles, is what a phone runs out of here, and a canopy
 * this size will happily stack a dozen alpha-tested layers on every pixel if
 * you let it. At this setting the cards cover about four and a half times the
 * crown's footprint, which at the atlas's leaf coverage puts roughly nine
 * tenths of the silhouette behind at least one leaf — dense, with the gaps the
 * crown needs — while keeping the overdraw affordable. Smaller cards also mean
 * more of them per square metre, which is finer texture, not less of it.
 */
const SIZE = 0.62
/** Of those, how many hang under the skirt instead of sitting in the shell. */
const UNDERSIDE_SHARE = 0.22
/** And how many are tied to a twig tip, so leaves visibly grow off branches. */
const TWIG_SHARE = 0.1

/** Metres over which one bulb still noticeably lights a leaf. */
const GLOW_RADIUS = 3.6
/** Higher saturates the glow sooner; tuned so strand structure stays visible. */
const GLOW_GAIN = 0.13

/**
 * The far field, and the fix for the one view nobody had checked.
 *
 * The near gather above only sees bulbs within 3.6 m, which is right for the
 * dome — out there a leaf is a hand's width from a string. It is wrong
 * everywhere else: a leaf hanging under the skirt has no bulb within 3.6 m,
 * so it baked to zero, and a third of the canopy's vertices came out with no
 * bulb light at all. Those vertices are not in some unseen interior. They are
 * the underside, which is the entire ceiling above a visitor walking the
 * ground — and with nothing but the night ambient on them they land under 1%
 * luminance, which is the "black sheets" complaint all over again, in the one
 * place it had never been looked for.
 *
 * So: a second, coarse gather over the whole rig at a 1/STRIDE sample. Twenty
 * thousand bulbs strung across a 60 m dome genuinely are a lit ceiling, and
 * this is the light that ceiling throws downwards. It is a smooth field, so a
 * sparse sample resolves it perfectly well, and it costs one extra pass at
 * build time and nothing at all per frame.
 */
const FAR_STRIDE = 61
/** Metres at which a distant bulb's contribution has halved. */
const FAR_SCALE = 9
/** Tuned so the darkest leaf clears black without flattening the near field. */
const FAR_GAIN = 0.000052

/**
 * How far out a leaf may reach, as a function of how near the rim it is.
 *
 * Out at the very edge the crown is a fringe rather than a wall, and the free
 * hanging tails swing through that space, so the leaves give way to them.
 */
const RIM_TAPER = (u: number) =>
  FOLIAGE_LIMIT - 0.115 * Math.min(1, Math.max(0, (u - 0.82) / 0.18)) ** 1.2

/**
 * Branchlets per limb. Secondaries carry more than primaries do, because a
 * secondary is already up inside the leaf mass and a primary spends most of
 * its run in open air under the crown.
 */
const TWIGS_PER_LIMB = [5, 7] as const
const TWIG_SIDES = 4
const TWIG_SEGMENTS = 3

const up = new Vector3(0, 1, 0)

export type Twig = {
  tip: Vector3
  /** Unit direction the twig points, for hanging leaves off its end. */
  dir: Vector3
}

export type TwigBuild = {
  geometry: BufferGeometry
  twigs: Twig[]
  triangles: number
}

/**
 * Branchlets off the shared limb skeleton.
 *
 * From underneath, a crown with no twigs is a ceiling with seven poles holding
 * it up. These are what make it read as a tree from below: thin tapered runs
 * climbing off the limbs into the leaf mass, with clusters hung on their tips.
 *
 * They hang off `LIMBS` — the same curves the wood mesh and the limb lights
 * use — so a branchlet leaves its parent from the bark and at the angle the
 * parent is actually travelling at that point, rather than from a straight
 * line that no longer exists.
 */
export function buildTwigs(rng: () => number): TwigBuild {
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  const twigs: Twig[] = []

  const a = new Vector3()
  const b = new Vector3()
  const e1 = new Vector3()
  const e2 = new Vector3()
  const ring = new Vector3()

  for (const limb of LIMBS) {
    const samples = limb.points.length - 1
    if (samples < 3) continue
    const count = TWIGS_PER_LIMB[limb.order]

    for (let t = 0; t < count; t++) {
      // Twigs come off the outer two thirds of the limb, never the fork.
      const f = 0.34 + 0.62 * ((t + rng()) / count)
      const at = Math.min(samples, Math.max(1, Math.round(f * samples)))
      const axis = limb.tangents[Math.min(limb.tangents.length - 1, at)]
      const start = limb.points[at].clone()

      // Splay away from the limb, always with a strong upward component so the
      // twig climbs into the canopy rather than poking out of the silhouette.
      const splay = rng() * Math.PI * 2
      e1.copy(limb.n1[Math.min(limb.n1.length - 1, at)])
      e2.copy(limb.n2[Math.min(limb.n2.length - 1, at)])
      const dir = axis
        .clone()
        .addScaledVector(e1, Math.cos(splay) * (0.45 + rng() * 0.5))
        .addScaledVector(e2, Math.sin(splay) * (0.3 + rng() * 0.4))
        .addScaledVector(up, 0.25 + rng() * 0.35)
        .normalize()
      // Leave from the bark rather than the axis.
      start.addScaledVector(dir, limb.radii[at] * 0.9)

      let length = 2.4 + rng() * 4.4
      // Stop short of the leaf shell: a twig that pierces the foliage reads as
      // a stick stuck through the tree.
      for (let guard = 0; guard < 12; guard++) {
        const tip = start.clone().addScaledVector(dir, length)
        if (scaleOf(tip) <= FOLIAGE_INNER + 0.08) break
        length *= 0.85
      }
      if (length < 1.0) continue

      const baseR = limb.radii[at] * (0.3 + rng() * 0.18)
      const tipR = baseR * 0.3

      // Tapered tube, built by hand so the whole set stays one buffer.
      const first = positions.length / 3
      // A stable frame for the rings.
      e1.set(0, 1, 0)
      if (Math.abs(dir.y) > 0.9) e1.set(1, 0, 0)
      e1.cross(dir).normalize()
      e2.copy(dir).cross(e1).normalize()

      for (let seg = 0; seg <= TWIG_SEGMENTS; seg++) {
        const f = seg / TWIG_SEGMENTS
        // A gentle droop towards the tip, as real branchlets have.
        a.copy(start)
          .addScaledVector(dir, length * f)
          .addScaledVector(up, -0.5 * f * f * length * 0.12)
        const radius = baseR + (tipR - baseR) * f
        for (let k = 0; k < TWIG_SIDES; k++) {
          const ang = (k / TWIG_SIDES) * Math.PI * 2
          ring
            .copy(e1)
            .multiplyScalar(Math.cos(ang))
            .addScaledVector(e2, Math.sin(ang))
          b.copy(a).addScaledVector(ring, radius)
          positions.push(b.x, b.y, b.z)
          normals.push(ring.x, ring.y, ring.z)
        }
      }

      for (let seg = 0; seg < TWIG_SEGMENTS; seg++) {
        for (let k = 0; k < TWIG_SIDES; k++) {
          const k2 = (k + 1) % TWIG_SIDES
          const r0 = first + seg * TWIG_SIDES
          const r1 = r0 + TWIG_SIDES
          indices.push(r0 + k, r1 + k, r0 + k2)
          indices.push(r0 + k2, r1 + k, r1 + k2)
        }
      }

      twigs.push({
        tip: start.clone().addScaledVector(dir, length * 0.96),
        dir: dir.clone(),
      })
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(Float32Array.from(normals), 3))
  geometry.setIndex(indices)
  geometry.computeBoundingSphere()

  return { geometry, twigs, triangles: indices.length / 3 }
}

type Placement = {
  centre: Vector3
  normal: Vector3
  /** The card's own in-plane axis; the other two are `normal` and their cross. */
  axisX: Vector3
  axisY: Vector3
  /** Half-extents of the card along axisX and axisY / normal. */
  halfA: number
  halfB: number
  tile: number
  flip: boolean
  shade: number
}

type Grid = Map<number, number[]>

function gridKey(ix: number, iy: number, iz: number) {
  return ((ix + 256) * 512 + (iy + 256)) * 512 + (iz + 256)
}

function buildBulbGrid(bulbs: Float32Array, cell: number): Grid {
  const grid: Grid = new Map()
  for (let i = 0; i < bulbs.length; i += 3) {
    const key = gridKey(
      Math.floor(bulbs[i] / cell),
      Math.floor(bulbs[i + 1] / cell),
      Math.floor(bulbs[i + 2] / cell),
    )
    const bucket = grid.get(key)
    if (bucket) bucket.push(i)
    else grid.set(key, [i])
  }
  return grid
}

export type FoliageBuild = {
  geometry: BufferGeometry
  clusters: number
  triangles: number
  /** Build-time diagnostics, read by the verifier. */
  stats: {
    minY: number
    meanGlow: number
    maxGlow: number
    litFraction: number
    projectedCover: number
  }
}

/**
 * Build the leaf canopy.
 *
 * `bulbs` is the flat xyz list of the canopy's own lights — the curtain
 * strands and the loose fill, not the trunk wrap or the green frame, which are
 * nowhere near the leaves.
 */
export function buildFoliage(rng: () => number, bulbs: Float32Array, twigs: Twig[]): FoliageBuild {
  const placements: Placement[] = []

  const centre = new Vector3()
  const normal = new Vector3()
  const w = new Vector3()

  const underside = Math.round(CLUSTER_COUNT * UNDERSIDE_SHARE)
  const onTwigs = Math.round(CLUSTER_COUNT * TWIG_SHARE)
  const shell = CLUSTER_COUNT - underside - onTwigs

  /** Below this a card is too small to be worth four triangles. */
  const MIN_HALF = 0.22
  /** No leaf below this: the limbs fork at 7 m and the crowd walks under it. */
  const MIN_LEAF_Y = 6.2

  const axisX = new Vector3()
  const axisY = new Vector3()
  const corner = new Vector3()

  /**
   * Place one card: build its frame, shrink it until no corner of either quad
   * pokes past FOLIAGE_LIMIT, and record it.
   *
   * The envelope is checked on the card's real corners rather than estimated
   * from a radius, because the three groups of clusters reach outward in quite
   * different directions — the shell's cards lean along the crown's normal,
   * the hanging ones along a tilted-down normal under a cylindrical envelope,
   * and the twig ones along whatever way their branchlet happened to point.
   * One analytic bound for all three was wrong for two of them.
   *
   * Returns false when there is no room here at all, and the caller moves on.
   */
  const place = (
    want: number,
    ratio: number,
    roll: number,
    tile: number,
    flip: boolean,
    shadeValue: number,
    limit = FOLIAGE_LIMIT,
  ) => {
    // Orthonormal frame about the normal, rolled by the cluster's own angle.
    axisX.set(0, 1, 0)
    if (Math.abs(normal.y) > 0.9) axisX.set(1, 0, 0)
    axisX.cross(normal).normalize()
    axisY.copy(normal).cross(axisX).normalize()
    const cr = Math.cos(roll)
    const sr = Math.sin(roll)
    w.copy(axisX).multiplyScalar(cr).addScaledVector(axisY, sr)
    axisY.copy(axisX).multiplyScalar(-sr).addScaledVector(axisY, cr)
    axisX.copy(w)

    const here = scaleOf(centre)
    if (here >= limit) return false
    // How many metres one unit of scale is worth along this cluster's own ray.
    // Used to turn "0.03 of scale too far out" into "0.9 m too wide", which is
    // what makes the shrink below converge in a pass or two rather than
    // nibbling a fraction of a percent off a number the centre dominates.
    w.set(centre.x, centre.y - CANOPY_ANCHOR_Y, centre.z)
    const perScale = w.length() / Math.max(0.05, here)

    let halfA = want
    let fitted = false
    for (let attempt = 0; attempt < 6; attempt++) {
      const halfB = halfA * ratio
      let worst = 0
      // Eight corners: four on the in-surface quad, four on the crossed one.
      for (let q = 0; q < 2; q++) {
        const other = q === 0 ? axisY : normal
        for (let k = 0; k < 4; k++) {
          corner
            .copy(centre)
            .addScaledVector(axisX, (k & 1 ? 1 : -1) * halfA)
            .addScaledVector(other, (k & 2 ? 1 : -1) * halfB)
          const sc = scaleOf(corner)
          if (sc > worst) worst = sc
        }
      }
      if (worst <= limit) {
        fitted = true
        break
      }
      halfA = Math.max(0, halfA - ((worst - limit) * perScale) / ratio - 0.01)
      if (halfA < MIN_HALF) return false
    }

    // Never record a card that was not actually shown to fit. The shrink above
    // converges in one or two passes almost always, but "almost" is not what
    // this invariant is for: the one card in three thousand that still has not
    // settled is dropped rather than let out past the bulbs.
    if (!fitted || halfA < MIN_HALF) return false
    placements.push({
      centre: centre.clone(),
      normal: normal.clone(),
      axisX: axisX.clone(),
      axisY: axisY.clone(),
      halfA,
      halfB: halfA * ratio,
      tile,
      flip,
      shade: shadeValue,
    })
    return true
  }

  // --- The shell of leaves -------------------------------------------------
  let attempts = 0
  while (placements.length < shell && attempts < shell * 24) {
    attempts++
    const theta = rng() * Math.PI * 2
    // sqrt keeps the scatter even per unit of crown area rather than per unit
    // of radius, which would pile everything round the trunk.
    const u = Math.sqrt(rng()) * 0.995

    // Thinner towards the rim: the real crown frays there rather than ending
    // in a clean wall of leaves.
    const thinning = u < 0.68 ? 1 : 1 - 0.5 * ((u - 0.68) / 0.32) ** 1.4
    if (rng() > thinning) continue

    // Depth through the leaf mass. Biased hard towards the outside, so most
    // cards form a fine skin and a minority fill the volume behind it.
    const depth = Math.pow(rng(), 2.6)

    // Holes. Only the outer skin is punched, so what you see through a gap is
    // deeper foliage and limbs, not the inside of a shell.
    if (depth < 0.3) {
      const gate = 0.1 + 0.36 * Math.min(1, Math.max(0, (u - 0.6) / 0.4)) ** 1.3
      if (crownNoise(u, theta) < gate) continue
    }

    const scale = FOLIAGE_OUTER - depth * (FOLIAGE_OUTER - FOLIAGE_INNER)
    canopyPoint(u, theta, scale, centre)
    surfaceNormal(u, theta, normal)

    place(
      (0.95 + 1.15 * u) * (0.68 + 1.3 * depth) * (0.85 + 0.35 * rng()) * SIZE,
      0.66 + rng() * 0.2,
      rng() * Math.PI * 2,
      Math.floor(rng() * 4),
      rng() > 0.5,
      shadeFor(depth, u, theta),
      RIM_TAPER(u),
    )
  }

  // --- Leaves hanging under the skirt --------------------------------------
  // Seen from the promenade the tree is mostly its underside, so this is not a
  // detail: without it the rim ends in a hard edge and the crown looks pasted
  // onto the sky. They stop short of the rim, which is where the curtain tails
  // hang — in the photographs that last metre is drips of light, not leaves.
  for (let i = 0; i < underside; i++) {
    const theta = rng() * Math.PI * 2
    const u = 0.45 + rng() * 0.37
    const depth = 0.2 + rng() * 0.55
    const scale = FOLIAGE_OUTER - depth * (FOLIAGE_OUTER - FOLIAGE_INNER)
    canopyPoint(u, theta, scale, centre)
    // Hang below the surface, further the closer to the rim.
    centre.y -= (0.6 + rng() * 3.4) * (0.4 + 0.6 * u)

    surfaceNormal(u, theta, normal)
    // Tipped to face down and out, which is the face a visitor underneath sees.
    normal.addScaledVector(up, -0.8).normalize()

    const ratio = 0.7 + rng() * 0.2
    const want = (1.1 + 1.0 * u) * (0.8 + 0.7 * rng()) * SIZE
    // Lift the cluster if its own card would otherwise dangle too low. Under
    // the skirt the envelope is a cylinder, so raising it costs no clearance.
    const lift = MIN_LEAF_Y + want * (1 + ratio) - centre.y
    if (lift > 0) centre.y += lift

    place(
      want,
      ratio,
      rng() * Math.PI * 2,
      Math.floor(rng() * 4),
      rng() > 0.5,
      shadeFor(depth + 0.12, u, theta),
    )
  }

  // --- Leaves on the twig tips ---------------------------------------------
  for (let i = 0; i < onTwigs && twigs.length > 0; i++) {
    const twig = twigs[Math.floor(rng() * twigs.length)]
    centre
      .copy(twig.tip)
      .addScaledVector(twig.dir, 0.3 + rng() * 1.1)
      .add(
        new Vector3(
          (rng() - 0.5) * 1.6,
          (rng() - 0.5) * 1.0,
          (rng() - 0.5) * 1.6,
        ),
      )
    normal.copy(twig.dir).addScaledVector(up, 0.25).normalize()

    const ratio = 0.7 + rng() * 0.2
    const want = (1.0 + rng() * 1.1) * SIZE
    // Twig leaves hang lowest of all, so they get the clearance check too.
    const floor = MIN_LEAF_Y + want * (1 + ratio)
    if (centre.y < floor) centre.y = floor

    place(
      want,
      ratio,
      rng() * Math.PI * 2,
      Math.floor(rng() * 4),
      rng() > 0.5,
      // These sit in the deepest shade in the tree, under the whole crown.
      0.6 + 0.18 * rng(),
    )
  }

  return assemble(placements, bulbs)
}

function shadeFor(depth: number, u: number, theta: number) {
  // Deep leaves sit in their own shadow; the mottling keeps the mass from
  // reading as one tone, which is most of what makes foliage look like foliage.
  //
  // The floor is not cosmetic. Measured through the renderer's ACES chain, a
  // leaf at 0.32 of albedo with no bulb near it lands at about 1% luminance at
  // night — black, and black canopies are the one thing this project keeps
  // getting told off for. 0.62 is as deep as the shadow may go, and it is 0.62
  // rather than the 0.58 it was because `assemble` then multiplies the lower
  // half of every card by 0.93, which quietly put the real floor at 0.54.
  const byDepth = 0.62 + 0.46 * Math.pow(Math.max(0, 1 - depth), 0.85)
  const mottle = 0.86 + 0.28 * crownNoise(u * 1.7 + 0.3, theta * 1.3)
  return Math.min(1.25, Math.max(0.62, byDepth * mottle))
}

function assemble(placements: Placement[], bulbs: Float32Array): FoliageBuild {
  const count = placements.length
  const vertexCount = count * 8
  const positions = new Float32Array(vertexCount * 3)
  const normals = new Float32Array(vertexCount * 3)
  const uvs = new Float32Array(vertexCount * 2)
  const glow = new Float32Array(vertexCount)
  const shade = new Float32Array(vertexCount)
  const indices = new Uint32Array(count * 12)

  const offset = new Vector3()
  const vertex = new Vector3()
  const vnormal = new Vector3()

  const grid = buildBulbGrid(bulbs, GLOW_RADIUS)

  // Every FAR_STRIDE'th bulb, as a flat xyz list, for the far-field pass.
  const far: number[] = []
  for (let i = 0; i < bulbs.length; i += 3 * FAR_STRIDE) {
    far.push(bulbs[i], bulbs[i + 1], bulbs[i + 2])
  }
  const farScale2 = FAR_SCALE * FAR_SCALE
  // Scaled back up, so the result does not depend on the stride.
  const farWeight = FAR_GAIN * FAR_STRIDE

  let minY = Infinity
  let glowSum = 0
  let glowMax = 0
  let lit = 0
  let projected = 0

  let v = 0
  let idx = 0

  for (let c = 0; c < count; c++) {
    const p = placements[c]
    projected += p.halfA * p.halfB * 4

    // The far field, once per cluster rather than once per vertex. It varies
    // on a nine-metre scale and a card is barely one metre across, so the
    // eight corners of a card cannot tell the difference — and doing it here
    // is eight times less work on a path that is already the slowest thing in
    // the tree's build.
    let distant = 0
    for (let f = 0; f < far.length; f += 3) {
      const dx = far[f] - p.centre.x
      const dy = far[f + 1] - p.centre.y
      const dz = far[f + 2] - p.centre.z
      distant += 1 / (1 + (dx * dx + dy * dy + dz * dz) / farScale2)
    }
    const farTerm = farWeight * distant

    const base = v
    // Quad 0 lies in the surface: it is what covers the silhouette head-on.
    // Quad 1 stands perpendicular through the normal, so the card still has
    // leaves in it when you look along quad 0 at the crown's edge.
    for (let quad = 0; quad < 2; quad++) {
      const axisX = p.axisX
      const axisY = quad === 0 ? p.axisY : p.normal
      for (let corner = 0; corner < 4; corner++) {
        const sx = corner === 0 || corner === 3 ? -1 : 1
        const sy = corner < 2 ? -1 : 1
        offset.copy(axisX).multiplyScalar(sx * p.halfA).addScaledVector(axisY, sy * p.halfB)
        vertex.copy(p.centre).add(offset)

        positions[v * 3] = vertex.x
        positions[v * 3 + 1] = vertex.y
        positions[v * 3 + 2] = vertex.z

        // Puffed normal: shading the card by its own flat face makes a crown of
        // scales. Leaning the normal out from the cluster centre makes each
        // card shade like the little ball of leaves it stands for.
        vnormal
          .copy(p.normal)
          .addScaledVector(offset.normalize(), 0.55)
          .normalize()
        const nx = vnormal.x
        const ny = vnormal.y
        const nz = vnormal.z
        normals[v * 3] = nx
        normals[v * 3 + 1] = ny
        normals[v * 3 + 2] = nz

        const tx = (p.tile % 2) * 0.5
        const ty = Math.floor(p.tile / 2) * 0.5
        const inset = 0.006
        const lo = inset
        const hi = 0.5 - inset
        const uu = p.flip ? (sx < 0 ? hi : lo) : sx < 0 ? lo : hi
        uvs[v * 2] = tx + uu
        uvs[v * 2 + 1] = ty + (sy < 0 ? lo : hi)

        // Leaves high on a card catch a touch more sky.
        shade[v] = Math.min(1.3, p.shade * (sy > 0 ? 1.07 : 0.93))

        // --- The bake ---------------------------------------------------
        let sum = 0
        const ix = Math.floor(vertex.x / GLOW_RADIUS)
        const iy = Math.floor(vertex.y / GLOW_RADIUS)
        const iz = Math.floor(vertex.z / GLOW_RADIUS)
        for (let gx = -1; gx <= 1; gx++) {
          for (let gy = -1; gy <= 1; gy++) {
            for (let gz = -1; gz <= 1; gz++) {
              const bucket = grid.get(gridKey(ix + gx, iy + gy, iz + gz))
              if (!bucket) continue
              for (let bi = 0; bi < bucket.length; bi++) {
                const b = bucket[bi]
                // Written out rather than done through Vector3: this is five
                // million iterations, and the method calls cost more than the
                // arithmetic does.
                const dx = bulbs[b] - vertex.x
                const dy = bulbs[b + 1] - vertex.y
                const dz = bulbs[b + 2] - vertex.z
                const d2 = dx * dx + dy * dy + dz * dz
                if (d2 >= GLOW_RADIUS * GLOW_RADIUS) continue
                const dist = Math.sqrt(d2)
                const falloff = 1 - dist / GLOW_RADIUS
                // A bulb behind a leaf still lights it a little — leaves are
                // thin and scatter — but far less than one in front of it.
                const facing =
                  dist > 1e-4
                    ? 0.2 +
                      0.8 *
                        Math.max(
                          0,
                          (dx * nx + dy * ny + dz * nz) / dist,
                        )
                    : 1
                sum += falloff * falloff * facing
              }
            }
          }
        }
        const value = 1 - Math.exp(-(GLOW_GAIN * sum + farTerm))
        glow[v] = value
        glowSum += value
        if (value > glowMax) glowMax = value
        if (value > 0.25) lit++

        if (vertex.y < minY) minY = vertex.y
        v++
      }

      const q = base + quad * 4
      indices[idx++] = q
      indices[idx++] = q + 1
      indices[idx++] = q + 2
      indices[idx++] = q
      indices[idx++] = q + 2
      indices[idx++] = q + 3
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
  geometry.setAttribute('aGlow', new BufferAttribute(glow, 1))
  geometry.setAttribute('aShade', new BufferAttribute(shade, 1))
  geometry.setIndex(new BufferAttribute(indices, 1))
  geometry.computeBoundingSphere()

  return {
    geometry,
    clusters: count,
    triangles: indices.length / 3,
    stats: {
      minY,
      meanGlow: glowSum / vertexCount,
      maxGlow: glowMax,
      litFraction: lit / vertexCount,
      // Fraction of the crown's footprint covered by card area, as a rough
      // density read: below ~2 the canopy is see-through, above ~5 it is a wall.
      projectedCover: projected / (Math.PI * CANOPY_RADIUS * CANOPY_RADIUS),
    },
  }
}
