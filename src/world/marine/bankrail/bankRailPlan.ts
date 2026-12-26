/**
 * THE CANAL RAILING AND ITS FINGERPOSTS, in plan.
 *
 * The owner, standing on the plain bank of the canal: "put fence here, can't
 * enter to river, with arrow give to the bridge or jetty like directions in
 * both side, well intelligent". The bank there had nothing on it: no railing,
 * no wall, no tetrapods -- only the invisible shore line navigation lays on
 * the water's edge, which stops a body but tells it nothing.
 *
 * WHERE THE RAILING GOES IS FOUND, NOT TYPED. Every water ring the scene
 * draws (`composition.CHANNEL`, `composition.OPEN_WATER`) is walked in
 * 0.5 m steps. Each step looks at the land just behind the water's edge and
 * asks, in order:
 *
 *   - is there land here at all, inside one of the two fenced lands?
 *     (water on both sides is a seam, outside the fence nobody stands)
 *   - is it a CROSSING or BOARDING point -- the Rainbow Bridge's corridor and
 *     its bridgehead aprons, the Thoppumpady Bridge and its landings, the boat
 *     landing at F7, the luxury jetty, the Water Metro terminal, the beach's
 *     swim zone? Then it stays open, and it becomes a destination the signs
 *     can point to.
 *   - does it face the SEA (`OPEN_WATER`)? Then it is already closed: the
 *     promenade's sea-wall railing or the tetrapod breakwater, which by its
 *     own brief lines every sea-facing edge of the land
 *     (`breakwater/breakwaterPlan.ts`). `tests/unit/bankRail.test.ts` checks
 *     that against the real tetrapods and the real promenade kerb, rather
 *     than trusting the brief.
 *   - otherwise it gets the railing. Today that is the canal: both banks, the
 *     Pappanji's bay, from each land's boundary fence to the bridges.
 *
 * So when the landing, a bridge or the canal moves, the railing opens and
 * closes where the things now are and the signs' distances follow.
 *
 * THE SIGNS. A fingerpost at each end of every railing run and every
 * ~45 m along it, a stride in from the rail, with one arm pointing each way
 * along the bank. Each arm names the nearest crossing or boarding point that
 * way and the WALKING distance to it: along the bank (round the bay, not
 * across it) to the end of the railing, then to the point you actually step
 * on -- the bridge's forecourt gate, the ramp foot, the landing's platform
 * mouth -- and on along the promenade for the piers beyond the Rainbow
 * Bridge. Where the nearest thing is not a bridge, the arm's second line
 * names the nearest bridge as well, because a bank of water is what the
 * reader is trying to get across.
 *
 * Pure data and arithmetic: no three.js objects, no React. `bankRailGeometry`
 * draws it, `navigation/festivalSolids` makes it solid. The bridge's contract
 * comes in as a parameter (`BridgeDeckContract`), for the same module-cycle
 * reason `marine/overlook` gives.
 *
 * FRAME: world metres, +x east, +z south (north is -z), y = 0 the land.
 */

import { CHANNEL, JETTY, OPEN_WATER, WALKWAY } from '../composition'
import { onLand } from '../../city/extent'
import { FENCE_LANDS, FENCE_REACH, fenceSolids, type FenceLandId } from '../../fence/plan'
import { overlookSite, type BridgeDeckContract } from '../overlook/site'
import {
  AXIS_X as THOPPUMPADY_X,
  OUTER_HALF_WIDTH as THOPPUMPADY_HALF,
  THOPPUMPADY_NAME,
  THOPPUMPADY_PINS,
  inThoppumpadyFootprint,
} from '../../bridges/thoppumpady/thoppumpadySite'
import {
  LANDING_BOX,
  LANDING_RAILS,
  LANDING_SIGN,
  LANDING_SITE,
  PLATFORM_X0,
  PLATFORM_X1,
  PLATFORM_Z0,
} from '../trips/landingSite'
import { inJettyFootprint } from '../jetty/jettySite'
import { WATER_METRO_ROOT, inWaterMetroFootprint } from '../watermetro/waterMetroSite'
import { inBeachFootprint } from '../../beach/plan'
// Type only: erased at build, so no runtime import and no module cycle.
import type { Solid } from '../../navigation/festivalSolids'

