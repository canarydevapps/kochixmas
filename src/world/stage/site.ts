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
 *   * The **stage** is on Party Side, the land north of the canal, west of the
 *     DJ rig, facing the effigy's island across its own audience, so the
 *     crowd that watches the LED wall for the countdown has the effigy straight
 *     ahead over the water for the burn. (It has been on the old south bank and
 *     on Tree Side's west lawn before — see `STAGE_SITE`.)
 */

import { CHANNEL_SOUTH_BANK_Z, ISLAND_CENTRE, TREE } from '../marine/composition'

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

/**
 * The rain tree's WORLD position, read from marine/composition.ts — the same
 * number Scene.tsx's `VELI_TO_MARINE` mount is built from, so the conversions
 * below follow the mount if the tree is ever moved.
 */
const TREE_WORLD: readonly [number, number] = TREE

/** Veli-frame position, given metres east and metres north of the rain tree. */
function fromTree(east: number, north: number): readonly [number, number] {
  // +z is south in this frame, so north is -z.
  return [SITE_TREE[0] + east, SITE_TREE[1] - north]
}

/**
 * Where the Pappanji stands: ON THE CROWN of his soil island, `ISLAND_CENTRE`
 * converted into the Veli frame — world (-16, -162.5), 6 m east and 71.5 m north
 * of the tree.
 *
 * MOVED 2026-12-24, with the island, "some back, in water itself, but well
 * back": it was fromTree(6, 65), world (-16, -156), 2 m down-frame of the old
 * crown. Read from the island now rather than typed, so the two cannot part.
 */
export const PAPPANJI_SITE: readonly [number, number] = fromTree(
  ISLAND_CENTRE[0] - TREE_WORLD[0],
  TREE_WORLD[1] - ISLAND_CENTRE[1],
)

/**
 * Where the stage stands, in WORLD metres: (-69, -235), on Party Side — the
 * land north of the canal, over the bridge — north-west of the Pappanji's bay.
 *
 * NUDGED 2026-12-24 from (-50, -221) when the Pappanji moved 25 m back into a
 * bay cut into Party Side: the old audience box ran 43 m straight into the new
 * bay. 65 m north-west of the island, the audience (43 m deep) now stops short
 * of the bay's shore, passes 14 m clear of the west club effigy's ground, and
 * the deck faces the figure across the water.
 *
 * MOVED 2026-12-24 (twice). It was at fromTree(-62, 57) = world (-84, -148),
 * which the canal rebuild (bd1abd5) put under water; then at fromTree(-66, -9)
 * = world (-88, -82) on Tree Side's west lawn; and the client asked for it on
 * the second land. Same deck, same look, same rule for its yaw: only the spot
 * changed.
 *
 * Stated in WORLD metres, not as an offset from the rain tree, on purpose: the
 * tree can move without dragging the stage. `STAGE_SITE` below converts it into
 * the Veli frame the stage is mounted in, through the same tree the mount uses.
 *
 * Why here: Party Side's open ground west of the DJ. The DJ rig, its stacks and
 * its dance floor are all east of x = 20, so the audience box (`STAGE_AUDIENCE`,
 * 38 m deep, 26 m wide) ends at x = -18 and leaves 38 m of open grass between
 * the two crowds; the bridge landing is beyond the DJ at x = 46. The deck
 * stands 15 m in front of the north fence and faces the effigy's island over
 * its own audience, which stops 6 m short of the canal bank and clears the
 * club effigies on that bank. `stageSite.test.ts` checks deck and audience
 * against water, fence, every solid, the DJ's ground and the club effigies.
 */
export const STAGE_WORLD: readonly [number, number] = [-69, -235]

/** `STAGE_WORLD` in the Veli frame the stage group is mounted in. */
export const STAGE_SITE: readonly [number, number] = [
  STAGE_WORLD[0] - TREE_WORLD[0] + SITE_TREE[0],
  STAGE_WORLD[1] - TREE_WORLD[1] + SITE_TREE[1],
]

/**
 * The stage's yaw, solved so the deck faces the effigy's island rather than
 * typed in. Read from the island's own published centre (`ISLAND_CENTRE`, which
 * is where `marine/island.EFFIGY_STANCE` stands him) in world metres, so moving
 * the island turns the stage with it.
 *
 * `atan2(forward.x, forward.z)` — the same convention as `STAGE_YAW` in
 * `audienceZones.ts`, where the deck model is built facing +z at yaw 0.
 */
export const STAGE_SITE_YAW: number = Math.atan2(
  ISLAND_CENTRE[0] - STAGE_WORLD[0],
  ISLAND_CENTRE[1] - STAGE_WORLD[1],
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
 * The standing room in front of the deck, in the stage's own frame: `near` to
 * `far` metres downstage of the deck centre, `halfWidth` either side of the
 * centre line. `near` is the crowd barrier (deck front 3 m + 2.5 m gap) and
 * `far` the front-of-house tower (deck front + 40 m) — both from Stage.tsx —
 * and the width is the barrier's 26 m run.
 */
export const STAGE_AUDIENCE = { near: 5.5, far: 43, halfWidth: 13 } as const

/**
 * A point in the stage's frame — `forward` metres downstage (toward the crowd),
 * `lateral` metres along the deck's local +x — as WORLD metres. Same convention
 * as the solid in `navigation/festivalSolids`: forward is (sin yaw, cos yaw),
 * local +x is (cos yaw, -sin yaw).
 */
export function stageSiteToWorld(forward: number, lateral: number): readonly [number, number] {
  const [x, z] = siteWorldPosition(STAGE_SITE)
  const s = Math.sin(STAGE_SITE_YAW)
  const c = Math.cos(STAGE_SITE_YAW)
  return [x + forward * s + lateral * c, z + forward * c - lateral * s]
}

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
 * The channel's near (south, Tree Side) bank, in world z. Read from
 * `marine/composition.ts` rather than typed: it was typed as -173, the old cut,
 * and stayed there when the canal was re-cut to z -171..-145.
 */
export const CHANNEL_BANK_Z = CHANNEL_SOUTH_BANK_Z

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
 * So these eight are placed by hand, on open ground around the festival.
 * `clubEffigies.tsx` stands each one 5-9 m off its site in a random direction,
 * so a site needs a ~10 m disc of dry, fenced, solid-free ground round it.
 * `clubSites.test.ts` checks exactly that, plus the stage, the stars, the photo
 * spots, the wish box and the bridge.
 *
 * MOVED 2026-12-24: three of them (the "on the bank" ones) were on the old
 * channel's bank and the canal rebuild put them in the water, world z -166 to
 * -170. They now stand on the nearest dry bank, Party Side's, 13 m back from
 * the water at z = -184 with the same spacing as before — the Tree Side bank is
 * where the burn crowd, the wish box and the stage audience already stand.
 *
 * Eight rather than eighty because this world is 230 m across and these are the
 * ones you would actually walk past. Each still catches on its own schedule, so
 * the big one burns and little ones go up all round it over the next minute,
 * which is the thing people describe about the real night.
 */
export const CLUB_SITES: readonly (readonly [number, number])[] = [
  fromTree(-78, 31), // Tree Side, west, by the canal bank
  fromTree(-87, 93), // Party Side bank, far west — world (-109, -184)
  fromTree(-36, 93), // Party Side bank, west of the effigy — world (-58, -184)
  fromTree(26, 93), // Party Side bank, east of the effigy — world (4, -184)
  fromTree(14, 33), // north-west corner of the park fence
  fromTree(-76, -25), // Tree Side, west lawn (where the main stage stood)
  fromTree(-24, -47), // south of the tree, outside the stall ring
  fromTree(16, -51), // south-east, by the park entrance
]
