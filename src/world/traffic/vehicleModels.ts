/**
 * Low-poly Kochi traffic, built entirely from primitives — no model files, so
 * nothing extra has to be downloaded on a phone.
 *
 * LOCAL AXES (shared by every model here)
 *   +z = forward (the nose)
 *   +x = the vehicle's LEFT, because with y up and forward = +z the left-hand
 *        side vector is up x forward = (0,1,0) x (0,0,1) = (1,0,0).
 *   -x = the vehicle's right, which is where an Indian driver sits.
 *    y  = up, y = 0 is the road surface, so a model can be dropped straight
 *        onto the ground plane without an extra offset.
 *   z = 0 sits at the middle of the vehicle's length.
 *
 * Every body is merged down to ONE vertex-coloured BufferGeometry so a whole
 * fleet of one type costs a single draw call. Wheels are deliberately NOT part
 * of the body: they have to spin and steer, so they ride in their own shared
 * instanced mesh.
 *
 * Models that come in many paints (cars, two-wheelers) are split into a `paint`
 * geometry whose vertex colours are white — the renderer tints those instances
 * through `instanceColor` — and a `trim` geometry carrying the fixed colours
 * (glass, bumpers, riders, canopies). Models with a fixed livery (autorickshaw,
 * KSRTC bus, carts) put everything in `trim` and skip the second draw call.
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Matrix4,
  SphereGeometry,
} from 'three'

/** Every vehicle type the festival streets can hold. */
export type VehicleKindId =
  | 'auto'
  | 'scooter'
  | 'motorbike'
  | 'hatchback'
  | 'sedan'
  | 'bus'
  | 'icecreamVan'
  | 'cartIce'
  | 'cartTea'
  | 'cartSnack'

/** How a vehicle is allowed to behave in traffic. */
export type VehicleClass = 'two-wheeler' | 'three-wheeler' | 'car' | 'heavy' | 'cart'

export type WheelSpec = {
  /** Lateral offset; positive is the vehicle's left. */
  x: number
  /** Axle height above the road — always equal to the wheel radius. */
  y: number
  /** Longitudinal offset; positive is forward. */
  z: number
  radius: number
  /** Tread width. */
  width: number
  /** Front wheels turn with the steering angle; rear wheels never do. */
  steer: boolean
}

export type LampSpec = {
  x: number
  y: number
  z: number
  /** Radius of the emissive blob. */
  size: number
}

export type VehicleModel = {
  id: VehicleKindId
  label: string
  klass: VehicleClass
  /** Bumper to bumper, metres. */
  length: number
  /** Widest point, metres (mirrors excluded). */
  width: number
  height: number
  /** Front axle to rear axle — the bicycle model needs this, not `length`. */
  wheelbase: number
  wheels: readonly WheelSpec[]
  /** Flat-out speed on an empty road, m/s. Festival traffic never reaches it. */
  topSpeed: number
  /** Comfortable acceleration, m/s^2. */
  accel: number
  /** Comfortable braking, m/s^2. */
  brake: number
  /** Smallest bumper-to-bumper gap this driver will accept when stopped. */
  minGap: number
  /** Largest steering angle at the front wheel, radians. */
  maxSteer: number
  /** Body paints to choose from. Empty when the livery is fixed. */
  palette: readonly string[]
  headlights: readonly LampSpec[]
  taillights: readonly LampSpec[]
  /** Indicator lamps: `left` on the +x side, `right` on the -x side. */
  indicatorsLeft: readonly LampSpec[]
  indicatorsRight: readonly LampSpec[]
  /**
   * Where a shared rider figure is seated, when the rider is not baked into the
   * body. Two-wheelers use this so a PARKED bike correctly stands empty while a
   * moving one has somebody on it; cars and autos keep their occupants baked,
   * because an auto waiting for a fare and a car waiting for its party both
   * really do sit there with the driver aboard.
   */
  rider: { x: number; y: number; z: number; lean: number } | null
  /** Chance this vehicle carries a second person on the back. */
  pillionChance: number
  /** Relative share of the moving fleet — Kochi is mostly two-wheelers. */
  trafficShare: number
  /** Relative share of the parked fleet. */
  parkedShare: number
  /** Geometry tinted per instance through `instanceColor`; null when fixed. */
  paint: BufferGeometry | null
  /** Geometry with baked colours. Always present. */
  trim: BufferGeometry
}

/* ------------------------------------------------------------------ *
 * Primitive assembly
 * ------------------------------------------------------------------ */

type Part = { geometry: BufferGeometry; color: Color }

/**
 * `new Color('#rrggbb')` already converts sRGB into three's linear working
 * space, which is exactly what a vertex-colour attribute wants, so the hex
 * strings below can be read straight off a photo.
 */
function place(
  geometry: BufferGeometry,
  color: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): Part {
  const matrix = new Matrix4().makeRotationFromEuler(new Euler(rx, ry, rz))
  matrix.setPosition(x, y, z)
  geometry.applyMatrix4(matrix)
  return { geometry, color: new Color(color) }
}

function box(
  w: number,
  h: number,
  d: number,
  color: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): Part {
  return place(new BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz)
}

/**
 * A box whose top face is `topScale` of the bottom — cabins, bonnets and
 * windscreens all need this and a 4-sided cylinder gives it for free. The
 * cylinder's square cross-section has a half-diagonal of 0.5, so after the 45
 * degree spin its half-extent is 0.5/sqrt(2); scaling by w*sqrt(2) lands the
 * half-extent exactly on w/2.
 */
