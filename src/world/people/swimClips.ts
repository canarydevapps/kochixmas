/**
 * IN THE WATER: treading, swimming and wading, as clips of their own.
 *
 * The people are skinned on the GPU from baked rows (bake.ts), so a pose is a
 * CLIP, baked once at load like `carryClips.ts` and `rideClips.ts` bake theirs.
 * None of the captured clips has anybody in water: the swimmer used to be the
 * standing idle tipped forward 54 degrees, a stiff plank with its arms hanging
 * and its face in the sea (the owner's "swimming is not proper"). These are
 * built by hand, bone by bone, from the idle's standing frame:
 *
 *   swim-tread  upright, treading water: forearms sculling in and out in front
 *               of the chest, palms flat (the "hand shaking"), the legs in a
 *               slow eggbeater under it. Head and shoulders stay out.
 *   swim-crawl  a heads-up front crawl, drawn standing and laid flat by the
 *               figure's lean (`beach/swim.ts`): alternate arms -- catch, pull
 *               under the chest, push past the hip, then a high-elbow recovery
 *               over the water -- with the chest rolling into each pull, a
 *               flutter kick with pointed toes, and the head held up looking
 *               ahead, turning aside to breathe once a loop.
 *   wade-walk   the walk with the arms lifted out from the sides and the
 *   wade-idle   forearms forward, hands skimming the water; the idle the same.
 *
 * tread and crawl share their frame count and length, so a row of one can be
 * mixed with the row of the same frame of the other (`poseMix.ts`).
 *
 * HOW A LIMB IS AIMED. Every Rocketbox bone runs along its own +x (the rest
 * offsets are all (length, 0, 0)), and the figure frame is +y up, +z ahead,
 * +x to the figure's left. A limb is set by a direction for each bone in
 * figure terms: the bone is turned (in world terms, about its pivot) by the
 * shortest arc onto it, then twisted about its own length so its hinge -- the
 * elbow's or knee's -- lies across the bend, the way the joint really folds.
 * The hinge's sign is read off the idle, where both elbows and knees are a
 * little bent, so nothing here assumes how the rig was authored.
 *
 * Pure arithmetic on typed arrays; no three.js.
 */

import type { SourceClip } from './carryClips'

export const SWIM_TREAD = 'swim-tread'
export const SWIM_CRAWL = 'swim-crawl'
export const WADE_WALK = 'wade-walk'
export const WADE_IDLE = 'wade-idle'
export const SWIM_CLIPS = [SWIM_TREAD, SWIM_CRAWL, WADE_WALK, WADE_IDLE] as const

/** Frames in a tread or crawl loop, and its seconds at rate 1 (25 fps). */
export const SWIM_FRAMES = 60
export const SWIM_SECONDS = 2.4
/** Arm cycles (each arm once) in one crawl loop: 0.83 a second at rate 1. */
export const CRAWL_CYCLES = 2
/** Kicks of each leg in one crawl loop. */
const CRAWL_KICKS = 4
/** Sculls (in and out) in one tread loop, and eggbeater turns of each leg. */
const TREAD_SCULLS = 3
const TREAD_KICKS = 2
/** The wading idle is resampled to this many frames over its own seconds. */
const WADE_IDLE_FRAMES = 64

/**
 * The crawl's head, held up against the body: how far the neck and the head
 * are tipped back from the trunk, radians. Laid forward by the figure's lean
 * (about 70 degrees), the head ends up nearly upright, face ahead, chin clear.
 */
export const CRAWL_NECK_BACK = 0.45
export const CRAWL_HEAD_BACK = 1.0
/** Head turned aside to breathe, radians, at the peak of the breath. */
const BREATH_TURN = 0.75
/** Chest roll into each pull, radians either way. */
const CRAWL_ROLL = 0.38
/** Pointed toes, radians of plantar flexion over the standing foot. */
const CRAWL_TOES = 1.15
const TREAD_TOES = 0.55
/** Wading: upper arms lifted out from the sides, and the elbows bent, radians. */
const WADE_LIFT = 0.55
const WADE_ELBOW = 0.55

/* --------------------------------------------------------- vector maths --- */

type Q = [number, number, number, number]
type V = [number, number, number]

