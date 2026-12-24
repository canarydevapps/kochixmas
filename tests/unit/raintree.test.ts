/**
 * The Veli rain tree: its leaves, and what hangs in it.
 *
 * Everything here is asserted on what was BUILT — the foliage's vertices, the
 * hangers' anchors, the atlas's texels — because the two defects this file
 * exists for were both invisible in the code that caused them:
 *
 *  - The paper stars were placed by `canopyPoint(u, theta, 1.05)`, the leaves
 *    by a different rule over the same crown, and nothing compared the
 *    results. The stars ended up six to nine metres outside the nearest leaf.
 *  - Every leaf card's in-surface quad was sheared to about half its intended
 *    area by an aliasing bug in its frame roll, so the canopy was half as
 *    thick as its own constants said it was.
 *
 * The numbers called "before" are measured from the tree as it was at commit
 * 8c01155, with the same ray caster (`tests/helpers/leafRaster.ts`).
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { createRng } from '../../src/world/layout'
import {
  CANOPY_RADIUS,
  FOLIAGE_LIMIT,
  LIMBS,
  TREE_HEIGHT,
  scaleOf,
  tailReach,
} from '../../src/world/raintree/crown'
import {
  CEILING_COUNT,
  CLUSTER_COUNT,
  FILL_COUNT,
  FLOOR_CELL,
  GROUP_CEILING,
  GROUP_FILL,
  GROUP_SKIN,
  GROUP_TWIG,
  GROUP_VALANCE,
  SKIN_COUNT,
  TWIG_COUNT,
  VALANCE_COUNT,
  LEAF_SEED,
  TREE_SEED,
  bakeFoliage,
  buildFoliage,
  buildTwigs,
  floorCell,
  leafFloorAt,
  lipAt,
  lowestLeafNear,
  planFoliage,
  type FoliageBuild,
  type LeafSurface,
} from '../../src/world/raintree/foliage'
import {
  BELL_COUNT,
  FINIAL_MAST,
  FINIAL_RADIUS,
  FINIAL_Y,
  STAR_COUNT,
  STAR_RADIUS,
  buildHangers,
  limbClearance,
  starHeight,
  type Hanger,
  type HangerBuild,
} from '../../src/world/raintree/hangers'
import {
  ATLAS_SIZE,
  ATLAS_TILES,
  LEAF_ALPHA_TEST,
  MASS_TILES,
  TUFT_TILES,
  buildLeafAtlasData,
  tileCoverage,
} from '../../src/world/raintree/leafTexture'
import {
  CURTAINS,
  CURTAIN_SURFACE_BULBS,
  KIND_CANOPY,
  KIND_TAIL,
  buildLights,
  type LightRig,
} from '../../src/world/raintree/lights'
import { buildStarGeometry } from '../../src/world/raintree/ornaments'
import { makeLeafCaster, quadArea, viewCost, type LeafCast } from '../helpers/leafRaster'

/** What the tree cost before this work, measured at commit 8c01155. */
const BEFORE = {
  triangles: 11972,
  /** Square metres of leaf card actually built, summed over every quad. */
  cardArea: 18273,
  /** Share of straight-up sight lines from under the crown that reached sky. */
  skyOverhead: 0.12,
  /** Share of the crown's silhouette that was see-through from the opening view. */
  skyFromOrbit: 0.079,
}

/** Exactly as `RainTree.tsx` builds it: same seeds, same order of draws. */
function buildTree() {
  const leafRng = createRng(LEAF_SEED)
  const twigs = buildTwigs(leafRng)
  const plan = planFoliage(leafRng, twigs.twigs)
  const rig = buildLights(createRng(TREE_SEED), plan.surface)
  const foliage = bakeFoliage(plan, rig.canopyBulbs)
  const atlas = buildLeafAtlasData(leafRng)
  const hung = buildHangers(createRng(TREE_SEED ^ 0x57a5), foliage)
  return { rig, foliage, atlas, hung, surface: plan.surface }
}

let rig: LightRig
let surface: LeafSurface
let foliage: FoliageBuild
let atlas: Uint8Array
let hung: HangerBuild

beforeAll(() => {
  const tree = buildTree()
  rig = tree.rig
  surface = tree.surface
  foliage = tree.foliage
  atlas = tree.atlas.data
  hung = tree.hung
}, 120000)

const R2_A = 0.7548776662466927
const R2_B = 0.5698402909980532
const frac = (x: number) => x - Math.floor(x)

/* ------------------------------------------------------------------------- */

