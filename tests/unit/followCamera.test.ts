/**
 * THE THIRD-PERSON CAMERA, MEASURED.
 *
 * Third person is the only view in this world, so the camera is how the whole
 * place is experienced, and it is also the one part of a world that cannot be
 * checked from a screenshot: a camera that overshoots by 40 mm, or that is a
 * different camera at 30 fps and 60 fps, looks identical in a still. Driving a
 * browser to find that out was tried on this project and abandoned — sample
 * intervals drifted from 400 ms to 2.2 s under GPU contention, so the numbers
 * measured were the profiler's, not the camera's.
 *
 * So the rig is a pure numeric module and this file drives it in Node:
 *
 *   1. frame-rate independence — the same trajectory at 30 Hz, 60 Hz, 144 Hz
 *      and at a hostile variable timestep;
 *   2. no overshoot past the critical-damping limit, on any axis;
 *   3. the lens is never inside a published solid — driven against
 *      `navigation/festivalSolids`, the same table the player collides with,
 *      including the bridge parapets and the jetty railings;
 *   4. yaw and pitch stay inside their limits under hostile input;
 *   5. no NaN from zero-length velocity or an instantaneous reversal.
 *
 * SCRIPTED MOTION, NOT RECORDED. Every scenario below drives the avatar along
 * a CLOSED-FORM path — position, heading and speed are exact functions of t —
 * because comparing two frame rates needs both runs to see the same avatar at
 * the same instant. Integrating the avatar per frame would make the avatar
 * itself frame-rate dependent and the comparison meaningless.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  FOLLOW_CAMERA,
  createFollowCamera,
  followLag,
  landFollowCamera,
  orbitFollowCamera,
  snapFollowCamera,
  updateFollowCamera,
} from '../../src/world/avatar/camera/followCamera'
import type {
  FollowCameraConfig,
  FollowCameraInput,
  FollowCameraState,
} from '../../src/world/avatar/camera/followCamera'
import {
  EMPTY_OBSTACLES,
  createObstacleIndex,
} from '../../src/world/avatar/camera/obstacles'
import { stepSpring } from '../../src/world/avatar/camera/spring'
import { PHONE_CAMERA } from '../../src/world/avatar/camera/phoneCamera'
import type { ObstacleIndex } from '../../src/world/avatar/camera/obstacles'
import { buildWorldCameraObstacles } from '../../src/world/avatar/camera/worldObstacles'
import { GRAVITY } from '../../src/world/avatar/physics'
import { SPRINT_SPEED } from '../../src/world/avatar/speed'
import {
  BRIDGE_APPROACH_FEET,
  BRIDGE_NAV,
  JETTY_NAV,
  buildFestivalSolids,
  bridgeHeightAt,
  PLAYER_RADIUS,
  createGroundSample,
  createPlayerMove,
  getPlayerNav,
  jettyHeightAt,
} from '../../src/world/navigation'
import type { Solid } from '../../src/world/navigation'

/** The window the controller keeps live around the player, in metres. */
const OBSTACLE_WINDOW = 14

/* ------------------------------------------------------------------ *
 * Scripted avatars. `at(t)` is exact; nothing integrates.
 * ------------------------------------------------------------------ */

type Avatar = {
  x: number
  z: number
  y: number
  heading: number
  speed: number
}

type Script = (t: number, out: Avatar) => Avatar

/** How a body gets going: v = V(1 - e^(-t/T)), distance in closed form. */
const RAMP_T = 0.9
const rampSpeed = (t: number, top: number) => top * (1 - Math.exp(-t / RAMP_T))
const rampDistance = (t: number, top: number) =>
  top * (t - RAMP_T * (1 - Math.exp(-t / RAMP_T)))

/**
 * A sprint round a constant-radius bend. The hardest case for a follow camera:
 * the target accelerates AND its heading sweeps the whole time, so every
 * velocity feed-forward in the rig is exercised at once.
 */
function arcRun(centreX: number, centreZ: number, radius: number, top = SPRINT_SPEED): Script {
  return (t, out) => {
    const s = rampDistance(t, top)
    const theta = s / radius
    out.x = centreX + radius * Math.sin(theta)
    out.z = centreZ + radius * Math.cos(theta)
    out.y = 0
    // Tangent is d/ds of the above: (cos, -sin). Avatar forward is
    // (-sin h, -cos h), so solve both components rather than one.
    out.heading = Math.atan2(-Math.cos(theta), Math.sin(theta))
    out.speed = rampSpeed(t, top)
    return out
  }
}

/** Straight line, for the settle and overshoot measurements. */
function straightRun(x: number, z: number, heading: number, top = SPRINT_SPEED): Script {
  const dirX = -Math.sin(heading)
  const dirZ = -Math.cos(heading)
  return (t, out) => {
    const s = rampDistance(t, top)
    out.x = x + dirX * s
    out.z = z + dirZ * s
    out.y = 0
    out.heading = heading
    out.speed = rampSpeed(t, top)
    return out
  }
}

function freshInput(avatar: Avatar): FollowCameraInput {
  return {
    x: avatar.x,
    y: avatar.y,
    z: avatar.z,
    groundY: avatar.y,
    heading: avatar.heading,
    speed: avatar.speed,
    topSpeed: SPRINT_SPEED,
    zoom: 0,
    time: 0,
  }
}

/**
 * Drive a rig over a list of timesteps. `onFrame` sees the state AFTER each
 * step; `orbitRate` is radians/second of steady hand-drag, applied as a
 * per-frame delta so that the drag itself is frame-rate independent and the
 * comparison measures the camera rather than the input.
 */
function drive(
  script: Script,
  steps: readonly number[],
  options: {
    cfg?: FollowCameraConfig
    orbitRate?: number
    orbitPitchRate?: number
    groundAt?: (x: number, z: number) => number
    /**
     * A windowed obstacle table, refreshed around the player BEFORE each
     * update — the order the controller does it in. Getting that order wrong
     * is not a detail: refreshing afterwards leaves the first frame casting
     * against an empty window, which reads as the camera failing to collide
     * with something it was never told about.
     */
    index?: ObstacleIndex
    /** Where the player has dragged the pitch to before the run starts. */
    pitch?: number
    onFrame?: (state: FollowCameraState, t: number, avatar: Avatar) => void
  } = {},
): FollowCameraState {
  const cfg = options.cfg ?? FOLLOW_CAMERA
  const obstacles = options.index?.active ?? EMPTY_OBSTACLES
  const avatar: Avatar = { x: 0, z: 0, y: 0, heading: 0, speed: 0 }

  script(0, avatar)
  const input = freshInput(avatar)
  if (options.groundAt) input.groundAt = options.groundAt
  const state = createFollowCamera(cfg, avatar.heading)
  state.orbitYaw = avatar.heading
  if (options.pitch !== undefined) state.orbitPitch = options.pitch
  options.index?.refresh(avatar.x, avatar.z, OBSTACLE_WINDOW)
  updateFollowCamera(state, cfg, input, 0, obstacles)

  let t = 0
  for (const dt of steps) {
    t += dt
    script(t, avatar)
    input.x = avatar.x
    input.y = avatar.y
    input.z = avatar.z
    input.groundY = avatar.y
    input.heading = avatar.heading
    input.speed = avatar.speed
    input.time = t

    if (options.orbitRate || options.orbitPitchRate) {
      orbitFollowCamera(
        state,
        cfg,
        (options.orbitRate ?? 0) * dt,
        (options.orbitPitchRate ?? 0) * dt,
        t,
      )
    }

    options.index?.refresh(avatar.x, avatar.z, OBSTACLE_WINDOW)
    updateFollowCamera(state, cfg, input, dt, obstacles)
    options.onFrame?.(state, t, avatar)
  }

  return state
}

/** A run of `blocks` blocks of `blockSeconds`, each filled by `perBlock` steps. */
function evenSteps(blocks: number, blockSeconds: number, perBlock: number): number[] {
  const steps: number[] = []
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < perBlock; i++) steps.push(blockSeconds / perBlock)
  }
  return steps
}

/**
 * A hostile but HONEST variable timestep: every block still sums to exactly
 * `blockSeconds`, so the two runs can be compared at block boundaries, but
 * inside a block the frame times swing between 4 ms and the controller's own
 * 50 ms clamp — a real GC hitch next to a real 240 Hz frame.
 */
function jitterSteps(blocks: number, blockSeconds: number, seed = 12345): number[] {
  let s = seed >>> 0
  const rand = () => {
    // xorshift32: deterministic, so a failure is reproducible.
    s ^= s << 13
    s >>>= 0
    s ^= s >> 17
    s ^= s << 5
    s >>>= 0
    return s / 4294967296
  }

  const steps: number[] = []
  for (let b = 0; b < blocks; b++) {
    const raw: number[] = []
    let total = 0
    while (total < blockSeconds) {
      const dt = 0.004 + rand() * 0.046
      raw.push(dt)
      total += dt
    }
    // Normalise so the block lands exactly on the boundary.
    const scale = blockSeconds / total
    for (const dt of raw) steps.push(dt * scale)
  }
  return steps
}

/** Lens position sampled at the end of each block of `perBlock` steps. */
function blockSamples(
  script: Script,
  blocks: number,
  blockSeconds: number,
  steps: readonly number[],
  stepsPerBlock: readonly number[],
  options: Parameters<typeof drive>[2] = {},
): { x: number; y: number; z: number; look: [number, number, number]; fov: number }[] {
  const out: { x: number; y: number; z: number; look: [number, number, number]; fov: number }[] = []
  let frame = 0
  let block = 0
  let nextBoundary = stepsPerBlock[0]
  drive(script, steps, {
    ...options,
    onFrame: (state) => {
      frame++
      if (frame === nextBoundary && block < blocks) {
        out.push({
          x: state.x,
          y: state.y,
          z: state.z,
          look: [state.lookX, state.lookY, state.lookZ],
          fov: state.fov,
        })
        block++
        nextBoundary += stepsPerBlock[block] ?? Number.POSITIVE_INFINITY
      }
    },
  })
  void blockSeconds
  return out
}

