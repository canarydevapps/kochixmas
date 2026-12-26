/**
 * WHAT IS SOLID IN THE FESTIVAL, in one table.
 *
 * `walkable.ts` answers "may a person stand here?" by rasterising the OSM
 * street network at 1 m. That was the right answer for 880 crowd agents who
 * follow a planned route: they never push against anything, so a byte per
 * square metre is all they need. It is the WRONG answer for the player:
 *
 *   - The streets and the city blocks are no longer mounted (see Scene.tsx:
 *     `roads={false} buildings={false}`), so a raster built from the road
 *     network describes a world that is not there any more.
 *   - A raster has no normals. A player who walks into a wall at 5.4 m/s has
 *     to SLIDE along it; "the next cell is not walkable, so stop" reads as a
 *     broken game. Sliding needs the direction the wall faces, which a mask
 *     cannot give you without sampling its neighbourhood every frame.
 *   - A raster is 2D. The bridge deck is 2.4 m above the ground it crosses.
 *
 * So the player gets an ANALYTIC solid world instead: a few hundred circles,
 * capsules and oriented boxes, each lifted straight out of the contract the
 * module that renders it publishes. Nothing here invents geometry. Every
 * number is imported from the module that owns it, never copied — which is why
 * the park dropping its compound wall cost this file a deleted call and not a
 * hunt for stale literals.
 *
 * FRAME. Everything here is WORLD metres — the frame `Scene.tsx` renders in,
 * +x east, +z south, y = 0 at ground. The Veli cluster (tree, park, DJ rig,
 * stalls) is authored in the old Fort Kochi survey frame and carried onto the
 * composed site by one group offset in the scene, so every coordinate taken
 * from those modules is shifted by `VELI_TO_WORLD` on the way in. That is the
 * same single transform the scene applies, derived from the same two numbers,
 * so the two cannot drift apart.
 *
 * WALK-UNDER IS NOT SOLID. The six shade canopies, the rain tree's crown and
 * the stalls' tarpaulins are all overhead. Only what stands ON the ground is
 * in this table: the canopies contribute their POSTS (`distanceToCanopy`
 * measures to the eaves and would wrongly condemn all six shelters), the tree
 * contributes its trunk, the stalls their counter frames.
 */

import { CHANNEL, OPEN_WATER, RAIN_TREE, TREE as TREE_SITE, WALKWAY, BRIDGE } from '../marine/composition'
import { LAND_OUTER } from '../city/extent'
import { CITY_RADIUS } from '../city/radius'
import {
  APPROACH_GATE,
  APPROACH_LENGTH,
  ARCH_PLINTH_HALF,
  BANK_Y,
  DECK_WORLD_Y,
  DEFAULT_SPAN,
  KIOSK as BRIDGE_KIOSK,
  STAIR_CLEAR_HALF_WIDTH,
  STAIR_RUN,
  archLegCapsules,
  bridgeSurfaceY,
  deckLength,
  deckRailZ,
  railPolylines,
  resolveDims,
} from '../marine/bridge/bridgeGeometry'
import {
  overlookDeckHeightAt,
  overlookPavedRuns,
  overlookSolids,
} from '../marine/overlook/site'
import {
  DECK_Y as JETTY_DECK_Y,
  JETTY_AXIS,
  JETTY_BENCHES,
  JETTY_RAILS,
  KIOSK,
  PONTOON_Y,
  QUEUE_RAILS,
  JETTY_OPEN_EDGES,
  RAIL_RADIUS,
  fromJettyFrame,
  inJettyFootprint,
  jettyHeightAt,
} from '../marine/jetty/jettySite'
import {
  WATER_METRO_RAILS,
  WM_OPEN_EDGES,
  WM_BOXES,
  WM_POSTS,
  WM_RAIL_RADIUS,
  fromWaterMetroFrame,
  inWaterMetroFootprint,
  waterMetroHeightAt,
} from '../marine/watermetro/waterMetroSite'
import {
  THOPPUMPADY_SHORE_SKIP_PAD,
  inThoppumpadyFootprint,
  thoppumpadyHeightAt,
  thoppumpadySolids,
} from '../bridges/thoppumpady/thoppumpadySite'
import { buildRibbon, ribbonPoint } from '../marine/walkway/paving'
import { buildFurniture, isHedgePlanted } from '../marine/walkway/furniture'
import { runBackSeams, stallSites } from '../shops'
import {
  BARRIER_LINE,
  BRIDGE_LANE,
  DANCE_ZONE_POLYGON,
  RIG_FOOTPRINT,
  RIG_FOOTPRINT_OBB,
  SPEAKER_STACKS,
  STALL_APRONS,
} from '../veli/dj/danceZone'
import {
  APPROACH_LAMPS,
  APPROACH_PATHS,
  BENCHES,
  CANOPIES,
  EQUIPMENT,
  FORT,
  GATE,
  HEDGE,
  LAMPS,
  PARK,
  PATHS,
  TREE,
  equipmentById,
  hedgeRuns,
  isInsidePark,
} from '../veli/park/site'
import type { EquipmentPiece } from '../veli/park/site'
import {
  BIN_RADIUS,
  PARK_BINS,
  gateRailReturns,
  plantingFootprints,
} from '../veli/park/planting'
import { FESTOON_POSTS } from '../veli/park/Lighting'
import { PAPPANJI_SITE, STAGE_SITE, STAGE_SITE_YAW } from '../stage/site'
import { STAGE_DEPTH, STAGE_WIDTH } from '../stage/audienceZones'
import { EFFIGY_SITE } from '../pappanji/islandBurnSite'
import { activitySolids } from '../activities/sites'
import { photoSpotSolids } from '../photospots/sites'
import { santaDisplaySolids } from '../santa/site'
import { kochiSignSolids } from '../kochisign/site'
import { flashTowerSolids } from '../flashtower/site'
import { carnivalSolids } from '../carnival/site'
import { columbusSolids } from '../columbus/site'
import { pappanjiBoardSolids } from '../pappanjiboard/site'
import { SPEAKER_TOWER_OBBS } from '../veli/dj/speakerSite'
import { LANTERN_STAND } from '../lanterns/config'
import { FENCE_REACH, fenceSolids } from '../fence/plan'
import { backdropTownSolids } from '../city/backdropTownPlan'
import { beachHeightAt, beachOpensShore, beachSolids } from '../beach/plan'
import { landingOpensShore, landingSolids } from '../marine/trips/landingSite'
import { bankRailSolids } from '../marine/bankrail/bankRailPlan'
import type { Vec2 } from './layoutSource'

/** Footprints of the stall-game booths, world metres (see stallgames/config
 *  `boothBoxes`; kept equal by tests/unit/stallgamesSolid.test.ts). */
export const STALL_GAME_BOOTHS = [
  { minX: 21.8431, maxX: 23.6431, minZ: -56.0876, maxZ: -53.0876 },
  { minX: 23.6993, maxX: 25.4993, minZ: -50.6771, maxZ: -47.6771 },
] as const

/* ------------------------------------------------------------- frames --- */

/**
 * The Veli cluster's offset onto the composed site.
 *
 * `Scene.tsx` mounts the park, the DJ rig and the stalls inside
 * `<group position={VELI_TO_MARINE}>`, where that offset is
 * `composition.TREE - VELI_GROUND`. `VELI_GROUND` is the surveyed rain tree,
 * which is exactly what `park/site.ts` publishes as `TREE`, so the offset is
 * recomputed here from the same two sources rather than copied. The rain tree
 * itself is mounted OUTSIDE that group, at `composition.TREE` — which lands in
 * the same place, and that agreement is what this offset is.
 */
export const VELI_TO_WORLD: Vec2 = [TREE_SITE[0] - TREE.x, TREE_SITE[1] - TREE.z]

/** A point in the Veli survey frame, in world metres. */
export function veliToWorld(x: number, z: number): Vec2 {
  return [x + VELI_TO_WORLD[0], z + VELI_TO_WORLD[1]]
}

/* -------------------------------------------------------------- bounds --- */