function taper(
  w: number,
  h: number,
  d: number,
  topScale: number,
  color: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): Part {
  const geometry = new CylinderGeometry(0.5 * topScale, 0.5, 1, 4, 1)
  geometry.rotateY(Math.PI / 4)
  geometry.scale(w * Math.SQRT2, h, d * Math.SQRT2)
  return place(geometry, color, x, y, z, rx, ry, rz)
}

function tube(
  radius: number,
  length: number,
  color: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  segments = 6,
): Part {
  return place(
    new CylinderGeometry(radius, radius, length, segments, 1),
    color,
    x,
    y,
    z,
    rx,
    ry,
    rz,
  )
}

function blob(
  radius: number,
  color: string,
  x: number,
  y: number,
  z: number,
  sx = 1,
  sy = 1,
  sz = 1,
): Part {
  const geometry = new SphereGeometry(radius, 8, 6)
  geometry.scale(sx, sy, sz)
  return place(geometry, color, x, y, z)
}

/**
 * Concatenate parts into one non-indexed geometry carrying position, normal and
 * colour. Written by hand rather than pulling in BufferGeometryUtils so the
 * traffic system stays dependency-free; the counts are tiny (a bus is ~1.5k
 * vertices) and this runs once per session, so the loop cost is irrelevant.
 */
function merge(parts: readonly Part[]): BufferGeometry {
  const flattened = parts.map((part) => ({
    geometry: part.geometry.index ? part.geometry.toNonIndexed() : part.geometry,
    color: part.color,
  }))
  let total = 0
  for (const entry of flattened) total += entry.geometry.getAttribute('position').count

  const position = new Float32Array(total * 3)
  const normal = new Float32Array(total * 3)
  const color = new Float32Array(total * 3)

  let written = 0
  for (const entry of flattened) {
    const sourcePosition = entry.geometry.getAttribute('position')
    const sourceNormal = entry.geometry.getAttribute('normal')
    const count = sourcePosition.count
    for (let i = 0; i < count; i++) {
      const to = (written + i) * 3
      position[to] = sourcePosition.getX(i)
      position[to + 1] = sourcePosition.getY(i)
      position[to + 2] = sourcePosition.getZ(i)
      normal[to] = sourceNormal.getX(i)
      normal[to + 1] = sourceNormal.getY(i)
      normal[to + 2] = sourceNormal.getZ(i)
      color[to] = entry.color.r
      color[to + 1] = entry.color.g
      color[to + 2] = entry.color.b
    }
    written += count
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(position, 3))
  geometry.setAttribute('normal', new BufferAttribute(normal, 3))
  geometry.setAttribute('color', new BufferAttribute(color, 3))
  geometry.computeBoundingSphere()
  return geometry
}

/** Vertex colour for anything the renderer repaints through `instanceColor`. */
const PAINTABLE = '#ffffff'

/* ------------------------------------------------------------------ *
 * Shared figures
 * ------------------------------------------------------------------ */

const SKIN = '#8d5a3b'
const DARK_CLOTH = '#2b3140'

/** Seated person, hips at `y`, facing +z. Used for riders and drivers. */
function seatedRider(
  x: number,
  y: number,
  z: number,
  shirt: string,
  lean: number,
  helmet: boolean,
): Part[] {
  return [
    // Thighs forward along the footboard, so the rider reads as seated.
    box(0.3, 0.17, 0.52, DARK_CLOTH, x, y + 0.08, z + 0.2),
    // Shins down to the pegs.
    box(0.27, 0.42, 0.16, DARK_CLOTH, x, y - 0.16, z + 0.4),
    taper(0.38, 0.56, 0.26, 0.85, shirt, x, y + 0.42, z - lean * 0.12, lean),
    // Arms reaching for the bars.
    box(0.1, 0.1, 0.46, shirt, x + 0.2, y + 0.52, z + 0.26, -0.35),
    box(0.1, 0.1, 0.46, shirt, x - 0.2, y + 0.52, z + 0.26, -0.35),
    helmet
      ? blob(0.14, '#20252e', x, y + 0.82, z - lean * 0.2, 1.05, 1.1, 1.1)
      : blob(0.12, SKIN, x, y + 0.8, z - lean * 0.2, 1, 1.15, 1),
  ]
}

/** Standing person, feet at y = 0, facing +z. Used behind pushcarts. */
function standingPerson(x: number, z: number, shirt: string, lungi: string): Part[] {
  return [
    box(0.3, 0.74, 0.22, lungi, x, 0.37, z),
    taper(0.38, 0.6, 0.24, 0.9, shirt, x, 1.04, z),
    box(0.09, 0.09, 0.5, shirt, x + 0.21, 1.16, z + 0.2, -0.7),
    box(0.09, 0.09, 0.5, shirt, x - 0.21, 1.16, z + 0.2, -0.7),
    blob(0.12, SKIN, x, 1.46, z, 1, 1.15, 1),
  ]
}

/* ------------------------------------------------------------------ *
 * The fleet
 * ------------------------------------------------------------------ */

type Build = { paint: BufferGeometry | null; trim: BufferGeometry }