describe('rain tree leaves: what is built', () => {
  it('spends no more triangles or fill than the thin canopy did', () => {
    expect(foliage.clusters).toBe(foliage.groups.reduce((a, b) => a + b, 0))
    expect(foliage.clusters).toBeLessThanOrEqual(CLUSTER_COUNT)
    // A card may be refused where it cannot fit, never invented.
    expect(foliage.groups[GROUP_SKIN]).toBeLessThanOrEqual(SKIN_COUNT)
    expect(foliage.groups[GROUP_FILL]).toBeLessThanOrEqual(FILL_COUNT)
    expect(foliage.groups[GROUP_CEILING]).toBeLessThanOrEqual(CEILING_COUNT)
    expect(foliage.groups[GROUP_VALANCE]).toBeLessThanOrEqual(VALANCE_COUNT)
    expect(foliage.groups[GROUP_TWIG]).toBeLessThanOrEqual(TWIG_COUNT)
    // And nearly all of them do fit.
    expect(foliage.clusters).toBeGreaterThan(CLUSTER_COUNT * 0.98)

    expect(foliage.triangles).toBe(foliage.clusters * 4)
    expect(foliage.geometry.index!.count).toBe(foliage.triangles * 3)
    expect(foliage.geometry.getAttribute('position').count).toBe(foliage.clusters * 8)

    // The budget. Triangles and fill are both within 5% of what was there
    // before; the canopy is fuller because the same area is spent properly.
    expect(foliage.triangles).toBeLessThanOrEqual(BEFORE.triangles * 1.05)
    const built = quadArea(foliage.geometry)
    expect(built).toBeLessThanOrEqual(BEFORE.cardArea * 1.05)
    // The builder's own account of its area is the area that exists.
    expect(Math.abs(built - foliage.stats.cardArea) / built).toBeLessThan(0.005)
  })

  it('builds every card quad as a true rectangle of the size it asked for', () => {
    // The frame-roll bug: `axisY` was overwritten from `axisX` before it was
    // read, so the two edges of the in-surface quad were no longer
    // perpendicular and the quad collapsed towards a sliver. A sheared quad
    // has the right edge lengths and the wrong area, so this checks the angle.
    const p = foliage.geometry.getAttribute('position').array as Float32Array
    let worstSkew = 0
    let worstClose = 0
    let slivers = 0
    for (let a = 0; a + 3 < p.length / 3; a += 4) {
      const ex = p[(a + 1) * 3] - p[a * 3]
      const ey = p[(a + 1) * 3 + 1] - p[a * 3 + 1]
      const ez = p[(a + 1) * 3 + 2] - p[a * 3 + 2]
      const fx = p[(a + 3) * 3] - p[a * 3]
      const fy = p[(a + 3) * 3 + 1] - p[a * 3 + 1]
      const fz = p[(a + 3) * 3 + 2] - p[a * 3 + 2]
      const el = Math.hypot(ex, ey, ez)
      const fl = Math.hypot(fx, fy, fz)
      if (el < 0.15 || fl < 0.15) slivers++
      const skew = Math.abs(ex * fx + ey * fy + ez * fz) / Math.max(1e-9, el * fl)
      if (skew > worstSkew) worstSkew = skew
      // The third vertex closes the parallelogram.
      const close = Math.hypot(
        p[(a + 2) * 3] - (p[a * 3] + ex + fx),
        p[(a + 2) * 3 + 1] - (p[a * 3 + 1] + ey + fy),
        p[(a + 2) * 3 + 2] - (p[a * 3 + 2] + ez + fz),
      )
      if (close > worstClose) worstClose = close
    }
    expect(worstSkew, 'cosine between the two edges of a card quad').toBeLessThan(1e-3)
    expect(worstClose, 'a quad that is not a parallelogram, metres').toBeLessThan(1e-3)
    expect(slivers, 'card quads under 15 cm on a side').toBe(0)
  })

  it('keeps every leaf inside the lights, off the ground, and inboard of the curtains', () => {
    const p = foliage.geometry.getAttribute('position').array as Float32Array
    const point = new Vector3()
    let worstScale = 0
    let lowest = Infinity
    let highest = -Infinity
    let widest = 0
    for (let i = 0; i < p.length; i += 3) {
      point.set(p[i], p[i + 1], p[i + 2])
      const s = scaleOf(point)
      if (s > worstScale) worstScale = s
      if (p[i + 1] < lowest) lowest = p[i + 1]
      if (p[i + 1] > highest) highest = p[i + 1]
      const r = Math.hypot(p[i], p[i + 2])
      if (r > widest) widest = r
    }
    // Leaves never reach the bulbs' surface, which starts at scale 1.004.
    expect(worstScale).toBeLessThanOrEqual(FOLIAGE_LIMIT + 1e-4)
    // The camera's obstacle for the crown, and the stalls under it, assume
    // nothing green below eight metres.
    expect(lowest).toBeGreaterThanOrEqual(8 - 1e-4)
    expect(foliage.stats.minY).toBeGreaterThanOrEqual(8 - 1e-4)
    // The crown still tops out just under the apex of the lights, and is no
    // wider than the crown it belongs to.
    expect(highest).toBeLessThan(TREE_HEIGHT)
    expect(highest).toBeGreaterThan(TREE_HEIGHT - 2.5)
    expect(widest).toBeLessThan(CANOPY_RADIUS)
    expect(widest).toBeGreaterThan(CANOPY_RADIUS * 0.8)

    // Cards that hang below the dome stay inside the innermost curtain line.
    const cards = foliage.cards
    let outboard = 0
    for (let i = 0; i < cards.length; i += 5) {
      if (cards[i + 4] !== GROUP_TWIG) continue
      const theta = Math.atan2(cards[i + 2], cards[i])
      if (Math.hypot(cards[i], cards[i + 2]) > tailReach(theta)) outboard++
    }
    expect(outboard, 'twig-end leaf clusters outside the curtains').toBe(0)
  })

  it('records every card, and a leaf floor that matches the vertices', () => {
    const cards = foliage.cards
    expect(cards.length).toBe(foliage.clusters * 5)
    const p = foliage.geometry.getAttribute('position').array as Float32Array
    const counts = [0, 0, 0, 0, 0]
    let offCentre = 0
    for (let c = 0; c < foliage.clusters; c++) {
      counts[cards[c * 5 + 4]]++
      // A card's recorded position is the centre of its first quad.
      let x = 0
      let y = 0
      let z = 0
      for (let k = 0; k < 4; k++) {
        x += p[(c * 8 + k) * 3] / 4
        y += p[(c * 8 + k) * 3 + 1] / 4
        z += p[(c * 8 + k) * 3 + 2] / 4
      }
      const d = Math.hypot(x - cards[c * 5], y - cards[c * 5 + 1], z - cards[c * 5 + 2])
      if (d > offCentre) offCentre = d
    }
    expect(counts).toEqual(foliage.groups)
    expect(offCentre, 'card record away from its quad, metres').toBeLessThan(1e-3)

    // The floor is a measurement, so no vertex may be below what it says the
    // lowest leaf in that column is by more than the quad's own corner reach.
    const { low, high } = foliage.floor
    let columns = 0
    let inverted = 0
    for (let i = 0; i < low.length; i++) {
      if (low[i] === Infinity) continue
      columns++
      if (high[i] < low[i]) inverted++
    }
    expect(inverted).toBe(0)
    // Leaves over most of the crown's footprint: a disc of ~27 m radius.
    expect(columns * FLOOR_CELL * FLOOR_CELL).toBeGreaterThan(Math.PI * 24 * 24)
    for (let c = 0; c < foliage.clusters; c += 7) {
      const cell = floorCell(cards[c * 5], cards[c * 5 + 2])
      expect(cell).toBeGreaterThanOrEqual(0)
      expect(low[cell]).toBeLessThanOrEqual(cards[c * 5 + 1] + 1e-3)
      expect(high[cell]).toBeGreaterThanOrEqual(cards[c * 5 + 1] - 1e-3)
    }
  })

  it('is the same tree every time', () => {
    const again = buildTree()
    expect(again.foliage.clusters).toBe(foliage.clusters)
    const a = foliage.geometry.getAttribute('position').array as Float32Array
    const b = again.foliage.geometry.getAttribute('position').array as Float32Array
    let differ = 0
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) differ++
    expect(differ).toBe(0)
    expect(again.hung.stars.map((s) => [s.anchor.x, s.anchor.y, s.anchor.z, s.drop])).toEqual(
      hung.stars.map((s) => [s.anchor.x, s.anchor.y, s.anchor.z, s.drop]),
    )
  }, 120000)
})