/**
 * The land the terrain actually fills.
 *
 * `city/Terrain.tsx` lays ONE polygon of ground at y = 0 and paints the
 * surveyed water over it. Outside it there is nothing but the horizon plane at
 * y = -0.3. A player who walks off it is standing on the sea — and now also
 * FALLS, because the body has real gravity, so this is load-bearing in a way it
 * was not a week ago.
 *
 * NO LONGER A SQUARE, and the name is kept only because a dozen call sites read
 * `.minX`/`.maxZ` off it. It used to be `composition.TREE ± CITY_RADIUS`, with
 * the radius hand-copied here (it was declared in `Scene.tsx` and a `.ts`
 * module cannot import a `.tsx`) under a comment asking whoever changed one to
 * remember the other. Nobody did, it went stale, and the player kept permission
 * to walk out over ground that was no longer under them. `city/radius.ts` was
 * cut out of `Scene.tsx` to stop that.
 *
 * The client has since asked for the empty ground to go and for the land to
 * end in a natural edge, neither of which a square about the rain tree can do,
 * so the land has its own centre and its own shoreline — derived in
 * `city/extent.ts` from the footprints the festival modules publish. This is
 * its BOUNDING BOX: exact as an outer bound, and the right thing for the
 * cheap rejects the callers use it for. `onLand` below is the real boundary.
 */
export const LAND_SQUARE = {
  minX: LAND_OUTER.minX,
  maxX: LAND_OUTER.maxX,
  minZ: LAND_OUTER.minZ,
  maxZ: LAND_OUTER.maxZ,
} as const

/**
 * The real boundary: is there ground here?
 *
 * Re-exported rather than reimplemented, and it is what `playerNav`'s
 * `standable` and the crowd's `standingSurfaceY` must ask. `LAND_SQUARE` above
 * is its bounding box and will say yes to a strip of open sea off each shore;
 * that was harmless while the two were the same shape and is not any more.
 */
export { onLand } from '../city/extent'

/**
 * How far the land reaches from the tree. Kept for the terrain's survey clip.
 * Not a boundary — see `city/radius.ts`.
 */
export const LAND_RADIUS = CITY_RADIUS

/**
 * Where the player may go.
 *
 * Sized to the festival and nothing more, which is also what was asked for:
 * the DJ rig's west face is the western limit, the water the eastern one, the
 * bridge's far approach the northern one, and the southern one is the edge of the
 * terrain square minus 8 m of margin. The promenade is drawn another 300 m
 * south of that line, over ground the terrain does not fill — walking there
 * means walking on a 12 m ribbon suspended over open sea, so the boundary
 * stops short of it. See the report: the fix is to trim `composition.WALKWAY`
 * or widen `CITY_RADIUS`, and then this number follows.
 */
/**
 * Length of each bridge approach, metres, measured from the deck end.
 *
 * Declared up here because BOTH `PLAY_BOUNDS` (whose northern limit is set by
 * where the far approach meets the bank) and `BRIDGE_NAV` below need it, and a `const`
 * is not hoisted: reading `BRIDGE_NAV.approachLength` from `PLAY_BOUNDS` would
 * throw at module init.
 */
const APPROACH_RUN = APPROACH_LENGTH

/** The far side of the bridge: the north approach's foot, world z. */
const NORTH_APPROACH_FOOT = BRIDGE[1] - deckLength(DEFAULT_SPAN) / 2 - APPROACH_RUN

/**
 * The park's placed footprint in WORLD metres, as a box.
 *
 * `PARK` is published in the Veli survey frame, so this is that box carried
 * over by the same single offset everything else in this file uses. It exists
 * because `PLAY_BOUNDS` below has to reach far enough up-frame to hold a park
 * that is now on the FAR bank of the canal.
 */
const PARK_WORLD_BOX = (() => {
  const near = veliToWorld(PARK.west, PARK.north)
  const far = veliToWorld(PARK.eastApprox, PARK.south)
  return {
    minX: Math.min(near[0], far[0]),
    maxX: Math.max(near[0], far[0]),
    minZ: Math.min(near[1], far[1]),
    maxZ: Math.max(near[1], far[1]),
  }
})()

/**
 * The DJ setup's placed footprint in WORLD metres, as a box: the rig, the
 * dance floor, the clear lane out of the bridge and the stall aprons.
 *
 * Same job as `PARK_WORLD_BOX` and for the same reason — the setup is on the
 * FAR bank of the canal now, further up-frame than the bridge's own approach
 * foot, so `PLAY_BOUNDS` has to reach past it or the player walks over the
 * crossing and is stopped dead with the crowd still ahead of them.
 */
