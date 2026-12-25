/**
 * What the crowd is doing, and where — on the real Veli Ground.
 *
 * COORDINATE FRAME. Everything here is WORLD metres on the surveyed Fort Kochi
 * frame: origin at Parade Ground centre, +x east, +z south, y = 0 at ground.
 * `agent.x` and `agent.z` are therefore directly comparable with
 * `camera.position`, which is what makes the renderer's LOD correct by
 * construction rather than by coincidence. Mount the crowd with NO transform —
 * a positioned group relocates the instances while leaving the distance
 * arithmetic reading the untransformed numbers, which is exactly the bug that
 * made the first version render nothing at all.
 *
 * The fictional promenade this module was first written against is gone. There
 * is no sea wall, no railing and no 1.6 m slab: Veli Ground is a flat inland
 * park spanning x 220.5..368.2, z 1490.6..1752.0, with the great rain tree at
 * (294.9, 1576.8), the DJ rig and its dance floor to the west, and the
 * children's play park fenced off to the east.
 *
 * THE DANCE FLOOR IS THE POINT. The client asked for the ground in front of the
 * decks to be packed with people enjoying themselves, so it gets first call on
 * the head-count budget and the front rows are never thinned — see
 * `allocateDanceFloor` and `applyVisibility`.
 *
 * THE PROMENADE IS THE OTHER POINT, and it was missing. In the reference image
 * a continuous stream of people walks the full length of the Marine Drive
 * walkway in both directions, with a row of them leaning on the railing looking
 * at the backwaters; our render had people only around the tree and the decks,
 * and an empty promenade is the most obvious thing wrong with it after the
 * lighting. `allocatePromenade` and `allocateRailing` fill it, on the corridor
 * the walkway module itself publishes — see ./promenade.ts, which also explains
 * why the promenade is the one thing here that does NOT move with `center`.
 *
 * THE PLAYER IS NOW IN HERE WITH THEM. Until this version the crowd was
 * something you flew over; it is now something you walk into, and a stream of
 * people that marches through your chest reads as a video playing on the ground
 * however good the bodies are. So people notice the player, give way to them,
 * turn their heads, break off a conversation, and — on the promenade — slow
 * down and edge round somebody standing in their lane. See `yieldToPlayer` and
 * the player block inside the promenade stream. All of it is gated on
 * `world.player.active`, which is false until somebody passes the `player` prop,
 * so a world nobody has walked into runs the code it ran before.
 *
 * Everything in this file moves scalars: the whole crowd steps every frame in a
 * measured 0.153 ms at 880 people in node, and 0.181 ms with the player
 * standing in the middle of the dance floor, while the expensive matrix
 * work is rate-limited by distance in `CrowdInstances`. The one import that
 * reaches three.js is ./promenade.ts, and it reaches it once, at build time,
 * for the published corridor — nothing in the step loop touches it.
 */

import { createRng } from '../layout'
import { stallKeepOut, stallSites } from '../shops/stallLayout'
import {
  ARTICULATED_BUDGET,
  DANCE_ZONE_CENTRE,
  FLOOR,
  clampOntoDanceFloor,
  crowdTierSplit,
  danceIntensityAt,
  isOnDanceFloor,
  sampleDanceFloorPoint,
  suggestedCrowdCount,
  veliToRig,
  yawTowardsRig,
} from '../veli/dj/danceZone'
import {
  CANOPIES,
  PARK_WALKWAYS,
  PLAY_ZONES,
  RAIN_TREE_AT,
  TREE,
  activityAt,
  distanceToFort,
  groundEastEdgeAt,
  isInsidePark,
  zonePopulation,
  type PlayZone,
} from '../veli/park'
import { strideFrequency, type Behaviour } from './gait'
import { createPerson, pickArchetype, type Archetype, type Person, type Rng } from './person'
import { createPlayerPresence, type PlayerPresence } from './player'
import { pushOutOfPlanting } from './plantingKeepOut'
import {
  createPromenadeProjection,
  createPromenadeSample,
  projectOntoPromenade,
  promenadeBands,
  promenadeFlowWindow,
  promenadePath,
  promenadeSpotIsClear,
  samplePromenade,
  type PromenadeProjection,
  type PromenadeSample,
} from './promenade'
import {
  BENCH_SEAT_Y,
  BRIDGE_WALK,
  JETTY_WALK,
  bayViewSpots,
  bridgeParapetSpots,
  isStandableWithMargin,
  jettyWaitingSpots,
  overlookBenches,
  pushOntoBridge,
  pushOntoJetty,
  sampleBridgeWalk,
  sampleJettyWalk,
  standingSurfaceY,
} from './sites'
import { relaxSpacing } from './spacing'
import { LIFT_HALF_LENGTH, bridgeGateClosedNow, bridgeLiftNow } from '../marine/bridge/bridgeLift'
import { GATE_BAND } from '../navigation/festivalSolids'
import { FENCE } from '../fence/plan'
import { worldToVeli } from '../veli/frame'

type Vec2 = readonly [number, number]

/**
 * The canonical centre: the rain tree's surveyed trunk. `center` is expressed
 * as a translation away from this, so passing anything else moves the whole
 * arrangement — dance floor, lanes, play zones, clamps and ground bounds — as
 * one rigid piece, and keeps every one of them self-consistent.
 */
export const DEFAULT_CENTER: Vec2 = [TREE.x, TREE.z]

/**
 * The Tree Side fence's west run, survey x: the EASTMOST post of the run
 * (the fence wobbles ~3 m), so a line at this x clears it everywhere.
 *
 * WAS a typed x = 240, the old surveyed Veli Ground outline (x~229..237). The
 * land has since grown west to the fence at world x ~-131..-134 (survey ~183..186)
 * and the rain tree moved onto that new west ground, to survey x 231 -- WEST of
 * 240. With the old line, half the ring of people round the tree, and the whole
 * west lawn, was "off the ground", and `stepCrowd` clamped anybody there back
 * east of it. Taken from `fence/plan` so it follows the fence when it moves.
 */
const TREE_SIDE_WEST_FENCE_X = (() => {
  const xs = FENCE.treeSide.posts.map((p) => p.x)
  const westmost = Math.min(...xs)
  const run = xs.filter((x) => x < westmost + 5)
  return worldToVeli(Math.max(...run), 0)[0]
})()

/**
 * Usable extent of Veli Ground. The west boundary is the Tree Side fence (see
 * `TREE_SIDE_WEST_FENCE_X`); the east boundary slides ~15 m over the length of
 * the ground and comes from `groundEastEdgeAt`. North and south are the old
 * survey's and are now wider than the land: the water there is
 * `isStandableWithMargin`'s to refuse, not this box's.
 */
const GROUND = { north: 1498, south: 1744, west: TREE_SIDE_WEST_FENCE_X, eastInset: 2.5 } as const

/**
 * Where the trunk actually stands, survey metres. NOT `DEFAULT_CENTER`: that is
 * the frame anchor the world offset is measured from, and the tree has since
 * moved off it (`composition.RAIN_TREE_SHIFT`). Every "round the tree" thing
 * below -- the trunk clearance, the canopy ring, the bazaar annulus -- reads this.
 */
const TRUNK = RAIN_TREE_AT

/** People stand under the crown by choice — it is a rain tree — but not in it. */
const TRUNK_CLEAR = TREE.trunkKeepOut + 1.6

/** Outer edge of the ring of people gathered round the tree. */
const CANOPY_RING = TREE.halfSpread + 7

/**
 * THE BAZAAR STANDS INSIDE THE RING OF PEOPLE ROUND THE TREE.
 *
 * `'canopy'` groups are spread uniformly by area over the annulus from
 * TRUNK_CLEAR to CANOPY_RING — 6.1 m to 41.6 m — and the market's 25 pitches
 * sit between 17.4 m and 37.2 m of the trunk, squarely inside it. Nothing here
 * knew that: the stalls were rebuilt tonight into a packed ring plus a lane
 * running out on a bearing, and a group whose centre landed on a pitch stood
 * its family in the middle of somebody's frame.
 *
 * The shops module publishes the footprints, so this takes them rather than
 * guessing: `stallKeepOut` gives a circle a pitch, 1.58 m for a tarpaulin
 * stall and 2.64 m for an ice cream van.
 *
 * SAME FRAME, NO TRANSFORM. The stalls are absolute Veli survey metres off
 * (294.9, 1576.8), and so is everything in this file — `TREE` here IS that
 * point, and the world offset is applied at the one seam, `offsetX/offsetZ`,
 * exactly as it is for the fort and the canopy posts. A keep-out circle in the
 * wrong frame protects empty ground in silence, so the distance from the trunk
 * to the nearest pitch is asserted in Node and printed, not assumed.
 */
const STALL_KEEP_OUT = stallSites(['veli']).map(stallKeepOut)

/** A person's shoulder, so nobody stands with an arm through a tarpaulin. */
const STALL_BODY = 0.3

/**
 * The annulus the whole bazaar lives in, as distances from the trunk. Two
 * compares reject every candidate that is nowhere near it — the lawn, the dance
 * floor, the promenade, the fort and the ring of people inside the stalls — so
 * the loop over 25 pitches only ever runs for somebody standing among them.
 */
const STALL_FIELD = STALL_KEEP_OUT.reduce(
  (acc, k) => {
    const r = Math.hypot(k.x - TRUNK.x, k.z - TRUNK.z)
    return {
      inner: Math.min(acc.inner, r - k.radius - STALL_BODY),
      outer: Math.max(acc.outer, r + k.radius + STALL_BODY),
    }
  },
  { inner: Infinity, outer: 0 },
)

/**
 * Out of a stall's frame, by the shortest way, or null if the point is clear.
 * Survey metres in and out, like `pushOutOfCanopyPost` beside it.
 */
function pushOutOfStall(x: number, z: number, margin = 0): Vec2 | null {
  const trunk = Math.hypot(x - TRUNK.x, z - TRUNK.z)
  if (trunk < STALL_FIELD.inner - margin || trunk > STALL_FIELD.outer + margin) return null

  for (const k of STALL_KEEP_OUT) {
    const dx = x - k.x
    const dz = z - k.z
    const want = k.radius + STALL_BODY + margin
    const d = Math.hypot(dx, dz)
    if (d >= want) continue
    if (d < 1e-4) {
      // Dead on the pitch: out along the radius from the trunk, which leaves
      // the ring rather than crossing into the pitch next door.
      const ux = trunk > 1e-6 ? (x - TRUNK.x) / trunk : 1
      const uz = trunk > 1e-6 ? (z - TRUNK.z) / trunk : 0
      return [k.x + ux * want, k.z + uz * want]
    }
    const scale = want / d
    return [k.x + dx * scale, k.z + dz * scale]
  }
  return null
}

/**
 * How far outside its family's own footprint a running child's circuit goes.
 * Two shoulders and the distance the runner cuts inside the point it chases.
 */
const DASH_CLEAR = 1

/**
 * The widest circuit any family can end up with, for the placement search,
 * which has to reserve the ground before the slots exist. Asserted in Node
 * against the radius every dasher is actually given.
 */
const DASH_RADIUS_MAX = 4.4

/** Metres of bench per person. The slats run x +-0.86, so three fit. */
const BENCH_PITCH = 0.56
/** Seat height of the park benches: their slats are at y = 0.45. */
const BENCH_SEAT = 0.45
/** Sitting on the grass under the tree. */
const GROUND_SEAT = 0.2

/**
 * How much of ARTICULATED_BUDGET the dance floor may take.
 *
 * The budget is a DEVICE budget — the number of fully articulated figures a
 * mid-range phone can afford — and it used to be spent entirely on the floor,
 * with the other two hundred-odd people articulated as well because nothing
 * counted them. That was affordable while the rest of the crowd was two hundred
 * people standing round a tree. It is not affordable now the promenade is full,
 * and it is the wrong place to spend it: a dancer in a crush twenty rows back
 * is surrounded by moving bodies, and nobody can tell that she is re-posed
 * every ninth frame, whereas a walker at the same refresh rate visibly skates.
 *
 * So the floor keeps the front 200 — which at the default `count` is its front
 * two thirds, every row where you can see individual people — and the remaining
 * 120 go to whoever is nearest the camera elsewhere. The dance-floor contract
 * is satisfied either way: keep the density, cheapen the BACK.
 */
const FLOOR_ARTICULATED_CAP = 200

/* -------------------------------------------------------------------------- */
/* The dance floor's own geometry                                              */
/* -------------------------------------------------------------------------- */

/*
 * THE FLOOR'S SHAPE IS IMPORTED, IN THE RIG'S OWN FRAME.
 *
 * This used to read the trapezoid back off `DANCE_ZONE_POLYGON` by component —
 * `frontX = polygon[0][0]`, `axisZ` from the mean of two z values — on the
 * grounds that deriving it back could not drift. It could, and it did: those
 * four lines are only an identity while the rig's yaw is zero, and reading
 * "x is depth into the floor, z is across it" off a polygon that has since
 * been turned a quarter turn gives a 30 m-wide floor 13 m deep lying at right
 * angles to the real one. Nothing would have thrown; the dancers would simply
 * have stood in a field beside the stage, clamped to the wrong rectangle.
 *
 * `danceZone.FLOOR` is the shape in RIG-LOCAL metres (forward, lateral) and
 * `veliToRig` / `clampOntoDanceFloor` are the transform. There is now one
 * description of the trapezoid in the project and no decomposition anywhere.
 */

/**
 * Closest two dancers' centres may stand, in metres.
 *
 * Shoulders are 0.42 m across, so 0.52 m is a crush you can still breathe in:
 * a tenth of a metre of air between two people standing square on, less when
 * they turn, which is exactly how a packed floor looks. The sampler on its own
 * produced a closest pair of 23.5 mm and 117 pairs inside 0.40 m — invisible
 * from the air, two people in one body from the ground.
 *
 * WHY 0.52 AND NOT MORE. Because it was measured, and the floor's front rows
 * are genuinely close to their jamming density: at 322 dancers the barricade
 * end runs at about 2.1 people per square metre, against a jamming limit of
 * roughly 0.70/sep² = 2.6/m² at this separation. Asking for 0.55 does not get
 * 0.55; it gets a JAM — the relaxation deadlocks at 0.43 and no number of
 * passes moves it, because a local method cannot find the global rearrangement
 * that would fit. 0.52 converges to 0.5197 m in 400 passes and 0.53 reaches
 * only 0.5293 m in three times the work. The result is not monotone in the
 * target, which is the signature of jamming and the reason this paragraph
 * quotes figures instead of reasoning.
 *
 * Turn the dance share up and this holds up to about 1000 on this floor; past
 * that the relaxation does as well as geometry allows and the numeric check
 * reports what it achieved rather than what was asked for.
 */
const DANCER_MIN_SEP = 0.52

/**
 * Relaxation passes. Converges in about 400 on the floor as built, at a
 * measured 32 ms of start-up — the same order as the promenade corridor this
 * module already builds twice. The cap is what stops a silly dance share
 * turning into a silly start-up.
 */
const DANCER_RELAX_PASSES = 500

/** Half a shoulder inside the painted edge of the floor. */
const FLOOR_EDGE_MARGIN = 0.26

/** Keeps a relaxed dancer inside the trapezoid. See `relaxSpacing`. */
function clampToDanceFloor(
  _index: number,
  x: number,
  z: number,
  out: [number, number],
): void {
  const [cx, cz] = clampOntoDanceFloor(x, z, FLOOR_EDGE_MARGIN)
  out[0] = cx
  out[1] = cz
}

/* -------------------------------------------------------------------------- */
/* The player's personal space                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Nobody's centre ever comes closer to the player's than this.
 *
 * The avatar is about 0.34 m across the shoulders and a crowd person 0.42 m, so
 * 0.62 m is two people standing close enough to brush sleeves and no closer. It
 * is a HARD clamp, applied after everything else has had its say, because the
 * one thing that destroys the illusion instantly is a stranger's head coming
 * out of your chest.
 */
const PLAYER_KEEP_OUT = 0.62

/**
 * Inside this, people actively give way — they step aside rather than being
 * moved aside. This is the difference between walking through a crowd and
 * bulldozing one, and it is almost all of the feel.
 */
const PLAYER_YIELD = 1.75

/** Inside this, heads turn and conversations break off. */
const PLAYER_NOTICE = 3.4

/** Fastest a yielding person is moved out of the way, m/s. */
const PLAYER_YIELD_SPEED = 0.95

/** How fast `notice` rises and falls, per second. */
const NOTICE_TRACK = 3.2

/**
 * Furthest the head turns to follow the player, radians. `poseBody` adds
 * `lookYaw` straight onto the head's own yaw with no clamp of its own, so
 * without this somebody behind you would spin their head right round.
 */
const NOTICE_LOOK_LIMIT = 1.15

/** How fast a shoved person walks back to their place, per second. */
const PLAYER_RECOVER = 1.7

/** How long they keep walking back for after the player has stopped pushing. */
const PLAYER_RECOVER_TIME = 1.4

/** Same, for a dancer: a crush closes up faster than a lawn does. */
const DANCER_RECOVER = 2.4

/** How far ahead along the stream a promenade group looks for the player. */
const PLAYER_FLOW_LOOKAHEAD = 9

/** Lateral distance within which a stream group reacts to the player at all. */
const PLAYER_FLOW_LANE = 1.5

/** How far sideways a group tries to shift to get round the player. */
const PLAYER_SIDESTEP = 1.1

/** Lateral clearance a group wants before it will walk past the player. */
const PLAYER_FLOW_CLEAR = 0.95

/** Closest a braking group's anchor comes to the player, along the path. */
const PLAYER_FLOW_GAP = 1.05

/** How fast a group's lateral offset chases its sidestep, per second. */
const SIDESTEP_TRACK = 1.4

/** Extra clearance past which people stop easing off and just walk by. */
const PLAYER_EASE_BAND = 0.8

/** How near they have to be to bother easing off at all. */
const PLAYER_EASE_RANGE = 4

/**
 * Seconds a group will wait behind a player who is standing in its lane before
 * it starts edging past.
 *
 * Without it, a player who walks into a stream and goes to make a cup of tea
 * compresses all fifty-eight groups of that stream into the hundred metres
 * behind them and empties the other five hundred — the exact failure the
 * one-way stream was built to avoid, reintroduced through the front door. With
 * it, the pile-up builds over two or three seconds, which is long enough to
 * read, and then unwinds as people turn sideways and squeeze through. They
 * still cannot pass through the player: PLAYER_KEEP_OUT is not negotiable.
 */
const PLAYER_SQUEEZE = 3.5

/**
 * Closest two PEOPLE'S centres may come while the player is jostling them.
 *
 * Only ever applied to the handful of people inside PLAYER_NOTICE, because the
 * player is the only thing in this world that can push one person into another:
 * everywhere else the spacing is a property of how people were placed, and a
 * crowd-wide separation pass would cost more than the rest of the step put
 * together to fix a problem that does not exist.
 *
 * 0.44 m, which is a shoulder's width and no more — the measured native spacing
 * of the tightest zone that is not the dance floor is 0.36 m between two people
 * in one conversation, so anything larger would quietly re-arrange groups the
 * player merely walked past.
 */
const BODY_SEP = 0.44

/** Post ring radius as a fraction of a canopy's eaves radius. See `structures`. */
const CANOPY_POST_RING = 0.74

/** A canopy post is a 0.095 m pipe; this is its radius plus half a shoulder. */
const CANOPY_POST_CLEAR = 0.32

/**
 * How full the promenade and the lawn are, 0..1, as a function of `phase`.
 *
 * Smoothstep from 0.30 to 1.0 rather than the dance floor's own curve. The
 * floor is almost empty at teatime and a crush by midnight because that is what
 * a dance floor does; Marine Drive has a steady stream of people on it all
 * evening, and emptying it at phase 0 would be a lie about the place.
 */
function eveningFill(phase: number): number {
  const p = phase < 0 ? 0 : phase > 1 ? 1 : phase
  return 0.3 + 0.7 * (p * p * (3 - 2 * p))
}

/**
 * `Group.lane` markers for the zones that stand on a published structure.
 *
 * `lane` is already "which path is this group walking", and on the bridge and
 * the jetty there is exactly one path each, so rather than inventing a second
 * field these reuse it to say WHICH SURFACE the group is on. It matters because
 * the three bridge-side zones do not share a surface: the crossing and the deck
 * parapet are the corridor 2.4 m up, a viewing bay is a balcony outboard of the
 * handrail line, and a bench is on the apron at ground level. Clamping all
 * three into the corridor would drag the benches onto the carriageway.
 */
const BRIDGE_DECK_LANE = 0
const BRIDGE_BAY_LANE = 1
const BRIDGE_BENCH_LANE = 2
const JETTY_DECK_LANE = 0

/**
 * Puts somebody who belongs on a raised structure back on it.
 *
 * Only the four zones that live on one are tested, and only one test each: the
 * lawn does not pay for the bridge. A person shoved off the deck would be left
 * standing on water at deck height — the surface query keeps the last good
 * height precisely so they do not fall, which would turn one wrong position
 * into a person dropping through the world.
 */
function keepOnStructure(agent: Agent, group: Group): void {
  if (group.zone === 'bridge' || group.zone === 'parapet') {
    // Bench sitters and bay watchers are not on the deck corridor: a bay hangs
    // outboard of the handrail line and a bench stands on the apron below, so
    // clamping them into the corridor would drag them onto the carriageway.
    if (group.lane !== BRIDGE_DECK_LANE) return
    const back = pushOntoBridge(agent.x, agent.z)
    if (back) {
      agent.x = back[0]
      agent.z = back[1]
    }
    return
  }
  if (group.zone === 'jetty') {
    const back = pushOntoJetty(agent.x, agent.z)
    if (back) {
      agent.x = back[0]
      agent.z = back[1]
    }
  }
}