function maxDivergence(
  a: readonly { x: number; y: number; z: number }[],
  b: readonly { x: number; y: number; z: number }[],
): number {
  let worst = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y, a[i].z - b[i].z)
    if (d > worst) worst = d
  }
  return worst
}

/* ------------------------------------------------------------------ *
 * Ground truth for penetration: the navigation module's OWN solids,
 * read directly, with no reference to the camera's obstacle table.
 * ------------------------------------------------------------------ */

/**
 * How tall each kind of solid stands above the surface it is planted on.
 *
 * `festivalSolids` publishes plan footprints only — it is a 2D table by design,
 * because a body on the ground does not care how tall a wall is. A camera does.
 * These are the renderers' own published heights where they publish one
 * (`RAIL_HEIGHT` and `PARAPET_HEIGHT` are both 1.05 m) and a deliberately
 * GENEROUS reading everywhere else, because this is the assertion side: over-
 * stating a height can only make the test harder to pass.
 */
const SOLID_HEIGHT: Record<string, number> = {
  railing: 1.05,
  wall: 1.4,
  stall: 2.6,
  fort: 5.3,
  trunk: 12,
  rig: 6,
  speaker: 2.9,
  barricade: 1.1,
  'canopy-post': 2.4,
  equipment: 2.2,
  bench: 0.5,
  lamp: 4.2,
  palm: 8,
  // The shoreline is a wall for the PLAYER (so walking into the channel slides
  // instead of stopping dead) and must not be one for the camera: a lens over
  // the water, looking back at someone on the quay, is the shot this whole
  // promenade exists for.
  shore: 0,
}

/** Plan distance from a point to a solid's footprint, negative inside. */
function solidPlanDistance(solid: Solid, x: number, z: number): number {
  if (solid.kind === 'circle') {
    return Math.hypot(x - solid.x, z - solid.z) - solid.r
  }
  if (solid.kind === 'capsule') {
    const ex = solid.bx - solid.ax
    const ez = solid.bz - solid.az
    const len2 = ex * ex + ez * ez
    let t = len2 > 0 ? ((x - solid.ax) * ex + (z - solid.az) * ez) / len2 : 0
    if (t < 0) t = 0
    else if (t > 1) t = 1
    return Math.hypot(x - (solid.ax + ex * t), z - (solid.az + ez * t)) - solid.r
  }
  // Oriented box: into its own frame, then the exact rectangle distance.
  const dx = x - solid.x
  const dz = z - solid.z
  const u = dx * solid.cu + dz * solid.su
  const v = -dx * solid.su + dz * solid.cu
  const qu = Math.abs(u) - solid.hu
  const qv = Math.abs(v) - solid.hv
  const ou = qu > 0 ? qu : 0
  const ov = qv > 0 ? qv : 0
  return Math.hypot(ou, ov) + Math.min(Math.max(qu, qv), 0)
}

/**
 * The surface a solid is planted on: the bridge deck, the jetty pier, or the
 * ground. The SAME function is handed to `buildWorldCameraObstacles` below as
 * its `baseAt`, which is the point — the controller passes the equivalent, and
 * if the two ever disagree about where a parapet starts then the assertion is
 * measuring one world and the camera is flying through another.
 */
const surfaceAt = (x: number, z: number): number =>
  bridgeHeightAt(x, z) ?? jettyHeightAt(x, z) ?? 0

/** Base height of a solid: whatever surface it is planted on. */
function solidBase(solid: Solid): number {
  const x = solid.kind === 'capsule' ? (solid.ax + solid.bx) / 2 : solid.x
  const z = solid.kind === 'capsule' ? (solid.az + solid.bz) / 2 : solid.z
  return surfaceAt(x, z)
}

type SolidBand = { solid: Solid; bottom: number; top: number; key: string }

function bandsFor(solids: readonly Solid[]): SolidBand[] {
  const out: SolidBand[] = []
  for (const solid of solids) {
    const height = SOLID_HEIGHT[solid.tag] ?? 1
    if (height <= 0) continue
    const bottom = solidBase(solid)
    out.push({ solid, bottom, top: bottom + height, key: solid.tag })
  }
  return out
}

/** How deep a point is inside the nearest band; 0 when it is clear. */
function penetration(bands: readonly SolidBand[], x: number, y: number, z: number): {
  depth: number
  what: string
} {
  let worst = 0
  let what = ''
  for (const band of bands) {
    if (y < band.bottom || y > band.top) continue
    const plan = solidPlanDistance(band.solid, x, z)
    if (plan < 0 && -plan > worst) {
      worst = -plan
      what = band.key
    }
  }
  return { depth: worst, what }
}

/* ------------------------------------------------------------------ *
 * 1. Frame-rate independence
 * ------------------------------------------------------------------ */

describe('frame-rate independence', () => {
  /**
   * 12 s of accelerating bend, sampled every 0.5 s, at three frame rates.
   *
   * A millimetre, over a 12 s sprint round an 18 m bend with the player
   * dragging the view the whole way. Everything in the rig is integrated in
   * closed form, so what is left is the zero-order hold on the AVATAR's own
   * state — and that is second order, which the numbers show directly: the
   * 30-vs-60 figure is 3.7x the 60-vs-144 figure, where a second-order error
   * predicts 3.64x and a first-order one 1.71x. A first-order error means a
   * per-frame constant has crept back in somewhere, and the ratio will say so
   * long before the absolute number gets big enough to see.
   *
   * For the case that must be EXACT rather than merely convergent — constant
   * speed in a straight line, where the target is linear in time and a
   * closed-form spring has nothing to approximate — see the test below.
   */
  const BLOCKS = 24
  const BLOCK = 0.5
  const script = arcRun(0, 0, 18)

  const rates = [
    { hz: 30, perBlock: 15 },
    { hz: 60, perBlock: 30 },
    { hz: 144, perBlock: 72 },
  ] as const

  const samples = rates.map((rate) =>
    blockSamples(
      script,
      BLOCKS,
      BLOCK,
      evenSteps(BLOCKS, BLOCK, rate.perBlock),
      Array.from({ length: BLOCKS }, () => rate.perBlock),
      { orbitRate: 0.35, orbitPitchRate: 0.05 },
    ),
  )

  it('30 Hz and 60 Hz trace the same path', () => {
    const worst = maxDivergence(samples[0], samples[1])
    console.log(`  30 vs 60 Hz divergence: ${(worst * 1000).toFixed(4)} mm`)
    expect(worst).toBeLessThan(1e-3)
  })

  it('60 Hz and 144 Hz trace the same path', () => {
    const worst = maxDivergence(samples[1], samples[2])
    console.log(`  60 vs 144 Hz divergence: ${(worst * 1000).toFixed(4)} mm`)
    expect(worst).toBeLessThan(1e-3)
  })

  it('a hostile variable timestep traces the same path', () => {
    const jitter = jitterSteps(BLOCKS, BLOCK)
    // Rebuild the per-block frame counts: the jitter run has a different number
    // of frames in every block.
    const perBlock: number[] = []
    {
      let acc = 0
      let count = 0
      let boundary = BLOCK
      for (const dt of jitter) {
        acc += dt
        count++
        if (acc > boundary - 1e-9) {
          perBlock.push(count)
          count = 0
          boundary += BLOCK
        }
      }
    }
    const jittered = blockSamples(script, BLOCKS, BLOCK, jitter, perBlock, {
      orbitRate: 0.35,
      orbitPitchRate: 0.05,
    })
    const worst = maxDivergence(samples[1], jittered)
    console.log(`  60 Hz vs jitter (4-50 ms) divergence: ${(worst * 1000).toFixed(4)} mm`)
    expect(worst).toBeLessThan(1e-3)
  })

  /**
   * The case that must be EXACT, not merely convergent.
   *
   * At constant speed in a straight line the camera's target is linear in time,
   * every spring in the rig is integrated in closed form against a linear
   * target, and the answer therefore cannot depend on the step size at all,
   * beyond the handful of ULPs that accumulating `t` in 15 steps rather than 72
   * costs. Which makes it the sharpest instrument in
   * this file: it has no tolerance to hide behind. It is what caught the snap
   * path setting the pitch spring to the unadjusted orbit pitch and then
   * springing the `sprintPitch` gap closed on the next frame, feeding a STEP
   * forward as a ramp at `step / dt` — a rate with dt in its denominator, which
   * is a different rate at every frame rate, and which a spring's whole
   * trajectory then remembers for ever. 1.2 mm of divergence hidden on the one
   * run that should have been flat zero.
   */
  it('is exact to floating point at constant speed in a straight line', () => {
    const script: Script = (t, out) => {
      out.x = 0
      out.z = -SPRINT_SPEED * t
      out.y = 0
      out.heading = 0
      out.speed = SPRINT_SPEED
      return out
    }
    const runs = rates.map((rate) =>
      blockSamples(
        script,
        BLOCKS,
        BLOCK,
        evenSteps(BLOCKS, BLOCK, rate.perBlock),
        Array.from({ length: BLOCKS }, () => rate.perBlock),
      ),
    )
    let worst = 0
    for (let i = 0; i < runs[0].length; i++) {
      worst = Math.max(worst, maxDivergence([runs[0][i]], [runs[1][i]]))
      worst = Math.max(worst, maxDivergence([runs[1][i]], [runs[2][i]]))
    }
    console.log(
      `  constant-velocity run: 30 / 60 / 144 Hz agree to ${(worst * 1e9).toFixed(3)} nm`,
    )
    // A nanometre. Not a tolerance so much as a statement that there is nothing
    // here but rounding: the next-largest error in this file is 330,000 times
    // bigger, and it is the one the avatar's own sampling cannot avoid.
    expect(worst).toBeLessThan(1e-9)
  })

  it('the field of view opens by the same amount at every rate', () => {
    for (let i = 0; i < samples[0].length; i++) {
      expect(samples[0][i].fov).toBeCloseTo(samples[1][i].fov, 3)
      expect(samples[1][i].fov).toBeCloseTo(samples[2][i].fov, 3)
    }
  })
})

