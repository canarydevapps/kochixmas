/**
 * The passenger boats and the boat jetty on the Marine Drive backwaters.
 *
 * ```tsx
 * import Boats from './marine/boats'
 * import { BOAT_ROUTES, TOURIST_JETTY } from './marine/survey'
 *
 * <Boats
 *   night={daylight.nightFactor}
 *   routes={BOAT_ROUTES}
 *   count={12}
 *   laneHalfWidth={5}
 *   waterHeightAt={(x, z, t) => waterHeightAt(x, z, t, waterAmplitudeFor(night))}
 *   onReflectors={setBoatLanterns}
 *   reflectionStreaks={false}
 * />
 * ```
 *
 * ---------------------------------------------------------------------------
 * EVERY POSITION IS A PROP. There are no coordinates in this directory.
 *
 * `routes` and `line` are required and have no defaults. Given nothing usable
 * these components render nothing and log why, rather than falling back to an
 * assumed frame — which on this project has twice meant a module that compiled,
 * ran, threw nothing and drew itself a kilometre off camera.
 *
 * ---------------------------------------------------------------------------
 * COST
 *
 *   Boats  4 draw calls plus ONE PER CRAFT CLASS AFLOAT, so 7 as composed:
 *          a hull mesh per class, then passengers, bulbs and wake. The three
 *          launch classes cannot share one mesh because the one dimension that
 *          must NOT scale with the hull is the canopy height, which is what
 *          clears the bridge. See `boatsBudget` for measured triangles.
 *   The pier is NOT here. `marine/jetty` builds it, and publishes the berths
 *   this module calls at. The old `boats/Jetty` was deleted: it drew in a
 *   frame where still water sat at y = 0, so its piles hung 2.4 m in the air
 *   once the composition dropped the water to y = -2.4, and it claimed the
 *   same water-reflector key, so the two could never be mounted together.
 *
 *   (was)  2 draw calls and NO per-frame work: one merged static mesh (pier,
 *          people, moored boats and all) and one Points system for the lamps.
 *
 * Neither adds a three.js light. Everything that glows is additive sprites and
 * vertex colours painted as though a warm bulb falls on them.
 *
 * ---------------------------------------------------------------------------
 * THE TWO NUMBERS THAT CONSTRAIN EVERYTHING
 *
 *   AIR_DRAFT must stay under the bridge's navigation clearance. It is the
 *   worst case over every CHANNEL-CAPABLE class — the top of the canopy plus
 *   the swell, the trim it induces and the heel of a hard turn, all at once —
 *   and it is 1.919 m, set by the 8-seater, against a measured 1.97 m to the
 *   lowest lighting strip. `navigationClearance()` now reports 2.10 m because
 *   the strip moved outboard; the fleet is sized against the SMALLER figure on
 *   purpose, since a margin handed back by one module is spent by the next
 *   without either noticing. Raising
 *   a canopy, deepening the swell or steepening a turn rate all spend that
 *   margin, and `Boats` logs an error PER CLASS on the first frame if it has
 *   gone. The cruise vessel is deliberately NOT in that maximum: she stands
 *   6.09 m out of the water and is barred from the channel by `fitsUnder`, so
 *   folding her in would fail the check for the whole fleet and tell you
 *   nothing.
 *
 *   `laneHalfWidth` must be half the navigable width less a beam. Out and
 *   return traffic on a one-way circuit pass twice this apart; in a channel
 *   under about 22 m wide that is closer than one hull length, which is a fact
 *   about the channel and not something the module can fix.
 *
 * AND ONE SHAPE RULE, learned the expensive way
 *
 *   AN OPEN LANE HAS A HAIRPIN AT EACH END, of the lane's own half-width, and
 *   a hull swings up to 6.4 m outside an 11 m hairpin. That is arithmetic
 *   about an arc against a hull that turns in 11.7 m at cruise, not a tuning
 *   bug. So a lane may not hairpin next to a solid thing people stand on: a
 *   lane that has to come alongside something is drawn CLOSED, where the
 *   circuit is just the line offset sideways and holds to 0.0 m. The jetty
 *   loop is closed for exactly this reason, and so is the cruise vessel's.
 */

export { default, default as Boats, boatsBudget, type BoatReflector, type BoatsProps } from './Boats'


export {
  AIR_DRAFT,
  MAX_AIR_DRAFT,
  SEATED_HEAD,
  SEAT_HEIGHT,
  airDraftOf,
  bulbOffsetsOf,
  buildBoatBody,
  buildCruiseBody,
  buildPassenger,
  cruiseBulbs,
  cruiseSeats,
  lampsOf,
  roofTop,
  seatOffsetsOf,
  seatsOf,
  thwartsOf,
  triangleCount,
} from './boatModel'

/**
 * THE FLEET SPEC. Every dimension of every craft, and the arithmetic that
 * decides whether one fits under a bridge or can turn in a lane. Pure data and
 * pure functions: importable from a plain Node script, which is how the air
 * draft and the deadlock behaviour are actually verified.
 */
export {
  BOAT,
  CRAFT_CLASSES,
  CRUISE,
  CHANNEL_AIR_DRAFT,
  LAUNCHES,
  LAUNCH_4,
  LAUNCH_6,
  LAUNCH_8,
  airDraftOf as craftAirDraft,
  closeQuarters,
  craftById,
  fitsUnder,
  followGapOf,
  giveWayRangeOf,
  minTurnRadius,
  safePass,
  type CraftClass,
  type Side,
} from './craft'

/**
 * THE BERTH CONTRACT. Whoever builds the jetty publishes its berths here and
 * the fleet calls at them; see berth.ts for the shape and for why it is a
 * registry rather than a prop.
 */
export {
  ACCEPTABLE_SET,
  allBerths,
  berthRefusal,
  clearBerths,
  publishBerths,
  releaseBerths,
  stepRefusal,
  type Berth,
} from './berth'

export {
  DEFAULT_LANE_HALF_WIDTH,
  TRAIL_SAMPLES,
  circuitLength,
  createFleet,
  crossTrackOf,
  defaultWaterHeight,
  diagnoseLanes,
  findCall,
  hullCorners,
  hullGap,
  hullsOverlap,
  pickCruiseLane,
  MIN_LANE_HALF_WIDTH,
  prepareLanes,
  resolveLanes,
  sampleLane,
  stepFleet,
  trailSample,
  type BoatPose,
  type BuiltFleet,
  type Fleet,
  type FleetRequest,
  type LaneCall,
  type Lane,
  type LaneSample,
  type ResolvedLanes,
  type Route,
  type Trail,
  type TrailSample,
  type WaterHeight,
} from './sailing'
