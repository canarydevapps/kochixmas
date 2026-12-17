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
  CANOPIES,
  EQUIPMENT,
  FORT,
  PARK,
  PARK_CENTRE,
  PARK_RADIUS,
  TREE,
  UNDER_CANOPY_HEIGHT_LIMIT,
  canopyClearanceAt,
  distanceToCanopy,
  distanceToFort,
  groundEastEdgeAt,
  parkEastFenceAt,
  underCanopy,
  type CanopySpec,
  type EquipmentPiece,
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
