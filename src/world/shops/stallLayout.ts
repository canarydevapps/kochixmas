/**
 * WHERE THE STALLS STAND, and where the people at them stand.
 *
 * Pure arithmetic: no three.js objects, no DOM, no React. That is deliberate —
 * every claim this module makes (nothing intersects, nothing is below the
 * ground, a vendor's hands reach the pan they are stirring) is checked
 * numerically in Node against THIS file, not against a screenshot.
 *
 * THE CHANGE THAT MATTERS AT 1.7 m. The old ring put eleven stalls round the
 * tree at 19 m on a 284-degree arc: 8.6 m of empty ground between neighbours.
 * From the air that reads as a ring of stalls. From standing height it reads as
 * eleven lonely huts, because you can only ever see one at a time and there is
 * nothing between them. A real festival bazaar is shoulder to shoulder — the
 * tarpaulins touch — with deliberate GAPS you walk through.
 *
 * So the stalls are now packed into RUNS at a 3.2 m pitch (2.6 m stall plus a
 * 0.6 m pole gap, so the 3.1 m tarpaulin sheets just miss each other), with
 * three wide aisles left in the ring, plus one double-sided LANE you can walk
 * down with stalls on both hands and a van parked at the far end.
 */

import { GROUND_EDGE, GROUND_EDGES, isBlocked, isOnParadeGround, type Vec2 } from '../stage/audienceZones'
import { createRng } from '../layout'
import { FRONTAGE_YAW, maidanStallRuns } from '../veli/maidan/site'
import { RAIN_TREE_AT } from '../veli/park/outline'

export type StallKind =
  | 'tea'
  | 'snacks'
  | 'icecream'
  | 'balloons'
  | 'toys'
  | 'santa-caps'
  | 'cottoncandy'
  | 'corn'
  /** Ice cream too: soft serve and sundaes. */
  | 'softy'
  /** Ice cream too: kulfi on a stick and falooda. */
  | 'kulfi'

/** The trades that scoop ice cream (freezer chest, cart, the cool glow). */
export function isIceCream(kind: StallKind): boolean {
  return kind === 'icecream' || kind === 'softy' || kind === 'kulfi'
}

/** What the vendor is doing with their hands. One per trade. */
export type VendorCraft =
  /** Chaya: pulling the tea between two glasses, a metre apart. */
  | 'pour'
  /** Pazham pori: a ladle circling in a kadai of hot oil. */
  | 'fry'
  /** Corn: rolling a cob over the coals with both hands. */
  | 'turn'
  /** Ice cream: digging a scoop out of the freezer. */
  | 'scoop'
  /** Cotton candy: a stick turning in the drum. */
  | 'spin'
  /** Everyone else: wrapping something in paper and handing it over. */
  | 'wrap'

export type StallSite = {
  kind: StallKind
  craft: VendorCraft
  position: Vec2
  /** Y rotation; the counter faces this way. */
  yaw: number
  /** Which ring this stall belongs to, for callers that want to filter. */
  ring: string
  /**
   * An ice cream van instead of a tarpaulin stall. A van is 4.6 m long and
   * cannot go in a packed run, so only a standalone pitch ever gets one.
   */
  van: boolean
  /**
   * Which side of this stall has open ground beside it, for a push cart:
   * -1 left, +1 right along the counter, 0 for neither. Set only at the end of
   * a run, because a cart parked beside a stall mid-run stands in its
   * neighbour's frame — which is exactly the bug packing the runs introduced.
   */
  cartSide: -1 | 0 | 1
  /** First/last in its run, so the festoon can be strung between neighbours. */
  runId: number
  runIndex: number
  runLength: number
}

export const STALL_WIDTH = 2.6
export const STALL_DEPTH = 1.8
/** Pole height at the eaves. */
export const STALL_HEIGHT = 2.5
/** Tarpaulin ridge. */
export const TARP_APEX = 3.1
/**
 * Centre-to-centre along a run. 2.6 m of stall leaves a 0.6 m gap between
 * frames, and the 3.1 m tarpaulin sheets clear each other by 0.1 m — which is
 * what a row of real pitches looks like, and is checked in Node.
 */
export const RUN_PITCH = 3.2

/**
 * How far the corner poles are driven into the sand. The poles LEAN, so their
 * base caps are tilted; cut flush at y = 0 the downhill edge floats 1.2 mm over
 * the ground and the uphill edge sinks 1.2 mm under it, which at 1.7 m reads as
 * a stall standing on tiptoe. Sinking them makes the joint unambiguous, and it
 * is also what a pitch erected on a playing field actually looks like.
 */
