/**
 * What the crowd is doing, and where.
 *
 * This module owns the simulation: placement, groups, the behaviour state
 * machine, steering and density. It is deliberately free of three.js — it
 * moves scalars around, so the whole crowd can be stepped every frame for well
 * under a millisecond while the expensive matrix work is rate-limited by
 * distance in `CrowdInstances`.
 *
 * Two things make a crowd read as a crowd rather than as scattered
 * individuals: people arrive in GROUPS, and groups WAIT for each other. Both
 * are modelled here — a group has one anchor that walks, members steer to
 * their own slot around it, and anyone who arrives first stands and waits
 * while the stragglers catch up.
 */

import { PROMENADE_DEPTH, PROMENADE_HEIGHT, PROMENADE_LENGTH, createRng } from '../layout'
import { strideFrequency, type Behaviour } from './gait'
import { createPerson, pickArchetype, type Archetype, type Person, type Rng } from './person'

export type Zone = 'railing' | 'stroll' | 'treeRing' | 'stall'

/**
 * How much of the promenade people actually use: they keep clear of the very
 * ends, stand right up against the railing, and leave the lamp line at the back.
 */
const WALK_HALF_LENGTH = PROMENADE_LENGTH / 2 - 10
const RAILING_Z = 0.95
const BACK_Z = PROMENADE_DEPTH - 1.1

/** Snack and balloon stalls — people cluster, eat and haggle here. */
const STALLS: ReadonlyArray<{ x: number; z: number }> = [
  { x: -46, z: 9.1 },
  { x: 4, z: 9.3 },
  { x: 52, z: 9.0 },
]

/**
 * Ground height under a person. The promenade slab top is at PROMENADE_HEIGHT;
 * the lawn behind it sits 5 cm lower, and people must not hover over the seam.
 */
function groundHeight(z: number): number {
  return z > PROMENADE_DEPTH ? PROMENADE_HEIGHT - 0.05 : PROMENADE_HEIGHT
}

export type Agent = {
  person: Person
  /** Index into `CrowdWorld.groups`. */
  group: number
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
  visible: boolean
  /** True while the person is parked as zero-scale instances. */
  parked: boolean
}

type Group = {
  zone: Zone
  members: number[]
  /** The point the formation is built around; this is what walks. */
  anchorX: number
  anchorZ: number
  /** Direction the group faces when it has stopped. */
  facing: number
  /** Where the group was placed; drift is clamped to stay near it. */
  homeX: number
  homeZ: number
  /** +1 or -1 along the promenade. */
  dir: number
  speed: number
  state: 'move' | 'hold'
  stateTime: number
  stateDuration: number
  seed: number
  visible: boolean
  /** Fixed 0..1 priority — low values stay out when the density drops. */
  priority: number
}

export type CrowdWorld = {
  agents: Agent[]
  groups: Group[]
  /** 0..1 — thickens the crowd towards midnight. */
  density: number
  /** 0..1 — night factor, passed through from the scene clock. */
  night: number
  time: number
  frame: number
  /** Last density the visibility pass ran for, so it only runs on a change. */
  appliedDensity: number
  centerX: number
  centerZ: number
}

export type CrowdOptions = {
  count: number
  centerX: number
  centerZ: number
  seed?: number
}

/** Behaviours a group picks from when it stops, by zone. */
const HOLD_BEHAVIOURS: Record<Zone, ReadonlyArray<Behaviour>> = {
  railing: ['watchSea', 'watchSea', 'selfie', 'chat', 'sparkler', 'filming', 'sit'],
  stroll: ['chat', 'selfie', 'filming', 'idle', 'sparkler'],
  treeRing: ['filming', 'filming', 'selfie', 'chat', 'idle', 'sparkler', 'sit'],
  stall: ['eat', 'eat', 'bargain', 'chat', 'idle'],
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** Keeps a drifting anchor within 1.5 m of where its group was placed. */
function clampNear(value: number, home: number): number {
  const limit = 1.5
  return value < home - limit ? home - limit : value > home + limit ? home + limit : value
}

/** Shortest signed angle from `from` to `to`. */
function angleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2)
  if (d > Math.PI) d -= Math.PI * 2
  if (d < -Math.PI) d += Math.PI * 2
  return d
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

/**
 * Picks what each member of a stopped group is doing. One shared activity
 * reads better than everybody improvising, but a chat circle needs the whole
 * group, so that one is all-or-nothing.
 */
