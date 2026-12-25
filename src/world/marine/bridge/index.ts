/**
 * Rainbow Hanging Bridge (Mazhavil Paalam), Marine Drive, Ernakulam — the
 * public surface.
 *
 *   import RainbowBridge, { DECK_WORLD_Y } from './world/marine/bridge'
 *
 *   <group position={[centreX, -SEA_WALL_DROP, centreZ]} rotation-y={Math.PI / 2}>
 *     <RainbowBridge night={daylight.nightFactor} />
 *   </group>
 *
 * Two leaning white concrete arches meeting at a crown ladder, a cable fan to
 * a wide red-paved deck, and at each end a 5.4 m wide stair of 37 steps
 * (0.175 m rise, 0.27 m going) with a landing halfway. The deck is FIXED
 * 6.475 m above the walkway, 8.875 m above the canal, so every trip boat
 * passes under it (`RAINBOW_BRIDGE_CLEARANCE`, 7.9 m to the fascia; there
 * is no lifting span). Every real figure and its source is in `REAL_BRIDGE`.
 *
 * LOCAL COORDINATES: origin at the bridge centre on the water surface, deck
 * along local +x, up +y. Mounted at the waterline the walkway is world y = 0.
 *
 * WALKING: `bridgeSurfaceY(dims, x, z)` is the one answer to "how high is the
 * floor here" — lens deck, exact stair treads, level forecourts — and
 * `railPolylines` / `archLegCapsules` / `KIOSK` are what a body cannot walk
 * through. Navigation builds its world-frame table from these.
 */

export { default, RainbowBridge } from './RainbowBridge'
export type { RainbowBridgeProps } from './RainbowBridge'

export {
  REAL_BRIDGE,
  REFERENCE_PAINT,
  ARCH_RISE_RATIO,
  SURVEY_SPAN,
  DEFAULT_SPAN,
  DEFAULT_ARCH_RISE,
  DEFAULT_DECK_HEIGHT,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SEED,
  DEFAULT_DECK_LENGTH,
  DEFAULT_CROWN_Y,
  ABUTMENT_OVERLAP,
  DECK_THICKNESS,
  FASCIA_DEPTH,
  RAILING_HEIGHT,
  ARCH_SHAPE,
  ARCH_WIDTH,
  ARCH_FOOT_Z,
  ARCH_CROWN_Z,
  DEFAULT_DECK_SURFACE_Y,
  DEFAULT_WALKABLE_WIDTH,
  WALKWAY_EDGE_CLEARANCE,
  DECK_MID_CLEAR_HALF_WIDTH,
  STAIR_RISERS,
  STAIR_RISER,
  STAIR_LANDING,
  STAIR_LANDING_AFTER,
  stairRiserU,
  stairWallTopAt,
  TALLEST_BOAT_AIR_DRAFT,
  BRIDGE_CLEARANCE_MARGIN,
  RAINBOW_BRIDGE_CLEARANCE,
  STAIR_TREAD,
  STAIR_RISE,
  STAIR_RUN,
  STAIR_CLEAR_WIDTH,
  STAIR_CLEAR_HALF_WIDTH,
  STAIR_OUTER_HALF_WIDTH,
  BANK_Y,
  DECK_WORLD_Y,
  APPROACH_LENGTH,
  APPROACH_RISE,
  APPROACH_GATE,
  APPROACH_GATE_ROUND,
  KIOSK,
  BRIDGEHEAD_FOOTPRINT,
  type WorldPlanRect,
  deckSurfaceY,
  walkableWidth,
  deckLength,
  deckClearHalfWidthAt,
  deckPlanRadius,
  deckRailZ,
  stairHeightAt,
  riserX,
  approachRise,
  approachFootX,
  walkLength,
  bridgeSurfaceY,
  railPolylines,
  archLegCapsules,
  archFootX,
  archHeightAt,
  archPoint,
  archCentreline,
  archLean,
  cableHub,
  cableAnchorXs,
  bridgeBoundingSphere,
  resolveDims,
  type BridgeDims,
  type LocalCapsule,
  DEFAULT_NAVIGATION_CLEARANCE,
  BOAT_OPENING,
  navigationClearance,
} from './bridgeGeometry'