const DJ_WORLD_BOX = (() => {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  const take = (x: number, z: number) => {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const corners = veliToWorld(RIG_FOOTPRINT.minX, RIG_FOOTPRINT.minZ)
  take(corners[0], corners[1])
  const far = veliToWorld(RIG_FOOTPRINT.maxX, RIG_FOOTPRINT.maxZ)
  take(far[0], far[1])
  for (const ring of [DANCE_ZONE_POLYGON, BRIDGE_LANE, ...STALL_APRONS]) {
    for (const [x, z] of ring) {
      const w = veliToWorld(x, z)
      take(w[0], w[1])
    }
  }
  return { minX, maxX, minZ, maxZ }
})()

/** Ground kept past the boundary fence's outermost post, metres. */
const FENCE_WALK_ROOM = 1.5

export const PLAY_BOUNDS = {
  /**
   * -100, which used to be "22 m clear west of the DJ rig's west face at
   * x = -77.3". The rig has crossed the canal to Party Side and its west face
   * is nowhere near here any more, so this number no longer has that
   * derivation. It is NOT shrunk to follow: it is the western limit of Tree
   * Side's open ground, which is another owner's, and tightening a boundary
   * because the thing it was measured from left is how you strand whatever
   * moved in afterwards. `DJ_WORLD_BOX` below is what holds the setup now.
   */
  minX: Math.min(
    Math.max(-100, LAND_SQUARE.minX + 8),
    // ...or out to just past the boundary fence (`fence/plan.ts`), so the
    // player is stopped BY the fence and not by an invisible line in front of
    // it. A min, so shrinking the fence never pulls this inside -100.
    Math.max(FENCE_REACH.minX - FENCE_WALK_ROOM, LAND_SQUARE.minX + 8),
  ),
  /**
   * Past the water's edge; the water itself stops you sooner.
   *
   * Was a flat 136, which is now 4 m PAST the east shore — the land has its own
   * extent since `city/extent.ts` landed and no longer reaches x = 148. Both
   * horizontal limits are clamped into the land the same way the vertical ones
   * always were, keeping the same 8 m of margin. They are clamps and not
   * replacements: when the land is wider than the play area, the play area is
   * still what it was.
   */
  maxX: Math.min(136, LAND_SQUARE.maxX - 8),
  /**
   * The far side of the crossing — far enough to hold the park, which is now
   * ON IT.
   *
   * This used to be "12 m clear of the bridge's north approach foot", which
   * was right while Land 2 held nothing but a ramp. The play park has since
   * moved across the canal and reaches about 65 m further up-frame than that
   * line, so the old limit would have stopped the player dead a dozen metres
   * past the bridge with the park's gate still ahead of them.
   *
   * DERIVED three ways and the furthest wins, clamped to ground that exists:
   * the old approach-foot margin, the park's own footprint plus 4 m of
   * walking room outside its hedge, and `LAND_SQUARE` less the same 8 m of
   * margin `maxZ` keeps at the other end. Nothing here is a copied literal —
   * that is the whole reason the move did not have to touch this number twice.
   */
  minZ: Math.min(
    NORTH_APPROACH_FOOT - 12,
    Math.max(PARK_WORLD_BOX.minZ - 4, LAND_SQUARE.minZ + 8),
    // And the DJ setup, which is now the furthest-up-frame thing on the site:
    // behind the deck there is still the banner, the cases and the generator,
    // so 6 m rather than the park's 4. Clamped to ground that exists, exactly
    // as the park's term is.
    Math.max(DJ_WORLD_BOX.minZ - 6, LAND_SQUARE.minZ + 8),
    // And the boundary fence behind Party Side, for the same reason as `minX`.
    Math.max(FENCE_REACH.minZ - FENCE_WALK_ROOM, LAND_SQUARE.minZ + 8),
  ),
  /** `LAND_SQUARE.maxZ` less 8 m. */
  maxZ: LAND_SQUARE.maxZ - 8,
} as const

/* -------------------------------------------------------------- bridge --- */

/**
 * The Rainbow Bridge, as navigation sees it: a STAIR OF 37 STEPS WITH A
 * LANDING HALFWAY up from the promenade at each end, a wide lens-shaped deck
 * 6.475 m above the walkway over the canal (fixed, high enough for every
 * trip boat to pass under: `RAINBOW_BRIDGE_CLEARANCE`), and a level paved forecourt between the foot of
 * each flight and the promenade. See `marine/bridge/bridgeGeometry` for the
 * real bridge's measurements and where each came from.
 *
 * THE DECK IS NO LONGER FLUSH. It used to be pinned level with the promenade;
 * the real bridge is climbed, and so is this one. `deckY` is 6.475 m, every
 * riser 0.175 m (under the body's 0.20 m step-down limit, so walking down the
 * flight never leaves the ground), and the walking surface is published as
 * exact treads by `bridgeHeightAt` below, not as a ramp.
 *
 * The contract keeps its old shape because the overlook, the crowd, the audio
 * and the camera all read it: `halfWidth` is now the clear half-width of the
 * FLIGHTS (2.7 m — the 5.4 m stair, widened from the real 3.0 m), which is
 * the narrowest part of the
 * crossing and the corridor every route uses; the deck itself is wider (up to
 * 10 m) and `bridgeHeightAt` answers for all of it.
 *
 * FRAME. The scene mounts the bridge at `BRIDGE` turned a quarter turn about
 * Y, so bridge-local +x (along the deck) is world -z and local +z (across) is
 * world +x. `bridgeLocal` below is that transform, once.
 */
export const BRIDGE_NAV = {
  /** Deck centre in world metres — `composition.BRIDGE`, on the walkway path. */
  x: BRIDGE[0],
  z: BRIDGE[1],
  /** Walking surface on the deck, WORLD y: 6.475 m, 37 risers of 0.175. */
  deckY: DECK_WORLD_Y,
  /** Half the clear width of the flights (and of the corridor), along world x. */
  halfWidth: STAIR_CLEAR_HALF_WIDTH,
  /** Half the deck plate's length, along world z. Span plus both bank seats. */
  halfLength: deckLength(DEFAULT_SPAN) / 2,
  /**
   * Each approach, from the deck end: the 10.65 m stair (two flights and a
   * landing), then the level
   * forecourt, 12 m in all — the figure `composition.ts` reserves when it
   * stops paving the promenade.
   */
  approachLength: APPROACH_RUN,
  /** Horizontal length of each flight, from the deck end. */
  stairRun: STAIR_RUN,
  /**
   * The open stretch of each approach, metres past the deck end: the level
   * forecourt, where nothing is railed. `marine/overlook` cuts its runs from it.
   */
  gate: APPROACH_GATE,
} as const

/** The two approach feet, where the forecourt meets the promenade. */
export const BRIDGE_APPROACH_FEET = {
  south: BRIDGE_NAV.z + BRIDGE_NAV.halfLength + BRIDGE_NAV.approachLength,
  north: BRIDGE_NAV.z - BRIDGE_NAV.halfLength - BRIDGE_NAV.approachLength,
} as const

/** Bridge-local (x along the deck, z across) to world (x, z). */
function bridgeToWorld(lx: number, lz: number): Vec2 {
  return [BRIDGE_NAV.x + lz, BRIDGE_NAV.z - lx]
}

const BRIDGE_DIMS = resolveDims()

/**
 * Walking height on the bridge, WORLD y, or `null` where the bridge is not
 * underfoot: the deck (6.475), the 36 treads of each stair (one the landing), and 0 on the level
 * forecourts. Lateral limits are the rail lines, so a rail stands on the
 * surface it guards and the camera's table plants it at the right height.
 *
 * Under the deck's narrow ends, over the bank, this answers DECK height —
 * which is right, because the abutment walls there are solid (a body on the
 * bank cannot get in under them) and the 2D solid table cannot describe a
 * walk-under anyway.
 */
export function bridgeHeightAt(x: number, z: number): number | null {
  // The Thoppumpady Bridge over the canal's west end (`bridges/thoppumpady`):
  // its own ramps and deck, a 4-compare reject anywhere else.
  const thoppumpady = thoppumpadyHeightAt(x, z)
  if (thoppumpady !== null) return thoppumpady
  // Cheap reject: outside the whole structure's box.
  const along = BRIDGE_NAV.z - z
  const across = x - BRIDGE_NAV.x
  if (Math.abs(along) > BRIDGE_NAV.halfLength + BRIDGE_NAV.approachLength) return null
  if (Math.abs(across) > 6) return null
  const local = bridgeSurfaceY(BRIDGE_DIMS, along, across)
  if (local === null) {
    // The overlook publishes no bays any more (the deck is the viewing
    // platform), but its contract is still asked, so it can add some back.
    return overlookDeckHeightAt(BRIDGE_NAV, x, z)
  }
  // The deck is FIXED (no lifting span): high enough for every trip boat.
  return local - BANK_Y
}

/**
 * True inside the bridge's walking footprint — the corridor of the flights and
 * forecourts end to end, plus the deck's lens — `pad` metres grown.
 */
export function inBridgeCorridor(x: number, z: number, pad = 0): boolean {
  const along = Math.abs(z - BRIDGE_NAV.z)
  if (along > BRIDGE_NAV.halfLength + BRIDGE_NAV.approachLength + pad) return false
  const across = Math.abs(x - BRIDGE_NAV.x)
  if (across <= BRIDGE_NAV.halfWidth + pad) return true
  return along <= BRIDGE_NAV.halfLength && across <= deckRailZ(along) + pad
}

/** Metres a thinned collider line may stray from the drawn one. */
const RAIL_SIMPLIFY = 0.02

/**
 * The fewest points of `line` (ends always kept) such that every dropped
 * point lies within `tolerance` of the chord that replaces it. Greedy: from
 * each kept point, reach as far along the line as the tolerance allows.
 */
export function simplifyPolyline(
  line: readonly (readonly [number, number])[],
  tolerance: number,
): (readonly [number, number])[] {
  if (line.length <= 2) return line.slice()
  const out: (readonly [number, number])[] = [line[0]]
  let start = 0
  while (start < line.length - 1) {
    let end = start + 1
    for (let next = start + 2; next < line.length; next++) {
      const ax = line[start][0]
      const az = line[start][1]
      const dx = line[next][0] - ax
      const dz = line[next][1] - az
      const len = Math.hypot(dx, dz) || 1
      let fits = true
      for (let k = start + 1; k < next; k++) {
        const off = Math.abs((line[k][0] - ax) * dz - (line[k][1] - az) * dx) / len
        if (off > tolerance) {
          fits = false
          break
        }
      }
      if (!fits) break
      end = next
    }
    out.push(line[end])
    start = end
  }
  return out
}

/** Every solid the bridge puts in a body's way, world frame. */
function bridgeSolids(out: Solid[]): void {
  // The rail lines: stair walls, the narrow deck over the bank seats and the
  // lens edge over the water. From the foot of one flight to the foot of the
  // other, both sides; open past the feet, where the forecourt is.
  // The drawn rail is sampled every 0.25 m so it looks round; a collider does
  // not need that, and every extra capsule is paid for on every collision
  // query near the bridge. So each line is thinned to the fewest points that
  // stay within RAIL_SIMPLIFY of the drawn curve (2 cm on a 36 m radius is a
  // chord of about 2.4 m), straights collapse to their ends.
  for (const line of railPolylines()) {
    const kept = simplifyPolyline(line, RAIL_SIMPLIFY)
    for (let i = 0; i + 1 < kept.length; i += 1) {
      const a = bridgeToWorld(kept[i][0], kept[i][1])
      const b = bridgeToWorld(kept[i + 1][0], kept[i + 1][1])
      /*
       * THE STAIR WALLS are published WHOLE, deck end to foot, not chopped to
       * MAX_RUN. The flight's side wall is solid concrete from the walkway up
       * to its handrail, and the camera's table (`avatar/camera/worldObstacles`)
       * bands a run from the LOWEST floor along it to the highest plus the
       * rail: one run per flight therefore reaches from the promenade (0 at
       * the foot) to over the deck rail -- the whole wall. Chopped, the upper
       * half's band started at the landing (3.3 m) and a lens swung in from
       * the promenade beside the 6.5 m stair passed UNDER it, through the
       * stair, and was then lifted by the floor clamp into the handrail. The
       * run is straight and axis-aligned, so its broadphase box stays tight.
       */
      const stairWall =
        Math.min(Math.abs(kept[i][0]), Math.abs(kept[i + 1][0])) >= BRIDGE_NAV.halfLength - 1e-6
      if (stairWall) out.push({ kind: 'capsule', tag: 'railing', ax: a[0], az: a[1], bx: b[0], bz: b[1], r: 0.1 })
      else pushRun(out, 'railing', a[0], a[1], b[0], b[1], 0.1)
    }
  }
  // The four arch legs where they come down to the walkway, and their footings.
  for (const leg of archLegCapsules(BRIDGE_DIMS)) {
    const a = bridgeToWorld(leg.ax, leg.az)
    const b = bridgeToWorld(leg.bx, leg.bz)
    pushRun(out, 'wall', a[0], a[1], b[0], b[1], leg.r)
    out.push({ kind: 'box', tag: 'wall', x: a[0], z: a[1], hu: ARCH_PLINTH_HALF, hv: ARCH_PLINTH_HALF, cu: 1, su: 0 })
  }
  // The kiosk beside the foot of the south flight.
  {
    const k = BRIDGE_KIOSK
    const c = bridgeToWorld((k.x0 + k.x1) / 2, (k.z0 + k.z1) / 2)
    out.push({
      kind: 'box',
      tag: 'stall',
      x: c[0],
      z: c[1],
      hu: Math.abs(k.z1 - k.z0) / 2,
      hv: Math.abs(k.x1 - k.x0) / 2,
      cu: 1,
      su: 0,
    })
  }
}

/* --------------------------------------------------------------- jetty --- */

/**
 * The jetty, as navigation sees it: the counterpart of `BRIDGE_NAV`, and the
 * answer to the one thing that made the pier unreachable — it was not a
 * standing surface at all, so `groundAt` read "over water" and refused to let
 * the player walk out onto a structure that was drawn right there.
 *
 * Unlike the bridge this needs no approach at the shore: the deck is deliberately
 * at the promenade's own level (`DECK_Y`, see `jettySite.ts` for why), so the
 * join is a zero step. The only slope on it is the gangway down to the
 * pontoon, and `jettyHeightAt` owns that.
 *
 * The numbers are not copied — they are the jetty module's own, re-exported so
 * that `playerNav` has one place to import its world from.
 */
export const JETTY_NAV = {
  /** Shore root in world metres: `composition.JETTY[0]`, on the promenade kerb. */
  x: JETTY_AXIS.rootX,
  z: JETTY_AXIS.rootZ,
  /** Unit direction from root to head. */
  ux: JETTY_AXIS.ux,
  uz: JETTY_AXIS.uz,
  /** Surveyed deck length, metres. */
  length: JETTY_AXIS.length,
  /** Walking surface of forecourt, deck and head — flush with the promenade. */
  deckY: JETTY_DECK_Y,
  /** Walking surface of the floating pontoon. */
  pontoonY: PONTOON_Y,
} as const

export { inJettyFootprint, jettyHeightAt }

/**
 * The Kochi Water Metro terminal, the second pier (`marine/watermetro`). Same
 * deal as the jetty: flush hall and walkway, a gangway, a floating pontoon, and
 * its own height function that `playerNav.groundAt` asks before the water.
 */
export { inWaterMetroFootprint, waterMetroHeightAt }

/**
 * The beach on Party Side's east shore (`beach/plan.ts`): its sand slope and
 * the roped swim zone, where the walking surface runs down under the water.
 * `playerNav.groundAt` asks it before the water, like the two piers.
 */
export { beachHeightAt }

/*
 * THERE IS NO SECOND JETTY. `marine/boatjetty`, the small landing that stood
 * at the bridge foot, was merged into the pier above: one gate, one gap in the
 * promenade railing, one set of berths. Navigation used to re-export
 * `boatJettyHeightAt` / `inBoatJettyFootprint` here for `playerNav.groundAt`;
 * both are gone with the module, and the pier's own pair now answers for the
 * structure that stands where it stood.
 */

/* --------------------------------------------------------------- water --- */

/**
 * Every water body in the composed scene, as closed rings in world metres.
 *
 * `Backwaters` is mounted with exactly these two polygons. The surveyed water
 * in `data/marine-drive-layout.json` that the terrain also paints is either
 * outside the land square or inside these two — checked, not assumed.
 */
export const WATER_RINGS: readonly (readonly Vec2[])[] = [
  OPEN_WATER.map((p) => [p[0], p[1]] as Vec2),
  CHANNEL.map((p) => [p[0], p[1]] as Vec2),
]

/**
 * Bounding box per ring, so the common case — anywhere on the festival side of
 * the world — costs four compares instead of fifteen polygon edges. `inWater`
 * runs inside `groundAt`, which runs every frame.
 */
const RING_BOUNDS = WATER_RINGS.map((ring) => {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of ring) {
    if (p[0] < minX) minX = p[0]
    if (p[0] > maxX) maxX = p[0]
    if (p[1] < minZ) minZ = p[1]
    if (p[1] > maxZ) maxZ = p[1]
  }
  return { minX, maxX, minZ, maxZ }
})

