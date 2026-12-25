/**
 * Scripted boat courses: a timeline of legs a hull follows exactly, as a pure
 * function of time. No physics, no state -- so every client that reads the
 * same clock puts the boat in the same place, and a test can walk the whole
 * timeline in node.
 *
 * Leg kinds, each of which a twin-engined harbour boat really does:
 *   - `path`:  along a polyline with filleted corners, ahead or astern, on a
 *              trapezoid speed profile (ease up, hold, ease off to a stop);
 *   - `pivot`: turn on the spot (twin engines, one ahead one astern);
 *   - `hold`:  lie still (alongside a berth).
 *
 * Heading convention: a yaw about +y where the bow points along
 * (sin yaw, cos yaw), the fleet's and three.js's.
 */

export type Vec2 = readonly [number, number]

export type CoursePose = {
  x: number
  z: number
  yaw: number
  /** Speed over the ground, m/s (negative going astern). */
  speed: number
}

/** A sampled path: dense points and their cumulative arc length. */
type Track = { xs: Float64Array; zs: Float64Array; s: Float64Array; length: number }

type PathLeg = {
  kind: 'path'
  track: Track
  astern: boolean
  cruise: number
  ramp: number
  duration: number
}
type PivotLeg = { kind: 'pivot'; x: number; z: number; from: number; delta: number; duration: number }
type HoldLeg = { kind: 'hold'; x: number; z: number; yaw: number; duration: number }
/** Sideways, bow held, eased at both ends (off a berth or onto it). */
type CrabLeg = { kind: 'crab'; x0: number; z0: number; x1: number; z1: number; yaw: number; duration: number }
/**
 * A voyage at the speed the water allows: a smoothed track, and a speed at
 * every sample that keeps under the leg's limit there (a zone limit, and the
 * curvature limit sqrt(aLat / k)), reached and shed at the leg's own
 * acceleration and braking. Starts and ends at rest.
 */
type RunLeg = {
  kind: 'run'
  track: Track
  /** Seconds at each track sample. */
  times: Float64Array
  /** Speed at each track sample, m/s. */
  speeds: Float64Array
  astern: boolean
  duration: number
}

export type Leg = PathLeg | PivotLeg | HoldLeg | CrabLeg | RunLeg

export type Course = {
  readonly legs: readonly Leg[]
  /** Start time of each leg, seconds from the course's own t = 0. */
  readonly starts: readonly number[]
  readonly duration: number
}

const STEP = 0.25

/** Polyline with every interior corner rounded to (at most) `radius`, sampled every STEP metres. */
export function filletTrack(points: readonly Vec2[], radius: number): Track {
  const out: Vec2[] = [points[0]]
  for (let i = 1; i < points.length - 1; i += 1) {
    const p0 = points[i - 1]
    const p1 = points[i]
    const p2 = points[i + 1]
    const inLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    const outLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    const ix = (p1[0] - p0[0]) / inLen
    const iz = (p1[1] - p0[1]) / inLen
    const ox = (p2[0] - p1[0]) / outLen
    const oz = (p2[1] - p1[1]) / outLen
    const turn = Math.acos(Math.max(-1, Math.min(1, ix * ox + iz * oz)))
    if (turn < 1e-4) {
      out.push(p1)
      continue
    }
    let tangent = radius * Math.tan(turn / 2)
    tangent = Math.min(tangent, inLen * 0.5, outLen * 0.5)
    const r = tangent / Math.tan(turn / 2)
    const ax = p1[0] - ix * tangent
    const az = p1[1] - iz * tangent
    // Centre: from A, perpendicular to the incoming direction, toward the turn.
    const cross = ix * oz - iz * ox
    const side = cross > 0 ? 1 : -1
    const nx = -iz * side
    const nz = ix * side
    const cx = ax + nx * r
    const cz = az + nz * r
    const a0 = Math.atan2(ax - cx, az - cz)
    const steps = Math.max(2, Math.ceil((r * turn) / STEP))
    for (let k = 0; k <= steps; k += 1) {
      // Sweep the turn angle about the centre; `side` gives the sense.
      const a = a0 - side * turn * (k / steps)
      out.push([cx + r * Math.sin(a), cz + r * Math.cos(a)])
    }
  }
  out.push(points[points.length - 1])

  // Resample at STEP so every lookup is a binary search over even spacing.
  const dense: Vec2[] = [out[0]]
  for (let i = 1; i < out.length; i += 1) {
    const a = out[i - 1]
    const b = out[i]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const n = Math.max(1, Math.ceil(len / STEP))
    for (let k = 1; k <= n; k += 1) dense.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  const xs = new Float64Array(dense.length)
  const zs = new Float64Array(dense.length)
  const s = new Float64Array(dense.length)
  for (let i = 0; i < dense.length; i += 1) {
    xs[i] = dense[i][0]
    zs[i] = dense[i][1]
    if (i > 0) s[i] = s[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1])
  }
  return { xs, zs, s, length: s[s.length - 1] }
}

