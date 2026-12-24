/**
 * The midnight moment for players: the shared count, the cheer at zero, the
 * title card and the "I was there" badge. The sequence itself (effigy, sky,
 * stage) lives in `../pappanji/midnightSequence.ts`; this follows it.
 *
 * For other features: read the badge with `readMidnightBadge()` /
 * `hasMidnightBadge()`, and hear about a new one with `subscribeMidnightBadge`.
 */

export {
  MIDNIGHT_BADGE_ID,
  MIDNIGHT_BADGE_TITLE,
  hasMidnightBadge,
  readMidnightBadge,
  subscribeMidnightBadge,
  type MidnightBadge,
} from './badge'
export { RemoteCheerWatcher, crowdCheerClip, emoteForState } from './crowdCheer'
export {
  attachMidnightMoment,
  midnightMomentView,
  useMidnightMoment,
  type BadgeToast,
  type MidnightMomentView,
} from './moment'
export { readSharedTimeline, resolveMomentSeconds } from './sharedTimeline'
