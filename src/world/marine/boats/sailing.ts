/**
 * How the passenger boats move.
 *
 * Pure arithmetic — no three.js, no React, no clock. Everything in here can be
 * stepped in plain Node for a few simulated minutes and checked, which is the
 * only way to be sure a boat never leaves its lane, never crosses another and
 * never turns faster than an 8 m launch with a long-shaft outboard can.
 *
 * ---------------------------------------------------------------------------
 * COORDINATE FRAME
 *
 * World metres, the same frame as the rest of the world: x east, z SOUTH, y up,
 * y = 0 still water. NOTHING here knows where Kochi is — every lane arrives as
 * data through `prepareLanes`. A hard-coded coordinate in this file is a bug,
 * not a shortcut.
 *
 * HEADING
 *
 * A yaw about Y where forward is `(sin h, cos h)`, matching the traffic module,
 * so a model whose local +z is the bow renders correctly at `rotation.y = h`.
 *
 * ---------------------------------------------------------------------------
 * WHY PURE PURSUIT AND NOT "PUT THE BOAT ON THE LINE"
 *
 * Snapping a boat to a point on its polyline and taking the heading from the
 * segment tangent gives two tells that read instantly as fake: the boat slides
 * sideways through corners, and its heading steps at every vertex. So instead
 * each boat chases a carrot running along the lane ahead of it and integrates
 * its own position along its own heading, at its own yaw-rate limit. It can
 * therefore only move the way a boat moves — the hull always points where it is
 * going — and it swings wide through a tight corner, as a real launch does.
 *
 * ONE-WAY CIRCUITS, NOT PING-PONG
 *
 * An open lane (a channel with two ends) is run as a circuit, not a shuttle:
 * out along one side at `+laneHalfWidth`, a SEMICIRCULAR turn of that radius
 * about the lane's end point, back along the other side at `-laneHalfWidth`,
 * and another semicircle at the shore end. A racetrack, in other words, and
 * that detail matters more than it looks:
 *
 *   * the circuit is a SIMPLE CLOSED CURVE — it never touches itself — so two
 *     boats at different points of it are at different places, full stop.
 *     Keeping a gap along the circuit therefore keeps them apart on the water,
 *     and that is the whole collision argument.
 *   * the first version eased the offset to zero at each end instead, which
 *     pinched the curve to a point. Two boats meeting there passed clean
 *     through each other, and the verifier measured a minimum separation of
 *     0.00 m. A racetrack has no such point.
 *   * the turn is a real arc, not a stop and a pirouette, so a boat swings the
 *     way a boat swings. Before this the hairpin threw boats 17 m off their
 *     lane; now the excursion is bounded by the turn radius.
 *
 * THE CIRCUIT REACHES `laneHalfWidth` METRES PAST EACH END of the polyline,
 * because the turn has to go somewhere. Draw an open lane to stop that far
 * short of a bank, a bridge pier or the jetty.
 *
 * The out and return legs DO pass each other, `2 * laneHalfWidth` apart. That
 * number is the caller's to set and it must be honest about the water: half the
 * channel width, less a beam. In a channel narrower than about 22 m, two boats
 * meeting pass closer than one hull length. That is a property of the channel,
 * not of this code — see the note on `laneHalfWidth` in Boats.tsx.
 */

/** A lane, as it arrives from the world: an ordered [x, z] polyline in metres. */
export type Route = readonly (readonly [number, number])[]

/** A lane prepared for sampling: vertices plus cumulative arc length. */
export type Lane = {
  readonly xs: readonly number[]
  readonly zs: readonly number[]
  /** Arc length from the first vertex to each vertex. */
  readonly s: readonly number[]
  /** Total arc length, metres. */
  readonly length: number
  /** True when the polyline closes on itself, so the carrot wraps at L. */
  readonly closed: boolean
}

/** Everything one boat is doing right now. */
export type BoatPose = {
  readonly index: number
  /** Which prepared lane it is on. */
  readonly lane: number
  x: number
  z: number
  /** Water surface height under the hull, metres. */
  y: number
  /** Yaw, radians; forward is (sin h, cos h). */
  heading: number
  /** Bow-down positive, radians. */
  pitch: number
  /** Port-up positive, radians. */
  roll: number
  /** Speed over ground, m/s. */
  speed: number
  /** Carrot position along the circuit, metres. */
  progress: number
  /** Metres off the centreline this boat holds; sign flips on the return leg. */
  offset: number
  /** Metres from the lane centreline right now — the thing to assert on. */
  crossTrack: number
  /** Flat-water cruise for this boat, m/s. */
  cruise: number
  /** How many passengers are aboard, 4 to 6. */
  passengers: number
  /** 0..1, picks the hull paint and the bulb warmth. */
  tint: number
}

export type Fleet = {
  readonly lanes: readonly Lane[]
  readonly boats: readonly BoatPose[]
  /** Recent (x, z, heading) samples per boat, for the wake. Newest first. */
  readonly trails: readonly Trail[]
/**
   * Metres each side of the centreline each lane's circuit runs, PER LANE.
   *
   * Per lane and not per fleet because the water is not one width: the reach
   * under the Rainbow Bridge is a 14-18 m canal while the basin beyond it is
   * 200 m across, and a single figure is either too wide for the canal or
   * pointlessly narrow for the basin.
   */
  readonly laneHalfWidth: readonly number[]
  /** Seconds of simulated time since the fleet was created. */
  time: number
}

/** A ring of recent poses, newest at `head`, used to curve the wake. */
export type Trail = {
  readonly x: Float32Array
  readonly z: Float32Array
  readonly heading: Float32Array
  readonly age: Float32Array
  /** Index of the newest sample. */
  head: number
  /** How many samples are valid (grows to TRAIL_SAMPLES). */
  filled: number
  /** Seconds since the last sample was pushed. */
  sinceSample: number
}

/** Height of the water at a point, metres. Supplied by the water module. */
export type WaterHeight = (x: number, z: number, timeSeconds: number) => number

/* ------------------------------------------------------------------ *
 * The boat itself — one set of numbers, shared by the sim and the model
 * ------------------------------------------------------------------ */

