/**
 * WHERE A PERSON CAN STAND IN THE L-SHAPED PARK WITHOUT BEING IN ANYONE'S WAY.
 *
 * The park is 14 m across and holds twelve pieces of play kit, sixteen
 * benches, six gazebos, fourteen lamps, twelve festoon posts and seven walks,
 * so the ground that is left for the crowd is a handful of pockets, not a
 * lawn. The crowd contract (`playZones.ts`) and the families (`../parkLife.ts`)
 * both need to know where those pockets are, and both used to carry typed
 * coordinates that went stale the day the park changed shape. This measures
 * them instead, off the tables the renderer and the collision read.
 *
 * `standingRoom` is the radius of the free disc at a point. It keeps off:
 *   the boundary, every play area's matting, the 4 m walk-in lane to every one
 *   of the play places (`playClearance.PLAY_APPROACHES`), the paving, benches,
 *   gazebos, posts, the ways in, and everything planted.
 *
 * `LAWNS` are the pockets big enough for a family to sit down in. They are
 * reserved here so the queues and the watching parents keep out of them.
 *
 * Veli survey frame, like the rest of `park/`. No three.js scene work, nothing
 * per frame: evaluated once, at module load.
 */

import { FESTOON_POSTS } from './Lighting'
import { CANAL_WALK_SETBACK } from './plan'
import { BIN_RADIUS, PARK_BINS, distanceToSegment, plantingFootprints } from './planting'
import { APPROACH_HALF_WIDTH, distanceToPlayApproach } from './playClearance'
import {
  BENCHES,
  CANAL_EDGE_Z,
  CANOPIES,
  ENTRANCES,
  LAMPS,
  PARK_BOUNDS,
  PATHS,
  distanceToOutline,
  distanceToPlayArea,
  isInsideOutline,
} from './site'

type Vec2 = readonly [number, number]

/** Clear of the boundary line, metres: a person's depth inside the kerb. */
const EDGE_CLEAR = 0.6
/** A bench and the knees of whoever is sitting on it, metres from its centre. */
const BENCH_CLEAR = 1

/** Everything round that nobody stands in, as [x, z, radius]. */
const DISCS: readonly (readonly [number, number, number])[] = [
  ...BENCHES.map((b) => [b.x, b.z, BENCH_CLEAR] as const),
  ...CANOPIES.map((c) => [c.x, c.z, c.radius] as const),
  ...LAMPS.map((l) => [l.x, l.z, 0.35] as const),
  ...FESTOON_POSTS.map((p) => [p.x, p.z, 0.3] as const),
  ...ENTRANCES.map((e) => [e.x, e.z, e.width / 2] as const),
  ...PARK_BINS.map((b) => [b[0], b[1], BIN_RADIUS + 0.1] as const),
  ...plantingFootprints().map((p) => [p.x, p.z, p.r + 0.1] as const),
]

/** Radius of the free disc centred here, metres; 0 or less where nobody should stand. */
export function standingRoom(x: number, z: number): number {
  if (!isInsideOutline(x, z)) return -1
  let room = Math.min(
    distanceToOutline(x, z) - EDGE_CLEAR,
    distanceToPlayArea(x, z),
    distanceToPlayApproach(x, z) - APPROACH_HALF_WIDTH,
  )
  if (room <= 0) return room
  for (const run of PATHS) {
    room = Math.min(room, distanceToSegment(x, z, run.from, run.to) - run.width / 2)
  }
  for (const [dx, dz, r] of DISCS) {
    room = Math.min(room, Math.hypot(x - dx, z - dz) - r)
  }
  return room
}

export type FreeSpot = { readonly x: number; readonly z: number; readonly room: number }

const GRID = 0.25

/** Every free spot with at least `LEAST_ROOM`, on a 0.25 m grid, north to south. */
const LEAST_ROOM = 0.5
export const FREE_SPOTS: readonly FreeSpot[] = (() => {
  const out: FreeSpot[] = []
  for (let z = Math.ceil(PARK_BOUNDS.north / GRID) * GRID; z <= PARK_BOUNDS.south; z += GRID) {
    for (let x = Math.ceil(PARK_BOUNDS.west / GRID) * GRID; x <= PARK_BOUNDS.east; x += GRID) {
      const room = standingRoom(x, z)
      if (room >= LEAST_ROOM) out.push({ x, z, room })
    }
  }
  return out
})()

/** The widest a family spreads, and the least it can sit down in, metres. */
export const LAWN_RADIUS = 2.4
export const LEAST_LAWN = 1.5

export type Lawn = { readonly x: number; readonly z: number; readonly radius: number }

/**
 * The open pockets of grass, largest first: each the roomiest spot left once
 * the ones before it are taken. South of the canal walk only; the strip
 * between the walk and the railing belongs to the bank benches and the view.
 */
export const LAWNS: readonly Lawn[] = (() => {
  const out: Lawn[] = []
  const spots = FREE_SPOTS.filter((s) => s.z > CANAL_EDGE_Z + CANAL_WALK_SETBACK)
  for (;;) {
    let best: Lawn | null = null
    for (const s of spots) {
      let radius = Math.min(LAWN_RADIUS, s.room)
      for (const taken of out) {
        radius = Math.min(radius, Math.hypot(s.x - taken.x, s.z - taken.z) - taken.radius - 0.4)
      }
      if (radius >= LEAST_LAWN && (best === null || radius > best.radius + 1e-9)) {
        best = { x: s.x, z: s.z, radius }
      }
    }
    if (best === null) return out
    out.push(best)
  }
})()

/** Clear ground kept between two standing circles, metres. */
const BETWEEN = 0.3

/**
 * The free spot nearest a point that a circle of `radius` fits in, clear of
 * the lawns and of every circle in `taken`. Null if the park has none.
 */
export function nearestFree(
  at: Vec2,
  radius: number,
  taken: readonly (readonly [number, number, number])[],
): Vec2 | null {
  let best: Vec2 | null = null
  let bestD = Number.POSITIVE_INFINITY
  for (const s of FREE_SPOTS) {
    if (s.room < radius) continue
    const d = Math.hypot(s.x - at[0], s.z - at[1])
    if (d >= bestD) continue
    if (LAWNS.some((l) => Math.hypot(s.x - l.x, s.z - l.z) < l.radius + radius + BETWEEN)) continue
    if (taken.some(([x, z, r]) => Math.hypot(s.x - x, s.z - z) < r + radius + BETWEEN)) continue
    bestD = d
    best = [s.x, s.z]
  }
  return best
}
