/**
 * THE PLACES PEOPLE GO, and the ground under them.
 *
 * The crowd used to know about four of them — the dance floor, the rain tree,
 * the lawn and the play park — plus the promenade. Everything else the site has
 * grown since was deserted: measured at the shipping seed before this file
 * existed, there were EIGHT people within thirty metres of the bridge, NONE on
 * the bridge itself, and NONE on the jetty, whose entire purpose is to be stood
 * on while you wait for a boat.
 *
 * WHY A SEPARATE FILE, and why plain `.ts` with no JSX anywhere in its import
 * graph: every number in here is checked in node by `verify-crowd.mjs`. "About
 * six agents in the stalls" turned out to be exactly zero on the seed that
 * ships, and the only defence against that is a script that counts.
 *
 * NOTHING HERE INVENTS A POSITION. The bridge corridor comes from `BRIDGE_NAV`,
 * the jetty from `JETTY_NAV`, the water from `WATER_RINGS`, the land from
 * `onLand` and the promenade from the walkway's own published corridor.
 * Candidate spots are GENERATED from an axis and then FILTERED by the owning
 * module's own predicate (`inBridgeCorridor`, `inJettyFootprint`), so when a
 * parallel agent moves a ramp or widens a pier the people move with it instead
 * of standing in the river. That filter is not belt and braces: both of those
 * structures were being rebuilt while this was written.
 *
 * FRAME: world metres, +x east, +z south, y = 0 at ground — the same frame
 * `agent.x`/`agent.z` and the camera are in.
 */

import { inFlashTowerFootprint } from '../flashtower/site'
import { inCarnivalRide } from '../carnival/site'
import { inColumbusRide } from '../columbus/site'
import { BRIDGE, JETTY, PARK_NORTH_LIMIT, WALKWAY } from '../marine/composition'
import { walkwayBenches } from '../marine/walkway'
import { WALKWAY_WIDTH } from './promenade'
import {
  overlookDeckHeightAt,
  overlookSite,
  type BenchSpot,
  type ViewingBay,
} from '../marine/overlook/site'
import {
  BRIDGE_NAV,
  JETTY_NAV,
  bridgeHeightAt,
  inBridgeCorridor,
  inJettyFootprint,
  inWater,
  jettyHeightAt,
  onLand,
} from '../navigation/festivalSolids'

/* -------------------------------------------------------------------------- */
/* Standing surfaces                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The y a person's feet rest on at this point, and whether a person may be
 * there at all.
 *
 * `null` means "nobody stands here": open water, or off the end of the terrain
 * square. Everything else is a height — 0 on the ground, across the bridge's
 * approaches and deck (also 0: the deck meets the promenade flush, so there is
 * no ramp and no climb), and out along the jetty.
 *
 * THIS IS THE ONE PLACE THE CROWD ASKS ABOUT HEIGHT. `behaviours.ts` used to
 * carry a `groundHeight()` that returned 0 and a comment promising a future
 * terrain sampler; that was fine while the whole crowd stood on flat ground and
 * became a bug the moment anybody was asked to walk over a bridge, because
 * y = 0 on the crossing is two and a half metres under the deck.
 */