/**
 * Bajaj RE three-wheeler: 2.63 m long, 1.30 m wide, single steered front wheel.
 * Fort Kochi's autos are yellow-bodied with a black canopy and open sides, and
 * the driver sits on the right.
 */
function buildAuto(): Build {
  const YELLOW = '#f2bc11'
  const BLACK = '#171717'
  const parts: Part[] = [
    // Lower tub.
    taper(1.26, 0.62, 2.0, 1.04, YELLOW, 0, 0.47, -0.05),
    // Rounded nose cowl over the front wheel.
    taper(0.78, 0.74, 0.8, 0.52, YELLOW, 0, 0.5, 1.0),
    blob(0.4, YELLOW, 0, 0.62, 0.92, 1.5, 1.0, 1.1),
    // Front mudguard.
    box(0.32, 0.1, 0.62, BLACK, 0, 0.44, 1.09),
    // Canopy: four thin pillars and a black hood, so the sides stay open.
    tube(0.035, 0.72, BLACK, 0.58, 1.14, 0.62),
    tube(0.035, 0.72, BLACK, -0.58, 1.14, 0.62),
    tube(0.035, 0.78, BLACK, 0.6, 1.17, -1.0),
    tube(0.035, 0.78, BLACK, -0.6, 1.17, -1.0),
    taper(1.24, 0.14, 2.1, 0.9, BLACK, 0, 1.55, -0.15),
    // Dark windscreen panel, raked back.
    box(1.0, 0.44, 0.04, '#20262e', 0, 1.22, 0.78, -0.3),
    // Rear panel with the yellow registration band.
    box(1.2, 0.72, 0.08, BLACK, 0, 0.78, -1.14),
    box(0.46, 0.14, 0.03, YELLOW, 0, 0.62, -1.2),
    // Bench and driver's seat.
    box(1.14, 0.1, 0.56, '#4a3326', 0, 0.74, -0.62),
    box(0.52, 0.1, 0.46, '#4a3326', -0.3, 0.74, 0.28),
    // Tiller bar, straight across.
    tube(0.03, 0.6, '#8b8f96', -0.28, 0.98, 0.62, 0, 0, Math.PI / 2),
    ...seatedRider(-0.3, 0.74, 0.3, '#d8d3c6', 0.08, false),
  ]
  return { paint: null, trim: merge(parts) }
}

/** Honda Activa sized step-through: 1.8 m long, 22 cm wheels. */
function buildScooter(): Build {
  const paint: Part[] = [
    // Front apron and leg shield.
    taper(0.34, 0.68, 0.26, 0.8, PAINTABLE, 0, 0.56, 0.6),
    // Under-seat body.
    taper(0.42, 0.44, 0.9, 0.86, PAINTABLE, 0, 0.56, -0.26),
    box(0.4, 0.12, 0.38, PAINTABLE, 0, 0.52, 0.12),
  ]
  const trim: Part[] = [
    // Flat floorboard between the rider's feet — the scooter giveaway.
    box(0.42, 0.06, 0.52, '#2a2d33', 0, 0.36, 0.2),
    taper(0.34, 0.14, 0.76, 0.8, '#191b20', 0, 0.84, -0.22),
    // Fork legs and the handlebar.
    tube(0.03, 0.56, '#9aa0a8', 0.1, 0.5, 0.69, 0.16),
    tube(0.03, 0.56, '#9aa0a8', -0.1, 0.5, 0.69, 0.16),
    tube(0.028, 0.62, '#2a2d33', 0, 0.96, 0.6, 0, 0, Math.PI / 2),
    // Mirrors.
    tube(0.012, 0.16, '#2a2d33', 0.3, 1.04, 0.6),
    tube(0.012, 0.16, '#2a2d33', -0.3, 1.04, 0.6),
    box(0.11, 0.07, 0.02, '#c9cdd3', 0.3, 1.13, 0.6),
    box(0.11, 0.07, 0.02, '#c9cdd3', -0.3, 1.13, 0.6),
    // Headlamp nacelle and the rear carrier.
    box(0.26, 0.16, 0.08, '#2a2d33', 0, 0.82, 0.72),
    box(0.3, 0.04, 0.22, '#3b3f46', 0, 0.9, -0.64),
  ]
  return { paint: merge(paint), trim: merge(trim) }
}

/** Commuter motorbike (Splendor/Pulsar shape): 2.0 m long, 28 cm wheels. */
function buildMotorbike(): Build {
  const paint: Part[] = [
    // Fuel tank — the part that actually carries the paint on a bike.
    taper(0.38, 0.3, 0.6, 0.72, PAINTABLE, 0, 0.84, 0.18),
    taper(0.3, 0.26, 0.44, 0.8, PAINTABLE, 0, 0.74, -0.42),
    box(0.3, 0.22, 0.3, PAINTABLE, 0, 0.62, 0.62),
  ]
  const trim: Part[] = [
    // Engine block and frame spine.
    box(0.34, 0.3, 0.42, '#3a3e45', 0, 0.52, 0.02),
    tube(0.035, 0.8, '#2a2d33', 0, 0.78, -0.04, Math.PI / 2 - 0.25),
    // Exhaust down the right side, where it really sits.
    tube(0.045, 0.9, '#b7bcc3', -0.17, 0.4, -0.2, Math.PI / 2 - 0.06),
    taper(0.3, 0.12, 0.66, 0.85, '#15171b', 0, 0.94, -0.28),
    // Telescopic forks, raked forward.
    tube(0.03, 0.78, '#9aa0a8', 0.11, 0.62, 0.78, 0.24),
    tube(0.03, 0.78, '#9aa0a8', -0.11, 0.62, 0.78, 0.24),
    tube(0.026, 0.68, '#2a2d33', 0, 1.0, 0.66, 0, 0, Math.PI / 2),
    box(0.1, 0.07, 0.02, '#c9cdd3', 0.33, 1.1, 0.64),
    box(0.1, 0.07, 0.02, '#c9cdd3', -0.33, 1.1, 0.64),
    // Round headlamp bowl.
    blob(0.11, '#2a2d33', 0, 0.9, 0.76, 1, 1, 0.7),
    box(0.26, 0.05, 0.4, '#2a2d33', 0, 0.78, -0.72),
  ]
  return { paint: merge(paint), trim: merge(trim) }
}