/** Even-odd test against one ring. */
function inRing(ring: readonly Vec2[], x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]
    const b = ring[i]
    if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) {
      inside = !inside
    }
  }
  return inside
}

/** True over open water — the channel or the backwaters. */
export function inWater(x: number, z: number): boolean {
  for (let i = 0; i < WATER_RINGS.length; i += 1) {
    const b = RING_BOUNDS[i]
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue
    if (inRing(WATER_RINGS[i], x, z)) return true
  }
  return false
}

/* -------------------------------------------------------------- solids --- */

/** What a solid is, for footstep audio, debug colour and bug reports. */
export type SolidTag =
  | 'wall'
  | 'trunk'
  | 'rig'
  | 'speaker'
  | 'barricade'
  | 'stall'
  | 'fort'
  | 'canopy-post'
  | 'equipment'
  | 'bench'
  | 'lamp'
  | 'palm'
  | 'railing'
  | 'shore'
  /** A shrub mass: the park's verge and lawn planting. */
  | 'shrub'
  /** An ornamental tree: its trunk, or its foliage where it hangs to body height. */
  | 'tree'
  /** The main stage's deck and towers. */
  | 'stage'
  /** The Pappanji's feet. */
  | 'effigy'
  /** The wooden boundary fence round each land (`fence/plan.ts`). */
  | 'fence'

export const SOLID_TAGS: readonly SolidTag[] = [
  'wall',
  'trunk',
  'rig',
  'speaker',
  'barricade',
  'stall',
  'fort',
  'canopy-post',
  'equipment',
  'bench',
  'lamp',
  'palm',
  'railing',
  'shore',
  'shrub',
  'tree',
  'stage',
  'effigy',
  'fence',
]

/**
 * One solid thing, in plan.
 *
 * All three shapes are convex and have a closed-form nearest point, which is
 * what makes depenetration a handful of flops rather than an iteration. There
 * is no vertical extent on purpose: see the file header — anything you can
 * walk under contributes only the parts that reach the ground.
 */
export type Solid =
  /** A post, a trunk, a speaker stack. */
  | { kind: 'circle'; tag: SolidTag; x: number; z: number; r: number }
  /** A wall run, a railing, a shore line. `r` is half its thickness. */
  | { kind: 'capsule'; tag: SolidTag; ax: number; az: number; bx: number; bz: number; r: number }
  /**
   * An oriented footprint. `(cu, su)` is the unit direction of the box's local
   * +u axis; +v is `(-su, cu)`. `hu`/`hv` are half extents along each.
   */
  | {
      kind: 'box'
      tag: SolidTag
      x: number
      z: number
      hu: number
      hv: number
      cu: number
      su: number
    }

/**
 * Longest capsule this module emits.
 *
 * The park's compound wall is 160 m down one side. As ONE capsule its bounding
 * box covers a quarter of the broadphase grid and every query near the park
 * pays for it; chopped into 6 m runs it touches two cells and nothing else.
 * 6 m is a little over the grid's cell size, which is the sweet spot — shorter
 * buys nothing and multiplies the solid count.
 */
const MAX_RUN = 6

function pushRun(
  out: Solid[],
  tag: SolidTag,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  r: number,
  skip?: (mx: number, mz: number) => boolean,
): void {
  const length = Math.hypot(bx - ax, bz - az)
  if (length < 1e-6) return
  const parts = Math.max(1, Math.ceil(length / MAX_RUN))
  for (let i = 0; i < parts; i += 1) {
    const t0 = i / parts
    const t1 = (i + 1) / parts
    const x0 = ax + (bx - ax) * t0
    const z0 = az + (bz - az) * t0
    const x1 = ax + (bx - ax) * t1
    const z1 = az + (bz - az) * t1
    if (skip && skip((x0 + x1) / 2, (z0 + z1) / 2)) continue
    out.push({ kind: 'capsule', tag, ax: x0, az: z0, bx: x1, bz: z1, r })
  }
}

