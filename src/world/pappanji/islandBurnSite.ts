/**
 * islandBurnSite.ts — where the burn IS, derived from whoever owns each number.
 *
 * ## Why this file exists at all
 *
 * Three agents are building one moment. The soil island is one agent's, the
 * effigy at triple height is another's, and the light, the water and the fire
 * are this one's. The light rig needs the island's ground height, the figure's
 * total height, its base radius and where its hat is — and not one of those
 * four belongs to the lighting module.
 *
 * The most expensive bug this project has had was a copied height used in the
 * wrong frame: the player walked 2.4 m above the handrails for a whole
 * development cycle and EVERY TEST PASSED, because every assertion derived from
 * the same wrong number. The defence is not more tests. The defence is that
 * there is only ever one place a number comes from.
 *
 * So nothing here is typed. Everything is imported and recomputed:
 *
 * | number                      | owner                                      |
 * | --------------------------- | ------------------------------------------ |
 * | island centre, ground height | `marine/island/islandSite.ts` (soil agent)  |
 * | floodlight stances           | `marine/island/islandSite.ts`               |
 * | lamp-ring radius and count   | `marine/island/islandSite.ts`               |
 * | still-water y                | `marine/island/islandSite.ts` -> `paving`   |
 * | figure height, silhouette    | `pappanji/burn.ts` (effigy agent)           |
 * | the canal's two banks        | `marine/composition.ts`                     |
 *
 * ## The one parameter that is not yet published
 *
 * The effigy agent is rebuilding the figure at triple height and will publish
 * its total height, base radius, rope-stake points, hat position and frame
 * collapse points. Of those, height / base radius / hat position are ALREADY
 * derivable from `burn.ts`'s `EFFIGY_HEIGHT` and `BODY`, because the burn model
 * and the mesh are required to agree about the silhouette (burn.ts says so at
 * the top of `BODY`). So this module reads them from there and tracks the
 * rebuild automatically — whatever `EFFIGY_HEIGHT` becomes, the floodlights
 * re-aim and the lamp ring re-sizes with no edit here.
 *
 * `ROPE_STAKES` and `COLLAPSE_POINTS` are NOT derivable and are not published
 * yet. They are declared below as optional inputs with honest fallbacks, and
 * named in this module's report so the integrating agent can connect them.
 */

import {
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
} from '../marine/composition'
import {
  EFFIGY_GROUND_Y,
  EFFIGY_STANCE,
  FLOODLIGHT_SITES,
  ISLAND_CENTRE,
  ISLAND_RADIUS_RANGE,
  LAMP_RING,
  WATER_Y,
  islandHeightAt,
} from '../marine/island/islandSite'
import { BODY, EFFIGY_HEIGHT } from './burn'

/* ------------------------------------------------------------ the figure --- */

/**
 * The effigy as the light rig needs to know it. Every field derived.
 *
 * `groundY`, `height` and the radii are in WORLD metres and METRES ABOVE THE
 * FEET respectively, and the two are deliberately not mixed: `groundY` is a
 * world y, everything called `...AboveFeet` is a local height. Adding them is
 * the caller's explicit act, which is the whole point — the handrail bug was an
 * implicit one.
 */
export const EFFIGY_SITE = {
  /** World x, z of the feet. The soil agent's recommended stance. */
  x: EFFIGY_STANCE[0],
  z: EFFIGY_STANCE[1],
  /** World y of the feet, read out of the island's height field. */
  groundY: EFFIGY_GROUND_Y,
  /** Total height of the figure, metres above its feet. Tracks the rebuild. */
  height: EFFIGY_HEIGHT,
  /**
   * Half-width of the figure where it meets the ground, metres. The boots are
   * the widest thing at ground level, so this is what a lamp ring has to clear
   * and what a floodlight has to stand outside of.
   */
  baseRadius: BODY.radius.boots,
  /** Height of the hat brim above the feet — where the fire finishes. */
  hatBrimAboveFeet: BODY.hatBrimY,
  /** Height of the top of the hat above the feet. */
  hatTopAboveFeet: BODY.hatTop,
  /** Shoulder height above the feet — where the arms catch. */
  shoulderAboveFeet: BODY.shoulderY,
} as const

