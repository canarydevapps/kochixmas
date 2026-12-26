/**
 * Site plan and build kit for the children's park — now on LAND 2, the far
 * bank of the canal, a short walk from the foot of the arch bridge.
 *
 * TWO FRAMES, AND THE DIFFERENCE MATTERS.
 *
 * Every table below is still written in the park's LAYOUT FRAME: the old Veli
 * Ground survey numbers the park was drawn in, x 318…361, z 1528…1660, with
 * the spine running north-south just inside the west edge. Not one of those
 * numbers changed when the park moved, and that is the point — the client
 * asked for the park to be MOVED, not redrawn, so the layout is carried over
 * whole and the move is one rigid transform.
 *
 * `placePoint`, `placeHeading` and `placeYaw` are that transform: a quarter
 * turn and a translation, derived from where the bridge lands on Land 2 and
 * where the open water's edge runs. Everything this module PUBLISHES —
 * `EQUIPMENT`, `PATHS`, `BENCHES`, `LAMPS`, `CANOPIES`, `ENTRANCES`, `PARK` —
 * is already placed, in the Veli survey frame that `Scene.tsx` carries onto
 * the composed site by its one group offset. So every reader downstream (the
 * renderers, `navigation/festivalSolids`, `audio/site`, the crowd) follows the
 * park across the water for free, and nothing needs a second copy of the move.
 *
 * WHY a single site plan module: the renderers (PlayEquipment, ParkFurniture,
 * Lighting) and the crowd contract (playZones) must agree on every coordinate
 * to the centimetre, or people will queue inside a slide. One table, many
 * readers.
 *
 * THE PARK IS ENCLOSED AGAIN, and that reverses an earlier instruction rather
 * than regressing on it. The compound wall and its three gates were deleted on
 * the client's "park is accessible freely from everywhere"; the client has
 * since asked, in writing, for "boundary wall or hedge", a "main gate" facing
 * the bridge and a "Park" signboard at it. The newer instruction wins, and the
 * two are reconciled rather than one simply overwriting the other: the
 * boundary is a clipped HEDGE (see `HEDGE` and `hedgeRuns`) — solid, 1.15 m,
 * unmistakably a boundary — and the main gate is real masonry with a sign on
 * it, but every one of the nine places a path meets the edge stays OPEN. You
 * can still walk in from any side; you now have to use a gap to do it.
 */

import {
  BufferGeometry,
  Color,
  Euler,
  Float32BufferAttribute,
  Matrix4,
  Quaternion,
  Sphere,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  APPROACH_LENGTH,
  DEFAULT_SPAN,
  deckLength,
} from '../../marine/bridge/bridgeGeometry'
import {
  BRIDGE,
  CANAL_RECT,
  OPEN_WATER,
} from '../../marine/composition'
import {
  BRIDGE_FOOT_TREE_SIDE,
  CANAL_ARM_EAST,
  CANAL_EDGE_Z,
  PARK_GATES,
  PARK_BOUNDS,
  PARK_GROUND_Y,
  PARK_LENGTH,
  PARK_OUTLINE,
  RAIN_TREE_AT,
  TREE,
  WALKWAY_ARM_SOUTH,
  isInsideOutline,
  parkEastEdgeAt,
} from './outline'
import type { Gate } from './outline'
import {
  CANAL_RUN,
  onCanalArm,
  onCanalBenchRow,
  onCanalRail,
  onCanalWalk,
  onWalkwayArm,
  seat,
} from './plan'

/**
 * THE OUTLINE IS THE CONTRACT. Every boundary fact about this park — its
 * shape, its ground height, its two arms, its three gates, the rain tree's
 * keep-out — now lives in `./outline.ts` and is re-exported from here so that
 * every existing import path still resolves. Change the shape there; this file
 * is the build kit that fills it.
 */
export {
  CANAL_ARM_EAST,
  CANAL_ARM_WEST,
  CANAL_EDGE_Z,
  EDGE_INSET,
  PARK_BOUNDS,
  PARK_GATES,
  PARK_GROUND_Y,
  PARK_LENGTH,
  PARK_OUTLINE,
  PARK_OUTLINE_WORLD,
  RAIN_TREE_AT,
  TREE,
  TREE_KEEPOUT_RADIUS,
  TREE_LIGHT_CLEARANCE,
  TREE_LIGHT_REACH,
  UNDER_CANOPY_HEIGHT_LIMIT,
  WALKWAY_ARM_SOUTH,
  ARM_DEPTH,
  ARM_LANE,
  BRIDGE_FOOT_TREE_SIDE,
  MIN_ARM_DEPTH,
  PAPPANJI_X,
  VELI_TO_WORLD,
  canalArmReport,
  distanceToOutline,
  distanceToTrunk,
  groundEastEdgeAt,
  isInsideOutline,
  parkArea,
  parkEastEdgeAt,
  parkNorthEdgeAt,
  parkToWorld,
  treeKeepOutXAt,
  treeKeepOutZAt,
  walkwayArmReport,
  worldToPark,
} from './outline'
export type { ArmReport, Gate } from './outline'

export type Vec3 = readonly [number, number, number]
export type Vec2 = readonly [number, number]

/* ------------------------------------------------------------------ *
 * The ground itself
 * ------------------------------------------------------------------ */

/** Is this point beneath the rain tree's crown? */
export function underCanopy(x: number, z: number): boolean {
  return Math.hypot(x - RAIN_TREE_AT.x, z - RAIN_TREE_AT.z) < TREE.halfSpread
}

/**
 * Headroom in metres at a point: Infinity in the open, otherwise the lowest
 * the canopy underside can be there. The dome rises towards the apex, so the
 * rim minimum is a safe lower bound everywhere inside.
 */
export function canopyClearanceAt(x: number, z: number): number {
  if (!underCanopy(x, z)) return Number.POSITIVE_INFINITY
  const r = Math.hypot(x - RAIN_TREE_AT.x, z - RAIN_TREE_AT.z) / TREE.halfSpread
  // Linear from the rim up towards the apex is pessimistic, which is what a
  // clearance check wants to be.
  return TREE.rimHeightMin + (25 - TREE.rimHeightMin) * (1 - r) * 0.5
}

/* ------------------------------------------------------------------ *
 * THE LAYOUT FRAME, and where it now stands
 * ------------------------------------------------------------------ */

/**
 * The park's own length, along its spine, metres. Re-exported from the
 * outline, which is where the walkway arm's extent is derived from it. FROZEN.
 *
 * It used to be a consequence of where the channel ran: the north edge came
 * from `composition.PARK_NORTH_LIMIT` so that a bridge moving down-frame ate
 * the park's north strip. The park is on the far bank now and the channel no
 * longer touches it, so its SIZE is its own (the client asked to "keep the
 * same size and layout") while its PLACEMENT is what tracks the bridge — see
 * `GATE_APPROACH` below. 132 m is exactly what the bridge-driven north edge
 * left it with on the day it crossed, so nothing in the layout shifted by a
 * millimetre.
 */
/** Down-frame edge of the layout, and its width datum. */
const LAYOUT_SOUTH = 1660

/**
 * The park as drawn, in the LAYOUT FRAME. Nothing is built outside it.
 *
 * `west` is the straight long edge the spine used to run behind. KEPT FOR THE
 * PLANTING SAMPLER AND THE MOVE TESTS ONLY: the park's real shape is the L in
 * `outline.ts`, and every table in this file is now derived from that rather
 * than drawn inside this box.
 */
const LAYOUT = {
  west: 318,
  north: LAYOUT_SOUTH - PARK_LENGTH,
  south: LAYOUT_SOUTH,
} as const

/**
 * The layout extent, published for the two things that genuinely need to work
 * in the frame the park was DRAWN in rather than the one it stands in: the
 * planting samplers in `ParkFurniture`, which were tuned against this shape,
 * and the tests that prove the move is rigid. Everything else wants the placed
 * `PARK`.
 */
export const PARK_LAYOUT = LAYOUT

/**
 * Where someone who has crossed the bridge sets foot on Land 2, world metres.
 *
 * Derived exactly the way `navigation/festivalSolids` derives its own north
 * approach foot — deck centre, half the deck plate, one approach apron — and
 * from the same two modules, because the whole park now hangs off this point
 * and a hand-copied z here is the bug this project has been bitten by twice.
 */
export const BRIDGE_FOOT_WORLD: Vec2 = [
  BRIDGE[0],
  BRIDGE[1] - deckLength(DEFAULT_SPAN) / 2 - APPROACH_LENGTH,
]

/**
 * How far the main gate stands from that foot, metres.
 *
 * The brief: "close to the bridge, so a person crossing the bridge reaches the
 * park gate within about 20-30 m". This is the straight-line setback of the
 * park's near boundary; the gate itself sits 0.8 m inside it and a little off
 * the bridge's centreline, so the walk comes out at 24 m. Pushing it further
 * out would also push the park's far boundary off the end of the terrain.
 */
export const GATE_APPROACH = 22

/** The up-frame edge of the canal: everything beyond it is Land 2. */
const CHANNEL_FAR_Z = Math.min(...CANAL_RECT.map((p) => p[1]))

/**
 * The water's edge on Land 2, world x.
 *
 * `composition.OPEN_WATER` runs down one straight line from the channel mouth
 * northwards, so every metre of usable Land 2 is WEST of it. Read off that
 * polygon — the westernmost vertex beyond the channel — rather than typed in,
 * because the open water's west edge already tracks the walkway and has been
 * redrawn once for exactly that reason.
 */