/**
 * An oriented box from a rectangle in a piece's OWN LOCAL FRAME — the frame
 * `FORT.obstacles` and `PlayEquipment`'s builders are written in, where the
 * origin is the piece's centre. The piece's world position and yaw are applied
 * here, once, so a caller never adds `piece.x` itself.
 */
function pieceBox(
  out: Solid[],
  tag: SolidTag,
  piece: { x: number; z: number; yaw: number },
  lx0: number,
  lz0: number,
  lx1: number,
  lz1: number,
): void {
  // `site.toWorld` is x' = lx cos + lz sin, z' = -lx sin + lz cos, so local +x
  // points along world (cos, -sin). One convention, taken from the renderer.
  const cos = Math.cos(piece.yaw)
  const sin = Math.sin(piece.yaw)
  const lcx = (lx0 + lx1) / 2
  const lcz = (lz0 + lz1) / 2
  const world = veliToWorld(
    piece.x + lcx * cos + lcz * sin,
    piece.z - lcx * sin + lcz * cos,
  )
  out.push({
    kind: 'box',
    tag,
    x: world[0],
    z: world[1],
    hu: Math.abs(lx1 - lx0) / 2,
    hv: Math.abs(lz1 - lz0) / 2,
    cu: cos,
    su: -sin,
  })
}

/* ------------------------------------------------------------ the park --- */

/*
 * THE PARK HAS A BOUNDARY AGAIN — a clipped hedge, on the client's newer
 * written request for a "boundary wall or hedge" with a main gate facing the
 * bridge. The compound wall that was deleted on "accessible freely from
 * everywhere" is NOT coming back wholesale: the hedge is broken at every one
 * of the ten places a path meets the edge, so the park is still enterable from
 * all four sides.
 *
 * NOTHING HERE DECIDES WHERE THE GAPS ARE. `park/site.hedgeRuns()` returns the
 * runs that are actually planted, and the renderer builds its hedge from the
 * same call, so a gap in the planting and a gap in the collision are the same
 * gap by construction. That is the one invariant worth having here: the park
 * spent a cycle with a wall the renderer drew and the raster did not know
 * about, and then a cycle with the reverse.
 */
function hedgeSolids(out: Solid[]): void {
  for (const run of hedgeRuns()) {
    const a = veliToWorld(run.from[0], run.from[1])
    const b = veliToWorld(run.to[0], run.to[1])
    pushRun(out, 'wall', a[0], a[1], b[0], b[1], HEDGE.thickness / 2)
  }

  // The gate's two piers. The opening between them is clear: a 5.2 m gateway
  // with a 0.35 m body walking through it has 2.2 m either side.
  const cos = Math.cos(GATE.into)
  const sin = Math.sin(GATE.into)
  const half = GATE.width / 2 + GATE.pier / 2
  for (const side of [-1, 1]) {
    const pier = veliToWorld(
      GATE.at[0] - sin * half * side,
      GATE.at[1] + cos * half * side,
    )
    out.push({
      kind: 'box',
      tag: 'wall',
      x: pier[0],
      z: pier[1],
      hu: GATE.pier / 2,
      hv: GATE.pier / 2,
      cu: cos,
      su: sin,
    })
  }
}

/**
 * Plan footprint of one piece of play equipment.
 *
 * Measured off `PlayEquipment.tsx`'s own builders rather than guessed, and
 * deliberately TIGHT: a generous envelope round twelve pieces walls off the
 * paths between them, which is worse than a player brushing a swing chain.
 *
 * The swing bays are solid even though you could physically walk between the
 * two A-frames. A player standing in a bay has a seat swinging through their
 * chest, which is the same class of wrong as standing inside a tree.
 */
function equipmentSolids(out: Solid[], piece: EquipmentPiece): void {
  switch (piece.kind) {
    case 'structure':
      // The fort. Exactly the three rectangles `distanceToFort` measures to,
      // and in the same LOCAL frame they are published in — `pieceBox` puts
      // them in the world.
      for (const [x0, z0, x1, z1] of FORT.obstacles) {
        pieceBox(out, 'fort', piece, x0, z0, x1, z1)
      }
      break
    case 'swings': {
      const spacing = piece.toddler ? 1.45 : 1.8
      const barHeight = piece.size + 0.42
      const halfSpan = ((piece.bays - 1) * spacing) / 2
      const legSpread = barHeight * 0.45
      pieceBox(
        out,
        'equipment',
        piece,
        -halfSpan - 0.47,
        -legSpread - 0.1,
        halfSpan + 0.47,
        legSpread + 0.1,
      )
      break
    }
    case 'slide': {
      // Tower with its ladder, then the chute running out along local +x.
      const reach = piece.size * 1.9
      pieceBox(out, 'equipment', piece, -1.35, -0.72, 0.63, 0.72)
      pieceBox(out, 'equipment', piece, 0.6, -0.4, 0.6 + reach, 0.4)
      break
    }
    case 'seesaw':
      pieceBox(out, 'equipment', piece, -piece.size - 0.3, -0.35, piece.size + 0.3, 0.35)
      break
    case 'roundabout': {
      // The spinning deck is 2.2 m in radius (PlayEquipment buildRoundaboutUnit),
      // 0.44 m up: a body must not stand in it. `size / 2` was 1.25 m, which
      // let a walker stand a metre inside the deck's rim.
      const world = veliToWorld(piece.x, piece.z)
      out.push({ kind: 'circle', tag: 'equipment', x: world[0], z: world[1], r: 2.25 })
      break
    }
    case 'climber':
      pieceBox(out, 'equipment', piece, -piece.size * 0.9, -piece.size * 0.7, piece.size * 0.9, piece.size * 0.7)
      break
    case 'rockers': {
      // One little cut-out horse per bay, 2.5 m apart along the local x axis
      // (PlayEquipment buildRockerBases; it was 1.3 here, so the outer
      // horses stood outside their own colliders).
      const cos = Math.cos(piece.yaw)
      const sin = Math.sin(piece.yaw)
      const half = ((piece.bays - 1) * 2.5) / 2
      for (let i = 0; i < piece.bays; i += 1) {
        const lx = -half + i * 2.5
        const world = veliToWorld(piece.x + lx * cos, piece.z - lx * sin)
        out.push({ kind: 'circle', tag: 'equipment', x: world[0], z: world[1], r: 0.55 })
      }
      break
    }
    case 'sandpit':
      // Sand is a SURFACE, not an obstacle. Children sit in it.
      break
  }
}

/**
 * THE REST OF THE PARK'S GROUND: what used to be scenery a body walked through.
 *
 * The planting was the reported bug — a visitor stood inside a 1.7 m shrub on
 * the lawn by the walkway with only their head above it — and the cause was
 * simply that it was never in this table: the scatter lived inside the
 * renderer's `useMemo`, so nothing here could know where a shrub was. It is a
 * published plan now (`park/planting.ts`), drawn and collided from the same
 * placements, so this is a read like every other block in this file.
 *
 * Every footprint is sized to what the thing puts at BODY height (0.15-1.75 m):
 * a shrub its foliage, a round-crowned tree whose crown hangs low its crown, an
 * Ashoka column its cone where the cone comes down to the shoulder, and a palm
 * its trunk. A crown wholly overhead contributes only the trunk under it.
 */
function parkGroundSolids(out: Solid[]): void {
  for (const plant of plantingFootprints()) {
    const at = veliToWorld(plant.x, plant.z)
    out.push({ kind: 'circle', tag: plant.kind, x: at[0], z: at[1], r: plant.r })
  }
  // A bin is a 0.26 m lid on a post: street furniture, tagged with the benches.
  for (const bin of PARK_BINS) {
    const at = veliToWorld(bin[0], bin[1])
    out.push({ kind: 'circle', tag: 'bench', x: at[0], z: at[1], r: BIN_RADIUS })
  }
  // The festoon posts: 0.07 m steel at the foot, with the wire strung between
  // them overhead (which is not solid: it is 3.6 m up).
  //
  // ONLY THE ONES IN THE PARK, which is all of them since the posts were
  // re-laid for the L (`park-water.test.ts` holds that). The guard stays: a
  // stray post must not fence the open maidan.
  for (const post of FESTOON_POSTS) {
    if (!isInsidePark(post.x, post.z)) continue
    const at = veliToWorld(post.x, post.z)
    out.push({ kind: 'circle', tag: 'lamp', x: at[0], z: at[1], r: 0.09 })
  }
  // The two short railing returns in front of the gate piers.
  for (const rail of gateRailReturns()) {
    const at = veliToWorld(rail.x, rail.z)
    out.push({
      kind: 'box',
      tag: 'railing',
      x: at[0],
      z: at[1],
      hu: rail.halfThin + 0.02,
      hv: rail.halfLong,
      cu: rail.cos,
      su: rail.sin,
    })
  }
}

