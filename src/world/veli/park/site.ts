/**
 * Site plan and build kit for the children's park on the EAST side of the
 * great rain tree at Veli Ground, Fort Kochi.
 *
 * Everything here is in world metres on the surveyed Fort Kochi frame:
 *   origin = Parade Ground centre, +x = east, +z = south, y = 0 is ground.
 * Veli Ground is OSM way/90344043; the rain tree stands at (295, 1577) with a
 * canopy roughly 40 m across. The park occupies the strip east of it.
 *
 * WHY a single site plan module: the renderers (PlayEquipment, ParkFurniture,
 * Lighting) and the crowd contract (playZones) must agree on every coordinate
 * to the centimetre, or people will queue inside a slide. One table, many
 * readers.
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

export type Vec3 = readonly [number, number, number]

/* ------------------------------------------------------------------ *
 * The ground itself
 * ------------------------------------------------------------------ */

/**
 * The rain tree, re-measured against the reference photographs: a 31 m canopy
 * radius whose lumpy crown reaches 34.6 m at its widest, with the rim hanging
 * between 6.97 m and 10.56 m above the ground and rising towards the apex.
 *
 * The park's west strip (the spine walk, the gates and three lamp posts) sits
 * UNDER that crown, which is the whole point of a rain tree — it is the shade
 * people queue in. Nothing of ours reaches the underside: see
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
 * to this line, never to the bbox, or the fence ends up in the street.
 */
const EAST_EDGE_FROM = { x: 353.2, z: 1490.6 } as const
const EAST_EDGE_TO = { x: 368.2, z: 1752 } as const

/** True eastern boundary of the ground at a given z. */
export function groundEastEdgeAt(z: number): number {
  const t = (z - EAST_EDGE_FROM.z) / (EAST_EDGE_TO.z - EAST_EDGE_FROM.z)
  return EAST_EDGE_FROM.x + t * (EAST_EDGE_TO.x - EAST_EDGE_FROM.x)
}

/** Our compound wall stands this far inside the surveyed boundary. */
export const FENCE_INSET = 1.6

/** East face of the park's compound wall at a given z. */
export function parkEastFenceAt(z: number): number {
  return groundEastEdgeAt(z) - FENCE_INSET
}

export const PARK = {
  /**
   * West fence, 23.1 m east of the trunk. That is inside the 34.6 m crown, so
   * the entrance walk is shaded; everything built there is under 5 m.
   */
  west: 318,
  north: 1500,
  south: 1660,
  /** Only for culling / LOD maths — the real east edge varies with z. */
  eastApprox: 357,
} as const

/** Centre of the park, used for LOD distance tests and bounding spheres. */
export const PARK_CENTRE: Vec3 = [
  (PARK.west + PARK.eastApprox) / 2,
  0,
  (PARK.north + PARK.south) / 2,
]

/** Radius of a sphere that contains the whole park, for frustum culling. */
export const PARK_RADIUS = 92