/* ------------------------------------------------------------------ *
 * 2. Damping: settle, and no overshoot
 * ------------------------------------------------------------------ */

describe('critical damping', () => {
  /**
   * THE critical-damping limit, stated where it actually holds: a spring whose
   * TARGET IS STILL may approach it but never pass it, for any step size, any
   * response time and any starting velocity. The rig's feel is built out of
   * these, so if the limit holds here it cannot be broken downstream by tuning.
   *
   * It is also the statement that a per-frame lerp cannot make: `value +=
   * (target - value) * k` with k > 1 overshoots, and k is exactly what a
   * frame-rate-naive camera puts there.
   */
  it('a spring released towards a stationary target never passes it', () => {
    let worstPast = 0
    for (const smoothTime of [0.04, 0.085, 0.195, 0.55, 2]) {
      for (const dt of [1 / 240, 1 / 144, 1 / 60, 1 / 30, 0.05]) {
        const spring = { value: -3, velocity: 0 }
        // Twenty response times. A critically damped step is 3(1 + wt)e^(-wt)
        // from a displacement of 3, which needs about 17 of them to fall under
        // a micron — so a fixed iteration count would simply be testing whether
        // the slowest spring in the sweep had finished yet.
        const steps = Math.ceil((20 * smoothTime) / dt)
        for (let i = 0; i < steps; i++) {
          stepSpring(spring, 0, smoothTime, dt)
          // Released from below, so passing the target means going above zero.
          if (spring.value > worstPast) worstPast = spring.value
        }
        expect(Number.isFinite(spring.value)).toBe(true)
        expect(Math.abs(spring.value)).toBeLessThan(1e-6)
      }
    }
    console.log(`  worst excursion past a stationary target: ${(worstPast * 1e9).toFixed(3)} nm`)
    expect(worstPast).toBeLessThanOrEqual(0)
  })

  it('crosses a stationary target at most once, however it was launched', () => {
    /*
     * A spring carrying velocity INTO a target can of course go past it — throw
     * a weight at a wall and it reaches the wall. What critical damping
     * guarantees is that it does so at most ONCE: there is no second crossing,
     * which is to say no oscillation. That is the real distinction from an
     * under-damped spring, and it is the one a camera is felt through, because
     * a single smooth overshoot reads as weight and a second one reads as a
     * wobble.
     */
    let worstCrossings = 0
    for (const smoothTime of [0.04, 0.085, 0.195, 0.55]) {
      for (const dt of [1 / 240, 1 / 60, 1 / 30, 0.05]) {
        for (const v0 of [-12, -0.3, 0.3, 12, 90]) {
          const spring = { value: -3, velocity: v0 }
          let crossings = 0
          let sign = Math.sign(spring.value)
          const steps = Math.ceil((24 * smoothTime) / dt)
          for (let i = 0; i < steps; i++) {
            stepSpring(spring, 0, smoothTime, dt)
            const next = Math.sign(spring.value)
            if (next !== 0 && next !== sign) {
              crossings++
              sign = next
            }
          }
          if (crossings > worstCrossings) worstCrossings = crossings
          expect(Math.abs(spring.value)).toBeLessThan(1e-6)
        }
      }
    }
    console.log(`  worst number of target crossings: ${worstCrossings}`)
    expect(worstCrossings).toBeLessThanOrEqual(1)
  })

  it('settles after a stop without ringing, at the same rate everywhere', () => {
    // Run up to a sprint, then stop dead.
    //
    // The lens does NOT snap to its resting frame the instant the feet stop:
    // the gait filter is still unwinding the sprint framing — 1.5 m of boom
    // against 1.6 m of look-ahead, which nearly but not quite cancel — and the
    // v*smoothTime lag that gives the camera its weight is unwinding with it.
    // So this measures the whole settle, asserts the EXCURSION past the resting
    // frame is small enough to be invisible, and asserts that once the framing
    // itself has stopped moving the approach is strictly monotone: any wobble
    // after that is ringing, and a critically damped rig does not ring.
    const RUN = 4
    const script: Script = (t, out) => {
      const moving = Math.min(t, RUN)
      out.x = 0
      out.z = -rampDistance(moving, SPRINT_SPEED)
      out.y = 0
      out.heading = 0
      out.speed = t < RUN ? rampSpeed(t, SPRINT_SPEED) : 0
      return out
    }

    for (const perBlock of [15, 30, 72]) {
      // The rig is deterministic, so the resting frame is just the end of a
      // first pass; carrying a whole history to find it buys nothing.
      const rest = drive(script, evenSteps(16, 0.5, perBlock))
      let worstExcursion = 0
      let settle = Number.POSITIVE_INFINITY
      let lastDistance = Number.POSITIVE_INFINITY
      let ringing = 0

      drive(script, evenSteps(16, 0.5, perBlock), {
        onFrame: (state, t) => {
          if (t <= RUN) return
          const d = Math.hypot(state.x - rest.x, state.y - rest.y, state.z - rest.z)
          if (d < 0.005 && t - RUN < settle) settle = t - RUN
          // The lens closes in from behind (greater z), so passing the rest
          // point means a smaller z than it.
          const past = rest.z - state.z
          if (past > worstExcursion) worstExcursion = past
          // Two seconds after the stop the gait filter has run four response
          // times and the target is fixed to well under a micron. From there
          // the distance may only shrink.
          if (t > RUN + 2) {
            if (d > lastDistance + 1e-9) ringing++
            lastDistance = d
          }
        },
      })

      console.log(
        `  ${Math.round(perBlock / 0.5)} Hz: settle to 5 mm in ${settle.toFixed(3)} s, ` +
          `excursion past rest ${(worstExcursion * 1000).toFixed(2)} mm, ` +
          `non-monotone frames after the framing stopped: ${ringing}`,
      )
      expect(ringing).toBe(0)
      expect(worstExcursion).toBeLessThan(0.06)
      expect(settle).toBeLessThan(2)
    }
  })

  it('is still when the player is still', () => {
    // Idle jitter: a camera that hums at a standstill is the most visible
    // failure of all, and the easiest to introduce with a noise term.
    const script: Script = (_t, out) => {
      out.x = 4
      out.z = -7
      out.y = 0
      out.heading = 0.6
      out.speed = 0
      return out
    }
    let maxStep = 0
    let prev: [number, number, number] | null = null
    drive(script, evenSteps(10, 0.5, 30), {
      onFrame: (state, t) => {
        if (t > 1 && prev) {
          const step = Math.hypot(state.x - prev[0], state.y - prev[1], state.z - prev[2])
          if (step > maxStep) maxStep = step
        }
        prev = [state.x, state.y, state.z]
      },
    })
    console.log(`  idle: largest frame-to-frame movement ${(maxStep * 1000).toFixed(5)} mm`)
    expect(maxStep).toBeLessThan(1e-6)
  })
})

/* ------------------------------------------------------------------ *
 * 3. The lens is never inside anything
 * ------------------------------------------------------------------ */

