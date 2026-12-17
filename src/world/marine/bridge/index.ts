/**
 * Rainbow Hanging Bridge, Marine Drive, Ernakulam — the public surface.
 *
 *   import RainbowBridge, { DEFAULT_SPAN, DEFAULT_DECK_SURFACE_Y } from
 *     './world/marine/bridge'
 *
 *   <group position={[centreX, -SEA_WALL_DROP, centreZ]} rotation-y={yaw}>
 *     <RainbowBridge night={daylight.nightFactor} />
 *   </group>
 *
 * LOCAL COORDINATES: the origin is the centre of the bridge on the water
 * surface, the deck runs along local +x and the arch rises in +y. Mount the
 * group at the WATERLINE — not at ground level — and the walking surface comes
 * out at world y = 0, flush with the walkway's deck. `night` is 0 by day and 1
 * at night; nothing in here reads a clock.
 *
 * The dimensions come from the survey (`../survey`, RAINBOW_BRIDGE) and are
 * exported here so they can be reconciled against it rather than guessed at.
 */

export { default, RainbowBridge } from './RainbowBridge'
export type { RainbowBridgeProps } from './RainbowBridge'

/** The real dimensions, for reconciling against the survey. */
export {
  DEFAULT_SPAN,
  DEFAULT_ARCH_RISE,
  DEFAULT_DECK_HEIGHT,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SEED,
  DEFAULT_DECK_LENGTH,
  DEFAULT_CROWN_Y,
  DEFAULT_ARCH_OFFSET_Z,
  ABUTMENT_OVERLAP,
  DECK_THICKNESS,
  RAILING_HEIGHT,
  ARCH_SHAPE,
  ARCH_OFFSET_MARGIN,
  HANGER_SPACING,
  RIB_RADIUS_CROWN,
  RIB_RADIUS_SPRINGING,
} from './bridgeGeometry'

/**
 * The pedestrian contract, for whoever walks people across.
 *
 * `DEFAULT_DECK_SURFACE_Y` is the local y of the TOP of the walking surface —
 * the plane feet stand on. `DEFAULT_WALKABLE_WIDTH` is the clear width between
 * the handrails, centred on local z = 0. The surface is flat and level end to
 * end: there is no camber, and nothing of this module's stands on it.
 */
export {
  DEFAULT_DECK_SURFACE_Y,
  DEFAULT_WALKABLE_WIDTH,
  WALKWAY_EDGE_CLEARANCE,
  deckSurfaceY,
  walkableWidth,
  deckLength,
  archOffsetZ,
} from './bridgeGeometry'

/**
 * Headroom under the bridge, for whoever drives the boats. Measured water
 * surface to the lowest lighting strip over the channel, which is lower than
 * the deck soffit — size the craft against this, not against the deck height.
 */
export { DEFAULT_NAVIGATION_CLEARANCE, navigationClearance } from './bridgeGeometry'

/** The arch itself, if anything needs to hang from it or line up with it. */
export {
  archHeightAt,
  archPoint,
  ribRadiusAt,
  ribStations,
  hangerStations,
  hangerRadiusAt,
  bridgeBoundingSphere,
  type BridgeDims,
  resolveDims,
} from './bridgeGeometry'