/** Writes the height of whatever this person is standing on. */
function surfaceUnder(agent: Agent): void {
  const y = standingSurfaceY(agent.x, agent.z)
  if (y !== null) agent.groundY = y
}

export type Zone =
  /** In front of the decks, facing the rig. The headline. */
  | 'dance'
  /** Under and around the rain tree's crown, heads tipped back. */
  | 'canopy'
  /** The open ground of Veli Ground, outside the crown and the park fence. */
  | 'lawn'
  /** Walking one of the park's real paved walkways. */
  | 'walkway'
  /** Occupying one of the park's published PLAY_ZONES. */
  | 'play'
  /**
   * Walking the Marine Drive promenade, in one of the two counter-flowing
   * streams. NOT the same as 'walkway', which is the park's own short paths
   * beside the tree — these people are 200 m east of the festival, on the
   * surveyed walkway corridor, and they are the bulk of the crowd by length.
   */
  | 'promenade'
  /** Stopped at the promenade's water edge, looking out over the backwaters. */
  | 'railing'
  /**
   * Crossing the bridge: walking the 3.8 m corridor between the handrails,
   * across the deck and the level apron at each end.
   *
   * NOT "2.4 m up, and up a ramp", which is what this said and what navigation
   * believed. The deck is pinned to the sea-wall drop so it meets the
   * promenade flush, which puts the walking surface at world y = 0 and leaves
   * the approaches nothing to climb. Nobody here stands at 2.4 m.
   *
   * Every position is still taken from `bridgeHeightAt`, never from a number
   * written here, which is the only reason this zone survived that correction
   * without moving a single person -- and the reason the crowd has a surface
   * query at all rather than a `groundHeight` that returned zero.
   */
  | 'bridge'
  /**
   * Stopped at the crossing to look at the river and the boats: at the deck's
   * own parapet, and in the viewing bays corbelled off each abutment. This is
   * the client's "people can stand and watch river and boats".
   */
  | 'parapet'
  /** Sitting on one of the overlook benches at the bridge approaches. */
  | 'bench'
  /** Waiting for a boat on the jetty: along the deck, watching the water. */
  | 'jetty'

/**
 * How expensively to animate someone.
 *
 * `cheap` figures still occupy their place in the crowd at full density — they
 * are simply re-posed far less often. The dance-floor contract is explicit that
 * you keep the density and cheapen the BACK, never thin the front: a sparse
 * front row against the barricade is what gives a fake crowd away, and a
 * figure forty metres back updating every ninth frame is invisible.
 */
export type Tier = 'full' | 'cheap'

export type Agent = {
  person: Person
  /** Index into `CrowdWorld.groups`. */
  group: number
  /** World metres, survey frame. */
  x: number
  z: number
  /** World y the person's feet rest on — or their root, if they are carried. */
  groundY: number
  yaw: number
  /** Current ground speed, m/s. Drives the stride frequency. */
  speed: number
  /** Gait cycle position 0..1, integrated from the stride frequency. */
  gaitPhase: number
  /** The behaviour the group has assigned. See `effectiveBehaviour`. */
  behaviour: Behaviour
  /** Metres above the feet of whatever this person is sitting on. */
  seatHeight: number
  lookYaw: number
  lookPitch: number
  /**
   * Dance energy 0..1: `danceIntensityAt` at this spot times the person's own
   * temperament. Constant, because dancers hold their ground.
   */
  intensity: number
  tier: Tier
  /**
   * True for the dance floor. The floor's cheap tier is decided here, by depth
   * from the barricade; everybody else competes for what is left of the
   * articulated budget by DISTANCE TO THE CAMERA, which only the renderer
   * knows. This flag is how the renderer tells the two apart without reaching
   * back through `group` for a zone on every agent, every frame.
   */
  dancer: boolean
  /**
   * Children do not stand politely in formation. A non-zero radius sends this
   * one running circuits round the group at `dashRate` radians a second —
   * which, at 2 m and 1 rad/s, is a 2 m/s trot: a child running, which is what
   * the reference image is full of and what a field of standing figures can
   * never look like.
   */
  dashRadius: number
  dashRate: number
  /** Index of the adult carrying this child, or -1. */
  rideOf: number
  /** Index of the child this adult is carrying, or -1. */
  carrying: number
  /** Formation offset within the group, in the group's own frame. */
  slotX: number
  slotZ: number
  /**
   * The formation slot the group TRAVELS in, kept so it can be got back.
   *
   * A chat circle re-seats everybody on a 0.95 m ring and writes over
   * `slotX`/`slotZ`/`restYaw` to do it. Nothing used to write them back, so a
   * group that had chatted once walked in a ring from then on — and every time
   * it stopped or started, four people crossed through each other rearranging
   * themselves between two formations whose member order did not match.
   */
  baseSlotX: number
  baseSlotZ: number
  baseRestYaw: number
  /** Which way this person faces when standing still, relative to the group. */
  restYaw: number
  /** Comfortable walking speed for this person, m/s. */
  walkSpeed: number
  /**
   * Position in the queue to be rendered at all. On the dance floor this is
   * depth order from the barricade, so thinning always takes from the back.
   */
  rank: number
  visible: boolean
  /**
   * 0..1 — how much of this person's attention the player has.
   *
   * Rises as the player comes inside PLAYER_NOTICE and falls again when they
   * leave, so it is a smoothed presence rather than a flag: at 0.3 a head is
   * half turned, at 1 somebody has stopped talking to look at you. Read by
   * `effectiveBehaviour`, which is why it lives on the agent rather than being
   * recomputed in the renderer — the renderer does not know where the player is
   * and should not have to.
   */
  notice: number
  /**
   * Seconds of recovery still owed after the player pushed this person out of
   * the way.
   *
   * It exists so that the recovery CANNOT fire for any other reason. A standing
   * person has never moved towards their formation slot — that is what standing
   * means — and a group that re-rolls into a chat circle simply re-poses where
   * everybody already is. Spring them towards the new slot instead and four
   * people walk through each other every time the circle re-forms, which was
   * measured at 4 mm the first time this was tried without the timer.
   */
  displaced: number
  /** True while the person is parked as zero-scale instances. */
  parked: boolean
  /**
   * Which detail level this person was last DRAWN at — how many of their parts
   * the renderer wrote matrices for. Renderer bookkeeping, like `parked`: it
   * lives on the agent so that a change of level can force a re-pose, because
   * the parts a level drops have to be parked explicitly and the parts it
   * restores are still sitting at zero scale from when they went. See lod.ts.
   *
   * -1 until the first frame, so the first pose always writes every part.
   */
  detail: number
  /**
   * Bumped when this slot is reused for a different person. The built-in
   * placement never recycles anyone, so it stays at 0; a navigation-backed
   * source mirrors `sim.spawnVersion[id]` into it, and the renderer rewrites
   * that slot's per-instance colours when it changes.
   */
  spawnVersion: number
}

/* -------------------------------------------------------------------------- */
/* THE PLACEMENT SEAM                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Who decides where people stand.
 *
 * The division of labour is deliberate and it is the whole reason this type
 * exists: NAVIGATION OWNS MOVEMENT, THIS MODULE OWNS BODIES. Locomotion on the
 * real street network — routing, walkability, avoidance — belongs to
 * `src/world/navigation`, which does it properly; what lives here is the body
 * model, the gait and the instanced renderer.
 *
 * A placement source owns, and must write every frame:
 *     x, z          world metres, survey frame
 *     yaw           radians, for a model whose forward is +z. Already rate
 *                   limited by the source — do NOT smooth it again here, and
 *                   never derive heading from position deltas.
 *     speed         m/s, including any density slowdown. Drives stride length
 *                   and rate; `strideFrequency` turns it into a cadence.
 *     behaviour     one of the gait names. `animationFor()` in
 *                   navigation/crowdFlow already maps onto exactly this set.
 *     groundY       from the scene, not from any promenade constant.
 *     visible       which people exist this frame (navigation: `activeIds`).
 *     spawnVersion  bumped when a slot is reused for a new person.
 *
 * The body layer owns, and a source must not touch:
 *     person        height, build, clothing, skin, props — all of it
 *     gaitPhase     integrated from speed so the feet never slide
 *     lookYaw/Pitch where the head is pointed within the body's facing
 *     seatHeight    what they are sitting on
 *     intensity     dance energy
 *     tier, parked  renderer bookkeeping
 *     dancer        whether this person competes for the articulated reserve
 *     dashRadius    set for a child running circuits round its family
 *
 * A placement source that drives the promenade itself should leave the
 * `promenade` groups alone or not build them: their anchors are advanced by
 * `stepCrowd` from the walkway corridor, and a source that moved the agents but
 * not the anchors would have everybody snapping back every frame.
 *
 * `simulatedPlacement` below is the built-in implementation. Bridging to the
 * navigation layer means writing one adapter of this shape that copies its
 * arrays across — no surgery through the behaviour code. Call
 * `useCrowdSimulation()` BEFORE the renderer registers its own `useFrame`, and
 * never with a positive priority.
 */
export type CrowdPlacement = {
  /** False until the source can place anybody; the renderer then draws none. */
  readonly ready: boolean
  /** Advance by `dt` and write the owned fields onto `world.agents`. */
  step(world: CrowdWorld, dt: number): void
}

type Group = {
  zone: Zone
  members: number[]
  /** The point the formation is built around; this is what walks. */
  anchorX: number
  anchorZ: number
  /** Where the group was placed; drift is clamped to stay near it. */
  homeX: number
  homeZ: number
  /**
   * Facing as a THREE.JS YAW, not a survey heading. The person model's forward
   * is local +z, and rotation-y sends +z to (sin yaw, 0, cos yaw).
   *
   * Two conversions are needed, and they are NOT the same:
   *   - a park zone publishes a survey heading h (0 = +x east): yaw = PI/2 - h,
   *     the same conversion `buildBench` in veli/park/site uses, and for the
   *     same reason. `-h` is for parts whose forward is local +x.
   *   - `yawTowardsRig` returns a yaw for forward = -z, so: yaw = that + PI.
   */
  facing: number
  speed: number
  state: 'move' | 'hold'
  stateTime: number
  stateDuration: number
  seed: number
  visible: boolean
  /** Fixed 0..1 priority — high values stay out when the density drops. */
  priority: number
  /** Index into PLAY_ZONES, or -1 for anything else. */
  playZone: number
  /**
   * For walkway groups: which lane, how far along it, and which way.
   *
   * Promenade groups reuse `laneT` as their arc length along the promenade and
   * `laneDir` as their direction of travel (+1 northbound towards the bridge),
   * and leave `lane` at -1. The three fields mean the same things — distance
   * along a path and which way round it — so giving them a second set of names
   * would only invite the two from drifting apart.
   */
  lane: number
  laneT: number
  laneDir: number
  /**
   * Lateral offset from the centre of whatever path this group walks.
   *
   * ON THE PROMENADE it is a MAGNITUDE: the side it lands on is
   * `flowU * laneDir`, so keep-left comes out right in both directions and
   * stays right if a group ever turns round. It is also allowed to move — see
   * `flowHome` — so a group can step round the player.
   *
   * ON A PARK LANE it is SIGNED and fixed. The park's lanes are 20-50 m
   * dead-ends walked by patrols that reflect off each end, so two groups on one
   * lane meet repeatedly, and tying the side to the direction of travel would
   * put them both on the same side of it every time they happened to be walking
   * the same way. Measured before this existed: two groups started 0.9 m apart
   * on the north-south spine and walked through each other for five minutes,
   * closest approach 10 mm. A fixed side cannot do that.
   */
  flowU: number
  /**
   * Promenade only: the group immediately ahead in the same stream, or this
   * group's own index when it is the only one. Streams are one-way and nobody
   * overtakes, so this ordering is fixed at build time and the whole
   * car-following model is one subtraction per group per frame.
   */
  flowAhead: number
  /** Promenade only: closest the anchors of this group and its leader may get. */
  flowGap: number
  /**
   * Promenade only: the lateral offset this group was planned on, and the band
   * it may move within.
   *
   * `flowU` is now allowed to move — a group steps sideways to get round the
   * player — so the plan has to be kept somewhere, or the group would never
   * find its way back to the lane it belongs in. `flowLo`/`flowHi` are the band
   * limits for THIS group's widest rank, so a family of four abreast cannot
   * sidestep its outermost member off the paving.
   */
  flowHome: number
  flowLo: number
  flowHi: number
  /**
   * Promenade only: seconds the player has been blocking this group's lane.
   * Past PLAYER_SQUEEZE the group gives up waiting and edges past.
   */
  flowBlock: number
  /**
   * True for the groups that stand on the bridge or the jetty — the only ones
   * whose feet are not on flat ground at y = 0.
   *
   * It exists to keep the surface query OFF the hot path for everybody else.
   * Asking `standingSurfaceY` for all 880 agents every frame measured 0.56 ms —
   * most of it spent telling three hundred promenade walkers that they are not
   * in the backwaters, which they cannot be, because the stream is clamped to
   * the walkway corridor. The invariant is checked exhaustively in node instead
   * (`verify-crowd.mjs` tests every agent on every sampled frame), which is
   * where an invariant belongs: it does not need to be re-proved sixty times a
   * second on a phone.
   */
  onStructure: boolean
}

export type CrowdWorld = {
  agents: Agent[]
  groups: Group[]
  /** 0..1 — thickens the crowd towards midnight. */
  density: number
  /** 0..1 — night factor, passed through from the scene clock. */
  night: number
  /** 0..1 through the evening. Drives both the floor filling and the park emptying. */
  phase: number
  /** `activityAt(phase)` — the park's own shared liveliness number. */
  parkActivity: number
  /** How many dancers are on the floor right now, and how many are articulated. */
  danceVisible: number
  danceArticulated: number
  /** How many promenade walkers and railing watchers are out right now. */
  promenadeVisible: number
  railingVisible: number
  /**
   * Articulated slots left over for everyone who is NOT on the dance floor,
   * after the floor has taken its share of ARTICULATED_BUDGET.
   *
   * The renderer spends this on whoever is nearest the camera and drops the
   * rest to the cheap tier — the same "cheapen the back, never the front" rule
   * the floor follows, except that for a crowd spread over 600 m of promenade
   * "the back" means far from the camera rather than far from the barricade,
   * and only the renderer knows where the camera is.
   */
  articulatedReserve: number
  time: number
  frame: number
  /** Guards the visibility pass so it only runs when its inputs change. */
  appliedDensity: number
  appliedPhase: number
  centerX: number
  centerZ: number
  /** Translation from the surveyed arrangement to wherever `center` put it. */
  offsetX: number
  offsetZ: number
  /** Agents that belong to the dance floor, in depth order from the barricade. */
  danceAgents: number[]
  /**
   * Groups walking the promenade. Held as a list because they are stepped
   * whether or not they are visible — a hidden group in a one-way stream still
   * has to keep moving, or it blocks everybody behind it.
   */
  promenadeGroups: number[]
  /**
   * Patrols on the park's own paved lanes. Held as a list so they can give way
   * to each other where two paths cross — the one place in the park where two
   * moving groups meet head on.
   */
  walkwayGroups: number[]
  /** Scratch for the promenade sampler. Reused, so the step loop allocates nothing. */
  sample: PromenadeSample
  /**
   * Where the player is, if there is one. Resolved once a frame by
   * `updatePlayerPresence` BEFORE the placement steps, so every consumer —
   * this module's avoidance, the renderer's articulation reserve, and any
   * navigation-backed placement that replaces it — reads the same answer.
   *
   * `active` is false by default: a world nobody has walked into behaves
   * exactly as it did before any of this existed.
   */
  player: PlayerPresence
  /** Scratch for projecting the player onto the promenade. Allocates nothing. */
  projection: PromenadeProjection
  /** How many people are giving way to the player right now. Diagnostics. */
  playerYielding: number
  /**
   * Everybody inside PLAYER_NOTICE this frame. Reused between frames and
   * truncated rather than reallocated, so the step still allocates nothing.
   */
  nearPlayer: number[]
}

export type CrowdOptions = {
  count: number
  centerX: number
  centerZ: number
  seed?: number
  /**
   * Shares of `count`. The dance floor gets by far the largest, because it is
   * what the client asked for and what the camera is pointed at. The default
   * share is set so that at the recommended `count` the floor allocates right
   * around ARTICULATED_BUDGET (320) — full density with every dancer still
   * articulated, which is the most people this can show properly. The park's
   * own zones ask for ~190 at full capacity and would otherwise eat the lot.
   */
  danceShare?: number
  parkShare?: number
  /**
   * The Marine Drive promenade. The second largest share, and the one the
   * reference image is most emphatic about: 619 m of walkway with people along
   * all of it. At the default count this is ~300 people in ~115 groups, which
   * works out at one group every 10 m of each stream — a steady flow rather
   * than a crush, which is what the photographs show.
   */
  promenadeShare?: number
  /** People stopped at the promenade railing, looking over the backwaters. */
  railingShare?: number
  /**
   * THE AREAS THAT USED TO BE DESERTED, and the client's note that every area
   * should have people in it.
   *
   * Measured at the shipping seed before these existed: nobody at all on the
   * bridge, nobody on the jetty, and eight people within thirty metres of the
   * crossing — all of them promenade walkers who happened to be near its foot.
   *
   * The budget comes OUT OF THE PROMENADE rather than off the dance floor. The
   * walkway was compacted from 619 m to 193 m when the site shrank, and the
   * promenade's old 30% share put 264 people on it: 1.4 people per metre of
   * path, which is a crush and not a stroll. These three shares are what that
   * over-provision pays for.
   */
  bridgeShare?: number
  overlookShare?: number
  jettyShare?: number
  /** People sitting on the promenade's own seven benches. */
  benchShare?: number
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** Shortest signed angle from `from` to `to`. */
function angleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2)
  if (d > Math.PI) d -= Math.PI * 2
  if (d < -Math.PI) d += Math.PI * 2
  return d
}

/**
 * The surface a person's feet rest on.
 *
 * It used to return 0 with a comment promising a terrain sampler one day. That
 * was honest while every single person stood on flat surveyed ground, and it
 * became a bug the day the crowd was asked to cross the bridge: the deck is
 * 2.4 m up, and a walker on it at y = 0 is wading through the channel with
 * their head at deck level.
 *
 * `null` from the query means there is nothing to stand on there at all —
 * water, or off the end of the terrain square. At BUILD time that is a rejected
 * candidate; at STEP time it must never happen, so `surfaceUnder` keeps the
 * last good height rather than dropping somebody to zero, and the numeric check
 * asserts it never happens at all.
 */
function groundHeight(x: number, z: number): number {
  return standingSurfaceY(x, z) ?? 0
}

/**
 * Is this survey point somewhere a free-roaming person may stand? Inside the
 * ground, outside the trunk, off the dance floor (which is head-counted
 * separately) and outside the park fence — the park is entered through its
 * gates and filled from PLAY_ZONES, not wandered into.
 */
/**
 * Clearance the park's adventure fort needs, as its own module asks for it.
 *
 * The fort is the one thing inside the park a person can walk INTO: 11 m by
 * 10 m of towers, bridge and two tube slides, published as a union of three
 * plan rectangles with `distanceToFort` to measure against them. `isInsidePark`
 * does not know about it, so nothing else in this file would have stopped a
 * walker crossing it.
 */
const FORT_CLEAR = 0.5

/**
 * THE SIX SHADE CANOPIES ARE NOT KEPT OUT OF, DELIBERATELY.
 *
 * Their roofs are overhead and their posts stand on a 0.74 * radius ring, so
 * only the posts are solid and walking under a shelter is the point of it. The
 * park sized every `shelter-*` zone at `radius - 1.1`, which puts its furthest
 * slot 0.67 m inside the nearest post, and the park's paths were measured
 * against the post rings too. So it was checked rather than assumed: over five
 * simulated minutes the closest any visible agent came to a post ring was
 * 1.11 m, and the nearest a path passes one is 2.10 m. Blocking the canopies as
 * discs — which is what `distanceToCanopy` would do, since it measures to the
 * eaves — would make six shelters impassable to fix a problem that is not there.
 *
 * Re-check it if the canopies move. The probe is six lines: step the crowd and
 * track `min |hypot(x - canopy.x, z - canopy.z) - canopy.radius * 0.74|` over
 * every visible agent. `distanceToCanopy` is the wrong tool for it, and that is
 * the only reason this note is longer than the code would have been.
 */

/**
 * Pushes a point in SURVEYED VELI coordinates out of the fort, if it is in it.
 *
 * `distanceToFort` gives a distance and not a direction, so the escape vector
 * comes from a central difference on it. Two extra distance evaluations, and
 * only for a point that is actually inside — which, measured over six simulated
 * minutes, is none of them. It is here because "none of them today" and "none
 * of them after the park moves a path" are different statements.
 */
function pushOutOfFort(x: number, z: number): Vec2 | null {
  const d = distanceToFort(x, z)
  if (d >= FORT_CLEAR) return null
  const h = 0.25
  const gx = distanceToFort(x + h, z) - distanceToFort(x - h, z)
  const gz = distanceToFort(x, z + h) - distanceToFort(x, z - h)
  const len = Math.hypot(gx, gz)
  if (len < 1e-6) {
    // Dead centre of the core, where the distance field is flat: shove west,
    // which is the short way out of every one of the three rectangles.
    return [x - (FORT_CLEAR + 6.6), z]
  }
  const step = FORT_CLEAR - d + 0.05
  return [x + (gx / len) * step, z + (gz / len) * step]
}

