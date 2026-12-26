/**
 * Sitting ON something: a swing seat, a seesaw or a spring rider's saddle, a
 * slide's chute, the sand.
 *
 * The one sitting clip the people come with ('sit') is a CHAIR sit: thighs
 * level, shins straight down, feet flat on the floor 0.5 m under the seat.
 * Put on a 0.4 m swing seat, or on the sand, those shins go into the ground
 * and the figure is drawn with no lower legs: the owner's "where are my
 * legs?". The people are skinned on the GPU from baked rows (bake.ts), so a
 * different leg is a different CLIP, baked once at load, the same way
 * `carryClips.ts` bakes its raised arm:
 *
 *   ride-swing   the sit with the knees opened out (feet forward and down,
 *                clear of the ground under a swing seat) and both hands up at
 *                the sides, holding the chains;
 *   ride-perch   astride: the thighs spread either side of a plank or saddle,
 *                knees opened a little, hands forward on a handle;
 *   ride-long    the long sit: legs straight out in front, for the sand, a
 *                merry-go-round's deck and a slide's chute (feet first).
 *
 * Each is the 'sit' clip, frame for frame (resampled short), with the leg and
 * arm bones turned. The turns are applied in WORLD terms (about the figure's
 * own up and side axes) and turned back into each bone's local rotation, so
 * they mean the same thing on every Rocketbox figure. The arms come whole
 * from a frame of another clip that has the hands where they are wanted
 * (`ARM_SOURCES`); the test measures where they land.
 *
 * Pure arithmetic on typed arrays; no three.js.
 */

import type { SourceClip } from './carryClips'

export const RIDE_SWING = 'ride-swing'
export const RIDE_PERCH = 'ride-perch'
export const RIDE_LONG = 'ride-long'
export const RIDE_CLIPS = [RIDE_SWING, RIDE_PERCH, RIDE_LONG] as const
export type RideClip = (typeof RIDE_CLIPS)[number]

/** The clip every ride pose starts from. */
export const RIDE_BASE = 'sit'
/** Frames per ride clip (over the sit's own seconds): its breathing, no more. */
export const RIDE_FRAMES = 24

/**
 * Where on the figure the SEAT is: the underside of its buttocks over the
 * figure's origin (its soles, standing), as a share of its height. The same
 * for 'sit' and every ride clip (they share the sit's hips), and within 1 cm
 * across the figures; measured from the skinned meshes by the test
 * (`parkPoses.test.ts`), which pins it. A figure is sat on a surface at height
 * y by putting its origin at y - RIDE_SEAT * height.
 *
 * (The old figure, 0.345, was the hip JOINT plus a bit: sat by it, a body
 * sank 17 cm into whatever it sat on and buried a swing seat in its thighs.)
 */
export const RIDE_SEAT = 0.252

export type LegTurn = {
  /** Each thigh swung out to its own side about the figure's up axis, radians. */
  spread: number
  /** Thighs pitched: + lifts the knees, radians. */
  lift: number
  /** Knees opened: + swings the shins forward, radians (pi/2 straightens a chair sit's knee). */
  knee: number
}

export const LEG_TURNS: Readonly<Record<RideClip, LegTurn>> = {
  // Feet forward and down, the way somebody too big for a swing sits on one.
  [RIDE_SWING]: { spread: 0.08, lift: 0.05, knee: 0.75 },
  // Astride a 0.3 m plank or a sheet-steel horse: knees well out to the sides.
  [RIDE_PERCH]: { spread: 0.42, lift: 0, knee: 0.65 },
  // Legs out straight along the chute, the deck or the sand.
  [RIDE_LONG]: { spread: 0.1, lift: 0.24, knee: 1.3 },
}

export type ArmPick = { clip: string; frame: number } | null
export type Sex = 'm' | 'f'

/**
 * Where each arm comes from: a clip and a frame of it, per
 * sex (the two rigs were captured separately, so the same clip moves its arms
 * differently). null keeps the sit's own arm (hands in the lap). Picked by a
 * search over every frame of every clip against hand targets, pelvis-relative
 * (the test re-measures them): swing hands up at the chains, chest high and
 * a little wider than the shoulders; perch hands forward on a handle.
 */
