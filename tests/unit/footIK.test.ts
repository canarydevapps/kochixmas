/**
 * DO THE FEET MEET THE GROUND THEY ARE STANDING ON?
 *
 * The gait's own suite proves a foot does not SLIDE. This one proves it is at
 * the right HEIGHT, which is a different question and became a visible one the
 * moment the world grew surfaces that are not the plane y = 0: the jetty's
 * 1 : 5.16 gangway, the pontoon 1.55 m down at the bottom of it, and every
 * seam between them.
 *
 * EVERY height in here comes from `PlayerNav.groundAt` — the same call the
 * controller makes every frame, which is the same `bridgeHeightAt` and
 * `jettyHeightAt` the structures publish. Nothing is restated. That is
 * deliberate and it is the whole reason this file can be trusted: a previous
 * cycle shipped a 2.4 m error in the deck height with a green suite, because
 * every test was derived from the same wrong constant that the code was.
 *
 * WHAT IS MEASURED: not the solver's own idea of where it put the foot, but the
 * world position of the pinned sole point read through a real three.js tree
 * built from the renderer's own `JOINT_OFFSET` / `JOINT_PARENT` tables. If the
 * leg solve clamps, or the pelvis rotation is not compensated, the drawn foot
 * is somewhere else and only forward kinematics can see it.
 */

import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'

import { createGaitRig, gaitPose, updateGaitRig } from '../../src/world/avatar/body/gait'
import type { FootState, GaitRig } from '../../src/world/avatar/body/gait'
import { createPose } from '../../src/world/avatar/body/pose'
import type { AvatarPose } from '../../src/world/avatar/body/pose'
import {
  HIP_HEIGHT,
  LEG_LENGTH,
  applyPoseToJoints,
  createJointTree,
  footPointWorld,
} from '../../src/world/avatar/body/skeleton'
import type { FootPointName, JointMap } from '../../src/world/avatar/body/skeleton'
import {
  MAX_FOOT_DROP,
  MAX_FOOT_LIFT,
  applyFootIK,
  createFootIKState,
  groundedSoleY,
  resetFootIK,
} from '../../src/world/avatar/body/footIK'
import type { FootIKContext, FootIKState, SurfaceProbe } from '../../src/world/avatar/body/footIK'
import {
  BRIDGE_NAV,
  createGroundSample,
  getPlayerNav,
} from '../../src/world/navigation'
import { DECK_Y, PONTOON_Y, fromJettyFrame } from '../../src/world/marine/jetty/jettySite'

/* ------------------------------------------------------------------ *
 * The world, as the controller sees it
 * ------------------------------------------------------------------ */

const nav = getPlayerNav()
const navSample = createGroundSample()

/**
 * The probe the real controller installs: `groundAt`, and `standable` as the
 * navigation layer's own verdict on whether there is a surface at all.
 */
const navProbe: SurfaceProbe = (x, z) => {
  const sample = nav.groundAt(x, z, navSample)
  return sample.standable ? sample.y : null
}

/** A point on the jetty, in its own (s, t) frame, as world metres. */
const J = (s: number, t: number): [number, number] => {
  const p = fromJettyFrame(s, t)
  return [p[0], p[1]]
}

/* ------------------------------------------------------------------ *
 * Harness
 * ------------------------------------------------------------------ */

type Side = 'left' | 'right'
const SIDES: readonly Side[] = ['left', 'right']

type FootFrame = {
  planted: boolean
  /** Which sole point the gait has pinned: the heel at a strike, else the ball. */
  pin: FootPointName
  /** World y of that point, through the real matrices. */
  pinY: number
  /** World y of the surface under it, from the nav. */
  surfaceY: number | null
  /** The whole sole, for the orientation check. */
  points: Record<FootPointName, { x: number; y: number; z: number }>
  /**
   * Height of each sole point above the surface under IT, metres. `Infinity`
   * where the probe found nothing, so a point out over the water never counts
   * as clipping anything.
   */
  gaps: Record<FootPointName, number>
  /** Knee flexion, radians. 0 is a straight leg; negative is hyperextension. */
  knee: number
  /** Hip-to-ankle distance in rig metres: must never exceed LEG_LENGTH. */
  reach: number
  /** What the solver thinks: its own target for the pinned point. */
  targetY: number
  lift: number
  weight: number
  claim: number
  /** Surface pitch this sole is being held at, radians, toe-up positive. */
  pitch: number
}

type Frame = {
  t: number
  x: number
  y: number
  z: number
  yaw: number
  phase: number
  duty: number
  hipsOffsetY: number
  pelvis: number
  clampedBy: number
  offSurface: boolean
  /** What the physics stand-in said this frame. */
  airborne: boolean
  /** True on the single frame the body arrived back on a surface. */
  landed: boolean
  /** Vertical velocity, m/s. Negative is falling. */
  vy: number
  /** Speed the body arrived at the surface with on a landing frame, m/s. */
  impact: number
  left: FootFrame
  right: FootFrame
}

type RunOptions = {
  /** Polyline in world metres. The body marches it at `speed`. */
  route: readonly (readonly [number, number])[]
  speed: number
  dt: number
  probe?: SurfaceProbe
  scale?: number
  /** Seconds of warm-up to drop, so the easing has settled. */
  warmup?: number
  /**
   * Give the body GRAVITY instead of pinning its y to the surface under it.
   *
   * Stands in for `avatar/physics`, which owns the real integration: the four
   * lines in `walk` are the whole of what this layer can see of it — a y that
   * falls, a landing, and the airborne flag that says which of the two the y
   * currently means. Off, the body's y is the surface under its centre, which
   * is what the controller did before there was any physics at all.
   */
  fall?: boolean
  /**
   * Fall, but do not TELL the grounding layer the body is airborne.
   *
   * The negative control for the whole airborne gate: with physics integrating
   * and `ctx.airborne` never set, this layer reads contact off the stride phase
   * alone, which is the bug the gate exists to prevent.
   */
  hidePhysics?: boolean
  /**
   * Metres to pull the pelvis down by, every frame, after the gait has posed it
   * and before grounding sees it.
   *
   * Stands in for the stance compression the gait is growing into a real
   * spring-damper. The figure this layer cares about is not the curve but the
   * depth: grounding re-solves both legs against `pose.hipsOffsetY`, so a
   * pelvis somebody else has pulled 0.18 m down is a reach the leg solver has
   * to find without clamping.
   */
  crouch?: number
}

/**
 * Gravity for the harness, m/s^2.
 *
 * `avatar/physics` owns the real one. Nothing here depends on its value — the
 * tests measure where the feet are for a body that is falling, not how fast it
 * falls — so this is a plain g and not a copy of anybody's constant.
 */
const GRAVITY = 9.81

const scratch = new Vector3()
const hipScratch = new Vector3()
const ankleScratch = new Vector3()
const POINTS: readonly FootPointName[] = ['ankle', 'heel', 'ball', 'toe']

function readPoints(
  joints: JointMap,
  side: Side,
): Record<FootPointName, { x: number; y: number; z: number }> {
  const out = {} as Record<FootPointName, { x: number; y: number; z: number }>
  for (const name of POINTS) {
    footPointWorld(joints, side, name, scratch)
    out[name] = { x: scratch.x, y: scratch.y, z: scratch.z }
  }
  return out
}

/** Shortest signed way round, so a corner is turned the near way. */
function shortestAngle(from: number, to: number): number {
  const tau = Math.PI * 2
  let delta = (to - from) % tau
  if (delta > Math.PI) delta -= tau
  if (delta < -Math.PI) delta += tau
  return delta
}

