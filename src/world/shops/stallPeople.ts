import type { Object3D, Vector3 } from 'three'
import { createRng } from '../layout'
import {
  createFigureParts,
  createPose,
  writeFigure,
  type FigureParts,
  type Palette,
} from '../stage/humanRig'
import type { StallBuild } from './stallBuild'
import { STALL_STATIONS, type StallSite } from './stallLayout'
import {
  STALL_REAL_RADIUS,
  placeRealCustomer,
  placeRealVendor,
  type RealStallPeople,
} from './stallRealPeople'
import {
  PROP_BOXES_PER_PERSON,
  PROP_CYLINDERS_PER_PERSON,
  PROP_SPHERES_PER_PERSON,
  createVendorFrame,
  drawCustomerProps,
  drawVendorProps,
  phoneIsOut,
  poseCustomer,
  poseVendor,
  stallPalette,
  type CustomerRole,
} from './vendorWork'

/**
 * WHO IS AT THE STALLS THIS FRAME, and the pick of nearest pitches that decides
 * it.
 *
 * Pulled out of `Stalls.tsx` for one reason: until this was a plain function
 * with no React and no three.js scene around it, the only way to find out
 * whether anybody was actually being drawn was to look at the screen — and for
 * the whole life of the module, nobody was. See `drawStallPeople` for the bug.
 *
 * THE FRAME. Every coordinate in here is VELI SURVEY METRES, the frame
 * `stallLayout` authors in and the frame the stalls are drawn in. The camera
 * position handed in must already have been brought into it; `Stalls.tsx` does
 * that through the scene graph, which is the only transform that cannot go
 * stale. Nothing in this file knows the offset and nothing in it should.
 */

/**
 * How far away a stall still gets its vendor posed with full IK, and how many
 * stalls at a time. Posing is 24 matrix composes a figure, so this is the knob.
 *
 * Nine is chosen against the bazaar's own geometry rather than plucked: standing
 * in the lane you can see the four pitches on each side of you plus the van at
 * the end, and standing at the ring you can see about five of a six-pitch run.
 * Nine therefore covers everything a person can actually look at, and the
 * remaining pitches cost nothing until you walk to them.
 */
export const VENDOR_STALLS = 9
/**
 * Customers are three bodies a pitch, so they are capped harder. Five pitches
 * of queue is still fifteen people, which at a counter is a crowd.
 */
export const CUSTOMER_STALLS = 5
/**
 * Past this, nobody at a stall is posed at all. Metres.
 *
 * MEASURED AGAINST THE PLACED MARKET, which it never was before: this was
 * compared against a camera in the wrong frame, so every distance came out
 * around 1700 m and the radius had never once admitted anybody. The numbers it
 * is kept at, from `tests/unit/stallPeople.test.ts`:
 *
 *   under the rain tree   nearest pitch 17.4 m, ninth 17.6 m — the cap of nine
 *                         binds, not this radius
 *   promenade at z = -100 nearest 9.5 m (a maidan pitch), ninth 50.1 m — the
 *                         cap binds here too, with 1.9 m to spare

 *   promenade at z = -50  nearest 8.6 m, ninth 43.3 m — cap binds, with 8.7 m
 *                         of radius to spare (this is WALKWAY's midpoint, the
 *                         camera the test uses)
 *   bridge, south foot    five pitches inside the radius, the ninth at 71.7 m:
 *                         here the radius binds, and it should
 *   Land 2, bridge foot   nothing inside it. The nearest pitch is 77.5 m back
 *                         across the canal, and a vendor there would be 15 px
 *                         tall through a wall of bridge.
 *
 * So it binds only where the market is thinning out anyway. At the far edge a
 * 1.7 m figure subtends about 23 px at 1080 lines through a 75-degree lens,
 * which is the smallest a body can be and still read as one; cutting much
 * nearer would pop vendors out of pitches you can plainly see, and much further
 * buys pixels nobody can resolve.
 */
export const PEOPLE_CUT = 52

/** Figures the rig has to have room for, worst case. */
export const FIGURE_BUDGET = VENDOR_STALLS + CUSTOMER_STALLS * STALL_STATIONS.length

/**
 * Every third pitch has somebody walking away from it with what they bought,
 * on a slow circuit in front of the counter. A queue where nobody ever leaves
 * is a waxwork; this is the cheapest possible fix for it.
 */
const LEAVER_EVERY = 3
const LEAVER_PERIOD = 9.4
const LEAVER_CENTRE_OUT = 3.6
const LEAVER_RADIUS_ALONG = 2.0
const LEAVER_RADIUS_OUT = 1.3

