/**
 * THE BUMPER CARS: a little 2D physics for ten cars in the arena.
 *
 * Each car is a disc (`CAR_R`) with a heading. Driving pushes it along its
 * heading; the floor grips it sideways (it slides a little, like a real
 * dodgem) and drags it to a stop. Walls and other cars bounce it back with
 * restitution and a kick of spin, which is the whole point of bumper cars.
 *
 * WHO DRIVES WHICH CAR:
 *   self    you, from WASD / the joystick (`input`), simulated here, and your
 *           body's position is the room's record of your car: the ordinary
 *           10 Hz player pose stream carries it to everyone, interpolated.
 *   remote  another player: drawn where their (interpolated) body is, and
 *           solid here as a moving wall (infinite mass), so your car bounces
 *           off theirs and NPC cars do too.
 *   npc     everyone else's empty cars wander and bump on their own. Their
 *           steering targets come from the shared clock (the same for
 *           everybody); the physics runs on each screen, so two screens agree
 *           on where they are heading, not to the centimetre on where they are.
 *
 * Fixed 1/60 s steps from an accumulator: frame rate does not change the
 * driving. Arena frame: origin at the arena's centre, axes along the world's.
 * Heading in the controller's convention: h looks along (-sin h, -cos h).
 */

import { ARENA, ARENA_INNER, toWorld } from './site'

export const CAR_COUNT = 10
/** Collision radius of a car, metres (the body is 1.9 x 1.25 with a rubber skirt). */
export const CAR_R = 0.8
/** How long a go in a bumper car lasts, seconds. */
export const BUMPER_RIDE_S = 50

export const ACCEL = 4.2
export const REVERSE_ACCEL = 2.6
export const MAX_FORWARD = 4.2
export const MAX_REVERSE = 2.0
/** Along-track drag and sideways grip, 1/s. */
export const DRAG = 0.55
export const GRIP = 5.5
export const TURN_RATE = 2.3
export const WALL_BOUNCE = 0.65
export const CAR_BOUNCE = 0.8
export const STEP = 1 / 60

export const DRIVER_NPC = 0
export const DRIVER_SELF = 1
export const DRIVER_REMOTE = 2

export type BumperInput = { throttle: number; steer: number }

/** Arena-local position into world. */
export function arenaToWorld(ax: number, az: number): readonly [number, number] {
  return toWorld(ARENA.cx + ax, ARENA.cz + az)
}

/** World into arena-local. */
export function worldToArena(x: number, z: number): readonly [number, number] {
  const [ox, oz] = toWorld(ARENA.cx, ARENA.cz)
  return [x - ox, z - oz]
}

/** Is a world point on the arena's driving floor (where only drivers can be)? */
export function onArenaFloor(x: number, z: number, pad = 0): boolean {
  const [ax, az] = worldToArena(x, z)
  return Math.abs(ax) <= ARENA_INNER[0] + pad && Math.abs(az) <= ARENA_INNER[1] + pad
}