export const POLE_EMBED = 0.04

/**
 * The tallest thing here, MEASURED rather than estimated: the baked mesh tops
 * out at 3.202 m (the tarpaulin ridge pole) and the highest balloon at 3.756 m
 * (anchor 2.50 + string 1.00 + a 0.256 m balloon). The old 3.45 was an estimate
 * and the balloons were already 0.27 m through it.
 *
 * Both clear the rain tree's crown, whose rim is 6.97 m up at its lowest point,
 * by more than three metres. Asserted in the Node check against the actual
 * vertex extent, so it cannot rot again.
 */
export const STALL_MAX_HEIGHT = 3.8

/**
 * The rain tree's trunk, Veli survey metres: where it actually stands, which is
 * `composition.RAIN_TREE_SHIFT` west of the surveyed point the frame is pinned
 * to. The ring and the lane are built about THIS, so they moved with the tree;
 * the maidan's frontage is not, and stayed.
 */
export const VELI_TREE_CENTRE: Vec2 = { x: RAIN_TREE_AT.x, z: RAIN_TREE_AT.z }

/**
 * 17.5 m from the trunk, down from 19. Pulling the ring IN only increases every
 * clearance the old comment vouched for: the dance floor's near edge is at
 * x = 268, so the nearest stall on this ring is now 9.3 m clear of the floor
 * rather than 7.9, and the festival ground's west edge is 23.1 m east of the
 * trunk, 5.6 m clear of the easternmost pitch. It also puts the stalls deeper
 * under the crown, where the warm light is.
 *
 * (The old note measured that eastern clearance to "the park's compound wall".
 * There has been no wall since the park was opened up, and since the park moved
 * to Land 2 there is no park on that side either — the line is now simply where
 * the open festival ground starts. The number is unchanged.)
 */
/**
 * Radius of the packed stall ring around the trunk. EXPORTED because the audio
 * knots and the ground's trodden band both have to sit on it -- they each held
 * their own copy of the old 19 m value and went on muttering and wearing grass
 * 1.5-2 m off the pitches after the market moved.
 */
export const VELI_RING_RADIUS = 17.5

/**
 * The arc the ring does NOT cover: +-38 degrees about due east.
 *
 * It used to be left open for the park gate. The park has moved to Land 2 and
 * the open festival ground is east of the tree now, so this 29.7 m gap is the
 * mouth of that ground — `veli/maidan/site.maidanLanes()` starts its three
 * lanes inside it, which is why they are reachable from under the tree without
 * threading the market. Narrowing this arc would wall the maidan off from the
 * tree; the geometry is unchanged for exactly that reason.
 */
const VELI_ARC_START = (38 * Math.PI) / 180
const VELI_ARC_SWEEP = ((360 - 76) * Math.PI) / 180

/**
 * Trade per stall. Cycled, never sampled: a random pick clumps. The corn slot
 * is a softy stall now (corn is still roasted in the lane and on the maidan):
 * the owner wants mostly ice cream.
 */
const RING_KINDS: readonly StallKind[] = [
  'tea',
  'snacks',
  'softy',
  'balloons',
  'icecream',
  'toys',
  'cottoncandy',
  'santa-caps',
]

export const CRAFT_OF: Record<StallKind, VendorCraft> = {
  tea: 'pour',
  snacks: 'fry',
  corn: 'turn',
  icecream: 'scoop',
  cottoncandy: 'spin',
  softy: 'scoop',
  kulfi: 'scoop',
  balloons: 'wrap',
  toys: 'wrap',
  'santa-caps': 'wrap',
}

/**
 * The runs in the ring, as (start fraction of the arc, number of stalls). The
 * gaps between them are the aisles: 14.6 m, 11.8 m and the whole 29.7 m of the
 * excluded east arc, so you are never walled in.
 */
const RING_RUNS: readonly (readonly [number, number])[] = [
  [0.03, 6],
  [0.42, 5],
  [0.74, 5],
]

/**
 * The bazaar lane: a double-sided spur running out from the ring on a 120-degree
 * bearing (south-south-west of the trunk), four pitches a side, counters facing
 * each other across a 4.8 m aisle. This is the one place you can stand with a
 * stall on each hand, which is what a festival night actually feels like.
 *
 * The bearing is chosen, not arbitrary: at 120 degrees the outermost stall sits
 * at x = 275.7, which is 7.7 m clear of the dance floor's near edge at x = 268.
 * Swinging it round to the 133-degree gap centre would cut that to 2.1 m.
 */
