/**
 * How each ride moves, and where the rider's figure is, as pure functions of
 * the shared clock.
 *
 * Two clocks feed this, both in SERVER milliseconds (`serverNow()`):
 *   - `startMs`, when the rider's claim was granted (the room server stamps
 *     it), for anything one rider owns: a swing's pumping arc, a spring
 *     rider's bounce, a slide's climb-and-slide cycle;
 *   - `nowMs` itself, for anything two riders share: the seesaw's rocking and
 *     the merry-go-round's spin are functions of absolute time, so they never
 *     jump when one of two riders gets off, and every client draws the same
 *     plank angle from the same clock.
 *
 * Nothing accumulates; any frame can be drawn from the clock alone, which is
 * what keeps two machines in step.
 */

import type { PoseOverride } from '../../../people/realPlayer'
import { RIDE_LONG, RIDE_PERCH, RIDE_SEAT, RIDE_SWING } from '../../../people/rideClips'
import { FORT, bezier2, chuteHeight } from '../site'
import { TAU, hash01, pendulumOmega } from '../animation'
import {
  CLIMBER,
  RIDE_S,
  ROCKER,
  ROUNDABOUT,
  SEESAW,
  SLIDE,
  SWING,
  headingToward,
  localDir,
  localHeading,
  localToWorld,
  type PlaySlot,
} from './slots'


