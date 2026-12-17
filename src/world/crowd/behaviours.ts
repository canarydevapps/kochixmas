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
 * Everything in this file moves scalars: the whole crowd steps every frame in a
 * measured 1.15 ms at 880 people, while the expensive matrix work is
 * rate-limited by distance in `CrowdInstances`. The one import that reaches
 * three.js is ./promenade.ts, and it reaches it once, at build time, for the
 * published corridor — nothing in the step loop touches it.
 */

import { createRng } from '../layout'
import {
  ARTICULATED_BUDGET,
  DANCE_ZONE_CENTRE,
  crowdTierSplit,
  danceIntensityAt,
  isOnDanceFloor,
  sampleDanceFloorPoint,
  suggestedCrowdCount,
  yawTowardsRig,
} from '../veli/dj/danceZone'
import {
  PARK_WALKWAYS,
  PLAY_ZONES,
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
import {
  createPromenadeSample,
  promenadeBands,
  promenadeFlowWindow,
  promenadePath,
  promenadeSpotIsClear,
  samplePromenade,
  type PromenadeSample,
} from './promenade'

type Vec2 = readonly [number, number]

/**
 * The canonical centre: the rain tree's surveyed trunk. `center` is expressed
 * as a translation away from this, so passing anything else moves the whole
 * arrangement — dance floor, lanes, play zones, clamps and ground bounds — as
 * one rigid piece, and keeps every one of them self-consistent.
 */
export const DEFAULT_CENTER: Vec2 = [TREE.x, TREE.z]

/**
 * Usable extent of Veli Ground, inset from the surveyed outline. The west
 * boundary is not axis-aligned (it runs x~229 at z 1540 to x~237 at z 1615), so
 * x = 240 is the line that clears it everywhere; the east boundary slides ~15 m
 * over the length of the ground and comes from `groundEastEdgeAt`.
 */
const GROUND = { north: 1498, south: 1744, west: 240, eastInset: 2.5 } as const

/** People stand under the crown by choice — it is a rain tree — but not in it. */
const TRUNK_CLEAR = TREE.trunkKeepOut + 1.6

/** Outer edge of the ring of people gathered round the tree. */
const CANOPY_RING = TREE.halfSpread + 7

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
  /** True while the person is parked as zero-scale instances. */
  parked: boolean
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
   * Promenade only: this group's lateral offset from the centreline, as a
   * MAGNITUDE. The side it lands on is `flowU * laneDir`, so keep-left comes
   * out right in both directions and stays right if a group ever turns round.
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
  /** Scratch for the promenade sampler. Reused, so the step loop allocates nothing. */
  sample: PromenadeSample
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
 * Ground height under a person. Veli Ground is flat and surveyed at y = 0; this
 * stays a function so a future terrain sampler has one place to hook into.
 */
function groundHeight(_x: number, _z: number): number {
  return 0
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

function isOpenGround(x: number, z: number, margin = 1): boolean {
  if (z < GROUND.north + margin || z > GROUND.south - margin) return false
  if (x < GROUND.west + margin || x > groundEastEdgeAt(z) - GROUND.eastInset - margin) return false
  if (Math.hypot(x - TREE.x, z - TREE.z) < TRUNK_CLEAR + margin) return false
  if (isOnDanceFloor(x, z)) return false
  if (distanceToFort(x, z) < FORT_CLEAR + margin) return false
  // `margin` of clearance, so nobody stands with a shoulder through the fence.
  return !isInsidePark(x, z, -margin)
}

/* -------------------------------------------------------------------------- */
/* Walkway lanes                                                               */
/* -------------------------------------------------------------------------- */

type Lane = {
  points: readonly Vec2[]
  /** Cumulative distance to each point. */
  cum: number[]
  length: number
}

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
  return { points, cum, length: total }
})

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
  'canopy' | 'lawn' | 'walkway' | 'promenade' | 'railing',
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
  })

  const group = groups[index]
  let carrier = -1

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
      const across = (m - (spec.size - 1) / 2) * (0.62 + rng() * 0.2)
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
      restYaw: slot.rest,
      walkSpeed: comfortableSpeed(rng, archetype),
      rank: m,
      visible: true,
      parked: false,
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
    for (const i of group.members) {
      if (left <= 0) break
      const agent = agents[i]
      if (agent.person.body.archetype !== 'child') continue
      if (agent.rideOf >= 0 || agent.carrying >= 0) continue
      // 1.8-2.8 m circuits at 0.85-1.15 rad/s: 1.5-3.2 m/s, a child's trot to
      // a flat-out run. Capped below by the radius so a small circle is slow.
      agent.dashRadius = 1.8 + rng() * 1.0
      agent.dashRate = (0.85 + rng() * 0.3) * (rng() < 0.5 ? 1 : -1)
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

  type Spot = { x: number; z: number; depth: number }
  const spots: Spot[] = []
  for (let i = 0; i < budget; i++) {
    const [x, z] = sampleDanceFloorPoint(rng)
    spots.push({ x, z, depth: x })
  }
  // Front of the floor first. FRONT_X (246) is nearest the decks.
  spots.sort((a, b) => a.depth - b.depth)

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
      plan.push({ s: 0, size, rows, perRow, flowU })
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
  }

  /* ---- the Marine Drive promenade --------------------------------------- */
  // Absolute world metres, straight off the walkway module's own corridor. This
  // is the one block that does not take `offsetX/offsetZ`: see ./promenade.ts.
  allocatePromenade(build, Math.round(options.count * (options.promenadeShare ?? 0.3)))
  allocateRailing(build, Math.round(options.count * (options.railingShare ?? 0.068)))

  /* ---- everybody else, round the tree and across the ground ------------- */
  while (build.agents.length < options.count) {
    const remaining = options.count - build.agents.length
    const size = rollGroupSize(rng, remaining)

    // The lawn now takes the biggest share of what is left. The reference image
    // has people spread right across the open ground, and the old 32% of a much
    // smaller remainder put roughly forty of them on 30,000 square metres.
    const zoneRoll = rng()
    const zone: Zone = zoneRoll < 0.36 ? 'canopy' : zoneRoll < 0.86 ? 'lawn' : 'walkway'

    if (zone === 'walkway') {
      const lane = Math.floor(rng() * LANES.length) % LANES.length
      const laneT = rng() * LANES[lane].length
      const at = sampleLane(LANES[lane], laneT)
      addGroup(build, {
        zone,
        size,
        anchorX: at.x + offsetX,
        anchorZ: at.z + offsetZ,
        facing: at.yaw,
        lane,
        laneT,
      })
      continue
    }

    // A group with a child running circuits needs room for the circuit, so it
    // is placed with a wider margin off the fence, the trunk and the boundary.
    const dashers = zone === 'lawn' && size >= 3 && rng() < 0.42 ? 1 : 0
    const margin = dashers > 0 ? 4.2 : 1

    // Reject-sample a legal spot. Twenty tries is plenty; if the ground is
    // somehow unusable we fall back to the canopy ring, which always is.
    let x = 0
    let z = 0
    let ok = false
    for (let tries = 0; tries < 20 && !ok; tries++) {
      const angle = rng() * Math.PI * 2
      const radius =
        zone === 'canopy'
          ? lerp(TRUNK_CLEAR, CANOPY_RING, Math.sqrt(rng()))
          : lerp(CANOPY_RING, CANOPY_RING + 95, Math.sqrt(rng()))
      x = TREE.x + Math.cos(angle) * radius
      z = TREE.z + Math.sin(angle) * radius
      // `isOpenGround` works in the surveyed Veli frame; the city's footprints
      // and the backwaters are in the composed world frame, so that test has to
      // be made after the offset. Nothing on Veli Ground is built on today, but
      // "today" is exactly how a crowd ends up standing in a wall later.
      ok = isOpenGround(x, z, margin) && promenadeSpotIsClear(x + offsetX, z + offsetZ)
    }
    if (!ok) {
      // East of the trunk is always clear: the dance floor is west and the park
      // fence does not start until x = 318.
      const angle = (rng() - 0.5) * 1.6
      x = TREE.x + Math.cos(angle) * (TRUNK_CLEAR + 4)
      z = TREE.z + Math.sin(angle) * (TRUNK_CLEAR + 4)
    }

    // Round the tree everyone turns inwards; on the lawn they face anywhere.
    const facing =
      zone === 'canopy' ? Math.atan2(TREE.x - x, TREE.z - z) : rng() * Math.PI * 2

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
    sample: createPromenadeSample(),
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
  }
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
  // A chat circle re-seats everyone on a ring, which is wrong at a railing —
  // people there stand in a row facing out, not in a huddle facing in.
  const circle = shared === 'chat' && members.length >= 3 && group.zone !== 'railing'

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
      const angle = (m / members.length) * Math.PI * 2
      agent.slotX = Math.cos(angle) * 0.95
      agent.slotZ = Math.sin(angle) * 0.95
      agent.restYaw = Math.atan2(-agent.slotX, -agent.slotZ)
      continue
    }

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
      if (hem && hem.length > 0.5) agent.behaviour = 'idle'
      else agent.seatHeight = GROUND_SEAT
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

