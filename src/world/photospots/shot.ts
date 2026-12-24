/**
 * Where the camera stands for a group photo. Pure arithmetic, like the solve in
 * social/photo.ts, so the framing can be proved in Node.
 *
 * The camera looks back along -F through the frame stand at the group, with
 * the landmark behind them. Two things are fitted, in this order:
 *
 *   1. WIDTH. The frame stand plus a margin fills the picture's width. The
 *      distance therefore depends on the screen's shape: a phone held upright
 *      has a narrow horizontal field, so the camera steps back until the whole
 *      frame is in.
 *   2. HEIGHT. The view is tilted so the ground at the frame sits near the
 *      bottom edge. Everything above that — the header board, the landmark —
 *      gets the rest of the picture, which is what a festival photographer
 *      does: feet in, sky in.
 *
 * Writes into a caller-owned object; allocates nothing, so the photo rig can
 * call it from inside the render.
 */

import { FRAME_HALF_WIDTH, FRAME_OFFSET, FRAME_TOP, type PhotoSpot } from './sites'

export type ShotPose = {
  posX: number
  posY: number
  posZ: number
  aimX: number
  aimY: number
  aimZ: number
  /** Vertical, degrees. */
  fov: number
}

export function createShotPose(): ShotPose {
  return { posX: 0, posY: 0, posZ: 0, aimX: 0, aimY: 0, aimZ: 0, fov: 50 }
}

/** The frame stand's outer half-width (posts plus the trim) times the breathing
 *  room either side of it. */
const FIT_HALF_WIDTH = (FRAME_HALF_WIDTH + 0.2) * 1.14
/** Camera to frame, metres. The lower bound keeps a wide window from walking
 *  the camera into the frame; the upper keeps a very tall phone from putting
 *  it in the next stall. */
export const MIN_FRAME_DISTANCE = 3
export const MAX_FRAME_DISTANCE = 13
/** Where the ground at the frame lands: this fraction of the way from the
 *  centre to the bottom edge. */
const GROUND_IN_VIEW = 0.84
/** And the top of the header board no higher than this fraction up. */
const TOP_IN_VIEW = 0.9
const MIN_ELEVATION = -0.25
const MAX_ELEVATION = 0.5

export function solveGroupShot(
  spot: PhotoSpot,
  aspect: number,
  groundY: number,
  out: ShotPose,
): ShotPose {
  const a = Number.isFinite(aspect) && aspect > 0.2 ? Math.min(aspect, 4) : 16 / 9
  const vfov = (spot.fov * Math.PI) / 180
  const tanHalfH = Math.tan(vfov / 2) * a

  let toFrame = Math.min(
    MAX_FRAME_DISTANCE,
    Math.max(MIN_FRAME_DISTANCE, FIT_HALF_WIDTH / tanHalfH),
  )
  // Then step back until the header board is in too: on a wide screen the
  // width fits so close that the top of the frame would be cut off.
  const usable = (vfov / 2) * (GROUND_IN_VIEW + TOP_IN_VIEW)
  const above = FRAME_TOP - spot.cameraHeight
  while (
    toFrame < MAX_FRAME_DISTANCE &&
    Math.atan2(spot.cameraHeight, toFrame) + Math.atan2(above, toFrame) > usable
  ) {
    toFrame += 0.25
  }
  const distance = toFrame + FRAME_OFFSET

  out.posX = spot.x + spot.fx * distance
  out.posZ = spot.z + spot.fz * distance
  out.posY = groundY + spot.cameraHeight

  const down = Math.atan2(spot.cameraHeight, toFrame)
  let elevation = (vfov / 2) * GROUND_IN_VIEW - down
  if (elevation < MIN_ELEVATION) elevation = MIN_ELEVATION
  if (elevation > MAX_ELEVATION) elevation = MAX_ELEVATION

  const c = Math.cos(elevation)
  out.aimX = out.posX - spot.fx * c * 10
  out.aimZ = out.posZ - spot.fz * c * 10
  out.aimY = out.posY + Math.sin(elevation) * 10
  out.fov = spot.fov
  return out
}