function hash(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

function wrap(a: number): number {
  return a - Math.round(a / (Math.PI * 2)) * Math.PI * 2
}

export class BumperSim {
  readonly x = new Float64Array(CAR_COUNT)
  readonly z = new Float64Array(CAR_COUNT)
  readonly h = new Float64Array(CAR_COUNT)
  readonly vx = new Float64Array(CAR_COUNT)
  readonly vz = new Float64Array(CAR_COUNT)
  /** Spin from knocks, rad/s (on top of steering). */
  readonly w = new Float64Array(CAR_COUNT)
  readonly driver = new Uint8Array(CAR_COUNT)
  /** Where a remote driver was last seen, arena-local, and when (performance ms; 0 never). */
  readonly seenX = new Float64Array(CAR_COUNT)
  readonly seenZ = new Float64Array(CAR_COUNT)
  readonly seenH = new Float64Array(CAR_COUNT)
  /** Strongest bump the self car took in the last step, m/s (for a jolt). */
  bump = 0
  private acc = 0

  constructor() {
    // Parked in two lines of five down the long (north-south) sides, facing each other across the floor.
    for (let i = 0; i < CAR_COUNT; i += 1) {
      const side = i < 5 ? -1 : 1
      this.x[i] = side * (ARENA_INNER[0] - 2)
      this.z[i] = ((i % 5) - 2) * 3.1
      this.h[i] = side < 0 ? -Math.PI / 2 : Math.PI / 2
    }
  }

  /** Advance by `dt` seconds of frame time at shared ms `nowMs`. */
  step(dt: number, nowMs: number, input: BumperInput): void {
    this.acc = Math.min(this.acc + Math.max(0, dt), 0.25)
    let n = 0
    while (this.acc >= STEP && n < 15) {
      this.acc -= STEP
      this.fixedStep(STEP, nowMs - this.acc * 1000, input)
      n += 1
    }
  }

  /** One fixed step. Public for tests. */
  fixedStep(dt: number, nowMs: number, input: BumperInput): void {
    this.bump = 0
    for (let i = 0; i < CAR_COUNT; i += 1) {
      const d = this.driver[i]
      if (d === DRIVER_REMOTE) {
        // A moving wall where their body is: velocity from how far it moved.
        const vx = (this.seenX[i] - this.x[i]) / dt
        const vz = (this.seenZ[i] - this.z[i]) / dt
        const fast = Math.hypot(vx, vz) > 12
        this.vx[i] = fast ? 0 : vx
        this.vz[i] = fast ? 0 : vz
        this.x[i] = this.seenX[i]
        this.z[i] = this.seenZ[i]
        this.h[i] = this.seenH[i]
        continue
      }
      let throttle = 0
      let steer = 0
      if (d === DRIVER_SELF) {
        throttle = Math.max(-1, Math.min(1, input.throttle))
        steer = Math.max(-1, Math.min(1, input.steer))
      } else {
        const c = npcControl(i, nowMs, this)
        throttle = c.throttle
        steer = c.steer
      }
      this.drive(i, dt, throttle, steer)
    }
    // Collisions: twice through, so a pile-up settles.
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < CAR_COUNT; i += 1) for (let j = i + 1; j < CAR_COUNT; j += 1) this.collidePair(i, j)
      for (let i = 0; i < CAR_COUNT; i += 1) this.collideWalls(i)
    }
  }

  /** Throttle and steer one dynamic car for `dt`. */
  drive(i: number, dt: number, throttle: number, steer: number): void {
    const h = this.h[i]
    const fx = -Math.sin(h)
    const fz = -Math.cos(h)
    const rx = Math.cos(h)
    const rz = -Math.sin(h)
    let vf = this.vx[i] * fx + this.vz[i] * fz
    let vr = this.vx[i] * rx + this.vz[i] * rz
    vf += throttle * (throttle > 0 ? ACCEL : REVERSE_ACCEL) * dt
    vf = Math.max(-MAX_REVERSE, Math.min(MAX_FORWARD, vf))
    vf *= Math.exp(-DRAG * dt * (throttle === 0 ? 2.2 : 1))
    vr *= Math.exp(-GRIP * dt)
    this.vx[i] = fx * vf + rx * vr
    this.vz[i] = fz * vf + rz * vr
    // Steering bites harder with speed, and reverses when backing up (like a car).
    const bite = Math.min(1, 0.45 + Math.abs(vf) / 2.5) * (vf < -0.2 ? -1 : 1)
    this.h[i] = wrap(h + (-steer * TURN_RATE * bite + this.w[i]) * dt)
    this.w[i] *= Math.exp(-3 * dt)
    this.x[i] += this.vx[i] * dt
    this.z[i] += this.vz[i] * dt
  }

  collideWalls(i: number): void {
    if (this.driver[i] === DRIVER_REMOTE) return
    const lim = [ARENA_INNER[0] - CAR_R, ARENA_INNER[1] - CAR_R]
    if (this.x[i] > lim[0] || this.x[i] < -lim[0]) {
      const s = Math.sign(this.x[i])
      this.x[i] = s * lim[0]
      if (this.vx[i] * s > 0) {
        if (this.driver[i] === DRIVER_SELF) this.bump = Math.max(this.bump, Math.abs(this.vx[i]))
        this.w[i] += this.vz[i] * s * 0.5
        this.vx[i] = -this.vx[i] * WALL_BOUNCE
      }
    }
    if (this.z[i] > lim[1] || this.z[i] < -lim[1]) {
      const s = Math.sign(this.z[i])
      this.z[i] = s * lim[1]
      if (this.vz[i] * s > 0) {
        if (this.driver[i] === DRIVER_SELF) this.bump = Math.max(this.bump, Math.abs(this.vz[i]))
        this.w[i] -= this.vx[i] * s * 0.5
        this.vz[i] = -this.vz[i] * WALL_BOUNCE
      }
    }
  }

  collidePair(i: number, j: number): void {
    const mi = this.driver[i] === DRIVER_REMOTE ? 0 : 1
    const mj = this.driver[j] === DRIVER_REMOTE ? 0 : 1
    if (mi + mj === 0) return
    const dx = this.x[j] - this.x[i]
    const dz = this.z[j] - this.z[i]
    const d = Math.hypot(dx, dz)
    if (d >= CAR_R * 2) return
    const nx = d > 1e-6 ? dx / d : 1
    const nz = d > 1e-6 ? dz / d : 0
    const overlap = CAR_R * 2 - d
    const total = mi + mj
    this.x[i] -= (nx * overlap * mi) / total
    this.z[i] -= (nz * overlap * mi) / total
    this.x[j] += (nx * overlap * mj) / total
    this.z[j] += (nz * overlap * mj) / total
    const vn = (this.vx[j] - this.vx[i]) * nx + (this.vz[j] - this.vz[i]) * nz
    if (vn >= 0) return
    const J = (-(1 + CAR_BOUNCE) * vn) / total
    this.vx[i] -= J * mi * nx
    this.vz[i] -= J * mi * nz
    this.vx[j] += J * mj * nx
    this.vz[j] += J * mj * nz
    // A glancing knock spins both a little, opposite ways.
    const vt = (this.vx[j] - this.vx[i]) * -nz + (this.vz[j] - this.vz[i]) * nx
    this.w[i] += vt * 0.25 * mi
    this.w[j] -= vt * 0.25 * mj
    if (this.driver[i] === DRIVER_SELF || this.driver[j] === DRIVER_SELF) this.bump = Math.max(this.bump, -vn)
  }
}

