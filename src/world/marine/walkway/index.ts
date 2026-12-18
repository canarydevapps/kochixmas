/**
 * Marine Drive Walkway -- the public surface of this module.
 *
 *   import Walkway, { walkwayCorridor } from './world/marine/walkway'
 *   import { WALKWAY_PATH } from './world/marine/survey'
 *
 *   <Walkway night={daylight.nightFactor} path={WALKWAY_PATH} waterSide="right" />
 *
 * Mount it with NO transform: the path is already in world metres. `night` is
 * 0 by day and 1 at night and comes from the scene -- nothing in here reads a
 * clock, and nothing in here adds a three.js light.
 *
 * `walkwayCorridor(path)` is the crowd contract: the centreline plus the clear
 * half width, and the same corridor as straight runs ready for the navigation
 * layer's walkable raster. No furniture is ever placed inside it.
 */

export { default, default as Walkway, walkwayBenches, walkwayCorridor } from './Walkway'
export type { WalkwayProps } from './Walkway'

export type { WalkwayCorridor } from './furniture'
export { walkwayGlow } from './furniture'

/**
 * The ribbon maths, for anything that needs to line up with this surface --
 * the Rainbow Bridge deck butting onto it at the north-west end, most of all.
 *
 * For that join: `buildRibbon(WALKWAY_PATH, 12).left[0]` and `.right[0]` are
 * the two corners of the walkway's start cap. It is square to the path and
 * exactly `width` across, and the surveyed bridge deck leaves that point
 * collinear with the walkway's first segment (measured: dot = -1.00000), so
 * the two surfaces butt without a mitre. The deck only has to match those two
 * corners and y = 0.
 */
export {
  DECK_THICKNESS,
  SEA_WALL_DROP,
  buildOffsetLine,
  buildRibbon,
  miterOffset,
  ribbonPoint,
  sampleOffsetLine,
  samplePoint,
  sampleRibbon,
} from './paving'
export type { OffsetLine, Ribbon, RibbonSample, Station, Vec2, WaterSide } from './paving'
