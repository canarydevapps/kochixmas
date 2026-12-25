/**
 * Analytic camera collision.
 *
 * WHY NOT just raycast the scene: the festival's static scenery is MERGED. The
 * park builds its fences, fort, canopies and paving into a handful of merged
 * geometries whose bounding spheres cover the whole 92 m park, the city builds
 * per-block, the rain tree is one crown mesh. A raycast against those is both
 * expensive (every triangle in the park, every frame) and wrong at the margins
 * (the controller's own collider filter drops any mesh with a bounding sphere
 * over 60 m, which is exactly the merged scenery — so the park was silently
 * NOT colliding with the camera at all).
 *
 * So the camera collides against a hand-written set of convex primitives that
 * mirror the survey tables: a vertical cylinder for the rain tree's trunk
 * keep-out, boxes for the fort's plan rectangles, boxes for the DJ rig
 * footprint, cylinders for the speaker stacks, and a cylinder per shade canopy
 * covering only the fabric ABOVE its eaves (you walk under a canopy; the camera
 * should pass under it too, and only be stopped by the roof).
 *
 * Primitives give us exact signed distances, which buys the thing a triangle
 * raycast cannot: a SPHERE CAST. The camera is pulled in to where a ball of
 * `radius` metres first touches scenery, so the lens stops a hand's width short
 * of a wall instead of grazing it and letting a near-plane corner cut through.
 *
 * Everything here is plain numbers with no imports: no three, no React. That is
 * deliberate — it means the collision can be simulated and asserted in a bare
 * Node process, which is how it is actually verified.
 */

/** Axis-aligned box. `bottom`/`top` are metres above y = 0. */
export type CameraBox = {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  bottom: number
  top: number
  /** For diagnostics only — never read in the update loop. */
  label: string
}

/** Vertical cylinder, centred on (x, z). */
export type CameraCylinder = {
  x: number
  z: number
  radius: number
  bottom: number
  top: number
  label: string
}

/**
 * An ORIENTED box: a rectangle in plan, turned by `(cu, su)`, extruded between
 * `bottom` and `top`.
 *
 * Added because the world the camera now has to stay out of is mostly made of
 * RUNS — bridge parapets, jetty railings, the queue rail, the hedge — and
 * `navigation/festivalSolids` publishes those as capsules at whatever angle the
 * survey put them. Taking the axis-aligned hull of a 6 m capsule lying at 45
 * degrees walls off a 6 x 6 m square of empty air, which is how you get a
 * camera that dives for no visible reason halfway along a jetty. `(cu, su)` is
 * the unit direction of the local +u axis; +v is `(-su, cu)` — the same
 * convention `Solid`'s oriented box uses, so no frame is converted twice.
 */
export type CameraPrism = {
  x: number
  z: number
  /** Half extents along local +u and +v. */
  hu: number
  hv: number
  cu: number
  su: number
  bottom: number
  top: number
  label: string
}

export type ObstacleSet = {
  boxes: readonly CameraBox[]
  cylinders: readonly CameraCylinder[]
  prisms: readonly CameraPrism[]
}

export const EMPTY_OBSTACLES: ObstacleSet = { boxes: [], cylinders: [], prisms: [] }

/**
 * How many primitives a set holds. The update loop tests this once rather than
 * asking each array in turn in five different places — which is how a third
 * array came to be silently skipped by the first two casts when it was added.
 */
export function obstacleCount(set: ObstacleSet): number {
  return set.boxes.length + set.cylinders.length + set.prisms.length
}

/** Exact signed distance from a point to a box: negative inside. */
export function boxDistance(box: CameraBox, x: number, y: number, z: number): number {
  const qx = Math.max(box.minX - x, x - box.maxX)
  const qy = Math.max(box.bottom - y, y - box.top)
  const qz = Math.max(box.minZ - z, z - box.maxZ)
  const ox = qx > 0 ? qx : 0
  const oy = qy > 0 ? qy : 0
  const oz = qz > 0 ? qz : 0
  const outside = Math.sqrt(ox * ox + oy * oy + oz * oz)
  // Inside the box all three q are negative; the largest (least negative) is
  // the distance to the nearest face.
  const inside = Math.min(Math.max(qx, qy, qz), 0)
  return outside + inside
}

