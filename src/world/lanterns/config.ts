/**
 * Sky lanterns: the numbers, in one place.
 *
 * A player walks up to the lantern stand on the Marine Drive walkway, types a
 * wish (or not), pays a few festival tokens and lets a paper lantern go. It
 * climbs out of their hands, drifts out over the backwaters on the breeze and
 * fades high up a couple of minutes later. Everyone in the room sees it; only
 * the person who wrote the wish ever sees the wish.
 *
 * The room-wide numbers (life, cooldown, cap, reach, seed range) are mirrored
 * in `server/lanterns.mjs`, which validates them. `tests/unit/lanterns.wire
 * .test.ts` compares the two halves, so a change to one fails until the other
 * follows.
 */

/** Tokens a lantern costs. Cheap enough to be a gesture, not a purchase. */
export const LANTERN_COST = 5

/** Longest wish, in characters (code points). Short on purpose: a wish, not a letter. */
export const WISH_MAX_CHARS = 60

/** Flight time, seconds. Two and a half minutes from hands to gone. */
export const LANTERN_LIFE_S = 150
export const LANTERN_LIFE_MS = LANTERN_LIFE_S * 1000

/** One lantern per player per this long. The server allows a little slack for
 *  network jitter (see `server/lanterns.mjs`), never less than this minus 2 s. */
export const LANTERN_COOLDOWN_MS = 20_000

/** Most player lanterns alive in one room at once. Past it the server refuses
 *  new ones until the oldest have faded. */
export const LANTERN_ROOM_CAP = 120

/** How far, metres, a release may be from where the server last saw the
 *  player. Generous: the hands are half a metre ahead and positions are 10 Hz. */
export const LANTERN_REACH_M = 12

/** Flight seeds travel as an integer in 0..LANTERN_SEED_MAX. */
export const LANTERN_SEED_MAX = 65535

/** Crowd lanterns that rise at midnight (and on each hourly replay). */
export const CROWD_LANTERN_COUNT = 90

/** Seconds after the moment over which the crowd's lanterns go up. */
export const CROWD_RELEASE_SPAN_S = 60

/** Lanterns hanging lit at the stand, as its sign. */
export const DISPLAY_LANTERN_COUNT = 3

/** Instances in the one lantern mesh: every player slot, the crowd and the display. */
export const LANTERN_INSTANCES = LANTERN_ROOM_CAP + CROWD_LANTERN_COUNT + DISPLAY_LANTERN_COUNT

/**
 * The lantern stand, world metres (the frame `localPose` uses).
 *
 * On the walkway's water band, in the 8.4 m gap between the lamp post at
 * z = -64.5 and the palm at z = -56.1 (both measured off `buildFurniture` with
 * the scene's seed), 1.2 m in from the sea-wall railing. Open water runs east
 * from here for hundreds of metres, so the lanterns have nothing to hit and the
 * whole climb is against open sky. 75 m east of where visitors spawn, and well
 * clear of the jetty kiosk (z = -114) and the bridge (z = -130).
 *
 * The table's long side runs along the walkway; the walkway side faces west.
 */
export const LANTERN_STAND = {
  x: 52.4,
  z: -60.3,
  /** Where the "press E" spot sits: on the walkway, in front of the table. */
  useX: 51.2,
  useZ: -60.3,
  /** Metres. The pill shows inside this. */
  useRadius: 3.2,
  /** Collision footprint, if the navigation owner wants the stand solid:
   *  an axis-aligned box of these half sizes centred on (x, z). */
  halfX: 0.45,
  halfZ: 0.75,
} as const

/** Height above the walking surface where a lantern leaves the hands. */
export const HANDS_Y = 1.35

/** How far ahead of the body the hands hold it, metres. */
export const HANDS_AHEAD = 0.45

/** Where people learn about earning tokens. Shown when a player is short. */
export const EARN_HINT =
  'Earn tokens at the stall games, by collecting passport stamps or by finding stars.'
