/**
 * The passenger boats and the boat jetty on the Marine Drive backwaters.
 *
 * ```tsx
 * import Boats, { Jetty } from './marine/boats'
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
 * <Jetty night={daylight.nightFactor} line={TOURIST_JETTY.line} width={6} />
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
 *   Boats  4 draw calls, constant at any `count`: hulls, passengers, bulbs,
 *          wake. Roughly 21k triangles at twelve boats.
 *   Jetty  2 draw calls and NO per-frame work: one merged static mesh (pier,
 *          people, moored boats and all) and one Points system for the lamps.
 *
 * Neither adds a three.js light. Everything that glows is additive sprites and
 * vertex colours painted as though a warm bulb falls on them.
 *
 * ---------------------------------------------------------------------------
 * THE TWO NUMBERS THAT CONSTRAIN EVERYTHING
 *
 *   AIR_DRAFT (1.94 m) must stay under the bridge's navigation clearance
 *   (1.97 m). That is the top of the canopy plus the worst of the swell, trim
 *   and heel at once — 2.8 cm of margin. Raising the canopy, deepening the
 *   swell or steepening the turn rate all spend it, and `Boats` logs an error
 *   on mount if it has gone.
 *
 *   `laneHalfWidth` must be half the navigable width less a beam. Out and
 *   return traffic on a one-way circuit pass twice this apart; in a channel
 *   under about 22 m wide that is closer than one hull length, which is a fact
 *   about the channel and not something the module can fix.
 */

export { default, default as Boats, boatsBudget, type BoatReflector, type BoatsProps } from './Boats'

export { default as Jetty, jettyBudget, type JettyProps } from './Jetty'

export {
  AIR_DRAFT,
  BULB_OFFSETS,
  ROOF_TOP,
  SEATED_HEAD,
  SEAT_HEIGHT,
  SEAT_OFFSETS,
  THWART_Z,
  airDraft,
  buildBoatBody,
  buildPassenger,
  triangleCount,
} from './boatModel'

export {
  BOAT,
  DEFAULT_LANE_HALF_WIDTH,
  TRAIL_SAMPLES,
  circuitLength,
  createFleet,
  crossTrackOf,
  defaultWaterHeight,
  diagnoseLanes,
  MIN_LANE_HALF_WIDTH,
  prepareLanes,
  resolveLanes,
  sampleLane,
  stepFleet,
  trailSample,
  type BoatPose,
  type Fleet,
  type Lane,
  type LaneSample,
  type ResolvedLanes,
  type Route,
  type Trail,
  type TrailSample,
  type WaterHeight,
} from './sailing'