/**
 * A Kochi backwater tourist launch, the kind the Marine Drive Tourist Boat
 * Association runs: open hull, canopy on posts, four to six fares and a
 * boatman on the tiller.
 *
 * Checked against the Rainbow Bridge, whose span is 25.9 m: three of these end
 * to end just fit under it, and only one can pass at a time. If the boats ever
 * look as though four would fit abreast, the scale has drifted.
 */
export const BOAT = {
  /** Bow to transom, metres. */
  length: 8,
  /** Widest point, metres. */
  beam: 2.5,
  /** Gunwale above the waterline amidships, metres. */
  freeboard: 0.62,
  /**
   * Underside of the canopy roof above the waterline, metres.
   *
   * NOT a style choice. The Rainbow Bridge offers 2.10 m of air over the
   * channel and a boat that pitches and rolls on the swell has to fit under it
   * with the canopy, the roof above it and the worst of the motion all added
   * up. See AIR_DRAFT in boatModel.ts, which is the number actually checked
   * against the bridge.
   *
   * 1.47 and not 1.50. Three centimetres is nothing to look at and the whole
   * margin was 2.8 cm before this: the bridge gave back 13 cm (a thinner hung
   * slab, and its soffit light moved outboard so nothing dangles into the
   * channel) and the fleet gives back 3, which is as much as it can without
   * putting the roof on a seated passenger's head — SEATED_HEAD is 1.353, so
   * there are 11.7 cm of headroom left and a tall fare already ducks.
   */
  canopy: 1.47,
  /** Seats, so four to six passengers plus the boatman. */
  seats: 6,
  /** Comfortable cruise band, m/s — roughly 4.3 to 5.8 knots. */
  cruiseLow: 2.2,
  cruiseHigh: 3,
  /** Hard ceiling used by the verifier; nothing should ever reach it. */
  maxSpeed: 3.4,
  /** Throttle up, m/s^2. Displacement hulls, not speedboats. */
  accel: 0.55,
  /** Chopping the throttle and going astern, m/s^2. */
  brake: 1.8,
  /** Hard over at cruise, rad/s. 0.28 rad/s at 2.6 m/s is a ~9 m radius. */
  maxYawRate: 0.28,
  /** Gap a boatman holds behind the boat ahead on his own leg, metres. */
  followGap: 15,
  /** Range at which boats on different lanes start giving way, metres. */
  giveWay: 26,
} as const

/**
 * The carrot is held this many seconds ahead of the bow, clamped. It has to
 * scale with speed: a fixed 9 m lookahead on a 5 m radius turn sits most of the
 * way round the far side of the arc, and the boat cuts straight across it.
 */
const LOOKAHEAD_TIME = 3.4
const LOOKAHEAD_MIN = 3
const LOOKAHEAD_MAX = 9

/** Default metres each side of the centreline a one-way circuit runs. */
export const DEFAULT_LANE_HALF_WIDTH = 5

/** Seconds between wake samples. */
const TRAIL_INTERVAL = 0.32

/** Wake samples kept per boat. At 0.32 s and 2.6 m/s that is ~33 m of wake. */
export const TRAIL_SAMPLES = 13

/* ------------------------------------------------------------------ *
 * Lanes
 * ------------------------------------------------------------------ */

/**
 * Turn raw [x, z] polylines into something samplable. Consecutive duplicate
 * vertices are dropped (they leave the tangent undefined) and any route left
 * with fewer than two distinct points is REJECTED rather than collapsed to the
 * origin — a lane that silently becomes (0, 0) is how a fleet ends up a
 * kilometre off camera.
 */
export function prepareLanes(
  routes: readonly Route[],
): { lanes: Lane[]; rejected: number } {
  const lanes: Lane[] = []
  let rejected = 0

  for (const route of routes) {
    const xs: number[] = []
    const zs: number[] = []
    for (const point of route) {
      const x = point[0]
      const z = point[1]
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue
      const n = xs.length
      if (n > 0 && Math.hypot(x - xs[n - 1], z - zs[n - 1]) < 0.05) continue
      xs.push(x)
      zs.push(z)
    }
    if (xs.length < 2) {
      rejected++
      continue
    }

    const closed =
      Math.hypot(xs[0] - xs[xs.length - 1], zs[0] - zs[zs.length - 1]) < 1
    if (closed && xs.length > 2) {
      // Drop the repeated closing vertex; wrapping covers the last segment.
      xs.pop()
      zs.pop()
    }

    const s: number[] = [0]
    for (let i = 1; i < xs.length; i++) {
      s.push(s[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]))
    }
    const tail = closed
      ? Math.hypot(xs[0] - xs[xs.length - 1], zs[0] - zs[zs.length - 1])
      : 0
    const length = s[s.length - 1] + tail
    if (!(length > 2)) {
      rejected++
      continue
    }
    lanes.push({ xs, zs, s, length, closed })
  }

  return { lanes, rejected }
}

/** Reusable sample slot, so sampling a lane never allocates. */
export type LaneSample = { x: number; z: number; tx: number; tz: number }

/**
 * Point and unit tangent at arc length `distance` along a lane. `distance` is
 * wrapped for a closed lane and clamped for an open one.
 */
export function sampleLane(lane: Lane, distance: number, out: LaneSample): void {
  const n = lane.xs.length
  let d = distance
  if (lane.closed) {
    d = d % lane.length
    if (d < 0) d += lane.length
  } else {
    d = Math.min(Math.max(d, 0), lane.length)
  }

  // Linear scan: lanes have a handful of vertices, so a binary search would
  // cost more in branches than it saves.
  let i = 0
  while (i < n - 1 && lane.s[i + 1] < d) i++

  const ax = lane.xs[i]
  const az = lane.zs[i]
  const nextIndex = lane.closed ? (i + 1) % n : Math.min(i + 1, n - 1)
  const bx = lane.xs[nextIndex]
  const bz = lane.zs[nextIndex]
  const segment = Math.hypot(bx - ax, bz - az)
  const t =
    segment > 1e-6 ? Math.min(Math.max((d - lane.s[i]) / segment, 0), 1) : 0

  out.x = ax + (bx - ax) * t
  out.z = az + (bz - az) * t
  if (segment > 1e-6) {
    out.tx = (bx - ax) / segment
    out.tz = (bz - az) / segment
  } else {
    out.tx = 0
    out.tz = 1
  }
}

