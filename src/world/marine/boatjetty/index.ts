/**
 * THE BRIDGE-FOOT BOAT JETTY — the client's "CHANGE 3", and the SECOND jetty
 * on this water.
 *
 * ```tsx
 * // Inside the Canvas, as a flat sibling of Backwaters / Walkway / Boats /
 * // JettyPier / RainbowBridge. No transform: every coordinate is already
 * // world metres.
 * import BoatJetty from './marine/boatjetty'
 * <BoatJetty night={night} />
 * ```
 *
 * ---------------------------------------------------------------------------
 * IT IS NOT THE PIER. `marine/jetty` is the 46 m pontoon pier at the far end
 * of the promenade, which the client listed under do-not-touch; this is a small
 * landing at the bridge foot with a gate, a ticket hut, a ramp, a 3 x 15 m
 * platform and three launches on their lines. The only thing the two share is
 * `jetty/jettyGeometry`, a box-and-tube kit with no site knowledge in it.
 *
 * ---------------------------------------------------------------------------
 * IT IS WALKABLE, which is the point of it, and so is one of the boats.
 * `navigation/festivalSolids` reads `boatJettySite` for the footprint and
 * `playerNav.groundAt` consults `boatJettyHeightAt` BEFORE it tests for water —
 * without that line the whole structure is "over the backwaters" and the player
 * bounces off a landing they can see. The route the client asked to be walkable
 *
 *     promenade -> gate -> court -> ramp -> platform -> brow -> boat deck
 *
 * measures 0.00 m at every seam except the two that are meant to fall: the ramp
 * (1 : 5.26) and the brow (0.12 m, under the 0.18 m step limit). It is walked
 * end to end through the real solver in `tests/unit/boatJetty.test.ts`.
 *
 * ---------------------------------------------------------------------------
 * MEASURED ANSWERS TO THE CLIENT'S OWN CHECKS, all of them functions in
 * `boatJettySite.ts` rather than sentences here:
 *
 *   boatJettyChannelGap(CHANNEL)      how far the structure and the moored
 *                                     hulls stay out of the canal
 *   boatJettyChannelClearance()       headroom under the bridge against the
 *                                     tallest hull moored here
 *   boatJettyBankClearance(...)       water left between the platform's
 *                                     landward edge and the bank
 *
 * ---------------------------------------------------------------------------
 * FOR THE FLEET: nothing is registered, deliberately, and `fleetBerths.ts` is
 * where that argument lives. `BERTH_FACES` publishes all three quay faces in
 * the same shape `jetty/jettySite` uses, so the day a mooring is freed the
 * adapter is one flag away from working.
 *
 * ---------------------------------------------------------------------------
 * COST, measured by `boatJettyBudget()` rather than counted by hand: 7 draw
 * calls, 6 140 triangles (4 480 structure, 468 glow, 1 192 across the three
 * hulls), 30 bulbs on one Points system, 20 piles, 18 railing runs. No three.js
 * lights, the same rule the other marine modules keep; the only per-frame work
 * is three sine evaluations for the hulls' heave and roll, and nothing
 * allocates after the first build.
 *
 * NO FRAME RATE IS CLAIMED. No phone has ever run this project, and a triangle
 * count is not a frame rate; what is measured is the budget above.
 *
 * ---------------------------------------------------------------------------
 * AUDIO IS NOT MOUNTED HERE. `src/audio` belongs to another module and this one
 * emits nothing; the proximity spec the client asked for — water lapping and
 * rope creak within 15 m, an idling engine within 25 m, an occasional horn — is
 * written up for that owner rather than half-implemented here.
 */

export { default, default as BoatJetty, type BoatJettyProps } from './BoatJetty'

export {
  SIGN_BOARDS,
  SIGN_LINES,
  boatJettyBudget,
  boatJettyLampPoints,
  boatJettyParts,
  ferryParts,
  ferryPlacement,
  mooredPairParts,
} from './build'

export { boatJettyFleetBerths, toFleetBerth } from './fleetBerths'

export { LAUNCH_PAINT, launchBulbs, mooredLaunchParts, soleY } from './mooredBoat'

export {
  BERTH_FACES,
  BOARDING_STEP,
  BOAT_JETTY_AXIS,
  BOAT_JETTY_BENCHES,
  BOAT_JETTY_BOLLARDS,
  BOAT_JETTY_FENDERS,
  BOAT_JETTY_GATE,
  BOAT_JETTY_LAMPS,
  BOAT_JETTY_LIFE_RINGS,
  BOAT_JETTY_PILES,
  BOAT_JETTY_RAILS,
  BOAT_JETTY_YAW,
  BOAT_JETTY_ZONES,
  BRIDGE_FOOT_Z,
  BROW,
  COAMING,
  COURT_LENGTH,
  COURT_REACH,
  COURT_Y,
  FENDER,
  FERRY,
  FERRY_CLASS,
  FERRY_DECK,
  FERRY_DECK_Y,
  FERRY_RAILS,
  GATEWAY,
  KERB_CLOSURE,
  MAX_STEP,
  MOORED_CLASS,
  MOORED_HEAVE,
  MOORED_ROLL,
  MOORINGS,
  PLATFORM_B0,
  PLATFORM_B1,
  PLATFORM_FREEBOARD,
  PLATFORM_LENGTH,
  PLATFORM_WIDTH,
  PLATFORM_Y,
  QUEUE_RAIL,
  RAIL_HEIGHT,
  RAIL_RADIUS,
  RAMP_B0,
  RAMP_B1,
  RAMP_GRADIENT,
  RAMP_RUN,
  RAMP_WIDTH,
  TICKET_HUT,
  WALKWAY_WIDTH,
  WATER_Y,
  boatJettyBankClearance,
  boatJettyChannelClearance,
  boatJettyChannelGap,
  boatJettyHeightAt,
  fromBoatJettyFrame,
  inBoatJettyFootprint,
  mooringById,
  toBoatJettyFrame,
  type BerthFace,
  type BoatJettyZone,
  type Mooring,
} from './boatJettySite'