describe('camera collision against the published solids', () => {
  const solids = buildFestivalSolids()
  const bands = bandsFor(solids)
  const world = buildWorldCameraObstacles(solids, { baseAt: surfaceAt })

  it('knows about the bridge parapets and the jetty railings', () => {
    const labels = new Set<string>()
    for (const box of world.boxes) labels.add(box.label.split('-')[0])
    for (const cyl of world.cylinders) labels.add(cyl.label.split('-')[0])
    for (const prism of world.prisms) labels.add(prism.label.split('-')[0])
    console.log(
      `  world camera table: ${world.boxes.length} boxes, ` +
        `${world.cylinders.length} cylinders, ${world.prisms.length} prisms ` +
        `from ${solids.length} published solids`,
    )
    expect(labels.has('railing')).toBe(true)
    expect(labels.has('stall')).toBe(true)
  })

  /**
   * Walk the two places the client specifically asked for — over the bridge and
   * out along the jetty gangway — plus a hostile sweep that drags the avatar
   * past every railing on both, with the player ORBITING the whole time so the
   * boom is swung into the rails from every angle.
   */
  const routes: { name: string; script: Script; ground: (x: number, z: number) => number }[] = [
    {
      name: 'bridge, south to north, hugging the east rail',
      script: (t, out) => {
        const z0 = BRIDGE_APPROACH_FEET.south
        const z1 = BRIDGE_APPROACH_FEET.north
        const s = Math.min(rampDistance(t, 3.2), Math.abs(z1 - z0))
        out.x = BRIDGE_NAV.x + BRIDGE_NAV.halfWidth - 0.45
        out.z = z0 - s
        out.y = bridgeHeightAt(out.x, out.z) ?? 0
        out.heading = 0
        out.speed = rampSpeed(t, 3.2)
        return out
      },
      ground: (x, z) => bridgeHeightAt(x, z) ?? jettyHeightAt(x, z) ?? 0,
    },
    {
      name: 'bridge, north to south, hugging the west rail',
      script: (t, out) => {
        const z0 = BRIDGE_APPROACH_FEET.north
        const z1 = BRIDGE_APPROACH_FEET.south
        const s = Math.min(rampDistance(t, 3.2), Math.abs(z1 - z0))
        out.x = BRIDGE_NAV.x - BRIDGE_NAV.halfWidth + 0.45
        out.z = z0 + s
        out.y = bridgeHeightAt(out.x, out.z) ?? 0
        out.heading = Math.PI
        out.speed = rampSpeed(t, 3.2)
        return out
      },
      ground: (x, z) => bridgeHeightAt(x, z) ?? jettyHeightAt(x, z) ?? 0,
    },
    {
      name: 'jetty, shore to head and down the gangway',
      script: (t, out) => {
        const s = Math.min(rampDistance(t, 2.4), JETTY_NAV.length - 0.5)
        out.x = JETTY_NAV.x + JETTY_NAV.ux * s
        out.z = JETTY_NAV.z + JETTY_NAV.uz * s
        out.y = jettyHeightAt(out.x, out.z) ?? 0
        out.heading = Math.atan2(-JETTY_NAV.ux, -JETTY_NAV.uz)
        out.speed = rampSpeed(t, 2.4)
        return out
      },
      ground: (x, z) => jettyHeightAt(x, z) ?? bridgeHeightAt(x, z) ?? 0,
    },
  ]

  for (const route of routes) {
    for (const orbit of [0, 1.1, -1.1]) {
      it(`${route.name} (orbit ${orbit} rad/s): lens stays out of the solids`, () => {
        let worst = 0
        let what = ''
        let where = ''
        drive(route.script, evenSteps(40, 0.5, 30), {
          orbitRate: orbit,
          groundAt: route.ground,
          index: createObstacleIndex(world),
          onFrame: (state) => {
            const hit = penetration(bands, state.x, state.y, state.z)
            if (hit.depth > worst) {
              worst = hit.depth
              what = hit.what
              where = `(${state.x.toFixed(2)}, ${state.y.toFixed(2)}, ${state.z.toFixed(2)})`
            }
          },
        })
        console.log(
          `  ${route.name} @ ${orbit}: worst penetration ` +
            `${(worst * 1000).toFixed(1)} mm${what ? ` into ${what} at ${where}` : ''}`,
        )
        expect(worst).toBeLessThan(0.02)
      })
    }
  }

  /**
   * The phone framing (`camera/phoneCamera`): a 44 % longer, higher boom. The
   * same routes, the same orbiting, the same 20 mm bound — a longer boom must
   * still be pulled in by the same sweep, not poke through a rail.
   */
  const PHONE_CFGS: [string, FollowCameraConfig][] = [
    ['phone portrait', { ...FOLLOW_CAMERA, ...PHONE_CAMERA.portrait }],
    ['phone landscape', { ...FOLLOW_CAMERA, ...PHONE_CAMERA.landscape }],
  ]
  for (const [look, cfg] of PHONE_CFGS) {
    for (const route of routes) {
      it(`${look}: ${route.name} (orbit 1.1 rad/s): lens stays out of the solids`, () => {
        let worst = 0
        let what = ''
        drive(route.script, evenSteps(40, 0.5, 30), {
          cfg,
          orbitRate: 1.1,
          groundAt: route.ground,
          index: createObstacleIndex(world),
          onFrame: (state) => {
            const hit = penetration(bands, state.x, state.y, state.z)
            if (hit.depth > worst) {
              worst = hit.depth
              what = hit.what
            }
          },
        })
        console.log(`  ${look} ${route.name}: worst penetration ${(worst * 1000).toFixed(1)} mm${what ? ` into ${what}` : ''}`)
        expect(worst).toBeLessThan(0.02)
      })
    }
  }

  /**
   * The same invariant, but over the WHOLE walkable world rather than three
   * hand-picked routes.
   *
   * A route proves the camera survives the places you thought to look. This
   * walks a lattice across everywhere a player can stand, drives a short run
   * out of each standable cell in four directions with the view being dragged
   * round, and asserts the same thing every frame: the lens is outside every
   * published solid. It is the sweep that found the aim point being pushed
   * 1.25 m into the play fort's east wall, and it is the reason the collision
   * tests in this file are worth anything — the three routes above would all
   * have passed a camera that only works on a bridge.
   */
  function sweepWorld(cfg: FollowCameraConfig, STRIDE: number) {
    const nav = getPlayerNav()
    const index = createObstacleIndex(world)
    const ground = createGroundSample()
    const groundAt = (x: number, z: number): number => {
      nav.groundAt(x, z, ground)
      return ground.y
    }

    let worst = 0
    let what = ''
    let where = ''
    let tested = 0
    const { minX, maxX, minZ, maxZ } = nav.bounds
    const FRAMES = 80
    const STEP = 0.025
    const move = createPlayerMove()

    for (let x = minX + 3; x < maxX; x += STRIDE) {
      for (let z = minZ + 3; z < maxZ; z += STRIDE) {
        if (!nav.canStand(x, z)) continue
        for (let q = 0; q < 4; q++) {
          const heading = (q * Math.PI) / 2
          /*
           * THE AVATAR OBEYS THE WORLD. Walking it along a free straight line
           * sends it inside the rain tree's own keep-out, and a camera whose
           * aim point is buried has no legal answer — which showed up as 3.7 m
           * of "penetration" that was the TEST walking into a tree, not the
           * camera. So the path is stepped through `nav.move`, the same solver
           * the controller uses, with the same radius: it slides along walls
           * and never enters one, exactly as a player does.
           */
          const path: [number, number, number][] = []
          {
            let px = x
            let pz = z
            for (let f = 0; f <= FRAMES; f++) {
              const step = rampSpeed(f * STEP, 2.6) * STEP
              nav.move(px, pz, -Math.sin(heading) * step, -Math.cos(heading) * step, PLAYER_RADIUS, move)
              px = move.x
              pz = move.z
              path.push([px, move.y, pz])
            }
          }
          const script: Script = (t, out) => {
            const f = Math.min(FRAMES, Math.round(t / STEP))
            out.x = path[f][0]
            out.y = path[f][1]
            out.z = path[f][2]
            out.heading = heading
            out.speed = rampSpeed(t, 2.6)
            return out
          }
          tested++
          drive(script, evenSteps(4, 0.5, 20), {
            cfg,
            // 1.4 rad/s of drag swings the boom through every bearing twice in
            // the two seconds, so no obstacle is approached from one angle only.
            orbitRate: 1.4,
            groundAt,
            index,
            onFrame: (state) => {
              const hit = penetration(bands, state.x, state.y, state.z)
              if (hit.depth > worst) {
                worst = hit.depth
                what = hit.what
                where = `from (${x.toFixed(0)}, ${z.toFixed(0)}) heading ${q}`
              }
            },
          })
        }
      }
    }

    return { worst, what, where, tested }
  }

  it('stays out of the solids from everywhere a player can stand', () => {
    const { worst, what, where, tested } = sweepWorld(FOLLOW_CAMERA, 8)
    console.log(
      `  ${tested} runs from standable ground: worst penetration ` +
        `${(worst * 1000).toFixed(1)} mm${what ? ` into ${what} ${where}` : ''}`,
    )
    expect(tested).toBeGreaterThan(200)
    expect(worst).toBeLessThan(0.02)
  }, 240_000) // the full lattice runs ~84 s on its own, longer beside other files

  // The phone's longer boom over the whole world, on a coarser lattice (a
  // quarter of the runs) so the file's runtime does not double.
  it('phone portrait: stays out of the solids from everywhere a player can stand', () => {
    const { worst, what, where, tested } = sweepWorld({ ...FOLLOW_CAMERA, ...PHONE_CAMERA.portrait }, 16)
    console.log(
      `  phone: ${tested} runs from standable ground: worst penetration ` +
        `${(worst * 1000).toFixed(1)} mm${what ? ` into ${what} ${where}` : ''}`,
    )
    expect(tested).toBeGreaterThan(50)
    expect(worst).toBeLessThan(0.02)
  })
})

/* ------------------------------------------------------------------ *
 * 3b. Grades
 * ------------------------------------------------------------------ */

