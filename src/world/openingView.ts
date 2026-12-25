/**
 * openingView.ts — the OPENING camera: the establishing shot behind the
 * countdown, before anyone presses Enter.
 *
 * It lives here, in a leaf module with no imports, rather than inside
 * Scene.tsx, because the big set pieces are TURNED TO FACE IT (2026-12-24,
 * the owner on the opening screenshot: "this is the front-facing view, so the
 * wheel and Pappanji and stage [should be] straight to this view"). The
 * Pappanji, the main stage, the DJ's big stage, the giant wheel plot and the
 * Santa sleigh read their yaw from `OPENING_FACING_GROUND` below.
 *
 * World metres, +x east, +z south (north is -z).
 */

/*
 * MOVED FOR THE FLASH TOWER, 2026-12-25. The tower (50 m lattice, crown about
 * 54 m, face centre (9, -27), `flashtower/site.ts`) went up in I14, 54 m
 * straight down the old line of sight from (25, 45, 25) to (5, 5, -75), and
 * its yellow body filled the middle of the countdown. The owner kept the tower
 * where it is and had the camera moved to one side and higher; the world was
 * not to be rearranged for it.
 *
 * Where it went, and why there. The tower stands in the middle of the fan of
 * bearings the festival spans from the old camera (rain tree 40 degrees west
 * of the view line, the bridge 18 east), so no turn of the lens alone clears
 * it, and a sideways move big enough to push it to an edge (about 45 m west)
 * leaves every set piece 10-15 degrees off square. So the camera went UP and
 * FORWARD instead: 15 m west, 40 m north, 30 m higher, standing 21 m above
 * the tower's crown and just south of it. The tower is then under the bottom
 * edge of the frame (the top of its ball projects at y_ndc about -1.7) at 16:9
 * and in phone portrait alike, while the line of sight to the festival still
 * dips at about 27 degrees (it was 21), so the shot keeps its mood: rain tree
 * at the left edge, Santa and the Christmas tree lower left, Pappanji and the
 * main stage up the middle-left, the giant wheel above the middle, the DJ
 * stage right of it, the Rainbow Bridge and the I ❤ KOCHI sign on the right.
 *
 * `tests/unit/openingView.test.ts` projects the tower and the festival through
 * this pose at both aspects; run it before moving either.
 *
 * Old pose: position (25, 45, 25), target (5, 5, -75).
 */

/** Where the opening camera stands. See Scene.tsx's `OrbitCamera` for why. */
export const OPENING_CAMERA_POSITION: readonly [number, number, number] = [10, 75, -15]

/** What the opening camera looks at. */
export const OPENING_CAMERA_TARGET: readonly [number, number, number] = [-32, 0, -158]

/** The opening camera's vertical field of view, degrees (App.tsx's `<Canvas camera>`). */
export const OPENING_CAMERA_FOV = 38

/**
 * The ground point the set pieces are squared to: where the opening camera
 * stood on the ground when they were laid out (2026-12-24), the old pose's
 * (25, 25). Every facing in the world reads this, NOT the camera.
 *
 * Kept apart from `OPENING_CAMERA_POSITION` on purpose. The DJ stage's
 * placement (`veli/dj/danceZone.ts`: the camera line tilted toward the bridge
 * landing, lane clearance), the Pappanji's turn off the camera line for his
 * soil (`PAPPANJI_SOIL_TURN`), the main stage, its photo spot and the star
 * hunt's stage star were each fitted to this point; re-squaring them to the
 * moved camera breaks those fits. From the camera's new ground point every
 * one of them is within a few degrees of square (`openingView.test.ts` holds
 * that), which does not show. Move this only together with those fits.
 */
export const OPENING_FACING_GROUND: readonly [number, number] = [25, 25]

/**
 * Bearing from a WORLD ground point to `OPENING_FACING_GROUND`, as
 * `atan2(dx, dz)` — the +z-forward yaw convention (`stage/site.ts`): a model
 * that faces +z at yaw 0, turned by this, looks at the opening shot.
 */
export function bearingToOpeningCamera(x: number, z: number): number {
  return Math.atan2(OPENING_FACING_GROUND[0] - x, OPENING_FACING_GROUND[1] - z)
}