function assignHoldBehaviours(agents: Agent[], group: Group, roll: number): void {
  const options = HOLD_BEHAVIOURS[group.zone]
  const members = group.members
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

    // Props have to match the activity, or people mime holding nothing.
    const prop = agent.person.look.prop
    if (agent.behaviour === 'sparkler' && prop !== 'sparkler') agent.behaviour = 'chat'
    if (agent.behaviour === 'filming' && prop !== 'phone') agent.behaviour = 'chat'
    if (agent.behaviour === 'selfie' && prop !== 'phone') agent.behaviour = 'chat'
    if (agent.behaviour === 'eat' && prop !== 'snack') agent.behaviour = 'bargain'

    if (agent.behaviour === 'sit') {
      // A full-length mundu or saree is a rigid cone hanging from the waist,
      // so a seated figure would push its legs straight through it. Rather
      // than rebuild the garment every frame, people in long wraps stay up.
      const hem = agent.person.look.skirt
      if (hem && hem.length > 0.5) {
        agent.behaviour = 'idle'
      } else {
        // Against the railing there is a parapet to perch on; elsewhere people
        // sit on the slab itself, cross-legged, which needs no geometry at all.
        agent.seatHeight = group.zone === 'railing' && agent.z < 1.7 ? 0.3 : 0.2
      }
    }
  }
}

/** Sends the whole group walking. */
function assignWalkBehaviours(agents: Agent[], group: Group): void {
  for (const i of group.members) {
    const agent = agents[i]
    agent.seatHeight = 0
    agent.behaviour = agent.rideOf >= 0 ? 'carried' : agent.carrying >= 0 ? 'shoulderRide' : 'walk'
  }
}

/** Turns a walking group round when it reaches the end of the promenade. */
function retarget(group: Group): void {
  if (group.anchorX > WALK_HALF_LENGTH) group.dir = -1
  else if (group.anchorX < -WALK_HALF_LENGTH) group.dir = 1
  group.facing = group.dir > 0 ? Math.PI / 2 : -Math.PI / 2
}

/**
 * Builds the crowd. Group sizes follow what you actually see on a Kochi
 * waterfront on the 31st: a lot of families of four or five, pairs of friends,
 * and relatively few people on their own.
 */