export type Vec2 = readonly [number, number]

/* -------------------------------------------------------------- tuning --- */

/** The railing's line stands this far in from the water's edge, metres. */
export const RAIL_SETBACK = 0.45
/** Shoreline sampling step, metres. */
const STEP = 0.5
/** Furthest apart two railing posts stand, metres. */
export const POST_PITCH = 2.0
/** A railing run shorter than this is not built (a sliver of bank), metres. */
const MIN_RUN = 0.6
/** How close a railing end comes to the structure that opens the bank, metres. */
const OPENING_PAD = 0.3
/** Runs simplified to within this of the sampled line, metres. */
const SIMPLIFY = 0.04

/** Railing dimensions, shared by the drawing and the collision. Metres. */
export const RAIL_DIMENSIONS = {
  height: 1.05,
  postWidth: 0.07,
  topRail: { y: 1.02, h: 0.06, d: 0.07 },
  midRail: { y: 0.56, h: 0.035, d: 0.035 },
  kickRail: { y: 0.12, h: 0.035, d: 0.035 },
  /** Thin balusters between the posts, centre to centre. */
  balusterPitch: 0.5,
  balusterWidth: 0.022,
  /** Half thickness of the solid a body meets. */
  collisionRadius: 0.07,
} as const

/** Fingerposts: no further apart than this along a run, metres. */
const SIGN_SPACING = 45
/** A run's end sign stands this far in from the run's end, metres. */
const SIGN_END_INSET = 3.5
/** A run shorter than this gets no signpost (the bank either side has one). */
const SIGN_MIN_RUN = 12
/** Two signs on one bank closer than this: the later one is dropped. */
const SIGN_MIN_GAP = 14
/** The post stands this far behind the railing, inland, metres. */
export const SIGN_BEHIND_RAIL = 1.1

/** Fingerpost dimensions. Metres. */
export const SIGN_DIMENSIONS = {
  postHeight: 2.75,
  postWidth: 0.11,
  /** Arm board: length along its direction, height, thickness. */
  armLength: 1.9,
  armHeight: 0.48,
  armThickness: 0.05,
  /** The pointed tip beyond the board, metres. */
  tipLength: 0.26,
  /** Arm centre heights: the first (back) arm above the second. */
  armY: [2.2, 1.66] as readonly number[],
  /** Gap between the post and the arm's inner end. */
  armGap: 0.04,
  collisionRadius: 0.11,
} as const

/* ---------------------------------------------------------- the water --- */

/**
 * A ring flattened to [x0, z0, x1, z1, ...] with its bounding box, so the
 * even-odd test below is one monomorphic loop over doubles. It runs a few
 * tens of thousands of times while the plan is built.
 */
type FlatRing = { readonly xz: Float64Array; minX: number; maxX: number; minZ: number; maxZ: number }

function flatten(ring: readonly (readonly [number, number])[]): FlatRing {
  const xz = new Float64Array(ring.length * 2)
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  ring.forEach((p, i) => {
    xz[i * 2] = p[0]
    xz[i * 2 + 1] = p[1]
    minX = Math.min(minX, p[0])
    maxX = Math.max(maxX, p[0])
    minZ = Math.min(minZ, p[1])
    maxZ = Math.max(maxZ, p[1])
  })
  return { xz, minX, maxX, minZ, maxZ }
}

function inRing(ring: FlatRing, x: number, z: number): boolean {
  if (x < ring.minX || x > ring.maxX || z < ring.minZ || z > ring.maxZ) return false
  const xz = ring.xz
  const n = xz.length
  let hit = false
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const zi = xz[i + 1]
    const zj = xz[j + 1]
    if (zi > z !== zj > z && x < ((xz[j] - xz[i]) * (z - zi)) / (zj - zi) + xz[i]) hit = !hit
  }
  return hit
}

/**
 * Which land's boundary fence encloses this point -- `fence/plan.fencedLandAt`,
 * with a bounding-box reject in front, since it runs once per bank sample.
 */
const ENCLOSURES = FENCE_LANDS.map((land) => ({ id: land.id, ring: flatten(land.enclosure) }))
function landAt(x: number, z: number): FenceLandId | null {
  for (const e of ENCLOSURES) if (inRing(e.ring, x, z)) return e.id
  return null
}