const LANE_BEARING = (120 * Math.PI) / 180
const LANE_INNER_RADIUS = 21.5
const LANE_PER_SIDE = 4
/** Half the walkable aisle, measured to the stall centres, not the counters. */
const LANE_HALF = 2.3 + STALL_DEPTH / 2

/** Three ice cream counters and the van at the end: the lane for a cone. */
const LANE_KINDS: readonly StallKind[] = ['snacks', 'tea', 'corn', 'icecream', 'toys', 'softy', 'cottoncandy', 'kulfi']

function siteAt(
  kind: StallKind,
  x: number,
  z: number,
  yaw: number,
  ring: string,
  runId: number,
  runIndex: number,
  runLength: number,
  cartSide: -1 | 0 | 1 = 0,
  van = false,
): StallSite {
  return {
    kind,
    craft: CRAFT_OF[kind],
    position: { x, z },
    yaw,
    ring,
    van,
    cartSide,
    runId,
    runIndex,
    runLength,
  }
}

/** The packed ring under the rain tree. */
function veliRingSites(rng: () => number, runIdFrom: number): StallSite[] {
  const sites: StallSite[] = []
  // Angular pitch that puts neighbours RUN_PITCH apart along the arc.
  const step = RUN_PITCH / VELI_RING_RADIUS
  let kindCursor = 0
  RING_RUNS.forEach(([startFraction, length], run) => {
    const start = VELI_ARC_START + startFraction * VELI_ARC_SWEEP
    for (let i = 0; i < length; i++) {
      const angle = start + i * step
      // Each pitch is set up by hand, so the radius wanders a few centimetres.
      // Kept small on purpose: a bigger jitter opens gaps in a packed run.
      const radius = VELI_RING_RADIUS + (rng() - 0.5) * 0.24
      const x = VELI_TREE_CENTRE.x + Math.cos(angle) * radius
      const z = VELI_TREE_CENTRE.z + Math.sin(angle) * radius
      // Counters face the tree, because that is what the crowd is looking at.
      const yaw = Math.atan2(-Math.cos(angle), -Math.sin(angle)) + (rng() - 0.5) * 0.03
      const cartSide: -1 | 0 | 1 = i === 0 ? -1 : i === length - 1 ? 1 : 0
      sites.push(
        siteAt(
          RING_KINDS[kindCursor % RING_KINDS.length],
          x,
          z,
          yaw,
          'veli-rain-tree',
          runIdFrom + run,
          i,
          length,
          cartSide,
        ),
      )
      // Stride 3 against 8 trades: coprime, so the cycle visits every trade and
      // no two neighbours share one.
      kindCursor += 3
    }
  })
  return sites
}

/** The double-sided lane, plus the van parked across its far end. */
function veliLaneSites(rng: () => number, runIdFrom: number): StallSite[] {
  const sites: StallSite[] = []
  const dirX = Math.cos(LANE_BEARING)
  const dirZ = Math.sin(LANE_BEARING)
  // Perpendicular to the lane, in the ground plane.
  const perpX = -dirZ
  const perpZ = dirX

  for (let side = 0; side < 2; side++) {
    const sign = side === 0 ? 1 : -1
    for (let i = 0; i < LANE_PER_SIDE; i++) {
      const along = LANE_INNER_RADIUS + i * RUN_PITCH
      const jitter = (rng() - 0.5) * 0.16
      const x = VELI_TREE_CENTRE.x + dirX * along + perpX * (LANE_HALF + jitter) * sign
      const z = VELI_TREE_CENTRE.z + dirZ * along + perpZ * (LANE_HALF + jitter) * sign
      // Counters face across the aisle: the inward normal is -perp on side 0.
      const inX = -perpX * sign
      const inZ = -perpZ * sign
      const yaw = Math.atan2(inX, inZ) + (rng() - 0.5) * 0.03
      const cartSide: -1 | 0 | 1 = i === 0 ? -1 : i === LANE_PER_SIDE - 1 ? 1 : 0
      sites.push(
        siteAt(
          LANE_KINDS[(side * LANE_PER_SIDE + i) % LANE_KINDS.length],
          x,
          z,
          yaw,
          'veli-lane',
          runIdFrom + side,
          i,
          LANE_PER_SIDE,
          cartSide,
        ),
      )
    }
  }

  // The van closes the far end of the lane, broadside, hatch up the aisle.
  const along = LANE_INNER_RADIUS + LANE_PER_SIDE * RUN_PITCH + 2.9
  sites.push(
    siteAt(
      'icecream',
      VELI_TREE_CENTRE.x + dirX * along,
      VELI_TREE_CENTRE.z + dirZ * along,
      // Facing back down the lane, towards the tree.
      Math.atan2(-dirX, -dirZ),
      'veli-van',
      runIdFrom + 2,
      0,
      1,
      0,
      true,
    ),
  )
  return sites
}