export const LAND2_WATER_EDGE_X = Math.min(
  ...OPEN_WATER.filter((p) => p[1] <= CHANNEL_FAR_Z).map((p) => p[0]),
)

/** Dry bank left between the park's near end and that water, metres. */
export const BANK_CLEARANCE = 6

/**
 * The turn between the layout frame and the frame the park stands in,
 * radians, as a plan HEADING offset (0 = +x east, +PI/2 = +z south).
 *
 * ZERO, and it is zero on purpose rather than by neglect. The park spent a
 * spell on Party Side, where it only fitted with its long side turned a
 * quarter circle along the canal; it is back on Tree Side now, in the
 * orientation it was drawn in, so there is no turn to apply.
 *
 * THIS IS A BUG THAT WAS HERE AND IS NOT ANY MORE, recorded because it cost a
 * day. When the park came back, `PARK_TURN` was set to 0 but `placePoint` kept
 * the quarter-turn formula that sent layout (dx, dz) to (dz, -dx). So every
 * POSITION was rotated and every HEADING and YAW was not: the lawn ran
 * east-west, 132 m of it, from the bridge out over the backwaters, while each
 * slide and bench on it still faced the way it had faced on the old plan. The
 * two have to be the same transform or they are not a transform at all, which
 * is why all three are written here together, against each other.
 */
export const PARK_TURN = 0

/** The layout frame's origin, which is also where it stands. */
const ANCHOR_X = LAYOUT.west
const ANCHOR_Z = LAYOUT.north

/**
 * A layout point, placed. THE move — which is now no move at all.
 *
 * Kept as a function rather than deleted so that the day the park is asked to
 * travel again, there is one place to put the transform back, and `placeYaw`
 * and `placeHeading` next to it to keep honest.
 */
export function placePoint(x: number, z: number): Vec2 {
  return [ANCHOR_X + (x - LAYOUT.west), ANCHOR_Z + (z - LAYOUT.north)]
}

/** The exact inverse of `placePoint`. */
export function layoutPoint(x: number, z: number): Vec2 {
  return [LAYOUT.west + (x - ANCHOR_X), LAYOUT.north + (z - ANCHOR_Z)]
}

/** A layout plan heading, placed. */
export function placeHeading(heading: number): number {
  return heading + PARK_TURN
}

/**
 * A layout three.js rotation-y, placed.
 *
 * A piece's orientation is `R(-yaw)` (see `toWorld`), and the move composes
 * `R(PARK_TURN)` in front of it, so the placed yaw is `yaw - PARK_TURN`. Get
 * this sign backwards and every slide points the wrong way down a park that
 * otherwise looks right.
 */
export function placeYaw(yaw: number): number {
  return yaw - PARK_TURN
}

/* ------------------------------------------------------------------ *
 * The placed footprint
 * ------------------------------------------------------------------ */

/**
 * The park's boundary, placed: THE L OUTLINE, in survey metres, clockwise in
 * plan. Not four corners any more — the park is an L in the corner where the
 * Pappanji canal meets the palm walkway, with bends down its edges and a
 * rounded inside corner, so it is however many vertices `outline.ts` draws it
 * with. The renderer's lawn, its kerb band and its hedge are all laid off this
 * one list, and every one of them follows the shape for free.
 */
export const PARK_CORNERS: readonly Vec2[] = PARK_OUTLINE

/**
 * Unit vector pointing INTO the park from edge `i`, the edge from corner `i`
 * to corner `i + 1`.
 *
 * DERIVED FROM THE POLYGON, and it has to be derived the hard way now. The old
 * version kept whichever normal pointed at the CENTROID, which is correct for
 * a convex shape and silently wrong for a concave one: on the L's inside
 * corner the centroid lies outside the park, so every hedge segment along the
 * arc would have been planted on the wrong side of its own boundary — outward,
 * into the tree's clearing. This asks the outline itself instead: step half a
 * metre along each candidate normal and keep the one that lands inside.
 */
export const PARK_EDGE_INWARD: readonly Vec2[] = PARK_CORNERS.map((a, i) => {
  const b = PARK_CORNERS[(i + 1) % PARK_CORNERS.length]
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len = Math.hypot(dx, dz) || 1
  const nx = -dz / len
  const nz = dx / len
  const mx = a[0] + dx / 2
  const mz = a[1] + dz / 2
  return (isInsideOutline(mx + nx * 0.5, mz + nz * 0.5) ? [nx, nz] : [-nx, -nz]) as Vec2
})

/**
 * The park's placed bounding box.
 *
 * Still the same four field names — `audio/site` hangs the children's-voices
 * emitter on their centre and the renderer's lawn sampler reads them — but
 * they are the OUTLINE's bounds now. For culling and LOD only: the park is an
 * L, so most of this box is not park, and anything asking "is this the park?"
 * must ask `isInsidePark`.
 */
export const PARK = {
  west: PARK_BOUNDS.west,
  north: PARK_BOUNDS.north,
  south: PARK_BOUNDS.south,
  /** Only for culling / LOD maths — the real far edge varies. */
  eastApprox: PARK_BOUNDS.east,
} as const

/** Centre of the park's bounding box, used for LOD distance and bounding spheres. */
export const PARK_CENTRE: Vec3 = [
  (PARK.west + PARK.eastApprox) / 2,
  PARK_GROUND_Y,
  (PARK.north + PARK.south) / 2,
]

/**
 * Radius of a sphere that contains the whole park, for frustum culling.
 * Measured off the outline rather than written down, because the outline is
 * now the thing that changes.
 */
export const PARK_RADIUS = Math.max(
  ...PARK_OUTLINE.map((p) => Math.hypot(p[0] - PARK_CENTRE[0], p[1] - PARK_CENTRE[2])),
)

/**
 * Is this point inside the park's extent and clear of the rain tree?
 *
 * Asked of the OUTLINE now, not of a rectangle in the layout frame. `margin`
 * keeps its old sense exactly: positive means "this far inside", negative
 * means "no further than this outside".
 *
 * EXTENT, NOT ENCLOSURE — still. The hedge on the boundary is solid and
 * `festivalSolids` makes it so, but this predicate answers "is this the
 * park?", which is what the planting sampler, the zone audit and the crowd's
 * open-ground test all actually ask. Use `hedgeRuns` for the barrier.
 */
export function isInsidePark(x: number, z: number, margin = 0): boolean {
  if (!isInsideOutline(x, z, margin)) return false
  // The park's own rule, kept although the outline now stands 49.6 m off the
  // trunk and this can never fire: the day anything is parked under a crown
  // again it should still hold.
  const dx = x - TREE.x
  const dz = z - TREE.z
  return dx * dx + dz * dz > TREE.trunkKeepOut * TREE.trunkKeepOut
}

/* ------------------------------------------------------------------ *
 * Palette — sun-faded enamel over galvanised pipe, which is what a
 * municipal park in Kerala actually looks like after a monsoon or two.
 * ------------------------------------------------------------------ */

export const PALETTE = {
  /**
   * PLAY KIT is deliberately the most saturated thing in the whole world. A
   * municipal playground is repainted every couple of years in whatever primary
   * enamel the contractor has, and in the reference photograph it reads as a
   * block of pure red and yellow against an otherwise muted waterfront. The
   * sun-faded values these used to carry were honest about the paint and wrong
   * about the picture: from 200 m the park went grey-brown and vanished.
   * The kerb, verge and paving below stay faded — only the kit shouts.
   */
  steelRed: '#d4291a',
  steelYellow: '#f2ad12',
  steelBlue: '#1c6fc4',
  steelGreen: '#2f7d4f',
  steelWhite: '#e8e4d8',
  galvanised: '#9aa1a5',
  /** Moulded plastic chutes and seats are glossier and brighter than paint. */
  plasticRed: '#e8321f',
  plasticYellow: '#ffbe16',
  plasticBlue: '#1a7ad8',
  plasticGreen: '#2eb152',
  /** Tent fabric on the shade canopies: the brightest surface in the park. */
  canopyWhite: '#f7f4ec',
  /** The shaded underside of that fabric, so the roofs read as solid. */
  canopyUnder: '#cfc8b6',
  concrete: '#b3aea2',
  kerbWhite: '#ded8c8',
  kerbRed: '#b5402f',
  wood: '#8a6a44',
  /** Rubber safety tiles under the equipment — terracotta and green. */
  matRed: '#8e4a3a',
  matGreen: '#3f6b4e',
  paver: '#a2957f',
  grass: '#4c7a3f',
  sand: '#c6b189',
  shrubDark: '#2f5c37',
  shrubLight: '#4b8545',
  bark: '#5b4733',
} as const

/* ------------------------------------------------------------------ *
 * Build kit — every static part is merged into one geometry with vertex
 * colours, so the whole park's fixed structure costs a single draw call
 * per material family instead of one per bolt.
 * ------------------------------------------------------------------ */

export type Placement = {
  position?: Vec3
  /** Euler angles in radians, XYZ order. */
  rotation?: Vec3
  scale?: Vec3 | number
  /** Multiplies the colour: < 1 for shaded or grimy, > 1 for sun-bleached. */
  shade?: number
}

export type PartList = {
  /** Adds one primitive, baked into place with its colour. */
  add: (geometry: BufferGeometry, color: string, placement?: Placement) => void
  /**
   * Adds an already-coloured geometry (typically another PartList's merge
   * output) under a further transform. WHY: a swing frame is easiest to model
   * in its own local frame and then dropped into the world by one rotation and
   * one translation, which is impossible with per-part Euler angles alone.
   */
  addBaked: (geometry: BufferGeometry, placement?: Placement) => void
  /** Merges everything added so far into one geometry. */
  merge: () => BufferGeometry
  readonly length: number
}