export const ARM_SOURCES: Readonly<Record<RideClip, Readonly<Record<Sex, { left: ArmPick; right: ArmPick }>>>> = {
  [RIDE_SWING]: {
    m: { left: { clip: 'dance2', frame: 42 }, right: { clip: 'cheer', frame: 148 } },
    f: { left: { clip: 'cheer', frame: 108 }, right: { clip: 'cheer', frame: 72 } },
  },
  [RIDE_PERCH]: {
    m: { left: { clip: 'dance2', frame: 179 }, right: { clip: 'photo', frame: 24 } },
    f: { left: { clip: 'photo', frame: 25 }, right: { clip: 'cheer', frame: 170 } },
  },
  [RIDE_LONG]: { m: { left: null, right: null }, f: { left: null, right: null } },
}

export const LEFT_ARM_ROOT = 'Bip01_L_Clavicle'
export const RIGHT_ARM_ROOT = 'Bip01_R_Clavicle'

/* --------------------------------------------------------- quaternions --- */

type Q = [number, number, number, number]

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

function axisAngle(x: number, y: number, z: number, angle: number): Q {
  const s = Math.sin(angle / 2)
  return [x * s, y * s, z * s, Math.cos(angle / 2)]
}

function rotate(q: Q, v: readonly [number, number, number]): [number, number, number] {
  const [qx, qy, qz, qw] = q
  const [vx, vy, vz] = v
  const tx = 2 * (qy * vz - qz * vy)
  const ty = 2 * (qz * vx - qx * vz)
  const tz = 2 * (qx * vy - qy * vx)
  return [vx + qw * tx + (qy * tz - qz * ty), vy + qw * ty + (qz * tx - qx * tz), vz + qw * tz + (qx * ty - qy * tx)]
}

const NO_TRACK = -32768
const UNIT = 32767