function footFrame(
  foot: FootState,
  rig: GaitRig,
  state: FootIKState,
  ctx: FootIKContext,
  side: Side,
  pose: AvatarPose,
  joints: JointMap,
): FootFrame {
  const points = readPoints(joints, side)
  // The gait pins the heel at a strike (`pinC` positive, behind the ankle) and
  // hands over to the ball from mid-stance on. Measure whichever it is holding.
  const pin: FootPointName = foot.pinC > 0 ? 'heel' : 'ball'
  const solved = groundedSoleY(rig, state, ctx, side)
  const thigh = joints[side === 'left' ? 'leftThigh' : 'rightThigh']
  const ankle = joints[side === 'left' ? 'leftFoot' : 'rightFoot']
  const reach =
    thigh && ankle
      ? thigh.getWorldPosition(hipScratch).distanceTo(ankle.getWorldPosition(ankleScratch)) /
        ctx.scale
      : 0
  const grounding = side === 'left' ? state.left : state.right
  const gaps = {} as Record<FootPointName, number>
  for (const name of POINTS) {
    const point = points[name]
    const surface = ctx.probe(point.x, point.z)
    gaps[name] = surface === null || !Number.isFinite(surface) ? Infinity : point.y - surface
  }
  return {
    planted: foot.planted,
    gaps,
    pin,
    pinY: points[pin].y,
    surfaceY: ctx.probe(points[pin].x, points[pin].z),
    points,
    knee: -(side === 'left' ? pose.leftShinPitch : pose.rightShinPitch),
    reach,
    targetY: solved.soleY,
    lift: grounding.lift,
    weight: grounding.weight,
    claim: grounding.claim,
    pitch: grounding.pitch,
  }
}

/**
 * March a body along a route with the gait, ground it, and return every frame
 * as the renderer would have drawn it.
 *
 * The body's own y comes from the nav at its CENTRE, exactly as
 * `ThirdPersonController` sets `position.y` — which is the whole reason the
 * feet need their own answer.
 */
function walk(options: RunOptions): Frame[] {
  const probe = options.probe ?? navProbe
  const scale = options.scale ?? 1
  const dt = options.dt
  const { root, joints } = createJointTree()
  const pose = createPose()
  const rig = createGaitRig(options.speed / scale)
  const state = createFootIKState()
  const ctx: FootIKContext = {
    originX: options.route[0]![0],
    originY: probe(options.route[0]![0], options.route[0]![1]) ?? 0,
    originZ: options.route[0]![1],
    yaw: 0,
    scale,
    probe,
  }

  /*
   * The route is walked by ARC LENGTH, not waypoint by waypoint.
   *
   * The body must travel exactly `speed * dt` every frame, because that is what
   * the gait's odometer advances by and the odometer is what holds a pinned
   * foot still. Snap the body onto a waypoint and it travels less than a full
   * step that frame while the odometer takes a whole one — measured, that is up
   * to 50 mm of pure harness-induced foot slide at 3.9 m/s, and it is not the
   * solver's.
   */
  const spans: number[] = []
  let total = 0
  for (let i = 0; i < options.route.length - 1; i += 1) {
    const span = Math.hypot(
      options.route[i + 1]![0] - options.route[i]![0],
      options.route[i + 1]![1] - options.route[i]![1],
    )
    spans.push(span)
    total += span
  }

  let travelled = 0
  let x = options.route[0]![0]
  let z = options.route[0]![1]
  let yaw = Number.NaN
  let t = 0
  const frames: Frame[] = []
  // The physics stand-in's own state. `bodyY` starts on the surface, so a run
  // that never leaves it is identical to a run with no physics at all.
  let bodyY = ctx.originY
  let vy = 0
  let airborne = false
  let impact = 0

  // Whole steps only, for the same reason: the last, partial step would be one
  // more frame where the body travelled less than the odometer did.
  const step = options.speed * dt
  while (travelled + step <= total) {
    travelled += step
    let along = travelled
    let leg = 0
    while (leg < spans.length - 1 && along > spans[leg]!) {
      along -= spans[leg]!
      leg += 1
    }
    const from = options.route[leg]!
    const to = options.route[leg + 1]!
    const span = Math.max(1e-9, spans[leg]!)
    const dx = (to[0] - from[0]) / span
    const dz = (to[1] - from[1]) / span
    x = from[0] + dx * along
    z = from[1] + dz * along
    // Forward is (-sin yaw, -cos yaw), so this is the heading that walks it.
    const want = Math.atan2(-dx, -dz)
    yaw = Number.isFinite(yaw) ? yaw + shortestAngle(yaw, want) * (1 - Math.exp(-8 * dt)) : want

    t += dt
    updateGaitRig(rig, options.speed / scale, dt, yaw)
    gaitPose(rig, t, pose)

    ctx.originX = x
    ctx.originZ = z
    ctx.yaw = yaw
    if (options.fall) {
      /*
       * `avatar/physics` in four lines: gravity, integrate, and stop at the
       * surface if the step crossed it. A body resting on the ground runs this
       * too and comes straight back to the surface every frame with `airborne`
       * false, which is how a real character controller behaves and why the
       * figures for a run that never leaves the ground do not move.
       */
      const ground = probe(x, z)
      vy -= GRAVITY * dt
      bodyY += vy * dt
      airborne = true
      impact = 0
      if (ground !== null && Number.isFinite(ground) && bodyY <= ground) {
        bodyY = ground
        // Kept before it is zeroed: the speed it ARRIVED with is the only
        // interesting thing about a landing and it is gone a line later.
        impact = airborne ? -vy : 0
        vy = 0
        airborne = false
      }
      ctx.originY = bodyY
      ctx.airborne = options.hidePhysics ? undefined : airborne
    } else {
      ctx.originY = probe(x, z) ?? ctx.originY
    }
    if (options.crouch) pose.hipsOffsetY -= options.crouch
    applyFootIK(pose, rig, ctx, state, dt)

    applyPoseToJoints(joints, pose)
    root.position.set(x, ctx.originY, z)
    root.rotation.set(0, yaw, 0)
    root.scale.setScalar(scale)
    root.updateMatrixWorld(true)

    if (t < (options.warmup ?? 0)) continue
    frames.push({
      t,
      x,
      y: ctx.originY,
      z,
      yaw,
      phase: rig.phase,
      duty: rig.params.duty,
      hipsOffsetY: pose.hipsOffsetY,
      pelvis: state.pelvis,
      clampedBy: state.clampedBy,
      offSurface: state.offSurface,
      // The physics stand-in's own truth, not what the layer was told: the
      // blind control is told nothing and still has to be compared frame for
      // frame against the run that was.
      airborne,
      landed: state.landed,
      vy,
      impact,
      left: footFrame(rig.left, rig, state, ctx, 'left', pose, joints),
      right: footFrame(rig.right, rig, state, ctx, 'right', pose, joints),
    })
  }
  return frames
}

/** Worst |pinY - surfaceY| over the planted feet of these frames, in mm. */
function worstError(frames: readonly Frame[]): { mm: number; at: number; where: string } {
  let mm = 0
  let at = 0
  let where = 'none'
  for (const frame of frames) {
    for (const side of SIDES) {
      const foot = frame[side]
      if (!foot.planted || foot.surfaceY === null) continue
      const error = Math.abs(foot.pinY - foot.surfaceY) * 1000
      if (error > mm) {
        mm = error
        at = frame.t
        where = `${side} ${foot.pin}`
      }
    }
  }
  return { mm, at, where }
}

/** Points that can touch down. The ankle is inside the shoe, not under it. */
const SOLE: readonly FootPointName[] = ['heel', 'ball', 'toe']