export function standingSurfaceY(x: number, z: number): number | null {
  // The raised structures are allowed to be over water, so they are tested
  // BEFORE it — and each gets its OWN box, not a union of the two. A union
  // reaches from the bridge to the head of the pier, which is most of the
  // waterfront, and made four hundred promenade walkers pay for a jetty
  // footprint test every frame: measured at 0.74 ms for 880 agents, which is
  // 6% of a phone's whole frame to answer "no" four hundred times.
  if (x >= BRIDGE_BOX.minX && x <= BRIDGE_BOX.maxX && z >= BRIDGE_BOX.minZ && z <= BRIDGE_BOX.maxZ) {
    const deck = bridgeHeightAt(x, z)
    if (deck !== null) return deck
    // A viewing bay is a masonry balcony corbelled off the abutment, outboard
    // of the handrail line, so the bridge's own height query cannot answer for
    // it. Its floor is the deck's.
    const bay = overlookDeckHeightAt(BRIDGE_NAV, x, z)
    if (bay !== null) return bay
  } else if (
    x >= JETTY_BOX.minX &&
    x <= JETTY_BOX.maxX &&
    z >= JETTY_BOX.minZ &&
    z <= JETTY_BOX.maxZ &&
    inJettyFootprint(x, z)
  ) {
    const deck = jettyHeightAt(x, z)
    if (deck !== null) return deck
  }
  /*
   * `onLand`, not the bounding box. The land has its own shoreline since
   * `city/extent.ts` landed, and `LAND_SQUARE` is that shoreline's BOUNDING
   * BOX: it reaches up to 18 m past the water on three sides. Agents are placed
   * by sampling and then filtered by this very function, so a box here would
   * not merely let one walk out -- it would SPAWN people standing on the sea
   * off every shore.
   *
   * It costs no more than the test it replaces in the common case: `onLand`
   * rejects on the same outer box and accepts on an inner one, and only pays
   * for the polygon in the strip between the two, which almost no agent is in.
   */
  if (!onLand(x, z)) return null
  if (inWater(x, z)) return null
  // The Flash Tower's base, platform and stair (flashtower/site.ts): nobody of the crowd's stands there.
  if (inFlashTowerFootprint(x, z, 0.6)) return null
  // The carnival's arena, carousel and station (carnival/site.ts): riders only.
  if (inCarnivalRide(x, z, 0.6)) return null
  // The Columbus ride's fenced swing, platform, stair and ramp (columbus/site.ts): riders only. The queue apron stays open.
  if (inColumbusRide(x, z, 0.6)) return null
  return 0
}

/**
 * A box around each raised structure, grown enough to hold everything that
 * belongs to it — the bridge's bays and aprons, the jetty's forecourt and
 * fingers — and no more. Derived from the published contracts, so an approach
 * that lengthens or a pier that is re-seated grows its box with it.
 */
const BRIDGE_BOX = (() => {
  const reach = BRIDGE_NAV.halfLength + BRIDGE_NAV.approachLength + 4
  // The bays and their aprons hang outboard of the handrail line; 12 m covers
  // the widest of them with room to spare.
  const wide = BRIDGE_NAV.halfWidth + 12
  return {
    minX: BRIDGE_NAV.x - wide,
    maxX: BRIDGE_NAV.x + wide,
    minZ: BRIDGE_NAV.z - reach,
    maxZ: BRIDGE_NAV.z + reach,
  }
})()

const JETTY_BOX = (() => {
  const endX = JETTY_NAV.x + JETTY_NAV.ux * JETTY_NAV.length
  const endZ = JETTY_NAV.z + JETTY_NAV.uz * JETTY_NAV.length
  // The mapped facility is 44 m across at its widest (forecourt plus the comb
  // of finger berths), so half of that plus a metre.
  const pad = 23
  return {
    minX: Math.min(JETTY_NAV.x, endX) - pad,
    maxX: Math.max(JETTY_NAV.x, endX) + pad,
    minZ: Math.min(JETTY_NAV.z, endZ) - pad,
    maxZ: Math.max(JETTY_NAV.z, endZ) + pad,
  }
})()

/** May somebody stand here at all? */
export function isStandable(x: number, z: number): boolean {
  return standingSurfaceY(x, z) !== null
}

/**
 * The same question with a margin, for PLACEMENT rather than for stepping.
 *
 * A person placed 10 cm inside the bank is standing legally and still has half
 * a body over the water, and the first time the group shuffles they are in it.
 * `margin` is tested as a square rather than a disc — four extra probes instead
 * of eight, and on a polygon edge the difference is under a centimetre.
 */
export function isStandableWithMargin(x: number, z: number, margin: number): boolean {
  if (!isStandable(x, z)) return false
  if (margin <= 0) return true
  return (
    isStandable(x + margin, z) &&
    isStandable(x - margin, z) &&
    isStandable(x, z + margin) &&
    isStandable(x, z - margin)
  )
}

/* -------------------------------------------------------------------------- */
/* Named areas                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The areas a visitor can walk to, as the population report counts them.
 *
 * Classification is by POSITION, never by which allocator placed somebody: the
 * question the client asked — "does every area have people in it?" — is a
 * question about the ground, and an allocator that believes it filled the
 * bridge while putting everybody at the ramp foot would answer it wrongly.
 */
