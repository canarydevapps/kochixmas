/**
 * openingView.ts — the OPENING camera: the establishing shot behind the
 * countdown, before anyone presses Enter.
 *
 * It lives here, in a leaf module with no imports, rather than inside
 * Scene.tsx, because the big set pieces are now TURNED TO FACE IT (2026-12-24,
 * the owner on the opening screenshot: "this is the front-facing view, so the
 * wheel and Pappanji and stage [should be] straight to this view"). The
 * Pappanji, the main stage, the DJ's big stage and the giant wheel plot all
 * read their yaw from `OPENING_CAMERA_POSITION`, so moving the camera turns
 * them with it instead of leaving them square to a view nobody sees.
 *
 * World metres, +x east, +z south (north is -z).
 */

/** Where the opening camera stands. See Scene.tsx's `OrbitCamera` for why. */
export const OPENING_CAMERA_POSITION: readonly [number, number, number] = [25, 45, 25]

/** What the opening camera looks at. */
export const OPENING_CAMERA_TARGET: readonly [number, number, number] = [5, 5, -75]

/**
 * Bearing from a WORLD ground point to the opening camera's ground point, as
 * `atan2(dx, dz)` — the +z-forward yaw convention (`stage/site.ts`): a model
 * that faces +z at yaw 0, turned by this, looks at the camera.
 */
export function bearingToOpeningCamera(x: number, z: number): number {
  return Math.atan2(OPENING_CAMERA_POSITION[0] - x, OPENING_CAMERA_POSITION[2] - z)
}
