/**
 * Carrying something in the right hand, and taking a bite of it.
 *
 * The people are skinned on the GPU from baked rows (bake.ts), so there is no
 * bone to rotate at draw time. What the shader CAN do is mix two rows. So the
 * extra poses are baked once, at load, as clips of their own:
 *
 *   hold-<clip>   <clip> (walk, run, sit...) with the right arm held up in
 *                 front at chest height, as in the 'phone' clip;
 *   bite-<clip>   the same frames with the right hand raised to the mouth,
 *                 as in the 'photo' clip.
 *
 * The two differ ONLY in the right arm, frame for frame, so mixing a hold row
 * with the bite row of the same frame moves nothing but that arm: the legs keep
 * walking while the hand comes up. That is the additive arm layer a skeleton
 * would have given, on a renderer that has no skeleton.
 *
 * Who holds what, and how far into a bite they are, is answered by whoever
 * installs a resolver (the held-food layer); the two body drivers
 * (`realPlayer.ts`, `remotePeople.ts`) ask it every frame.
 *
 * Pure arithmetic on typed arrays plus a tiny store; no three.js.
 */

import type { BakeClip } from './bake'
import type { ClipRows } from './assets'
import type { ClipBlend } from './clipBlend'

export const HOLD_PREFIX = 'hold-'
export const BITE_PREFIX = 'bite-'

/** The clips that get a carrying version. Emotes keep both hands. */
export const CARRY_BASES = ['idle', 'walk', 'stroll', 'run', 'sit'] as const

/** Where the held arm comes from: this clip, this far through it. */
export const HOLD_SOURCE = { clip: 'phone', at: 0.5 } as const
/** Where the bite arm comes from: the hand up at the face. */
export const BITE_SOURCE = { clip: 'photo', at: 0.45 } as const

/** The bone the arm hangs from; it and everything below it are the arm. */
export const ARM_ROOT = 'Bip01_R_Clavicle'

/**
 * A long idle is resampled to this many frames (over the same seconds): a
 * breathing idle at 12 fps reads the same, and the baked texture stays short.
 */
export const MAX_CARRY_FRAMES = 96

/** One clip as the converter describes it, with its sampled data. */
export type SourceClip = {
  name: string
  frames: number
  duration: number
  speed: number
  leg: number
  quat: Int16Array
  root: Float32Array
}

/** The right arm: `ARM_ROOT` and every bone below it. Empty if absent. */
export function armBones(parents: readonly number[], names: readonly string[]): number[] {
  const root = names.indexOf(ARM_ROOT)
  if (root < 0) return []
  const inArm = new Uint8Array(parents.length)
  inArm[root] = 1
  const out = [root]
  // Parents always precede their children.
  for (let i = root + 1; i < parents.length; i++) {
    const parent = parents[i]
    if (parent >= 0 && inArm[parent] === 1) {
      inArm[i] = 1
      out.push(i)
    }
  }
  return out
}

function withArm(base: SourceClip, pose: SourceClip, poseAt: number, arm: readonly number[], bones: number, name: string): SourceClip {
  const frames = Math.min(base.frames, MAX_CARRY_FRAMES)
  const quat = new Int16Array(frames * bones * 4)
  const root = new Float32Array(frames * 3)
  const poseFrame = Math.min(pose.frames - 1, Math.max(0, Math.round(poseAt * pose.frames)))
  const poseOffset = poseFrame * bones * 4
  for (let k = 0; k < frames; k++) {
    const from = Math.min(base.frames - 1, Math.floor((k * base.frames) / frames))
    quat.set(base.quat.subarray(from * bones * 4, (from + 1) * bones * 4), k * bones * 4)
    root.set(base.root.subarray(from * 3, from * 3 + 3), k * 3)
    for (const bone of arm) {
      const o = k * bones * 4 + bone * 4
      const p = poseOffset + bone * 4
      quat[o] = pose.quat[p]
      quat[o + 1] = pose.quat[p + 1]
      quat[o + 2] = pose.quat[p + 2]
      quat[o + 3] = pose.quat[p + 3]
    }
  }
  return { name, frames, duration: base.duration, speed: base.speed, leg: base.leg, quat, root }
}

/**
 * The hold- and bite- versions of every carrying base this figure has. Empty
 * when the rig or the source poses are missing (a test rig): then nothing is
 * carried with a raised arm, and the item still rides the hand.
 */
export function carryClips(
  parents: readonly number[],
  names: readonly string[],
  clips: readonly SourceClip[],
): SourceClip[] {
  const arm = armBones(parents, names)
  const bones = parents.length
  const byName = new Map(clips.map((clip) => [clip.name, clip]))
  const hold = byName.get(HOLD_SOURCE.clip)
  const bite = byName.get(BITE_SOURCE.clip)
  if (arm.length === 0 || hold === undefined || bite === undefined) return []
  const out: SourceClip[] = []
  for (const baseName of CARRY_BASES) {
    const base = byName.get(baseName)
    if (base === undefined) continue
    out.push(withArm(base, hold, HOLD_SOURCE.at, arm, bones, HOLD_PREFIX + baseName))
    out.push(withArm(base, bite, BITE_SOURCE.at, arm, bones, BITE_PREFIX + baseName))
  }
  return out
}

/** As the baker wants it. */
export function asBakeClip(clip: SourceClip): BakeClip {
  return { frames: clip.frames, leg: clip.leg, quat: clip.quat, root: clip.root }
}

/* ------------------------------------------------------------- at draw */

/**
 * The carrying version of `clipName` this figure has, or undefined: a clip
 * with no carrying version (a wave, a dance) is played as it is.
 */
export function carryClipFor(clips: ReadonlyMap<string, ClipRows>, clipName: string): ClipRows | undefined {
  return clips.get(HOLD_PREFIX + clipName)
}

/**
 * Raise the hand for a bite: after `playhead.play(hold)`, point its second row
 * at the same frame of the bite clip and mix by `bite` (0..1). Skipped during a
 * cross-fade, which already uses the second row — a bite is short and the next
 * one comes a few seconds later.
 */
export function applyBite(
  clips: ReadonlyMap<string, ClipRows>,
  playhead: Pick<ClipBlend, 'clip' | 'rowA' | 'rowB' | 'blend'>,
  bite: number,
): void {
  if (!(bite > 0.001) || playhead.blend > 0.001) return
  const hold = playhead.clip
  if (hold === null || !hold.name.startsWith(HOLD_PREFIX)) return
  const biteClip = clips.get(BITE_PREFIX + hold.name.slice(HOLD_PREFIX.length))
  if (biteClip === undefined || biteClip.frames !== hold.frames) return
  const frame = playhead.rowA - hold.row
  if (frame < 0 || frame >= hold.frames) return
  playhead.rowB = biteClip.row + frame
  playhead.blend = Math.min(1, bite)
}

/* -------------------------------------------------------------- resolver */

/** Nothing in hand. */
export const NOT_CARRYING = -1

let resolver: ((key: string) => number) | null = null

/**
 * What body `key` (a player id, or handBone's LOCAL_BODY) is doing with its
 * right hand: NOT_CARRYING, or carrying with the hand this far up for a bite
 * (0 at the chest, 1 at the mouth).
 */
export function carryFor(key: string): number {
  return resolver === null ? NOT_CARRYING : resolver(key)
}

/** Install the resolver. Returns an uninstall. */
export function setCarryResolver(next: (key: string) => number): () => void {
  resolver = next
  return () => {
    if (resolver === next) resolver = null
  }
}
