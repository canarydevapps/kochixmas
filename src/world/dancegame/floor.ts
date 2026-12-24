/**
 * The Veli DJ dance floor in WORLD metres. `veli/dj/danceZone` publishes it in
 * the Veli survey frame; `veli/frame` is the one offset between the two.
 */
import { DANCE_ZONE_CENTRE, DANCE_ZONE_POLYGON, isOnDanceFloor } from '../veli/dj/danceZone'
import { VELI_TO_WORLD } from '../veli/frame'

export const FLOOR_X = DANCE_ZONE_CENTRE[0] + VELI_TO_WORLD[0]
export const FLOOR_Z = DANCE_ZONE_CENTRE[1] + VELI_TO_WORLD[1]
/** Centre to the furthest corner: the press-E spot's radius. */
export const FLOOR_RADIUS = Math.max(
  ...DANCE_ZONE_POLYGON.map(([x, z]) => Math.hypot(x - DANCE_ZONE_CENTRE[0], z - DANCE_ZONE_CENTRE[1])),
)

/** World-frame point on the dance floor? */
export function onDanceFloorWorld(x: number, z: number): boolean {
  return isOnDanceFloor(x - VELI_TO_WORLD[0], z - VELI_TO_WORLD[1])
}
