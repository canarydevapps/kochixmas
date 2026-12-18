/**
 * THE BOAT JETTY — the pier, the pass, and the contract boats berth against.
 *
 * ```tsx
 * // Inside the Canvas, as a flat sibling of Backwaters/Walkway/Boats. No
 * // transform: every coordinate is already world metres.
 * import JettyPier from './marine/jetty'
 * <JettyPier night={night} />
 *
 * // In the DOM overlay, beside <SocialOverlay/>.
 * import { BoatPassPrompt } from './world/marine/jetty'
 * <BoatPassPrompt inWorld={inWorld} />
 * ```
 *
 * ---------------------------------------------------------------------------
 * IT IS WALKABLE, which is the point of it. `navigation/festivalSolids` reads
 * `jettySite` for the footprint and `playerNav.groundAt` consults
 * `jettyHeightAt` before it tests for water — without that second line the
 * deck is "over the backwaters" and the player bounces off a pier they can
 * see. The two modules share ONE source for the geometry, so what you walk on
 * and what you see cannot drift.
 *
 * The deck is at y = 0, flush with the promenade, and the shore join measures
 * a 0.00 m step. The reasoning is in `jettySite.ts` and it is worth reading
 * before changing either number.
 *
 * ---------------------------------------------------------------------------
 * FOR THE BOAT FLEET: import `BERTHS` and nothing else from here.
 *
 * The pier publishes them itself: `JettyPier` calls `publishBerths('jetty', …)`
 * from an effect on mount, exactly as `boats/berth.ts` asks, so the fleet only
 * has to read `allBerths()`. `fleetBerths.ts` is the adapter and explains why
 * the two modules describe different things.
 *
 *   pontoon-south   28.0 m   edge y -1.55 (0.85 m over water)   boarding, ≤8 m beam
 *   pontoon-north   13.6 m   edge y -1.55 (0.85 m over water)   boarding, ≤3 m beam
 *   head-north      18.0 m   edge y  0.00 (2.40 m over water)   MOORING ONLY, unpublished
 *
 * The pontoon is 28 m because the cruise vessel is 26 m and `berthRefusal`
 * measures her against the face. Only the pontoon berths are published: at
 * `head-north` the fleet's own `stepRefusal` would refuse every craft, which is
 * correct, so it is left for whatever wants a yacht lying alongside for show.
 *
 * NOTE FOR THE FLEET, and it needs answering: no lane centreline in
 * `composition.BOAT_LANES` passes within 202 m of either boarding berth, and
 * `ACCEPTABLE_SET` is 9 m — so as composed, NO LANE CALLS HERE and your module
 * will say so. A spur off a lane is yours to draw and `berth.entry` is where it
 * should end; alternatively the composition moves a lane in. Either way there
 * is nothing to resolve first: the pier's structure is 173 m clear of every
 * lane corridor, so no spur can foul it.
 *
 * ---------------------------------------------------------------------------
 * COST, measured by `jettyPierBudget()` rather than counted by hand: 3 draw
 * calls, 7 408 triangles, 34 lamps, and no per-frame work at all. One merged
 * static mesh for the structure, one for the surfaces a bulb falls on, one
 * Points system for the bulbs. No three.js lights, the same rule the other
 * marine modules keep.
 *
 * The PEOPLE on it are the crowd's, not this module's: `crowd/sites.ts` reads
 * `JETTY_NAV` and `inJettyFootprint` from here and puts live agents on the
 * deck. Baking figures into the mesh as well would be two populations standing
 * inside each other.
 */

export { default, default as JettyPier, jettyPierBudget, type JettyPierProps } from './JettyPier'

export { default as BoatPassPrompt, type BoatPassPromptProps } from './ui/BoatPassPrompt'

export { jettyFleetBerths } from './fleetBerths'

export {
  BOAT_CLASSES,
  boatPassState,
  distanceToKiosk,
  resetBoatPass,
  returnBoatPass,
  subscribeBoatPass,
  takeBoatPass,
  updateKioskProximity,
  type BoatPassState,
} from './boatPass'

export {
  APRON_HALF_WIDTH,
  BERTHS,
  DECK_FREEBOARD,
  DECK_HALF_WIDTH,
  DECK_Y,
  GANGWAY_WIDTH,
  JETTY_AXIS,
  JETTY_BENCHES,
  JETTY_BOLLARDS,
  JETTY_GATE,
  JETTY_LAMPS,
  JETTY_PILES,
  JETTY_RAILS,
  JETTY_ZONES,
  KIOSK,
  MAX_STEP,
  PONTOON_FREEBOARD,
  PONTOON_WIDTH,
  PONTOON_Y,
  QUEUE_RAIL,
  RAIL_HEIGHT,
  RAIL_RADIUS,
  TICKET_POINT,
  WATER_Y,
  berthCentre,
  berthHullCentre,
  fromJettyFrame,
  inJettyFootprint,
  jettyHeightAt,
  toJettyFrame,
  type Berth,
  type JettyZone,
} from './jettySite'
