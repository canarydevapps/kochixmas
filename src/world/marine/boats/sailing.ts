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

import {
  BOAT,
  CRAFT_CLASSES,
  CRUISE,
  LAUNCHES,
  type CraftClass,
  airDraftOf,
  closeQuarters,
  followGapOf,
  giveWayRangeOf,
  minTurnRadius,
  safePass,
} from './craft'
import { ACCEPTABLE_SET, berthRefusal, type Berth } from './berth'

export { BOAT }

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
  /** How many fares are aboard, never more than `craft.seats`. */
  passengers: number
  /** 0..1, picks the hull paint and the bulb warmth. */
  tint: number
  /** What kind of craft this is. Every dimension comes off here. */
  readonly craft: CraftClass
  /**
   * Seconds still to lie alongside. Positive means ALONGSIDE: the throttle is
   * shut, the helm is irrelevant, and the boat is not a traffic problem for
   * anyone because the gap controller already has everyone astern of it
   * holding station.
   */
  dwell: number
  /**
   * Circuit position at which this boat last called, or -1 for never. A boat
   * has to leave the call point and come round again before it may call a
   * second time, which is what stops a stopped boat calling forever.
   */
  lastCall: number
  /** Which berth it is lying at, or null. Published for the renderer. */
  berth: Berth | null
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
  /**
   * Where each lane's boats call, or null for a lane that passes no berth.
   * Index-parallel with `lanes`.
   */
  readonly calls: readonly (LaneCall | null)[]
  /** Seconds of simulated time since the fleet was created. */
  time: number
}

