/**
 * The star hunt's rules as plain functions: what is in reach, which star is
 * nearest, and which rough way the hint compass points. No DOM, no three, no
 * allocation -- the 3D layer calls these every frame.
 */

import { PICKUP_RADIUS, STAR_SPOTS } from './spots'

/**
 * The first unfound star within `radius` of (x, z), as a spot index, or -1.
 * `found[i]` is 1 for a star already found.
 */
export function starInReach(
  x: number,
  z: number,
  found: ArrayLike<number>,
  radius = PICKUP_RADIUS,
): number {
  const r2 = radius * radius
  for (let i = 0; i < STAR_SPOTS.length; i++) {
    if (found[i]) continue
    const dx = STAR_SPOTS[i].x - x
    const dz = STAR_SPOTS[i].z - z
    if (dx * dx + dz * dz <= r2) return i
  }
  return -1
}

/** The nearest unfound star to (x, z), as a spot index, or -1 when all are found. */
export function nearestUnfound(x: number, z: number, found: ArrayLike<number>): number {
  let best = -1
  let bestD2 = Infinity
  for (let i = 0; i < STAR_SPOTS.length; i++) {
    if (found[i]) continue
    const dx = STAR_SPOTS[i].x - x
    const dz = STAR_SPOTS[i].z - z
    const d2 = dx * dx + dz * dz
    if (d2 < bestD2) {
      bestD2 = d2
      best = i
    }
  }
  return best
}

const EIGHTH = Math.PI / 4

/**
 * Which way to point the hint arrow, ROUGHLY: the angle from the view's
 * forward direction to the target, clockwise-positive as seen on screen
 * (right is +), snapped to the nearest eighth of a turn so it says "ahead and
 * to the left", never "exactly there".
 *
 * (fx, fz) is the camera's forward in the ground plane, (dx, dz) the offset to
 * the target; neither needs to be unit length. +x east, +z south.
 */
export function roughBearing(fx: number, fz: number, dx: number, dz: number): number {
  // Looking north (0, -1), east (1, 0) is to the right: the cross term is +1.
  const cross = fx * dz - fz * dx
  const dot = fx * dx + fz * dz
  const angle = Math.atan2(cross, dot)
  const snapped = Math.round(angle / EIGHTH) * EIGHTH
  // -180 and +180 are the same arrow; keep one of them.
  return snapped <= -Math.PI ? Math.PI : snapped
}

export type DistanceWord = 'very close' | 'close' | 'a short walk' | 'far'

/** A rough word for how far, never a number. */
export function distanceWord(metres: number): DistanceWord {
  if (metres < 12) return 'very close'
  if (metres < 35) return 'close'
  if (metres < 90) return 'a short walk'
  return 'far'
}
