/**
 * The light rig on the Veli rain tree: every bulb, curtain strand, hanging
 * drip and dancing ball, as plain typed arrays.
 *
 * This used to live inside `RainTree.tsx`, which meant the only way to check
 * it offline was to keep a hand-written copy of the loop in the verifier and
 * hope the two never drifted. They are one module now, so the thing that is
 * measured — bulb count, lowest strand, the occlusion invariant against the
 * leaves — is the thing that ships.
 *
 * Shape and numbers come off the Veli photographs (2019 green, 2022 white,
 * 2023 red, 2024 blue, 2025 gold):
 *
 *  - The lights are not a scatter. They are vertical curtain strands pulled
 *    from near the crown top down over the whole dome, so the dome reads as
 *    streaks running down it everywhere rather than a fringe at the rim.
 *  - Those strands do not stop at the rim. In the 2023 frame the lit mass runs
 *    from the apex at row 97 down to row ~301 against a ground line at ~320:
 *    the curtain wall reaches within about 8% of the tree's height of the
 *    ground, so ~2 m on a 24 m tree. That curtain wall is the single most
 *    recognisable thing about this tree and it is what this module is mostly
 *    for.
 *  - The strands leave the dome in bands rather than all at one radius, which
 *    is what gives the silhouette its layered edge.
 */

import { Color, Vector3 } from 'three'
import { LIMBS, TRUNK_HEIGHT, canopyPoint, trunkRadius } from './crown'

/** Kinds, matched in the vertex shader. */
export const KIND_CANOPY = 0
export const KIND_GREEN = 1
export const KIND_TAIL = 2
export const KIND_BALL = 3
export const KIND_TRUNK = 4

/**
 * Curtain count and the bulbs along each one's run over the dome.
 *
 * Both were raised for density, and the number is not a taste call. The crown
 * covers about pi * 31^2 = 3,000 m^2 in plan. At the ~120 m the camera usually
 * sits at, one metre is about 9.6 screen pixels on a 1080-tall frame, and a
 * bulb's sprite is roughly `size * 300 / distance` = 3.3 px across. For the
 * canopy to read as the continuous glowing mass the photographs show rather
 * than as countable dots, bulb spacing has to fall to about one sprite width,
 * i.e. ~0.35 m, which over the dome needs a little over 20,000 bulbs on the
 * lit surface. 340 * 40 + 5,400 gets there.
 */
export const CURTAINS = 340
export const CURTAIN_SURFACE_BULBS = 40
/** A loose scatter on top of the curtains so the streaks are not a grid. */
export const CANOPY_FILL = 5400

/**
 * Where the strands leave the dome. Three bands, not one, so the rim reads as
 * layered: an inner tier that peels off high on the skirt and falls furthest,
 * and two outer ones hung nearer the edge.
 *
 * The first entry must stay equal to `TAIL_RIM_U` in `crown.ts`: that is the
 * innermost line a free-hanging strand can occupy, and the leaf envelope under
 * the skirt is built from it.
 */
const TAIL_TIERS = [0.86, 0.92, 0.97] as const
/** Metres between bulbs down a free-hanging strand. */
const TAIL_SPACING = 0.46
/** Ceiling on bulbs per strand, so one freak long drop cannot run away. */
const TAIL_MAX_BULBS = 34
/** Share of strands that run the whole way down instead of stopping short. */
const TAIL_TO_GROUND = 0.68
/** The lowest a strand may finish. Never zero: nothing may touch the ground. */
const TAIL_FLOOR = 0.45
/**
 * Lateral sway at a strand's free end, in metres, ramped in as t^2 from the
 * anchor so the top of a strand barely moves.
 *
 * It has to stay small for a reason beyond taste: a strand that swings inwards
 * crosses into the leaves, and the whole bulb-occlusion invariant is that no
 * leaf sits outside a bulb along that bulb's own ray. At the tightest tier the
 * clearance between a strand and the outermost leaf is ~0.6 m, and the
 * verifier checks the swept extreme rather than the rest position.
 */
export const TAIL_SWAY = 0.26

/**
 * How far a curtain sags between its pegs, in units of crown scale.
 *
 * Real strings are pegged every few metres and hang slack in between; from
 * under the canopy a strand pulled dead taut over the dome is the giveaway
 * that these are vertices and not wire. The sag is expressed in scale space
 * rather than metres on purpose: the bulb-occlusion invariant is a statement
 * about scale, so a sag bounded in scale is a sag that provably cannot dip a
 * bulb into the leaves. The base lift is raised by the same amount so the
 * slackest point still clears 1.004.
 */
