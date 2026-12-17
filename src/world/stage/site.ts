/**
 * site.ts — where the midnight moment actually stands in the world.
 *
 * ## The defect this file fixes
 *
 * The stage and the Pappanji were both built in the old Fort Kochi frame,
 * measured from the real Parade Ground: the stage at (44.1, -75.6) on the
 * surveyed north-east edge, the effigy at (-2.9, -5.8) on the area centroid.
 * Those are real survey facts and they are still in `audienceZones.ts`.
 *
 * But the world is now measured from Marine Drive Ground, and Scene.tsx carries
 * the whole Veli cluster onto it with ONE group offset:
 *
 *     VELI_TO_MARINE = TREE - VELI_GROUND = (-316.9, 0, -1667.8)
 *
 * That offset maps **Veli-frame** coordinates onto the site. A child at
 * (294.9, 1576.8) — Veli Ground in the old frame — lands exactly on the rain
 * tree. A child at (44.1, -75.6) — the Parade Ground frame — lands 1.67 km
 * south-south-west of it, well past the fog's far plane at 390 m.
 *
 * So the effigy that this entire world exists to burn, and the stage the
 * countdown appears on, were both rendering every frame in empty space where
 * nobody could ever see them. Scene.tsx said so in a comment — "it is 1.6 km
 * north of here, so it is beyond the fog" — and treated it as a journey still
 * to be built rather than as the bug it is.
 *
 * This file puts them on the ground people are standing on.
 *
 * ## The frame these numbers are in
 *
 * **Veli frame**, because that is what the group they are mounted in expects.
 * `SITE_TREE` below is Veli Ground in that frame, and every position is stated
 * as an offset from it, so the arithmetic is readable: `PAPPANJI_SITE` is "six
 * metres east and sixty-five metres north of the rain tree" and not an opaque
 * four-digit pair.
 *
 * If Scene.tsx ever mounts these two outside `VELI_TO_MARINE`, change
 * `SITE_TREE` to the rain tree's world coordinate — `TREE` from
 * `marine/composition.ts`, which is (-22, -91) — and everything else follows.
 * That is the one line to change, and it is checked by the test suite against
 * the world positions below.
 *
 * ## Why these spots
 *
 * The site is TIGHT on purpose. Everything the visitor came for has to be
 * inside one frame: tree, park, DJ, stalls, promenade, water, stage, effigy.
 *
 *   * The **effigy** stands on the bank of the channel, 17 m from the water and
 *     65 m north of the rain tree. The water is behind it and the firework
 *     barges are on that water, so the burn and the show are in the same shot.
 *     It is clear of the park's west fence (31 m) and of the stall ring (46 m).
 *   * The **stage** is 68 m west of the effigy, facing it down the open ground,
 *     so the crowd between them faces the LED wall for the countdown and the
 *     effigy for the burn without anybody having to walk anywhere. It is 42 m
 *     north of the DJ's dance floor and 60 m from the rig, which is far enough
 *     that the two are separate stages and close enough that you can hear the
 *     main stage from the floor.
 */

/**
 * Veli Ground in the Veli frame — the point Scene.tsx's group offset maps onto
 * the rain tree. Every position in this file is an offset from here.
 *
 * Duplicated from Scene.tsx's `VELI_GROUND` on purpose rather than imported:
 * importing the Scene into a leaf module would make the whole world a
 * dependency of the stage. `siteWorldPosition()` below converts back, and the
 * test suite asserts the round trip, so a change to the mount is caught rather
 * than discovered on the night.
 */
export const SITE_TREE: readonly [number, number] = [294.9, 1576.8]

/** The rain tree's WORLD position, from marine/composition.ts. For the check below. */
const TREE_WORLD: readonly [number, number] = [-22, -91]

/** Veli-frame position, given metres east and metres north of the rain tree. */
function fromTree(east: number, north: number): readonly [number, number] {
  // +z is south in this frame, so north is -z.
  return [SITE_TREE[0] + east, SITE_TREE[1] - north]
}

/** Where the Pappanji stands: 6 m east, 65 m north of the tree, on the bank. */
export const PAPPANJI_SITE: readonly [number, number] = fromTree(6, 65)

