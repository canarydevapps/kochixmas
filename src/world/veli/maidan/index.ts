/**
 * The open festival ground east of the rain tree — the public surface.
 *
 *   import { MAIDAN, isOnMaidan, maidanLanes } from './world/veli/maidan'
 *
 * THERE IS NO COMPONENT HERE, and that is the shape of the change rather than
 * an omission. The children's park moved to Land 2 and what was asked for in
 * its place is open ground: "flat grass or packed earth matching the ground
 * around the tree". That ground is already drawn — it is Veli Ground's own
 * surveyed `recreation_ground` fill in `city/Terrain`, shaded by
 * `detail/groundField` — so the festival ground is made by three existing
 * modules reading this site plan, not by a fourth module drawing anything:
 *
 *   detail/groundField    wears the apron down to packed earth and cuts the
 *                         three walking lanes across it as bare ground.
 *   shops/stallLayout     stands the food and ice-cream frontage along the
 *                         park's inner edge, in the 'maidan' ring.
 *   navigation/veliSite   publishes the lanes as footways and the frontage as
 *                         the only barriers on the ground.
 *
 * Net cost: zero draw calls and zero triangles beyond the thirteen pitches.
 *
 * See `site.ts` for the frame, the extent and the tripwire that fires if the
 * park's published footprint ever stops describing this ground.
 */

export {
  FAR_LANE,
  FAR_LANE_PROMENADE_Z,
  FRONTAGE_SETBACK,
  FRONTAGE_YAW,
  LANE_CLEAR_HALF,
  LANE_CORE_HALF,
  LANE_OVERRUN,
  LANE_WEAR,
  MAIDAN,
  MAIDAN_WEAR,
  MAIDAN_WEAR_FEATHER,
  PARK_CLEARANCE,
  frontageLineAt,
  isOnMaidan,
  maidanApron,
  maidanFollowsTheTree,
  maidanLanes,
  maidanStallRuns,
  parkWestEdgeAt,
  type MaidanStallRun,
  type MaidanTrade,
  type Vec2,
} from './site'