/** Where on a lane's circuit its boats come alongside, and at which berth. */
export type LaneCall = {
  /** Arc length along the circuit at which the boat is alongside, metres. */
  readonly progress: number
  /** How far the circuit actually passes off the berth, metres. */
  readonly set: number
  readonly berth: Berth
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
 * The craft — see craft.ts, which is the single source of every dimension
 * ------------------------------------------------------------------ */

/*
 * `BOAT` is re-exported at the head of this file: it is the REFERENCE launch
 * (the 6-seater), kept as a named view because every tuning constant below was
 * measured on that hull and because anything about the FLEET rather than about
 * one craft wants a single number. Per-craft dimensions come off
 * `boat.craft`, never off `BOAT` — mixing the two is how an 8-seater ends up
 * giving way as though it were 1.7 m shorter than it is.
 */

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
  /**
   * Longest hull that will run on each lane, metres. Two lanes have to stand
   * apart by both their circuits PLUS a hull, and which hull matters: the gap
   * that separates two lanes of 7.9 m launches puts a 26 m cruise vessel's
   * bow through the next lane's return leg.
   */
  hullLength: number | readonly number[] = BOAT.length,
): ResolvedLanes {
  const halves = lanes.map((_, i) => {
    const value = typeof laneHalfWidth === 'number' ? laneHalfWidth : laneHalfWidth[i]
    return Number.isFinite(value) && value > 0.05 ? (value as number) : DEFAULT_LANE_HALF_WIDTH
  })
  const hulls = lanes.map((_, i) => {
    const value = typeof hullLength === 'number' ? hullLength : hullLength[i]
    return Number.isFinite(value) && value > 0.05 ? (value as number) : BOAT.length
  })
  const keep = lanes.map(() => true)
  const notes: string[] = []
  const dropped: number[] = []

  for (let i = 0; i < lanes.length; i++) {
    if (!keep[i]) continue
    for (let j = i + 1; j < lanes.length; j++) {
      if (!keep[j]) continue
      const gap = laneGap(lanes[i], lanes[j])
      const hull = Math.max(hulls[i], hulls[j])
      const need = halves[i] + halves[j] + hull
      if (gap >= need) continue

      // Can narrowing both of them separate the circuits? Share the available
      // room evenly, and only if both ends stay above the turning floor.
      const share = (gap - hull) / 2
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
          `can turn in would still need ${(MIN_LANE_HALF_WIDTH * 2 + hull).toFixed(1)} m. ` +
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

/** Everything the fleet builder needs to know. Positions arrive as data. */
export type FleetRequest = {
  readonly lanes: readonly Lane[]
  /** Metres each side of the centreline each circuit runs. */
  readonly laneHalfWidth: number | readonly number[]
  /**
   * Headroom over each lane, metres above STILL water, or `Infinity` for open
   * sky. A lane with a finite figure is a restricted lane and only craft that
   * `fitsUnder` it may be placed there.
   *
   * There is no safe default for this and so there is no default: a fleet
   * builder that guesses "probably open sky" is a fleet builder that one day
   * routes a 26 m cruise vessel under a 2 m bridge. The caller measures it.
   */
  readonly laneClearance: readonly number[]
  /** How many passenger LAUNCHES to place. The cruise vessel is extra. */
  readonly launches: number
  /** Same fleet on every reload for a given seed. */
  readonly seed: number
  /** Berths the fleet may call at. Empty is fine; nothing then calls. */
  readonly berths?: readonly Berth[]
  /**
   * Which lane the cruise vessel runs on, or -1 for none.
   *
   * Pass -1 and she is not placed at all. Pass a lane she does not fit — too
   * low, or too tight to turn in — and she is STILL not placed, with a note
   * saying which of the two it was. She is never quietly downgraded onto a
   * lane she cannot hold.
   */
  readonly cruiseLane: number
}

export type BuiltFleet = {
  readonly fleet: Fleet
  /** Things a human needs to read: a lane that calls nowhere, a barred craft. */
  readonly notes: readonly string[]
}

/**
 * Choose the cruise vessel's lane out of what the caller offered, or -1.
 *
 * THE CRITERION IS SEA ROOM, NOT WIDTH, and that distinction is the whole
 * function. The first version took the widest unrestricted lane, which on the
 * composed layout is the middle one of three — and the middle lane passes
 * 30 m from the channel lane while a 26 m ship needs their two circuits plus
 * her own length, 48 m, to stand clear of it. `resolveLanes` would then have
 * DROPPED a lane rather than let the two overlap: the cruise vessel would have
 * cost the water a third of its traffic, silently, and the note explaining it
 * would have blamed the lane rather than her.
 *
 * So: of the unrestricted lanes she can physically turn in, take the one with
 * the most room to spare around it, and if none has any, return -1 and let the
 * caller say she has nowhere to go. She needs open sky (6.09 m of air draft)
 * and a circuit no tighter than her creeping turning circle.
 *
 * Call this BEFORE `resolveLanes`, with the half-widths as requested: the
 * resolver has to know which lane carries a 26 m hull in order to decide how
 * far apart the lanes must stand, so the choice cannot wait for its answer.
 */
export function pickCruiseLane(
  lanes: readonly Lane[],
  laneHalfWidth: readonly number[],
  laneClearance: readonly number[],
): number {
  const needed = minTurnRadius(CRUISE)
  let best = -1
  let bestRoom = -Infinity
  for (let i = 0; i < lanes.length; i++) {
    const clearance = laneClearance[i] ?? 0
    // `channelCapable` is false for her, so `fitsUnder` refuses any finite
    // headroom outright. That is the intent: a restricted lane is a channel.
    if (Number.isFinite(clearance)) continue
    const half = laneHalfWidth[i] ?? DEFAULT_LANE_HALF_WIDTH
    if (half < needed) continue

    let room = Infinity
    for (let j = 0; j < lanes.length; j++) {
      if (j === i) continue
      const other = laneHalfWidth[j] ?? DEFAULT_LANE_HALF_WIDTH
      room = Math.min(room, laneGap(lanes[i], lanes[j]) - half - other - CRUISE.length)
    }
    // A lane on her own in the world has infinite room and is obviously hers.
    if (room < 0) continue
    if (room > bestRoom) {
      bestRoom = room
      best = i
    }
  }
  return best
}

/**
 * Everything between a set of world polylines and a fleet on the water, in one
 * place and in the right order.
 *
 * THE ORDER MATTERS AND IT IS NOT OBVIOUS:
 *
 *   1. prepare   — reject a polyline that is not a lane at all.
 *   2. headroom  — map the caller's per-ROUTE clearances onto the lanes that
 *                  survived step 1. Off by one here hands the channel's
 *                  headroom to an open lane, which is how a cruise vessel ends
 *                  up pointed at a bridge.
 *   3. pick      — decide the cruise vessel's lane, because
 *   4. resolve   — needs to know which lane carries a 26 m hull to work out how
 *                  far apart the lanes must stand. Resolve first and the
 *                  answer is computed against the wrong hull.
 *   5. build     — lay the fleet out.
 *
 * Shared by the renderer and the verifier ON PURPOSE: a verifier that builds
 * its fleet by a different route is a verifier that proves something about a
 * fleet nobody sails.
 */
export function planFleet(request: {
  readonly routes: readonly Route[]
  readonly laneHalfWidth: number | readonly number[]
  /** Headroom per ROUTE (not per surviving lane), metres above still water. */
  readonly routeClearance: readonly number[]
  readonly launches: number
  readonly seed: number
  readonly berths?: readonly Berth[]
  /** Overrides the automatic choice. -1 leaves her off the water. */
  readonly cruiseLane?: number
}): BuiltFleet & { readonly cruiseLane: number } {
  const prepared = prepareLanes(request.routes)
  const notes: string[] = []
  if (prepared.rejected > 0) {
    notes.push(
      `${prepared.rejected} route(s) rejected: fewer than two distinct points, or under 2 m long.`,
    )
  }

  // Map per-route headroom onto surviving lanes by matching the first vertex,
  // which `prepareLanes` preserves for any lane it keeps.
  const headroom: number[] = []
  for (let i = 0, k = 0; i < request.routes.length && k < prepared.lanes.length; i++) {
    const route = request.routes[i]
    const lane = prepared.lanes[k]
    if (route.length >= 2 && Math.abs(lane.xs[0] - route[0][0]) < 0.06) {
      headroom.push(request.routeClearance[i] ?? Infinity)
      k++
    }
  }
  while (headroom.length < prepared.lanes.length) headroom.push(0)

  const requested = prepared.lanes.map((_, i) => {
    const value =
      typeof request.laneHalfWidth === 'number'
        ? request.laneHalfWidth
        : request.laneHalfWidth[i]
    return Number.isFinite(value) && value > 0.05 ? (value as number) : DEFAULT_LANE_HALF_WIDTH
  })

  const picked =
    request.cruiseLane !== undefined
      ? request.cruiseLane
      : pickCruiseLane(prepared.lanes, requested, headroom)
  if (picked < 0) {
    notes.push(
      'no lane has the sea room for the cruise vessel: she needs her circuit, the next ' +
        "lane's circuit and 26 m of her own length between the two centrelines. She is not " +
        'placed. Give her a lane of her own in the layout.',
    )
  }

  const hulls = prepared.lanes.map((_, i) =>
    i === picked ? CRUISE.length : LAUNCHES[LAUNCHES.length - 1].length,
  )
  const resolved = resolveLanes(prepared.lanes, requested, hulls)
  notes.push(...resolved.notes)

  // `resolveLanes` can drop a lane, which renumbers everything after it.
  const keptHeadroom: number[] = []
  let cruiseLane = picked
  for (let i = 0, out = 0; i < prepared.lanes.length; i++) {
    if (resolved.dropped.includes(i)) {
      if (i === picked) cruiseLane = -1
      continue
    }
    keptHeadroom.push(headroom[i])
    if (i === picked) cruiseLane = out
    out++
  }

  const built = createFleet({
    lanes: resolved.lanes,
    laneHalfWidth: resolved.laneHalfWidth,
    laneClearance: keptHeadroom,
    launches: request.launches,
    seed: request.seed,
    berths: request.berths,
    cruiseLane,
  })

  return {
    fleet: built.fleet,
    notes: [...notes, ...built.notes, ...diagnoseLanes(
      built.fleet.lanes,
      built.fleet.laneHalfWidth,
      largestPerLane(built.fleet),
    )],
    cruiseLane,
  }
}

/** The biggest craft actually afloat on each lane, index-parallel with lanes. */
export function largestPerLane(fleet: Fleet): CraftClass[] {
  return fleet.lanes.map((_, l) => {
    let craft = LAUNCHES[0]
    for (const boat of fleet.boats) {
      if (boat.lane === l && boat.craft.length > craft.length) craft = boat.craft
    }
    return craft
  })
}

/**
 * Which launch classes may run on a lane, smallest first. A class that will
 * not fit under the lane's headroom is simply not offered it.
 */
function launchesFor(clearance: number): CraftClass[] {
  if (!Number.isFinite(clearance)) return [...LAUNCHES]
  return LAUNCHES.filter((craft) => {
    // The same worst-case figure the bridge check uses, plus the 2 cm of
    // paint-and-tolerance allowance; see `fitsUnder`.
    const margin = 0.02
    return craft.channelCapable && airDraftFor(craft) + margin <= clearance
  })
}

/** Local alias so the hot path does not re-enter the craft module's defaults. */
function airDraftFor(craft: CraftClass): number {
  return AIR_DRAFT_BY_ID.get(craft.id) ?? Infinity
}

/**
 * Air draft per class, computed once. A map rather than a field on the class
 * because it is DERIVED — writing it into the table by hand is how a hull gets
 * taller and its air draft does not.
 */
const AIR_DRAFT_BY_ID = new Map<string, number>(
  CRAFT_CLASSES.map((craft) => [craft.id, airDraftOf(craft)]),
)

/**
 * Where on a lane's circuit a boat comes alongside, or null if the circuit
 * passes no berth it could use.
 *
 * The circuit is walked at 2 m and refined at 0.25 m rather than solved
 * analytically: the racetrack is a piecewise thing of straights, offsets and
 * two arcs, and a closed-form nearest point to it would be a page of algebra
 * that no one would ever check. A kilometre of circuit at 2 m is five hundred
 * samples, once, at fleet build.
 */
export function findCall(
  lane: Lane,
  half: number,
  berths: readonly Berth[],
  craft: CraftClass,
): { call: LaneCall | null; note: string | null } {
  if (berths.length === 0) return { call: null, note: null }
  const loop = circuitLength(lane, half)
  const probePoint: LaneSample = { x: 0, z: 0, tx: 0, tz: 1 }

  let best: { berth: Berth; progress: number; set: number } | null = null
  let nearestAny = Infinity
  let nearestKey = berths[0].key

  for (const berth of berths) {
    const refusal = berthRefusal(craft, berth)
    for (let q = 0; q < loop; q += 2) {
      carrotAt(lane, q, half, probePoint)
      const d = Math.hypot(probePoint.x - berth.x, probePoint.z - berth.z)
      if (d < nearestAny) {
        nearestAny = d
        nearestKey = berth.key
      }
      if (refusal) continue
      if (d > berth.standOff + ACCEPTABLE_SET) continue
      if (best && d >= best.set) continue
      // Refine: a 2 m walk brackets the minimum, so step in from both sides.
      let bq = q
      let bd = d
      for (let r = q - 2; r <= q + 2; r += 0.25) {
        carrotAt(lane, (r + loop) % loop, half, probePoint)
        const rd = Math.hypot(probePoint.x - berth.x, probePoint.z - berth.z)
        if (rd < bd) {
          bd = rd
          bq = (r + loop) % loop
        }
      }
      best = { berth, progress: bq, set: bd }
    }
  }

  if (best) {
    return {
      call: { progress: best.progress, set: best.set, berth: best.berth },
      note: null,
    }
  }
  /*
   * Only worth saying when the lane came CLOSE. A lane 300 m from the only
   * berth in the world is an open-water lane and was never going to call
   * anywhere; saying so once per lane per load is four lines of console noise
   * that trains the reader to skip the one line that matters. The near miss —
   * a lane drawn past the jetty but a few metres wide of it — is the real
   * fault, and that is what this reports.
   */
  const NEAR_MISS = 60
  if (nearestAny > NEAR_MISS) return { call: null, note: null }
  return {
    call: null,
    note:
      `this lane's circuit passes no berth it can use: the nearest, ${nearestKey}, is ` +
      `${nearestAny.toFixed(1)} m off and a call is only taken inside ${ACCEPTABLE_SET} m ` +
      `of the stand-off. Run the lane past the jetty head if the boats are meant to call.`,
  }
}

/**
 * Lay a fleet out on the lanes.
 *
 * Launches are dealt round-robin so every lane is used, CLASSES are dealt
 * round-robin within a lane so no lane is all one size, and every boat is
 * spread evenly along its circuit so the opening frame is already safely
 * spaced rather than leaving the gap controller to untangle a pile.
 */
export function createFleet(request: FleetRequest): BuiltFleet {
  const { lanes, launches: launchCount, seed } = request
  const boats: BoatPose[] = []
  const trails: Trail[] = []
  const notes: string[] = []
  // One figure for every lane, or one per lane; short arrays fall back to the
  // default rather than to zero, which would collapse a circuit to a line.
  const halves = lanes.map((_, i) => {
    const value =
      typeof request.laneHalfWidth === 'number'
        ? request.laneHalfWidth
        : request.laneHalfWidth[i]
    return Number.isFinite(value) && value > 0.05 ? (value as number) : DEFAULT_LANE_HALF_WIDTH
  })
  const clearances = lanes.map((_, i) => request.laneClearance[i] ?? Infinity)
  const berths = request.berths ?? []
  const calls: (LaneCall | null)[] = lanes.map(() => null)

  if (lanes.length === 0 || launchCount <= 0) {
    return {
      fleet: { lanes, boats, trails, laneHalfWidth: halves, calls, time: 0 },
      notes,
    }
  }

  const rng = rngFrom(seed)
  const cruiseLane = request.cruiseLane
  const laneClasses = lanes.map((_, i) => launchesFor(clearances[i]))
  for (let i = 0; i < lanes.length; i++) {
    if (laneClasses[i].length === 0) {
      notes.push(
        `lane ${i} has ${clearances[i].toFixed(2)} m of headroom and NO launch class fits ` +
          `under it: the shortest is ${LAUNCHES[0].label} at ` +
          `${airDraftFor(LAUNCHES[0]).toFixed(3)} m of air draft. No boats placed there.`,
      )
    } else if (laneClasses[i].length < LAUNCHES.length) {
      const barred = LAUNCHES.filter((c) => !laneClasses[i].includes(c)).map((c) => c.label)
      notes.push(
        `lane ${i} (${clearances[i].toFixed(2)} m headroom) is closed to ${barred.join(', ')}.`,
      )
    }
  }

  // Lanes that can take a launch at all, so a restricted lane with no fitting
  // class does not silently swallow its share of the fleet.
  const open: number[] = []
  for (let i = 0; i < lanes.length; i++) {
    if (i === cruiseLane && lanes.length > 1) {
      // The cruise vessel's lane is hers. A 26 m ship and a 6 m launch on one
      // racetrack hold a 32 m gap between them, which works, but it fills a
      // lane that the launches are better off not sharing when there is
      // another. With only one lane in the world they do share it.
      continue
    }
    if (laneClasses[i].length > 0) open.push(i)
  }
  if (open.length === 0) {
    for (let i = 0; i < lanes.length; i++) if (laneClasses[i].length > 0) open.push(i)
  }

  const perLane = new Map<number, number>()
  for (const l of open) perLane.set(l, 0)
  for (let i = 0; i < launchCount && open.length > 0; i++) {
    const l = open[i % open.length]
    perLane.set(l, (perLane.get(l) ?? 0) + 1)
  }

  const sample: LaneSample = { x: 0, z: 0, tx: 0, tz: 1 }
  let index = 0

  const place = (lane: number, craft: CraftClass, progress: number): void => {
    const half = halves[lane]
    const offset = half
    carrotAt(lanes[lane], progress, offset, sample)
    boats.push({
      index,
      lane,
      x: sample.x,
      z: sample.z,
      y: 0,
      heading: Math.atan2(sample.tx, sample.tz),
      pitch: 0,
      roll: 0,
      speed: craft.cruiseLow,
      progress,
      offset,
      crossTrack: 0,
      cruise: craft.cruiseLow + rng() * (craft.cruiseHigh - craft.cruiseLow),
      // A tour boat with two people in it reads as a boat nobody wanted. These
      // are full or nearly so: a festival evening sells out.
      passengers: craft.seats - (rng() < 0.3 ? 1 : 0),
      tint: rng(),
      craft,
      dwell: 0,
      lastCall: -1,
      berth: null,
    })
    trails.push(makeTrail())
    index++
  }

  for (const l of open) {
    const lane = lanes[l]
    const n = perLane.get(l) ?? 0
    if (n === 0) continue
    const half = halves[l]
    const loop = circuitLength(lane, half)
    const span = loop / n
    const classes = laneClasses[l]
    for (let k = 0; k < n; k++) {
      const craft = classes[k % classes.length]
      // Even spread, then a bounded deterministic jitter so the spacing does
      // not look machined. The bound keeps it from ever closing a gap below
      // the following gap, which is what makes the first frame safe by
      // construction — and it is the LARGEST class's gap, because the jitter
      // does not know which of its neighbours is the big one.
      const biggest = classes[classes.length - 1]
      const room = Math.max(Math.min(span - followGapOf(biggest) - 4, 10), 0)
      // Every boat on a lane runs the SAME circuit. Varying the offset per
      // boat was tempting and wrong: it changes the circuit's length, and then
      // `progress` is no longer comparable between two boats on the same lane,
      // which is what the following-gap rule is built on.
      place(l, craft, span * k + (rng() - 0.5) * room)
    }
  }

  /* --- the cruise vessel ------------------------------------------------ */
  if (cruiseLane >= 0 && cruiseLane < lanes.length) {
    const clearance = clearances[cruiseLane]
    const half = halves[cruiseLane]
    const turn = minTurnRadius(CRUISE)
    if (Number.isFinite(clearance)) {
      notes.push(
        `the cruise vessel is NOT placed: lane ${cruiseLane} has ${clearance.toFixed(2)} m of ` +
          `headroom and she stands ${airDraftFor(CRUISE).toFixed(2)} m out of the water. ` +
          `She belongs in open water east of the channel mouth.`,
      )
    } else if (half < turn) {
      notes.push(
        `the cruise vessel is NOT placed: lane ${cruiseLane}'s circuit turns in ` +
          `${half.toFixed(1)} m and she needs ${turn.toFixed(1)} m to creep round. Widen the ` +
          `lane or give her one of her own.`,
      )
    } else {
      place(cruiseLane, CRUISE, circuitLength(lanes[cruiseLane], half) * 0.5)
    }
  } else if (cruiseLane >= 0) {
    notes.push(`cruiseLane ${cruiseLane} is not a lane; the cruise vessel is not placed.`)
  }

  /* --- where each lane calls -------------------------------------------- */
  for (let l = 0; l < lanes.length; l++) {
    // Size the call against the LARGEST craft that runs here: a berth that can
    // take a 6 m launch cannot necessarily take the 9.6 m one behind it, and a
    // lane whose boats queue for a berth half of them cannot use is worse than
    // a lane that calls nowhere.
    let biggest: CraftClass | null = null
    for (const boat of boats) {
      if (boat.lane !== l) continue
      if (!biggest || boat.craft.length > biggest.length) biggest = boat.craft
    }
    if (!biggest) continue
    const found = findCall(lanes[l], halves[l], berths, biggest)
    calls[l] = found.call
    if (found.note) notes.push(`lane ${l}: ${found.note}`)
    else if (found.call) {
      notes.push(
        `lane ${l} calls at berth ${found.call.berth.key}, ${found.call.set.toFixed(1)} m off, ` +
          `${found.call.berth.dwell.toFixed(0)} s alongside.`,
      )
    }
  }

  return {
    fleet: { lanes, boats, trails, laneHalfWidth: halves, calls, time: 0 },
    notes,
  }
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

/*
 * What counts as a clean pass is now PAIRWISE and lives in craft.ts
 * (`safePass`), because it is a property of the two hulls meeting and not of
 * the fleet: 6.5 m is a comfortable pass for two launches and is a collision
 * for a launch and the 7.2 m beam of the cruise vessel.
 */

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
    const craft = boat.craft
    const lane = fleet.lanes[boat.lane]
    const laneHalf = fleet.laneHalfWidth[boat.lane] ?? DEFAULT_LANE_HALF_WIDTH
    const loop = circuitLength(lane, laneHalf)
    let wanted = boat.cruise
    // Set when another boat is genuinely in the way, so the manoeuvring floor
    // further down does not drive this one into it.
    let blocked = false

    /* --- alongside -------------------------------------------------------
     *
     * A boat lying at a berth is not a boat with a traffic problem: the
     * throttle is shut, the helm does nothing, and everyone astern is already
     * holding station on the gap controller. So the dwell is taken FIRST and
     * marks the boat `blocked`, which is what keeps the steerage-recovery
     * burst further down from kicking it off its own berth — a bug that would
     * read as a boat that cannot make up its mind at the jetty.
     */
    if (boat.dwell > 0) {
      boat.dwell = Math.max(boat.dwell - step, 0)
      if (boat.dwell === 0) boat.berth = null
      wanted = 0
      blocked = true
    }

    /* --- hold station behind whoever is ahead on the same circuit ------ */
    let gap = Infinity
    let leader: BoatPose | null = null
    for (const other of boats) {
      if (other === boat || other.lane !== boat.lane) continue
      let ahead = (other.progress - boat.progress) % loop
      if (ahead < 0) ahead += loop
      if (ahead < gap) {
        gap = ahead
        leader = other
      }
    }
    /*
     * The gap to hold is the FOLLOWER's own, floored by the pair of hulls.
     *
     * One figure per fleet was fine while every boat was 8 m. It is not fine
     * now: a 6.2 m launch holding its own 11.8 m gap astern of a 26 m cruise
     * vessel is holding station 1 m off her transom, because `progress` is
     * measured between centres and 13 of those metres are the ship. The floor
     * is 0.95 of the two half-lengths summed — close astern, as a boat in a
     * queue for a jetty actually lies, but never inside the other hull.
     */
    const followGap = leader
      ? Math.max(followGapOf(craft), (craft.length + leader.craft.length) * 0.95)
      : followGapOf(craft)
    if (gap < followGap * 2.2) {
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
      const close = followGap * 0.6
      const clear = followGap * 2.5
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
      /*
       * PAIRWISE, not per fleet. The range at which a meeting is worth acting
       * on is a property of the two hulls: a launch and the cruise vessel are
       * in each other's water 42 m apart, where two launches at 42 m are two
       * boats on a wide river. Taking the larger of the two keeps both boats
       * agreeing that there IS a meeting, which the stand-on/give-way split
       * below depends on — one boat acting and the other not noticing is
       * exactly how the old symmetric rules deadlocked.
       */
      const giveWayRange = Math.max(giveWayRangeOf(craft), giveWayRangeOf(other.craft))
      if (range > giveWayRange) continue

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

      if (!astern && tcpa > 0 && tcpa <= CPA_HORIZON && cpa < safePass(craft, other.craft)) {
        // Inside `floor` the give-way boat takes the way OFF ALTOGETHER rather
        // than creeping. An earlier version throttled to 8% of cruise, which at
        // 0.2 m/s still carried it into the other boat: the verifier measured a
        // 0.68 m closest approach. Zero means zero.
        const floor = (craft.length + other.craft.length)
        const slack = (range - floor) / Math.max(giveWayRange - floor, 1)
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
          boat.index > other.index ? (closingSpeed * closingSpeed) / (2 * craft.brake) : 0
        if (range < closeQuarters(craft, other.craft) + room) {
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
      wanted = Math.min(wanted, Math.max((craft.maxYawRate * 0.6) / curvature, TURN_CREEP))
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

    /* --- coming alongside ------------------------------------------------
     *
     * A boat is alongside when its circuit position reaches the lane's call
     * point. Easing down for the last stretch rather than stopping dead at the
     * mark is both what a boatman does and what keeps the hull from sliding
     * the last few metres with the throttle already shut: `APPROACH` metres
     * out the ceiling falls linearly to a slow bell.
     *
     * THE GUARD IS THE REASON THIS DOES NOT LATCH. A boat whose dwell has just
     * expired is sitting ON the call point with its progress held — so without
     * `lastCall` it would call again the instant it was released, forever, and
     * the jetty would collect the whole lane. It has to leave and come round:
     * the call is re-armed only once the boat is more than a quarter of the
     * circuit past where it last called.
     */
    const call = fleet.calls[boat.lane]
    if (call && boat.dwell === 0) {
      let toCall = (call.progress - boat.progress) % loop
      if (toCall < 0) toCall += loop
      let sinceCall = boat.lastCall < 0 ? loop : (boat.progress - boat.lastCall + loop) % loop
      if (sinceCall > loop) sinceCall = loop
      const armed = sinceCall > loop * 0.25
      if (armed) {
        const APPROACH = craft.length * 2.5
        if (toCall <= APPROACH) {
          wanted = Math.min(wanted, boat.cruise * (0.18 + 0.82 * (toCall / APPROACH)))
        }
        // Alongside: inside a third of a hull length of the mark, and slow.
        if (toCall <= craft.length * 0.33 && boat.speed < craft.cruiseLow * 0.5) {
          boat.dwell = call.berth.dwell
          boat.berth = call.berth
          boat.lastCall = boat.progress
          wanted = 0
          blocked = true
        }
      }
    }

    wanted = Math.min(Math.max(wanted, 0), boat.cruise)

    const rate = wanted > boat.speed ? craft.accel : craft.brake
    const delta = wanted - boat.speed
    boat.speed += Math.sign(delta) * Math.min(Math.abs(delta), rate * step)
    boat.speed = Math.min(Math.max(boat.speed, 0), craft.maxSpeed)

    // Yaw authority falls away as the boat loses way: a launch barely under
    // steerage cannot pivot on the spot, and one that did would look wrong.
    const authority = 0.35 + 0.65 * Math.min(boat.speed / craft.cruiseLow, 1)
    const maxTurn = craft.maxYawRate * authority * step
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
    const half = craft.length * 0.5
    const halfBeam = craft.beam * 0.5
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
    const pitch = Math.atan2(aft - fore, craft.length) * 0.55
    const roll = Math.atan2(port - starboard, craft.beam) * 0.45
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
  /** Largest craft that actually runs on each lane, so the test is honest. */
  hull: readonly CraftClass[] = [],
): string[] {
  const notes: string[] = []
  const craftOn = (i: number): CraftClass => hull[i] ?? LAUNCHES[LAUNCHES.length - 1]

  for (let i = 0; i < lanes.length; i++) {
    const half = laneHalfWidth[i] ?? DEFAULT_LANE_HALF_WIDTH
    const beam = craftOn(i).beam
    if (half * 2 < beam * 2) {
      notes.push(
        `lane ${i}: laneHalfWidth ${half.toFixed(1)} m puts passing boats ${(
          half * 2
        ).toFixed(1)} m apart, less than two beams (${(beam * 2).toFixed(
          1,
        )} m) — they will overlap.`,
      )
    }
    if (circuitLength(lanes[i], half) < followGapOf(craftOn(i)) * 2) {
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
        Math.max(craftOn(i).length, craftOn(j).length)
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

/* ------------------------------------------------------------------ *
 * Hull geometry, for anything that has to reason about the actual steel
 * ------------------------------------------------------------------ */

/**
 * The four corners of a boat's footprint, world metres, written into `out` as
 * [x0,z0, x1,z1, x2,z2, x3,z3] starting at the port bow and going clockwise.
 * Used to draw mooring lines and to check that two hulls are not in the same
 * water — a CENTRE-to-centre distance says nothing useful about a 26 m ship
 * lying across a launch's bow.
 */
export function hullCorners(boat: BoatPose, out: number[]): void {
  const fx = Math.sin(boat.heading)
  const fz = Math.cos(boat.heading)
  // Left of forward is the heading turned +90 degrees about Y.
  const lx = fz
  const lz = -fx
  const h = boat.craft.length * 0.5
  const w = boat.craft.beam * 0.5
  let i = 0
  for (const [along, across] of [
    [h, w],
    [h, -w],
    [-h, -w],
    [-h, w],
  ] as const) {
    out[i++] = boat.x + fx * along + lx * across
    out[i++] = boat.z + fz * along + lz * across
  }
}

/**
 * Do two hulls occupy the same water? Each is treated as a CAPSULE — its
 * centreline swept by half its beam — which is a slightly generous reading of
 * a hull with a fine bow and exactly the right one for an assertion: a test
 * that passes because two bows technically miss by 10 cm is not a test that
 * the water looks right.
 */
export function hullsOverlap(a: BoatPose, b: BoatPose): boolean {
  return hullGap(a, b) < 0
}

/** Metres of water between two hulls; negative when they interpenetrate. */
export function hullGap(a: BoatPose, b: BoatPose): number {
  const ha = a.craft.length * 0.5
  const hb = b.craft.length * 0.5
  const ax = a.x + Math.sin(a.heading) * ha
  const az = a.z + Math.cos(a.heading) * ha
  const ax2 = a.x - Math.sin(a.heading) * ha
  const az2 = a.z - Math.cos(a.heading) * ha
  const bx = b.x + Math.sin(b.heading) * hb
  const bz = b.z + Math.cos(b.heading) * hb
  const bx2 = b.x - Math.sin(b.heading) * hb
  const bz2 = b.z - Math.cos(b.heading) * hb
  const centreline = segmentGap(ax, az, ax2, az2, bx, bz, bx2, bz2)
  return centreline - (a.craft.beam + b.craft.beam) * 0.5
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

/**
 * Distance between two segments, and ZERO when they cross.
 *
 * The four endpoint-to-segment distances alone are not it. Two segments that
 * cross in an X have every endpoint well clear of the other segment, so the
 * endpoint-only version reports a comfortable gap for a pair of hulls that are
 * physically through each other — the worst possible failure mode for a check
 * whose entire job is to catch that. The orientation test below is the cheap,
 * exact answer for the crossing case; the endpoint distances handle the rest.
 */
function segmentGap(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number,
): number {
  const cross = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) =>
    (qx - px) * (rz - pz) - (qz - pz) * (rx - px)
  const d1 = cross(cx, cz, dx, dz, ax, az)
  const d2 = cross(cx, cz, dx, dz, bx, bz)
  const d3 = cross(ax, az, bx, bz, cx, cz)
  const d4 = cross(ax, az, bx, bz, dx, dz)
  if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) return 0
  return Math.min(
    pointToSegment(ax, az, cx, cz, dx, dz),
    pointToSegment(bx, bz, cx, cz, dx, dz),
    pointToSegment(cx, cz, ax, az, bx, bz),
    pointToSegment(dx, dz, ax, az, bx, bz),
  )
}