describe('walking a grade', () => {
  /**
   * An ANALYTIC ramp rather than the live bridge or jetty, deliberately.
   *
   * The bridge deck has been at 2.4 m and is flush with the bank today, and the
   * composition is being re-cut while this is written; a test pinned to
   * whichever height it happens to be this hour would assert nothing about the
   * camera. The gradient is the real one — the jetty's gangway falls at 1:5.16,
   * which is the steepest surface a player can reach — and the geometry under
   * it is a plane, so what the lens does on a grade is measurable without any
   * dependence on where the decks are mounted this week.
   */
  const SLOPE = 1 / 5.16
  const rampGround = (_x: number, z: number) => Math.max(0, Math.min(14, -z)) * SLOPE

  for (const direction of ['down', 'up'] as const) {
    it(`does not clip the deck walking ${direction} a 1:5.16 grade`, () => {
      // Downhill is the hard way round: the ground BEHIND the player is higher
      // than the ground under them, so a floor clamp that reads the character's
      // own height puts the lens inside the deck. 0.70 m of rise over a 3.6 m
      // boom against 0.50 m of total ground clearance.
      const script: Script = (t, out) => {
        const s = Math.min(rampDistance(t, 2.2), 26)
        out.z = direction === 'down' ? -14 + s : -s
        out.x = 0
        out.y = rampGround(out.x, out.z)
        out.heading = direction === 'down' ? Math.PI : 0
        out.speed = rampSpeed(t, 2.2)
        return out
      }

      let worstBelow = 0
      let worstBelowNaive = 0
      // Pitched to the configured FLOOR of the orbit, which is the framing the
      // clamp is load-bearing in: at `pitchMin` the boom puts the lens 0.72 m
      // BELOW the aim point, which is exactly the ground clearance, so the
      // whole of the lens's height comes from the clamp and nothing else.
      const flat = { groundAt: rampGround, pitch: FOLLOW_CAMERA.pitchMin }
      drive(script, evenSteps(40, 0.5, 30), {
        ...flat,
        onFrame: (state) => {
          const below = rampGround(state.x, state.z) - state.y
          if (below > worstBelow) worstBelow = below
        },
      })
      // The same run with no terrain function, which is what the rig did
      // before: the control, and expected to fail the invariant downhill.
      drive(script, evenSteps(40, 0.5, 30), {
        pitch: FOLLOW_CAMERA.pitchMin,
        onFrame: (state) => {
          const below = rampGround(state.x, state.z) - state.y
          if (below > worstBelowNaive) worstBelowNaive = below
        },
      })
      console.log(
        `  ${direction}hill: lens below the deck ${(worstBelow * 1000).toFixed(1)} mm ` +
          `(without a terrain function: ${(worstBelowNaive * 1000).toFixed(1)} mm)`,
      )
      expect(worstBelow).toBeLessThan(0.001)
    })
  }

  it('does not swing wildly as the grade starts and ends', () => {
    // A break of slope is a corner in the ground, and the aim point follows the
    // feet straight through it. What must not happen is the lens jumping: the
    // clamp is a hard floor, so the test is that the frame-to-frame vertical
    // step stays within what the follow spring could have produced on its own.
    const script: Script = (t, out) => {
      const s = Math.min(rampDistance(t, 2.2), 26)
      out.x = 0
      out.z = -s
      out.y = rampGround(out.x, out.z)
      out.heading = 0
      out.speed = rampSpeed(t, 2.2)
      return out
    }
    let worstStep = 0
    let prevY: number | null = null
    drive(script, evenSteps(40, 0.5, 60), {
      groundAt: rampGround,
      onFrame: (state) => {
        if (prevY !== null) {
          const step = Math.abs(state.y - prevY)
          if (step > worstStep) worstStep = step
        }
        prevY = state.y
      },
    })
    // At 60 Hz, 2.2 m/s up a 1:5.16 grade is 7.1 mm of real rise a frame.
    console.log(`  break of slope: largest vertical step ${(worstStep * 1000).toFixed(2)} mm/frame`)
    expect(worstStep).toBeLessThan(0.02)
  })
})

/* ------------------------------------------------------------------ *
 * 4. Hostile input
 * ------------------------------------------------------------------ */

describe('hostile input', () => {
  it('keeps pitch inside its limits however hard it is driven', () => {
    const cfg = FOLLOW_CAMERA
    const state = createFollowCamera(cfg, 0)
    const avatar: Avatar = { x: 0, z: 0, y: 0, heading: 0, speed: 0 }
    const input = freshInput(avatar)
    updateFollowCamera(state, cfg, input, 0)

    let worstHigh = Number.NEGATIVE_INFINITY
    let worstLow = Number.POSITIVE_INFINITY
    let t = 0
    for (let i = 0; i < 4000; i++) {
      const dt = 1 / 60
      t += dt
      input.time = t
      // A pointer-capture glitch, a trackpad flick, a stuck stick: thousands of
      // radians a frame, alternating, which is the shape that finds a clamp
      // applied to the wrong variable.
      const kick = (i % 7 < 4 ? 1 : -1) * 1000
      orbitFollowCamera(state, cfg, kick, kick, t)
      updateFollowCamera(state, cfg, input, dt)
      if (state.pitch.value > worstHigh) worstHigh = state.pitch.value
      if (state.pitch.value < worstLow) worstLow = state.pitch.value
      expect(Number.isFinite(state.x)).toBe(true)
    }

    console.log(
      `  pitch under 1000 rad kicks: [${worstLow.toFixed(4)}, ${worstHigh.toFixed(4)}] ` +
        `vs limits [${cfg.pitchMin}, ${cfg.pitchMax}]`,
    )
    // The spring may sit a hair outside while it settles towards a clamped
    // target; what it must not do is leave the band or flip over the pole.
    expect(worstHigh).toBeLessThanOrEqual(cfg.pitchMax + 1e-9)
    expect(worstLow).toBeGreaterThanOrEqual(cfg.pitchMin - 1e-9)
  })

  it('never flips over the pole', () => {
    // At the pitch limits the boom must stay a boom: the up vector is implicit
    // in `lookAt`, so a pitch at ±pi/2 is a gimbal flip and the world rolls.
    expect(FOLLOW_CAMERA.pitchMax).toBeLessThan(Math.PI / 2 - 0.1)
    expect(FOLLOW_CAMERA.pitchMin).toBeGreaterThan(-Math.PI / 2 + 0.1)
  })

  it('survives an instantaneous direction reversal with no NaN', () => {
    const cfg = FOLLOW_CAMERA
    const state = createFollowCamera(cfg, 0)
    const avatar: Avatar = { x: 0, z: 0, y: 0, heading: 0, speed: 0 }
    const input = freshInput(avatar)
    updateFollowCamera(state, cfg, input, 0)

    let t = 0
    for (let i = 0; i < 1200; i++) {
      const dt = 1 / 60
      t += dt
      // Flip the heading by pi every other frame, at a full sprint: the one
      // case where an inferred heading rate is a division by nearly nothing.
      input.heading = i % 2 === 0 ? 0 : Math.PI
      input.speed = SPRINT_SPEED
      input.x += -Math.sin(input.heading) * SPRINT_SPEED * dt
      input.z += -Math.cos(input.heading) * SPRINT_SPEED * dt
      input.time = t
      updateFollowCamera(state, cfg, input, dt)
      expect(Number.isFinite(state.x)).toBe(true)
      expect(Number.isFinite(state.y)).toBe(true)
      expect(Number.isFinite(state.z)).toBe(true)
      expect(Number.isFinite(state.lookX)).toBe(true)
      expect(Number.isFinite(state.fov)).toBe(true)
    }
  })

  it('survives zero-length velocity and a zero timestep', () => {
    const cfg = FOLLOW_CAMERA
    const state = createFollowCamera(cfg, 0)
    const avatar: Avatar = { x: 1, z: 2, y: 0, heading: 0, speed: 0 }
    const input = freshInput(avatar)
    for (let i = 0; i < 100; i++) updateFollowCamera(state, cfg, input, 0)
    expect(Number.isFinite(state.x)).toBe(true)
    for (let i = 0; i < 100; i++) updateFollowCamera(state, cfg, input, 1 / 60)
    expect(Number.isFinite(state.x)).toBe(true)
  })

  it('recovers from a NaN arriving from outside', () => {
    const cfg = FOLLOW_CAMERA
    const state = createFollowCamera(cfg, 0)
    const avatar: Avatar = { x: 0, z: 0, y: 0, heading: 0, speed: 0 }
    const input = freshInput(avatar)
    updateFollowCamera(state, cfg, input, 1 / 60)
    state.posX.value = Number.NaN
    input.time = 1
    updateFollowCamera(state, cfg, input, 1 / 60)
    expect(Number.isFinite(state.x)).toBe(true)
    updateFollowCamera(state, cfg, input, 1 / 60)
    expect(Number.isFinite(state.x)).toBe(true)
  })
})

/* ------------------------------------------------------------------ *
 * 5. The framing the client asked for
 * ------------------------------------------------------------------ */

describe('framing', () => {
  it('pulls back and widens as the player winds up', () => {
    const script = straightRun(0, 0, 0)
    const trail: { speed: number; boom: number; fov: number }[] = []
    drive(script, evenSteps(16, 0.5, 60), {
      onFrame: (state, _t, avatar) => {
        trail.push({ speed: avatar.speed, boom: state.desiredBoom, fov: state.fov })
      },
    })
    const first = trail[0]
    const last = trail[trail.length - 1]
    console.log(
      `  walk -> sprint: boom ${first.boom.toFixed(2)} -> ${last.boom.toFixed(2)} m, ` +
        `fov ${first.fov.toFixed(1)} -> ${last.fov.toFixed(1)} deg`,
    )
    expect(last.boom).toBeGreaterThan(first.boom + 1)
    expect(last.fov).toBeGreaterThan(first.fov + 5)
    // Monotone, so neither ever snaps.
    for (let i = 1; i < trail.length; i++) {
      expect(trail[i].fov).toBeGreaterThanOrEqual(trail[i - 1].fov - 1e-9)
    }
  })

  it('leads the character in the direction of travel at speed', () => {
    const script = straightRun(0, 0, 0)
    let restLead = 0
    let sprintLead = 0
    drive(script, evenSteps(16, 0.5, 60), {
      onFrame: (state, t, avatar) => {
        // How far along the direction of travel the aim point sits, relative to
        // the avatar's own feet.
        const ahead =
          (state.lookX - avatar.x) * -Math.sin(avatar.heading) +
          (state.lookZ - avatar.z) * -Math.cos(avatar.heading)
        if (t < 0.1) restLead = ahead
        if (t > 7) sprintLead = ahead
      },
    })
    console.log(`  look-ahead: ${restLead.toFixed(3)} m at rest -> ${sprintLead.toFixed(3)} m at a sprint`)
    expect(sprintLead).toBeGreaterThan(restLead + 1)
  })

  it('trails its own target rather than tracking it rigidly', () => {
    /*
     * The steady-state lag IS the weight: v * smoothTime, a property of the
     * differential equation and not of the frame rate. Measured on the camera
     * BODY, against the point the body is chasing — not on the aim point, which
     * at a sprint sits 1.14 m AHEAD of the character because the look-ahead
     * pushes it there. Getting those two the wrong way round is how a reviewer
     * concludes the camera leads when it trails, or the reverse.
     */
    const script = straightRun(0, 0, 0)
    const lags: number[] = []
    drive(script, evenSteps(20, 0.5, 60), {
      onFrame: (state, t) => {
        if (t > 8) lags.push(followLag(state))
      },
    })
    const lag = lags[lags.length - 1]
    const expected = SPRINT_SPEED * FOLLOW_CAMERA.sprintPositionSmoothing
    console.log(
      `  lens lag behind its target at a sustained sprint: ${(lag * 1000).toFixed(0)} mm ` +
        `(v * smoothTime predicts ${(expected * 1000).toFixed(0)} mm)`,
    )
    // Within a tenth of the closed-form prediction: anything much under means
    // the camera is welded to the character, anything much over means it is
    // being dragged along behind on a rope.
    expect(lag).toBeGreaterThan(expected * 0.9)
    expect(lag).toBeLessThan(expected * 1.1)
  })
})


