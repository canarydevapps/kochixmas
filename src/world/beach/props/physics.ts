/**
 * THE BEACH TOYS' PHYSICS. Pure numbers: no three.js, no React, no clock.
 *
 * Beach balls and rubber ducks are light spheres on a tiny custom integrator:
 * gravity, quadratic air drag, buoyancy against still water with heavy
 * damping (so they bob and settle), bounce and rolling resistance on the sand
 * (whose slope comes from `beach/plan.sandY`), and walls: the buoy rope and the
 * dry edges are the beach's own `shore` solids (`beachSolids`), the poles and
 * loungers are bumpers near the ground, and the land side is a soft spring.
 *
 * DETERMINISM IS THE POINT. Every client must put a kicked ball in the same
 * place, so a body only ever moves in fixed `STEP_MS` steps counted from the
 * server time of the last event that touched it (`t`, integer ms). Same start
 * state + same steps = same answer on every machine. Nothing here reads a
 * clock, a random number or the wave renderer; the visual swell is added by
 * the renderer afterwards and never fed back.
 *
 * A body that has come to rest SLEEPS (no more steps). A sleeper afloat drifts
 * on a slow zero-mean current that is a pure function of time (`driftAt`), so
 * ducks keep wandering without anybody simulating them. Every body is forced
 * to sleep `MAX_AWAKE_MS` after its last event, which bounds the catch-up work
 * for a late arrival replaying an old throw.
 *
 * FRAME: world metres, +x east (out to sea), +z south, y up.
 */

import { GRAVITY } from '../../avatar/physics/gravity'

/* ----------------------------------------------------------- constants --- */

/** Fixed simulation step, ms. An integer so step times stay exact. */
export const STEP_MS = 20
export const STEP_S = STEP_MS / 1000
/** Gravity, m/s^2: the world's one constant. */
export const G = GRAVITY
/** Every body sleeps at the latest this long after its last event, ms. */
export const MAX_AWAKE_MS = 25_000
/** Still for this many steps in a row and a body sleeps. */
const STILL_STEPS = 20

/** How each toy behaves. */
export type BodySpec = {
  /** Collision radius, metres. */
  r: number
  /** Fraction of the radius under water when floating at rest (0..2). */
  eqFrac: number
  /** Quadratic air drag, 1/m: a = -c |v| v. */
  airDrag: number
  /** Bounce off sand, 0..1. */
  restitution: number
  /** Horizontal drag afloat, 1/s. */
  waterDrag: number
  /** Rolling (or sliding) resistance on dry sand, as a fraction of g. */
  rolling: number
  /** Share of the slope's pull that acts (3/5 for a rolling shell, 1 for sliding). */
  slopePull: number
  /** Bounce off a walker on dry land, 0..1. */
  kickE: number
  /** A running kick lofts the toy this much (vy per m/s of approach). */
  kickLift: number
  /** Thrown at this speed, m/s. */
  throwSpeed: number
}

export const BALL_SPEC = (r: number): BodySpec => ({
  r,
  eqFrac: 0.45,
  // A beach ball is all surface: terminal velocity about 9 m/s.
  airDrag: 0.12,
  restitution: 0.55,
  waterDrag: 0.8,
  rolling: 0.3,
  slopePull: 0.6,
  kickE: 0.7,
  kickLift: 0.32,
  throwSpeed: 11,
})

export const DUCK_SPEC = (scale: number): BodySpec => ({
  r: 0.27 * scale,
  eqFrac: 0.41,
  airDrag: 0.05,
  restitution: 0.35,
  waterDrag: 1.3,
  rolling: 0.65,
  slopePull: 1,
  kickE: 0.45,
  kickLift: 0.18,
  throwSpeed: 9,
})

/* ---------------------------------------------------------- the world --- */