function placementMatrix(placement: Placement): Matrix4 {
  scratchPosition.set(...(placement.position ?? [0, 0, 0]))
  scratchEuler.set(...(placement.rotation ?? [0, 0, 0]))
  scratchQuaternion.setFromEuler(scratchEuler)
  const scale = placement.scale ?? 1
  if (typeof scale === 'number') scratchScale.setScalar(scale)
  else scratchScale.set(...scale)
  return scratchMatrix.compose(scratchPosition, scratchQuaternion, scratchScale)
}

const scratchPosition = new Vector3()
const scratchQuaternion = new Quaternion()
const scratchEuler = new Euler()
const scratchScale = new Vector3()
const scratchMatrix = new Matrix4()
const scratchColor = new Color()

export function createPartList(): PartList {
  const parts: BufferGeometry[] = []

  return {
    add(geometry, color, placement = {}) {
      // mergeGeometries() demands identical attribute sets, and the polyhedra
      // (icosahedron, octahedron) ship non-indexed while boxes and cylinders
      // ship indexed. Normalising to non-indexed is the only way to mix them.
      const baked = geometry.index ? geometry.toNonIndexed() : geometry.clone()
      baked.applyMatrix4(placementMatrix(placement))

      // Colours go in linear space: Color() converts from sRGB on assignment,
      // which is exactly what a vertexColors material expects.
      scratchColor.set(color)
      const shade = placement.shade ?? 1
      const count = baked.getAttribute('position').count
      const colors = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) {
        colors[i * 3] = scratchColor.r * shade
        colors[i * 3 + 1] = scratchColor.g * shade
        colors[i * 3 + 2] = scratchColor.b * shade
      }
      baked.setAttribute('color', new Float32BufferAttribute(colors, 3))

      // Drop anything the merge partners might not carry.
      for (const name of Object.keys(baked.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') {
          baked.deleteAttribute(name)
        }
      }

      parts.push(baked)
      geometry.dispose()
    },

    addBaked(geometry, placement = {}) {
      // Cloned, so the same sub-assembly can be stamped down many times.
      const baked = geometry.index ? geometry.toNonIndexed() : geometry.clone()
      baked.applyMatrix4(placementMatrix(placement))
      parts.push(baked)
    },

    merge() {
      if (parts.length === 0) return new BufferGeometry()
      const merged = mergeGeometries(parts) ?? new BufferGeometry()
      for (const part of parts) part.dispose()
      parts.length = 0
      merged.computeBoundingSphere()
      return merged
    },

    get length() {
      return parts.length
    },
  }
}

/* ------------------------------------------------------------------ *
 * The equipment schedule — the single source of truth for where each
 * piece stands. playZones derives its queue points from this table.
 * ------------------------------------------------------------------ */

export type EquipmentKind =
  | 'swings'
  | 'slide'
  | 'seesaw'
  | 'roundabout'
  | 'climber'
  | 'rockers'
  | 'sandpit'
  /**
   * The multi-level fort: three roofed towers linked by bridges, with two
   * tube slides and a climbing wall. There is exactly one, and it is the
   * centrepiece of the park. See `FORT` for its dimensions.
   */
  | 'structure'

export type EquipmentPiece = {
  id: string
  kind: EquipmentKind
  /** Centre of the piece in world metres. */
  x: number
  z: number
  /** Rotation about Y in radians, applied to the piece's local frame. */
  yaw: number
  /** Swing bays / rocker count where it matters, else 1. */
  bays: number
  /** Rope length for swings, chute length for slides — drives the motion. */
  size: number
  /** Toddler kit sits lower and moves gently. */
  toddler: boolean
  /** Human-readable, for zone labels. */
  label: string
}

/* ------------------------------------------------------------------ *
 * The fort — the park's centrepiece, big enough to need its own table.
 * ------------------------------------------------------------------ */

/**
 * Dimensions of the multi-level fort, in the piece's own LOCAL frame
 * (local +x runs along the three towers, local +z is the yellow-slide side).
 * PlayEquipment builds from this; ParkFurniture lays matting from it; the
 * planting sampler and the clearance audit measure against it. One table.
 */
export const FORT = {
  /** West (tallest) to east. `half` is half the square deck footprint. */
  towers: [
    { lx: -3.3, lz: 0, deck: 2.4, half: 1.0 },
    { lx: 0.9, lz: 0, deck: 1.6, half: 1.0 },
    { lx: 4.6, lz: 0, deck: 1.0, half: 0.9 },
  ],
  /** Eaves sit this far above a deck; the apex this far above the eaves. */
  roofClear: 1.95,
  roofRise: 0.95,
  /** Deck slab thickness, and the height of the guard rail above a deck. */
  deckThickness: 0.09,
  railHeight: 0.62,
  /**
   * Tube slides as plan beziers in the local frame: start, control, end, with
   * the entry deck index and the tube's inside radius. The height profile is
   * the same steep-then-flat curve a real chute has (see `chuteHeight`).
   */
  tubes: [
    {
      from: [-3.3, -1.0] as const,
      control: [-3.3, -3.4] as const,
      to: [-5.9, -4.6] as const,
      tower: 0,
      radius: 0.44,
    },
    {
      from: [0.9, 1.0] as const,
      control: [0.9, 3.2] as const,
      to: [3.5, 4.4] as const,
      tower: 1,
      radius: 0.4,
    },
  ],
  /**
   * Plan obstacle, as local rectangles: the tower-and-bridge core, then one
   * corridor per tube slide. A union of three rects is a far tighter fit than
   * the 12 x 10 m bounding box, which would otherwise swallow two benches and
   * a path. `distanceToFort` measures against these.
   */
  obstacles: [
    // The core reaches further than the towers do: -5.4 takes in the ladder at
    // the west end and 6.5 the climbing wall at the east. Both used to fall
    // outside it, which left them standing on bare grass with the planting
    // sampler free to grow a shrub through them.
    [-5.4, -1.2, 6.5, 1.2],
    [-6.5, -5.2, -2.3, -0.8],
    [-0.1, 0.8, 4.1, 5.0],
  ] as const,
} as const

/** Height of a chute `t` of the way down from `deck` to its run-out. */
export function chuteHeight(t: number, deck: number, runOut = 0.3): number {
  return runOut + (deck - runOut) * Math.pow(1 - t, 1.7)
}

/** Quadratic bezier, used for the tube-slide plan curves. */
export function bezier2(
  from: readonly [number, number],
  control: readonly [number, number],
  to: readonly [number, number],
  t: number,
): readonly [number, number] {
  const u = 1 - t
  return [
    u * u * from[0] + 2 * u * t * control[0] + t * t * to[0],
    u * u * from[1] + 2 * u * t * control[1] + t * t * to[1],
  ]
}