/** Shared car shell. `boot` > 0 gives the sedan its third box. */
function buildCar(length: number, width: number, height: number, boot: number): Build {
  const half = length / 2
  const sill = 0.42
  const beltline = height * 0.62
  const paint: Part[] = [
    // Main tub from sill to beltline.
    taper(width, beltline - sill, length * 0.96, 0.98, PAINTABLE, 0, (sill + beltline) / 2, 0),
    // Greenhouse, tapered in on all sides.
    taper(
      width * 0.86,
      height - beltline,
      length * 0.52 - boot * 0.5,
      0.84,
      PAINTABLE,
      0,
      (beltline + height) / 2,
      -boot * 0.28,
    ),
    box(width * 0.9, 0.1, length * 0.26, PAINTABLE, 0, beltline - 0.02, half - length * 0.16),
    boot > 0
      ? box(width * 0.9, 0.1, boot, PAINTABLE, 0, beltline - 0.02, -half + boot * 0.5 + 0.04)
      : box(width * 0.86, 0.08, 0.1, PAINTABLE, 0, beltline + 0.02, -half + 0.08),
  ]
  const glass = '#1d2a33'
  const trim: Part[] = [
    // Windscreen, side glass and rear screen as one dark band inside the taper.
    taper(
      width * 0.84,
      (height - beltline) * 0.74,
      length * 0.5 - boot * 0.5,
      0.9,
      glass,
      0,
      beltline + (height - beltline) * 0.46,
      -boot * 0.28,
    ),
    box(width * 0.98, 0.26, 0.18, '#3a3e45', 0, 0.44, half - 0.06),
    box(width * 0.98, 0.26, 0.18, '#3a3e45', 0, 0.44, -half + 0.06),
    box(width * 0.6, 0.12, 0.06, '#15171b', 0, 0.66, half - 0.02),
    // Wheel arches, so the tyres do not float against a flat flank.
    box(0.08, 0.3, 0.86, '#23262b', width / 2 - 0.02, 0.44, half - length * 0.26),
    box(0.08, 0.3, 0.86, '#23262b', -width / 2 + 0.02, 0.44, half - length * 0.26),
    box(0.08, 0.3, 0.86, '#23262b', width / 2 - 0.02, 0.44, -half + length * 0.24),
    box(0.08, 0.3, 0.86, '#23262b', -width / 2 + 0.02, 0.44, -half + length * 0.24),
    box(0.12, 0.08, 0.05, '#23262b', width / 2 + 0.04, beltline + 0.04, length * 0.16),
    box(0.12, 0.08, 0.05, '#23262b', -width / 2 - 0.04, beltline + 0.04, length * 0.16),
    // Driver on the right, plus a front passenger.
    box(0.3, 0.46, 0.24, '#d8d3c6', -width * 0.22, beltline - 0.04, length * 0.06),
    blob(0.11, SKIN, -width * 0.22, beltline + 0.3, length * 0.06),
    box(0.3, 0.44, 0.24, '#8aa6c4', width * 0.22, beltline - 0.06, length * 0.04),
    blob(0.1, SKIN, width * 0.22, beltline + 0.26, length * 0.04),
  ]
  return { paint: merge(paint), trim: merge(trim) }
}

/**
 * KSRTC "ordinary" bus: 10.5 m, maroon-red below the window line with the
 * cream rails and a yellow destination board above it.
 */
function buildBus(): Build {
  const RED = '#9c2b33'
  const CREAM = '#efe4cd'
  const length = 10.5
  const width = 2.45
  const half = length / 2
  const parts: Part[] = [
    box(width, 1.3, length, RED, 0, 1.0, 0),
    box(width + 0.02, 0.98, length * 0.98, '#141c22', 0, 2.14, 0),
    box(width, 0.2, length * 0.98, CREAM, 0, 2.72, 0),
    box(width + 0.03, 0.12, length * 0.98, CREAM, 0, 1.68, 0),
    taper(width * 0.94, 0.22, length * 0.9, 0.9, CREAM, 0, 2.92, 0),
    box(width * 0.98, 0.34, length, '#3a3e45', 0, 0.42, 0),
    box(width + 0.06, 0.3, 0.2, '#2a2d33', 0, 0.6, half),
    box(width + 0.06, 0.3, 0.2, '#2a2d33', 0, 0.6, -half),
    box(width * 0.92, 1.0, 0.06, '#1b2630', 0, 2.1, half + 0.02),
    box(width * 0.7, 0.3, 0.05, '#f4d03f', 0, 2.78, half + 0.03),
    box(width * 0.92, 0.9, 0.06, '#1b2630', 0, 2.1, -half - 0.02),
    // Passenger door on the left, the Indian kerb side.
    box(0.06, 1.9, 0.9, '#2a2d33', width / 2 + 0.01, 1.3, half - 1.6),
    tube(0.05, length * 0.9, '#b7bcc3', width / 2 - 0.1, 3.06, 0, Math.PI / 2, 0, 0),
    // Driver on the right.
    box(0.34, 0.5, 0.26, '#cfd6dd', -width * 0.28, 1.86, half - 0.9),
    blob(0.12, SKIN, -width * 0.28, 2.2, half - 0.9),
  ]
  return { paint: null, trim: merge(parts) }
}

