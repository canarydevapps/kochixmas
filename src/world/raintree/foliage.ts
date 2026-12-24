/**
 * Leaves for the Veli rain tree.
 *
 * The canopy used to be a single closed surface painted #17301c — 2% luminance,
 * flat shaded, at night. It read as a black umbrella with bulbs stuck on the
 * outside, which is exactly what it was. The first version of this file fixed
 * that with three thousand leaf cards scattered through a thin skin under the
 * lit surface, and that read as what IT was: a flat green umbrella with holes
 * in it, one card thick, that you could see the sky through from underneath.
 *
 * A rain tree's crown is not a skin. It is a heavy dome built of billows, each
 * the crown of one big branch, with shadow in the creases between them, a rim
 * that droops, and a floor of leaves overhead that hides the sky. So the same
 * number of cards is now spent on five jobs instead of one:
 *
 *   skin      the billowed outside of the dome, tufts with a ragged edge
 *   fill      big dense masses in the creases and behind the skin
 *   ceiling   big dense masses laid flat under the crown: its floor
 *   valance   masses hung round the rim, inboard of the hanging lights
 *   twigs     tufts on the branchlet tips, so leaves visibly grow on wood
 *
 * Four decisions carry most of the look:
 *
 *  1. Cards are placed by their *scale about the crown anchor*, the same
 *     coordinate the bulbs use. That turns "can a leaf swallow a bulb?" into a
 *     comparison of two numbers, which can then be checked for every vertex.
 *
 *  2. Every card is sized so its outward reach still clears FOLIAGE_LIMIT, and
 *     everything that hangs below the dome also stays inboard of the innermost
 *     hanging light.
 *
 *  3. Placement is stratified, not random. Three thousand random cards leave
 *     Poisson holes however many you add; the same cards on a low-discrepancy
 *     lattice close the surface. That, and tiles that are nearly full instead
 *     of half empty, is where the density comes from — not from more cards.
 *
 *  4. Light from the 2,000 string-light bulbs is *baked per vertex at build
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
  meridian,
  scaleOf,
  surfaceNormal,
  tailReach,
} from './crown'
import { createRng } from '../layout'
import { MASS_TILES, TUFT_TILES } from './leafTexture'

/**
 * Re-exported: the envelope test moved into `crown.ts` when the limb skeleton
 * started needing it to know where to stop. Everything that used to import it
 * from here still can.
 */
export { scaleOf } from './crown'

/**
 * How the cards are shared out. See the header for what each group is for.
 *
 * The total is within two percent of the 3,000 the thin canopy used, on
 * purpose: the tree was already one of the heaviest things in the scene, and
 * "more leaves" had to come out of where they were put, not out of the frame
 * rate. Two crossed quads per card: 4 triangles, 8 vertices.
 */
export const SKIN_COUNT = 1250
export const FILL_COUNT = 550
export const CEILING_COUNT = 520
export const VALANCE_COUNT = 420
export const TWIG_COUNT = 300
export const CLUSTER_COUNT =
  SKIN_COUNT + FILL_COUNT + CEILING_COUNT + VALANCE_COUNT + TWIG_COUNT

/** Group ids, in `FoliageBuild.groups` order. */
export const GROUP_SKIN = 0
export const GROUP_FILL = 1
export const GROUP_CEILING = 2
export const GROUP_VALANCE = 3
export const GROUP_TWIG = 4

/**
 * The second quad of every card, as a fraction of the first.
 *
 * Fill rate, not triangles, is what a phone runs out of here: every card is
 * alpha-tested, so every square metre of it is a texture fetch whether a leaf
 * is there or not. The crossed quad exists so a card still has leaves in it
 * seen edge-on, and for that it does not need to be full size — at 0.55 it is
 * under a third of the area. That one number pays for most of the ceiling.
 */
const CROSS = 0.55

/** No leaf below this. It is where the lowest leaf already hung. */
const MIN_LEAF_Y = 8.0

/**
 * How far inside the innermost hanging light everything under the dome stays,
 * as a fraction of that light's radius. The lights sway by TAIL_SWAY and are
 * jittered by a quarter of a metre; this leaves a full metre beyond both.
 */
const INBOARD = 0.955

/**
 * How deep the creases between billows are cut, in crown scale. About a metre
 * and a half of relief halfway out along the crown.
 */
const BILLOW_DEPTH = 0.13

/** Metres over which one bulb still noticeably lights a leaf. */
const GLOW_RADIUS = 3.6
/**
 * Higher saturates the glow sooner; tuned so strand structure stays visible.
 *
 * It was 0.13 while the bulbs stood a metre or more off the leaves. They lie
 * on them now, so each leaf has several times the light within reach, and at
 * the old gain four fifths of the crown baked to full gold with no structure
 * left in it. This puts the mean back where it was before the rig moved.
 */
const GLOW_GAIN = 0.045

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
const FAR_GAIN = 0.000031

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