const CHANNEL_RING = flatten(CHANNEL)
const SEA_RING = flatten(OPEN_WATER)
const inChannel = (x: number, z: number) => inRing(CHANNEL_RING, x, z)
const inSea = (x: number, z: number) => inRing(SEA_RING, x, z)
const wet = (x: number, z: number) => inChannel(x, z) || inSea(x, z)

/**
 * The railing stops this far short of the boundary fence where the fence
 * comes down to the water, metres: a body (0.7 m across) cannot get through
 * what is left, and no pocket is left narrower than a body to snag in either
 * (`tests/unit/fence.test.ts` holds the fence clear of every solid by that).
 */
const BOUNDARY_FENCE_CLEAR = 0.75

let boundaryFence: Solid[] | null = null

/** The boundary fence's ends, where it comes down to the water. */
const FENCE_ENDS: Vec2[] = FENCE_LANDS.flatMap((land) => [
  [land.posts[0].x, land.posts[0].z] as Vec2,
  [land.posts[land.posts.length - 1].x, land.posts[land.posts.length - 1].z] as Vec2,
  ...land.endReach,
])

/**
 * Distance to the nearest bay of the wooden boundary fence, metres. Only the
 * fence's ends ever come near the water, so anywhere further than 6 m from
 * every end answers "far" without measuring.
 */
function nearBoundaryFence(x: number, z: number): number {
  if (!FENCE_ENDS.some((p) => Math.abs(p[0] - x) < 6 && Math.abs(p[1] - z) < 6)) return Infinity
  boundaryFence ??= fenceSolids()
  let best = Infinity
  for (const s of boundaryFence) {
    if (s.kind === 'capsule') {
      const dx = s.bx - s.ax
      const dz = s.bz - s.az
      const len2 = dx * dx + dz * dz || 1e-12
      const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2))
      best = Math.min(best, Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) - s.r)
    } else if (s.kind === 'circle') {
      best = Math.min(best, Math.hypot(x - s.x, z - s.z) - s.r)
    }
  }
  return best
}

/* --------------------------------------------------------- what opens --- */

export type DestinationKind = 'bridge' | 'boat'

/** Things that open the bank, and that a sign can point to. */
export type OpeningId =
  | 'rainbow'
  | 'thoppumpady'
  | 'landing'
  | 'jetty'
  | 'watermetro'
  | 'beach'

/** What a stretch of bank is, after classification. */
/**
 * `closed`: already barred by something else -- the sea wall or tetrapods on
 * a sea-facing edge, a parapet's sliver, or the boundary fence's own end.
 */
type BankClass = OpeningId | 'closed' | 'rail'

const NAMES: Record<OpeningId, string> = {
  rainbow: 'Rainbow Bridge',
  thoppumpady: THOPPUMPADY_NAME,
  landing: LANDING_SIGN.title,
  jetty: 'Luxury jetty',
  watermetro: 'Water Metro',
  beach: 'Beach',
}

const KINDS: Record<OpeningId, DestinationKind> = {
  rainbow: 'bridge',
  thoppumpady: 'bridge',
  landing: 'boat',
  jetty: 'boat',
  watermetro: 'boat',
  beach: 'boat',
}

/**
 * The landing is open to the bank its whole length (the ghat runs straight
 * down off the quay wall from its west end to the platform, 2026-12-25) and
 * its own bank rail closes the quay on east of the platform, so the railing
 * gives way from the landing's west end to the end of that rail. Read from
 * `LANDING_BOX` and from `LANDING_RAILS`: whichever of them lie on the land
 * side of the quay wall.
 */
function landingBankSpan(): { x0: number; x1: number } {
  let x0: number = Math.min(PLATFORM_X0, LANDING_BOX.minX)
  let x1: number = PLATFORM_X1
  for (const [ax, az, bx, bz] of LANDING_RAILS) {
    if (az > LANDING_SITE.bankZ + 0.01 || bz > LANDING_SITE.bankZ + 0.01) continue
    x0 = Math.min(x0, ax, bx)
    x1 = Math.max(x1, ax, bx)
  }
  return { x0, x1 }
}

type Classifier = (x: number, z: number) => OpeningId | null