export function createCrowd(options: CrowdOptions): CrowdWorld {
  const rng = createRng(options.seed ?? 8311)
  const agents: Agent[] = []
  const groups: Group[] = []

  // Appearance is generated once at a fixed "festive" setting rather than from
  // the live night value: the crowd must not re-roll its wardrobe every time
  // the sky colour shifts, so the caps and phones are simply always there and
  // the renderer dims the lit parts by `night` instead.
  const look = { night: 0.9, festive: 0.6 }

  while (agents.length < options.count) {
    const zoneRoll = rng()
    const zone: Zone =
      zoneRoll < 0.3
        ? 'railing'
        : zoneRoll < 0.6
          ? 'stroll'
          : zoneRoll < 0.9
            ? 'treeRing'
            : 'stall'

    const sizeRoll = rng()
    const wanted =
      sizeRoll < 0.14
        ? 1
        : sizeRoll < 0.42
          ? 2
          : sizeRoll < 0.7
            ? 3
            : sizeRoll < 0.9
              ? 4
              : 5 + Math.floor(rng() * 2)
    const size = Math.min(wanted, options.count - agents.length)

    const groupIndex = groups.length
    let anchorX: number
    let anchorZ: number
    let facing: number

    if (zone === 'railing') {
      anchorX = (rng() - 0.5) * 2 * WALK_HALF_LENGTH
      anchorZ = RAILING_Z + rng() * 1.1
      // The water is at -z, so facing it is a yaw of pi.
      facing = Math.PI + (rng() - 0.5) * 0.35
    } else if (zone === 'stroll') {
      anchorX = (rng() - 0.5) * 2 * WALK_HALF_LENGTH
      anchorZ = lerp(3.4, BACK_Z, rng())
      facing = rng() < 0.5 ? Math.PI / 2 : -Math.PI / 2
    } else if (zone === 'treeRing') {
      // A ring round the lit rain tree, everyone turned inwards and looking up.
      const angle = rng() * Math.PI * 2
      const radius = 9 + rng() * 16
      anchorX = options.centerX + Math.cos(angle) * radius
      anchorZ = options.centerZ + Math.sin(angle) * radius
      facing = Math.atan2(options.centerX - anchorX, options.centerZ - anchorZ)
    } else {
      const stall = STALLS[Math.floor(rng() * STALLS.length) % STALLS.length]
      anchorX = stall.x + (rng() - 0.5) * 2.4
      anchorZ = stall.z - 1.3 - rng() * 1.1
      facing = Math.atan2(stall.x - anchorX, stall.z - anchorZ)
    }

    groups.push({
      zone,
      members: [],
      anchorX,
      anchorZ,
      homeX: anchorX,
      homeZ: anchorZ,
      facing,
      dir: rng() < 0.5 ? 1 : -1,
      // The group walks at the pace of its slowest likely member.
      speed: 0.78 + rng() * 0.5,
      state: zone === 'stroll' ? 'move' : 'hold',
      stateTime: rng() * 8,
      stateDuration: zone === 'stroll' ? 12 + rng() * 16 : 8 + rng() * 14,
      seed: rng(),
      visible: true,
      priority: rng(),
    })

    const group = groups[groupIndex]

    // Family groups of three or more almost always include a child.
    const forcedChild = size >= 3 && rng() < 0.62
    let carrier = -1

    for (let m = 0; m < size; m++) {
      const archetype: Archetype = forcedChild && m === size - 1 ? 'child' : pickArchetype(rng)
      const person = createPerson(rng, archetype, look)
      const index = agents.length

      // Slots: a shallow arc abreast of the anchor, which is how small groups
      // genuinely walk — not in single file.
      const across = (m - (size - 1) / 2) * (0.62 + rng() * 0.2)
      const behind = -Math.abs(across) * 0.3 - rng() * 0.35

      agents.push({
        person,
        group: groupIndex,
        x: anchorX + across,
        z: anchorZ + behind,
        groundY: groundHeight(anchorZ + behind),
        yaw: facing,
        speed: 0,
        gaitPhase: rng(),
        behaviour: 'idle',
        seatHeight: 0,
        lookYaw: 0,
        lookPitch: 0,
        rideOf: -1,
        carrying: -1,
        slotX: across,
        slotZ: behind,
        restYaw: (rng() - 0.5) * 0.5,
        walkSpeed: comfortableSpeed(rng, archetype),
        visible: true,
        parked: false,
      })
      group.members.push(index)

      if (archetype !== 'child' && carrier < 0 && rng() < 0.3) carrier = index
    }

    // Roughly one family in ten has a child up on a parent's shoulders — a
    // silhouette you can read right across the promenade, and a strong cue
    // that this is a crowd of people rather than a field of posts.
    if (carrier >= 0 && rng() < 0.32) {
      const child = group.members.find(
        (i) => agents[i].person.body.archetype === 'child' && agents[i].rideOf < 0,
      )
      if (child !== undefined) {
        agents[child].rideOf = carrier
        agents[carrier].carrying = child
      }
    }
  }

  // Start everybody doing something, so the first twenty seconds are not a
  // field of statues waiting for their first state transition.
  for (const group of groups) {
    if (group.state === 'move') assignWalkBehaviours(agents, group)
    else assignHoldBehaviours(agents, group, group.seed)
  }

  return {
    agents,
    groups,
    density: 1,
    night: 1,
    time: 0,
    frame: 0,
    appliedDensity: -1,
    centerX: options.centerX,
    centerZ: options.centerZ,
  }
}

/**
 * Density control. Groups are hidden whole — hiding individuals would leave
 * orphaned children and half-finished conversations. Each group has a fixed
 * priority, so thinning and thickening is stable: the same people come back,
 * in the same places, which matters because `density` is driven by a clock
 * that only ever goes one way.
 */