/**
 * The main stage and the Pappanji, both mounted inside the Veli group and both
 * placed by `stage/site.ts` in the Veli frame — so both go through
 * `veliToWorld` here exactly as the group carries them.
 *
 * The effigy is on its island, where the water already keeps a body out; the
 * stage stands on Party Side's open ground west of the DJ, where this box is the only
 * thing that does.
 */
function stageAndEffigySolids(out: Solid[]): void {
  // Deck plus the four towers, which stand 0.65 m outboard of the deck's
  // sides and 0.4 m off its front and back, on 0.3 m base plates. The model is
  // built facing +z at yaw 0, width along local x, so local +x is world
  // (cos yaw, -sin yaw) — the convention `pieceBox` uses.
  const at = veliToWorld(STAGE_SITE[0], STAGE_SITE[1])
  out.push({
    kind: 'box',
    tag: 'stage',
    x: at[0],
    z: at[1],
    hu: STAGE_WIDTH / 2 + 0.65 + 0.15,
    hv: STAGE_DEPTH / 2 + 0.4 + 0.15,
    cu: Math.cos(STAGE_SITE_YAW),
    su: -Math.sin(STAGE_SITE_YAW),
  })
  const feet = veliToWorld(PAPPANJI_SITE[0], PAPPANJI_SITE[1])
  out.push({ kind: 'circle', tag: 'effigy', x: feet[0], z: feet[1], r: EFFIGY_SITE.baseRadius + 0.1 })
}

/* ------------------------------------------------------------ assembly --- */

/** Walkway ribbon geometry, memoised — it is the same build the scene does. */
let ribbonCache: ReturnType<typeof buildRibbon> | null = null

function walkwayRibbon(): ReturnType<typeof buildRibbon> {
  if (!ribbonCache) {
    ribbonCache = buildRibbon(
      WALKWAY.map((p) => [p[0], p[1]] as Vec2),
      12,
      // `Walkway.tsx`'s own STATION_STEP. Matching it matters: the furniture
      // is spaced by station index, so a different step moves every lamp.
      2,
    )
  }
  return ribbonCache
}

/**
 * Everything solid in the festival, world metres.
 *
 * Built once. Allocating a few hundred small objects here is fine — they are
 * flattened into typed arrays by `playerNav` and then thrown away.
 */
