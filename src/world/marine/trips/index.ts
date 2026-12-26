/**
 * Boat trips: the beach's boat landing, and riding the Water Metro ferry
 * (terminal <-> beach) and the flybridge yacht (jetty <-> beach).
 *
 *   landingSite    where the landing is (`LANDING_SITE`, the one knob), what is walkable, its rails
 *   course         scripted boat courses as pure functions of time
 *   yachtTrip      the yacht's timetable and courses
 *   tripBoats      both boats described alike: pose at a clock time, decks, doors, stops
 *   ride           riding: the nav wrapper that carries the player on a deck
 *   runtime        the live instance on the shared world clock
 *   BoatTrips      the landing's mesh, the yacht driver, the prompts
 */

export { default, default as BoatTrips } from './BoatTrips'
export { withBoatRides, activeRideNav, remoteGroundHeight, settleRemoteRiders, tripClock } from './runtime'
export { LANDING_SITE, landingHeightAt, inLandingFootprint, LANDING_DRAW_CALLS } from './landingSite'