/** Turns a world point into the fort's local frame. Inverse of `toWorld`. */
export function fortLocal(x: number, z: number): readonly [number, number] {
  const piece = equipmentById('play-fort')
  if (!piece) return [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
  const dx = x - piece.x
  const dz = z - piece.z
  const cos = Math.cos(piece.yaw)
  const sin = Math.sin(piece.yaw)
  // toWorld is x' = x cos + z sin, z' = -x sin + z cos; this is its transpose.
  return [dx * cos - dz * sin, dx * sin + dz * cos]
}

/**
 * Plan distance in metres from a world point to the fort, 0 if the point is
 * underneath it. Use this, not a radius around `play-fort`: the fort is an
 * 11 m long L, and a circle big enough to contain it would wrongly condemn
 * half the north court.
 */
export function distanceToFort(x: number, z: number): number {
  const [lx, lz] = fortLocal(x, z)
  let best = Number.POSITIVE_INFINITY
  for (const [x0, z0, x1, z1] of FORT.obstacles) {
    const ox = Math.max(x0 - lx, 0, lx - x1)
    const oz = Math.max(z0 - lz, 0, lz - z1)
    best = Math.min(best, Math.hypot(ox, oz))
  }
  return best
}

/* ------------------------------------------------------------------ *
 * THE SCHEDULE, DERIVED
 *
 * Every table from here to the end of this section used to be a list of
 * hand-typed survey coordinates drawn against a 132 x 42 m rectangle. The park
 * is an L now — 1,722 m2 in two arms 14-15 m deep — and those coordinates put
 * the climber, nine benches, three canopies, nine lamps and forty crowd zones
 * outside it, most of them in the canal.
 *
 * So nothing below is typed. Each piece is placed by WHICH ARM it belongs to,
 * HOW FAR along that arm, and HOW FAR ACROSS it, and `plan.ts` turns that into
 * survey metres by MEASURING the outline. Re-strike `ARM_DEPTH` or
 * `TREE_LIGHT_CLEARANCE` in `outline.ts` — which the client has already been
 * offered — and the whole schedule follows the new shape instead of staying
 * behind in the old one.
 *
 * WHERE THINGS GO, in the client's words: "Playground in the walkway arm,
 * quiet seating and gazebos in the canal arm", and "along the canal edge, a
 * railing and benches facing the water and the Pappanji".
 * ------------------------------------------------------------------ */

/**
 * How wide the L's three gates stand open, metres. Wide enough for a pram and
 * somebody coming the other way, which is what a municipal park gate is.
 * Declared here because the entrance table below is built from it.
 */
export const GATE_WIDTH = 4.6

/**
 * A piece of play kit, as a position on an arm rather than a coordinate.
 *
 * `t` is distance along the walkway arm, 0 at the canal corner and 1 at the far
 * end. `across` is -1 at the walkway edge, +1 at the inner edge. `clear` is
 * how far inside the boundary the piece's centre must stand — its own
 * footprint plus its safety matting plus the hedge and kerb band — and is what
 * `seat` enforces when a bend in the outline takes the nominal spot away.
 */
type EquipmentPlacement = Omit<EquipmentPiece, 'x' | 'z'> & {
  t: number
  across: number
  clear: number
}

/**
 * The play kit, down the walkway arm.
 *
 * ORDERED NORTH TO SOUTH, and spread over the arm's whole 104 m run so the
 * walk down it passes something new every twenty metres instead of arriving at
 * one dense court. The kit sits on the WALKWAY side of the spine (negative
 * `across`) where the arm is widest and the view is of the palms; the spine
 * itself runs up the inner side (see `WALKWAY_SPINE`).
 *
 * THE FORT IS THE EXCEPTION, and it is worth saying why. Its own published
 * obstacle union is 12.8 x 10.1 m, which is most of an arm that averages
 * 14.2 m across: there is no latitude on this arm where a path can pass it on
 * BOTH sides. It is therefore seated where the arm is widest below the corner
 * — and turned a quarter circle, so its long axis runs ALONG the arm rather
 * than across it — and the spine passes on its inner side alone. The corner
 * itself, which is the only part of the park wider still, is kept clear: it is
 * where the bridge gate lands and where both arms' paving meets.
 */
const EQUIPMENT_PLAN: readonly EquipmentPlacement[] = [
  {
    id: 'slide-big',
    kind: 'slide',
    t: 0.08,
    across: -0.3,
    clear: 4.2,
    // A few degrees off the grid: nothing in a real park is laid out square.
    yaw: 0.07,
    bays: 1,
    size: 2.6,
    toddler: false,
    label: 'tall slide',
  },
  {
    id: 'swings-main',
    kind: 'swings',
    t: 0.19,
    across: -0.26,
    clear: 4.4,
    // Four bays make 7.8 m of frontage; the arc sweeps along the arm, not
    // across it, so the matting lies in the arm's length.
    yaw: Math.PI / 2 + 0.06,
    bays: 4,
    size: 2.2,
    toddler: false,
    label: 'big swings',
  },
  {
    id: 'roundabout',
    kind: 'roundabout',
    t: 0.29,
    across: -0.2,
    clear: 3.2,
    yaw: 0,
    bays: 1,
    size: 2.3,
    toddler: false,
    label: 'roundabout',
  },
  {
    id: 'seesaw-north',
    kind: 'seesaw',
    t: 0.37,
    across: -0.24,
    clear: 2.6,
    yaw: Math.PI / 2 + 0.08,
    bays: 1,
    size: 1.8,
    toddler: false,
    label: 'seesaw',
  },
  {
    id: 'seesaw-south',
    kind: 'seesaw',
    t: 0.43,
    across: -0.24,
    clear: 2.6,
    yaw: Math.PI / 2 - 0.06,
    bays: 1,
    size: 1.8,
    toddler: false,
    label: 'seesaw',
  },
  {
    id: 'climber',
    kind: 'climber',
    t: 0.51,
    across: -0.2,
    clear: 3.4,
    yaw: 0.25,
    bays: 1,
    size: 2.4,
    toddler: false,
    label: 'jungle gym',
  },
  {
    id: 'swings-tots',
    kind: 'swings',
    t: 0.58,
    across: -0.22,
    clear: 3.0,
    yaw: Math.PI / 2 - 0.12,
    bays: 3,
    size: 1.5,
    toddler: true,
    label: 'baby swings',
  },
  {
    /* THE CENTREPIECE. `t` picks the widest stretch of the arm below the
     * corner (the outline is 15.3 m across here against a 14.2 m mean) and the
     * quarter turn lays its 12.8 m length along the arm. `across` is measured,
     * then `seat` guarantees the 5.4 m its own geometry needs. */
    id: 'play-fort',
    kind: 'structure',
    t: 0.665,
    across: -0.12,
    clear: 5.4,
    yaw: -Math.PI / 2 + 0.07,
    bays: 3,
    size: 2.4,
    toddler: false,
    label: 'adventure fort',
  },
  {
    id: 'slide-tots',
    kind: 'slide',
    t: 0.77,
    across: -0.3,
    clear: 2.6,
    yaw: Math.PI / 2,
    bays: 1,
    size: 1.5,
    toddler: true,
    label: 'small slide',
  },
  {
    id: 'rockers',
    kind: 'rockers',
    t: 0.83,
    across: -0.3,
    clear: 2.2,
    yaw: 0.12,
    bays: 3,
    size: 0.55,
    toddler: true,
    label: 'spring rockers',
  },
  {
    id: 'rockers-lawn',
    kind: 'rockers',
    t: 0.89,
    across: -0.26,
    clear: 2.0,
    yaw: -0.3,
    bays: 2,
    size: 0.5,
    toddler: true,
    label: 'lawn rockers',
  },
  {
    id: 'sandpit',
    kind: 'sandpit',
    t: 0.96,
    across: -0.14,
    clear: 4.6,
    yaw: 0,
    bays: 1,
    size: 4.2,
    toddler: true,
    label: 'sand pit',
  },
]

/**
 * The schedule as drawn, in LAYOUT coordinates.
 *
 * The layout frame and the placed frame are the same frame today — see
 * `PARK_TURN` — so this is `EQUIPMENT_PLAN` evaluated against the outline. It
 * is kept as a separate step rather than folded away because `placePoint`,
 * `layoutPoint` and `placeYaw` are the one place a future move goes, and a
 * table that skipped them would be the piece that did not travel.
 */
const EQUIPMENT_LAYOUT: readonly EquipmentPiece[] = EQUIPMENT_PLAN.map((plan) => {
  const [nx, nz] = onWalkwayArm(plan.t, plan.across)
  const [x, z] = seat(nx, nz, plan.clear)
  return {
    id: plan.id,
    kind: plan.kind,
    x,
    z,
    yaw: plan.yaw,
    bays: plan.bays,
    size: plan.size,
    toddler: plan.toddler,
    label: plan.label,
  }
})

/**
 * The equipment, placed. Same twelve pieces and the same ids the crowd, the
 * animation and the audio key off; new ground under them.
 */
export const EQUIPMENT: readonly EquipmentPiece[] = EQUIPMENT_LAYOUT.map((piece) => {
  const [x, z] = placePoint(piece.x, piece.z)
  return { ...piece, x, z, yaw: placeYaw(piece.yaw) }
})

export function equipmentById(id: string): EquipmentPiece | undefined {
  return EQUIPMENT.find((piece) => piece.id === id)
}

/* ------------------------------------------------------------------ *
 * The play areas: every piece's safety surface, and the open ground
 * kept round it.
 * ------------------------------------------------------------------ */

/**
 * Metres of open ground kept round every play area: no shrub, no low crown and
 * no hedge planter inside it. The owner, stuck behind shrubs at the tall slide:
 * "UX is important. Remove these things; it's difficult to go here and play."
 * `park/playClearance.ts` adds the walk-in lanes; `park/planting.ts` and
 * `isHedgeOpening` below both read this.
 */
export const PLAY_CLEAR = 4

/** One play area: a rectangle in a piece's local frame, or a disc. */
export type PlayArea =
  | {
      kind: 'rect'
      pieceId: string
      x: number
      z: number
      cos: number
      sin: number
      x0: number
      z0: number
      x1: number
      z1: number
    }
  | { kind: 'circle'; pieceId: string; x: number; z: number; r: number }

function rect(piece: EquipmentPiece, x0: number, z0: number, x1: number, z1: number): PlayArea {
  return {
    kind: 'rect',
    pieceId: piece.id,
    x: piece.x,
    z: piece.z,
    cos: Math.cos(piece.yaw),
    sin: Math.sin(piece.yaw),
    x0,
    z0,
    x1,
    z1,
  }
}

/** `ParkFurniture.pieceRect`, as local bounds: `length` along local x, slid by `shift`. */
function centredRect(piece: EquipmentPiece, length: number, width: number, shift = 0): PlayArea {
  return rect(piece, shift - length / 2, -width / 2, shift + length / 2, width / 2)
}

/**
 * Every piece's safety surface. MIRRORS `ParkFurniture`'s matting loop: change
 * the matting there and change it here (tests/unit/parkClear.test.ts checks
 * every slot's prompt and seat lands on or beside one of these).
 */
function buildPlayAreas(): PlayArea[] {
  const out: PlayArea[] = []
  for (const piece of EQUIPMENT) {
    switch (piece.kind) {
      case 'structure':
        for (const [x0, z0, x1, z1] of FORT.obstacles) {
          out.push(rect(piece, x0 - 0.9, z0 - 0.9, x1 + 0.9, z1 + 0.9))
        }
        break
      case 'swings': {
        const span = (piece.bays - 1) * (piece.toddler ? 1.45 : 1.8) + 2.4
        out.push(centredRect(piece, span, piece.size * 2.6))
        break
      }
      case 'slide':
        out.push(centredRect(piece, piece.size * 1.9 + 3.6, 3.1, 1.1))
        break
      case 'seesaw':
        out.push(centredRect(piece, piece.size * 2 + 1.4, 2.4))
        break
      case 'sandpit':
        // The sand and its kerb of painted blocks.
        out.push({ kind: 'circle', pieceId: piece.id, x: piece.x, z: piece.z, r: piece.size / 2 + 0.35 })
        break
      default:
        out.push({
          kind: 'circle',
          pieceId: piece.id,
          x: piece.x,
          z: piece.z,
          r: piece.kind === 'rockers' ? 3.4 : piece.size + 1.1,
        })
    }
  }
  return out
}

export const PLAY_AREAS: readonly PlayArea[] = buildPlayAreas()

/** Plan distance from a point to one play area, 0 inside it. */
export function distanceToArea(area: PlayArea, x: number, z: number): number {
  if (area.kind === 'circle') return Math.max(0, Math.hypot(x - area.x, z - area.z) - area.r)
  const dx = x - area.x
  const dz = z - area.z
  // The transpose of `site.toWorld` (x' = x cos + z sin, z' = -x sin + z cos).
  const lx = dx * area.cos - dz * area.sin
  const lz = dx * area.sin + dz * area.cos
  const ox = Math.max(area.x0 - lx, 0, lx - area.x1)
  const oz = Math.max(area.z0 - lz, 0, lz - area.z1)
  return Math.hypot(ox, oz)
}

/** Plan distance, Veli frame, to the nearest play area; 0 on one. */
export function distanceToPlayArea(x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY
  for (const area of PLAY_AREAS) best = Math.min(best, distanceToArea(area, x, z))
  return best
}

/* ------------------------------------------------------------------ *
 * Paths — curving runs that follow the L and join both arms through
 * the corner.
 * ------------------------------------------------------------------ */

/** Paved width of the arm spines, the corner, the gate aprons and the spurs. */
export const SPINE_WIDTH = 3
const CANAL_WALK_WIDTH = 2.6
const CORNER_WIDTH = 3.4
const APRON_WIDTH = 4.6
const SPUR_WIDTH = 2.4

/**
 * Where the walkway spine runs ACROSS its arm: hard over towards the inner
 * edge.
 *
 * Not a taste decision. The fort's obstacle union reaches 5.0 m west of its
 * own centre, and the arm is 15.3 m wide where it stands, so the spine has to
 * commit to one side of it. The inner side is the right one: it leaves the
 * wide, walkway-facing half for the play kit and its matting, and it puts the
 * walk where the hedge looks out over the tree's clearing.
 */
const SPINE_ACROSS = 0.68

/** How far the spine keeps off the fort's plan obstacle, metres. */
const FORT_STANDOFF = 1.1

/**
 * The spine's x at a survey z, pulled west of the fort wherever the fort
 * reaches the centre line.
 *
 * MEASURED against `distanceToFort`, which is the fort's own published
 * obstacle union, rather than against a radius: the fort is an L and a circle
 * big enough to hold it would push the spine out of the park.
 */
function spineXAt(z: number, baseX: number): number {
  let x = baseX
  for (let step = 0; step < 80 && distanceToFort(x, z) < FORT_STANDOFF; step += 1) {
    x -= 0.2
  }
  return x
}

/**
 * The spine down the walkway arm, as a polyline. Nine vertices: enough that a
 * straight run between two of them stays on an arm that bends by 5 m over its
 * length, and that the dodge round the fort reads as a curve rather than a
 * dog-leg.
 */
const WALKWAY_SPINE_VERTICES = 9

export const WALKWAY_SPINE: readonly Vec2[] = Array.from(
  { length: WALKWAY_SPINE_VERTICES },
  (_, i) => {
    const t = i / (WALKWAY_SPINE_VERTICES - 1)
    const [baseX, z] = onWalkwayArm(t, SPINE_ACROSS)
    return seat(spineXAt(z, baseX), z, SPINE_WIDTH / 2 + 0.4)
  },
)

/** The canal walk, as a polyline: the promenade along the water's edge. */
const CANAL_WALK_VERTICES = 4

export const CANAL_WALK: readonly Vec2[] = Array.from(
  { length: CANAL_WALK_VERTICES },
  (_, i) => {
    const t = i / (CANAL_WALK_VERTICES - 1)
    const [x, z] = onCanalWalk(t)
    return seat(x, z, CANAL_WALK_WIDTH / 2 + 0.4)
  },
)

/**
 * The corner: where the canal walk and the walkway spine meet.
 *
 * Seated between the two so the join is a real piece of paving a person can
 * stand on rather than a vertex, and so the client's "joining both arms
 * through the corner" is one continuous surface.
 */
export const PARK_CORNER: Vec2 = (() => {
  const canalEnd = CANAL_WALK[CANAL_WALK.length - 1]
  const spineHead = WALKWAY_SPINE[0]
  return seat(
    (canalEnd[0] + spineHead[0]) / 2,
    (canalEnd[1] + spineHead[1]) / 2,
    CORNER_WIDTH / 2 + 0.4,
  )
})()

export type Entrance = {
  id: string
  x: number
  z: number
  /** How wide the approach reads on the ground, metres. */
  width: number
  /** Heading INTO the park: radians, 0 = +x (east), +PI/2 = +z (south). */
  into: number
  /** The one that looks straight back at the bridge. */
  main: boolean
}

/** How far inside the boundary an entrance's standing point sits, metres. */
const ENTRANCE_INSET = 0.9

/**
 * How deep a point `into` must still find park, metres. The heading is taken
 * towards the nearest point this far in, which is the only derivation that
 * works on a concave outline: on the L's rounded inside corner a normal taken
 * off the nearest EDGE can point along the arc rather than into the park.
 */
const ENTRANCE_SIGHT = 5

/**
 * An entrance, from a point ON the boundary.
 *
 * `into` is the bearing from that point to the nearest ground `ENTRANCE_SIGHT`
 * metres inside — point-tested, so it is right on the arc and at the bends —
 * and the published position is `ENTRANCE_INSET` along it, which puts the
 * standing area on park ground rather than half in the hedge.
 */
function entranceFrom(id: string, on: Vec2, width: number, main = false): Entrance {
  const deep = seat(on[0], on[1], ENTRANCE_SIGHT)
  const into = Math.atan2(deep[1] - on[1], deep[0] - on[0])
  const [x, z] = seat(
    on[0] + Math.cos(into) * ENTRANCE_INSET,
    on[1] + Math.sin(into) * ENTRANCE_INSET,
    0.6,
  )
  return { id, x, z, width, into, main }
}

/** The same, but keeping a gate's own published heading. */
function entranceAtGate(gate: Gate, width: number, main: boolean): Entrance {
  const [x, z] = seat(
    gate.x + Math.cos(gate.into) * ENTRANCE_INSET,
    gate.z + Math.sin(gate.into) * ENTRANCE_INSET,
    0.6,
  )
  return { id: gate.id, x, z, width, into: gate.into, main }
}

/** The nearest point of the outline to a survey point. */
function nearestOnOutline(x: number, z: number): Vec2 {
  let best: Vec2 = PARK_OUTLINE[0]
  let bestD = Number.POSITIVE_INFINITY
  const n = PARK_OUTLINE.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [ax, az] = PARK_OUTLINE[j]
    const [bx, bz] = PARK_OUTLINE[i]
    const vx = bx - ax
    const vz = bz - az
    const len2 = vx * vx + vz * vz
    let t = len2 > 0 ? ((x - ax) * vx + (z - az) * vz) / len2 : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const px = ax + vx * t
    const pz = az + vz * t
    const d = Math.hypot(x - px, z - pz)
    if (d < bestD) {
      bestD = d
      best = [px, pz]
    }
  }
  return best
}