function smoothstep(x: number): number {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/** 0..1: eases a ride in over its first seconds and out over its last. */
export function rideEnvelope(t: number, rampIn = 3, rampOut = 2.5, total = RIDE_S): number {
  if (t <= 0 || t >= total) return 0
  return smoothstep(t / rampIn) * smoothstep((total - t) / rampOut)
}

/* ------------------------------------------------------------ motions --- */

/** Widest arc a ridden swing reaches, radians (~41 degrees; 26 for a toddler bucket). */
export const RIDE_SWING_ARC = 0.72
export const RIDE_TOT_ARC = 0.45

/**
 * A ridden swing's angle about its top bar, `t` seconds into the go. A real
 * pendulum's period for that rope; the arc is pumped up over 4 s and allowed
 * to die down over the last 3, so it is at rest when the rider gets off.
 */
export function riderSwingAngle(t: number, rope: number, toddler: boolean): number {
  const arc = toddler ? RIDE_TOT_ARC : RIDE_SWING_ARC
  return arc * rideEnvelope(t, 4, 3) * Math.sin(pendulumOmega(rope) * t)
}

/** The seesaw's full stroke, radians: a grown-up's feet just reach the ground at the bottom of it (parkPoses.test). */
export const RIDE_SEESAW_TILT = 0.2
/** One full up-and-down, seconds. */
export const SEESAW_PERIOD = 2.8

/**
 * A ridden seesaw's tilt (positive lifts the local +x end) at shared time
 * `nowMs`. Held near the ends (|sin|^0.6), the way children rest on the
 * ground and push off. One function of absolute time, so both riders, and
 * everyone watching, see the same plank.
 */
export function riderSeesawTilt(nowMs: number, pieceSeed: number): number {
  const phase = hash01(pieceSeed + 9.2) * TAU
  const cycle = (nowMs / 1000) % SEESAW_PERIOD
  const wave = Math.sin((TAU * cycle) / SEESAW_PERIOD + phase)
  return Math.sign(wave) * Math.pow(Math.abs(wave), 0.6) * RIDE_SEESAW_TILT
}

/** The merry-go-round's ridden speed, rad/s (about 13 rpm: brisk, not scary). */
export const RIDE_SPIN_RATE = 1.35

/** A ridden merry-go-round's rotation about its hub at shared time `nowMs`, radians in [0, TAU). */
export function riderSpin(nowMs: number, pieceSeed: number): number {
  const period = TAU / RIDE_SPIN_RATE
  const cycle = (nowMs / 1000) % period
  const a = (cycle * RIDE_SPIN_RATE + hash01(pieceSeed + 4.8) * TAU) % TAU
  return a < 0 ? a + TAU : a
}

/** A spring rider's tilt about its coil, `t` seconds in. Quick (about 0.9 Hz) and stiff. */
export function riderRockerTilt(t: number): number {
  return 0.24 * rideEnvelope(t, 1.5, 1.5) * Math.sin(5.6 * t)
}

/* -------------------------------------------------------------- poses --- */
/*
 * HOW A RIDER IS SAT ON SOMETHING. The figure's origin is its soles when it
 * stands. Sitting, the underside of its seat is `RIDE_SEAT` of its height
 * above that origin (measured off the skinned meshes; rideClips.ts), so a
 * figure sat on a surface at height y has its origin at y - RIDE_SEAT * h,
 * tipped about that point by the lean. Which LEGS it sits with is the clip:
 *
 *   ride-swing  feet forward and down (swings);
 *   ride-perch  astride, knees out (seesaw ends, spring riders);
 *   ride-long   legs straight out (slides, tube slides, the deck, the sand);
 *   sit         a chair sit, shins straight down (on top of the climber).
 *
 * The plain chair sit on a 0.4 m swing seat put the shins through the mat:
 * that was the missing legs.
 */

/**
 * Place a figure whose hip (at `hipUp` metres over its origin, in its own
 * frame) must land at (hx, hy, hz), leant `pitch` (+ forward) and facing
 * `heading`. Same construction as `beach/swim.ts`.
 */
export function placeByHip(
  out: PoseOverride,
  hx: number,
  hy: number,
  hz: number,
  hipUp: number,
  pitch: number,
  heading: number,
): PoseOverride {
  const fx = -Math.sin(heading)
  const fz = -Math.cos(heading)
  const fwd = hipUp * Math.sin(pitch)
  const up = hipUp * Math.cos(pitch)
  out.x = hx - fx * fwd
  out.z = hz - fz * fwd
  out.y = hy - up
  out.pitch = pitch
  out.heading = heading
  return out
}

/** Sit a figure `heightM` tall with its seat on the point (x, y, z), in `clip`. */
export function placeBySeat(
  out: PoseOverride,
  x: number,
  y: number,
  z: number,
  heightM: number,
  pitch: number,
  heading: number,
  clip: string,
  rate = 0.5,
): PoseOverride {
  out.clip = clip
  out.rate = rate
  return placeByHip(out, x, y, z, RIDE_SEAT * heightM, pitch, heading)
}

function stand(out: PoseOverride, x: number, y: number, z: number, heading: number, clip: string, rate = 1): PoseOverride {
  out.clip = clip
  out.rate = rate
  out.x = x
  out.y = y
  out.z = z
  out.pitch = 0
  out.heading = heading
  return out
}

/** A seed per piece, for the shared motions' phases. */
export function pieceSeed(pieceId: string): number {
  let h = 0
  for (let i = 0; i < pieceId.length; i += 1) h = (h * 31 + pieceId.charCodeAt(i)) % 997
  return h
}

/** Which clip each kind of slot sits its rider with (the climber's top and the walks aside). */
export const SEAT_CLIP: Readonly<Record<PlaySlot['kind'], string>> = {
  swing: RIDE_SWING,
  seesaw: RIDE_PERCH,
  roundabout: RIDE_LONG,
  rocker: RIDE_PERCH,
  slide: RIDE_LONG,
  tube: RIDE_LONG,
  climber: 'sit',
  sandpit: RIDE_LONG,
}

/* ------------------------------------------------------ the seat point --- */

/**
 * Where the rider's SEAT is on a ridden seat (swing, seesaw end, deck place,
 * saddle), WORLD, with the lean the seat gives the body and the way it faces.
 * The poses below sit the figure on exactly this point, and the test checks
 * it against the drawn geometry.
 */
export type SeatPoint = { x: number; y: number; z: number; pitch: number; heading: number }

/** Swing seat top, piece-local, for a swing angle `a` (about local x). */
export function swingSeatLocal(rope: number, toddler: boolean, pivotY: number, a: number): { y: number; z: number } {
  const hang = SWING.hang(rope, toddler)
  // The sitter's seat: on the board's top, a little behind its middle.
  const yl = -hang + SWING.seatTop(toddler)
  const zl = -SWING.sitBack
  return { y: pivotY + yl * Math.cos(a) - zl * Math.sin(a), z: yl * Math.sin(a) + zl * Math.cos(a) }
}

export function seatPoint(slot: PlaySlot, nowMs: number, startMs: number, out: SeatPoint): SeatPoint | null {
  const t = Math.max(0, (nowMs - startMs) / 1000)
  const piece = { x: slot.pieceX, z: slot.pieceZ, yaw: slot.yaw }
  const yaw = slot.yaw
  const p = slot.p
  switch (slot.kind) {
    case 'swing': {
      const a = riderSwingAngle(t, p.rope, p.toddler === 1)
      const s = swingSeatLocal(p.rope, p.toddler === 1, p.pivotY, a)
      const [ox, oz] = localDir(yaw, 0, s.z)
      const [bx, bz] = localToWorld(piece, p.bayX, 0)
      out.x = bx + ox
      out.y = s.y
      out.z = bz + oz
      // The body hangs with the chains: a seat swung back (a > 0) leans it forward.
      out.pitch = a - 0.04
      out.heading = localHeading(yaw, 0, 1)
      return out
    }
    case 'seesaw': {
      const tilt = riderSeesawTilt(nowMs, pieceSeed(slot.pieceId))
      const sx = p.seatX + p.side * 0.04
      const lx = sx * Math.cos(tilt) - SEESAW.seatTop * Math.sin(tilt)
      const ly = SEESAW.pivotY + sx * Math.sin(tilt) + SEESAW.seatTop * Math.cos(tilt)
      const [hx, hz] = localToWorld(piece, lx, 0)
      out.x = hx
      out.y = ly
      out.z = hz
      // Facing the fulcrum (and the handle); the plank tilts the body with it.
      out.pitch = p.side * tilt + 0.06
      out.heading = localHeading(yaw, -p.side, 0)
      return out
    }
    case 'roundabout': {
      const spin = riderSpin(nowMs, pieceSeed(slot.pieceId))
      const lx0 = Math.cos(p.phi) * p.r
      const lz0 = Math.sin(p.phi) * p.r
      const c = Math.cos(spin)
      const s = Math.sin(spin)
      const lx = lx0 * c + lz0 * s
      const lz = -lx0 * s + lz0 * c
      const [hx, hz] = localToWorld(piece, lx, lz)
      const [dx, dz] = localDir(yaw, -lx, -lz)
      out.x = hx
      out.y = ROUNDABOUT.pivotY + ROUNDABOUT.deckTop + 0.005
      out.z = hz
      out.pitch = -0.04
      out.heading = headingToward(dx, dz)
      return out
    }
    case 'rocker': {
      const tilt = riderRockerTilt(t)
      const sx = ROCKER.saddleX
      const sy = ROCKER.saddleY
      const lx = p.lx + sx * Math.cos(tilt) - sy * Math.sin(tilt)
      const ly = ROCKER.pivotY + sx * Math.sin(tilt) + sy * Math.cos(tilt)
      const [hx, hz] = localToWorld(piece, lx, 0)
      out.x = hx
      out.y = ly
      out.z = hz
      // Facing the handle (+x); a tilt lifting the nose leans the rider back.
      out.pitch = -tilt + 0.1
      out.heading = localHeading(yaw, 1, 0)
      return out
    }
    case 'sandpit': {
      const [x, z] = localToWorld(piece, Math.cos(p.phi) * p.r, Math.sin(p.phi) * p.r)
      const [dx, dz] = localDir(yaw, -Math.cos(p.phi), -Math.sin(p.phi))
      out.x = x
      out.y = SAND_TOP + 0.01
      out.z = z
      out.pitch = -0.03 - 0.03 * Math.sin(t * 1.6 + p.phi)
      out.heading = headingToward(dx, dz)
      return out
    }
    default:
      return null
  }
}

/** The sand's top (buildSandpit lays it at 0.04). */
export const SAND_TOP = 0.045

/* ----------------------------------------------------- phased routines --- */
/*
 * A slide, a tube slide and the climber are ROUTINES: climb, sit, slide,
 * stand, walk back, again. Each is a list of phases, each phase a pose as a
 * function of how far through it is. Where one phase meets the next the two
 * are cross-faded over `PHASE_BLEND_S` (sitting down, standing up, turning
 * round at the top), so the figure never jumps; and every phase ends where the
 * next begins, so the routine loops without a seam.
 */

export const PHASE_BLEND_S = 0.36

type Phase = {
  name: string
  d: number
  at: (u: number, heightM: number, out: PoseOverride) => PoseOverride
}

export type Routine = { phases: readonly Phase[]; total: number }

function routine(phases: Phase[]): Routine {
  return { phases, total: phases.reduce((s, ph) => s + ph.d, 0) }
}

const blendA = createRidePose()
const blendB = createRidePose()

function lerpPose(out: PoseOverride, a: PoseOverride, b: PoseOverride, k: number): PoseOverride {
  out.x = a.x + (b.x - a.x) * k
  out.y = a.y + (b.y - a.y) * k
  out.z = a.z + (b.z - a.z) * k
  out.pitch = a.pitch + (b.pitch - a.pitch) * k
  const dh = Math.atan2(Math.sin(b.heading - a.heading), Math.cos(b.heading - a.heading))
  out.heading = a.heading + dh * k
  out.clip = k < 0.5 ? a.clip : b.clip
  out.rate = k < 0.5 ? a.rate : b.rate
  return out
}

/** The routine's pose `t` seconds in (it repeats), and the phase it is in. */
export function runRoutine(r: Routine, t: number, heightM: number, out: PoseOverride): string {
  const n = r.phases.length
  const u = ((t % r.total) + r.total) % r.total
  let i = 0
  let start = 0
  while (i < n - 1 && u >= start + r.phases[i].d) {
    start += r.phases[i].d
    i += 1
  }
  const ph = r.phases[i]
  const local = u - start
  const half = PHASE_BLEND_S / 2
  let from: Phase | null = null
  let to: Phase | null = null
  let k = 0
  if (local < half) {
    from = r.phases[(i - 1 + n) % n]
    to = ph
    k = (local + half) / PHASE_BLEND_S
  } else if (ph.d - local < half) {
    from = ph
    to = r.phases[(i + 1) % n]
    k = (local - (ph.d - half)) / PHASE_BLEND_S
  }
  if (from === null || to === null) {
    ph.at(local / ph.d, heightM, out)
    return ph.name
  }
  from.at(1 - half / from.d, heightM, blendA)
  to.at(half / to.d, heightM, blendB)
  lerpPose(out, blendA, blendB, k * k * (3 - 2 * k))
  return ph.name
}

/** Walking speed on a routine's way back, m/s, and the walk clip's rate at it. */
const WALK_SPEED = 1.45
const WALK_RATE = 1.05

type P3 = readonly [number, number, number]

/** A phase walking (or climbing) a piece-local polyline of (x, y, z) points. */
function walkPhase(
  name: string,
  piece: { x: number; z: number; yaw: number },
  points: readonly P3[],
  opts: { speed?: number; d?: number; clip?: string; rate?: number; pitch?: number; face?: readonly [number, number] } = {},
): Phase {
  const lengths: number[] = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const [ax, ay, az] = points[i - 1]
    const [bx, by, bz] = points[i]
    const len = Math.hypot(bx - ax, by - ay, bz - az)
    lengths.push(len)
    total += len
  }
  const d = opts.d ?? Math.max(0.4, total / (opts.speed ?? WALK_SPEED))
  return {
    name,
    d,
    at(u, _h, out) {
      let s = Math.min(1, Math.max(0, u)) * total
      let i = 0
      while (i < lengths.length - 1 && s > lengths[i]) {
        s -= lengths[i]
        i += 1
      }
      const [ax, ay, az] = points[i]
      const [bx, by, bz] = points[i + 1]
      const k = lengths[i] > 0 ? Math.min(1, s / lengths[i]) : 1
      const [x, z] = localToWorld(piece, ax + (bx - ax) * k, az + (bz - az) * k)
      const fx = opts.face ? opts.face[0] : bx - ax
      const fz = opts.face ? opts.face[1] : bz - az
      stand(out, x, ay + (by - ay) * k, z, localHeading(piece.yaw, fx || 1e-6, fz), opts.clip ?? 'walk', opts.rate ?? WALK_RATE)
      out.pitch = opts.pitch ?? 0
      return out
    },
  }
}