/**
 * Pushes a point in SURVEYED VELI coordinates off a shade canopy's post, if it
 * is standing in one.
 *
 * The canopies themselves are walk-under and are deliberately NOT kept out of —
 * see the long note above. Their posts are another matter, and they only became
 * reachable when the player arrived: nothing steers towards them, so the only
 * way to be inside one is to have been pushed there, which is precisely what
 * the player can now do.
 *
 * Cheap because of the ring test: a point has to be within a post's radius of
 * the 0.74 * radius ring before any post arithmetic happens at all, so the
 * middle of a shelter and the lawn around it both cost one hypot per canopy and
 * stop there. Only called for somebody the player has actually shoved.
 *
 * The post angles are `structures.ts`'s own: i/sides of a turn, offset by half
 * a step so a post lands on each corner of the hexagon rather than each face.
 */
function pushOutOfCanopyPost(x: number, z: number): Vec2 | null {
  for (const canopy of CANOPIES) {
    const dx = x - canopy.x
    const dz = z - canopy.z
    const ring = canopy.radius * CANOPY_POST_RING
    const r = Math.hypot(dx, dz)
    if (r < 1e-6) continue
    if (Math.abs(r - ring) > CANOPY_POST_CLEAR) continue

    const step = (Math.PI * 2) / canopy.sides
    const base = step / 2
    const nearest = Math.round((Math.atan2(dz, dx) - base) / step)
    const angle = base + nearest * step
    const px = canopy.x + Math.cos(angle) * ring
    const pz = canopy.z + Math.sin(angle) * ring
    const ox = x - px
    const oz = z - pz
    const d = Math.hypot(ox, oz)
    if (d >= CANOPY_POST_CLEAR) continue
    if (d < 1e-4) {
      // Dead on the post: out along the ring's own radius, which is away from
      // the shelter's middle and therefore never into another post.
      return [px + Math.cos(angle) * CANOPY_POST_CLEAR, pz + Math.sin(angle) * CANOPY_POST_CLEAR]
    }
    const scale = CANOPY_POST_CLEAR / d
    return [px + ox * scale, pz + oz * scale]
  }
  return null
}

function isOpenGround(x: number, z: number, margin = 1): boolean {
  if (z < GROUND.north + margin || z > GROUND.south - margin) return false
  if (x < GROUND.west + margin || x > groundEastEdgeAt(z) - GROUND.eastInset - margin) return false
  if (Math.hypot(x - TRUNK.x, z - TRUNK.z) < TRUNK_CLEAR + margin) return false
  if (isOnDanceFloor(x, z)) return false
  // `margin` of clearance, so nobody stands with a shoulder through the fence.
  // Tested BEFORE the fort, which is inside the park and costs ten times as
  // much to measure against: the placement search runs this tens of thousands
  // of times and almost every candidate is out of the park already.
  if (isInsidePark(x, z, -margin)) return false
  // `margin` and not the group's radius, for the same reason the fort takes it:
  // this is the anchor, and a family of five reaches 1.7 m past it. A metre of
  // slack covers the common case and the pitches are not so tightly packed that
  // the rest matters — measured at every seed below.
  if (pushOutOfStall(x, z, margin) !== null) return false
  return distanceToFort(x, z) >= FORT_CLEAR + margin
}

/* -------------------------------------------------------------------------- */
/* Walkway lanes                                                               */
/* -------------------------------------------------------------------------- */

type Lane = {
  points: readonly Vec2[]
  /** Cumulative distance to each point. */
  cum: number[]
  length: number
  /**
   * The stretch of this lane a patrol may actually use, as distances along it.
   *
   * The park's paths SERVE its play zones, which means they run right up to
   * them: the north-south spine passes inside four of them and the east-west
   * path starts inside the main gate's own zone. A patrol walking the whole
   * lane therefore walks through a queue, measured at 0.02 m between a patrol
   * and a child waiting for the slide. Found by probing the lane against
   * `PLAY_ZONES` rather than written down, for the same reason
   * `promenadeFlowWindow` probes the walkway: move a zone and this moves with
   * it, instead of silently reinstating the defect.
   */
  from: number
  to: number
}

/**
 * Clear air a patrol keeps between its widest rank and a play zone's edge: the
 * 1.3 m half width of a four-abreast group plus a shoulder.
 */
const ZONE_CLEAR = 1.6

/** A lane with less usable stretch than this is not worth patrolling. */
const MIN_PATROL = 5

/**
 * How close two patrols get at a junction before one of them waits.
 *
 * The park's lanes CROSS — the north-south spine and the east-west path meet at
 * (322.3, 1577) — and a lateral keep-left offset cannot help two groups meeting
 * at right angles. Measured without this: 0.14 m between members of two
 * patrols, in the middle of the junction, every time they happened to arrive
 * together. Giving way is cheaper than routing: ten patrols is a hundred
 * squared distances a frame and it reads as somebody stopping to let you past,
 * which is what the junction wants anyway.
 */
const JUNCTION_CLEAR = 3.3

/**
 * The park's real paved routes, measured once. Translation preserves length, so
 * these tables stay valid whatever `center` does; the offset is added when a
 * point is sampled.
 */
const LANES: readonly Lane[] = PARK_WALKWAYS.map((points) => {
  const cum = [0]
  let total = 0
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    cum.push(total)
  }
  const lane: Lane = { points, cum, length: total, from: 0, to: total }

  // The longest run of this lane that is clear of every published play zone.
  let best = { from: 0, to: 0 }
  let run = -1
  const step = 0.25
  for (let t = 0; t <= total + 1e-9; t += step) {
    const point = sampleLane(lane, Math.min(t, total))
    let clear = true
    for (const zone of PLAY_ZONES) {
      const dx = point.x - zone.center[0]
      const dz = point.z - zone.center[2]
      const reach = zone.radius + ZONE_CLEAR
      if (dx * dx + dz * dz < reach * reach) {
        clear = false
        break
      }
    }
    if (clear) {
      if (run < 0) run = t
      if (t - run > best.to - best.from) best = { from: run, to: t }
    } else {
      run = -1
    }
  }
  // Half a step of probe resolution back off each end of the run.
  lane.from = Math.min(best.from + step, total)
  lane.to = Math.max(best.to - step, lane.from)
  return lane
})

/** Lanes with enough clear stretch to be worth a patrol. */
const PATROL_LANES: readonly number[] = LANES.reduce<number[]>((list, lane, index) => {
  if (lane.to - lane.from >= MIN_PATROL) list.push(index)
  return list
}, [])

/**
 * Clear air a free-roaming group keeps between its own radius and the paving.
 *
 * It has to cover what BOTH sides can do after placement, not just where they
 * start: a lawn group's anchor drifts up to 1.5 m (see `clampNear`) and a
 * patrol's widest rank reaches 1.3 m off its anchor on top of a 0.54 m lane
 * offset. Three metres is that sum, and at 0.7 m — the first value tried — a
 * canopy group and a patrol still closed to 0.03 m.
 */
const LANE_CLEAR = 3.0

/**
 * Is this WORLD point far enough off the Marine Drive walkway for a group that
 * does not belong on it?
 *
 * Veli Ground's east boundary and the walkway corridor TOUCH in this
 * composition — the ground runs to x 43 in world metres and the walkway's
 * centreline passes within a few metres of it — so the lawn, whose disc reaches
 * 136 m from the trunk, genuinely overlaps the promenade. Measured once the
 * lawn was being pushed east by the other keep-outs: a lawn group 0.04 m from a
 * walker and a canopy group 0.06 m from another. `promenadeSpotIsClear` does
 * not catch it, because it tests buildings and water and the pavement is
 * neither.
 *
 * Build time only — it scans all 310 stations.
 */
function clearOfPromenade(x: number, z: number, radius: number, out: PromenadeProjection): boolean {
  const path = promenadePath()
  const want = path.limit + radius + 0.6
  // Most of Veli Ground is nowhere near the walkway, and the placement search
  // asks this tens of thousands of times, so the bounding-box bound is the
  // answer for almost every call.
  projectOntoPromenade(path, x, z, out, want)
  return out.off > want
}

/** Plan distance from a survey point to the nearest paved park lane. */
function distanceToLane(x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY
  for (const lane of LANES) {
    const points = lane.points
    for (let i = 1; i < points.length; i++) {
      const ax = points[i - 1][0]
      const az = points[i - 1][1]
      const ex = points[i][0] - ax
      const ez = points[i][1] - az
      const len2 = ex * ex + ez * ez
      let t = len2 > 1e-12 ? ((x - ax) * ex + (z - az) * ez) / len2 : 0
      if (t < 0) t = 0
      else if (t > 1) t = 1
      const d = Math.hypot(x - (ax + ex * t), z - (az + ez * t))
      if (d < best) best = d
    }
  }
  return best
}

/** Point and tangent `t` metres along a lane, in survey coordinates. */
function sampleLane(lane: Lane, t: number): { x: number; z: number; yaw: number } {
  const clamped = clamp(t, 0, lane.length)
  let i = 1
  while (i < lane.cum.length - 1 && lane.cum[i] < clamped) i++
  const a = lane.points[i - 1]
  const b = lane.points[i]
  const span = lane.cum[i] - lane.cum[i - 1]
  const f = span > 0.001 ? (clamped - lane.cum[i - 1]) / span : 0
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  return {
    x: a[0] + dx * f,
    z: a[1] + dz * f,
    // atan2(dx, dz) is the yaw whose local +z points along the tangent.
    yaw: Math.atan2(dx, dz),
  }
}

/* -------------------------------------------------------------------------- */
/* Behaviour tables                                                            */
/* -------------------------------------------------------------------------- */

/** Behaviours a free-roaming group picks from when it stops. */
const HOLD_BEHAVIOURS: Record<
  'canopy' | 'lawn' | 'walkway' | 'promenade' | 'railing' | 'bridge' | 'parapet' | 'bench' | 'jetty',
  ReadonlyArray<Behaviour>
> = {
  // Under the lit crown, most people are looking up at it.
  canopy: ['filming', 'filming', 'idle', 'selfie', 'chat', 'sparkler', 'sit', 'watch'],
  // The lawn is where families spread out. Sitting is weighted heavily on
  // purpose: a lawn of people all standing up reads as a queue, not a picnic.
  lawn: ['sit', 'sit', 'sit', 'chat', 'chat', 'selfie', 'idle', 'sparkler', 'filming', 'eat'],
  walkway: ['chat', 'selfie', 'idle'],
  // Promenade groups walk; this only fires if one is ever stopped.
  promenade: ['chat', 'selfie', 'idle'],
  // At the railing everybody is looking the same way — out over the water.
  railing: ['watch', 'watch', 'watch', 'filming', 'selfie', 'chat', 'idle', 'sparkler'],
  // Bridge groups walk; this only fires if one stops to let somebody past.
  bridge: ['watch', 'chat', 'filming', 'idle'],
  // At the parapet and in the bays: watching the river and the boats on it,
  // which is what the client asked these people to be doing. Weighted harder
  // towards watching than the promenade railing is — you do not climb onto a
  // bridge to stand with your back to the view.
  parapet: ['watch', 'watch', 'watch', 'filming', 'filming', 'selfie', 'chat'],
  // Benches are for sitting on. `assignHoldBehaviours` puts anybody in a long
  // wrap back on their feet, as it does at the park's own benches.
  bench: ['sit'],
  // Waiting for a boat: a lot of standing about, some of it impatient, and
  // people watching the ones already alongside.
  jetty: ['idle', 'idle', 'watch', 'watch', 'chat', 'chat', 'filming', 'eat', 'selfie'],
}

/** Behaviours for each kind of published play zone. */
const PLAY_BEHAVIOURS: Record<PlayZone['kind'], ReadonlyArray<Behaviour>> = {
  queue: ['idle', 'idle', 'chat'],
  watch: ['watch', 'watch', 'watch', 'chat', 'filming'],
  seat: ['sit'],
  gate: ['walk', 'idle', 'eat', 'chat', 'bargain'],
}

/**
 * Comfortable walking speed. Adults settle around 1.35 m/s, children have to
 * trot to keep up and still fall behind, and the elderly are slower.
 */
function comfortableSpeed(rng: Rng, archetype: Archetype): number {
  switch (archetype) {
    case 'child':
      return 1.05 + rng() * 0.25
    case 'elder':
      return 0.78 + rng() * 0.22
    case 'teen':
      return 1.25 + rng() * 0.3
    default:
      return 1.18 + rng() * 0.3
  }
}

/* -------------------------------------------------------------------------- */
/* Build                                                                       */
/* -------------------------------------------------------------------------- */

type Build = {
  rng: Rng
  agents: Agent[]
  groups: Group[]
  offsetX: number
  offsetZ: number
}

type SlotFn = (m: number, size: number, rng: Rng) => { x: number; z: number; rest: number }

type GroupSpec = {
  zone: Zone
  size: number
  anchorX: number
  anchorZ: number
  facing: number
  playZone?: number
  lane?: number
  laneT?: number
  slots?: SlotFn
  forceChild?: boolean
  /** Dancers never walk and never re-form, so their group holds forever. */
  frozen?: boolean
  /** Overrides the random thinning priority. See `streamPriority`. */
  priority?: number
  /** Promenade: lateral offset magnitude, direction of travel, leader, gap. */
  flowU?: number
  laneDir?: number
  flowAhead?: number
  flowGap?: number
  /** Promenade: how far `flowU` may travel when stepping round the player. */
  flowLo?: number
  flowHi?: number
  /**
   * How many of this group's children run circuits instead of standing in
   * formation. Lawn and canopy only — nobody lets a child loose in a crush.
   */
  dashers?: number
}

/** Adds one group of `size` people at an anchor, and returns its index. */
function addGroup(build: Build, spec: GroupSpec): number {
  const { rng, agents, groups } = build
  const index = groups.length
  const flowing = spec.zone === 'promenade'
  const walking = spec.zone === 'walkway' || flowing

  groups.push({
    zone: spec.zone,
    members: [],
    anchorX: spec.anchorX,
    anchorZ: spec.anchorZ,
    homeX: spec.anchorX,
    homeZ: spec.anchorZ,
    facing: spec.facing,
    speed: 0.78 + rng() * 0.5,
    state: walking ? 'move' : 'hold',
    stateTime: rng() * 8,
    // A frozen group's timer never fires, so it never re-rolls or drifts. A
    // promenade group's never fires either: the streams flow continuously and
    // a group that stopped dead would dam the hundred behind it.
    stateDuration:
      spec.frozen || flowing
        ? Number.POSITIVE_INFINITY
        : walking
          ? 12 + rng() * 16
          : 8 + rng() * 14,
    seed: rng(),
    visible: true,
    priority: spec.priority ?? rng(),
    playZone: spec.playZone ?? -1,
    lane: spec.lane ?? -1,
    laneT: spec.laneT ?? 0,
    laneDir: spec.laneDir ?? (rng() < 0.5 ? 1 : -1),
    flowU: spec.flowU ?? 0,
    flowAhead: spec.flowAhead ?? index,
    flowGap: spec.flowGap ?? 0,
    flowHome: spec.flowU ?? 0,
    flowLo: spec.flowLo ?? spec.flowU ?? 0,
    flowHi: spec.flowHi ?? spec.flowU ?? 0,
    flowBlock: 0,
    onStructure:
      spec.zone === 'bridge' ||
      spec.zone === 'parapet' ||
      spec.zone === 'bench' ||
      spec.zone === 'jetty',
  })

  const group = groups[index]
  let carrier = -1

  /**
   * How far apart this group stands, shoulder to shoulder. ONE roll for the
   * whole group, not one per member: rolled per member, a pair came out at
   * `(m - 0.5) * p0` and `(m + 0.5) * p1` with independent p, which for the two
   * members of a couple is a gap of `(p0 + p1) / 2` — measured at 0.31 m, two
   * people sharing a torso. A group-wide pitch cannot do that, and it is also
   * what a group actually is: everybody in it keeps the same spacing.
   */
  const abreastPitch = 0.66 + rng() * 0.18

  for (let m = 0; m < spec.size; m++) {
    const archetype: Archetype =
      spec.forceChild && m === spec.size - 1 ? 'child' : pickArchetype(rng)
    // Appearance is generated once at a fixed festive setting rather than from
    // the live night value: the crowd must not re-roll its wardrobe every time
    // the sky colour shifts, so the caps and phones are simply always there and
    // the renderer dims the lit parts by `night` instead.
    const person = createPerson(rng, archetype, { night: 0.9, festive: 0.6 })

    let slot: { x: number; z: number; rest: number }
    if (spec.slots) {
      slot = spec.slots(m, spec.size, rng)
    } else {
      // A shallow arc abreast of the anchor, which is how small groups
      // genuinely walk — not in single file.
      const across = (m - (spec.size - 1) / 2) * abreastPitch
      slot = {
        x: across,
        z: -Math.abs(across) * 0.3 - rng() * 0.35,
        rest: (rng() - 0.5) * 0.5,
      }
    }

    const agentIndex = agents.length
    const cos = Math.cos(spec.facing)
    const sin = Math.sin(spec.facing)
    const x = spec.anchorX + slot.x * cos + slot.z * sin
    const z = spec.anchorZ - slot.x * sin + slot.z * cos

    agents.push({
      person,
      group: index,
      x,
      z,
      groundY: groundHeight(x, z),
      yaw: spec.facing + slot.rest,
      speed: 0,
      gaitPhase: rng(),
      behaviour: 'idle',
      seatHeight: 0,
      lookYaw: 0,
      lookPitch: 0,
      intensity: 0,
      tier: 'full',
      dancer: spec.zone === 'dance',
      dashRadius: 0,
      dashRate: 0,
      rideOf: -1,
      carrying: -1,
      slotX: slot.x,
      slotZ: slot.z,
      baseSlotX: slot.x,
      baseSlotZ: slot.z,
      baseRestYaw: slot.rest,
      restYaw: slot.rest,
      walkSpeed: comfortableSpeed(rng, archetype),
      rank: m,
      visible: true,
      notice: 0,
      displaced: 0,
      parked: false,
      detail: -1,
      spawnVersion: 0,
    })
    group.members.push(agentIndex)

    if (archetype !== 'child' && carrier < 0 && rng() < 0.3) carrier = agentIndex
  }

  // Roughly one family in ten has a child up on a parent's shoulders — a
  // silhouette you can read right across the ground. Not in the park or on the
  // floor, where the head-count is published per place and a rider would double
  // up (and nobody carries a child into a crush in front of a speaker stack).
  if (
    (spec.zone === 'canopy' || spec.zone === 'lawn' || spec.zone === 'walkway') &&
    carrier >= 0 &&
    rng() < 0.32
  ) {
    const child = group.members.find(
      (i) => agents[i].person.body.archetype === 'child' && agents[i].rideOf < 0,
    )
    if (child !== undefined) {
      agents[child].rideOf = carrier
      agents[carrier].carrying = child
    }
  }

  // Children let off the leash. A circuit radius and an angular rate is the
  // whole model: the existing slot-chasing steering does the rest, so a dasher
  // costs two multiplies a frame and still gets a proper running gait out of
  // `strideFrequency` because its speed is real.
  if (spec.dashers) {
    let left = spec.dashers
    // How far the furthest STANDING member of this family sits from its anchor,
    // measured off the slots that were just handed out rather than guessed from
    // the size: that is what the circuit has to clear, and it is the one number
    // a formula would get wrong the day somebody changes the formation.
    let reach = 0
    for (const i of group.members) {
      const agent = agents[i]
      if (agent.rideOf >= 0) continue
      const r = Math.hypot(agent.slotX, agent.slotZ)
      if (r > reach) reach = r
    }
    for (const i of group.members) {
      if (left <= 0) break
      const agent = agents[i]
      if (agent.person.body.archetype !== 'child') continue
      if (agent.rideOf >= 0 || agent.carrying >= 0) continue
      // Circuits at 0.6-0.85 rad/s: a child's trot to a flat-out run. Capped
      // below by the radius so a small circle is slow.
      //
      // THE CIRCUIT CLEARS THE FORMATION, and it is sized off that formation
      // rather than off a constant. A flat floor of 2.4 m was fitted to a family
      // of FIVE, about 1.7 m across its widest rank; a family of six reaches
      // 2.22 m, so a 2.72 m circuit swept through a parent standing there —
      // measured at 0.2285 m, twice over three seconds, every lap. (The earlier
      // 1.8 m floor was worse still, at 0.10 m.) DASH_CLEAR is the shoulder of
      // each of them plus the ~0.4 m the runner cuts INSIDE its own circle,
      // because it chases that point on a spring and corners inside it.
      agent.dashRadius = Math.max(2.4, reach + DASH_CLEAR) + rng() * 0.8
      agent.dashRate = (0.6 + rng() * 0.25) * (rng() < 0.5 ? 1 : -1)
      // STARTED ON THE CIRCUIT, not in the formation. A dasher's slot is a
      // point going round a 2.4-3.2 m circle, and `addGroup` had just stood it
      // shoulder to shoulder with its parents in the middle of that circle — so
      // on the first half second of the scene every dasher sprinted outwards
      // straight through its own family, measured at 0.15 m. Putting it where
      // its circuit starts costs four lines and the first frame is correct.
      const circuitAngle = agent.person.seed * 6.2831853
      const circuitX = Math.cos(circuitAngle) * agent.dashRadius
      const circuitZ = Math.sin(circuitAngle) * agent.dashRadius
      const facingCos = Math.cos(spec.facing)
      const facingSin = Math.sin(spec.facing)
      agent.slotX = circuitX
      agent.slotZ = circuitZ
      agent.baseSlotX = circuitX
      agent.baseSlotZ = circuitZ
      agent.x = spec.anchorX + circuitX * facingCos + circuitZ * facingSin
      agent.z = spec.anchorZ - circuitX * facingSin + circuitZ * facingCos
      agent.groundY = groundHeight(agent.x, agent.z)

      // The dasher has to be able to keep up with the point it is chasing, or
      // it trails behind the circle instead of running round it.
      agent.walkSpeed = Math.max(agent.walkSpeed, Math.abs(agent.dashRate) * agent.dashRadius + 0.5)
      left--
    }
  }

  /**
   * A group walks at the pace of its slowest member.
   *
   * This matters far more on the promenade than it did in the park. A park lane
   * group reflects at each end, so a grandmother who cannot keep up with the
   * anchor is pulled back past her a moment later; a one-way stream just leaves
   * her 600 m behind, walking on the spot at the end of a rubber band. The
   * anchor is the group, so the anchor takes the slowest pace.
   */
  if (group.members.length > 0) {
    let slowest = Number.POSITIVE_INFINITY
    for (const i of group.members) {
      const agent = agents[i]
      // A carried child's own speed is irrelevant; it goes where the adult goes.
      if (agent.rideOf >= 0) continue
      if (agent.dashRadius > 0) continue
      if (agent.walkSpeed < slowest) slowest = agent.walkSpeed
    }
    if (Number.isFinite(slowest)) group.speed = slowest * (0.9 + rng() * 0.08)
  }

  return index
}

