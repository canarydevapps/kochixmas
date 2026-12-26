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
 * WHERE IT IS: beside the arch bridge, at the UP-FRAME end of the promenade.
 *
 * It used to stand at the far end, 160 m down-frame, and there was a SECOND,
 * smaller landing at the bridge foot (`marine/boatjetty`). The two were merged
 * into this one pier: it moved to the bridge end on the same bearing and the
 * same 46 m, the landing's bilingual gate board came with it, and that module
 * was deleted. One jetty, one gate, one gap in the promenade railing.
 *
 * The seat is `composition.JETTY` and nothing here holds a coordinate, so the
 * move was one constant. The measured consequences -- 10.00 m clear of the
 * bridge's south apron foot, 24.55 m clear of the channel, nothing touching the
 * bridgehead -- are pinned in `tests/unit/jetty.test.ts` rather than described
 * here, because a sentence cannot fail.
 *
 * ---------------------------------------------------------------------------
 * FOR THE BOAT FLEET: import `BERTHS` and nothing else from here.
 *
 * The pier publishes them itself: `JettyPier` calls `publishBerths('jetty', …)`
 * from an effect on mount, exactly as `boats/berth.ts` asks, so the fleet only
 * has to read `allBerths()`. `fleetBerths.ts` is the adapter and explains why
 * the two modules describe different things.
 *
 *   pontoon-south   11.0 m   edge y -1.55 (0.85 m over water)   boarding, ≤8 m beam
 *   pontoon-north    7.6 m   edge y -1.55 (0.85 m over water)   boarding, ≤3 m beam
 *   head-north      19.5 m   edge y  0.00 (2.40 m over water)   MOORING ONLY, unpublished
 *
 * SHORTENED (2026-12-24) from 46 m to 25.5 m so the whole pier ends inside
 * aerial grid column L (x <= 77.6 with the end rail). The pontoon is sized to
 * one launch; the cruise vessel never called here. Only the pontoon berths are published: at
 * `head-north` the fleet's own `stepRefusal` would refuse every craft, which is
 * correct, so it is left for whatever wants a yacht lying alongside for show.
 *
 * ANSWERED, and the note that used to be here is worth keeping as history: it
 * read "no lane centreline in `composition.BOAT_LANES` passes within 202 m of
 * either boarding berth [...] so as composed, NO LANE CALLS HERE". The
 * composition then drew `BOAT_LANES[3]`, the jetty loop, derived from
 * `pontoon-south` and offset one corridor half-width down-frame of it. The
 * fleet reports `lane 3 calls at berth jetty-pontoon-south, 0.0 m off, 26 s
 * alongside`, and three launches work it.
 *
 * WHEN THE PIER MOVES, THAT LANE HAS TO MOVE WITH IT, and `composition.ts`
 * carries the derivation in a comment beside the vertices. It moved once
 * already, when the pier came up the promenade to the bridge.
 *
 * ---------------------------------------------------------------------------
 * COST, measured by `jettyPierBudget()` rather than counted by hand: 3 draw
 * calls, 5 580 triangles (since the 2026-12-24 shortening), 22 lamps, and no per-frame work at all. One merged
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
  GANGWAY_FOOT_T,
  GANGWAY_S0,
  GANGWAY_WIDTH,
  GATE_SIGN,
  GATE_SIGN_BOARDS,
  GATE_SIGN_LINES,
  HEAD_S0,
  HEAD_S1,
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
  PONTOON_S0,
  PONTOON_S1,
  PONTOON_WIDTH,
  PONTOON_Y,
  QUEUE_RAILS,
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