/** Exact signed distance from a point to a vertical cylinder: negative inside. */
export function cylinderDistance(
  cylinder: CameraCylinder,
  x: number,
  y: number,
  z: number,
): number {
  const dx = x - cylinder.x
  const dz = z - cylinder.z
  const radial = Math.sqrt(dx * dx + dz * dz) - cylinder.radius
  const vertical = Math.max(cylinder.bottom - y, y - cylinder.top)
  const or = radial > 0 ? radial : 0
  const ov = vertical > 0 ? vertical : 0
  const outside = Math.sqrt(or * or + ov * ov)
  const inside = Math.min(Math.max(radial, vertical), 0)
  return outside + inside
}

/** Exact signed distance from a point to an oriented prism: negative inside. */
export function prismDistance(
  prism: CameraPrism,
  x: number,
  y: number,
  z: number,
): number {
  // Into the prism's own frame. The transform is a rotation about y, so it
  // preserves distance and the box formula below needs no correction.
  const fx = x - prism.x
  const fz = z - prism.z
  const u = fx * prism.cu + fz * prism.su
  const v = -fx * prism.su + fz * prism.cu
  const qu = Math.abs(u) - prism.hu
  const qy = Math.max(prism.bottom - y, y - prism.top)
  const qv = Math.abs(v) - prism.hv
  const ou = qu > 0 ? qu : 0
  const oy = qy > 0 ? qy : 0
  const ov = qv > 0 ? qv : 0
  const outside = Math.sqrt(ou * ou + oy * oy + ov * ov)
  const inside = Math.min(Math.max(qu, qy, qv), 0)
  return outside + inside
}

/**
 * Distance from a point to the nearest surface in the set, negative when the
 * point is inside something. Zero allocation: it is a loop over three arrays.
 */
export function obstacleDistance(
  set: ObstacleSet,
  x: number,
  y: number,
  z: number,
): number {
  let best = Number.POSITIVE_INFINITY
  const { boxes, cylinders, prisms } = set
  for (let i = 0; i < boxes.length; i++) {
    const d = boxDistance(boxes[i], x, y, z)
    if (d < best) best = d
  }
  for (let i = 0; i < cylinders.length; i++) {
    const d = cylinderDistance(cylinders[i], x, y, z)
    if (d < best) best = d
  }
  for (let i = 0; i < prisms.length; i++) {
    const d = prismDistance(prisms[i], x, y, z)
    if (d < best) best = d
  }
  return best
}

/** Which obstacle a point is closest to. Diagnostics and tests only. */
export function nearestObstacleLabel(
  set: ObstacleSet,
  x: number,
  y: number,
  z: number,
): string | null {
  let best = Number.POSITIVE_INFINITY
  let label: string | null = null
  for (const box of set.boxes) {
    const d = boxDistance(box, x, y, z)
    if (d < best) {
      best = d
      label = box.label
    }
  }
  for (const cylinder of set.cylinders) {
    const d = cylinderDistance(cylinder, x, y, z)
    if (d < best) {
      best = d
      label = cylinder.label
    }
  }
  for (const prism of set.prisms) {
    const d = prismDistance(prism, x, y, z)
    if (d < best) {
      best = d
      label = prism.label
    }
  }
  return label
}

/**
 * Entry distance of a ray into an axis-aligned box, or Infinity if it misses.
 * Standard slab test; returns 0 when the origin is already inside.
 */