/** A phase standing still at a piece-local point. */
function standPhase(
  name: string,
  piece: { x: number; z: number; yaw: number },
  at: P3,
  face: readonly [number, number],
  d: number,
  clip: string,
): Phase {
  return {
    name,
    d,
    at(_u, _h, out) {
      const [x, z] = localToWorld(piece, at[0], at[2])
      return stand(out, x, at[1], z, localHeading(piece.yaw, face[0], face[1]), clip, 1)
    },
  }
}

/** A chute's slope, radians down from level, between two (plan distance, height) samples. */
function slope(run: number, drop: number): number {
  return Math.atan2(drop, Math.max(1e-6, run))
}

/** How far a slider leans back from square to the chute, radians. */
const SLIDE_RECLINE = 0.16

/* ------------------------------------------------------------- slide --- */

/** The open slide's chute top over local x (buildSlide's curve, plus half the board). */
export function slideChuteTop(lx: number, deck: number, reach: number): number {
  const t = Math.min(1, Math.max(0, (lx - SLIDE.chuteStart) / reach))
  return SLIDE.runOut + (deck - SLIDE.runOut) * Math.pow(1 - t, 1.7) + 0.03
}

function slideRoutine(slot: PlaySlot): Routine {
  const piece = { x: slot.pieceX, z: slot.pieceZ, yaw: slot.yaw }
  const deck = slot.p.deck
  const reach = slot.p.reach
  const deckTop = deck + 0.04
  const end = SLIDE.chuteStart + reach
  const footX = SLIDE.ladderFootX - 0.2
  const off: P3 = [end + 0.2, 0, 0.5]
  const slide: Phase = {
    name: 'slide',
    d: 1.5,
    at(u, h, out) {
      // Accelerating down the steep top, coasting out along the flat.
      const k = Math.sin(u * (Math.PI / 2)) ** 1.3
      const x = SLIDE.chuteStart + 0.12 + (reach - 0.3) * k
      const y = slideChuteTop(x, deck, reach)
      const phi = slope(0.1, y - slideChuteTop(x + 0.1, deck, reach))
      const [wx, wz] = localToWorld(piece, x, 0)
      return placeBySeat(out, wx, y, wz, h, phi - SLIDE_RECLINE, localHeading(piece.yaw, 1, 0), RIDE_LONG)
    },
  }
  const sitTop: Phase = {
    name: 'sit',
    d: 0.6,
    at(_u, h, out) {
      return slide.at(0, h, out)
    },
  }
  const sitEnd: Phase = {
    name: 'run-out',
    d: 0.45,
    at(_u, h, out) {
      return slide.at(1, h, out)
    },
  }
  return routine([
    walkPhase('climb', piece, [
      [footX, 0, 0],
      [SLIDE.ladderTopX - 0.05, deckTop, 0],
    ], { d: 2.4, rate: 0.7, pitch: 0.1 }),
    walkPhase('cross', piece, [
      [SLIDE.ladderTopX - 0.05, deckTop, 0],
      [0.3, deckTop, 0],
    ], { d: 0.7 }),
    sitTop,
    slide,
    sitEnd,
    // Up and a step aside: a gate pillar stands straight off the tall slide's foot.
    standPhase('cheer', piece, off, [1, 0], 0.9, 'cheer'),
    // Back round the side of the chute and the tower, clear of both, to the ladder's foot.
    walkPhase('back', piece, [
      off,
      [end * 0.55, 0, 1.25],
      [0.9, 0, 1.3],
      [-1.0, 0, 1.1],
      [-1.95, 0, 0.6],
      [footX, 0, 0],
    ]),
  ])
}