const control = { throttle: 0, steer: 0 }

/**
 * An empty car's driving at `nowMs`: every ~3 s a new aim, from the shared
 * clock: a spot on the floor, or (a third of the time) another car to bump.
 */
export function npcControl(i: number, nowMs: number, sim: BumperSim): { throttle: number; steer: number } {
  const t = nowMs / 1000 / 3 + i * 0.31
  const k = Math.floor(t)
  const r = hash(i + 1, k)
  let tx: number
  let tz: number
  if (r < 0.34) {
    const j = (i + 1 + Math.floor(hash(i + 7, k) * (CAR_COUNT - 1))) % CAR_COUNT
    tx = sim.x[j]
    tz = sim.z[j]
  } else {
    tx = (hash(i + 3, k) * 2 - 1) * (ARENA_INNER[0] - 1.8)
    tz = (hash(i + 5, k) * 2 - 1) * (ARENA_INNER[1] - 1.8)
  }
  const want = Math.atan2(-(tx - sim.x[i]), -(tz - sim.z[i]))
  const diff = wrap(want - sim.h[i])
  // Positive steer turns right (heading down); a target to the left is a positive diff.
  control.steer = Math.max(-1, Math.min(1, -diff * 1.6))
  const far = Math.hypot(tx - sim.x[i], tz - sim.z[i])
  control.throttle = Math.abs(diff) > 1.8 ? (far < 3 ? -0.6 : 0.3) : 0.55 + 0.25 * hash(i + 11, k)
  return control
}

/** Seat (hips) height in a car, over the ground: on top of the tub, so the driver's legs are not buried in it. */
export const CAR_PAN_Y = ARENA.floorY + 0.66
const SIT_HIP = 0.345
const SIT_PITCH = -0.16

/** A figure `heightM` tall sat in a car at arena-local (ax, az), heading h. Writes `out`. */
export function bumperSeatPose(
  ax: number,
  az: number,
  h: number,
  heightM: number,
  out: { clip: string; rate: number; pitch: number; heading: number; x: number; y: number; z: number },
): typeof out {
  const fx = -Math.sin(h)
  const fz = -Math.cos(h)
  // The seat is a little behind the car's middle; the wheel and the hood in front.
  const [hx, hz] = arenaToWorld(ax - fx * 0.2, az - fz * 0.2)
  const hipUp = SIT_HIP * heightM
  out.clip = 'sit'
  out.rate = 0.5
  out.pitch = SIT_PITCH
  out.heading = h
  out.x = hx - fx * hipUp * Math.sin(SIT_PITCH)
  out.z = hz - fz * hipUp * Math.sin(SIT_PITCH)
  out.y = CAR_PAN_Y + 0.04 - hipUp * Math.cos(SIT_PITCH)
  return out
}