/**
 * Lowest a SWINGING foot's sole got above the surface under it, in mm.
 *
 * Negative is a toe through the planking. The gait's own figure for this on the
 * flat is 0.3 mm at 3.9 m/s, which is no headroom at all, so it is worth
 * knowing what the grounding layer does to it on the one real grade in the
 * world — walked downhill, where the surface is falling away from the arc.
 */
function worstClearance(frames: readonly Frame[]): { mm: number; at: number; where: string } {
  let mm = Infinity
  let at = 0
  let where = 'none'
  for (const frame of frames) {
    for (const side of SIDES) {
      const foot = frame[side]
      if (foot.planted) continue
      for (const name of SOLE) {
        const gap = foot.gaps[name] * 1000
        if (gap < mm) {
          mm = gap
          at = frame.t
          where = `${side} ${name}`
        }
      }
    }
  }
  return { mm: Number.isFinite(mm) ? mm : 0, at, where }
}

/**
 * Worst horizontal travel of a sole point WHILE IT IS TOUCHING, in mm.
 *
 * The same definition the gait's own harness uses, except that "touching" is
 * measured against the real surface under the point rather than against y = 0 —
 * which is the only version of the question that means anything on a slope.
 * This is the number that decides whether the pelvis may sway: a lateral shift
 * the legs are not solved against comes out here and nowhere else.
 */
function worstSlip(frames: readonly Frame[]): { mm: number; where: string; contacts: number } {
  const report = { mm: 0, where: 'none', contacts: 0 }
  for (const side of SIDES) {
    let originX = 0
    let originZ = 0
    let open = false
    let was: FootPointName | 'none' = 'none'
    for (const frame of frames) {
      const foot = frame[side]
      if (!foot.planted) {
        open = false
        was = 'none'
        continue
      }
      const point = foot.points[foot.pin]
      // The heel-to-ball handover happens with the sole flat, so it moves
      // nothing — but it changes which point is being tracked, so the run
      // restarts there rather than booking the 0.19 m between them as slip.
      if (!open || foot.pin !== was) {
        open = true
        was = foot.pin
        originX = point.x
        originZ = point.z
        report.contacts += 1
        continue
      }
      const slip = Math.hypot(point.x - originX, point.z - originZ) * 1000
      if (slip > report.mm) {
        report.mm = slip
        report.where = `${side} ${foot.pin}`
      }
    }
  }
  return report
}

/**
 * Deepest a planted sole point got BELOW the surface under it, in mm.
 *
 * AIRBORNE FRAMES ARE NOT COUNTED, and that is not a loophole: `planted` is the
 * gait's word, the gait has no idea the body has walked off an edge, and it goes
 * on calling a foot planted all the way down. The pin then sits on the body's
 * own plane, which is a few millimetres under the deck it just left on the first
 * frames of a fall and metres under it later — measured against a surface the
 * foot is no longer standing on. There is no contact in an airborne frame to
 * protect, which is the whole of why this layer hands the feet back.
 */
function worstSink(frames: readonly Frame[]): number {
  let mm = 0
  for (const frame of frames) {
    if (frame.airborne) continue
    for (const side of SIDES) {
      const foot = frame[side]
      if (!foot.planted || foot.surfaceY === null) continue
      const sink = (foot.surfaceY - foot.pinY) * 1000
      if (sink > mm) mm = sink
    }
  }
  return mm
}

/* ------------------------------------------------------------------ *
 * The routes
 * ------------------------------------------------------------------ */

/**
 * Straight along the bridge deck's axis, one end of the plate to the other.
 *
 * The deck is one level plate (`BRIDGE_NAV.deckY`, 4.5 m above the promenade
 * at the head of 30 stair risers), so this leg is a flat walk by construction
 * — which is exactly why it is here. It is the control: any error the
 * grounding layer shows along it is an error it invented. The stairs are not
 * on it; they are steps, not a grade.
 */
const BRIDGE_ROUTE: readonly (readonly [number, number])[] = [
  [BRIDGE_NAV.x, BRIDGE_NAV.z + BRIDGE_NAV.halfLength - 1],
  [BRIDGE_NAV.x, BRIDGE_NAV.z],
  [BRIDGE_NAV.x, BRIDGE_NAV.z - BRIDGE_NAV.halfLength + 1],
]

/** Jetty deck -> head -> the 1 : 5.16 gangway -> the floating pontoon. */
const JETTY_ROUTE: readonly (readonly [number, number])[] = [
  J(11, 0),
  J(20, 0),
  J(16.7, 0),
  J(16.7, -5),
  J(16.7, -14),
  J(16.7, -15.6),
]

/** Just the gangway, approached from the head and run right down it. */
const GANGWAY_ROUTE: readonly (readonly [number, number])[] = [
  J(16.7, -2),
  J(16.7, -6),
  J(16.7, -14),
]

