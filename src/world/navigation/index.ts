/**
 * Crowd navigation and steering for Fort Kochi.
 *
 * The crowd RENDERER (src/world/crowd) owns how a person looks and how their
 * limbs move. This layer owns where they go and how they steer, and hands over
 * a flat per-agent state every frame. Start at `useCrowdSimulation` — the
 * output contract is documented at the top of that file.
 *
 *   layoutSource  typed access to data/fort-kochi-layout.json
 *   walkable      1 m raster of standable ground, surfaces, clearance
 *   navGraph      the street graph (+ lattices across open ground)
 *   routing       A*, string-pulling, corner rounding, route cache
 *   steering      neighbour avoidance, keep-left, density slowdown
 *   crowdFlow     destinations, queues, groups, the evening's phases
 *   veliSite      the second core: the DJ floor and the play park, adapted
 *                 from the contracts those two modules publish
 *   useCrowdSimulation  fixed-timestep tick, LOD banding, the output buffers
 *
 * THE PLAYER IS A DIFFERENT PROBLEM and has its own two files. A crowd agent
 * follows a route planned around the obstacles and never touches one, so a
 * walkability mask is all it needs. A player pushes against the world at
 * 5.4 m/s and has to SLIDE along it, which needs normals a mask cannot give,
 * and has to walk over a bridge deck 2.4 m up, which a 2D mask cannot express.
 *
 *   festivalSolids  what is solid, as circles, capsules and oriented boxes,
 *                   lifted from the contracts the renderers publish
 *   playerNav       the per-frame solver: substeps, depenetration, sliding,
 *                   ground height, surface, and recovery from being stuck
 */

export {
  getLayout,
  landmark,
  loadLayout,
  setLayout,
} from './layoutSource'
export type {
  FortKochiLayout,
  LayoutArea,
  LayoutBuilding,
  LayoutLandmark,
  LayoutPoi,
  LayoutRing,
  LayoutRoad,
  RoadKind,
  Vec2,
} from './layoutSource'

export {
  buildWalkableField,
  composeWalkableFields,
  getWalkableField,
  pointInPolygon,
  polygonArea,
  polygonBounds,
} from './walkable'
export type {
  Barrier,
  PavedRun,
  StitchedLink,
  Surface,
  WalkableField,
  WalkableOptions,
  WalkableRegion,
  WalkableStats,
} from './walkable'

export { buildNavGraph, getNavGraph } from './navGraph'
export type { NavGraph, NavGraphOptions, NavGraphStats } from './navGraph'

export { clearRouteCache, createRouteBuffer, findRoute, routingStats } from './routing'
export type { RouteBuffer, RouteOptions, RoutingStats } from './routing'

export {
  DEFAULT_STEERING,
  angleDelta,
  createAgentHash,
  createAgentMotion,
  headingOf,
  rebuildAgentHash,
  stepAgent,
} from './steering'
export type { AgentHash, AgentMotion, SteeringParams } from './steering'

export { BEHAVIOURS, animationFor, createCrowdFlow, eveningHour, phaseAt } from './crowdFlow'
export type {
  AnimationHint,
  Attractor,
  AttractorKind,
  Behaviour,
  CoreSpec,
  CrowdFlow,
  CrowdFlowOptions,
  CrowdFlowStats,
  CrowdPhase,
  PhaseName,
  RouteBudget,
} from './crowdFlow'

export {
  BRIDGE_NAV,
  BRIDGE_APPROACH_FEET,
  JETTY_NAV,
  LAND_SQUARE,
  PLAY_BOUNDS,
  SOLID_TAGS,
  VELI_TO_WORLD,
  WATER_RINGS,
  bridgeHeightAt,
  buildFestivalSolids,
  festivalPavedRuns,
  festivalSandDiscs,
  inBridgeCorridor,
  inJettyFootprint,
  inWater,
  jettyHeightAt,
  inWaterMetroFootprint,
  waterMetroHeightAt,
  onLand,
  veliToWorld,
} from './festivalSolids'
export type { Solid, SolidTag } from './festivalSolids'

export {
  PLAYER_RADIUS,
  buildPlayerNav,
  createGroundSample,
  createPlayerMove,
  getPlayerNav,
  resetPlayerNav,
  safeSpawn,
} from './playerNav'
export type { GroundSample, PlayerMove, PlayerNav } from './playerNav'

export { createCrowdSimulation, useCrowdSimulation } from './useCrowdSimulation'
export type {
  CrowdAgentView,
  CrowdSimulation,
  CrowdSimulationOptions,
  CrowdSimulationStats,
  UseCrowdSimulationOptions,
} from './useCrowdSimulation'

export {
  DANCE_LOOK,
  DANCE_ZONE_CENTRE,
  VELI_CORE,
  VELI_REGION,
  activityAt,
  buildDanceSlots,
  danceFloorTarget,
  danceIntensityAt,
  playDestinations,
  suggestedCrowdCount,
  veliBarriers,
  veliExtraWays,
  veliFieldOptions,
  veliPavedRuns,
  veliPhase,
  zonePopulation,
} from './veliSite'
export type { DanceSlot, PlayDestination } from './veliSite'
