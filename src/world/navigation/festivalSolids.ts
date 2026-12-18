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

import { CHANNEL, OPEN_WATER, TREE as TREE_SITE, WALKWAY, BRIDGE } from '../marine/composition'
import { CITY_RADIUS } from '../city/radius'
import {
  APPROACH_GATE,
  APPROACH_LENGTH,
  DECK_WORLD_Y,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SPAN,
  deckLength,
  walkableWidth,
} from '../marine/bridge/bridgeGeometry'
import {
  overlookDeckHeightAt,
  overlookPavedRuns,
  overlookSolids,
  railRuns,
} from '../marine/overlook/site'
import {
  DECK_Y as JETTY_DECK_Y,
  JETTY_AXIS,
  JETTY_BENCHES,
  JETTY_RAILS,
  KIOSK,
  PONTOON_Y,
  QUEUE_RAIL,
  RAIL_RADIUS,
  fromJettyFrame,
  inJettyFootprint,
  jettyHeightAt,
} from '../marine/jetty/jettySite'
import {
  BOAT_JETTY_BENCHES,
  BOAT_JETTY_BOLLARDS,
  BOAT_JETTY_RAILS,
  FERRY_RAILS,
  KERB_CLOSURE,
  QUEUE_RAIL as BOAT_JETTY_QUEUE_RAIL,
  RAIL_RADIUS as BOAT_JETTY_RAIL_RADIUS,
  TICKET_HUT,
  boatJettyHeightAt,
  fromBoatJettyFrame,
  inBoatJettyFootprint,
} from '../marine/boatjetty/boatJettySite'
import { buildRibbon, ribbonPoint } from '../marine/walkway/paving'
import { buildFurniture } from '../marine/walkway/furniture'
import { stallSites } from '../shops'
import {
  BARRIER_LINE,
  RIG_FOOTPRINT,
  SPEAKER_STACKS,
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
} from '../veli/park/site'
import type { EquipmentPiece } from '../veli/park/site'
import type { Vec2 } from './layoutSource'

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
 * The land square the terrain actually fills.
 *
 * `city/Terrain.tsx` fills ONE square — `centre ± radius` — with ground at
 * y = 0 and paints the surveyed water over it. Outside that square there is
 * nothing but the horizon plane at y = -0.3, eight radii across. A player who
 * walks off the square is standing on the sea.
 *
 * These four numbers mirror the terrain's own square. BOTH are imported now:
 * the centre from `composition.TREE` and the radius from `city/radius.ts`. The
 * radius used to be hand-copied here, because it was declared in `Scene.tsx`
 * and a `.ts` module cannot import a `.tsx` — with a comment asking whoever
 * changed one to remember the other. It then went stale exactly as you would
 * expect, and a stale value here is the quiet kind of wrong: the terrain
 * shrinks, this does not, and the player keeps permission to walk out over
 * ground that is no longer under them.
 */
export const LAND_RADIUS = CITY_RADIUS

export const LAND_SQUARE = {
  minX: TREE_SITE[0] - LAND_RADIUS,
  maxX: TREE_SITE[0] + LAND_RADIUS,
  minZ: TREE_SITE[1] - LAND_RADIUS,
  maxZ: TREE_SITE[1] + LAND_RADIUS,
} as const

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

export const PLAY_BOUNDS = {
  /** 22 m clear west of the DJ rig's west face at x = -77.3. */
  minX: -100,
  /** Past the water's edge; the water itself stops you sooner. */
  maxX: 136,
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
  ),
  /** `LAND_SQUARE.maxZ` less 8 m. */
  maxZ: LAND_SQUARE.maxZ - 8,
} as const

/* -------------------------------------------------------------- bridge --- */

