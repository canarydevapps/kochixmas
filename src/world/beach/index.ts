/**
 * The beach on Party Side (land 2): sand, a roped swim zone, and its props.
 * See `plan.ts`.
 */

export { default, default as Beach, type BeachProps } from './Beach'
export {
  BEACH_AREAS,
  BEACH_BOUNDS,
  BEACH_FLOAT_Y,
  BEACH_COUNTS,
  BEACH_DRAW_CALLS,
  BEACH_SHORE,
  BEACH_WATER_Y,
  BEACH_Z0,
  BEACH_Z1,
  FLOAT_DEPTH,
  MAX_SWIM_DEPTH,
  RING_MIN_DEPTH,
  ROPE_D,
  ROPE_LINE,
  SHORE_X,
  SWIM_ZONE,
  beachBodyFloorAt,
  beachHeightAt,
  beachIsWet,
  beachOpensShore,
  beachSolids,
  inBeachFootprint,
  inSwimZone,
  onBeachSand,
  planBeach,
  ropeD,
  sandY,
  waterDepthAt,
} from './plan'
export { beachRide, beachSpeedCap, remoteBeachPose, requestLeave, requestLounger, requestRing, swimRings } from './swim'
