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
 * module that renders it publishes. Nothing here invents geometry. If the park
 * moves its fence, this file moves with it, because it reads `PARK` rather
 * than a copy of its numbers.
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
import {
  DEFAULT_DECK_HEIGHT,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SPAN,
  deckLength,
  walkableWidth,
} from '../marine/bridge/bridgeGeometry'
import { buildRibbon, ribbonPoint } from '../marine/walkway/paving'
import { buildFurniture } from '../marine/walkway/furniture'
import { stallSites } from '../shops'
import {
  BARRIER_LINE,
  RIG_FOOTPRINT,
  SPEAKER_STACKS,
} from '../veli/dj/danceZone'
import {
  BENCHES,
  CANOPIES,
  EQUIPMENT,
  FORT,
  GATES,
  LAMPS,
  PARK,
  PATHS,
  TREE,
  equipmentById,
  parkEastFenceAt,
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
 * These four numbers mirror `Scene.tsx`'s `WORLD_CENTER` (= `composition.TREE`)
 * and `CITY_RADIUS`. The centre is imported; the radius cannot be, because the
 * scene does not export it — see the report. If `CITY_RADIUS` changes, change
 * `LAND_RADIUS` with it.
 */
export const LAND_RADIUS = 230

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
 * bridge's far ramp the northern one, and the southern one is the edge of the
 * terrain square minus 8 m of margin. The promenade is drawn another 300 m
 * south of that line, over ground the terrain does not fill — walking there
 * means walking on a 12 m ribbon suspended over open sea, so the boundary
 * stops short of it. See the report: the fix is to trim `composition.WALKWAY`
 * or widen `CITY_RADIUS`, and then this number follows.
 */
export const PLAY_BOUNDS = {
  /** 22 m clear west of the DJ rig's west face at x = -77.3. */
  minX: -100,
  /** Past the water's edge at x ~ 124; the water itself stops you sooner. */
  maxX: 136,
  /** 12 m clear of the bridge's north ramp foot at z = -213.55. */
  minZ: -226,
  /** `LAND_SQUARE.maxZ` less 8 m. */
  maxZ: LAND_SQUARE.maxZ - 8,
} as const

/* -------------------------------------------------------------- bridge --- */

/**
 * The bridge, as navigation sees it: a raised corridor with a ramp at each end.
 *
 * The deck is FLAT and 2.4 m up. `bridgeGeometry` pins its height to the
 * walkway's `SEA_WALL_DROP` so that a promenade whose walking surface is one
 * sea wall ABOVE the water meets it flush — but this composition puts the
 * water at the same level as the ground, so the deck stands a full 2.4 m over
 * the promenade with nothing between them. A player cannot step up 2.4 m, and
 * a 2.4 m drop off the end of a footbridge is not something to let them fall.
 *
 * So navigation publishes a RAMP at each end, and this is the authoritative
 * spec for it: 12 m long (1 : 5, which is a steep but ordinary festival ramp
 * and reads as "the approach" rather than "a hill"), the same clear width as
 * the deck, and continuous with both the deck at the top and the ground at the
 * foot. The bridge module should build matching wedge geometry from these
 * numbers — see the report. Until it does, the player walks up an invisible
 * slope, which is wrong in the picture but right under the feet.
 */
export const BRIDGE_NAV = {
  /** Deck centre in world metres — `composition.BRIDGE`, on the walkway path. */
  x: BRIDGE[0],
  z: BRIDGE[1],
  /** Walking surface, world y. Flat along the whole span. */
  deckY: DEFAULT_DECK_HEIGHT,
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
  /** Length of each approach ramp, metres, measured from the deck end. */
  rampLength: 12,
} as const

/** The two ramp feet, where the slope meets the ground at y = 0. */
export const BRIDGE_RAMP_FEET = {
  south: BRIDGE_NAV.z + BRIDGE_NAV.halfLength + BRIDGE_NAV.rampLength,
  north: BRIDGE_NAV.z - BRIDGE_NAV.halfLength - BRIDGE_NAV.rampLength,
} as const

/**
 * Walking height on the bridge corridor, or `null` off it.
 *
 * This is the whole of the bridge's third dimension. Deck and ramps are one
 * corridor of constant width, so the test is two comparisons and, on the
 * ramps, one multiply. There is no ambiguity about which surface the player is
 * on: the ramps rise FROM y = 0, so the deck is the only standing surface
 * anywhere inside the corridor and nothing is ever underneath it on land.
 */
export function bridgeHeightAt(x: number, z: number): number | null {
  if (x < BRIDGE_NAV.x - BRIDGE_NAV.halfWidth || x > BRIDGE_NAV.x + BRIDGE_NAV.halfWidth) {
    return null
  }
  const along = Math.abs(z - BRIDGE_NAV.z)
  if (along <= BRIDGE_NAV.halfLength) return BRIDGE_NAV.deckY
  const up = along - BRIDGE_NAV.halfLength
  if (up >= BRIDGE_NAV.rampLength) return null
  return BRIDGE_NAV.deckY * (1 - up / BRIDGE_NAV.rampLength)
}

/** True inside the deck-and-ramps footprint, `pad` metres grown on every side. */
export function inBridgeCorridor(x: number, z: number, pad = 0): boolean {
  if (
    x < BRIDGE_NAV.x - BRIDGE_NAV.halfWidth - pad ||
    x > BRIDGE_NAV.x + BRIDGE_NAV.halfWidth + pad
  ) {
    return false
  }
  const along = Math.abs(z - BRIDGE_NAV.z)
  return along <= BRIDGE_NAV.halfLength + BRIDGE_NAV.rampLength + pad
}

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

/** The compound wall, its three gates left as gaps rather than punched out. */
function parkWall(out: Solid[]): void {
  const eastNorth = parkEastFenceAt(PARK.north)
  const eastSouth = parkEastFenceAt(PARK.south)
  const w = (x: number, z: number): Vec2 => veliToWorld(x, z)
  const thickness = 0.2

  const gaps = GATES.map((gate) => ({
    from: gate.z - gate.width / 2,
    to: gate.z + gate.width / 2,
  })).sort((a, b) => a.from - b.from)
  let z: number = PARK.north
  for (const gap of gaps) {
    if (gap.from > z) {
      const a = w(PARK.west, z)
      const b = w(PARK.west, gap.from)
      pushRun(out, 'wall', a[0], a[1], b[0], b[1], thickness)
    }
    z = gap.to
  }
  if (z < PARK.south) {
    const a = w(PARK.west, z)
    const b = w(PARK.west, PARK.south)
    pushRun(out, 'wall', a[0], a[1], b[0], b[1], thickness)
  }

  const nw = w(PARK.west, PARK.north)
  const ne = w(eastNorth, PARK.north)
  const sw = w(PARK.west, PARK.south)
  const se = w(eastSouth, PARK.south)
  pushRun(out, 'wall', nw[0], nw[1], ne[0], ne[1], thickness)
  pushRun(out, 'wall', sw[0], sw[1], se[0], se[1], thickness)
  pushRun(out, 'wall', ne[0], ne[1], se[0], se[1], thickness)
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
  parkWall(out)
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
  for (const lamp of LAMPS) {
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
    const edge = ribbon.right
    for (let i = 0; i + 1 < edge.length; i += 1) {
      pushRun(out, 'railing', edge[i][0], edge[i][1], edge[i + 1][0], edge[i + 1][1], 0.1)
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
    // Handrails down both sides of the deck AND both ramps, so the only way on
    // is through a ramp foot and the only way off the 2.4 m deck is a ramp.
    // Stopped 1.5 m short of each foot, which leaves a clean mouth to walk in
    // at instead of a slot the player has to aim for.
    const z0 = BRIDGE_RAMP_FEET.north + 1.5
    const z1 = BRIDGE_RAMP_FEET.south - 1.5
    for (const side of [-1, 1] as const) {
      const x = BRIDGE_NAV.x + side * BRIDGE_NAV.halfWidth
      pushRun(out, 'railing', x, z0, x, z1, 0.08)
    }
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

  // The park's paths and its entrance apron.
  for (const path of PATHS) {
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
