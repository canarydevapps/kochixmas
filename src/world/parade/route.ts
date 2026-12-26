/**
 * THE PARADE ROUTE: one smooth path, in from the south, once round a loop on
 * the maidan, and out the way it came.
 *
 * WHERE IT CAN GO, and why it is this shape. The open field between the rain
 * tree, the canal and the food frontage is not all open any more:
 *
 *   the carnival rides   `CARNIVAL_ZONE` (x -43..-10, z -99..-56), plus the
 *                        6 m kept clear round it: nothing of the parade comes
 *                        west of x -4 beside it.
 *   the Columbus plot    x <= -49.5, z -79..-40: with the carnival's corridor it
 *                        closes the field's west side completely, so the
 *                        parade cannot go round the fair; it goes BESIDE it.
 *   Club effigies 5, 8   (-8, -124) and (-6, -40), each owning a 10.5 m disc.
 *   the Flash Tower      x 0.4..16.1, z -34.3..-22.5.
 *   the food frontage    stalls and the two game booths stand from x ~20.5 east.
 *   the canopies         and benches at the maidan's north end (z < -124).
 *
 * What is left is the maidan's own bare-earth ground, x 1..20, between the
 * canopies and the Flash Tower, which is where its three walking lanes run. The
 * loop is a long rounded rectangle on it — the east side follows the lanes'
 * southbound leg down the open side of the frontage, the west side is the
 * maidan's west edge, the ends turn under the canopies and above the tower —
 * and the way in and out is the lanes' own exit, down the 5.7 m gap between
 * the Flash Tower and the frontage, which is where the lanes go to the
 * promenade.
 *
 * THE LOOP CLOSES ON ITSELF. Coming in, the column walks north up the gap and
 * straight onto the loop's east side; going out, it comes along the south side
 * heading east and turns right down the same gap. The two pass through one
 * point (`LOOP_JOIN`), the path between its two passes is the loop, and
 * nothing ever turns back on itself.
 *
 * `route.test` in tests/unit/parade.test.ts checks every metre of it, with
 * every unit's width, against all of the above and against every solid in
 * `festivalSolids`.
 *
 * World metres, +x east, +z south. three's curve maths only; no scene.
 */

import { CatmullRomCurve3, Vector3 } from 'three'

export type Vec2 = readonly [number, number]

/**
 * The path's control points, in walking order. The spline is centripetal
 * Catmull-Rom through them, so it passes through every one.
 */
export const ROUTE_POINTS: readonly Vec2[] = [
  // The staging point: the lanes' south end, behind the Flash Tower.
  [19.3, -19.0],
  // North up the middle of the gap between the tower (x <= 16.1) and the
  // frontage (x >= 22.1): the way in and the way out share this stretch.
  [19.3, -28.0],
  [19.2, -37.0],
  // Onto the loop's east side, up the open side of the frontage.
  [17.4, -51.0],
  [16.6, -68.0],
  [16.8, -88.0],
  [16.4, -104.0],
  // The north turn, under the canopies and well clear of Club effigy 5.
  [14.2, -112.0],
  [9.5, -115.0],
  [5.3, -112.5],
  // Down the west side: the maidan's west edge, 13 m off the carnival.
  [3.7, -103.0],
  [3.5, -86.0],
  [3.5, -68.0],
  [3.8, -58.0],
  // The south turn, above the Flash Tower and clear of Club effigy 8.
  [6.2, -52.0],
  [10.5, -49.5],
  [15.0, -48.8],
  // Out: right, across the way in, and down the same gap.
  [19.6, -43.5],
  [19.4, -36.0],
  [19.3, -27.0],
  [19.3, -19.0],
]

/** Path samples per metre. 4 is plenty for 1.2 m/s and keeps the tables ~3 KB. */
const SAMPLES_PER_M = 4

function buildPath() {
  const curve = new CatmullRomCurve3(
    ROUTE_POINTS.map(([x, z]) => new Vector3(x, 0, z)),
    false,
    'centripetal',
  )
  const length = curve.getLength()
  const n = Math.max(2, Math.ceil(length * SAMPLES_PER_M))
  const pts = curve.getSpacedPoints(n)
  const xs = new Float64Array(n + 1)
  const zs = new Float64Array(n + 1)
  for (let i = 0; i <= n; i++) {
    xs[i] = pts[i].x
    zs[i] = pts[i].z
  }
  return { xs, zs, n, length }
}

const PATH = buildPath()

