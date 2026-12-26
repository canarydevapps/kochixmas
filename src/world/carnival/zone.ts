/**
 * THE CARNIVAL ZONE: where the fun-fair stands, as one rectangle, and the
 * corridor round it that must stay free. Read this file (not the renderer) to
 * route anything around the fair: the parade does.
 *
 * WHERE, AND WHY THERE. The owner asked for the rides "in Land 1", on the big
 * open field between the ice-blue rain tree, the canal and the stall row.
 * The bare-earth `MAIDAN` itself (veli/maidan/site.ts, x 1..25) is cut into
 * strips by its three walking lanes, the Flash Tower and the food frontage:
 * no piece of it is wider than about 12 m, and a fair with a 20 x 14 m
 * bumper arena, a 13 m carousel and a train loop needs ~33 x 43 m plus a free
 * 6 m corridor round it. The one clear ground of that size on the field is the
 * lawn immediately WEST of the maidan's apron, where the three lanes begin:
 *
 *   east   x -10: 5 m short of where the lanes start (x -4.9), so the lanes'
 *          bare ends and their clear half-width stay outside the fence.
 *   west   x -43: 6.5 m clear of the reserved Columbus plot (x <= -49.5) and
 *          12 m clear of the rain tree's lit crown.
 *   north  z -99: 7 m clear of the Santa & sleigh display's solids.
 *   south  z -56: the fence stays outside Club effigy 7's 10.5 m disc at
 *          (-43.5, -43) and Club effigy 8's at (-6, -40).
 *
 * The entrance arch is on the EAST side, facing the maidan and the lanes'
 * west ends, which is where people come from.
 *
 * World metres, +x east, +z south. No three.js, no React.
 */

export type Vec2 = readonly [number, number]

/** The fenced fun-fair, world metres. Everything of the carnival stands inside it. */
export const CARNIVAL_ZONE = {
  x0: -43,
  x1: -10,
  z0: -99,
  z1: -56,
} as const

/** Centre of the zone: the origin of the carnival's local frame (site.ts). */
export const CARNIVAL_CENTRE: Vec2 = [(CARNIVAL_ZONE.x0 + CARNIVAL_ZONE.x1) / 2, (CARNIVAL_ZONE.z0 + CARNIVAL_ZONE.z1) / 2]

/** Half extents of the zone. */
export const CARNIVAL_HALF: Vec2 = [(CARNIVAL_ZONE.x1 - CARNIVAL_ZONE.x0) / 2, (CARNIVAL_ZONE.z1 - CARNIVAL_ZONE.z0) / 2]

/** The zone as a polygon, clockwise from the north-west corner (for anyone routing round it). */
export const CARNIVAL_ZONE_POLYGON: readonly Vec2[] = [
  [CARNIVAL_ZONE.x0, CARNIVAL_ZONE.z0],
  [CARNIVAL_ZONE.x1, CARNIVAL_ZONE.z0],
  [CARNIVAL_ZONE.x1, CARNIVAL_ZONE.z1],
  [CARNIVAL_ZONE.x0, CARNIVAL_ZONE.z1],
]

/**
 * Width of the free corridor kept all round the zone, metres: nothing of the
 * carnival stands in it, and the zone was placed so nothing else does either.
 * A parade can walk round the fair in it.
 */
export const CARNIVAL_CORRIDOR = 6

/** The zone grown by the corridor: the parade's route must stay outside `CARNIVAL_ZONE` and may use this ring. */
export const CARNIVAL_CORRIDOR_BOUNDS = {
  x0: CARNIVAL_ZONE.x0 - CARNIVAL_CORRIDOR,
  x1: CARNIVAL_ZONE.x1 + CARNIVAL_CORRIDOR,
  z0: CARNIVAL_ZONE.z0 - CARNIVAL_CORRIDOR,
  z1: CARNIVAL_ZONE.z1 + CARNIVAL_CORRIDOR,
} as const

/** The entrance arch's gap in the east fence, world: its middle and its half width. */
export const CARNIVAL_GATE = { x: CARNIVAL_ZONE.x1, z: CARNIVAL_CENTRE[1], halfWidth: 3.2 } as const

/** Is (x, z) inside the zone, grown by `pad` metres (negative shrinks)? */
export function inCarnivalZone(x: number, z: number, pad = 0): boolean {
  return x >= CARNIVAL_ZONE.x0 - pad && x <= CARNIVAL_ZONE.x1 + pad && z >= CARNIVAL_ZONE.z0 - pad && z <= CARNIVAL_ZONE.z1 + pad
}

/** Metres from (x, z) to the zone's rectangle (0 inside). */
export function distanceToCarnivalZone(x: number, z: number): number {
  const dx = Math.max(CARNIVAL_ZONE.x0 - x, 0, x - CARNIVAL_ZONE.x1)
  const dz = Math.max(CARNIVAL_ZONE.z0 - z, 0, z - CARNIVAL_ZONE.z1)
  return Math.hypot(dx, dz)
}

export const CARNIVAL_LABEL = 'Carnival rides'