const CURTAIN_SAG = 0.009
/** Bulbs between pegs. */
const CURTAIN_SPAN = 7

/**
 * The trunk and limb wrap: the bright gold knot at the fork and the runs out
 * along the seven limbs. In the photographs this is the brightest thing in the
 * tree after the base motif — light spilling from the centre outward — so it
 * is denser and warmer than the canopy, not the green it used to be.
 */
export const TRUNK_STRINGS = 5
export const LIMB_STRINGS = 3
/** Metres between bulbs along a wrap. */
const TRUNK_BULB_SPACING = 0.34
const LIMB_BULB_SPACING = 0.55
/** Bulbs in the knot where every string is gathered at the fork. */
export const FORK_KNOT = 140

export const STAR_COUNT = 170
export const BELL_COUNT = 150
export const BALL_COUNT = 110

/**
 * The green tree-of-lights frame at the base. Measured off the 2023 red photo:
 * it spans 0.185 of the tree's width and 0.36 of its height, so ~12 m across
 * and ~8.5 m tall, standing clear of the trunk. Three copies ringed around the
 * trunk so it reads as a lit tree shape from every angle in a 3D world.
 */
const MOTIF_FRAMES = 3
const MOTIF_RADIUS = 5
const MOTIF_HALF_WIDTH = 5.4
const MOTIF_HEIGHT = 8.6

/** The dancing balls are their own mixed colours, not the canopy theme. */
export const BALL_COLORS = [
  '#ff4d6d',
  '#ffd23c',
  '#2fd3ff',
  '#8f5bff',
  '#38e08a',
  '#ff8a3c',
]

export type LightRig = {
  positions: Float32Array
  tints: Float32Array
  seeds: Float32Array
  sizes: Float32Array
  kinds: Float32Array
  sparkles: Float32Array
  /** Sway amplitude: lateral for a hanging strand, a bob for a dancing ball. */
  bobs: Float32Array
  /**
   * Just the lights physically among the leaves — the curtains, their tails
   * and the loose fill — as xyz triples. The foliage bake gathers from these.
   * The trunk wrap and the base motif are metres from the nearest leaf and
   * would only smear a false glow across the underside.
   */
  canopyBulbs: Float32Array
  /**
   * The wire. Pairs of endpoints for a LineSegments pass: consecutive bulbs
   * down a curtain and down its free-hanging tail are physically on one
   * string, and at two metres a bulb floating in mid-air with nothing holding
   * it up is the thing that breaks the illusion first. Drawn with a distance
   * fade, so this costs the aerial view nothing.
   */
  wires: Float32Array
  counts: {
    total: number
    canopy: number
    tail: number
    trunk: number
    green: number
    ball: number
  }
  /** Lowest bulb in the whole rig, in metres. */
  minY: number
}

/**
 * Build the rig.
 *
 * Takes its own random stream. Every group below consumes it in a fixed order,
 * so the rig is deterministic for a seed; the leaves and the stars/bells each
 * draw from streams of their own, which is what stops a change in here from
 * silently moving them.
 */