/* ------------------------------------------------------------------ *
 * 7. Weight: the camera answers an impact
 *
 * The body has gravity now, so it can ARRIVE. A rig that is perfectly
 * frame-rate independent and collision-free and that does not move when the
 * character hits the ground at 6.9 m/s is a rig bolted to a body with no mass
 * — which is the whole complaint this work came from.
 *
 * Everything below is measured against the closed form of a critically damped
 * impulse response, because that is what the channel IS: velocity v0 into a
 * spring of omega = 2 / smoothTime gives
 *
 *   peak displacement = v0 / (omega * e)   at   t = 1 / omega
 *
 * so the dip's size and its timing are both predictions, not tuning.
 * ------------------------------------------------------------------ */

/**
 * A drop height turned into an arrival speed, using the BODY'S OWN GRAVITY.
 * `avatar/physics` publishes the one copy; a second 9.81 written here would be
 * a camera tested against a world that falls at a different rate from the one
 * the player is in.
 */
const fallVelocity = (height: number) => Math.sqrt(2 * GRAVITY * height)

/** The 2.40 m jetty head, the 1.55 m step from its deck onto the pontoon, and
 *  a kerb. The three arrivals the site actually contains. */
const JETTY_HEAD_FALL = 2.4
const DECK_TO_PONTOON_FALL = 1.55

/** Local clamp, so the scripts below stay closed form and readable. */
const clampTo = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x)

/** A body standing still on flat ground: the clean case for an impulse. */
const STILL: Script = (_t, out) => {
  out.x = 0
  out.z = 0
  out.y = 0
  out.heading = 0
  out.speed = 0
  return out
}

type Frame = {
  t: number
  x: number
  y: number
  z: number
  lookY: number
  springY: number
  aimY: number
}

/**
 * Drive the rig and land the body at `landAt` seconds — at a FRAME BOUNDARY,
 * which every step list here shares, so two frame rates can be compared
 * without the landing itself falling at different instants.
 */
function driveLanding(
  script: Script,
  steps: readonly number[],
  options: {
    landAt?: number
    velocity?: number
    cfg?: FollowCameraConfig
    index?: ObstacleIndex
    groundAt?: (x: number, z: number) => number
    groundY?: (avatar: Avatar) => number
    start?: Avatar
  } = {},
): { frames: Frame[]; state: FollowCameraState } {
  const cfg = options.cfg ?? FOLLOW_CAMERA
  const obstacles = options.index?.active ?? EMPTY_OBSTACLES
  const avatar: Avatar = options.start
    ? { ...options.start }
    : { x: 0, z: 0, y: 0, heading: 0, speed: 0 }

  script(0, avatar)
  const input = freshInput(avatar)
  if (options.groundAt) input.groundAt = options.groundAt
  if (options.groundY) input.groundY = options.groundY(avatar)
  const state = createFollowCamera(cfg, avatar.heading)
  state.orbitYaw = avatar.heading
  options.index?.refresh(avatar.x, avatar.z, OBSTACLE_WINDOW)
  updateFollowCamera(state, cfg, input, 0, obstacles)

  const frames: Frame[] = []
  let t = 0
  let landed = options.landAt === undefined
  for (const dt of steps) {
    t += dt
    script(t, avatar)
    input.x = avatar.x
    input.y = avatar.y
    input.z = avatar.z
    input.groundY = options.groundY ? options.groundY(avatar) : avatar.y
    input.heading = avatar.heading
    input.speed = avatar.speed
    input.time = t

    options.index?.refresh(avatar.x, avatar.z, OBSTACLE_WINDOW)
    updateFollowCamera(state, cfg, input, dt, obstacles)
    /*
     * The arrival is injected AFTER the update of the frame that reaches
     * `landAt`, so the impulse starts at exactly that instant in every run.
     * Injecting it before the update instead starts it one frame earlier — and
     * "one frame" is 33 ms at 30 Hz and 7 ms at 144 Hz, which is 26 mm of
     * difference in the dip and is the test measuring its own harness.
     */
    if (!landed && options.landAt !== undefined && t > options.landAt - 1e-9) {
      landFollowCamera(state, cfg, options.velocity ?? 0)
      landed = true
    }
    frames.push({
      t,
      x: state.x,
      y: state.y,
      z: state.z,
      lookY: state.lookY,
      springY: state.posY.value,
      aimY: input.y + cfg.aimHeight - cfg.sprintAimDrop * state.speedNorm.value,
    })
  }
  return { frames, state }
}

/** Seconds of even steps at a given rate, totalling `seconds`. */
const evenRun = (seconds: number, hz: number) =>
  Array.from({ length: Math.round(seconds * hz) }, () => 1 / hz)