/* ------------------------------------------------------------------------- */

describe('rain tree leaves: what is seen', () => {
  it('closes the sky from underneath', () => {
    // A visitor's eye, looking straight up, on an even lattice from four
    // metres out from the trunk to twenty-two.
    const caster = makeLeafCaster(foliage.geometry, atlas, ATLAS_SIZE, LEAF_ALPHA_TEST)
    const hit: LeafCast = { crossed: 0, shaded: 0, nearest: 0 }
    const SECTORS = 8
    const open = new Array<number>(SECTORS).fill(0)
    const total = new Array<number>(SECTORS).fill(0)
    let sky = 0
    const RAYS = 1200
    for (let i = 0; i < RAYS; i++) {
      const rho = Math.sqrt(16 + frac(0.5 + R2_A * i) * (22 * 22 - 16))
      const theta = frac(0.5 + R2_B * i) * Math.PI * 2
      caster.cast(rho * Math.cos(theta), 1.7, rho * Math.sin(theta), 0, 1, 0, hit)
      const sector = Math.min(SECTORS - 1, Math.floor((theta / (Math.PI * 2)) * SECTORS))
      total[sector]++
      if (hit.nearest === Infinity) {
        sky++
        open[sector]++
      }
    }
    // Before: 12% of these reached the sky. A rain tree's shade is the point
    // of it.
    expect(sky / RAYS).toBeLessThan(0.02)
    expect(sky / RAYS).toBeLessThan(BEFORE.skyOverhead / 6)
    // And not by averaging a hole away: no eighth of the crown is open.
    const worst = Math.max(...open.map((n, s) => n / total[s]))
    expect(worst, 'most open eighth of the crown, from below').toBeLessThan(0.06)
  })

  it('reads as a solid crown from the opening view, for less shading than before', () => {
    // Where the world's opening camera stands, in the tree's own frame, with
    // the frame tightened onto the crown so the rays are spent on leaves.
    const eye: [number, number, number] = [47, 45, 116]
    const target: [number, number, number] = [0, 13, 0]
    const fromOutside = makeLeafCaster(foliage.geometry, atlas, ATLAS_SIZE, LEAF_ALPHA_TEST)
    const view = viewCost(fromOutside, eye, target, 30, 80, 50)
    expect(view.pixels).toBeGreaterThan(300)
    // Before: 7.9% of the silhouette was see-through.
    expect(view.open).toBeLessThan(0.045)
    expect(view.open).toBeLessThan(BEFORE.skyFromOrbit * 0.6)
    // Drawn outside-in, the depth test discards what is behind the skin.
    // Before: 3.83 cards shaded per covered pixel from here.
    expect(view.shaded).toBeLessThan(3.0)
    expect(view.shaded).toBeLessThan(view.layers * 0.45)
  })

  it('carries a second draw order for standing underneath', () => {
    const outside = foliage.geometry.index!.array as ArrayLike<number>
    const inside = foliage.indexFromInside.array as ArrayLike<number>
    expect(inside.length).toBe(outside.length)
    // The same cards, whole (twelve indices each), in exactly the reverse
    // order.
    const cardCount = outside.length / 12
    expect(cardCount).toBe(foliage.clusters)
    let mismatched = 0
    for (let c = 0; c < cardCount; c++) {
      for (let k = 0; k < 12; k++) {
        if (inside[c * 12 + k] !== outside[(cardCount - 1 - c) * 12 + k]) mismatched++
      }
    }
    expect(mismatched).toBe(0)
    // And the outside order really is outside-in: the first tenth of the cards
    // drawn sit further out on the crown than the last tenth.
    const cards = foliage.cards
    const meanScale = (from: number, to: number) => {
      const point = new Vector3()
      let sum = 0
      for (let c = from; c < to; c++) {
        sum += scaleOf(point.set(cards[c * 5], cards[c * 5 + 1], cards[c * 5 + 2]))
      }
      return sum / (to - from)
    }
    const tenth = Math.floor(cardCount / 10)
    expect(meanScale(0, tenth)).toBeGreaterThan(meanScale(cardCount - tenth, cardCount) + 0.15)

    // What it is for: under the crown the ceiling is nearest, so the
    // outside-in order shades almost every layer and the inside-out order
    // almost none.
    const eye: [number, number, number] = [0, 1.7, 14]
    const target: [number, number, number] = [0, 30, 10]
    const a = viewCost(
      makeLeafCaster(foliage.geometry, atlas, ATLAS_SIZE, LEAF_ALPHA_TEST),
      eye,
      target,
      70,
      60,
      25,
    )
    const b = viewCost(
      makeLeafCaster(foliage.geometry, atlas, ATLAS_SIZE, LEAF_ALPHA_TEST, inside),
      eye,
      target,
      70,
      60,
      25,
    )
    expect(b.layers).toBeCloseTo(a.layers, 9)
    expect(b.open).toBeCloseTo(a.open, 9)
    expect(b.shaded).toBeLessThan(a.shaded * 0.5)
    // Before: 3.59 cards shaded per pixel looking up from here.
    expect(b.shaded).toBeLessThan(2.4)
  })

  it('puts no leaf in front of a bulb, so the night tree is as bright as it was', () => {
    // The bulbs lie ON the leaves now, a hand's width proud of them, so this
    // is no longer true by construction and has to be measured. From each
    // bulb on the dome, looking out along the ray from the crown's anchor,
    // and from each bulb on a hanging tail, looking straight out from the
    // trunk: nothing green. (With the rig a metre and more clear of the
    // leaves it was also none.)
    const caster = makeLeafCaster(foliage.geometry, atlas, ATLAS_SIZE, LEAF_ALPHA_TEST)
    const hit: LeafCast = { crossed: 0, shaded: 0, nearest: 0 }
    let dome = 0
    let tails = 0
    let buried = 0
    for (let i = 0; i < rig.kinds.length; i++) {
      const kind = rig.kinds[i]
      if (kind !== KIND_CANOPY && kind !== KIND_TAIL) continue
      // Every drip bulb, and every other bulb on the dome.
      if (kind === KIND_CANOPY && i % 2 === 1) continue
      const x = rig.positions[i * 3]
      const y = rig.positions[i * 3 + 1]
      const z = rig.positions[i * 3 + 2]
      if (kind === KIND_TAIL) {
        const r = Math.hypot(x, z)
        caster.cast(x, y, z, x / r, 0, z / r, hit)
        tails++
      } else {
        const l = Math.hypot(x, y - 5.5, z)
        caster.cast(x, y, z, x / l, (y - 5.5) / l, z / l, hit)
        dome++
      }
      if (hit.nearest !== Infinity) buried++
    }
    expect(dome).toBeGreaterThan(9000)
    expect(tails).toBe(rig.counts.tail)
    expect(buried, 'bulbs with a leaf outside them').toBe(0)
  })

  it('draws leaf tiles that are mostly leaf, and do not bleed into each other', () => {
    for (const tile of TUFT_TILES) {
      const cover = tileCoverage(atlas, tile)
      expect(cover, `tuft tile ${tile}`).toBeGreaterThan(0.55)
      expect(cover, `tuft tile ${tile}`).toBeLessThan(0.82)
    }
    for (const tile of MASS_TILES) {
      const cover = tileCoverage(atlas, tile)
      expect(cover, `mass tile ${tile}`).toBeGreaterThan(0.68)
      expect(cover, `mass tile ${tile}`).toBeLessThan(0.9)
    }
    // The outermost texel ring of every tile is clear, so a card's edge is
    // never a hard green line and bilinear filtering cannot pull in the
    // neighbouring tile.
    const tileSize = ATLAS_SIZE / ATLAS_TILES
    const cut = LEAF_ALPHA_TEST * 255
    let bled = 0
    for (let t = 0; t < ATLAS_TILES * ATLAS_TILES; t++) {
      const x0 = (t % ATLAS_TILES) * tileSize
      const y0 = Math.floor(t / ATLAS_TILES) * tileSize
      for (let k = 0; k < tileSize; k++) {
        const edge = [
          [x0 + k, y0],
          [x0 + k, y0 + tileSize - 1],
          [x0, y0 + k],
          [x0 + tileSize - 1, y0 + k],
        ]
        for (const [x, y] of edge) if (atlas[(y * ATLAS_SIZE + x) * 4 + 3] > cut) bled++
      }
    }
    expect(bled, 'leaf texels on a tile border').toBe(0)
  })
})

