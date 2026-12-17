/**
 * Local steering: how a person actually moves between waypoints.
 *
 * Model = goal seeking + neighbour separation + a reciprocal (RVO-lite)
 * head-on dodge + wall clearance, all blended into a desired velocity, then
 * rate-limited so nobody snaps round. On top of that:
 *
 *  - KEEP LEFT. India walks and drives on the left, so the waypoint a person
 *    aims at is nudged to their left inside the corridor, and head-on dodges
 *    are biased to pass left-shoulder-first. It is a soft preference: in a
 *    jammed lane people still slip past on whichever side is open.
 *  - DENSITY SLOWS YOU DOWN. Preferred speed is divided by local crowding, so
 *    1.35 m/s on an empty street becomes a 0.3 m/s shuffle in the crush at the
 *    Parade Ground gate. This is what makes a crowd look like a crowd rather
 *    than a swarm of ball bearings.
 *  - NOBODY TELEPORTS THROUGH A WALL. Every integration step is tested against
 *    the walkable raster; a blocked step is slid along the obstacle instead.
 *
 * Neighbours come from a linked-list spatial hash rebuilt each simulation step:
 * clearing 2 048 heads plus one link per agent, then 9 bucket walks per query.
 * No N² pass over the crowd anywhere.
 *
 * COST: ~1.5 µs per fully steered agent per simulation step (measured on the
 * shape of the work, not a phone). At 15 Hz with ~200 agents in the near band
 * that is ~0.3 ms per simulation step, i.e. under 0.2 ms of an average 33 ms
 * frame. See useCrowdSimulation for how the bands are scheduled.
 */

import type { WalkableField } from './walkable'

export interface AgentMotion {
  capacity: number
  x: Float32Array
  z: Float32Array
  vx: Float32Array
  vz: Float32Array
  /** Facing, radians. `rotation.y = yaw` points a +Z-forward model along travel. */
  yaw: Float32Array
  /** Current ground speed, m/s. */
  speed: Float32Array
  /** What this person would walk at on an empty street, m/s. */
  prefSpeed: Float32Array
  /** Personal space radius, m (shoulder half-width plus a little). */
  radius: Float32Array
  /** Current steering target (a route waypoint, a queue slot, a stall front). */
  goalX: Float32Array
  goalZ: Float32Array
  /** Where to look while standing still. */
  faceX: Float32Array
  faceZ: Float32Array
  /** 1 = deliberately standing (queueing, watching, waiting for a straggler). */
  hold: Uint8Array
  /**
   * 1 = this person has a PLACE and holds it exactly: a numbered slot on the
   * dance floor, a seat on a bench.
   *
   * Stronger than `hold`, which still lets separation nudge somebody about.
   * A packed dance floor is 0.86 m between neighbours by design, well inside
   * the 2.5 m neighbour radius, so separation alone would shove the whole pack
   * apart within a second — the slot grid is already non-overlapping and must
   * not be renegotiated every frame. It also makes a pinned agent O(1): no
   * neighbour query at all, which is what lets 639 dancers cost nearly nothing.
   */
  pinned: Uint8Array
  /**
   * 1 = this person is pushing INTO a packed crowd to reach a place in it, and
   * accepts contact to get there.
   *
   * A floor at its published density leaves 0.86 m between neighbours, so
   * 0.38 m of clear air between a pair of 0.48 m-wide bodies — less than a
   * third person is wide. The pack is impenetrable by construction, and at
   * full separation strength a newcomer is ejected from it seven times harder
   * than their own legs push them in: the floor plateaued at 70 % full with a
   * hundred people permanently pressed against its back edge, measured.
   *
   * A squeezing agent's separation against PINNED neighbours only is scaled to
   * 0.05, so the goal wins and they advance at roughly 40 % speed — visible
   * effort, steady progress, and a second or two of shoulder overlap on the
   * way in. That overlap is the honest cost: real people turn sideways and
   * brush past, which this layer has no way to represent. It never affects the
   * END state, because the slot grid they are walking to is non-overlapping.
   * Separation against walls and against other walkers is untouched.
   */
  squeeze: Uint8Array
  /**
   * 1 = the current goal is the end of the walk, not a waypoint on the way.
   * Only then does anybody slow down to arrive: easing off at every rounded
   * corner is what makes a crowd look like it is wading through treacle.
   */
  goalIsFinal: Uint8Array
  /** 1 = simulated at all. */
  active: Uint8Array
  /** Smoothed neighbour count, used for the crowd-density speed falloff. */
  density: Float32Array
}