/**
 * Every way in.
 *
 * THE FIRST THREE ARE THE CLIENT'S GATES, and they are Agent 1's, not this
 * file's: `PARK_GATES` seats them on the outline by deriving each from the
 * thing it faces — the bridge's Tree-Side apron foot, the rain tree, and the
 * far end of the walkway arm — and they already cut real 4.6 m gaps in the
 * hedge. This file does not move them; it only publishes the standing point
 * just inside each.
 *
 * The rest are the open gaps where paving reaches the edge, on all four sides,
 * which is the older instruction ("accessible freely from everywhere") still
 * governing where the two do not conflict. Each is derived from a point ON the
 * boundary, so a change of shape slides them along it instead of stranding
 * them.
 */
const ENTRANCES_LAYOUT: readonly Entrance[] = [
  entranceAtGate(PARK_GATES[0], 5.2, true),
  entranceAtGate(PARK_GATES[1], GATE_WIDTH, false),
  entranceAtGate(PARK_GATES[2], GATE_WIDTH, false),
  // The canal bank, facing the water and the effigy: two of them, so the bank
  // the client asked to keep open has somewhere to arrive from.
  entranceFrom('bank-west', nearestOnOutline(...onCanalRail(0.2)), 3.6),
  entranceFrom('bank-east', nearestOnOutline(...onCanalRail(0.62)), 3.6),
  // The canal arm's west end, looking down the bank towards the Pappanji.
  entranceFrom(
    'canal-west-end',
    nearestOnOutline(CANAL_RUN[0] - 2, onCanalArm(0)[1]),
    3.4,
  ),
  // The walkway edge: where the promenade's own crowd steps across.
  entranceFrom('walkway-north', nearestOnOutline(...onWalkwayArm(0.3, -1.2)), 4),
  entranceFrom('walkway-mid', nearestOnOutline(...onWalkwayArm(0.56, -1.2)), 4),
  entranceFrom('walkway-south', nearestOnOutline(...onWalkwayArm(0.86, -1.2)), 4),
  // The inner edge, facing the tree's clearing, south of the tree gate.
  entranceFrom('clearing-side', nearestOnOutline(...onWalkwayArm(0.44, 1.2)), 3.4),
]

/** Every way in, placed. */
export const ENTRANCES: readonly Entrance[] = ENTRANCES_LAYOUT.map((entrance) => {
  const [x, z] = placePoint(entrance.x, entrance.z)
  return { ...entrance, x, z, into: placeHeading(entrance.into) }
})