function rayBox(
  box: CameraBox,
  grow: number,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance: number,
): number {
  let enter = 0
  let exit = maxDistance

  // x
  if (dx === 0) {
    if (ox < box.minX - grow || ox > box.maxX + grow) return Number.POSITIVE_INFINITY
  } else {
    const inv = 1 / dx
    let t0 = (box.minX - grow - ox) * inv
    let t1 = (box.maxX + grow - ox) * inv
    if (t0 > t1) {
      const swap = t0
      t0 = t1
      t1 = swap
    }
    if (t0 > enter) enter = t0
    if (t1 < exit) exit = t1
    if (enter > exit) return Number.POSITIVE_INFINITY
  }

  // y
  if (dy === 0) {
    if (oy < box.bottom - grow || oy > box.top + grow) return Number.POSITIVE_INFINITY
  } else {
    const inv = 1 / dy
    let t0 = (box.bottom - grow - oy) * inv
    let t1 = (box.top + grow - oy) * inv
    if (t0 > t1) {
      const swap = t0
      t0 = t1
      t1 = swap
    }
    if (t0 > enter) enter = t0
    if (t1 < exit) exit = t1
    if (enter > exit) return Number.POSITIVE_INFINITY
  }

  // z
  if (dz === 0) {
    if (oz < box.minZ - grow || oz > box.maxZ + grow) return Number.POSITIVE_INFINITY
  } else {
    const inv = 1 / dz
    let t0 = (box.minZ - grow - oz) * inv
    let t1 = (box.maxZ + grow - oz) * inv
    if (t0 > t1) {
      const swap = t0
      t0 = t1
      t1 = swap
    }
    if (t0 > enter) enter = t0
    if (t1 < exit) exit = t1
    if (enter > exit) return Number.POSITIVE_INFINITY
  }

  return enter
}

/**
 * Entry distance of a ray into a vertical cylinder, or Infinity if it misses.
 * The cylinder is the intersection of a horizontal disc and a vertical slab,
 * both convex, so the two parameter intervals are simply intersected.
 */
function rayCylinder(
  cylinder: CameraCylinder,
  grow: number,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance: number,
): number {
  let enter = 0
  let exit = maxDistance

  // Vertical slab.
  if (dy === 0) {
    if (oy < cylinder.bottom - grow || oy > cylinder.top + grow) {
      return Number.POSITIVE_INFINITY
    }
  } else {
    const inv = 1 / dy
    let t0 = (cylinder.bottom - grow - oy) * inv
    let t1 = (cylinder.top + grow - oy) * inv
    if (t0 > t1) {
      const swap = t0
      t0 = t1
      t1 = swap
    }
    if (t0 > enter) enter = t0
    if (t1 < exit) exit = t1
    if (enter > exit) return Number.POSITIVE_INFINITY
  }

  // Disc, in plan.
  const fx = ox - cylinder.x
  const fz = oz - cylinder.z
  const radius = cylinder.radius + grow
  const a = dx * dx + dz * dz
  const c = fx * fx + fz * fz - radius * radius

  if (a <= 1e-12) {
    // Ray is vertical: either permanently inside the disc or permanently out.
    if (c > 0) return Number.POSITIVE_INFINITY
  } else {
    const b = 2 * (fx * dx + fz * dz)
    const disc = b * b - 4 * a * c
    if (disc < 0) return Number.POSITIVE_INFINITY
    const root = Math.sqrt(disc)
    const t0 = (-b - root) / (2 * a)
    const t1 = (-b + root) / (2 * a)
    if (t0 > enter) enter = t0
    if (t1 < exit) exit = t1
    if (enter > exit) return Number.POSITIVE_INFINITY
  }

  return enter
}

/**
 * Entry distance of a ray into an oriented prism, or Infinity if it misses.
 *
 * The same three-slab test as `rayBox`, run in the prism's own frame. Rotating
 * the ray about y keeps the direction unit length, so the parameter `t` it
 * returns is still a distance in world metres and needs no rescaling.
 */