/** Ice-cream van: serving hatch on the left, a cone on the roof. */
function buildIcecreamVan(): Build {
  const WHITE = '#f6f3ee'
  const PINK = '#e9608a'
  const BLUE = '#4aa3d8'
  const length = 4.6
  const width = 1.95
  const half = length / 2
  const parts: Part[] = [
    box(width, 1.5, length * 0.76, WHITE, 0, 1.32, -0.42),
    taper(width * 0.96, 0.72, 1.5, 0.84, WHITE, 0, 0.95, half - 0.72),
    box(width * 0.92, 0.62, 0.08, '#1b2630', 0, 1.56, half - 0.02),
    // Candy stripes.
    box(width + 0.02, 0.16, length * 0.76, PINK, 0, 1.0, -0.42),
    box(width + 0.02, 0.1, length * 0.76, BLUE, 0, 1.18, -0.42),
    box(width * 0.98, 0.14, length * 0.74, PINK, 0, 2.06, -0.42),
    // Serving hatch, kerb side.
    box(0.05, 0.6, 1.2, '#2b2f36', width / 2 + 0.02, 1.5, -0.3),
    box(0.06, 0.1, 1.3, '#d8d3c6', width / 2 + 0.08, 1.2, -0.3),
    box(width * 0.98, 0.3, 0.16, '#3a3e45', 0, 0.5, half),
    box(width * 0.98, 0.3, 0.16, '#3a3e45', 0, 0.5, -half + 0.14),
    box(width * 0.96, 0.3, length * 0.78, '#3a3e45', 0, 0.44, -0.4),
    // Oversized cone on the roof.
    place(new CylinderGeometry(0.01, 0.2, 0.62, 8, 1), '#d9a441', 0, 2.44, -0.6, Math.PI, 0, 0),
    blob(0.2, '#fff0d8', 0, 2.84, -0.6, 1, 0.9, 1),
    blob(0.1, PINK, 0, 2.98, -0.6),
    box(0.32, 0.46, 0.24, '#d8d3c6', -width * 0.24, 1.42, half - 0.9),
    blob(0.11, SKIN, -width * 0.24, 1.74, half - 0.9),
  ]
  return { paint: null, trim: merge(parts) }
}

/**
 * Pushed vendor carts. These trundle along at walking pace on the kerb and
 * mostly stand still once the vendor has found a pitch.
 */
function buildCart(flavour: 'ice' | 'tea' | 'snack'): Build {
  const frame = '#5e4632'
  const parts: Part[] = [
    box(0.84, 0.56, 1.3, flavour === 'ice' ? '#e8eef2' : frame, 0, 0.74, 0.05),
    box(0.88, 0.07, 1.34, frame, 0, 1.05, 0.05),
    tube(0.028, 0.8, frame, 0.38, 1.0, -0.74, 0.5),
    tube(0.028, 0.8, frame, -0.38, 1.0, -0.74, 0.5),
    tube(0.028, 0.78, frame, 0, 1.17, -0.9, 0, 0, Math.PI / 2),
  ]
  if (flavour === 'ice') {
    parts.push(
      box(0.86, 0.14, 1.32, '#e9608a', 0, 1.0, 0.05),
      tube(0.022, 1.1, '#8b8f96', 0, 1.6, 0.2),
      place(new CylinderGeometry(0.9, 0.06, 0.3, 8, 1), '#e04a5f', 0, 2.2, 0.2),
      box(0.3, 0.2, 0.02, '#ffffff', 0, 1.16, 0.72),
    )
  } else if (flavour === 'tea') {
    parts.push(
      tube(0.17, 0.3, '#b7bcc3', -0.2, 1.23, 0.2, 0, 0, 0, 8),
      blob(0.16, '#b7bcc3', -0.2, 1.4, 0.2, 1, 0.7, 1),
      tube(0.02, 0.22, '#b7bcc3', -0.02, 1.3, 0.3, 0, 0, -0.9),
      box(0.34, 0.12, 0.3, '#d9d2c4', 0.26, 1.14, 0.2),
      tube(0.025, 1.0, '#8b8f96', 0.4, 1.55, -0.4),
      box(0.5, 0.26, 0.03, '#2f7d4f', 0.4, 2.0, -0.4),
    )
  } else {
    parts.push(
      tube(0.3, 0.07, '#3c3f45', -0.2, 1.11, 0.3, 0, 0, 0, 10),
      box(0.42, 0.42, 0.52, '#cfe0e6', 0.26, 1.3, 0.1),
      box(0.44, 0.05, 0.54, frame, 0.26, 1.54, 0.1),
      box(0.3, 0.14, 0.4, '#d8a441', 0.26, 1.18, 0.1),
      tube(0.025, 1.0, '#8b8f96', -0.4, 1.55, -0.3),
      box(0.5, 0.26, 0.03, '#d8572a', -0.4, 2.0, -0.3),
    )
  }
  parts.push(...standingPerson(0, -1.1, '#d8d3c6', '#5b6472'))
  return { paint: null, trim: merge(parts) }
}