/** The one entrance that is a built gate with piers and a lintel. */
export const MAIN_ENTRANCE: Entrance =
  ENTRANCES.find((entrance) => entrance.main) ?? ENTRANCES[0]

export type PathRun = {
  /** Start and end in world metres; paths are straight runs with a width. */
  from: readonly [number, number]
  to: readonly [number, number]
  width: number
}

/** A paved route: an ordered polyline and the width it is laid at. */
export type PathRoute = { readonly line: readonly Vec2[]; readonly width: number }

/**
 * THE PAVED NETWORK, as routes rather than as loose runs.
 *
 * `PATHS` below is this list cut into straight runs and `PARK_WALKWAYS` in
 * `playZones` is this list's polylines, so the crowd's routes and the paving
 * under them are the same thing by construction. They used to be two tables
 * that had to be kept in step by hand, and one of them had already drifted
 * 0.795 m off the other.
 *
 * Both arms are joined through the corner, which is the client's requirement,
 * and every gate has an apron onto the network, which is what makes all three
 * reachable from inside.
 */
const ROUTES_LAYOUT: readonly PathRoute[] = (() => {
  const canalEnd = CANAL_WALK[CANAL_WALK.length - 1]
  const spineHead = WALKWAY_SPINE[0]
  const spineTail = WALKWAY_SPINE[WALKWAY_SPINE.length - 1]
  const gateCorner = ENTRANCES_LAYOUT[0]
  const gateTree = ENTRANCES_LAYOUT[1]
  const gateFar = ENTRANCES_LAYOUT[2]
  // The gate aprons run to the nearest vertex of the network, so each one is a
  // real connection rather than a stub that happens to touch.
  const nearestOnSpine = (x: number, z: number): Vec2 => {
    let best = spineHead
    let bestD = Number.POSITIVE_INFINITY
    for (const p of [...WALKWAY_SPINE, ...CANAL_WALK, PARK_CORNER]) {
      const d = Math.hypot(p[0] - x, p[1] - z)
      if (d < bestD) {
        bestD = d
        best = p
      }
    }
    return best
  }
  // One spur across the play side, from the spine out to the courts, so the
  // kit is reached on paving and not only over the grass.
  const spurFrom = WALKWAY_SPINE[3]
  const spurTo = seat(...onWalkwayArm(0.39, -0.62), SPUR_WIDTH / 2 + 0.4)
  return [
    { line: [...CANAL_WALK, PARK_CORNER], width: CANAL_WALK_WIDTH },
    { line: [PARK_CORNER, ...WALKWAY_SPINE], width: SPINE_WIDTH },
    { line: [[canalEnd[0], canalEnd[1]], [spineHead[0], spineHead[1]]], width: CORNER_WIDTH },
    { line: [[gateCorner.x, gateCorner.z], nearestOnSpine(gateCorner.x, gateCorner.z)], width: 5.2 },
    { line: [[gateTree.x, gateTree.z], nearestOnSpine(gateTree.x, gateTree.z)], width: APRON_WIDTH },
    { line: [[gateFar.x, gateFar.z], [spineTail[0], spineTail[1]]], width: APRON_WIDTH },
    { line: [[spurFrom[0], spurFrom[1]], spurTo], width: SPUR_WIDTH },
  ]
})()

/** The paved routes, placed. */
export const PATH_ROUTES: readonly PathRoute[] = ROUTES_LAYOUT.map((route) => ({
  line: route.line.map((p) => placePoint(p[0], p[1])),
  width: route.width,
}))

/**
 * The park's paving, as straight runs — the form the renderer, the planting
 * sampler, the footstep surface and the hedge-opening test all read.
 */
export const PATHS: readonly PathRun[] = PATH_ROUTES.flatMap((route) =>
  route.line.slice(0, -1).map((from, i) => ({
    from,
    to: route.line[i + 1],
    width: route.width,
  })),
)

/** The spine walk as a placed line, for anything that wants to stand on it. */
export const PARK_SPINE: readonly [Vec2, Vec2] = [
  placePoint(WALKWAY_SPINE[0][0], WALKWAY_SPINE[0][1]),
  placePoint(
    WALKWAY_SPINE[WALKWAY_SPINE.length - 1][0],
    WALKWAY_SPINE[WALKWAY_SPINE.length - 1][1],
  ),
]

/**
 * THE CANAL-EDGE RAILING, in the client's words: "along the canal edge, a
 * railing and benches facing the water and the Pappanji".
 *
 * A railing rather than the hedge, along this stretch alone, because the point
 * of this edge is the view: a 1.15 m clipped hedge between a bench and the
 * effigy would be the one place in the park where the boundary hides what the
 * boundary is for. `hedgeRuns` tags these runs `rail` and the renderer and
 * `navigation/festivalSolids` both build from that one list, so the barrier
 * you see and the barrier you walk into are still the same object.
 */
export const RAIL = {
  /** Top rail height, metres: a leaning rail, not a screen. */
  height: 1.05,
  /** Thickness across the line — posts and two rails. */
  thickness: 0.12,
  /** Post pitch along the run. */
  pitch: 2.2,
} as const

/** The stretch of boundary that is railed rather than hedged, as survey z. */
const RAIL_Z_LIMIT = CANAL_EDGE_Z + 3.2

/** Is this boundary point on the canal edge, where the railing goes? */
export function isCanalEdge(x: number, z: number): boolean {
  return z <= RAIL_Z_LIMIT && x <= CANAL_ARM_EAST + 1
}

export type BenchSpec = {
  id: string
  x: number
  z: number
  /** Point the seated person looks at, so parents face the play. */
  lookAt: readonly [number, number]
}

/** How far out over the water a bank bench looks, metres. */
const WATER_VIEW = 26

/**
 * The benches.
 *
 * SIX ON THE BANK, facing the water and the Pappanji, in the row between the
 * railing and the canal walk — the client asked for those by name. FOUR more
 * are the quiet seating in the canal arm, set back on the lawn under the
 * gazebos. The remaining SIX are in the playground, each aimed at a piece of
 * kit so a parent sitting down is watching their own child.
 */
const BENCHES_LAYOUT: readonly BenchSpec[] = (() => {
  const out: BenchSpec[] = []
  const aimAt = (id: string, at: Vec2, target: readonly [number, number], clear: number) => {
    const [x, z] = seat(at[0], at[1], clear)
    out.push({ id, x, z, lookAt: target })
  }
  // b01..b06 — the bank row, looking north over the canal at the effigy.
  for (let i = 0; i < 6; i += 1) {
    const t = 0.08 + (i / 5) * 0.72
    const at = onCanalBenchRow(t)
    aimAt(`b0${i + 1}`, at, [at[0], at[1] - WATER_VIEW], 1.1)
  }
  // b07..b10 — quiet seating on the canal arm's lawn, under the gazebos,
  // turned back towards the water so the whole arm faces one way.
  for (let i = 0; i < 4; i += 1) {
    const t = 0.18 + (i / 3) * 0.48
    // The last three stand where typed: on the arm's own line b08 and b09 came
    // out in the middle of the paving, in the way of the walk to the tree gate.
    const typed: Record<number, Vec2> = { 1: [337.25, 1540], 2: [337.5, 1542.5], 3: [344.5, 1537.25] }
    const at: Vec2 = typed[i] ?? onCanalArm(t, 0.52)
    aimAt(
      i === 3 ? 'b10' : `b0${i + 7}`,
      at,
      [at[0] + 1.2, at[1] - 9],
      1.4,
    )
  }
  // b10 — the last of the quiet seats, east of the third gazebo. It stood
  // half a metre off b11, inside it, in the walk in to the tall slide.
  // b11..b16 — the playground, each one aimed at the kit it serves, on the
  // open grass BESIDE it: off the rubber matting, off the paving, and clear of
  // the 4 m walk-in lane to every play place. They used to be strung down one
  // line of the arm (`across` 0.34) whatever stood on it, which put four of
  // them on the matting and b15 inside the fort. (tests: park-water, "keeps
  // the playground benches off the play kit".)
  const watched: readonly (readonly [string, string, Vec2])[] = [
    ['b11', 'slide-big', [351.5, 1544.25]],
    ['b12', 'swings-main', [344.75, 1549.75]],
    ['b13', 'roundabout', [352.25, 1560.25]],
    ['b14', 'climber', [354, 1584.75]],
    ['b15', 'play-fort', [355, 1606.5]],
    ['b16', 'sandpit', [355, 1636.25]],
  ]
  for (const [id, target, at] of watched) {
    const piece = EQUIPMENT_LAYOUT.find((item) => item.id === target)
    /* istanbul ignore next -- every id above is in EQUIPMENT_PLAN */
    if (!piece) continue
    aimAt(id, at, [piece.x, piece.z], 1.3)
  }
  return out
})()

/** The benches, placed. Each still looks at exactly what it was aimed at. */
export const BENCHES: readonly BenchSpec[] = BENCHES_LAYOUT.map((bench) => {
  const [x, z] = placePoint(bench.x, bench.z)
  return { ...bench, x, z, lookAt: placePoint(bench.lookAt[0], bench.lookAt[1]) }
})

export type LampSpec = {
  x: number
  z: number
  /** Taller posts on the spine, shorter in the courts. */
  height: number
}