/** Scatters slots over a disc with a sunflower spiral, so they never collide. */
function discSlots(radius: number): SlotFn {
  return (m, size, rng) => {
    const golden = 2.39996
    const r = radius * Math.sqrt((m + 0.5) / Math.max(1, size))
    const a = m * golden + rng() * 0.2
    return { x: Math.cos(a) * r, z: Math.sin(a) * r, rest: (rng() - 0.5) * 0.45 }
  }
}

/**
 * Wraps a slot function so no slot lands inside the adventure fort.
 *
 * `queue-play-fort` is the case this exists for: it is a 1.9 m queue whose
 * centre sits 0.55 m off the fort's matting, because that is where people
 * queueing for the tube slide genuinely stand. A fifth of its disc therefore
 * falls inside the structure.
 *
 * The slot is PUSHED OUT along the fort's distance gradient, not shrunk towards
 * the zone centre. Shrinking would be two lines shorter and would pile the
 * whole queue onto a single point 0.55 m from the matting, trading one defect
 * for a worse one; pushing out leaves the queue spread along the face of the
 * fort, which is what a queue looks like.
 *
 * Doing it HERE and not in the step loop matters: a position corrected every
 * frame is fought by the steering pulling the person back to a slot that is
 * still inside the wall, and the two settle into a buzz half in the structure.
 * Measured before this existed: one agent 0.35 m inside a 0.5 m keep-out,
 * permanently. Fix the slot and there is nothing to fight.
 */
function clearOfFort(base: SlotFn, centreX: number, centreZ: number, facing: number): SlotFn {
  const cos = Math.cos(facing)
  const sin = Math.sin(facing)
  return (m, size, rng) => {
    const slot = base(m, size, rng)
    const wx = centreX + slot.x * cos + slot.z * sin
    const wz = centreZ - slot.x * sin + slot.z * cos
    const escape = pushOutOfFort(wx, wz)
    if (!escape) return slot
    const dx = escape[0] - centreX
    const dz = escape[1] - centreZ
    // Inverse of the rotation above: [[c, s], [-s, c]] inverts to [[c, -s], [s, c]].
    return { x: dx * cos - dz * sin, z: dx * sin + dz * cos, rest: slot.rest }
  }
}

/** A line of seats along the group's local x — which is along the bench. */
const benchSlots: SlotFn = (m, size, rng) => ({
  x: (m - (size - 1) / 2) * BENCH_PITCH,
  z: 0.02,
  rest: (rng() - 0.5) * 0.2,
})

/**
 * Fills the floor in front of the decks.
 *
 * Placement comes from `sampleDanceFloorPoint`, which is front-biased the way a
 * real crowd packs and is already verified to land inside the park polygon.
 * Everyone is then sorted by depth so that `rank` runs from the barricade
 * backwards: thinning for density, and dropping to the cheap tier past
 * ARTICULATED_BUDGET, both take from the back and leave the front row intact.
 *
 * One group holds the whole floor, with `facing` zero so the slot rotation is
 * the identity and each dancer's own yaw lives in `restYaw`. Dancers hold their
 * ground, so the group is frozen: no state machine, no anchor drift, no chance
 * of a chat circle forming in the middle of the crush.
 */
function allocateDanceFloor(build: Build, budget: number, world: number[]): void {
  if (budget <= 0) return
  const { rng, offsetX, offsetZ } = build

  const xs = new Float64Array(budget)
  const zs = new Float64Array(budget)
  for (let i = 0; i < budget; i++) {
    const [x, z] = sampleDanceFloorPoint(rng)
    xs[i] = x
    zs[i] = z
  }

  // THE ONE THING THE SAMPLER CANNOT DO. `sampleDanceFloorPoint` draws
  // independent points, and independent points clump: measured straight off it,
  // 117 pairs of dancers stood inside 0.40 m of each other and the closest two
  // were 23.5 mm apart — two people wearing one body. It never mattered while
  // the floor was only ever seen from 150 m up. See ./spacing.ts for why this
  // relaxes the samples rather than rejecting them.
  relaxSpacing(xs, zs, budget, DANCER_MIN_SEP, DANCER_RELAX_PASSES, clampToDanceFloor)

  type Spot = { x: number; z: number }
  const spots: Spot[] = []
  for (let i = 0; i < budget; i++) spots.push({ x: xs[i], z: zs[i] })
  // Front of the floor first, so the articulated budget is spent on the crush
  // at the barricade. BY DEPTH INTO THE RIG'S FRAME, not by world x: that used
  // to be `a.x - b.x`, which is the same ordering only while the rig faces
  // east, and silently became "sorted west to east across the floor" the
  // moment it was turned. Sorted AFTER the relaxation, because relaxing a
  // crush against the barricade is exactly the operation that moves people
  // back a row.
  spots.sort((a, b) => veliToRig(a.x, a.z).forward - veliToRig(b.x, b.z).forward)

  const centre = DANCE_ZONE_CENTRE
  const group = addGroup(build, {
    zone: 'dance',
    size: budget,
    anchorX: centre[0] + offsetX,
    anchorZ: centre[1] + offsetZ,
    facing: 0,
    frozen: true,
    slots: (m, _size, r) => {
      const spot = spots[m]
      return {
        x: spot.x - centre[0],
        z: spot.z - centre[1],
        // Everyone faces the decks. `yawTowardsRig` is given for forward = -z,
        // and this model's forward is +z, so it needs half a turn added.
        // Someone with their back to the decks ruins the shot instantly.
        rest: yawTowardsRig(spot.x, spot.z) + Math.PI + (r() - 0.5) * 0.22,
      }
    },
  })

  // Energy gradients away from the speakers, times the person's own appetite
  // for it. Teenagers go harder than grandparents, wherever they stand.
  for (let m = 0; m < build.groups[group].members.length; m++) {
    const index = build.groups[group].members[m]
    const agent = build.agents[index]
    const spot = spots[m]
    const archetype = agent.person.body.archetype
    const temperament =
      archetype === 'teen' ? 1.15 : archetype === 'child' ? 1.0 : archetype === 'elder' ? 0.55 : 0.92
    agent.intensity = clamp(
      danceIntensityAt(spot.x, spot.z) * temperament * (0.8 + agent.person.seed * 0.4),
      0.12,
      1,
    )
    // restYaw already carries the absolute heading, since facing is zero.
    agent.yaw = agent.restYaw
    world.push(index)
  }
}

/* -------------------------------------------------------------------------- */
/* The promenade                                                               */
/* -------------------------------------------------------------------------- */

/** Shoulder-to-shoulder pitch for people walking abreast. */
const ABREAST_PITCH = 0.72
/** Gap between the ranks of a group that is too big to walk abreast. */
const RANK_PITCH = 0.95

/** Arc length a group occupies along the promenade, behind its anchor. */
function groupDepth(rows: number): number {
  return (rows - 1) * RANK_PITCH + 0.55
}

/**
 * Thinning priority for the k-th group along a stream: the radical-inverse
 * (van der Corput) sequence in base 2.
 *
 * Groups are hidden when their priority is above the threshold, and a RANDOM
 * priority thins a 550 m stream unevenly — measured, at phase 0 it left some
 * 50 m stretches with twenty people in them and others with none, which is
 * precisely the "the promenade is never empty anywhere along it" failure this
 * whole exercise is about. The radical inverse has the property that for ANY
 * threshold the chosen subset is spread evenly over the indices, so thinning
 * the stream takes every other group, then every fourth, and the flow stays
 * even along its whole length at every hour of the evening.
 */
function streamPriority(k: number): number {
  let bits = k + 1
  let result = 0
  let denominator = 0.5
  while (bits > 0) {
    if (bits & 1) result += denominator
    denominator *= 0.5
    bits >>= 1
  }
  return result
}

/** Group sizes as they come: mostly pairs and families, a few people alone. */
function rollGroupSize(rng: Rng, remaining: number, max = 7): number {
  const roll = rng()
  const size =
    roll < 0.14 ? 1 : roll < 0.42 ? 2 : roll < 0.7 ? 3 : roll < 0.9 ? 4 : 5 + Math.floor(rng() * 2)
  return Math.max(1, Math.min(size, remaining, max))
}

type FlowGroup = {
  s: number
  size: number
  rows: number
  perRow: number
  /** Lateral offset magnitude; the side comes from the stream's direction. */
  flowU: number
  /** Band limits for this group's widest rank — how far it may step aside. */
  flowLo: number
  flowHi: number
}

/**
 * Fills the Marine Drive promenade with two counter-flowing streams.
 *
 * WHY STREAMS AND NOT PATROLS. The park's lanes are walked by groups that
 * bounce off each end, which is fine for a 40 m path and wrong for a 600 m one:
 * groups accumulate wherever they turn round, and over a few minutes both ends
 * grow a knot of people while the middle thins out. A one-way stream that wraps
 * from the far end back to the start keeps the distribution flat forever, and
 * it is also what a promenade looks like — two rivers of people passing each
 * other, keeping left, with the view on the left going south.
 *
 * WHY NOBODY WALKS THROUGH ANYBODY. Within a stream nobody overtakes: each
 * group's speed is capped by the gap to the group ahead, which is exactly how
 * pedestrians behave and has the useful side effect that the ordering fixed at
 * build time is the ordering forever. Between streams, the lateral band plan in
 * ./promenade.ts keeps 0.70 m of clear air. So the only way two people can
 * reach each other is inside one group, where the slots are 0.72 m apart.
 *
 * The wrap is the one visible artifact: a group vanishes at one end and appears
 * at the other. Those two points are 555 m apart and the renderer culls at 320,
 * so seeing both at once means standing within 320 m of each, in which case the
 * nearer is 270 m away, four pixels tall, and inside the fog.
 */
function allocatePromenade(build: Build, people: number): void {
  if (people <= 0) return
  const { rng } = build
  const path = promenadePath()
  const bands = promenadeBands(path)
  const window = promenadeFlowWindow(path)
  const span = window.to - window.from
  if (span < 20) return

  const sample = createPromenadeSample()

  // Northbound gets the wider band — the southbound side shares its half of the
  // corridor with the people standing at the railing — so it gets more people.
  const northPeople = Math.round(people * 0.54)
  const streams: { dir: number; people: number; innerMag: number; outerMag: number }[] = [
    { dir: 1, people: northPeople, innerMag: bands.northInner, outerMag: bands.northOuter },
    { dir: -1, people: people - northPeople, innerMag: -bands.southInner, outerMag: -bands.southOuter },
  ]

  for (const stream of streams) {
    if (stream.people <= 0) continue
    const width = stream.outerMag - stream.innerMag
    const perRow = Math.max(1, Math.floor(width / ABREAST_PITCH) + 1)

    const plan: FlowGroup[] = []
    let placed = 0
    while (placed < stream.people) {
      const size = rollGroupSize(rng, stream.people - placed)
      const rows = Math.ceil(size / perRow)
      const front = Math.min(size, perRow)
      // Centre the widest rank inside the band, then let the rest of the band
      // decide how far off the middle of the corridor this group walks.
      const halfRank = ((front - 1) / 2) * ABREAST_PITCH
      const lo = stream.innerMag + halfRank
      const hi = stream.outerMag - halfRank
      const flowU = hi > lo ? lo + rng() * (hi - lo) : (stream.innerMag + stream.outerMag) / 2
      plan.push({ s: 0, size, rows, perRow, flowU, flowLo: lo, flowHi: hi })
      placed += size
    }

    const n = plan.length
    const pitch = span / n
    // The widest gap any pair in this stream will be asked to keep.
    let maxGap = 0
    for (const g of plan) maxGap = Math.max(maxGap, groupDepth(g.rows) + 0.9)
    // Jitter breaks the regularity of a strict pitch without ever letting two
    // neighbours start closer than the gap their car-following rule will hold.
    const jitter = Math.max(0, Math.min(0.3 * pitch, (pitch - maxGap) / 2))
    for (let k = 0; k < n; k++) {
      plan[k].s = window.from + (k + 0.5) * pitch + (rng() - 0.5) * 2 * jitter
    }

    const first = build.groups.length
    for (let k = 0; k < n; k++) {
      const g = plan[k]
      // The leader: the next group along in the direction of travel, wrapping
      // round the ring. `flowAhead` is a global group index.
      const aheadK = stream.dir > 0 ? (k + 1) % n : (k - 1 + n) % n
      const leader = plan[aheadK]
      samplePromenade(path, g.s, sample)
      const u = g.flowU * stream.dir
      const tangentYaw = Math.atan2(sample.tx, sample.tz)

      addGroup(build, {
        zone: 'promenade',
        size: g.size,
        anchorX: sample.x + sample.nx * u,
        anchorZ: sample.z + sample.nz * u,
        // Local +z is the direction of travel, so local +x lands on the
        // landward normal times the direction — which is what makes the slot
        // arithmetic below side-correct for both streams at once.
        facing: stream.dir > 0 ? tangentYaw : tangentYaw + Math.PI,
        // Thinned evenly along the stream, never in random patches.
        priority: streamPriority(k),
        laneDir: stream.dir,
        laneT: g.s,
        flowU: g.flowU,
        flowAhead: n === 1 ? first : first + aheadK,
        flowGap: groupDepth(leader.rows) + 0.9,
        // How far this group may step sideways to get round the player: its own
        // band, already inset by its widest rank's half width.
        flowLo: g.flowHi > g.flowLo ? g.flowLo : g.flowU,
        flowHi: g.flowHi > g.flowLo ? g.flowHi : g.flowU,
        slots: (m, _size, r) => {
          const row = Math.floor(m / g.perRow)
          const inRow = m - row * g.perRow
          const rowCount = Math.min(g.perRow, g.size - row * g.perRow)
          const across = (inRow - (rowCount - 1) / 2) * ABREAST_PITCH
          // Clamped in BAND MAGNITUDE, not in group-local x: the band is a
          // property of the corridor, and this is the one place the two frames
          // have to be reconciled.
          const mag = clamp(g.flowU + across, stream.innerMag, stream.outerMag)
          return {
            x: mag - g.flowU,
            z: -row * RANK_PITCH - (r() - 0.5) * 0.18,
            rest: (r() - 0.5) * 0.14,
          }
        },
      })
    }
  }
}

/**
 * People at the water's edge: the row leaning on the railing with their backs
 * to the promenade, which is in every photograph of Marine Drive ever taken and
 * was the single clearest thing missing from our render.
 *
 * They stand in the outermost 0.5 m of the clear corridor. They are NOT at the
 * railing itself: the walkway reserves everything from 3.5 m out to the rail at
 * 5.8 m for its lamp posts, palms and benches, and a person placed out there
 * would be standing inside a lamp post. From the camera the difference is
 * two and a half metres; from the furniture module's point of view it is the
 * difference between a contract kept and a contract broken.
 */
function allocateRailing(build: Build, people: number): void {
  if (people <= 0) return
  const { rng } = build
  const path = promenadePath()
  const bands = promenadeBands(path)
  const window = promenadeFlowWindow(path)
  const span = window.to - window.from
  if (span < 20) return

  const sample = createPromenadeSample()
  const RAIL_PITCH = 0.85
  const centre = (bands.railInner + bands.railOuter) / 2

  const plan: { s: number; size: number }[] = []
  let placed = 0
  while (placed < people) {
    // Four is as many as stand together at a railing before the group breaks up.
    const size = rollGroupSize(rng, people - placed, 4)
    plan.push({ s: 0, size })
    placed += size
  }

  const n = plan.length
  const pitch = span / n
  let maxSpan = 0
  for (const g of plan) maxSpan = Math.max(maxSpan, (g.size - 1) * RAIL_PITCH + 1.1)
  const jitter = Math.max(0, Math.min(0.3 * pitch, (pitch - maxSpan) / 2))

  for (let k = 0; k < n; k++) {
    const g = plan[k]
    g.s = window.from + (k + 0.5) * pitch + (rng() - 0.5) * 2 * jitter
    samplePromenade(path, g.s, sample)
    addGroup(build, {
      zone: 'railing',
      size: g.size,
      // Recorded so that a watcher the player leans on can be put back on the
      // paving rather than into the backwaters. Railing groups never walk, so
      // nothing else reads it.
      laneT: g.s,
      anchorX: sample.x + sample.nx * centre,
      anchorZ: sample.z + sample.nz * centre,
      // Forward is the water, which is the negative of the landward normal.
      // That puts local +x along the tangent, so the slots below spread people
      // ALONG the railing rather than into it.
      facing: Math.atan2(-sample.nx, -sample.nz),
      // Thinned evenly along the railing, never in random patches.
      priority: streamPriority(k),
      slots: (m, size, r) => ({
        x: (m - (size - 1) / 2) * RAIL_PITCH + (r() - 0.5) * 0.12,
        // Local +z is waterward, so this nudges people in and out of the
        // 0.5 m rail band without ever leaving it.
        z: (r() - 0.5) * 0.4,
        rest: (r() - 0.5) * 0.3,
      }),
    })
  }
}

/* -------------------------------------------------------------------------- */
/* The crossing, the overlooks and the jetty                                   */
/* -------------------------------------------------------------------------- */

/**
 * People crossing the bridge.
 *
 * TWO LANES OF ONE, not a promenade. The clear deck is 3.8 m between the
 * handrails, so a group is at most two abreast and walks 0.95 m off the
 * centreline — keep-left, which going north (towards -z) is the WEST side,
 * because facing north puts east on your right.
 *
 * Groups patrol: they walk to the far ramp foot, turn round and come back, the
 * same model the park's own paths use. A one-way stream would need somewhere
 * for people to disappear to, and the far bank is 30 m of terrain with nothing
 * on it. Turning round at the end of a footbridge is also simply what visitors
 * to a festival crossing do.
 */
function allocateBridge(build: Build, people: number): void {
  if (people <= 0) return
  const { rng } = build
  const inset = 1.6
  const from = inset
  const to = BRIDGE_WALK.length - inset
  const span = to - from
  if (span < 8) return

  const plan: { size: number; dir: 1 | -1 }[] = []
  let placed = 0
  // Three is as many as walk abreast-and-behind on a deck this narrow before
  // the group is longer than the span.
  while (placed < people) {
    const size = rollGroupSize(rng, people - placed, 3)
    plan.push({ size, dir: plan.length % 2 === 0 ? 1 : -1 })
    placed += size
  }

  // Spread over the whole crossing, alternating direction, so the deck reads as
  // two-way traffic from the first frame rather than filling from one end.
  for (let k = 0; k < plan.length; k++) {
    const g = plan[k]
    const t = from + ((k + 0.5) / plan.length) * span
    const at = sampleBridgeWalk(t)
    // Keep-left: northbound (dir +1, towards -z) on the west side.
    const flowU = g.dir > 0 ? -BRIDGE_WALK.laneOffset : BRIDGE_WALK.laneOffset
    addGroup(build, {
      zone: 'bridge',
      size: g.size,
      anchorX: at.x + flowU,
      anchorZ: at.z,
      facing: g.dir > 0 ? Math.PI : 0,
      lane: BRIDGE_DECK_LANE,
      laneT: t,
      laneDir: g.dir,
      flowU,
      /**
       * SINGLE FILE, and it is the deck that decides that, not a style
       * preference. 3.8 m of clear width has to hold two lanes of traffic AND
       * the people standing at both parapets, who are 1.58 m off the centreline
       * with 0.21 m of shoulder: that leaves 1.37 m a side, and a pair walking
       * abreast at the usual 0.66 m pitch needs 1.54 m of it. Two abreast was
       * measured brushing the watchers; in file nobody is within 0.3 m of
       * anybody they do not know.
       */
      slots: (m, _size, r) => ({
        x: (r() - 0.5) * 0.08,
        z: -m * 0.95,
        rest: (r() - 0.5) * 0.2,
      }),
    })
  }
}

/**
 * People stopped at the crossing to watch the river: at the deck's parapet, in
 * the viewing bays, and on the benches at the approaches.
 *
 * EVERY POSITION COMES FROM A PUBLISHED CONTRACT. The bays and benches are the
 * overlook module's own site plan — it is building them while this is being
 * written, which is exactly why nothing here re-derives where they are — and
 * the deck parapet is `BRIDGE_NAV`'s own clear width. The three are allocated
 * in that order because that is their order of quality: a bay is a balcony
 * built to stand in, a bench is a seat facing the water, and the deck parapet
 * is a place you stop on your way past.
 */