function readLocal(clip: SourceClip, frame: number, bone: number, bones: number, rest: Q | null): Q {
  const o = (frame * bones + bone) * 4
  if (clip.quat[o + 3] === NO_TRACK) return rest ?? [0, 0, 0, 1]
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

/** The bone and everything below it. */
export function chainFrom(parents: readonly number[], names: readonly string[], rootName: string): number[] {
  const root = names.indexOf(rootName)
  if (root < 0) return []
  const inChain = new Uint8Array(parents.length)
  inChain[root] = 1
  const out = [root]
  for (let i = root + 1; i < parents.length; i++) {
    const parent = parents[i]
    if (parent >= 0 && inChain[parent] === 1) {
      inChain[i] = 1
      out.push(i)
    }
  }
  return out
}

/** World rotations of every bone of one frame (rotations only: no lengths needed). */
function worldRotations(clip: SourceClip, frame: number, parents: readonly number[]): Q[] {
  const bones = parents.length
  const world: Q[] = []
  for (let b = 0; b < bones; b++) {
    const local = readLocal(clip, frame, b, bones, null)
    world[b] = parents[b] < 0 ? local : mul(world[parents[b]], local)
  }
  return world
}

/**
 * Turn bone `b` (and so everything below it) by `turn`, a rotation in WORLD
 * terms about the bone's own pivot, given its parent's world rotation.
 * Returns the new local rotation.
 */
function turnedLocal(parentWorld: Q, local: Q, turn: Q): Q {
  // new world = turn * parentWorld * local;  new local = inv(parentWorld) * that.
  return mul(inv(parentWorld), mul(turn, mul(parentWorld, local)))
}

/**
 * One ride clip from the sit, with its legs turned and its arms taken from
 * `ARM_SOURCES`. Undefined when the rig or a source is missing.
 */
export function rideClip(
  name: RideClip,
  sex: Sex,
  parents: readonly number[],
  names: readonly string[],
  byName: ReadonlyMap<string, SourceClip>,
): SourceClip | undefined {
  const base = byName.get(RIDE_BASE)
  if (base === undefined) return undefined
  const bones = parents.length
  const thighs = [names.indexOf('Bip01_L_Thigh'), names.indexOf('Bip01_R_Thigh')]
  const calves = [names.indexOf('Bip01_L_Calf'), names.indexOf('Bip01_R_Calf')]
  if (thighs.some((b) => b < 0) || calves.some((b) => b < 0)) return undefined
  const legs = LEG_TURNS[name]
  const arms = ARM_SOURCES[name][sex]
  const armSets: { chain: number[]; src: SourceClip; frame: number }[] = []
  for (const [side, root] of [
    ['left', LEFT_ARM_ROOT],
    ['right', RIGHT_ARM_ROOT],
  ] as const) {
    const pick = arms[side]
    if (pick === null) continue
    const src = byName.get(pick.clip)
    const chain = chainFrom(parents, names, root)
    if (src === undefined || chain.length === 0) return undefined
    armSets.push({ chain, src, frame: Math.min(src.frames - 1, Math.max(0, pick.frame)) })
  }

  const frames = Math.min(base.frames, RIDE_FRAMES)
  const quat = new Int16Array(frames * bones * 4)
  const root = new Float32Array(frames * 3)
  for (let k = 0; k < frames; k++) {
    const from = Math.min(base.frames - 1, Math.floor((k * base.frames) / frames))
    quat.set(base.quat.subarray(from * bones * 4, (from + 1) * bones * 4), k * bones * 4)
    root.set(base.root.subarray(from * 3, from * 3 + 3), k * 3)
    const world = worldRotations(base, from, parents)

    for (let side = 0; side < 2; side++) {
      const thigh = thighs[side]
      const calf = calves[side]
      // The figure faces +z with its left at +x, so the left thigh spreads by
      // +spread about +y and the right by -spread.
      const out = side === 0 ? 1 : -1
      const spreadTurn = axisAngle(0, 1, 0, out * legs.spread)
      // The knee's hinge: the figure's side axis, carried round with the spread.
      const hinge = rotate(spreadTurn, [1, 0, 0])
      // Lifting the knee turns the thigh's forward end up: about -x.
      const thighTurn = mul(axisAngle(hinge[0], hinge[1], hinge[2], -legs.lift), spreadTurn)
      const parentOfThigh = world[parents[thigh]]
      const thighLocal = turnedLocal(parentOfThigh, readLocal(base, from, thigh, bones, null), thighTurn)
      writeLocal(quat, k, thigh, bones, thighLocal)
      // The calf's parent is the thigh as now turned.
      const thighWorld = mul(parentOfThigh, thighLocal)
      // Opening the knee swings the shin's lower end forward (+z): about -x.
      const kneeTurn = axisAngle(hinge[0], hinge[1], hinge[2], -legs.knee)
      const calfLocal = turnedLocal(thighWorld, readLocal(base, from, calf, bones, null), kneeTurn)
      writeLocal(quat, k, calf, bones, calfLocal)
    }

    for (const set of armSets) {
      for (const bone of set.chain) {
        const o = (k * bones + bone) * 4
        const p = (set.frame * bones + bone) * 4
        quat[o] = set.src.quat[p]
        quat[o + 1] = set.src.quat[p + 1]
        quat[o + 2] = set.src.quat[p + 2]
        quat[o + 3] = set.src.quat[p + 3]
      }
    }
  }
  return { name, frames, duration: base.duration, speed: 0, leg: base.leg, quat, root }
}

/** Every ride clip this rig can make. Empty on a test rig with no sit. */
export function rideClips(
  sex: Sex,
  parents: readonly number[],
  names: readonly string[],
  clips: readonly SourceClip[],
): SourceClip[] {
  const byName = new Map(clips.map((clip) => [clip.name, clip]))
  const out: SourceClip[] = []
  for (const name of RIDE_CLIPS) {
    const clip = rideClip(name, sex, parents, names, byName)
    if (clip !== undefined) out.push(clip)
  }
  return out
}
