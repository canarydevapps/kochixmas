/**
 * The DJ setup west of the Veli Ground rain tree.
 *
 *   <VeliDj night={night} phase={phase} />
 *
 * `night` is 0 in daylight and 1 at night; `phase` is 0 early in the evening and
 * 1 when the floor is packed. Both come from the scene — nothing in here reads a
 * clock. By default the group places itself relative to the surveyed trunk at
 * (294.9, 1576.8); pass `placed={false}` to position it yourself.
 *
 * `danceZone` is the contract for the crowd: this module renders the rig, the
 * lights and the DJ, and deliberately renders none of the audience.
 */
export { VeliDj, default as DjSetup, DJ_STAND_X } from './DjSetup'
export type { VeliDjProps, DjSetupProps } from './DjSetup'
export { default as Dj } from './Dj'
export type { DjProps } from './Dj'
export * from './danceZone'
export { createBeatClock, bpmForPhase, BEATS_PER_BAR, BARS_PER_PHRASE } from './beat'
export type { BeatClock, BeatState } from './beat'
export { PAR_PALETTE, createDjLightRig, FIXTURE_COUNT } from './djLights'
export type { Fixture, FixtureKind, DjLightRig } from './djLights'