/**
 * CLEARANCE AUDIT. The fort's tallest finial, at 5.66 m, is the highest thing
 * in the park; the 5 m spine lamps come second. The rain tree is a different
 * matter here from what it was: the park's outline stands
 * `TREE_LIGHT_CLEARANCE` (15 m) clear of the lit crown's widest reach, so
 * NOTHING in this park is under the canopy at all and `canopyClearanceAt`
 * returns Infinity everywhere inside the outline. The planting sampler still
 * asks — the day the clearance dial is re-struck it will start to matter
 * again, and a check that only exists while it fires is a check that is not
 * there when it is needed.
 */
const LAMP_SPINE_COUNT = 7

/**
 * The lamp posts.
 *
 * ORDER MATTERS AND IT IS LOAD-BEARING: `Lighting` strings its festoons
 * between CONSECUTIVE posts of height >= 5, so the seven 5 m posts come first
 * and in walking order down the spine. A re-sort here is a festoon strung
 * diagonally across the park; putting a tall post in the canal arm is a string
 * hanging over open water.
 */
const LAMPS_LAYOUT: readonly LampSpec[] = (() => {
  const out: LampSpec[] = []
  // Seven tall posts down the walkway spine, just off its play side, so the
  // festoons hang over the walk.
  for (let i = 0; i < LAMP_SPINE_COUNT; i += 1) {
    const t = 0.03 + (i / (LAMP_SPINE_COUNT - 1)) * 0.94
    const [baseX, z] = onWalkwayArm(t, SPINE_ACROSS - 0.16)
    const [x, zz] = seat(spineXAt(z, baseX), z, 1.4)
    out.push({ x, z: zz, height: 5 })
  }
  // Three on the canal walk, lighting the bank and the bench row.
  for (let i = 0; i < 3; i += 1) {
    const t = 0.15 + (i / 2) * 0.6
    const [cx, cz] = onCanalWalk(t)
    const [x, z] = seat(cx + 1.6, cz + 1.4, 1.4)
    out.push({ x, z, height: 4.2 })
  }
  // Four over the play courts, on the walkway side of the kit.
  for (const t of [0.14, 0.33, 0.6, 0.87]) {
    const [x, z] = seat(...onWalkwayArm(t, -0.66), 1.4)
    out.push({ x, z, height: 4.2 })
  }
  return out
})()

/**
 * The lamp posts, placed. ORDER IS PRESERVED — see above.
 */
export const LAMPS: readonly LampSpec[] = LAMPS_LAYOUT.map((lamp) => {
  const [x, z] = placePoint(lamp.x, lamp.z)
  return { ...lamp, x, z }
})

/* ------------------------------------------------------------------ *
 * Shade canopies — the open-sided, pale-roofed gazebos dotted round a
 * Kerala park. Visually they do a lot of work: a peaked white roof is the
 * one surface here that catches whatever light there is, so after dark
 * they read as bright shapes floating over the dark lawn.
 * ------------------------------------------------------------------ */

export type CanopySpec = {
  id: string
  x: number
  z: number
  /** Roof radius at the eaves, in metres. */
  radius: number
  /** Height of the eaves above ground. */
  eaves: number
  /** How far the apex rises above the eaves. */
  rise: number
  /** 6 for the hexagonal shelters, 4 for the square ones. */
  sides: number
  /** Where someone sheltering under it is most likely to be looking. */
  lookAt: readonly [number, number]
}

/**
 * The gazebos.
 *
 * THREE IN THE CANAL ARM — the client's "quiet seating and gazebos in the
 * canal arm" — set on the lawn behind the bench row and looking back out over
 * the water. THREE in the walkway arm, each beside a play court, which is
 * where a parent actually wants shade.
 *
 * Each is seated with its own eaves radius plus the kerb band as clearance, so
 * a 3 m roof never overhangs the hedge.
 */
const CANOPIES_LAYOUT: readonly CanopySpec[] = (() => {
  const out: CanopySpec[] = []
  const add = (
    id: string,
    at: Vec2,
    radius: number,
    eaves: number,
    rise: number,
    sides: number,
    look: readonly [number, number],
  ) => {
    const [x, z] = seat(at[0], at[1], radius + 0.5)
    out.push({ id, x, z, radius, eaves, rise, sides, lookAt: look })
  }
  // c1..c3 — the canal arm, looking out at the water.
  for (let i = 0; i < 3; i += 1) {
    const t = 0.24 + (i / 2) * 0.4
    const at = onCanalArm(t, 0.26)
    add(
      `c${i + 1}`,
      at,
      i === 1 ? 3.4 : 3,
      i === 1 ? 2.7 : 2.55,
      i === 1 ? 1.5 : 1.3,
      6,
      [at[0], at[1] - WATER_VIEW],
    )
  }
  // c4..c6 — the walkway arm, each looking at the nearest court.
  const beside: readonly (readonly [string, string, number, number])[] = [
    ['c4', 'swings-main', 0.25, 3],
    ['c5', 'climber', 0.47, 2.8],
    ['c6', 'rockers', 0.86, 3],
  ]
  for (const [id, target, t, radius] of beside) {
    const piece = EQUIPMENT_LAYOUT.find((item) => item.id === target)
    /* istanbul ignore next */
    if (!piece) continue
    add(
      id,
      onWalkwayArm(t, 0.18),
      radius,
      radius === 2.8 ? 2.4 : 2.55,
      radius === 2.8 ? 1.2 : 1.3,
      radius === 2.8 ? 4 : 6,
      [piece.x, piece.z],
    )
  }
  return out
})()

/** The shade canopies, placed. */
export const CANOPIES: readonly CanopySpec[] = CANOPIES_LAYOUT.map((canopy) => {
  const [x, z] = placePoint(canopy.x, canopy.z)
  return { ...canopy, x, z, lookAt: placePoint(canopy.lookAt[0], canopy.lookAt[1]) }
})

/** Plan distance to the nearest canopy's eaves line, or Infinity if there are none. */
export function distanceToCanopy(x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY
  for (const canopy of CANOPIES) {
    best = Math.min(best, Math.hypot(x - canopy.x, z - canopy.z) - canopy.radius)
  }
  return best
}

/* ------------------------------------------------------------------ *
 * The boundary, the gate, and the walk from the bridge
 * ------------------------------------------------------------------ */

/** Shortest plan distance from a point to a segment. */
function distanceToSegment(x: number, z: number, from: Vec2, to: Vec2): number {
  const dx = to[0] - from[0]
  const dz = to[1] - from[1]
  const lengthSquared = dx * dx + dz * dz
  if (lengthSquared === 0) return Math.hypot(x - from[0], z - from[1])
  let t = ((x - from[0]) * dx + (z - from[1]) * dz) / lengthSquared
  t = Math.min(1, Math.max(0, t))
  return Math.hypot(x - (from[0] + dx * t), z - (from[1] + dz * t))
}

/**
 * The boundary hedge the client asked for — "boundary wall or hedge".
 *
 * A hedge rather than a wall, deliberately: this park spent a development
 * cycle with a 1.5 m compound wall, lost it to "accessible freely from
 * everywhere", and is now asked for an enclosure again. A clipped hedge is
 * both at once — it reads unmistakably as the edge of a park, it is solid so
 * nobody walks through it, and it is low enough that the park is still VISIBLE
 * from the approach and the canal bank instead of being a box.
 */
export const HEDGE = {
  /** Clipped height, metres. Above the eye line of a child, below an adult's. */
  height: 1.15,
  /** Thickness across the line. */
  thickness: 0.8,
  /** Centre line, metres inside the boundary — just inside the kerb band. */
  inset: 1,
} as const

/** Clear ground kept either side of an opening, beyond the opening's width. */
const OPENING_FLARE = 1.2

/** Shorter than this and a stub of hedge is not worth planting. */
const MIN_HEDGE_RUN = 1.5

/**
 * THE PROMENADE SIDE IS OPEN ALMOST EVERYWHERE.
 *
 * The walkway arm's long east edge faces the promenade, and the owner asked
 * for the park to be enterable from the walking area "from everywhere … not
 * small entry exits". So along that edge the hedge is not a run with three
 * doorways in it any more but a row of short clipped planters: `planter`
 * metres of box, then `pitch - planter` metres open, all the way down. The
 * boundary still reads as a boundary from the water; a body walking down the
 * promenade is never more than a few steps from a way in.
 *
 * Laid off survey z rather than arc length: the edge runs within a few
 * degrees of north-south, so z is its arc length to within 1 %, and a pattern
 * keyed on z is the same pattern whichever bends the outline is drawn with.
 */
export const PROMENADE_EDGE = {
  /** Length of each hedge planter along the edge, metres. */
  planter: 3,
  /** One planter plus one opening, metres. 6 m open, 4.5 m of it clear to a body. */
  pitch: 9,
  /** A boundary point this close inside the walkway-side edge counts as on it. */
  band: 4,
} as const

/** Is this boundary point on the walkway arm's promenade-facing edge? */
export function isPromenadeEdge(x: number, z: number): boolean {
  return (
    z > CANAL_EDGE_Z + 3 &&
    z < WALKWAY_ARM_SOUTH + 1 &&
    x > parkEastEdgeAt(z) - PROMENADE_EDGE.band
  )
}

/**
 * Is the promenade edge PLANTED at this z, at least `margin` metres inside a
 * planter's ends? Only meaningful where `isPromenadeEdge` holds.
 */
export function promenadeEdgePlanted(z: number, margin = 0): boolean {
  const { planter, pitch } = PROMENADE_EDGE
  const m = (((z - CANAL_EDGE_Z) % pitch) + pitch) % pitch
  return m >= margin && m <= planter - margin
}