export function createAgentMotion(capacity: number): AgentMotion {
  return {
    capacity,
    x: new Float32Array(capacity),
    z: new Float32Array(capacity),
    vx: new Float32Array(capacity),
    vz: new Float32Array(capacity),
    yaw: new Float32Array(capacity),
    speed: new Float32Array(capacity),
    prefSpeed: new Float32Array(capacity),
    radius: new Float32Array(capacity),
    goalX: new Float32Array(capacity),
    goalZ: new Float32Array(capacity),
    faceX: new Float32Array(capacity),
    faceZ: new Float32Array(capacity),
    hold: new Uint8Array(capacity),
    pinned: new Uint8Array(capacity),
    squeeze: new Uint8Array(capacity),
    goalIsFinal: new Uint8Array(capacity),
    active: new Uint8Array(capacity),
    density: new Float32Array(capacity),
  }
}

// --- spatial hash -----------------------------------------------------------

export interface AgentHash {
  readonly cellSize: number
  readonly invCell: number
  readonly mask: number
  readonly head: Int32Array
  readonly next: Int32Array
  readonly cell: Int32Array
}

export function createAgentHash(capacity: number, cellSize = 2.5): AgentHash {
  // Table ≥ 4× capacity, power of two, so collisions are rare and the index is
  // a mask rather than a modulo.
  let size = 64
  while (size < capacity * 4) size <<= 1
  return {
    cellSize,
    invCell: 1 / cellSize,
    mask: size - 1,
    head: new Int32Array(size),
    next: new Int32Array(capacity),
    cell: new Int32Array(capacity),
  }
}

function hashCell(gx: number, gz: number, mask: number): number {
  // Two large primes — cheap, and spreads a street grid well.
  return ((gx * 73856093) ^ (gz * 19349663)) & mask
}

/** Rebuild the hash for the agents listed in `indices`. O(agents). */
export function rebuildAgentHash(
  hash: AgentHash,
  motion: AgentMotion,
  indices: Int32Array,
  count: number,
): void {
  hash.head.fill(-1)
  for (let k = 0; k < count; k++) {
    const i = indices[k]
    const gx = Math.floor(motion.x[i] * hash.invCell)
    const gz = Math.floor(motion.z[i] * hash.invCell)
    const bucket = hashCell(gx, gz, hash.mask)
    hash.cell[i] = gz * 100003 + gx // exact cell id, to reject hash collisions
    hash.next[i] = hash.head[bucket]
    hash.head[bucket] = i
  }
}

// --- parameters -------------------------------------------------------------

export interface SteeringParams {
  /** Neighbour query radius, m. Beyond ~2.5 m people simply do not react. */
  neighbourRadius: number
  /** Separation strength. */
  separation: number
  /** Reciprocal head-on avoidance strength. */
  avoidance: number
  /** Seconds of look-ahead for the head-on dodge. */
  timeHorizon: number
  /** How strongly a head-on dodge prefers going left, 0-1. */
  keepLeftBias: number
  /** Lateral offset toward the kerb on the left, m. */
  laneOffset: number
  /** Comfortable distance from a wall or railing, m. */
  wallClearance: number
  /** Wall repulsion strength. */
  wallPush: number
  /** Velocity blend time constant, s. Bigger = more deliberate, less twitchy. */
  responseTime: number
  /** Maximum heading change, rad/s. ~2.6 is a brisk pivot, not a snap. */
  maxTurnRate: number
  /** Density falloff: speed /= 1 + densityFalloff × (neighbours − 1). */
  densityFalloff: number
  /** Slowest a moving person goes before they are considered stopped, m/s. */
  minSpeed: number
  /**
   * Nobody exceeds this, m/s, whatever the group catch-up or avoidance terms
   * ask for. 1.9 is a hurried walk; past it people read as jogging.
   */
  maxSpeed: number
  /** Distance at which a waypoint counts as reached, m. */
  arriveRadius: number
  /** Start easing off this far from the final target, m. */
  slowRadius: number
}