function rayPrism(
  prism: CameraPrism,
  grow: number,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance: number,
): number {
  const fx = ox - prism.x
  const fz = oz - prism.z
  const ou = fx * prism.cu + fz * prism.su
  const ov = -fx * prism.su + fz * prism.cu
  const du = dx * prism.cu + dz * prism.su
  const dv = -dx * prism.su + dz * prism.cu

  let enter = 0
  let exit = maxDistance

  // u
  const hu = prism.hu + grow
  if (du === 0) {
    if (ou < -hu || ou > hu) return Number.POSITIVE_INFINITY
  } else {
    const inv = 1 / du
    let t0 = (-hu - ou) * inv
    let t1 = (hu - ou) * inv
    if (t0 > t1) {
      const swap = t0
      t0 = t1
      t1 = swap
    }
    if (t0 > enter) enter = t0
    if (t1 < exit) exit = t1
    if (enter > exit) return Number.POSITIVE_INFINITY
  }

  // y
  if (dy === 0) {
    if (oy < prism.bottom - grow || oy > prism.top + grow) {
      return Number.POSITIVE_INFINITY
    }
  } else {
    const inv = 1 / dy
    let t0 = (prism.bottom - grow - oy) * inv
    let t1 = (prism.top + grow - oy) * inv
    if (t0 > t1) {
      const swap = t0
      t0 = t1
      t1 = swap
    }
    if (t0 > enter) enter = t0
    if (t1 < exit) exit = t1
    if (enter > exit) return Number.POSITIVE_INFINITY
  }

  // v
  const hv = prism.hv + grow
  if (dv === 0) {
    if (ov < -hv || ov > hv) return Number.POSITIVE_INFINITY
  } else {
    const inv = 1 / dv
    let t0 = (-hv - ov) * inv
    let t1 = (hv - ov) * inv
    if (t0 > t1) {
      const swap = t0
      t0 = t1
      t1 = swap
    }
    if (t0 > enter) enter = t0
    if (t1 < exit) exit = t1
    if (enter > exit) return Number.POSITIVE_INFINITY
  }

  return enter
}

/**
 * Sweep a ball of `radius` along a ray and return how far it travels before it
 * first touches scenery — or `maxDistance` if it never does.
 *
 * Done by Minkowski inflation and EXACT ray/primitive intersection rather than
 * by marching or by sphere tracing. That matters more than it sounds: sphere
 * tracing looks elegant and fails on exactly the ray a follow camera makes most
 * often — one that runs nearly TANGENT to a nearby wall, where the step size
 * collapses and the trace crawls. Measured against a 1 mm brute-force march
 * over 4,000 casts at the play fort, a 64-step trace either reported a
 * phantom hit metres early or ran out of budget on a real one. The closed form
 * below has no budget, no tolerance and no iteration: one slab test per box,
 * one quadratic per cylinder.
 *
 * Inflating a box to a larger box (rather than to a rounded box) is
 * conservative at the eight corners by up to radius*(sqrt(3) - 1) ~ 0.2 m at
 * the 0.28 m sweep radius; the same goes for a cylinder's two rims. That was
 * once called the right way to be wrong, and it is not when the cast starts at
 * the player's chest: see below. So the slab test only finds the HULL entry,
 * and every entry is then checked against the exact distance.
 *
 * The direction must be unit length. Nothing is allocated.
 *
 * THE ONE PLACE THAT CONSERVATISM WAS NOT SAFE: AN ORIGIN IN A CORNER. The
 * inflated box reaches radius * sqrt(3) out along a corner's diagonal (and
 * radius * sqrt(2) along an edge), but `sweepRadius` in the follow camera only
 * guarantees the ORIGIN is `radius` clear of the real primitive. So an aim point
 * standing diagonally off a stall's corner — exactly where you stand to walk
 * into the gap between two stalls — sat INSIDE the inflated box, the slab test
 * reported entry at t = 0, and the rig put the lens AT the aim point: inside
 * the player's own chest, the black screen with a sliver of neck in it. Facing
 * away from the corner made no difference, which is why it only ever happened
 * "sometimes, somewhere". `refineContact` resolves every hull entry
 * against the primitive's exact distance instead.
 */