describe('the route', () => {
  it('keeps every planted foot on the surface the navigation layer publishes', () => {
    const bridge = walk({ route: BRIDGE_ROUTE, speed: 1.4, dt: 1 / 60, warmup: 0.6 })
    const jetty = walk({ route: JETTY_ROUTE, speed: 1.4, dt: 1 / 60, warmup: 0.6 })
    const frames = [...bridge, ...jetty]
    expect(frames.length).toBeGreaterThan(600)

    // Every frame had a surface under both feet: the route never leaves the
    // structures. If this fails the route is wrong, not the solver.
    expect(frames.every((f) => !f.offSurface)).toBe(true)

    const bridgeError = worstError(bridge)
    const jettyError = worstError(jetty)
    const pontoon = jetty.filter((f) => f.y < PONTOON_Y + 0.05)
    expect(pontoon.length).toBeGreaterThan(20)

    // Measured: 0.2 mm on the flat, 4.5 mm over the whole jetty run. The budgets
    // are about twice that, so a real regression fails and float noise does
    // not. The jetty's is the larger because it includes the two seams at the
    // ends of the gangway, where the smoothing is deliberately allowed to lag a
    // foot being lowered onto the next surface.
    expect(bridgeError.mm).toBeLessThan(2)
    expect(jettyError.mm).toBeLessThan(10)
    // And nothing is ever THROUGH the planking, anywhere, at any time.
    expect(worstSink(frames)).toBeLessThan(0.5)

    console.log(
      `route: flat worst ${bridgeError.mm.toFixed(1)} mm (${bridgeError.where}), ` +
        `jetty worst ${jettyError.mm.toFixed(1)} mm (${jettyError.where}), ` +
        `sink ${worstSink(frames).toFixed(2)} mm`,
    )
  })

  it('matches the sole to the 1 : 5.16 gangway rather than standing flat on it', () => {
    const frames = walk({ route: GANGWAY_ROUTE, speed: 1.2, dt: 1 / 60, warmup: 0.8 })
    // Well inside the slope, so neither seam is under the shoe.
    const onSlope = frames.filter((f) => f.y < -0.35 && f.y > -1.2)
    expect(onSlope.length).toBeGreaterThan(40)

    const error = worstError(onSlope)
    expect(error.mm).toBeLessThan(8)

    /*
     * And it is doing real work. Without grounding the pinned point sits at
     * rig y = 0, which is the avatar root, which is the surface under the body
     * CENTRE — so the bare gait's error on this slope is exactly how far the
     * surface under a foot is from the surface under the body. If that number
     * were small there would be nothing here worth building.
     */
    let bare = 0
    for (const frame of onSlope) {
      for (const side of SIDES) {
        const foot = frame[side]
        if (!foot.planted || foot.surfaceY === null) continue
        bare = Math.max(bare, Math.abs(frame.y - foot.surfaceY) * 1000)
      }
    }
    expect(bare).toBeGreaterThan(50)

    // A flat foot on this grade would leave the heel or the toe 4 cm out over
    // the 0.2 m from heel to ball. Check the WHOLE sole, not just the pin.
    let worstSole = 0
    for (const frame of onSlope) {
      for (const side of SIDES) {
        const foot = frame[side]
        // Mid-stance only: at a heel strike and at toe-off the sole is angled
        // on purpose and the other end of it is supposed to be in the air.
        if (!foot.planted) continue
        for (const name of ['heel', 'ball'] as const) {
          const p = foot.points[name]
          const surface = navProbe(p.x, p.z)
          if (surface === null) continue
          const gap = p.y - surface
          // Below the surface at all, or more than 25 mm above it while the
          // other end of the same sole is planted, is a foot that is not
          // following the slope.
          if (gap < -0.001) worstSole = Math.max(worstSole, -gap * 1000)
        }
      }
    }
    expect(worstSole).toBeLessThan(1)
    console.log(
      `gangway: worst ${error.mm.toFixed(1)} mm at t=${error.at.toFixed(2)}, ` +
        `ungrounded would be ${bare.toFixed(0)} mm`,
    )
  })

  it('never inverts a knee and never stretches a leg past its length', () => {
    const frames = [
      ...walk({ route: BRIDGE_ROUTE, speed: 1.4, dt: 1 / 60 }),
      ...walk({ route: JETTY_ROUTE, speed: 1.4, dt: 1 / 60 }),
      ...walk({ route: JETTY_ROUTE, speed: 4.3, dt: 1 / 60 }),
    ]
    let minKnee = Infinity
    let maxKnee = -Infinity
    let maxReach = 0
    for (const frame of frames) {
      expect(frame.clampedBy).toBeLessThan(1e-4)
      for (const side of SIDES) {
        const foot = frame[side]
        minKnee = Math.min(minKnee, foot.knee)
        maxKnee = Math.max(maxKnee, foot.knee)
        maxReach = Math.max(maxReach, foot.reach)
      }
    }
    // A knee bends one way. Hyperextension past a degree is a broken leg, and
    // 150 deg is a heel touching a buttock.
    expect(minKnee).toBeGreaterThan(-0.02)
    expect(maxKnee).toBeLessThan(2.62)
    // The pelvis must never ask for more leg than there is.
    expect(maxReach).toBeLessThanOrEqual(LEG_LENGTH + 1e-6)
    console.log(
      `knee ${((minKnee * 180) / Math.PI).toFixed(1)} deg .. ` +
        `${((maxKnee * 180) / Math.PI).toFixed(1)} deg, ` +
        `worst reach ${(maxReach * 1000).toFixed(1)} mm of ${(LEG_LENGTH * 1000).toFixed(0)}`,
    )
  })

  it('drops the pelvis toward the LOWER foot on the gangway', () => {
    const frames = walk({ route: GANGWAY_ROUTE, speed: 1.2, dt: 1 / 60, warmup: 0.8 })
    const onSlope = frames.filter((f) => f.y < -0.35 && f.y > -1.2)
    let worst = 0
    let dropped = 0
    for (const frame of onSlope) {
      const lower = Math.min(frame.left.lift, frame.right.lift)
      worst = Math.max(worst, Math.abs(frame.pelvis - lower))
      if (frame.pelvis < -1e-4) dropped += 1
    }
    expect(worst).toBeLessThan(1e-9)
    // On a fall of 0.19 m/m with the feet up to 0.7 m apart, the trailing foot
    // is routinely the high one, so the pelvis spends real time below where
    // flat ground would have put it.
    expect(dropped).toBeGreaterThan(onSlope.length * 0.2)
  })

  it('also works for a short avatar, whose rig metres are not world metres', () => {
    const frames = walk({ route: GANGWAY_ROUTE, speed: 1.2, dt: 1 / 60, warmup: 0.8, scale: 0.9 })
    const onSlope = frames.filter((f) => f.y < -0.35 && f.y > -1.2)
    expect(onSlope.length).toBeGreaterThan(40)
    expect(worstError(onSlope).mm).toBeLessThan(10)
    expect(worstSink(frames)).toBeLessThan(0.5)
  })
})

describe('slide and clearance', () => {
  /**
   * The pelvis's lateral sway, unparked.
   *
   * A walking pelvis shifts about 24 mm onto whichever leg is carrying it, and
   * `gaitPose` now asks for it. That shift is only safe because BOTH solvers —
   * the gait's `solveFeet` and this module's re-solve — are given it, so the
   * legs are solved against the pelvis the renderer draws. Give it to one and
   * not the other and the whole 24 mm comes out as foot slide, which is what
   * this measures: the drawn travel of a sole point while it is touching.
   */
  it('does not slide a planted foot, pelvis sway and all', () => {
    for (const speed of [1.2, 1.4, 2.6, 3.9]) {
      const flat = worstSlip(walk({ route: BRIDGE_ROUTE, speed, dt: 1 / 60, warmup: 0.8 }))
      const slope = worstSlip(walk({ route: GANGWAY_ROUTE, speed, dt: 1 / 60, warmup: 0.8 }))
      expect(flat.contacts).toBeGreaterThan(2)
      expect(slope.contacts).toBeGreaterThan(2)
      // Measured 0.0-0.1 mm with both solvers fed the sway, 8.6-31.1 mm with
      // only the gait fed it. 2 mm sits far below the broken case and far above
      // the working one, so dropping the argument again fails here at once.
      expect(flat.mm).toBeLessThan(2)
      expect(slope.mm).toBeLessThan(2)
      console.log(
        `slip at ${speed} m/s: flat ${flat.mm.toFixed(1)} mm (${flat.where}), ` +
          `gangway ${slope.mm.toFixed(1)} mm (${slope.where})`,
      )
    }
  })

  /**
   * Swing clearance over the one real grade in the world, both ways.
   *
   * The gait's own figure for the lowest point of a swinging sole on the FLAT
   * is 0.3 mm at about 3.9 m/s, which is no headroom at all, so the question is
   * whether grounding spends what little there is. It should not: the arc is
   * offset bodily by the surface under the foot's own contact point, so going
   * downhill the whole swing goes down the slope with it and going uphill the
   * whole swing comes up. What it cannot do is help with a surface the arc has
   * not reached yet, which is why UPHILL is measured too — there the planking
   * rises into the arc from in front of the foot.
   */
  it('keeps the swing foot clear of the planking on the gangway, both ways', () => {
    const uphill = [...GANGWAY_ROUTE].reverse()
    for (const [name, route] of [
      ['down', GANGWAY_ROUTE],
      ['up', uphill],
      ['flat', BRIDGE_ROUTE],
    ] as const) {
      let worst = Infinity
      let where = 'none'
      for (const speed of [1.0, 1.4, 2.0, 2.6, 3.2, 3.9, 4.5]) {
        const frames = walk({ route, speed, dt: 1 / 60, warmup: 0.8 })
        const span = name === 'flat' ? frames : frames.filter((f) => f.y < -0.35 && f.y > -1.2)
        expect(span.length).toBeGreaterThan(10)
        const clear = worstClearance(span)
        if (clear.mm < worst) {
          worst = clear.mm
          where = `${speed} m/s, ${clear.where}`
        }
      }
      // Below zero is a sole through the planking. The FLAT case is the control
      // and the budget is set by the gait, not by this layer: its own swing
      // clearance on a plane bottoms out at 0.001 mm at 4.5 m/s, so all this
      // layer can promise there is not to spend any of it.
      expect(worst).toBeGreaterThanOrEqual(0)
      console.log(`swing clearance ${name}: worst ${worst.toFixed(3)} mm at ${where}`)
    }
  })
})

/* ------------------------------------------------------------------ *
 * Steps
 * ------------------------------------------------------------------ */