export type Placement = {
  centre: Vector3
  normal: Vector3
  /** What the card is shaded by: the billow it sits on, not its own flat face. */
  light: Vector3
  /** The card's own in-plane axis; the other two are `normal` and their cross. */
  axisX: Vector3
  axisY: Vector3
  /** Half-extents of the card along axisX and axisY / normal. */
  halfA: number
  halfB: number
  tile: number
  flip: boolean
  shade: number
  group: number
  /** Where the centre sits in the crown, for the draw order. */
  scale: number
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
  /**
   * The same triangles in the opposite order.
   *
   * `geometry.index` draws the cards from the outside of the crown inwards,
   * which is front to back for anyone looking AT the tree. Standing under it
   * that is exactly backwards — the ceiling is nearest and the skin furthest —
   * so this one runs inside out. Whichever is in use, the first card drawn is
   * the one in front, and the depth test throws the rest away before they are
   * shaded. `RainTree.tsx` swaps between the two by where the camera is.
   */
  indexFromInside: BufferAttribute
  clusters: number
  triangles: number
  /** Cards per group, indexed by the GROUP_ constants. */
  groups: number[]
  /**
   * Every card as [x, y, z, half-width, group], in draw order. The ornaments
   * are hung from these, so a string is tied to a leaf cluster that exists.
   */
  cards: Float32Array
  /** The underside of the built leaves, for hanging things clear of them. */
  floor: LeafFloor
  /** Build-time diagnostics, read by the tests. */
  stats: {
    minY: number
    meanGlow: number
    maxGlow: number
    litFraction: number
    /** First quads only, over the crown's footprint. */
    projectedCover: number
    /** Every quad of every card, in square metres: the fill the GPU pays for. */
    cardArea: number
  }
}

/* -------------------------------------------------------------------------
 * The outside of what was built
 * ---------------------------------------------------------------------- */

/** Cells each way across the direction grid of `LeafSurface.reach`. */
export const SURFACE_GRID = 192
/** Bearings the rim is measured at. */
export const EDGE_BINS = 720
/**
 * Metres between the samples taken across a card.
 *
 * Under half the smallest footprint a direction cell has on the crown's skin
 * (about 0.24 m, part way up the dome), so no cell a skin card reaches into
 * goes unsampled. `reachAlong` answers from one cell alone, and that is only
 * honest if the cell has seen everything in it.
 */
const SURFACE_STEP = 0.12
/** The furthest below the leaves around it that a string may dip, metres. */
const SURFACE_SAG = 1.2
/** How near a cell boundary, in cells, a lookup also reads the cell beyond. */
const SURFACE_MARGIN = 0.35

/**
 * The outside of the leaves as they were placed, for stringing lights on.
 *
 * The light rig used to be drawn on the crown's ideal surface and the leaves
 * kept a few percent inside it. That left the wires arcing two metres over
 * the top leaf and the curtains hanging four to seven metres outside the last
 * one: a cage round the tree rather than lights in it. This is the measurement
 * that lets the rig be laid on the leaves instead.
 *
 * Two views of the same cards:
 *
 *  - `reach`: for every direction out of the crown's anchor, how far the
 *    furthest leaf card in that direction is. A bulb put just past that, on
 *    that ray, is on the crown's skin and has nothing green outside it. The
 *    directions are a stereographic grid — the upper hemisphere flattened onto
 *    a disc — so the cells stay a foot or so across from the apex to the rim
 *    instead of pinching to nothing at the top as rings of azimuth would.
 *  - `edge`: at every bearing, how far out the widest leaf is and how high.
 *    That is the lip of the crown, and a curtain hung just outside it hangs
 *    clear of every leaf below.
 */
export type LeafSurface = {
  /** Metres from the anchor to the furthest card, per direction cell; 0 = none. */
  reach: Float32Array
  /**
   * Which card quads each direction cell sees, as a compressed list: cell `c`
   * owns `cellQuads[cellStart[c] .. cellStart[c + 1])`. The cell's `reach` is
   * its highest point; a bulb wants the leaf on its own ray, which on the
   * flank of a card can be a foot lower, so the cards themselves are kept.
   */
  cellStart: Uint32Array
  cellQuads: Uint32Array
  /** Every quad as a corner and its two edges: nine numbers each. */
  quads: Float32Array
  /** Horizontal radius of the widest leaf at each bearing; 0 = none. */
  edge: Float32Array
  /** Height of that widest leaf. */
  edgeY: Float32Array
}

export type FoliagePlan = {
  placements: Placement[]
  groups: number[]
  surface: LeafSurface
}

function surfaceCell(dx: number, dy: number, dz: number) {
  const k = (SURFACE_GRID * 0.5) / (1 + dy)
  const ix = Math.min(SURFACE_GRID - 1, Math.max(0, Math.floor(dx * k + SURFACE_GRID * 0.5)))
  const iz = Math.min(SURFACE_GRID - 1, Math.max(0, Math.floor(dz * k + SURFACE_GRID * 0.5)))
  return iz * SURFACE_GRID + ix
}