function trackPoint(track: Track, at: number, out: { x: number; z: number }): void {
  const s = track.s
  const d = Math.max(0, Math.min(track.length, at))
  let lo = 0
  let hi = s.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (s[mid] <= d) lo = mid
    else hi = mid
  }
  const span = s[hi] - s[lo]
  const k = span > 1e-9 ? (d - s[lo]) / span : 0
  out.x = track.xs[lo] + (track.xs[hi] - track.xs[lo]) * k
  out.z = track.zs[lo] + (track.zs[hi] - track.zs[lo]) * k
}

const pa = { x: 0, z: 0 }
const pb = { x: 0, z: 0 }

/** Direction of travel along the track at `at`, as a yaw (bow along travel). */
function trackYaw(track: Track, at: number): number {
  const h = 0.6
  const a = Math.max(0, Math.min(track.length - 2 * h, at - h))
  trackPoint(track, a, pa)
  trackPoint(track, a + 2 * h, pb)
  return Math.atan2(pb.x - pa.x, pb.z - pa.z)
}

/** Yaw at the very start / end of a track, for joining legs. */
export function trackEndYaw(track: Track, end: 0 | 1, astern: boolean): number {
  const n = track.xs.length
  const i0 = end === 0 ? 0 : n - 2
  const i1 = end === 0 ? 1 : n - 1
  const yaw = Math.atan2(track.xs[i1] - track.xs[i0], track.zs[i1] - track.zs[i0])
  return astern ? wrap(yaw + Math.PI) : yaw
}

export function wrap(a: number): number {
  let r = a % (2 * Math.PI)
  if (r > Math.PI) r -= 2 * Math.PI
  if (r < -Math.PI) r += 2 * Math.PI
  return r
}

/** Distance covered after `t` of `duration`, trapezoid speed profile. */
function profile(t: number, duration: number, ramp: number, length: number): { d: number; v: number } {
  const vmax = length / (duration - ramp)
  const acc = vmax / ramp
  if (t <= 0) return { d: 0, v: 0 }
  if (t >= duration) return { d: length, v: 0 }
  if (t < ramp) return { d: 0.5 * acc * t * t, v: acc * t }
  if (t > duration - ramp) {
    const r = duration - t
    return { d: length - 0.5 * acc * r * r, v: acc * r }
  }
  return { d: 0.5 * acc * ramp * ramp + vmax * (t - ramp), v: vmax }
}

export function pathLeg(points: readonly Vec2[], opts: { astern?: boolean; cruise: number; ramp: number; radius: number }): PathLeg {
  const track = filletTrack(points, opts.radius)
  return {
    kind: 'path',
    track,
    astern: opts.astern === true,
    cruise: opts.cruise,
    ramp: opts.ramp,
    duration: track.length / opts.cruise + opts.ramp,
  }
}

/** Turn on the spot from `from` by `delta` radians at `rate` rad/s, eased. */
export function pivotLeg(at: Vec2, from: number, delta: number, rate: number): PivotLeg {
  return { kind: 'pivot', x: at[0], z: at[1], from, delta, duration: Math.abs(delta) / rate + 3 }
}

export function holdLeg(at: Vec2, yaw: number, duration: number): HoldLeg {
  return { kind: 'hold', x: at[0], z: at[1], yaw, duration }
}

/** Slide sideways from `from` to `to`, bow held at `yaw`, over `duration` s (eased). */
export function crabLeg(from: Vec2, to: Vec2, yaw: number, duration: number): CrabLeg {
  return { kind: 'crab', x0: from[0], z0: from[1], x1: to[0], z1: to[1], yaw, duration }
}

/**
 * Smooth a dense track in place-free fashion: a few passes of a moving average
 * (ends pinned), then resampled at STEP. Turns the fillets' curvature steps
 * into ramps, so the yaw rate builds and dies away instead of snapping on.
 */
