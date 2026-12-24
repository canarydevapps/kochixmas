/**
 * The festival passport: a stamp for each landmark visited.
 *
 *   landmarks     the list, in world metres, derived from the owning modules
 *   tracker       the stamping rule (radius + dwell), pure
 *   store         saved progress, token rewards, stamp events
 *   bookKeys      B / Escape, and keeping the game's keys out while the book is open
 *   stampSound    the thump and the set chime, on the shared audio engine
 *   PassportMarkers  faint floating rings over unvisited landmarks (in the Canvas)
 *
 * The HUD, the book and the animations are in src/components/passport.
 */

export { LANDMARKS, STAMP_TOTAL, insideLandmark, landmarkById } from './landmarks'
export type { Landmark, LandmarkSpot, StampIcon } from './landmarks'
export { createStampTracker } from './tracker'
export type { DwellState, StampTracker } from './tracker'
export {
  PASSPORT_KEY,
  SET_BONUS_TOKENS,
  STAMP_TOKENS,
  collectStamp,
  hasStamp,
  onStampCollected,
  parsePassport,
  passportState,
  stampCount,
  subscribePassport,
} from './store'
export type { PassportState, StampEvent } from './store'
export { BOOK_KEY_CODE, attachBookKeys, bookKeyAction } from './bookKeys'
export { default as PassportMarkers } from './PassportMarkers'
