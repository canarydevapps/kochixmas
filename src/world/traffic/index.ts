/**
 * Fort Kochi traffic.
 *
 *   <Traffic night={night} phase={phase} center={[0, 0]} radius={420} />
 *
 * `night` 0..1 turns the lamps on, `phase` 0..1 is how far into the evening it
 * is (the approach roads fill with parked vehicles as it rises), and
 * `center` / `radius` bound the simulated area. Optional: `seed`, `maxMoving`,
 * `maxParked`, and `onVehicleStates` for the audio system.
 */

export { default as Traffic, default } from './Traffic'
export type { TrafficProps, VehicleState } from './Traffic'

export { default as Barricades, buildBarricades } from './barricades'
export type { BarricadeProp, BarricadesProps } from './barricades'

export { TrafficSim } from './driving'
export type { StaticObstacle, VehicleAgent } from './driving'

export { buildParkedVehicles } from './parked'
export type { ParkedVehicle, ParkedOptions } from './parked'

export {
  DRIVABLE_KINDS,
  KIND_RANK,
  KIND_SPEED,
  PEDESTRIAN_KINDS,
  buildRoadNetwork,
  createBarricadedZones,
  isBarricaded,
  pointInPolygon,
  sampleLane,
} from './roadNetwork'
export type { Lane, LayoutRoad, RoadLink, RoadNetwork, Zone } from './roadNetwork'

export { createVehicleModels, indexModels } from './vehicleModels'
export type { VehicleKindId, VehicleModel, VehicleClass } from './vehicleModels'