/**
 * The bridge, as navigation sees it: a walking corridor with an approach at
 * each end.
 *
 * CORRECTED, and this is worth reading before anyone changes `deckY` back.
 * This block used to say "the deck is FLAT and 2.4 m up", and the 2.4 came from
 * `DEFAULT_DECK_HEIGHT`, which is the deck's height above the WATER. The
 * reasoning was that "this composition puts the water at the same level as the
 * ground", so the two were interchangeable. That was true once. It has not been
 * true since `Scene.tsx` dropped the backwaters to `level={-2.4}` and remounted
 * the bridge group at the waterline, and the consequence was measured rather
 * than argued: raycasting the drawn deck in world space (see
 * `check-bridge-surface.mjs`) put the walking surface at y = 0 over the ENTIRE
 * 55 m corridor while this table walked people at y = 2.4 — a flat 2.400000 m
 * of disagreement at all 26,688 sample points. The player was walking in the
 * air above the handrails, and `marine/overlook`, which lays its viewing bays
 * at `deckY`, was floating them beside the bridge for the same reason.
 *
 * The deck is FLUSH with the promenade. That is not a coincidence to be worked
 * around but the point of `DEFAULT_DECK_HEIGHT = SEA_WALL_DROP`: the promenade
 * stands one sea wall above the water, so a deck one sea wall above the water
 * meets it without a step. `DECK_WORLD_Y` is that same surface in the WORLD
 * frame, which is the frame this table is in, and it is zero.
 *
 * So the approaches CLIMB NOTHING — see `APPROACH_RISE` in the bridge module,
 * where it is derived rather than assumed. They are still 12 m long and still
 * the full width of the corridor, because they are real paved aprons that the
 * bridge module now BUILDS: parapets, kerbs, bays, splayed mouths. What was
 * removed is the invisible 1 : 5 slope, which had nothing under it.
 */
export const BRIDGE_NAV = {
  /** Deck centre in world metres — `composition.BRIDGE`, on the walkway path. */
  x: BRIDGE[0],
  z: BRIDGE[1],
  /**
   * Walking surface, WORLD y. Flat along the whole span.
   *
   * Imported, not written out: it is the bridge module's own published figure
   * for where its paving lands under the mount its header asks for. Reading
   * `DEFAULT_DECK_HEIGHT` here instead is the bug described above.
   */
  deckY: DECK_WORLD_Y,
  /**
   * Half the clear width between the handrails, along world x.
   *
   * The scene turns the bridge a quarter turn about Y so its local +x deck
   * axis runs along world -z. Local +z — the deck's width — therefore runs
   * along world +x. That rotation is why this is a half-width in x and a
   * half-length in z and not the other way round.
   */
  halfWidth: walkableWidth(DEFAULT_DECK_WIDTH) / 2,
  /** Half the deck plate's length, along world z. Span plus both bank seats. */
  halfLength: deckLength(DEFAULT_SPAN) / 2,
  /**
   * Length of each approach, metres, measured from the deck end. The bridge
   * module's `APPROACH_LENGTH`, which is the apron it actually lays, and which
   * `composition.ts` reserves when it stops paving the promenade. One number,
   * three readers.
   */
  approachLength: APPROACH_RUN,
  /**
   * Where each approach parapet is broken so a visitor can step sideways onto
   * the apron: metres past the deck end, near edge then far.
   *
   * Carried on the contract rather than invented by whoever needs it, because
   * three things have to agree on it — the bridge module DRAWS the gap, the
   * overlook module's `railRuns` cuts the solid railing to match, and the
   * railing capsules below are laid from those runs. The bridge owns the
   * parapet, so the bridge publishes the gate and this is the one copy.
   */
  gate: APPROACH_GATE,
} as const

/** The two approach feet, where the apron meets the open ground. */
export const BRIDGE_APPROACH_FEET = {
  south: BRIDGE_NAV.z + BRIDGE_NAV.halfLength + BRIDGE_NAV.approachLength,
  north: BRIDGE_NAV.z - BRIDGE_NAV.halfLength - BRIDGE_NAV.approachLength,
} as const

/**
 * Walking height on the bridge corridor, or `null` off it.
 *
 * This is the whole of the bridge's third dimension. Deck and approaches are
 * one corridor of constant width, so the test is two comparisons and, on the
 * approaches, one multiply. There is no ambiguity about which surface the
 * player is on: the approaches run from the deck down to the bank at y = 0, so
 * the deck is the only standing surface anywhere inside the corridor and
 * nothing is ever underneath it on land.
 *
 * The interpolation is kept even though `deckY` is currently zero, which makes
 * it return a constant. It is the general case — deck height down to bank
 * height over the approach length — and it is the line that would come back to
 * life, correctly, if the promenade were ever re-levelled against the water.
 * The bridge module lays its aprons from the same two numbers.
 */