function allocateOverlooks(build: Build, people: number): void {
  if (people <= 0) return
  const { rng } = build
  let left = people

  /* ---- the benches: two to a bench, facing the water ------------------- */
  for (const bench of overlookBenches()) {
    if (left <= 0) break
    const size = Math.min(left, 1 + (rng() < 0.75 ? 1 : 0))
    addGroup(build, {
      zone: 'bench',
      size,
      anchorX: bench.x,
      anchorZ: bench.z,
      // The module publishes the direction the sitter LOOKS; the body model's
      // forward is local +z, so this is that direction as a yaw.
      facing: Math.atan2(bench.view[0], bench.view[1]),
      lane: BRIDGE_BENCH_LANE,
      // Along the seat, which is local x once the group faces the view.
      slots: (m, groupSize, r) => ({
        x: (m - (groupSize - 1) / 2) * 0.62,
        z: (r() - 0.5) * 0.06,
        rest: (r() - 0.5) * 0.35,
      }),
    })
    left -= size
  }

  /* ---- the viewing bays ------------------------------------------------ */
  const bays = bayViewSpots()
  for (let i = 0; i < bays.length && left > 0; i++) {
    const spot = bays[i]
    addGroup(build, {
      zone: 'parapet',
      size: 1,
      anchorX: spot.x,
      anchorZ: spot.z,
      facing: spot.yaw,
      lane: BRIDGE_BAY_LANE,
    })
    left -= 1
  }

  /* ---- the deck parapet ------------------------------------------------ */
  // Spread along the span by stepping through the spot list, which is already
  // interleaved left/right and ordered from the south end.
  const spots = bridgeParapetSpots()
  for (let i = 0; i < spots.length && left > 0; i++) {
    const spot = spots[i]
    const size = Math.min(left, 1 + (rng() < 0.55 ? 1 : 0))
    addGroup(build, {
      zone: 'parapet',
      size,
      anchorX: spot.x,
      anchorZ: spot.z,
      facing: spot.yaw,
      lane: BRIDGE_DECK_LANE,
      // Shoulder to shoulder ALONG the rail: facing is across the deck, so
      // local x runs along the span.
      slots: (m, groupSize, r) => ({
        x: (m - (groupSize - 1) / 2) * 0.72,
        z: (r() - 0.5) * 0.1,
        rest: (r() - 0.5) * 0.28,
      }),
    })
    left -= size
  }
}

/**
 * People at the jetty: waiting for a boat, watching the ones already alongside,
 * and walking the deck.
 *
 * The spots come from the jetty module's own footprint test — generated off its
 * published axis and filtered by `inJettyFootprint` — so a pier that changes
 * shape takes its passengers with it. One group in four walks the deck instead
 * of standing on it, because a landing stage where nobody is moving reads as a
 * photograph of a queue.
 */
function allocateJetty(build: Build, people: number): void {
  if (people <= 0) return
  const { rng } = build
  const spots = jettyWaitingSpots()
  if (spots.length === 0) return
  let left = people

  // Walk the spot list from the shore outwards, taking every spot in turn, so
  // the deck fills evenly instead of crowding the head.
  for (let i = 0; i < spots.length && left > 0; i++) {
    const spot = spots[i]
    const size = Math.min(left, rollGroupSize(rng, left, 4))
    addGroup(build, {
      zone: 'jetty',
      size,
      anchorX: spot.x,
      anchorZ: spot.z,
      facing: spot.yaw,
      lane: -1,
      // Abreast at the rail, looking out over the water.
      slots: (m, groupSize, r) => ({
        x: (m - (groupSize - 1) / 2) * 0.68,
        z: (r() - 0.5) * 0.3,
        rest: (r() - 0.5) * 0.4,
      }),
    })
    left -= size
  }

  /* ---- and a couple of groups walking out along it --------------------- */
  const walkers = Math.min(6, Math.max(2, Math.round(people * 0.22)))
  let budget = walkers
  for (let k = 0; budget > 0 && k < 4; k++) {
    const size = Math.min(budget, 1 + Math.floor(rng() * 2))
    const dir: 1 | -1 = k % 2 === 0 ? 1 : -1
    const t = JETTY_WALK.from + ((k + 0.5) / 4) * (JETTY_WALK.to - JETTY_WALK.from)
    const at = sampleJettyWalk(t)
    // KEEP TO A SIDE. Everybody at flowU = 0 put the outbound and the inbound
    // walkers on one centreline, and two groups met head on at 0.000 m before
    // the give-way rule was fixed. Half a metre each way is also what people do
    // on a 6 m pier whose edges are lined with other people's backs.
    const flowU = dir > 0 ? -JETTY_WALK.laneOffset : JETTY_WALK.laneOffset
    const lx = JETTY_WALK.uz
    const lz = -JETTY_WALK.ux
    addGroup(build, {
      zone: 'jetty',
      size,
      anchorX: at.x + lx * flowU,
      anchorZ: at.z + lz * flowU,
      facing: dir > 0 ? at.yaw : at.yaw + Math.PI,
      lane: JETTY_DECK_LANE,
      laneT: t,
      laneDir: dir,
      flowU,
      slots: (m, groupSize, r) => ({
        x: (m - (groupSize - 1) / 2) * 0.66,
        z: (r() - 0.5) * 0.2,
        rest: (r() - 0.5) * 0.18,
      }),
    })
    budget -= size
  }
}

/**
 * Builds the crowd. Group sizes follow what you actually see at Veli Ground on
 * the 31st: a lot of families of four or five, pairs of friends, and relatively
 * few people on their own.
 */
export function createCrowd(options: CrowdOptions): CrowdWorld {
  const rng = createRng(options.seed ?? 8311)
  const offsetX = options.centerX - DEFAULT_CENTER[0]
  const offsetZ = options.centerZ - DEFAULT_CENTER[1]
  const build: Build = { rng, agents: [], groups: [], offsetX, offsetZ }
  const danceAgents: number[] = []

  /* ---- the dance floor, first call on the budget ------------------------ */
  allocateDanceFloor(
    build,
    Math.round(options.count * (options.danceShare ?? 0.366)),
    danceAgents,
  )

  /**
   * Where a group has already been put, and how much room it takes.
   *
   * THE LAWN AND THE CANOPY RING HAD NO MUTUAL SEPARATION AT ALL. Every group
   * reject-sampled a spot against the boundary, the trunk, the fence and the
   * fort — and against nothing else, including the forty groups already
   * standing there and the forty-seven zones the park publishes. On an open
   * lawn that is usually fine and occasionally not: measured, two canopy groups
   * were placed 0.07 m apart, which is two families standing inside one another
   * for as long as the scene runs. It is the same defect as the dance floor's,
   * in a place nobody thought to look because the lawn is big.
   *
   * The radius is a GROUP's radius, not a person's: a family of five is nearly
   * three metres across and a group with a child running circuits is as wide as
   * the circuit.
   */
  const placedGroups: { x: number; z: number; r: number }[] = []
  const groupRadius = (size: number, dash: number): number =>
    Math.max(0.85 + (size - 1) * 0.45, dash > 0 ? dash + 0.6 : 0)
  const clearOfPlacedGroups = (x: number, z: number, r: number): boolean => {
    for (const other of placedGroups) {
      const dx = x - other.x
      const dz = z - other.z
      const reach = r + other.r
      if (dx * dx + dz * dz < reach * reach) return false
    }
    return true
  }

  /* ---- the fenced play park, from its own published contract ------------ */
  // Head-count comes straight from `zonePopulation`, which is the park's
  // purpose-built per-zone curve. We deliberately do NOT fit a second busyness
  // curve on top of it — see the warning in playZones.ts.
  // SPREAD OVER EVERY ZONE, in proportion to capacity, rather than filling them
  // in declaration order until the budget runs out. The park published 37 zones
  // when this was written and publishes 47 now, and filling in order would have
  // packed the first dozen to capacity and left the six new shade shelters and
  // the three fort-watching zones with nobody in them at all — the newest and
  // most conspicuous things in the park, empty.
  const parkPeople = Math.round(options.count * (options.parkShare ?? 0.09))
  let parkCapacity = 0
  for (const zone of PLAY_ZONES) parkCapacity += zone.capacity
  const parkFill = parkCapacity > 0 ? Math.min(1, parkPeople / parkCapacity) : 0
  const parkBudget = build.agents.length + parkPeople
  for (let zi = 0; zi < PLAY_ZONES.length && build.agents.length < parkBudget; zi++) {
    const zone = PLAY_ZONES[zi]
    // At least one person wherever the park says anybody fits: a zone the park
    // bothered to publish should not read as closed.
    const share = zone.capacity > 0 ? Math.max(1, Math.round(zone.capacity * parkFill)) : 0
    const want = Math.min(zone.capacity, share, parkBudget - build.agents.length)
    if (want <= 0) continue

    /**
     * ...UNLESS THERE IS NOTHING TO STAND ON.
     *
     * The `zz < PARK_NORTH_LIMIT` guard that used to sit here is GONE, and the
     * comment it carried said to delete it the day the park's own site file
     * held the line. That day has come: the park has moved across the canal
     * onto Land 2 and is nowhere near the water the bridge's move flooded. The
     * guard was also a one-way test — "anything up-frame of the channel's south
     * bank is in the river" — which on the far bank condemns the WHOLE park,
     * every zone of it, and would have emptied it silently.
     *
     * What is left is the general test, which was always the better one: the
     * surface. `isStandableWithMargin` asks the composed world — terrain square
     * and water polygons — whether a person fits here, so a zone over water is
     * still skipped wherever the water is, and the head-count it would have
     * taken goes to the zones that are on dry land.
     */
    const zx = zone.center[0] + offsetX
    const zz = zone.center[2] + offsetZ
    if (!isStandableWithMargin(zx, zz, Math.max(0.6, zone.radius))) continue

    addGroup(build, {
      zone: 'play',
      size: want,
      anchorX: zone.center[0] + offsetX,
      anchorZ: zone.center[2] + offsetZ,
      // Survey heading -> three.js yaw for a model whose forward is local +z.
      facing: Math.PI / 2 - zone.facing,
      playZone: zi,
      slots: clearOfFort(
        zone.kind === 'seat' ? benchSlots : discSlots(Math.max(0.5, zone.radius - 0.35)),
        zone.center[0],
        zone.center[2],
        Math.PI / 2 - zone.facing,
      ),
      // A queue for the swings is mostly children; a bench is mostly not.
      forceChild: zone.kind === 'queue',
    })
    // The park's zones are placed groups too. Registering them is what keeps a
    // family on the lawn from being put down against a queue on the other side
    // of the fence — measured at 0.32 m before this line existed.
    placedGroups.push({
      x: zone.center[0] + offsetX,
      z: zone.center[2] + offsetZ,
      r: Math.max(0.85, zone.radius),
    })
  }

  /* ---- the Marine Drive promenade --------------------------------------- */
  // Absolute world metres, straight off the walkway module's own corridor. This
  // is the one block that does not take `offsetX/offsetZ`: see ./promenade.ts.
  allocatePromenade(build, Math.round(options.count * (options.promenadeShare ?? 0.24)))
  allocateRailing(build, Math.round(options.count * (options.railingShare ?? 0.068)))

  /* ---- the crossing, the overlooks and the jetty ------------------------- */
  // Also absolute world metres, and for the same reason: the bridge and the
  // pier are the composition's, not the Veli cluster's, so `center` does not
  // move them. Allocated AFTER the promenade because they are the ends of it —
  // the bridge is where it arrives and the jetty is a spur off it — and their
  // head-counts are small and fixed rather than a share of what is left.
  allocateBridge(build, Math.round(options.count * (options.bridgeShare ?? 0.03)))
  allocateOverlooks(build, Math.round(options.count * (options.overlookShare ?? 0.026)))
  allocateJetty(build, Math.round(options.count * (options.jettyShare ?? 0.032)))

  /* ---- everybody else, round the tree and across the ground ------------- */
  // Hands out the park's paved lanes one at a time rather than at random. See
  // the note where it is spent.
  let laneCursor = Math.floor(rng() * LANES.length)
  let lawnFamilies = 0
  const promenadeProbe = createPromenadeProjection()
  while (build.agents.length < options.count) {
    const remaining = options.count - build.agents.length
    const size = rollGroupSize(rng, remaining)

    // The lawn now takes the biggest share of what is left. The reference image
    // has people spread right across the open ground, and the old 32% of a much
    // smaller remainder put roughly forty of them on 30,000 square metres.
    const zoneRoll = rng()
    // ONE PATROL PER LANE. Two of them on one 2 m path meet head on and have
    // nowhere to go: measured, a three and a six walking the spine ended up
    // 1.25 m apart along it with 0.13 m between their nearest members, and no
    // lateral offset that fits on the paving can separate two formations that
    // wide. The park publishes nine lanes worth patrolling, so the tenth
    // would-be patrol joins the lawn instead.
    const zone: Zone =
      zoneRoll < 0.36
        ? 'canopy'
        : zoneRoll < 0.86 || laneCursor >= PATROL_LANES.length
          ? 'lawn'
          : 'walkway'

    if (zone === 'walkway') {
      // LANES ROUND-ROBIN, NOT AT RANDOM. Ten lanes and ten patrols chosen
      // independently put five of them on the north-south spine, two of those
      // 0.9 m apart and walking the same way — which is two groups occupying one
      // another for as long as the scene runs. A cursor guarantees one patrol
      // per lane up to the lane count, and past it pairs start half a lane apart
      // on OPPOSITE sides of the paving, so they pass.
      const lane = PATROL_LANES[laneCursor % PATROL_LANES.length]
      const round = Math.floor(laneCursor / PATROL_LANES.length)
      laneCursor++
      const usable = LANES[lane].to - LANES[lane].from
      const laneT =
        LANES[lane].from + ((round * 0.5 + 0.18 + rng() * 0.14) % 1) * usable
      // Signed and fixed for the life of the group, and paired with the
      // direction of travel so that two patrols on one lane start on opposite
      // sides walking opposite ways — they pass, rather than meeting.
      const laneDir = round % 2 === 0 ? 1 : -1
      const flowU = laneDir * (0.42 + rng() * 0.12)
      const at = sampleLane(LANES[lane], laneT)
      addGroup(build, {
        zone,
        size,
        anchorX: at.x + Math.cos(at.yaw) * flowU + offsetX,
        anchorZ: at.z - Math.sin(at.yaw) * flowU + offsetZ,
        // The step derives `facing` from `laneDir`, so the initial placement has
        // to agree with it. It did not: every southbound patrol was built facing
        // north, and on the first frame the whole formation mirrored and its
        // members walked through each other getting to their new slots.
        facing: laneDir > 0 ? at.yaw : at.yaw + Math.PI,
        lane,
        laneT,
        laneDir,
        flowU,
        // TWO ABREAST AT MOST. The park's paths are 2 m wide; the default
        // formation puts the whole group shoulder to shoulder, which for a six
        // is 4.2 m of people on 2 m of paving — most of them walking on the
        // grass, through whatever is standing on it. Deeper ranks are also
        // simply what a group does on a footpath.
        slots: (m, groupSize, r) => {
          const perRow = 2
          const row = Math.floor(m / perRow)
          const inRow = m - row * perRow
          const rowCount = Math.min(perRow, groupSize - row * perRow)
          return {
            x: (inRow - (rowCount - 1) / 2) * 0.68,
            z: -row * 0.88 - (r() - 0.5) * 0.14,
            rest: (r() - 0.5) * 0.24,
          }
        },
      })
      // Registered so the lawn and the canopy ring keep out of a patrol's
      // starting formation. The patrol then walks away along its lane, which is
      // paving nobody else is placed on.
      placedGroups.push({
        x: at.x + offsetX,
        z: at.z + offsetZ,
        r: groupRadius(size, 0),
      })
      continue
    }

    // A group with a child running circuits needs room for the circuit, so it
    // is placed with a wider margin off the fence, the trunk and the boundary.
    //
    // COUNTED, NOT ROLLED. `rng() < 0.42` is the same thing in expectation and
    // it is a lottery in practice: on the scene's own default seed it came up
    // zero for all eleven eligible families, so the one thing the reference
    // photographs are fullest of — children tearing round their parents — was
    // missing from the build everybody actually sees. Two families in every
    // five, in order, cannot do that at any seed.
    const eligible = zone === 'lawn' && size >= 3
    if (eligible) lawnFamilies++
    const dashers = eligible && lawnFamilies % 5 < 2 ? 1 : 0
    const margin = dashers > 0 ? 4.2 : 1

    // A LEGAL SPOT, in two tiers.
    //
    // Tier one is everything the ground itself insists on: inside the boundary,
    // off the trunk, out of the dance floor, outside the park fence, clear of
    // the fort, off the park's paving and off the Marine Drive walkway. A group
    // that breaks any of these is standing somewhere there is no ground, or in
    // the path of people who walk through that spot all evening.
    //
    // Tier two is separation from the groups already placed, which is a
    // preference and not a law: if the ground runs out, two families standing
    // close is a far smaller defect than one standing on the walkway. So the
    // first tier-one spot found is kept as a fallback and tier two is allowed
    // to go on failing.
    const radius = groupRadius(size, dashers > 0 ? DASH_RADIUS_MAX : 0)
    let x = 0
    let z = 0
    let ok = false
    let fallbackX = 0
    let fallbackZ = 0
    let haveFallback = false

    const legalHere = (): boolean =>
      // ON GROUND THAT EXISTS, first, because it is the only one of these tests
      // whose failure cannot be seen from the camera until somebody is already
      // ankle-deep in the backwaters. `isOpenGround` below knows the surveyed
      // Veli boundary and nothing about the composed site's water, and the
      // composition has moved twice since it was written.
      isStandableWithMargin(x + offsetX, z + offsetZ, radius + 0.4) &&
      // `isOpenGround` works in the surveyed Veli frame; the city's footprints,
      // the backwaters and the walkway are in the composed world frame, so those
      // tests have to be made after the offset. Nothing on Veli Ground is built
      // on today, but "today" is exactly how a crowd ends up standing in a wall
      // later.
      // Cheapest first: the lane and the walkway are a handful of segment
      // projections, while the ground test ends in the fort's distance field.
      distanceToLane(x, z) > radius + LANE_CLEAR &&
      clearOfPromenade(x + offsetX, z + offsetZ, radius, promenadeProbe) &&
      isOpenGround(x, z, margin) &&
      // OFF THE PAVING. The park's lanes are walked by patrols that pass up and
      // down them all evening, and a family placed on one is walked through for
      // as long as the scene runs — measured at 0.03 m between a canopy group
      // and a patrol. Nothing else keeps them apart, because a patrol's anchor
      // moves and no placement-time separation can see where it will be. So the
      // lawn keeps off the path instead.
      promenadeSpotIsClear(x + offsetX, z + offsetZ)

    const tryHere = (): void => {
      // Separation first, because it is ninety squared distances against the
      // several microseconds `legalHere` spends in the fort's distance field and
      // the backwaters' polygons. Once a fallback has been found, a candidate
      // that fails separation does not need to be tested for legality at all,
      // which is what keeps the sweep below affordable.
      const spaced = clearOfPlacedGroups(x + offsetX, z + offsetZ, radius)
      if (!spaced && haveFallback) return
      if (!legalHere()) return
      if (!haveFallback) {
        fallbackX = x
        fallbackZ = z
        haveFallback = true
      }
      if (spaced) ok = true
    }

    for (let tries = 0; tries < 40 && !ok; tries++) {
      const angle = rng() * Math.PI * 2
      const reach =
        zone === 'canopy'
          ? lerp(TRUNK_CLEAR, CANOPY_RING, Math.sqrt(rng()))
          : lerp(CANOPY_RING, CANOPY_RING + 95, Math.sqrt(rng()))
      x = TRUNK.x + Math.cos(angle) * reach
      z = TRUNK.z + Math.sin(angle) * reach
      tryHere()
    }

    if (!ok) {
      // Random darts have run out. Sweep the whole ground on a sunflower
      // spiral instead — deterministic, so a crowd that fails here is the same
      // crowd on every reload, and it covers the ground rather than one arc of
      // it. The earlier version walked due east from the trunk, which on this
      // composition walks straight onto the Marine Drive pavement.
      for (let k = 0; k < 240 && !ok; k++) {
        const reach = TRUNK_CLEAR + 3 + Math.sqrt((k + 0.5) / 240) * 92
        const angle = k * 2.39996
        x = TRUNK.x + Math.cos(angle) * reach
        z = TRUNK.z + Math.sin(angle) * reach
        tryHere()
      }
    }

    if (!ok) {
      if (haveFallback) {
        x = fallbackX
        z = fallbackZ
      } else {
        // Nowhere on 30,000 square metres passed tier one, which means the
        // ground, the park or the walkway has moved and this module has not
        // been told. The open lawn 20 m west of the frame anchor (`TREE`) is
        // the one spot that is clear of all three by construction — the park
        // fence starts at x 318 and the walkway is 50 m further east again — so
        // the crowd is wrong rather than broken, and visibly so, on camera from
        // the centre it was asked for.
        //
        // WAS "ten metres east of the trunk", which was this same spot while
        // the trunk stood 30 m west of the anchor. The trunk has since moved
        // onto the west ground (`RAIN_TREE_AT`, survey x 231, 3 m up-frame),
        // where ten metres east of it is the bazaar's lane and the old west
        // edge of the ground. The spot is pinned to the frame, which did not
        // move, rather than to the tree, which did.
        x = TREE.x - 20
        z = TREE.z
      }
    }
    placedGroups.push({ x: x + offsetX, z: z + offsetZ, r: radius })

    // Round the tree everyone turns inwards; on the lawn they face anywhere.
    const facing =
      zone === 'canopy' ? Math.atan2(TRUNK.x - x, TRUNK.z - z) : rng() * Math.PI * 2

    addGroup(build, {
      zone,
      size,
      anchorX: x + offsetX,
      anchorZ: z + offsetZ,
      facing,
      // A group chosen to have a child running circuits must actually have one.
      forceChild: dashers > 0 || (size >= 3 && rng() < 0.62),
      dashers,
    })
  }

  const world: CrowdWorld = {
    agents: build.agents,
    groups: build.groups,
    density: 1,
    night: 1,
    phase: 0.55,
    parkActivity: activityAt(0.55),
    danceVisible: 0,
    danceArticulated: 0,
    promenadeVisible: 0,
    railingVisible: 0,
    articulatedReserve: 0,
    time: 0,
    frame: 0,
    appliedDensity: -1,
    appliedPhase: -1,
    centerX: options.centerX,
    centerZ: options.centerZ,
    offsetX,
    offsetZ,
    danceAgents,
    promenadeGroups: build.groups.reduce<number[]>((list, group, index) => {
      if (group.zone === 'promenade') list.push(index)
      return list
    }, []),
    walkwayGroups: build.groups.reduce<number[]>((list, group, index) => {
      if (group.zone === 'walkway') list.push(index)
      return list
    }, []),
    sample: createPromenadeSample(),
    player: createPlayerPresence(),
    projection: createPromenadeProjection(),
    playerYielding: 0,
    nearPlayer: [],
  }

  // Start everybody doing something, so the first twenty seconds are not a
  // field of statues waiting for their first state transition.
  for (const group of world.groups) {
    if (group.state === 'move') assignWalkBehaviours(world.agents, group)
    else assignHoldBehaviours(world, group, group.seed)
  }
  applyVisibility(world)

  return world
}