function smoothTrack(track: Track, halfWindow: number, passes: number): Track {
  let xs = Array.from(track.xs)
  let zs = Array.from(track.zs)
  const n = xs.length
  const w = Math.max(1, Math.round(halfWindow / STEP))
  for (let p = 0; p < passes; p += 1) {
    const nx = xs.slice()
    const nz = zs.slice()
    for (let i = 1; i < n - 1; i += 1) {
      const k = Math.min(w, i, n - 1 - i)
      let sx = 0
      let sz = 0
      for (let j = -k; j <= k; j += 1) {
        sx += xs[i + j]
        sz += zs[i + j]
      }
      nx[i] = sx / (2 * k + 1)
      nz[i] = sz / (2 * k + 1)
    }
    xs = nx
    zs = nz
  }
  const pts: Vec2[] = xs.map((x, i) => [x, zs[i]] as Vec2)
  // Resample at STEP along the smoothed polyline.
  const dense: Vec2[] = [pts[0]]
  let carry = 0
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1]
    const b = pts[i]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    let d = STEP - carry
    while (d <= len) {
      dense.push([a[0] + ((b[0] - a[0]) * d) / len, a[1] + ((b[1] - a[1]) * d) / len])
      d += STEP
    }
    carry = len - (d - STEP)
  }
  const last = pts[pts.length - 1]
  const tail = dense[dense.length - 1]
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > 1e-6) dense.push(last)
  const out = { xs: new Float64Array(dense.length), zs: new Float64Array(dense.length), s: new Float64Array(dense.length), length: 0 }
  for (let i = 0; i < dense.length; i += 1) {
    out.xs[i] = dense[i][0]
    out.zs[i] = dense[i][1]
    if (i > 0) out.s[i] = out.s[i - 1] + Math.hypot(out.xs[i] - out.xs[i - 1], out.zs[i] - out.zs[i - 1])
  }
  out.length = out.s[dense.length - 1]
  return out
}

/** Unsigned curvature at each track sample, 1/m, from headings `h` metres either side. */
export function trackCurvature(track: Track, h = 1.5): Float64Array {
  const n = track.xs.length
  const k = new Float64Array(n)
  const m = Math.max(1, Math.round(h / STEP))
  for (let i = 0; i < n; i += 1) {
    const a = Math.max(0, i - m)
    const b = Math.min(n - 1, i + m)
    if (b - a < 2) continue
    const mid = Math.min(Math.max(i, a + 1), b - 1)
    const h0 = Math.atan2(track.xs[mid] - track.xs[a], track.zs[mid] - track.zs[a])
    const h1 = Math.atan2(track.xs[b] - track.xs[mid], track.zs[b] - track.zs[mid])
    const ds = (track.s[b] - track.s[a]) / 2
    k[i] = Math.abs(wrap(h1 - h0)) / Math.max(ds, 1e-6)
  }
  return k
}

export type RunOptions = {
  /** Corner radius of the polyline's fillets, metres. */
  radius: number
  /** Speed limit at a point, m/s (zones: open water, canal, under the bridge). */
  vmax: number | ((x: number, z: number) => number)
  /** Lateral acceleration allowed in a turn, m/s^2 (the curvature limit), or by place. */
  aLat: number | ((x: number, z: number) => number)
  /** Acceleration and braking, m/s^2. */
  accel: number
  brake: number
  astern?: boolean
  /** Moving-average half window, metres (0 = no smoothing). */
  smooth?: number
}

export function runLeg(points: readonly Vec2[], opts: RunOptions): RunLeg {
  let track = filletTrack(points, opts.radius)
  if ((opts.smooth ?? 0) > 0) track = smoothTrack(track, opts.smooth!, 3)
  const n = track.xs.length
  const curv = trackCurvature(track)
  const limit = new Float64Array(n)
  for (let i = 0; i < n; i += 1) {
    const zone = typeof opts.vmax === 'number' ? opts.vmax : opts.vmax(track.xs[i], track.zs[i])
    const aLat = typeof opts.aLat === 'number' ? opts.aLat : opts.aLat(track.xs[i], track.zs[i])
    limit[i] = Math.min(zone, curv[i] > 1e-6 ? Math.sqrt(aLat / curv[i]) : Infinity)
  }
  const v = new Float64Array(n)
  // Forward: accelerate from rest under the limit.
  v[0] = 0
  for (let i = 1; i < n; i += 1) {
    const ds = track.s[i] - track.s[i - 1]
    v[i] = Math.min(limit[i], Math.sqrt(v[i - 1] * v[i - 1] + 2 * opts.accel * ds))
  }
  // Backward: brake to rest at the end, and ahead of every slow stretch.
  v[n - 1] = 0
  for (let i = n - 2; i >= 0; i -= 1) {
    const ds = track.s[i + 1] - track.s[i]
    v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * opts.brake * ds))
  }
  const times = new Float64Array(n)
  for (let i = 1; i < n; i += 1) {
    const ds = track.s[i] - track.s[i - 1]
    const mean = (v[i] + v[i - 1]) / 2
    times[i] = times[i - 1] + (mean > 1e-6 ? ds / mean : 0)
  }
  return { kind: 'run', track, times, speeds: v, astern: opts.astern === true, duration: times[n - 1] }
}