/**
 * The arc length a carrot runs before repeating: a closed lane repeats at L, an
 * open one at 2L because it goes out and comes back.
 */
export function circuitLength(lane: Lane, laneHalfWidth = DEFAULT_LANE_HALF_WIDTH): number {
  // Two straights and two semicircles of radius `laneHalfWidth`.
  return lane.closed ? lane.length : lane.length * 2 + Math.PI * 2 * laneHalfWidth
}

/**
 * Where a boat wants to be at circuit position `p`, on a lane whose one-way
 * circuit stands `offset` metres off the centreline.
 *
 * A closed lane is just the polyline, offset to one side. An open lane is the
 * racetrack described at the top of this file: out, semicircle, back,
 * semicircle. `out` is left holding the point AND the direction of travel
 * there, which is what the boat steers towards.
 */
/** Scratch for the corner rounding below; module-level so nothing allocates. */
const smoothBack: LaneSample = { x: 0, z: 0, tx: 0, tz: 0 }
const smoothFore: LaneSample = { x: 0, z: 0, tx: 0, tz: 0 }

/**
 * Samples the lane at `q` and offsets the point `side * radius` to the left of
 * travel, WITH THE CORNER ROUNDED.
 *
 * The offset used to be taken from the raw tangent at the sampled point, and a
 * polyline's tangent changes discontinuously at a vertex, so the offset point
 * jumped sideways by 2 * radius * sin(turn / 2) the instant the sample crossed
 * one. On the composed channel lane that is a 20-degree bend at 9 m of offset:
 * the carrot TELEPORTED 3.1 m across the water. A boat chasing it swung 67
 * degrees off, which cost it its throttle, which cost it its steerage, and it
 * stopped there for the rest of the run with its whole lane queued behind it.
 * Three separate "traffic" symptoms, one geometric cause.
 *
 * Averaging the tangent over a window of arc length either side turns that
 * corner into a fillet of roughly the offset's own radius, which is the line a
 * boat would take through it anyway. The sampled POSITION is left alone, so
 * along-track progress stays honest; only the lateral placement is smoothed.
 * The direction of travel is the smoothed tangent too, so the heading the boat
 * steers to sweeps round the corner instead of snapping.
 */
function offsetSample(
  lane: Lane,
  q: number,
  radius: number,
  side: number,
  out: LaneSample,
): void {
  sampleLane(lane, q, out)
  const window = Math.min(Math.max(radius, 0.5), lane.length * 0.25)
  const back = lane.closed ? q - window : Math.max(q - window, 0)
  const fore = lane.closed ? q + window : Math.min(q + window, lane.length)
  sampleLane(lane, lane.closed ? wrapLength(back, lane.length) : back, smoothBack)
  sampleLane(lane, lane.closed ? wrapLength(fore, lane.length) : fore, smoothFore)
  let tx = out.tx * 2 + smoothBack.tx + smoothFore.tx
  let tz = out.tz * 2 + smoothBack.tz + smoothFore.tz
  const length = Math.hypot(tx, tz)
  if (length > 1e-6) {
    tx /= length
    tz /= length
    out.tx = tx
    out.tz = tz
  }
  // Left of travel is the tangent turned +90 degrees about Y: (tz, -tx).
  out.x += out.tz * radius * side
  out.z += -out.tx * radius * side
}

/** Wraps an arc-length position into [0, length). */
function wrapLength(q: number, length: number): number {
  const w = q % length
  return w < 0 ? w + length : w
}

function carrotAt(lane: Lane, p: number, offset: number, out: LaneSample): void {
  if (lane.closed) {
    let q = p % lane.length
    if (q < 0) q += lane.length
    offsetSample(lane, q, offset, 1, out)
    return
  }

  const radius = Math.max(offset, 0.01)
  const arc = Math.PI * radius
  const loop = lane.length * 2 + arc * 2
  let q = p % loop
  if (q < 0) q += loop

  // Leg 1: out along the lane, offset to the left of travel.
  if (q < lane.length) {
    offsetSample(lane, q, radius, 1, out)
    return
  }

  // Turn 1: a semicircle about the FAR end, from +radius round to -radius.
  if (q < lane.length + arc) {
    const theta = (q - lane.length) / radius
    sampleLane(lane, lane.length, out)
    turnAbout(out, theta, radius, 1)
    return
  }

  // Leg 2: back along the lane, offset to the other side, travelling reversed.
  if (q < lane.length * 2 + arc) {
    const back = lane.length * 2 + arc - q
    // The far side of the centreline from leg 1, and travelling the other way.
    offsetSample(lane, back, radius, -1, out)
    out.tx = -out.tx
    out.tz = -out.tz
    return
  }

  // Turn 2: the same semicircle about the SHORE end, closing the circuit.
  const theta = (q - (lane.length * 2 + arc)) / radius
  sampleLane(lane, 0, out)
  turnAbout(out, theta, radius, -1)
}

/**
 * Sweeps `out` from the straight it arrived on, round a semicircle of `radius`
 * about the point it currently holds, to the straight it leaves on.
 *
 * `out` arrives holding the lane point and the lane tangent there. `way` is +1
 * at the far end (the turn runs outward, along the tangent) and -1 at the shore
 * end (outward is back down the tangent). At theta = 0 the point is at +radius
 * off the centreline with the tangent unchanged, and at theta = pi it is at
 * -radius with the tangent reversed — so both straights join it smoothly.
 */
function turnAbout(out: LaneSample, theta: number, radius: number, way: number): void {
  const tx = out.tx * way
  const tz = out.tz * way
  // Left of the outward direction.
  const lx = tz
  const lz = -tx
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  out.x += (lx * cos + tx * sin) * radius
  out.z += (lz * cos + tz * sin) * radius
  // d/dtheta of the above, already unit length: the direction of travel.
  out.tx = -lx * sin + tx * cos
  out.tz = -lz * sin + tz * cos
}

/**
 * The tightest circuit a boat can actually hold, metres.
 *
 * The hairpin at each end of an open lane is an arc of radius `laneHalfWidth`,
 * and a launch at the slowest speed it will creep round a turn (0.45 m/s) at
 * its yaw limit (0.28 rad/s) has a 1.6 m turning circle. That is the hard
 * floor; 4 m is where the boat still holds the arc without swinging wide enough
 * to leave the lane, and narrower than that the circuit is a shape no boat can
 * follow rather than a lane.
 */