/** Stalls along the real Parade Ground boundary, every edge but the stage end. */
function paradeGroundSites(rng: () => number, runIdFrom: number): StallSite[] {
  const sites: StallSite[] = []
  const edges = [GROUND_EDGE.parade_road, GROUND_EDGE.napier_end, GROUND_EDGE.church_road]
  let runId = runIdFrom
  for (const index of edges) {
    const edge = GROUND_EDGES[index]
    // Packed into runs here too, with a 9 m aisle between runs.
    const runs = Math.max(1, Math.floor((edge.length - 18) / (5 * RUN_PITCH + 9)))
    for (let r = 0; r < runs; r++) {
      const base = 9 + r * (5 * RUN_PITCH + 9)
      for (let i = 0; i < 5; i++) {
        const along = base + i * RUN_PITCH
        if (along > edge.length - 6) continue
        // Five metres inside the boundary: the stall backs onto the wall and
        // the counter faces into the ground, leaving room for a queue in front.
        const inset = 5 + rng() * 0.4
        const position: Vec2 = {
          x: edge.a.x + edge.tangent.x * along + edge.inward.x * inset,
          z: edge.a.z + edge.tangent.z * along + edge.inward.z * inset,
        }
        if (!isOnParadeGround(position) || isBlocked(position)) continue
        sites.push(
          siteAt(
            RING_KINDS[(i * 3 + index) % RING_KINDS.length],
            position.x,
            position.z,
            Math.atan2(edge.inward.x, edge.inward.z) + (rng() - 0.5) * 0.04,
            `parade-edge-${index}`,
            runId,
            i,
            5,
            i === 0 ? -1 : i === 4 ? 1 : 0,
          ),
        )
      }
      runId++
    }
  }
  return sites
}

/**
 * The food frontage along the east edge of the open festival ground.
 *
 * WHERE THE NUMBERS LIVE. The pitches, their setback, their yaw and the gaps
 * the walking lanes pass through are all `veli/maidan/site`'s, because they are
 * properties of that ground and have to stay with it. What belongs HERE is
 * everything about a pitch as a pitch: the 3.2 m packing, the few centimetres a
 * hand-erected frame wanders, which end of a run has room for a push cart, and
 * the run bookkeeping the festoon wire is strung along. So this function
 * translates and does not decide.
 *
 * Two differences from the bazaar ring, both asked for:
 *   - FOOD AND ICE CREAM ONLY. The maidan is crowd space between the tree and
 *     the walkway, not a second market, so the toy and balloon trades stay on
 *     the ring under the tree.
 *   - COUNTERS FACE WEST, into the open ground, with their backs to the
 *     promenade. A vendor faces the crowd; the crowd is on the maidan.
 */
function maidanSites(rng: () => number, runIdFrom: number): StallSite[] {
  const sites: StallSite[] = []
  let runId = runIdFrom
  for (const run of maidanStallRuns()) {
    const length = run.pitches.length
    run.pitches.forEach((pitch, i) => {
      // Each pitch is pegged out by hand. Kept to a few centimetres: a bigger
      // jitter opens gaps in a packed run, which is the mistake the ring made.
      const jitter = (rng() - 0.5) * 0.18
      const cartSide: -1 | 0 | 1 = i === 0 ? -1 : i === length - 1 ? 1 : 0
      sites.push(
        siteAt(
          pitch.kind,
          pitch.x + jitter,
          pitch.z,
          FRONTAGE_YAW + (rng() - 0.5) * 0.03,
          'veli-maidan',
          runId,
          i,
          length,
          cartSide,
        ),
      )
    })
    runId += 1
    if (run.van) {
      sites.push(
        siteAt('icecream', run.van.x, run.van.z, FRONTAGE_YAW, 'veli-maidan-van', runId, 0, 1, 0, true),
      )
      runId += 1
    }
  }
  return sites
}

export type StallRing = 'parade' | 'veli' | 'maidan'