export const DEFAULT_STEERING: SteeringParams = {
  neighbourRadius: 2.5,
  separation: 2.2,
  avoidance: 1.6,
  timeHorizon: 2.2,
  keepLeftBias: 0.7,
  laneOffset: 0.9,
  wallClearance: 0.75,
  wallPush: 1.8,
  responseTime: 0.32,
  maxTurnRate: 2.6,
  densityFalloff: 0.22,
  minSpeed: 0.22,
  maxSpeed: 1.9,
  arriveRadius: 1.1,
  slowRadius: 2.5,
}

const gradient = { x: 0, z: 0 }
const probe = { x: 0, z: 0 }

/** Shortest signed angle from `from` to `to`. */
export function angleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2)
  if (d > Math.PI) d -= Math.PI * 2
  if (d < -Math.PI) d += Math.PI * 2
  return d
}

/**
 * `rotation.y` for a model whose forward axis is +Z (the three.js default for
 * anything authored facing the camera). Documented here because the crowd
 * renderer consumes it.
 */
export function headingOf(dx: number, dz: number): number {
  return Math.atan2(dx, dz)
}

/**
 * Advance one agent by `dt`.
 *
 * `avoid = false` is the cheap LOD path: goal seeking, walls and integration
 * only, no neighbour query. Used for people far enough away that a shoulder
 * brush is invisible.
 */