/** Arc length and speed `t` seconds into a run leg. */
function runAt(leg: RunLeg, t: number): { d: number; v: number } {
  const ts = leg.times
  const n = ts.length
  if (t <= 0) return { d: 0, v: 0 }
  if (t >= ts[n - 1]) return { d: leg.track.length, v: 0 }
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (ts[mid] <= t) lo = mid
    else hi = mid
  }
  const span = ts[hi] - ts[lo]
  const k = span > 1e-9 ? (t - ts[lo]) / span : 0
  // Constant acceleration between samples: d is quadratic in time.
  const v0 = leg.speeds[lo]
  const v1 = leg.speeds[hi]
  const dt = t - ts[lo]
  const acc = span > 1e-9 ? (v1 - v0) / span : 0
  const d = leg.track.s[lo] + v0 * dt + 0.5 * acc * dt * dt
  return { d: Math.min(Math.max(d, leg.track.s[lo]), leg.track.s[hi]), v: v0 + (v1 - v0) * k }
}

export function makeCourse(legs: readonly Leg[]): Course {
  const starts: number[] = []
  let t = 0
  for (const leg of legs) {
    starts.push(t)
    t += leg.duration
  }
  return { legs, starts, duration: t }
}

/** The legs' own ends, for checking that one leg starts where the last stopped. */
export function legEnds(leg: Leg): { from: CoursePose; to: CoursePose } {
  const from: CoursePose = { x: 0, z: 0, yaw: 0, speed: 0 }
  const to: CoursePose = { x: 0, z: 0, yaw: 0, speed: 0 }
  legPose(leg, 0, from)
  legPose(leg, leg.duration, to)
  return { from, to }
}

const smooth = (k: number) => k * k * (3 - 2 * k)

function legPose(leg: Leg, t: number, out: CoursePose): CoursePose {
  if (leg.kind === 'hold') {
    out.x = leg.x
    out.z = leg.z
    out.yaw = leg.yaw
    out.speed = 0
    return out
  }
  if (leg.kind === 'pivot') {
    const k = smooth(Math.max(0, Math.min(1, t / leg.duration)))
    out.x = leg.x
    out.z = leg.z
    out.yaw = wrap(leg.from + leg.delta * k)
    out.speed = 0
    return out
  }
  if (leg.kind === 'crab') {
    const u = Math.max(0, Math.min(1, t / leg.duration))
    const k = u * u * u * (u * (u * 6 - 15) + 10)
    out.x = leg.x0 + (leg.x1 - leg.x0) * k
    out.z = leg.z0 + (leg.z1 - leg.z0) * k
    out.yaw = leg.yaw
    out.speed = (Math.hypot(leg.x1 - leg.x0, leg.z1 - leg.z0) * 30 * u * u * (u - 1) * (u - 1)) / leg.duration
    return out
  }
  if (leg.kind === 'run') {
    const { d, v } = runAt(leg, t)
    trackPoint(leg.track, d, out)
    const yaw = trackYaw(leg.track, d)
    out.yaw = leg.astern ? wrap(yaw + Math.PI) : yaw
    out.speed = leg.astern ? -v : v
    return out
  }
  const { d, v } = profile(t, leg.duration, leg.ramp, leg.track.length)
  trackPoint(leg.track, d, out)
  const yaw = trackYaw(leg.track, d)
  out.yaw = leg.astern ? wrap(yaw + Math.PI) : yaw
  out.speed = leg.astern ? -v : v
  return out
}

/** Pose at `t` seconds into the course (clamped to its ends). */
export function coursePose(course: Course, t: number, out: CoursePose): CoursePose {
  const legs = course.legs
  let i = legs.length - 1
  for (let k = 0; k < legs.length; k += 1) {
    if (t < course.starts[k] + legs[k].duration) {
      i = k
      break
    }
  }
  return legPose(legs[i], Math.max(0, t - course.starts[i]), out)
}