function measureSurface(placements: Placement[]): LeafSurface {
  const reach = new Float32Array(SURFACE_GRID * SURFACE_GRID)
  const edge = new Float32Array(EDGE_BINS)
  const edgeY = new Float32Array(EDGE_BINS)
  const quads = new Float32Array(placements.length * 2 * 9)
  // (cell, quad) pairs as they are found; the same quad is not listed twice
  // running in one cell, which is all the de-duplication the lookup needs.
  const seenIn = new Int32Array(SURFACE_GRID * SURFACE_GRID).fill(-1)
  const pairCell: number[] = []
  const pairQuad: number[] = []
  let quadId = -1
  for (const p of placements) {
    for (let quad = 0; quad < 2; quad++) {
      const other = quad === 0 ? p.axisY : p.normal
      const size = quad === 0 ? 1 : CROSS
      const halfA = p.halfA * size
      const halfB = p.halfB * size
      quadId++
      const q = quadId * 9
      quads[q] = p.centre.x - p.axisX.x * halfA - other.x * halfB
      quads[q + 1] = p.centre.y - p.axisX.y * halfA - other.y * halfB
      quads[q + 2] = p.centre.z - p.axisX.z * halfA - other.z * halfB
      quads[q + 3] = p.axisX.x * halfA * 2
      quads[q + 4] = p.axisX.y * halfA * 2
      quads[q + 5] = p.axisX.z * halfA * 2
      quads[q + 6] = other.x * halfB * 2
      quads[q + 7] = other.y * halfB * 2
      quads[q + 8] = other.z * halfB * 2
      // The whole rectangle, corners and all: this is a bound, and a bound
      // that trusted the tiles to be round would be wrong by a leaf.
      const na = Math.max(1, Math.ceil((halfA * 2) / SURFACE_STEP))
      const nb = Math.max(1, Math.ceil((halfB * 2) / SURFACE_STEP))
      for (let a = 0; a <= na; a++) {
        const fa = ((a / na) * 2 - 1) * halfA
        for (let b = 0; b <= nb; b++) {
          const fb = ((b / nb) * 2 - 1) * halfB
          const x = p.centre.x + p.axisX.x * fa + other.x * fb
          const y = p.centre.y + p.axisX.y * fa + other.y * fb
          const z = p.centre.z + p.axisX.z * fa + other.z * fb
          const ry = y - CANOPY_ANCHOR_Y
          const distance = Math.sqrt(x * x + ry * ry + z * z)
          if (ry > 0 && distance > 1e-6) {
            const cell = surfaceCell(x / distance, ry / distance, z / distance)
            if (distance > reach[cell]) reach[cell] = distance
            if (seenIn[cell] !== quadId) {
              seenIn[cell] = quadId
              pairCell.push(cell)
              pairQuad.push(quadId)
            }
          }
          const spread = Math.sqrt(x * x + z * z)
          if (spread > 18) {
            const bin =
              Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * EDGE_BINS) % EDGE_BINS
            if (spread > edge[bin]) {
              edge[bin] = spread
              edgeY[bin] = y
            }
          }
        }
      }
    }
  }
  // Counting sort of the pairs into one list per cell.
  const cellStart = new Uint32Array(SURFACE_GRID * SURFACE_GRID + 1)
  for (let i = 0; i < pairCell.length; i++) cellStart[pairCell[i] + 1]++
  for (let c = 0; c < SURFACE_GRID * SURFACE_GRID; c++) cellStart[c + 1] += cellStart[c]
  const cellQuads = new Uint32Array(pairCell.length)
  const fill = cellStart.slice(0, SURFACE_GRID * SURFACE_GRID)
  for (let i = 0; i < pairCell.length; i++) cellQuads[fill[pairCell[i]]++] = pairQuad[i]

  return { reach, cellStart, cellQuads, quads, edge, edgeY }
}

/**
 * How far the leaves reach along a unit direction out of the crown's anchor.
 *
 * The furthest card the ray itself passes through, found among the cards its
 * own direction cell sees: not the cell's highest point, or a bulb on the
 * flank of a billow would be lifted to the height of the crown a foot away
 * and float. Where the cell is empty — a hole in the skin —
 * it looks further afield, so a string crosses the gap at the height of the
 * leaves either side of it. 0 only where there is no crown at all.
 */
export function reachAlong(surface: LeafSurface, dx: number, dy: number, dz: number) {
  const k = (SURFACE_GRID * 0.5) / (1 + dy)
  const gx = dx * k + SURFACE_GRID * 0.5
  const gz = dz * k + SURFACE_GRID * 0.5
  const cx = Math.floor(gx)
  const cz = Math.floor(gz)
  // Its own cell, and whichever neighbours it is within a third of a cell of:
  // the cards were sampled at points, so a corner can poke that far into a
  // cell without having left a sample in it.
  //
  // In those cells, the furthest card this very ray passes through. Only if
  // it threads between all of them does the cell's own highest point stand in.
  const { quads, cellStart, cellQuads } = surface
  let near = 0
  let exact = 0
  let seen = -1
  for (let oz = -1; oz <= 1; oz += 2) {
    const iz = Math.floor(gz + oz * SURFACE_MARGIN)
    if (iz < 0 || iz >= SURFACE_GRID) continue
    for (let ox = -1; ox <= 1; ox += 2) {
      const ix = Math.floor(gx + ox * SURFACE_MARGIN)
      if (ix < 0 || ix >= SURFACE_GRID) continue
      const cell = iz * SURFACE_GRID + ix
      if (cell === seen) continue
      seen = cell
      const value = surface.reach[cell]
      if (value > near) near = value
      for (let n = cellStart[cell]; n < cellStart[cell + 1]; n++) {
        const q = cellQuads[n] * 9
        const ex = quads[q + 3]
        const ey = quads[q + 4]
        const ez = quads[q + 5]
        const fx = quads[q + 6]
        const fy = quads[q + 7]
        const fz = quads[q + 8]
        const nx = ey * fz - ez * fy
        const ny = ez * fx - ex * fz
        const nz = ex * fy - ey * fx
        const along = nx * dx + ny * dy + nz * dz
        if (along > -1e-9 && along < 1e-9) continue
        const ox0 = quads[q]
        const oy0 = quads[q + 1] - CANOPY_ANCHOR_Y
        const oz0 = quads[q + 2]
        const t = (nx * ox0 + ny * oy0 + nz * oz0) / along
        if (t <= exact) continue
        const hx = dx * t - ox0
        const hy = dy * t - oy0
        const hz = dz * t - oz0
        // A few centimetres of margin round the card, for the sprite's sake.
        const a = (hx * ex + hy * ey + hz * ez) / (ex * ex + ey * ey + ez * ez)
        if (a < -0.03 || a > 1.03) continue
        const b = (hx * fx + hy * fy + hz * fz) / (fx * fx + fy * fy + fz * fz)
        if (b < -0.03 || b > 1.03) continue
        exact = t
      }
    }
  }
  // A ray that slips between the skin's cards meets one deep inside the
  // crown instead. A bulb is strung across such a gap, not dropped down it.
  if (exact > 0) return Math.max(exact, near - SURFACE_SAG)
  if (near > 0) return near
  for (let ring = 1; ring <= 8; ring++) {
    let best = 0
    for (let oz = -ring; oz <= ring; oz++) {
      const iz = cz + oz
      if (iz < 0 || iz >= SURFACE_GRID) continue
      for (let ox = -ring; ox <= ring; ox++) {
        const ix = cx + ox
        if (ix < 0 || ix >= SURFACE_GRID) continue
        const value = surface.reach[iz * SURFACE_GRID + ix]
        if (value > best) best = value
      }
    }
    if (best > 0) return best
  }
  return 0
}