describe('the camera has weight when the body lands', () => {
  const cfg = FOLLOW_CAMERA
  const omega = 2 / cfg.landingSmoothing
  /** Closed-form peak dip for an arrival at `v` m/s. */
  const predictedDip = (v: number) =>
    (cfg.landingKick * Math.min(v, cfg.landingMaxVelocity)) / (omega * Math.E)

  it('dips and settles after the 2.40 m jetty head, on the curve it predicts', () => {
    const v = fallVelocity(JETTY_HEAD_FALL)
    const { frames } = driveLanding(STILL, evenRun(3, 240), { landAt: 0.5, velocity: v })
    const rest = frames[0].y

    let deepest = 0
    let deepestAt = 0
    for (const f of frames) {
      const drop = rest - f.y
      if (drop > deepest) {
        deepest = drop
        deepestAt = f.t - 0.5
      }
    }

    /*
     * Where it has got back to, at a few milestones. `v0 t e^(-wt)` has a long
     * thin tail by construction, so "settled" is stated as a shape rather than
     * as one number: most of it gone in half a second, a millimetre by one
     * second, and EXACTLY zero — the dead zone in `updateFollowCamera` — well
     * before the rig would be asked whether it is still.
     */
    const at = (dt: number) => {
      const f = frames.find((g) => g.t > 0.5 + dt - 1e-9)
      return rest - (f?.y ?? rest)
    }
    const residual = (dt: number) => at(dt) / deepest

    console.log(
      `  2.40 m fall -> ${v.toFixed(2)} m/s: lens dips ${(deepest * 1000).toFixed(1)} mm ` +
        `(closed form ${(predictedDip(v) * 1000).toFixed(1)} mm) at t+${deepestAt.toFixed(3)} s ` +
        `(1/omega = ${(1 / omega).toFixed(3)} s); ` +
        `${(residual(0.5) * 100).toFixed(0)} % of it left at t+0.5 s, ` +
        `${(at(1) * 1000).toFixed(2)} mm at t+1.0 s, ` +
        `${(at(1.2) * 1000).toFixed(2)} mm at t+1.2 s, ` +
        `${(at(1.6) * 1e6).toFixed(0)} nm at t+1.6 s, exactly 0 from t+` +
        `${((frames.find((g) => g.t > 0.6 && g.y === rest)?.t ?? 9) - 0.5).toFixed(2)} s`,
    )

    expect(deepest).toBeGreaterThan(0.09)
    expect(deepest).toBeCloseTo(predictedDip(v), 3)
    // Within one frame of the closed-form peak time. It cannot be closer than
    // that: the peak falls between two samples.
    expect(Math.abs(deepestAt - 1 / omega)).toBeLessThan(1 / 120)
    // Most of the dip is gone within half a second of the impact...
    expect(residual(0.5)).toBeLessThan(0.25)
    expect(at(1.2)).toBeLessThan(1e-3)
    /*
     * ...and the rig is EXACTLY at rest again, not asymptotically nearly so.
     * The dead zone needs BOTH the displacement and the velocity under 0.1 mm
     * (and per second), which for `v0 t e^(-wt)` is the velocity's call: it is
     * the slower of the two to arrive. The velocity half is not optional —
     * without it the channel would snap itself dead on the landing frame, where
     * the displacement is still exactly zero and only the velocity is not.
     */
    for (const f of frames.filter((g) => g.t > 2.4)) expect(f.y).toBe(rest)
  })

  it('never rings: the lens comes back up to rest and does not pass it', () => {
    const v = fallVelocity(JETTY_HEAD_FALL)
    const { frames } = driveLanding(STILL, evenRun(3, 240), { landAt: 0.5, velocity: v })
    const rest = frames[0].y
    // Critically damped from a pure velocity kick: x(t) = v0 t e^(-wt), which is
    // one-signed for all t > 0. So the lens must never go ABOVE its rest height,
    // not by a micron, on any frame.
    let highest = 0
    for (const f of frames) highest = Math.max(highest, f.y - rest)
    console.log(`  overshoot above rest after the settle: ${(highest * 1e6).toFixed(2)} microns`)
    expect(highest).toBeLessThan(1e-6)
  })

  it('scales with the impact velocity, linearly, as the physics is linear', () => {
    const cases = [2.5, fallVelocity(DECK_TO_PONTOON_FALL), fallVelocity(JETTY_HEAD_FALL)]
    const dips = cases.map((v) => {
      const { frames } = driveLanding(STILL, evenRun(2, 240), { landAt: 0.5, velocity: v })
      const rest = frames[0].y
      return Math.max(...frames.map((f) => rest - f.y))
    })
    for (let i = 0; i < cases.length; i++) {
      console.log(`  ${cases[i].toFixed(2)} m/s -> ${(dips[i] * 1000).toFixed(1)} mm dip`)
      expect(dips[i]).toBeCloseTo(predictedDip(cases[i]), 3)
    }
    // Strictly increasing, and in proportion: a harder arrival is a bigger dip.
    expect(dips[1] / dips[0]).toBeCloseTo(cases[1] / cases[0], 2)
    expect(dips[2] / dips[1]).toBeCloseTo(cases[2] / cases[1], 2)
  })

  it('ignores the end of a running stride, which is not a landing', () => {
    // A sprint stride's flight phase ends around 1.2 m/s. If that moved the
    // lens, the camera would shake twice a stride for the whole run.
    const { frames: quiet } = driveLanding(STILL, evenRun(1, 120))
    const { frames: hopped } = driveLanding(STILL, evenRun(1, 120), {
      landAt: 0.25,
      velocity: 1.2,
    })
    for (let i = 0; i < quiet.length; i++) expect(hopped[i].y).toBe(quiet[i].y)
  })

  it('cannot perturb the follow spring, the eye, or the horizontal axes', () => {
    /*
     * THE STRUCTURAL CLAIM, and the negative control for the whole channel.
     *
     * The settle is added to the OUTPUT, after the follow springs, so the
     * springs' own state must be bit-for-bit identical with and without a
     * landing — as must the look-at, which is a separate spring, and x and z,
     * which the channel does not touch at all. Fold the dip into `wantY`
     * instead (the obvious implementation, and the one that would need a
     * midpoint velocity feed-forward to stay second order) and this fails on
     * the first frame after the landing.
     */
    const run = (velocity: number) =>
      driveLanding(arcRun(0, 0, 18), evenRun(4, 120), { landAt: 1, velocity }).frames

    const quiet = run(0)
    const landed = run(fallVelocity(JETTY_HEAD_FALL))
    let movedY = 0
    for (let i = 0; i < quiet.length; i++) {
      expect(landed[i].x).toBe(quiet[i].x)
      expect(landed[i].z).toBe(quiet[i].z)
      expect(landed[i].springY).toBe(quiet[i].springY)
      expect(landed[i].lookY).toBe(quiet[i].lookY)
      movedY = Math.max(movedY, Math.abs(landed[i].y - quiet[i].y))
    }
    // ...and it must actually have DONE something, or the test above passes
    // trivially for a channel that was deleted.
    console.log(`  landing moved the lens ${(movedY * 1000).toFixed(1)} mm and nothing else`)
    expect(movedY).toBeGreaterThan(0.09)
  })

  it('settles identically at 30, 60, 144 Hz and under a hostile timestep', () => {
    const v = fallVelocity(JETTY_HEAD_FALL)
    /*
     * Sampled every 1/6 s, which is the coarsest boundary 30, 60 and 144 Hz all
     * land on exactly (5, 10 and 24 frames) — 144 Hz has no frame at 0.1 s at
     * all, and comparing a frame 3 ms either side of one would be measuring the
     * sampling, not the camera. The landing is at 0.5 s, which is a boundary at
     * every rate here, so all four runs see the impact at the same instant.
     */
    const BEAT = 1 / 6
    const sampleAt = (frames: readonly Frame[]) => {
      const out: number[] = []
      for (let k = 1; k <= 12; k++) {
        const want = k * BEAT
        const f = frames.find((g) => Math.abs(g.t - want) < 1e-9)
        expect(f, `no frame at t = ${want}`).toBeDefined()
        out.push(f!.y)
      }
      return out
    }

    const runs = [30, 60, 144].map((hz) =>
      sampleAt(driveLanding(STILL, evenRun(2, hz), { landAt: 0.5, velocity: v }).frames),
    )
    // The jitter list keeps every boundary exact while swinging the frame time
    // between 4 ms and 50 ms inside each block.
    const jitter = sampleAt(
      driveLanding(STILL, jitterSteps(12, BEAT), { landAt: 0.5, velocity: v }).frames,
    )

    const worst = (a: readonly number[], b: readonly number[]) =>
      Math.max(...a.map((y, i) => Math.abs(y - b[i])))

    console.log(
      `  settle divergence: 30 vs 60 Hz ${(worst(runs[0], runs[1]) * 1e6).toFixed(3)} microns, ` +
        `60 vs 144 Hz ${(worst(runs[1], runs[2]) * 1e6).toFixed(3)} microns, ` +
        `jitter vs 144 Hz ${(worst(jitter, runs[2]) * 1e6).toFixed(3)} microns`,
    )
    // A stationary target makes `stepSpring` exact at any step size, so this is
    // floating-point noise and nothing else — microns, not the millimetre the
    // rest of the rig is allowed.
    expect(worst(runs[0], runs[1])).toBeLessThan(1e-6)
    expect(worst(runs[1], runs[2])).toBeLessThan(1e-6)
    expect(worst(jitter, runs[2])).toBeLessThan(1e-6)
  })

  it('does not settle into the deck, or into the jetty railings', () => {
    /*
     * The dip is applied BEFORE the final sphere cast and before the ground
     * clamp, so an arrival next to a handrail still cannot put the lens inside
     * it — which is the one way this channel could have broken the 0.0 mm
     * penetration the rig already holds.
     */
    const solids = buildFestivalSolids()
    const bands = bandsFor(solids)
    const world = buildWorldCameraObstacles(solids, { baseAt: surfaceAt })
    const index = createObstacleIndex(world)
    const nav = JETTY_NAV
    // The head of the pier, where the 2.40 m of freeboard is and where the
    // railings are: the exact spot the complaint is about.
    const headX = nav.x + nav.ux * (nav.length - 1.2)
    const headZ = nav.z + nav.uz * (nav.length - 1.2)
    const start: Avatar = {
      x: headX,
      z: headZ,
      y: jettyHeightAt(headX, headZ) ?? 0,
      heading: Math.atan2(-nav.ux, -nav.uz),
      speed: 0,
    }
    const held: Script = (_t, out) => {
      out.x = start.x
      out.z = start.z
      out.y = start.y
      out.heading = start.heading
      out.speed = 0
      return out
    }
    const { frames } = driveLanding(held, evenRun(2, 120), {
      landAt: 0.4,
      velocity: fallVelocity(JETTY_HEAD_FALL),
      index,
      groundAt: surfaceAt,
    })
    let worstDepth = 0
    let lowest = Number.POSITIVE_INFINITY
    for (const f of frames) {
      const probe = penetration(bands, f.x, f.y, f.z)
      worstDepth = Math.max(worstDepth, probe.depth)
      const floor = Math.max(surfaceAt(f.x, f.z), start.y) + FOLLOW_CAMERA.minGroundClearance
      lowest = Math.min(lowest, f.y - floor)
    }
    console.log(
      `  landing on the jetty head: worst penetration ${(worstDepth * 1000).toFixed(2)} mm, ` +
        `least ground clearance margin ${(lowest * 1000).toFixed(1)} mm`,
    )
    expect(worstDepth).toBeLessThan(1e-6)
    expect(lowest).toBeGreaterThan(-1e-6)
  })

  it('a flight of steps is heavier than one step, and still not a catapult', () => {
    // Fifty arrivals inside one settle. Each must add, and the total must stay
    // inside the published ceiling rather than flinging the lens.
    const cfgLocal = FOLLOW_CAMERA
    const state = createFollowCamera(cfgLocal, 0)
    const avatar: Avatar = { x: 0, z: 0, y: 0, heading: 0, speed: 0 }
    const input = freshInput(avatar)
    updateFollowCamera(state, cfgLocal, input, 0)
    const rest = state.y
    const v = fallVelocity(JETTY_HEAD_FALL)
    let deepest = 0
    for (let i = 0; i < 400; i++) {
      if (i % 8 === 0) landFollowCamera(state, cfgLocal, v)
      input.time = i / 120
      updateFollowCamera(state, cfgLocal, input, 1 / 120)
      deepest = Math.max(deepest, rest - state.y)
    }
    console.log(
      `  50 arrivals at ${v.toFixed(2)} m/s, one every 67 ms: deepest dip ` +
        `${(deepest * 1000).toFixed(1)} mm (one of them alone is ` +
        `${(predictedDip(v) * 1000).toFixed(1)} mm, ceiling ` +
        `${(cfgLocal.landingMaxDrop * 1000).toFixed(0)} mm)`,
    )
    // Heavier than any one of them...
    expect(deepest).toBeGreaterThan(predictedDip(v))
    // ...and still inside the published ceiling.
    expect(deepest).toBeLessThanOrEqual(cfgLocal.landingMaxDrop + 1e-9)
  })

  it('a teleport is not a landing', () => {
    const cfgLocal = FOLLOW_CAMERA
    const state = createFollowCamera(cfgLocal, 0)
    const avatar: Avatar = { x: 0, z: 0, y: 0, heading: 0, speed: 0 }
    const input = freshInput(avatar)
    updateFollowCamera(state, cfgLocal, input, 0)
    landFollowCamera(state, cfgLocal, 12)
    expect(state.landing.velocity).toBeLessThan(0)
    snapFollowCamera(state, cfgLocal, input)
    expect(state.landing.value).toBe(0)
    expect(state.landing.velocity).toBe(0)
  })

  it('is an impulse, so the call site has to be edge-triggered', () => {
    /*
     * `landFollowCamera` ADDS velocity. That is what makes a flight of steps
     * heavier than one step, and it is also what makes a double call a dip
     * twice as deep — so the contract is that it is called on the one frame
     * `BodyVertical.landed` is true and not off `grounded` going true, which is
     * the same event reported as a level, or off a change in height, which is a
     * fall, a ramp and a step all at once.
     *
     * Measured here rather than asserted in prose, because the failure mode of
     * getting it wrong is a camera that lurches twice as far as it should and
     * looks exactly like a tuning problem.
     */
    const dipFor = (calls: number) => {
      const cfgLocal = FOLLOW_CAMERA
      const state = createFollowCamera(cfgLocal, 0)
      const avatar: Avatar = { x: 0, z: 0, y: 0, heading: 0, speed: 0 }
      const input = freshInput(avatar)
      updateFollowCamera(state, cfgLocal, input, 0)
      const rest = state.y
      // The 0.25 m step, 2.2147 m/s: small enough that a doubled kick is still
      // inside `landingMaxDrop`, so the error shows up as the exact factor of
      // two it is rather than being hidden by the ceiling.
      for (let i = 0; i < calls; i++) landFollowCamera(state, cfgLocal, 2.2147)
      let deepest = 0
      for (let i = 0; i < 480; i++) {
        input.time = i / 240
        updateFollowCamera(state, cfgLocal, input, 1 / 240)
        deepest = Math.max(deepest, rest - state.y)
      }
      return deepest
    }
    const once = dipFor(1)
    const twice = dipFor(2)
    console.log(
      `  one call ${(once * 1000).toFixed(1)} mm, two calls for the same landing ` +
        `${(twice * 1000).toFixed(1)} mm`,
    )
    expect(twice).toBeCloseTo(once * 2, 6)
  })

  it('is wired to the one-frame landing edge in the controller', () => {
    /*
     * The call site itself, asserted against the source. A unit test cannot
     * drive a React component, and this is the half of the contract that lives
     * there: `vertical.landed` is true for exactly one frame, and nothing else
     * in `BodyVertical` is.
     */
    const src = readFileSync(
      join(import.meta.dirname, '..', '..', 'src/world/avatar/ThirdPersonController.tsx'),
      'utf8',
    )
    expect(src).toMatch(/if \(vertical\.landed\) landFollowCamera\(rigCamera, settings, vertical\.impactSpeed\)/)
    // And exactly one call site, so a second one cannot be added quietly.
    expect(src.match(/landFollowCamera\(/g)).toHaveLength(1)
  })

  it('keeps the lens off the deck it fell from, with the floor under the BODY', () => {
    /*
     * `FollowCameraInput.groundY` is the floor under the character, and once
     * gravity existed that stopped being the character's own y: mid-fall off
     * the 2.40 m freeboard the two are the whole fall apart. The controller now
     * feeds the physics layer's sampled surface, and the clamp takes the HIGHER
     * of that and the terrain under the lens — so a lens trailing back over the
     * deck the body just stepped off is held above the DECK, not dropped to the
     * water the body is falling towards.
     *
     * A fall is a far bigger excursion than the 1:5.16 grade that found this
     * bug the first time (0.70 m of terrain difference over a 3.6 m boom, which
     * put the lens 175 mm inside the deck), so it is worth measuring on a step.
     */
    const DECK = 0
    const WATER = -2.4
    // The body walks north off the edge at z = 0 and falls to the water.
    const terrain = (_x: number, z: number) => (z > 0 ? DECK : WATER)
    const v = fallVelocity(JETTY_HEAD_FALL)
    const duration = v / GRAVITY
    const script: Script = (t, out) => {
      out.x = 0
      // 2 m of deck, then over the edge and no further forward.
      out.z = Math.max(-0.001, 2 - 3 * t)
      const u = clampTo(t - 2 / 3, 0, duration)
      out.y = Math.max(WATER, DECK - 0.5 * GRAVITY * u * u)
      out.heading = Math.PI
      out.speed = out.z > 0 ? 3 : 0
      return out
    }
    const { frames } = driveLanding(script, evenRun(2, 120), {
      landAt: 2 / 3 + duration,
      velocity: v,
      groundAt: terrain,
      // What the physics layer publishes: the surface it sampled under the
      // body, which over the edge is the water and not the body's own height.
      groundY: (avatar) => terrain(avatar.x, avatar.z),
    })
    let worst = Number.POSITIVE_INFINITY
    for (const f of frames) {
      const floor = terrain(f.x, f.z) + FOLLOW_CAMERA.minGroundClearance
      worst = Math.min(worst, f.y - floor)
    }
    console.log(
      `  2.40 m step-off: least clearance over the surface under the LENS ` +
        `${(worst * 1000).toFixed(1)} mm`,
    )
    expect(worst).toBeGreaterThan(-1e-6)
  })

  it('refuses a NaN arrival rather than poisoning the rig', () => {
    const cfgLocal = FOLLOW_CAMERA
    const state = createFollowCamera(cfgLocal, 0)
    const avatar: Avatar = { x: 0, z: 0, y: 0, heading: 0, speed: 0 }
    const input = freshInput(avatar)
    updateFollowCamera(state, cfgLocal, input, 0)
    expect(landFollowCamera(state, cfgLocal, Number.NaN)).toBe(0)
    expect(landFollowCamera(state, cfgLocal, Number.POSITIVE_INFINITY)).toBe(0)
    expect(state.landing.velocity).toBe(0)
    updateFollowCamera(state, cfgLocal, input, 1 / 60)
    expect(Number.isFinite(state.y)).toBe(true)
  })
})

/* ------------------------------------------------------------------ *
 * 8. Falling is motion too
 *
 * The eye's vertical feed-forward was sized for a person on a ramp — 6 m/s,
 * against a jetty gangway that tops out at 1.05 m/s. A body that falls off the
 * 2.40 m jetty head arrives at 6.86 m/s, so the clamp bit on real motion, and a
 * feed-forward that is short by a constant is a first-order error: the camera
 * becomes a different camera at every frame rate exactly when it is being
 * watched hardest.
 * ------------------------------------------------------------------ */

describe('a falling body is tracked as motion, not clamped as a teleport', () => {
  const cfg = FOLLOW_CAMERA

  it('the eye lags a free fall by v * lookSmoothing and no more', () => {
    // Terminal-ish steady fall: constant 6.86 m/s, so the spring reaches its
    // closed-form steady state and the lag is a prediction, not a measurement.
    const v = fallVelocity(JETTY_HEAD_FALL)
    const script: Script = (t, out) => {
      out.x = 0
      out.z = 0
      out.y = 40 - v * t
      out.heading = 0
      out.speed = 0
      return out
    }
    const { frames } = driveLanding(script, evenRun(2, 120), {
      groundY: () => -5,
      groundAt: () => -5,
    })
    const late = frames.filter((f) => f.t > 1)
    /*
     * The target is falling, so the spring trails it UPWARD: spring.ts's
     * particular solution is `target - V * smoothTime` for a target moving at V,
     * and V here is -v. So the eye sits v * lookSmoothing ABOVE the aim point,
     * exactly, once the transient has gone.
     */
    let worst = 0
    for (const f of late) worst = Math.max(worst, Math.abs(f.lookY - f.aimY - v * cfg.lookSmoothing))
    console.log(
      `  free fall at ${v.toFixed(2)} m/s: eye lag error vs v * lookSmoothing ` +
        `(${(v * cfg.lookSmoothing * 1000).toFixed(0)} mm) = ${(worst * 1000).toFixed(3)} mm`,
    )
    // If MAX_RISE_RATE is put back to 6, the fed-forward rate is short by
    // 0.86 m/s and this error jumps by two orders of magnitude.
    expect(worst).toBeLessThan(1e-3)
  })

  it('traces the same fall at 30, 60 and 144 Hz', () => {
    const v = fallVelocity(JETTY_HEAD_FALL)
    const script: Script = (t, out) => {
      out.x = 0
      out.z = 0
      out.y = 40 - v * t
      out.heading = 0
      out.speed = 0
      return out
    }
    // 1/6 s again: the coarsest grid 30, 60 and 144 Hz share exactly.
    const sampleAt = (frames: readonly Frame[]) => {
      const out: { x: number; y: number; z: number }[] = []
      for (let k = 1; k <= 6; k++) {
        const f = frames.find((g) => Math.abs(g.t - k / 6) < 1e-9)
        expect(f, `no frame at t = ${k / 6}`).toBeDefined()
        out.push({ x: f!.x, y: f!.y, z: f!.z })
      }
      return out
    }
    const runs = [30, 60, 144].map((hz) =>
      sampleAt(
        driveLanding(script, evenRun(1, hz), { groundY: () => -5, groundAt: () => -5 }).frames,
      ),
    )
    const a = maxDivergence(runs[0], runs[1])
    const b = maxDivergence(runs[1], runs[2])
    console.log(
      `  falling: 30 vs 60 Hz ${(a * 1000).toFixed(4)} mm, 60 vs 144 Hz ${(b * 1000).toFixed(4)} mm`,
    )
    expect(a).toBeLessThan(1e-3)
    expect(b).toBeLessThan(1e-3)
  })
})