export const MIN_LANE_HALF_WIDTH = 4

export type ResolvedLanes = {
  lanes: Lane[]
  laneHalfWidth: number[]
  /** Indices, in the ORIGINAL list, of lanes that were dropped. */
  dropped: number[]
  notes: string[]
}

/**
 * Settles a set of lanes into something that can actually be run, rather than
 * rendering a layout that gridlocks.
 *
 * `diagnoseLanes` reports overlapping lanes and that is all it does, which left
 * the caller's defect on the water: measured on the composed layout, lanes 1
 * and 2 pass 12.9 m apart while their circuits are 13 m wide, so their out and
 * return legs interleave — and over twenty simulated minutes NINE of fourteen
 * boats ended up permanently stopped, giving way to each other in a pile at
 * the crossing. Half the fleet parked in open water is not a warning-level
 * problem.
 *
 * So two lanes that conflict are first NARROWED, if narrowing can separate
 * them and still leave a circuit a boat can hold, and otherwise the later one
 * is DROPPED. A lane that cannot be run safely is not run — the same judgement
 * `prepareLanes` already makes about a lane that collapses to a point. The
 * caller is told which, and why, so the fix can go back into the layout where
 * it belongs.
 */
export function resolveLanes(
  lanes: readonly Lane[],
  laneHalfWidth: number | readonly number[] = DEFAULT_LANE_HALF_WIDTH,
): ResolvedLanes {
  const halves = lanes.map((_, i) => {
    const value = typeof laneHalfWidth === 'number' ? laneHalfWidth : laneHalfWidth[i]
    return Number.isFinite(value) && value > 0.05 ? (value as number) : DEFAULT_LANE_HALF_WIDTH
  })
  const keep = lanes.map(() => true)
  const notes: string[] = []
  const dropped: number[] = []

  for (let i = 0; i < lanes.length; i++) {
    if (!keep[i]) continue
    for (let j = i + 1; j < lanes.length; j++) {
      if (!keep[j]) continue
      const gap = laneGap(lanes[i], lanes[j])
      const need = halves[i] + halves[j] + BOAT.length
      if (gap >= need) continue

      // Can narrowing both of them separate the circuits? Share the available
      // room evenly, and only if both ends stay above the turning floor.
      const share = (gap - BOAT.length) / 2
      if (share >= MIN_LANE_HALF_WIDTH) {
        const was = `${halves[i].toFixed(1)}/${halves[j].toFixed(1)}`
        halves[i] = Math.min(halves[i], share)
        halves[j] = Math.min(halves[j], share)
        notes.push(
          `lanes ${i} and ${j} pass ${gap.toFixed(1)} m apart, so their circuits were ` +
            `narrowed from ${was} m to ${halves[i].toFixed(1)}/${halves[j].toFixed(1)} m ` +
            `to keep them separate. Widen the gap in the layout to get the width back.`,
        )
        continue
      }

      keep[j] = false
      dropped.push(j)
      notes.push(
        `lane ${j} DROPPED: it passes ${gap.toFixed(1)} m from lane ${i}, which needs ` +
          `${need.toFixed(1)} m, and narrowing both to the ${MIN_LANE_HALF_WIDTH} m a boat ` +
          `can turn in would still need ${(MIN_LANE_HALF_WIDTH * 2 + BOAT.length).toFixed(1)} m. ` +
          `Run them both and the two fleets give way to each other until they stop: measured, ` +
          `nine of fourteen boats parked. Move the lane apart in the layout, or remove it.`,
      )
    }
  }

  const out: ResolvedLanes = { lanes: [], laneHalfWidth: [], dropped, notes }
  for (let i = 0; i < lanes.length; i++) {
    if (!keep[i]) continue
    out.lanes.push(lanes[i])
    out.laneHalfWidth.push(halves[i])
  }
  return out
}

/** Shortest distance from a point to a lane's centreline, metres. */
export function crossTrackOf(lane: Lane, x: number, z: number): number {
  const n = lane.xs.length
  const last = lane.closed ? n : n - 1
  let best = Infinity
  for (let i = 0; i < last; i++) {
    const j = lane.closed ? (i + 1) % n : i + 1
    const ax = lane.xs[i]
    const az = lane.zs[i]
    const dx = lane.xs[j] - ax
    const dz = lane.zs[j] - az
    const len2 = dx * dx + dz * dz
    const t =
      len2 > 1e-9
        ? Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / len2, 0), 1)
        : 0
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t))
    if (d < best) best = d
  }
  return best
}

/* ------------------------------------------------------------------ *
 * Water
 * ------------------------------------------------------------------ */

/**
 * The fallback swell, used only until the water module hands over its own
 * height field. Three crossing waves, ~0.2 m peak to trough — a sheltered
 * lagoon on a still December night, not open sea.
 */
export function defaultWaterHeight(x: number, z: number, t: number): number {
  return (
    0.1 * Math.sin(0.45 * t + x * 0.035) +
    0.07 * Math.sin(0.63 * t - z * 0.028) +
    0.04 * Math.sin(0.9 * t + (x + z) * 0.06)
  )
}

/* ------------------------------------------------------------------ *
 * Building the fleet
 * ------------------------------------------------------------------ */