/** Is this point inside the fenced park and clear of the rain tree? */
export function isInsidePark(x: number, z: number, margin = 0): boolean {
  if (z < PARK.north + margin || z > PARK.south - margin) return false
  if (x < PARK.west + margin || x > parkEastFenceAt(z) - margin) return false
  // Only the trunk is out of bounds. People stand under the crown by choice.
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
   * The fence, wall and paving below stay faded — only the kit shouts.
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

export const EQUIPMENT: readonly EquipmentPiece[] = [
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
    x: 331,
    z: 1518,
    yaw: 0.1,
    bays: 4,
    size: 2.2,
    toddler: false,
    label: 'big swings',
  },
  {
    id: 'slide-big',
    kind: 'slide',
    x: 341.5,
    z: 1523,
    yaw: -Math.PI / 2,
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

export function equipmentById(id: string): EquipmentPiece | undefined {
  return EQUIPMENT.find((piece) => piece.id === id)
}

/* ------------------------------------------------------------------ *
 * Paths, benches, lamps — fixed tables so the crowd simulation and the
 * renderer place people on the paving, not in the flower beds.
 * ------------------------------------------------------------------ */

/** The spine runs north-south just inside the west fence, facing the tree. */
export const SPINE_X = 322.3
export const SPINE_WIDTH = 3.2

/** Gates in the west fence. The main one looks straight at the rain tree. */
export const GATES: readonly { z: number; width: number; main: boolean }[] = [
  { z: 1515, width: 3.4, main: false },
  { z: 1577, width: 5.2, main: true },
  { z: 1641, width: 3.4, main: false },
]

export type PathRun = {
  /** Start and end in world metres; paths are axis-ish rectangles. */
  from: readonly [number, number]
  to: readonly [number, number]
  width: number
}

export const PATHS: readonly PathRun[] = [
  // Spine.
  { from: [SPINE_X, 1504], to: [SPINE_X, 1656], width: SPINE_WIDTH },
  // Entrance apron at the main gate, widening towards the tree.
  { from: [318.4, 1577], to: [327.5, 1577], width: 5.2 },
  // Spurs east into each court.
  { from: [SPINE_X, 1516], to: [336, 1516], width: 2.4 },
  { from: [336, 1516], to: [345, 1524], width: 2.2 },
  // The fort. The old spur ran straight through where it now stands, so the
  // approach stops at the edge of its safety matting and two flank paths carry
  // the walkers round it, north and south, to the perimeter loop.
  { from: [SPINE_X, 1541], to: [328.8, 1541], width: 2.4 },
  { from: [SPINE_X, 1532], to: [348.5, 1530], width: 2.2 },
  { from: [SPINE_X, 1550], to: [345, 1549], width: 2.2 },
  { from: [SPINE_X, 1558], to: [346, 1558], width: 2.4 },
  { from: [327.5, 1577], to: [345, 1575], width: 2.6 },
  { from: [SPINE_X, 1598], to: [345, 1600], width: 2.4 },
  { from: [SPINE_X, 1630], to: [342, 1632], width: 2.2 },
  // Perimeter loop along the inside of the east wall, for the evening walkers.
  { from: [348, 1512], to: [352, 1580], width: 2 },
  { from: [352, 1580], to: [356, 1650], width: 2 },
  { from: [356, 1650], to: [330, 1654], width: 2 },
]

export type BenchSpec = {
  id: string
  x: number
  z: number
  /** Point the seated person looks at, so parents face the play. */
  lookAt: readonly [number, number]
}

export const BENCHES: readonly BenchSpec[] = [
  { id: 'b01', x: 326.5, z: 1513, lookAt: [331, 1518] },
  { id: 'b02', x: 336.5, z: 1514.5, lookAt: [331, 1518] },
  { id: 'b03', x: 345.5, z: 1527.5, lookAt: [341.5, 1523] },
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
  { id: 'b16', x: 345, z: 1641, lookAt: [336, 1636] },
]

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
 * under UNDER_CANOPY_HEIGHT_LIMIT. The only other things beneath the crown are
 * the 4.4 m gate-arch posts at 23.9 m and the 1.5 m wall at 23.1 m.
 *
 * Everything added for the reference image is in the open: the fort stands
 * 55.5 m from the trunk, the nearest shade canopy (4.54 m to its finial) 36.7 m,
 * and the palms are height-capped against `canopyClearanceAt` where they fall
 * inside the crown. A child swinging at a full 45-degree arc peaks about 2.2 m
 * up, 69 m from the trunk. Nothing in the park touches the tree.
 */
export const LAMPS: readonly LampSpec[] = [
  { x: 320.6, z: 1508, height: 5 },
  { x: 320.6, z: 1530, height: 5 },
  { x: 320.6, z: 1552, height: 5 },
  { x: 320.6, z: 1574, height: 5 },
  { x: 320.6, z: 1596, height: 5 },
  { x: 320.6, z: 1618, height: 5 },
  { x: 320.6, z: 1640, height: 5 },
  { x: 320.6, z: 1656, height: 5 },
  { x: 337.5, z: 1511, height: 4.2 },
  { x: 347, z: 1537, height: 4.2 },
  { x: 348.5, z: 1566, height: 4.2 },
  { x: 346, z: 1592, height: 4.2 },
  { x: 350, z: 1620, height: 4.2 },
  { x: 341, z: 1650, height: 4.2 },
]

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

export const CANOPIES: readonly CanopySpec[] = [
  { id: 'c1', x: 331, z: 1525, radius: 3, eaves: 2.55, rise: 1.3, sides: 6, lookAt: [331, 1518] },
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
  // The big one, inside the main gate: the first thing a visitor walks under.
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

/** Plan distance to the nearest canopy's eaves line, or Infinity if there are none. */
export function distanceToCanopy(x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY
  for (const canopy of CANOPIES) {
    best = Math.min(best, Math.hypot(x - canopy.x, z - canopy.z) - canopy.radius)
  }
  return best
}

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
