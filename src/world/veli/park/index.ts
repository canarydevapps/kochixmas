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
  EQUIPMENT,
  PARK,
  PARK_CENTRE,
  PARK_RADIUS,
  TREE,
  UNDER_CANOPY_HEIGHT_LIMIT,
  canopyClearanceAt,
  groundEastEdgeAt,
  parkEastFenceAt,
  underCanopy,
  type EquipmentPiece,
} from './site'