export function bridgeHeightAt(x: number, z: number): number | null {
  if (x < BRIDGE_NAV.x - BRIDGE_NAV.halfWidth || x > BRIDGE_NAV.x + BRIDGE_NAV.halfWidth) {
    // Off the running width, but possibly on one of the four viewing bays
    // corbelled off the abutments at deck level. They can only ever be OUTSIDE
    // the corridor, so the deck's own hot path above is untouched.
    return overlookDeckHeightAt(BRIDGE_NAV, x, z)
  }
  const along = Math.abs(z - BRIDGE_NAV.z)
  if (along <= BRIDGE_NAV.halfLength) return BRIDGE_NAV.deckY
  const up = along - BRIDGE_NAV.halfLength
  if (up >= BRIDGE_NAV.approachLength) return null
  return BRIDGE_NAV.deckY * (1 - up / BRIDGE_NAV.approachLength)
}

/** True inside the deck-and-approaches footprint, `pad` metres grown on every side. */
export function inBridgeCorridor(x: number, z: number, pad = 0): boolean {
  if (
    x < BRIDGE_NAV.x - BRIDGE_NAV.halfWidth - pad ||
    x > BRIDGE_NAV.x + BRIDGE_NAV.halfWidth + pad
  ) {
    return false
  }
  const along = Math.abs(z - BRIDGE_NAV.z)
  return along <= BRIDGE_NAV.halfLength + BRIDGE_NAV.approachLength + pad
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

/* ----------------------------------------------------- boat jetty --- */

/**
 * THE SECOND JETTY — the small landing at the bridge foot (`marine/boatjetty`).
 *
 * It needs no contract table of its own: unlike the bridge and the pier there
 * is nothing about it another module has to re-derive, so navigation only has
 * to know the two functions. They come straight from the module that draws it.
 *
 * ORDER MATTERS IN `groundAt`, and only in one direction: every surface here
 * but the court's landward strip is over the backwaters, so the land test has
 * to come AFTER this one. It cannot clash with the other two structures — the
 * bridge corridor is 1.9 m either side of x = 46 and this starts at x = 52, the
 * pier is 160 m down the promenade — so nothing can mask anything.
 */
export { boatJettyHeightAt, inBoatJettyFootprint }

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
      const world = veliToWorld(piece.x, piece.z)
      out.push({ kind: 'circle', tag: 'equipment', x: world[0], z: world[1], r: piece.size / 2 + 0.1 })
      break
    }
    case 'climber':
      pieceBox(out, 'equipment', piece, -piece.size * 0.9, -piece.size * 0.7, piece.size * 0.9, piece.size * 0.7)
      break
    case 'rockers': {
      // One little cut-out horse per bay, 1.3 m apart along the local x axis.
      const cos = Math.cos(piece.yaw)
      const sin = Math.sin(piece.yaw)
      const half = ((piece.bays - 1) * 1.3) / 2
      for (let i = 0; i < piece.bays; i += 1) {
        const lx = -half + i * 1.3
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
  out.push({ kind: 'circle', tag: 'trunk', x: TREE_SITE[0], z: TREE_SITE[1], r: TREE.trunkKeepOut })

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

  /* --- the DJ rig ----------------------------------------------------- */
  {
    const min = veliToWorld(RIG_FOOTPRINT.minX, RIG_FOOTPRINT.minZ)
    const max = veliToWorld(RIG_FOOTPRINT.maxX, RIG_FOOTPRINT.maxZ)
    out.push({
      kind: 'box',
      tag: 'rig',
      x: (min[0] + max[0]) / 2,
      z: (min[1] + max[1]) / 2,
      hu: (max[0] - min[0]) / 2,
      hv: (max[1] - min[1]) / 2,
      cu: 1,
      su: 0,
    })
  }
  for (const stack of SPEAKER_STACKS) {
    const world = veliToWorld(stack[0], stack[1])
    out.push({ kind: 'circle', tag: 'speaker', x: world[0], z: world[1], r: 1.2 })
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

  /* --- the promenade -------------------------------------------------- */
  {
    const ribbon = walkwayRibbon()
    const furniture = buildFurniture(ribbon, 12, 'right', 20261231)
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
    // GAPPED AT BOTH JETTIES. The railing runs the whole length of the
    // promenade and each jetty's root meets that edge head on, so without this
    // the pier was fenced off from the only path that reaches it. Each gate is
    // its forecourt's full width and the deck behind it is at the same y, so
    // these are openings in a wall, not holes in a floor.
    //
    // THE GATE IS COARSER THAN THE OPENING, which matters: `pushRun` chops
    // this edge into runs of up to MAX_RUN and drops a whole run when its
    // MIDPOINT lands inside a footprint, so the railing opens up to 3 m
    // further than either gate needs. The pier's forecourt is 12 m wide and
    // absorbs it; the bridge-foot jetty's court is 7 m and does not, so that
    // module publishes `KERB_CLOSURE` to put the missing handrail back. Do not
    // narrow this pad without reading that constant's note.
    const edge = ribbon.right
    for (let i = 0; i + 1 < edge.length; i += 1) {
      pushRun(out, 'railing', edge[i][0], edge[i][1], edge[i + 1][0], edge[i + 1][1], 0.1, (mx, mz) =>
        inJettyFootprint(mx, mz, 1) || inBoatJettyFootprint(mx, mz, 1),
      )
    }
    // The clipped hedge on the land side, WITH its gaps. `buildFurniture`
    // breaks it every 24 m so people can step off towards the road, and those
    // openings are the only way between the promenade and the park alley, so
    // the condition below is the renderer's own, character for character.
    const hedgeOffset = 6 - 1.35
    const stations = ribbon.stations
    for (let i = 0; i + 1 < stations.length; i += 1) {
      if (stations[i].s % 24 > 17.5) continue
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
  {
    // Handrails down both sides of the deck AND both approaches, so a visitor
    // is held to the footway over the channel and walks in at a proper mouth.
    // Stopped 1.5 m short of each foot, which leaves a clean mouth to walk in
    // at instead of a slot the player has to aim for.
    const z0 = BRIDGE_APPROACH_FEET.north + 1.5
    const z1 = BRIDGE_APPROACH_FEET.south - 1.5
    for (const side of [-1, 1] as const) {
      const x = BRIDGE_NAV.x + side * BRIDGE_NAV.halfWidth
      // ...with a gap at each viewing bay, which is the only way onto one. A
      // continuous rail walls all four of them off and nobody ever stands in
      // one, so the overlook module publishes the runs that remain.
      for (const [a, b] of railRuns(BRIDGE_NAV, z0, z1)) {
        pushRun(out, 'railing', x, a, x, b, 0.08)
      }
    }
  }

  /* --- the bridgehead overlooks --------------------------------------- */
  // Parapets, bench frames, lamps, bins, bollards and planting on the four
  // aprons, plus the three walled sides of each viewing bay. Laid out from
  // BRIDGE_NAV above, so it follows the crossing wherever it moves next.
  for (const solid of overlookSolids(BRIDGE_NAV)) out.push(solid)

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
      const a = fromJettyFrame(QUEUE_RAIL[0], QUEUE_RAIL[1])
      const b = fromJettyFrame(QUEUE_RAIL[2], QUEUE_RAIL[3])
      pushRun(out, 'railing', a[0], a[1], b[0], b[1], 0.06)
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

  /* --- the boat jetty at the bridge foot -------------------------------- */
  {
    /*
     * Railings down every open edge, from the module's own (a, b) runs — and
     * they are load-bearing. `playerNav` refuses to put a body on water, so a
     * missing rail used to read as an invisible wall; since `avatar/physics`
     * gave the body real gravity it reads as a fall. The deliberate openings —
     * the gate on the promenade, the ramp mouth, and the brow onto the boat —
     * are ABSENCES from `BOAT_JETTY_RAILS`, not special cases here.
     *
     * `KERB_CLOSURE` is the run that is not an edge of this structure at all:
     * it puts back the stretch of the promenade's own sea-wall railing that
     * the midpoint rule above opens wider than the gate. `FERRY_RAILS` is the
     * guard rail round the moored launch a passenger stands on, which has a
     * 5 cm coaming and nothing else between her sole and the water.
     */
    const rails: (readonly [number, number, number, number])[] = [
      ...BOAT_JETTY_RAILS,
      ...FERRY_RAILS,
      KERB_CLOSURE,
    ]
    for (const [a0, b0, a1, b1] of rails) {
      const a = fromBoatJettyFrame(a0, b0)
      const b = fromBoatJettyFrame(a1, b1)
      pushRun(out, 'railing', a[0], a[1], b[0], b[1], BOAT_JETTY_RAIL_RADIUS)
    }

    // The ticket hut. Tagged `stall` because that is what it is: a counter
    // with a person behind it, and it should sound underfoot like the others.
    {
      const centre = fromBoatJettyFrame(TICKET_HUT.a, TICKET_HUT.b)
      const along = fromBoatJettyFrame(1, 0)
      const origin = fromBoatJettyFrame(0, 0)
      out.push({
        kind: 'box',
        tag: 'stall',
        x: centre[0],
        z: centre[1],
        hu: TICKET_HUT.length / 2,
        hv: TICKET_HUT.depth / 2,
        cu: along[0] - origin[0],
        su: along[1] - origin[1],
      })
    }

    // The queue rail in front of the window.
    {
      const a = fromBoatJettyFrame(BOAT_JETTY_QUEUE_RAIL[0], BOAT_JETTY_QUEUE_RAIL[1])
      const b = fromBoatJettyFrame(BOAT_JETTY_QUEUE_RAIL[2], BOAT_JETTY_QUEUE_RAIL[3])
      pushRun(out, 'railing', a[0], a[1], b[0], b[1], 0.06)
    }

    // Bollards. The pier's are inside its railing capsules; these stand 0.45 m
    // inboard of the quay face, which is far enough out of the rail that a
    // shoulder catches them, so they are published rather than assumed away.
    for (const bollard of BOAT_JETTY_BOLLARDS) {
      const at = fromBoatJettyFrame(bollard.a, bollard.b)
      out.push({ kind: 'circle', tag: 'lamp', x: at[0], z: at[1], r: 0.14 })
    }

    for (const bench of BOAT_JETTY_BENCHES) {
      const at = fromBoatJettyFrame(bench.a, bench.b)
      const look = fromBoatJettyFrame(bench.a, bench.b + bench.faceB)
      const dx = look[0] - at[0]
      const dz = look[1] - at[1]
      const len = Math.hypot(dx, dz) || 1
      out.push({
        kind: 'box',
        tag: 'bench',
        x: at[0],
        z: at[1],
        // 1.7 m of seat across the direction it looks in, the same convention
        // the park's and the pier's benches use.
        hu: 0.3,
        hv: 0.85,
        cu: dx / len,
        su: dz / len,
      })
    }

    // NOTHING FOR THE GATEWAY'S LEGS, THE LAMPS, THE LIFE RINGS OR THE
    // FENDERS, and that is deliberate rather than forgotten: every one of them
    // is mounted ON a railing line, so it is already inside a railing capsule.
    // A lamp post published half a metre inboard of its rail is a bollard in
    // the walking lane that a shoulder catches on, which is why the site module
    // puts them on the line in the first place.
  }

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
        // The jetty's forecourt straddles the shoreline: dry land on its
        // landward half, piled deck over the water on its seaward half, one
        // level surface across both. A shore wall through the middle of it
        // would stop the player 2.8 m short of a pier they are standing on.
        if (inJettyFootprint(mx, mz, 1)) return true
        // Same for the bridge-foot jetty's gate court, whose landward strip is
        // on the bank and whose seaward half is piled deck over the water, one
        // level surface across both.
        if (inBoatJettyFootprint(mx, mz, 1)) return true
        for (let k = 0; k < WATER_RINGS.length; k += 1) {
          if (k !== r && inRing(WATER_RINGS[k], mx, mz)) return true
        }
        return false
      })
    }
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
