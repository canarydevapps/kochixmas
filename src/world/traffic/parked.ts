/**
 * Parked vehicles along the approach roads.
 *
 * WHERE THEY GO, AND WHY
 * On New Year's night the Fort Kochi police ban parking around the Parade
 * Ground and Veli Ground and barricade both, so the kerbs within about 70-80 m
 * of each ground are empty — see `Zone.noParkingRadius`. Everything that
 * arrived has had to leave itself on the APPROACH roads instead, and those pile
 * up: densest just beyond the police line and thinning out as you walk further
 * away. That is what the density curve below reproduces.
 *
 * HOW THEY SIT
 * Each vehicle is placed against the kerb of one side of the road, with its
 * kerb-side edge 0.25 m inside the kerb line, so the body sits mostly on the
 * verge. That is both what Fort Kochi looks like on the night — every shoulder
 * taken, bikes up on the pavement — and what keeps the parked rank clear of the
 * running lane, which sits at a quarter of the width from the centreline.
 *
 * Two-wheelers and autos on a wide road go in NOSE-IN, perpendicular to the
 * kerb, the way they really do. Cars park parallel. Narrow roads only take
 * two-wheelers, because a parked car there would block the street outright.
 */

import { createRng } from '../layout'
import type { RoadLink, RoadNetwork } from './roadNetwork'
import type { VehicleModel } from './vehicleModels'

export type ParkedVehicle = {
  /** Index into the model table. */
  model: number
  /** Index into that model's palette; -1 when the livery is fixed. */
  colorIndex: number
  x: number
  z: number
  yaw: number
  /**
   * How far into the evening (0..1) this vehicle has arrived. The renderer
   * shows a vehicle only once `phase` has reached this, so the roads fill up
   * as the night goes on.
   */
  appearAt: number
  /** Footprint, for the driving sim's static-obstacle grid. */
  halfLength: number
  halfWidth: number
}

export type ParkedOptions = {
  network: RoadNetwork
  models: readonly VehicleModel[]
  seed: number
  /** Hard cap on how many parked vehicles are generated. */
  max: number
  /**
   * Optional test for ground a vehicle cannot occupy — building footprints, in
   * practice. Fort Kochi's buildings stand right on the road edge, so without
   * this about 7% of the parked rank ends up inside a wall.
   */
  blocked?: (x: number, z: number) => boolean
}

/**
 * Narrowest road each class will park on, metres. Because a parked body is set
 * out past the kerb line, even a car on a 5.5 m street leaves the running lane
 * clear — it is standing on the verge, on somebody's doorstep, which is exactly
 * what these streets look like on the night.
 */
const MIN_ROAD_WIDTH: Record<VehicleModel['klass'], number> = {
  'two-wheeler': 3.0,
  'three-wheeler': 4.2,
  car: 5.2,
  heavy: 7.5,
  cart: 3.0,
}

/** Nose-in parking needs a wide road; on a narrow one the tail blocks traffic. */
const NOSE_IN_MIN_WIDTH = 7.0
/** Kerbs are kept clear this far back from each junction. */
const JUNCTION_CLEARANCE = 6
/** How quickly the parked rank thins out past the police line, metres. */
const DENSITY_FALLOFF = 210
/** Beyond this distance from a ground, nobody bothers walking in. */
const MAX_WALK = 480