function openingClassifier(nav: BridgeDeckContract): Classifier {
  const site = overlookSite(nav)
  const landing = landingBankSpan()
  const p = OPENING_PAD
  const reach = nav.halfLength + nav.approachLength
  return (x, z) => {
    // The Rainbow Bridge: its corridor and the four bridgehead aprons, whose
    // own parapets stand at the water.
    if (Math.abs(x - nav.x) <= nav.halfWidth + p + 1.2 && Math.abs(z - nav.z) <= reach + p) return 'rainbow'
    for (const r of [...site.aprons, ...site.bays]) {
      if (x >= r.x0 - p && x <= r.x1 + p && z >= r.z0 - p && z <= r.z1 + p) return 'rainbow'
    }
    // Foot to foot, parapet to parapet: the railing comes up to the parapet
    // and the bridge's own shore returns close the water's edge between.
    if (inThoppumpadyFootprint(x, z, p)) return 'thoppumpady'
    if (x >= landing.x0 - p && x <= landing.x1 + p && Math.abs(z - LANDING_SITE.bankZ) < 2.5) return 'landing'
    if (inJettyFootprint(x, z, 1)) return 'jetty'
    if (inWaterMetroFootprint(x, z, 1)) return 'watermetro'
    if (inBeachFootprint(x, z, 1)) return 'beach'
    return null
  }
}

/**
 * Where each destination is actually stepped onto, world (x, z): the gate in
 * the Rainbow Bridge's approach parapet onto its forecourt, the Thoppumpady
 * ramp foot, the landing platform's land-side mouth. Per bank, because a
 * bridge has a foot on each.
 */
function boardingPoint(id: OpeningId, land: FenceLandId, nav: BridgeDeckContract): Vec2 {
  const south = land === 'treeSide'
  switch (id) {
    case 'rainbow': {
      const along = nav.halfLength + (nav.gate.near + nav.gate.far) / 2
      return [nav.x, south ? nav.z + along : nav.z - along]
    }
    case 'thoppumpady':
      return south ? THOPPUMPADY_PINS.south : THOPPUMPADY_PINS.north
    case 'landing':
      return [(PLATFORM_X0 + PLATFORM_X1) / 2, PLATFORM_Z0]
    case 'jetty':
      return JETTY[0]
    case 'watermetro':
      return WATER_METRO_ROOT
    case 'beach':
      return [0, 0]
  }
}

/* ---------------------------------------------------------- polylines --- */

function cumulative(line: readonly Vec2[]): number[] {
  const s = [0]
  for (let i = 1; i < line.length; i += 1) {
    s.push(s[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
  }
  return s
}

/** The point at arc length `at` along `line` (cumulative lengths `s`). */
function pointAt(line: readonly Vec2[], s: readonly number[], at: number): Vec2 {
  if (at <= 0) return line[0]
  const last = s.length - 1
  if (at >= s[last]) return line[last]
  let lo = 0
  let hi = last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (s[mid] <= at) lo = mid
    else hi = mid
  }
  const t = (at - s[lo]) / (s[hi] - s[lo] || 1)
  return [line[lo][0] + (line[hi][0] - line[lo][0]) * t, line[lo][1] + (line[hi][1] - line[lo][1]) * t]
}

/** Unit tangent at arc length `at`, averaged over +-1 m so a corner reads smoothly. */
function tangentAt(line: readonly Vec2[], s: readonly number[], at: number): Vec2 {
  const a = pointAt(line, s, at - 1)
  const b = pointAt(line, s, at + 1)
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
}

/** Ramer-Douglas-Peucker: the fewest points within `tol` of `line`. Ends kept. */
function simplify(line: readonly Vec2[], tol: number): Vec2[] {
  if (line.length < 3) return [...line]
  const keep = new Uint8Array(line.length)
  keep[0] = 1
  keep[line.length - 1] = 1
  const stack: [number, number][] = [[0, line.length - 1]]
  while (stack.length > 0) {
    const [i0, i1] = stack.pop() as [number, number]
    const [ax, az] = line[i0]
    const [bx, bz] = line[i1]
    const dx = bx - ax
    const dz = bz - az
    const len2 = dx * dx + dz * dz || 1
    let worst = -1
    let at = -1
    for (let i = i0 + 1; i < i1; i += 1) {
      const t = Math.max(0, Math.min(1, ((line[i][0] - ax) * dx + (line[i][1] - az) * dz) / len2))
      const d = Math.hypot(line[i][0] - ax - dx * t, line[i][1] - az - dz * t)
      if (d > worst) {
        worst = d
        at = i
      }
    }
    if (worst > tol && at > 0) {
      keep[at] = 1
      stack.push([i0, at], [at, i1])
    }
  }
  return line.filter((_, i) => keep[i] === 1)
}

/**
 * Walking distance between two points that both stand on the promenade, along
 * its centreline (`composition.WALKWAY`) plus the step across to each end.
 */
function promenadeDistance(a: Vec2, b: Vec2): number {
  const s = cumulative(WALKWAY as readonly Vec2[])
  const project = (p: Vec2): { at: number; off: number } => {
    let best = { at: 0, off: Infinity }
    for (let i = 0; i + 1 < WALKWAY.length; i += 1) {
      const [ax, az] = WALKWAY[i]
      const [bx, bz] = WALKWAY[i + 1]
      const dx = bx - ax
      const dz = bz - az
      const len2 = dx * dx + dz * dz || 1
      const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / len2))
      const off = Math.hypot(p[0] - ax - dx * t, p[1] - az - dz * t)
      if (off < best.off) best = { at: s[i] + t * Math.sqrt(len2), off }
    }
    return best
  }
  const pa = project(a)
  const pb = project(b)
  return Math.abs(pa.at - pb.at) + pa.off + pb.off
}