/** Where the stage stands: 62 m west, 57 m north of the tree. */
export const STAGE_SITE: readonly [number, number] = fromTree(-62, 57)

/**
 * The stage's yaw, solved so the deck faces the effigy rather than typed in.
 *
 * `atan2(forward.x, forward.z)` — the same convention as `STAGE_YAW` in
 * `audienceZones.ts`, where the deck model is built facing +z at yaw 0.
 */
export const STAGE_SITE_YAW: number = Math.atan2(
  PAPPANJI_SITE[0] - STAGE_SITE[0],
  PAPPANJI_SITE[1] - STAGE_SITE[1],
)

/**
 * The effigy's yaw, solved so he faces the stage — which is to say, faces the
 * crowd, with the water and the fireworks behind him.
 *
 * `atan2(-forward.x, -forward.z)`, because the effigy model is built facing -z
 * at yaw 0 (see `PAPPANJI_FACING`), the opposite convention to the stage. The
 * two are kept apart deliberately: silently flipping one model's forward axis
 * to match the other is how a 16 m figure ends up with its back to everybody.
 */
export const PAPPANJI_SITE_YAW: number = Math.atan2(
  -(STAGE_SITE[0] - PAPPANJI_SITE[0]),
  -(STAGE_SITE[1] - PAPPANJI_SITE[1]),
)

/** Metres from the deck centre to the effigy. Checked by the test suite. */
export const STAGE_TO_EFFIGY: number = Math.hypot(
  PAPPANJI_SITE[0] - STAGE_SITE[0],
  PAPPANJI_SITE[1] - STAGE_SITE[1],
)

/**
 * A Veli-frame position as it lands in the WORLD, given Scene.tsx's current
 * mount. Only for checks and for reporting — nothing renders through it.
 */
export function siteWorldPosition(
  site: readonly [number, number],
): readonly [number, number] {
  return [
    site[0] - SITE_TREE[0] + TREE_WORLD[0],
    site[1] - SITE_TREE[1] + TREE_WORLD[1],
  ]
}

/**
 * The channel's near bank, in world z. From `CHANNEL` in
 * `marine/composition.ts`: the water runs from z = -199 to z = -173, so -173 is
 * the south edge — the bank the effigy stands on.
 */
export const CHANNEL_BANK_Z = -173

/**
 * Where the small club-made effigies stand.
 *
 * `CLUB_CORNERS` in `pappanji/clubEffigies.tsx` is a real set of 61 surveyed
 * street junctions spread over 1.1 km of Fort Kochi, and it is still there as
 * the fact it is. It is not usable as a placement any more for two separate
 * reasons: those coordinates are in the Parade Ground frame, so they land 1.67
 * km away like everything else was; and the street network they describe is
 * switched OFF in this scene (`roads={false}` in Scene.tsx), so eighty effigies
 * would be standing on pavements that are not rendered, in a city that is not
 * rendered, mostly outside the fog.
 *
 * So these eight are placed by hand, on open ground around the festival, and
 * checked: clear of the water (the channel bank is at world z = -173), clear of
 * the fenced park (world x > 1.1, z -167.8 .. -7.8), clear of the dance floor
 * (world x -70.9 .. -48.9, z -105.8 .. -75.8), clear of the stall ring (19 m
 * around the tree), clear of the stage deck, and outside the effigy's 14 m
 * barricade. The test suite re-checks every one of those.
 *
 * Eight rather than eighty because this world is 230 m across and these are the
 * ones you would actually walk past. Each still catches on its own schedule, so
 * the big one burns and little ones go up all round it over the next minute,
 * which is the thing people describe about the real night.
 */
export const CLUB_SITES: readonly (readonly [number, number])[] = [
  fromTree(-78, 31), // west of the stage approach
  fromTree(-88, 75), // behind the stage, by the bank
  fromTree(-36, 79), // on the bank, west of the effigy
  fromTree(18, 79), // on the bank, east of the effigy
  fromTree(14, 33), // north-west corner of the park fence
  fromTree(-76, -25), // west of the dance floor
  fromTree(-24, -47), // south of the tree, outside the stall ring
  fromTree(16, -51), // south-east, by the park entrance
]
