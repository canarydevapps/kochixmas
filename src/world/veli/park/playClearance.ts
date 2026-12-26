/**
 * THE OPEN GROUND ROUND THE PLAY KIT — where nothing may be planted.
 *
 * WHY THIS FILE EXISTS. The owner walked up to the tall slide and found it
 * behind a row of big faceted shrubs: "UX is important. Remove these things;
 * it's difficult to go here and play." The planting sampler only kept a shrub
 * `size * 1.6 + 0.8` m off each piece's CENTRE, which for most kit is inside
 * its own rubber matting's reach, so the shrubs sat right on the matting's edge
 * — in the way of the body and, worse, between the over-the-shoulder lens and
 * the "Go down the slide" prompt.
 *
 * So this publishes two things, both in the Veli survey frame like the rest of
 * `park/site.ts`:
 *
 *   - THE PLAY AREAS: each piece's rubber safety surface, exactly as
 *     `ParkFurniture` lays it (and the sand pit's sand and kerb), as rotated
 *     rectangles and discs. `distanceToPlayArea` measures to the nearest.
 *   - THE APPROACHES: for every play slot, a straight lane from the nearest
 *     point of the park's paving to where its E prompt shows, and to where the
 *     rider is put down afterwards. `distanceToPlayApproach` measures to them.
 *
 * `planting.ts` keeps every shrub, and every tree whose crown comes down into
 * the lens's band, `PLAY_CLEAR` m clear of both. Nothing here renders.
 */

import { worldToVeli } from '../frame'
import { PLAY_SLOTS } from './play/slots'
import { PATHS, PLAY_CLEAR, distanceToPlayArea } from './site'

// The play areas live in `site.ts`, beside the equipment schedule they are
// measured from, because the boundary hedge opens round them too (see
// `isHedgeOpening`) and `site.ts` cannot import this file back.
export { PLAY_AREAS, PLAY_CLEAR, distanceToArea, distanceToPlayArea, type PlayArea } from './site'

type Vec2 = readonly [number, number]

/** Half the width of an approach lane: a 4 m wide walk in. */
export const APPROACH_HALF_WIDTH = 2

/**
 * A tree whose foliage comes lower than this, metres, counts as low foliage:
 * it is in the lens's band (the follow camera rides 1.6-2.6 m up) and is kept
 * off the play areas like a shrub. A crown wholly above it stays.
 */
export const LOW_FOLIAGE_CEILING = 2.8

/** Shortest plan distance from a point to a segment. */
function distanceToSegment(x: number, z: number, from: Vec2, to: Vec2): number {
  const dx = to[0] - from[0]
  const dz = to[1] - from[1]
  const lengthSquared = dx * dx + dz * dz
  if (lengthSquared === 0) return Math.hypot(x - from[0], z - from[1])
  let t = ((x - from[0]) * dx + (z - from[1]) * dz) / lengthSquared
  t = Math.min(1, Math.max(0, t))
  return Math.hypot(x - (from[0] + dx * t), z - (from[1] + dz * t))
}

/** Nearest point on the park's paving centre lines to a point, Veli frame. */
export function nearestPathPoint(x: number, z: number): Vec2 {
  let best = Number.POSITIVE_INFINITY
  let at: Vec2 = [x, z]
  for (const run of PATHS) {
    const dx = run.to[0] - run.from[0]
    const dz = run.to[1] - run.from[1]
    const lengthSquared = dx * dx + dz * dz
    let t = lengthSquared === 0 ? 0 : ((x - run.from[0]) * dx + (z - run.from[1]) * dz) / lengthSquared
    t = Math.min(1, Math.max(0, t))
    const px = run.from[0] + dx * t
    const pz = run.from[1] + dz * t
    const d = Math.hypot(x - px, z - pz)
    if (d < best) {
      best = d
      at = [px, pz]
    }
  }
  return at
}

/** A straight walk in from the paving, Veli frame. */
export type PlayApproach = { slot: number; pieceId: string; from: Vec2; to: Vec2 }

function buildApproaches(): PlayApproach[] {
  const out: PlayApproach[] = []
  for (const slot of PLAY_SLOTS) {
    // The prompt is where a visitor walks to; the exit is where the ride puts
    // them down and they walk away from. Both need a clear way to the paving.
    for (const world of [slot.prompt, slot.exit]) {
      const to = worldToVeli(world[0], world[1])
      out.push({ slot: slot.index, pieceId: slot.pieceId, from: nearestPathPoint(to[0], to[1]), to })
    }
  }
  return out
}

export const PLAY_APPROACHES: readonly PlayApproach[] = buildApproaches()

/** Plan distance, Veli frame, to the nearest approach lane's centre line. */
export function distanceToPlayApproach(x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY
  for (const lane of PLAY_APPROACHES) best = Math.min(best, distanceToSegment(x, z, lane.from, lane.to))
  return best
}

/**
 * Is the ground at (x, z) clear for something of plan radius `radius` to be
 * planted? False inside `PLAY_CLEAR` of a play area, or inside the lane
 * either side of an approach.
 */
export function keepsPlayClear(x: number, z: number, radius: number): boolean {
  if (distanceToPlayArea(x, z) < PLAY_CLEAR + radius) return false
  if (distanceToPlayApproach(x, z) < APPROACH_HALF_WIDTH + radius) return false
  return true
}