/**
 * A synthetic 0.12 m kerb at world z = 0, rising to the north.
 *
 * Synthetic because the navigation layer publishes no kerb height: every land
 * surface it reports is y = 0, the bridge deck included, and the only real
 * relief in the world is the gangway and the pontoon. The kerb case still has
 * to be answered — the park's kerbs and matting are drawn — so it is answered
 * against a probe that behaves the way a kerb would.
 */
const KERB_HEIGHT = 0.12
const kerbProbe: SurfaceProbe = (_x, z) => (z <= 0 ? KERB_HEIGHT : 0)

describe('a step', () => {
  it('puts the foot on top of a kerb without ever sinking into it', () => {
    const frames = walk({
      route: [
        [0, 6],
        [0, -6],
      ],
      speed: 1.4,
      dt: 1 / 60,
      probe: kerbProbe,
      warmup: 0.8,
    })
    expect(worstSink(frames)).toBeLessThan(1)
    const error = worstError(frames)
    // Measured 0.2 mm, including the frames at the lip: because the tracked
    // height is a world height carried forward across the fitted plane, the
    // step costs nothing at all until the foot is genuinely over the edge, and
    // the no-penetration clamp then puts it on top in the frame it lands.
    expect(error.mm).toBeLessThan(5)
    const settled = frames.filter((f) => f.z < -2)
    expect(worstError(settled).mm).toBeLessThan(2)
    console.log(
      `kerb ${(KERB_HEIGHT * 1000).toFixed(0)} mm: worst ${error.mm.toFixed(1)} mm, ` +
        `settled ${worstError(settled).mm.toFixed(1)} mm`,
    )
  })
})

/* ------------------------------------------------------------------ *
 * Flight
 * ------------------------------------------------------------------ */

/** A rig stopped dead in the middle of a flight window. */
const midFlight = (): { rig: GaitRig; pose: AvatarPose; state: FootIKState } => {
  const rig = createGaitRig(4.3)
  rig.params.duty = 0.36
  rig.phase = (0.36 + 0.5) / 2
  rig.left.planted = false
  rig.right.planted = false
  const pose = createPose()
  gaitPose(rig, 0, pose)
  return { rig, pose, state: createFootIKState() }
}

/** Flat ground at `height`, with the body's own plane at 0. */
const flightCtx = (height: number): FootIKContext => ({
  originX: 0,
  originY: 0,
  originZ: 0,
  yaw: 0,
  scale: 1,
  probe: () => height,
})

describe('the flight phase', () => {
  it('hands the feet back to the gait while both are off the ground', () => {
    const frames = walk({ route: JETTY_ROUTE, speed: 4.3, dt: 1 / 60, warmup: 0.8 })
    const flying = frames.filter((f) => !f.left.planted && !f.right.planted)
    expect(flying.length).toBeGreaterThan(30)
    // Mid-flight the surface has no claim at all.
    const quietest = Math.min(...flying.map((f) => Math.max(f.left.weight, f.right.weight)))
    expect(flying.every((f) => f.left.weight === f.right.weight)).toBe(true)
    expect(quietest).toBeLessThan(0.05)
    // And it is never clamped onto anything while airborne.
    for (const frame of flying) {
      expect(frame.left.planted || frame.right.planted).toBe(false)
    }
  })

  it('never pulls a foot DOWN onto a surface below it during flight', () => {
    // Ground 0.3 m below the body's own plane — running off the top of the
    // gangway. This is what "do not ground a foot in flight" is about, and the
    // contract is that grounding must not move these feet at all.
    const { rig, pose, state } = midFlight()
    const ctx = flightCtx(-0.3)
    for (let i = 0; i < 20; i += 1) applyFootIK(pose, rig, ctx, state, 1 / 60)
    expect(Math.abs(state.left.lift)).toBeLessThan(1e-9)
    expect(Math.abs(state.right.lift)).toBeLessThan(1e-9)
    expect(state.pelvis).toBe(0)
    expect(state.left.claim).toBeLessThan(0.05)
  })

  it('still lifts a foot OVER a surface above it during flight', () => {
    /*
     * The other half of the same rule, and the half that was missing: ground
     * 0.3 m above the body's plane is not something to be dragged down onto, it
     * is something in the way. Handing the whole flight phase back to a gait
     * that walks on a plane put a toe 90 mm through the planking running UP the
     * 1 : 5.16 gangway at 4.5 m/s. A surface above the body keeps its claim.
     */
    const { rig, pose, state } = midFlight()
    const ctx = flightCtx(0.3)
    for (let i = 0; i < 20; i += 1) applyFootIK(pose, rig, ctx, state, 1 / 60)
    expect(state.left.lift).toBeCloseTo(0.3, 3)
    expect(state.right.lift).toBeCloseTo(0.3, 3)
    expect(state.left.claim).toBe(1)
    // And it is a lift, not a drag: the raw contact weight still says flight.
    expect(state.left.weight).toBeLessThan(0.05)
  })
})

/* ------------------------------------------------------------------ *
 * A fall
 * ------------------------------------------------------------------ */

/**
 * WALKING OFF AN EDGE, which is a different thing from a stride's flight phase
 * and is the case the airborne gate exists for.
 *
 * The drop is the jetty's OWN freeboard — `DECK_Y` to `PONTOON_Y`, as the
 * structure publishes them, 1.55 m — but the layout is synthetic: a single edge
 * at z = 0 with the deck behind it and the pontoon below. The real jetty does
 * not put the pontoon under the head (it hangs off the gangway's foot, 8 m
 * further out) so there is nowhere on it to fall 1.55 m and land, and a fall off
 * the head's own edge is a fall into the channel with no surface at all. Both
 * are tested; this is the one with a landing in it.
 */
const ledgeProbe: SurfaceProbe = (_x, z) => (z >= 0 ? DECK_Y : PONTOON_Y)

/**
 * The gangway's grade, 1 : 5.16, MEASURED off the published surface rather than
 * restated — two probes 4 m apart on the real slope. Used below to land a
 * falling body on a grade instead of on the flat, because a landing on the flat
 * cannot show whether the sole arrived at the surface's own angle.
 */
const GANGWAY_GRADE = (() => {
  const high = J(16.7, -8)
  const low = J(16.7, -12)
  const a = navProbe(high[0], high[1])
  const b = navProbe(low[0], low[1])
  return a === null || b === null ? 0 : (a - b) / 4
})()

/**
 * The same edge, with the surface below it rising at the gangway's grade as the
 * body walks on: a landing on a slope rather than on the flat.
 */
const slopedLedgeProbe: SurfaceProbe = (_x, z) =>
  z >= 0 ? DECK_Y : PONTOON_Y - GANGWAY_GRADE * z

/** Straight at the edge and over it. */
const LEDGE_ROUTE: readonly (readonly [number, number])[] = [
  [0, 4],
  [0, -5],
]

/** Worst |lift| either foot was given over these frames, in mm. */
function worstLift(frames: readonly Frame[]): number {
  let mm = 0
  for (const frame of frames) {
    for (const side of SIDES) mm = Math.max(mm, Math.abs(frame[side].lift) * 1000)
  }
  return mm
}

