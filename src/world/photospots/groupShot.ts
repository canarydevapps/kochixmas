/**
 * The one piece of group-photo state the render loop reads.
 *
 * The photo rig (social/PhotoModeRig.tsx) already owns the camera while photo
 * mode is open, and its shutter is the only place a frame can be read back
 * (see the notes there). A group photo reuses both: the session opens photo
 * mode, sets `spot` here, and the rig places the camera from the spot instead
 * of from the orbit, then the shutter fires once `captureAt` has passed and
 * hands the picture to `onCaptured`.
 *
 * A mutable module-level object, for the same reason `localPose` and the
 * social bus are: the render loop must not wait on React.
 */

export type GroupShotState = {
  /** Index into PHOTO_SPOTS while a group photo owns the camera, else -1. */
  spot: number
  /** performance.now() at or after which the shutter fires. */
  captureAt: number
  /** Set by the shutter on the frame it fires, so it fires once. */
  fired: boolean
  /** Burnt into the picture: the big line and the small one. */
  brand: string
  caption: string
  /** Longest edge of the saved picture. */
  maxEdge: number
  /** Called from inside the render loop with the picture, or null on failure.
   *  Must return quickly. */
  onCaptured: ((picture: HTMLCanvasElement | null) => void) | null
}

export const groupShot: GroupShotState = {
  spot: -1,
  captureAt: 0,
  fired: false,
  brand: '',
  caption: '',
  maxEdge: 2048,
  onCaptured: null,
}

export function groupShotActive(): boolean {
  return groupShot.spot >= 0
}

export function clearGroupShot(): void {
  groupShot.spot = -1
  groupShot.captureAt = 0
  groupShot.fired = false
  groupShot.onCaptured = null
}