/**
 * How far round the leaver's circuit each angle is, in metres.
 *
 * The circuit is an ellipse walked at a steady ANGLE, so the ground speed is
 * not steady: 1.34 m/s down the long sides, 0.87 m/s round the ends. The
 * jointed figure does not care -- its stride is a sine. A motion-captured walk
 * does: played at one rate it skates on the fast side and treads water at the
 * ends. So the real leaver's stride is paced by the ground actually covered,
 * which is this table: cumulative arc length at 64 steps round the ellipse.
 */
const LEAVER_ARC_STEPS = 64
const LEAVER_ARC = (() => {
  const table = new Float64Array(LEAVER_ARC_STEPS + 1)
  const step = (Math.PI * 2) / LEAVER_ARC_STEPS
  for (let i = 0; i < LEAVER_ARC_STEPS; i++) {
    const mid = (i + 0.5) * step
    table[i + 1] =
      table[i] +
      Math.hypot(Math.cos(mid) * LEAVER_RADIUS_ALONG, Math.sin(mid) * LEAVER_RADIUS_OUT) * step
  }
  return table
})()
/** Once round, metres. About 10.5. */
export const LEAVER_CIRCUIT = LEAVER_ARC[LEAVER_ARC_STEPS]

/** Metres a leaver has walked after `laps` (fractional) times round. */
export function leaverDistance(laps: number): number {
  const whole = Math.floor(laps)
  const at = (laps - whole) * LEAVER_ARC_STEPS
  const i = Math.min(LEAVER_ARC_STEPS - 1, Math.floor(at))
  const within = LEAVER_ARC[i] + (LEAVER_ARC[i + 1] - LEAVER_ARC[i]) * (at - i)
  return whole * LEAVER_CIRCUIT + within
}

export type PersonRuntime = {
  pose: ReturnType<typeof createPose>
  palette: Palette
}

/** Only the parts of the memoised build the posing below touches. */
export type StallPeople = {
  sites: readonly StallSite[]
  market: StallBuild
  figureParts: FigureParts
  vendorRuntime: PersonRuntime[]
  customerRuntime: PersonRuntime[]
  customersByStall: Map<number, number[]>
  vendorByStall: number[]
  /** Scratch, owned by the caller so a frame allocates nothing. */
  order: number[]
  distances: Float64Array
}

/** What a frame actually put in the instance buffers. */
export type PeopleDrawn = {
  /** Pitches whose vendor was posed. */
  stalls: number
  vendors: number
  customers: number
  /**
   * How many of those vendors and customers are standing there as REAL people
   * (`stallRealPeople.ts`) rather than as jointed figures. Each is one or the
   * other, never both: `vendors + customers - real` is the number of figures.
   */
  real: number
}

/**
 * Everyone who could be at a pitch, their palettes, their poses and the
 * instanced meshes they are written into. Built once per market.
 *
 * In `Stalls.tsx`'s `useMemo` until the people stopped being drawable only on
 * screen: a test can now build exactly what the component builds, run a frame
 * of it, and count the instances that came out. Nothing in here touches React
 * or a WebGL context -- `createFigureParts` makes `InstancedMesh`es, which are
 * plain CPU-side buffers until a renderer sees them.
 *
 * The caller owns `dispose`.
 */
export function createStallPeople(
  sites: readonly StallSite[],
  market: StallBuild,
  seed: number,
): StallPeople {
  const figureParts = createFigureParts(FIGURE_BUDGET, {
    cylinders: FIGURE_BUDGET * PROP_CYLINDERS_PER_PERSON,
    spheres: FIGURE_BUDGET * PROP_SPHERES_PER_PERSON,
    boxes: FIGURE_BUDGET * PROP_BOXES_PER_PERSON,
  })
  // Palettes are drawn from a stream of their own so that adding a pitch does
  // not restyle everybody downstream of it.
  const paletteRng = createRng((seed * 7919 + 13) >>> 0)
  const palettes: Palette[] = []
  // Our own palette, not the stage band's: measured through the night grade,
  // humanRig's navy shirt and black trousers resolve to 0.1% and 0.0% display
  // luminance under a tarpaulin. See the note in vendorWork.ts.
  for (let i = 0; i < 64; i++) palettes.push(stallPalette(paletteRng))

  const vendorRuntime: PersonRuntime[] = market.vendors.map((vendor) => ({
    pose: createPose(),
    palette: palettes[vendor.palette % palettes.length],
  }))
  const customerRuntime: PersonRuntime[] = market.customers.map((customer) => ({
    pose: createPose(),
    palette: palettes[customer.palette % palettes.length],
  }))

  // Customers grouped by stall, so a frame can pick the nearest pitches
  // without scanning the whole list. Built once.
  const customersByStall = new Map<number, number[]>()
  market.customers.forEach((customer, i) => {
    const list = customersByStall.get(customer.stall)
    if (list) list.push(i)
    else customersByStall.set(customer.stall, [i])
  })

  // Which vendor belongs to which pitch. The builder pushes exactly one per
  // site, in site order, so this is the identity today -- and an explicit map
  // rather than that assumption, because a pitch that ever pushes two vendors
  // or none would otherwise silently pose the wrong body at the wrong stall.
  const vendorByStall: number[] = []
  market.vendors.forEach((vendor, i) => {
    vendorByStall[vendor.stall] = i
  })

  return {
    sites,
    market,
    figureParts,
    vendorRuntime,
    customerRuntime,
    customersByStall,
    vendorByStall,
    order: sites.map((_unused, i) => i),
    distances: new Float64Array(sites.length),
  }
}