/** The lip of the crown at a bearing: its widest leaf within a bin either way. */
export function lipAt(surface: LeafSurface, bearing: number, out = { radius: 0, y: 0 }) {
  const centre = Math.floor(((bearing + Math.PI) / (Math.PI * 2)) * EDGE_BINS)
  out.radius = 0
  out.y = 0
  for (let o = -1; o <= 1; o++) {
    const bin = (((centre + o) % EDGE_BINS) + EDGE_BINS) % EDGE_BINS
    if (surface.edge[bin] > out.radius) {
      out.radius = surface.edge[bin]
      out.y = surface.edgeY[bin]
    }
  }
  return out
}

/* -------------------------------------------------------------------------
 * The underside of what was built
 * ---------------------------------------------------------------------- */

/** Metres per column of the leaf floor. */
export const FLOOR_CELL = 1
/** Columns each way from the trunk: the grid covers +/- this many metres. */
export const FLOOR_HALF = 40

/**
 * The lowest leaf over every square metre of ground, measured off the cards
 * themselves rather than off the formula that placed them.
 *
 * This exists because of the stars. They were positioned by a function of the
 * crown's ideal shape, the leaves by a different function of the same shape,
 * and nothing ever compared the two results — so the stars ended up metres
 * from the nearest leaf and nobody's arithmetic was wrong. Anything hung in
 * this tree now asks where the leaves actually are.
 */
export type LeafFloor = {
  /** Lowest leaf in each column, metres; Infinity where there is none. */
  low: Float32Array
  /** Highest leaf in each column; -Infinity where there is none. */
  high: Float32Array
}

/** Column index for a plan position, or -1 off the grid. */
export function floorCell(x: number, z: number) {
  const ix = Math.floor(x / FLOOR_CELL) + FLOOR_HALF
  const iz = Math.floor(z / FLOOR_CELL) + FLOOR_HALF
  const size = FLOOR_HALF * 2
  if (ix < 0 || iz < 0 || ix >= size || iz >= size) return -1
  return iz * size + ix
}

function measureFloor(placements: Placement[]): LeafFloor {
  const cells = FLOOR_HALF * 2 * (FLOOR_HALF * 2)
  const floor: LeafFloor = {
    low: new Float32Array(cells).fill(Infinity),
    high: new Float32Array(cells).fill(-Infinity),
  }
  for (const p of placements) {
    for (let quad = 0; quad < 2; quad++) {
      const other = quad === 0 ? p.axisY : p.normal
      const size = quad === 0 ? 1 : CROSS
      // Only the disc inscribed in the quad is sampled: the tiles are round,
      // so the corners of a card are empty air and must not count as
      // something to hang clear of.
      for (let a = -3; a <= 3; a++) {
        for (let b = -3; b <= 3; b++) {
          if (a * a + b * b > 9) continue
          const fa = (a / 3) * 0.94 * p.halfA * size
          const fb = (b / 3) * 0.94 * p.halfB * size
          const cell = floorCell(
            p.centre.x + p.axisX.x * fa + other.x * fb,
            p.centre.z + p.axisX.z * fa + other.z * fb,
          )
          if (cell < 0) continue
          const y = p.centre.y + p.axisX.y * fa + other.y * fb
          if (y < floor.low[cell]) floor.low[cell] = y
          if (y > floor.high[cell]) floor.high[cell] = y
        }
      }
    }
  }
  return floor
}

/** Seeds of the one rain tree in the world: its lights, and its leaves. */
export const TREE_SEED = 1886
export const LEAF_SEED = TREE_SEED ^ 0x1eaf

/** The floor of the tree most recently built, or of the world's own tree. */
let builtFloor: LeafFloor | null = null

/**
 * Height of the lowest leaf over a point on the ground, in the tree's own
 * frame (trunk at the origin), or NaN where there is no leaf overhead.
 *
 * For anything outside this folder that wants to hang something in the tree:
 * it reads the same measured floor the stars and bells are hung from. Free
 * once the tree has been built. Asked before that, it places the world's tree
 * once (leaves only, no lighting) and keeps the result.
 */
export function leafFloorAt(x: number, z: number) {
  if (!builtFloor) {
    const rng = createRng(LEAF_SEED)
    const twigs = buildTwigs(rng)
    builtFloor = measureFloor(planFoliage(rng, twigs.twigs).placements)
  }
  const cell = floorCell(x, z)
  if (cell < 0) return NaN
  const low = builtFloor.low[cell]
  return low === Infinity ? NaN : low
}