/**
 * World y the four floodlights should AIM at.
 *
 * Two thirds of the way up, not at the hat and not at the belly. Aiming at the
 * hat leaves the legs in the dark and throws most of the cone past the figure
 * into the sky; aiming at the belly makes a 49 m figure look like a 15 m one
 * with a dark top. Two thirds puts the hot part of the cone across the chest
 * and the arms, which is the silhouette people actually read, and still carries
 * enough spill to the brim.
 *
 * Derived, so a triple-height rebuild re-aims every light with no edit.
 */
export const FLOOD_AIM_Y = EFFIGY_SITE.groundY + EFFIGY_SITE.height * (2 / 3)

/** The hat, in world y. What the fire has to climb to. */
export const HAT_WORLD_Y = EFFIGY_SITE.groundY + EFFIGY_SITE.hatBrimAboveFeet

/* -------------------------------------------------------------- the lights --- */

/**
 * The four floodlight stances, with the distance and elevation each one has to
 * cover to put the figure in its cone.
 *
 * Positions come straight from the soil agent (it owns "these stand on soil and
 * not in the canal"). What is added here is the aim: the horizontal run to the
 * figure's axis and the half-angle that covers the figure from that run. Both
 * are recomputed from `EFFIGY_SITE`, so they follow the rebuild.
 */
export const FLOODLIGHTS: readonly {
  readonly x: number
  readonly y: number
  readonly z: number
  /** Horizontal distance to the figure's axis, metres. */
  readonly run: number
  /** Straight-line distance to the aim point, metres. */
  readonly throwDistance: number
  /** Cone half-angle that covers feet to hat brim from here, radians. */
  readonly halfAngle: number
}[] = FLOODLIGHT_SITES.map((site) => {
  const run = Math.hypot(site.x - EFFIGY_SITE.x, site.z - EFFIGY_SITE.z)
  const rise = FLOOD_AIM_Y - site.y
  const throwDistance = Math.hypot(run, rise)
  // The cone must reach from the near edge of the boots (the bottom of the
  // figure as seen from here) to the brim. Measured as the angle between the
  // aim direction and the direction to the brim's far side, with a little
  // margin so the brim is not exactly on the cone's zero.
  const toBrim = Math.atan2(
    HAT_WORLD_Y - site.y,
    Math.max(run - EFFIGY_SITE.baseRadius, 0.5),
  )
  const toAim = Math.atan2(rise, run)
  const halfAngle = Math.min(Math.abs(toBrim - toAim) + 0.12, Math.PI / 2 - 0.02)
  return { x: site.x, y: site.y, z: site.z, run, throwDistance, halfAngle }
})

/**
 * The ring of small lamps round the base, as world points.
 *
 * Radius and count are the soil agent's (it owns "this soil carries them and is
 * clear of the shore the fire is lit from"). Each lamp's y is read out of the
 * island height field at its own x, z — NOT set to the crown. A ring of lamps
 * all at the crown height would float on the downhill side of a mound that is
 * only 1.25 m proud of the water, which is the floating-landmark bug at small
 * scale.
 */
export const BASE_LAMPS: readonly { readonly x: number; readonly y: number; readonly z: number }[] =
  (() => {
    const out: { x: number; y: number; z: number }[] = []
    for (let i = 0; i < LAMP_RING.count; i += 1) {
      const bearing = (i / LAMP_RING.count) * Math.PI * 2
      const x = EFFIGY_SITE.x + Math.cos(bearing) * LAMP_RING.radius
      const z = EFFIGY_SITE.z + Math.sin(bearing) * LAMP_RING.radius
      out.push({ x, y: islandHeightAt(x, z) ?? WATER_Y, z })
    }
    return out
  })()

/** How high above the soil a base lamp's flame sits, metres. */
export const LAMP_FLAME_HEIGHT = 0.55

