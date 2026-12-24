/**
 * Veli Ground play park — the public surface of this module.
 *
 *   import VeliPark, { PLAY_ZONES, activityAt } from './world/veli/park'
 *   <VeliPark night={daylight.nightFactor} phase={phase} />
 *
 * `night` is 0 by day and 1 at night; `phase` is 0..1 through the evening.
 * Nothing in here reads the clock — both come from the scene.
 *
 * The park renders in surveyed world coordinates, so mount it with no
 * transform. See VeliPark.tsx.
 */

export { default as VeliPark } from './VeliPark'
export { default } from './VeliPark'

/** The crowd contract. Another agent's simulation fills these. */
export {
  PARK_ENTRANCES,
  PARK_WALKWAYS,
  PLAY_ZONES,
  activityAt,
  isInsidePark,
  parkPopulation,
  zoneById,
  zonePopulation,
  zonesOfKind,
  type PlayZone,
  type PlayZoneKind,
} from './playZones'

/** Site geometry, for anything that needs to line up with the park. */
export {
  APPROACH_LAMPS,
  APPROACH_PATHS,
  BRIDGE_FOOT_WORLD,
  CANOPIES,
  ENTRANCES,
  EQUIPMENT,
  FORT,
  GATE,
  GATE_APPROACH,
  HEDGE,
  MAIN_ENTRANCE,
  PARK,
  PARK_CENTRE,
  PARK_CORNERS,
  PARK_EDGE_INWARD,
  PARK_LENGTH,
  PARK_RADIUS,
  PARK_SPINE,
  PARK_TURN,
  RAIN_TREE_AT,
  TREE,
  UNDER_CANOPY_HEIGHT_LIMIT,
  canopyClearanceAt,
  distanceToCanopy,
  distanceToFort,
  groundEastEdgeAt,
  hedgeRuns,
  layoutPoint,
  parkNorthEdgeAt,
  parkToWorld,
  placeHeading,
  placePoint,
  placeYaw,
  underCanopy,
  worldToPark,
  type CanopySpec,
  type Entrance,
  type EquipmentPiece,
  type HedgeRun,
} from './site'

/**
 * !! FOR THE CROWD AND NAVIGATION LAYERS — `distanceToFort(x, z)` is new and
 * you probably want it. The park used to contain nothing an agent could not
 * walk round by accident; it now has an 11 m by 10 m solid structure in the
 * north court with two tube slides sticking out of it. `isInsidePark` does NOT
 * know about it, and the PARK_WALKWAYS lanes have been rerouted round it, but
 * an agent steering freely across the lawn will walk straight through it.
 * Treat `distanceToFort(x, z) < 0.5` as impassable. `distanceToCanopy` is the
 * same idea for the six shade canopies, whose posts stand on a 0.74 * radius
 * ring — their roofs are overhead and fine to walk under.
 */

/**
 * !! THE PARK HAS MOVED ACROSS THE CANAL, to Land 2, close to the far foot of
 * the arch bridge. Its LAYOUT is untouched — same size, same pieces, same
 * spacing — and the move is one rigid transform published as `placePoint`,
 * `placeHeading` and `placeYaw`. Everything this module exports is ALREADY
 * PLACED, so any module that reads `PARK`, `PATHS`, `EQUIPMENT`, `ENTRANCES`
 * or `PLAY_ZONES` and converts with the scene's one Veli offset followed the
 * park over for free. Anything holding its own copy of a park coordinate did
 * not, and is now pointing at bare festival ground on Land 1.
 *
 * !! THE PARK IS ENCLOSED AGAIN — a 1.15 m clipped hedge (`HEDGE`,
 * `hedgeRuns`), solid, with a built main gate facing the bridge (`GATE`,
 * `MAIN_ENTRANCE`) carrying a "Park" signboard. This REVERSES the earlier
 * "accessible freely from everywhere", on the client's newer written request,
 * but only as far as that request goes: all nine of the old arrival points
 * survive as OPEN gaps in the hedge, so the park is still enterable from every
 * side. `hedgeRuns()` is the single source for where the hedge actually
 * stands; a navigation layer must make those runs solid and must not invent a
 * barrier anywhere else on the boundary.
 *
 * !! `APPROACH_PATHS` and `APPROACH_LAMPS` are OUTSIDE the park: the paved
 * walk and its street lamps from the bridge's Land 2 ramp foot to the gate.
 * They are not in `PATHS`/`LAMPS` on purpose — see the comments on each.
 */

/**
 * THE L OUTLINE — the contract the park's shape, ground and gates come from.
 * Re-exported here so a reader can import the shape from `veli/park` without
 * knowing whether it lives in the site plan or beside it.
 */
export {
  ARM_DEPTH,
  ARM_LANE,
  BRIDGE_FOOT_TREE_SIDE,
  CANAL_ARM_EAST,
  CANAL_ARM_WEST,
  CANAL_EDGE_Z,
  MIN_ARM_DEPTH,
  PAPPANJI_X,
  PARK_BOUNDS,
  PARK_GATES,
  PARK_GROUND_Y,
  PARK_OUTLINE,
  PARK_OUTLINE_WORLD,
  TREE_KEEPOUT_RADIUS,
  TREE_LIGHT_CLEARANCE,
  TREE_LIGHT_REACH,
  WALKWAY_ARM_SOUTH,
  canalArmReport,
  distanceToOutline,
  distanceToTrunk,
  isInsideOutline,
  parkArea,
  parkEastEdgeAt,
  treeKeepOutXAt,
  treeKeepOutZAt,
  walkwayArmReport,
} from './outline'
export type { ArmReport, Gate } from './outline'
export { GATE_WIDTH } from './site'
