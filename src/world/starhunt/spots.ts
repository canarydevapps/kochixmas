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
  // Tree Side, round the rain tree (trunk at -52, -91, `composition.RAIN_TREE`)
  // and its bazaar. Both moved 30 m west with the tree, same place relative to it.
  { id: 'tree-shade', where: 'in the rain tree shade, behind the trunk from the spawn', x: -57, z: -99 },
  { id: 'bazaar-west', where: 'behind the west run of bazaar stalls', x: -73, z: -90 },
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
  { id: 'promenade-palm', where: 'beside a palm at the south end of the walkway', x: 60.5, z: 51 },
  // The main stage, on Party Side north-west of the Pappanji's bay (deck
  // centre -69, -235, facing the island): 6 m upstage of the deck centre,
  // 2.4 m off its back.
  { id: 'behind-stage', where: 'behind the main stage on Party Side', x: -73.1, z: -239.4 },
  // Party Side, over the bridge.
  { id: 'dj-rig', where: 'beside the DJ rig on Party Side', x: 22, z: -222 },
  // West shore of the Pappanji's bay (the old spot, -16, -179, is in the bay now).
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
