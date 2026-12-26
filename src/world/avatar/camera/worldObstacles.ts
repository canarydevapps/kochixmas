/**
 * The camera's collision table for EVERYTHING OUTSIDE THE PARK, derived from
 * the solids the navigation module already publishes.
 *
 * WHY THIS EXISTS. `festivalObstacles.ts` builds the Veli cluster by hand from
 * the park's and the DJ rig's survey tables, and for a long while that was the
 * whole world the camera could meet. It is not any more: there is a bridge with
 * parapets and four viewing bays, a jetty with railings, a ticket kiosk and a
 * queue rail, twenty-six stalls, eighty lamp posts and forty benches down the
 * promenade. None of that was in the camera's table — measured, before this
 * module existed, as the lens passing 196 mm into the jetty kiosk and 68 mm
 * into a bridgehead lamp on an ordinary walk past either.
 *
 * Rather than type those out again, this reads `navigation/festivalSolids`'s
 * own `Solid[]` — the exact table the PLAYER collides with — and gives each
 * footprint the one thing a plan table has no room for: a height.
 *
 * TWO THINGS A PLAYER'S TABLE GETS TO IGNORE AND A CAMERA DOES NOT:
 *
 *  - HEIGHT. A body on the ground does not care whether a wall is 1 m or 5 m
 *    tall; a lens at 1.8 m cares a great deal, and a camera that treats the
 *    promenade's benches as full-height walls spends the whole evening diving.
 *    Heights come from the publishing modules where they publish one.
 *  - THE SHORELINE. `festivalSolids` makes the water's edge solid so that
 *    walking into the channel slides along it instead of stopping dead. For the
 *    camera it must NOT be solid: a lens out over the water looking back at
 *    someone on the quay is the shot this promenade exists for. It is given a
 *    height of zero and dropped.
 *
 * Pure numbers in, pure numbers out — no three, no React, no scene graph — so
 * the whole table can be built and asserted against in a bare Node process.
 */

import { RAIL_HEIGHT } from '../../marine/jetty/jettySite'
import { OVERLOOK_TUNING } from '../../marine/overlook/site'
import { EFFIGY_SITE } from '../../pappanji/islandBurnSite'
import type { Solid, SolidTag } from '../../navigation/festivalSolids'
import type { CameraCylinder, CameraPrism, ObstacleSet } from './obstacles'
import { mergeObstacles } from './obstacles'

/**
 * How tall each kind of solid stands above the surface it is planted on, in
 * metres. Zero means "not an occluder": the primitive is dropped entirely.
 *
 * Imported where the owning module publishes a figure, so the camera cannot
 * drift away from what is drawn. The parapet and the jetty rail are both
 * 1.05 m and that is not a coincidence — they are the same handrail detail —
 * but they are read from their two modules rather than written once here,
 * because either is free to change without telling the other.
 */
export const SOLID_CAMERA_HEIGHT: Record<SolidTag, number> = {
  /** The hedge on the land side of the promenade; a clipped box, head high. */
  wall: 1.4,
  /** The rain tree. Stops below the crown: see `festivalObstacles`. */
  trunk: 12,
  rig: 6,
  speaker: 2.9,
  barricade: 1.1,
  /** A stall counter with its roof, and the jetty's ticket kiosk. */
  stall: 2.6,
  fort: 5.3,
  'canopy-post': 2.4,
  equipment: 2.2,
  /**
   * Seat and backrest. Tall enough that the lens cannot sit inside a bench
   * back, low enough that the ordinary over-the-shoulder shot — 1.7 m up —
   * glides straight over a promenade full of them without a twitch.
   */
  bench: 0.9,
  lamp: 4.2,
  palm: 8,
  /** Bridge parapets, bridge handrails, jetty rails, the queue rail. */
  railing: Math.max(RAIL_HEIGHT, OVERLOOK_TUNING.PARAPET_HEIGHT),
  /** See the header: solid for a body, open sky for a lens. */
  shore: 0,
  /**
   * Foliage. Solid for a body, soft for a lens — the same call the rain tree's
   * crown gets. Two hundred extra discs in the camera's sweep would cost every
   * frame to stop the lens brushing a leaf, which nobody would notice.
   */
  shrub: 0,
  tree: 0,
  /** Deck, towers and roof. */
  stage: 11,
  /** The figure itself, from its feet to the top of the hat. */
  effigy: EFFIGY_SITE.hatTopAboveFeet,
  /**
   * The boundary fence: waist high, so the lens stops short of the boards
   * but the ordinary 1.7 m shot looks straight over it.
   */
  fence: 1.3,
}

/**
 * How far out from his axis the big Pappanji reaches, metres: the fur edge of
 * his red cloak at the hem, the widest he gets at any height. Mirrors
 * `pappanji/Pappanji.PAPPANJI_CONTRACT.silhouetteRadius` (a three.js module
 * this pure table does not import); `tests/unit/pappanjiBoard.test.ts` holds
 * the two equal.
 *
 * WHY. His walking solid is his FOOTING (`EFFIGY_SITE.baseRadius`, 3.6 m),
 * which is right for a body, but the robe hangs out to 6.9 m and the cloak to
 * 9.3 m above it. With only the footing in the camera's table, the lens could
 * swing in under the hem: the owner's screenshot of 2026-12-26 was taken from
 * there, looking up at his boots. As a camera hull the whole figure is a
 * cylinder this wide, feet to hat (it also takes in the countdown board at his
 * toes), so the lens stops outside him. Nobody can stand inside it: it is all
 * island and bay.
 */