/* ------------------------------------------------------------------ *
 * Wheel + pillion geometry, shared by every type
 * ------------------------------------------------------------------ */

/**
 * A unit wheel: radius 1 in the YZ plane, 1 wide along X, so one instance
 * matrix can scale it to any size with `(treadWidth, radius, radius)` and spin
 * it about its own X axis.
 */
export function createWheelGeometry(): BufferGeometry {
  const tyre = new CylinderGeometry(1, 1, 1, 10, 1)
  tyre.rotateZ(Math.PI / 2)
  const hub = new CylinderGeometry(0.55, 0.55, 1.04, 8, 1)
  hub.rotateZ(Math.PI / 2)
  // A single spoke bar makes the spin read at a glance without extra geometry.
  const spoke = new BoxGeometry(1.06, 1.5, 0.16)
  return merge([
    { geometry: tyre, color: new Color('#15171a') },
    { geometry: hub, color: new Color('#6f757d') },
    { geometry: spoke, color: new Color('#9aa0a8') },
  ])
}

/**
 * Helmeted rider for two-wheelers, hips at the origin facing +z, so one
 * instance matrix can seat it on any bike via `model.rider`.
 */
export function createRiderGeometry(): BufferGeometry {
  return merge(seatedRider(0, 0, 0, '#4d79c7', 0, true))
}

/** Pillion passenger, hips at the origin, sitting up straight. */
export function createPillionGeometry(): BufferGeometry {
  return merge(seatedRider(0, 0, 0, '#d87a3c', -0.05, false))
}

/* ------------------------------------------------------------------ *
 * Model table
 * ------------------------------------------------------------------ */

function wheel(x: number, z: number, radius: number, width: number, steer: boolean): WheelSpec {
  return { x, y: radius, z, radius, width, steer }
}

/**
 * Built once per session and shared by every `<Traffic>` instance. The
 * geometries are immutable after construction.
 */