/** Lowest leaf within `reach` metres of a plan position. */
export function lowestLeafNear(floor: LeafFloor, x: number, z: number, reach: number) {
  let low = Infinity
  const span = Math.ceil(reach / FLOOR_CELL)
  // A column counts if any of it is within reach: its centre, plus half its
  // diagonal.
  const limit = (reach + FLOOR_CELL * 0.71) ** 2
  const cx = (Math.floor(x / FLOOR_CELL) + 0.5) * FLOOR_CELL
  const cz = (Math.floor(z / FLOOR_CELL) + 0.5) * FLOOR_CELL
  for (let dz = -span; dz <= span; dz++) {
    for (let dx = -span; dx <= span; dx++) {
      const px = cx + dx * FLOOR_CELL
      const pz = cz + dz * FLOOR_CELL
      if ((px - x) ** 2 + (pz - z) ** 2 > limit) continue
      const cell = floorCell(px, pz)
      if (cell >= 0 && floor.low[cell] < low) low = floor.low[cell]
    }
  }
  return low
}

/* -------------------------------------------------------------------------
 * The billows
 * ---------------------------------------------------------------------- */

type Billow = { x: number; z: number; r: number }

/**
 * The crown's billows, in plan.
 *
 * Seen from above an old rain tree is a cauliflower: forty-odd rounded heads,
 * one to each big branch, packed shoulder to shoulder. A golden-angle spiral
 * packs them evenly with no random numbers at all, so the relief is the same
 * tree in every runtime; the sine only stops them all being one size.
 */
const BILLOWS: Billow[] = (() => {
  const count = 44
  const reach = CANOPY_RADIUS * 0.9
  const out: Billow[] = []
  for (let i = 0; i < count; i++) {
    const rho = reach * Math.sqrt((i + 0.5) / count)
    const angle = i * 2.399963229728653 + 0.6
    out.push({
      x: rho * Math.cos(angle),
      z: rho * Math.sin(angle),
      r: 4.4 + 1.8 * (0.5 + 0.5 * Math.sin(i * 1.931 + 0.4)),
    })
  }
  return out
})()

/** Scratch output for `billowAt`. */
const billowOut = { height: 0, dx: 0, dz: 0 }

/**
 * The billow field at a plan position.
 *
 * `height` is 1 on the crown of a billow and falls towards 0 in the creases
 * between them. (`dx`, `dz`) points down the slope, away from the billow's
 * centre, scaled by how far down it the point is — which is the tilt a leaf
 * lying on that billow has.
 */
function billowAt(x: number, z: number) {
  let best = 0
  let bx = 0
  let bz = 0
  for (let i = 0; i < BILLOWS.length; i++) {
    const billow = BILLOWS[i]
    const ox = x - billow.x
    const oz = z - billow.z
    const t2 = (ox * ox + oz * oz) / (billow.r * billow.r)
    if (t2 >= 1) continue
    const height = Math.pow(1 - t2, 0.7)
    if (height > best) {
      best = height
      bx = ox / billow.r
      bz = oz / billow.r
    }
  }
  billowOut.height = best
  billowOut.dx = bx
  billowOut.dz = bz
  return billowOut
}

/* -------------------------------------------------------------------------
 * The underside
 * ---------------------------------------------------------------------- */

function smoothstep(lo: number, hi: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}

/**
 * Height of the leaf skin above a point in plan: where a card at `scale` sits
 * when its horizontal reach from the trunk is `rho`.
 *
 * The crown is described outwards from the anchor, not upwards from the
 * ground, so "what is overhead here" has to be solved for. The reach is
 * monotone in u and nearly linear, so three steps of a secant settle it to a
 * centimetre.
 */
function skinHeight(rho: number, theta: number, scale: number) {
  let u = Math.min(1, rho / (CANOPY_RADIUS * scale))
  for (let i = 0; i < 3; i++) {
    const r = meridian(u, theta).r * scale
    u = Math.min(1, Math.max(0.01, (u * rho) / Math.max(1e-3, r)))
  }
  return CANOPY_ANCHOR_Y + meridian(u, theta).y * scale
}

/**
 * The floor of the crown: the height its lowest leaves hang at.
 *
 * Thin over the fork, where the limbs are still climbing and want to be seen,
 * and five metres deep out towards the rim, which is where a rain tree carries
 * its weight — and which puts the lip of the crown at the nine metres the
 * photographs measure it at. The noise scallops it, so the underside is a ceiling of
 * hanging masses and not a plane.
 */
function floorHeight(rho: number, theta: number) {
  const top = skinHeight(rho, theta, 0.9)
  const depth = 2.2 + 2.9 * smoothstep(6, 20, rho)
  const scallop = 1.5 * (crownNoise((rho / CANOPY_RADIUS) * 1.3 + 0.2, theta * 1.1) - 0.5)
  return Math.max(MIN_LEAF_Y + 0.6, top - depth + scallop)
}

/* -------------------------------------------------------------------------
 * Placement
 * ---------------------------------------------------------------------- */

/**
 * The R2 lattice: the two-dimensional golden ratio.
 *
 * Successive points land as far as they can from all the ones before, at any
 * count, so a group of cards placed on it covers its surface evenly however
 * many there are. Purely arithmetic, so it is the same in every runtime.
 */
const R2_A = 0.7548776662466927
const R2_B = 0.5698402909980532
const frac = (x: number) => x - Math.floor(x)

type Ask = {
  group: number
  /** Half-width asked for, metres. It is shrunk until the card fits. */
  want: number
  /** Height as a fraction of width. */
  ratio: number
  roll: number
  tile: number
  flip: boolean
  shade: number
  /** Scale ceiling for this card; FOLIAGE_LIMIT unless it is nearer the rim. */
  limit?: number
  /** True for everything that hangs under the dome: stay inside the lights. */
  inboard?: boolean
}

/**
 * Build the leaf canopy.
 *
 * `bulbs` is the flat xyz list of the canopy's own lights — the curtain
 * strands and the loose fill, not the trunk wrap or the green frame, which are
 * nowhere near the leaves.
 */
