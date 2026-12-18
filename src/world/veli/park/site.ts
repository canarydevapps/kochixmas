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
  CHANNEL,
  OPEN_WATER,
  TREE as COMPOSED_TREE,
} from '../../marine/composition'

export type Vec3 = readonly [number, number, number]
export type Vec2 = readonly [number, number]

/* ------------------------------------------------------------------ *
 * The ground itself
 * ------------------------------------------------------------------ */

/**
 * The rain tree, re-measured against the reference photographs: a 31 m canopy
 * radius whose lumpy crown reaches 34.6 m at its widest, with the rim hanging
 * between 6.97 m and 10.56 m above the ground and rising towards the apex.
 *
 * The park's west strip (the spine walk, the main entrance and three lamp
 * posts) sits UNDER that crown, which is the whole point of a rain tree — it
 * is the shade people queue in. Nothing of ours reaches the underside: see
 * `UNDER_CANOPY_HEIGHT_LIMIT` and the audit note on LAMPS.
 */
export const TREE = {
  x: 294.9,
  z: 1576.8,
  canopyRadius: 31,
  /** Widest reach of the crown, lumps included. */
  halfSpread: 34.6,
  /** Lowest and highest the rim hangs, around the circle. */
  rimHeightMin: 6.97,
  rimHeightMax: 10.56,
  /** Trunk and buttress roots: build nothing, and walk nobody, inside this. */
  trunkKeepOut: 4.5,
} as const

/**
 * The most a structure may stand inside the crown. The rim is at 6.97 m at its
 * lowest, so 6.5 m leaves half a metre of air even under the lowest lump.
 */
export const UNDER_CANOPY_HEIGHT_LIMIT = 6.5

/** Is this point beneath the rain tree's crown? */
export function underCanopy(x: number, z: number): boolean {
  return Math.hypot(x - TREE.x, z - TREE.z) < TREE.halfSpread
}

/**
 * Headroom in metres at a point: Infinity in the open, otherwise the lowest
 * the canopy underside can be there. The dome rises towards the apex, so the
 * rim minimum is a safe lower bound everywhere inside.
 */
export function canopyClearanceAt(x: number, z: number): number {
  if (!underCanopy(x, z)) return Number.POSITIVE_INFINITY
  const r = Math.hypot(x - TREE.x, z - TREE.z) / TREE.halfSpread
  // Linear from the rim up towards the apex is pessimistic, which is what a
  // clearance check wants to be.
  return TREE.rimHeightMin + (25 - TREE.rimHeightMin) * (1 - r) * 0.5
}

/**
 * Veli Ground's real eastern boundary is NOT the bounding box — the polygon
 * runs from (353.2, 1490.6) in the north to (368.2, 1752) in the south, so the
 * usable east edge slides ~15 m eastwards over the length of the ground. Build
 * to this line, never to the bbox, or the park ends up in the street.
 */
const EAST_EDGE_FROM = { x: 353.2, z: 1490.6 } as const
const EAST_EDGE_TO = { x: 368.2, z: 1752 } as const

/** True eastern boundary of the ground at a given z. */
export function groundEastEdgeAt(z: number): number {
  const t = (z - EAST_EDGE_FROM.z) / (EAST_EDGE_TO.z - EAST_EDGE_FROM.z)
  return EAST_EDGE_FROM.x + t * (EAST_EDGE_TO.x - EAST_EDGE_FROM.x)
}

/** The park's own edge sits this far inside the surveyed ground boundary. */
export const EDGE_INSET = 1.6

/* ------------------------------------------------------------------ *
 * THE LAYOUT FRAME, and where it now stands
 * ------------------------------------------------------------------ */

/**
 * The park's own length, along its spine, metres. FROZEN.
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
export const PARK_LENGTH = 132

/** Down-frame edge of the layout, and its width datum. */
const LAYOUT_SOUTH = 1660

