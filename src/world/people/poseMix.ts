/**
 * Two clips shown at once, mixed by a weight: treading water easing into the
 * crawl as a swimmer gets going, wading easing into treading as the water
 * reaches the chest (`beach/swim.ts`, `swimClips.ts`).
 *
 * A figure is drawn from two baked rows and a blend between them (PeopleCrowd),
 * and its own playhead (`ClipBlend`) already spends them on the short
 * cross-fade when its clip changes. So the second clip runs on a playhead of
 * its own, and the two are combined like this:
 *
 *   - mix at (or within `EDGE` of) 0 or 1: one playhead is shown, with its own
 *     cross-fade intact. Clip changes are arranged to happen there, so they
 *     still fade.
 *   - in between: each playhead's nearer row, mixed by the weight.
 *
 * The weight itself is eased by whoever sets it, so nothing here jumps unless
 * a clip changes mid-mix, and then only by what that half of the mix shows.
 */

import type { ClipRows } from './assets'
import type { ClipBlend } from './clipBlend'

/** Rows and blend as `PeopleCrowd.add` takes them. */
export type MixRows = { rowA: number; rowB: number; blend: number }

/** Within this of 0 or 1, one playhead is shown alone. */
export const MIX_EDGE = 0.02

/** What a pose asks to be mixed in: see `PoseOverride`. */
export type PoseMixRequest = {
  mixClip?: string
  mix?: number
  mixRate?: number
}

function nearer(h: MixRows): number {
  return h.blend >= 0.5 ? h.rowB : h.rowA
}

/** Combine two playheads into the rows to draw. `b` null shows `a`. */
export function mixHeads(a: MixRows, b: MixRows | null, mix: number, out: MixRows): MixRows {
  if (b === null || !(mix > MIX_EDGE)) {
    out.rowA = a.rowA
    out.rowB = a.rowB
    out.blend = a.blend
  } else if (mix >= 1 - MIX_EDGE) {
    out.rowA = b.rowA
    out.rowB = b.rowB
    out.blend = b.blend
  } else {
    out.rowA = nearer(a)
    out.rowB = nearer(b)
    out.blend = mix
  }
  return out
}

/**
 * After the main playhead has played this frame: run the pose's second clip
 * on `second` and write the rows to draw into `out`. With no second clip (or
 * one this figure lacks) `second` is reset and `out` is the main playhead.
 */
export function playPoseMix(
  clips: ReadonlyMap<string, ClipRows>,
  main: ClipBlend,
  second: ClipBlend,
  pose: PoseMixRequest | null,
  delta: number,
  out: MixRows,
): MixRows {
  const clip = pose?.mixClip !== undefined ? clips.get(pose.mixClip) : undefined
  if (pose === null || clip === undefined) {
    second.reset()
    return mixHeads(main, null, 0, out)
  }
  second.play(clip, pose.mixRate ?? 1, delta)
  return mixHeads(main, second, pose.mix ?? 0, out)
}