/* ------------------------------------------------------------- fort tubes --- */

/** A tube slide's inside floor at `t` along it (structures.tubeSlide's axis less its radius). */
export function tubeFloor(t: number, deck: number): number {
  return chuteHeight(t, deck - 0.1, 0.32) + 0.03
}

function tubeRoutine(slot: PlaySlot): Routine {
  const piece = { x: slot.pieceX, z: slot.pieceZ, yaw: slot.yaw }
  const tube = FORT.tubes[slot.p.tube]
  const tower = FORT.towers[tube.tower]
  const deckTop = tower.deck + FORT.deckThickness / 2
  const [fx, fz] = tube.from
  const mdx = tube.control[0] - fx
  const mdz = tube.control[1] - fz
  const ml = Math.hypot(mdx, mdz) || 1
  // Stood on the deck behind the mouth, facing down the tube.
  const ready: P3 = [fx - (mdx / ml) * 0.5, deckTop, fz - (mdz / ml) * 0.5]
  const edx = tube.to[0] - tube.control[0]
  const edz = tube.to[1] - tube.control[1]
  const el = Math.hypot(edx, edz) || 1
  const out0: P3 = [tube.to[0] + (edx / el) * 1.1, 0, tube.to[1] + (edz / el) * 1.1]

  const slide: Phase = {
    name: 'slide',
    d: 1.8,
    at(u, h, out) {
      const k = 0.03 + 0.94 * Math.sin(u * (Math.PI / 2)) ** 1.2
      const [px, pz] = bezier2(tube.from, tube.control, tube.to, k)
      const [nx, nz] = bezier2(tube.from, tube.control, tube.to, Math.min(1, k + 0.03))
      const y = tubeFloor(k, tower.deck)
      const phi = slope(Math.hypot(nx - px, nz - pz), y - tubeFloor(Math.min(1, k + 0.03), tower.deck))
      const [x, z] = localToWorld(piece, px, pz)
      const [dx, dz] = localDir(piece.yaw, nx - px || 1e-6, nz - pz)
      return placeBySeat(out, x, y, z, h, phi - SLIDE_RECLINE, headingToward(dx, dz), RIDE_LONG)
    },
  }

  /*
   * The way back up, round the outside of the fort, never through it: the tall
   * tower by its ladder at the west end; the middle one by the climbing wall
   * at the east end and over the low tower and its bridge.
   */
  const phases: Phase[] = [
    standPhase('ready', piece, ready, [mdx, mdz], 0.7, 'idle'),
    { name: 'sit', d: 0.5, at: (_u, h, out) => slide.at(0, h, out) },
    slide,
    { name: 'run-out', d: 0.4, at: (_u, h, out) => slide.at(1, h, out) },
    standPhase('cheer', piece, out0, [edx, edz], 0.8, 'cheer'),
  ]
  if (tube.tower === 0) {
    const footX = tower.lx - tower.half - 0.9
    const topX = tower.lx - tower.half - 0.05
    phases.push(
      // Round the outside of the lamp post by the tube's mouth, then up the
      // lane between the tower and the baby swings' frame.
      walkPhase('back', piece, [
        out0,
        [-7.28, 0, -4.7],
        [-7.32, 0, -3.95],
        [-6.85, 0, -3.1],
        [-6.75, 0, -2.0],
        [-6.55, 0, -0.55],
        [footX - 0.6, 0, -0.2],
        [footX - 0.32, 0, 0],
      ]),
      walkPhase('climb', piece, [
        [footX - 0.32, 0, 0],
        [topX, deckTop, 0],
      ], { d: 2.2, rate: 0.7, pitch: 0.1, face: [1, 0] }),
      walkPhase('deck', piece, [[topX, deckTop, 0], [tower.lx - 0.2, deckTop, -0.1], ready]),
    )
  } else {
    const low = FORT.towers[FORT.towers.length - 1]
    const lowTop = low.deck + FORT.deckThickness / 2
    const wallFoot = low.lx + low.half + 0.72 + 0.3
    const wallTop = low.lx + low.half - 0.05
    phases.push(
      walkPhase('back', piece, [out0, [wallFoot + 0.5, 0, 2.3], [wallFoot + 0.1, 0, 0.3], [wallFoot, 0, 0]]),
      walkPhase('climb', piece, [
        [wallFoot, 0, 0],
        [wallTop, lowTop, 0],
      ], { d: 1.8, rate: 0.7, pitch: 0.12, face: [-1, 0] }),
      walkPhase('bridge', piece, [
        [wallTop, lowTop, 0],
        [low.lx - low.half, lowTop, 0],
        [tower.lx + tower.half, deckTop, 0],
        [tower.lx + 0.2, deckTop, 0.1],
        ready,
      ]),
    )
  }
  return routine(phases)
}

