/**
 * STALL GAMES: where the two game booths stand, and what a round costs.
 *
 * Pure data, no three.js and no DOM, so the placement can be checked in Node
 * (tests/unit/stallgames.test.ts) against the same stall layout, lanes and
 * player solids the world uses.
 *
 * WHERE. The festival ground's food frontage (`veli/maidan/site`) stands in
 * three runs of four pitches with ~22 m of open ground between runs. The two
 * game booths share the gap between the SECOND and THIRD runs, on the same
 * frontage line, counters facing west into the open ground like the food
 * stalls either side. That keeps them:
 *   - off every walking lane (the lanes run 4.6 m west of the frontage line),
 *   - clear of every stall's keep-out circle by metres,
 *   - in the warm crowd of the frontage instead of out on bare grass.
 * Both are derived from the maidan module's own functions, so if the frontage
 * moves the booths move with it.
 *
 * FRAMES. `veliX/veliZ` are the Veli survey frame the stall kit uses; `x/z` are
 * the world frame the player walks in (`localPose`, the interact registry).
 */
import { veliToWorld } from '../navigation'
import { FRONTAGE_YAW, frontageLineAt, maidanStallRuns } from '../veli/maidan/site'

export type StallGameId = 'ringtoss' | 'balloons'

/** Tokens one round costs, for either game. */
export const GAME_COST = 5
/** The most tokens one round can pay out. */
export const MAX_PRIZE_TOKENS = 15
/** A round never lasts longer than this, seconds. */
export const ROUND_SECONDS = 28

/** Booth frame size, metres: along the counter, and front to back. */
export const BOOTH_WIDTH = 3.0
export const BOOTH_DEPTH = 1.8
/** Where the player stands to play, metres in front of the booth centre. */
export const PLAY_SPOT_OUT = 2.1
/** The "press E" radius round the play spot. */
export const PLAY_RADIUS = 2.4

export type BoothSite = {
  id: StallGameId
  /** Short name on the sign and the prompt. */
  title: string
  /** Centre of the booth, world frame. */
  x: number
  z: number
  /** Same convention as the stall kit: the counter faces (sin yaw, cos yaw). */
  yaw: number
  /** Centre of the booth, Veli frame. */
  veliX: number
  veliZ: number
  /** Where the player stands to play, world frame. */
  playX: number
  playZ: number
}

/**
 * Fractions along the gap between runs 2 and 3 where each booth stands. Toward
 * the SOUTH end on purpose: one walking lane runs down the open side of the
 * frontage and comes closest at the gap's north end (measured: 2.9 m from the
 * frontage line at the north end, 5 m at the south end).
 */
const GAP_FRACTION: Record<StallGameId, number> = { ringtoss: 0.546, balloons: 0.784 }
/**
 * How far behind the food stalls' counter line a booth stands, metres, which
 * moves its counter off the lane. Still 1.9 m clear of the park boundary.
 */
const SET_BACK = 0.6

const TITLES: Record<StallGameId, string> = { ringtoss: 'Ring toss', balloons: 'Balloon shoot' }

function boothSite(id: StallGameId): BoothSite {
  const runs = maidanStallRuns()
  // Runs are listed north to south; the gap after the middle run is the widest
  // run of open frontage with no van in it.
  const before = runs[Math.min(1, runs.length - 2)]
  const after = runs[Math.min(2, runs.length - 1)]
  const fromZ = before.pitches[before.pitches.length - 1].z
  const toZ = after.pitches[0].z
  const yaw = FRONTAGE_YAW
  const lineZ = fromZ + (toZ - fromZ) * GAP_FRACTION[id]
  const veliX = frontageLineAt(lineZ) - Math.sin(yaw) * SET_BACK
  const veliZ = lineZ - Math.cos(yaw) * SET_BACK
  const [x, z] = veliToWorld(veliX, veliZ)
  return {
    id,
    title: TITLES[id],
    x,
    z,
    yaw,
    veliX,
    veliZ,
    playX: x + Math.sin(yaw) * PLAY_SPOT_OUT,
    playZ: z + Math.cos(yaw) * PLAY_SPOT_OUT,
  }
}

export const BOOTHS: readonly BoothSite[] = [boothSite('ringtoss'), boothSite('balloons')]

export function boothOf(id: StallGameId): BoothSite {
  return id === 'ringtoss' ? BOOTHS[0] : BOOTHS[1]
}

/**
 * The booth footprints as axis-aligned boxes in the world frame, for whoever
 * owns the player solids (src/world/navigation) to add. Not added here: that
 * module belongs to another owner. Counters face west, so the boxes are
 * BOOTH_DEPTH wide in x and BOOTH_WIDTH long in z.
 */
export function boothBoxes(): { id: StallGameId; minX: number; maxX: number; minZ: number; maxZ: number }[] {
  return BOOTHS.map((b) => {
    const halfAlong = BOOTH_WIDTH / 2
    const halfDepth = BOOTH_DEPTH / 2
    // Rotate the half extents by the yaw to get an axis-aligned bound.
    const c = Math.abs(Math.cos(b.yaw))
    const s = Math.abs(Math.sin(b.yaw))
    const hx = halfAlong * c + halfDepth * s
    const hz = halfAlong * s + halfDepth * c
    return { id: b.id, minX: b.x - hx, maxX: b.x + hx, minZ: b.z - hz, maxZ: b.z + hz }
  })
}