export function stepAgent(
  motion: AgentMotion,
  i: number,
  hash: AgentHash,
  field: WalkableField,
  dt: number,
  params: SteeringParams,
  avoid: boolean,
): void {
  const px = motion.x[i]
  const pz = motion.z[i]
  const radius = motion.radius[i]

  // Pinned: holds its place exactly, turns its head towards what it came to
  // see, and costs one atan2. No neighbour query, no wall query, no integrate.
  if (motion.pinned[i] === 1) {
    motion.vx[i] = 0
    motion.vz[i] = 0
    motion.speed[i] = 0
    // `density` is left as the pinner set it: a dance floor's packing is a
    // known number from its own contract, and measuring it here would mean
    // running the neighbour query this branch exists to skip.
    const fx = motion.faceX[i] - px
    const fz = motion.faceZ[i] - pz
    if (Math.abs(fx) + Math.abs(fz) > 0.05) {
      const delta = angleDelta(motion.yaw[i], headingOf(fx, fz))
      const maxStep = params.maxTurnRate * 0.5 * dt
      motion.yaw[i] += Math.max(-maxStep, Math.min(maxStep, delta))
    }
    return
  }

  let toGoalX = motion.goalX[i] - px
  let toGoalZ = motion.goalZ[i] - pz
  const goalDist = Math.hypot(toGoalX, toGoalZ)

  // --- neighbours -----------------------------------------------------------
  let sepX = 0
  let sepZ = 0
  let avoidX = 0
  let avoidZ = 0
  let neighbours = 0

  if (avoid) {
    const r = params.neighbourRadius
    const r2 = r * r
    const gx = Math.floor(px * hash.invCell)
    const gz = Math.floor(pz * hash.invCell)
    const heading = motion.yaw[i]
    const headX = Math.sin(heading)
    const headZ = Math.cos(heading)

    for (let cz = -1; cz <= 1; cz++) {
      for (let cx = -1; cx <= 1; cx++) {
        const exact = (gz + cz) * 100003 + (gx + cx)
        let j = hash.head[hashCell(gx + cx, gz + cz, hash.mask)]
        while (j >= 0) {
          if (j === i || hash.cell[j] !== exact) {
            j = hash.next[j]
            continue
          }
          const dx = motion.x[j] - px
          const dz = motion.z[j] - pz
          const d2 = dx * dx + dz * dz
          if (d2 > r2 || d2 < 1e-6) {
            j = hash.next[j]
            continue
          }
          const d = Math.sqrt(d2)
          neighbours++

          // Separation, stronger the deeper the personal space is breached, and
          // weaker for people behind you — walkers only dodge what they see.
          const overlap = radius + motion.radius[j] + 0.25
          const strength = d < overlap ? 1 : Math.max(0, (r - d) / (r - overlap))
          const ahead = (dx * headX + dz * headZ) / d
          const visibility = 0.35 + 0.65 * Math.max(0, ahead)
          // Somebody standing in a place of their own — a slot on a packed
          // dance floor, a seat — is pushed past, not steered around. At the
          // midnight density the floor leaves 0.38 m of clear air between
          // shoulders, and a full-strength separation force in a gap that
          // narrow wedges the newcomer solid: six thousand watchdog firings in
          // ten simulated minutes, measured. A third of the force is enough to
          // keep people out of each other while still letting one turn
          // sideways and squeeze through, which is what a real floor does.
          const yielding =
            motion.pinned[j] === 1 ? (motion.squeeze[i] === 1 ? 0.05 : 0.33) : 1
          const push = (strength * visibility * yielding) / d
          sepX -= dx * push
          sepZ -= dz * push

          // Reciprocal avoidance is between two people who will BOTH move.
          // A pinned neighbour will not, so there is nothing to reciprocate
          // and the separation term above is the whole of the response.
          if (motion.pinned[j] === 1) {
            j = hash.next[j]
            continue
          }

          // Reciprocal head-on dodge: only if we are actually closing, and only
          // out to a couple of seconds. Halved because they dodge us too.
          const rvx = motion.vx[i] - motion.vx[j]
          const rvz = motion.vz[i] - motion.vz[j]
          const closing = rvx * dx + rvz * dz
          if (closing < 0) {
            const relSpeed2 = rvx * rvx + rvz * rvz
            if (relSpeed2 > 1e-4) {
              const ttc = -closing / relSpeed2
              if (ttc < params.timeHorizon) {
                const urgency = (1 - ttc / params.timeHorizon) * 0.5
                // Sidestep perpendicular to the line between us. (dz,-dx) is
                // our left; prefer it unless the other side is much better.
                const leftX = dz / d
                const leftZ = -dx / d
                const alreadyLeft = motion.vx[i] * leftX + motion.vz[i] * leftZ
                const sign = alreadyLeft > 0.25 ? 1 : alreadyLeft < -0.6 ? -1 : 1
                const bias = sign > 0 ? 1 : 1 - params.keepLeftBias
                avoidX += leftX * urgency * sign * bias
                avoidZ += leftZ * urgency * sign * bias
              }
            }
          }
          j = hash.next[j]
        }
      }
    }
  }

  // Smooth the crowding estimate so speed does not flicker as people pass.
  const densityBlend = Math.min(1, dt * 3)
  motion.density[i] += (neighbours - motion.density[i]) * densityBlend
  const density = motion.density[i]

  // --- walls ----------------------------------------------------------------
  const clearance = field.clearanceGradient(px, pz, gradient)
  let wallX = 0
  let wallZ = 0
  if (clearance < params.wallClearance + radius) {
    const deficit = params.wallClearance + radius - clearance
    wallX = gradient.x * deficit
    wallZ = gradient.z * deficit
  }

  // --- desired velocity -------------------------------------------------------
  let desiredX = 0
  let desiredZ = 0
  let preferred = 0

  if (motion.hold[i] === 1) {
    // Standing: still resist being shoved into a wall or through someone.
    desiredX = (sepX * params.separation + wallX * params.wallPush) * 0.45
    desiredZ = (sepZ * params.separation + wallZ * params.wallPush) * 0.45
  } else if (goalDist > 1e-4) {
    toGoalX /= goalDist
    toGoalZ /= goalDist

    // Keep left: aim at a point a fixed number of METRES to the left of the
    // target, within whatever room the corridor has, fading out as you arrive.
    // Expressing it as a sideways offset rather than an angle matters: an angle
    // grows without limit as the target gets close, which had people spiralling
    // into every waypoint and fighting the turn-rate limit the whole way there.
    const room = Math.max(0, clearance - radius - 0.2)
    const lane =
      Math.min(params.laneOffset, room) * (density > 6 ? 0.35 : 1) * Math.min(1, goalDist / 8)
    if (lane > 0.05) {
      // Left of travel (x east, z south) is (dz, -dx).
      const offsetX = toGoalX * goalDist + toGoalZ * lane
      const offsetZ = toGoalZ * goalDist - toGoalX * lane
      const renorm = Math.hypot(offsetX, offsetZ)
      if (renorm > 1e-4) {
        toGoalX = offsetX / renorm
        toGoalZ = offsetZ / renorm
      }
    }

    preferred = Math.min(params.maxSpeed, motion.prefSpeed[i]) * field.speedScaleAt(px, pz)
    preferred /= 1 + params.densityFalloff * Math.max(0, density - 1)
    // Ease into the final metre or two rather than stopping dead — but only at
    // the actual destination, never at an intermediate waypoint.
    if (motion.goalIsFinal[i] === 1 && goalDist < params.slowRadius) {
      preferred *= Math.max(0.18, goalDist / params.slowRadius)
    }

    desiredX =
      toGoalX * preferred + sepX * params.separation + avoidX * params.avoidance + wallX * params.wallPush
    desiredZ =
      toGoalZ * preferred + sepZ * params.separation + avoidZ * params.avoidance + wallZ * params.wallPush

    // Never let the avoidance terms turn a walk into a sprint.
    const desiredSpeed = Math.hypot(desiredX, desiredZ)
    const cap = Math.min(params.maxSpeed, Math.max(preferred, params.minSpeed) * 1.25)
    if (desiredSpeed > cap) {
      desiredX = (desiredX / desiredSpeed) * cap
      desiredZ = (desiredZ / desiredSpeed) * cap
    }
  }

  // --- blend, turn-rate limit, integrate ---------------------------------------
  const blend = Math.min(1, dt / params.responseTime)
  let vx = motion.vx[i] + (desiredX - motion.vx[i]) * blend
  let vz = motion.vz[i] + (desiredZ - motion.vz[i]) * blend
  let speed = Math.hypot(vx, vz)

  if (motion.hold[i] === 1) {
    // Standing people look at what they came to see, and turn their head and
    // shoulders to it slowly — never at walking turn rate.
    const fx = motion.faceX[i] - px
    const fz = motion.faceZ[i] - pz
    if (Math.abs(fx) + Math.abs(fz) > 0.05) {
      const delta = angleDelta(motion.yaw[i], headingOf(fx, fz))
      const maxStep = params.maxTurnRate * 0.5 * dt
      motion.yaw[i] += Math.max(-maxStep, Math.min(maxStep, delta))
    }
  } else if (speed > 1e-4) {
    // Bodies rotate at a human rate; the velocity follows the body, not the
    // other way round, which is what kills the jitter in dense packs.
    const want = headingOf(vx, vz)
    const delta = angleDelta(motion.yaw[i], want)
    const maxStep = params.maxTurnRate * dt
    if (delta > maxStep || delta < -maxStep) {
      const clamped = motion.yaw[i] + (delta > 0 ? maxStep : -maxStep)
      // Re-aim the velocity along the body, losing a little speed in the turn.
      // Only a real turn costs speed — charging it for every small correction
      // quietly halves everybody's walking pace.
      const turnLoss = 1 - Math.min(0.3, Math.max(0, Math.abs(delta) - 0.3) * 0.35)
      speed *= turnLoss
      vx = Math.sin(clamped) * speed
      vz = Math.cos(clamped) * speed
      motion.yaw[i] = clamped
    } else {
      motion.yaw[i] += delta * Math.min(1, dt * 10)
    }
  }

  if (speed < params.minSpeed * 0.4 && motion.hold[i] === 0 && goalDist > params.arriveRadius) {
    // Jammed solid: keep a token shuffle so the legs still read as walking.
    const nudge = params.minSpeed * 0.4
    vx = Math.sin(motion.yaw[i]) * nudge
    vz = Math.cos(motion.yaw[i]) * nudge
    speed = nudge
  }

  let nx = px + vx * dt
  let nz = pz + vz * dt

  if (!field.isWalkable(nx, nz)) {
    // Axis-separated slide. Dropping only the blocked component is far more
    // robust in a grid world than steering by the obstacle gradient: a person
    // in a one-cell neck has a gradient that points along the neck in both
    // directions at once, so gradient sliding wedges them there for good, which
    // is exactly what used to happen in the alley behind Princess Street.
    if (field.isWalkable(nx, pz)) {
      nz = pz
      vz = 0
    } else if (field.isWalkable(px, nz)) {
      nx = px
      vx = 0
    } else {
      // Still blocked on both axes: take the best single cell step that is open
      // and points most nearly where we want to go. Somebody in a corridor can
      // then always make progress along it, whatever their velocity was doing.
      const wantX = motion.goalX[i] - px
      const wantZ = motion.goalZ[i] - pz
      const wantLen = Math.hypot(wantX, wantZ)
      const ux = wantLen > 1e-4 ? wantX / wantLen : Math.sin(motion.yaw[i])
      const uz = wantLen > 1e-4 ? wantZ / wantLen : Math.cos(motion.yaw[i])
      const reach = Math.max(field.cell, speed * dt)
      let bestX = px
      let bestZ = pz
      let bestScore = -2
      for (let k = 0; k < 8; k++) {
        const angle = (k * Math.PI) / 4
        const ox = Math.cos(angle)
        const oz = Math.sin(angle)
        const score = ox * ux + oz * uz
        if (score <= bestScore) continue
        const tx = px + ox * reach
        const tz = pz + oz * reach
        if (!field.isWalkable(tx, tz)) continue
        bestScore = score
        bestX = tx
        bestZ = tz
      }
      if (bestScore > -2) {
        nx = bestX
        nz = bestZ
        // Keep the body pointing where it is actually going.
        vx = (nx - px) / dt
        vz = (nz - pz) / dt
        const moved = Math.hypot(vx, vz)
        if (moved > params.maxSpeed) {
          vx = (vx / moved) * params.maxSpeed
          vz = (vz / moved) * params.maxSpeed
          nx = px + vx * dt
          nz = pz + vz * dt
        }
        speed = Math.hypot(vx, vz)
      } else {
        // Nothing open at all — stand still rather than clip through anything,
        // and if the ground itself has gone, step back onto it.
        nx = px
        nz = pz
        vx *= 0.3
        vz *= 0.3
        speed = Math.hypot(vx, vz)
        if (!field.isWalkable(px, pz) && field.snap(px, pz, probe, 12)) {
          nx = probe.x
          nz = probe.z
        }
      }
    }
    if (nx !== px || nz !== pz) speed = Math.hypot(nx - px, nz - pz) / dt
  }

  motion.x[i] = nx
  motion.z[i] = nz
  motion.vx[i] = vx
  motion.vz[i] = vz
  motion.speed[i] = speed
}
