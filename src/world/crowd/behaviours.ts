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
 * This module is free of three.js: it moves scalars, so the whole crowd steps
 * every frame in well under a millisecond while the expensive matrix work is
 * rate-limited by distance in `CrowdInstances`.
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
  groundEastEdgeAt,
  isInsidePark,
  zonePopulation,
  type PlayZone,
} from '../veli/park'
import { strideFrequency, type Behaviour } from './gait'
import { createPerson, pickArchetype, type Archetype, type Person, type Rng } from './person'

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
  /** For walkway groups: which lane, how far along it, and which way. */
  lane: number
  laneT: number
  laneDir: number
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
function isOpenGround(x: number, z: number): boolean {
  if (z < GROUND.north || z > GROUND.south) return false
  if (x < GROUND.west || x > groundEastEdgeAt(z) - GROUND.eastInset) return false
  if (Math.hypot(x - TREE.x, z - TREE.z) < TRUNK_CLEAR) return false
  if (isOnDanceFloor(x, z)) return false
  // 1 m of margin, so nobody stands with a shoulder through the fence.
  return !isInsidePark(x, z, -1)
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
const HOLD_BEHAVIOURS: Record<'canopy' | 'lawn' | 'walkway', ReadonlyArray<Behaviour>> = {
  // Under the lit crown, most people are looking up at it.
  canopy: ['filming', 'filming', 'idle', 'selfie', 'chat', 'sparkler', 'sit', 'watch'],
  lawn: ['chat', 'selfie', 'idle', 'sparkler', 'filming', 'sit'],
  walkway: ['chat', 'selfie', 'idle'],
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
}

/** Adds one group of `size` people at an anchor, and returns its index. */
function addGroup(build: Build, spec: GroupSpec): number {
  const { rng, agents, groups } = build
  const index = groups.length
  const walking = spec.zone === 'walkway'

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
    // A frozen group's timer never fires, so it never re-rolls or drifts.
    stateDuration: spec.frozen ? Number.POSITIVE_INFINITY : walking ? 12 + rng() * 16 : 8 + rng() * 14,
    seed: rng(),
    visible: true,
    priority: rng(),
    playZone: spec.playZone ?? -1,
    lane: spec.lane ?? -1,
    laneT: spec.laneT ?? 0,
    laneDir: rng() < 0.5 ? 1 : -1,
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
    Math.round(options.count * (options.danceShare ?? 0.57)),
    danceAgents,
  )

  /* ---- the fenced play park, from its own published contract ------------ */
  // Head-count comes straight from `zonePopulation`, which is the park's
  // purpose-built per-zone curve. We deliberately do NOT fit a second busyness
  // curve on top of it — see the warning in playZones.ts.
  const parkBudget = build.agents.length + Math.round(options.count * (options.parkShare ?? 0.18))
  for (let zi = 0; zi < PLAY_ZONES.length && build.agents.length < parkBudget; zi++) {
    const zone = PLAY_ZONES[zi]
    const want = Math.min(zone.capacity, parkBudget - build.agents.length)
    if (want <= 0) continue

    addGroup(build, {
      zone: 'play',
      size: want,
      anchorX: zone.center[0] + offsetX,
      anchorZ: zone.center[2] + offsetZ,
      // Survey heading -> three.js yaw for a model whose forward is local +z.
      facing: Math.PI / 2 - zone.facing,
      playZone: zi,
      slots: zone.kind === 'seat' ? benchSlots : discSlots(Math.max(0.5, zone.radius - 0.35)),
      // A queue for the swings is mostly children; a bench is mostly not.
      forceChild: zone.kind === 'queue',
    })
  }

  /* ---- everybody else, round the tree and across the ground ------------- */
  while (build.agents.length < options.count) {
    const remaining = options.count - build.agents.length
    const sizeRoll = rng()
    const size = Math.min(
      sizeRoll < 0.14
        ? 1
        : sizeRoll < 0.42
          ? 2
          : sizeRoll < 0.7
            ? 3
            : sizeRoll < 0.9
              ? 4
              : 5 + Math.floor(rng() * 2),
      remaining,
    )

    const zoneRoll = rng()
    const zone: Zone = zoneRoll < 0.46 ? 'canopy' : zoneRoll < 0.78 ? 'lawn' : 'walkway'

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
      ok = isOpenGround(x, z)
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
      forceChild: size >= 3 && rng() < 0.62,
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
    time: 0,
    frame: 0,
    appliedDensity: -1,
    appliedPhase: -1,
    centerX: options.centerX,
    centerZ: options.centerZ,
    offsetX,
    offsetZ,
    danceAgents,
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

  const options = HOLD_BEHAVIOURS[group.zone as 'canopy' | 'lawn' | 'walkway']
  const shared = options[Math.floor(roll * 997) % options.length]
  const circle = shared === 'chat' && members.length >= 3

  for (let m = 0; m < members.length; m++) {
    const agent = agents[members[m]]
    agent.seatHeight = 0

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

  const floor = world.danceAgents.length
  const wanted = Math.min(floor, Math.round(suggestedCrowdCount(world.phase) * density))
  const split = crowdTierSplit(world.phase)
  const articulated = Math.min(wanted, split.articulated, ARTICULATED_BUDGET)
  world.danceVisible = wanted
  world.danceArticulated = articulated

  for (let r = 0; r < floor; r++) {
    const agent = world.agents[world.danceAgents[r]]
    agent.visible = r < wanted
    agent.tier = r < articulated ? 'full' : 'cheap'
  }

  for (const group of world.groups) {
    if (group.zone === 'dance') {
      group.visible = wanted > 0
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

    const visible = group.priority <= threshold
    group.visible = visible
    for (const i of group.members) world.agents[i].visible = visible
  }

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
 * per person, so even a 500-strong crowd costs well under 0.2 ms and can safely
 * run at full rate regardless of what the renderer's LOD skips.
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

  /* ---- group state machine ---------------------------------------------- */
  for (const group of world.groups) {
    if (!group.visible || group.zone === 'dance') continue
    group.stateTime += dt
    if (group.stateTime >= group.stateDuration) {
      group.stateTime = 0
      if (group.zone === 'walkway') {
        group.state = group.state === 'move' ? 'hold' : 'move'
        group.stateDuration = group.state === 'move' ? 14 + group.seed * 18 : 5 + group.seed * 9
      } else if (group.playZone >= 0) {
        // Park zones stay put; only the activity is re-rolled, so a queue never
        // picks itself up and wanders into the slide.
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
    // Rotate the formation slot into world space.
    const targetX = group.anchorX + agent.slotX * cos + agent.slotZ * sin
    const targetZ = group.anchorZ - agent.slotX * sin + agent.slotZ * cos

    const dx = targetX - agent.x
    const dz = targetZ - agent.z
    const dist = Math.hypot(dx, dz)
    const walker = agent.behaviour === 'walk' || agent.behaviour === 'shoulderRide'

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
