/**
 * THE SOIL ISLAND IN THE CANAL — the module's front door.
 *
 * The big Pappanji stands on a natural mud bank in the middle of the canal.
 * This module owns the bank: where it is, how high the ground is on it, where
 * its waterline runs, and what the boats have left to pass through. It does
 * NOT own the effigy (`world/pappanji`) or the lights and the fire
 * (the lighting module), both of which build against the numbers below.
 *
 * ```tsx
 * // In the Scene, in world coordinates, with no transform:
 * <Island night={daylight.nightFactor} />
 * ```
 *
 * ```ts
 * // Standing something on the bank -- an effigy, a floodlight, a rope stake:
 * import { islandHeightAt } from './marine/island'
 * const y = islandHeightAt(x, z)   // null in open water, never a guess
 * if (y === null) throw new Error('that point is in the canal')
 * ```
 *
 * THE FOUR NUMBERS the other modules asked for:
 *
 *   ISLAND_CENTRE      (-16, -158) — canal centreline, 6 m east of the tree
 *   EFFIGY_GROUND_Y    -1.127 — world y of the soil at the crown
 *   ISLAND_EXTENT      13.00 m across the canal, 15.25 m along it
 *   ISLAND_BUILD_RADIUS 4.00 m — the disc a structure may stand on
 *
 * Do not retype any of them. Import them.
 */

export { default as Island, type IslandProps } from './Island'

export {
  SOIL_COLORS,
  buildIslandScatter,
  buildIslandShoreline,
  buildIslandSoil,
  islandGeometryReport,
} from './build'

export {
  BRIDGE_BEARING_FROM_ISLAND,
  CHANNEL_CENTRE_Z,
  CHANNEL_HALF_WIDTH,
  CHANNEL_LANE_CLEARANCE,
  CHANNEL_LANE_HALF_WIDTH,
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
  CHANNEL_WIDTH,
  ISLAND_ACROSS,
  ISLAND_CENTRE,
  ISLAND_REACH_ACROSS,
  WIDEST_CHANNEL_BEAM,
  CLEAR_OF_BRIDGE,
  EFFIGY_GROUND_Y,
  EFFIGY_STANCE,
  FLOODLIGHT_SITES,
  ISLAND_CROWN_Y,
  ISLAND_EXTENT,
  ISLAND_OUTLINE,
  ISLAND_PLAN,
  ISLAND_RADII,
  ISLAND_RADIUS_RANGE,
  ISLAND_REPORT,
  ISLAND_BUILD_RADIUS,
  LAMP_RING,
  MOUND_RISE,
  RELIEF_AMPLITUDE,
  SHORE_MARGIN,
  SKIRT_DROP,
  SKIRT_RUN,
  WATER_Y,
  distanceToIslandShore,
  islandHeightAt,
  islandRadiusAt,
  onIsland,
  type Vec2,
} from './islandSite'

export {
  OUTLINE_BEARINGS,
  OUTLINE_LOBES,
  UNIT_AMPLITUDE_SUM,
  UNIT_EXTENT,
  UNIT_OUTLINE,
  UNIT_RADII,
  UNIT_RADIUS_RANGE,
  UNIT_REACH_ACROSS,
  outlineBearing,
  unitRadiusAt,
} from './outline'
