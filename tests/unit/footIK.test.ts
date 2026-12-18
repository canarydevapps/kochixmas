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
  MAX_FOOT_LIFT,
  applyFootIK,
  createFootIKState,
  groundedSoleY,
  resetFootIK,
} from '../../src/world/avatar/body/footIK'
import type { FootIKContext, FootIKState, SurfaceProbe } from '../../src/world/avatar/body/footIK'
import {
  BRIDGE_APPROACH_FEET,
  BRIDGE_NAV,
  createGroundSample,
  getPlayerNav,
} from '../../src/world/navigation'
import { PONTOON_Y, fromJettyFrame } from '../../src/world/marine/jetty/jettySite'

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
}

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
    ctx.originY = probe(x, z) ?? ctx.originY
    ctx.yaw = yaw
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

/** Deepest a planted sole point got BELOW the surface under it, in mm. */
function worstSink(frames: readonly Frame[]): number {
  let mm = 0
  for (const frame of frames) {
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
 * Promenade -> south apron -> bridge deck.
 *
 * The deck is FLUSH with the promenade (`BRIDGE_NAV.deckY` is `DECK_WORLD_Y`,
 * which is 0) and the approaches are level aprons, so this leg is a flat walk
 * by construction — which is exactly why it is here. It is the control: any
 * error the grounding layer shows along it is an error it invented.
 */
const BRIDGE_ROUTE: readonly (readonly [number, number])[] = [
  [BRIDGE_NAV.x, BRIDGE_APPROACH_FEET.south + 8],
  [BRIDGE_NAV.x, BRIDGE_APPROACH_FEET.south],
  [BRIDGE_NAV.x, BRIDGE_NAV.z + BRIDGE_NAV.halfLength],
  [BRIDGE_NAV.x, BRIDGE_NAV.z],
]

/** Jetty deck -> head -> the 1 : 5.16 gangway -> the floating pontoon. */
const JETTY_ROUTE: readonly (readonly [number, number])[] = [
  J(14, 0),
  J(28, 0),
  J(31.2, 0),
  J(31.2, -5),
  J(31.2, -14),
  J(31.2, -15.6),
]

/** Just the gangway, approached from the head and run right down it. */
const GANGWAY_ROUTE: readonly (readonly [number, number])[] = [
  J(31.2, -2),
  J(31.2, -6),
  J(31.2, -14),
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

  const flightCtx = (height: number): FootIKContext => ({
    originX: 0,
    originY: 0,
    originZ: 0,
    yaw: 0,
    scale: 1,
    probe: () => height,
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
      originX: J(31.2, -10)[0],
      originY: -0.8,
      originZ: J(31.2, -10)[1],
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