/**
 * Advances the whole crowd by `dt`. Scalar work only — roughly forty operations
 * per person, and it runs at full rate regardless of what the renderer's LOD
 * skips, because it is the cheapest part of the frame.
 *
 * MEASURED, not estimated: 1.15 ms per frame for 880 agents in 182 groups with
 * everybody visible, which is 1.3 microseconds a person. The earlier note here
 * claimed "well under 0.2 ms" for 500 people; that was never measured and it
 * was wrong by about six times, so it is replaced with a measurement. The cost
 * is dominated by the per-agent steering block below — trigonometry per visible
 * person — which is why dancers and hidden agents skip it entirely.
 */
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
  const treeX = TREE.x + offsetX
  const treeZ = TREE.z + offsetZ

  /* ---- the promenade streams -------------------------------------------- */
  // Stepped BEFORE the visibility gate and regardless of it. A stream is a ring
  // of groups each following the one ahead, so a hidden group that stopped
  // moving would dam every visible group behind it; and because the members of
  // a hidden group are not stepped at all, letting the anchor run on is free.
  if (world.promenadeGroups.length > 0) {
    const path = promenadePath()
    const window = promenadeFlowWindow(path)
    const sample = world.sample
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
      } else if (group.playZone >= 0 || group.zone === 'railing') {
        // Park zones and the railing stay put; only the activity is re-rolled,
        // so a queue never picks itself up and wanders into the slide, and
        // nobody at the rail turns round and strolls off into the stream.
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

    if (group.zone === 'walkway') {
      // Patrol the lane, turning round at each end.
      const lane = LANES[group.lane]
      group.laneT += group.laneDir * group.speed * dt
      if (group.laneT <= 0) {
        group.laneT = 0
        group.laneDir = 1
      } else if (group.laneT >= lane.length) {
        group.laneT = lane.length
        group.laneDir = -1
      }
      const at = sampleLane(lane, group.laneT)
      group.anchorX = at.x + offsetX
      group.anchorZ = at.z + offsetZ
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
    // block for them is most of the floor, so it is most of the saving too.
    if (group.zone === 'dance') continue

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
    }

    agent.groundY = groundHeight(agent.x, agent.z)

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
    } else {
      agent.lookPitch = 0
      agent.lookYaw = 0
    }

    // Fireworks pull every head up once the sky is busy.
    if (world.night > 0.4) {
      const glance = (time * 0.06 + agent.person.seed) % 1
      if (glance < 0.2) agent.lookPitch += Math.sin((Math.PI * glance) / 0.2) * 0.45
    }
  }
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
