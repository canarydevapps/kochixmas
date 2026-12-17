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