/** Is the boundary OPEN here — an entrance, or a path arriving at the edge? */
export function isHedgeOpening(x: number, z: number): boolean {
  // The promenade side first: open everywhere between its planters.
  if (isPromenadeEdge(x, z) && !promenadeEdgePlanted(z)) return true
  // And wherever the play kit is near the edge: a planter there stood between
  // the walkway and a slide, and the owner asked for those to go.
  if (distanceToPlayArea(x, z) < PLAY_CLEAR + HEDGE.thickness / 2) return true
  /*
   * THE THREE GATES OF THE L COME FIRST, and they are the reason this function
   * is the only place the question is asked. The renderer plants from
   * `hedgeRuns`, `navigation/festivalSolids` makes those same runs solid, so a
   * gap in the planting and a gap in the collision are the same gap by
   * construction. This file's history records a cycle spent with a wall the
   * renderer drew and the raster did not know about, then a cycle with the
   * reverse; the gates the client asked for at the bridge foot, facing the
   * tree and at the far end would be the third if they were listed anywhere
   * but here.
   */
  for (const gate of PARK_GATES) {
    if (Math.hypot(x - gate.x, z - gate.z) < GATE_WIDTH / 2 + OPENING_FLARE) return true
  }
  for (const entrance of ENTRANCES) {
    if (Math.hypot(x - entrance.x, z - entrance.z) < entrance.width / 2 + OPENING_FLARE) {
      return true
    }
  }
  for (const run of PATHS) {
    if (distanceToSegment(x, z, run.from, run.to) < run.width / 2 + 0.6) return true
  }
  return false
}

export type HedgeRun = { from: Vec2; to: Vec2 }

/**
 * The hedge as the runs that are actually planted: the boundary inset by
 * `HEDGE.inset`, minus a gap at every entrance and wherever paving reaches the
 * edge.
 *
 * ONE function, read by the renderer AND by `navigation/festivalSolids`. That
 * is the whole design: a gap in the planting and a gap in the collision are
 * the same gap, so the park can never grow an invisible wall across a gateway
 * or a visible hedge you can stroll through.
 */
export function hedgeRuns(): HedgeRun[] {
  const runs: HedgeRun[] = []
  const step = 0.5
  for (let edge = 0; edge < PARK_CORNERS.length; edge += 1) {
    const a = PARK_CORNERS[edge]
    const b = PARK_CORNERS[(edge + 1) % PARK_CORNERS.length]
    const inward = PARK_EDGE_INWARD[edge]
    const from: Vec2 = [a[0] + inward[0] * HEDGE.inset, a[1] + inward[1] * HEDGE.inset]
    const to: Vec2 = [b[0] + inward[0] * HEDGE.inset, b[1] + inward[1] * HEDGE.inset]
    const length = Math.hypot(to[0] - from[0], to[1] - from[1])
    const steps = Math.max(1, Math.round(length / step))
    const at = (t: number): Vec2 => [
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t,
    ]

    let spanStart: number | null = null
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps
      const point = at(t)
      const open = isHedgeOpening(point[0], point[1])
      if (open) {
        if (spanStart !== null && (t - spanStart) * length >= MIN_HEDGE_RUN) {
          runs.push({ from: at(spanStart), to: at((i - 1) / steps) })
        }
        spanStart = null
      } else if (spanStart === null) {
        spanStart = t
      }
    }
    if (spanStart !== null && (1 - spanStart) * length >= MIN_HEDGE_RUN) {
      runs.push({ from: at(spanStart), to: at(1) })
    }
  }
  return runs
}

/**
 * The main gate: two masonry piers, a lintel across them and a signboard on it
 * reading "Park" in English and Malayalam.
 *
 * `at` is the centre of the opening ON the boundary line — the gate stands in
 * the boundary, not inside the park — and `into` is the heading through it.
 * Both are derived from the same layout point the `main-gate` entrance is, so
 * the gate and the crowd's arrival point cannot drift apart.
 */
export const GATE = {
  /*
   * ON THE L'S CORNER GATE, which is the outline's own nearest point to the
   * bridge's Tree-Side apron foot. It used to be a layout point on the park's
   * west edge, and when the park became an L that point ended up 26.5 m
   * outside its own park — a masonry gate, a lintel and a signboard standing
   * in open ground with no hedge either side of them, and the client's
   * tree-to-park walk-through arriving at it and stopping.
   *
   * `PARK_GATES[0]` is derived from the bridge, so the main gate now follows
   * the bridge the way the brief says it should ("close to the bridge, so a
   * person crossing reaches the park gate within about 20-30 m") instead of
   * following a corner of a rectangle that no longer exists.
   */
  at: [PARK_GATES[0].x, PARK_GATES[0].z] as Vec2,
  into: PARK_GATES[0].into,
  /** Clear opening between the piers. */
  width: MAIN_ENTRANCE.width,
  /** Each pier, in plan. */
  pier: 0.7,
  /** Pier height, and the lintel that spans them. */
  pierHeight: 3.1,
  lintelDepth: 0.5,
  /** The signboard on the lintel. */
  signWidth: 2.8,
  signHeight: 0.9,
  /** What it says. The brief asks for both. */
  signEnglish: 'Park',
  signMalayalam: 'പാർക്ക്',
} as const

/** Width of the approach walk from the bridge foot, metres. */
const APPROACH_WIDTH = 4

/**
 * The paved walk from the bridge's Land 2 ramp foot to the park gate.
 *
 * OUTSIDE the park, which is why it is not in `PATHS`: `isInsidePark` gates
 * most of what reads that table, and a run outside the extent would be
 * filtered out of half of them and silently kept in the other half.
 * `ParkFurniture` paves these and `navigation/festivalSolids` makes them
 * sound like stone underfoot.
 *
 * Three runs, not one diagonal: straight off the apron, a turn, then square
 * into the gate — which is how a municipal footpath is actually laid, and it
 * means the walker is lined up with the gate before they reach it.
 */
export const APPROACH_PATHS: readonly PathRun[] = (() => {
  /*
   * THE TREE-SIDE FOOT, not the Party-Side one. `BRIDGE_FOOT_WORLD` below is
   * the north apron, which is what the park hung off while it stood across the
   * water; the park is back on Tree Side, so the approach has to start at the
   * other end of the deck or it begins over the channel.
   */
  const foot: Vec2 = BRIDGE_FOOT_TREE_SIDE
  const gate = GATE.at
  // The last stretch runs along the gate's own axis, so "square into the gate"
  // survives the gate moving.
  const square: Vec2 = [
    gate[0] - Math.cos(GATE.into) * 4,
    gate[1] - Math.sin(GATE.into) * 4,
  ]
  const bend: Vec2 = [foot[0], foot[1] + (square[1] - foot[1]) * 0.45]
  return [
    { from: foot, to: bend, width: APPROACH_WIDTH },
    { from: bend, to: square, width: APPROACH_WIDTH },
    { from: square, to: gate, width: APPROACH_WIDTH },
  ]
})()

/**
 * Street lamps along that walk — the brief asks for them by name.
 *
 * Taller than the park's own posts (5.5 m against 5) because they light a
 * public footpath rather than a lawn, and spaced off the approach polyline
 * rather than listed, so they follow it if the gate or the bridge moves.
 * NOT in `LAMPS`: `Lighting` strings festoons between consecutive 5 m posts in
 * that list, and a street lamp joining the chain would hang bulbs out over the
 * open ground between the park and the canal.
 */
export const APPROACH_LAMPS: readonly LampSpec[] = (() => {
  // Arc length along the whole dog-leg, so the spacing does not restart at
  // every corner and leave two posts standing a metre apart on the bend.
  const spans = APPROACH_PATHS.map((run) => ({
    run,
    length: Math.hypot(run.to[0] - run.from[0], run.to[1] - run.from[1]),
  }))
  const total = spans.reduce((sum, span) => sum + span.length, 0)
  const offset = APPROACH_WIDTH / 2 + 0.9
  const spacing = 8
  const lamps: LampSpec[] = []
  let side = 1
  for (let along = 3; along < total - 1.5; along += spacing, side = -side) {
    let remaining = along
    for (const span of spans) {
      if (remaining > span.length && span !== spans[spans.length - 1]) {
        remaining -= span.length
        continue
      }
      const { run } = span
      const ux = (run.to[0] - run.from[0]) / (span.length || 1)
      const uz = (run.to[1] - run.from[1]) / (span.length || 1)
      lamps.push({
        x: run.from[0] + ux * remaining - uz * offset * side,
        z: run.from[1] + uz * remaining + ux * offset * side,
        height: 5.5,
      })
      break
    }
  }
  return lamps
})()

/**
 * Instanced parts are placed in world space by their instance matrices, so the
 * geometry's own bounding sphere (one swing seat, say) would make three cull
 * the whole batch the moment that one seat left the frustum. Replacing it with
 * a sphere around the park keeps culling correct AND useful: from the Parade
 * Ground the entire park is still skipped in one test.
 */
export function coverPark(geometry: BufferGeometry): BufferGeometry {
  geometry.boundingSphere = new Sphere(new Vector3(...PARK_CENTRE), PARK_RADIUS)
  return geometry
}

/** Direction (radians, 0 = +x, growing towards +z) from a point to a target. */
export function faceTowards(
  x: number,
  z: number,
  target: readonly [number, number],
): number {
  return Math.atan2(target[1] - z, target[0] - x)
}

/**
 * three.js rotation-y that makes a part's local +x axis point along a world
 * heading. Local +x maps to world (cos(-yaw), ·, sin(-yaw)) under rotation-y,
 * so the yaw we need is the negated heading.
 */
export function yawForHeading(heading: number): number {
  return -heading
}