function mul(a: Q, b: Q): Q {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

function inv(q: Q): Q {
  return [-q[0], -q[1], -q[2], q[3]]
}

function axisAngle(axis: V, angle: number): Q {
  const s = Math.sin(angle / 2)
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]
}

function rotate(q: Q, v: V): V {
  const [qx, qy, qz, qw] = q
  const [vx, vy, vz] = v
  const tx = 2 * (qy * vz - qz * vy)
  const ty = 2 * (qz * vx - qx * vz)
  const tz = 2 * (qx * vy - qy * vx)
  return [vx + qw * tx + (qy * tz - qz * ty), vy + qw * ty + (qz * tx - qx * tz), vz + qw * tz + (qx * ty - qy * tx)]
}

function norm(v: V): V {
  const n = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / n, v[1] / n, v[2] / n]
}

function dot(a: V, b: V): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function cross(a: V, b: V): V {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/** The shortest turn taking unit `from` onto unit `to`. */
function arc(from: V, to: V): Q {
  const d = dot(from, to)
  if (d > 0.999999) return [0, 0, 0, 1]
  if (d < -0.999999) {
    // Half a turn about anything square to `from`.
    const side = Math.abs(from[0]) < 0.9 ? cross(from, [1, 0, 0]) : cross(from, [0, 1, 0])
    return axisAngle(norm(side), Math.PI)
  }
  const c = cross(from, to)
  const q: Q = [c[0], c[1], c[2], 1 + d]
  const n = Math.hypot(q[0], q[1], q[2], q[3])
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

/** The turn about unit `axis` that brings `cur`'s square-on part round to `target`'s, times `weight`. */
function twist(axis: V, cur: V, target: V, weight: number): Q {
  const c = norm(sub(cur, scale(axis, dot(cur, axis))))
  const t = sub(target, scale(axis, dot(target, axis)))
  if (Math.hypot(t[0], t[1], t[2]) < 1e-6) return [0, 0, 0, 1]
  const tn = norm(t)
  const angle = Math.atan2(dot(cross(c, tn), axis), dot(c, tn))
  return axisAngle(axis, angle * weight)
}

function sub(a: V, b: V): V {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
function scale(a: V, k: number): V {
  return [a[0] * k, a[1] * k, a[2] * k]
}

const X: V = [1, 0, 0]
const Y: V = [0, 1, 0]
const Z: V = [0, 0, 1]

/* ------------------------------------------------------ the rig, frames --- */

const NO_TRACK = -32768
const UNIT = 32767

function readLocal(clip: SourceClip, frame: number, bone: number, bones: number): Q {
  const o = (frame * bones + bone) * 4
  if (clip.quat[o + 3] === NO_TRACK) return [0, 0, 0, 1]
  const q: Q = [clip.quat[o], clip.quat[o + 1], clip.quat[o + 2], clip.quat[o + 3]]
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

function writeLocal(out: Int16Array, frame: number, bone: number, bones: number, q: Q): void {
  // Keep w >= 0 so the int16 packing never meets -32768 (the no-track flag).
  const s = q[3] < 0 ? -1 : 1
  const o = (frame * bones + bone) * 4
  for (let k = 0; k < 4; k++) out[o + k] = Math.max(-UNIT, Math.min(UNIT, Math.round(s * q[k] * UNIT)))
}

/** Bone indices the water poses move. -1 where a rig lacks one. */
type Rig = {
  pelvis: number
  spine: number
  spine1: number
  neck: number
  head: number
  clavicle: [number, number]
  upper: [number, number]
  fore: [number, number]
  hand: [number, number]
  thigh: [number, number]
  calf: [number, number]
  foot: [number, number]
}

function rigOf(names: readonly string[]): Rig | null {
  const at = (n: string) => names.indexOf(n)
  const rig: Rig = {
    pelvis: at('Bip01_Pelvis'),
    spine: at('Bip01_Spine'),
    spine1: at('Bip01_Spine1'),
    neck: at('Bip01_Neck'),
    head: at('Bip01_Head'),
    clavicle: [at('Bip01_L_Clavicle'), at('Bip01_R_Clavicle')],
    upper: [at('Bip01_L_UpperArm'), at('Bip01_R_UpperArm')],
    fore: [at('Bip01_L_Forearm'), at('Bip01_R_Forearm')],
    hand: [at('Bip01_L_Hand'), at('Bip01_R_Hand')],
    thigh: [at('Bip01_L_Thigh'), at('Bip01_R_Thigh')],
    calf: [at('Bip01_L_Calf'), at('Bip01_R_Calf')],
    foot: [at('Bip01_L_Foot'), at('Bip01_R_Foot')],
  }
  const all = [rig.spine, rig.spine1, rig.neck, rig.head, ...rig.clavicle, ...rig.upper, ...rig.fore, ...rig.hand, ...rig.thigh, ...rig.calf, ...rig.foot]
  return all.every((b) => b >= 0) ? rig : null
}

/**
 * One frame being posed: locals copied from a source frame, world rotations
 * kept in step as bones are turned (parents always precede children).
 */
class Poser {
  readonly local: Q[] = []
  readonly world: Q[] = []
  private readonly parents: readonly number[]
  constructor(parents: readonly number[], src: SourceClip, frame: number) {
    this.parents = parents
    const bones = parents.length
    for (let b = 0; b < bones; b++) {
      this.local[b] = readLocal(src, frame, b, bones)
      this.world[b] = parents[b] < 0 ? this.local[b] : mul(this.world[parents[b]], this.local[b])
    }
  }

  /** World direction of a bone's length. */
  along(b: number): V {
    return rotate(this.world[b], X)
  }

  /** World direction of one of a bone's own axes. */
  axis(b: number, a: V): V {
    return rotate(this.world[b], a)
  }

  /** Turn bone `b` by `turn` (world terms, about its pivot); everything below follows. */
  turn(b: number, turn: Q): void {
    const p = this.parents[b]
    const parentWorld: Q = p < 0 ? [0, 0, 0, 1] : this.world[p]
    const world = mul(turn, this.world[b])
    this.local[b] = mul(inv(parentWorld), world)
    // Everything after it re-derives from its (unchanged) local: its own
    // children move with it, and the rest come out as they were.
    this.world[b] = world
    for (let c = b + 1; c < this.parents.length; c++) this.world[c] = mul(this.world[this.parents[c]], this.local[c])
  }

  write(out: Int16Array, frame: number): void {
    const bones = this.parents.length
    for (let b = 0; b < bones; b++) writeLocal(out, frame, b, bones, this.local[b])
  }
}

/**
 * Which way each hinge folds: +1 when a bend from the parent's line to the
 * child's turns about the parent's own +z, -1 when about -z. Read off the
 * idle, whose elbows and knees are a little bent.
 */
type Hinges = { elbow: [number, number]; knee: [number, number] }

function hingesOf(rig: Rig, parents: readonly number[], idle: SourceClip): Hinges {
  const p = new Poser(parents, idle, 0)
  const sign = (upper: number, lower: number): number => {
    const n = cross(p.along(upper), p.along(lower))
    const s = dot(n, p.axis(upper, Z))
    return s < 0 ? -1 : 1
  }
  return {
    elbow: [sign(rig.upper[0], rig.fore[0]), sign(rig.upper[1], rig.fore[1])],
    knee: [sign(rig.thigh[0], rig.calf[0]), sign(rig.thigh[1], rig.calf[1])],
  }
}

/**
 * Set a two-bone limb: the upper bone along `u`, the lower along `l` (figure
 * terms, unit), the upper twisted so the joint folds across its own hinge.
 * `via` is a direction the upper bone is first swung to, so the shortest arc
 * onto `u` never has to pass a limb's own opposite (an arm swung from hanging
 * straight down to straight overhead has no single shortest way round).
 */
function setLimb(p: Poser, upper: number, lower: number, hinge: number, u: V, l: V, via: V | null): void {
  if (via !== null) p.turn(upper, arc(p.along(upper), via))
  p.turn(upper, arc(p.along(upper), u))
  // The hinge (the upper bone's +z, signed) should lie along u x l.
  const bend = cross(u, l)
  const amount = Math.hypot(bend[0], bend[1], bend[2])
  if (amount > 1e-4) {
    const want = scale(bend, hinge / amount)
    // Nearly straight, the bend's plane means little: ease the twist in.
    const w = Math.min(1, Math.max(0, (amount - 0.04) / 0.3))
    p.turn(upper, twist(u, p.axis(upper, Z), want, w))
  }
  p.turn(lower, arc(p.along(lower), l))
}

/**
 * Turn the neck by `turn`, leaving the shoulders where they were: in this rig
 * the clavicles hang off the NECK, so a nod would otherwise shrug both arms.
 */
function turnNeck(p: Poser, rig: Rig, turn: Q): void {
  p.turn(rig.neck, turn)
  const back = inv(turn)
  p.turn(rig.clavicle[0], back)
  p.turn(rig.clavicle[1], back)
}

/** Turn a hand about its own length so its palm (its +y) faces `palm` as nearly as it can. */
function setPalm(p: Poser, hand: number, palm: V): void {
  p.turn(hand, twist(p.along(hand), p.axis(hand, Y), palm, 1))
}

/** Point the toes: the foot turned about the figure's side axis. */
function pointToes(p: Poser, foot: number, angle: number): void {
  p.turn(foot, axisAngle(X, angle))
}

/* --------------------------------------------------------- key framing --- */

type Key = { at: number; upper: V; fore: V }

/** Periodic Catmull-Rom through unit directions, renormalised. `t` in [0, 1). */
function sampleKeys(keys: readonly Key[], t: number, which: 'upper' | 'fore'): V {
  const n = keys.length
  const u = ((t % 1) + 1) % 1
  let i = n - 1
  for (let k = 0; k < n; k++) {
    if (keys[k].at > u) {
      i = (k + n - 1) % n
      break
    }
  }
  const k0 = keys[(i + n - 1) % n]
  const k1 = keys[i]
  const k2 = keys[(i + 1) % n]
  const k3 = keys[(i + 2) % n]
  let span = k2.at - k1.at
  if (span <= 0) span += 1
  let local = u - k1.at
  if (local < 0) local += 1
  const s = Math.min(1, Math.max(0, local / span))
  const a = k0[which]
  const b = k1[which]
  const c = k2[which]
  const d = k3[which]
  const s2 = s * s
  const s3 = s2 * s
  const out: V = [0, 0, 0]
  for (let j = 0; j < 3; j++) {
    out[j] = 0.5 * (2 * b[j] + (-a[j] + c[j]) * s + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * s2 + (-a[j] + 3 * b[j] - 3 * c[j] + d[j]) * s3)
  }
  return norm(out)
}

/**
 * The LEFT arm through one crawl cycle, figure terms (+y the way the swimmer
 * goes once laid flat, +z down into the water, -z up out of it, +x out to the
 * left). 0 to 0.5 is the stroke under water, 0.5 to 1 the recovery over it.
 * The right arm is this mirrored, half a cycle on.
 */
export const CRAWL_ARM: readonly Key[] = [
  // Reached out ahead, just under the surface: the entry.
  { at: 0.0, upper: norm([0.16, 1, 0.12]), fore: norm([0.1, 1, 0.2]) },
  // The catch: the forearm drops to vertical while the elbow stays high.
  { at: 0.14, upper: norm([0.16, 0.8, 0.55]), fore: norm([0.06, 0.25, 1]) },
  // The pull, under the chest.
  { at: 0.3, upper: norm([0.12, 0.05, 1]), fore: norm([-0.12, -0.6, 0.8]) },
  // The push, past the hip.
  { at: 0.46, upper: norm([0.3, -0.9, 0.3]), fore: norm([0.25, -1, 0.05]) },
  // Out of the water, elbow first.
  { at: 0.58, upper: norm([0.62, -0.62, -0.4]), fore: norm([0.35, -0.8, 0.35]) },
  // The high-elbow recovery: elbow up to the sky, the forearm hanging forward.
  { at: 0.74, upper: norm([0.72, 0.1, -0.68]), fore: norm([0.3, 0.6, 0.75]) },
  // Reaching forward over the water.
  { at: 0.88, upper: norm([0.38, 0.78, -0.45]), fore: norm([0.18, 0.95, 0.2]) },
]

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

/** The breath: 0..1..0 over the second arm cycle's left recovery. */
export function crawlBreath(t: number): number {
  const u = ((t % 1) + 1) % 1
  // The left arm's recovery in the second cycle is u in [0.75, 1); the head
  // turns as the arm comes out and is back down as it enters.
  if (u < 0.7) return 0
  if (u < 0.82) return smooth((u - 0.7) / 0.12)
  if (u < 0.93) return 1
  return 1 - smooth((u - 0.93) / 0.07)
}

/* ----------------------------------------------------------- the poses --- */

function treadFrame(p: Poser, rig: Rig, hinges: Hinges, t: number): void {
  // Chin up a touch, so the face is well clear. (First: the arms hang off the neck.)
  turnNeck(p, rig, axisAngle(X, -0.12))
  const scull = Math.PI * 2 * TREAD_SCULLS * t
  for (let side = 0; side < 2; side++) {
    const sx = side === 0 ? 1 : -1
    // Elbows out and forward, a little under the shoulders.
    const u = norm([sx * 0.45, -0.68, 0.55 + 0.06 * Math.sin(scull)])
    // The forearm sweeps in towards the middle and out again, level, in front of the chest.
    const phi = -0.05 + 0.55 * Math.sin(scull + side * 0.4)
    const l = norm([sx * Math.sin(phi), -0.16, Math.cos(phi)])
    setLimb(p, rig.upper[side], rig.fore[side], hinges.elbow[side], u, l, [sx, 0, 0])
    // Palms flat, tipped towards the way they sweep.
    setPalm(p, rig.hand[side], norm([sx * 0.55 * Math.cos(scull + side * 0.4), -1, 0]))

    // Eggbeater: each knee circles, the two in turn.
    const th = Math.PI * 2 * TREAD_KICKS * t + side * Math.PI
    const thigh = norm([sx * (0.2 + 0.08 * Math.cos(th)), -0.86, 0.42 + 0.14 * Math.sin(th)])
    const calf = norm([sx * (0.26 + 0.14 * Math.cos(th + 0.9)), -0.92, -0.22 + 0.14 * Math.sin(th + 0.9)])
    setLimb(p, rig.thigh[side], rig.calf[side], hinges.knee[side], thigh, calf, null)
    pointToes(p, rig.foot[side], TREAD_TOES)
  }
}

function crawlFrame(p: Poser, rig: Rig, hinges: Hinges, t: number): void {
  const cycle = CRAWL_CYCLES * t
  // Roll into the left arm's pull (left shoulder down into the water, +z).
  const roll = -CRAWL_ROLL * Math.sin(Math.PI * 2 * cycle)
  p.turn(rig.spine, axisAngle(Y, roll * 0.35))
  p.turn(rig.spine1, axisAngle(Y, roll * 0.65))
  const rollQ = axisAngle(Y, roll)

  // Head up and looking ahead; aside to breathe once a loop (to the left).
  // Before the arms, which hang off the neck in this rig.
  const breath = axisAngle(Y, BREATH_TURN * crawlBreath(t))
  const neckUp = rotate(breath, [0, Math.cos(CRAWL_NECK_BACK), -Math.sin(CRAWL_NECK_BACK)])
  turnNeck(p, rig, arc(p.along(rig.neck), neckUp))
  const headUp = rotate(breath, [0, Math.cos(CRAWL_HEAD_BACK), -Math.sin(CRAWL_HEAD_BACK)])
  const face = rotate(breath, [0, Math.sin(CRAWL_HEAD_BACK), Math.cos(CRAWL_HEAD_BACK)])
  p.turn(rig.head, arc(p.along(rig.head), headUp))
  // The face (the head's +y) turned to look where it should.
  p.turn(rig.head, twist(headUp, p.axis(rig.head, Y), face, 1))

  for (let side = 0; side < 2; side++) {
    const sx = side === 0 ? 1 : -1
    const phase = cycle + (side === 0 ? 0 : 0.5)
    const mirror = (v: V): V => rotate(rollQ, [sx * v[0], v[1], v[2]])
    const u = mirror(sampleKeys(CRAWL_ARM, phase, 'upper'))
    const l = mirror(sampleKeys(CRAWL_ARM, phase, 'fore'))
    setLimb(p, rig.upper[side], rig.fore[side], hinges.elbow[side], u, l, [sx, 0, 0])
    // Palm back along the body through the stroke, so it pushes water.
    setPalm(p, rig.hand[side], norm([0, -1, 0.35]))

    // Flutter kick, legs long, toes pointed; the knee gives on the down-beat.
    const k = Math.PI * 2 * CRAWL_KICKS * t + side * Math.PI
    const thigh = norm([sx * 0.07, -1, 0.17 * Math.sin(k)])
    const calf = norm([sx * 0.05, -1, 0.17 * Math.sin(k - 0.8) - 0.17])
    setLimb(p, rig.thigh[side], rig.calf[side], hinges.knee[side], thigh, calf, null)
    pointToes(p, rig.foot[side], CRAWL_TOES)
  }

}

function wadeFrame(p: Poser, rig: Rig): void {
  for (let side = 0; side < 2; side++) {
    const sx = side === 0 ? 1 : -1
    // Lift the arm out to its side about the figure's forward axis...
    p.turn(rig.upper[side], axisAngle(Z, sx * WADE_LIFT))
    // ...and bend the elbow, the forearm swinging forward (about the side axis).
    p.turn(rig.fore[side], axisAngle(X, -WADE_ELBOW))
    // Palms down, skimming.
    setPalm(p, rig.hand[side], [0, -1, 0])
  }
}

/** The figure's standing frame every tread and crawl frame starts from. */
const BASE_CLIP = 'idle'

function build(
  name: string,
  parents: readonly number[],
  base: SourceClip,
  frames: number,
  duration: number,
  speed: number,
  pose: (p: Poser, k: number) => void,
  baseFrameOf: (k: number) => number,
): SourceClip {
  const bones = parents.length
  const quat = new Int16Array(frames * bones * 4)
  const root = new Float32Array(frames * 3)
  for (let k = 0; k < frames; k++) {
    const from = baseFrameOf(k)
    const p = new Poser(parents, base, from)
    pose(p, k)
    p.write(quat, k)
    root.set(base.root.subarray(from * 3, from * 3 + 3), k * 3)
  }
  return { name, frames, duration, speed, leg: base.leg, quat, root }
}

/** One water clip, or undefined when the rig or its source clip is missing. */
export function swimClip(
  name: (typeof SWIM_CLIPS)[number],
  parents: readonly number[],
  names: readonly string[],
  byName: ReadonlyMap<string, SourceClip>,
): SourceClip | undefined {
  const rig = rigOf(names)
  const idle = byName.get(BASE_CLIP)
  if (rig === null || idle === undefined) return undefined
  const hinges = hingesOf(rig, parents, idle)
  if (name === SWIM_TREAD) {
    return build(name, parents, idle, SWIM_FRAMES, SWIM_SECONDS, 0, (p, k) => treadFrame(p, rig, hinges, k / SWIM_FRAMES), () => 0)
  }
  if (name === SWIM_CRAWL) {
    return build(name, parents, idle, SWIM_FRAMES, SWIM_SECONDS, 0, (p, k) => crawlFrame(p, rig, hinges, k / SWIM_FRAMES), () => 0)
  }
  const src = byName.get(name === WADE_WALK ? 'walk' : 'idle')
  if (src === undefined) return undefined
  const frames = name === WADE_WALK ? src.frames : Math.min(src.frames, WADE_IDLE_FRAMES)
  return build(
    name,
    parents,
    src,
    frames,
    src.duration,
    src.speed,
    (p) => wadeFrame(p, rig),
    (k) => Math.min(src.frames - 1, Math.floor((k * src.frames) / frames)),
  )
}

/** Every water clip this rig can make. Empty on a test rig without the bones or an idle. */
export function swimClips(parents: readonly number[], names: readonly string[], clips: readonly SourceClip[]): SourceClip[] {
  const byName = new Map(clips.map((clip) => [clip.name, clip]))
  const out: SourceClip[] = []
  for (const name of SWIM_CLIPS) {
    const clip = swimClip(name, parents, names, byName)
    if (clip !== undefined) out.push(clip)
  }
  return out
}
