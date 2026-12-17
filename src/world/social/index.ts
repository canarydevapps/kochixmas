/**
 * Social presence — the public surface.
 *
 * Three mount points and a handful of pure helpers. Everything else in this
 * directory is private; importing past this file means depending on a layout
 * that is free to change.
 *
 *   <SocialLayer />        inside the Canvas. Emotes, name tags, the midnight
 *                          release. Four draw calls.
 *   <PhotoModeRig />       inside the Canvas. The photo camera and the shutter.
 *   <SocialOverlay />      in the DOM overlay. Buttons, the count, the
 *                          viewfinder, and the keyboard bindings.
 *   useLocalEmote()        the pose to hand ThirdPersonController's `emote`.
 *   socialBus              what the rest of the app pokes to make things happen.
 *
 * Nothing here imports from src/net except two TYPES, nothing imports from
 * src/components, src/voice or src/player at all, and nothing reaches into
 * src/world's other subdirectories. The module can be deleted by removing three
 * elements.
 */

export { default as SocialLayer, type SocialLayerProps } from './SocialLayer'
export { default as PhotoModeRig, type PhotoModeRigProps } from './PhotoModeRig'
export { default as SocialOverlay, type SocialOverlayProps } from './ui/SocialOverlay'
export { useSocialReadout, type SocialSnapshot } from './ui/useSocialReadout'

export { socialBus, type SocialEvent, type SocialReadout } from './bus'
export {
  localEmote,
  useLocalEmote,
  setLocalEmote,
  clearLocalEmote,
  type AvatarEmotePose,
} from './localEmote'

export {
  EMOTES,
  EMOTE_CODE,
  EMOTE_COLOR,
  EMOTE_DURATION_MS,
  EMOTE_MSG,
  EMOTE_POSE,
  LOCAL_EMOTE_RATE,
  MAX_EMOTE_CODE,
  REMOTE_EMOTE_RATE,
  TokenBucket,
  decodeEmoteBatch,
  emoteFromCode,
  encodeEmote,
  type EmoteBatch,
  type EmoteId,
  type EmoteRow,
} from './emotes'

export {
  MIDNIGHT_WINDOW,
  joinWindowOpen,
  midnightPhaseAt,
  momentIntensity,
  type MidnightPhase,
  type MidnightTimeline,
} from './midnight'

export {
  ROAR_FULL_COUNT,
  UNISON_WINDOW_MS,
  crowdJoinIntensity,
  emptyUnisonReading,
  type UnisonReading,
} from './unison'

export { MAX_TAGS, displayName, NAME_DRAW_LIMIT } from './nameTags'
export { SOCIAL_BINDINGS, attachSocialInput, type SocialKeyBinding } from './input'
export {
  PHOTO_ASPECTS,
  aspectRatioFor,
  cropRect,
  photoCaption,
  photoFilename,
  type PhotoAspectId,
} from './photo'
export { LANTERN_LIFE_MS, MAX_LANTERNS } from './lanterns'