export function sphereCast(
  set: ObstacleSet,
  originX: number,
  originY: number,
  originZ: number,
  dirX: number,
  dirY: number,
  dirZ: number,
  maxDistance: number,
  radius: number,
): number {
  if (!(maxDistance > 0)) return 0

  let nearest = maxDistance
  const { boxes, cylinders, prisms } = set

  for (let i = 0; i < prisms.length; i++) {
    let t = rayPrism(prisms[i], radius, originX, originY, originZ, dirX, dirY, dirZ, nearest)
    if (t < nearest) {
      t = refineContact(
        KIND_PRISM, prisms[i], radius, originX, originY, originZ, dirX, dirY, dirZ, t, nearest,
      )
    }
    if (t < nearest) nearest = t
  }
  for (let i = 0; i < boxes.length; i++) {
    let t = rayBox(boxes[i], radius, originX, originY, originZ, dirX, dirY, dirZ, nearest)
    if (t < nearest) {
      t = refineContact(
        KIND_BOX, boxes[i], radius, originX, originY, originZ, dirX, dirY, dirZ, t, nearest,
      )
    }
    if (t < nearest) nearest = t
  }
  for (let i = 0; i < cylinders.length; i++) {
    let t = rayCylinder(
      cylinders[i],
      radius,
      originX,
      originY,
      originZ,
      dirX,
      dirY,
      dirZ,
      nearest,
    )
    if (t < nearest) {
      t = refineContact(
        KIND_CYLINDER, cylinders[i], radius, originX, originY, originZ, dirX, dirY, dirZ, t, nearest,
      )
    }
    if (t < nearest) nearest = t
  }

  return nearest
}

const KIND_BOX = 0
const KIND_PRISM = 1
const KIND_CYLINDER = 2

/** Beyond this the point is outside the inflated hull of any of the three
 *  primitives (a cube-inflated corner reaches radius * sqrt(3)). */
const HULL_REACH = Math.sqrt(3) + 1e-3
const REFINE_STEPS = 128
/** Never overshoots a contact by more than this. */
const REFINE_MIN_STEP = 0.0015

/**
 * The slab test found where the ray enters the primitive's INFLATED HULL.
 * Decide whether the ball really touches the primitive there, and if not, where
 * it first does.
 *
 * On a face the two agree exactly. At an edge or a corner the hull is a sharp
 * box where the true swept shape is rounded, so the hull is entered up to
 * radius * (sqrt(3) - 1) early — and, worse, an origin standing diagonally off
 * a corner is already INSIDE the hull at t = 0. For the lens that "early" is
 * everything: the cast is from the player's chest, so a phantom contact a few
 * centimetres out puts the lens in the player's own head.
 *
 * So from the hull entry this sphere-traces the one primitive's exact distance.
 * A convex hull is crossed in one interval, and everywhere inside it the point
 * is within radius * sqrt(3) of the primitive — so once it is further than
 * that, the ray has left the hull without touching and it is a miss. Bounded:
 * if the budget runs out (a ray grazing a long edge) the answer is a hit where
 * it stopped, which is the old conservative behaviour, never worse.
 */
function refineContact(
  kind: number,
  primitive: CameraBox | CameraPrism | CameraCylinder,
  radius: number,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  entry: number,
  maxDistance: number,
): number {
  let t = entry
  for (let i = 0; i < REFINE_STEPS; i++) {
    const x = ox + dx * t
    const y = oy + dy * t
    const z = oz + dz * t
    const d =
      kind === KIND_BOX
        ? boxDistance(primitive as CameraBox, x, y, z)
        : kind === KIND_PRISM
          ? prismDistance(primitive as CameraPrism, x, y, z)
          : cylinderDistance(primitive as CameraCylinder, x, y, z)
    const gap = d - radius
    if (gap <= 1e-3) return t
    if (d > radius * HULL_REACH) return Number.POSITIVE_INFINITY
    t += gap > REFINE_MIN_STEP ? gap : REFINE_MIN_STEP
    if (t >= maxDistance) return Number.POSITIVE_INFINITY
  }
  return t
}

/**
 * Merge several sets into one, for a scene composed of independent clusters.
 * Called once at mount, never per frame.
 */
export function mergeObstacles(...sets: readonly ObstacleSet[]): ObstacleSet {
  const boxes: CameraBox[] = []
  const cylinders: CameraCylinder[] = []
  const prisms: CameraPrism[] = []
  for (const set of sets) {
    boxes.push(...set.boxes)
    cylinders.push(...set.cylinders)
    prisms.push(...set.prisms)
  }
  return { boxes, cylinders, prisms }
}