/* -------------------------------------------------------------------------- */
/* Behaviour assignment                                                        */
/* -------------------------------------------------------------------------- */

/** Sends the whole group walking. */
function assignWalkBehaviours(agents: Agent[], group: Group): void {
  for (const i of group.members) {
    const agent = agents[i]
    agent.seatHeight = 0
    agent.behaviour = agent.rideOf >= 0 ? 'carried' : agent.carrying >= 0 ? 'shoulderRide' : 'walk'
    restoreFormation(agent)
  }
}

/** Puts somebody back in the slot their group walks in. See `baseSlotX`. */
function restoreFormation(agent: Agent): void {
  if (agent.dashRadius > 0) return
  agent.slotX = agent.baseSlotX
  agent.slotZ = agent.baseSlotZ
  agent.restYaw = agent.baseRestYaw
}

/**
 * Picks what each member of a stopped group is doing. One shared activity
 * reads better than everybody improvising, but a chat circle needs the whole
 * group, so that one is all-or-nothing.
 */
function assignHoldBehaviours(world: CrowdWorld, group: Group, roll: number): void {
  const agents = world.agents
  const members = group.members

  if (group.zone === 'dance') {
    // The floor does one thing. The variety is in `poseDance`, which picks a
    // temperament per person from their seed and their distance to the decks.
    for (const i of members) {
      agents[i].behaviour = 'dance'
      agents[i].seatHeight = 0
    }
    return
  }

  if (group.playZone >= 0) {
    assignPlayBehaviours(world, group, roll)
    return
  }

  const options = HOLD_BEHAVIOURS[group.zone as keyof typeof HOLD_BEHAVIOURS]
  const shared = options[Math.floor(roll * 997) % options.length]
  /**
   * A chat circle re-seats everyone on a 0.95 m ring, which is wrong anywhere
   * people stand in a ROW rather than a huddle — and on a deck it is not just
   * wrong, it is dangerous. The ring is 1.9 m across: on the bridge's 3.8 m
   * carriageway that is both lanes at once, and a three that stopped for a chat
   * on its way over put a member in the oncoming lane, measured at 0.022 m from
   * somebody walking the other way. At a rail, a parapet, a bench or a jetty
   * edge the row is also the whole point of the position.
   */
  const circle =
    shared === 'chat' &&
    members.length >= 3 &&
    group.zone !== 'railing' &&
    group.zone !== 'bridge' &&
    group.zone !== 'parapet' &&
    group.zone !== 'bench' &&
    group.zone !== 'jetty'

  for (let m = 0; m < members.length; m++) {
    const agent = agents[members[m]]
    agent.seatHeight = 0

    // A child running circuits is running, whatever the rest of the group is up
    // to. Re-seating it into a formation slot would stop it dead.
    if (agent.dashRadius > 0) {
      agent.behaviour = 'walk'
      continue
    }

    if (agent.rideOf >= 0) {
      agent.behaviour = 'carried'
      continue
    }
    if (agent.carrying >= 0) {
      agent.behaviour = 'shoulderRide'
      continue
    }

    if (circle) {
      agent.behaviour = 'chat'
      // Stand on a ring and face the middle of it.
      //
      // Wound from LEFT through FRONT to RIGHT, which is the order the
      // travelling formation already stands in across the group's local x. Any
      // other winding — `m / n` of a turn from the +x axis was the original —
      // maps the person on the far left of the line to the far right of the
      // ring, so forming the circle sends everybody across everybody.
      const angle = Math.PI - (m / members.length) * Math.PI * 2
      agent.slotX = Math.cos(angle) * 0.95
      agent.slotZ = Math.sin(angle) * 0.95
      agent.restYaw = Math.atan2(-agent.slotX, -agent.slotZ)
      continue
    }
    restoreFormation(agent)

    const isChild = agent.person.body.archetype === 'child'
    const mine = (roll * 131 + m * 0.377) % 1
    if (isChild && mine < 0.35) {
      agent.behaviour = mine < 0.18 ? 'sit' : 'idle'
    } else if (shared === 'sit' && mine < 0.5) {
      agent.behaviour = 'sit'
    } else if (mine < 0.25) {
      agent.behaviour = 'idle'
    } else {
      agent.behaviour = shared
    }

    fixPropMismatch(agent)

    if (agent.behaviour === 'sit') {
      // A full-length mundu or saree is a rigid cone hanging from the waist, so
      // a seated figure would push its legs straight through it. Rather than
      // rebuild the garment every frame, people in long wraps stay up.
      const hem = agent.person.look.skirt
      if (hem && hem.length > 0.5) agent.behaviour = group.zone === 'bench' ? 'watch' : 'idle'
      else if (group.zone === 'bench') {
        // A bench is 0.45 m off the apron, which is what the overlook module
        // publishes its seat slats at.
        agent.seatHeight = BENCH_SEAT_Y
      } else if (group.zone === 'bridge' || group.zone === 'parapet' || group.zone === 'jetty') {
        // NOBODY SITS DOWN ON A DECK. A child picked 'sit' on the bridge
        // carriageway, which besides looking like a lost toddler left a
        // stationary body in a 3.8 m lane that the gap rules then had to
        // route a crossing group round.
        agent.behaviour = 'idle'
      } else {
        agent.seatHeight = GROUND_SEAT
      }
    }
  }
}

/** The fenced park: behaviour follows the kind of zone someone is standing in. */
function assignPlayBehaviours(world: CrowdWorld, group: Group, roll: number): void {
  const zone = PLAY_ZONES[group.playZone]
  const options = PLAY_BEHAVIOURS[zone.kind]

  for (let m = 0; m < group.members.length; m++) {
    const agent = world.agents[group.members[m]]
    agent.seatHeight = 0
    const mine = (roll * 131 + m * 0.377) % 1

    if (zone.kind === 'seat') {
      // A bench is 0.45 m high; a long wrap would clip through the seat, so
      // those people stand beside it and watch instead.
      const hem = agent.person.look.skirt
      agent.behaviour = hem && hem.length > 0.5 ? 'watch' : 'sit'
      if (agent.behaviour === 'sit') agent.seatHeight = BENCH_SEAT
      continue
    }

    // `activityAt` is the park's own shared liveliness number — the same one
    // the swings are animated from. It decides how many people here are still
    // actively doing something rather than just standing about; it is NOT used
    // as a second head-count curve, which `zonePopulation` already owns.
    agent.behaviour =
      mine > world.parkActivity && zone.kind === 'queue'
        ? 'idle'
        : options[Math.floor(mine * 997) % options.length]

    fixPropMismatch(agent)
  }
}

/** Keeps the behaviour and the thing in the person's hand consistent. */
function fixPropMismatch(agent: Agent): void {
  const prop = agent.person.look.prop
  if (agent.behaviour === 'sparkler' && prop !== 'sparkler') agent.behaviour = 'chat'
  if (agent.behaviour === 'filming' && prop !== 'phone') agent.behaviour = 'watch'
  if (agent.behaviour === 'selfie' && prop !== 'phone') agent.behaviour = 'chat'
  if (agent.behaviour === 'eat' && prop !== 'snack') agent.behaviour = 'bargain'
}

/* -------------------------------------------------------------------------- */
/* Visibility                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Who is out.
 *
 * THE DANCE FLOOR fills from `suggestedCrowdCount(phase)`, the contract's own
 * honest figure (38 people at phase 0, ~640 at phase 1), clamped to however
 * many we could afford to build. `crowdTierSplit` then decides how many of
 * those are articulated; the rest drop to the cheap tier. Both cuts are taken
 * from the BACK, by rank, so the front row against the barricade is never
 * thinned — that is the single thing that gives a fake crowd away.
 *
 * FREE-ROAMING groups are hidden whole: hiding individuals would leave orphaned
 * children and half-finished conversations. Each group has a fixed priority, so
 * thinning and thickening is stable — the same people come back, in the same
 * places, which matters because `density` is driven by a clock that only ever
 * goes one way.
 *
 * PLAY ZONES get their head-count per zone and per phase from `zonePopulation`,
 * and people leave from the back of the queue first, which is how a queue
 * actually empties.
 */
function applyVisibility(world: CrowdWorld): void {
  const density = clamp(world.density, 0, 1)
  // Even at density 0 the ground is not empty; at 1 everyone is out.
  const threshold = 0.3 + 0.7 * density
  // The promenade fills through the evening the way the floor does. Not by the
  // same curve: the floor goes from almost nobody to a crush, whereas Marine
  // Drive has people on it from teatime and merely gets busier.
  const evening = eveningFill(world.phase)
  const flowThreshold = evening * (0.35 + 0.65 * density)
  // The lawn fills too, but more gently — it is never deserted.
  const lawnThreshold = threshold * (0.55 + 0.45 * evening)

  const floor = world.danceAgents.length
  const wanted = Math.min(floor, Math.round(suggestedCrowdCount(world.phase) * density))
  const split = crowdTierSplit(world.phase)
  const articulated = Math.min(wanted, split.articulated, FLOOR_ARTICULATED_CAP)
  world.danceVisible = wanted
  world.danceArticulated = articulated
  // What the floor did not take is spent on whoever is nearest the camera; the
  // renderer owns that part, because only the renderer knows where the camera
  // is. See `articulatedReserve` on CrowdWorld.
  world.articulatedReserve = Math.max(0, ARTICULATED_BUDGET - articulated)

  for (let r = 0; r < floor; r++) {
    const agent = world.agents[world.danceAgents[r]]
    agent.visible = r < wanted
    agent.tier = r < articulated ? 'full' : 'cheap'
  }

  let promenadeVisible = 0
  let railingVisible = 0

  for (const group of world.groups) {
    if (group.zone === 'dance') {
      group.visible = wanted > 0
      continue
    }

    if (group.zone === 'promenade' || group.zone === 'railing') {
      const visible = group.priority <= flowThreshold
      group.visible = visible
      for (const i of group.members) world.agents[i].visible = visible
      if (visible) {
        if (group.zone === 'promenade') promenadeVisible += group.members.length
        else railingVisible += group.members.length
      }
      continue
    }

    if (group.playZone >= 0) {
      const zone = PLAY_ZONES[group.playZone]
      const want = Math.round(zonePopulation(zone, world.phase) * density)
      group.visible = want > 0
      for (const i of group.members) {
        const agent = world.agents[i]
        agent.visible = agent.rank < want
      }
      continue
    }

    const visible = group.priority <= (group.zone === 'lawn' ? lawnThreshold : threshold)
    group.visible = visible
    for (const i of group.members) world.agents[i].visible = visible
  }

  world.promenadeVisible = promenadeVisible
  world.railingVisible = railingVisible
  world.appliedDensity = world.density
  world.appliedPhase = world.phase
}

/**
 * The behaviour to actually pose. A person assigned `walk` who has reached
 * their slot and is waiting for the rest of the group must stand, not shuffle
 * on the spot — and deriving that here, rather than mutating `behaviour`,
 * keeps the group state machine from flip-flopping every frame.
 */
export function effectiveBehaviour(agent: Agent): Behaviour {
  if (agent.behaviour === 'walk' && agent.speed < 0.08) return 'idle'
  // Somebody has walked right up to this conversation. People stop talking and
  // look, and they pick it up again when the stranger moves on — which is what
  // deriving it here rather than mutating `behaviour` buys: the group's state
  // machine never learns about the player, so it cannot be put out of step by
  // one walking past.
  if (agent.notice > 0.6 && (agent.behaviour === 'chat' || agent.behaviour === 'bargain')) {
    return 'watch'
  }
  return agent.behaviour
}

/* -------------------------------------------------------------------------- */
/* Step                                                                        */
/* -------------------------------------------------------------------------- */

/** Keeps a drifting anchor within 1.5 m of where its group was placed. */
function clampNear(value: number, home: number): number {
  const limit = 1.5
  return clamp(value, home - limit, home + limit)
}

/* -------------------------------------------------------------------------- */
/* Giving way                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * One person's reaction to the player standing near them.
 *
 * Returns true if the player actually moved them, which is the signal the
 * caller needs: a person who has been displaced has to be re-tested against
 * every keep-out in the world, and a person who has not is already where the
 * rest of this module put them and needs nothing.
 *
 * THREE BANDS, and the order matters.
 *
 *   outside PLAYER_NOTICE   `notice` decays and nothing else happens. This is
 *                           almost everybody, almost always, and it costs one
 *                           squared distance and a compare.
 *   inside PLAYER_NOTICE    `notice` rises, which turns heads and breaks off
 *                           conversations. No displacement.
 *   inside PLAYER_YIELD     they give way, SIDEWAYS — see below.
 *   inside PLAYER_KEEP_OUT  hard clamp. Never negotiable, never smoothed.
 *
 * WHY SIDEWAYS. Pushing somebody along the line between you and them is a
 * bulldozer: walk forwards and they retreat ahead of you in a wedge, like snow
 * off a plough, and it reads as a physics bug rather than as people. What
 * people actually do is step to whichever side they are already nearer and let
 * you through, so the yield direction is blended from the radial escape towards
 * a step perpendicular to the PLAYER'S heading, weighted by how nearly dead
 * ahead they are. Dead ahead, it is a pure sidestep; abeam, a pure back-off.
 *
 * The clamp is applied after the soft step and against the position the step
 * produced, so the two never fight: the soft push does the acting and the clamp
 * only ever catches what is left.
 */
function yieldToPlayer(agent: Agent, player: PlayerPresence, dt: number): number {
  const dx = agent.x - player.x
  const dz = agent.z - player.z
  const d2 = dx * dx + dz * dz

  if (d2 > PLAYER_NOTICE * PLAYER_NOTICE) {
    if (agent.notice > 0) {
      agent.notice -= dt * NOTICE_TRACK
      if (agent.notice < 0) agent.notice = 0
    }
    return -1
  }

  const d = Math.sqrt(d2)
  // Full attention inside the yield radius, tailing off to nothing at the edge
  // of notice — so a crowd does not all snap round to stare at once.
  const want =
    d <= PLAYER_YIELD ? 1 : 1 - (d - PLAYER_YIELD) / (PLAYER_NOTICE - PLAYER_YIELD)
  agent.notice += (want - agent.notice) * Math.min(1, dt * NOTICE_TRACK)

  if (d >= PLAYER_YIELD) return d

  // Outward unit normal. Exactly coincident — which only a teleport can
  // produce — steps off the player's left shoulder.
  let nx: number
  let nz: number
  if (d > 1e-4) {
    nx = dx / d
    nz = dz / d
  } else {
    nx = -player.fz
    nz = player.fx
  }

  let mx = nx
  let mz = nz
  const ahead = nx * player.fx + nz * player.fz
  if (ahead > 0) {
    // Which side of the player's path this person already stands on, so they
    // step the short way out of it.
    const side = nx * -player.fz + nz * player.fx >= 0 ? 1 : -1
    const sx = -player.fz * side
    const sz = player.fx * side
    mx = nx * (1 - ahead) + sx * ahead
    mz = nz * (1 - ahead) + sz * ahead
    const len = Math.hypot(mx, mz)
    if (len > 1e-6) {
      mx /= len
      mz /= len
    }
  }

  // Firmer the closer they are, and a moving player is given more room than a
  // standing one — you make way for somebody walking at you, not for somebody
  // who has stopped beside you.
  const press = clamp((PLAYER_YIELD - d) / (PLAYER_YIELD - PLAYER_KEEP_OUT), 0, 1)
  const urgency = 0.55 + 0.45 * clamp(player.speed / 1.4, 0, 1)
  const step = PLAYER_YIELD_SPEED * press * urgency * dt
  agent.x += mx * step
  agent.z += mz * step

  // The clamp, against the position the step just produced, so the two never
  // fight: the soft push does the acting and the clamp catches what is left.
  enforcePlayerKeepOut(agent, player)
  return d
}

/**
 * The hard floor on personal space. Straight out along the line between them,
 * which is the only correction that cannot make things worse.
 */
function enforcePlayerKeepOut(agent: Agent, player: PlayerPresence): void {
  const dx = agent.x - player.x
  const dz = agent.z - player.z
  const d2 = dx * dx + dz * dz
  if (d2 >= PLAYER_KEEP_OUT * PLAYER_KEEP_OUT) return
  const d = Math.sqrt(d2)
  if (d > 1e-4) {
    const scale = PLAYER_KEEP_OUT / d
    agent.x = player.x + dx * scale
    agent.z = player.z + dz * scale
  } else {
    agent.x = player.x - player.fz * PLAYER_KEEP_OUT
    agent.z = player.z + player.fx * PLAYER_KEEP_OUT
  }
}

/**
 * Gets `agent` clear of the player WITHOUT leaving the line they have just been
 * clamped onto — `(ax, az)` is a unit direction the caller knows is legal.
 *
 * This is the answer to the one case where the two constraints genuinely
 * conflict: somebody standing on the kerb at the railing, with the player beside
 * them and less than a body's width of pavement left. Pushing them straight away
 * from the player puts them in the water; leaving them where they are puts the
 * player's shoulder through theirs. Sliding ALONG the railing satisfies both, and
 * it is also what the person would do.
 */
function slideClearOfPlayer(
  agent: Agent,
  player: PlayerPresence,
  ax: number,
  az: number,
): void {
  const dx = agent.x - player.x
  const dz = agent.z - player.z
  const d2 = dx * dx + dz * dz
  const limit = PLAYER_KEEP_OUT * PLAYER_KEEP_OUT
  if (d2 >= limit) return
  const along = dx * ax + dz * az
  const across2 = d2 - along * along
  // Already further than the keep-out ACROSS the line: nothing along it can help
  // and nothing along it is needed.
  if (across2 >= limit) return
  const need = Math.sqrt(limit - across2) + 1e-3
  const want = along >= 0 ? need : -need
  agent.x += ax * (want - along)
  agent.z += az * (want - along)
}

/**
 * Separates the people the player is currently jostling from EACH OTHER.
 *
 * The player is the only thing in this world that can push one person into
 * another — everywhere else the spacing is a property of how people were placed
 * — so this runs over `world.nearPlayer` and nothing else: the handful inside
 * PLAYER_NOTICE, typically fewer than thirty even in the middle of the dance
 * floor. A crowd-wide pass would cost more than the whole of the rest of the
 * step to fix a problem that only exists within three metres of one point.
 *
 * Two Gauss-Seidel passes, then every one of them is put back inside whatever
 * the world allows and outside the player again, in that order — see
 * `repairAfterShove` for why the world gets the last word.
 */
function separateNearPlayer(world: CrowdWorld): void {
  const list = world.nearPlayer
  const n = list.length
  if (n < 2) return
  const agents = world.agents

  for (let pass = 0; pass < 2; pass++) {
    let moved = false
    for (let a = 0; a < n; a++) {
      const first = agents[list[a]]
      for (let b = a + 1; b < n; b++) {
        const second = agents[list[b]]
        // A carried child IS at its adult's position, by design.
        if (first.rideOf === list[b] || second.rideOf === list[a]) continue
        let dx = second.x - first.x
        let dz = second.z - first.z
        let d = Math.hypot(dx, dz)
        if (d >= BODY_SEP) continue
        if (d < 1e-5) {
          dx = 1
          dz = 0
          d = 1
        }
        const push = (BODY_SEP - d) * 0.5
        const ux = (dx / d) * push
        const uz = (dz / d) * push
        first.x -= ux
        first.z -= uz
        second.x += ux
        second.z += uz
        // Both of them now owe a recovery, or they would stay where being
        // jostled left them: the springs that put people back in their place
        // are gated on this, so that nothing ELSE can trigger them.
        first.displaced = PLAYER_RECOVER_TIME
        second.displaced = PLAYER_RECOVER_TIME
        moved = true
      }
    }
    if (!moved) break
  }

  for (let a = 0; a < n; a++) {
    const agent = agents[list[a]]
    enforcePlayerKeepOut(agent, world.player)
    const group = world.groups[agent.group]
    repairAfterShove(world, agent, group)
    if (group.onStructure) {
      keepOnStructure(agent, group)
      surfaceUnder(agent)
    }
  }
}

/**
 * Turns a head towards the player, by however much of this person's attention
 * the player has.
 *
 * Called after the zone's own look has been decided, so it blends over it
 * rather than being overwritten by it — somebody under the tree with their head
 * tipped back lowers it to look at you and raises it again when you go.
 */
function lookAtPlayer(agent: Agent, player: PlayerPresence): void {
  const bearing = angleDelta(agent.yaw, Math.atan2(player.x - agent.x, player.z - agent.z))
  const turn = clamp(bearing, -NOTICE_LOOK_LIMIT, NOTICE_LOOK_LIMIT)
  agent.lookYaw = lerp(agent.lookYaw, turn, agent.notice)
  // The player's eyes are about 1.6 m up, so anybody standing is looked level
  // at and anybody sitting looks up.
  const rise = agent.seatHeight > 0.1 ? 0.22 : 0.02
  agent.lookPitch = lerp(agent.lookPitch, rise, agent.notice)
}