function applyDensity(world: CrowdWorld): void {
  // Even at density 0 the waterfront is not empty; at 1 everyone is out.
  const threshold = 0.3 + 0.7 * world.density
  for (const group of world.groups) {
    const visible = group.priority <= threshold
    if (visible === group.visible) continue
    group.visible = visible
    for (const i of group.members) world.agents[i].visible = visible
  }
  world.appliedDensity = world.density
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

/**
 * Advances the whole crowd by `dt`. Scalar work only — roughly forty
 * operations per person, so a 300-strong crowd costs well under 0.1 ms and can
 * safely run at full rate regardless of what the renderer's LOD skips.
 */
export function stepCrowd(world: CrowdWorld, dt: number): void {
  world.time += dt
  world.frame++
  if (world.density !== world.appliedDensity) applyDensity(world)

  const agents = world.agents
  const time = world.time

  // --- group state machine -------------------------------------------------
  for (const group of world.groups) {
    if (!group.visible) continue
    group.stateTime += dt
    if (group.stateTime >= group.stateDuration) {
      group.stateTime = 0
      if (group.zone === 'stroll') {
        group.state = group.state === 'move' ? 'hold' : 'move'
        group.stateDuration = group.state === 'move' ? 14 + group.seed * 18 : 5 + group.seed * 9
      } else {
        // Standing groups drift a step or two now and then, then settle again.
        group.state = group.state === 'hold' && group.seed > 0.55 ? 'move' : 'hold'
        group.stateDuration = group.state === 'move' ? 3 + group.seed * 4 : 9 + group.seed * 14
      }
      if (group.state === 'move') {
        // Only strollers reorient along the promenade. A group ringed round the
        // tree, or lined up at the railing, keeps the way it was facing — it is
        // shuffling a step or two, not setting off down the waterfront.
        if (group.zone === 'stroll') retarget(group)
        assignWalkBehaviours(agents, group)
      } else {
        assignHoldBehaviours(agents, group, (group.seed + time * 0.013) % 1)
      }
    }

    if (group.state === 'move') {
      if (group.zone === 'stroll') {
        group.anchorX += group.dir * group.speed * dt
        if (Math.abs(group.anchorX) > WALK_HALF_LENGTH) retarget(group)
      } else {
        // A short shuffle towards or away from the railing or the tree. It is
        // clamped to within 1.5 m of where the group was placed: left to run,
        // a railing group drifts several metres over a few minutes and ends up
        // standing out on the water.
        // The 0.85 floor keeps railing groups off the sea wall: the parapet
        // runs to z = 0.6 and a torso is 0.2 m deep, so anything nearer stands
        // inside the wall or out over the water.
        group.anchorZ = Math.max(
          0.85,
          clampNear(group.anchorZ + Math.sin(group.seed * 11) * 0.25 * dt, group.homeZ),
        )
        group.anchorX = clampNear(
          group.anchorX + Math.cos(group.seed * 7) * 0.3 * dt,
          group.homeX,
        )
      }
    }
  }

  // --- per-agent steering --------------------------------------------------
  for (let i = 0; i < agents.length; i++) {
    const agent = agents[i]
    if (!agent.visible) continue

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

    const group = world.groups[agent.group]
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
      const restYaw = group.facing + agent.restYaw
      agent.yaw += angleDelta(agent.yaw, restYaw) * Math.min(1, dt * 2.2)
    }

    // Hard floor on z, whatever the steering wanted. A chat circle formed at
    // the railing has a member a metre in front of the group anchor, which
    // would put them inside the sea wall (the parapet runs out to z = 0.6).
    // People shuffle round obstacles, so standing slightly off the slot is
    // more realistic than standing in the masonry.
    if (agent.z < 0.85) agent.z = 0.85

    agent.groundY = groundHeight(agent.z)

    // Integrate the gait phase from the stride frequency. Doing it this way —
    // rather than from absolute time — keeps the phase continuous when the
    // speed changes, which is what stops the feet sliding on acceleration.
    if (agent.speed > 0.02) {
      const f = strideFrequency(agent.speed, agent.person.body.legLength)
      agent.gaitPhase = (agent.gaitPhase + f * dt) % 1
    }

    // Where people look: up at the tree if they are around it, out to sea at
    // the railing, and up at the fireworks whenever the sky is busy.
    if (group.zone === 'treeRing') {
      const radius = Math.hypot(agent.x - world.centerX, agent.z - world.centerZ)
      agent.lookPitch = Math.atan2(14, Math.max(4, radius)) * 0.55
      agent.lookYaw = angleDelta(
        agent.yaw,
        Math.atan2(world.centerX - agent.x, world.centerZ - agent.z),
      )
    } else if (group.zone === 'railing') {
      agent.lookPitch = -0.04
      agent.lookYaw = 0
    } else {
      agent.lookPitch = 0
      agent.lookYaw = 0
    }
    if (world.night > 0.4) {
      const glance = (time * 0.06 + agent.person.seed) % 1
      if (glance < 0.2) agent.lookPitch += Math.sin((Math.PI * glance) / 0.2) * 0.45
    }
  }
}