/* --------------------------------------------------------------- plan --- */

/** One stretch of the bank, in the bank's own arc length. */
export type BankOpening = {
  readonly id: OpeningId
  readonly name: string
  readonly kind: DestinationKind
  /** Arc-length interval along the bank line the opening covers. */
  readonly s0: number
  readonly s1: number
  /** Where the destination is actually stepped onto. */
  readonly target: Vec2
}

/** A continuous railing run: posts in order, every bay closed. */
export type RailRun = {
  readonly bank: number
  /** Arc-length interval along the bank line. */
  readonly s0: number
  readonly s1: number
  /** Post positions, in order. */
  readonly posts: readonly Vec2[]
  /** Unit direction from the railing towards the water at each post. */
  readonly waterward: readonly Vec2[]
  readonly length: number
}

/** One bank: a continuous stretch of reachable shore, ordered west to east. */
export type Bank = {
  readonly land: FenceLandId
  /** The railing's line, sampled, west to east. Openings included. */
  readonly line: readonly Vec2[]
  /** Cumulative arc length at each `line` point. */
  readonly s: readonly number[]
  /** Unit direction inland (away from the water) at each `line` point. */
  readonly inland: readonly Vec2[]
  readonly openings: readonly BankOpening[]
}

/** Somewhere an arm points, with the walk to it. */
export type SignDestination = {
  readonly id: OpeningId
  readonly name: string
  readonly kind: DestinationKind
  /** Walking metres from the signpost. */
  readonly distance: number
}

export type SignArm = {
  /** Unit direction the arm points, world (x, z). Along the bank. */
  readonly dir: Vec2
  /** The nearest crossing or boarding point that way. */
  readonly primary: SignDestination
  /** The nearest bridge that way when `primary` is not one; else the next pier. */
  readonly secondary: SignDestination | null
}

export type Signpost = {
  readonly id: string
  readonly bank: number
  /** Arc length along its bank where it stands. */
  readonly s: number
  readonly x: number
  readonly z: number
  /** Unit direction inland: the face that reads first looks this way. */
  readonly inland: Vec2
  /** Up to two arms; the first is drawn higher. */
  readonly arms: readonly SignArm[]
}

export type BankRailPlan = {
  readonly banks: readonly Bank[]
  readonly runs: readonly RailRun[]
  readonly signs: readonly Signpost[]
  /** Total railing, metres. */
  readonly length: number
}

type Sample = {
  /** On the water's edge. */
  edge: Vec2
  /** On the railing line, `RAIL_SETBACK` inland. */
  at: Vec2
  inland: Vec2
  cls: BankClass | null
  land: FenceLandId | null
}

