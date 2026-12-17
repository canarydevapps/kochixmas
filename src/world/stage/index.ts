/**
 * The Parade Ground event stage.
 *
 * Typical wiring from the Scene, which owns the clock and hands everything
 * down — nothing in here ever reads the time itself:
 *
 * ```tsx
 * const programme = programmeAt(daylight.hour)
 * <Stage
 *   night={daylight.nightFactor}
 *   cast={programme.act.cast}
 *   preset={programme.act.lighting}
 *   bpm={programme.bpm}
 *   energy={programme.energy}
 *   message={ledMessageAt(daylight.hour)}
 * />
 * ```
 *
 * The crowd simulation should read `AUDIENCE_ZONES`, `CROWD_KEEP_OUT` and
 * `zonePopulation` from here rather than guessing where people stand.
 */

export { default as Stage, type StageProps } from './Stage'
export { default as Performers, type PerformersProps } from './Performers'

export {
  advanceBeatClock,
  readBeatClock,
  subdivisionPhase,
  subdivisionIndex,
  strikeEnvelope,
  beatAccent,
  type BeatState,
} from './beatClock'

export {
  PROGRAMME,
  programmeAt,
  ledMessageAt,
  groundFillAt,
  eveningHour,
  type Act,
  type ActKind,
  type LightingPreset,
  type PerformerRole,
  type ProgrammeState,
} from './programme'

export {
  AUDIENCE_ZONES,
  CROWD_KEEP_OUT,
  GROUND_EDGE,
  GROUND_EDGES,
  PAPPANJI_KEEP_OUT_RADIUS,
  PAPPANJI_POSITION,
  PARADE_GROUND_OUTLINE,
  STAGE_DECK_HEIGHT,
  STAGE_DEPTH,
  STAGE_FORWARD,
  STAGE_FRONT,
  STAGE_POSITION,
  STAGE_RIGHT,
  STAGE_TO_PAPPANJI,
  STAGE_WIDTH,
  STAGE_YAW,
  audiencePopulation,
  isBlocked,
  isOnParadeGround,
  sampleZone,
  stageFrameToWorld,
  worldToStageFrame,
  zoneAt,
  zonePopulation,
  type AudienceZone,
  type KeepOut,
  type Vec2,
  type ZoneKind,
} from './audienceZones'

export { createLedWall, type LedWall, type LedWallFrame, type LedWallOptions } from './ledWall'
export {
  createStageLightRig,
  type StageLightFrame,
  type StageLightOutput,
  type StageLightRig,
} from './stageLights'

export {
  BODY,
  createFigureParts,
  createPose,
  paletteFor,
  poseArms,
  poseStanding,
  solveTwoBone,
  writeFigure,
  type FigureParts,
  type FigurePose,
  type FigureSink,
  type Palette,
} from './humanRig'

export { mergePanels, mergeStruts, trussStruts, type Panel, type Strut } from './meshKit'