export function buildFestivalSolids(): Solid[] {
  const out: Solid[] = []

  /* --- the rain tree ------------------------------------------------- */
  // The crown is 34.6 m across and hangs 6.97 m up: it is shade, not a wall.
  // Only the trunk and its buttress roots are solid.
  out.push({ kind: 'circle', tag: 'trunk', x: RAIN_TREE[0], z: RAIN_TREE[1], r: TREE.trunkKeepOut })

  /* --- the park ------------------------------------------------------- */
  // The boundary hedge and its gate piers, then everything that stands on the
  // ground inside them.
  hedgeSolids(out)
  for (const piece of EQUIPMENT) equipmentSolids(out, piece)
  for (const canopy of CANOPIES) {
    // Posts stand on a 0.74 x radius ring, `sides` of them, the first half a
    // sector round. Same formula as `structures.buildCanopy` — the roof above
    // them is not solid and `distanceToCanopy` must not be used as a keep-out.
    const ring = canopy.radius * 0.74
    for (let i = 0; i < canopy.sides; i += 1) {
      const angle = (i / canopy.sides) * Math.PI * 2 + Math.PI / canopy.sides
      const world = veliToWorld(canopy.x + Math.cos(angle) * ring, canopy.z + Math.sin(angle) * ring)
      out.push({ kind: 'circle', tag: 'canopy-post', x: world[0], z: world[1], r: 0.14 })
    }
  }
  // The park's own posts and the street lamps on the walk up from the bridge.
  for (const lamp of [...LAMPS, ...APPROACH_LAMPS]) {
    const world = veliToWorld(lamp.x, lamp.z)
    out.push({ kind: 'circle', tag: 'lamp', x: world[0], z: world[1], r: 0.16 })
  }
  for (const bench of BENCHES) {
    // 1.7 m of seat facing `lookAt`; the back is across the line of sight.
    const world = veliToWorld(bench.x, bench.z)
    const look = veliToWorld(bench.lookAt[0], bench.lookAt[1])
    const dx = look[0] - world[0]
    const dz = look[1] - world[1]
    const len = Math.hypot(dx, dz) || 1
    out.push({
      kind: 'box',
      tag: 'bench',
      x: world[0],
      z: world[1],
      hu: 0.3,
      hv: 0.85,
      cu: dx / len,
      su: dz / len,
    })
  }

  // Everything else that stands on the park's ground: the planting, the bins,
  // the festoon posts and the railing returns at the gate.
  parkGroundSolids(out)

  /* --- the main stage and the Pappanji -------------------------------- */
  stageAndEffigySolids(out)

  /* --- the DJ rig ----------------------------------------------------- */
  {
    // The stage is TURNED to face the opening camera (`RIG_YAW` is no longer
    // a quarter turn), so this is the oriented footprint, not its bounding box.
    const at = veliToWorld(RIG_FOOTPRINT_OBB.x, RIG_FOOTPRINT_OBB.z)
    out.push({
      kind: 'box',
      tag: 'rig',
      x: at[0],
      z: at[1],
      hu: RIG_FOOTPRINT_OBB.hu,
      hv: RIG_FOOTPRINT_OBB.hv,
      cu: RIG_FOOTPRINT_OBB.cu,
      su: RIG_FOOTPRINT_OBB.su,
    })
  }
  for (const stack of SPEAKER_STACKS) {
    const world = veliToWorld(stack[0], stack[1])
    out.push({ kind: 'circle', tag: 'speaker', x: world[0], z: world[1], r: 1.2 })
  }
  // The two 25 m speaker towers either side of the wall (veli/dj/speakerSite.ts).
  for (const tower of SPEAKER_TOWER_OBBS) {
    const at = veliToWorld(tower.x, tower.z)
    out.push({ kind: 'box', tag: 'speaker', x: at[0], z: at[1], hu: tower.hu, hv: tower.hv, cu: tower.cu, su: tower.su })
  }
  {
    const a = veliToWorld(BARRIER_LINE[0][0], BARRIER_LINE[0][1])
    const b = veliToWorld(BARRIER_LINE[1][0], BARRIER_LINE[1][1])
    pushRun(out, 'barricade', a[0], a[1], b[0], b[1], 0.12)
  }

  /* --- the stalls ----------------------------------------------------- */
  // `stallSites()` with the scene's own default rings and seed, so the eleven
  // under the tree land exactly where `Stalls` draws them. The Parade Ground
  // ring is 1.6 km north and falls outside the play bounds, where it is
  // dropped rather than carried.
  for (const site of stallSites()) {
    const world = veliToWorld(site.position.x, site.position.z)
    if (
      world[0] < PLAY_BOUNDS.minX ||
      world[0] > PLAY_BOUNDS.maxX ||
      world[1] < PLAY_BOUNDS.minZ ||
      world[1] > PLAY_BOUNDS.maxZ
    ) {
      continue
    }
    // 2.6 x 1.8 of counter and poles. `yaw` turns the counter towards the
    // tree; the stall's width lies across that direction.
    out.push({
      kind: 'box',
      tag: 'stall',
      x: world[0],
      z: world[1],
      hu: 1.3,
      hv: 0.9,
      cu: Math.cos(site.yaw),
      su: -Math.sin(site.yaw),
    })
  }
  // The back sheets strung across the pole gaps inside a run (see
  // `runBackSeams`): on the ring those gaps are wedges a body jams in, so the
  // cloth you can see across them is what stops you.
  for (const seam of runBackSeams(stallSites())) {
    const a = veliToWorld(seam.ax, seam.az)
    const b = veliToWorld(seam.bx, seam.bz)
    if (a[0] < PLAY_BOUNDS.minX || a[0] > PLAY_BOUNDS.maxX) continue
    if (a[1] < PLAY_BOUNDS.minZ || a[1] > PLAY_BOUNDS.maxZ) continue
    pushRun(out, 'stall', a[0], a[1], b[0], b[1], 0.06)
  }

  /* --- the promenade -------------------------------------------------- */
  {
    const ribbon = walkwayRibbon()
    // With the renderer's own gate predicate, so a lamp the scene leaves out of
    // a pier's gateway is not a solid here either.
    const furniture = buildFurniture(ribbon, 12, 'right', 20261231, (x, z) =>
      inJettyFootprint(x, z, 1) || inWaterMetroFootprint(x, z, 1),
    )
    for (const lamp of furniture.lampPosts) {
      out.push({ kind: 'circle', tag: 'lamp', x: lamp.position[0], z: lamp.position[2], r: 0.17 })
    }
    for (const palm of furniture.palmTrunks) {
      out.push({ kind: 'circle', tag: 'palm', x: palm.position[0], z: palm.position[2], r: 0.3 })
    }
    for (const bench of furniture.benches) {
      out.push({
        kind: 'box',
        tag: 'bench',
        x: bench.position[0],
        z: bench.position[2],
        hu: 0.85,
        hv: 0.3,
        cu: Math.cos(bench.yaw),
        su: -Math.sin(bench.yaw),
      })
    }
    for (const banner of furniture.banners) {
      out.push({ kind: 'circle', tag: 'lamp', x: banner.position[0], z: banner.position[2], r: 0.09 })
    }
    // The sea-wall railing, as a chain along the water edge of the ribbon.
    // `waterSide` is 'right', so the water edge is `ribbon.right`.
    //
    // GAPPED AT THE JETTY, and at the jetty ONLY. The railing runs the whole
    // length of the promenade and the pier's root meets that edge head on, so
    // without this the pier was fenced off from the only path that reaches it.
    // The gate is the forecourt's full width and the deck behind it is at the
    // same y, so this is an opening in a wall, not a hole in a floor.
    //
    // ONE GAP, because there is now ONE JETTY. There used to be a second
    // predicate here for `marine/boatjetty`, the small landing at the bridge
    // foot; the two piers were merged into this one and the module is gone, so
    // the promenade railing closes again over the old far-end position by
    // construction rather than by a patch — move `composition.JETTY` and the
    // opening moves with it, which is exactly what it did.
    //
    // THE GATE IS COARSER THAN THE OPENING, which matters: `pushRun` chops
    // this edge into runs of up to MAX_RUN and drops a whole run when its
    // MIDPOINT lands inside a footprint, so the railing opens up to 3 m
    // further than the gate needs. The pier's forecourt is 12 m wide and
    // absorbs it. The bridge-foot landing's court was 7 m and did not, which
    // is why that module had to publish a `KERB_CLOSURE` run; nothing here
    // needs one now.
    const edge = ribbon.right
    for (let i = 0; i + 1 < edge.length; i += 1) {
      pushRun(out, 'railing', edge[i][0], edge[i][1], edge[i + 1][0], edge[i + 1][1], 0.1, (mx, mz) =>
        // ...and at the Water Metro terminal's gate, the second pier.
        inJettyFootprint(mx, mz, 1) || inWaterMetroFootprint(mx, mz, 1),
      )
    }
    // The clipped hedge on the land side, as the renderer plants it: short
    // planters with wide gaps between them, so the park and the tree's ground
    // are open off the promenade almost everywhere. The SAME predicate the
    // renderer uses (`isHedgePlanted`), imported rather than copied.
    const hedgeOffset = 6 - 1.35
    const stations = ribbon.stations
    for (let i = 0; i + 1 < stations.length; i += 1) {
      if (!isHedgePlanted(stations[i].s)) continue
      const a = ribbonPoint(ribbon, i, hedgeOffset, 6)
      const b = ribbonPoint(ribbon, i + 1, hedgeOffset, 6)
      pushRun(out, 'wall', a[0], a[1], b[0], b[1], 0.55)
    }
    // Geometry built only to be measured. Three keeps no global registry of
    // these, so dropping the references is enough in a browser, but disposing
    // is correct and costs nothing in Node.
    for (const value of Object.values(furniture)) {
      if (value && typeof value === 'object' && 'dispose' in value) {
        ;(value as { dispose: () => void }).dispose()
      }
    }
  }

  /* --- the bridge ----------------------------------------------------- */
  // Stair walls, deck rails, arch legs, the kiosk: see `bridgeSolids`.
  bridgeSolids(out)

  /* --- the bridgehead overlooks --------------------------------------- */
  // Parapets, bench frames, lamps, bins, bollards and planting on the four
  // aprons, plus the three walled sides of each viewing bay. Laid out from
  // BRIDGE_NAV above, so it follows the crossing wherever it moves next.
  for (const solid of overlookSolids(BRIDGE_NAV)) out.push(solid)

  /* --- the Thoppumpady Bridge (bridges/thoppumpady) ------------------- */
  // Both parapets foot to foot, the gate pillars, and the bank re-closed
  // either side of it (the shore line below is opened for the deck).
  for (const solid of thoppumpadySolids()) out.push(solid)

  /* --- the jetty ------------------------------------------------------ */
  {
    // Railings down every open edge, from the jetty module's own (s, t) runs.
    // The deck and the pontoon are 2.4 m and 0.85 m over water respectively
    // and `playerNav` does not model falling, so the edges have to be solid;
    // the two deliberate openings — the shore gate and the gangway mouth — are
    // absences in `JETTY_RAILS`, not special cases here.
    for (const [s0, t0, s1, t1] of JETTY_RAILS) {
      const a = fromJettyFrame(s0, t0)
      const b = fromJettyFrame(s1, t1)
      pushRun(out, 'railing', a[0], a[1], b[0], b[1], RAIL_RADIUS)
    }
    // The open boarding edge across the head's end (the yacht berth): an
    // unseen stop at the lip, solid to a body and open sky to the camera.
    for (const [s0, t0, s1, t1] of JETTY_OPEN_EDGES) {
      const a = fromJettyFrame(s0, t0)
      const b = fromJettyFrame(s1, t1)
      pushRun(out, 'shore', a[0], a[1], b[0], b[1], 0.05)
    }

    // The ticket kiosk. Tagged `stall` because that is what it is: a counter
    // with a person behind it, and it should sound underfoot like the others.
    {
      const centre = fromJettyFrame(KIOSK.s, KIOSK.t)
      const along = fromJettyFrame(1, 0)
      const origin = fromJettyFrame(0, 0)
      out.push({
        kind: 'box',
        tag: 'stall',
        x: centre[0],
        z: centre[1],
        hu: KIOSK.length / 2,
        hv: KIOSK.depth / 2,
        cu: along[0] - origin[0],
        su: along[1] - origin[1],
      })
    }

    // The queue rail in front of the window.
    {
      for (const [s0, t0, s1, t1] of QUEUE_RAILS) {
        const a = fromJettyFrame(s0, t0)
        const b = fromJettyFrame(s1, t1)
        pushRun(out, 'railing', a[0], a[1], b[0], b[1], 0.06)
      }
    }

    for (const bench of JETTY_BENCHES) {
      const at = fromJettyFrame(bench.s, bench.t)
      const look = fromJettyFrame(bench.s, bench.t + bench.faceT)
      const dx = look[0] - at[0]
      const dz = look[1] - at[1]
      const len = Math.hypot(dx, dz) || 1
      out.push({
        kind: 'box',
        tag: 'bench',
        x: at[0],
        z: at[1],
        // The seat is 1.7 m long across the direction it looks in, which is
        // the same convention the park's benches use.
        hu: 0.3,
        hv: 0.85,
        cu: dx / len,
        su: dz / len,
      })
    }
  }

  /* --- the Kochi Water Metro terminal (marine/watermetro) ------------- */
  {
    // Every open edge railed (the shore gate and the zone mouths are absences
    // in `WATER_METRO_RAILS`), the roof posts that stand on those rails, and
    // the ticket counter, fare gates and seats as boxes on the deck.
    for (const [s0, t0, s1, t1] of WATER_METRO_RAILS) {
      const a = fromWaterMetroFrame(s0, t0)
      const b = fromWaterMetroFrame(s1, t1)
      pushRun(out, 'railing', a[0], a[1], b[0], b[1], WM_RAIL_RADIUS)
    }
    // The boarding opening in the pontoon's seaward face: an unseen stop at the lip.
    for (const [s0, t0, s1, t1] of WM_OPEN_EDGES) {
      const a = fromWaterMetroFrame(s0, t0)
      const b = fromWaterMetroFrame(s1, t1)
      pushRun(out, 'shore', a[0], a[1], b[0], b[1], 0.05)
    }
    for (const post of WM_POSTS) {
      out.push({ kind: 'circle', tag: 'canopy-post', x: post.x, z: post.z, r: post.r })
    }
    // +s is due east, so a box's u axis (along s) is world +x.
    const origin = fromWaterMetroFrame(0, 0)
    const along = fromWaterMetroFrame(1, 0)
    for (const piece of WM_BOXES) {
      const at = fromWaterMetroFrame(piece.s, piece.t)
      out.push({
        kind: 'box',
        tag: piece.tag,
        x: at[0],
        z: at[1],
        hu: piece.alongS / 2,
        hv: piece.alongT / 2,
        cu: along[0] - origin[0],
        su: along[1] - origin[1],
      })
    }
  }

  /* --- the boundary fence --------------------------------------------- */
  // Round the dry sides of each land, open at its gate; its ends run into the
  // water so nobody slips round them. Drawn from the same posts by `fence/`.
  for (const solid of fenceSolids()) out.push(solid)

  /* --- the canal railing (marine/bankrail) ---------------------------- */
  // Along every bank with no railing, wall or tetrapods, open at the bridges
  // and the boat landing; its fingerposts' posts too.
  for (const solid of bankRailSolids(BRIDGE_NAV)) out.push(solid)

  /* --- the water's edge ----------------------------------------------- */
  // The shore is a wall like any other, which is what gives walking into the
  // channel the same slide as walking into the park fence instead of a dead
  // stop. Three things are left out of it: runs outside the play bounds, runs
  // that fall inside ANOTHER water ring (the channel and the backwaters share
  // a boundary, and a wall in the middle of the water helps nobody), and the
  // bridge's mouth, which is the one place the shore is meant to be open.
  for (let r = 0; r < WATER_RINGS.length; r += 1) {
    const ring = WATER_RINGS[r]
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j]
      const b = ring[i]
      pushRun(out, 'shore', a[0], a[1], b[0], b[1], 0.05, (mx, mz) => {
        if (
          mx < PLAY_BOUNDS.minX - MAX_RUN ||
          mx > PLAY_BOUNDS.maxX + MAX_RUN ||
          mz < PLAY_BOUNDS.minZ - MAX_RUN ||
          mz > PLAY_BOUNDS.maxZ + MAX_RUN
        ) {
          return true
        }
        if (inBridgeCorridor(mx, mz, 0.6)) return true
        if (inThoppumpadyFootprint(mx, mz, THOPPUMPADY_SHORE_SKIP_PAD)) return true
        // The jetty's forecourt straddles the shoreline: dry land on its
        // landward half, piled deck over the water on its seaward half, one
        // level surface across both. A shore wall through the middle of it
        // would stop the player 2.8 m short of a pier they are standing on.
        if (inJettyFootprint(mx, mz, 1)) return true
        // The Water Metro hall straddles the shore the same way.
        if (inWaterMetroFootprint(mx, mz, 1)) return true
        // The beach: the land runs on down its slope into the swim zone, which
        // is closed by its own rope and dry edges (`beachSolids` below).
        if (beachOpensShore(mx, mz)) return true
        // The boat landing's quay platform at F7, level with the land: the one
        // stretch of the canal's north bank a walker steps straight off.
        if (landingOpensShore(mx, mz)) return true
        for (let k = 0; k < WATER_RINGS.length; k += 1) {
          if (k !== r && inRing(WATER_RINGS[k], mx, mz)) return true
        }
        return false
      })
    }
  }

  /* --- the beach on Party Side (src/world/beach) ----------------------- */
  // The buoy rope, the dry edges of the beach's ends, and the props that
  // stand up. World metres.
  for (const solid of beachSolids()) out.push(solid)

  /* --- the Pappanji boat landing at F7 (marine/trips) ----------------- */
  // Rails on the open-water ends only (the platform's three water sides, the
  // ghat's and the pontoon's two ends, the bank east of the platform), an
  // unseen stop along the open berth face, the bollards and the sign posts.
  for (const solid of landingSolids()) out.push(solid)

  /* --- the wish box on the south bank (src/world/activities) ---------- */
  for (const solid of activitySolids()) out.push(solid)

  /* --- the group-photo frame posts (src/world/photospots) ------------ */
  for (const solid of photoSpotSolids()) out.push(solid)

  /* --- the Santa sleigh display on Tree Side (src/world/santa) -------- */
  // The sleigh's plan, and the reindeer's legs and barrel.
  for (const solid of santaDisplaySolids()) out.push(solid)

  /* --- the I ❤ KOCHI sign on the bridge's Tree Side plaza (src/world/kochisign) - */
  // One box round the KOCHI row; the top row stands on it.
  for (const solid of kochiSignSolids()) out.push(solid)

  /* --- the Flash Tower drop ride in I14 (src/world/flashtower) -------- */
  // Its lattice, the gate rail in front of the seats, the platform's railings and the stair's sides.
  for (const solid of flashTowerSolids()) out.push(solid)

  /* --- the carnival rides west of the maidan (src/world/carnival) ------ */
  // Its fence (open at the arch), the arch towers, poles, lamps, the bumper arena and the carousel.
  for (const solid of carnivalSolids()) out.push(solid)

  /* --- the Columbus pirate-ship swing ride in E13 (src/world/columbus) - */
  // Its fence, the platform's gate rail and railings, the stair and ramp sides, the A-frame feet.
  for (const solid of columbusSolids()) out.push(solid)

  /* --- the Pappanji countdown board at his toes, in the bay (src/world/pappanjiboard) - */
  // One box round its piles, collars, panel and frame.
  for (const solid of pappanjiBoardSolids()) out.push(solid)

  /* --- the backdrop town west of Tree Side's fence (city/backdropTownPlan) - */
  for (const solid of backdropTownSolids()) out.push(solid)

  /* --- the sky-lantern stand on the walkway (src/world/lanterns) ------- */
  out.push({
    kind: 'box',
    tag: 'stall',
    x: LANTERN_STAND.x,
    z: LANTERN_STAND.z,
    hu: LANTERN_STAND.halfX + 0.05,
    hv: LANTERN_STAND.halfZ + 0.05,
    cu: 1,
    su: 0,
  })

  /* --- the two stall-game booths (src/world/stallgames) --------------- */
  // Copied, not imported: stallgames/config imports this module's package, so
  // importing it here would be a load-order cycle. tests/unit/stallgamesSolid
  // .test.ts fails if these drift from `boothBoxes()`.
  for (const box of STALL_GAME_BOOTHS) {
    out.push({
      kind: 'box',
      tag: 'stall',
      x: (box.minX + box.maxX) / 2,
      z: (box.minZ + box.maxZ) / 2,
      hu: (box.maxX - box.minX) / 2 + 0.05,
      hv: (box.maxZ - box.minZ) / 2 + 0.05,
      cu: 1,
      su: 0,
    })
  }

  return out
}

