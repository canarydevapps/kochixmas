/**
 * The DJ setup on PARTY SIDE — the land across the canal, reached by the arch
 * bridge. It used to stand west of the Veli Ground rain tree.
 *
 *   <VeliDj night={night} phase={phase} />
 *
 * `night` is 0 in daylight and 1 at night; `phase` is 0 early in the evening and
 * 1 when the floor is packed. Both come from the scene — nothing in here reads a
 * clock. By default the group places AND TURNS itself from `danceZone`'s
 * `RIG_OFFSET_FROM_TREE` and `RIG_YAW`, both of which are now derived from the
 * bridge's far foot rather than typed in; pass `placed={false}` to position it
 * yourself, in which case you own the rotation too.
 *
 * `danceZone` is the contract for the crowd: this module renders the rig, the
 * lights and the DJ, and deliberately renders none of the audience.
 *
 * To put the dancers on the same kick as the lights, own the clock in the scene
 * and hand the same object to both:
 *
 *   const beat = useDjBeatClock()
 *   <VeliDj night={night} phase={phase} clock={beat} />
 *   <Crowd night={night} phase={phase} beat={beat} />
 */
export { VeliDj, default as DjSetup, DJ_STAND_X } from './DjSetup'
export type { VeliDjProps, DjSetupProps } from './DjSetup'
export { default as Dj } from './Dj'
export type { DjProps } from './Dj'
export * from './danceZone'
export {
  BARS_PER_PHRASE,
  BEATS_PER_BAR,
  bpmForPhase,
  createBeatClock,
  DJ_SEED,
  useDjBeatClock,
} from './beat'
export type { BeatClock, BeatState } from './beat'
export { PAR_PALETTE, createDjLightRig, FIXTURE_COUNT, KEY_LIGHT } from './djLights'
export type { Fixture, FixtureKind, DjLightRig, WallSpill } from './djLights'
export {
  createVideoWall,
  WALL_BOTTOM,
  WALL_CENTRE_Y,
  WALL_HEIGHT,
  WALL_WIDTH,
  WALL_X,
} from './videoWall'
export type { VideoWall, VideoWallOptions } from './videoWall'