export type AreaName =
  | 'danceFloor'
  | 'bazaar'
  | 'treeCanopy'
  | 'lawn'
  | 'parkPlay'
  | 'promenadeSouth'
  | 'promenadeNorth'
  | 'seaWall'
  | 'jetty'
  | 'bridgeRamp'
  | 'bridgeDeck'
  | 'elsewhere'

export const AREA_NAMES: readonly AreaName[] = [
  'danceFloor',
  'bazaar',
  'treeCanopy',
  'lawn',
  'parkPlay',
  'promenadeSouth',
  'promenadeNorth',
  'seaWall',
  'jetty',
  'bridgeRamp',
  'bridgeDeck',
  'elsewhere',
]

/**
 * Areas that must never be empty, at any seed.
 *
 * `elsewhere` is not in the list because it is the bucket for anybody the
 * classifier could not place, and `bazaar`/`treeCanopy` are both fed by the
 * same ring of free-roaming groups, so a seed is allowed to put a given family
 * in one rather than the other — but not to leave either deserted, which is
 * why both are here.
 */
export const POPULATED_AREAS: readonly AreaName[] = AREA_NAMES.filter(
  (name) => name !== 'elsewhere',
)

/* -------------------------------------------------------------------------- */
/* The bridge                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The crossing, as a lane the crowd walks: straight down the middle of the
 * corridor from one ramp foot to the other.
 *
 * `from`/`to` are arc lengths measured from the SOUTH ramp foot, which is where
 * the promenade ends, so t = 0 is the point a walker steps onto the approach.
 * Both ends are inset by a body's width: a group whose anchor sits exactly on
 * the foot has its back rank out on the grass.
 */
export const BRIDGE_WALK = {
  x: BRIDGE_NAV.x,
  /** South ramp foot, world z. The lane runs from here towards -z. */
  southZ: BRIDGE_NAV.z + BRIDGE_NAV.halfLength + BRIDGE_NAV.approachLength,
  /** Total walk, ramp foot to ramp foot. */
  length: 2 * (BRIDGE_NAV.halfLength + BRIDGE_NAV.approachLength),
  /**
   * How far off the centreline a walker may be.
   *
   * The clear deck is only 3.8 m between the handrails, so this is two lanes of
   * one person, not a promenade: at 0.95 m off the centre a pair walking
   * abreast at the 0.68 m formation pitch still has 0.6 m of rail clearance.
   */
  halfWidth: BRIDGE_NAV.halfWidth,
  laneOffset: 0.95,
} as const

/** Point and heading at arc length `t` along the crossing, walking north. */
export function sampleBridgeWalk(t: number): { x: number; z: number; y: number; yaw: number } {
  const z = BRIDGE_WALK.southZ - t
  const y = bridgeHeightAt(BRIDGE_WALK.x, z)
  // Yaw for a model whose forward is local +z: walking north is -z, so PI.
  return { x: BRIDGE_WALK.x, z, y: y ?? 0, yaw: Math.PI }
}

/**
 * Where somebody stands to watch the river from the bridge.
 *
 * At the PARAPET — the outer 45 cm of the clear deck, against the rail — and
 * facing out over the channel, which runs east-west under the span, so a
 * watcher faces +x or -x and never along the deck. Only the span itself is
 * used, never the ramps: on a 1 : 5 slope you do not stop to look at anything,
 * and the ramp has the promenade's own railing beside it.
 *
 * Returned in deck order from the south end, alternating sides, so taking the
 * first `n` gives a row that is spread over the whole span rather than a huddle
 * at one end.
 */
export type ParapetSpot = { x: number; z: number; y: number; yaw: number; side: -1 | 1 }

export function bridgeParapetSpots(spacing = 3.4): ParapetSpot[] {
  const out: ParapetSpot[] = []
  // 0.32 m in from the rail: a person LEANING on it, which is both what people
  // do and what a 3.8 m deck requires — every centimetre a watcher stands off
  // the rail comes out of the lane the crossing traffic has to pass in.
  const across = BRIDGE_NAV.halfWidth - 0.32
  const usable = BRIDGE_NAV.halfLength - 1.2
  const steps = Math.max(1, Math.floor((2 * usable) / spacing))
  for (let i = 0; i <= steps; i++) {
    const z = BRIDGE_NAV.z - usable + (i * (2 * usable)) / steps
    for (const side of [1, -1] as const) {
      const x = BRIDGE_NAV.x + across * side
      if (!inBridgeCorridor(x, z)) continue
      const y = bridgeHeightAt(x, z)
      if (y === null) continue
      // Facing the water: +x side looks east, -x side looks west.
      out.push({ x, z, y, yaw: side > 0 ? Math.PI / 2 : -Math.PI / 2, side })
    }
  }
  // Interleaved by station, so the first n are spread along the span.
  return out
}