/* ------------------------------------------------------------ surfaces --- */

/** Paved runs the player can hear and feel underfoot. */
export function festivalPavedRuns(): { from: Vec2; to: Vec2; width: number }[] {
  const runs: { from: Vec2; to: Vec2; width: number }[] = []

  // The promenade: the ribbon's own stations, full 12 m width.
  const ribbon = walkwayRibbon()
  const stations = ribbon.stations
  for (let i = 0; i + 1 < stations.length; i += 1) {
    runs.push({
      from: [stations[i].x, stations[i].z],
      to: [stations[i + 1].x, stations[i + 1].z],
      width: 12,
    })
  }

  // The jetty is NOT here: `groundAt` answers for its whole footprint before it
  // ever reaches this raster, the same way it does for the bridge deck, so a
  // run laid over it would be measured and never read.

  // The four bridgehead aprons, so a visitor who stops to watch the river
  // hears stone underfoot rather than grass.
  for (const run of overlookPavedRuns(BRIDGE_NAV)) {
    runs.push({ from: [run.from[0], run.from[1]], to: [run.to[0], run.to[1]], width: run.width })
  }

  // The park's paths, its entrance apron, and the approach walk from the
  // bridge's Land 2 ramp foot up to the gate.
  for (const path of [...PATHS, ...APPROACH_PATHS]) {
    runs.push({
      from: veliToWorld(path.from[0], path.from[1]),
      to: veliToWorld(path.to[0], path.to[1]),
      width: path.width,
    })
  }

  return runs
}

/** The sandpit, which is the only sand anyone reaches. */
export function festivalSandDiscs(): { at: Vec2; radius: number }[] {
  const pit = equipmentById('sandpit')
  if (!pit) return []
  return [{ at: veliToWorld(pit.x, pit.z), radius: pit.size / 2 }]
}