function sampleRing(ring: readonly (readonly [number, number])[], classify: Classifier): Sample[] {
  const out: Sample[] = []
  const n = ring.length
  for (let i = 0; i < n; i += 1) {
    const a = ring[i]
    const b = ring[(i + 1) % n]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 1e-6) continue
    const ux = (b[0] - a[0]) / len
    const uz = (b[1] - a[1]) / len
    const steps = Math.max(1, Math.round(len / STEP))
    for (let k = 0; k < steps; k += 1) {
      const t = (k + 0.5) / steps
      const ex = a[0] + (b[0] - a[0]) * t
      const ez = a[1] + (b[1] - a[1]) * t
      const sample: Sample = { edge: [ex, ez], at: [ex, ez], inland: [0, 0], cls: null, land: null }
      out.push(sample)
      // Cheap reject: nowhere near either fenced land.
      if (
        ex < FENCE_REACH.minX - 2 ||
        ex > FENCE_REACH.maxX + 2 ||
        ez < FENCE_REACH.minZ - 2 ||
        ez > FENCE_REACH.maxZ + 2
      ) {
        continue
      }
      // Which side is dry? Water on both sides is a seam between two rings.
      const lx = -uz
      const lz = ux
      const wetL = wet(ex + lx * 0.2, ez + lz * 0.2)
      const wetR = wet(ex - lx * 0.2, ez - lz * 0.2)
      if (wetL === wetR) continue
      const sx = wetL ? -1 : 1
      const nx = lx * sx
      const nz = lz * sx
      const px = ex + nx * RAIL_SETBACK
      const pz = ez + nz * RAIL_SETBACK
      if (wet(px, pz) || !onLand(px, pz)) continue
      const land = landAt(px, pz)
      if (land === null) continue
      sample.at = [px, pz]
      sample.inland = [nx, nz]
      sample.land = land
      // The water this edge faces.
      const wx = ex - nx * 0.2
      const wz = ez - nz * 0.2
      const opening = classify(px, pz)
      sample.cls =
        opening ??
        (!inChannel(wx, wz) || nearBoundaryFence(px, pz) < BOUNDARY_FENCE_CLEAR ? 'closed' : 'rail')
    }
  }
  return out
}

/** Contiguous runs of `pred` over `items`, as [start, end) index pairs. */
function runsOf<T>(items: readonly T[], pred: (item: T) => boolean): [number, number][] {
  const out: [number, number][] = []
  let from = -1
  for (let i = 0; i <= items.length; i += 1) {
    const on = i < items.length && pred(items[i])
    if (on && from < 0) from = i
    if (!on && from >= 0) {
      out.push([from, i])
      from = -1
    }
  }
  return out
}

/**
 * The plan. Pure function of the composition and the bridge contract; built
 * once per contract and cached.
 */
export function planBankRail(nav: BridgeDeckContract): BankRailPlan {
  if (cache !== null && cache.nav === nav) return cache.plan
  const plan = build(nav)
  cache = { nav, plan }
  return plan
}

let cache: { nav: BridgeDeckContract; plan: BankRailPlan } | null = null