/* ------------------------------------------------------------------------- */

const BELL_HEIGHT = 0.325

function reachOf(h: Hanger, star: boolean) {
  return star ? STAR_RADIUS * h.scale : 0.22 * h.scale
}
function heightOf(h: Hanger, star: boolean) {
  return star ? starHeight(h.scale) : BELL_HEIGHT * h.scale
}

describe('rain tree ornaments: every one hangs from the tree', () => {
  it('hangs the same number of stars and bells as before', () => {
    expect(hung.stars.length).toBe(STAR_COUNT)
    expect(hung.bells.length).toBe(BELL_COUNT)
    expect(STAR_COUNT).toBe(170)
    expect(BELL_COUNT).toBe(150)
  })

  it('ties every string to a leaf cluster or a limb that was built', () => {
    const cards = foliage.cards
    const key = (x: number, y: number, z: number) => `${x},${y},${z}`
    const built = new Set<string>()
    for (let i = 0; i < cards.length; i += 5) built.add(key(cards[i], cards[i + 1], cards[i + 2]))

    const tied = new Set<string>()
    let loose = 0
    let shared = 0
    let offWood = 0
    for (const h of [...hung.stars, ...hung.bells]) {
      const k = key(h.anchor.x, h.anchor.y, h.anchor.z)
      if (tied.has(k)) shared++
      tied.add(k)
      if (h.kind === 'limb') {
        // On the bark: within a few centimetres of a limb's surface.
        if (Math.abs(limbClearance(h.anchor)) > 0.08) offWood++
      } else if (!built.has(k)) {
        loose++
      }
    }
    expect(loose, 'strings tied to a point that is not a built leaf cluster').toBe(0)
    expect(offWood, 'limb strings that do not start on a limb').toBe(0)
    expect(shared, 'two ornaments on one anchor').toBe(0)
  })

  it('hangs each one below its anchor, clear of the leaves, on a string of sane length', () => {
    const check = (list: Hanger[], star: boolean, floor: number) => {
      let inLeaves = 0
      let tooLow = 0
      let shortest = Infinity
      let longest = 0
      for (const h of list) {
        if (h.drop < shortest) shortest = h.drop
        if (h.drop > longest) longest = h.drop
        const top = h.anchor.y - h.drop
        // Its top is under every leaf within its own width of the string.
        const leaves = lowestLeafNear(foliage.floor, h.anchor.x, h.anchor.z, reachOf(h, star))
        if (top > leaves - 0.1) inLeaves++
        if (top - heightOf(h, star) < floor - 1e-6) tooLow++
      }
      return { inLeaves, tooLow, shortest, longest }
    }
    const stars = check(hung.stars, true, 5)
    const bells = check(hung.bells, false, 3.2)
    expect(stars.inLeaves, 'stars with their top up among the leaves').toBe(0)
    expect(bells.inLeaves, 'bells with their top up among the leaves').toBe(0)
    // Nothing a person or a stall roof can walk into.
    expect(stars.tooLow).toBe(0)
    expect(bells.tooLow).toBe(0)
    for (const r of [stars, bells]) {
      expect(r.shortest).toBeGreaterThanOrEqual(0.35 - 1e-6)
      expect(r.longest).toBeLessThanOrEqual(5.5 + 1e-6)
    }
    // Varied heights, not a plane of stars.
    const drops = hung.stars.map((s) => s.drop).sort((a, b) => a - b)
    expect(drops[Math.floor(drops.length * 0.1)]).toBeLessThan(1.5)
    expect(drops[Math.floor(drops.length * 0.9)]).toBeGreaterThan(3)
    const bottoms = hung.stars.map((s) => s.anchor.y - s.drop - starHeight(s.scale))
    expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeGreaterThan(5)
  })

  it('leaves no star in the air: none above the crown, none standing off outside it', () => {
    // This is the defect itself. The old stars sat at 1.05 of the lit surface,
    // 6-9 m outside the nearest leaf at the rim and 2 m above the top one.
    const { low, high } = foliage.floor
    const centre = new Vector3()
    let outsideLights = 0
    let noLeafOver = 0
    let aboveCrown = 0
    let farFromGreen = 0
    const cards = foliage.cards
    for (const s of hung.stars) {
      const h = starHeight(s.scale)
      centre.set(s.anchor.x, s.anchor.y - s.drop - h / 2, s.anchor.z)
      if (scaleOf(centre) >= 1) outsideLights++

      // There is leaf, or the limb it hangs from, directly over it.
      const cell = floorCell(s.anchor.x, s.anchor.z)
      const over = cell >= 0 && low[cell] !== Infinity
      if (!over && s.kind !== 'limb') noLeafOver++
      if (over && s.anchor.y - s.drop > high[cell]) aboveCrown++

      // And its top tip is within a string's length of the nearest cluster.
      let nearest = Infinity
      const tx = s.anchor.x
      const ty = s.anchor.y - s.drop
      const tz = s.anchor.z
      for (let i = 0; i < cards.length; i += 5) {
        const d = Math.hypot(cards[i] - tx, cards[i + 1] - ty, cards[i + 2] - tz) - cards[i + 3]
        if (d < nearest) nearest = d
      }
      if (s.kind !== 'limb' && nearest > 2.5) farFromGreen++
    }
    expect(outsideLights, 'stars outside the lit surface').toBe(0)
    expect(noLeafOver, 'stars with no leaf overhead').toBe(0)
    expect(aboveCrown, 'stars above the leaves').toBe(0)
    expect(farFromGreen, 'stars more than 2.5 m from the edge of any leaf cluster').toBe(0)

    // No star is wider than the gap it hangs in: a real showpiece is under two
    // metres across. They were up to 3.6 m.
    for (const s of hung.stars) expect(STAR_RADIUS * s.scale * 2).toBeLessThan(2.5)
  })

  it('spreads them: round the rim, under the leaves and off the wood, touching nothing', () => {
    const kinds = { rim: 0, leaf: 0, limb: 0 }
    for (const s of hung.stars) kinds[s.kind]++
    expect(kinds.rim).toBeGreaterThanOrEqual(50)
    expect(kinds.leaf).toBeGreaterThanOrEqual(45)
    expect(kinds.limb).toBeGreaterThanOrEqual(15)

    // The rim stars ring the whole crown, which is what the opening view sees.
    const SECTORS = 12
    const ring = new Array<number>(SECTORS).fill(0)
    for (const s of hung.stars) {
      if (s.kind !== 'rim') continue
      const theta = Math.atan2(s.anchor.z, s.anchor.x) + Math.PI
      ring[Math.min(SECTORS - 1, Math.floor((theta / (Math.PI * 2)) * SECTORS))]++
      expect(Math.hypot(s.anchor.x, s.anchor.z)).toBeGreaterThan(18)
    }
    expect(Math.min(...ring), 'rim stars in the emptiest twelfth').toBeGreaterThanOrEqual(3)

    // Nothing overlaps anything else, and nothing is inside a limb.
    const all = [
      ...hung.stars.map((h) => ({ h, star: true })),
      ...hung.bells.map((h) => ({ h, star: false })),
    ].map(({ h, star }) => {
      const height = heightOf(h, star)
      return {
        x: h.anchor.x,
        y: h.anchor.y - h.drop - height / 2,
        z: h.anchor.z,
        r: Math.max(reachOf(h, star), height / 2),
      }
    })
    let overlaps = 0
    let inWood = 0
    const probe = new Vector3()
    for (let i = 0; i < all.length; i++) {
      if (limbClearance(probe.set(all[i].x, all[i].y, all[i].z)) < 0) inWood++
      for (let j = i + 1; j < all.length; j++) {
        const d = Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y, all[i].z - all[j].z)
        if (d < all[i].r + all[j].r) overlaps++
      }
    }
    expect(overlaps).toBe(0)
    expect(inWood).toBe(0)
    expect(LIMBS.length).toBeGreaterThan(0)
  })

  it('stands the finial in the top of the crown, on a mast that reaches the leaves', () => {
    // It used to float 1.8 m above the apex of the LIGHTS, which is itself
    // over a metre above the highest leaf.
    expect(FINIAL_Y).toBe(TREE_HEIGHT)
    let top = -Infinity
    const { high } = foliage.floor
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const cell = floorCell(dx * FLOOR_CELL, dz * FLOOR_CELL)
        if (cell >= 0 && high[cell] > top) top = high[cell]
      }
    }
    // The two lower points of the star are down among the top leaves...
    const lowerTips = FINIAL_Y - FINIAL_RADIUS * Math.cos(Math.PI / 5)
    expect(lowerTips).toBeLessThan(top)
    // ...its centre is not buried...
    expect(FINIAL_Y).toBeGreaterThan(top)
    expect(FINIAL_Y - top).toBeLessThan(1.6)
    // ...and the foot of the mast is well inside the foliage.
    expect(FINIAL_Y - FINIAL_MAST).toBeLessThan(top - 1.5)
  })
})