/* ------------------------------------------------------------- climber --- */

function climberRoutine(slot: PlaySlot): Routine {
  const piece = { x: slot.pieceX, z: slot.pieceZ, yaw: slot.yaw }
  const h = slot.p.height
  const face = -CLIMBER.half
  const foot: P3 = [0, 0, face - 0.34]
  const top: P3 = [0, h - 0.62, face - 0.3]
  const sit: Phase = {
    name: 'sit',
    d: 8.8,
    at(u, bodyH, out) {
      // Sat on the top rail of the ladder face, legs over the outside, looking out over the park.
      const [x, z] = localToWorld(piece, 0, face - 0.02)
      return placeBySeat(out, x, h + 0.04, z, bodyH, -0.04 + 0.04 * Math.sin(u * 9), localHeading(piece.yaw, 0, -1), 'sit')
    },
  }
  return routine([
    walkPhase('climb', piece, [foot, top], { d: 2.8, rate: 0.6, pitch: 0.1, face: [0, 1] }),
    sit,
    walkPhase('down', piece, [top, foot], { d: 2.8, rate: 0.6, pitch: 0.1, face: [0, 1] }),
    standPhase('rest', piece, foot, [0, 1], 0.6, 'idle'),
  ])
}

/* --------------------------------------------------------------- ride --- */

