/**
 * The Pappanji — Fort Kochi's New Year effigy, its burn, and the midnight
 * sequence the whole world turns around.
 *
 * ```tsx
 * import Pappanji from './world/pappanji'
 *
 * <Pappanji night={daylight.nightFactor} secondsToMidnight={secondsToMidnight} />
 * ```
 *
 * `secondsToMidnight` must come from the SERVER clock — positive before the
 * moment, negative after. Never the device clock: see midnightSequence.ts for
 * why that matters more here than anywhere else in the project.
 *
 * Mounting `<Pappanji>` also starts the sequence driver. Mount it once.
 *
 * ## The event contract
 *
 * Audio, UI, the stage LED wall and the crowd all need to react to midnight,
 * and none of them should have to import each other or know this module's
 * component tree. They subscribe to `midnightBus`:
 *
 * ```ts
 * import { midnightBus } from './world/pappanji'
 *
 * // Replayed immediately to a late subscriber, then on every discrete change.
 * useEffect(() => midnightBus.on('phase', (state) => {
 *   setCountdown(state.countdownActive ? state.countdownSeconds : null)
 *   setVoiceRadius(state.voiceRadius)
 * }), [])
 *
 * // One-shots. Not replayed — a stale "ignite" would be a lie.
 * useEffect(() => midnightBus.on('beat', ({ count }) => playCountBeep(count)), [])
 * useEffect(() => midnightBus.on('ignite', () => playWhoosh()), [])
 * useEffect(() => midnightBus.on('cheer', () => crowd.cheer()), [])
 * useEffect(() => midnightBus.on('bells', () => playChurchBells()), [])
 * useEffect(() => midnightBus.on('replay', () => resetOneShots()), [])
 * ```
 *
 * `on()` returns an unsubscribe function, usable directly as an effect cleanup.
 *
 * | event    | when                   | payload                   |
 * | -------- | ---------------------- | ------------------------- |
 * | `phase`  | any discrete change    | the whole `MidnightState` |
 * | `beat`   | each second, T-10..T-1 | `{ count, t }`            |
 * | `ignite` | T-0                    | `{ t }`                   |
 * | `cheer`  | T-0                    | `{ t }`                   |
 * | `bells`  | T-0                    | `{ t }`                   |
 * | `replay` | an hourly re-run began | `{ t }`                   |
 *
 * Continuous values — `cheer` strength, `fireworkIntensity`, `greetingOpacity`,
 * the burn — are NOT events. Anything with its own frame loop should read
 * `midnightBus.state`, or sample `liveSequenceSeconds()` and call
 * `midnightStateAt()` for a value accurate to the current frame rather than the
 * last discrete change.
 *
 * Greeting text for whoever renders it in the sky:
 * `GREETING_MALAYALAM` (പുതുവത്സരാശംസകൾ 2027) and `GREETING_ENGLISH`.
 */

export {
  default,
  default as Pappanji,
  PappanjiEffigy,
  PAPPANJI_POSITION,
  PAPPANJI_FACING,
  PAPPANJI_ISLAND_MOUNT,
  PAPPANJI_CONTRACT,
  PARADE_GROUND_CENTRE,
  createCharMaterial,
} from './Pappanji'
export type { PappanjiProps, CharUniforms } from './Pappanji'

export { default as Fire } from './Fire'
export { default as Smoke, INLAND_WIND } from './Smoke'
export { default as IslandLights } from './IslandLights'
export type { IslandLightsProps } from './IslandLights'

/*
 * THE LIGHT, THE WATER AND THE MIDNIGHT BURN.
 *
 * `islandBurnSite` is the derivation layer: where the figure is, how tall it
 * is, where the four floodlights stand, where the lamp ring goes, where the
 * water is. Nothing in it is typed -- every number is imported from whoever
 * owns it (the island from `marine/island/islandSite.ts`, the figure from
 * `burn.ts`) and recomputed. Import from HERE rather than re-deriving: a copied
 * height used in the wrong frame is this project's most expensive bug.
 *
 * `islandLighting` is the rig as pure functions, so the strobe bound, the
 * reduced-motion path and the rain-tree ordering can be ASSERTED rather than
 * commented. `bankAudio` is the emitters round the banks, including an honest
 * list of which of them are silent placeholders today.
 */
export {
  BANKS,
  BASE_LAMPS,
  BURN_SITE_REPORT,
  COLLAPSE_CENTRE,
  EFFIGY_SITE,
  FEET_ABOVE_WATER,
  FLOODLIGHTS,
  FLOOD_AIM_Y,
  HAT_WORLD_Y,
  LAMP_FLAME_HEIGHT,
  REFLECTION_PATCH,
  ROPE_STAKES,
} from './islandBurnSite'

export {
  FIRE_LIGHT_FLOOR,
  FIRE_LIGHT_RIDE,
  FIRE_PEAK_INTENSITY,
  FIRE_REACH,
  FLOOD_COLOR,
  FLOOD_PEAK_INTENSITY,
  FLOOD_TARGET_IRRADIANCE,
  LAMP_COLOR,
  LAMP_DISTANCE,
  LAMP_PEAK_INTENSITY,
  LOW_DATA,
  fireLightAt,
  floodlightRig,
  irradiance,
  islandWarmIrradianceAt,
  lampRingAt,
  lowDataLightReduction,
  waterGlowAt,
} from './islandLighting'

export {
  BANK_AUDIO_REPORT,
  FIRE_CRACKLE_EMITTERS,
  FIRE_CRACKLE_FAR,
  FLAG_FLUTTER_EMITTERS,
  ISLAND_BANK_EMITTERS,
  ROPE_CREAK_EMITTERS,
  SILENT_SOURCES,
  WATER_LAP_EMITTERS,
  crackleProximityAt,
  fireCrackleGain,
} from './bankAudio'
export type { BankEmitter } from './bankAudio'
export { default as ClubEffigies, CLUB_CORNERS } from './clubEffigies'

export {
  BODY,
  BODY_UNIT,
  EFFIGY_HEIGHT,
  EFFIGY_SCALE,
  LEGACY_EFFIGY_HEIGHT,
  burnStateAt,
  IGNITION_END,
  CLIMB_END,
  ENGULFED_END,
  COLLAPSE_END,
  EMBERS_END,
  SMOULDER_END,
  SMOKE_EMISSION_END,
} from './burn'
export type { BurnPhase, BurnState } from './burn'

export { REHEARSAL, readRehearsal } from './rehearsal'
export type { RehearsalClock } from './rehearsal'

export {
  ATTENTION_TIMELINE,
  EFFIGY_LEAD,
  SKY_SILENCE,
  TURN_LEAD,
  midnightBus,
  useMidnightSequence,
  midnightStateAt,
  sequenceSeconds,
  secondsToNextMoment,
  liveSequenceSeconds,
  IDLE_STATE,
  IDLE_T,
  COUNTDOWN_LEAD,
  FINAL_TEN,
  GREETING_DURATION,
  GREETING_ENGLISH,
  GREETING_MALAYALAM,
  BELLS_DURATION,
  WIDE_VOICE_DURATION,
  VOICE_RADIUS_NORMAL,
  VOICE_RADIUS_WIDE,
  SHOW_DURATION,
  SEQUENCE_END,
} from './midnightSequence'
export type {
  Attention,
  MidnightPhase,
  MidnightState,
  MidnightEventMap,
  MidnightSequenceOptions,
} from './midnightSequence'