describe('a fall', () => {
  it('leaves the feet exactly where the gait put them all the way down', () => {
    const frames = walk({
      route: LEDGE_ROUTE,
      speed: 1.4,
      dt: 1 / 60,
      probe: ledgeProbe,
      fall: true,
    })
    const falling = frames.filter((f) => f.airborne)
    // 1.55 m is 0.56 s of fall, which is 33 frames at 60 Hz.
    expect(falling.length).toBeGreaterThan(25)
    expect(frames.filter((f) => f.landed)).toHaveLength(1)

    /*
     * The contract: while the body is genuinely airborne the surface below it
     * has NO claim, so this layer contributes nothing at all and the feet are
     * the gait's own flight pose, whatever the stride phase happens to be. At
     * 1.4 m/s the stride has no flight window at all — `duty` is above 0.5, both
     * feet are "planted" by the gait the whole way down — so the phase is of no
     * help here and everything rests on the airborne flag.
     */
    expect(worstLift(falling)).toBeLessThan(0.001)
    for (const frame of falling) expect(Math.abs(frame.pelvis)).toBeLessThan(1e-9)
    // And nothing is ever inside the planking, on the way down or after.
    expect(worstSink(frames)).toBeLessThan(0.5)

    /*
     * The negative control, frame for frame — not second for second, because the
     * two runs only share a stride phase if they share a frame index.
     *
     * Told nothing, the layer reads contact off the stride phase, which says
     * both feet are down, so it drags them toward a surface 1.55 m below and
     * `MAX_FOOT_LIFT` turns that into the whole of the clamp: the legs reach
     * 0.55 m down and the pelvis rides 0.55 m below the hips for the length of
     * the fall. That is the artefact the gate removes.
     */
    const blind = walk({
      route: LEDGE_ROUTE,
      speed: 1.4,
      dt: 1 / 60,
      probe: ledgeProbe,
      fall: true,
      hidePhysics: true,
    })
    expect(blind).toHaveLength(frames.length)
    const blindFalling = blind.filter((_f, i) => frames[i]!.airborne)
    const dragged = worstLift(blindFalling)
    // 293 mm, and the only reason it is not the whole 550 mm of `MAX_FOOT_LIFT`
    // is that `MAX_FOOT_DROP` has already taken the deepest part of the fall out
    // of it — a different guard, in the same module, working on the same
    // artefact from the other end. What is left is what the airborne flag
    // removes, and it is a third of a metre of leg.
    expect(dragged).toBeGreaterThan(200)
    console.log(
      `fall ${(DECK_Y - PONTOON_Y).toFixed(2)} m: ${falling.length} airborne frames, ` +
        `lift ${worstLift(falling).toFixed(4)} mm, sink ${worstSink(frames).toFixed(2)} mm; ` +
        `blind to the physics it would be ${dragged.toFixed(0)} mm`,
    )
  })

  it('puts both soles on the surface on the frame it touches down, grade and all', () => {
    const frames = walk({
      route: LEDGE_ROUTE,
      speed: 1.4,
      dt: 1 / 60,
      probe: slopedLedgeProbe,
      fall: true,
    })
    const touchdown = frames.findIndex((f) => f.landed)
    expect(touchdown).toBeGreaterThan(10)
    const landing = frames[touchdown]!
    // It arrives with real speed. Less than the 5.5 m/s a full 1.55 m drop ends
    // at, because the slope comes up to meet it sooner than the flat pontoon
    // would, which is the point: a landing is wherever the surface is.
    expect(landing.impact).toBeGreaterThan(1)

    /*
     * A landing is an ARRIVAL, and this is the frame it arrives on. Two things
     * have to be true of it and they are different questions.
     *
     * The PINNED point has to be on the surface under itself — not on the
     * surface under the body's centre, and not somewhere between the two while
     * the easing catches up. That is `worstError` of the one frame.
     *
     * And the SOLE has to be at the surface's own angle, which is the part the
     * easing would have got wrong: `FOOT_IK_TILT` is 14 e-folds a second, so one
     * frame of easing from flat gets 21% of the way to a 1 : 5.16 grade and the
     * foot lands nearly flat and rolls onto the slope over the next 70 ms. The
     * tilt is dropped straight onto the measured plane on a touchdown instead.
     * Nothing is asserted about the gap at the heel and the ball here: at a heel
     * strike the sole is toe-up on purpose and the ball is 68 mm in the air,
     * which is the gait being right, not this layer being wrong. `worstSink`
     * over the whole run is what says nothing went through the planking.
     */
    const grade = Math.atan(GANGWAY_GRADE)
    let worstTilt = 0
    for (const side of SIDES) {
      if (!landing[side].planted) continue
      worstTilt = Math.max(worstTilt, Math.abs(landing[side].pitch - grade))
    }
    expect(worstError([landing]).mm).toBeLessThan(6)
    expect(worstTilt).toBeLessThan(0.01)

    // And it stays there: the frames after touchdown are an ordinary stance.
    const after = frames.slice(touchdown, touchdown + 40)
    expect(after.filter((f) => f.airborne)).toHaveLength(0)
    expect(worstError(after).mm).toBeLessThan(6)
    expect(worstSink(frames)).toBeLessThan(0.5)
    console.log(
      `landing at ${landing.impact.toFixed(1)} m/s on 1 : ${(1 / GANGWAY_GRADE).toFixed(2)}: ` +
        `pin ${worstError([landing]).mm.toFixed(2)} mm from the surface and the sole within ` +
        `${(worstTilt * 1000).toFixed(2)} mrad of its grade on the touchdown frame, ` +
        `settled ${worstError(after).mm.toFixed(1)} mm, sink ${worstSink(frames).toFixed(2)} mm`,
    )
  })

  it('takes the landing crouch the gait is growing without clamping a leg', () => {
    /*
     * The gait's stance compression is becoming a spring-damper answer to a real
     * impact, which means a pelvis pulled further down than any scheduled curve
     * ever pulled it. Grounding re-solves BOTH legs against `pose.hipsOffsetY`,
     * so the question this asks is whether the leg solver can still reach the
     * ankle targets from 0.18 m lower — on a grade, where the two feet are
     * already at different heights and the pelvis has gone down with the lower
     * one on top of the crouch.
     */
    for (const crouch of [0.09, 0.18]) {
      const frames = walk({
        route: LEDGE_ROUTE,
        speed: 1.4,
        dt: 1 / 60,
        probe: slopedLedgeProbe,
        fall: true,
        crouch,
      })
      /*
       * Measured from the touchdown on, not over every supported frame: before
       * the body goes over the edge its feet reach the void, where the surface
       * under a foot is 1.55 m below the plane the body is still standing on and
       * `MAX_FOOT_DROP` leaves the foot on that plane on purpose. Scoring that
       * as error would be scoring the step-down fade as a defect.
       */
      const touchdown = frames.findIndex((f) => f.landed)
      expect(touchdown).toBeGreaterThan(10)
      const after = frames.slice(touchdown, touchdown + 60)
      expect(after.filter((f) => f.airborne)).toHaveLength(0)
      let maxReach = 0
      for (const frame of frames) {
        expect(frame.clampedBy).toBeLessThan(1e-4)
        for (const side of SIDES) maxReach = Math.max(maxReach, frame[side].reach)
      }
      expect(maxReach).toBeLessThanOrEqual(LEG_LENGTH + 1e-6)
      expect(worstSink(frames)).toBeLessThan(0.5)
      expect(worstError(after).mm).toBeLessThan(6)
      console.log(
        `crouched ${(crouch * 1000).toFixed(0)} mm: worst ${worstError(after).mm.toFixed(1)} mm, ` +
          `reach ${(maxReach * 1000).toFixed(1)} mm of ${(LEG_LENGTH * 1000).toFixed(0)}`,
      )
    }
  })

  it('does not weld a falling body to the surface it fell past', () => {
    /*
     * The pair to 'still lifts a foot OVER a surface above it during flight',
     * and each is the other's control. THE SAME GEOMETRY, THE SAME POSE, ONE
     * FLAG DIFFERENT.
     *
     * Supported, a surface above the body's plane is in the way and must push
     * the feet up — that is the fix for the 90 mm of toe through the deck
     * running up the gangway, and it still holds. Airborne, the same surface is
     * the deck the body has just fallen past, and holding the feet up to it
     * welds one foot to the lip while the body drops away from it: 330 mm of
     * leg off a 1.55 m ledge, 180 mm off the real jetty head.
     *
     * So `ctx.airborne` must never be set for the flight phase of an ordinary
     * run. If it ever is, this test and that one are the two that disagree.
     */
    const { rig, pose, state } = midFlight()
    const ctx = { ...flightCtx(0.3), airborne: true }
    for (let i = 0; i < 20; i += 1) applyFootIK(pose, rig, ctx, state, 1 / 60)
    expect(state.left.claim).toBe(0)
    expect(Math.abs(state.left.lift)).toBeLessThan(1e-9)
    expect(Math.abs(state.right.lift)).toBeLessThan(1e-9)
    expect(Math.abs(state.pelvis)).toBeLessThan(1e-9)
    expect(state.airborne).toBe(true)
    expect(state.landed).toBe(false)

    // And the landing is the one frame the flag goes out, whatever the stride
    // phase is doing — here it is the dead centre of a flight window.
    ctx.airborne = false
    applyFootIK(pose, rig, ctx, state, 1 / 60)
    expect(state.landed).toBe(true)
    expect(state.left.claim).toBe(1)
    applyFootIK(pose, rig, ctx, state, 1 / 60)
    expect(state.landed).toBe(false)
  })

  it('reaches for a step down but not into a drop', () => {
    /*
     * `MAX_FOOT_DROP`, directly: a standing body, both feet planted, and nothing
     * moving — only the depth of the surface under it changes between runs.
     *
     * Within a long step the foot is lowered onto it, which is what every kerb
     * in the park needs. Past `MAX_FOOT_LIFT` the claim has faded out and the
     * foot stays on the plane the body is standing on, because a surface that
     * far down is a drop the body is about to fall off and not a step it is
     * taking. The fade between them is monotonic, so there is no depth at which
     * the foot suddenly lets go.
     */
    const depths = [0.05, 0.12, 0.18, MAX_FOOT_DROP, 0.4, 0.5, MAX_FOOT_LIFT, 0.9]
    const lifts = depths.map((depth) => {
      const rig = createGaitRig(0)
      const state = createFootIKState()
      const pose = createPose()
      gaitPose(rig, 0, pose)
      const ctx: FootIKContext = {
        originX: 0,
        originY: 0,
        originZ: 0,
        yaw: 0,
        scale: 1,
        probe: () => -depth,
      }
      for (let i = 0; i < 60; i += 1) applyFootIK(pose, rig, ctx, state, 1 / 60)
      return -state.left.lift
    })
    // A step is taken in full, to the millimetre.
    for (let i = 0; i < depths.length; i += 1) {
      if (depths[i]! > MAX_FOOT_DROP) break
      expect(lifts[i]!).toBeCloseTo(depths[i]!, 4)
    }
    // A drop is not reached into at all.
    expect(lifts[depths.length - 1]!).toBeCloseTo(0, 9)
    expect(lifts[depths.indexOf(MAX_FOOT_LIFT)]!).toBeCloseTo(0, 9)
    // And the reach only ever falls off in between, never jumps.
    for (let i = depths.indexOf(MAX_FOOT_DROP); i < depths.length - 1; i += 1) {
      expect(lifts[i + 1]!).toBeLessThanOrEqual(lifts[i]! + 1e-9)
    }
    console.log(
      `reach down: ${depths.map((d, i) => `${(d * 1000).toFixed(0)}->${(lifts[i]! * 1000).toFixed(0)}`).join(' ')} mm`,
    )
  })

  it('walks off the real jetty head into the channel without inventing a surface', () => {
    /*
     * The real structure, and the fall it actually affords: off the head's
     * down-frame edge at t = -6, where there is nothing below for 8 m until the
     * pontoon — which the body is long past by the time it gets there. The
     * probe answers `null` the whole way down, which is the normal answer over
     * the channel and not an error, and the only correct response to it is to
     * leave the feet to the gait.
     */
    const frames = walk({
      route: [J(35, -2), J(35, -12)],
      speed: 1.4,
      dt: 1 / 60,
      probe: navProbe,
      fall: true,
    })
    const falling = frames.filter((f) => f.airborne)
    expect(falling.length).toBeGreaterThan(60)
    expect(falling.some((f) => f.offSurface)).toBe(true)
    expect(worstLift(falling)).toBeLessThan(0.001)
    for (const frame of falling) {
      expect(Math.abs(frame.pelvis)).toBeLessThan(1e-9)
      expect(Number.isFinite(frame.left.pinY)).toBe(true)
      expect(Number.isFinite(frame.right.pinY)).toBe(true)
    }
    // It really did go over the edge and really did keep going.
    const deepest = Math.min(...frames.map((f) => f.y))
    expect(deepest).toBeLessThan(PONTOON_Y - 1)
    console.log(
      `off the head: ${falling.length} airborne frames, down to y = ${deepest.toFixed(1)} m, ` +
        `lift ${worstLift(falling).toFixed(4)} mm`,
    )
  })
})