/** Deterministic PRNG (mulberry32), so a seed always gives the same fleet. */
function rngFrom(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function makeTrail(): Trail {
  return {
    x: new Float32Array(TRAIL_SAMPLES),
    z: new Float32Array(TRAIL_SAMPLES),
    heading: new Float32Array(TRAIL_SAMPLES),
    age: new Float32Array(TRAIL_SAMPLES),
    head: 0,
    filled: 0,
    sinceSample: TRAIL_INTERVAL,
  }
}

/**
 * Lay a fleet out on the lanes. Boats are dealt round-robin so every lane is
 * used, and spread evenly along their circuit so the opening frame is already
 * safely spaced rather than leaving the gap controller to untangle a pile.
 */
export function createFleet(
  lanes: readonly Lane[],
  count: number,
  seed: number,
  laneHalfWidth: number | readonly number[] = DEFAULT_LANE_HALF_WIDTH,
): Fleet {
  const boats: BoatPose[] = []
  const trails: Trail[] = []
  // One figure for every lane, or one per lane; short arrays fall back to the
  // default rather than to zero, which would collapse a circuit to a line.
  const halves = lanes.map((_, i) => {
    const value = typeof laneHalfWidth === 'number' ? laneHalfWidth : laneHalfWidth[i]
    return Number.isFinite(value) && value > 0.05 ? (value as number) : DEFAULT_LANE_HALF_WIDTH
  })
  if (lanes.length === 0 || count <= 0) {
    return { lanes, boats, trails, laneHalfWidth: halves, time: 0 }
  }

  const rng = rngFrom(seed)
  const perLane: number[] = lanes.map(() => 0)
  for (let i = 0; i < count; i++) perLane[i % lanes.length]++

  const sample: LaneSample = { x: 0, z: 0, tx: 0, tz: 1 }
  let index = 0
  for (let l = 0; l < lanes.length; l++) {
    const lane = lanes[l]
    const n = perLane[l]
    const half = halves[l]
    const loop = circuitLength(lane, half)
    const span = loop / n
    for (let k = 0; k < n; k++) {
      // Even spread, then a bounded deterministic jitter so the spacing does
      // not look machined. The bound keeps it from ever closing a gap below
      // `followGap`, which is what makes the first frame safe by construction.
      const room = Math.max(Math.min(span - BOAT.followGap - 4, 10), 0)
      const progress = span * k + (rng() - 0.5) * room
      // Every boat on a lane runs the SAME circuit. Varying the offset per
      // boat was tempting and wrong: it changes the circuit's length, and then
      // `progress` is no longer comparable between two boats on the same lane,
      // which is what the following-gap rule is built on.
      const offset = half
      carrotAt(lane, progress, offset, sample)
      boats.push({
        index,
        lane: l,
        x: sample.x,
        z: sample.z,
        y: 0,
        heading: Math.atan2(sample.tx, sample.tz),
        pitch: 0,
        roll: 0,
        speed: BOAT.cruiseLow,
        progress,
        offset,
        crossTrack: 0,
        cruise: BOAT.cruiseLow + rng() * (BOAT.cruiseHigh - BOAT.cruiseLow),
        passengers: 4 + Math.floor(rng() * 3),
        tint: rng(),
      })
      trails.push(makeTrail())
      index++
    }
  }

  return { lanes, boats, trails, laneHalfWidth: halves, time: 0 }
}

/* ------------------------------------------------------------------ *
 * Stepping
 * ------------------------------------------------------------------ */

const carrot: LaneSample = { x: 0, z: 0, tx: 0, tz: 1 }
const probe: LaneSample = { x: 0, z: 0, tx: 0, tz: 1 }

/** How far past the carrot the curvature is measured, metres. */
const CURVE_PROBE = 5

/** Slowest a boat will creep round a turn rather than stopping dead, m/s. */
const TURN_CREEP = 0.45

/**
 * How far ahead a meeting has to be before a boatman does anything about it.
 *
 * At cruise a launch takes about five seconds to come off the throttle and
 * another few to answer the helm, so fourteen seconds is roughly twice the
 * time it needs — far enough to act on, near enough that it is not reacting to
 * a boat that will have altered course by then anyway.
 */
const CPA_HORIZON = 14

/**
 * Closest approach that counts as a clean pass, metres between CENTRES.
 *
 * 2.6 beams, so two hulls pass with the better part of four metres of water
 * between their gunwales. Anything wider than this is a pass and needs no
 * action; anything narrower is a meeting.
 */
const SAFE_PASS = BOAT.beam * 2.6

/** Wraps an angle into (-pi, pi]. */
function wrapAngle(a: number): number {
  let v = (a + Math.PI) % (Math.PI * 2)
  if (v < 0) v += Math.PI * 2
  return v - Math.PI
}

/**
 * Advance the whole fleet by `dt` seconds. `dt` is clamped to 0.1 s: a longer
 * step would let a boat travel further than its yaw-rate limit can correct and
 * it would cut the corner it is in.
 */
export function stepFleet(
  fleet: Fleet,
  dt: number,
  waterHeightAt: WaterHeight = defaultWaterHeight,
): void {
  if (!(dt > 0) || fleet.boats.length === 0) return
  const step = Math.min(dt, 0.1)
  fleet.time += step
  const time = fleet.time
  const boats = fleet.boats

  for (const boat of boats) {
    const lane = fleet.lanes[boat.lane]
    const laneHalf = fleet.laneHalfWidth[boat.lane] ?? DEFAULT_LANE_HALF_WIDTH
    const loop = circuitLength(lane, laneHalf)
    let wanted = boat.cruise
    // Set when another boat is genuinely in the way, so the manoeuvring floor
    // further down does not drive this one into it.
    let blocked = false

    /* --- hold station behind whoever is ahead on the same circuit ------ */
    let gap = Infinity
    for (const other of boats) {
      if (other === boat || other.lane !== boat.lane) continue
      let ahead = (other.progress - boat.progress) % loop
      if (ahead < 0) ahead += loop
      if (ahead < gap) gap = ahead
    }
    if (gap < BOAT.followGap * 2.2) {
      /*
       * Gap controller. Zero at 60% of the following gap, full cruise at 2.5x
       * it, linear between.
       *
       * It used to be `(gap - followGap) * 0.4`, which commands a DEAD STOP at
       * exactly the gap it is trying to hold. A proportional controller whose
       * setpoint is also its zero does not hold station, it queues: measured on
       * the channel lane, all seven boats ended up in a line 14-15 m apart with
       * every one of them commanded to a standstill, and the lane became a car
       * park. Holding a gap means matching speed at that gap, not stopping at
       * it, so the ramp now starts well inside the target and reaches cruise
       * well outside it. Equilibrium lands near 2.1x the following gap, which is
       * what a boatman astern of another actually holds.
       */
      const close = BOAT.followGap * 0.6
      const clear = BOAT.followGap * 2.5
      const t = (gap - close) / (clear - close)
      wanted = Math.min(wanted, boat.cruise * Math.min(Math.max(t, 0), 1))
    }

    /* --- give way across lanes ----------------------------------------- */
    // Deterministic by index, so both boats agree who is standing on: the
    // lower index holds its course, the higher one gives way. This runs
    // against EVERY other boat, including ones on the same lane: the circuit
    // gap above is the first line of defence, and this is the second, for the
    // case where a boat has fallen behind its carrot and the two measures
    // disagree.
    for (const other of boats) {
      if (other === boat) continue
      const dx = other.x - boat.x
      const dz = other.z - boat.z
      const range = Math.hypot(dx, dz)
      if (range > BOAT.giveWay) continue

      /*
       * Is this one astern of us on our own circuit?
       *
       * The gap controller above owns longitudinal spacing on a lane, and the
       * It matters because the gap controller above already owns longitudinal
       * spacing on a lane, and the boat behind is the one that keeps station.
       * Throttling back for a boat BEHIND you is how a
       * queue becomes a deadlock, and it did: boats 4 and 5 of the composed
       * fleet sat 8.4 m apart and stationary for 800 of 1,200 simulated
       * seconds, with the other five queued behind them, because the boat IN
       * in front kept easing off for the boat astern of it.
       *
       * So the give-way throttle below skips a boat astern. The close-quarters
       * stop does NOT: see there for why.
       */
      let astern = false
      if (other.lane === boat.lane) {
        let ahead = (other.progress - boat.progress) % loop
        if (ahead < 0) ahead += loop
        astern = ahead > loop * 0.5
      }

      /*
       * WHERE THESE TWO WILL ACTUALLY BE, not where they are.
       *
       * The test used to be "is the range closing right now", and that is the
       * wrong question on a one-way circuit. The out and return legs of a lane
       * run 2 x laneHalfWidth apart, which in this channel is 18 m -- a clean
       * port-to-port pass with 15 m of water between the hulls -- and the two
       * boats are closing for every metre of the approach. So every meeting
       * throttled the give-way boat to a crawl, it fell behind, the boat behind
       * it caught up, and the whole return leg collapsed into a convoy sitting
       * at followGap: measured, four of seven boats on the channel lane spent a
       * quarter to a half of twenty minutes stopped.
       *
       * The right question is the closest point of approach. Two boats on
       * parallel opposite courses have a CPA of 18 m and need do nothing at
       * all; two on converging courses have a CPA near zero and must act, long
       * before the range alone looks alarming. This is also what a boatman
       * reads off the bearing: a constant bearing means a collision, a changing
       * one means a pass.
       */
      const rvx = Math.sin(other.heading) * other.speed - Math.sin(boat.heading) * boat.speed
      const rvz = Math.cos(other.heading) * other.speed - Math.cos(boat.heading) * boat.speed
      const rv2 = rvx * rvx + rvz * rvz
      const approach = dx * rvx + dz * rvz
      // Positive while the range is shrinking, in metres per second.
      const closingSpeed = -approach / Math.max(range, 0.001)
      const tcpa = rv2 > 1e-9 ? -approach / rv2 : 0
      const cpa =
        tcpa > 0 ? Math.hypot(dx + rvx * tcpa, dz + rvz * tcpa) : range

      if (!astern && tcpa > 0 && tcpa <= CPA_HORIZON && cpa < SAFE_PASS) {
        // Inside `floor` the give-way boat takes the way OFF ALTOGETHER rather
        // than creeping. An earlier version throttled to 8% of cruise, which at
        // 0.2 m/s still carried it into the other boat: the verifier measured a
        // 0.68 m closest approach. Zero means zero.
        const floor = BOAT.length * 2
        const slack = (range - floor) / Math.max(BOAT.giveWay - floor, 1)
        const give = boat.index > other.index ? 0 : 0.45
        wanted = Math.min(
          wanted,
          boat.cruise * (give + (1 - give) * Math.min(Math.max(slack, 0), 1)),
        )
      }
      // The last word, and it applies to the stand-on boat too. Giving way
      // alone is not enough: the boat that holds its course will otherwise
      // motor straight into the one that stopped for it, which is exactly what
      // the verifier caught on a pair of CROSSING lanes — a 0.24 m pass. Two
      // boats this close both stop, which on crossing lanes can leave them in
      // a standoff. That is a caller's bug, reported by `diagnoseLanes`, and a
      // standoff is a great deal better than two hulls in the same place.
      //
      // THE RANGE HAS TO SCALE WITH CLOSING SPEED, AND ONLY FOR THE BOAT THAT
      // IS GIVING WAY.
      //
      // A flat 1.1 hull lengths is the range at which a stop is DECIDED, not
      // the range in which one can be MADE: two boats closing at 6 m/s cover
      // those 8.8 m in 1.5 s and full astern at 1.8 m/s^2 needs 3.3 s. So the
      // give-way boat stops at one hull length plus the room the closing speed
      // needs, which is the arithmetic a boatman does by eye.
      //
      // Applying that to BOTH boats deadlocks them, and not theoretically:
      // measured over twenty simulated minutes on the composed lanes, a pair
      // froze nose to nose for 1,197 seconds. Both stop, so neither closes, so
      // neither has a reason to move, so neither does. The stand-on boat
      // therefore keeps the original close-quarters rule and nothing more — it
      // holds its course, crosses, and the give-way boat gets its water back.
      // That asymmetry is also the actual rule of the road.
      //
      // GATED ON ACTUALLY CLOSING, which is what keeps it from latching. Two
      // boats stopped inside the range are not converging on anything, and a
      // rule that holds them there forever turns a moment's caution into a
      // permanent fixture in the middle of the water. The instant either starts
      // closing again the stop fires again, so the separation is still
      // guaranteed; what is not guaranteed is a deadlock.
      // It is owed to EVERY boat, including one astern. Exempting the boat in
      // front was wrong, and measurably: a boat recovering its line after a
      // corner swung back across the lane and passed through a stopped boat
      // 12 m astern of it ON THE CIRCUIT but 2.4 m away in the water. Circuit
      // distance is not distance.
      // The threshold is a real closing speed, not any closing speed at all. Two
      // boats drifting together at 2 mm/s are not closing on each other in any
      // sense a boatman would recognise, but they satisfied `> 0`, which left
      // them each holding the other's steerage hostage: a pair sat 6 m apart
      // creeping at a quarter of a centimetre a second for 800 seconds, neither
      // able to turn, because each was "closing" on the other.
      if (closingSpeed > 0.05) {
        const room =
          boat.index > other.index ? (closingSpeed * closingSpeed) / (2 * BOAT.brake) : 0
        if (range < BOAT.length * 1.05 + room) {
          wanted = 0
          blocked = true
        }
      }
    }

    /* --- steer to the carrot ------------------------------------------- */
    const lookahead = Math.min(
      Math.max(boat.speed * LOOKAHEAD_TIME, LOOKAHEAD_MIN),
      LOOKAHEAD_MAX,
    )
    carrotAt(lane, boat.progress + lookahead, boat.offset, carrot)
    const toCarrot = Math.atan2(carrot.x - boat.x, carrot.z - boat.z)
    const error = wrapAngle(toCarrot - boat.heading)

    // Ease off for the turn that is COMING, not the one already going wrong.
    //
    // This is the single most important line in the file for keeping a boat on
    // its lane. To hold an arc of radius R a boat has to be slow enough that R
    // is outside its own turning circle, and 0.28 rad/s at cruise is a 9 m
    // circle against a 5 m hairpin — so a boat that only reacts once its
    // heading error has opened up has already overshot. Reacting to the error
    // alone threw boats 10 m off their lane; reacting to the curvature a
    // carrot-length ahead brings that down to a couple of metres.
    //
    // Sampling two carrots and differencing their headings measures the
    // curvature of the path itself, so this works for a polyline's sharp
    // vertices as well as for the hairpins.
    carrotAt(lane, boat.progress + lookahead + CURVE_PROBE, boat.offset, probe)
    const bend = Math.abs(
      wrapAngle(
        Math.atan2(probe.tx, probe.tz) - Math.atan2(carrot.tx, carrot.tz),
      ),
    )
    const curvature = bend / CURVE_PROBE
    if (curvature > 1e-4) {
      // Yaw authority itself falls with speed, so only part of the nominal
      // rate is really available; 0.6 is the share that survives the slowdown.
      wanted = Math.min(wanted, Math.max((BOAT.maxYawRate * 0.6) / curvature, TURN_CREEP))
    }
    // And still ease off for an error that has opened up anyway.
    wanted *= 1 - Math.min(Math.abs(error) / (Math.PI * 0.5), 1) * 0.82

    /*
     * A BOAT WITH NO WAY ON CANNOT STEER, so the throttle must not go to zero
     * while there is still a head to bring round.
     *
     * The rudder works on the water flowing past it: yaw authority falls with
     * speed and at a standstill there is none. Put those two facts together
     * with the throttle cut above -- which takes 82% of the way off for a
     * 90-degree error -- and a boat that overshoots a corner has a large error,
     * therefore no throttle, therefore no steerage, therefore the error never
     * comes off, therefore no throttle. It is stuck, permanently, and it was:
     * measured, one boat met the bend at x = 170, swung to a 65-degree error,
     * and sat dead in the water at that exact spot for the last 800 seconds of
     * a 1,200-second run with its entire lane queued up behind it. Nine boats
     * idle in the middle of the festival.
     *
     * A boatman in that position does the obvious thing and gives it a burst of
     * throttle to kick the head round. So does this: while the head is off by
     * more than about 20 degrees, and nothing is actually in the way, the boat
     * keeps enough way on to answer the helm. `blocked` is the exception -- a
     * boat stopping for another boat stops, and gets its steerage back the
     * moment that boat is clear.
     */
    if (!blocked && Math.abs(error) > 0.35) wanted = Math.max(wanted, TURN_CREEP)

    /*
     * BACK INSIDE YOUR OWN WATER.
     *
     * A boat pushed off the line -- by a give-way, by a corner it took too
     * fast -- was free to carry on at cruise while it came back, and a turning
     * circle is proportional to speed: 9 m at cruise, 4.5 m at half. So it
     * swung wider still. Measured on the channel lane, one boat reached 14.3 m
     * of cross-track on a 9 m half-width, which put it 5 m into the other
     * carriageway, through a boat that had stopped to let it past, 2.4 m
     * between their centres. Two 8 m hulls at 2.4 m are not passing, they are
     * in each other.
     *
     * Slowing down is how a boat recovers a line, so the further out it is the
     * less way it carries, down to a quarter of cruise a full half-width
     * outside. That is enough to turn inside the excursion instead of around
     * it.
     */
    const excursion = Math.abs(boat.crossTrack) - laneHalf
    if (excursion > 0) {
      wanted = Math.min(wanted, boat.cruise * Math.max(0.25, 1 - excursion / laneHalf))
    }

    wanted = Math.min(Math.max(wanted, 0), boat.cruise)

    const rate = wanted > boat.speed ? BOAT.accel : BOAT.brake
    const delta = wanted - boat.speed
    boat.speed += Math.sign(delta) * Math.min(Math.abs(delta), rate * step)
    boat.speed = Math.min(Math.max(boat.speed, 0), BOAT.maxSpeed)

    // Yaw authority falls away as the boat loses way: a launch barely under
    // steerage cannot pivot on the spot, and one that did would look wrong.
    const authority = 0.35 + 0.65 * Math.min(boat.speed / BOAT.cruiseLow, 1)
    const maxTurn = BOAT.maxYawRate * authority * step
    const turn = Math.sign(error) * Math.min(Math.abs(error), maxTurn)
    boat.heading = wrapAngle(boat.heading + turn)

    /* --- position: always along the heading, never sideways ------------- */
    boat.x += Math.sin(boat.heading) * boat.speed * step
    boat.z += Math.cos(boat.heading) * boat.speed * step

    /* --- the carrot ----------------------------------------------------- */
    // It runs at the boat's own speed, and is HELD when the boat has fallen
    // behind, so it can never tow a boat off its lane -- and, just as
    // importantly, so `progress` never runs away from the hull.
    //
    // The leash used to be 0.25 rather than 0, which let the carrot creep on
    // while the boat was stuck. `progress` is what the following-gap rule
    // measures, so a boat whose carrot had crept 13 m ahead of it reported a
    // comfortable 15 m gap to the boat in front while actually sitting 2.3 m
    // off its transom. Measured, exactly that. A held carrot keeps the circuit
    // position and the hull in agreement, which is the whole premise the gap
    // rule rests on.
    const lag = Math.hypot(carrot.x - boat.x, carrot.z - boat.z)
    const leash = lag > lookahead * 1.8 ? 0 : 1
    boat.progress = (boat.progress + boat.speed * step * leash) % loop
    if (boat.progress < 0) boat.progress += loop

    /* --- sitting on the swell ------------------------------------------- */
    const fx = Math.sin(boat.heading)
    const fz = Math.cos(boat.heading)
    // Left of forward, for the roll sample.
    const px = fz
    const pz = -fx
    const half = BOAT.length * 0.5
    const halfBeam = BOAT.beam * 0.5
    const centre = waterHeightAt(boat.x, boat.z, time)
    const fore = waterHeightAt(boat.x + fx * half, boat.z + fz * half, time)
    const aft = waterHeightAt(boat.x - fx * half, boat.z - fz * half, time)
    const port = waterHeightAt(boat.x + px * halfBeam, boat.z + pz * halfBeam, time)
    const starboard = waterHeightAt(
      boat.x - px * halfBeam,
      boat.z - pz * halfBeam,
      time,
    )

    boat.y = Number.isFinite(centre) ? centre : 0
    // A hull this long bridges short chop rather than following it, so trim is
    // damped well below the raw slope of the surface.
    const pitch = Math.atan2(aft - fore, BOAT.length) * 0.55
    const roll = Math.atan2(port - starboard, BOAT.beam) * 0.45
    boat.pitch = Number.isFinite(pitch) ? pitch : 0
    // A turning boat heels outward; a few degrees at cruise, which is all it
    // should be.
    boat.roll = (Number.isFinite(roll) ? roll : 0) + turn * 0.6

    boat.crossTrack = crossTrackOf(lane, boat.x, boat.z)
  }

  /* --- wake trail ------------------------------------------------------- */
  for (let i = 0; i < boats.length; i++) {
    const trail = fleet.trails[i]
    const boat = boats[i]
    trail.sinceSample += step
    for (let k = 0; k < trail.filled; k++) trail.age[k] += step
    if (trail.sinceSample >= TRAIL_INTERVAL) {
      trail.sinceSample = 0
      trail.head = (trail.head + TRAIL_SAMPLES - 1) % TRAIL_SAMPLES
      trail.x[trail.head] = boat.x
      trail.z[trail.head] = boat.z
      trail.heading[trail.head] = boat.heading
      trail.age[trail.head] = 0
      if (trail.filled < TRAIL_SAMPLES) trail.filled++
    }
  }
}

/** One trail sample, `k` back from the newest. */
export type TrailSample = { x: number; z: number; heading: number; age: number }

/** Reads trail sample `k` back from the newest. Returns false past the end. */
export function trailSample(trail: Trail, k: number, out: TrailSample): boolean {
  if (k >= trail.filled) return false
  const i = (trail.head + k) % TRAIL_SAMPLES
  out.x = trail.x[i]
  out.z = trail.z[i]
  out.heading = trail.heading[i]
  out.age = trail.age[i]
  return true
}

/* ------------------------------------------------------------------ *
 * Diagnostics
 * ------------------------------------------------------------------ */

/**
 * Problems with a set of lanes that will show up on the water rather than in a
 * stack trace. Checked once, when the fleet is built, and logged — a lane that
 * crosses another or that is too narrow for its own circuit does not throw, it
 * just produces boats that stop for each other or ride up the bank.
 */
export function diagnoseLanes(
  lanes: readonly Lane[],
  laneHalfWidth: readonly number[],
): string[] {
  const notes: string[] = []

  for (let i = 0; i < lanes.length; i++) {
    const half = laneHalfWidth[i] ?? DEFAULT_LANE_HALF_WIDTH
    if (half * 2 < BOAT.beam * 2) {
      notes.push(
        `lane ${i}: laneHalfWidth ${half.toFixed(1)} m puts passing boats ${(
          half * 2
        ).toFixed(1)} m apart, less than two beams (${(BOAT.beam * 2).toFixed(
          1,
        )} m) — they will overlap.`,
      )
    }
    if (circuitLength(lanes[i], half) < BOAT.followGap * 2) {
      notes.push(`lane ${i}: the circuit is too short to hold even two boats apart.`)
    }
  }

  // Two lanes nearer than both their circuits plus a hull length will produce
  // boats giving way to each other, and sooner or later a standoff.
  for (let i = 0; i < lanes.length; i++) {
    for (let j = i + 1; j < lanes.length; j++) {
      const need =
        (laneHalfWidth[i] ?? DEFAULT_LANE_HALF_WIDTH) +
        (laneHalfWidth[j] ?? DEFAULT_LANE_HALF_WIDTH) +
        BOAT.length
      const gap = laneGap(lanes[i], lanes[j])
      if (gap < need) {
        notes.push(
          `lanes ${i} and ${j} come within ${gap.toFixed(1)} m; they need ${need.toFixed(
            1,
          )} m so their circuits do not overlap. Boats will give way, and may stand off.`,
        )
      }
    }
  }

  return notes
}

/** Closest approach between two lane centrelines, segment to segment. */
function laneGap(a: Lane, b: Lane): number {
  let best = Infinity
  const lastA = a.closed ? a.xs.length : a.xs.length - 1
  const lastB = b.closed ? b.xs.length : b.xs.length - 1
  for (let i = 0; i < lastA; i++) {
    const i2 = (i + 1) % a.xs.length
    for (let j = 0; j < lastB; j++) {
      const j2 = (j + 1) % b.xs.length
      best = Math.min(
        best,
        segmentGap(
          a.xs[i], a.zs[i], a.xs[i2], a.zs[i2],
          b.xs[j], b.zs[j], b.xs[j2], b.zs[j2],
        ),
      )
    }
  }
  return best
}

function pointToSegment(
  px: number, pz: number,
  ax: number, az: number, bx: number, bz: number,
): number {
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz
  const t =
    len2 > 1e-9 ? Math.min(Math.max(((px - ax) * dx + (pz - az) * dz) / len2, 0), 1) : 0
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
}

function segmentGap(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number,
): number {
  return Math.min(
    pointToSegment(ax, az, cx, cz, dx, dz),
    pointToSegment(bx, bz, cx, cz, dx, dz),
    pointToSegment(cx, cz, ax, az, bx, bz),
    pointToSegment(dx, dz, ax, az, bx, bz),
  )
}
