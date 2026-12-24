/**
 * The hint compass's reading, shared between the Canvas and the HUD.
 *
 * The 3D layer knows where the camera looks; the HUD draws the arrow. Neither
 * should re-render the other, so -- like `player/localPose` -- this is one
 * mutable object: `StarHunt` writes it a few times a second while `wanted` is
 * set, and the HUD polls it on its own timer.
 */
export type StarCompass = {
  /** Set by the HUD while the hint is showing; the 3D layer skips the work otherwise. */
  wanted: boolean
  /** Spot index of the nearest unfound star, or -1 (none left, or not in the world). */
  target: number
  /** Radians, clockwise from straight ahead on screen, snapped to eighths. */
  bearing: number
  /** Metres to it, flat. Shown only as a rough word. */
  distance: number
}

export const starCompass: StarCompass = {
  wanted: false,
  target: -1,
  bearing: 0,
  distance: 0,
}