/* --------------------------------------------------------------- the water --- */

/**
 * The canal surface the figure reflects in.
 *
 * `y` is still water, from the soil agent. The patch is centred on the figure
 * and is wide enough to carry a reflection of something `EFFIGY_SITE.height`
 * tall: a reflection in water is as long as the thing is tall, so a triple
 * height figure needs three times the water. Derived, not sized by eye.
 */
export const REFLECTION_PATCH = {
  y: WATER_Y,
  x: EFFIGY_SITE.x,
  z: EFFIGY_SITE.z,
  /**
   * Radius of the lit patch, metres. The island's own waterline plus the
   * figure's height — the reflection runs away from the viewer across the
   * water for about the figure's height before it is lost in the chop.
   */
  radius: ISLAND_RADIUS_RANGE.max + EFFIGY_SITE.height,
} as const

/** The two banks the fire is watched from, as world z. Both get the sound. */
export const BANKS = {
  northZ: CHANNEL_NORTH_BANK_Z,
  southZ: CHANNEL_SOUTH_BANK_Z,
} as const

/**
 * How far the figure's feet are above still water, metres.
 *
 * Reported because it is the number that decides whether the reflection starts
 * at the waterline or floats: a reflection is mirrored about the WATER, not
 * about the soil the figure stands on, and the two are `MOUND_RISE` apart.
 */
export const FEET_ABOVE_WATER = EFFIGY_SITE.groundY - WATER_Y

/* -------------------------------------------------------------- not yet ours --- */

/**
 * Rope-stake points and frame-collapse points, when the effigy agent publishes
 * them.
 *
 * NOT derivable from anything this module can see, and not published at the
 * time of writing. The light rig needs the stakes only to creak at them (see
 * `bankAudio.ts`) and the collapse points only to drop the fire light onto the
 * right spot as the frame folds; both have honest fallbacks until then:
 *
 * - stakes: the lamp ring's own radius, which is where ropes staked into a
 *   6.5 m bank have to land anyway.
 * - collapse: the figure's own axis, which is where a frame that folds
 *   symmetrically ends up.
 *
 * Replace `ROPE_STAKES` with the published points and nothing else changes.
 */
export const ROPE_STAKES: readonly { readonly x: number; readonly y: number; readonly z: number }[] =
  BASE_LAMPS.filter((_, i) => i % 3 === 0)

/** Where the folded frame ends up, world. Fallback: the figure's own axis. */
export const COLLAPSE_CENTRE = {
  x: EFFIGY_SITE.x,
  y: EFFIGY_SITE.groundY,
  z: EFFIGY_SITE.z,
} as const

/**
 * Everything this module derived, as one printable block.
 *
 * Reported rather than chosen. The test suite prints it, so a rebuild that
 * moves the figure shows up as a different report rather than as nothing.
 */
export const BURN_SITE_REPORT = {
  effigyX: EFFIGY_SITE.x,
  effigyZ: EFFIGY_SITE.z,
  feetY: EFFIGY_SITE.groundY,
  height: EFFIGY_SITE.height,
  baseRadius: EFFIGY_SITE.baseRadius,
  hatWorldY: HAT_WORLD_Y,
  floodAimY: FLOOD_AIM_Y,
  floodlightCount: FLOODLIGHTS.length,
  floodThrowMin: Math.min(...FLOODLIGHTS.map((f) => f.throwDistance)),
  floodThrowMax: Math.max(...FLOODLIGHTS.map((f) => f.throwDistance)),
  lampCount: BASE_LAMPS.length,
  lampRadius: LAMP_RING.radius,
  waterY: WATER_Y,
  feetAboveWater: FEET_ABOVE_WATER,
  reflectionRadius: REFLECTION_PATCH.radius,
  islandCentreX: ISLAND_CENTRE[0],
  islandCentreZ: ISLAND_CENTRE[1],
  northBankZ: BANKS.northZ,
  southBankZ: BANKS.southZ,
} as const