/**
 * The park as drawn, in the LAYOUT FRAME. Nothing is built outside it.
 *
 * `west` is the straight long edge the spine runs behind; the opposite long
 * edge follows the surveyed Veli Ground boundary and therefore SLIDES — see
 * `layoutEastEdgeAt`. That trapezoid is the park's authored shape and it
 * travelled with it.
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

/** The layout's sliding long edge, at a layout z. Internal: a layout number. */
function layoutEastEdgeAt(z: number): number {
  return groundEastEdgeAt(z) - EDGE_INSET
}

/**
 * The offset `Scene.tsx` carries the whole Veli cluster by, recomputed from
 * the two points it is the difference of rather than copied. Everything in the
 * composition — the bridge, the channel, the open water — is a WORLD number;
 * everything this module publishes is a SURVEY number; these convert.
 */
const VELI_TO_WORLD: Vec2 = [COMPOSED_TREE[0] - TREE.x, COMPOSED_TREE[1] - TREE.z]

/** The Veli survey x of a composed-world x. */
function veliXOf(worldX: number): number {
  return worldX - VELI_TO_WORLD[0]
}

/** The Veli survey z of a composed-world z. */
function veliZOf(worldZ: number): number {
  return worldZ - VELI_TO_WORLD[1]
}

/** A placed (survey-frame) park point, in composed world metres. */
export function parkToWorld(x: number, z: number): Vec2 {
  return [x + VELI_TO_WORLD[0], z + VELI_TO_WORLD[1]]
}

/** A composed-world point in the Veli survey frame. Inverse of `parkToWorld`. */
export function worldToPark(x: number, z: number): Vec2 {
  return [veliXOf(x), veliZOf(z)]
}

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
const CHANNEL_FAR_Z = Math.min(...CHANNEL.map((p) => p[1]))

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
 * The quarter turn the park took on its way across, radians, as a plan
 * HEADING offset (0 = +x east, +PI/2 = +z south).
 *
 * Land 2 is about 90 m deep between the canal and the end of the terrain and
 * the park is 132 m long, so it only fits with its long side running ALONG the
 * canal — which is also what the brief asks for. Turning by -90 degrees is the
 * one quarter turn that brings the park's main edge (the west one, the side
 * the paths and the entrance apron are on) round to FACE the bridge.
 */
export const PARK_TURN = -Math.PI / 2

/**
 * Where the layout's (west, north) corner landed: the park's south-west
 * corner on Land 2, survey metres.
 *
 * x: the far end of the park is `BANK_CLEARANCE` short of the water, and the
 *    park is `PARK_LENGTH` long, so this is both of those back from the bank.
 * z: `GATE_APPROACH` up-frame of the bridge foot.
 */
const ANCHOR_X = veliXOf(LAND2_WATER_EDGE_X - BANK_CLEARANCE - PARK_LENGTH)
const ANCHOR_Z = veliZOf(BRIDGE_FOOT_WORLD[1] - GATE_APPROACH)

/**
 * A layout point, placed. THE move, in two lines.
 *
 * The turn is -90 degrees, which sends layout (dx, dz) to (dz, -dx): the
 * layout's long axis (+z) comes out along +x, so the park lies east-west along
 * the canal, and the layout's west edge comes out facing +z — towards the
 * bridge.
 */
export function placePoint(x: number, z: number): Vec2 {
  return [ANCHOR_X + (z - LAYOUT.north), ANCHOR_Z - (x - LAYOUT.west)]
}