export function buildFoliage(rng: () => number, bulbs: Float32Array, twigs: Twig[]): FoliageBuild {
  return bakeFoliage(planFoliage(rng, twigs), bulbs)
}

/**
 * Where every leaf card goes, before anything is lit.
 *
 * The build is in two halves because the lights and the leaves each need the
 * other. The leaves bake the glow of the bulbs near them, so they need the
 * bulbs; and the bulbs are strung ON the leaves, so they need to know where
 * the leaves are. This half draws every random number the foliage uses and
 * measures the outside of what it placed; `buildLights` strings the rig on
 * that; `bakeFoliage` then lights the cards from the rig.
 */
export function planFoliage(rng: () => number, twigs: Twig[]): FoliagePlan {
  const placements: Placement[] = []
  const groups = [0, 0, 0, 0, 0]

  const centre = new Vector3()
  const normal = new Vector3()
  const light = new Vector3()
  const w = new Vector3()

  /** Below this a card is too small to be worth four triangles. */
  const MIN_HALF = 0.22

  const axisX = new Vector3()
  const axisY = new Vector3()
  const corner = new Vector3()

  /**
   * Place one card at `centre`, facing `normal`, shaded by `light`: build its
   * frame, shrink it until no corner of either quad pokes out of the envelope,
   * and record it.
   *
   * The envelope is checked on the card's real corners rather than estimated
   * from a radius, because the groups reach outward in quite different
   * directions — the skin's cards lean along the crown's normal, the hanging
   * ones along a tilted-down normal under a cylindrical envelope, and the twig
   * ones along whatever way their branchlet happened to point. One analytic
   * bound for all of them was wrong for most of them.
   *
   * Returns false when there is no room here at all, and the caller moves on.
   */
  const place = (ask: Ask) => {
    const limit = ask.limit ?? FOLIAGE_LIMIT

    // Orthonormal frame about the normal, rolled by the cluster's own angle.
    axisX.set(0, 1, 0)
    if (Math.abs(normal.y) > 0.9) axisX.set(1, 0, 0)
    axisX.cross(normal).normalize()
    axisY.copy(normal).cross(axisX).normalize()
    const cr = Math.cos(ask.roll)
    const sr = Math.sin(ask.roll)
    // Both from the UNROLLED pair. This used to overwrite axisY with axisX
    // before reading it, which left axisY parallel to the old axisX: the
    // in-surface quad of every card came out a sheared sliver, on average half
    // its area and at a roll of zero no area at all. The half of the canopy
    // that was meant to face you was mostly not there.
    w.copy(axisX).multiplyScalar(cr).addScaledVector(axisY, sr)
    axisY.multiplyScalar(cr).addScaledVector(axisX, -sr)
    axisX.copy(w)

    // Lift the card if its own corners would otherwise dangle too low. Under
    // the skirt the envelope is a cylinder, so raising it costs no clearance.
    const sink = Math.max(
      Math.abs(axisX.y) * ask.want + Math.abs(axisY.y) * ask.want * ask.ratio,
      (Math.abs(axisX.y) * ask.want + Math.abs(normal.y) * ask.want * ask.ratio) * CROSS,
    )
    if (centre.y - sink < MIN_LEAF_Y) centre.y = MIN_LEAF_Y + sink

    const here = scaleOf(centre)
    if (here >= limit) return false
    // How many metres one unit of scale is worth along this cluster's own ray.
    // Used to turn "0.03 of scale too far out" into "0.9 m too wide", which is
    // what makes the shrink below converge in a pass or two rather than
    // nibbling a fraction of a percent off a number the centre dominates.
    w.set(centre.x, centre.y - CANOPY_ANCHOR_Y, centre.z)
    const perScale = w.length() / Math.max(0.05, here)

    let halfA = ask.want
    let fitted = false
    for (let attempt = 0; attempt < 6; attempt++) {
      const halfB = halfA * ask.ratio
      // The worst corner, in metres past whichever envelope it broke.
      let over = 0
      // Eight corners: four on the in-surface quad, four on the crossed one.
      for (let q = 0; q < 2; q++) {
        const other = q === 0 ? axisY : normal
        const size = q === 0 ? 1 : CROSS
        for (let k = 0; k < 4; k++) {
          corner
            .copy(centre)
            .addScaledVector(axisX, (k & 1 ? 1 : -1) * halfA * size)
            .addScaledVector(other, (k & 2 ? 1 : -1) * halfB * size)
          const past = (scaleOf(corner) - limit) * perScale
          if (past > over) over = past
          if (ask.inboard) {
            const beyond =
              Math.hypot(corner.x, corner.z) -
              tailReach(Math.atan2(corner.z, corner.x)) * INBOARD
            if (beyond > over) over = beyond
          }
        }
      }
      if (over <= 0) {
        fitted = true
        break
      }
      halfA = Math.max(0, halfA - over / ask.ratio - 0.01)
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
      light: light.clone(),
      axisX: axisX.clone(),
      axisY: axisY.clone(),
      halfA,
      halfB: halfA * ask.ratio,
      tile: ask.tile,
      flip: ask.flip,
      shade: ask.shade,
      group: ask.group,
      scale: here,
    })
    groups[ask.group]++
    return true
  }

  const tuft = () => TUFT_TILES[rng() < 0.5 ? 0 : 1]
  const mass = () => MASS_TILES[rng() < 0.5 ? 0 : 1]

  // --- The skin: the billowed outside of the dome --------------------------
  for (let i = 0, placed = 0; placed < SKIN_COUNT && i < SKIN_COUNT * 8; i++) {
    // sqrt keeps the lattice even per unit of crown area rather than per unit
    // of radius, which would pile everything round the trunk.
    const u = Math.sqrt(frac(0.5 + R2_A * i)) * 0.995
    const theta = frac(0.5 + R2_B * i) * Math.PI * 2

    // A little thinner at the very rim, where the crown frays into the
    // hanging lights rather than ending in a wall. It used to thin to half
    // from two thirds of the way out, and to punch holes through a third of
    // what was left, which is most of why the old crown looked moth-eaten.
    const rim = Math.min(1, Math.max(0, (u - 0.72) / 0.28))
    if (rng() < 0.22 * rim ** 1.4) continue
    if (crownNoise(u, theta) < 0.05 + 0.09 * rim) continue

    canopyPoint(u, theta, 1, centre)
    const billow = billowAt(centre.x, centre.z)
    const height = billow.height
    const scale = FOLIAGE_OUTER - (1 - height) * BILLOW_DEPTH - rng() * 0.012
    canopyPoint(u, theta, scale, centre)

    // The card lies on its billow, so the dome's own normal is tipped down
    // the billow's slope. This is what the sun reads: a lit crown and a
    // shaded flank on every one of them.
    surfaceNormal(u, theta, normal)
    normal.x += billow.dx * 0.9
    normal.z += billow.dz * 0.9
    normal.normalize()
    light.copy(normal)

    if (
      place({
        group: GROUP_SKIN,
        want: (0.76 + 0.35 * u) * (0.85 + 0.35 * rng()),
        ratio: 0.8 + rng() * 0.15,
        roll: rng() * Math.PI * 2,
        tile: tuft(),
        flip: rng() > 0.5,
        shade: skinShade(height, u, theta),
        limit: RIM_TAPER(u),
      })
    ) {
      placed++
    }
  }

  // --- The fill: masses in the creases and behind the skin ------------------
  // What you see through a gap in the skin is this, and it is darker and
  // bigger than the skin on purpose: the eye reads it as the inside of the
  // crown, which is the depth the old one-card-thick canopy never had.
  for (let i = 0, placed = 0; placed < FILL_COUNT && i < FILL_COUNT * 8; i++) {
    const u = Math.sqrt(frac(0.21 + R2_A * i)) * 0.96
    const theta = frac(0.83 + R2_B * i) * Math.PI * 2

    canopyPoint(u, theta, 1, centre)
    const height = billowAt(centre.x, centre.z).height
    const floor = FOLIAGE_OUTER - (1 - height) * BILLOW_DEPTH - 0.025
    const depth = rng()
    const scale = floor - depth * Math.max(0, floor - FOLIAGE_INNER)
    canopyPoint(u, theta, scale, centre)
    surfaceNormal(u, theta, normal)
    light.copy(normal)

    if (
      place({
        group: GROUP_FILL,
        want: 1.29 * (0.85 + 0.4 * rng()),
        ratio: 0.8 + rng() * 0.15,
        roll: rng() * Math.PI * 2,
        tile: mass(),
        flip: rng() > 0.5,
        shade: innerShade(0.4 + 0.6 * depth, u, theta),
        limit: RIM_TAPER(u),
      })
    ) {
      placed++
    }
  }

  // --- The ceiling: the floor of the crown ----------------------------------
  // Seen from the ground the tree is mostly its underside, so this is not a
  // detail: it is the whole view of anyone standing under it. Big, dense and
  // laid nearly flat, on a lattice, so that looking straight up there is a
  // layer of leaves over every part of the sky before the skin is even
  // counted. It stops at the fork, where the limbs want to be seen climbing.
  for (let i = 0, placed = 0; placed < CEILING_COUNT && i < CEILING_COUNT * 8; i++) {
    const theta = frac(0.37 + R2_B * i) * Math.PI * 2
    const outer = tailReach(theta) * 0.9
    const inner = 3.5
    const rho = Math.sqrt(inner * inner + frac(0.11 + R2_A * i) * (outer * outer - inner * inner))

    centre.set(
      rho * Math.cos(theta),
      floorHeight(rho, theta) + rng() * 1.1,
      rho * Math.sin(theta),
    )
    // Facing down, tipped a little every which way so the floor is not a slab.
    normal.set((rng() - 0.5) * 0.7, -1, (rng() - 0.5) * 0.7).normalize()
    light.copy(normal)

    if (
      place({
        group: GROUP_CEILING,
        want: 1.38 * (0.85 + 0.4 * rng()),
        ratio: 0.8 + rng() * 0.15,
        roll: rng() * Math.PI * 2,
        tile: mass(),
        flip: rng() > 0.5,
        shade: innerShade(0.55 + 0.3 * rng(), rho / CANOPY_RADIUS, theta),
        inboard: true,
      })
    ) {
      placed++
    }
  }

  // --- The valance: leaves hanging round the rim ----------------------------
  // The edge of a rain tree droops. Without this the crown ends in a thin lip
  // you can see under from across the ground, and it looks pasted onto the
  // sky. These stand nearly upright, facing out and down, in the three or
  // four metres between the floor and the skin — and inboard of the hanging
  // lights, because in the photographs the last metre is drips, not leaves.
  for (let i = 0, placed = 0; placed < VALANCE_COUNT && i < VALANCE_COUNT * 8; i++) {
    const theta = ((i + rng()) / VALANCE_COUNT) * Math.PI * 2
    const rho = tailReach(theta) * (0.78 + 0.16 * frac(0.3 + R2_A * i))
    const bottom = floorHeight(rho, theta)
    const top = Math.max(bottom + 0.5, skinHeight(rho, theta, 0.9) - 0.9)

    centre.set(
      rho * Math.cos(theta),
      bottom + (top - bottom) * Math.pow(rng(), 0.8),
      rho * Math.sin(theta),
    )
    const swing = (rng() - 0.5) * 0.9
    normal
      .set(Math.cos(theta + swing), -(0.25 + 0.5 * rng()), Math.sin(theta + swing))
      .normalize()
    light.copy(normal)

    if (
      place({
        group: GROUP_VALANCE,
        want: 1.01 * (0.85 + 0.4 * rng()),
        ratio: 0.8 + rng() * 0.15,
        roll: rng() * Math.PI * 2,
        tile: rng() < 0.45 ? tuft() : mass(),
        flip: rng() > 0.5,
        shade: innerShade(0.15 + 0.45 * rng(), rho / CANOPY_RADIUS, theta),
        inboard: true,
      })
    ) {
      placed++
    }
  }

  // --- Leaves on the twig tips ---------------------------------------------
  for (let i = 0; i < TWIG_COUNT && twigs.length > 0; i++) {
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
    light.copy(normal)

    place({
      group: GROUP_TWIG,
      want: (1.0 + rng() * 1.1) * 0.57,
      ratio: 0.7 + rng() * 0.2,
      roll: rng() * Math.PI * 2,
      tile: tuft(),
      flip: rng() > 0.5,
      // These sit in the deepest shade in the tree, under the whole crown.
      shade: 0.62 + 0.18 * rng(),
      inboard: true,
    })
  }

  // Outside first. See `FoliageBuild.indexFromInside`.
  placements.sort((a, b) => b.scale - a.scale)

  return { placements, groups, surface: measureSurface(placements) }
}