function build(nav: BridgeDeckContract): BankRailPlan {
  const classify = openingClassifier(nav)
  const banks: Bank[] = []
  const bankClasses: (BankClass | null)[][] = []

  for (const ring of [CHANNEL, OPEN_WATER]) {
    const samples = sampleRing(ring, classify)
    // Rotate so the ring starts on a sample with no bank: then every bank is
    // one contiguous run and none wraps round the array's end.
    const startAt = samples.findIndex((p) => p.cls === null)
    if (startAt < 0) continue
    const rotated = [...samples.slice(startAt), ...samples.slice(0, startAt)]
    for (const [i0, i1] of runsOf(rotated, (p) => p.cls !== null)) {
      let stretch = rotated.slice(i0, i1)
      // A bank with nothing but sea-facing edge needs nothing from us.
      if (!stretch.some((p) => p.cls !== 'closed')) continue
      // Split where the land changes (it cannot without water between, but
      // say so rather than assume it).
      const land = stretch[0].land as FenceLandId
      if (stretch.some((p) => p.land !== land)) {
        throw new Error('bankRail: one stretch of bank crosses from one land into the other')
      }
      // West to east.
      if (stretch[0].at[0] > stretch[stretch.length - 1].at[0]) stretch = [...stretch].reverse()
      const line = stretch.map((p) => p.at)
      const s = cumulative(line)
      const inland = stretch.map((p) => p.inland)
      const classes = stretch.map((p) => p.cls)
      // Slivers of rail between two closed stretches are not worth a run:
      // reclassify them as sea-closed (they are inside a parapet's or a
      // structure's reach).
      for (const [r0, r1] of runsOf(classes, (c) => c === 'rail')) {
        if (s[r1 - 1] - s[r0] < MIN_RUN) for (let k = r0; k < r1; k += 1) classes[k] = 'closed'
      }
      const openings: BankOpening[] = []
      for (const id of Object.keys(NAMES) as OpeningId[]) {
        for (const [o0, o1] of runsOf(classes, (c) => c === id)) {
          if (id === 'beach') continue
          openings.push({
            id,
            name: NAMES[id],
            kind: KINDS[id],
            s0: s[o0],
            s1: s[o1 - 1],
            target: boardingPoint(id, land, nav),
          })
        }
      }
      openings.sort((a, b) => a.s0 - b.s0)
      banks.push({ land, line, s, inland, openings })
      bankClasses.push(classes)
    }
  }

  /* --- the railing runs --- */
  const runs: RailRun[] = []
  banks.forEach((bank, b) => {
    const classes = bankClasses[b]
    for (const [r0, r1] of runsOf(classes, (c) => c === 'rail')) {
      // From the first railed sample to the last. Not reached on to the class
      // boundary: a run's end then stays the opening's pad clear of the
      // structure beside it (and the boundary fence's clearance clear of the
      // fence), at the cost of up to one step of bank, which the structure's
      // own rail or shore return closes.
      const pts: Vec2[] = []
      for (let k = r0; k < r1; k += 1) pts.push(bank.line[k])
      if (pts.length < 2) continue
      const kept = simplify(pts, SIMPLIFY)
      const posts: Vec2[] = []
      for (let i = 0; i + 1 < kept.length; i += 1) {
        const a = kept[i]
        const c = kept[i + 1]
        const len = Math.hypot(c[0] - a[0], c[1] - a[1])
        const bays = Math.max(1, Math.ceil(len / POST_PITCH))
        for (let k = 0; k < bays; k += 1) {
          const t = k / bays
          posts.push([a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t])
        }
      }
      posts.push(kept[kept.length - 1])
      const runLine = cumulative(posts)
      const waterward = posts.map((p): Vec2 => {
        // Nearest bank sample's inland normal, reversed.
        let best = r0
        let bd = Infinity
        for (let k = r0; k < r1; k += 1) {
          const d = (bank.line[k][0] - p[0]) ** 2 + (bank.line[k][1] - p[1]) ** 2
          if (d < bd) {
            bd = d
            best = k
          }
        }
        return [-bank.inland[best][0], -bank.inland[best][1]]
      })
      runs.push({
        bank: b,
        s0: bank.s[r0],
        s1: bank.s[r1 - 1],
        posts,
        waterward,
        length: runLine[runLine.length - 1],
      })
    }
  })

  /* --- the fingerposts --- */
  const signs: Signpost[] = []
  banks.forEach((bank, b) => {
    const at: number[] = []
    for (const run of runs) {
      if (run.bank !== b) continue
      const len = run.s1 - run.s0
      if (len < SIGN_MIN_RUN) continue
      const a = run.s0 + SIGN_END_INSET
      const z = run.s1 - SIGN_END_INSET
      const parts = Math.max(1, Math.ceil((z - a) / SIGN_SPACING))
      for (let k = 0; k <= parts; k += 1) at.push(a + ((z - a) * k) / parts)
    }
    at.sort((p, q) => p - q)
    const kept: number[] = []
    for (const s of at) if (kept.length === 0 || s - kept[kept.length - 1] >= SIGN_MIN_GAP) kept.push(s)
    for (const s of kept) {
      const arms = armsAt(bank, s)
      if (arms.length === 0) continue
      const p = pointAt(bank.line, bank.s, s)
      const n = inlandAt(bank, s)
      signs.push({
        id: `bank${b}-${Math.round(s)}`,
        bank: b,
        s,
        x: p[0] + n[0] * SIGN_BEHIND_RAIL,
        z: p[1] + n[1] * SIGN_BEHIND_RAIL,
        inland: n,
        arms,
      })
    }
  })

  const length = runs.reduce((sum, r) => sum + r.length, 0)
  return { banks, runs, signs, length }
}