export function buildLights(rng: () => number): LightRig {
  const positions: number[] = []
  const tints: number[] = []
  const seeds: number[] = []
  const sizes: number[] = []
  const kinds: number[] = []
  const sparkles: number[] = []
  const bobs: number[] = []
  const canopyBulbs: number[] = []
  const wires: number[] = []

  /** Record a length of string between two bulbs. */
  const link = (a: Vector3, b: Vector3) => {
    wires.push(a.x, a.y, a.z, b.x, b.y, b.z)
  }

  const counts = { total: 0, canopy: 0, tail: 0, trunk: 0, green: 0, ball: 0 }
  let minY = Infinity

  const write = (
    point: Vector3,
    kind: number,
    size: number,
    sparkle: number,
    tint: Color,
    bob = 0,
  ) => {
    positions.push(point.x, point.y, point.z)
    tints.push(tint.r, tint.g, tint.b)
    seeds.push(rng())
    sizes.push(size)
    kinds.push(kind)
    sparkles.push(sparkle)
    bobs.push(bob)
    if (kind === KIND_CANOPY || kind === KIND_TAIL) {
      canopyBulbs.push(point.x, point.y, point.z)
    }
    counts.total++
    if (kind === KIND_CANOPY) counts.canopy++
    else if (kind === KIND_TAIL) counts.tail++
    else if (kind === KIND_TRUNK) counts.trunk++
    else if (kind === KIND_GREEN) counts.green++
    else if (kind === KIND_BALL) counts.ball++
    if (point.y < minY) minY = point.y
  }

  const grey = (value: number) => new Color(value, value, value)
  const scratch = new Vector3()

  // --- Curtain strands over the whole dome ---------------------------------
  // The streaks in the photographs run from near the crown top straight down
  // the outside of the dome, past the rim, and on down to the ground. Each
  // curtain follows one meridian, so the dome ends up covered in vertical
  // lines everywhere, and then keeps going as a free-hanging drip.
  for (let s = 0; s < CURTAINS; s++) {
    const theta0 = rng() * Math.PI * 2
    // A slight twist, because the real strings are never pulled dead
    // straight down a meridian.
    const drift = (rng() - 0.5) * 0.25
    // Biased hard towards the top: in the photographs the strands visibly
    // converge on the crown's centre and fan out from there.
    const uStart = 0.03 + 0.46 * Math.pow(rng(), 1.8)
    const tier = Math.min(TAIL_TIERS.length - 1, Math.floor(rng() * TAIL_TIERS.length))
    const uEnd = Math.min(1, TAIL_TIERS[tier] + rng() * 0.025)
    // Sitting just proud of the lit surface keeps the line clear of the leaves.
    // The sag below only ever subtracts, so the base carries it as headroom.
    const lift = 1.004 + CURTAIN_SAG + rng() * 0.02

    let tail = new Vector3()
    let previous: Vector3 | null = null
    for (let i = 0; i < CURTAIN_SURFACE_BULBS; i++) {
      const t = i / (CURTAIN_SURFACE_BULBS - 1)
      // t^0.85 puts a few more bulbs out at the rim, where the surface area is.
      const u = uStart + (uEnd - uStart) * Math.pow(t, 0.85)
      const theta = theta0 + drift * (u - uStart)
      // Slack between pegs: a parabola that is zero at every CURTAIN_SPAN'th
      // bulb and deepest halfway between, which is a catenary to within a few
      // millimetres over spans this short.
      const span = (i % CURTAIN_SPAN) / CURTAIN_SPAN
      const slack = CURTAIN_SAG * 4 * span * (1 - span)
      const point = canopyPoint(u, theta, lift - slack, new Vector3())
      // Tiny per-bulb jitter so the lines are strings, not laser beams.
      point.x += (rng() - 0.5) * 0.25
      point.z += (rng() - 0.5) * 0.25
      write(
        point,
        KIND_CANOPY,
        1.25 + rng() * 0.55,
        rng() > 0.93 ? 1 : 0,
        grey(0.85 + rng() * 0.3),
      )
      if (previous) link(previous, point)
      previous = point
      if (i === CURTAIN_SURFACE_BULBS - 1) tail = point.clone()
    }

    // The free-hanging drip. Most run to within a couple of metres of the
    // ground; the rest stop short, which is what keeps the wall of light from
    // reading as a cylinder with a flat hem.
    const toGround = rng() < TAIL_TO_GROUND
    const endY = toGround ? TAIL_FLOOR + rng() * 2.0 : 3.2 + rng() * 5.0
    const drop = tail.y - endY
    if (drop > 0.8) {
      const bulbCount = Math.min(
        TAIL_MAX_BULBS,
        Math.max(3, Math.round(drop / TAIL_SPACING)),
      )
      for (let i = 1; i <= bulbCount; i++) {
        const t = i / bulbCount
        scratch.set(
          // Half the jitter the strand used on the dome: every centimetre
          // inward here eats into the clearance the leaves are fitted to.
          tail.x + (rng() - 0.5) * 0.24,
          tail.y - drop * t,
          tail.z + (rng() - 0.5) * 0.24,
        )
        write(
          scratch,
          KIND_TAIL,
          1.25 + rng() * 0.5,
          rng() > 0.9 ? 1 : 0,
          grey(0.9 + rng() * 0.2),
          // Swings freely at the bottom, pinned at the top.
          TAIL_SWAY * t * t,
        )
        if (previous) link(previous, scratch)
        previous = scratch.clone()
      }
    }
  }

  // --- Loose fill, so the curtains do not read as a wireframe ---------------
  for (let i = 0; i < CANOPY_FILL; i++) {
    const theta = rng() * Math.PI * 2
    // sqrt keeps the scatter even per unit of surface rather than per unit
    // of radius, which would crowd the trunk.
    const u = Math.sqrt(rng()) * 0.99
    canopyPoint(u, theta, 1.004 + rng() * 0.03, scratch)
    write(
      scratch,
      KIND_CANOPY,
      1.2 + rng() * 0.6,
      rng() > 0.93 ? 1 : 0,
      grey(0.85 + rng() * 0.3),
    )
  }

  // --- The knot at the fork -------------------------------------------------
  // Every string in the tree is gathered and tied off where the bole forks.
  // In the photographs that knot is the brightest point in the lower half and
  // the centre the limb runs appear to radiate from.
  for (let i = 0; i < FORK_KNOT; i++) {
    const a = rng() * Math.PI * 2
    const h = TRUNK_HEIGHT - 1.6 + rng() * 2.4
    // On the bark or just outside it — a bulb inside the bole is as invisible
    // as one inside the canopy, and the bole is no longer a smooth cylinder.
    const r = trunkRadius(Math.min(TRUNK_HEIGHT, h), a) * (1 + rng() * 0.22) + 0.1
    scratch.set(Math.cos(a) * r, h, Math.sin(a) * r)
    write(scratch, KIND_TRUNK, 2.1 + rng() * 0.9, rng() > 0.75 ? 1 : 0, grey(1.15 + rng() * 0.3))
  }

  // --- Trunk and limbs ------------------------------------------------------
  // Real strings, spiralled: TRUNK_STRINGS of them up the bole and
  // LIMB_STRINGS along every limb, each a continuous run of bulbs with wire
  // between them. The old version scattered 1,500 bulbs at random over a
  // straight-line approximation of the limbs, which looks the same at a
  // hundred metres and like confetti at two.
  //
  // Weighted towards the limbs: twenty-one lit runs leaving the fork is what
  // reads as a burst radiating outward from the centre of the tree.
  const spiral = new Vector3()
  const cursor = new Vector3()

  for (let s = 0; s < TRUNK_STRINGS; s++) {
    const phase = (s / TRUNK_STRINGS) * Math.PI * 2 + rng() * 0.5
    const steps = Math.round(TRUNK_HEIGHT / TRUNK_BULB_SPACING)
    let previousBulb: Vector3 | null = null
    for (let i = 0; i <= steps; i++) {
      const h = 0.35 + (i / steps) * (TRUNK_HEIGHT - 0.5)
      const angle = phase + (h / TRUNK_HEIGHT) * Math.PI * 2 * 1.6
      // On the bark, which now has ridges and buttresses in it, plus a hand's
      // width of clearance for the clip.
      const radius = trunkRadius(h, angle) + 0.13
      spiral.set(Math.cos(angle) * radius, h, Math.sin(angle) * radius)
      write(spiral, KIND_TRUNK, 1.6 + rng() * 0.7, rng() > 0.88 ? 1 : 0, grey(0.95 + rng() * 0.3))
      if (previousBulb) link(previousBulb, spiral)
      previousBulb = spiral.clone()
    }
  }

  for (const limb of LIMBS) {
    const samples = limb.points.length - 1
    if (samples < 2) continue
    const steps = Math.max(3, Math.round(limb.length / LIMB_BULB_SPACING))
    const turns = limb.length / 2.6
    for (let s = 0; s < LIMB_STRINGS; s++) {
      const phase = (s / LIMB_STRINGS) * Math.PI * 2 + rng() * 0.6
      let previousBulb: Vector3 | null = null
      for (let i = 0; i <= steps; i++) {
        const f = i / steps
        const at = f * samples
        const i0 = Math.min(samples, Math.floor(at))
        const i1 = Math.min(samples, i0 + 1)
        const frac = at - i0
        cursor.lerpVectors(limb.points[i0], limb.points[i1], frac)
        const radius =
          limb.radii[i0] + (limb.radii[i1] - limb.radii[i0]) * frac + 0.16
        const angle = phase + f * turns * Math.PI * 2
        const n1 = limb.n1[Math.min(limb.n1.length - 1, i0)]
        const n2 = limb.n2[Math.min(limb.n2.length - 1, i0)]
        const ca = Math.cos(angle) * radius
        const sa = Math.sin(angle) * radius
        spiral.set(
          cursor.x + n1.x * ca + n2.x * sa,
          cursor.y + n1.y * ca + n2.y * sa,
          cursor.z + n1.z * ca + n2.z * sa,
        )
        write(
          spiral,
          KIND_TRUNK,
          1.6 + rng() * 0.7,
          rng() > 0.88 ? 1 : 0,
          grey(0.95 + rng() * 0.3),
        )
        if (previousBulb) link(previousBulb, spiral)
        previousBulb = spiral.clone()
      }
    }
  }

  // --- The green tree-of-lights frame at the base ---------------------------
  // Three flat frames ringed around the trunk at MOTIF_RADIUS. They stand
  // clear of the bole (radius <= 2.5) and finish below the limbs, so nothing
  // can occlude them. Brighter tints than the trunk wrap because in the
  // photos this structure is the one thing that outshines the dome.
  const motifTint = () => grey(1.25 + rng() * 0.25)
  for (let f = 0; f < MOTIF_FRAMES; f++) {
    const azimuth = (f / MOTIF_FRAMES) * Math.PI * 2 + 0.4
    const cx = Math.cos(azimuth) * MOTIF_RADIUS
    const cz = Math.sin(azimuth) * MOTIF_RADIUS
    // Tangential axis of this frame, so it faces outwards.
    const tx = -Math.sin(azimuth)
    const tz = Math.cos(azimuth)
    const place = (sideways: number, height: number) =>
      scratch.set(cx + tx * sideways, height, cz + tz * sideways)

    // Stout stylised trunk: two uprights with rungs between them.
    const trunkTop = MOTIF_HEIGHT * 0.42
    for (let i = 0; i < 26; i++) {
      const h = 0.35 + (i / 25) * trunkTop
      for (const side of [-1, 1]) {
        write(place(side * 0.45, h), KIND_GREEN, 2.6 + rng() * 0.8, 0, motifTint())
      }
    }
    for (let i = 0; i < 7; i++) {
      const h = 0.8 + (i / 6) * (trunkTop - 0.8)
      for (let k = 0; k < 3; k++) {
        write(
          place(-0.45 + (k / 2) * 0.9, h),
          KIND_GREEN,
          2.3 + rng() * 0.6,
          0,
          motifTint(),
        )
      }
    }

    // Branch pairs arcing up and out. The reach follows a sine of height so
    // the tips trace the rounded crown the frame has in the photographs.
    const branchLevels = 6
    for (let b = 0; b < branchLevels; b++) {
      const hb = trunkTop * 0.55 + (b / (branchLevels - 1)) * (MOTIF_HEIGHT * 0.52)
      const shape = Math.sin(Math.PI * ((hb - 1.2) / (MOTIF_HEIGHT - 0.6)))
      const reach = MOTIF_HALF_WIDTH * Math.pow(Math.max(0.15, shape), 0.7)
      const rise = reach * 0.45
      for (const side of [-1, 1]) {
        for (let i = 0; i < 14; i++) {
          const t = (i + 1) / 14
          const bend = Math.sin((t * Math.PI) / 2)
          write(
            place(side * (0.45 + reach * bend), hb + rise * (1 - Math.cos(bend))),
            KIND_GREEN,
            2.4 + rng() * 0.7,
            rng() > 0.85 ? 1 : 0,
            motifTint(),
          )
        }
        // A little curl at each tip, the way the real frame is scrolled.
        const tipS = side * (0.45 + reach)
        const tipH = hb + rise
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 1.4
          write(
            place(tipS - side * 0.5 * (1 - Math.cos(a)), tipH + 0.5 * Math.sin(a)),
            KIND_GREEN,
            2.4 + rng() * 0.7,
            0,
            motifTint(),
          )
        }
      }
    }

    // Crown spray over the frame's top.
    for (let k = 0; k < 3; k++) {
      const lean = (k - 1) * 0.9
      for (let i = 0; i < 9; i++) {
        const t = i / 8
        write(
          place(lean * t, MOTIF_HEIGHT * 0.78 + t * (MOTIF_HEIGHT * 0.22)),
          KIND_GREEN,
          2.4 + rng() * 0.8,
          rng() > 0.8 ? 1 : 0,
          motifTint(),
        )
      }
    }
  }

  // --- 100+ dancing balls under the crown -----------------------------------
  const ballPalette = BALL_COLORS.map((hex) => new Color(hex))
  for (let i = 0; i < BALL_COUNT; i++) {
    const theta = rng() * Math.PI * 2
    const u = 0.2 + rng() * 0.75
    const anchor = canopyPoint(u, theta, 1.0, new Vector3())
    const drop = Math.min(1.5 + rng() * 3.5, Math.max(0, anchor.y - 3))
    scratch.set(anchor.x, anchor.y - drop, anchor.z)
    write(
      scratch,
      KIND_BALL,
      3.4 + rng() * 1.6,
      0,
      ballPalette[Math.floor(rng() * ballPalette.length)],
      0.35 + rng() * 0.5,
    )
  }

  return {
    positions: Float32Array.from(positions),
    tints: Float32Array.from(tints),
    seeds: Float32Array.from(seeds),
    sizes: Float32Array.from(sizes),
    kinds: Float32Array.from(kinds),
    sparkles: Float32Array.from(sparkles),
    bobs: Float32Array.from(bobs),
    canopyBulbs: Float32Array.from(canopyBulbs),
    wires: Float32Array.from(wires),
    counts,
    minY,
  }
}