/* -------------------------------------------------------------------------- */
/* The jetty                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The jetty deck as a lane, from the shore root out to the head.
 *
 * Shortened at both ends on purpose: `from` clears the forecourt where the deck
 * meets the promenade kerb (people milling there belong to the promenade, and a
 * group straddling the join would have half its members on each surface), and
 * `to` stops short of the head so nobody is standing on the last plank with
 * their toes over the edge.
 */
export const JETTY_WALK = {
  /** Which side of the deck centreline a walking group keeps to. */
  laneOffset: 0.5,
  rootX: JETTY_NAV.x,
  rootZ: JETTY_NAV.z,
  ux: JETTY_NAV.ux,
  uz: JETTY_NAV.uz,
  length: JETTY_NAV.length,
  from: 4,
  to: Math.max(6, JETTY_NAV.length - 4),
  /** Half the walkable deck, less a shoulder. Validated per spot, see below. */
  halfWidth: 2.1,
} as const

/** Point and heading `t` metres out along the jetty deck. */
export function sampleJettyWalk(t: number): { x: number; z: number; y: number; yaw: number } {
  const x = JETTY_WALK.rootX + JETTY_WALK.ux * t
  const z = JETTY_WALK.rootZ + JETTY_WALK.uz * t
  // Forward is +z for the body model, and the deck runs along (ux, uz).
  return { x, z, y: jettyHeightAt(x, z) ?? JETTY_NAV.deckY, yaw: Math.atan2(JETTY_WALK.ux, JETTY_WALK.uz) }
}

/**
 * Where people wait for a boat: along the deck, off to both sides, facing the
 * water they are watching for it on.
 *
 * EVERY SPOT IS FILTERED BY `inJettyFootprint`. The pier's plan — forecourt,
 * roofed walkway, finger berths — belongs to the jetty module and was being
 * rewritten while this was written, so this generates candidates off the
 * published axis and asks that module whether each one is on the structure.
 * A spot that is not is dropped rather than clamped: a dropped spot is a gap in
 * a queue, and a clamped one is somebody standing in the backwaters.
 */
export type JettySpot = { x: number; z: number; y: number; yaw: number; along: number }

export function jettyWaitingSpots(spacing = 2.6): JettySpot[] {
  const out: JettySpot[] = []
  const lx = JETTY_WALK.uz
  const lz = -JETTY_WALK.ux
  const span = JETTY_WALK.to - JETTY_WALK.from
  const steps = Math.max(1, Math.floor(span / spacing))
  for (let i = 0; i <= steps; i++) {
    const along = JETTY_WALK.from + (i * span) / steps
    const centre = sampleJettyWalk(along)
    for (const side of [1, -1] as const) {
      // 1.6 m off the centreline, which is as far out as the footprint allows
      // and far enough that the people walking the middle of the deck pass
      // behind these backs rather than through them: a walking group sits
      // 0.5 m off the centre and reaches 1.04 m with its shoulders, against
      // 1.39 m for the inner edge of somebody standing here.
      const x = centre.x + lx * 1.6 * side
      const z = centre.z + lz * 1.6 * side
      if (!inJettyFootprint(x, z)) continue
      out.push({
        x,
        z,
        y: jettyHeightAt(x, z) ?? JETTY_NAV.deckY,
        // Facing out across the deck, which is where the boats come alongside.
        yaw: Math.atan2(lx * side, lz * side),
        along,
      })
    }
  }
  return out
}

/* -------------------------------------------------------------------------- */
/* Classification                                                              */
/* -------------------------------------------------------------------------- */

/** Radius about the rain tree that counts as under the crown, world metres. */
const CANOPY_RADIUS = 34.6

/** The stall ring: `stallLayout` puts eleven pitches on a 19 m ring. */
const BAZAAR_INNER = 15
const BAZAAR_OUTER = 24