/**
 * Where every stall stands. Deterministic for a seed: same seed, same metres,
 * to the last decimal, which is asserted in Node.
 *
 * THE DEFAULT IS NOW THE BAZAAR PLUS THE FESTIVAL GROUND'S FRONTAGE, which is a
 * change. It is what `Stalls` draws and therefore what `festivalSolids` must
 * collide: the two read the default from here precisely so they cannot drift
 * apart, and a frontage that is drawn but not collided is a stall you walk
 * through. 'maidan' is appended LAST and draws from the shared rng after the
 * ring and the lane, so `stallSites(['veli'])` is unchanged to the last
 * decimal — every caller that asks for the bazaar alone gets exactly the
 * bazaar it got before.
 */
export function stallSites(
  rings: readonly StallRing[] = ['veli', 'maidan'],
  seed = 3112,
): StallSite[] {
  const rng = createRng(seed)
  const sites: StallSite[] = []
  if (rings.includes('parade')) sites.push(...paradeGroundSites(rng, 100))
  if (rings.includes('veli')) {
    sites.push(...veliRingSites(rng, 0))
    sites.push(...veliLaneSites(rng, 10))
  }
  // Run ids from 20: the ring takes 0-2, the lane and its van 10-12, and the
  // frontage is four runs and a van, so 20-24. Separate blocks so a festoon is
  // never strung between a pitch at the tree and a pitch 60 m away on the edge.
  if (rings.includes('maidan')) sites.push(...maidanSites(rng, 20))
  return sites
}

/* ------------------------------------------------------------------ frames */

/** The unit vectors of a stall: `forward` is where the counter faces. */
export function stallBasis(yaw: number): {
  forwardX: number
  forwardZ: number
  rightX: number
  rightZ: number
} {
  const forwardX = Math.sin(yaw)
  const forwardZ = Math.cos(yaw)
  return { forwardX, forwardZ, rightX: forwardZ, rightZ: -forwardX }
}

/** A point in a stall's own frame (along the counter, up, out front) to world. */
export function stallToWorld(
  site: StallSite,
  along: number,
  out: number,
): Vec2 {
  const b = stallBasis(site.yaw)
  return {
    x: site.position.x + b.rightX * along + b.forwardX * out,
    z: site.position.z + b.rightZ * along + b.forwardZ * out,
  }
}

/**
 * How far behind a stall's centre its back sheet hangs: just outside the back
 * poles (at -STALL_DEPTH / 2) and the back shelf, whose rear edge is 6 cm past
 * them.
 */
export const BACK_SHEET_OUT = -STALL_DEPTH / 2 - 0.075
/** Top of the back sheet: flush with the top of the back shelf. */
export const BACK_SHEET_TOP = 1.47

/**
 * THE BACK SEAM between two neighbours in a run: from one stall's back corner
 * to the next one's, along the line the back sheets hang on.
 *
 * WHY. On the ring under the rain tree consecutive pitches are turned 10.5
 * degrees from each other, so the 0.6 m pole gap between frames is a WEDGE: 0.78
 * m wide at the back and 0.46 m at the front. A 0.70 m body fits into the mouth
 * and jams 0.36 m in, and the camera behind it then has nowhere to go but into
 * the player's head. Nobody can walk through a gap narrower than their
 * shoulders, so the gap is closed — by a sheet you can SEE, strung between the
 * two back corners, with the same line published as a solid so the body stops
 * exactly where the cloth is. The aisles between runs are untouched; they are
 * the way in.
 *
 * `from`/`to` index the two neighbours in the `sites` array handed in.
 */
export type BackSeam = { ax: number; az: number; bx: number; bz: number; from: number; to: number }

export function runBackSeams(sites: readonly StallSite[]): BackSeam[] {
  const seams: BackSeam[] = []
  for (let i = 0; i < sites.length; i++) {
    const a = sites[i]
    if (a.van) continue
    for (let j = 0; j < sites.length; j++) {
      const b = sites[j]
      if (b.van || b.runId !== a.runId || b.ring !== a.ring || b.runIndex !== a.runIndex + 1) continue
      const basisA = stallBasis(a.yaw)
      const basisB = stallBasis(b.yaw)
      // Which end of each frame faces the other.
      const toBX = b.position.x - a.position.x
      const toBZ = b.position.z - a.position.z
      const sideA = toBX * basisA.rightX + toBZ * basisA.rightZ >= 0 ? 1 : -1
      const sideB = toBX * basisB.rightX + toBZ * basisB.rightZ >= 0 ? -1 : 1
      const p = stallToWorld(a, sideA * (STALL_WIDTH / 2), BACK_SHEET_OUT)
      const q = stallToWorld(b, sideB * (STALL_WIDTH / 2), BACK_SHEET_OUT)
      // A seam is a gap between neighbours, not a span across the market.
      if (Math.hypot(q.x - p.x, q.z - p.z) > 1.5) continue
      seams.push({ ax: p.x, az: p.z, bx: q.x, bz: q.z, from: i, to: j })
    }
  }
  return seams
}