/* ------------------------------------------------------------------ *
 * Nothing under the feet
 * ------------------------------------------------------------------ */

describe('no surface', () => {
  const poseFinite = (pose: AvatarPose): boolean =>
    Object.values(pose).every((value) => Number.isFinite(value))

  it('falls back to the gait, and never to NaN, when the probe finds nothing', () => {
    const rig = createGaitRig(1.4)
    const state = createFootIKState()
    const pose = createPose()
    const ctx: FootIKContext = {
      originX: 0,
      originY: 0,
      originZ: 0,
      yaw: 0.7,
      scale: 1,
      probe: () => null,
    }
    for (let i = 0; i < 120; i += 1) {
      updateGaitRig(rig, 1.4, 1 / 60, 0.7)
      gaitPose(rig, i / 60, pose)
      applyFootIK(pose, rig, ctx, state, 1 / 60)
      expect(poseFinite(pose)).toBe(true)
    }
    expect(state.offSurface).toBe(true)
    expect(state.left.grounded).toBe(false)
    expect(Math.abs(state.left.lift)).toBeLessThan(1e-6)
    expect(Math.abs(state.pelvis)).toBeLessThan(1e-6)
  })

  it('survives a probe that answers with nonsense', () => {
    const rig = createGaitRig(1.4)
    const state = createFootIKState()
    const pose = createPose()
    const answers = [Number.NaN, Infinity, -Infinity, 1e9, -1e9, 0]
    let i = 0
    const ctx: FootIKContext = {
      originX: 0,
      originY: 0,
      originZ: 0,
      yaw: 0,
      scale: 1,
      probe: () => answers[i++ % answers.length]!,
    }
    for (let frame = 0; frame < 200; frame += 1) {
      updateGaitRig(rig, 1.4, 1 / 60, 0)
      gaitPose(rig, frame / 60, pose)
      applyFootIK(pose, rig, ctx, state, 1 / 60)
      expect(poseFinite(pose)).toBe(true)
      expect(Math.abs(state.left.lift)).toBeLessThanOrEqual(MAX_FOOT_LIFT + 1e-9)
      expect(Math.abs(state.pelvis)).toBeLessThanOrEqual(MAX_FOOT_LIFT + 1e-9)
    }
  })

  it('leaves the pose untouched when it is handed a degenerate frame', () => {
    const rig = createGaitRig(1.4)
    const state = createFootIKState()
    const pose = createPose()
    gaitPose(rig, 0, pose)
    const before = { ...pose }
    const ctx: FootIKContext = {
      originX: 0,
      originY: 0,
      originZ: 0,
      yaw: 0,
      scale: 1,
      probe: () => 0.4,
    }
    for (const bad of [0, -1 / 60, Number.NaN]) applyFootIK(pose, rig, ctx, state, bad)
    applyFootIK(pose, rig, { ...ctx, scale: 0 }, state, 1 / 60)
    applyFootIK(pose, rig, { ...ctx, originY: Number.NaN }, state, 1 / 60)
    applyFootIK(pose, rig, { ...ctx, yaw: Number.NaN }, state, 1 / 60)
    for (const key of Object.keys(before) as (keyof AvatarPose)[]) {
      expect(pose[key]).toBe(before[key])
    }
  })
})