/** Light the planned cards from the rig's bulbs, and build the geometry. */
export function bakeFoliage(plan: FoliagePlan, bulbs: Float32Array): FoliageBuild {
  return assemble(plan.placements, plan.groups, bulbs)
}

/**
 * How bright a card on the skin is, before any light falls on it.
 *
 * The crown of a billow is in the open and the crease beside it is in the
 * shadow of both its neighbours. That occlusion is most of what makes foliage
 * look like a volume, and no light in the scene will compute it — the leaves
 * do not shadow each other — so it is painted in here.
 *
 * The floor is not cosmetic. Measured through the renderer's ACES chain, a
 * leaf at 0.32 of albedo with no bulb near it lands at about 1% luminance at
 * night — black, and black canopies are the one thing this project keeps
 * getting told off for. 0.62 is as deep as the shadow may go, and it is 0.62
 * rather than 0.58 because `assemble` then multiplies the lower half of every
 * card by 0.93, which would otherwise quietly put the real floor at 0.54.
 */
function skinShade(height: number, u: number, theta: number) {
  const mottle = 0.9 + 0.2 * crownNoise(u * 1.7 + 0.3, theta * 1.3)
  return Math.min(1.25, Math.max(0.62, (0.46 + 0.74 * height) * mottle))
}

/** The same for a card inside the crown: `depth` 0 is nearly out, 1 is buried. */
function innerShade(depth: number, u: number, theta: number) {
  const byDepth = 0.62 + 0.4 * Math.pow(Math.max(0, 1 - depth), 0.85)
  const mottle = 0.88 + 0.24 * crownNoise(u * 1.7 + 0.3, theta * 1.3)
  return Math.min(1.25, Math.max(0.62, byDepth * mottle))
}