/**
 * The footprint a stall occupies, as a circle: centre and radius. Used for the
 * "nothing intersects anything" check and for anybody who wants to keep a crowd
 * out of the pitches. A van is longer, so it gets a bigger one.
 */
export function stallKeepOut(site: StallSite): { x: number; z: number; radius: number } {
  const halfLength = site.van ? 2.4 : STALL_WIDTH / 2
  const halfDepth = site.van ? 1.1 : STALL_DEPTH / 2
  return {
    x: site.position.x,
    z: site.position.z,
    radius: Math.hypot(halfLength, halfDepth),
  }
}

/* ---------------------------------------------------------------- stations */

/**
 * Where a person stands at a stall, in the stall's own frame.
 *
 * `along` runs across the counter, `out` away from it. The numbers are not
 * decoration: `out` 1.30 is the nearest a 0.22 m shoulder can stand without
 * clipping the 0.90 m deep frame, and the widest `along` is 0.60, which keeps
 * 2.0 m between the queue at one pitch and the queue at the next on a 3.2 m
 * run. Both are asserted in Node.
 */
export type Station = {
  along: number
  out: number
  /** What this person is doing. */
  role: 'served' | 'waiting' | 'leaving'
}

export const STALL_STATIONS: readonly Station[] = [
  // Being served: nearly centred on the counter, because that is the only place
  // a 0.57 m arm can reach the handover point over a 0.85 m deep counter front.
  // Offset to -0.6 and the measured reach was 0.718 m -- the rig would have
  // clamped it short and the customer would have mimed taking the glass.
  { along: -0.15, out: 1.25, role: 'served' },
  { along: 0.62, out: 1.52, role: 'waiting' },
  { along: -0.72, out: 1.62, role: 'waiting' },
]

/** Where the vendor stands, in the stall's own frame. Behind the worktop. */
export const VENDOR_STAND_OUT = 0.15

/**
 * Prop anchors in the VENDOR's own frame: origin between their feet, +Z the way
 * they face (towards the counter and the customer), +X their left.
 *
 * The vendor stands VENDOR_STAND_OUT in front of the stall centre, so the
 * worktop — which is 0.50 m out from that centre — is at z = +0.35 here, and its
 * top face is at y = 0.96. Everything below sits ON that, within arm's reach of
 * a 1.70 m body whose shoulder is 1.405 m up and whose arm is 0.57 m long.
 */
export const PROP = {
  /** Centre of the kadai / brazier / freezer lid: what the hands work in. */
  work: { x: 0, y: 1.1, z: 0.3 },
  /** The tea urn, off to the vendor's left on the worktop. */
  urn: { x: 0.52, y: 1.24, z: 0.26 },
  /**
   * The cash tin, on the vendor's right. Deliberately NOT on the same side as
   * the urn: both hands have to be able to work at once, one over the counter
   * for the note and one in the tin, and a tin at +0.52 would be under the urn.
   *
   * -0.50 and not -0.55, which is where it was: the vendor's weight shifts from
   * foot to foot, and at the far end of that shift the shoulder travels to
   * x = -0.167, which put the tin 0.5669 m away against the rig's 0.5615 m
   * reach. Five millimetres over is still a hand that does not arrive. Measured,
   * not estimated -- the pre-clamp reach is instrumented in `VendorFrame`.
   */
  cash: { x: -0.5, y: 1.03, z: 0.26 },
  /** Over the counter edge, where the goods and the money change hands. */
  handover: { x: 0, y: 1.14, z: 0.48 },
  /** Front face of the counter, in the vendor's frame; the customer's side. */
  counterFrontZ: 0.67,
  /** Top of the worktop. */
  worktopY: 0.96,
} as const

/** Segment lengths this module relies on from `stage/humanRig`. */
export const REACH = {
  shoulderY: 1.405,
  shoulderHalfWidth: 0.195,
  /** upperArm + forearm, at the 0.985 the rig clamps to. */
  arm: (0.3 + 0.27) * 0.985,
} as const