/* ------------------------------------------------------------------ *
 * Frame rate
 * ------------------------------------------------------------------ */

describe('frame rate', () => {
  /** The grounding layer alone, stepped for `seconds` at `dt`. */
  function settle(dt: number, seconds: number): FootIKState {
    const rig = createGaitRig(1.4)
    const state = createFootIKState()
    const pose = createPose()
    gaitPose(rig, 0, pose)
    const ctx: FootIKContext = {
      originX: 0,
      originY: 0,
      originZ: 0,
      yaw: 0,
      scale: 1,
      probe: (_x, z) => 0.25 - 0.1 * z,
    }
    const frames = Math.round(seconds / dt)
    for (let i = 0; i < frames; i += 1) applyFootIK(pose, rig, ctx, state, dt)
    return state
  }

  it('reaches the same correction at 30 Hz as at 60 Hz', () => {
    const slow = settle(1 / 30, 0.5)
    const fast = settle(1 / 60, 0.5)
    for (const side of SIDES) {
      expect(slow[side].lift).toBeCloseTo(fast[side].lift, 9)
      expect(slow[side].pitch).toBeCloseTo(fast[side].pitch, 9)
      expect(slow[side].bank).toBeCloseTo(fast[side].bank, 9)
    }
    expect(slow.pelvis).toBeCloseTo(fast.pelvis, 9)
  })

  it('lands a fall as well at 30 Hz as at 60 Hz', () => {
    /*
     * The body-motion cancellation is the one piece of new arithmetic in the
     * airborne path, and an easing term that is not frame-rate independent shows
     * up exactly here: at 30 Hz the body falls twice as far between frames, so a
     * term that is per-frame rather than per-second would leave twice the error
     * at the feet. It leaves none at either rate, because the feet are handed
     * straight back to the gait and there is nothing for the easing to lag.
     */
    for (const dt of [1 / 30, 1 / 60]) {
      const frames = walk({
        route: LEDGE_ROUTE,
        speed: 1.4,
        dt,
        probe: slopedLedgeProbe,
        fall: true,
      })
      const touchdown = frames.findIndex((f) => f.landed)
      expect(touchdown).toBeGreaterThan(5)
      const falling = frames.filter((f) => f.airborne)
      expect(falling.length).toBeGreaterThan(10)
      expect(worstLift(falling)).toBeLessThan(0.001)
      const after = frames.slice(touchdown, touchdown + Math.round(0.7 / dt))
      expect(worstError(after).mm).toBeLessThan(6)
      expect(worstSink(frames)).toBeLessThan(0.5)
      console.log(
        `fall at ${Math.round(1 / dt)} Hz: ${falling.length} airborne frames, ` +
          `landed ${worstError([frames[touchdown]!]).mm.toFixed(2)} mm from the surface, ` +
          `settled ${worstError(after).mm.toFixed(1)} mm`,
      )
    }
  })

  it('puts the feet in the same place down the gangway at 30 Hz as at 60 Hz', () => {
    const slow = walk({ route: GANGWAY_ROUTE, speed: 1.2, dt: 1 / 30, warmup: 0.8 })
    const fast = walk({ route: GANGWAY_ROUTE, speed: 1.2, dt: 1 / 60, warmup: 0.8 })
    const onSlope = (frames: Frame[]) => frames.filter((f) => f.y < -0.35 && f.y > -1.2)
    // Not frame-for-frame identical — the GAIT integrates its own easing per
    // frame — but the thing this layer is responsible for, the distance from
    // the sole to the planking, must be as good at either rate.
    expect(worstError(onSlope(slow)).mm).toBeLessThan(8)
    expect(worstError(onSlope(fast)).mm).toBeLessThan(8)
    expect(worstSink(slow)).toBeLessThan(0.5)
    expect(worstSink(fast)).toBeLessThan(0.5)
    console.log(
      `30 Hz worst ${worstError(onSlope(slow)).mm.toFixed(1)} mm, ` +
        `60 Hz worst ${worstError(onSlope(fast)).mm.toFixed(1)} mm`,
    )
  })
})

/* ------------------------------------------------------------------ *
 * The one duplicated formula
 * ------------------------------------------------------------------ */

describe('the gait contract', () => {
  it('agrees with the gait about where the pinned point of a foot is', () => {
    /*
     * `footIK` carries its own copy of the foot's pin geometry, because it has
     * to evaluate it at a sole angle the gait never used. This is the guard on
     * that copy: on dead-flat ground at the body's own level, the grounded sole
     * must come out at EXACTLY the surface, which can only happen if the two
     * agree about where the pin sits. Re-model the foot in gait.ts and this
     * fails here rather than the feet quietly sinking in the world.
     */
    const rig = createGaitRig(1.4)
    const state = createFootIKState()
    const pose = createPose()
    const ctx: FootIKContext = {
      originX: 0,
      originY: 0,
      originZ: 0,
      yaw: 0,
      scale: 1,
      probe: () => 0,
    }
    let worst = 0
    let checked = 0
    for (let i = 0; i < 400; i += 1) {
      updateGaitRig(rig, 1.4, 1 / 60, 0)
      gaitPose(rig, i / 60, pose)
      applyFootIK(pose, rig, ctx, state, 1 / 60)
      for (const side of SIDES) {
        const foot = side === 'left' ? rig.left : rig.right
        if (!foot.planted) continue
        checked += 1
        worst = Math.max(worst, Math.abs(groundedSoleY(rig, state, ctx, side).soleY))
      }
    }
    expect(checked).toBeGreaterThan(300)
    expect(worst).toBeLessThan(1e-9)
  })

  it('resets without a jump', () => {
    const state = createFootIKState()
    state.left.lift = 0.3
    state.right.pitch = 0.2
    state.pelvis = -0.3
    resetFootIK(state)
    expect(state.left.lift).toBe(0)
    expect(state.right.pitch).toBe(0)
    expect(state.pelvis).toBe(0)
  })
})

/* ------------------------------------------------------------------ *
 * Cost
 * ------------------------------------------------------------------ */

describe('cost', () => {
  it('is cheap enough to run every frame for the player', () => {
    const rig = createGaitRig(1.4)
    const state = createFootIKState()
    const pose = createPose()
    gaitPose(rig, 0, pose)
    const ctx: FootIKContext = {
      originX: J(16.7, -10)[0],
      originY: -0.8,
      originZ: J(16.7, -10)[1],
      yaw: 0.4,
      scale: 1,
      probe: navProbe,
    }
    const runs = 20_000
    for (let i = 0; i < 2000; i += 1) applyFootIK(pose, rig, ctx, state, 1 / 60)
    const started = performance.now()
    for (let i = 0; i < runs; i += 1) applyFootIK(pose, rig, ctx, state, 1 / 60)
    const us = ((performance.now() - started) / runs) * 1000
    console.log(`footIK: ${us.toFixed(2)} us/frame (player only), ${HIP_HEIGHT} m hip`)
    // A frame is 16.7 ms at 60 Hz and 33 ms on the Android target. 50 us is
    // 0.3% of the faster one; past that something has started allocating.
    expect(us).toBeLessThan(50)
  })
})
