/**
 * The star hunt: twelve golden stars hidden round the festival.
 *
 *   spots     the twelve places (world metres) and radii
 *   rules     pickup, nearest star, the rough compass bearing; pure
 *   store     per-player progress on this device, found events
 *   compass   the hint arrow's reading, written by the Canvas, read by the HUD
 *   sound     the chime, on the shared audio engine's sfx bus
 *   StarHunt  the stars, glints and bursts, and the pickup test (in the Canvas)
 *
 * The HUD (counter, hint, toast, the Star Finder moment) is in
 * src/components/starhunt.
 */

export { default as StarHunt } from './StarHunt'
export { starCompass } from './compass'
export {
  HINT_UNLOCK,
  PICKUP_RADIUS,
  STAR_SPOTS,
  STAR_TOTAL,
} from './spots'
export type { StarSpot } from './spots'
export { distanceWord, nearestUnfound, roughBearing, starInReach } from './rules'
export {
  STARHUNT_KEY,
  collectStar,
  onStarFound,
  setStarPlayer,
  starFoundCount,
  starHasBadge,
  subscribeStarHunt,
} from './store'
export type { StarEvent } from './store'