export type Wall =
  /** A rope, a dry edge: stops a body at any height. */
  | { kind: 'capsule'; ax: number; az: number; bx: number; bz: number; r: number; tall: boolean }
  /** A pole: stops a body near the ground. */
  | { kind: 'circle'; x: number; z: number; r: number }
  /** A lounger. `(cu, su)` is its +u axis. */
  | { kind: 'box'; x: number; z: number; hu: number; hv: number; cu: number; su: number }

export type Env = {
  /** Sand (or land) height at a point, world y. */
  floorY: (x: number, z: number) => number
  /** Still water, world y. */
  waterY: number
  walls: readonly Wall[]
  /** Soft box: outside it a body is sprung back in. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number }
}

/** One toy's simulated state. Plain numbers so it copies and compares. */
export type Body = {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  /** Server time this state is for, integer ms. */
  t: number
  awake: boolean
  /** `t` of the event that last woke it. */
  wokeAt: number
  /** Asleep since (ms); the drift is measured from here. */
  sleptAt: number
  /** Asleep afloat: the current carries it. */
  afloat: boolean
  /** Touching the sand this step. */
  grounded: boolean
  /** Consecutive still steps. */
  still: number
}

export function makeBody(x: number, y: number, z: number, t = 0): Body {
  return { x, y, z, vx: 0, vy: 0, vz: 0, t, awake: false, wokeAt: t, sleptAt: t, afloat: false, grounded: true, still: 0 }
}

/** Centre height of a body floating at rest. */
export function floatY(env: Env, spec: BodySpec): number {
  return env.waterY + spec.r * (1 - spec.eqFrac)
}

/** Where a body rests at (x, z): afloat if the water is deep enough, else on the sand. */
export function restY(env: Env, spec: BodySpec, x: number, z: number): { y: number; afloat: boolean } {
  const onSand = env.floorY(x, z) + spec.r
  const afloat = floatY(env, spec)
  return afloat > onSand ? { y: afloat, afloat: true } : { y: onSand, afloat: false }
}

/* ------------------------------------------------------------- drift --- */

/** Peak drift of a sleeper afloat, metres either way. */
export const DRIFT_AMP = 0.9

/**
 * The slow current, as a displacement: zero mean, bounded, a pure function of
 * server time (ms) and a per-toy phase. A sleeper afloat is drawn at
 * `rest + driftAt(now) - driftAt(sleptAt)`.
 */
export function driftAt(tMs: number, phase: number, out: { x: number; z: number }): { x: number; z: number } {
  const t = tMs / 1000
  out.x = DRIFT_AMP * (Math.sin(t * 0.0449 + phase) * 0.7 + Math.sin(t * 0.0171 + phase * 2.3) * 0.3)
  out.z = DRIFT_AMP * (Math.sin(t * 0.0331 + phase * 1.31) * 0.7 + Math.sin(t * 0.0123 + phase * 0.7) * 0.3)
  return out
}

const d0 = { x: 0, z: 0 }
const d1 = { x: 0, z: 0 }

/**
 * Where a body really is at `now` (ms): its state, plus the current's drift
 * for a sleeper afloat, kept inside the walls. Writes into `out`.
 */
export function effectivePosition(
  b: Body,
  spec: BodySpec,
  env: Env,
  phase: number,
  now: number,
  out: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  out.x = b.x
  out.y = b.y
  out.z = b.z
  if (!b.awake && b.afloat) {
    driftAt(now, phase, d1)
    driftAt(b.sleptAt, phase, d0)
    out.x += d1.x - d0.x
    out.z += d1.z - d0.z
    keepInside(out, spec.r, env, null)
    // Drifted into the shallows: sit on the sand instead of in it.
    const floor = env.floorY(out.x, out.z) + spec.r
    if (out.y < floor) out.y = floor
  }
  return out
}

/* ------------------------------------------------------------ walls --- */

type Vel = { vx: number; vy: number; vz: number }

/**
 * Push a point (a body's centre) out of every wall and back inside the soft
 * bounds. With `v`, the velocity is bounced off what it hit. Returns true if
 * anything was hit.
 */
export function keepInside(p: { x: number; y: number; z: number }, r: number, env: Env, v: Vel | null, e = 0.35): boolean {
  let hit = false
  const nearGround = p.y - r < env.floorY(p.x, p.z) + 0.9
  for (const w of env.walls) {
    let nx = 0
    let nz = 0
    let depth = 0
    if (w.kind === 'capsule') {
      if (!w.tall && !nearGround) continue
      const abx = w.bx - w.ax
      const abz = w.bz - w.az
      const len2 = abx * abx + abz * abz
      let s = len2 > 0 ? ((p.x - w.ax) * abx + (p.z - w.az) * abz) / len2 : 0
      s = s < 0 ? 0 : s > 1 ? 1 : s
      const cx = w.ax + abx * s
      const cz = w.az + abz * s
      const dx = p.x - cx
      const dz = p.z - cz
      const d = Math.hypot(dx, dz)
      const reach = w.r + r
      if (d >= reach) continue
      if (d > 1e-9) {
        nx = dx / d
        nz = dz / d
      } else {
        nx = -abz
        nz = abx
        const l = Math.hypot(nx, nz) || 1
        nx /= l
        nz /= l
      }
      depth = reach - d
    } else if (w.kind === 'circle') {
      if (!nearGround) continue
      const dx = p.x - w.x
      const dz = p.z - w.z
      const d = Math.hypot(dx, dz)
      const reach = w.r + r
      if (d >= reach) continue
      nx = d > 1e-9 ? dx / d : 1
      nz = d > 1e-9 ? dz / d : 0
      depth = reach - d
    } else {
      if (p.y - r > env.floorY(p.x, p.z) + 0.55) continue
      // Into the box's frame.
      const dx = p.x - w.x
      const dz = p.z - w.z
      const u = dx * w.cu + dz * w.su
      const vv = -dx * w.su + dz * w.cu
      const cu = Math.max(-w.hu, Math.min(w.hu, u))
      const cv = Math.max(-w.hv, Math.min(w.hv, vv))
      let lu = u - cu
      let lv = vv - cv
      let d = Math.hypot(lu, lv)
      if (d >= r) continue
      if (d < 1e-9) {
        // Centre inside: out through the nearest face.
        const fu = w.hu - Math.abs(u)
        const fv = w.hv - Math.abs(vv)
        if (fu < fv) {
          lu = Math.sign(u) || 1
          lv = 0
          depth = fu + r
        } else {
          lu = 0
          lv = Math.sign(vv) || 1
          depth = fv + r
        }
        d = 1
      } else depth = r - d
      const nu = lu / d
      const nv = lv / d
      nx = nu * w.cu - nv * w.su
      nz = nu * w.su + nv * w.cu
    }
    p.x += nx * depth
    p.z += nz * depth
    hit = true
    if (v !== null) {
      const vn = v.vx * nx + v.vz * nz
      if (vn < 0) {
        v.vx -= (1 + e) * vn * nx
        v.vz -= (1 + e) * vn * nz
      }
    }
  }
  // The soft bounds: a spring back in, and the outward speed taken off.
  const b = env.bounds
  if (p.x < b.minX) {
    hit = true
    p.x += (b.minX - p.x) * 0.2
    if (v !== null && v.vx < 0) v.vx *= -0.3
  } else if (p.x > b.maxX) {
    hit = true
    p.x += (b.maxX - p.x) * 0.2
    if (v !== null && v.vx > 0) v.vx *= -0.3
  }
  if (p.z < b.minZ) {
    hit = true
    p.z += (b.minZ - p.z) * 0.2
    if (v !== null && v.vz < 0) v.vz *= -0.3
  } else if (p.z > b.maxZ) {
    hit = true
    p.z += (b.maxZ - p.z) * 0.2
    if (v !== null && v.vz > 0) v.vz *= -0.3
  }
  return hit
}

/* -------------------------------------------------------------- step --- */

/** What the last step did, for sounds. */
export type StepNote = { bounce: number; splash: number }

const note: StepNote = { bounce: 0, splash: 0 }

/**
 * Advance one body by exactly one `STEP_MS`. Semi-implicit Euler: forces,
 * velocity, position, then contacts. Returns the step's note (impact speeds),
 * a shared object: read it before the next call.
 */
export function stepBody(b: Body, spec: BodySpec, env: Env): StepNote {
  const dt = STEP_S
  const r = spec.r
  note.bounce = 0
  note.splash = 0

  const wasWet = env.waterY - (b.y - r) > 0

  // Buoyancy and the water's grip, by how much of the body is under.
  const eqDepth = spec.eqFrac * r
  const sub = Math.min(2 * r, Math.max(0, env.waterY - (b.y - r)))
  let ay = -G
  let wet = 0
  if (sub > 0) {
    ay += (G * sub) / eqDepth
    wet = Math.min(1, sub / eqDepth)
  }
  // Air drag, quadratic, only on the part out of the water.
  const speed = Math.hypot(b.vx, b.vy, b.vz)
  const air = spec.airDrag * speed * (1 - 0.8 * wet)
  b.vx -= air * b.vx * dt
  b.vy += (ay - air * b.vy) * dt
  b.vz -= air * b.vz * dt
  if (wet > 0) {
    const kh = Math.exp(-spec.waterDrag * wet * dt)
    const kv = Math.exp(-4.5 * wet * dt)
    b.vx *= kh
    b.vz *= kh
    b.vy *= kv
  }

  b.x += b.vx * dt
  b.y += b.vy * dt
  b.z += b.vz * dt

  // Splashing down.
  if (!wasWet && env.waterY - (b.y - r) > 0) note.splash = Math.max(0, -b.vy)

  // The sand (or the sea floor).
  b.grounded = false
  const floor = env.floorY(b.x, b.z)
  if (b.y - r < floor) {
    b.y = floor + r
    // The surface normal from the slope.
    const h = 0.05
    const gx = (env.floorY(b.x + h, b.z) - env.floorY(b.x - h, b.z)) / (2 * h)
    const gz = (env.floorY(b.x, b.z + h) - env.floorY(b.x, b.z - h)) / (2 * h)
    const nl = Math.hypot(gx, 1, gz)
    const nx = -gx / nl
    const ny = 1 / nl
    const nz = -gz / nl
    const vn = b.vx * nx + b.vy * ny + b.vz * nz
    if (vn < 0) {
      note.bounce = -vn
      // Small hits do not bounce: that is how a ball comes to rest.
      const e = -vn > 0.7 ? spec.restitution * (1 - 0.6 * wet) : 0
      b.vx -= (1 + e) * vn * nx
      b.vy -= (1 + e) * vn * ny
      b.vz -= (1 + e) * vn * nz
      // Sand grabs at an impact a little.
      if (-vn > 0.7) {
        const keep = 0.86
        const tvn = b.vx * nx + b.vy * ny + b.vz * nz
        b.vx = (b.vx - tvn * nx) * keep + tvn * nx
        b.vy = (b.vy - tvn * ny) * keep + tvn * ny
        b.vz = (b.vz - tvn * nz) * keep + tvn * nz
      }
    }
    b.grounded = true
    // Rolling: gravity along the slope already acts through the contact; only
    // part of it does for a rolling shell, so hand the rest back. Then the
    // sand's resistance, which can hold a body still on a gentle slope.
    const pullBack = (1 - spec.slopePull) * G * dt
    b.vx -= pullBack * nx * ny
    b.vz -= pullBack * nz * ny
    const tvx = b.vx - (b.vx * nx + b.vy * ny + b.vz * nz) * nx
    const tvz = b.vz - (b.vx * nx + b.vy * ny + b.vz * nz) * nz
    const ts = Math.hypot(tvx, tvz)
    const stop = spec.rolling * G * dt * (1 - wet * 0.7)
    if (ts <= stop) {
      b.vx -= tvx
      b.vz -= tvz
    } else {
      b.vx -= (tvx / ts) * stop
      b.vz -= (tvz / ts) * stop
    }
  }

  // Walls and bounds.
  keepInside(b, r, env, b, 0.35)

  // Sleep.
  const s2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz
  const restingAfloat = sub > 0 && Math.abs(sub - eqDepth) < 0.02
  if (s2 < 0.06 * 0.06 && (b.grounded || restingAfloat)) b.still += 1
  else b.still = 0
  b.t += STEP_MS
  if (b.still >= STILL_STEPS || b.t - b.wokeAt >= MAX_AWAKE_MS) sleep(b, spec, env)
  return note
}

/** Put a body to sleep where it is. */
export function sleep(b: Body, spec: BodySpec, env: Env): void {
  b.awake = false
  b.vx = 0
  b.vy = 0
  b.vz = 0
  b.still = 0
  b.sleptAt = b.t
  const rest = restY(env, spec, b.x, b.z)
  b.afloat = rest.afloat
  if (rest.afloat) b.y = rest.y
}

/** Wake a body for an event at `t` (integer ms). */
export function wake(b: Body, t: number): void {
  b.awake = true
  b.t = t
  b.wokeAt = t
  b.still = 0
}

/**
 * Step a body forward to `now` (ms). Awake bodies take whole steps until the
 * next would pass `now`; sleepers just follow the clock. Returns the largest
 * bounce and splash of the steps taken.
 */
export function advanceBody(b: Body, spec: BodySpec, env: Env, now: number, out?: StepNote): void {
  if (out) {
    out.bounce = 0
    out.splash = 0
  }
  while (b.awake && b.t + STEP_MS <= now) {
    const n = stepBody(b, spec, env)
    if (out) {
      if (n.bounce > out.bounce) out.bounce = n.bounce
      if (n.splash > out.splash) out.splash = n.splash
    }
  }
}

/* -------------------------------------------------------------- kick --- */

/** A walker, as the toys feel them: a vertical capsule. */
export type Walker = {
  x: number
  /** Feet. */
  y: number
  z: number
  vx: number
  vz: number
  /** Radius, metres. */
  r: number
  /** Height, metres. */
  h: number
}

/**
 * A walker meets a body: push it out of them and hand it their speed along the
 * contact normal, with a bounce, and a lofting pop for a running kick on dry
 * sand. The body must be at its effective position already. Returns the
 * approach speed (0 if they did not touch).
 */
export function kickBody(b: Body, spec: BodySpec, env: Env, w: Walker): number {
  const r = spec.r
  if (b.y + r < w.y || b.y - r > w.y + w.h) return 0
  let dx = b.x - w.x
  let dz = b.z - w.z
  let d = Math.hypot(dx, dz)
  const reach = w.r + r
  if (d >= reach) return 0
  if (d < 1e-6) {
    const s = Math.hypot(w.vx, w.vz)
    dx = s > 1e-6 ? w.vx / s : 1
    dz = s > 1e-6 ? w.vz / s : 0
    d = 1
  }
  const nx = dx / d
  const nz = dz / d
  b.x = w.x + nx * reach
  b.z = w.z + nz * reach
  // How fast walker and body close along the normal.
  const closing = (w.vx - b.vx) * nx + (w.vz - b.vz) * nz
  if (closing <= 0.05) return 0
  const wet = env.waterY - (b.y - r) > 0
  const e = wet ? 0.12 : spec.kickE
  b.vx += nx * closing * (1 + e)
  b.vz += nz * closing * (1 + e)
  if (!wet && closing > 2.2) b.vy = Math.max(b.vy, spec.kickLift * closing)
  return closing
}

/* ------------------------------------------------------------- throw --- */

/**
 * Launch velocity for a throw along the camera's aim. `aim` need not be unit.
 * Lobbed: a level look throws ~17 degrees up; looking down still clears the
 * thrower's feet. Adds the thrower's own ground speed.
 */
export function throwVelocity(
  aimX: number,
  aimY: number,
  aimZ: number,
  speed: number,
  carryX: number,
  carryZ: number,
  out: Vel,
): Vel {
  const h = Math.hypot(aimX, aimZ)
  const l = Math.hypot(aimX, aimY, aimZ) || 1
  const pitch = Math.atan2(aimY / l, h / l)
  const up = Math.min(1.1, Math.max(-0.05, pitch + 0.3))
  const hx = h > 1e-6 ? aimX / h : 0
  const hz = h > 1e-6 ? aimZ / h : 1
  out.vx = hx * Math.cos(up) * speed + carryX
  out.vy = Math.sin(up) * speed
  out.vz = hz * Math.cos(up) * speed + carryZ
  return out
}

/* ----------------------------------------------------------- balloons --- */

/** Sea breeze at a time (ms): onshore, east to west, gusting. m/s. */
export function windAt(tMs: number, out: { x: number; z: number }): { x: number; z: number } {
  const t = tMs / 1000
  out.x = -1.3 - 0.45 * Math.sin(t * 0.13) - 0.2 * Math.sin(t * 0.71 + 1.3)
  out.z = 0.45 * Math.sin(t * 0.071 + 1) + 0.15 * Math.sin(t * 0.53)
  return out
}

/** A loose balloon is gone this long after it was let go, ms. */
export const BALLOON_AWAY_MS = 40_000
/** A balloon is back on its post this long after it was let go, ms. */
export const BALLOON_RESPAWN_MS = 55_000
/** Climb rate a loose balloon settles to, m/s. */
export const BALLOON_CLIMB = 1.25

const wind = { x: 0, z: 0 }

/** A loose balloon's position `dtMs` after it was let go at (x, y, z) with v. Closed form. */
export function balloonFlight(
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  releasedAt: number,
  dtMs: number,
  out: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  // Velocity relaxes to the breeze and the climb rate with time constant 1/k;
  // integrating that exactly keeps it a pure function of time.
  const t = Math.max(0, dtMs) / 1000
  const k = 0.9
  const decay = (1 - Math.exp(-k * t)) / k
  windAt(releasedAt + dtMs * 0.5, wind)
  out.x = x + wind.x * t + (vx - wind.x) * decay
  out.z = z + wind.z * t + (vz - wind.z) * decay
  out.y = y + BALLOON_CLIMB * t + (vy - BALLOON_CLIMB) * decay
  return out
}

/* -------------------------------------------------------------- kites --- */

/**
 * Where a kite flies on its line: from the anchor, `length` metres, at azimuth
 * `az` (radians about +y, 0 = +x) and elevation `el`, swooping a little on its
 * own with the gusts. Local-time visual: pass any seconds.
 */
export function kitePosition(
  ax: number,
  ay: number,
  anchorZ: number,
  length: number,
  az: number,
  el: number,
  tS: number,
  phase: number,
  out: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  // A lazy figure-eight on top of wherever it is being steered.
  const a = az + 0.16 * Math.sin(tS * 0.43 + phase)
  const e = el + 0.07 * Math.sin(tS * 0.86 + phase * 1.7) - 0.05 * Math.abs(Math.sin(tS * 0.43 + phase))
  const ce = Math.cos(e)
  out.x = ax + length * ce * Math.cos(a)
  out.z = anchorZ + length * ce * Math.sin(a)
  out.y = ay + length * Math.sin(e)
  return out
}

/** Azimuth straight down-wind (the breeze blows to -x). */
export const DOWNWIND = Math.PI
/** How far a flyer can steer a kite either side of down-wind, radians. */
export const KITE_STEER = 1.05

/** Elevation at a steer of -1..1: lower at the edges of the wind window. */
export function kiteElevation(steer: number): number {
  return 0.98 - 0.42 * Math.abs(Math.max(-1, Math.min(1, steer)))
}