const routines = new Map<number, Routine>()

/** The routine of a slide, tube or climber slot (built once), or null for a seat. */
export function routineOf(slot: PlaySlot): Routine | null {
  if (slot.kind !== 'slide' && slot.kind !== 'tube' && slot.kind !== 'climber') return null
  let r = routines.get(slot.index)
  if (r === undefined) {
    r = slot.kind === 'slide' ? slideRoutine(slot) : slot.kind === 'tube' ? tubeRoutine(slot) : climberRoutine(slot)
    routines.set(slot.index, r)
  }
  return r
}

const seatScratch: SeatPoint = { x: 0, y: 0, z: 0, pitch: 0, heading: 0 }

/**
 * The rider's figure on `slot` at shared time `nowMs`, for a go that began at
 * `startMs`, for a figure `heightM` tall. WORLD frame. Writes `out`.
 */
export function ridePose(slot: PlaySlot, nowMs: number, startMs: number, heightM: number, out: PoseOverride): PoseOverride {
  const r = routineOf(slot)
  if (r !== null) {
    runRoutine(r, Math.max(0, (nowMs - startMs) / 1000), heightM, out)
    return out
  }
  const s = seatPoint(slot, nowMs, startMs, seatScratch)
  /* istanbul ignore next: every seat kind has a seat point */
  if (s === null) return out
  return placeBySeat(out, s.x, s.y, s.z, heightM, s.pitch, s.heading, SEAT_CLIP[slot.kind])
}

/** A blank pose to write into. */
export function createRidePose(): PoseOverride {
  return { clip: 'sit', rate: 0.5, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }
}