/** Length of the whole path, staging point to staging point, metres. */
export const PATH_LENGTH: number = PATH.length
const STEP = PATH.length / PATH.n

/** A point on the path. Written into, so sampling allocates nothing. */
export type PathSample = { x: number; z: number; /** unit tangent */ tx: number; tz: number }

export function createPathSample(): PathSample {
  return { x: 0, z: 0, tx: 0, tz: -1 }
}

/**
 * The point `s` metres along the path (clamped to its ends), with the
 * direction of travel there.
 */
export function samplePath(s: number, out: PathSample): PathSample {
  const f = Math.min(Math.max(s, 0), PATH.length) / STEP
  const i = Math.min(PATH.n - 1, Math.floor(f))
  const u = f - i
  const { xs, zs } = PATH
  out.x = xs[i] + (xs[i + 1] - xs[i]) * u
  out.z = zs[i] + (zs[i + 1] - zs[i]) * u
  let dx = xs[i + 1] - xs[i]
  let dz = zs[i + 1] - zs[i]
  const len = Math.hypot(dx, dz) || 1
  dx /= len
  dz /= len
  out.tx = dx
  out.tz = dz
  return out
}

/**
 * Yaw (rotation about +y) that turns a model built facing +z to face along
 * the tangent: three's rotation.y sends +z to (sin yaw, cos yaw).
 */
export function yawOf(tx: number, tz: number): number {
  return Math.atan2(tx, tz)
}

/**
 * Where the path crosses itself, and the arc lengths of its two passes: the
 * loop is the stretch between them. Found by brute force on the sample
 * polyline, once.
 */
function findJoin(): { s0: number; s1: number; x: number; z: number } {
  const { xs, zs, n } = PATH
  let best: { s0: number; s1: number; x: number; z: number } | null = null
  // A real crossing between two segments at least 40 m apart along the path.
  const minApart = Math.ceil(40 / STEP)
  for (let i = 0; i < n; i++) {
    for (let j = i + minApart; j < n; j++) {
      const ax = xs[i], az = zs[i], bx = xs[i + 1], bz = zs[i + 1]
      const cx = xs[j], cz = zs[j], dx = xs[j + 1], dz = zs[j + 1]
      const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx)
      if (Math.abs(den) < 1e-12) continue
      const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den
      const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den
      if (t < 0 || t > 1 || u < 0 || u > 1) continue
      // A CROSSING, not the shared stretch of the way in and out (which runs
      // anti-parallel over itself): the two passes must meet at an angle.
      const l1 = Math.hypot(bx - ax, bz - az) || 1
      const l2 = Math.hypot(dx - cx, dz - cz) || 1
      const dot = ((bx - ax) * (dx - cx) + (bz - az) * (dz - cz)) / (l1 * l2)
      if (Math.abs(dot) > 0.94) continue
      const hit = { s0: (i + t) * STEP, s1: (j + u) * STEP, x: ax + (bx - ax) * t, z: az + (bz - az) * t }
      // The loop is the LONGEST stretch between two passes of one point.
      if (best === null || hit.s1 - hit.s0 > best.s1 - best.s0) best = hit
    }
  }
  if (best === null) throw new Error('parade route: the path never crosses itself, so it has no loop')
  return best
}

/** The point the path passes twice; between those passes is the loop. */
export const LOOP_JOIN = findJoin()
/** The loop's length, metres. */
export const LOOP_LENGTH = LOOP_JOIN.s1 - LOOP_JOIN.s0

/** Every sample on the path, for tests and the watcher planner: [x, z, s]. */
export function pathPolyline(stepM = 1): [number, number, number][] {
  const out: [number, number, number][] = []
  const p = createPathSample()
  for (let s = 0; s <= PATH.length; s += stepM) {
    samplePath(s, p)
    out.push([p.x, p.z, s])
  }
  return out
}

/** Centre of the loop (mean of its points), world. */
export const LOOP_CENTRE: Vec2 = (() => {
  let x = 0
  let z = 0
  let k = 0
  const p = createPathSample()
  for (let s = LOOP_JOIN.s0; s < LOOP_JOIN.s1; s += 1) {
    samplePath(s, p)
    x += p.x
    z += p.z
    k++
  }
  return [x / k, z / k]
})()

/** Where the schedule sign stands: beside the way in, north of the Flash Tower, facing the gap. */
export const SIGN_SPOT = { x: 13.6, z: -41.5, yaw: Math.atan2(1, -0.35) } as const
