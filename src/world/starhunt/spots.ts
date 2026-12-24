/**
 * The star hunt: where the twelve golden stars are hidden.
 *
 * The same twelve places for every player, in every room, on every machine:
 * a fixed list, not a random scatter. Each one is tucked against something --
 * a trunk, a stall's back wall, a bench, a palm, the stage -- so it is found by
 * looking, not seen from across the ground, and each one stands on open,
 * standable ground a body can walk right up to.
 *
 * FRAME: world metres, the frame `localPose` and the player's collision world
 * (`navigation/playerNav`) use: +x east, +z south, y = 0 at the promenade.
 * NOT the old Veli survey frame -- everything here was measured in the world,
 * after `veli/frame.VELI_TO_WORLD` has carried the Veli cluster across.
 *
 * `tests/unit/starhunt.test.ts` re-checks every spot against the live
 * collision world, the water, the boundary fence and the spawn point: if a
 * stall or a fence moves onto a star, that test names the star.
 *
 * No React, no three.
 */

export type StarSpot = {
  /** Stable id: what is saved. Never reuse or renumber one. */
  readonly id: string
  /** Where, in a few plain words (for tests and bug reports, not shown). */
  readonly where: string
  readonly x: number
  readonly z: number
}

export const STAR_SPOTS: readonly StarSpot[] = [
  // Tree Side, round the rain tree (trunk at -88, -108, `composition.RAIN_TREE`)
  // and its bazaar. Both moved with the tree and keep their place relative to it.
  { id: 'tree-shade', where: 'in the rain tree shade, behind the trunk from the spawn', x: -93, z: -116 },
  { id: 'bazaar-west', where: 'behind the west run of bazaar stalls', x: -109, z: -107 },
  // The maidan's food stalls, on the open ground east of the tree.
  { id: 'maidan-tea', where: 'behind the southern maidan food stalls', x: 20.5, z: -38 },
  { id: 'maidan-north', where: 'between the northern maidan stalls and the park bench', x: 28, z: -100 },
  // The play park, near the canal.
  { id: 'play-park', where: 'in the play park, behind the climbing frame', x: 30, z: -123.5 },
  // The Rainbow Bridge's south landing.
  { id: 'bridge-approach', where: 'by the lamps at the foot of the Rainbow Bridge approach', x: 35, z: -142 },
  // The jetty and the palm promenade along the backwaters.
  { id: 'jetty-head', where: 'out at the head of the jetty, by the bench', x: 90, z: -112 },
  { id: 'promenade-bench', where: 'under a palm by a bench on Marine Drive walkway', x: 53, z: -16 },
  // Was (60.5, 51), at the old south tail of the walkway, which is water now:
  // the walkway turns the corner there and runs west along the south frontage.
  { id: 'promenade-palm', where: 'beside a palm on the south waterfront walkway', x: -3, z: 17.5 },
  // The main stage, on Party Side north-west of the Pappanji's bay (deck
  // centre -84, -247.5, turned to face the opening camera): stageSiteToWorld
  // (-4.34, -4.16), i.e. 4.3 m upstage of the deck centre, 1.3 m off its back,
  // the same spot in the stage's own frame as before. Moved with the stage's
  // turn and 15 m west nudge (2026-12-24).
  { id: 'behind-stage', where: 'behind the main stage on Party Side', x: -89.5, z: -250 },
  // Party Side, over the bridge.
  { id: 'dj-rig', where: 'beside the DJ rig on Party Side', x: 22, z: -222 },
  // Party Side canal bank just east of the Pappanji's bay mouth: 6 m off the
  // bay's east shore, facing the island at (-70, -178). It was the old bay's
  // west shore; that bay was filled in when the island went to grid E7.
  { id: 'canal-bank', where: 'on the Party Side canal bank, facing the Pappanji island', x: -48, z: -174 },
]

export const STAR_TOTAL = STAR_SPOTS.length

/** Walk this close (metres, flat distance from the body's centre) to pick a star up. */
export const PICKUP_RADIUS = 1.6

/** The faint sparkle round an unfound star shows inside this distance, metres. */
export const SPARKLE_RADIUS = 15

/** The soft glow fades out past this distance, so a star never advertises itself across the ground. */
export const GLOW_RADIUS = 40

/** How high the star floats over the ground under it, metres: about chest height. */
export const HOVER_HEIGHT = 1.05

/** Tokens for each star, and the bonus for all twelve. */
export const STAR_TOKENS = 5
export const FINDER_BONUS_TOKENS = 50

/** After this many stars, the hint compass unlocks. */
export const HINT_UNLOCK = 6

export function starIndexById(id: string): number {
  for (let i = 0; i < STAR_SPOTS.length; i++) if (STAR_SPOTS[i].id === id) return i
  return -1
}