export const PAPPANJI_CAMERA_REACH = 9.28

/** The island Pappanji's own solid (not the club effigies or anything else tagged `effigy`). */
function isIslandPappanji(solid: Solid): boolean {
  return (
    solid.kind === 'circle' &&
    solid.tag === 'effigy' &&
    Math.hypot(solid.x - EFFIGY_SITE.x, solid.z - EFFIGY_SITE.z) < 0.5
  )
}

export type WorldObstacleOptions = {
  /**
   * Inflates every footprint. A small positive value is right: these hulls
   * stand in for things with finials, guy wires and roof overhangs, and the
   * camera stopping a hand's width clear of a rail beats clipping a baluster
   * nobody put in the hull.
   */
  clearance?: number
  /**
   * The height of the surface a solid is planted on, which is NOT always zero:
   * a bridge parapet sits on the deck and a jetty rail on the pier. Default
   * flat. Pass `bridgeHeightAt` / `jettyHeightAt` (via `navigation`) so the
   * table follows the decks wherever the composition puts them next.
   */
  baseAt?: (x: number, z: number) => number
  /** Overrides on top of `SOLID_CAMERA_HEIGHT`. */
  heights?: Partial<Record<SolidTag, number>>
}

/**
 * The vertical band a solid occupies.
 *
 * `baseAt` is sampled at both ends and the middle rather than once: a run that
 * climbs an approach ramp has a different floor at each end, and taking the
 * lowest start with the highest finish is the band that covers the whole of it.
 * Over-covering by the grade's rise is the right way to be wrong — it stops the
 * lens a little early on a slope instead of letting it through the handrail.
 */
function bandOf(
  solid: Solid,
  baseAt: (x: number, z: number) => number,
  height: number,
  clearance: number,
): { bottom: number; top: number } {
  let lowest: number
  let highest: number
  if (solid.kind === 'capsule') {
    const mid = baseAt((solid.ax + solid.bx) / 2, (solid.az + solid.bz) / 2)
    const a = baseAt(solid.ax, solid.az)
    const b = baseAt(solid.bx, solid.bz)
    lowest = Math.min(a, b, mid)
    highest = Math.max(a, b, mid)
  } else {
    lowest = baseAt(solid.x, solid.z)
    highest = lowest
  }
  return { bottom: lowest - clearance, top: highest + height + clearance }
}

/**
 * Convert a published plan table into a camera collision set.
 *
 * A capsule becomes a prism down its spine plus a cylinder at each end, which
 * is the EXACT union — a capsule is a stadium in plan, and a stadium is a
 * rectangle and two discs. The alternative, one prism grown by the capsule's
 * own radius, is square-capped and over-reaches by up to r(sqrt2 - 1) at four
 * corners; for the hedge, at r = 0.55, that is 23 cm of invented wall at every
 * joint in a 160 m run, and the camera would stop at all of them.
 */
export function buildWorldCameraObstacles(
  solids: readonly Solid[],
  options: WorldObstacleOptions = {},
): ObstacleSet {
  const clearance = options.clearance ?? 0.12
  const baseAt = options.baseAt ?? (() => 0)
  const cylinders: CameraCylinder[] = []
  const prisms: CameraPrism[] = []

  for (let i = 0; i < solids.length; i++) {
    const solid = solids[i]
    const height = options.heights?.[solid.tag] ?? SOLID_CAMERA_HEIGHT[solid.tag]
    if (!(height > 0)) continue

    const band = bandOf(solid, baseAt, height, clearance)
    const label = `${solid.tag}-${i}`

    if (solid.kind === 'circle') {
      cylinders.push({
        x: solid.x,
        z: solid.z,
        radius: (isIslandPappanji(solid) ? Math.max(solid.r, PAPPANJI_CAMERA_REACH) : solid.r) + clearance,
        bottom: band.bottom,
        top: band.top,
        label,
      })
      continue
    }

    if (solid.kind === 'box') {
      prisms.push({
        x: solid.x,
        z: solid.z,
        hu: solid.hu + clearance,
        hv: solid.hv + clearance,
        cu: solid.cu,
        su: solid.su,
        bottom: band.bottom,
        top: band.top,
        label,
      })
      continue
    }

    const ex = solid.bx - solid.ax
    const ez = solid.bz - solid.az
    const length = Math.sqrt(ex * ex + ez * ez)
    if (length < 1e-6) {
      cylinders.push({
        x: solid.ax,
        z: solid.az,
        radius: solid.r + clearance,
        bottom: band.bottom,
        top: band.top,
        label,
      })
      continue
    }

    prisms.push({
      x: (solid.ax + solid.bx) / 2,
      z: (solid.az + solid.bz) / 2,
      hu: length / 2,
      hv: solid.r + clearance,
      cu: ex / length,
      su: ez / length,
      bottom: band.bottom,
      top: band.top,
      label,
    })
    for (const end of [0, 1] as const) {
      cylinders.push({
        x: end === 0 ? solid.ax : solid.bx,
        z: end === 0 ? solid.az : solid.bz,
        radius: solid.r + clearance,
        bottom: band.bottom,
        top: band.top,
        label: `${label}-cap${end}`,
      })
    }
  }

  return { boxes: [], cylinders, prisms }
}

/**
 * The whole world the camera can hit: the park cluster plus everything the
 * navigation module publishes. Named rather than inlined at the call site so a
 * test can build exactly what the controller builds.
 */
export function mergeCameraObstacles(
  veli: ObstacleSet,
  world: ObstacleSet,
): ObstacleSet {
  return mergeObstacles(veli, world)
}