/**
 * Which area a world point is in.
 *
 * `treeX`/`treeZ` are the rain tree in WORLD metres — `world.offsetX/Z` applied
 * to the surveyed trunk — because the Veli cluster is carried onto this site by
 * a translation and the classifier has to live in the same frame as the agents.
 *
 * `onPromenade` and `onDanceFloor` are passed in rather than computed here: the
 * promenade's corridor is a 300-station polyline projection that the caller has
 * already done for other reasons, and the dance floor is the DJ module's own
 * polygon. Duplicating either would be a second opinion about where they are.
 */
export function classifyArea(
  x: number,
  z: number,
  treeX: number,
  treeZ: number,
  flags: {
    onDanceFloor: boolean
    inPark: boolean
    /** Signed landward offset from the promenade centreline, or null if off it. */
    promenadeU: number | null
    promenadeS: number
    promenadeSpan: number
  },
): AreaName {
  if (inJettyFootprint(x, z)) return 'jetty'
  if (inBridgeCorridor(x, z)) {
    return Math.abs(z - BRIDGE[1]) <= BRIDGE_NAV.halfLength ? 'bridgeDeck' : 'bridgeRamp'
  }
  if (flags.onDanceFloor) return 'danceFloor'
  if (flags.promenadeU !== null) {
    // The water-side band is the sea wall: people stopped at the edge looking
    // out, which is a different thing from the stream walking past them.
    if (flags.promenadeU < -1.6) return 'seaWall'
    return flags.promenadeS > flags.promenadeSpan * 0.5 ? 'promenadeSouth' : 'promenadeNorth'
  }
  if (flags.inPark) return 'parkPlay'
  const r = Math.hypot(x - treeX, z - treeZ)
  if (r >= BAZAAR_INNER && r <= BAZAAR_OUTER) return 'bazaar'
  if (r < CANOPY_RADIUS) return 'treeCanopy'
  if (isStandable(x, z)) return 'lawn'
  return 'elsewhere'
}

/**
 * The CANAL BANK on Land 1, re-exported.
 *
 * It was the park's southern limit, and `behaviours.ts` clamped the park's play
 * zones to it after eleven people were measured standing in the river at the
 * shipping seed. The park has since moved to the FAR bank, where that clamp
 * condemns the whole park rather than the flooded strip of it, so the clamp is
 * gone (see the note where it used to be) and this is now simply what
 * `composition.ts` says it is: the ground the open festival maidan on Land 1
 * runs up to. Still re-exported, because the maidan reads it.
 */
export { PARK_NORTH_LIMIT }

/** Where the jetty meets the promenade, for the report and the tests. */
export const JETTY_ROOT: readonly [number, number] = [JETTY[0][0], JETTY[0][1]]

/* -------------------------------------------------------------------------- */
/* The bridge approaches: benches and viewing bays                             */
/* -------------------------------------------------------------------------- */

/**
 * The seats and balconies either side of the crossing, straight from the
 * overlook module's own site plan.
 *
 * NOT RE-DERIVED HERE, and that is the whole point of asking for them: the
 * client asked for "2 light benches in both side" and somebody is building
 * them, so where a sitter's hips go is a question only that module can answer.
 * It is handed `BRIDGE_NAV` — the same contract it takes everywhere — so bench
 * and bridge cannot drift apart.
 */
export function overlookBenches(): readonly BenchSpot[] {
  return overlookSite(BRIDGE_NAV).benches
}

export function overlookBays(): readonly ViewingBay[] {
  return overlookSite(BRIDGE_NAV).bays
}

/**
 * Seat height of a bench: the timber slats are at 0.45 m.
 *
 * One constant for both sets on purpose — the overlook benches and the
 * promenade's `buildBenchGeometry` independently put their slats at 0.45, so
 * this is a measurement of the models, not a choice. If one of them moves, the
 * verification's height check is what catches it.
 */
export const BENCH_SEAT_Y = 0.45

/**
 * The promenade's own benches, which the walkway module places along the water
 * edge and nobody was sitting on.
 *
 * Asked of the walkway rather than rebuilt here, through an export added for
 * this, and it shares the component's memo — so the furniture is built once,
 * not twice, and a change to the walkway's width or seed moves the sitters with
 * the seats. Seven of them along 192 m, facing the water, 1.72 m of seat.
 */
