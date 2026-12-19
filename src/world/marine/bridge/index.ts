/**
 * Rainbow Bridge, Marine Drive, Ernakulam — the public surface.
 *
 * A CROSSED-ARCH (leaning-arch) CABLE-STAYED FOOTBRIDGE, not a truss arch: two
 * tubular steel arches spring from the same abutments at each end, lean inward
 * over the deck, cross each other below their apexes and splay their tips out
 * past the crossing, with a fan of fine stays down to the deck edges. Every
 * proportion is a ratio of the span taken from the Agent 0 reference sheet —
 * see `REFERENCE_RATIOS` — and the span itself is the canal's own width.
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
 * WHAT IT OCCUPIES: `walkLength` = 55.2 m along the deck axis, not the 31.2 m
 * of deck plate — the approach aprons run 12 m past each end and are part of
 * this module. Anything that needs clear ground at a bridge end has to clear
 * `approachFootX`, not the deck.
 *
 * The dimensions come from the reference sheet's ratios against the canal's
 * own width, and are exported here so they can be reconciled against both the
 * sheet and the survey (`SURVEY_SPAN`) rather than guessed at.
 */

export { default, RainbowBridge } from './RainbowBridge'
export type { RainbowBridgeProps } from './RainbowBridge'

/**
 * The reference sheet itself: the ratios every dimension is derived from, the
 * paint, and the two figures that are NOT CONFIRMED and need a person
 * (`STAYS_PER_ARCH_FACE`, and the camber in `DECK_CAMBER_RISE`, which is
 * measured and deliberately not applied).
 */
export {
  REFERENCE_RATIOS,
  REFERENCE_PAINT,
  ARCH_LEAN_DEGREES,
  ARCH_LEAN,
  STAYS_PER_ARCH_FACE,
  DECK_CAMBER_RISE,
  CROSSING_FRACTION_OF_RISE,
  SURVEY_SPAN,
} from './bridgeGeometry'

/** The resolved dimensions, for reconciling against the sheet and the survey. */
export {
  DEFAULT_SPAN,
  DEFAULT_ARCH_RISE,
  DEFAULT_DECK_HEIGHT,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SEED,
  DEFAULT_DECK_LENGTH,
  DEFAULT_CROWN_Y,
  ABUTMENT_OVERLAP,
  DECK_THICKNESS,
  RAILING_HEIGHT,
  ARCH_SHAPE,
  ARCH_TUBE_RADIUS,
  STAY_ANCHOR_DROP_RATIO,
  MIN_STAY_LENGTH_RATIO,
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
  archSpringingZ,
} from './bridgeGeometry'

/**
 * THE APPROACHES, and with them the bridge's third dimension.
 *
 * `bridgeSurfaceY(dims, x)` is the one answer to "how high is the paving at
 * local x": the deck top over the plate, then falling at the approach grade to
 * the bank, then `null` past the feet. Deck geometry, apron geometry, parapets,
 * rail bulbs and the navigation corridor are all laid against it, so anything
 * standing on this bridge — a bench, a sign, a person — should ask it rather
 * than add up constants.
 *
 * `DECK_WORLD_Y` is the same surface in WORLD metres given the mount this
 * header asks for, which is the number navigation wants. It is ZERO: the deck
 * is flush with the promenade, because `DEFAULT_DECK_HEIGHT` is pinned to the
 * walkway's sea-wall drop precisely so that it is. `APPROACH_RISE` is the
 * difference between the two and is therefore zero as well, which is why the
 * approaches are level aprons; see the note on it. Anything reading
 * `DEFAULT_DECK_HEIGHT` as a height above the GROUND is reading a height above
 * the WATER and will be 2.4 m out.
 *
 * Geometry the furniture module can measure against: the apron is
 * `DEFAULT_DECK_WIDTH` wide between kerbs over its whole length, flanked at the
 * mouth by two `APPROACH_MOUTH_WING`-wide wings, and railed from the deck end
 * out to `railRunHalfLength`. Nothing of this module's stands on the walking
 * surface anywhere.
 *
 * THE PARAPET IS GATED, and that gate is a contract, not a decoration.
 * `APPROACH_GATE` gives the opening as metres past the deck end — the one
 * measurement that means the same thing in this module's local x and in
 * navigation's world z — and `approachParapetRuns` is the list this module
 * lays its own rail from. `marine/overlook`'s `railRuns` cuts the SOLID
 * railing from the same two numbers, handed to it on `BRIDGE_NAV.gate`. Change
 * the gate here and both move; invent a second copy anywhere and a visitor
 * walks through a handrail.
 */
export {
  BANK_Y,
  DECK_WORLD_Y,
  APPROACH_LENGTH,
  APPROACH_RISE,
  APPROACH_THICKNESS,
  APPROACH_MOUTH_LENGTH,
  APPROACH_MOUTH_WING,
  APPROACH_RAIL_SETBACK,
  APPROACH_GATE,
  APPROACH_POST_COUNT,
  APPROACH_POST_STEP,
  approachParapetRuns,
  approachRise,
  approachFootX,
  walkLength,
  railRunHalfLength,
  railCentreZ,
  bridgeSurfaceY,
} from './bridgeGeometry'

/**
 * Headroom under the bridge, for whoever drives the boats. Measured water
 * surface to the lowest lighting strip over the channel, which is lower than
 * the deck soffit — size the craft against this, not against the deck height.
 */
export { DEFAULT_NAVIGATION_CLEARANCE, navigationClearance } from './bridgeGeometry'

/**
 * THE ARCHES, for anything that has to hang from them, line up with them or
 * LIGHT them.
 *
 * `archCentreline` is the one the night lighting wants: the real centreline of
 * one leaning arch, sampled evenly along the curve, because §5 of the sheet
 * says the tubes themselves glow as continuous lines. `archLandmarks` gives the
 * two crossing points and the two splayed tips — the four places that decide
 * the silhouette. Neither should be re-derived from a rise and an offset.
 */
export {
  archHeightAt,
  archSlopeAt,
  archPoint,
  archCrossingY,
  archCrossingStations,
  archTipZ,
  archCentreline,
  archLandmarks,
  ribRadiusAt,
  ribStations,
  ribCurveStations,
  arcLengthStations,
  stayStations,
  stayRadiusAt,
  bridgeBoundingSphere,
  type BridgeDims,
  resolveDims,
} from './bridgeGeometry'