function assemble(placements: Placement[], groups: number[], bulbs: Float32Array): FoliageBuild {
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

  const cards = new Float32Array(count * 5)
  const floor = measureFloor(placements)
  builtFloor = floor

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
  let cardArea = 0

  let v = 0
  let idx = 0

  for (let c = 0; c < count; c++) {
    const p = placements[c]
    projected += p.halfA * p.halfB * 4
    cardArea += p.halfA * p.halfB * 4 * (1 + CROSS * CROSS)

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

    cards[c * 5] = p.centre.x
    cards[c * 5 + 1] = p.centre.y
    cards[c * 5 + 2] = p.centre.z
    cards[c * 5 + 3] = p.halfA
    cards[c * 5 + 4] = p.group

    const base = v
    // Quad 0 lies in the surface: it is what covers the silhouette head-on.
    // Quad 1 stands perpendicular through the normal, so the card still has
    // leaves in it when you look along quad 0 at the crown's edge. It is the
    // smaller of the two; see CROSS.
    for (let quad = 0; quad < 2; quad++) {
      const axisX = p.axisX
      const axisY = quad === 0 ? p.axisY : p.normal
      const size = quad === 0 ? 1 : CROSS

      for (let corner = 0; corner < 4; corner++) {
        const sx = corner === 0 || corner === 3 ? -1 : 1
        const sy = corner < 2 ? -1 : 1
        offset
          .copy(axisX)
          .multiplyScalar(sx * p.halfA * size)
          .addScaledVector(axisY, sy * p.halfB * size)
        vertex.copy(p.centre).add(offset)

        positions[v * 3] = vertex.x
        positions[v * 3 + 1] = vertex.y
        positions[v * 3 + 2] = vertex.z

        // Puffed normal: shading the card by its own flat face makes a crown of
        // scales. Leaning the normal out from the cluster centre makes each
        // card shade like the little ball of leaves it stands for.
        vnormal
          .copy(p.light)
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

  // The same cards, last to first. Twelve indices to a card.
  const reversed = new Uint32Array(indices.length)
  for (let c = 0; c < count; c++) {
    const from = (count - 1 - c) * 12
    for (let k = 0; k < 12; k++) reversed[c * 12 + k] = indices[from + k]
  }

  return {
    geometry,
    indexFromInside: new BufferAttribute(reversed, 1),
    clusters: count,
    triangles: indices.length / 3,
    groups,
    cards,
    floor,
    stats: {
      cardArea,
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
