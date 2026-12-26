/**
 * THE SIGHT WEDGE: the carnival must not stand between the main approach and
 * the two big figures, Santa's sleigh display and the blue Pappanji.
 *
 * WHY. The zone sits on the lawn between the maidan and Tree Side, and the
 * Tree Side approach looks straight across it: from the lane head at
 * `SIGHT_EYE` (about 90 m in front of Santa) the lines to Santa and to the
 * Pappanji cut the zone corner to corner. A first layout put the carousel
 * right on them and hid most of the sleigh (screenshot in the coordinator's
 * check, 2026-12-26). So the plan is cut along that wedge:
 *
 *   - nothing TALL of the carnival stands in it, in plan: the carousel sits in
 *     the south-west piece, the bumper arena in the north-east piece, the arch,
 *     lamps and the bunting near the viewer stay out;
 *   - LOW things may cross it (the fence, the track and the mini train, the
 *     station's low roof), but only while they stay under the line of sight:
 *     from a standing eye at `SIGHT_EYE` to each figure's mid height, with
 *     `SIGHT_HEADROOM` to spare.
 *
 * World metres (+x east, +z south). No three.js; the tests and `site.ts` read it.
 */

import { EFFIGY_HEIGHT } from '../pappanji/burn'
import { ISLAND_CENTRE } from '../marine/composition'
import { SANTA_DISPLAY, SANTA_HEIGHT } from '../santa/site'

/** The approach spot the check was made from, and a standing eye's height there. */
export const SIGHT_EYE = { x: -7.9, z: -38.4, y: 1.7 } as const

export type SightTarget = { name: string; x: number; z: number; y: number }

/** What must stay in view: each figure's centre, at half its height. */
export const SIGHT_TARGETS: readonly SightTarget[] = [
  { name: 'Santa', x: SANTA_DISPLAY.x, z: SANTA_DISPLAY.z, y: SANTA_HEIGHT / 2 },
  { name: 'Pappanji', x: ISLAND_CENTRE[0], z: ISLAND_CENTRE[1], y: EFFIGY_HEIGHT / 2 },
]

/** The wedge is grown by this much each side, metres (a viewer does not stand on one spot). */
export const SIGHT_MARGIN = 2
/** How far under the line of sight a low thing in the wedge must stay, metres. */
export const SIGHT_HEADROOM = 0.25

function segmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz)))
  return Math.hypot(px - ax - t * dx, pz - az - t * dz)
}

function cross(ax: number, az: number, bx: number, bz: number, px: number, pz: number): number {
  return (bx - ax) * (pz - az) - (bz - az) * (px - ax)
}

/** Plan distance from a world point to the wedge (0 inside): the triangle eye, Santa, Pappanji. */
export function distanceToSightWedge(x: number, z: number): number {
  const e = SIGHT_EYE
  const [a, b] = SIGHT_TARGETS
  const c1 = cross(e.x, e.z, a.x, a.z, x, z)
  const c2 = cross(a.x, a.z, b.x, b.z, x, z)
  const c3 = cross(b.x, b.z, e.x, e.z, x, z)
  if ((c1 >= 0 && c2 >= 0 && c3 >= 0) || (c1 <= 0 && c2 <= 0 && c3 <= 0)) return 0
  return Math.min(
    segmentDistance(x, z, e.x, e.z, a.x, a.z),
    segmentDistance(x, z, a.x, a.z, b.x, b.z),
    segmentDistance(x, z, b.x, b.z, e.x, e.z),
  )
}

/** Is a world point inside the wedge grown by `margin`? */
export function inSightWedge(x: number, z: number, margin = SIGHT_MARGIN): boolean {
  return distanceToSightWedge(x, z) <= margin
}

/**
 * Height of the lowest line of sight over a world point, metres: from the eye
 * to each target's mid height, at this point's distance from the eye.
 */
export function sightlineHeight(x: number, z: number): number {
  const e = SIGHT_EYE
  const d = Math.hypot(x - e.x, z - e.z)
  let low = Infinity
  for (const t of SIGHT_TARGETS) {
    const D = Math.hypot(t.x - e.x, t.z - e.z)
    low = Math.min(low, e.y + ((t.y - e.y) * Math.min(d, D)) / D)
  }
  return low
}

/** May something `top` metres tall stand at this world point without blocking the view? */
export function clearOfSight(x: number, z: number, top: number, margin = SIGHT_MARGIN): boolean {
  return !inSightWedge(x, z, margin) || top <= sightlineHeight(x, z) - SIGHT_HEADROOM
}