/**
 * THE CAMERA, BROUGHT INTO THE STALL FRAME BY THE SCENE GRAPH ITSELF.
 *
 * `stalls` is the `<group name="stalls">` the market is drawn in, so the
 * inverse of its world matrix is by construction the exact inverse of whatever
 * `Scene.tsx` mounted it under -- today `VELI_TO_MARINE`, tomorrow whatever
 * replaces it. That is the point of doing it here rather than subtracting a
 * published offset: `veli/frame.veliToWorld` would give the same two numbers
 * today, but it would go on giving them if the cluster were ever remounted, and
 * this cannot. A fourth hand-written copy of the offset is what caused the bug.
 *
 * Allocation-free: `worldToLocal` inverts into three's own module scratch, and
 * `out` is owned by the caller.
 */
export function cameraInStallFrame(
  stalls: Object3D,
  cameraWorld: Vector3,
  out: Vector3,
): Vector3 {
  /*
   * The renderer refreshes world matrices AFTER every `useFrame` callback has
   * run, so on the first frame of a mount `stalls.matrixWorld` is still the
   * identity and the camera would come back in world metres -- the bug, for one
   * frame. Walking the ancestors costs four matrix multiplies once a frame and
   * closes that window.
   */
  stalls.updateWorldMatrix(true, false)
  return stalls.worldToLocal(out.copy(cameraWorld))
}

/**
 * Rank the pitches by distance from the camera and pose the people at the
 * nearest few. Returns what it drew, which is the only honest way to check it
 * from a test.
 *
 * `camX` / `camZ` are in the SAME FRAME as `sites[i].position` — Veli survey
 * metres. That sentence is the whole bug this function exists to have fixed:
 * the loop below used to subtract `state.camera.position`, which is composed
 * world metres, from a survey-frame pitch. The two frames are 1.70 km apart, so
 * every pitch came out ~1700 m away, `distances[stall] > cut` fired at rank 0,
 * and not one vendor and not one customer was ever drawn at any pitch in the
 * market — through the whole life of the module, at every camera position.
 *
 * It is compared in the SURVEY frame rather than the world one because there is
 * one camera and up to thirty-eight pitches: converting the camera once is two
 * subtractions a frame, converting every pitch is seventy-six, and the pitch
 * positions are the authored survey numbers that the colliders, the audio knots
 * and the lantern strings all read. The offset is a pure translation, so
 * distances — and therefore `PEOPLE_CUT`'s units — are identical either way.
 *
 * `real` is the scanned, motion-captured people, once they have loaded. With
 * it, everybody within `STALL_REAL_RADIUS` of the camera is one of them and is
 * NOT also written as a jointed figure; everybody further out, and everybody
 * when it is null (still loading, or the load failed), is drawn exactly as
 * before. The pick of pitches is the same either way.
 */
export function drawStallPeople(
  people: StallPeople,
  camX: number,
  camZ: number,
  time: number,
  frame: ReturnType<typeof createVendorFrame>,
  real: RealStallPeople | null = null,
): PeopleDrawn {
  const { sites, order, distances, figureParts } = people
  for (let i = 0; i < sites.length; i++) {
    const dx = sites[i].position.x - camX
    const dz = sites[i].position.z - camZ
    distances[i] = dx * dx + dz * dz
  }
  order.sort((a, b) => distances[a] - distances[b])

  const drawn: PeopleDrawn = { stalls: 0, vendors: 0, customers: 0, real: 0 }
  const view: RealView | null = real ? { real, camX, camZ, placed: 0 } : null
  figureParts.begin()
  real?.set.begin()
  const cut = PEOPLE_CUT * PEOPLE_CUT
  const vendorLimit = Math.min(VENDOR_STALLS, order.length)
  for (let rank = 0; rank < vendorLimit; rank++) {
    const stall = order[rank]
    if (distances[stall] > cut) break
    drawn.stalls++
    drawn.vendors += poseStallVendor(people, stall, time, frame, view)
    if (rank < CUSTOMER_STALLS) drawn.customers += poseStallQueue(people, stall, time, view)
  }
  figureParts.end()
  real?.set.end()
  if (view) drawn.real = view.placed
  return drawn
}