export function createVehicleModels(): VehicleModel[] {
  const auto = buildAuto()
  const scooter = buildScooter()
  const motorbike = buildMotorbike()
  const hatchback = buildCar(3.6, 1.6, 1.52, 0)
  const sedan = buildCar(4.3, 1.7, 1.48, 0.86)
  const bus = buildBus()
  const van = buildIcecreamVan()

  const models: VehicleModel[] = [
    {
      id: 'auto',
      label: 'Autorickshaw',
      klass: 'three-wheeler',
      length: 2.63,
      width: 1.3,
      height: 1.72,
      wheelbase: 2.0,
      wheels: [
        wheel(0, 1.0, 0.2, 0.12, true),
        wheel(0.55, -1.0, 0.2, 0.14, false),
        wheel(-0.55, -1.0, 0.2, 0.14, false),
      ],
      topSpeed: 13.9,
      accel: 1.9,
      brake: 3.4,
      minGap: 1.1,
      maxSteer: 0.78,
      palette: [],
      headlights: [{ x: 0, y: 0.78, z: 1.3, size: 0.09 }],
      taillights: [
        { x: 0.42, y: 0.68, z: -1.19, size: 0.055 },
        { x: -0.42, y: 0.68, z: -1.19, size: 0.055 },
      ],
      indicatorsLeft: [
        { x: 0.6, y: 0.78, z: 0.9, size: 0.05 },
        { x: 0.58, y: 0.84, z: -1.16, size: 0.05 },
      ],
      indicatorsRight: [
        { x: -0.6, y: 0.78, z: 0.9, size: 0.05 },
        { x: -0.58, y: 0.84, z: -1.16, size: 0.05 },
      ],
      rider: null,
      pillionChance: 0,
      trafficShare: 0.22,
      parkedShare: 0.14,
      paint: auto.paint,
      trim: auto.trim,
    },
    {
      id: 'scooter',
      label: 'Scooter',
      klass: 'two-wheeler',
      length: 1.8,
      width: 0.7,
      height: 1.22,
      wheelbase: 1.24,
      wheels: [wheel(0, 0.62, 0.22, 0.1, true), wheel(0, -0.62, 0.22, 0.12, false)],
      topSpeed: 16.7,
      accel: 2.4,
      brake: 3.8,
      minGap: 0.7,
      maxSteer: 0.85,
      palette: ['#f0f1f3', '#b8232f', '#2d3138', '#2f5fa8', '#8d99a6', '#5a3f8f'],
      headlights: [{ x: 0, y: 0.82, z: 0.78, size: 0.07 }],
      taillights: [{ x: 0, y: 0.76, z: -0.78, size: 0.05 }],
      indicatorsLeft: [
        { x: 0.22, y: 0.8, z: 0.72, size: 0.035 },
        { x: 0.18, y: 0.78, z: -0.72, size: 0.035 },
      ],
      indicatorsRight: [
        { x: -0.22, y: 0.8, z: 0.72, size: 0.035 },
        { x: -0.18, y: 0.78, z: -0.72, size: 0.035 },
      ],
      rider: { x: 0, y: 0.84, z: -0.1, lean: 0.1 },
      pillionChance: 0.45,
      trafficShare: 0.27,
      parkedShare: 0.3,
      paint: scooter.paint,
      trim: scooter.trim,
    },
    {
      id: 'motorbike',
      label: 'Motorbike',
      klass: 'two-wheeler',
      length: 2.0,
      width: 0.72,
      height: 1.2,
      wheelbase: 1.32,
      wheels: [wheel(0, 0.78, 0.28, 0.1, true), wheel(0, -0.72, 0.28, 0.13, false)],
      topSpeed: 19.4,
      accel: 2.8,
      brake: 4.0,
      minGap: 0.7,
      maxSteer: 0.8,
      palette: ['#1d2026', '#b8232f', '#1f4e8c', '#8d99a6', '#2f7d4f'],
      headlights: [{ x: 0, y: 0.9, z: 0.87, size: 0.08 }],
      taillights: [{ x: 0, y: 0.82, z: -0.9, size: 0.05 }],
      indicatorsLeft: [
        { x: 0.24, y: 0.88, z: 0.78, size: 0.035 },
        { x: 0.2, y: 0.84, z: -0.82, size: 0.035 },
      ],
      indicatorsRight: [
        { x: -0.24, y: 0.88, z: 0.78, size: 0.035 },
        { x: -0.2, y: 0.84, z: -0.82, size: 0.035 },
      ],
      rider: { x: 0, y: 0.94, z: -0.16, lean: 0.3 },
      pillionChance: 0.4,
      trafficShare: 0.2,
      parkedShare: 0.22,
      paint: motorbike.paint,
      trim: motorbike.trim,
    },
    {
      id: 'hatchback',
      label: 'Hatchback',
      klass: 'car',
      length: 3.6,
      width: 1.6,
      height: 1.52,
      wheelbase: 2.36,
      wheels: [
        wheel(0.74, 1.18, 0.27, 0.19, true),
        wheel(-0.74, 1.18, 0.27, 0.19, true),
        wheel(0.74, -1.18, 0.27, 0.19, false),
        wheel(-0.74, -1.18, 0.27, 0.19, false),
      ],
      topSpeed: 15.3,
      accel: 1.7,
      brake: 3.2,
      minGap: 1.5,
      maxSteer: 0.58,
      palette: ['#f1f2f3', '#cfd3d8', '#8d99a6', '#b8232f', '#2f5fa8', '#2d3138', '#d9c9a8'],
      headlights: [
        { x: 0.52, y: 0.74, z: 1.8, size: 0.095 },
        { x: -0.52, y: 0.74, z: 1.8, size: 0.095 },
      ],
      taillights: [
        { x: 0.6, y: 0.86, z: -1.8, size: 0.085 },
        { x: -0.6, y: 0.86, z: -1.8, size: 0.085 },
      ],
      indicatorsLeft: [
        { x: 0.68, y: 0.72, z: 1.74, size: 0.055 },
        { x: 0.68, y: 0.78, z: -1.76, size: 0.055 },
      ],
      indicatorsRight: [
        { x: -0.68, y: 0.72, z: 1.74, size: 0.055 },
        { x: -0.68, y: 0.78, z: -1.76, size: 0.055 },
      ],
      rider: null,
      pillionChance: 0,
      trafficShare: 0.14,
      parkedShare: 0.2,
      paint: hatchback.paint,
      trim: hatchback.trim,
    },
    {
      id: 'sedan',
      label: 'Sedan',
      klass: 'car',
      length: 4.3,
      width: 1.7,
      height: 1.48,
      wheelbase: 2.5,
      wheels: [
        wheel(0.78, 1.25, 0.29, 0.2, true),
        wheel(-0.78, 1.25, 0.29, 0.2, true),
        wheel(0.78, -1.25, 0.29, 0.2, false),
        wheel(-0.78, -1.25, 0.29, 0.2, false),
      ],
      topSpeed: 16.7,
      accel: 1.8,
      brake: 3.2,
      minGap: 1.6,
      maxSteer: 0.55,
      palette: ['#f1f2f3', '#cfd3d8', '#2d3138', '#1f3f6e', '#7a1f2b', '#8d99a6'],
      headlights: [
        { x: 0.56, y: 0.74, z: 2.14, size: 0.1 },
        { x: -0.56, y: 0.74, z: 2.14, size: 0.1 },
      ],
      taillights: [
        { x: 0.64, y: 0.84, z: -2.14, size: 0.09 },
        { x: -0.64, y: 0.84, z: -2.14, size: 0.09 },
      ],
      indicatorsLeft: [
        { x: 0.72, y: 0.7, z: 2.08, size: 0.055 },
        { x: 0.72, y: 0.78, z: -2.1, size: 0.055 },
      ],
      indicatorsRight: [
        { x: -0.72, y: 0.7, z: 2.08, size: 0.055 },
        { x: -0.72, y: 0.78, z: -2.1, size: 0.055 },
      ],
      rider: null,
      pillionChance: 0,
      trafficShare: 0.08,
      parkedShare: 0.1,
      paint: sedan.paint,
      trim: sedan.trim,
    },
    {
      id: 'bus',
      label: 'KSRTC bus',
      klass: 'heavy',
      length: 10.5,
      width: 2.45,
      height: 3.14,
      wheelbase: 5.4,
      wheels: [
        wheel(1.18, 3.35, 0.47, 0.26, true),
        wheel(-1.18, 3.35, 0.47, 0.26, true),
        wheel(1.14, -2.05, 0.47, 0.26, false),
        wheel(-1.14, -2.05, 0.47, 0.26, false),
        wheel(1.14, -2.72, 0.47, 0.26, false),
        wheel(-1.14, -2.72, 0.47, 0.26, false),
      ],
      topSpeed: 12.5,
      accel: 0.9,
      brake: 2.4,
      minGap: 3.0,
      maxSteer: 0.42,
      palette: [],
      headlights: [
        { x: 0.86, y: 0.8, z: 5.3, size: 0.13 },
        { x: -0.86, y: 0.8, z: 5.3, size: 0.13 },
      ],
      taillights: [
        { x: 0.94, y: 0.9, z: -5.3, size: 0.11 },
        { x: -0.94, y: 0.9, z: -5.3, size: 0.11 },
      ],
      indicatorsLeft: [
        { x: 1.14, y: 0.78, z: 5.22, size: 0.07 },
        { x: 1.14, y: 0.86, z: -5.22, size: 0.07 },
      ],
      indicatorsRight: [
        { x: -1.14, y: 0.78, z: 5.22, size: 0.07 },
        { x: -1.14, y: 0.86, z: -5.22, size: 0.07 },
      ],
      rider: null,
      pillionChance: 0,
      trafficShare: 0.035,
      parkedShare: 0.01,
      paint: bus.paint,
      trim: bus.trim,
    },
    {
      id: 'icecreamVan',
      label: 'Ice-cream van',
      klass: 'car',
      length: 4.6,
      width: 1.95,
      height: 3.05,
      wheelbase: 2.84,
      wheels: [
        wheel(0.86, 1.42, 0.32, 0.21, true),
        wheel(-0.86, 1.42, 0.32, 0.21, true),
        wheel(0.86, -1.42, 0.32, 0.21, false),
        wheel(-0.86, -1.42, 0.32, 0.21, false),
      ],
      topSpeed: 11.1,
      accel: 1.3,
      brake: 2.8,
      minGap: 1.8,
      maxSteer: 0.5,
      palette: [],
      headlights: [
        { x: 0.62, y: 0.78, z: 2.3, size: 0.1 },
        { x: -0.62, y: 0.78, z: 2.3, size: 0.1 },
      ],
      taillights: [
        { x: 0.76, y: 0.9, z: -2.3, size: 0.09 },
        { x: -0.76, y: 0.9, z: -2.3, size: 0.09 },
      ],
      indicatorsLeft: [
        { x: 0.88, y: 0.74, z: 2.24, size: 0.055 },
        { x: 0.88, y: 0.82, z: -2.26, size: 0.055 },
      ],
      indicatorsRight: [
        { x: -0.88, y: 0.74, z: 2.24, size: 0.055 },
        { x: -0.88, y: 0.82, z: -2.26, size: 0.055 },
      ],
      rider: null,
      pillionChance: 0,
      trafficShare: 0.015,
      parkedShare: 0.01,
      paint: van.paint,
      trim: van.trim,
    },
  ]

  const cartFlavours: ReadonlyArray<readonly ['ice' | 'tea' | 'snack', VehicleKindId, string]> = [
    ['ice', 'cartIce', 'Ice-cream cart'],
    ['tea', 'cartTea', 'Tea cart'],
    ['snack', 'cartSnack', 'Snack cart'],
  ]
  for (const [flavour, id, label] of cartFlavours) {
    const cart = buildCart(flavour)
    models.push({
      id,
      label,
      klass: 'cart',
      length: 1.5,
      width: 0.9,
      height: 2.2,
      // The pusher steers by lifting the handle, so a short wheelbase lets the
      // bicycle model pivot the cart almost on the spot, as a person would.
      wheelbase: 0.9,
      wheels: [
        wheel(0.44, -0.2, 0.18, 0.08, false),
        wheel(-0.44, -0.2, 0.18, 0.08, false),
        wheel(0, 0.56, 0.1, 0.06, true),
      ],
      topSpeed: 1.4,
      accel: 0.5,
      brake: 1.2,
      minGap: 0.6,
      maxSteer: 1.1,
      palette: [],
      headlights: [],
      taillights: [],
      indicatorsLeft: [],
      indicatorsRight: [],
      rider: null,
      pillionChance: 0,
      trafficShare: 0.01,
      parkedShare: 0.02,
      paint: cart.paint,
      trim: cart.trim,
    })
  }

  return models
}

/**
 * The primitive kit, exported so sibling modules (the barricades) build street
 * furniture in exactly the same vertex-coloured, single-draw-call style.
 */
export const primitives = { place, box, taper, tube, blob, merge } as const

/** Index lookup so callers can ask for a type by name without a scan. */
export function indexModels(models: readonly VehicleModel[]): Record<VehicleKindId, number> {
  const out = {} as Record<VehicleKindId, number>
  models.forEach((model, index) => {
    out[model.id] = index
  })
  return out
}