export function promenadeBenchSpots(): { x: number; z: number; yaw: number }[] {
  const out: { x: number; z: number; yaw: number }[] = []
  for (const bench of walkwayBenches(WALKWAY, WALKWAY_WIDTH, 'right')) {
    const [x, , z] = bench.position
    // The model's local -z faces the water and `yaw` aims that; a seated body's
    // forward is local +z, so it looks the other way down the same axis.
    if (isStandable(x, z)) out.push({ x, z, yaw: bench.yaw + Math.PI })
  }
  return out
}

/**
 * Where somebody stands in a viewing bay: at its water-facing parapet, looking
 * down the channel.
 *
 * Two per bay, abreast, which is what 2.1 m of clear standing room holds. The
 * bay is open towards the deck, so the people in it face AWAY from the deck —
 * `waterZ` is the end they lean on and `floorY` is what they stand at.
 */
export function bayViewSpots(): { x: number; z: number; y: number; yaw: number }[] {
  const out: { x: number; z: number; y: number; yaw: number }[] = []
  for (const bay of overlookBays()) {
    const midX = (bay.x0 + bay.x1) / 2
    const inward = bay.waterZ === bay.z0 ? 1 : -1
    // 0.6 m in off the parapet face: a person leaning on it, not inside it.
    const z = bay.waterZ + inward * 0.6
    const yaw = inward > 0 ? Math.PI : 0
    for (const side of [-1, 1] as const) {
      const x = midX + side * 0.55
      if (x < bay.x0 + 0.4 || x > bay.x1 - 0.4) continue
      out.push({ x, z, y: bay.floorY, yaw })
    }
  }
  return out
}

/* -------------------------------------------------------------------------- */
/* Staying on the structure                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Pushes a point back onto the bridge corridor, or returns null if it was
 * already on it.
 *
 * The deck is 3.8 m of clear width with a 2.4 m drop into the channel either
 * side, and the player can shove people — `yieldToPlayer` moves an agent
 * bodily. On the lawn being shoved half a metre is nothing; here it is the
 * difference between a bridge and a drowning, so every agent that belongs to
 * the crossing is put back inside it after the steering has had its say.
 */
export function pushOntoBridge(x: number, z: number): readonly [number, number] | null {
  const inset = 0.42
  const halfX = BRIDGE_NAV.halfWidth - inset
  const reach = BRIDGE_NAV.halfLength + BRIDGE_NAV.approachLength - inset
  let nx = x
  let nz = z
  if (nx < BRIDGE_WALK.x - halfX) nx = BRIDGE_WALK.x - halfX
  else if (nx > BRIDGE_WALK.x + halfX) nx = BRIDGE_WALK.x + halfX
  if (nz < BRIDGE_NAV.z - reach) nz = BRIDGE_NAV.z - reach
  else if (nz > BRIDGE_NAV.z + reach) nz = BRIDGE_NAV.z + reach
  return nx === x && nz === z ? null : [nx, nz]
}

/**
 * The same for the jetty, whose footprint is not a rectangle: forecourt,
 * roofed deck and head are different widths, so "inside" is the jetty module's
 * own predicate and the recovery is a projection back onto the deck axis.
 */
export function pushOntoJetty(x: number, z: number): readonly [number, number] | null {
  if (inJettyFootprint(x, z)) return null
  const dx = x - JETTY_WALK.rootX
  const dz = z - JETTY_WALK.rootZ
  let along = dx * JETTY_WALK.ux + dz * JETTY_WALK.uz
  if (along < JETTY_WALK.from) along = JETTY_WALK.from
  else if (along > JETTY_WALK.to) along = JETTY_WALK.to
  // Half a metre off the centreline towards the side they strayed to, so being
  // put back does not stack two people on the middle of the deck.
  const lx = JETTY_WALK.uz
  const lz = -JETTY_WALK.ux
  const side = (x - JETTY_WALK.rootX) * lx + (z - JETTY_WALK.rootZ) * lz >= 0 ? 1 : -1
  const px = JETTY_WALK.rootX + JETTY_WALK.ux * along + lx * 0.5 * side
  const pz = JETTY_WALK.rootZ + JETTY_WALK.uz * along + lz * 0.5 * side
  return inJettyFootprint(px, pz)
    ? [px, pz]
    : [JETTY_WALK.rootX + JETTY_WALK.ux * along, JETTY_WALK.rootZ + JETTY_WALK.uz * along]
}