export function buildParkedVehicles(options: ParkedOptions): ParkedVehicle[] {
  const { network, models, seed, max, blocked } = options
  const rng = createRng(seed)

  // Model pickers, one per road-width bracket, weighted by `parkedShare`.
  const pickerFor = (width: number): number[] => {
    const picker: number[] = []
    models.forEach((model, index) => {
      if (model.klass === 'cart') return // carts are placed separately, at the gates
      if (width < MIN_ROAD_WIDTH[model.klass]) return
      const slots = Math.max(0, Math.round(model.parkedShare * 100))
      for (let i = 0; i < slots; i++) picker.push(index)
    })
    return picker
  }
  const pickerCache = new Map<number, number[]>()
  const picker = (width: number): number[] => {
    let cached = pickerCache.get(width)
    if (!cached) {
      cached = pickerFor(width)
      pickerCache.set(width, cached)
    }
    return cached
  }

  /**
   * How far this link lies beyond the police no-parking line. `zoneDistance` is
   * the distance to the nearest ground, so the strictest ban radius is applied
   * to all of them — erring towards a clear kerb rather than an illegal one.
   */
  let banRadius = 0
  for (const zone of network.zones) banRadius = Math.max(banRadius, zone.noParkingRadius)
  const policeLineDistance = (link: RoadLink): number => link.zoneDistance - banRadius

  const candidates: ParkedVehicle[] = []

  for (const link of network.links) {
    const beyondLine = policeLineDistance(link)
    // Inside the police line there is nothing: that kerb has been cleared.
    if (beyondLine <= 0) continue
    if (link.zoneDistance > MAX_WALK) continue
    if (link.length < JUNCTION_CLEARANCE * 2 + 3) continue

    // Densest just outside the ban, thinning with the walk back to the ground.
    const density = Math.exp(-beyondLine / DENSITY_FALLOFF)
    const widthPicker = picker(link.width)
    if (widthPicker.length === 0) continue

    for (const side of [1, -1] as const) {
      let s = JUNCTION_CLEARANCE + rng() * 4
      const limit = link.length - JUNCTION_CLEARANCE
      while (s < limit) {
        const modelIndex = widthPicker[Math.floor(rng() * widthPicker.length)]
        const model = models[modelIndex]
        const noseIn =
          link.width >= NOSE_IN_MIN_WIDTH &&
          (model.klass === 'two-wheeler' || model.klass === 'three-wheeler') &&
          rng() < 0.7

        // Along-road footprint, and how far the body reaches from the kerb.
        const along = noseIn ? model.width : model.length
        const across = noseIn ? model.length : model.width
        const stride = along + 0.35 + rng() * (noseIn ? 0.2 : 0.9)

        if (s + along > limit) break

        // A gap in the rank: a driveway, a hydrant, or simply nobody came.
        const occupied = rng() < density * 0.92
        if (occupied) {
          const sample = sampleLink(link, s + along * 0.5)
          // Kerb-ward normal. For the forward direction the kerb on the
          // driver's left is (dirZ, -dirX); the other side is its negative.
          const normalX = side * sample.dirZ
          const normalZ = side * -sample.dirX
          // Kerb-side edge 0.3 m beyond the kerb line, so the body sits on the
          // verge and the running lane (at a quarter of the width from the
          // centreline) stays clear. Parking a car half on the carriageway of a
          // 5 m street would be truthful and unusable, so the narrow roads are
          // restricted to two-wheelers by MIN_ROAD_WIDTH instead.
          const offset = link.width * 0.5 + 0.3 + across * 0.5
          const x = sample.x + normalX * offset
          const z = sample.z + normalZ * offset

          let yawValue: number
          if (noseIn) {
            // Nose pointed at the kerb, with the slight fan a real rank has.
            yawValue = Math.atan2(normalX, normalZ) + (rng() - 0.5) * 0.22
          } else {
            // Parallel, facing the way traffic runs on this side.
            const travelX = side * sample.dirX
            const travelZ = side * sample.dirZ
            yawValue = Math.atan2(travelX, travelZ) + (rng() - 0.5) * 0.08
          }

          // Reject the spot if the body would stand in a wall. Nose, centre and
          // tail are all tested: a centre-only test still leaves bodies buried
          // in the frontages that line these streets.
          const yaw = yawValue
          if (blocked) {
            const noseX = Math.sin(yaw) * model.length * 0.45
            const noseZ = Math.cos(yaw) * model.length * 0.45
            if (
              blocked(x, z) ||
              blocked(x + noseX, z + noseZ) ||
              blocked(x - noseX, z - noseZ)
            ) {
              s += stride
              continue
            }
          }

          // Early arrivals take the spots nearest the police line; latecomers
          // end up walking, so the far kerbs only fill late in the evening.
          const walk = Math.min(1, beyondLine / (MAX_WALK * 0.7))
          const appearAt = Math.min(0.98, 0.04 + walk * 0.62 + rng() * 0.3)

          candidates.push({
            model: modelIndex,
            colorIndex: model.palette.length ? Math.floor(rng() * model.palette.length) : -1,
            x,
            z,
            yaw,
            appearAt,
            // The footprint is stored ROAD-ALIGNED, not body-aligned: moving
            // traffic measures obstacles in its own (road-parallel) frame, so a
            // nose-in vehicle's long side is what reaches across the road.
            halfLength: along * 0.5,
            halfWidth: across * 0.5,
          })
        }
        s += stride
      }
    }
  }

  // Vendor carts pitch up right outside the barricades, where the crowd walks in.
  const cartModels = models
    .map((model, index) => ({ model, index }))
    .filter((entry) => entry.model.klass === 'cart')
  if (cartModels.length > 0) {
    for (const link of network.links) {
      if (link.zoneDistance < 12 || link.zoneDistance > 110) continue
      if (link.length < 14) continue
      if (rng() > 0.4) continue
      const entry = cartModels[Math.floor(rng() * cartModels.length)]
      const side = rng() < 0.5 ? 1 : -1
      const s = 6 + rng() * (link.length - 12)
      const sample = sampleLink(link, s)
      const normalX = side * sample.dirZ
      const normalZ = side * -sample.dirX
      // Carts stand clear of the carriageway, facing it to serve the crowd.
      const offset = link.width * 0.5 + 0.9
      const cartX = sample.x + normalX * offset
      const cartZ = sample.z + normalZ * offset
      if (blocked && blocked(cartX, cartZ)) continue
      candidates.push({
        model: entry.index,
        colorIndex: -1,
        x: cartX,
        z: cartZ,
        yaw: Math.atan2(-normalX, -normalZ) + (rng() - 0.5) * 0.4,
        appearAt: 0.02 + rng() * 0.2,
        halfLength: entry.model.length * 0.5,
        halfWidth: entry.model.width * 0.5,
      })
    }
  }

  if (candidates.length <= max) return candidates
  // Thin deterministically by keeping an even stride through the list, which
  // keeps the spatial distribution instead of cutting one neighbourhood off.
  const kept: ParkedVehicle[] = []
  const stride = candidates.length / max
  for (let i = 0; kept.length < max && Math.floor(i) < candidates.length; i += stride) {
    kept.push(candidates[Math.floor(i)])
  }
  return kept
}

type LinkSample = { x: number; z: number; dirX: number; dirZ: number }

/** Point and unit direction `s` metres along a link's raw centreline. */
function sampleLink(link: RoadLink, s: number): LinkSample {
  const count = link.cum.length
  const clamped = Math.max(0, Math.min(link.length, s))
  let lo = 0
  let hi = count - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (link.cum[mid] <= clamped) lo = mid
    else hi = mid
  }
  const segment = link.cum[hi] - link.cum[lo]
  const t = segment > 1e-6 ? (clamped - link.cum[lo]) / segment : 0
  const ax = link.points[lo * 2]
  const az = link.points[lo * 2 + 1]
  const bx = link.points[hi * 2]
  const bz = link.points[hi * 2 + 1]
  const len = Math.hypot(bx - ax, bz - az) || 1
  return {
    x: ax + (bx - ax) * t,
    z: az + (bz - az) * t,
    dirX: (bx - ax) / len,
    dirZ: (bz - az) / len,
  }
}