/* ------------------------------------------------------------------------- */

describe('rain tree ornaments: the paper star', () => {
  it('is a five-pointed star with form, hung by its top point', () => {
    const outer = STAR_RADIUS
    const inner = STAR_RADIUS * 0.4
    const depth = STAR_RADIUS * 0.3
    const star = buildStarGeometry(outer, inner, depth, true)
    const p = star.getAttribute('position').array as Float32Array
    const n = star.getAttribute('normal').array as Float32Array
    const c = star.getAttribute('color').array as Float32Array
    // Ten facets a face, two faces.
    expect(p.length / 9).toBe(20)

    let top = -Infinity
    let bottom = Infinity
    let front = -Infinity
    let back = Infinity
    let topX = 0
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 1] > top) {
        top = p[i + 1]
        topX = p[i]
      }
      if (p[i + 1] < bottom) bottom = p[i + 1]
      if (p[i + 2] > front) front = p[i + 2]
      if (p[i + 2] < back) back = p[i + 2]
      expect(Math.hypot(n[i], n[i + 1], n[i + 2])).toBeCloseTo(1, 5)
    }
    // The origin is the tip of the top point, so a matrix swings it from there.
    expect(top).toBeCloseTo(0, 6)
    expect(topX).toBeCloseTo(0, 6)
    // One point up, two down: R (1 + cos 36 degrees) from tip to feet.
    expect(-bottom).toBeCloseTo(starHeight(1), 5)
    // Puffed, not a card: the centre stands out on both faces.
    expect(front).toBeCloseTo(depth, 6)
    expect(back).toBeCloseTo(-depth, 6)

    // Both faces carry the same two tones, so a star that turns on its string
    // does not show a bright side and a grey side.
    const frontTones = new Set<number>()
    const backTones = new Set<number>()
    for (let f = 0; f < 20; f++) {
      const tone = Math.round(c[f * 9] * 100) / 100
      // The facet's apex is its first vertex, at +depth or -depth.
      ;(p[f * 9 + 2] > 0 ? frontTones : backTones).add(tone)
    }
    expect([...frontTones].sort()).toEqual([0.8, 1])
    expect([...backTones].sort()).toEqual([0.8, 1])

    // Unhung, it is centred.
    const centred = buildStarGeometry(outer, inner, depth)
    const q = centred.getAttribute('position').array as Float32Array
    let hi = -Infinity
    for (let i = 1; i < q.length; i += 3) if (q[i] > hi) hi = q[i]
    expect(hi).toBeCloseTo(outer, 6)
  })

  it('is placed by the hangers, lit by the scene, and glows at night', () => {
    // Read out of RainTree.tsx itself: the three things that made a star a
    // grey slab in the sky were all in this file.
    const src = readFileSync(resolve(__dirname, '../../src/world/RainTree.tsx'), 'utf8')
    // 1. Position came from the crown formula at scale 1.05.
    expect(src).not.toMatch(/canopyPoint\s*\(/)
    expect(src).toMatch(/buildHangers\(/)
    // 2. An unlit material scaled to 18% by day.
    const starMaterial = /const paper = new (\w+)\(/.exec(src)
    expect(starMaterial?.[1]).toBe('MeshLambertMaterial')
    expect(src).toMatch(/totalEmissiveRadiance \+= diffuseColor\.rgb \* uStarGlow/)
    // 3. One grey for all of them.
    const palette = /const STAR_PAPER = \[([\s\S]*?)\]/.exec(src)
    expect(palette).not.toBeNull()
    const colours = new Set(palette![1].match(/#[0-9a-f]{6}/gi) ?? [])
    expect(colours.size).toBeGreaterThanOrEqual(4)
  })
})

/* ------------------------------------------------------------------------- */

/**
 * Distance from a point to the nearest leaf card, as rectangles, capped at 2 m.
 * A 2 m hash over the cards' quads, then exact point-to-rectangle distance.
 */
function makeNearestLeaf(build: FoliageBuild) {
  const p = build.geometry.getAttribute('position').array as Float32Array
  const CELL = 2
  const grid = new Map<string, number[]>()
  const quads = p.length / 12
  for (let q = 0; q < quads; q++) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
    for (let k = 0; k < 4; k++) {
      const o = (q * 4 + k) * 3
      x0 = Math.min(x0, p[o]); x1 = Math.max(x1, p[o])
      y0 = Math.min(y0, p[o + 1]); y1 = Math.max(y1, p[o + 1])
      z0 = Math.min(z0, p[o + 2]); z1 = Math.max(z1, p[o + 2])
    }
    for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++) {
      for (let iy = Math.floor(y0 / CELL); iy <= Math.floor(y1 / CELL); iy++) {
        for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
          const key = `${ix},${iy},${iz}`
          const bucket = grid.get(key)
          if (bucket) bucket.push(q)
          else grid.set(key, [q])
        }
      }
    }
  }
  return (x: number, y: number, z: number) => {
    let best = CELL
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), cz = Math.floor(z / CELL)
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iy = cy - 1; iy <= cy + 1; iy++) {
        for (let iz = cz - 1; iz <= cz + 1; iz++) {
          const bucket = grid.get(`${ix},${iy},${iz}`)
          if (!bucket) continue
          for (const q of bucket) {
            // Vertices are (-,-) (+,-) (+,+) (-,+): origin, and two edges.
            const a = q * 12
            const ex = p[a + 3] - p[a], ey = p[a + 4] - p[a + 1], ez = p[a + 5] - p[a + 2]
            const fx = p[a + 9] - p[a], fy = p[a + 10] - p[a + 1], fz = p[a + 11] - p[a + 2]
            const hx = x - p[a], hy = y - p[a + 1], hz = z - p[a + 2]
            const s = Math.min(1, Math.max(0, (hx * ex + hy * ey + hz * ez) / (ex * ex + ey * ey + ez * ez)))
            const t = Math.min(1, Math.max(0, (hx * fx + hy * fy + hz * fz) / (fx * fx + fy * fy + fz * fz)))
            const d = Math.hypot(hx - ex * s - fx * t, hy - ey * s - fy * t, hz - ez * s - fz * t)
            if (d < best) best = d
          }
        }
      }
    }
    return best
  }
}