/** The real people, and the camera that decides who is near enough to be one. */
type RealView = {
  real: RealStallPeople
  camX: number
  camZ: number
  /** How many this frame has stood so far. */
  placed: number
}

/** True when a person at (x, z) is near enough to be shown as a real one. */
function isNear(view: RealView, x: number, z: number): boolean {
  const dx = x - view.camX
  const dz = z - view.camZ
  return dx * dx + dz * dz <= STALL_REAL_RADIUS * STALL_REAL_RADIUS
}

/** Pose and draw the vendor behind one counter. Returns how many bodies. */
function poseStallVendor(
  people: StallPeople,
  stall: number,
  time: number,
  frame: ReturnType<typeof createVendorFrame>,
  view: RealView | null,
): number {
  const which = people.vendorByStall[stall]
  if (which === undefined) return 0
  const vendor = people.market.vendors[which]
  const runtime = people.vendorRuntime[which]
  const site = people.sites[vendor.stall]
  // Near the camera a real person stands here, and the figure is left out.
  if (
    view &&
    isNear(view, vendor.x, vendor.z) &&
    placeRealVendor(view.real, which, vendor.x, vendor.z, vendor.yaw, time, vendor.phase)
  ) {
    view.placed++
    return 1
  }
  people.figureParts.sink.setPlacement(vendor.x, 0, vendor.z, vendor.yaw)
  poseVendor(runtime.pose, site.craft, time, vendor.phase, frame)
  writeFigure(people.figureParts.sink, runtime.pose, runtime.palette)
  drawVendorProps(people.figureParts.sink, runtime.pose, site.craft, frame)
  return 1
}

/** Pose and draw everybody queueing at one counter. Returns how many bodies. */
function poseStallQueue(
  people: StallPeople,
  stall: number,
  time: number,
  view: RealView | null,
): number {
  const indices = people.customersByStall.get(stall)
  if (!indices) return 0
  const site = people.sites[stall]
  const forwardX = Math.sin(site.yaw)
  const forwardZ = Math.cos(site.yaw)
  const rightX = forwardZ
  const rightZ = -forwardX

  for (const index of indices) {
    const customer = people.market.customers[index]
    const runtime = people.customerRuntime[index]
    const station = STALL_STATIONS[customer.station]
    let role: CustomerRole = station.role
    // Every third pitch sends the back of its queue away with what they bought,
    // on a slow circuit in front of the counter.
    const leaves = customer.station === 2 && stall % LEAVER_EVERY === 0
    let x = customer.x
    let z = customer.z
    let yaw = customer.yaw
    let walk = 0
    let walked = 0

    if (leaves) {
      role = 'leaving'
      const laps = (time + customer.phase * (LEAVER_PERIOD / (Math.PI * 2))) / LEAVER_PERIOD
      const t = laps - Math.floor(laps)
      walked = leaverDistance(laps)
      const angle = t * Math.PI * 2
      const along = Math.sin(angle) * LEAVER_RADIUS_ALONG
      const out = LEAVER_CENTRE_OUT - Math.cos(angle) * LEAVER_RADIUS_OUT
      x = site.position.x + rightX * along + forwardX * out
      z = site.position.z + rightZ * along + forwardZ * out
      // Face the way they are going: the tangent of the circuit.
      const dAlong = Math.cos(angle) * LEAVER_RADIUS_ALONG
      const dOut = Math.sin(angle) * LEAVER_RADIUS_OUT
      yaw = Math.atan2(rightX * dAlong + forwardX * dOut, rightZ * dAlong + forwardZ * dOut)
      // Stride at roughly 1.05 m/s: the circuit is 10.5 m and takes 9.4 s.
      walk = (time * 0.95 + customer.phase) % 1
    }

    // Near the camera a real person stands (or walks) here instead.
    if (
      view &&
      isNear(view, x, z) &&
      placeRealCustomer(view.real, index, role, x, z, yaw, time, customer.phase, walked)
    ) {
      view.placed++
      continue
    }

    const carries = role === 'leaving' || customer.station === 0
    const phone = phoneIsOut(role, time, customer.phase)
    people.figureParts.sink.setPlacement(x, 0, z, yaw)
    poseCustomer(runtime.pose, role, time, customer.phase, walk, carries)
    writeFigure(people.figureParts.sink, runtime.pose, runtime.palette)
    drawCustomerProps(people.figureParts.sink, runtime.pose, role, carries, phone)
  }
  return indices.length
}