/** Inland normal at arc length `s`, from the nearest sample. */
function inlandAt(bank: Bank, s: number): Vec2 {
  let lo = 0
  let hi = bank.s.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (bank.s[mid] <= s) lo = mid
    else hi = mid
  }
  return bank.inland[lo]
}

/**
 * Walking metres from arc length `s` on `bank` to `opening`'s boarding point:
 * along the bank to the near end of the opening, then straight to the point.
 */
export function walkTo(bank: Bank, s: number, opening: BankOpening): number {
  const entry = s <= opening.s0 ? opening.s0 : s >= opening.s1 ? opening.s1 : s
  const p = pointAt(bank.line, bank.s, entry)
  return Math.abs(s - entry) + Math.hypot(opening.target[0] - p[0], opening.target[1] - p[1])
}

/**
 * The piers reached past an opening: the Rainbow Bridge's Tree Side foot
 * lands on the promenade, which runs on to the luxury jetty and the Water
 * Metro terminal.
 */
function onwardFrom(bank: Bank, opening: BankOpening): { id: OpeningId; extra: number }[] {
  if (opening.id !== 'rainbow' || bank.land !== 'treeSide') return []
  const foot = opening.target
  return [
    { id: 'jetty', extra: promenadeDistance(foot, JETTY[0]) },
    { id: 'watermetro', extra: promenadeDistance(foot, WATER_METRO_ROOT) },
  ]
}

function armsAt(bank: Bank, s: number): SignArm[] {
  const arms: SignArm[] = []
  for (const way of [-1, 1] as const) {
    const found: SignDestination[] = []
    for (const opening of bank.openings) {
      const ahead = way < 0 ? opening.s1 < s : opening.s0 > s
      if (!ahead) continue
      const d = walkTo(bank, s, opening)
      found.push({ id: opening.id, name: opening.name, kind: opening.kind, distance: d })
      for (const next of onwardFrom(bank, opening)) {
        found.push({ id: next.id, name: NAMES[next.id], kind: KINDS[next.id], distance: d + next.extra })
      }
    }
    if (found.length === 0) continue
    found.sort((p, q) => p.distance - q.distance)
    const primary = found[0]
    const secondary =
      primary.kind !== 'bridge'
        ? (found.find((f) => f.kind === 'bridge') ?? null)
        : (found.find((f) => f.kind === 'boat') ?? null)
    const t = tangentAt(bank.line, bank.s, s)
    arms.push({ dir: [t[0] * way, t[1] * way], primary, secondary })
  }
  return arms
}

/** A signboard's distance, rounded the way a painted board would be. */
export function formatDistance(metres: number): string {
  const rounded = metres < 100 ? Math.max(5, Math.round(metres / 5) * 5) : Math.round(metres / 10) * 10
  return `${rounded} m`
}

/* -------------------------------------------------------------- solids --- */

/**
 * What a body meets: one capsule per bay of railing, a disc per fingerpost.
 * Tagged 'railing' / 'lamp' like the promenade's. World metres.
 */
export function bankRailSolids(nav: BridgeDeckContract): Solid[] {
  const plan = planBankRail(nav)
  const out: Solid[] = []
  const r = RAIL_DIMENSIONS.collisionRadius
  for (const run of plan.runs) {
    for (let i = 0; i + 1 < run.posts.length; i += 1) {
      const a = run.posts[i]
      const b = run.posts[i + 1]
      out.push({ kind: 'capsule', tag: 'railing', ax: a[0], az: a[1], bx: b[0], bz: b[1], r })
    }
  }
  for (const sign of plan.signs) {
    out.push({ kind: 'circle', tag: 'lamp', x: sign.x, z: sign.z, r: SIGN_DIMENSIONS.collisionRadius })
  }
  return out
}

/** Draw calls: the merged iron (railing, posts, arm boards), the painted faces. */
export const BANK_RAIL_DRAW_CALLS = 2

/** Exposed for tests: the Thoppumpady parapet line the railing stops at. */
export const THOPPUMPADY_OUTER = { x: THOPPUMPADY_X, half: THOPPUMPADY_HALF } as const