/** The exact inverse of `placePoint`. */
export function layoutPoint(x: number, z: number): Vec2 {
  return [LAYOUT.west - (z - ANCHOR_Z), LAYOUT.north + (x - ANCHOR_X)]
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
 * The park's four corners, placed, in layout order — so corner 0 is still the
 * one the layout calls (west, north), whichever compass corner that now is.
 * The renderer's lawn quad, its kerb band and its hedge are all laid off this
 * one list.
 */
export const PARK_CORNERS: readonly Vec2[] = [
  placePoint(LAYOUT.west, LAYOUT.north),
  placePoint(layoutEastEdgeAt(LAYOUT.north), LAYOUT.north),
  placePoint(layoutEastEdgeAt(LAYOUT.south), LAYOUT.south),
  placePoint(LAYOUT.west, LAYOUT.south),
]

/**
 * Unit vector pointing INTO the park from edge `i`, the edge from corner `i`
 * to corner `i + 1`. Derived from the polygon rather than written down: the
 * move turned every one of them, and a hand-kept table of axis directions is
 * precisely the kind of copy that goes stale here.
 */
export const PARK_EDGE_INWARD: readonly Vec2[] = PARK_CORNERS.map((a, i) => {
  const b = PARK_CORNERS[(i + 1) % PARK_CORNERS.length]
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len = Math.hypot(dx, dz) || 1
  // Both normals of the edge; keep the one that points at the centroid.
  const nx = -dz / len
  const nz = dx / len
  let cx = 0
  let cz = 0
  for (const corner of PARK_CORNERS) {
    cx += corner[0] / PARK_CORNERS.length
    cz += corner[1] / PARK_CORNERS.length
  }
  const towards = (cx - (a[0] + dx / 2)) * nx + (cz - (a[1] + dz / 2)) * nz
  return (towards >= 0 ? [nx, nz] : [-nx, -nz]) as Vec2
})

/**
 * The park's placed bounding box.
 *
 * Still the same four field names — `audio/site` hangs the children's-voices
 * emitter on their centre and the renderer's lawn sampler reads them — but
 * they are now DERIVED from the placed corners instead of being the layout's
 * own edges. The park is axis-aligned either way: a quarter turn maps a
 * bounding box onto a bounding box.
 */
export const PARK = {
  west: Math.min(...PARK_CORNERS.map((c) => c[0])),
  north: Math.min(...PARK_CORNERS.map((c) => c[1])),
  south: Math.max(...PARK_CORNERS.map((c) => c[1])),
  /** Only for culling / LOD maths — the real far edge varies. */
  eastApprox: Math.max(...PARK_CORNERS.map((c) => c[0])),
} as const

/**
 * The park's sliding boundary — the layout's east edge — as a placed z at a
 * placed x. This is the north edge now: the park is wider at its bridge end
 * than at its far end, by the same 7.6 m it always was.
 */
export function parkNorthEdgeAt(x: number): number {
  const lz = LAYOUT.north + (x - ANCHOR_X)
  return placePoint(layoutEastEdgeAt(lz), lz)[1]
}

/** Centre of the park, used for LOD distance tests and bounding spheres. */
export const PARK_CENTRE: Vec3 = [
  (PARK.west + PARK.eastApprox) / 2,
  0,
  (PARK.north + PARK.south) / 2,
]

/** Radius of a sphere that contains the whole park, for frustum culling. */
export const PARK_RADIUS = 92

/**
 * Is this point inside the park's extent and clear of the rain tree?
 *
 * Asked and answered in the LAYOUT frame, by mapping the point back through
 * `layoutPoint`. That is why the move cost this function nothing: the shape it
 * tests is the shape that was drawn, wherever that shape has been put.
 *
 * EXTENT, NOT ENCLOSURE — still. The hedge on the boundary is solid and
 * `festivalSolids` makes it so, but this predicate answers "is this the
 * park?", which is what the planting sampler, the zone audit and the crowd's
 * open-ground test all actually ask. Use `hedgeRuns` for the barrier.
 */
export function isInsidePark(x: number, z: number, margin = 0): boolean {
  const [lx, lz] = layoutPoint(x, z)
  if (lz < LAYOUT.north + margin || lz > LAYOUT.south - margin) return false
  if (lx < LAYOUT.west + margin || lx > layoutEastEdgeAt(lz) - margin) return false
  // The rain tree is 200 m away on Land 1 now, so this never fires — it is
  // kept because it is the park's rule, not the tree's, and the day anything
  // is parked under a crown again it should still hold.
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

/**
 * The schedule as drawn, in LAYOUT coordinates. `EQUIPMENT` below is this list
 * placed; read that one unless you are the move itself.
 */
const EQUIPMENT_LAYOUT: readonly EquipmentPiece[] = [
  {
    id: 'play-fort',
    kind: 'structure',
    x: 336.5,
    z: 1540.5,
    // A few degrees off the grid: nothing in a real park is laid out square.
    yaw: 0.07,
    bays: 3,
    size: 2.4,
    toddler: false,
    label: 'adventure fort',
  },
  {
    id: 'swings-main',
    kind: 'swings',
    /**
     * MOVED OUT OF THE NORTH COURT, to the open south-east lawn.
     *
     * Four bays make 7.8 m of frontage and 5.7 m of swept matting, and once
     * the channel took the park's northern 28 m the court between the new
     * boundary and the fort's safety surface was 10 m deep — enough for one
     * big piece, not two. The tall slide kept the court (it lies flat along
     * the court's width); the swings took the lawn, which had 20 m of nothing
     * between the sand pit and the perimeter loop.
     */
    x: 345,
    z: 1644,
    yaw: 0.1,
    bays: 4,
    size: 2.2,
    toddler: false,
    label: 'big swings',
  },
  {
    id: 'slide-big',
    kind: 'slide',
    /**
     * Pulled south out of the lost strip and turned a quarter: the chute now
     * runs EAST, so its 8.5 m of matting lies along the court's width rather
     * than across the 10 m that is left between the boundary and the fort.
     * Children slide out towards the water, which is the view.
     */
    x: 343.5,
    z: 1533,
    yaw: 0,
    bays: 1,
    size: 2.6,
    toddler: false,
    label: 'tall slide',
  },
  {
    id: 'climber',
    kind: 'climber',
    // Moved out of the north court to make room for the fort, which now owns
    // that block. The monkey bars read as a second-string piece beside it, so
    // they earn more of the eye down on the south lawn.
    x: 330.8,
    z: 1610,
    yaw: 0.25,
    bays: 1,
    size: 2.4,
    toddler: false,
    label: 'jungle gym',
  },
  {
    id: 'roundabout',
    kind: 'roundabout',
    x: 342.5,
    z: 1557,
    yaw: 0,
    bays: 1,
    size: 2.3,
    toddler: false,
    label: 'roundabout',
  },
  {
    id: 'seesaw-north',
    kind: 'seesaw',
    x: 327.5,
    z: 1554.5,
    yaw: 0.08,
    bays: 1,
    size: 1.8,
    toddler: false,
    label: 'seesaw',
  },
  {
    id: 'seesaw-south',
    kind: 'seesaw',
    x: 327.5,
    z: 1561.5,
    yaw: -0.06,
    bays: 1,
    size: 1.8,
    toddler: false,
    label: 'seesaw',
  },
  {
    id: 'rockers',
    kind: 'rockers',
    x: 338.6,
    z: 1573,
    yaw: 0.12,
    bays: 3,
    size: 0.55,
    toddler: true,
    label: 'spring rockers',
  },
  {
    id: 'swings-tots',
    kind: 'swings',
    x: 330,
    z: 1596,
    yaw: -0.12,
    bays: 3,
    size: 1.5,
    toddler: true,
    label: 'baby swings',
  },
  {
    id: 'slide-tots',
    kind: 'slide',
    x: 342,
    z: 1599,
    yaw: Math.PI / 2,
    bays: 1,
    size: 1.5,
    toddler: true,
    label: 'small slide',
  },
  {
    id: 'rockers-lawn',
    kind: 'rockers',
    x: 330.5,
    z: 1626,
    yaw: -0.3,
    bays: 2,
    size: 0.5,
    toddler: true,
    label: 'lawn rockers',
  },
  {
    id: 'sandpit',
    kind: 'sandpit',
    x: 336,
    z: 1631,
    yaw: 0,
    bays: 1,
    size: 4.2,
    toddler: true,
    label: 'sand pit',
  },
]

/**
 * The equipment, placed on Land 2. Same twelve pieces, same spacing, same
 * relative bearings — one rigid transform away from where they were drawn.
 */
export const EQUIPMENT: readonly EquipmentPiece[] = EQUIPMENT_LAYOUT.map((piece) => {
  const [x, z] = placePoint(piece.x, piece.z)
  return { ...piece, x, z, yaw: placeYaw(piece.yaw) }
})

export function equipmentById(id: string): EquipmentPiece | undefined {
  return EQUIPMENT.find((piece) => piece.id === id)
}

/* ------------------------------------------------------------------ *
 * Paths, benches, lamps — fixed tables so the crowd simulation and the
 * renderer place people on the paving, not in the flower beds.
 * ------------------------------------------------------------------ */

/**
 * The spine, 4.3 m inside the layout's west edge — A LAYOUT NUMBER.
 *
 * On Land 2 that edge faces the bridge, so the spine now runs EAST-WEST along
 * the park's near side. `PARK_SPINE` below is the placed line; use that if you
 * want to put something on it.
 */
export const SPINE_X = 322.3
export const SPINE_WIDTH = 3.2

/**
 * Where the main gate stands, as a layout z on the west edge.
 *
 * Chosen so the placed gate comes out beside the bridge: the layout's west
 * edge runs from the park's far end to its bridge end as z grows, and 1650
 * puts the gate 10 m short of that end — close enough to the bridge for the
 * brief's 20-30 m walk, far enough from the corner for its piers and a hedge
 * return. The spine passes it at right angles, so the apron is 4 m long.
 */
const GATE_LAYOUT_Z = 1650

export type Entrance = {
  id: string
  x: number
  z: number
  /** How wide the approach reads on the ground, metres. */
  width: number
  /** Heading INTO the park: radians, 0 = +x (east), +PI/2 = +z (south). */
  into: number
  /** The one that looks straight back at the rain tree. */
  main: boolean
}

/**
 * Every way in, in LAYOUT coordinates. `ENTRANCES` below is this list placed.
 *
 * ONE OF THEM IS A GATE NOW. `main-gate` is real: masonry piers, a lintel and
 * a "Park" signboard (see `GATE`), facing the bridge, because that is what the
 * client asked for in writing. The other nine are what they have been since
 * the compound wall came down — the places the paving arrives at the edge, on
 * all four sides — and they stay OPEN gaps in the hedge, because nothing in
 * the new instruction asks for them to be closed and the older instruction
 * ("accessible freely from everywhere") still governs where the two do not
 * conflict. `hedgeRuns` leaves a gap at every one of them.
 *
 * Each sits 0.8 m inside the line, so the standing area is on park ground.
 */
const ENTRANCES_LAYOUT: readonly Entrance[] = [
  /* THE MAIN GATE, on the edge that faces the bridge. The walk from the far
   * ramp foot to this point is `GATE_APPROACH` plus the 0.8 m setback and a
   * little sideways: 24 m, inside the 20-30 m the brief asks for, measured in
   * `tests/unit/park-water.test.ts` rather than asserted here. */
  { id: 'main-gate', x: LAYOUT.west + 0.8, z: GATE_LAYOUT_Z, width: 5.2, into: 0, main: true },
  // The old main approach, with its apron and its festoon arch. It kept both
  // and lost only the title: on Land 2 it opens onto the open ground at the
  // park's far end rather than onto the rain tree.
  { id: 'west-main', x: LAYOUT.west + 0.8, z: 1577, width: 5.2, into: 0, main: false },
  { id: 'west-north', x: LAYOUT.west + 0.8, z: 1541, width: 3.4, into: 0, main: false },
  { id: 'west-south', x: LAYOUT.west + 0.8, z: 1630, width: 3.4, into: 0, main: false },
  { id: 'north-court', x: 331, z: LAYOUT.north + 0.8, width: 6, into: Math.PI / 2, main: false },
  { id: 'north-east', x: 346, z: LAYOUT.north + 0.8, width: 6, into: Math.PI / 2, main: false },
  {
    id: 'east-court',
    x: layoutEastEdgeAt(1558) - 0.8,
    z: 1558,
    width: 4,
    into: Math.PI,
    main: false,
  },
  {
    id: 'east-lawn',
    x: layoutEastEdgeAt(1612) - 0.8,
    z: 1612,
    width: 4,
    into: Math.PI,
    main: false,
  },
  { id: 'south-west', x: 330, z: LAYOUT.south - 0.8, width: 5, into: -Math.PI / 2, main: false },
  { id: 'south-east', x: 348, z: LAYOUT.south - 0.8, width: 5, into: -Math.PI / 2, main: false },
]

/** Every way in, placed. */
export const ENTRANCES: readonly Entrance[] = ENTRANCES_LAYOUT.map((entrance) => {
  const [x, z] = placePoint(entrance.x, entrance.z)
  return { ...entrance, x, z, into: placeHeading(entrance.into) }
})

/** The one entrance that is a built gate. */
export const MAIN_ENTRANCE: Entrance =
  ENTRANCES.find((entrance) => entrance.main) ?? ENTRANCES[0]

export type PathRun = {
  /** Start and end in world metres; paths are axis-ish rectangles. */
  from: readonly [number, number]
  to: readonly [number, number]
  width: number
}

const PATHS_LAYOUT: readonly PathRun[] = [
  // Spine. Its north end stops 1 m inside the new boundary.
  { from: [SPINE_X, LAYOUT.north + 1], to: [SPINE_X, 1656], width: SPINE_WIDTH },
  /* The main gate's apron: the gate line out to the spine, four metres of it.
   * Same 5.2 m width as the old main approach, because it is now the way in
   * that every visitor off the bridge uses. */
  { from: [LAYOUT.west + 0.4, GATE_LAYOUT_Z], to: [SPINE_X + 0.3, GATE_LAYOUT_Z], width: 5.2 },
  // Entrance apron on the west side, widening towards the tree. It runs to the
  // boundary and stops; there is nothing at the end of it to open.
  { from: [318.4, 1577], to: [327.5, 1577], width: 5.2 },
  /* The riverside walk along the new north edge. This is what the park gained
   * for the strip it lost: the boundary is now a channel bank 5.2 m from the
   * water, and a walk along it is somewhere to stand and watch the boats. */
  { from: [SPINE_X, LAYOUT.north + 2], to: [351, LAYOUT.north + 1.8], width: 2 },
  // The fort. The old spur ran straight through where it now stands, so the
  // approach stops at the edge of its safety matting and two flank paths carry
  // the walkers round it, north and south, to the perimeter loop.
  { from: [SPINE_X, 1541], to: [328.8, 1541], width: 2.4 },
  { from: [SPINE_X, 1533.2], to: [340, 1532.8], width: 2.2 },
  { from: [SPINE_X, 1550], to: [345, 1549], width: 2.2 },
  { from: [SPINE_X, 1558], to: [346, 1558], width: 2.4 },
  { from: [327.5, 1577], to: [345, 1575], width: 2.6 },
  { from: [SPINE_X, 1598], to: [345, 1600], width: 2.4 },
  { from: [SPINE_X, 1630], to: [342, 1632], width: 2.2 },
  // ...and on to the big swings, which now stand on the south-east lawn.
  { from: [342, 1632], to: [349, 1637], width: 2.2 },
  /* Perimeter loop, just inside the east edge, for the evening walkers. Its
   * north end used to start at z = 1512, which is open water now; it starts on
   * the riverside walk instead, so the loop still closes. */
  { from: [351, LAYOUT.north + 1.8], to: [352, 1580], width: 2 },
  { from: [352, 1580], to: [356, 1650], width: 2 },
  { from: [356, 1650], to: [330, 1654], width: 2 },
]

/** The park's paving, placed. */
export const PATHS: readonly PathRun[] = PATHS_LAYOUT.map((run) => ({
  from: placePoint(run.from[0], run.from[1]),
  to: placePoint(run.to[0], run.to[1]),
  width: run.width,
}))

/** The spine walk as a placed line, for anything that wants to stand on it. */
export const PARK_SPINE: readonly [Vec2, Vec2] = [PATHS[0].from, PATHS[0].to]

export type BenchSpec = {
  id: string
  x: number
  z: number
  /** Point the seated person looks at, so parents face the play. */
  lookAt: readonly [number, number]
}

const BENCHES_LAYOUT: readonly BenchSpec[] = [
  // b01..b03 were in the strip the channel took. All three moved south into
  // what is left of the north court; b03 also swapped sides of the slide.
  { id: 'b01', x: 325.5, z: 1537.5, lookAt: [330.3, 1536.3] },
  { id: 'b02', x: 339.5, z: 1536.5, lookAt: [343.5, 1533] },
  { id: 'b03', x: 348, z: 1539, lookAt: [343.5, 1533] },
  // b04, b05 and b07 were pushed clear of the fort and its two tube slides;
  // all three still look straight at it, which is what a parent wants.
  { id: 'b04', x: 327.5, z: 1534.5, lookAt: [332, 1537] },
  { id: 'b05', x: 334.5, z: 1546.5, lookAt: [338.5, 1543] },
  { id: 'b06', x: 346.5, z: 1552, lookAt: [342.5, 1557] },
  { id: 'b07', x: 332, z: 1552.6, lookAt: [327.5, 1554.5] },
  { id: 'b08', x: 325, z: 1566.5, lookAt: [327.5, 1561.5] },
  { id: 'b09', x: 334, z: 1578.5, lookAt: [338.6, 1573] },
  { id: 'b10', x: 344.5, z: 1577.5, lookAt: [338.6, 1573] },
  { id: 'b11', x: 326, z: 1591.5, lookAt: [330, 1596] },
  { id: 'b12', x: 335.5, z: 1604, lookAt: [342, 1599] },
  { id: 'b13', x: 326, z: 1620, lookAt: [334, 1630] },
  { id: 'b14', x: 340.5, z: 1620.5, lookAt: [336, 1631] },
  { id: 'b15', x: 328.5, z: 1645, lookAt: [336, 1636] },
  // Pushed clear of the big swings' matting, and turned to watch them.
  { id: 'b16', x: 350.5, z: 1639, lookAt: [345, 1644] },
]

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
 * CLEARANCE AUDIT — the fort's tallest finial, at 5.66 m (5.30 m to the roof
 * apex under it), is now the highest thing in this park; the 5 m spine lamps
 * come second. Two of those
 * lamps stand inside the rain tree's 34.6 m crown, at 25.9 m and 32.1 m from
 * the trunk (the next is at 35.7 m, in the open). The canopy underside there
 * is 7 m or more, so each has at least 2 m of air above it and both are well
 * under UNDER_CANOPY_HEIGHT_LIMIT. The only other thing beneath the crown is
 * the pair of 4.4 m festoon-arch posts at 23.9 m; the 1.5 m compound wall that
 * used to stand at 23.1 m is gone, and nothing replaced it above ankle height.
 *
 * Everything added for the reference image is in the open: the fort stands
 * 55.5 m from the trunk, the nearest shade canopy (4.54 m to its finial) 36.7 m,
 * and the palms are height-capped against `canopyClearanceAt` where they fall
 * inside the crown. A child swinging at a full 45-degree arc peaks about 2.2 m
 * up, 69 m from the trunk. Nothing in the park touches the tree.
 */
const LAMPS_LAYOUT: readonly LampSpec[] = [
  /* Spine, every 22 m. The old northernmost post at z = 1508 is open water
   * now; the run simply starts one bay further down. These must stay FIRST and
   * in order — `Lighting` strings its festoons between consecutive 5 m posts. */
  { x: 320.6, z: 1530, height: 5 },
  { x: 320.6, z: 1552, height: 5 },
  { x: 320.6, z: 1574, height: 5 },
  { x: 320.6, z: 1596, height: 5 },
  { x: 320.6, z: 1618, height: 5 },
  { x: 320.6, z: 1640, height: 5 },
  { x: 320.6, z: 1656, height: 5 },
  // North court: the two that used to light it were at z = 1511 and 1537.
  { x: 337.5, z: 1535.8, height: 4.2 },
  { x: 349.5, z: 1536.5, height: 4.2 },
  { x: 348.5, z: 1566, height: 4.2 },
  { x: 346, z: 1592, height: 4.2 },
  { x: 350, z: 1620, height: 4.2 },
  // The lawn post, and a new one over the relocated big swings.
  { x: 339, z: 1639, height: 4.2 },
  { x: 341, z: 1650, height: 4.2 },
]

/**
 * The lamp posts, placed. ORDER IS PRESERVED, which matters: `Lighting`
 * strings its festoons between consecutive 5 m posts, so a re-sort here is a
 * festoon strung diagonally across the park.
 */
export const LAMPS: readonly LampSpec[] = LAMPS_LAYOUT.map((lamp) => {
  const [x, z] = placePoint(lamp.x, lamp.z)
  return { ...lamp, x, z }
})

/* ------------------------------------------------------------------ *
 * Shade canopies — the open-sided, pale-roofed shelters dotted round a
 * Kerala park. Visually they do a lot of work: a peaked white roof is the
 * one surface here that catches whatever light there is, so after dark
 * they read as bright shapes floating over the dark lawn, which is exactly
 * how they look in the reference photograph.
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

const CANOPIES_LAYOUT: readonly CanopySpec[] = [
  /* c1 stood at (331, 1525), which is 8 m out into the channel now. What is
   * left of the north court is too tight for a 6 m shelter between the
   * riverside walk, the tall slide and the fort's tube corridor, so it moved to
   * the east flank, where the loop walk passes and there was 10 m of bare lawn
   * between canopies c4 and c5. */
  {
    id: 'c1',
    x: 347.5,
    z: 1583,
    radius: 3,
    eaves: 2.55,
    rise: 1.3,
    sides: 6,
    lookAt: [339.5, 1577],
  },
  {
    id: 'c2',
    x: 345.6,
    z: 1544.5,
    radius: 3,
    eaves: 2.55,
    rise: 1.3,
    sides: 6,
    lookAt: [338, 1541],
  },
  // The big one, on the main approach: the first thing a visitor walks under.
  {
    id: 'c3',
    x: 331,
    z: 1570,
    radius: 3.4,
    eaves: 2.7,
    rise: 1.5,
    sides: 6,
    lookAt: [338.6, 1573],
  },
  {
    id: 'c4',
    x: 339.5,
    z: 1587,
    radius: 3,
    eaves: 2.55,
    rise: 1.3,
    sides: 6,
    lookAt: [336, 1595],
  },
  { id: 'c5', x: 348, z: 1608, radius: 2.8, eaves: 2.4, rise: 1.2, sides: 4, lookAt: [340, 1608] },
  { id: 'c6', x: 333, z: 1648, radius: 3, eaves: 2.55, rise: 1.3, sides: 6, lookAt: [336, 1636] },
]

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

/** Is the boundary OPEN here — an entrance, or a path arriving at the edge? */
export function isHedgeOpening(x: number, z: number): boolean {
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
  at: placePoint(LAYOUT.west, GATE_LAYOUT_Z),
  into: placeHeading(0),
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
  const foot: Vec2 = [veliXOf(BRIDGE_FOOT_WORLD[0]), veliZOf(BRIDGE_FOOT_WORLD[1])]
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