/**
 * Re-applies every world keep-out to somebody the player has just shoved.
 *
 * WORLD KEEP-OUTS WIN OVER PERSONAL SPACE, deliberately and in that order. The
 * alternative — letting the player's 0.62 m win — means a shoulder through the
 * fort wall or a pair of feet in the backwaters, and a body clipping through
 * another body for one frame is a far smaller lie than a body standing inside a
 * building. In the one geometry where both constraints cannot be met at once
 * (the player standing inside a solid object, which the player's own collision
 * is there to prevent) the person ends up touching the player rather than
 * inside the structure.
 *
 * Only called for somebody who has actually been displaced, which is a handful
 * of people in the worst case, so it is allowed to be the most expensive thing
 * in the step.
 */
function repairAfterShove(world: CrowdWorld, agent: Agent, group: Group): void {
  const { offsetX, offsetZ } = world
  const player = world.player

  if (group.zone === 'promenade' || group.zone === 'railing') {
    // Back onto the paving. The corridor is the one authority on where the
    // walkway's clear width is, and clamping the LATERAL offset against it is
    // what keeps a shoved person out of the backwaters on one side and out of
    // the apartment block the composed walkway crosses on the other.
    const path = promenadePath()
    const sample = world.sample
    samplePromenade(path, group.laneT, sample)
    const u = (agent.x - sample.x) * sample.nx + (agent.z - sample.z) * sample.nz
    const t = (agent.x - sample.x) * sample.tx + (agent.z - sample.z) * sample.tz
    const limit = path.limit
    if (u > limit || u < -limit) {
      const clamped = u > limit ? limit : -limit
      agent.x = sample.x + sample.tx * t + sample.nx * clamped
      agent.z = sample.z + sample.tz * t + sample.nz * clamped
      // Back on the paving, and possibly back inside the player: step up or
      // down the walkway rather than across it.
      slideClearOfPlayer(agent, player, sample.tx, sample.tz)
    }
    return
  }

  if (group.zone === 'dance') {
    // The floor is a convex trapezoid well inside the park and well clear of
    // the trunk, so its own edge is the only keep-out that can apply.
    const out: [number, number] = [0, 0]
    clampToDanceFloor(0, agent.x - offsetX, agent.z - offsetZ, out)
    if (out[0] + offsetX !== agent.x || out[1] + offsetZ !== agent.z) {
      agent.x = out[0] + offsetX
      agent.z = out[1] + offsetZ
      // The edge they hit is almost always the barricade, so the legal line to
      // slide along is the barricade itself: +z, across the floor.
      slideClearOfPlayer(agent, player, 0, 1)
    }
    return
  }

  // Everybody on Veli Ground: the fort, the canopy posts and the boundary. The
  // trunk is handled for everyone, shoved or not, further down the step.
  const localX = agent.x - offsetX
  const localZ = agent.z - offsetZ
  const fort = pushOutOfFort(localX, localZ)
  if (fort) {
    agent.x = fort[0] + offsetX
    agent.z = fort[1] + offsetZ
    return
  }
  const stall = pushOutOfStall(localX, localZ)
  if (stall) {
    agent.x = stall[0] + offsetX
    agent.z = stall[1] + offsetZ
    return
  }
  const post = pushOutOfCanopyPost(localX, localZ)
  if (post) {
    agent.x = post[0] + offsetX
    agent.z = post[1] + offsetZ
    return
  }
  const planted = pushOutOfPlanting(localX, localZ)
  if (planted) {
    agent.x = planted[0] + offsetX
    agent.z = planted[1] + offsetZ
    return
  }
  // The surveyed boundary of the ground, so nobody is shoved into the street.
  const east = groundEastEdgeAt(localZ) - GROUND.eastInset
  const cx = clamp(localX, GROUND.west, east)
  const cz = clamp(localZ, GROUND.north, GROUND.south)
  if (cx !== localX || cz !== localZ) {
    agent.x = cx + offsetX
    agent.z = cz + offsetZ
  }
}

/**
 * Advances the whole crowd by `dt`. Scalar work only — roughly forty operations
 * per person, and it runs at full rate regardless of what the renderer's LOD
 * skips, because it is the cheapest part of the frame.
 *
 * MEASURED, not estimated, for 880 agents in 223 groups with 783 visible: the
 * cases are interleaved over 22 runs of 1500 frames each and each is scored on
 * the best it ever achieved, because this machine's load swings the absolute
 * figures by three times and anything but a minimum-of-N compares the load
 * rather than the code. On a quiet machine:
 *
 *     no player in the world              0.153 ms
 *     player standing in the dance crush  0.181 ms   worst case
 *     player walking the promenade        0.162 ms
 *     player standing at the railing      0.164 ms
 *
 * so having somebody walking about in the crowd costs 18% at its very worst,
 * and that worst case is the one frame in a thousand where they are standing in
 * the middle of three hundred dancers. READ THE RATIO, NOT THE MILLISECONDS:
 * the same five cases measured 0.30-0.36 ms on a loaded machine an hour
 * earlier, in the same order, off the same code.
 *
 * The 18% is by construction rather than by luck. For the overwhelming majority
 * of the crowd, every frame, being near the player is one squared distance and
 * a compare; the dance floor pays anything at all only when `floorNear` says
 * somebody is standing on it; a dancer the player is not touching does no
 * recovery, because the spring is gated on `displaced`; and the only quadratic
 * work, `separateNearPlayer`, runs over the thirty-odd people inside three
 * metres and nobody else.
 *
 * (The 1.15 ms this note used to quote was measured in the browser on the same
 * crowd before any of this existed. Node measured THAT build at 0.386 ms, on a
 * machine as loaded as the one above, so the browser's figure should land
 * around 1.15 ms still and inside the 1.6 ms this was budgeted.)
 *
 * The cost is dominated by the per-agent steering block below — trigonometry
 * per visible person — which is why dancers and hidden agents skip it entirely.
 */
/**
 * How close two groups on one deck may get, measured ALONG the deck, before the
 * one behind waits.
 *
 * Wider than the park's 3.3 m junction rule would suggest is needed, because
 * there is nowhere to step aside to: on a deck this narrow, passing IS the
 * manoeuvre. Two groups abreast of each other in opposite lanes are not close
 * in this sense at all, which is why the test decomposes the gap rather than
 * using a radius — a radius stopped every northbound group dead the moment a
 * southbound one drew level, 1.9 m away across the centreline.
 */
const DECK_LOOKAHEAD = 8

/** How much lateral overlap counts as "in my lane" rather than "passing me". */
const DECK_LANE_OVERLAP = 0.95

/** Air left between the nearest bodies of two groups on a deck, metres. */
const DECK_BODY_GAP = 0.5

/**
 * How far along the deck this group's PEOPLE reach, from `origin`, in the
 * direction `(tx, tz)` — and only counting the ones inside the lane.
 *
 * MEASURED OFF THE BODIES, not off the anchor, and that distinction is the
 * whole of this rule. Two separate defects came from reasoning about anchors:
 *
 *   - A group that turns round has its slots negated, so its formation then
 *     reaches FORWARD of its anchor — the person who was last is now first,
 *     which is what turning round means. An anchor gap that assumed "behind"
 *     let a three walk its new leader into a stopped group: 0.246 m, measured,
 *     by the north ramp foot.
 *   - A group that STOPS leaves its anchor wherever the lane had got to while
 *     its members stand where they were, because a person only walks towards
 *     their slot while their behaviour is a walking one. Measured at 1.17 m of
 *     daylight between a held group's anchor and the person it belonged to,
 *     and 0.017 m between that person and the next group's.
 *
 * Bodies are where people are. Bodies are what must not overlap.
 */
function deckExtent(
  world: CrowdWorld,
  group: Group,
  originX: number,
  originZ: number,
  tx: number,
  tz: number,
  sx: number,
  sz: number,
  pick: 'nearest' | 'furthest',
): number {
  let best = pick === 'nearest' ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY
  for (const i of group.members) {
    const agent = world.agents[i]
    const dx = agent.x - originX
    const dz = agent.z - originZ
    if (Math.abs(dx * sx + dz * sz) > DECK_LANE_OVERLAP) continue
    const along = dx * tx + dz * tz
    if (pick === 'nearest' ? along < best : along > best) best = along
  }
  return best
}

/**
 * One group walking the bridge or the jetty: along the deck, turning round at
 * each end.
 *
 * Both are straight published axes with one lane each way, so the same lines
 * serve both; what differs is the sampler and where the ends are. The
 * turn-round is the park patrol's, including the slot negation — flipping
 * `facing` by half a turn without it sends every member of a family walking
 * through every other member to reach their mirrored slot, which was measured
 * at 27 mm on the park's paths and would be worse here, where there is a
 * handrail 1.2 m away.
 *
 * GIVING WAY IS NOT OPTIONAL HERE and the first version of it was wrong. It
 * only yielded to groups that were THEMSELVES MOVING, and only to lower seeds,
 * so a group that had stopped to look over the rail was walked straight
 * through: measured at 0.000 m between two bridge groups at (46.6, -157.6), and
 * again on the jetty, where two walkers met head-on on the same centreline. A
 * stopped group cannot give way, so whoever is still moving has to.
 */
/**
 * THE LIFTING SPAN'S GATES (`marine/bridge/bridgeLift.ts`). While they are
 * closed, a group walking toward the span stops with its leader a step short
 * of the boom and queues there (the car-following rule above queues whoever
 * is behind). A group already on the span walks off while it is still down,
 * and if it is caught there once it starts to move, stands and rides it.
 * Walking away from the span is never held.
 */
function holdAtBridgeGate(group: Group, pace: number, front: number): number {
  if (!bridgeGateClosedNow()) return pace
  const mid = BRIDGE_WALK.length / 2
  const off = group.laneT - mid
  if (Math.abs(off) <= LIFT_HALF_LENGTH) return bridgeLiftNow() > 0.005 ? 0 : pace
  // Positive: on the far stub, walking away.
  if (off * group.laneDir > 0) return pace
  const toStop = Math.abs(off) - (LIFT_HALF_LENGTH + GATE_BAND + 0.4) - front
  const allowed = toStop * 1.1
  return allowed < pace ? Math.max(0, allowed) : pace
}

function stepDeckLane(world: CrowdWorld, group: Group, dt: number): void {
  const bridge = group.zone === 'bridge'
  const from = bridge ? 1.6 : JETTY_WALK.from
  const to = bridge ? BRIDGE_WALK.length - 1.6 : JETTY_WALK.to
  const deckOffset = bridge ? BRIDGE_WALK.laneOffset : JETTY_WALK.laneOffset

  // Unit vector along this group's direction of travel, and across it.
  const tx = bridge ? 0 : JETTY_WALK.ux * group.laneDir
  const tz = bridge ? -group.laneDir : JETTY_WALK.uz * group.laneDir
  const sx = -tz
  const sz = tx

  // The side of the deck this group BELONGS on, given which way it is walking.
  // Keep-left: northbound (towards -z) is the west side, because facing north
  // puts east on your right.
  const properU = group.laneDir > 0 ? -deckOffset : deckOffset

  let pace = group.speed
  /**
   * How far in front of the anchor this group's own leading person is GOING to
   * be: the furthest slot, not the furthest body.
   *
   * Using the measured body here was the last of three near-misses on this
   * rule. A group whose members have not caught up with their slots yet has a
   * SHORT measured reach, so it was allowed to keep walking; the members then
   * closed up, the formation grew forward, and by the time the reach was real
   * it had already overlapped the group in front. Measured at 0.015 m. The slot
   * is where the person will stand, and it does not move while they walk to it.
   */
  let front = 0
  for (const i of group.members) {
    const planned = world.agents[i].slotZ
    if (planned > front) front = planned
  }
  for (const other of world.groups) {
    if (other === group || other.zone !== group.zone) continue
    const dx = other.anchorX - group.anchorX
    const dz = other.anchorZ - group.anchorZ
    if (Math.abs(dx * tx + dz * tz) > DECK_LOOKAHEAD + 6) continue
    // The nearest BODY of theirs that is in our lane, measured from our anchor.
    const nearest = deckExtent(world, other, group.anchorX, group.anchorZ, tx, tz, sx, sz, 'nearest')
    const ahead = nearest - front
    if (ahead > DECK_LOOKAHEAD) continue
    if (ahead <= 0) {
      // Already as close as this rule ever permits. Stop, whoever is at fault
      // and whichever way they are walking: this is the line that makes the
      // rest of it a brake rather than a suggestion.
      pace = 0
      break
    }
    const gap = DECK_BODY_GAP

    if (other.state === 'move' && other.laneDir !== group.laneDir) {
      /**
       * HEAD ON, IN ONE LANE. Which can only happen because one of the two is
       * on the wrong side — the lanes are 1.9 m apart and this test is 0.95 m
       * wide — so the fix is not for somebody to stop, it is for whoever is out
       * of place to get back in place. Braking instead deadlocks the pair: both
       * stop two metres short and neither ever moves again, which is what the
       * first version of this did on the seed that ships.
       */
      if (group.flowU !== properU) {
        // Merging back into our own lane is handled below, every frame, and it
        // always completes. What is needed HERE is not to walk into them while
        // it does: brake as well as merge, which is also what a person does.
        const closing = (ahead - gap) * 1.1
        if (closing < pace) pace = closing > 0 ? closing : 0
        continue
      }
      // We are where we should be; they are not. Hold station while they move.
      pace = 0
      break
    }

    /**
     * SOMEBODY AHEAD IN MY LANE, going my way or stopped. Nobody overtakes on a
     * 3.8 m deck, so this is a car-following rule rather than a right of way:
     * close the gap linearly and stop exactly at it. It cannot overshoot,
     * because at `ahead = gap` it gives exactly zero.
     *
     * The seed tie-break that used to live here was simply wrong for this case
     * — it let a group whose leader happened to have a higher seed walk
     * straight through it, measured at 0.006 m between two northbound groups on
     * the west side at (46.9, -174.8).
     */
    const allowed = (ahead - gap) * 1.1
    if (allowed < pace) pace = allowed > 0 ? allowed : 0
  }

  if (bridge) pace = holdAtBridgeGate(group, pace, front)

  group.laneT += group.laneDir * pace * dt
  let reversed = false
  if (group.laneT <= from) {
    group.laneT = from
    if (group.laneDir !== 1) reversed = true
    group.laneDir = 1
  } else if (group.laneT >= to) {
    group.laneT = to
    if (group.laneDir !== -1) reversed = true
    group.laneDir = -1
  }
  if (reversed) {
    for (const i of group.members) {
      const member = world.agents[i]
      member.slotX = -member.slotX
      member.slotZ = -member.slotZ
      member.baseSlotX = -member.baseSlotX
      member.baseSlotZ = -member.baseSlotZ
    }
  }

  /**
   * CHANGING SIDES AFTER THE TURN, over a couple of metres of walking rather
   * than in one frame.
   *
   * Keep-left has to survive the turn or a group walks back up the lane it came
   * down. The first version simply negated `flowU` at the end of the deck,
   * which teleported the group's anchor 1.9 m sideways and left its members
   * sprinting across the carriageway to catch up with it — straight through
   * whoever was walking the other lane, measured at 0.019 m between two bridge
   * groups by the north ramp foot. Walking across takes about two seconds at
   * 0.8 m/s, which is a merge rather than a jump, and the head-on rule above
   * brakes for anybody already in the lane being merged into.
   */
  if (group.flowU !== properU) {
    const step = 0.8 * dt
    const delta = properU - group.flowU
    group.flowU += Math.abs(delta) <= step ? delta : Math.sign(delta) * step
  }

  const at = bridge ? sampleBridgeWalk(group.laneT) : sampleJettyWalk(group.laneT)
  if (bridge) {
    // The deck runs along z, so the lateral offset is world x outright.
    group.anchorX = at.x + group.flowU
    group.anchorZ = at.z
    group.facing = group.laneDir > 0 ? Math.PI : 0
  } else {
    const lx = JETTY_WALK.uz
    const lz = -JETTY_WALK.ux
    group.anchorX = at.x + lx * group.flowU
    group.anchorZ = at.z + lz * group.flowU
    group.facing = group.laneDir > 0 ? at.yaw : at.yaw + Math.PI
  }
  group.homeX = group.anchorX
  group.homeZ = group.anchorZ
}