/** Each curtain as [first bulb, last bulb on the crown, end of its drip). */
function strandsOf(lights: LightRig) {
  const out: { start: number; last: number; end: number }[] = []
  let i = 0
  for (let s = 0; s < CURTAINS; s++) {
    const start = i
    const last = start + CURTAIN_SURFACE_BULBS - 1
    i = last + 1
    while (i < lights.kinds.length && lights.kinds[i] === KIND_TAIL) i++
    out.push({ start, last, end: i })
  }
  return out
}

describe('rain tree lights: strung on the leaves, not round them', () => {
  it('is the same rig as before, bulb for bulb, only moved', () => {
    // Without a leaf surface the rig is drawn on the crown's ideal dome, as
    // it was: the wires two metres over the top leaf, the curtains four to
    // seven metres outside the last one.
    const ideal = buildLights(createRng(TREE_SEED))
    expect(rig.counts).toEqual(ideal.counts)
    expect(rig.counts.total).toBe(29457)
    expect(rig.wires.length).toBe(ideal.wires.length)
    expect(Array.from(rig.kinds)).toEqual(Array.from(ideal.kinds))
    expect(Array.from(rig.sizes)).toEqual(Array.from(ideal.sizes))
    expect(Array.from(rig.tints)).toEqual(Array.from(ideal.tints))
    expect(Array.from(rig.seeds)).toEqual(Array.from(ideal.seeds))
    expect(Array.from(rig.sparkles)).toEqual(Array.from(ideal.sparkles))
    expect(Array.from(rig.bobs)).toEqual(Array.from(ideal.bobs))
    expect(rig.minY).toBeCloseTo(ideal.minY, 6)

    const extent = (lights: LightRig) => {
      let reach = 0
      let top = 0
      for (let i = 0; i < lights.kinds.length; i++) {
        if (lights.kinds[i] !== KIND_CANOPY && lights.kinds[i] !== KIND_TAIL) continue
        reach = Math.max(reach, Math.hypot(lights.positions[i * 3], lights.positions[i * 3 + 2]))
        top = Math.max(top, lights.positions[i * 3 + 1])
      }
      return { reach, top }
    }
    let untouched = 0
    for (let i = 0; i < rig.kinds.length; i++) {
      if (rig.kinds[i] === KIND_CANOPY || rig.kinds[i] === KIND_TAIL) continue
      for (let k = 0; k < 3; k++) {
        if (rig.positions[i * 3 + k] !== ideal.positions[i * 3 + k]) untouched++
      }
    }
    expect(untouched, 'trunk, motif or ball bulbs that moved').toBe(0)

    // Pulled in, never out: the ideal rig is the outer bound the park's
    // keep-out radius is checked against (tests/unit/park-outline.test.ts).
    const before = extent(ideal)
    const after = extent(rig)
    expect(before.reach).toBeGreaterThan(33)
    expect(after.reach).toBeLessThan(before.reach - 4)
    expect(after.reach).toBeLessThan(CANOPY_RADIUS)
    expect(after.top).toBeLessThan(before.top - 1)
    expect(after.top).toBeLessThan(TREE_HEIGHT)
  })

  it('lays every wire over the dome on the leaves', () => {
    // Metres from the wire to the nearest leaf card, in any direction: at
    // every bulb, where the string is pegged, and at the middle of every span
    // between two bulbs. Before, the same wires stood 0.6 m off the leaves at
    // the apex and up to nine metres off at the rim.
    const nearest = makeNearestLeaf(foliage)
    const w = rig.wires
    const pegs = { n: 0, sum: 0, far: 0, worst: 0 }
    const spans = { n: 0, sum: 0, far: 0, worst: 0 }
    const note = (into: typeof pegs, off: number) => {
      into.n++
      into.sum += off
      if (off > 0.3) into.far++
      if (off > into.worst) into.worst = off
    }
    let w0 = 0
    for (const strand of strandsOf(rig)) {
      // The strand's segments over the dome; its drip hangs free below.
      const surfaceSegments = strand.last - strand.start
      for (let k = 0; k < surfaceSegments; k++) {
        const o = w0 + k * 6
        note(pegs, nearest(w[o], w[o + 1], w[o + 2]))
        note(
          spans,
          nearest((w[o] + w[o + 3]) / 2, (w[o + 1] + w[o + 4]) / 2, (w[o + 2] + w[o + 5]) / 2),
        )
      }
      w0 += (strand.end - strand.start - 1) * 6
    }
    expect(pegs.n).toBe(CURTAINS * (CURTAIN_SURFACE_BULBS - 1))

    // Measured: pegs 0.08 m mean, 1.3% beyond 0.3 m, 0.86 m worst; spans
    // 0.11 m mean, 4.4% beyond 0.3 m, 0.83 m worst. The few that are further
    // are strings crossing a gap in the skin, pegged to the leaves either
    // side, which is what a string does.
    expect(pegs.sum / pegs.n, 'mean distance from a bulb on the dome to a leaf').toBeLessThan(0.12)
    expect(pegs.far / pegs.n, 'share of dome bulbs over 0.3 m from a leaf').toBeLessThan(0.03)
    expect(pegs.worst, 'furthest dome bulb from a leaf').toBeLessThan(1.3)
    expect(spans.sum / spans.n, 'mean distance from mid-span to a leaf').toBeLessThan(0.18)
    expect(spans.far / spans.n, 'share of mid-spans over 0.3 m from a leaf').toBeLessThan(0.08)
    expect(spans.worst, 'furthest mid-span from a leaf').toBeLessThan(1.3)
  })

  it('hangs every curtain from the lip of the leaves', () => {
    const nearest = makeNearestLeaf(foliage)
    const lip = { radius: 0, y: 0 }
    let offLip = 0
    let offLeaf = 0
    let inside = 0
    let crooked = 0
    let drips = 0
    for (const strand of strandsOf(rig)) {
      const x = rig.positions[strand.last * 3]
      const y = rig.positions[strand.last * 3 + 1]
      const z = rig.positions[strand.last * 3 + 2]
      const bearing = Math.atan2(z, x)
      lipAt(surface, bearing, lip)
      // The strand leaves the crown a hand's width outside its widest leaf...
      const stand = Math.hypot(x, z) - lip.radius
      if (stand < 0.059 || stand > 0.201 || Math.abs(y - lip.y) > 1e-3) offLip++
      // ...which is a leaf that exists, right there.
      if (nearest(x, y, z) > 0.45) offLeaf++
      for (let i = strand.last + 1; i < strand.end; i++) {
        drips++
        const bx = rig.positions[i * 3]
        const bz = rig.positions[i * 3 + 2]
        // Every bulb of the drip is below the lip and no further in than it...
        if (rig.positions[i * 3 + 1] >= y) crooked++
        if (bx * Math.cos(bearing) + bz * Math.sin(bearing) < lip.radius + 0.059) inside++
        // ...and still straight under it, give or take its own jitter.
        if (Math.hypot(bx - x, bz - z) > 0.18) crooked++
      }
    }
    expect(drips).toBe(rig.counts.tail)
    expect(offLip, 'curtains that do not leave the crown at its lip').toBe(0)
    expect(offLeaf, 'curtains whose top is not at a leaf').toBe(0)
    expect(inside, 'drip bulbs inboard of the lip').toBe(0)
    expect(crooked, 'drip bulbs not hanging under their curtain').toBe(0)
  })

  it('lights the leaves as brightly as they were lit before the rig moved', () => {
    // Mean baked glow was 0.47 on the tree at 8c01155. Closer bulbs would
    // have pushed it to 0.67 and flattened the crown to plain gold; the gain
    // was brought down to keep it.
    expect(foliage.stats.meanGlow).toBeGreaterThan(0.42)
    expect(foliage.stats.meanGlow).toBeLessThan(0.54)
    expect(foliage.stats.maxGlow).toBeLessThan(0.97)
  })

  it('tells the rest of the world where its leaves are', () => {
    const cell = floorCell(10.5, 3.5)
    expect(leafFloorAt(10.5, 3.5)).toBe(foliage.floor.low[cell])
    expect(leafFloorAt(10.5, 3.5)).toBeGreaterThanOrEqual(8)
    expect(leafFloorAt(60, 0)).toBeNaN()
    expect(leafFloorAt(1000, 1000)).toBeNaN()
    // The old one-call build is still there, and is the same tree.
    expect(typeof buildFoliage).toBe('function')
  })
})