/** Shift a whole set, for a cluster carried onto the site by a group offset. */
export function offsetObstacles(set: ObstacleSet, dx: number, dz: number): ObstacleSet {
  if (dx === 0 && dz === 0) return set
  return {
    boxes: set.boxes.map((box) => ({
      ...box,
      minX: box.minX + dx,
      maxX: box.maxX + dx,
      minZ: box.minZ + dz,
      maxZ: box.maxZ + dz,
    })),
    cylinders: set.cylinders.map((cylinder) => ({
      ...cylinder,
      x: cylinder.x + dx,
      z: cylinder.z + dz,
    })),
    prisms: set.prisms.map((prism) => ({
      ...prism,
      x: prism.x + dx,
      z: prism.z + dz,
    })),
  }
}

/**
 * A windowed view of a large obstacle table.
 *
 * The boom is three or four metres long, so distance-testing the DJ rig while
 * the player is in the park is pure waste — and the waste is multiplied by the
 * sphere trace's two dozen steps. `refresh` keeps `active` holding only what is
 * within `radius` of the player; the update loop walks `active`, which in
 * practice holds nought to three primitives.
 *
 * `active` holds the SAME array objects between refreshes (cleared with
 * `length = 0`, refilled with `push`), so after the first few refreshes the
 * backing stores have settled and nothing is allocated at all.
 */
export type ObstacleIndex = {
  readonly active: ObstacleSet
  readonly source: ObstacleSet
  /** Rebuild the window. Call a few times a second, not every frame. */
  refresh: (x: number, z: number, radius: number) => void
}

export function createObstacleIndex(source: ObstacleSet): ObstacleIndex {
  const boxes: CameraBox[] = []
  const cylinders: CameraCylinder[] = []
  const prisms: CameraPrism[] = []
  const active: ObstacleSet = { boxes, cylinders, prisms }

  return {
    active,
    source,
    refresh(x, z, radius) {
      boxes.length = 0
      cylinders.length = 0
      prisms.length = 0

      for (const prism of source.prisms) {
        // Plan distance to the oriented rectangle, in its own frame.
        const fx = x - prism.x
        const fz = z - prism.z
        const u = Math.abs(fx * prism.cu + fz * prism.su) - prism.hu
        const v = Math.abs(-fx * prism.su + fz * prism.cu) - prism.hv
        const du = u > 0 ? u : 0
        const dv = v > 0 ? v : 0
        if (du * du + dv * dv <= radius * radius) prisms.push(prism)
      }

      for (const box of source.boxes) {
        // Plan distance from the point to the rectangle, ignoring height: a
        // window has to be generous, and height is the cast's business.
        const dx = Math.max(box.minX - x, 0, x - box.maxX)
        const dz = Math.max(box.minZ - z, 0, z - box.maxZ)
        if (dx * dx + dz * dz <= radius * radius) boxes.push(box)
      }

      for (const cylinder of source.cylinders) {
        const dx = x - cylinder.x
        const dz = z - cylinder.z
        const reach = radius + cylinder.radius
        if (dx * dx + dz * dz <= reach * reach) cylinders.push(cylinder)
      }
    },
  }
}

/**
 * World AABB of a rectangle given in a frame rotated by `yaw` about
 * (centreX, centreZ). The fort's plan obstacles are authored in its own local
 * frame, four degrees off the grid; rather than carry oriented boxes through
 * the SDF we take the conservative axis-aligned hull, which for a four-degree
 * rotation is a few centimetres wide at the corners and costs nothing.
 *
 * Matches `fortLocal`'s inverse: world = (lx cos + lz sin, -lx sin + lz cos).
 */
export function rotatedRectBounds(
  localMinX: number,
  localMinZ: number,
  localMaxX: number,
  localMaxZ: number,
  centreX: number,
  centreZ: number,
  yaw: number,
): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY

  for (let corner = 0; corner < 4; corner++) {
    const lx = corner === 0 || corner === 3 ? localMinX : localMaxX
    const lz = corner < 2 ? localMinZ : localMaxZ
    const wx = centreX + lx * cos + lz * sin
    const wz = centreZ - lx * sin + lz * cos
    if (wx < minX) minX = wx
    if (wx > maxX) maxX = wx
    if (wz < minZ) minZ = wz
    if (wz > maxZ) maxZ = wz
  }

  return { minX, maxX, minZ, maxZ }
}