export function stepCrowd(world: CrowdWorld, dt: number): void {
  world.time += dt
  world.frame++
  world.parkActivity = activityAt(world.phase)
  if (world.density !== world.appliedDensity || world.phase !== world.appliedPhase) {
    applyVisibility(world)
  }

  const agents = world.agents
  const time = world.time
  const { offsetX, offsetZ } = world
  const treeX = TRUNK.x + offsetX
  const treeZ = TRUNK.z + offsetZ
  const player = world.player
  world.playerYielding = 0
  // Truncated, never reallocated: the step allocates nothing.
  if (world.nearPlayer.length > 0) world.nearPlayer.length = 0

  /* ---- is the player standing on the dance floor? ------------------------ */
  // The floor is skipped entirely by the steering loop below — dancers hold
  // their ground and their heading, and that is most of the crowd and most of
  // the saving. It is also the one place the player will walk INTO, so when
  // they are near it the floor pays for one squared distance per dancer and
  // nothing else; when they are not, it pays for this single box test.
  let floorNear = false
  let danceCos = 1
  let danceSin = 0
  if (player.active && world.danceAgents.length > 0) {
    const lx = player.x - offsetX
    const lz = player.z - offsetZ
    // In the RIG's frame, not the world's: the floor is a trapezoid lying at
    // whatever angle the rig faces, so a world-axis box test round it either
    // misses the player or fires across half of Party Side.
    const near = veliToRig(lx, lz)
    floorNear =
      near.forward > FLOOR.frontForward - PLAYER_NOTICE &&
      near.forward < FLOOR.backForward + PLAYER_NOTICE &&
      Math.abs(near.lateral) < FLOOR.backHalfWidth + PLAYER_NOTICE
    if (floorNear) {
      const floorGroup = world.groups[agents[world.danceAgents[0]].group]
      danceCos = Math.cos(floorGroup.facing)
      danceSin = Math.sin(floorGroup.facing)
    }
  }

  /* ---- the promenade streams -------------------------------------------- */
  // Stepped BEFORE the visibility gate and regardless of it. A stream is a ring
  // of groups each following the one ahead, so a hidden group that stopped
  // moving would dam every visible group behind it; and because the members of
  // a hidden group are not stepped at all, letting the anchor run on is free.
  if (world.promenadeGroups.length > 0) {
    const path = promenadePath()
    const window = promenadeFlowWindow(path)
    const sample = world.sample

    // Where the player is in the STREAM'S OWN coordinates: arc length along the
    // walkway and landward offset across it. "Somebody is standing in my lane"
    // is a statement about s and u, and it cannot be answered in x and z
    // without asking every group its own opinion of where the kerb is. One
    // projection a frame for the whole promenade, not one per group.
    let playerS = -1
    let playerU = 0
    if (player.active) {
      const projection = world.projection
      projectOntoPromenade(path, player.x, player.z, projection)
      if (
        projection.off <= path.limit + PLAYER_YIELD &&
        projection.s >= window.from &&
        projection.s <= window.to
      ) {
        playerS = projection.s
        playerU = projection.u
      }
    }

    for (const gi of world.promenadeGroups) {
      const group = world.groups[gi]
      const leader = world.groups[group.flowAhead]

      // Distance to the group ahead, measured along the path in the direction
      // of travel, wrapped round the ring. The ring is the USABLE WINDOW, not
      // the whole walkway — see PromenadeWindow.
      let speed = group.speed
      if (leader !== group) {
        let gap = (leader.laneT - group.laneT) * group.laneDir
        if (gap < 0) gap += window.span
        // Close the last metre gently rather than braking into a wall: a linear
        // law on (gap - minimum) is the standard pedestrian following rule and
        // it cannot overshoot, because at gap = minimum it gives exactly zero.
        const allowed = (gap - group.flowGap) * 1.1
        if (allowed < speed) speed = allowed > 0 ? allowed : 0
      }

      /* ---- and the player, who is the one obstacle that moves ---------- */
      // Exactly the same rule as the group ahead, with one addition: a group
      // can step round a person where it cannot step round the group in front
      // of it, because the person is not travelling in its lane. So it tries
      // the sidestep first and only brakes on the clearance it actually got.
      let blockedNow = false
      let reacting = false
      if (playerS >= 0) {
        let toPlayer = (playerS - group.laneT) * group.laneDir
        if (toPlayer < 0) toPlayer += window.span
        if (toPlayer < PLAYER_FLOW_LOOKAHEAD) {
          reacting = true
          const side = group.flowU * group.laneDir - playerU
          if (Math.abs(side) < PLAYER_FLOW_LANE) {
            // Towards whichever side of the player this group already is, and
            // clamped to its own band so the outermost member of a family of
            // four abreast stays on the paving.
            const target = clamp(
              group.flowHome + (side >= 0 ? PLAYER_SIDESTEP : -PLAYER_SIDESTEP) * group.laneDir,
              group.flowLo,
              group.flowHi,
            )
            group.flowU += (target - group.flowU) * Math.min(1, dt * SIDESTEP_TRACK)
          }
          // Patience runs out: after PLAYER_SQUEEZE seconds of being stood in
          // front of, people turn sideways and edge past. They still cannot
          // walk through the player — PLAYER_KEEP_OUT is not negotiable — but
          // the stream stops being dammed. See the note on PLAYER_SQUEEZE.
          const patience = clamp(1 - group.flowBlock / PLAYER_SQUEEZE, 0, 1)
          const clear = Math.abs(group.flowU * group.laneDir - playerU)
          const want = PLAYER_FLOW_CLEAR * patience
          if (clear < want) {
            const allowed = (toPlayer - PLAYER_FLOW_GAP) * 1.1
            if (allowed < speed) {
              speed = allowed > 0 ? allowed : 0
              // Patience only erodes while they are ACTUALLY held up. Counting
              // it from the moment the lane looked blocked — nine metres out —
              // spent the whole 3.5 seconds while the group was still walking
              // freely, so by the time it reached the player it had already
              // given up waiting and the pile-up never happened at all.
              blockedNow = true
            }
          } else if (clear < want + PLAYER_EASE_BAND && toPlayer < PLAYER_EASE_RANGE) {
            // Enough pavement to get past, not enough to stride past. Without
            // this the sidestep is simply too good: a group starts moving over
            // nine metres out, is fully clear long before the braking rule can
            // bite, and walks by at full pace as though nobody were there.
            // Measured on a player planted in the northbound lane: not one of
            // ninety groups ever dropped below half speed.
            const ease = 0.45 + 0.55 * ((clear - want) / PLAYER_EASE_BAND)
            const capped = group.speed * ease
            if (capped < speed) speed = capped
          }
        }
      }
      if (blockedNow) group.flowBlock += dt
      else if (group.flowBlock > 0) {
        group.flowBlock = Math.max(0, group.flowBlock - dt * 0.5)
      }
      // Back into lane once the player is behind them. Gated on `reacting` and
      // not on `blockedNow`: run in the same frame as the sidestep, the two
      // pull in opposite directions and the group settles half way, which cost
      // it half the clearance it was trying to make.
      if (!reacting && group.flowU !== group.flowHome) {
        group.flowU += (group.flowHome - group.flowU) * Math.min(1, dt * SIDESTEP_TRACK)
      }

      group.laneT += speed * group.laneDir * dt
      if (group.laneT >= window.to) group.laneT -= window.span
      else if (group.laneT < window.from) group.laneT += window.span

      samplePromenade(path, group.laneT, sample)
      const u = group.flowU * group.laneDir
      group.anchorX = sample.x + sample.nx * u
      group.anchorZ = sample.z + sample.nz * u
      group.homeX = group.anchorX
      group.homeZ = group.anchorZ
      const tangentYaw = Math.atan2(sample.tx, sample.tz)
      group.facing = group.laneDir > 0 ? tangentYaw : tangentYaw + Math.PI
    }
  }

  /* ---- group state machine ---------------------------------------------- */
  for (const group of world.groups) {
    if (!group.visible || group.zone === 'dance' || group.zone === 'promenade') continue
    group.stateTime += dt
    if (group.stateTime >= group.stateDuration) {
      group.stateTime = 0
      if (group.zone === 'walkway') {
        group.state = group.state === 'move' ? 'hold' : 'move'
        group.stateDuration = group.state === 'move' ? 14 + group.seed * 18 : 5 + group.seed * 9
      } else if (group.zone === 'bridge' || (group.zone === 'jetty' && group.lane >= 0)) {
        // On a deck, the pause is short and the walk is long: a 3.8 m corridor
        // with people coming the other way is no place to stand about, and a
        // group that stopped for twenty seconds would dam the crossing.
        group.state = group.state === 'move' ? 'hold' : 'move'
        group.stateDuration = group.state === 'move' ? 16 + group.seed * 14 : 4 + group.seed * 5
      } else if (
        group.playZone >= 0 ||
        group.zone === 'railing' ||
        group.zone === 'parapet' ||
        group.zone === 'bench' ||
        group.zone === 'jetty'
      ) {
        // Park zones, the railing, the parapet, the benches and the people
        // waiting on the jetty all stay put; only the activity is re-rolled, so
        // a queue never picks itself up and wanders into the slide, and nobody
        // at a rail turns round and strolls off into the stream. It matters more
        // here than it did at the railing: a bay watcher who drifted 1.5 m would
        // be over the parapet, and a bench sitter would be sitting on air.
        group.state = 'hold'
        group.stateDuration = 11 + group.seed * 16
      } else {
        group.state = group.state === 'hold' && group.seed > 0.55 ? 'move' : 'hold'
        group.stateDuration = group.state === 'move' ? 3 + group.seed * 4 : 9 + group.seed * 14
      }
      if (group.state === 'move') assignWalkBehaviours(agents, group)
      else assignHoldBehaviours(world, group, (group.seed + time * 0.013) % 1)
    }

    if (group.state !== 'move') continue

    if (group.zone === 'bridge' || group.zone === 'jetty') {
      stepDeckLane(world, group, dt)
      continue
    }

    if (group.zone === 'walkway') {
      // Patrol the lane, turning round at each end.
      const lane = LANES[group.lane]
      // Right of way at a crossing goes to the lower seed, so exactly one of
      // any pair waits and the two can never deadlock each other.
      let pace = group.speed
      for (const oi of world.walkwayGroups) {
        const other = world.groups[oi]
        if (other === group || other.seed >= group.seed) continue
        const dx = other.anchorX - group.anchorX
        const dz = other.anchorZ - group.anchorZ
        if (dx * dx + dz * dz < JUNCTION_CLEAR * JUNCTION_CLEAR) {
          pace = 0
          break
        }
      }
      group.laneT += group.laneDir * pace * dt
      let reversed = false
      // Turns round at the ends of the lane's USABLE stretch, not of the lane:
      // the rest of it runs through the park's own queues. See `Lane.from`.
      if (group.laneT <= lane.from) {
        group.laneT = lane.from
        if (group.laneDir !== 1) reversed = true
        group.laneDir = 1
      } else if (group.laneT >= lane.to) {
        group.laneT = lane.to
        if (group.laneDir !== -1) reversed = true
        group.laneDir = -1
      }
      if (reversed) {
        // TURNING ROUND MUST NOT RESHUFFLE THE GROUP. `facing` flips by half a
        // turn at a lane end, and the slot rotation flips with it, so every
        // member's target crossed to the opposite side of the path and they all
        // walked THROUGH each other to get there — measured at 27 mm between two
        // members of one family, every time a patrol reached an end. Negating
        // both slot axes cancels the rotation exactly, which leaves everybody
        // standing where they already are and simply makes whoever was at the
        // back the one in front. Which is what turning round does.
        for (const i of group.members) {
          const member = agents[i]
          member.slotX = -member.slotX
          member.slotZ = -member.slotZ
          member.baseSlotX = -member.baseSlotX
          member.baseSlotZ = -member.baseSlotZ
        }
      }
      const at = sampleLane(lane, group.laneT)
      // Off the centre of the paving, so two patrols pass instead of merging.
      // yaw = atan2(dx, dz), so the tangent is (sin yaw, cos yaw) and this is
      // its left-hand normal. The park publishes 0.8 m of clear corridor either
      // side of the line, which is what bounds `flowU` at build time.
      group.anchorX = at.x + Math.cos(at.yaw) * group.flowU + offsetX
      group.anchorZ = at.z - Math.sin(at.yaw) * group.flowU + offsetZ
      group.facing = group.laneDir > 0 ? at.yaw : at.yaw + Math.PI
      group.homeX = group.anchorX
      group.homeZ = group.anchorZ
    } else {
      // A short shuffle, clamped to within 1.5 m of where the group was placed:
      // left to run, a group drifts tens of metres over a few minutes and ends
      // up inside the trunk or out in the street.
      group.anchorX = clampNear(group.anchorX + Math.cos(group.seed * 7) * 0.3 * dt, group.homeX)
      group.anchorZ = clampNear(group.anchorZ + Math.sin(group.seed * 11) * 0.25 * dt, group.homeZ)
    }
  }

  /* ---- per-agent steering ------------------------------------------------ */
  for (let i = 0; i < agents.length; i++) {
    const agent = agents[i]
    if (!agent.visible) continue

    const group = world.groups[agent.group]

    // Dancers hold their ground and their heading. Skipping the whole steering
    // block for them is most of the floor, so it is most of the saving too —
    // until the player walks onto the floor, which is the one case where the
    // floor has to move. `floorNear` is a single box test a frame; everything
    // below it only runs when the player is standing in the crush.
    if (group.zone === 'dance') {
      if (floorNear) {
        // Back to their spot on the floor. A dancer only ever leaves it because
        // the player pushed them off it, which is what `displaced` records — so
        // the three hundred people the player is not touching pay nothing for
        // this, and the crush still closes up behind somebody who walks through
        // it. A dent that stayed dented would be worse than a floor that never
        // moved at all.
        if (agent.displaced > 0) {
          agent.displaced -= dt
          const homeX = group.anchorX + agent.slotX * danceCos + agent.slotZ * danceSin
          const homeZ = group.anchorZ - agent.slotX * danceSin + agent.slotZ * danceCos
          const hx = homeX - agent.x
          const hz = homeZ - agent.z
          if (hx * hx + hz * hz > 1e-4) {
            const k = Math.min(1, dt * DANCER_RECOVER)
            agent.x += hx * k
            agent.z += hz * k
          }
          surfaceUnder(agent)
        }
        const near = yieldToPlayer(agent, player, dt)
        if (near >= 0) {
          world.nearPlayer.push(i)
          if (near < PLAYER_YIELD) {
            world.playerYielding++
            agent.displaced = PLAYER_RECOVER_TIME
            repairAfterShove(world, agent, group)
          }
          // `poseDance` takes only 30% of lookYaw, which is right: you glance at
          // whoever is pushing past you, you do not stop dancing.
          if (agent.notice > 0.01) lookAtPlayer(agent, player)
        }
      }
      continue
    }

    // Children on shoulders are not independent: they ride wherever the adult
    // goes, with their hips parked just above the adult's shoulder line.
    if (agent.rideOf >= 0) {
      const parent = agents[agent.rideOf]
      agent.x = parent.x
      agent.z = parent.z
      agent.yaw = parent.yaw
      agent.groundY =
        parent.groundY + parent.person.body.shoulderY + 0.06 - agent.person.body.hipJointY
      agent.speed = 0
      agent.lookPitch = parent.lookPitch
      continue
    }

    const cos = Math.cos(group.facing)
    const sin = Math.sin(group.facing)
    // Rotate the formation slot into world space. A dasher's slot is not fixed:
    // it runs round the group on a circle, and chasing a moving slot with the
    // existing steering is all a child running actually needs.
    let slotX = agent.slotX
    let slotZ = agent.slotZ
    if (agent.dashRadius > 0) {
      const a = agent.person.seed * 6.2831853 + time * agent.dashRate
      slotX = Math.cos(a) * agent.dashRadius
      slotZ = Math.sin(a) * agent.dashRadius
    }
    const targetX = group.anchorX + slotX * cos + slotZ * sin
    const targetZ = group.anchorZ - slotX * sin + slotZ * cos

    let dx = targetX - agent.x
    let dz = targetZ - agent.z
    let dist = Math.hypot(dx, dz)
    const walker = agent.behaviour === 'walk' || agent.behaviour === 'shoulderRide'

    // A promenade group that has just wrapped from one end of the walkway to
    // the other, or that has just come back into view after the density
    // changed, is hundreds of metres from where its members are standing. They
    // are put back in formation rather than sent walking: a stream whose
    // members are spread over 600 m of rubber band is worse than a teleport.
    if ((group.zone === 'promenade' || group.zone === 'railing') && dist > 6) {
      agent.x = targetX
      agent.z = targetZ
      agent.yaw = group.facing + agent.restYaw
      dx = 0
      dz = 0
      dist = 0
    }

    if (walker && dist > 0.14) {
      // Ease off on the approach so people settle into place instead of
      // snapping to a stop, and so a group visibly waits for its stragglers.
      const want = dist > 1.2 ? agent.walkSpeed : 0.4 + dist * 0.6
      agent.speed = lerp(agent.speed, Math.min(agent.walkSpeed, want), Math.min(1, dt * 3.5))
      const inv = 1 / dist
      agent.x += dx * inv * agent.speed * dt
      agent.z += dz * inv * agent.speed * dt
      agent.yaw += angleDelta(agent.yaw, Math.atan2(dx * inv, dz * inv)) * Math.min(1, dt * 4.5)
    } else {
      agent.speed = lerp(agent.speed, 0, Math.min(1, dt * 6))
      if (agent.speed < 0.04) agent.speed = 0
      // Settle to the group's facing plus this person's own idea of where to
      // stand — people in a group do not all point the same way.
      agent.yaw += angleDelta(agent.yaw, group.facing + agent.restYaw) * Math.min(1, dt * 2.2)
      // Somebody standing still never moved at all before the player existed,
      // which also meant that somebody shoved out of the way STAYED shoved. A
      // person who got out of your way steps back into their place once you
      // have gone — and ONLY then. See `displaced` on Agent for why the timer
      // is not an optimisation.
      if (agent.displaced > 0) {
        agent.displaced -= dt
        if (dist > 0.03) {
          const k = Math.min(1, dt * PLAYER_RECOVER)
          agent.x += dx * k
          agent.z += dz * k
        }
      }
    }

    /* ---- the player ------------------------------------------------------ */
    // Costs one squared distance and a compare for the overwhelming majority of
    // the crowd, who are nowhere near the player. Run BEFORE the trunk and fort
    // keep-outs below, so those still get the last word.
    const near = player.active ? yieldToPlayer(agent, player, dt) : -1
    if (near >= 0) {
      world.nearPlayer.push(i)
      if (near < PLAYER_YIELD) {
        world.playerYielding++
        agent.displaced = PLAYER_RECOVER_TIME
        repairAfterShove(world, agent, group)
      }
    } else if (!player.active && agent.notice > 0) {
      // The player has LEFT the world — switched to the orbit camera, say — so
      // `yieldToPlayer` is not running to decay this for us. Without it a head
      // would stay turned towards where somebody used to be standing, forever.
      agent.notice -= dt * NOTICE_TRACK
      if (agent.notice < 0) agent.notice = 0
    }

    // Nobody stands inside the trunk, whatever the steering wanted: buttress
    // roots make the first 4.5 m unwalkable, and a chat circle formed on the
    // ring puts a member a metre nearer the middle than its anchor.
    const tx = agent.x - treeX
    const tz = agent.z - treeZ
    const tr = Math.hypot(tx, tz)
    if (tr < TRUNK_CLEAR && tr > 0.001) {
      const push = TRUNK_CLEAR / tr
      agent.x = treeX + tx * push
      agent.z = treeZ + tz * push
    }

    // Nor inside the park's adventure fort, which is the one solid structure a
    // walker can reach. Only the people who can actually reach it are tested:
    // the fort stands in the park, and the park is entered through its own
    // zones and paths, not wandered into from the lawn.
    if (group.playZone >= 0 || group.zone === 'walkway') {
      const escape = pushOutOfFort(agent.x - offsetX, agent.z - offsetZ)
      if (escape) {
        agent.x = escape[0] + offsetX
        agent.z = escape[1] + offsetZ
      }
      // ...nor inside one of its shrubs, which are solid to the player too.
      const planted = pushOutOfPlanting(agent.x - offsetX, agent.z - offsetZ)
      if (planted) {
        agent.x = planted[0] + offsetX
        agent.z = planted[1] + offsetZ
      }
    }

    if (group.onStructure) {
      // Nor off the bridge or the jetty, which is the same idea as the fort
      // with a handrail and a river behind it. LAST, after every other
      // correction has had its say, because it is the one that cannot be
      // overruled.
      keepOnStructure(agent, group)
      surfaceUnder(agent)
    } else {
      // Flat surveyed ground. See `Group.onStructure` for why this is not a
      // query: everybody else is on a surface that is zero by construction.
      agent.groundY = 0
    }

    // Integrate the gait phase from the stride frequency. Doing it this way —
    // rather than from absolute time — keeps the phase continuous when the
    // speed changes, which is what stops the feet sliding on acceleration.
    if (agent.speed > 0.02) {
      const f = strideFrequency(agent.speed, agent.person.body.legLength)
      agent.gaitPhase = (agent.gaitPhase + f * dt) % 1
    }

    /* ---- where people look ---------------------------------------------- */
    if (group.zone === 'canopy') {
      // Craning up into a crown whose rim hangs 7 m up and whose apex is 25 m.
      agent.lookPitch = Math.atan2(12, Math.max(5, tr)) * 0.6
      agent.lookYaw = angleDelta(agent.yaw, Math.atan2(-tx, -tz))
    } else if (group.playZone >= 0) {
      // In the park people watch what the zone points at, which is already
      // baked into the group's facing, so they only hold their heading.
      agent.lookPitch = PLAY_ZONES[group.playZone].kind === 'watch' ? -0.06 : 0
      agent.lookYaw = -agent.restYaw * 0.6
    } else if (group.zone === 'railing') {
      // Looking out over the water, which is already the group's facing: the
      // head only has to come off the body's own idle turn and drop a little,
      // because the water is below the rail and people look down at it.
      agent.lookPitch = -0.12
      agent.lookYaw = -agent.restYaw * 0.7
    } else if (group.zone === 'promenade') {
      // Walkers glance about — at the water, at the tree, at each other — on a
      // slow sine off their own seed rather than a shared clock, so a stream of
      // two hundred people does not turn its head in unison.
      agent.lookPitch = 0
      agent.lookYaw = Math.sin(time * 0.21 + agent.person.seed * 9.1) * 0.5
    } else if (group.zone === 'parapet' || group.zone === 'bench') {
      // Over the parapet at the channel, which from a deck 2.4 m up and a
      // waterline 2.4 m down is a real angle rather than a token one. The body
      // is already facing it: these groups were placed facing the water.
      agent.lookPitch = group.zone === 'parapet' ? -0.22 : -0.12
      agent.lookYaw = -agent.restYaw * 0.7
    } else if (group.zone === 'jetty') {
      // Watching for the boat, which means looking along the water rather than
      // down at it, with the occasional glance up the deck.
      agent.lookPitch = -0.08
      agent.lookYaw =
        -agent.restYaw * 0.6 + Math.sin(time * 0.17 + agent.person.seed * 7.7) * 0.35
    } else if (group.zone === 'bridge') {
      // Crossing: people look over the rail at what is passing underneath, then
      // back at where they are going.
      agent.lookPitch = -0.1
      agent.lookYaw = Math.sin(time * 0.19 + agent.person.seed * 5.3) * 0.65
    } else {
      agent.lookPitch = 0
      agent.lookYaw = 0
    }

    // Fireworks pull every head up once the sky is busy.
    if (world.night > 0.4) {
      const glance = (time * 0.06 + agent.person.seed) % 1
      if (glance < 0.2) agent.lookPitch += Math.sin((Math.PI * glance) / 0.2) * 0.45
    }

    // LAST, so it overrides the zone's own look and the firework glance in
    // proportion to how much of this person's attention the player has. A
    // stranger walking up to you beats a rocket going off behind them.
    if (agent.notice > 0.01) lookAtPlayer(agent, player)
  }

  /* ---- and nobody the player jostled ends up inside anybody else -------- */
  if (player.active) separateNearPlayer(world)
}

/**
 * The built-in placement: the group/zone simulation in this file.
 *
 * It places people where the surveyed landmarks say they should be — the dance
 * floor from `danceZone`, the ring under the crown, the park's own PLAY_ZONES —
 * and it is what renders today. Swap it for a navigation-backed source of the
 * same shape and nothing else in the crowd changes.
 */
export const simulatedPlacement: CrowdPlacement = {
  ready: true,
  step: stepCrowd,
}

/* -------------------------------------------------------------------------- */
/* Development assertion                                                       */
/* -------------------------------------------------------------------------- */

export type CrowdBounds = {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  count: number
}

/** Axis-aligned bounds of every visible agent, in world metres. */
export function crowdBounds(world: CrowdWorld): CrowdBounds {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  let count = 0
  for (const agent of world.agents) {
    if (!agent.visible) continue
    count++
    if (agent.x < minX) minX = agent.x
    if (agent.x > maxX) maxX = agent.x
    if (agent.z < minZ) minZ = agent.z
    if (agent.z > maxZ) maxZ = agent.z
  }
  return { minX, maxX, minZ, maxZ, count }
}

/**
 * Returns a complaint if the crowd could not possibly be on screen, or null if
 * it is fine.
 *
 * This exists because the first version of this module compared LOCAL agent
 * coordinates against a WORLD camera position: every person came out ~1,700 m
 * away, every person was culled, and the result was a silent empty field — no
 * error, no warning, nothing to grep for. One distance check at startup turns
 * that whole class of bug from an integration mystery into a line in the
 * console.
 */
export function diagnoseCrowdPlacement(
  world: CrowdWorld,
  camera: { x: number; y: number; z: number },
  cullDistance: number,
): string | null {
  const bounds = crowdBounds(world)
  if (bounds.count === 0) {
    return 'crowd: no visible agents — density or phase is zero, so nothing will draw.'
  }

  // Nearest point of the bounds box to the camera, on the ground plane.
  const nx = clamp(camera.x, bounds.minX, bounds.maxX)
  const nz = clamp(camera.z, bounds.minZ, bounds.maxZ)
  const near = Math.hypot(camera.x - nx, camera.y, camera.z - nz)
  if (near <= cullDistance) return null

  return (
    `crowd: the nearest of ${bounds.count} visible agents is ${near.toFixed(0)} m from the ` +
    `camera, past the ${cullDistance} m cull, so every one of them will be invisible. ` +
    `Agents span x ${bounds.minX.toFixed(0)}..${bounds.maxX.toFixed(0)}, ` +
    `z ${bounds.minZ.toFixed(0)}..${bounds.maxZ.toFixed(0)}; the camera is at ` +
    `(${camera.x.toFixed(0)}, ${camera.y.toFixed(0)}, ${camera.z.toFixed(0)}). ` +
    'Agents are in WORLD survey metres: mount <Crowd> with NO transform, and set ' +
    `center={[${DEFAULT_CENTER[0]}, ${DEFAULT_CENTER[1]}]} if you have moved the arrangement.`
  )
}
